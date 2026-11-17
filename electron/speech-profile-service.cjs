'use strict';

const path = require('node:path');
const { readJsonSafe, writeAtomicJson } = require('./atomic-file.cjs');
const {
  normalizeSpeechProfile,
  SpeechDomainError,
} = require('./ai-studio-speech-domain.cjs');

const LOCAL_SPEECH_PROFILES_FILE = 'local_speech_profiles.json';

/**
 * Danh sách giọng đọc Gemini TTS chuẩn để gợi ý trên UI (vẫn cho phép nhập tên giọng tuỳ ý).
 */
const GEMINI_TTS_VOICES = Object.freeze([
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
]);

function normalizeProfilePayload(rawProfile = {}) {
  const normalized = normalizeSpeechProfile(rawProfile);
  const [speaker1, speaker2] = normalized.characters;
  return {
    InputValue1: speaker1.name,
    Voice1: speaker1.voice,
    InputValue2: speaker2.name,
    Voice2: speaker2.voice,
    scene: normalized.scene || '',
    sampleContext: normalized.sampleContext || '',
  };
}

function createServiceError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Single Domain Authority cho quản lý Speech Profiles (kết hợp local CRUD + cloud sync).
 * Tách file local_speech_profiles.json để FirestoreSync không ghi đè mất profile tự tạo.
 */
class SpeechProfileService {
  constructor({
    userDataPath,
    syncManager = null,
    onChanged = null,
    logger = console,
  } = {}) {
    if (!userDataPath) {
      throw new Error('SpeechProfileService cần userDataPath.');
    }

    this.userDataPath = userDataPath;
    this.localProfilesPath = path.join(userDataPath, LOCAL_SPEECH_PROFILES_FILE);
    this.syncManager = syncManager;
    this.onChanged = onChanged;
    this.logger = logger;
  }

