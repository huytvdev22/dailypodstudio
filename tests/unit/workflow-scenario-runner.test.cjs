'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const {
  WorkflowScenarioRunner,
  normalizeScenarioSteps,
  replaceVariables,
  normalizeStudioUrl,
  DEFAULT_URL,
} = require('../../electron/task-executors/scenario-runner/index.cjs');

const {
  ScenarioExecutor,
  TASK_TYPES,
  TASK_ERROR_CATEGORIES,
} = require('../../electron/task-executors/index.cjs');

test('WorkflowScenarioRunner - Helper Functions', async (t) => {
  await t.test('normalizeScenarioSteps chuẩn hóa prompt đơn và câu hỏi danh sách', () => {
    const single = normalizeScenarioSteps({
      title: 'Prompt Đơn',
      prompt: 'Viết nội dung ngắn',
    });
    assert.strictEqual(single.length, 1);
    assert.strictEqual(single[0].sequence, 1);
    assert.strictEqual(single[0].prompt, 'Viết nội dung ngắn');

    const multi = normalizeScenarioSteps({
      title: 'Kịch bản 3 bước',
      questions: [
        { title: 'Bước 1', prompt: 'Prompt 1' },
        { title: 'Bước 2', prompt: 'Prompt 2' },
      ],
    });
    assert.strictEqual(multi.length, 2);
    assert.strictEqual(multi[0].sequence, 1);
    assert.strictEqual(multi[1].sequence, 2);

    const empty = normalizeScenarioSteps({});
    assert.deepStrictEqual(empty, []);
  });

  await t.test('replaceVariables thay thế chính xác biến và output các bước trước', () => {
    const text = 'Chủ đề: ${topic}. Bước 1: ${step_1_output}. Cuối: ${previous_output}.';
    const values = { topic: 'Podcast AI' };
    const outputs = [
      { sequence: 1, content: 'Nội dung bước 1' },
      { sequence: 2, content: 'Nội dung bước 2' },
    ];

    const result = replaceVariables(text, values, outputs);
    assert.strictEqual(
      result,
      'Chủ đề: Podcast AI. Bước 1: Nội dung bước 1. Cuối: Nội dung bước 2.',
    );
  });

  await t.test('normalizeStudioUrl kiểm tra và chuẩn hóa URL AI Studio', () => {
    assert.strictEqual(normalizeStudioUrl(''), DEFAULT_URL);
    assert.strictEqual(normalizeStudioUrl(DEFAULT_URL), DEFAULT_URL);
    assert.strictEqual(
      normalizeStudioUrl('https://aistudio.google.com/prompts/1234abcd'),
      'https://aistudio.google.com/prompts/1234abcd',
    );
    assert.throws(
      () => normalizeStudioUrl('https://google.com/search'),
      /URL Google AI Studio không hợp lệ/,
    );
  });
});

