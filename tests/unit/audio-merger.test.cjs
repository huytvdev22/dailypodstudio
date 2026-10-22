// tests/unit/audio-merger.test.cjs
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { mergeWavFiles, findDataChunk } = require('../../electron/audio-merger.cjs');

console.log('🧪 Bắt đầu Unit Test cho Audio WAV Merger...');

// Tạo WAV header 44 bytes giả lập (16-bit, 44.1kHz, Mono, 100 bytes PCM)
function createDummyWav(pcmLength) {
  const buf = Buffer.alloc(44 + pcmLength);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + pcmLength, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // Subchunk1Size
  buf.writeUInt16LE(1, 20);  // AudioFormat (PCM)
  buf.writeUInt16LE(1, 22);  // NumChannels (1)
  buf.writeUInt32LE(44100, 24); // SampleRate
  buf.writeUInt32LE(44100 * 2, 28); // ByteRate
  buf.writeUInt16LE(2, 32);  // BlockAlign
  buf.writeUInt16LE(16, 34); // BitsPerSample
  buf.write('data', 36);
  buf.writeUInt32LE(pcmLength, 40);

  // Điền dữ liệu giả lập
  for (let i = 0; i < pcmLength; i++) {
    buf[44 + i] = (i % 256);
  }
  return buf;
}

const tmpDir = path.join(os.tmpdir(), 'podcast_test_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const file1 = path.join(tmpDir, 'chunk1.wav');
const file2 = path.join(tmpDir, 'chunk2.wav');
const outFile = path.join(tmpDir, 'merged.wav');

fs.writeFileSync(file1, createDummyWav(100)); // 100 bytes PCM
fs.writeFileSync(file2, createDummyWav(150)); // 150 bytes PCM

console.log('--- 1. Kiểm tra findDataChunk ---');
const buf1 = fs.readFileSync(file1);
const dChunk = findDataChunk(buf1);
assert.ok(dChunk, 'Phải tìm thấy data chunk');
assert.strictEqual(dChunk.dataSize, 100);
assert.strictEqual(dChunk.dataOffset, 44);
console.log('✅ findDataChunk: Nhận diện chuẩn xác header và offset dữ liệu âm thanh');

console.log('--- 2. Kiểm tra mergeWavFiles ---');
const result = mergeWavFiles([file1, file2], outFile);
assert.strictEqual(result.mergedFilesCount, 2);
assert.strictEqual(result.totalDataBytes, 250, 'Tổng data PCM phải là 100 + 150 = 250 bytes');
assert.strictEqual(result.totalBytes, 44 + 250, 'Tổng file size phải là 44 + 250 = 294 bytes');

// Kiểm tra header file output
const outBuf = fs.readFileSync(outFile);
const outDChunk = findDataChunk(outBuf);
assert.strictEqual(outDChunk.dataSize, 250, 'Header dataSize file output phải cập nhật thành 250');
assert.strictEqual(outBuf.readUInt32LE(4), 36 + 250, 'RIFF size phải cập nhật thành 286');

// Dọn dẹp tmp
fs.rmSync(tmpDir, { recursive: true, force: true });

console.log('✅ mergeWavFiles: Ghép nối buffer PCM và cập nhật RIFF header thành công');
console.log('🎉 TOÀN BỘ UNIT TEST AUDIO MERGER ĐÃ VƯỢT QUA!');
