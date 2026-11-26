'use strict';

const { DEFAULT_EXTERNAL_TIMEOUT_MS } = require('./notification-constants.cjs');

const LEVEL_EMOJI = Object.freeze({
  info: 'ℹ️',
  success: '✅',
  warning: '⚠️',
  error: '❌',
});

function escapeTelegramHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function validateHttpUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return { valid: false, reason: 'Chưa cấu hình URL.' };
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'URL phải dùng giao thức http:// hoặc https://.' };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, reason: 'URL không hợp lệ.' };
  }
}

/**
 * In-app Adapter: dữ liệu được lưu vào SQLite và broadcast qua DomainEventBus
 * để React UI cập nhật Chuông & ToastProvider.
 */
class InAppChannelAdapter {
  constructor() {
    this.name = 'in-app';
  }

  async send(_notification, { settings }) {
    if (settings?.inApp?.enabled === false) {
      return { status: 'skipped', reason: 'Kênh In-app đang tắt.' };
    }
    return {
      status: 'sent',
      showToast: settings?.inApp?.showToast !== false,
    };
  }
}

/**
 * OS Desktop Adapter: dùng Electron Notification API kèm âm thanh mặc định của OS.
 */
class OsChannelAdapter {
  constructor({
    NotificationClass = null,
    getMainWindow = null,
    iconPath = null,
    onNotificationClicked = null,
    logger = console,
  } = {}) {
    this.name = 'os';
    this.NotificationClass = NotificationClass;
    this.getMainWindow = getMainWindow;
    this.iconPath = iconPath;
    this.onNotificationClicked = onNotificationClicked;
    this.logger = logger;
  }

  async send(notification, { settings, force = false } = {}) {
    if (!force && settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }
    if (!force && settings?.os?.enabled === false) {
      return { status: 'skipped', reason: 'Thông báo OS Desktop đang tắt.' };
    }

    const NotificationCtor = this.NotificationClass;
    if (!NotificationCtor) {
      return { status: 'skipped', reason: 'OS Notification không khả dụng trong môi trường này.' };
    }
    if (typeof NotificationCtor.isSupported === 'function' && !NotificationCtor.isSupported()) {
      return { status: 'skipped', reason: 'Hệ điều hành không hỗ trợ OS Notification.' };
    }

    const win = this.getMainWindow?.();
    if (
      !force &&
      settings?.os?.onlyWhenUnfocused &&
      win &&
      typeof win.isDestroyed === 'function' &&
      !win.isDestroyed() &&
      typeof win.isFocused === 'function' &&
      win.isFocused()
    ) {
      return { status: 'skipped', reason: 'Cửa sổ ứng dụng đang được focus.' };
    }

    try {
      const bodyParts = [];
      if (notification.projectName) {
        bodyParts.push(`[${notification.projectName}]`);
      }
      if (notification.message) {
        bodyParts.push(notification.message);
      }

      const osNotif = new NotificationCtor({
        title: notification.title || 'Daily Podcast Studio',
        body: bodyParts.join(' '),
        silent: settings?.os?.soundEnabled === false,
        ...(this.iconPath ? { icon: this.iconPath } : {}),
      });

      if (typeof osNotif.on === 'function') {
        osNotif.on('click', () => {
          try {
            this.onNotificationClicked?.(notification);
          } catch (error) {
            this.logger?.warn?.('[OsChannelAdapter] Lỗi xử lý click notification:', error);
          }
        });
      }

      osNotif.show();
      return { status: 'sent' };
    } catch (error) {
      return {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

/**
 * Telegram Bot Adapter: gọi Bot API sendMessage (không bao giờ lộ token trong log/lỗi).
 */
class TelegramChannelAdapter {
  constructor({ fetchImpl = globalThis.fetch, apiBaseUrl = 'https://api.telegram.org' } = {}) {
    this.name = 'telegram';
    this.fetchImpl = fetchImpl;
    this.apiBaseUrl = String(apiBaseUrl || 'https://api.telegram.org').replace(/\/+$/, '');
  }

  formatMessage(notification) {
    const emoji = LEVEL_EMOJI[notification.level] || 'ℹ️';
    const title = escapeTelegramHtml(notification.title || 'Daily Podcast Studio');
    const message = escapeTelegramHtml(notification.message || '');
    const projectLine = notification.projectName
      ? `\n📁 <i>${escapeTelegramHtml(notification.projectName)}</i>`
      : '';
    return `${emoji} <b>${title}</b>${projectLine}${message ? `\n${message}` : ''}`;
  }

  async send(notification, { settings, overrideConfig = null, force = false } = {}) {
    if (!force && settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }

    const tgConfig = {
      ...(settings?.telegram || {}),
      ...(overrideConfig || {}),
    };

    if (!force && tgConfig.enabled === false) {
      return { status: 'skipped', reason: 'Kênh Telegram đang tắt.' };
    }

    const botToken = String(tgConfig.botToken || '').trim();
    const chatId = String(tgConfig.chatId || '').trim();
    if (!botToken || !chatId) {
      return {
        status: force ? 'failed' : 'skipped',
        ...(force ? { error: 'Thiếu Bot Token hoặc Chat ID của Telegram.' } : { reason: 'Chưa cấu hình Telegram Bot Token / Chat ID.' }),
      };
    }

    if (typeof this.fetchImpl !== 'function') {
      return { status: 'failed', error: 'Fetch API không khả dụng.' };
    }

    const endpoint = `${this.apiBaseUrl}/bot${encodeURIComponent(botToken)}/sendMessage`;
    const startedAt = Date.now();

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chat_id: chatId,
          text: this.formatMessage(notification),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(DEFAULT_EXTERNAL_TIMEOUT_MS),
      });

      const rawText = await response.text();
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!response.ok || (parsed && parsed.ok === false)) {
        const desc = parsed?.description || `HTTP ${response.status}`;
        return {
          status: 'failed',
          statusCode: response.status,
          error: `Telegram API lỗi: ${desc}`,
          durationMs: Date.now() - startedAt,
        };
      }

      return {
        status: 'sent',
        statusCode: response.status,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : String(error);
      const sanitizedMsg = botToken ? rawMsg.split(botToken).join('***') : rawMsg;
      return {
        status: 'failed',
        error: `Không thể gửi Telegram: ${sanitizedMsg}`,
        durationMs: Date.now() - startedAt,
      };
    }
  }
}

/**
 * Generic HTTP Webhook Adapter: gửi POST JSON chuẩn (tương thích Discord, Slack, n8n, custom API).
 */
class WebhookChannelAdapter {
  constructor({ fetchImpl = globalThis.fetch } = {}) {
    this.name = 'webhook';
    this.fetchImpl = fetchImpl;
  }

