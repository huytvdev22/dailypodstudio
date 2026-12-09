'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const {
  FLOW_NODE_TYPES,
  createDefaultPodcastFlowGraph,
  validateWorkflowGraph,
} = require('../../electron/workflow-graph/graph-schema.cjs');
const {
  evaluateExpression,
  renderTemplate,
} = require('../../electron/workflow-graph/safe-evaluator.cjs');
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
  DurableExecutionRecovery,
} = require('../../electron/durable-execution-recovery.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');
const { CapCutDraftService } = require('../../electron/capcut-draft-service.cjs');
const { NotificationStore } = require('../../electron/notifications/notification-store.cjs');
const {
  NotificationSettingsStore,
} = require('../../electron/notifications/notification-settings-store.cjs');
const {
  NotificationService,
} = require('../../electron/notifications/notification-service.cjs');
const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const { SpeechGatewayService } = require('../../electron/speech-gateway-service.cjs');
const { ImageGatewayService } = require('../../electron/image-gateway-service.cjs');
const { splitScriptIntoChunks } = require('../../electron/text-chunker.cjs');
const {
  TaskExecutorRegistry,
  WorkflowScenarioRunner,
  registerDefaultTaskExecutors,
} = require('../../electron/task-executors/index.cjs');

function createSilentWavBase64(durationSec = 0.25) {
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  return buffer.toString('base64');
}

async function createTestEnvironment(tempRoot, fetchImpl) {
  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const database = new DurableExecutionDatabase({
    databasePath: path.join(userDataPath, 'workflow-runtime.sqlite'),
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
    name: 'Test Graph Podcast',
    parentDirectory: projectsDir,
  });
  const projectFileService = new ProjectFileService(projectManager);
  const capcutDraftService = new CapCutDraftService({
    userDataPath,
    platform: 'darwin',
  });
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

  const mockScenario = {
    id: 'scen-1',
    title: 'Daily Tech Podcast',
    prompt: 'Viết kịch bản về {{topic}} {{feedback}}',
  };

  const scenarioLibraryService = {
    getScenario(id) {
      if (id === mockScenario.id) return mockScenario;
      throw new Error(`Không tìm thấy scenario ${id}`);
    },
  };

  const notificationStore = new NotificationStore({ database });
  const notificationSettingsStore = new NotificationSettingsStore(userDataPath);
  const notificationService = new NotificationService({
    store: notificationStore,
    settingsStore: notificationSettingsStore,
    domainEventBus: eventBus,
    projectManager,
    fetchImpl,
    logger: { info() {}, warn() {}, error() {} },
  });

  const graphEngine = new GraphWorkflowEngine({
    store,
    taskRunner,
    executionGuard,
    scenarioLibraryService,
    speechService,
    projectFileService,
    capcutDraftService,
    notificationService,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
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
    store,
    eventBus,
    executionGuard,
    project,
    projectContext: {
      projectId: project.id,
      projectDirectory: project.projectDirectory,
    },
    graphEngine,
    workflowService,
    capcutDraftService,
    notificationService,
  };
}

test('Graph Schema validation & Safe Evaluator sandbox', () => {
  const defaultGraph = createDefaultPodcastFlowGraph();
  const validResult = validateWorkflowGraph(defaultGraph);
  assert.strictEqual(validResult.valid, true, validResult.errors.join(', '));

  const badGraph = {
    nodes: [{ id: 'n1', type: 'unknown.block', position: { x: 0, y: 0 }, data: {} }],
    edges: [],
  };
  const badResult = validateWorkflowGraph(badGraph);
  assert.strictEqual(badResult.valid, false);
  assert.ok(badResult.errors.some((e) => e.includes('unknown.block')));

  assert.strictEqual(
    renderTemplate('Chủ đề: {{vars.topic}} #{{index}}', {
      vars: { topic: 'AI Agents' },
      index: 2,
    }),
    'Chủ đề: AI Agents #2',
  );

  assert.strictEqual(
    evaluateExpression('data.length * 2', { data: [1, 2, 3] }),
    6,
  );

  assert.throws(() => {
    evaluateExpression('process.exit(1)', {});
  });
});

test('3-Step Podcast Flow E2E: Scenario -> Split Script -> ForEach -> TTS Chunk -> Display', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-e2e-'));

  const wavBase64 = createSilentWavBase64(0.25);
  const fetchCalls = [];
  const fetchMock = async (url) => {
    fetchCalls.push(url);
    if (url.endsWith('/v2/responses')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-1',
            conversation_key: 'conv-key-1',
            output_text:
              '李明: Xin chào các bạn đã đến với bản tin hôm nay.\n' +
              '王雨: Hôm nay chúng ta nói về chủ đề công nghệ mới rất thú vị.\n' +
              '李明: Đúng vậy, đặc biệt là các hệ thống workflow tự động.\n' +
              '王雨: Hãy cùng bắt đầu khám phá chi tiết ngay sau đây.',
          });
        },
      };
    }
    if (url.includes(':streamGenerateContent')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            modelVersion: 'gemini-2.5-pro-preview-tts',
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/wav',
                        data: wavBase64,
                      },
                    },
                  ],
                },
              },
            ],
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const emittedTypes = [];
  env.eventBus.subscribe((evt) => emittedTypes.push(evt.type));

  const graph = createDefaultPodcastFlowGraph();
  const scenarioNode = graph.nodes.find((n) => n.id === 'scenario-1');
  scenarioNode.data.scenarioId = 'scen-1';
  const splitNode = graph.nodes.find((n) => n.id === 'split-1');
  splitNode.data.chunkCount = 2;
  const ttsNode = graph.nodes.find((n) => n.id === 'tts-1');
  ttsNode.data.profile = {
    InputValue1: '李明',
    InputValue2: '王雨',
    Voice1: 'Charon',
    Voice2: 'Aoede',
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: { topic: 'AI Workflow' },
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(env.executionGuard.isBusy(), false);
  assert.ok(emittedTypes.includes('workflow.instance.created'));
  assert.ok(emittedTypes.includes('execution.completed'));

  const display = state.displayOutputs['display-1']?.data;
  assert.ok(Array.isArray(display), 'Display output phải là mảng từ block Collect');
  assert.strictEqual(display.length, 2);

  for (const itemOut of display) {
    assert.ok(itemOut.path && fs.existsSync(itemOut.path));
    assert.strictEqual(itemOut.kind, 'audio/wav');
  }

  const manifestPath = path.join(
    env.project.projectDirectory,
    'audio',
    'manifest.json',
  );
  assert.ok(fs.existsSync(manifestPath));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest.results.length, 2);
});

test('General Flow Blocks: Variable, Template, Evaluate, Condition & Human Review Reject->Approve loop', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-logic-'));

  let scenarioRunCount = 0;
  const fetchMock = async (url) => {
    if (url.endsWith('/v2/responses')) {
      scenarioRunCount += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-${scenarioRunCount}`,
            conversation_key: 'conv-loop',
            output_text:
              scenarioRunCount === 1
                ? 'Minh: Bản nháp lần 1.\nLan: Cần sửa thêm.'
                : 'Minh: Bản nháp lần 2 đã chỉnh.\nLan: Đã đạt chuẩn!',
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 1,
    variables: { topic: 'Podcast Logic' },
    nodes: [
      { id: 'start', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
      {
        id: 'tpl',
        type: FLOW_NODE_TYPES.TEMPLATE,
        position: { x: 200, y: 0 },
        data: { template: 'Chủ đề {{vars.topic}}' },
      },
      {
        id: 'var-set',
        type: FLOW_NODE_TYPES.VARIABLE,
        position: { x: 400, y: 0 },
        data: { variableName: 'titleFormatted', mode: 'set' },
      },
      {
        id: 'scen',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 600, y: 0 },
        data: { scenarioId: 'scen-1', mode: 'sequential' },
      },
      {
        id: 'review',
        type: FLOW_NODE_TYPES.HUMAN_REVIEW,
        position: { x: 800, y: 0 },
        data: { label: 'Duyệt Script' },
      },
      {
        id: 'eval',
        type: FLOW_NODE_TYPES.EVALUATE,
        position: { x: 1000, y: 0 },
        data: { expression: 'String(data || "").toUpperCase()' },
      },
      {
        id: 'cond',
        type: FLOW_NODE_TYPES.CONDITION,
        position: { x: 1200, y: 0 },
        data: { expression: 'String(data || "").includes("ĐÃ ĐẠT CHUẨN")' },
      },
      {
        id: 'disp-ok',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1400, y: -50 },
        data: { label: 'OK' },
      },
      {
        id: 'disp-no',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1400, y: 100 },
        data: { label: 'Not OK' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start', sourceHandle: 'trigger', target: 'tpl', targetHandle: 'trigger' },
      { id: 'e2', source: 'tpl', sourceHandle: 'text', target: 'var-set', targetHandle: 'value' },
      { id: 'e3', source: 'var-set', sourceHandle: 'value', target: 'scen', targetHandle: 'trigger' },
      { id: 'e4', source: 'scen', sourceHandle: 'script', target: 'review', targetHandle: 'data' },
      { id: 'e5', source: 'review', sourceHandle: 'rejected', target: 'scen', targetHandle: 'var:feedback' },
      { id: 'e6', source: 'review', sourceHandle: 'approved', target: 'eval', targetHandle: 'data' },
      { id: 'e7', source: 'eval', sourceHandle: 'result', target: 'cond', targetHandle: 'data' },
      { id: 'e8', source: 'cond', sourceHandle: 'true', target: 'disp-ok', targetHandle: 'data' },
      { id: 'e9', source: 'cond', sourceHandle: 'false', target: 'disp-no', targetHandle: 'data' },
    ],
  };

  // Start -> dừng tại Human Review
  const waitingState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(waitingState.instance.status, 'waiting');
  assert.strictEqual(waitingState.waitingTasks.length, 1);
  assert.strictEqual(waitingState.waitingTasks[0].activityId, 'review');
  // Quan trọng: Guard phải được giải phóng khi đang chờ người dùng
  assert.strictEqual(env.executionGuard.isBusy(), false);

  // Reject -> quay lại Scenario lần 2 -> dừng lại tại Review
  const secondWaiting = await env.workflowService.completeUserTask({
    instanceId: waitingState.instance.instanceId,
    nodeId: 'review',
    decision: 'reject',
    feedback: 'Hãy viết hay hơn',
    awaitCompletion: true,
  });

  assert.strictEqual(scenarioRunCount, 2);
  assert.strictEqual(secondWaiting.instance.status, 'waiting');

  // Approve -> Evaluate (uppercase) -> Condition true -> Display OK
  const finalState = await env.workflowService.completeUserTask({
    instanceId: waitingState.instance.instanceId,
    nodeId: 'review',
    decision: 'approve',
    awaitCompletion: true,
  });

  assert.strictEqual(finalState.instance.status, 'completed');
  assert.strictEqual(env.executionGuard.isBusy(), false);
  assert.ok(finalState.displayOutputs['disp-ok']?.data.includes('ĐÃ ĐẠT CHUẨN'));
  assert.strictEqual(finalState.displayOutputs['disp-no'], undefined);
});

test('WorkflowService draft conflict detection & immutable publish', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-draft-'));

  const env = await createTestEnvironment(tempRoot, async () => {
    throw new Error('No fetch expected');
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const defaultDraft = env.workflowService.ensureDefaultFlowDraft();
  assert.strictEqual(defaultDraft.definitionId, 'default-podcast-flow');
  assert.strictEqual(defaultDraft.revision, 1);

  const updated = env.workflowService.saveDraft({
    definitionId: 'default-podcast-flow',
    name: '3-Step Podcast Flow v2',
    graph: defaultDraft.graph,
    expectedRevision: 1,
  });
  assert.strictEqual(updated.revision, 2);

  assert.throws(
    () =>
      env.workflowService.saveDraft({
        definitionId: 'default-podcast-flow',
        name: 'Stale edit',
        graph: defaultDraft.graph,
        expectedRevision: 1,
      }),
    (err) => err.code === 'CONFLICT',
  );

  const published = env.workflowService.publishDefinition({
    definitionId: 'default-podcast-flow',
  });
  assert.strictEqual(published.version, 1);
  assert.ok(published.graph);
});

test('Start custom input ports, Flow Note block & inputPreview metadata', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-start-ports-'));

  const env = await createTestEnvironment(tempRoot, async () => {
    throw new Error('No fetch expected');
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 1,
    variables: { topic: 'AI Agent 2026' },
    nodes: [
      {
        id: 'start',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 0 },
        data: {
          label: 'Start',
          variables: { topic: 'AI Agent 2026', tone: 'Thân thiện' },
        },
      },
      {
        id: 'note-1',
        type: FLOW_NODE_TYPES.NOTE,
        position: { x: 0, y: 200 },
        data: {
          label: 'Ghi chú',
          noteText: 'Flow thử nghiệm cổng biến động trên Start',
        },
      },
      {
        id: 'tpl',
        type: FLOW_NODE_TYPES.TEMPLATE,
        position: { x: 300, y: 0 },
        data: {
          label: 'Render Topic',
          template: 'Chủ đề: {{data}} ({{vars.tone}})',
        },
      },
      {
        id: 'disp',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 600, y: 0 },
        data: { label: 'Preview' },
      },
    ],
    edges: [
      {
        id: 'e-topic',
        source: 'start',
        sourceHandle: 'topic',
        target: 'tpl',
        targetHandle: 'data',
      },
      {
        id: 'e-disp',
        source: 'tpl',
        sourceHandle: 'text',
        target: 'disp',
        targetHandle: 'data',
      },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(
    state.displayOutputs.disp?.data,
    'Chủ đề: AI Agent 2026 (Thân thiện)',
  );

  const tplActivity = state.nodeStates.find((a) => a.activityId === 'tpl');
  assert.ok(tplActivity, 'Phải lưu activity state của node tpl');
  assert.strictEqual(tplActivity.metadata?.inputPreview?.data, 'AI Agent 2026');
});

test('ForEach iteration tracking, partial failure & independent item retry', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-foreach-retry-'));

  const wavBase64 = createSilentWavBase64(0.2);
  let ttsCalls = 0;
  let allowChunk2Success = false;

  const fetchMock = async (url) => {
    if (url.endsWith('/v2/responses')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-retry-1',
            conversation_key: 'conv-retry-1',
            output_text:
              'Speaker 1: Xin chào các bạn đã đến với bản tin hôm nay.\n' +
              'Speaker 2: Hôm nay chúng ta nói về chủ đề công nghệ mới rất thú vị.\n' +
              'Speaker 1: Đúng vậy, đặc biệt là tính năng retry độc lập.\n' +
              'Speaker 2: Đoạn này sẽ lỗi lần đầu rồi tự retry thành công.',
          });
        },
      };
    }
    if (url.includes(':streamGenerateContent')) {
      ttsCalls += 1;
      if (ttsCalls >= 2 && !allowChunk2Success) {
        return {
          ok: false,
          status: 422,
          async text() {
            return 'TTS Gateway 422 validation error';
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            modelVersion: 'gemini-2.5-pro-preview-tts',
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/wav',
                        data: wavBase64,
                      },
                    },
                  ],
                },
              },
            ],
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = createDefaultPodcastFlowGraph();
  const scenarioNode = graph.nodes.find((n) => n.id === 'scenario-1');
  scenarioNode.data.scenarioId = 'scen-1';
  const splitNode = graph.nodes.find((n) => n.id === 'split-1');
  splitNode.data.chunkCount = 2;
  splitNode.data.regexRules = ['^\\s*(?:Speaker 1|Speaker 2)\\s*[:：]'];
  const ttsNode = graph.nodes.find((n) => n.id === 'tts-1');
  ttsNode.data.profile = {
    InputValue1: 'Speaker 1',
    InputValue2: 'Speaker 2',
    Voice1: 'Charon',
    Voice2: 'Aoede',
  };

  const failedState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: { topic: 'Retry Test' },
    awaitCompletion: true,
  });

  assert.strictEqual(failedState.instance.status, 'failed');
  assert.strictEqual(env.executionGuard.isBusy(), false);
  assert.strictEqual(ttsCalls, 2);

  const loopActivityBefore = failedState.nodeStates.find((a) => a.activityId === 'foreach-1');
  assert.ok(loopActivityBefore, 'Phải lưu state của block ForEach foreach-1');
  const iterationsBefore = loopActivityBefore.metadata?.iterations;
  assert.strictEqual(Array.isArray(iterationsBefore), true);
  assert.strictEqual(iterationsBefore.length, 2);
  assert.strictEqual(iterationsBefore[0].status, 'completed');
  assert.ok(iterationsBefore[0].asset?.relativePath);
  assert.strictEqual(iterationsBefore[1].status, 'failed');
  assert.match(String(iterationsBefore[1].error?.message || ''), /422/);

  allowChunk2Success = true;
  const retriedState = await env.workflowService.retryIteration({
    instanceId: failedState.instance.instanceId,
    forEachNodeId: 'foreach-1',
    itemIndex: 1,
    awaitCompletion: true,
  });

  assert.strictEqual(
    ttsCalls,
    3,
    'Retry độc lập chunk 2 không được chạy lại chunk 1 hay scenario',
  );
  assert.strictEqual(retriedState.instance.status, 'completed');
  assert.strictEqual(env.executionGuard.isBusy(), false);

  const loopActivityAfter = retriedState.nodeStates.find((a) => a.activityId === 'foreach-1');
  const iterationsAfter = loopActivityAfter?.metadata?.iterations || [];
  assert.strictEqual(iterationsAfter.length, 2);
  assert.strictEqual(iterationsAfter[0].status, 'completed');
  assert.strictEqual(iterationsAfter[1].status, 'completed');
  assert.strictEqual(iterationsAfter[1].retryCount, 1);
  assert.ok(iterationsAfter[1].asset?.relativePath);

  const display = retriedState.displayOutputs['display-1']?.data;
  assert.ok(Array.isArray(display), 'Display cuối phải nhận mảng từ Collect sau khi mọi iteration hoàn tất');
  assert.strictEqual(display.length, 2);
  for (const itemOut of display) {
    assert.ok(itemOut.path && fs.existsSync(itemOut.path));
  }
});

test('Retry from failed node keeps upstream outputs and applies updatedGraph config', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-retry-node-'));

  const wavBase64 = createSilentWavBase64(0.2);
  let scenarioCalls = 0;
  let ttsCalls = 0;

  const fetchMock = async (url) => {
    if (url.endsWith('/v2/responses')) {
      scenarioCalls += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-node-retry-${scenarioCalls}`,
            conversation_key: 'conv-node-retry',
            output_text:
              'Minh: Chào mừng các bạn đến với chuyên mục Podcast hôm nay.\n' +
              'Linh: Hôm nay chúng ta bàn về cách chạy lại từ một block bị lỗi.\n' +
              'Minh: Rất tiện lợi vì không phải chạy lại bước tạo kịch bản nữa.\n' +
              'Linh: Hãy thử sửa bộ lọc nhân vật và bấm Retry ngay nhé!',
          });
        },
      };
    }
    if (url.includes(':streamGenerateContent')) {
      ttsCalls += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            modelVersion: 'gemini-2.5-pro-preview-tts',
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/wav',
                        data: wavBase64,
                      },
                    },
                  ],
                },
              },
            ],
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = createDefaultPodcastFlowGraph();
  graph.nodes.find((n) => n.id === 'scenario-1').data.scenarioId = 'scen-1';
  const splitNode = graph.nodes.find((n) => n.id === 'split-1');
  splitNode.data.chunkCount = 2;
  // Lần đầu dùng regexRules lọc sai tên nhân vật (object rule giống UI) -> Split Script sẽ lỗi
  splitNode.data.regexRules = [
    { pattern: '^(?!SaiTen1|SaiTen2).*', replacement: '', enabled: true },
  ];

  const failedState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: { topic: 'Retry From Node' },
    awaitCompletion: true,
  });

  assert.strictEqual(failedState.instance.status, 'failed');
  assert.strictEqual(scenarioCalls, 1);
  assert.strictEqual(ttsCalls, 0);
  const splitFailAct = failedState.nodeStates.find((a) => a.activityId === 'split-1');
  assert.strictEqual(splitFailAct?.status, 'failed');

  // Người dùng sửa lại regexRules & profile trên UI rồi bấm Retry ngay tại block split-1
  const fixedGraph = JSON.parse(JSON.stringify(graph));
  fixedGraph.nodes.find((n) => n.id === 'split-1').data.regexRules = [
    { pattern: '^(?!Minh|Linh).*', replacement: '', enabled: true },
  ];
  fixedGraph.nodes.find((n) => n.id === 'tts-1').data.profile = {
    InputValue1: 'Minh',
    InputValue2: 'Linh',
    Voice1: 'Charon',
    Voice2: 'Aoede',
  };

  const retriedState = await env.workflowService.retryNode({
    instanceId: failedState.instance.instanceId,
    nodeId: 'split-1',
    updatedGraph: fixedGraph,
    awaitCompletion: true,
  });

  assert.strictEqual(
    scenarioCalls,
    1,
    'Retry từ split-1 không được chạy lại scenario-1 ở phía trước',
  );
  assert.strictEqual(retriedState.instance.status, 'completed');
  assert.strictEqual(retriedState.instance.error, null);
  assert.strictEqual(env.executionGuard.isBusy(), false);
  assert.strictEqual(ttsCalls, 2);

  const splitStates = retriedState.nodeStates.filter((a) => a.activityId === 'split-1');
  assert.strictEqual(splitStates.length, 2);
  assert.strictEqual(splitStates[0].status, 'failed');
  assert.strictEqual(splitStates[1].status, 'completed');

  const display = retriedState.displayOutputs['display-1']?.data;
  assert.ok(Array.isArray(display));
  assert.strictEqual(display.length, 2);
  for (const itemOut of display) {
    assert.ok(itemOut.path && fs.existsSync(itemOut.path));
  }
});

