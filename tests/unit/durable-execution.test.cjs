'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  CURRENT_SCHEMA_VERSION,
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  ARTIFACT_STATUSES,
  TASK_EXECUTION_STATUSES,
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const {
  DurableTaskRunner,
} = require('../../electron/durable-task-runner.cjs');
const {
  DurableExecutionRecovery,
} = require('../../electron/durable-execution-recovery.cjs');
const {
  TaskExecutorRegistry,
} = require('../../electron/task-executor-registry.cjs');
const {
  TaskExecutor,
  TASK_ERROR_CATEGORIES,
} = require('../../electron/task-executor.cjs');

const projectContext = Object.freeze({
  projectId: 'durable-project',
  projectDirectory: '/projects/durable-project',
});

class MockExecutor extends TaskExecutor {
  constructor({
    taskType = 'test.durable',
    run,
  } = {}) {
    super(taskType);
    this.runCount = 0;
    this.runImplementation =
      run ||
      (async (context) => ({
        value: context.input.value,
      }));
  }

  async run(context) {
    this.runCount += 1;
    return this.runImplementation(context);
  }
}

function createEnvironment(tempDirectory, executor) {
  const databasePath = path.join(
    tempDirectory,
    'workflow-runtime.sqlite',
  );
  const database = new DurableExecutionDatabase({
    databasePath,
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });

  return {
    databasePath,
    database,
    async initialize() {
      await database.initialize();
      const store = new DurableExecutionStore({
        database,
      });
      const registry = new TaskExecutorRegistry();
      registry.register(executor);
      const taskRunner = new DurableTaskRunner({
        registry,
        store,
        logger: {
          info() {},
          warn() {},
          error() {},
        },
      });
      const recovery = new DurableExecutionRecovery({
        store,
        taskRunner,
        logger: {
          info() {},
          warn() {},
          error() {},
        },
      });

      return {
        store,
        registry,
        taskRunner,
        recovery,
      };
    },
  };
}

async function assertRejectsWithCode(action, code) {
  try {
    await action();
    assert.fail(`Phải phát sinh lỗi ${code}.`);
  } catch (error) {
    assert.strictEqual(error.code, code);
    return error;
  }
}

