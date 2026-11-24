'use strict';

const { parseJsonLenient } = require('./json-path.cjs');

const DEFAULT_SUBTITLE_MERGE_OPTIONS = Object.freeze({
  softMaxChars: 17,
  hardMaxChars: 20,
  maxDuration: 7000,
  maxGap: 750,
});

const DEFAULT_JSON_TO_SRT_OPTIONS = Object.freeze({
  mergeGaps: true,
  gapMs: 10,
});

const PREFERRED_TRANSCRIPT_KEYS = Object.freeze([
  'corrected_transcript',
  'transcript',
  'segments',
  'subtitles',
  'items',
]);

// Giữ đúng quy tắc CJK từ tool gốc: kết thúc câu tiếng Nhật (kèm tùy chọn （笑）) và dấu ngắt tự nhiên.
const SENTENCE_END_CHARS_REGEX = /[。！？…](\（笑\）)?$/;
const NATURAL_BREAK_CHARS_REGEX = /[。！？…、]$/;
const TIMESTAMP_REGEX = /^(\d{1,3}):(\d{2}):(\d{2})[.,](\d{1,3})$/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Chuẩn hóa chuỗi timestamp SRT (`HH:MM:SS,mmm` hoặc `HH:MM:SS.mmm`) thành mili-giây.
 */
