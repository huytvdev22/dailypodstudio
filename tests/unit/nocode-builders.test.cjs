// tests/unit/nocode-builders.test.cjs
// Kiểm chứng round-trip No-code Schema Builder, Evaluate Visual Builder và Condition Visual Builder
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const noCodeUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/noCodeBuilders.ts'),
  ).href;
  const codeSyntaxUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/codeSyntax.ts'),
  ).href;

  const {
    parseSimpleSchemaFields,
    buildJsonSchemaFromSimpleFields,
    buildEvaluateExpressionFromVisual,
    parseEvaluateVisualFromExpression,
    buildConditionExpressionFromVisual,
    extractObjectKeysFromSample,
  } = await import(noCodeUrl);

  const { validateCodeSyntax, evaluateSyntaxDryRun } = await import(codeSyntaxUrl);

  console.log('🧪 Bắt đầu Unit Test cho No-code Visual Builders...');

  // 1. Scenario Schema Builder round-trip
  const fields = [
    { key: 'prompt_1', kind: 'string' },
    { key: 'prompt_2', kind: 'string' },
    { key: 'prompts', kind: 'array-string' },
    { key: 'total', kind: 'number' },
    { key: 'ok', kind: 'boolean' },
  ];
  const schemaText = buildJsonSchemaFromSimpleFields(fields);
  const parsedBack = parseSimpleSchemaFields(schemaText);
  assert.deepStrictEqual(parsedBack, fields);

  // Tương thích object mẫu đơn giản { prompt_1: "", ... }
  const simpleObjParsed = parseSimpleSchemaFields('{"prompt_1":"","prompt_2":""}');
  assert.deepStrictEqual(simpleObjParsed, [
    { key: 'prompt_1', kind: 'string' },
    { key: 'prompt_2', kind: 'string' },
  ]);

  // 2. Evaluate Visual Builder: gom 3 trường thành mảng và parse ngược
  const pickArrExpr = buildEvaluateExpressionFromVisual({
    op: 'pick-array',
    fields: ['prompt_1', 'prompt_2', 'prompt_3'],
    singleField: 'prompt_1',
    delimiter: 'newline',
  });
  assert.strictEqual(validateCodeSyntax(pickArrExpr, 'js-expression').valid, true);
  const dryArr = evaluateSyntaxDryRun(pickArrExpr, 'js-expression', {
    data: JSON.stringify({ prompt_1: 'A', prompt_2: 'B', prompt_3: 'C' }),
  });
  assert.strictEqual(dryArr.ok, true);
  assert.deepStrictEqual(dryArr.value, ['A', 'B', 'C']);

  const reparsedEval = parseEvaluateVisualFromExpression(pickArrExpr);
  assert.strictEqual(reparsedEval?.op, 'pick-array');
  assert.deepStrictEqual(reparsedEval?.fields, ['prompt_1', 'prompt_2', 'prompt_3']);

  // Cũng đọc ngược được expression dot-notation từ flow demo cũ
  const legacyPickExpr =
    "((obj) => [obj.prompt_1, obj.prompt_2, obj.prompt_3].filter(Boolean))(typeof data === 'string' ? JSON.parse(data) : (data || {}))";
  const reparsedLegacy = parseEvaluateVisualFromExpression(legacyPickExpr);
  assert.strictEqual(reparsedLegacy?.op, 'pick-array');
  assert.deepStrictEqual(reparsedLegacy?.fields, ['prompt_1', 'prompt_2', 'prompt_3']);

  // 3. Condition Visual Builder
  const condExpr = buildConditionExpressionFromVisual({
    target: 'data.status',
    op: 'equals',
    compareValue: 'ready',
  });
  assert.strictEqual(validateCodeSyntax(condExpr, 'js-expression').valid, true);
  const dryCondTrue = evaluateSyntaxDryRun(condExpr, 'js-expression', {
    data: { status: 'ready' },
  });
  assert.strictEqual(dryCondTrue.ok, true);
  assert.strictEqual(dryCondTrue.value, true);

  // 4. Trích key từ sampleData (cả JSON string lẫn object)
  assert.deepStrictEqual(
    extractObjectKeysFromSample('{"prompt_1":"x","prompt_2":"y"}'),
    ['prompt_1', 'prompt_2'],
  );

  console.log('✅ No-code Visual Builders: Tất cả test case đều đạt.');
}

run().catch((err) => {
  console.error('❌ No-code Builders test failed:', err);
  process.exit(1);
});
