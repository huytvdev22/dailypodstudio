'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DurableExecutionDatabase } = require('../../electron/durable-execution-database.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { NotificationStore } = require('../../electron/notifications/notification-store.cjs');
const {
  NotificationSettingsStore,
} = require('../../electron/notifications/notification-settings-store.cjs');
const { NotificationService } = require('../../electron/notifications/notification-service.cjs');
const { TelegramActionStore } = require('../../electron/notifications/telegram-action-store.cjs');
const {
  TelegramBotController,
  buildHumanReviewKeyboard,
  buildWorkflowFailedKeyboard,
} = require('../../electron/notifications/telegram-bot-controller.cjs');

async function createTestHarness(
  t,
  {
    fetchHandler = null,
    workflowOverrides = {},
    durableOverrides = {},
    conversationOverrides = {},
    controllerOverrides = {},
  } = {},
) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-tg-bot-'));

  const dbPath = path.join(tempRoot, 'runtime.sqlite');
  const database = new DurableExecutionDatabase({
    databasePath: dbPath,
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => { try { database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const apiCalls = [];
  let nextMessageId = 100;

  const mockFetch = async (url, options = {}) => {
    const method = String(url).split('/').pop();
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
    apiCalls.push({ url, method, body });

    if (typeof fetchHandler === 'function') {
      const custom = await fetchHandler({ url, method, body, options });
      if (custom) return custom;
    }

    if (method === 'sendMessage' || method === 'sendPhoto' || method === 'sendDocument') {
      nextMessageId += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            ok: true,
            result: { message_id: nextMessageId, chat: { id: Number(body?.chat_id || 999) } },
          });
        },
      };
    }

    if (method === 'sendMediaGroup') {
      nextMessageId += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            ok: true,
            result: [{ message_id: nextMessageId }],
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
      botToken: '900111:SECRET_BOT_TOKEN_TEST',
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

  const workflowCalls = [];
  const workflowService = {
    async completeUserTask(params, ctx) {
      workflowCalls.push({ op: 'completeUserTask', params, ctx });
      return { status: 'running' };
    },
    async retryIteration(params, ctx) {
      workflowCalls.push({ op: 'retryIteration', params, ctx });
      return { status: 'completed' };
    },
    async retryNode(params, ctx) {
      workflowCalls.push({ op: 'retryNode', params, ctx });
      return { status: 'running' };
    },
    async cancelWorkflow(instanceId) {
      workflowCalls.push({ op: 'cancelWorkflow', instanceId });
      return { status: 'cancelled' };
    },
    async refineHumanReviewImage(params, ctx) {
      workflowCalls.push({ op: 'refineHumanReviewImage', params, ctx });
      return { waitingTasks: [] };
    },
    selectHumanReviewImage(params, ctx) {
      workflowCalls.push({ op: 'selectHumanReviewImage', params, ctx });
      return { status: 'waiting' };
    },
    ...workflowOverrides,
  };

  const conversationCalls = [];
  let convTurnSeq = 0;
  const conversationService = {
    getRowByGatewayKey: () => ({ conversation_uid: 'conv-1' }),
    async sendMessage(projectId, params) {
      convTurnSeq += 1;
      conversationCalls.push({ op: 'sendMessage', projectId, params });
      return {
        conversation: { conversationUid: params.conversationUid || 'conv-1' },
        assistantMessage: {
          messageId: `msg-ai-${convTurnSeq}`,
          content: `Phản hồi AI lượt ${convTurnSeq}: ${params.prompt}`,
        },
      };
    },
    cancelMessage(projectId, params) {
      conversationCalls.push({ op: 'cancelMessage', projectId, params });
      return { cancelled: true, conversationUid: params.conversationUid };
    },
    ...conversationOverrides,
  };

  const durableExecutionStore = {
    getWorkflowInstance: () => ({
      instanceId: 'inst-1',
      projectId: 'proj-1',
      status: 'waiting',
      projectContext: { projectId: 'proj-1', projectDirectory: tempRoot },
      metadata: { graph: { nodes: [] }, runtimeState: {} },
    }),
    listWaitingActivities: () => [],
    listWorkflowActivityStates: () => [],
    ...durableOverrides,
  };

  const actionStore = new TelegramActionStore({ database });
  const controller = new TelegramBotController({
    telegramAdapter: notificationService.getChannelAdapter('telegram'),
    actionStore,
    settingsStore,
    workflowService,
    conversationService,
    durableExecutionStore,
    domainEventBus: bus,
    notificationService,
    pollTimeoutSec: 1,
    logger: { info() {}, warn() {}, error() {} },
    ...controllerOverrides,
  });

  notificationService.setTelegramDeliveryInterceptor((notif, ctx) =>
    controller.handleOutboundTelegramNotification(notif, ctx),
  );
  controller.attachDomainEventBus(bus);
  t.after(() => controller.stop());

  return {
    tempRoot,
    dbPath,
    database,
    bus,
    settingsStore,
    notificationService,
    actionStore,
    controller,
    apiCalls,
    workflowCalls,
    conversationCalls,
    conversationService,
  };
}

test('TelegramActionStore: tạo token ngắn < 64 bytes, chống bấm đúp và bền vững qua restart', async (t) => {
  const { dbPath, database, actionStore } = await createTestHarness(t);

  const created = actionStore.create({
    kind: 'human_review',
    instanceId: 'inst-very-long-workflow-instance-identifier-1234567890',
    projectId: 'proj-1',
    nodeId: 'human-review-node-very-long-id',
    chatId: '1681666674',
  });
  actionStore.attachMessage(created.actionToken, {
    messageId: 777,
    messageTextHtml: '<b>Review</b>',
  });

  // Kiểm tra tất cả callback_data đều nhỏ hơn giới hạn 64 bytes của Telegram
  const hrKb = buildHumanReviewKeyboard(created.actionToken);
  const failKb = buildWorkflowFailedKeyboard(created.actionToken, {
    forEachNodeId: 'fe-1',
    failedIndices: [1, 3],
    nodeId: 'fe-1',
  });
  for (const row of [...hrKb.inline_keyboard, ...failKb.inline_keyboard]) {
    for (const btn of row) {
      assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') <= 64, `callback_data quá dài: ${btn.callback_data}`);
    }
  }

  // Atomic claim chống bấm đúp
  const firstClaim = actionStore.claimForProcessing(created.actionToken);
  assert.strictEqual(firstClaim.claimed, true);
  assert.strictEqual(firstClaim.binding.status, 'processing');

  const secondClaim = actionStore.claimForProcessing(created.actionToken);
  assert.strictEqual(secondClaim.claimed, false);

  actionStore.markResolved(created.actionToken, {
    resolutionLabel: '✅ Đã phê duyệt',
    resolvedBy: 'telegram-bot',
  });

  // Đóng DB trước khi mở lại để mô phỏng restart ứng dụng sạch
  database.close();

  // Mở lại DB kiểm tra persistence
  const reopenedDb = new DurableExecutionDatabase({
    databasePath: dbPath,
    logger: { info() {}, warn() {}, error() {} },
  });
  await reopenedDb.initialize();
  try {
    const reopenedStore = new TelegramActionStore({ database: reopenedDb });
    const persisted = reopenedStore.getByToken(created.actionToken);
    assert.strictEqual(persisted.messageId, 777);
    assert.strictEqual(persisted.status, 'resolved');
    assert.strictEqual(persisted.resolutionLabel, '✅ Đã phê duyệt');
  } finally {
    reopenedDb.close();
  }
});

test('Human Review preview: gửi ảnh qua sendPhoto/sendMediaGroup và file đính kèm cho text dài > 2500 ký tự', async (t) => {
  // 1. Test text dài -> gửi sendDocument + trích đoạn + nút bấm
  const longScript = 'Nội dung kịch bản podcast rất dài. '.repeat(120);
  const harnessLong = await createTestHarness(t, {
    durableOverrides: {
      listWaitingActivities: () => [
        {
          activityId: 'node-review-script',
          name: 'Duyệt kịch bản',
          metadata: {
            title: 'Duyệt kịch bản Tập 1',
            instructions: 'Kiểm tra giọng văn',
            data: longScript,
          },
        },
      ],
    },
  });

  const resLong = await harnessLong.notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Workflow đang chờ duyệt — test1',
    message: 'Cần duyệt kịch bản',
    projectId: 'proj-1',
    projectName: 'test1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-1', nodeId: 'node-review-script' },
    waitForExternal: true,
  });

  assert.strictEqual(resLong.deliveryResults.telegram.status, 'sent');
  assert.ok(harnessLong.apiCalls.some((c) => c.method === 'sendDocument'));
  const msgCallLong = harnessLong.apiCalls.find((c) => c.method === 'sendMessage');
  assert.ok(msgCallLong.body.text.includes('Đính kèm') || msgCallLong.body.text.includes('đính kèm'));
  assert.strictEqual(msgCallLong.body.reply_markup.inline_keyboard.length, 2);

  // 2. Test preview ảnh -> gửi sendMediaGroup (2 ảnh) + tin nhắn điều khiển
  const harnessImg = await createTestHarness(t);
  const img1 = path.join(harnessImg.tempRoot, 'scene_1.png');
  const img2 = path.join(harnessImg.tempRoot, 'scene_2.png');
  fs.writeFileSync(img1, Buffer.from('fake-png-1'));
  fs.writeFileSync(img2, Buffer.from('fake-png-2'));

  harnessImg.controller.durableExecutionStore = {
    getWorkflowInstance: () => ({
      instanceId: 'inst-img',
      projectId: 'proj-1',
      status: 'waiting',
      projectContext: { projectId: 'proj-1', projectDirectory: harnessImg.tempRoot },
    }),
    listWaitingActivities: () => [
      {
        activityId: 'node-review-img',
        name: 'Duyệt ảnh',
        metadata: {
          title: 'Duyệt ảnh cảnh quay',
          imageRevisions: [
            { id: 'orig_1', asset: { relativePath: 'scene_1.png' } },
            { id: 'orig_2', asset: { relativePath: 'scene_2.png' } },
          ],
        },
      },
    ],
    listWorkflowActivityStates: () => [],
  };

  await harnessImg.notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Workflow đang chờ duyệt — test1',
    message: 'Cần duyệt ảnh',
    projectId: 'proj-1',
    projectName: 'test1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-img', nodeId: 'node-review-img' },
    waitForExternal: true,
  });

  const photoCalls = harnessImg.apiCalls.filter((c) => c.method === 'sendPhoto');
  assert.strictEqual(photoCalls.length, 2);
  assert.ok(photoCalls[0].body.reply_markup.includes('rv:img:tgt_'));
  assert.ok(photoCalls[1].body.reply_markup.includes('rv:img:tgt_'));
  assert.ok(harnessImg.apiCalls.some((c) => c.method === 'sendMessage' && c.body.reply_markup));

  // 2b. Test > 5 ảnh -> vẫn gộp thành sendMediaGroup
  const harnessAlbum = await createTestHarness(t);
  const albumRevisions = [];
  for (let i = 1; i <= 6; i += 1) {
    const f = path.join(harnessAlbum.tempRoot, `album_${i}.png`);
    fs.writeFileSync(f, Buffer.from(`fake-png-${i}`));
    albumRevisions.push({ id: `orig_${i}`, asset: { relativePath: `album_${i}.png` } });
  }
  harnessAlbum.controller.durableExecutionStore = {
    getWorkflowInstance: () => ({
      instanceId: 'inst-img-6',
      projectId: 'proj-1',
      status: 'waiting',
      projectContext: { projectId: 'proj-1', projectDirectory: harnessAlbum.tempRoot },
    }),
    listWaitingActivities: () => [
      {
        activityId: 'node-review-album',
        name: 'Duyệt 6 ảnh',
        metadata: {
          title: 'Duyệt 6 ảnh cảnh quay',
          imageRevisions: albumRevisions,
        },
      },
    ],
    listWorkflowActivityStates: () => [],
  };
  await harnessAlbum.notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Workflow đang chờ duyệt — test1',
    message: 'Cần duyệt 6 ảnh',
    projectId: 'proj-1',
    projectName: 'test1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-img-6', nodeId: 'node-review-album' },
    waitForExternal: true,
  });
  assert.ok(harnessAlbum.apiCalls.some((c) => c.method === 'sendMediaGroup'));

  // 3. Test preview âm thanh -> 1 file gửi sendAudio, nhiều file gửi sendMediaGroup
  const harnessAudio = await createTestHarness(t);
  const wav1 = path.join(harnessAudio.tempRoot, 'chunk_1.wav');
  fs.writeFileSync(wav1, Buffer.from('RIFFfakewav'));

  harnessAudio.controller.durableExecutionStore = {
    getWorkflowInstance: () => ({
      instanceId: 'inst-audio-1',
      projectId: 'proj-1',
      status: 'waiting',
      projectContext: { projectId: 'proj-1', projectDirectory: harnessAudio.tempRoot },
    }),
    listWaitingActivities: () => [
      {
        activityId: 'node-review-audio',
        name: 'Nghe thử giọng đọc',
        metadata: {
          title: 'Duyệt giọng đọc Chunk 1',
          data: { audio: { relativePath: 'chunk_1.wav' } },
        },
      },
    ],
    listWorkflowActivityStates: () => [],
  };

  await harnessAudio.notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Workflow chờ duyệt audio',
    message: 'Nghe thử audio',
    projectId: 'proj-1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-audio-1', nodeId: 'node-review-audio' },
    waitForExternal: true,
  });

  assert.ok(harnessAudio.apiCalls.some((c) => c.method === 'sendAudio'));
  const audioCard = harnessAudio.apiCalls.find((c) => c.method === 'sendMessage' && c.body.reply_markup);
  assert.ok(audioCard.body.text.includes('âm thanh nghe thử'));
});