function parseSrtTimestampToMs(timeString) {
  const raw = String(timeString ?? '').trim();
  const match = raw.match(TIMESTAMP_REGEX);
  if (!match) {
    throw new Error(
      `Định dạng thời gian phụ đề không hợp lệ: "${raw}". Cần dạng HH:MM:SS,mmm.`,
    );
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const ms = Number(match[4].padEnd(3, '0'));
  return (hours * 3600 + minutes * 60 + seconds) * 1000 + ms;
}

function isSubtitleSegmentLike(item) {
  return (
    isPlainObject(item) &&
    typeof item.start === 'string' &&
    typeof item.end === 'string' &&
    item.text !== undefined &&
    item.text !== null
  );
}

/**
 * Tách mảng segment phụ đề từ input JSON (hỗ trợ cả JSON string từ AI, mảng trực tiếp hoặc object có key bất kỳ).
 */
function extractTranscriptSegments(rawInput) {
  if (rawInput === undefined || rawInput === null) {
    throw new Error('Thiếu dữ liệu transcript đầu vào.');
  }

  const parsed = parseJsonLenient(rawInput);
  if (!parsed.ok) {
    throw new Error(`Đầu vào không phải JSON hợp lệ: ${parsed.error}`);
  }

  const value = parsed.value;
  let candidateList = null;

  if (Array.isArray(value)) {
    candidateList = value;
  } else if (isPlainObject(value)) {
    for (const key of PREFERRED_TRANSCRIPT_KEYS) {
      if (Array.isArray(value[key])) {
        candidateList = value[key];
        break;
      }
    }

    // Fallback: không hardcode 1 key cố định — tìm mảng đầu tiên chứa phần tử { start, end, text }
    if (!candidateList) {
      for (const propVal of Object.values(value)) {
        if (
          Array.isArray(propVal) &&
          propVal.length > 0 &&
          propVal.some(isSubtitleSegmentLike)
        ) {
          candidateList = propVal;
          break;
        }
      }
    }
  }

  if (!Array.isArray(candidateList)) {
    throw new Error(
      'Không tìm thấy mảng phụ đề hợp lệ (các phần tử có start, end, text) trong JSON đầu vào.',
    );
  }

  return candidateList.map((seg, idx) => {
    if (!isPlainObject(seg)) {
      throw new Error(`Phần tử phụ đề tại vị trí ${idx} không phải object hợp lệ.`);
    }
    const start = typeof seg.start === 'string' ? seg.start.trim() : '';
    const end = typeof seg.end === 'string' ? seg.end.trim() : '';
    if (!start || !end) {
      throw new Error(
        `Phần tử phụ đề tại vị trí ${idx} thiếu trường "start" hoặc "end".`,
      );
    }
    parseSrtTimestampToMs(start);
    parseSrtTimestampToMs(end);
    return {
      start,
      end,
      text: String(seg.text ?? ''),
    };
  });
}

function resolveMergeOptions(rawOptions = {}) {
  const rawSoft = rawOptions.softMaxChars;
  const rawHard = rawOptions.hardMaxChars;
  const softMaxChars =
    rawSoft === undefined || rawSoft === null || rawSoft === ''
      ? DEFAULT_SUBTITLE_MERGE_OPTIONS.softMaxChars
      : Number(rawSoft);
  const hardMaxChars =
    rawHard === undefined || rawHard === null || rawHard === ''
      ? DEFAULT_SUBTITLE_MERGE_OPTIONS.hardMaxChars
      : Number(rawHard);

  if (!Number.isFinite(softMaxChars) || softMaxChars < 1) {
    throw new Error('Soft Limit phải là số nguyên dương (>= 1).');
  }
  if (!Number.isFinite(hardMaxChars) || hardMaxChars < 1) {
    throw new Error('Hard Limit phải là số nguyên dương (>= 1).');
  }
  if (softMaxChars > hardMaxChars) {
    throw new Error(
      `Soft Limit (${softMaxChars}) không được lớn hơn Hard Limit (${hardMaxChars}).`,
    );
  }

  const maxDuration =
    rawOptions.maxDuration === undefined || rawOptions.maxDuration === null
      ? DEFAULT_SUBTITLE_MERGE_OPTIONS.maxDuration
      : Number(rawOptions.maxDuration);
  const maxGap =
    rawOptions.maxGap === undefined || rawOptions.maxGap === null
      ? DEFAULT_SUBTITLE_MERGE_OPTIONS.maxGap
      : Number(rawOptions.maxGap);

  return {
    softMaxChars: Math.floor(softMaxChars),
    hardMaxChars: Math.floor(hardMaxChars),
    maxDuration:
      Number.isFinite(maxDuration) && maxDuration > 0
        ? maxDuration
        : DEFAULT_SUBTITLE_MERGE_OPTIONS.maxDuration,
    maxGap:
      Number.isFinite(maxGap) && maxGap >= 0
        ? maxGap
        : DEFAULT_SUBTITLE_MERGE_OPTIONS.maxGap,
  };
}

/**
 * Gộp các segment phụ đề ngắn theo logic CJK của subtitle-merger.
 */
function mergeSubtitleSegments(transcript, rawOptions = {}) {
  const options = resolveMergeOptions(rawOptions);
  if (!Array.isArray(transcript) || transcript.length === 0) {
    return [];
  }

  const mergedTranscript = [];
  let i = 0;

  while (i < transcript.length) {
    const currentSegment = transcript[i];
    let potentialMergedText = currentSegment.text;
    let bestBreakIndex = i;
    let lastSafeIndex = i;

    for (let j = i + 1; j < transcript.length; j += 1) {
      if (SENTENCE_END_CHARS_REGEX.test(potentialMergedText.trim())) {
        break;
      }

      const nextSegment = transcript[j];
      const nextPotentialText = potentialMergedText + nextSegment.text;
      const potentialDuration =
        parseSrtTimestampToMs(nextSegment.end) -
        parseSrtTimestampToMs(currentSegment.start);
      const gap =
        parseSrtTimestampToMs(nextSegment.start) -
        parseSrtTimestampToMs(transcript[j - 1].end);

      if (
        nextPotentialText.length > options.hardMaxChars ||
        potentialDuration > options.maxDuration ||
        gap > options.maxGap
      ) {
        break;
      }

      potentialMergedText = nextPotentialText;

      if (SENTENCE_END_CHARS_REGEX.test(potentialMergedText.trim())) {
        bestBreakIndex = j;
        break;
      }

      if (NATURAL_BREAK_CHARS_REGEX.test(potentialMergedText.trim())) {
        bestBreakIndex = j;
      }

      if (potentialMergedText.length <= options.softMaxChars) {
        lastSafeIndex = j;
      }
    }

    const finalBreakIndex = bestBreakIndex > i ? bestBreakIndex : lastSafeIndex;
    let finalMergedText = transcript[i].text;
    for (let k = i + 1; k <= finalBreakIndex; k += 1) {
      finalMergedText += transcript[k].text;
    }

    mergedTranscript.push({
      start: transcript[i].start,
      end: transcript[finalBreakIndex].end,
      text: finalMergedText,
    });

    i = finalBreakIndex + 1;
  }

  return mergedTranscript;
}

/**
 * Định dạng tổng số mili-giây thành timestamp SRT chuẩn `HH:MM:SS,mmm`.
 */
function formatMsToSrtTimestamp(rawMs) {
  const safeMs = Math.max(0, Math.round(Number(rawMs) || 0));
  const hours = Math.floor(safeMs / 3600000);
  const minutes = Math.floor((safeMs % 3600000) / 60000);
  const seconds = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Nối liền khoảng trống giữa các segment phụ đề bằng cách đặt `end` của câu trước
 * bằng `start` của câu sau trừ đi `gapMs` (mặc định 10ms, giữ guard không để `end < start`).
 */
function applyMergeGapsToSegments(segments, gapMs = DEFAULT_JSON_TO_SRT_OPTIONS.gapMs) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return [];
  }
  const safeGapMs = Number.isFinite(Number(gapMs)) && Number(gapMs) >= 0 ? Number(gapMs) : 10;

  return segments.map((segment, index) => {
    const startMs = parseSrtTimestampToMs(segment.start);
    const endMs = parseSrtTimestampToMs(segment.end);

    if (index < segments.length - 1) {
      const nextStartMs = parseSrtTimestampToMs(segments[index + 1].start);
      // Guard: giữ tối thiểu bằng startMs để không sinh khoảng thời gian âm khi các câu sát/chồng nhau.
      const mergedEndMs = Math.max(startMs, nextStartMs - safeGapMs);
      return {
        start: formatMsToSrtTimestamp(startMs),
        end: formatMsToSrtTimestamp(mergedEndMs),
        text: segment.text,
      };
    }

    return {
      start: formatMsToSrtTimestamp(startMs),
      end: formatMsToSrtTimestamp(Math.max(startMs, endMs)),
      text: segment.text,
    };
  });
}

