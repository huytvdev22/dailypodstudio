// electron/text-chunker.cjs
// Logic phân tách kịch bản chuyên sâu cho Daily Podcast Studio
// Kế thừa và nâng cấp toàn diện từ my-ytb-tool/split-text/logic.js

const SPEAKER_REGEX = /^(?:\[[^\]]+\]\s*)?([^\s:：()（）]+)(?:\s*[\(（][^\)）]+[\)）])?\s*[:：]\s*(.*)$/;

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
 * Tách một văn bản thành các câu hoàn chỉnh
 * Hỗ trợ dấu câu tiếng Trung (。？！……), tiếng Nhật (。！？) và phương Tây (.?!)
 * @param {string} text 
 * @returns {string[]}
 */
function splitIntoSentences(text) {
  if (!text) return [];
  // Regex tách câu bảo toàn dấu câu ở cuối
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
    // Không có dấu phẩy, chia theo độ dài cứng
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
 * @param {string} scriptText - Toàn bộ kịch bản đầu vào
 * @param {object} options - Cấu hình chia nhỏ
 * @param {number} [options.charLimit=450] - Giới hạn ký tự tối đa cho mỗi chunk
 * @param {boolean} [options.splitBySpeaker=true] - Ưu tiên ngắt khi đổi người nói
 * @param {boolean} [options.preserveQuotes=true] - Tránh ngắt giữa chừng câu trong ngoặc kép
 * @returns {Array<{ sequence: number, speaker: string, text: string, charCount: number, isOverLimit: boolean, hasIncompleteQuote: boolean }>}
 */
function splitScriptIntoChunks(scriptText, options = {}) {
  const limit = options.charLimit || 450;
  const splitBySpeaker = options.splitBySpeaker !== false;
  const preserveQuotes = options.preserveQuotes !== false;

  if (!scriptText || !scriptText.trim()) return [];

  const lines = scriptText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  
  // Bước 1: Gom các dòng theo từng Turn thoại của Speaker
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

  // Bước 2: Phân chia các turns thành các chunk theo giới hạn ký tự và bảo toàn câu
  const chunks = [];
  let chunkIndex = 1;

  for (const turn of dialogTurns) {
    // Nếu một turn nhỏ hơn giới hạn, ta có thể để nguyên hoặc gom
    // Nếu splitBySpeaker = true, mỗi speaker turn độc lập sẽ được chia riêng
    const sentences = splitIntoSentences(turn.rawText);
    let currentChunk = '';
    let openQuotesCount = 0;
    let closedQuotesCount = 0;

    for (let s of sentences) {
      // Nếu 1 câu dài hơn cả limit, chia nhỏ câu đó
      const subParts = s.length > limit ? subSplitLongSentence(s, limit) : [s];

      for (const part of subParts) {
        const potentialLength = currentChunk.length + part.length + (currentChunk ? 1 : 0);
        
        // Kiểm tra dấu ngoặc kép
        const openQ = (part.match(/[“「]/g) || []).length;
        const closedQ = (part.match(/[”」]/g) || []).length;
        openQuotesCount += openQ;
        closedQuotesCount += closedQ;

        const isInsideQuote = preserveQuotes && openQuotesCount > closedQuotesCount;
        const wouldOverflowHard = potentialLength > limit * 1.25; // Ngưỡng cưỡng chế ngắt dù chưa đóng ngoặc

        if (potentialLength <= limit || (isInsideQuote && !wouldOverflowHard)) {
          currentChunk += (currentChunk ? ' ' : '') + part;
        } else {
          if (currentChunk.trim()) {
            chunks.push({
              sequence: chunkIndex++,
              speaker: turn.speaker,
              text: currentChunk.trim(),
              charCount: currentChunk.trim().length,
              isOverLimit: currentChunk.trim().length > limit,
              hasIncompleteQuote: openQuotesCount > closedQuotesCount
            });
          }
          currentChunk = part;
          // Reset đếm ngoặc cho chunk mới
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
        isOverLimit: currentChunk.trim().length > limit,
        hasIncompleteQuote: openQuotesCount > closedQuotesCount
      });
    }
  }

  return chunks;
}

module.exports = {
  parseSpeakerLine,
  splitIntoSentences,
  subSplitLongSentence,
  splitScriptIntoChunks
};