test('Bảo mật Chat ID + Approve + Reject kèm góp ý ForceReply', async (t) => {
  const { notificationService, controller, actionStore, apiCalls, workflowCalls } =
    await createTestHarness(t, {
      durableOverrides: {
        listWaitingActivities: () => [
          {
            activityId: 'review-1',
            name: 'Duyệt ngắn',
            metadata: { title: 'Duyệt tiêu đề', data: 'Tiêu đề podcast số 1' },
          },
        ],
      },
    });

  await notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Workflow chờ duyệt',
    message: 'Duyệt đi',
    projectId: 'proj-1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-1', nodeId: 'review-1' },
    waitForExternal: true,
  });

  const active = actionStore.listActiveByInstance('inst-1');
  assert.strictEqual(active.length, 1);
  const token = active[0].actionToken;

  // 1. Chat ID lạ -> bị từ chối im lặng hoàn toàn
  await controller.handleUpdate({
    update_id: 1,
    callback_query: {
      id: 'cb-stranger',
      data: `rv:ok:${token}`,
      message: { message_id: active[0].messageId, chat: { id: 999999999 } },
    },
  });
  assert.strictEqual(workflowCalls.length, 0);
  assert.strictEqual(apiCalls.filter((c) => c.method === 'answerCallbackQuery').length, 0);

  // 2. Bấm "Từ chối kèm góp ý" -> gửi ForceReply -> user reply lý do -> completeUserTask('reject', feedback)
  await controller.handleUpdate({
    update_id: 2,
    callback_query: {
      id: 'cb-fb-start',
      data: `rv:fb:${token}`,
      message: { message_id: active[0].messageId, chat: { id: 1681666674 } },
    },
  });

  const updatedBinding = actionStore.getByToken(token);
  assert.strictEqual(updatedBinding.status, 'awaiting_feedback');
  assert.ok(updatedBinding.promptMessageId);

  await controller.handleUpdate({
    update_id: 3,
    message: {
      message_id: 555,
      chat: { id: 1681666674 },
      text: 'Đổi tiêu đề cho hấp dẫn hơn nhé',
      reply_to_message: { message_id: updatedBinding.promptMessageId },
    },
  });

  assert.strictEqual(workflowCalls.length, 1);
  assert.strictEqual(workflowCalls[0].op, 'completeUserTask');
  assert.strictEqual(workflowCalls[0].params.decision, 'reject');
  assert.strictEqual(workflowCalls[0].params.feedback, 'Đổi tiêu đề cho hấp dẫn hơn nhé');
  assert.strictEqual(workflowCalls[0].ctx.actor, 'telegram-bot');
  assert.strictEqual(actionStore.getByToken(token).status, 'resolved');
  assert.ok(apiCalls.some((c) => c.method === 'editMessageText' && c.body.reply_markup.inline_keyboard.length === 0));
});

