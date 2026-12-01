'use strict';

const TASK_TYPES = Object.freeze({
  SCRIPT_SPLIT: 'script.split',
  SCENARIO_EXECUTE: 'scenario.execute',
  PROMPT_SEND: 'prompt.send',
  AUDIO_GENERATE_CHUNK: 'audio.generate-chunk',
  IMAGE_GENERATE: 'image.generate',
});

module.exports = {
  TASK_TYPES,
};

