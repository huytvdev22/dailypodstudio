// electron/capcut-parser.cjs
// Trích xuất phụ đề tự động từ file draft_info.json của CapCut
// Kế thừa thuật toán đã kiểm chứng từ my-ytb-tool/public/tools/capcut-parser/logic.js

/**
 * Chuyển đổi milliseconds sang định dạng thời gian SRT chuẩn: 00:00:01,234
 */
function msToSrtTime(ms) {
  if (isNaN(ms) || ms < 0) ms = 0;
  const totalSeconds = Math.floor(ms / 1000);
  const milliseconds = Math.floor(ms % 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);

  const pad = (n, z = 2) => String(n).padStart(z, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(milliseconds, 3)}`;
}

/**
 * Tạo nội dung file SRT từ danh sách câu/từ
 * @param {Array<{ index: number, start_ms: number, end_ms: number, text: string }>} items
 */
function generateSrtContent(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .map((item, idx) => {
      const srtIndex = idx + 1;
      const timecode = `${msToSrtTime(item.start_ms)} --> ${msToSrtTime(item.end_ms)}`;
      return `${srtIndex}\n${timecode}\n${item.text}\n`;
    })
    .join('\n');
}

/**
 * Hàm trích xuất text an toàn từ item trong CapCut
 */
function extractCapcutText(textItem) {
  if (!textItem) return '';
  // Ưu tiên 1: recognize_text
  if (textItem.recognize_text && textItem.recognize_text.trim()) {
    return textItem.recognize_text.trim();
  }
  // Fallback 1: parse content JSON field
  if (textItem.content) {
    try {
      const ct = JSON.parse(textItem.content);
      if (ct.text && ct.text.trim()) return ct.text.trim();
    } catch (_) {}
  }
  // Fallback 2: parse base_content JSON field
  if (textItem.base_content) {
    try {
      const bc = JSON.parse(textItem.base_content);
      if (bc.text && bc.text.trim()) return bc.text.trim();
    } catch (_) {}
  }
  return '';
}

/**
 * Phân tích đối tượng JSON draft_info.json từ CapCut
 * @param {object} data - Dữ liệu JSON gốc từ draft_info.json
 */
function parseCapcutDraft(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Dữ liệu không phải là đối tượng JSON hợp lệ.');
  }

  const texts = data?.materials?.texts;
  if (!texts || !Array.isArray(texts) || texts.length === 0) {
    throw new Error('Không tìm thấy dữ liệu phụ đề (materials.texts) trong file draft_info.json.');
  }

  // 1. Tìm track phụ đề dạng text
  const textTrack = (data.tracks || []).find((t) => t.type === 'text');
  const segments = textTrack?.segments || [];

  // 2. Tạo bản đồ: material_id → target_timerange (microseconds sang milliseconds)
  const segmentMap = {};
  for (const seg of segments) {
    if (seg.material_id && seg.target_timerange) {
      segmentMap[seg.material_id] = {
        start_ms: Math.round(seg.target_timerange.start / 1000),
        end_ms: Math.round((seg.target_timerange.start + seg.target_timerange.duration) / 1000),
      };
    }
  }

  const phraseData = [];
  const wordData = [];
  let wordIndex = 1;
  let hasWordTiming = false;

  const subtitleTexts = texts.filter((t) => !t.type || t.type === 'subtitle' || t.type === 'text');

  subtitleTexts.forEach((textItem) => {
    const seg = segmentMap[textItem.id];
    if (!seg) return;

    const phraseText = extractCapcutText(textItem);
    if (!phraseText) return;

    // Phrase level
    phraseData.push({
      index: phraseData.length + 1,
      start_ms: seg.start_ms,
      end_ms: seg.end_ms,
      text: phraseText,
    });

    // Word level (nếu CapCut có tính năng nhận diện từng chữ)
    const words = textItem.words;
    if (words && words.text && Array.isArray(words.text) && words.text.length > 0) {
      hasWordTiming = true;
      const chars = words.text;
      const starts = words.start_time || [];
      const ends = words.end_time || [];

      for (let i = 0; i < chars.length; i++) {
        const charText = chars[i];
        if (!charText || !charText.trim()) continue;

        const absStart = seg.start_ms + (starts[i] || 0);
        const absEnd = seg.start_ms + (ends[i] || (starts[i] || 0) + 100);

        wordData.push({
          index: wordIndex++,
          start_ms: absStart,
          end_ms: absEnd,
          text: charText,
        });
      }
    }
  });

  // Sắp xếp lại theo thứ tự thời gian tăng dần
  phraseData.sort((a, b) => a.start_ms - b.start_ms);
  wordData.sort((a, b) => a.start_ms - b.start_ms);

  // Đánh lại số thứ tự index
  phraseData.forEach((p, idx) => (p.index = idx + 1));
  wordData.forEach((w, idx) => (w.index = idx + 1));

  const totalDurationSec = data.duration
    ? Math.round(data.duration / 1000000)
    : Math.round((phraseData[phraseData.length - 1]?.end_ms || 0) / 1000);

  return {
    phrases: phraseData,
    words: wordData,
    summary: {
      totalPhrases: phraseData.length,
      totalWords: wordData.length,
      totalDurationSec,
      hasWordTiming,
    },
    phraseSrt: generateSrtContent(phraseData),
    wordSrt: generateSrtContent(wordData),
  };
}

module.exports = {
  msToSrtTime,
  generateSrtContent,
  parseCapcutDraft,
};
