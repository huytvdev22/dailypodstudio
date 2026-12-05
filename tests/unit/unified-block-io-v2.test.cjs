'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const {
  BLOCK_IO_SPECS,
  BRANCHING_OUTPUT_PORTS,
  getBlockOutputSchema,
  getPrimaryOutputValue,
  migrateGraphV1ToV2,
  readValueAtPath,
  resolveUnifiedFieldBinding,
} = require('../../electron/workflow-graph/block-io-registry.cjs');
const {
  BaseWorkflowBlock,
  BlockRegistry,
  defaultBlockRegistry,
} = require('../../electron/workflow-graph/base-block.cjs');
const {
  FLOW_NODE_SPECS,
  FLOW_NODE_TYPES,
  createBlankFlowGraph,
  createDefaultPodcastFlowGraph,
  validateWorkflowGraph,
} = require('../../electron/workflow-graph/graph-schema.cjs');
const {
  GraphWorkflowEngine,
} = require('../../electron/workflow-graph/graph-workflow-engine.cjs');
const { WorkflowService } = require('../../electron/workflow-service.cjs');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const { DurableTaskRunner } = require('../../electron/durable-task-runner.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');
const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const { SpeechGatewayService } = require('../../electron/speech-gateway-service.cjs');
const { ImageGatewayService } = require('../../electron/image-gateway-service.cjs');
const { splitScriptIntoChunks } = require('../../electron/text-chunker.cjs');
const {
  TaskExecutorRegistry,
  WorkflowScenarioRunner,
  registerDefaultTaskExecutors,
} = require('../../electron/task-executors/index.cjs');

