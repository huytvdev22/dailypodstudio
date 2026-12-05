// tests/unit/scenario-output-config.test.cjs
// Kiểm chứng cấu hình outputMode/outputSchemaText tại Scenario Library và tự động nối yêu cầu JSON vào prompt
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  appendJsonFormatInstructionToPrompt,
  resolveScenarioOutputConfig,
} = require('../../electron/workflow-graph/json-path.cjs');
const {
  WorkflowScenarioRunner,
} = require('../../electron/task-executors/scenario-runner/workflow-scenario-runner.cjs');
const {
  ScenarioLibraryService,
} = require('../../electron/scenario-library-service.cjs');

async function run() {
  console.log('🧪 Bắt đầu Unit Test cho Scenario Output Config & JSON Prompt Injection...');

  // 1. resolveScenarioOutputConfig ở backend & frontend đồng bộ
  const frontendBindingsUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/scenarioVariableBindings.ts'),
  ).href;
  const { resolveScenarioOutputConfig: resolveUiScenarioOutputConfig } =
    await import(frontendBindingsUrl);

  for (const resolver of [
    resolveScenarioOutputConfig,
    resolveUiScenarioOutputConfig,
  ]) {
    // Kịch bản cũ chưa đặt outputMode -> fallback về nodeData để Flow cũ không vỡ
    assert.deepStrictEqual(
      resolver(
        { id: 'sc-legacy', title: 'Old', prompt: 'Hi' },
        { outputMode: 'json', outputSchemaText: '{"a":1}' },
      ),
      { outputMode: 'json', outputSchemaText: '{"a":1}' },
    );

    // Kịch bản mới đã cấu hình tại Scenario Library -> ưu tiên tuyệt đối Scenario Library
    assert.deepStrictEqual(
      resolver(
        {
          id: 'sc-new',
          title: 'New',
          prompt: 'Hi',
          outputMode: 'json',
          outputSchemaText: '{"title":"string"}',
        },
        { outputMode: 'text', outputSchemaText: '' },
      ),
      { outputMode: 'json', outputSchemaText: '{"title":"string"}' },
    );

    // Kịch bản đã cấu hình lại thành 'text' -> thắng nodeData 'json' cũ
    assert.deepStrictEqual(
      resolver(
        { id: 'sc-text', title: 'Text', prompt: 'Hi', outputMode: 'text', outputSchemaText: '' },
        { outputMode: 'json', outputSchemaText: '{"old":true}' },
      ),
      { outputMode: 'text', outputSchemaText: '' },
    );
  }

  // 2. appendJsonFormatInstructionToPrompt
  assert.strictEqual(
    appendJsonFormatInstructionToPrompt('Viết kịch bản {{topic}}', 'text', '{"a":1}'),
    'Viết kịch bản {{topic}}',
  );

  // outputMode='json' + JSON Schema chuẩn -> dựng sample JSON trực quan thay vì dán thô schema
  const schemaText = JSON.stringify({
    type: 'object',
    required: ['title', 'tags'],
    properties: {
      title: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
    },
  });
  const withSchemaPrompt = appendJsonFormatInstructionToPrompt(
    'Dịch tiêu đề sau: Hello',
    'json',
    schemaText,
  );
  assert(withSchemaPrompt.includes('JSON đầu ra mong muốn:'));
  assert(withSchemaPrompt.includes('```json'));
  assert(withSchemaPrompt.includes('"title": ""'));
  assert(withSchemaPrompt.includes('"tags": ['));
  assert(!withSchemaPrompt.includes('"properties"'), 'Không dán thô JSON Schema metadata vào prompt');
  assert(
    withSchemaPrompt.includes('không chú thích, mô tả gì thêm, nội dung chỉ chứa JSON'),
  );

  // outputMode='json' nhưng chưa khai báo schema -> vẫn yêu cầu trả trong codeblock JSON
  const jsonOnlyPrompt = appendJsonFormatInstructionToPrompt(
    'Tạo dữ liệu',
    'json',
    '',
  );
  assert(!jsonOnlyPrompt.includes('JSON đầu ra mong muốn:'));
  assert(jsonOnlyPrompt.includes('codeblock (```json ... ```)'));
  assert(jsonOnlyPrompt.includes('chỉ chứa JSON'));

  // 3. WorkflowScenarioRunner thực thi 2 bước: chỉ nối yêu cầu JSON ở bước cuối cùng
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-sc-output-'));
  try {
    const sentPrompts = [];
    const runner = new WorkflowScenarioRunner({
      webGatewayService: {
        runV2Response: async ({ prompt }) => {
          sentPrompts.push(prompt);
          return {
            outputText: '```json\n{"ok":true}\n```',
            conversationKey: 'ck-1',
            conversationId: 'cid-1',
            model: 'mock-model',
          };
        },
      },
      logger: { log() {}, warn() {}, error() {} },
    });

    await runner.runScenario({
      scenario: {
        id: 'sc-2step',
        title: 'Two step JSON',
        outputMode: 'json',
        outputSchemaText: '{"ok": true}',
        questions: [
          { text: 'Bước 1: phân tích {{topic}}' },
          { text: 'Bước 2: tổng hợp kết quả' },
        ],
      },
      projectContext: {
        projectId: 'proj-1',
        projectDirectory: tmpDir,
      },
      values: { topic: 'AI' },
      continueChatSession: false,
      manageGuard: false,
    });

    assert.strictEqual(sentPrompts.length, 2);
    assert.strictEqual(
      sentPrompts[0],
      'Bước 1: phân tích AI',
      'Bước trung gian không bị ép format JSON',
    );
    assert(sentPrompts[1].startsWith('Bước 2: tổng hợp kết quả'));
    assert(sentPrompts[1].includes('JSON đầu ra mong muốn:'));
    assert(sentPrompts[1].includes('"ok": true'));

    // 4. ScenarioLibraryService lưu & cập nhật outputMode/outputSchemaText cục bộ
    const libPath = path.join(tmpDir, 'scenario-library.json');
    let memLib = { scenarios: [], syncedAt: null };
    const service = new ScenarioLibraryService({
      syncManager: {
        scenarioLibraryPath: libPath,
        getLocalScenarioLibrary: () => memLib,
      },
    });
    const created = await service.createScenario({
      title: 'Kịch bản JSON',
      prompt: 'Xin chào {{topic}}',
      outputMode: 'json',
      outputSchemaText: '{"summary":"string"}',
    });
    memLib = created.library;
    assert.strictEqual(created.scenario.outputMode, 'json');
    assert.strictEqual(created.scenario.outputSchemaText, '{"summary":"string"}');

    const updated = await service.updateScenario({
      id: created.scenario.id,
      outputMode: 'text',
      outputSchemaText: '',
    });
    assert.strictEqual(updated.scenario.outputMode, 'text');
    assert.strictEqual(updated.scenario.outputSchemaText, '');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('✅ Tất cả Unit Test cho Scenario Output Config đã PASS!');
}

run().catch((err) => {
  console.error('❌ Test thất bại:', err);
  process.exit(1);
});
