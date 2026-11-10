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
  ScenarioExecutor,
} = require('../../electron/task-executors.cjs');
const {
  TASK_ERROR_CATEGORIES,
} = require('../../electron/task-executor.cjs');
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
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');

const BPMN_PATH = path.resolve(
  __dirname,
  '../../electron/workflows/daily-podcast-pilot.bpmn',
);
const BPMN_XML = fs.readFileSync(
  BPMN_PATH,
  'utf8',
);

function createProjectFileService() {
  return {
    resolveProjectPath(
      relativePath,
      projectContext,
    ) {
      const projectRoot = path.resolve(
        projectContext.projectDirectory,
      );
      const resolvedPath = path.resolve(
        projectRoot,
        relativePath,
      );
      const relativeToRoot = path.relative(
        projectRoot,
        resolvedPath,
      );

      if (
        relativeToRoot.startsWith('..') ||
        path.isAbsolute(relativeToRoot)
      ) {
        throw new Error(
          'Đường dẫn nằm ngoài thư mục dự án.',
        );
      }

      return {
        project: {
          id: projectContext.projectId,
          projectDirectory: projectRoot,
        },
        projectRoot,
        resolvedPath,
        relativePath: relativeToRoot
          .split(path.sep)
          .join('/'),
      };
    },
  };
}

function createPilotConfiguration() {
  return {
    scenario: {
      id: 'scenario-real-pilot',
      title: 'Tạo kịch bản podcast',
      prompt:
        'Viết podcast về ${topic} cho ${audience}.',
      questions: [],
    },
    scenarioId: 'scenario-real-pilot',
    projectTaskId: 'project-task-script',
    values: {
      topic: 'Công nghệ',
      audience: 'Người mới',
    },
    worker: {
      mode: 'parallel',
      workerCount: 3,
      startAt: 0,
    },
    studio: {
      continueSession: true,
      historyUrl:
        'https://aistudio.google.com/prompts/session_123',
    },
    splitOptions: {
      chunkCount: 2,
      overlapLines: 1,
      charLimit: 500,
      splitBySpeaker: true,
      preserveQuotes: true,
    },
  };
}

async function assertRejectsWithCode(
  action,
  expectedCode,
) {
  try {
    await action();
    assert.fail(
      `Phải phát sinh lỗi ${expectedCode}.`,
    );
  } catch (error) {
    assert.strictEqual(
      error.code,
      expectedCode,
    );
    return error;
  }
}

async function waitFor(
  predicate,
  {
    timeoutMs = 3000,
    intervalMs = 10,
    message = 'Timed out',
  } = {},
) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const result = predicate();
    if (result) return result;

    await new Promise((resolve) =>
      setTimeout(resolve, intervalMs),
    );
  }

  throw new Error(message);
}

