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
  TaskExecutor,
  TASK_ERROR_CATEGORIES,
} = require('../../electron/task-executors/index.cjs');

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

    console.log('--- 13. Nhiều transaction liên tiếp không mất committed execution ---');
    {
      const tempDirectory = path.join(rootDirectory, 'sequential-transactions');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner, store } =
        await environment.initialize();

      for (let index = 1; index <= 25; index += 1) {
        await taskRunner.execute({
          executionId: `sequential-${index}`,
          idempotencyKey: `sequential-key-${index}`,
          taskType: executor.taskType,
          projectContext,
          input: {
            value: index,
          },
        });
      }

      assert.strictEqual(
        store.listTaskExecutions({ limit: 100 }).length,
        25,
      );
      environment.database.close();

      const reopenedEnvironment = createEnvironment(
        tempDirectory,
        executor,
      );
      const {
        store: reopenedStore,
      } = await reopenedEnvironment.initialize();

      assert.strictEqual(
        reopenedStore.listTaskExecutions({ limit: 100 }).length,
        25,
      );
      assert.strictEqual(
        reopenedStore.getTaskExecution('sequential-25').status,
        TASK_EXECUTION_STATUSES.COMPLETED,
      );
      reopenedEnvironment.database.close();
    }
    console.log('✅ 25 transaction liên tiếp được giữ sau restart.');

    console.log('--- 14. Nhiều yêu cầu ghi gần đồng thời được tuần tự hóa trong main process ---');
    {
      const tempDirectory = path.join(rootDirectory, 'near-concurrent');
      const executor = new MockExecutor({
        run: async (context) => {
          await new Promise((resolve) =>
            setTimeout(resolve, context.input.delay),
          );
          return {
            value: context.input.value,
          };
        },
      });
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner, store } =
        await environment.initialize();

      const results = await Promise.all(
        Array.from({ length: 20 }, (_value, index) =>
          taskRunner.execute({
            executionId: `concurrent-${index}`,
            idempotencyKey: `concurrent-key-${index}`,
            taskType: executor.taskType,
            projectContext,
            input: {
              value: index,
              delay: index % 3,
            },
          }),
        ),
      );

      assert.strictEqual(results.length, 20);
      assert.strictEqual(executor.runCount, 20);
      assert.strictEqual(
        store.listTaskExecutions({ limit: 100 }).filter(
          (execution) =>
            execution.status === TASK_EXECUTION_STATUSES.COMPLETED,
        ).length,
        20,
      );
      environment.database.close();
    }
    console.log('✅ Các write gần đồng thời không ghi đè snapshot của nhau.');

    console.log('--- 15. Persist lỗi đưa database vào fail-stop và chặn dispatch ---');
    {
      const tempDirectory = path.join(rootDirectory, 'persist-failure');
      const databasePath = path.join(
        tempDirectory,
        'workflow-runtime.sqlite',
      );
      let writeCount = 0;
      let failWrites = false;
      const {
        writePrivateFileAtomic,
      } = require('../../electron/atomic-file.cjs');
      const database = new DurableExecutionDatabase({
        databasePath,
        atomicWriter: (targetPath, content) => {
          writeCount += 1;
          if (failWrites) {
            const error = new Error('Injected disk failure');
            error.code = 'ENOSPC';
            throw error;
          }
          writePrivateFileAtomic(targetPath, content);
        },
      });
      await database.initialize();
      const store = new DurableExecutionStore({ database });
      const executor = new MockExecutor();
      const registry = new TaskExecutorRegistry();
      registry.register(executor);
      const taskRunner = new DurableTaskRunner({
        registry,
        store,
      });
      const initialWriteCount = writeCount;
      failWrites = true;

      await assertRejectsWithCode(
        () =>
          taskRunner.execute({
            executionId: 'persist-failure-001',
            idempotencyKey: 'persist-failure-key-001',
            taskType: executor.taskType,
            projectContext,
            input: {},
          }),
        'DATABASE_UNHEALTHY',
      );

      assert.strictEqual(executor.runCount, 0);
      assert.strictEqual(database.isHealthy(), false);
      assert.ok(writeCount > initialWriteCount);

      await assertRejectsWithCode(
        () =>
          taskRunner.execute({
            executionId: 'persist-failure-002',
            idempotencyKey: 'persist-failure-key-002',
            taskType: executor.taskType,
            projectContext,
            input: {},
          }),
        'DATABASE_UNHEALTHY',
      );

      assert.strictEqual(executor.runCount, 0);
      database.close();
    }
    console.log('✅ Persist lỗi chặn side effect và mọi dispatch kế tiếp.');

    console.log('--- 16. Interrupted atomic write giữ database committed trước đó ---');
    {
      const tempDirectory = path.join(rootDirectory, 'interrupted-write');
      const executor = new MockExecutor();
      const environment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { taskRunner } = await environment.initialize();

      await taskRunner.execute({
        executionId: 'committed-before-interruption',
        idempotencyKey: 'committed-before-interruption-key',
        taskType: executor.taskType,
        projectContext,
        input: {
          value: 'safe',
        },
      });
      environment.database.close();

      const interruptedTempPath =
        `${environment.databasePath}.simulated-crash.tmp`;
      fs.writeFileSync(
        interruptedTempPath,
        Buffer.from('partial snapshot'),
      );

      const reopenedEnvironment = createEnvironment(
        tempDirectory,
        executor,
      );
      const { store } = await reopenedEnvironment.initialize();

      assert.strictEqual(
        store.getTaskExecution(
          'committed-before-interruption',
        ).status,
        TASK_EXECUTION_STATUSES.COMPLETED,
      );
      assert.strictEqual(
        fs.existsSync(interruptedTempPath),
        true,
      );
      reopenedEnvironment.database.close();
    }
    console.log('✅ File tạm dở dang không thay thế database committed.');

    console.log('--- 17. Writer lock ngăn hai database instance cùng ghi ---');
    {
      const tempDirectory = path.join(rootDirectory, 'writer-lock');
      const databasePath = path.join(
        tempDirectory,
        'workflow-runtime.sqlite',
      );
      const firstDatabase = new DurableExecutionDatabase({
        databasePath,
      });
      await firstDatabase.initialize();
      const secondDatabase = new DurableExecutionDatabase({
        databasePath,
      });

      await assertRejectsWithCode(
        () => secondDatabase.initialize(),
        'DATABASE_INITIALIZATION_FAILED',
      );

      firstDatabase.close();

      const thirdDatabase = new DurableExecutionDatabase({
        databasePath,
      });
      await thirdDatabase.initialize();
      assert.strictEqual(thirdDatabase.isHealthy(), true);
      thirdDatabase.close();
    }
    console.log('✅ Chỉ một writer process được sở hữu database.');

    console.log('--- 18. Stale writer lock được phục hồi an toàn ---');
    {
      const tempDirectory = path.join(rootDirectory, 'stale-lock');
      const databasePath = path.join(
        tempDirectory,
        'workflow-runtime.sqlite',
      );
      fs.mkdirSync(tempDirectory, { recursive: true });
      fs.writeFileSync(
        `${databasePath}.lock`,
        JSON.stringify({
          pid: 999999999,
          databasePath,
        }),
      );
      const database = new DurableExecutionDatabase({
        databasePath,
      });

      await database.initialize();
      assert.strictEqual(database.isHealthy(), true);
      database.close();
      assert.strictEqual(
        fs.existsSync(`${databasePath}.lock`),
        false,
      );
    }
    console.log('✅ Lock của process đã chết không chặn restart.');

    console.log('--- 19. Progress volume lớn chỉ persist theo lifecycle boundary ---');
    {
      const tempDirectory = path.join(rootDirectory, 'progress-volume');
      const executor = new MockExecutor({
        run: async (context) => {
          for (let index = 0; index < 1000; index += 1) {
            context.reportProgress?.({
              current: index + 1,
              total: 1000,
            });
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
      const persistCountBefore =
        environment.database.getHealthState().persistCount;

      await taskRunner.execute({
        executionId: 'progress-001',
        idempotencyKey: 'progress-key',
        taskType: executor.taskType,
        projectContext,
        input: {},
      });

      const persistDelta =
        environment.database.getHealthState().persistCount -
        persistCountBefore;
      const progressEvents = store
        .listExecutionEvents('progress-001')
        .filter(
          (event) => event.eventType === 'task-progress',
        );

      assert.strictEqual(progressEvents.length, 100);
      assert.ok(
        persistDelta <= 2,
        `Progress tạo quá nhiều snapshot: ${persistDelta}`,
      );
      assert.strictEqual(
        progressEvents.at(-1).metadata.current,
        1000,
      );
      environment.database.close();
    }
    console.log('✅ 1.000 progress events chỉ giữ 100 event cuối và không export 1.000 lần.');

    console.log('--- 20. Trùng file_path và artifact_type tự động tăng version ---');
    {
      const tempDirectory = path.join(rootDirectory, 'artifact-versioning');
      const environment = createEnvironment(tempDirectory, new MockExecutor());
      const { store } = await environment.initialize();

      store.createTaskExecution({
        executionId: 'exec-ver-1',
        taskType: 'mock.task',
        projectContext,
        input: {},
        idempotencyKey: 'idemp-ver-1',
      });

      const art1 = store.createArtifact({
        projectId: projectContext.projectId,
        executionId: 'exec-ver-1',
        artifactType: 'project-output',
        filePath: '/tmp/generated.md',
        version: 1,
      });
      assert.strictEqual(art1.version, 1);

      const art2 = store.createArtifact({
        projectId: projectContext.projectId,
        executionId: 'exec-ver-1',
        artifactType: 'project-output',
        filePath: '/tmp/generated.md',
        version: 1,
      });
      assert.strictEqual(art2.version, 2, 'Artifact trùng file_path phải tự động tăng lên version 2');

      const art3 = store.createArtifact({
        projectId: projectContext.projectId,
        executionId: 'exec-ver-1',
        artifactType: 'project-output',
        filePath: '/tmp/generated.md',
        version: 1,
      });
      assert.strictEqual(art3.version, 3, 'Artifact tiếp tục tăng lên version 3');

      environment.database.close();
    }
    console.log('✅ Trùng file_path và artifact_type tự động tăng version an toàn.');

    console.log('--- 21. Schema mới hơn phiên bản ứng dụng báo mã DATABASE_SCHEMA_NEWER_THAN_APP ---');
    {
      const tempDirectory = path.join(rootDirectory, 'schema-newer-than-app');
      const databasePath = path.join(tempDirectory, 'workflow-runtime.sqlite');
      const futureVersion = CURRENT_SCHEMA_VERSION + 1;

      const seedDb = new DurableExecutionDatabase({
        databasePath,
        logger: console,
      });
      await seedDb.initialize();
      seedDb.run(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
        [futureVersion, new Date().toISOString()],
      );
      seedDb.close();

      const bytesBefore = fs.readFileSync(databasePath);
      const olderAppDb = new DurableExecutionDatabase({
        databasePath,
        logger: console,
      });

      let caughtError = null;
      try {
        await olderAppDb.initialize();
      } catch (error) {
        caughtError = error;
      }

      assert.ok(caughtError, 'Phải ném lỗi khi mở DB có schema mới hơn app');
      assert.strictEqual(caughtError.code, 'DATABASE_INITIALIZATION_FAILED');
      assert.strictEqual(caughtError.cause?.code, 'DATABASE_SCHEMA_NEWER_THAN_APP');
      assert.strictEqual(caughtError.details?.causeCode, 'DATABASE_SCHEMA_NEWER_THAN_APP');
      assert.strictEqual(caughtError.details?.expected, CURRENT_SCHEMA_VERSION);
      assert.strictEqual(caughtError.details?.actual, futureVersion);
      assert.strictEqual(
        fs.existsSync(olderAppDb.lockPath),
        false,
        'Writer lock phải được giải phóng sau khi khởi tạo thất bại',
      );
      assert.deepStrictEqual(
        fs.readFileSync(databasePath),
        bytesBefore,
        'Không được ghi đè file DB khi schema mới hơn phiên bản ứng dụng',
      );
    }
    console.log('✅ Schema mới hơn app trả mã DATABASE_SCHEMA_NEWER_THAN_APP và giữ nguyên file DB.');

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
