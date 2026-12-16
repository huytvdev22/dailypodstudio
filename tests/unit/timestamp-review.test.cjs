'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  parseTimeTokenToMs,
  parseTimeRangeString,
  parseTimestampReviewInput,
  buildTimestampReviewOutput,
  resolveAudioPathCandidate,
} = require('../../electron/workflow-graph/timestamp-review.cjs');
const {
  FLOW_NODE_TYPES,
  validateWorkflowGraph,
} = require('../../electron/workflow-graph/graph-schema.cjs');
const {
  GraphWorkflowEngine,
} = require('../../electron/workflow-graph/graph-workflow-engine.cjs');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const { DurableTaskRunner } = require('../../electron/durable-task-runner.cjs');
const { TaskExecutorRegistry } = require('../../electron/task-executors/index.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');

const USER_SAMPLE_ITEMS = [
  {
    Time: '00:00:08,167 --> 00:00:12,223',
    Text: '欢迎收听新一期的《每天中文》，我是李明。',
    'Correct Speaker': '李明',
  },
  {
    Time: '00:00:12,233 --> 00:00:13,690',
    Text: '大家好，我是王雨。',
    'Correct Speaker': '王雨',
  },
  {
    Time: '00:00:13,700 --> 00:00:15,023',
    Text: '王雨，你知道吗，',
    'Correct Speaker': '李明',
  },
  {
    Time: '00:02:55,233 --> 00:02:57,723',
    Text: '不过李明，很多人都会好奇，',
    'Correct Speaker': '王雨',
  },
  {
    Time: '00:11:48,267 --> 00:11:52,057',
    Text: '感谢大家的收听，我是王雨，我们下期再见！',
    'Correct Speaker': '王雨',
  },
  {
    Time: '00:11:52,067 --> 00:11:54,333',
    Text: '我是李明，下期节目再见！',
    'Correct Speaker': '李明',
  },
];

async function createMinimalEngineEnv(tempRoot) {
  const userDataPath = path.join(tempRoot, 'user-data');
  const projectDirectory = path.join(tempRoot, 'project');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectDirectory, { recursive: true });

  const database = new DurableExecutionDatabase({
    databasePath: path.join(userDataPath, 'durable.sqlite'),
  });
  await database.initialize();
  const store = new DurableExecutionStore({ database });
  const eventBus = new DomainEventBus();
  const executionGuard = new AutomationExecutionGuard();
  const projectManager = new ProjectManager(userDataPath);
  const project = projectManager.createProject({
    name: 'Test Timestamp Review',
    parentDirectory: projectDirectory,
  });
  const projectFileService = new ProjectFileService(projectManager);
  const projectContext = projectFileService.createProjectContext(project);

  const taskRunner = new DurableTaskRunner({
    store,
    eventBus,
    executionGuard,
    registry: new TaskExecutorRegistry(),
  });
  const engine = new GraphWorkflowEngine({
    store,
    taskRunner,
    executionGuard,
    eventBus,
    projectFileService,
  });

  return {
    database,
    store,
    engine,
    projectContext,
    projectFileService,
  };
}

test('parseTimeTokenToMs và parseTimeRangeString hỗ trợ định dạng SRT và biến thể phổ biến', () => {
  assert.equal(parseTimeTokenToMs('00:00:08,167'), 8167);
  assert.equal(parseTimeTokenToMs('00:11:54.333'), 714333);
  assert.equal(parseTimeTokenToMs('02:55,233'), 175233);
  assert.equal(parseTimeTokenToMs('02:55'), 175000);

  const range = parseTimeRangeString('00:00:08,167 --> 00:00:12,223');
  assert.deepEqual(range, {
    startMs: 8167,
    endMs: 12223,
    timeRaw: '00:00:08,167 --> 00:00:12,223',
  });

  const single = parseTimeRangeString('00:02:55,233');
  assert.equal(single.startMs, 175233);
  assert.equal(single.endMs, 177233);
});

