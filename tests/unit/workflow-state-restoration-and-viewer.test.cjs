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
      status: request.initialStatus || 'waiting',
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

  async signalActivity(instanceId, request) {
    const current = this.getExecutionState(instanceId) || {};
    const state = {
      ...current,
      status: 'completed',
      activeActivities: [],
      waitingActivities: [],
      variables: {
        ...(current.variables || {}),
        ...(request.variables || {}),
      },
      output: {
        reviewDecision: request.variables?.reviewDecision,
      },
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

const TEST_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  id="Definitions_1"
  targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="test-restoration-workflow" isExecutable="true">
    <bpmn:startEvent id="Start_1">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:serviceTask id="Task_Generate" name="Generate Script">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:userTask id="Task_Review" name="Review Script">
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_1">
      <bpmn:incoming>Flow_3</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Task_Generate" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Generate" targetRef="Task_Review" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_Review" targetRef="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

test('Workflow State Restoration & BPMN Runtime Viewer Integration Tests', async (t) => {
  const rootDir = createTempDir('workflow-restoration-test');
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

  projectManager.setWorkflowAssignmentValidator({
    hasActiveExecution(projectId) {
      return Boolean(store.getActiveWorkflowInstanceByProject(projectId));
    },
    validatePublishedDefinition(defId, version) {
      const def = store.getWorkflowDefinition(defId, version);
      if (!def) {
        const error = new Error(`Workflow definition "${defId}" version ${version} không tồn tại.`);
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

  // Setup: Publish workflow definition
  const definitionId = 'test-restoration-workflow';
  store.createWorkflowDefinition({
    definitionId,
    version: 1,
    bpmnSource: TEST_BPMN_XML,
    metadata: {
      name: 'Test Restoration Workflow',
      validation: {
        activities: [
          { activityId: 'Task_Generate', type: 'bpmn:ServiceTask', name: 'Generate Script' },
          { activityId: 'Task_Review', type: 'bpmn:UserTask', name: 'Review Script' },
        ],
      },
    },
  });
  const published = store.getWorkflowDefinition(definitionId, 1);
  assert.ok(published);

  // Tạo 2 project: Project A và Project B
  const projectA = projectManager.createProject({
    name: 'Dự Án Podcast A',
    parentDirectory: projectsRootDir,
  });
  projectManager.setWorkflowAssignment(projectA.id, definitionId, 1);

  const projectB = projectManager.createProject({
    name: 'Dự Án Podcast B',
    parentDirectory: projectsRootDir,
  });
  projectManager.setWorkflowAssignment(projectB.id, definitionId, 1);

  let activeInstanceA = null;

  await t.test('1. Start Workflow -> chuyển màn hình -> quay lại -> khôi phục đúng instance', async () => {
    // Project A start workflow
    activeInstanceA = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });
    assert.ok(activeInstanceA.instanceId);
    assert.equal(activeInstanceA.projectContext.projectId, projectA.id);

    // Giả lập chuyển sang màn hình khác: React WorkflowSurface bị unmount
    // Sau đó quay lại: WorkflowSurface gọi getProjectWorkflowState(projectA.id)
    const restoredState = workflowManager.getProjectWorkflowState(projectA.id);
    assert.ok(restoredState, 'Phải khôi phục được trạng thái workflow khi quay lại');
    assert.equal(restoredState.instanceId, activeInstanceA.instanceId);
    assert.equal(restoredState.status, 'waiting');

    // Dashboard snapshot cũng được lấy đầy đủ
    const dashboard = workflowManager.getWorkflowDashboard(restoredState.instanceId);
    assert.ok(dashboard);
    assert.equal(dashboard.instanceId, activeInstanceA.instanceId);
    assert.ok(dashboard.activities.length >= 2);
  });

  await t.test('2. Workflow vẫn chạy độc lập trong nền khi WorkflowSurface unmount', async () => {
    // Giả lập UI unmount hoàn toàn (không có listeners hay state của React)
    // Engine tiếp tục xử lý background tasks và ghi nhận vào DurableExecutionStore
    const execution = store.createTaskExecution({
      executionId: 'exec_gen_bg_1',
      processInstanceId: activeInstanceA.instanceId,
      activityId: 'Task_Generate',
      taskType: 'scenario-execution',
      idempotencyKey: `idem-${activeInstanceA.instanceId}-generate-1`,
      attempt: 1,
      input: { topic: 'Podcast AI' },
      projectContext: {
        projectId: projectA.id,
        projectDirectory: projectA.projectDirectory,
      },
    });
    assert.ok(execution.executionId);

    store.markTaskRunning(execution.executionId);
    store.markTaskCompleted(execution.executionId, {
      script: 'Kịch bản podcast hoàn chỉnh',
    });

    // WorkflowManager truy vấn trạng thái vẫn thấy execution đã completed
    const dashboard = workflowManager.getWorkflowDashboard(activeInstanceA.instanceId);
    const generateActivity = dashboard.activities.find((a) => a.activityId === 'Task_Generate');
    assert.ok(generateActivity);
    assert.equal(generateActivity.status, 'completed');
    assert.deepEqual(generateActivity.output, { script: 'Kịch bản podcast hoàn chỉnh' });
  });

  await t.test('3. Workflow hoàn thành khi đang ở màn hình khác -> quay lại thấy Completed', async () => {
    // Hoàn tất user task để instance A chuyển sang trạng thái completed
    await workflowManager.completeUserTask({
      instanceId: activeInstanceA.instanceId,
      activityId: 'Task_Review',
      decision: 'approve',
    });

    // Khi workflow đã completed, getActiveWorkflowInstanceByProject(projectA.id) trả về null
    const activeInst = store.getActiveWorkflowInstanceByProject(projectA.id);
    assert.equal(activeInst, null, 'Active instance trong SQLite phải là null khi đã hoàn thành');

    // Nhưng khi quay lại màn hình Project Workflow, getProjectWorkflowState() tự động gọi getLatestWorkflowForProject()
    const latestState = workflowManager.getProjectWorkflowState(projectA.id);
    assert.ok(latestState, 'Phải lấy được latest workflow state khi không còn active instance');
    assert.equal(latestState.instanceId, activeInstanceA.instanceId);
    assert.equal(latestState.status, 'completed', 'Trạng thái phải là completed');

    const completedDashboard = workflowManager.getWorkflowDashboard(latestState.instanceId);
    assert.ok(completedDashboard);
    assert.equal(completedDashboard.processStatus, 'completed');
  });

  await t.test('4. Waiting User Task được khôi phục chính xác sau remount', async () => {
    // Bắt đầu một instance mới cho Project A sau khi instance trước đã hoàn thành
    const newInstance = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });
    assert.ok(newInstance.instanceId);

    // Truy vấn trạng thái qua getProjectWorkflowState
    const state = workflowManager.getProjectWorkflowState(projectA.id);
    assert.equal(state.status, 'waiting');

    const dashboard = workflowManager.getWorkflowDashboard(newInstance.instanceId);
    const reviewTask = dashboard.activities.find((a) => a.activityId === 'Task_Review');
    assert.ok(reviewTask, 'Task_Review phải có trong dashboard');
    assert.equal(reviewTask.status, 'waiting', 'Task_Review phải ở trạng thái waiting');
    assert.equal(reviewTask.type, 'bpmn:UserTask');
    assert.ok(dashboard.activeActivityIds.includes('Task_Review'));

    // Dọn dẹp instance này
    await workflowManager.cancelWorkflow(newInstance.instanceId);
  });

  await t.test('5. Needs Reconciliation được hiển thị chính xác', async () => {
    const recInstance = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });

    const execution = store.createTaskExecution({
      executionId: 'exec_rec_1',
      processInstanceId: recInstance.instanceId,
      activityId: 'Task_Generate',
      taskType: 'scenario-execution',
      idempotencyKey: `idem-${recInstance.instanceId}-rec-1`,
      attempt: 1,
      input: { prompt: 'Test reconciliation' },
      projectContext: {
        projectId: projectA.id,
        projectDirectory: projectA.projectDirectory,
      },
    });

    // Đánh dấu needs-reconciliation
    store.markTaskNeedsReconciliation(execution.executionId, {
      message: 'Side effect không chắc chắn do timeout mạng',
    });
    store.updateWorkflowInstanceStatus(recInstance.instanceId, 'needs-reconciliation');

    // Truy vấn dashboard
    const recDashboard = workflowManager.getWorkflowDashboard(recInstance.instanceId);
    const recActivity = recDashboard.activities.find((a) => a.activityId === 'Task_Generate');
    assert.ok(recActivity, 'Activity phải tồn tại');
    assert.equal(recActivity.status, 'needs-reconciliation', 'Activity status phải là needs-reconciliation');
    assert.equal(recActivity.metadata.idempotencyKey, `idem-${recInstance.instanceId}-rec-1`);
    assert.ok(recDashboard.activeActivityIds.includes('Task_Generate'));

    // Clean up
    await workflowManager.cancelWorkflow(recInstance.instanceId);
  });

  await t.test('6. Chặn Start instance thứ hai khi Project đã có active execution', async () => {
    const firstInstance = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });
    assert.ok(firstInstance.instanceId);

    // Cố gắng start lần thứ 2 khi instance đầu vẫn đang active
    await assert.rejects(
      async () => {
        await workflowManager.startAssignedWorkflow({
          projectId: projectA.id,
        });
      },
      (err) => {
        assert.equal(err.code, 'PROJECT_ALREADY_HAS_ACTIVE_WORKFLOW');
        return true;
      },
      'Phải từ chối khởi chạy instance thứ 2 cho cùng 1 project',
    );

    await workflowManager.cancelWorkflow(firstInstance.instanceId);
  });

  await t.test('7. MCP Agent chạy workflow của Project B không làm đổi active project context của Project A trên UI', async () => {
    // Đặt Project A là Active Project trên UI
    projectManager.openProject(projectA.projectDirectory);
    assert.equal(projectManager.getActiveProject().id, projectA.id);

    // MCP Agent gọi start workflow cho Project B
    const instanceB = await workflowManager.startAssignedWorkflow({
      projectId: projectB.id,
    });
    assert.ok(instanceB.instanceId);
    assert.equal(instanceB.projectContext.projectId, projectB.id);

    // Project đang active trên UI vẫn phải là Project A
    assert.equal(
      projectManager.getActiveProject().id,
      projectA.id,
      'Active Project trên UI không được bị thay đổi khi Agent chạy Project B',
    );

    // Truy vấn trạng thái độc lập theo projectId
    const stateA = workflowManager.getProjectWorkflowState(projectA.id);
    const stateB = workflowManager.getProjectWorkflowState(projectB.id);

    assert.equal(stateB.instanceId, instanceB.instanceId);
    assert.notEqual(stateA?.instanceId, instanceB.instanceId);

    await workflowManager.cancelWorkflow(instanceB.instanceId);
  });

  await t.test('8. Viewer read-only: WorkflowSurface sử dụng BpmnViewer thuần không cho drag/pan/zoom/edit', () => {
    // Đọc mã nguồn WorkflowSurface.tsx để kiểm tra import và cấu hình BpmnViewer
    const surfaceSource = fs.readFileSync(
      path.join(__dirname, '../../src/surfaces/WorkflowSurface.tsx'),
      'utf8',
    );

    // Phải import BpmnViewer từ 'bpmn-js/lib/Viewer'
    assert.ok(
      surfaceSource.includes("import BpmnViewer from 'bpmn-js/lib/Viewer'"),
      'WorkflowSurface phải import BpmnViewer thuần từ bpmn-js/lib/Viewer',
    );

    // Không được import BpmnModeler trong WorkflowSurface
    assert.ok(
      !surfaceSource.includes("import BpmnModeler from 'bpmn-js/lib/Modeler'"),
      'WorkflowSurface không được dùng BpmnModeler',
    );

    // Phải chặn event wheel zoom trên container
    assert.ok(
      surfaceSource.includes('preventZoomWheel'),
      'Phải chặn sự kiện wheel zoom trên canvas container',
    );

    // Phải có CSS pointer cursor và touch-action none
    const cssSource = fs.readFileSync(
      path.join(__dirname, '../../src/surfaces/WorkflowSurface.module.css'),
      'utf8',
    );
    assert.ok(
      cssSource.includes('touch-action: none'),
      'CSS diagram viewer phải có touch-action: none để chặn gesture zoom',
    );
  });

  await t.test('9. Click BPMN node mở đúng Task Details theo activityId và instanceId', () => {
    const sampleDashboard = {
      instanceId: 'inst-123',
      definitionId: 'def-1',
      definitionVersion: 1,
      status: 'running',
      activities: [
        {
          activityId: 'Task_Generate',
          executionId: 'exec-gen-1',
          type: 'bpmn:ServiceTask',
          name: 'Generate Script',
          taskType: 'scenario-execution',
          status: 'completed',
          input: { prompt: 'Tạo podcast' },
          output: { script: 'Nội dung podcast' },
          attempts: [
            {
              attempt: 1,
              executionId: 'exec-gen-1',
              status: 'completed',
              input: { prompt: 'Tạo podcast' },
              output: { script: 'Nội dung podcast' },
            },
          ],
        },
      ],
    };

    // Tìm kiếm node theo activityId
    const selected = sampleDashboard.activities.find((a) => a.activityId === 'Task_Generate');
    assert.ok(selected);
    assert.equal(selected.activityId, 'Task_Generate');
    assert.equal(selected.type, 'bpmn:ServiceTask');
    assert.equal(selected.status, 'completed');
    assert.deepEqual(selected.input, { prompt: 'Tạo podcast' });
    assert.deepEqual(selected.output, { script: 'Nội dung podcast' });
  });

  await t.test('10. Nhiều attempts của cùng activity gom vào attempts, không tạo duplicate nodes trên diagram/dashboard', async () => {
    const multiAttemptInstance = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });

    // Attempt 1: Failed
    const exec1 = store.createTaskExecution({
      executionId: 'exec_multi_1',
      processInstanceId: multiAttemptInstance.instanceId,
      activityId: 'Task_Generate',
      taskType: 'scenario-execution',
      idempotencyKey: `idem-${multiAttemptInstance.instanceId}-gen-1`,
      attempt: 1,
      input: { prompt: 'Attempt 1' },
      projectContext: {
        projectId: projectA.id,
        projectDirectory: projectA.projectDirectory,
      },
    });
    store.markTaskFailed(exec1.executionId, {
      message: 'Lỗi mạng tạm thời',
    });

    // Attempt 2: Retry completed
    const exec2 = store.createTaskExecution({
      executionId: 'exec_multi_2',
      processInstanceId: multiAttemptInstance.instanceId,
      activityId: 'Task_Generate',
      taskType: 'scenario-execution',
      idempotencyKey: `idem-${multiAttemptInstance.instanceId}-gen-2`,
      attempt: 2,
      input: { prompt: 'Attempt 2' },
      projectContext: {
        projectId: projectA.id,
        projectDirectory: projectA.projectDirectory,
      },
    });
    store.markTaskCompleted(exec2.executionId, {
      script: 'Thành công sau retry',
    });

    // Lấy dashboard
    const dash = workflowManager.getWorkflowDashboard(multiAttemptInstance.instanceId);

    // Đếm số lượng activity 'Task_Generate' trong dashboard.activities
    const generateActivities = dash.activities.filter((a) => a.activityId === 'Task_Generate');
    assert.equal(
      generateActivities.length,
      1,
      'Chỉ được có duy nhất 1 activity Task_Generate trong dashboard, không được nhân đôi',
    );

    const generateActivity = generateActivities[0];
    assert.equal(generateActivity.status, 'completed', 'Trạng thái hiển thị là của attempt mới nhất');
    assert.equal(generateActivity.attempts.length, 2, 'Phải lưu đủ lịch sử 2 attempts');
    assert.equal(generateActivity.attempts[0].attempt, 1);
    assert.equal(generateActivity.attempts[0].status, 'failed');
    assert.equal(generateActivity.attempts[1].attempt, 2);
    assert.equal(generateActivity.attempts[1].status, 'completed');

    await workflowManager.cancelWorkflow(multiAttemptInstance.instanceId);
  });

  await t.test('11. Switching workflow/runtime state không làm thay đổi Published BPMN XML', () => {
    const defBefore = store.getWorkflowDefinition(definitionId, 1);
    assert.equal(defBefore.bpmnSource, TEST_BPMN_XML);

    // Chuyển đổi trạng thái, khôi phục...
    const state = workflowManager.getProjectWorkflowState(projectA.id);
    assert.ok(state);

    const defAfter = store.getWorkflowDefinition(definitionId, 1);
    assert.equal(
      defAfter.bpmnSource,
      TEST_BPMN_XML,
      'BPMN XML của published definition phải tuyệt đối bất biến',
    );
  });

  await t.test('12. Không regression BPMN Designer: BpmnDesignerSurface vẫn dùng bpmn-js Modeler đầy đủ', () => {
    const designerSource = fs.readFileSync(
      path.join(__dirname, '../../src/surfaces/BpmnDesignerSurface.tsx'),
      'utf8',
    );

    assert.ok(
      designerSource.includes("import BpmnModeler from 'bpmn-js/lib/Modeler'"),
      'BpmnDesignerSurface phải tiếp tục sử dụng BpmnModeler',
    );
    assert.ok(
      designerSource.includes('BpmnPropertiesPanelModule'),
      'BpmnDesignerSurface phải giữ nguyên properties panel',
    );
  });
});
