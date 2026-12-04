'use strict';

const MAX_PROGRESS_STRING_CHARS = 512;
const PROGRESS_PREVIEW_CHARS = 240;
const MAX_PROGRESS_NESTED_JSON_BYTES = 2048;
const COMPACT_PAYLOAD_THRESHOLD_BYTES = 2048;

const HEAVY_PROGRESS_KEYS = new Set([
  'result',
  'content',
  'script',
  'scriptContent',
  'rawOutput',
  'stdout',
  'stderr',
  'html',
  'base64',
  'audioBase64',
  'imageBase64',
  'fullText',
]);

function isPlainObject(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === '[object Object]'
  );
}

function measureJsonBytes(value) {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return 0;
    return Buffer.byteLength(serialized, 'utf8');
  } catch (_error) {
    return Infinity;
  }
}

/**
 * Cắt gọn các payload nặng trong progress trước khi ghi xuống SQLite,
 * không mutate object đầu vào để không ảnh hưởng callback in-memory.
 */
function sanitizeProgressForPersistence(progress) {
  if (progress === null || progress === undefined) {
    return progress;
  }

  if (typeof progress === 'string') {
    if (progress.length > MAX_PROGRESS_STRING_CHARS) {
      return `${progress.slice(0, PROGRESS_PREVIEW_CHARS)}...`;
    }
    return progress;
  }

  if (Array.isArray(progress)) {
    const originalBytes = measureJsonBytes(progress);
    if (originalBytes > MAX_PROGRESS_NESTED_JSON_BYTES) {
      return {
        _truncated: true,
        itemCount: progress.length,
        originalBytes,
      };
    }
    return progress;
  }

  if (!isPlainObject(progress)) {
    return progress;
  }

  const sanitized = {};
  let didTruncate = false;

  for (const [key, value] of Object.entries(progress)) {
    if (typeof value === 'string') {
      const shouldTruncate =
        (HEAVY_PROGRESS_KEYS.has(key) &&
          value.length > PROGRESS_PREVIEW_CHARS) ||
        value.length > MAX_PROGRESS_STRING_CHARS;
      if (shouldTruncate) {
        sanitized[key] = `${value.slice(0, PROGRESS_PREVIEW_CHARS)}...`;
        sanitized[`${key}Length`] = value.length;
        didTruncate = true;
      } else {
        sanitized[key] = value;
      }
      continue;
    }

    if (value !== null && typeof value === 'object') {
      const originalBytes = measureJsonBytes(value);
      if (originalBytes > MAX_PROGRESS_NESTED_JSON_BYTES) {
        sanitized[key] = {
          _truncated: true,
          originalBytes,
        };
        didTruncate = true;
      } else {
        sanitized[key] = value;
      }
      continue;
    }

    sanitized[key] = value;
  }

  if (didTruncate) {
    sanitized.truncated = true;
  }

  return sanitized;
}

function isCompactedPlaceholder(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      value._compacted === true,
  );
}

function buildCompactedPlaceholder(rawJsonString) {
  const originalBytes = Buffer.byteLength(
    String(rawJsonString || ''),
    'utf8',
  );
  return JSON.stringify({
    _compacted: true,
    originalBytes,
  });
}

module.exports = {
  MAX_PROGRESS_STRING_CHARS,
  PROGRESS_PREVIEW_CHARS,
  MAX_PROGRESS_NESTED_JSON_BYTES,
  COMPACT_PAYLOAD_THRESHOLD_BYTES,
  HEAVY_PROGRESS_KEYS,
  sanitizeProgressForPersistence,
  isCompactedPlaceholder,
  buildCompactedPlaceholder,
};
