import type {
  BlockInputFieldSpec,
  BlockOutputFieldSchema,
  FlowNodeType,
  UnifiedFieldBinding,
  WorkflowGraph,
  WorkflowGraphEdge,
  WorkflowGraphNode,
} from '../types';
import { buildSampleFromSchemaOrJson, parseJsonLenient } from './jsonPath';

export interface BlockIoClientMeta {
  inputs: string[];
  outputs: string[];
  primaryInput: string | null;
  primaryOutput: string | null;
  inputFields: BlockInputFieldSpec[];
  outputSchema: BlockOutputFieldSchema[];
}

export const BRANCHING_OUTPUT_PORTS_CLIENT: Record<string, Set<string>> = {
  'flow.condition': new Set(['true', 'false']),
  'flow.human-review': new Set(['approved', 'rejected']),
  'flow.for-each': new Set(['item', 'done']),
  'podcast.srt-validate': new Set(['valid', 'invalid']),
};

export const BLOCK_IO_CLIENT_META: Record<FlowNodeType, BlockIoClientMeta> = {
  'flow.start': {
    inputs: [],
    outputs: ['out'],
    primaryInput: null,
    primaryOutput: 'variables',
    inputFields: [],
    outputSchema: [
      { key: 'variables', label: 'variables (Toàn bộ biến Start)', type: 'object' },
      { key: 'trigger', label: 'trigger', type: 'boolean' },
    ],
  },
  'flow.variable': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'value',
    primaryOutput: 'value',
    inputFields: [{ key: 'value', label: 'Giá trị biến (value)', valueType: 'any' }],
    outputSchema: [{ key: 'value', label: 'value (Giá trị biến)', type: 'any' }],
  },
  'flow.template': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'data',
    primaryOutput: 'text',
    inputFields: [{ key: 'data', label: 'Dữ liệu đầu vào (data)', valueType: 'any' }],
    outputSchema: [{ key: 'text', label: 'text (Văn bản sau render)', type: 'string' }],
  },
  'flow.evaluate': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'data',
    primaryOutput: 'result',
    inputFields: [{ key: 'data', label: 'Dữ liệu đầu vào (data)', valueType: 'any' }],
    outputSchema: [{ key: 'result', label: 'result (Kết quả biểu thức)', type: 'any' }],
  },
  'flow.condition': {
    inputs: ['in'],
    outputs: ['true', 'false'],
    primaryInput: 'data',
    primaryOutput: 'true',
    inputFields: [{ key: 'data', label: 'Dữ liệu kiểm tra (data)', valueType: 'any' }],
    outputSchema: [
      { key: 'true', label: 'true (Payload khi đúng)', type: 'any' },
      { key: 'false', label: 'false (Payload khi sai)', type: 'any' },
    ],
  },
  'flow.for-each': {
    inputs: ['in'],
    outputs: ['item', 'done'],
    primaryInput: 'items',
    primaryOutput: 'done',
    inputFields: [{ key: 'items', label: 'Danh sách lặp (items)', valueType: 'array' }],
    outputSchema: [
      { key: 'item', label: 'item (Phần tử hiện tại)', type: 'any' },
      { key: 'index', label: 'index (Chỉ số 0-based)', type: 'number' },
      {
        key: 'done',
        label: 'done (Tổng kết khi lặp xong)',
        type: 'object',
        children: [
          { key: 'results', label: 'results', type: 'array' },
          { key: 'total', label: 'total', type: 'number' },
          { key: 'completedCount', label: 'completedCount', type: 'number' },
          { key: 'failedCount', label: 'failedCount', type: 'number' },
        ],
      },
    ],
  },
  'flow.collect': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'item',
    primaryOutput: 'list',
    inputFields: [{ key: 'item', label: 'Mục cần gom (item)', valueType: 'any' }],
    outputSchema: [{ key: 'list', label: 'list (Mảng kết quả đã gom)', type: 'array' }],
  },
  'flow.human-review': {
    inputs: ['in'],
    outputs: ['approved', 'rejected'],
    primaryInput: 'data',
    primaryOutput: 'approved',
    inputFields: [
      { key: 'data', label: 'Dữ liệu cần duyệt (data)', valueType: 'any' },
      {
        key: 'conversationKey',
        label: 'Hội thoại đính kèm (conversationKey / URL)',
        valueType: 'string',
      },
    ],
    outputSchema: [
      { key: 'approved', label: 'approved (Dữ liệu đã duyệt)', type: 'any' },
      { key: 'rejected', label: 'rejected (Dữ liệu khi trả lại)', type: 'any' },
      { key: 'feedback', label: 'feedback (Nhận xét người duyệt)', type: 'string' },
    ],
  },
  'flow.display': {
    inputs: ['in'],
    outputs: [],
    primaryInput: 'data',
    primaryOutput: null,
    inputFields: [{ key: 'data', label: 'Dữ liệu hiển thị (data)', valueType: 'any' }],
    outputSchema: [],
  },
  'flow.notify': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'data',
    primaryOutput: 'done',
    inputFields: [{ key: 'data', label: 'Dữ liệu thông báo (data)', valueType: 'any' }],
    outputSchema: [
      {
        key: 'done',
        label: 'done (Kết quả thông báo)',
        type: 'object',
        children: [
          { key: 'notificationId', label: 'notificationId', type: 'string' },
          { key: 'delivered', label: 'delivered', type: 'boolean' },
          { key: 'hasFailures', label: 'hasFailures', type: 'boolean' },
          { key: 'data', label: 'data', type: 'any' },
        ],
      },
    ],
  },
  'flow.note': {
    inputs: [],
    outputs: [],
    primaryInput: null,
    primaryOutput: null,
    inputFields: [],
    outputSchema: [],
  },
  'flow.json-extract': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'data',
    primaryOutput: 'json',
    inputFields: [{ key: 'data', label: 'Dữ liệu JSON nguồn (data)', valueType: 'any' }],
    outputSchema: [{ key: 'json', label: 'json (Object gốc)', type: 'object' }],
  },
  'flow.file-read': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'path',
    primaryOutput: 'content',
    inputFields: [{ key: 'path', label: 'Đường dẫn tệp (path)', valueType: 'string' }],
    outputSchema: [
      { key: 'content', label: 'content (Nội dung tệp)', type: 'string' },
      { key: 'path', label: 'path (Đường dẫn tương đối)', type: 'string' },
      { key: 'fileName', label: 'fileName (Tên tệp)', type: 'string' },
      { key: 'stem', label: 'stem (Tên không đuôi)', type: 'string' },
    ],
  },
  'flow.file-write': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'content',
    primaryOutput: 'path',
    inputFields: [
      { key: 'content', label: 'Nội dung ghi (content)', valueType: 'string' },
      { key: 'path', label: 'Đường dẫn đích (path)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'path', label: 'path (Đường dẫn đã ghi)', type: 'string' },
      { key: 'fileName', label: 'fileName (Tên tệp)', type: 'string' },
      { key: 'written', label: 'written', type: 'boolean' },
      { key: 'content', label: 'content', type: 'string' },
    ],
  },
  'flow.speaker-split': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'text',
    primaryOutput: 'csv',
    inputFields: [{ key: 'text', label: 'Văn bản đầu vào (text)', valueType: 'string' }],
    outputSchema: [
      { key: 'list', label: 'list (Mảng phần tử đã tách)', type: 'array' },
      { key: 'csv', label: 'csv (Chuỗi dòng template)', type: 'string' },
    ],
  },
  'podcast.scenario': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: null,
    primaryOutput: 'script',
    inputFields: [],
    outputSchema: [
      { key: 'script', label: 'script (Kết quả kịch bản / JSON)', type: 'any' },
      { key: 'conversationKey', label: 'conversationKey', type: 'string' },
    ],
  },
  'podcast.send-prompt': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'prompt',
    primaryOutput: 'response',
    inputFields: [
      { key: 'prompt', label: 'Prompt / Nội dung (prompt)', valueType: 'string' },
      { key: 'image', label: 'Ảnh tham chiếu (image)', valueType: 'image' },
      { key: 'conversationUrl', label: 'Conversation URL / Key', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'response', label: 'response (Văn bản hoặc JSON trả về)', type: 'any' },
      { key: 'conversationUrl', label: 'conversationUrl', type: 'string' },
      { key: 'conversationKey', label: 'conversationKey', type: 'string' },
    ],
  },
  'podcast.chat-session': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'groupKey',
    primaryOutput: 'conversationKey',
    inputFields: [{ key: 'groupKey', label: 'Khóa gom nhóm (groupKey)', valueType: 'string' }],
    outputSchema: [
      { key: 'conversationKey', label: 'conversationKey (Slot phiên)', type: 'object' },
      { key: 'slotId', label: 'slotId', type: 'string' },
      { key: 'turnInTab', label: 'turnInTab', type: 'number' },
    ],
  },
  'podcast.script-split': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'script',
    primaryOutput: 'chunks',
    inputFields: [{ key: 'script', label: 'Kịch bản đầu vào (script)', valueType: 'string' }],
    outputSchema: [
      { key: 'chunks', label: 'chunks (Danh sách đoạn audio)', type: 'array' },
      { key: 'totalChunks', label: 'totalChunks (Tổng số chunk)', type: 'number' },
    ],
  },
  'podcast.subtitle-merge': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'transcript',
    primaryOutput: 'result',
    inputFields: [
      { key: 'transcript', label: 'Transcript / JSON gốc (transcript)', valueType: 'any' },
    ],
    outputSchema: [
      {
        key: 'result',
        label: 'result (JSON corrected_transcript)',
        type: 'object',
        children: [
          { key: 'corrected_transcript', label: 'corrected_transcript', type: 'array' },
        ],
      },
      { key: 'segments', label: 'segments (Mảng dòng phụ đề)', type: 'array' },
      { key: 'srt', label: 'srt (Nội dung SRT)', type: 'string' },
    ],
  },
  'podcast.json-to-srt': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'json',
    primaryOutput: 'srt',
    inputFields: [{ key: 'json', label: 'JSON phụ đề (json)', valueType: 'any' }],
    outputSchema: [{ key: 'srt', label: 'srt (Nội dung phụ đề SRT)', type: 'string' }],
  },
  'podcast.capcut-parser': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: null,
    primaryOutput: 'phraseSrt',
    inputFields: [],
    outputSchema: [
      { key: 'phraseSrt', label: 'phraseSrt (SRT cụm câu)', type: 'string' },
      { key: 'wordSrt', label: 'wordSrt (SRT từng chữ)', type: 'string' },
    ],
  },
  'podcast.srt-validate': {
    inputs: ['in'],
    outputs: ['valid', 'invalid'],
    primaryInput: 'srt',
    primaryOutput: 'valid',
    inputFields: [
      { key: 'srt', label: 'Nội dung SRT cần kiểm (srt)', valueType: 'string' },
      { key: 'refSrt', label: 'SRT gốc đối chiếu (refSrt)', valueType: 'string' },
      { key: 'filePath', label: 'Đường dẫn tệp SRT (filePath)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'valid', label: 'valid (SRT khi hợp lệ)', type: 'string' },
      { key: 'invalid', label: 'invalid (Báo cáo khi có lỗi)', type: 'object' },
      { key: 'srt', label: 'srt (SRT sau xử lý)', type: 'string' },
      { key: 'report', label: 'report (Báo cáo chi tiết)', type: 'object' },
    ],
  },
  'podcast.tts-chunk': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'chunk',
    primaryOutput: 'audio',
    inputFields: [{ key: 'chunk', label: 'Chunk hội thoại (chunk)', valueType: 'any' }],
    outputSchema: [
      {
        key: 'audio',
        label: 'audio (Asset WAV)',
        type: 'object',
        children: [
          { key: 'relativePath', label: 'relativePath', type: 'string' },
          { key: 'fileName', label: 'fileName', type: 'string' },
          { key: 'duration', label: 'duration', type: 'number' },
          { key: 'segmentId', label: 'segmentId', type: 'number' },
        ],
      },
    ],
  },
  'podcast.image-generate': {
    inputs: ['in'],
    outputs: ['out'],
    primaryInput: 'prompt',
    primaryOutput: 'image',
    inputFields: [
      { key: 'prompt', label: 'Prompt tạo ảnh (prompt)', valueType: 'string' },
      { key: 'image', label: 'Ảnh tham chiếu / sửa (image)', valueType: 'image' },
      { key: 'path', label: 'Đường dẫn lưu tệp (path)', valueType: 'string' },
      {
        key: 'conversationKey',
        label: 'Hội thoại tiếp nối (conversationKey / URL)',
        valueType: 'string',
      },
    ],
    outputSchema: [
      {
        key: 'image',
        label: 'image (Asset ảnh)',
        type: 'object',
        children: [
          { key: 'relativePath', label: 'relativePath', type: 'string' },
          { key: 'fileName', label: 'fileName', type: 'string' },
          { key: 'mimeType', label: 'mimeType', type: 'string' },
          { key: 'conversationUrl', label: 'conversationUrl', type: 'string' },
          { key: 'conversationKey', label: 'conversationKey', type: 'string' },
        ],
      },
      { key: 'path', label: 'path (Đường dẫn ảnh)', type: 'string' },
      { key: 'conversationUrl', label: 'conversationUrl', type: 'string' },
    ],
  },
};

