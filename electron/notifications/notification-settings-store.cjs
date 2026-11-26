'use strict';

const path = require('node:path');
const { readJsonSafe, writePrivateFileAtomic } = require('../atomic-file.cjs');
const {
  DEFAULT_DEDUPE_WINDOW_MS,
  DEFAULT_EXTERNAL_TIMEOUT_MS,
  DEFAULT_NOTIFICATION_RULES,
  DEFAULT_NOTIFICATION_SETTINGS,
  isMaskedSecretValue,
  maskSecretValue,
  normalizeNotificationChannels,
} = require('./notification-constants.cjs');

const ENCRYPTED_PREFIX = 'enc:v1:';

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeHeadersObject(rawHeaders) {
  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) {
    return {};
  }
  const normalized = {};
  for (const [key, val] of Object.entries(rawHeaders)) {
    const trimmedKey = String(key || '').trim();
    if (!trimmedKey) continue;
    normalized[trimmedKey] = String(val ?? '');
  }
  return normalized;
}

function createSecretCodec(safeStorage = null) {
  const canEncrypt = () => {
    try {
      return Boolean(
        safeStorage &&
          typeof safeStorage.isEncryptionAvailable === 'function' &&
          safeStorage.isEncryptionAvailable() &&
          typeof safeStorage.encryptString === 'function' &&
          typeof safeStorage.decryptString === 'function',
      );
    } catch {
      return false;
    }
  };

  return {
    isEncryptedStorageAvailable: canEncrypt,
    encrypt(plainText) {
      const text = String(plainText || '');
      if (!text) return '';
      if (!canEncrypt()) return text;
      const encryptedBuf = safeStorage.encryptString(text);
      return `${ENCRYPTED_PREFIX}${encryptedBuf.toString('base64')}`;
    },
    decrypt(storedValue) {
      const text = String(storedValue || '');
      if (!text) return '';
      if (!text.startsWith(ENCRYPTED_PREFIX)) return text;
      if (!canEncrypt()) return '';
      try {
        const buf = Buffer.from(text.slice(ENCRYPTED_PREFIX.length), 'base64');
        return safeStorage.decryptString(buf);
      } catch {
        return '';
      }
    },
  };
}

/**
 * Lưu trữ cấu hình Notification cục bộ tại userData (không sync Firestore).
 * Secret như Telegram botToken và Webhook headers được mã hóa qua safeStorage nếu khả dụng.
 */
class NotificationSettingsStore {
  constructor(userDataPath, { safeStorage = null, logger = console } = {}) {
    if (!userDataPath) {
      throw new Error('NotificationSettingsStore yêu cầu userDataPath.');
    }
    this.settingsPath = path.join(userDataPath, 'notification-settings.json');
    this.logger = logger;
    this.codec = createSecretCodec(safeStorage);
    this.settings = this.loadInternal();
  }

