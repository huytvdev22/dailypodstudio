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
    case 'flow.file-read': {
      const rel =
        (typeof act.output?.relativePath === 'string' && act.output.relativePath) ||
        nodeData?.relativePath ||
        '';
      return rel ? `Đã đọc ${rel}` : 'Đã đọc tệp';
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
        const text =
          typeof act.output.approved === 'string'
            ? act.output.approved
            : formatStepIoPreview(act.output.approved);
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
    default:
      return act.progress?.message || 'Hoàn tất bước';
  }
}

export function resolveSourceBadgeLabel(msg: ConversationMessage): string {
  const stepSeq = msg.metadata?.stepSequence;
  switch (msg.sourceType) {
    case 'scenario-step':
      return stepSeq ? `Run Scenario · Bước #${stepSeq}` : 'Run Scenario';
    case 'human-review-chat':
      return 'Human Review';
    case 'context-recovery':
      return 'Khôi phục ngữ cảnh';
    default:
      return 'Thủ công';
  }
}
