'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
} = require('./task-executor.cjs');
const {
  splitScriptIntoChunks,
} = require('./text-chunker.cjs');
const {
  parseCapcutDraft,
} = require('./capcut-parser.cjs');

const TASK_TYPES = Object.freeze({
  SCRIPT_SPLIT: 'script.split',
  CAPCUT_PARSE: 'capcut.parse',
  SCENARIO_EXECUTE: 'scenario.execute',
  AUDIO_GENERATE_CHUNK: 'audio.generate-chunk',
});

function requireObject(value, fieldName, context) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new TaskExecutionError({
      message: `${fieldName} phải là một object hợp lệ.`,
      category: TASK_ERROR_CATEGORIES.VALIDATION,
      code: 'INVALID_TASK_INPUT',
      taskType: context.taskType,
      executionId: context.executionId,
      details: {
        field: fieldName,
      },
    });
  }

  return value;
}

function requireText(value, fieldName, context) {
  const normalizedValue = String(value || '');

  if (!normalizedValue.trim()) {
    throw new TaskExecutionError({
      message: `${fieldName} là bắt buộc và không được để trống.`,
      category: TASK_ERROR_CATEGORIES.VALIDATION,
      code: 'INVALID_TASK_INPUT',
      taskType: context.taskType,
      executionId: context.executionId,
      details: {
        field: fieldName,
      },
    });
  }

  return normalizedValue;
}

class ScriptSplitExecutor extends TaskExecutor {
  constructor({
    splitScript = splitScriptIntoChunks,
  } = {}) {
    super(TASK_TYPES.SCRIPT_SPLIT);
    this.splitScript = splitScript;
  }

  async run(context) {
    const scriptText = requireText(
      context.input.scriptText,
      'scriptText',
      context,
    );
    const options =
      context.input.options &&
      typeof context.input.options === 'object'
        ? context.input.options
        : {};

    context.reportProgress?.({
      status: 'running',
      message: 'Đang chia kịch bản thành audio chunks.',
    });

    const chunks = this.splitScript(scriptText, options);

    context.reportProgress?.({
      status: 'completed',
      completed: chunks.length,
      total: chunks.length,
      message: `Đã tạo ${chunks.length} audio chunks.`,
    });

    return {
      chunks,
      totalChunks: chunks.length,
    };
  }
}

class CapCutParserExecutor extends TaskExecutor {
  constructor({
    parseDraft = parseCapcutDraft,
  } = {}) {
    super(TASK_TYPES.CAPCUT_PARSE);
    this.parseDraft = parseDraft;
  }

  async run(context) {
    const draftJson = requireObject(
      context.input.draftJson,
      'draftJson',
      context,
    );

    const result = this.parseDraft(draftJson);

    return {
      ...result,
      assets: {
        phraseSrt: {
          mediaType: 'application/x-subrip',
          content: result.phraseSrt,
        },
        wordSrt: {
          mediaType: 'application/x-subrip',
          content: result.wordSrt,
          available: result.summary.hasWordTiming,
        },
      },
    };
  }
}

class ScenarioExecutor extends TaskExecutor {
  constructor({ scenarioStudioHost }) {
    super(TASK_TYPES.SCENARIO_EXECUTE);

    if (!scenarioStudioHost) {
      throw new TaskExecutionError({
        message: 'ScenarioExecutor cần ScenarioStudioHost.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'MISSING_SCENARIO_HOST',
        taskType: this.taskType,
      });
    }

    this.scenarioStudioHost = scenarioStudioHost;
    this.activeExecutions = new Map();
  }

  async run(context) {
    const scenario = requireObject(
      context.input.scenario,
      'scenario',
      context,
    );
    const abortHandler = () => {
      void this.scenarioStudioHost.stopRun();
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
        message: 'Đang thực thi scenario.',
      });

      const manifest =
        await this.scenarioStudioHost.startRun({
          scenario,
          projectContext: context.projectContext,
          values: context.input.values || {},
          startAt: context.input.startAt || 0,
          mode: context.input.mode || 'sequential',
          workerCount: context.input.workerCount || 1,
          studioUrl: context.input.studioUrl,
        });

      if (
        context.signal?.aborted ||
        manifest?.status === 'cancelled'
      ) {
        throw new TaskExecutionError({
          message: 'Scenario execution đã bị hủy.',
          category: TASK_ERROR_CATEGORIES.CANCELLATION,
          code: 'TASK_CANCELLED',
          taskType: this.taskType,
          executionId: context.executionId,
          details: {
            runId: manifest?.runId,
          },
        });
      }

      const outputReferences = [
        ...(manifest?.outputs || []).map((output) => ({
          sequence: output.sequence,
          path: output.outputFile,
          kind: 'scenario-output',
        })),
        ...(manifest?.projectOutputs || []).map((output) => ({
          outputKey: output.outputKey,
          sequence: output.sequence,
          path:
            output.resolvedPath ||
            output.relativePath,
          kind: 'project-output',
        })),
      ];

      return {
        runId: manifest?.runId,
        status: manifest?.status,
        outputReferences,
        manifest,
        conversationUrl: manifest?.studioUrl || null,
        studioUrl: manifest?.studioUrl || null,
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

    await this.scenarioStudioHost.stopRun();
    return this.scenarioStudioHost.waitForIdle(15000);
  }
}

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

function registerDefaultTaskExecutors(
  registry,
  {
    scenarioStudioHost,
    aiStudioHost,
    splitScript,
    parseDraft,
  },
) {
  registry.register(
    new ScriptSplitExecutor({ splitScript }),
  );
  registry.register(
    new CapCutParserExecutor({ parseDraft }),
  );
  registry.register(
    new ScenarioExecutor({ scenarioStudioHost }),
  );
  registry.register(
    new GenerateAudioChunkExecutor({ aiStudioHost }),
  );

  return registry;
}

module.exports = {
  TASK_TYPES,
  ScriptSplitExecutor,
  CapCutParserExecutor,
  ScenarioExecutor,
  GenerateAudioChunkExecutor,
  registerDefaultTaskExecutors,
};
