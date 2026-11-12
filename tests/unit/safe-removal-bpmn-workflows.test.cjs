'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { ProjectManager } = require('../../electron/project-manager.cjs');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');
const {
  WorkflowManager,
} = require('../../electron/workflow-manager.cjs');
const {
  WorkflowEnginePort,
  WORKFLOW_ENGINE_STATUSES,
} = require('../../electron/workflow-engine-port.cjs');

const MINIMAL_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  id="Definitions_1"
  targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="true">
    <bpmn:startEvent id="StartEvent_1">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="UserTask_1" name="Review Step">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="EndEvent_1">
      <bpmn:incoming>Flow_2</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="UserTask_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="UserTask_1" targetRef="EndEvent_1" />
  </bpmn:process>
</bpmn:definitions>`;

class MockEnginePort extends WorkflowEnginePort {
  constructor() {
    super();
    this.states = new Map();
    this.listeners = new Set();
  }

  async validateDefinition() {
    return { valid: true };
  }

  async startInstance(request) {
    const state = {
      instanceId: request.instanceId,
      status: WORKFLOW_ENGINE_STATUSES.WAITING,
      activeActivities: [
        {
          activityId: 'UserTask_1',
          executionId: 'exec_user_1',
          type: 'bpmn:UserTask',
          name: 'Review Step',
          state: 'wait',
          metadata: {},
        },
      ],
      waitingActivities: [
        {
          activityId: 'UserTask_1',
          executionId: 'exec_user_1',
          type: 'bpmn:UserTask',
          name: 'Review Step',
          state: 'wait',
          metadata: {},
        },
      ],
      variables: { ...(request.variables || {}) },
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
    return this.getExecutionState(instanceId)?.activeActivities || [];
  }

  getWaitingActivities(instanceId) {
    return this.getExecutionState(instanceId)?.waitingActivities || [];
  }

  async stopInstance(instanceId) {
    const current = this.getExecutionState(instanceId) || {};
    const state = {
      ...current,
      status: WORKFLOW_ENGINE_STATUSES.STOPPED,
      activeActivities: [],
      waitingActivities: [],
    };
    this.states.set(instanceId, state);
    return state;
  }

  async recoverInstance(request) {
    const state = {
      instanceId: request.instanceId,
      status: WORKFLOW_ENGINE_STATUSES.WAITING,
      activeActivities: [
        {
          activityId: 'UserTask_1',
          executionId: 'exec_user_1',
          type: 'bpmn:UserTask',
          name: 'Review Step',
          state: 'wait',
          metadata: {},
        },
      ],
      waitingActivities: [
        {
          activityId: 'UserTask_1',
          executionId: 'exec_user_1',
          type: 'bpmn:UserTask',
          name: 'Review Step',
          state: 'wait',
          metadata: {},
        },
      ],
      variables: {},
      output: {},
      error: null,
    };
    this.states.set(request.instanceId, state);
    return state;
  }

  async resumeInstance(instanceId) {
    return this.getExecutionState(instanceId);
  }

  async exportState(instanceId) {
    return {
      workflowState: this.getExecutionState(instanceId),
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

test.describe('Safe Removal of Hardcoded BPMN Workflows', () => {
  let tempDir;
  let userDataDir;
  let projectsRootDir;
  let projectManager;
  let store;
  let database;
  let guard;
  let mockEngine;
  let workflowManager;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'dps-safe-removal-test-'),
    );
    userDataDir = path.join(tempDir, 'user-data');
    projectsRootDir = path.join(tempDir, 'projects');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(projectsRootDir, { recursive: true });

    projectManager = new ProjectManager(userDataDir);

    const dbPath = path.join(tempDir, 'workflow-runtime.sqlite');
    database = new DurableExecutionDatabase({
      databasePath: dbPath,
      logger: { info() {}, warn() {}, error() {} },
    });
    await database.initialize();

    store = new DurableExecutionStore({ database });

    guard = new AutomationExecutionGuard();
    mockEngine = new MockEnginePort();

    workflowManager = new WorkflowManager({
      enginePort: mockEngine,
      store,
      automationExecutionGuard: guard,
      projectManager,
      logger: { info() {}, warn() {}, error() {} },
    });

    projectManager.setWorkflowAssignmentValidator({
      validatePublishedDefinition: (definitionId, version) => {
        const def = store.getWorkflowDefinition(definitionId, version);
        if (!def?.bpmnSource) {
          const err = new Error(
            `Workflow definition "${definitionId}" version ${version} không tồn tại hoặc chưa được publish.`,
          );
          err.code = 'WORKFLOW_DEFINITION_NOT_FOUND';
          throw err;
        }
        return def;
      },
      hasActiveExecution: (projectId) => {
        const active = store.getActiveWorkflowInstanceByProject(projectId);
        return Boolean(active);
      },
    });
  });

  test.afterEach(async () => {
    if (database) {
      database.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('1. Electron khởi động khi không có hai file BPMN', async () => {
    const pilotPath = path.resolve(
      __dirname,
      '../../electron/workflows/daily-podcast-pilot.bpmn',
    );
    const e2ePath = path.resolve(
      __dirname,
      '../../electron/workflows/podcast-pilot-e2e.bpmn',
    );

    // Xác nhận 2 file đã hoàn toàn bị xóa khỏi production
    assert.strictEqual(fs.existsSync(pilotPath), false, 'File daily-podcast-pilot.bpmn không được tồn tại');
    assert.strictEqual(fs.existsSync(e2ePath), false, 'File podcast-pilot-e2e.bpmn không được tồn tại');

    // Khởi động Workflow recovery mà không có file -> thành công, không văng lỗi
    const recoveryReport = await workflowManager.recoverWorkflows();
    assert.ok(Array.isArray(recoveryReport));
  });

  test('2. Tạo Project mới với workflowDefinition = null', () => {
    const project = projectManager.createProject({
      name: 'Project_Without_Workflow',
      parentDirectory: projectsRootDir,
    });

    assert.strictEqual(project.workflowDefinition, null);

    const reloaded = projectManager.getProjectById(project.id);
    assert.strictEqual(reloaded.workflowDefinition, null);
  });

  test('3. Project chưa gán Workflow không tự động chạy Pilot', async () => {
    const project = projectManager.createProject({
      name: 'Project_Unassigned',
      parentDirectory: projectsRootDir,
    });

    await assert.rejects(
      async () => {
        await workflowManager.startAssignedWorkflow({
          projectId: project.id,
        });
      },
      (err) => {
        assert.strictEqual(err.code, 'WORKFLOW_NOT_ASSIGNED');
        assert.ok(err.message.includes('chưa được gán Workflow'));
        return true;
      },
    );
  });

  test('4. Gán Published Workflow cho Project thành công', () => {
    // Publish một workflow mới
    store.createWorkflowDefinition({
      definitionId: 'my-custom-podcast-flow',
      version: 1,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'My Custom Podcast Flow' },
    });

    const project = projectManager.createProject({
      name: 'Project_To_Assign',
      parentDirectory: projectsRootDir,
    });
    assert.strictEqual(project.workflowDefinition, null);

    // Gán workflow
    const res = projectManager.setWorkflowAssignment(
      project.id,
      'my-custom-podcast-flow',
      1,
    );

    assert.strictEqual(res.definitionId, 'my-custom-podcast-flow');
    assert.strictEqual(res.definitionVersion, 1);

    const reloaded = projectManager.getProjectById(project.id);
    assert.deepStrictEqual(reloaded.workflowDefinition, {
      definitionId: 'my-custom-podcast-flow',
      definitionVersion: 1,
    });
  });

  test('5. Start chạy đúng Assigned Workflow', async () => {
    store.createWorkflowDefinition({
      definitionId: 'my-custom-podcast-flow',
      version: 1,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'My Custom Podcast Flow' },
    });

    const project = projectManager.createProject({
      name: 'Project_Run_Assigned',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: 'my-custom-podcast-flow',
        definitionVersion: 1,
      },
    });

    const state = await workflowManager.startAssignedWorkflow({
      projectId: project.id,
    });

    assert.ok(state.instanceId);
    const instance = store.getWorkflowInstance(state.instanceId);
    assert.strictEqual(instance.definitionId, 'my-custom-podcast-flow');
    assert.strictEqual(instance.definitionVersion, 1);
    assert.strictEqual(instance.projectContext.projectId, project.id);
  });

  test('6. Project cũ có assignment hợp lệ vẫn hoạt động', async () => {
    store.createWorkflowDefinition({
      definitionId: 'existing-legacy-flow',
      version: 2,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'Existing Legacy Flow' },
    });

    const project = projectManager.createProject({
      name: 'Project_Legacy_Valid',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: 'existing-legacy-flow',
        definitionVersion: 2,
      },
    });

    const state = await workflowManager.startAssignedWorkflow({
      projectId: project.id,
    });

    assert.ok(state.instanceId);
    const instance = store.getWorkflowInstance(state.instanceId);
    assert.strictEqual(instance.definitionId, 'existing-legacy-flow');
    assert.strictEqual(instance.definitionVersion, 2);
  });

  test('7. Project cũ có assignment không hợp lệ được báo lỗi rõ', async () => {
    const project = projectManager.createProject({
      name: 'Project_Invalid_Assignment',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: 'deleted-workflow-definition',
        definitionVersion: 99,
      },
    });

    await assert.rejects(
      async () => {
        await workflowManager.startAssignedWorkflow({
          projectId: project.id,
        });
      },
      (err) => {
        assert.strictEqual(err.code, 'WORKFLOW_DEFINITION_NOT_FOUND');
        assert.ok(err.message.includes('deleted-workflow-definition'));
        return true;
      },
    );
  });

  test('8. Running instances vẫn có thể recover theo Definition đã persist', async () => {
    store.createWorkflowDefinition({
      definitionId: 'recoverable-flow',
      version: 1,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'Recoverable Flow' },
    });

    const project = projectManager.createProject({
      name: 'Project_Recoverable',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: 'recoverable-flow',
        definitionVersion: 1,
      },
    });

    const state = await workflowManager.startAssignedWorkflow({
      projectId: project.id,
    });

    // Tạo snapshot để có thể recover
    store.createWorkflowSnapshot({
      instanceId: state.instanceId,
      definitionId: 'recoverable-flow',
      definitionVersion: 1,
      snapshotType: 'engine-state',
      engineState: { executionId: 'test_engine_state' },
      workflowState: { status: 'waiting' },
    });

    // Thực hiện recovery
    const recoveryReport = await workflowManager.recoverWorkflows();
    assert.ok(Array.isArray(recoveryReport));
    const recovered = recoveryReport.find((r) => r.instanceId === state.instanceId);
    assert.ok(recovered, 'Instance phải được phục hồi thành công từ SQLite');
  });

  test('9. Test fixtures không phụ thuộc production BPMN files', () => {
    const pilotFixture = path.resolve(
      __dirname,
      '../fixtures/bpmn/legacy-daily-podcast-pilot.bpmn',
    );
    const e2eFixture = path.resolve(
      __dirname,
      '../fixtures/bpmn/legacy-podcast-pilot-e2e.bpmn',
    );

    assert.strictEqual(fs.existsSync(pilotFixture), true, 'Fixture legacy pilot phải tồn tại');
    assert.strictEqual(fs.existsSync(e2eFixture), true, 'Fixture legacy e2e phải tồn tại');

    const pilotXml = fs.readFileSync(pilotFixture, 'utf8');
    const e2eXml = fs.readFileSync(e2eFixture, 'utf8');
    assert.ok(pilotXml.includes('definitions'));
    assert.ok(e2eXml.includes('definitions'));
  });

  test('10. Không cho phép gán Workflow chưa publish hoặc version không tồn tại', () => {
    const project = projectManager.createProject({
      name: 'Project_Reject_Invalid_Assignment',
      parentDirectory: projectsRootDir,
    });

    assert.throws(
      () => {
        projectManager.setWorkflowAssignment(
          project.id,
          'non-existent-definition',
          1,
        );
      },
      (err) => {
        assert.strictEqual(err.code, 'WORKFLOW_DEFINITION_NOT_FOUND');
        assert.ok(err.message.includes('non-existent-definition'));
        return true;
      },
    );
  });
});