test('Workflow gặp lỗi trong ForEach: gọi retryIteration đúng các phần tử lỗi & đồng bộ ngược từ Desktop', async (t) => {
  const { notificationService, controller, actionStore, bus, apiCalls, workflowCalls } =
    await createTestHarness(t, {
      durableOverrides: {
        getWorkflowInstance: () => ({
          instanceId: 'inst-fe',
          projectId: 'proj-1',
          status: 'failed',
          metadata: {
            graph: {
              nodes: [{ id: 'fe-tts', type: 'flow.for-each', data: { label: 'Tạo audio chunks' } }],
            },
            runtimeState: {
              forEachStates: {
                'fe-tts': {
                  items: ['a', 'b', 'c', 'd'],
                  iterationItems: [
                    { index: 0, status: 'completed' },
                    { index: 1, status: 'failed', error: { message: 'Timeout' } },
                    { index: 2, status: 'completed' },
                    { index: 3, status: 'failed', error: { message: 'Rate limit' } },
                  ],
                },
              },
            },
          },
        }),
      },
    });

  await notificationService.notify({
    category: 'workflow',
    eventType: 'execution.failed',
    level: 'error',
    title: 'Workflow gặp lỗi — test1',
    message: '2 phần tử thất bại',
    projectId: 'proj-1',
    projectName: 'test1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-fe' },
    waitForExternal: true,
  });

  const active = actionStore.listActiveByInstance('inst-fe');
  assert.strictEqual(active.length, 1);
  assert.strictEqual(active[0].forEachNodeId, 'fe-tts');
  assert.deepStrictEqual(active[0].failedIndices, [1, 3]);

  // Bấm "Thử lại phần tử lỗi (2)" -> gọi retryIteration cho index 1 và 3
  await controller.handleUpdate({
    update_id: 10,
    callback_query: {
      id: 'cb-retry-iter',
      data: `rt:iter:${active[0].actionToken}`,
      message: { message_id: active[0].messageId, chat: { id: 1681666674 } },
    },
  });

  assert.strictEqual(workflowCalls.length, 2);
  assert.strictEqual(workflowCalls[0].op, 'retryIteration');
  assert.strictEqual(workflowCalls[0].params.itemIndex, 1);
  assert.strictEqual(workflowCalls[1].op, 'retryIteration');
  assert.strictEqual(workflowCalls[1].params.itemIndex, 3);
  assert.strictEqual(actionStore.getByToken(active[0].actionToken).status, 'resolved');

  // Test Sync-back: tạo 1 binding pending mới, rồi giả lập Desktop UI hoàn thành bước duyệt
  const pending2 = actionStore.create({
    kind: 'human_review',
    instanceId: 'inst-sync',
    nodeId: 'rev-sync',
    chatId: '1681666674',
    messageId: 888,
    messageTextHtml: '<b>Đang chờ duyệt</b>',
  });

  const editsBefore = apiCalls.filter((c) => c.method === 'editMessageText').length;
  bus.emit({
    type: 'workflow.node.updated',
    projectId: 'proj-1',
    entityId: 'inst-sync',
    origin: 'ui',
    actorId: 'user-ui',
    payload: {
      instanceId: 'inst-sync',
      nodeId: 'rev-sync',
      status: 'completed',
    },
  });

  // Đợi microtask syncBackResolvedBindings hoàn tất
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.strictEqual(actionStore.getByToken(pending2.actionToken).status, 'resolved');
  const editsAfter = apiCalls.filter((c) => c.method === 'editMessageText');
  assert.ok(editsAfter.length > editsBefore);
  assert.ok(editsAfter[editsAfter.length - 1].body.text.includes('trên Desktop'));
});

test('Long Polling xử lý lỗi 409 Conflict an toàn và cập nhật trạng thái error', async (t) => {
  let pollCount = 0;
  const { controller, bus } = await createTestHarness(t, {
    fetchHandler: async ({ method }) => {
      if (method !== 'getUpdates') return null;
      pollCount += 1;
      return {
        ok: false,
        status: 409,
        async text() {
          return JSON.stringify({
            ok: false,
            error_code: 409,
            description: 'Conflict: terminated by other getUpdates request',
          });
        },
      };
    },
  });

  const statuses = [];
  bus.subscribe((evt) => {
    if (evt.type === 'telegram.polling.status') {
      statuses.push(evt.payload.status);
    }
  });

  controller.start();
  await new Promise((resolve) => setTimeout(resolve, 50));
  controller.stop();

  assert.ok(pollCount >= 1);
  assert.ok(statuses.some((s) => s.state === 'error' && String(s.lastError).includes('409')));
  assert.strictEqual(controller.getStatus().state, 'stopped');
});

