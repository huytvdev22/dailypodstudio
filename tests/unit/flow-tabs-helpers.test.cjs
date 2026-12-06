// tests/unit/flow-tabs-helpers.test.cjs
// Kiểm chứng chuẩn hoá tên inline rename, điều hướng bàn phím tablist và nhãn trạng thái runtime
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/flowTabHelpers.ts'),
  ).href;
  const {
    MAX_FLOW_TAB_NAME_LENGTH,
    normalizeFlowTabName,
    resolveNextTabFocusIndex,
    getRuntimeStatusMeta,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho Flow Tab Helpers...');

  // 1. normalizeFlowTabName
  assert.strictEqual(normalizeFlowTabName('   ', 'Flow 1'), null);
  assert.strictEqual(normalizeFlowTabName('  Flow 1  ', 'Flow 1'), null);
  assert.strictEqual(
    normalizeFlowTabName('  Dịch   SRT  (VN)  ', 'Flow 1'),
    'Dịch SRT (VN)',
  );
  const longName = 'A'.repeat(MAX_FLOW_TAB_NAME_LENGTH + 25);
  assert.strictEqual(
    normalizeFlowTabName(longName, 'Flow 1').length,
    MAX_FLOW_TAB_NAME_LENGTH,
  );

  // 2. resolveNextTabFocusIndex
  assert.strictEqual(resolveNextTabFocusIndex(0, 1, 'ArrowRight'), null);
  assert.strictEqual(resolveNextTabFocusIndex(0, 4, 'ArrowRight'), 1);
  assert.strictEqual(resolveNextTabFocusIndex(3, 4, 'ArrowRight'), 0);
  assert.strictEqual(resolveNextTabFocusIndex(0, 4, 'ArrowLeft'), 3);
  assert.strictEqual(resolveNextTabFocusIndex(2, 4, 'Home'), 0);
  assert.strictEqual(resolveNextTabFocusIndex(1, 4, 'End'), 3);
  assert.strictEqual(resolveNextTabFocusIndex(1, 4, 'Tab'), null);

  // 3. getRuntimeStatusMeta
  assert.deepStrictEqual(getRuntimeStatusMeta('running'), {
    label: 'Đang chạy',
    tone: 'accent',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('completed'), {
    label: 'Hoàn tất',
    tone: 'success',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('failed'), {
    label: 'Lỗi',
    tone: 'danger',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('waiting_user'), {
    label: 'Chờ duyệt',
    tone: 'warning',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('waiting'), {
    label: 'Chờ duyệt',
    tone: 'warning',
  });
  assert.deepStrictEqual(getRuntimeStatusMeta('cancelled'), {
    label: 'Đã huỷ',
    tone: 'neutral',
  });

  // 4. Workflow Run Timeline & Smart Message Collapse Helpers
  const timelineModUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/workflowRunTimeline.ts'),
  ).href;
  const {
    computeMessageCollapseMetrics,
    sliceMessagePreview,
    collapseForEachRetryActivities,
    sortActivitiesChronologically,
    resolveMessagesForActivity,
    buildActivitySummary,
    parseForEachItemIndex,
    resolveParentForEachNodeId,
    extractTtsChunkViewModel,
  } = await import(timelineModUrl);

  const shortPrompt = computeMessageCollapseMetrics('Viết mở bài', 'user', false);
  assert.strictEqual(shortPrompt.isCollapsible, false);
  assert.strictEqual(shortPrompt.defaultExpanded, true);

  const longPrompt = computeMessageCollapseMetrics(
    'Dòng 1\nDòng 2\nDòng 3\nDòng 4\nDòng 5',
    'user',
    false,
  );
  assert.strictEqual(longPrompt.isCollapsible, true);
  assert.strictEqual(longPrompt.defaultExpanded, false);

  const longReplyText = Array.from({ length: 12 }, (_, i) => `Câu ${i + 1}`).join('\n');
  const oldReply = computeMessageCollapseMetrics(longReplyText, 'assistant', false);
  assert.strictEqual(oldReply.isCollapsible, true);
  assert.strictEqual(oldReply.defaultExpanded, false);

  const latestReply = computeMessageCollapseMetrics(longReplyText, 'assistant', true);
  assert.strictEqual(latestReply.isCollapsible, true);
  assert.strictEqual(latestReply.defaultExpanded, true);

  // sliceMessagePreview cắt đúng giới hạn dòng/ký tự khi thu gọn
  const hugeSrt = Array.from(
    { length: 1000 },
    (_, i) => `${i + 1}\n00:00:01,000 --> 00:00:02,000\nDòng phụ đề ${i + 1}`,
  ).join('\n\n');
  const userPreview = sliceMessagePreview(hugeSrt, 'user');
  assert.ok(userPreview.split('\n').length <= 8);
  assert.ok(userPreview.length <= 600);
  const assistantPreview = sliceMessagePreview(hugeSrt, 'assistant');
  assert.ok(assistantPreview.split('\n').length <= 18);
  assert.ok(assistantPreview.length <= 1400);
  const shortContent = 'Dòng 1\nDòng 2';
  assert.strictEqual(sliceMessagePreview(shortContent, 'user'), shortContent);

  const sortedActs = sortActivitiesChronologically([
    { executionId: 'e2', activityId: 'n2', startedAt: '2026-11-25T10:00:05.000Z' },
    { executionId: 'e1', activityId: 'n1', startedAt: '2026-11-25T10:00:01.000Z' },
  ]);
  assert.deepStrictEqual(
    sortedActs.map((a) => a.executionId),
    ['e1', 'e2'],
  );

  const matchedForSc1 = resolveMessagesForActivity(
    {
      executionId: 'e-sc-1',
      activityId: 'sc-1',
      type: 'podcast.scenario',
      metadata: { runId: 'run-1' },
    },
    [
      {
        messageId: 'm1',
        sourceType: 'scenario-step',
        metadata: { nodeId: 'sc-1', runId: 'run-1' },
      },
      {
        messageId: 'm2',
        sourceType: 'scenario-step',
        metadata: { nodeId: 'sc-2', runId: 'run-2' },
      },
      {
        messageId: 'm3',
        sourceType: 'human-review-chat',
        metadata: { nodeId: 'hr-1' },
      },
    ],
    false,
  );
  assert.deepStrictEqual(
    matchedForSc1.map((m) => m.messageId),
    ['m1'],
  );

  // Activity failed chưa kịp ghi runId không được ghép nhầm message có runId của bước khác
  const matchedForFailedWithoutRunId = resolveMessagesForActivity(
    {
      executionId: 'inst:sc-1:item-4',
      activityId: 'sc-1',
      type: 'podcast.scenario',
      status: 'failed',
      metadata: {},
    },
    [
      {
        messageId: 'm-ok-0',
        sourceType: 'scenario-step',
        metadata: { nodeId: 'sc-1', runId: 'run-item-0' },
      },
      {
        messageId: 'm-ok-1',
        sourceType: 'scenario-step',
        metadata: { nodeId: 'sc-1', runId: 'run-item-1' },
      },
    ],
    true,
  );
  assert.deepStrictEqual(matchedForFailedWithoutRunId, []);

  // collapseForEachRetryActivities chỉ giữ bản chạy mới nhất cho từng phần tử ForEach
  const collapsed = collapseForEachRetryActivities([
    { executionId: 'inst:start:v1', activityId: 'start', status: 'completed' },
    { executionId: 'inst:sc-1:item-4', activityId: 'sc-1', status: 'failed' },
    { executionId: 'inst:sc-1:item-4:r1', activityId: 'sc-1', status: 'failed' },
    { executionId: 'inst:sc-1:item-4:r2', activityId: 'sc-1', status: 'completed' },
    { executionId: 'inst:sc-1:item-5', activityId: 'sc-1', status: 'completed' },
  ]);
  assert.deepStrictEqual(
    collapsed.map((a) => a.executionId),
    ['inst:start:v1', 'inst:sc-1:item-4:r2', 'inst:sc-1:item-5'],
  );

  const varSummary = buildActivitySummary(
    {
      executionId: 'e-var',
      activityId: 'v1',
      type: 'flow.variable',
      status: 'completed',
      output: { value: 'hello' },
      metadata: {},
    },
    { variableName: 'topic', mode: 'set' },
  );
  assert.strictEqual(varSummary, 'Set vars.topic = "hello"');

  // 4. TTS Chunk & ForEach view model extraction
  assert.strictEqual(parseForEachItemIndex('inst-1:tts-1:item-0'), 0);
  assert.strictEqual(parseForEachItemIndex('inst-1:tts-1:item-3:r2'), 3);
  assert.strictEqual(parseForEachItemIndex('inst-1:tts-1:v1'), null);

  const sampleActivities = [
    {
      executionId: 'inst-1:foreach-1:v1',
      activityId: 'foreach-1',
      type: 'flow.for-each',
      status: 'completed',
      metadata: {
        iterations: [
          {
            index: 1,
            status: 'completed',
            textPreview: 'Fallback preview text',
            asset: { relativePath: 'audio/chunks/chunk_002/audio2.wav' },
            duration: 9.1,
          },
        ],
      },
    },
    {
      executionId: 'inst-1:tts-1:item-0',
      activityId: 'tts-1',
      type: 'podcast.tts-chunk',
      status: 'completed',
      output: {
        audio: {
          relativePath: 'audio/chunks/chunk_001/audio1.wav',
          fileName: 'audio1.wav',
          duration: 7.63,
        },
      },
      metadata: {
        inputPreview: {
          chunk: {
            sequence: 1,
            speaker: '王雨, 李明',
            text: '王雨: 你好！\n李明: 早上好！',
          },
        },
      },
    },
    {
      executionId: 'inst-1:tts-1:item-1',
      activityId: 'tts-1',
      type: 'podcast.tts-chunk',
      status: 'completed',
      output: null,
      metadata: {},
    },
  ];
  const sampleEdges = [
    { source: 'foreach-1', sourceHandle: 'item', target: 'tts-1' },
    { source: 'foreach-1', sourceHandle: 'done', target: 'collect-1' },
  ];
  assert.strictEqual(
    resolveParentForEachNodeId('tts-1', sampleActivities, sampleEdges),
    'foreach-1',
  );
  assert.strictEqual(
    resolveParentForEachNodeId('collect-1', sampleActivities, sampleEdges),
    null,
  );

  const ttsVm1 = extractTtsChunkViewModel(
    sampleActivities[1],
    sampleActivities,
    sampleEdges,
  );
  assert.strictEqual(ttsVm1.sequence, 1);
  assert.strictEqual(ttsVm1.speaker, '王雨, 李明');
  assert.strictEqual(ttsVm1.scriptText, '王雨: 你好！\n李明: 早上好！');
  assert.strictEqual(ttsVm1.audioRelativePath, 'audio/chunks/chunk_001/audio1.wav');
  assert.strictEqual(ttsVm1.audioFileName, 'audio1.wav');
  assert.strictEqual(ttsVm1.audioDuration, 7.63);
  assert.strictEqual(ttsVm1.forEachNodeId, 'foreach-1');
  assert.strictEqual(ttsVm1.itemIndex, 0);

  const ttsVmFallback = extractTtsChunkViewModel(
    sampleActivities[2],
    sampleActivities,
    sampleEdges,
  );
  assert.strictEqual(ttsVmFallback.sequence, 2);
  assert.strictEqual(ttsVmFallback.scriptText, 'Fallback preview text');
  assert.strictEqual(ttsVmFallback.audioFileName, 'audio2.wav');
  assert.strictEqual(ttsVmFallback.audioDuration, 9.1);
  assert.strictEqual(ttsVmFallback.itemIndex, 1);

  // 4. Flow Clipboard (Copy & Paste nhiều khối xuyên tab)
  const clipModUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/flowClipboard.ts'),
  ).href;
  const {
    serializeSelectedNodesForClipboard,
    parseFlowClipboardPayload,
    instantiateClipboardNodesForPaste,
  } = await import(clipModUrl);

  const sampleNodes = [
    {
      id: 'start-1',
      type: 'flow.start',
      selected: true,
      position: { x: 0, y: 100 },
      data: { label: 'Start' },
    },
    {
      id: 'scen-1',
      type: 'podcast.scenario',
      selected: true,
      position: { x: 240, y: 100 },
      data: {
        label: 'Sinh 3 Prompt Ảnh',
        scenarioId: 'scen-img',
        runtimeStatus: 'completed',
        runtimeOutput: { script: { prompt_b: 'A cat' } },
      },
    },
    {
      id: 'img-1',
      type: 'podcast.image-generate',
      selected: true,
      position: { x: 540, y: 100 },
      data: {
        label: 'Generate Image 1',
        inputBindings: {
          prompt: { mode: 'ref', nodeId: 'scen-1', path: 'script.prompt_b' },
        },
        variableBindings: {
          style: { mode: 'ref', nodeId: 'scen-1', path: 'script.style' },
        },
      },
    },
    {
      id: 'img-2',
      type: 'podcast.image-generate',
      selected: true,
      position: { x: 840, y: 100 },
      data: { label: 'Generate Image 2' },
    },
  ];
  const sampleFlowEdges = [
    { id: 'e0', source: 'start-1', target: 'scen-1' },
    { id: 'e1', source: 'scen-1', target: 'img-1' },
    { id: 'e2', source: 'img-1', target: 'img-2' },
  ];

  const { payload, skippedStartOnly } = serializeSelectedNodesForClipboard(
    sampleNodes,
    sampleFlowEdges,
  );
  assert.strictEqual(skippedStartOnly, false);
  assert.ok(payload);
  assert.strictEqual(payload.nodes.length, 3, 'Phải bỏ qua flow.start khi copy');
  assert.strictEqual(payload.edges.length, 2, 'Chỉ giữ dây nối nội bộ giữa 3 khối');
  assert.strictEqual(payload.nodes[0].data.runtimeStatus, undefined);
  assert.strictEqual(payload.nodes[0].data.runtimeOutput, undefined);

  const reparsed = parseFlowClipboardPayload(JSON.stringify(payload));
  assert.ok(reparsed);
  const pasted = instantiateClipboardNodesForPaste(reparsed, {
    existingNodes: [{ id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: {} }],
    existingEdges: [],
    anchorCenter: { x: 500, y: 300 },
    pasteOffsetIndex: 0,
  });
  assert.strictEqual(pasted.nodes.length, 3);
  assert.strictEqual(pasted.edges.length, 2);
  const newScenId = pasted.nodes[0].id;
  const newImg1 = pasted.nodes[1];
  const newImg2 = pasted.nodes[2];
  assert.notStrictEqual(newScenId, 'scen-1');
  assert.strictEqual(pasted.edges[0].source, newScenId);
  assert.strictEqual(pasted.edges[0].target, newImg1.id);
  assert.strictEqual(pasted.edges[1].source, newImg1.id);
  assert.strictEqual(pasted.edges[1].target, newImg2.id);
  assert.strictEqual(
    newImg1.data.inputBindings.prompt.nodeId,
    newScenId,
    'Phải remap nodeId trong inputBindings.prompt sang ID mới của scen',
  );
  assert.strictEqual(
    newImg1.data.variableBindings.style.nodeId,
    newScenId,
    'Phải remap nodeId trong variableBindings sang ID mới của scen',
  );

  console.log('✅ Flow Tab Helpers: Tất cả test case đều đạt.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
