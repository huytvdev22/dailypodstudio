const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { ProjectManager } = require('../../electron/project-manager.cjs');
const { WorkflowManager } = require('../../electron/workflow-manager.cjs');
const { DurableExecutionDatabase } = require('../../electron/durable-execution-database.cjs');
const { DurableExecutionStore } = require('../../electron/durable-execution-store.cjs');
const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');

function createTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
}

class FakeBpmnEnginePort {
  constructor() {
    this.states = new Map();
    this.listeners = new Set();
  }

  async validateDefinition() {
    return { valid: true };
  }

  async startInstance(request) {
    const state = {
      instanceId: request.instanceId,
      status: 'waiting',
      activeActivities: [
        {
          activityId: 'Task_Review',
          executionId: 'exec_user_1',
          type: 'bpmn:UserTask',
          name: 'Review Script',
          state: 'wait',
          metadata: {},
        },
      ],
      waitingActivities: [
        {
          activityId: 'Task_Review',
          executionId: 'exec_user_1',
          type: 'bpmn:UserTask',
          name: 'Review Script',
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
      status: 'cancelled',
      activeActivities: [],
      waitingActivities: [],
    };
    this.states.set(instanceId, state);
    return state;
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

const MINIMAL_COMPLETE_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  id="Definitions_1"
  targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="podcast-ux-workflow" isExecutable="true">
    <bpmn:startEvent id="Start_1">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Review" name="Review Script">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_1">
      <bpmn:incoming>Flow_2</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_Review" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Review" targetRef="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

test('Project Workflow UX & Unified Integration Test Suite', async (t) => {
  const rootDir = createTempDir('ux-integration-test');
  const userDataDir = path.join(rootDir, 'user-data');
  const projectsRootDir = path.join(rootDir, 'projects');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(projectsRootDir, { recursive: true });

  const dbPath = path.join(rootDir, 'workflow-runtime.sqlite');

  const database = new DurableExecutionDatabase({
    databasePath: dbPath,
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();

  const store = new DurableExecutionStore({ database });
  const guard = new AutomationExecutionGuard();
  const projectManager = new ProjectManager(userDataDir);
  const fakeEngine = new FakeBpmnEnginePort();

  const workflowManager = new WorkflowManager({
    enginePort: fakeEngine,
    store,
    automationExecutionGuard: guard,
    projectManager,
    logger: { info() {}, warn() {}, error() {} },
  });

  // Wire validator vào projectManager theo đúng interface của project-manager.cjs
  projectManager.setWorkflowAssignmentValidator({
    hasActiveExecution(projectId) {
      return Boolean(store.getActiveWorkflowInstanceByProject(projectId));
    },
    validatePublishedDefinition(definitionId, version) {
      const def = store.getWorkflowDefinition(definitionId, version);
      if (!def) {
        const error = new Error(`Workflow definition "${definitionId}" version ${version} không tồn tại.`);
        error.code = 'WORKFLOW_DEFINITION_NOT_FOUND';
        throw error;
      }
    },
  });

  t.after(async () => {
    try {
      await workflowManager.destroy();
    } catch {}
    try {
      database.close();
    } catch {}
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  let projectA;
  let projectB;
  let activeState;
  const publishedWorkflowId = 'podcast-ux-workflow';

  await t.test('1. Tạo Project mới không tự động gán bất kỳ Workflow nào (workflowDefinition = null)', () => {
    projectA = projectManager.createProject({
      name: 'Podcast Dự Án A',
      parentDirectory: projectsRootDir,
    });
    projectB = projectManager.createProject({
      name: 'Podcast Dự Án B',
      parentDirectory: projectsRootDir,
    });

    assert.equal(projectA.workflowDefinition, null, 'Project A mới tạo phải có workflowDefinition là null');
    assert.equal(projectB.workflowDefinition, null, 'Project B mới tạo phải có workflowDefinition là null');
  });

  await t.test('2. Start Assigned Workflow khi chưa gán workflow bị từ chối với WORKFLOW_NOT_ASSIGNED', async () => {
    await assert.rejects(
      async () => {
        await workflowManager.startAssignedWorkflow({
          projectId: projectA.id,
        });
      },
      (err) => {
        assert.ok(
          err.code === 'WORKFLOW_NOT_ASSIGNED' ||
            err.code === 'WORKFLOW_ASSIGNMENT_REQUIRED' ||
            err.message.includes('chưa được gán Workflow') ||
            err.message.includes('Chưa gán Workflow'),
          `Lỗi phải chỉ rõ dự án chưa được gán workflow, nhận được: ${err.message}`,
        );
        return true;
      },
    );
  });

  await t.test('3. Tạo và Publish Workflow chuẩn hoàn chỉnh qua store', () => {
    store.createWorkflowDefinition({
      definitionId: publishedWorkflowId,
      version: 1,
      bpmnSource: MINIMAL_COMPLETE_BPMN_XML,
      metadata: { name: 'Podcast UX Standard Workflow' },
    });

    const published = store.getWorkflowDefinition(publishedWorkflowId, 1);
    assert.ok(published);
    assert.equal(published.definitionId, publishedWorkflowId);
    assert.equal(published.version, 1);
  });

  await t.test('4. Gán Published Workflow cho Project A thành công', () => {
    const assignment = projectManager.setWorkflowAssignment(
      projectA.id,
      publishedWorkflowId,
      1,
    );

    assert.equal(assignment.definitionId, publishedWorkflowId);
    assert.equal(assignment.definitionVersion, 1);

    const reloadedProject = projectManager.getProjectById(projectA.id);
    assert.deepEqual(reloadedProject.workflowDefinition, {
      definitionId: publishedWorkflowId,
      definitionVersion: 1,
    });
  });

  await t.test('5. Khởi chạy startAssignedWorkflow thành công với đúng definitionId và version đã gán', async () => {
    activeState = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
      variables: {},
    });

    assert.ok(activeState.instanceId, 'Phải sinh instanceId');
    assert.equal(activeState.definitionId, publishedWorkflowId);
    assert.equal(activeState.definitionVersion, 1);
    assert.equal(activeState.status, 'waiting', 'Trạng thái dừng ở Review Script');

    // Kiểm tra instance lưu trong store thuộc đúng Project A
    const persisted = store.getWorkflowInstance(activeState.instanceId);
    assert.equal(persisted.projectContext.projectId, projectA.id);
  });

  await t.test('6. Đang có active instance: chặn đổi assignment và chặn khởi chạy instance thứ hai', async () => {
    assert.throws(
      () => {
        projectManager.setWorkflowAssignment(projectA.id, publishedWorkflowId, 1);
      },
      (err) => {
        assert.ok(
          err.code === 'WORKFLOW_ASSIGNMENT_BUSY' ||
            err.code === 'ACTIVE_EXECUTION_EXISTS' ||
            err.message.includes('đang có workflow đang chạy') ||
            err.message.includes('tiến trình đang chạy'),
        );
        return true;
      },
    );

    await assert.rejects(
      async () => {
        await workflowManager.startAssignedWorkflow({
          projectId: projectA.id,
        });
      },
      (err) => {
        assert.ok(
          err.code === 'PROJECT_ALREADY_HAS_ACTIVE_WORKFLOW' ||
            err.code === 'ACTIVE_WORKFLOW_INSTANCE_EXISTS' ||
            err.code === 'ACTIVE_WORKFLOW_EXISTS' ||
            err.message.includes('tiến trình đang chạy') ||
            err.message.includes('active workflow'),
          `Lỗi nhận được: ${err.code} - ${err.message}`,
        );
        return true;
      },
    );
  });

  await t.test('7. Hoàn tất/Cancel workflow instance và giải phóng lock', async () => {
    const active = workflowManager.getActiveWorkflowForProject(projectA.id);
    assert.ok(active, 'Project A phải có active workflow');

    await workflowManager.cancelWorkflow(active.instanceId);

    const nextActive = workflowManager.getActiveWorkflowForProject(projectA.id);
    assert.equal(nextActive, null, 'Active workflow phải là null sau khi cancelled');

    // Sau khi giải phóng, có thể đổi assignment thành công
    store.createWorkflowDefinition({
      definitionId: publishedWorkflowId,
      version: 2,
      bpmnSource: MINIMAL_COMPLETE_BPMN_XML,
      metadata: { name: 'Podcast UX Standard Workflow v2' },
    });

    const newAssignment = projectManager.setWorkflowAssignment(
      projectA.id,
      publishedWorkflowId,
      2,
    );
    assert.equal(newAssignment.definitionVersion, 2);
  });
});
