'use strict';

const assert = require('node:assert');
const { describe, it, beforeEach, afterEach } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ProjectManager } = require('../../electron/project-manager.cjs');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const {
  WorkflowEnginePort,
  WORKFLOW_ENGINE_STATUSES,
  WORKFLOW_ENGINE_EVENTS,
} = require('../../electron/workflow-engine-port.cjs');
const {
  WorkflowManager,
  WORKFLOW_STATUSES,
} = require('../../electron/workflow-manager.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');
const {
  LocalMcpBridgeServer,
  LocalMcpBridgeClient,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  DpsMcpServer,
  TOOL_DEFINITIONS,
} = require('../../electron/mcp/dps-mcp-server.cjs');

const PILOT_DEFINITION_ID = 'daily-podcast-pilot';
const PILOT_DEFINITION_VERSION = 1;
const PILOT_BPMN_PATH = path.resolve(
  __dirname,
  '../../electron/workflows/daily-podcast-pilot.bpmn',
);
const PILOT_BPMN_XML = fs.readFileSync(PILOT_BPMN_PATH, 'utf8');

class FakeEnginePort extends WorkflowEnginePort {
  constructor() {
    super();
    this.listeners = new Set();
    this.states = new Map();
    this.startRequests = [];
    this.stopRequests = [];
    this.recoverRequests = [];
  }