  buildPayload(notification) {
    const levelTag = String(notification.level || 'info').toUpperCase();
    const projectPrefix = notification.projectName ? `[${notification.projectName}] ` : '';
    const summaryLine = `[${levelTag}] ${projectPrefix}${notification.title}${
      notification.message ? `: ${notification.message}` : ''
    }`;

    return {
      event: 'dps.notification',
      text: summaryLine,
      content: summaryLine,
      notification: {
        id: notification.id,
        level: notification.level,
        category: notification.category,
        eventType: notification.eventType || null,
        title: notification.title,
        message: notification.message,
        projectId: notification.projectId || null,
        projectName: notification.projectName || null,
        source: notification.source || 'system',
        actionTarget: notification.actionTarget || null,
        createdAt: notification.createdAt,
      },
    };
  }

  async send(notification, { settings, overrideConfig = null, force = false } = {}) {
    if (!force && settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }

    const whConfig = {
      ...(settings?.webhook || {}),
      ...(overrideConfig || {}),
    };

    if (!force && whConfig.enabled === false) {
      return { status: 'skipped', reason: 'Kênh Webhook đang tắt.' };
    }

    const check = validateHttpUrl(whConfig.url);
    if (!check.valid) {
      return {
        status: force ? 'failed' : 'skipped',
        ...(force ? { error: `Webhook ${check.reason}` } : { reason: `Webhook ${check.reason}` }),
      };
    }

    if (typeof this.fetchImpl !== 'function') {
      return { status: 'failed', error: 'Fetch API không khả dụng.' };
    }

    const timeoutMs = Math.max(
      1000,
      Math.min(30000, Number(whConfig.timeoutMs || DEFAULT_EXTERNAL_TIMEOUT_MS)),
    );
    const customHeaders =
      whConfig.headers && typeof whConfig.headers === 'object' ? whConfig.headers : {};
    const startedAt = Date.now();

    try {
      const response = await this.fetchImpl(check.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...customHeaders,
        },
        body: JSON.stringify(this.buildPayload(notification)),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        return {
          status: 'failed',
          statusCode: response.status,
          error: `Webhook trả về mã lỗi HTTP ${response.status}`,
          durationMs: Date.now() - startedAt,
        };
      }

      return {
        status: 'sent',
        statusCode: response.status,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        status: 'failed',
        error: `Không thể gửi Webhook: ${error instanceof Error ? error.message : String(error)}`,
        durationMs: Date.now() - startedAt,
      };
    }
  }
}

class ChannelAdapterRegistry {
  constructor(adapters = []) {
    this.adapters = new Map();
    for (const adapter of adapters) {
      if (adapter && adapter.name) {
        this.register(adapter);
      }
    }
  }

  register(adapter) {
    if (!adapter?.name || typeof adapter.send !== 'function') {
      throw new Error('ChannelAdapter phải có `name` và method `send()`.');
    }
    this.adapters.set(adapter.name, adapter);
    return this;
  }

  get(name) {
    return this.adapters.get(name) || null;
  }

  listNames() {
    return Array.from(this.adapters.keys());
  }
}

module.exports = {
  ChannelAdapterRegistry,
  InAppChannelAdapter,
  OsChannelAdapter,
  TelegramChannelAdapter,
  WebhookChannelAdapter,
  escapeTelegramHtml,
  validateHttpUrl,
};
