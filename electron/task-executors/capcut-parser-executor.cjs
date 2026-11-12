'use strict';

const { TaskExecutor } = require('./base-task-executor.cjs');
const { parseCapcutDraft } = require('../capcut-parser.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireObject } = require('./helpers.cjs');

class CapCutParserExecutor extends TaskExecutor {
  constructor({
    parseDraft = parseCapcutDraft,
  } = {}) {
    super(TASK_TYPES.CAPCUT_PARSE);
    this.parseDraft = parseDraft;
  }

  async run(context) {
    const draftJson = requireObject(
      context.input.draftJson,
      'draftJson',
      context,
    );

    const result = this.parseDraft(draftJson);

    return {
      ...result,
      assets: {
        phraseSrt: {
          mediaType: 'application/x-subrip',
          content: result.phraseSrt,
        },
        wordSrt: {
          mediaType: 'application/x-subrip',
          content: result.wordSrt,
          available: result.summary.hasWordTiming,
        },
      },
    };
  }
}

module.exports = {
  CapCutParserExecutor,
};