async function createV2TestEnv(tempRoot, fetchImpl, extraEngineDeps = {}) {
  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const database = new DurableExecutionDatabase({
    databasePath: path.join(userDataPath, 'workflow-v2.sqlite'),
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();

  const store = new DurableExecutionStore({ database });
  const eventBus = new DomainEventBus({
    logger: { info() {}, warn() {}, error() {} },
  });
  const executionGuard = new AutomationExecutionGuard();
  const projectManager = new ProjectManager(userDataPath);
  const project = projectManager.createProject({
    name: 'Test Unified Block IO V2',
    parentDirectory: projectsDir,
  });
  const projectFileService = new ProjectFileService(projectManager);
  const webGatewayService = new WebGatewayService(userDataPath, {
    fetchImpl,
  });
  const speechService = new SpeechGatewayService({
    webGatewayService,
    userDataPath,
    projectManager,
    projectFileService,
    executionGuard,
    logger: { info() {}, warn() {}, error() {} },
  });
  const imageService = new ImageGatewayService({
    webGatewayService,
    projectManager,
    projectFileService,
    executionGuard,
    logger: { info() {}, warn() {}, error() {} },
  });
  const scenarioRunner = new WorkflowScenarioRunner({
    webGatewayService,
    projectManager,
    projectFileService,
    executionGuard,
    logger: { info() {}, warn() {}, error() {} },
  });

  const registry = registerDefaultTaskExecutors(new TaskExecutorRegistry(), {
    scenarioRunner,
    speechService,
    imageService,
    splitScript: splitScriptIntoChunks,
  });
  const taskRunner = new DurableTaskRunner({
    registry,
    store,
    logger: { info() {}, warn() {}, error() {} },
  });

  const mockScenarios = {
    'scen-json': {
      id: 'scen-json',
      title: 'Scenario JSON Prompt Generator',
      prompt: 'Chủ đề {{topic}} · Tag={{tag}}',
    },
    'scen-explicit': {
      id: 'scen-explicit',
      title: 'Explicit Vars Scenario',
      prompt: 'Topic={{topic}}|Secret={{secret}}',
    },
  };

  const scenarioLibraryService = {
    getScenario(id) {
      if (mockScenarios[id]) return mockScenarios[id];
      throw new Error(`Không tìm thấy scenario ${id}`);
    },
  };

  const graphEngine = new GraphWorkflowEngine({
    store,
    taskRunner,
    executionGuard,
    scenarioLibraryService,
    speechService,
    projectFileService,
    projectManager,
    webGatewayService,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
    ...extraEngineDeps,
  });

  const workflowService = new WorkflowService({
    store,
    graphEngine,
    taskExecutorRegistry: registry,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });

  return {
    database,
    workflowService,
    projectContext: {
      projectId: project.id,
      projectDirectory: project.projectDirectory,
    },
  };
}

test('1. Contract 25 block, BaseWorkflowBlock & Output Schema động', () => {
  const allTypes = Object.values(FLOW_NODE_TYPES);
  assert.strictEqual(allTypes.length, 25);

  for (const type of allTypes) {
    const spec = BLOCK_IO_SPECS[type];
    assert.ok(spec, `Thiếu spec trong BLOCK_IO_SPECS cho ${type}`);
    assert.ok(defaultBlockRegistry.has(type), `Thiếu block trong BlockRegistry cho ${type}`);

    const block = defaultBlockRegistry.get(type);
    assert.ok(block instanceof BaseWorkflowBlock);

    const ports = block.definePorts();
    if (type === FLOW_NODE_TYPES.START) {
      assert.deepStrictEqual(ports.inputs, []);
      assert.deepStrictEqual(ports.outputs, ['out']);
    } else if (type === FLOW_NODE_TYPES.DISPLAY) {
      assert.deepStrictEqual(ports.inputs, ['in']);
      assert.deepStrictEqual(ports.outputs, []);
    } else if (type === FLOW_NODE_TYPES.NOTE) {
      assert.deepStrictEqual(ports.inputs, []);
      assert.deepStrictEqual(ports.outputs, []);
    } else if (BRANCHING_OUTPUT_PORTS[type]) {
      assert.deepStrictEqual(ports.inputs, ['in']);
      assert.strictEqual(ports.outputs.length, 2);
    } else {
      assert.deepStrictEqual(ports.inputs, ['in'], `${type} phải dùng 1 cổng in`);
      assert.deepStrictEqual(ports.outputs, ['out'], `${type} phải dùng 1 cổng out`);
    }

    assert.strictEqual(FLOW_NODE_SPECS[type].inputs.join(','), ports.inputs.join(','));
    assert.strictEqual(FLOW_NODE_SPECS[type].outputs.join(','), ports.outputs.join(','));
  }

  // Output schema động cho Start & JSON Extract
  const startSchema = getBlockOutputSchema({
    type: FLOW_NODE_TYPES.START,
    data: { variables: { topic: 'AI', language: 'vi' } },
  });
  assert.ok(startSchema.some((f) => f.key === 'topic'));
  assert.ok(startSchema.some((f) => f.key === 'language'));

  const extractSchema = getBlockOutputSchema({
    type: FLOW_NODE_TYPES.JSON_EXTRACT,
    data: { extractFields: [{ key: 'thumbPrompt', path: 'prompts.thumb' }] },
  });
  assert.ok(extractSchema.some((f) => f.key === 'thumbPrompt'));

  // BaseWorkflowBlock & BlockRegistry.resolveInputs áp dụng inputBindings + primaryInput fallback
  const customRegistry = new BlockRegistry();
  customRegistry.register(BLOCK_IO_SPECS[FLOW_NODE_TYPES.TEMPLATE]);
  const resolved = customRegistry.resolveNodeInputs(
    {
      type: FLOW_NODE_TYPES.TEMPLATE,
      data: {
        inputBindings: {
          data: { mode: 'ref', nodeId: 'n1', path: 'script.meta.title' },
        },
      },
    },
    { in: 'fallback' },
    {
      runtimeState: {
        nodeOutputs: {
          n1: { script: { meta: { title: 'Tiêu đề từ upstream xa' } } },
        },
        variables: {},
      },
    },
  );
  assert.strictEqual(resolved.data, 'Tiêu đề từ upstream xa');

  // Helper readValueAtPath + resolveUnifiedFieldBinding
  assert.deepStrictEqual(readValueAtPath({ a: [{ b: 42 }] }, 'a[0].b'), {
    found: true,
    value: 42,
  });
  assert.deepStrictEqual(
    resolveUnifiedFieldBinding({ mode: 'boolean', value: 'true' }, {}),
    { handled: true, value: true },
  );

  const blank = createBlankFlowGraph();
  assert.strictEqual(blank.schemaVersion, 2);
  const def = createDefaultPodcastFlowGraph();
  assert.strictEqual(def.schemaVersion, 2);
  assert.ok(def.edges.every((e) => e.targetHandle === 'in'));
});

test('2. migrateGraphV1ToV2 gom dây trùng, giữ 4 block nhánh và bảo toàn mọi binding V1', () => {
  const v1Graph = {
    schemaVersion: 1,
    variables: { topic: 'Lịch sử', count: '3' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { topic: 'Lịch sử', count: '3' } },
      },
      {
        id: 'scen-1',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 200, y: 0 },
        data: {
          label: 'Scenario JSON',
          scenarioId: 'scen-json',
          outputMode: 'json',
          variableBindings: {
            topic: { mode: 'json', path: 'nested.topic' },
          },
        },
      },
      {
        id: 'val-1',
        type: FLOW_NODE_TYPES.SRT_VALIDATE,
        position: { x: 400, y: 0 },
        data: { label: 'Validate SRT' },
      },
      {
        id: 'cond-1',
        type: FLOW_NODE_TYPES.CONDITION,
        position: { x: 600, y: 0 },
        data: { label: 'If', expression: 'Boolean(data)' },
      },
      {
        id: 'img-1',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 800, y: 0 },
        data: { label: 'Gen Image' },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1000, y: 0 },
        data: { label: 'Display' },
      },
    ],
    edges: [
      // 2 dây từ Start vào Scenario: trigger->trigger & variables->var:topic
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'start-1', sourceHandle: 'variables', target: 'scen-1', targetHandle: 'var:topic' },
      // dây phụ từ Validate SRT port `report` (bị bỏ ở V2) -> Image prompt
      { id: 'e3', source: 'scen-1', sourceHandle: 'script', target: 'val-1', targetHandle: 'srt' },
      { id: 'e4', source: 'val-1', sourceHandle: 'report', target: 'cond-1', targetHandle: 'data' },
      { id: 'e5', source: 'cond-1', sourceHandle: 'true', target: 'img-1', targetHandle: 'prompt' },
      { id: 'e6', source: 'scen-1', sourceHandle: 'conversationKey', target: 'img-1', targetHandle: 'conversationKey' },
      { id: 'e7', source: 'img-1', sourceHandle: 'image', target: 'disp-1', targetHandle: 'data' },
    ],
  };

  const v1Check = validateWorkflowGraph(v1Graph);
  assert.strictEqual(v1Check.valid, true, v1Check.errors.join('; '));

  const v2 = migrateGraphV1ToV2(v1Graph);
  assert.strictEqual(v2.schemaVersion, 2);

  // Start -> Scenario chỉ còn đúng 1 dây `out -> in`, không còn dây song song thừa
  const startToScenEdges = v2.edges.filter(
    (e) => e.source === 'start-1' && e.target === 'scen-1',
  );
  assert.strictEqual(startToScenEdges.length, 1);
  assert.strictEqual(startToScenEdges[0].sourceHandle, 'out');
  assert.strictEqual(startToScenEdges[0].targetHandle, 'in');

  // Binding `var:topic` với `json` path được gộp chuẩn sang `mode: 'ref'`
  const scenNode = v2.nodes.find((n) => n.id === 'scen-1');
  assert.deepStrictEqual(scenNode.data.variableBindings.topic, {
    mode: 'ref',
    nodeId: 'start-1',
    path: 'variables.nested.topic',
  });

  // Cổng `report` cũ trên Validate SRT được gom sang nhánh `valid` và lưu rõ `inputBindings.data`
  const valToCond = v2.edges.find(
    (e) => e.source === 'val-1' && e.target === 'cond-1',
  );
  assert.strictEqual(valToCond.sourceHandle, 'valid');
  assert.strictEqual(valToCond.targetHandle, 'in');
  const condNode = v2.nodes.find((n) => n.id === 'cond-1');
  assert.deepStrictEqual(condNode.data.inputBindings.data, {
    mode: 'ref',
    nodeId: 'val-1',
    path: 'report',
  });

  // Condition vẫn giữ nhánh `true`
  const condToImg = v2.edges.find(
    (e) => e.source === 'cond-1' && e.target === 'img-1',
  );
  assert.strictEqual(condToImg.sourceHandle, 'true');
  assert.strictEqual(condToImg.targetHandle, 'in');

  // Image Generate giữ binding conversationKey từ Scenario
  const imgNode = v2.nodes.find((n) => n.id === 'img-1');
  assert.deepStrictEqual(imgNode.data.inputBindings.conversationKey, {
    mode: 'ref',
    nodeId: 'scen-1',
    path: 'conversationKey',
  });

  const v2Check = validateWorkflowGraph(v2);
  assert.strictEqual(v2Check.valid, true, v2Check.errors.join('; '));
});

