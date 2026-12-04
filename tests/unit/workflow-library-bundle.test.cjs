'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DurableExecutionDatabase } = require('../../electron/durable-execution-database.cjs');
const { DurableExecutionStore } = require('../../electron/durable-execution-store.cjs');
const { DurableTaskRunner } = require('../../electron/durable-task-runner.cjs');
const { TaskExecutorRegistry } = require('../../electron/task-executors/task-executor-registry.cjs');
const { GraphWorkflowEngine } = require('../../electron/workflow-graph/graph-workflow-engine.cjs');
const {
  FLOW_NODE_TYPES,
  createDefaultPodcastFlowGraph,
} = require('../../electron/workflow-graph/graph-schema.cjs');
const {
  WorkflowService,
  DEFAULT_FLOW_ID,
} = require('../../electron/workflow-service.cjs');
const {
  FLOW_BUNDLE_FORMAT,
  FLOW_BUNDLE_FORMAT_VERSION,
} = require('../../electron/workflow-library-bundle.cjs');
const { ScenarioLibraryService } = require('../../electron/scenario-library-service.cjs');
const { SpeechProfileService } = require('../../electron/speech-profile-service.cjs');
const { readJsonSafe, writeAtomicJson } = require('../../electron/atomic-file.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');
const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');
const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const { SpeechGatewayService } = require('../../electron/speech-gateway-service.cjs');
const { createMcpBridgeMethods } = require('../../electron/mcp/mcp-bridge-controller.cjs');
const { TOOLS, RPC_TOOL_MAP } = require('../../electron/mcp/dps-mcp-server.cjs');

function createLocalSyncManager(userDataPath) {
  const scenarioLibraryPath = path.join(userDataPath, 'scenario_library.json');
  if (!fs.existsSync(scenarioLibraryPath)) {
    writeAtomicJson(scenarioLibraryPath, { scenarios: [] });
  }
  return {
    scenarioLibraryPath,
    getLocalScenarioLibrary() {
      return readJsonSafe(scenarioLibraryPath, { scenarios: [] });
    },
    getLocalConfigs() {
      return { scenarioTemplates: [] };
    },
    getLocalSpeechProfiles() {
      return { activeProfileName: null, profiles: {} };
    },
  };
}

