'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const {
  FLOW_NODE_TYPES,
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
const { ConversationService } = require('../../electron/conversation-service.cjs');
const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const { SpeechGatewayService } = require('../../electron/speech-gateway-service.cjs');
const { splitScriptIntoChunks } = require('../../electron/text-chunker.cjs');
const {
  TaskExecutorRegistry,
  WorkflowScenarioRunner,
  registerDefaultTaskExecutors,
} = require('../../electron/task-executors/index.cjs');

const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function createSendPromptTestEnv(tempRoot, fetchImpl) {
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
    name: 'Test Send Prompt',
    parentDirectory: projectsDir,
  });
  const projectFileService = new ProjectFileService(projectManager);
  const webGatewayService = new WebGatewayService(userDataPath, { fetchImpl });
  const speechService = new SpeechGatewayService({
    webGatewayService,
    userDataPath,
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
    splitScript: splitScriptIntoChunks,
  });
  const taskRunner = new DurableTaskRunner({
    registry,
    store,
    logger: { info() {}, warn() {}, error() {} },
  });

  const scenarioLibraryService = {
    getScenario(id) {
      if (id === 'scen-base') {
        return {
          id: 'scen-base',
          title: 'Kịch bản mở đầu',
          prompt: 'Giới thiệu về {{topic}}',
        };
      }
      return null;
    },
  };

  const engine = new GraphWorkflowEngine({
    store,
    taskRunner,
    executionGuard,
    scenarioLibraryService,
    speechService,
    projectFileService,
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
    store,
    project,
    projectContext: projectManager.resolveProjectContext(project.id),
    projectFileService,
    conversationService,
    webGatewayService,
    registry,
    engine,
    workflowService,
  };
}

