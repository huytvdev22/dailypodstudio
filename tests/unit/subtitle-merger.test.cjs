'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_SUBTITLE_MERGE_OPTIONS,
  extractTranscriptSegments,
  mergeSubtitleSegments,
  applyMergeGapsToSegments,
  convertJsonTranscriptToSrt,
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

test('convertJsonTranscriptToSrt merges gaps by subtracting 10ms by default and preserves end >= start guard', () => {
  const payload = {
    corrected_transcript: [
      { start: '00:00:00.000', end: '00:00:01.200', text: 'Câu một.' },
      { start: '00:00:02.000', end: '00:00:03.500', text: 'Câu hai.' },
      { start: '00:00:03.504', end: '00:00:04.100', text: 'Câu ba sát nút.' },
      { start: '00:00:03.900', end: '00:00:05.000', text: 'Câu bốn chồng nhẹ.' },
    ],
  };

  const merged = convertJsonTranscriptToSrt(payload);
  assert.strictEqual(merged.mergeGaps, true);
  assert.strictEqual(merged.segmentCount, 4);
  assert.strictEqual(
    merged.srt,
    [
      '1',
      '00:00:00,000 --> 00:00:01,990',
      'Câu một.',
      '',
      '2',
      '00:00:02,000 --> 00:00:03,494',
      'Câu hai.',
      '',
      '3',
      // Guard: next start (3504 - 10) vs next item 4 start (3900 - 10) -> 3890 >= 3504
      // Để test end < start rõ: item 3 -> item 4 start 00:00:03.900 => 3890; còn nếu start câu sau <= start câu hiện tại + 10ms:
      '00:00:03,504 --> 00:00:03,890',
      'Câu ba sát nút.',
      '',
      '4',
      '00:00:03,900 --> 00:00:05,000',
      'Câu bốn chồng nhẹ.',
      '',
    ].join('\n'),
  );

  // Kiểm tra riêng guard end >= start khi câu kế tiếp bắt đầu trước/trùng trong vòng 10ms
  const guarded = applyMergeGapsToSegments([
    { start: '00:00:05,000', end: '00:00:05,008', text: 'Sát khít' },
    { start: '00:00:05,005', end: '00:00:06,000', text: 'Sau' },
  ]);
  assert.strictEqual(guarded[0].start, '00:00:05,000');
  assert.strictEqual(guarded[0].end, '00:00:05,000');
});

test('convertJsonTranscriptToSrt supports mergeGaps=false, array input, markdown JSON, and rejects empty array', () => {
  const input = '```json\n[{"start":"00:00:01.2","end":"00:00:02.50","text":"Hello"}]\n```';
  const res = convertJsonTranscriptToSrt(input, { mergeGaps: false });
  assert.strictEqual(res.mergeGaps, false);
  assert.strictEqual(res.srt, '1\n00:00:01,200 --> 00:00:02,500\nHello\n');

  assert.throws(() => convertJsonTranscriptToSrt({ corrected_transcript: [] }), /Không có dòng phụ đề nào/);
});
