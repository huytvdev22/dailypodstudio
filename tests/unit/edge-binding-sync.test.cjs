// tests/unit/edge-binding-sync.test.cjs
// Kiểm chứng tự động xóa và rebind Input Binding khi ngắt dây hoặc xóa block trên Canvas
'use strict';

const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  BLOCK_IO_SPECS,
  BRANCHING_OUTPUT_PORTS,
} = require('../../electron/workflow-graph/block-io-registry.cjs');

function buildMetaByType() {
  const meta = {};
  for (const [type, spec] of Object.entries(BLOCK_IO_SPECS)) {
    meta[type] = {
      primaryInput: spec.primaryInput ?? null,
      primaryOutput: spec.primaryOutput ?? null,
    };
  }
  return meta;
}

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/edgeBindingSync.ts'),
  ).href;
  const {
    reconcileNodesAfterEdgesRemovedWithMeta,
    resolveAutoBindingOnConnectWithMeta,
  } = await import(modUrl);

  const metaByType = buildMetaByType();
  const branchingPorts = BRANCHING_OUTPUT_PORTS;

  console.log('🧪 Bắt đầu Unit Test cho Edge Binding Sync...');

  // 1. Ngắt Split Script -> ForEach trước rồi nối Evaluate -> ForEach sau
  {
    const nodes = [
      { id: 'split-1', type: 'podcast.script-split', data: {} },
      { id: 'eval-1', type: 'flow.evaluate', data: {} },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        data: {
          inputBindings: {
            items: { mode: 'ref', nodeId: 'split-1', path: 'chunks' },
          },
        },
      },
    ];
    const removedEdge = {
      id: 'e1',
      source: 'split-1',
      sourceHandle: 'out',
      target: 'foreach-1',
      targetHandle: 'in',
    };
    const remainingEdges = [
      {
        id: 'e2',
        source: 'split-1',
        sourceHandle: 'out',
        target: 'eval-1',
        targetHandle: 'in',
      },
    ];

    const afterDisconnect = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [removedEdge],
      remainingEdges,
      metaByType,
      branchingPorts,
    );
    const feAfterDisconnect = afterDisconnect.find((n) => n.id === 'foreach-1');
    assert.strictEqual(
      feAfterDisconnect.data.inputBindings.items,
      undefined,
      'Ngắt dây Split Script -> ForEach phải xóa binding cũ split-1.chunks',
    );

    const autoRebind = resolveAutoBindingOnConnectWithMeta(
      afterDisconnect.find((n) => n.id === 'eval-1'),
      'out',
      feAfterDisconnect,
      metaByType,
      branchingPorts,
    );
    assert.deepStrictEqual(autoRebind, {
      fieldKey: 'items',
      binding: { mode: 'ref', nodeId: 'eval-1', path: 'result' },
    });
  }

  // 2. Nối Evaluate -> ForEach trước rồi ngắt Split Script -> ForEach sau: tự rebind ngay sang eval-1.result
  {
    const nodes = [
      { id: 'split-1', type: 'podcast.script-split', data: {} },
      { id: 'eval-1', type: 'flow.evaluate', data: {} },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        data: {
          inputBindings: {
            items: { mode: 'ref', nodeId: 'split-1', path: 'chunks' },
          },
        },
      },
    ];
    const removedEdge = {
      id: 'e-old',
      source: 'split-1',
      sourceHandle: 'out',
      target: 'foreach-1',
      targetHandle: 'in',
    };
    const remainingEdges = [
      {
        id: 'e-new',
        source: 'eval-1',
        sourceHandle: 'out',
        target: 'foreach-1',
        targetHandle: 'in',
      },
    ];

    const afterDisconnect = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [removedEdge],
      remainingEdges,
      metaByType,
      branchingPorts,
    );
    const fe = afterDisconnect.find((n) => n.id === 'foreach-1');
    assert.deepStrictEqual(fe.data.inputBindings.items, {
      mode: 'ref',
      nodeId: 'eval-1',
      path: 'result',
    });
  }

  // 3. Bảo vệ tham chiếu upstream xa (scen-1a -> Send Prompt -> Human Review với Human Review.data = scen-1a.script)
  {
    const nodes = [
      { id: 'scen-1a', type: 'podcast.scenario', data: {} },
      { id: 'send-1', type: 'podcast.send-prompt', data: {} },
      {
        id: 'review-1',
        type: 'flow.human-review',
        data: {
          inputBindings: {
            data: { mode: 'ref', nodeId: 'scen-1a', path: 'script' },
          },
        },
      },
    ];
    const removedEdge = {
      id: 'e-sp-hr',
      source: 'send-1',
      sourceHandle: 'out',
      target: 'review-1',
      targetHandle: 'in',
    };

    const result = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [removedEdge],
      [],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(result, nodes, 'Không thay đổi thì giữ nguyên tham chiếu mảng');
    assert.deepStrictEqual(result[2].data.inputBindings.data, {
      mode: 'ref',
      nodeId: 'scen-1a',
      path: 'script',
    });
  }

  // 4. Bảo vệ giá trị tĩnh & trường phụ (Send Prompt có prompt kiểu string và conversationUrl trỏ scen-1a)
  {
    const nodes = [
      { id: 'scen-1a', type: 'podcast.scenario', data: {} },
      {
        id: 'send-1',
        type: 'podcast.send-prompt',
        data: {
          inputBindings: {
            prompt: { mode: 'string', value: 'dịch sang tiếng việt' },
            conversationUrl: { mode: 'ref', nodeId: 'scen-1a', path: 'conversationKey' },
          },
        },
      },
    ];
    const removedEdge = {
      id: 'e-sc-sp',
      source: 'scen-1a',
      sourceHandle: 'out',
      target: 'send-1',
      targetHandle: 'in',
    };

    const result = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [removedEdge],
      [],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(result, nodes);
    assert.deepStrictEqual(result[1].data.inputBindings.prompt, {
      mode: 'string',
      value: 'dịch sang tiếng việt',
    });
    assert.deepStrictEqual(result[1].data.inputBindings.conversationUrl, {
      mode: 'ref',
      nodeId: 'scen-1a',
      path: 'conversationKey',
    });
  }

  // 5. Block rẽ nhánh (Human Review approved/rejected)
  {
    const nodes = [
      { id: 'review-1', type: 'flow.human-review', data: {} },
      {
        id: 'write-1',
        type: 'flow.file-write',
        data: {
          inputBindings: {
            content: { mode: 'ref', nodeId: 'review-1', path: 'approved' },
          },
        },
      },
    ];

    // Ngắt nhánh rejected -> KHÔNG xóa binding đang trỏ approved
    const keepRes = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [
        {
          id: 'e-rej',
          source: 'review-1',
          sourceHandle: 'rejected',
          target: 'write-1',
          targetHandle: 'in',
        },
      ],
      [
        {
          id: 'e-app',
          source: 'review-1',
          sourceHandle: 'approved',
          target: 'write-1',
          targetHandle: 'in',
        },
      ],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(keepRes, nodes);
    assert.deepStrictEqual(keepRes[1].data.inputBindings.content, {
      mode: 'ref',
      nodeId: 'review-1',
      path: 'approved',
    });

    // Ngắt đúng nhánh approved -> XÓA binding
    const clearRes = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [
        {
          id: 'e-app',
          source: 'review-1',
          sourceHandle: 'approved',
          target: 'write-1',
          targetHandle: 'in',
        },
      ],
      [],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(clearRes[1].data.inputBindings.content, undefined);
  }

  // 6. Dọn __loop__ khi ngắt ForEach (item) -> TTS Chunk (cả khi xóa dây và khi xóa hẳn block ForEach)
  {
    const feNode = { id: 'fe-1', type: 'flow.for-each', data: {} };
    const ttsNode = {
      id: 'tts-1',
      type: 'podcast.tts-chunk',
      data: {
        inputBindings: {
          chunk: { mode: 'ref', nodeId: '__loop__', path: '' },
        },
      },
    };
    const edgeLoop = {
      id: 'e-loop',
      source: 'fe-1',
      sourceHandle: 'item',
      target: 'tts-1',
      targetHandle: 'in',
    };

    // Case 6a: Chỉ xóa dây
    const afterEdgeDelete = reconcileNodesAfterEdgesRemovedWithMeta(
      [feNode, ttsNode],
      [edgeLoop],
      [],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(
      afterEdgeDelete[1].data.inputBindings.chunk,
      undefined,
      'Ngắt dây ForEach(item) -> TTS phải xóa __loop__',
    );

    // Case 6b: Xóa hẳn block ForEach (fe-1 không còn trong nodes sau khi lọc, chỉ có trong nodesBeforeRemoval)
    const afterNodeDelete = reconcileNodesAfterEdgesRemovedWithMeta(
      [ttsNode],
      [edgeLoop],
      [],
      metaByType,
      branchingPorts,
      [feNode, ttsNode],
    );
    assert.strictEqual(
      afterNodeDelete[0].data.inputBindings.chunk,
      undefined,
      'Xóa hẳn block ForEach phải dựa vào nodesBeforeRemoval để dọn __loop__',
    );
  }

  // 7. Đồng bộ flow.variable (mode: 'set'): xóa cả inputBindings.value & valueBinding, và tự rebind cả 2 nếu còn 1 dây
  {
    const nodes = [
      { id: 'src-old', type: 'flow.template', data: {} },
      { id: 'src-new', type: 'flow.evaluate', data: {} },
      {
        id: 'var-1',
        type: 'flow.variable',
        data: {
          mode: 'set',
          inputBindings: {
            value: { mode: 'ref', nodeId: 'src-old', path: 'text' },
          },
          valueBinding: { mode: 'ref', nodeId: 'src-old', path: 'text' },
        },
      },
    ];
    const removedEdge = {
      id: 'e-old',
      source: 'src-old',
      sourceHandle: 'out',
      target: 'var-1',
      targetHandle: 'in',
    };

    // 7a: Không còn dây nào -> xóa cả 2
    const cleared = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [removedEdge],
      [],
      metaByType,
      branchingPorts,
    );
    const vCleared = cleared.find((n) => n.id === 'var-1');
    assert.strictEqual(vCleared.data.inputBindings.value, undefined);
    assert.strictEqual(vCleared.data.valueBinding, undefined);

    // 7b: Còn đúng 1 dây src-new -> rebind cả 2 sang src-new.result
    const rebound = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [removedEdge],
      [
        {
          id: 'e-new',
          source: 'src-new',
          sourceHandle: 'out',
          target: 'var-1',
          targetHandle: 'in',
        },
      ],
      metaByType,
      branchingPorts,
    );
    const vRebound = rebound.find((n) => n.id === 'var-1');
    assert.deepStrictEqual(vRebound.data.inputBindings.value, {
      mode: 'ref',
      nodeId: 'src-new',
      path: 'result',
    });
    assert.deepStrictEqual(vRebound.data.valueBinding, {
      mode: 'ref',
      nodeId: 'src-new',
      path: 'result',
    });
  }

  // 8. Còn >= 2 dây đi vào sau khi ngắt: xóa binding cũ và để trống, không đoán bừa
  {
    const nodes = [
      { id: 'src-1', type: 'flow.template', data: {} },
      { id: 'src-2', type: 'flow.evaluate', data: {} },
      { id: 'src-3', type: 'flow.json-extract', data: {} },
      {
        id: 'disp-1',
        type: 'flow.display',
        data: {
          inputBindings: {
            data: { mode: 'ref', nodeId: 'src-1', path: 'text' },
          },
        },
      },
    ];

    const res = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [
        {
          id: 'e1',
          source: 'src-1',
          sourceHandle: 'out',
          target: 'disp-1',
          targetHandle: 'in',
        },
      ],
      [
        {
          id: 'e2',
          source: 'src-2',
          sourceHandle: 'out',
          target: 'disp-1',
          targetHandle: 'in',
        },
        {
          id: 'e3',
          source: 'src-3',
          sourceHandle: 'out',
          target: 'disp-1',
          targetHandle: 'in',
        },
      ],
      metaByType,
      branchingPorts,
    );
    const disp = res.find((n) => n.id === 'disp-1');
    assert.strictEqual(disp.data.inputBindings.data, undefined);
  }

  // 9. Còn dây trùng cùng source + sourceHandle: không xóa binding
  {
    const nodes = [
      { id: 'split-1', type: 'podcast.script-split', data: {} },
      {
        id: 'foreach-1',
        type: 'flow.for-each',
        data: {
          inputBindings: {
            items: { mode: 'ref', nodeId: 'split-1', path: 'chunks' },
          },
        },
      },
    ];

    const res = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [
        {
          id: 'e1',
          source: 'split-1',
          sourceHandle: 'out',
          target: 'foreach-1',
          targetHandle: 'in',
        },
      ],
      [
        {
          id: 'e1-dup',
          source: 'split-1',
          sourceHandle: 'out',
          target: 'foreach-1',
          targetHandle: 'in',
        },
      ],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(res, nodes);
    assert.deepStrictEqual(res[1].data.inputBindings.items, {
      mode: 'ref',
      nodeId: 'split-1',
      path: 'chunks',
    });
  }

  // 10. Giữ nguyên referential equality khi không có thay đổi nào (removedEdges rỗng hoặc không khớp)
  {
    const nodes = [
      { id: 'n1', type: 'flow.template', data: {} },
      {
        id: 'n2',
        type: 'flow.display',
        data: {
          inputBindings: {
            data: { mode: 'variable', variableName: 'topic' },
          },
        },
      },
    ];
    const rEmpty = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [],
      [],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(rEmpty, nodes);

    const rVar = reconcileNodesAfterEdgesRemovedWithMeta(
      nodes,
      [
        {
          id: 'e1',
          source: 'n1',
          sourceHandle: 'out',
          target: 'n2',
          targetHandle: 'in',
        },
      ],
      [],
      metaByType,
      branchingPorts,
    );
    assert.strictEqual(rVar, nodes);
  }

  console.log('✅ Tất cả 10 kịch bản Edge Binding Sync đều pass.');
}

run().catch((err) => {
  console.error('❌ Edge Binding Sync test thất bại:', err);
  process.exit(1);
});
