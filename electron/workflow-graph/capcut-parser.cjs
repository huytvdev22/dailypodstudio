'use strict';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

/**
 * Chuyển đổi mili-giây thành chuỗi timestamp SRT chuẩn `HH:MM:SS,mmm`.
 */
function msToSrtTime(ms) {
  const totalMs = Math.max(0, Math.round(Number(ms) || 0));
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms3 = totalMs % 1000;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms3)}`;
}

/**
 * Trích xuất nội dung chữ từ một mục trong `materials.texts` theo đúng thứ tự ưu tiên của CapCut Parser gốc.
 */
function extractCapCutText(textItem) {
  if (!textItem || typeof textItem !== 'object') {
    return '';
  }

  if (
    typeof textItem.recognize_text === 'string' &&
    textItem.recognize_text.trim()
  ) {
    return textItem.recognize_text.trim();
  }

  if (typeof textItem.content === 'string' && textItem.content) {
    try {
      const ct = JSON.parse(textItem.content);
      if (ct && typeof ct.text === 'string' && ct.text.trim()) {
        return ct.text.trim();
      }
    } catch {
      // Bỏ qua nếu content không phải JSON hợp lệ
    }
  }

  if (typeof textItem.base_content === 'string' && textItem.base_content) {
    try {
      const bc = JSON.parse(textItem.base_content);
      if (bc && typeof bc.text === 'string' && bc.text.trim()) {
        return bc.text.trim();
      }
    } catch {
      // Bỏ qua nếu base_content không phải JSON hợp lệ
    }
  }

  return '';
}

function buildSrt(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return '';
  }
  return entries
    .map(
      (item) =>
        `${item.index}\n${msToSrtTime(item.start_ms)} --> ${msToSrtTime(item.end_ms)}\n${item.text}`,
    )
    .join('\n\n');
}

/**
 * Parse object JSON của draft CapCut (`draft_info.json` / `draft_content.json`) thành SRT cụm câu và từng chữ.
 * Giữ nguyên 100% logic của tool tham khảo gốc (track text đầu tiên, giữ nguyên thứ tự materials.texts).
 */
function parseCapCutDraft(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Dữ liệu dự án CapCut không phải JSON object hợp lệ.');
  }

  const texts = data?.materials?.texts;
  if (!Array.isArray(texts) || texts.length === 0) {
    throw new Error(
      'Không tìm thấy dữ liệu phụ đề trong file này. Hãy kiểm tra file có phải draft_info.json / draft_content.json từ CapCut không.',
    );
  }

  const tracks = Array.isArray(data.tracks) ? data.tracks : [];
  const textTrack = tracks.find((t) => t && t.type === 'text');
  const segments = Array.isArray(textTrack?.segments) ? textTrack.segments : [];

  const segmentMap = {};
  for (const seg of segments) {
    if (seg?.material_id && seg?.target_timerange) {
      const start = Number(seg.target_timerange.start) || 0;
      const duration = Number(seg.target_timerange.duration) || 0;
      segmentMap[seg.material_id] = {
        start_ms: Math.round(start / 1000),
        end_ms: Math.round((start + duration) / 1000),
      };
    }
  }

  const subtitleTexts = texts.filter(
    (t) => t && (!t.type || t.type === 'subtitle' || t.type === 'text'),
  );

  const phraseData = [];
  const wordData = [];
  let wordIndex = 1;
  let hasWordTiming = false;

  for (const textItem of subtitleTexts) {
    const seg = segmentMap[textItem.id];
    if (!seg) continue;

    const phraseText = extractCapCutText(textItem);
    if (!phraseText) continue;

    phraseData.push({
      index: phraseData.length + 1,
      start_ms: seg.start_ms,
      end_ms: seg.end_ms,
      text: phraseText,
    });

    const words = textItem.words;
    if (words && Array.isArray(words.text) && words.text.length > 0) {
      hasWordTiming = true;
      const chars = words.text;
      const starts = Array.isArray(words.start_time) ? words.start_time : [];
      const ends = Array.isArray(words.end_time) ? words.end_time : [];

      for (let i = 0; i < chars.length; i += 1) {
        const charText = chars[i];
        if (!charText || !String(charText).trim()) continue;

        const startOffset = Number(starts[i]) || 0;
        const endOffset = Number(ends[i]) || startOffset + 100;
        wordData.push({
          index: wordIndex++,
          start_ms: seg.start_ms + startOffset,
          end_ms: seg.start_ms + endOffset,
          text: String(charText),
        });
      }
    }
  }

  if (phraseData.length === 0) {
    throw new Error(
      'Không trích xuất được phụ đề. File có thể không có subtitle track hoặc text track không được gắn với materials.',
    );
  }

  const durationSeconds = data.duration
    ? Math.round(Number(data.duration) / 1000000)
    : Math.round((phraseData[phraseData.length - 1]?.end_ms || 0) / 1000);

  return {
    phraseSrt: buildSrt(phraseData),
    wordSrt: buildSrt(wordData),
    phraseCount: phraseData.length,
    wordCount: wordData.length,
    durationSeconds,
    hasWordTiming,
  };
}

module.exports = {
  msToSrtTime,
  extractCapCutText,
  buildSrt,
  parseCapCutDraft,
};
