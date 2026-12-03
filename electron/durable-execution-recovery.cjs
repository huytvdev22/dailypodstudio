'use strict';

const {
  ARTIFACT_STATUSES,
  TASK_EXECUTION_STATUSES,
} = require('./durable-execution-store.cjs');

const INTERRUPTED_WORKFLOW_STATUSES = new Set([
  'created',
  'running',
  'cancelling',
]);

function markInterruptedIterations(iterations, recoveryError, nowIso) {
  if (!Array.isArray(iterations)) return iterations;
  let changed = false;
  const next = iterations.map((item) => {
    if (!item || typeof item !== 'object') return item;
    if (item.status === 'running' || item.status === 'pending') {
      changed = true;
      return {
        ...item,
        status: 'failed',
        error: recoveryError,
        updatedAt: nowIso,
      };
    }
    return item;
  });
  return changed ? next : iterations;
}

class DurableExecutionRecovery {
  constructor({
    store,
    taskRunner,
    logger = console,
  }) {
    if (!store || !taskRunner) {
      throw new Error(
        'DurableExecutionRecovery cần DurableExecutionStore và DurableTaskRunner.',
      );
    }

    this.store = store;
    this.taskRunner = taskRunner;
    this.logger = logger;
  }

  reconcileStartup() {
    const unfinishedExecutions =
      this.store.listUnfinishedTaskExecutions();
    const results = [];

    for (const execution of unfinishedExecutions) {
      const artifacts =
        this.taskRunner.validateExecutionArtifacts(
          execution.executionId,
        );
      const validArtifacts = artifacts.filter(
        (artifact) =>
          artifact.status === ARTIFACT_STATUSES.COMMITTED,
      );
      const invalidArtifacts = artifacts.filter(
        (artifact) =>
          artifact.status !== ARTIFACT_STATUSES.COMMITTED,
      );
      const hasUnknownSideEffect =
        execution.status ===
          TASK_EXECUTION_STATUSES.RUNNING ||
        artifacts.length > 0;
      const nextStatus = hasUnknownSideEffect
        ? TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION
        : TASK_EXECUTION_STATUSES.INTERRUPTED;
      const recoveryError = {
        category: 'unknown',
        code:
          nextStatus ===
          TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION
            ? 'EXECUTION_STATE_UNKNOWN_AFTER_RESTART'
            : 'EXECUTION_INTERRUPTED_BEFORE_DISPATCH',
        message:
          nextStatus ===
          TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION
            ? 'Ứng dụng đã đóng khi task đang chạy. Cần đối chiếu side effect trước khi retry.'
            : 'Task bị gián đoạn trước khi bắt đầu thực thi.',
        details: {
          previousStatus: execution.status,
          validArtifactIds: validArtifacts.map(
            (artifact) => artifact.artifactId,
          ),
          invalidArtifactIds: invalidArtifacts.map(
            (artifact) => artifact.artifactId,
          ),
        },
      };

      this.store.transaction(() => {
        if (
          nextStatus ===
          TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION
        ) {
          this.store.markTaskNeedsReconciliation(
            execution.executionId,
            recoveryError,
          );
        } else {
          this.store.markTaskInterrupted(
            execution.executionId,
            recoveryError,
          );
        }

        this.store.appendExecutionEvent({
          executionId: execution.executionId,
          eventType: 'startup-reconciliation',
          metadata: {
            previousStatus: execution.status,
            nextStatus,
            validArtifactIds:
              recoveryError.details.validArtifactIds,
            invalidArtifactIds:
              recoveryError.details.invalidArtifactIds,
            automaticRetry: false,
          },
        });
      });

      results.push({
        executionId: execution.executionId,
        previousStatus: execution.status,
        status: nextStatus,
        artifacts,
        automaticRetry: false,
      });

      this.logger.warn(
        `[DurableExecutionRecovery] Execution ${execution.executionId} ` +
          `changed from ${execution.status} to ${nextStatus}.`,
      );
    }

    const recoverableWorkflows =
      typeof this.store.listRecoverableWorkflowInstances === 'function'
        ? this.store.listRecoverableWorkflowInstances()
        : [];
    const workflowResults = [];
    const nowIso = new Date().toISOString();

    for (const instance of recoverableWorkflows) {
      if (!instance || !INTERRUPTED_WORKFLOW_STATUSES.has(instance.status)) {
        // Giữ nguyên các workflow ở trạng thái 'waiting' (Human Review bền vững) hoặc 'needs-reconciliation'
        continue;
      }

      const recoveryError = {
        code: 'WORKFLOW_INTERRUPTED_AFTER_RESTART',
        message:
          'Ứng dụng đã đóng khi luồng đang chạy. Bạn có thể bấm Retry tại bước bị gián đoạn hoặc chạy lại luồng.',
        details: {
          previousStatus: instance.status,
        },
      };

      this.store.transaction(() => {
        const activities =
          typeof this.store.listWorkflowActivityStates === 'function'
            ? this.store.listWorkflowActivityStates(instance.instanceId)
            : [];
        for (const act of activities) {
          if (act.status === 'running' || act.status === 'pending') {
            const nextIterations = markInterruptedIterations(
              act.metadata?.iterations,
              recoveryError,
              nowIso,
            );
            this.store.upsertWorkflowActivityState({
              instanceId: instance.instanceId,
              activityId: act.activityId,
              executionId: act.executionId,
              type: act.type,
              name: act.name,
              taskType: act.taskType,
              status: 'failed',
              progress: act.progress,
              output: act.output,
              error: recoveryError,
              metadata: {
                ...(act.metadata || {}),
                interruptedByRestart: true,
                ...(nextIterations !== undefined
                  ? { iterations: nextIterations }
                  : {}),
              },
            });
          }
        }

        const nextMetadata = { ...(instance.metadata || {}) };
        if (nextMetadata.runtimeState?.forEachStates) {
          const nextFeStates = {};
          for (const [feId, feState] of Object.entries(
            nextMetadata.runtimeState.forEachStates,
          )) {
            if (!feState || typeof feState !== 'object') {
              nextFeStates[feId] = feState;
              continue;
            }
            nextFeStates[feId] = {
              ...feState,
              iterationItems: markInterruptedIterations(
                feState.iterationItems,
                recoveryError,
                nowIso,
              ),
            };
          }
          nextMetadata.runtimeState = {
            ...nextMetadata.runtimeState,
            forEachStates: nextFeStates,
          };
        }

        this.store.updateWorkflowInstanceStatus(instance.instanceId, 'failed', {
          ended: true,
          error: recoveryError,
          metadata: nextMetadata,
        });
      });

      workflowResults.push({
        instanceId: instance.instanceId,
        previousStatus: instance.status,
        status: 'failed',
        automaticRetry: false,
      });

      this.logger.warn(
        `[DurableExecutionRecovery] Workflow ${instance.instanceId} changed from ${instance.status} to failed after restart.`,
      );
    }

    return {
      checked: unfinishedExecutions.length,
      reconciled: results.length,
      executions: results,
      reconciledWorkflows: workflowResults.length,
      workflows: workflowResults,
      automaticRetry: false,
    };
  }

