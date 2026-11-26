'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { escapeTelegramHtml } = require('./channel-adapters.cjs');

const INLINE_TEXT_MAX_CHARS = 2500;
const EXCERPT_CHARS = 1200;
const DEFAULT_REJECT_FEEDBACK = 'Cần chỉnh sửa lại nội dung.';
const BACKOFF_STEPS_MS = Object.freeze([2000, 5000, 15000, 30000]);
const CHAT_ACTION_INTERVAL_MS = 4000;
const MAX_SINGLE_PHOTO_BUTTONS = 5;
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

function resolveRelativeMediaPath(candidate, absPath, projectDirectory) {
  if (typeof candidate?.relativePath === 'string' && candidate.relativePath.trim()) {
    return candidate.relativePath.trim();
  }
  if (projectDirectory && absPath) {
    const rel = path.relative(projectDirectory, absPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
  }
  if (typeof candidate?.path === 'string' && candidate.path.trim()) {
    return candidate.path.trim();
  }
  return absPath || '';
}

function collectMediaSlotsFromWaitingActivity(
  waitingActivity,
  projectDirectory,
  allowedExtensions,
  { checkImageRevisions = false } = {},
) {
  const found = [];
  const seen = new Set();
  const addSlot = (candidate, resolvedPath) => {
    if (resolvedPath && !seen.has(resolvedPath)) {
      seen.add(resolvedPath);
      found.push({
        absPath: resolvedPath,
        relativePath: resolveRelativeMediaPath(candidate, resolvedPath, projectDirectory),
      });
    }
  };

  const meta = waitingActivity?.metadata || {};
  if (meta.data !== undefined) {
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
          addSlot(value, resolved);
          return;
        }
        for (const key of MEDIA_CONTAINER_KEYS) {
          if (key in value) {
            walk(value[key], depth + 1);
          }
        }
      }
    };
    walk(meta.data, 0);
  }

  if (found.length === 0 && checkImageRevisions && Array.isArray(meta.imageRevisions)) {
    for (const rev of meta.imageRevisions) {
      const candidate = rev?.asset || rev;
      const resolved = resolveExistingMediaPath(candidate, projectDirectory, allowedExtensions);
      addSlot(candidate, resolved);
    }
  }

  return found;
}

function collectImageSlotsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectMediaSlotsFromWaitingActivity(waitingActivity, projectDirectory, IMAGE_EXTENSIONS, {
    checkImageRevisions: true,
  });
}

function collectImagePathsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectImageSlotsFromWaitingActivity(waitingActivity, projectDirectory).map((s) => s.absPath);
}

function collectAudioPathsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectMediaSlotsFromWaitingActivity(waitingActivity, projectDirectory, AUDIO_EXTENSIONS).map(
    (s) => s.absPath,
  );
}

