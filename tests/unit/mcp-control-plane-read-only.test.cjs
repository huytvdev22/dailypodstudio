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
  isProcessAlive,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  DpsMcpServer,
  TOOL_DEFINITIONS,
} = require('../../electron/mcp/dps-mcp-server.cjs');

describe('Phase 7.1: Local MCP Control Plane (Read-only & Testing)', () => {
  let tempDir;
  let bridgeFilePath;
  let bridgeServer;
  let bridgeClient;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-mcp-test-'));
    bridgeFilePath = path.join(tempDir, 'mcp-bridge.json');
  });

  afterEach(async () => {
    if (bridgeServer) {
      await bridgeServer.stop();
      bridgeServer = null;
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {
      // Safe cleanup
    }
  });

  it('1. Bridge Server & Client: Khởi động, xác thực Bearer token và bảo vệ localhost', async () => {
    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: {
        ping: async ({ message }) => `pong:${message}`,
      },
    });

    await bridgeServer.start();
    assert.strictEqual(fs.existsSync(bridgeFilePath), true);

    const bridgeFileStat = fs.statSync(bridgeFilePath);
    // Kiểm tra file permissions: mode 0o600
    const mode = bridgeFileStat.mode & 0o777;
    assert.strictEqual(
      mode,
      0o600,
      'File mcp-bridge.json phải có quyền 0o600 (chỉ owner)',
    );

    const bridgeInfo = JSON.parse(
      fs.readFileSync(bridgeFilePath, 'utf8'),
    );
    assert.ok(bridgeInfo.port > 0);
    assert.ok(bridgeInfo.authToken.startsWith('dps_mcp_'));
    assert.strictEqual(bridgeInfo.pid, process.pid);
    assert.strictEqual(isProcessAlive(bridgeInfo.pid), true);

    // 1.1 Thử truy cập không có token hoặc token sai -> 401
    const unauthResult = await new Promise((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: bridgeInfo.port,
          path: '/rpc',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer wrong-token',
          },
        },
        (res) => {
          resolve(res.statusCode);
        },
      );
      req.write(JSON.stringify({ method: 'ping' }));
      req.end();
    });
    assert.strictEqual(unauthResult, 401);

    // 1.2 Kết nối bằng Client hợp lệ
    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    const pong = await bridgeClient.call('ping', { message: 'hello-dps' });
    assert.strictEqual(pong, 'pong:hello-dps');

    // 1.3 Dừng server và kiểm tra file bridge được xóa sạch
    await bridgeServer.stop();
    assert.strictEqual(fs.existsSync(bridgeFilePath), false);
  });

  it('2. Bridge Client báo lỗi rõ ràng khi Electron hoặc Bridge chưa chạy', async () => {
    const nonExistentPath = path.join(tempDir, 'non-existent-bridge.json');
    const client = new LocalMcpBridgeClient({
      bridgeFilePath: nonExistentPath,
    });

    await assert.rejects(
      async () => {
        await client.call('getSystemStatus');
      },
      (error) => {
        assert.ok(
          error.message.includes('Daily Podcast Studio hiện chưa chạy'),
          `Thông báo lỗi cần hướng dẫn người dùng: ${error.message}`,
        );
        return true;
      },
    );
  });

  it('3. MCP Server Tool Discovery: Đăng ký đúng 10 công cụ với JSON Schema hợp lệ', async () => {
    const expectedToolNames = [
      'dps_get_system_status',
      'dps_project_get_active',
      'dps_project_list',
      'dps_scenario_list',
      'dps_workflow_list_definitions',
      'dps_workflow_get_state',
      'dps_workflow_get_dashboard',
      'dps_workflow_get_logs',
      'dps_ui_capture_screenshot',
      'dps_test_run_workflow_mock',
    ];

    assert.ok(
      TOOL_DEFINITIONS.length >= 10,
      'Phải chứa ít nhất 10 công cụ read-only và testing',
    );
    for (const expectedName of expectedToolNames) {
      const tool = TOOL_DEFINITIONS.find((t) => t.name === expectedName);
      assert.ok(tool, `Thiếu tool định nghĩa: ${expectedName}`);
      assert.ok(tool.description.length > 10, 'Thiếu mô tả tiếng Việt');
      assert.strictEqual(tool.inputSchema.type, 'object');
    }
  });

  it('4. MCP Server Tool Call Execution: Thực thi đầy đủ các read-only tools qua Bridge RPC', async () => {
    // Giả lập các RPC handler của Electron Main Process
    const mockRpcMethods = {
      getSystemStatus: async () => ({
        status: 'running',
        appName: 'Daily Podcast Studio',
        version: '1.0.0',
        pid: process.pid,
        activeProject: { id: 'proj-test-1', name: 'Podcast AI Ep 1' },
      }),
      getActiveProject: async () => ({
        id: 'proj-test-1',
        name: 'Podcast AI Ep 1',
        projectFile: '/tmp/test.podcast',
      }),
      listProjects: async () => [
        { path: '/tmp/test.podcast', name: 'Podcast AI Ep 1' },
      ],
      listScenarios: async () => [
        { id: 'sc-1', title: 'Tạo kịch bản công nghệ' },
      ],
      listWorkflowDefinitions: async () => [
        { definitionId: 'podcast-pilot-e2e', version: 1 },
      ],
      getWorkflowState: async ({ instanceId }) => ({
        instanceId,
        status: 'waiting',
        waitingActivities: [{ activityId: 'ReviewScript' }],
      }),
      getWorkflowDashboard: async ({ instanceId }) => ({
        instanceId,
        summary: { status: 'waiting' },
        timeline: [],
      }),
      getWorkflowLogs: async ({ instanceId, limit }) => [
        { eventId: 'evt-1', instanceId, eventType: 'task-progress' },
      ],
      captureScreenshot: async () => ({
        success: true,
        width: 1280,
        height: 800,
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        capturedAt: new Date().toISOString(),
      }),
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: mockRpcMethods,
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    const mcpServer = new DpsMcpServer({ bridgeClient });

    // 4.1 dps_get_system_status
    const statusRes = await mcpServer.handleCallTool('dps_get_system_status');
    assert.strictEqual(statusRes.isError, undefined);
    const statusData = JSON.parse(statusRes.content[0].text);
    assert.strictEqual(statusData.status, 'running');
    assert.strictEqual(statusData.appName, 'Daily Podcast Studio');

    // 4.2 dps_project_get_active
    const projRes = await mcpServer.handleCallTool('dps_project_get_active');
    const projData = JSON.parse(projRes.content[0].text);
    assert.strictEqual(projData.id, 'proj-test-1');

    // 4.3 dps_project_list
    const listRes = await mcpServer.handleCallTool('dps_project_list');
    const listData = JSON.parse(listRes.content[0].text);
    assert.strictEqual(listData.length, 1);

    // 4.4 dps_scenario_list
    const scRes = await mcpServer.handleCallTool('dps_scenario_list');
    const scData = JSON.parse(scRes.content[0].text);
    assert.strictEqual(scData[0].id, 'sc-1');

    // 4.5 dps_workflow_list_definitions
    const defRes = await mcpServer.handleCallTool(
      'dps_workflow_list_definitions',
    );
    const defData = JSON.parse(defRes.content[0].text);
    assert.strictEqual(defData[0].definitionId, 'podcast-pilot-e2e');

    // 4.6 dps_workflow_get_state
    const stateRes = await mcpServer.handleCallTool(
      'dps_workflow_get_state',
      { instanceId: 'wf-100' },
    );
    const stateData = JSON.parse(stateRes.content[0].text);
    assert.strictEqual(stateData.instanceId, 'wf-100');
    assert.strictEqual(stateData.status, 'waiting');

    // 4.7 dps_workflow_get_dashboard
    const dashRes = await mcpServer.handleCallTool(
      'dps_workflow_get_dashboard',
      { instanceId: 'wf-100' },
    );
    const dashData = JSON.parse(dashRes.content[0].text);
    assert.strictEqual(dashData.summary.status, 'waiting');

    // 4.8 dps_workflow_get_logs
    const logsRes = await mcpServer.handleCallTool('dps_workflow_get_logs', {
      instanceId: 'wf-100',
      limit: 10,
    });
    const logsData = JSON.parse(logsRes.content[0].text);
    assert.strictEqual(logsData[0].eventId, 'evt-1');

    // 4.9 dps_ui_capture_screenshot
    const shotRes = await mcpServer.handleCallTool('dps_ui_capture_screenshot');
    assert.strictEqual(shotRes.isError, undefined);
    assert.strictEqual(shotRes.content.length >= 2, true);
    const shotData = JSON.parse(shotRes.content[0].text);
    assert.strictEqual(shotData.success, true);
    assert.strictEqual(shotData.width, 1280);
    // Kiểm tra ImageContent chuẩn MCP
    assert.strictEqual(shotRes.content[1].type, 'image');
    assert.strictEqual(shotRes.content[1].mimeType, 'image/png');
    assert.ok(shotRes.content[1].data.length > 0);

    // 4.10 Tool không tồn tại
    const unknownRes = await mcpServer.handleCallTool('dps_non_existent');
    assert.strictEqual(unknownRes.isError, true);
  });

  it('5. Tool Testing: dps_test_run_workflow_mock chạy mô phỏng loop reject -> approve an toàn', async () => {
    const mcpServer = new DpsMcpServer();

    // Chạy mock workflow với 1 lần reject để kiểm tra BPMN loop
    const testResult = await mcpServer.handleCallTool(
      'dps_test_run_workflow_mock',
      {
        definitionId: 'podcast-pilot-e2e',
        rejectCount: 1,
        feedbackOnReject: 'Kịch bản cần dí dỏm hơn',
      },
    );

    assert.strictEqual(testResult.isError, undefined);
    const data = JSON.parse(testResult.content[0].text);
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.status, 'completed');
    assert.strictEqual(
      data.scriptRunCount,
      2,
      'Phải chạy GenerateScript 2 lần do 1 lần reject',
    );
    assert.strictEqual(
      data.ttsRunCount,
      1,
      'Phải chạy GenerateTtsScript sau khi approve',
    );
    assert.strictEqual(data.executions.length, 4);
    assert.strictEqual(data.executions[0].activity, 'GenerateScript');
    assert.strictEqual(data.executions[1].activity, 'GenerateScript');
    assert.strictEqual(data.executions[2].activity, 'GenerateTtsScript');
    assert.strictEqual(data.executions[3].activity, 'SplitTtsScript');
  });
});
