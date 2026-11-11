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
  DurableExecutionRecovery,
} = require('../../electron/durable-execution-recovery.cjs');
const {
  TaskExecutor,
} = require('../../electron/task-executor.cjs');
const {
  TaskExecutorRegistry,
} = require('../../electron/task-executor-registry.cjs');
const {
  BpmnTaskAdapter,
} = require('../../electron/bpmn-task-adapter.cjs');
const {
  BpmnEngineAdapter,
} = require('../../electron/bpmn-engine-adapter.cjs');
const {
  WorkflowManager,
} = require('../../electron/workflow-manager.cjs');
const {
  WorkflowPilotTaskMapper,
} = require('../../electron/workflow-pilot-task-mapper.cjs');
const {
  createScenarioSnapshot,
} = require('../../electron/bpmn-definition-service.cjs');

const BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  id="Definitions_RuntimeInput"
  targetNamespace="http://example.com/runtime-input">
  <bpmn:process id="RuntimeInputProcess" isExecutable="true">
    <bpmn:startEvent id="StartEvent">
      <bpmn:outgoing>Flow_Start_Task</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:sequenceFlow
      id="Flow_Start_Task"
      sourceRef="StartEvent"
      targetRef="RuntimeTask" />
    <bpmn:serviceTask
      id="RuntimeTask"
      name="Runtime Branch Task"
      implementation="\${environment.services.workflowService}">
      <bpmn:incoming>Flow_Start_Task</bpmn:incoming>
      <bpmn:outgoing>Flow_Task_End</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:sequenceFlow
      id="Flow_Task_End"
      sourceRef="RuntimeTask"
      targetRef="EndEvent" />
    <bpmn:endEvent id="EndEvent">
      <bpmn:incoming>Flow_Task_End</bpmn:incoming>
    </bpmn:endEvent>
  </bpmn:process>
