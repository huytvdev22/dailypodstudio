'use strict';

const { TASK_TYPES } = require('../task-executors/constants.cjs');

const FLOW_NODE_CATEGORIES = Object.freeze({
  PODCAST: 'podcast',
  LOGIC: 'logic',
  OUTPUT: 'output',
});

const FLOW_NODE_TYPES = Object.freeze({
  START: 'flow.start',
  VARIABLE: 'flow.variable',
  TEMPLATE: 'flow.template',
  EVALUATE: 'flow.evaluate',
  CONDITION: 'flow.condition',
  FOR_EACH: 'flow.for-each',
  COLLECT: 'flow.collect',
  HUMAN_REVIEW: 'flow.human-review',
  DISPLAY: 'flow.display',
  NOTIFY: 'flow.notify',
  NOTE: 'flow.note',
  JSON_EXTRACT: 'flow.json-extract',
  FILE_READ: 'flow.file-read',
  FILE_WRITE: 'flow.file-write',
  SPEAKER_SPLIT: 'flow.speaker-split',
  SCENARIO: 'podcast.scenario',
  SEND_PROMPT: 'podcast.send-prompt',
  CHAT_SESSION: 'podcast.chat-session',
  SCRIPT_SPLIT: 'podcast.script-split',
  SUBTITLE_MERGE: 'podcast.subtitle-merge',
  JSON_TO_SRT: 'podcast.json-to-srt',
  CAPCUT_PARSER: 'podcast.capcut-parser',
  SRT_VALIDATE: 'podcast.srt-validate',
  TTS_CHUNK: 'podcast.tts-chunk',
  IMAGE_GENERATE: 'podcast.image-generate',
});

/**
 * Đặc tả chuẩn cho từng loại Block trên Flow Canvas (Postman Flows style).
 */