export interface UpstreamNodeOption {
  nodeId: string;
  label: string;
  blockType: string;
  origin: 'runtime' | 'schema';
  distance: number;
  sample: Record<string, unknown>;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function synthesizeFromFieldSchemaList(
  fields: BlockOutputFieldSchema[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (Array.isArray(field.children) && field.children.length > 0) {
      out[field.key] = synthesizeFromFieldSchemaList(field.children);
    } else if (field.type === 'number') {
      out[field.key] = 0;
    } else if (field.type === 'boolean') {
      out[field.key] = false;
    } else if (field.type === 'array') {
      out[field.key] = [];
    } else if (field.type === 'object') {
      out[field.key] = {};
    } else {
      out[field.key] = `<${field.key}>`;
    }
  }
  return out;
}

/**
 * Dựng sample object chuẩn cho 1 block để UnifiedFieldPicker hiển thị cây field (ưu tiên runtimeOutput).
 */
export function buildUpstreamNodeOutputSample(node: {
  id: string;
  type: string;
  data?: Record<string, unknown>;
}): { sample: Record<string, unknown>; origin: 'runtime' | 'schema' } {
  const data = isPlainRecord(node.data) ? node.data : {};
  const meta = BLOCK_IO_CLIENT_META[node.type as FlowNodeType];
  const baseSchema = meta ? synthesizeFromFieldSchemaList(meta.outputSchema) : {};

  // Bổ sung schema động theo cấu hình node
  if (node.type === 'flow.start' && isPlainRecord(data.variables)) {
    const startVars = { ...data.variables };
    for (const [k, v] of Object.entries(startVars)) {
      baseSchema[k] = v;
    }
    baseSchema.variables = { ...startVars };
  }

  if (
    (node.type === 'podcast.scenario' || node.type === 'podcast.send-prompt') &&
    data.outputMode === 'json' &&
    typeof data.outputSchemaText === 'string' &&
    data.outputSchemaText.trim()
  ) {
    const jsonSample = buildSampleFromSchemaOrJson(data.outputSchemaText);
    if (jsonSample !== null && jsonSample !== undefined) {
      if (node.type === 'podcast.scenario') {
        baseSchema.script = jsonSample;
      } else {
        baseSchema.response = jsonSample;
      }
    }
  }

  if (node.type === 'flow.json-extract' && Array.isArray(data.extractFields)) {
    for (const field of data.extractFields) {
      const key = String((field as { key?: string })?.key || '').trim();
      if (key) {
        baseSchema[key] = `<${key}>`;
      }
    }
  }

  const rawRuntime = data.runtimeOutput;
  if (isPlainRecord(rawRuntime) && Object.keys(rawRuntime).length > 0) {
    const merged: Record<string, unknown> = { ...baseSchema };
    for (const [key, val] of Object.entries(rawRuntime)) {
      if (typeof val === 'string') {
        const parsed = parseJsonLenient(val);
        if (parsed.ok && parsed.value !== null && typeof parsed.value === 'object') {
          merged[key] = parsed.value;
          continue;
        }
      }
      merged[key] = val;
    }
    return { sample: merged, origin: 'runtime' };
  }

  return { sample: baseSchema, origin: 'schema' };
}

/**
 * Thu thập tất cả upstream nodes theo đồ thị (từ gần -> xa) + vòng lặp `__loop__` nếu nằm trong thân ForEach.
 */
export function collectUpstreamNodeOptions(
  targetNodeId: string,
  nodes: Array<{ id: string; type?: string; data?: Record<string, unknown> }>,
  edges: Array<{
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
  }>,
): UpstreamNodeOption[] {
  if (!targetNodeId) return [];

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const incomingEdgesByNode = new Map<
    string,
    Array<{ source: string; sourceHandle?: string | null }>
  >();

  for (const e of edges) {
    if (!e.source || !e.target) continue;
    const list = incomingEdgesByNode.get(e.target) || [];
    list.push({ source: e.source, sourceHandle: e.sourceHandle });
    incomingEdgesByNode.set(e.target, list);
  }

  const visited = new Set<string>([targetNodeId]);
  const queue: Array<{ id: string; distance: number }> = [];
  let insideForEachNodeId: string | null = null;

  for (const inc of incomingEdgesByNode.get(targetNodeId) || []) {
    if (!visited.has(inc.source)) {
      visited.add(inc.source);
      queue.push({ id: inc.source, distance: 1 });
    }
    const srcNode = nodeById.get(inc.source);
    if (srcNode?.type === 'flow.for-each' && inc.sourceHandle === 'item') {
      insideForEachNodeId = inc.source;
    }
  }

  const upstreamList: Array<{ id: string; distance: number }> = [];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    upstreamList.push(current);

    for (const inc of incomingEdgesByNode.get(current.id) || []) {
      const srcNode = nodeById.get(inc.source);
      if (srcNode?.type === 'flow.for-each' && inc.sourceHandle === 'item') {
        insideForEachNodeId = inc.source;
      }
      if (!visited.has(inc.source)) {
        visited.add(inc.source);
        queue.push({ id: inc.source, distance: current.distance + 1 });
      }
    }
  }

