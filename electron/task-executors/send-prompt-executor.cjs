'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
} = require('./base-task-executor.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const {
  resolveProjectTextConfig,
  assertModelMatchesConversationProvider,
  extractTextProviderFromModel,
  normalizeTextProvider,
  normalizeReasoningOrEmpty,
} = require('../project-text-model.cjs');

const MAX_PROMPT_IMAGES = 3;

function isInlineImageDataUrl(value) {
  return /^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(String(value || '').trim());
}

class SendPromptExecutor extends TaskExecutor {
  /**
   * Thực thi tác vụ `prompt.send` thông qua Web Gateway (/v2/responses).
   * Cho phép mở cuộc trò chuyện mới (conversationUrl trống) hoặc tiếp tục đúng cuộc trò chuyện (fail-fast khi URL lỗi).
   */
  constructor({
    webGatewayService,
    projectFileService = null,
    projectManager = null,
    conversationService = null,
    getConversationService = null,
    logger = console,
  } = {}) {
    super(TASK_TYPES.PROMPT_SEND);

    if (!webGatewayService) {
      throw new TaskExecutionError({
        message: 'SendPromptExecutor cần WebGatewayService.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'MISSING_WEB_GATEWAY',
        taskType: this.taskType,
      });
    }

    this.webGatewayService = webGatewayService;
    this.projectFileService = projectFileService;
    this.projectManager = projectManager;
    this.conversationService = conversationService;
    this.getConversationService =
      typeof getConversationService === 'function' ? getConversationService : null;
    this.logger = logger;
    this.activeControllers = new Map();
  }

  loadPromptImages(referenceImages, projectContext) {
    if (!Array.isArray(referenceImages) || referenceImages.length === 0) {
      return [];
    }

    const deduped = [];
    const seen = new Set();
    for (const rawItem of referenceImages) {
      const candidate =
        typeof rawItem === 'string'
          ? rawItem.trim()
          : rawItem && typeof rawItem === 'object'
            ? String(rawItem.dataUrl || rawItem.image_url || rawItem.relativePath || '').trim()
            : '';
      if (!candidate || seen.has(candidate)) continue;
      seen.add(candidate);
      deduped.push(candidate);
      if (deduped.length >= MAX_PROMPT_IMAGES) break;
    }

    const resolvedDataUrls = [];
    for (const item of deduped) {
      if (isInlineImageDataUrl(item)) {
        resolvedDataUrls.push(item);
        continue;
      }
      if (!this.projectFileService?.readImageAsDataUrl) {
        throw new TaskExecutionError({
          message: `Không thể đọc ảnh tham chiếu "${item}" vì thiếu ProjectFileService.`,
          category: TASK_ERROR_CATEGORIES.VALIDATION,
          code: 'MISSING_PROJECT_FILE_SERVICE',
          taskType: this.taskType,
        });
      }
      const loaded = this.projectFileService.readImageAsDataUrl(item, projectContext, {
        allowExternalAbsolute: true,
      });
      if (loaded?.dataUrl) {
        resolvedDataUrls.push(loaded.dataUrl);
      }
    }

    return resolvedDataUrls.slice(0, MAX_PROMPT_IMAGES);
  }

