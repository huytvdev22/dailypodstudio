'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  WorkflowPilotTaskMapper,
  normalizeScenarioTemplate,
} = require('../../electron/workflow-pilot-task-mapper.cjs');
const {
  BpmnDefinitionService,
} = require('../../electron/bpmn-definition-service.cjs');
const {
  TaskExecutorRegistry,
} = require('../../electron/task-executor-registry.cjs');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const {
  DurableTaskRunner,
} = require('../../electron/durable-task-runner.cjs');
const {
  BpmnTaskAdapter,
} = require('../../electron/bpmn-task-adapter.cjs');
const {
  BpmnEngineAdapter,
} = require('../../electron/bpmn-engine-adapter.cjs');
const {
  WorkflowManager,
} = require('../../electron/workflow-manager.cjs');

const E2E_BPMN_PATH = path.resolve(
  __dirname,
  '../../electron/workflows/podcast-pilot-e2e.bpmn',
);
const E2E_BPMN_XML = fs.readFileSync(
  E2E_BPMN_PATH,
  'utf8',
);

function createProjectFileService() {
  return {
    resolveProjectPath(relativePath, projectContext) {
      const projectRoot = path.resolve(projectContext.projectDirectory);
      const resolvedPath = path.resolve(projectRoot, relativePath);
      const relativeToRoot = path.relative(projectRoot, resolvedPath);

      if (
        relativeToRoot.startsWith('..') ||
        path.isAbsolute(relativeToRoot)
      ) {
        throw new Error('Đường dẫn nằm ngoài thư mục dự án.');
      }

      return {
        project: {
          id: projectContext.projectId,
          projectDirectory: projectRoot,
        },
        projectRoot,
        resolvedPath,
        relativePath: relativeToRoot.split(path.sep).join('/'),
      };
    },
  };
}

// Giả lập 2 scenario thực tế có trong Firestore Scenario Collection
const REAL_SCRIPT_SCENARIO_ID = 'd549aa23-0ac6-42a5-9763-c496dad064de';
const REAL_TTS_SCENARIO_ID = 'e3ecec9d-12e0-4a1d-86ac-6dbe5e08185d';

function createScriptGenerationScenario() {
  return {
    id: REAL_SCRIPT_SCENARIO_ID,
    title: 'Tạo kịch bản podcast thực tế',
    prompt:
      'Viết podcast về chủ đề ${topic} cho đối tượng ${audience}. Góp ý nếu có: ${feedback}',
    questions: [],
    variables: [
      {
        name: 'topic',
        label: 'Chủ đề',
        type: 'text',
        required: true,
      },
      {
        name: 'audience',
        label: 'Khán giả',
        type: 'text',
        required: true,
      },
      {
        name: 'feedback',
        label: 'Góp ý điều chỉnh',
        type: 'textarea',
        required: false,
      },
    ],
  };
}

function createTtsTransformScenario() {
  return {
    id: REAL_TTS_SCENARIO_ID,
    title: 'Chuyển kịch bản sang định dạng đối thoại TTS',
    prompt:
      'Chuyển kịch bản sau sang kịch bản đối thoại hai người (Host 1, Host 2) sẵn sàng cho TTS: ${approved_script}',
    questions: [],
    variables: [
      {
        name: 'approved_script',
        label: 'Kịch bản đã duyệt',
        type: 'textarea',
        required: true,
      },
    ],
  };
}

