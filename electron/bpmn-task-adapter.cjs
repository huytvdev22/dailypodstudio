'use strict';
const {
  WorkflowEnginePortError,
} = require('./workflow-engine-port.cjs');

class BpmnTaskAdapter {
  constructor({
    durableTaskRunner,
    taskExecutorRegistry,
    logger = console,
  }) {
    if (!durableTaskRunner || !taskExecutorRegistry) {
      throw new WorkflowEnginePortError(
        'BpmnTaskAdapter cần DurableTaskRunner và TaskExecutorRegistry.',
        {
          code: 'INVALID_BPMN_TASK_ADAPTER',
        },
      );
    }

    this.durableTaskRunner = durableTaskRunner;
    this.taskExecutorRegistry = taskExecutorRegistry;
    this.logger = logger;
  }

  validateTaskType(taskType) {
    const normalizedTaskType = String(
      taskType || '',
    ).trim();

    if (
      !normalizedTaskType ||
      !this.taskExecutorRegistry.has(
        normalizedTaskType,
      )
    ) {
      throw new WorkflowEnginePortError(
        `BPMN Service Task sử dụng task type chưa được hỗ trợ: "${normalizedTaskType}".`,
        {
          code: 'UNSUPPORTED_BPMN_TASK_TYPE',
          details: {
            taskType: normalizedTaskType,
            supportedTaskTypes:
              this.taskExecutorRegistry.listTaskTypes(),
          },
        },
      );
    }

    return normalizedTaskType;
  }

  createActivationIdentity({
    processInstanceId,
    activityId,
    engineExecutionId,
  }) {
    const normalizedProcessInstanceId = String(
      processInstanceId || '',
    ).trim();
    const normalizedActivityId = String(
      activityId || '',
    ).trim();
    const normalizedEngineExecutionId = String(
      engineExecutionId || '',
    ).trim();

    if (
      !normalizedProcessInstanceId ||
      !normalizedActivityId ||
      !normalizedEngineExecutionId
    ) {
      throw new WorkflowEnginePortError(
        'BPMN Service Task activation thiếu processInstanceId, activityId hoặc engineExecutionId.',
        {
          code: 'INVALID_BPMN_TASK_ACTIVATION',
          details: {
            processInstanceId:
              normalizedProcessInstanceId,
            activityId: normalizedActivityId,
            engineExecutionId:
              normalizedEngineExecutionId,
          },
        },
      );
    }

    /*
     * bpmn-engine tạo executionId mới cho mỗi lần activity được kích hoạt.
     * Vì vậy executionId này vừa phân biệt đúng các vòng lặp Reject, vừa ổn
     * định khi recover cùng engine snapshot. Durable Runner có thể reuse kết
     * quả đã commit nếu crash xảy ra sau side effect nhưng trước BPMN snapshot.
     */
    return Object.freeze({
      activationId:
        normalizedEngineExecutionId,
      executionId:
        `workflow_task_${normalizedProcessInstanceId}_${normalizedEngineExecutionId}`,
      idempotencyKey:
        `workflow:${normalizedProcessInstanceId}:${normalizedActivityId}:${normalizedEngineExecutionId}`,
    });
  }

  findLatestCompletedExecution({
    processInstanceId,
    baseExecutionId,
  }) {
    if (!this.durableTaskRunner?.store) return null;
    try {
      const executions =
        this.durableTaskRunner.store.listTaskExecutions({
          processInstanceId,
          limit: 100,
        });
      const candidates = executions.filter(
        (e) =>
          (e.executionId === baseExecutionId ||
            e.executionId.startsWith(
              `${baseExecutionId}:attempt:`,
            )) &&
          e.status === 'completed',
      );
      candidates.sort(
        (a, b) =>
          (b.attempt || 1) - (a.attempt || 1),
      );
      return candidates[0] || null;
    } catch (_error) {
      return null;
    }
  }

