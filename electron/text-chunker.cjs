// electron/text-chunker.cjs
// Logic phân tách kịch bản chuyên sâu cho Daily Podcast Studio
// Kế thừa và nâng cấp từ my-ytb-tool/process-chinese-text/logic.js và split-text

const SPEAKER_REGEX = /^(?:\[[^\]]+\]\s*)?([^\s:：()（）]+)(?:\s*[\(（][^\)）]+[\)）])?\s*[:：]\s*(.*)$/;

/**
 * Các quy tắc Regex mặc định theo chuẩn #processChineseText
 */
const DEFAULT_REGEX_RULES = [
  { pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*', replacement: '', enabled: true },
  { pattern: '\\n\\n', replacement: '\\n', enabled: true },
  { pattern: '：', replacement: ':', enabled: true }
];

/**
 * Phân tích một dòng xem có phải bắt đầu lượt thoại của Speaker không
 * @param {string} line 
 * @returns {{ isSpeaker: boolean, speakerName: string, content: string }}
 */
function parseSpeakerLine(line) {
  const trimmed = line.trim();
  const match = trimmed.match(SPEAKER_REGEX);
  if (match) {
    return {
      isSpeaker: true,
      speakerName: match[1].trim(),
      content: match[2].trim()
    };
  }
  return {
    isSpeaker: false,
    speakerName: '',
    content: trimmed
  };
}

/**
 * Áp dụng danh sách quy tắc Regex lên văn bản thô (kế thừa từ #processChineseText)
 * @param {string} rawText 
 * @param {Array<{ pattern: string, replacement: string, enabled?: boolean }>} regexRules 
 * @returns {string}
 */
function applyRegexRules(rawText, regexRules = DEFAULT_REGEX_RULES) {
  if (!rawText) return '';
  let processedText = rawText;

  for (const rule of regexRules) {
    if (rule.enabled === false) continue;
    if (!rule.pattern) continue;

    try {
      const replacement = (rule.replacement || '')
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t');
      processedText = processedText.replace(new RegExp(rule.pattern, 'gm'), replacement);
    } catch (err) {
      console.warn(`[TextChunker] Lỗi Regex: "${rule.pattern}" không hợp lệ:`, err.message);
    }
  }

  return processedText;
}

/**
 * Thuật toán chia nhỏ kịch bản theo Số đoạn (chunkCount) và Gối dòng (overlapLines)
 * Kế thừa chuẩn xác 100% từ #processChineseText trong my-ytb-tool
 * 
 * @param {string} rawText - Toàn bộ kịch bản thô đầu vào
 * @param {object} options
 * @param {Array<{ pattern: string, replacement: string, enabled?: boolean }>} [options.regexRules]
 * @param {number} [options.chunkCount=5] - Số đoạn cần chia (mặc định: 5)
 * @param {number} [options.overlapLines=2] - Số dòng gối đầu giữa các đoạn (mặc định: 2)
 * @returns {Array<{ sequence: number, speaker: string, text: string, charCount: number, lineCount: number, isOverLimit: boolean, hasIncompleteQuote: boolean }>}
 */
function processChineseTextChunks(rawText, options = {}) {
  const regexRules = options.regexRules || DEFAULT_REGEX_RULES;
  const numChunks = Math.max(1, parseInt(options.chunkCount, 10) || 5);
  const overlap = options.overlapLines !== undefined 
    ? Math.max(0, isNaN(parseInt(options.overlapLines, 10)) ? 0 : parseInt(options.overlapLines, 10)) 
    : 0;

  // 1. Áp dụng các quy tắc Regex (Lọc speaker, xóa rác, gộp \n\n, chuẩn hóa dấu :)
  const processedText = applyRegexRules(rawText, regexRules);

  // 2. Tách thành danh sách dòng và loại bỏ dòng rỗng dư thừa
  const filteredLines = processedText
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0);

  const totalLines = filteredLines.length;
  if (totalLines === 0) return [];

  // 3. Tính toán kích thước mỗi đoạn và chia với gối dòng
  const resultChunks = [];
  const baseChunkSize = Math.ceil(totalLines / numChunks);
  let currentLineIndex = 0;

  for (let i = 0; i < numChunks; i++) {
    if (currentLineIndex >= totalLines) break;

    const chunkLines = [];

    // Gối dòng từ đoạn trước (nếu i > 0 và overlap > 0)
    if (i > 0 && overlap > 0 && currentLineIndex > 0) {
      const overlapStart = Math.max(0, currentLineIndex - overlap);
      chunkLines.push(...filteredLines.slice(overlapStart, currentLineIndex));
    }

    // Lấy phần dòng chính của đoạn hiện tại
    let segmentEnd = currentLineIndex + baseChunkSize;
    if (i === numChunks - 1) {
      segmentEnd = totalLines; // Đoạn cuối gom hết các dòng còn lại
    }

    chunkLines.push(...filteredLines.slice(currentLineIndex, segmentEnd));
    const chunkText = chunkLines.join('\n');

    // 4. Nhận diện các Speaker xuất hiện trong phân đoạn
    const speakers = new Set();
    chunkLines.forEach(line => {
      const match = line.match(/^([^:：\n]+)[:：]/);
      if (match) {
        speakers.add(match[1].trim());
      }
    });

    const speakerList = Array.from(speakers);
    const speakerDisplay = speakerList.length > 0 ? speakerList.join(', ') : 'Chung';

    resultChunks.push({
      sequence: i + 1,
      speaker: speakerDisplay,
      text: chunkText,
      charCount: chunkText.length,
      lineCount: chunkLines.length,
      isOverLimit: chunkText.length > 1500,
      hasIncompleteQuote: false,
    });

    currentLineIndex = segmentEnd;
  }

  return resultChunks;
}