test('Retry from completed node replays from that node with updated config and guards missing upstream', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-retry-completed-'));

  const wavBase64 = createSilentWavBase64(0.2);
  let scenarioCalls = 0;
  let ttsCalls = 0;

  const fetchMock = async (url) => {
    if (url.endsWith('/v2/responses')) {
      scenarioCalls += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-completed-retry-${scenarioCalls}`,
            conversation_key: 'conv-completed-retry',
            output_text:
              'Minh: Câu một rất ngắn.\n' +
              'Linh: Câu hai tiếp theo.\n' +
              'Minh: Câu ba thêm nữa.\n' +
              'Linh: Câu bốn nối tiếp.\n' +
              'Minh: Câu năm chuẩn bị.\n' +
              'Linh: Câu sáu kết thúc.',
          });
        },
      };
    }
    if (url.includes(':streamGenerateContent')) {
      ttsCalls += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            modelVersion: 'gemini-2.5-pro-preview-tts',
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/wav',
                        data: wavBase64,
                      },
                    },
                  ],
                },
              },
            ],
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = createDefaultPodcastFlowGraph();
  graph.nodes.find((n) => n.id === 'scenario-1').data.scenarioId = 'scen-1';
  const splitNode = graph.nodes.find((n) => n.id === 'split-1');
  splitNode.data.chunkCount = 2;
  splitNode.data.regexRules = [
    { pattern: '^(?!Minh|Linh).*', replacement: '', enabled: true },
  ];
  graph.nodes.find((n) => n.id === 'tts-1').data.profile = {
    InputValue1: 'Minh',
    InputValue2: 'Linh',
    Voice1: 'Charon',
    Voice2: 'Aoede',
  };

  const firstRun = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: { topic: 'Completed Retry' },
    awaitCompletion: true,
  });
  assert.strictEqual(firstRun.instance.status, 'completed');
  assert.strictEqual(scenarioCalls, 1);
  assert.strictEqual(ttsCalls, 2);

  // Chặn nếu vừa thêm block upstream mới chưa từng chạy rồi bấm chạy lại ở split-1
  const graphWithUnrunUpstream = JSON.parse(JSON.stringify(graph));
  graphWithUnrunUpstream.nodes.push({
    id: 'tpl-new',
    type: 'flow.template',
    position: { x: 500, y: 150 },
    data: { label: 'Template mới', template: '{{data}}' },
  });
  graphWithUnrunUpstream.edges = graphWithUnrunUpstream.edges.map((e) =>
    e.id === 'e-scenario-split'
      ? {
          ...e,
          source: 'tpl-new',
          sourceHandle:
            Number(graphWithUnrunUpstream.schemaVersion) >= 2 ? 'out' : 'text',
        }
      : e,
  );
  await assert.rejects(
    () =>
      env.workflowService.retryNode({
        instanceId: firstRun.instance.instanceId,
        nodeId: 'split-1',
        updatedGraph: graphWithUnrunUpstream,
        awaitCompletion: true,
      }),
    /Template mới/,
  );

  // Chạy lại ngay từ split-1 đã completed với chunkCount = 3 -> không chạy lại scenario-1
  const updatedGraph = JSON.parse(JSON.stringify(graph));
  updatedGraph.nodes.find((n) => n.id === 'split-1').data.chunkCount = 3;

  const replayed = await env.workflowService.retryNode({
    instanceId: firstRun.instance.instanceId,
    nodeId: 'split-1',
    updatedGraph,
    awaitCompletion: true,
  });

  assert.strictEqual(
    replayed.instance.status,
    'completed',
    `Expected completed, got ${replayed.instance.status}: ${JSON.stringify(replayed.instance.error)}`,
  );
  assert.strictEqual(scenarioCalls, 1, 'Chạy lại từ split-1 không được chạy lại scenario-1');
  assert.strictEqual(ttsCalls, 5, 'Phải chạy thêm 3 chunk mới (2 + 3 = 5)');
  assert.strictEqual(replayed.displayOutputs['display-1']?.data?.length, 3);
  assert.strictEqual(replayed.retryBaselineCounts['split-1'], 1);
});

test('Scenario block wires direct var:<name> input handles without mapping to feedback', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-var-wire-'));

  const promptsSent = [];
  const fetchMock = async (url, init) => {
    if (url.endsWith('/v2/responses')) {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      promptsSent.push(parsedBody.prompt);
      const stepNum = promptsSent.length;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-var-wire-${stepNum}`,
            conversation_key: `conv-var-wire-${stepNum}`,
            output_text:
              stepNum === 1
                ? '1\n00:00:00,000 --> 00:00:02,000\nHallo Welt'
                : '1\n00:00:00,000 --> 00:00:02,000\nXin chào thế giới',
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const scenariosById = new Map([
    [
      'scen-a',
      {
        id: 'scen-a',
        title: 'Tạo SRT gốc',
        prompt: 'Sinh SRT mẫu cho {{topic}}',
      },
    ],
    [
      'scen-b',
      {
        id: 'scen-b',
        title: 'Dịch SRT',
        prompt:
          'Translate from ${from_language|german,english} to {{to_language}}:\n{{transcript}}',
      },
    ],
  ]);
  env.graphEngine.scenarioLibraryService.getScenario = (id) => {
    const found = scenariosById.get(id);
    if (!found) throw new Error(`Missing scenario ${id}`);
    return found;
  };

  const graph = {
    schemaVersion: 1,
    variables: { topic: 'Lịch sử', to_language: 'Vietnamese' },
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'scen-node-1',
        type: 'podcast.scenario',
        position: { x: 240, y: 0 },
        data: { label: 'Bước 1', scenarioId: 'scen-a' },
      },
      {
        id: 'scen-node-2',
        type: 'podcast.scenario',
        position: { x: 520, y: 0 },
        data: {
          label: 'Bước 2',
          scenarioId: 'scen-b',
          values: { from_language: 'english' },
        },
      },
      {
        id: 'display-1',
        type: 'flow.display',
        position: { x: 800, y: 0 },
        data: { label: 'Display', format: 'text' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-node-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'scen-node-1', sourceHandle: 'script', target: 'scen-node-2', targetHandle: 'var:transcript' },
      { id: 'e3', source: 'scen-node-2', sourceHandle: 'script', target: 'display-1', targetHandle: 'data' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: graph.variables,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(promptsSent.length, 2);
  assert.strictEqual(
    promptsSent[1],
    'Translate from english to Vietnamese:\n1\n00:00:00,000 --> 00:00:02,000\nHallo Welt',
  );
  assert.strictEqual(
    state.displayOutputs['display-1']?.data,
    '1\n00:00:00,000 --> 00:00:02,000\nXin chào thế giới',
  );
});

test('Scenario JSON Schema validation fails for retry, then branches via var:path and JSON Extract', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-json-phase2-'));

  const promptsSent = [];
  let rootCallCount = 0;

  const fetchMock = async (url, init) => {
    if (url.endsWith('/v2/responses')) {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      promptsSent.push(parsedBody.prompt);

      if (parsedBody.prompt.startsWith('ROOT:')) {
        rootCallCount += 1;
        // Lần 1 thiếu trường part3 -> phải fail schema validation
        const outputText =
          rootCallCount === 1
            ? '```json\n{"part1": "Đoạn 1", "part2": "Đoạn 2"}\n```'
            : '```json\n{"part1": "Đoạn 1", "part2": "Đoạn 2", "part3": "Đoạn 3"}\n```';
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              id: `resp-root-${rootCallCount}`,
              conversation_key: `conv-root-${rootCallCount}`,
              output_text: outputText,
            });
          },
        };
      }

      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-branch-${promptsSent.length}`,
            conversation_key: `conv-branch-${promptsSent.length}`,
            output_text: `DONE:${parsedBody.prompt}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const scenariosById = new Map([
    ['scen-root', { id: 'scen-root', title: 'Root JSON', prompt: 'ROOT: {{topic}}' }],
    ['scen-leaf', { id: 'scen-leaf', title: 'Leaf', prompt: 'LEAF:{{transcript}}' }],
  ]);
  env.graphEngine.scenarioLibraryService.getScenario = (id) => scenariosById.get(id);

  const graph = {
    schemaVersion: 1,
    variables: { topic: 'Tách 3 phần' },
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'scen-root-1',
        type: 'podcast.scenario',
        position: { x: 240, y: 0 },
        data: {
          label: 'Sinh JSON 3 phần',
          scenarioId: 'scen-root',
          outputMode: 'json',
          outputSchemaText: '{"part1": "", "part2": "", "part3": ""}',
        },
      },
      {
        id: 'extract-1',
        type: 'flow.json-extract',
        position: { x: 520, y: 0 },
        data: {
          label: 'Tách JSON',
          extractFields: [
            { key: 'out1', path: 'part1' },
            { key: 'out2', path: 'part2' },
            { key: 'out3', path: 'part3' },
          ],
        },
      },
      {
        id: 'scen-leaf-1',
        type: 'podcast.scenario',
        position: { x: 800, y: -120 },
        data: {
          label: 'Nhánh 1 (var JSON path)',
          scenarioId: 'scen-leaf',
          variableBindings: {
            transcript: { mode: 'json', path: 'part1' },
          },
        },
      },
      {
        id: 'display-1',
        type: 'flow.display',
        position: { x: 800, y: 40 },
        data: { label: 'Display 2', format: 'text' },
      },
      {
        id: 'display-2',
        type: 'flow.display',
        position: { x: 800, y: 180 },
        data: { label: 'Display 3', format: 'text' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-root-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'scen-root-1', sourceHandle: 'script', target: 'scen-leaf-1', targetHandle: 'var:transcript' },
      { id: 'e3', source: 'scen-root-1', sourceHandle: 'script', target: 'extract-1', targetHandle: 'data' },
      { id: 'e4', source: 'extract-1', sourceHandle: 'out2', target: 'display-1', targetHandle: 'data' },
      { id: 'e5', source: 'extract-1', sourceHandle: 'out3', target: 'display-2', targetHandle: 'data' },
    ],
  };

  const failedState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: graph.variables,
    awaitCompletion: true,
  });

  assert.strictEqual(failedState.instance.status, 'failed');
  const rootAct = failedState.nodeStates.find((a) => a.activityId === 'scen-root-1');
  assert.strictEqual(rootAct?.status, 'failed');
  assert.strictEqual(rootAct?.error?.code, 'SCENARIO_SCHEMA_MISMATCH');

  // Bấm Retry trên block scen-root-1 -> lần 2 AI trả đủ 3 trường -> toàn flow hoàn tất
  const retriedState = await env.workflowService.retryNode({
    instanceId: failedState.instance.instanceId,
    nodeId: 'scen-root-1',
    updatedGraph: graph,
    awaitCompletion: true,
  });

  assert.strictEqual(retriedState.instance.status, 'completed');
  assert.ok(promptsSent.includes('LEAF:Đoạn 1'));
  assert.strictEqual(retriedState.displayOutputs['display-1']?.data, 'Đoạn 2');
  assert.strictEqual(retriedState.displayOutputs['display-2']?.data, 'Đoạn 3');
});

