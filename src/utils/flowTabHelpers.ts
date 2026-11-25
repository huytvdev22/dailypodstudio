export const MAX_FLOW_TAB_NAME_LENGTH = 120;

/**
 * Chuẩn hoá tên tab Flow khi người dùng đổi tên trực tiếp (inline rename).
 * Trả về `null` nếu tên rỗng hoặc không thay đổi so với tên hiện tại.
 */
export function normalizeFlowTabName(
  rawValue: string,
  currentName: string,
): string | null {
  const collapsed = rawValue.trim().replace(/\s+/g, ' ');
  if (!collapsed) return null;
  const bounded = collapsed.slice(0, MAX_FLOW_TAB_NAME_LENGTH);
  if (bounded === currentName.trim()) return null;
  return bounded;
}

/**
 * Tính chỉ số tab mục tiêu tiếp theo khi điều hướng bàn phím trong `role="tablist"`.
 */
export function resolveNextTabFocusIndex(
  currentIndex: number,
  total: number,
  key: string,
): number | null {
  if (total <= 1 || currentIndex < 0 || currentIndex >= total) return null;

  switch (key) {
    case 'ArrowRight':
      return (currentIndex + 1) % total;
    case 'ArrowLeft':
      return (currentIndex - 1 + total) % total;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    default:
      return null;
  }
}

export type RuntimeBadgeTone =
  | 'accent'
  | 'success'
  | 'warning'
  | 'danger'
  | 'neutral';

export function getRuntimeStatusMeta(status?: string | null): {
  label: string;
  tone: RuntimeBadgeTone;
} {
  switch (status) {
    case 'running':
      return { label: 'Đang chạy', tone: 'accent' };
    case 'completed':
      return { label: 'Hoàn tất', tone: 'success' };
    case 'failed':
      return { label: 'Lỗi', tone: 'danger' };
    case 'waiting':
    case 'waiting_user':
    case 'paused':
      return { label: 'Chờ duyệt', tone: 'warning' };
    case 'cancelled':
      return { label: 'Đã huỷ', tone: 'neutral' };
    default:
      return { label: status || 'Sẵn sàng', tone: 'neutral' };
  }
}
