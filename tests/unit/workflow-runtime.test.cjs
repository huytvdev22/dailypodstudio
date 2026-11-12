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
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const {
  TaskExecutorRegistry,
} = require('../../electron/task-executor-registry.cjs');
const {
  TaskExecutor,
} = require('../../electron/task-executor.cjs');
const {
  BpmnTaskAdapter,
} = require('../../electron/bpmn-task-adapter.cjs');
const {
  BpmnEngineAdapter,
} = require('../../electron/bpmn-engine-adapter.cjs');
const {
  WORKFLOW_ENGINE_EVENTS,
  WORKFLOW_ENGINE_STATUSES,
  WorkflowEnginePort,
} = require('../../electron/workflow-engine-port.cjs');
const {
  WORKFLOW_STATUSES,
  WorkflowManager,
} = require('../../electron/workflow-manager.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');

const PILOT_DEFINITION_ID = 'daily-podcast-pilot';
const PILOT_DEFINITION_VERSION = 1;
const PILOT_BPMN_PATH = path.resolve(
  __dirname,
  '../fixtures/bpmn/legacy-daily-podcast-pilot.bpmn',
);
const PILOT_BPMN_XML = fs.readFileSync(
  PILOT_BPMN_PATH,
  'utf8',
);

const projectContext = Object.freeze({
  projectId: 'workflow-pilot-project',
  projectDirectory: '/projects/workflow-pilot-project',
});

const taskBindings = Object.freeze({
  GenerateScript: Object.freeze({
    taskType: 'scenario.execute',
    input: Object.freeze({
      scenario: Object.freeze({
        title: 'Generate Script',
        prompt: 'Generate a podcast script.',
      }),
    }),
  }),
  SplitScript: Object.freeze({
    taskType: 'script.split',
    input: Object.freeze({
      scriptText: 'Host: Nội dung thử nghiệm',
      options: Object.freeze({}),
    }),
  }),
});

class MockTaskExecutor extends TaskExecutor {
  constructor(taskType, runImplementation) {
    super(taskType);
    this.calls = [];
    this.runImplementation = runImplementation;
  }

  async run(context) {
    this.calls.push(context);
    return this.runImplementation(context, this.calls.length);
  }
}

class FakeEnginePort extends WorkflowEnginePort {
  constructor() {
    super();
    this.listeners = new Set();
    this.states = new Map();
    this.startRequests = [];
    this.signalRequests = [];
    this.stopRequests = [];
    this.recoverRequests = [];
    this.resumeRequests = [];
  }

  async validateDefinition(definition) {
    if (
      !definition.bpmnXml ||
      !definition.definitionId
    ) {
      throw new Error('Invalid fake definition');
    }

    return {
      valid: true,
      definitionId: definition.definitionId,
      version: definition.version,
      executableProcessIds: ['FakeProcess'],
      activities: [
        {
          activityId: 'ReviewScript',
          type: 'bpmn:UserTask',
          name: 'Review Script',
        },
      ],
    };
  }

  async startInstance(request) {
    this.startRequests.push(request);
    const state = {
      instanceId: request.instanceId,
      status: WORKFLOW_ENGINE_STATUSES.WAITING,
      activeActivities: [
        {
          activityId: 'ReviewScript',
          executionId: 'ReviewScript_fake_1',
          type: 'bpmn:UserTask',
          name: 'Review Script',
          state: 'wait',
          metadata: {},
        },
      ],
      waitingActivities: [
        {
          activityId: 'ReviewScript',
          executionId: 'ReviewScript_fake_1',
          type: 'bpmn:UserTask',
          name: 'Review Script',
          state: 'wait',
          metadata: {},
        },
      ],
      variables: {
        ...(request.variables || {}),
      },
      output: {},
      error: null,
    };
    this.states.set(request.instanceId, state);
    return state;
  }

  getExecutionState(instanceId) {
    const state = this.states.get(instanceId);
    if (!state) {
      throw new Error('Fake execution not loaded');
    }
    return state;
  }

  getActiveActivities(instanceId) {
    return this.getExecutionState(
      instanceId,
    ).activeActivities;
  }

