'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
} = require('./base-task-executor.cjs');
const { TASK_TYPES } = require('./constants.cjs');

class GenerateImageExecutor extends TaskExecutor {
  /**
   * Thực thi tác vụ `image.generate` thông qua ImageGatewayService (/v1/images/generations & /v1/images/edits).
   */
  constructor({ imageService } = {}) {
    super(TASK_TYPES.IMAGE_GENERATE);

    if (!imageService) {
      throw new TaskExecutionError({
        message: 'GenerateImageExecutor cần ImageGatewayService.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'MISSING_IMAGE_SERVICE',
        taskType: this.taskType,
      });
    }

    this.imageService = imageService;
    this.activeControllers = new Map();
  }

  async run(context) {
    const prompt = String(context.input?.prompt ?? '').trim();
    if (!prompt) {
      throw new TaskExecutionError({
        message: 'Tác vụ tạo ảnh thiếu prompt đầu vào.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'INVALID_IMAGE_PROMPT',
        taskType: this.taskType,
        executionId: context.executionId,
      });
    }

    const referenceImages = Array.isArray(context.input?.referenceImages)
      ? context.input.referenceImages
      : [];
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
        message:
          referenceImages.length > 0
            ? `Đang chỉnh sửa ảnh với ${referenceImages.length} ảnh tham chiếu...`
            : 'Đang tạo ảnh qua Gemini Web API...',
      });

      const asset = await this.imageService.generateImage({
        prompt,
        referenceImages,
        relativePath: context.input?.relativePath,
        conflictMode: context.input?.conflictMode,
        outputFormat: context.input?.outputFormat,
        aspectRatio: context.input?.aspectRatio,
        model: context.input?.model,
        conversationKey: context.input?.conversationKey,
        conversationId: context.input?.conversationId,
        conversationUrl: context.input?.conversationUrl,
        projectContext: context.projectContext,
        signal: localController.signal,
      });

      if (localController.signal.aborted || context.signal?.aborted) {
        throw new TaskExecutionError({
          message: 'Tác vụ tạo ảnh đã bị hủy.',
          category: TASK_ERROR_CATEGORIES.CANCELLATION,
          code: 'TASK_CANCELLED',
          taskType: this.taskType,
          executionId: context.executionId,
        });
      }

      return {
        asset,
        result: asset,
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
    controller.abort(new Error('Image generation task cancelled'));
    return true;
  }
}

module.exports = {
  GenerateImageExecutor,
};
