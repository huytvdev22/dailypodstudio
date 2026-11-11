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
const {
  BpmnEngineAdapter,
} = require('../../electron/bpmn-engine-adapter.cjs');
const {
  BpmnTaskAdapter,
} = require('../../electron/bpmn-task-adapter.cjs');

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

  async resumeInstance(instanceId) {
    return this.getExecutionState(instanceId);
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

async function waitFor(
  predicate,
  {
    timeoutMs = 4000,
    intervalMs = 15,
    message = 'Timed out',
  } = {},
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolve) =>
      setTimeout(resolve, intervalMs),
    );
  }
  throw new Error(message);
}

async function testRetryNeedsReconciliationGuard(rootDirectory) {
  const environment = await createEnvironment(
    rootDirectory,
    'retry-guard',
  );
  const instanceId = 'retry-guard-instance';
  await createWorkflow(environment.manager, instanceId);

  environment.store.transaction(() => {
    environment.store.createTaskExecution({
      executionId: 'reconcile-target-execution',
      processInstanceId: instanceId,
      taskType: 'test.retry',
      activityId: 'ReconcileTargetActivity',
      projectContext: PROJECT_CONTEXT,
      input: { testVal: 101 },
      attempt: 1,
      idempotencyKey: 'reconcile-target-key',
    });
    environment.store.markTaskNeedsReconciliation(
      'reconcile-target-execution',
      {
        category: 'filesystem',
        code: 'EXECUTION_STATE_UNKNOWN_AFTER_RESTART',
        message:
          'Ứng dụng đã đóng khi task đang chạy. Cần đối chiếu side effect trước khi retry.',
      },
    );
  });

  const inspection =
    environment.manager.inspectTaskReconciliation({
      instanceId,
      executionId: 'reconcile-target-execution',
    });
  assert.strictEqual(
    inspection.canRetry,
    false,
    'Task needs-reconciliation chưa đối soát thì canRetry phải là false',
  );
  assert.strictEqual(
    inspection.sideEffectStatus,
    'unresolved',
    'sideEffectStatus phải là unresolved',
  );
  assert.ok(
    Boolean(
      inspection.reconciliationWarning &&
        inspection.reconciliationWarning.includes('Side effect'),
    ),
    'Phải có reconciliationWarning cảnh báo nguy cơ side effect',
  );

  // Thử retry khi chưa xác nhận đối soát side effect -> Phải bị CHẶN!
  await assertRejectsWithCode(
    () =>
      environment.manager.retryTaskExecution({
        instanceId,
        executionId: 'reconcile-target-execution',
        submissionId: 'unsafe-retry-attempt',
        reason: 'Operator clicked retry directly',
        sideEffectReconciled: false,
      }),
    'WORKFLOW_RECONCILIATION_RETRY_BLOCKED',
  );
  assert.strictEqual(
    environment.retryExecutor.calls.length,
    0,
    'Retry bị chặn không được gọi executor phát sinh side effect mới',
  );

  // Thử retry khi ĐÃ đối soát side effect -> Thành công
  await environment.manager.retryTaskExecution({
    instanceId,
    executionId: 'reconcile-target-execution',
    submissionId: 'safe-retry-attempt',
    reason: 'Verified artifacts and cleaned partial files manually',
    sideEffectReconciled: true,
  });
  assert.strictEqual(
    environment.retryExecutor.calls.length,
    1,
    'Retry với sideEffectReconciled: true được thực thi an toàn',
  );
  const retriedExec = environment.store.getTaskExecution(
    'reconcile-target-execution:attempt:2',
  );
  assert.strictEqual(retriedExec.status, 'completed');
  assert.strictEqual(retriedExec.attempt, 2);

  environment.database.close();
}

