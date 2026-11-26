'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  CURRENT_SCHEMA_VERSION,
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { NotificationStore } = require('../../electron/notifications/notification-store.cjs');
const {
  NotificationSettingsStore,
} = require('../../electron/notifications/notification-settings-store.cjs');
const { NotificationService } = require('../../electron/notifications/notification-service.cjs');

test('NotificationStore: CRUD, unreadCount, markRead/markAllRead và auto-prune', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-notif-store-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const database = new DurableExecutionDatabase({
    databasePath: path.join(tempRoot, 'runtime.sqlite'),
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => database.close());

  assert.strictEqual(database.getSchemaVersion(), CURRENT_SCHEMA_VERSION);

  const store = new NotificationStore({ database, maxRecords: 20 });

  for (let i = 1; i <= 25; i += 1) {
    store.insert({
      category: 'workflow',
      level: i % 2 === 0 ? 'success' : 'info',
      title: `Thông báo #${i}`,
      message: `Nội dung ${i}`,
      projectId: i <= 10 ? 'proj-a' : 'proj-b',
      createdAt: new Date(Date.now() + i * 1000).toISOString(),
    });
  }

  const listAll = store.list({ limit: 50 });
  assert.strictEqual(listAll.total, 20);
  assert.strictEqual(listAll.unreadCount, 20);
  assert.strictEqual(listAll.items[0].title, 'Thông báo #25');

  const firstId = listAll.items[0].id;
  const marked = store.markRead(firstId);
  assert.ok(marked.readAt);
  assert.strictEqual(store.countUnread(), 19);

  const unreadList = store.list({ unreadOnly: true, limit: 50 });
  assert.strictEqual(unreadList.items.length, 19);

  const markAllRes = store.markAllRead({ projectId: 'proj-b' });
  assert.strictEqual(markAllRes.unreadCount, 5);

  assert.strictEqual(store.deleteById(firstId), true);
  assert.strictEqual(store.getById(firstId), null);

  store.clearAll({ onlyRead: true });
  const afterClearRead = store.list({ limit: 50 });
  assert.strictEqual(afterClearRead.total, 5);
});

test('NotificationSettingsStore: mã hóa safeStorage, masking secret và giữ token cũ khi patch trống', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-notif-settings-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str) => Buffer.from(`ENC:${str}`, 'utf8'),
    decryptString: (buf) => {
      const s = buf.toString('utf8');
      if (!s.startsWith('ENC:')) throw new Error('Bad cipher');
      return s.slice(4);
    },
  };

  const settingsStore = new NotificationSettingsStore(tempRoot, {
    safeStorage: fakeSafeStorage,
  });

  const savedPublic = settingsStore.saveSettings({
    telegram: {
      enabled: true,
      botToken: '123456:SECRET_TOKEN_9876',
      chatId: '-100555666',
    },
    webhook: {
      enabled: true,
      url: 'https://example.com/hook',
      headers: {
        Authorization: 'Bearer super-secret-key',
      },
    },
  });

  assert.strictEqual(savedPublic.secureStorageAvailable, true);
  assert.strictEqual(savedPublic.telegram.hasBotToken, true);
  assert.strictEqual(savedPublic.telegram.botTokenMasked, '••••9876');
  assert.strictEqual(savedPublic.telegram.botToken, undefined);
  assert.strictEqual(savedPublic.webhook.hasHeaders, true);
  assert.strictEqual(savedPublic.webhook.headersMasked.Authorization, '••••-key');

  // File JSON lưu trên đĩa không được chứa plaintext secret
  const rawFile = fs.readFileSync(
    path.join(tempRoot, 'notification-settings.json'),
    'utf8',
  );
  assert.ok(!rawFile.includes('SECRET_TOKEN_9876'));
  assert.ok(!rawFile.includes('super-secret-key'));
  assert.ok(rawFile.includes('enc:v1:'));

  // Reload từ đĩa và lưu patch có masked string -> vẫn giữ nguyên secret thật
  const reloadedStore = new NotificationSettingsStore(tempRoot, {
    safeStorage: fakeSafeStorage,
  });
  reloadedStore.saveSettings({
    telegram: {
      enabled: true,
      botToken: '••••9876',
      chatId: '-100999',
    },
  });
  const internal = reloadedStore.getInternalSettings();
  assert.strictEqual(internal.telegram.botToken, '123456:SECRET_TOKEN_9876');
  assert.strictEqual(internal.telegram.chatId, '-100999');
  assert.strictEqual(internal.webhook.headers.Authorization, 'Bearer super-secret-key');

  // clearBotToken xóa sạch token
  const afterClear = reloadedStore.saveSettings({
    telegram: { clearBotToken: true },
  });
  assert.strictEqual(afterClear.telegram.hasBotToken, false);
  assert.strictEqual(reloadedStore.getInternalSettings().telegram.botToken, '');
});

