// electron/firestore-sync.cjs
// Đồng bộ kịch bản (configs) và profile giọng đọc (speech_profiles) từ Firebase Firestore
const path = require('node:path');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

const PROJECT_ID = 'chatgpt-content-helper-ex';
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

/**
 * Chuyển đổi định dạng fields của Firestore REST API thành JavaScript Object thuần
 */
function parseFirestoreFields(fields) {
  if (!fields) return {};
  const result = {};
  for (const [key, val] of Object.entries(fields)) {
    if (val.stringValue !== undefined) {
      result[key] = val.stringValue;
    } else if (val.booleanValue !== undefined) {
      result[key] = val.booleanValue;
    } else if (val.integerValue !== undefined) {
      result[key] = parseInt(val.integerValue, 10);
    } else if (val.doubleValue !== undefined) {
      result[key] = parseFloat(val.doubleValue);
    } else if (val.mapValue !== undefined) {
      result[key] = parseFirestoreFields(val.mapValue.fields);
    } else if (val.arrayValue !== undefined) {
      result[key] = (val.arrayValue.values || []).map(item => {
        if (item.stringValue !== undefined) return item.stringValue;
        if (item.mapValue !== undefined) return parseFirestoreFields(item.mapValue.fields);
        return item;
      });
    } else {
      result[key] = val;
    }
  }
  return result;
}

class FirestoreSyncManager {
  constructor(userDataPath) {
    this.userDataPath = userDataPath;
    this.configsPath = path.join(userDataPath, 'synced_configs.json');
    this.speechProfilesPath = path.join(userDataPath, 'synced_speech_profiles.json');
  }

  getLocalConfigs() {
    return readJsonSafe(this.configsPath, { scenarioTemplates: [] });
  }

  getLocalSpeechProfiles() {
    return readJsonSafe(this.speechProfilesPath, { profiles: {}, activeProfileName: 'default' });
  }

  /**
   * Tải toàn bộ cấu hình từ Firestore về cho email chỉ định
   * @param {string} email - Email tài khoản Google
   * @param {string} accessToken - Token nếu có
   */
  async syncFromCloud(email, accessToken = null) {
    if (!email) throw new Error('Cần cung cấp địa chỉ email để đồng bộ');

    const headers = { 'Content-Type': 'application/json' };
    if (accessToken) {
      headers['Authorization'] = `Bearer ${accessToken}`;
    }

    const results = {
      email,
      timestamp: new Date().toISOString(),
      configs: null,
      speechProfiles: null,
      errors: []
    };

    // 1. Đồng bộ collection 'configs' (Kịch bản & Scenario templates)
    try {
      const configUrl = `${FIRESTORE_BASE_URL}/configs/${encodeURIComponent(email)}`;
      const res = await fetch(configUrl, { headers });
      if (res.ok) {
        const json = await res.json();
        const data = parseFirestoreFields(json.fields);
        results.configs = data;
        writeAtomicJson(this.configsPath, data);
      } else if (res.status === 404) {
        console.warn(`[FirestoreSync] Không tìm thấy configs cho email ${email}`);
      } else {
        const errText = await res.text();
        results.errors.push(`Lỗi tải configs: HTTP ${res.status} - ${errText}`);
      }
    } catch (err) {
      results.errors.push(`Lỗi mạng tải configs: ${err.message}`);
    }

    // 2. Đồng bộ collection 'speech_profiles' (Cấu hình giọng đọc Google AI Studio)
    try {
      const speechUrl = `${FIRESTORE_BASE_URL}/speech_profiles/${encodeURIComponent(email)}`;
      const res = await fetch(speechUrl, { headers });
      if (res.ok) {
        const json = await res.json();
        const data = parseFirestoreFields(json.fields);
        results.speechProfiles = data;
        writeAtomicJson(this.speechProfilesPath, data);
      } else if (res.status === 404) {
        console.warn(`[FirestoreSync] Không tìm thấy speech_profiles cho email ${email}`);
      } else {
        const errText = await res.text();
        results.errors.push(`Lỗi tải speech_profiles: HTTP ${res.status} - ${errText}`);
      }
    } catch (err) {
      results.errors.push(`Lỗi mạng tải speech_profiles: ${err.message}`);
    }

    return results;
  }
}

module.exports = { FirestoreSyncManager };
