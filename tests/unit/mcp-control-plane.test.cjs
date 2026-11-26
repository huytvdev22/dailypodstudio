'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const {
  FLOW_NODE_TYPES,
  createDefaultPodcastFlowGraph,
} = require('../../electron/workflow-graph/graph-schema.cjs');
const { GraphWorkflowEngine } = require('../../electron/workflow-graph/graph-workflow-engine.cjs');
const { WorkflowService } = require('../../electron/workflow-service.cjs');
const { DurableExecutionDatabase } = require('../../electron/durable-execution-database.cjs');
const { DurableExecutionStore } = require('../../electron/durable-execution-store.cjs');
const { DurableTaskRunner } = require('../../electron/durable-task-runner.cjs');
const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');
const { ScenarioLibraryService } = require('../../electron/scenario-library-service.cjs');
const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const { NotificationStore } = require('../../electron/notifications/notification-store.cjs');
const {
  NotificationSettingsStore,
} = require('../../electron/notifications/notification-settings-store.cjs');
const {
  NotificationService,
} = require('../../electron/notifications/notification-service.cjs');
const { SpeechGatewayService } = require('../../electron/speech-gateway-service.cjs');
const { splitScriptIntoChunks } = require('../../electron/text-chunker.cjs');
const {
  TaskExecutorRegistry,
  WorkflowScenarioRunner,
  registerDefaultTaskExecutors,
} = require('../../electron/task-executors/index.cjs');
const {
  LocalMcpBridgeClient,
  LocalMcpBridgeServer,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  createMcpBridgeMethods,
} = require('../../electron/mcp/mcp-bridge-controller.cjs');
const {
  TOOLS,
  RPC_TOOL_MAP,
} = require('../../electron/mcp/dps-mcp-server.cjs');