async function main() {
  const rootDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'daily-podcast-durable-'),
  );

  console.log('🧪 Bắt đầu Unit Test Durable Execution & Persistence...');

  try {
    console.log('--- 1. SQLite initialization và schema migration ---');
    {
      const tempDirectory = path.join(rootDirectory, 'initialize');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );

      await environment.initialize();

      assert.strictEqual(
        environment.database.getSchemaVersion(),
        CURRENT_SCHEMA_VERSION,
      );
      assert.strictEqual(
        fs.existsSync(environment.databasePath),
        true,
      );

      const tables = environment.database
        .query(`
          SELECT name
          FROM sqlite_master
          WHERE type = 'table'
          ORDER BY name
        `)
        .map((row) => row.name);

      assert.ok(tables.includes('workflow_definitions'));
      assert.ok(tables.includes('workflow_instances'));
      assert.ok(tables.includes('task_executions'));
      assert.ok(tables.includes('artifacts'));
      assert.ok(tables.includes('execution_events'));
      environment.database.close();
    }
    console.log('✅ SQLite và schema version được khởi tạo đúng.');

    console.log('--- 2. Transaction rollback ---');
    {
      const tempDirectory = path.join(rootDirectory, 'rollback');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { store } = await environment.initialize();

      assert.throws(
        () =>
          store.transaction(() => {
            store.createTaskExecution({
              executionId: 'rollback-001',
              taskType: executor.taskType,
              projectContext,
              input: {},
              idempotencyKey: 'rollback-key',
            });
            throw new Error('rollback requested');
          }),
        /rollback requested/,
      );

      assert.strictEqual(
        store.getTaskExecution('rollback-001'),
        null,
      );
      environment.database.close();
    }
    console.log('✅ Transaction rollback không để lại dữ liệu dở dang.');

    console.log('--- 3. Task lifecycle và execution history ---');
    {
      const tempDirectory = path.join(rootDirectory, 'lifecycle');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner, store } =
        await environment.initialize();

      const result = await taskRunner.execute({
        executionId: 'lifecycle-001',
        idempotencyKey: 'lifecycle-key',
        taskType: executor.taskType,
        projectContext,
        input: {
          value: 42,
        },
      });
      const execution =
        store.getTaskExecution('lifecycle-001');
      const events =
        store.listExecutionEvents('lifecycle-001');

      assert.strictEqual(result.output.value, 42);
      assert.strictEqual(
        execution.status,
        TASK_EXECUTION_STATUSES.COMPLETED,
      );
      assert.strictEqual(execution.attempt, 1);
      assert.deepStrictEqual(
        execution.projectContext,
        projectContext,
      );
      assert.deepStrictEqual(execution.output, {
        value: 42,
      });
      assert.deepStrictEqual(
        events.map((event) => event.eventType),
        [
          'task-created',
          'task-dispatched',
          'task-completed',
        ],
      );
      environment.database.close();
    }
    console.log('✅ Task lifecycle được lưu đầy đủ.');

    console.log('--- 4. Completed task không chạy lại ---');
    {
      const tempDirectory = path.join(rootDirectory, 'reuse');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner } = await environment.initialize();
      const request = {
        executionId: 'reuse-001',
        idempotencyKey: 'reuse-key',
        taskType: executor.taskType,
        projectContext,
        input: {
          value: 'completed-once',
        },
      };

      const firstResult =
        await taskRunner.execute(request);
      const secondResult =
        await taskRunner.execute(request);

      assert.strictEqual(executor.runCount, 1);
      assert.strictEqual(
        firstResult.durable.reused,
        false,
      );
      assert.strictEqual(
        secondResult.durable.reused,
        true,
      );
      assert.deepStrictEqual(
        secondResult.output,
        firstResult.output,
      );
      environment.database.close();
    }
    console.log('✅ Completed execution được reuse, không phát side effect lần hai.');

    console.log('--- 5. Duplicate concurrent dispatch bị chặn ---');
    {
      const tempDirectory = path.join(rootDirectory, 'duplicate');
      let releaseExecution;
      const executor = new MockExecutor({
        run: () =>
          new Promise((resolve) => {
            releaseExecution = resolve;
          }),
      });
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner } = await environment.initialize();
      const request = {
        executionId: 'duplicate-001',
        idempotencyKey: 'duplicate-key',
        taskType: executor.taskType,
        projectContext,
        input: {},
      };
      const firstPromise = taskRunner.execute(request);

      await new Promise((resolve) => setImmediate(resolve));

      await assertRejectsWithCode(
        () => taskRunner.execute(request),
        'DUPLICATE_TASK_DISPATCH',
      );

      releaseExecution({
        completed: true,
      });
      await firstPromise;
      assert.strictEqual(executor.runCount, 1);
      environment.database.close();
    }
    console.log('✅ Cùng idempotency key không thể chạy đồng thời.');

    console.log('--- 6. Idempotency key conflict bị chặn ---');
    {
      const tempDirectory = path.join(rootDirectory, 'idempotency');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner } = await environment.initialize();

      await taskRunner.execute({
        executionId: 'idempotency-001',
        idempotencyKey: 'business-task-key',
        taskType: executor.taskType,
        projectContext,
        input: {
          value: 1,
        },
      });

      await assertRejectsWithCode(
        () =>
          taskRunner.execute({
            executionId: 'idempotency-002',
            idempotencyKey: 'business-task-key',
            taskType: executor.taskType,
            projectContext,
            input: {
              value: 2,
            },
          }),
        'IDEMPOTENCY_KEY_CONFLICT',
      );

      assert.strictEqual(executor.runCount, 1);
      environment.database.close();
    }
    console.log('✅ Idempotency key không thể bị chiếm bởi execution khác.');

    console.log('--- 7. Artifact commit trước trạng thái Completed ---');
    {
      const tempDirectory = path.join(rootDirectory, 'artifact');
      fs.mkdirSync(tempDirectory, { recursive: true });
      const artifactPath = path.join(
        tempDirectory,
        'audio1.wav',
      );
      fs.writeFileSync(
        artifactPath,
        Buffer.from('valid-audio-data'),
      );
      const executor = new MockExecutor({
        run: async () => ({
          asset: {
            kind: 'audio/wav',
            filePath: artifactPath,
            relativePath: 'audio/audio1.wav',
            version: 1,
          },
        }),
      });
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner, store } =
        await environment.initialize();

      const result = await taskRunner.execute({
        executionId: 'artifact-001',
        idempotencyKey: 'artifact-key',
        taskType: executor.taskType,
        projectContext,
        input: {},
      });
      const artifacts =
        store.listArtifactsByExecution('artifact-001');

      assert.strictEqual(artifacts.length, 1);
      assert.strictEqual(
        artifacts[0].status,
        ARTIFACT_STATUSES.COMMITTED,
      );
      assert.ok(artifacts[0].checksum);
      assert.strictEqual(
        result.durable.artifacts[0].sizeBytes,
        Buffer.byteLength('valid-audio-data'),
      );
      assert.strictEqual(
        store.getTaskExecution('artifact-001').status,
        TASK_EXECUTION_STATUSES.COMPLETED,
      );
      environment.database.close();
    }
    console.log('✅ Artifact được xác minh và commit trước Completed.');

    console.log('--- 8. Output file bị thiếu không được Completed ---');
    {
      const tempDirectory = path.join(rootDirectory, 'missing-output');
      const missingPath = path.join(
        tempDirectory,
        'missing.wav',
      );
      const executor = new MockExecutor({
        run: async () => ({
          asset: {
            kind: 'audio/wav',
            filePath: missingPath,
          },
        }),
      });
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner, store } =
        await environment.initialize();

      await assertRejectsWithCode(
        () =>
          taskRunner.execute({
            executionId: 'missing-001',
            idempotencyKey: 'missing-key',
            taskType: executor.taskType,
            projectContext,
            input: {},
          }),
        'ARTIFACT_MISSING',
      );

      assert.strictEqual(
        store.getTaskExecution('missing-001').status,
        TASK_EXECUTION_STATUSES.FAILED,
      );
      assert.strictEqual(
        store.listArtifactsByExecution('missing-001')[0].status,
        ARTIFACT_STATUSES.MISSING,
      );
      environment.database.close();
    }
    console.log('✅ Missing artifact ngăn task chuyển Completed.');

    console.log('--- 9. Completed artifact bị xóa cần reconciliation ---');
    {
      const tempDirectory = path.join(rootDirectory, 'deleted-artifact');
      fs.mkdirSync(tempDirectory, { recursive: true });
      const artifactPath = path.join(
        tempDirectory,
        'result.txt',
      );
      fs.writeFileSync(artifactPath, 'durable result');
      const executor = new MockExecutor({
        run: async () => ({
          outputFile: {
            kind: 'text/plain',
            filePath: artifactPath,
          },
        }),
      });
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner, store, recovery } =
        await environment.initialize();

      await taskRunner.execute({
        executionId: 'deleted-001',
        idempotencyKey: 'deleted-key',
        taskType: executor.taskType,
        projectContext,
        input: {},
      });
      fs.unlinkSync(artifactPath);

      const reconciliation =
        recovery.reconcileCompletedExecution('deleted-001');

      assert.strictEqual(
        reconciliation.status,
        TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION,
      );
      assert.strictEqual(
        reconciliation.artifacts[0].status,
        ARTIFACT_STATUSES.MISSING,
      );
      environment.database.close();
    }
    console.log('✅ Completed task bị mất artifact được chuyển reconciliation.');

    console.log('--- 10. Startup recovery không tự động retry ---');
    {
      const tempDirectory = path.join(rootDirectory, 'recovery');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { store } = await environment.initialize();

      store.createTaskExecution({
        executionId: 'running-before-crash',
        taskType: executor.taskType,
        projectContext,
        input: {},
        idempotencyKey: 'running-before-crash-key',
      });
      store.markTaskRunning('running-before-crash');
      store.createTaskExecution({
        executionId: 'pending-before-crash',
        taskType: executor.taskType,
        projectContext,
        input: {},
        idempotencyKey: 'pending-before-crash-key',
      });
      environment.database.close();

      const reopenedEnvironment = createEnvironment(
        tempDirectory,
        executor,
      );
      const {
        store: reopenedStore,
        recovery,
      } = await reopenedEnvironment.initialize();
      const report = recovery.reconcileStartup();

      assert.strictEqual(report.reconciled, 2);
      assert.strictEqual(report.automaticRetry, false);
      assert.strictEqual(executor.runCount, 0);
      assert.strictEqual(
        reopenedStore.getTaskExecution(
          'running-before-crash',
        ).status,
        TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION,
      );
      assert.strictEqual(
        reopenedStore.getTaskExecution(
          'pending-before-crash',
        ).status,
        TASK_EXECUTION_STATUSES.INTERRUPTED,
      );
      reopenedEnvironment.database.close();
    }
    console.log('✅ Restart đánh dấu Interrupted/Reconciliation và không retry.');

    console.log('--- 11. Database restart/reopen giữ Project Context ---');
    {
      const tempDirectory = path.join(rootDirectory, 'reopen');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner } = await environment.initialize();

      await taskRunner.execute({
        executionId: 'reopen-001',
        idempotencyKey: 'reopen-key',
        taskType: executor.taskType,
        projectContext,
        input: {
          persisted: true,
        },
      });
      environment.database.close();

      const reopenedEnvironment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { store } = await reopenedEnvironment.initialize();
      const execution =
        store.getTaskExecution('reopen-001');

      assert.strictEqual(
        reopenedEnvironment.database.getSchemaVersion(),
        CURRENT_SCHEMA_VERSION,
      );
      assert.deepStrictEqual(
        execution.projectContext,
        projectContext,
      );
      assert.deepStrictEqual(execution.input, {
        persisted: true,
      });
      reopenedEnvironment.database.close();
    }
    console.log('✅ Reopen database giữ execution và Project Context.');

    console.log('--- 12. Cancellation được persist ---');
    {
      const tempDirectory = path.join(rootDirectory, 'cancellation');
      const executor = new MockExecutor({
        run: async (context) => {
          if (context.signal?.aborted) {
            const error = new Error('Task cancelled');
            error.code = 'ERR_ABORTED';
            throw error;
          }
          return {
            completed: true,
          };
        },
      });
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner, store } =
        await environment.initialize();
      const abortController = new AbortController();
      abortController.abort();

      const error = await assertRejectsWithCode(
        () =>
          taskRunner.execute({
            executionId: 'cancelled-001',
            idempotencyKey: 'cancelled-key',
            taskType: executor.taskType,
            projectContext,
            input: {},
            signal: abortController.signal,
          }),
        'TASK_CANCELLED',
      );

      assert.strictEqual(
        error.category,
        TASK_ERROR_CATEGORIES.CANCELLATION,
      );
      assert.strictEqual(
        store.getTaskExecution('cancelled-001').status,
        TASK_EXECUTION_STATUSES.CANCELLED,
      );
      assert.strictEqual(
        store
          .listExecutionEvents('cancelled-001')
          .at(-1).eventType,
        'task-cancelled',
      );
      environment.database.close();
    }
    console.log('✅ Cancellation status và event được lưu bền vững.');

    console.log('🎉 TOÀN BỘ TEST DURABLE EXECUTION ĐÃ VƯỢT QUA!');
  } finally {
    fs.rmSync(rootDirectory, {
      recursive: true,
      force: true,
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
