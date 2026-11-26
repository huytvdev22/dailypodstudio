'use strict';

const {
  DEFAULT_DEDUPE_WINDOW_MS,
  NOTIFICATION_EVENT_KEYS,
  normalizeNotificationChannels,
  normalizeNotificationLevel,
} = require('./notification-constants.cjs');
const {
  ChannelAdapterRegistry,
  InAppChannelAdapter,
  OsChannelAdapter,
  TelegramChannelAdapter,
  WebhookChannelAdapter,
} = require('./channel-adapters.cjs');

/**
 * Single Domain Authority cho toàn bộ hệ thống Notification (UI, OS, Telegram, Webhook, Workflow Block, MCP).
 */
class NotificationService {
  constructor({
    store,
    settingsStore,
    domainEventBus = null,
    projectManager = null,
    registry = null,
    app = null,
    NotificationClass = null,
    getMainWindow = null,
    iconPath = null,
    fetchImpl = globalThis.fetch,
    onNotificationClicked = null,
    logger = console,
  }) {
    if (!store) throw new Error('NotificationService yêu cầu NotificationStore.');
    if (!settingsStore) {
      throw new Error('NotificationService yêu cầu NotificationSettingsStore.');
    }

    this.store = store;
    this.settingsStore = settingsStore;
    this.domainEventBus = domainEventBus;
    this.projectManager = projectManager;
    this.app = app;
    this.getMainWindow = getMainWindow;
    this.onNotificationClicked = onNotificationClicked;
    this.logger = logger;
    this.dedupeCache = new Map();
    this.unsubscribeBus = null;
    this.telegramDeliveryInterceptor = null;

    this.registry =
      registry ||
      new ChannelAdapterRegistry([
        new InAppChannelAdapter(),
        new OsChannelAdapter({
          NotificationClass,
          getMainWindow,
          iconPath,
          onNotificationClicked: (notif) => this.handleOsNotificationClick(notif),
          logger,
        }),
        new TelegramChannelAdapter({ fetchImpl }),
        new WebhookChannelAdapter({ fetchImpl }),
      ]);
  }

  setTelegramDeliveryInterceptor(interceptor) {
    this.telegramDeliveryInterceptor =
      typeof interceptor === 'function' ? interceptor : null;
  }

  getChannelAdapter(name) {
    return this.registry.get(name);
  }

  resolveProjectName(projectId) {
    if (!projectId || !this.projectManager) return null;
    try {
      const active = this.projectManager.getActiveProject?.();
      if (active && active.id === projectId && active.name) {
        return active.name;
      }
      const ctx = this.projectManager.resolveProjectContext?.(projectId);
      if (ctx?.name) return ctx.name;
    } catch {
      // Bỏ qua nếu project không nằm trong recent list.
    }
    return null;
  }

