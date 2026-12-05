// electron/firestore-sync.cjs
// Đồng bộ kịch bản (configs) và profile giọng đọc (speech_profiles) từ Firebase Firestore
const path = require('node:path');
const crypto = require('node:crypto');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

const PROJECT_ID = 'chatgpt-content-helper-ex';
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const SCENARIO_LIBRARY_COLLECTION = 'scenario_libraries';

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

function toFirestoreValue(value) {
  if (value === null) return { nullValue: null };
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (
    typeof value === 'number' &&
    Number.isInteger(value)
  ) {
    return { integerValue: String(value) };
  }
  if (typeof value === 'number') {
    return { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map(toFirestoreValue),
      },
    };
  }
  if (value && typeof value === 'object') {
    return {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            toFirestoreValue(item),
          ]),
        ),
      },
    };
  }
  return { stringValue: String(value ?? '') };
}

function createScenarioId() {
  return crypto.randomUUID();
}

function requireScenarioTemplatesArray(configs) {
  if (!Array.isArray(configs?.scenarioTemplates)) {
    throw new Error(
      'Không thể cập nhật Scenario: nguồn dữ liệu cũ không dùng scenarioTemplates dạng mảng.',
    );
  }
  return configs.scenarioTemplates;
}

function getScenarioTemplatesForCreate(configs) {
  if (configs?.scenarioTemplates === undefined) {
    return [];
  }

  return requireScenarioTemplatesArray(configs);
}

function getStoredScenarioId(scenario) {
  const id = String(
    scenario?.id || scenario?.scenarioId || '',
  ).trim();
  return id || null;
}

function findLegacyScenarioIndex(
  scenarios,
  reference,
) {
  const index = Number(reference?.index);
  const title = String(reference?.title || '').trim();

  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= scenarios.length
  ) {
    throw new Error(
      'Không tìm thấy vị trí Scenario cần gán ID.',
    );
  }

  const scenario = scenarios[index];
  const scenarioTitle = String(
    scenario?.title || scenario?.name || '',
  ).trim();

  if (
    !scenario ||
    typeof scenario !== 'object' ||
    Array.isArray(scenario) ||
    (title && scenarioTitle !== title)
  ) {
    throw new Error(
      'Scenario đã thay đổi kể từ khi danh sách được tải. Hãy đồng bộ lại trước khi gán ID.',
    );
  }

  return index;
}

function normalizeLegacyScenarioReference(
  configs,
  reference,
) {
  const sourceType = String(
    reference?.sourceType || '',
  ).trim();

  if (sourceType === 'scenarioTemplates') {
    const scenarios = requireScenarioTemplatesArray(
      configs,
    );
    const index = findLegacyScenarioIndex(
      scenarios,
      reference,
    );
    return {
      scenario: scenarios[index],
      source: {
        type: 'scenarioTemplates',
        index,
        title: String(
          scenarios[index]?.title ||
            scenarios[index]?.name ||
            '',
        ).trim(),
      },
    };
  }

  const key = String(
    reference?.key || reference?.title || '',
  ).trim();
  if (!key || !Object.hasOwn(configs || {}, key)) {
    throw new Error(
      'Không tìm thấy Scenario legacy được chọn.',
    );
  }

  const value = configs[key];
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new Error(
      'Scenario legacy được chọn không có cấu trúc hợp lệ.',
    );
  }

  return {
    scenario: {
      ...value,
      title:
        String(value.title || value.name || key).trim() ||
        key,
    },
    source: {
      type: 'legacy-config-key',
      key,
      title: key,
    },
  };
}

class FirestoreSyncManager {
  constructor(userDataPath) {
    this.userDataPath = userDataPath;
    this.configsPath = path.join(userDataPath, 'synced_configs.json');
    this.speechProfilesPath = path.join(userDataPath, 'synced_speech_profiles.json');
    this.scenarioLibraryPath = path.join(
      userDataPath,
      'scenario_library.json',
    );
  }

