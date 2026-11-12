'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
} = require('./base-task-executor.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireObject } = require('./helpers.cjs');

class GenerateAudioChunkExecutor extends TaskExecutor {
  constructor({ aiStudioHost }) {
    super(TASK_TYPES.AUDIO_GENERATE_CHUNK);

    if (!aiStudioHost) {
      throw new TaskExecutionError({
        message:
          'GenerateAudioChunkExecutor cần AiStudioHost.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'MISSING_AUDIO_HOST',
        taskType: this.taskType,
      });
    }

    this.aiStudioHost = aiStudioHost;
    this.activeExecutions = new Map();
  }

  async run(context) {
    const chunk = requireObject(
      context.input.chunk,
      'chunk',
      context,
    );
    const profile = requireObject(
      context.input.profile,
      'profile',
      context,
    );
    const sequence = Number(
      chunk.sequence ?? context.input.segmentId,
    );

    if (!Number.isInteger(sequence) || sequence <= 0) {
      throw new TaskExecutionError({
        message:
          'Audio chunk phải có sequence hoặc segmentId hợp lệ.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'INVALID_AUDIO_SEGMENT_ID',
        taskType: this.taskType,
        executionId: context.executionId,
      });
    }

    const normalizedChunk = {
      ...chunk,
      sequence,
    };
    const abortHandler = () => {
      void this.aiStudioHost.stopBatchAutomation();
    };

    context.signal?.addEventListener(
      'abort',
      abortHandler,
      { once: true },
    );
    this.activeExecutions.set(
      context.executionId,
      context.projectContext,
    );

    try {
      context.reportProgress?.({
        status: 'running',
        sequence,
        message: `Đang sinh audio chunk #${sequence}.`,
      });

      const result =
        await this.aiStudioHost.generateSingleChunk({
          chunk: normalizedChunk,
          profile,
          projectContext: context.projectContext,
          signal: context.signal,
        });

      if (context.signal?.aborted) {
        throw new TaskExecutionError({
          message: `Audio chunk #${sequence} đã bị hủy.`,
          category: TASK_ERROR_CATEGORIES.CANCELLATION,
          code: 'TASK_CANCELLED',
          taskType: this.taskType,
          executionId: context.executionId,
        });
      }

      return {
        segmentId: sequence,
        asset: {
          kind: 'audio/wav',
          path: result.chunkFilePath,
          relativePath: result.chunkRelativePath,
          fileName: result.chunkFileName,
          version: result.version,
          sizeBytes: result.sizeBytes,
          duration: result.duration,
        },
        result,
      };
    } finally {
      context.signal?.removeEventListener(
        'abort',
        abortHandler,
      );
      this.activeExecutions.delete(context.executionId);
    }
  }

  async cancel(executionId) {
    if (!this.activeExecutions.has(executionId)) {
      return false;
    }

    await this.aiStudioHost.stopBatchAutomation();
    return this.aiStudioHost.waitForIdle(15000);
  }
}

module.exports = {
  GenerateAudioChunkExecutor,
};