  handleOsNotificationClick(notification) {
    if (!notification?.id) return;
    try {
      this.markRead(notification.id, { origin: 'os', actorId: 'user-ui' });
    } catch (error) {
      this.logger?.warn?.('[NotificationService] Lỗi đánh dấu đã đọc khi click OS notif:', error);
    }

    const win = this.getMainWindow?.();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized?.()) {
        win.restore();
      }
      win.show?.();
      win.focus?.();
    }

    if (typeof this.onNotificationClicked === 'function') {
      this.onNotificationClicked(notification);
    }
  }

  syncDockBadge() {
    try {
      const settings = this.settingsStore.getInternalSettings();
      const badge = this.app?.dock?.setBadge;
      if (typeof badge !== 'function') return;

      if (settings.os?.dockBadgeEnabled === false || settings.doNotDisturb) {
        this.app.dock.setBadge('');
        return;
      }
      const unread = this.store.countUnread();
      this.app.dock.setBadge(unread > 0 ? String(unread) : '');
    } catch (error) {
      this.logger?.warn?.('[NotificationService] Không thể cập nhật Dock badge:', error);
    }
  }

  pruneDedupeCache(now, windowMs) {
    if (this.dedupeCache.size < 64) return;
    for (const [key, timestamp] of this.dedupeCache.entries()) {
      if (now - timestamp > Math.max(windowMs, 30000)) {
        this.dedupeCache.delete(key);
      }
    }
  }

  isDeduplicated(dedupeKey, windowMs) {
    if (!dedupeKey || windowMs <= 0) return false;
    const now = Date.now();
    this.pruneDedupeCache(now, windowMs);
    const lastSentAt = this.dedupeCache.get(dedupeKey);
    if (lastSentAt && now - lastSentAt < windowMs) {
      return true;
    }
    this.dedupeCache.set(dedupeKey, now);
    return false;
  }

  emitBusEvent(type, { projectId = null, entityId = null, origin = 'system', actorId = 'system', payload = undefined }) {
    this.domainEventBus?.emit?.({
      type,
      projectId,
      entityId,
      origin,
      actorId,
      payload,
    });
  }

  resolveChannelsForRequest({ ruleKey, explicitChannels, settings }) {
    if (Array.isArray(explicitChannels) && explicitChannels.length > 0) {
      return normalizeNotificationChannels(explicitChannels);
    }
    const rule = ruleKey ? settings.rules?.[ruleKey] : null;
    if (rule && Array.isArray(rule.channels)) {
      return normalizeNotificationChannels(rule.channels);
    }
    return ['in-app', 'os'];
  }

  /**
   * API common để mọi module (DomainEventBus, Workflow Block, IPC, MCP) gửi thông báo.
   */
  async notify(input = {}) {
    const title = String(input.title || '').trim() || 'Daily Podcast Studio';
    const message = String(input.message || '').trim();
    const level = normalizeNotificationLevel(input.level, 'info');
    const category = String(input.category || 'system').trim() || 'system';
    const eventType = input.eventType ? String(input.eventType).trim() : null;
    const ruleKey = input.ruleKey ? String(input.ruleKey).trim() : null;
    const projectId = input.projectId ? String(input.projectId).trim() : null;
    const source = String(input.source || 'system').trim() || 'system';
    const origin = String(input.origin || (source === 'mcp' ? 'mcp' : source === 'ui' ? 'ui' : 'system'));
    const actorId = String(input.actorId || (source === 'mcp' ? 'mcp-agent' : 'system'));
    const dedupeKey = input.dedupeKey ? String(input.dedupeKey).trim() : null;
    const actionTarget = input.actionTarget && typeof input.actionTarget === 'object'
      ? input.actionTarget
      : projectId
        ? { projectId, surface: 'workflow' }
        : null;
    const metadata = input.metadata && typeof input.metadata === 'object' ? input.metadata : {};

    const settings = this.settingsStore.getInternalSettings();
    if (!settings.enabled && input.bypassMasterSwitch !== true) {
      return {
        skipped: true,
        reason: 'Hệ thống thông báo đang tắt.',
        id: null,
        deliveryResults: {},
        failedChannels: [],
        anyDelivered: false,
      };
    }

    const dedupeWindowMs = Number(
      input.dedupeWindowMs ?? settings.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS,
    );
    if (this.isDeduplicated(dedupeKey, dedupeWindowMs)) {
      return {
        deduplicated: true,
        skipped: true,
        reason: 'Thông báo trùng lặp trong cửa sổ chống spam.',
        id: null,
        deliveryResults: {},
        failedChannels: [],
        anyDelivered: false,
      };
    }

    const channelsRequested = this.resolveChannelsForRequest({
      ruleKey,
      explicitChannels: input.channels,
      settings,
    });

    // Luôn bảo đảm giữ lại 'in-app' nếu không chỉ định kênh khác, hoặc cho phép lưu lịch sử khi in-app được bật
    const effectiveChannels =
      channelsRequested.length > 0 ? channelsRequested : ['in-app'];

    const projectName = input.projectName || this.resolveProjectName(projectId);
    const createdAt = new Date().toISOString();

    const storedRecord = this.store.insert({
      category,
      eventType,
      level,
      title,
      message,
      projectId,
      source,
      dedupeKey,
      actionTarget,
      channelsRequested: effectiveChannels,
      deliveryResults: {},
      metadata: {
        ...metadata,
        ...(projectName ? { projectName } : {}),
      },
      createdAt,
    });

    const notificationForAdapters = {
      ...storedRecord,
      projectName,
    };

    const syncResults = {};
    const syncChannels = effectiveChannels.filter((ch) => ch === 'in-app' || ch === 'os');
    const asyncChannels = effectiveChannels.filter((ch) => ch !== 'in-app' && ch !== 'os');

    for (const ch of syncChannels) {
      const adapter = this.registry.get(ch);
      if (!adapter) continue;
      syncResults[ch] = await adapter.send(notificationForAdapters, { settings });
    }

    const updatedAfterSync = this.store.updateDeliveryResults(storedRecord.id, syncResults);
    this.syncDockBadge();

    const inAppRequested = effectiveChannels.includes('in-app');
    const showToast = Boolean(inAppRequested && syncResults['in-app']?.showToast);

    this.emitBusEvent('notification.created', {
      projectId,
      entityId: storedRecord.id,
      origin,
      actorId,
      payload: {
        notification: updatedAfterSync,
        unreadCount: this.store.countUnread(),
        showToast,
        doNotDisturb: settings.doNotDisturb,
      },
    });

    const runExternalDeliveries = async () => {
      if (asyncChannels.length === 0) return {};
      const entries = await Promise.all(
        asyncChannels.map(async (ch) => {
          const adapter = this.registry.get(ch);
          if (!adapter) {
            return [ch, { status: 'skipped', reason: `Không tìm thấy adapter "${ch}".` }];
          }
          try {
            if (ch === 'telegram' && typeof this.telegramDeliveryInterceptor === 'function') {
              const intercepted = await this.telegramDeliveryInterceptor(notificationForAdapters, {
                settings,
              });
              if (intercepted) {
                return [ch, intercepted];
              }
            }
            const res = await adapter.send(notificationForAdapters, { settings });
            return [ch, res];
          } catch (error) {
            return [
              ch,
              {
                status: 'failed',
                error: error instanceof Error ? error.message : String(error),
              },
            ];
          }
        }),
      );

      const externalResults = Object.fromEntries(entries);
      const latestRecord = this.store.updateDeliveryResults(storedRecord.id, externalResults);

      this.emitBusEvent('notification.updated', {
        projectId,
        entityId: storedRecord.id,
        origin,
        actorId,
        payload: {
          notification: latestRecord,
          unreadCount: this.store.countUnread(),
        },
      });

      return externalResults;
    };

    let allResults = { ...syncResults };
    if (input.waitForExternal === true) {
      const externalResults = await runExternalDeliveries();
      allResults = { ...syncResults, ...externalResults };
    } else if (asyncChannels.length > 0) {
      void runExternalDeliveries().catch((error) => {
        this.logger?.error?.('[NotificationService] Lỗi gửi kênh ngoài bất đồng bộ:', error);
      });
    }

    const failedChannels = Object.entries(allResults)
      .filter(([, res]) => res?.status === 'failed')
      .map(([ch]) => ch);
    const anyDelivered = Object.values(allResults).some((res) => res?.status === 'sent');

    return {
      id: storedRecord.id,
      notification: this.store.getById(storedRecord.id),
      deliveryResults: allResults,
      failedChannels,
      anyDelivered,
      deduplicated: false,
      skipped: false,
    };
  }

  /**
   * Lắng nghe sự kiện từ DomainEventBus và tự động bắn thông báo theo routing rules.
   */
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
    // Chặn tuyệt đối vòng lặp vô hạn khi chính NotificationService phát event lên bus.
    if (String(event.type).startsWith('notification.')) return;

    const settings = this.settingsStore.getInternalSettings();
    if (!settings.enabled) return;

    const mapped = this.mapDomainEventToNotification(event);
    if (!mapped) return;

    const rule = settings.rules?.[mapped.ruleKey];
    if (!rule || rule.enabled !== true) return;

    void this.notify({
      ...mapped,
      origin: 'system',
      actorId: 'notification-service',
      waitForExternal: false,
    }).catch((error) => {
      this.logger?.error?.('[NotificationService] Lỗi xử lý domain event:', error);
    });
  }

  mapDomainEventToNotification(event) {
    const projectId = event.projectId || null;
    const projectName = this.resolveProjectName(projectId);
    const suffix = projectName ? ` — ${projectName}` : '';

    switch (event.type) {
      case 'workflow.task.waiting': {
        // Cập nhật revision/chọn ảnh từ bước Human Review đang chờ không phải thẻ chờ duyệt mới.
        if (event.payload?.revisionId || event.payload?.selectedImageRelativePath) {
          return null;
        }
        const instanceId = event.payload?.instanceId || event.entityId || null;
        const nodeId = event.payload?.nodeId || null;
        return {
          ruleKey: NOTIFICATION_EVENT_KEYS.WORKFLOW_WAITING,
          category: 'workflow',
          eventType: event.type,
          level: 'warning',
          title: `Workflow đang chờ duyệt${suffix}`,
          message: 'Một bước Human Review đang cần bạn xem xét và phê duyệt để chạy tiếp.',
          projectId,
          projectName,
          source: 'system',
          dedupeKey: `wf-wait:${instanceId || projectId || 'global'}:${nodeId || 'node'}`,
          actionTarget: {
            projectId,
            surface: 'workflow',
            instanceId,
            nodeId,
          },
        };
      }

      case 'execution.completed': {
        const instanceId = event.payload?.instanceId || event.entityId || null;
        return {
          ruleKey: NOTIFICATION_EVENT_KEYS.WORKFLOW_COMPLETED,
          category: 'workflow',
          eventType: event.type,
          level: 'success',
          title: `Workflow hoàn tất${suffix}`,
          message: 'Luồng xử lý đã chạy xong toàn bộ các bước.',
          projectId,
          projectName,
          source: 'system',
          dedupeKey: `wf-done:${instanceId || projectId || 'global'}`,
          actionTarget: {
            projectId,
            surface: 'workflow',
            instanceId,
          },
        };
      }

      case 'execution.failed': {
        // Người dùng chủ động hủy không phải lỗi thất bại cần báo động.
        if (event.payload?.status === 'cancelled') {
          return null;
        }
        const instanceId = event.payload?.instanceId || event.entityId || null;
        const rawErr = String(event.payload?.error || '').trim();
        const shortErr = rawErr.length > 220 ? `${rawErr.slice(0, 217)}...` : rawErr;
        return {
          ruleKey: NOTIFICATION_EVENT_KEYS.WORKFLOW_FAILED,
          category: 'workflow',
          eventType: event.type,
          level: 'error',
          title: `Workflow gặp lỗi${suffix}`,
          message: shortErr || 'Quá trình thực thi workflow bị gián đoạn.',
          projectId,
          projectName,
          source: 'system',
          dedupeKey: `wf-fail:${instanceId || projectId || 'global'}`,
          actionTarget: {
            projectId,
            surface: 'workflow',
            instanceId,
          },
        };
      }

      case 'conversation.turn.finished': {
        if (event.payload?.error) return null;
        const conversationUid = event.payload?.conversationUid || event.entityId || null;
        return {
          ruleKey: NOTIFICATION_EVENT_KEYS.CONVERSATION_FINISHED,
          category: 'conversation',
          eventType: event.type,
          level: 'info',
          title: `AI đã trả lời xong${suffix}`,
          message: 'Phản hồi mới đã sẵn sàng trong tab Hội thoại.',
          projectId,
          projectName,
          source: 'system',
          dedupeKey: `conv-done:${conversationUid || projectId || 'global'}`,
          actionTarget: {
            projectId,
            surface: 'conversations',
            conversationUid,
          },
        };
      }

      default:
        return null;
    }
  }

  async testChannel(channel, overrideConfig = null) {
    const adapter = this.registry.get(channel);
    if (!adapter) {
      return {
        ok: false,
        channel,
        error: `Kênh "${channel}" không được hỗ trợ.`,
      };
    }

    const internalSettings = this.settingsStore.getInternalSettings();
    const mergedSettings = {
      ...internalSettings,
      doNotDisturb: false,
    };

    const sampleNotification = {
      id: `test_${Date.now()}`,
      category: 'system',
      eventType: 'notification.test',
      level: 'info',
      title: 'Kiểm tra thông báo từ Daily Podcast Studio',
      message: `Kết nối kênh "${channel}" đang hoạt động bình thường.`,
      projectId: null,
      projectName: null,
      source: 'test',
      createdAt: new Date().toISOString(),
    };

    const result = await adapter.send(sampleNotification, {
      settings: mergedSettings,
      overrideConfig,
      force: true,
    });

    return {
      ok: result.status === 'sent',
      channel,
      ...result,
    };
  }

  listNotifications(params = {}) {
    return this.store.list(params);
  }

  markRead(notificationId, { origin = 'ui', actorId = 'user-ui' } = {}) {
    const updated = this.store.markRead(notificationId);
    if (updated) {
      this.syncDockBadge();
      this.emitBusEvent('notification.read', {
        projectId: updated.projectId,
        entityId: updated.id,
        origin,
        actorId,
        payload: {
          notificationId: updated.id,
          unreadCount: this.store.countUnread(),
        },
      });
    }
    return {
      notification: updated,
      unreadCount: this.store.countUnread(),
    };
  }

  markAllRead({ projectId = null, origin = 'ui', actorId = 'user-ui' } = {}) {
    const res = this.store.markAllRead({ projectId });
    this.syncDockBadge();
    this.emitBusEvent('notification.read', {
      projectId,
      origin,
      actorId,
      payload: {
        markAll: true,
        unreadCount: res.unreadCount,
      },
    });
    return res;
  }

  deleteNotification(notificationId, { origin = 'ui', actorId = 'user-ui' } = {}) {
    const deleted = this.store.deleteById(notificationId);
    const unreadCount = this.store.countUnread();
    if (deleted) {
      this.syncDockBadge();
      this.emitBusEvent('notification.cleared', {
        entityId: notificationId,
        origin,
        actorId,
        payload: { notificationId, unreadCount },
      });
    }
    return { deleted, unreadCount };
  }

  clearNotifications({ onlyRead = false, origin = 'ui', actorId = 'user-ui' } = {}) {
    const res = this.store.clearAll({ onlyRead });
    this.syncDockBadge();
    this.emitBusEvent('notification.cleared', {
      origin,
      actorId,
      payload: { onlyRead, unreadCount: res.unreadCount },
    });
    return res;
  }

  getSettings() {
    return this.settingsStore.getPublicSettings();
  }

  saveSettings(patch = {}, { origin = 'ui', actorId = 'user-ui' } = {}) {
    const updated = this.settingsStore.saveSettings(patch);
    this.syncDockBadge();
    this.emitBusEvent('notification.settings.changed', {
      origin,
      actorId,
      payload: { settings: updated },
    });
    return updated;
  }

  setDoNotDisturb(enabled, { origin = 'ui', actorId = 'user-ui' } = {}) {
    return this.saveSettings({ doNotDisturb: Boolean(enabled) }, { origin, actorId });
  }
}

module.exports = {
  NotificationService,
};