  #readLocalState() {
    const raw = readJsonSafe(this.localProfilesPath, null);
    return {
      profiles:
        raw?.profiles && typeof raw.profiles === 'object' && !Array.isArray(raw.profiles)
          ? raw.profiles
          : {},
      activeProfileName:
        typeof raw?.activeProfileName === 'string' && raw.activeProfileName.trim()
          ? raw.activeProfileName.trim()
          : null,
      deletedSyncedNames: Array.isArray(raw?.deletedSyncedNames)
        ? raw.deletedSyncedNames.map((item) => String(item).trim()).filter(Boolean)
        : [],
    };
  }

  #writeLocalState(state) {
    writeAtomicJson(this.localProfilesPath, {
      profiles: state.profiles || {},
      activeProfileName: state.activeProfileName || null,
      deletedSyncedNames: [...new Set(state.deletedSyncedNames || [])],
      updatedAt: new Date().toISOString(),
    });
  }

  #readSyncedState() {
    if (this.syncManager?.getLocalSpeechProfiles) {
      const synced = this.syncManager.getLocalSpeechProfiles();
      return {
        profiles:
          synced?.profiles && typeof synced.profiles === 'object' ? synced.profiles : {},
        activeProfileName:
          typeof synced?.activeProfileName === 'string' ? synced.activeProfileName : null,
      };
    }

    const fallbackSynced = readJsonSafe(
      path.join(this.userDataPath, 'synced_speech_profiles.json'),
      { profiles: {}, activeProfileName: 'default' },
    );
    return {
      profiles:
        fallbackSynced?.profiles && typeof fallbackSynced.profiles === 'object'
          ? fallbackSynced.profiles
          : {},
      activeProfileName:
        typeof fallbackSynced?.activeProfileName === 'string'
          ? fallbackSynced.activeProfileName
          : null,
    };
  }

  #notifyChanged(payload) {
    if (typeof this.onChanged !== 'function') return;
    try {
      this.onChanged({
        ...payload,
        occurredAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.error?.(
        '[SpeechProfileService] Lỗi khi phát sự kiện thay đổi:',
        error,
      );
    }
  }

  getProfiles() {
    const local = this.#readLocalState();
    const synced = this.#readSyncedState();
    const deletedSet = new Set(local.deletedSyncedNames);

    const profiles = {};
    const profileSources = {};

    for (const [name, value] of Object.entries(synced.profiles || {})) {
      if (deletedSet.has(name) || !value || typeof value !== 'object') continue;
      profiles[name] = value;
      profileSources[name] = 'synced';
    }

    for (const [name, value] of Object.entries(local.profiles || {})) {
      if (!value || typeof value !== 'object') continue;
      profiles[name] = value;
      profileSources[name] = Object.prototype.hasOwnProperty.call(
        synced.profiles || {},
        name,
      )
        ? 'overridden'
        : 'local';
    }

    const availableNames = Object.keys(profiles);
    let activeProfileName = local.activeProfileName;
    if (!activeProfileName || !profiles[activeProfileName]) {
      if (synced.activeProfileName && profiles[synced.activeProfileName]) {
        activeProfileName = synced.activeProfileName;
      } else {
        activeProfileName = availableNames[0] || 'default';
      }
    }

    return {
      profiles,
      activeProfileName,
      profileSources,
    };
  }

  saveProfile(
    { name, originalName = null, profile, setAsActive = false } = {},
    { actor = 'user-ui' } = {},
  ) {
    const targetName = String(name ?? '').trim();
    if (!targetName) {
      throw createServiceError('VALIDATION_ERROR', 'Tên Speech Profile không được để trống.');
    }

    let normalizedProfile;
    try {
      normalizedProfile = normalizeProfilePayload(profile);
    } catch (error) {
      if (error instanceof SpeechDomainError) {
        throw createServiceError('VALIDATION_ERROR', error.message);
      }
      throw error;
    }

    const local = this.#readLocalState();
    const currentMerged = this.getProfiles();
    const trimmedOriginal = originalName ? String(originalName).trim() : null;

    if (trimmedOriginal && trimmedOriginal !== targetName) {
      if (!currentMerged.profiles[trimmedOriginal]) {
        throw createServiceError(
          'NOT_FOUND',
          `Không tìm thấy Speech Profile "${trimmedOriginal}" để đổi tên.`,
        );
      }
      if (currentMerged.profiles[targetName]) {
        throw createServiceError(
          'CONFLICT',
          `Đã tồn tại Speech Profile tên "${targetName}".`,
        );
      }

      delete local.profiles[trimmedOriginal];
      if (!local.deletedSyncedNames.includes(trimmedOriginal)) {
        const synced = this.#readSyncedState();
        if (Object.prototype.hasOwnProperty.call(synced.profiles || {}, trimmedOriginal)) {
          local.deletedSyncedNames.push(trimmedOriginal);
        }
      }
      if (local.activeProfileName === trimmedOriginal) {
        local.activeProfileName = targetName;
      }
    }

    local.profiles[targetName] = {
      ...normalizedProfile,
      updatedAt: new Date().toISOString(),
    };
    local.deletedSyncedNames = local.deletedSyncedNames.filter(
      (item) => item !== targetName,
    );

    if (setAsActive || (!local.activeProfileName && Object.keys(currentMerged.profiles).length === 0)) {
      local.activeProfileName = targetName;
    }

    this.#writeLocalState(local);
    const data = this.getProfiles();
    this.#notifyChanged({
      type: 'speech-profile.saved',
      profileName: targetName,
      actor,
    });

    return {
      name: targetName,
      profile: data.profiles[targetName],
      data,
    };
  }

  deleteProfile({ name } = {}, { actor = 'user-ui' } = {}) {
    const targetName = String(name ?? '').trim();
    if (!targetName) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu tên Speech Profile cần xoá.');
    }

    const currentMerged = this.getProfiles();
    if (!currentMerged.profiles[targetName]) {
      throw createServiceError(
        'NOT_FOUND',
        `Không tìm thấy Speech Profile "${targetName}".`,
      );
    }

    const local = this.#readLocalState();
    const synced = this.#readSyncedState();

    delete local.profiles[targetName];
    if (
      Object.prototype.hasOwnProperty.call(synced.profiles || {}, targetName) &&
      !local.deletedSyncedNames.includes(targetName)
    ) {
      local.deletedSyncedNames.push(targetName);
    }

    if (local.activeProfileName === targetName) {
      const remaining = Object.keys(currentMerged.profiles).filter(
        (key) => key !== targetName,
      );
      local.activeProfileName = remaining[0] || null;
    }

    this.#writeLocalState(local);
    const data = this.getProfiles();
    this.#notifyChanged({
      type: 'speech-profile.deleted',
      profileName: targetName,
      actor,
    });

    return {
      deletedName: targetName,
      data,
    };
  }

  setActiveProfile({ name } = {}, { actor = 'user-ui' } = {}) {
    const targetName = String(name ?? '').trim();
    if (!targetName) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu tên Speech Profile cần đặt làm mặc định.');
    }

    const currentMerged = this.getProfiles();
    if (!currentMerged.profiles[targetName]) {
      throw createServiceError(
        'NOT_FOUND',
        `Không tìm thấy Speech Profile "${targetName}".`,
      );
    }

    const local = this.#readLocalState();
    local.activeProfileName = targetName;
    this.#writeLocalState(local);

    const data = this.getProfiles();
    this.#notifyChanged({
      type: 'speech-profile.active-changed',
      profileName: targetName,
      actor,
    });

    return {
      activeProfileName: data.activeProfileName,
      data,
    };
  }

  resolveProfile(profileOrName) {
    if (
      profileOrName &&
      typeof profileOrName === 'object' &&
      (profileOrName.InputValue1 || profileOrName.Voice1)
    ) {
      return profileOrName;
    }

    const requestedName =
      typeof profileOrName === 'string'
        ? profileOrName.trim()
        : String(profileOrName?.profileName || '').trim();
    const data = this.getProfiles();
    const profiles = data.profiles || {};

    if (requestedName && profiles[requestedName]) {
      return profiles[requestedName];
    }

    const activeName = data.activeProfileName;
    if (activeName && profiles[activeName]) {
      return profiles[activeName];
    }

    return Object.values(profiles)[0] || profileOrName;
  }
}

module.exports = {
  GEMINI_TTS_VOICES,
  LOCAL_SPEECH_PROFILES_FILE,
  SpeechProfileService,
};
