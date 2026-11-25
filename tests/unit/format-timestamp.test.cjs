// tests/unit/format-timestamp.test.cjs
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/formatTimestamp.ts'),
  ).href;
  const {
    parseTimestampMs,
    compareUpdatedAtDesc,
    formatCompactUpdatedAt,
    formatFullDateTime,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho Format Timestamp Helpers...');

  assert.strictEqual(parseTimestampMs(null), null);
  assert.strictEqual(parseTimestampMs('   '), null);
  assert.strictEqual(parseTimestampMs('not-a-date'), null);
  assert.ok(Number.isFinite(parseTimestampMs('2026-11-25T07:00:00.000Z')));

  const nowMs = Date.parse('2026-11-25T10:00:00.000Z');

  assert.strictEqual(
    formatCompactUpdatedAt('2026-11-25T09:59:30.000Z', nowMs).label,
    'Vừa xong',
  );
  assert.strictEqual(
    formatCompactUpdatedAt('2026-11-25T09:42:00.000Z', nowMs).label,
    '18 phút trước',
  );
  assert.strictEqual(
    formatCompactUpdatedAt('2026-11-25T06:00:00.000Z', nowMs).label,
    '4 giờ trước',
  );

  const twoDaysAgo = formatCompactUpdatedAt('2026-11-23T08:05:00.000Z', nowMs);
  assert.match(twoDaysAgo.label, /^\d{2}\/\d{2} \d{2}:\d{2}$/);
  assert.ok(twoDaysAgo.fullTitle.length > 0);

  const lastYear = formatCompactUpdatedAt('2025-10-09T08:05:00.000Z', nowMs);
  assert.match(lastYear.label, /^\d{2}\/\d{2}\/2025$/);

  assert.strictEqual(formatCompactUpdatedAt(undefined, nowMs).label, '');
  assert.ok(formatFullDateTime('2026-11-25T06:00:00.000Z').length > 0);

  // Sort mới nhất lên đầu, thiếu timestamp đẩy về cuối
  const items = [
    { id: 'empty', updatedAt: null },
    { id: 'older', updatedAt: '2026-11-24T10:00:00.000Z' },
    { id: 'newest', updatedAt: '2026-11-25T09:00:00.000Z' },
    { id: 'invalid', updatedAt: 'bad' },
  ];
  items.sort((a, b) => compareUpdatedAtDesc(a.updatedAt, b.updatedAt));
  assert.deepStrictEqual(
    items.map((i) => i.id),
    ['newest', 'older', 'empty', 'invalid'],
  );

  console.log('✅ Format Timestamp Helpers test PASS!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
