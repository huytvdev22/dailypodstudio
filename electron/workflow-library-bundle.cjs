'use strict';

const crypto = require('node:crypto');
const { FLOW_NODE_TYPES } = require('./workflow-graph/graph-schema.cjs');

const FLOW_BUNDLE_FORMAT = 'dps-flow-bundle';
const FLOW_BUNDLE_FORMAT_VERSION = 1;
const MAX_FLOW_BUNDLE_ITEMS = 200;

function createBundleValidationError(message) {
  const error = new Error(message);
  error.code = 'VALIDATION_ERROR';
  return error;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepCloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function slugifyFileNamePart(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/**
 * Tạo tên file gợi ý khi lưu bundle export ra đĩa.
 * @param {Array<{name?: string}>} flows
 * @returns {string}
 */
function buildSuggestedBundleFileName(flows = []) {
  if (Array.isArray(flows) && flows.length === 1) {
    const slug = slugifyFileNamePart(flows[0]?.name);
    return slug ? `${slug}.dpsflow.json` : 'flow-bundle.dpsflow.json';
  }
  const today = new Date().toISOString().slice(0, 10);
  return `dps-flow-library-${today}.dpsflow.json`;
}

/**
 * Chuẩn hoá Scenario trước khi đưa vào bundle (loại bỏ metadata cục bộ/cloud).
 * @param {object} scenario
 * @returns {object|null}
 */
function sanitizeScenarioForBundle(scenario) {
  if (!isPlainObject(scenario)) return null;
  const title = String(scenario.title || scenario.name || '').trim();
  const id = String(scenario.id || '').trim();
  const sanitized = {
    ...(id ? { id } : {}),
    title: title || id || 'Imported Scenario',
    name: title || id || 'Imported Scenario',
    group: String(scenario.group || 'default').trim() || 'default',
    prompt: typeof scenario.prompt === 'string' ? scenario.prompt : '',
    questions: Array.isArray(scenario.questions)
      ? deepCloneJson(scenario.questions)
      : [],
    tags: Array.isArray(scenario.tags)
      ? scenario.tags.map((item) => String(item || '').trim()).filter(Boolean)
      : [],
  };

  if (typeof scenario.channel === 'string' && scenario.channel.trim()) {
    sanitized.channel = scenario.channel.trim();
  }
  if (typeof scenario.description === 'string' && scenario.description.trim()) {
    sanitized.description = scenario.description;
  }
  if (Array.isArray(scenario.steps)) {
    sanitized.steps = deepCloneJson(scenario.steps);
  }

  return sanitized;
}

/**
 * Chuẩn hoá Speech Profile trước khi đưa vào bundle.
 * @param {object} profile
 * @returns {object|null}
 */
function sanitizeSpeechProfileForBundle(profile) {
  if (!isPlainObject(profile)) return null;
  return {
    InputValue1: String(profile.InputValue1 ?? '').trim(),
    Voice1: String(profile.Voice1 ?? '').trim(),
    InputValue2: String(profile.InputValue2 ?? '').trim(),
    Voice2: String(profile.Voice2 ?? '').trim(),
    scene: String(profile.scene ?? profile.sceneInstructions ?? '').trim(),
    sampleContext: String(
      profile.sampleContext ?? profile.styleInstructions ?? '',
    ).trim(),
  };
}

/**
 * Sắp xếp key object đệ quy để tạo chữ ký so sánh nội dung ổn định.
 */
function stableSortForHash(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortForHash(item));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        out[key] = stableSortForHash(value[key]);
      }
    }
    return out;
  }
  return value;
}

function hashObject(value) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(stableSortForHash(value)))
    .digest('hex');
}

/**
 * Tính chữ ký nội dung Scenario (bỏ qua id & timestamps) để deduplicate khi import.
 * @param {object} scenario
 * @returns {string}
 */
function computeScenarioContentSignature(scenario) {
  const clean = sanitizeScenarioForBundle(scenario) || {};
  const withoutId = { ...clean };
  delete withoutId.id;
  return hashObject(withoutId);
}

/**
 * Tính chữ ký nội dung Speech Profile (bỏ qua updatedAt) để deduplicate khi import.
 * @param {object} profile
 * @returns {string}
 */
function computeSpeechProfileSignature(profile) {
  const clean = sanitizeSpeechProfileForBundle(profile) || {};
  return hashObject(clean);
}

function looksLikeAbsolutePath(value) {
  const str = String(value || '').trim();
  if (!str) return false;
  return (
    str.startsWith('/') ||
    str.startsWith('~') ||
    /^[A-Za-z]:[\\/]/.test(str)
  );
}

/**
 * Quét các node trong danh sách flow để phát hiện đường dẫn tuyệt đối có thể gây lỗi khi sang máy khác.
 * @param {Array<{name?: string, graph?: {nodes?: Array<object>}}>} flows
 * @returns {string[]}
 */