test('Scenario variableBindings supports Get Variable, Date/Time, Number and Bool modes', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-var-modes-'));

  const promptsSent = [];
  const fetchMock = async (url, init) => {
    if (url.endsWith('/v2/responses')) {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      promptsSent.push(parsedBody.prompt);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-var-modes',
            conversation_key: 'conv-var-modes',
            output_text: 'OK',
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const scenariosById = new Map([
    [
      'scen-modes',
      {
        id: 'scen-modes',
        title: 'Multi Modes',
        prompt: 'Chủ đề={{title}}|Ngày={{today}}|Số={{limit}}|Bật={{flag}}',
      },
    ],
  ]);
  env.graphEngine.scenarioLibraryService.getScenario = (id) => scenariosById.get(id);

  const graph = {
    schemaVersion: 1,
    variables: { custom_topic: 'Lịch sử Triều Tống' },
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 260, y: 0 },
        data: {
          label: 'Scenario Modes',
          scenarioId: 'scen-modes',
          values: {
            limit: '15',
            flag: 'stale-text-from-string-mode',
            title: 'stale-title-text',
          },
          variableBindings: {
            title: { mode: 'variable', variableName: 'custom_topic' },
            today: { mode: 'datetime', dateFormat: 'YYYY-MM-DD' },
            limit: { mode: 'number' },
            flag: { mode: 'boolean' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-1', targetHandle: 'trigger' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: graph.variables,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(promptsSent.length, 1);
  assert.match(
    promptsSent[0],
    /^Chủ đề=Lịch sử Triều Tống\|Ngày=\d{4}-\d{2}-\d{2}\|Số=15\|Bật=false$/,
  );
});

test('ForEach retryNode and retryIteration avoid EXECUTION_ALREADY_TERMINAL and resume pending items', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-foreach-retry-combo-'));

  const wavBase64 = createSilentWavBase64(0.15);
  let scenarioCalls = 0;
  let ttsCalls = 0;
  let allowFailItemSuccess = false;

  const fetchMock = async (url, init) => {
    if (url.endsWith('/v2/responses')) {
      scenarioCalls += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-combo-${scenarioCalls}`,
            conversation_key: `conv-combo-${scenarioCalls}`,
            output_text:
              'Speaker 1: Chào buổi sáng mọi người.\n' +
              'Speaker 2: Hôm nay chúng ta học đọc sách.\n' +
              'Speaker 1: Đọc mỗi ngày mười phút nhé.\n' +
              'Speaker 2: Ý hay quá, bắt đầu ngay.\n' +
              'Speaker 1: Cảm ơn các bạn đã nghe.\n' +
              'Speaker 2: Hẹn gặp lại vào tập sau.',
          });
        },
      };
    }
    if (url.includes(':streamGenerateContent')) {
      ttsCalls += 1;
      const bodyStr = String(init?.body || '');
      const isSecondChunk = bodyStr.includes('mười phút nhé');
      if (isSecondChunk && !allowFailItemSuccess) {
        return {
          ok: false,
          status: 422,
          async text() {
            return 'Transient chunk #2 error';
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            modelVersion: 'gemini-2.5-pro-preview-tts',
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/wav',
                        data: wavBase64,
                      },
                    },
                  ],
                },
              },
            ],
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = createDefaultPodcastFlowGraph();
  const scenarioNode = graph.nodes.find((n) => n.id === 'scenario-1');
  scenarioNode.data.scenarioId = 'scen-1';
  const splitNode = graph.nodes.find((n) => n.id === 'split-1');
  splitNode.data.chunkCount = 3;
  splitNode.data.regexRules = ['^\\s*(?:Speaker 1|Speaker 2)\\s*[:：]'];
  const ttsNode = graph.nodes.find((n) => n.id === 'tts-1');
  ttsNode.data.profile = {
    InputValue1: 'Speaker 1',
    InputValue2: 'Speaker 2',
    Voice1: 'Charon',
    Voice2: 'Aoede',
  };

  // 1. Lần chạy đầu (v1): chunk #1 xong, chunk #2 lỗi -> chunk #3 đang pending
  const run1 = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: { topic: 'Retry Combo' },
    awaitCompletion: true,
  });
  assert.strictEqual(run1.instance.status, 'failed');
  const instanceId = run1.instance.instanceId;
  const itBefore = run1.nodeStates.find((a) => a.activityId === 'foreach-1')?.metadata?.iterations || [];
  assert.strictEqual(itBefore.length, 3);
  assert.strictEqual(itBefore[0].status, 'completed');
  assert.strictEqual(itBefore[1].status, 'failed');
  assert.strictEqual(itBefore[2].status, 'pending');

  // 2. Gọi retryNode trực tiếp trên block tts-1 trong thân ForEach -> chạy vòng v2 không dính EXECUTION_ALREADY_TERMINAL
  const run2 = await env.workflowService.retryNode({
    instanceId,
    nodeId: 'tts-1',
    awaitCompletion: true,
  });
  assert.strictEqual(run2.instance.status, 'failed');
  assert.strictEqual(scenarioCalls, 1);
  assert.strictEqual(
    String(run2.instance.error?.message || '').includes('EXECUTION_ALREADY_TERMINAL'),
    false,
  );
  assert.ok(env.store.getTaskExecution(`${instanceId}:tts-1:item-0:v2`));
  assert.ok(env.store.getTaskExecution(`${instanceId}:tts-1:item-1:v2`));

  // 3. Gọi retryIteration lần 1 trên v2 khi chunk #2 vẫn lỗi -> :v2:r1 failed
  const run3 = await env.workflowService.retryIteration({
    instanceId,
    forEachNodeId: 'foreach-1',
    itemIndex: 1,
    awaitCompletion: true,
  });
  assert.strictEqual(run3.instance.status, 'failed');
  assert.ok(env.store.getTaskExecution(`${instanceId}:tts-1:item-1:v2:r1`));
  const itAfterFirstIterRetry =
    run3.nodeStates.filter((a) => a.activityId === 'foreach-1').at(-1)?.metadata?.iterations || [];
  assert.strictEqual(itAfterFirstIterRetry[1].retryCount, 1);
  assert.strictEqual(itAfterFirstIterRetry[1].status, 'failed');
  assert.strictEqual(itAfterFirstIterRetry[2].status, 'pending');

  // 4. Cho phép chunk #2 pass và gọi retryIteration lần 2 -> :v2:r2 completed + tự chạy tiếp chunk #3 pending
  allowFailItemSuccess = true;
  const run4 = await env.workflowService.retryIteration({
    instanceId,
    forEachNodeId: 'foreach-1',
    itemIndex: 1,
    awaitCompletion: true,
  });
  assert.strictEqual(run4.instance.status, 'completed');
  assert.strictEqual(scenarioCalls, 1);
  assert.strictEqual(env.executionGuard.isBusy(), false);
  assert.ok(env.store.getTaskExecution(`${instanceId}:tts-1:item-1:v2:r2`));
  assert.ok(env.store.getTaskExecution(`${instanceId}:tts-1:item-2:v2`));

  const feFinalAct = run4.nodeStates.filter((a) => a.activityId === 'foreach-1').at(-1);
  assert.strictEqual(feFinalAct?.status, 'completed');
  assert.strictEqual(feFinalAct?.error ?? null, null);
  const itFinal = feFinalAct?.metadata?.iterations || [];
  assert.strictEqual(itFinal.length, 3);
  assert.ok(itFinal.every((it) => it.status === 'completed'));
  assert.strictEqual(itFinal[1].retryCount, 2);

  const display = run4.displayOutputs['display-1']?.data;
  assert.ok(Array.isArray(display));
  assert.strictEqual(display.length, 3);
  for (const itemOut of display) {
    assert.ok(itemOut.path && fs.existsSync(itemOut.path));
  }
});

test('ForEach auto-splits comma-separated string from Variable and preserves multiline SRT text & fullText', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-foreach-comma-'));

  const longSrt = [
    '1',
    '00:00:00,000 --> 00:00:02,000',
    'Xin chào mọi người đến với tập podcast hôm nay.',
    '',
    '2',
    '00:00:02,500 --> 00:00:06,000',
    'Đây là một đoạn phụ đề có nhiều dòng để kiểm tra giữ nguyên dấu xuống dòng.',
  ].join('\n');

  const promptsSent = [];
  const longOutputPrefix = 'TRANSLATED:\n' + 'A'.repeat(480) + '\n';
  const fetchMock = async (url, init) => {
    if (url.endsWith('/v2/responses')) {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      promptsSent.push(parsedBody.prompt);
      const count = promptsSent.length;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-comma-${count}`,
            conversation_key: `conv-comma-${count}`,
            output_text: `${longOutputPrefix}[lang-${count}]`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.graphEngine.scenarioLibraryService.getScenario = () => ({
    id: 'scen-srt-translate',
    title: 'Dịch SRT',
    prompt: 'Dịch sang {{to_language}}:\n{{srt_content}}',
  });

  const graph = {
    schemaVersion: 1,
    variables: { srt_content: longSrt },
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { srt_content: longSrt } },
      },
      {
        id: 'var-1',
        type: 'flow.variable',
        position: { x: 220, y: 0 },
        data: {
          label: 'Languages',
          variableName: 'langs',
          mode: 'set',
          initialValue: 'english, vietnamese, chinese',
        },
      },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        position: { x: 440, y: 0 },
        data: {
          label: 'ForEach Langs',
          inputFormat: 'auto',
          concurrency: 1,
        },
      },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 680, y: 0 },
        data: {
          label: 'Dịch',
          scenarioId: 'scen-srt-translate',
          continueChatSession: false,
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'var-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'var-1', sourceHandle: 'value', target: 'foreach-1', targetHandle: 'items' },
      { id: 'e3', source: 'foreach-1', sourceHandle: 'item', target: 'scen-1', targetHandle: 'var:to_language' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: {
      projectId: 'proj-comma-srt',
      projectDirectory: path.join(tempRoot, 'proj-comma-srt'),
    },
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(promptsSent.length, 3);
  assert.ok(promptsSent[0].includes('Dịch sang english:\n'));
  assert.ok(promptsSent[1].includes('Dịch sang vietnamese:\n'));
  assert.ok(promptsSent[2].includes('Dịch sang chinese:\n'));
  // Dấu xuống dòng của longSrt được giữ nguyên hoàn toàn
  assert.ok(promptsSent[0].includes('00:00:00,000 --> 00:00:02,000\nXin chào'));

  const feState = state.nodeStates.find((a) => a.activityId === 'foreach-1');
  const iterations = feState?.metadata?.iterations || [];
  assert.strictEqual(iterations.length, 3);
  assert.ok(iterations[0].fullText.length > 480);
  assert.ok(iterations[0].fullText.endsWith('[lang-1]'));
});

test('Read File & Write File preserve newlines, support template paths, skip-if-exists, and block path traversal', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-file-io-'));

  const projectDir = path.join(tempRoot, 'proj-file-io');
  fs.mkdirSync(path.join(projectDir, 'subtitles'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, 'subtitles', 'raw.srt'),
    '1\r\n00:00:00,000 --> 00:00:01,500\r\nXin chào\r\n\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\nTạm biệt\r\n',
    'utf8',
  );
  // Pre-existing file to verify skip mode
  fs.writeFileSync(
    path.join(projectDir, 'subtitles', 'english.srt'),
    'EXISTING_ENGLISH_SRT',
    'utf8',
  );

  const fetchMock = async (url, init) => {
    if (url.endsWith('/v2/responses')) {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-file-io',
            conversation_key: 'conv-file-io',
            output_text: `TRANSLATED\n${parsedBody.prompt}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.graphEngine.scenarioLibraryService.getScenario = () => ({
    id: 'scen-file-translate',
    title: 'Dịch SRT từ File',
    prompt: '[{{to_language}}]\n{{srt_content}}',
  });

  const graph = {
    schemaVersion: 1,
    variables: { langs: 'english, japanese' },
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { langs: 'english, japanese' } },
      },
      {
        id: 'read-1',
        type: 'flow.file-read',
        position: { x: 200, y: 0 },
        data: {
          label: 'Đọc SRT',
          relativePath: 'subtitles/raw.srt',
          normalizeLineEndings: true,
        },
      },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        position: { x: 420, y: 0 },
        data: { label: 'Lặp ngôn ngữ', inputFormat: 'auto', concurrency: 1 },
      },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 660, y: 0 },
        data: {
          label: 'Dịch',
          scenarioId: 'scen-file-translate',
          continueChatSession: false,
        },
      },
      {
        id: 'write-1',
        type: 'flow.file-write',
        position: { x: 920, y: 0 },
        data: {
          label: 'Lưu SRT',
          relativePathTemplate: 'subtitles/{{item}}.srt',
          conflictMode: 'skip',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'read-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'start-1', sourceHandle: 'langs', target: 'foreach-1', targetHandle: 'items' },
      { id: 'e3', source: 'read-1', sourceHandle: 'content', target: 'scen-1', targetHandle: 'var:srt_content' },
      { id: 'e4', source: 'foreach-1', sourceHandle: 'item', target: 'scen-1', targetHandle: 'var:to_language' },
      { id: 'e5', source: 'scen-1', sourceHandle: 'script', target: 'write-1', targetHandle: 'content' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: { projectId: 'proj-file-io', projectDirectory: projectDir },
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  // File english.srt đã tồn tại -> skip không ghi đè
  assert.strictEqual(
    fs.readFileSync(path.join(projectDir, 'subtitles', 'english.srt'), 'utf8'),
    'EXISTING_ENGLISH_SRT',
  );
  // File japanese.srt chưa có -> tạo mới và giữ nguyên dấu xuống dòng \n
  const jaContent = fs.readFileSync(
    path.join(projectDir, 'subtitles', 'japanese.srt'),
    'utf8',
  );
  assert.ok(jaContent.includes('TRANSLATED\n[japanese]\n1\n00:00:00,000 --> 00:00:01,500\nXin chào'));

  // Kiểm tra chặn path traversal
  const badGraph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'write-bad',
        type: 'flow.file-write',
        position: { x: 240, y: 0 },
        data: { label: 'Write Escape', relativePathTemplate: '../outside.txt' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'write-bad', targetHandle: 'trigger' },
    ],
  };

  const failedState = await env.workflowService.startWorkflow({
    projectContext: { projectId: 'proj-file-io-bad', projectDirectory: projectDir },
    graph: badGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(failedState.instance.status, 'failed');
  assert.ok(
    String(failedState.instance.error?.message || '').includes('ngoài thư mục dự án'),
  );
});

test('Chat Session block rotates Gateway tab every N turns (12 languages with 3/tab -> 4 tabs) without polluting project conversation', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-chat-session-'));

  const projectDir = path.join(tempRoot, 'proj-chat-session');
  fs.mkdirSync(path.join(projectDir, 'subtitles'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, 'subtitles', 'source.srt'),
    '1\n00:00:00,000 --> 00:00:02,000\nHello world\n',
    'utf8',
  );

  let tabCounter = 0;
  const requestsLog = [];
  const fetchMock = async (url, init) => {
    if (url.endsWith('/v2/responses')) {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const incomingConvKey = parsedBody.conversation_key || null;
      const assignedConvKey = incomingConvKey || `tab-${++tabCounter}`;
      requestsLog.push({
        incomingConvKey,
        assignedConvKey,
        prompt: parsedBody.prompt,
      });
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-${requestsLog.length}`,
            conversation_key: assignedConvKey,
            conversation_id: `cid-${assignedConvKey}`,
            output_text: `OK:${assignedConvKey}:${requestsLog.length}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.graphEngine.scenarioLibraryService.getScenario = () => ({
    id: 'scen-12-langs',
    title: 'Dịch 12 ngôn ngữ',
    prompt: 'Translate to {{to_language}}:\n{{srt_content}}',
  });

  const twelveLanguages =
    'en, vi, ja, ko, zh, es, fr, de, pt, it, ru, th';

  const graph = {
    schemaVersion: 1,
    variables: { langs: twelveLanguages },
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { langs: twelveLanguages } },
      },
      {
        id: 'read-1',
        type: 'flow.file-read',
        position: { x: 180, y: 0 },
        data: { label: 'Read SRT', relativePath: 'subtitles/source.srt' },
      },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        position: { x: 380, y: 0 },
        data: { label: 'Loop 12 Langs', inputFormat: 'comma', concurrency: 1 },
      },
      {
        id: 'session-1',
        type: 'podcast.chat-session',
        position: { x: 600, y: -60 },
        data: { label: '3 lượt / 1 Tab', sessionMode: 'batch', turnsPerTab: 3 },
      },
      {
        id: 'var-session',
        type: 'flow.variable',
        position: { x: 720, y: -60 },
        data: { label: 'Lưu Session Slot', variableName: 'chatSlot', mode: 'set' },
      },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 840, y: 0 },
        data: {
          label: 'Dịch',
          scenarioId: 'scen-12-langs',
          continueChatSession: false,
          conversationKeyMode: 'variable',
          conversationKeyVariable: 'chatSlot',
        },
      },
      {
        id: 'write-1',
        type: 'flow.file-write',
        position: { x: 1080, y: 0 },
        data: {
          label: 'Write SRT',
          relativePathTemplate: 'subtitles/{{item}}.srt',
          conflictMode: 'overwrite',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'read-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'start-1', sourceHandle: 'langs', target: 'foreach-1', targetHandle: 'items' },
      { id: 'e3', source: 'foreach-1', sourceHandle: 'item', target: 'session-1', targetHandle: 'trigger' },
      { id: 'e4', source: 'session-1', sourceHandle: 'conversationKey', target: 'var-session', targetHandle: 'value' },
      { id: 'e4b', source: 'var-session', sourceHandle: 'value', target: 'scen-1', targetHandle: 'trigger' },
      { id: 'e5', source: 'foreach-1', sourceHandle: 'item', target: 'scen-1', targetHandle: 'var:to_language' },
      { id: 'e6', source: 'read-1', sourceHandle: 'content', target: 'scen-1', targetHandle: 'var:srt_content' },
      { id: 'e7', source: 'scen-1', sourceHandle: 'script', target: 'write-1', targetHandle: 'content' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: { projectId: 'proj-chat-session', projectDirectory: projectDir },
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(requestsLog.length, 12);
  assert.strictEqual(tabCounter, 4, '12 ngôn ngữ / 3 lượt mỗi tab = đúng 4 Tab');

  assert.deepStrictEqual(
    requestsLog.map((r) => r.assignedConvKey),
    [
      'tab-1', 'tab-1', 'tab-1',
      'tab-2', 'tab-2', 'tab-2',
      'tab-3', 'tab-3', 'tab-3',
      'tab-4', 'tab-4', 'tab-4',
    ],
  );
  assert.strictEqual(requestsLog[0].incomingConvKey, null);
  assert.strictEqual(requestsLog[1].incomingConvKey, 'tab-1');
  assert.strictEqual(requestsLog[2].incomingConvKey, 'tab-1');
  assert.strictEqual(requestsLog[3].incomingConvKey, null);
  assert.strictEqual(requestsLog[4].incomingConvKey, 'tab-2');

  // Kiểm tra 12 file đầu ra tồn tại đầy đủ
  for (const lang of ['en', 'vi', 'ja', 'ko', 'zh', 'es', 'fr', 'de', 'pt', 'it', 'ru', 'th']) {
    const outPath = path.join(projectDir, 'subtitles', `${lang}.srt`);
    assert.ok(fs.existsSync(outPath), `Thiếu file ${lang}.srt`);
  }

  // Không ghi đè savedProjectConversation chung của Project
  const savedProjectConvFile = path.join(
    projectDir,
    '.podcast-studio',
    'scenario-runs',
    'conversation.json',
  );
  assert.strictEqual(fs.existsSync(savedProjectConvFile), false);
});

test('ForEach Concurrency = 2 chạy song song thật sự 2 podcast.scenario và dừng sạch worker khi 1 nhánh lỗi', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-fe-conc2-'));

  let inFlight = 0;
  let maxInFlight = 0;
  let seq = 0;
  let activeFetch = async (url, init = {}) => {
    if (String(url).endsWith('/v2/responses')) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const parsedBody = JSON.parse(init.body || '{}');
      await new Promise((resolve) => setTimeout(resolve, 40));
      inFlight -= 1;
      seq += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-p-${seq}`,
            conversation_key: `fresh-${seq}`,
            conversation_id: `cid-${seq}`,
            output_text: `OUT:${parsedBody.prompt}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const fetchMock = (url, init) => activeFetch(url, init);

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.graphEngine.scenarioLibraryService.getScenario = () => ({
    id: 'scen-parallel',
    title: 'Dịch song song',
    prompt: '{{to_language}}',
  });

  const projectDir = env.project.projectDirectory;
  const graph = {
    schemaVersion: 1,
    variables: { langs: 'vi, ja, es, ko' },
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { langs: 'vi, ja, es, ko' } },
      },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        position: { x: 220, y: 0 },
        data: { label: 'Loop Parallel', inputFormat: 'comma', concurrency: 2 },
      },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 460, y: 0 },
        data: {
          label: 'Dịch Fresh',
          scenarioId: 'scen-parallel',
          continueChatSession: false,
        },
      },
      {
        id: 'write-1',
        type: 'flow.file-write',
        position: { x: 700, y: 0 },
        data: {
          label: 'Write',
          relativePathTemplate: 'subtitles/{{item}}.srt',
          conflictMode: 'overwrite',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'langs', target: 'foreach-1', targetHandle: 'items' },
      { id: 'e2', source: 'foreach-1', sourceHandle: 'item', target: 'scen-1', targetHandle: 'trigger' },
      { id: 'e3', source: 'foreach-1', sourceHandle: 'item', target: 'scen-1', targetHandle: 'var:to_language' },
      { id: 'e4', source: 'scen-1', sourceHandle: 'script', target: 'write-1', targetHandle: 'content' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: { projectId: 'proj-conc2', projectDirectory: projectDir },
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(maxInFlight, 2, '2 Scenario turns phải chạy song song thực sự');
  for (const lang of ['vi', 'ja', 'es', 'ko']) {
    assert.ok(fs.existsSync(path.join(projectDir, 'subtitles', `${lang}.srt`)));
  }

  // Kiểm chứng !continueOnError hủy sạch worker còn lại, không kéo item #3/#4
  let callsAfterFailTest = 0;
  activeFetch = async (url, init = {}) => {
    if (String(url).endsWith('/v2/responses')) {
      callsAfterFailTest += 1;
      const body = JSON.parse(init.body || '{}');
      if (body.prompt === 'ja') {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return {
          ok: false,
          status: 500,
          async text() {
            return JSON.stringify({ error: { message: 'Boom ja' } });
          },
        };
      }
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 250);
        init.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          },
          { once: true },
        );
      });
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ id: 'ok', output_text: 'ok' });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const failedState = await env.workflowService.startWorkflow({
    projectContext: { projectId: 'proj-conc2-fail', projectDirectory: projectDir },
    graph,
    awaitCompletion: true,
  });
  assert.strictEqual(failedState.instance.status, 'failed');
  assert.strictEqual(callsAfterFailTest, 2, 'Chỉ chạy item 0 và 1 rồi dừng sạch, không kéo item 2/3');

  // Kiểm chứng nâng trần concurrency: cấu hình 6 được giới hạn ở 4 luồng song song tối đa
  inFlight = 0;
  maxInFlight = 0;
  seq = 0;
  activeFetch = async (url, init = {}) => {
    if (String(url).endsWith('/v2/responses')) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const parsedBody = JSON.parse(init.body || '{}');
      await new Promise((resolve) => setTimeout(resolve, 40));
      inFlight -= 1;
      seq += 1;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-4-${seq}`,
            conversation_key: `fresh-4-${seq}`,
            conversation_id: `cid-4-${seq}`,
            output_text: `OUT4:${parsedBody.prompt}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const graphConc6 = structuredClone(graph);
  graphConc6.variables.langs = 'vi, ja, es, ko, fr, de';
  graphConc6.nodes[0].data.variables.langs = 'vi, ja, es, ko, fr, de';
  graphConc6.nodes[1].data.concurrency = 6;

  const state4 = await env.workflowService.startWorkflow({
    projectContext: { projectId: 'proj-conc4-cap', projectDirectory: projectDir },
    graph: graphConc6,
    awaitCompletion: true,
  });
  assert.strictEqual(state4.instance.status, 'completed');
  assert.strictEqual(maxInFlight, 4, 'Trần Concurrency tối đa của ForEach phải là 4 luồng song song');
});

test('Scenario defaults to fresh session, shares chat when conversationKey matches (static or Flow variable)', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-scen-convkey-'));

  let seq = 0;
  const requestsLog = [];
  const fetchMock = async (url, init = {}) => {
    if (String(url).endsWith('/v2/responses')) {
      const body = JSON.parse(init.body || '{}');
      const incomingConvKey = body.conversation_key || null;
      const assignedConvKey = incomingConvKey || `conv-fresh-${++seq}`;
      requestsLog.push({
        prompt: body.prompt,
        incomingConvKey,
        assignedConvKey,
      });
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-ck-${requestsLog.length}`,
            conversation_key: assignedConvKey,
            conversation_id: `cid-${assignedConvKey}`,
            output_text: `OUT:${assignedConvKey}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.graphEngine.scenarioLibraryService.getScenario = (id) => ({
    id,
    title: id,
    prompt: `STEP:${id}`,
  });

  const graph = {
    schemaVersion: 1,
    variables: { threadKey: 'var-shared-1' },
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { threadKey: 'var-shared-1' } },
      },
      {
        id: 'scen-a',
        type: 'podcast.scenario',
        position: { x: 200, y: 0 },
        data: {
          label: 'Scen A (shared)',
          scenarioId: 'A',
          continueChatSession: false,
          conversationKeyMode: 'text',
          conversationKey: 'room-alpha',
        },
      },
      {
        id: 'scen-b',
        type: 'podcast.scenario',
        position: { x: 400, y: 0 },
        data: {
          label: 'Scen B (shared)',
          scenarioId: 'B',
          continueChatSession: false,
          conversationKeyMode: 'text',
          conversationKey: 'room-alpha',
        },
      },
      {
        id: 'scen-c',
        type: 'podcast.scenario',
        position: { x: 600, y: 0 },
        data: {
          label: 'Scen C (fresh)',
          scenarioId: 'C',
          continueChatSession: false,
        },
      },
      {
        id: 'scen-d',
        type: 'podcast.scenario',
        position: { x: 800, y: 0 },
        data: {
          label: 'Scen D (var key)',
          scenarioId: 'D',
          continueChatSession: false,
          conversationKeyMode: 'variable',
          conversationKeyVariable: 'threadKey',
        },
      },
      {
        id: 'scen-e',
        type: 'podcast.scenario',
        position: { x: 1000, y: 0 },
        data: {
          label: 'Scen E (var key)',
          scenarioId: 'E',
          continueChatSession: false,
          conversationKeyMode: 'variable',
          conversationKeyVariable: 'threadKey',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-a', targetHandle: 'trigger' },
      { id: 'e2', source: 'scen-a', sourceHandle: 'script', target: 'scen-b', targetHandle: 'trigger' },
      { id: 'e3', source: 'scen-b', sourceHandle: 'script', target: 'scen-c', targetHandle: 'trigger' },
      { id: 'e4', source: 'scen-c', sourceHandle: 'script', target: 'scen-d', targetHandle: 'trigger' },
      { id: 'e5', source: 'scen-d', sourceHandle: 'script', target: 'scen-e', targetHandle: 'trigger' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(requestsLog.length, 5);
  assert.strictEqual(requestsLog[0].incomingConvKey, null);
  assert.strictEqual(requestsLog[1].incomingConvKey, requestsLog[0].assignedConvKey);
  assert.strictEqual(requestsLog[2].incomingConvKey, null);
  assert.strictEqual(requestsLog[3].incomingConvKey, null);
  assert.strictEqual(requestsLog[4].incomingConvKey, requestsLog[3].assignedConvKey);
  assert.notStrictEqual(requestsLog[3].assignedConvKey, requestsLog[0].assignedConvKey);
});

test('ForEach (concurrency=2) -> Collect preserves exact item order and gates Display until loop completes', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-collect-order-'));

  const fetchMock = async (url, init = {}) => {
    if (String(url).endsWith('/v2/responses')) {
      const body = JSON.parse(init.body || '{}');
      const delay = body.prompt === 'first' ? 90 : body.prompt === 'second' ? 10 : 35;
      await new Promise((resolve) => setTimeout(resolve, delay));
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp-${body.prompt}`,
            conversation_key: `conv-${body.prompt}`,
            output_text: `DONE:${body.prompt}`,
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.graphEngine.scenarioLibraryService.getScenario = () => ({
    id: 'scen-order',
    title: 'Order',
    prompt: '{{word}}',
  });

  const graph = {
    schemaVersion: 1,
    variables: { words: 'first, second, third' },
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { words: 'first, second, third' } },
      },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        position: { x: 220, y: 0 },
        data: { label: 'Loop', inputFormat: 'comma', concurrency: 2 },
      },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 460, y: 0 },
        data: { label: 'Run', scenarioId: 'scen-order', continueChatSession: false },
      },
      {
        id: 'collect-1',
        type: 'flow.collect',
        position: { x: 720, y: 0 },
        data: { label: 'Collect' },
      },
      {
        id: 'display-1',
        type: 'flow.display',
        position: { x: 960, y: 0 },
        data: { label: 'Display' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'words', target: 'foreach-1', targetHandle: 'items' },
      { id: 'e2', source: 'foreach-1', sourceHandle: 'item', target: 'scen-1', targetHandle: 'var:word' },
      { id: 'e3', source: 'scen-1', sourceHandle: 'script', target: 'collect-1', targetHandle: 'item' },
      { id: 'e4', source: 'collect-1', sourceHandle: 'list', target: 'display-1', targetHandle: 'data' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.deepStrictEqual(state.displayOutputs['display-1']?.data, [
    'DONE:first',
    'DONE:second',
    'DONE:third',
  ]);
});

test('podcast.subtitle-merge merges Scenario JSON output and exports result, segments, and srt', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-subtitle-merge-'));

  const aiTranscript = {
    corrected_transcript: [
      { start: '00:00:00,000', end: '00:00:01,000', text: 'こんにちは' },
      { start: '00:00:01,200', end: '00:00:02,300', text: '世界。' },
      { start: '00:00:02,500', end: '00:00:03,400', text: '今日は' },
      { start: '00:00:03,500', end: '00:00:04,500', text: '良い天気です' },
    ],
  };

  const fetchMock = async (url) => {
    if (String(url).endsWith('/v2/responses')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-sub-1',
            conversation_key: 'conv-sub-1',
            output_text: '```json\n' + JSON.stringify(aiTranscript) + '\n```',
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.graphEngine.scenarioLibraryService.getScenario = () => ({
    id: 'scen-sub',
    title: 'Correct Subtitle',
    prompt: 'Fix transcript',
  });

  const graph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: {} },
      },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 220, y: 0 },
        data: { label: 'Correct', scenarioId: 'scen-sub', continueChatSession: false },
      },
      {
        id: 'merge-1',
        type: 'podcast.subtitle-merge',
        position: { x: 460, y: 0 },
        data: { label: 'Merge Subtitles', softMaxChars: 17, hardMaxChars: 20 },
      },
      {
        id: 'write-1',
        type: 'flow.file-write',
        position: { x: 700, y: 0 },
        data: {
          label: 'Write SRT',
          relativePathTemplate: 'subtitles/merged.srt',
          conflictMode: 'overwrite',
        },
      },
      {
        id: 'display-1',
        type: 'flow.display',
        position: { x: 700, y: 180 },
        data: { label: 'Display JSON' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'scen-1', sourceHandle: 'script', target: 'merge-1', targetHandle: 'transcript' },
      { id: 'e3', source: 'merge-1', sourceHandle: 'srt', target: 'write-1', targetHandle: 'content' },
      { id: 'e4', source: 'merge-1', sourceHandle: 'result', target: 'display-1', targetHandle: 'data' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  const expectedMerged = [
    { start: '00:00:00,000', end: '00:00:02,300', text: 'こんにちは世界。' },
    { start: '00:00:02,500', end: '00:00:04,500', text: '今日は良い天気です' },
  ];
  assert.deepStrictEqual(state.displayOutputs['display-1']?.data, {
    corrected_transcript: expectedMerged,
  });

  const srtPath = path.join(env.projectContext.projectDirectory, 'subtitles', 'merged.srt');
  assert.ok(fs.existsSync(srtPath));
  const writtenSrt = fs.readFileSync(srtPath, 'utf8');
  assert.match(writtenSrt, /1\n00:00:00,000 --> 00:00:02,300\nこんにちは世界。/);
  assert.match(writtenSrt, /2\n00:00:02,500 --> 00:00:04,500\n今日は良い天気です/);
});

test('flow.speaker-split splits speaker turns into list array and newline-joined csv string', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-speaker-split-'));

  const env = await createTestEnvironment(tempRoot);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: {
          label: 'Start',
          variables: {
            rawScript:
              '王雨: 你好，今天过得怎么样？\n李明: 挺好的，我们开始吧。',
          },
        },
      },
      {
        id: 'split-1',
        type: 'flow.speaker-split',
        position: { x: 260, y: 0 },
        data: {
          label: 'Split by Speaker',
          maxChars: 5000,
          csvTemplate: '<p class="zh">${row}</p>',
        },
      },
      {
        id: 'display-list',
        type: 'flow.display',
        position: { x: 540, y: 0 },
        data: { label: 'Display List' },
      },
      {
        id: 'write-csv',
        type: 'flow.file-write',
        position: { x: 540, y: 180 },
        data: {
          label: 'Write CSV Rows',
          relativePathTemplate: 'exports/speaker_rows.txt',
          conflictMode: 'overwrite',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'rawScript', target: 'split-1', targetHandle: 'text' },
      { id: 'e2', source: 'split-1', sourceHandle: 'list', target: 'display-list', targetHandle: 'data' },
      { id: 'e3', source: 'split-1', sourceHandle: 'csv', target: 'write-csv', targetHandle: 'content' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.deepStrictEqual(state.displayOutputs['display-list']?.data, [
    '王雨: 你好，今天过得怎么样？',
    '李明: 挺好的，我们开始吧。',
  ]);

  const exportedPath = path.join(env.projectContext.projectDirectory, 'exports', 'speaker_rows.txt');
  assert.ok(fs.existsSync(exportedPath));
  assert.strictEqual(
    fs.readFileSync(exportedPath, 'utf8'),
    '<p class="zh">王雨: 你好，今天过得怎么样？</p>\n<p class="zh">李明: 挺好的，我们开始吧。</p>',
  );
});

test('GraphWorkflowEngine runs Merge Subtitles -> JSON to SRT with mergeGaps=true and writes .srt file', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-json-to-srt-'));

  const env = await createTestEnvironment(tempRoot);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const rawTranscript = JSON.stringify({
    corrected_transcript: [
      { start: '00:00:00,000', end: '00:00:00,900', text: '今日は' },
      { start: '00:00:01,000', end: '00:00:02,000', text: 'いい天気ですね。' },
      { start: '00:00:04,500', end: '00:00:05,800', text: '散歩しましょう。' },
    ],
  });

  const graph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: {
          label: 'Start',
          variables: {
            transcriptJson: rawTranscript,
          },
        },
      },
      {
        id: 'merge-1',
        type: 'podcast.subtitle-merge',
        position: { x: 260, y: 0 },
        data: {
          label: 'Merge Subtitles',
          softMaxChars: 17,
          hardMaxChars: 20,
        },
      },
      {
        id: 'j2s-1',
        type: 'podcast.json-to-srt',
        position: { x: 540, y: 0 },
        data: {
          label: 'JSON to SRT',
          mergeGaps: true,
        },
      },
      {
        id: 'display-1',
        type: 'flow.display',
        position: { x: 820, y: 0 },
        data: { label: 'Preview SRT' },
      },
      {
        id: 'write-1',
        type: 'flow.file-write',
        position: { x: 820, y: 160 },
        data: {
          label: 'Write SRT',
          relativePathTemplate: 'exports/merged.srt',
          conflictMode: 'overwrite',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'transcriptJson', target: 'merge-1', targetHandle: 'transcript' },
      { id: 'e2', source: 'merge-1', sourceHandle: 'result', target: 'j2s-1', targetHandle: 'json' },
      { id: 'e3', source: 'j2s-1', sourceHandle: 'srt', target: 'display-1', targetHandle: 'data' },
      { id: 'e4', source: 'j2s-1', sourceHandle: 'srt', target: 'write-1', targetHandle: 'content' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  const expectedSrt = [
    '1',
    '00:00:00,000 --> 00:00:04,490',
    '今日はいい天気ですね。',
    '',
    '2',
    '00:00:04,500 --> 00:00:05,800',
    '散歩しましょう。',
    '',
  ].join('\n');

  assert.strictEqual(state.displayOutputs['display-1']?.data, expectedSrt);

  const srtPath = path.join(env.projectContext.projectDirectory, 'exports', 'merged.srt');
  assert.ok(fs.existsSync(srtPath));
  assert.strictEqual(fs.readFileSync(srtPath, 'utf8'), expectedSrt);
});

test('flow.variable hỗ trợ valueBinding (number, boolean, json path, variable, datetime) và Get Variable', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-flow-var-types-'));

  const env = await createTestEnvironment(tempRoot, async () => {
    throw new Error('Unexpected fetch');
  });
  t.after(() => {
    try {
      env.database.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  const graph = {
    schemaVersion: 1,
    variables: {
      sourceJson: JSON.stringify({ meta: { title: 'Tập 12' } }),
    },
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: {
          label: 'Start',
          variables: { sourceJson: JSON.stringify({ meta: { title: 'Tập 12' } }) },
        },
      },
      {
        id: 'var-num',
        type: 'flow.variable',
        position: { x: 200, y: 0 },
        data: {
          label: 'Count',
          mode: 'set',
          variableName: 'count',
          initialValue: '42',
          valueBinding: { mode: 'number' },
        },
      },
      {
        id: 'var-bool',
        type: 'flow.variable',
        position: { x: 400, y: 0 },
        data: {
          label: 'Flag',
          mode: 'set',
          variableName: 'enabled',
          initialValue: 'true',
          valueBinding: { mode: 'boolean' },
        },
      },
      {
        id: 'var-json',
        type: 'flow.variable',
        position: { x: 600, y: 0 },
        data: {
          label: 'TitleFromJson',
          mode: 'set',
          variableName: 'episodeTitle',
          valueBinding: { mode: 'json', path: 'meta.title' },
        },
      },
      {
        id: 'var-get',
        type: 'flow.variable',
        position: { x: 800, y: 0 },
        data: {
          label: 'GetTitle',
          mode: 'get',
          variableName: 'episodeTitle',
        },
      },
      {
        id: 'var-date',
        type: 'flow.variable',
        position: { x: 1000, y: 0 },
        data: {
          label: 'Today',
          mode: 'set',
          variableName: 'todayStr',
          valueBinding: { mode: 'datetime', dateFormat: 'YYYY-MM-DD' },
        },
      },
      {
        id: 'eval-1',
        type: 'flow.evaluate',
        position: { x: 1200, y: 0 },
        data: {
          label: 'Check',
          expression: '({ count: vars.count, typeofCount: typeof vars.count, enabled: vars.enabled, typeofEnabled: typeof vars.enabled, title: data, dateOk: /^\\d{4}-\\d{2}-\\d{2}$/.test(vars.todayStr) })',
        },
      },
      {
        id: 'display-1',
        type: 'flow.display',
        position: { x: 1400, y: 0 },
        data: { label: 'Out' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'var-num', targetHandle: 'trigger' },
      { id: 'e2', source: 'var-num', sourceHandle: 'value', target: 'var-bool', targetHandle: 'trigger' },
      { id: 'e3', source: 'start-1', sourceHandle: 'sourceJson', target: 'var-json', targetHandle: 'value' },
      { id: 'e4', source: 'var-bool', sourceHandle: 'value', target: 'var-json', targetHandle: 'trigger' },
      { id: 'e5', source: 'var-json', sourceHandle: 'value', target: 'var-get', targetHandle: 'trigger' },
      { id: 'e6', source: 'var-get', sourceHandle: 'value', target: 'var-date', targetHandle: 'trigger' },
      { id: 'e7', source: 'var-get', sourceHandle: 'value', target: 'eval-1', targetHandle: 'data' },
      { id: 'e8', source: 'var-date', sourceHandle: 'value', target: 'eval-1', targetHandle: 'trigger' },
      { id: 'e9', source: 'eval-1', sourceHandle: 'result', target: 'display-1', targetHandle: 'data' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.deepStrictEqual(state.displayOutputs['display-1']?.data, {
    count: 42,
    typeofCount: 'number',
    enabled: true,
    typeofEnabled: 'boolean',
    title: 'Tập 12',
    dateOk: true,
  });
});

test('Human Review giữ nguyên nhánh song song (flow.variable) trong queue sau Approve và chạy trước node hội tụ', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-diamond-queue-'));
  let env;
  t.after(() => {
    try {
      env?.database?.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  const promptsSeen = [];
  env = await createTestEnvironment(tempRoot, async (url, init) => {
    if (String(url).endsWith('/v2/responses')) {
      const body = JSON.parse(init.body);
      promptsSeen.push(body.prompt);
      const isSecond = promptsSeen.length === 2;
      return new Response(
        JSON.stringify({
          id: `resp-${promptsSeen.length}`,
          model: 'ai-studio/gemini-4-hydrogen',
          conversation_key: `conv-${promptsSeen.length}`,
          output_text: isSecond ? `ADDED_EXPR:${body.prompt}` : 'KICH_BAN_GOC',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  env.graphEngine.scenarioLibraryService.getScenario = (id) => {
    if (id === 'sc-1') {
      return { id: 'sc-1', title: 'Tạo kịch bản', prompt: 'Tạo kịch bản' };
    }
    return { id: 'sc-2', title: 'Thêm biểu cảm', prompt: 'Thêm biểu cảm cho: {{script}}' };
  };

  const graph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { variables: {} } },
      {
        id: 'scen-1',
        type: 'podcast.scenario',
        position: { x: 200, y: 0 },
        data: { label: '1. Tạo kịch bản', scenarioId: 'sc-1' },
      },
      {
        id: 'review-1',
        type: 'flow.human-review',
        position: { x: 450, y: 120 },
        data: { label: 'Human Review' },
      },
      {
        id: 'var-script',
        type: 'flow.variable',
        position: { x: 450, y: -120 },
        data: { label: 'Variable', mode: 'set', variableName: 'script' },
      },
      {
        id: 'scen-2',
        type: 'podcast.scenario',
        position: { x: 750, y: 0 },
        data: {
          label: '2. Thêm biểu cảm',
          scenarioId: 'sc-2',
          variableBindings: {
            script: { mode: 'variable', variableName: 'script' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-1', targetHandle: 'trigger' },
      // Nhánh 1 -> Human Review trước, Nhánh 2 -> Variable sau (cả 2 từ scen-1.script)
      { id: 'e2', source: 'scen-1', sourceHandle: 'script', target: 'review-1', targetHandle: 'data' },
      { id: 'e3', source: 'scen-1', sourceHandle: 'script', target: 'var-script', targetHandle: 'value' },
      // Cả 2 cùng nối vào scen-2
      { id: 'e4', source: 'review-1', sourceHandle: 'approved', target: 'scen-2', targetHandle: 'trigger' },
      { id: 'e5', source: 'var-script', sourceHandle: 'value', target: 'scen-2', targetHandle: 'trigger' },
    ],
  };

  const waiting = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });
  assert.strictEqual(waiting.instance.status, 'waiting');

  const completed = await env.workflowService.completeUserTask({
    instanceId: waiting.instance.instanceId,
    nodeId: 'review-1',
    decision: 'approve',
    editedData: 'KICH_BAN_GOC',
    awaitCompletion: true,
  });

  assert.strictEqual(completed.instance.status, 'completed');
  const varAct = completed.nodeStates.find((n) => n.activityId === 'var-script');
  assert.strictEqual(varAct?.status, 'completed');
  assert.strictEqual(promptsSeen[1], 'Thêm biểu cảm cho: KICH_BAN_GOC');
});

test('GraphWorkflowEngine runs podcast.capcut-parser and handles missing draftName error', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-capcut-graph-'));

  const env = await createTestEnvironment(tempRoot);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const draftsRoot = path.join(tempRoot, 'com.lveditor.draft');
  const draftDir = path.join(draftsRoot, 'cdp-template (22)');
  fs.mkdirSync(draftDir, { recursive: true });
  fs.writeFileSync(
    path.join(draftDir, 'draft_info.json'),
    JSON.stringify({
      duration: 2000000,
      tracks: [
        {
          type: 'text',
          segments: [
            {
              material_id: 'm1',
              target_timerange: { start: 0, duration: 1500000 },
            },
          ],
        },
      ],
      materials: {
        texts: [
          {
            id: 'm1',
            type: 'subtitle',
            recognize_text: 'Chào buổi sáng',
            words: {
              text: ['Chào', 'buổi', 'sáng'],
              start_time: [0, 400, 900],
              end_time: [350, 850, 1400],
            },
          },
        ],
      },
    }),
    'utf8',
  );
  env.capcutDraftService.saveSettings({ draftsDirectory: draftsRoot });

  const graph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: 'flow.start',
        position: { x: 0, y: 0 },
        data: { label: 'Start' },
      },
      {
        id: 'capcut-1',
        type: 'podcast.capcut-parser',
        position: { x: 260, y: 0 },
        data: { label: 'CapCut Parser', draftName: 'cdp-template (22)' },
      },
      {
        id: 'write-1',
        type: 'flow.file-write',
        position: { x: 540, y: 0 },
        data: {
          label: 'Write SRT',
          relativePathTemplate: 'subtitles/phrase.srt',
          conflictMode: 'overwrite',
        },
      },
    ],
    edges: [
      {
        id: 'e1',
        source: 'start-1',
        sourceHandle: 'trigger',
        target: 'capcut-1',
        targetHandle: 'trigger',
      },
      {
        id: 'e2',
        source: 'capcut-1',
        sourceHandle: 'phraseSrt',
        target: 'write-1',
        targetHandle: 'content',
      },
    ],
  };

  const completed = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(completed.instance.status, 'completed');
  const capcutAct = completed.nodeStates.find((n) => n.activityId === 'capcut-1');
  assert.strictEqual(capcutAct?.status, 'completed');
  assert.strictEqual(
    capcutAct?.output?.phraseSrt,
    '1\n00:00:00,000 --> 00:00:01,500\nChào buổi sáng',
  );
  assert.strictEqual(
    capcutAct?.output?.wordSrt,
    [
      '1\n00:00:00,000 --> 00:00:00,350\nChào',
      '2\n00:00:00,400 --> 00:00:00,850\nbuổi',
      '3\n00:00:00,900 --> 00:00:01,400\nsáng',
    ].join('\n\n'),
  );
  assert.strictEqual(capcutAct?.metadata?.phraseCount, 1);
  assert.strictEqual(capcutAct?.metadata?.wordCount, 3);
  assert.strictEqual(capcutAct?.metadata?.hasWordTiming, true);

  const writtenSrt = fs.readFileSync(
    path.join(env.projectContext.projectDirectory, 'subtitles', 'phrase.srt'),
    'utf8',
  );
  assert.strictEqual(writtenSrt, capcutAct?.output?.phraseSrt);

  // Case chưa chọn draftName -> lỗi CAPCUT_DRAFT_MISSING
  const missingGraph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'capcut-1',
        type: 'podcast.capcut-parser',
        position: { x: 260, y: 0 },
        data: { label: 'CapCut Parser', draftName: '' },
      },
    ],
    edges: [
      {
        id: 'e1',
        source: 'start-1',
        sourceHandle: 'trigger',
        target: 'capcut-1',
        targetHandle: 'trigger',
      },
    ],
  };

  const failedRun = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: missingGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(failedRun.instance.status, 'failed');
  const failedAct = failedRun.nodeStates.find((n) => n.activityId === 'capcut-1');
  assert.strictEqual(failedAct?.error?.code, 'CAPCUT_DRAFT_MISSING');
});

test('GraphWorkflowEngine runs podcast.srt-validate non-blocking, supports autoFixFromRef, filePath reading and ForEach routing', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-srt-validate-graph-'));

  const env = await createTestEnvironment(tempRoot);
  t.after(() => {
    try {
      env.database.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
  const refSrt = [
    '1\n00:00:01,000 --> 00:00:03,000\nCâu gốc 1',
    '2\n00:00:03,500 --> 00:00:06,000\nCâu gốc 2',
  ].join('\n\n');

  const projectSubDir = path.join(env.projectContext.projectDirectory, 'subtitles');
  fs.mkdirSync(projectSubDir, { recursive: true });
  fs.writeFileSync(path.join(projectSubDir, 'ref.srt'), refSrt, 'utf8');
  fs.writeFileSync(
    path.join(projectSubDir, 'en.srt'),
    '1\n00:00:01,000 --> 00:00:03,000\nLine 1\n\n2\n00:00:03,500 --> 00:00:06,000\nLine 2',
    'utf8',
  );
  fs.writeFileSync(
    path.join(projectSubDir, 'fr.srt'),
    '1\n00:00:01,200 --> 00:00:03,000\nLigne 1 (lệch diff)\n\n2\n00:00:03,500 --> 00:00:06,000\nLigne 2',
    'utf8',
  );
  fs.writeFileSync(
    path.join(projectSubDir, 'es.srt'),
    '1\n00:00:01,000 --> 00:00:03,000\nLínea 1 (thiếu block 2)',
    'utf8',
  );

  // 1. Chạy qua ForEach 3 file (en hợp lệ, fr lệch diff, es thiếu block) -> không dừng flow, gom đủ 3 kết quả
  const loopGraph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'read-ref',
        type: 'flow.file-read',
        position: { x: 160, y: 0 },
        data: { label: 'Read Ref', relativePath: 'subtitles/ref.srt' },
      },
      {
        id: 'var-files',
        type: 'flow.variable',
        position: { x: 160, y: 180 },
        data: {
          label: 'Files',
          mode: 'set',
          variableName: 'files',
          initialValue: 'subtitles/en.srt\nsubtitles/fr.srt\nsubtitles/es.srt',
        },
      },
      {
        id: 'fe-1',
        type: 'flow.for-each',
        position: { x: 360, y: 180 },
        data: { label: 'ForEach', inputFormat: 'newline', concurrency: 1 },
      },
      {
        id: 'val-1',
        type: 'podcast.srt-validate',
        position: { x: 600, y: 180 },
        data: { label: 'Validate SRT', autoFixFromRef: false, checkIntegrity: true },
      },
      {
        id: 'collect-1',
        type: 'flow.collect',
        position: { x: 840, y: 180 },
        data: { label: 'Collect' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'read-ref', targetHandle: 'trigger' },
      { id: 'e2', source: 'start-1', sourceHandle: 'trigger', target: 'var-files', targetHandle: 'trigger' },
      { id: 'e3', source: 'var-files', sourceHandle: 'value', target: 'fe-1', targetHandle: 'items' },
      { id: 'e4', source: 'fe-1', sourceHandle: 'item', target: 'val-1', targetHandle: 'filePath' },
      { id: 'e5', source: 'read-ref', sourceHandle: 'content', target: 'val-1', targetHandle: 'refSrt' },
      { id: 'e6', source: 'val-1', sourceHandle: 'report', target: 'collect-1', targetHandle: 'item' },
    ],
  };

  const loopRun = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: loopGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(loopRun.instance.status, 'completed');

  const valActs = loopRun.nodeStates.filter((n) => n.activityId === 'val-1');
  assert.strictEqual(valActs.length, 3);
  assert.strictEqual(valActs[0].output?.report?.label, 'en.srt');
  assert.strictEqual(valActs[0].output?.report?.isValid, true);
  assert.strictEqual(valActs[1].output?.report?.label, 'fr.srt');
  assert.strictEqual(valActs[1].output?.report?.isValid, false);
  assert.strictEqual(valActs[1].output?.report?.fixableCount, 1);
  assert.strictEqual(valActs[2].output?.report?.label, 'es.srt');
  assert.strictEqual(valActs[2].output?.report?.errors?.[0]?.type, 'missing_block');

  // Cập nhật lại kết quả sau khi Quick Fix cho fr.srt via workflowService
  const frAct = valActs[1];
  const fixedFrSrt = '1\n00:00:01,000 --> 00:00:03,000\nLigne 1 (fixed)\n\n2\n00:00:03,500 --> 00:00:06,000\nLigne 2';
  const updatedFr = env.workflowService.updateSrtValidateActivityResult({
    instanceId: loopRun.instance.instanceId,
    activityId: 'val-1',
    executionId: frAct.executionId,
    srt: fixedFrSrt,
    report: {
      isValid: true,
      errorCount: 0,
      fixableCount: 0,
      fixedCount: 1,
      autoFixed: true,
      blockCount: 2,
      refBlockCount: 2,
      hasRefSrt: true,
      filePath: 'subtitles/fr.srt',
      label: 'fr.srt',
      errors: [],
    },
  });
  assert.strictEqual(updatedFr?.output?.report?.isValid, true);

  // 2. Chạy đơn với autoFixFromRef = true + rẽ nhánh valid/invalid
  const autoFixGraph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'read-ref',
        type: 'flow.file-read',
        position: { x: 160, y: 0 },
        data: { label: 'Read Ref', relativePath: 'subtitles/ref.srt' },
      },
      {
        id: 'val-auto',
        type: 'podcast.srt-validate',
        position: { x: 380, y: 0 },
        data: { label: 'Validate Auto', autoFixFromRef: true, checkIntegrity: true },
      },
      {
        id: 'write-valid',
        type: 'flow.file-write',
        position: { x: 640, y: -80 },
        data: { label: 'Save Valid', relativePathTemplate: 'subtitles/fr_fixed.srt' },
      },
      {
        id: 'disp-invalid',
        type: 'flow.display',
        position: { x: 640, y: 80 },
        data: { label: 'Display Invalid' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'read-ref', targetHandle: 'trigger' },
      { id: 'e2', source: 'read-ref', sourceHandle: 'content', target: 'val-auto', targetHandle: 'refSrt' },
      { id: 'e3', source: 'val-auto', sourceHandle: 'valid', target: 'write-valid', targetHandle: 'content' },
      { id: 'e4', source: 'val-auto', sourceHandle: 'invalid', target: 'disp-invalid', targetHandle: 'data' },
    ],
  };
  // Gắn thêm read-fr làm cổng srt cho val-auto
  autoFixGraph.nodes.push({
    id: 'read-fr',
    type: 'flow.file-read',
    position: { x: 160, y: 140 },
    data: { label: 'Read FR', relativePath: 'subtitles/fr.srt' },
  });
  autoFixGraph.edges.push(
    { id: 'e5', source: 'start-1', sourceHandle: 'trigger', target: 'read-fr', targetHandle: 'trigger' },
    { id: 'e6', source: 'read-fr', sourceHandle: 'content', target: 'val-auto', targetHandle: 'srt' },
  );

  const autoRun = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: autoFixGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(autoRun.instance.status, 'completed');
  const valAutoAct = autoRun.nodeStates.find((n) => n.activityId === 'val-auto');
  assert.strictEqual(valAutoAct?.output?.report?.isValid, true);
  assert.strictEqual(valAutoAct?.output?.report?.fixedCount, 1);
  // Nhánh valid chạy, nhánh invalid KHÔNG chạy
  const writeValidAct = autoRun.nodeStates.find((n) => n.activityId === 'write-valid');
  const dispInvalidAct = autoRun.nodeStates.find((n) => n.activityId === 'disp-invalid');
  assert.strictEqual(writeValidAct?.status, 'completed');
  assert.strictEqual(dispInvalidAct, undefined);
});

test('Block flow.notify: render template {{data}}/{{vars}}, pass-through data và xử lý failOnError', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-notify-'));

  const env = await createTestEnvironment(tempRoot, async (url) => {
    if (String(url).includes('fail-hook')) {
      return { ok: false, status: 500, async text() { return 'Internal Error'; } };
    }
    return { ok: true, status: 200, async text() { return '{}'; } };
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  env.notificationService.saveSettings({
    webhook: {
      enabled: true,
      url: 'https://fail-hook.example.com/notify',
    },
  });

  // 1. failOnError = false -> lỗi webhook không làm fail workflow, output vẫn pass-through data
  const nonFatalGraph = {
    schemaVersion: 1,
    variables: { episode: 'Tập 42' },
    nodes: [
      { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'eval-1',
        type: 'flow.evaluate',
        position: { x: 180, y: 0 },
        data: { label: 'Payload', expression: '"Kịch bản hoàn tất"' },
      },
      {
        id: 'notify-1',
        type: 'flow.notify',
        position: { x: 380, y: 0 },
        data: {
          label: 'Notify',
          title: 'Báo cáo {{vars.episode}}',
          message: 'Kết quả: {{data}}',
          level: 'success',
          channelMode: 'custom',
          channels: ['in-app', 'webhook'],
          failOnError: false,
        },
      },
      {
        id: 'disp-1',
        type: 'flow.display',
        position: { x: 600, y: 0 },
        data: { label: 'Display' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'eval-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'eval-1', sourceHandle: 'result', target: 'notify-1', targetHandle: 'data' },
      { id: 'e3', source: 'notify-1', sourceHandle: 'done', target: 'disp-1', targetHandle: 'data' },
    ],
  };

  const run1 = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: nonFatalGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(run1.instance.status, 'completed');
  const notifyAct = run1.nodeStates.find((n) => n.activityId === 'notify-1');
  assert.strictEqual(notifyAct?.output?.done?.hasFailures, true);
  assert.deepStrictEqual(notifyAct?.output?.done?.failedChannels, ['webhook']);
  assert.strictEqual(notifyAct?.output?.done?.data, 'Kịch bản hoàn tất');

  const storedList = env.notificationService.listNotifications({ limit: 10 });
  const blockNotif = storedList.items.find((n) => n.source === 'workflow-block');
  assert.ok(blockNotif);
  assert.strictEqual(blockNotif.title, 'Báo cáo Tập 42');
  assert.strictEqual(blockNotif.message, 'Kết quả: Kịch bản hoàn tất');

  // 2. failOnError = true -> workflow phải chuyển sang failed
  const fatalGraph = JSON.parse(JSON.stringify(nonFatalGraph));
  fatalGraph.nodes[2].data.failOnError = true;
  const run2 = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: fatalGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(run2.instance.status, 'failed');
});

test('Block Generate Image (podcast.image-generate): Generate -> Human Review -> Edit & ForEach Collect', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-image-'));

  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const calls = [];
  let failSecondLoopOnce = true;

  const env = await createTestEnvironment(tempRoot, async (url, init) => {
    const parsedBody = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), headers: init?.headers || {}, body: parsedBody });

    if (String(url).endsWith('/v1/models')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            data: [{ id: 'gemini/gemini-3-pro', owned_by: 'gemini' }],
          });
        },
      };
    }

    if (
      String(url).endsWith('/v1/images/generations') ||
      String(url).endsWith('/v1/images/edits')
    ) {
      if (
        failSecondLoopOnce &&
        parsedBody?.prompt?.includes('Cảnh 2')
      ) {
        failSecondLoopOnce = false;
        return {
          ok: false,
          status: 400,
          async text() {
            return JSON.stringify({ error: { message: 'Mock fail scene 2 once' } });
          },
        };
      }

      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            created: 1700000001,
            data: [
              {
                b64_json: pngBase64,
                revised_prompt: `OK: ${parsedBody?.prompt || ''}`,
              },
            ],
          });
        },
      };
    }

    throw new Error(`Unexpected URL in image graph test: ${url}`);
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  // Tạo sẵn 1 ảnh tham chiếu tĩnh trong thư mục project
  const refsDir = path.join(env.project.projectDirectory, 'refs');
  fs.mkdirSync(refsDir, { recursive: true });
  fs.writeFileSync(
    path.join(refsDir, 'style.png'),
    Buffer.from(pngBase64, 'base64'),
  );

  // Flow: Start(topic) -> img-gen (Generate) -> Human Review -> img-edit (Edit với refs/style.png + ảnh từ Review) -> Display
  const chainGraph = {
    schemaVersion: 1,
    variables: { topic: 'Cánh đồng hoa sen' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { topic: 'Cánh đồng hoa sen' } },
      },
      {
        id: 'img-gen',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 240, y: 0 },
        data: {
          label: 'Tạo ảnh gốc',
          promptTemplate: 'Tranh màu nước: {{prompt}}',
          aspectRatio: '16:9',
          outputFormat: 'png',
          relativePathTemplate: 'images/base.png',
          conflictMode: 'overwrite',
        },
      },
      {
        id: 'hr-1',
        type: FLOW_NODE_TYPES.HUMAN_REVIEW,
        position: { x: 520, y: 0 },
        data: { label: 'Duyệt ảnh', title: 'Kiểm tra ảnh', allowEdit: false },
      },
      {
        id: 'img-edit',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 800, y: 0 },
        data: {
          label: 'Sửa ảnh',
          promptTemplate: 'Thêm ánh nắng bình minh',
          referenceImages: ['refs/style.png'],
          aspectRatio: '16:9',
          outputFormat: 'png',
          relativePathTemplate: 'images/edited.png',
          conflictMode: 'overwrite',
          conversationKey: 'edit-session-1',
        },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1080, y: 0 },
        data: { label: 'Xem ảnh' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'topic', target: 'img-gen', targetHandle: 'prompt' },
      { id: 'e2', source: 'img-gen', sourceHandle: 'image', target: 'hr-1', targetHandle: 'data' },
      { id: 'e3', source: 'hr-1', sourceHandle: 'approved', target: 'img-edit', targetHandle: 'image' },
      { id: 'e4', source: 'img-edit', sourceHandle: 'image', target: 'disp-1', targetHandle: 'data' },
    ],
  };

  const pausedState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: chainGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(pausedState.instance.status, 'waiting');
  assert.strictEqual(
    pausedState.waitingTasks[0].metadata.data.relativePath,
    'images/base.png',
  );

  // Approve không gửi editedData -> giữ nguyên object ảnh sang img-edit
  const completedState = await env.workflowService.completeUserTask({
    instanceId: pausedState.instance.instanceId,
    nodeId: 'hr-1',
    decision: 'approve',
    awaitCompletion: true,
  });
  assert.strictEqual(completedState.instance.status, 'completed');
  assert.strictEqual(
    completedState.displayOutputs['disp-1'].data.relativePath,
    'images/edited.png',
  );
  assert.strictEqual(
    completedState.displayOutputs['disp-1'].data.mode,
    'edit',
  );

  const editCall = calls.find((c) => c.url.endsWith('/v1/images/edits'));
  assert.ok(editCall);
  assert.strictEqual(editCall.body.images.length, 2);
  assert.strictEqual(
    editCall.headers['x-codex-turn-metadata'],
    JSON.stringify({ thread_id: 'edit-session-1' }),
  );
  assert.deepStrictEqual(
    completedState.displayOutputs['disp-1'].data.referenceImages,
    ['refs/style.png', 'images/base.png'],
  );

  // Flow ForEach + Generate Image + Retry Iteration + Collect -> Display
  const batchGraph = {
    schemaVersion: 1,
    variables: { scenes: 'Cảnh 1, Cảnh 2' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { scenes: 'Cảnh 1, Cảnh 2' } },
      },
      {
        id: 'fe-1',
        type: FLOW_NODE_TYPES.FOR_EACH,
        position: { x: 240, y: 0 },
        data: { label: 'Lặp cảnh', concurrency: 1, continueOnError: false },
      },
      {
        id: 'img-item',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 520, y: 0 },
        data: {
          label: 'Vẽ cảnh',
          promptTemplate: 'Minh họa {{item}}',
          aspectRatio: '1:1',
          relativePathTemplate: 'images/scene_{{index}}.png',
          conflictMode: 'overwrite',
        },
      },
      {
        id: 'collect-1',
        type: FLOW_NODE_TYPES.COLLECT,
        position: { x: 800, y: 0 },
        data: { label: 'Gom ảnh' },
      },
      {
        id: 'disp-batch',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1060, y: 0 },
        data: { label: 'Gallery' },
      },
    ],
    edges: [
      { id: 'b1', source: 'start-1', sourceHandle: 'scenes', target: 'fe-1', targetHandle: 'items' },
      { id: 'b2', source: 'fe-1', sourceHandle: 'item', target: 'img-item', targetHandle: 'prompt' },
      { id: 'b3', source: 'img-item', sourceHandle: 'image', target: 'collect-1', targetHandle: 'item' },
      { id: 'b4', source: 'collect-1', sourceHandle: 'list', target: 'disp-batch', targetHandle: 'data' },
    ],
  };

  const failedBatch = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: batchGraph,
    awaitCompletion: true,
  });
  assert.strictEqual(failedBatch.instance.status, 'failed');

  const retriedBatch = await env.workflowService.retryIteration({
    instanceId: failedBatch.instance.instanceId,
    forEachNodeId: 'fe-1',
    itemIndex: 1,
    awaitCompletion: true,
  });
  assert.strictEqual(retriedBatch.instance.status, 'completed');
  const gallery = retriedBatch.displayOutputs['disp-batch'].data;
  assert.strictEqual(gallery.length, 2);
  assert.strictEqual(gallery[0].relativePath, 'images/scene_1.png');
  assert.strictEqual(gallery[1].relativePath, 'images/scene_2.png');
});