  const options: UpstreamNodeOption[] = [];

  if (insideForEachNodeId) {
    const feNode = nodeById.get(insideForEachNodeId);
    const feLabel = String(feNode?.data?.label || 'ForEach');
    options.push({
      nodeId: '__loop__',
      label: `Vòng lặp (${feLabel})`,
      blockType: 'flow.for-each',
      origin: 'schema',
      distance: 0,
      sample: {
        item: '<Phần tử hiện tại>',
        index: 0,
      },
    });
  }

  for (const item of upstreamList) {
    const node = nodeById.get(item.id);
    if (!node || !node.type || node.type === 'flow.note') continue;
    const { sample, origin } = buildUpstreamNodeOutputSample({
      id: node.id,
      type: node.type,
      data: node.data,
    });
    if (Object.keys(sample).length === 0) continue;

    const label = String(node.data?.label || node.type || node.id);
    options.push({
      nodeId: node.id,
      label,
      blockType: node.type,
      origin,
      distance: item.distance,
      sample,
    });
  }

  return options;
}

function buildMigratedRefPathClient(
  sourceNode: WorkflowGraphNode | undefined,
  rawSourceHandle: string,
  existingSubPath = '',
): string {
  const srcHandle = String(rawSourceHandle || '').trim();
  const sub = String(existingSubPath || '').trim();

  let basePath = '';
  if (
    !srcHandle ||
    srcHandle === 'output' ||
    srcHandle === 'out' ||
    srcHandle === 'trigger'
  ) {
    basePath = '';
  } else if (sourceNode?.type === 'flow.start' && srcHandle === 'variables') {
    basePath = 'variables';
  } else {
    basePath = srcHandle;
  }

  if (!basePath) return sub;
  if (!sub) return basePath;
  if (sub === basePath || sub.startsWith(`${basePath}.`) || sub.startsWith(`${basePath}[`)) {
    return sub;
  }
  return `${basePath}.${sub}`;
}

