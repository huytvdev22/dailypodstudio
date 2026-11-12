'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
} = require('./base-task-executor.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireObject } = require('./helpers.cjs');

class ScenarioExecutor extends TaskExecutor {
  constructor(dependencies = {}) {
    super(TASK_TYPES.SCENARIO_EXECUTE);

    const scenarioRunner =
      dependencies?.scenarioRunner || dependencies?.scenarioStudioHost;

    if (!scenarioRunner) {
      throw new TaskExecutionError({
        message: 'ScenarioExecutor cần ScenarioRunner hoặc ScenarioStudioHost.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'MISSING_SCENARIO_HOST',
        taskType: this.taskType,
      });
    }

    this.scenarioRunner = scenarioRunner;
    // Giữ alias cho tương thích ngược nếu có code cũ tham chiếu
    this.scenarioStudioHost = scenarioRunner;
    this.activeExecutions = new Map();
  }

  async run(context) {
    const scenario = requireObject(
      context.input.scenario,
      'scenario',
      context,
    );
    const abortHandler = () => {
      void this.scenarioRunner.stopRun();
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

      const runnerOptions = {
        scenario,
        projectContext: context.projectContext,
        values: context.input.values || {},
        startAt: context.input.startAt || 0,
        mode: context.input.mode || 'sequential',
        workerCount: context.input.workerCount || 1,
        studioUrl: context.input.studioUrl,
        continueChatSession: context.input.continueChatSession !== false,
        signal: context.signal,
        reportProgress: context.reportProgress,
      };

      // Gọi runScenario nếu là WorkflowScenarioRunner, hoặc fallback startRun nếu là ScenarioStudioHost
      const result =
        typeof this.scenarioRunner.runScenario === 'function'
          ? await this.scenarioRunner.runScenario(runnerOptions)
          : await this.scenarioRunner.startRun(runnerOptions);

      // Nếu runner trả về đối tượng manifest trực tiếp (như ScenarioStudioHost.startRun)
      const manifest = result?.manifest || result;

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

      const outputReferences =
        Array.isArray(result?.outputReferences) &&
        result.outputReferences.length > 0
          ? result.outputReferences
          : [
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
        scriptContent: result?.scriptContent || null,
        scriptPath: result?.scriptPath || null,
        conversationUrl:
          result?.conversationUrl ||
          manifest?.studioUrl ||
          null,
        studioUrl:
          result?.studioUrl ||
          manifest?.studioUrl ||
          null,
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

    await this.scenarioRunner.stopRun();
    return this.scenarioRunner.waitForIdle
      ? this.scenarioRunner.waitForIdle(15000)
      : true;
  }
}

module.exports = {
  ScenarioExecutor,
};