  normalizeSettingsShape(raw = {}, existingInternal = null) {
    const base = clonePlain(DEFAULT_NOTIFICATION_SETTINGS);
    const prev = existingInternal || base;

    const nextRules = {};
    for (const [ruleKey, defaultRule] of Object.entries(DEFAULT_NOTIFICATION_RULES)) {
      const incomingRule = raw.rules?.[ruleKey];
      const prevRule = prev.rules?.[ruleKey] || defaultRule;
      nextRules[ruleKey] = {
        enabled:
          typeof incomingRule?.enabled === 'boolean'
            ? incomingRule.enabled
            : Boolean(prevRule.enabled),
        channels: Array.isArray(incomingRule?.channels)
          ? normalizeNotificationChannels(incomingRule.channels, defaultRule.channels)
          : normalizeNotificationChannels(prevRule.channels, defaultRule.channels),
      };
    }

    let nextBotToken = prev.telegram?.botToken || '';
    if (raw.telegram?.clearBotToken === true) {
      nextBotToken = '';
    } else if (typeof raw.telegram?.botToken === 'string') {
      const candidate = raw.telegram.botToken.trim();
      if (candidate === '') {
        nextBotToken = prev.telegram?.botToken || '';
      } else if (!isMaskedSecretValue(candidate)) {
        nextBotToken = candidate;
      }
    }

    let nextHeaders = normalizeHeadersObject(prev.webhook?.headers);
    if (raw.webhook?.clearHeaders === true) {
      nextHeaders = {};
    } else if (
      raw.webhook?.headers &&
      typeof raw.webhook.headers === 'object' &&
      !Array.isArray(raw.webhook.headers)
    ) {
      const incomingHeaders = normalizeHeadersObject(raw.webhook.headers);
      const merged = {};
      for (const [key, val] of Object.entries(incomingHeaders)) {
        if (isMaskedSecretValue(val) && Object.prototype.hasOwnProperty.call(nextHeaders, key)) {
          merged[key] = nextHeaders[key];
        } else if (!isMaskedSecretValue(val)) {
          merged[key] = val;
        }
      }
      nextHeaders = merged;
    }

    const dedupeWindowMs = Number(raw.dedupeWindowMs ?? prev.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS);
    const timeoutMs = Number(raw.webhook?.timeoutMs ?? prev.webhook?.timeoutMs ?? DEFAULT_EXTERNAL_TIMEOUT_MS);

    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : Boolean(prev.enabled),
      doNotDisturb:
        typeof raw.doNotDisturb === 'boolean' ? raw.doNotDisturb : Boolean(prev.doNotDisturb),
      dedupeWindowMs: Number.isFinite(dedupeWindowMs)
        ? Math.max(0, Math.min(60000, dedupeWindowMs))
        : DEFAULT_DEDUPE_WINDOW_MS,
      os: {
        enabled:
          typeof raw.os?.enabled === 'boolean' ? raw.os.enabled : Boolean(prev.os?.enabled ?? true),
        soundEnabled:
          typeof raw.os?.soundEnabled === 'boolean'
            ? raw.os.soundEnabled
            : Boolean(prev.os?.soundEnabled ?? true),
        onlyWhenUnfocused:
          typeof raw.os?.onlyWhenUnfocused === 'boolean'
            ? raw.os.onlyWhenUnfocused
            : Boolean(prev.os?.onlyWhenUnfocused ?? false),
        dockBadgeEnabled:
          typeof raw.os?.dockBadgeEnabled === 'boolean'
            ? raw.os.dockBadgeEnabled
            : Boolean(prev.os?.dockBadgeEnabled ?? true),
      },
      inApp: {
        enabled:
          typeof raw.inApp?.enabled === 'boolean'
            ? raw.inApp.enabled
            : Boolean(prev.inApp?.enabled ?? true),
        showToast:
          typeof raw.inApp?.showToast === 'boolean'
            ? raw.inApp.showToast
            : Boolean(prev.inApp?.showToast ?? true),
      },
      telegram: {
        enabled:
          typeof raw.telegram?.enabled === 'boolean'
            ? raw.telegram.enabled
            : Boolean(prev.telegram?.enabled ?? false),
        interactiveEnabled:
          typeof raw.telegram?.interactiveEnabled === 'boolean'
            ? raw.telegram.interactiveEnabled
            : Boolean(prev.telegram?.interactiveEnabled ?? true),
        liveTimelineEnabled:
          typeof raw.telegram?.liveTimelineEnabled === 'boolean'
            ? raw.telegram.liveTimelineEnabled
            : Boolean(prev.telegram?.liveTimelineEnabled ?? true),
        botToken: nextBotToken,
        chatId:
          typeof raw.telegram?.chatId === 'string'
            ? raw.telegram.chatId.trim()
            : String(prev.telegram?.chatId || '').trim(),
        parseMode: raw.telegram?.parseMode === 'MarkdownV2' ? 'MarkdownV2' : 'HTML',
      },
      webhook: {
        enabled:
          typeof raw.webhook?.enabled === 'boolean'
            ? raw.webhook.enabled
            : Boolean(prev.webhook?.enabled ?? false),
        url:
          typeof raw.webhook?.url === 'string'
            ? raw.webhook.url.trim()
            : String(prev.webhook?.url || '').trim(),
        method: 'POST',
        headers: nextHeaders,
        timeoutMs: Number.isFinite(timeoutMs)
          ? Math.max(1000, Math.min(30000, timeoutMs))
          : DEFAULT_EXTERNAL_TIMEOUT_MS,
      },
      rules: nextRules,
    };
  }

  loadInternal() {
    const persisted = readJsonSafe(this.settingsPath, null);
    if (!persisted || typeof persisted !== 'object') {
      return clonePlain(DEFAULT_NOTIFICATION_SETTINGS);
    }

    const decryptedTelegramToken = persisted.telegram?.botToken
      ? this.codec.decrypt(persisted.telegram.botToken)
      : '';

    let decryptedHeaders = {};
    if (typeof persisted.webhook?.encryptedHeaders === 'string' && persisted.webhook.encryptedHeaders) {
      try {
        const json = this.codec.decrypt(persisted.webhook.encryptedHeaders);
        decryptedHeaders = json ? JSON.parse(json) : {};
      } catch {
        decryptedHeaders = {};
      }
    } else if (persisted.webhook?.headers && typeof persisted.webhook.headers === 'object') {
      decryptedHeaders = persisted.webhook.headers;
    }

    const hydrated = {
      ...persisted,
      telegram: {
        ...(persisted.telegram || {}),
        botToken: decryptedTelegramToken,
      },
      webhook: {
        ...(persisted.webhook || {}),
        headers: decryptedHeaders,
      },
    };

    return this.normalizeSettingsShape(hydrated, clonePlain(DEFAULT_NOTIFICATION_SETTINGS));
  }

  persistInternal(nextSettings) {
    const serialized = {
      ...nextSettings,
      telegram: {
        ...nextSettings.telegram,
        botToken: nextSettings.telegram.botToken
          ? this.codec.encrypt(nextSettings.telegram.botToken)
          : '',
      },
      webhook: {
        enabled: nextSettings.webhook.enabled,
        url: nextSettings.webhook.url,
        method: nextSettings.webhook.method,
        timeoutMs: nextSettings.webhook.timeoutMs,
        encryptedHeaders:
          Object.keys(nextSettings.webhook.headers || {}).length > 0
            ? this.codec.encrypt(JSON.stringify(nextSettings.webhook.headers))
            : '',
      },
    };
    writePrivateFileAtomic(this.settingsPath, JSON.stringify(serialized, null, 2));
  }

  getInternalSettings() {
    return clonePlain(this.settings);
  }

  getPublicSettings() {
    const internal = this.settings;
    const maskedHeaders = {};
    for (const [key, val] of Object.entries(internal.webhook.headers || {})) {
      maskedHeaders[key] = maskSecretValue(val);
    }

    return {
      enabled: internal.enabled,
      doNotDisturb: internal.doNotDisturb,
      dedupeWindowMs: internal.dedupeWindowMs,
      secureStorageAvailable: this.codec.isEncryptedStorageAvailable(),
      os: { ...internal.os },
      inApp: { ...internal.inApp },
      telegram: {
        enabled: internal.telegram.enabled,
        interactiveEnabled: internal.telegram.interactiveEnabled !== false,
        liveTimelineEnabled: internal.telegram.liveTimelineEnabled !== false,
        hasBotToken: Boolean(internal.telegram.botToken),
        botTokenMasked: maskSecretValue(internal.telegram.botToken),
        chatId: internal.telegram.chatId,
        parseMode: internal.telegram.parseMode,
      },
      webhook: {
        enabled: internal.webhook.enabled,
        url: internal.webhook.url,
        method: internal.webhook.method,
        timeoutMs: internal.webhook.timeoutMs,
        hasHeaders: Object.keys(internal.webhook.headers || {}).length > 0,
        headerKeys: Object.keys(internal.webhook.headers || {}),
        headersMasked: maskedHeaders,
      },
      rules: clonePlain(internal.rules),
    };
  }

  saveSettings(patch = {}) {
    const normalized = this.normalizeSettingsShape(patch, this.settings);
    this.settings = normalized;
    this.persistInternal(normalized);
    return this.getPublicSettings();
  }
}

module.exports = {
  NotificationSettingsStore,
  createSecretCodec,
};
