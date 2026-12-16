'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  FLOW_NODE_TYPES,
  getNodeSpec,
  validateWorkflowGraph,
} = require('./graph-schema.cjs');
const {
  getPrimaryOutputValue,
  resolveDateTimeBindingValue,
  resolveUnifiedFieldBinding,
} = require('./block-io-registry.cjs');
const {
  deepCloneJsonSafe,
  evaluateExpression,
  renderTemplate,
} = require('./safe-evaluator.cjs');
const {
  parseJsonLenient,
  resolveScenarioOutputConfig,
  validateAgainstSchemaOrSample,
  getJsonValueByPath,
} = require('./json-path.cjs');
const {
  extractTranscriptSegments,
  mergeSubtitleSegments,
  formatSegmentsAsSrt,
  convertJsonTranscriptToSrt,
} = require('./subtitle-merger.cjs');
const { splitTextBySpeaker } = require('./speaker-splitter.cjs');
const { parseCapCutDraft } = require('./capcut-parser.cjs');
const { validateSrt, applySrtRefFix } = require('./srt-validator.cjs');
const {
  DEFAULT_PRE_ROLL_SEC,
  DEFAULT_POST_ROLL_SEC,
  clampSeconds,
  parseTimestampReviewInput,
  summarizeTimestampReviewItems,
  buildTimestampReviewOutput,
  resolveAudioPathCandidate,
} = require('./timestamp-review.cjs');
const { ProjectFileService } = require('../project-file-service.cjs');
const { createId } = require('../durable-execution-store.cjs');
const {
  resolveProjectTextConfig,
  extractTextProviderFromModel,
  normalizeReasoningOrEmpty,
} = require('../project-text-model.cjs');

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractSrtTextCandidate(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') return raw;
  if (isPlainObject(raw)) {
    const candidate =
      raw.srt ??
      raw.phraseSrt ??
      raw.wordSrt ??
      raw.content ??
      raw.script ??
      raw.text;
    if (typeof candidate === 'string') return candidate;
  }
  return String(raw);
}

function extractFilePathCandidate(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'string') return raw.trim();
  if (isPlainObject(raw)) {
    const candidate = raw.relativePath ?? raw.path ?? raw.filePath;
    if (typeof candidate === 'string') return candidate.trim();
  }
  return '';
}

function extractPromptCandidate(raw) {
  if (raw === undefined || raw === null || raw === true || raw === false) {
    return '';
  }
  if (typeof raw === 'string') return raw.trim();
  if (isPlainObject(raw)) {
    const candidate =
      raw.prompt ??
      raw.revisedPrompt ??
      raw.response ??
      raw.script ??
      raw.text ??
      raw.content ??
      raw.output_text ??
      raw.value;
    if (typeof candidate === 'string') return candidate.trim();
  }
  return '';
}

function extractReferenceImagePaths(raw, out = []) {
  if (raw === undefined || raw === null || raw === false) return out;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      extractReferenceImagePaths(entry, out);
    }
    return out;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed) out.push(trimmed);
    return out;
  }
  if (isPlainObject(raw)) {
    if (raw.image && typeof raw.image === 'object') {
      extractReferenceImagePaths(raw.image, out);
    } else if (raw.asset && typeof raw.asset === 'object') {
      extractReferenceImagePaths(raw.asset, out);
    } else {
      const candidate =
        raw.relativePath ?? raw.path ?? raw.filePath ?? raw.dataUrl;
      if (typeof candidate === 'string' && candidate.trim()) {
        out.push(candidate.trim());
      }
    }
  }
  return out;
}

function resolveSrtValidateDisplayLabel({ filePath, scope, fallbackLabel }) {
  if (filePath) {
    return path.basename(filePath);
  }
  if (scope && scope.item !== undefined && scope.item !== null) {
    const item = scope.item;
    let rawLabel = '';
    if (isPlainObject(item)) {
      rawLabel = String(
        item.name ??
          item.language ??
          item.label ??
          item.title ??
          item.code ??
          '',
      ).trim();
    } else if (typeof item === 'string' || typeof item === 'number') {
      rawLabel = String(item).trim();
    }
    if (rawLabel) {
      return rawLabel.length > 60 ? `${rawLabel.slice(0, 57)}...` : rawLabel;
    }
    if (Number.isInteger(scope.index)) {
      return `Mục #${scope.index + 1}`;
    }
  }
  return fallbackLabel || 'Validate SRT';
}

