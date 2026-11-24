'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_SPEAKER_SPLIT_OPTIONS,
  splitTextBySpeaker,
} = require('../../electron/workflow-graph/speaker-splitter.cjs');

test('speaker-splitter defaults match YTB Tools #splitText specification', () => {
  assert.deepStrictEqual(DEFAULT_SPEAKER_SPLIT_OPTIONS, {
    maxChars: 5000,
    csvTemplate: '<p class="zh">${row}</p>',
  });
});

test('splitTextBySpeaker splits turns by speaker (Chinese/Vietnamese/fullwidth colons) and outputs list & csv lines', () => {
  const input = [
    '王雨: (大声叹了一口气，把手中的笔记本扔在桌上) 李明，你说人为什么总是这样？',
    '可是坚持了三个月之后，脑子里只有一个声音，那就是放弃。',
    '',
    '李明： (温和地笑了笑，推过去一杯水) 怎么了这是？先喝口水。',
    'Minh Việt: Nghe rất hợp lý đó!',
  ].join('\n');

  const result = splitTextBySpeaker(input);

  assert.deepStrictEqual(result.list, [
    '王雨: (大声叹了一口气，把手中的笔记本扔在桌上) 李明，你说人为什么总是这样？ 可是坚持了三个月之后，脑子里只有一个声音，那就是放弃。',
    '李明： (温和地笑了笑，推过去一杯水) 怎么了这是？先喝口水。',
    'Minh Việt: Nghe rất hợp lý đó!',
  ]);

  assert.strictEqual(
    result.csv,
    [
      '<p class="zh">王雨: (大声叹了一口气，把手中的笔记本扔在桌上) 李明，你说人为什么总是这样？ 可是坚持了三个月之后，脑子里只有一个声音，那就是放弃。</p>',
      '<p class="zh">李明： (温和地笑了笑，推过去一杯水) 怎么了这是？先喝口水。</p>',
      '<p class="zh">Minh Việt: Nghe rất hợp lý đó!</p>',
    ].join('\n'),
  );
  assert.strictEqual(result.totalRows, 3);
});

test('splitTextBySpeaker avoids false speaker match on timestamps or URLs and safely handles $-patterns', () => {
  const input = [
    'Host: Check https://example.com at 00:15 for only $100 today.',
    '00:15 is not a speaker line.',
    'Guest: Got it $& thanks!',
  ].join('\n');

  const result = splitTextBySpeaker(input, {
    csvTemplate: '<div data-price="${row}">${row}</div>',
  });

  assert.deepStrictEqual(result.list, [
    'Host: Check https://example.com at 00:15 for only $100 today. 00:15 is not a speaker line.',
    'Guest: Got it $& thanks!',
  ]);
  assert.strictEqual(
    result.csv,
    [
      '<div data-price="Host: Check https://example.com at 00:15 for only $100 today. 00:15 is not a speaker line.">Host: Check https://example.com at 00:15 for only $100 today. 00:15 is not a speaker line.</div>',
      '<div data-price="Guest: Got it $& thanks!">Guest: Got it $& thanks!</div>',
    ].join('\n'),
  );
});

test('splitTextBySpeaker splits an overlong single speaker turn at sentence boundaries without merging speakers', () => {
  const input = [
    '王雨: 第一句话很长。第二句话也很长！',
    '李明: 下一位说话了。',
  ].join('\n');

  const result = splitTextBySpeaker(input, { maxChars: 14 });
  assert.deepStrictEqual(result.list, [
    '王雨: 第一句话很长。',
    '第二句话也很长！',
    '李明: 下一位说话了。',
  ]);
  assert.ok(result.list.every((row) => row.length <= 14));
});

test('splitTextBySpeaker ignores metadata headers before TRANSCRIPT and non-speaker leading lines', () => {
  const input = [
    '# AUDIO PROFILE: 王雨, 李明',
    '## THE SCENE: Warm podcast studio.',
    "### DIRECTOR'S NOTES",
    'Style: The Warm Conversationalists.',
    'Pace: Moderate.',
    'Accent: Standard Mandarin.',
    '### SAMPLE CONTEXT',
    'Background info without speaker prefix.',
    '#### TRANSCRIPT',
    '王雨: [curious] 你好！',
    '李明: [gentle] 你好，今天过得怎么样？',
    '---',
    '## Outro note that should not merge into last speaker',
  ].join('\n');

  const result = splitTextBySpeaker(input);
  assert.deepStrictEqual(result.list, [
    '王雨: [curious] 你好！',
    '李明: [gentle] 你好，今天过得怎么样？',
  ]);
  assert.strictEqual(
    result.csv,
    [
      '<p class="zh">王雨: [curious] 你好！</p>',
      '<p class="zh">李明: [gentle] 你好，今天过得怎么样？</p>',
    ].join('\n'),
  );

  const plainOnly = splitTextBySpeaker('Just a plain line\nAnother non-speaker line');
  assert.deepStrictEqual(plainOnly.list, []);
  assert.strictEqual(plainOnly.csv, '');
});

test('splitTextBySpeaker supports empty csvTemplate and validates invalid inputs', () => {
  const plain = splitTextBySpeaker('A: hello\nB: world', { csvTemplate: '' });
  assert.strictEqual(plain.csv, 'A: hello\nB: world');

  assert.throws(() => splitTextBySpeaker('   '), /đang rỗng/i);
  assert.throws(() => splitTextBySpeaker('A: hi', { maxChars: 0 }), /Max Chars/);
});
