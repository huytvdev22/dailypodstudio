'use strict';

const {
  FLOW_NODE_CATEGORIES,
  FLOW_NODE_TYPES,
  BLOCK_IO_SPECS,
  getBlockIoSpec,
  getBlockOutputSchema,
  migrateGraphV1ToV2,
} = require('./block-io-registry.cjs');

/**
 * Đặc tả chuẩn cho từng loại Block trên Flow Canvas (Single Source of Truth từ BLOCK_IO_SPECS).
 * - Graph `schemaVersion >= 2` dùng `inputs` / `outputs` hợp nhất (`in` / `out` + 2 nhánh cho 4 block Control Flow).
 * - Graph `schemaVersion === 1` vẫn được validate qua `legacyInputs` / `legacyOutputs` để đảm bảo tương thích ngược.
 */
const FLOW_NODE_SPECS = Object.freeze(
  Object.fromEntries(
    Object.entries(BLOCK_IO_SPECS).map(([type, spec]) => [
      type,
      Object.freeze({
        type: spec.type,
        label: spec.label,
        category: spec.category,
        description: spec.description,
        inputs: Object.freeze([...(spec.inputs || [])]),
        outputs: Object.freeze([...(spec.outputs || [])]),
        legacyInputs: Object.freeze([...(spec.legacyInputs || [])]),
        legacyOutputs: Object.freeze([...(spec.legacyOutputs || [])]),
        primaryInput: spec.primaryInput ?? null,
        primaryOutput: spec.primaryOutput ?? null,
        inputFields: Object.freeze([...(spec.inputFields || [])]),
        outputSchema: Object.freeze([...(spec.outputSchema || [])]),
        taskType: spec.taskType ?? null,
      }),
    ]),
  ),
);

const SUPPORTED_NODE_TYPE_SET = new Set(Object.values(FLOW_NODE_TYPES));

function getNodeSpec(nodeType) {
  return FLOW_NODE_SPECS[nodeType] || null;
}

function normalizeGraph(rawGraph = {}) {
  const source =
    rawGraph && typeof rawGraph === 'object' && !Array.isArray(rawGraph)
      ? rawGraph
      : {};

  const schemaVersion = Number(source.schemaVersion) || 1;
  const defaultSourceHandle = schemaVersion >= 2 ? 'out' : 'output';
  const defaultTargetHandle = schemaVersion >= 2 ? 'in' : 'input';

  const nodes = Array.isArray(source.nodes)
    ? source.nodes.map((node) => ({
        id: String(node?.id || '').trim(),
        type: String(node?.type || '').trim(),
        position: {
          x: Number(node?.position?.x) || 0,
          y: Number(node?.position?.y) || 0,
        },
        data:
          node?.data && typeof node.data === 'object' && !Array.isArray(node.data)
            ? { ...node.data }
            : {},
      }))
    : [];

  const edges = Array.isArray(source.edges)
    ? source.edges.map((edge, idx) => ({
        id: String(edge?.id || `edge-${idx + 1}`).trim(),
        source: String(edge?.source || '').trim(),
        sourceHandle: String(edge?.sourceHandle || defaultSourceHandle).trim(),
        target: String(edge?.target || '').trim(),
        targetHandle: String(edge?.targetHandle || defaultTargetHandle).trim(),
      }))
    : [];

  const variables =
    source.variables &&
    typeof source.variables === 'object' &&
    !Array.isArray(source.variables)
      ? { ...source.variables }
      : {};

  return {
    schemaVersion,
    variables,
    nodes,
    edges,
  };
}