test('Block Send Prompt (podcast.send-prompt) - Tạo mới, nối tiếp conversationUrl, fail-fast, JSON & ConversationService', async (t) => {
  await t.test('Tạo cuộc trò chuyện mới khi conversationUrl trống -> nối tiếp sang Send Prompt 2 và ghi chung thread Conversations (không đè Primary)', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-send-prompt-chain-'));
    const gatewayCalls = [];
    const fetchImpl = async (url, init = {}) => {
      if (String(url).endsWith('/v2/responses')) {
        const body = JSON.parse(init.body || '{}');
        gatewayCalls.push(body);
        const turnIndex = gatewayCalls.length;
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              id: `resp-${turnIndex}`,
              model: body.model,
              conversation_key: body.conversation_key || 'conv-key-sp-1',
              conversation_id: 'conv-id-sp-1',
              conversation_url:
                body.conversation_url || 'https://aistudio.google.com/prompts/sp-thread-1',
              output_text:
                turnIndex === 1
                  ? 'Bản nháp lần 1 về AI Podcast'
                  : `Bản hoàn chỉnh dựa trên: ${body.prompt}`,
            });
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const env = await createSendPromptTestEnv(tempRoot, fetchImpl);
    try {
      const graph = {
        schemaVersion: 1,
        variables: { topic: 'AI Podcast' },
        nodes: [
          {
            id: 'start-1',
            type: FLOW_NODE_TYPES.START,
            position: { x: 0, y: 0 },
            data: { label: 'Start', variables: { topic: 'AI Podcast' } },
          },
          {
            id: 'sp-1',
            type: FLOW_NODE_TYPES.SEND_PROMPT,
            position: { x: 240, y: 0 },
            data: {
              label: 'Nháp ý tưởng',
              promptTemplate: 'Lên dàn ý về {{vars.topic}}',
              conversationUrl: '',
            },
          },
          {
            id: 'sp-2',
            type: FLOW_NODE_TYPES.SEND_PROMPT,
            position: { x: 520, y: 0 },
            data: {
              label: 'Viết tiếp từ nháp',
              promptTemplate: 'Mở rộng chi tiết: {{prompt}}',
            },
          },
          {
            id: 'disp-1',
            type: FLOW_NODE_TYPES.DISPLAY,
            position: { x: 800, y: 0 },
            data: { label: 'Kết quả' },
          },
        ],
        edges: [
          { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'sp-1', targetHandle: 'trigger' },
          { id: 'e2', source: 'sp-1', sourceHandle: 'response', target: 'sp-2', targetHandle: 'prompt' },
          { id: 'e3', source: 'sp-1', sourceHandle: 'conversationUrl', target: 'sp-2', targetHandle: 'conversationUrl' },
          { id: 'e4', source: 'sp-2', sourceHandle: 'response', target: 'disp-1', targetHandle: 'data' },
        ],
      };

      const validation = validateWorkflowGraph(graph, {
        taskExecutorRegistry: env.registry,
      });
      assert.strictEqual(validation.valid, true, validation.errors.join('; '));

      const state = await env.workflowService.startWorkflow({
        graph,
        projectContext: env.projectContext,
        awaitCompletion: true,
      });
      assert.strictEqual(state.instance.status, 'completed');
      assert.strictEqual(gatewayCalls.length, 2);
      assert.strictEqual(gatewayCalls[0].conversation_url, undefined);
      assert.strictEqual(
        gatewayCalls[1].conversation_url,
        'https://aistudio.google.com/prompts/sp-thread-1',
      );

      assert.strictEqual(
        state.displayOutputs['disp-1'].data,
        'Bản hoàn chỉnh dựa trên: Mở rộng chi tiết: Bản nháp lần 1 về AI Podcast',
      );

      // Kiểm tra Conversations SQLite: gom chung 1 thread standard (4 tin nhắn: 2 lượt), không đè Primary
      const convs = env.conversationService.listConversations(env.projectContext);
      assert.strictEqual(convs.length, 1);
      assert.strictEqual(convs[0].kind, 'standard');
      assert.strictEqual(convs[0].isPrimary, false);
      assert.strictEqual(
        convs[0].sourceMetadata?.conversationUrl,
        'https://aistudio.google.com/prompts/sp-thread-1',
      );
      const detail = env.conversationService.getConversation(env.projectContext, {
        conversationUrl: 'https://aistudio.google.com/prompts/sp-thread-1',
      });
      assert.strictEqual(detail.messages.length, 4);
      assert.strictEqual(detail.messages[0].sourceType, 'send-prompt');
      assert.strictEqual(detail.messages[3].sourceType, 'send-prompt');
    } finally {
      env.database.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  await t.test('Fail-fast khi đã truyền conversationUrl nhưng Gateway báo lỗi 502 (không âm thầm mở phiên mới)', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-send-prompt-failfast-'));
    let calls = 0;
    const calledUrls = [];
    const fetchImpl = async (url, init = {}) => {
      if (String(url).endsWith('/v2/responses')) {
        calls += 1;
        const body = JSON.parse(init.body || '{}');
        calledUrls.push(body.conversation_url || null);
        return {
          ok: false,
          status: 502,
          async text() {
            return JSON.stringify({
              error: { message: 'Conversation URL không hợp lệ hoặc đã hết hạn' },
            });
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const env = await createSendPromptTestEnv(tempRoot, fetchImpl);
    try {
      // Giảm retryDelayMs cho test 502 chạy nhanh, vẫn giữ đúng số lần retry của WebGatewayService
      const origRun = env.webGatewayService.runV2Response.bind(env.webGatewayService);
      env.webGatewayService.runV2Response = (opts) => origRun({ ...opts, retryDelayMs: 5 });

      const expiredUrl = 'https://aistudio.google.com/prompts/expired-123';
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
            id: 'sp-1',
            type: FLOW_NODE_TYPES.SEND_PROMPT,
            position: { x: 240, y: 0 },
            data: {
              label: 'Tiếp tục URL hỏng',
              promptTemplate: 'Viết tiếp đoạn 2',
              conversationUrl: expiredUrl,
            },
          },
        ],
        edges: [
          { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'sp-1', targetHandle: 'trigger' },
        ],
      };

      const state = await env.workflowService.startWorkflow({
        graph,
        projectContext: env.projectContext,
        awaitCompletion: true,
      });
      assert.strictEqual(state.instance.status, 'failed');
      assert.ok(calls >= 1);
      assert.strictEqual(calledUrls.every((u) => u === expiredUrl), true);
    } finally {
      env.database.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  await t.test('Báo lỗi SEND_PROMPT_SCHEMA_MISMATCH khi Parse Output JSON thiếu trường bắt buộc trong Schema', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-send-prompt-schema-err-'));
    const fetchImpl = async (url, init = {}) => {
      if (String(url).endsWith('/v2/responses')) {
        const body = JSON.parse(init.body || '{}');
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              id: 'resp-bad-schema',
              model: body.model,
              conversation_key: 'conv-schema-err',
              conversation_url: 'https://aistudio.google.com/prompts/schema-err',
              output_text: '{"title":"Chỉ có tiêu đề"}',
            });
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const env = await createSendPromptTestEnv(tempRoot, fetchImpl);
    try {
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
            id: 'sp-1',
            type: FLOW_NODE_TYPES.SEND_PROMPT,
            position: { x: 240, y: 0 },
            data: {
              label: 'Xuất JSON sai schema',
              promptTemplate: 'Trả JSON',
              outputMode: 'json',
              outputSchemaText: JSON.stringify({
                type: 'object',
                required: ['title', 'summary'],
                properties: {
                  title: { type: 'string' },
                  summary: { type: 'string' },
                },
              }),
            },
          },
        ],
        edges: [
          { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'sp-1', targetHandle: 'trigger' },
        ],
      };

      const state = await env.workflowService.startWorkflow({
        graph,
        projectContext: env.projectContext,
        awaitCompletion: true,
      });
      assert.strictEqual(state.instance.status, 'failed');
      const spActivity = state.nodeStates.find((a) => a.activityId === 'sp-1');
      assert.strictEqual(spActivity?.error?.code, 'SEND_PROMPT_SCHEMA_MISMATCH');
      assert.match(
        String(spActivity?.error?.message || state.instance.error?.message || ''),
        /Schema|summary/i,
      );
    } finally {
      env.database.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  await t.test('Tương thích nối từ Run Scenario (conversationKey), Chat Session trong ForEach (batch), Parse JSON Schema, đính kèm ảnh và Human Review', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-send-prompt-compat-'));
    const gatewayCalls = [];
    const fetchImpl = async (url, init = {}) => {
      if (String(url).endsWith('/v2/responses')) {
        const body = JSON.parse(init.body || '{}');
        gatewayCalls.push(body);

        if (body.prompt.includes('Giới thiệu')) {
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({
                id: 'resp-scen-1',
                model: body.model,
                conversation_key: 'scen-conv-key-99',
                conversation_url: 'https://aistudio.google.com/prompts/scen-99',
                output_text: 'Mở đầu kịch bản từ Run Scenario',
              });
            },
          };
        }

        if (body.prompt.includes('JSON')) {
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({
                id: 'resp-json-1',
                model: body.model,
                conversation_key: body.conversation_key || 'scen-conv-key-99',
                conversation_url:
                  body.conversation_url || 'https://aistudio.google.com/prompts/scen-99',
                output_text: '```json\n{"title":"Tập 1","summary":"Tóm tắt hay"}\n```',
              });
            },
          };
        }

        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              id: `resp-batch-${gatewayCalls.length}`,
              model: body.model,
              conversation_key: body.conversation_key || 'batch-key-1',
              conversation_url:
                body.conversation_url || 'https://aistudio.google.com/prompts/batch-1',
              output_text: `Đã dịch: ${body.prompt}`,
            });
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const env = await createSendPromptTestEnv(tempRoot, fetchImpl);
    try {
      // Tạo ảnh mẫu trong dự án để kiểm tra đính kèm ảnh
      const imgDir = path.join(env.projectContext.projectDirectory, 'images');
      fs.mkdirSync(imgDir, { recursive: true });
      fs.writeFileSync(path.join(imgDir, 'ref1.png'), TINY_PNG_BUFFER);
      fs.writeFileSync(path.join(imgDir, 'ref2.png'), TINY_PNG_BUFFER);

      const graph = {
        schemaVersion: 1,
        variables: { topic: 'Lịch sử AI' },
        nodes: [
          {
            id: 'start-1',
            type: FLOW_NODE_TYPES.START,
            position: { x: 0, y: 0 },
            data: { label: 'Start', variables: { topic: 'Lịch sử AI' } },
          },
          {
            id: 'scen-1',
            type: FLOW_NODE_TYPES.SCENARIO,
            position: { x: 200, y: 0 },
            data: { label: 'Run Scenario', scenarioId: 'scen-base' },
          },
          {
            id: 'sp-json',
            type: FLOW_NODE_TYPES.SEND_PROMPT,
            position: { x: 420, y: 0 },
            data: {
              label: 'Xuất JSON',
              promptTemplate: 'Tạo JSON tóm tắt cho: {{prompt}}',
              referenceImages: ['images/ref1.png'],
              outputMode: 'json',
              outputSchemaText: JSON.stringify({
                type: 'object',
                required: ['title', 'summary'],
                properties: {
                  title: { type: 'string' },
                  summary: { type: 'string' },
                },
              }),
            },
          },
          {
            id: 'hr-1',
            type: FLOW_NODE_TYPES.HUMAN_REVIEW,
            position: { x: 640, y: 0 },
            data: { label: 'Duyệt kết quả', title: 'Duyệt JSON' },
          },
          {
            id: 'fe-1',
            type: FLOW_NODE_TYPES.FOR_EACH,
            position: { x: 200, y: 200 },
            data: { label: 'ForEach', inputFormat: 'comma' },
          },
          {
            id: 'cs-1',
            type: FLOW_NODE_TYPES.CHAT_SESSION,
            position: { x: 420, y: 200 },
            data: { label: 'Chat Session', sessionMode: 'batch', turnsPerTab: 2 },
          },
          {
            id: 'sp-batch',
            type: FLOW_NODE_TYPES.SEND_PROMPT,
            position: { x: 640, y: 200 },
            data: { label: 'Send Prompt Batch' },
          },
          {
            id: 'disp-1',
            type: FLOW_NODE_TYPES.DISPLAY,
            position: { x: 860, y: 200 },
            data: { label: 'Display' },
          },
        ],
        edges: [
          { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'scen-1', targetHandle: 'trigger' },
          { id: 'e2', source: 'scen-1', sourceHandle: 'script', target: 'sp-json', targetHandle: 'prompt' },
          { id: 'e3', source: 'scen-1', sourceHandle: 'conversationKey', target: 'sp-json', targetHandle: 'conversationUrl' },
          { id: 'e4', source: 'sp-json', sourceHandle: 'response', target: 'hr-1', targetHandle: 'data' },
          { id: 'e5', source: 'sp-json', sourceHandle: 'conversationUrl', target: 'hr-1', targetHandle: 'conversationKey' },
          { id: 'e6', source: 'hr-1', sourceHandle: 'approved', target: 'fe-1', targetHandle: 'trigger' },
          { id: 'e7', source: 'start-1', sourceHandle: 'topic', target: 'fe-1', targetHandle: 'items' },
          { id: 'e8', source: 'fe-1', sourceHandle: 'item', target: 'cs-1', targetHandle: 'trigger' },
          { id: 'e9', source: 'fe-1', sourceHandle: 'item', target: 'sp-batch', targetHandle: 'prompt' },
          { id: 'e10', source: 'cs-1', sourceHandle: 'conversationKey', target: 'sp-batch', targetHandle: 'conversationUrl' },
          { id: 'e11', source: 'sp-batch', sourceHandle: 'response', target: 'disp-1', targetHandle: 'data' },
        ],
      };

      const waitingState = await env.workflowService.startWorkflow({
        graph,
        projectContext: env.projectContext,
        awaitCompletion: true,
      });
      assert.strictEqual(waitingState.instance.status, 'waiting');
      assert.strictEqual(gatewayCalls.length, 2);
      // Lượt sp-json nhận conversation_key từ Run Scenario và đính kèm ref1.png dạng data URL
      assert.strictEqual(gatewayCalls[1].conversation_key, 'scen-conv-key-99');
      assert.strictEqual(Array.isArray(gatewayCalls[1].images), true);
      assert.strictEqual(gatewayCalls[1].images.length, 1);
      assert.ok(gatewayCalls[1].images[0].startsWith('data:image/png;base64,'));

      // Human Review nhận đủ conversationUrl & tìm thấy conversationUid để nhắn tiếp có kèm conversation_url
      const waitingTask = waitingState.waitingTasks.find((a) => a.activityId === 'hr-1');
      assert.ok(waitingTask, 'Phải có waitingTask cho Human Review');
      assert.strictEqual(
        waitingTask.metadata.conversationUrl,
        'https://aistudio.google.com/prompts/scen-99',
      );
      assert.ok(waitingTask.metadata.conversationUid);

      await env.conversationService.sendMessage(env.projectContext, {
        conversationUid: waitingTask.metadata.conversationUid,
        prompt: 'Chỉnh lại tiêu đề cho hay hơn',
        sourceType: 'human-review-chat',
      });
      assert.strictEqual(
        gatewayCalls[2].conversation_url,
        'https://aistudio.google.com/prompts/scen-99',
      );

      // Approve Human Review -> chạy tiếp ForEach + Chat Session + Send Prompt Batch
      const resumed = await env.workflowService.completeUserTask({
        instanceId: waitingState.instance.instanceId,
        nodeId: 'hr-1',
        decision: 'approve',
        awaitCompletion: true,
      });
      assert.strictEqual(resumed.instance.status, 'completed');
      assert.strictEqual(
        resumed.displayOutputs['disp-1'].data,
        'Đã dịch: Lịch sử AI',
      );

      // Kiểm tra conversation tạo bởi Chat Session + ForEach được đánh dấu kind = 'batch'
      const allConvs = env.conversationService.listConversations(env.projectContext, {
        includeBatch: true,
      });
      const batchConv = allConvs.find((c) => c.gatewayConversationKey === 'batch-key-1');
      assert.ok(batchConv, 'Phải ghi lại batch conversation vào SQLite');
      assert.strictEqual(batchConv.kind, 'batch');
    } finally {
      env.database.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