test('3. Engine thực thi Graph V2: inputBindings tường minh, nhảy cóc ref upstream, ForEach Collect & Control Flow', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-unified-v2-'));

  const promptsSent = [];
  const fetchMock = async (url, options = {}) => {
    if (url.endsWith('/v2/responses')) {
      const body = JSON.parse(options.body || '{}');
      promptsSent.push(body.prompt);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-v2-1',
            conversation_key: 'conv-v2-1',
            output_text: JSON.stringify({
              meta: { title: 'Giáng Sinh Tuyết Rơi' },
              prompts: ['Prompt A', 'Prompt B'],
            }),
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createV2TestEnv(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graphV2 = {
    schemaVersion: 2,
    variables: { topic: 'Táo Bình An', tag: 'CDP' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: { topic: 'Táo Bình An', tag: 'CDP' } },
      },
      {
        id: 'scen-1',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 220, y: 100 },
        data: {
          label: '1. Sinh JSON',
          scenarioId: 'scen-json',
          outputMode: 'json',
          variableBindings: {
            topic: { mode: 'ref', nodeId: 'start-1', path: 'topic' },
            tag: { mode: 'ref', nodeId: 'start-1', path: 'variables.tag' },
          },
        },
      },
      {
        id: 'eval-list',
        type: FLOW_NODE_TYPES.EVALUATE,
        position: { x: 440, y: 100 },
        data: {
          label: 'Tách mảng prompts',
          expression: 'Array.isArray(data) ? data : []',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'scen-1', path: 'script.prompts' },
          },
        },
      },
      {
        id: 'cond-1',
        type: FLOW_NODE_TYPES.CONDITION,
        position: { x: 660, y: 100 },
        data: {
          label: 'Có phần tử?',
          expression: 'Array.isArray(data) && data.length > 0',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'eval-list', path: 'result' },
          },
        },
      },
      {
        id: 'fe-1',
        type: FLOW_NODE_TYPES.FOR_EACH,
        position: { x: 880, y: 50 },
        data: {
          label: 'Lặp prompts',
          concurrency: 1,
          inputBindings: {
            items: { mode: 'ref', nodeId: 'cond-1', path: 'true' },
          },
        },
      },
      {
        id: 'tpl-item',
        type: FLOW_NODE_TYPES.TEMPLATE,
        position: { x: 1100, y: 50 },
        data: {
          label: 'Format item kèm tiêu đề từ Scenario',
          // Lấy trực tiếp title từ node upstream `scen-1` (nhảy cóc qua Eval/Cond/ForEach!)
          template: '{{input.titlePrefix}} #{{index}}: {{item}}',
          inputBindings: {
            titlePrefix: {
              mode: 'ref',
              nodeId: 'scen-1',
              path: 'script.meta.title',
            },
          },
        },
      },
      {
        id: 'collect-1',
        type: FLOW_NODE_TYPES.COLLECT,
        position: { x: 1320, y: 50 },
        data: {
          label: 'Gom',
          inputBindings: {
            item: { mode: 'ref', nodeId: 'tpl-item', path: 'text' },
          },
        },
      },
      {
        id: 'hr-1',
        type: FLOW_NODE_TYPES.HUMAN_REVIEW,
        position: { x: 1540, y: 50 },
        data: {
          label: 'Duyệt cuối',
          title: 'Duyệt danh sách',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'collect-1', path: 'list' },
          },
        },
      },
      {
        id: 'disp-approved',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1760, y: 0 },
        data: {
          label: 'Hiển thị đã duyệt',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'hr-1', path: 'approved' },
          },
        },
      },
      {
        id: 'disp-empty',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 880, y: 240 },
        data: {
          label: 'Rỗng',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'cond-1', path: 'false' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-1', targetHandle: 'in' },
      { id: 'e2', source: 'scen-1', sourceHandle: 'out', target: 'eval-list', targetHandle: 'in' },
      { id: 'e3', source: 'eval-list', sourceHandle: 'out', target: 'cond-1', targetHandle: 'in' },
      { id: 'e4', source: 'cond-1', sourceHandle: 'true', target: 'fe-1', targetHandle: 'in' },
      { id: 'e5', source: 'cond-1', sourceHandle: 'false', target: 'disp-empty', targetHandle: 'in' },
      { id: 'e6', source: 'fe-1', sourceHandle: 'item', target: 'tpl-item', targetHandle: 'in' },
      { id: 'e7', source: 'tpl-item', sourceHandle: 'out', target: 'collect-1', targetHandle: 'in' },
      { id: 'e8', source: 'collect-1', sourceHandle: 'out', target: 'hr-1', targetHandle: 'in' },
      { id: 'e9', source: 'hr-1', sourceHandle: 'approved', target: 'disp-approved', targetHandle: 'in' },
    ],
  };

  assert.strictEqual(validateWorkflowGraph(graphV2).valid, true);

  const waitingState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: graphV2,
    awaitCompletion: true,
  });

  assert.strictEqual(waitingState.instance.status, 'waiting');
  assert.strictEqual(promptsSent[0], 'Chủ đề Táo Bình An · Tag=CDP');
  // Nhánh false của Condition không được chạy
  assert.strictEqual(waitingState.displayOutputs['disp-empty'], undefined);

  const reviewTask = waitingState.waitingTasks[0];
  assert.deepStrictEqual(reviewTask.metadata.data, [
    'Giáng Sinh Tuyết Rơi #0: Prompt A',
    'Giáng Sinh Tuyết Rơi #1: Prompt B',
  ]);

  const completed = await env.workflowService.completeUserTask({
    instanceId: waitingState.instance.instanceId,
    nodeId: 'hr-1',
    decision: 'approve',
    awaitCompletion: true,
  });

  assert.strictEqual(completed.instance.status, 'completed');
  assert.deepStrictEqual(completed.displayOutputs['disp-approved']?.data, [
    'Giáng Sinh Tuyết Rơi #0: Prompt A',
    'Giáng Sinh Tuyết Rơi #1: Prompt B',
  ]);
});

