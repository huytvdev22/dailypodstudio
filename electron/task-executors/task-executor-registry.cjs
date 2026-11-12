'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
} = require('./base-task-executor.cjs');

class TaskExecutorRegistry {
  constructor() {
    this.executors = new Map();
  }

  register(executor) {
    const taskType = String(executor?.taskType || '').trim();

    if (
      !taskType ||
      !executor ||
      typeof executor.execute !== 'function'
    ) {
      throw new TaskExecutionError({
        message:
          'Executor đăng ký phải có taskType và hàm execute().',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'INVALID_TASK_EXECUTOR',
        taskType,
      });
    }

    if (this.executors.has(taskType)) {
      throw new TaskExecutionError({
        message:
          `Task type "${taskType}" đã được đăng ký.`,
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'DUPLICATE_TASK_TYPE',
        taskType,
      });
    }

    this.executors.set(taskType, executor);
    return executor;
  }

  unregister(taskType) {
    return this.executors.delete(
      String(taskType || '').trim(),
    );
  }

  has(taskType) {
    return this.executors.has(
      String(taskType || '').trim(),
    );
  }

  get(taskType) {
    const normalizedTaskType = String(
      taskType || '',
    ).trim();
    const executor = this.executors.get(normalizedTaskType);

    if (!executor) {
      throw new TaskExecutionError({
        message:
          `Task type "${normalizedTaskType}" chưa được hỗ trợ.`,
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'UNKNOWN_TASK_TYPE',
        taskType: normalizedTaskType,
      });
    }

    return executor;
  }

  listTaskTypes() {
    return [...this.executors.keys()].sort((left, right) =>
      left.localeCompare(right),
    );
  }

  execute(taskType, request) {
    return this.get(taskType).execute(request);
  }

  cancel(taskType, executionId) {
    const executor = this.get(taskType);

    if (typeof executor.cancel !== 'function') {
      return Promise.resolve(false);
    }

    return executor.cancel(executionId);
  }
}

module.exports = {
  TaskExecutorRegistry,
};

