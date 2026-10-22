// tests/unit/capcut-parser.test.cjs
const assert = require('node:assert');
const { msToSrtTime, generateSrtContent, parseCapcutDraft } = require('../../electron/capcut-parser.cjs');

console.log('🧪 Bắt đầu Unit Test cho CapCut Draft Parser...');

// 1. Kiểm tra msToSrtTime
console.log('--- 1. Kiểm tra msToSrtTime ---');
assert.strictEqual(msToSrtTime(0), '00:00:00,000');
assert.strictEqual(msToSrtTime(1250), '00:00:01,250');
assert.strictEqual(msToSrtTime(65432), '00:01:05,432');
assert.strictEqual(msToSrtTime(3665432), '01:01:05,432');
console.log('✅ msToSrtTime: Chuyển đổi mili-giây sang SRT timecode chuẩn xác');

// 2. Kiểm tra parseCapcutDraft với Mock Data CapCut
console.log('--- 2. Kiểm tra parseCapcutDraft ---');
const mockDraft = {
  duration: 10000000, // 10 giây (microseconds)
  tracks: [
    {
      type: 'text',
      segments: [
        {
          material_id: 'text_01',
          target_timerange: { start: 1000000, duration: 2500000 }, // 1.0s -> 3.5s
        },
        {
          material_id: 'text_02',
          target_timerange: { start: 4000000, duration: 3000000 }, // 4.0s -> 7.0s
        },
      ],
    },
  ],
  materials: {
    texts: [
      {
        id: 'text_01',
        type: 'subtitle',
        recognize_text: '大家好，欢迎来到播客！',
        words: {
          text: ['大家', '好'],
          start_time: [0, 500],
          end_time: [500, 1000],
        },
      },
      {
        id: 'text_02',
        type: 'subtitle',
        content: JSON.stringify({ text: '今天我们聊聊北京的美食。' }),
      },
    ],
  },
};

const result = parseCapcutDraft(mockDraft);
assert.strictEqual(result.phrases.length, 2, 'Phải bóc tách được đúng 2 câu');
assert.strictEqual(result.phrases[0].text, '大家好，欢迎来到播客！');
assert.strictEqual(result.phrases[0].start_ms, 1000);
assert.strictEqual(result.phrases[0].end_ms, 3500);

assert.strictEqual(result.phrases[1].text, '今天我们聊聊北京的美食。');
assert.strictEqual(result.phrases[1].start_ms, 4000);
assert.strictEqual(result.phrases[1].end_ms, 7000);

assert.strictEqual(result.words.length, 2, 'Phải bóc tách được 2 words từ text_01');
assert.strictEqual(result.words[0].text, '大家');
assert.strictEqual(result.words[0].start_ms, 1000);
assert.strictEqual(result.words[0].end_ms, 1500);

assert.ok(result.phraseSrt.includes('00:00:01,000 --> 00:00:03,500'), 'SRT phrase phải có timecode chính xác');
assert.ok(result.phraseSrt.includes('大家好，欢迎来到播客！'), 'SRT phrase phải chứa câu thoại');

console.log('✅ parseCapcutDraft: Phân tích chuẩn xác cấu trúc CapCut timeline & xuất SRT thành công');
console.log('🎉 TOÀN BỘ UNIT TEST CAPCUT PARSER ĐÃ VƯỢT QUA!');
