// tests/unit/text-chunker.test.cjs
// Kiểm chứng toàn diện thuật toán chia nhỏ kịch bản Chunker Engine
const assert = require('node:assert');
const {
  DEFAULT_REGEX_RULES,
  parseSpeakerLine,
  applyRegexRules,
  processChineseTextChunks,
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

// 2. Kiểm tra applyRegexRules (#processChineseText)
console.log('--- 2. Kiểm tra applyRegexRules ---');
const rawDirtyText = `
# Tiêu đề Podcast Tập 1
Mô tả nội dung bài học hôm nay:
李明： 大家好，欢迎大家来到中文播客！
王雨： 很高兴见到大家！
[Ghi chú âm thanh kết thúc]
`;

const rules = [
  { pattern: '^(?!李明|王雨).*', replacement: '', enabled: true },
  { pattern: '\\n\\n', replacement: '\\n', enabled: true },
  { pattern: '：', replacement: ':', enabled: true },
];

const cleanedText = applyRegexRules(rawDirtyText, rules);
assert.ok(!cleanedText.includes('# Tiêu đề'), 'Phải lọc bỏ dòng tiêu đề');
assert.ok(!cleanedText.includes('Mô tả nội dung'), 'Phải lọc bỏ dòng mô tả');
assert.ok(cleanedText.includes('李明: 大家好'), 'Phải giữ lại dòng thoại của 李明 và chuẩn hóa dấu :');
assert.ok(cleanedText.includes('王雨: 很高兴见到大家'), 'Phải giữ lại dòng thoại của 王雨');
console.log('✅ applyRegexRules: Lọc sạch dòng rác và chuẩn hóa dấu hai chấm thành công');

// 3. Kiểm tra chia đoạn với Gối dòng (processChineseTextChunks)
console.log('--- 3. Kiểm tra processChineseTextChunks với Gối dòng (overlapLines) ---');
const multiLineScript = `
李明: Dòng số 1
王雨: Dòng số 2
李明: Dòng số 3
王雨: Dòng số 4
李明: Dòng số 5
王雨: Dòng số 6
李明: Dòng số 7
王雨: Dòng số 8
李明: Dòng số 9
王雨: Dòng số 10
`;

const chunkResults = processChineseTextChunks(multiLineScript, {
  chunkCount: 2,
  overlapLines: 2,
  regexRules: rules,
});

assert.strictEqual(chunkResults.length, 2, 'Phải chia thành 2 đoạn');
assert.strictEqual(chunkResults[0].sequence, 1);
assert.strictEqual(chunkResults[1].sequence, 2);

// Kiểm tra gối dòng: Đoạn 2 phải chứa 2 dòng cuối của đoạn 1 (Dòng số 4 và Dòng số 5)
assert.ok(chunkResults[0].text.includes('Dòng số 5'), 'Đoạn 1 chứa dòng số 5');
assert.ok(chunkResults[1].text.includes('Dòng số 4') && chunkResults[1].text.includes('Dòng số 5'), 'Đoạn 2 phải gối lại dòng số 4 và 5 từ đoạn 1');
console.log('✅ processChineseTextChunks: Chia số đoạn và gối dòng (overlap) chuẩn xác 100%');

// 4. Kiểm tra tách câu tiếng Trung
console.log('--- 4. Kiểm tra splitIntoSentences ---');
const chineseText = '今天天气真好。我们要去公园吗？当然了！还有别的事情……';
const sentences = splitIntoSentences(chineseText);
assert.strictEqual(sentences.length, 4);
assert.strictEqual(sentences[0], '今天天气真好。');
assert.strictEqual(sentences[1], '我们要去公园吗？');
assert.strictEqual(sentences[2], '当然了！');
assert.strictEqual(sentences[3], '还有别的事情……');
console.log('✅ splitIntoSentences: Tách câu tiếng Trung bảo toàn trọn vẹn dấu câu');

// 5. Kiểm tra chia câu siêu dài (Sub-splitting)
console.log('--- 5. Kiểm tra subSplitLongSentence ---');
const longSentence = '这是一个非常长的句子，里面包含了很多的内容，我们需要通过逗号将其进行拆分，以确保不会超出语音生成的限制。';
const subParts = subSplitLongSentence(longSentence, 30);
assert.ok(subParts.length >= 2, 'Câu dài phải được chia thành ít nhất 2 phần');
assert.ok(subParts.every(p => p.length <= 40), 'Các phần con không bị quá dài');
console.log('✅ subSplitLongSentence: Chia nhỏ câu dài theo dấu phẩy thành công');

// 6. Kiểm tra DEFAULT_REGEX_RULES giữ đúng bộ rule mặc định
console.log('--- 6. Kiểm tra DEFAULT_REGEX_RULES mặc định ---');
assert.strictEqual(
  DEFAULT_REGEX_RULES.some(r => String(r.pattern) === '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*'),
  true,
  'DEFAULT_REGEX_RULES phải giữ rule lọc nhân vật mặc định',
);
const defaultChunks = splitScriptIntoChunks(
  '# Ghi chú cần loại\n李明： 你好。\n\n王雨： 早上好！',
  { chunkCount: 2, overlapLines: 0 },
);
assert.strictEqual(defaultChunks.length, 2, 'Phải giữ thoại 李明 và 王雨 và loại dòng ghi chú');
assert.ok(!defaultChunks[0].text.includes('# Ghi chú'), 'Phải loại dòng không thuộc nhân vật mặc định');
assert.ok(defaultChunks[0].text.includes('李明: 你好。'), 'Phải chuẩn hóa dấu ： thành :');
console.log('✅ DEFAULT_REGEX_RULES: Lọc nhân vật mặc định và chuẩn hóa dòng/: chuẩn xác');

// 7. Kiểm tra tương thích ngược: truyền kèm charLimit cũ vẫn chia theo chunkCount + regexRules
console.log('--- 7. Kiểm tra bỏ qua an toàn tham số charLimit cũ ---');
const legacyCompatChunks = splitScriptIntoChunks(
  '李明: Dòng 1\n王雨: Dòng 2\n李明: Dòng 3\n王雨: Dòng 4',
  { chunkCount: 2, charLimit: 10, overlapLines: 0 },
);
assert.strictEqual(legacyCompatChunks.length, 2, 'Phải giữ đúng 2 đoạn theo chunkCount và bỏ qua charLimit');
console.log('✅ Tương thích ngược: splitScriptIntoChunks bỏ qua charLimit an toàn');

console.log('🎉 TOÀN BỘ UNIT TEST CHUNKER ENGINE ĐÃ VƯỢT QUA!');