function collectBundlePortabilityWarnings(flows = []) {
  const warnings = [];
  if (!Array.isArray(flows)) return warnings;

  for (const flow of flows) {
    const flowName = String(flow?.name || 'Flow').trim();
    const nodes = Array.isArray(flow?.graph?.nodes) ? flow.graph.nodes : [];
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const data = isPlainObject(node.data) ? node.data : {};
      const label = String(data.label || node.id || node.type || 'Block').trim();
      const inputBindings = isPlainObject(data.inputBindings) ? data.inputBindings : {};
      const legacyBindings = isPlainObject(data.bindings) ? data.bindings : {};
      let hasAbsolutePath = false;

      if (
        node.type === FLOW_NODE_TYPES.FILE_WRITE ||
        node.type === FLOW_NODE_TYPES.FILE_READ
      ) {
        const candidatePaths = [
          data.filePath,
          data.relativePath,
          data.path,
          data.outputPath,
          inputBindings.filePath?.value,
          inputBindings.relativePath?.value,
          inputBindings.path?.value,
          legacyBindings.filePath?.value,
          legacyBindings.relativePath?.value,
          legacyBindings.path?.value,
        ];
        if (
          candidatePaths.some(
            (item) => typeof item === 'string' && looksLikeAbsolutePath(item),
          )
        ) {
          hasAbsolutePath = true;
        }
      }

      if (!hasAbsolutePath) {
        for (const binding of Object.values(inputBindings)) {
          if (!isPlainObject(binding) || binding.mode !== 'file') continue;
          const fileTarget =
            binding.value ?? binding.filePath ?? binding.path ?? '';
          if (typeof fileTarget === 'string' && looksLikeAbsolutePath(fileTarget)) {
            hasAbsolutePath = true;
            break;
          }
        }
      }

      if (hasAbsolutePath) {
        warnings.push(
          `Flow "${flowName}" (block "${label}") có chứa đường dẫn tuyệt đối; khi chạy trên máy khác nên đổi sang đường dẫn tương đối trong thư mục dự án.`,
        );
      }
    }
  }

  return warnings;
}

/**
 * Parse và kiểm tra cấu trúc dữ liệu đầu vào của Flow Library Bundle.
 * @param {string|object} rawBundle
 * @returns {{
 *   format: string,
 *   formatVersion: number,
 *   exportedAt: string|null,
 *   appVersion: string|null,
 *   flows: Array<object>,
 *   dependencies: { scenarios: Array<object>, speechProfiles: Record<string, object> }
 * }}
 */
function parseAndValidateBundleInput(rawBundle) {
  let parsed = rawBundle;
  if (typeof rawBundle === 'string') {
    const trimmed = rawBundle.trim();
    if (!trimmed) {
      throw createBundleValidationError('Dữ liệu Flow Bundle rỗng.');
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw createBundleValidationError(
        `File Flow Bundle không phải JSON hợp lệ: ${error.message}`,
      );
    }
  }

  if (!isPlainObject(parsed)) {
    throw createBundleValidationError('Flow Bundle phải là một JSON object hợp lệ.');
  }

  if (parsed.format !== FLOW_BUNDLE_FORMAT) {
    throw createBundleValidationError(
      `Định dạng Flow Bundle không hợp lệ (mong đợi "${FLOW_BUNDLE_FORMAT}").`,
    );
  }

  const version = Number(parsed.formatVersion);
  if (
    !Number.isInteger(version) ||
    version < 1 ||
    version > FLOW_BUNDLE_FORMAT_VERSION
  ) {
    throw createBundleValidationError(
      `Phiên bản Flow Bundle (${parsed.formatVersion}) không được hỗ trợ (hỗ trợ 1..${FLOW_BUNDLE_FORMAT_VERSION}).`,
    );
  }

  if (!Array.isArray(parsed.flows) || parsed.flows.length === 0) {
    throw createBundleValidationError(
      'Flow Bundle phải chứa ít nhất 1 Flow trong danh sách "flows".',
    );
  }

  if (parsed.flows.length > MAX_FLOW_BUNDLE_ITEMS) {
    throw createBundleValidationError(
      `Flow Bundle vượt quá giới hạn tối đa ${MAX_FLOW_BUNDLE_ITEMS} Flow mỗi lần nhập.`,
    );
  }

  const flows = parsed.flows.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw createBundleValidationError(`Mục Flow thứ ${idx + 1} trong bundle không hợp lệ.`);
    }
    const name = String(item.name || '').trim();
    if (!name) {
      throw createBundleValidationError(`Mục Flow thứ ${idx + 1} bị thiếu tên (name).`);
    }
    if (!isPlainObject(item.graph)) {
      throw createBundleValidationError(`Flow "${name}" bị thiếu dữ liệu graph hợp lệ.`);
    }
    return {
      sourceDefinitionId: item.sourceDefinitionId
        ? String(item.sourceDefinitionId).trim()
        : null,
      name,
      channelTag: String(item.channelTag || '').trim(),
      description: String(item.description || ''),
      graph: deepCloneJson(item.graph),
    };
  });

  const rawDeps = isPlainObject(parsed.dependencies) ? parsed.dependencies : {};
  const scenarios = Array.isArray(rawDeps.scenarios)
    ? rawDeps.scenarios.map((sc) => sanitizeScenarioForBundle(sc)).filter(Boolean)
    : [];

  const speechProfiles = {};
  if (isPlainObject(rawDeps.speechProfiles)) {
    for (const [profileName, profileValue] of Object.entries(rawDeps.speechProfiles)) {
      const trimmedName = String(profileName || '').trim();
      if (!trimmedName) continue;
      const sanitizedProfile = sanitizeSpeechProfileForBundle(profileValue);
      if (sanitizedProfile) {
        speechProfiles[trimmedName] = sanitizedProfile;
      }
    }
  }

  return {
    format: FLOW_BUNDLE_FORMAT,
    formatVersion: version,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
    appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : null,
    flows,
    dependencies: {
      scenarios,
      speechProfiles,
    },
  };
}