const V2_REQUIRED_INPUT_FIELD_BY_TYPE = Object.freeze({
  [FLOW_NODE_TYPES.FOR_EACH]: { fieldKey: 'items', fieldLabel: 'items (Danh sách lặp)' },
  [FLOW_NODE_TYPES.COLLECT]: { fieldKey: 'item', fieldLabel: 'item (Mục cần gom)' },
  [FLOW_NODE_TYPES.SCRIPT_SPLIT]: { fieldKey: 'script', fieldLabel: 'script (Kịch bản đầu vào)' },
  [FLOW_NODE_TYPES.TTS_CHUNK]: { fieldKey: 'chunk', fieldLabel: 'chunk (Chunk hội thoại)' },
  [FLOW_NODE_TYPES.SUBTITLE_MERGE]: { fieldKey: 'transcript', fieldLabel: 'transcript (Transcript / JSON gốc)' },
  [FLOW_NODE_TYPES.JSON_TO_SRT]: { fieldKey: 'json', fieldLabel: 'json (JSON phụ đề)' },
  [FLOW_NODE_TYPES.SPEAKER_SPLIT]: { fieldKey: 'text', fieldLabel: 'text (Văn bản đầu vào)' },
  [FLOW_NODE_TYPES.JSON_EXTRACT]: { fieldKey: 'data', fieldLabel: 'data (Dữ liệu JSON nguồn)' },
  [FLOW_NODE_TYPES.FILE_WRITE]: { fieldKey: 'content', fieldLabel: 'content (Nội dung ghi)' },
  [FLOW_NODE_TYPES.DISPLAY]: { fieldKey: 'data', fieldLabel: 'data (Dữ liệu hiển thị)' },
});