  async run(context) {
    const prompt = String(context.input?.prompt ?? '').trim();
    if (!prompt) {
      throw new TaskExecutionError({
        message: 'Tác vụ Send Prompt thiếu nội dung prompt đầu vào.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'INVALID_PROMPT',
        taskType: this.taskType,
        executionId: context.executionId,
      });
    }

    const conversationUrl = String(context.input?.conversationUrl || '').trim() || undefined;
    const conversationKey = String(context.input?.conversationKey || '').trim() || undefined;
    const conversationId = String(context.input?.conversationId || '').trim() || undefined;
    const projectTextConfig = resolveProjectTextConfig({
      projectContext: context.projectContext,
      projectManager: this.projectManager,
      webGatewayService: this.webGatewayService,
    });
    const convService =
      this.conversationService ||
      (this.getConversationService ? this.getConversationService() : null);
    const explicitModel = String(context.input?.model || '').trim();
    const isContinuingSession = Boolean(conversationKey || conversationId || conversationUrl);
    let model;
    let reasoning;

    if (isContinuingSession) {
      let existingConv = null;
      if (convService && context.projectContext && (conversationKey || conversationUrl)) {
        try {
          existingConv =
            convService.getConversation(context.projectContext, {
              gatewayConversationKey: conversationKey || null,
              conversationUrl: conversationUrl || null,
            })?.conversation || null;
        } catch {
          existingConv = null;
        }
      }

      const inheritedModel = String(
        context.input?.sessionModel || existingConv?.model || '',
      ).trim();
      const inheritedReasoning =
        normalizeReasoningOrEmpty(context.input?.sessionReasoning) ||
        normalizeReasoningOrEmpty(existingConv?.reasoning);
      const lockedSessionProvider =
        normalizeTextProvider(context.input?.sessionProvider) ||
        extractTextProviderFromModel(inheritedModel);

      if (explicitModel && lockedSessionProvider) {
        try {
          assertModelMatchesConversationProvider({
            lockedProvider: lockedSessionProvider,
            model: explicitModel,
            contextLabel: 'Send Prompt',
          });
        } catch (err) {
          throw new TaskExecutionError({
            message: err.message,
            category: TASK_ERROR_CATEGORIES.VALIDATION,
            code: err.code || 'CONVERSATION_PROVIDER_MISMATCH',
            taskType: this.taskType,
            executionId: context.executionId,
          });
        }
      }

      model = explicitModel || inheritedModel || projectTextConfig.textModel || undefined;
      reasoning =
        normalizeReasoningOrEmpty(context.input?.reasoning) ||
        inheritedReasoning ||
        projectTextConfig.textReasoning ||
        undefined;
    } else {
      model = explicitModel || projectTextConfig.textModel || undefined;
      reasoning =
        normalizeReasoningOrEmpty(context.input?.reasoning) ||
        projectTextConfig.textReasoning ||
        undefined;
    }
    const referenceImages = Array.isArray(context.input?.referenceImages)
      ? context.input.referenceImages
      : [];

    const images = this.loadPromptImages(referenceImages, context.projectContext);

    const localController = new AbortController();
    const onParentAbort = () => {
      localController.abort(context.signal?.reason);
    };
    if (context.signal) {
      if (context.signal.aborted) {
        localController.abort(context.signal.reason);
      } else {
        context.signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }

    this.activeControllers.set(context.executionId, localController);

    try {
      context.reportProgress?.({
        status: 'running',
        conversationUrl: conversationUrl || null,
        conversationKey: conversationKey || null,
        message: conversationUrl
          ? 'Đang gửi prompt tiếp tục cuộc trò chuyện qua Web Gateway...'
          : conversationKey
            ? 'Đang gửi prompt tiếp tục phiên chat qua Web Gateway...'
            : 'Đang gửi prompt mở cuộc trò chuyện mới qua Web Gateway...',
      });

      const response = await this.webGatewayService.runV2Response({
        model,
        prompt,
        reasoning,
        conversationKey,
        conversationId: !conversationKey && conversationId ? conversationId : undefined,
        conversationUrl,
        images,
        signal: localController.signal,
      });

      if (localController.signal.aborted || context.signal?.aborted) {
        throw new TaskExecutionError({
          message: 'Tác vụ Send Prompt đã bị hủy.',
          category: TASK_ERROR_CATEGORIES.CANCELLATION,
          code: 'TASK_CANCELLED',
          taskType: this.taskType,
          executionId: context.executionId,
        });
      }

      const resolvedConversationUrl = response.conversationUrl || conversationUrl || null;
      const resolvedConversationKey = response.conversationKey || conversationKey || null;
      const resolvedConversationId = response.conversationId || conversationId || null;

      let conversationUid = null;

      if (convService && context.projectContext) {
        try {
          const recorded = convService.recordScenarioStep(context.projectContext, {
            gatewayConversationKey: resolvedConversationKey,
            gatewayConversationId: resolvedConversationId,
            gatewayConversationUrl: resolvedConversationUrl,
            previousGatewayKey: conversationKey || null,
            title: String(context.input?.title || '').trim() || 'Send Prompt',
            kind: context.input?.isBatchSession ? 'batch' : 'standard',
            model: response.model || model || null,
            reasoning: reasoning || null,
            prompt,
            responseText: response.outputText,
            responseId: response.id || null,
            instanceId: context.processInstanceId || null,
            nodeId: context.activityId || null,
            sourceType: 'send-prompt',
            isPrimarySession: false,
            setPrimaryIfMissing: false,
          });
          if (recorded?.conversationUid) {
            conversationUid = recorded.conversationUid;
          }
        } catch (recordErr) {
          this.logger?.warn?.(
            `[SendPromptExecutor] Không thể ghi lịch sử conversation vào SQLite: ${recordErr.message}`,
          );
        }
      }

      return {
        responseText: response.outputText,
        model: response.model || model || null,
        reasoning: reasoning || null,
        provider: response.provider || null,
        responseId: response.id || null,
        conversationUrl: resolvedConversationUrl,
        conversationKey: resolvedConversationKey,
        conversationId: resolvedConversationId,
        conversationUid,
        usedImageCount: images.length,
      };
    } finally {
      if (context.signal) {
        context.signal.removeEventListener('abort', onParentAbort);
      }
      this.activeControllers.delete(context.executionId);
    }
  }

  async cancel(executionId) {
    const controller = this.activeControllers.get(executionId);
    if (!controller) {
      return false;
    }
    controller.abort(new Error('Send prompt task cancelled'));
    return true;
  }
}

module.exports = {
  SendPromptExecutor,
};
