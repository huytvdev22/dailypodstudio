'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const {
  WorkflowScenarioRunner,
  normalizeScenarioSteps,
  replaceVariables,
} = require('../../electron/task-executors/scenario-runner/index.cjs');

const {
  ScenarioExecutor,
  TASK_TYPES,
  TASK_ERROR_CATEGORIES,
} = require('../../electron/task-executors/index.cjs');

async function startMockResponsesServer() {
  const requests = [];
  let seqCounter = 0;

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const body = chunks.length
      ? JSON.parse(Buffer.concat(chunks).toString('utf8'))
      : {};
    requests.push(body);

    if (req.method === 'POST' && req.url === '/v2/responses') {
      seqCounter += 1;
      const conversationKey = body.conversation_key || `conv-key-${seqCounter}`;
      const conversationId = body.conversation_id || `conv-id-${seqCounter}`;

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `resp_v2_${seqCounter}`,
          object: 'v2.response',
          model: body.model,
          provider: 'ai-studio',
          conversation_key: conversationKey,
          conversation_id: conversationId,
          output_text: `[Gateway #${seqCounter}]: ${body.prompt}`,
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: { message: 'Not found' } }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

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

  await t.test('replaceVariables thay thế chính xác biến (${...} & {{...}}) và output các bước trước', () => {
    const text = 'Chủ đề: ${topic} / {{topic}} / {{vars.tone}}. Dịch từ ${from_language|german,english} sang {{to_language|vietnamese,japanese}}. Bước 1: ${step_1_output}. Cuối: {{previous_output}}.';
    const values = { topic: 'Podcast AI', tone: 'Thân thiện', from_language: 'english' };
    const outputs = [
      { sequence: 1, content: 'Nội dung bước 1' },
      { sequence: 2, content: 'Nội dung bước 2' },
    ];

    const result = replaceVariables(text, values, outputs);
    assert.strictEqual(
      result,
      'Chủ đề: Podcast AI / Podcast AI / Thân thiện. Dịch từ english sang vietnamese. Bước 1: Nội dung bước 1. Cuối: Nội dung bước 2.',
    );
  });
});

