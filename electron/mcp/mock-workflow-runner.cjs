'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DomainEventBus } = require('../domain-event-bus.cjs');
const {
  FLOW_NODE_TYPES,
  createDefaultPodcastFlowGraph,
} = require('../workflow-graph/graph-schema.cjs');
const { GraphWorkflowEngine } = require('../workflow-graph/graph-workflow-engine.cjs');
const { WorkflowService } = require('../workflow-service.cjs');
const { DurableExecutionDatabase } = require('../durable-execution-database.cjs');
const { DurableExecutionStore } = require('../durable-execution-store.cjs');
const { DurableTaskRunner } = require('../durable-task-runner.cjs');
const { AutomationExecutionGuard } = require('../automation-execution-guard.cjs');
const { ProjectManager } = require('../project-manager.cjs');
const { ProjectFileService } = require('../project-file-service.cjs');
const { WebGatewayService } = require('../web-gateway-service.cjs');
const { SpeechGatewayService } = require('../speech-gateway-service.cjs');
const { ImageGatewayService } = require('../image-gateway-service.cjs');
const { splitScriptIntoChunks } = require('../text-chunker.cjs');
const {
  TaskExecutorRegistry,
  WorkflowScenarioRunner,
  registerDefaultTaskExecutors,
} = require('../task-executors/index.cjs');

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

const MOCK_TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function buildMockFetch({ topic }) {
  const wavBase64 = createSilentWavBase64(0.3);
  return async (url, init = {}) => {
    let parsedBody = null;
    if (init && typeof init.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = null;
      }
    }
    if (String(url).endsWith('/v1/models')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            data: [
              { id: 'ai-studio/gemini-4-hydrogen', owned_by: 'ai-studio' },
              { id: 'gemini/gemini-3-pro', owned_by: 'gemini' },
            ],
          });
        },
      };
    }

    if (
      String(url).endsWith('/v1/images/generations') ||
      String(url).endsWith('/v1/images/edits')
    ) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            created: Math.floor(Date.now() / 1000),
            data: [
              {
                b64_json: MOCK_TINY_PNG_BASE64,
                revised_prompt: `Mock image for ${topic}`,
              },
            ],
          });
        },
      };
    }

    if (String(url).endsWith('/v2/responses')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            id: 'resp-mock-e2e',
            conversation_key: parsedBody?.conversation_key || 'conv-mock-e2e',
            conversation_url:
              parsedBody?.conversation_url || 'https://aistudio.google.com/prompts/mock-e2e',
            output_text: [
              `李明: Xin chào các bạn, hôm nay chúng ta cùng bàn về ${topic}.`,
              '王雨: Đúng vậy, công nghệ đang thay đổi cách sản xuất nội dung từng ngày.',
              '李明: Đặc biệt là quy trình tự động chia kịch bản và tạo voice theo chunk.',
              '王雨: Cảm ơn quý thính giả đã lắng nghe số podcast thử nghiệm này.',
            ].join('\n'),
          });
        },
      };
    }

    if (String(url).includes(':streamGenerateContent')) {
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

    throw new Error(`Unexpected Gateway URL in mock runner: ${url}`);
  };
}

/**
 * Chạy thử nghiệm E2E đầy đủ 3 bước Podcast (Scenario -> Split Script -> ForEach -> TTS Chunk -> Display)
 * trong thư mục sandbox tạm bằng GraphWorkflowEngine thật và mock Web Gateway.
 */