test('NotificationService: DomainEventBus auto-trigger, không lặp vô hạn, Dedupe, DND, Focus & Adapters', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-notif-svc-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const database = new DurableExecutionDatabase({
    databasePath: path.join(tempRoot, 'runtime.sqlite'),
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => database.close());

  const store = new NotificationStore({ database });
  const settingsStore = new NotificationSettingsStore(tempRoot);
  const eventBus = new DomainEventBus({
    logger: { info() {}, warn() {}, error() {} },
  });

  const busEvents = [];
  eventBus.subscribe((evt) => busEvents.push(evt));

  const osShown = [];
  let clickCallback = null;
  class MockOsNotification {
    static isSupported() {
      return true;
    }
    constructor(opts) {
      this.opts = opts;
    }
    on(evt, cb) {
      if (evt === 'click') clickCallback = cb;
    }
    show() {
      osShown.push(this.opts);
    }
  }

  const fetchCalls = [];
  const mockFetch = async (url, init) => {
    fetchCalls.push({ url, init, body: JSON.parse(init.body) });
    if (String(url).includes('api.telegram.org')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ ok: true, result: { message_id: 101 } });
        },
      };
    }
    return {
      ok: true,
      status: 204,
      async text() {
        return '';
      },
    };
  };

  let windowFocused = false;
  let windowShownCount = 0;
  let navigateTargets = [];
  const dockBadges = [];

  const mockWindow = {
    isDestroyed: () => false,
    isFocused: () => windowFocused,
    isMinimized: () => false,
    show: () => {
      windowShownCount += 1;
    },
    focus: () => {},
  };

  const service = new NotificationService({
    store,
    settingsStore,
    domainEventBus: eventBus,
    projectManager: {
      getActiveProject: () => ({ id: 'proj-1', name: 'Tập 99' }),
    },
    app: {
      dock: {
        setBadge: (text) => dockBadges.push(text),
      },
    },
    NotificationClass: MockOsNotification,
    getMainWindow: () => mockWindow,
    fetchImpl: mockFetch,
    onNotificationClicked: (notif) => navigateTargets.push(notif.actionTarget),
    logger: { info() {}, warn() {}, error() {} },
  });

  service.saveSettings({
    telegram: {
      enabled: true,
      botToken: '999:ABC',
      chatId: '42',
    },
    webhook: {
      enabled: true,
      url: 'https://hooks.example.com/notify',
      headers: { 'X-Custom': 'val1' },
    },
  });

  service.attachDomainEventBus(eventBus);

  // 1. Gửi trực tiếp với waitForExternal -> gọi đủ 4 kênh + cập nhật dock badge
  const directRes = await service.notify({
    title: 'Hoàn tất render',
    message: 'Đã xuất xong tập 99',
    level: 'success',
    projectId: 'proj-1',
    channels: ['in-app', 'os', 'telegram', 'webhook'],
    dedupeKey: 'render-99',
    waitForExternal: true,
  });

  assert.strictEqual(directRes.anyDelivered, true);
  assert.strictEqual(directRes.failedChannels.length, 0);
  assert.strictEqual(osShown.length, 1);
  assert.strictEqual(fetchCalls.length, 2);
  assert.strictEqual(fetchCalls[0].body.chat_id, '42');
  assert.strictEqual(fetchCalls[1].init.headers['X-Custom'], 'val1');
  assert.strictEqual(dockBadges[dockBadges.length - 1], '1');

  // 2. Dedupe chặn gửi trùng trong cửa sổ dedupeWindowMs
  const dupRes = await service.notify({
    title: 'Hoàn tất render',
    message: 'Lặp lại',
    dedupeKey: 'render-99',
    channels: ['in-app', 'os'],
  });
  assert.strictEqual(dupRes.deduplicated, true);
  assert.strictEqual(osShown.length, 1);

  // 3. Click OS notification -> đánh dấu đã đọc + focus window + emit navigate target
  assert.ok(typeof clickCallback === 'function');
  clickCallback();
  assert.strictEqual(windowShownCount, 1);
  assert.strictEqual(navigateTargets.length, 1);
  assert.strictEqual(navigateTargets[0].projectId, 'proj-1');
  assert.strictEqual(store.countUnread(), 0);

  // 4. DomainEventBus auto-trigger: workflow.task.waiting (bật mặc định), conversation.turn.finished (tắt mặc định)
  eventBus.emit({
    type: 'workflow.task.waiting',
    projectId: 'proj-1',
    entityId: 'inst-1',
    payload: { instanceId: 'inst-1', nodeId: 'review-1' },
  });
  eventBus.emit({
    type: 'conversation.turn.finished',
    projectId: 'proj-1',
    entityId: 'conv-1',
    payload: { conversationUid: 'conv-1' },
  });
  // execution.failed với status cancelled không được bắn báo lỗi
  eventBus.emit({
    type: 'execution.failed',
    projectId: 'proj-1',
    entityId: 'inst-2',
    payload: { instanceId: 'inst-2', status: 'cancelled', error: 'User cancelled' },
  });

  await new Promise((r) => setTimeout(r, 80));
  const afterBus = service.listNotifications({ limit: 20 });
  assert.strictEqual(afterBus.total, 2);
  assert.strictEqual(afterBus.items[0].eventType, 'workflow.task.waiting');

  // 5. onlyWhenUnfocused = true + window đang focus -> bỏ qua OS notification
  service.saveSettings({ os: { onlyWhenUnfocused: true } });
  windowFocused = true;
  const focusedRes = await service.notify({
    title: 'Đang focus',
    message: 'Không hiện OS pop-up',
    channels: ['in-app', 'os'],
  });
  assert.strictEqual(focusedRes.deliveryResults.os.status, 'skipped');

  // 6. Do Not Disturb -> chặn cả OS & Telegram, vẫn lưu SQLite
  service.setDoNotDisturb(true);
  const dndRes = await service.notify({
    title: 'Trong giờ DND',
    message: 'Chỉ lưu lịch sử',
    channels: ['in-app', 'os', 'telegram'],
    waitForExternal: true,
  });
  assert.strictEqual(dndRes.deliveryResults.os.status, 'skipped');
  assert.strictEqual(dndRes.deliveryResults.telegram.status, 'skipped');
  assert.ok(dndRes.id);

  // 7. Đảm bảo không tạo vòng lặp vô hạn trên DomainEventBus
  const createdEvents = busEvents.filter((e) => e.type === 'notification.created');
  assert.strictEqual(createdEvents.length, 4);
});