function isPlainRecordObj(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidUnifiedBinding(binding) {
  if (!isPlainRecordObj(binding)) return false;
  const mode = String(binding.mode || '').trim();
  if (!mode) return false;
  if (mode === 'ref') {
    return String(binding.nodeId || '').trim().length > 0;
  }
  if (mode === 'variable') {
    return String(binding.variableName || '').trim().length > 0;
  }
  if (mode === 'datetime' || mode === 'date-time') {
    return true;
  }
  if (mode === 'boolean') {
    return (
      typeof binding.value === 'boolean' ||
      binding.value === 'true' ||
      binding.value === 'false'
    );
  }
  if (mode === 'number') {
    return (
      binding.value !== undefined &&
      binding.value !== null &&
      String(binding.value).trim() !== ''
    );
  }
  if (mode === 'string' || mode === 'static' || mode === 'file') {
    return String(binding.value ?? '').trim().length > 0;
  }
  if (mode === 'json') {
    return (
      String(binding.path || '').trim().length > 0 ||
      String(binding.value ?? '').trim().length > 0
    );
  }
  return false;
}

function collectReachableNodeIds(graph, startIds = []) {
  const visited = new Set();
  const queue = [];
  const outgoing = new Map();

  for (const edge of graph.edges || []) {
    if (!edge?.source || !edge?.target) continue;
    if (!outgoing.has(edge.source)) {
      outgoing.set(edge.source, []);
    }
    outgoing.get(edge.source).push(edge.target);
  }

  for (const id of startIds) {
    if (id && !visited.has(id)) {
      visited.add(id);
      queue.push(id);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift();
    for (const nextId of outgoing.get(curr) || []) {
      if (!visited.has(nextId)) {
        visited.add(nextId);
        queue.push(nextId);
      }
    }
  }

  return visited;
}

function collectForEachBodyNodeIds(graph, nodeMap) {
  const bodyIds = new Set();
  const queue = [];
  const outgoing = new Map();

  for (const edge of graph.edges || []) {
    if (!edge?.source || !edge?.target) continue;
    if (!outgoing.has(edge.source)) {
      outgoing.set(edge.source, []);
    }
    outgoing.get(edge.source).push(edge.target);
  }

  for (const edge of graph.edges || []) {
    const srcNode = nodeMap.get(edge?.source);
    if (
      srcNode?.type === FLOW_NODE_TYPES.FOR_EACH &&
      edge.sourceHandle === 'item' &&
      edge.target &&
      nodeMap.has(edge.target)
    ) {
      const targetNode = nodeMap.get(edge.target);
      if (targetNode?.type !== FLOW_NODE_TYPES.COLLECT && !bodyIds.has(edge.target)) {
        bodyIds.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift();
    for (const nextId of outgoing.get(curr) || []) {
      const nextNode = nodeMap.get(nextId);
      if (nextNode && nextNode.type !== FLOW_NODE_TYPES.COLLECT && !bodyIds.has(nextId)) {
        bodyIds.add(nextId);
        queue.push(nextId);
      }
    }
  }

  return bodyIds;
}

function collectV2CompileBindingIssues(rawGraph, { entryNodeId = null } = {}) {
  const graph = normalizeGraph(rawGraph);
  if ((Number(graph.schemaVersion) || 1) < 2) {
    return [];
  }

  const nodeMap = new Map();
  for (const node of graph.nodes || []) {
    if (node?.id && !nodeMap.has(node.id)) {
      nodeMap.set(node.id, node);
    }
  }

  const startIds =
    entryNodeId && nodeMap.has(entryNodeId)
      ? [entryNodeId]
      : (graph.nodes || [])
          .filter((n) => n?.type === FLOW_NODE_TYPES.START && n.id)
          .map((n) => n.id);
  const reachableIds = collectReachableNodeIds(graph, startIds);
  const forEachBodyIds = collectForEachBodyNodeIds(graph, nodeMap);
  const issues = [];

  for (const node of graph.nodes || []) {
    if (!node?.id || !reachableIds.has(node.id)) continue;

    const spec = getNodeSpec(node.type);
    const nodeLabel = String(
      node.data?.label || spec?.label || node.type || node.id,
    ).trim();
    const inputBindings = isPlainRecordObj(node.data?.inputBindings)
      ? node.data.inputBindings
      : {};
    const missingFieldKeys = new Set();

    const pushMissingIssue = (fieldKey, fieldLabel, customMessage = null) => {
      missingFieldKeys.add(fieldKey);
      issues.push({
        nodeId: node.id,
        nodeLabel,
        nodeType: node.type,
        fieldKey,
        fieldLabel,
        code: 'MISSING_REQUIRED_INPUT_BINDING',
        message:
          customMessage ||
          `Block "${nodeLabel}" thiếu nguồn dữ liệu bắt buộc "${fieldLabel}". Hãy chọn nguồn dữ liệu trong Inspector hoặc bấm vào badge cảnh báo.`,
      });
    };

    const requiredSpec = V2_REQUIRED_INPUT_FIELD_BY_TYPE[node.type];
    if (requiredSpec) {
      const hasLegacyJsonInput =
        node.type === FLOW_NODE_TYPES.JSON_TO_SRT &&
        String(node.data?.jsonInput || '').trim().length > 0;
      if (
        !isValidUnifiedBinding(inputBindings[requiredSpec.fieldKey]) &&
        !hasLegacyJsonInput
      ) {
        pushMissingIssue(requiredSpec.fieldKey, requiredSpec.fieldLabel);
      }
    } else if (node.type === FLOW_NODE_TYPES.SRT_VALIDATE) {
      const hasStaticPath = String(node.data?.filePath || '').trim().length > 0;
      if (
        !isValidUnifiedBinding(inputBindings.srt) &&
        !isValidUnifiedBinding(inputBindings.filePath) &&
        !hasStaticPath
      ) {
        pushMissingIssue(
          'srt',
          'srt / filePath',
          `Block "${nodeLabel}" chưa chọn nguồn nội dung SRT (srt) hoặc đường dẫn tệp SRT (filePath).`,
        );
      }
    } else if (node.type === FLOW_NODE_TYPES.TIMESTAMP_REVIEW) {
      const hasDirectItemsJson =
        String(node.data?.itemsJson || '').trim().length > 0;
      if (!isValidUnifiedBinding(inputBindings.items) && !hasDirectItemsJson) {
        pushMissingIssue(
          'items',
          'items (Danh sách timestamp JSON)',
          `Block "${nodeLabel}" chưa có dữ liệu timestamp đầu vào (hãy nối nguồn ở "items" hoặc dán JSON trực tiếp trong Inspector).`,
        );
      }
    } else if (
      node.type === FLOW_NODE_TYPES.SEND_PROMPT ||
      node.type === FLOW_NODE_TYPES.IMAGE_GENERATE
    ) {
      const hasPromptTemplate =
        String(node.data?.promptTemplate || '').trim().length > 0;
      if (!isValidUnifiedBinding(inputBindings.prompt) && !hasPromptTemplate) {
        pushMissingIssue(
          'prompt',
          'prompt',
          `Block "${nodeLabel}" chưa có Prompt đầu vào (hãy nhập prompt hoặc chọn nguồn ở "prompt").`,
        );
      }
    } else if (node.type === FLOW_NODE_TYPES.HUMAN_REVIEW) {
      const usePrimary = Boolean(node.data?.usePrimaryConversation);
      if (
        !usePrimary &&
        !isValidUnifiedBinding(inputBindings.conversationKey) &&
        !isValidUnifiedBinding(inputBindings.data)
      ) {
        pushMissingIssue(
          'data',
          'data (Dữ liệu cần duyệt)',
          `Block "${nodeLabel}" chưa chọn nguồn dữ liệu cần duyệt ("data") hoặc hội thoại đính kèm.`,
        );
      }
    }

    const validateRefBinding = (binding, fieldKey, fieldLabel) => {
      if (!isPlainRecordObj(binding) || binding.mode !== 'ref') return;
      const refId = String(binding.nodeId || '').trim();
      if (!refId) {
        if (!missingFieldKeys.has(fieldKey)) {
          issues.push({
            nodeId: node.id,
            nodeLabel,
            nodeType: node.type,
            fieldKey,
            fieldLabel,
            code: 'EMPTY_REF_NODE_ID',
            message: `Block "${nodeLabel}" ở trường "${fieldLabel}" đang để chế độ Select nhưng chưa chọn block nguồn.`,
          });
        }
        return;
      }
      if (refId === '__loop__') {
        if (!forEachBodyIds.has(node.id)) {
          issues.push({
            nodeId: node.id,
            nodeLabel,
            nodeType: node.type,
            fieldKey,
            fieldLabel,
            code: 'INVALID_LOOP_REF',
            message: `Block "${nodeLabel}" ở trường "${fieldLabel}" tham chiếu __loop__ nhưng không nằm trong nhánh item của ForEach.`,
          });
        }
        return;
      }
      if (!nodeMap.has(refId)) {
        issues.push({
          nodeId: node.id,
          nodeLabel,
          nodeType: node.type,
          fieldKey,
          fieldLabel,
          code: 'BROKEN_NODE_REF',
          message: `Block "${nodeLabel}" ở trường "${fieldLabel}" tham chiếu block nguồn "${refId}" không tồn tại (có thể đã bị xóa).`,
        });
      }
    };

    for (const [fieldKey, binding] of Object.entries(inputBindings)) {
      validateRefBinding(binding, fieldKey, fieldKey);
    }

    if (
      node.type === FLOW_NODE_TYPES.SCENARIO &&
      isPlainRecordObj(node.data?.variableBindings)
    ) {
      for (const [varName, binding] of Object.entries(node.data.variableBindings)) {
        validateRefBinding(binding, varName, `biến ${varName}`);
      }
    }

    if (
      node.type === FLOW_NODE_TYPES.VARIABLE &&
      node.data?.mode !== 'get' &&
      !isPlainRecordObj(inputBindings.value) &&
      isPlainRecordObj(node.data?.valueBinding)
    ) {
      validateRefBinding(node.data.valueBinding, 'value', 'value');
    }
  }

  return issues;
}

function validateWorkflowGraph(
  rawGraph,
  { taskExecutorRegistry = null, strictCompile = false, entryNodeId = null } = {},
) {
  const graph = normalizeGraph(rawGraph);
  const isV2 = graph.schemaVersion >= 2;
  const errors = [];
  const nodeMap = new Map();

  if (graph.nodes.length === 0) {
    errors.push('Workflow graph phải có ít nhất 1 block.');
  }

  for (const node of graph.nodes) {
    if (!node.id) {
      errors.push('Phát hiện block không có id.');
      continue;
    }

    if (nodeMap.has(node.id)) {
      errors.push(`Trùng lặp block id "${node.id}".`);
      continue;
    }

    if (!SUPPORTED_NODE_TYPE_SET.has(node.type)) {
      errors.push(`Block "${node.id}" dùng loại không hợp lệ: "${node.type}".`);
      continue;
    }

    const spec = getNodeSpec(node.type);
    if (
      spec?.taskType &&
      taskExecutorRegistry &&
      typeof taskExecutorRegistry.has === 'function' &&
      !taskExecutorRegistry.has(spec.taskType)
    ) {
      errors.push(
        `Block "${node.id}" yêu cầu taskType "${spec.taskType}" chưa được đăng ký.`,
      );
    }

    nodeMap.set(node.id, node);
  }

  const startNodes = graph.nodes.filter((n) => n.type === FLOW_NODE_TYPES.START);
  if (startNodes.length === 0) {
    errors.push('Workflow graph phải có block Start (flow.start).');
  } else if (startNodes.length > 1) {
    errors.push('Workflow graph chỉ được có tối đa 1 block Start.');
  }

  const edgeIds = new Set();
  for (const edge of graph.edges) {
    if (!edge.id) {
      errors.push('Phát hiện edge không có id.');
    } else if (edgeIds.has(edge.id)) {
      errors.push(`Trùng lặp edge id "${edge.id}".`);
    } else {
      edgeIds.add(edge.id);
    }

    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);

    if (!sourceNode) {
      errors.push(`Edge "${edge.id}" trỏ từ source không tồn tại: "${edge.source}".`);
    } else {
      const sourceSpec = getNodeSpec(sourceNode.type);
      if (sourceSpec) {
        if (isV2) {
          const allowedOutputs = new Set(sourceSpec.outputs || []);
          if (edge.sourceHandle && !allowedOutputs.has(edge.sourceHandle)) {
            errors.push(
              `Edge "${edge.id}" dùng output port "${edge.sourceHandle}" không tồn tại trên "${sourceNode.id}" (${sourceNode.type}).`,
            );
          }
        } else {
          const startVariablePorts =
            sourceNode.type === FLOW_NODE_TYPES.START &&
            sourceNode.data?.variables &&
            typeof sourceNode.data.variables === 'object' &&
            !Array.isArray(sourceNode.data.variables)
              ? Object.keys(sourceNode.data.variables)
              : [];
          const jsonExtractPorts =
            sourceNode.type === FLOW_NODE_TYPES.JSON_EXTRACT &&
            Array.isArray(sourceNode.data?.extractFields)
              ? sourceNode.data.extractFields
                  .map((field) => String(field?.key || '').trim())
                  .filter(Boolean)
              : [];
          const allowedOutputs = new Set([
            ...(sourceSpec.legacyOutputs || []),
            ...(sourceSpec.outputs || []),
            ...startVariablePorts,
            ...jsonExtractPorts,
          ]);
          if (edge.sourceHandle && !allowedOutputs.has(edge.sourceHandle)) {
            errors.push(
              `Edge "${edge.id}" dùng output port "${edge.sourceHandle}" không tồn tại trên "${sourceNode.id}" (${sourceNode.type}).`,
            );
          }
        }
      }
    }

    if (!targetNode) {
      errors.push(`Edge "${edge.id}" trỏ tới target không tồn tại: "${edge.target}".`);
    } else {
      const targetSpec = getNodeSpec(targetNode.type);
      if (targetSpec) {
        if (isV2) {
          const allowedInputs = new Set(targetSpec.inputs || []);
          if (edge.targetHandle && !allowedInputs.has(edge.targetHandle)) {
            errors.push(
              `Edge "${edge.id}" dùng input port "${edge.targetHandle}" không tồn tại trên "${targetNode.id}" (${targetNode.type}).`,
            );
          }
        } else {
          const isDynamicScenarioVarPort =
            targetNode.type === FLOW_NODE_TYPES.SCENARIO &&
            typeof edge.targetHandle === 'string' &&
            edge.targetHandle.startsWith('var:') &&
            edge.targetHandle.slice(4).trim().length > 0;
          const allowedInputs = new Set([
            ...(targetSpec.legacyInputs || []),
            ...(targetSpec.inputs || []),
          ]);
          if (
            edge.targetHandle &&
            !isDynamicScenarioVarPort &&
            !allowedInputs.has(edge.targetHandle)
          ) {
            errors.push(
              `Edge "${edge.id}" dùng input port "${edge.targetHandle}" không tồn tại trên "${targetNode.id}" (${targetNode.type}).`,
            );
          }
        }
      }
    }
  }

  const compileIssues = isV2
    ? collectV2CompileBindingIssues(graph, { entryNodeId })
    : [];
  if (strictCompile && compileIssues.length > 0) {
    for (const issue of compileIssues) {
      errors.push(issue.message);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    compileIssues,
    graph,
  };
}

/**
 * Tạo Flow trống ban đầu chỉ có duy nhất block Start (chuẩn Unified I/O V2).
 */
function createBlankFlowGraph() {
  return {
    schemaVersion: 2,
    variables: {},
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 80, y: 180 },
        data: {
          label: 'Start',
          variables: {},
        },
      },
    ],
    edges: [],
  };
}

/**
 * Tạo Flow mẫu mặc định 3 bước cốt lõi (chuẩn Unified I/O V2: `out -> in`):
 * Start -> Run Scenario -> Split Script -> ForEach -> Generate Audio Chunk -> Collect -> Display
 */
function createDefaultPodcastFlowGraph() {
  return {
    schemaVersion: 2,
    variables: {
      topic: '',
    },
    nodes: [
      {
        id: 'start-1',
        type: FLOW_NODE_TYPES.START,
        position: { x: 40, y: 180 },
        data: {
          label: 'Start',
          variables: { topic: '' },
        },
      },
      {
        id: 'scenario-1',
        type: FLOW_NODE_TYPES.SCENARIO,
        position: { x: 340, y: 150 },
        data: {
          label: '1. Chạy kịch bản',
          scenarioId: '',
          continueChatSession: false,
          mode: 'sequential',
          variableBindings: {
            topic: {
              mode: 'ref',
              nodeId: 'start-1',
              path: 'topic',
            },
          },
        },
      },
      {
        id: 'split-1',
        type: FLOW_NODE_TYPES.SCRIPT_SPLIT,
        position: { x: 680, y: 150 },
        data: {
          label: '2. Chia chunks',
          chunkCount: 5,
          overlapLines: 0,
          regexRules: [
            { pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*', replacement: '', enabled: true },
            { pattern: '\\n\\n', replacement: '\\n', enabled: true },
            { pattern: '：', replacement: ':', enabled: true },
          ],
          inputBindings: {
            script: {
              mode: 'ref',
              nodeId: 'scenario-1',
              path: 'script',
            },
          },
        },
      },
      {
        id: 'foreach-1',
        type: FLOW_NODE_TYPES.FOR_EACH,
        position: { x: 990, y: 150 },
        data: {
          label: 'Lặp từng chunk',
          concurrency: 1,
          continueOnError: false,
          inputBindings: {
            items: {
              mode: 'ref',
              nodeId: 'split-1',
              path: 'chunks',
            },
          },
        },
      },
      {
        id: 'tts-1',
        type: FLOW_NODE_TYPES.TTS_CHUNK,
        position: { x: 1300, y: 140 },
        data: {
          label: '3. Tạo voice chunk',
          profileName: '',
          temperature: 1,
          inputBindings: {
            chunk: {
              mode: 'ref',
              nodeId: 'foreach-1',
              path: 'item',
            },
          },
        },
      },
      {
        id: 'collect-1',
        type: FLOW_NODE_TYPES.COLLECT,
        position: { x: 1610, y: 150 },
        data: {
          label: 'Gom kết quả Audio',
          inputBindings: {
            item: {
              mode: 'ref',
              nodeId: 'tts-1',
              path: 'audio',
            },
          },
        },
      },
      {
        id: 'display-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1920, y: 140 },
        data: {
          label: 'Kết quả Audio',
          format: 'audio',
          inputBindings: {
            data: {
              mode: 'ref',
              nodeId: 'collect-1',
              path: 'list',
            },
          },
        },
      },
    ],
    edges: [
      {
        id: 'e-start-scenario',
        source: 'start-1',
        sourceHandle: 'out',
        target: 'scenario-1',
        targetHandle: 'in',
      },
      {
        id: 'e-scenario-split',
        source: 'scenario-1',
        sourceHandle: 'out',
        target: 'split-1',
        targetHandle: 'in',
      },
      {
        id: 'e-split-foreach',
        source: 'split-1',
        sourceHandle: 'out',
        target: 'foreach-1',
        targetHandle: 'in',
      },
      {
        id: 'e-foreach-tts',
        source: 'foreach-1',
        sourceHandle: 'item',
        target: 'tts-1',
        targetHandle: 'in',
      },
      {
        id: 'e-tts-collect',
        source: 'tts-1',
        sourceHandle: 'out',
        target: 'collect-1',
        targetHandle: 'in',
      },
      {
        id: 'e-collect-display',
        source: 'collect-1',
        sourceHandle: 'out',
        target: 'display-1',
        targetHandle: 'in',
      },
    ],
  };
}

module.exports = {
  FLOW_NODE_CATEGORIES,
  FLOW_NODE_TYPES,
  FLOW_NODE_SPECS,
  BLOCK_IO_SPECS,
  getNodeSpec,
  getBlockIoSpec,
  getBlockOutputSchema,
  migrateGraphV1ToV2,
  normalizeGraph,
  validateWorkflowGraph,
  collectV2CompileBindingIssues,
  createBlankFlowGraph,
  createDefaultPodcastFlowGraph,
};