function createPilotConfiguration() {
  return {
    scenario: createScriptGenerationScenario(),
    scenarioId: REAL_SCRIPT_SCENARIO_ID,
    ttsScenario: createTtsTransformScenario(),
    ttsScenarioId: REAL_TTS_SCENARIO_ID,
    values: {
      topic: 'Trí tuệ nhân tạo năm 2026',
      audience: 'Người làm công nghệ',
      // Feedback không bắt buộc nhập lúc start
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
}

async function waitFor(
  predicate,
  {
    timeoutMs = 5000,
    intervalMs = 15,
    message = 'Timed out chờ điều kiện',
  } = {},
) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const result = await predicate();
    if (result) return result;

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(message);
}

async function runTests() {
  const rootDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'podcast-pilot-e2e-test-'),
  );
  const projectDirectory = path.join(rootDirectory, 'podcast-project');
  fs.mkdirSync(projectDirectory, { recursive: true });

  console.log(
    '🧪 Bắt đầu Integration Test Phase 6: Scenario Resolution, Context Propagation & BPMN Loop...',
  );

  try {
    console.log(
      '--- 1. Kiểm tra Scenario ID Resolution & Chặn Publish khi ID không hợp lệ ---',
    );
    {
      const registry = new TaskExecutorRegistry();
      registry.register({
        taskType: 'scenario.execute',
        execute: async () => {},
      });
      registry.register({
        taskType: 'script.split',
        execute: async () => {},
      });

      // Scenario Library chỉ chứa 2 scenario thực tế
      const definitionService = new BpmnDefinitionService({
        taskExecutorRegistry: registry,
        scenarioProvider: () => ({
          scenarioTemplates: [
            createScriptGenerationScenario(),
            createTtsTransformScenario(),
          ],
        }),
      });

      // 1A. Template chưa chọn Scenario ID -> Bị từ chối khi validate designer
      await assert.rejects(
        async () => {
          await definitionService.extractTaskBindings(E2E_BPMN_XML);
        },
        (error) => {
          assert.strictEqual(
            error.code,
            'INVALID_BPMN_DESIGNER_METADATA',
          );
          return true;
        },
        'Chưa chọn Scenario ID phải bị chặn',
      );

      // 1B. Gán Scenario ID không tồn tại trong Firestore Scenario Collection -> Bị chặn với BPMN_SCENARIO_NOT_FOUND
      const invalidXml = E2E_BPMN_XML.replace(
        'id="GenerateScript"',
        'id="GenerateScript" dps:scenarioId="non-existent-uuid-12345"',
      );
      await assert.rejects(
        async () => {
          await definitionService.extractTaskBindings(invalidXml);
        },
        (error) => {
          assert.strictEqual(
            error.code,
            'BPMN_SCENARIO_NOT_FOUND',
          );
          return true;
        },
        'Scenario ID không tồn tại phải bị chặn với BPMN_SCENARIO_NOT_FOUND',
      );

      // 1C. Gán đúng các Scenario ID thực tế từ Scenario Library -> Validate và extract thành công
      const validXml = E2E_BPMN_XML.replace(
        'id="GenerateScript"',
        `id="GenerateScript" dps:scenarioId="${REAL_SCRIPT_SCENARIO_ID}"`,
      ).replace(
        'id="GenerateTtsScript"',
        `id="GenerateTtsScript" dps:scenarioId="${REAL_TTS_SCENARIO_ID}"`,
      );

      const extracted = await definitionService.extractTaskBindings(
        validXml,
      );

      assert.strictEqual(
        extracted.taskBindings.GenerateScript.scenarioId,
        REAL_SCRIPT_SCENARIO_ID,
      );
      assert.strictEqual(
        extracted.taskBindings.GenerateTtsScript.scenarioId,
        REAL_TTS_SCENARIO_ID,
      );
      assert.strictEqual(
        extracted.taskBindings.SplitTtsScript.taskType,
        'script.split',
      );
    }
    console.log(
      '✅ Scenario ID Resolution hoạt động chính xác: Chặn publish khi ID trống hoặc không tồn tại, chỉ chấp nhận ID thực tế.',
    );

    console.log(
      '--- 2. Happy Path & Conversation Context/URL Propagation sang GenerateTtsScript ---',
    );
    {
      const happyPathProjectDir = path.join(
        projectDirectory,
        'happy-path',
      );
      fs.mkdirSync(happyPathProjectDir, { recursive: true });
      const happyPathContext = {
        projectId: 'happy-path-project',
        projectDirectory: happyPathProjectDir,
      };

      const scenarioRuns = [];
      const splitRuns = [];
      const EXPECTED_SESSION_URL =
        'https://aistudio.google.com/prompts/pilot_session_001';

      class MockScenarioExecutor {
        constructor() {
          this.taskType = 'scenario.execute';
        }

        async execute(request) {
          const runIndex = scenarioRuns.length + 1;
          const isTtsTransform =
            request.input.scenario.id === REAL_TTS_SCENARIO_ID;
          const outputDir = path.join(
            happyPathProjectDir,
            '.podcast-studio',
            'scenario-runs',
            `run-${runIndex}`,
            'outputs',
          );
          fs.mkdirSync(outputDir, { recursive: true });
          const scriptFile = path.join(outputDir, 'step_001.md');

          let scriptContent;
          if (isTtsTransform) {
            // XÁC MINH GenerateTtsScript NHẬN CẢ APPROVED SCRIPT VÀ CONVERSATION URL:
            assert.strictEqual(
              request.input.studioUrl,
              EXPECTED_SESSION_URL,
              'GenerateTtsScript phải nhận đúng conversation context URL từ GenerateScript',
            );
            const approvedText =
              request.input.values?.approved_script ||
              request.input.values?.script ||
              '';
            assert.strictEqual(
              approvedText.includes('Bản thảo gốc'),
              true,
              'GenerateTtsScript phải nhận được kịch bản đã approve',
            );
            scriptContent =
              `Host 1: Xin chào! [vui vẻ]\nHost 2: Tiếp tục hội thoại: ${approvedText}`;
          } else {
            // GenerateScript vòng 1:
            assert.strictEqual(
              Boolean(request.input.values?.feedback),
              false,
              'Feedback không bắt buộc ở lần chạy đầu tiên',
            );
            scriptContent =
              'Host: Bản thảo gốc podcast AI 2026.';
          }

          fs.writeFileSync(scriptFile, scriptContent, 'utf8');

          scenarioRuns.push({
            scenarioId: request.input.scenario.id,
            request,
            scriptFile,
            scriptContent,
          });

          return {
            executionId: request.executionId,
            taskType: this.taskType,
            projectContext: request.projectContext,
            output: {
              runId: `run-${runIndex}`,
              status: 'completed',
              conversationUrl: isTtsTransform
                ? EXPECTED_SESSION_URL
                : EXPECTED_SESSION_URL, // GenerateScript trả về URL phiên
              manifest: {
                studioUrl: EXPECTED_SESSION_URL,
                outputs: [
                  {
                    sequence: 1,
                    content: scriptContent,
                    outputFile: scriptFile,
                  },
                ],
                projectOutputs: [],
              },
            },
          };
        }

        async cancel() {
          return true;
        }
      }

      class MockSplitExecutor {
        constructor() {
          this.taskType = 'script.split';
        }

        async execute(request) {
          splitRuns.push(request.input);
          return {
            executionId: request.executionId,
            taskType: this.taskType,
            projectContext: request.projectContext,
            output: {
              chunks: [
                {
                  sequence: 1,
                  speaker: 'Host 1',
                  text: 'Xin chào! [vui vẻ]',
                },
              ],
              totalChunks: 1,
            },
          };
        }

        async cancel() {
          return true;
        }
      }

      const registry = new TaskExecutorRegistry();
      registry.register(new MockScenarioExecutor());
      registry.register(new MockSplitExecutor());

      const database = new DurableExecutionDatabase({
        databasePath: path.join(rootDirectory, 'happy-path.sqlite'),
      });
      await database.initialize();
      const store = new DurableExecutionStore({ database });
      const runner = new DurableTaskRunner({ registry, store });
      const taskAdapter = new BpmnTaskAdapter({
        durableTaskRunner: runner,
        taskExecutorRegistry: registry,
      });
      const mapper = new WorkflowPilotTaskMapper({
        projectFileService: createProjectFileService(),
      });
      const enginePort = new BpmnEngineAdapter({
        taskAdapter,
        taskInputMapper: mapper,
      });
      const manager = new WorkflowManager({
        enginePort,
        store,
      });

      // Đăng ký BPMN Pilot với task bindings trỏ tới Scenario IDs thực tế
      await manager.registerDefinition({
        definitionId: 'podcast-pilot-e2e',
        version: 1,
        bpmnXml: E2E_BPMN_XML,
        taskBindings: {
          GenerateScript: {
            taskType: 'scenario.execute',
            scenarioId: REAL_SCRIPT_SCENARIO_ID,
          },
          GenerateTtsScript: {
            taskType: 'scenario.execute',
            scenarioId: REAL_TTS_SCENARIO_ID,
          },
          SplitTtsScript: { taskType: 'script.split' },
        },
      });

      const startVars = mapper.prepareStartVariables(
        createPilotConfiguration(),
      );

      await manager.startWorkflow({
        instanceId: 'happy-path-instance',
        projectContext: happyPathContext,
        definitionId: 'podcast-pilot-e2e',
        definitionVersion: 1,
        variables: startVars,
      });

      // 1. Chờ GenerateScript hoàn thành, ReviewScript waiting
      const waitingState = await waitFor(() => {
        const state = manager.getWorkflowState('happy-path-instance');
        return state.status === 'waiting' &&
          state.waitingActivities.some(
            (a) => a.activityId === 'ReviewScript',
          )
          ? state
          : null;
      });

      assert.strictEqual(scenarioRuns.length, 1);
      assert.strictEqual(
        scenarioRuns[0].scenarioId,
        REAL_SCRIPT_SCENARIO_ID,
      );

      // 2. Approve kịch bản
      const reviewActivity = waitingState.waitingActivities.find(
        (a) => a.activityId === 'ReviewScript',
      );
      await manager.completeUserTask({
        instanceId: 'happy-path-instance',
        activityId: 'ReviewScript',
        executionId: reviewActivity.executionId,
        decision: 'approve',
      });

      // 3. Chờ workflow completed sau khi chạy GenerateTtsScript và SplitTtsScript
      const completedState = await waitFor(
        () => {
          const state = manager.getWorkflowState('happy-path-instance');
          return state.status === 'completed' ? state : null;
        },
        { timeoutMs: 6000 },
      );

      assert.strictEqual(completedState.status, 'completed');
      assert.strictEqual(scenarioRuns.length, 2);
      assert.strictEqual(
        scenarioRuns[1].scenarioId,
        REAL_TTS_SCENARIO_ID,
      );

      // Xác minh SplitTtsScript chỉ nhận output từ GenerateTtsScript
      assert.strictEqual(splitRuns.length, 1);
      assert.strictEqual(
        splitRuns[0].scriptArtifact.filePath,
        scenarioRuns[1].scriptFile,
      );

      manager.dispose();
      database.close();
    }
    console.log(
      '✅ Happy Path: Conversation URL và Approved Script được truyền chuẩn xác sang GenerateTtsScript.',
    );

    console.log(
      '--- 3. Loop Path: Reject → ProvideFeedback → Generate v2 (session v2) → Approve → GenerateTtsScript (nhận session v2) ---',
    );
    {
      const loopProjectDir = path.join(projectDirectory, 'loop-path');
      fs.mkdirSync(loopProjectDir, { recursive: true });
      const loopContext = {
        projectId: 'loop-path-project',
        projectDirectory: loopProjectDir,
      };

      const scenarioRuns = [];
      const splitRuns = [];

      class MockLoopScenarioExecutor {
        constructor() {
          this.taskType = 'scenario.execute';
        }

        async execute(request) {
          const runIndex = scenarioRuns.length + 1;
          const isTtsTransform =
            request.input.scenario.id === REAL_TTS_SCENARIO_ID;
          const outputDir = path.join(
            loopProjectDir,
            '.podcast-studio',
            'scenario-runs',
            `run-${runIndex}`,
            'outputs',
          );
          fs.mkdirSync(outputDir, { recursive: true });
          const scriptFile = path.join(outputDir, 'step_001.md');

          let scriptContent;
          let sessionUrl;

          if (isTtsTransform) {
            // GenerateTtsScript BẮT BUỘC phải nhận session URL của lần chạy GenerateScript v2 (mới nhất)!
            assert.strictEqual(
              request.input.studioUrl,
              'https://aistudio.google.com/prompts/pilot_session_v2',
              'GenerateTtsScript phải tiếp tục đúng phiên chat v2 của GenerateScript',
            );
            const approvedText =
              request.input.values?.approved_script || '';
            assert.strictEqual(
              approvedText.includes('Bản thảo v2'),
              true,
              'GenerateTtsScript phải nhận bản thảo v2 đã tiếp thu feedback',
            );
            scriptContent = `Host 1: Kịch bản TTS từ phiên v2: ${approvedText}`;
            sessionUrl = 'https://aistudio.google.com/prompts/pilot_session_v2';
          } else {
            const fb = request.input.values?.feedback || '';
            if (fb) {
              scriptContent = `Host: Bản thảo v2 có feedback: [${fb}]`;
              sessionUrl = 'https://aistudio.google.com/prompts/pilot_session_v2';
            } else {
              scriptContent = 'Host: Bản thảo v1 cần chỉnh sửa.';
              sessionUrl = 'https://aistudio.google.com/prompts/pilot_session_v1';
            }
          }

          fs.writeFileSync(scriptFile, scriptContent, 'utf8');

          scenarioRuns.push({
            scenarioId: request.input.scenario.id,
            executionId: request.executionId,
            sessionUrl,
            scriptFile,
            scriptContent,
          });

          return {
            executionId: request.executionId,
            taskType: this.taskType,
            projectContext: request.projectContext,
            output: {
              runId: `run-${runIndex}`,
              status: 'completed',
              conversationUrl: sessionUrl,
              manifest: {
                studioUrl: sessionUrl,
                outputs: [
                  {
                    sequence: 1,
                    content: scriptContent,
                    outputFile: scriptFile,
                  },
                ],
                projectOutputs: [],
              },
            },
          };
        }

        async cancel() {
          return true;
        }
      }

      class MockLoopSplitExecutor {
        constructor() {
          this.taskType = 'script.split';
        }

        async execute(request) {
          splitRuns.push(request.input);
          return {
            executionId: request.executionId,
            taskType: this.taskType,
            projectContext: request.projectContext,
            output: {
              chunks: [
                {
                  sequence: 1,
                  speaker: 'Host 1',
                  text: request.input.scriptText,
                },
              ],
              totalChunks: 1,
            },
          };
        }

        async cancel() {
          return true;
        }
      }

      const registry = new TaskExecutorRegistry();
      registry.register(new MockLoopScenarioExecutor());
      registry.register(new MockLoopSplitExecutor());

      const database = new DurableExecutionDatabase({
        databasePath: path.join(rootDirectory, 'loop-path.sqlite'),
      });
      await database.initialize();
      const store = new DurableExecutionStore({ database });
      const runner = new DurableTaskRunner({ registry, store });
      const taskAdapter = new BpmnTaskAdapter({
        durableTaskRunner: runner,
        taskExecutorRegistry: registry,
      });
      const mapper = new WorkflowPilotTaskMapper({
        projectFileService: createProjectFileService(),
      });
      const enginePort = new BpmnEngineAdapter({
        taskAdapter,
        taskInputMapper: mapper,
      });
      const manager = new WorkflowManager({
        enginePort,
        store,
      });

      await manager.registerDefinition({
        definitionId: 'podcast-pilot-e2e',
        version: 1,
        bpmnXml: E2E_BPMN_XML,
        taskBindings: {
          GenerateScript: {
            taskType: 'scenario.execute',
            scenarioId: REAL_SCRIPT_SCENARIO_ID,
          },
          GenerateTtsScript: {
            taskType: 'scenario.execute',
            scenarioId: REAL_TTS_SCENARIO_ID,
          },
          SplitTtsScript: { taskType: 'script.split' },
        },
      });

      const startVars = mapper.prepareStartVariables(
        createPilotConfiguration(),
      );

      await manager.startWorkflow({
        instanceId: 'loop-path-instance',
        projectContext: loopContext,
        definitionId: 'podcast-pilot-e2e',
        definitionVersion: 1,
        variables: startVars,
      });

      // 1. Chờ vòng 1: GenerateScript v1 -> ReviewScript
      const waitingV1 = await waitFor(() => {
        const state = manager.getWorkflowState('loop-path-instance');
        return state.status === 'waiting' &&
          state.waitingActivities.some(
            (a) => a.activityId === 'ReviewScript',
          )
          ? state
          : null;
      });
      const reviewV1 = waitingV1.waitingActivities.find(
        (a) => a.activityId === 'ReviewScript',
      );

      // 2. Reject v1
      await manager.completeUserTask({
        instanceId: 'loop-path-instance',
        activityId: 'ReviewScript',
        executionId: reviewV1.executionId,
        decision: 'reject',
      });

      // 3. Chờ ProvideFeedback
      const feedbackWait = await waitFor(() => {
        const state = manager.getWorkflowState('loop-path-instance');
        return state.status === 'waiting' &&
          state.waitingActivities.some(
            (a) => a.activityId === 'ProvideFeedback',
          )
          ? state
          : null;
      });
      const fbActivity = feedbackWait.waitingActivities.find(
        (a) => a.activityId === 'ProvideFeedback',
      );

      // 4. Gửi feedback
      const feedbackNote = 'Thêm chi tiết về model reasoning';
      await manager.completeUserTask({
        instanceId: 'loop-path-instance',
        activityId: 'ProvideFeedback',
        executionId: fbActivity.executionId,
        decision: 'approve',
        variables: { feedback: feedbackNote },
      });

      // 5. Chờ GenerateScript v2 chạy xong -> ReviewScript lần 2
      const waitingV2 = await waitFor(() => {
        const state = manager.getWorkflowState('loop-path-instance');
        return state.status === 'waiting' &&
          scenarioRuns.length === 2 &&
          state.waitingActivities.some(
            (a) => a.activityId === 'ReviewScript',
          )
          ? state
          : null;
      });

      assert.strictEqual(scenarioRuns.length, 2);
      assert.notStrictEqual(
        scenarioRuns[0].executionId,
        scenarioRuns[1].executionId,
        'Hai vòng lặp GenerateScript phải có executionId khác nhau',
      );

      // 6. Approve v2
      const reviewV2 = waitingV2.waitingActivities.find(
        (a) => a.activityId === 'ReviewScript',
      );
      await manager.completeUserTask({
        instanceId: 'loop-path-instance',
        activityId: 'ReviewScript',
        executionId: reviewV2.executionId,
        decision: 'approve',
      });

      // 7. Chờ hoàn thành trọn vẹn
      const loopCompleted = await waitFor(() => {
        const state = manager.getWorkflowState('loop-path-instance');
        return state.status === 'completed' ? state : null;
      });

      assert.strictEqual(loopCompleted.status, 'completed');
      assert.strictEqual(scenarioRuns.length, 3);
      assert.strictEqual(
        scenarioRuns[2].scenarioId,
        REAL_TTS_SCENARIO_ID,
      );
      assert.strictEqual(
        scenarioRuns[2].sessionUrl,
        'https://aistudio.google.com/prompts/pilot_session_v2',
        'GenerateTtsScript phải tiếp tục đúng phiên chat v2',
      );

      // SplitTtsScript nhận output của GenerateTtsScript
      assert.strictEqual(splitRuns.length, 1);
      assert.strictEqual(
        splitRuns[0].scriptArtifact.filePath,
        scenarioRuns[2].scriptFile,
      );

      manager.dispose();
      database.close();
    }
    console.log(
      '✅ Loop Path: Quản lý context URL qua BPMN loop chính xác, GenerateTtsScript nhận đúng phiên v2 sau khi sửa.',
    );

    console.log(
      '--- 4. Ràng buộc an toàn: SplitTtsScript từ chối nếu thiếu output của GenerateTtsScript ---',
    );
    {
      const mapper = new WorkflowPilotTaskMapper({
        projectFileService: createProjectFileService(),
      });

      assert.throws(
        () => {
          mapper.mapServiceTaskInput({
            activityId: 'SplitTtsScript',
            variables: { workflowPilot: {} },
            taskOutputs: {
              GenerateScript: { outputReferences: [] },
            },
            projectContext: { projectDirectory: rootDirectory },
          });
        },
        {
          code: 'WORKFLOW_TTS_SCRIPT_OUTPUT_NOT_FOUND',
        },
      );
    }
    console.log(
      '✅ SplitTtsScript bắt buộc phải có output của GenerateTtsScript, không tự ý đọc GenerateScript.',
    );

    console.log(
      '🎉 TẤT CẢ CÁC BÀI TEST SCENARIO RESOLUTION, CONTEXT PROPAGATION & BPMN LOOP ĐÃ VƯỢT QUA!',
    );
  } finally {
    fs.rmSync(rootDirectory, { recursive: true, force: true });
  }
}

runTests().catch((error) => {
  console.error('❌ Integration Test thất bại:', error);
  process.exitCode = 1;
});
