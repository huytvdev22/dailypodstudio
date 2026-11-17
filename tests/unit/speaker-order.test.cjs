'use strict';

// Kiểm chứng execution plan hai Speaker từ domain thuần.
const assert = require('node:assert');
const {
  buildSpeechExecutionPlan,
} = require('../../electron/ai-studio-speech-domain.cjs');

console.log(
  '🧪 Bắt đầu Unit Test cho thứ tự Speaker trong Speech Domain...',
);

function createProfile({
  speaker1,
  voice1,
  speaker2,
  voice2,
}) {
  return {
    InputValue1: speaker1,
    Voice1: voice1,
    InputValue2: speaker2,
    Voice2: voice2,
  };
}

const chineseProfile = createProfile({
  speaker1: '李明',
  voice1: 'Umbriel',
  speaker2: '王雨',
  voice2: 'Callirrhoe',
});

// Case 1: Speaker 1 (李明) nói trước, Speaker 2 (王雨) nói sau
console.log('--- 1. Kiểm tra Speaker 1 nói trước ---');
const text1 = `
李明: 大家好，欢迎来到中文播客！
王雨: 很高兴见到大家！
`;
const plan1 = buildSpeechExecutionPlan(
  chineseProfile,
  text1,
);
assert.strictEqual(
  plan1.speakerMap.speaker1.originalName,
  '李明',
  'Phải ánh xạ 李明 vào Speaker 1.',
);
assert.strictEqual(
  plan1.speakerMap.speaker1.voice,
  'Umbriel',
  'Phải giữ đúng Voice của 李明.',
);
console.log('✅ Case 1: Nhận diện chuẩn xác Speaker 1 nói trước');

// Case 2: Speaker 2 (王雨) nói trước vẫn giữ nguyên Speaker 2 + Voice Callirrhoe
console.log('--- 2. Kiểm tra Speaker 2 nói trước giữ cố định vai (không đảo thành Speaker 1) ---');
const text2 = `
王雨: [tired] [sighs] 李明(Li Ming), 你快看我，你有没有觉得我今天看起来特别累？
李明: [laughs] 确实有一点儿。[gentle] 你的眼睛红红的，脸色也不太好。
`;
const plan2 = buildSpeechExecutionPlan(
  chineseProfile,
  text2,
);
assert.deepStrictEqual(
  plan2.speakerMap,
  {
    speaker1: {
      originalName: '李明',
      voice: 'Umbriel',
    },
    speaker2: {
      originalName: '王雨',
      voice: 'Callirrhoe',
    },
  },
  'Phải giữ nguyên nhân vật và Voice theo Profile khi 王雨 nói trước.',
);
assert.match(
  plan2.normalizedTranscript.trim(),
  /^Speaker 2:/,
  'Dòng đầu của 王雨 phải giữ là Speaker 2.',
);
console.log('✅ Case 2: Giữ đúng Speaker 2 cho nhân vật 2 khi nói trước có kèm emotion tag');

// Case 3: Dấu hai chấm full-width
console.log('--- 3. Kiểm tra dấu hai chấm full-width ---');
const text3 = `
王雨： 今天好累啊。
李明： 怎么了？
`;
const plan3 = buildSpeechExecutionPlan(
  chineseProfile,
  text3,
);
assert.strictEqual(
  plan3.speakerMap.speaker2.originalName,
  '王雨',
  'Phải giữ 王雨 là Speaker 2 với dấu ： full-width.',
);
assert.match(
  plan3.normalizedTranscript,
  /^Speaker 2:/m,
  'Dòng đầu phải được chuẩn hóa thành Speaker 2.',
);
console.log('✅ Case 3: Nhận diện chuẩn xác với dấu hai chấm full-width.');

// Case 4: Tiếng Nhật (ハルキ và ユイ)
console.log('--- 4. Kiểm tra kịch bản tiếng Nhật ---');
const japaneseProfile = createProfile({
  speaker1: 'ハルキ',
  voice1: 'Enceladus',
  speaker2: 'ユイ',
  voice2: 'Callirrhoe',
});
const textJp = `
ユイ: こんにちは、ハルキさん！
ハルキ: やあ、ユイ。元気だった？
`;
const planJp = buildSpeechExecutionPlan(
  japaneseProfile,
  textJp,
);
assert.strictEqual(
  planJp.speakerMap.speaker2.originalName,
  'ユイ',
  'Phải giữ nguyên ユイ là Speaker 2.',
);
assert.strictEqual(
  planJp.speakerMap.speaker2.voice,
  'Callirrhoe',
  'Phải giữ đúng Voice của ユイ.',
);
assert.match(planJp.normalizedTranscript.trim(), /^Speaker 2:/);
console.log('✅ Case 4: Nhận diện chuẩn xác với tiếng Nhật');

// Case 5: Kịch bản Minh/Linh Chunk #2 (Linh nói trước)
console.log('--- 5. Kiểm tra kịch bản tiếng Việt Linh nói trước ở Chunk #2 ---');
const vnProfile = createProfile({
  speaker1: 'Minh',
  voice1: 'Charon',
  speaker2: 'Linh',
  voice2: 'Aoede',
});
const vnChunk2 = [
  'Linh: Mình cũng đồng ý với Minh, nhịp sống dịu dàng hơn hẳn.',
  'Minh: Thế nhưng thời tiết thay đổi thế này nhớ giữ ấm nhé.',
  'Linh: Đừng quên chăm sóc sức khỏe thật tốt nha mọi người.',
].join('\n');
const planVn2 = buildSpeechExecutionPlan(vnProfile, vnChunk2);
assert.strictEqual(planVn2.speakerMap.speaker1.originalName, 'Minh');
assert.strictEqual(planVn2.speakerMap.speaker1.voice, 'Charon');
assert.strictEqual(planVn2.speakerMap.speaker2.originalName, 'Linh');
assert.strictEqual(planVn2.speakerMap.speaker2.voice, 'Aoede');
assert.strictEqual(
  planVn2.normalizedTranscript,
  [
    'Speaker 2: Mình cũng đồng ý với Minh, nhịp sống dịu dàng hơn hẳn.',
    'Speaker 1: Thế nhưng thời tiết thay đổi thế này nhớ giữ ấm nhé.',
    'Speaker 2: Đừng quên chăm sóc sức khỏe thật tốt nha mọi người.',
  ].join('\n'),
);
console.log('✅ Case 5: Chunk #2 giữ chuẩn Linh = Speaker 2 (Aoede), Minh = Speaker 1 (Charon)');

console.log(
  '🎉 TOÀN BỘ UNIT TEST SPEAKER ORDER ĐÃ VƯỢT QUA!',
);
