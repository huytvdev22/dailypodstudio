// electron/wav-parser.cjs
// Kế thừa 100% logic từ my-ytb-tool/public/tools/audio-base64-to-wav/logic.js
// Hỗ trợ trích xuất Base64, đọc WAV header, tính duration và format dung lượng

const fs = require('node:fs');
const { writeAtomicFile } = require('./atomic-file.cjs');

/**
 * Trích xuất chuỗi base64 từ chuỗi đầu vào (data URI hoặc base64 thuần)
 * Kế thừa từ extractBase64 trong audio-base64-to-wav/logic.js
 * @param {string} raw - Chuỗi data URI hoặc base64
 * @returns {{ data: string|null, mime: string|null }}
 */
function extractBase64(raw) {
  if (!raw || typeof raw !== 'string') return { data: null, mime: null };

  // Pattern: data:<mime>;base64,<data>
  const dataUriMatch = raw.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUriMatch) {
    return {
      mime: dataUriMatch[1],
      data: dataUriMatch[2].replace(/\s/g, ''),
    };
  }

  // Chuỗi base64 thuần: chỉ chứa ký tự base64 hợp lệ (không có < > " ngoài padding)
  const cleaned = raw.replace(/\s/g, '');
  if (cleaned.length > 20 && !cleaned.includes('<') && !cleaned.includes('>') && !cleaned.includes('"')) {
    return { mime: 'audio/wav', data: cleaned };
  }

  return { data: null, mime: null };
}

/**
 * Trích xuất base64 từ nội dung file HTML hoặc thẻ audio
 * Kế thừa từ extractBase64FromHtml trong audio-base64-to-wav/logic.js
 * @param {string} html - Nội dung chuỗi HTML
 * @returns {{ data: string|null, mime: string|null }}
 */
function extractBase64FromHtml(html) {
  if (!html || typeof html !== 'string') return { data: null, mime: null };

  // 1. Tìm src="data:audio/...;base64,..." (nháy đôi)
  const matchDouble = html.match(/src="(data:audio\/[^;]+;base64,[^"]+)"/);
  if (matchDouble) return extractBase64(matchDouble[1]);

  // 2. Tìm src='data:audio/...;base64,...' (nháy đơn)
  const matchSingle = html.match(/src='(data:audio\/[^;]+;base64,[^']+)'/);
  if (matchSingle) return extractBase64(matchSingle[1]);

  // 3. Tìm bất kỳ data URI audio nào
  const matchGeneric = html.match(/(data:audio\/[^;]+;base64,[A-Za-z0-9+/=]+)/);
  if (matchGeneric) return extractBase64(matchGeneric[1]);

  return { data: null, mime: null };
}

/**
 * Đọc WAV header và tính thời lượng âm thanh (chỉ cần 512 bytes đầu)
 * Kế thừa từ estimateWavDuration trong audio-base64-to-wav/logic.js
 * @param {Buffer|Uint8Array} bytes - Buffer dữ liệu file WAV
 * @returns {number|null} Thời lượng tính bằng giây hoặc null nếu không hợp lệ
 */