  getLocalConfigs() {
    return readJsonSafe(this.configsPath, { scenarioTemplates: [] });
  }

  getLocalSpeechProfiles() {
    return readJsonSafe(this.speechProfilesPath, { profiles: {}, activeProfileName: 'default' });
  }

  getLocalScenarioLibrary() {
    return readJsonSafe(this.scenarioLibraryPath, {
      scenarios: [],
      syncedAt: null,
    });
  }

  getFirestoreHeaders(accessToken = null) {
    const headers = {
      'Content-Type': 'application/json',
    };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    return headers;
  }

  getScenarioLibraryCollectionUrl(email) {
    if (!email) {
      throw new Error(
        'Cần cung cấp địa chỉ email cho Scenario Library.',
      );
    }

    return (
      `${FIRESTORE_BASE_URL}/` +
      `${SCENARIO_LIBRARY_COLLECTION}/` +
      `${encodeURIComponent(email)}/scenarios`
    );
  }

  normalizeScenarioDocument(document) {
    const scenario = parseFirestoreFields(
      document?.fields,
    );
    const documentName = String(
      document?.name || '',
    );
    const documentId =
      documentName.split('/').filter(Boolean).at(-1) ||
      '';
    const id = String(
      scenario.id || documentId,
    ).trim();
    const createdAt =
      scenario.createdAt ||
      document?.createTime ||
      null;
    const updatedAt =
      scenario.updatedAt ||
      document?.updateTime ||
      createdAt ||
      null;

    return {
      ...scenario,
      id,
      title: String(
        scenario.title || scenario.name || '',
      ).trim(),
      createdAt,
      updatedAt,
      createTime:
        document?.createTime ||
        createdAt,
      updateTime:
        document?.updateTime ||
        updatedAt,
    };
  }

  async listScenarioLibrary(
    email,
    accessToken = null,
  ) {
    const response = await fetch(
      `${this.getScenarioLibraryCollectionUrl(email)}?pageSize=1000`,
      {
        headers:
          this.getFirestoreHeaders(accessToken),
      },
    );

    if (response.status === 404) {
      const emptyLibrary = {
        scenarios: [],
        syncedAt: new Date().toISOString(),
      };
      writeAtomicJson(
        this.scenarioLibraryPath,
        emptyLibrary,
      );
      return emptyLibrary;
    }

    if (!response.ok) {
      const details = await response.text();
      throw new Error(
        `Không thể đọc Scenario Library: HTTP ${response.status} - ${details}`,
      );
    }

    const payload = await response.json();
    const library = {
      scenarios: (payload.documents || [])
        .map((document) =>
          this.normalizeScenarioDocument(document),
        )
        .filter(
          (scenario) =>
            scenario.id && scenario.title,
        ),
      syncedAt: new Date().toISOString(),
    };

    writeAtomicJson(
      this.scenarioLibraryPath,
      library,
    );
    return library;
  }

  async writeScenarioLibraryDocument({
    email,
    accessToken = null,
    scenario,
  }) {
    const id = String(scenario?.id || '').trim();
    if (!id) {
      throw new Error(
        'Scenario Library document cần có ID.',
      );
    }

    const documentUrl =
      `${this.getScenarioLibraryCollectionUrl(email)}/` +
      `${encodeURIComponent(id)}?currentDocument.exists=false`;
    const response = await fetch(documentUrl, {
      method: 'PATCH',
      headers:
        this.getFirestoreHeaders(accessToken),
      body: JSON.stringify({
        fields: Object.fromEntries(
          Object.entries(scenario).map(
            ([key, value]) => [
              key,
              toFirestoreValue(value),
            ],
          ),
        ),
      }),
    });

    if (!response.ok) {
      const details = await response.text();
      if (
        response.status === 409 ||
        response.status === 412
      ) {
        throw new Error(
          `Scenario ID "${id}" đã tồn tại trong Scenario Library.`,
        );
      }
      throw new Error(
        `Không thể ghi Scenario Library: HTTP ${response.status} - ${details}`,
      );
    }

    return this.normalizeScenarioDocument(
      await response.json(),
    );
  }