function summarizePreview(value, depth = 0) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') {
    return value.length > 280 ? `${value.slice(0, 280)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (depth >= 2) {
    return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
  }
  if (Array.isArray(value)) {
    const sliced = value.slice(0, 12).map((item) => summarizePreview(item, depth + 1));
    if (value.length > 12) {
      sliced.push(`… (+${value.length - 12} items)`);
    }
    return sliced;
  }
  if (typeof value === 'object') {
    const out = {};
    const entries = Object.entries(value).slice(0, 20);
    for (const [k, v] of entries) {
      out[k] = summarizePreview(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function extractTextSnippet(value, maxLen = 400) {
  if (value === null || value === undefined) return '';
  let candidate = '';
  if (typeof value === 'string') {
    candidate = value;
  } else if (typeof value === 'object') {
    candidate = String(
      value.result?.normalizedTranscript ||
        value.normalizedTranscript ||
        value.response ||
        value.script ||
        value.text ||
        value.content ||
        value.output_text ||
        (typeof value.result === 'string' ? value.result : '') ||
        '',
    );
  }
  const clean = candidate.trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

function extractForEachBaseSuffix(executionId, explicitBaseSuffix) {
  if (typeof explicitBaseSuffix === 'string') return explicitBaseSuffix;
  const match = /:v(\d+)$/.exec(String(executionId || ''));
  const visitNum = match ? Number(match[1]) : 1;
  return Number.isInteger(visitNum) && visitNum > 1 ? `:v${visitNum}` : '';
}

function normalizeForEachItems(rawItems, inputFormat = 'auto') {
  if (Array.isArray(rawItems)) {
    return rawItems;
  }

  if (rawItems === null || rawItems === undefined) {
    return [];
  }

  if (typeof rawItems !== 'string') {
    return [];
  }

  const format = String(inputFormat || 'auto').trim().toLowerCase();
  if (format === 'array') {
    const trimmed = rawItems.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  if (format === 'comma') {
    return rawItems
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  if (format === 'newline') {
    return rawItems
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  // 'auto': ưu tiên JSON Array nếu bắt đầu bằng '[', sau đó tự tách dấu ',' hoặc '\n'
  const trimmed = rawItems.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fallback sang tách chuỗi bên dưới
    }
  }
  if (trimmed.includes(',')) {
    return trimmed
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  if (trimmed.includes('\n')) {
    return trimmed
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return [trimmed];
}

function buildForEachDonePayload(feState) {
  const iterationItems = feState.iterationItems || [];
  const errors = iterationItems
    .filter((it) => it.status === 'failed')
    .map((it) => ({
      index: it.index,
      status: 'failed',
      message: it.error?.message || 'Lỗi',
    }));
  return {
    errors,
    completedCount: iterationItems.filter((it) => it.status === 'completed').length,
    totalCount: (feState.items || []).length,
  };
}

function buildInitialIterationItem(index, item) {
  return {
    index,
    status: 'pending',
    retryCount: 0,
    inputPreview: summarizePreview(item),
    textPreview: extractTextSnippet(item),
    outputPreview: null,
    asset: null,
    audioPath: null,
    duration: null,
    error: null,
    updatedAt: new Date().toISOString(),
  };
}

function extractIterationOutputInfo(item, output) {
  const rawAsset =
    output && typeof output === 'object'
      ? output.image || output.audio || output.asset
      : null;
  const asset =
    rawAsset && typeof rawAsset === 'object'
      ? deepCloneJsonSafe(rawAsset)
      : null;
  const audioPath =
    asset?.path ||
    (output && typeof output === 'object' ? output.audioPath : null) ||
    null;
  const duration =
    asset?.duration ??
    (output && typeof output === 'object' ? output.duration : null) ??
    null;
  const textPreview = extractTextSnippet(output) || extractTextSnippet(item);
  const fullText =
    extractTextSnippet(output, 250000) || extractTextSnippet(item, 250000);
  const rawSpeakerMap =
    output && typeof output === 'object'
      ? output.result?.speakerMap || output.speakerMap || null
      : null;
  const speakerMap = rawSpeakerMap ? deepCloneJsonSafe(rawSpeakerMap) : null;
  return {
    asset,
    audioPath,
    duration,
    speakerMap,
    textPreview,
    fullText,
    outputPreview: summarizePreview(output),
  };
}

function isGeminiConversationUrlString(rawValue) {
  return (
    typeof rawValue === 'string' &&
    /^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?app\/[a-zA-Z0-9_-]+/i.test(
      rawValue.trim(),
    )
  );
}

function isConversationUrlString(rawValue) {
  return (
    typeof rawValue === 'string' &&
    /^https?:\/\/\S+$/i.test(rawValue.trim())
  );
}

function isImageAssetCandidate(value) {
  return (
    isPlainObject(value) &&
    typeof value.kind === 'string' &&
    value.kind.toLowerCase().startsWith('image/') &&
    typeof value.relativePath === 'string' &&
    value.relativePath.trim().length > 0
  );
}

function extractReviewImageAssets(rawValue) {
  const results = [];
  const seen = new Set();

  const walk = (value, depth = 0) => {
    if (depth > 4 || value === null || value === undefined) return;
    if (isImageAssetCandidate(value)) {
      const rel = value.relativePath.trim();
      if (!seen.has(rel)) {
        seen.add(rel);
        results.push(deepCloneJsonSafe(value));
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, depth + 1);
      }
      return;
    }
    if (isPlainObject(value)) {
      for (const key of ['image', 'asset', 'data', 'items', 'approved']) {
        if (key in value) {
          walk(value[key], depth + 1);
        }
      }
    }
  };

  walk(rawValue, 0);
  return results;
}

function replaceImageAssetInReviewData(rawValue, targetRelativePath, replacementAsset, depth = 0) {
  if (depth > 4 || rawValue === null || rawValue === undefined) {
    return rawValue;
  }
  const cleanTarget = String(targetRelativePath || '').trim();
  if (isImageAssetCandidate(rawValue)) {
    if (!cleanTarget || rawValue.relativePath.trim() === cleanTarget) {
      return deepCloneJsonSafe(replacementAsset);
    }
    return rawValue;
  }
  if (Array.isArray(rawValue)) {
    let changed = false;
    const next = rawValue.map((item) => {
      const updated = replaceImageAssetInReviewData(
        item,
        cleanTarget,
        replacementAsset,
        depth + 1,
      );
      if (updated !== item) changed = true;
      return updated;
    });
    return changed ? next : rawValue;
  }
  if (isPlainObject(rawValue)) {
    let changed = false;
    const clone = { ...rawValue };
    for (const key of ['image', 'asset', 'data', 'items', 'approved']) {
      if (key in clone) {
        const updated = replaceImageAssetInReviewData(
          clone[key],
          cleanTarget,
          replacementAsset,
          depth + 1,
        );
        if (updated !== clone[key]) {
          clone[key] = updated;
          changed = true;
        }
      }
    }
    return changed ? clone : rawValue;
  }
  return rawValue;
}

function buildInitialReviewImageRevisions(rawData) {
  const assets = extractReviewImageAssets(rawData);
  const now = new Date().toISOString();
  return assets.map((asset, index) => ({
    id: `orig_${index + 1}`,
    isOriginal: true,
    prompt:
      typeof asset.revisedPrompt === 'string' && asset.revisedPrompt.trim()
        ? asset.revisedPrompt.trim()
        : null,
    model: asset.model || null,
    aspectRatio: asset.aspectRatio || null,
    mode: asset.mode || null,
    attachedReference: false,
    targetSlotRelativePath: asset.relativePath,
    conversationId: asset.conversationId || null,
    conversationUrl: asset.conversationUrl || null,
    asset: deepCloneJsonSafe(asset),
    createdAt: now,
  }));
}

function stripVersionSuffixFromRelativePath(rawRelativePath) {
  const clean = String(rawRelativePath || '').trim();
  if (!clean) return '';
  const parsed = path.posix.parse(clean);
  const baseWithoutVersion = parsed.name.replace(/_v\d+$/i, '');
  return path.posix.join(parsed.dir, `${baseWithoutVersion}${parsed.ext}`);
}

function serializeRuntimeState(runtimeState) {
  return {
    variables: runtimeState.variables,
    nodeOutputs: runtimeState.nodeOutputs,
    displayOutputs: runtimeState.displayOutputs,
    visitCounts: runtimeState.visitCounts,
    queue: Array.isArray(runtimeState.queue) ? [...runtimeState.queue] : [],
    waitingNodeId: runtimeState.waitingNodeId || null,
    forEachStates: runtimeState.forEachStates || {},
    sessionCounters: runtimeState.sessionCounters || {},
    sessionSlots: runtimeState.sessionSlots || {},
    retryBaselineCounts: runtimeState.retryBaselineCounts || {},
  };
}

function buildAdjacency(graph) {
  const incoming = new Map();
  const outgoing = new Map();

  for (const node of graph.nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }

  for (const edge of graph.edges) {
    incoming.get(edge.target)?.push(edge);
    outgoing.get(edge.source)?.push(edge);
  }

  return { incoming, outgoing };
}

function collectSubgraphNodes(startEdges, outgoing, { nodeMap = null, stopTypes = null } = {}) {
  const visited = new Set();
  const queue = startEdges.map((edge) => edge.target);

  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (!nodeId || visited.has(nodeId)) continue;
    const nodeType = nodeMap?.get(nodeId)?.type;
    if (stopTypes && nodeType && stopTypes.has(nodeType)) {
      continue;
    }
    visited.add(nodeId);

    const nextEdges = outgoing.get(nodeId) || [];
    for (const edge of nextEdges) {
      if (!visited.has(edge.target)) {
        queue.push(edge.target);
      }
    }
  }

  return visited;
}

function collectForEachSubgraphs(graph, outgoing) {
  const nodeMap = new Map((graph.nodes || []).map((n) => [n.id, n]));
  const stopTypes = new Set([FLOW_NODE_TYPES.COLLECT]);
  const bodyByForEach = new Map();
  const collectEdgesByForEach = new Map();
  const allBodyNodeIds = new Set();

  for (const node of graph.nodes || []) {
    if (node.type !== FLOW_NODE_TYPES.FOR_EACH) continue;
    const loopEdges = (outgoing.get(node.id) || []).filter(
      (edge) => edge.sourceHandle === 'item',
    );
    const bodyNodes = collectSubgraphNodes(loopEdges, outgoing, {
      nodeMap,
      stopTypes,
    });
    bodyByForEach.set(node.id, bodyNodes);
    for (const id of bodyNodes) {
      allBodyNodeIds.add(id);
    }

    const collectMap = new Map();
    const candidateEdges = [
      ...loopEdges,
      ...Array.from(bodyNodes).flatMap((bodyId) => outgoing.get(bodyId) || []),
    ];
    for (const edge of candidateEdges) {
      const targetNode = nodeMap.get(edge.target);
      if (targetNode?.type !== FLOW_NODE_TYPES.COLLECT) continue;
      if (!collectMap.has(edge.target)) {
        collectMap.set(edge.target, []);
      }
      collectMap.get(edge.target).push(edge);
    }
    collectEdgesByForEach.set(node.id, collectMap);
  }

  return { bodyByForEach, collectEdgesByForEach, allBodyNodeIds };
}

function hasPendingUpstreamInQueue(targetNodeIds, currentId, queue, incoming, ignoredSet) {
  if (!Array.isArray(queue) || queue.length === 0) return false;
  const queuedSet = new Set(queue);
  const visited = new Set();
  const stack = [...targetNodeIds];

  while (stack.length > 0) {
    const cursor = stack.pop();
    if (!cursor || visited.has(cursor)) continue;
    visited.add(cursor);

    for (const edge of incoming.get(cursor) || []) {
      const src = edge.source;
      if (!src || src === currentId) continue;
      if (queuedSet.has(src)) {
        return true;
      }
      if (!ignoredSet.has(src) && !visited.has(src)) {
        stack.push(src);
      }
    }
  }

  return false;
}

class GraphWorkflowEngine {
  /**
   * Runtime Engine cho JSON Graph Workflow:
   * - Hỗ trợ 3 bước Podcast cốt lõi (Scenario, Split Script, TTS Chunk)
   * - Hỗ trợ các block lập trình tổng quát (Start, Variable, Template, Evaluate, Condition, ForEach, Human Review, Display)
   * - Quản lý bền vững qua DurableTaskRunner, DurableExecutionStore và AutomationExecutionGuard.
   */
  constructor({
    store,
    taskRunner,
    executionGuard = null,
    scenarioLibraryService = null,
    speechService = null,
    projectFileService = null,
    projectManager = null,
    webGatewayService = null,
    capcutDraftService = null,
    conversationService = null,
    notificationService = null,
    eventBus = null,
    logger = console,
    maxNodeVisits = 100,
  }) {
    if (!store || !taskRunner) {
      throw new Error(
        'GraphWorkflowEngine cần DurableExecutionStore và DurableTaskRunner.',
      );
    }

    this.store = store;
    this.taskRunner = taskRunner;
    this.executionGuard = executionGuard;
    this.scenarioLibraryService = scenarioLibraryService;
    this.speechService = speechService;
    this.projectFileService = projectFileService || new ProjectFileService(null);
    this.projectManager = projectManager;
    this.webGatewayService = webGatewayService;
    this.capcutDraftService = capcutDraftService;
    this.conversationService = conversationService;
    this.notificationService = notificationService;
    this.eventBus = eventBus;
    this.logger = logger;
    this.maxNodeVisits = Math.max(10, Number(maxNodeVisits) || 100);

    // Map<instanceId, { abortController, lease, completionPromise }>
    this.activeRuns = new Map();
    // Map<string, Promise<unknown>> để tuần tự hoá truy cập cùng 1 Chat Session slot khi concurrency > 1
    this.sessionSlotLocks = new Map();
  }

  /**
   * Đọc nội dung văn bản cho các binding `mode: 'file'` trước khi đưa trực tiếp vào prompt LLM.
   * Hỗ trợ cả đường dẫn tương đối trong dự án lẫn đường dẫn tuyệt đối ngoài dự án.
   */
  readBindingTextFileContent(rawPath, projectContext) {
    const trimmedPath = String(rawPath ?? '').trim();
    if (!trimmedPath) {
      return '';
    }
    const fileData = this.projectFileService.readTextFile(
      trimmedPath,
      projectContext,
      { allowExternalAbsolute: true },
    );
    return String(fileData?.content ?? '');
  }

  isConversationInUseByRunningWorkflow(projectId, conversationUid = null, gatewayKey = null) {
    for (const [instanceId, entry] of this.activeRuns.entries()) {
      if (entry?.projectContext?.projectId !== projectId) continue;
      const instance = this.store.getWorkflowInstance(instanceId);
      if (!instance || instance.status !== 'running') continue;

      const nodeStates = this.store.listWorkflowActivityStates(instanceId) || [];
      for (const act of nodeStates) {
        if (act.status !== 'running') continue;
        if (
          act.type !== FLOW_NODE_TYPES.SCENARIO &&
          act.type !== FLOW_NODE_TYPES.SEND_PROMPT
        ) {
          continue;
        }
        const metaKey = act.metadata?.conversationKey || act.progress?.conversationKey || null;
        const metaUid = act.metadata?.conversationUid || null;
        if (
          (conversationUid && metaUid && metaUid === conversationUid) ||
          (gatewayKey && metaKey && metaKey === gatewayKey)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  async withSessionSlotLock(lockKey, operation) {
    const prev = this.sessionSlotLocks.get(lockKey) || Promise.resolve();
    let releaseCurrent;
    const nextGate = new Promise((resolve) => {
      releaseCurrent = resolve;
    });
    const chained = prev.then(() => nextGate);
    this.sessionSlotLocks.set(lockKey, chained);

    try {
      await prev;
      return await operation();
    } finally {
      releaseCurrent();
      if (this.sessionSlotLocks.get(lockKey) === chained) {
        this.sessionSlotLocks.delete(lockKey);
      }
    }
  }

  emitEvent(type, { projectId, entityId, revision = null, origin = 'system', actorId = 'engine', payload }) {
    this.eventBus?.emit?.({
      type,
      projectId,
      entityId,
      revision,
      origin,
      actorId,
      payload,
    });
  }

  createAudioRunDirectory(projectContext) {
    if (this.speechService?.createNextChunkRunDirectory) {
      return this.speechService.createNextChunkRunDirectory(projectContext).chunkDirectory;
    }

    const chunksRoot = path.join(projectContext.projectDirectory, 'audio', 'chunks');
    fs.mkdirSync(chunksRoot, { recursive: true });
    const chunkDir = path.join(chunksRoot, `chunk_${Date.now()}`);
    fs.mkdirSync(chunkDir, { recursive: true });
    return chunkDir;
  }

  resolveProfile(nodeData = {}) {
    const explicitProfileName = String(nodeData.profileName || '').trim();

    if (explicitProfileName) {
      if (this.speechService?.resolveProfileFallback) {
        return this.speechService.resolveProfileFallback({
          profileName: explicitProfileName,
        });
      }
      return { profileName: explicitProfileName };
    }

    if (
      isPlainObject(nodeData.profile) &&
      (nodeData.profile.InputValue1 || nodeData.profile.Voice1)
    ) {
      return nodeData.profile;
    }

    if (this.speechService?.resolveProfileFallback) {
      return this.speechService.resolveProfileFallback({});
    }

    return {};
  }

  resolveScenario(nodeData = {}, inputs = {}) {
    if (isPlainObject(inputs.scenario)) {
      return inputs.scenario;
    }
    if (isPlainObject(nodeData.scenarioSnapshot)) {
      return nodeData.scenarioSnapshot;
    }

    const scenarioId = String(nodeData.scenarioId || '').trim();
    if (!scenarioId) {
      throw new Error(
        `Block "${nodeData.label || 'Run Scenario'}" chưa chọn kịch bản (scenarioId).`,
      );
    }

    if (!this.scenarioLibraryService?.getScenario) {
      throw new Error('ScenarioLibraryService chưa sẵn sàng để nạp kịch bản.');
    }

    return this.scenarioLibraryService.getScenario(scenarioId);
  }

  resolveNodeInputs(
    nodeId,
    incoming,
    runtimeState,
    localOutputs = null,
    scope = {},
    nodeMap = null,
  ) {
    const resolved = {};
    const isV2Graph = Number(runtimeState.graph?.schemaVersion) >= 2;
    const targetNode =
      nodeMap?.get?.(nodeId) ||
      (runtimeState.graph?.nodes || []).find((n) => n.id === nodeId) ||
      null;
    const effectiveNodeMap =
      nodeMap ||
      new Map((runtimeState.graph?.nodes || []).map((n) => [n.id, n]));
    const edges = incoming.get(nodeId) || [];

    for (const edge of edges) {
      const sourceOutput =
        (localOutputs && localOutputs[edge.source]) ||
        runtimeState.nodeOutputs[edge.source];

      if (!sourceOutput || typeof sourceOutput !== 'object') {
        continue;
      }

      if (edge.targetHandle && edge.targetHandle !== 'in') {
        if (Object.prototype.hasOwnProperty.call(sourceOutput, edge.sourceHandle)) {
          resolved[edge.targetHandle] = sourceOutput[edge.sourceHandle];
        }
        continue;
      }

      // Chuẩn V2 tường minh: dây nối vào `in` chỉ quyết định thứ tự thực thi,
      // không tự lấy ngầm dữ liệu vào input fields (user cấu hình qua inputBindings).
      resolved.trigger = true;
    }

    // Giải dữ liệu đầu vào tường minh từ inputBindings
    const inputBindings = isPlainObject(targetNode?.data?.inputBindings)
      ? targetNode.data.inputBindings
      : null;
    if (inputBindings) {
      for (const [fieldKey, binding] of Object.entries(inputBindings)) {
        const bound = resolveUnifiedFieldBinding(binding, {
          runtimeState,
          localOutputs,
          scope,
          nodeMap: effectiveNodeMap,
          fallbackValue:
            resolved[fieldKey] !== undefined
              ? resolved[fieldKey]
              : isV2Graph
                ? undefined
                : resolved.in,
        });
        if (bound.handled) {
          resolved[fieldKey] = bound.value;
        }
      }
    }

    return resolved;
  }

  updateNodeState(
    {
      instanceId,
      projectId,
      node,
      executionId,
      status,
      progress = undefined,
      output = undefined,
      error = undefined,
      metadata = {},
    },
  ) {
    const spec = getNodeSpec(node.type);
    const record = this.store.upsertWorkflowActivityState({
      instanceId,
      activityId: node.id,
      executionId: executionId || `${instanceId}:${node.id}`,
      type: node.type,
      name: String(node.data?.label || spec?.label || node.id),
      taskType: spec?.taskType || null,
      status,
      progress,
      output,
      error,
      metadata,
    });

    this.emitEvent('workflow.node.updated', {
      projectId,
      entityId: instanceId,
      payload: {
        instanceId,
        nodeId: node.id,
        executionId: record.executionId,
        status,
        progress,
        output,
        error,
      },
    });

    return record;
  }

  persistSnapshot(instanceId, definitionId, definitionVersion, runtimeState) {
    if (!definitionId || !definitionVersion) return null;
    try {
      return this.store.createWorkflowSnapshot({
        instanceId,
        definitionId,
        definitionVersion,
        engineState: {
          queue: runtimeState.queue,
          visitCounts: runtimeState.visitCounts,
          waitingNodeId: runtimeState.waitingNodeId || null,
        },
        workflowState: {
          variables: runtimeState.variables,
          nodeOutputs: runtimeState.nodeOutputs,
          displayOutputs: runtimeState.displayOutputs,
        },
      });
    } catch (error) {
      this.logger?.warn?.(
        `[GraphWorkflowEngine] Không thể lưu snapshot cho ${instanceId}: ${error.message}`,
      );
      return null;
    }
  }

  acquireGuard(projectContext, instanceId) {
    if (!this.executionGuard) return null;
    return this.executionGuard.acquire({
      projectId: projectContext.projectId,
      projectDirectory: projectContext.projectDirectory,
      kind: `workflow-graph:${instanceId}`,
    });
  }

  releaseRunLease(instanceId) {
    const active = this.activeRuns.get(instanceId);
    if (!active) return;
    if (active.lease && this.executionGuard) {
      this.executionGuard.release(active.lease);
      active.lease = null;
    }
  }

  /**
   * Bắt đầu thực thi một JSON Graph Workflow mới cho Project.
   */
  async start({
    projectContext,
    graph,
    projectFlowId = null,
    flowName = null,
    definitionId = null,
    definitionVersion = null,
    inputVariables = {},
    actor = 'user-ui',
    origin = 'ui',
    awaitCompletion = false,
  }) {
    if (!projectContext?.projectId || !projectContext?.projectDirectory) {
      throw new Error('Workflow cần projectContext (projectId, projectDirectory).');
    }

    const validation = validateWorkflowGraph(graph, {
      taskExecutorRegistry: this.taskRunner.registry,
      strictCompile: true,
    });
    if (!validation.valid) {
      throw new Error(`Workflow Graph không hợp lệ: ${validation.errors.join('; ')}`);
    }

    const normalizedGraph = validation.graph;
    const existingActive = this.store.getActiveWorkflowInstanceByProject(
      projectContext.projectId,
    );
    if (existingActive) {
      throw new Error(
        `Project "${projectContext.projectId}" đang có workflow "${existingActive.instanceId}" ở trạng thái "${existingActive.status}".`,
      );
    }

    const instanceId = createId('wf');
    const lease = this.acquireGuard(projectContext, instanceId);
    const abortController = new AbortController();

    const startNode = normalizedGraph.nodes.find(
      (node) => node.type === FLOW_NODE_TYPES.START,
    );
    const mergedVariables = {
      ...(normalizedGraph.variables || {}),
      ...(startNode?.data?.variables || {}),
      ...(isPlainObject(inputVariables) ? inputVariables : {}),
    };

    const runtimeState = {
      graph: normalizedGraph,
      variables: mergedVariables,
      nodeOutputs: {},
      displayOutputs: {},
      visitCounts: {},
      forEachStates: {},
      sessionCounters: {},
      sessionSlots: {},
      queue: [startNode.id],
      waitingNodeId: null,
      audioRunDirectory: null,
    };

    try {
      this.store.transaction(() => {
        this.store.createWorkflowInstance({
          instanceId,
          projectId: projectContext.projectId,
          projectDirectory: projectContext.projectDirectory,
          projectFlowId: projectFlowId || null,
          definitionId,
          definitionVersion,
          status: 'running',
          metadata: {
            engine: 'json-graph-v1',
            actor,
            origin,
            projectFlowId: projectFlowId || null,
            flowName: flowName || null,
            graph: normalizedGraph,
            variables: mergedVariables,
          },
        });
      });
    } catch (error) {
      if (lease && this.executionGuard) {
        this.executionGuard.release(lease);
      }
      throw error;
    }

    this.emitEvent('workflow.instance.created', {
      projectId: projectContext.projectId,
      entityId: instanceId,
      origin,
      actorId: actor,
      payload: {
        instanceId,
        projectFlowId: projectFlowId || null,
        status: 'running',
      },
    });

    const runEntry = {
      abortController,
      lease,
      runtimeState,
      projectContext,
      definitionId,
      definitionVersion,
      completionPromise: null,
    };
    this.activeRuns.set(instanceId, runEntry);

    const completionPromise = this.driveExecution(instanceId).catch((error) => {
      this.logger?.error?.(
        `[GraphWorkflowEngine] Lỗi thực thi instance ${instanceId}:`,
        error,
      );
    });
    runEntry.completionPromise = completionPromise;

    if (awaitCompletion) {
      await completionPromise;
    }

    return this.getInstanceState(instanceId);
  }

  async driveExecution(instanceId) {
    const runEntry = this.activeRuns.get(instanceId);
    if (!runEntry) return null;

    const {
      abortController,
      runtimeState,
      projectContext,
      definitionId,
      definitionVersion,
    } = runEntry;
    const { graph } = runtimeState;
    const nodeMap = new Map(graph.nodes.map((node) => [node.id, node]));
    const { incoming, outgoing } = buildAdjacency(graph);
    const { bodyByForEach, collectEdgesByForEach, allBodyNodeIds } =
      collectForEachSubgraphs(graph, outgoing);
    const deferCounts = new Map();
    const runVisitCounts = new Map();

    try {
      while (runtimeState.queue.length > 0) {
        if (abortController.signal.aborted) {
          throw new Error('Workflow đã bị hủy bởi người dùng.');
        }

        const nodeId = runtimeState.queue.shift();
        const node = nodeMap.get(nodeId);
        if (!node) continue;

        if (runtimeState.queue.length > 0) {
          const watchTargets =
            node.type === FLOW_NODE_TYPES.FOR_EACH
              ? [node.id, ...(bodyByForEach.get(node.id) || new Set())]
              : [node.id];
          const deferredSoFar = deferCounts.get(node.id) || 0;
          if (
            deferredSoFar < runtimeState.queue.length + 5 &&
            hasPendingUpstreamInQueue(
              watchTargets,
              node.id,
              runtimeState.queue,
              incoming,
              allBodyNodeIds,
            )
          ) {
            deferCounts.set(node.id, deferredSoFar + 1);
            runtimeState.queue.push(nodeId);
            continue;
          }
        }

        const visitCount = (runtimeState.visitCounts[nodeId] || 0) + 1;
        const runVisitCount = (runVisitCounts.get(nodeId) || 0) + 1;
        if (runVisitCount > this.maxNodeVisits) {
          throw new Error(
            `Block "${node.data?.label || node.id}" vượt quá giới hạn lặp (${this.maxNodeVisits} lần).`,
          );
        }
        runVisitCounts.set(nodeId, runVisitCount);
        runtimeState.visitCounts[nodeId] = visitCount;

        const inputs = this.resolveNodeInputs(
          node.id,
          incoming,
          runtimeState,
          null,
          {},
          nodeMap,
        );
        const execKey = `${instanceId}:${node.id}:v${visitCount}`;

        const outcome = await this.executeSingleNode({
          instanceId,
          projectContext,
          node,
          inputs,
          runtimeState,
          outgoing,
          incoming,
          collectEdgesByForEach,
          executionId: execKey,
          signal: abortController.signal,
          nodeMap,
        });

        if (outcome.waiting) {
          runtimeState.waitingNodeId = node.id;
          this.store.transaction(() => {
            this.store.updateWorkflowInstanceStatus(instanceId, 'waiting', {
              metadata: {
                ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
                runtimeState: serializeRuntimeState(runtimeState),
              },
            });
            this.store.replaceWaitingActivities(instanceId, [
              {
                activityId: node.id,
                executionId: execKey,
                type: node.type,
                name: String(
                  node.data?.label ||
                    (node.type === FLOW_NODE_TYPES.TIMESTAMP_REVIEW
                      ? 'Timestamp Review'
                      : 'Human Review'),
                ),
                state: 'waiting',
                metadata: {
                  title:
                    node.data?.title ||
                    node.data?.label ||
                    (node.type === FLOW_NODE_TYPES.TIMESTAMP_REVIEW
                      ? 'Review nhanh các mốc timestamp'
                      : 'Duyệt nội dung'),
                  instructions: node.data?.instructions || '',
                  allowEdit: node.data?.allowEdit !== false,
                  data: inputs.data ?? null,
                  conversationKey: outcome.waitingContext?.conversationKey || null,
                  conversationUid: outcome.waitingContext?.conversationUid || null,
                  conversationId: outcome.waitingContext?.conversationId || null,
                  conversationUrl: outcome.waitingContext?.conversationUrl || null,
                  imageRevisions: outcome.waitingContext?.imageRevisions || undefined,
                  hasConversation: Boolean(outcome.waitingContext?.hasConversation),
                  timestampReview: outcome.waitingContext?.timestampReview || undefined,
                },
              },
            ]);
            this.persistSnapshot(
              instanceId,
              definitionId,
              definitionVersion,
              runtimeState,
            );
          });

          // Khi tạm dừng chờ người dùng duyệt, giải phóng AutomationExecutionGuard
          // để ứng dụng không bị khóa chuyển/đóng project.
          this.releaseRunLease(instanceId);

          this.emitEvent('workflow.task.waiting', {
            projectId: projectContext.projectId,
            entityId: instanceId,
            payload: {
              instanceId,
              nodeId: node.id,
              executionId: execKey,
            },
          });

          return this.getInstanceState(instanceId);
        }

        runtimeState.nodeOutputs[node.id] = outcome.outputs;

        const activePorts = outcome.activePorts || Object.keys(outcome.outputs);
        const nextEdges = (outgoing.get(node.id) || []).filter(
          (edge) =>
            !edge.sourceHandle ||
            activePorts.includes(edge.sourceHandle) ||
            edge.sourceHandle === 'out' ||
            edge.sourceHandle === 'output',
        );

        for (const edge of nextEdges) {
          if (allBodyNodeIds.has(edge.target)) {
            continue;
          }
          if (!runtimeState.queue.includes(edge.target)) {
            runtimeState.queue.push(edge.target);
          }
        }

        if (Array.isArray(outcome.extraQueueTargets)) {
          for (const extraTargetId of outcome.extraQueueTargets) {
            if (!extraTargetId || allBodyNodeIds.has(extraTargetId)) continue;
            if (!runtimeState.queue.includes(extraTargetId)) {
              runtimeState.queue.push(extraTargetId);
            }
          }
        }

        this.persistSnapshot(
          instanceId,
          definitionId,
          definitionVersion,
          runtimeState,
        );
      }

      this.store.updateWorkflowInstanceStatus(instanceId, 'completed', {
        ended: true,
        metadata: {
          ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
          runtimeState: serializeRuntimeState(runtimeState),
        },
      });

      this.emitEvent('execution.completed', {
        projectId: projectContext.projectId,
        entityId: instanceId,
        payload: {
          instanceId,
          status: 'completed',
          displayOutputs: runtimeState.displayOutputs,
        },
      });
    } catch (error) {
      const isCancelled =
        abortController.signal.aborted ||
        error?.category === 'cancellation' ||
        error?.code === 'TASK_CANCELLED' ||
        String(error?.message || '').toLowerCase().includes('hủy');
      const terminalStatus = isCancelled ? 'cancelled' : 'failed';

      this.store.updateWorkflowInstanceStatus(instanceId, terminalStatus, {
        ended: true,
        error: {
          message: error.message || 'Workflow thất bại.',
          code: error.code || (isCancelled ? 'WORKFLOW_CANCELLED' : 'WORKFLOW_FAILED'),
        },
        metadata: {
          ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
          runtimeState: serializeRuntimeState(runtimeState),
        },
      });

      this.emitEvent('execution.failed', {
        projectId: projectContext.projectId,
        entityId: instanceId,
        payload: {
          instanceId,
          status: terminalStatus,
          error: error.message,
        },
      });
    } finally {
      this.releaseRunLease(instanceId);
      const currentInstance = this.store.getWorkflowInstance(instanceId);
      if (!currentInstance || TERMINAL_STATUSES.has(currentInstance.status)) {
        this.activeRuns.delete(instanceId);
      }
    }

    return this.getInstanceState(instanceId);
  }

  async executeSingleNode({
    instanceId,
    projectContext,
    node,
    inputs,
    runtimeState,
    outgoing,
    incoming,
    collectEdgesByForEach = null,
    executionId,
    signal,
    scope = {},
    localOutputs = null,
    nodeMap = null,
  }) {
    const projectId = projectContext.projectId;
    const inputPreview = summarizePreview(inputs);
    this.updateNodeState({
      instanceId,
      projectId,
      node,
      executionId,
      status: 'running',
      metadata: {
        inputPreview,
      },
    });

    try {
      let result;

      switch (node.type) {
        case FLOW_NODE_TYPES.START: {
          const safeVars = isPlainObject(runtimeState.variables)
            ? deepCloneJsonSafe(runtimeState.variables)
            : {};
          result = {
            outputs: {
              ...safeVars,
              trigger: true,
              variables: deepCloneJsonSafe(runtimeState.variables),
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.NOTE: {
          result = {
            outputs: {},
          };
          break;
        }

        case FLOW_NODE_TYPES.VARIABLE: {
          const variableName = String(node.data?.variableName || '').trim();
          const mode = node.data?.mode === 'get' ? 'get' : 'set';
          const valueBinding = isPlainObject(node.data?.valueBinding)
            ? node.data.valueBinding
            : {};
          const bindingMode = String(valueBinding.mode || 'string').trim().toLowerCase();
          let value;
          if (mode === 'get') {
            value = variableName ? runtimeState.variables[variableName] : undefined;
          } else {
            if (inputs.value !== undefined) {
              if (bindingMode === 'json') {
                const parsedVar = parseJsonLenient(inputs.value);
                if (!parsedVar.ok) {
                  const err = new Error(
                    `Block "${node.data?.label || 'Variable'}" đang chọn chế độ Select (JSON) nhưng dữ liệu nối vào không phải JSON hợp lệ.`,
                  );
                  err.code = 'VARIABLE_INVALID_JSON';
                  throw err;
                }
                const pathExpr = String(valueBinding.path || '').trim();
                if (pathExpr) {
                  const extracted = getJsonValueByPath(parsedVar.value, pathExpr);
                  if (!extracted.found) {
                    const err = new Error(
                      `Không tìm thấy đường dẫn JSON "${pathExpr}" trong block Variable "${variableName || node.id}".`,
                    );
                    err.code = 'VARIABLE_PATH_NOT_FOUND';
                    throw err;
                  }
                  value = extracted.value;
                } else {
                  value = parsedVar.value;
                }
              } else {
                value = inputs.value;
              }
            } else if (bindingMode === 'number') {
              const rawInit = node.data?.initialValue;
              if (rawInit !== undefined && rawInit !== null && String(rawInit).trim() !== '') {
                const parsedNum = Number(rawInit);
                value = Number.isFinite(parsedNum) ? parsedNum : rawInit;
              } else {
                value = undefined;
              }
            } else if (bindingMode === 'boolean') {
              value =
                String(node.data?.initialValue ?? '').trim().toLowerCase() === 'true';
            } else if (bindingMode === 'variable') {
              const refKey = String(valueBinding.variableName || '').trim();
              value =
                refKey &&
                Object.prototype.hasOwnProperty.call(runtimeState.variables, refKey)
                  ? deepCloneJsonSafe(runtimeState.variables[refKey])
                  : undefined;
            } else if (bindingMode === 'datetime') {
              value = resolveDateTimeBindingValue(valueBinding);
            } else if (bindingMode === 'ref') {
              const refRes = resolveUnifiedFieldBinding(valueBinding, {
                runtimeState,
                localOutputs,
                scope,
                nodeMap,
              });
              value = refRes.handled ? refRes.value : undefined;
            } else if (bindingMode === 'json') {
              const rawInit = node.data?.initialValue;
              if (rawInit !== undefined && rawInit !== null && String(rawInit).trim() !== '') {
                const parsedVar = parseJsonLenient(rawInit);
                if (!parsedVar.ok) {
                  const err = new Error(
                    `Giá trị mặc định của Variable "${variableName || node.id}" không phải JSON hợp lệ.`,
                  );
                  err.code = 'VARIABLE_INVALID_JSON';
                  throw err;
                }
                const pathExpr = String(valueBinding.path || '').trim();
                if (pathExpr) {
                  const extracted = getJsonValueByPath(parsedVar.value, pathExpr);
                  if (!extracted.found) {
                    const err = new Error(
                      `Không tìm thấy đường dẫn JSON "${pathExpr}" trong block Variable "${variableName || node.id}".`,
                    );
                    err.code = 'VARIABLE_PATH_NOT_FOUND';
                    throw err;
                  }
                  value = extracted.value;
                } else {
                  value = parsedVar.value;
                }
              } else {
                value = undefined;
              }
            } else {
              value = node.data?.initialValue;
            }

            if (variableName) {
              runtimeState.variables[variableName] = deepCloneJsonSafe(value);
            }
          }
          result = {
            outputs: { value },
          };
          break;
        }

        case FLOW_NODE_TYPES.TEMPLATE: {
          const text = renderTemplate(node.data?.template || '', {
            data: inputs.data,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: scope.index,
            outputs: runtimeState.nodeOutputs,
          });
          result = {
            outputs: { text },
          };
          break;
        }

        case FLOW_NODE_TYPES.EVALUATE: {
          const evaluated = evaluateExpression(node.data?.expression || 'data', {
            data: inputs.data !== undefined ? inputs.data : inputs.trigger,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: scope.index,
            outputs: runtimeState.nodeOutputs,
          });
          result = {
            outputs: { result: evaluated },
          };
          break;
        }

        case FLOW_NODE_TYPES.CONDITION: {
          const passed = Boolean(
            evaluateExpression(node.data?.expression || 'Boolean(data)', {
              data: inputs.data !== undefined ? inputs.data : inputs.trigger,
              input: inputs,
              vars: runtimeState.variables,
              item: scope.item,
              index: scope.index,
              outputs: runtimeState.nodeOutputs,
            }),
          );
          const passPayload = inputs.data !== undefined ? inputs.data : true;
          result = {
            outputs: passed ? { true: passPayload } : { false: passPayload },
            activePorts: passed ? ['true'] : ['false'],
          };
          break;
        }

        case FLOW_NODE_TYPES.HUMAN_REVIEW: {
          const rawConvKey = inputs.conversationKey;
          let resolvedConversationKey = null;
          let resolvedConversationId = null;
          let resolvedConversationUrl = null;
          if (typeof rawConvKey === 'string' && rawConvKey.trim()) {
            const trimmed = rawConvKey.trim();
            if (isConversationUrlString(trimmed)) {
              resolvedConversationUrl = trimmed;
            } else {
              resolvedConversationKey = trimmed;
            }
          } else if (isPlainObject(rawConvKey)) {
            if (
              typeof rawConvKey.conversationKey === 'string' &&
              rawConvKey.conversationKey.trim()
            ) {
              resolvedConversationKey = rawConvKey.conversationKey.trim();
            }
            if (
              typeof rawConvKey.conversationId === 'string' &&
              rawConvKey.conversationId.trim()
            ) {
              resolvedConversationId = rawConvKey.conversationId.trim();
            }
            if (
              typeof rawConvKey.conversationUrl === 'string' &&
              rawConvKey.conversationUrl.trim()
            ) {
              resolvedConversationUrl = rawConvKey.conversationUrl.trim();
            }
          }

          const reviewImageAssets = extractReviewImageAssets(inputs.data);
          for (const asset of reviewImageAssets) {
            if (!resolvedConversationUrl && typeof asset.conversationUrl === 'string' && asset.conversationUrl.trim()) {
              resolvedConversationUrl = asset.conversationUrl.trim();
            }
            if (!resolvedConversationId && typeof asset.conversationId === 'string' && asset.conversationId.trim()) {
              resolvedConversationId = asset.conversationId.trim();
            }
            if (!resolvedConversationKey && typeof asset.conversationKey === 'string' && asset.conversationKey.trim()) {
              resolvedConversationKey = asset.conversationKey.trim();
            }
          }
          const initialImageRevisions =
            reviewImageAssets.length > 0
              ? buildInitialReviewImageRevisions(inputs.data)
              : null;

          let resolvedConversationUid = null;
          if (this.conversationService) {
            if (resolvedConversationKey) {
              const found = this.conversationService.getConversation(projectContext, {
                gatewayConversationKey: resolvedConversationKey,
              });
              resolvedConversationUid = found?.conversation?.conversationUid || null;
            } else if (resolvedConversationUrl) {
              const found = this.conversationService.getConversation(projectContext, {
                conversationUrl: resolvedConversationUrl,
              });
              resolvedConversationUid = found?.conversation?.conversationUid || null;
              if (!resolvedConversationKey && found?.conversation?.gatewayConversationKey) {
                resolvedConversationKey = found.conversation.gatewayConversationKey;
              }
            } else if (
              reviewImageAssets.length === 0 &&
              node.data?.usePrimaryConversation === true
            ) {
              const primary = this.conversationService.getPrimaryConversation(projectContext);
              if (primary) {
                resolvedConversationUid = primary.conversationUid;
                resolvedConversationKey = primary.gatewayConversationKey || null;
              }
            }
          }

          const hasAnyConversation = Boolean(
            resolvedConversationUid ||
              resolvedConversationKey ||
              resolvedConversationId ||
              resolvedConversationUrl,
          );

          this.updateNodeState({
            instanceId,
            projectId,
            node,
            executionId,
            status: 'waiting',
            metadata: {
              reviewData: inputs.data ?? null,
              inputPreview,
              conversationKey: resolvedConversationKey,
              conversationUid: resolvedConversationUid,
              conversationId: resolvedConversationId,
              conversationUrl: resolvedConversationUrl,
              hasConversation: hasAnyConversation,
            },
          });
          return {
            waiting: true,
            waitingContext: {
              conversationKey: resolvedConversationKey,
              conversationUid: resolvedConversationUid,
              conversationId: resolvedConversationId,
              conversationUrl: resolvedConversationUrl,
              imageRevisions: initialImageRevisions,
              hasConversation: hasAnyConversation,
            },
          };
        }

        case FLOW_NODE_TYPES.DISPLAY: {
          const value = inputs.data ?? null;
          runtimeState.displayOutputs[node.id] = {
            nodeId: node.id,
            label: String(node.data?.label || 'Display'),
            format: node.data?.format || 'auto',
            data: deepCloneJsonSafe(value),
            updatedAt: new Date().toISOString(),
          };
          result = {
            outputs: {},
          };
          break;
        }

        case FLOW_NODE_TYPES.COLLECT: {
          let collectedList = null;
          for (const feState of Object.values(runtimeState.forEachStates || {})) {
            const perItemMap = feState?.collectedByNode?.[node.id];
            if (perItemMap && typeof perItemMap === 'object') {
              const itemsCount = Array.isArray(feState.items) ? feState.items.length : 0;
              collectedList = [];
              for (let idx = 0; idx < itemsCount; idx += 1) {
                if (
                  feState.iterationItems?.[idx]?.status === 'completed' &&
                  Object.prototype.hasOwnProperty.call(perItemMap, String(idx))
                ) {
                  collectedList.push(deepCloneJsonSafe(perItemMap[idx]));
                }
              }
              break;
            }
          }

          if (collectedList === null) {
            const rawItem = inputs.item;
            collectedList = Array.isArray(rawItem)
              ? deepCloneJsonSafe(rawItem)
              : rawItem === undefined
                ? []
                : [deepCloneJsonSafe(rawItem)];
          }

          result = {
            outputs: { list: collectedList },
          };
          break;
        }

        case FLOW_NODE_TYPES.JSON_EXTRACT: {
          const parsedInput = parseJsonLenient(inputs.data);
          if (!parsedInput.ok) {
            const err = new Error(
              `Block "${node.data?.label || 'JSON Extract'}" nhận đầu vào không phải JSON hợp lệ: ${parsedInput.error}`,
            );
            err.code = 'JSON_EXTRACT_INVALID_INPUT';
            throw err;
          }

          const extractFields = Array.isArray(node.data?.extractFields)
            ? node.data.extractFields
            : [];
          const outputs = {
            json: deepCloneJsonSafe(parsedInput.value),
          };
          for (const field of extractFields) {
            const key = String(field?.key || '').trim();
            if (!key) continue;
            const pathExpr = String(field?.path || key).trim();
            const extracted = getJsonValueByPath(parsedInput.value, pathExpr);
            outputs[key] = extracted.found
              ? deepCloneJsonSafe(extracted.value)
              : null;
          }

          result = { outputs };
          break;
        }

        case FLOW_NODE_TYPES.FILE_READ: {
          const rawRelPath =
            String(inputs.path ?? '').trim() ||
            String(node.data?.relativePath ?? '').trim();
          const targetRelPath = rawRelPath.includes('{{')
            ? renderTemplate(rawRelPath, {
                data: inputs,
                input: inputs,
                vars: runtimeState.variables,
                item: scope.item,
                index: scope.index,
                outputs: runtimeState.nodeOutputs,
              }).trim()
            : rawRelPath;
          if (!targetRelPath) {
            const err = new Error(
              `Block "${node.data?.label || 'Read File'}" chưa chọn tệp trong dự án.`,
            );
            err.code = 'FILE_READ_MISSING_PATH';
            throw err;
          }

          const fileData = this.projectFileService.readTextFile(
            targetRelPath,
            projectContext,
            { allowExternalAbsolute: true },
          );
          const content =
            node.data?.normalizeLineEndings === false
              ? String(fileData.content ?? '')
              : String(fileData.content ?? '').replace(/\r\n/g, '\n');
          const stem = path.basename(fileData.name, fileData.extension || '');

          result = {
            outputs: {
              content,
              path: fileData.relativePath,
              fileName: fileData.name,
              stem,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.FILE_WRITE: {
          const rawPathTemplate =
            String(inputs.path ?? '').trim() ||
            String(node.data?.relativePathTemplate ?? '').trim();
          if (!rawPathTemplate) {
            const err = new Error(
              `Block "${node.data?.label || 'Write File'}" chưa cấu hình đường dẫn tệp đích.`,
            );
            err.code = 'FILE_WRITE_MISSING_PATH';
            throw err;
          }

          const renderedPath = renderTemplate(rawPathTemplate, {
            data: inputs.content,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: scope.index,
            outputs: runtimeState.nodeOutputs,
          })
            .split('/')
            .map((segment) =>
              segment
                .replace(/[:*?"<>|\u0000-\u001f]/g, '_')
                .trim(),
            )
            .filter(Boolean)
            .join('/');

          if (!renderedPath) {
            const err = new Error(
              `Đường dẫn tệp sau khi điền biến của "${node.data?.label || 'Write File'}" bị rỗng.`,
            );
            err.code = 'FILE_WRITE_EMPTY_PATH';
            throw err;
          }

          const rawContent = inputs.content;
          const textContent =
            rawContent === undefined || rawContent === null
              ? ''
              : typeof rawContent === 'string'
                ? rawContent
                : typeof rawContent === 'object'
                  ? (rawContent.script ??
                    rawContent.text ??
                    rawContent.content ??
                    JSON.stringify(rawContent, null, 2))
                  : String(rawContent);

          const rawConflictMode = String(node.data?.conflictMode || 'overwrite');
          const conflictMode =
            rawConflictMode === 'skip' || rawConflictMode === 'versioned'
              ? rawConflictMode
              : 'overwrite';
          const writtenFile = this.projectFileService.writeOrCreateTextFile(
            renderedPath,
            String(textContent),
            {
              conflictMode,
              overwrite: conflictMode !== 'skip',
              projectContext,
            },
          );

          this.emitEvent('project.files.changed', {
            projectId,
            entityId: writtenFile.relativePath,
            payload: {
              relativePath: writtenFile.relativePath,
              written: writtenFile.written,
            },
          });

          result = {
            outputs: {
              path: writtenFile.relativePath,
              fileName: writtenFile.name,
              written: Boolean(writtenFile.written),
              content: writtenFile.content,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.NOTIFY: {
          const templateCtx = {
            data: inputs.data,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: scope.index,
            outputs: runtimeState.nodeOutputs,
          };

          const rawTitle = String(node.data?.title || '').trim();
          const renderedTitle = rawTitle
            ? renderTemplate(rawTitle, templateCtx).trim()
            : '';

          const rawMessage = String(node.data?.message || '').trim();
          let renderedMessage = rawMessage
            ? renderTemplate(rawMessage, templateCtx).trim()
            : '';

          if (!renderedMessage && inputs.data !== undefined && inputs.data !== null) {
            if (typeof inputs.data === 'string') {
              renderedMessage = inputs.data.trim();
            } else if (typeof inputs.data === 'object') {
              const candidate =
                inputs.data.message ??
                inputs.data.text ??
                inputs.data.script ??
                inputs.data.summary;
              renderedMessage =
                typeof candidate === 'string' && candidate.trim()
                  ? candidate.trim()
                  : JSON.stringify(inputs.data);
            } else {
              renderedMessage = String(inputs.data);
            }
          }

          if (renderedMessage.length > 1500) {
            renderedMessage = `${renderedMessage.slice(0, 1497)}...`;
          }

          const finalTitle =
            renderedTitle || String(node.data?.label || 'Thông báo Workflow').trim();
          const level = ['info', 'success', 'warning', 'error'].includes(
            String(node.data?.level || '').toLowerCase(),
          )
            ? String(node.data.level).toLowerCase()
            : 'info';
          const customChannels =
            node.data?.channelMode === 'custom' && Array.isArray(node.data?.channels)
              ? node.data.channels
              : null;

          let delivery = {
            id: null,
            anyDelivered: false,
            failedChannels: [],
            deliveryResults: {},
            skipped: true,
          };

          if (this.notificationService) {
            delivery = await this.notificationService.notify({
              ruleKey: 'workflow.block',
              category: 'workflow',
              eventType: 'workflow.block.notify',
              level,
              title: finalTitle,
              message: renderedMessage,
              projectId,
              source: 'workflow-block',
              origin: 'system',
              actorId: 'engine',
              channels: customChannels,
              waitForExternal: true,
              actionTarget: {
                projectId,
                surface: 'workflow',
                instanceId,
                nodeId: node.id,
              },
              metadata: {
                instanceId,
                nodeId: node.id,
                nodeLabel: node.data?.label || 'Notify',
              },
            });
          } else {
            delivery = {
              id: null,
              anyDelivered: false,
              failedChannels: [],
              deliveryResults: {
                'in-app': { status: 'skipped', reason: 'Mock runner không gắn NotificationService.' },
              },
              skipped: true,
            };
          }

          if (node.data?.failOnError === true && delivery.failedChannels?.length > 0) {
            const firstErr = delivery.failedChannels
              .map((ch) => `${ch}: ${delivery.deliveryResults?.[ch]?.error || 'thất bại'}`)
              .join('; ');
            const err = new Error(`Gửi thông báo thất bại (${firstErr}).`);
            err.code = 'NOTIFICATION_DELIVERY_FAILED';
            throw err;
          }

          if (delivery.failedChannels?.length > 0) {
            this.logger?.warn?.(
              `[GraphWorkflowEngine] Block Notify "${node.id}" gửi kênh ngoài có lỗi:`,
              delivery.deliveryResults,
            );
          }

          result = {
            outputs: {
              done: {
                notificationId: delivery.id || null,
                delivered: Boolean(delivery.anyDelivered),
                hasFailures: (delivery.failedChannels?.length || 0) > 0,
                failedChannels: delivery.failedChannels || [],
                deliveryResults: delivery.deliveryResults || {},
                data: inputs.data ?? null,
              },
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.SCENARIO: {
          const scenario = this.resolveScenario(node.data, inputs);
          const nodeValues = isPlainObject(node.data?.values)
            ? Object.fromEntries(
                Object.entries(node.data.values).filter(
                  ([, val]) => val !== undefined && val !== null && val !== '',
                ),
              )
            : {};
          const variableBindings = isPlainObject(node.data?.variableBindings)
            ? node.data.variableBindings
            : {};
          const nonLiteralModes = new Set([
            'json',
            'variable',
            'datetime',
            'ref',
          ]);
          const effectiveNodeValues = {};
          for (const [k, v] of Object.entries(nodeValues)) {
            const bindingMode = variableBindings[k]?.mode;
            if (bindingMode && nonLiteralModes.has(bindingMode)) continue;
            effectiveNodeValues[k] = v;
          }
          const resolvedBindingValues = {};
          const wiredVarNames = new Set();

          for (const [inputKey, inputVal] of Object.entries(inputs)) {
            if (!inputKey.startsWith('var:')) continue;
            const varName = inputKey.slice(4).trim();
            if (!varName || inputVal === undefined) continue;
            wiredVarNames.add(varName);

            const binding = variableBindings[varName];
            let resolvedVarVal = inputVal;

            if (binding?.mode === 'json') {
              const parsedVar = parseJsonLenient(inputVal);
              if (!parsedVar.ok) {
                const err = new Error(
                  `Biến "${varName}" đang chọn chế độ JSON nhưng dữ liệu nối vào không phải JSON hợp lệ.`,
                );
                err.code = 'SCENARIO_VAR_INVALID_JSON';
                throw err;
              }
              const pathExpr = String(binding.path || '').trim();
              const extracted = getJsonValueByPath(parsedVar.value, pathExpr);
              if (!extracted.found) {
                const err = new Error(
                  `Không tìm thấy đường dẫn JSON "${pathExpr}" cho biến "${varName}".`,
                );
                err.code = 'SCENARIO_VAR_PATH_NOT_FOUND';
                throw err;
              }
              resolvedVarVal = extracted.value;
            }

            resolvedBindingValues[varName] =
              resolvedVarVal !== null && typeof resolvedVarVal === 'object'
                ? JSON.stringify(resolvedVarVal, null, 2)
                : resolvedVarVal === null
                  ? ''
                  : resolvedVarVal;
          }

          for (const [varName, binding] of Object.entries(variableBindings)) {
            if (wiredVarNames.has(varName) || !isPlainObject(binding)) continue;
            if (binding.mode === 'variable') {
              const refKey = String(binding.variableName || '').trim();
              if (
                refKey &&
                Object.prototype.hasOwnProperty.call(
                  runtimeState.variables,
                  refKey,
                )
              ) {
                const refVal = runtimeState.variables[refKey];
                resolvedBindingValues[varName] =
                  refVal !== null && typeof refVal === 'object'
                    ? JSON.stringify(refVal, null, 2)
                    : refVal === null
                      ? ''
                      : refVal;
              } else {
                resolvedBindingValues[varName] = '';
              }
            } else if (binding.mode === 'ref') {
              const refRes = resolveUnifiedFieldBinding(binding, {
                runtimeState,
                localOutputs,
                scope,
                nodeMap,
              });
              const refVal = refRes.handled ? refRes.value : '';
              resolvedBindingValues[varName] =
                refVal !== null && typeof refVal === 'object'
                  ? JSON.stringify(refVal, null, 2)
                  : refVal === null || refVal === undefined
                    ? ''
                    : refVal;
            } else if (binding.mode === 'datetime') {
              resolvedBindingValues[varName] = resolveDateTimeBindingValue(binding);
            } else if (binding.mode === 'file') {
              resolvedBindingValues[varName] = this.readBindingTextFileContent(
                binding.value ?? nodeValues[varName] ?? '',
                projectContext,
              );
            } else if (binding.mode === 'boolean') {
              resolvedBindingValues[varName] =
                String(nodeValues[varName]).trim().toLowerCase() === 'true'
                  ? 'true'
                  : 'false';
            } else if (binding.mode === 'json') {
              resolvedBindingValues[varName] = '';
            }
          }

          const isV2ScenarioGraph = Number(runtimeState.graph?.schemaVersion) >= 2;
          const mergedValues = isV2ScenarioGraph
            ? {
                ...effectiveNodeValues,
                ...resolvedBindingValues,
              }
            : {
                ...runtimeState.variables,
                ...effectiveNodeValues,
                ...resolvedBindingValues,
              };

          const continueProjectChat = node.data?.continueChatSession === true;
          let sessionSlotId = null;
          let isChatSessionSlot = false;
          let directConversationKey;
          let directConversationId;
          let forceContinueFromRef = false;

          if (!continueProjectChat) {
            const convKeyBinding = node.data?.inputBindings?.conversationKey;
            let rawConversationKey =
              inputs.conversationKey !== undefined &&
              inputs.conversationKey !== null &&
              String(inputs.conversationKey).trim() !== ''
                ? inputs.conversationKey
                : undefined;

            if (rawConversationKey === undefined) {
              if (node.data?.conversationKeyMode === 'variable') {
                const refVarName = String(node.data?.conversationKeyVariable || '').trim();
                if (
                  refVarName &&
                  Object.prototype.hasOwnProperty.call(runtimeState.variables, refVarName)
                ) {
                  rawConversationKey = runtimeState.variables[refVarName];
                }
              } else {
                const rawTextKey = String(node.data?.conversationKey || '').trim();
                if (rawTextKey) {
                  rawConversationKey = rawTextKey;
                }
              }
            }

            if (typeof rawConversationKey === 'string' && rawConversationKey.includes('{{')) {
              rawConversationKey = renderTemplate(rawConversationKey, {
                data: inputs.trigger,
                input: inputs,
                vars: runtimeState.variables,
                item: scope.item,
                index: scope.index,
                outputs: runtimeState.nodeOutputs,
              });
            }

            if (
              isPlainObject(rawConversationKey) &&
              typeof rawConversationKey.__dpsSessionSlot === 'string' &&
              rawConversationKey.__dpsSessionSlot.trim()
            ) {
              sessionSlotId = rawConversationKey.__dpsSessionSlot.trim();
              isChatSessionSlot = true;
            } else if (isPlainObject(rawConversationKey)) {
              const objKey = String(rawConversationKey.conversationKey || '').trim();
              const objId = String(rawConversationKey.conversationId || '').trim();
              if (objKey || objId) {
                directConversationKey = objKey || undefined;
                directConversationId = objId || undefined;
                sessionSlotId = objKey
                  ? `key:${objKey}`
                  : `conv-id:${objId}`;
                forceContinueFromRef = true;
              }
            } else if (
              rawConversationKey !== undefined &&
              rawConversationKey !== null &&
              String(rawConversationKey).trim() !== ''
            ) {
              const trimmedKey = String(rawConversationKey).trim();
              sessionSlotId = `key:${trimmedKey}`;
              if (convKeyBinding?.mode === 'ref') {
                directConversationKey = trimmedKey;
                forceContinueFromRef = true;
              }
            }
          }

          const scenarioOutputConfig = resolveScenarioOutputConfig(
            scenario,
            node.data,
          );

          const runScenarioTask = async () => {
            runtimeState.sessionSlots = runtimeState.sessionSlots || {};
            const cachedSlot = sessionSlotId
              ? runtimeState.sessionSlots[sessionSlotId] || null
              : null;

            const resolvedContinueChat = continueProjectChat
              ? true
              : Boolean(
                  cachedSlot?.conversationKey ||
                    cachedSlot?.conversationId ||
                    forceContinueFromRef,
                );
            const resolvedConversationKey = sessionSlotId
              ? cachedSlot?.conversationKey || directConversationKey || undefined
              : directConversationKey || undefined;
            const resolvedConversationId = sessionSlotId
              ? cachedSlot?.conversationId || directConversationId || undefined
              : directConversationId || undefined;

            const projectTextConfig = resolveProjectTextConfig({
              projectContext,
              projectManager: this.projectManager,
              webGatewayService: this.webGatewayService,
            });

            const isContinuingExistingSession =
              continueProjectChat ||
              (!isChatSessionSlot &&
                Boolean(sessionSlotId || directConversationKey || directConversationId));
            const slotHasActiveSession = Boolean(
              cachedSlot?.conversationKey || cachedSlot?.conversationId,
            );
            const nodeOverrideModel = String(node.data?.model || '').trim();
            const nodeOverrideReasoning = normalizeReasoningOrEmpty(node.data?.reasoning);

            let effectiveModel;
            let effectiveReasoning;
            let sessionModel;
            let sessionProvider;
            let sessionReasoning;

            if (isContinuingExistingSession) {
              effectiveModel = undefined;
              effectiveReasoning = undefined;
              sessionModel = cachedSlot?.model || undefined;
              sessionProvider = cachedSlot?.provider || undefined;
              sessionReasoning = cachedSlot?.reasoning || undefined;
            } else if (isChatSessionSlot) {
              if (!slotHasActiveSession) {
                effectiveModel = nodeOverrideModel || projectTextConfig.textModel;
                effectiveReasoning =
                  nodeOverrideReasoning || projectTextConfig.textReasoning;
              } else {
                effectiveModel = nodeOverrideModel || undefined;
                effectiveReasoning = nodeOverrideReasoning || undefined;
                sessionModel = cachedSlot?.model || undefined;
                sessionProvider = cachedSlot?.provider || undefined;
                sessionReasoning = cachedSlot?.reasoning || undefined;
              }
            } else {
              effectiveModel = nodeOverrideModel || projectTextConfig.textModel;
              effectiveReasoning =
                nodeOverrideReasoning || projectTextConfig.textReasoning;
            }

            const executed = await this.taskRunner.execute({
              executionId,
              idempotencyKey: executionId,
              taskType: getNodeSpec(node.type).taskType,
              projectContext,
              processInstanceId: instanceId,
              activityId: node.id,
              input: {
                scenario,
                values: mergedValues,
                model: effectiveModel,
                reasoning: effectiveReasoning,
                sessionModel,
                sessionProvider,
                sessionReasoning,
                mode: node.data?.mode || 'sequential',
                startAt: node.data?.startAt || 0,
                continueChatSession: resolvedContinueChat,
                persistProjectSession: continueProjectChat,
                isBatchSession: Boolean(
                  sessionSlotId || scope.item !== undefined || scope.index !== undefined,
                ),
                conversationKey: resolvedConversationKey,
                conversationId: resolvedConversationId,
                manageGuard: false,
                outputMode: scenarioOutputConfig.outputMode,
                outputSchemaText: scenarioOutputConfig.outputSchemaText,
              },
              signal,
              reportProgress: (progress) => {
                this.updateNodeState({
                  instanceId,
                  projectId,
                  node,
                  executionId,
                  status: 'running',
                  progress,
                });
              },
            });

            const executedOut = executed.output || {};
            const resolvedOutModel =
              executedOut.model ||
              executedOut.manifest?.model ||
              effectiveModel ||
              sessionModel ||
              null;
            const resolvedOutReasoning =
              executedOut.reasoning || effectiveReasoning || sessionReasoning || null;
            if (
              executedOut.conversationKey ||
              executedOut.conversationId ||
              resolvedOutModel
            ) {
              const slotRecord = {
                conversationKey:
                  executedOut.conversationKey || cachedSlot?.conversationKey || null,
                conversationId:
                  executedOut.conversationId || cachedSlot?.conversationId || null,
                model: resolvedOutModel,
                provider:
                  extractTextProviderFromModel(resolvedOutModel) ||
                  cachedSlot?.provider ||
                  null,
                reasoning: resolvedOutReasoning,
              };
              if (sessionSlotId) {
                runtimeState.sessionSlots[sessionSlotId] = slotRecord;
              }
              if (executedOut.conversationKey) {
                runtimeState.sessionSlots[
                  `key:${String(executedOut.conversationKey).trim()}`
                ] = slotRecord;
              }
            }

            return executed;
          };

          const taskResult = sessionSlotId
            ? await this.withSessionSlotLock(
                `${instanceId}:${sessionSlotId}`,
                runScenarioTask,
              )
            : await runScenarioTask();

          const out = taskResult.output || {};
          let finalScriptOutput = out.scriptContent || '';
          if (scenarioOutputConfig.outputMode === 'json') {
            const parsedOutput = parseJsonLenient(finalScriptOutput);
            if (!parsedOutput.ok) {
              const err = new Error(
                `Kết quả AI ở block "${node.data?.label || 'Run Scenario'}" không phải JSON hợp lệ (${parsedOutput.error}). Hãy bấm Retry hoặc chỉnh lại prompt.`,
              );
              err.code = 'SCENARIO_INVALID_JSON';
              throw err;
            }
            const schemaText = String(
              scenarioOutputConfig.outputSchemaText || '',
            ).trim();
            if (schemaText) {
              const validation = validateAgainstSchemaOrSample(
                parsedOutput.value,
                schemaText,
              );
              if (!validation.valid) {
                const err = new Error(
                  `Kết quả JSON không khớp Schema đã khai báo: ${validation.errors.join(' ')}`,
                );
                err.code = 'SCENARIO_SCHEMA_MISMATCH';
                throw err;
              }
            }
            finalScriptOutput = parsedOutput.value;
          }

          result = {
            outputs: {
              script: finalScriptOutput,
              conversationKey: out.conversationKey || null,
            },
            extraMetadata: {
              runId: out.runId || null,
              model: out.model || out.manifest?.model || null,
              conversationKey: out.conversationKey || null,
              conversationUid: out.conversationUid || null,
              outputReferences: out.outputReferences || [],
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.SEND_PROMPT: {
          const promptBinding = node.data?.inputBindings?.prompt;
          let wiredPromptRaw =
            inputs.prompt !== undefined
              ? inputs.prompt
              : inputs.trigger !== undefined && inputs.trigger !== true
                ? inputs.trigger
                : undefined;
          if (
            promptBinding?.mode === 'file' &&
            typeof wiredPromptRaw === 'string' &&
            wiredPromptRaw.trim()
          ) {
            wiredPromptRaw = this.readBindingTextFileContent(
              wiredPromptRaw,
              projectContext,
            );
          }
          const wiredPrompt =
            extractPromptCandidate(wiredPromptRaw) ||
            extractPromptCandidate(scope.item);
          const rawTemplate = String(node.data?.promptTemplate || '').trim();
          const oneBasedIndex = Number.isInteger(scope.index) ? scope.index + 1 : 1;
          const nodeVarBindings =
            node.data?.variableBindings &&
            typeof node.data.variableBindings === 'object' &&
            !Array.isArray(node.data.variableBindings)
              ? node.data.variableBindings
              : {};
          const nodeVarValues =
            node.data?.values &&
            typeof node.data.values === 'object' &&
            !Array.isArray(node.data.values)
              ? node.data.values
              : {};
          const resolvedTemplateVars = {};
          for (const [varName, binding] of Object.entries(nodeVarBindings)) {
            if (!binding || typeof binding !== 'object') {
              if (nodeVarValues[varName] !== undefined) {
                resolvedTemplateVars[varName] = String(nodeVarValues[varName]);
              }
              continue;
            }
            if (binding.mode === 'file') {
              resolvedTemplateVars[varName] = this.readBindingTextFileContent(
                binding.value ?? nodeVarValues[varName] ?? '',
                projectContext,
              );
            } else if (binding.mode === 'variable' && binding.variableName) {
              const varVal = runtimeState.variables?.[binding.variableName];
              resolvedTemplateVars[varName] =
                varVal === undefined || varVal === null
                  ? ''
                  : typeof varVal === 'string'
                    ? varVal
                    : JSON.stringify(varVal);
            } else {
              const resolved = resolveUnifiedFieldBinding({
                binding,
                staticValue: binding.value ?? nodeVarValues[varName] ?? '',
                runtimeState,
                scope,
                inputs,
                projectContext,
              });
              const rawResolved = resolved?.handled
                ? resolved.value
                : (binding.value ?? nodeVarValues[varName] ?? '');
              resolvedTemplateVars[varName] =
                rawResolved === undefined || rawResolved === null
                  ? ''
                  : typeof rawResolved === 'string'
                    ? rawResolved
                    : JSON.stringify(rawResolved);
            }
          }
          for (const [varName, rawVal] of Object.entries(nodeVarValues)) {
            if (resolvedTemplateVars[varName] === undefined && rawVal !== undefined) {
              resolvedTemplateVars[varName] = String(rawVal);
            }
          }
          const templateScope = {
            ...resolvedTemplateVars,
            prompt: wiredPrompt,
            data: wiredPromptRaw ?? wiredPrompt,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: oneBasedIndex,
            zeroIndex: Number.isInteger(scope.index) ? scope.index : 0,
            outputs: runtimeState.nodeOutputs,
          };
          const resolvedPrompt = rawTemplate
            ? renderTemplate(rawTemplate, templateScope).trim()
            : wiredPrompt;

          if (!resolvedPrompt) {
            throw new Error(
              `Block "${node.data?.label || node.id}" thiếu prompt đầu vào (chưa nối cổng prompt hoặc nhập Prompt Template).`,
            );
          }

          const staticRefs = Array.isArray(node.data?.referenceImages)
            ? node.data.referenceImages
            : [];
          const wiredRefs = extractReferenceImagePaths(inputs.image);
          const mergedRefs = [];
          const seenRefs = new Set();
          for (const candidate of [...staticRefs, ...wiredRefs]) {
            const cleaned = String(candidate || '').trim();
            if (!cleaned || seenRefs.has(cleaned)) continue;
            seenRefs.add(cleaned);
            mergedRefs.push(cleaned);
            if (mergedRefs.length >= 3) break;
          }

          let rawConvTarget = inputs.conversationUrl;
          if (
            rawConvTarget === undefined ||
            rawConvTarget === null ||
            (typeof rawConvTarget === 'string' && !rawConvTarget.trim())
          ) {
            const rawNodeUrl = String(node.data?.conversationUrl || '').trim();
            rawConvTarget = rawNodeUrl
              ? rawNodeUrl.includes('{{')
                ? renderTemplate(rawNodeUrl, templateScope).trim()
                : rawNodeUrl
              : '';
          } else if (typeof rawConvTarget === 'string') {
            const trimmedConv = rawConvTarget.trim();
            rawConvTarget = trimmedConv.includes('{{')
              ? renderTemplate(trimmedConv, templateScope).trim()
              : trimmedConv;
          }

          let sessionSlotId = null;
          let isChatSessionSlot = false;
          let directConversationUrl = null;
          let directConversationKey = null;
          let directConversationId = null;

          if (isPlainObject(rawConvTarget)) {
            if (
              typeof rawConvTarget.__dpsSessionSlot === 'string' &&
              rawConvTarget.__dpsSessionSlot.trim()
            ) {
              sessionSlotId = rawConvTarget.__dpsSessionSlot.trim();
              isChatSessionSlot = true;
            } else {
              if (
                typeof rawConvTarget.conversationUrl === 'string' &&
                rawConvTarget.conversationUrl.trim()
              ) {
                directConversationUrl = rawConvTarget.conversationUrl.trim();
              }
              if (
                typeof rawConvTarget.conversationKey === 'string' &&
                rawConvTarget.conversationKey.trim()
              ) {
                directConversationKey = rawConvTarget.conversationKey.trim();
              }
              if (
                typeof rawConvTarget.conversationId === 'string' &&
                rawConvTarget.conversationId.trim()
              ) {
                directConversationId = rawConvTarget.conversationId.trim();
              }
              if (directConversationUrl) {
                sessionSlotId = `url:${directConversationUrl}`;
              } else if (directConversationKey) {
                sessionSlotId = `key:${directConversationKey}`;
              }
            }
          } else if (typeof rawConvTarget === 'string' && rawConvTarget.trim()) {
            const trimmedTarget = rawConvTarget.trim();
            if (isConversationUrlString(trimmedTarget)) {
              directConversationUrl = trimmedTarget;
              sessionSlotId = `url:${trimmedTarget}`;
            } else {
              directConversationKey = trimmedTarget;
              sessionSlotId = `key:${trimmedTarget}`;
            }
          }

          const runSendPromptTask = async () => {
            runtimeState.sessionSlots = runtimeState.sessionSlots || {};
            const cachedSlot = sessionSlotId
              ? runtimeState.sessionSlots[sessionSlotId] || null
              : null;

            const resolvedConversationUrl =
              directConversationUrl || cachedSlot?.conversationUrl || undefined;
            const resolvedConversationKey =
              directConversationKey || cachedSlot?.conversationKey || undefined;
            const resolvedConversationId =
              directConversationId || cachedSlot?.conversationId || undefined;

            const projectTextConfig = resolveProjectTextConfig({
              projectContext,
              projectManager: this.projectManager,
              webGatewayService: this.webGatewayService,
            });

            const isContinuingExistingSession =
              !isChatSessionSlot &&
              Boolean(
                sessionSlotId ||
                  directConversationUrl ||
                  directConversationKey ||
                  directConversationId,
              );
            const slotHasActiveSession = Boolean(
              cachedSlot?.conversationUrl ||
                cachedSlot?.conversationKey ||
                cachedSlot?.conversationId,
            );
            const nodeOverrideModel = String(node.data?.model || '').trim();
            const nodeOverrideReasoning = normalizeReasoningOrEmpty(node.data?.reasoning);

            let effectiveModel;
            let effectiveReasoning;
            let sessionModel;
            let sessionProvider;
            let sessionReasoning;

            if (isContinuingExistingSession) {
              effectiveModel = undefined;
              effectiveReasoning = undefined;
              sessionModel = cachedSlot?.model || undefined;
              sessionProvider = cachedSlot?.provider || undefined;
              sessionReasoning = cachedSlot?.reasoning || undefined;
            } else if (isChatSessionSlot) {
              if (!slotHasActiveSession) {
                effectiveModel = nodeOverrideModel || projectTextConfig.textModel;
                effectiveReasoning =
                  nodeOverrideReasoning || projectTextConfig.textReasoning;
              } else {
                effectiveModel = nodeOverrideModel || undefined;
                effectiveReasoning = nodeOverrideReasoning || undefined;
                sessionModel = cachedSlot?.model || undefined;
                sessionProvider = cachedSlot?.provider || undefined;
                sessionReasoning = cachedSlot?.reasoning || undefined;
              }
            } else {
              effectiveModel = nodeOverrideModel || projectTextConfig.textModel;
              effectiveReasoning =
                nodeOverrideReasoning || projectTextConfig.textReasoning;
            }

            const executed = await this.taskRunner.execute({
              executionId,
              idempotencyKey: executionId,
              taskType: getNodeSpec(node.type).taskType,
              projectContext,
              processInstanceId: instanceId,
              activityId: node.id,
              input: {
                prompt: resolvedPrompt,
                title: String(node.data?.label || 'Send Prompt').trim(),
                model: effectiveModel,
                reasoning: effectiveReasoning,
                sessionModel,
                sessionProvider,
                sessionReasoning,
                referenceImages: mergedRefs,
                conversationUrl: resolvedConversationUrl,
                conversationKey: resolvedConversationKey,
                conversationId: resolvedConversationId,
                isBatchSession: Boolean(
                  isChatSessionSlot || scope.item !== undefined || scope.index !== undefined,
                ),
                manageGuard: false,
              },
              signal,
              reportProgress: (progress) => {
                this.updateNodeState({
                  instanceId,
                  projectId,
                  node,
                  executionId,
                  status: 'running',
                  progress,
                });
              },
            });

            const executedOut = executed.output || {};
            const resolvedOutModel =
              executedOut.model || effectiveModel || sessionModel || null;
            const resolvedOutReasoning =
              executedOut.reasoning || effectiveReasoning || sessionReasoning || null;
            if (
              sessionSlotId ||
              executedOut.conversationUrl ||
              executedOut.conversationKey ||
              executedOut.conversationId
            ) {
              const slotRecord = {
                conversationUrl:
                  executedOut.conversationUrl ||
                  cachedSlot?.conversationUrl ||
                  null,
                conversationKey:
                  executedOut.conversationKey ||
                  cachedSlot?.conversationKey ||
                  null,
                conversationId:
                  executedOut.conversationId ||
                  cachedSlot?.conversationId ||
                  null,
                model: resolvedOutModel,
                provider:
                  extractTextProviderFromModel(resolvedOutModel) ||
                  cachedSlot?.provider ||
                  null,
                reasoning: resolvedOutReasoning,
              };
              if (sessionSlotId) {
                runtimeState.sessionSlots[sessionSlotId] = slotRecord;
              }
              if (executedOut.conversationUrl) {
                runtimeState.sessionSlots[
                  `url:${String(executedOut.conversationUrl).trim()}`
                ] = slotRecord;
              }
              if (executedOut.conversationKey) {
                runtimeState.sessionSlots[
                  `key:${String(executedOut.conversationKey).trim()}`
                ] = slotRecord;
              }
            }

            return executed;
          };

          const taskResult = sessionSlotId
            ? await this.withSessionSlotLock(
                `${instanceId}:${sessionSlotId}`,
                runSendPromptTask,
              )
            : await runSendPromptTask();

          const out = taskResult.output || {};
          let finalResponseOutput = out.responseText || '';
          if (node.data?.outputMode === 'json') {
            const parsedOutput = parseJsonLenient(finalResponseOutput);
            if (!parsedOutput.ok) {
              const err = new Error(
                `Kết quả AI ở block "${node.data?.label || 'Send Prompt'}" không phải JSON hợp lệ (${parsedOutput.error}). Hãy bấm Retry hoặc chỉnh lại prompt.`,
              );
              err.code = 'SEND_PROMPT_INVALID_JSON';
              throw err;
            }
            const schemaText = String(node.data?.outputSchemaText || '').trim();
            if (schemaText) {
              const validation = validateAgainstSchemaOrSample(
                parsedOutput.value,
                schemaText,
              );
              if (!validation.valid) {
                const err = new Error(
                  `Kết quả JSON không khớp Schema đã khai báo: ${validation.errors.join(' ')}`,
                );
                err.code = 'SEND_PROMPT_SCHEMA_MISMATCH';
                throw err;
              }
            }
            finalResponseOutput = parsedOutput.value;
          }

          result = {
            outputs: {
              response: finalResponseOutput,
              conversationUrl: out.conversationUrl || null,
              conversationKey: out.conversationKey || null,
            },
            extraMetadata: {
              model: out.model || null,
              conversationUrl: out.conversationUrl || null,
              conversationKey: out.conversationKey || null,
              conversationId: out.conversationId || null,
              conversationUid: out.conversationUid || null,
              usedImageCount: out.usedImageCount || 0,
              promptPreview:
                resolvedPrompt.length > 160
                  ? `${resolvedPrompt.slice(0, 160)}…`
                  : resolvedPrompt,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.CHAT_SESSION: {
          const sessionMode =
            node.data?.sessionMode === 'single' ||
            node.data?.sessionMode === 'fresh'
              ? node.data.sessionMode
              : 'batch';
          const turnsPerTab = Math.max(
            1,
            Math.min(100, Number(node.data?.turnsPerTab) || 3),
          );
          const groupSuffix =
            inputs.groupKey !== undefined &&
            inputs.groupKey !== null &&
            String(inputs.groupKey).trim() !== ''
              ? String(inputs.groupKey).trim()
              : 'default';

          runtimeState.sessionCounters = runtimeState.sessionCounters || {};
          const counterKey =
            sessionMode === 'single'
              ? `${node.id}:single`
              : `${node.id}:${groupSuffix}`;
          const currentCount = Number(runtimeState.sessionCounters[counterKey]) || 0;
          runtimeState.sessionCounters[counterKey] = currentCount + 1;

          let slotIndex = 0;
          let turnInTab = currentCount + 1;
          let slotId = `${node.id}:single`;

          if (sessionMode === 'fresh') {
            slotIndex = currentCount;
            turnInTab = 1;
            slotId = `${node.id}:${groupSuffix}:fresh-${currentCount}`;
          } else if (sessionMode === 'batch') {
            slotIndex = Math.floor(currentCount / turnsPerTab);
            turnInTab = (currentCount % turnsPerTab) + 1;
            slotId = `${node.id}:${groupSuffix}:slot-${slotIndex}`;
          }

          result = {
            outputs: {
              conversationKey: {
                __dpsSessionSlot: slotId,
                slotIndex,
                turnInTab,
                mode: sessionMode,
              },
              slotId,
              turnInTab,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.SCRIPT_SPLIT: {
          const rawScript = inputs.script ?? inputs.trigger;
          const scriptText =
            typeof rawScript === 'string'
              ? rawScript
              : String(
                  rawScript?.scriptContent ||
                    rawScript?.script ||
                    rawScript?.text ||
                    node.data?.scriptText ||
                    '',
                );

          const splitOptions = {
            overlapLines: Math.max(0, Number(node.data?.overlapLines) || 0),
            chunkCount: Math.max(1, Number(node.data?.chunkCount) || 5),
            ...(Array.isArray(node.data?.regexRules)
              ? { regexRules: node.data.regexRules }
              : {}),
          };

          const taskResult = await this.taskRunner.execute({
            executionId,
            idempotencyKey: executionId,
            taskType: getNodeSpec(node.type).taskType,
            projectContext,
            processInstanceId: instanceId,
            activityId: node.id,
            input: {
              scriptText,
              options: splitOptions,
            },
            signal,
            reportProgress: (progress) => {
              this.updateNodeState({
                instanceId,
                projectId,
                node,
                executionId,
                status: 'running',
                progress,
              });
            },
          });

          const out = taskResult.output || {};
          const splitChunks = Array.isArray(out.chunks) ? out.chunks : [];
          if (splitChunks.length === 0) {
            throw new Error(
              `Block "${node.data?.label || node.id}" không tách được chunk nào từ kịch bản (kiểm tra tên nhân vật / regexRules hoặc kết quả Scenario).`,
            );
          }
          result = {
            outputs: {
              chunks: splitChunks,
              totalChunks: Number(out.totalChunks) || splitChunks.length,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.SUBTITLE_MERGE: {
          const rawTranscript = inputs.transcript ?? inputs.trigger;
          const nodeLabel = node.data?.label || 'Merge Subtitles';
          let mergedSegments;
          let inputSegmentCount = 0;

          try {
            const segments = extractTranscriptSegments(rawTranscript);
            inputSegmentCount = segments.length;
            mergedSegments = mergeSubtitleSegments(segments, {
              softMaxChars: node.data?.softMaxChars,
              hardMaxChars: node.data?.hardMaxChars,
            });
          } catch (mergeErr) {
            const err = new Error(
              `Block "${nodeLabel}": ${mergeErr?.message || String(mergeErr)}`,
            );
            err.code = 'SUBTITLE_MERGE_FAILED';
            throw err;
          }

          result = {
            outputs: {
              result: { corrected_transcript: mergedSegments },
              segments: mergedSegments,
              srt: formatSegmentsAsSrt(mergedSegments),
            },
            extraMetadata: {
              inputSegments: inputSegmentCount,
              outputSegments: mergedSegments.length,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.JSON_TO_SRT: {
          const hasNonEmptyJsonInput =
            inputs.json !== undefined &&
            inputs.json !== null &&
            (typeof inputs.json !== 'string' || inputs.json.trim().length > 0);
          const rawJsonInput = hasNonEmptyJsonInput
            ? inputs.json
            : inputs.trigger ?? node.data?.jsonInput;
          const nodeLabel = node.data?.label || 'JSON to SRT';
          let converted;

          try {
            converted = convertJsonTranscriptToSrt(rawJsonInput, {
              mergeGaps: node.data?.mergeGaps !== false,
            });
          } catch (convertErr) {
            const err = new Error(
              `Block "${nodeLabel}": ${convertErr?.message || String(convertErr)}`,
            );
            err.code = 'JSON_TO_SRT_FAILED';
            throw err;
          }

          result = {
            outputs: {
              srt: converted.srt,
            },
            extraMetadata: {
              segmentCount: converted.segmentCount,
              mergeGaps: converted.mergeGaps,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.CAPCUT_PARSER: {
          const rawDraftName =
            String(inputs.draftName ?? '').trim() ||
            String(node.data?.draftName ?? '').trim();
          const draftName = rawDraftName.includes('{{')
            ? renderTemplate(rawDraftName, {
                data: inputs,
                input: inputs,
                vars: runtimeState.variables,
                item: scope.item,
                index: scope.index,
                outputs: runtimeState.nodeOutputs,
              }).trim()
            : rawDraftName;
          const nodeLabel = node.data?.label || 'CapCut Parser';
          if (!draftName) {
            const err = new Error(
              `Block "${nodeLabel}" chưa chọn thư mục dự án CapCut.`,
            );
            err.code = 'CAPCUT_DRAFT_MISSING';
            throw err;
          }

          if (!this.capcutDraftService) {
            const err = new Error(
              `Block "${nodeLabel}": dịch vụ đọc dự án CapCut chưa sẵn sàng.`,
            );
            err.code = 'CAPCUT_SERVICE_UNAVAILABLE';
            throw err;
          }

          let draftRecord;
          let parsed;
          try {
            draftRecord = this.capcutDraftService.readDraftJson(draftName);
            parsed = parseCapCutDraft(draftRecord.data);
          } catch (capcutErr) {
            const err = new Error(
              `Block "${nodeLabel}": ${capcutErr?.message || String(capcutErr)}`,
            );
            err.code = capcutErr?.code || 'CAPCUT_PARSE_FAILED';
            throw err;
          }

          result = {
            outputs: {
              phraseSrt: parsed.phraseSrt,
              wordSrt: parsed.wordSrt,
            },
            extraMetadata: {
              draftName: draftRecord.draftName,
              sourceFile: draftRecord.draftFileName,
              phraseCount: parsed.phraseCount,
              wordCount: parsed.wordCount,
              durationSeconds: parsed.durationSeconds,
              hasWordTiming: parsed.hasWordTiming,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.SRT_VALIDATE: {
          const nodeLabel = node.data?.label || 'Validate SRT';
          const filePath = extractFilePathCandidate(inputs.filePath);
          const hasExplicitSrtInput =
            inputs.srt !== undefined && inputs.srt !== null;
          let workingSrt = hasExplicitSrtInput
            ? extractSrtTextCandidate(inputs.srt)
            : null;

          if (workingSrt === null && filePath) {
            if (!this.projectFileService) {
              const err = new Error(
                `Block "${nodeLabel}": dịch vụ đọc tệp dự án chưa sẵn sàng để đọc "${filePath}".`,
              );
              err.code = 'PROJECT_FILE_SERVICE_UNAVAILABLE';
              throw err;
            }
            try {
              const fileData = this.projectFileService.readTextFile(
                filePath,
                projectContext,
                { allowExternalAbsolute: true },
              );
              workingSrt = String(fileData.content ?? '');
            } catch (readErr) {
              const err = new Error(
                `Block "${nodeLabel}": không đọc được tệp "${filePath}" (${readErr?.message || String(readErr)}).`,
              );
              err.code = 'SRT_VALIDATE_FILE_READ_FAILED';
              throw err;
            }
          }

          if (workingSrt === null) {
            const err = new Error(
              `Block "${nodeLabel}" thiếu đầu vào SRT (chưa nối cổng srt hoặc filePath).`,
            );
            err.code = 'SRT_VALIDATE_INPUT_EMPTY';
            throw err;
          }

          const refSrt = extractSrtTextCandidate(inputs.refSrt) || '';
          const autoFixFromRef = Boolean(node.data?.autoFixFromRef);
          const checkIntegrity = node.data?.checkIntegrity !== false;
          const displayLabel = resolveSrtValidateDisplayLabel({
            filePath,
            scope,
            fallbackLabel: nodeLabel,
          });

          let fixedCount = 0;
          if (autoFixFromRef && refSrt.trim()) {
            const fixedResult = applySrtRefFix(workingSrt, refSrt);
            workingSrt = fixedResult.fixedSrt;
            fixedCount = fixedResult.fixedCount;
          }

          const validation = validateSrt(workingSrt, {
            refSrt,
            checkIntegrity,
          });

          const report = {
            ...validation,
            fixedCount,
            autoFixed: fixedCount > 0,
            filePath: filePath || null,
            label: displayLabel,
            checkIntegrity,
          };

          result = {
            outputs: report.isValid
              ? {
                  valid: workingSrt,
                  srt: workingSrt,
                  report,
                }
              : {
                  invalid: report,
                  srt: workingSrt,
                  report,
                },
            activePorts: report.isValid
              ? ['valid', 'srt', 'report']
              : ['invalid', 'srt', 'report'],
            extraMetadata: {
              srtValidation: {
                label: displayLabel,
                filePath: filePath || null,
                hasRefSrt: Boolean(refSrt.trim()),
                checkIntegrity,
                refSrtText: refSrt,
              },
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.TIMESTAMP_REVIEW: {
          const nodeLabel = node.data?.label || 'Timestamp Review';
          const rawItems =
            inputs.items !== undefined && inputs.items !== null && inputs.items !== ''
              ? inputs.items
              : node.data?.itemsJson;

          const parsed = parseTimestampReviewInput(rawItems);
          if (!parsed.ok) {
            const err = new Error(
              `Block "${nodeLabel}": ${parsed.error || 'Dữ liệu timestamp đầu vào không hợp lệ.'}`,
            );
            err.code = 'TIMESTAMP_REVIEW_INVALID_INPUT';
            throw err;
          }
          if (parsed.items.length === 0) {
            const err = new Error(
              `Block "${nodeLabel}" không tìm thấy mốc timestamp hợp lệ nào trong đầu vào.`,
            );
            err.code = 'TIMESTAMP_REVIEW_EMPTY_ITEMS';
            throw err;
          }

          const rawAudioPath =
            resolveAudioPathCandidate(inputs.audioPath) ||
            resolveAudioPathCandidate(node.data?.audioPath);
          let resolvedAudioPath = rawAudioPath || null;
          let audioIsExternal = Boolean(rawAudioPath && path.isAbsolute(rawAudioPath));
          let audioMissing = false;

          if (rawAudioPath && this.projectFileService) {
            try {
              const resolved = this.projectFileService.resolveReadableFilePath(
                rawAudioPath,
                projectContext,
                { allowExternalAbsolute: true },
              );
              resolvedAudioPath = resolved.relativePath;
              audioIsExternal = Boolean(resolved.isExternal);
              const fileExists =
                fs.existsSync(resolved.resolvedPath) &&
                fs.statSync(resolved.resolvedPath).isFile();
              const isAudioFile =
                this.projectFileService.classifyFile(
                  path.extname(resolved.resolvedPath).toLowerCase(),
                ) === 'audio';
              audioMissing = !fileExists || !isAudioFile;
            } catch {
              audioMissing = true;
            }
          }

          const preRollSec = clampSeconds(
            node.data?.preRollSec,
            DEFAULT_PRE_ROLL_SEC,
          );
          const postRollSec = clampSeconds(
            node.data?.postRollSec,
            DEFAULT_POST_ROLL_SEC,
          );
          const pauseForReview = node.data?.pauseForReview !== false;

          const timestampReviewState = {
            items: parsed.items,
            summary: summarizeTimestampReviewItems(parsed.items),
            audioPath: resolvedAudioPath,
            audioIsExternal,
            audioMissing,
            preRollSec,
            postRollSec,
            invalidCount: parsed.invalidItems.length,
            feedback: '',
          };

          if (pauseForReview) {
            this.updateNodeState({
              instanceId,
              projectId,
              node,
              executionId,
              status: 'waiting',
              metadata: {
                timestampReview: timestampReviewState,
                inputPreview,
              },
            });
            return {
              waiting: true,
              waitingContext: {
                timestampReview: timestampReviewState,
              },
            };
          }

          const outputs = buildTimestampReviewOutput(timestampReviewState);
          result = {
            outputs,
            activePorts: ['out', 'result', 'items', 'flagged', 'okItems', 'summary'],
            extraMetadata: {
              timestampReview: timestampReviewState,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.SPEAKER_SPLIT: {
          const rawText = inputs.text ?? inputs.trigger ?? node.data?.text;
          const nodeLabel = node.data?.label || 'Split by Speaker';
          let splitResult;

          try {
            splitResult = splitTextBySpeaker(rawText, {
              maxChars: node.data?.maxChars,
              csvTemplate: node.data?.csvTemplate,
            });
          } catch (splitErr) {
            const err = new Error(
              `Block "${nodeLabel}": ${splitErr?.message || String(splitErr)}`,
            );
            err.code = 'SPEAKER_SPLIT_FAILED';
            throw err;
          }

          result = {
            outputs: {
              list: splitResult.list,
              csv: splitResult.csv,
            },
            extraMetadata: {
              totalRows: splitResult.totalRows,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.TTS_CHUNK: {
          const chunk = isPlainObject(inputs.chunk)
            ? inputs.chunk
            : isPlainObject(scope.item)
              ? scope.item
              : null;

          if (!chunk) {
            throw new Error(
              `Block "${node.data?.label || node.id}" thiếu chunk đầu vào.`,
            );
          }

          if (!runtimeState.audioRunDirectory) {
            runtimeState.audioRunDirectory =
              this.createAudioRunDirectory(projectContext);
          }

          const profile = this.resolveProfile(node.data);
          const taskResult = await this.taskRunner.execute({
            executionId,
            idempotencyKey: executionId,
            taskType: getNodeSpec(node.type).taskType,
            projectContext,
            processInstanceId: instanceId,
            activityId: node.id,
            input: {
              chunk,
              profile,
              chunkDirectory: runtimeState.audioRunDirectory,
              model: node.data?.model,
              temperature: node.data?.temperature,
              manageGuard: false,
            },
            signal,
            reportProgress: (progress) => {
              this.updateNodeState({
                instanceId,
                projectId,
                node,
                executionId,
                status: 'running',
                progress,
              });
            },
          });

          const out = taskResult.output || {};
          const audioAsset = out.asset
            ? {
                ...out.asset,
                segmentId: out.segmentId ?? chunk.sequence ?? null,
              }
            : null;
          result = {
            outputs: {
              audio: audioAsset,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.IMAGE_GENERATE: {
          const wiredPromptRaw =
            inputs.prompt !== undefined
              ? inputs.prompt
              : inputs.trigger !== undefined && inputs.trigger !== true
                ? inputs.trigger
                : undefined;
          const wiredPrompt =
            extractPromptCandidate(wiredPromptRaw) ||
            extractPromptCandidate(scope.item);
          const rawTemplate = String(node.data?.promptTemplate || '').trim();
          const oneBasedIndex = Number.isInteger(scope.index) ? scope.index + 1 : 1;
          const templateScope = {
            projectId,
            prompt: wiredPrompt,
            data: wiredPromptRaw ?? wiredPrompt,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: oneBasedIndex,
            zeroIndex: Number.isInteger(scope.index) ? scope.index : 0,
            outputs: runtimeState.nodeOutputs,
          };
          const resolvedPrompt = rawTemplate
            ? renderTemplate(rawTemplate, templateScope).trim()
            : wiredPrompt;

          if (!resolvedPrompt) {
            throw new Error(
              `Block "${node.data?.label || node.id}" thiếu prompt tạo ảnh (chưa nối cổng prompt hoặc nhập Prompt Template).`,
            );
          }

          const staticRefs = Array.isArray(node.data?.referenceImages)
            ? node.data.referenceImages
            : [];
          const wiredRefs = extractReferenceImagePaths(inputs.image);
          const mergedRefs = [];
          const seenRefs = new Set();
          for (const candidate of [...staticRefs, ...wiredRefs]) {
            const cleaned = String(candidate || '').trim();
            if (!cleaned || seenRefs.has(cleaned)) continue;
            seenRefs.add(cleaned);
            mergedRefs.push(cleaned);
          }

          const wiredPath = extractFilePathCandidate(inputs.path);
          const rawPathTemplate = wiredPath
            ? wiredPath
            : String(node.data?.relativePathTemplate ?? '').trim();
          const renderedPath = rawPathTemplate
            ? renderTemplate(rawPathTemplate, templateScope)
                .split('/')
                .map((segment) =>
                  segment.replace(/[:*?"<>|\u0000-\u001f]/g, '_').trim(),
                )
                .filter(Boolean)
                .join('/')
            : '';

          const wiredConvKey =
            typeof inputs.conversationKey === 'string' &&
            !isConversationUrlString(inputs.conversationKey)
              ? inputs.conversationKey.trim()
              : isPlainObject(inputs.conversationKey) &&
                  typeof inputs.conversationKey.conversationKey === 'string'
                ? inputs.conversationKey.conversationKey.trim()
                : '';
          const wiredConvId =
            isPlainObject(inputs.conversationKey) &&
            typeof inputs.conversationKey.conversationId === 'string'
              ? inputs.conversationKey.conversationId.trim()
              : '';
          const wiredConvUrl =
            typeof inputs.conversationKey === 'string' &&
            isConversationUrlString(inputs.conversationKey)
              ? inputs.conversationKey.trim()
              : isPlainObject(inputs.conversationKey) &&
                  typeof inputs.conversationKey.conversationUrl === 'string'
                ? inputs.conversationKey.conversationUrl.trim()
                : '';
          const nodeConvKey = String(node.data?.conversationKey || '').trim();
          const rawConvKey = wiredConvKey || nodeConvKey;
          const resolvedConvKey = rawConvKey
            ? rawConvKey.includes('{{')
              ? renderTemplate(rawConvKey, templateScope).trim()
              : rawConvKey
            : '';

          const taskResult = await this.taskRunner.execute({
            executionId,
            idempotencyKey: executionId,
            taskType: getNodeSpec(node.type).taskType,
            projectContext,
            processInstanceId: instanceId,
            activityId: node.id,
            input: {
              prompt: resolvedPrompt,
              referenceImages: mergedRefs,
              relativePath: renderedPath,
              conflictMode: node.data?.conflictMode || 'versioned',
              outputFormat: node.data?.outputFormat || 'png',
              aspectRatio: node.data?.aspectRatio || 'auto',
              model: String(node.data?.model || '').trim(),
              conversationKey: resolvedConvKey,
              conversationId: wiredConvId,
              conversationUrl: wiredConvUrl,
              manageGuard: false,
            },
            signal,
            reportProgress: (progress) => {
              this.updateNodeState({
                instanceId,
                projectId,
                node,
                executionId,
                status: 'running',
                progress,
              });
            },
          });

          const out = taskResult.output || {};
          const imageAsset = out.asset || out.result || null;
          if (imageAsset?.written && imageAsset?.relativePath) {
            this.emitEvent('project.files.changed', {
              projectId,
              entityId: imageAsset.relativePath,
              payload: {
                relativePath: imageAsset.relativePath,
                written: true,
                kind: imageAsset.kind,
              },
            });
          }

          result = {
            outputs: {
              image: imageAsset,
              path: imageAsset?.relativePath || '',
              conversationUrl: imageAsset?.conversationUrl || null,
            },
            extraMetadata: {
              mode: imageAsset?.mode || (mergedRefs.length > 0 ? 'edit' : 'generate'),
              model: imageAsset?.model || null,
              aspectRatio: imageAsset?.aspectRatio || node.data?.aspectRatio || 'auto',
              relativePath: imageAsset?.relativePath || null,
              conversationId: imageAsset?.conversationId || null,
              conversationUrl: imageAsset?.conversationUrl || null,
              promptPreview:
                resolvedPrompt.length > 160
                  ? `${resolvedPrompt.slice(0, 160)}…`
                  : resolvedPrompt,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.FOR_EACH: {
          const items = normalizeForEachItems(
            inputs.items,
            node.data?.inputFormat || 'auto',
          );
          const maxItems = Math.max(1, Math.min(500, Number(node.data?.maxItems) || 500));
          if (items.length > maxItems) {
            throw new Error(
              `ForEach vượt quá giới hạn tối đa ${maxItems} phần tử (nhận ${items.length}).`,
            );
          }

          const nodeMap = new Map((runtimeState.graph.nodes || []).map((n) => [n.id, n]));
          const loopEdges = (outgoing.get(node.id) || []).filter(
            (edge) => edge.sourceHandle === 'item',
          );
          const bodyNodeIds = collectSubgraphNodes(loopEdges, outgoing, {
            nodeMap,
            stopTypes: new Set([FLOW_NODE_TYPES.COLLECT]),
          });
          const collectEdgesMap =
            collectEdgesByForEach?.get(node.id) ||
            collectForEachSubgraphs(runtimeState.graph, outgoing).collectEdgesByForEach.get(node.id) ||
            new Map();
          const iterationBaseSuffix = extractForEachBaseSuffix(executionId);

          const results = new Array(items.length).fill(null);
          const iterationItems = items.map((item, idx) =>
            buildInitialIterationItem(idx, item),
          );
          const collectedByNode = {};
          for (const collectId of collectEdgesMap.keys()) {
            collectedByNode[collectId] = {};
          }
          const feState = {
            executionId,
            iterationBaseSuffix,
            items: deepCloneJsonSafe(items),
            results,
            iterationItems,
            collectedByNode,
          };
          runtimeState.forEachStates = runtimeState.forEachStates || {};
          runtimeState.forEachStates[node.id] = feState;

          const emitForEachProgress = (messageText) => {
            const doneCount = iterationItems.filter(
              (it) => it.status === 'completed' || it.status === 'failed',
            ).length;
            this.updateNodeState({
              instanceId,
              projectId,
              node,
              executionId,
              status: 'running',
              progress: {
                completed: doneCount,
                total: items.length,
                message: messageText || `Đã xử lý ${doneCount}/${items.length} phần tử`,
              },
              metadata: {
                inputPreview,
                iterations: deepCloneJsonSafe(iterationItems),
              },
            });
          };

          emitForEachProgress(
            items.length > 0
              ? `Bắt đầu lặp ${items.length} phần tử...`
              : 'Không có phần tử đầu vào ở cổng items (kiểm tra dây nối hoặc kiểu phân tách).',
          );

          if (items.length > 0 && (bodyNodeIds.size > 0 || collectEdgesMap.size > 0)) {
            await this.executeForEachWorkerBatch({
              instanceId,
              projectContext,
              forEachNode: node,
              feState,
              loopEdges,
              bodyNodeIds,
              collectEdgesMap,
              indices: items.map((_, idx) => idx),
              runtimeState,
              incoming,
              outgoing,
              signal,
              baseSuffix: iterationBaseSuffix,
              emitProgress: emitForEachProgress,
            });
          }

          const donePayload = buildForEachDonePayload(feState);

          result = {
            outputs: { done: donePayload },
            activePorts: ['done'],
            forEachIterations: deepCloneJsonSafe(iterationItems),
            pendingCollectFinalization:
              collectEdgesMap.size > 0
                ? { feState, collectEdgesMap }
                : null,
          };
          break;
        }

        default:
          throw new Error(`Không hỗ trợ block type "${node.type}".`);
      }

      this.updateNodeState({
        instanceId,
        projectId,
        node,
        executionId,
        status: 'completed',
        output: result.outputs,
        metadata: {
          inputPreview,
          ...(result.extraMetadata || {}),
          ...(result.forEachIterations ? { iterations: result.forEachIterations } : {}),
        },
      });

      if (result.pendingCollectFinalization) {
        result.extraQueueTargets = this.finalizeForEachCollects({
          instanceId,
          projectContext,
          feState: result.pendingCollectFinalization.feState,
          collectEdgesMap: result.pendingCollectFinalization.collectEdgesMap,
          runtimeState,
          outgoing,
        });
      }

      return result;
    } catch (error) {
      const feIter = runtimeState.forEachStates?.[node.id]?.iterationItems;
      this.updateNodeState({
        instanceId,
        projectId,
        node,
        executionId,
        status: 'failed',
        error: {
          message: error.message,
          code: error.code || 'NODE_EXECUTION_FAILED',
        },
        metadata: {
          inputPreview,
          ...(feIter ? { iterations: deepCloneJsonSafe(feIter) } : {}),
        },
      });
      throw error;
    }
  }

  resolveIterationExecutionSuffix({
    instanceId,
    bodyNodeIds,
    itemIndex,
    baseSuffix = '',
    retryAttempt = null,
  }) {
    const hasCollision = (suffix) => {
      if (!this.store?.getTaskExecution) return false;
      for (const bodyNodeId of bodyNodeIds) {
        const candidateId = `${instanceId}:${bodyNodeId}:item-${itemIndex}${suffix}`;
        if (this.store.getTaskExecution(candidateId)) {
          return true;
        }
      }
      return false;
    };

    if (retryAttempt === null && !hasCollision(baseSuffix)) {
      return { suffix: baseSuffix, retryCount: 0 };
    }

    let attempt = Math.max(1, Number(retryAttempt) || 1);
    while (hasCollision(`${baseSuffix}:r${attempt}`)) {
      attempt += 1;
    }
    return { suffix: `${baseSuffix}:r${attempt}`, retryCount: attempt };
  }

  finalizeForEachCollects({
    instanceId,
    projectContext,
    feState,
    collectEdgesMap,
    runtimeState,
    outgoing,
  }) {
    if (!collectEdgesMap || collectEdgesMap.size === 0) {
      return [];
    }

    const nodeMap = new Map((runtimeState.graph.nodes || []).map((n) => [n.id, n]));
    const nextTargets = [];
    const itemsCount = Array.isArray(feState.items) ? feState.items.length : 0;

    for (const collectId of collectEdgesMap.keys()) {
      const collectNode = nodeMap.get(collectId);
      if (!collectNode) continue;

      const perItemMap = feState.collectedByNode?.[collectId] || {};
      const list = [];
      for (let i = 0; i < itemsCount; i += 1) {
        if (
          feState.iterationItems?.[i]?.status === 'completed' &&
          Object.prototype.hasOwnProperty.call(perItemMap, String(i))
        ) {
          list.push(deepCloneJsonSafe(perItemMap[i]));
        }
      }

      const visitCount = (runtimeState.visitCounts[collectId] || 0) + 1;
      runtimeState.visitCounts[collectId] = visitCount;
      const outputs = { list };
      runtimeState.nodeOutputs[collectId] = outputs;

      this.updateNodeState({
        instanceId,
        projectId: projectContext.projectId,
        node: collectNode,
        executionId: `${instanceId}:${collectId}:v${visitCount}`,
        status: 'completed',
        output: outputs,
        metadata: {
          inputPreview: { itemCount: list.length },
        },
      });

      for (const edge of outgoing.get(collectId) || []) {
        if (
          (!edge.sourceHandle ||
            edge.sourceHandle === 'list' ||
            edge.sourceHandle === 'out' ||
            edge.sourceHandle === 'output') &&
          !nextTargets.includes(edge.target)
        ) {
          nextTargets.push(edge.target);
        }
      }
    }

    return nextTargets;
  }

  async executeForEachWorkerBatch({
    instanceId,
    projectContext,
    forEachNode,
    feState,
    loopEdges,
    bodyNodeIds,
    collectEdgesMap = null,
    indices,
    runtimeState,
    incoming,
    outgoing,
    signal,
    baseSuffix = '',
    retryAttemptsByIndex = null,
    emitProgress,
  }) {
    const items = feState.items || [];
    const continueOnError = Boolean(forEachNode.data?.continueOnError);
    const concurrency = Math.max(
      1,
      Math.min(4, Number(forEachNode.data?.concurrency) || 1),
    );
    let cursor = 0;
    const workerCount = Math.min(concurrency, indices.length);
    const batchController = new AbortController();
    const onParentAbort = () => {
      batchController.abort(signal?.reason);
    };
    if (signal) {
      if (signal.aborted) {
        batchController.abort(signal.reason);
      } else {
        signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }
    let firstBatchError = null;

    const runWorker = async () => {
      while (true) {
        if (signal?.aborted) {
          throw new Error('ForEach đã bị hủy.');
        }
        if (firstBatchError || batchController.signal.aborted) {
          return;
        }
        const pos = cursor;
        cursor += 1;
        if (pos >= indices.length) break;

        const currentIndex = indices[pos];
        const currentItem = items[currentIndex];
        feState.iterationItems[currentIndex] = {
          ...feState.iterationItems[currentIndex],
          status: 'running',
          error: null,
          updatedAt: new Date().toISOString(),
        };
        emitProgress?.(`Đang xử lý phần tử #${currentIndex + 1}/${items.length}`);

        const retryAttempt = retryAttemptsByIndex?.has(currentIndex)
          ? retryAttemptsByIndex.get(currentIndex)
          : null;
        const { suffix: iterSuffix } = this.resolveIterationExecutionSuffix({
          instanceId,
          bodyNodeIds,
          itemIndex: currentIndex,
          baseSuffix,
          retryAttempt,
        });

        try {
          const iterationOutcome = await this.executeForEachIteration({
            instanceId,
            projectContext,
            forEachNode,
            loopEdges,
            bodyNodeIds,
            collectEdgesMap,
            item: currentItem,
            index: currentIndex,
            runtimeState,
            incoming,
            outgoing,
            signal: batchController.signal,
            executionSuffix: iterSuffix,
          });
          const iterationResult = iterationOutcome.leafOutput;

          if (iterationOutcome.collectedValues) {
            feState.collectedByNode = feState.collectedByNode || {};
            for (const [collectId, val] of Object.entries(
              iterationOutcome.collectedValues,
            )) {
              if (!feState.collectedByNode[collectId]) {
                feState.collectedByNode[collectId] = {};
              }
              feState.collectedByNode[collectId][currentIndex] = val;
            }
          }

          feState.results[currentIndex] = {
            index: currentIndex,
            status: 'completed',
            output: iterationResult,
          };
          feState.iterationItems[currentIndex] = {
            ...feState.iterationItems[currentIndex],
            ...extractIterationOutputInfo(currentItem, iterationResult),
            status: 'completed',
            error: null,
            updatedAt: new Date().toISOString(),
          };
        } catch (iterError) {
          if (firstBatchError && !signal?.aborted && batchController.signal.aborted) {
            feState.iterationItems[currentIndex] = {
              ...feState.iterationItems[currentIndex],
              status: 'pending',
              error: null,
              updatedAt: new Date().toISOString(),
            };
            return;
          }
          const errObj = {
            message: iterError.message,
            code: iterError.code || 'ITERATION_FAILED',
          };
          feState.results[currentIndex] = {
            index: currentIndex,
            status: 'failed',
            message: iterError.message,
          };
          feState.iterationItems[currentIndex] = {
            ...feState.iterationItems[currentIndex],
            status: 'failed',
            error: errObj,
            updatedAt: new Date().toISOString(),
          };
          if (!continueOnError) {
            emitProgress?.(
              `Phần tử #${currentIndex + 1} lỗi: ${iterError.message}`,
            );
            firstBatchError = firstBatchError || iterError;
            batchController.abort(iterError);
            throw iterError;
          }
        }
        emitProgress?.();
      }
    };

    try {
      const settled = await Promise.allSettled(
        Array.from({ length: workerCount }, () => runWorker()),
      );
      if (firstBatchError) {
        throw firstBatchError;
      }
      const rejected = settled.find((entry) => entry.status === 'rejected');
      if (rejected) {
        throw rejected.reason;
      }
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  async executeForEachIteration({
    instanceId,
    projectContext,
    forEachNode,
    loopEdges,
    bodyNodeIds,
    collectEdgesMap = null,
    item,
    index,
    runtimeState,
    incoming,
    outgoing,
    signal,
    executionSuffix = '',
  }) {
    const nodeMap = new Map(runtimeState.graph.nodes.map((n) => [n.id, n]));
    const localOutputs = {
      [forEachNode.id]: {
        item,
      },
    };
    const collectedValues = {};

    if (collectEdgesMap && collectEdgesMap.size > 0) {
      for (const [collectId, edgesToCollect] of collectEdgesMap.entries()) {
        for (const edge of edgesToCollect) {
          if (
            edge.source === forEachNode.id &&
            (!edge.sourceHandle ||
              edge.sourceHandle === 'item' ||
              edge.sourceHandle === 'output')
          ) {
            collectedValues[collectId] = item;
          }
        }
      }
    }

    const localQueue = [];
    for (const edge of loopEdges) {
      if (!localQueue.includes(edge.target)) {
        localQueue.push(edge.target);
      }
    }
    const outsideBodyIds = new Set(
      (runtimeState.graph.nodes || [])
        .map((n) => n.id)
        .filter((id) => !bodyNodeIds.has(id)),
    );
    const localDeferCounts = new Map();

    let lastLeafOutput = item;

    while (localQueue.length > 0) {
      if (signal.aborted) {
        throw new Error('ForEach iteration đã bị hủy.');
      }

      const targetId = localQueue.shift();
      if (!bodyNodeIds.has(targetId)) continue;
      if (localQueue.length > 0) {
        const deferred = localDeferCounts.get(targetId) || 0;
        if (
          deferred < localQueue.length + 5 &&
          hasPendingUpstreamInQueue(
            [targetId],
            targetId,
            localQueue,
            incoming,
            outsideBodyIds,
          )
        ) {
          localDeferCounts.set(targetId, deferred + 1);
          localQueue.push(targetId);
          continue;
        }
      }
      const targetNode = nodeMap.get(targetId);
      if (!targetNode) continue;

      const inputs = this.resolveNodeInputs(
        targetNode.id,
        incoming,
        runtimeState,
        localOutputs,
        { item, index },
        nodeMap,
      );
      const iterExecId = `${instanceId}:${targetNode.id}:item-${index}${executionSuffix}`;

      const outcome = await this.executeSingleNode({
        instanceId,
        projectContext,
        node: targetNode,
        inputs,
        runtimeState,
        outgoing,
        incoming,
        executionId: iterExecId,
        signal,
        scope: { item, index },
        localOutputs,
        nodeMap,
      });

      localOutputs[targetNode.id] = outcome.outputs;
      lastLeafOutput = outcome.outputs;

      const activePorts = outcome.activePorts || Object.keys(outcome.outputs);
      const outgoingFromNode = outgoing.get(targetNode.id) || [];

      for (const edge of outgoingFromNode) {
        const edgeMatchesPort =
          !edge.sourceHandle ||
          activePorts.includes(edge.sourceHandle) ||
          edge.sourceHandle === 'out' ||
          edge.sourceHandle === 'output';
        if (!edgeMatchesPort) continue;

        const targetEdgeNode = nodeMap.get(edge.target);
        if (targetEdgeNode?.type === FLOW_NODE_TYPES.COLLECT) {
          const isV2Graph = Number(runtimeState.graph?.schemaVersion) >= 2;
          const collectBinding = targetEdgeNode.data?.inputBindings?.item;
          if (collectBinding && collectBinding.mode) {
            const boundCollect = resolveUnifiedFieldBinding(collectBinding, {
              runtimeState,
              localOutputs,
              scope: { item, index },
              nodeMap,
              fallbackValue: getPrimaryOutputValue(
                targetNode.type,
                outcome.outputs,
                edge.sourceHandle || 'out',
                targetNode.data,
              ),
            });
            collectedValues[edge.target] = boundCollect.handled
              ? boundCollect.value
              : undefined;
          } else if (isV2Graph) {
            collectedValues[edge.target] = undefined;
          } else {
            collectedValues[edge.target] = getPrimaryOutputValue(
              targetNode.type,
              outcome.outputs,
              edge.sourceHandle || 'out',
              targetNode.data,
            );
          }
          continue;
        }

        if (bodyNodeIds.has(edge.target) && !localQueue.includes(edge.target)) {
          localQueue.push(edge.target);
        }
      }
    }

    return { leafOutput: lastLeafOutput, collectedValues };
  }

  /**
   * Hoàn thành Human Review để tiếp tục hoặc lặp lại Flow.
   */
  async completeUserTask({
    instanceId,
    nodeId,
    decision,
    feedback = '',
    editedData = undefined,
    actor = 'user-ui',
    submissionId = null,
    awaitCompletion = false,
  }) {
    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }
    if (instance.status !== 'waiting') {
      throw new Error(
        `Workflow "${instanceId}" đang ở trạng thái "${instance.status}", không phải waiting.`,
      );
    }

    if (submissionId) {
      const existingAction =
        this.store.getWorkflowUserActionBySubmissionId(submissionId);
      if (existingAction) {
        return this.getInstanceState(instanceId);
      }
    }

    const normalizedDecision = String(decision || '').trim().toLowerCase();
    if (normalizedDecision !== 'approve' && normalizedDecision !== 'reject') {
      throw new Error('Decision phải là "approve" hoặc "reject".');
    }

    const waitingActivities = this.store.listWaitingActivities(instanceId);
    const waitingNode = nodeId
      ? waitingActivities.find((w) => w.activityId === nodeId)
      : waitingActivities[0];
    if (!waitingNode) {
      throw new Error(`Không tìm thấy bước đang chờ duyệt cho "${instanceId}".`);
    }

    const savedGraph = instance.metadata?.graph;
    const savedRuntime = instance.metadata?.runtimeState;
    if (!savedGraph || !savedRuntime) {
      throw new Error(`Thiếu dữ liệu runtimeState để resume "${instanceId}".`);
    }

    const projectContext = instance.projectContext;
    const lease = this.acquireGuard(projectContext, instanceId);
    const abortController = new AbortController();

    const runtimeState = {
      graph: savedGraph,
      variables: { ...(savedRuntime.variables || {}) },
      nodeOutputs: { ...(savedRuntime.nodeOutputs || {}) },
      displayOutputs: { ...(savedRuntime.displayOutputs || {}) },
      visitCounts: { ...(savedRuntime.visitCounts || {}) },
      forEachStates: deepCloneJsonSafe(savedRuntime.forEachStates || {}),
      sessionCounters: deepCloneJsonSafe(savedRuntime.sessionCounters || {}),
      sessionSlots: deepCloneJsonSafe(savedRuntime.sessionSlots || {}),
      queue: [],
      waitingNodeId: null,
      audioRunDirectory: null,
    };

    const isTimestampReviewNode =
      waitingNode.type === FLOW_NODE_TYPES.TIMESTAMP_REVIEW;
    let completedActivityMetadata = undefined;
    let nextEdges = [];

    const { outgoing } = buildAdjacency(savedGraph);

    if (isTimestampReviewNode) {
      const baseReview = waitingNode.metadata?.timestampReview || {};
      const editsPayload = isPlainObject(editedData)
        ? { ...editedData, feedback: editedData.feedback ?? feedback }
        : Array.isArray(editedData)
          ? { items: editedData, feedback }
          : { feedback };
      const finalizedOutputs = buildTimestampReviewOutput(baseReview, editsPayload);
      runtimeState.nodeOutputs[waitingNode.activityId] = finalizedOutputs;
      completedActivityMetadata = {
        ...(waitingNode.metadata || {}),
        timestampReview: {
          items: finalizedOutputs.result.reviewItems,
          summary: finalizedOutputs.summary,
          audioPath: finalizedOutputs.result.audioPath,
          audioIsExternal: finalizedOutputs.result.audioIsExternal,
          audioMissing: false,
          preRollSec: finalizedOutputs.result.preRollSec,
          postRollSec: finalizedOutputs.result.postRollSec,
          invalidCount: finalizedOutputs.result.invalidCount,
          feedback: finalizedOutputs.result.feedback,
        },
      };
      nextEdges = (outgoing.get(waitingNode.activityId) || []).filter(
        (edge) =>
          !edge.sourceHandle ||
          edge.sourceHandle === 'out' ||
          edge.sourceHandle === 'output' ||
          Object.prototype.hasOwnProperty.call(finalizedOutputs, edge.sourceHandle),
      );
    } else {
      const reviewPayload =
        editedData !== undefined
          ? editedData
          : (waitingNode.metadata?.data ?? waitingNode.metadata?.reviewData ?? null);

      if (normalizedDecision === 'approve') {
        runtimeState.nodeOutputs[waitingNode.activityId] = {
          approved: reviewPayload,
        };
      } else {
        runtimeState.nodeOutputs[waitingNode.activityId] = {
          rejected: feedback || 'Cần chỉnh sửa lại nội dung.',
        };
      }

      const activePort = normalizedDecision === 'approve' ? 'approved' : 'rejected';
      nextEdges = (outgoing.get(waitingNode.activityId) || []).filter(
        (edge) => edge.sourceHandle === activePort,
      );
    }
    const savedPendingQueue = Array.isArray(savedRuntime.queue)
      ? savedRuntime.queue.filter((id) => Boolean(id) && id !== waitingNode.activityId)
      : [];
    const mergedQueue = [];
    for (const id of [...savedPendingQueue, ...nextEdges.map((e) => e.target)]) {
      if (id && !mergedQueue.includes(id)) {
        mergedQueue.push(id);
      }
    }
    runtimeState.queue = mergedQueue;

    try {
      this.store.transaction(() => {
        this.store.createWorkflowUserAction({
          instanceId,
          activityId: waitingNode.activityId,
          executionId: waitingNode.executionId,
          actionType: isTimestampReviewNode ? 'timestamp-review' : 'human-review',
          decision: normalizedDecision,
          submissionId,
          actor,
          input: { feedback, hasEditedData: editedData !== undefined },
        });
        this.store.replaceWaitingActivities(instanceId, []);
        this.store.upsertWorkflowActivityState({
          instanceId,
          activityId: waitingNode.activityId,
          executionId: waitingNode.executionId,
          status: 'completed',
          output: runtimeState.nodeOutputs[waitingNode.activityId],
          ...(completedActivityMetadata ? { metadata: completedActivityMetadata } : {}),
        });
        this.store.updateWorkflowInstanceStatus(instanceId, 'running');
      });
    } catch (error) {
      if (lease && this.executionGuard) {
        this.executionGuard.release(lease);
      }
      throw error;
    }

    this.emitEvent('workflow.task.completed', {
      projectId: projectContext.projectId,
      entityId: instanceId,
      actorId: actor,
      payload: {
        instanceId,
        nodeId: waitingNode.activityId,
        decision: normalizedDecision,
      },
    });

    const runEntry = {
      abortController,
      lease,
      runtimeState,
      projectContext,
      definitionId: instance.definitionId,
      definitionVersion: instance.definitionVersion,
      completionPromise: null,
    };
    this.activeRuns.set(instanceId, runEntry);

    const completionPromise = this.driveExecution(instanceId).catch((error) => {
      this.logger?.error?.(
        `[GraphWorkflowEngine] Lỗi resume instance ${instanceId}:`,
        error,
      );
    });
    runEntry.completionPromise = completionPromise;

    if (awaitCompletion) {
      await completionPromise;
    }

    return this.getInstanceState(instanceId);
  }

  /**
   * Chọn lại một phiên bản ảnh đã sinh trong bước Human Review làm Bản chốt (cổng `approved`).
   */
  selectHumanReviewImage({
    instanceId,
    nodeId = null,
    relativePath,
    actor = 'user-ui',
  }) {
    const cleanRel = String(relativePath || '').trim();
    if (!cleanRel) {
      throw new Error('Thiếu relativePath của phiên bản ảnh cần chọn.');
    }

    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }
    if (instance.status !== 'waiting') {
      throw new Error(
        `Workflow "${instanceId}" đang ở trạng thái "${instance.status}", không thể chọn ảnh duyệt.`,
      );
    }

    const waitingActivities = this.store.listWaitingActivities(instanceId);
    const waitingNode = nodeId
      ? waitingActivities.find((w) => w.activityId === nodeId)
      : waitingActivities[0];
    if (!waitingNode) {
      throw new Error(`Không tìm thấy bước đang chờ duyệt cho "${instanceId}".`);
    }

    const existingRevisions = Array.isArray(waitingNode.metadata?.imageRevisions)
      ? deepCloneJsonSafe(waitingNode.metadata.imageRevisions)
      : buildInitialReviewImageRevisions(
          waitingNode.metadata?.data ?? waitingNode.metadata?.reviewData,
        );

    const matchedRevision = existingRevisions.find(
      (rev) => rev?.asset?.relativePath === cleanRel,
    );
    const currentImages = extractReviewImageAssets(
      waitingNode.metadata?.data ?? waitingNode.metadata?.reviewData,
    );
    const matchedCurrent = currentImages.find(
      (item) => item?.relativePath === cleanRel,
    );
    const selectedAsset = matchedRevision?.asset || matchedCurrent || null;
    if (!selectedAsset) {
      throw new Error(
        `Không tìm thấy phiên bản ảnh "${cleanRel}" trong bước Human Review hiện tại.`,
      );
    }

    const rawData = deepCloneJsonSafe(
      waitingNode.metadata?.data ?? waitingNode.metadata?.reviewData ?? null,
    );
    const targetSlotRel =
      matchedRevision?.targetSlotRelativePath || selectedAsset.relativePath;

    let nextData;
    if (isImageAssetCandidate(rawData)) {
      nextData = deepCloneJsonSafe(selectedAsset);
    } else {
      const slotCandidatePaths = Array.from(
        new Set([
          targetSlotRel,
          selectedAsset.relativePath,
          ...existingRevisions
            .filter((rev) => rev?.targetSlotRelativePath === targetSlotRel)
            .map((rev) => rev?.asset?.relativePath)
            .filter(Boolean),
        ]),
      );
      let updatedData = rawData;
      for (const candidateRel of slotCandidatePaths) {
        updatedData = replaceImageAssetInReviewData(
          updatedData,
          candidateRel,
          selectedAsset,
        );
      }
      nextData = updatedData;
    }

    const nextConvId =
      selectedAsset.conversationId || waitingNode.metadata?.conversationId || null;
    const nextConvUrl =
      selectedAsset.conversationUrl || waitingNode.metadata?.conversationUrl || null;
    const nextMetadata = {
      ...(waitingNode.metadata || {}),
      data: nextData,
      reviewData: nextData,
      imageRevisions: existingRevisions,
      selectedImageRelativePath: selectedAsset.relativePath,
      conversationId: nextConvId,
      conversationUrl: nextConvUrl,
      hasConversation: Boolean(
        waitingNode.metadata?.hasConversation || nextConvUrl || nextConvId,
      ),
    };

    const nextWaitingActivities = waitingActivities.map((item) =>
      item.activityId === waitingNode.activityId &&
      item.executionId === waitingNode.executionId
        ? {
            ...item,
            state: 'waiting',
            metadata: nextMetadata,
          }
        : item,
    );

    const existingActivityState = this.store.getWorkflowActivityState({
      instanceId,
      activityId: waitingNode.activityId,
      executionId: waitingNode.executionId,
    });
    const nextActivityMetadata = {
      ...(existingActivityState?.metadata || {}),
      conversationId: nextConvId,
      conversationUrl: nextConvUrl,
      selectedImageRelativePath: selectedAsset.relativePath,
      hasConversation: nextMetadata.hasConversation,
    };

    this.store.transaction(() => {
      this.store.replaceWaitingActivities(instanceId, nextWaitingActivities);
      if (existingActivityState) {
        this.store.upsertWorkflowActivityState({
          instanceId,
          activityId: waitingNode.activityId,
          executionId: waitingNode.executionId,
          status: existingActivityState.status || 'waiting',
          metadata: nextActivityMetadata,
        });
      }
    });

    this.emitEvent('workflow.task.waiting', {
      projectId: instance.projectContext?.projectId || instance.projectId,
      entityId: instanceId,
      actorId: actor,
      payload: {
        instanceId,
        nodeId: waitingNode.activityId,
        executionId: waitingNode.executionId,
        selectedImageRelativePath: selectedAsset.relativePath,
      },
    });

    return this.getInstanceState(instanceId);
  }

  /**
   * Gửi prompt chỉnh sửa ảnh trực tiếp trong bước Human Review vào đúng conversation URL của ảnh đang duyệt.
   */
  async refineHumanReviewImage({
    instanceId,
    nodeId = null,
    prompt,
    model = '',
    aspectRatio = '',
    targetRelativePath = '',
    attachReferenceImage = undefined,
    actor = 'user-ui',
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      throw new Error('Nội dung prompt chỉnh sửa ảnh không được để trống.');
    }

    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }
    if (instance.status !== 'waiting') {
      throw new Error(
        `Workflow "${instanceId}" đang ở trạng thái "${instance.status}", không phải waiting.`,
      );
    }

    const waitingActivities = this.store.listWaitingActivities(instanceId);
    const waitingNode = nodeId
      ? waitingActivities.find((w) => w.activityId === nodeId)
      : waitingActivities[0];
    if (!waitingNode) {
      throw new Error(`Không tìm thấy bước đang chờ duyệt cho "${instanceId}".`);
    }

    const rawData = waitingNode.metadata?.data ?? waitingNode.metadata?.reviewData ?? null;
    const existingRevisions =
      Array.isArray(waitingNode.metadata?.imageRevisions) &&
      waitingNode.metadata.imageRevisions.length > 0
        ? deepCloneJsonSafe(waitingNode.metadata.imageRevisions)
        : buildInitialReviewImageRevisions(rawData);

    const currentImages = extractReviewImageAssets(rawData);
    const cleanTargetRel = String(targetRelativePath || '').trim();
    const matchedRevByTarget = cleanTargetRel
      ? existingRevisions.find((rev) => rev?.asset?.relativePath === cleanTargetRel)
      : null;
    const targetAsset =
      matchedRevByTarget?.asset ||
      (cleanTargetRel
        ? currentImages.find((img) => img?.relativePath === cleanTargetRel)
        : null) ||
      currentImages[currentImages.length - 1] ||
      existingRevisions[existingRevisions.length - 1]?.asset ||
      null;

    if (!targetAsset) {
      throw new Error(
        'Bước Human Review hiện tại không có dữ liệu ảnh hợp lệ để chỉnh sửa.',
      );
    }

    const targetSlotRel =
      matchedRevByTarget?.targetSlotRelativePath ||
      existingRevisions.find(
        (rev) => rev?.asset?.relativePath === targetAsset.relativePath,
      )?.targetSlotRelativePath ||
      targetAsset.relativePath;

    const resolvedConvUrl = String(
      targetAsset.conversationUrl ||
        matchedRevByTarget?.conversationUrl ||
        waitingNode.metadata?.conversationUrl ||
        '',
    ).trim();
    const resolvedConvId = String(
      targetAsset.conversationId ||
        matchedRevByTarget?.conversationId ||
        waitingNode.metadata?.conversationId ||
        '',
    ).trim();
    const resolvedConvKey = String(
      targetAsset.conversationKey || waitingNode.metadata?.conversationKey || '',
    ).trim();

    const sameConvRevisions = resolvedConvUrl
      ? existingRevisions.filter(
          (rev) =>
            rev?.conversationUrl === resolvedConvUrl ||
            rev?.asset?.conversationUrl === resolvedConvUrl,
        )
      : [];
    const latestInSameConv =
      sameConvRevisions.length > 0
        ? sameConvRevisions[sameConvRevisions.length - 1]
        : existingRevisions[existingRevisions.length - 1];
    const isContinuingLatestInConv = Boolean(
      resolvedConvUrl &&
        latestInSameConv?.asset?.relativePath === targetAsset.relativePath,
    );

    let shouldAttachRef = false;
    if (typeof attachReferenceImage === 'boolean') {
      shouldAttachRef = attachReferenceImage;
    } else if (!resolvedConvUrl || !isContinuingLatestInConv) {
      shouldAttachRef = true;
    }

    if (!shouldAttachRef && !resolvedConvUrl && !resolvedConvId) {
      shouldAttachRef = true;
    }

    const resolvedModel = String(model || '').trim() || String(targetAsset.model || '').trim();
    const cleanAspectRatio = String(aspectRatio || '').trim();
    const resolvedAspectRatio =
      cleanAspectRatio || String(targetAsset.aspectRatio || 'auto').trim() || 'auto';
    const ext = path.posix.extname(targetAsset.relativePath || '').toLowerCase();
    const resolvedOutputFormat =
      ext === '.jpg' || ext === '.jpeg'
        ? 'jpeg'
        : ext === '.webp'
          ? 'webp'
          : 'png';
    const baseRelativePath =
      stripVersionSuffixFromRelativePath(targetSlotRel) ||
      stripVersionSuffixFromRelativePath(targetAsset.relativePath) ||
      '';

    const projectContext = instance.projectContext;
    const lease = this.acquireGuard(projectContext, `${instanceId}:refine`);
    const executionId = `refine_${instanceId}_${waitingNode.activityId}_${Date.now()}`;

    let imageAsset = null;
    try {
      const taskResult = await this.taskRunner.execute({
        executionId,
        idempotencyKey: executionId,
        taskType: getNodeSpec(FLOW_NODE_TYPES.IMAGE_GENERATE).taskType,
        projectContext,
        processInstanceId: instanceId,
        activityId: waitingNode.activityId,
        input: {
          prompt: cleanPrompt,
          referenceImages: shouldAttachRef ? [targetAsset.relativePath] : [],
          relativePath: baseRelativePath,
          conflictMode: 'versioned',
          outputFormat: resolvedOutputFormat,
          aspectRatio: resolvedAspectRatio,
          model: resolvedModel,
          conversationKey: resolvedConvKey,
          conversationId: resolvedConvId,
          conversationUrl: resolvedConvUrl,
          manageGuard: false,
        },
      });
      const out = taskResult.output || {};
      imageAsset = out.asset || out.result || null;
    } finally {
      if (lease && this.executionGuard) {
        this.executionGuard.release(lease);
      }
    }

    if (!imageAsset || !imageAsset.relativePath) {
      throw new Error('Gateway không trả về tệp ảnh hợp lệ sau khi chỉnh sửa.');
    }

    if (imageAsset.written && imageAsset.relativePath) {
      this.emitEvent('project.files.changed', {
        projectId: projectContext.projectId,
        entityId: imageAsset.relativePath,
        actorId: actor,
        payload: {
          relativePath: imageAsset.relativePath,
          written: true,
          kind: imageAsset.kind,
        },
      });
    }

    const now = new Date().toISOString();
    const newRevision = {
      id: `rev_${Date.now()}_${existingRevisions.length + 1}`,
      isOriginal: false,
      prompt: cleanPrompt,
      model: imageAsset.model || resolvedModel || null,
      aspectRatio: imageAsset.aspectRatio || resolvedAspectRatio,
      mode: imageAsset.mode || (shouldAttachRef ? 'edit' : 'generate'),
      attachedReference: shouldAttachRef,
      sourceRelativePath: targetAsset.relativePath,
      targetSlotRelativePath: targetSlotRel,
      conversationId: imageAsset.conversationId || resolvedConvId || null,
      conversationUrl: imageAsset.conversationUrl || resolvedConvUrl || null,
      asset: deepCloneJsonSafe(imageAsset),
      createdAt: now,
    };

    const nextRevisions = [...existingRevisions, newRevision];

    const latestWaitingActivities = this.store.listWaitingActivities(instanceId);
    const latestWaitingNode =
      latestWaitingActivities.find((w) => w.activityId === waitingNode.activityId) ||
      waitingNode;
    const latestRawData = deepCloneJsonSafe(
      latestWaitingNode.metadata?.data ?? latestWaitingNode.metadata?.reviewData ?? rawData,
    );

    let nextData;
    if (isImageAssetCandidate(latestRawData)) {
      nextData = deepCloneJsonSafe(imageAsset);
    } else {
      const slotCandidatePaths = Array.from(
        new Set([
          targetSlotRel,
          targetAsset.relativePath,
          ...existingRevisions
            .filter((rev) => rev?.targetSlotRelativePath === targetSlotRel)
            .map((rev) => rev?.asset?.relativePath)
            .filter(Boolean),
        ]),
      );
      let updatedData = latestRawData;
      for (const candidateRel of slotCandidatePaths) {
        updatedData = replaceImageAssetInReviewData(
          updatedData,
          candidateRel,
          imageAsset,
        );
      }
      nextData = updatedData;
    }

    const nextConvId =
      imageAsset.conversationId ||
      resolvedConvId ||
      latestWaitingNode.metadata?.conversationId ||
      null;
    const nextConvUrl =
      imageAsset.conversationUrl ||
      resolvedConvUrl ||
      latestWaitingNode.metadata?.conversationUrl ||
      null;
    const nextMetadata = {
      ...(latestWaitingNode.metadata || {}),
      data: nextData,
      reviewData: nextData,
      imageRevisions: nextRevisions,
      selectedImageRelativePath: imageAsset.relativePath,
      conversationId: nextConvId,
      conversationUrl: nextConvUrl,
      hasConversation: Boolean(
        latestWaitingNode.metadata?.hasConversation || nextConvUrl || nextConvId,
      ),
    };

    const nextWaitingList = latestWaitingActivities.map((item) =>
      item.activityId === latestWaitingNode.activityId &&
      item.executionId === latestWaitingNode.executionId
        ? {
            ...item,
            state: 'waiting',
            metadata: nextMetadata,
          }
        : item,
    );

    const existingActivityState = this.store.getWorkflowActivityState({
      instanceId,
      activityId: latestWaitingNode.activityId,
      executionId: latestWaitingNode.executionId,
    });

    this.store.transaction(() => {
      this.store.replaceWaitingActivities(instanceId, nextWaitingList);
      if (existingActivityState) {
        this.store.upsertWorkflowActivityState({
          instanceId,
          activityId: latestWaitingNode.activityId,
          executionId: latestWaitingNode.executionId,
          status: existingActivityState.status || 'waiting',
          metadata: {
            ...(existingActivityState.metadata || {}),
            conversationId: nextConvId,
            conversationUrl: nextConvUrl,
            selectedImageRelativePath: imageAsset.relativePath,
            hasConversation: nextMetadata.hasConversation,
          },
        });
      }
    });

    this.emitEvent('workflow.task.waiting', {
      projectId: projectContext.projectId,
      entityId: instanceId,
      actorId: actor,
      payload: {
        instanceId,
        nodeId: latestWaitingNode.activityId,
        executionId: latestWaitingNode.executionId,
        revisionId: newRevision.id,
        selectedImageRelativePath: imageAsset.relativePath,
        conversationUrl: nextConvUrl,
      },
    });

    return this.getInstanceState(instanceId);
  }

  /**
   * Chạy lại độc lập 1 phần tử (iteration) trong block ForEach mà không chạy lại toàn bộ Flow.
   */
  async retryForEachIteration({
    instanceId,
    forEachNodeId,
    itemIndex,
    itemIndices = null,
    actor = 'user-ui',
    awaitCompletion = false,
  }) {
    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }
    if (instance.status === 'running' || this.activeRuns.has(instanceId)) {
      throw new Error(`Workflow "${instanceId}" đang chạy, không thể retry phần tử.`);
    }

    const savedGraph = instance.metadata?.graph;
    const savedRuntime = instance.metadata?.runtimeState || {};
    const savedFeState = savedRuntime.forEachStates?.[forEachNodeId];
    if (!savedGraph || !savedFeState || !Array.isArray(savedFeState.items)) {
      throw new Error(
        `Không tìm thấy dữ liệu vòng lặp ForEach cho block "${forEachNodeId}".`,
      );
    }

    const rawIndices =
      Array.isArray(itemIndices) && itemIndices.length > 0
        ? itemIndices
        : itemIndex !== undefined && itemIndex !== null
          ? [itemIndex]
          : [];
    const targetIndices = [...new Set(rawIndices.map(Number))].sort((a, b) => a - b);
    if (targetIndices.length === 0) {
      throw new Error('Cần chọn ít nhất 1 phần tử để retry.');
    }
    for (const idx of targetIndices) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= savedFeState.items.length) {
        throw new Error(`Chỉ số phần tử retry không hợp lệ: ${idx}`);
      }
    }

    const forEachNode = savedGraph.nodes.find((n) => n.id === forEachNodeId);
    if (!forEachNode) {
      throw new Error(`Không tìm thấy block ForEach "${forEachNodeId}" trong graph.`);
    }

    const projectContext = instance.projectContext;
    const lease = this.acquireGuard(projectContext, instanceId);
    const abortController = new AbortController();

    const runtimeState = {
      graph: savedGraph,
      variables: deepCloneJsonSafe(savedRuntime.variables || {}),
      nodeOutputs: deepCloneJsonSafe(savedRuntime.nodeOutputs || {}),
      displayOutputs: deepCloneJsonSafe(savedRuntime.displayOutputs || {}),
      visitCounts: deepCloneJsonSafe(savedRuntime.visitCounts || {}),
      forEachStates: deepCloneJsonSafe(savedRuntime.forEachStates || {}),
      sessionCounters: deepCloneJsonSafe(savedRuntime.sessionCounters || {}),
      sessionSlots: deepCloneJsonSafe(savedRuntime.sessionSlots || {}),
      queue: [],
      waitingNodeId: null,
      audioRunDirectory: null,
    };

    const { incoming, outgoing } = buildAdjacency(savedGraph);
    const { bodyByForEach, collectEdgesByForEach } = collectForEachSubgraphs(
      savedGraph,
      outgoing,
    );
    const loopEdges = (outgoing.get(forEachNodeId) || []).filter(
      (edge) => edge.sourceHandle === 'item',
    );
    const bodyNodeIds = bodyByForEach.get(forEachNodeId) || new Set();
    const collectEdgesMap = collectEdgesByForEach.get(forEachNodeId) || new Map();

    const feState = runtimeState.forEachStates[forEachNodeId];
    const feExecId = feState.executionId || `${instanceId}:${forEachNodeId}:v1`;
    const baseSuffix = extractForEachBaseSuffix(feExecId, feState.iterationBaseSuffix);
    feState.iterationBaseSuffix = baseSuffix;

    const retryAttemptsByIndex = new Map();
    const nowIso = new Date().toISOString();
    for (const idx of targetIndices) {
      const nextRetry = (feState.iterationItems[idx]?.retryCount || 0) + 1;
      retryAttemptsByIndex.set(idx, nextRetry);
      feState.iterationItems[idx] = {
        ...feState.iterationItems[idx],
        retryCount: nextRetry,
        status: targetIndices.length === 1 ? 'running' : 'pending',
        error: null,
        updatedAt: nowIso,
      };
    }

    try {
      this.store.transaction(() => {
        this.store.updateWorkflowInstanceStatus(instanceId, 'running', {
          error: null,
          metadata: {
            ...(instance.metadata || {}),
            runtimeState: serializeRuntimeState(runtimeState),
          },
        });
      });
    } catch (err) {
      if (lease && this.executionGuard) {
        this.executionGuard.release(lease);
      }
      throw err;
    }

    const emitForEachProgress = (messageText) => {
      this.updateNodeState({
        instanceId,
        projectId: projectContext.projectId,
        node: forEachNode,
        executionId: feExecId,
        status: 'running',
        error: null,
        progress: {
          completed: feState.iterationItems.filter((it) => it.status === 'completed').length,
          total: feState.items.length,
          message:
            messageText ||
            `Hoàn tất ${feState.iterationItems.filter((it) => it.status === 'completed').length}/${feState.items.length} phần tử`,
        },
        metadata: {
          iterations: deepCloneJsonSafe(feState.iterationItems),
        },
      });
    };

    const initialMessage =
      targetIndices.length === 1
        ? `Đang retry phần tử #${targetIndices[0] + 1} (lần ${retryAttemptsByIndex.get(targetIndices[0])})...`
        : `Đang retry ${targetIndices.length} phần tử (${targetIndices.map((i) => `#${i + 1}`).join(', ')})...`;
    emitForEachProgress(initialMessage);

    const runEntry = {
      abortController,
      lease,
      runtimeState,
      projectContext,
      definitionId: instance.definitionId,
      definitionVersion: instance.definitionVersion,
      completionPromise: null,
    };
    this.activeRuns.set(instanceId, runEntry);

    const targetSet = new Set(targetIndices);
    const runRetry = async () => {
      try {
        await this.executeForEachWorkerBatch({
          instanceId,
          projectContext,
          forEachNode,
          feState,
          loopEdges,
          bodyNodeIds,
          collectEdgesMap,
          indices: targetIndices,
          runtimeState,
          incoming,
          outgoing,
          signal: abortController.signal,
          baseSuffix,
          retryAttemptsByIndex,
          emitProgress: emitForEachProgress,
        });

        const hasRemainingFailures = feState.iterationItems.some(
          (it) => it.status === 'failed',
        );
        const pendingIndices = feState.iterationItems
          .filter(
            (it) =>
              (it.status === 'pending' || it.status === 'running') &&
              !targetSet.has(it.index),
          )
          .map((it) => it.index);

        // Nếu ForEach từng dừng sớm do continueOnError=false và hiện không còn phần tử lỗi nào,
        // tiếp tục chạy nốt các phần tử 'pending' phía sau trước khi đánh giá hoàn tất.
        if (
          !hasRemainingFailures &&
          pendingIndices.length > 0 &&
          (bodyNodeIds.size > 0 || collectEdgesMap.size > 0)
        ) {
          await this.executeForEachWorkerBatch({
            instanceId,
            projectContext,
            forEachNode,
            feState,
            loopEdges,
            bodyNodeIds,
            collectEdgesMap,
            indices: pendingIndices,
            runtimeState,
            incoming,
            outgoing,
            signal: abortController.signal,
            baseSuffix,
            emitProgress: emitForEachProgress,
          });
        }

        const donePayload = buildForEachDonePayload(feState);
        runtimeState.nodeOutputs[forEachNodeId] = { done: donePayload };

        const allCompleted = feState.iterationItems.every(
          (it) => it.status === 'completed',
        );

        if (allCompleted) {
          this.updateNodeState({
            instanceId,
            projectId: projectContext.projectId,
            node: forEachNode,
            executionId: feExecId,
            status: 'completed',
            error: null,
            output: { done: donePayload },
            progress: {
              completed: feState.items.length,
              total: feState.items.length,
              message: `Hoàn tất ${feState.items.length}/${feState.items.length} phần tử`,
            },
            metadata: {
              iterations: deepCloneJsonSafe(feState.iterationItems),
            },
          });

          const collectTargets = this.finalizeForEachCollects({
            instanceId,
            projectContext,
            feState,
            collectEdgesMap,
            runtimeState,
            outgoing,
          });

          const nextDoneEdges = (outgoing.get(forEachNodeId) || []).filter(
            (edge) => !edge.sourceHandle || edge.sourceHandle === 'done',
          );
          const mergedQueue = [];
          for (const target of [
            ...nextDoneEdges.map((edge) => edge.target),
            ...collectTargets,
          ]) {
            if (target && !mergedQueue.includes(target)) {
              mergedQueue.push(target);
            }
          }
          runtimeState.queue = mergedQueue;
          await this.driveExecution(instanceId);
          return;
        }

        const failedItem = feState.iterationItems.find((it) => it.status === 'failed');
        const hasFailures = Boolean(failedItem);
        const nextFeStatus = hasFailures ? 'failed' : 'completed';
        this.updateNodeState({
          instanceId,
          projectId: projectContext.projectId,
          node: forEachNode,
          executionId: feExecId,
          status: nextFeStatus,
          error: hasFailures ? failedItem.error || { message: 'Có phần tử ForEach thất bại.' } : null,
          output: { done: donePayload },
          progress: {
            completed: donePayload.completedCount,
            total: feState.items.length,
            message: `Hoàn tất ${donePayload.completedCount}/${feState.items.length} phần tử`,
          },
          metadata: {
            iterations: deepCloneJsonSafe(feState.iterationItems),
          },
        });
        this.store.updateWorkflowInstanceStatus(
          instanceId,
          hasFailures ? 'failed' : 'completed',
          {
            ended: true,
            metadata: {
              ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
              actor,
              runtimeState: serializeRuntimeState(runtimeState),
            },
          },
        );
        this.emitEvent(hasFailures ? 'execution.failed' : 'execution.completed', {
          projectId: projectContext.projectId,
          entityId: instanceId,
          actorId: actor,
          payload: { instanceId, status: hasFailures ? 'failed' : 'completed' },
        });
      } catch (retryErr) {
        const failAtIso = new Date().toISOString();
        for (const targetIdx of targetIndices) {
          if (feState.iterationItems[targetIdx]?.status === 'running') {
            feState.results[targetIdx] = {
              index: targetIdx,
              status: 'failed',
              message: retryErr.message,
            };
            feState.iterationItems[targetIdx] = {
              ...feState.iterationItems[targetIdx],
              status: 'failed',
              error: {
                message: retryErr.message,
                code: retryErr.code || 'ITERATION_FAILED',
              },
              updatedAt: failAtIso,
            };
          }
        }
        this.updateNodeState({
          instanceId,
          projectId: projectContext.projectId,
          node: forEachNode,
          executionId: feExecId,
          status: 'failed',
          error: {
            message: retryErr.message,
            code: retryErr.code || 'ITERATION_FAILED',
          },
          metadata: {
            iterations: deepCloneJsonSafe(feState.iterationItems),
          },
        });
        this.store.updateWorkflowInstanceStatus(instanceId, 'failed', {
          ended: true,
          error: {
            message: retryErr.message,
            code: retryErr.code || 'ITERATION_FAILED',
          },
          metadata: {
            ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
            actor,
            runtimeState: serializeRuntimeState(runtimeState),
          },
        });
        this.emitEvent('execution.failed', {
          projectId: projectContext.projectId,
          entityId: instanceId,
          actorId: actor,
          payload: { instanceId, error: retryErr.message },
        });
      } finally {
        this.releaseRunLease(instanceId);
        this.activeRuns.delete(instanceId);
      }
    };

    const completionPromise = runRetry();
    runEntry.completionPromise = completionPromise;
    if (awaitCompletion) {
      await completionPromise;
    }

    return this.getInstanceState(instanceId);
  }

  /**
   * Chạy lại workflow từ một block bất kỳ (giữ nguyên output của các block upstream đã xong).
   * Cho phép truyền `updatedGraph` mới nhất nếu người dùng vừa chỉnh sửa thông số trên block lỗi.
   */
  async retryFromNode({
    instanceId,
    nodeId,
    updatedGraph = null,
    actor = 'user-ui',
    awaitCompletion = false,
  }) {
    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }
    if (instance.status === 'running') {
      throw new Error(
        `Workflow "${instanceId}" đang chạy, vui lòng chờ hoặc dừng trước khi chạy lại.`,
      );
    }

    const savedRuntime = instance.metadata?.runtimeState;
    const baseGraph = updatedGraph || instance.metadata?.graph;
    if (!baseGraph || !savedRuntime) {
      throw new Error(`Thiếu dữ liệu runtimeState để chạy lại "${instanceId}".`);
    }

    if (updatedGraph) {
      const validation = validateWorkflowGraph(updatedGraph, {
        scenarioRegistry: this.scenarioRegistry,
      });
      if (!validation.valid) {
        throw new Error(
          `Workflow cấu hình không hợp lệ: ${validation.errors.join(' ')}`,
        );
      }
    }

    const activeGraph = deepCloneJsonSafe(baseGraph);
    const nodeMap = new Map(
      (activeGraph.nodes || []).map((n) => [n.id, n]),
    );
    if (!nodeMap.has(nodeId)) {
      throw new Error(`Không tìm thấy block "${nodeId}" trong workflow.`);
    }

    const { incoming, outgoing } = buildAdjacency(activeGraph);
    const { bodyByForEach, collectEdgesByForEach } = collectForEachSubgraphs(
      activeGraph,
      outgoing,
    );

    // Nếu block nằm trong thân vòng lặp `ForEach` (nhánh `item`),
    // chạy lại từ chính `ForEach` để truyền đủ danh sách item.
    let targetNodeId = nodeId;
    for (const candidate of activeGraph.nodes || []) {
      if (candidate.type !== FLOW_NODE_TYPES.FOR_EACH) continue;
      if (candidate.id === nodeId) {
        targetNodeId = candidate.id;
        break;
      }
      const bodyIds = bodyByForEach.get(candidate.id) || new Set();
      if (bodyIds.has(nodeId)) {
        targetNodeId = candidate.id;
        break;
      }
      const isCollectBoundary = collectEdgesByForEach
        .get(candidate.id)
        ?.has(nodeId);
      if (
        isCollectBoundary &&
        !savedRuntime.forEachStates?.[candidate.id]?.collectedByNode?.[nodeId]
      ) {
        targetNodeId = candidate.id;
        break;
      }
    }

    const compileValidation = validateWorkflowGraph(activeGraph, {
      taskExecutorRegistry: this.taskRunner?.registry,
      strictCompile: true,
      entryNodeId: targetNodeId,
    });
    if (!compileValidation.valid) {
      throw new Error(
        `Workflow Graph không hợp lệ trước khi chạy lại: ${compileValidation.errors.join('; ')}`,
      );
    }

    // Kiểm tra các block upstream nối vào targetNodeId đã có output chưa
    const conditionalPorts = new Set([
      'true',
      'false',
      'approved',
      'rejected',
      'valid',
      'invalid',
    ]);
    const isBehindConditionalBranch = (startId) => {
      const visited = new Set();
      const stack = [startId];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur || visited.has(cur)) continue;
        visited.add(cur);
        for (const edge of incoming.get(cur) || []) {
          if (edge.sourceHandle && conditionalPorts.has(edge.sourceHandle)) {
            return true;
          }
          stack.push(edge.source);
        }
      }
      return false;
    };
    const savedOutputs = savedRuntime.nodeOutputs || {};
    const incomingToTarget = (incoming.get(targetNodeId) || []).filter(
      (edge) => nodeMap.get(edge.source)?.type !== FLOW_NODE_TYPES.NOTE,
    );
    if (incomingToTarget.length > 0) {
      const hasAnyUpstreamOutput = incomingToTarget.some((edge) =>
        Object.prototype.hasOwnProperty.call(savedOutputs, edge.source),
      );
      if (!hasAnyUpstreamOutput) {
        const firstSourceId = incomingToTarget[0].source;
        const upstreamLabel =
          nodeMap.get(firstSourceId)?.data?.label || firstSourceId;
        throw new Error(
          `Chưa có dữ liệu từ block phía trước "${upstreamLabel}". Hãy chạy lại từ "${upstreamLabel}" hoặc chạy lại toàn bộ Flow.`,
        );
      }
      for (const edge of incomingToTarget) {
        if (edge.targetHandle && edge.targetHandle !== 'trigger') {
          const hasOut = Object.prototype.hasOwnProperty.call(
            savedOutputs,
            edge.source,
          );
          const hasVisited = (savedRuntime.visitCounts?.[edge.source] || 0) > 0;
          if (!hasOut && !hasVisited && !isBehindConditionalBranch(edge.source)) {
            const upstreamLabel =
              nodeMap.get(edge.source)?.data?.label || edge.source;
            throw new Error(
              `Block phía trước "${upstreamLabel}" mới được thêm hoặc chưa có dữ liệu chạy. Hãy chạy lại từ "${upstreamLabel}" trước.`,
            );
          }
        }
      }
    }

    const startNode = (activeGraph.nodes || []).find(
      (n) => n.type === FLOW_NODE_TYPES.START,
    );
    const mergedVariables = {
      ...(savedRuntime.variables || {}),
      ...(startNode?.data?.variables || {}),
    };

    const projectContext = instance.projectContext;
    const lease = this.acquireGuard(projectContext, instanceId);
    const abortController = new AbortController();

    const downstreamIds = collectSubgraphNodes(
      [{ target: targetNodeId }],
      outgoing,
    );
    const existingActs = this.store.listWorkflowActivityStates(instanceId);
    const existingCountMap = new Map();
    for (const act of existingActs) {
      existingCountMap.set(
        act.activityId,
        (existingCountMap.get(act.activityId) || 0) + 1,
      );
    }
    const retryBaselineCounts = {
      ...(savedRuntime.retryBaselineCounts || {}),
    };
    for (const clearId of downstreamIds) {
      retryBaselineCounts[clearId] = existingCountMap.get(clearId) || 0;
    }

    const runtimeState = {
      graph: activeGraph,
      variables: mergedVariables,
      nodeOutputs: { ...(savedRuntime.nodeOutputs || {}) },
      displayOutputs: { ...(savedRuntime.displayOutputs || {}) },
      visitCounts: { ...(savedRuntime.visitCounts || {}) },
      forEachStates: deepCloneJsonSafe(savedRuntime.forEachStates || {}),
      sessionCounters: deepCloneJsonSafe(savedRuntime.sessionCounters || {}),
      sessionSlots: deepCloneJsonSafe(savedRuntime.sessionSlots || {}),
      retryBaselineCounts,
      queue: [targetNodeId],
      waitingNodeId: null,
      audioRunDirectory: savedRuntime.audioRunDirectory || null,
    };

    for (const clearId of downstreamIds) {
      delete runtimeState.nodeOutputs[clearId];
      delete runtimeState.displayOutputs[clearId];
      delete runtimeState.forEachStates[clearId];
    }

    try {
      this.store.transaction(() => {
        this.store.replaceWaitingActivities(instanceId, []);
        this.store.updateWorkflowInstanceStatus(instanceId, 'running', {
          error: null,
          metadata: {
            ...(instance.metadata || {}),
            graph: activeGraph,
            runtimeState: serializeRuntimeState(runtimeState),
          },
        });
      });
    } catch (error) {
      if (lease && this.executionGuard) {
        this.executionGuard.release(lease);
      }
      throw error;
    }

    this.emitEvent('workflow.node.retried', {
      projectId: projectContext.projectId,
      entityId: instanceId,
      actorId: actor,
      payload: {
        instanceId,
        requestedNodeId: nodeId,
        targetNodeId,
      },
    });

    const runEntry = {
      abortController,
      lease,
      runtimeState,
      projectContext,
      definitionId: instance.definitionId,
      definitionVersion: instance.definitionVersion,
      completionPromise: null,
    };
    this.activeRuns.set(instanceId, runEntry);

    const completionPromise = this.driveExecution(instanceId).catch((error) => {
      this.logger?.error?.(
        `[GraphWorkflowEngine] Lỗi retryFromNode ${instanceId} (${targetNodeId}):`,
        error,
      );
    });
    runEntry.completionPromise = completionPromise;

    if (awaitCompletion) {
      await completionPromise;
    }

    return this.getInstanceState(instanceId);
  }

  #markPendingActivitiesFailed(instanceId, errPayload, extraMeta = {}) {
    if (typeof this.store.listWorkflowActivityStates !== 'function') return;
    const activities = this.store.listWorkflowActivityStates(instanceId) || [];
    for (const act of activities) {
      if (act.status === 'running' || act.status === 'pending') {
        const nextIterations = Array.isArray(act.metadata?.iterations)
          ? act.metadata.iterations.map((item) =>
              item && (item.status === 'running' || item.status === 'pending')
                ? {
                    ...item,
                    status: 'failed',
                    error: errPayload,
                    updatedAt: new Date().toISOString(),
                  }
                : item,
            )
          : act.metadata?.iterations;
        this.store.upsertWorkflowActivityState({
          instanceId,
          activityId: act.activityId,
          executionId: act.executionId,
          type: act.type,
          name: act.name,
          taskType: act.taskType,
          status: 'failed',
          progress: act.progress,
          output: act.output,
          error: errPayload,
          metadata: {
            ...(act.metadata || {}),
            ...extraMeta,
            ...(nextIterations !== undefined
              ? { iterations: nextIterations }
              : {}),
          },
        });
      }
    }
  }

  abortAllActiveRunsForShutdown() {
    const activeEntries = [...this.activeRuns.entries()];
    const shutdownError = {
      code: 'WORKFLOW_INTERRUPTED_ON_QUIT',
      message:
        'Ứng dụng đã đóng khi luồng đang chạy. Bạn có thể bấm Retry hoặc chạy lại.',
    };

    for (const [instanceId, entry] of activeEntries) {
      try {
        entry?.abortController?.abort(new Error('Ứng dụng đang đóng.'));
      } catch {
        // Bỏ qua lỗi abort signal khi tắt app
      }

      try {
        this.store.transaction(() => {
          const instance = this.store.getWorkflowInstance(instanceId);
          if (
            instance &&
            ['created', 'running', 'cancelling'].includes(instance.status)
          ) {
            this.#markPendingActivitiesFailed(instanceId, shutdownError, {
              interruptedOnQuit: true,
            });
            this.store.updateWorkflowInstanceStatus(instanceId, 'failed', {
              ended: true,
              error: shutdownError,
            });
          }
        });
      } catch (err) {
        this.logger?.warn?.(
          `[GraphWorkflowEngine] Không thể cập nhật trạng thái đóng app cho ${instanceId}:`,
          err?.message || err,
        );
      }

      try {
        this.releaseRunLease(instanceId);
      } catch {
        // Ignore lease release errors during shutdown
      }
      this.activeRuns.delete(instanceId);
    }
  }

  async cancel(instanceId) {
    const active = this.activeRuns.get(instanceId);
    if (active) {
      active.abortController.abort(new Error('Workflow bị hủy theo yêu cầu.'));
      await active.completionPromise;
      return this.getInstanceState(instanceId);
    }

    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }

    if (
      [
        'waiting',
        'created',
        'running',
        'cancelling',
        'needs-reconciliation',
      ].includes(instance.status)
    ) {
      const cancelError = {
        message:
          instance.status === 'waiting'
            ? 'Workflow bị hủy khi đang chờ duyệt.'
            : 'Workflow đã được dừng theo yêu cầu.',
        code: 'WORKFLOW_CANCELLED',
      };
      this.store.transaction(() => {
        this.store.replaceWaitingActivities(instanceId, []);
        this.#markPendingActivitiesFailed(instanceId, cancelError);
        this.store.updateWorkflowInstanceStatus(instanceId, 'cancelled', {
          ended: true,
          error: cancelError,
        });
      });
      this.emitEvent('execution.failed', {
        projectId: instance.projectContext.projectId,
        entityId: instanceId,
        payload: {
          instanceId,
          status: 'cancelled',
        },
      });
    }

    return this.getInstanceState(instanceId);
  }

  getInstanceState(instanceId) {
    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) return null;

    return {
      instance,
      nodeStates: this.store.listWorkflowActivityStates(instanceId),
      waitingTasks: this.store.listWaitingActivities(instanceId),
      userActions: this.store.listWorkflowUserActions(instanceId),
      displayOutputs: instance.metadata?.runtimeState?.displayOutputs || {},
      retryBaselineCounts: instance.metadata?.runtimeState?.retryBaselineCounts || {},
    };
  }
}

module.exports = {
  GraphWorkflowEngine,
};
