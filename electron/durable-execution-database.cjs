'use strict';

const fs = require('node:fs');
const path = require('node:path');
const initSqlJs = require('sql.js');
const {
  writePrivateFileAtomic,
} = require('./atomic-file.cjs');

const CURRENT_SCHEMA_VERSION = 1;

const MIGRATIONS = [
  {
    version: 1,
    statements: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_definitions (
        definition_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        bpmn_source TEXT,
        bpmn_source_reference TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (definition_id, version)
      );

      CREATE TABLE IF NOT EXISTS workflow_instances (
        instance_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        definition_id TEXT,
        definition_version INTEGER,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (
          definition_id,
          definition_version
        ) REFERENCES workflow_definitions (
          definition_id,
          version
        )
      );

      CREATE TABLE IF NOT EXISTS task_executions (
        execution_id TEXT PRIMARY KEY,
        process_instance_id TEXT,
        task_type TEXT NOT NULL,
        activity_id TEXT,
        project_id TEXT NOT NULL,
        project_directory TEXT NOT NULL,
        input_json TEXT NOT NULL DEFAULT '{}',
        output_json TEXT,
        status TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 1,
        error_category TEXT,
        error_code TEXT,
        error_message TEXT,
        error_details_json TEXT,
        started_at TEXT,
        ended_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        FOREIGN KEY (process_instance_id)
          REFERENCES workflow_instances (instance_id)
      );

      CREATE INDEX IF NOT EXISTS idx_task_executions_project
        ON task_executions (project_id, created_at);

      CREATE INDEX IF NOT EXISTS idx_task_executions_status
        ON task_executions (status, updated_at);

      CREATE TABLE IF NOT EXISTS artifacts (
        artifact_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        artifact_type TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        file_path TEXT NOT NULL,
        relative_path TEXT,
        status TEXT NOT NULL,
        size_bytes INTEGER,
        checksum TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (project_id, artifact_type, file_path, version),
        FOREIGN KEY (execution_id)
          REFERENCES task_executions (execution_id)
      );

      CREATE INDEX IF NOT EXISTS idx_artifacts_execution
        ON artifacts (execution_id);

      CREATE TABLE IF NOT EXISTS execution_events (
        event_id TEXT PRIMARY KEY,
        execution_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (execution_id)
          REFERENCES task_executions (execution_id)
      );

      CREATE INDEX IF NOT EXISTS idx_execution_events_execution
        ON execution_events (execution_id, occurred_at);
    `,
  },
];

class DurableExecutionDatabaseError extends Error {
  constructor(message, options = {}) {
    super(message, {
      cause: options.cause,
    });
    this.name = 'DurableExecutionDatabaseError';
    this.code =
      options.code || 'DURABLE_DATABASE_ERROR';
    this.details = options.details || null;
  }
}

function locateSqlWasmFile(fileName) {
  return require.resolve(`sql.js/dist/${fileName}`);
}

class DurableExecutionDatabase {
  constructor({
    databasePath,
    logger = console,
  }) {
    this.databasePath = path.resolve(databasePath);
    this.logger = logger;
    this.SQL = null;
    this.database = null;
    this.initialized = false;
    this.closed = false;
    this.transactionDepth = 0;
  }

  async initialize() {
    if (this.initialized && this.database) {
      return this;
    }

    try {
      fs.mkdirSync(
        path.dirname(this.databasePath),
        { recursive: true },
      );

      this.SQL = await initSqlJs({
        locateFile: locateSqlWasmFile,
      });

      const existingBytes = fs.existsSync(this.databasePath)
        ? fs.readFileSync(this.databasePath)
        : null;

      this.database =
        existingBytes && existingBytes.length > 0
          ? new this.SQL.Database(existingBytes)
          : new this.SQL.Database();

      this.database.run('PRAGMA foreign_keys = ON;');
      this.runMigrations();
      this.persist();
      this.initialized = true;
      this.closed = false;
      return this;
    } catch (error) {
      this.database?.close();
      this.database = null;
      this.SQL = null;
      throw new DurableExecutionDatabaseError(
        `Không thể khởi tạo durable execution database: ${error.message}`,
        {
          code: 'DATABASE_INITIALIZATION_FAILED',
          cause: error,
          details: {
            databasePath: this.databasePath,
          },
        },
      );
    }
  }

  assertOpen() {
    if (!this.database || this.closed) {
      throw new DurableExecutionDatabaseError(
        'Durable execution database chưa được mở.',
        {
          code: 'DATABASE_NOT_OPEN',
          details: {
            databasePath: this.databasePath,
          },
        },
      );
    }
  }

  runMigrations() {
    this.assertOpen();
    this.database.run(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    const currentVersion =
      this.getScalar(
        'SELECT COALESCE(MAX(version), 0) FROM schema_migrations',
      ) || 0;

    for (const migration of MIGRATIONS) {
      if (migration.version <= currentVersion) continue;

      this.transaction(() => {
        this.database.run(migration.statements);
        this.database.run(
          `
            INSERT INTO schema_migrations (
              version,
              applied_at
            ) VALUES (?, ?)
          `,
          [
            migration.version,
            new Date().toISOString(),
          ],
        );
      }, { persist: false });
    }

    const migratedVersion =
      this.getScalar(
        'SELECT COALESCE(MAX(version), 0) FROM schema_migrations',
      ) || 0;

    if (migratedVersion !== CURRENT_SCHEMA_VERSION) {
      throw new DurableExecutionDatabaseError(
        `Schema version không hợp lệ: ${migratedVersion}.`,
        {
          code: 'DATABASE_SCHEMA_VERSION_MISMATCH',
          details: {
            expected: CURRENT_SCHEMA_VERSION,
            actual: migratedVersion,
          },
        },
      );
    }
  }

  run(sql, parameters = []) {
    this.assertOpen();
    try {
      this.database.run(sql, parameters);
      if (this.transactionDepth === 0) {
        this.persist();
      }
    } catch (error) {
      throw this.wrapDatabaseError(error, sql);
    }
  }

  query(sql, parameters = []) {
    this.assertOpen();
    let statement;

    try {
      statement = this.database.prepare(sql);
      statement.bind(parameters);
      const rows = [];

      while (statement.step()) {
        rows.push(statement.getAsObject());
      }

      return rows;
    } catch (error) {
      throw this.wrapDatabaseError(error, sql);
    } finally {
      statement?.free();
    }
  }

  get(sql, parameters = []) {
    return this.query(sql, parameters)[0] || null;
  }

  getScalar(sql, parameters = []) {
    const row = this.get(sql, parameters);
    if (!row) return null;
    return Object.values(row)[0] ?? null;
  }

  transaction(operation, { persist = true } = {}) {
    this.assertOpen();
    const isRootTransaction = this.transactionDepth === 0;

    if (isRootTransaction) {
      this.database.run('BEGIN IMMEDIATE TRANSACTION;');
    }

    this.transactionDepth += 1;

    try {
      const result = operation();

      if (
        result &&
        typeof result.then === 'function'
      ) {
        throw new DurableExecutionDatabaseError(
          'Database transaction callback phải đồng bộ.',
          {
            code: 'ASYNC_TRANSACTION_NOT_SUPPORTED',
          },
        );
      }

      this.transactionDepth -= 1;

      if (isRootTransaction) {
        this.database.run('COMMIT;');
        if (persist) this.persist();
      }

      return result;
    } catch (error) {
      this.transactionDepth = Math.max(
        0,
        this.transactionDepth - 1,
      );

      if (isRootTransaction) {
        try {
          this.database.run('ROLLBACK;');
        } catch (_rollbackError) {
          // Giữ lỗi nghiệp vụ ban đầu.
        }
      }

      if (error instanceof DurableExecutionDatabaseError) {
        throw error;
      }

      throw this.wrapDatabaseError(error);
    }
  }

  persist() {
    this.assertOpen();

    try {
      const bytes = Buffer.from(this.database.export());
      writePrivateFileAtomic(
        this.databasePath,
        bytes,
      );
    } catch (error) {
      throw new DurableExecutionDatabaseError(
        `Không thể lưu durable execution database: ${error.message}`,
        {
          code: 'DATABASE_PERSIST_FAILED',
          cause: error,
          details: {
            databasePath: this.databasePath,
          },
        },
      );
    }
  }

  getSchemaVersion() {
    return Number(
      this.getScalar(
        'SELECT COALESCE(MAX(version), 0) FROM schema_migrations',
      ) || 0,
    );
  }

  wrapDatabaseError(error, sql) {
    return new DurableExecutionDatabaseError(
      `SQLite operation failed: ${error.message}`,
      {
        cause: error,
        details: {
          databasePath: this.databasePath,
          sql: sql || null,
        },
      },
    );
  }

  close() {
    if (!this.database || this.closed) return;

    try {
      this.persist();
    } finally {
      this.database.close();
      this.database = null;
      this.closed = true;
      this.initialized = false;
    }
  }
}

module.exports = {
  CURRENT_SCHEMA_VERSION,
  MIGRATIONS,
  DurableExecutionDatabase,
  DurableExecutionDatabaseError,
};