</bpmn:definitions>`;

const projectContext = Object.freeze({
  projectId: 'runtime-input-project',
  projectDirectory:
    '/projects/runtime-input-project',
});

class RuntimeInputExecutor extends TaskExecutor {
  constructor() {
    super('scenario.execute');
    this.calls = [];
  }

  async run(context) {
    this.calls.push(context);
    return {
      acceptedInput:
        context.input.values.branchInstruction,
    };
  }
}

function createBinding() {
  const scenario = createScenarioSnapshot({
    id: 'runtime-input-scenario',
    title: 'Runtime Input Scenario',
    prompt: '${branchInstruction}',
    variableDefinitions: {
      branchInstruction: {
        label: 'Branch instruction',
        description:
          'Instruction collected only when this branch runs.',
        type: 'textarea',
        required: true,
        source: 'user-input',
        branchRequired: true,
        validation: {
          minLength: 3,
        },
      },
    },
  });

  return {
    taskType: 'scenario.execute',
    scenarioId: scenario.id,
    scenarioSnapshot: scenario,
    inputMappings: {},
  };
}

async function createRuntime(databasePath) {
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

  const store = new DurableExecutionStore({
    database,
  });
  const executor = new RuntimeInputExecutor();
  const registry = new TaskExecutorRegistry();
  registry.register(executor);
  const runner = new DurableTaskRunner({
    registry,
    store,
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });
  const taskAdapter = new BpmnTaskAdapter({
    durableTaskRunner: runner,
    taskExecutorRegistry: registry,
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });
  const mapper = new WorkflowPilotTaskMapper({
    projectFileService: {},
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });
  const enginePort = new BpmnEngineAdapter({
    taskAdapter,
    taskInputMapper: mapper,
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
    database,
    store,
    executor,
    enginePort,
    manager,
  };
}

async function registerDefinition(manager) {
  return manager.registerDefinition({
    definitionId: 'runtime-input-definition',
    version: 1,
    bpmnXml: BPMN_XML,
    taskBindings: {
      RuntimeTask: createBinding(),
    },
    metadata: {
      name: 'Runtime Input Definition',
    },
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
    const result = predicate();
    if (result) return result;

    await new Promise((resolve) =>
      setTimeout(resolve, intervalMs),
    );
  }

  throw new Error(message);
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

async function testWaitSubmitAndDuplicate(
  rootDirectory,
) {
  const databasePath = path.join(
    rootDirectory,
    'wait-submit.sqlite',
  );
  const runtime =
    await createRuntime(databasePath);
  await registerDefinition(runtime.manager);

  const state =
    await runtime.manager.startWorkflow({
      instanceId: 'runtime-wait-instance',
      projectContext,
      definitionId:
        'runtime-input-definition',
      definitionVersion: 1,
      taskBindings: {
        RuntimeTask: createBinding(),
      },
      variables: {
        startFormValues: {},
      },
    });

  assert.strictEqual(state.status, 'waiting');
  assert.strictEqual(
    runtime.executor.calls.length,
    0,
    'Executor không được dispatch trước khi có runtime input.',
  );
  assert.strictEqual(
    state.runtimeInputForms.length,
    1,
  );
  const waitingDashboard =
    runtime.manager.getWorkflowDashboard(
      state.instanceId,
    );
  assert.strictEqual(
    waitingDashboard.processStatus,
    'waiting',
  );
  assert.ok(
    waitingDashboard.bpmnXml.includes(
      'RuntimeInputProcess',
    ),
  );
  assert.ok(
    waitingDashboard.activeActivityIds.includes(
      'RuntimeTask',
    ),
  );
  assert.ok(
    waitingDashboard.activities.some(
      (activity) =>
        activity.activityId ===
          'RuntimeTask' &&
        activity.status === 'waiting',
    ),
    'Dashboard phải lấy waiting activity từ durable Workflow Manager state.',
  );

  const form = state.runtimeInputForms[0];
  assert.strictEqual(
    form.activityId,
    'RuntimeTask',
  );
  assert.strictEqual(
    form.executionContext.processInstanceId,
    'runtime-wait-instance',
  );
  assert.strictEqual(
    form.requiredFields[0].name,
    'branchInstruction',
  );

  await assertRejectsWithCode(
    () =>
      runtime.manager.submitRuntimeInput({
        instanceId: form.instanceId,
        activityId: form.activityId,
        executionId: form.executionId,
        input: {
          branchInstruction: '',
        },
        submissionId: 'submission-invalid',
      }),
    'INVALID_WORKFLOW_RUNTIME_INPUT',
  );
  assert.strictEqual(
    runtime.executor.calls.length,
    0,
  );

  const completed =
    await runtime.manager.submitRuntimeInput({
      instanceId: form.instanceId,
      activityId: form.activityId,
      executionId: form.executionId,
      input: {
        branchInstruction:
          'Run the selected branch',
      },
      submissionId: 'submission-one',
    });

  await waitFor(
    () =>
      runtime.manager.getWorkflowState(
        form.instanceId,
      ).status === 'completed',
    {
      message:
        'Workflow không completed sau runtime input.',
    },
  );
  assert.strictEqual(
    runtime.executor.calls.length,
    1,
  );
  assert.strictEqual(
    completed.runtimeInputForms.length,
    0,
  );
  const completedDashboard =
    runtime.manager.getWorkflowDashboard(
      form.instanceId,
    );
  const completedTask =
    completedDashboard.activities.find(
      (activity) =>
        activity.activityId ===
          'RuntimeTask' &&
        activity.status === 'completed' &&
        activity.metadata.source ===
          'durable-task-execution',
    );
  assert.ok(completedTask);
  assert.strictEqual(
    completedTask.output.acceptedInput,
    'Run the selected branch',
  );
  assert.strictEqual(
    completedTask.metadata.source,
    'durable-task-execution',
  );

  await runtime.manager.submitRuntimeInput({
    instanceId: form.instanceId,
    activityId: form.activityId,
    executionId: form.executionId,
    input: {
      branchInstruction:
        'Run the selected branch',
    },
    submissionId: 'submission-one',
  });
  assert.strictEqual(
    runtime.executor.calls.length,
    1,
    'Submit idempotent không được chạy lại task Completed.',
  );

  await assertRejectsWithCode(
    () =>
      runtime.manager.submitRuntimeInput({
        instanceId: form.instanceId,
        activityId: form.activityId,
        executionId: form.executionId,
        input: {
          branchInstruction:
            'Different duplicate submission',
        },
        submissionId: 'submission-two',
      }),
    'WORKFLOW_RUNTIME_INPUT_ALREADY_SUBMITTED',
  );
  assert.strictEqual(
    runtime.executor.calls.length,
    1,
  );

  const persisted =
    runtime.store.getRuntimeInput({
      instanceId: form.instanceId,
      activityId: form.activityId,
      executionId: form.executionId,
    });
  assert.strictEqual(
    persisted.status,
    'submitted',
  );
  assert.strictEqual(
    persisted.submissionId,
    'submission-one',
  );
  runtime.database.close();
}

async function testRestartRecovery(rootDirectory) {
  const databasePath = path.join(
    rootDirectory,
    'restart.sqlite',
  );
  const firstRuntime =
    await createRuntime(databasePath);
  await registerDefinition(
    firstRuntime.manager,
  );

  const waiting =
    await firstRuntime.manager.startWorkflow({
      instanceId:
        'runtime-restart-instance',
      projectContext,
      definitionId:
        'runtime-input-definition',
      definitionVersion: 1,
      taskBindings: {
        RuntimeTask: createBinding(),
      },
      variables: {
        startFormValues: {},
      },
    });

  assert.strictEqual(waiting.status, 'waiting');
  assert.strictEqual(
    firstRuntime.executor.calls.length,
    0,
  );
  const originalForm =
    waiting.runtimeInputForms[0];
  firstRuntime.database.close();

  const secondRuntime =
    await createRuntime(databasePath);
  const recovered =
    await secondRuntime.manager
      .recoverWorkflows();

  assert.strictEqual(recovered.length, 1);
  const recoveredState =
    secondRuntime.manager.getWorkflowState(
      'runtime-restart-instance',
    );
  assert.strictEqual(
    recoveredState.status,
    'waiting',
  );
  assert.strictEqual(
    recoveredState.runtimeInputForms.length,
    1,
  );
  assert.strictEqual(
    recoveredState.runtimeInputForms[0]
      .executionId,
    originalForm.executionId,
  );
  const recoveredDashboard =
    secondRuntime.manager.getWorkflowDashboard(
      'runtime-restart-instance',
    );
  assert.ok(
    recoveredDashboard.activeActivityIds.includes(
      'RuntimeTask',
    ),
  );
  assert.ok(
    recoveredDashboard.activities.some(
      (activity) =>
        activity.activityId ===
          'RuntimeTask' &&
        activity.status === 'waiting',
    ),
    'Dashboard phải khôi phục waiting activity từ SQLite sau restart.',
  );
  assert.strictEqual(
    secondRuntime.executor.calls.length,
    0,
    'Recovery waiting không được dispatch executor.',
  );

  await secondRuntime.manager
    .submitRuntimeInput({
      instanceId:
        originalForm.instanceId,
      activityId:
        originalForm.activityId,
      executionId:
        originalForm.executionId,
      input: {
        branchInstruction:
          'Resume after restart',
      },
      submissionId:
        'restart-submission',
    });

  await waitFor(
    () =>
      secondRuntime.manager.getWorkflowState(
        originalForm.instanceId,
      ).status === 'completed',
    {
      message:
        'Recovered workflow không completed.',
    },
  );
  assert.strictEqual(
    secondRuntime.executor.calls.length,
    1,
  );
  secondRuntime.database.close();
}

async function testCrashAfterSubmittedBeforeDispatch(
  rootDirectory,
) {
  const databasePath = path.join(
    rootDirectory,
    'submitted-before-dispatch.sqlite',
  );
  const firstRuntime =
    await createRuntime(databasePath);
  await registerDefinition(
    firstRuntime.manager,
  );

  const waiting =
    await firstRuntime.manager.startWorkflow({
      instanceId:
        'submitted-before-dispatch-instance',
      projectContext,
      definitionId:
        'runtime-input-definition',
      definitionVersion: 1,
      taskBindings: {
        RuntimeTask: createBinding(),
      },
      variables: {
        startFormValues: {},
      },
    });
  const form = waiting.runtimeInputForms[0];

  /*
   * Mô phỏng crash boundary: Runtime Input đã commit trong SQLite nhưng
   * engine activation chưa được dispatch và snapshot vẫn đang waiting.
   */
  firstRuntime.store.submitRuntimeInput({
    instanceId: form.instanceId,
    activityId: form.activityId,
    executionId: form.executionId,
    input: {
      branchInstruction:
        'Resume committed input after crash',
    },
    submissionId:
      'submitted-before-dispatch',
  });
  assert.strictEqual(
    firstRuntime.executor.calls.length,
    0,
  );
  firstRuntime.database.close();

  const secondRuntime =
    await createRuntime(databasePath);
  const recovered =
    await secondRuntime.manager
      .recoverWorkflows();

  assert.strictEqual(recovered.length, 1);
  await waitFor(
    () =>
      secondRuntime.manager.getWorkflowState(
        form.instanceId,
      ).status === 'completed',
    {
      message:
        'Submitted Runtime Input không được replay sau recovery.',
    },
  );
  assert.strictEqual(
    secondRuntime.executor.calls.length,
    1,
    'Recovery chỉ được dispatch đúng một execution.',
  );

  const execution =
    secondRuntime.store.listTaskExecutions({
      projectId: projectContext.projectId,
    })[0];
  assert.strictEqual(
    execution.status,
    'completed',
  );
  assert.strictEqual(
    execution.activityId,
    'RuntimeTask',
  );

  await secondRuntime.manager
    .submitRuntimeInput({
      instanceId: form.instanceId,
      activityId: form.activityId,
      executionId: form.executionId,
      input: {
        branchInstruction:
          'Resume committed input after crash',
      },
      submissionId:
        'submitted-before-dispatch',
    });
  assert.strictEqual(
    secondRuntime.executor.calls.length,
    1,
    'Replay idempotent không được duplicate execution.',
  );
  secondRuntime.database.close();
}

async function testCrashAfterUnknownSideEffect(
  rootDirectory,
) {
  const databasePath = path.join(
    rootDirectory,
    'unknown-side-effect.sqlite',
  );
  const firstRuntime =
    await createRuntime(databasePath);
  await registerDefinition(
    firstRuntime.manager,
  );

  const waiting =
    await firstRuntime.manager.startWorkflow({
      instanceId:
        'unknown-side-effect-instance',
      projectContext,
      definitionId:
        'runtime-input-definition',
      definitionVersion: 1,
      taskBindings: {
        RuntimeTask: createBinding(),
      },
      variables: {
        startFormValues: {},
      },
    });
  const form = waiting.runtimeInputForms[0];
  const taskExecutionId =
    `workflow_task_${form.instanceId}_${form.executionId}`;
  const idempotencyKey =
    `workflow:${form.instanceId}:${form.activityId}:${form.executionId}`;

  firstRuntime.store.submitRuntimeInput({
    instanceId: form.instanceId,
    activityId: form.activityId,
    executionId: form.executionId,
    input: {
      branchInstruction:
        'Input dispatched before crash',
    },
    submissionId:
      'unknown-side-effect-submission',
  });
  firstRuntime.store.transaction(() => {
    firstRuntime.store.createTaskExecution({
      executionId: taskExecutionId,
      processInstanceId: form.instanceId,
      taskType: 'scenario.execute',
      activityId: form.activityId,
      projectContext,
      input: {
        values: {
          branchInstruction:
            'Input dispatched before crash',
        },
      },
      idempotencyKey,
    });
    firstRuntime.store.markTaskRunning(
      taskExecutionId,
    );
    firstRuntime.store.appendExecutionEvent({
      executionId: taskExecutionId,
      eventType: 'task-dispatched',
      metadata: {
        idempotencyKey,
        simulatedExternalSideEffect: true,
      },
    });
  });
  firstRuntime.database.close();

  const secondRuntime =
    await createRuntime(databasePath);
  const recovery =
    new DurableExecutionRecovery({
      store: secondRuntime.store,
      taskRunner: {
        validateExecutionArtifacts() {
          return [];
        },
      },
      logger: {
        info() {},
        warn() {},
        error() {},
      },
    });
  const reconciliation =
    recovery.reconcileStartup();

  assert.strictEqual(
    reconciliation.reconciled,
    1,
  );
  assert.strictEqual(
    secondRuntime.store.getTaskExecution(
      taskExecutionId,
    ).status,
    'needs-reconciliation',
  );

  const recovered =
    await secondRuntime.manager
      .recoverWorkflows();
  assert.strictEqual(
    recovered.length,
    1,
    'Workflow waiting vẫn được nạp để hiển thị trạng thái durable.',
  );

  await waitFor(
    () =>
      secondRuntime.manager.getWorkflowState(
        form.instanceId,
      ).status ===
      'needs-reconciliation',
    {
      message:
        'Workflow không chuyển Needs Reconciliation khi execution side effect chưa xác định.',
    },
  );
  assert.strictEqual(
    secondRuntime.executor.calls.length,
    0,
    'Recovery không được tự retry side effect chưa xác định.',
  );
  assert.strictEqual(
    secondRuntime.store.listTaskExecutions({
      projectId: projectContext.projectId,
    }).length,
    1,
    'Recovery không được tạo duplicate task execution.',
  );
  const reconciliationDashboard =
    secondRuntime.manager.getWorkflowDashboard(
      form.instanceId,
    );
  const reconciliationActivity =
    reconciliationDashboard.activities.find(
      (activity) =>
        activity.activityId ===
          'RuntimeTask' &&
        activity.status ===
          'needs-reconciliation',
    );
  assert.ok(
    reconciliationActivity,
    'Dashboard phải phản ánh Needs Reconciliation từ durable task execution.',
  );
  assert.ok(
    reconciliationDashboard.activeActivityIds.includes(
      'RuntimeTask',
    ),
    'Activity cần đối soát phải được highlight trên BPMN diagram.',
  );
  assert.strictEqual(
    reconciliationActivity.metadata
      .idempotencyKey,
    idempotencyKey,
  );
  secondRuntime.database.close();
}

async function main() {
  const rootDirectory = fs.mkdtempSync(
    path.join(
      os.tmpdir(),
      'runtime-input-resume-',
    ),
  );

  try {
    await testWaitSubmitAndDuplicate(
      rootDirectory,
    );
    console.log(
      'PASS testWaitSubmitAndDuplicate',
    );

    await testRestartRecovery(
      rootDirectory,
    );
    console.log('PASS testRestartRecovery');

    await testCrashAfterSubmittedBeforeDispatch(
      rootDirectory,
    );
    console.log(
      'PASS testCrashAfterSubmittedBeforeDispatch',
    );

    await testCrashAfterUnknownSideEffect(
      rootDirectory,
    );
    console.log(
      'PASS testCrashAfterUnknownSideEffect',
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
