'use strict';

const { ScriptSplitExecutor } = require('./script-split-executor.cjs');
const { ScenarioExecutor } = require('./scenario-executor.cjs');
const { GenerateAudioChunkExecutor } = require('./generate-audio-chunk-executor.cjs');
const { GenerateImageExecutor } = require('./generate-image-executor.cjs');

function registerDefaultTaskExecutors(
  registry,
  {
    scenarioRunner,
    speechService,
    imageService = null,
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
  if (imageService) {
    registry.register(
      new GenerateImageExecutor({
        imageService,
      }),
    );
  }

  return registry;
}

module.exports = {
  registerDefaultTaskExecutors,
};
