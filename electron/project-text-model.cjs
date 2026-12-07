'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readJsonSafe } = require('./atomic-file.cjs');

const SUPPORTED_REASONING_LEVELS = new Set(['low', 'medium', 'high']);
const DEFAULT_FALLBACK_TEXT_MODEL = 'ai-studio/gemini-4-hydrogen';
const DEFAULT_FALLBACK_REASONING = 'high';

/**
 * Chuẩn hóa tên provider cho /v2/responses (gộp nhánh Playwright `ai-studio-pw` về `ai-studio`).
 */
function normalizeTextProvider(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'ai-studio-pw') return 'ai-studio';
  return clean;
}

/**
 * Suy ra Text Provider từ model ID (hỗ trợ cả dạng `provider/model` và dạng đơn như `m365-copilot`).
 */
function extractTextProviderFromModel(modelId) {
  const clean = String(modelId || '').trim().toLowerCase();
  if (!clean) return '';
  const slashIdx = clean.indexOf('/');
  const rawProvider = slashIdx === -1 ? clean : clean.slice(0, slashIdx);
  return normalizeTextProvider(rawProvider);
}

/**
 * Chuẩn hóa mức reasoning ('low' | 'medium' | 'high'), trả về '' nếu rỗng/không hợp lệ.
 */
function normalizeReasoningOrEmpty(value) {
  const clean = String(value || '').trim().toLowerCase();
  return SUPPORTED_REASONING_LEVELS.has(clean) ? clean : '';
}

/**
 * Đọc bản mới nhất của project data (ưu tiên đọc trực tiếp từ project.json trên đĩa để tránh cache cũ).
 */
function resolveProjectDataForContext({
  project = null,
  projectContext = null,
  projectManager = null,
} = {}) {
  if (project && typeof project === 'object' && project.settings && typeof project.settings === 'object') {
    return project;
  }

  const candidateProjectFile = String(
    projectContext?.projectFile ||
      (projectContext?.projectDirectory
        ? path.join(projectContext.projectDirectory, 'project.json')
        : ''),
  ).trim();
  if (candidateProjectFile && fs.existsSync(candidateProjectFile)) {
    const onDisk = readJsonSafe(candidateProjectFile, null);
    if (onDisk && typeof onDisk === 'object') {
      return onDisk;
    }
  }

  const projectId = String(projectContext?.projectId || project?.id || '').trim();
  if (projectId && projectManager?.getProjectById) {
    try {
      const found = projectManager.getProjectById(projectId);
      if (found && typeof found === 'object') {
        return found;
      }
    } catch {
      // Bỏ qua nếu project chưa nằm trong recent index (vd unit test temp dir)
    }
  }

  const active = projectManager?.getActiveProject?.();
  if (active && (!projectId || active.id === projectId)) {
    return active;
  }

  return project && typeof project === 'object' ? project : null;
}

/**
 * Giải quyết cấu hình /v2/responses mặc định của Project (không khóa cứng textProvider theo Project).
 */
function resolveProjectTextConfig({
  project = null,
  projectContext = null,
  projectManager = null,
  webGatewayService = null,
} = {}) {
  const projectData = resolveProjectDataForContext({
    project,
    projectContext,
    projectManager,
  });
  const gatewaySettings = webGatewayService?.getSettings?.() || {};

  const defaultTextModel =
    String(gatewaySettings.defaultTextModel || DEFAULT_FALLBACK_TEXT_MODEL).trim() ||
    DEFAULT_FALLBACK_TEXT_MODEL;
  const defaultReasoning =
    normalizeReasoningOrEmpty(gatewaySettings.defaultReasoning) ||
    DEFAULT_FALLBACK_REASONING;

  const projectTextModel = String(projectData?.settings?.textModel || '').trim();
  const projectTextReasoning = normalizeReasoningOrEmpty(
    projectData?.settings?.textReasoning,
  );

  const textModel = projectTextModel || defaultTextModel;
  const textReasoning = projectTextReasoning || defaultReasoning;
  const textProvider =
    extractTextProviderFromModel(textModel) ||
    normalizeTextProvider(projectData?.settings?.textProvider);

  return {
    lockedProvider: '',
    textProvider,
    textModel,
    textReasoning,
    isProviderLocked: false,
  };
}