test('WorkflowScenarioRunner - Execution & Durable 3-Tier Outputs', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-scenario-runner-'));
  const projectDirectory = path.join(tempDir, 'project-1');
  fs.mkdirSync(projectDirectory, { recursive: true });

  const projectContext = {
    projectId: 'test-project-001',
    projectDirectory,
  };

  const runner = new WorkflowScenarioRunner({
    userDataPath: tempDir,
  });

  await t.test('runScenario tạo đầy đủ file outputs, manifest và script/generated.md', async () => {
    const progressLog = [];
    const result = await runner.runScenario({
      scenario: {
        title: 'Kịch bản Test',
        questions: [
          { title: 'Phần 1: Mở đầu', prompt: 'Viết mở đầu podcast về ${topic}' },
          { title: 'Phần 2: Thân bài', prompt: 'Viết thân bài tiếp nối ${previous_output}' },
        ],
      },
      values: { topic: 'Công nghệ 2026' },
      projectContext,
      reportProgress: (p) => progressLog.push(p),
    });

    assert.strictEqual(result.status, 'completed');
    assert.ok(result.runId.startsWith('wf-run-'));
    assert.ok(result.scriptContent.includes('Công nghệ 2026'));

    // Kiểm tra Tầng 1: Tệp tin trên đĩa
    const runDir = path.join(projectDirectory, '.podcast-studio', 'scenario-runs', result.runId);
    assert.ok(fs.existsSync(path.join(runDir, 'manifest.json')));
    assert.ok(fs.existsSync(path.join(runDir, 'outputs', 'step_001.md')));
    assert.ok(fs.existsSync(path.join(runDir, 'outputs', 'step_002.md')));

    // Kiểm tra tệp kịch bản chính thức của project
    const projectGeneratedScript = path.join(projectDirectory, 'script', 'generated.md');
    assert.ok(fs.existsSync(projectGeneratedScript));
    assert.strictEqual(fs.readFileSync(projectGeneratedScript, 'utf8'), result.scriptContent);

    // Kiểm tra outputReferences trả về duy nhất 1 artifact kịch bản chính thức
    assert.strictEqual(result.outputReferences.length, 1);
    const projectRef = result.outputReferences[0];
    assert.strictEqual(projectRef.kind, 'project-output');
    assert.strictEqual(projectRef.outputKey, 'generated-script');
    assert.strictEqual(projectRef.path, projectGeneratedScript);

    assert.ok(progressLog.length > 0);
  });

  await t.test('Mặc định trong 1 project các kịch bản tự động kế thừa cùng 1 cuộc trò chuyện Google AI Studio', async () => {
    const chatUrl = 'https://aistudio.google.com/prompts/chat-session-xyz123';
    // Mô phỏng kịch bản 1 hoàn thành và ghi nhận conversationUrl
    runner.projectConversationUrls.set(projectContext.projectId, chatUrl);

    // Kịch bản 2 chạy không truyền studioUrl
    const res2 = await runner.runScenario({
      scenario: {
        title: 'Kịch bản 2 tiếp nối hội thoại',
        prompt: 'Dịch sang tiếng Anh: ${step_1_output}',
      },
      values: {},
      projectContext,
    });

    assert.strictEqual(res2.status, 'completed');
    assert.strictEqual(res2.studioUrl, chatUrl);
    assert.strictEqual(res2.conversationUrl, chatUrl);
  });

  await t.test('Hai kịch bản chạy tuần tự với AutomationExecutionGuard giải phóng và chuyển giao quyền thành công', async () => {
    const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');
    const guard = new AutomationExecutionGuard();
    const runnerWithGuard = new WorkflowScenarioRunner({
      userDataPath: tempDir,
      executionGuard: guard,
    });

    const run1 = await runnerWithGuard.runScenario({
      scenario: {
        title: 'Task 1',
        prompt: 'Nội dung Task 1',
      },
      projectContext,
    });
    assert.strictEqual(run1.status, 'completed');
    assert.strictEqual(guard.isBusy(), false, 'Guard phải được giải phóng sau Task 1');

    const run2 = await runnerWithGuard.runScenario({
      scenario: {
        title: 'Task 2',
        prompt: 'Nội dung Task 2',
      },
      projectContext,
    });
    assert.strictEqual(run2.status, 'completed');
    assert.strictEqual(guard.isBusy(), false, 'Guard phải được giải phóng sau Task 2');
  });

  await t.test('Option continueChatSession = false sẽ không tái sử dụng đoạn chat trước và mở đoạn chat mới', async () => {
    const runDisabled = await runner.runScenario({
      scenario: {
        title: 'Task Độc Lập Mới',
        prompt: 'Tôi muốn bắt đầu một chủ đề hoàn toàn mới',
      },
      projectContext,
      continueChatSession: false,
    });
    assert.strictEqual(runDisabled.status, 'completed');
    assert.strictEqual(
      runDisabled.studioUrl,
      'https://aistudio.google.com/prompts/new_chat',
      'Phải mở đoạn chat mới tại prompts/new_chat khi continueChatSession = false',
    );
  });

  await t.test('Live View methods quản lý trạng thái hiển thị an toàn', () => {
    assert.strictEqual(runner.getActiveView(), null);
    assert.deepStrictEqual(runner.getLiveViewState(), {
      isRunning: false,
      hasView: false,
      isLiveViewActive: false,
      isWindowPopup: false,
      studioUrl: null,
      currentUrl: null,
      runId: null,
    });

    assert.strictEqual(runner.inspectLiveView(), false);

    runner.setLiveViewBounds({ x: 100, y: 100, width: 800, height: 600 });
    assert.strictEqual(runner.isLiveViewActive, true);
    assert.deepStrictEqual(runner.liveViewBounds, { x: 100, y: 100, width: 800, height: 600 });

    runner.hideLiveView();
    assert.strictEqual(runner.isLiveViewActive, false);
    assert.strictEqual(runner.liveViewBounds, null);
  });

  await t.test('ScenarioExecutor tích hợp thông suốt với WorkflowScenarioRunner', async () => {
    const executor = new ScenarioExecutor({
      scenarioRunner: runner,
    });
    assert.strictEqual(executor.taskType, TASK_TYPES.SCENARIO_EXECUTE);

    const execResult = await executor.execute({
      executionId: 'exec-test-001',
      projectContext,
      input: {
        scenario: {
          title: 'Tạo kịch bản nhanh',
          prompt: 'Tạo lời chào',
        },
      },
    });

    assert.strictEqual(execResult.output.status, 'completed');
    assert.ok(execResult.output.runId);
    assert.ok(execResult.output.outputReferences.length > 0);
  });

  await t.test('ScenarioExecutor bắt lỗi và hủy khi nhận AbortSignal', async () => {
    const abortController = new AbortController();
    abortController.abort();

    const executor = new ScenarioExecutor({
      scenarioRunner: runner,
    });

    await assert.rejects(
      () =>
        executor.execute({
          executionId: 'exec-cancel-001',
          projectContext,
          signal: abortController.signal,
          input: {
            scenario: {
              title: 'Cần hủy',
              prompt: 'Nội dung',
            },
          },
        }),
      (err) => {
        assert.strictEqual(err.category, TASK_ERROR_CATEGORIES.CANCELLATION);
        return true;
      },
    );
  });
});