async function createTestHarness(t, { cloudIdPrefix = null } = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-flow-bundle-test-'));

  const userDataPath = path.join(tempRoot, 'userData');
  fs.mkdirSync(userDataPath, { recursive: true });

  const database = new DurableExecutionDatabase({
    databasePath: path.join(userDataPath, 'runtime.sqlite'),
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => { try { database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const store = new DurableExecutionStore({ database });
  const registry = new TaskExecutorRegistry();
  for (const taskType of ['scenario.execute', 'script.split', 'audio.generate-chunk']) {
    registry.register({
      taskType,
      async execute() {
        return {};
      },
    });
  }
  const taskRunner = new DurableTaskRunner({ registry, store });
  const graphEngine = new GraphWorkflowEngine({ store, taskRunner });
  const eventBus = new DomainEventBus({
    logger: { info() {}, warn() {}, error() {} },
  });
  const capturedEvents = [];
  eventBus.subscribe((ev) => capturedEvents.push(ev));

  const syncManager = createLocalSyncManager(userDataPath);
  let cloudSeq = 0;
  let scenarioLibraryService;

  if (cloudIdPrefix) {
    syncManager.createScenarioLibraryItem = async ({ scenario }) => {
      cloudSeq += 1;
      const newScenario = {
        ...scenario,
        id: `${cloudIdPrefix}-${cloudSeq}`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const lib = syncManager.getLocalScenarioLibrary();
      lib.scenarios = [newScenario, ...(lib.scenarios || [])];
      writeAtomicJson(syncManager.scenarioLibraryPath, lib);
      return { scenario: newScenario, library: lib };
    };
    syncManager.listScenarioLibrary = async () => syncManager.getLocalScenarioLibrary();

    scenarioLibraryService = new ScenarioLibraryService({
      syncManager,
      authManager: {
        getCurrentUser: () => ({ email: 'tester@example.com', accessToken: 'tok' }),
      },
      logger: { info() {}, warn() {}, error() {} },
    });
  } else {
    scenarioLibraryService = new ScenarioLibraryService({
      syncManager,
      authManager: { getCurrentUser: () => null },
      logger: { info() {}, warn() {}, error() {} },
    });
  }

  const speechProfileService = new SpeechProfileService({
    userDataPath,
    syncManager,
    logger: { info() {}, warn() {}, error() {} },
  });

  const workflowService = new WorkflowService({
    store,
    graphEngine,
    taskExecutorRegistry: registry,
    scenarioLibraryService,
    speechProfileService,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });

  return {
    tempRoot,
    userDataPath,
    store,
    syncManager,
    scenarioLibraryService,
    speechProfileService,
    workflowService,
    eventBus,
    capturedEvents,
    registry,
  };
}

function buildFlowWithDependencies({
  scenarioId,
  profileName,
  topic = 'Chủ đề mẫu test',
  extraFilePath = null,
}) {
  const graph = createDefaultPodcastFlowGraph();
  graph.variables = { topic };
  const startNode = graph.nodes.find((n) => n.type === FLOW_NODE_TYPES.START);
  startNode.data = {
    ...(startNode.data || {}),
    variables: { topic },
    runtimeStatus: 'done',
    runtimeOutput: { leaked: true },
  };

  const scenarioNode = graph.nodes.find((n) => n.type === FLOW_NODE_TYPES.SCENARIO);
  scenarioNode.data = {
    ...(scenarioNode.data || {}),
    scenarioId,
    scenarioTitle: 'Cached Title Should Strip',
  };

  const ttsNode = graph.nodes.find((n) => n.type === FLOW_NODE_TYPES.TTS_CHUNK);
  ttsNode.data = {
    ...(ttsNode.data || {}),
    profileName,
  };

  if (extraFilePath) {
    const collectNode = graph.nodes.find((n) => n.type === FLOW_NODE_TYPES.COLLECT);
    const fileWriteId = 'node-file-write-abs';
    graph.nodes.push({
      id: fileWriteId,
      type: FLOW_NODE_TYPES.FILE_WRITE,
      position: { x: 900, y: 240 },
      data: {
        label: 'Ghi file tuyệt đối',
        relativePath: extraFilePath,
        bindings: {
          content: { mode: 'ref', nodeId: collectNode.id, fieldKey: 'items' },
        },
      },
    });
    graph.edges.push({
      id: 'edge-collect-filewrite',
      source: collectNode.id,
      sourceHandle: 'out',
      target: fileWriteId,
      targetHandle: 'in',
    });
  }

  return graph;
}

test('Export 1 Flow & Export toàn bộ Library: đóng gói sạch, deduplicate, và cảnh báo thiếu dependency', async (t) => {
  const source = await createTestHarness(t);

  const sc1 = await source.scenarioLibraryService.createScenario({
    id: 'sc-tech-01',
    title: 'Kịch bản Tech Sâu',
    group: 'tech',
    channel: 'youtube-tech',
    prompt: 'Viết kịch bản podcast về {{topic}}',
    questions: [{ id: 'q1', label: 'Chủ đề', key: 'topic' }],
    tags: ['tech'],
  });
  const scArchived = await source.scenarioLibraryService.createScenario({
    id: 'sc-archived-02',
    title: 'Kịch bản Đã Lưu Trữ',
    prompt: 'Old prompt',
  });
  await source.scenarioLibraryService.archiveScenario({ id: scArchived.scenario.id });

  source.speechProfileService.saveProfile({
    name: 'MC Tech Duo',
    profile: {
      InputValue1: 'Minh',
      Voice1: 'Charon',
      InputValue2: 'Lan',
      Voice2: 'Aoede',
      scene: 'Phòng thu công nghệ',
      sampleContext: 'Trò chuyện tự nhiên',
    },
  });

  const graph1 = buildFlowWithDependencies({
    scenarioId: sc1.scenario.id,
    profileName: 'MC Tech Duo',
    topic: 'Topic bí mật không nên lộ',
    extraFilePath: '/Users/huytv/Desktop/output.txt',
  });
  const flow1 = source.workflowService.createLibraryFlow({
    name: 'Kênh Tech Chính',
    channelTag: 'Tech',
    description: 'Flow chuẩn kênh Tech',
    graph: graph1,
  });

  const graph2 = buildFlowWithDependencies({
    scenarioId: sc1.scenario.id,
    profileName: 'MC Tech Duo',
  });
  const flow2 = source.workflowService.createLibraryFlow({
    name: 'Kênh Tech Phụ',
    channelTag: 'Tech',
    graph: graph2,
  });

  // 1. Export 1 flow cụ thể với resetInputValues=true
  const singleExport = source.workflowService.exportLibraryFlows({
    definitionIds: [flow1.definitionId],
    includeDependencies: true,
    resetInputValues: true,
    appVersion: '1.7.1',
  });

  assert.strictEqual(singleExport.bundle.format, FLOW_BUNDLE_FORMAT);
  assert.strictEqual(singleExport.bundle.formatVersion, FLOW_BUNDLE_FORMAT_VERSION);
  assert.strictEqual(singleExport.bundle.flows.length, 1);
  assert.strictEqual(singleExport.stats.flowCount, 1);
  assert.strictEqual(singleExport.stats.scenarioCount, 1);
  assert.strictEqual(singleExport.stats.profileCount, 1);
  assert.ok(singleExport.suggestedFileName.endsWith('.dpsflow.json'));

  const exportedGraph = singleExport.bundle.flows[0].graph;
  assert.strictEqual(exportedGraph.variables.topic, '');
  const exportedStart = exportedGraph.nodes.find((n) => n.type === FLOW_NODE_TYPES.START);
  assert.strictEqual(exportedStart.data.variables.topic, '');
  assert.strictEqual(exportedStart.data.runtimeStatus, undefined);
  assert.strictEqual(exportedStart.data.runtimeOutput, undefined);

  const exportedScenario = singleExport.bundle.dependencies.scenarios[0];
  assert.strictEqual(exportedScenario.id, 'sc-tech-01');
  assert.strictEqual(exportedScenario.channel, 'youtube-tech');
  assert.strictEqual(exportedScenario.createdAt, undefined);
  assert.strictEqual(exportedScenario.updatedAt, undefined);

  const exportedProfile = singleExport.bundle.dependencies.speechProfiles['MC Tech Duo'];
  assert.strictEqual(exportedProfile.Voice1, 'Charon');
  assert.strictEqual(exportedProfile.updatedAt, undefined);

  // Cảnh báo đường dẫn tuyệt đối (FILE_WRITE, FILE_READ, và binding mode: 'file')
  assert.ok(
    singleExport.warnings.some((w) => w.includes('đường dẫn tuyệt đối')),
    'Phải cảnh báo đường dẫn tuyệt đối ở node FILE_WRITE',
  );

  const fileReadGraph = createDefaultPodcastFlowGraph();
  const startForRead = fileReadGraph.nodes.find((n) => n.type === FLOW_NODE_TYPES.START);
  const displayForRead = fileReadGraph.nodes.find((n) => n.type === FLOW_NODE_TYPES.DISPLAY);
  fileReadGraph.nodes.push({
    id: 'node-file-read-abs',
    type: FLOW_NODE_TYPES.FILE_READ,
    position: { x: 250, y: 260 },
    data: {
      label: 'Đọc file ngoài',
      inputBindings: {
        path: { mode: 'file', value: '/Users/huytv/Documents/secret-note.txt' },
      },
    },
  });
  fileReadGraph.edges.push({
    id: 'edge-start-fileread',
    source: startForRead.id,
    sourceHandle: 'out',
    target: 'node-file-read-abs',
    targetHandle: 'in',
  });
  fileReadGraph.edges.push({
    id: 'edge-fileread-display',
    source: 'node-file-read-abs',
    sourceHandle: 'out',
    target: displayForRead.id,
    targetHandle: 'in',
  });
  const fileReadFlow = source.workflowService.createLibraryFlow({
    name: 'Flow Đọc File Tuyệt Đối',
    graph: fileReadGraph,
  });
  const fileReadExport = source.workflowService.exportLibraryFlows({
    definitionIds: [fileReadFlow.definitionId],
  });
  assert.ok(
    fileReadExport.warnings.some((w) => w.includes('Đọc file ngoài')),
    'Phải cảnh báo đường dẫn tuyệt đối ở node FILE_READ / binding mode=file',
  );

  // 2. Export toàn bộ library (gồm default + flow1 + flow2 + fileReadFlow) -> scenario & profile dùng chung không bị trùng
  const allExport = source.workflowService.exportLibraryFlows();
  assert.strictEqual(allExport.stats.flowCount, 4);
  assert.strictEqual(allExport.stats.scenarioCount, 1);
  assert.strictEqual(allExport.stats.profileCount, 1);

  // 3. Flow trỏ tới scenario đã archived / không tồn tại -> không crash, trả warning
  const brokenDepFlow = source.workflowService.createLibraryFlow({
    name: 'Flow Thiếu Dep',
    graph: buildFlowWithDependencies({
      scenarioId: 'sc-archived-02',
      profileName: 'Profile Không Tồn Tại',
    }),
  });
  const missingDepExport = source.workflowService.exportLibraryFlows({
    definitionIds: [brokenDepFlow.definitionId],
  });
  assert.strictEqual(missingDepExport.stats.scenarioCount, 0);
  assert.strictEqual(missingDepExport.stats.profileCount, 0);
  assert.ok(missingDepExport.warnings.length >= 2);
});

test('Import sang máy mới trắng: tự tạo Scenario (cloud ID mới) + SpeechProfile và Remap vào Flow', async (t) => {
  const source = await createTestHarness(t);
  await source.scenarioLibraryService.createScenario({
    id: 'sc-origin-999',
    title: 'Kịch bản Tài Chính',
    channel: 'finance-main',
    prompt: 'Phân tích thị trường {{topic}}',
    tags: ['finance'],
  });
  source.speechProfileService.saveProfile({
    name: 'MC Tài Chính',
    profile: {
      InputValue1: 'Nam',
      Voice1: 'Fenrir',
      InputValue2: 'Vy',
      Voice2: 'Kore',
      scene: 'Bản tin tài chính',
    },
  });

  const srcFlow = source.workflowService.createLibraryFlow({
    name: 'Kênh Tài Chính Daily',
    channelTag: 'Finance',
    description: 'Quy trình tài chính',
    graph: buildFlowWithDependencies({
      scenarioId: 'sc-origin-999',
      profileName: 'MC Tài Chính',
    }),
  });

  const { bundle } = source.workflowService.exportLibraryFlows({
    definitionIds: [srcFlow.definitionId],
  });

  // Máy đích mô phỏng cloud tạo scenarioId hoàn toàn mới ('cloud-sc-1')
  const target = await createTestHarness(t, { cloudIdPrefix: 'cloud-sc' });
  const importRes = await target.workflowService.importLibraryFlows(
    { bundle },
    { actor: 'user-ui', origin: 'ui' },
  );

  assert.strictEqual(importRes.summary.flowsCreated, 1);
  assert.strictEqual(importRes.summary.scenariosCreated, 1);
  assert.strictEqual(importRes.summary.profilesCreated, 1);
  assert.strictEqual(importRes.remappedScenarios[0].sourceId, 'sc-origin-999');
  assert.strictEqual(importRes.remappedScenarios[0].targetId, 'cloud-sc-1');

  const importedFlow = importRes.importedFlows[0];
  assert.strictEqual(importedFlow.name, 'Kênh Tài Chính Daily');
  assert.deepStrictEqual(importedFlow.summary.scenarioIds, ['cloud-sc-1']);
  assert.deepStrictEqual(importedFlow.summary.profileNames, ['MC Tài Chính']);

  const targetProfile = target.speechProfileService.getProfiles().profiles['MC Tài Chính'];
  assert.strictEqual(targetProfile.Voice1, 'Fenrir');
  const importedScenario = target.scenarioLibraryService.getScenario('cloud-sc-1');
  assert.strictEqual(importedScenario.channel, 'finance-main');
  assert.ok(
    target.capturedEvents.some(
      (ev) => ev.type === 'workflow.library.changed' && ev.payload?.action === 'created',
    ),
  );

  // Import lại chính bundle đó lần 2 (strategy='rename'):
  // Scenario & Speech Profile phải được REUSE chứ không nhân bản!
  const secondImport = await target.workflowService.importLibraryFlows({ bundle });
  assert.strictEqual(secondImport.summary.flowsCreated, 1);
  assert.strictEqual(secondImport.summary.scenariosCreated, 0);
  assert.strictEqual(secondImport.summary.scenariosReused, 1);
  assert.strictEqual(secondImport.summary.profilesCreated, 0);
  assert.strictEqual(secondImport.summary.profilesReused, 1);
  assert.strictEqual(secondImport.importedFlows[0].name, 'Kênh Tài Chính Daily (Imported)');
  assert.deepStrictEqual(secondImport.importedFlows[0].summary.scenarioIds, ['cloud-sc-1']);
});

test('Import xung đột: khác nội dung Speech Profile đổi tên & remap; test skip/overwrite/không ghi đè default', async (t) => {
  const source = await createTestHarness(t);
  await source.scenarioLibraryService.createScenario({
    id: 'sc-shared',
    title: 'Kịch bản Chung',
    prompt: 'Prompt gốc',
  });
  source.speechProfileService.saveProfile({
    name: 'MC Duo',
    profile: {
      InputValue1: 'An',
      Voice1: 'Zephyr',
      InputValue2: 'Bình',
      Voice2: 'Puck',
    },
  });

  const flowA = source.workflowService.createLibraryFlow({
    name: 'Flow Trùng Tên',
    description: 'Bản từ máy nguồn',
    graph: buildFlowWithDependencies({
      scenarioId: 'sc-shared',
      profileName: 'MC Duo',
    }),
  });
  const { bundle } = source.workflowService.exportLibraryFlows({
    definitionIds: [flowA.definitionId],
  });

  // Máy đích đã có sẵn Speech Profile 'MC Duo' nhưng giọng đọc KHÁC
  const target = await createTestHarness(t);
  target.speechProfileService.saveProfile({
    name: 'MC Duo',
    profile: {
      InputValue1: 'Hùng',
      Voice1: 'Orus',
      InputValue2: 'Trang',
      Voice2: 'Leda',
    },
  });
  const existingFlow = target.workflowService.createLibraryFlow({
    name: 'Flow Trùng Tên',
    description: 'Bản cũ trên máy đích',
  });

  // 1. Strategy = 'skip' -> khi toàn bộ Flow trùng tên bị skip, không tạo dependency thừa
  const skipRes = await target.workflowService.importLibraryFlows({
    bundle,
    conflictStrategy: 'skip',
  });
  assert.strictEqual(skipRes.summary.flowsSkipped, 1);
  assert.strictEqual(skipRes.summary.flowsCreated, 0);
  assert.strictEqual(skipRes.summary.profilesCreated, 0);
  assert.strictEqual(skipRes.summary.scenariosCreated, 0);

  let targetProfiles = target.speechProfileService.getProfiles().profiles;
  assert.strictEqual(targetProfiles['MC Duo'].Voice1, 'Orus');
  assert.strictEqual(targetProfiles['MC Duo (Imported)'], undefined);

  // 2. Strategy = 'overwrite' -> cập nhật flow trùng tên (trừ DEFAULT_FLOW_ID), tạo 'MC Duo (Imported)' & remap
  const overwriteRes = await target.workflowService.importLibraryFlows({
    bundle,
    conflictStrategy: 'overwrite',
  });
  assert.strictEqual(overwriteRes.summary.flowsUpdated, 1);
  assert.strictEqual(overwriteRes.summary.profilesCreated, 1);
  assert.strictEqual(overwriteRes.summary.scenariosCreated, 1);
  assert.strictEqual(overwriteRes.importedFlows[0].definitionId, existingFlow.definitionId);
  assert.strictEqual(overwriteRes.importedFlows[0].description, 'Bản từ máy nguồn');
  assert.deepStrictEqual(overwriteRes.importedFlows[0].summary.profileNames, [
    'MC Duo (Imported)',
  ]);

  targetProfiles = target.speechProfileService.getProfiles().profiles;
  assert.strictEqual(targetProfiles['MC Duo'].Voice1, 'Orus');
  assert.strictEqual(targetProfiles['MC Duo (Imported)'].Voice1, 'Zephyr');

  // Lần import lại với overwrite phải tái sử dụng 'MC Duo (Imported)' chứ không đẻ thêm '(Imported 2)'
  const secondOverwriteRes = await target.workflowService.importLibraryFlows({
    bundle,
    conflictStrategy: 'overwrite',
  });
  assert.strictEqual(secondOverwriteRes.summary.profilesCreated, 0);
  assert.strictEqual(secondOverwriteRes.summary.profilesReused, 1);
  assert.strictEqual(secondOverwriteRes.summary.scenariosCreated, 0);
  assert.strictEqual(secondOverwriteRes.summary.scenariosReused, 1);
  assert.deepStrictEqual(secondOverwriteRes.importedFlows[0].summary.profileNames, [
    'MC Duo (Imported)',
  ]);

  // 3. Không bao giờ ghi đè DEFAULT_FLOW_ID kể cả khi conflictStrategy = 'overwrite'
  const defaultExport = source.workflowService.exportLibraryFlows({
    definitionIds: [DEFAULT_FLOW_ID],
  });
  defaultExport.bundle.flows[0].description = 'Cố tình ghi đè default';
  const defaultOverwriteAttempt = await target.workflowService.importLibraryFlows({
    bundle: defaultExport.bundle,
    conflictStrategy: 'overwrite',
  });
  assert.strictEqual(defaultOverwriteAttempt.summary.flowsUpdated, 0);
  assert.strictEqual(defaultOverwriteAttempt.summary.flowsCreated, 1);
  assert.notStrictEqual(
    defaultOverwriteAttempt.importedFlows[0].definitionId,
    DEFAULT_FLOW_ID,
  );
  assert.strictEqual(
    defaultOverwriteAttempt.importedFlows[0].name,
    '3-Step Podcast Flow (Imported)',
  );
});

test('Validation fail-fast: bundle lỗi hoặc graph hỏng không tạo rác Scenario/Profile', async (t) => {
  const target = await createTestHarness(t);

  await assert.rejects(
    () => target.workflowService.importLibraryFlows({ bundle: { format: 'wrong' } }),
    (err) => err.code === 'VALIDATION_ERROR',
  );

  await assert.rejects(
    () =>
      target.workflowService.importLibraryFlows({
        bundle: {
          format: FLOW_BUNDLE_FORMAT,
          formatVersion: 99,
          flows: [{ name: 'Bad', graph: createDefaultPodcastFlowGraph() }],
        },
      }),
    (err) => err.code === 'VALIDATION_ERROR',
  );

  // Bundle có 1 flow graph không hợp lệ (thiếu Start block) -> fail-fast trước khi tạo Scenario/Profile
  const badGraph = {
    schemaVersion: 2,
    variables: {},
    nodes: [{ id: 'n1', type: FLOW_NODE_TYPES.DISPLAY, position: { x: 0, y: 0 }, data: {} }],
    edges: [],
  };

  await assert.rejects(
    () =>
      target.workflowService.importLibraryFlows({
        bundle: {
          format: FLOW_BUNDLE_FORMAT,
          formatVersion: FLOW_BUNDLE_FORMAT_VERSION,
          flows: [{ name: 'Broken Flow', graph: badGraph }],
          dependencies: {
            scenarios: [{ id: 'sc-orphan', title: 'Orphan Scenario', prompt: 'x' }],
            speechProfiles: {
              OrphanProfile: {
                InputValue1: 'A',
                Voice1: 'Zephyr',
                InputValue2: 'B',
                Voice2: 'Puck',
              },
            },
          },
        },
      }),
    (err) => err.code === 'VALIDATION_ERROR',
  );

  const scenariosAfterFail = await target.scenarioLibraryService.listScenarios();
  assert.strictEqual(scenariosAfterFail.scenarios.length, 0);
  const profilesAfterFail = target.speechProfileService.getProfiles().profiles;
  assert.strictEqual(Object.keys(profilesAfterFail).length, 0);

  // Fail-fast Speech Profile: profile thứ 2 thiếu Voice2 -> không ghi profile thứ 1 xuống đĩa
  const graphUseTwoProfiles = createDefaultPodcastFlowGraph();
  const ttsA = graphUseTwoProfiles.nodes.find((n) => n.type === FLOW_NODE_TYPES.TTS_CHUNK);
  ttsA.data = { ...(ttsA.data || {}), profileName: 'ValidProfile1' };
  const forEachNode = graphUseTwoProfiles.nodes.find((n) => n.type === FLOW_NODE_TYPES.FOR_EACH);
  const collectNode = graphUseTwoProfiles.nodes.find((n) => n.type === FLOW_NODE_TYPES.COLLECT);
  graphUseTwoProfiles.nodes.push({
    id: 'tts-second-invalid',
    type: FLOW_NODE_TYPES.TTS_CHUNK,
    position: { x: 520, y: 260 },
    data: {
      label: 'TTS 2',
      profileName: 'InvalidProfile2',
      inputBindings: {
        chunk: { mode: 'ref', nodeId: forEachNode.id, fieldKey: 'item' },
      },
    },
  });
  graphUseTwoProfiles.edges.push({
    id: 'edge-fe-tts2',
    source: forEachNode.id,
    sourceHandle: 'loop',
    target: 'tts-second-invalid',
    targetHandle: 'in',
  });
  graphUseTwoProfiles.edges.push({
    id: 'edge-tts2-collect',
    source: 'tts-second-invalid',
    sourceHandle: 'out',
    target: collectNode.id,
    targetHandle: 'in',
  });

  await assert.rejects(
    () =>
      target.workflowService.importLibraryFlows({
        bundle: {
          format: FLOW_BUNDLE_FORMAT,
          formatVersion: FLOW_BUNDLE_FORMAT_VERSION,
          flows: [{ name: 'Flow Hai Profile', graph: graphUseTwoProfiles }],
          dependencies: {
            scenarios: [],
            speechProfiles: {
              ValidProfile1: {
                InputValue1: 'An',
                Voice1: 'Zephyr',
                InputValue2: 'Bình',
                Voice2: 'Puck',
              },
              InvalidProfile2: {
                InputValue1: 'An',
                Voice1: 'Zephyr',
                InputValue2: 'Bình',
                Voice2: '',
              },
            },
          },
        },
      }),
    (err) => err.code === 'VALIDATION_ERROR',
  );

  const profilesAfterProfileFail = target.speechProfileService.getProfiles().profiles;
  assert.strictEqual(
    profilesAfterProfileFail.ValidProfile1,
    undefined,
    'Không được lưu ValidProfile1 xuống đĩa khi InvalidProfile2 lỗi',
  );
});

test('MCP Control Plane: exportLibraryFlows & importLibraryFlows hoạt động đầy đủ qua bridge', async (t) => {
  const harness = await createTestHarness(t);
  const projectsDir = path.join(harness.tempRoot, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  const projectManager = new ProjectManager(harness.userDataPath);
  projectManager.createProject({ name: 'MCP Project', parentDirectory: projectsDir });
  const projectFileService = new ProjectFileService(projectManager);
  const executionGuard = new AutomationExecutionGuard();
  const webGatewayService = new WebGatewayService(harness.userDataPath);
  const speechGatewayService = new SpeechGatewayService({
    webGatewayService,
    userDataPath: harness.userDataPath,
    projectManager,
    projectFileService,
    executionGuard,
    logger: { info() {}, warn() {}, error() {} },
  });

  const methods = createMcpBridgeMethods({
    app: { getVersion: () => '1.7.1' },
    domainEventBus: harness.eventBus,
    projectManager,
    projectFileService,
    scenarioLibraryService: harness.scenarioLibraryService,
    speechProfileService: harness.speechProfileService,
    workflowService: harness.workflowService,
    webGatewayService,
    speechGatewayService,
    syncManager: harness.syncManager,
    durableExecutionStore: harness.store,
    automationExecutionGuard: executionGuard,
    splitScriptIntoChunks: () => [],
    getProjectStorageSettings: () => ({}),
    getAutomationState: () => ({}),
    stopActiveAutomation: async () => {},
    getMainWindow: () => null,
    getRendererConsoleErrors: () => [],
  });

  assert.ok(TOOLS.some((tool) => tool.name === 'dps_workflow_export_library_flows'));
  assert.ok(TOOLS.some((tool) => tool.name === 'dps_workflow_import_library_flows'));
  assert.strictEqual(
    RPC_TOOL_MAP.dps_workflow_export_library_flows || 'exportLibraryFlows',
    'exportLibraryFlows',
  );

  const exported = await methods.exportLibraryFlows({ includeDependencies: true });
  assert.strictEqual(exported.bundle.format, FLOW_BUNDLE_FORMAT);
  assert.strictEqual(exported.bundle.appVersion, '1.7.1');

  const imported = await methods.importLibraryFlows({
    bundle: exported.bundle,
    conflictStrategy: 'rename',
  });
  assert.strictEqual(imported.summary.flowsCreated, 1);
  assert.ok(
    harness.capturedEvents.some(
      (ev) => ev.type === 'workflow.library.changed' && ev.origin === 'mcp',
    ),
  );
});
