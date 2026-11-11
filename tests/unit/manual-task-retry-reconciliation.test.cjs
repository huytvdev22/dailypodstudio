'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const {
  DurableTaskRunner,
} = require('../../electron/durable-task-runner.cjs');
const {
  TaskExecutor,
} = require('../../electron/task-executor.cjs');
const {
  TaskExecutorRegistry,
} = require('../../electron/task-executor-registry.cjs');
const {
  WorkflowEnginePort,
  WORKFLOW_ENGINE_STATUSES,
} = require('../../electron/workflow-engine-port.cjs');
const {
  WorkflowManager,
} = require('../../electron/workflow-manager.cjs');

const PROJECT_CONTEXT = Object.freeze({
  projectId: 'manual-task-project',
  projectDirectory:
    '/projects/manual-task-project',
});

const BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  id="Definitions_ManualTask"
  targetNamespace="http://example.com/manual-task">
  <bpmn:process id="ManualTaskProcess" isExecutable="true">
    <bpmn:startEvent id="StartEvent" />
    <bpmn:userTask id="ManualReview" name="Manual Review" />
  </bpmn:process>
</bpmn:definitions>`;

class ManualTaskEnginePort extends WorkflowEnginePort {
  constructor() {
    super();
    this.states = new Map();
    this.signals = [];
  }

  async validateDefinition(definition) {
    return {
      valid: true,
      definitionId: definition.definitionId,
      version: definition.version,
      executableProcessIds: [
        'ManualTaskProcess',
      ],
      activities: [
        {
          activityId: 'ManualReview',
          type: 'bpmn:UserTask',
          name: 'Manual Review',
        },
      ],
    };
  }

  async startInstance(request) {
    const state = {
      instanceId: request.instanceId,
      status:
        WORKFLOW_ENGINE_STATUSES.WAITING,
      activeActivities: [
        {
          activityId: 'ManualReview',
          executionId:
            'ManualReview_execution_1',
          type: 'bpmn:UserTask',
          name: 'Manual Review',
          state: 'wait',
          metadata: {
            waitingType: 'human',
          },
        },
      ],
      waitingActivities: [
        {
          activityId: 'ManualReview',
          executionId:
            'ManualReview_execution_1',
          type: 'bpmn:UserTask',
          name: 'Manual Review',
          state: 'wait',
          metadata: {
            waitingType: 'human',
          },
        },
      ],
      variables: request.variables || {},
      output: {},
      error: null,
    };
    this.states.set(request.instanceId, state);
    return state;
  }

  getExecutionState(instanceId) {
    return this.states.get(instanceId);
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
    this.signals.push(request);
    const state = {
      ...this.getExecutionState(instanceId),
      status:
        WORKFLOW_ENGINE_STATUSES.COMPLETED,
      activeActivities: [],
      waitingActivities: [],
      variables: {
        ...this.getExecutionState(instanceId)
          .variables,
        ...(request.variables || {}),
      },
      output: {
        decision:
          request.variables.reviewDecision,
      },
    };
    this.states.set(instanceId, state);
    return state;
  }

  async exportState(instanceId) {
    return {
      workflowState:
        this.getExecutionState(instanceId),
    };
  }

  subscribe() {
    return () => {};
  }
}

class RetryExecutor extends TaskExecutor {
  constructor() {
    super('test.retry');
    this.calls = [];
  }

  async run(context) {
    this.calls.push(context);
    return {
      retried: true,
      value: context.input.value,
    };
  }
}

async function createEnvironment(
  rootDirectory,
  name,
) {
  const database =
    new DurableExecutionDatabase({
      databasePath: path.join(
        rootDirectory,
        `${name}.sqlite`,
      ),
      logger: {
        info() {},
        warn() {},
        error() {},
      },
    });
  await database.initialize();

  const store =
    new DurableExecutionStore({
      database,
    });
  const retryExecutor =
    new RetryExecutor();
  const registry =
    new TaskExecutorRegistry();
  registry.register(retryExecutor);
  const runner =
    new DurableTaskRunner({
      registry,
      store,
      logger: {
        info() {},
        warn() {},
        error() {},
      },
    });
  const enginePort =
    new ManualTaskEnginePort();
  const manager =
    new WorkflowManager({
      enginePort,
      store,
      durableTaskRunner: runner,
      logger: {
        info() {},
        warn() {},
        error() {},
      },
    });

  await manager.registerDefinition({
    definitionId:
      'manual-task-definition',
    version: 1,
    bpmnXml: BPMN_XML,
    taskBindings: {},
    metadata: {
      name: 'Manual Task Definition',
    },
  });

  return {
    database,
    store,
    retryExecutor,
    runner,
    enginePort,
    manager,
  };
}

async function createWorkflow(
  manager,
  instanceId,
) {
  return manager.startWorkflow({
    instanceId,
    projectContext: PROJECT_CONTEXT,
    definitionId:
      'manual-task-definition',
    definitionVersion: 1,
    variables: {},
  });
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
  }
}

async function testManualTaskDecisions(
  rootDirectory,
) {
  for (const decision of [
    'approve',
    'reject',
    'return',
  ]) {
    const environment =
      await createEnvironment(
        rootDirectory,
        `manual-${decision}`,
      );
    const instanceId =
      `manual-${decision}-instance`;
    const waiting =
      await createWorkflow(
        environment.manager,
        instanceId,
      );
    const activity =
      waiting.waitingActivities[0];
    const submissionId =
      `manual-${decision}-submission`;

    await environment.manager
      .completeUserTask({
        instanceId,
        activityId:
          activity.activityId,
        executionId:
          activity.executionId,
        decision,
        variables: {
          note:
            `Human selected ${decision}`,
        },
        submissionId,
        actor: 'tester',
      });

    assert.strictEqual(
      environment.enginePort.signals.length,
      1,
    );
    assert.strictEqual(
      environment.enginePort.signals[0]
        .variables.reviewDecision,
      decision,
    );
    assert.strictEqual(
      environment.enginePort.signals[0]
        .variables.manualTaskResult
        .decision,
      decision,
    );

    const actions =
      environment.store
        .listWorkflowUserActions(
          instanceId,
        );
    assert.strictEqual(actions.length, 1);
    assert.strictEqual(
      actions[0].decision,
      decision,
    );
    assert.strictEqual(
      actions[0].actor,
      'tester',
    );

    await environment.manager
      .completeUserTask({
        instanceId,
        activityId:
          activity.activityId,
        executionId:
          activity.executionId,
        decision,
        variables: {
          note:
            `Human selected ${decision}`,
        },
        submissionId,
        actor: 'tester',
      });

    assert.strictEqual(
      environment.enginePort.signals.length,
      1,
      'Duplicate User Task submit không được signal BPMN lần hai.',
    );
    assert.strictEqual(
      environment.store
        .listWorkflowUserActions(
          instanceId,
        ).length,
      1,
      'Duplicate submit không được tạo audit record mới.',
    );
    environment.database.close();
  }
}

async function testRetryContract(
  rootDirectory,
) {
  const environment =
    await createEnvironment(
      rootDirectory,
      'retry-contract',
    );
  const instanceId =
    'retry-contract-instance';
  await createWorkflow(
    environment.manager,
    instanceId,
  );

  environment.store.transaction(() => {
    environment.store.createTaskExecution({
      executionId:
        'failed-execution',
      processInstanceId: instanceId,
      taskType: 'test.retry',
      activityId: 'RetryActivity',
      projectContext:
        PROJECT_CONTEXT,
      input: {
        value: 42,
      },
      attempt: 1,
      idempotencyKey:
        'retry-contract-key',
    });
    environment.store.markTaskFailed(
      'failed-execution',
      {
        category: 'external',
        code: 'EXPECTED_FAILURE',
        message:
          'Failure before manual retry.',
      },
    );
  });

  const submissionId =
    'retry-submission-one';
  await environment.manager
    .retryTaskExecution({
      instanceId,
      executionId:
        'failed-execution',
      submissionId,
      reason: 'Operator approved retry',
      actor: 'tester',
    });

  assert.strictEqual(
    environment.retryExecutor.calls.length,
    1,
  );
  const retryExecution =
    environment.store.getTaskExecution(
      'failed-execution:attempt:2',
    );
  assert.strictEqual(
    retryExecution.attempt,
    2,
  );
  assert.strictEqual(
    retryExecution.status,
    'completed',
  );
  assert.strictEqual(
    retryExecution.idempotencyKey,
    'retry-contract-key:attempt:2',
  );
  assert.strictEqual(
    environment.store.getTaskExecution(
      'failed-execution',
    ).status,
    'failed',
    'Retry không được ghi đè execution cũ.',
  );

  await environment.manager
    .retryTaskExecution({
      instanceId,
      executionId:
        'failed-execution',
      submissionId,
      reason: 'Duplicate click',
      actor: 'tester',
    });
  assert.strictEqual(
    environment.retryExecutor.calls.length,
    1,
    'Duplicate Retry submit không được tạo side effect mới.',
  );

  await assertRejectsWithCode(
    () =>
      environment.manager
        .retryTaskExecution({
          instanceId,
          executionId:
            retryExecution.executionId,
          submissionId:
            'completed-retry',
        }),
    'WORKFLOW_COMPLETED_TASK_RETRY_FORBIDDEN',
  );
  assert.strictEqual(
    environment.store
      .listWorkflowUserActions(
        instanceId,
      ).filter(
        (action) =>
          action.actionType ===
          'task-retry',
      ).length,
    1,
  );
  environment.database.close();
}

async function testReconciliation(
  rootDirectory,
) {
  const environment =
    await createEnvironment(
      rootDirectory,
      'reconciliation',
    );
  const instanceId =
    'reconciliation-instance';
  await createWorkflow(
    environment.manager,
    instanceId,
  );

  environment.store.transaction(() => {
    environment.store.createTaskExecution({
      executionId:
        'reconciliation-execution',
      processInstanceId: instanceId,
      taskType: 'test.retry',
      activityId:
        'ReconciliationActivity',
      projectContext:
        PROJECT_CONTEXT,
      input: {
        value: 99,
      },
      attempt: 1,
      idempotencyKey:
        'reconciliation-key',
    });
    environment.store.markTaskCompleted(
      'reconciliation-execution',
      {
        preservedOutput:
          'existing durable result',
      },
    );
    environment.store
      .markTaskNeedsReconciliation(
        'reconciliation-execution',
        {
          category: 'external',
          code:
            'SIDE_EFFECT_STATUS_UNKNOWN',
          message:
            'Side effect requires human review.',
        },
      );
  });

  const inspection =
    environment.manager
      .inspectTaskReconciliation({
        instanceId,
        executionId:
          'reconciliation-execution',
      });
  assert.strictEqual(
    inspection.automaticRetry,
    false,
  );
  assert.strictEqual(
    inspection.canConfirm,
    true,
  );
  assert.strictEqual(
    environment.retryExecutor.calls.length,
    0,
  );

  const submissionId =
    'reconciliation-confirmation';
  await environment.manager
    .confirmTaskReconciliation({
      instanceId,
      executionId:
        'reconciliation-execution',
      submissionId,
      note: 'Manifest checked manually',
      actor: 'tester',
    });

  const confirmed =
    environment.store.getTaskExecution(
      'reconciliation-execution',
    );
  assert.strictEqual(
    confirmed.status,
    'completed',
  );
  assert.deepStrictEqual(
    confirmed.output,
    {
      preservedOutput:
        'existing durable result',
    },
    'Reconciliation không được xóa hoặc thay output cũ.',
  );
  assert.strictEqual(
    environment.retryExecutor.calls.length,
    0,
    'Confirm output không được chạy executor.',
  );

  await environment.manager
    .confirmTaskReconciliation({
      instanceId,
      executionId:
        'reconciliation-execution',
      submissionId,
      note: 'Duplicate confirmation',
      actor: 'tester',
    });
  assert.strictEqual(
    environment.store
      .listWorkflowUserActions(
        instanceId,
      ).filter(
        (action) =>
          action.actionType ===
          'reconciliation-confirmed',
      ).length,
    1,
  );

  environment.database.close();

  const reopened =
    await createEnvironment(
      rootDirectory,
      'reconciliation',
    );
  const recoveredExecution =
    reopened.store.getTaskExecution(
      'reconciliation-execution',
    );
  assert.strictEqual(
    recoveredExecution.status,
    'completed',
  );
  assert.deepStrictEqual(
    recoveredExecution.output,
    {
      preservedOutput:
        'existing durable result',
    },
  );
  assert.strictEqual(
    reopened.store
      .listWorkflowUserActions(
        instanceId,
      ).length,
    1,
    'Audit history phải tồn tại sau restart Electron.',
  );
  reopened.database.close();
}

async function main() {
  const rootDirectory = fs.mkdtempSync(
    path.join(
      os.tmpdir(),
      'manual-retry-reconciliation-',
    ),
  );

  try {
    await testManualTaskDecisions(
      rootDirectory,
    );
    console.log(
      'PASS testManualTaskDecisions',
    );

    await testRetryContract(
      rootDirectory,
    );
    console.log('PASS testRetryContract');

    await testReconciliation(
      rootDirectory,
    );
    console.log('PASS testReconciliation');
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