/**
 * Tách một văn bản thành các câu hoàn chỉnh
 * Hỗ trợ dấu câu tiếng Trung (。？！……), tiếng Nhật (。！？) và phương Tây (.?!)
 * @param {string} text 
 * @returns {string[]}
 */
function splitIntoSentences(text) {
  if (!text) return [];
  const rawSentences = text.split(/(?<=[。？！\?!]|\.\.\.|……)/g);
  return rawSentences.map(s => s.trim()).filter(Boolean);
}

/**
 * Chia nhỏ một câu siêu dài vượt giới hạn thành các đoạn phụ
 * Sử dụng dấu phẩy (，,、), chấm phẩy (；;)
 * @param {string} sentence 
 * @param {number} limit 
 * @returns {string[]}
 */
function subSplitLongSentence(sentence, limit) {
  if (sentence.length <= limit) return [sentence];

  const subParts = sentence.split(/(?<=[，,、；;])/g).map(s => s.trim()).filter(Boolean);
  if (subParts.length <= 1) {
    const chunks = [];
    let cur = '';
    for (const char of sentence) {
      if (cur.length + char.length > limit) {
        chunks.push(cur);
        cur = char;
      } else {
        cur += char;
      }
    }
    if (cur) chunks.push(cur);
    return chunks;
  }

  const result = [];
  let currentChunk = '';
  for (const part of subParts) {
    if (currentChunk.length + part.length <= limit) {
      currentChunk += part;
    } else {
      if (currentChunk) result.push(currentChunk);
      currentChunk = part;
    }
  }
  if (currentChunk) result.push(currentChunk);
  return result;
}

/**
 * Bộ máy chia nhỏ kịch bản chính (Text Chunker Engine)
 * Tự động điều hướng giữa thuật toán #processChineseText và thuật toán charLimit
 */
function splitScriptIntoChunks(scriptText, options = {}) {
  // Nếu có tùy chọn chunkCount hoặc regexRules, hoặc không chỉ định charLimit rõ ràng -> Dùng logic #processChineseText
  if (options.chunkCount !== undefined || options.regexRules !== undefined || !options.charLimit) {
    return processChineseTextChunks(scriptText, options);
  }

  // Chế độ chia theo charLimit (tương thích ngược)
  const limit = options.charLimit || 450;
  const preserveQuotes = options.preserveQuotes !== false;

  if (!scriptText || !scriptText.trim()) return [];

  const lines = scriptText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  
  const dialogTurns = [];
  let currentSpeaker = '';
  let currentTurnText = '';

  for (const line of lines) {
    const parsed = parseSpeakerLine(line);
    if (parsed.isSpeaker) {
      if (currentTurnText) {
        dialogTurns.push({
          speaker: currentSpeaker || 'Speaker',
          rawText: currentTurnText.trim()
        });
      }
      currentSpeaker = parsed.speakerName;
      currentTurnText = parsed.content ? `${parsed.speakerName}: ${parsed.content}` : `${parsed.speakerName}:`;
    } else {
      if (currentTurnText) {
        currentTurnText += ' ' + line;
      } else {
        currentTurnText = line;
      }
    }
  }
  if (currentTurnText) {
    dialogTurns.push({
      speaker: currentSpeaker || 'Speaker',
      rawText: currentTurnText.trim()
    });
  }

  const chunks = [];
  let chunkIndex = 1;

  for (const turn of dialogTurns) {
    const sentences = splitIntoSentences(turn.rawText);
    let currentChunk = '';
    let openQuotesCount = 0;
    let closedQuotesCount = 0;

    for (let s of sentences) {
      const subParts = s.length > limit ? subSplitLongSentence(s, limit) : [s];

      for (const part of subParts) {
        const potentialLength = currentChunk.length + part.length + (currentChunk ? 1 : 0);
        
        const openQ = (part.match(/[“「]/g) || []).length;
        const closedQ = (part.match(/[”」]/g) || []).length;
        openQuotesCount += openQ;
        closedQuotesCount += closedQ;

        const isInsideQuote = preserveQuotes && openQuotesCount > closedQuotesCount;
        const wouldOverflowHard = potentialLength > limit * 1.25;

        if (potentialLength <= limit || (isInsideQuote && !wouldOverflowHard)) {
          currentChunk += (currentChunk ? ' ' : '') + part;
        } else {
          if (currentChunk.trim()) {
            chunks.push({
              sequence: chunkIndex++,
              speaker: turn.speaker,
              text: currentChunk.trim(),
              charCount: currentChunk.trim().length,
              lineCount: currentChunk.trim().split('\n').length,
              isOverLimit: currentChunk.trim().length > limit,
              hasIncompleteQuote: openQuotesCount > closedQuotesCount
            });
          }
          currentChunk = part;
          openQuotesCount = (part.match(/[“「]/g) || []).length;
          closedQuotesCount = (part.match(/[”」]/g) || []).length;
        }
      }
    }

    if (currentChunk.trim()) {
      chunks.push({
        sequence: chunkIndex++,
        speaker: turn.speaker,
        text: currentChunk.trim(),
        charCount: currentChunk.trim().length,
        lineCount: currentChunk.trim().split('\n').length,
        isOverLimit: currentChunk.trim().length > limit,
        hasIncompleteQuote: openQuotesCount > closedQuotesCount
      });
    }
  }

  return chunks;
}

module.exports = {
  DEFAULT_REGEX_RULES,
  parseSpeakerLine,
  applyRegexRules,
  processChineseTextChunks,
  splitIntoSentences,
  subSplitLongSentence,
  splitScriptIntoChunks
};
