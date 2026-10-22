// tests/unit/text-chunker.test.cjs
// Kiểm chứng toàn diện thuật toán chia nhỏ kịch bản Chunker Engine
const assert = require('node:assert');
const {
  parseSpeakerLine,
  splitIntoSentences,
  subSplitLongSentence,
  splitScriptIntoChunks
} = require('../../electron/text-chunker.cjs');

console.log('🧪 Bắt đầu Unit Test cho Text Chunker Engine...');

// 1. Kiểm tra nhận diện Speaker
console.log('--- 1. Kiểm tra parseSpeakerLine ---');
const line1 = parseSpeakerLine('李明: 大家好，欢迎来到中文播客！');
assert.strictEqual(line1.isSpeaker, true);
assert.strictEqual(line1.speakerName, '李明');
assert.strictEqual(line1.content, '大家好，欢迎来到中文播客！');

const line2 = parseSpeakerLine('[excited] 王雨： 很高兴再次见到大家！');
assert.strictEqual(line2.isSpeaker, true);
assert.strictEqual(line2.speakerName, '王雨');
assert.strictEqual(line2.content, '很高兴再次见到大家！');

const line3 = parseSpeakerLine('Carlos (Host): Hola a todos amigos.');
assert.strictEqual(line3.isSpeaker, true);
assert.strictEqual(line3.speakerName, 'Carlos');

const lineNormal = parseSpeakerLine('Đây là một dòng văn bản bình thường không có speaker');
assert.strictEqual(lineNormal.isSpeaker, false);
console.log('✅ parseSpeakerLine: Nhận diện chuẩn xác các định dạng Speaker');

// 2. Kiểm tra tách câu tiếng Trung
console.log('--- 2. Kiểm tra splitIntoSentences ---');
const chineseText = '今天天气真好。我们要去公园吗？当然了！还有别的事情……';
const sentences = splitIntoSentences(chineseText);
assert.strictEqual(sentences.length, 4);
assert.strictEqual(sentences[0], '今天天气真好。');
assert.strictEqual(sentences[1], '我们要去公园吗？');
assert.strictEqual(sentences[2], '当然了！');
assert.strictEqual(sentences[3], '还有别的事情……');
console.log('✅ splitIntoSentences: Tách câu tiếng Trung bảo toàn trọn vẹn dấu câu');

// 3. Kiểm tra chia câu siêu dài (Sub-splitting)
console.log('--- 3. Kiểm tra subSplitLongSentence ---');
const longSentence = '这是一个非常长的句子，里面包含了很多的内容，我们需要通过逗号将其进行拆分，以确保不会超出语音生成的限制。';
const subParts = subSplitLongSentence(longSentence, 30);
assert.ok(subParts.length >= 2, 'Câu dài phải được chia thành ít nhất 2 phần');
assert.ok(subParts.every(p => p.length <= 40), 'Các phần con không bị quá dài');
console.log('✅ subSplitLongSentence: Chia nhỏ câu dài theo dấu phẩy thành công');

// 4. Kiểm tra phân chia toàn bộ kịch bản (splitScriptIntoChunks)
console.log('--- 4. Kiểm tra splitScriptIntoChunks ---');
const scriptSample = `
李明: 大家好，欢迎来到每天中文播客！今天我们要聊一个非常有趣的话题。
王雨: 是的，李明！“千里之行，始于足下”，学中文也是一样的道理。
李明: 说得太好了。让我们马上开始第一部分的内容吧！
`;

const chunks = splitScriptIntoChunks(scriptSample, { charLimit: 60 });
assert.ok(chunks.length >= 3, 'Kịch bản phải được chia thành các chunk');
assert.strictEqual(chunks[0].speaker, '李明');
assert.ok(chunks.every(c => c.text.length > 0));
assert.ok(chunks.some(c => c.text.includes('“千里之行，始于足下”')), 'Câu trong ngoặc kép phải được bảo toàn');
console.log('✅ splitScriptIntoChunks: Chia kịch bản thành danh sách chunk hoàn chỉnh');

console.log('🎉 TOÀN BỘ UNIT TEST CHUNKER ENGINE ĐÃ VƯỢT QUA!');
