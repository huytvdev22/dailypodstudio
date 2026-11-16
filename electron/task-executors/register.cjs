'use strict';

const { ScriptSplitExecutor } = require('./script-split-executor.cjs');
const { CapCutParserExecutor } = require('./capcut-parser-executor.cjs');
const { ScenarioExecutor } = require('./scenario-executor.cjs');
const { GenerateAudioChunkExecutor } = require('./generate-audio-chunk-executor.cjs');

function registerDefaultTaskExecutors(
  registry,
  {
    scenarioRunner,
    scenarioStudioHost,
    speechService,
    aiStudioHost,
    splitScript,
    parseDraft,
  },
) {
  registry.register(
    new ScriptSplitExecutor({ splitScript }),
  );
  registry.register(
    new CapCutParserExecutor({ parseDraft }),
  );
  registry.register(
    new ScenarioExecutor({
      scenarioRunner: scenarioRunner || scenarioStudioHost,
    }),
  );
  registry.register(
    new GenerateAudioChunkExecutor({
      speechService: speechService || aiStudioHost,
    }),
  );

  return registry;
}

module.exports = {
  registerDefaultTaskExecutors,
};