  getWaitingActivities(instanceId) {
    return this.getExecutionState(
      instanceId,
    ).waitingActivities;
  }

  async signalActivity(instanceId, request) {
    this.signalRequests.push({
      instanceId,
      ...request,
    });
    const state = {
      ...this.getExecutionState(instanceId),
      status: WORKFLOW_ENGINE_STATUSES.COMPLETED,
      activeActivities: [],
      waitingActivities: [],
      variables: {
        ...this.getExecutionState(instanceId).variables,
        ...(request.variables || {}),
      },
      output: {
        approved:
          request.variables.reviewApproved,
      },
    };
    this.states.set(instanceId, state);
    this.emit({
      eventType:
        WORKFLOW_ENGINE_EVENTS.PROCESS_COMPLETED,
      instanceId,
      output: state.output,
    });
    return state;
  }

  async stopInstance(instanceId) {
    this.stopRequests.push(instanceId);
    const state = {
      ...this.getExecutionState(instanceId),
      status: WORKFLOW_ENGINE_STATUSES.STOPPED,
      activeActivities: [],
      waitingActivities: [],
    };
    this.states.set(instanceId, state);
    return state;
  }

  async recoverInstance(request) {
    this.recoverRequests.push(request);
    const workflowState =
      request.engineState.workflowState || {
        instanceId: request.instanceId,
        status: WORKFLOW_ENGINE_STATUSES.WAITING,
        activeActivities: [],
        waitingActivities: [],
        variables: {},
        output: {},
        error: null,
      };
    this.states.set(
      request.instanceId,
      workflowState,
    );
    return workflowState;
  }

  async resumeInstance(instanceId) {
    this.resumeRequests.push(instanceId);
    return this.getExecutionState(instanceId);
  }

  async exportState(instanceId) {
    return {
      fake: true,
      workflowState:
        this.getExecutionState(instanceId),
    };
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event) {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

async function createDatabaseEnvironment(
  rootDirectory,
  name,
) {
  const directory = path.join(
    rootDirectory,
    name,
  );
  const databasePath = path.join(
    directory,
    'workflow-runtime.sqlite',
  );
  const database =
    new DurableExecutionDatabase({
      databasePath,
      logger: {
        info() {},
        warn() {},
        error() {},
      },
    });
  await database.initialize();

  return {
    directory,
    databasePath,
    database,
    store: new DurableExecutionStore({
      database,
    }),
  };
}

function createRealRuntime(store) {
  const scenarioExecutor =
    new MockTaskExecutor(
      'scenario.execute',
      async (context, callNumber) => ({
        scriptText:
          `Host: Generated script ${callNumber}`,
        runId: context.executionId,
      }),
    );
  const splitExecutor =
    new MockTaskExecutor(
      'script.split',
      async (context) => ({
        chunks: [
          {
            sequence: 1,
            speaker: 'Host',
            text:
              context.input.scriptText ||
              'Generated script',
          },
        ],
        totalChunks: 1,
      }),
    );
  const registry = new TaskExecutorRegistry();
  registry.register(scenarioExecutor);
  registry.register(splitExecutor);
  const durableRequests = [];
  const durableResults = new Map();
  const durableTaskRunner = {
    async execute(request) {
      durableRequests.push(request);

      if (
        durableResults.has(
          request.idempotencyKey,
        )
      ) {
        return {
          ...durableResults.get(
            request.idempotencyKey,
          ),
          durable: {
            reused: true,
            status: 'completed',
          },
        };
      }

      const result = await registry
        .get(request.taskType)
        .execute(request);
      durableResults.set(
        request.idempotencyKey,
        result,
      );
      return {
        ...result,
        durable: {
          reused: false,
          status: 'completed',
        },
      };
    },
    async cancel() {
      return true;
    },
  };
  const taskAdapter = new BpmnTaskAdapter({
    durableTaskRunner,
    taskExecutorRegistry: registry,
  });
  const enginePort = new BpmnEngineAdapter({
    taskAdapter,
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });
  const manager = new WorkflowManager({
    enginePort,
    store,
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });

  return {
    registry,
    scenarioExecutor,
    splitExecutor,
    durableRequests,
    durableResults,
    taskAdapter,
    enginePort,
    manager,
  };
}

async function registerPilot(manager) {
  return manager.registerDefinition({
    definitionId: PILOT_DEFINITION_ID,
    version: PILOT_DEFINITION_VERSION,
    bpmnXml: PILOT_BPMN_XML,
    taskBindings,
    metadata: {
      name: 'Daily Podcast Pilot',
    },
    sourceReference:
      'tests/fixtures/bpmn/legacy-daily-podcast-pilot.bpmn',
  });
}

async function waitFor(
  predicate,
  {
    timeoutMs = 3000,
    intervalMs = 10,
    message = 'Timed out',
  } = {},
) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) =>
      setTimeout(resolve, intervalMs),
    );
  }

  throw new Error(message);
}

