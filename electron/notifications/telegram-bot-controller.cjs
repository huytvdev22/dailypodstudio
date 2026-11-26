'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { escapeTelegramHtml } = require('./channel-adapters.cjs');

const INLINE_TEXT_MAX_CHARS = 2500;
const EXCERPT_CHARS = 1200;
const DEFAULT_REJECT_FEEDBACK = 'Cần chỉnh sửa lại nội dung.';
const BACKOFF_STEPS_MS = Object.freeze([2000, 5000, 15000, 30000]);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.flac', '.aac']);
const MEDIA_CONTAINER_KEYS = ['image', 'audio', 'asset', 'data', 'items', 'approved'];

function formatShortTime(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resolveExistingMediaPath(candidate, projectDirectory, allowedExtensions) {
  if (!candidate || typeof candidate !== 'object') return null;

  const tryPaths = [];
  if (typeof candidate.filePath === 'string' && candidate.filePath.trim()) {
    tryPaths.push(candidate.filePath.trim());
  }
  if (typeof candidate.relativePath === 'string' && candidate.relativePath.trim() && projectDirectory) {
    tryPaths.push(path.join(projectDirectory, candidate.relativePath.trim()));
  }
  if (typeof candidate.path === 'string' && candidate.path.trim()) {
    const raw = candidate.path.trim();
    tryPaths.push(path.isAbsolute(raw) ? raw : (projectDirectory ? path.join(projectDirectory, raw) : raw));
  }

  for (const p of tryPaths) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        const ext = path.extname(p).toLowerCase();
        if (allowedExtensions.has(ext)) {
          return p;
        }
      }
    } catch {
      // Bỏ qua đường dẫn không truy cập được.
    }
  }
  return null;
}

function collectMediaPathsFromWaitingActivity(waitingActivity, projectDirectory, allowedExtensions, { checkImageRevisions = false } = {}) {
  const found = [];
  const seen = new Set();
  const addPath = (p) => {
    if (p && !seen.has(p)) {
      seen.add(p);
      found.push(p);
    }
  };

  const meta = waitingActivity?.metadata || {};
  if (checkImageRevisions && Array.isArray(meta.imageRevisions)) {
    for (const rev of meta.imageRevisions) {
      addPath(resolveExistingMediaPath(rev?.asset || rev, projectDirectory, allowedExtensions));
    }
  }

  const walk = (value, depth = 0) => {
    if (depth > 4 || value === null || value === undefined) return;
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, depth + 1);
      }
      return;
    }
    if (isPlainObject(value)) {
      const resolved = resolveExistingMediaPath(value, projectDirectory, allowedExtensions);
      if (resolved) {
        addPath(resolved);
        return;
      }
      for (const key of MEDIA_CONTAINER_KEYS) {
        if (key in value) {
          walk(value[key], depth + 1);
        }
      }
    }
  };

  if (found.length === 0 && meta.data !== undefined) {
    walk(meta.data, 0);
  }
  return found;
}

function collectImagePathsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectMediaPathsFromWaitingActivity(waitingActivity, projectDirectory, IMAGE_EXTENSIONS, {
    checkImageRevisions: true,
  });
}

function collectAudioPathsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectMediaPathsFromWaitingActivity(waitingActivity, projectDirectory, AUDIO_EXTENSIONS);
}

function serializeReviewDataForPreview(data) {
  if (data === null || data === undefined) {
    return { text: '', isJson: false };
  }
  if (typeof data === 'string') {
    return { text: data.trim(), isJson: false };
  }
  try {
    return { text: JSON.stringify(data, null, 2), isJson: true };
  } catch {
    return { text: String(data), isJson: false };
  }
}

function buildHumanReviewKeyboard(actionToken, { awaitingFeedback = false } = {}) {
  if (awaitingFeedback) {
    return {
      inline_keyboard: [
        [
          { text: '❌ Dùng lý do mặc định', callback_data: `rv:fb_def:${actionToken}` },
          { text: '↩️ Quay lại', callback_data: `rv:fb_can:${actionToken}` },
        ],
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: '✅ Phê duyệt', callback_data: `rv:ok:${actionToken}` },
        { text: '❌ Từ chối nhanh', callback_data: `rv:rej:${actionToken}` },
      ],
      [{ text: '✏️ Từ chối kèm góp ý', callback_data: `rv:fb:${actionToken}` }],
    ],
  };
}

function buildWorkflowFailedKeyboard(actionToken, { forEachNodeId = null, failedIndices = [], nodeId = null } = {}) {
  if (forEachNodeId && failedIndices.length > 0) {
    return {
      inline_keyboard: [
        [
          {
            text: `🔄 Thử lại phần tử lỗi (${failedIndices.length})`,
            callback_data: `rt:iter:${actionToken}`,
          },
        ],
        [
          { text: '🔁 Chạy lại cả block', callback_data: `rt:node:${actionToken}` },
          { text: '⏹ Hủy', callback_data: `wf:stop:${actionToken}` },
        ],
      ],
    };
  }

  if (nodeId) {
    return {
      inline_keyboard: [
        [
          { text: '🔄 Thử lại bước lỗi', callback_data: `rt:node:${actionToken}` },
          { text: '⏹ Hủy', callback_data: `wf:stop:${actionToken}` },
        ],
      ],
    };
  }

  return {
    inline_keyboard: [[{ text: '⏹ Đóng thông báo', callback_data: `wf:stop:${actionToken}` }]],
  };
}

