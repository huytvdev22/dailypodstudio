// tests/unit/wav-parser.test.cjs
const assert = require('node:assert');
const {
  extractBase64,
  extractBase64FromHtml,
  estimateWavDuration,
  formatBytes,
  formatDuration,
} = require('../../electron/wav-parser.cjs');

console.log('🧪 Bắt đầu Unit Test cho WAV Parser & Base64 Downloader...');

// 1. Kiểm tra extractBase64 với data URI
console.log('--- 1. Kiểm tra extractBase64 ---');
const dataUri = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const res1 = extractBase64(dataUri);
assert.strictEqual(res1.mime, 'audio/wav');
assert.strictEqual(res1.data, 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=');
console.log('✅ extractBase64: Phân tích data URI chính xác');

// 2. Kiểm tra extractBase64FromHtml
console.log('--- 2. Kiểm tra extractBase64FromHtml ---');
const html = `<div class="audio-container"><audio controls src="${dataUri}"></audio></div>`;
const res2 = extractBase64FromHtml(html);
assert.strictEqual(res2.mime, 'audio/wav');
assert.strictEqual(res2.data, 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=');
console.log('✅ extractBase64FromHtml: Trích xuất Base64 từ HTML src thành công');

// 3. Kiểm tra formatBytes & formatDuration
console.log('--- 3. Kiểm tra formatBytes & formatDuration ---');
assert.strictEqual(formatBytes(1024), '1 KB');
assert.strictEqual(formatBytes(1024 * 1024 * 2.5), '2.5 MB');
assert.strictEqual(formatDuration(15.4), '15.4s');
assert.strictEqual(formatDuration(125), '2m 5s');
console.log('✅ formatBytes & formatDuration: Định dạng chính xác');

// 4. Kiểm tra estimateWavDuration
console.log('--- 4. Kiểm tra estimateWavDuration với mock WAV buffer ---');
// Tạo mock WAV buffer: ByteRate = 32000 (offset 28), DataSize = 64000 (offset 40) => Duration = 2.0s
const mockWav = Buffer.alloc(48);
mockWav.write('RIFF', 0);
mockWav.writeUInt32LE(40, 4);
mockWav.write('WAVE', 8);
mockWav.write('fmt ', 12);
mockWav.writeUInt32LE(16, 16);
mockWav.writeUInt16LE(1, 20); // PCM
mockWav.writeUInt16LE(1, 22); // mono
mockWav.writeUInt32LE(16000, 24); // sample rate
mockWav.writeUInt32LE(32000, 28); // byte rate = 32000
mockWav.writeUInt16LE(2, 32);
mockWav.writeUInt16LE(16, 34);
mockWav.write('data', 36);
mockWav.writeUInt32LE(64000, 40); // data size = 64000

const duration = estimateWavDuration(mockWav);
assert.strictEqual(duration, 2);
console.log('✅ estimateWavDuration: Tính thời lượng WAV chuẩn xác (2.0s)');

// 5. Kiểm tra parseBase64Audio
console.log('--- 5. Kiểm tra parseBase64Audio ---');
const { parseBase64Audio } = require('../../electron/wav-parser.cjs');
const mockBase64 = mockWav.toString('base64');
const parsed = parseBase64Audio(`data:audio/wav;base64,${mockBase64}`);
assert.strictEqual(parsed.success, true);
assert.strictEqual(parsed.duration, 2);
assert.strictEqual(parsed.durationFormatted, '2.0s');
assert.strictEqual(parsed.sizeBytes, 48);
console.log('✅ parseBase64Audio: Phân tích Base64 ra metadata chuẩn xác');

console.log('🎉 TOÀN BỘ TEST WAV PARSER ĐÃ VƯỢT QUA 100%!');