const MULTI_USER_TASK_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
  id="Definitions_MultiUserTask"
  targetNamespace="http://example.com/multi-user-task">
  <bpmn:process id="MultiUserTaskProcess" isExecutable="true">
    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="GenerateScript" name="Generate Script" implementation="\${environment.services.workflowService}" />
    <bpmn:userTask id="ReviewScript" name="Review Script" />
    <bpmn:exclusiveGateway id="ScriptDecision" name="Script Decision" default="Flow_Script_Reject" />
    <bpmn:serviceTask id="GenerateAudio" name="Generate Audio" implementation="\${environment.services.workflowService}" />
    <bpmn:userTask id="ReviewAudio" name="Review Audio" />
    <bpmn:exclusiveGateway id="AudioDecision" name="Audio Decision" default="Flow_Audio_Reject" />
    <bpmn:endEvent id="End" name="End Workflow" />

    <bpmn:sequenceFlow id="Flow_Start_GenScript" sourceRef="Start" targetRef="GenerateScript" />
    <bpmn:sequenceFlow id="Flow_Gen_ReviewScript" sourceRef="GenerateScript" targetRef="ReviewScript" />
    <bpmn:sequenceFlow id="Flow_Review_ScriptDec" sourceRef="ReviewScript" targetRef="ScriptDecision" />
    <bpmn:sequenceFlow id="Flow_Script_Approve" sourceRef="ScriptDecision" targetRef="GenerateAudio">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${environment.variables.scriptApproved}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_Script_Reject" sourceRef="ScriptDecision" targetRef="GenerateScript" />

    <bpmn:sequenceFlow id="Flow_GenAudio_ReviewAudio" sourceRef="GenerateAudio" targetRef="ReviewAudio" />
    <bpmn:sequenceFlow id="Flow_Review_AudioDec" sourceRef="ReviewAudio" targetRef="AudioDecision" />
    <bpmn:sequenceFlow id="Flow_Audio_Approve" sourceRef="AudioDecision" targetRef="End">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${environment.variables.audioApproved}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_Audio_Reject" sourceRef="AudioDecision" targetRef="GenerateAudio" />
  </bpmn:process>