async function main() {
  const rootDirectory = fs.mkdtempSync(
    path.join(
      os.tmpdir(),
      'workflow-pilot-integration-',
    ),
  );
  const projectDirectory = path.join(
    rootDirectory,
    'project',
  );
  fs.mkdirSync(projectDirectory, {
    recursive: true,
  });

  const projectContext = Object.freeze({
    projectId: 'real-pilot-project',
    projectDirectory,
  });
  const mapper = new WorkflowPilotTaskMapper({
    projectFileService:
      createProjectFileService(),
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });

  console.log(
    '🧪 Bắt đầu Integration Test Workflow Pilot Real Executor Contract...',
  );

  try {
    console.log(
      '--- 1. Chuẩn hóa Scenario input đầy đủ ---',
    );
    {
      const variables =
        mapper.prepareStartVariables(
          createPilotConfiguration(),
        );
      const pilot =
        variables.workflowPilot;

      assert.strictEqual(
        pilot.scenario.id,
        'scenario-real-pilot',
      );
      assert.strictEqual(
        pilot.projectTaskId,
        'project-task-script',
      );
      assert.deepStrictEqual(
        pilot.values,
        {
          topic: 'Công nghệ',
          audience: 'Người mới',
        },
      );
      assert.strictEqual(
        pilot.worker.mode,
        'parallel',
      );
      assert.strictEqual(
        pilot.worker.workerCount,
        3,
      );
      assert.strictEqual(
        pilot.studio.studioUrl,
        'https://aistudio.google.com/prompts/session_123',
      );
      assert.strictEqual(
        pilot.splitOptions.charLimit,
        500,
      );
    }
    console.log(
      '✅ Scenario, variables, worker và conversation URL được chuẩn hóa.',
    );

    console.log(
      '--- 2. Required input validation ---',
    );
    {
      await assertRejectsWithCode(
        async () =>
          normalizeScenarioTemplate({
            title: 'Thiếu ID',
            prompt: 'Prompt',
          }),
        'INVALID_WORKFLOW_PILOT_INPUT',
      );

      await assertRejectsWithCode(
        async () =>
          mapper.prepareStartVariables({
            scenario: {
              id: 'empty-prompt',
              title: 'Prompt rỗng',
              prompt: '',
              questions: [],
            },
          }),
        'INVALID_WORKFLOW_PILOT_INPUT',
      );

      await assertRejectsWithCode(
        async () =>
          mapper.prepareStartVariables({
            ...createPilotConfiguration(),
            studio: {
              continueSession: true,
              historyUrl:
                'https://example.com/not-ai-studio',
            },
          }),
        'INVALID_WORKFLOW_PILOT_INPUT',
      );
    }
    console.log(
      '✅ Thiếu Scenario ID, prompt và history URL sai đều bị chặn.',
    );

    console.log(
      '--- 3. Generate Script input mapping ---',
    );
    {
      const variables =
        mapper.prepareStartVariables(
          createPilotConfiguration(),
        );
      const input =
        mapper.mapServiceTaskInput({
          activityId: 'GenerateScript',
          variables,
          taskOutputs: {},
          projectContext,
        });

      assert.strictEqual(
        input.scenario.id,
        'scenario-real-pilot',
      );
      assert.strictEqual(
        input.projectTaskId,
        'project-task-script',
      );
      assert.strictEqual(
        input.values.topic,
        'Công nghệ',
      );
      assert.strictEqual(
        input.mode,
        'parallel',
      );
      assert.strictEqual(
        input.workerCount,
        3,
      );
      assert.strictEqual(
        input.startAt,
        0,
      );
    }
    console.log(
      '✅ BPMN Generate Script nhận đúng contract của ScenarioExecutor.',
    );

    console.log(
      '--- 4. Artifact output mapping sang Split Script ---',
    );
    {
      const outputDirectory = path.join(
        projectDirectory,
        '.podcast-studio',
        'scenario-runs',
        'run-001',
        'outputs',
      );
      fs.mkdirSync(outputDirectory, {
        recursive: true,
      });
      const scriptPath = path.join(
        outputDirectory,
        'step_001.md',
      );
      fs.writeFileSync(
        scriptPath,
        'Host: Kịch bản thật từ artifact.',
        'utf8',
      );
      const variables =
        mapper.prepareStartVariables(
          createPilotConfiguration(),
        );
      const taskOutputs = {
        GenerateScript: {
          runId: 'run-001',
          outputReferences: [
            {
              kind: 'scenario-output',
              sequence: 1,
              path: scriptPath,
            },
          ],
          manifest: {
            outputs: [
              {
                sequence: 1,
                outputFile: scriptPath,
              },
            ],
            projectOutputs: [],
          },
        },
      };
      const input =
        mapper.mapServiceTaskInput({
          activityId: 'SplitScript',
          variables,
          taskOutputs,
          projectContext,
        });

      assert.strictEqual(
        input.scriptText,
        'Host: Kịch bản thật từ artifact.',
      );
      assert.strictEqual(
        input.scriptArtifact.filePath,
        scriptPath,
      );
      assert.strictEqual(
        input.scriptArtifact.relativePath,
        '.podcast-studio/scenario-runs/run-001/outputs/step_001.md',
      );
      assert.strictEqual(
        input.options.charLimit,
        500,
      );
    }
    console.log(
      '✅ Split Script đọc nội dung từ artifact reference, không nhồi script vào BPMN variables.',
    );

    console.log(
      '--- 5. Artifact ngoài Project Context bị từ chối ---',
    );
    {
      const externalScriptPath = path.join(
        rootDirectory,
        'external-script.md',
      );
      fs.writeFileSync(
        externalScriptPath,
        'Host: Không hợp lệ.',
        'utf8',
      );
      const variables =
        mapper.prepareStartVariables(
          createPilotConfiguration(),
        );

      await assertRejectsWithCode(
        async () =>
          mapper.mapServiceTaskInput({
            activityId: 'SplitScript',
            variables,
            taskOutputs: {
              GenerateScript: {
                outputReferences: [
                  {
                    kind: 'scenario-output',
                    path: externalScriptPath,
                  },
                ],
              },
            },
            projectContext,
          }),
        'WORKFLOW_SCRIPT_ARTIFACT_MISSING',
      );
    }
    console.log(
      '✅ Output mapping không đọc artifact nằm ngoài Project.',
    );

    console.log(
      '--- 6. ScenarioExecutor mock host giữ contract thật ---',
    );
    {
      let receivedOptions;
      const scriptPath = path.join(
        projectDirectory,
        'script',
        'generated.md',
      );
      fs.mkdirSync(path.dirname(scriptPath), {
        recursive: true,
      });
      fs.writeFileSync(
        scriptPath,
        'Host: Real host contract.',
        'utf8',
      );
      const mockHost = {
        startRun: async (options) => {
          receivedOptions = options;
          return {
            runId: 'real-contract-run',
            status: 'completed',
            outputs: [
              {
                sequence: 1,
                content:
                  'Host: Real host contract.',
                outputFile: scriptPath,
              },
            ],
            projectOutputs: [
              {
                key: 'script',
                relativePath:
                  'script/generated.md',
                resolvedPath: scriptPath,
              },
            ],
          };
        },
        stopRun: async () => true,
        waitForIdle: async () => true,
      };
      const executor = new ScenarioExecutor({
        scenarioStudioHost: mockHost,
      });
      const variables =
        mapper.prepareStartVariables(
          createPilotConfiguration(),
        );
      const input =
        mapper.mapServiceTaskInput({
          activityId: 'GenerateScript',
          variables,
          taskOutputs: {},
          projectContext,
        });
      const result = await executor.execute({
        executionId:
          'scenario-real-contract-001',
        projectContext,
        input,
      });

      assert.deepStrictEqual(
        receivedOptions.projectContext,
        projectContext,
      );
      assert.strictEqual(
        receivedOptions.scenario.id,
        'scenario-real-pilot',
      );
      assert.strictEqual(
        receivedOptions.projectTaskId,
        'project-task-script',
      );
      assert.strictEqual(
        result.output.outputReferences.some(
          (reference) =>
            reference.kind ===
            'project-output',
        ),
        true,
      );
    }
    console.log(
      '✅ ScenarioExecutor gọi mock host bằng đúng input/output contract của ScenarioStudioHost.',
    );

    console.log(
      '--- 7. Cancellation chờ mock host cleanup ---',
    );
    {
      let stopCount = 0;
      let idleCount = 0;
      let releaseRun;
      const mockHost = {
        startRun: () =>
          new Promise((resolve) => {
            releaseRun = resolve;
          }),
        stopRun: async () => {
          stopCount += 1;
          return true;
        },
        waitForIdle: async () => {
          idleCount += 1;
          releaseRun({
            runId: 'cancelled-run',
            status: 'cancelled',
            outputs: [],
            projectOutputs: [],
          });
          return true;
        },
      };
      const executor = new ScenarioExecutor({
        scenarioStudioHost: mockHost,
      });
      const registry =
        new TaskExecutorRegistry();
      registry.register(executor);
      const database =
        new DurableExecutionDatabase({
          databasePath: path.join(
            rootDirectory,
            'cancel.sqlite',
          ),
        });
      await database.initialize();
      const store =
        new DurableExecutionStore({
          database,
        });
      const runner = new DurableTaskRunner({
        registry,
        store,
      });
      const executionPromise = runner.execute({
        executionId:
          'scenario-cancel-integration',
        idempotencyKey:
          'scenario-cancel-integration',
        taskType: 'scenario.execute',
        projectContext,
        input: {
          scenario: {
            id: 'cancel-scenario',
            title: 'Cancel Scenario',
            prompt: 'Prompt',
          },
        },
      });

      await waitFor(
        () =>
          store.getTaskExecution(
            'scenario-cancel-integration',
          )?.status === 'running',
        {
          message:
            'Scenario execution không chuyển running.',
        },
      );

      const cancelled = await runner.cancel(
        'scenario.execute',
        'scenario-cancel-integration',
      );

      assert.strictEqual(cancelled, true);
      assert.strictEqual(stopCount, 1);
      assert.strictEqual(idleCount, 1);

      try {
        await executionPromise;
        assert.fail(
          'Execution phải kết thúc bằng cancellation error.',
        );
      } catch (error) {
        assert.strictEqual(
          error.category,
          TASK_ERROR_CATEGORIES.CANCELLATION,
        );
      }

      assert.strictEqual(
        store.getTaskExecution(
          'scenario-cancel-integration',
        ).status,
        'cancelled',
      );
      database.close();
    }
    console.log(
      '✅ Cancel truyền tới host, chờ idle và persist Cancelled.',
    );

    console.log(
      '--- 8. Cancellation timeout giữ trạng thái để reconciliation ---',
    );
    {
      const mockHost = {
        startRun: () =>
          new Promise(() => {}),
        stopRun: async () => true,
        waitForIdle: async () => false,
      };
      const executor = new ScenarioExecutor({
        scenarioStudioHost: mockHost,
      });
      const registry =
        new TaskExecutorRegistry();
      registry.register(executor);
      const database =
        new DurableExecutionDatabase({
          databasePath: path.join(
            rootDirectory,
            'cancel-timeout.sqlite',
          ),
        });
      await database.initialize();
      const store =
        new DurableExecutionStore({
          database,
        });
      const runner = new DurableTaskRunner({
        registry,
        store,
      });
      void runner
        .execute({
          executionId:
            'scenario-cancel-timeout',
          idempotencyKey:
            'scenario-cancel-timeout',
          taskType: 'scenario.execute',
          projectContext,
          input: {
            scenario: {
              id: 'timeout-scenario',
              title: 'Timeout Scenario',
              prompt: 'Prompt',
            },
          },
        })
        .catch(() => {});

      await waitFor(
        () =>
          store.getTaskExecution(
            'scenario-cancel-timeout',
          )?.status === 'running',
      );

      const cancelled = await runner.cancel(
        'scenario.execute',
        'scenario-cancel-timeout',
      );

      assert.strictEqual(cancelled, false);
      assert.strictEqual(
        store.getTaskExecution(
          'scenario-cancel-timeout',
        ).status,
        'running',
      );
      store.markTaskNeedsReconciliation(
        'scenario-cancel-timeout',
        {
          category: 'cancellation',
          code:
            'WORKFLOW_TASK_CANCELLATION_INCOMPLETE',
          message:
            'Host cleanup chưa được xác nhận.',
        },
      );
      assert.strictEqual(
        store.getTaskExecution(
          'scenario-cancel-timeout',
        ).status,
        'needs-reconciliation',
      );
      database.close();
    }
    console.log(
      '✅ Cleanup timeout không bị coi là business cancellation thành công.',
    );

    console.log(
      '--- 9. Project ownership ngăn dispatch đồng thời ---',
    );
    {
      const guard =
        new AutomationExecutionGuard();
      const lease = guard.acquire({
        projectId: 'project-a',
        projectDirectory:
          '/projects/project-a',
        kind: 'scenario',
      });

      assert.throws(
        () =>
          guard.acquire({
            projectId: 'project-b',
            projectDirectory:
              '/projects/project-b',
            kind: 'scenario',
          }),
        /đang chạy/,
      );
      assert.strictEqual(
        guard.release(lease),
        true,
      );
    }
    console.log(
      '✅ Global guard tiếp tục bảo đảm chỉ một Project sở hữu automation.',
    );

    console.log(
      '--- 10. Generate → Review → Split dùng artifact thật ---',
    );
    {
      const integrationProjectDirectory =
        path.join(
          rootDirectory,
          'full-pilot-project',
        );
      fs.mkdirSync(
        integrationProjectDirectory,
        {
          recursive: true,
        },
      );
      const integrationProjectContext = {
        projectId: 'full-pilot-project',
        projectDirectory:
          integrationProjectDirectory,
      };
      const integrationMapper =
        new WorkflowPilotTaskMapper({
          projectFileService:
            createProjectFileService(),
        });
      const generatedScripts = [];
      const splitInputs = [];

      class MockScenarioExecutor {
        constructor() {
          this.taskType =
            'scenario.execute';
        }

        async execute(request) {
          const version =
            generatedScripts.length + 1;
          const outputDirectory =
            path.join(
              integrationProjectDirectory,
              '.podcast-studio',
              'scenario-runs',
              `run-${version}`,
              'outputs',
            );
          fs.mkdirSync(outputDirectory, {
            recursive: true,
          });
          const scriptPath = path.join(
            outputDirectory,
            'step_001.md',
          );
          const scriptText =
            `Host: Generated artifact version ${version}`;
          fs.writeFileSync(
            scriptPath,
            scriptText,
            'utf8',
          );
          generatedScripts.push({
            request,
            scriptPath,
            scriptText,
          });

          return {
            executionId:
              request.executionId,
            taskType: this.taskType,
            projectContext:
              request.projectContext,
            output: {
              runId: `run-${version}`,
              status: 'completed',
              outputReferences: [
                {
                  kind:
                    'scenario-output',
                  sequence: 1,
                  path: scriptPath,
                },
              ],
              manifest: {
                outputs: [
                  {
                    sequence: 1,
                    content: scriptText,
                    outputFile:
                      scriptPath,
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
          splitInputs.push(request.input);
          return {
            executionId:
              request.executionId,
            taskType: this.taskType,
            projectContext:
              request.projectContext,
            output: {
              chunks: [
                {
                  sequence: 1,
                  speaker: 'Host',
                  text:
                    request.input.scriptText,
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

      const registry =
        new TaskExecutorRegistry();
      registry.register(
        new MockScenarioExecutor(),
      );
      registry.register(
        new MockSplitExecutor(),
      );
      const database =
        new DurableExecutionDatabase({
          databasePath: path.join(
            rootDirectory,
            'full-pilot.sqlite',
          ),
        });
      await database.initialize();
      const store =
        new DurableExecutionStore({
          database,
        });
      const runner = new DurableTaskRunner({
        registry,
        store,
      });
      const taskAdapter =
        new BpmnTaskAdapter({
          durableTaskRunner: runner,
          taskExecutorRegistry: registry,
        });
      const enginePort =
        new BpmnEngineAdapter({
          taskAdapter,
          taskInputMapper:
            integrationMapper,
        });
      const manager =
        new WorkflowManager({
          enginePort,
          store,
        });
      const bindings = {
        GenerateScript: {
          taskType:
            'scenario.execute',
        },
        SplitScript: {
          taskType: 'script.split',
        },
      };
      await manager.registerDefinition({
        definitionId:
          'daily-podcast-real-pilot',
        version: 1,
        bpmnXml: BPMN_XML,
        taskBindings: bindings,
      });
      const variables =
        integrationMapper.prepareStartVariables(
          createPilotConfiguration(),
        );

      await manager.startWorkflow({
        instanceId:
          'full-pilot-instance',
        projectContext:
          integrationProjectContext,
        definitionId:
          'daily-podcast-real-pilot',
        definitionVersion: 1,
        variables,
      });
      const firstWaiting = await waitFor(
        () => {
          const state =
            manager.getWorkflowState(
              'full-pilot-instance',
            );
          return state.status === 'waiting'
            ? state
            : null;
        },
      );
      const firstArtifact =
        integrationMapper.getReviewArtifact({
          taskOutputs:
            firstWaiting.output
              .taskOutputs,
          projectContext:
            integrationProjectContext,
        });

      assert.strictEqual(
        fs.readFileSync(
          firstArtifact.filePath,
          'utf8',
        ),
        'Host: Generated artifact version 1',
      );

      await manager.completeUserTask({
        instanceId:
          'full-pilot-instance',
        activityId: 'ReviewScript',
        executionId:
          firstWaiting.waitingActivities[0]
            .executionId,
        decision: 'reject',
      });
      const secondWaiting = await waitFor(
        () => {
          const state =
            manager.getWorkflowState(
              'full-pilot-instance',
            );
          return (
            state.status === 'waiting' &&
            generatedScripts.length === 2
          )
            ? state
            : null;
        },
      );
      const secondArtifact =
        integrationMapper.getReviewArtifact({
          taskOutputs:
            secondWaiting.output
              .taskOutputs,
          projectContext:
            integrationProjectContext,
        });

      assert.notStrictEqual(
        firstArtifact.filePath,
        secondArtifact.filePath,
      );
      assert.strictEqual(
        fs.existsSync(firstArtifact.filePath),
        true,
      );
      assert.strictEqual(
        fs.readFileSync(
          secondArtifact.filePath,
          'utf8',
        ),
        'Host: Generated artifact version 2',
      );

      await manager.completeUserTask({
        instanceId:
          'full-pilot-instance',
        activityId: 'ReviewScript',
        executionId:
          secondWaiting.waitingActivities[0]
            .executionId,
        decision: 'approve',
      });
      const completed = await waitFor(
        () => {
          const state =
            manager.getWorkflowState(
              'full-pilot-instance',
            );
          return state.status ===
            'completed'
            ? state
            : null;
        },
      );

      assert.strictEqual(
        splitInputs.length,
        1,
      );
      assert.strictEqual(
        splitInputs[0].scriptText,
        'Host: Generated artifact version 2',
      );
      assert.strictEqual(
        splitInputs[0].scriptArtifact
          .filePath,
        secondArtifact.filePath,
      );
      assert.strictEqual(
        completed.output.taskOutputs
          .SplitScript.totalChunks,
        1,
      );

      manager.dispose();
      database.close();
    }
    console.log(
      '✅ Reject giữ artifact cũ, tạo version mới và Approve truyền đúng script mới sang Split.',
    );

    console.log(
      '🎉 TOÀN BỘ TEST WORKFLOW PILOT REAL EXECUTOR CONTRACT ĐÃ VƯỢT QUA!',
    );
  } finally {
    fs.rmSync(rootDirectory, {
      recursive: true,
      force: true,
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