/**
 * Kiểm tra model có khớp với Provider đã khóa hay không (giữ tương thích ngược nếu module ngoài gọi).
 */
function assertModelMatchesLockedProvider({
  lockedProvider,
  model,
  contextLabel = 'yêu cầu /v2/responses',
} = {}) {
  const normalizedLocked = normalizeTextProvider(lockedProvider);
  const cleanModel = String(model || '').trim();
  if (!normalizedLocked || !cleanModel) {
    return;
  }

  const modelProvider = extractTextProviderFromModel(cleanModel);
  if (modelProvider !== normalizedLocked) {
    const err = new Error(
      `Model "${cleanModel}" (provider "${modelProvider || 'unknown'}") không khớp với Text Provider đã khóa của dự án ("${normalizedLocked}") cho ${contextLabel}. Hãy đổi model cùng provider "${normalizedLocked}" hoặc tạo dự án mới.`,
    );
    err.code = 'PROJECT_PROVIDER_MISMATCH';
    throw err;
  }
}

/**
 * Kiểm tra model có khớp với provider của phiên hội thoại đang tiếp tục hay không.
 */
function assertModelMatchesConversationProvider({
  lockedProvider,
  model,
  contextLabel = 'phiên hội thoại',
} = {}) {
  const normalizedLocked = normalizeTextProvider(lockedProvider);
  const cleanModel = String(model || '').trim();
  if (!normalizedLocked || !cleanModel) {
    return;
  }

  const modelProvider = extractTextProviderFromModel(cleanModel);
  if (modelProvider !== normalizedLocked) {
    const err = new Error(
      `Model "${cleanModel}" (provider "${modelProvider || 'unknown'}") không khớp với provider "${normalizedLocked}" của phiên hội thoại đang tiếp tục cho ${contextLabel}. Hãy chọn model cùng provider "${normalizedLocked}" hoặc mở hội thoại mới.`,
    );
    err.code = 'CONVERSATION_PROVIDER_MISMATCH';
    throw err;
  }
}

/**
 * Tạo settings khởi tạo cho Project mới (snapshot Text Model/Provider/Reasoning mặc định từ Settings nếu chưa truyền tường minh).
 */
function buildInitialProjectTextSettings(input = {}, webGatewayService = null) {
  const gatewaySettings = webGatewayService?.getSettings?.() || {};
  const defaultTextModel =
    String(gatewaySettings.defaultTextModel || DEFAULT_FALLBACK_TEXT_MODEL).trim() ||
    DEFAULT_FALLBACK_TEXT_MODEL;
  const defaultReasoning =
    normalizeReasoningOrEmpty(gatewaySettings.defaultReasoning) ||
    DEFAULT_FALLBACK_REASONING;

  const explicitModel = String(input?.textModel || '').trim();
  const explicitProvider = normalizeTextProvider(input?.textProvider);
  const explicitReasoning = normalizeReasoningOrEmpty(input?.textReasoning);

  const textModel = explicitModel || (explicitProvider ? '' : defaultTextModel);
  const textProvider = explicitModel
    ? extractTextProviderFromModel(explicitModel)
    : explicitProvider || extractTextProviderFromModel(textModel);
  const textReasoning = explicitReasoning || defaultReasoning;

  return {
    ...(textProvider ? { textProvider } : {}),
    ...(textModel ? { textModel } : {}),
    ...(textReasoning ? { textReasoning } : {}),
  };
}

module.exports = {
  SUPPORTED_REASONING_LEVELS,
  DEFAULT_FALLBACK_TEXT_MODEL,
  DEFAULT_FALLBACK_REASONING,
  normalizeTextProvider,
  extractTextProviderFromModel,
  normalizeReasoningOrEmpty,
  resolveProjectDataForContext,
  resolveProjectTextConfig,
  assertModelMatchesLockedProvider,
  assertModelMatchesConversationProvider,
  buildInitialProjectTextSettings,
};
