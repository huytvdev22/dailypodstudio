// tests/unit/datetime-binding.test.cjs
// Kiểm chứng parse/format Date & Time cho cả ngày cố định (Date Picker) và lúc chạy Flow
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  resolveDateTimeBindingValue,
  resolveUnifiedFieldBinding,
} = require('../../electron/workflow-graph/block-io-registry.cjs');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/scenarioVariableBindings.ts'),
  ).href;
  const {
    parseDateTimeInputValue,
    formatDateTimePreset,
    toDatePickerInputValue,
    resolveDateTimeBindingPreview,
    resolveDateTimePickerInputType,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho Date/Time Binding...');

  // 1. Parse YYYY-MM-DD theo local timezone (không bị lệch ngày do UTC)
  {
    const parsed = parseDateTimeInputValue('2026-12-05');
    assert(parsed instanceof Date);
    assert.strictEqual(parsed.getFullYear(), 2026);
    assert.strictEqual(parsed.getMonth(), 11);
    assert.strictEqual(parsed.getDate(), 5);
    assert.strictEqual(formatDateTimePreset('DD/MM/YYYY', parsed), '05/12/2026');
    assert.strictEqual(formatDateTimePreset('YYYY-MM-DD', parsed), '2026-12-05');
  }

  // 2. Parse YYYY-MM-DDTHH:mm và HH:mm
  {
    const dt = parseDateTimeInputValue('2026-12-05T14:35');
    assert(dt instanceof Date);
    assert.strictEqual(formatDateTimePreset('DD/MM/YYYY HH:mm', dt), '05/12/2026 14:35');
    assert.strictEqual(toDatePickerInputValue('2026-12-05T14:35', 'DD/MM/YYYY'), '2026-12-05');
    assert.strictEqual(toDatePickerInputValue('2026-12-05T14:35', 'HH:mm'), '14:35');
    assert.strictEqual(
      toDatePickerInputValue('2026-12-05', 'DD/MM/YYYY HH:mm'),
      '2026-12-05T00:00',
    );
  }

  // 3. Input type tự động khớp format
  assert.strictEqual(resolveDateTimePickerInputType('DD/MM/YYYY'), 'date');
  assert.strictEqual(resolveDateTimePickerInputType('YYYY-MM-DD'), 'date');
  assert.strictEqual(resolveDateTimePickerInputType('HH:mm'), 'time');
  assert.strictEqual(
    resolveDateTimePickerInputType('DD/MM/YYYY HH:mm'),
    'datetime-local',
  );
  assert.strictEqual(resolveDateTimePickerInputType('ISO'), 'datetime-local');

  // 4. Preview phân biệt cố định vs lúc chạy
  {
    const fixed = resolveDateTimeBindingPreview({
      value: '2026-12-05',
      dateFormat: 'DD/MM/YYYY',
    });
    assert.strictEqual(fixed.isFixed, true);
    assert.strictEqual(fixed.formattedText, '05/12/2026');

    const dynamic = resolveDateTimeBindingPreview(
      { dateFormat: 'YYYY-MM-DD' },
      new Date(2026, 0, 9, 8, 5, 0),
    );
    assert.strictEqual(dynamic.isFixed, false);
    assert.strictEqual(dynamic.formattedText, '2026-01-09');
  }

  // 5. Backend engine (block-io-registry.cjs) giải quyết đúng cả cố định & lúc chạy
  {
    assert.strictEqual(
      resolveDateTimeBindingValue({
        mode: 'datetime',
        value: '2026-12-25',
        dateFormat: 'DD/MM/YYYY',
      }),
      '25/12/2026',
    );
    assert.strictEqual(
      resolveDateTimeBindingValue({
        mode: 'datetime',
        value: '2026-12-25T09:15',
        dateFormat: 'DD/MM/YYYY HH:mm',
      }),
      '25/12/2026 09:15',
    );

    const resolvedFixed = resolveUnifiedFieldBinding(
      { mode: 'datetime', value: '2026-12-25', dateFormat: 'YYYY-MM-DD' },
      { runtimeState: { variables: {} }, localOutputs: new Map(), scope: {} },
    );
    assert.deepStrictEqual(resolvedFixed, { handled: true, value: '2026-12-25' });

    const resolvedRuntime = resolveUnifiedFieldBinding(
      { mode: 'datetime', dateFormat: 'YYYY-MM-DD' },
      { runtimeState: { variables: {} }, localOutputs: new Map(), scope: {} },
    );
    assert.strictEqual(resolvedRuntime.handled, true);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(resolvedRuntime.value));
  }

  console.log('✅ Tất cả Unit Test cho Date/Time Binding đã PASS!');
}

run().catch((err) => {
  console.error('❌ Test thất bại:', err);
  process.exit(1);
});