async function runWorkflowE2EMock(options = {}) {
  const startedAt = Date.now();
  const topic = String(options.topic || 'Podcast Tự Động Hóa MCP').trim();
  const chunkCount = Math.max(1, Math.min(8, Number(options.chunkCount) || 2));
  const charLimit = Math.max(40, Math.min(2000, Number(options.charLimit) || 90));
  const includeHumanReview = Boolean(options.includeHumanReview);
  const keepTemp = Boolean(options.keepTemp);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-mcp-e2e-'));
  let database = null;

  try {
    const userDataPath = path.join(tempRoot, 'userData');
    const projectsDir = path.join(tempRoot, 'projects');
    fs.mkdirSync(userDataPath, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });

    database = new DurableExecutionDatabase({
      databasePath: path.join(userDataPath, 'workflow-runtime.sqlite'),
      logger: { info() {}, warn() {}, error() {} },
    });
    await database.initialize();

    const store = new DurableExecutionStore({ database });
    const eventBus = new DomainEventBus({
      logger: { info() {}, warn() {}, error() {} },
    });
    const events = [];
    eventBus.subscribe((evt) => events.push(evt.type));

    const executionGuard = new AutomationExecutionGuard();
    const projectManager = new ProjectManager(userDataPath);
    const project = projectManager.createProject({
      name: `Mock E2E - ${topic}`,
      parentDirectory: projectsDir,
    });
    const projectContext = projectManager.resolveProjectContext(project.id);
    const projectFileService = new ProjectFileService(projectManager);

    const fetchImpl = buildMockFetch({ topic });
    const webGatewayService = new WebGatewayService(userDataPath, { fetchImpl });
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

    const mockScenarioLibrary = {
      getScenario(id) {
        if (id === 'scen-mock-e2e') {
          return {
            id: 'scen-mock-e2e',
            title: 'Mock 3-Step Podcast Scenario',
            prompt: 'Viết hội thoại podcast ngắn về {{topic}} giữa MC Nam và MC Nữ.',
          };
        }
        return null;
      },
    };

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
    const graphEngine = new GraphWorkflowEngine({
      store,
      taskRunner,
      executionGuard,
      scenarioLibraryService: mockScenarioLibrary,
      speechService,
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

    const graph = createDefaultPodcastFlowGraph();
    const scenarioNode = graph.nodes.find((n) => n.id === 'scenario-1');
    scenarioNode.data.scenarioId = 'scen-mock-e2e';

    const splitNode = graph.nodes.find((n) => n.id === 'split-1');
    splitNode.data.chunkCount = chunkCount;
    splitNode.data.charLimit = charLimit;

    const ttsNode = graph.nodes.find((n) => n.id === 'tts-1');
    ttsNode.data.profile = {
      InputValue1: '李明',
      InputValue2: '王雨',
      Voice1: 'Charon',
      Voice2: 'Aoede',
    };

    if (includeHumanReview) {
      const isV2 = Number(graph.schemaVersion) >= 2;
      graph.nodes.push({
        id: 'review-mock',
        type: FLOW_NODE_TYPES.HUMAN_REVIEW,
        position: { x: 460, y: 320 },
        data: {
          label: 'Duyệt kịch bản thử nghiệm',
          title: 'Mock Review',
          allowEdit: true,
          ...(isV2
            ? {
                inputBindings: {
                  data: { mode: 'ref', nodeId: 'scenario-1', path: 'script' },
                },
              }
            : {}),
        },
      });
      if (isV2 && splitNode?.data) {
        splitNode.data.inputBindings = {
          ...(splitNode.data.inputBindings || {}),
          script: { mode: 'ref', nodeId: 'review-mock', path: 'approved' },
        };
      }
      const scenToSplit = graph.edges.find(
        (e) => e.source === 'scenario-1' && e.target === 'split-1',
      );
      if (scenToSplit) {
        scenToSplit.target = 'review-mock';
        scenToSplit.targetHandle = isV2 ? 'in' : 'data';
        graph.edges.push({
          id: 'e-review-split',
          source: 'review-mock',
          sourceHandle: 'approved',
          target: 'split-1',
          targetHandle: isV2 ? 'in' : 'script',
        });
      }
    }

    let finalState = await workflowService.startWorkflow({
      projectContext,
      graph,
      inputVariables: { topic },
      awaitCompletion: true,
    });

    let humanReviewTested = false;
    if (includeHumanReview && finalState.instance.status === 'waiting') {
      finalState = await workflowService.completeUserTask({
        instanceId: finalState.instance.instanceId,
        nodeId: 'review-mock',
        decision: 'approve',
        actor: 'mcp-agent',
        awaitCompletion: true,
      });
      humanReviewTested = true;
    }

    const manifestPath = path.join(
      project.projectDirectory,
      'audio',
      'manifest.json',
    );
    const manifestExists = fs.existsSync(manifestPath);
    const manifest = manifestExists
      ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      : null;

    const audioChunks = (finalState.nodeStates || [])
      .filter(
        (act) =>
          act.taskType === 'audio.generate-chunk' &&
          (act.output?.audio || act.output?.asset),
      )
      .map((act) => {
        const audioOut = act.output.audio || act.output.asset;
        return {
          executionId: act.executionId,
          relativePath: audioOut.relativePath,
          exists: Boolean(audioOut.path && fs.existsSync(audioOut.path)),
          sizeBytes:
            audioOut.path && fs.existsSync(audioOut.path)
              ? fs.statSync(audioOut.path).size
              : 0,
          duration: audioOut.duration ?? null,
        };
      });

    return {
      success: finalState.instance.status === 'completed',
      instanceId: finalState.instance.instanceId,
      status: finalState.instance.status,
      durationMs: Date.now() - startedAt,
      guardReleased: !executionGuard.isBusy(),
      humanReviewTested,
      manifestExists,
      manifestResultCount: manifest?.results?.length ?? 0,
      audioChunks,
      nodeSummary: (finalState.nodeStates || []).map((act) => ({
        activityId: act.activityId,
        type: act.type,
        status: act.status,
        hasInputPreview: act.metadata?.inputPreview !== undefined,
        hasError: Boolean(act.error),
      })),
      emittedEventCount: events.length,
      tempRoot: keepTemp ? tempRoot : null,
    };
  } finally {
    if (database) {
      try {
        database.close();
      } catch (_err) {
        // Bỏ qua lỗi đóng DB
      }
    }
    if (!keepTemp) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }
}

module.exports = {
  runWorkflowE2EMock,
};
