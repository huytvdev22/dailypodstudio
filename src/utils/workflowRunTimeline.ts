import type {
  ConversationMessage,
  ConversationMessageRole,
  WorkflowActivityState,
  WorkflowDisplayOutput,
  WorkflowGraphNodeData,
} from '../types';

export interface MessageLengthMetrics {
  lineCount: number;
  charCount: number;
  isCollapsible: boolean;
  defaultExpanded: boolean;
}

const USER_LINE_THRESHOLD = 4;
const USER_CHAR_THRESHOLD = 260;
const ASSISTANT_LINE_THRESHOLD = 10;
const ASSISTANT_CHAR_THRESHOLD = 650;

const USER_PREVIEW_MAX_LINES = 8;
const USER_PREVIEW_MAX_CHARS = 600;
const ASSISTANT_PREVIEW_MAX_LINES = 18;
const ASSISTANT_PREVIEW_MAX_CHARS = 1400;

/**
 * Cắt gọn nội dung chỉ đủ phần hiển thị khi thu gọn, tránh đưa hàng chục nghìn
 * ký tự/dòng vào DOM hoặc Markdown parser khi chưa bấm "Xem đầy đủ".
 */
export function sliceMessagePreview(
  content: string,
  role: ConversationMessageRole | string,
): string {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  const isUser = role === 'user';
  const maxLines = isUser ? USER_PREVIEW_MAX_LINES : ASSISTANT_PREVIEW_MAX_LINES;
  const maxChars = isUser ? USER_PREVIEW_MAX_CHARS : ASSISTANT_PREVIEW_MAX_CHARS;

  if (normalized.length <= maxChars) {
    const lines = normalized.split('\n');
    if (lines.length <= maxLines) {
      return normalized;
    }
    return lines.slice(0, maxLines).join('\n');
  }

  const head = normalized.slice(0, maxChars);
  const lines = head.split('\n');
  if (lines.length <= maxLines) {
    return head;
  }
  return lines.slice(0, maxLines).join('\n');
}

/**
 * Tính toán ngưỡng thu gọn thông minh theo vai trò tin nhắn và vị trí mới nhất.
 * - Prompt gửi đi (user): thu gọn khi > 4 dòng hoặc > 260 ký tự.
 * - AI trả về (assistant): thu gọn khi > 10 dòng hoặc > 650 ký tự,
 *   nhưng riêng tin AI mới nhất mặc định giữ mở sẵn để đọc/duyệt ngay.
 */
export function computeMessageCollapseMetrics(
  content: string,
  role: ConversationMessageRole | string,
  isLatestAssistant = false,
): MessageLengthMetrics {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  const lineCount = normalized ? normalized.split('\n').length : 0;
  const charCount = normalized.length;

  const isUser = role === 'user';
  const isCollapsible = isUser
    ? lineCount > USER_LINE_THRESHOLD || charCount > USER_CHAR_THRESHOLD
    : lineCount > ASSISTANT_LINE_THRESHOLD || charCount > ASSISTANT_CHAR_THRESHOLD;

  const defaultExpanded = !isCollapsible || (!isUser && Boolean(isLatestAssistant));

  return {
    lineCount,
    charCount,
    isCollapsible,
    defaultExpanded,
  };
}

export function countWords(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return clean.split(/\s+/).length;
}

export function formatDurationMs(
  startedAt?: string | null,
  endedAt?: string | null,
): string {
  if (!startedAt) return '';
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return '';
  const endMs = endedAt ? Date.parse(endedAt) : Date.now();
  if (!Number.isFinite(endMs) || endMs < startMs) return '';
  const diffMs = endMs - startMs;
  if (diffMs < 1000) return `${Math.max(1, Math.round(diffMs))}ms`;
  const totalSeconds = diffMs / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.round(totalSeconds % 60);
  return `${mins}m ${secs}s`;
}