/**
 * Phiên bản client nâng cấp Graph V1 -> V2 khi mở Flow cũ trên Canvas/Preview.
 */
export function migrateGraphV1ToV2Client(rawGraph: WorkflowGraph): WorkflowGraph {
  const version = Number(rawGraph?.schemaVersion) || 1;
  if (version >= 2) {
    return rawGraph;
  }

  const nodes: WorkflowGraphNode[] = Array.isArray(rawGraph?.nodes)
    ? rawGraph.nodes.map((node) => ({
        ...node,
        data: isPlainRecord(node.data)
          ? JSON.parse(JSON.stringify(node.data))
          : {},
      }))
    : [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const rawEdges = Array.isArray(rawGraph?.edges) ? rawGraph.edges : [];
  const migratedEdges: WorkflowGraphEdge[] = [];
  const seenKey = new Set<string>();

  for (let idx = 0; idx < rawEdges.length; idx += 1) {
    const edge = rawEdges[idx];
    const sourceId = String(edge?.source || '').trim();
    const targetId = String(edge?.target || '').trim();
    const rawSourceHandle = String(edge?.sourceHandle || 'output').trim();
    const rawTargetHandle = String(edge?.targetHandle || 'input').trim();
    if (!sourceId || !targetId) continue;

    const sourceNode = nodeMap.get(sourceId);
    const targetNode = nodeMap.get(targetId);

    let newSourceHandle = 'out';
    const branchSet = sourceNode
      ? BRANCHING_OUTPUT_PORTS_CLIENT[sourceNode.type]
      : undefined;
    if (branchSet) {
      if (branchSet.has(rawSourceHandle)) {
        newSourceHandle = rawSourceHandle;
      } else if (sourceNode?.type === 'podcast.srt-validate') {
        newSourceHandle = 'valid';
      } else {
        newSourceHandle = Array.from(branchSet)[0];
      }
    }

    const newTargetHandle = 'in';

    if (targetNode) {
      if (
        targetNode.type === 'podcast.scenario' &&
        rawTargetHandle.startsWith('var:')
      ) {
        const varName = rawTargetHandle.slice(4).trim();
        if (varName) {
          const currentMap = isPlainRecord(targetNode.data.variableBindings)
            ? { ...(targetNode.data.variableBindings as Record<string, Record<string, unknown>>) }
            : {};
          const prevBinding = isPlainRecord(currentMap[varName])
            ? currentMap[varName]
            : {};
          const subPath =
            prevBinding.mode === 'json' ? String(prevBinding.path || '') : '';
          const fullPath = buildMigratedRefPathClient(
            sourceNode,
            rawSourceHandle,
            subPath,
          );
          currentMap[varName] = {
            mode: 'ref',
            nodeId: sourceId,
            path: fullPath,
          };
          targetNode.data.variableBindings = currentMap;
        }
      } else if (
        rawTargetHandle &&
        rawTargetHandle !== 'trigger' &&
        rawTargetHandle !== 'input' &&
        rawTargetHandle !== 'in'
      ) {
        const currentInputBindings = isPlainRecord(targetNode.data.inputBindings)
          ? { ...(targetNode.data.inputBindings as Record<string, Record<string, unknown>>) }
          : {};

        let subPath = '';
        if (
          targetNode.type === 'flow.variable' &&
          rawTargetHandle === 'value' &&
          isPlainRecord(targetNode.data.valueBinding) &&
          targetNode.data.valueBinding.mode === 'json'
        ) {
          subPath = String(targetNode.data.valueBinding.path || '').trim();
        }

        const fullPath = buildMigratedRefPathClient(
          sourceNode,
          rawSourceHandle,
          subPath,
        );
        currentInputBindings[rawTargetHandle] = {
          mode: 'ref',
          nodeId: sourceId,
          path: fullPath,
        };
        targetNode.data.inputBindings = currentInputBindings;

        if (
          targetNode.type === 'flow.variable' &&
          rawTargetHandle === 'value'
        ) {
          targetNode.data.valueBinding = {
            mode: 'ref',
            nodeId: sourceId,
            path: fullPath,
          };
        }
      }
    }

    const dedupKey = `${sourceId}::${newSourceHandle}::${targetId}::${newTargetHandle}`;
    if (!seenKey.has(dedupKey)) {
      seenKey.add(dedupKey);
      migratedEdges.push({
        id: String(edge?.id || `edge-${idx + 1}`).trim(),
        source: sourceId,
        sourceHandle: newSourceHandle,
        target: targetId,
        targetHandle: newTargetHandle,
      });
    }
  }

  return {
    schemaVersion: 2,
    variables: isPlainRecord(rawGraph?.variables)
      ? { ...rawGraph.variables }
      : {},
    nodes,
    edges: migratedEdges,
  };
}

/**
 * Khi người dùng kéo dây từ block nguồn -> block đích trên Graph V2,
 * tự động điền pill `inputBindings[primaryInput]` tường minh (trừ Scenario và field đã có cấu hình).
 */
export function resolveAutoBindingOnConnect(
  sourceNode: WorkflowGraphNode | undefined,
  sourceHandle: string | null | undefined,
  targetNode: WorkflowGraphNode | undefined,
): { fieldKey: string; binding: UnifiedFieldBinding } | null {
  if (!sourceNode || !targetNode) return null;
  if (targetNode.type === 'podcast.scenario') return null;

  const tgtMeta = BLOCK_IO_CLIENT_META[targetNode.type as FlowNodeType];
  const primaryField = tgtMeta?.primaryInput;
  if (!primaryField) return null;

  const targetData = isPlainRecord(targetNode.data) ? targetNode.data : {};
  const existingBindings = isPlainRecord(targetData.inputBindings)
    ? (targetData.inputBindings as Record<string, unknown>)
    : {};
  const existingField = existingBindings[primaryField];
  if (
    isPlainRecord(existingField) &&
    (existingField.mode || existingField.nodeId || existingField.variableName)
  ) {
    return null;
  }

  if (targetNode.type === 'flow.variable') {
    if (targetData.mode === 'get') return null;
    const vb = targetData.valueBinding;
    if (
      (isPlainRecord(vb) &&
        (vb.nodeId || vb.variableName || String(vb.value ?? '').trim())) ||
      String(targetData.initialValue ?? '').trim()
    ) {
      return null;
    }
  }

  const srcHandle = String(sourceHandle || 'out').trim();
  const srcMeta = BLOCK_IO_CLIENT_META[sourceNode.type as FlowNodeType];
  const branchSet = BRANCHING_OUTPUT_PORTS_CLIENT[sourceNode.type];

  let sourcePath = '';
  if (branchSet && branchSet.has(srcHandle)) {
    sourcePath = srcHandle;
  } else if (
    srcHandle &&
    srcHandle !== 'out' &&
    srcHandle !== 'output' &&
    srcHandle !== 'trigger'
  ) {
    sourcePath = srcHandle;
  } else {
    sourcePath = String(srcMeta?.primaryOutput || '').trim();
  }

  if (!sourcePath) return null;

  return {
    fieldKey: primaryField,
    binding: {
      mode: 'ref',
      nodeId: sourceNode.id,
      path: sourcePath,
    },
  };
}
