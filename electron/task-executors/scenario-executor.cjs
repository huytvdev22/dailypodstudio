'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
} = require('./base-task-executor.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireObject } = require('./helpers.cjs');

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

module.exports = {
  ScenarioExecutor,
};

