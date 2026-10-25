// tests/unit/speaker-order.test.cjs
// Kiểm chứng logic nhận diện thứ tự Speaker (detectSpeakerOrder) từ GoogleAIStudioSpeechPanel
const assert = require('node:assert');
const { AiStudioHost } = require('../../electron/ai-studio-host.cjs');

console.log('🧪 Bắt đầu Unit Test cho detectSpeakerOrder (GoogleAIStudioSpeechPanel logic)...');

const host = new AiStudioHost({
  cdpPort: 9225,
  userDataPath: '/tmp/podcast_test',
  powerController: { startBlock: () => {}, stopBlock: () => {} }
});

// Case 1: Speaker 1 (李明) nói trước, Speaker 2 (王雨) nói sau
console.log('--- 1. Kiểm tra Speaker 1 nói trước ---');
const text1 = `
李明: 大家好，欢迎来到中文播客！
王雨: 很高兴见到大家！
`;
const order1 = host.detectSpeakerOrder(text1, '李明', '王雨');
assert.strictEqual(order1, 1, 'Phải nhận diện 李明 nói trước (kết quả 1)');
console.log('✅ Case 1: Nhận diện chuẩn xác Speaker 1 nói trước');

// Case 2: Speaker 2 (王雨) nói trước (đúng mẫu trong ảnh người dùng gửi)
console.log('--- 2. Kiểm tra Speaker 2 nói trước (Mẫu thực tế trong ảnh) ---');
const text2 = `
王雨: [tired] [sighs] 李明(Li Ming), 你快看我，你有没有觉得我今天看起来特别累？
李明: [laughs] 确实有一点儿。[gentle] 你的眼睛红红的，脸色也不太好。
`;
const order2 = host.detectSpeakerOrder(text2, '李明', '王雨');
assert.strictEqual(order2, 2, 'Phải nhận diện 王雨 nói trước (kết quả 2 để đảo Slot 0/1)');
console.log('✅ Case 2: Nhận diện chuẩn xác Speaker 2 nói trước có kèm emotion tag [tired] [sighs]');

// Case 3: Dấu hai chấm toàn giác (：) và có tên phụ trong ngoặc
console.log('--- 3. Kiểm tra dấu hai chấm fullwidth và tên phiên âm ---');
const text3 = `
王雨 (Wang Yu)： 今天好累啊。
李明 (Li Ming)： 怎么了？
`;
const order3 = host.detectSpeakerOrder(text3, '李明', '王雨');
assert.strictEqual(order3, 2, 'Phải nhận diện 王雨 nói trước với dấu ： fullwidth');
console.log('✅ Case 3: Nhận diện chuẩn xác với dấu hai chấm toàn giác (：) và tên phụ');

// Case 4: Tiếng Nhật (ハルキ và ユイ)
console.log('--- 4. Kiểm tra kịch bản tiếng Nhật ---');
const textJp = `
ユイ: こんにちは、ハルキさん！
ハルキ: やあ、ユイ。元気だった？
`;
const orderJp = host.detectSpeakerOrder(textJp, 'ハルキ', 'ユイ');
assert.strictEqual(orderJp, 2, 'Phải nhận diện ユイ nói trước (kết quả 2)');
console.log('✅ Case 4: Nhận diện chuẩn xác với tiếng Nhật');

console.log('🎉 TOÀN BỘ UNIT TEST DETECT SPEAKER ORDER ĐÃ VƯỢT QUA 100%!');