function estimateWavDuration(bytes) {
  if (!bytes || bytes.length < 44) return null;
  try {
    const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (riff !== 'RIFF' || wave !== 'WAVE') return null;

    // ByteRate ở offset 28 (little-endian)
    const byteRate = bytes[28] | (bytes[29] << 8) | (bytes[30] << 16) | (bytes[31] << 24);
    if (!byteRate || byteRate <= 0) return null;

    // Tìm "data" subchunk trong tối đa 512 bytes đầu
    const limit = Math.min(bytes.length - 8, 512);
    for (let i = 12; i < limit; i++) {
      if (bytes[i] === 0x64 && bytes[i + 1] === 0x61 && bytes[i + 2] === 0x74 && bytes[i + 3] === 0x61) {
        const dataSize = bytes[i + 4] | (bytes[i + 5] << 8) | (bytes[i + 6] << 16) | (bytes[i + 7] << 24);
        return dataSize > 0 ? parseFloat((dataSize / byteRate).toFixed(2)) : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Format dung lượng bytes thành chuỗi thân thiện (B, KB, MB, GB)
 * Kế thừa từ formatBytes trong audio-base64-to-wav/logic.js
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * Format số giây thành chuỗi thời lượng (vd: "15.4s" hoặc "1m 24s")
 * Kế thừa từ formatDuration trong audio-base64-to-wav/logic.js
 * @param {number} sec - Số giây
 * @returns {string}
 */
function formatDuration(sec) {
  if (sec === undefined || sec === null || isNaN(sec)) return 'N/A';
  if (sec < 60) return sec.toFixed(1) + 's';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m ${s}s`;
}

/**
 * Lưu chuỗi Base64 hoặc data URI thành file WAV an toàn và trích xuất metadata
 * @param {string} rawInput - Chuỗi base64 hoặc data URI hoặc HTML
 * @param {string} outputFilePath - Đường dẫn file đầu ra (.wav)
 * @returns {{ sizeBytes: number, sizeFormatted: string, duration: number|null, durationFormatted: string, outputFilePath: string }}
 */
function saveBase64ToWavFile(rawInput, outputFilePath) {
  let result = extractBase64(rawInput);
  if (!result.data) {
    result = extractBase64FromHtml(rawInput);
  }

  if (!result.data) {
    throw new Error('Không tìm thấy dữ liệu Base64 âm thanh hợp lệ.');
  }

  const audioBuffer = Buffer.from(result.data, 'base64');
  if (audioBuffer.length < 44) {
    throw new Error('Dữ liệu âm thanh không hợp lệ hoặc quá ngắn.');
  }

  // Đọc metadata WAV
  const duration = estimateWavDuration(audioBuffer);
  const sizeBytes = audioBuffer.length;

  // Ghi file bất biến (Atomic write)
  writeAtomicFile(outputFilePath, audioBuffer);

  return {
    outputFilePath,
    sizeBytes,
    sizeFormatted: formatBytes(sizeBytes),
    duration,
    durationFormatted: formatDuration(duration),
  };
}

/**
 * Phân tích chuỗi Base64 hoặc nội dung file HTML và trả về metadata (size, duration, dataUrl)
 * Kế thừa logic parse từ audio-base64-to-wav/logic.js
 * @param {string} rawInput
 * @returns {{ success: boolean, source: string, mimeType: string, base64Data: string, dataUrl: string, sizeBytes: number, sizeFormatted: string, duration: number|null, durationFormatted: string }}
 */
function parseBase64Audio(rawInput) {
  let result = extractBase64(rawInput);
  let source = 'Chuỗi Base64 / Data URI';
  if (!result.data) {
    result = extractBase64FromHtml(rawInput);
    if (result.data) source = 'File HTML / Thẻ Audio';
  }

  if (!result.data) {
    throw new Error('Không tìm thấy dữ liệu Base64 âm thanh hoặc thẻ audio hợp lệ.');
  }

  const audioBuffer = Buffer.from(result.data, 'base64');
  if (audioBuffer.length < 44) {
    throw new Error('Dữ liệu âm thanh không hợp lệ hoặc quá ngắn (< 44 bytes).');
  }

  const duration = estimateWavDuration(audioBuffer);
  const sizeBytes = audioBuffer.length;
  const mimeType = result.mime || 'audio/wav';

  return {
    success: true,
    source,
    mimeType,
    base64Data: result.data,
    dataUrl: `data:${mimeType};base64,${result.data}`,
    sizeBytes,
    sizeFormatted: formatBytes(sizeBytes),
    duration,
    durationFormatted: formatDuration(duration),
  };
}

module.exports = {
  extractBase64,
  extractBase64FromHtml,
  estimateWavDuration,
  formatBytes,
  formatDuration,
  saveBase64ToWavFile,
  parseBase64Audio,
};

