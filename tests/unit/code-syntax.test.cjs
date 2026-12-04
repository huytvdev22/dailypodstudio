// tests/unit/code-syntax.test.cjs
// Kiểm chứng tokenize, validate cú pháp, gợi ý ngữ cảnh và chạy thử mẫu cho CodeEditorField
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/codeSyntax.ts'),
  ).href;
  const {
    tokenizeCode,
    validateCodeSyntax,
    buildContextCompletions,
    evaluateSyntaxDryRun,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho Code Syntax Utils...');

  // 1. Tokenize bảo toàn chính xác từng ký tự gốc (zero-drift overlay)
  const samples = [
    { mode: 'js-expression', code: "((obj) => [obj.prompt_1, data.length])(typeof data === 'string' ? JSON.parse(data) : {}) // note" },
    { mode: 'json', code: '{\n  "prompt_1": "hello",\n  "count": 3,\n  "ok": true\n}' },
    { mode: 'template', code: 'Chủ đề {{vars.topic}} - cảnh {{index}}!' },
  ];
  for (const s of samples) {
    const tokens = tokenizeCode(s.code, s.mode);
    assert.strictEqual(
      tokens.map((t) => t.text).join(''),
      s.code,
      `Token join phải trùng khít chuỗi gốc (${s.mode})`,
    );
  }

  // 2. Validate JS Expression
  assert.strictEqual(
    validateCodeSyntax('[data.prompt_1, data.prompt_2]', 'js-expression').valid,
    true,
  );
  const arrowCheck = validateCodeSyntax(
    "((obj) => [obj.prompt_1, obj.prompt_2, obj.prompt_3].filter(Boolean))(typeof data === 'string' ? JSON.parse(data) : (data || {}))",
    'js-expression',
  );
  assert.strictEqual(arrowCheck.valid, true);
  assert.strictEqual(arrowCheck.warning, null);

  const missingParen = validateCodeSyntax('[data.prompt_1, (1 + 2', 'js-expression');
  assert.strictEqual(missingParen.valid, false);
  assert.ok(missingParen.error.includes('Thiếu dấu đóng'));

  const semicolonErr = validateCodeSyntax('data.length > 0;', 'js-expression');
  assert.strictEqual(semicolonErr.valid, false);
  assert.ok(semicolonErr.error.includes('";"'));

  const unknownVar = validateCodeSyntax('fooBar + data.x', 'js-expression');
  assert.strictEqual(unknownVar.valid, true);
  assert.ok(unknownVar.warning && unknownVar.warning.includes('fooBar'));

  // 3. Validate JSON & Template
  assert.strictEqual(
    validateCodeSyntax('{"a": 1, "b": true}', 'json').valid,
    true,
  );
  const badJson = validateCodeSyntax('{\n  "a": 1,\n}', 'json');
  assert.strictEqual(badJson.valid, false);
  assert.ok(badJson.error.includes('JSON'));

  assert.strictEqual(
    validateCodeSyntax('Xin chào {{vars.topic}}', 'template').valid,
    true,
  );
  const badTpl = validateCodeSyntax('Xin chào {{vars.topic', 'template');
  assert.strictEqual(badTpl.valid, false);
  assert.ok(badTpl.error.includes('}}'));

  // 4. Build context completions từ sampleData & flowVariables
  const jsCompletions = buildContextCompletions({
    mode: 'js-expression',
    sampleData: { prompt_1: 'a', prompt_2: 'b', prompt_3: 'c' },
    flowVariables: [{ name: 'topic', preview: 'AI' }],
  });
  const labels = jsCompletions.map((c) => c.label);
  assert.ok(labels.includes('data.prompt_1'));
  assert.ok(labels.includes('data.prompt_2'));
  assert.ok(labels.includes('vars.topic'));

  const tplCompletions = buildContextCompletions({
    mode: 'template',
    sampleData: { prompt_1: 'a' },
    flowVariables: [{ name: 'topic' }],
  });
  const tplLabels = tplCompletions.map((c) => c.label);
  assert.ok(tplLabels.includes('{{data.prompt_1}}'));
  assert.ok(tplLabels.includes('{{vars.topic}}'));

  // 5. Dry-run preview an toàn
  const dry = evaluateSyntaxDryRun(
    '[data.prompt_1, data.prompt_2]',
    'js-expression',
    { data: { prompt_1: 'Cảnh 1', prompt_2: 'Cảnh 2' } },
  );
  assert.strictEqual(dry.ok, true);
  assert.deepStrictEqual(dry.value, ['Cảnh 1', 'Cảnh 2']);

  // 6. Chuyển JSON sang bảng (jsonTable)
  const jsonTableModUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/jsonTable.ts'),
  ).href;
  const { buildJsonTableModel } = await import(jsonTableModUrl);

  const arrTable = buildJsonTableModel([
    { speaker: 'A', text: 'Xin chào', meta: { sec: 2 } },
    { speaker: 'B', text: 'Tạm biệt', note: 'end' },
  ]);
  assert.strictEqual(arrTable.kind, 'object-array');
  assert.deepStrictEqual(arrTable.columns, ['#', 'speaker', 'text', 'meta', 'note']);
  assert.strictEqual(arrTable.rows.length, 2);
  assert.strictEqual(arrTable.rows[0].cells.meta.displayText, '{1 trường}');
  assert.strictEqual(arrTable.rows[0].cells.note.displayText, '—');

  const filteredTable = buildJsonTableModel(
    [
      { speaker: 'A', text: 'Xin chào' },
      { speaker: 'B', text: 'Tạm biệt' },
    ],
    'tạm',
  );
  assert.strictEqual(filteredTable.rows.length, 1);
  assert.strictEqual(filteredTable.rows[0].cells.speaker.displayText, 'B');

  const objTable = buildJsonTableModel({ title: 'Tập 1', duration: 120 });
  assert.strictEqual(objTable.kind, 'object');
  assert.deepStrictEqual(objTable.columns, ['Trường', 'Giá trị']);
  assert.strictEqual(objTable.rows.length, 2);
  assert.strictEqual(objTable.rows[1].cells['Giá trị'].kind, 'number');

  const primTable = buildJsonTableModel(['một', 'hai']);
  assert.strictEqual(primTable.kind, 'primitive-array');
  assert.deepStrictEqual(primTable.columns, ['#', 'Giá trị']);
  assert.strictEqual(primTable.rows[1].cells['Giá trị'].displayText, 'hai');

  console.log('✅ Code Syntax Utils & JSON Table: Tất cả test case đều đạt.');
}

run().catch((err) => {
  console.error('❌ Code Syntax test failed:', err);
  process.exit(1);
});