  async validateDefinition(definition) {
    return {
      valid: true,
      definitionId: definition.definitionId,
      version: definition.version,
      executableProcessIds: ['DailyPodcastProcess'],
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
          executionId: 'ReviewScript_fake',
          type: 'bpmn:UserTask',
          name: 'Review Script',
          state: 'wait',
          metadata: {},
        },
      ],
      waitingActivities: [
        {
          activityId: 'ReviewScript',
          executionId: 'ReviewScript_fake',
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
    const state = {
      instanceId: request.instanceId,
      status: WORKFLOW_ENGINE_STATUSES.WAITING,
      activeActivities: [
        {
          activityId: 'ReviewScript',
          executionId: 'ReviewScript_fake',
          type: 'bpmn:UserTask',
          name: 'Review Script',
          state: 'wait',
          metadata: {},
        },
      ],
      waitingActivities: [
        {
          activityId: 'ReviewScript',
          executionId: 'ReviewScript_fake',
          type: 'bpmn:UserTask',
          name: 'Review Script',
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

describe('Phase 2: Project Context & Execution Isolation', () => {
  let tempDir;
  let userDataDir;
  let projectsRootDir;
  let projectManager;
  let store;
  let database;
  let guard;
  let fakeEngine;
  let workflowManager;
  let bridgeFilePath;
  let bridgeServer;
  let bridgeClient;
  let mcpServer;

  let projectA;
  let projectB;
  let projectC;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'dps-project-isolation-test-'),
    );
    userDataDir = path.join(tempDir, 'user-data');
    projectsRootDir = path.join(tempDir, 'projects');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(projectsRootDir, { recursive: true });

    projectManager = new ProjectManager(userDataDir);

    projectA = projectManager.createProject({
      name: 'Project_Alpha_UI',
      parentDirectory: projectsRootDir,
    });
    projectB = projectManager.createProject({
      name: 'Project_Beta_Agent',
      parentDirectory: projectsRootDir,
    });
    projectC = projectManager.createProject({
      name: 'Project_Gamma_Other',
      parentDirectory: projectsRootDir,
    });

    // Mặc định ban đầu: UI đang mở Project A
    projectManager.openProject(projectA.projectFile);

    const dbPath = path.join(tempDir, 'workflow-store.sqlite');
    database = new DurableExecutionDatabase({
      databasePath: dbPath,
      logger: { info() {}, warn() {}, error() {} },
    });
    await database.initialize();

    store = new DurableExecutionStore({ database });
    store.createWorkflowDefinition({
      definitionId: PILOT_DEFINITION_ID,
      version: PILOT_DEFINITION_VERSION,
      name: 'Daily Podcast Pilot',
      bpmnSource: PILOT_BPMN_XML,
      publishedAt: new Date().toISOString(),
      metadata: {
        taskBindings: {
          ReviewScript: {
            taskType: 'manual.review',
          },
        },
      },
    });

    guard = new AutomationExecutionGuard();
    fakeEngine = new FakeEnginePort();

    workflowManager = new WorkflowManager({
      enginePort: fakeEngine,
      store,
      automationExecutionGuard: guard,
      logger: { info() {}, warn() {}, error() {} },
    });

    // Thiết lập Local MCP Bridge với các RPC tương ứng như main.cjs
    bridgeFilePath = path.join(tempDir, 'mcp-bridge.json');
    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: {
        getActiveProject: async ({ projectId } = {}) => {
          if (projectId) {
            return projectManager.getProjectById(projectId);
          }
          return projectManager.getActiveProject() || { active: false };
        },
        getProject: async ({ projectId } = {}) => {
          if (!projectId) {
            throw new Error('Project ID là bắt buộc.');
          }
          return projectManager.getProjectById(projectId);
        },
        listProjects: async () => {
          return projectManager.getRecentProjects();
        },
        startWorkflow: async ({
          projectId = null,
          definitionId,
          definitionVersion = 1,
          variables = {},
        }) => {
          let projectContext = null;
          if (projectId) {
            const resolved = projectManager.resolveProjectContext(projectId);
            projectContext = {
              projectId: resolved.projectId,
              projectDirectory: resolved.projectDirectory,
            };
          } else {
            const activeProject = projectManager.getActiveProject();
            if (!activeProject?.id || !activeProject?.projectDirectory) {
              throw new Error(
                'Chưa có dự án nào được mở. Vui lòng cung cấp projectId hoặc mở hoặc tạo dự án trước khi khởi chạy workflow.',
              );
            }
            projectContext = {
              projectId: activeProject.id,
              projectDirectory: activeProject.projectDirectory,
            };
          }

          return workflowManager.startWorkflow({
            projectContext,
            definitionId,
            definitionVersion,
            variables,
          });
        },
        cancelWorkflow: async ({ instanceId }) => {
          if (!instanceId) throw new Error('Thiếu instanceId.');
          return workflowManager.cancelWorkflow(instanceId);
        },
        openProject: async ({ projectFile }) => {
          if (!projectFile) throw new Error('Thiếu projectFile.');
          return projectManager.openProject(projectFile);
        },
      },
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    mcpServer = new DpsMcpServer({ bridgeClient });
  });

  afterEach(async () => {
    if (bridgeServer) {
      await bridgeServer.stop();
      bridgeServer = null;
    }
    if (database) {
      database.close();
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {
      // Safe cleanup
    }
  });

  it('1. UI đang mở Project A, Agent đọc Project B qua dps_project_get mà không đổi UI Active Project', async () => {
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

    // 1.1 dps_project_get_active() không tham số: trả đúng UI Active Project A
    const activeRes = await mcpServer.handleCallTool('dps_project_get_active', {});
    assert.strictEqual(activeRes.isError, undefined);
    const activeData = JSON.parse(activeRes.content[0].text);
    assert.strictEqual(activeData.id, projectA.id);
    assert.strictEqual(activeData.name, 'Project_Alpha_UI');

    // 1.2 dps_project_get(B): trả đúng metadata Project B
    const getRes = await mcpServer.handleCallTool('dps_project_get', {
      projectId: projectB.id,
    });
    assert.strictEqual(getRes.isError, undefined);
    const projectBData = JSON.parse(getRes.content[0].text);
    assert.strictEqual(projectBData.id, projectB.id);
    assert.strictEqual(projectBData.name, 'Project_Beta_Agent');
    assert.strictEqual(projectBData.projectDirectory, projectB.projectDirectory);

    // 1.3 Sau khi gọi dps_project_get(B), UI vẫn active Project A!
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);
    assert.strictEqual(
      projectManager.getActiveProject().name,
      'Project_Alpha_UI',
    );

    // 1.4 dps_project_get với ID không tồn tại -> trả lỗi có kiểm soát
    const notFoundRes = await mcpServer.handleCallTool('dps_project_get', {
      projectId: 'non-existent-uuid',
    });
    assert.strictEqual(notFoundRes.isError, true);
    assert.ok(
      notFoundRes.content[0].text.includes('Project not found') ||
        notFoundRes.content[0].text.includes('non-existent-uuid'),
    );

    // 1.5 Tool cũ dps_project_get_active({ projectId }) vẫn tương thích ngược trong thời gian migration
    const legacyCompatRes = await mcpServer.handleCallTool('dps_project_get_active', {
      projectId: projectB.id,
    });
    assert.strictEqual(legacyCompatRes.isError, undefined);
    const legacyData = JSON.parse(legacyCompatRes.content[0].text);
    assert.strictEqual(legacyData.id, projectB.id);

    // 1.6 UI vẫn giữ nguyên là Project A
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);
  });

  it('2. UI đang mở Project A, Agent start Workflow Project B thành công', async () => {
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      projectId: projectB.id,
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
      variables: { topic: 'Podcast Isolation Test' },
    });
    assert.strictEqual(startRes.isError, undefined);

    const startData = JSON.parse(startRes.content[0].text);
    assert.ok(startData.instanceId, 'Cần trả về instanceId');
    assert.strictEqual(startData.status, WORKFLOW_STATUSES.WAITING);

    // Kiểm tra instance trong store được gán đúng Project B
    const instance = store.getWorkflowInstance(startData.instanceId);
    assert.strictEqual(instance.projectContext.projectId, projectB.id);
    assert.strictEqual(
      instance.projectContext.projectDirectory,
      projectB.projectDirectory,
    );
  });