test('Human Review sửa ảnh theo conversationUrl, hỗ trợ rẽ nhánh và chọn Bản chốt qua cổng approved', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-hr-img-'));

  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const httpCalls = [];

  const env = await createTestEnvironment(tempRoot, async (url, init) => {
    const parsedBody = init?.body ? JSON.parse(init.body) : null;
    if (String(url).endsWith('/v1/models')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            data: [
              { id: 'gemini/4-hydrogen', owned_by: 'gemini' },
              { id: 'gemini/4-neon', owned_by: 'gemini' },
            ],
          });
        },
      };
    }

    if (
      String(url).endsWith('/v1/images/generations') ||
      String(url).endsWith('/v1/images/edits')
    ) {
      httpCalls.push({ url: String(url), body: parsedBody });
      const convUrl =
        parsedBody?.conversation_url ||
        'https://gemini.google.com/app/aa7954fcb16251e8';
      const convId = parsedBody?.conversation_id || 'aa7954fcb16251e8';
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            created: 1700000001,
            conversation_id: convId,
            conversation_url: convUrl,
            data: [
              {
                b64_json: pngBase64,
                revised_prompt: parsedBody?.prompt || '',
              },
            ],
          });
        },
      };
    }

    throw new Error(`Unexpected URL in hr image test: ${url}`);
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const projectContext = {
    projectId: env.project.id,
    projectDirectory: env.project.projectDirectory,
  };

  const reviewGraph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: {} },
      },
      {
        id: 'img-1',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 240, y: 0 },
        data: {
          label: 'Tạo thumbnail',
          promptTemplate: 'Tạo thumbnail podcast',
          aspectRatio: '16:9',
          model: 'gemini/4-hydrogen',
          relativePathTemplate: 'images/thumb.png',
        },
      },
      {
        id: 'hr-1',
        type: FLOW_NODE_TYPES.HUMAN_REVIEW,
        position: { x: 500, y: 0 },
        data: { label: 'Duyệt ảnh', title: 'Duyệt thumbnail', allowEdit: true },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 760, y: 0 },
        data: { label: 'Approved Output' },
      },
    ],
    edges: [
      { id: 'r1', source: 'start-1', sourceHandle: 'trigger', target: 'img-1', targetHandle: 'trigger' },
      { id: 'r2', source: 'img-1', sourceHandle: 'image', target: 'hr-1', targetHandle: 'data' },
      { id: 'r3', source: 'hr-1', sourceHandle: 'approved', target: 'disp-1', targetHandle: 'data' },
    ],
  };

  const waitingState = await env.workflowService.startWorkflow({
    projectContext,
    graph: reviewGraph,
    awaitCompletion: true,
  });

  assert.strictEqual(waitingState.instance.status, 'waiting');
  const firstTask = waitingState.waitingTasks[0];
  assert.strictEqual(
    firstTask.metadata.conversationUrl,
    'https://gemini.google.com/app/aa7954fcb16251e8',
  );
  assert.strictEqual(firstTask.metadata.conversationId, 'aa7954fcb16251e8');
  assert.strictEqual(firstTask.metadata.imageRevisions.length, 1);

  // Lượt sửa 1: tiếp tục ảnh mới nhất trong cùng conversationUrl với model khác -> /v1/images/generations (không gửi referenceImages)
  const refined1 = await env.workflowService.refineHumanReviewImage({
    instanceId: waitingState.instance.instanceId,
    prompt: 'Đổi nền tối hơn và chữ màu vàng',
    model: 'gemini/4-neon',
  });
  assert.ok(httpCalls[1].url.endsWith('/v1/images/generations'));
  assert.strictEqual(
    httpCalls[1].body.conversation_url,
    'https://gemini.google.com/app/aa7954fcb16251e8',
  );
  assert.strictEqual(httpCalls[1].body.model, 'gemini/4-neon');
  assert.strictEqual(httpCalls[1].body.images, undefined);
  assert.strictEqual(
    refined1.waitingTasks[0].metadata.data.relativePath,
    'images/thumb_v2.png',
  );
  assert.strictEqual(refined1.waitingTasks[0].metadata.imageRevisions.length, 2);

  // Lượt sửa 2: rẽ nhánh từ ảnh gốc ban đầu (images/thumb.png) -> tự động đính kèm referenceImages (/v1/images/edits)
  const refined2 = await env.workflowService.refineHumanReviewImage({
    instanceId: waitingState.instance.instanceId,
    prompt: 'Thử font chữ khác từ ảnh gốc',
    targetRelativePath: 'images/thumb.png',
  });
  assert.ok(httpCalls[2].url.endsWith('/v1/images/edits'));
  assert.strictEqual(
    httpCalls[2].body.conversation_url,
    'https://gemini.google.com/app/aa7954fcb16251e8',
  );
  assert.strictEqual(httpCalls[2].body.images.length, 1);
  assert.strictEqual(
    refined2.waitingTasks[0].metadata.data.relativePath,
    'images/thumb_v3.png',
  );
  assert.strictEqual(refined2.waitingTasks[0].metadata.imageRevisions.length, 3);

  // Chọn lại bản v2 làm Bản chốt rồi Approve
  const selectedV2 = env.workflowService.selectHumanReviewImage({
    instanceId: waitingState.instance.instanceId,
    relativePath: 'images/thumb_v2.png',
  });
  assert.strictEqual(
    selectedV2.waitingTasks[0].metadata.data.relativePath,
    'images/thumb_v2.png',
  );

  const completed = await env.workflowService.completeUserTask({
    instanceId: waitingState.instance.instanceId,
    decision: 'approve',
    awaitCompletion: true,
  });
  assert.strictEqual(completed.instance.status, 'completed');
  assert.strictEqual(
    completed.displayOutputs['disp-1'].data.relativePath,
    'images/thumb_v2.png',
  );
  assert.strictEqual(
    completed.displayOutputs['disp-1'].data.conversationUrl,
    'https://gemini.google.com/app/aa7954fcb16251e8',
  );
});

