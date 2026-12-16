'use strict';

const AUDIO_VIDEO_EXTENSIONS = new Set([
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
]);

const DEFAULT_PRE_ROLL_SEC = 2;
const DEFAULT_POST_ROLL_SEC = 2;
const SINGLE_POINT_FALLBACK_DURATION_MS = 2000;

const TIME_KEYS = [
  'Time',
  'time',
  'timestamp',
  'Timestamp',
  'timeRange',
  'time_range',
  'timecode',
  'Timecode',
  'range',
];

const START_KEYS = ['start', 'startTime', 'start_time', 'startMs', 'start_ms', 'from'];
const END_KEYS = ['end', 'endTime', 'end_time', 'endMs', 'end_ms', 'to'];

const TEXT_KEYS = [
  'Text',
  'text',
  'content',
  'Content',
  'subtitle',
  'Subtitle',
  'line',
  'Line',
  'sentence',
  'Sentence',
  'utterance',
];

const SPEAKER_KEYS = [
  'Correct Speaker',
  'correctSpeaker',
  'correct_speaker',
  'Speaker',
  'speaker',
  'character',
  'Character',
  'voice',
  'Voice',
  'host',
  'Host',
];

const WRAPPER_ARRAY_KEYS = [
  'items',
  'segments',
  'entries',
  'issues',
  'timestamps',
  'reviewItems',
  'corrected_transcript',
  'transcript',
  'data',
  'list',
  'results',
  'rows',
];

const VALID_REVIEW_STATUSES = new Set(['pending', 'ok', 'issue', 'skip']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampSeconds(value, fallback = 2) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(30, Math.round(num * 10) / 10);
}

