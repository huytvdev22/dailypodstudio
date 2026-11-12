'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
} = require('./base-task-executor.cjs');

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

module.exports = {
  requireObject,
  requireText,
};