test('4. Nhiều nhánh nối vào cùng 1 cổng `in` dùng inputBindings chính xác + __loop__ trong ForEach', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-unified-v2-multi-'));

  const env = await createV2TestEnv(tempRoot, async () => {
    throw new Error('Không gọi gateway ở test thuần logic');
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 2,
    variables: { prefix: 'Podcast' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: { prefix: 'Podcast' } },
      },
      {
        id: 'tpl-a',
        type: FLOW_NODE_TYPES.TEMPLATE,
        position: { x: 200, y: 20 },
        data: { label: 'Nhánh A', template: 'A={{vars.prefix}}' },
      },
      {
        id: 'tpl-b',
        type: FLOW_NODE_TYPES.TEMPLATE,
        position: { x: 200, y: 180 },
        data: { label: 'Nhánh B', template: 'B-Done' },
      },
      {
        id: 'write-1',
        type: FLOW_NODE_TYPES.FILE_WRITE,
        position: { x: 450, y: 100 },
        data: {
          label: 'Ghi gộp 2 nhánh',
          // Dù cả tpl-a và tpl-b cùng nối vào cổng `in`, Write File chỉ định rõ từng trường
          inputBindings: {
            content: { mode: 'ref', nodeId: 'tpl-a', path: 'text' },
            path: { mode: 'string', value: 'notes/merged.txt' },
          },
        },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 700, y: 100 },
        data: {
          label: 'Lấy output từ nhánh B bất chấp dây từ write-1',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'tpl-b', path: 'text' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'tpl-a', targetHandle: 'in' },
      { id: 'e2', source: 'start-1', sourceHandle: 'out', target: 'tpl-b', targetHandle: 'in' },
      { id: 'e3', source: 'tpl-a', sourceHandle: 'out', target: 'write-1', targetHandle: 'in' },
      { id: 'e4', source: 'tpl-b', sourceHandle: 'out', target: 'write-1', targetHandle: 'in' },
      { id: 'e5', source: 'write-1', sourceHandle: 'out', target: 'disp-1', targetHandle: 'in' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  const writtenPath = path.join(
    env.projectContext.projectDirectory,
    'notes',
    'merged.txt',
  );
  assert.strictEqual(fs.readFileSync(writtenPath, 'utf8'), 'A=Podcast');
  assert.strictEqual(state.displayOutputs['disp-1']?.data, 'B-Done');
});

test('5. Graph V2 tường minh 100%: Scenario để trống biến không lấy ngầm Start.variables', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-unified-v2-explicit-'));

  const promptsSent = [];
  const fetchMock = async (url, options = {}) => {
    if (url.endsWith('/v2/responses')) {
      const body = JSON.parse(options.body || '{}');
      promptsSent.push(body.prompt);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-v2-explicit',
            conversation_key: 'conv-v2-explicit',
            output_text: 'SCENARIO_EXPLICIT_OK',
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createV2TestEnv(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 2,
    variables: { topic: 'Podcast Explicit', secret: 'SHOULD_NOT_LEAK' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: {
          label: 'Start',
          variables: { topic: 'Podcast Explicit', secret: 'SHOULD_NOT_LEAK' },
        },
      },
      {
        id: 'scen-1',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 240, y: 100 },
        data: {
          label: '1. Scenario để trống secret',
          scenarioId: 'scen-explicit',
          variableBindings: {
            topic: { mode: 'ref', nodeId: 'start-1', path: 'variables.topic' },
          },
        },
      },
      {
        id: 'disp-explicit',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 520, y: 180 },
        data: {
          label: 'Display có inputBindings tường minh',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'scen-1', path: 'script' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-1', targetHandle: 'in' },
      { id: 'e2', source: 'scen-1', sourceHandle: 'out', target: 'disp-explicit', targetHandle: 'in' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  // Biến secret để trống tuyệt đối không được lấy ngầm từ Start.variables
  assert.strictEqual(promptsSent[0], 'Topic=Podcast Explicit|Secret=');
  assert.strictEqual(
    state.displayOutputs['disp-explicit']?.data,
    'SCENARIO_EXPLICIT_OK',
  );
});

test('6. Compile-time Validation Graph V2: cho lưu draft, chặn trước khi chạy/publish/retry & bắt ref hỏng', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-unified-v2-compile-'));

  const env = await createV2TestEnv(tempRoot, async () => {
    throw new Error('Không được chạy tới gateway khi compile fail');
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const missingBindingsGraph = {
    schemaVersion: 2,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: { listText: 'a,b' } },
      },
      {
        id: 'fe-1',
        type: FLOW_NODE_TYPES.FOR_EACH,
        position: { x: 220, y: 100 },
        data: { label: 'ForEach thiếu items' },
      },
      {
        id: 'tts-1',
        type: FLOW_NODE_TYPES.TTS_CHUNK,
        position: { x: 440, y: 100 },
        data: { label: 'TTS thiếu chunk', profileName: 'pw-e2e-chinese' },
      },
      {
        id: 'collect-1',
        type: FLOW_NODE_TYPES.COLLECT,
        position: { x: 660, y: 100 },
        data: { label: 'Collect thiếu item' },
      },
      {
        id: 'write-1',
        type: FLOW_NODE_TYPES.FILE_WRITE,
        position: { x: 880, y: 100 },
        data: { label: 'Write thiếu content', relativePathTemplate: 'out.txt' },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1100, y: 100 },
        data: { label: 'Display thiếu data' },
      },
      {
        id: 'orphan-disp',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 220, y: 340 },
        data: { label: 'Display rời rạc không nối' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'fe-1', targetHandle: 'in' },
      { id: 'e2', source: 'fe-1', sourceHandle: 'item', target: 'tts-1', targetHandle: 'in' },
      { id: 'e3', source: 'tts-1', sourceHandle: 'out', target: 'collect-1', targetHandle: 'in' },
      { id: 'e4', source: 'collect-1', sourceHandle: 'out', target: 'write-1', targetHandle: 'in' },
      { id: 'e5', source: 'write-1', sourceHandle: 'out', target: 'disp-1', targetHandle: 'in' },
    ],
  };

  // Draft validation vẫn cho phép lưu bản nháp dở dang nhưng báo compileIssues
  const draftCheck = validateWorkflowGraph(missingBindingsGraph);
  assert.strictEqual(draftCheck.valid, true);
  assert.strictEqual(draftCheck.compileIssues.length, 5);
  // Node rời rạc không nối từ Start không làm block compile
  assert.strictEqual(
    draftCheck.compileIssues.some((issue) => issue.nodeId === 'orphan-disp'),
    false,
  );

  // Strict compile & startWorkflow phải chặn ngay trước khi chạy
  const strictCheck = validateWorkflowGraph(missingBindingsGraph, {
    strictCompile: true,
  });
  assert.strictEqual(strictCheck.valid, false);
  assert.ok(strictCheck.errors.some((e) => e.includes('ForEach thiếu items')));

  await assert.rejects(
    () =>
      env.workflowService.startWorkflow({
        projectContext: env.projectContext,
        graph: missingBindingsGraph,
        awaitCompletion: true,
      }),
    /ForEach thiếu items/,
  );

  // Kiểm tra phát hiện ref trỏ node không tồn tại & __loop__ nằm ngoài ForEach
  const brokenRefGraph = {
    schemaVersion: 2,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: {} },
      },
      {
        id: 'tpl-bad-loop',
        type: FLOW_NODE_TYPES.TEMPLATE,
        position: { x: 240, y: 100 },
        data: {
          label: 'Template dùng __loop__ sai chỗ',
          template: '{{item}}',
          inputBindings: {
            data: { mode: 'ref', nodeId: '__loop__', path: '' },
          },
        },
      },
      {
        id: 'disp-bad-ref',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 480, y: 100 },
        data: {
          label: 'Display trỏ node đã xóa',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'deleted-node-99', path: 'text' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'tpl-bad-loop', targetHandle: 'in' },
      { id: 'e2', source: 'tpl-bad-loop', sourceHandle: 'out', target: 'disp-bad-ref', targetHandle: 'in' },
    ],
  };

  const brokenCheck = validateWorkflowGraph(brokenRefGraph, {
    strictCompile: true,
  });
  assert.strictEqual(brokenCheck.valid, false);
  assert.ok(brokenCheck.compileIssues.some((i) => i.code === 'INVALID_LOOP_REF'));
  assert.ok(brokenCheck.compileIssues.some((i) => i.code === 'BROKEN_NODE_REF'));

  // Chạy thành công trước, sau đó xóa binding trên nhánh retry -> retryNode phải chặn ngay tại compile
  const validGraph = {
    schemaVersion: 2,
    variables: { items: ['X', 'Y'] },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: { items: ['X', 'Y'] } },
      },
      {
        id: 'fe-1',
        type: FLOW_NODE_TYPES.FOR_EACH,
        position: { x: 220, y: 100 },
        data: {
          label: 'Lặp X Y',
          inputBindings: {
            items: { mode: 'ref', nodeId: 'start-1', path: 'variables.items' },
          },
        },
      },
      {
        id: 'tpl-1',
        type: FLOW_NODE_TYPES.TEMPLATE,
        position: { x: 440, y: 100 },
        data: { label: 'Echo', template: 'item={{item}}' },
      },
      {
        id: 'collect-1',
        type: FLOW_NODE_TYPES.COLLECT,
        position: { x: 660, y: 100 },
        data: {
          label: 'Collect X Y',
          inputBindings: {
            item: { mode: 'ref', nodeId: 'tpl-1', path: 'text' },
          },
        },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 880, y: 100 },
        data: {
          label: 'Display X Y',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'collect-1', path: 'list' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'fe-1', targetHandle: 'in' },
      { id: 'e2', source: 'fe-1', sourceHandle: 'item', target: 'tpl-1', targetHandle: 'in' },
      { id: 'e3', source: 'tpl-1', sourceHandle: 'out', target: 'collect-1', targetHandle: 'in' },
      { id: 'e4', source: 'collect-1', sourceHandle: 'out', target: 'disp-1', targetHandle: 'in' },
    ],
  };

  const okRun = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: validGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(okRun.instance.status, 'completed');
  assert.deepStrictEqual(okRun.displayOutputs['disp-1']?.data, ['item=X', 'item=Y']);

  const brokenRetryGraph = JSON.parse(JSON.stringify(validGraph));
  brokenRetryGraph.nodes.find((n) => n.id === 'collect-1').data.inputBindings = {};
  await assert.rejects(
    () =>
      env.workflowService.retryNode({
        instanceId: okRun.instance.instanceId,
        nodeId: 'fe-1',
        updatedGraph: brokenRetryGraph,
        awaitCompletion: true,
      }),
    /Collect X Y/,
  );
});

