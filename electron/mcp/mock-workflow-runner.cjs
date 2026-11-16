'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  WorkflowPilotTaskMapper,
  normalizeScenarioTemplate,
} = require('../workflow-pilot-task-mapper.cjs');
const {
  BpmnDefinitionService,
} = require('../bpmn-definition-service.cjs');
const {
  TaskExecutorRegistry,
} = require('../task-executors/index.cjs');
const {
  DurableExecutionDatabase,
} = require('../durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../durable-execution-store.cjs');
const {
  DurableTaskRunner,
} = require('../durable-task-runner.cjs');
const {
  BpmnTaskAdapter,
} = require('../bpmn-task-adapter.cjs');
const {
  BpmnEngineAdapter,
} = require('../bpmn-engine-adapter.cjs');
const {
  WorkflowManager,
} = require('../workflow-manager.cjs');

const E2E_BPMN_PATH = path.resolve(
  __dirname,
  '../../tests/fixtures/bpmn/legacy-podcast-pilot-e2e.bpmn',
);

const MOCK_SCRIPT_SCENARIO_ID = 'mock-scenario-script-gen';
const MOCK_TTS_SCENARIO_ID = 'mock-scenario-tts-transform';

function createMockScenarioLibrary() {
  return [
    {
      id: MOCK_SCRIPT_SCENARIO_ID,
      title: 'Tạo kịch bản podcast AI',
      prompt: 'Tạo kịch bản chủ đề ${topic}. Góp ý: ${feedback}',
      variables: [
        { name: 'topic', label: 'Chủ đề', required: true },
        { name: 'audience', label: 'Khán giả', required: false },
        { name: 'feedback', label: 'Góp ý điều chỉnh', required: false },
      ],
    },
    {
      id: MOCK_TTS_SCENARIO_ID,
      title: 'Chuyển kịch bản sang định dạng TTS',
      prompt: 'Chuyển kịch bản sang đối thoại TTS: ${approved_script}',
      variables: [
        { name: 'approved_script', label: 'Kịch bản đã duyệt', required: true },
      ],
    },
  ];
}

/**
 * Chạy mô phỏng workflow E2E với Mock Executors
 * Đảm bảo 100% an toàn: không gọi Google AI Studio hay trình duyệt thật.
 */
