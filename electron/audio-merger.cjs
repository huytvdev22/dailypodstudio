// electron/audio-merger.cjs
// Ghép nối các file âm thanh WAV bằng Native Node.js Buffer (Không phụ thuộc vào FFmpeg bên ngoài)
// Kế thừa theo đúng nguyên tắc Calm Tech & Zero External Dependencies của design.md

const fs = require('node:fs');
const path = require('node:path');
const { writeAtomicFile } = require('./atomic-file.cjs');

/**
 * Tìm vị trí chunk 'data' trong file WAV
 */
function findDataChunk(buffer) {
  let pos = 12; // Sau RIFF header (4) + file length (4) + WAVE (4)
  while (pos < buffer.length - 8) {
    const chunkId = buffer.toString('ascii', pos, pos + 4);
    const chunkSize = buffer.readUInt32LE(pos + 4);

    if (chunkId === 'data') {
      return {
        headerOffset: pos,
        dataOffset: pos + 8,
        dataSize: chunkSize,
      };
    }
    pos += 8 + chunkSize;
  }
  return null;
}

/**
 * Ghép nối danh sách các file WAV cùng format thành 1 file WAV hoàn chỉnh
 * @param {string[]} inputPaths - Danh sách đường dẫn file .wav đầu vào theo thứ tự
 * @param {string} outputPath - Đường dẫn file .wav xuất ra
 */
function mergeWavFiles(inputPaths, outputPath) {
  if (!Array.isArray(inputPaths) || inputPaths.length === 0) {
    throw new Error('Danh sách file WAV rỗng.');
  }

  const validPaths = inputPaths.filter((p) => fs.existsSync(p));
  if (validPaths.length === 0) {
    throw new Error('Không tìm thấy file WAV nào tồn tại trên đĩa.');
  }

  // 1. Đọc file đầu tiên làm template header
  const firstBuffer = fs.readFileSync(validPaths[0]);
  if (firstBuffer.toString('ascii', 0, 4) !== 'RIFF' || firstBuffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`File ${validPaths[0]} không phải là file định dạng WAV hợp lệ.`);
  }

  const firstDataChunk = findDataChunk(firstBuffer);
  if (!firstDataChunk) {
    throw new Error(`Không tìm thấy data chunk trong file ${validPaths[0]}`);
  }

  // Lấy toàn bộ header trước data chunk của file 1
  const headerTemplate = Buffer.from(firstBuffer.subarray(0, firstDataChunk.dataOffset));

  // Lấy byteRate để tính thời lượng (bytes per second = byte 28..31 trong format chunk)
  let byteRate = 44100 * 2 * 2; // Default fallback
  const fmtPos = firstBuffer.indexOf('fmt ');
  if (fmtPos !== -1 && fmtPos + 20 <= firstBuffer.length) {
    byteRate = firstBuffer.readUInt32LE(fmtPos + 16);
  }

  // 2. Thu thập data buffers từ tất cả các file
  const dataBuffers = [];
  let totalDataLength = 0;

  for (const filePath of validPaths) {
    const buf = fs.readFileSync(filePath);
    const dChunk = findDataChunk(buf);
    if (dChunk) {
      // Giới hạn trong phạm vi dữ liệu thực tế
      const actualSize = Math.min(dChunk.dataSize, buf.length - dChunk.dataOffset);
      const dataSub = buf.subarray(dChunk.dataOffset, dChunk.dataOffset + actualSize);
      dataBuffers.push(dataSub);
      totalDataLength += actualSize;
    }
  }

  // 3. Cập nhật kích thước trong Header mới
  // RIFF chunk size ở offset 4 (tổng dung lượng file - 8 bytes)
  const newRiffSize = headerTemplate.length + totalDataLength - 8;
  headerTemplate.writeUInt32LE(newRiffSize, 4);

  // Data chunk size ở (firstDataChunk.headerOffset + 4)
  headerTemplate.writeUInt32LE(totalDataLength, firstDataChunk.headerOffset + 4);

  // 4. Ghép nối header và các data chunk
  const finalBuffer = Buffer.concat([headerTemplate, ...dataBuffers]);

  // 5. Ghi file an toàn
  const outDir = path.dirname(outputPath);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  writeAtomicFile(outputPath, finalBuffer);

  const durationSec = byteRate > 0 ? (totalDataLength / byteRate).toFixed(2) : '0';

  return {
    outputPath,
    totalBytes: finalBuffer.length,
    totalDataBytes: totalDataLength,
    mergedFilesCount: validPaths.length,
    durationSec: parseFloat(durationSec),
  };
}

module.exports = {
  findDataChunk,
  mergeWavFiles,
};
