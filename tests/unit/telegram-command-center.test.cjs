'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DurableExecutionDatabase, CURRENT_SCHEMA_VERSION } = require('../../electron/durable-execution-database.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { NotificationStore } = require('../../electron/notifications/notification-store.cjs');
const { NotificationSettingsStore } = require('../../electron/notifications/notification-settings-store.cjs');
const { NotificationService } = require('../../electron/notifications/notification-service.cjs');
const { TelegramActionStore } = require('../../electron/notifications/telegram-action-store.cjs');
const { TelegramBotController } = require('../../electron/notifications/telegram-bot-controller.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');

async function createRemoteHarness(t, { aiRouterRunner = null } = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-tg-remote-'));

  const projDir = path.join(tempRoot, 'proj-alpha');
  fs.mkdirSync(path.join(projDir, 'script'), { recursive: true });
  fs.mkdirSync(path.join(projDir, 'audio', 'chunks'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'script', 'source.txt'), 'Xin chào podcast', 'utf8');
  fs.writeFileSync(path.join(projDir, 'audio', 'chunks', 'c1.wav'), Buffer.from('RIFF0000WAVEfmt ', 'utf8'));

  const dbPath = path.join(tempRoot, 'runtime.sqlite');
  const database = new DurableExecutionDatabase({
    databasePath: dbPath,
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => { try { database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const apiCalls = [];
  let nextMessageId = 500;
  const fakeDownloadBytes = Buffer.from('Nội dung file tải từ Telegram', 'utf8');

  const mockFetch = async (url, options = {}) => {
    const cleanUrl = String(url);
    if (cleanUrl.includes('/file/bot')) {
      apiCalls.push({ url: cleanUrl, method: 'downloadFile', body: null });
      return {
        ok: true,
        status: 200,
        async arrayBuffer() {
          return fakeDownloadBytes.buffer.slice(
            fakeDownloadBytes.byteOffset,
            fakeDownloadBytes.byteOffset + fakeDownloadBytes.byteLength,
          );
        },
      };
    }

    const method = cleanUrl.split('/').pop();
    let body = null;
    if (options.body instanceof FormData) {
      body = {};
      for (const [k, v] of options.body.entries()) {
        body[k] = typeof v === 'string' ? v : `[Blob:${v.name || 'file'}:${v.size}]`;
      }
    } else if (typeof options.body === 'string') {
      try {
        body = JSON.parse(options.body);
      } catch {
        body = options.body;
      }
    }
    apiCalls.push({ url: cleanUrl, method, body });

    if (method === 'getFile') {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            ok: true,
            result: { file_id: body.file_id, file_path: 'documents/from_tg.txt', file_size: fakeDownloadBytes.length },
          });
        },
      };
    }

    if (
      method === 'sendMessage' ||
      method === 'sendPhoto' ||
      method === 'sendDocument' ||
      method === 'sendAudio'
    ) {
      nextMessageId += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            ok: true,
            result: { message_id: nextMessageId, chat: { id: 1681666674 } },
          });
        },
      };
    }

    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ ok: true, result: true });
      },
    };
  };

  const bus = new DomainEventBus();
  const notificationStore = new NotificationStore({ database });
  const settingsStore = new NotificationSettingsStore(tempRoot);
  settingsStore.saveSettings({
    enabled: true,
    telegram: {
      enabled: true,
      interactiveEnabled: true,
      botToken: '900111:SECRET_BOT_TOKEN_REMOTE',
      chatId: '1681666674',
    },
  });

  const notificationService = new NotificationService({
    store: notificationStore,
    settingsStore,
    domainEventBus: bus,
    fetchImpl: mockFetch,
    logger: { info() {}, warn() {}, error() {} },
  });

  const projects = [
    {
      id: 'proj-alpha',
      name: 'Alpha Podcast',
      projectDirectory: projDir,
      projectFile: path.join(projDir, 'project.json'),
    },
    {
      id: 'proj-beta',
      name: 'Beta Studio',
      projectDirectory: path.join(tempRoot, 'proj-beta'),
      projectFile: path.join(tempRoot, 'proj-beta', 'project.json'),
    },
  ];
  let desktopActiveProjectId = 'proj-alpha';

  const projectManager = {
    getActiveProject: () => projects.find((p) => p.id === desktopActiveProjectId) || null,
    getRecentProjects: () => projects,
    resolveProjectContext: (id) => {
      const found = projects.find((p) => p.id === id);
      if (!found) throw new Error(`Không tìm thấy project ${id}`);
      return {
        projectId: found.id,
        projectDirectory: found.projectDirectory,
        projectFile: found.projectFile,
        name: found.name,
      };
    },
  };

  const projectFileService = new ProjectFileService({ projectManager });
  const remoteCalls = [];
  let convExpiredOnce = false;

  const remoteMethods = {
    async getSystemStatus() {
      remoteCalls.push({ method: 'getSystemStatus' });
      return {
        version: '1.3.0',
        pid: 12345,
        activeProject: projectManager.getActiveProject(),
        automation: { isRunning: false, owner: null },
        gatewaySettings: { defaultTextModel: 'gemini-4', defaultTtsModel: 'tts-1' },
        activeProfileName: 'Podcast Chuẩn',
      };
    },
    async checkGatewayHealth() {
      remoteCalls.push({ method: 'checkGatewayHealth' });
      return { ok: true, baseUrl: 'http://127.0.0.1:8787' };
    },
    async captureScreenshot() {
      remoteCalls.push({ method: 'captureScreenshot' });
      return {
        width: 1280,
        height: 800,
        data: Buffer.from('PNGDATA', 'utf8').toString('base64'),
      };
    },
    async listProjects() {
      remoteCalls.push({ method: 'listProjects' });
      return { activeProjectId: desktopActiveProjectId, projects };
    },
    async createProject(params) {
      remoteCalls.push({ method: 'createProject', params });
      const created = {
        id: 'proj-new-1',
        name: params.name,
        projectDirectory: path.join(tempRoot, params.name),
        projectFile: path.join(tempRoot, params.name, 'project.json'),
      };
      projects.push(created);
      return created;
    },
    async openProject(params) {
      remoteCalls.push({ method: 'openProject', params });
      if (params.activateInUI) desktopActiveProjectId = params.projectId;
      return projectManager.resolveProjectContext(params.projectId);
    },
    async listProjectFlows(params) {
      remoteCalls.push({ method: 'listProjectFlows', params });
      return [
        { flowId: 'flow-main', name: 'Tạo Script + Audio' },
      ];
    },
    async getProjectFlow(params) {
      remoteCalls.push({ method: 'getProjectFlow', params });
      return {
        flowId: params.flowId,
        name: 'Tạo Script + Audio',
        graph: {
          nodes: [
            {
              id: 'start-1',
              type: 'flow.start',
              data: { variables: { topic: 'Mặc định AI', chunks: 3 } },
            },
          ],
          edges: [],
        },
      };
    },
    async listWorkflowDefinitions() {
      return { libraryFlows: [{ definitionId: 'lib-1', name: 'Flow Mẫu V1' }] };
    },
    async applyLibraryFlowToProject(params) {
      remoteCalls.push({ method: 'applyLibraryFlowToProject', params });
      return { flowId: 'flow-applied', name: 'Flow Mẫu V1' };
    },
    async startWorkflow(params) {
      remoteCalls.push({ method: 'startWorkflow', params });
      return { instance: { instanceId: 'inst-started-99', status: 'running' } };
    },
    async getWorkflowLogs(params) {
      remoteCalls.push({ method: 'getWorkflowLogs', params });
      return {
        instance: { instanceId: params.instanceId, status: 'failed', error: { message: 'Gateway 502' } },
        nodeStates: [{ activityId: 'n1', name: 'Run Scenario', type: 'podcast.scenario', status: 'failed', error: { message: 'Gateway 502' } }],
        taskExecutions: [{ executionId: 'ex-1' }],
        eventsByExecution: { 'ex-1': [{ createdAt: '2026-11-27T00:00:00Z', eventType: 'failed', message: 'Upstream 502' }] },
      };
    },
    async listConversations(params) {
      remoteCalls.push({ method: 'listConversations', params });
      return { conversations: [{ conversationUid: 'conv-manual-1', title: 'Brainstorm Tập 1', isPrimary: true }] };
    },
    async createConversation(params) {
      remoteCalls.push({ method: 'createConversation', params });
      return { conversation: { conversationUid: 'conv-manual-2', title: params.title } };
    },
    async sendConversationMessage(params) {
      remoteCalls.push({ method: 'sendConversationMessage', params });
      if (convExpiredOnce) {
        convExpiredOnce = false;
        const err = new Error('Hội thoại hết hạn');
        err.code = 'CONVERSATION_EXPIRED';
        throw err;
      }
      return { assistantMessage: { messageId: 'm-1', content: `AI reply: ${params.prompt}` } };
    },
    async recoverConversationContext(params) {
      remoteCalls.push({ method: 'recoverConversationContext', params });
      return { ok: true };
    },
    async listSpeechProfiles() {
      return { activeProfileName: 'Podcast Chuẩn', profileNames: ['Podcast Chuẩn', 'Giọng Miền Nam'] };
    },
    async setActiveSpeechProfile(params) {
      remoteCalls.push({ method: 'setActiveSpeechProfile', params });
      return { activeProfileName: params.name };
    },
    async listGatewayModels() {
      return { models: ['gemini-4', 'gpt-5'] };
    },
    async getGatewaySettings() {
      return { defaultTextModel: 'gemini-4' };
    },
    async saveGatewaySettings(params) {
      remoteCalls.push({ method: 'saveGatewaySettings', params });
      return { defaultTextModel: params.defaultTextModel };
    },
    async deleteProjectFlow(params) {
      remoteCalls.push({ method: 'deleteProjectFlow', params });
      return { deleted: true };
    },
  };

  const durableExecutionStore = {
    getWorkflowInstance: () => null,
    listWaitingActivities: () => [],
    listWorkflowActivityStates: () => [],
    listWorkflowInstancesByProject: () => [],
  };

  const actionStore = new TelegramActionStore({ database });
  const controller = new TelegramBotController({
    telegramAdapter: notificationService.getChannelAdapter('telegram'),
    actionStore,
    settingsStore,
    workflowService: {
      completeUserTask: async () => ({ status: 'running' }),
      retryIteration: async () => ({ status: 'completed' }),
      retryNode: async () => ({ status: 'running' }),
      cancelWorkflow: async () => ({ status: 'cancelled' }),
    },
    durableExecutionStore,
    domainEventBus: bus,
    projectManager,
    projectFileService,
    notificationService,
    remoteMethods,
    aiRouterRunner,
    pollTimeoutSec: 1,
    logger: { info() {}, warn() {}, error() {} },
  });

  t.after(() => controller.stop());

  return {
    tempRoot,
    projDir,
    database,
    actionStore,
    settingsStore,
    controller,
    apiCalls,
    remoteCalls,
    getDesktopActiveProjectId: () => desktopActiveProjectId,
    triggerExpireNextChat: () => {
      convExpiredOnce = true;
    },
  };
}

