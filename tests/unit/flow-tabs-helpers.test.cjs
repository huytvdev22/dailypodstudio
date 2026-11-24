// tests/unit/flow-tabs-helpers.test.cjs
// Kiểm chứng chuẩn hoá tên inline rename, điều hướng bàn phím tablist và nhãn trạng thái runtime
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/flowTabHelpers.ts'),
  ).href;
  const {
    MAX_FLOW_TAB_NAME_LENGTH,
    normalizeFlowTabName,
    resolveNextTabFocusIndex,
    getRuntimeStatusMeta,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho Flow Tab Helpers...');

  // 1. normalizeFlowTabName
  assert.strictEqual(normalizeFlowTabName('   ', 'Flow 1'), null);
  assert.strictEqual(normalizeFlowTabName('  Flow 1  ', 'Flow 1'), null);
  assert.strictEqual(
    normalizeFlowTabName('  Dịch   SRT  (VN)  ', 'Flow 1'),
    'Dịch SRT (VN)',
  );
  const longName = 'A'.repeat(MAX_FLOW_TAB_NAME_LENGTH + 25);
  assert.strictEqual(
    normalizeFlowTabName(longName, 'Flow 1').length,
    MAX_FLOW_TAB_NAME_LENGTH,
  );

  // 2. resolveNextTabFocusIndex
  assert.strictEqual(resolveNextTabFocusIndex(0, 1, 'ArrowRight'), null);
  assert.strictEqual(resolveNextTabFocusIndex(0, 4, 'ArrowRight'), 1);
  assert.strictEqual(resolveNextTabFocusIndex(3, 4, 'ArrowRight'), 0);
  assert.strictEqual(resolveNextTabFocusIndex(0, 4, 'ArrowLeft'), 3);
  assert.strictEqual(resolveNextTabFocusIndex(2, 4, 'Home'), 0);
  assert.strictEqual(resolveNextTabFocusIndex(1, 4, 'End'), 3);
  assert.strictEqual(resolveNextTabFocusIndex(1, 4, 'Tab'), null);

  // 3. getRuntimeStatusMeta
  assert.deepStrictEqual(getRuntimeStatusMeta('running'), {
    label: 'Đang chạy',
    tone: 'accent',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('completed'), {
    label: 'Hoàn tất',
    tone: 'success',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('failed'), {
    label: 'Lỗi',
    tone: 'danger',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('waiting_user'), {
    label: 'Chờ duyệt',
    tone: 'warning',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('cancelled'), {
    label: 'Đã huỷ',
    tone: 'neutral',
  });

  console.log('✅ Flow Tab Helpers: Tất cả test case đều đạt.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
