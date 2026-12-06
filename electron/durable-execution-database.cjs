'use strict';

const fs = require('node:fs');
const path = require('node:path');
const BetterSqlite3 = require('better-sqlite3');

const CURRENT_SCHEMA_VERSION = 15;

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
  {
    version: 2,
    statements: `
      ALTER TABLE workflow_instances
        ADD COLUMN project_directory TEXT;

      ALTER TABLE workflow_instances
        ADD COLUMN updated_at TEXT;

      ALTER TABLE workflow_instances
        ADD COLUMN error_json TEXT;

      CREATE UNIQUE INDEX IF NOT EXISTS
        idx_workflow_instances_one_active_per_project
        ON workflow_instances (project_id)
        WHERE status IN (
          'created',
          'running',
          'waiting',
          'cancelling',
          'needs-reconciliation'
        );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_instances_status
        ON workflow_instances (status, updated_at);

      CREATE TABLE IF NOT EXISTS workflow_engine_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        instance_id TEXT NOT NULL,
        definition_id TEXT NOT NULL,
        definition_version INTEGER NOT NULL,
        snapshot_version INTEGER NOT NULL,
        engine_state_json TEXT NOT NULL,
        workflow_state_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        UNIQUE (instance_id, snapshot_version),
        FOREIGN KEY (instance_id)
          REFERENCES workflow_instances (instance_id),
        FOREIGN KEY (
          definition_id,
          definition_version
        ) REFERENCES workflow_definitions (
          definition_id,
          version
        )
      );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_snapshots_instance
        ON workflow_engine_snapshots (
          instance_id,
          snapshot_version DESC
        );

      CREATE TABLE IF NOT EXISTS workflow_waiting_activities (
        instance_id TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        activity_type TEXT NOT NULL,
        activity_name TEXT NOT NULL,
        state TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (
          instance_id,
          activity_id,
          execution_id
        ),
        FOREIGN KEY (instance_id)
          REFERENCES workflow_instances (instance_id)
      );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_waiting_instance
        ON workflow_waiting_activities (instance_id);

      UPDATE workflow_instances
      SET updated_at = COALESCE(ended_at, started_at)
      WHERE updated_at IS NULL;
    `,
  },
  {
    version: 3,
    statements: `
      CREATE TABLE IF NOT EXISTS workflow_definition_drafts (
        definition_id TEXT NOT NULL,
        draft_version INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        bpmn_source TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        base_published_version INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (
          definition_id,
          draft_version
        )
      );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_definition_drafts_updated
        ON workflow_definition_drafts (
          updated_at DESC
        );
    `,
  },
  {
    version: 4,
    statements: `
      CREATE TABLE IF NOT EXISTS workflow_runtime_inputs (
        instance_id TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        status TEXT NOT NULL,
        required_fields_json TEXT NOT NULL DEFAULT '[]',
        execution_context_json TEXT NOT NULL DEFAULT '{}',
        input_json TEXT,
        submission_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        submitted_at TEXT,
        PRIMARY KEY (
          instance_id,
          activity_id,
          execution_id
        ),
        FOREIGN KEY (instance_id)
          REFERENCES workflow_instances (instance_id)
      );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_runtime_inputs_instance_status
        ON workflow_runtime_inputs (
          instance_id,
          status,
          created_at
        );

      CREATE UNIQUE INDEX IF NOT EXISTS
        idx_workflow_runtime_inputs_submission
        ON workflow_runtime_inputs (submission_id)
        WHERE submission_id IS NOT NULL;
    `,
  },
  {
    version: 5,
    statements: `
      CREATE TABLE IF NOT EXISTS workflow_activity_states (
        instance_id TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        activity_type TEXT,
        activity_name TEXT NOT NULL,
        task_type TEXT,
        status TEXT NOT NULL,
        progress_json TEXT,
        output_json TEXT,
        error_json TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        started_at TEXT,
        ended_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (
          instance_id,
          activity_id,
          execution_id
        ),
        FOREIGN KEY (instance_id)
          REFERENCES workflow_instances (instance_id)
      );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_activity_states_instance
        ON workflow_activity_states (
          instance_id,
          updated_at
        );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_activity_states_status
        ON workflow_activity_states (
          status,
          updated_at
        );
    `,
  },
  {
    version: 6,
    statements: `
      CREATE TABLE IF NOT EXISTS workflow_user_actions (
        action_id TEXT PRIMARY KEY,
        instance_id TEXT NOT NULL,
        activity_id TEXT,
        execution_id TEXT,
        action_type TEXT NOT NULL,
        decision TEXT,
        submission_id TEXT,
        actor TEXT,
        input_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        UNIQUE (submission_id),
        FOREIGN KEY (instance_id)
          REFERENCES workflow_instances (instance_id)
      );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_user_actions_instance
        ON workflow_user_actions (
          instance_id,
          created_at
        );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_user_actions_execution
        ON workflow_user_actions (
          execution_id,
          created_at
        );
    `,
  },
  {
    version: 7,
    statements: `
      ALTER TABLE workflow_definitions
        ADD COLUMN graph_json TEXT;

      ALTER TABLE workflow_definitions
        ADD COLUMN variables_json TEXT NOT NULL DEFAULT '{}';

      ALTER TABLE workflow_definitions
        ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;

      ALTER TABLE workflow_definitions
        ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE workflow_definition_drafts_v7 (
        definition_id TEXT NOT NULL,
        draft_version INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        bpmn_source TEXT,
        graph_json TEXT,
        variables_json TEXT NOT NULL DEFAULT '{}',
        schema_version INTEGER NOT NULL DEFAULT 1,
        revision INTEGER NOT NULL DEFAULT 1,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        base_published_version INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (
          definition_id,
          draft_version
        )
      );

      INSERT INTO workflow_definition_drafts_v7 (
        definition_id,
        draft_version,
        name,
        description,
        bpmn_source,
        metadata_json,
        base_published_version,
        created_at,
        updated_at
      )
      SELECT
        definition_id,
        draft_version,
        name,
        description,
        bpmn_source,
        metadata_json,
        base_published_version,
        created_at,
        updated_at
      FROM workflow_definition_drafts;

      DROP TABLE workflow_definition_drafts;

      ALTER TABLE workflow_definition_drafts_v7
        RENAME TO workflow_definition_drafts;

      CREATE INDEX IF NOT EXISTS
        idx_workflow_definition_drafts_updated
        ON workflow_definition_drafts (
          updated_at DESC
        );
    `,
  },
  {
    version: 8,
    statements: `
      CREATE TABLE IF NOT EXISTS project_workflows (
        project_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        source_definition_id TEXT,
        source_definition_version INTEGER,
        graph_json TEXT NOT NULL,
        variables_json TEXT NOT NULL DEFAULT '{}',
        schema_version INTEGER NOT NULL DEFAULT 1,
        revision INTEGER NOT NULL DEFAULT 1,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_project_workflows_updated
        ON project_workflows (
          updated_at DESC
        );
    `,
  },
  {
    version: 9,
    statements: `
      CREATE TABLE project_workflows_v9 (
        flow_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        source_definition_id TEXT,
        source_definition_version INTEGER,
        graph_json TEXT NOT NULL,
        variables_json TEXT NOT NULL DEFAULT '{}',
        schema_version INTEGER NOT NULL DEFAULT 1,
        revision INTEGER NOT NULL DEFAULT 1,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      INSERT INTO project_workflows_v9 (
        flow_id,
        project_id,
        name,
        sort_order,
        source_definition_id,
        source_definition_version,
        graph_json,
        variables_json,
        schema_version,
        revision,
        metadata_json,
        created_at,
        updated_at
      )
      SELECT
        project_id,
        project_id,
        name,
        0,
        source_definition_id,
        source_definition_version,
        graph_json,
        variables_json,
        schema_version,
        revision,
        metadata_json,
        created_at,
        updated_at
      FROM project_workflows;

      DROP TABLE project_workflows;

      ALTER TABLE project_workflows_v9
        RENAME TO project_workflows;

      CREATE INDEX IF NOT EXISTS
        idx_project_workflows_project
        ON project_workflows (
          project_id,
          sort_order,
          created_at
        );

      CREATE INDEX IF NOT EXISTS
        idx_project_workflows_updated
        ON project_workflows (
          updated_at DESC
        );

      ALTER TABLE workflow_instances
        ADD COLUMN project_flow_id TEXT;

      UPDATE workflow_instances
      SET project_flow_id = project_id
      WHERE project_flow_id IS NULL;

      CREATE INDEX IF NOT EXISTS
        idx_workflow_instances_project_flow
        ON workflow_instances (
          project_id,
          project_flow_id,
          started_at DESC
        );
    `,
  },
  {
    version: 10,
    statements: `
      CREATE TABLE IF NOT EXISTS project_conversations (
        conversation_uid TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'manual',
        is_primary INTEGER NOT NULL DEFAULT 0,
        gateway_conversation_key TEXT,
        gateway_conversation_id TEXT,
        model TEXT,
        reasoning TEXT,
        source_metadata_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active',
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_message_at TEXT
      );

      CREATE INDEX IF NOT EXISTS
        idx_project_conversations_project
        ON project_conversations (
          project_id,
          is_primary DESC,
          updated_at DESC
        );

      CREATE UNIQUE INDEX IF NOT EXISTS
        idx_project_conversations_primary
        ON project_conversations (project_id)
        WHERE is_primary = 1;

      CREATE INDEX IF NOT EXISTS
        idx_project_conversations_gateway_key
        ON project_conversations (
          project_id,
          gateway_conversation_key
        );

      CREATE TABLE IF NOT EXISTS conversation_messages (
        message_id TEXT PRIMARY KEY,
        conversation_uid TEXT NOT NULL,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        model TEXT,
        reasoning TEXT,
        source_type TEXT NOT NULL DEFAULT 'manual-chat',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_uid)
          REFERENCES project_conversations (conversation_uid)
          ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS
        idx_conversation_messages_conv
        ON conversation_messages (
          conversation_uid,
          created_at ASC
        );
    `,
  },
  {
    version: 11,
    statements: `
      CREATE TABLE IF NOT EXISTS notifications (
        notification_id TEXT PRIMARY KEY,
        category TEXT NOT NULL DEFAULT 'system',
        event_type TEXT,
        level TEXT NOT NULL DEFAULT 'info',
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        project_id TEXT,
        source TEXT NOT NULL DEFAULT 'system',
        dedupe_key TEXT,
        action_target_json TEXT,
        channels_requested_json TEXT NOT NULL DEFAULT '[]',
        delivery_results_json TEXT NOT NULL DEFAULT '{}',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        read_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_notifications_created
        ON notifications (created_at DESC);

      CREATE INDEX IF NOT EXISTS
        idx_notifications_unread
        ON notifications (read_at, created_at DESC);

      CREATE INDEX IF NOT EXISTS
        idx_notifications_project
        ON notifications (project_id, created_at DESC);
    `,
  },
  {
    version: 12,
    statements: `
      CREATE TABLE IF NOT EXISTS telegram_action_bindings (
        action_token TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        instance_id TEXT NOT NULL,
        project_id TEXT,
        node_id TEXT,
        for_each_node_id TEXT,
        failed_indices_json TEXT NOT NULL DEFAULT '[]',
        chat_id TEXT NOT NULL,
        message_id INTEGER,
        prompt_message_id INTEGER,
        message_text_html TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        resolution_label TEXT,
        resolved_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_tg_bindings_instance_status
        ON telegram_action_bindings (instance_id, status);

      CREATE INDEX IF NOT EXISTS
        idx_tg_bindings_chat_prompt
        ON telegram_action_bindings (chat_id, prompt_message_id);
    `,
  },
  {
    version: 13,
    statements: `
      ALTER TABLE telegram_action_bindings
        ADD COLUMN chat_mode TEXT;

      ALTER TABLE telegram_action_bindings
        ADD COLUMN chat_target_path TEXT;

      CREATE TABLE IF NOT EXISTS telegram_review_turns (
        turn_token TEXT PRIMARY KEY,
        parent_action_token TEXT NOT NULL,
        turn_type TEXT NOT NULL,
        turn_index INTEGER NOT NULL DEFAULT 0,
        chat_id TEXT NOT NULL,
        message_id INTEGER,
        conversation_uid TEXT,
        assistant_message_id TEXT,
        draft_text TEXT,
        image_relative_path TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_tg_review_turns_parent
        ON telegram_review_turns (parent_action_token, created_at DESC);

      CREATE INDEX IF NOT EXISTS
        idx_tg_review_turns_chat_msg
        ON telegram_review_turns (chat_id, message_id);
    `,
  },
  {
    version: 14,
    statements: `
      CREATE TABLE IF NOT EXISTS telegram_chat_sessions (
        chat_id TEXT PRIMARY KEY,
        selected_project_id TEXT,
        input_mode TEXT NOT NULL DEFAULT 'idle',
        mode_context_json TEXT NOT NULL DEFAULT '{}',
        ai_router_enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telegram_ui_tokens (
        ui_token TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_tg_ui_tokens_chat
        ON telegram_ui_tokens (chat_id, created_at DESC);
    `,
  },
  {
    version: 15,
    statements: `
      CREATE TABLE IF NOT EXISTS workflow_queue (
        queue_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        project_directory TEXT NOT NULL,
        flow_id TEXT NOT NULL,
        flow_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        position INTEGER NOT NULL,
        pause_reason TEXT,
        dispatched_instance_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_workflow_queue_project_status_pos
        ON workflow_queue (project_id, status, position ASC, created_at ASC);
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

const FATAL_SQLITE_ERROR_CODES = new Set([
  'SQLITE_FULL',
  'SQLITE_IOERR',
  'SQLITE_CORRUPT',
  'SQLITE_NOTADB',
  'SQLITE_CANTOPEN',
  'SQLITE_READONLY',
]);

function isFatalSqliteError(error) {
  const code = String(error?.code || '');
  if (!code) return false;
  if (FATAL_SQLITE_ERROR_CODES.has(code)) return true;
  return (
    code.startsWith('SQLITE_IOERR_') ||
    code.startsWith('SQLITE_CORRUPT_') ||
    code.startsWith('SQLITE_READONLY_')
  );
}

function normalizeBindValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

function normalizeParameters(parameters) {
  if (parameters === undefined || parameters === null) return [];
  if (Array.isArray(parameters)) {
    return parameters.map(normalizeBindValue);
  }
  if (typeof parameters === 'object') {
    const normalized = {};
    for (const [key, value] of Object.entries(parameters)) {
      normalized[key] = normalizeBindValue(value);
    }
    return [normalized];
  }
  return [normalizeBindValue(parameters)];
}

function applyPrivatePermissions(filePath) {
  if (process.platform === 'win32') return;
  try {
    if (fs.existsSync(filePath)) {
      fs.chmodSync(filePath, 0o600);
    }
  } catch (_error) {
    // Bỏ qua nếu hệ thống tệp không hỗ trợ chmod
  }
}

class DurableExecutionDatabase {
  constructor({
    databasePath,
    logger = console,
    onBeforePersist = null,
  }) {
    this.databasePath = path.resolve(databasePath);
    this.lockPath = `${this.databasePath}.lock`;
    this.logger = logger;
    this.onBeforePersist =
      typeof onBeforePersist === 'function' ? onBeforePersist : null;
    this.database = null;
    this.initialized = false;
    this.closed = false;
    this.transactionDepth = 0;
    this.healthy = true;
    this.unhealthyError = null;
    this.lockOwned = false;
    this.persistCount = 0;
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
      this.acquireWriterLock();

      const fileAlreadyExists = fs.existsSync(this.databasePath);
      this.database = new BetterSqlite3(this.databasePath);

      if (fileAlreadyExists) {
        this.assertSchemaVersionCompatible();
      } else {
        applyPrivatePermissions(this.databasePath);
      }

      this.database.pragma('foreign_keys = ON');
      this.database.pragma('journal_mode = WAL');
      this.database.pragma('synchronous = NORMAL');
      this.database.pragma('busy_timeout = 5000');

      this.runMigrations();
      applyPrivatePermissions(this.databasePath);
      applyPrivatePermissions(`${this.databasePath}-wal`);
      applyPrivatePermissions(`${this.databasePath}-shm`);

      this.initialized = true;
      this.closed = false;
      this.healthy = true;
      this.unhealthyError = null;
      return this;
    } catch (error) {
      try {
        this.database?.close();
      } catch (_closeError) {
        // Giữ nguyên lỗi khởi tạo ban đầu
      }
      this.database = null;
      this.releaseWriterLock();
      throw new DurableExecutionDatabaseError(
        `Không thể khởi tạo durable execution database: ${error.message}`,
        {
          code: 'DATABASE_INITIALIZATION_FAILED',
          cause: error,
          details: {
            databasePath: this.databasePath,
            ...(error instanceof DurableExecutionDatabaseError
              ? {
                  causeCode: error.code,
                  ...(error.details || {}),
                }
              : {}),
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

  assertWritable() {
    this.assertOpen();

    if (!this.healthy) {
      throw new DurableExecutionDatabaseError(
        'Durable execution database đã vào trạng thái không an toàn. Ứng dụng phải khởi động lại trước khi dispatch task mới.',
        {
          code: 'DATABASE_UNHEALTHY',
          cause: this.unhealthyError,
          details: {
            databasePath: this.databasePath,
          },
        },
      );
    }
  }

  acquireWriterLock() {
    if (this.lockOwned) return;

    const lockContent = JSON.stringify({
      pid: process.pid,
      databasePath: this.databasePath,
      acquiredAt: new Date().toISOString(),
    });

    try {
      const descriptor = fs.openSync(
        this.lockPath,
        'wx',
        0o600,
      );
      try {
        fs.writeFileSync(
          descriptor,
          lockContent,
          'utf8',
        );
        fs.fsyncSync(descriptor);
      } finally {
        fs.closeSync(descriptor);
      }
      this.lockOwned = true;
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }

    let lockOwner = null;
    try {
      lockOwner = JSON.parse(
        fs.readFileSync(this.lockPath, 'utf8'),
      );
    } catch (_error) {
      // Lock không đọc được được xem là stale.
    }

    const ownerPid = Number(lockOwner?.pid);
    let ownerIsAlive = false;

    if (Number.isInteger(ownerPid) && ownerPid > 0) {
      try {
        process.kill(ownerPid, 0);
        ownerIsAlive = true;
      } catch (error) {
        ownerIsAlive = error.code === 'EPERM';
      }
    }

    if (ownerIsAlive) {
      throw new DurableExecutionDatabaseError(
        `Database đang được writer process ${ownerPid} sử dụng.`,
        {
          code: 'DATABASE_WRITER_LOCKED',
          details: {
            databasePath: this.databasePath,
            lockPath: this.lockPath,
            ownerPid,
          },
        },
      );
    }

    fs.rmSync(this.lockPath, { force: true });
    this.acquireWriterLock();
  }

  releaseWriterLock() {
    if (!this.lockOwned) return;

    try {
      fs.rmSync(this.lockPath, { force: true });
    } finally {
      this.lockOwned = false;
    }
  }

  assertSchemaVersionCompatible() {
    this.assertOpen();
    const hasMigrationsTable = Boolean(
      this.getScalar(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
      ),
    );
    if (!hasMigrationsTable) return;

    const currentVersion =
      Number(
        this.getScalar(
          'SELECT COALESCE(MAX(version), 0) FROM schema_migrations',
        ),
      ) || 0;

    if (currentVersion > CURRENT_SCHEMA_VERSION) {
      throw new DurableExecutionDatabaseError(
        `Database đang dùng schema version ${currentVersion}, mới hơn phiên bản ứng dụng hiện tại (hỗ trợ tối đa schema ${CURRENT_SCHEMA_VERSION}). Vui lòng cập nhật Daily Podcast Studio lên phiên bản mới hơn.`,
        {
          code: 'DATABASE_SCHEMA_NEWER_THAN_APP',
          details: {
            expected: CURRENT_SCHEMA_VERSION,
            actual: currentVersion,
          },
        },
      );
    }
  }

  runMigrations() {
    this.assertOpen();
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    const currentVersion =
      Number(
        this.getScalar(
          'SELECT COALESCE(MAX(version), 0) FROM schema_migrations',
        ),
      ) || 0;

    if (currentVersion > CURRENT_SCHEMA_VERSION) {
      throw new DurableExecutionDatabaseError(
        `Database đang dùng schema version ${currentVersion}, mới hơn phiên bản ứng dụng hiện tại (hỗ trợ tối đa schema ${CURRENT_SCHEMA_VERSION}). Vui lòng cập nhật Daily Podcast Studio lên phiên bản mới hơn.`,
        {
          code: 'DATABASE_SCHEMA_NEWER_THAN_APP',
          details: {
            expected: CURRENT_SCHEMA_VERSION,
            actual: currentVersion,
          },
        },
      );
    }

    for (const migration of MIGRATIONS) {
      if (migration.version <= currentVersion) continue;

      this.transaction(() => {
        this.database.exec(migration.statements);
        this.database
          .prepare(
            `
              INSERT INTO schema_migrations (
                version,
                applied_at
              ) VALUES (?, ?)
            `,
          )
          .run(migration.version, new Date().toISOString());
      }, { persist: false });
    }

    const migratedVersion =
      Number(
        this.getScalar(
          'SELECT COALESCE(MAX(version), 0) FROM schema_migrations',
        ),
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

  markUnhealthy(error) {
    const persistError =
      error instanceof DurableExecutionDatabaseError &&
      error.code === 'DATABASE_PERSIST_FAILED'
        ? error
        : new DurableExecutionDatabaseError(
            `Không thể lưu durable execution database: ${error.message}`,
            {
              code: 'DATABASE_PERSIST_FAILED',
              cause: error,
              details: {
                databasePath: this.databasePath,
              },
            },
          );
    this.healthy = false;
    this.unhealthyError = persistError;
    return persistError;
  }

  recordDurableCommit({ checkpoint = false } = {}) {
    try {
      if (this.onBeforePersist) {
        this.onBeforePersist({
          databasePath: this.databasePath,
          checkpoint,
        });
      }
      if (checkpoint) {
        this.database.pragma('wal_checkpoint(PASSIVE)');
      }
      this.persistCount += 1;
    } catch (error) {
      throw this.markUnhealthy(error);
    }
  }

  run(sql, parameters = []) {
    this.assertWritable();
    const params = normalizeParameters(parameters);
    try {
      if (this.transactionDepth === 0 && this.onBeforePersist) {
        try {
          this.onBeforePersist({
            databasePath: this.databasePath,
            sql,
          });
        } catch (hookError) {
          throw this.markUnhealthy(hookError);
        }
      }

      if (params.length === 0) {
        try {
          this.database.prepare(sql).run();
        } catch (prepareError) {
          if (
            prepareError instanceof RangeError &&
            /more than one statement/i.test(prepareError.message)
          ) {
            this.database.exec(sql);
          } else {
            throw prepareError;
          }
        }
      } else {
        this.database.prepare(sql).run(...params);
      }

      if (this.transactionDepth === 0) {
        this.persistCount += 1;
      }
    } catch (error) {
      if (error instanceof DurableExecutionDatabaseError) {
        throw error;
      }
      if (isFatalSqliteError(error)) {
        throw this.markUnhealthy(error);
      }
      throw this.wrapDatabaseError(error, sql);
    }
  }

  query(sql, parameters = []) {
    this.assertOpen();
    const params = normalizeParameters(parameters);

    try {
      const statement = this.database.prepare(sql);
      if (!statement.reader) {
        statement.run(...params);
        return [];
      }
      return statement.all(...params);
    } catch (error) {
      throw this.wrapDatabaseError(error, sql);
    }
  }

  get(sql, parameters = []) {
    this.assertOpen();
    const params = normalizeParameters(parameters);

    try {
      const statement = this.database.prepare(sql);
      if (!statement.reader) {
        statement.run(...params);
        return null;
      }
      const row = statement.get(...params);
      return row ?? null;
    } catch (error) {
      throw this.wrapDatabaseError(error, sql);
    }
  }

  getScalar(sql, parameters = []) {
    const row = this.get(sql, parameters);
    if (!row) return null;
    return Object.values(row)[0] ?? null;
  }

  transaction(operation, { persist = true } = {}) {
    this.assertWritable();
    const isRootTransaction = this.transactionDepth === 0;

    if (isRootTransaction) {
      this.database.exec('BEGIN IMMEDIATE TRANSACTION;');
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
        if (persist && this.onBeforePersist) {
          try {
            this.onBeforePersist({
              databasePath: this.databasePath,
              transaction: true,
            });
          } catch (hookError) {
            try {
              this.database.exec('ROLLBACK;');
            } catch (_rollbackError) {}
            throw this.markUnhealthy(hookError);
          }
        }
        try {
          this.database.exec('COMMIT;');
        } catch (commitError) {
          if (isFatalSqliteError(commitError)) {
            throw this.markUnhealthy(commitError);
          }
          throw commitError;
        }
        if (persist) {
          this.persistCount += 1;
        }
      }

      return result;
    } catch (error) {
      this.transactionDepth = Math.max(
        0,
        this.transactionDepth - 1,
      );

      if (isRootTransaction && this.database?.inTransaction) {
        try {
          this.database.exec('ROLLBACK;');
        } catch (_rollbackError) {
          // Giữ lỗi nghiệp vụ ban đầu.
        }
      }

      if (error instanceof DurableExecutionDatabaseError) {
        throw error;
      }

      if (isFatalSqliteError(error)) {
        throw this.markUnhealthy(error);
      }

      throw this.wrapDatabaseError(error);
    }
  }

  persist() {
    this.assertWritable();
    this.recordDurableCommit({ checkpoint: true });
  }

  isHealthy() {
    return this.healthy;
  }

  getHealthState() {
    return {
      healthy: this.healthy,
      persistCount: this.persistCount,
      error: this.unhealthyError
        ? {
            code: this.unhealthyError.code,
            message: this.unhealthyError.message,
          }
        : null,
    };
  }

  getSchemaVersion() {
    return Number(
      this.getScalar(
        'SELECT COALESCE(MAX(version), 0) FROM schema_migrations',
      ) || 0,
    );
  }

  getDatabaseStats() {
    this.assertOpen();
    const pageCount = Number(
      this.getScalar('PRAGMA page_count;') || 0,
    );
    const pageSize = Number(
      this.getScalar('PRAGMA page_size;') || 0,
    );
    const freelistCount = Number(
      this.getScalar('PRAGMA freelist_count;') || 0,
    );
    const approxBytes = pageCount * pageSize;
    const readFileSize = (targetPath) => {
      try {
        return fs.existsSync(targetPath) ? fs.statSync(targetPath).size : 0;
      } catch (_error) {
        return 0;
      }
    };
    const mainFileSizeBytes = readFileSize(this.databasePath);
    const walSizeBytes = readFileSize(`${this.databasePath}-wal`);
    const shmSizeBytes = readFileSize(`${this.databasePath}-shm`);
    const fileSizeBytes = mainFileSizeBytes + walSizeBytes + shmSizeBytes;
    return {
      pageCount,
      pageSize,
      freelistCount,
      approxBytes,
      fileSizeBytes,
      mainFileSizeBytes,
      walSizeBytes,
    };
  }

  vacuum() {
    this.assertWritable();
    if (this.transactionDepth > 0) {
      throw new DurableExecutionDatabaseError(
        'Không thể chạy VACUUM bên trong transaction.',
        {
          code: 'VACUUM_INSIDE_TRANSACTION',
          details: {
            databasePath: this.databasePath,
          },
        },
      );
    }

    try {
      if (this.onBeforePersist) {
        this.onBeforePersist({
          databasePath: this.databasePath,
          vacuum: true,
        });
      }
      this.database.exec('VACUUM;');
      this.database.pragma('wal_checkpoint(TRUNCATE)');
      this.persistCount += 1;
      return this.getDatabaseStats();
    } catch (error) {
      if (error instanceof DurableExecutionDatabaseError) {
        throw error;
      }
      if (isFatalSqliteError(error)) {
        throw this.markUnhealthy(error);
      }
      throw this.wrapDatabaseError(error, 'VACUUM;');
    }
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
      if (this.healthy) {
        try {
          this.database.pragma('wal_checkpoint(TRUNCATE)');
        } catch (_checkpointError) {
          // Bỏ qua nếu không thể checkpoint lúc đóng DB
        }
      }
    } finally {
      this.database.close();
      this.database = null;
      this.closed = true;
      this.initialized = false;
      this.releaseWriterLock();
    }
  }
}

module.exports = {
  CURRENT_SCHEMA_VERSION,
  MIGRATIONS,
  DurableExecutionDatabase,
  DurableExecutionDatabaseError,
};
