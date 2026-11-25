'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  msToSrtTime,
  extractCapCutText,
  parseCapCutDraft,
} = require('../../electron/workflow-graph/capcut-parser.cjs');
const {
  CapCutDraftService,
  getDefaultCapCutDraftsDirectory,
  getPreferredDraftFilenames,
} = require('../../electron/capcut-draft-service.cjs');

test('msToSrtTime formats milliseconds accurately and clamps negative values', () => {
  assert.strictEqual(msToSrtTime(0), '00:00:00,000');
  assert.strictEqual(msToSrtTime(-150), '00:00:00,000');
  assert.strictEqual(msToSrtTime(3661234), '01:01:01,234');
});

test('extractCapCutText follows recognize_text -> content.text -> base_content.text priority', () => {
  assert.strictEqual(
    extractCapCutText({
      recognize_text: '  Câu từ AI  ',
      content: JSON.stringify({ text: 'Câu content' }),
    }),
    'Câu từ AI',
  );

  assert.strictEqual(
    extractCapCutText({
      recognize_text: '   ',
      content: JSON.stringify({ text: '  Câu content  ' }),
      base_content: JSON.stringify({ text: 'Câu base' }),
    }),
    'Câu content',
  );

  assert.strictEqual(
    extractCapCutText({
      content: '{invalid-json',
      base_content: JSON.stringify({ text: '  Câu base  ' }),
    }),
    'Câu base',
  );
});

test('parseCapCutDraft preserves original logic.js behavior (first text track, unsorted materials.texts, word fallback +100ms)', () => {
  const sampleDraft = {
    duration: 5000000, // 5s
    tracks: [
      { type: 'video', segments: [] },
      {
        type: 'text',
        segments: [
          {
            material_id: 'txt-2',
            target_timerange: { start: 2000000, duration: 1500000 },
          },
          {
            material_id: 'txt-1',
            target_timerange: { start: 500000, duration: 1000000 },
          },
        ],
      },
      {
        type: 'text',
        segments: [
          {
            material_id: 'txt-other-track',
            target_timerange: { start: 4000000, duration: 500000 },
          },
        ],
      },
    ],
    materials: {
      texts: [
        // Cố tình đặt txt-2 trước txt-1 để verify giữ nguyên thứ tự materials.texts (không sort)
        {
          id: 'txt-2',
          type: 'subtitle',
          recognize_text: 'Xin chào',
          words: {
            text: ['Xin', ' ', 'chào'],
            start_time: [0, 200, 300],
            end_time: [250, 300, 0], // end_time=0 fallback +100ms -> 300 + 100 = 400
          },
        },
        {
          id: 'txt-1',
          type: 'text',
          content: JSON.stringify({ text: 'Mở đầu' }),
        },
        {
          id: 'txt-other-track',
          type: 'subtitle',
          recognize_text: 'Track thứ 2 phải bị bỏ qua',
        },
        {
          id: 'txt-ignored-type',
          type: 'sticker',
          recognize_text: 'Không phải subtitle/text',
        },
      ],
    },
  };

  const parsed = parseCapCutDraft(sampleDraft);

  assert.strictEqual(parsed.phraseCount, 2);
  assert.strictEqual(parsed.wordCount, 2);
  assert.strictEqual(parsed.durationSeconds, 5);
  assert.strictEqual(parsed.hasWordTiming, true);

  assert.strictEqual(
    parsed.phraseSrt,
    [
      '1\n00:00:02,000 --> 00:00:03,500\nXin chào',
      '2\n00:00:00,500 --> 00:00:01,500\nMở đầu',
    ].join('\n\n'),
  );

  assert.strictEqual(
    parsed.wordSrt,
    [
      '1\n00:00:02,000 --> 00:00:02,250\nXin',
      '2\n00:00:02,300 --> 00:00:02,400\nchào',
    ].join('\n\n'),
  );
});

test('parseCapCutDraft handles drafts without word timing and throws clear errors on invalid drafts', () => {
  const noWords = parseCapCutDraft({
    tracks: [
      {
        type: 'text',
        segments: [
          { material_id: 't1', target_timerange: { start: 0, duration: 2500000 } },
        ],
      },
    ],
    materials: {
      texts: [{ id: 't1', recognize_text: 'Chỉ có câu' }],
    },
  });

  assert.strictEqual(noWords.hasWordTiming, false);
  assert.strictEqual(noWords.wordCount, 0);
  assert.strictEqual(noWords.wordSrt, '');
  assert.strictEqual(noWords.durationSeconds, 3);
  assert.strictEqual(noWords.phraseSrt, '1\n00:00:00,000 --> 00:00:02,500\nChỉ có câu');

  assert.throws(
    () => parseCapCutDraft({ materials: { texts: [] } }),
    /Không tìm thấy dữ liệu phụ đề/,
  );

  assert.throws(
    () =>
      parseCapCutDraft({
        tracks: [],
        materials: { texts: [{ id: 'orphan', recognize_text: 'Không gắn segment' }] },
      }),
    /Không trích xuất được phụ đề/,
  );
});

