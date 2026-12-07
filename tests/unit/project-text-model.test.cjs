'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { FLOW_NODE_TYPES } = require('../../electron/workflow-graph/graph-schema.cjs');
const { GraphWorkflowEngine } = require('../../electron/workflow-graph/graph-workflow-engine.cjs');
const { WorkflowService } = require('../../electron/workflow-service.cjs');
const { DurableExecutionDatabase } = require('../../electron/durable-execution-database.cjs');
const { DurableExecutionStore } = require('../../electron/durable-execution-store.cjs');
const { DurableTaskRunner } = require('../../electron/durable-task-runner.cjs');
const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');
const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const { SpeechGatewayService } = require('../../electron/speech-gateway-service.cjs');
const { ImageGatewayService } = require('../../electron/image-gateway-service.cjs');
const { ConversationService } = require('../../electron/conversation-service.cjs');
const { splitScriptIntoChunks } = require('../../electron/text-chunker.cjs');
const {
  TaskExecutorRegistry,
  WorkflowScenarioRunner,
  registerDefaultTaskExecutors,
} = require('../../electron/task-executors/index.cjs');
const {
  extractTextProviderFromModel,
  buildInitialProjectTextSettings,
  resolveProjectTextConfig,
} = require('../../electron/project-text-model.cjs');

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function createTestHarness(tempRoot, { projectSettings = {}, gatewaySettings = {} } = {}) {
  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const recordedRequests = [];
  const fetchImpl = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    recordedRequests.push({ url: String(url), body });

    if (String(url).endsWith('/v2/responses')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: `resp_${recordedRequests.length}`,
            model: body.model,
            output_text: `Echo (${body.model} / ${body.reasoning || 'none'})`,
            conversation_key: body.conversation_key || 'conv-key-1',
            conversation_id: body.conversation_id || 'conv-id-1',
            conversation_url: 'https://aistudio.google.com/prompts/conv-id-1',
          });
        },
      };
    }

    if (String(url).includes('/v1/images/')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            model: body.model,
            data: [{ b64_json: TINY_PNG_BUFFER.toString('base64') }],
          });
        },
      };
    }

    return {
      ok: true,
      status: 200,
      async text() {
        return '{}';
      },
    };
  };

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
  const webGatewayService = new WebGatewayService(userDataPath, { fetchImpl });
  if (Object.keys(gatewaySettings).length > 0) {
    webGatewayService.saveSettings(gatewaySettings);
  }

  const projectManager = new ProjectManager(userDataPath);
  const project = projectManager.createProject({
    name: 'Test Project Text Model',
    parentDirectory: projectsDir,
    settings: projectSettings,
  });
  const projectFileService = new ProjectFileService(projectManager);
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
  const conversationService = new ConversationService({
    database,
    webGatewayService,
    projectManager,
    domainEventBus: eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });
  const scenarioRunner = new WorkflowScenarioRunner({
    webGatewayService,
    projectManager,
    projectFileService,
    executionGuard,
    conversationService,
    logger: { info() {}, warn() {}, error() {} },
  });
  const registry = registerDefaultTaskExecutors(new TaskExecutorRegistry(), {
    scenarioRunner,
    speechService,
    imageService,
    projectManager,
    splitScript: splitScriptIntoChunks,
  });
  const taskRunner = new DurableTaskRunner({
    registry,
    store,
    logger: { info() {}, warn() {}, error() {} },
  });
  const engine = new GraphWorkflowEngine({
    store,
    taskRunner,
    executionGuard,
    scenarioLibraryService: {
      getScenario(id) {
        return {
          id,
          title: 'Test Scenario',
          prompt: 'Hello {{topic}}',
        };
      },
    },
    speechService,
    projectFileService,
    projectManager,
    webGatewayService,
    conversationService,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });

  const workflowService = new WorkflowService({
    store,
    graphEngine: engine,
    taskExecutorRegistry: registry,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });

  return {
    database,
    projectManager,
    project,
    webGatewayService,
    conversationService,
    engine,
    workflowService,
    recordedRequests,
  };
}

