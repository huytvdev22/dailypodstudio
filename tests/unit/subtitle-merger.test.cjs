'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_SUBTITLE_MERGE_OPTIONS,
  extractTranscriptSegments,
  mergeSubtitleSegments,
  formatSegmentsAsSrt,
} = require('../../electron/workflow-graph/subtitle-merger.cjs');

test('subtitle-merger defaults match UI screenshot', () => {
  assert.deepStrictEqual(DEFAULT_SUBTITLE_MERGE_OPTIONS, {
    softMaxChars: 17,
    hardMaxChars: 20,
    maxDuration: 7000,
    maxGap: 750,
  });
});

test('mergeSubtitleSegments merges CJK segments using sentence end, comma break, soft and hard limits', () => {
  const input = [
    { start: '00:00:00,000', end: '00:00:01,000', text: '今日は' },
    { start: '00:00:01,100', end: '00:00:02,000', text: 'とても良い天気ですね。' },
    { start: '00:00:02,200', end: '00:00:03,000', text: 'だから、' },
    { start: '00:00:03,100', end: '00:00:04,200', text: '散歩に' },
    { start: '00:00:04,300', end: '00:00:05,200', text: '行きましょう' },
    { start: '00:00:05,300', end: '00:00:06,200', text: 'かなと思います' },
  ];

  const merged = mergeSubtitleSegments(input, { softMaxChars: 17, hardMaxChars: 20 });
  assert.deepStrictEqual(merged, [
    {
      start: '00:00:00,000',
      end: '00:00:02,000',
      text: '今日はとても良い天気ですね。',
    },
    {
      start: '00:00:02,200',
      end: '00:00:05,200',
      text: 'だから、散歩に行きましょう',
    },
    {
      start: '00:00:05,300',
      end: '00:00:06,200',
      text: 'かなと思います',
    },
  ]);

  const srt = formatSegmentsAsSrt(merged);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:02,000\n今日はとても良い天気ですね。\n\n2\n/);
});

test('mergeSubtitleSegments respects default maxDuration (7000ms) and maxGap (750ms)', () => {
  const gapSegments = [
    { start: '00:00:00,000', end: '00:00:01,000', text: 'テスト' },
    { start: '00:00:02,000', end: '00:00:03,000', text: 'です' },
  ];
  assert.strictEqual(mergeSubtitleSegments(gapSegments).length, 2);

  const durationSegments = [
    { start: '00:00:00,000', end: '00:00:04,000', text: '長い' },
    { start: '00:00:04,200', end: '00:00:08,000', text: '文です' },
  ];
  assert.strictEqual(mergeSubtitleSegments(durationSegments).length, 2);
});

test('extractTranscriptSegments supports corrected_transcript, generic keys, arrays, and markdown JSON', () => {
  const sample = [{ start: '00:00:00.100', end: '00:00:01.200', text: 'はい。' }];

  assert.deepStrictEqual(
    extractTranscriptSegments({ corrected_transcript: sample }),
    [{ start: '00:00:00.100', end: '00:00:01.200', text: 'はい。' }],
  );
  assert.deepStrictEqual(
    extractTranscriptSegments({ custom_subtitles: sample }),
    [{ start: '00:00:00.100', end: '00:00:01.200', text: 'はい。' }],
  );
  assert.deepStrictEqual(
    extractTranscriptSegments('```json\n' + JSON.stringify(sample) + '\n```'),
    [{ start: '00:00:00.100', end: '00:00:01.200', text: 'はい。' }],
  );
});

test('mergeSubtitleSegments validates softMaxChars <= hardMaxChars and positive limits', () => {
  assert.throws(
    () => mergeSubtitleSegments([], { softMaxChars: 25, hardMaxChars: 20 }),
    /Soft Limit \(25\) không được lớn hơn Hard Limit \(20\)/,
  );
  assert.throws(
    () => mergeSubtitleSegments([], { softMaxChars: 0, hardMaxChars: 20 }),
    /Soft Limit phải là số nguyên dương/,
  );
});