test('7. flow.file-write conflictMode=versioned tạo bản _v2/_v3 & podcast.scenario nối conversationKey qua inputBindings ref', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-unified-v2-ver-'));

  const gatewayBodies = [];
  const fetchMock = async (url, options = {}) => {
    if (url.endsWith('/v2/responses')) {
      const body = JSON.parse(options.body || '{}');
      gatewayBodies.push(body);
      const turnIdx = gatewayBodies.length;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-ver-${turnIdx}`,
            conversation_key: body.conversation_key || 'conv-key-turn-1',
            conversation_id: body.conversation_id || 'conv-id-turn-1',
            output_text: `Noi dung lan ${turnIdx}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createV2TestEnv(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 2,
    variables: { topic: 'Giáng Sinh', tag: 'V2' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: { topic: 'Giáng Sinh', tag: 'V2' } },
      },
      {
        id: 'scen-1',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 220, y: 100 },
        data: {
          label: '1a. Tạo bản gốc',
          scenarioId: 'scen-json',
          variableBindings: {
            topic: { mode: 'ref', nodeId: 'start-1', path: 'variables.topic' },
            tag: { mode: 'ref', nodeId: 'start-1', path: 'variables.tag' },
          },
        },
      },
      {
        id: 'scen-2',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 460, y: 100 },
        data: {
          label: '1b. Nối phiên từ 1a',
          scenarioId: 'scen-json',
          inputBindings: {
            conversationKey: {
              mode: 'ref',
              nodeId: 'scen-1',
              path: 'conversationKey',
            },
          },
          variableBindings: {
            topic: { mode: 'ref', nodeId: 'start-1', path: 'variables.topic' },
            tag: { mode: 'string', value: 'Turn2' },
          },
        },
      },
      {
        id: 'write-1',
        type: FLOW_NODE_TYPES.FILE_WRITE,
        position: { x: 700, y: 100 },
        data: {
          label: 'Ghi v1',
          conflictMode: 'versioned',
          relativePathTemplate: 'exports/script.txt',
          inputBindings: {
            content: { mode: 'ref', nodeId: 'scen-1', path: 'script' },
          },
        },
      },
      {
        id: 'write-2',
        type: FLOW_NODE_TYPES.FILE_WRITE,
        position: { x: 920, y: 100 },
        data: {
          label: 'Ghi v2',
          conflictMode: 'versioned',
          relativePathTemplate: 'exports/script.txt',
          inputBindings: {
            content: { mode: 'ref', nodeId: 'scen-2', path: 'script' },
          },
        },
      },
      {
        id: 'write-3',
        type: FLOW_NODE_TYPES.FILE_WRITE,
        position: { x: 1140, y: 100 },
        data: {
          label: 'Ghi v3',
          conflictMode: 'versioned',
          relativePathTemplate: 'exports/script.txt',
          inputBindings: {
            content: { mode: 'string', value: 'Noi dung lan 3' },
          },
        },
      },
      {
        id: 'disp-w3',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1360, y: 100 },
        data: {
          label: 'Đường dẫn v3',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'write-3', path: 'path' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-1', targetHandle: 'in' },
      { id: 'e2', source: 'scen-1', sourceHandle: 'out', target: 'scen-2', targetHandle: 'in' },
      { id: 'e3', source: 'scen-2', sourceHandle: 'out', target: 'write-1', targetHandle: 'in' },
      { id: 'e4', source: 'write-1', sourceHandle: 'out', target: 'write-2', targetHandle: 'in' },
      { id: 'e5', source: 'write-2', sourceHandle: 'out', target: 'write-3', targetHandle: 'in' },
      { id: 'e6', source: 'write-3', sourceHandle: 'out', target: 'disp-w3', targetHandle: 'in' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  // scen-1 mở phiên mới, scen-2 nối đúng conversation_key của scen-1 qua inputBindings ref
  assert.strictEqual(gatewayBodies.length, 2);
  assert.strictEqual(gatewayBodies[0].conversation_key, undefined);
  assert.strictEqual(gatewayBodies[1].conversation_key, 'conv-key-turn-1');

  // write-1..3 phải tạo đủ 3 file không ghi đè nhau
  const exportsDir = path.join(env.projectContext.projectDirectory, 'exports');
  assert.strictEqual(
    fs.readFileSync(path.join(exportsDir, 'script.txt'), 'utf8'),
    'Noi dung lan 1',
  );
  assert.strictEqual(
    fs.readFileSync(path.join(exportsDir, 'script_v2.txt'), 'utf8'),
    'Noi dung lan 2',
  );
  assert.strictEqual(
    fs.readFileSync(path.join(exportsDir, 'script_v3.txt'), 'utf8'),
    'Noi dung lan 3',
  );
  assert.strictEqual(state.displayOutputs['disp-w3']?.data, 'exports/script_v3.txt');
});

test('10. Đồng nhất UnifiedFieldPicker cho file-write, file-read, json-to-srt, capcut-parser, send-prompt và image-generate', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-unified-nhom1-'));

  const gatewayBodies = [];
  const imageRequests = [];
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const fetchMock = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.includes('/v2/responses')) {
      const body = JSON.parse(String(init.body || '{}'));
      gatewayBodies.push(body);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-nhom1-${gatewayBodies.length}`,
            conversation_key: body.conversation_key || 'conv-key-nhom1',
            conversation_id: 'conv-id-nhom1',
            output_text: 'Ok from mock',
          });
        },
      };
    }
    if (urlStr.includes('/v1/images/generations')) {
      const body = JSON.parse(String(init.body || '{}'));
      imageRequests.push({ body, headers: init.headers || {} });
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            conversation_key: body.conversation_key || 'img-key-fallback',
            data: [{ b64_json: tinyPngBase64, revised_prompt: body.prompt }],
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${urlStr}`);
  };

  // Kiểm tra registry CapCut Parser có inputFields=['draftName'] và giữ primaryInput=null
  const capcutSpec = BLOCK_IO_SPECS[FLOW_NODE_TYPES.CAPCUT_PARSER];
  assert.strictEqual(capcutSpec.primaryInput, null);
  assert.ok(
    capcutSpec.inputFields.some((field) => field.key === 'draftName'),
    'podcast.capcut-parser phải khai báo inputFields.draftName',
  );

  // Kiểm tra compile validation cho podcast.json-to-srt cả bản mới (inputBindings.json) & bản legacy (data.jsonInput)
  const legacyJsonToSrtGraph = {
    schemaVersion: 2,
    variables: {},
    nodes: [
      { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'j2s-legacy',
        type: FLOW_NODE_TYPES.JSON_TO_SRT,
        position: { x: 200, y: 0 },
        data: {
          label: 'Legacy JSON to SRT',
          jsonInput:
            '{"corrected_transcript":[{"start":"00:00:00,000","end":"00:00:01,000","text":"Xin chào"}]}',
        },
      },
    ],
    edges: [{ id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'j2s-legacy', targetHandle: 'in' }],
  };
  assert.strictEqual(
    validateWorkflowGraph(legacyJsonToSrtGraph, { strictCompile: true }).valid,
    true,
  );

  const readDraftNames = [];
  const capcutDraftService = {
    readDraftJson(draftName) {
      readDraftNames.push(draftName);
      return {
        draftName,
        draftFileName: 'draft_info.json',
        data: {
          tracks: [
            {
              type: 'text',
              segments: [
                {
                  target_timerange: { start: 0, duration: 1000000 },
                  material_id: 'mat-1',
                },
              ],
            },
          ],
          materials: {
            texts: [{ id: 'mat-1', recognize_text: 'Hello CapCut' }],
          },
        },
      };
    },
  };

  const env = await createV2TestEnv(tempRoot, fetchMock, { capcutDraftService });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 2,
    variables: {
      folder: 'exports',
      fileSlug: 'ban-tin-01',
      capcutName: 'ep-01',
      sessionKey: 'key-unified-01',
    },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: {
          label: 'Start',
          variables: {
            folder: 'exports',
            fileSlug: 'ban-tin-01',
            capcutName: 'ep-01',
            sessionKey: 'key-unified-01',
          },
        },
      },
      {
        id: 'write-tpl',
        type: FLOW_NODE_TYPES.FILE_WRITE,
        position: { x: 220, y: 100 },
        data: {
          label: 'Write File qua inputBindings.path',
          relativePathTemplate: 'fallback/should-not-win.txt',
          inputBindings: {
            content: { mode: 'string', value: 'Noi dung qua UnifiedFieldPicker' },
            path: { mode: 'string', value: '{{vars.folder}}/{{vars.fileSlug}}.txt' },
          },
        },
      },
      {
        id: 'read-ref',
        type: FLOW_NODE_TYPES.FILE_READ,
        position: { x: 440, y: 100 },
        data: {
          label: 'Read File qua inputBindings.path (ref)',
          relativePath: 'fallback/missing.txt',
          inputBindings: {
            path: { mode: 'ref', nodeId: 'write-tpl', path: 'path' },
          },
        },
      },
      {
        id: 'write-fallback',
        type: FLOW_NODE_TYPES.FILE_WRITE,
        position: { x: 660, y: 100 },
        data: {
          label: 'Write File fallback khi path binding rỗng',
          relativePathTemplate: 'exports/fallback-ok.txt',
          inputBindings: {
            content: { mode: 'ref', nodeId: 'read-ref', path: 'content' },
            path: { mode: 'string', value: '   ' },
          },
        },
      },
      {
        id: 'read-fallback',
        type: FLOW_NODE_TYPES.FILE_READ,
        position: { x: 880, y: 100 },
        data: {
          label: 'Read File fallback + template',
          relativePath: '{{vars.folder}}/fallback-ok.txt',
          inputBindings: {
            path: { mode: 'string', value: '' },
          },
        },
      },
      {
        id: 'json-to-srt-1',
        type: FLOW_NODE_TYPES.JSON_TO_SRT,
        position: { x: 1100, y: 100 },
        data: {
          label: 'JSON to SRT qua inputBindings.json',
          inputBindings: {
            json: {
              mode: 'string',
              value: JSON.stringify({
                corrected_transcript: [
                  { start: '00:00:00,000', end: '00:00:01,200', text: 'Câu một' },
                ],
              }),
            },
          },
        },
      },
      {
        id: 'capcut-1',
        type: FLOW_NODE_TYPES.CAPCUT_PARSER,
        position: { x: 1320, y: 100 },
        data: {
          label: 'CapCut Parser ưu tiên inputBindings.draftName',
          draftName: 'old-draft-ignored',
          inputBindings: {
            draftName: { mode: 'string', value: 'draft-{{vars.capcutName}}' },
          },
        },
      },
      {
        id: 'send-1',
        type: FLOW_NODE_TYPES.SEND_PROMPT,
        position: { x: 1540, y: 100 },
        data: {
          label: 'Send Prompt qua inputBindings.conversationUrl template',
          conversationUrl: 'old-url-ignored',
          inputBindings: {
            prompt: { mode: 'string', value: 'Xin chào' },
            conversationUrl: { mode: 'string', value: 'sp-{{vars.sessionKey}}' },
          },
        },
      },
      {
        id: 'img-1',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 1760, y: 100 },
        data: {
          label: 'Image Generate qua inputBindings path & conversationKey',
          model: 'gemini/imagen-3',
          relativePathTemplate: 'images/ignored.png',
          conversationKey: 'ignored-key',
          inputBindings: {
            prompt: { mode: 'string', value: 'Vẽ podcast cover' },
            path: { mode: 'string', value: 'images/{{vars.fileSlug}}.png' },
            conversationKey: { mode: 'string', value: 'img-{{vars.sessionKey}}' },
          },
        },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1980, y: 100 },
        data: {
          label: 'Display SRT',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'json-to-srt-1', path: 'srt' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'write-tpl', targetHandle: 'in' },
      { id: 'e2', source: 'write-tpl', sourceHandle: 'out', target: 'read-ref', targetHandle: 'in' },
      { id: 'e3', source: 'read-ref', sourceHandle: 'out', target: 'write-fallback', targetHandle: 'in' },
      { id: 'e4', source: 'write-fallback', sourceHandle: 'out', target: 'read-fallback', targetHandle: 'in' },
      { id: 'e5', source: 'read-fallback', sourceHandle: 'out', target: 'json-to-srt-1', targetHandle: 'in' },
      { id: 'e6', source: 'json-to-srt-1', sourceHandle: 'out', target: 'capcut-1', targetHandle: 'in' },
      { id: 'e7', source: 'capcut-1', sourceHandle: 'out', target: 'send-1', targetHandle: 'in' },
      { id: 'e8', source: 'send-1', sourceHandle: 'out', target: 'img-1', targetHandle: 'in' },
      { id: 'e9', source: 'img-1', sourceHandle: 'out', target: 'disp-1', targetHandle: 'in' },
    ],
  };

  assert.strictEqual(
    validateWorkflowGraph(graph, { strictCompile: true }).valid,
    true,
  );

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(
    state.instance.status,
    'completed',
    state.instance.lastError || JSON.stringify(state.logs || []),
  );
  const expectedFile = path.join(
    env.projectContext.projectDirectory,
    'exports',
    'ban-tin-01.txt',
  );
  assert.strictEqual(
    fs.readFileSync(expectedFile, 'utf8'),
    'Noi dung qua UnifiedFieldPicker',
  );
  const expectedFallbackFile = path.join(
    env.projectContext.projectDirectory,
    'exports',
    'fallback-ok.txt',
  );
  assert.strictEqual(
    fs.readFileSync(expectedFallbackFile, 'utf8'),
    'Noi dung qua UnifiedFieldPicker',
  );
  assert.match(String(state.displayOutputs['disp-1']?.data || ''), /Câu một/);
  assert.deepStrictEqual(readDraftNames, ['draft-ep-01']);
  assert.strictEqual(gatewayBodies.length, 1);
  assert.strictEqual(gatewayBodies[0].conversation_key, 'sp-key-unified-01');
  assert.strictEqual(imageRequests.length, 1);
  assert.strictEqual(
    JSON.parse(imageRequests[0].headers['x-codex-turn-metadata']).thread_id,
    'img-key-unified-01',
  );
  assert.strictEqual(
    fs.existsSync(
      path.join(
        env.projectContext.projectDirectory,
        'images',
        'ban-tin-01.png',
      ),
    ),
    true,
  );
});

