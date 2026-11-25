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
const { ConversationService } = require('../../electron/conversation-service.cjs');
const { createMcpBridgeMethods } = require('../../electron/mcp/mcp-bridge-controller.cjs');
const { createMcpServerHandler } = require('../../electron/mcp/dps-mcp-server.cjs');
const { splitScriptIntoChunks } = require('../../electron/text-chunker.cjs');
const {
  TaskExecutorRegistry,
  WorkflowScenarioRunner,
  registerDefaultTaskExecutors,
} = require('../../electron/task-executors/index.cjs');

async function createEnv(tempRoot, fetchImpl) {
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
    name: 'Conversation Test Project',
    parentDirectory: projectsDir,
  });
  const projectFileService = new ProjectFileService(projectManager);
  const webGatewayService = new WebGatewayService(userDataPath, { fetchImpl });

  const conversationService = new ConversationService({
    database,
    webGatewayService,
    projectManager,
    domainEventBus: eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });

  const speechService = new SpeechGatewayService({
    webGatewayService,
    userDataPath,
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

  const engine = new GraphWorkflowEngine({
    store,
    taskRunner,
    executionGuard,
    scenarioLibraryService: {
      getScenario(id) {
        return {
          id,
          title: 'Tạo kịch bản tập podcast',
          prompt: 'Viết kịch bản podcast về chủ đề: {{topic}}',
        };
      },
    },
    speechService,
    projectFileService,
    conversationService,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });

  conversationService.isConversationInUseByRunningWorkflow = (
    projectId,
    conversationUid,
    gatewayKey,
  ) => engine.isConversationInUseByRunningWorkflow(projectId, conversationUid, gatewayKey);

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
    eventBus,
    projectManager,
    project,
    projectContext: {
      projectId: project.id,
      projectDirectory: project.projectDirectory,
    },
    webGatewayService,
    conversationService,
    engine,
    workflowService,
  };
}