test('Block Generate Image (podcast.image-generate) xuất cổng conversationUrl để nối tiếp sang block sau', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-img-convurl-'));

  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const httpCalls = [];

  const fetchImpl = async (url, init = {}) => {
    const parsedBody =
      init && typeof init.body === 'string' ? JSON.parse(init.body) : null;
    httpCalls.push({ url: String(url), body: parsedBody });
    const convUrl =
      parsedBody?.conversation_url ||
      'https://gemini.google.com/app/imgconvurl001';
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          created: 1730000000,
          conversation_id: 'imgconvurl001',
          conversation_url: convUrl,
          data: [
            {
              b64_json: tinyPngBase64,
              revised_prompt: parsedBody?.prompt || '',
            },
          ],
        });
      },
    };
  };

  const env = await createTestEnvironment(tempRoot, fetchImpl);
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const graph = {
    schemaVersion: 1,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: {} },
      },
      {
        id: 'img-1',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 240, y: 0 },
        data: {
          label: 'Tạo ảnh gốc',
          model: 'gemini/4-hydrogen',
          promptTemplate: 'Vẽ nhân vật podcast ngồi bàn thu âm',
          relativePathTemplate: 'images/base.png',
        },
      },
      {
        id: 'img-2',
        type: FLOW_NODE_TYPES.IMAGE_GENERATE,
        position: { x: 520, y: 0 },
        data: {
          label: 'Sửa ảnh cùng thread',
          model: 'gemini/4-hydrogen',
          promptTemplate: 'Đổi ánh sáng sang tông xanh ban đêm',
          relativePathTemplate: 'images/edited.png',
        },
      },
      {
        id: 'disp-url',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 800, y: 0 },
        data: { label: 'URL phiên ảnh' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'img-1', targetHandle: 'trigger' },
      { id: 'e2', source: 'img-1', sourceHandle: 'image', target: 'img-2', targetHandle: 'image' },
      { id: 'e3', source: 'img-1', sourceHandle: 'conversationUrl', target: 'img-2', targetHandle: 'conversationKey' },
      { id: 'e4', source: 'img-2', sourceHandle: 'conversationUrl', target: 'disp-url', targetHandle: 'data' },
    ],
  };

  const state = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    awaitCompletion: true,
  });

  assert.strictEqual(state.instance.status, 'completed');
  assert.strictEqual(httpCalls.length, 2);
  assert.ok(httpCalls[0].url.endsWith('/v1/images/generations'));
  assert.ok(httpCalls[1].url.endsWith('/v1/images/edits'));
  assert.strictEqual(
    httpCalls[1].body.conversation_url,
    'https://gemini.google.com/app/imgconvurl001',
  );
  assert.strictEqual(
    state.displayOutputs['disp-url'].data,
    'https://gemini.google.com/app/imgconvurl001',
  );
});

