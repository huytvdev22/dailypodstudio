'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
} = require('./base-task-executor.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireObject } = require('./helpers.cjs');

class ScenarioExecutor extends TaskExecutor {
  /**
   * Thực thi tác vụ `scenario.execute` thông qua WorkflowScenarioRunner (Gateway /v2/responses).
   */
  constructor({ scenarioRunner } = {}) {
    super(TASK_TYPES.SCENARIO_EXECUTE);

    if (!scenarioRunner) {
      throw new TaskExecutionError({
        message: 'ScenarioExecutor cần ScenarioRunner.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'MISSING_SCENARIO_HOST',
        taskType: this.taskType,
      });
    }

    this.scenarioRunner = scenarioRunner;
    this.activeExecutions = new Map();
  }

  async run(context) {
    const scenario = requireObject(
      context.input.scenario,
      'scenario',
      context,
    );
    const abortHandler = () => {
      void this.scenarioRunner.stopRun(context.executionId);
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
        message: 'Đang thực thi scenario qua Web Gateway.',
      });

      const runnerOptions = {
        scenario,
        projectContext: context.projectContext,
        values: context.input.values || {},
        startAt: context.input.startAt || 0,
        mode: context.input.mode || 'sequential',
        model: context.input.model,
        reasoning: context.input.reasoning,
        sessionModel: context.input.sessionModel,
        sessionProvider: context.input.sessionProvider,
        sessionReasoning: context.input.sessionReasoning,
        inputFingerprint: context.input.inputFingerprint,
        conversationKey: context.input.conversationKey,
        conversationId: context.input.conversationId,
        continueChatSession: context.input.continueChatSession !== false,
        persistProjectSession: context.input.persistProjectSession,
        isBatchSession: Boolean(context.input.isBatchSession),
        instanceId: context.processInstanceId || null,
        nodeId: context.activityId || null,
        manageGuard: context.input.manageGuard !== false,
        executionKey: context.executionId,
        signal: context.signal,
        reportProgress: context.reportProgress,
      };

      const result =
        typeof this.scenarioRunner.runScenario === 'function'
          ? await this.scenarioRunner.runScenario(runnerOptions)
          : await this.scenarioRunner.startRun(runnerOptions);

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
        model: result?.model || manifest?.model || null,
        reasoning: result?.reasoning || null,
        conversationKey:
          result?.conversationKey ||
          manifest?.conversationKey ||
          null,
        conversationId:
          result?.conversationId ||
          manifest?.conversationId ||
          null,
        conversationUid:
          result?.conversationUid ||
          manifest?.conversationUid ||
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

    await this.scenarioRunner.stopRun(executionId);
    return this.scenarioRunner.waitForIdle
      ? this.scenarioRunner.waitForIdle(15000, executionId)
      : true;
  }
}

module.exports = {
  ScenarioExecutor,
};