function parseCallbackData(raw) {
  const value = String(raw || '').trim();
  const parts = value.split(':');
  if (parts.length !== 3) return null;
  const [group, action, token] = parts;
  if (!group || !action || !token) return null;
  return { group, action, token };
}

function extractFailureContext(durableExecutionStore, instanceId) {
  if (!durableExecutionStore || !instanceId) {
    return { nodeId: null, nodeName: null, forEachNodeId: null, failedIndices: [], totalItems: 0 };
  }

  const instance = durableExecutionStore.getWorkflowInstance(instanceId);
  const runtimeState = instance?.metadata?.runtimeState || {};
  const graph = instance?.metadata?.graph || {};
  const nodeNameById = new Map(
    (Array.isArray(graph.nodes) ? graph.nodes : []).map((n) => [
      n.id,
      String(n.data?.label || n.data?.title || n.type || n.id),
    ]),
  );

  // 1. Ưu tiên kiểm tra lỗi trong các vòng lặp ForEach để chỉ chạy lại đúng phần tử lỗi.
  const forEachStates = runtimeState.forEachStates || {};
  for (const [feNodeId, feState] of Object.entries(forEachStates)) {
    const iterItems = Array.isArray(feState?.iterationItems) ? feState.iterationItems : [];
    const failedIndices = iterItems
      .filter((it) => it && it.status === 'failed' && Number.isInteger(Number(it.index)))
      .map((it) => Number(it.index))
      .sort((a, b) => a - b);
    if (failedIndices.length > 0) {
      return {
        nodeId: feNodeId,
        nodeName: nodeNameById.get(feNodeId) || feNodeId,
        forEachNodeId: feNodeId,
        failedIndices,
        totalItems: Array.isArray(feState?.items) ? feState.items.length : iterItems.length,
      };
    }
  }

  // 2. Fallback: tìm node thường gần nhất có status === 'failed'.
  const states = durableExecutionStore.listWorkflowActivityStates(instanceId) || [];
  const failedActivities = states
    .filter((st) => st && st.status === 'failed' && st.activityId)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  if (failedActivities.length > 0) {
    const latest = failedActivities[0];
    return {
      nodeId: latest.activityId,
      nodeName: latest.name || nodeNameById.get(latest.activityId) || latest.activityId,
      forEachNodeId: null,
      failedIndices: [],
      totalItems: 0,
    };
  }

  return { nodeId: null, nodeName: null, forEachNodeId: null, failedIndices: [], totalItems: 0 };
}

/**
 * Bộ điều khiển Telegram 2 chiều chạy trong Electron Main:
 * - Long Polling `getUpdates` (timeout=25s) có backoff & xử lý 409 Conflict.
 * - Gửi thông báo Human Review (preview ảnh/text/file + nút duyệt/từ chối/góp ý) và Workflow Failed (retry thông minh).
 * - Nhận callback_query / ForceReply từ đúng `chatId` đã cấu hình và gọi thẳng `WorkflowService`.
 * - Đồng bộ ngược (Sync-back): tự gỡ nút cũ trên Telegram khi workflow được xử lý từ Desktop UI hoặc MCP.
 */
class TelegramBotController {
  constructor({
    telegramAdapter,
    actionStore,
    settingsStore,
    workflowService,
    durableExecutionStore,
    domainEventBus = null,
    pollTimeoutSec = 25,
    logger = console,
  }) {
    if (!telegramAdapter) throw new Error('TelegramBotController yêu cầu TelegramChannelAdapter.');
    if (!actionStore) throw new Error('TelegramBotController yêu cầu TelegramActionStore.');
    if (!settingsStore) throw new Error('TelegramBotController yêu cầu NotificationSettingsStore.');
    if (!workflowService) throw new Error('TelegramBotController yêu cầu WorkflowService.');

    this.telegramAdapter = telegramAdapter;
    this.actionStore = actionStore;
    this.settingsStore = settingsStore;
    this.workflowService = workflowService;
    this.durableExecutionStore = durableExecutionStore;
    this.domainEventBus = domainEventBus;
    this.pollTimeoutSec = pollTimeoutSec;
    this.logger = logger;

    this.running = false;
    this.loopToken = 0;
    this.currentAbortController = null;
    this.backoffTimer = null;
    this.updateOffset = 0;
    this.consecutiveErrors = 0;
    this.activeConfigKey = '';
    this.unsubscribeBus = null;
    this.retryingBatchInstances = new Set();

    this.status = {
      state: 'stopped',
      lastPollAt: null,
      lastError: null,
      updatedAt: new Date().toISOString(),
    };
  }

  getStatus() {
    return { ...this.status };
  }