test('Startup recovery dọn workflow running treo (giữ waiting), cancel() hủy instance mồ côi & abortAllActiveRunsForShutdown()', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-wf-recovery-'));

  const env = await createTestEnvironment(tempRoot, async (_url, options = {}) => {
    // Giữ request Scenario treo để test abortAllActiveRunsForShutdown
    await new Promise((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const timer = setTimeout(resolve, 15000);
      options.signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new Error('Aborted'));
        },
        { once: true },
      );
    });
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ id: 'never', output_text: 'unused' });
      },
    };
  });
  t.after(() => { try { env.database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  // 1. Tạo 1 workflow đang 'running' (mồ côi) và 1 workflow đang 'waiting' (Human Review)
  env.store.createWorkflowInstance({
    instanceId: 'wf-zombie-running',
    projectId: env.projectContext.projectId,
    projectDirectory: env.projectContext.projectDirectory,
    status: 'running',
    metadata: { engine: 'json-graph-v1', graph: { schemaVersion: 2, nodes: [], edges: [] } },
  });
  env.store.upsertWorkflowActivityState({
    instanceId: 'wf-zombie-running',
    activityId: 'scen-1a',
    executionId: 'wf-zombie-running:scen-1a:v1',
    type: FLOW_NODE_TYPES.SCENARIO,
    name: '1a. Tạo kịch bản',
    status: 'running',
  });

  env.store.createWorkflowInstance({
    instanceId: 'wf-waiting-hr',
    projectId: 'proj-waiting-hr',
    projectDirectory: tempRoot,
    status: 'waiting',
    metadata: { engine: 'json-graph-v1', graph: { schemaVersion: 2, nodes: [], edges: [] } },
  });

  const recovery = new DurableExecutionRecovery({
    store: env.store,
    taskRunner: env.graphEngine.taskRunner,
    logger: { info() {}, warn() {}, error() {} },
  });
  const report = recovery.reconcileStartup();

  assert.strictEqual(report.reconciledWorkflows, 1);
  const recoveredZombie = env.store.getWorkflowInstance('wf-zombie-running');
  assert.strictEqual(recoveredZombie.status, 'failed');
  assert.strictEqual(recoveredZombie.error?.code, 'WORKFLOW_INTERRUPTED_AFTER_RESTART');
  assert.strictEqual(
    env.store.getActiveWorkflowInstanceByProject(env.projectContext.projectId),
    null,
  );
  const zombieAct = env.store.getWorkflowActivityState({
    instanceId: 'wf-zombie-running',
    activityId: 'scen-1a',
    executionId: 'wf-zombie-running:scen-1a:v1',
  });
  assert.strictEqual(zombieAct.status, 'failed');
  assert.strictEqual(zombieAct.error?.code, 'WORKFLOW_INTERRUPTED_AFTER_RESTART');

  // Human Review đang chờ duyệt phải được giữ nguyên
  assert.strictEqual(env.store.getWorkflowInstance('wf-waiting-hr').status, 'waiting');

  // 2. Test cancel() trên một instance 'running' mồ côi không nằm trong activeRuns
  env.store.createWorkflowInstance({
    instanceId: 'wf-orphan-cancel',
    projectId: env.projectContext.projectId,
    projectDirectory: env.projectContext.projectDirectory,
    status: 'running',
    metadata: { engine: 'json-graph-v1', graph: { schemaVersion: 2, nodes: [], edges: [] } },
  });
  env.store.upsertWorkflowActivityState({
    instanceId: 'wf-orphan-cancel',
    activityId: 'tts-1',
    executionId: 'wf-orphan-cancel:tts-1:item-0',
    type: FLOW_NODE_TYPES.TTS_CHUNK,
    name: '3. Tạo voice chunk',
    status: 'running',
  });

  const cancelledState = await env.graphEngine.cancel('wf-orphan-cancel');
  assert.strictEqual(cancelledState.instance.status, 'cancelled');
  assert.strictEqual(cancelledState.instance.error?.code, 'WORKFLOW_CANCELLED');
  assert.strictEqual(
    env.store.getActiveWorkflowInstanceByProject(env.projectContext.projectId),
    null,
  );
  const cancelledAct = env.store.getWorkflowActivityState({
    instanceId: 'wf-orphan-cancel',
    activityId: 'tts-1',
    executionId: 'wf-orphan-cancel:tts-1:item-0',
  });
  assert.strictEqual(cancelledAct.status, 'failed');
  assert.strictEqual(cancelledAct.error?.code, 'WORKFLOW_CANCELLED');

  // 3. Test abortAllActiveRunsForShutdown() đồng bộ trước khi đóng DB lúc quit app
  const liveGraph = {
    schemaVersion: 2,
    variables: { topic: 'Shutdown Test' },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 0, y: 0 },
        data: { label: 'Start', variables: { topic: 'Shutdown Test' } },
      },
      {
        id: 'scen-1',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 240, y: 0 },
        data: {
          label: 'Run Scenario',
          scenarioId: 'scen-1',
          variableBindings: {
            topic: { mode: 'ref', nodeId: 'start-1', path: 'variables.topic' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-1', targetHandle: 'in' },
    ],
  };

  const startedState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph: liveGraph,
    awaitCompletion: false,
  });
  const liveId = startedState.instance.instanceId;
  // Đợi async loop tiến vào Scenario đang chờ gateway
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(env.graphEngine.activeRuns.has(liveId));

  env.graphEngine.abortAllActiveRunsForShutdown();
  assert.strictEqual(env.graphEngine.activeRuns.size, 0);

  const afterShutdown = env.store.getWorkflowInstance(liveId);
  assert.strictEqual(afterShutdown.status, 'failed');
  assert.strictEqual(afterShutdown.error?.code, 'WORKFLOW_INTERRUPTED_ON_QUIT');
  assert.strictEqual(
    env.store.getActiveWorkflowInstanceByProject(env.projectContext.projectId),
    null,
  );
});