  async createScenarioLibraryItem({
    email,
    accessToken = null,
    scenario,
  }) {
    const now = new Date().toISOString();
    const storedScenario = {
      ...(scenario &&
      typeof scenario === 'object' &&
      !Array.isArray(scenario)
        ? scenario
        : {}),
      id: createScenarioId(),
      createdAt: now,
      updatedAt: now,
    };

    if (
      !String(
        storedScenario.title ||
          storedScenario.name ||
          '',
      ).trim()
    ) {
      throw new Error('Scenario mới cần có tên.');
    }

    const savedScenario =
      await this.writeScenarioLibraryDocument({
        email,
        accessToken,
        scenario: storedScenario,
      });
    const library = await this.listScenarioLibrary(
      email,
      accessToken,
    );

    return {
      scenario: savedScenario,
      library,
    };
  }

  async updateScenarioLibraryItem({
    email,
    accessToken = null,
    scenario,
  }) {
    const id = String(scenario?.id || '').trim();
    const title = String(scenario?.title || '').trim();
    const expectedUpdateTime = String(
      scenario?.updateTime || scenario?.updatedAt || '',
    ).trim();

    if (!id) {
      throw new Error(
        'Không thể cập nhật Scenario Library khi thiếu ID.',
      );
    }
    if (!title) {
      throw new Error('Scenario cần có tên.');
    }
    if (!expectedUpdateTime) {
      throw new Error(
        'Scenario thiếu updateTime. Hãy đồng bộ lại Scenario Library trước khi lưu.',
      );
    }

    const editableFields = {
      title,
      prompt:
        typeof scenario.prompt === 'string'
          ? scenario.prompt
          : '',
      group: String(scenario.group || 'Khác').trim() ||
        'Khác',
      questions: Array.isArray(scenario.questions)
        ? scenario.questions
        : [],
      tags: Array.isArray(scenario.tags)
        ? scenario.tags
        : [],
      ...(typeof scenario.channel === 'string' && scenario.channel.trim()
        ? { channel: scenario.channel.trim() }
        : {}),
      ...(scenario.outputMode === 'json' || scenario.outputMode === 'text'
        ? { outputMode: scenario.outputMode }
        : {}),
      ...(typeof scenario.outputSchemaText === 'string'
        ? { outputSchemaText: scenario.outputSchemaText }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    const query = new URLSearchParams();
    for (const fieldName of Object.keys(editableFields)) {
      query.append(
        'updateMask.fieldPaths',
        fieldName,
      );
    }
    query.append(
      'currentDocument.updateTime',
      expectedUpdateTime,
    );

    const documentUrl =
      `${this.getScenarioLibraryCollectionUrl(email)}/` +
      `${encodeURIComponent(id)}?${query.toString()}`;
    const response = await fetch(documentUrl, {
      method: 'PATCH',
      headers:
        this.getFirestoreHeaders(accessToken),
      body: JSON.stringify({
        fields: Object.fromEntries(
          Object.entries(editableFields).map(
            ([key, value]) => [
              key,
              toFirestoreValue(value),
            ],
          ),
        ),
      }),
    });

    if (!response.ok) {
      const details = await response.text();
      if (
        response.status === 409 ||
        response.status === 412
      ) {
        throw new Error(
          'Scenario đã thay đổi trên Firestore. Hãy đồng bộ lại trước khi lưu để tránh ghi đè dữ liệu.',
        );
      }
      throw new Error(
        `Không thể cập nhật Scenario Library: HTTP ${response.status} - ${details}`,
      );
    }

    const savedScenario =
      this.normalizeScenarioDocument(
        await response.json(),
      );
    const library = await this.listScenarioLibrary(
      email,
      accessToken,
    );

    return {
      scenario: savedScenario,
      library,
    };
  }

  async archiveScenarioLibraryItem({
    email,
    accessToken = null,
    scenarioId,
    expectedUpdateTime,
  }) {
    const id = String(scenarioId || '').trim();
    const updateTime = String(
      expectedUpdateTime || '',
    ).trim();

    if (!id) {
      throw new Error(
        'Không thể lưu trữ Scenario Library khi thiếu ID.',
      );
    }
    if (!updateTime) {
      throw new Error(
        'Scenario thiếu updateTime. Hãy đồng bộ lại Scenario Library trước khi lưu trữ.',
      );
    }

    const archivedAt = new Date().toISOString();
    const query = new URLSearchParams();
    query.append(
      'updateMask.fieldPaths',
      'archived',
    );
    query.append(
      'updateMask.fieldPaths',
      'archivedAt',
    );
    query.append(
      'updateMask.fieldPaths',
      'updatedAt',
    );
    query.append(
      'currentDocument.updateTime',
      updateTime,
    );

    const documentUrl =
      `${this.getScenarioLibraryCollectionUrl(email)}/` +
      `${encodeURIComponent(id)}?${query.toString()}`;
    const response = await fetch(documentUrl, {
      method: 'PATCH',
      headers:
        this.getFirestoreHeaders(accessToken),
      body: JSON.stringify({
        fields: {
          archived: toFirestoreValue(true),
          archivedAt: toFirestoreValue(archivedAt),
          updatedAt: toFirestoreValue(archivedAt),
        },
      }),
    });

    if (!response.ok) {
      const details = await response.text();
      if (
        response.status === 409 ||
        response.status === 412
      ) {
        throw new Error(
          'Scenario đã thay đổi trên Firestore. Hãy đồng bộ lại trước khi lưu trữ.',
        );
      }
      throw new Error(
        `Không thể lưu trữ Scenario Library: HTTP ${response.status} - ${details}`,
      );
    }

    const archivedScenario =
      this.normalizeScenarioDocument(
        await response.json(),
      );
    const library = await this.listScenarioLibrary(
      email,
      accessToken,
    );

    return {
      scenario: archivedScenario,
      library,
    };
  }

  async migrateLegacyScenario({
    email,
    accessToken = null,
    reference,
  }) {
    const { configs, updateTime } =
      await this.getCloudConfigs(email, accessToken);
    const { scenario, source } =
      normalizeLegacyScenarioReference(
        configs,
        reference,
      );
    const now = new Date().toISOString();
    const migratedScenario = {
      ...scenario,
      id: createScenarioId(),
      title: String(
        scenario.title ||
          scenario.name ||
          source.title,
      ).trim(),
      createdAt:
        scenario.createdAt || now,
      updatedAt: now,
      migrationSource: {
        ...source,
        configDocumentUpdateTime:
          updateTime || null,
        migratedAt: now,
      },
    };

    const savedScenario =
      await this.writeScenarioLibraryDocument({
        email,
        accessToken,
        scenario: migratedScenario,
      });
    const library = await this.listScenarioLibrary(
      email,
      accessToken,
    );

    return {
      scenario: savedScenario,
      library,
      sourceUnchanged: true,
    };
  }

  async getCloudConfigs(email, accessToken = null) {
    if (!email) {
      throw new Error(
        'Cần cung cấp địa chỉ email để đọc configs.',
      );
    }

    const headers = {
      'Content-Type': 'application/json',
    };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    const configUrl =
      `${FIRESTORE_BASE_URL}/configs/` +
      encodeURIComponent(email);
    const response = await fetch(configUrl, { headers });

    if (!response.ok) {
      throw new Error(
        `Không thể đọc configs từ Firestore: HTTP ${response.status}.`,
      );
    }

    const document = await response.json();
    return {
      configs: parseFirestoreFields(document.fields),
      updateTime: document.updateTime || null,
    };
  }

  async saveScenarioTemplates({
    email,
    accessToken = null,
    scenarioTemplates,
    expectedUpdateTime = null,
  }) {
    const headers = {
      'Content-Type': 'application/json',
    };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    const query = new URLSearchParams();
    query.append(
      'updateMask.fieldPaths',
      'scenarioTemplates',
    );
    if (expectedUpdateTime) {
      query.append(
        'currentDocument.updateTime',
        expectedUpdateTime,
      );
    }

    const configUrl =
      `${FIRESTORE_BASE_URL}/configs/` +
      `${encodeURIComponent(email)}?${query.toString()}`;
    const response = await fetch(configUrl, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        fields: {
          scenarioTemplates:
            toFirestoreValue(scenarioTemplates),
        },
      }),
    });

