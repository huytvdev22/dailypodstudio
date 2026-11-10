'use strict';

const assert = require('node:assert');
const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  TaskExecutor,
  classifyTaskExecutionError,
} = require('../../electron/task-executor.cjs');
const {
  TaskExecutorRegistry,
} = require('../../electron/task-executor-registry.cjs');
const {
  TASK_TYPES,
  ScriptSplitExecutor,
  CapCutParserExecutor,
  ScenarioExecutor,
  GenerateAudioChunkExecutor,
} = require('../../electron/task-executors.cjs');

const projectContext = Object.freeze({
  projectId: 'project-phase-2',
  projectDirectory: '/projects/project-phase-2',
});

function createRequest({
  executionId = 'execution-001',
  input = {},
  signal,
  reportProgress,
} = {}) {
  return {
    executionId,
    projectContext,
    input,
    signal,
    reportProgress,
  };
}

async function assertTaskError(
  action,
  { code, category },
) {
  try {
    await action();
    assert.fail(`Phải phát sinh lỗi ${code}.`);
  } catch (error) {
    assert.ok(error instanceof TaskExecutionError);
    assert.strictEqual(error.code, code);
    assert.strictEqual(error.category, category);
  }
}

async function main() {
console.log('🧪 Bắt đầu Unit Test cho Task Executor Foundation...');

console.log('--- 1. Đăng ký và truy vấn executor ---');
{
  const registry = new TaskExecutorRegistry();
  const executor = new ScriptSplitExecutor({
    splitScript: () => [],
  });

  registry.register(executor);

  assert.strictEqual(
    registry.get(TASK_TYPES.SCRIPT_SPLIT),
    executor,
  );
  assert.deepStrictEqual(
    registry.listTaskTypes(),
    [TASK_TYPES.SCRIPT_SPLIT],
  );
}
console.log('✅ Registry đăng ký và truy vấn đúng task type.');

console.log('--- 2. Từ chối task type trùng ---');
{
  const registry = new TaskExecutorRegistry();
  registry.register(
    new ScriptSplitExecutor({
      splitScript: () => [],
    }),
  );

  await assertTaskError(
    async () =>
      registry.register(
        new ScriptSplitExecutor({
          splitScript: () => [],
        }),
      ),
    {
      code: 'DUPLICATE_TASK_TYPE',
      category: TASK_ERROR_CATEGORIES.VALIDATION,
    },
  );
}
console.log('✅ Registry phát hiện task type trùng.');

console.log('--- 3. Báo lỗi task type chưa hỗ trợ ---');
{
  const registry = new TaskExecutorRegistry();

  await assertTaskError(
    async () =>
      registry.execute(
        'video.render',
        createRequest(),
      ),
    {
      code: 'UNKNOWN_TASK_TYPE',
      category: TASK_ERROR_CATEGORIES.VALIDATION,
    },
  );
}
console.log('✅ Registry báo lỗi rõ ràng cho task type chưa hỗ trợ.');

console.log('--- 4. Script Split Executor giữ input/output contract ---');
{
  let receivedScript;
  let receivedOptions;
  const progressEvents = [];
  const executor = new ScriptSplitExecutor({
    splitScript: (scriptText, options) => {
      receivedScript = scriptText;
      receivedOptions = options;
      return [
        {
          sequence: 1,
          speaker: 'Host',
          text: scriptText,
        },
      ];
    },
  });

  const result = await executor.execute(
    createRequest({
      executionId: 'split-001',
      input: {
        scriptText: 'Host: Xin chào.',
        options: {
          charLimit: 450,
        },
      },
      reportProgress: (event) => {
        progressEvents.push(event);
      },
    }),
  );

  assert.strictEqual(receivedScript, 'Host: Xin chào.');
  assert.deepStrictEqual(receivedOptions, {
    charLimit: 450,
  });
  assert.strictEqual(result.executionId, 'split-001');
  assert.strictEqual(result.taskType, TASK_TYPES.SCRIPT_SPLIT);
  assert.deepStrictEqual(
    result.projectContext,
    projectContext,
  );
  assert.strictEqual(result.output.totalChunks, 1);
  assert.strictEqual(result.output.chunks[0].sequence, 1);
  assert.deepStrictEqual(
    progressEvents.map((event) => event.status),
    ['running', 'completed'],
  );
}
console.log('✅ Script Split Executor trả envelope và chunks đúng contract.');

console.log('--- 5. CapCut Parser Executor trả SRT assets ---');
{
  const executor = new CapCutParserExecutor({
    parseDraft: (draftJson) => ({
      phrases: draftJson.phrases,
      words: [],
      summary: {
        totalPhrases: 1,
        totalWords: 0,
        totalDurationSec: 2,
        hasWordTiming: false,
      },
      phraseSrt: '1\n00:00:00,000 --> 00:00:02,000\nXin chào\n',
      wordSrt: '',
    }),
  });

  const result = await executor.execute(
    createRequest({
      executionId: 'capcut-001',
      input: {
        draftJson: {
          phrases: [{ text: 'Xin chào' }],
        },
      },
    }),
  );

  assert.strictEqual(
    result.output.assets.phraseSrt.mediaType,
    'application/x-subrip',
  );
  assert.strictEqual(
    result.output.assets.wordSrt.available,
    false,
  );
  assert.strictEqual(
    result.output.summary.totalPhrases,
    1,
  );
}
console.log('✅ CapCut Parser Executor trả kết quả và SRT asset rõ ràng.');

console.log('--- 6. Scenario Executor truyền Project Context ---');
{
  let receivedOptions;
  const scenarioStudioHost = {
    startRun: async (options) => {
      receivedOptions = options;
      return {
        runId: 'scenario-run-001',
        status: 'completed',
        outputs: [
          {
            sequence: 1,
            outputFile: '/projects/project-phase-2/output.md',
          },
        ],
        projectOutputs: [],
      };
    },
    stopRun: async () => true,
    waitForIdle: async () => true,
  };
  const executor = new ScenarioExecutor({
    scenarioStudioHost,
  });

  const result = await executor.execute(
    createRequest({
      executionId: 'scenario-001',
      input: {
        scenario: {
          title: 'Tạo kịch bản',
          prompt: 'Viết nội dung',
        },
        values: {
          topic: 'Công nghệ',
        },
      },
    }),
  );

  assert.deepStrictEqual(
    receivedOptions.projectContext,
    projectContext,
  );
  assert.strictEqual(
    result.output.runId,
    'scenario-run-001',
  );
  assert.strictEqual(
    result.output.outputReferences[0].kind,
    'scenario-output',
  );
}
console.log('✅ Scenario Executor truyền đúng immutable Project Context.');

console.log('--- 7. Cancellation được truyền tới Scenario Host ---');
{
  let stopCount = 0;
  let releaseRun;
  const scenarioStudioHost = {
    startRun: () =>
      new Promise((resolve) => {
        releaseRun = resolve;
      }),
    stopRun: async () => {
      stopCount += 1;
      releaseRun({
        runId: 'scenario-cancelled',
        status: 'cancelled',
        outputs: [],
        projectOutputs: [],
      });
      return true;
    },
    waitForIdle: async () => true,
  };
  const executor = new ScenarioExecutor({
    scenarioStudioHost,
  });
  const abortController = new AbortController();
  const executionPromise = executor.execute(
    createRequest({
      executionId: 'scenario-cancel-001',
      signal: abortController.signal,
      input: {
        scenario: {
          title: 'Scenario cần hủy',
          prompt: 'Prompt',
        },
      },
    }),
  );

  await Promise.resolve();
  abortController.abort();

  await assertTaskError(
    () => executionPromise,
    {
      code: 'TASK_CANCELLED',
      category: TASK_ERROR_CATEGORIES.CANCELLATION,
    },
  );
  assert.strictEqual(stopCount, 1);
}
console.log('✅ AbortSignal được truyền thành stop và lỗi cancellation chuẩn hóa.');

console.log('--- 8. Audio Chunk Executor gọi đúng một chunk ---');
{
  let receivedOptions;
  const aiStudioHost = {
    generateSingleChunk: async (options) => {
      receivedOptions = options;
      return {
        sequence: options.chunk.sequence,
        chunkFileName: 'audio3.wav',
        chunkFilePath:
          '/projects/project-phase-2/audio/chunks/chunk_001/audio3.wav',
        chunkRelativePath:
          'audio/chunks/chunk_001/audio3.wav',
        version: 0,
        sizeBytes: 1024,
        duration: 2.5,
      };
    },
    stopBatchAutomation: async () => true,
    waitForIdle: async () => true,
  };
  const executor = new GenerateAudioChunkExecutor({
    aiStudioHost,
  });

  const result = await executor.execute(
    createRequest({
      executionId: 'audio-003',
      input: {
        segmentId: 3,
        chunk: {
          text: 'Host: Xin chào.',
          speaker: 'Host',
        },
        profile: {
          InputValue1: 'Host',
          Voice1: 'Puck',
        },
      },
    }),
  );

  assert.deepStrictEqual(
    receivedOptions.projectContext,
    projectContext,
  );
  assert.strictEqual(receivedOptions.chunk.sequence, 3);
  assert.strictEqual(result.output.segmentId, 3);
  assert.strictEqual(
    result.output.asset.relativePath,
    'audio/chunks/chunk_001/audio3.wav',
  );
}
console.log('✅ Audio Executor chỉ gọi một chunk và trả WAV asset reference.');

console.log('--- 9. Error classification bảo toàn details ---');
{
  const browserError = Object.assign(
    new Error('Playwright target page has been closed'),
    {
      code: 'PLAYWRIGHT_TARGET_CLOSED',
      details: {
        workerId: 2,
      },
    },
  );
  const classifiedBrowserError =
    classifyTaskExecutionError(browserError, {
      taskType: TASK_TYPES.SCENARIO_EXECUTE,
      executionId: 'error-001',
    });

  assert.strictEqual(
    classifiedBrowserError.category,
    TASK_ERROR_CATEGORIES.BROWSER,
  );
  assert.deepStrictEqual(
    classifiedBrowserError.details,
    { workerId: 2 },
  );

  const timeoutError = classifyTaskExecutionError(
    Object.assign(new Error('Timeout khi chờ response'), {
      code: 'RESPONSE_TIMEOUT',
    }),
  );
  assert.strictEqual(
    timeoutError.category,
    TASK_ERROR_CATEGORIES.TIMEOUT,
  );

  const filesystemError = classifyTaskExecutionError(
    Object.assign(new Error('No space left'), {
      code: 'ENOSPC',
    }),
  );
  assert.strictEqual(
    filesystemError.category,
    TASK_ERROR_CATEGORIES.FILESYSTEM,
  );
}
console.log('✅ Browser, timeout và filesystem errors được phân loại đúng.');

console.log('--- 10. Executor không quyết định workflow tiếp theo ---');
{
  class AtomicExecutor extends TaskExecutor {
    constructor() {
      super('test.atomic');
      this.runCount = 0;
    }

    async run(context) {
      this.runCount += 1;
      return {
        value: context.input.value,
      };
    }
  }

  const executor = new AtomicExecutor();
  const result = await executor.execute(
    createRequest({
      input: {
        value: 42,
        nextTask: 'video.render',
      },
    }),
  );

  assert.strictEqual(executor.runCount, 1);
  assert.deepStrictEqual(result.output, {
    value: 42,
  });
  assert.strictEqual(
    Object.hasOwn(result, 'nextTask'),
    false,
  );
}
console.log('✅ Executor chỉ thực thi một đơn vị công việc, không tạo sequence flow.');

console.log('🎉 TOÀN BỘ TEST TASK EXECUTOR FOUNDATION ĐÃ VƯỢT QUA!');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
