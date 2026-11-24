'use strict';

const DEFAULT_SPEAKER_SPLIT_OPTIONS = Object.freeze({
  maxChars: 5000,
  csvTemplate: '<p class="zh">${row}</p>',
});

// Hỗ trợ tên speaker Unicode (Trung/Việt/Anh/Nhật/Hàn), dấu cách/số ngắn, chú thích trong ngoặc ()/（） và dấu : hoặc ： (tránh URL :// và timestamp).
const SPEAKER_LINE_REGEX =
  /^(\p{L}[\p{L}\p{N}_ .-]{0,35}(?:\s*[\(（][^\)）]{1,40}[\)）])?)\s*[:：](?!\/\/)\s*(.*)$/u;

const PREFERRED_TEXT_KEYS = Object.freeze([
  'content',
  'script',
  'scriptContent',
  'text',
  'value',
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resolveSpeakerSplitOptions(rawOptions = {}) {
  const rawMaxChars = rawOptions?.maxChars;
  const maxChars =
    rawMaxChars === undefined || rawMaxChars === null || rawMaxChars === ''
      ? DEFAULT_SPEAKER_SPLIT_OPTIONS.maxChars
      : Number(rawMaxChars);

  if (!Number.isFinite(maxChars) || maxChars < 1) {
    throw new Error('Max Chars phải là số nguyên dương (>= 1).');
  }

  const rawTemplate = rawOptions?.csvTemplate;
  const csvTemplate =
    rawTemplate === undefined || rawTemplate === null
      ? DEFAULT_SPEAKER_SPLIT_OPTIONS.csvTemplate
      : String(rawTemplate).trim();

  return {
    maxChars: Math.floor(maxChars),
    csvTemplate,
  };
}

function extractSourceText(rawInput) {
  if (rawInput === undefined || rawInput === null) {
    throw new Error('Thiếu văn bản đầu vào cho Split by Speaker.');
  }

  if (typeof rawInput === 'string') {
    return rawInput;
  }

  if (Array.isArray(rawInput)) {
    return rawInput
      .map((item) => {
        if (typeof item === 'string') return item;
        if (isPlainObject(item) && typeof item.text === 'string') {
          return item.text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }

  if (isPlainObject(rawInput)) {
    for (const key of PREFERRED_TEXT_KEYS) {
      if (typeof rawInput[key] === 'string') {
        return rawInput[key];
      }
    }
  }

  throw new Error('Đầu vào của Split by Speaker phải là chuỗi văn bản.');
}

function splitLongSegmentByPieces(segment, maxChars, regex) {
  const rawParts = segment.split(regex).filter(Boolean);
  if (rawParts.length <= 1) {
    const hardChunks = [];
    for (let i = 0; i < segment.length; i += maxChars) {
      const part = segment.slice(i, i + maxChars).trim();
      if (part) hardChunks.push(part);
    }
    return hardChunks;
  }

  const chunks = [];
  let current = '';

  for (const part of rawParts) {
    const candidate = current + part;
    if (candidate.trim().length <= maxChars) {
      current = candidate;
      continue;
    }

    if (current.trim()) {
      chunks.push(current.trim());
    }

    const trimmedPart = part.trimStart();
    if (trimmedPart.length <= maxChars) {
      current = trimmedPart;
    } else {
      const nested =
        regex.source.includes('。')
          ? splitLongSegmentByPieces(trimmedPart, maxChars, /(?<=[，,、；;\s])/g)
          : splitLongSegmentByPieces(trimmedPart, maxChars, /$^/g);
      chunks.push(...nested);
      current = '';
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
}

function splitTurnWithMaxChars(turnText, maxChars) {
  const normalized = String(turnText).replace(/\r?\n/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  return splitLongSegmentByPieces(
    normalized,
    maxChars,
    /(?<=[。？！\?!]|\.\.\.|……)/g,
  );
}

function formatCsvRow(rowText, csvTemplate) {
  const cleaned = String(rowText).replace(/\r?\n/g, ' ').trim();
  if (!csvTemplate) return cleaned;
  if (csvTemplate.includes('${row}')) {
    return csvTemplate.replace(/\$\{row\}/g, () => cleaned);
  }
  return `${csvTemplate}${cleaned}`;
}

const TRANSCRIPT_MARKER_REGEX = /^\s*#{1,6}\s*TRANSCRIPT\s*:?\s*$/i;
const MARKDOWN_BOUNDARY_REGEX = /^(?:#{1,6}\s+|[-*_]{3,}\s*$)/;

function sliceDialogueLines(sourceText) {
  const allLines = sourceText.split(/\r?\n/);
  const markerIndex = allLines.findIndex((line) =>
    TRANSCRIPT_MARKER_REGEX.test(line),
  );
  return markerIndex >= 0 ? allLines.slice(markerIndex + 1) : allLines;
}

/**
 * Tách văn bản theo từng lượt Speaker, chỉ giữ các lượt đúng định dạng `Speaker: ...`
 * (tự động bỏ qua phần metadata/director's notes trước `#### TRANSCRIPT` và các dòng ngoài format speaker).
 */
function splitTextBySpeaker(rawInput, rawOptions = {}) {
  const { maxChars, csvTemplate } = resolveSpeakerSplitOptions(rawOptions);
  const sourceText = extractSourceText(rawInput);

  if (!sourceText.trim()) {
    throw new Error('Văn bản đầu vào của Split by Speaker đang rỗng.');
  }

  const lines = sliceDialogueLines(sourceText);
  const rawTurns = [];
  let currentTurn = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (MARKDOWN_BOUNDARY_REGEX.test(trimmed)) {
      if (currentTurn) {
        rawTurns.push(currentTurn.trim());
        currentTurn = '';
      }
      continue;
    }

    if (SPEAKER_LINE_REGEX.test(trimmed)) {
      if (currentTurn) {
        rawTurns.push(currentTurn.trim());
      }
      currentTurn = trimmed;
    } else if (currentTurn) {
      currentTurn += ` ${trimmed}`;
    }
  }

  if (currentTurn) {
    rawTurns.push(currentTurn.trim());
  }

  const list = rawTurns.flatMap((turn) => splitTurnWithMaxChars(turn, maxChars));
  const csv = list.map((item) => formatCsvRow(item, csvTemplate)).join('\n');

  return {
    list,
    csv,
    totalRows: list.length,
  };
}

module.exports = {
  DEFAULT_SPEAKER_SPLIT_OPTIONS,
  SPEAKER_LINE_REGEX,
  splitTextBySpeaker,
  resolveSpeakerSplitOptions,
};