function extractReviewCapabilities(waitingActivity, projectDirectory) {
  const meta = waitingActivity?.metadata || {};
  const imageSlots = collectImageSlotsFromWaitingActivity(waitingActivity, projectDirectory);
  const hasConversationMeta = Boolean(
    meta.hasConversation || meta.conversationUid || meta.conversationKey,
  );
  const hasImageConversationMeta = Boolean(
    meta.hasConversation ||
      meta.conversationUrl ||
      meta.conversationId ||
      (Array.isArray(meta.imageRevisions) && meta.imageRevisions.length > 0),
  );
  const isImageReview = imageSlots.length > 0 && hasImageConversationMeta;
  const hasTextChat =
    !isImageReview &&
    hasConversationMeta &&
    Boolean(meta.conversationUid || meta.conversationKey);

  return {
    meta,
    imageSlots,
    isImageReview,
    hasTextChat,
    chatEligible: isImageReview || hasTextChat,
  };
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

function buildHumanReviewKeyboard(
  actionToken,
  { awaitingFeedback = false, chatting = false, chatEligible = false } = {},
) {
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

  const rows = [
    [
      { text: '✅ Phê duyệt', callback_data: `rv:ok:${actionToken}` },
      { text: '❌ Từ chối nhanh', callback_data: `rv:rej:${actionToken}` },
    ],
    [{ text: '✏️ Từ chối kèm góp ý', callback_data: `rv:fb:${actionToken}` }],
  ];

  if (chatting) {
    rows.push([{ text: '↩️ Thoát chat AI', callback_data: `rv:chat_end:${actionToken}` }]);
  } else if (chatEligible) {
    rows.push([{ text: '💬 Nhắn tiếp AI', callback_data: `rv:chat:${actionToken}` }]);
  }

  return { inline_keyboard: rows };
}

function buildTextReplyKeyboard(turnToken, actionToken, turnIndex) {
  return {
    inline_keyboard: [
      [{ text: `✅ Duyệt bản này (Lượt #${turnIndex})`, callback_data: `rv:use:${turnToken}` }],
      [{ text: '↩️ Thoát chat AI', callback_data: `rv:chat_end:${actionToken}` }],
    ],
  };
}

function buildImageRevisionKeyboard(turnToken, actionToken, turnIndex) {
  return {
    inline_keyboard: [
      [{ text: `✅ Chọn & Duyệt bản này (Lượt #${turnIndex})`, callback_data: `rv:use:${turnToken}` }],
      [
        { text: '🖼 Chỉnh tiếp ảnh này', callback_data: `rv:img:${turnToken}` },
        { text: '↩️ Thoát chat AI', callback_data: `rv:chat_end:${actionToken}` },
      ],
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
    conversationService = null,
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
    this.conversationService = conversationService;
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
    this.inFlightChatTurns = new Map();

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
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
    }
  }

  getWaitingContextForBinding(binding) {
    if (!binding?.instanceId || !this.durableExecutionStore) {
      return { instance: null, waitingActivity: null, projectDirectory: null, capabilities: null };
    }
    const instance = this.durableExecutionStore.getWorkflowInstance(binding.instanceId) || null;
    const waitingList = this.durableExecutionStore.listWaitingActivities(binding.instanceId) || [];
    const waitingActivity =
      (binding.nodeId
        ? waitingList.find((w) => w.activityId === binding.nodeId)
        : waitingList[0]) || null;
    const projectDirectory = instance?.projectContext?.projectDirectory || null;
    const capabilities = waitingActivity
      ? extractReviewCapabilities(waitingActivity, projectDirectory)
      : null;
    return { instance, waitingActivity, projectDirectory, capabilities };
  }

  buildRestoredKeyboardForBinding(binding) {
    if (!binding || binding.kind !== 'human_review') {
      return buildWorkflowFailedKeyboard(binding?.actionToken || '', {
        forEachNodeId: binding?.forEachNodeId || null,
        failedIndices: binding?.failedIndices || [],
        nodeId: binding?.nodeId || null,
      });
    }
    const { capabilities } = this.getWaitingContextForBinding(binding);
    return buildHumanReviewKeyboard(binding.actionToken, {
      chatEligible: Boolean(capabilities?.chatEligible),
    });
  }

  async restoreBindingKeyboard(botToken, binding) {
    if (!botToken || !binding?.chatId || !binding?.messageId) return;
    try {
      await this.telegramAdapter.editMessageReplyMarkup({
        botToken,
        chatId: binding.chatId,
        messageId: binding.messageId,
        replyMarkup: this.buildRestoredKeyboardForBinding(binding),
      });
    } catch {
      // Bỏ qua lỗi không đáng kể khi khôi phục bàn phím cũ.
    }
  }

  async cleanupReviewTurnsMarkup(botToken, binding) {
    if (!binding?.actionToken) return;
    this.actionStore.markReviewTurnsResolvedByBinding(binding.actionToken);
    if (!botToken || !binding.chatId) return;

    const turns = this.actionStore.listReviewTurnsByBinding(binding.actionToken);
    for (const turn of turns) {
      if (!turn?.messageId) continue;
      try {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken,
          chatId: binding.chatId,
          messageId: turn.messageId,
          replyMarkup: { inline_keyboard: [] },
        });
      } catch {
        // Tin nhắn có thể đã bị xóa hoặc không còn bàn phím.
      }
    }
  }

  startChatActionHeartbeat(botToken, chatId, action = 'typing') {
    const trigger = () => {
      void this.telegramAdapter
        .sendChatAction?.({ botToken, chatId, action })
        ?.catch?.(() => {});
    };
    trigger();
    const timer = setInterval(trigger, CHAT_ACTION_INTERVAL_MS);
    timer.unref?.();
    return () => clearInterval(timer);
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
    const caps = extractReviewCapabilities(waitingActivity, projectDirectory);
    const imageSlots = caps.imageSlots;
    const audioPaths = collectAudioPathsFromWaitingActivity(waitingActivity, projectDirectory);

    // 1. Tạo binding bền vững trong SQLite trước để có parentActionToken gắn nút cho ảnh (nếu <= 5 ảnh).
    const binding = this.actionStore.create({
      kind: 'human_review',
      instanceId,
      projectId: notification.projectId || instance?.projectId || null,
      nodeId: resolvedNodeId,
      chatId,
    });

    // 2. Gửi preview ảnh / âm thanh (nếu có) hoặc tệp text/JSON đính kèm nếu nội dung dài.
    let sentImagesCount = 0;
    let sentAudioCount = 0;

    if (imageSlots.length > 0) {
      if (imageSlots.length <= MAX_SINGLE_PHOTO_BUTTONS) {
        for (let idx = 0; idx < imageSlots.length; idx += 1) {
          const slot = imageSlots[idx];
          const photoCaption =
            imageSlots.length === 1
              ? `🖼 <b>${escapeTelegramHtml(reviewTitle)}</b>${
                  notification.projectName ? ` — <i>${escapeTelegramHtml(notification.projectName)}</i>` : ''
                }`
              : `🖼 <b>Ảnh #${idx + 1}/${imageSlots.length}</b> — ${escapeTelegramHtml(reviewTitle)}`;
          let turn = null;
          let photoReplyMarkup = null;
          if (caps.isImageReview) {
            turn = this.actionStore.createReviewTurn({
              parentActionToken: binding.actionToken,
              turnType: 'image_slot',
              turnIndex: 0,
              chatId,
              imageRelativePath: slot.relativePath,
            });
            photoReplyMarkup = {
              inline_keyboard: [
                [{ text: '🖼 Chỉnh ảnh này', callback_data: `rv:img:${turn.turnToken}` }],
              ],
            };
          }
          try {
            const photoRes = await this.telegramAdapter.sendPhoto({
              botToken,
              chatId,
              filePath: slot.absPath,
              caption: photoCaption,
              replyMarkup: photoReplyMarkup,
            });
            if (photoRes.ok) {
              sentImagesCount += 1;
              if (turn && photoRes.result?.message_id) {
                this.actionStore.attachTurnMessage(turn.turnToken, photoRes.result.message_id);
              }
            } else {
              this.logger?.warn?.('[TelegramBotController] Gửi ảnh preview thất bại:', photoRes.error);
            }
          } catch (error) {
            this.logger?.warn?.('[TelegramBotController] Lỗi gửi ảnh preview:', error);
          }
        }
      } else {
        const caption = `🖼 <b>${escapeTelegramHtml(reviewTitle)}</b>${
          notification.projectName ? ` — <i>${escapeTelegramHtml(notification.projectName)}</i>` : ''
        }\n(Hiển thị 10/${imageSlots.length} ảnh)`;
        try {
          const mediaRes = await this.telegramAdapter.sendMediaGroup({
            botToken,
            chatId,
            filePaths: imageSlots.map((s) => s.absPath),
            caption,
          });
          if (mediaRes.ok) {
            sentImagesCount = Math.min(10, imageSlots.length);
          } else {
            this.logger?.warn?.('[TelegramBotController] Gửi ảnh preview thất bại:', mediaRes.error);
          }
        } catch (error) {
          this.logger?.warn?.('[TelegramBotController] Lỗi gửi ảnh preview:', error);
        }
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

    if (serializedData && imageSlots.length === 0 && audioPaths.length === 0) {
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
    const replyMarkup = buildHumanReviewKeyboard(binding.actionToken, {
      chatEligible: caps.chatEligible,
    });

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
      this.actionStore.markReviewTurnsResolvedByBinding(binding.actionToken);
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

    // Các nút gắn theo từng lượt phản hồi / từng ảnh sử dụng turnToken (tgt_...).
    if (parsed.group === 'rv' && (parsed.action === 'img' || parsed.action === 'use')) {
      await this.handleReviewTurnCallback({
        creds,
        callbackQueryId,
        action: parsed.action,
        turnToken: parsed.token,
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
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      return;
    }

    // Các nút chuyển trạng thái feedback / chat cho Human Review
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
      await this.restoreBindingKeyboard(creds.botToken, binding);
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'chat') {
      await this.handleStartChatSession(creds, callbackQueryId, binding);
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'chat_end') {
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Đã thoát chế độ chat AI.',
      });
      await this.restoreBindingKeyboard(creds.botToken, binding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        textHtml: '↩️ Đã thoát chế độ chat AI. Bạn có thể bấm lại nút trên thẻ chờ duyệt hoặc tin nhắn phản hồi.',
      });
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'cancel_ai') {
      await this.handleCancelInFlightChat(creds, callbackQueryId, binding);
      return;
    }

    // Các nút thực thi domain action -> claim nguyên tử chống bấm đúp.
    const claim = this.actionStore.claimForProcessing(binding.actionToken, [
      'pending',
      'awaiting_feedback',
      'chatting',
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

  async handleReviewTurnCallback({ creds, callbackQueryId, action, turnToken }) {
    const turn = this.actionStore.getReviewTurn(turnToken);
    if (!turn || turn.chatId !== String(creds.chatId)) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Phiên bản này không tồn tại hoặc đã hết hạn.',
      });
      return;
    }

    const binding = this.actionStore.getByToken(turn.parentActionToken);
    if (!binding || binding.chatId !== String(creds.chatId)) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác không tồn tại hoặc đã hết hạn.',
      });
      return;
    }

    if (binding.status === 'resolved' || binding.status === 'expired' || turn.status !== 'active') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: binding.resolutionLabel || 'Bước này đã được xử lý trước đó.',
      });
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      return;
    }

    if (action === 'img') {
      await this.activateChatSession(creds, callbackQueryId, binding, {
        chatMode: 'image',
        chatTargetPath: turn.imageRelativePath || null,
        replyToMessageId: turn.messageId || binding.messageId || null,
      });
      return;
    }

    if (action === 'use') {
      const claim = this.actionStore.claimForProcessing(binding.actionToken, [
        'pending',
        'awaiting_feedback',
        'chatting',
      ]);
      if (!claim.claimed) {
        await this.telegramAdapter.answerCallbackQuery({
          botToken: creds.botToken,
          callbackQueryId,
          text: 'Thao tác đang được xử lý, vui lòng chờ...',
        });
        return;
      }

      if (turn.turnType === 'image_revision') {
        try {
          await this.workflowService.selectHumanReviewImage(
            {
              instanceId: binding.instanceId,
              nodeId: binding.nodeId || undefined,
              relativePath: turn.imageRelativePath,
            },
            { actor: 'telegram-bot' },
          );
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          this.actionStore.resetToPending(binding.actionToken);
          await this.restoreBindingKeyboard(creds.botToken, binding);
          await this.telegramAdapter.answerCallbackQuery({
            botToken: creds.botToken,
            callbackQueryId,
            text: errMsg.slice(0, 180),
            showAlert: true,
          });
          return;
        }

        await this.executeHumanReviewDecision({
          creds,
          callbackQueryId,
          binding: claim.binding,
          decision: 'approve',
          feedback: '',
          versionLabel: `bản ảnh lượt #${turn.turnIndex}`,
          submissionId: `tg_cb_${callbackQueryId}`,
        });
        return;
      }

      await this.executeHumanReviewDecision({
        creds,
        callbackQueryId,
        binding: claim.binding,
        decision: 'approve',
        feedback: '',
        editedData: turn.draftText !== null ? turn.draftText : undefined,
        versionLabel: `bản lượt #${turn.turnIndex}`,
        submissionId: `tg_cb_${callbackQueryId}`,
      });
    }
  }

  async handleStartChatSession(creds, callbackQueryId, binding) {
    const { instance, waitingActivity, capabilities } = this.getWaitingContextForBinding(binding);
    if (!instance || instance.status !== 'waiting' || !waitingActivity) {
      const resolvedLabel = `ℹ️ Bước này đã được xử lý trước đó (${formatShortTime()})`;
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: resolvedLabel,
        resolvedBy: 'system',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, resolvedLabel);
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Bước duyệt này đã kết thúc trước đó.',
      });
      return;
    }

    if (!capabilities?.chatEligible) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Bước này là duyệt tay (chưa nối cổng AI), không thể nhắn tiếp.',
        showAlert: true,
      });
      return;
    }

    const chatMode = capabilities.isImageReview ? 'image' : 'text';
    const defaultTargetPath = capabilities.isImageReview
      ? capabilities.imageSlots[capabilities.imageSlots.length - 1]?.relativePath || null
      : null;

    await this.activateChatSession(creds, callbackQueryId, binding, {
      chatMode,
      chatTargetPath: defaultTargetPath,
      replyToMessageId: binding.messageId || null,
    });
  }

  async activateChatSession(
    creds,
    callbackQueryId,
    binding,
    { chatMode = 'text', chatTargetPath = null, replyToMessageId = null } = {},
  ) {
    const { binding: nextBinding, deactivatedBindings } = this.actionStore.setChatting(
      binding.actionToken,
      { chatMode, chatTargetPath },
    );
    if (!nextBinding) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác đang bận hoặc đã kết thúc.',
      });
      return;
    }

    for (const prev of deactivatedBindings || []) {
      await this.restoreBindingKeyboard(creds.botToken, prev);
    }

    if (binding.messageId) {
      try {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          replyMarkup: buildHumanReviewKeyboard(binding.actionToken, { chatting: true }),
        });
      } catch {
        // Bỏ qua lỗi khi không cập nhật được markup thẻ cũ.
      }
    }

    const isImage = chatMode === 'image';
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: isImage ? 'Hãy nhập prompt chỉnh sửa ảnh bên dưới.' : 'Hãy nhập tin nhắn gửi tới AI.',
    });

    const targetName = chatTargetPath ? path.basename(chatTargetPath) : '';
    const promptTextHtml = isImage
      ? `🖼 <b>Đang bật chế độ chỉnh ảnh AI</b>${
          targetName ? ` (ảnh đang chọn: <code>${escapeTelegramHtml(targetName)}</code>)` : ''
        }.\nNhập yêu cầu chỉnh sửa liên tiếp, hoặc gõ <code>/done</code> để thoát:`
      : '💬 <b>Đang bật chế độ chat tiếp với AI.</b>\nBạn có thể nhắn liên tiếp nhiều câu để chỉnh sửa nội dung, hoặc gõ <code>/done</code> để thoát:';

    const promptRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      textHtml: promptTextHtml,
      replyToMessageId: replyToMessageId || binding.messageId || null,
      replyMarkup: {
        force_reply: true,
        selective: true,
        input_field_placeholder: isImage
          ? 'Nhập yêu cầu chỉnh sửa ảnh cho AI...'
          : 'Nhắn tiếp để AI chỉnh sửa nội dung...',
      },
    });

    if (promptRes.ok && promptRes.result?.message_id) {
      this.actionStore.setChatting(binding.actionToken, {
        chatMode,
        chatTargetPath,
        promptMessageId: promptRes.result.message_id,
      });
    }
  }

  async handleCancelInFlightChat(creds, callbackQueryId, binding) {
    const activeTurn = this.inFlightChatTurns.get(binding.actionToken);
    if (!activeTurn || activeTurn.type !== 'text' || !this.conversationService?.cancelMessage) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Không có lượt gửi AI nào đang chạy.',
      });
      return;
    }

    if (!activeTurn.conversationUid || !activeTurn.projectId) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Chưa xác định được hội thoại để hủy.',
      });
      return;
    }

    activeTurn.cancelled = true;
    const cancelRes = this.conversationService.cancelMessage(activeTurn.projectId, {
      conversationUid: activeTurn.conversationUid,
    });
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: cancelRes?.cancelled ? 'Đang hủy lượt gửi AI...' : 'Lượt gửi đã hoàn tất trước đó.',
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
    const replyToId = message?.reply_to_message?.message_id ?? null;

    // 1. Ưu tiên xử lý luồng nhập góp ý từ chối (`awaiting_feedback`) nếu đang kích hoạt.
    const feedbackBinding =
      (replyToId !== null
        ? this.actionStore.findAwaitingByPrompt(creds.chatId, replyToId)
        : null) || this.actionStore.findLatestAwaitingByChat(creds.chatId);

    if (feedbackBinding) {
      if (!rawText) return;
      if (rawText.toLowerCase() === '/cancel') {
        this.actionStore.resetToPending(feedbackBinding.actionToken);
        await this.restoreBindingKeyboard(creds.botToken, feedbackBinding);
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: feedbackBinding.chatId,
          textHtml: '↩️ Đã hủy nhập góp ý. Bạn có thể bấm lại nút trên tin nhắn chờ duyệt.',
        });
        return;
      }

      const claim = this.actionStore.claimForProcessing(feedbackBinding.actionToken, [
        'awaiting_feedback',
      ]);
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
      return;
    }

    // 2. Xử lý luồng chat liên tục (`chatting`) khi người dùng đã bấm '💬 Nhắn tiếp AI' / '🖼 Chỉnh ảnh này'.
    const chatBinding =
      (replyToId !== null
        ? this.actionStore.findChattingByMessage(creds.chatId, replyToId)
        : null) || this.actionStore.findLatestChattingByChat(creds.chatId);

    if (!chatBinding) return;

    if (!rawText) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml:
          'ℹ️ Hiện bot chỉ hỗ trợ tin nhắn văn bản (chữ) để trao đổi với AI. Gõ <code>/done</code> để thoát chế độ chat.',
      });
      return;
    }

    const lowerCmd = rawText.toLowerCase();
    if (lowerCmd === '/done' || lowerCmd === '/cancel') {
      this.actionStore.resetToPending(chatBinding.actionToken);
      await this.restoreBindingKeyboard(creds.botToken, chatBinding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml: '↩️ Đã thoát chế độ chat AI. Bạn có thể bấm lại nút trên thẻ chờ duyệt hoặc tin nhắn phản hồi.',
      });
      return;
    }

    if (this.inFlightChatTurns.has(chatBinding.actionToken)) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml: '⏳ AI đang xử lý lượt trước, vui lòng đợi phản hồi xong hoặc bấm Hủy.',
      });
      return;
    }

    const { instance, waitingActivity, projectDirectory, capabilities } =
      this.getWaitingContextForBinding(chatBinding);
    if (!instance || instance.status !== 'waiting' || !waitingActivity) {
      const resolvedLabel = `ℹ️ Bước này đã được xử lý trước đó (${formatShortTime()})`;
      this.actionStore.markResolved(chatBinding.actionToken, {
        resolutionLabel: resolvedLabel,
        resolvedBy: 'system',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, chatBinding, resolvedLabel);
      await this.cleanupReviewTurnsMarkup(creds.botToken, chatBinding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml: 'ℹ️ Bước duyệt này đã kết thúc trước đó nên phiên chat AI đã được đóng.',
      });
      return;
    }

    if (chatBinding.chatMode === 'image') {
      await this.executeImageRefineTurn({
        creds,
        binding: chatBinding,
        prompt: rawText,
        replyToMessageId: message.message_id || null,
        projectDirectory,
      });
      return;
    }

    await this.executeTextChatTurn({
      creds,
      binding: chatBinding,
      instance,
      waitingActivity,
      capabilities,
      prompt: rawText,
      replyToMessageId: message.message_id || null,
    });
  }

  async executeTextChatTurn({
    creds,
    binding,
    instance,
    waitingActivity,
    capabilities,
    prompt,
    replyToMessageId,
  }) {
    const meta = capabilities?.meta || waitingActivity?.metadata || {};
    const projectId = binding.projectId || instance?.projectId || null;
    const gatewayConversationKey = meta.conversationKey || null;
    let conversationUid = meta.conversationUid || null;

    if (!this.conversationService || !projectId || (!conversationUid && !gatewayConversationKey)) {
      this.actionStore.resetToPending(binding.actionToken);
      await this.restoreBindingKeyboard(creds.botToken, binding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId,
        textHtml: '⚠️ Bước này chưa sẵn sàng cho hội thoại AI (thiếu ConversationService hoặc conversationKey).',
      });
      return;
    }

    if (!conversationUid && gatewayConversationKey && this.conversationService.getRowByGatewayKey) {
      const existingRow = this.conversationService.getRowByGatewayKey(
        projectId,
        String(gatewayConversationKey),
      );
      conversationUid = existingRow?.conversation_uid || null;
    }

    const placeholderRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      replyToMessageId,
      textHtml: '⏳ <i>Đang gửi yêu cầu tới AI...</i>',
      replyMarkup: conversationUid
        ? {
            inline_keyboard: [
              [{ text: '⏹ Hủy lượt này', callback_data: `rv:cancel_ai:${binding.actionToken}` }],
            ],
          }
        : null,
    });
    const placeholderMsgId = placeholderRes.ok ? (placeholderRes.result?.message_id ?? null) : null;

    const flightState = {
      type: 'text',
      projectId,
      conversationUid,
      cancelled: false,
    };
    this.inFlightChatTurns.set(binding.actionToken, flightState);
    const stopTyping = this.startChatActionHeartbeat(creds.botToken, binding.chatId, 'typing');

    try {
      const result = await this.conversationService.sendMessage(projectId, {
        conversationUid,
        gatewayConversationKey: conversationUid ? null : gatewayConversationKey,
        prompt,
        sourceType: 'human-review-chat',
        instanceId: binding.instanceId,
        nodeId: binding.nodeId || waitingActivity.activityId || null,
        actor: 'telegram-bot',
        origin: 'telegram',
      });

      const replyText = String(result?.assistantMessage?.content || '').trim();
      const resolvedUid = result?.conversation?.conversationUid || conversationUid;
      const assistantMsgId = result?.assistantMessage?.messageId || null;

      const latestBinding = this.actionStore.getByToken(binding.actionToken);
      if (!latestBinding || latestBinding.status === 'resolved' || latestBinding.status === 'expired') {
        if (placeholderMsgId) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: 'ℹ️ Bước duyệt đã hoàn tất trước khi phản hồi AI trả về.',
            replyMarkup: { inline_keyboard: [] },
          });
        }
        return;
      }

      const turnIndex = this.actionStore.getNextTurnIndex(binding.actionToken);
      const turn = this.actionStore.createReviewTurn({
        parentActionToken: binding.actionToken,
        turnType: 'text_reply',
        turnIndex,
        chatId: binding.chatId,
        conversationUid: resolvedUid,
        assistantMessageId: assistantMsgId,
        draftText: replyText,
      });

      const turnKeyboard = buildTextReplyKeyboard(turn.turnToken, binding.actionToken, turnIndex);
      const escapedReply = escapeTelegramHtml(replyText || '(AI trả về nội dung trống)');

      if (replyText.length <= INLINE_TEXT_MAX_CHARS && escapedReply.length <= 3500) {
        const finalHtml =
          `✨ <b>AI phản hồi (Lượt #${turnIndex})</b>\n\n` +
          `<pre>${escapedReply}</pre>\n\n` +
          `<i>Bạn có thể nhắn tiếp để chỉnh sửa, gõ /done để thoát hoặc bấm nút bên dưới để chốt bản này.</i>`;

        if (placeholderMsgId) {
          const editRes = await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: finalHtml.slice(0, 4096),
            replyMarkup: turnKeyboard,
          });
          if (editRes.ok) {
            this.actionStore.attachTurnMessage(turn.turnToken, placeholderMsgId);
            return;
          }
        }

        const sentRes = await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId,
          textHtml: finalHtml.slice(0, 4096),
          replyMarkup: turnKeyboard,
        });
        if (sentRes.ok && sentRes.result?.message_id) {
          this.actionStore.attachTurnMessage(turn.turnToken, sentRes.result.message_id);
        }
        return;
      }

      // Phản hồi dài > 2500 ký tự -> gửi file .txt đầy đủ + trích đoạn kèm nút Duyệt bản này.
      if (placeholderMsgId) {
        const delRes = await this.telegramAdapter.deleteMessage?.({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
        });
        if (!delRes?.ok) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: `✨ Đã nhận phản hồi AI <b>Lượt #${turnIndex}</b> (${replyText.length} ký tự) ở bên dưới.`,
            replyMarkup: { inline_keyboard: [] },
          });
        }
      }

      const safeNode = String(binding.nodeId || 'review').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const docRes = await this.telegramAdapter.sendDocument({
        botToken: creds.botToken,
        chatId: binding.chatId,
        fileName: `ai_${safeNode}_turn_${turnIndex}.txt`,
        contentBuffer: Buffer.from(replyText, 'utf8'),
        mimeType: 'text/plain; charset=utf-8',
        caption: `📄 Phản hồi AI Lượt #${turnIndex} (${replyText.length} ký tự)`,
      });

      const excerpt = `${replyText.slice(0, EXCERPT_CHARS)}...`;
      const excerptHtml =
        `✨ <b>AI phản hồi (Lượt #${turnIndex})</b>\n\n` +
        `<pre>${escapeTelegramHtml(excerpt)}</pre>\n` +
        `${docRes.ok ? '<i>📎 Đã đính kèm tệp đầy đủ ở tin nhắn ngay phía trên.</i>\n' : ''}` +
        `<i>Nhắn tiếp để chỉnh sửa, gõ /done để thoát hoặc bấm nút bên dưới để chốt trọn vẹn bản này.</i>`;

      const excerptRes = await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        textHtml: excerptHtml.slice(0, 4096),
        replyMarkup: turnKeyboard,
      });
      if (excerptRes.ok && excerptRes.result?.message_id) {
        this.actionStore.attachTurnMessage(turn.turnToken, excerptRes.result.message_id);
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const errCode = error?.code || '';
      let noticeHtml;
      if (errCode === 'CONVERSATION_EXPIRED' || errMsg.includes('CONVERSATION_EXPIRED') || errMsg.includes('hết hạn')) {
        noticeHtml =
          '⌛ <b>Phiên hội thoại trên Gateway đã hết hạn.</b>\nVui lòng mở ứng dụng <b>Daily Podcast Studio trên Desktop</b> để khôi phục ngữ cảnh rồi tiếp tục.';
      } else if (errCode === 'CONVERSATION_BUSY' || errCode === 'CONVERSATION_LOCKED_BY_WORKFLOW') {
        noticeHtml = `⏳ ${escapeTelegramHtml(errMsg)}`;
      } else if (flightState.cancelled || errMsg.includes('GATEWAY_ABORTED') || errMsg.includes('đã bị hủy')) {
        noticeHtml = '⏹ Đã hủy lượt gửi AI này. Bạn vẫn có thể nhắn câu mới hoặc gõ <code>/done</code> để thoát.';
      } else {
        noticeHtml = `⚠️ Không thể gửi tin nhắn tới AI: ${escapeTelegramHtml(errMsg)}`;
      }

      if (placeholderMsgId) {
        await this.telegramAdapter.editMessageText({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
          textHtml: noticeHtml,
          replyMarkup: { inline_keyboard: [] },
        });
      } else {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId,
          textHtml: noticeHtml,
        });
      }
    } finally {
      stopTyping();
      this.inFlightChatTurns.delete(binding.actionToken);
    }
  }

  async executeImageRefineTurn({
    creds,
    binding,
    prompt,
    replyToMessageId,
    projectDirectory,
  }) {
    const placeholderRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      replyToMessageId,
      textHtml: '⏳ <i>Đang tạo lại ảnh với AI...</i>',
    });
    const placeholderMsgId = placeholderRes.ok ? (placeholderRes.result?.message_id ?? null) : null;

    this.inFlightChatTurns.set(binding.actionToken, {
      type: 'image',
      cancelled: false,
    });
    const stopUploadAction = this.startChatActionHeartbeat(
      creds.botToken,
      binding.chatId,
      'upload_photo',
    );

    try {
      const updatedState = await this.workflowService.refineHumanReviewImage(
        {
          instanceId: binding.instanceId,
          nodeId: binding.nodeId || undefined,
          prompt,
          targetRelativePath: binding.chatTargetPath || '',
        },
        { actor: 'telegram-bot' },
      );

      const waitingList =
        updatedState?.waitingTasks ||
        this.durableExecutionStore?.listWaitingActivities(binding.instanceId) ||
        [];
      const waitingTask =
        (binding.nodeId
          ? waitingList.find((w) => w.activityId === binding.nodeId)
          : waitingList[0]) || null;

      const revisions = Array.isArray(waitingTask?.metadata?.imageRevisions)
        ? waitingTask.metadata.imageRevisions
        : [];
      const latestRev = revisions[revisions.length - 1] || null;
      const resolvedProjDir =
        projectDirectory ||
        this.durableExecutionStore?.getWorkflowInstance(binding.instanceId)?.projectContext
          ?.projectDirectory ||
        null;
      const newRelPath = latestRev?.asset?.relativePath || '';
      const absPath = resolveExistingMediaPath(
        latestRev?.asset,
        resolvedProjDir,
        IMAGE_EXTENSIONS,
      );

      if (!newRelPath || !absPath) {
        throw new Error('Không tìm thấy tệp ảnh mới sau khi chỉnh sửa.');
      }

      const latestBinding = this.actionStore.getByToken(binding.actionToken);
      if (!latestBinding || latestBinding.status === 'resolved' || latestBinding.status === 'expired') {
        if (placeholderMsgId) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: 'ℹ️ Bước duyệt đã hoàn tất trước khi tạo xong ảnh.',
            replyMarkup: { inline_keyboard: [] },
          });
        }
        return;
      }

      this.actionStore.updateChatTargetPath(binding.actionToken, newRelPath);
      const turnIndex = this.actionStore.getNextTurnIndex(binding.actionToken);
      const turn = this.actionStore.createReviewTurn({
        parentActionToken: binding.actionToken,
        turnType: 'image_revision',
        turnIndex,
        chatId: binding.chatId,
        draftText: prompt,
        imageRelativePath: newRelPath,
      });

      const caption =
        `🖼 <b>Ảnh mới (Lượt #${turnIndex})</b>\n` +
        `📝 <i>${escapeTelegramHtml(prompt.slice(0, 300))}</i>\n` +
        `<i>Nhắn tiếp để chỉnh sửa, gõ /done để thoát hoặc bấm nút bên dưới để chốt ảnh này.</i>`;

      const photoRes = await this.telegramAdapter.sendPhoto({
        botToken: creds.botToken,
        chatId: binding.chatId,
        filePath: absPath,
        caption,
        replyToMessageId,
        replyMarkup: buildImageRevisionKeyboard(turn.turnToken, binding.actionToken, turnIndex),
      });

      if (photoRes.ok && photoRes.result?.message_id) {
        this.actionStore.attachTurnMessage(turn.turnToken, photoRes.result.message_id);
      }

      if (placeholderMsgId) {
        const delRes = await this.telegramAdapter.deleteMessage?.({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
        });
        if (!delRes?.ok) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: `🖼 Đã tạo xong ảnh <b>Lượt #${turnIndex}</b> bên dưới.`,
          });
        }
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const errorHtml = `⚠️ Không thể chỉnh sửa ảnh: ${escapeTelegramHtml(errMsg)}`;
      if (placeholderMsgId) {
        await this.telegramAdapter.editMessageText({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
          textHtml: errorHtml,
        });
      } else {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId,
          textHtml: errorHtml,
        });
      }
    } finally {
      stopUploadAction();
      this.inFlightChatTurns.delete(binding.actionToken);
    }
  }

  async executeHumanReviewDecision({
    creds,
    callbackQueryId,
    binding,
    decision,
    feedback,
    editedData = undefined,
    versionLabel = null,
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
      const existingTurns = this.actionStore.listReviewTurnsByBinding(binding.actionToken);
      const hasGeneratedTurns = existingTurns.some(
        (t) => t.turnType === 'text_reply' || t.turnType === 'image_revision',
      );

      await this.workflowService.completeUserTask(
        {
          instanceId: binding.instanceId,
          nodeId: binding.nodeId || undefined,
          decision,
          feedback: isApprove ? '' : (feedback || DEFAULT_REJECT_FEEDBACK),
          editedData: isApprove && editedData !== undefined ? editedData : undefined,
          submissionId,
        },
        { actor: 'telegram-bot' },
      );

      const shortFeedback =
        !isApprove && feedback && feedback !== DEFAULT_REJECT_FEEDBACK
          ? `: "${feedback.slice(0, 120)}${feedback.length > 120 ? '...' : ''}"`
          : '';
      let approveSuffix = '';
      if (versionLabel) {
        approveSuffix = ` (${versionLabel})`;
      } else if (hasGeneratedTurns) {
        approveSuffix = ' (bản gốc)';
      }

      const statusLine = isApprove
        ? `✅ Đã phê duyệt${approveSuffix} qua Telegram lúc ${formatShortTime()}`
        : `❌ Đã từ chối qua Telegram lúc ${formatShortTime()}${shortFeedback}`;

      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: statusLine,
        resolvedBy: 'telegram-bot',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);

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
        await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      } else {
        this.actionStore.resetToPending(binding.actionToken);
        await this.restoreBindingKeyboard(creds.botToken, binding);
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
  buildTextReplyKeyboard,
  buildImageRevisionKeyboard,
  buildWorkflowFailedKeyboard,
  collectAudioPathsFromWaitingActivity,
  collectImagePathsFromWaitingActivity,
  collectImageSlotsFromWaitingActivity,
  extractReviewCapabilities,
  extractFailureContext,
  parseCallbackData,
  serializeReviewDataForPreview,
  INLINE_TEXT_MAX_CHARS,
  EXCERPT_CHARS,
  MAX_SINGLE_PHOTO_BUTTONS,
  DEFAULT_REJECT_FEEDBACK,
};