/**
 * Chọn tên không trùng (so sánh không phân biệt hoa thường sau trim).
 * @param {string} baseName
 * @param {Set<string>} existingNamesLowerSet - Tập tên lowercase đã tồn tại (sẽ được thêm tên mới vào)
 * @param {string} suffixLabel
 * @returns {string}
 */
function pickUniqueName(baseName, existingNamesLowerSet, suffixLabel = 'Imported') {
  const cleanBase = String(baseName || '').trim() || 'Flow';
  const normalizedBase = cleanBase.toLowerCase();
  if (!existingNamesLowerSet.has(normalizedBase)) {
    existingNamesLowerSet.add(normalizedBase);
    return cleanBase;
  }

  const firstCandidate = `${cleanBase} (${suffixLabel})`;
  if (!existingNamesLowerSet.has(firstCandidate.toLowerCase())) {
    existingNamesLowerSet.add(firstCandidate.toLowerCase());
    return firstCandidate;
  }

  let counter = 2;
  while (counter < 10000) {
    const candidate = `${cleanBase} (${suffixLabel} ${counter})`;
    const key = candidate.toLowerCase();
    if (!existingNamesLowerSet.has(key)) {
      existingNamesLowerSet.add(key);
      return candidate;
    }
    counter += 1;
  }

  const fallback = `${cleanBase} (${suffixLabel} ${Date.now()})`;
  existingNamesLowerSet.add(fallback.toLowerCase());
  return fallback;
}

/**
 * Ánh xạ lại scenarioId và profileName trong các node của graph theo bản đồ đã resolve trên máy đích.
 * @param {object} graph
 * @param {{ scenarioIdMap?: Map<string, string>, profileNameMap?: Map<string, string> }} maps
 * @returns {object}
 */
function remapGraphDependencies(
  graph,
  { scenarioIdMap = new Map(), profileNameMap = new Map() } = {},
) {
  const cloned = deepCloneJson(graph || {});
  if (!Array.isArray(cloned.nodes)) {
    return cloned;
  }

  cloned.nodes = cloned.nodes.map((node) => {
    if (!isPlainObject(node)) return node;
    const data = isPlainObject(node.data) ? { ...node.data } : {};

    if (node.type === FLOW_NODE_TYPES.SCENARIO && data.scenarioId) {
      const oldId = String(data.scenarioId).trim();
      if (scenarioIdMap.has(oldId)) {
        data.scenarioId = scenarioIdMap.get(oldId);
      }
    }

    if (node.type === FLOW_NODE_TYPES.TTS_CHUNK && data.profileName) {
      const oldName = String(data.profileName).trim();
      if (profileNameMap.has(oldName)) {
        data.profileName = profileNameMap.get(oldName);
      }
    }

    return {
      ...node,
      data,
    };
  });

  return cloned;
}

module.exports = {
  FLOW_BUNDLE_FORMAT,
  FLOW_BUNDLE_FORMAT_VERSION,
  MAX_FLOW_BUNDLE_ITEMS,
  buildSuggestedBundleFileName,
  sanitizeScenarioForBundle,
  sanitizeSpeechProfileForBundle,
  computeScenarioContentSignature,
  computeSpeechProfileSignature,
  collectBundlePortabilityWarnings,
  parseAndValidateBundleInput,
  pickUniqueName,
  remapGraphDependencies,
};