test('parseTimestampReviewInput đọc chính xác mẫu JSON chuẩn và chuỗi bọc markdown fence', () => {
  const fromArray = parseTimestampReviewInput(USER_SAMPLE_ITEMS);
  assert.equal(fromArray.ok, true);
  assert.equal(fromArray.items.length, 6);
  assert.equal(fromArray.invalidItems.length, 0);
  assert.equal(fromArray.items[0].startMs, 8167);
  assert.equal(fromArray.items[0].endMs, 12223);
  assert.equal(fromArray.items[0].speaker, '李明');
  assert.equal(fromArray.items[5].startMs, 712067);
  assert.equal(fromArray.items[5].endMs, 714333);

  const fenced = `Đây là các đoạn cần kiểm tra:\n\`\`\`json\n${JSON.stringify(
    {
      issues: [
        {
          Time: '00:02:55,233 --> 00:02:57,723',
          Text: '不过李明，很多人都会好奇，',
          'Correct Speaker': '王雨',
          Reason: 'Đổi giọng đột ngột',
        },
      ],
    },
    null,
    2,
  )}\n\`\`\``;

  const fromFence = parseTimestampReviewInput(fenced);
  assert.equal(fromFence.ok, true);
  assert.equal(fromFence.items.length, 1);
  assert.equal(fromFence.items[0].speaker, '王雨');
  assert.equal(fromFence.items[0].extraFields.Reason, 'Đổi giọng đột ngột');
});

test('buildTimestampReviewOutput giữ nguyên format gốc và lọc đúng flagged/okItems/summary', () => {
  const parsed = parseTimestampReviewInput(USER_SAMPLE_ITEMS);
  const out = buildTimestampReviewOutput(
    {
      items: parsed.items,
      audioPath: 'audio/full.wav',
      preRollSec: 2,
      postRollSec: 3,
    },
    {
      items: [
        { id: 'tr-1', reviewStatus: 'ok', reviewNote: '' },
        { id: 'tr-3', reviewStatus: 'issue', reviewNote: 'Giọng thực tế là Vương Vũ' },
        { id: 'tr-4', reviewStatus: 'skip', reviewNote: 'Không cần sửa' },
      ],
      feedback: 'Cần đổi lại câu số 3',
    },
  );

  assert.equal(out.summary.total, 6);
  assert.equal(out.summary.okCount, 1);
  assert.equal(out.summary.issueCount, 1);
  assert.equal(out.summary.skipCount, 1);
  assert.equal(out.summary.pendingCount, 3);
  assert.equal(out.summary.reviewedCount, 3);

  assert.equal(out.flagged.length, 1);
  assert.equal(out.flagged[0].Time, '00:00:13,700 --> 00:00:15,023');
  assert.equal(out.flagged[0]['Correct Speaker'], '李明');
  assert.equal(out.flagged[0].reviewStatus, 'issue');
  assert.equal(out.flagged[0].reviewNote, 'Giọng thực tế là Vương Vũ');
  assert.equal(out.okItems.length, 1);
  assert.equal(out.result.feedback, 'Cần đổi lại câu số 3');
});

test('resolveAudioPathCandidate trích đường dẫn từ string, object asset và mảng', () => {
  assert.equal(resolveAudioPathCandidate('audio/ep1.wav'), 'audio/ep1.wav');
  assert.equal(
    resolveAudioPathCandidate({ relativePath: 'exports/final.mp4' }),
    'exports/final.mp4',
  );
  assert.equal(
    resolveAudioPathCandidate([{ audio: { relativePath: 'audio/chunk_1.wav' } }]),
    'audio/chunk_1.wav',
  );
});

