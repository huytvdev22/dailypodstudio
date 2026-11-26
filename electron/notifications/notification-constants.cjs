'use strict';

const NOTIFICATION_LEVELS = Object.freeze(['info', 'success', 'warning', 'error']);
const NOTIFICATION_LEVEL_SET = new Set(NOTIFICATION_LEVELS);

const NOTIFICATION_CHANNELS = Object.freeze(['in-app', 'os', 'telegram', 'webhook']);
const NOTIFICATION_CHANNEL_SET = new Set(NOTIFICATION_CHANNELS);

const NOTIFICATION_EVENT_KEYS = Object.freeze({
  WORKFLOW_WAITING: 'workflow.waiting',
  WORKFLOW_COMPLETED: 'workflow.completed',
  WORKFLOW_FAILED: 'workflow.failed',
  CONVERSATION_FINISHED: 'conversation.finished',
  WORKFLOW_BLOCK: 'workflow.block',
  MCP_AGENT: 'mcp.agent',
});

const DEFAULT_NOTIFICATION_RULES = Object.freeze({
  [NOTIFICATION_EVENT_KEYS.WORKFLOW_WAITING]: {
    enabled: true,
    channels: ['in-app', 'os', 'telegram'],
  },
  [NOTIFICATION_EVENT_KEYS.WORKFLOW_COMPLETED]: {
    enabled: true,
    channels: ['in-app', 'os', 'telegram'],
  },
  [NOTIFICATION_EVENT_KEYS.WORKFLOW_FAILED]: {
    enabled: true,
    channels: ['in-app', 'os', 'telegram', 'webhook'],
  },
  [NOTIFICATION_EVENT_KEYS.CONVERSATION_FINISHED]: {
    enabled: false,
    channels: ['in-app', 'os'],
  },
  [NOTIFICATION_EVENT_KEYS.WORKFLOW_BLOCK]: {
    enabled: true,
    channels: ['in-app', 'os', 'telegram', 'webhook'],
  },
  [NOTIFICATION_EVENT_KEYS.MCP_AGENT]: {
    enabled: true,
    channels: ['in-app', 'os'],
  },
});

const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  enabled: true,
  doNotDisturb: false,
  dedupeWindowMs: 8000,
  os: {
    enabled: true,
    soundEnabled: true,
    onlyWhenUnfocused: false,
    dockBadgeEnabled: true,
  },
  inApp: {
    enabled: true,
    showToast: true,
  },
  telegram: {
    enabled: false,
    interactiveEnabled: true,
    liveTimelineEnabled: true,
    botToken: '',
    chatId: '',
    parseMode: 'HTML',
  },
  webhook: {
    enabled: false,
    url: '',
    method: 'POST',
    headers: {},
    timeoutMs: 10000,
  },
  rules: DEFAULT_NOTIFICATION_RULES,
});

const DEFAULT_EXTERNAL_TIMEOUT_MS = 10000;
const DEFAULT_DEDUPE_WINDOW_MS = 8000;
const MAX_STORED_NOTIFICATIONS = 300;
const MASKED_SECRET_PREFIX = '••••';

function normalizeNotificationLevel(level, fallback = 'info') {
  const normalized = String(level || '').trim().toLowerCase();
  return NOTIFICATION_LEVEL_SET.has(normalized) ? normalized : fallback;
}

function normalizeNotificationChannels(channels, fallback = []) {
  if (!Array.isArray(channels)) return [...fallback];
  const unique = [];
  const seen = new Set();
  for (const ch of channels) {
    const normalized = String(ch || '').trim().toLowerCase();
    if (!NOTIFICATION_CHANNEL_SET.has(normalized) || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    unique.push(normalized);
  }
  return unique;
}

function maskSecretValue(secret) {
  const raw = String(secret || '').trim();
  if (!raw) return '';
  if (raw.length <= 4) return MASKED_SECRET_PREFIX;
  return `${MASKED_SECRET_PREFIX}${raw.slice(-4)}`;
}

function isMaskedSecretValue(value) {
  return typeof value === 'string' && value.startsWith(MASKED_SECRET_PREFIX);
}

module.exports = {
  NOTIFICATION_LEVELS,
  NOTIFICATION_LEVEL_SET,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNEL_SET,
  NOTIFICATION_EVENT_KEYS,
  DEFAULT_NOTIFICATION_RULES,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_EXTERNAL_TIMEOUT_MS,
  DEFAULT_DEDUPE_WINDOW_MS,
  MAX_STORED_NOTIFICATIONS,
  MASKED_SECRET_PREFIX,
  normalizeNotificationLevel,
  normalizeNotificationChannels,
  maskSecretValue,
  isMaskedSecretValue,
};
