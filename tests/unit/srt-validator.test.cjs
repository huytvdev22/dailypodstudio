'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  timeToMs,
  parseSrtBlocks,
  validateSrt,
  applySrtRefFix,
} = require('../../electron/workflow-graph/srt-validator.cjs');

const VALID_REF_SRT = [
  '1',
  '00:00:01,000 --> 00:00:03,500',
  'Xin chào các bạn',
  '',
  '2',
  '00:00:04,000 --> 00:00:07,250',
  'Hôm nay chúng ta học về phụ đề',
].join('\n');

test('timeToMs parses valid timestamps and rejects invalid values', () => {
  assert.strictEqual(timeToMs('00:00:00,000'), 0);
  assert.strictEqual(timeToMs('01:02:03,456'), (3600 + 120 + 3) * 1000 + 456);
  assert.strictEqual(timeToMs('00:60:00,000'), -1);
  assert.strictEqual(timeToMs('00:00:00.000'), -1);
  assert.strictEqual(timeToMs('invalid'), -1);
});

test('parseSrtBlocks normalizes CRLF, BOM and whitespace-only separator lines with accurate startLine', () => {
  const input =
    '\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\nLine 1\r\n   \r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nLine 2\r\n';
  const { blocks } = parseSrtBlocks(input);
  assert.strictEqual(blocks.length, 2);
  assert.strictEqual(blocks[0].startLine, 1);
  assert.strictEqual(blocks[1].startLine, 6);
});

test('validateSrt passes valid SRT with and without reference SRT', () => {
  const translated = [
    '1',
    '00:00:01,000 --> 00:00:03,500',
    'Hello everyone',
    '',
    '2',
    '00:00:04,000 --> 00:00:07,250',
    'Today we learn about subtitles',
  ].join('\n');

  const withoutRef = validateSrt(translated);
  assert.strictEqual(withoutRef.isValid, true);
  assert.strictEqual(withoutRef.errorCount, 0);
  assert.strictEqual(withoutRef.blockCount, 2);

  const withRef = validateSrt(translated, { refSrt: VALID_REF_SRT });
  assert.strictEqual(withRef.isValid, true);
  assert.strictEqual(withRef.errorCount, 0);
  assert.strictEqual(withRef.refBlockCount, 2);
});

test('validateSrt catches all 6 original rules (short block, bad id, diff, format, logic, overlap)', () => {
  const broken = [
    '1',
    '00:00:01,500 --> 00:00:03,500',
    'Lệch diff so với gốc',
    '',
    'abc',
    '00:00:03,000 --> 00:00:02,000',
    'ID sai, start >= end, overlap với block 1',
    '',
    '3',
    '00:00:05.000 --> 00:00:06,000',
    'Sai dấu phẩy trong timestamp',
    '',
    '4',
    '00:00:07,000 --> 00:00:08,000',
  ].join('\n');

  const report = validateSrt(broken, {
    refSrt: VALID_REF_SRT,
    checkIntegrity: false,
  });

  assert.strictEqual(report.isValid, false);
  const types = new Set(report.errors.map((e) => e.type));
  assert.ok(types.has('diff'));
  assert.ok(types.has('logic'));
  assert.ok(types.has('overlap'));
  assert.ok(types.has('format'));
  assert.strictEqual(report.fixableCount, 1);
  const diffErr = report.errors.find((e) => e.type === 'diff');
  assert.strictEqual(diffErr?.refData?.timeLine, '00:00:01,000 --> 00:00:03,500');
});

test('validateSrt checks duplicate_id, missing_block, extra_block when checkIntegrity is enabled', () => {
  const corrupted = [
    '1',
    '00:00:01,000 --> 00:00:03,500',
    'Câu 1',
    '',
    '1',
    '00:00:04,000 --> 00:00:05,000',
    'Trùng ID 1',
    '',
    '99',
    '00:00:06,000 --> 00:00:07,000',
    'Thừa block 99',
  ].join('\n');

  const strictReport = validateSrt(corrupted, {
    refSrt: VALID_REF_SRT,
    checkIntegrity: true,
  });
  const types = strictReport.errors.map((e) => e.type);
  assert.ok(types.includes('duplicate_id'));
  assert.ok(types.includes('extra_block'));
  assert.ok(types.includes('missing_block'));
  const missingErr = strictReport.errors.find((e) => e.type === 'missing_block');
  assert.strictEqual(missingErr?.blockId, '2');
  assert.strictEqual(missingErr?.refData?.textLines, 'Hôm nay chúng ta học về phụ đề');

  const relaxedReport = validateSrt(corrupted, {
    refSrt: VALID_REF_SRT,
    checkIntegrity: false,
  });
  const relaxedTypes = relaxedReport.errors.map((e) => e.type);
  assert.strictEqual(relaxedTypes.includes('duplicate_id'), false);
  assert.strictEqual(relaxedTypes.includes('extra_block'), false);
  assert.strictEqual(relaxedTypes.includes('missing_block'), false);
});

test('applySrtRefFix repairs single block or all blocks and keeps translated text intact', () => {
  const shifted = [
    '1',
    '00:00:00,500 --> 00:00:03,900',
    'Hello everyone (keep this text)',
    '',
    '2',
    '00:00:04,999 --> 00:00:08,000',
    'Second line translated',
  ].join('\n');

  const singleFix = applySrtRefFix(shifted, VALID_REF_SRT, { blockId: '1' });
  assert.strictEqual(singleFix.fixedCount, 1);
  assert.deepStrictEqual(singleFix.fixedBlockIds, ['1']);
  const afterSingle = validateSrt(singleFix.fixedSrt, { refSrt: VALID_REF_SRT });
  assert.strictEqual(afterSingle.errorCount, 1);
  assert.strictEqual(afterSingle.errors[0].blockId, '2');

  const fullFix = applySrtRefFix(shifted, VALID_REF_SRT);
  assert.strictEqual(fullFix.fixedCount, 2);
  assert.ok(fullFix.fixedSrt.includes('Hello everyone (keep this text)'));
  assert.ok(fullFix.fixedSrt.includes('Second line translated'));
  const afterFull = validateSrt(fullFix.fixedSrt, { refSrt: VALID_REF_SRT });
  assert.strictEqual(afterFull.isValid, true);
  assert.strictEqual(afterFull.errorCount, 0);
});
