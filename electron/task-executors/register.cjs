'use strict';

const { ScriptSplitExecutor } = require('./script-split-executor.cjs');
const { ScenarioExecutor } = require('./scenario-executor.cjs');
const { SendPromptExecutor } = require('./send-prompt-executor.cjs');
const { GenerateAudioChunkExecutor } = require('./generate-audio-chunk-executor.cjs');
const { GenerateImageExecutor } = require('./generate-image-executor.cjs');

function registerDefaultTaskExecutors(
  registry,
  {
    scenarioRunner,
    speechService,
    imageService = null,
    webGatewayService = null,
    projectFileService = null,
    projectManager = null,
    conversationService = null,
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

  const resolvedWebGateway =
    webGatewayService || scenarioRunner?.webGatewayService || null;
  if (resolvedWebGateway) {
    const resolvedProjectFileService =
      projectFileService ||
      scenarioRunner?.projectFileService ||
      imageService?.projectFileService ||
      null;
    registry.register(
      new SendPromptExecutor({
        webGatewayService: resolvedWebGateway,
        projectFileService: resolvedProjectFileService,
        projectManager: projectManager || scenarioRunner?.projectManager || null,
        getConversationService: () =>
          conversationService || scenarioRunner?.conversationService || null,
      }),
    );
  }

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