export function formatMessageTime(iso: string): string {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function formatStepIoPreview(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function sortActivitiesChronologically(
  nodeStates: WorkflowActivityState[] = [],
): WorkflowActivityState[] {
  return nodeStates
    .map((act, index) => ({ act, index }))
    .sort((a, b) => {
      const aTime = a.act.startedAt ? Date.parse(a.act.startedAt) : NaN;
      const bTime = b.act.startedAt ? Date.parse(b.act.startedAt) : NaN;
      if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
        return aTime - bTime;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.act);
}

/**
 * Ghép đúng các ConversationMessage thuộc về một activity trong Timeline.
 * Ưu tiên khớp chính xác theo `nodeId` (và `runId` nếu cùng node chạy nhiều lần),
 * fallback theo `runId` cho dữ liệu cũ chưa ghi `nodeId`.
 */
export function resolveMessagesForActivity(
  act: WorkflowActivityState,
  allMessages: ConversationMessage[],
  hasDuplicateNodeExecutions: boolean,
): ConversationMessage[] {
  const actNodeId = act.activityId;
  const actRunId =
    typeof act.metadata?.runId === 'string' && act.metadata.runId.trim()
      ? act.metadata.runId.trim()
      : null;
  const startMs = act.startedAt ? Date.parse(act.startedAt) : NaN;
  const endMs = act.endedAt ? Date.parse(act.endedAt) : NaN;

  return allMessages.filter((msg) => {
    const metaNodeId =
      typeof msg.metadata?.nodeId === 'string' ? msg.metadata.nodeId : null;
    const metaRunId =
      typeof msg.metadata?.runId === 'string' ? msg.metadata.runId : null;

    if (act.type === 'flow.human-review') {
      if (
        msg.sourceType !== 'human-review-chat' &&
        msg.sourceType !== 'context-recovery'
      ) {
        return false;
      }
      if (metaNodeId === actNodeId) {
        if (hasDuplicateNodeExecutions && Number.isFinite(startMs)) {
          const msgMs = Date.parse(msg.createdAt);
          if (Number.isFinite(msgMs)) {
            if (msgMs + 2000 < startMs) return false;
            if (Number.isFinite(endMs) && msgMs - 2000 > endMs) return false;
          }
        }
        return true;
      }
      return false;
    }

    if (metaNodeId && metaNodeId === actNodeId) {
      if (actRunId && metaRunId && actRunId !== metaRunId) {
        return false;
      }
      if (!actRunId && metaRunId) {
        return false;
      }
      if (hasDuplicateNodeExecutions && !metaRunId && Number.isFinite(startMs)) {
        const msgMs = Date.parse(msg.createdAt);
        if (Number.isFinite(msgMs)) {
          if (msgMs + 2000 < startMs) return false;
          if (Number.isFinite(endMs) && msgMs - 2000 > endMs) return false;
        }
      }
      return true;
    }

    if (!metaNodeId && actRunId && metaRunId && actRunId === metaRunId) {
      return true;
    }

    return false;
  });
}

function previewCompactValue(val: unknown): string {
  if (val === undefined || val === null) return '—';
  if (typeof val === 'string') {
    const clean = val.replace(/\s+/g, ' ').trim();
    if (!clean) return '(chuỗi rỗng)';
    if (clean.length > 60) {
      return `${countWords(clean)} từ (${clean.slice(0, 38)}…)`;
    }
    return `"${clean}"`;
  }
  if (Array.isArray(val)) return `Mảng (${val.length} phần tử)`;
  if (typeof val === 'object') {
    const keys = Object.keys(val as Record<string, unknown>);
    return `Object (${keys.length} trường)`;
  }
  return String(val);
}

/**
 * Tạo dòng tóm tắt ngắn gọn cho 1 step trong Timeline (đặc biệt cho các bước kỹ thuật 1 dòng).
 */
export function buildActivitySummary(
  act: WorkflowActivityState,
  nodeData?: WorkflowGraphNodeData,
  displayOutput?: WorkflowDisplayOutput,
): string {
  if (act.error?.message) {
    return act.error.message;
  }

  switch (act.type) {
    case 'flow.start':
      return 'Khởi chạy Flow';
    case 'flow.variable': {
      const varName = String(nodeData?.variableName || '').trim();
      const modeLabel = nodeData?.mode === 'get' ? 'Get' : 'Set';
      const valPreview = previewCompactValue(act.output?.value);
      return varName
        ? `${modeLabel} vars.${varName} = ${valPreview}`
        : `${modeLabel} biến Flow = ${valPreview}`;
    }
    case 'podcast.script-split':
    case 'flow.speaker-split': {
      const chunks = Array.isArray(act.output?.chunks)
        ? act.output.chunks.length
        : Number(act.output?.totalChunks || 0);
      return chunks > 0
        ? `Đã chia thành ${chunks} đoạn`
        : act.progress?.message || 'Hoàn tất chia đoạn';
    }
    case 'flow.file-write': {
      const rel =
        (typeof act.output?.relativePath === 'string' && act.output.relativePath) ||
        nodeData?.relativePath ||
        '';
      return rel ? `Đã lưu ${rel}` : 'Đã ghi tệp dự án';
    }
    case 'flow.notify': {
      const done = act.output?.done as
        | { delivered?: boolean; hasFailures?: boolean; failedChannels?: string[] }
        | undefined;
      if (done?.hasFailures && Array.isArray(done.failedChannels)) {
        return `Đã gửi (lỗi: ${done.failedChannels.join(', ')})`;
      }
      if (done?.delivered) {
        return 'Đã gửi thông báo thành công';
      }
      return 'Đã xử lý bước thông báo';
    }
    case 'flow.file-read': {
      const rel =
        (typeof act.output?.relativePath === 'string' && act.output.relativePath) ||
        nodeData?.relativePath ||
        '';
      return rel ? `Đã đọc ${rel}` : 'Đã đọc tệp';
    }
    case 'podcast.capcut-parser': {
      const meta = (act.metadata || {}) as {
        draftName?: string;
        phraseCount?: number;
        wordCount?: number;
        durationSeconds?: number;
        hasWordTiming?: boolean;
      };
      const draftLabel = String(meta.draftName || nodeData?.draftName || '').trim();
      const phrases = Number(meta.phraseCount || 0);
      const words = Number(meta.wordCount || 0);
      const secs = Number(meta.durationSeconds || 0);
      const mins = Math.floor(secs / 60);
      const remSecs = secs % 60;
      const durText = mins > 0 ? `${mins}m${remSecs}s` : `${remSecs}s`;
      if (phrases > 0) {
        const wordPart =
          meta.hasWordTiming === false ? 'không word timing' : `${words} chữ`;
        return `${draftLabel ? `${draftLabel} · ` : ''}${phrases} câu · ${wordPart} · ${durText}`;
      }
      return draftLabel ? `Đã parse ${draftLabel}` : 'Đã trích xuất phụ đề CapCut';
    }
    case 'podcast.srt-validate': {
      const report = (act.output?.report || act.output?.invalid || null) as {
        isValid?: boolean;
        errorCount?: number;
        fixableCount?: number;
        fixedCount?: number;
        blockCount?: number;
        label?: string;
      } | null;
      if (!report) {
        return 'Đã kiểm tra SRT';
      }
      const prefix = report.label ? `${report.label} · ` : '';
      if (report.isValid) {
        const fixNote =
          report.fixedCount && report.fixedCount > 0
            ? ` (đã sửa ${report.fixedCount})`
            : '';
        return `${prefix}Hợp lệ · ${report.blockCount || 0} block${fixNote}`;
      }
      const fixableNote =
        report.fixableCount && report.fixableCount > 0
          ? ` (${report.fixableCount} Quick Fix)`
          : '';
      return `${prefix}${report.errorCount || 0} lỗi${fixableNote}`;
    }
    case 'podcast.timestamp-review': {
      const metaTr = (act.metadata as Record<string, unknown> | undefined)
        ?.timestampReview as
        | {
            summary?: {
              total?: number;
              okCount?: number;
              issueCount?: number;
              skipCount?: number;
            };
          }
        | undefined;
      const outSummary = (act.output?.summary || metaTr?.summary || null) as {
        total?: number;
        okCount?: number;
        issueCount?: number;
        skipCount?: number;
      } | null;
      const total = outSummary?.total ?? 0;
      if (act.status === 'waiting') {
        return total > 0
          ? `Đang chờ nghe review ${total} mốc timestamp`
          : 'Đang chờ nghe review các mốc timestamp';
      }
      if (outSummary && total > 0) {
        return `${total} mốc · ${outSummary.okCount || 0} Đúng · ${outSummary.issueCount || 0} Sai`;
      }
      return 'Đã hoàn tất Timestamp Review';
    }
    case 'flow.condition':
      return act.output?.true !== undefined ? 'Nhánh: true' : 'Nhánh: false';
    case 'flow.collect': {
      const items = act.output?.items;
      return Array.isArray(items)
        ? `Đã gom ${items.length} kết quả`
        : 'Đã gom kết quả vòng lặp';
    }
    case 'flow.display': {
      const val = displayOutput?.data ?? act.metadata?.inputPreview;
      return val !== undefined ? previewCompactValue(val) : 'Hiển thị kết quả';
    }
    case 'flow.human-review': {
      if (act.status === 'waiting') {
        return 'Đang chờ người dùng duyệt hoặc nhắn AI tinh chỉnh';
      }
      if (act.output?.rejected !== undefined) {
        return `Đã từ chối · ${String(act.output.rejected)}`;
      }
      if (act.output?.approved !== undefined) {
        const approved = act.output.approved;
        if (Array.isArray(approved)) {
          return `Đã phê duyệt · ${approved.length} mục`;
        }
        if (approved && typeof approved === 'object') {
          const maybeObj = approved as { fileName?: string; relativePath?: string };
          if (maybeObj.relativePath) {
            return `Đã phê duyệt · ${maybeObj.fileName || maybeObj.relativePath}`;
          }
        }
        const text =
          typeof approved === 'string'
            ? approved
            : formatStepIoPreview(approved);
        return `Đã phê duyệt · ${countWords(text).toLocaleString('vi-VN')} từ`;
      }
      return 'Đã xử lý Human Review';
    }
    case 'flow.for-each': {
      const iterations = Array.isArray(act.metadata?.iterations)
        ? act.metadata.iterations
        : [];
      if (iterations.length > 0) {
        const done = iterations.filter((it) => it.status === 'completed').length;
        const failed = iterations.filter((it) => it.status === 'failed').length;
        return failed > 0
          ? `${done}/${iterations.length} xong · ${failed} lỗi`
          : `${done}/${iterations.length} phần tử hoàn tất`;
      }
      return act.progress?.message || 'Vòng lặp ForEach';
    }
    case 'podcast.tts-chunk': {
      const rawAudio = (act.output?.audio || act.output?.asset) as
        | { relativePath?: string; duration?: number | null }
        | undefined;
      if (rawAudio?.relativePath) {
        const fileName = rawAudio.relativePath.split('/').pop() || rawAudio.relativePath;
        return rawAudio.duration ? `${fileName} (${rawAudio.duration}s)` : fileName;
      }
      return act.progress?.message || 'Tạo audio TTS';
    }
    case 'podcast.image-generate': {
      const rawImg = (act.output?.image || act.output?.asset) as
        | {
            relativePath?: string;
            fileName?: string;
            width?: number | null;
            height?: number | null;
            mode?: string;
          }
        | undefined;
      if (rawImg?.relativePath) {
        const fileName = rawImg.fileName || rawImg.relativePath.split('/').pop() || rawImg.relativePath;
        const dims =
          rawImg.width && rawImg.height ? ` (${rawImg.width}×${rawImg.height})` : '';
        return `${fileName}${dims}`;
      }
      return act.progress?.message || 'Tạo ảnh Gemini Web';
    }
    case 'podcast.send-prompt': {
      const rawResp = act.output?.response;
      if (typeof rawResp === 'string' && rawResp.trim()) {
        return `${countWords(rawResp).toLocaleString('vi-VN')} từ`;
      }
      if (rawResp && typeof rawResp === 'object') {
        return 'JSON response';
      }
      return act.progress?.message || 'Gửi prompt AI';
    }
    default:
      return act.progress?.message || 'Hoàn tất bước';
  }
}

export function resolveSourceBadgeLabel(msg: ConversationMessage): string {
  const stepSeq = msg.metadata?.stepSequence;
  switch (msg.sourceType) {
    case 'scenario-step':
      return stepSeq ? `Run Scenario · Bước #${stepSeq}` : 'Run Scenario';
    case 'send-prompt':
      return 'Send Prompt';
    case 'human-review-chat':
      return 'Human Review';
    case 'context-recovery':
      return 'Khôi phục ngữ cảnh';
    default:
      return 'Thủ công';
  }
}

export interface GraphEdgeRef {
  source: string;
  target: string;
  sourceHandle?: string | null;
}

export interface ImageGenerateViewModel {
  sequence: number | null;
  promptText: string;
  relativePath: string;
  fileName: string | null;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  version: number | null;
  mode: string | null;
  model: string | null;
  aspectRatio: string | null;
  forEachNodeId: string | null;
  itemIndex: number | null;
}

/** Chuẩn hoá thông tin ảnh + liên kết ForEach retry cho step `podcast.image-generate`. */
export function extractImageGenerateViewModel(
  act: WorkflowActivityState,
  orderedActivities: WorkflowActivityState[] = [],
  graphEdges: GraphEdgeRef[] = [],
): ImageGenerateViewModel {
  const itemIndex = parseForEachItemIndex(act.executionId);
  const forEachNodeId =
    itemIndex !== null
      ? resolveParentForEachNodeId(act.activityId, orderedActivities, graphEdges)
      : null;

  const forEachAct = forEachNodeId
    ? orderedActivities.find(
        (candidate) =>
          candidate.type === 'flow.for-each' &&
          candidate.activityId === forEachNodeId,
      )
    : undefined;
  const forEachIter =
    itemIndex !== null && Array.isArray(forEachAct?.metadata?.iterations)
      ? forEachAct.metadata.iterations.find((it) => it.index === itemIndex)
      : undefined;

  const rawImg =
    asRecord(act.output?.image) ||
    asRecord(act.output?.asset) ||
    asRecord(forEachIter?.asset);
  const meta = asRecord(act.metadata);

  const relativePath = String(
    (typeof rawImg?.relativePath === 'string' && rawImg.relativePath) ||
      (typeof meta?.relativePath === 'string' && meta.relativePath) ||
      '',
  ).trim();

  const fileName =
    typeof rawImg?.fileName === 'string' && rawImg.fileName.trim()
      ? rawImg.fileName.trim()
      : relativePath
        ? relativePath.split('/').pop() || relativePath
        : null;

  const inputObj = asRecord(meta?.inputPreview);
  const promptText = String(
    (typeof rawImg?.revisedPrompt === 'string' && rawImg.revisedPrompt) ||
      (typeof meta?.promptPreview === 'string' && meta.promptPreview) ||
      (typeof inputObj?.prompt === 'string' && inputObj.prompt) ||
      forEachIter?.fullText ||
      forEachIter?.textPreview ||
      '',
  ).trim();

  return {
    sequence: itemIndex !== null ? itemIndex + 1 : null,
    promptText,
    relativePath,
    fileName,
    width:
      typeof rawImg?.width === 'number' && Number.isFinite(rawImg.width)
        ? rawImg.width
        : null,
    height:
      typeof rawImg?.height === 'number' && Number.isFinite(rawImg.height)
        ? rawImg.height
        : null,
    sizeBytes:
      typeof rawImg?.sizeBytes === 'number' && Number.isFinite(rawImg.sizeBytes)
        ? rawImg.sizeBytes
        : null,
    version:
      typeof rawImg?.version === 'number' && Number.isFinite(rawImg.version)
        ? rawImg.version
        : null,
    mode: typeof rawImg?.mode === 'string' ? rawImg.mode : null,
    model: typeof rawImg?.model === 'string' ? rawImg.model : null,
    aspectRatio:
      typeof rawImg?.aspectRatio === 'string' ? rawImg.aspectRatio : null,
    forEachNodeId,
    itemIndex,
  };
}

export interface TtsChunkViewModel {
  sequence: number | null;
  speaker: string | null;
  scriptText: string;
  audioRelativePath: string;
  audioFileName: string | null;
  audioDuration: number | null;
  forEachNodeId: string | null;
  itemIndex: number | null;
}

/** Tách chỉ số item trong vòng lặp ForEach từ executionId (`...:item-2` hoặc `...:item-2:r1`). */
export function parseForEachItemIndex(executionId?: string | null): number | null {
  if (!executionId) return null;
  const match = /:item-(\d+)(?::r\d+)?$/.exec(executionId);
  if (!match) return null;
  const idx = Number(match[1]);
  return Number.isInteger(idx) && idx >= 0 ? idx : null;
}

/** Tách key gốc và số lần retry từ executionId của phần tử ForEach (`...:item-2:r3`). */
export function parseForEachRetryMeta(
  executionId?: string | null,
): { baseExecutionId: string; retryAttempt: number } | null {
  if (!executionId) return null;
  const match = /^(.+:item-\d+)(?::r(\d+))?$/.exec(executionId);
  if (!match) return null;
  const retryAttempt = match[2] ? Number(match[2]) : 0;
  return {
    baseExecutionId: match[1],
    retryAttempt: Number.isInteger(retryAttempt) && retryAttempt >= 0 ? retryAttempt : 0,
  };
}

/**
 * Với các phần tử ForEach đã được retry (`:r1`, `:r2`, ...), chỉ giữ lại bản ghi
 * lần chạy mới nhất của từng cặp `(nodeId, itemIndex)` để Timeline không bị phình
 * và không tính các lần lỗi cũ vào tổng số bước.
 */
export function collapseForEachRetryActivities(
  activities: WorkflowActivityState[] = [],
): WorkflowActivityState[] {
  const bestByBaseId = new Map<
    string,
    { retryAttempt: number; orderIndex: number; executionId: string }
  >();

  activities.forEach((act, index) => {
    const meta = parseForEachRetryMeta(act.executionId);
    if (!meta) return;
    const prev = bestByBaseId.get(meta.baseExecutionId);
    if (
      !prev ||
      meta.retryAttempt > prev.retryAttempt ||
      (meta.retryAttempt === prev.retryAttempt && index >= prev.orderIndex)
    ) {
      bestByBaseId.set(meta.baseExecutionId, {
        retryAttempt: meta.retryAttempt,
        orderIndex: index,
        executionId: act.executionId,
      });
    }
  });

  return activities.filter((act) => {
    const meta = parseForEachRetryMeta(act.executionId);
    if (!meta) return true;
    const best = bestByBaseId.get(meta.baseExecutionId);
    return !best || best.executionId === act.executionId;
  });
}

/**
 * Tìm block `flow.for-each` cha thực sự sinh ra activity hiện tại.
 * Duyệt đồ thị đi ra từ cổng `item` (mặc định không qua cổng `done`); nếu không có graphEdges
 * sẽ fallback về block `flow.for-each` duy nhất trong runtime hiện tại.
 */
export function resolveParentForEachNodeId(
  targetNodeId: string,
  orderedActivities: WorkflowActivityState[],
  graphEdges: GraphEdgeRef[] = [],
): string | null {
  const forEachActivities = orderedActivities.filter(
    (act) => act.type === 'flow.for-each',
  );
  if (forEachActivities.length === 0) return null;

  if (graphEdges.length > 0) {
    const outgoingMap = new Map<string, GraphEdgeRef[]>();
    for (const edge of graphEdges) {
      const list = outgoingMap.get(edge.source) || [];
      list.push(edge);
      outgoingMap.set(edge.source, list);
    }

    for (const feAct of forEachActivities) {
      const visited = new Set<string>();
      const queue: string[] = [];
      for (const edge of outgoingMap.get(feAct.activityId) || []) {
        if (edge.sourceHandle === 'done') continue;
        queue.push(edge.target);
      }
      while (queue.length > 0) {
        const curr = queue.shift()!;
        if (curr === targetNodeId) {
          return feAct.activityId;
        }
        if (visited.has(curr)) continue;
        visited.add(curr);
        for (const nextEdge of outgoingMap.get(curr) || []) {
          queue.push(nextEdge.target);
        }
      }
    }
    return null;
  }

  return forEachActivities.length === 1 ? forEachActivities[0].activityId : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Chuẩn hoá script + file audio + liên kết ForEach retry cho một step `podcast.tts-chunk`. */
export function extractTtsChunkViewModel(
  act: WorkflowActivityState,
  orderedActivities: WorkflowActivityState[] = [],
  graphEdges: GraphEdgeRef[] = [],
): TtsChunkViewModel {
  const itemIndex = parseForEachItemIndex(act.executionId);
  const forEachNodeId =
    itemIndex !== null
      ? resolveParentForEachNodeId(act.activityId, orderedActivities, graphEdges)
      : null;

  const forEachAct = forEachNodeId
    ? orderedActivities.find(
        (candidate) =>
          candidate.type === 'flow.for-each' &&
          candidate.activityId === forEachNodeId,
      )
    : undefined;
  const forEachIter =
    itemIndex !== null && Array.isArray(forEachAct?.metadata?.iterations)
      ? forEachAct.metadata.iterations.find((it) => it.index === itemIndex)
      : undefined;

  const inputObj = asRecord(act.metadata?.inputPreview);
  const chunkObj = asRecord(inputObj?.chunk);
  const inputChunkString =
    typeof inputObj?.chunk === 'string'
      ? inputObj.chunk
      : typeof act.metadata?.inputPreview === 'string'
        ? act.metadata.inputPreview
        : '';

  const rawSequence =
    typeof chunkObj?.sequence === 'number' && Number.isFinite(chunkObj.sequence)
      ? chunkObj.sequence
      : itemIndex !== null
        ? itemIndex + 1
        : null;

  const rawSpeaker =
    typeof chunkObj?.speaker === 'string' && chunkObj.speaker.trim()
      ? chunkObj.speaker.trim()
      : null;

  const scriptText = String(
    (typeof chunkObj?.text === 'string' && chunkObj.text) ||
      (typeof inputObj?.text === 'string' && inputObj.text) ||
      inputChunkString ||
      forEachIter?.fullText ||
      forEachIter?.textPreview ||
      '',
  ).trim();

  const rawAudio = asRecord(act.output?.audio) || asRecord(act.output?.asset);
  const audioRelativePath = String(
    (typeof rawAudio?.relativePath === 'string' && rawAudio.relativePath) ||
      forEachIter?.asset?.relativePath ||
      '',
  ).trim();

  const rawFileName =
    typeof rawAudio?.fileName === 'string' && rawAudio.fileName.trim()
      ? rawAudio.fileName.trim()
      : audioRelativePath
        ? audioRelativePath.split('/').pop() || audioRelativePath
        : null;

  const rawDuration =
    typeof rawAudio?.duration === 'number' && Number.isFinite(rawAudio.duration)
      ? rawAudio.duration
      : typeof forEachIter?.duration === 'number' && Number.isFinite(forEachIter.duration)
        ? forEachIter.duration
        : null;

  return {
    sequence: rawSequence,
    speaker: rawSpeaker,
    scriptText,
    audioRelativePath,
    audioFileName: rawFileName,
    audioDuration: rawDuration,
    forEachNodeId,
    itemIndex,
  };
}