test('ForEach batch retry nhiều phần tử lỗi (itemIndices) chỉ chạy lại các mục lỗi và hoàn tất flow', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-graph-foreach-batch-retry-'));
  const wavBase64 = createSilentWavBase64(0.2);
  let ttsCalls = 0;
  let allowAllSuccess = false;

  const fetchMock = async (url) => {
    if (url.endsWith('/v2/responses')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-batch-retry',
            conversation_key: 'conv-batch-retry',
            output_text:
              'Speaker 1: Câu mở đầu số một rất hay.\n' +
              'Speaker 2: Đáp lại câu số một.\n' +
              'Speaker 1: Câu số hai sẽ bị lỗi lần đầu.\n' +
              'Speaker 2: Đáp lại câu số hai.\n' +
              'Speaker 1: Câu số ba chạy bình thường.\n' +
              'Speaker 2: Đáp lại câu số ba.\n' +
              'Speaker 1: Câu số bốn cũng bị lỗi lần đầu.\n' +
              'Speaker 2: Đáp lại câu số bốn.',
          });
        },
      };
    }
    if (url.includes(':streamGenerateContent')) {
      ttsCalls += 1;
      // Lần đầu chạy 4 phần tử: cho lần gọi 2 và 4 lỗi 422
      if (!allowAllSuccess && (ttsCalls === 2 || ttsCalls === 4)) {
        return {
          ok: false,
          status: 422,
          async text() {
            return `TTS Gateway 422 error at call ${ttsCalls}`;
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            modelVersion: 'gemini-2.5-pro-preview-tts',
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'audio/wav',
                        data: wavBase64,
                      },
                    },
                  ],
                },
              },
            ],
          });
        },
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const env = await createTestEnvironment(tempRoot, fetchMock);
  t.after(() => {
    try {
      env.database.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  const graph = createDefaultPodcastFlowGraph();
  const scenarioNode = graph.nodes.find((n) => n.id === 'scenario-1');
  scenarioNode.data.scenarioId = 'scen-1';
  const splitNode = graph.nodes.find((n) => n.id === 'split-1');
  splitNode.data.chunkCount = 4;
  splitNode.data.regexRules = ['^\\s*(?:Speaker 1|Speaker 2)\\s*[:：]'];
  const forEachNode = graph.nodes.find((n) => n.id === 'foreach-1');
  forEachNode.data.continueOnError = true;
  forEachNode.data.concurrency = 2;
  const ttsNode = graph.nodes.find((n) => n.id === 'tts-1');
  ttsNode.data.profile = {
    InputValue1: 'Speaker 1',
    InputValue2: 'Speaker 2',
    Voice1: 'Charon',
    Voice2: 'Aoede',
  };

  const failedState = await env.workflowService.startWorkflow({
    projectContext: env.projectContext,
    graph,
    inputVariables: { topic: 'Batch Retry Test' },
    awaitCompletion: true,
  });

  assert.strictEqual(failedState.instance.status, 'completed');
  assert.strictEqual(ttsCalls, 4);

  const loopBefore = failedState.nodeStates.find((a) => a.activityId === 'foreach-1');
  const itersBefore = loopBefore?.metadata?.iterations || [];
  assert.strictEqual(itersBefore.length, 4);
  const failedIndices = itersBefore.filter((it) => it.status === 'failed').map((it) => it.index);
  assert.strictEqual(failedIndices.length, 2);

  allowAllSuccess = true;
  const retriedState = await env.workflowService.retryIteration({
    instanceId: failedState.instance.instanceId,
    forEachNodeId: 'foreach-1',
    itemIndices: failedIndices,
    awaitCompletion: true,
  });

  assert.strictEqual(
    ttsCalls,
    6,
    'Chỉ được chạy lại đúng 2 phần tử lỗi, không chạy lại các phần tử đã thành công',
  );
  assert.strictEqual(retriedState.instance.status, 'completed');
  assert.strictEqual(env.executionGuard.isBusy(), false);

  const loopAfter = retriedState.nodeStates.find((a) => a.activityId === 'foreach-1');
  const itersAfter = loopAfter?.metadata?.iterations || [];
  assert.strictEqual(itersAfter.length, 4);
  assert.ok(itersAfter.every((it) => it.status === 'completed'));
  for (const idx of failedIndices) {
    assert.strictEqual(itersAfter[idx].retryCount, 1);
  }
  const okIndices = itersAfter
    .filter((it) => !failedIndices.includes(it.index))
    .map((it) => it.index);
  for (const idx of okIndices) {
    assert.strictEqual(itersAfter[idx].retryCount, 0);
  }
});


