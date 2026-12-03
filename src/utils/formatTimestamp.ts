/**
 * Helper parse, so sánh và định dạng nhãn thời gian cập nhật (`updatedAt`)
 * thống nhất cho Flow Library, Scenario Library và Speech Profiles.
 */

export interface FormattedTimestamp {
  label: string;
  fullTitle: string;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function parseTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * So sánh giảm dần theo thời gian cập nhật (mới nhất lên đầu).
 * Mục không có timestamp hợp lệ luôn đứng sau mục có timestamp.
 */
export function compareUpdatedAtDesc(
  a?: string | null,
  b?: string | null,
): number {
  const msA = parseTimestampMs(a);
  const msB = parseTimestampMs(b);
  if (msA === null && msB === null) return 0;
  if (msA === null) return 1;
  if (msB === null) return -1;
  return msB - msA;
}

export function formatFullDateTime(value?: string | null): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ms));
}

export function formatCompactUpdatedAt(
  value?: string | null,
  nowMs: number = Date.now(),
): FormattedTimestamp {
  const ms = parseTimestampMs(value);
  if (ms === null) {
    return { label: '', fullTitle: '' };
  }

  const fullTitle = formatFullDateTime(value);
  const diffMs = nowMs - ms;

  // Nếu mốc thời gian nằm quá sâu trong tương lai (> 5 phút do lệch đồng hồ), hiển thị ngày giờ tuyệt đối
  if (diffMs < -5 * MINUTE_MS) {
    const dt = new Date(ms);
    return {
      label: `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`,
      fullTitle,
    };
  }

  if (diffMs < MINUTE_MS) {
    return { label: 'Vừa xong', fullTitle };
  }
  if (diffMs < HOUR_MS) {
    return { label: `${Math.floor(diffMs / MINUTE_MS)} phút trước`, fullTitle };
  }
  if (diffMs < DAY_MS) {
    return { label: `${Math.floor(diffMs / HOUR_MS)} giờ trước`, fullTitle };
  }

  const dt = new Date(ms);
  const nowDate = new Date(nowMs);
  if (dt.getFullYear() === nowDate.getFullYear()) {
    return {
      label: `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`,
      fullTitle,
    };
  }

  return {
    label: `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}/${dt.getFullYear()}`,
    fullTitle,
  };
}

export function formatTimeHms(value?: string | null): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return '';
  const dt = new Date(ms);
  return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())}`;
}

export interface TimelineTimeRange {
  label: string;
  title: string;
}

export function formatTimelineTimeRange(
  startedAt?: string | null,
  endedAt?: string | null,
): TimelineTimeRange {
  const startHms = formatTimeHms(startedAt);
  const endHms = formatTimeHms(endedAt);
  const startFull = formatFullDateTime(startedAt);
  const endFull = formatFullDateTime(endedAt);

  if (startHms && endHms) {
    return {
      label: startHms === endHms ? startHms : `${startHms} → ${endHms}`,
      title: `Bắt đầu: ${startFull} · Kết thúc: ${endFull}`,
    };
  }
  if (startHms) {
    return {
      label: startHms,
      title: `Bắt đầu: ${startFull}`,
    };
  }
  if (endHms) {
    return {
      label: endHms,
      title: `Thời điểm: ${endFull}`,
    };
  }
  return { label: '', title: '' };
}