  reconcileCompletedExecution(executionId) {
    const execution =
      this.store.getTaskExecution(executionId);

    if (!execution) {
      return {
        executionId,
        found: false,
        status: null,
        artifacts: [],
      };
    }

    const artifacts =
      this.taskRunner.validateExecutionArtifacts(
        executionId,
      );
    const invalidArtifacts = artifacts.filter(
      (artifact) =>
        artifact.status !== ARTIFACT_STATUSES.COMMITTED,
    );

    if (
      execution.status ===
        TASK_EXECUTION_STATUSES.COMPLETED &&
      invalidArtifacts.length > 0
    ) {
      this.store.transaction(() => {
        this.store.markTaskNeedsReconciliation(
          executionId,
          {
            category: 'filesystem',
            code: 'COMPLETED_ARTIFACT_INVALID',
            message:
              'Task đã completed nhưng một hoặc nhiều artifact bị thiếu hoặc hỏng.',
            details: {
              artifactIds: invalidArtifacts.map(
                (artifact) => artifact.artifactId,
              ),
            },
          },
        );
        this.store.appendExecutionEvent({
          executionId,
          eventType: 'artifact-reconciliation-failed',
          metadata: {
            artifactIds: invalidArtifacts.map(
              (artifact) => artifact.artifactId,
            ),
            automaticRetry: false,
          },
        });
      });
    }

    return {
      executionId,
      found: true,
      status:
        this.store.getTaskExecution(executionId).status,
      artifacts,
      automaticRetry: false,
    };
  }
}

module.exports = {
  DurableExecutionRecovery,
};