</bpmn:definitions>`;

async function testMultipleUserTasksWithActivityScopeAndOutputMapping(rootDirectory) {
  const dbPath = path.join(rootDirectory, 'multi-user-task.sqlite');
  const database = new DurableExecutionDatabase({
    databasePath: dbPath,
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  const store = new DurableExecutionStore({ database });

  const scriptCallCounts = { script: 0, audio: 0 };
  class MultiScriptExecutor extends TaskExecutor {
    constructor() {
      super('test.multi.script');
    }
    async run() {
      scriptCallCounts.script++;
      return { scriptText: `Podcast Script v${scriptCallCounts.script}` };
    }
  }
  class MultiAudioExecutor extends TaskExecutor {
    constructor() {
      super('test.multi.audio');
    }
    async run() {
      scriptCallCounts.audio++;
      return { audioUrl: `http://localhost/audio-v${scriptCallCounts.audio}.wav` };
    }
  }

  const registry = new TaskExecutorRegistry();
  registry.register(new MultiScriptExecutor());
  registry.register(new MultiAudioExecutor());

  const runner = new DurableTaskRunner({
    registry,
    store,
    logger: { info() {}, warn() {}, error() {} },
  });
  const taskAdapter = new BpmnTaskAdapter({
    durableTaskRunner: runner,
    taskExecutorRegistry: registry,
  });
  const enginePort = new BpmnEngineAdapter({
    taskAdapter,
    logger: { info() {}, warn() {}, error() {} },
  });
  const manager = new WorkflowManager({
    enginePort,
    store,
    durableTaskRunner: runner,
    logger: { info() {}, warn() {}, error() {} },
  });

  const taskBindings = {
    GenerateScript: {
      taskType: 'test.multi.script',
    },
    GenerateAudio: {
      taskType: 'test.multi.audio',
    },
    ReviewScript: {
      outputMappings: {
        scriptApproved: 'approved',
        scriptDecision: 'decision',
      },
    },
    ReviewAudio: {
      outputMappings: {
        audioApproved: 'approved',
        audioDecision: 'decision',
      },
    },
  };

  await manager.registerDefinition({
    definitionId: 'multi-user-task-def',
    version: 1,
    bpmnXml: MULTI_USER_TASK_BPMN,
    taskBindings,
    metadata: {
      name: 'Multi User Task Definition',
      taskBindings,
    },
  });

  const instanceId = 'multi-user-instance';
  await manager.startWorkflow({
    instanceId,
    projectContext: PROJECT_CONTEXT,
    definitionId: 'multi-user-task-def',
    definitionVersion: 1,
    variables: {},
  });

  // Chờ ServiceTask GenerateScript chạy xong và workflow dừng ở UserTask ReviewScript
  await waitFor(async () => {
    const s = manager.getWorkflowState(instanceId);
    return s.status === 'waiting' && s.waitingActivities.some((a) => a.activityId === 'ReviewScript');
  });

  let state = manager.getWorkflowState(instanceId);
  assert.strictEqual(state.waitingActivities[0].activityId, 'ReviewScript');

  // Submit UserTask 1 (ReviewScript) với Approve
  await manager.completeUserTask({
    instanceId,
    activityId: 'ReviewScript',
    executionId: state.waitingActivities[0].executionId,
    decision: 'approve',
    variables: { reviewerComment: 'Script looks great' },
    actor: 'script-reviewer',
  });

  // Chờ GenerateAudio chạy xong và workflow dừng ở UserTask 2 (ReviewAudio)
  await waitFor(async () => {
    const s = manager.getWorkflowState(instanceId);
    return s.status === 'waiting' && s.waitingActivities.some((a) => a.activityId === 'ReviewAudio');
  });

  state = manager.getWorkflowState(instanceId);
  assert.strictEqual(state.waitingActivities[0].activityId, 'ReviewAudio');

  // Kiểm tra scoping & output mapping của UserTask 1
  assert.strictEqual(state.variables.ReviewScript.approved, true);
  assert.strictEqual(state.variables.ReviewScript.decision, 'approve');
  assert.strictEqual(state.variables.userTasks.ReviewScript.approved, true);
  assert.strictEqual(state.variables.scriptApproved, true);
  assert.strictEqual(state.variables.scriptDecision, 'approve');

  // Submit UserTask 2 (ReviewAudio) với Reject lần 1
  await manager.completeUserTask({
    instanceId,
    activityId: 'ReviewAudio',
    executionId: state.waitingActivities[0].executionId,
    decision: 'reject',
    variables: { audioComment: 'Audio distorted at chunk 2' },
    actor: 'audio-reviewer',
  });

  // Gateway AudioDecision rẽ nhánh Reject quay lại GenerateAudio, sau đó quay lại ReviewAudio
  await waitFor(async () => {
    const s = manager.getWorkflowState(instanceId);
    return s.status === 'waiting' && s.waitingActivities.some((a) => a.activityId === 'ReviewAudio');
  });

  state = manager.getWorkflowState(instanceId);
  // Xác minh: UserTask 1 KHÔNG HỀ BỊ GHI ĐÈ KHI USERTASK 2 REJECT!
  assert.strictEqual(state.variables.ReviewScript.approved, true, 'ReviewScript.approved không bị đổi khi ReviewAudio reject');
  assert.strictEqual(state.variables.scriptApproved, true, 'scriptApproved vẫn là true');
  assert.strictEqual(state.variables.ReviewAudio.approved, false, 'ReviewAudio.approved là false');
  assert.strictEqual(state.variables.audioApproved, false, 'audioApproved là false');
  assert.strictEqual(scriptCallCounts.audio, 2, 'GenerateAudio đã được chạy lại khi reject');

  // Submit UserTask 2 (ReviewAudio) với Approve lần 2
  await manager.completeUserTask({
    instanceId,
    activityId: 'ReviewAudio',
    executionId: state.waitingActivities[0].executionId,
    decision: 'approve',
    variables: { audioComment: 'Audio regenerated cleanly' },
    actor: 'audio-reviewer',
  });

  // Workflow hoàn thành COMPLETED
  await waitFor(async () => {
    const s = manager.getWorkflowState(instanceId);
    return s.status === 'completed';
  });

  state = manager.getWorkflowState(instanceId);
  assert.strictEqual(state.status, 'completed');
  assert.strictEqual(state.variables.scriptApproved, true);
  assert.strictEqual(state.variables.audioApproved, true);
  assert.strictEqual(state.variables.ReviewScript.approved, true);
  assert.strictEqual(state.variables.ReviewAudio.approved, true);

  database.close();
}