function pad2(n) {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function pad3(n) {
  return String(Math.max(0, Math.floor(n))).padStart(3, '0');
}

function msToSrtTimestamp(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const rem = total % 1000;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(rem)}`;
}

/**
 * Chuyển chuỗi thời gian linh hoạt sang mili-giây:
 * - HH:MM:SS,mmm hoặc HH:MM:SS.mmm
 * - HH:MM:SS
 * - MM:SS,mmm hoặc MM:SS.mmm
 * - MM:SS
 * - Số giây hoặc mili-giây nếu truyền kiểu number
 */
function parseTimeTokenToMs(rawValue, { numberIsMs = false } = {}) {
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    if (rawValue < 0) return -1;
    return numberIsMs ? Math.round(rawValue) : Math.round(rawValue * 1000);
  }
  if (typeof rawValue !== 'string') return -1;
  const trimmed = rawValue.trim();
  if (!trimmed) return -1;

  // HH:MM:SS(,|.)mmm hoặc HH:MM:SS
  const hmsMatch = trimmed.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?$/);
  if (hmsMatch) {
    const h = Number.parseInt(hmsMatch[1], 10);
    const m = Number.parseInt(hmsMatch[2], 10);
    const s = Number.parseInt(hmsMatch[3], 10);
    const msStr = (hmsMatch[4] || '0').padEnd(3, '0');
    const ms = Number.parseInt(msStr, 10);
    if (m > 59 || s > 59 || ms > 999) return -1;
    return (h * 3600 + m * 60 + s) * 1000 + ms;
  }

  // MM:SS(,|.)mmm hoặc MM:SS
  const msMatch = trimmed.match(/^(\d{1,3}):(\d{1,2})(?:[,.](\d{1,3}))?$/);
  if (msMatch) {
    const m = Number.parseInt(msMatch[1], 10);
    const s = Number.parseInt(msMatch[2], 10);
    const fracStr = (msMatch[3] || '0').padEnd(3, '0');
    const ms = Number.parseInt(fracStr, 10);
    if (s > 59 || ms > 999) return -1;
    return (m * 60 + s) * 1000 + ms;
  }

  // Số thuần dạng chuỗi (giây, ví dụ "12.5" hoặc "12.5s")
  const secMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*s?$/i);
  if (secMatch) {
    const num = Number.parseFloat(secMatch[1]);
    if (!Number.isFinite(num) || num < 0) return -1;
    return numberIsMs ? Math.round(num) : Math.round(num * 1000);
  }

  return -1;
}

/**
 * Parse chuỗi khoảng thời gian như:
 * - "00:00:08,167 --> 00:00:12,223"
 * - "00:00:08.167 -> 00:00:12.223"
 * - "00:00:08,167 - 00:00:12,223"
 * - "00:00:08,167" (mốc đơn)
 */
function parseTimeRangeString(rawTime) {
  if (typeof rawTime !== 'string') return null;
  const cleaned = rawTime.trim();
  if (!cleaned) return null;

  const rangeParts = cleaned.split(/\s*(?:-->|->|—|–|~|\s-\s)\s*/);
  if (rangeParts.length >= 2) {
    const startMs = parseTimeTokenToMs(rangeParts[0]);
    const endMs = parseTimeTokenToMs(rangeParts[1]);
    if (startMs < 0 || endMs < 0) return null;
    const normalizedEnd = endMs >= startMs ? endMs : startMs;
    return {
      startMs,
      endMs: normalizedEnd,
      timeRaw: cleaned,
    };
  }

  const singleStart = parseTimeTokenToMs(cleaned);
  if (singleStart < 0) return null;
  return {
    startMs: singleStart,
    endMs: singleStart + SINGLE_POINT_FALLBACK_DURATION_MS,
    timeRaw: cleaned,
  };
}

function findFirstKey(obj, candidates) {
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined && obj[key] !== null) {
      return { key, value: obj[key] };
    }
  }
  // Fallback case-insensitive / whitespace-normalized
  const normalizedMap = new Map();
  for (const key of Object.keys(obj)) {
    const norm = key.toLowerCase().replace(/[\s_-]+/g, '');
    if (!normalizedMap.has(norm)) {
      normalizedMap.set(norm, key);
    }
  }
  for (const candidate of candidates) {
    const norm = candidate.toLowerCase().replace(/[\s_-]+/g, '');
    const matchedKey = normalizedMap.get(norm);
    if (matchedKey && obj[matchedKey] !== undefined && obj[matchedKey] !== null) {
      return { key: matchedKey, value: obj[matchedKey] };
    }
  }
  return null;
}

/**
 * Parse JSON mềm (hỗ trợ chuỗi JSON thuần, markdown code fence ```json ... ```,
 * hoặc text có nhúng mảng/object JSON).
 */
function parseJsonLenientForReview(rawInput) {
  if (rawInput === undefined || rawInput === null) {
    return { ok: false, error: 'Đầu vào trống.' };
  }
  if (Array.isArray(rawInput) || isPlainObject(rawInput)) {
    return { ok: true, value: rawInput };
  }
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Đầu vào không phải mảng JSON hoặc chuỗi JSON.' };
  }

  const trimmed = rawInput.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Chuỗi JSON đầu vào đang trống.' };
  }

  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    // tiếp tục thử bóc markdown fence
  }

  const fenceMatch = trimmed.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return { ok: true, value: JSON.parse(fenceMatch[1].trim()) };
    } catch {
      // tiếp tục tìm bracket
    }
  }

  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    try {
      return {
        ok: true,
        value: JSON.parse(trimmed.slice(firstBracket, lastBracket + 1)),
      };
    } catch {
      // tiếp tục thử object
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return {
        ok: true,
        value: JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)),
      };
    } catch {
      // fall through
    }
  }

  return { ok: false, error: 'Không phân tích được JSON hợp lệ từ đầu vào.' };
}

function extractRawArrayFromParsed(parsed) {
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (isPlainObject(parsed)) {
    for (const key of WRAPPER_ARRAY_KEYS) {
      if (Array.isArray(parsed[key])) {
        return parsed[key];
      }
    }
    // Nếu object có 1 key bất kỳ chứa mảng object thì lấy mảng đó
    for (const value of Object.values(parsed)) {
      if (Array.isArray(value) && value.length > 0 && isPlainObject(value[0])) {
        return value;
      }
    }
    // Trường hợp user truyền đúng 1 item đơn lẻ dạng object
    if (findFirstKey(parsed, TIME_KEYS) || findFirstKey(parsed, START_KEYS)) {
      return [parsed];
    }
  }
  return null;
}

function normalizeReviewStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();
  if (VALID_REVIEW_STATUSES.has(normalized)) return normalized;
  return 'pending';
}

function extractTimeFromRecord(record) {
  const timeMatch = findFirstKey(record, TIME_KEYS);
  if (timeMatch) {
    const parsedRange = parseTimeRangeString(String(timeMatch.value));
    if (parsedRange) {
      return {
        ...parsedRange,
        consumedKeys: [timeMatch.key],
      };
    }
  }

  const startMatch = findFirstKey(record, START_KEYS);
  const endMatch = findFirstKey(record, END_KEYS);
  if (startMatch) {
    const startIsMs = /ms$/i.test(startMatch.key);
    const startMs = parseTimeTokenToMs(startMatch.value, { numberIsMs: startIsMs });
    if (startMs >= 0) {
      let endMs = startMs + SINGLE_POINT_FALLBACK_DURATION_MS;
      const consumedKeys = [startMatch.key];
      if (endMatch) {
        const endIsMs = /ms$/i.test(endMatch.key);
        const parsedEnd = parseTimeTokenToMs(endMatch.value, { numberIsMs: endIsMs });
        if (parsedEnd >= 0) {
          endMs = parsedEnd >= startMs ? parsedEnd : startMs;
          consumedKeys.push(endMatch.key);
        }
      }
      return {
        startMs,
        endMs,
        timeRaw: `${msToSrtTimestamp(startMs)} --> ${msToSrtTimestamp(endMs)}`,
        consumedKeys,
      };
    }
  }

  return null;
}

/**
 * Chuẩn hóa danh sách đầu vào thành các item Timestamp Review.
 */
function parseTimestampReviewInput(rawInput) {
  const parsed = parseJsonLenientForReview(rawInput);
  if (!parsed.ok) {
    return {
      ok: false,
      error: parsed.error,
      items: [],
      invalidItems: [],
      totalRaw: 0,
    };
  }

  const rawArray = extractRawArrayFromParsed(parsed.value);
  if (!rawArray) {
    return {
      ok: false,
      error:
        'Dữ liệu đầu vào phải là mảng JSON các đoạn timestamp (ví dụ [{ "Time": "00:00:08,167 --> 00:00:12,223", "Text": "...", "Correct Speaker": "..." }]).',
      items: [],
      invalidItems: [],
      totalRaw: 0,
    };
  }

  const items = [];
  const invalidItems = [];

  for (let i = 0; i < rawArray.length; i += 1) {
    const entry = rawArray[i];
    if (!isPlainObject(entry)) {
      invalidItems.push({
        index: i + 1,
        reason: 'Phần tử không phải JSON object.',
        raw: entry,
      });
      continue;
    }

    const timeInfo = extractTimeFromRecord(entry);
    if (!timeInfo) {
      invalidItems.push({
        index: i + 1,
        reason: 'Không đọc được mốc thời gian hợp lệ (Time / start-end).',
        raw: entry,
      });
      continue;
    }

    const textMatch = findFirstKey(entry, TEXT_KEYS);
    const speakerMatch = findFirstKey(entry, SPEAKER_KEYS);

    const consumed = new Set([
      ...timeInfo.consumedKeys,
      ...(textMatch ? [textMatch.key] : []),
      ...(speakerMatch ? [speakerMatch.key] : []),
      'reviewStatus',
      'reviewNote',
      'id',
      'index',
      'startMs',
      'endMs',
      'timeRaw',
      'extraFields',
      'raw',
    ]);

    const extraFields = {};
    for (const [k, v] of Object.entries(entry)) {
      if (consumed.has(k) || v === undefined || v === null || v === '') continue;
      extraFields[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
    }

    const itemIndex = items.length + 1;
    items.push({
      id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `tr-${itemIndex}`,
      index: itemIndex,
      timeRaw: timeInfo.timeRaw,
      startMs: timeInfo.startMs,
      endMs: timeInfo.endMs,
      text: textMatch ? String(textMatch.value) : '',
      speaker: speakerMatch ? String(speakerMatch.value).trim() : '',
      speakerFieldName: speakerMatch ? speakerMatch.key : 'Correct Speaker',
      extraFields,
      reviewStatus: normalizeReviewStatus(entry.reviewStatus),
      reviewNote: typeof entry.reviewNote === 'string' ? entry.reviewNote : '',
      raw: JSON.parse(JSON.stringify(entry)),
    });
  }

  return {
    ok: true,
    error: null,
    items,
    invalidItems,
    totalRaw: rawArray.length,
  };
}

function summarizeTimestampReviewItems(items = []) {
  const summary = {
    total: 0,
    okCount: 0,
    issueCount: 0,
    skipCount: 0,
    pendingCount: 0,
    reviewedCount: 0,
  };

  if (!Array.isArray(items)) return summary;
  summary.total = items.length;
  for (const item of items) {
    const status = normalizeReviewStatus(item?.reviewStatus);
    if (status === 'ok') summary.okCount += 1;
    else if (status === 'issue') summary.issueCount += 1;
    else if (status === 'skip') summary.skipCount += 1;
    else summary.pendingCount += 1;
  }
  summary.reviewedCount = summary.total - summary.pendingCount;
  return summary;
}

function formatItemForExport(item) {
  const baseRaw = isPlainObject(item?.raw) ? JSON.parse(JSON.stringify(item.raw)) : {};
  if (!findFirstKey(baseRaw, TIME_KEYS) && item?.timeRaw) {
    baseRaw.Time = item.timeRaw;
  }
  if (!findFirstKey(baseRaw, TEXT_KEYS) && item?.text) {
    baseRaw.Text = item.text;
  }
  if (!findFirstKey(baseRaw, SPEAKER_KEYS) && item?.speaker) {
    baseRaw[item.speakerFieldName || 'Correct Speaker'] = item.speaker;
  }
  return {
    ...baseRaw,
    reviewStatus: normalizeReviewStatus(item?.reviewStatus),
    reviewNote: typeof item?.reviewNote === 'string' ? item.reviewNote : '',
  };
}

/**
 * Xây dựng payload output chuẩn cho block `podcast.timestamp-review`
 * từ dữ liệu gốc + các chỉnh sửa đánh dấu của người dùng.
 */
function buildTimestampReviewOutput(baseState = {}, edits = null) {
  const baseItems = Array.isArray(baseState?.items) ? baseState.items : [];
  const editsById = new Map();
  if (Array.isArray(edits?.items)) {
    for (const editedItem of edits.items) {
      if (editedItem?.id) {
        editsById.set(String(editedItem.id), editedItem);
      }
    }
  } else if (Array.isArray(edits)) {
    for (const editedItem of edits) {
      if (editedItem?.id) {
        editsById.set(String(editedItem.id), editedItem);
      }
    }
  }

  const mergedItems = baseItems.map((item, idx) => {
    const id = item?.id || `tr-${idx + 1}`;
    const patch = editsById.get(id);
    const reviewStatus = normalizeReviewStatus(
      patch?.reviewStatus !== undefined ? patch.reviewStatus : item?.reviewStatus,
    );
    const reviewNote =
      typeof patch?.reviewNote === 'string'
        ? patch.reviewNote
        : typeof item?.reviewNote === 'string'
          ? item.reviewNote
          : '';
    return {
      ...item,
      id,
      index: idx + 1,
      reviewStatus,
      reviewNote,
    };
  });

  const exportItems = mergedItems.map(formatItemForExport);
  const flagged = exportItems.filter((item) => item.reviewStatus === 'issue');
  const okItems = exportItems.filter((item) => item.reviewStatus === 'ok');
  const skippedItems = exportItems.filter((item) => item.reviewStatus === 'skip');
  const summary = summarizeTimestampReviewItems(mergedItems);

  const audioPath =
    typeof edits?.audioPath === 'string' && edits.audioPath.trim()
      ? edits.audioPath.trim()
      : typeof baseState?.audioPath === 'string'
        ? baseState.audioPath.trim()
        : '';
  const audioIsExternal =
    typeof edits?.audioIsExternal === 'boolean'
      ? edits.audioIsExternal
      : Boolean(baseState?.audioIsExternal);
  const preRollSec = clampSeconds(
    edits?.preRollSec ?? baseState?.preRollSec,
    DEFAULT_PRE_ROLL_SEC,
  );
  const postRollSec = clampSeconds(
    edits?.postRollSec ?? baseState?.postRollSec,
    DEFAULT_POST_ROLL_SEC,
  );
  const feedback =
    typeof edits?.feedback === 'string'
      ? edits.feedback.trim()
      : typeof baseState?.feedback === 'string'
        ? baseState.feedback.trim()
        : '';

  const result = {
    items: exportItems,
    flagged,
    okItems,
    skippedItems,
    summary,
    audioPath: audioPath || null,
    audioIsExternal,
    preRollSec,
    postRollSec,
    feedback,
    reviewItems: mergedItems,
    invalidCount: Number(baseState?.invalidCount) || 0,
  };

  return {
    result,
    items: exportItems,
    flagged,
    okItems,
    summary,
  };
}

/**
 * Trích đường dẫn tệp audio/video từ đầu vào linh hoạt:
 * - string path
 * - object asset ({ relativePath, filePath, path, audio: { relativePath } })
 * - mảng asset (lấy phần tử đầu tiên có path hợp lệ)
 */
function resolveAudioPathCandidate(rawAudio) {
  if (typeof rawAudio === 'string') {
    return rawAudio.trim();
  }
  if (Array.isArray(rawAudio)) {
    for (const item of rawAudio) {
      const candidate = resolveAudioPathCandidate(item);
      if (candidate) return candidate;
    }
    return '';
  }
  if (isPlainObject(rawAudio)) {
    for (const key of ['relativePath', 'filePath', 'audioPath', 'path']) {
      if (typeof rawAudio[key] === 'string' && rawAudio[key].trim()) {
        return rawAudio[key].trim();
      }
    }
    if (isPlainObject(rawAudio.audio)) {
      return resolveAudioPathCandidate(rawAudio.audio);
    }
  }
  return '';
}

module.exports = {
  AUDIO_VIDEO_EXTENSIONS,
  DEFAULT_PRE_ROLL_SEC,
  DEFAULT_POST_ROLL_SEC,
  clampSeconds,
  msToSrtTimestamp,
  parseTimeTokenToMs,
  parseTimeRangeString,
  parseJsonLenientForReview,
  parseTimestampReviewInput,
  summarizeTimestampReviewItems,
  buildTimestampReviewOutput,
  resolveAudioPathCandidate,
};