test('Approve, Retry node thường và Hủy hoạt động chuẩn qua WorkflowService', async (t) => {
  const { notificationService, controller, actionStore, workflowCalls } = await createTestHarness(t, {
    durableOverrides: {
      getWorkflowInstance: (id) => ({
        instanceId: id,
        projectId: 'proj-1',
        status: id === 'inst-fail-node' ? 'failed' : 'waiting',
        metadata: {
          graph: { nodes: [{ id: 'node-img', type: 'image.generate', data: { label: 'Tạo ảnh bìa' } }] },
          runtimeState: {},
        },
      }),
      listWaitingActivities: () => [
        {
          activityId: 'rev-approve',
          name: 'Duyệt nhanh',
          metadata: { title: 'Duyệt nội dung', data: 'OK' },
        },
      ],
      listWorkflowActivityStates: () => [
        {
          activityId: 'node-img',
          name: 'Tạo ảnh bìa',
          status: 'failed',
          updatedAt: new Date().toISOString(),
        },
      ],
    },
  });

  // 1. Approve
  await notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Chờ duyệt',
    message: 'Duyệt',
    projectId: 'proj-1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-approve', nodeId: 'rev-approve' },
    waitForExternal: true,
  });
  const approveBinding = actionStore.listActiveByInstance('inst-approve')[0];
  await controller.handleUpdate({
    update_id: 21,
    callback_query: {
      id: 'cb-approve',
      data: `rv:ok:${approveBinding.actionToken}`,
      message: { message_id: approveBinding.messageId, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(workflowCalls[0].op, 'completeUserTask');
  assert.strictEqual(workflowCalls[0].params.decision, 'approve');
  assert.strictEqual(actionStore.getByToken(approveBinding.actionToken).status, 'resolved');

  // 2. Retry node thường
  await notificationService.notify({
    category: 'workflow',
    eventType: 'execution.failed',
    level: 'error',
    title: 'Lỗi tạo ảnh',
    message: 'Gemini không trả về ảnh',
    projectId: 'proj-1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-fail-node' },
    waitForExternal: true,
  });
  const failBinding = actionStore.listActiveByInstance('inst-fail-node')[0];
  assert.strictEqual(failBinding.nodeId, 'node-img');
  assert.strictEqual(failBinding.forEachNodeId, null);

  await controller.handleUpdate({
    update_id: 22,
    callback_query: {
      id: 'cb-retry-node',
      data: `rt:node:${failBinding.actionToken}`,
      message: { message_id: failBinding.messageId, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(workflowCalls[1].op, 'retryNode');
  assert.strictEqual(workflowCalls[1].params.nodeId, 'node-img');
  assert.strictEqual(actionStore.getByToken(failBinding.actionToken).status, 'resolved');

  // 3. Hủy workflow đang waiting
  const cancelBinding = actionStore.create({
    kind: 'workflow_failed',
    instanceId: 'inst-cancel',
    nodeId: 'node-img',
    chatId: '1681666674',
    messageId: 999,
    messageTextHtml: '<b>Lỗi</b>',
  });
  await controller.handleUpdate({
    update_id: 23,
    callback_query: {
      id: 'cb-cancel',
      data: `wf:stop:${cancelBinding.actionToken}`,
      message: { message_id: 999, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(workflowCalls[2].op, 'cancelWorkflow');
  assert.strictEqual(workflowCalls[2].instanceId, 'inst-cancel');
  assert.strictEqual(actionStore.getByToken(cancelBinding.actionToken).status, 'resolved');
});

test('Human Review Text Chat: nhắn tiếp AI nhiều lượt, gửi file khi dài > 2500 ký tự, chốt đúng editedData và dọn nút', async (t) => {
  const longTranslatedText = 'Bản dịch tiếng Việt hoàn chỉnh cho podcast. '.repeat(90);
  let turnNum = 0;

  const {
    notificationService,
    controller,
    actionStore,
    apiCalls,
    workflowCalls,
    conversationCalls,
  } = await createTestHarness(t, {
    conversationOverrides: {
      async sendMessage(projectId, params) {
        turnNum += 1;
        conversationCalls.push({ op: 'sendMessage', projectId, params });
        if (turnNum === 1) {
          return {
            conversation: { conversationUid: 'conv-script-1' },
            assistantMessage: { messageId: 'ai-m-1', content: 'Bản dịch ngắn lượt 1' },
          };
        }
        return {
          conversation: { conversationUid: 'conv-script-1' },
          assistantMessage: { messageId: 'ai-m-2', content: longTranslatedText },
        };
      },
    },
    durableOverrides: {
      listWaitingActivities: () => [
        {
          activityId: 'rev-script',
          name: 'Human Review',
          metadata: {
            title: 'Duyệt nội dung',
            data: 'Bản gốc tiếng Trung ban đầu',
            hasConversation: true,
            conversationUid: 'conv-script-1',
            conversationKey: 'gk-script-1',
          },
        },
      ],
    },
  });

  await notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Workflow đang chờ duyệt — Skill Test Flow',
    message: 'Duyệt nội dung',
    projectId: 'proj-1',
    projectName: 'Skill Test Flow',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-1', nodeId: 'rev-script' },
    waitForExternal: true,
  });

  const binding = actionStore.listActiveByInstance('inst-1')[0];
  const cardMsg = apiCalls.find((c) => c.method === 'sendMessage' && c.body.reply_markup);
  const flatBtns = cardMsg.body.reply_markup.inline_keyboard.flat();
  assert.ok(flatBtns.some((b) => b.callback_data === `rv:chat:${binding.actionToken}`));

  // 1. Bấm nút 💬 Nhắn tiếp AI -> bật chế độ chatting
  await controller.handleUpdate({
    update_id: 100,
    callback_query: {
      id: 'cb-start-chat',
      data: `rv:chat:${binding.actionToken}`,
      message: { message_id: binding.messageId, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(actionStore.getByToken(binding.actionToken).status, 'chatting');

  // 2. Gửi lượt #1 (ngắn) -> trả lời bằng editMessageText kèm nút Duyệt bản này
  await controller.handleUpdate({
    update_id: 101,
    message: { message_id: 201, chat: { id: 1681666674 }, text: 'dịch ngắn gọn thôi' },
  });
  assert.strictEqual(conversationCalls[0].params.sourceType, 'human-review-chat');
  assert.strictEqual(conversationCalls[0].params.actor, 'telegram-bot');
  assert.ok(apiCalls.some((c) => c.method === 'sendChatAction' && c.body.action === 'typing'));

  // 3. Gửi lượt #2 liên tiếp (không cần bấm lại nút) -> phản hồi dài > 2500 -> gửi file .txt + excerpt
  await controller.handleUpdate({
    update_id: 102,
    message: { message_id: 202, chat: { id: 1681666674 }, text: 'viết đầy đủ thành tiếng Việt đi' },
  });
  assert.strictEqual(conversationCalls.length, 2);
  assert.ok(apiCalls.some((c) => c.method === 'sendDocument'));

  const turns = actionStore.listReviewTurnsByBinding(binding.actionToken);
  assert.strictEqual(turns.length, 2);
  assert.strictEqual(turns[0].draftText, 'Bản dịch ngắn lượt 1');
  assert.strictEqual(turns[1].draftText, longTranslatedText.trim());

  // 4. Bấm ✅ Duyệt bản này trên Lượt #2 (nội dung dài) -> completeUserTask nhận nguyên văn bản đầy đủ
  await controller.handleUpdate({
    update_id: 103,
    callback_query: {
      id: 'cb-approve-turn-2',
      data: `rv:use:${turns[1].turnToken}`,
      message: { message_id: turns[1].messageId, chat: { id: 1681666674 } },
    },
  });

  assert.strictEqual(workflowCalls.length, 1);
  assert.strictEqual(workflowCalls[0].op, 'completeUserTask');
  assert.strictEqual(workflowCalls[0].params.decision, 'approve');
  assert.strictEqual(workflowCalls[0].params.editedData, longTranslatedText.trim());

  const resolvedBinding = actionStore.getByToken(binding.actionToken);
  assert.strictEqual(resolvedBinding.status, 'resolved');
  assert.ok(resolvedBinding.resolutionLabel.includes('bản lượt #2'));

  // Đã dọn inline keyboard của cả lượt 1 và lượt 2
  const clearedTurns = apiCalls.filter(
    (c) =>
      c.method === 'editMessageReplyMarkup' &&
      c.body.reply_markup?.inline_keyboard?.length === 0 &&
      (c.body.message_id === turns[0].messageId || c.body.message_id === turns[1].messageId),
  );
  assert.strictEqual(clearedTurns.length, 2);
});

test('Human Review Text Chat: xử lý CONVERSATION_EXPIRED, nút Hủy lượt AI và duyệt bản gốc sau khi chat', async (t) => {
  let rejectNextWithExpired = true;
  const { notificationService, controller, actionStore, apiCalls, workflowCalls } =
    await createTestHarness(t, {
      conversationOverrides: {
        async sendMessage(_projectId, params) {
          if (rejectNextWithExpired) {
            const err = new Error('Phiên hội thoại trên Gateway đã hết hạn.');
            err.code = 'CONVERSATION_EXPIRED';
            throw err;
          }
          return {
            conversation: { conversationUid: 'conv-exp' },
            assistantMessage: { messageId: 'ai-ok-1', content: `Đã chỉnh: ${params.prompt}` },
          };
        },
      },
      durableOverrides: {
        listWaitingActivities: () => [
          {
            activityId: 'rev-exp',
            name: 'Human Review',
            metadata: {
              title: 'Duyệt nội dung',
              data: 'Nội dung gốc',
              hasConversation: true,
              conversationUid: 'conv-exp',
            },
          },
        ],
      },
    });

  await notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Chờ duyệt',
    message: 'Duyệt',
    projectId: 'proj-1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-exp', nodeId: 'rev-exp' },
    waitForExternal: true,
  });

  const binding = actionStore.listActiveByInstance('inst-exp')[0];
  await controller.handleUpdate({
    update_id: 200,
    callback_query: {
      id: 'cb-chat-exp',
      data: `rv:chat:${binding.actionToken}`,
      message: { message_id: binding.messageId, chat: { id: 1681666674 } },
    },
  });

  await controller.handleUpdate({
    update_id: 201,
    message: { message_id: 301, chat: { id: 1681666674 }, text: 'sửa giúp tôi' },
  });

  assert.ok(
    apiCalls.some(
      (c) =>
        c.method === 'editMessageText' &&
        String(c.body.text).includes('Phiên hội thoại trên Gateway đã hết hạn') &&
        String(c.body.text).includes('Desktop'),
    ),
  );

  // Lượt tiếp theo thành công để sinh turn, sau đó bấm ✅ Phê duyệt trên Thẻ gốc -> chốt bản gốc
  rejectNextWithExpired = false;
  await controller.handleUpdate({
    update_id: 202,
    message: { message_id: 302, chat: { id: 1681666674 }, text: 'thử lại' },
  });
  await controller.handleUpdate({
    update_id: 203,
    callback_query: {
      id: 'cb-approve-original',
      data: `rv:ok:${binding.actionToken}`,
      message: { message_id: binding.messageId, chat: { id: 1681666674 } },
    },
  });

  assert.strictEqual(workflowCalls[0].op, 'completeUserTask');
  assert.strictEqual(workflowCalls[0].params.editedData, undefined);
  assert.ok(actionStore.getByToken(binding.actionToken).resolutionLabel.includes('bản gốc'));
});

test('Human Review Image Refine: chọn ảnh lẻ <= 5 ảnh, chỉnh sửa không gửi trùng thông báo và chọn duyệt bản ảnh mới', async (t) => {
  const harness = await createTestHarness(t);
  const imgOrig1 = path.join(harness.tempRoot, 'img_1.png');
  const imgOrig2 = path.join(harness.tempRoot, 'img_2.png');
  const imgRefined2 = path.join(harness.tempRoot, 'img_2_v2.png');
  fs.writeFileSync(imgOrig1, Buffer.from('orig-1'));
  fs.writeFileSync(imgOrig2, Buffer.from('orig-2'));
  fs.writeFileSync(imgRefined2, Buffer.from('refined-2'));

  const currentRevisions = [
    { id: 'rev_orig_1', isOriginal: true, asset: { relativePath: 'img_1.png' } },
    { id: 'rev_orig_2', isOriginal: true, asset: { relativePath: 'img_2.png' } },
  ];

  harness.controller.durableExecutionStore = {
    getWorkflowInstance: () => ({
      instanceId: 'inst-img-chat',
      projectId: 'proj-1',
      status: 'waiting',
      projectContext: { projectId: 'proj-1', projectDirectory: harness.tempRoot },
    }),
    listWaitingActivities: () => [
      {
        activityId: 'rev-images',
        name: 'Duyệt ảnh',
        metadata: {
          title: 'Duyệt bộ 2 ảnh',
          hasConversation: true,
          conversationUrl: 'https://gemini.google.com/app/abc',
          data: [{ relativePath: 'img_1.png' }, { relativePath: 'img_2.png' }],
          imageRevisions: currentRevisions,
        },
      },
    ],
    listWorkflowActivityStates: () => [],
  };

  harness.controller.workflowService.refineHumanReviewImage = async (params, ctx) => {
    harness.workflowCalls.push({ op: 'refineHumanReviewImage', params, ctx });
    currentRevisions.push({
      id: 'rev_3',
      isOriginal: false,
      prompt: params.prompt,
      asset: { relativePath: 'img_2_v2.png' },
    });
    // Sự kiện nội bộ khi refine không được tạo thẻ chờ duyệt trùng lặp trên Telegram.
    harness.bus.emit({
      type: 'workflow.task.waiting',
      projectId: 'proj-1',
      entityId: 'inst-img-chat',
      actorId: ctx.actor,
      payload: {
        instanceId: 'inst-img-chat',
        nodeId: 'rev-images',
        revisionId: 'rev_3',
        selectedImageRelativePath: 'img_2_v2.png',
      },
    });
    return {
      waitingTasks: harness.controller.durableExecutionStore.listWaitingActivities(),
    };
  };

  await harness.notificationService.notify({
    category: 'workflow',
    eventType: 'workflow.task.waiting',
    level: 'warning',
    title: 'Workflow đang chờ duyệt',
    message: 'Duyệt ảnh',
    projectId: 'proj-1',
    channels: ['telegram'],
    actionTarget: { projectId: 'proj-1', instanceId: 'inst-img-chat', nodeId: 'rev-images' },
    waitForExternal: true,
  });

  const binding = harness.actionStore.listActiveByInstance('inst-img-chat')[0];
  const slotTurns = harness.actionStore
    .listReviewTurnsByBinding(binding.actionToken)
    .filter((turn) => turn.turnType === 'image_slot');
  assert.strictEqual(slotTurns.length, 2);
  assert.strictEqual(slotTurns[1].imageRelativePath, 'img_2.png');

  // Bấm '🖼 Chỉnh ảnh này' dưới ảnh #2
  await harness.controller.handleUpdate({
    update_id: 300,
    callback_query: {
      id: 'cb-pick-img-2',
      data: `rv:img:${slotTurns[1].turnToken}`,
      message: { message_id: slotTurns[1].messageId, chat: { id: 1681666674 } },
    },
  });
  const activeAfterPick = harness.actionStore.getByToken(binding.actionToken);
  assert.strictEqual(activeAfterPick.status, 'chatting');
  assert.strictEqual(activeAfterPick.chatMode, 'image');
  assert.strictEqual(activeAfterPick.chatTargetPath, 'img_2.png');

  // Nhắn prompt chỉnh sửa ảnh #2
  const beforeBindingsCount = harness.actionStore.listActiveByInstance('inst-img-chat').length;
  await harness.controller.handleUpdate({
    update_id: 301,
    message: { message_id: 401, chat: { id: 1681666674 }, text: 'đổi bầu trời thành hoàng hôn' },
  });

  const refineCall = harness.workflowCalls.find((c) => c.op === 'refineHumanReviewImage');
  assert.ok(refineCall);
  assert.strictEqual(refineCall.params.targetRelativePath, 'img_2.png');
  assert.strictEqual(refineCall.params.prompt, 'đổi bầu trời thành hoàng hôn');
  // Không phát sinh binding chờ duyệt mới bị trùng lặp
  assert.strictEqual(harness.actionStore.listActiveByInstance('inst-img-chat').length, beforeBindingsCount);

  const revTurn = harness.actionStore
    .listReviewTurnsByBinding(binding.actionToken)
    .find((turn) => turn.turnType === 'image_revision');
  assert.ok(revTurn);
  assert.strictEqual(revTurn.imageRelativePath, 'img_2_v2.png');

  // chat_target_path tự động cập nhật sang img_2_v2.png cho câu chat tiếp theo
  assert.strictEqual(harness.actionStore.getByToken(binding.actionToken).chatTargetPath, 'img_2_v2.png');

  // Bấm '✅ Chọn & Duyệt bản này'
  await harness.controller.handleUpdate({
    update_id: 302,
    callback_query: {
      id: 'cb-approve-img-rev',
      data: `rv:use:${revTurn.turnToken}`,
      message: { message_id: revTurn.messageId, chat: { id: 1681666674 } },
    },
  });

  const selectCall = harness.workflowCalls.find((c) => c.op === 'selectHumanReviewImage');
  const approveCall = harness.workflowCalls.find((c) => c.op === 'completeUserTask');
  assert.ok(selectCall);
  assert.strictEqual(selectCall.params.relativePath, 'img_2_v2.png');
  assert.ok(approveCall);
  assert.strictEqual(approveCall.params.decision, 'approve');
  assert.strictEqual(harness.actionStore.getByToken(binding.actionToken).status, 'resolved');
});

test('Chuyển phiên chat giữa 2 thẻ và đồng bộ ngược từ Desktop khi đang ở trạng thái chatting', async (t) => {
  const { notificationService, controller, actionStore, bus, apiCalls } = await createTestHarness(t, {
    durableOverrides: {
      listWaitingActivities: (instId) => [
        {
          activityId: `rev-${instId}`,
          name: 'Duyệt nội dung',
          metadata: {
            title: `Duyệt ${instId}`,
            data: 'Nội dung gốc',
            hasConversation: true,
            conversationUid: `conv-${instId}`,
          },
        },
      ],
    },
  });

  for (const instId of ['inst-a', 'inst-b']) {
    await notificationService.notify({
      category: 'workflow',
      eventType: 'workflow.task.waiting',
      level: 'warning',
      title: `Chờ duyệt ${instId}`,
      message: 'Duyệt',
      projectId: 'proj-1',
      channels: ['telegram'],
      actionTarget: { projectId: 'proj-1', instanceId: instId, nodeId: `rev-${instId}` },
      waitForExternal: true,
    });
  }

  const bindA = actionStore.listActiveByInstance('inst-a')[0];
  const bindB = actionStore.listActiveByInstance('inst-b')[0];

  // Bật chat ở thẻ A, sau đó bấm chat ở thẻ B -> thẻ A tự quay về pending
  await controller.handleUpdate({
    update_id: 400,
    callback_query: {
      id: 'cb-chat-a',
      data: `rv:chat:${bindA.actionToken}`,
      message: { message_id: bindA.messageId, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(actionStore.getByToken(bindA.actionToken).status, 'chatting');

  await controller.handleUpdate({
    update_id: 401,
    callback_query: {
      id: 'cb-chat-b',
      data: `rv:chat:${bindB.actionToken}`,
      message: { message_id: bindB.messageId, chat: { id: 1681666674 } },
    },
  });
  assert.strictEqual(actionStore.getByToken(bindA.actionToken).status, 'pending');
  assert.strictEqual(actionStore.getByToken(bindB.actionToken).status, 'chatting');

  // Tạo 1 turn cho B rồi mô phỏng duyệt từ Desktop -> B phải resolved và gỡ nút ở turn + thẻ B
  await controller.handleUpdate({
    update_id: 402,
    message: { message_id: 501, chat: { id: 1681666674 }, text: 'chỉnh nhẹ chút' },
  });
  const turnB = actionStore.listReviewTurnsByBinding(bindB.actionToken)[0];
  assert.ok(turnB);

  bus.emit({
    type: 'workflow.node.updated',
    projectId: 'proj-1',
    entityId: 'inst-b',
    actorId: 'user-ui',
    payload: { instanceId: 'inst-b', nodeId: 'rev-inst-b', status: 'completed' },
  });

  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.strictEqual(actionStore.getByToken(bindB.actionToken).status, 'resolved');
  assert.strictEqual(actionStore.getReviewTurn(turnB.turnToken).status, 'resolved');
  assert.ok(
    apiCalls.some(
      (c) =>
        c.method === 'editMessageReplyMarkup' &&
        c.body.message_id === turnB.messageId &&
        c.body.reply_markup?.inline_keyboard?.length === 0,
    ),
  );
});

test('Live Run Timeline: gửi 1 thẻ duy nhất, edit tại chỗ qua các bước & ForEach TTS rồi chốt khi hoàn tất', async (t) => {
  let currentInstance = {
    instanceId: 'inst-timeline-1',
    projectId: 'proj-1',
    projectFlowId: 'flow-main',
    status: 'running',
    startedAt: '2026-11-27T00:00:00.000Z',
    endedAt: null,
    projectContext: { projectId: 'proj-1', projectDirectory: '/tmp/Skill Test Flow 2217' },
    metadata: {
      graph: {
        nodes: [{ id: 'n-fe', type: 'flow.for-each', data: { label: 'Lặp 5 chunks' } }],
        edges: [{ source: 'n-fe', sourceHandle: 'item', target: 'n-tts' }],
      },
      runtimeState: {},
    },
  };
  let currentActivities = [
    {
      activityId: 'n-start',
      executionId: 'inst-timeline-1:n-start',
      type: 'flow.start',
      name: 'Start',
      status: 'completed',
      startedAt: '2026-11-27T00:00:00.000Z',
      endedAt: '2026-11-27T00:00:00.030Z',
    },
    {
      activityId: 'n-split',
      executionId: 'inst-timeline-1:n-split',
      type: 'podcast.script-split',
      name: '2. Chia 5 chunks',
      status: 'running',
      startedAt: '2026-11-27T00:00:00.040Z',
    },
  ];

  const harness = await createTestHarness(t, {
    controllerOverrides: {
      timelineDebounceInitialMs: 5,
      timelineDebounceUpdateMs: 15,
    },
    durableOverrides: {
      getProjectWorkflow: () => ({ flowId: 'flow-main', name: 'Tạo Script -> Voice' }),
      getWorkflowInstance: () => currentInstance,
      listWorkflowActivityStates: () => currentActivities,
    },
  });

  // 1. Khởi tạo flow -> gửi đúng 1 tin nhắn Live Timeline kèm nút Dừng Flow
  harness.bus.emit({
    type: 'workflow.instance.created',
    projectId: 'proj-1',
    entityId: 'inst-timeline-1',
    payload: { instanceId: 'inst-timeline-1', status: 'running' },
  });

  await new Promise((resolve) => setTimeout(resolve, 35));

  const sendCalls1 = harness.apiCalls.filter((c) => c.method === 'sendMessage');
  assert.strictEqual(sendCalls1.length, 1);
  assert.match(sendCalls1[0].body.text, /Workflow đang chạy/);
  assert.match(sendCalls1[0].body.text, /Tạo Script -&gt; Voice/);
  assert.match(sendCalls1[0].body.text, /Skill Test Flow 2217/);
  assert.match(sendCalls1[0].body.text, /Start/);
  assert.ok(sendCalls1[0].body.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('wf:stop:'));

  const binding = harness.actionStore.findLatestByInstanceAndKind('inst-timeline-1', 'run_timeline');
  assert.ok(binding);
  assert.strictEqual(binding.status, 'pending');
  const cardMessageId = binding.messageId;

  // 2. Cập nhật ForEach + 1 audio chunk xong -> phải dùng editMessageText trên cùng messageId
  currentActivities = [
    ...currentActivities.slice(0, 1),
    {
      activityId: 'n-split',
      executionId: 'inst-timeline-1:n-split',
      type: 'podcast.script-split',
      name: '2. Chia 5 chunks',
      status: 'completed',
      startedAt: '2026-11-27T00:00:00.040Z',
      endedAt: '2026-11-27T00:00:00.195Z',
      output: { totalChunks: 5 },
    },
    {
      activityId: 'n-fe',
      executionId: 'inst-timeline-1:n-fe',
      type: 'flow.for-each',
      name: 'Lặp 5 chunks',
      status: 'running',
      startedAt: '2026-11-27T00:00:00.200Z',
      progress: { completed: 1, total: 5 },
      metadata: {
        iterations: [
          { index: 0, status: 'completed', duration: 68.01, asset: { fileName: 'audio1.wav' } },
          { index: 1, status: 'running' },
        ],
      },
    },
    {
      activityId: 'n-tts',
      executionId: 'inst-timeline-1:n-tts:item-0',
      type: 'podcast.tts-chunk',
      name: '3. Tạo voice chunk',
      status: 'completed',
      startedAt: '2026-11-27T00:00:00.210Z',
      endedAt: '2026-11-27T00:01:08.210Z',
      output: { audio: { fileName: 'audio1.wav', duration: 68.01 } },
    },
  ];

  harness.bus.emit({
    type: 'workflow.node.updated',
    projectId: 'proj-1',
    entityId: 'inst-timeline-1',
    payload: {
      instanceId: 'inst-timeline-1',
      nodeId: 'n-fe',
      executionId: 'inst-timeline-1:n-fe',
      status: 'running',
      progress: { completed: 1, total: 5 },
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 40));

  const editCalls1 = harness.apiCalls.filter((c) => c.method === 'editMessageText');
  assert.strictEqual(editCalls1.length, 1);
  assert.strictEqual(editCalls1[0].body.message_id, cardMessageId);
  assert.match(editCalls1[0].body.text, /1\/5 phần tử/);
  assert.match(editCalls1[0].body.text, /audio1\.wav/);
  assert.strictEqual(harness.apiCalls.filter((c) => c.method === 'sendMessage').length, 1);

  // 3. Flow hoàn tất -> edit ngay lập tức thành ✅ Workflow hoàn tất & gỡ nút
  currentInstance = {
    ...currentInstance,
    status: 'completed',
    endedAt: '2026-11-27T00:02:30.000Z',
  };
  currentActivities = currentActivities.map((a) => ({
    ...a,
    status: 'completed',
    endedAt: a.endedAt || '2026-11-27T00:02:30.000Z',
  }));

  harness.bus.emit({
    type: 'execution.completed',
    projectId: 'proj-1',
    entityId: 'inst-timeline-1',
    payload: { instanceId: 'inst-timeline-1', status: 'completed' },
  });

  await new Promise((resolve) => setTimeout(resolve, 25));

  const editCalls2 = harness.apiCalls.filter((c) => c.method === 'editMessageText');
  assert.strictEqual(editCalls2.length, 2);
  const finalEdit = editCalls2[1];
  assert.strictEqual(finalEdit.body.message_id, cardMessageId);
  assert.match(finalEdit.body.text, /Workflow hoàn tất/);
  assert.deepStrictEqual(finalEdit.body.reply_markup, { inline_keyboard: [] });
  assert.strictEqual(harness.actionStore.getByToken(binding.actionToken).status, 'resolved');
});

test('Live Run Timeline: lọc nhiễu reportProgress lặp và hỗ trợ dừng Flow bằng nút wf:stop', async (t) => {
  let instStatus = 'running';
  const workflowCallsLog = [];
  const harness = await createTestHarness(t, {
    controllerOverrides: {
      timelineDebounceInitialMs: 5,
      timelineDebounceUpdateMs: 25,
    },
    workflowOverrides: {
      async cancelWorkflow(instanceId) {
        instStatus = 'cancelled';
        workflowCallsLog.push({ op: 'cancelWorkflow', instanceId });
        return { status: 'cancelled' };
      },
    },
    durableOverrides: {
      getWorkflowInstance: () => ({
        instanceId: 'inst-timeline-2',
        projectId: 'proj-1',
        status: instStatus,
        startedAt: '2026-11-27T00:00:00.000Z',
        projectContext: { projectId: 'proj-1', projectDirectory: '/tmp/Proj Demo' },
        metadata: { graph: { nodes: [], edges: [] } },
      }),
      listWorkflowActivityStates: () => [
        {
          activityId: 'n-ai',
          executionId: 'inst-timeline-2:n-ai',
          type: 'podcast.scenario',
          name: '1a. Tạo kịch bản',
          status: instStatus === 'cancelled' ? 'failed' : 'running',
          startedAt: '2026-11-27T00:00:00.000Z',
        },
      ],
    },
  });

  // Bắn 6 event running giống nhau liên tiếp (như stream AI) -> chỉ gửi 1 tin nhắn
  for (let i = 0; i < 6; i += 1) {
    harness.bus.emit({
      type: 'workflow.node.updated',
      projectId: 'proj-1',
      entityId: 'inst-timeline-2',
      payload: {
        instanceId: 'inst-timeline-2',
        nodeId: 'n-ai',
        executionId: 'inst-timeline-2:n-ai',
        status: 'running',
        progress: { message: `chunk ${i}` },
      },
    });
  }

  await new Promise((resolve) => setTimeout(resolve, 60));

  assert.strictEqual(harness.apiCalls.filter((c) => c.method === 'sendMessage').length, 1);
  assert.strictEqual(harness.apiCalls.filter((c) => c.method === 'editMessageText').length, 0);

  const binding = harness.actionStore.findLatestByInstanceAndKind('inst-timeline-2', 'run_timeline');
  assert.ok(binding);

  // Bấm nút '⏹ Dừng Flow' ngay trên thẻ Timeline khi flow vẫn đang running
  await harness.controller.handleUpdate({
    update_id: 500,
    callback_query: {
      id: 'cb-stop-timeline',
      data: `wf:stop:${binding.actionToken}`,
      message: { message_id: binding.messageId, chat: { id: 1681666674 } },
    },
  });

  const cancelCall = workflowCallsLog.find((c) => c.op === 'cancelWorkflow');
  assert.ok(cancelCall);
  assert.strictEqual(cancelCall.instanceId, 'inst-timeline-2');
  assert.strictEqual(harness.actionStore.getByToken(binding.actionToken).status, 'resolved');
  const lastEdit = harness.apiCalls.filter((c) => c.method === 'editMessageText').pop();
  assert.ok(lastEdit);
  assert.match(lastEdit.body.text, /Workflow đã dừng/);
  assert.deepStrictEqual(lastEdit.body.reply_markup, { inline_keyboard: [] });
});

test('Live Run Timeline: tôn trọng toggle liveTimelineEnabled = false và xử lý 429 retry_after', async (t) => {
  const harnessOff = await createTestHarness(t, {
    controllerOverrides: {
      timelineDebounceInitialMs: 5,
      timelineDebounceUpdateMs: 10,
    },
    durableOverrides: {
      getWorkflowInstance: () => ({
        instanceId: 'inst-timeline-off',
        projectId: 'proj-1',
        status: 'running',
        startedAt: '2026-11-27T00:00:00.000Z',
        metadata: { graph: { nodes: [], edges: [] } },
      }),
      listWorkflowActivityStates: () => [
        {
          activityId: 'n-1',
          executionId: 'inst-timeline-off:n-1',
          type: 'flow.start',
          name: 'Start',
          status: 'completed',
        },
      ],
    },
  });

  const saved = harnessOff.settingsStore.saveSettings({
    telegram: { liveTimelineEnabled: false },
  });
  assert.strictEqual(saved.telegram.liveTimelineEnabled, false);

  harnessOff.bus.emit({
    type: 'workflow.instance.created',
    projectId: 'proj-1',
    entityId: 'inst-timeline-off',
    payload: { instanceId: 'inst-timeline-off', status: 'running' },
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.strictEqual(harnessOff.apiCalls.filter((c) => c.method === 'sendMessage').length, 0);

  // Test HTTP 429 retry_after trên editMessageText không crash
  let editAttempts = 0;
  const harness429 = await createTestHarness(t, {
    controllerOverrides: {
      timelineDebounceInitialMs: 5,
      timelineDebounceUpdateMs: 10,
    },
    fetchHandler: async ({ method }) => {
      if (method === 'editMessageText') {
        editAttempts += 1;
        if (editAttempts === 1) {
          return {
            ok: false,
            status: 429,
            async text() {
              return JSON.stringify({
                ok: false,
                error_code: 429,
                description: 'Too Many Requests: retry after 1',
                parameters: { retry_after: 1 },
              });
            },
          };
        }
      }
      return null;
    },
    durableOverrides: {
      getWorkflowInstance: () => ({
        instanceId: 'inst-429',
        projectId: 'proj-1',
        status: 'running',
        startedAt: '2026-11-27T00:00:00.000Z',
        metadata: { graph: { nodes: [], edges: [] } },
      }),
      listWorkflowActivityStates: () => [
        {
          activityId: 'n-1',
          executionId: 'inst-429:n-1',
          type: 'flow.start',
          name: editAttempts === 0 ? 'Start' : 'Step Updated',
          status: 'completed',
        },
      ],
    },
  });

  await harness429.controller.flushWorkflowTimeline('inst-429');
  // Kích hoạt lần edit bị 429 -> controller ghi nhận timelineRetryAfterUntil > Date.now()
  harness429.controller.timelineRenderHashes.delete('inst-429');
  const res429 = await harness429.controller.flushWorkflowTimeline('inst-429');
  assert.strictEqual(res429.ok, false);
  assert.strictEqual(res429.errorCode, 429);
  assert.strictEqual(res429.retryAfterSec, 1);
  assert.ok(harness429.controller.timelineRetryAfterUntil.get('inst-429') > Date.now());
});

test('Live Run Timeline Smart Re-anchor: nhường đáy khi waiting/failed, đẩy im lặng sau Human Review & Hoàn tất', async (t) => {
  let instStatus = 'running';
  let step2Status = 'running';
  let step3Status = null;

  const harness = await createTestHarness(t, {
    controllerOverrides: {
      timelineDebounceInitialMs: 5,
      timelineDebounceUpdateMs: 10,
      timelineReanchorCooldownMs: 50,
      timelineCompletedWaitMs: 300,
    },
    durableOverrides: {
      getWorkflowInstance: () => ({
        instanceId: 'inst-reanchor-1',
        projectId: 'proj-1',
        status: instStatus,
        startedAt: '2026-11-27T00:00:00.000Z',
        endedAt: instStatus === 'completed' || instStatus === 'failed' ? '2026-11-27T00:02:00.000Z' : null,
        metadata: { flowName: 'Flow Smart Re-anchor', graph: { nodes: [], edges: [] } },
      }),
      listWaitingActivities: () =>
        instStatus === 'waiting'
          ? [
              {
                activityId: 'n-review',
                executionId: 'inst-reanchor-1:n-review',
                type: 'flow.human-review',
                name: 'Duyệt kịch bản',
                status: 'waiting',
                metadata: { title: 'Duyệt kịch bản tập 1', data: 'Nội dung cần duyệt ngắn gọn' },
              },
            ]
          : [],
      listWorkflowActivityStates: () => {
        const list = [
          {
            activityId: 'n-start',
            executionId: 'inst-reanchor-1:n-start',
            type: 'flow.start',
            name: 'Start',
            status: 'completed',
            startedAt: '2026-11-27T00:00:00.000Z',
            endedAt: '2026-11-27T00:00:01.000Z',
          },
          {
            activityId: 'n-review',
            executionId: 'inst-reanchor-1:n-review',
            type: 'flow.human-review',
            name: 'Duyệt kịch bản',
            status: step2Status,
            startedAt: '2026-11-27T00:00:02.000Z',
            ...(step2Status === 'completed' ? { endedAt: '2026-11-27T00:00:30.000Z' } : {}),
          },
        ];
        if (step3Status) {
          list.push({
            activityId: 'n-tts',
            executionId: 'inst-reanchor-1:n-tts',
            type: 'podcast.tts-chunk',
            name: 'Tạo Audio',
            status: step3Status,
            startedAt: '2026-11-27T00:00:31.000Z',
            ...(step3Status === 'completed' ? { endedAt: '2026-11-27T00:01:30.000Z' } : {}),
          });
        }
        return list;
      },
    },
  });

  // Wire NotificationService giống electron/main.cjs
  harness.notificationService.attachDomainEventBus(harness.bus);

  // 1. Khởi chạy -> gửi Live Card đầu tiên (message_id = 101)
  await harness.controller.flushWorkflowTimeline('inst-reanchor-1');
  const firstBinding = harness.actionStore.findLatestByInstanceAndKind('inst-reanchor-1', 'run_timeline');
  const initialMsgId = firstBinding.messageId;
  assert.strictEqual(initialMsgId, 101);

  // 2. Chuyển sang Human Review (waiting) -> NotificationService gửi thẻ Human Review (message_id = 102)
  instStatus = 'waiting';
  step2Status = 'waiting';
  harness.bus.emit({
    type: 'workflow.task.waiting',
    projectId: 'proj-1',
    entityId: 'inst-reanchor-1',
    payload: { instanceId: 'inst-reanchor-1', nodeId: 'n-review' },
  });
  await new Promise((resolve) => setTimeout(resolve, 40));

  // Lúc đang waiting: Live Card PHẢI nhường đáy (chỉ edit in-place msg 101, không re-anchor đè xuống dưới Human Review 102)
  const afterWaitBinding = harness.actionStore.findLatestByInstanceAndKind('inst-reanchor-1', 'run_timeline');
  assert.strictEqual(afterWaitBinding.messageId, initialMsgId);
  assert.strictEqual(harness.apiCalls.filter((c) => c.method === 'deleteMessage').length, 0);

  // 3. Sau khi duyệt xong -> workflow thoát waiting sang running bước TTS -> tự đẩy Live Card xuống đáy im lặng & xóa msg 101
  instStatus = 'running';
  step2Status = 'completed';
  step3Status = 'running';
  harness.bus.emit({
    type: 'workflow.node.updated',
    projectId: 'proj-1',
    entityId: 'inst-reanchor-1',
    payload: { instanceId: 'inst-reanchor-1', nodeId: 'n-tts', status: 'running' },
  });
  await new Promise((resolve) => setTimeout(resolve, 40));

  const reanchoredBinding = harness.actionStore.findLatestByInstanceAndKind('inst-reanchor-1', 'run_timeline');
  assert.ok(reanchoredBinding.messageId > initialMsgId);
  const reanchorSendCall = harness.apiCalls.filter((c) => c.method === 'sendMessage').pop();
  assert.strictEqual(reanchorSendCall.body.disable_notification, true);
  assert.match(reanchorSendCall.body.text, /Tạo Audio/);
  const delCalls1 = harness.apiCalls.filter((c) => c.method === 'deleteMessage');
  assert.strictEqual(delCalls1.length, 1);
  assert.strictEqual(delCalls1[0].body.message_id, initialMsgId);

  // 4. User nhắn tin rảnh (chưa đổi hash) -> Live Card KHÔNG được nhảy cắt ngang
  const sendCountBeforeChat = harness.apiCalls.filter((c) => c.method === 'sendMessage').length;
  await harness.controller.handleUpdate({
    update_id: 901,
    message: { message_id: reanchoredBinding.messageId + 1, chat: { id: 1681666674 }, text: '/unknown_chat_noise' },
  });
  await harness.controller.flushWorkflowTimeline('inst-reanchor-1');
  assert.strictEqual(
    harness.apiCalls.filter((c) => c.method === 'sendMessage').length,
    sendCountBeforeChat,
  );

  // 5. Khi Workflow Hoàn tất -> Notification "Workflow hoàn tất" gửi trước, sau đó Live Card kết thúc tự đẩy xuống đáy
  instStatus = 'completed';
  step3Status = 'completed';
  harness.bus.emit({
    type: 'execution.completed',
    projectId: 'proj-1',
    entityId: 'inst-reanchor-1',
    payload: { instanceId: 'inst-reanchor-1', status: 'completed' },
  });
  await new Promise((resolve) => setTimeout(resolve, 80));

  const sendMessages = harness.apiCalls.filter((c) => c.method === 'sendMessage');
  const lastTwoSends = sendMessages.slice(-2);
  assert.match(lastTwoSends[0].body.text, /Workflow hoàn tất/);
  assert.match(lastTwoSends[1].body.text, /Tiến độ: <b>3\/3<\/b>/);
  assert.strictEqual(lastTwoSends[1].body.disable_notification, true);
  assert.strictEqual(harness.apiCalls.filter((c) => c.method === 'deleteMessage').length, 2);
});

test('Live Run Timeline: fallback gỡ nút khi deleteMessage cũ bị lỗi >48h, không đè lên execution.failed, và chống ping-pong 2 flow', async (t) => {
  let deleteCalls = 0;
  let flowStatusA = 'running';
  let stepA = 'Step A1';
  let stepB = 'Step B1';

  const harness = await createTestHarness(t, {
    controllerOverrides: {
      timelineDebounceInitialMs: 5,
      timelineDebounceUpdateMs: 10,
      timelineReanchorCooldownMs: 60000, // Cooldown dài để test chống nhảy khi chưa hết cooldown
    },
    fetchHandler: async ({ method }) => {
      if (method === 'deleteMessage') {
        deleteCalls += 1;
        if (deleteCalls === 1) {
          return {
            ok: false,
            status: 400,
            async text() {
              return JSON.stringify({
                ok: false,
                error_code: 400,
                description: "Bad Request: message can't be deleted",
              });
            },
          };
        }
      }
      return null;
    },
    durableOverrides: {
      getWorkflowInstance: (id) => ({
        instanceId: id,
        projectId: 'proj-1',
        status: id === 'inst-a' ? flowStatusA : 'running',
        startedAt: '2026-11-27T00:00:00.000Z',
        metadata: { flowName: id, graph: { nodes: [], edges: [] } },
      }),
      listWorkflowActivityStates: (id) => [
        {
          activityId: 'n-1',
          executionId: `${id}:n-1`,
          type: 'flow.start',
          name: id === 'inst-a' ? stepA : stepB,
          status: id === 'inst-a' && flowStatusA === 'failed' ? 'failed' : 'running',
        },
      ],
    },
  });
  harness.notificationService.attachDomainEventBus(harness.bus);

  // Gửi Flow A (msg 101) rồi Flow B (msg 102) -> Flow B là timeline, KHÔNG được đánh dấu chôn Flow A
  await harness.controller.flushWorkflowTimeline('inst-a');
  await harness.controller.flushWorkflowTimeline('inst-b');
  const sendCountAfterTwoFlows = harness.apiCalls.filter((c) => c.method === 'sendMessage').length;
  assert.strictEqual(sendCountAfterTwoFlows, 2);

  // Flow A đổi bước -> vì Flow B là run_timeline (không phải non-timeline), Flow A edit tại chỗ chứ không ping-pong!
  stepA = 'Step A2';
  await harness.controller.flushWorkflowTimeline('inst-a');
  assert.strictEqual(harness.apiCalls.filter((c) => c.method === 'sendMessage').length, 2);
  assert.strictEqual(harness.apiCalls.filter((c) => c.method === 'editMessageText').length, 1);

  // Có tin nhắn user chen vào (non-timeline) -> Flow A đổi bước nữa -> re-anchor, deleteMessage lỗi -> fallback gỡ nút ở msg 101
  await harness.controller.handleUpdate({
    update_id: 950,
    message: { message_id: 500, chat: { id: 1681666674 }, text: '/unknown_noise' },
  });
  stepA = 'Step A3';
  await harness.controller.flushWorkflowTimeline('inst-a');
  const stripMarkupCall = harness.apiCalls.find(
    (c) => c.method === 'editMessageReplyMarkup' && c.body.message_id === 101,
  );
  assert.ok(stripMarkupCall);
  assert.deepStrictEqual(stripMarkupCall.body.reply_markup, { inline_keyboard: [] });

  // Khi Flow A gặp lỗi (execution.failed) -> nhường đáy cho thẻ Lỗi (không re-anchor đè lên thẻ Lỗi)
  const bindingBeforeFail = harness.actionStore.findLatestByInstanceAndKind('inst-a', 'run_timeline');
  flowStatusA = 'failed';
  harness.bus.emit({
    type: 'execution.failed',
    projectId: 'proj-1',
    entityId: 'inst-a',
    payload: { instanceId: 'inst-a', error: 'Boom' },
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  const bindingAfterFail = harness.actionStore.findLatestByInstanceAndKind('inst-a', 'run_timeline');
  assert.strictEqual(bindingAfterFail.messageId, bindingBeforeFail.messageId);
});

test('Live Run Timeline: giải mã đúng tên workflow & projectId khi instance theo cấu trúc mapWorkflowInstance thật', async (t) => {
  const getProjectWorkflowCalls = [];
  let returnFlowRecord = { flowId: 'pflow-dich-srt', name: 'Dịch SRT (Final)' };
  let currentMetadata = {
    flowName: 'Dịch SRT (Snapshot)',
    graph: { nodes: [], edges: [] },
  };

  const harness = await createTestHarness(t, {
    durableOverrides: {
      getProjectWorkflow: (projectId, flowId) => {
        getProjectWorkflowCalls.push({ projectId, flowId });
        return returnFlowRecord;
      },
      getWorkflowInstance: (id) => ({
        instanceId: id,
        projectContext: {
          projectId: 'proj-real-1',
          projectDirectory: '/tmp/test5',
        },
        projectFlowId: 'pflow-dich-srt',
        status: id === 'inst-real-2' ? 'completed' : 'running',
        startedAt: '2026-12-04T00:00:00.000Z',
        endedAt: id === 'inst-real-2' ? '2026-12-04T00:01:00.000Z' : null,
        metadata: currentMetadata,
      }),
      listWorkflowActivityStates: (id) => [
        {
          activityId: 'n-start',
          executionId: `${id}:n-start`,
          type: 'flow.start',
          name: 'Start',
          status: 'completed',
          startedAt: '2026-12-04T00:00:00.000Z',
          endedAt: '2026-12-04T00:00:00.050Z',
        },
      ],
    },
  });

  // 1. Instance thật không có instance.projectId ở top-level -> vẫn phải tra được getProjectWorkflow và gắn projectId vào actionStore
  await harness.controller.flushWorkflowTimeline('inst-real-1');

  assert.deepStrictEqual(getProjectWorkflowCalls, [
    { projectId: 'proj-real-1', flowId: 'pflow-dich-srt' },
  ]);
  const sendCalls = harness.apiCalls.filter((c) => c.method === 'sendMessage');
  assert.strictEqual(sendCalls.length, 1);
  assert.match(sendCalls[0].body.text, /🎬 <b>Dịch SRT \(Final\)<\/b> · 📁 <i>test5<\/i>/);

  const binding = harness.actionStore.findLatestByInstanceAndKind('inst-real-1', 'run_timeline');
  assert.ok(binding);
  assert.strictEqual(binding.projectId, 'proj-real-1');

  // 2. Fallback sang metadata.flowName khi flow tab đã bị xóa (getProjectWorkflow trả về null)
  returnFlowRecord = null;
  await harness.controller.flushWorkflowTimeline('inst-real-2');
  const sendCalls2 = harness.apiCalls.filter((c) => c.method === 'sendMessage');
  assert.strictEqual(sendCalls2.length, 2);
  assert.match(sendCalls2[1].body.text, /🎬 <b>Dịch SRT \(Snapshot\)<\/b> · 📁 <i>test5<\/i>/);
});