  updateStatus(patch = {}) {
    const next = {
      ...this.status,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const changed =
      next.state !== this.status.state ||
      next.lastError !== this.status.lastError;
    this.status = next;

    if (changed) {
      this.domainEventBus?.emit?.({
        type: 'telegram.polling.status',
        origin: 'system',
        actorId: 'telegram-bot',
        payload: { status: this.getStatus() },
      });
    }
  }

  getActiveCredentials() {
    const settings = this.settingsStore.getInternalSettings();
    const enabled = Boolean(
      settings.enabled &&
        settings.telegram?.enabled &&
        settings.telegram?.interactiveEnabled !== false,
    );
    const botToken = String(settings.telegram?.botToken || '').trim();
    const chatId = String(settings.telegram?.chatId || '').trim();
    return {
      enabled,
      botToken,
      chatId,
      ready: Boolean(enabled && botToken && chatId),
      settings,
    };
  }

  attachDomainEventBus(domainEventBus) {
    if (!domainEventBus || typeof domainEventBus.subscribe !== 'function') {
      return () => {};
    }
    this.domainEventBus = domainEventBus;
    this.unsubscribeBus?.();
    this.unsubscribeBus = domainEventBus.subscribe((event) => {
      this.handleDomainEvent(event);
    });
    return this.unsubscribeBus;
  }

  handleDomainEvent(event) {
    if (!event || !event.type) return;

    if (event.type === 'notification.settings.changed') {
      this.reconfigure();
      return;
    }

    // Đồng bộ ngược: khi workflow được xử lý từ Desktop UI hoặc MCP -> tự gỡ nút cũ trên Telegram.
    const instanceId = event.payload?.instanceId || event.entityId || null;
    if (!instanceId) return;

    if (event.type === 'workflow.node.updated') {
      const nodeId = event.payload?.nodeId || null;
      const nodeStatus = String(event.payload?.status || '');
      if (nodeId && nodeStatus !== 'waiting' && event.actorId !== 'telegram-bot') {
        void this.syncBackResolvedBindings(instanceId, {
          nodeId,
          kind: 'human_review',
          actorId: event.actorId,
          label: this.buildExternalResolutionLabel(event.actorId, 'Đã xử lý bước duyệt'),
        });
      }
      return;
    }

    if (event.type === 'execution.completed') {
      void this.syncBackResolvedBindings(instanceId, {
        actorId: event.actorId,
        label: `✅ Workflow đã hoàn tất lúc ${formatShortTime()}`,
      });
      return;
    }

    if (event.type === 'execution.failed' && event.payload?.status === 'cancelled') {
      void this.syncBackResolvedBindings(instanceId, {
        actorId: event.actorId,
        label: `⏹ Workflow đã dừng/hủy lúc ${formatShortTime()}`,
      });
      return;
    }

    if (
      event.type === 'workflow.started' ||
      event.type === 'execution.started' ||
      event.type === 'workflow.resumed'
    ) {
      if (event.actorId !== 'telegram-bot') {
        void this.syncBackResolvedBindings(instanceId, {
          kind: 'workflow_failed',
          actorId: event.actorId,
          label: this.buildExternalResolutionLabel(event.actorId, 'Đã chạy lại workflow'),
        });
      }
    }
  }

  buildExternalResolutionLabel(actorId, actionText) {
    const source = actorId === 'mcp-agent' ? 'qua MCP' : 'trên Desktop';
    return `ℹ️ ${actionText} ${source} lúc ${formatShortTime()}`;
  }

  async syncBackResolvedBindings(instanceId, { nodeId = null, kind = null, actorId = 'user-ui', label } = {}) {
    const activeBindings = this.actionStore.listActiveByInstance(instanceId, { nodeId, kind });
    if (activeBindings.length === 0) return;

    const creds = this.getActiveCredentials();
    if (!creds.botToken) return;

    for (const binding of activeBindings) {
      if (binding.status === 'processing') continue;
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: label,
        resolvedBy: actorId || 'external',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, label);
    }
  }

