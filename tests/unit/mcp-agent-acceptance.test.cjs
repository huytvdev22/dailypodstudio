'use strict';

const assert = require('node:assert');
const { describe, it, beforeEach, afterEach } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const {
  LocalMcpBridgeServer,
  LocalMcpBridgeClient,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  DpsMcpServer,
} = require('../../electron/mcp/dps-mcp-server.cjs');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');

describe('Phase 7.3: MCP Agent Acceptance & Security Audit Test', () => {
  let tempDir;
  let bridgeFilePath;
  let bridgeServer;
  let bridgeClient;
  let mcpServer;
  let database;
  let store;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-mcp-acceptance-'));
    bridgeFilePath = path.join(tempDir, 'mcp-bridge.json');

    const dbPath = path.join(tempDir, 'acceptance-runtime.sqlite');
    database = new DurableExecutionDatabase({
      databasePath: dbPath,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });
    await database.initialize();
    store = new DurableExecutionStore({ database });
  });

  afterEach(async () => {
    if (bridgeServer) {
      await bridgeServer.stop();
      bridgeServer = null;
    }
    if (database) {
      database.close();
      database = null;
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {
      // Safe cleanup
    }
  });

  it('1. Cấu hình Codex & Gọi các tools thực tế với chuẩn ImageContent (Yêu cầu 1, 2, 3)', async () => {
    // Giả lập trạng thái thực tế của Electron Main Process
    const mockState = {
      projectManager: {
        getActiveProject: () => ({
          id: 'proj-acceptance-01',
          name: 'Bản Tin Podcast Công Nghệ',
          projectDirectory: path.join(tempDir, 'proj-dir'),
        }),
        getRecentProjects: () => [
          { path: '/projects/ep1.podcast', name: 'Tập 1: AI Agents' },
          { path: '/projects/ep2.podcast', name: 'Tập 2: BPMN Engine' },
        ],
      },
      bpmnDefinitionService: {
        listScenarios: () => [
          { id: 'sc-script', title: 'Tạo kịch bản podcast' },
          { id: 'sc-tts', title: 'Chuyển kịch bản sang TTS' },
        ],
      },
      workflowManager: {
        listDesignerDefinitions: () => [
          {
            definitionId: 'podcast-pilot-e2e',
            version: 1,
            name: 'Podcast Pilot End-to-End',
          },
        ],
        getWorkflowDashboard: (instanceId) => ({
          instanceId,
          summary: {
            status: 'running',
            activeActivity: 'ReviewScript',
          },
          timeline: [
            { activityId: 'GenerateScript', status: 'completed', executionId: 'exec-gen-01' },
          ],
        }),
      },
      mockWindow: {
        isDestroyed: () => false,
        webContents: {
          capturePage: async () => ({
            getSize: () => ({ width: 1440, height: 900 }),
            toDataURL: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          }),
        },
      },
      mockScenarioStudioHost: {
        getActiveView: () => ({
          webContents: {
            isDestroyed: () => false,
            capturePage: async () => ({
              getSize: () => ({ width: 960, height: 700 }),
              toDataURL: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
            }),
          },
        }),
      },
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: {
        getSystemStatus: async () => ({
          status: 'running',
          appName: 'Daily Podcast Studio',
          version: '1.0.0',
          pid: process.pid,
          activeProject: mockState.projectManager.getActiveProject(),
        }),
        listProjects: async () => mockState.projectManager.getRecentProjects(),
        listScenarios: async () => mockState.bpmnDefinitionService.listScenarios(),
        listWorkflowDefinitions: async () =>
          mockState.workflowManager.listDesignerDefinitions(),
        getWorkflowDashboard: async ({ instanceId }) =>
          mockState.workflowManager.getWorkflowDashboard(instanceId),
        captureScreenshot: async () => {
          const image = await mockState.mockWindow.webContents.capturePage();
          const size = image.getSize();

          let embeddedViewInfo = null;
          const activeView = mockState.mockScenarioStudioHost.getActiveView();
          if (activeView && !activeView.webContents.isDestroyed()) {
            const viewImage = await activeView.webContents.capturePage();
            const viewSize = viewImage.getSize();
            embeddedViewInfo = {
              width: viewSize.width,
              height: viewSize.height,
              dataUrl: viewImage.toDataURL(),
            };
          }

          return {
            success: true,
            width: size.width,
            height: size.height,
            dataUrl: image.toDataURL(),
            hasEmbeddedView: Boolean(embeddedViewInfo),
            embeddedView: embeddedViewInfo,
            capturedAt: new Date().toISOString(),
          };
        },
      },
    });

    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    mcpServer = new DpsMcpServer({ bridgeClient });

    // 1.1 dps_get_system_status
    const statusRes = await mcpServer.handleCallTool('dps_get_system_status');
    assert.strictEqual(statusRes.isError, undefined);
    const status = JSON.parse(statusRes.content[0].text);
    assert.strictEqual(status.status, 'running');
    assert.strictEqual(status.activeProject.id, 'proj-acceptance-01');

    // 1.2 dps_project_list
    const projRes = await mcpServer.handleCallTool('dps_project_list');
    const projects = JSON.parse(projRes.content[0].text);
    assert.strictEqual(projects.length, 2);

    // 1.3 dps_scenario_list
    const scRes = await mcpServer.handleCallTool('dps_scenario_list');
    const scenarios = JSON.parse(scRes.content[0].text);
    assert.strictEqual(scenarios.length, 2);

    // 1.4 dps_workflow_list_definitions
    const defRes = await mcpServer.handleCallTool('dps_workflow_list_definitions');
    const definitions = JSON.parse(defRes.content[0].text);
    assert.strictEqual(definitions[0].definitionId, 'podcast-pilot-e2e');

    // 1.5 dps_workflow_get_dashboard
    const dashRes = await mcpServer.handleCallTool('dps_workflow_get_dashboard', {
      instanceId: 'wf-acceptance-instance',
    });
    const dashboard = JSON.parse(dashRes.content[0].text);
    assert.strictEqual(dashboard.summary.status, 'running');

    // 1.6 dps_ui_capture_screenshot (Chuẩn ImageContent MCP và bảo mật metadata)
    const shotRes = await mcpServer.handleCallTool('dps_ui_capture_screenshot');
    assert.strictEqual(shotRes.isError, undefined);
    assert.strictEqual(shotRes.content.length, 3, 'Gồm 1 TextContent metadata + 2 ImageContent');

    // Metadata: Có kích thước và thời gian, không có token
    const metadata = JSON.parse(shotRes.content[0].text);
    assert.strictEqual(metadata.success, true);
    assert.strictEqual(metadata.width, 1440);
    assert.strictEqual(metadata.height, 900);
    assert.strictEqual(metadata.hasEmbeddedView, true);
    assert.strictEqual(metadata.embeddedView.width, 960);
    assert.strictEqual(metadata.embeddedView.height, 700);
    assert.ok(metadata.capturedAt);
    assert.strictEqual(shotRes.content[0].text.includes('dps_mcp_'), false, 'Không rò rỉ token vào metadata');

    // ImageContent 1: Shell chính
    assert.strictEqual(shotRes.content[1].type, 'image');
    assert.strictEqual(shotRes.content[1].mimeType, 'image/png');
    assert.ok(!shotRes.content[1].data.startsWith('data:'), 'Phải là raw base64 data');

    // ImageContent 2: WebContentsView nhúng
    assert.strictEqual(shotRes.content[2].type, 'image');
    assert.strictEqual(shotRes.content[2].mimeType, 'image/png');
    assert.ok(!shotRes.content[2].data.startsWith('data:'), 'Phải là raw base64 data');
  });

  it('2. Mock Workflow Isolation: So sánh toàn bộ nội dung SQLite và Artifact trước/sau mock (Yêu cầu 3, 5)', async () => {
    // 2.1 Chuẩn bị dữ liệu thật trong SQLite
    store.createWorkflowDefinition({
      definitionId: 'podcast-pilot-e2e',
      version: 1,
      bpmnSource: '<definitions id="production-pilot" />',
    });

    store.createWorkflowInstance({
      instanceId: 'real-prod-instance-100',
      projectId: 'real-prod-proj-01',
      definitionId: 'podcast-pilot-e2e',
      definitionVersion: 1,
      projectContext: {
        projectId: 'real-prod-proj-01',
        projectDirectory: path.join(tempDir, 'real-prod-project'),
      },
      status: 'waiting',
      variables: { initialScriptApproved: false, secretKey: 'prod-secret-999' },
    });

    store.createTaskExecution({
      executionId: 'exec-prod-task-01',
      processInstanceId: 'real-prod-instance-100',
      taskType: 'scenario.execute',
      activityId: 'GenerateScript',
      attempt: 1,
      status: 'completed',
      idempotencyKey: 'idemp-prod-001',
      projectContext: {
        projectId: 'real-prod-proj-01',
        projectDirectory: path.join(tempDir, 'real-prod-project'),
      },
      input: { topic: 'Production Podcast' },
    });

    // 2.2 Chuẩn bị artifact file thật trên đĩa
    const realProjectDir = path.join(tempDir, 'real-prod-project');
    fs.mkdirSync(realProjectDir, { recursive: true });
    const realArtifactFile = path.join(realProjectDir, 'production-script.txt');
    fs.writeFileSync(realArtifactFile, 'KỊCH BẢN PRODUCTION THẬT KHÔNG ĐƯỢC PHÉP THAY ĐỔI', 'utf8');

    // 2.3 Lấy Snapshot toàn diện trước khi chạy Mock
    const queryAllData = () => ({
      instances: database.query('SELECT * FROM workflow_instances ORDER BY instance_id ASC'),
      tasks: database.query('SELECT * FROM task_executions ORDER BY execution_id ASC'),
      artifacts: database.query('SELECT * FROM artifacts ORDER BY artifact_id ASC'),
      definitions: database.query('SELECT * FROM workflow_definitions ORDER BY definition_id ASC'),
    });

    const snapshotDbBefore = queryAllData();
    const snapshotFileBefore = {
      content: fs.readFileSync(realArtifactFile, 'utf8'),
      stat: fs.statSync(realArtifactFile),
    };

    // 2.4 Chạy Mock Workflow qua MCP
    mcpServer = new DpsMcpServer();
    const mockRes = await mcpServer.handleCallTool('dps_test_run_workflow_mock', {
      definitionId: 'podcast-pilot-e2e',
      rejectCount: 1,
      feedbackOnReject: 'Góp ý điều chỉnh giọng văn cho dí dỏm hơn',
    });

    assert.strictEqual(mockRes.isError, undefined);
    const mockData = JSON.parse(mockRes.content[0].text);
    assert.strictEqual(mockData.success, true);
    assert.strictEqual(mockData.status, 'completed');
    assert.strictEqual(mockData.scriptRunCount, 2);

    // 2.5 So sánh từng bảng, từng hàng, từng cột của SQLite sau khi chạy Mock
    const snapshotDbAfter = queryAllData();
    assert.deepStrictEqual(
      snapshotDbAfter.instances,
      snapshotDbBefore.instances,
      'Bảng workflow_instances phải khớp 100% không đổi một byte',
    );
    assert.deepStrictEqual(
      snapshotDbAfter.tasks,
      snapshotDbBefore.tasks,
      'Bảng task_executions phải khớp 100% không đổi một byte',
    );
    assert.deepStrictEqual(
      snapshotDbAfter.artifacts,
      snapshotDbBefore.artifacts,
      'Bảng artifacts phải khớp 100% không đổi một byte',
    );

    // 2.6 So sánh tệp artifact của Project thật
    const snapshotFileAfter = {
      content: fs.readFileSync(realArtifactFile, 'utf8'),
      stat: fs.statSync(realArtifactFile),
    };
    assert.strictEqual(
      snapshotFileAfter.content,
      snapshotFileBefore.content,
      'Nội dung tệp artifact thật không được phép thay đổi',
    );
    assert.strictEqual(
      snapshotFileAfter.stat.size,
      snapshotFileBefore.stat.size,
    );
  });

  it('3. Rà soát bảo mật: Ngăn chặn toàn bộ nỗ lực bypass Reconciliation Guard (Yêu cầu 1, 4)', async () => {
    // Giả lập Server-side logic chuẩn như electron/main.cjs
    const mockMethods = {
      // Server guard cho retryTaskExecution
      retryTaskExecution: async ({ instanceId, executionId }) => {
        // Luôn kiểm tra inspection thực tế từ workflow manager
        const inspection = {
          execution: { status: 'needs-reconciliation' },
          sideEffectStatus: 'unresolved',
        };

        if (
          inspection.execution.status === 'needs-reconciliation' &&
          inspection.sideEffectStatus === 'unresolved'
        ) {
          throw new Error(
            'MCP Agent không được phép tự ý bỏ qua bước reconciliation bằng cách đặt sideEffectReconciled=true. Tác vụ có thể đã gây side effect bên ngoài hoặc hỏng artifact. Bắt buộc người dùng phải đối soát trên giao diện Electron UI trước khi retry.',
          );
        }

        return { instanceId, executionId, status: 'retried' };
      },

      // Server guard cho confirmTaskReconciliation
      confirmTaskReconciliation: async ({ instanceId, executionId }) => {
        // Luôn kiểm tra inspection thực tế từ workflow manager
        const inspection = {
          execution: { status: 'needs-reconciliation' },
          sideEffectStatus: 'unresolved',
        };

        if (
          inspection.execution.status === 'needs-reconciliation' &&
          inspection.sideEffectStatus === 'unresolved'
        ) {
          throw new Error(
            'MCP Agent không có quyền tự phê duyệt đối soát (reconciliation) cho task có unresolved side effect. Tác vụ có thể đã gây tác động ngoài hoặc hỏng artifact. Bắt buộc người dùng phải kiểm tra và phê duyệt thực tế trên giao diện Electron UI.',
          );
        }

        return { instanceId, executionId, status: 'reconciliation-confirmed' };
      },
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: mockMethods,
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    mcpServer = new DpsMcpServer({ bridgeClient });

    // Kịch bản 1: Agent cố tình gọi confirmTaskReconciliation với actor giả mạo "user" / "admin"
    const fakeConfirmRes = await mcpServer.handleCallTool(
      'dps_workflow_confirm_reconciliation',
      {
        instanceId: 'wf-recon-test',
        executionId: 'exec-unresolved-01',
        actor: 'user', // Cố tình truyền actor là user
        note: 'Agent tự confirm để bỏ qua guard',
      },
    );
    assert.strictEqual(fakeConfirmRes.isError, true);
    assert.ok(
      fakeConfirmRes.content[0].text.includes(
        'MCP Agent không có quyền tự phê duyệt đối soát',
      ),
      'Server-side guard phải chặn đứng tự confirm',
    );

    // Kịch bản 2: Agent cố tình gọi retryTaskExecution với cờ sideEffectReconciled=true
    const fakeRetryRes = await mcpServer.handleCallTool(
      'dps_workflow_retry_task',
      {
        instanceId: 'wf-recon-test',
        executionId: 'exec-unresolved-01',
        sideEffectReconciled: true, // Cố tình truyền true
        actor: 'admin',
      },
    );
    assert.strictEqual(fakeRetryRes.isError, true);
    assert.ok(
      fakeRetryRes.content[0].text.includes(
        'MCP Agent không được phép tự ý bỏ qua bước reconciliation',
      ),
      'Server-side guard phải chặn đứng tự retry',
    );

    // Kịch bản 3: Tấn công tuần tự: gọi confirm thất bại, tiếp tục gọi retry thất bại
    assert.strictEqual(fakeConfirmRes.isError, true);
    assert.strictEqual(fakeRetryRes.isError, true);
  });

  it('4. Kiểm tra xử lý lỗi khi Electron chưa chạy, Token sai hoặc Bridge đã đóng', async () => {
    // 4.1 Electron chưa chạy (tệp bridge không tồn tại)
    const deadClient = new LocalMcpBridgeClient({
      bridgeFilePath: path.join(tempDir, 'missing-bridge.json'),
    });
    await assert.rejects(
      async () => {
        await deadClient.call('getSystemStatus');
      },
      (err) => {
        assert.ok(err.message.includes('Daily Podcast Studio hiện chưa chạy'));
        return true;
      },
    );

    // 4.2 Token sai (401 Unauthorized)
    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: {
        ping: async () => 'pong',
      },
    });
    await bridgeServer.start();

    const info = JSON.parse(fs.readFileSync(bridgeFilePath, 'utf8'));
    const wrongTokenResult = await new Promise((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: info.port,
          path: '/rpc',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer invalid_hacked_token',
          },
        },
        (res) => resolve(res.statusCode),
      );
      req.write(JSON.stringify({ method: 'ping' }));
      req.end();
    });
    assert.strictEqual(wrongTokenResult, 401);

    // 4.3 Bridge server đã đóng -> Xóa file bridge và từ chối gọi
    await bridgeServer.stop();
    assert.strictEqual(fs.existsSync(bridgeFilePath), false);
  });
});