test('Unified Block I/O v2 — binding mode "file" & đọc tệp theo đường dẫn tuyệt đối ngoài dự án', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-v2-file-mode-'));

  const externalDir = path.join(tempRoot, 'external-files');
  fs.mkdirSync(externalDir, { recursive: true });
  const externalTxtPath = path.join(externalDir, 'script-ngoai.txt');
  fs.writeFileSync(externalTxtPath, 'Dòng 1\r\nDòng 2 từ file ngoài', 'utf8');

  assert.deepStrictEqual(
    resolveUnifiedFieldBinding({ mode: 'file', value: externalTxtPath }, {}),
    { handled: true, value: externalTxtPath },
  );

  const invalidFileGraph = {
    schemaVersion: 2,
    nodes: [
      { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
      {
        id: 'srt-empty-file',
        type: FLOW_NODE_TYPES.SRT_VALIDATE,
        position: { x: 200, y: 0 },
        data: {
          label: 'SRT Validate file rỗng',
          inputBindings: {
            filePath: { mode: 'file', value: '   ' },
          },
        },
      },
    ],
    edges: [{ id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'srt-empty-file', targetHandle: 'in' }],
  };
  assert.strictEqual(
    validateWorkflowGraph(invalidFileGraph, { strictCompile: true }).valid,
    false,
  );

  const env = await createV2TestEnv(tempRoot, async () => ({
    ok: true,
    status: 200,
    async text() {
      return '{}';
    },
    async json() {
      return {};
    },
  }));
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const validFileGraph = {
    schemaVersion: 2,
    nodes: [
      { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
      {
        id: 'read-ext',
        type: FLOW_NODE_TYPES.FILE_READ,
        position: { x: 200, y: 0 },
        data: {
          label: 'Read External File',
          inputBindings: {
            path: { mode: 'file', value: externalTxtPath },
          },
        },
      },
      {
        id: 'disp-ext',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 420, y: 0 },
        data: {
          label: 'Display External Content',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'read-ext', path: 'content' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'read-ext', targetHandle: 'in' },
      { id: 'e2', source: 'read-ext', sourceHandle: 'out', target: 'disp-ext', targetHandle: 'in' },
    ],
  };

  assert.strictEqual(
    validateWorkflowGraph(validFileGraph, { strictCompile: true }).valid,
    true,
  );

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: validFileGraph,
    awaitCompletion: true,
  });

  assert.strictEqual(
    state.instance.status,
    'completed',
    state.instance.lastError || JSON.stringify(state.logs || []),
  );
  assert.strictEqual(
    state.displayOutputs['disp-ext']?.data,
    'Dòng 1\nDòng 2 từ file ngoài',
  );
});