const CONTINUATION_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  id="Definitions_Continuation"
  targetNamespace="http://example.com/continuation">
  <bpmn:process id="ContinuationProcess" isExecutable="true">
    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="DurableTask" name="Durable Task" implementation="\${environment.services.workflowService}" />
    <bpmn:userTask id="HumanReview" name="Human Review" />
    <bpmn:endEvent id="End" name="End Workflow" />

    <bpmn:sequenceFlow id="Flow1" sourceRef="Start" targetRef="DurableTask" />
    <bpmn:sequenceFlow id="Flow2" sourceRef="DurableTask" targetRef="HumanReview" />
    <bpmn:sequenceFlow id="Flow3" sourceRef="HumanReview" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>`;

async function testBpmnActivationContinuationAfterConfirmAndRetry(rootDirectory) {
  // --- Case 1: Reconciliation Confirm tiếp tục BPMN activation (kể cả sau restart) ---
  {
    const dbPath = path.join(rootDirectory, 'continuation-confirm.sqlite');
    const database = new DurableExecutionDatabase({
      databasePath: dbPath,
      logger: { info() {}, warn() {}, error() {} },
    });
    await database.initialize();
    const store = new DurableExecutionStore({ database });

    let shouldFail = false;
    class ContinuationExecutor extends TaskExecutor {
      constructor() {
        super('test.continuation.task');
      }
      async run(context) {
        if (shouldFail) {
          throw new Error('Planned task failure');
        }
        return { producedResult: 'valid-output-1' };
      }
    }
    const taskExecutor = new ContinuationExecutor();
    const registry = new TaskExecutorRegistry();
    registry.register(taskExecutor);

    const runner = new DurableTaskRunner({
      registry,
      store,
      logger: { info() {}, warn() {}, error() {} },
    });
    const taskAdapter = new BpmnTaskAdapter({
      durableTaskRunner: runner,
      taskExecutorRegistry: registry,
    });
    const enginePort = new BpmnEngineAdapter({
      taskAdapter,
      logger: { info() {}, warn() {}, error() {} },
    });
    const manager = new WorkflowManager({
      enginePort,
      store,
      durableTaskRunner: runner,
      logger: { info() {}, warn() {}, error() {} },
    });

    await manager.registerDefinition({
      definitionId: 'continuation-def',
      version: 1,
      bpmnXml: CONTINUATION_BPMN,
      taskBindings: {
        DurableTask: { taskType: 'test.continuation.task' },
      },
      metadata: { name: 'Continuation Definition' },
    });

    const instanceId = 'continuation-confirm-inst';
    await manager.startWorkflow({
      instanceId,
      projectContext: PROJECT_CONTEXT,
      definitionId: 'continuation-def',
      definitionVersion: 1,
    });

    // Chờ DurableTask chạy xong lần 1
    await waitFor(async () => {
      const s = manager.getWorkflowState(instanceId);
      return s.status === 'waiting' && s.waitingActivities.some((a) => a.activityId === 'HumanReview');
    });

    // Giả lập crash/gián đoạn đưa ServiceTask sang needs-reconciliation
    const executions = store.listTaskExecutions({ processInstanceId: instanceId });
    const durableExec = executions[0];
    assert.ok(durableExec);

    store.transaction(() => {
      store.markTaskNeedsReconciliation(durableExec.executionId, {
        category: 'filesystem',
        code: 'SIMULATED_RECONCILIATION',
        message: 'Simulated reconciliation required',
      });
      store.updateWorkflowInstanceStatus(instanceId, 'needs-reconciliation');
    });

    let state = manager.getWorkflowState(instanceId);
    assert.strictEqual(state.status, 'needs-reconciliation');

    // Xác nhận reconciliation output
    await manager.confirmTaskReconciliation({
      instanceId,
      executionId: durableExec.executionId,
      note: 'Output and artifacts manually confirmed valid',
      actor: 'admin',
    });

    // XÁC MINH: BPMN ACTIVATION THỰC SỰ TIẾP TỤC SAU CONFIRM RECONCILIATION!
    await waitFor(async () => {
      const s = manager.getWorkflowState(instanceId);
      return s.status === 'waiting' && s.waitingActivities.some((a) => a.activityId === 'HumanReview');
    });

    state = manager.getWorkflowState(instanceId);
    assert.strictEqual(state.status, 'waiting');
    assert.strictEqual(state.waitingActivities[0].activityId, 'HumanReview');

    // Giả lập restart Electron: Reopen DB và recover workflows
    database.close();

    const reopenedDb = new DurableExecutionDatabase({
      databasePath: dbPath,
      logger: { info() {}, warn() {}, error() {} },
    });
    await reopenedDb.initialize();
    const reopenedStore = new DurableExecutionStore({ database: reopenedDb });
    const reopenedRunner = new DurableTaskRunner({
      registry,
      store: reopenedStore,
      logger: { info() {}, warn() {}, error() {} },
    });
    const reopenedTaskAdapter = new BpmnTaskAdapter({
      durableTaskRunner: reopenedRunner,
      taskExecutorRegistry: registry,
    });
    const reopenedEnginePort = new BpmnEngineAdapter({
      taskAdapter: reopenedTaskAdapter,
      logger: { info() {}, warn() {}, error() {} },
    });
    const reopenedManager = new WorkflowManager({
      enginePort: reopenedEnginePort,
      store: reopenedStore,
      durableTaskRunner: reopenedRunner,
      logger: { info() {}, warn() {}, error() {} },
    });

    const recovered = await reopenedManager.recoverWorkflows();
    assert.strictEqual(recovered.length, 1);
    assert.strictEqual(recovered[0].status, 'waiting');
    assert.strictEqual(recovered[0].waitingActivities[0].activityId, 'HumanReview');

    // Hoàn thành UserTask sau restart -> Workflow COMPLETED
    await reopenedManager.completeUserTask({
      instanceId,
      activityId: 'HumanReview',
      executionId: recovered[0].waitingActivities[0].executionId,
      decision: 'approve',
      actor: 'tester',
    });

    await waitFor(async () => {
      const s = reopenedManager.getWorkflowState(instanceId);
      return s.status === 'completed';
    });

    assert.strictEqual(reopenedManager.getWorkflowState(instanceId).status, 'completed');
    reopenedDb.close();
  }

  // --- Case 2: Manual Retry tiếp tục BPMN activation (kể cả sau restart) ---
  {
    const dbPath = path.join(rootDirectory, 'continuation-retry.sqlite');
    const database = new DurableExecutionDatabase({
      databasePath: dbPath,
      logger: { info() {}, warn() {}, error() {} },
    });
    await database.initialize();
    const store = new DurableExecutionStore({ database });

    let attempts = 0;
    class ContinuationRetryExecutor extends TaskExecutor {
      constructor() {
        super('test.continuation.retry.task');
      }
      async run() {
        attempts++;
        if (attempts === 1) {
          throw new Error('Initial network connection failed');
        }
        return { producedResult: 'retry-success-output' };
      }
    }
    const taskExecutor = new ContinuationRetryExecutor();
    const registry = new TaskExecutorRegistry();
    registry.register(taskExecutor);

    const runner = new DurableTaskRunner({
      registry,
      store,
      logger: { info() {}, warn() {}, error() {} },
    });
    const taskAdapter = new BpmnTaskAdapter({
      durableTaskRunner: runner,
      taskExecutorRegistry: registry,
    });
    const enginePort = new BpmnEngineAdapter({
      taskAdapter,
      logger: { info() {}, warn() {}, error() {} },
    });
    const manager = new WorkflowManager({
      enginePort,
      store,
      durableTaskRunner: runner,
      logger: { info() {}, warn() {}, error() {} },
    });

    await manager.registerDefinition({
      definitionId: 'continuation-retry-def',
      version: 1,
      bpmnXml: CONTINUATION_BPMN,
      taskBindings: {
        DurableTask: { taskType: 'test.continuation.retry.task' },
      },
      metadata: { name: 'Continuation Retry Definition' },
    });

    const instanceId = 'continuation-retry-inst';
    try {
      await manager.startWorkflow({
        instanceId,
        projectContext: PROJECT_CONTEXT,
        definitionId: 'continuation-retry-def',
        definitionVersion: 1,
      });
    } catch (_error) {
      // Expected initial task error
    }

    // Chờ workflow dừng ở failed
    await waitFor(async () => {
      const s = manager.getWorkflowState(instanceId);
      return s.status === 'failed';
    });

    const executions = store.listTaskExecutions({ processInstanceId: instanceId });
    const failedExec = executions[0];
    assert.strictEqual(failedExec.status, 'failed');

    // Thực hiện retry task execution
    await manager.retryTaskExecution({
      instanceId,
      executionId: failedExec.executionId,
      reason: 'Manual retry after network recovered',
      actor: 'operator',
    });

    // XÁC MINH: BPMN ACTIVATION THỰC SỰ TIẾP TỤC SAU MANUAL RETRY!
    await waitFor(async () => {
      const s = manager.getWorkflowState(instanceId);
      return s.status === 'waiting' && s.waitingActivities.some((a) => a.activityId === 'HumanReview');
    });

    const state = manager.getWorkflowState(instanceId);
    assert.strictEqual(state.status, 'waiting');
    assert.strictEqual(state.waitingActivities[0].activityId, 'HumanReview');

    // Hoàn thành UserTask
    await manager.completeUserTask({
      instanceId,
      activityId: 'HumanReview',
      executionId: state.waitingActivities[0].executionId,
      decision: 'approve',
      actor: 'tester',
    });

    await waitFor(async () => {
      const s = manager.getWorkflowState(instanceId);
      return s.status === 'completed';
    });

    assert.strictEqual(manager.getWorkflowState(instanceId).status, 'completed');
    database.close();
  }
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

    await testRetryNeedsReconciliationGuard(
      rootDirectory,
    );
    console.log('PASS testRetryNeedsReconciliationGuard');

    await testMultipleUserTasksWithActivityScopeAndOutputMapping(
      rootDirectory,
    );
    console.log('PASS testMultipleUserTasksWithActivityScopeAndOutputMapping');

    await testBpmnActivationContinuationAfterConfirmAndRetry(
      rootDirectory,
    );
    console.log('PASS testBpmnActivationContinuationAfterConfirmAndRetry');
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