/**
 * Chuyển chuỗi/object JSON phụ đề (như output `result`/`segments` từ Merge Subtitles)
 * sang nội dung `.srt` chuẩn, tùy chọn nối liền thời gian (trừ 10ms).
 */
function convertJsonTranscriptToSrt(rawInput, rawOptions = {}) {
  const mergeGaps = rawOptions.mergeGaps !== false;
  const segments = extractTranscriptSegments(rawInput);

  if (segments.length === 0) {
    throw new Error('Không có dòng phụ đề nào trong JSON đầu vào.');
  }

  const normalizedSegments = mergeGaps
    ? applyMergeGapsToSegments(segments, DEFAULT_JSON_TO_SRT_OPTIONS.gapMs)
    : segments.map((segment) => ({
        start: formatMsToSrtTimestamp(parseSrtTimestampToMs(segment.start)),
        end: formatMsToSrtTimestamp(parseSrtTimestampToMs(segment.end)),
        text: segment.text,
      }));

  return {
    srt: formatSegmentsAsSrt(normalizedSegments),
    segmentCount: normalizedSegments.length,
    mergeGaps,
  };
}

/**
 * Chuyển danh sách segment đã gộp thành chuỗi nội dung tệp `.srt` chuẩn.
 */
function formatSegmentsAsSrt(segments) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return '';
  }

  return (
    segments
      .map((item, idx) => {
        const start = String(item.start || '').replace('.', ',');
        const end = String(item.end || '').replace('.', ',');
        return `${idx + 1}\n${start} --> ${end}\n${String(item.text ?? '')}`;
      })
      .join('\n\n') + '\n'
  );
}

module.exports = {
  DEFAULT_SUBTITLE_MERGE_OPTIONS,
  DEFAULT_JSON_TO_SRT_OPTIONS,
  parseSrtTimestampToMs,
  formatMsToSrtTimestamp,
  extractTranscriptSegments,
  resolveMergeOptions,
  mergeSubtitleSegments,
  applyMergeGapsToSegments,
  convertJsonTranscriptToSrt,
  formatSegmentsAsSrt,
};