test('extractTextProviderFromModel chuẩn hóa đúng provider cho các định dạng model', () => {
  assert.strictEqual(extractTextProviderFromModel('ai-studio/gemini-4-hydrogen'), 'ai-studio');
  assert.strictEqual(extractTextProviderFromModel('ai-studio-pw/gemini-4-hydrogen'), 'ai-studio');
  assert.strictEqual(extractTextProviderFromModel('gemini/4-hydrogen'), 'gemini');
  assert.strictEqual(extractTextProviderFromModel('chatgpt/gpt-6.2'), 'chatgpt');
  assert.strictEqual(extractTextProviderFromModel('duck-ai/gpt-6-luna'), 'duck-ai');
  assert.strictEqual(extractTextProviderFromModel('m365-copilot'), 'm365-copilot');
  assert.strictEqual(extractTextProviderFromModel('m365-copilot/gpt-5.6'), 'm365-copilot');
});

test('ProjectManager cho phép đổi textModel mặc định sang mọi provider và vẫn kiểm tra reasoning hợp lệ', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-proj-free-'));
  try {
    const userDataPath = path.join(tempRoot, 'userData');
    const projectsDir = path.join(tempRoot, 'projects');
    fs.mkdirSync(userDataPath, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });

    const gateway = new WebGatewayService(userDataPath);
    gateway.saveSettings({
      defaultTextModel: 'ai-studio/gemini-4-hydrogen',
      defaultReasoning: 'high',
    });
    const pm = new ProjectManager(userDataPath);

    const initialSettings = buildInitialProjectTextSettings({}, gateway);
    assert.deepStrictEqual(initialSettings, {
      textProvider: 'ai-studio',
      textModel: 'ai-studio/gemini-4-hydrogen',
      textReasoning: 'high',
    });

    const created = pm.createProject({
      name: 'Flexible Project',
      parentDirectory: projectsDir,
      settings: initialSettings,
    });
    assert.strictEqual(created.settings.textProvider, 'ai-studio');

    // Đổi tự do sang provider khác (chatgpt) -> hợp lệ và tự đồng bộ textProvider
    const updatedChatgpt = pm.saveSettings({
      textModel: 'chatgpt/gpt-6.2',
      textReasoning: 'medium',
    });
    assert.strictEqual(updatedChatgpt.settings.textProvider, 'chatgpt');
    assert.strictEqual(updatedChatgpt.settings.textModel, 'chatgpt/gpt-6.2');
    assert.strictEqual(updatedChatgpt.settings.textReasoning, 'medium');

    // Đổi tiếp sang gemini -> hợp lệ
    const updatedGemini = pm.saveSettings({
      textModel: 'gemini/4-hydrogen',
      textReasoning: 'low',
    });
    assert.strictEqual(updatedGemini.settings.textProvider, 'gemini');
    assert.strictEqual(updatedGemini.settings.textModel, 'gemini/4-hydrogen');
    assert.strictEqual(updatedGemini.settings.textReasoning, 'low');

    // Reasoning không hợp lệ vẫn bị chặn
    assert.throws(
      () =>
        pm.saveSettings({
          textReasoning: 'ultra',
        }),
      (err) => err.code === 'INVALID_REASONING',
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Run Scenario và Send Prompt (phiên mới) dùng node.data.model/reasoning override và fallback mặc định Project; không ảnh hưởng Generate Image', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-block-override-'));
  let harness;
  try {
    harness = await createTestHarness(tempRoot, {
      gatewaySettings: {
        defaultTextModel: 'ai-studio/gemini-4-hydrogen',
        defaultReasoning: 'high',
        defaultImageModel: 'gemini/4-hydrogen',
      },
      projectSettings: {
        textProvider: 'ai-studio',
        textModel: 'ai-studio/gemini-4-hydrogen',
        textReasoning: 'high',
      },
    });

    const graph = {
      schemaVersion: 2,
      variables: {},
      nodes: [
        { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: { variables: {} } },
        {
          id: 'scen-1',
          type: FLOW_NODE_TYPES.SCENARIO,
          position: { x: 200, y: 0 },
          data: {
            scenarioId: 'sc-1',
            model: 'chatgpt/gpt-6.2',
            reasoning: 'low',
            values: { topic: 'Tết' },
          },
        },
        {
          id: 'prompt-override',
          type: FLOW_NODE_TYPES.SEND_PROMPT,
          position: { x: 400, y: 0 },
          data: {
            promptTemplate: 'Dịch nhanh: {{prompt}}',
            model: 'duck-ai/gpt-6-luna',
            reasoning: 'medium',
            inputBindings: {
              prompt: { mode: 'ref', nodeId: 'scen-1', path: 'script' },
            },
          },
        },
        {
          id: 'prompt-default',
          type: FLOW_NODE_TYPES.SEND_PROMPT,
          position: { x: 600, y: 0 },
          data: {
            promptTemplate: 'Tóm tắt: {{prompt}}',
            inputBindings: {
              prompt: { mode: 'ref', nodeId: 'prompt-override', path: 'response' },
            },
          },
        },
        {
          id: 'img-1',
          type: FLOW_NODE_TYPES.IMAGE_GENERATE,
          position: { x: 800, y: 0 },
          data: {
            promptTemplate: 'Draw tea cup',
            model: 'gemini/4-neon',
            aspectRatio: '16:9',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-1', targetHandle: 'in' },
        { id: 'e2', source: 'scen-1', sourceHandle: 'out', target: 'prompt-override', targetHandle: 'in' },
        { id: 'e3', source: 'prompt-override', sourceHandle: 'out', target: 'prompt-default', targetHandle: 'in' },
        { id: 'e4', source: 'prompt-default', sourceHandle: 'out', target: 'img-1', targetHandle: 'in' },
      ],
    };

    const runResult = await harness.workflowService.startWorkflow({
      projectContext: harness.projectManager.resolveProjectContext(harness.project.id),
      graph,
      awaitCompletion: true,
    });

    assert.strictEqual(runResult.instance.status, 'completed');

    const v2Calls = harness.recordedRequests.filter((r) => r.url.endsWith('/v2/responses'));
    const imageCalls = harness.recordedRequests.filter((r) => r.url.includes('/v1/images/'));

    assert.strictEqual(v2Calls.length, 3);
    assert.strictEqual(v2Calls[0].body.model, 'chatgpt/gpt-6.2');
    assert.strictEqual(v2Calls[0].body.reasoning, 'low');
    assert.strictEqual(v2Calls[1].body.model, 'duck-ai/gpt-6-luna');
    assert.strictEqual(v2Calls[1].body.reasoning, 'medium');
    assert.strictEqual(v2Calls[2].body.model, 'ai-studio/gemini-4-hydrogen');
    assert.strictEqual(v2Calls[2].body.reasoning, 'high');

    assert.strictEqual(imageCalls.length, 1);
    assert.strictEqual(imageCalls[0].body.model, 'gemini/4-neon');

    // Đổi model Project sang neon + medium -> resolveProjectTextConfig cập nhật ngay
    harness.projectManager.saveSettings({
      textModel: 'ai-studio/gemini-4-neon',
      textReasoning: 'medium',
    });

    const nextConfig = resolveProjectTextConfig({
      projectContext: {
        projectId: harness.project.id,
        projectDirectory: harness.project.projectDirectory,
      },
      projectManager: harness.projectManager,
      webGatewayService: harness.webGatewayService,
    });
    assert.strictEqual(nextConfig.textModel, 'ai-studio/gemini-4-neon');
    assert.strictEqual(nextConfig.textReasoning, 'medium');
    assert.strictEqual(nextConfig.isProviderLocked, false);
  } finally {
    harness?.database?.close?.();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Nối tiếp conversation (Block A -> Block B) bỏ qua model override cũ trên B và tự kế thừa model từ phiên của A', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-conv-inherit-'));
  let harness;
  try {
    harness = await createTestHarness(tempRoot, {
      gatewaySettings: {
        defaultTextModel: 'ai-studio/gemini-4-hydrogen',
        defaultReasoning: 'high',
      },
      projectSettings: {
        textProvider: 'ai-studio',
        textModel: 'ai-studio/gemini-4-hydrogen',
        textReasoning: 'high',
      },
    });

    const graph = {
      schemaVersion: 2,
      variables: {},
      nodes: [
        { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: { variables: {} } },
        {
          id: 'scen-a',
          type: FLOW_NODE_TYPES.SCENARIO,
          position: { x: 200, y: 0 },
          data: {
            scenarioId: 'sc-1',
            model: 'chatgpt/gpt-6.2',
            reasoning: 'low',
            values: { topic: 'Mùa đông' },
          },
        },
        {
          id: 'prompt-b',
          type: FLOW_NODE_TYPES.SEND_PROMPT,
          position: { x: 450, y: 0 },
          data: {
            promptTemplate: 'Mở rộng thêm: {{prompt}}',
            model: 'duck-ai/gpt-6-luna',
            reasoning: 'medium',
            inputBindings: {
              prompt: { mode: 'ref', nodeId: 'scen-a', path: 'script' },
              conversationUrl: { mode: 'ref', nodeId: 'scen-a', path: 'conversationKey' },
            },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-a', targetHandle: 'in' },
        { id: 'e2', source: 'scen-a', sourceHandle: 'out', target: 'prompt-b', targetHandle: 'in' },
      ],
    };

    const runResult = await harness.workflowService.startWorkflow({
      projectContext: harness.projectManager.resolveProjectContext(harness.project.id),
      graph,
      awaitCompletion: true,
    });

    assert.strictEqual(runResult.instance.status, 'completed');
    const v2Calls = harness.recordedRequests.filter((r) => r.url.endsWith('/v2/responses'));
    assert.strictEqual(v2Calls.length, 2);
    assert.strictEqual(v2Calls[0].body.model, 'chatgpt/gpt-6.2');
    assert.strictEqual(v2Calls[0].body.reasoning, 'low');
    // Block B nối conversationKey từ A -> bỏ qua duck-ai/gpt-6-luna và tự kế thừa chatgpt/gpt-6.2 từ A
    assert.strictEqual(v2Calls[1].body.model, 'chatgpt/gpt-6.2');
    assert.strictEqual(v2Calls[1].body.reasoning, 'low');
    assert.strictEqual(v2Calls[1].body.conversation_key, v2Calls[0].body.conversation_key || 'conv-key-1');
  } finally {
    harness?.database?.close?.();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Run Scenario bật Primary Conversation (continueChatSession: true) tự kế thừa model của Primary khi Project đổi default', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-primary-inherit-'));
  let harness;
  try {
    harness = await createTestHarness(tempRoot, {
      gatewaySettings: {
        defaultTextModel: 'chatgpt/gpt-6.2',
        defaultReasoning: 'low',
      },
      projectSettings: {
        textProvider: 'chatgpt',
        textModel: 'chatgpt/gpt-6.2',
        textReasoning: 'low',
      },
    });

    const projectContext = harness.projectManager.resolveProjectContext(harness.project.id);
    const graph1 = {
      schemaVersion: 2,
      variables: {},
      nodes: [
        { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: { variables: {} } },
        {
          id: 'scen-1',
          type: FLOW_NODE_TYPES.SCENARIO,
          position: { x: 200, y: 0 },
          data: {
            scenarioId: 'sc-1',
            continueChatSession: true,
            values: { topic: 'Lượt 1' },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-1', targetHandle: 'in' },
      ],
    };

    const run1 = await harness.workflowService.startWorkflow({
      projectContext,
      graph: graph1,
      awaitCompletion: true,
    });
    assert.strictEqual(run1.instance.status, 'completed');

    // Đổi default của Project sang ai-studio
    harness.projectManager.saveSettings({
      textModel: 'ai-studio/gemini-4-hydrogen',
      textReasoning: 'high',
    });

    // Chạy tiếp Primary Conversation (kể cả graph có model cũ lệch provider) -> tự kế thừa chatgpt/gpt-6.2
    const graph2 = {
      schemaVersion: 2,
      variables: {},
      nodes: [
        { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: { variables: {} } },
        {
          id: 'scen-2',
          type: FLOW_NODE_TYPES.SCENARIO,
          position: { x: 200, y: 0 },
          data: {
            scenarioId: 'sc-1',
            continueChatSession: true,
            model: 'duck-ai/gpt-6-luna',
            reasoning: 'high',
            values: { topic: 'Lượt 2' },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-2', targetHandle: 'in' },
      ],
    };

    const run2 = await harness.workflowService.startWorkflow({
      projectContext,
      graph: graph2,
      awaitCompletion: true,
    });
    assert.strictEqual(run2.instance.status, 'completed');

    const v2Calls = harness.recordedRequests.filter((r) => r.url.endsWith('/v2/responses'));
    assert.strictEqual(v2Calls.length, 2);
    assert.strictEqual(v2Calls[0].body.model, 'chatgpt/gpt-6.2');
    assert.strictEqual(v2Calls[1].body.model, 'chatgpt/gpt-6.2');
    assert.strictEqual(v2Calls[1].body.reasoning, 'low');
  } finally {
    harness?.database?.close?.();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Chat Session slot cho phép chọn model khi mở slot, kế thừa cho block sau không override và chặn nếu lệch provider', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-chat-slot-'));
  let harness;
  try {
    harness = await createTestHarness(tempRoot, {
      gatewaySettings: {
        defaultTextModel: 'ai-studio/gemini-4-hydrogen',
        defaultReasoning: 'high',
      },
      projectSettings: {
        textProvider: 'ai-studio',
        textModel: 'ai-studio/gemini-4-hydrogen',
        textReasoning: 'high',
      },
    });
    const projectContext = harness.projectManager.resolveProjectContext(harness.project.id);

    // 1. Hai block dùng chung 1 Chat Session single: Block 1 mở bằng chatgpt/gpt-6.2, Block 2 không override -> kế thừa chatgpt/gpt-6.2
    const okGraph = {
      schemaVersion: 2,
      variables: {},
      nodes: [
        { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: { variables: {} } },
        {
          id: 'cs-1',
          type: FLOW_NODE_TYPES.CHAT_SESSION,
          position: { x: 180, y: 0 },
          data: { sessionMode: 'single' },
        },
        {
          id: 'p-1',
          type: FLOW_NODE_TYPES.SEND_PROMPT,
          position: { x: 380, y: 0 },
          data: {
            promptTemplate: 'Turn 1',
            model: 'chatgpt/gpt-6.2',
            reasoning: 'low',
            inputBindings: {
              conversationUrl: { mode: 'ref', nodeId: 'cs-1', path: 'conversationKey' },
            },
          },
        },
        {
          id: 'p-2',
          type: FLOW_NODE_TYPES.SEND_PROMPT,
          position: { x: 580, y: 0 },
          data: {
            promptTemplate: 'Turn 2',
            inputBindings: {
              conversationUrl: { mode: 'ref', nodeId: 'cs-1', path: 'conversationKey' },
            },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'cs-1', targetHandle: 'in' },
        { id: 'e2', source: 'cs-1', sourceHandle: 'out', target: 'p-1', targetHandle: 'in' },
        { id: 'e3', source: 'p-1', sourceHandle: 'out', target: 'p-2', targetHandle: 'in' },
      ],
    };

    const okRun = await harness.workflowService.startWorkflow({
      projectContext,
      graph: okGraph,
      awaitCompletion: true,
    });
    assert.strictEqual(okRun.instance.status, 'completed');
    const okCalls = harness.recordedRequests.filter((r) => r.url.endsWith('/v2/responses'));
    assert.strictEqual(okCalls.length, 2);
    assert.strictEqual(okCalls[0].body.model, 'chatgpt/gpt-6.2');
    assert.strictEqual(okCalls[1].body.model, 'chatgpt/gpt-6.2');

    // 2. Nếu Block 2 cố tình override lệch provider (ai-studio trong khi slot đang là chatgpt) -> fail với CONVERSATION_PROVIDER_MISMATCH
    const mismatchGraph = {
      ...okGraph,
      nodes: okGraph.nodes.map((n) =>
        n.id === 'p-2'
          ? { ...n, data: { ...n.data, model: 'ai-studio/gemini-4-hydrogen' } }
          : n,
      ),
    };

    const badRun = await harness.workflowService.startWorkflow({
      projectContext,
      graph: mismatchGraph,
      awaitCompletion: true,
    });
    assert.strictEqual(badRun.instance.status, 'failed');
    assert.match(String(badRun.instance.error?.message || ''), /không khớp với provider/i);
  } finally {
    harness?.database?.close?.();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('ConversationService khóa provider ở cấp conversation sau khi đã mở phiên Gateway', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-proj-conv-'));
  let harness;
  try {
    harness = await createTestHarness(tempRoot, {
      gatewaySettings: {
        defaultTextModel: 'ai-studio/gemini-4-hydrogen',
        defaultReasoning: 'high',
      },
      projectSettings: {
        textProvider: 'ai-studio',
        textModel: 'ai-studio/gemini-4-hydrogen',
        textReasoning: 'high',
      },
    });

    const ctx = {
      projectId: harness.project.id,
      projectDirectory: harness.project.projectDirectory,
      projectFile: harness.project.projectFile,
    };

    // Tạo hội thoại với provider khác mặc định Project -> hợp lệ
    const convChatgpt = harness.conversationService.createConversation(ctx, {
      title: 'Hội thoại ChatGPT',
      model: 'chatgpt/gpt-6.2',
    });
    assert.strictEqual(convChatgpt.model, 'chatgpt/gpt-6.2');

    // Hội thoại mới chưa có gateway_conversation_key -> lượt gửi đầu vẫn được phép chọn provider khác
    await harness.conversationService.sendMessage(ctx, {
      conversationUid: convChatgpt.conversationUid,
      prompt: 'Chốt sang AI Studio ở lượt đầu',
      model: 'ai-studio/gemini-4-hydrogen',
      reasoning: 'high',
    });

    // Sau khi đã có gateway_conversation_key (ai-studio) -> đổi model cùng provider hợp lệ
    await harness.conversationService.sendMessage(ctx, {
      conversationUid: convChatgpt.conversationUid,
      prompt: 'Đổi model cùng provider',
      model: 'ai-studio/gemini-4-neon',
      reasoning: 'medium',
    });

    // Gửi tin nhắn lệch provider khi phiên đã chạy -> chặn với CONVERSATION_PROVIDER_MISMATCH
    await assert.rejects(
      () =>
        harness.conversationService.sendMessage(ctx, {
          conversationUid: convChatgpt.conversationUid,
          prompt: 'Lệch provider',
          model: 'chatgpt/gpt-6.2',
        }),
      (err) => err.code === 'CONVERSATION_PROVIDER_MISMATCH',
    );

    // recoverConversationContext mở phiên mới -> cho phép đổi sang provider khác
    await harness.conversationService.recoverConversationContext(ctx, {
      conversationUid: convChatgpt.conversationUid,
      followUpPrompt: 'Tiếp tục bằng ChatGPT ở phiên mới',
      model: 'chatgpt/gpt-6.2',
      reasoning: 'low',
    });

    const v2Calls = harness.recordedRequests.filter((r) => r.url.endsWith('/v2/responses'));
    assert.strictEqual(v2Calls.length, 3);
    assert.strictEqual(v2Calls[0].body.model, 'ai-studio/gemini-4-hydrogen');
    assert.strictEqual(v2Calls[0].body.reasoning, 'high');
    assert.strictEqual(v2Calls[1].body.model, 'ai-studio/gemini-4-neon');
    assert.strictEqual(v2Calls[1].body.reasoning, 'medium');
    assert.strictEqual(v2Calls[2].body.model, 'chatgpt/gpt-6.2');
    assert.strictEqual(v2Calls[2].body.reasoning, 'low');
  } finally {
    harness?.database?.close?.();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
