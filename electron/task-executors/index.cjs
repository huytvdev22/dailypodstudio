'use strict';

const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
  classifyTaskExecutionError,
  normalizeProjectContext,
  normalizeTaskExecutionRequest,
} = require('./base-task-executor.cjs');
const { TaskExecutorRegistry } = require('./task-executor-registry.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireObject, requireText } = require('./helpers.cjs');
const { ScriptSplitExecutor } = require('./script-split-executor.cjs');
const { ScenarioExecutor } = require('./scenario-executor.cjs');
const { SendPromptExecutor } = require('./send-prompt-executor.cjs');
const { GenerateAudioChunkExecutor } = require('./generate-audio-chunk-executor.cjs');
const { GenerateImageExecutor } = require('./generate-image-executor.cjs');
const { registerDefaultTaskExecutors } = require('./register.cjs');
const { WorkflowScenarioRunner } = require('./scenario-runner/index.cjs');

module.exports = {
  // Base classes and errors
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
  classifyTaskExecutionError,
  normalizeProjectContext,
  normalizeTaskExecutionRequest,

  // Registry
  TaskExecutorRegistry,

  // Constants & helpers
  TASK_TYPES,
  requireObject,
  requireText,

  // Built-in executors
  ScriptSplitExecutor,
  ScenarioExecutor,
  SendPromptExecutor,
  GenerateAudioChunkExecutor,
  GenerateImageExecutor,
  registerDefaultTaskExecutors,

  // Dedicated Scenario Runner
  WorkflowScenarioRunner,
};