  it('3. Sau khi Agent start B, UI vẫn đang hiển thị Project A', async () => {
    await mcpServer.handleCallTool('dps_workflow_start', {
      projectId: projectB.id,
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
    });

    // UI active project hoàn toàn không bị ảnh hưởng
    const currentActive = projectManager.getActiveProject();
    assert.strictEqual(currentActive.id, projectA.id);
    assert.strictEqual(currentActive.name, 'Project_Alpha_UI');
  });

  it('4. Khi execution B đang chạy, đổi UI sang Project C không làm đổi context của B', async () => {
    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      projectId: projectB.id,
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
    });
    const startData = JSON.parse(startRes.content[0].text);

    // Người dùng trên UI chuyển sang Project C
    projectManager.openProject(projectC.projectFile);
    assert.strictEqual(projectManager.getActiveProject().id, projectC.id);

    // Trạng thái và execution context của B vẫn nguyên vẹn
    const stateB = workflowManager.getWorkflowState(startData.instanceId);
    assert.strictEqual(stateB.projectContext.projectId, projectB.id);
    assert.strictEqual(
      stateB.projectContext.projectDirectory,
      projectB.projectDirectory,
    );
  });

  it('5. Automation Guard ngăn các execution xung đột giữa A và B', async () => {
    // Giả lập Project A đang giữ automation lease (ví dụ browser automation)
    guard.acquire({
      projectId: projectA.id,
      projectDirectory: projectA.projectDirectory,
      kind: 'scenario',
    });

    // Agent cố gắng start workflow cho Project B -> phải bị chặn!
    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      projectId: projectB.id,
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
    });

    assert.strictEqual(startRes.isError, true);
    assert.ok(
      startRes.content[0].text.includes(
        'đang sở hữu quyền automation',
      ) ||
        startRes.content[0].text.includes(
          'AUTOMATION_OWNED_BY_ANOTHER_PROJECT',
        ),
      `Thông báo lỗi cần chỉ rõ xung đột automation: ${startRes.content[0].text}`,
    );
  });

  it('6. Cancel đúng execution, không ảnh hưởng workflow của project khác', async () => {
    // Start workflow cho Project A
    const startA = await workflowManager.startWorkflow({
      projectContext: {
        projectId: projectA.id,
        projectDirectory: projectA.projectDirectory,
      },
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
    });

    // Start workflow cho Project B
    const startB = await workflowManager.startWorkflow({
      projectContext: {
        projectId: projectB.id,
        projectDirectory: projectB.projectDirectory,
      },
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
    });

    assert.strictEqual(startA.status, WORKFLOW_STATUSES.WAITING);
    assert.strictEqual(startB.status, WORKFLOW_STATUSES.WAITING);

    // Agent hủy workflow của Project B
    const cancelRes = await mcpServer.handleCallTool('dps_workflow_cancel', {
      instanceId: startB.instanceId,
    });
    assert.strictEqual(cancelRes.isError, undefined);

    // Kiểm tra instance B đã bị hủy, còn instance A vẫn còn nguyên
    const stateB = workflowManager.getWorkflowState(startB.instanceId);
    const stateA = workflowManager.getWorkflowState(startA.instanceId);

    assert.strictEqual(stateB.status, WORKFLOW_STATUSES.CANCELLED);
    assert.strictEqual(stateA.status, WORKFLOW_STATUSES.WAITING);
  });

  it('7. ProjectId không tồn tại trả lỗi có kiểm soát', async () => {
    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      projectId: 'non-existent-uuid-12345',
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
    });

    assert.strictEqual(startRes.isError, true);
    assert.ok(
      startRes.content[0].text.includes('Project not found with ID') ||
        startRes.content[0].text.includes('non-existent-uuid-12345'),
      `Lỗi phải báo rõ ràng: ${startRes.content[0].text}`,
    );

    // Active project trên UI không bị ảnh hưởng
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);
  });

  it('8. Workflow B sau khi recovery vẫn sử dụng đúng Project Context', async () => {
    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      projectId: projectB.id,
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
    });
    const startData = JSON.parse(startRes.content[0].text);

    // Tạo workflow manager mới mô phỏng ứng dụng khởi động lại
    const freshFakeEngine = new FakeEnginePort();
    const restartedWorkflowManager = new WorkflowManager({
      enginePort: freshFakeEngine,
      store,
      automationExecutionGuard: new AutomationExecutionGuard(),
      logger: { info() {}, warn() {}, error() {} },
    });

    await restartedWorkflowManager.recoverWorkflows();

    // Kiểm tra sau recovery
    const recoveredState = restartedWorkflowManager.getWorkflowState(
      startData.instanceId,
    );
    assert.strictEqual(
      recoveredState.projectContext.projectId,
      projectB.id,
    );
    assert.strictEqual(
      recoveredState.projectContext.projectDirectory,
      projectB.projectDirectory,
    );
    assert.strictEqual(
      freshFakeEngine.recoverRequests[0].projectContext.projectId,
      projectB.id,
    );
  });

  it('9. MCP workflow start không truyền projectId vẫn tương thích với hành vi cũ', async () => {
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

    // Không truyền projectId -> fallback về active project (Project A)
    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      definitionId: PILOT_DEFINITION_ID,
      definitionVersion: PILOT_DEFINITION_VERSION,
      variables: { topic: 'Fallback Test' },
    });
    assert.strictEqual(startRes.isError, undefined);

    const startData = JSON.parse(startRes.content[0].text);
    const instance = store.getWorkflowInstance(startData.instanceId);
    assert.strictEqual(instance.projectContext.projectId, projectA.id);
    assert.strictEqual(
      instance.projectContext.projectDirectory,
      projectA.projectDirectory,
    );
  });

  it('10. dps_project_open giữ nguyên contract mở và kích hoạt dự án trên UI', async () => {
    assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

    const openRes = await mcpServer.handleCallTool('dps_project_open', {
      projectFile: projectB.projectFile,
    });
    assert.strictEqual(openRes.isError, undefined);

    // Gọi dps_project_open chủ đích chuyển active project
    assert.strictEqual(projectManager.getActiveProject().id, projectB.id);
    assert.strictEqual(
      projectManager.getActiveProject().name,
      'Project_Beta_Agent',
    );
  });
});