test('ConversationService: bootstrap legacy project.json, CRUD, Primary sync, expectedRevision & expired recovery', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-conv-crud-'));
  let gatewayMode = 'normal';
  let seq = 0;

  const fetchImpl = async (_url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (gatewayMode === 'expired' && body.conversation_key) {
      return new Response(JSON.stringify({ message: 'Conversation not found on adapter' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    seq += 1;
    return new Response(
      JSON.stringify({
        id: `resp-${seq}`,
        model: body.model || 'ai-studio/gemini-4-hydrogen',
        conversation_key: body.conversation_key || `conv-fresh-${seq}`,
        conversation_id: `cid-${seq}`,
        output_text: `Phản hồi #${seq} cho: ${String(body.prompt).slice(0, 40)}`,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const env = await createEnv(tempRoot, fetchImpl);

  try {
    // 1. Giả lập project cũ đã có conversationKey trong project.json + manifest cũ
    const projectJsonPath = path.join(env.project.projectDirectory, 'project.json');
    const pj = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    pj.settings = {
      scenarioRunner: { conversationKey: 'conv-legacy-1', conversationId: 'cid-legacy-1' },
      gatewayConversationKey: 'conv-legacy-1',
    };
    fs.writeFileSync(projectJsonPath, JSON.stringify(pj, null, 2));

    const oldRunDir = path.join(
      env.project.projectDirectory,
      '.podcast-studio',
      'scenario-runs',
      'wf-run-old',
    );
    fs.mkdirSync(oldRunDir, { recursive: true });
    fs.writeFileSync(
      path.join(oldRunDir, 'manifest.json'),
      JSON.stringify({
        runId: 'wf-run-old',
        scenarioName: 'Kịch bản cũ',
        model: 'ai-studio/gemini-4-hydrogen',
        conversationKey: 'conv-legacy-1',
        tasks: {
          '1': { sequence: 1, label: 'Bước 1', prompt: 'Prompt cũ' },
        },
        outputs: [{ sequence: 1, label: 'Bước 1', content: 'Kịch bản cũ đã sinh' }],
        createdAt: '2026-11-20T00:00:00.000Z',
      }),
    );

    const list1 = env.conversationService.listConversations(env.projectContext);
    assert.strictEqual(list1.length, 1);
    assert.strictEqual(list1[0].isPrimary, true);
    assert.strictEqual(list1[0].gatewayConversationKey, 'conv-legacy-1');
    assert.strictEqual(list1[0].title, 'Kịch bản cũ');

    const legacyDetail = env.conversationService.getConversation(env.projectContext, {
      conversationUid: list1[0].conversationUid,
    });
    assert.strictEqual(legacyDetail.messages.length, 2);
    assert.strictEqual(legacyDetail.messages[0].content, 'Prompt cũ');
    assert.strictEqual(legacyDetail.messages[1].content, 'Kịch bản cũ đã sinh');

    // 2. Tạo hội thoại mới thủ công, đổi tên với expectedRevision + kiểm tra CONFLICT
    const manual = env.conversationService.createConversation(env.projectContext, {
      title: 'Hội thoại mới',
      setPrimary: false,
    });
    assert.strictEqual(manual.isPrimary, false);

    assert.throws(
      () =>
        env.conversationService.renameConversation(env.projectContext, {
          conversationUid: manual.conversationUid,
          title: 'Sai revision',
          expectedRevision: 99,
        }),
      (err) => err.code === 'CONFLICT',
    );

    const renamed = env.conversationService.renameConversation(env.projectContext, {
      conversationUid: manual.conversationUid,
      title: 'Kịch bản tập 12',
      expectedRevision: manual.revision,
    });
    assert.strictEqual(renamed.title, 'Kịch bản tập 12');

    // 3. Gửi tin nhắn thủ công & kiểm tra idempotencyKey
    const sent1 = await env.conversationService.sendMessage(env.projectContext, {
      conversationUid: manual.conversationUid,
      prompt: 'Viết dàn ý 3 phần',
      idempotencyKey: 'idem-1',
    });
    assert.strictEqual(sent1.messages.length, 2);
    assert.ok(sent1.conversation.gatewayConversationKey.startsWith('conv-fresh-'));

    const sentDup = await env.conversationService.sendMessage(env.projectContext, {
      conversationUid: manual.conversationUid,
      prompt: 'Viết dàn ý 3 phần',
      idempotencyKey: 'idem-1',
    });
    assert.strictEqual(sentDup.assistantMessage.messageId, sent1.assistantMessage.messageId);

    // 4. Đặt làm Primary -> đồng bộ project.json
    const newPrimary = env.conversationService.setPrimaryConversation(env.projectContext, {
      conversationUid: manual.conversationUid,
    });
    assert.strictEqual(newPrimary.isPrimary, true);
    const updatedProjectJson = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    assert.strictEqual(
      updatedProjectJson.settings.scenarioRunner.conversationKey,
      newPrimary.gatewayConversationKey,
    );

    // 5. Khi Gateway báo hết hạn -> CONVERSATION_EXPIRED -> recoverConversationContext tạo phiên mới giữ ngữ cảnh
    gatewayMode = 'expired';
    await assert.rejects(
      () =>
        env.conversationService.sendMessage(env.projectContext, {
          conversationUid: manual.conversationUid,
          prompt: 'Viết lại phần mở đầu',
        }),
      (err) => err.code === 'CONVERSATION_EXPIRED',
    );

    const expiredDetail = env.conversationService.getConversation(env.projectContext, {
      conversationUid: manual.conversationUid,
    });
    assert.strictEqual(expiredDetail.conversation.status, 'expired');

    gatewayMode = 'normal';
    const recovered = await env.conversationService.recoverConversationContext(
      env.projectContext,
      {
        conversationUid: manual.conversationUid,
        contextText: 'Bản kịch bản hiện tại đang giữ',
        followUpPrompt: 'Rút gọn đoạn 1 còn 3 câu',
      },
    );
    assert.strictEqual(recovered.conversation.status, 'active');
    assert.notStrictEqual(
      recovered.conversation.gatewayConversationKey,
      newPrimary.gatewayConversationKey,
    );
    assert.ok(recovered.messages.some((m) => m.role === 'system'));
    assert.ok(recovered.messages.some((m) => m.content === 'Rút gọn đoạn 1 còn 3 câu'));

    // 6. Xóa hội thoại
    const delRes = env.conversationService.deleteConversation(env.projectContext, {
      conversationUid: manual.conversationUid,
    });
    assert.strictEqual(delRes.wasPrimary, true);
    const afterDelProjectJson = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    assert.strictEqual(afterDelProjectJson.settings.scenarioRunner.conversationKey, undefined);
  } finally {
    env.database.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('E2E Workflow: Run Scenario (conversationKey) -> Human Review (conversationKey) -> Chat tinh chỉnh -> Approve', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-conv-review-'));
  const gatewayCalls = [];

  const fetchImpl = async (_url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    gatewayCalls.push(body);
    const turnNum = gatewayCalls.length;
    return new Response(
      JSON.stringify({
        id: `resp-${turnNum}`,
        model: 'ai-studio/gemini-4-hydrogen',
        conversation_key: body.conversation_key || 'conv-scenario-flow-1',
        conversation_id: 'cid-flow-1',
        output_text:
          turnNum === 1
            ? 'Kịch bản bản 1: Mở đầu hơi dài.'
            : 'Kịch bản bản 2: Mở đầu gọn súc tích.',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const env = await createEnv(tempRoot, fetchImpl);

  try {
    const graph = {
      schemaVersion: 1,
      variables: { topic: 'Thói quen đọc sách' },
      nodes: [
        {
          id: 'start-1',
          type: FLOW_NODE_TYPES.START,
          position: { x: 0, y: 0 },
          data: { label: 'Start', variables: { topic: 'Thói quen đọc sách' } },
        },
        {
          id: 'scenario-1',
          type: FLOW_NODE_TYPES.SCENARIO,
          position: { x: 250, y: 0 },
          data: {
            label: '1. Chạy kịch bản',
            scenarioId: 'sc-1',
            continueChatSession: true,
          },
        },
        {
          id: 'review-1',
          type: FLOW_NODE_TYPES.HUMAN_REVIEW,
          position: { x: 520, y: 0 },
          data: {
            label: 'Duyệt kịch bản',
            title: 'Duyệt kịch bản',
            allowEdit: true,
          },
        },
        {
          id: 'display-1',
          type: FLOW_NODE_TYPES.DISPLAY,
          position: { x: 800, y: 0 },
          data: { label: 'Kịch bản chốt', format: 'text' },
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'start-1',
          sourceHandle: 'trigger',
          target: 'scenario-1',
          targetHandle: 'trigger',
        },
        {
          id: 'e2',
          source: 'scenario-1',
          sourceHandle: 'script',
          target: 'review-1',
          targetHandle: 'data',
        },
        {
          id: 'e3',
          source: 'scenario-1',
          sourceHandle: 'conversationKey',
          target: 'review-1',
          targetHandle: 'conversationKey',
        },
        {
          id: 'e4',
          source: 'review-1',
          sourceHandle: 'approved',
          target: 'display-1',
          targetHandle: 'data',
        },
      ],
    };

    const waitingState = await env.engine.start({
      projectContext: env.projectContext,
      graph,
      awaitCompletion: true,
    });

    assert.strictEqual(waitingState.instance.status, 'waiting');
    assert.strictEqual(waitingState.waitingTasks.length, 1);
    const waitingTask = waitingState.waitingTasks[0];
    assert.strictEqual(waitingTask.metadata.conversationKey, 'conv-scenario-flow-1');
    assert.strictEqual(waitingTask.metadata.hasConversation, true);
    assert.ok(waitingTask.metadata.conversationUid);

    // Trong lúc Flow đang waiting ở Human Review, người dùng chat tinh chỉnh ngay trên conversation đó
    const chatRes = await env.conversationService.sendMessage(env.projectContext, {
      conversationUid: waitingTask.metadata.conversationUid,
      prompt: 'Rút gọn phần mở đầu lại giúp mình',
      sourceType: 'human-review-chat',
      instanceId: waitingState.instance.instanceId,
      nodeId: 'review-1',
    });

    // Đảm bảo gateway nhận đúng conversation_key từ Run Scenario!
    assert.strictEqual(gatewayCalls.length, 2);
    assert.strictEqual(gatewayCalls[1].conversation_key, 'conv-scenario-flow-1');
    assert.strictEqual(chatRes.messages.length, 4);
    assert.strictEqual(
      chatRes.assistantMessage.content,
      'Kịch bản bản 2: Mở đầu gọn súc tích.',
    );

    // Người dùng bấm "Dùng làm bản chốt" rồi Approve
    const completedState = await env.engine.completeUserTask({
      instanceId: waitingState.instance.instanceId,
      nodeId: 'review-1',
      decision: 'approve',
      editedData: chatRes.assistantMessage.content,
      awaitCompletion: true,
    });

    assert.strictEqual(completedState.instance.status, 'completed');
    assert.strictEqual(
      completedState.displayOutputs['display-1'].data,
      'Kịch bản bản 2: Mở đầu gọn súc tích.',
    );

    const instanceBundle = env.conversationService.listMessagesByWorkflowInstance(
      env.projectContext,
      waitingState.instance.instanceId,
    );
    assert.strictEqual(instanceBundle.conversations.length, 1);
    assert.strictEqual(instanceBundle.messages.length, 4);
    assert.ok(instanceBundle.messages.some((m) => m.metadata?.nodeId === 'scenario-1'));
    assert.ok(instanceBundle.messages.some((m) => m.metadata?.nodeId === 'review-1'));
  } finally {
    env.database.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('ForEach + Run Scenario phân loại kind=batch và MCP dps_conversation_* parity', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-conv-mcp-'));
  let seq = 0;

  const fetchImpl = async (_url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    seq += 1;
    return new Response(
      JSON.stringify({
        id: `resp-${seq}`,
        model: 'ai-studio/gemini-4-hydrogen',
        conversation_key: body.conversation_key || `conv-batch-${seq}`,
        output_text: `Kết quả ${seq}`,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const env = await createEnv(tempRoot, fetchImpl);

  try {
    // 1. Chạy ForEach với Chat Session để tạo batch conversations thật
    const batchGraph = {
      schemaVersion: 1,
      variables: { items: ['A', 'B'] },
      nodes: [
        {
          id: 'start-1',
          type: FLOW_NODE_TYPES.START,
          position: { x: 0, y: 0 },
          data: { variables: { items: ['A', 'B'] } },
        },
        {
          id: 'fe-1',
          type: FLOW_NODE_TYPES.FOR_EACH,
          position: { x: 200, y: 0 },
          data: { concurrency: 1 },
        },
        {
          id: 'cs-1',
          type: FLOW_NODE_TYPES.CHAT_SESSION,
          position: { x: 400, y: 0 },
          data: { sessionMode: 'fresh', turnsPerTab: 1 },
        },
        {
          id: 'var-key',
          type: FLOW_NODE_TYPES.VARIABLE,
          position: { x: 450, y: 150 },
          data: { variableName: 'tabKey', mode: 'set' },
        },
        {
          id: 'sc-1',
          type: FLOW_NODE_TYPES.SCENARIO,
          position: { x: 650, y: 0 },
          data: {
            scenarioId: 'sc-batch',
            continueChatSession: false,
            conversationKeyMode: 'variable',
            conversationKeyVariable: 'tabKey',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'trigger', target: 'fe-1', targetHandle: 'trigger' },
        { id: 'e1b', source: 'start-1', sourceHandle: 'items', target: 'fe-1', targetHandle: 'items' },
        { id: 'e2', source: 'fe-1', sourceHandle: 'item', target: 'cs-1', targetHandle: 'trigger' },
        { id: 'e3', source: 'cs-1', sourceHandle: 'conversationKey', target: 'var-key', targetHandle: 'value' },
        { id: 'e4', source: 'var-key', sourceHandle: 'value', target: 'sc-1', targetHandle: 'trigger' },
      ],
    };

    const doneBatch = await env.engine.start({
      projectContext: env.projectContext,
      graph: batchGraph,
      awaitCompletion: true,
    });
    assert.strictEqual(doneBatch.instance.status, 'completed');

    // 2. Kiểm tra MCP Bridge Controller + MCP Server tools cho dps_conversation_*
    const bridgeMethods = createMcpBridgeMethods({
      projectManager: env.projectManager,
      workflowService: env.workflowService,
      conversationService: env.conversationService,
      webGatewayService: env.webGatewayService,
      durableExecutionStore: env.store,
      domainEventBus: env.eventBus,
    });

    const serverHandler = createMcpServerHandler({
      bridgeClient: {
        isBridgeAvailable: () => true,
        callRpc: async (method, args) => bridgeMethods[method](args),
      },
    });

    const listedAll = JSON.parse(
      (await serverHandler.executeTool('dps_conversation_list', { includeBatch: true })).content[0].text,
    );
    assert.strictEqual(listedAll.some((c) => c.kind === 'batch'), true);

    const listedMainOnly = JSON.parse(
      (await serverHandler.executeTool('dps_conversation_list', { includeBatch: false })).content[0].text,
    );
    assert.strictEqual(listedMainOnly.some((c) => c.kind === 'batch'), false);

    const createdMcp = JSON.parse(
      (
        await serverHandler.executeTool('dps_conversation_create', {
          title: 'MCP Chat',
          setPrimary: true,
        })
      ).content[0].text,
    );
    assert.strictEqual(createdMcp.isPrimary, true);

    const sentMcp = JSON.parse(
      (
        await serverHandler.executeTool('dps_conversation_send', {
          conversationUid: createdMcp.conversationUid,
          prompt: 'Xin chào từ MCP',
        })
      ).content[0].text,
    );
    assert.strictEqual(sentMcp.messages.length, 2);

    const renamedMcp = JSON.parse(
      (
        await serverHandler.executeTool('dps_conversation_rename', {
          conversationUid: createdMcp.conversationUid,
          title: 'MCP Chat Updated',
          expectedRevision: sentMcp.conversation.revision,
        })
      ).content[0].text,
    );
    assert.strictEqual(renamedMcp.title, 'MCP Chat Updated');
  } finally {
    env.database.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