async function waitForStatus(
  manager,
  instanceId,
  status,
) {
  return waitFor(
    () => {
      const state =
        manager.getWorkflowState(instanceId);
      return state.status === status
        ? state
        : null;
    },
    {
      message:
        `Workflow ${instanceId} không đạt status ${status}.`,
    },
  );
}

async function assertRejectsWithCode(
  action,
  expectedCode,
) {
  try {
    await action();
    assert.fail(
      `Phải phát sinh lỗi ${expectedCode}.`,
    );
  } catch (error) {
    assert.strictEqual(
      error.code,
      expectedCode,
    );
    return error;
  }
}

async function main() {
  const rootDirectory = fs.mkdtempSync(
    path.join(
      os.tmpdir(),
      'daily-podcast-workflow-runtime-',
    ),
  );

  console.log(
    '🧪 Bắt đầu Unit Test BPMN Runtime & Workflow Manager...',
  );

  try {
    console.log(
      '--- 1. Schema migration Phase 4 và database reopen ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'schema-v2',
        );

      assert.strictEqual(
        environment.database.getSchemaVersion(),
        CURRENT_SCHEMA_VERSION,
      );
      assert.strictEqual(CURRENT_SCHEMA_VERSION, 6);

      const tables = environment.database
        .query(`
          SELECT name
          FROM sqlite_master
          WHERE type = 'table'
        `)
        .map((row) => row.name);

      assert.ok(
        tables.includes(
          'workflow_engine_snapshots',
        ),
      );
      assert.ok(
        tables.includes(
          'workflow_waiting_activities',
        ),
      );
      assert.ok(
        tables.includes(
          'workflow_runtime_inputs',
        ),
      );
      assert.ok(
        tables.includes(
          'workflow_activity_states',
        ),
      );
      assert.ok(
        tables.includes(
          'workflow_user_actions',
        ),
      );
      environment.database.close();

      const reopenedDatabase =
        new DurableExecutionDatabase({
          databasePath:
            environment.databasePath,
        });
      await reopenedDatabase.initialize();
      assert.strictEqual(
        reopenedDatabase.getSchemaVersion(),
        CURRENT_SCHEMA_VERSION,
      );
      reopenedDatabase.close();
    }
    console.log(
      '✅ Schema v6 migration và reopen thành công.',
    );

    console.log(
      '--- 2. Workflow Manager hoạt động với fake Engine Port ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'fake-engine',
        );
      const fakeEngine = new FakeEnginePort();
      const manager = new WorkflowManager({
        enginePort: fakeEngine,
        store: environment.store,
      });

      await manager.registerDefinition({
        definitionId: 'fake-definition',
        version: 1,
        bpmnXml: '<fake />',
        taskBindings: {},
      });
      const state = await manager.startWorkflow({
        instanceId: 'fake-instance',
        projectContext,
        definitionId: 'fake-definition',
        definitionVersion: 1,
      });

      assert.strictEqual(
        state.status,
        WORKFLOW_STATUSES.WAITING,
      );
      assert.strictEqual(
        fakeEngine.startRequests.length,
        1,
      );
      assert.strictEqual(
        fakeEngine.signalRequests.length,
        0,
      );
      assert.strictEqual(
        require.cache[
          require.resolve('bpmn-engine')
        ] === undefined,
        false,
        'bpmn-engine đã được test integration nạp trong process, nhưng FakeEnginePort không phụ thuộc API đó.',
      );

      manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Workflow Manager chỉ phụ thuộc Engine Port và thay được fake adapter.',
    );

    console.log(
      '--- 3. BPMN definition validation và unsupported task type ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'definition-validation',
        );
      const runtime =
        createRealRuntime(environment.store);

      const definition =
        await registerPilot(runtime.manager);

      assert.strictEqual(
        definition.definitionId,
        PILOT_DEFINITION_ID,
      );
      assert.strictEqual(
        definition.version,
        1,
      );
      assert.ok(
        definition.bpmnSource.includes(
          'DailyPodcastPilot',
        ),
      );

      await assertRejectsWithCode(
        () =>
          runtime.manager.registerDefinition({
            definitionId: 'unsupported',
            version: 1,
            bpmnXml: PILOT_BPMN_XML,
            taskBindings: {
              GenerateScript: {
                taskType:
                  'unsupported.executor',
              },
            },
          }),
        'UNSUPPORTED_BPMN_TASK_TYPE',
      );

      runtime.manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Definition được validate và task type lạ bị từ chối.',
    );

    console.log(
      '--- 4. Start Process, Service Task và User Task Waiting ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'start-and-wait',
        );
      const runtime =
        createRealRuntime(environment.store);
      await registerPilot(runtime.manager);

      await runtime.manager.startWorkflow({
        instanceId: 'start-wait-instance',
        projectContext,
        definitionId: PILOT_DEFINITION_ID,
        definitionVersion:
          PILOT_DEFINITION_VERSION,
        variables: {
          reviewApproved: false,
        },
      });
      const state = await waitForStatus(
        runtime.manager,
        'start-wait-instance',
        WORKFLOW_STATUSES.WAITING,
      );

      assert.strictEqual(
        runtime.scenarioExecutor.calls.length,
        1,
      );
      assert.strictEqual(
        runtime.splitExecutor.calls.length,
        0,
      );
      assert.strictEqual(
        runtime.durableRequests.length,
        1,
      );
      assert.strictEqual(
        runtime.durableRequests[0].activityId,
        'GenerateScript',
      );
      assert.strictEqual(
        state.waitingActivities[0].activityId,
        'ReviewScript',
      );
      assert.strictEqual(
        environment.store.listWaitingActivities(
          'start-wait-instance',
        ).length,
        1,
      );
      assert.ok(
        environment.store.getLatestWorkflowSnapshot(
          'start-wait-instance',
        ),
      );

      runtime.manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ BPMN gọi Durable Task Runner rồi chờ User Task thực tế.',
    );

    console.log(
      '--- 5. Approve đi qua Gateway, Split Script và Process Completed ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'approve',
        );
      const runtime =
        createRealRuntime(environment.store);
      await registerPilot(runtime.manager);

      await runtime.manager.startWorkflow({
        instanceId: 'approve-instance',
        projectContext,
        definitionId: PILOT_DEFINITION_ID,
        definitionVersion: 1,
        variables: {
          reviewApproved: false,
        },
      });
      const waiting = await waitForStatus(
        runtime.manager,
        'approve-instance',
        WORKFLOW_STATUSES.WAITING,
      );

      await runtime.manager.completeUserTask({
        instanceId: 'approve-instance',
        activityId: 'ReviewScript',
        executionId:
          waiting.waitingActivities[0]
            .executionId,
        decision: 'approve',
      });
      const completed = await waitForStatus(
        runtime.manager,
        'approve-instance',
        WORKFLOW_STATUSES.COMPLETED,
      );

      assert.strictEqual(
        runtime.scenarioExecutor.calls.length,
        1,
      );
      assert.strictEqual(
        runtime.splitExecutor.calls.length,
        1,
      );
      assert.strictEqual(
        runtime.durableRequests.at(-1).taskType,
        'script.split',
      );
      assert.strictEqual(
        completed.waitingActivities.length,
        0,
      );
      assert.ok(completed.endedAt);

      runtime.manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Approve routing do BPMN quyết định và process chỉ Completed khi engine kết thúc.',
    );

    console.log(
      '--- 6. Reject quay lại Generate Script với execution mới ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'reject-loop',
        );
      const runtime =
        createRealRuntime(environment.store);
      await registerPilot(runtime.manager);

      await runtime.manager.startWorkflow({
        instanceId: 'reject-instance',
        projectContext,
        definitionId: PILOT_DEFINITION_ID,
        definitionVersion: 1,
        variables: {
          reviewApproved: false,
        },
      });
      const firstWaiting = await waitForStatus(
        runtime.manager,
        'reject-instance',
        WORKFLOW_STATUSES.WAITING,
      );
      const firstRequest =
        runtime.durableRequests[0];

      await runtime.manager.completeUserTask({
        instanceId: 'reject-instance',
        activityId: 'ReviewScript',
        executionId:
          firstWaiting.waitingActivities[0]
            .executionId,
        decision: 'reject',
      });

      await waitFor(
        () =>
          runtime.scenarioExecutor.calls.length ===
          2,
        {
          message:
            'Reject không chạy lại GenerateScript.',
        },
      );
      const secondWaiting = await waitFor(
        () => {
          const state =
            runtime.manager.getWorkflowState(
              'reject-instance',
            );
          return state.status ===
              WORKFLOW_STATUSES.WAITING &&
            state.waitingActivities[0]
              ?.executionId !==
              firstWaiting.waitingActivities[0]
                .executionId
            ? state
            : null;
        },
        {
          message:
            'Reject không tạo User Task activation mới.',
        },
      );
      const secondRequest =
        runtime.durableRequests[1];

      assert.notStrictEqual(
        secondRequest.executionId,
        firstRequest.executionId,
      );
      assert.notStrictEqual(
        secondRequest.idempotencyKey,
        firstRequest.idempotencyKey,
      );
      assert.notStrictEqual(
        secondWaiting.waitingActivities[0]
          .executionId,
        firstWaiting.waitingActivities[0]
          .executionId,
      );
      assert.strictEqual(
        runtime.splitExecutor.calls.length,
        0,
      );

      await runtime.manager.cancelWorkflow(
        'reject-instance',
      );
      runtime.manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Reject tạo logical task execution và idempotency key mới.',
    );

    console.log(
      '--- 7. Definition version isolation và một active workflow mỗi Project ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'version-and-ownership',
        );
      const runtime =
        createRealRuntime(environment.store);
      await registerPilot(runtime.manager);
      await runtime.manager.registerDefinition({
        definitionId: PILOT_DEFINITION_ID,
        version: 2,
        bpmnXml: PILOT_BPMN_XML,
        taskBindings,
        metadata: {
          name: 'Pilot v2',
        },
      });

      await runtime.manager.startWorkflow({
        instanceId: 'version-instance',
        projectContext,
        definitionId: PILOT_DEFINITION_ID,
        definitionVersion: 1,
      });
      await waitForStatus(
        runtime.manager,
        'version-instance',
        WORKFLOW_STATUSES.WAITING,
      );

      const instance =
        environment.store.getWorkflowInstance(
          'version-instance',
        );
      assert.strictEqual(
        instance.definitionVersion,
        1,
      );

      await assertRejectsWithCode(
        () =>
          runtime.manager.startWorkflow({
            instanceId: 'duplicate-project',
            projectContext,
            definitionId:
              PILOT_DEFINITION_ID,
            definitionVersion: 2,
          }),
        'PROJECT_ALREADY_HAS_ACTIVE_WORKFLOW',
      );

      await runtime.manager.cancelWorkflow(
        'version-instance',
      );

      runtime.manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Instance giữ nguyên definition version và duplicate Project bị chặn.',
    );

    console.log(
      '--- 8. Global Automation Execution Guard ownership ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'global-guard',
        );
      const runtime =
        createRealRuntime(environment.store);
      const guard =
        new AutomationExecutionGuard();
      guard.acquire({
        projectId: 'other-project',
        projectDirectory:
          '/projects/other-project',
        kind: 'scenario',
      });
      runtime.manager.dispose();
      const guardedManager =
        new WorkflowManager({
          enginePort: runtime.enginePort,
          store: environment.store,
          automationExecutionGuard: guard,
        });
      await registerPilot(guardedManager);

      await assertRejectsWithCode(
        () =>
          guardedManager.startWorkflow({
            instanceId: 'guarded-instance',
            projectContext,
            definitionId:
              PILOT_DEFINITION_ID,
            definitionVersion: 1,
          }),
        'AUTOMATION_OWNED_BY_ANOTHER_PROJECT',
      );

      guardedManager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Workflow Manager tôn trọng ownership guard hiện có.',
    );

    console.log(
      '--- 9. Cancel workflow persist trạng thái cuối ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'cancel',
        );
      const runtime =
        createRealRuntime(environment.store);
      await registerPilot(runtime.manager);

      await runtime.manager.startWorkflow({
        instanceId: 'cancel-instance',
        projectContext,
        definitionId: PILOT_DEFINITION_ID,
        definitionVersion: 1,
      });
      await waitForStatus(
        runtime.manager,
        'cancel-instance',
        WORKFLOW_STATUSES.WAITING,
      );
      const cancelled =
        await runtime.manager.cancelWorkflow(
          'cancel-instance',
        );

      assert.strictEqual(
        cancelled.status,
        WORKFLOW_STATUSES.CANCELLED,
      );
      assert.ok(cancelled.endedAt);
      assert.strictEqual(
        environment.store.listWaitingActivities(
          'cancel-instance',
        ).length,
        0,
      );

      runtime.manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Business cancellation được persist riêng với engine.stop().',
    );

    console.log(
      '--- 10. Restart tại User Task và tiếp tục Approve ---',
    );
    {
      const directory = path.join(
        rootDirectory,
        'waiting-recovery',
      );
      const databasePath = path.join(
        directory,
        'workflow-runtime.sqlite',
      );
      const firstDatabase =
        new DurableExecutionDatabase({
          databasePath,
        });
      await firstDatabase.initialize();
      const firstStore =
        new DurableExecutionStore({
          database: firstDatabase,
        });
      const firstRuntime =
        createRealRuntime(firstStore);
      await registerPilot(firstRuntime.manager);

      await firstRuntime.manager.startWorkflow({
        instanceId: 'recovery-instance',
        projectContext: {
          ...projectContext,
          projectDirectory: directory,
        },
        definitionId: PILOT_DEFINITION_ID,
        definitionVersion: 1,
      });
      await waitForStatus(
        firstRuntime.manager,
        'recovery-instance',
        WORKFLOW_STATUSES.WAITING,
      );
      firstRuntime.manager.dispose();
      firstDatabase.close();

      const secondDatabase =
        new DurableExecutionDatabase({
          databasePath,
        });
      await secondDatabase.initialize();
      const secondStore =
        new DurableExecutionStore({
          database: secondDatabase,
        });
      const secondRuntime =
        createRealRuntime(secondStore);
      const recovered =
        await secondRuntime.manager.recoverWorkflows();

      assert.strictEqual(
        recovered.length,
        1,
      );
      const recoveredState =
        secondRuntime.manager.getWorkflowState(
          'recovery-instance',
        );
      assert.strictEqual(
        recoveredState.status,
        WORKFLOW_STATUSES.WAITING,
      );
      assert.strictEqual(
        recoveredState.waitingActivities[0]
          .activityId,
        'ReviewScript',
      );

      await secondRuntime.manager.completeUserTask({
        instanceId: 'recovery-instance',
        activityId: 'ReviewScript',
        executionId:
          recoveredState.waitingActivities[0]
            .executionId,
        decision: 'approve',
      });
      await waitForStatus(
        secondRuntime.manager,
        'recovery-instance',
        WORKFLOW_STATUSES.COMPLETED,
      );

      secondRuntime.manager.dispose();
      secondDatabase.close();
    }
    console.log(
      '✅ User Task được recover từ SQLite filesystem và hoàn thành sau restart.',
    );

    console.log(
      '--- 11. Recovery running execution không tự duplicate side effect ---',
    );
    {
      const environment =
        await createDatabaseEnvironment(
          rootDirectory,
          'running-recovery',
        );
      const fakeEngine = new FakeEnginePort();
      const manager = new WorkflowManager({
        enginePort: fakeEngine,
        store: environment.store,
      });
      await manager.registerDefinition({
        definitionId: 'running-definition',
        version: 1,
        bpmnXml: '<fake />',
        taskBindings: {},
      });
      environment.store.createWorkflowInstance({
        instanceId: 'running-instance',
        projectId: projectContext.projectId,
        projectDirectory:
          projectContext.projectDirectory,
        definitionId: 'running-definition',
        definitionVersion: 1,
        status: WORKFLOW_STATUSES.RUNNING,
        metadata: {
          taskBindings: {},
        },
      });
      environment.store.createWorkflowSnapshot({
        instanceId: 'running-instance',
        definitionId: 'running-definition',
        definitionVersion: 1,
        engineState: {
          workflowState: {
            instanceId:
              'running-instance',
            status:
              WORKFLOW_ENGINE_STATUSES.RUNNING,
            activeActivities: [],
            waitingActivities: [],
            variables: {},
            output: {},
            error: null,
          },
        },
        workflowState: {},
      });

      const recovered =
        await manager.recoverWorkflows();
      const instance =
        environment.store.getWorkflowInstance(
          'running-instance',
        );

      assert.strictEqual(
        recovered.length,
        0,
      );
      assert.strictEqual(
        fakeEngine.resumeRequests.length,
        0,
      );
      assert.strictEqual(
        instance.status,
        WORKFLOW_STATUSES.NEEDS_RECONCILIATION,
      );

      manager.dispose();
      environment.database.close();
    }
    console.log(
      '✅ Running execution sau crash không được tự resume hoặc phát side effect.',
    );

    console.log(
      '--- 12. Recovery dùng lại durable result với cùng engine execution ID ---',
    );
    {
      const registry =
        new TaskExecutorRegistry();
      const executor =
        new MockTaskExecutor(
          'scenario.execute',
          async () => ({
            result: 'completed-once',
          }),
        );
      registry.register(executor);
      const resultsByIdempotencyKey =
        new Map();
      const durableTaskRunner = {
        async execute(request) {
          if (
            resultsByIdempotencyKey.has(
              request.idempotencyKey,
            )
          ) {
            return {
              ...resultsByIdempotencyKey.get(
                request.idempotencyKey,
              ),
              durable: {
                reused: true,
                status: 'completed',
              },
            };
          }

          const result =
            await executor.execute(request);
          resultsByIdempotencyKey.set(
            request.idempotencyKey,
            result,
          );
          return {
            ...result,
            durable: {
              reused: false,
              status: 'completed',
            },
          };
        },
        async cancel() {
          return true;
        },
      };
      const adapter = new BpmnTaskAdapter({
        durableTaskRunner,
        taskExecutorRegistry: registry,
      });
      const request = {
        processInstanceId:
          'reuse-process',
        activityId: 'GenerateScript',
        engineExecutionId:
          'GenerateScript_stable_123',
        taskType: 'scenario.execute',
        projectContext,
        input: {},
      };
      const first =
        await adapter.executeServiceTask(request);
      const second =
        await adapter.executeServiceTask(request);

      assert.strictEqual(executor.calls.length, 1);
      assert.strictEqual(
        first.taskExecution.executionId,
        second.taskExecution.executionId,
      );
      assert.strictEqual(
        first.taskExecution.idempotencyKey,
        second.taskExecution.idempotencyKey,
      );
      assert.strictEqual(
        second.durable.reused,
        true,
      );
    }
    console.log(
      '✅ Recovery cùng activation reuse durable output, không duplicate executor.',
    );

    console.log(
      '🎉 TOÀN BỘ TEST BPMN RUNTIME & WORKFLOW MANAGER ĐÃ VƯỢT QUA!',
    );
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
