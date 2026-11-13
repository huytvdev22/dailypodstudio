'use strict';

const DEFAULT_URL = 'https://aistudio.google.com/prompts/new_chat';
const HISTORY_URL_PATTERN =
  /^https:\/\/aistudio\.google\.com\/(?:u\/\d+\/)?prompts\/[a-zA-Z0-9_-]+(?:[/?#].*)?$/;

const OFFSCREEN_BOUNDS = Object.freeze({
  x: -10000,
  y: -10000,
  width: 1280,
  height: 800,
});

const COMPOSER_SELECTORS = Object.freeze([
  'textarea[aria-label^="Start typing a prompt"]',
  'textarea[aria-label="Start typing a prompt"]',
  'textarea[aria-label="Type something or tab to choose an example prompt"]',
  'textarea[aria-label="Enter a prompt"]',
  'textarea[placeholder^="Start typing a prompt"]',
  'textarea[placeholder*="prompt"]',
  '[contenteditable="true"][role="textbox"]',
  '[contenteditable="true"][aria-label*="prompt"]',
]);

const RESPONSE_SELECTORS = Object.freeze([
  'ms-chat-turn .model-prompt-container ms-text-chunk',
  'div.output-chunk',
]);

const WORKFLOW_SCENARIO_WORKER_MARKER =
  '__DAILY_PODCAST_WORKFLOW_SCENARIO_WORKER__';

module.exports = {
  DEFAULT_URL,
  HISTORY_URL_PATTERN,
  OFFSCREEN_BOUNDS,
  COMPOSER_SELECTORS,
  RESPONSE_SELECTORS,
  WORKFLOW_SCENARIO_WORKER_MARKER,
};

