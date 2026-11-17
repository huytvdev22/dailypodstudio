'use strict';

const { ScriptSplitExecutor } = require('./script-split-executor.cjs');
const { ScenarioExecutor } = require('./scenario-executor.cjs');
const { GenerateAudioChunkExecutor } = require('./generate-audio-chunk-executor.cjs');

function registerDefaultTaskExecutors(
  registry,
  {
    scenarioRunner,
    speechService,
    splitScript,
  },
) {
  registry.register(
    new ScriptSplitExecutor({ splitScript }),
  );
  registry.register(
    new ScenarioExecutor({
      scenarioRunner,
    }),
  );
  registry.register(
    new GenerateAudioChunkExecutor({
      speechService,
    }),
  );

  return registry;
}

module.exports = {
  registerDefaultTaskExecutors,
};