test('Schema v14+ Command Center Phase 1: /menu, /status, /screen, /dnd, chọn Project & wizard chạy Flow có biến', async (t) => {
  const h = await createRemoteHarness(t);
  assert.ok(CURRENT_SCHEMA_VERSION >= 15);
  assert.strictEqual(h.database.getSchemaVersion(), CURRENT_SCHEMA_VERSION);

  // Người lạ nhắn /status bị bỏ qua hoàn toàn
  await h.controller.handleUpdate({
    update_id: 1,
    message: { message_id: 10, chat: { id: 999999 }, text: '/status' },
  });
  assert.strictEqual(h.apiCalls.length, 0);

  // /status & /screen & /dnd on
  await h.controller.handleUpdate({
    update_id: 2,
    message: { message_id: 11, chat: { id: 1681666674 }, text: '/status' },
  });
  await h.controller.handleUpdate({
    update_id: 3,
    message: { message_id: 12, chat: { id: 1681666674 }, text: '/screen' },
  });
  await h.controller.handleUpdate({
    update_id: 4,
    message: { message_id: 13, chat: { id: 1681666674 }, text: '/dnd on' },
  });

  assert.ok(h.apiCalls.some((c) => c.method === 'sendMessage' && /Online/.test(c.body.text)));
  assert.ok(h.apiCalls.some((c) => c.method === 'sendPhoto' && /Màn hình Daily Podcast Studio/.test(c.body.caption)));
  assert.strictEqual(h.settingsStore.getInternalSettings().doNotDisturb, true);

  // /projects -> chọn proj-beta không làm đổi Active Project trên Desktop UI
  await h.controller.handleUpdate({
    update_id: 5,
    message: { message_id: 14, chat: { id: 1681666674 }, text: '/projects' },
  });
  const projMsg = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  const betaBtn = projMsg.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Beta Studio'));
  assert.ok(betaBtn);

  await h.controller.handleUpdate({
    update_id: 6,
    callback_query: {
      id: 'cb-pick-beta',
      data: betaBtn.callback_data,
      message: { message_id: 503, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(h.actionStore.getChatSession('1681666674').selectedProjectId, 'proj-beta');
  assert.strictEqual(h.getDesktopActiveProjectId(), 'proj-alpha');

  // /run -> chọn flow -> wizard nhập 2 biến (topic, chunks) -> gọi startWorkflow
  await h.controller.handleUpdate({
    update_id: 7,
    message: { message_id: 15, chat: { id: 1681666674 }, text: '/run' },
  });
  const runCard = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  const flowBtn = runCard.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Tạo Script + Audio'));
  assert.ok(flowBtn);

  await h.controller.handleUpdate({
    update_id: 8,
    callback_query: {
      id: 'cb-pick-flow',
      data: flowBtn.callback_data,
      message: { message_id: 505, chat: { id: 1681666674 } },
    },
  });

  const varPromptCard = h.apiCalls.filter((c) => c.method === 'editMessageText').pop();
  const wizBtn = varPromptCard.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Nhập từng biến'));
  assert.ok(wizBtn);

  await h.controller.handleUpdate({
    update_id: 9,
    callback_query: {
      id: 'cb-start-wiz',
      data: wizBtn.callback_data,
      message: { message_id: 505, chat: { id: 1681666674 } },
    },
  });

  // Nhập topic mới + chunks = 5
  await h.controller.handleUpdate({
    update_id: 10,
    message: { message_id: 16, chat: { id: 1681666674 }, text: 'Chủ đề Lịch sử' },
  });
  await h.controller.handleUpdate({
    update_id: 11,
    message: { message_id: 17, chat: { id: 1681666674 }, text: '5' },
  });

  const startCall = h.remoteCalls.find((c) => c.method === 'startWorkflow');
  assert.ok(startCall);
  assert.strictEqual(startCall.params.projectId, 'proj-beta');
  assert.deepStrictEqual(startCall.params.inputVariables, { topic: 'Chủ đề Lịch sử', chunks: 5 });
});

test('Phase 2: /files duyệt & gửi audio, /save chống traversal & lưu tệp từ Telegram, /chat + recover', async (t) => {
  const h = await createRemoteHarness(t);

  // /files -> kiểm tra liệt kê thư mục, mở tệp audio/chunks/c1.wav qua sendAudio
  await h.controller.handleUpdate({
    update_id: 20,
    message: { message_id: 20, chat: { id: 1681666674 }, text: '/files' },
  });
  const rootFilesCard = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  const audioDirBtn = rootFilesCard.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('audio/'));
  assert.ok(audioDirBtn);

  await h.controller.handleUpdate({
    update_id: 21,
    callback_query: {
      id: 'cb-dir-audio',
      data: audioDirBtn.callback_data,
      message: { message_id: 501, chat: { id: 1681666674 } },
    },
  });
  const audioEdit = h.apiCalls.filter((c) => c.method === 'editMessageText').pop();
  const chunksBtn = audioEdit.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('chunks/'));
  await h.controller.handleUpdate({
    update_id: 22,
    callback_query: {
      id: 'cb-dir-chunks',
      data: chunksBtn.callback_data,
      message: { message_id: 501, chat: { id: 1681666674 } },
    },
  });
  const chunksEdit = h.apiCalls.filter((c) => c.method === 'editMessageText').pop();
  const wavBtn = chunksEdit.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('c1.wav'));
  await h.controller.handleUpdate({
    update_id: 23,
    callback_query: {
      id: 'cb-send-wav',
      data: wavBtn.callback_data,
      message: { message_id: 501, chat: { id: 1681666674 } },
    },
  });
  assert.ok(h.apiCalls.some((c) => c.method === 'sendAudio'));

  // Gửi document từ Telegram kèm caption `/save script/imported.txt`
  await h.controller.handleUpdate({
    update_id: 24,
    message: {
      message_id: 24,
      chat: { id: 1681666674 },
      document: { file_id: 'doc-123', file_name: 'raw.txt' },
      caption: '/save script/imported.txt',
    },
  });
  assert.strictEqual(
    fs.readFileSync(path.join(h.projDir, 'script', 'imported.txt'), 'utf8'),
    'Nội dung file tải từ Telegram',
  );

  // Chặn path traversal `../outside.txt`
  await h.controller.handleUpdate({
    update_id: 25,
    message: {
      message_id: 25,
      chat: { id: 1681666674 },
      document: { file_id: 'doc-999', file_name: 'evil.txt' },
      caption: '/save ../outside.txt',
    },
  });
  assert.strictEqual(fs.existsSync(path.join(h.tempRoot, 'outside.txt')), false);

  // /chat -> chọn hội thoại, gặp expired -> hiện nút recover -> recover thành công
  await h.controller.handleUpdate({
    update_id: 26,
    message: { message_id: 26, chat: { id: 1681666674 }, text: '/chat' },
  });
  const chatMenu = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  const convBtn = chatMenu.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Brainstorm Tập 1'));
  await h.controller.handleUpdate({
    update_id: 27,
    callback_query: {
      id: 'cb-pick-conv',
      data: convBtn.callback_data,
      message: { message_id: 505, chat: { id: 1681666674 } },
    },
  });

  h.triggerExpireNextChat();
  await h.controller.handleUpdate({
    update_id: 28,
    message: { message_id: 28, chat: { id: 1681666674 }, text: 'viết intro mới' },
  });
  const expiredMsg = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  const recoverBtn = expiredMsg.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Khôi phục'));
  assert.ok(recoverBtn);

  await h.controller.handleUpdate({
    update_id: 29,
    callback_query: {
      id: 'cb-recover-conv',
      data: recoverBtn.callback_data,
      message: { message_id: 507, chat: { id: 1681666674 } },
    },
  });
  assert.ok(h.remoteCalls.some((c) => c.method === 'recoverConversationContext'));
});

test('Phase 3 AI Router: tự chạy lệnh read, bắt buộc confirm inline button cho lệnh write/destructive', async (t) => {
  let nextPlanJson = JSON.stringify({
    replyText: 'Đang kiểm tra trạng thái hệ thống',
    calls: [{ method: 'getSystemStatus', params: {}, summary: 'Kiểm tra trạng thái hệ thống' }],
  });

  const h = await createRemoteHarness(t, {
    aiRouterRunner: async () => nextPlanJson,
  });

  // 1. Câu lệnh đọc -> tự chạy luôn không cần confirm
  await h.controller.handleUpdate({
    update_id: 40,
    message: { message_id: 40, chat: { id: 1681666674 }, text: 'kiểm tra giúp tôi hệ thống đang chạy sao rồi' },
  });
  assert.ok(h.remoteCalls.some((c) => c.method === 'getSystemStatus'));

  // 2. Câu lệnh destructive (`deleteProjectFlow`) -> không chạy ngay, phải hiện thẻ xác nhận
  nextPlanJson = JSON.stringify({
    replyText: 'Xóa flow khỏi dự án',
    calls: [
      {
        method: 'deleteProjectFlow',
        params: { flowId: 'flow-main' },
        summary: 'Xóa flow-main',
      },
    ],
  });

  await h.controller.handleUpdate({
    update_id: 41,
    message: { message_id: 41, chat: { id: 1681666674 }, text: 'xóa flow main đi' },
  });
  assert.strictEqual(h.remoteCalls.some((c) => c.method === 'deleteProjectFlow'), false);

  const confirmCard = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  assert.match(confirmCard.body.text, /XÓA|Cảnh báo/);
  const okBtn = confirmCard.body.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith('ai:ok:'));
  assert.ok(okBtn);

  // Bấm ✅ Xác nhận chạy -> lúc này mới gọi deleteProjectFlow
  await h.controller.handleUpdate({
    update_id: 42,
    callback_query: {
      id: 'cb-confirm-ai',
      data: okBtn.callback_data,
      message: { message_id: 505, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(h.remoteCalls.some((c) => c.method === 'deleteProjectFlow'), true);
});

test('Lệnh /live kéo Live Run Timeline đang chạy hoặc gần nhất xuống đáy chat', async (t) => {
  const h = await createRemoteHarness(t);

  // Trường hợp chưa có flow nào
  await h.controller.handleUpdate({
    update_id: 50,
    message: { message_id: 50, chat: { id: 1681666674 }, text: '/live' },
  });
  const emptyReply = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  assert.match(emptyReply.body.text, /chưa có workflow nào/i);

  // Chuẩn bị store trả về 1 flow đang waiting ở trên và đã bị tin khác che khuất
  const activeInstance = {
    instanceId: 'inst-live-pull-1',
    projectId: 'proj-1',
    status: 'waiting',
    startedAt: '2026-11-27T01:00:00.000Z',
    metadata: { flowName: 'Podcast Tập Mới', graph: { nodes: [], edges: [] } },
  };
  h.controller.durableExecutionStore = {
    getWorkflowInstance: (id) => (id === 'inst-live-pull-1' ? activeInstance : null),
    listRecoverableWorkflowInstances: () => [activeInstance],
    listWorkflowInstancesByProject: () => [activeInstance],
    listWorkflowActivityStates: () => [
      {
        activityId: 'n1',
        executionId: 'inst-live-pull-1:n1',
        type: 'flow.start',
        name: 'Start',
        status: 'completed',
        startedAt: '2026-11-27T01:00:00.000Z',
        endedAt: '2026-11-27T01:00:01.000Z',
      },
      {
        activityId: 'n2',
        executionId: 'inst-live-pull-1:n2',
        type: 'flow.human-review',
        name: 'Duyệt nội dung',
        status: 'waiting',
        startedAt: '2026-11-27T01:00:02.000Z',
      },
    ],
  };

  // Gửi card cũ trước -> sau đó nhắn thêm /status để đẩy card cũ lên trên
  await h.controller.flushWorkflowTimeline('inst-live-pull-1');
  const firstBinding = h.actionStore.findLatestByInstanceAndKind('inst-live-pull-1', 'run_timeline');
  const oldMsgId = firstBinding.messageId;

  await h.controller.handleUpdate({
    update_id: 51,
    message: { message_id: 51, chat: { id: 1681666674 }, text: '/status' },
  });
  const statusCard = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  assert.ok(statusCard.body.reply_markup.inline_keyboard.flat().some((b) => b.text.includes('Kéo Live')));

  // Gõ /live -> kể cả đang waiting và cùng hash, vẫn kéo Live Card mới xuống đáy & xóa card cũ
  await h.controller.handleUpdate({
    update_id: 52,
    message: { message_id: 52, chat: { id: 1681666674 }, text: '/live' },
  });
  const updatedBinding = h.actionStore.findLatestByInstanceAndKind('inst-live-pull-1', 'run_timeline');
  assert.ok(updatedBinding.messageId > oldMsgId);
  const delCall = h.apiCalls.find((c) => c.method === 'deleteMessage' && c.body.message_id === oldMsgId);
  assert.ok(delCall);
});

test('Menu Telegram hỗ trợ scope all_group_chats và nút Ghim Menu lên đầu Topic/Group', async (t) => {
  const h = await createRemoteHarness(t);

  await h.controller.commandCenter.ensureBotCommandsRegistered('900111:TEST_GROUP_MENU');
  const cmdCalls = h.apiCalls.filter((c) => c.method === 'setMyCommands');
  assert.strictEqual(cmdCalls.length, 2);
  assert.strictEqual(cmdCalls[0].body.scope, undefined);
  assert.deepStrictEqual(cmdCalls[1].body.scope, { type: 'all_group_chats' });

  await h.controller.handleUpdate({
    update_id: 60,
    message: { message_id: 60, chat: { id: 1681666674 }, text: '/menu' },
  });
  const menuCard = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  const pinBtn = menuCard.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Ghim Menu'));
  assert.ok(pinBtn);

  await h.controller.handleUpdate({
    update_id: 61,
    callback_query: {
      id: 'cb-pin-menu',
      data: pinBtn.callback_data,
      message: { message_id: 610, chat: { id: 1681666674 } },
    },
  });
  const pinCall = h.apiCalls.find((c) => c.method === 'pinChatMessage');
  assert.ok(pinCall);
  assert.strictEqual(pinCall.body.message_id, 610);
  assert.strictEqual(pinCall.body.disable_notification, true);
});

test('Bắt lỗi startWorkflow khi kẹt workflow cũ và cho phép Dừng Flow đang kẹt từ xa', async (t) => {
  const h = await createRemoteHarness(t);
  let blocked = true;
  h.controller.remoteMethods.startWorkflow = async (params) => {
    h.remoteCalls.push({ method: 'startWorkflow', params });
    if (blocked) {
      throw new Error('Project "proj-1" đang có workflow "wf_stuck_123" ở trạng thái "running".');
    }
    return { instance: { instanceId: 'wf_fresh_456', status: 'running' } };
  };
  h.controller.remoteMethods.cancelWorkflow = async (params) => {
    h.remoteCalls.push({ method: 'cancelWorkflow', params });
    blocked = false;
    return { status: 'cancelled' };
  };

  // Mở /run -> chọn flow -> chọn Chạy với mặc định (dính lỗi kẹt wf_stuck_123)
  await h.controller.handleUpdate({
    update_id: 70,
    message: { message_id: 70, chat: { id: 1681666674 }, text: '/run' },
  });
  const runCard = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  const flowBtn = runCard.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Tạo Script + Audio'));
  await h.controller.handleUpdate({
    update_id: 71,
    callback_query: { id: 'cb-71', data: flowBtn.callback_data, message: { message_id: 710, chat: { id: 1681666674 } } },
  });
  const varCard = h.apiCalls.filter((c) => c.method === 'editMessageText').pop();
  const execDefaultBtn = varCard.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Chạy với mặc định'));
  await h.controller.handleUpdate({
    update_id: 72,
    callback_query: { id: 'cb-72', data: execDefaultBtn.callback_data, message: { message_id: 710, chat: { id: 1681666674 } } },
  });

  // Phải gửi thông báo lỗi về Telegram + kèm nút Dừng Flow đang kẹt
  const errCard = h.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  assert.match(errCard.body.text, /Không thể khởi chạy Flow/);
  assert.match(errCard.body.text, /wf_stuck_123/);
  const stopBtn = errCard.body.reply_markup.inline_keyboard.flat().find((b) => b.text.includes('Dừng Flow'));
  assert.ok(stopBtn);

  // Bấm nút Dừng Flow -> gọi cancelWorkflow('wf_stuck_123')
  await h.controller.handleUpdate({
    update_id: 73,
    callback_query: { id: 'cb-73', data: stopBtn.callback_data, message: { message_id: 711, chat: { id: 1681666674 } } },
  });
  const cancelCall = h.remoteCalls.find((c) => c.method === 'cancelWorkflow');
  assert.ok(cancelCall);
  assert.strictEqual(cancelCall.params.instanceId, 'wf_stuck_123');
});