test('GraphWorkflowEngine chạy podcast.timestamp-review ở cả 2 chế độ: tạm dừng review và không chặn', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-timestamp-review-'));
  const env = await createMinimalEngineEnv(tempRoot);
  t.after(() => {
    try {
      env.database.close();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  // Tạo tệp audio giả + tệp video giả để đảm bảo chỉ lọc tệp âm thanh
  const audioDir = path.join(env.projectContext.projectDirectory, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });
  fs.writeFileSync(path.join(audioDir, 'episode.wav'), Buffer.from('RIFF0000WAVE'));
  fs.writeFileSync(path.join(audioDir, 'background.mp4'), Buffer.from('ftypmp42'));

  const projectAudioList = env.projectFileService.listProjectAudioFiles(env.projectContext);
  assert.deepEqual(
    projectAudioList.map((f) => f.relativePath),
    ['audio/episode.wav'],
  );

  // 1. Chế độ mặc định (pauseForReview = true): tạm dừng -> completeUserTask -> nối tiếp Display
  const pauseGraph = {
    schemaVersion: 2,
    variables: {},
    nodes: [
      { id: 'start-1', type: FLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: { label: 'Start' } },
      {
        id: 'tr-1',
        type: FLOW_NODE_TYPES.TIMESTAMP_REVIEW,
        position: { x: 240, y: 0 },
        data: {
          label: 'Check Speaker Timestamps',
          preRollSec: 2,
          postRollSec: 2.5,
          pauseForReview: true,
          audioPath: 'audio/episode.wav',
          itemsJson: JSON.stringify(USER_SAMPLE_ITEMS),
        },
      },
      {
        id: 'disp-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 520, y: 0 },
        data: {
          label: 'Flagged Output',
          inputBindings: {
            data: { mode: 'ref', nodeId: 'tr-1', path: 'flagged' },
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'tr-1', targetHandle: 'in' },
      { id: 'e2', source: 'tr-1', sourceHandle: 'out', target: 'disp-1', targetHandle: 'in' },
    ],
  };

  const validation = validateWorkflowGraph(pauseGraph);
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));

  const waitingState = await env.engine.start({
    projectContext: env.projectContext,
    graph: pauseGraph,
    awaitCompletion: true,
  });

  assert.equal(waitingState.instance.status, 'waiting');
  assert.equal(waitingState.waitingTasks.length, 1);
  assert.equal(waitingState.waitingTasks[0].type, FLOW_NODE_TYPES.TIMESTAMP_REVIEW);
  assert.equal(waitingState.waitingTasks[0].metadata.timestampReview.items.length, 6);
  assert.equal(waitingState.waitingTasks[0].metadata.timestampReview.audioPath, 'audio/episode.wav');
  assert.equal(waitingState.waitingTasks[0].metadata.timestampReview.audioMissing, false);

  const completedState = await env.engine.completeUserTask({
    instanceId: waitingState.instance.instanceId,
    nodeId: 'tr-1',
    decision: 'approve',
    feedback: 'Xong lượt 1',
    editedData: {
      items: [
        { id: 'tr-1', reviewStatus: 'ok', reviewNote: '' },
        { id: 'tr-2', reviewStatus: 'issue', reviewNote: 'Sai giọng nam/nữ' },
      ],
      preRollSec: 3,
      postRollSec: 3,
    },
    awaitCompletion: true,
  });

  assert.equal(completedState.instance.status, 'completed');
  const flaggedDisplay = completedState.displayOutputs['disp-1']?.data;
  assert.equal(Array.isArray(flaggedDisplay), true);
  assert.equal(flaggedDisplay.length, 1);
  assert.equal(flaggedDisplay[0].Time, '00:00:12,233 --> 00:00:13,690');
  assert.equal(flaggedDisplay[0].reviewNote, 'Sai giọng nam/nữ');

  // 2. Chế độ không chặn (pauseForReview = false): chạy thẳng qua đến Display
  const nonBlockingGraph = {
    ...pauseGraph,
    nodes: pauseGraph.nodes.map((node) =>
      node.id === 'tr-1'
        ? { ...node, data: { ...node.data, pauseForReview: false } }
        : node.id === 'disp-1'
          ? {
              ...node,
              data: {
                ...node.data,
                inputBindings: {
                  data: { mode: 'ref', nodeId: 'tr-1', path: 'summary' },
                },
              },
            }
          : node,
    ),
  };

  const fastState = await env.engine.start({
    projectContext: env.projectContext,
    graph: nonBlockingGraph,
    awaitCompletion: true,
  });

  assert.equal(fastState.instance.status, 'completed');
  assert.equal(fastState.displayOutputs['disp-1']?.data?.total, 6);
  assert.equal(fastState.displayOutputs['disp-1']?.data?.pendingCount, 6);
});
