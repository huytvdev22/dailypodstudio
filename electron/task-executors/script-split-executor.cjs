'use strict';

const { TaskExecutor } = require('./base-task-executor.cjs');
const { splitScriptIntoChunks } = require('../text-chunker.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireText } = require('./helpers.cjs');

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

module.exports = {
  ScriptSplitExecutor,
};