test('CapCutDraftService resolves OS defaults, lists drafts sorted by mtime desc, and prevents path traversal', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-capcut-svc-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  assert.strictEqual(
    getDefaultCapCutDraftsDirectory({ platform: 'darwin', homeDir: '/Users/demo' }),
    path.join(
      '/Users/demo',
      'Movies',
      'CapCut',
      'User Data',
      'Projects',
      'com.lveditor.draft',
    ),
  );
  assert.strictEqual(
    getDefaultCapCutDraftsDirectory({
      platform: 'win32',
      homeDir: 'C:\\Users\\demo',
      env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' },
    }),
    path.join(
      'C:\\Users\\demo\\AppData\\Local',
      'CapCut',
      'User Data',
      'Projects',
      'com.lveditor.draft',
    ),
  );
  assert.deepStrictEqual(getPreferredDraftFilenames('darwin'), [
    'draft_info.json',
    'draft_content.json',
  ]);
  assert.deepStrictEqual(getPreferredDraftFilenames('win32'), [
    'draft_content.json',
    'draft_info.json',
  ]);

  const userDataPath = path.join(tempRoot, 'userData');
  const draftsRoot = path.join(tempRoot, 'com.lveditor.draft');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(draftsRoot, { recursive: true });

  // Tạo các thư mục con
  const olderDir = path.join(draftsRoot, 'draft-older');
  const newerDir = path.join(draftsRoot, 'draft-newer');
  const emptyDir = path.join(draftsRoot, 'empty-dir');
  const hiddenDir = path.join(draftsRoot, '.hidden');
  fs.mkdirSync(olderDir);
  fs.mkdirSync(newerDir);
  fs.mkdirSync(emptyDir);
  fs.mkdirSync(hiddenDir);

  const olderFile = path.join(olderDir, 'draft_info.json');
  const newerFile = path.join(newerDir, 'draft_content.json'); // Test fallback trên macOS
  fs.writeFileSync(olderFile, JSON.stringify({ materials: { texts: [] } }), 'utf8');
  fs.writeFileSync(
    newerFile,
    JSON.stringify({
      tracks: [
        {
          type: 'text',
          segments: [{ material_id: 'a', target_timerange: { start: 0, duration: 1000000 } }],
        },
      ],
      materials: { texts: [{ id: 'a', recognize_text: 'Mới nhất' }] },
    }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(hiddenDir, 'draft_info.json'),
    JSON.stringify({}),
    'utf8',
  );

  // Đặt mtime khác nhau rõ ràng
  fs.utimesSync(olderFile, new Date('2026-01-01T10:00:00Z'), new Date('2026-01-01T10:00:00Z'));
  fs.utimesSync(newerFile, new Date('2026-01-02T10:00:00Z'), new Date('2026-01-02T10:00:00Z'));

  const service = new CapCutDraftService({ userDataPath, platform: 'darwin' });
  const saved = service.saveSettings({ draftsDirectory: draftsRoot });
  assert.strictEqual(saved.isUsingDefault, false);
  assert.strictEqual(saved.directoryExists, true);

  const listing = service.listDrafts();
  assert.strictEqual(listing.directoryExists, true);
  assert.deepStrictEqual(
    listing.drafts.map((d) => ({ name: d.name, draftFileName: d.draftFileName })),
    [
      { name: 'draft-newer', draftFileName: 'draft_content.json' },
      { name: 'draft-older', draftFileName: 'draft_info.json' },
    ],
  );

  const readRes = service.readDraftJson('draft-newer');
  assert.strictEqual(readRes.draftFileName, 'draft_content.json');
  assert.strictEqual(readRes.data.materials.texts[0].recognize_text, 'Mới nhất');

  assert.throws(() => service.readDraftJson('../outside'), {
    code: 'CAPCUT_DRAFT_INVALID_NAME',
  });
  assert.throws(() => service.readDraftJson('.hidden'), {
    code: 'CAPCUT_DRAFT_INVALID_NAME',
  });
  assert.throws(() => service.readDraftJson('empty-dir'), {
    code: 'CAPCUT_DRAFT_FILE_MISSING',
  });
});