test('Unified Block I/O v2 — Scenario & Send Prompt tự đọc nội dung văn bản khi binding mode "file"', async (t) => {
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), 'dps-unified-v2-scenario-file-'),
  );
  const promptsSent = [];
  const fetchMock = async (url, options = {}) => {
    if (url.endsWith('/v2/responses')) {
      const body = JSON.parse(options.body || '{}');
      promptsSent.push(body.prompt);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-${promptsSent.length}`,
            conversation_key: 'conv-file-test',
            output_text: `OK_${promptsSent.length}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createV2TestEnv(tempRoot, fetchMock);
  t.after(() => {
    try {
      env.database.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  // 1. Tạo tệp final.srt trong dự án & tệp ngoài dự án
  const projectSrtPath = path.join(env.projectContext.projectDirectory, 'final.srt');
  fs.writeFileSync(
    projectSrtPath,
    '1\n00:00:00,000 --> 00:00:02,000\n你好，欢迎收听',
    'utf8',
  );
  const externalNotesPath = path.join(tempRoot, 'outside-notes.txt');
  fs.writeFileSync(externalNotesPath, 'Ghi chú từ tệp ngoài', 'utf8');
  const sendPromptFilePath = path.join(
    env.projectContext.projectDirectory,
    'prompt-source.md',
  );
  fs.writeFileSync(
    sendPromptFilePath,
    '# Prompt từ file\nHãy tóm tắt tập này.',
    'utf8',
  );

  const graph = {
    schemaVersion: 2,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: {} },
      },
      {
        id: 'scen-file',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 240, y: 100 },
        data: {
          label: 'Scenario File Content',
          scenarioId: 'scen-explicit',
          variableBindings: {
            topic: { mode: 'file', value: 'final.srt' },
            secret: { mode: 'file', value: externalNotesPath },
          },
        },
      },
      {
        id: 'send-file',
        type: FLOW_NODE_TYPES.SEND_PROMPT,
        position: { x: 520, y: 100 },
        data: {
          label: 'Send Prompt File Content',
          inputBindings: {
            prompt: { mode: 'file', value: 'prompt-source.md' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-file', targetHandle: 'in' },
      { id: 'e2', source: 'scen-file', sourceHandle: 'out', target: 'send-file', targetHandle: 'in' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(promptsSent.length, 2);
  assert.strictEqual(
    promptsSent[0],
    'Topic=1\n00:00:00,000 --> 00:00:02,000\n你好，欢迎收听|Secret=Ghi chú từ tệp ngoài',
  );
  assert.strictEqual(
    promptsSent[1],
    '# Prompt từ file\nHãy tóm tắt tập này.',
  );
});

test('Unified Block I/O v2 — Send Prompt giải quyết biến tùy chỉnh trong promptTemplate qua variableBindings & values', async (t) => {
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), 'dps-unified-v2-send-vars-'),
  );
  const promptsSent = [];
  const fetchMock = async (url, options = {}) => {
    if (url.endsWith('/v2/responses')) {
      const body = JSON.parse(options.body || '{}');
      promptsSent.push(body.prompt);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-vars-${promptsSent.length}`,
            conversation_key: 'conv-send-vars',
            output_text: 'TRANSLATED_OK',
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createV2TestEnv(tempRoot, fetchMock);
  t.after(() => {
    try {
      env.database.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  const graph = {
    schemaVersion: 2,
    variables: { target_lang: 'Tiếng Việt' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 100 },
        data: { label: 'Start', variables: { target_lang: 'Tiếng Việt' } },
      },
      {
        id: 'send-tpl',
        type: FLOW_NODE_TYPES.SEND_PROMPT,
        position: { x: 260, y: 100 },
        data: {
          label: 'Send Prompt Template Vars',
          promptTemplate: 'Dịch sang {{lang}}:\n{{prompt}}\nGhi chú: {{note}}',
          inputBindings: {
            prompt: { mode: 'string', value: 'Hello podcast' },
          },
          variableBindings: {
            lang: { mode: 'variable', variableName: 'target_lang' },
          },
          values: {
            note: 'Giữ giọng tự nhiên',
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'send-tpl', targetHandle: 'in' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(
    promptsSent[0],
    'Dịch sang Tiếng Việt:\nHello podcast\nGhi chú: Giữ giọng tự nhiên',
  );
});

test('ProjectFileService: deletePaths đưa vào Trash, chặn tệp hệ thống & renamePath an toàn', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-pfs-manage-'));
  const projectDir = path.join(tempRoot, 'proj');
  fs.mkdirSync(path.join(projectDir, '.podcast-studio'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'subtitles'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'project.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(projectDir, '.podcast-studio', 'meta.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(projectDir, 'subtitles', 'en_v2.srt'), '1\n00:00:00,000 --> 00:00:01,000\nhi\n', 'utf8');
  fs.writeFileSync(path.join(projectDir, 'subtitles', 'en_v3.srt'), '1\n00:00:00,000 --> 00:00:01,000\nhi3\n', 'utf8');
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const pfs = new ProjectFileService({
    getActiveProject: () => ({ id: 'proj-1', projectDirectory: projectDir }),
  });

  // Chặn xóa & đổi tên file hệ thống
  await assert.rejects(
    () => pfs.deletePaths(['project.json']),
    /hệ thống/,
  );
  await assert.rejects(
    () => pfs.deletePaths(['.podcast-studio/meta.json']),
    /hệ thống/,
  );
  assert.throws(
    () => pfs.renamePath('project.json', 'hacked.json'),
    /hệ thống/,
  );
  assert.throws(
    () => pfs.renamePath('subtitles/en_v2.srt', '../escape.srt'),
    /không hợp lệ/,
  );

  // Đổi tên hợp lệ
  const renamed = pfs.renamePath('subtitles/en_v2.srt', 'en_clean.srt');
  assert.strictEqual(renamed.newRelativePath, 'subtitles/en_clean.srt');
  assert.strictEqual(fs.existsSync(path.join(projectDir, 'subtitles', 'en_clean.srt')), true);
  assert.strictEqual(fs.existsSync(path.join(projectDir, 'subtitles', 'en_v2.srt')), false);

  // Xóa qua trashItem callback
  const trashed = [];
  const delRes = await pfs.deletePaths(
    ['subtitles/en_clean.srt', 'subtitles/en_v3.srt'],
    null,
    {
      trashItem: async (fullPath) => {
        trashed.push(fullPath);
        fs.rmSync(fullPath, { force: true });
      },
    },
  );
  assert.strictEqual(delRes.deleted.length, 2);
  assert.strictEqual(trashed.length, 2);
  assert.strictEqual(fs.existsSync(path.join(projectDir, 'subtitles', 'en_v3.srt')), false);
});