test('WorkflowScenarioRunner - Execution via Gateway /v2/responses & Durable 3-Tier Outputs', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-scenario-runner-'));
  const projectDirectory = path.join(tempDir, 'project-1');
  fs.mkdirSync(projectDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(projectDirectory, 'project.json'),
    JSON.stringify({ id: 'test-project-001', settings: {} }),
    'utf8',
  );

  const projectContext = {
    projectId: 'test-project-001',
    projectDirectory,
  };

  const mockGateway = await startMockResponsesServer();
  const gatewayService = new WebGatewayService(tempDir);
  gatewayService.saveSettings({ baseUrl: mockGateway.baseUrl });

  const runner = new WorkflowScenarioRunner({
    webGatewayService: gatewayService,
  });

  try {
    await t.test('runScenario gọi /v2/responses, kế thừa conversation_key giữa các bước và tạo 3-tier outputs', async () => {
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
      assert.ok(result.conversationKey);
      assert.ok(result.conversationId);

      // Bước 2 phải nhận lại conversation_key từ Bước 1
      assert.strictEqual(mockGateway.requests.length, 2);
      assert.strictEqual(mockGateway.requests[0].model, 'ai-studio/gemini-4-hydrogen');
      assert.strictEqual(mockGateway.requests[0].conversation_key, undefined);
      assert.strictEqual(
        mockGateway.requests[1].conversation_key,
        result.conversationKey,
      );

      // Kiểm tra Tầng 1: Tệp tin trên đĩa
      const runDir = path.join(projectDirectory, '.podcast-studio', 'scenario-runs', result.runId);
      assert.ok(fs.existsSync(path.join(runDir, 'manifest.json')));
      assert.ok(fs.existsSync(path.join(runDir, 'outputs', 'step_001.md')));
      assert.ok(fs.existsSync(path.join(runDir, 'outputs', 'step_002.md')));

      const projectGeneratedScript = path.join(projectDirectory, 'script', 'generated.md');
      assert.ok(fs.existsSync(projectGeneratedScript));
      assert.strictEqual(fs.readFileSync(projectGeneratedScript, 'utf8'), result.scriptContent);

      assert.strictEqual(result.outputReferences.length, 1);
      assert.strictEqual(result.outputReferences[0].outputKey, 'generated-script');
      assert.ok(progressLog.length > 0);
      assert.ok(result.manifest.outputs[0].content);
      assert.strictEqual(result.manifest.tasks['1'].status, 'completed');
      assert.strictEqual(result.manifest.tasks['2'].status, 'completed');
      assert.ok(progressLog.some((p) => p.status === 'started' && p.total === 2));
      assert.ok(progressLog.some((p) => p.status === 'task-completed' && p.completed === 2 && Boolean(p.result)));
      assert.ok(progressLog.some((p) => p.status === 'completed' && p.completed === 2 && p.total === 2));

      // Kiểm tra khôi phục manifest qua latest.json khi restart / chuyển project
      const latestJson = path.join(projectDirectory, '.podcast-studio', 'scenario-runs', 'latest.json');
      assert.ok(fs.existsSync(latestJson));
      const freshRunner = new WorkflowScenarioRunner({
        webGatewayService: gatewayService,
        projectManager: {
          getActiveProject: () => ({ id: projectContext.projectId, projectDirectory }),
        },
      });
      const restored = freshRunner.getLastRun();
      assert.strictEqual(restored.runId, result.runId);
      assert.ok(restored.outputs[0].content);
    });

    await t.test('Mặc định trong 1 project các kịch bản tự động kế thừa conversationKey đã lưu', async () => {
      const prevKey = runner.projectConversations.get(projectContext.projectId)?.conversationKey;
      assert.ok(prevKey);

      const res2 = await runner.runScenario({
        scenario: {
          title: 'Kịch bản 2 tiếp nối hội thoại',
          prompt: 'Dịch sang tiếng Anh',
        },
        values: {},
        projectContext,
      });

      assert.strictEqual(res2.status, 'completed');
      assert.strictEqual(res2.conversationKey, prevKey);
      const lastReq = mockGateway.requests[mockGateway.requests.length - 1];
      assert.strictEqual(lastReq.conversation_key, prevKey);
    });

    await t.test('Hai kịch bản chạy tuần tự với AutomationExecutionGuard giải phóng và chuyển giao quyền thành công', async () => {
      const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');
      const guard = new AutomationExecutionGuard();
      const runnerWithGuard = new WorkflowScenarioRunner({
        webGatewayService: gatewayService,
        executionGuard: guard,
      });

      const run1 = await runnerWithGuard.runScenario({
        scenario: { title: 'Task 1', prompt: 'Nội dung Task 1' },
        projectContext,
      });
      assert.strictEqual(run1.status, 'completed');
      assert.strictEqual(guard.isBusy(), false);

      const run2 = await runnerWithGuard.runScenario({
        scenario: { title: 'Task 2', prompt: 'Nội dung Task 2' },
        projectContext,
      });
      assert.strictEqual(run2.status, 'completed');
      assert.strictEqual(guard.isBusy(), false);
    });

    await t.test('Option continueChatSession = false không truyền conversation_key cũ và tạo phiên mới', async () => {
      const prevKey = runner.projectConversations.get(projectContext.projectId)?.conversationKey;
      const runDisabled = await runner.runScenario({
        scenario: {
          title: 'Task Độc Lập Mới',
          prompt: 'Chủ đề hoàn toàn mới',
        },
        projectContext,
        continueChatSession: false,
      });
      assert.strictEqual(runDisabled.status, 'completed');
      const lastReq = mockGateway.requests[mockGateway.requests.length - 1];
      assert.strictEqual(lastReq.conversation_key, undefined);
      assert.notStrictEqual(runDisabled.conversationKey, prevKey);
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
      assert.ok(execResult.output.conversationKey);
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

    await t.test('WorkflowScenarioRunner tự mở phiên mới khi conversationKey lưu của project bị 502 ở bước đầu', async () => {
      const staleDir = path.join(tempDir, 'project-stale');
      fs.mkdirSync(staleDir, { recursive: true });
      fs.writeFileSync(
        path.join(staleDir, 'project.json'),
        JSON.stringify({
          id: 'test-project-stale',
          settings: {
            scenarioRunner: {
              conversationKey: 'stale-conv-key',
              conversationId: 'stale-conv-id',
            },
          },
        }),
        'utf8',
      );

      let staleCalls = 0;
      const staleServer = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.conversation_key === 'stale-conv-key') {
          staleCalls += 1;
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: { message: '[AI Studio Web Error] permission denied' },
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'resp_fresh',
            object: 'v2.response',
            model: body.model,
            provider: 'ai-studio',
            conversation_key: 'fresh-conv-key',
            conversation_id: 'fresh-conv-id',
            output_text: 'Kết quả phiên mới',
          }),
        );
      });
      await new Promise((resolve) => staleServer.listen(0, '127.0.0.1', resolve));
      const { port } = staleServer.address();

      try {
        const staleGateway = new WebGatewayService(tempDir);
        staleGateway.saveSettings({ baseUrl: `http://127.0.0.1:${port}` });
        // Ghi đè retryDelayMs bằng wrapper nhanh để test chạy tức thì
        const origRun = staleGateway.runV2Response.bind(staleGateway);
        staleGateway.runV2Response = (opts) => origRun({ ...opts, retryDelayMs: 5 });

        const staleRunner = new WorkflowScenarioRunner({
          webGatewayService: staleGateway,
        });
        const out = await staleRunner.runScenario({
          scenario: { title: 'Fallback Test', prompt: 'Hello' },
          projectContext: {
            projectId: 'test-project-stale',
            projectDirectory: staleDir,
          },
        });
        assert.strictEqual(out.status, 'completed');
        assert.strictEqual(out.conversationKey, 'fresh-conv-key');
        assert.strictEqual(out.scriptContent, 'Kết quả phiên mới');
        assert.strictEqual(staleCalls, 3);
      } finally {
        await new Promise((resolve) => staleServer.close(resolve));
      }
    });
    await t.test('WorkflowScenarioRunner cho phép chạy song song khi manageGuard = false và hủy riêng từng executionKey', async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const releases = [];
      const concurrentServer = http.createServer(async (req, res) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        let body = '';
        for await (const chunk of req) body += chunk;
        const parsed = JSON.parse(body || '{}');
        await new Promise((resolve) => {
          releases.push({ resolve, prompt: parsed.prompt, res });
        });
        inFlight -= 1;
      });
      await new Promise((resolve) => concurrentServer.listen(0, '127.0.0.1', resolve));
      const { port } = concurrentServer.address();

      try {
        const gw = new WebGatewayService(tempDir);
        gw.saveSettings({ baseUrl: `http://127.0.0.1:${port}` });
        const concurrentRunner = new WorkflowScenarioRunner({
          webGatewayService: gw,
        });

        const p1 = concurrentRunner.runScenario({
          scenario: { title: 'Run 1', prompt: 'Lang A' },
          projectContext,
          manageGuard: false,
          continueChatSession: false,
          executionKey: 'exec-1',
        });
        const p2 = concurrentRunner.runScenario({
          scenario: { title: 'Run 2', prompt: 'Lang B' },
          projectContext,
          manageGuard: false,
          continueChatSession: false,
          executionKey: 'exec-2',
        });

        while (releases.length < 2) {
          await new Promise((r) => setTimeout(r, 10));
        }
        assert.strictEqual(maxInFlight, 2);

        // Hủy riêng exec-1, không ảnh hưởng exec-2
        await concurrentRunner.stopRun('exec-1');
        const item2 = releases.find((r) => r.prompt === 'Lang B');
        const item1 = releases.find((r) => r.prompt === 'Lang A');
        item2.res.writeHead(200, { 'Content-Type': 'application/json' });
        item2.res.end(
          JSON.stringify({
            id: 'resp-b',
            conversation_key: 'ck-b',
            conversation_id: 'cid-b',
            output_text: 'OK B',
          }),
        );
        item2.resolve();
        item1.resolve();

        const [res1, res2] = await Promise.allSettled([p1, p2]);
        assert.strictEqual(res1.status, 'rejected');
        assert.strictEqual(res2.status, 'fulfilled');
        assert.strictEqual(res2.value.scriptContent, 'OK B');
        assert.strictEqual(concurrentRunner.activeRuns.size, 0);
      } finally {
        await new Promise((resolve) => concurrentServer.close(resolve));
      }
    });
  } finally {
    await mockGateway.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