async function runMockWorkflow({
  definitionId = 'podcast-pilot-e2e',
  definitionVersion = 1,
  variables = {},
  autoApprove = true,
  rejectCount = 0,
  feedbackOnReject = 'Cần chỉnh sửa giọng văn tự nhiên hơn.',
  maxWaitMs = 15000,
} = {}) {
  const tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'dps-mcp-mock-wf-'),
  );
  const dbPath = path.join(tempDir, 'workflow-runtime.sqlite');
  const projectDir = path.join(tempDir, 'mock-project');
  fs.mkdirSync(projectDir, { recursive: true });

  const projectContext = {
    projectId: 'mock-proj-01',
    projectDirectory: projectDir,
  };

  const projectFileService = {
    resolveProjectPath(relativePath) {
      const resolvedPath = path.resolve(projectDir, relativePath);
      return {
        project: projectContext,
        projectRoot: projectDir,
        resolvedPath,
        relativePath,
      };
    },
  };

  const scenarioLibrary = createMockScenarioLibrary();
  let scriptRunCount = 0;
  let ttsRunCount = 0;
  const executionRecords = [];

  const mockScenarioExecutor = {
    taskType: 'scenario.execute',
    async execute(request) {
      const { input } = request;
      const scenarioId = input.scenarioId || input.scenario?.id;

      if (scenarioId === MOCK_SCRIPT_SCENARIO_ID) {
        scriptRunCount += 1;
        const round = scriptRunCount;
        const artifactPath = path.join(
          projectDir,
          `script-round-${round}.txt`,
        );
        const scriptContent = `[Kịch bản Podcast tập 1 - Lần ${round}]\nChủ đề: ${
          input.values?.topic || 'Công nghệ AI'
        }\nNội dung chi tiết kịch bản...`;
        fs.writeFileSync(artifactPath, scriptContent, 'utf8');

        executionRecords.push({
          activity: 'GenerateScript',
          round,
          scenarioId,
          artifactPath,
        });

        const conversationKey = `mock-conv-key-${round}`;
        const conversationId = `mock-conv-id-${round}`;

        return {
          executionId: request.executionId,
          taskType: this.taskType,
          status: 'SUCCESS',
          output: {
            runId: `run-${round}`,
            status: 'completed',
            scenarioId,
            conversationKey,
            conversationId,
            manifest: {
              conversationKey,
              conversationId,
              outputs: [
                {
                  sequence: 1,
                  content: scriptContent,
                  outputFile: artifactPath,
                },
              ],
              projectOutputs: [],
            },
          },
          metrics: { durationMs: 120 },
        };
      }

      if (scenarioId === MOCK_TTS_SCENARIO_ID) {
        ttsRunCount += 1;
        const artifactPath = path.join(
          projectDir,
          'tts-script-final.txt',
        );
        const ttsContent = `Host 1: Chào mừng các bạn đến với bản tin podcast.\nHost 2: Hôm nay chúng ta sẽ bàn về AI.\n[Nguồn từ: ${String(input.values?.approved_script || '').slice(0, 40)}]`;
        fs.writeFileSync(artifactPath, ttsContent, 'utf8');

        executionRecords.push({
          activity: 'GenerateTtsScript',
          scenarioId,
          artifactPath,
        });

        const conversationKey =
          input.conversationKey || 'mock-conv-key-1';
        const conversationId =
          input.conversationId || 'mock-conv-id-1';

        return {
          executionId: request.executionId,
          taskType: this.taskType,
          status: 'SUCCESS',
          output: {
            runId: `run-tts-${ttsRunCount}`,
            status: 'completed',
            scenarioId,
            conversationKey,
            conversationId,
            manifest: {
              conversationKey,
              conversationId,
              outputs: [
                {
                  sequence: 1,
                  content: ttsContent,
                  outputFile: artifactPath,
                },
              ],
              projectOutputs: [],
            },
          },
          metrics: { durationMs: 150 },
        };
      }

      throw new Error(`Mock Scenario Executor không hỗ trợ scenarioId: ${scenarioId}`);
    },
  };

  const mockSplitExecutor = {
    taskType: 'script.split',
    async execute(request) {
      const { input } = request;
      const chunks = [
        'Host 1: Chào mừng các bạn đến với bản tin podcast.',
        'Host 2: Hôm nay chúng ta sẽ bàn về AI.',
      ];
      executionRecords.push({
        activity: 'SplitTtsScript',
        chunkCount: chunks.length,
      });
      return {
        executionId: request.executionId,
        taskType: this.taskType,
        status: 'SUCCESS',
        output: {
          outputFile: input.outputFile,
          chunkCount: chunks.length,
          manifest: {
            chunks,
            chunkCount: chunks.length,
          },
        },
      };
    },
  };

  const registry = new TaskExecutorRegistry();
  registry.register(mockScenarioExecutor);
  registry.register(mockSplitExecutor);

  const database = new DurableExecutionDatabase({
    databasePath: dbPath,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  await database.initialize();

  const store = new DurableExecutionStore({ database });
  const runner = new DurableTaskRunner({
    registry,
    store,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  const bpmnTaskAdapter = new BpmnTaskAdapter({
    durableTaskRunner: runner,
    taskExecutorRegistry: registry,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  const taskInputMapper = new WorkflowPilotTaskMapper({
    projectFileService,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  const enginePort = new BpmnEngineAdapter({
    taskAdapter: bpmnTaskAdapter,
    taskInputMapper,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  const definitionService = new BpmnDefinitionService({
    taskExecutorRegistry: registry,
    scenarioProvider: () => ({
      scenarioTemplates: scenarioLibrary.map(normalizeScenarioTemplate),
    }),
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  const workflowManager = new WorkflowManager({
    enginePort,
    store,
    durableTaskRunner: runner,
    automationExecutionGuard: {
      getOwner: () => null,
      async runGuarded(scope, fn) {
        return fn();
      },
    },
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  try {
    const bpmnXml = fs.readFileSync(E2E_BPMN_PATH, 'utf8');
    await workflowManager.registerDefinition({
      definitionId: 'podcast-pilot-e2e',
      version: 1,
      bpmnXml,
      taskBindings: {
        GenerateScript: {
          taskType: 'scenario.execute',
          scenarioId: MOCK_SCRIPT_SCENARIO_ID,
        },
        ReviewScript: {
          activityType: 'bpmn:UserTask',
          outputMappings: { reviewApproved: "decision == 'approve'" },
        },
        ProvideFeedback: {
          activityType: 'bpmn:UserTask',
          outputMappings: { feedback: 'feedback || manualTaskNote' },
        },
        GenerateTtsScript: {
          taskType: 'scenario.execute',
          scenarioId: MOCK_TTS_SCENARIO_ID,
        },
        SplitTtsScript: { taskType: 'script.split' },
      },
      metadata: { name: 'Podcast Pilot E2E' },
    });

    const scriptScenario = scenarioLibrary.find(
      (s) => s.id === MOCK_SCRIPT_SCENARIO_ID,
    );
    const ttsScenario = scenarioLibrary.find(
      (s) => s.id === MOCK_TTS_SCENARIO_ID,
    );

    const pilotConfig = {
      scenario: scriptScenario,
      scenarioId: MOCK_SCRIPT_SCENARIO_ID,
      ttsScenario: ttsScenario,
      ttsScenarioId: MOCK_TTS_SCENARIO_ID,
      values: {
        topic: variables.topic || 'Trí tuệ nhân tạo thế hệ mới',
        audience: variables.audience || 'Developer và AI Enthusiast',
        ...variables,
      },
      worker: {
        mode: 'sequential',
        workerCount: 1,
        startAt: 0,
      },
      studio: {
        continueSession: false,
        historyUrl: '',
      },
      splitOptions: {
        chunkCount: 2,
        overlapLines: 1,
        charLimit: 400,
      },
    };

    const startVariables = taskInputMapper.prepareStartVariables(pilotConfig);

    const startResult = await workflowManager.startWorkflow({
      projectContext,
      definitionId,
      definitionVersion,
      variables: startVariables,
      metadata: {
        pilotConfiguration: pilotConfig,
        triggerSource: 'mcp-mock-test',
      },
    });

    const instanceId = startResult.instanceId;
    let currentRejects = 0;
    const startTime = Date.now();

    // Vòng lặp quan sát và tương tác với User Task
    while (Date.now() - startTime < maxWaitMs) {
      const state = workflowManager.getWorkflowState(instanceId);
      if (
        state.status === 'completed' ||
        state.status === 'failed' ||
        state.status === 'cancelled'
      ) {
        break;
      }

      if (state.status === 'waiting' && state.waitingActivities?.length > 0) {
        const waitingTask = state.waitingActivities[0];
        if (waitingTask.activityId === 'ReviewScript') {
          if (currentRejects < rejectCount) {
            currentRejects += 1;
            await workflowManager.completeUserTask({
              instanceId,
              activityId: 'ReviewScript',
              executionId: waitingTask.executionId,
              decision: 'reject',
              actor: 'mcp-test-runner',
              note: `Reject lần ${currentRejects} cho mục đích kiểm thử vòng lặp`,
            });
          } else {
            await workflowManager.completeUserTask({
              instanceId,
              activityId: 'ReviewScript',
              executionId: waitingTask.executionId,
              decision: 'approve',
              actor: 'mcp-test-runner',
              note: 'Phê duyệt kịch bản',
            });
          }
        } else if (waitingTask.activityId === 'ProvideFeedback') {
          await workflowManager.completeUserTask({
            instanceId,
            activityId: 'ProvideFeedback',
            executionId: waitingTask.executionId,
            decision: 'approve',
            variables: {
              feedback: `${feedbackOnReject} (Lần sửa: ${currentRejects})`,
            },
            actor: 'mcp-test-runner',
            note: 'Cung cấp phản hồi điều chỉnh',
          });
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const finalState = workflowManager.getWorkflowState(instanceId);
    const finalDashboard = workflowManager.getWorkflowDashboard(instanceId);
    let totalEvents = 0;
    if (finalDashboard?.timeline) {
      for (const item of finalDashboard.timeline) {
        if (item.executionId) {
          const events = store.listExecutionEvents(item.executionId);
          totalEvents += events.length;
        }
      }
    }

    return {
      success: finalState.status === 'completed',
      instanceId,
      status: finalState.status,
      variables: finalState.variables,
      scriptRunCount,
      ttsRunCount,
      executions: executionRecords,
      logCount: totalEvents,
      dashboard: {
        summary: finalDashboard.summary,
        completedActivities: finalDashboard.completedActivities,
      },
    };
  } finally {
    try {
      workflowManager.dispose();
      database.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {
      // Dọn dẹp an toàn
    }
  }
}

module.exports = {
  runMockWorkflow,
  createMockScenarioLibrary,
  MOCK_SCRIPT_SCENARIO_ID,
  MOCK_TTS_SCENARIO_ID,
};
