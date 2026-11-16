'use strict';

const TASK_ERROR_CATEGORIES = Object.freeze({
  VALIDATION: 'validation',
  BROWSER: 'browser',
  GATEWAY: 'gateway',
  TIMEOUT: 'timeout',
  CANCELLATION: 'cancellation',
  DOWNLOAD: 'download',
  FILESYSTEM: 'filesystem',
  UNKNOWN: 'unknown',
});

class TaskExecutionError extends Error {
  constructor({
    message,
    category = TASK_ERROR_CATEGORIES.UNKNOWN,
    code = 'TASK_EXECUTION_FAILED',
    taskType,
    executionId,
    details = null,
    cause,
  }) {
    super(String(message || 'Task execution failed.'), {
      cause,
    });
    this.name = 'TaskExecutionError';
    this.category = category;
    this.code = code;
    this.taskType = taskType;
    this.executionId = executionId;
    this.details = details;
  }
}

function normalizeProjectContext(projectContext) {
  const projectId = String(
    projectContext?.projectId || '',
  ).trim();
  const projectDirectory = String(
    projectContext?.projectDirectory || '',
  ).trim();

  if (!projectId || !projectDirectory) {
    throw new TaskExecutionError({
      message:
        'Project Context phải có projectId và projectDirectory.',
      category: TASK_ERROR_CATEGORIES.VALIDATION,
      code: 'INVALID_PROJECT_CONTEXT',
    });
  }

  return Object.freeze({
    projectId,
    projectDirectory,
  });
}

function normalizeTaskExecutionRequest(taskType, request) {
  const executionId = String(
    request?.executionId || '',
  ).trim();

  if (!executionId) {
    throw new TaskExecutionError({
      message: 'Task execution phải có executionId duy nhất.',
      category: TASK_ERROR_CATEGORIES.VALIDATION,
      code: 'INVALID_EXECUTION_ID',
      taskType,
    });
  }

  const signal = request?.signal;
  if (
    signal !== undefined &&
    (
      typeof signal !== 'object' ||
      typeof signal.aborted !== 'boolean'
    )
  ) {
    throw new TaskExecutionError({
      message: 'Cancellation signal không hợp lệ.',
      category: TASK_ERROR_CATEGORIES.VALIDATION,
      code: 'INVALID_ABORT_SIGNAL',
      taskType,
      executionId,
    });
  }

  return Object.freeze({
    executionId,
    projectContext: normalizeProjectContext(
      request?.projectContext,
    ),
    input:
      request?.input &&
      typeof request.input === 'object'
        ? request.input
        : {},
    signal,
    reportProgress:
      typeof request?.reportProgress === 'function'
        ? request.reportProgress
        : null,
  });
}

function classifyTaskExecutionError(
  error,
  { taskType, executionId } = {},
) {
  if (error instanceof TaskExecutionError) {
    if (!error.taskType) error.taskType = taskType;
    if (!error.executionId) {
      error.executionId = executionId;
    }
    return error;
  }

  const message = String(
    error?.message || error || 'Unknown task execution error.',
  );
  const code = String(error?.code || '').toUpperCase();
  const normalizedMessage = message.toLowerCase();
  let category = TASK_ERROR_CATEGORIES.UNKNOWN;

  if (
    code === 'ABORT_ERR' ||
    code === 'ERR_ABORTED' ||
    code === 'GATEWAY_ABORTED' ||
    normalizedMessage.includes('abort') ||
    normalizedMessage.includes('hủy') ||
    normalizedMessage.includes('huỷ') ||
    normalizedMessage.includes('cancel')
  ) {
    category = TASK_ERROR_CATEGORIES.CANCELLATION;
  } else if (
    code.includes('TIMEOUT') ||
    normalizedMessage.includes('timeout') ||
    normalizedMessage.includes('quá thời gian')
  ) {
    category = TASK_ERROR_CATEGORIES.TIMEOUT;
  } else if (code.startsWith('INVALID_GATEWAY')) {
    category = TASK_ERROR_CATEGORIES.VALIDATION;
  } else if (code.startsWith('GATEWAY_') || code.includes('GATEWAY')) {
    category = TASK_ERROR_CATEGORIES.GATEWAY;
  } else if (
    code.startsWith('EACCES') ||
    code.startsWith('ENOENT') ||
    code.startsWith('ENOSPC') ||
    code.startsWith('EROFS') ||
    code.includes('FILE') ||
    normalizedMessage.includes('filesystem') ||
    normalizedMessage.includes('file không')
  ) {
    category = TASK_ERROR_CATEGORIES.FILESYSTEM;
  } else if (
    code.includes('DOWNLOAD') ||
    normalizedMessage.includes('download') ||
    normalizedMessage.includes('tải audio') ||
    normalizedMessage.includes('tải xuống')
  ) {
    category = TASK_ERROR_CATEGORIES.DOWNLOAD;
  } else if (
    code.includes('BROWSER') ||
    code.includes('PLAYWRIGHT') ||
    normalizedMessage.includes('browser') ||
    normalizedMessage.includes('playwright') ||
    normalizedMessage.includes('target closed') ||
    normalizedMessage.includes('target page')
  ) {
    category = TASK_ERROR_CATEGORIES.BROWSER;
  } else if (
    code.includes('INVALID') ||
    code.includes('VALIDATION') ||
    normalizedMessage.includes('không hợp lệ') ||
    normalizedMessage.includes('bắt buộc') ||
    normalizedMessage.includes('đang trống')
  ) {
    category = TASK_ERROR_CATEGORIES.VALIDATION;
  }

  return new TaskExecutionError({
    message,
    category,
    code: code || 'TASK_EXECUTION_FAILED',
    taskType,
    executionId,
    details: error?.details || null,
    cause: error instanceof Error ? error : undefined,
  });
}

class TaskExecutor {
  constructor(taskType) {
    const normalizedTaskType = String(taskType || '').trim();
    if (!normalizedTaskType) {
      throw new TaskExecutionError({
        message: 'Task Executor phải có task type.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'INVALID_TASK_TYPE',
      });
    }

    this.taskType = normalizedTaskType;
  }

  async execute(request) {
    const context = normalizeTaskExecutionRequest(
      this.taskType,
      request,
    );

    if (context.signal?.aborted) {
      throw new TaskExecutionError({
        message: 'Task đã bị hủy trước khi bắt đầu.',
        category: TASK_ERROR_CATEGORIES.CANCELLATION,
        code: 'TASK_CANCELLED',
        taskType: this.taskType,
        executionId: context.executionId,
      });
    }

    try {
      const output = await this.run(context);
      return {
        executionId: context.executionId,
        taskType: this.taskType,
        projectContext: context.projectContext,
        output,
      };
    } catch (error) {
      throw classifyTaskExecutionError(error, {
        taskType: this.taskType,
        executionId: context.executionId,
      });
    }
  }

  async cancel(_executionId) {
    return false;
  }

  async run(_context) {
    throw new TaskExecutionError({
      message: `Task Executor "${this.taskType}" chưa triển khai run().`,
      category: TASK_ERROR_CATEGORIES.UNKNOWN,
      code: 'TASK_EXECUTOR_NOT_IMPLEMENTED',
      taskType: this.taskType,
    });
  }
}

module.exports = {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
  classifyTaskExecutionError,
  normalizeProjectContext,
  normalizeTaskExecutionRequest,
};

