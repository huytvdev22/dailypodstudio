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

test('ProjectManager khóa textProvider, cho đổi model cùng provider và chặn đổi sang provider khác', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-proj-lock-'));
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

    assert.throws(
      () =>
        pm.createProject({
          name: 'Invalid Pair',
          parentDirectory: projectsDir,
          settings: {
            textProvider: 'chatgpt',
            textModel: 'ai-studio/gemini-4-hydrogen',
          },
        }),
      (err) => err.code === 'PROJECT_PROVIDER_MISMATCH',
    );

    const initialSettings = buildInitialProjectTextSettings({}, gateway);
    assert.deepStrictEqual(initialSettings, {
      textProvider: 'ai-studio',
      textModel: 'ai-studio/gemini-4-hydrogen',
      textReasoning: 'high',
    });

    const created = pm.createProject({
      name: 'Locked AI Studio',
      parentDirectory: projectsDir,
      settings: initialSettings,
    });
    assert.strictEqual(created.settings.textProvider, 'ai-studio');

    // Cho phép đổi model & reasoning trong cùng provider ai-studio (kể cả ai-studio-pw)
    const updatedSameProvider = pm.saveSettings({
      textModel: 'ai-studio/gemini-4-neon',
      textReasoning: 'medium',
    });
    assert.strictEqual(updatedSameProvider.settings.textProvider, 'ai-studio');
    assert.strictEqual(updatedSameProvider.settings.textModel, 'ai-studio/gemini-4-neon');
    assert.strictEqual(updatedSameProvider.settings.textReasoning, 'medium');

    // Chặn đổi sang provider khác
    assert.throws(
      () =>
        pm.saveSettings({
          textProvider: 'chatgpt',
        }),
      (err) => err.code === 'PROJECT_PROVIDER_LOCKED',
    );

    // Chặn lưu model lệch provider
    assert.throws(
      () =>
        pm.saveSettings({
          textModel: 'chatgpt/gpt-6.2',
        }),
      (err) => err.code === 'PROJECT_PROVIDER_MISMATCH',
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Run Scenario và Send Prompt bỏ qua node.data.model cũ, dùng model Project/Settings và không ảnh hưởng Generate Image', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-proj-exec-'));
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
      schemaVersion: 1,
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
          id: 'prompt-1',
          type: FLOW_NODE_TYPES.SEND_PROMPT,
          position: { x: 400, y: 0 },
          data: {
            promptTemplate: 'Viết tiếp: {{prompt}}',
            model: 'duck-ai/gpt-6-luna',
            reasoning: 'low',
          },
        },
        {
          id: 'img-1',
          type: FLOW_NODE_TYPES.IMAGE_GENERATE,
          position: { x: 600, y: 0 },
          data: {
            promptTemplate: 'Draw tea cup',
            model: 'gemini/4-neon',
            aspectRatio: '16:9',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-1', targetHandle: 'trigger' },
        { id: 'e2', source: 'scen-1', sourceHandle: 'script', target: 'prompt-1', targetHandle: 'prompt' },
        { id: 'e3', source: 'prompt-1', sourceHandle: 'response', target: 'img-1', targetHandle: 'trigger' },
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

    assert.strictEqual(v2Calls.length, 2);
    assert.strictEqual(v2Calls[0].body.model, 'ai-studio/gemini-4-hydrogen');
    assert.strictEqual(v2Calls[0].body.reasoning, 'high');
    assert.strictEqual(v2Calls[1].body.model, 'ai-studio/gemini-4-hydrogen');
    assert.strictEqual(v2Calls[1].body.reasoning, 'high');

    // Generate Image vẫn dùng model gemini/* bình thường, không bị khóa textProvider chặn
    assert.strictEqual(imageCalls.length, 1);
    assert.strictEqual(imageCalls[0].body.model, 'gemini/4-neon');

    // Đổi model trong cùng provider sang neon + medium -> lần chạy sau ăn ngay model mới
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
  } finally {
    harness?.database?.close?.();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('ConversationService dùng model Project mặc định và chặn model lệch provider', async () => {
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

    // Tạo hội thoại lệch provider -> lỗi
    assert.throws(
      () =>
        harness.conversationService.createConversation(ctx, {
          title: 'Sai provider',
          model: 'chatgpt/gpt-6.2',
        }),
      (err) => err.code === 'PROJECT_PROVIDER_MISMATCH',
    );

    // Tạo hội thoại mặc định -> tự lấy model & reasoning của Project
    const conv = harness.conversationService.createConversation(ctx, {
      title: 'Hội thoại chuẩn',
    });
    assert.strictEqual(conv.model, 'ai-studio/gemini-4-hydrogen');
    assert.strictEqual(conv.reasoning, 'high');

    // Gửi tin nhắn không truyền model -> gửi đúng model của Project tới /v2/responses
    await harness.conversationService.sendMessage(ctx, {
      conversationUid: conv.conversationUid,
      prompt: 'Chào bạn',
    });

    // Gửi tin nhắn đổi model cùng provider -> hợp lệ
    await harness.conversationService.sendMessage(ctx, {
      conversationUid: conv.conversationUid,
      prompt: 'Đổi model cùng provider',
      model: 'ai-studio/gemini-4-neon',
      reasoning: 'medium',
    });

    // Gửi tin nhắn lệch provider -> chặn
    await assert.rejects(
      () =>
        harness.conversationService.sendMessage(ctx, {
          conversationUid: conv.conversationUid,
          prompt: 'Lệch provider',
          model: 'gemini/4-hydrogen',
        }),
      (err) => err.code === 'PROJECT_PROVIDER_MISMATCH',
    );

    const v2Calls = harness.recordedRequests.filter((r) => r.url.endsWith('/v2/responses'));
    assert.strictEqual(v2Calls.length, 2);
    assert.strictEqual(v2Calls[0].body.model, 'ai-studio/gemini-4-hydrogen');
    assert.strictEqual(v2Calls[0].body.reasoning, 'high');
    assert.strictEqual(v2Calls[1].body.model, 'ai-studio/gemini-4-neon');
    assert.strictEqual(v2Calls[1].body.reasoning, 'medium');
  } finally {
    harness?.database?.close?.();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
