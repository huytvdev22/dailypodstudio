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

async function createTestHarness(t, { fetchHandler = null, workflowOverrides = {}, durableOverrides = {} } = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-tg-bot-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const dbPath = path.join(tempRoot, 'runtime.sqlite');
  const database = new DurableExecutionDatabase({
    databasePath: dbPath,
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => database.close());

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
    ...workflowOverrides,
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
    durableExecutionStore,
    domainEventBus: bus,
    pollTimeoutSec: 1,
    logger: { info() {}, warn() {}, error() {} },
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
  t.after(() => reopenedDb.close());

  const reopenedStore = new TelegramActionStore({ database: reopenedDb });
  const persisted = reopenedStore.getByToken(created.actionToken);
  assert.strictEqual(persisted.messageId, 777);
  assert.strictEqual(persisted.status, 'resolved');
  assert.strictEqual(persisted.resolutionLabel, '✅ Đã phê duyệt');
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

  assert.ok(harnessImg.apiCalls.some((c) => c.method === 'sendMediaGroup'));
  assert.ok(harnessImg.apiCalls.some((c) => c.method === 'sendMessage' && c.body.reply_markup));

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