test('MCP Bridge Server: Auth 401/404, File mode 0o600, và Bridge Controller Semantic Parity', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-mcp-ctrl-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const database = new DurableExecutionDatabase({
    databasePath: path.join(userDataPath, 'workflow-runtime.sqlite'),
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => database.close());

  const store = new DurableExecutionStore({ database });
  const eventBus = new DomainEventBus({
    logger: { info() {}, warn() {}, error() {} },
  });
  const capturedEvents = [];
  eventBus.subscribe((evt) => capturedEvents.push(evt));

  const executionGuard = new AutomationExecutionGuard();
  const projectManager = new ProjectManager(userDataPath);
  const projectA = projectManager.createProject({
    name: 'Project Active UI',
    parentDirectory: projectsDir,
  });
  const projectFileService = new ProjectFileService(projectManager);

  const mockSyncManager = {
    getLocalConfigs: () => ({ scenarioTemplates: [] }),
    getLocalSpeechProfiles: () => ({
      activeProfileName: 'MC Duo',
      profiles: {
        'MC Duo': { InputValue1: 'A', InputValue2: 'B', Voice1: 'Charon', Voice2: 'Aoede' },
      },
    }),
  };
  const scenarioLibraryService = new ScenarioLibraryService({
    syncManager: mockSyncManager,
    authManager: { getCurrentUser: () => null },
    logger: { info() {}, warn() {}, error() {} },
  });

  const webGatewayService = new WebGatewayService(userDataPath, {
    fetchImpl: async (url) => {
      if (String(url).endsWith('/healthz')) {
        return { ok: true, status: 200, async text() { return '{"ok":true}'; } };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  const speechGatewayService = new SpeechGatewayService({
    webGatewayService,
    userDataPath,
    projectManager,
    projectFileService,
    executionGuard,
    logger: { info() {}, warn() {}, error() {} },
  });
  const scenarioRunner = new WorkflowScenarioRunner({
    webGatewayService,
    projectManager,
    projectFileService,
    executionGuard,
    logger: { info() {}, warn() {}, error() {} },
  });
  const registry = registerDefaultTaskExecutors(new TaskExecutorRegistry(), {
    scenarioRunner,
    speechService: speechGatewayService,
    splitScript: splitScriptIntoChunks,
  });
  const taskRunner = new DurableTaskRunner({
    registry,
    store,
    logger: { info() {}, warn() {}, error() {} },
  });
  const graphEngine = new GraphWorkflowEngine({
    store,
    taskRunner,
    executionGuard,
    scenarioLibraryService,
    speechService: speechGatewayService,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });
  const workflowService = new WorkflowService({
    store,
    graphEngine,
    taskExecutorRegistry: registry,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });
  workflowService.ensureDefaultFlowDraft();

  const fakePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      capturePage: async () => ({
        toPNG: () => fakePng,
        getSize: () => ({ width: 1280, height: 800 }),
      }),
      executeJavaScript: async () => ({
        title: 'Daily Podcast Studio',
        activeSurface: 'workflow',
        activeProjectName: 'Project Active UI',
        viewport: { width: 1280, height: 800 },
        flow: { nodeCount: 6, edgeCount: 5, searchDialogOpen: false, inspectorOpen: false, nodes: [] },
      }),
    },
  };

  const notificationStore = new NotificationStore({ database });
  const notificationSettingsStore = new NotificationSettingsStore(userDataPath);
  const notificationService = new NotificationService({
    store: notificationStore,
    settingsStore: notificationSettingsStore,
    domainEventBus: eventBus,
    projectManager,
    logger: { info() {}, warn() {}, error() {} },
  });

  const bridgeFilePath = path.join(userDataPath, 'mcp-bridge.json');
  const methods = createMcpBridgeMethods({
    app: { getName: () => 'daily-podcast-studio', getVersion: () => '2.0.0' },
    domainEventBus: eventBus,
    projectManager,
    projectFileService,
    scenarioLibraryService,
    workflowService,
    notificationService,
    webGatewayService,
    speechGatewayService,
    syncManager: mockSyncManager,
    durableExecutionStore: store,
    automationExecutionGuard: executionGuard,
    splitScriptIntoChunks,
    getProjectStorageSettings: () => ({ projectsDirectory: projectsDir }),
    getAutomationState: () => ({ isRunning: executionGuard.isBusy(), owner: executionGuard.getOwner() }),
    stopActiveAutomation: async () => ({ stopped: true }),
    getMainWindow: () => fakeWindow,
    getRendererConsoleErrors: () => [],
  });

  const server = new LocalMcpBridgeServer({
    userDataPath,
    bridgeFilePath,
    domainEventBus: eventBus,
    methods,
    logger: { info() {}, warn() {}, error() {} },
  });
  await server.start();
  t.after(() => server.stop());

  assert.ok(fs.existsSync(bridgeFilePath));
  const mode = fs.statSync(bridgeFilePath).mode & 0o777;
  if (process.platform === 'win32') {
    // Windows NTFS does not model POSIX group/other permission bits (reports 0o666).
    assert.strictEqual(mode & 0o600, 0o600);
  } else {
    assert.strictEqual(mode, 0o600);
  }

  // Check unauthorized returns 401
  const unauthRes = await fetch(`http://127.0.0.1:${server.port}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
    body: JSON.stringify({ method: 'getSystemStatus' }),
  });
  assert.strictEqual(unauthRes.status, 401);

  const client = new LocalMcpBridgeClient({ bridgeFilePath });
  const status = await client.callRpc('getSystemStatus');
  assert.strictEqual(status.activeProject.id, projectA.id);
  assert.strictEqual(status.activeProfileName, 'MC Duo');

  // Non-UI-hijacking: tạo Project B với activateInUI=false không đổi activeProject A
  const projectB = await client.callRpc('createProject', {
    name: 'Project B Background',
    activateInUI: false,
  });
  assert.notStrictEqual(projectB.id, projectA.id);
  assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

  // Viết & đọc file trên Project B mà Project A vẫn active
  const sampleFile = path.join(projectB.projectDirectory, 'draft.txt');
  fs.writeFileSync(sampleFile, '李明: Xin chào\n王雨: Chào bạn\n', 'utf8');
  await client.callRpc('writeProjectFile', {
    projectId: projectB.id,
    relativePath: 'draft.txt',
    content: '李明: Dòng 1 dài hơn một chút để chia đoạn\n王雨: Dòng 2 tiếp theo trong kịch bản mẫu\n',
  });
  const readBack = await client.callRpc('readProjectFile', {
    projectId: projectB.id,
    relativePath: 'draft.txt',
  });

  // Kiểm tra MCP Notification Parity (send, list, markRead) và không đổi activeProject
  const sentNotif = await client.callRpc('sendNotification', {
    title: 'MCP hoàn tất tác vụ',
    message: 'Đã kiểm tra xong project B',
    level: 'success',
    projectId: projectB.id,
    channels: ['in-app'],
  });
  assert.ok(sentNotif.id);
  assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

  const notifList = await client.callRpc('listNotifications', {
    unreadOnly: true,
    projectId: projectB.id,
  });
  assert.strictEqual(notifList.items.length, 1);
  assert.strictEqual(notifList.items[0].source, 'mcp');

  const markedRes = await client.callRpc('markNotificationRead', {
    notificationId: sentNotif.id,
  });
  assert.strictEqual(markedRes.unreadCount, 0);
  assert.ok(readBack.content.includes('Dòng 1'));
  assert.strictEqual(projectManager.getActiveProject().id, projectA.id);

  // Kiểm chứng DomainEventBus phát sự kiện trạng thái AI Agent & đồng bộ dữ liệu
  assert.ok(
    capturedEvents.some(
      (evt) => evt.type === 'mcp.agent.started' && evt.payload?.method === 'createProject',
    ),
  );
  assert.ok(
    capturedEvents.some(
      (evt) =>
        evt.type === 'mcp.agent.finished' &&
        evt.payload?.method === 'createProject' &&
        evt.payload?.mutatesData === true &&
        evt.payload?.status === 'completed',
    ),
  );
  assert.ok(
    capturedEvents.some(
      (evt) =>
        evt.type === 'project.list.changed' &&
        evt.origin === 'mcp' &&
        evt.payload?.projectId === projectB.id,
    ),
  );
  assert.ok(
    capturedEvents.some(
      (evt) =>
        evt.type === 'project.files.changed' &&
        evt.origin === 'mcp' &&
        evt.projectId === projectB.id &&
        evt.payload?.relativePath === 'draft.txt',
    ),
  );

  await client.callRpc('saveGatewaySettings', { defaultReasoning: 'medium' });
  assert.ok(
    capturedEvents.some(
      (evt) =>
        evt.type === 'gateway.settings.changed' &&
        evt.origin === 'mcp' &&
        evt.payload?.settings?.defaultReasoning === 'medium',
    ),
  );

  // Step 2 standalone split
  const splitRes = await client.callRpc('stepSplitScript', {
    projectId: projectB.id,
    scriptRelativePath: 'draft.txt',
    chunkCount: 2,
    charLimit: 60,
  });
  assert.ok(Array.isArray(splitRes.chunks) && splitRes.chunks.length >= 1);

  // Draft CONFLICT protection + actor='mcp-agent'
  const draft = await client.callRpc('getWorkflowDraft', {});
  const saved = await client.callRpc('saveWorkflowDraft', {
    definitionId: 'default-podcast-flow',
    name: 'Flow Updated by MCP',
    graph: draft.graph,
    expectedRevision: draft.revision,
  });
  assert.strictEqual(saved.revision, draft.revision + 1);
  assert.ok(
    capturedEvents.some(
      (e) => e.type === 'workflow.definition.updated' && e.actorId === 'mcp-agent' && e.origin === 'mcp',
    ),
  );

  await assert.rejects(
    () =>
      client.callRpc('saveWorkflowDraft', {
        definitionId: 'default-podcast-flow',
        graph: draft.graph,
        expectedRevision: 1,
      }),
    (err) => err.code === 'CONFLICT',
  );

  // Khi projectB đang chạy automation, mở chính projectB lên UI được phép,
  // còn chuyển sang project khác (projectA) vẫn bị chặn.
  const leaseB = executionGuard.acquire({
    projectId: projectB.id,
    projectDirectory: projectB.projectDirectory,
    kind: 'workflow-graph:wf_test_running',
  });
  try {
    await assert.rejects(
      () => client.callRpc('openProject', { projectId: projectA.id, activateInUI: true }),
      (err) => String(err.message).includes('đang chạy'),
    );
    const openedRunning = await client.callRpc('openProject', {
      projectId: projectB.id,
      activateInUI: true,
    });
    assert.strictEqual(openedRunning.id, projectB.id);
    assert.strictEqual(projectManager.getActiveProject().id, projectB.id);
    const openEvt = capturedEvents.find(
      (evt) =>
        evt.type === 'mcp.agent.finished' &&
        evt.payload?.method === 'openProject' &&
        evt.payload?.status === 'completed',
    );
    assert.strictEqual(openEvt?.payload?.targetSurface, 'workflow');
  } finally {
    leaseB.release();
  }

  // UI inspection & screenshot
  const uiDom = await client.callRpc('inspectUiDom', {});
  assert.strictEqual(uiDom.flow.nodeCount, 6);
  const shot = await client.callRpc('captureScreenshot', {});
  assert.strictEqual(shot.width, 1280);
  assert.ok(shot.data.length > 20);

  await server.stop();
  assert.strictEqual(fs.existsSync(bridgeFilePath), false);
});

test('MCP Stdio JSON-RPC 2.0 Server: tools/list, standalone Mock E2E & bridged call', async (t) => {
  // Kiểm tra RPC_TOOL_MAP bao phủ 100% TOOLS
  for (const tool of TOOLS) {
    assert.ok(RPC_TOOL_MAP[tool.name], `Thiếu mapping RPC cho tool ${tool.name}`);
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-mcp-stdio-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const nonExistentBridge = path.join(tempRoot, 'no-bridge.json');

  const serverPath = path.resolve(__dirname, '../../electron/mcp/dps-mcp-server.cjs');
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      DPS_MCP_BRIDGE_FILE: nonExistentBridge,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());

  const pending = new Map();
  let stdoutBuf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk;
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const resolve = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });

  let nextId = 1;
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for MCP response to ${method}`));
      }, 15000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  const initRes = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0.0' },
  });
  assert.strictEqual(initRes.result.serverInfo.name, 'daily-podcast-studio');

  const listRes = await rpc('tools/list');
  assert.strictEqual(listRes.result.tools.length, TOOLS.length);

  // Chạy E2E Mock 3 bước + Human Review qua MCP ngay cả khi app Electron chưa chạy!
  const mockCallRes = await rpc('tools/call', {
    name: 'dps_test_run_workflow_mock',
    arguments: {
      topic: 'Kiểm Chứng MCP Tự Động',
      chunkCount: 2,
      charLimit: 80,
      includeHumanReview: true,
    },
  });

  assert.notStrictEqual(mockCallRes.result.isError, true);
  const parsedMock = JSON.parse(mockCallRes.result.content[0].text);
  assert.strictEqual(parsedMock.success, true);
  assert.strictEqual(parsedMock.humanReviewTested, true);
  assert.strictEqual(parsedMock.guardReleased, true);
  assert.strictEqual(parsedMock.manifestExists, true);
  assert.strictEqual(parsedMock.audioChunks.length, 2);
  assert.ok(parsedMock.audioChunks.every((c) => c.exists && c.sizeBytes > 44));
});
