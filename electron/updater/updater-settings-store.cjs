'use strict';

const path = require('node:path');
const { readJsonSafe, writePrivateFileAtomic } = require('../atomic-file.cjs');
const {
  isMaskedSecretValue,
  maskSecretValue,
} = require('../notifications/notification-constants.cjs');
const {
  createSecretCodec,
} = require('../notifications/notification-settings-store.cjs');

const DEFAULT_UPDATER_SETTINGS = Object.freeze({
  autoCheckOnStartup: true,
  includePrerelease: false,
  ignoredVersion: null,
  lastCheckedAt: null,
  githubToken: '',
});

/**
 * Lưu cấu hình App Updater cục bộ tại userData (mã hóa GitHub Token nếu có).
 */
class UpdaterSettingsStore {
  constructor(userDataPath, { safeStorage = null, logger = console } = {}) {
    if (!userDataPath) {
      throw new Error('UpdaterSettingsStore yêu cầu userDataPath.');
    }
    this.settingsPath = path.join(userDataPath, 'updater-settings.json');
    this.logger = logger;
    this.codec = createSecretCodec(safeStorage);
    this.settings = this.loadInternal();
  }

  normalize(raw = {}, existing = DEFAULT_UPDATER_SETTINGS) {
    let nextToken = existing.githubToken || '';
    if (raw.clearGithubToken === true) {
      nextToken = '';
    } else if (typeof raw.githubToken === 'string') {
      const candidate = raw.githubToken.trim();
      if (candidate && !isMaskedSecretValue(candidate)) {
        nextToken = candidate;
      }
    }

    const ignoredVersion =
      raw.ignoredVersion === null
        ? null
        : typeof raw.ignoredVersion === 'string'
          ? raw.ignoredVersion.trim() || null
          : existing.ignoredVersion;

    const lastCheckedAt =
      raw.lastCheckedAt === null
        ? null
        : typeof raw.lastCheckedAt === 'string'
          ? raw.lastCheckedAt
          : existing.lastCheckedAt;

    return {
      autoCheckOnStartup:
        typeof raw.autoCheckOnStartup === 'boolean'
          ? raw.autoCheckOnStartup
          : Boolean(existing.autoCheckOnStartup),
      includePrerelease:
        typeof raw.includePrerelease === 'boolean'
          ? raw.includePrerelease
          : Boolean(existing.includePrerelease),
      ignoredVersion,
      lastCheckedAt,
      githubToken: nextToken,
    };
  }

  loadInternal() {
    const persisted = readJsonSafe(this.settingsPath, null);
    if (!persisted || typeof persisted !== 'object') {
      return { ...DEFAULT_UPDATER_SETTINGS };
    }
    const decryptedToken = persisted.githubToken
      ? this.codec.decrypt(persisted.githubToken)
      : '';
    return this.normalize(
      {
        ...persisted,
        githubToken: decryptedToken,
      },
      DEFAULT_UPDATER_SETTINGS,
    );
  }

  persistInternal(nextSettings) {
    const serialized = {
      ...nextSettings,
      githubToken: nextSettings.githubToken
        ? this.codec.encrypt(nextSettings.githubToken)
        : '',
    };
    writePrivateFileAtomic(this.settingsPath, JSON.stringify(serialized, null, 2));
  }

  getInternalSettings() {
    return { ...this.settings };
  }

  getPublicSettings() {
    return {
      autoCheckOnStartup: this.settings.autoCheckOnStartup,
      includePrerelease: this.settings.includePrerelease,
      ignoredVersion: this.settings.ignoredVersion,
      lastCheckedAt: this.settings.lastCheckedAt,
      hasGithubToken: Boolean(this.settings.githubToken),
      githubTokenMasked: maskSecretValue(this.settings.githubToken),
      secureStorageAvailable: this.codec.isEncryptedStorageAvailable(),
    };
  }

  saveSettings(patch = {}) {
    this.settings = this.normalize(patch, this.settings);
    this.persistInternal(this.settings);
    return this.getPublicSettings();
  }
}

module.exports = {
  UpdaterSettingsStore,
  DEFAULT_UPDATER_SETTINGS,
};