  async updateTelegramMessageAsResolved(botToken, binding, statusLine) {
    if (!binding?.chatId || !binding?.messageId) return;
    try {
      const baseHtml = binding.messageTextHtml || '';
      if (baseHtml) {
        const nextHtml = `${baseHtml}\n\n<b>${escapeTelegramHtml(statusLine)}</b>`;
        await this.telegramAdapter.editMessageText({
          botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          textHtml: nextHtml.slice(0, 4096),
          replyMarkup: { inline_keyboard: [] },
        });
      } else {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          replyMarkup: { inline_keyboard: [] },
        });
      }
    } catch (error) {
      this.logger?.warn?.('[TelegramBotController] Không thể cập nhật lại tin nhắn Telegram:', error);
    }
  }

  start() {
    const creds = this.getActiveCredentials();
    if (!creds.ready) {
      this.stop();
      return false;
    }

    const configKey = `${creds.botToken.slice(-8)}:${creds.chatId}`;
    if (this.running && this.activeConfigKey === configKey) {
      return true;
    }

    this.stop();
    this.running = true;
    this.activeConfigKey = configKey;
    this.consecutiveErrors = 0;
    const myLoopToken = ++this.loopToken;

    this.updateStatus({ state: 'listening', lastError: null });
    void this.runPollLoop(myLoopToken);
    return true;
  }

  reconfigure() {
    const creds = this.getActiveCredentials();
    if (!creds.ready) {
      this.stop();
      return;
    }
    const nextKey = `${creds.botToken.slice(-8)}:${creds.chatId}`;
    if (!this.running || this.activeConfigKey !== nextKey) {
      this.updateOffset = 0;
      this.start();
    }
  }

  stop() {
    this.running = false;
    this.activeConfigKey = '';
    this.loopToken += 1;
    if (this.backoffTimer) {
      clearTimeout(this.backoffTimer);
      this.backoffTimer = null;
    }
    if (this.currentAbortController) {
      try {
        this.currentAbortController.abort();
      } catch {
        // Bỏ qua lỗi abort.
      }
      this.currentAbortController = null;
    }
    this.updateStatus({ state: 'stopped', lastError: null });
  }

  waitBackoff(ms, myLoopToken) {
    return new Promise((resolve) => {
      if (!this.running || this.loopToken !== myLoopToken) {
        resolve();
        return;
      }
      this.backoffTimer = setTimeout(() => {
        this.backoffTimer = null;
        resolve();
      }, ms);
    });
  }

  async runPollLoop(myLoopToken) {
    while (this.running && this.loopToken === myLoopToken) {
      const creds = this.getActiveCredentials();
      if (!creds.ready) {
        this.stop();
        return;
      }

      const abortController = new AbortController();
      this.currentAbortController = abortController;

      const res = await this.telegramAdapter.getUpdates({
        botToken: creds.botToken,
        offset: this.updateOffset,
        timeoutSec: this.pollTimeoutSec,
        signal: abortController.signal,
      });

      this.currentAbortController = null;
      if (!this.running || this.loopToken !== myLoopToken) {
        return;
      }

      if (res.ok) {
        this.consecutiveErrors = 0;
        this.updateStatus({
          state: 'listening',
          lastPollAt: new Date().toISOString(),
          lastError: null,
        });

        const updates = Array.isArray(res.result) ? res.result : [];
        for (const update of updates) {
          const updateId = Number(update?.update_id);
          if (Number.isInteger(updateId) && updateId >= this.updateOffset) {
            this.updateOffset = updateId + 1;
          }
          try {
            await this.handleUpdate(update);
          } catch (error) {
            this.logger?.error?.('[TelegramBotController] Lỗi xử lý update Telegram:', error);
          }
        }
        continue;
      }

      if (res.aborted) {
        return;
      }

      this.consecutiveErrors += 1;
      const isConflict = res.errorCode === 409 || res.statusCode === 409;
      const errorMsg = isConflict
        ? 'Xung đột kết nối Telegram (409): Bot đang được một tiến trình hoặc Webhook khác đọc.'
        : (res.error || 'Mất kết nối Long Polling Telegram.');
      this.updateStatus({
        state: 'error',
        lastError: errorMsg,
      });

      const delayMs =
        BACKOFF_STEPS_MS[Math.min(this.consecutiveErrors - 1, BACKOFF_STEPS_MS.length - 1)];
      await this.waitBackoff(delayMs, myLoopToken);
    }
  }

  /**
   * Interceptor gửi thông báo Telegram giàu nội dung (preview ảnh/text/file + inline buttons)
   * cho `workflow.task.waiting` và `execution.failed`.
   */
  async handleOutboundTelegramNotification(notification, { settings }) {
    const tgConfig = settings?.telegram || {};
    if (tgConfig.enabled === false) {
      return { status: 'skipped', reason: 'Kênh Telegram đang tắt.' };
    }
    if (settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }
    if (tgConfig.interactiveEnabled === false) {
      return null; // Để NotificationService dùng TelegramChannelAdapter.send 1 chiều mặc định.
    }

    const botToken = String(tgConfig.botToken || '').trim();
    const chatId = String(tgConfig.chatId || '').trim();
    if (!botToken || !chatId) {
      return { status: 'skipped', reason: 'Chưa cấu hình Telegram Bot Token / Chat ID.' };
    }

    if (notification.eventType === 'workflow.task.waiting') {
      return this.sendInteractiveHumanReview(notification, { botToken, chatId, settings });
    }

    if (notification.eventType === 'execution.failed') {
      const instanceId = notification.actionTarget?.instanceId || null;
      if (instanceId && this.retryingBatchInstances.has(instanceId)) {
        return {
          status: 'skipped',
          reason: 'Đang chạy lại tuần tự các phần tử ForEach từ Telegram.',
        };
      }
      return this.sendInteractiveWorkflowFailed(notification, { botToken, chatId, settings });
    }

    return null;
  }

  async sendInteractiveHumanReview(notification, { botToken, chatId, settings }) {
    const instanceId = notification.actionTarget?.instanceId || null;
    const nodeId = notification.actionTarget?.nodeId || null;
    if (!instanceId) {
      return null;
    }

    const instance = this.durableExecutionStore?.getWorkflowInstance(instanceId) || null;
    const waitingList = this.durableExecutionStore?.listWaitingActivities(instanceId) || [];
    const waitingActivity =
      (nodeId ? waitingList.find((w) => w.activityId === nodeId) : waitingList[0]) || null;

    const resolvedNodeId = waitingActivity?.activityId || nodeId || null;
    const projectDirectory = instance?.projectContext?.projectDirectory || null;
    const reviewTitle =
      waitingActivity?.metadata?.title || waitingActivity?.name || 'Duyệt nội dung';
    const instructions = String(waitingActivity?.metadata?.instructions || '').trim();

    // 1. Gửi preview ảnh / âm thanh (nếu có) hoặc tệp text/JSON đính kèm nếu nội dung dài.
    const imagePaths = collectImagePathsFromWaitingActivity(waitingActivity, projectDirectory);
    const audioPaths = collectAudioPathsFromWaitingActivity(waitingActivity, projectDirectory);
    let sentImagesCount = 0;
    let sentAudioCount = 0;

    if (imagePaths.length > 0) {
      const caption = `🖼 <b>${escapeTelegramHtml(reviewTitle)}</b>${
        notification.projectName ? ` — <i>${escapeTelegramHtml(notification.projectName)}</i>` : ''
      }${imagePaths.length > 10 ? `\n(Hiển thị 10/${imagePaths.length} ảnh)` : ''}`;
      try {
        const mediaRes = await this.telegramAdapter.sendMediaGroup({
          botToken,
          chatId,
          filePaths: imagePaths,
          caption,
        });
        if (mediaRes.ok) {
          sentImagesCount = Math.min(10, imagePaths.length);
        } else {
          this.logger?.warn?.('[TelegramBotController] Gửi ảnh preview thất bại:', mediaRes.error);
        }
      } catch (error) {
        this.logger?.warn?.('[TelegramBotController] Lỗi gửi ảnh preview:', error);
      }
    }

    if (audioPaths.length > 0) {
      const audioCaption = `🔊 <b>${escapeTelegramHtml(reviewTitle)}</b>${
        notification.projectName ? ` — <i>${escapeTelegramHtml(notification.projectName)}</i>` : ''
      }${audioPaths.length > 10 ? `\n(Hiển thị 10/${audioPaths.length} file âm thanh)` : ''}`;
      try {
        const audioRes = await this.telegramAdapter.sendAudioGroup({
          botToken,
          chatId,
          filePaths: audioPaths,
          caption: audioCaption,
        });
        if (audioRes.ok) {
          sentAudioCount = Math.min(10, audioPaths.length);
        } else {
          this.logger?.warn?.('[TelegramBotController] Gửi audio preview thất bại:', audioRes.error);
        }
      } catch (error) {
        this.logger?.warn?.('[TelegramBotController] Lỗi gửi audio preview:', error);
      }
    }

    const { text: serializedData, isJson } = serializeReviewDataForPreview(
      waitingActivity?.metadata?.data,
    );
    let attachedDocument = false;
    let inlinePreviewBlock = '';

    if (serializedData && imagePaths.length === 0 && audioPaths.length === 0) {
      if (serializedData.length <= INLINE_TEXT_MAX_CHARS) {
        inlinePreviewBlock = `\n\n<pre>${escapeTelegramHtml(serializedData)}</pre>`;
      } else {
        const safeName = String(resolvedNodeId || 'review').replace(/[^a-zA-Z0-9_-]+/g, '_');
        const ext = isJson ? 'json' : 'txt';
        const mime = isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8';
        try {
          const docRes = await this.telegramAdapter.sendDocument({
            botToken,
            chatId,
            fileName: `review_${safeName}.${ext}`,
            contentBuffer: Buffer.from(serializedData, 'utf8'),
            mimeType: mime,
            caption: `📄 Toàn bộ nội dung chờ duyệt (${serializedData.length} ký tự)`,
          });
          attachedDocument = Boolean(docRes.ok);
        } catch (error) {
          this.logger?.warn?.('[TelegramBotController] Lỗi đính kèm file preview:', error);
        }

        const excerpt = `${serializedData.slice(0, EXCERPT_CHARS)}...`;
        inlinePreviewBlock = `\n\n<pre>${escapeTelegramHtml(excerpt)}</pre>${
          attachedDocument
            ? '\n<i>📎 Đã đính kèm tệp đầy đủ ở tin nhắn ngay phía trên.</i>'
            : ''
        }`;
      }
    } else {
      const mediaNotes = [];
      if (sentImagesCount > 0) {
        mediaNotes.push(`🖼 Đã gửi kèm ${sentImagesCount} ảnh preview ở phía trên.`);
      }
      if (sentAudioCount > 0) {
        mediaNotes.push(`🔊 Đã gửi kèm ${sentAudioCount} file âm thanh nghe thử ở phía trên.`);
      }
      if (mediaNotes.length > 0) {
        inlinePreviewBlock = `\n<i>${mediaNotes.join('\n')}</i>`;
      }
    }

    // 2. Tạo binding bền vững trong SQLite trước khi gửi thẻ nút bấm.
    const binding = this.actionStore.create({
      kind: 'human_review',
      instanceId,
      projectId: notification.projectId || instance?.projectId || null,
      nodeId: resolvedNodeId,
      chatId,
    });

    const headerLines = [
      `⚠️ <b>${escapeTelegramHtml(notification.title || 'Workflow đang chờ duyệt')}</b>`,
    ];
    if (notification.projectName) {
      headerLines.push(`📁 <i>${escapeTelegramHtml(notification.projectName)}</i>`);
    }
    headerLines.push(`🧩 Bước: <b>${escapeTelegramHtml(reviewTitle)}</b>`);
    if (instructions) {
      headerLines.push(`📝 <i>${escapeTelegramHtml(instructions.slice(0, 400))}</i>`);
    }

    const textHtml = `${headerLines.join('\n')}${inlinePreviewBlock}`.slice(0, 4096);
    const replyMarkup = buildHumanReviewKeyboard(binding.actionToken);

    const delivery = await this.telegramAdapter.send(notification, {
      settings,
      telegramPayload: { textHtml, replyMarkup },
    });

    if (delivery.status === 'sent' && delivery.messageId) {
      this.actionStore.attachMessage(binding.actionToken, {
        messageId: delivery.messageId,
        messageTextHtml: textHtml,
      });
    } else {
      this.actionStore.markResolved(binding.actionToken, {
        status: 'expired',
        resolutionLabel: 'Gửi tin nhắn thất bại',
        resolvedBy: 'system',
      });
    }

    return delivery;
  }

  async sendInteractiveWorkflowFailed(notification, { botToken: _botToken, chatId, settings }) {
    const instanceId = notification.actionTarget?.instanceId || null;
    if (!instanceId) {
      return null;
    }

    const failureCtx = extractFailureContext(this.durableExecutionStore, instanceId);
    const binding = this.actionStore.create({
      kind: 'workflow_failed',
      instanceId,
      projectId: notification.projectId || null,
      nodeId: failureCtx.nodeId,
      forEachNodeId: failureCtx.forEachNodeId,
      failedIndices: failureCtx.failedIndices,
      chatId,
    });

    const lines = [
      `❌ <b>${escapeTelegramHtml(notification.title || 'Workflow gặp lỗi')}</b>`,
    ];
    if (notification.projectName) {
      lines.push(`📁 <i>${escapeTelegramHtml(notification.projectName)}</i>`);
    }
    if (failureCtx.nodeName) {
      lines.push(`🧩 Bước lỗi: <b>${escapeTelegramHtml(failureCtx.nodeName)}</b>`);
    }
    if (failureCtx.forEachNodeId && failureCtx.failedIndices.length > 0) {
      const displayIndices = failureCtx.failedIndices
        .slice(0, 10)
        .map((idx) => `#${idx + 1}`)
        .join(', ');
      const extra =
        failureCtx.failedIndices.length > 10
          ? ` (+${failureCtx.failedIndices.length - 10})`
          : '';
      const totalLabel = failureCtx.totalItems > 0 ? `/${failureCtx.totalItems}` : '';
      lines.push(
        `🔁 Phần tử lỗi: <b>${escapeTelegramHtml(displayIndices)}${extra}</b> (${failureCtx.failedIndices.length}${totalLabel})`,
      );
    }
    if (notification.message) {
      lines.push(`\n${escapeTelegramHtml(notification.message)}`);
    }

    const textHtml = lines.join('\n').slice(0, 4096);
    const replyMarkup = buildWorkflowFailedKeyboard(binding.actionToken, failureCtx);

    const delivery = await this.telegramAdapter.send(notification, {
      settings,
      telegramPayload: { textHtml, replyMarkup },
    });

    if (delivery.status === 'sent' && delivery.messageId) {
      this.actionStore.attachMessage(binding.actionToken, {
        messageId: delivery.messageId,
        messageTextHtml: textHtml,
      });
    } else {
      this.actionStore.markResolved(binding.actionToken, {
        status: 'expired',
        resolutionLabel: 'Gửi tin nhắn thất bại',
        resolvedBy: 'system',
      });
    }

    return delivery;
  }

  async handleUpdate(update) {
    if (!update || typeof update !== 'object') return;
    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return;
    }
    if (update.message) {
      await this.handleIncomingMessage(update.message);
    }
  }

  isAuthorizedChat(incomingChatId) {
    const creds = this.getActiveCredentials();
    if (!creds.ready) return false;
    return String(incomingChatId || '').trim() === String(creds.chatId).trim();
  }

  async handleCallbackQuery(callbackQuery) {
    const creds = this.getActiveCredentials();
    if (!creds.ready) return;

    const incomingChatId = callbackQuery?.message?.chat?.id;
    if (!this.isAuthorizedChat(incomingChatId)) {
      // Bảo mật: bỏ qua im lặng mọi callback không đến từ đúng Chat ID đã cấu hình.
      return;
    }

    const callbackQueryId = String(callbackQuery.id || '');
    const parsed = parseCallbackData(callbackQuery.data);
    if (!parsed) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Hành động không hợp lệ.',
      });
      return;
    }

    const binding = this.actionStore.getByToken(parsed.token);
    if (!binding || binding.chatId !== String(creds.chatId)) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác không tồn tại hoặc đã hết hạn.',
      });
      return;
    }

    if (binding.status === 'resolved' || binding.status === 'expired') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: binding.resolutionLabel || 'Bước này đã được xử lý trước đó.',
      });
      await this.updateTelegramMessageAsResolved(
        creds.botToken,
        binding,
        binding.resolutionLabel || 'ℹ️ Đã được xử lý trước đó',
      );
      return;
    }

    // Các nút chuyển trạng thái feedback cho Human Review
    if (parsed.group === 'rv' && parsed.action === 'fb') {
      await this.handleStartRejectWithFeedback(creds, callbackQueryId, binding);
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'fb_can') {
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Đã quay lại các nút duyệt.',
      });
      if (binding.messageId) {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          replyMarkup: buildHumanReviewKeyboard(binding.actionToken),
        });
      }
      return;
    }

    // Các nút thực thi domain action -> claim nguyên tử chống bấm đúp.
    const claim = this.actionStore.claimForProcessing(binding.actionToken, [
      'pending',
      'awaiting_feedback',
    ]);
    if (!claim.claimed) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác đang được xử lý, vui lòng chờ...',
      });
      return;
    }

    if (parsed.group === 'rv' && parsed.action === 'ok') {
      await this.executeHumanReviewDecision({
        creds,
        callbackQueryId,
        binding: claim.binding,
        decision: 'approve',
        feedback: '',
        submissionId: `tg_cb_${callbackQueryId}`,
      });
      return;
    }

    if (parsed.group === 'rv' && (parsed.action === 'rej' || parsed.action === 'fb_def')) {
      await this.executeHumanReviewDecision({
        creds,
        callbackQueryId,
        binding: claim.binding,
        decision: 'reject',
        feedback: DEFAULT_REJECT_FEEDBACK,
        submissionId: `tg_cb_${callbackQueryId}`,
      });
      return;
    }

    if (parsed.group === 'rt' && parsed.action === 'iter') {
      await this.executeRetryFailedIterations({
        creds,
        callbackQueryId,
        binding: claim.binding,
      });
      return;
    }

    if (parsed.group === 'rt' && parsed.action === 'node') {
      await this.executeRetryNode({
        creds,
        callbackQueryId,
        binding: claim.binding,
      });
      return;
    }

    if (parsed.group === 'wf' && parsed.action === 'stop') {
      await this.executeCancelOrDismiss({
        creds,
        callbackQueryId,
        binding: claim.binding,
      });
      return;
    }

    this.actionStore.resetToPending(binding.actionToken);
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Hành động chưa được hỗ trợ.',
    });
  }

  async handleStartRejectWithFeedback(creds, callbackQueryId, binding) {
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Hãy nhập góp ý vào ô trả lời bên dưới.',
    });

    if (binding.messageId) {
      await this.telegramAdapter.editMessageReplyMarkup({
        botToken: creds.botToken,
        chatId: binding.chatId,
        messageId: binding.messageId,
        replyMarkup: buildHumanReviewKeyboard(binding.actionToken, { awaitingFeedback: true }),
      });
    }

    const promptRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      textHtml:
        '✏️ <b>Nhập góp ý / lý do từ chối</b> bằng cách trả lời tin nhắn này (hoặc gõ <code>/cancel</code> để hủy):',
      replyToMessageId: binding.messageId || null,
      replyMarkup: {
        force_reply: true,
        selective: true,
        input_field_placeholder: 'Nhập yêu cầu chỉnh sửa cho AI...',
      },
    });

    this.actionStore.setAwaitingFeedback(binding.actionToken, {
      promptMessageId: promptRes.ok ? (promptRes.result?.message_id ?? null) : null,
    });
  }

  async handleIncomingMessage(message) {
    const creds = this.getActiveCredentials();
    if (!creds.ready) return;

    const incomingChatId = message?.chat?.id;
    if (!this.isAuthorizedChat(incomingChatId)) {
      return;
    }

    const rawText = String(message?.text || '').trim();
    if (!rawText) return;

    const replyToId = message?.reply_to_message?.message_id ?? null;
    const binding =
      (replyToId !== null
        ? this.actionStore.findAwaitingByPrompt(creds.chatId, replyToId)
        : null) || this.actionStore.findLatestAwaitingByChat(creds.chatId);

    if (!binding) return;

    if (rawText.toLowerCase() === '/cancel') {
      this.actionStore.resetToPending(binding.actionToken);
      if (binding.messageId) {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          replyMarkup: buildHumanReviewKeyboard(binding.actionToken),
        });
      }
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        textHtml: '↩️ Đã hủy nhập góp ý. Bạn có thể bấm lại nút trên tin nhắn chờ duyệt.',
      });
      return;
    }

    const claim = this.actionStore.claimForProcessing(binding.actionToken, ['awaiting_feedback']);
    if (!claim.claimed) return;

    await this.executeHumanReviewDecision({
      creds,
      callbackQueryId: null,
      binding: claim.binding,
      decision: 'reject',
      feedback: rawText,
      submissionId: `tg_msg_${message.message_id || Date.now()}`,
      replyMessageId: message.message_id || null,
    });
  }

  async executeHumanReviewDecision({
    creds,
    callbackQueryId,
    binding,
    decision,
    feedback,
    submissionId,
    replyMessageId = null,
  }) {
    const isApprove = decision === 'approve';
    if (callbackQueryId) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: isApprove ? 'Đang phê duyệt workflow...' : 'Đang gửi yêu cầu từ chối...',
      });
    }

    try {
      await this.workflowService.completeUserTask(
        {
          instanceId: binding.instanceId,
          nodeId: binding.nodeId || undefined,
          decision,
          feedback: isApprove ? '' : (feedback || DEFAULT_REJECT_FEEDBACK),
          submissionId,
        },
        { actor: 'telegram-bot' },
      );

      const shortFeedback =
        !isApprove && feedback && feedback !== DEFAULT_REJECT_FEEDBACK
          ? `: "${feedback.slice(0, 120)}${feedback.length > 120 ? '...' : ''}"`
          : '';
      const statusLine = isApprove
        ? `✅ Đã phê duyệt qua Telegram lúc ${formatShortTime()}`
        : `❌ Đã từ chối qua Telegram lúc ${formatShortTime()}${shortFeedback}`;

      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: statusLine,
        resolvedBy: 'telegram-bot',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);

      if (replyMessageId) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId: replyMessageId,
          textHtml: `✅ Đã gửi góp ý và chạy tiếp nhánh từ chối cho workflow.`,
        });
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const isAlreadyDone =
        errMsg.includes('không phải waiting') ||
        errMsg.includes('Không tìm thấy bước đang chờ duyệt') ||
        errMsg.includes('Không tìm thấy workflow instance');

      if (isAlreadyDone) {
        const resolvedLabel = `ℹ️ Bước này đã được xử lý trước đó (${formatShortTime()})`;
        this.actionStore.markResolved(binding.actionToken, {
          resolutionLabel: resolvedLabel,
          resolvedBy: 'system',
        });
        await this.updateTelegramMessageAsResolved(creds.botToken, binding, resolvedLabel);
      } else {
        this.actionStore.resetToPending(binding.actionToken);
      }

      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: replyMessageId || binding.messageId || null,
        textHtml: `⚠️ Không thể xử lý yêu cầu: ${escapeTelegramHtml(errMsg)}`,
      });
    }
  }

  async executeRetryFailedIterations({ creds, callbackQueryId, binding }) {
    const indices = Array.isArray(binding.failedIndices) ? binding.failedIndices : [];
    if (!binding.forEachNodeId || indices.length === 0) {
      await this.executeRetryNode({ creds, callbackQueryId, binding });
      return;
    }

    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: `Đang chạy lại ${indices.length} phần tử lỗi...`,
    });

    const inProgressLabel = `🔄 Đang chạy lại ${indices.length} phần tử lỗi qua Telegram lúc ${formatShortTime()}...`;
    await this.updateTelegramMessageAsResolved(creds.botToken, binding, inProgressLabel);

    this.retryingBatchInstances.add(binding.instanceId);
    const retried = [];
    let failedStopError = null;

    try {
      for (const itemIndex of indices) {
        try {
          await this.workflowService.retryIteration(
            {
              instanceId: binding.instanceId,
              forEachNodeId: binding.forEachNodeId,
              itemIndex,
              awaitCompletion: true,
            },
            { actor: 'telegram-bot' },
          );
          retried.push(itemIndex);
        } catch (iterError) {
          failedStopError = {
            itemIndex,
            message: iterError instanceof Error ? iterError.message : String(iterError),
          };
          break;
        }
      }
    } finally {
      this.retryingBatchInstances.delete(binding.instanceId);
    }

    const doneLabel = failedStopError
      ? `⚠️ Đã thử lại ${retried.length}/${indices.length} phần tử; dừng ở #${failedStopError.itemIndex + 1}`
      : `🔄 Đã chạy lại ${retried.length}/${indices.length} phần tử lỗi qua Telegram lúc ${formatShortTime()}`;

    this.actionStore.markResolved(binding.actionToken, {
      resolutionLabel: doneLabel,
      resolvedBy: 'telegram-bot',
    });
    await this.updateTelegramMessageAsResolved(creds.botToken, binding, doneLabel);

    if (failedStopError) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: binding.messageId || null,
        textHtml: `❌ Thử lại phần tử <b>#${failedStopError.itemIndex + 1}</b> gặp lỗi: ${escapeTelegramHtml(failedStopError.message)}`,
      });
    }
  }

  async executeRetryNode({ creds, callbackQueryId, binding }) {
    if (!binding.nodeId) {
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: '⚠️ Không xác định được bước lỗi để chạy lại.',
        resolvedBy: 'system',
      });
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Không xác định được bước lỗi để chạy lại.',
        showAlert: true,
      });
      return;
    }

    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Đang chạy lại bước lỗi...',
    });

    try {
      await this.workflowService.retryNode(
        {
          instanceId: binding.instanceId,
          nodeId: binding.nodeId,
        },
        { actor: 'telegram-bot' },
      );

      const statusLine = `🔄 Đã kích hoạt chạy lại qua Telegram lúc ${formatShortTime()}`;
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: statusLine,
        resolvedBy: 'telegram-bot',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: binding.messageId || null,
        textHtml: `⚠️ Không thể chạy lại bước lỗi: ${escapeTelegramHtml(errMsg)}`,
      });
    }
  }

  async executeCancelOrDismiss({ creds, callbackQueryId, binding }) {
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Đang hủy / đóng yêu cầu...',
    });

    try {
      const instance = this.durableExecutionStore?.getWorkflowInstance(binding.instanceId);
      if (
        instance &&
        (instance.status === 'running' ||
          instance.status === 'waiting' ||
          instance.status === 'created')
      ) {
        await this.workflowService.cancelWorkflow(binding.instanceId);
      }

      const statusLine = `⏹ Đã hủy / bỏ qua qua Telegram lúc ${formatShortTime()}`;
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: statusLine,
        resolvedBy: 'telegram-bot',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: binding.messageId || null,
        textHtml: `⚠️ Không thể hủy workflow: ${escapeTelegramHtml(errMsg)}`,
      });
    }
  }
}

module.exports = {
  TelegramBotController,
  buildHumanReviewKeyboard,
  buildWorkflowFailedKeyboard,
  collectAudioPathsFromWaitingActivity,
  collectImagePathsFromWaitingActivity,
  extractFailureContext,
  parseCallbackData,
  serializeReviewDataForPreview,
  INLINE_TEXT_MAX_CHARS,
  EXCERPT_CHARS,
  DEFAULT_REJECT_FEEDBACK,
};