const FLOW_NODE_SPECS = Object.freeze({
  [FLOW_NODE_TYPES.START]: {
    type: FLOW_NODE_TYPES.START,
    label: 'Start',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Điểm khởi đầu và khai báo biến đầu vào của Flow.',
    inputs: [],
    outputs: ['trigger', 'variables'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.VARIABLE]: {
    type: FLOW_NODE_TYPES.VARIABLE,
    label: 'Variable',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Tạo, gán hoặc đọc biến dùng chung trong Flow.',
    inputs: ['trigger', 'value'],
    outputs: ['value'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.TEMPLATE]: {
    type: FLOW_NODE_TYPES.TEMPLATE,
    label: 'Template',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Format chuỗi bằng cú pháp {{data.field}} hoặc {{vars.name}}.',
    inputs: ['trigger', 'data'],
    outputs: ['text'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.EVALUATE]: {
    type: FLOW_NODE_TYPES.EVALUATE,
    label: 'Evaluate',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Biến đổi dữ liệu bằng biểu thức JS thuần trong sandbox.',
    inputs: ['trigger', 'data'],
    outputs: ['result'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.CONDITION]: {
    type: FLOW_NODE_TYPES.CONDITION,
    label: 'Condition (If)',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Rẽ nhánh luồng sang cổng true hoặc false.',
    inputs: ['trigger', 'data'],
    outputs: ['true', 'false'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.FOR_EACH]: {
    type: FLOW_NODE_TYPES.FOR_EACH,
    label: 'ForEach',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Lặp qua mảng hoặc chuỗi danh sách (dấu phẩy , / xuống dòng) từ cổng items.',
    inputs: ['trigger', 'items'],
    outputs: ['item', 'done'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.COLLECT]: {
    type: FLOW_NODE_TYPES.COLLECT,
    label: 'Collect',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Gom kết quả từng lượt trong ForEach thành một mảng sạch theo đúng thứ tự.',
    inputs: ['item'],
    outputs: ['list'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.HUMAN_REVIEW]: {
    type: FLOW_NODE_TYPES.HUMAN_REVIEW,
    label: 'Human Review',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Tạm dừng chờ người dùng duyệt, sửa hoặc trả lại.',
    inputs: ['trigger', 'data', 'conversationKey'],
    outputs: ['approved', 'rejected'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.DISPLAY]: {
    type: FLOW_NODE_TYPES.DISPLAY,
    label: 'Display',
    category: FLOW_NODE_CATEGORIES.OUTPUT,
    description: 'Hiển thị trực tiếp văn bản, JSON hoặc danh sách audio ngay trên card.',
    inputs: ['data'],
    outputs: [],
    taskType: null,
  },
  [FLOW_NODE_TYPES.NOTIFY]: {
    type: FLOW_NODE_TYPES.NOTIFY,
    label: 'Notify',
    category: FLOW_NODE_CATEGORIES.OUTPUT,
    description:
      'Gửi thông báo tới In-app, OS Desktop, Telegram hoặc Webhook (hỗ trợ template {{data}}, {{vars}}).',
    inputs: ['trigger', 'data'],
    outputs: ['done'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.NOTE]: {
    type: FLOW_NODE_TYPES.NOTE,
    label: 'Note',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Ghi chú trực quan trên Flow Canvas (không thực thi).',
    inputs: [],
    outputs: [],
    taskType: null,
  },
  [FLOW_NODE_TYPES.JSON_EXTRACT]: {
    type: FLOW_NODE_TYPES.JSON_EXTRACT,
    label: 'JSON Extract',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Tách các thuộc tính từ JSON đầu vào thành nhiều cổng Output độc lập.',
    inputs: ['data'],
    outputs: ['json'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.FILE_READ]: {
    type: FLOW_NODE_TYPES.FILE_READ,
    label: 'Read File',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Đọc tệp văn bản (.srt, .txt, .md, .json) trong thư mục dự án, giữ nguyên dấu xuống dòng.',
    inputs: ['trigger', 'path'],
    outputs: ['content', 'path', 'fileName', 'stem'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.FILE_WRITE]: {
    type: FLOW_NODE_TYPES.FILE_WRITE,
    label: 'Write File',
    category: FLOW_NODE_CATEGORIES.OUTPUT,
    description: 'Ghi nội dung văn bản ra tệp trong thư mục dự án (hỗ trợ template {{item}}).',
    inputs: ['trigger', 'content', 'path'],
    outputs: ['path', 'fileName', 'written', 'content'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.SCENARIO]: {
    type: FLOW_NODE_TYPES.SCENARIO,
    label: 'Run Scenario',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Chạy kịch bản prompt qua Web Gateway /v2/responses.',
    inputs: ['trigger'],
    outputs: ['script', 'conversationKey'],
    taskType: TASK_TYPES.SCENARIO_EXECUTE,
  },
  [FLOW_NODE_TYPES.SEND_PROMPT]: {
    type: FLOW_NODE_TYPES.SEND_PROMPT,
    label: 'Send Prompt',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Gửi prompt tự do qua Web Gateway /v2/responses để bắt đầu cuộc trò chuyện mới hoặc tiếp tục theo conversationUrl.',
    inputs: ['trigger', 'prompt', 'conversationUrl', 'image'],
    outputs: ['response', 'conversationUrl', 'conversationKey'],
    taskType: TASK_TYPES.PROMPT_SEND,
  },
  [FLOW_NODE_TYPES.CHAT_SESSION]: {
    type: FLOW_NODE_TYPES.CHAT_SESSION,
    label: 'Chat Session',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Điều phối Tab/Session AI Gateway (gom N lượt dùng chung 1 tab hoặc tách tab mới).',
    inputs: ['trigger', 'groupKey'],
    outputs: ['conversationKey', 'slotId', 'turnInTab'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.SCRIPT_SPLIT]: {
    type: FLOW_NODE_TYPES.SCRIPT_SPLIT,
    label: 'Split Script',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Chia kịch bản thành các đoạn audio chunks hợp lệ.',
    inputs: ['trigger', 'script'],
    outputs: ['chunks', 'totalChunks'],
    taskType: TASK_TYPES.SCRIPT_SPLIT,
  },
  [FLOW_NODE_TYPES.SPEAKER_SPLIT]: {
    type: FLOW_NODE_TYPES.SPEAKER_SPLIT,
    label: 'Split by Speaker',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Tách văn bản theo lượt nhân vật (Speaker), hỗ trợ Max Chars và xuất danh sách (list) cùng chuỗi dòng template (csv).',
    inputs: ['trigger', 'text'],
    outputs: ['list', 'csv'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.SUBTITLE_MERGE]: {
    type: FLOW_NODE_TYPES.SUBTITLE_MERGE,
    label: 'Merge Subtitles',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Gộp các dòng phụ đề JSON theo Soft/Hard Limit (Max Time 7000ms, Max Gap 750ms).',
    inputs: ['trigger', 'transcript'],
    outputs: ['result', 'segments', 'srt'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.JSON_TO_SRT]: {
    type: FLOW_NODE_TYPES.JSON_TO_SRT,
    label: 'JSON to SRT',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Chuyển JSON phụ đề (như từ Merge Subtitles) sang chuẩn .srt và tùy chọn nối liền thời gian (trừ 10ms).',
    inputs: ['trigger', 'json'],
    outputs: ['srt'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.CAPCUT_PARSER]: {
    type: FLOW_NODE_TYPES.CAPCUT_PARSER,
    label: 'CapCut Parser',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Trích xuất phụ đề SRT cụm câu (Phrase) và từng chữ (Word-level) từ dự án CapCut trên máy.',
    inputs: ['trigger'],
    outputs: ['phraseSrt', 'wordSrt'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.SRT_VALIDATE]: {
    type: FLOW_NODE_TYPES.SRT_VALIDATE,
    label: 'Validate SRT',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Kiểm tra lỗi định dạng, logic, chồng lấn và đối chiếu timeline SRT gốc; hỗ trợ tự sửa (Auto-fix) và rẽ nhánh valid/invalid.',
    inputs: ['trigger', 'srt', 'refSrt', 'filePath'],
    outputs: ['valid', 'invalid', 'srt', 'report'],
    taskType: null,
  },
  [FLOW_NODE_TYPES.TTS_CHUNK]: {
    type: FLOW_NODE_TYPES.TTS_CHUNK,
    label: 'Generate Audio Chunk',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Sinh file WAV từ 1 chunk hội thoại qua Gateway TTS.',
    inputs: ['trigger', 'chunk'],
    outputs: ['audio'],
    taskType: TASK_TYPES.AUDIO_GENERATE_CHUNK,
  },
  [FLOW_NODE_TYPES.IMAGE_GENERATE]: {
    type: FLOW_NODE_TYPES.IMAGE_GENERATE,
    label: 'Generate Image',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Tạo hoặc chỉnh sửa ảnh qua Gemini Web API (/v1/images/generations & /v1/images/edits) và lưu vào thư mục dự án.',
    inputs: ['trigger', 'prompt', 'image', 'path', 'conversationKey'],
    outputs: ['image', 'path', 'conversationUrl'],
    taskType: TASK_TYPES.IMAGE_GENERATE,
  },
});

const SUPPORTED_NODE_TYPE_SET = new Set(Object.values(FLOW_NODE_TYPES));

function getNodeSpec(nodeType) {
  return FLOW_NODE_SPECS[nodeType] || null;
}

function normalizeGraph(rawGraph = {}) {
  const source =
    rawGraph && typeof rawGraph === 'object' && !Array.isArray(rawGraph)
      ? rawGraph
      : {};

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
        sourceHandle: String(edge?.sourceHandle || 'output').trim(),
        target: String(edge?.target || '').trim(),
        targetHandle: String(edge?.targetHandle || 'input').trim(),
      }))
    : [];

  const variables =
    source.variables &&
    typeof source.variables === 'object' &&
    !Array.isArray(source.variables)
      ? { ...source.variables }
      : {};

  return {
    schemaVersion: Number(source.schemaVersion) || 1,
    variables,
    nodes,
    edges,
  };
}

function validateWorkflowGraph(rawGraph, { taskExecutorRegistry = null } = {}) {
  const graph = normalizeGraph(rawGraph);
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
      const allowedOutputs = sourceSpec
        ? new Set([
            ...sourceSpec.outputs,
            ...startVariablePorts,
            ...jsonExtractPorts,
          ])
        : null;
      if (
        allowedOutputs &&
        edge.sourceHandle &&
        !allowedOutputs.has(edge.sourceHandle)
      ) {
        errors.push(
          `Edge "${edge.id}" dùng output port "${edge.sourceHandle}" không tồn tại trên "${sourceNode.id}" (${sourceNode.type}).`,
        );
      }
    }

    if (!targetNode) {
      errors.push(`Edge "${edge.id}" trỏ tới target không tồn tại: "${edge.target}".`);
    } else {
      const targetSpec = getNodeSpec(targetNode.type);
      const isDynamicScenarioVarPort =
        targetNode.type === FLOW_NODE_TYPES.SCENARIO &&
        typeof edge.targetHandle === 'string' &&
        edge.targetHandle.startsWith('var:') &&
        edge.targetHandle.slice(4).trim().length > 0;
      if (
        targetSpec &&
        edge.targetHandle &&
        !isDynamicScenarioVarPort &&
        !targetSpec.inputs.includes(edge.targetHandle)
      ) {
        errors.push(
          `Edge "${edge.id}" dùng input port "${edge.targetHandle}" không tồn tại trên "${targetNode.id}" (${targetNode.type}).`,
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    graph,
  };
}

/**
 * Tạo Flow trống ban đầu chỉ có duy nhất block Start (kiểu Postman Flows).
 */
function createBlankFlowGraph() {
  return {
    schemaVersion: 1,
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
 * Tạo Flow mẫu mặc định 3 bước cốt lõi:
 * Start -> Run Scenario -> Split Script -> ForEach -> Generate Audio Chunk -> Collect -> Display
 */
function createDefaultPodcastFlowGraph() {
  return {
    schemaVersion: 1,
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
        },
      },
      {
        id: 'split-1',
        type: FLOW_NODE_TYPES.SCRIPT_SPLIT,
        position: { x: 680, y: 150 },
        data: {
          label: '2. Chia chunks',
          charLimit: 450,
          chunkCount: 5,
          overlapLines: 0,
          regexRules: [
            { pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*', replacement: '', enabled: true },
            { pattern: '\\n\\n', replacement: '\\n', enabled: true },
            { pattern: '：', replacement: ':', enabled: true },
          ],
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
        },
      },
      {
        id: 'collect-1',
        type: FLOW_NODE_TYPES.COLLECT,
        position: { x: 1610, y: 150 },
        data: {
          label: 'Gom kết quả Audio',
        },
      },
      {
        id: 'display-1',
        type: FLOW_NODE_TYPES.DISPLAY,
        position: { x: 1920, y: 140 },
        data: {
          label: 'Kết quả Audio',
          format: 'audio',
        },
      },
    ],
    edges: [
      {
        id: 'e-start-scenario',
        source: 'start-1',
        sourceHandle: 'trigger',
        target: 'scenario-1',
        targetHandle: 'trigger',
      },
      {
        id: 'e-scenario-split',
        source: 'scenario-1',
        sourceHandle: 'script',
        target: 'split-1',
        targetHandle: 'script',
      },
      {
        id: 'e-split-foreach',
        source: 'split-1',
        sourceHandle: 'chunks',
        target: 'foreach-1',
        targetHandle: 'items',
      },
      {
        id: 'e-foreach-tts',
        source: 'foreach-1',
        sourceHandle: 'item',
        target: 'tts-1',
        targetHandle: 'chunk',
      },
      {
        id: 'e-tts-collect',
        source: 'tts-1',
        sourceHandle: 'audio',
        target: 'collect-1',
        targetHandle: 'item',
      },
      {
        id: 'e-collect-display',
        source: 'collect-1',
        sourceHandle: 'list',
        target: 'display-1',
        targetHandle: 'data',
      },
    ],
  };
}

module.exports = {
  FLOW_NODE_CATEGORIES,
  FLOW_NODE_TYPES,
  FLOW_NODE_SPECS,
  getNodeSpec,
  normalizeGraph,
  validateWorkflowGraph,
  createBlankFlowGraph,
  createDefaultPodcastFlowGraph,
};
