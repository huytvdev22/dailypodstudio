export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  variant?: ToastVariant;
  durationMs?: number;
  persistent?: boolean;
  id?: string;
  action?: ToastAction;
}

export interface ToastRecord {
  id: string;
  message: string;
  variant: ToastVariant;
  durationMs: number;
  persistent: boolean;
  repeatCount: number;
  closing: boolean;
  createdAt: number;
  action?: ToastAction;
}

export const MAX_VISIBLE_TOASTS = 4;
export const DEFAULT_TOAST_DURATION_MS: Record<ToastVariant, number> = {
  info: 3500,
  success: 3500,
  warning: 4500,
  error: 6000,
};
export const RESUME_GRACE_MS = 1500;
export const EXIT_ANIMATION_MS = 180;
export const REDUCED_EXIT_ANIMATION_MS = 80;

/**
 * Suy luận loại thông báo (info / success / warning / error) khi caller chỉ truyền chuỗi thông điệp.
 * Kiểm tra nhóm cảnh báo trước để không bị nhận nhầm các thông báo như "Đồng bộ xong với N cảnh báo".
 */
export function inferToastVariant(message: string): ToastVariant {
  const normalized = message.trim().toLowerCase();
  if (!normalized) return 'info';

  if (
    normalized.includes('cảnh báo') ||
    normalized.startsWith('vui lòng') ||
    normalized.startsWith('chưa có') ||
    normalized.includes('copy thủ công') ||
    normalized.includes('phản hồi trạng thái')
  ) {
    return 'warning';
  }

  if (
    normalized.startsWith('lỗi') ||
    normalized.includes('lỗi ') ||
    normalized.startsWith('không thể') ||
    normalized.startsWith('không kết nối') ||
    normalized.includes('thất bại') ||
    normalized.includes('không hợp lệ')
  ) {
    return 'error';
  }

  if (
    normalized.startsWith('đã ') ||
    normalized.includes('thành công') ||
    normalized.startsWith('gateway sẵn sàng')
  ) {
    return 'success';
  }

  return 'info';
}

export function resolveToastDuration(
  variant: ToastVariant,
  options?: ToastOptions,
): { durationMs: number; persistent: boolean } {
  if (options?.persistent === true || options?.durationMs === 0) {
    return { durationMs: 0, persistent: true };
  }

  if (
    typeof options?.durationMs === 'number' &&
    Number.isFinite(options.durationMs) &&
    options.durationMs > 0
  ) {
    return { durationMs: options.durationMs, persistent: false };
  }

  return {
    durationMs: DEFAULT_TOAST_DURATION_MS[variant],
    persistent: false,
  };
}

export interface UpsertToastResult {
  nextToasts: ToastRecord[];
  activeId: string;
  evictedIds: string[];
  isDuplicate: boolean;
}

/**
 * Thêm hoặc gộp toast trùng lặp vào danh sách hiển thị, đồng thời giới hạn số lượng tối đa.
 */
export function upsertToastRecord(
  current: ToastRecord[],
  payload: {
    id: string;
    message: string;
    variant: ToastVariant;
    durationMs: number;
    persistent: boolean;
    explicitId?: string;
    now: number;
    action?: ToastAction;
  },
  maxVisible = MAX_VISIBLE_TOASTS,
): UpsertToastResult {
  const existingIndex = current.findIndex((item) => {
    if (item.closing) return false;
    if (payload.explicitId) return item.id === payload.explicitId;
    return item.message === payload.message && item.variant === payload.variant;
  });

  if (existingIndex !== -1) {
    const existing = current[existingIndex];
    const updated: ToastRecord = {
      ...existing,
      message: payload.message,
      variant: payload.variant,
      durationMs: payload.durationMs,
      persistent: payload.persistent,
      repeatCount: existing.repeatCount + 1,
      createdAt: payload.now,
      action: payload.action ?? existing.action,
    };
    const nextToasts = [...current];
    nextToasts[existingIndex] = updated;
    return {
      nextToasts,
      activeId: existing.id,
      evictedIds: [],
      isDuplicate: true,
    };
  }

  const nextRecord: ToastRecord = {
    id: payload.id,
    message: payload.message,
    variant: payload.variant,
    durationMs: payload.durationMs,
    persistent: payload.persistent,
    repeatCount: 1,
    closing: false,
    createdAt: payload.now,
    action: payload.action,
  };

  let nextToasts = [...current, nextRecord];
  const evictedIds: string[] = [];

  while (nextToasts.filter((item) => !item.closing).length > maxVisible) {
    const oldestActiveIdx = nextToasts.findIndex((item) => !item.closing);
    if (oldestActiveIdx === -1) break;
    evictedIds.push(nextToasts[oldestActiveIdx].id);
    nextToasts.splice(oldestActiveIdx, 1);
  }

  return {
    nextToasts,
    activeId: nextRecord.id,
    evictedIds,
    isDuplicate: false,
  };
}