    if (!response.ok) {
      const details = await response.text();
      if (
        response.status === 409 ||
        response.status === 412
      ) {
        throw new Error(
          'Configs trên Firestore vừa được thay đổi. Hãy đồng bộ lại rồi thử lại để tránh ghi đè dữ liệu.',
        );
      }
      throw new Error(
        `Không thể lưu Scenario lên Firestore: HTTP ${response.status} - ${details}`,
      );
    }

    const document = await response.json();
    return parseFirestoreFields(document.fields);
  }

  async assignScenarioId({
    email,
    accessToken = null,
    reference,
  }) {
    const { configs, updateTime } =
      await this.getCloudConfigs(email, accessToken);
    const scenarios = requireScenarioTemplatesArray(
      configs,
    );
    const index = findLegacyScenarioIndex(
      scenarios,
      reference,
    );
    const current = scenarios[index];
    const existingId = getStoredScenarioId(current);

    if (existingId) {
      return {
        scenario: current,
        configs,
        assigned: false,
      };
    }

    const scenario = {
      ...current,
      id: createScenarioId(),
    };
    const nextScenarios = scenarios.slice();
    nextScenarios[index] = scenario;
    const savedConfigs = await this.saveScenarioTemplates({
      email,
      accessToken,
      scenarioTemplates: nextScenarios,
      expectedUpdateTime: updateTime,
    });

    writeAtomicJson(this.configsPath, savedConfigs);
    return {
      scenario,
      configs: savedConfigs,
      assigned: true,
    };
  }

  async createScenario({
    email,
    accessToken = null,
    scenario,
  }) {
    const { configs, updateTime } =
      await this.getCloudConfigs(email, accessToken);
    const scenarios = getScenarioTemplatesForCreate(
      configs,
    );
    const storedScenario = {
      ...(scenario &&
      typeof scenario === 'object' &&
      !Array.isArray(scenario)
        ? scenario
        : {}),
      id: createScenarioId(),
    };

    if (
      !String(
        storedScenario.title ||
          storedScenario.name ||
          '',
      ).trim()
    ) {
      throw new Error('Scenario mới cần có tên.');
    }

    const savedConfigs = await this.saveScenarioTemplates({
      email,
      accessToken,
      scenarioTemplates: [
        ...scenarios,
        storedScenario,
      ],
      expectedUpdateTime: updateTime,
    });

    writeAtomicJson(this.configsPath, savedConfigs);
    return {
      scenario: storedScenario,
      configs: savedConfigs,
    };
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
        console.warn(`[FirestoreSync] No configs found for email ${email}`);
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
        console.warn(`[FirestoreSync] No speech_profiles found for email ${email}`);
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

module.exports = {
  FirestoreSyncManager,
  createScenarioId,
  findLegacyScenarioIndex,
  getScenarioTemplatesForCreate,
  getStoredScenarioId,
  normalizeLegacyScenarioReference,
  parseFirestoreFields,
  requireScenarioTemplatesArray,
  SCENARIO_LIBRARY_COLLECTION,
  toFirestoreValue,
};