  async executeServiceTask({
    processInstanceId,
    activityId,
    engineExecutionId,
    taskType,
    projectContext,
    input = {},
    signal,
    reportProgress,
    onExecutionStarted,
  }) {
    const normalizedTaskType =
      this.validateTaskType(taskType);
    const identity =
      this.createActivationIdentity({
        processInstanceId,
        activityId,
        engineExecutionId,
      });
    const completedExecution =
      this.findLatestCompletedExecution({
        processInstanceId,
        baseExecutionId: identity.executionId,
      });
    const targetExecutionId =
      completedExecution?.executionId ||
      identity.executionId;
    const targetIdempotencyKey =
      completedExecution?.idempotencyKey ||
      identity.idempotencyKey;
    const targetAttempt =
      completedExecution?.attempt || 1;

    const taskExecution = Object.freeze({
      executionId: targetExecutionId,
      idempotencyKey: targetIdempotencyKey,
      activationId: identity.activationId,
      processInstanceId,
      activityId,
      taskType: normalizedTaskType,
    });

    onExecutionStarted?.(taskExecution);

    const result =
      await this.durableTaskRunner.execute({
        executionId: targetExecutionId,
        idempotencyKey: targetIdempotencyKey,
        taskType: normalizedTaskType,
        projectContext,
        input,
        processInstanceId,
        activityId,
        attempt: targetAttempt,
        signal,
        reportProgress,
      });

    return {
      output: result.output,
      durable: result.durable,
      taskExecution,
    };
  }

  async cancelServiceTask({
    taskType,
    executionId,
  }) {
    if (!executionId) return false;

    return this.durableTaskRunner.cancel(
      this.validateTaskType(taskType),
      executionId,
    );
  }

  createEngineService({
    processInstanceId,
    projectContext,
    resolveTaskType,
    resolveInput,
    onTaskStarted,
    onTaskCompleted,
    onTaskFailed,
  }) {
    const taskAdapter = this;

    return function WorkflowService(
      activity,
      executionMessage,
    ) {
      this.activity = activity;
      this.executionMessage = executionMessage;
      this.abortController = new AbortController();
      this.taskExecution = null;
    };

    /*
     * bpmn-elements tạo Service bằng `new Service(activity, message)`.
     * Prototype được gắn ngay sau khi factory được tạo để giữ toàn bộ chi
     * tiết API đặc thù của engine bên ngoài Workflow Manager.
     */
  }

  createBoundEngineService(options) {
    const taskAdapter = this;

    function BoundWorkflowService(
      activity,
      executionMessage,
    ) {
      this.activity = activity;
      this.executionMessage = executionMessage;
      this.abortController = new AbortController();
      this.taskExecution = null;
    }

    BoundWorkflowService.prototype.execute =
      function execute(_message, callback) {
        const activityId = this.activity.id;
        const engineExecutionId = String(
          this.executionMessage?.content
            ?.executionId || '',
        );
        const taskType = options.resolveTaskType({
          activity: this.activity,
          executionMessage:
            this.executionMessage,
        });
        const input = options.resolveInput({
          activity: this.activity,
          executionMessage:
            this.executionMessage,
        });

        options.onTaskStarted?.({
          activityId,
          engineExecutionId,
          taskType,
        });

        taskAdapter
          .executeServiceTask({
            processInstanceId:
              options.processInstanceId,
            activityId,
            engineExecutionId,
            taskType,
            projectContext:
              options.projectContext,
            input,
            signal:
              this.abortController.signal,
            reportProgress: (progress) => {
              options.onTaskProgress?.({
                activityId,
                engineExecutionId,
                taskType,
                progress,
              });
            },
          })
          .then((result) => {
            this.taskExecution =
              result.taskExecution;
            options.onTaskCompleted?.({
              activityId,
              engineExecutionId,
              taskType,
              result,
            });
            callback(null, {
              ...result.output,
              taskExecution:
                result.taskExecution,
            });
          })
          .catch((error) => {
            options.onTaskFailed?.({
              activityId,
              engineExecutionId,
              taskType,
              error,
            });
            callback(error);
          });
      };

    BoundWorkflowService.prototype.stop =
      function stop() {
        this.abortController.abort();

        if (this.taskExecution) {
          void taskAdapter.cancelServiceTask({
            taskType:
              this.taskExecution.taskType,
            executionId:
              this.taskExecution.executionId,
          });
        }
      };

    BoundWorkflowService.prototype.discard =
      BoundWorkflowService.prototype.stop;

    return BoundWorkflowService;
  }
}

module.exports = {
  BpmnTaskAdapter,
};
