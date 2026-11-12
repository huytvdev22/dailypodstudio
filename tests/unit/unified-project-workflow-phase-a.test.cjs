'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');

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
  LocalMcpBridgeServer,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  LocalMcpBridgeClient,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  DpsMcpServer,
} = require('../../electron/mcp/dps-mcp-server.cjs');
const {
  WorkflowPilotTaskMapper,
} = require('../../electron/workflow-pilot-task-mapper.cjs');
const {
  ProjectFileService,
} = require('../../electron/project-file-service.cjs');

const WORKFLOW_X_ID = 'workflow-x';
const WORKFLOW_Y_ID = 'workflow-y';
const PILOT_ID = 'daily-podcast-pilot';

const MINIMAL_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  id="Definitions_1"
  targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="true">
    <bpmn:startEvent id="StartEvent_1">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="UserTask_Review" name="Review Step">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="EndEvent_1">
      <bpmn:incoming>Flow_2</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="UserTask_Review" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="UserTask_Review" targetRef="EndEvent_1" />
  </bpmn:process>
</bpmn:definitions>`;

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
          activityId: 'UserTask_Review',
          executionId: 'exec_user_1',
          type: 'bpmn:UserTask',
          name: 'Review Step',
          state: 'wait',
          metadata: {},
        },
      ],
      waitingActivities: [
        {
          activityId: 'UserTask_Review',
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

test.describe('Phase A: Unified Project Workflow — Assignment & Start Contract', () => {
  let tempDir;
  let userDataDir;
  let projectsRootDir;
  let projectManager;
  let store;
  let database;
  let guard;
  let fakeEngine;
  let workflowManager;
  let taskMapper;

  let bridgeFilePath;
  let bridgeServer;
  let bridgeClient;
  let mcpServer;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'dps-unified-workflow-test-'),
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

    // Seed published definitions
    store.createWorkflowDefinition({
      definitionId: WORKFLOW_X_ID,
      version: 1,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'Workflow X' },
    });

    store.createWorkflowDefinition({
      definitionId: WORKFLOW_Y_ID,
      version: 1,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'Workflow Y v1' },
    });

    store.createWorkflowDefinition({
      definitionId: WORKFLOW_Y_ID,
      version: 2,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'Workflow Y v2' },
    });

    store.createWorkflowDefinition({
      definitionId: PILOT_ID,
      version: 1,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'Daily Podcast Pilot' },
    });

    guard = new AutomationExecutionGuard();
    fakeEngine = new FakeBpmnEnginePort();
    const projectFileService = new ProjectFileService(projectManager);
    taskMapper = new WorkflowPilotTaskMapper({ projectFileService });

    workflowManager = new WorkflowManager({
      enginePort: fakeEngine,
      store,
      automationExecutionGuard: guard,
      projectManager,
      workflowPilotTaskMapper: taskMapper,
      logger: { info() {}, warn() {}, error() {} },
    });

    // Wire validator on projectManager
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

    // Wire MCP bridge for testing MCP interactions
    bridgeFilePath = path.join(tempDir, 'mcp-bridge.json');
    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      logger: { info() {}, warn() {}, error() {} },
    });

    bridgeServer.registerMethod('setWorkflowAssignment', async ({
      projectId,
      definitionId,
      version,
    }) => {
      return projectManager.setWorkflowAssignment(projectId, definitionId, version);
    });

    bridgeServer.registerMethod('startAssignedWorkflow', async ({
      projectId = null,
      variables = {},
      metadata = {},
    }) => {
      const targetId = projectId || projectManager.getActiveProject()?.id;
      return workflowManager.startAssignedWorkflow({
        projectId: targetId,
        variables,
        metadata,
      });
    });

    bridgeServer.registerMethod('startWorkflow', async ({
      projectId = null,
      definitionId = null,
      definitionVersion = 1,
      variables = {},
      pilotConfiguration = null,
      allowOverride = false,
      metadata = {},
    }) => {
      const targetId = projectId || projectManager.getActiveProject()?.id;
      const project = projectManager.getProjectById(targetId);
      const assigned = project.workflowDefinition || {
        definitionId: PILOT_ID,
        definitionVersion: 1,
      };

      if (!definitionId || (definitionId === assigned.definitionId && Number(definitionVersion) === Number(assigned.definitionVersion))) {
        return workflowManager.startAssignedWorkflow({
          projectId: targetId,
          variables,
          pilotConfiguration,
          metadata: {
            ...metadata,
            triggerSource: 'mcp-control-plane',
          },
        });
      }

      const projectContext = projectManager.resolveProjectContext(targetId);
      return workflowManager.startWorkflow({
        projectContext: {
          projectId: projectContext.projectId,
          projectDirectory: projectContext.projectDirectory,
        },
        definitionId,
        definitionVersion,
        variables,
        metadata: {
          ...metadata,
          allowDefinitionOverride: Boolean(allowOverride),
          triggerSource: 'mcp-control-plane',
        },
      });
    });

    bridgeServer.registerMethod('cancelWorkflow', async ({ instanceId }) => {
      return workflowManager.cancelWorkflow(instanceId);
    });

    await bridgeServer.start();
    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    mcpServer = new DpsMcpServer({ bridgeClient });
  });

  test.afterEach(async () => {
    if (bridgeServer) {
      await bridgeServer.stop();
    }
    if (database) {
      database.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('1. Project A được gán Workflow X v1', () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    assert.strictEqual(projectA.workflowDefinition.definitionId, WORKFLOW_X_ID);
    assert.strictEqual(projectA.workflowDefinition.definitionVersion, 1);

    const reloaded = projectManager.getProjectById(projectA.id);
    assert.strictEqual(reloaded.workflowDefinition.definitionId, WORKFLOW_X_ID);
    assert.strictEqual(reloaded.workflowDefinition.definitionVersion, 1);
  });

  test('2. Project B được gán Workflow Y v2', () => {
    const projectB = projectManager.createProject({
      name: 'Project_Beta',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_Y_ID,
        definitionVersion: 2,
      },
    });

    assert.strictEqual(projectB.workflowDefinition.definitionId, WORKFLOW_Y_ID);
    assert.strictEqual(projectB.workflowDefinition.definitionVersion, 2);
  });

  test('3. Start A thực thi đúng X v1', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    const state = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
      variables: { testVar: 'hello-a' },
    });

    assert.ok(state.instanceId);
    const instance = store.getWorkflowInstance(state.instanceId);
    assert.strictEqual(instance.definitionId, WORKFLOW_X_ID);
    assert.strictEqual(instance.definitionVersion, 1);
    assert.strictEqual(instance.projectContext.projectId, projectA.id);
  });

  test('4. Workflow không cần Start Form vẫn chạy đúng definition', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha_NoForm',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    // Start không truyền bất kỳ formValues nào
    const state = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });

    assert.ok(state.instanceId);
    const instance = store.getWorkflowInstance(state.instanceId);
    assert.strictEqual(instance.definitionId, WORKFLOW_X_ID);
    assert.strictEqual(instance.definitionVersion, 1);
    assert.strictEqual(instance.status, 'waiting');
  });

  test('5. Publish X v2 không tự đổi assignment của A', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    // Publish phiên bản 2 cho Workflow X
    store.createWorkflowDefinition({
      definitionId: WORKFLOW_X_ID,
      version: 2,
      bpmnSource: MINIMAL_BPMN_XML,
      metadata: { name: 'Workflow X v2' },
    });

    // Kiểm tra Project A: assignment vẫn là v1
    const reloaded = projectManager.getProjectById(projectA.id);
    assert.strictEqual(reloaded.workflowDefinition.definitionVersion, 1);

    // Khi start A, vẫn chạy đúng v1
    const state = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });
    const instance = store.getWorkflowInstance(state.instanceId);
    assert.strictEqual(instance.definitionVersion, 1);
  });

  test('6. Đổi assignment khi có active instance bị từ chối', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    // Khởi chạy execution (trạng thái waiting -> active)
    await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });

    // Publish v2
    store.createWorkflowDefinition({
      definitionId: WORKFLOW_X_ID,
      version: 2,
      bpmnSource: MINIMAL_BPMN_XML,
    });

    // Đổi assignment khi đang active -> phải bị từ chối với WORKFLOW_ASSIGNMENT_BUSY
    assert.throws(
      () => {
        projectManager.setWorkflowAssignment(projectA.id, WORKFLOW_X_ID, 2);
      },
      (err) => {
        assert.strictEqual(err.code, 'WORKFLOW_ASSIGNMENT_BUSY');
        return true;
      },
    );

    // Assignment trên đĩa không bị thay đổi
    const unchanged = projectManager.getProjectById(projectA.id);
    assert.strictEqual(unchanged.workflowDefinition.definitionVersion, 1);
  });

  test('7. Đổi assignment sau khi execution kết thúc hoạt động đúng', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    const state = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });

    // Kết thúc / hủy execution
    await workflowManager.cancelWorkflow(state.instanceId);

    // Publish v2
    store.createWorkflowDefinition({
      definitionId: WORKFLOW_X_ID,
      version: 2,
      bpmnSource: MINIMAL_BPMN_XML,
    });

    // Đổi assignment sau khi active instance kết thúc
    const res = projectManager.setWorkflowAssignment(projectA.id, WORKFLOW_X_ID, 2);
    assert.strictEqual(res.definitionVersion, 2);

    // Đọc lại từ file
    const reloaded = projectManager.getProjectById(projectA.id);
    assert.strictEqual(reloaded.workflowDefinition.definitionVersion, 2);

    // Start tiếp theo sẽ chạy v2
    const nextState = await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });
    const nextInstance = store.getWorkflowInstance(nextState.instanceId);
    assert.strictEqual(nextInstance.definitionVersion, 2);
  });

  test('8. Project ID không hợp lệ được xử lý an toàn', async () => {
    // projectId rỗng
    assert.throws(
      () => {
        projectManager.setWorkflowAssignment('', WORKFLOW_X_ID, 1);
      },
      { message: /Project ID is required/ },
    );

    // projectId không tồn tại
    assert.throws(
      () => {
        projectManager.setWorkflowAssignment('non-existent-id', WORKFLOW_X_ID, 1);
      },
      { message: /Project not found/ },
    );

    // startAssignedWorkflow với projectId không tồn tại
    await assert.rejects(
      async () => {
        await workflowManager.startAssignedWorkflow({
          projectId: 'non-existent-id',
        });
      },
      { message: /Project not found/ },
    );
  });

  test('9. UI Active Project không ảnh hưởng MCP execution context', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha_UI',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    const projectB = projectManager.createProject({
      name: 'Project_Beta_Agent',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_Y_ID,
        definitionVersion: 2,
      },
    });

    // Mở Project A trên UI
    projectManager.openProject(projectA.projectFile);
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

    // MCP gọi dps_workflow_start cho Project B (không truyền definitionId -> lấy assigned của B)
    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      projectId: projectB.id,
    });
    assert.strictEqual(startRes.isError, undefined);
    const startData = JSON.parse(startRes.content[0].text);

    // UI Active Project vẫn là Project A
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

    // Execution của Project B chạy đúng Workflow Y v2
    const instanceB = store.getWorkflowInstance(startData.instanceId);
    assert.strictEqual(instanceB.projectContext.projectId, projectB.id);
    assert.strictEqual(instanceB.definitionId, WORKFLOW_Y_ID);
    assert.strictEqual(instanceB.definitionVersion, 2);
  });

  test('10. Existing Pilot Workflow vẫn hoạt động trong giai đoạn compatibility', async () => {
    const projectPilot = projectManager.createProject({
      name: 'Project_Pilot',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: PILOT_ID,
        definitionVersion: 1,
      },
    });

    const pilotConfig = {
      scenario: {
        id: 'scenario-test',
        title: 'Kịch bản Thử Nghiệm',
        prompt: 'Tạo podcast về AI',
      },
      values: { topic: 'AI Architecture' },
    };

    const state = await workflowManager.startAssignedWorkflow({
      projectId: projectPilot.id,
      pilotConfiguration: pilotConfig,
    });

    assert.ok(state.instanceId);
    const instance = store.getWorkflowInstance(state.instanceId);
    assert.strictEqual(instance.definitionId, PILOT_ID);
    assert.strictEqual(instance.definitionVersion, 1);
  });

  test('11. SQLite unique active-instance constraint tiếp tục hoạt động', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    // Start instance 1
    await workflowManager.startAssignedWorkflow({
      projectId: projectA.id,
    });

    // Start instance 2 cho cùng Project A -> Bị chặn
    await assert.rejects(
      async () => {
        await workflowManager.startAssignedWorkflow({
          projectId: projectA.id,
        });
      },
      (err) => {
        assert.strictEqual(err.code, 'PROJECT_ALREADY_HAS_ACTIVE_WORKFLOW');
        return true;
      },
    );
  });

  test('12. Không tạo một runtime engine hoặc execution lifecycle thứ hai (chặn override trái phép)', async () => {
    const projectA = projectManager.createProject({
      name: 'Project_Alpha',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: WORKFLOW_X_ID,
        definitionVersion: 1,
      },
    });

    // Thử start Workflow Y trên Project A mà không có allowOverride -> Bị từ chối
    await assert.rejects(
      async () => {
        await workflowManager.startWorkflow({
          projectContext: projectManager.resolveProjectContext(projectA.id),
          definitionId: WORKFLOW_Y_ID,
          definitionVersion: 2,
        });
      },
      (err) => {
        assert.strictEqual(err.code, 'WORKFLOW_ASSIGNMENT_MISMATCH');
        return true;
      },
    );

    // Khi có allowDefinitionOverride = true thì được phép chạy override có kiểm soát
    const state = await workflowManager.startWorkflow({
      projectContext: projectManager.resolveProjectContext(projectA.id),
      definitionId: WORKFLOW_Y_ID,
      definitionVersion: 2,
      metadata: {
        allowDefinitionOverride: true,
      },
    });
    assert.ok(state.instanceId);
    const instance = store.getWorkflowInstance(state.instanceId);
    assert.strictEqual(instance.definitionId, WORKFLOW_Y_ID);
    assert.strictEqual(instance.definitionVersion, 2);
  });
});
