import type {
  TimestampReviewItem,
  TimestampReviewItemStatus,
  TimestampReviewRuntimeData,
  TimestampReviewSummary,
  WorkflowActivityState,
} from '../types';

export function buildTimestampMediaUrl(
  audioPath: string | null | undefined,
  isExternal = false,
): string {
  const clean = String(audioPath || '').trim();
  if (!clean) return '';
  const looksAbsolute =
    isExternal ||
    clean.startsWith('/') ||
    /^[A-Za-z]:[\\/]/.test(clean) ||
    clean.startsWith('~/');
  if (looksAbsolute) {
    return `podcast-project://external-media?path=${encodeURIComponent(clean)}`;
  }
  return `podcast-project://media/${encodeURIComponent(clean)}`;
}

export function formatMsClock(ms: number, includeMs = false): string {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  const base =
    h > 0
      ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (!includeMs) return base;
  return `${base}.${String(Math.floor(rem / 100))}`;
}

export function formatSecDuration(ms: number): string {
  const sec = Math.max(0, (Number(ms) || 0) / 1000);
  return `${sec.toFixed(1)}s`;
}

export function computeSegmentPlaybackWindow(
  item: Pick<TimestampReviewItem, 'startMs' | 'endMs'>,
  preRollSec: number,
  postRollSec: number,
  audioDurationSec?: number | null,
): {
  windowStartSec: number;
  windowEndSec: number;
  segmentStartSec: number;
  segmentEndSec: number;
  windowDurationSec: number;
  segmentLeftPct: number;
  segmentWidthPct: number;
} {
  const pre = Math.max(0, Number(preRollSec) || 0);
  const post = Math.max(0, Number(postRollSec) || 0);
  const segStart = Math.max(0, (Number(item.startMs) || 0) / 1000);
  const segEnd = Math.max(segStart + 0.1, (Number(item.endMs) || 0) / 1000);

  const windowStartSec = Math.max(0, segStart - pre);
  let windowEndSec = segEnd + post;
  if (audioDurationSec && Number.isFinite(audioDurationSec) && audioDurationSec > 0) {
    windowEndSec = Math.min(audioDurationSec, windowEndSec);
  }
  if (windowEndSec <= windowStartSec + 0.1) {
    windowEndSec = windowStartSec + 0.5;
  }

  const windowDurationSec = windowEndSec - windowStartSec;
  const clampedSegStart = Math.max(windowStartSec, Math.min(windowEndSec, segStart));
  const clampedSegEnd = Math.max(clampedSegStart, Math.min(windowEndSec, segEnd));

  const segmentLeftPct = ((clampedSegStart - windowStartSec) / windowDurationSec) * 100;
  const segmentWidthPct = Math.max(
    2,
    ((clampedSegEnd - clampedSegStart) / windowDurationSec) * 100,
  );

  return {
    windowStartSec,
    windowEndSec,
    segmentStartSec: segStart,
    segmentEndSec: segEnd,
    windowDurationSec,
    segmentLeftPct,
    segmentWidthPct,
  };
}

export function summarizeReviewItemsClient(
  items: TimestampReviewItem[],
): TimestampReviewSummary {
  const summary: TimestampReviewSummary = {
    total: items.length,
    okCount: 0,
    issueCount: 0,
    skipCount: 0,
    pendingCount: 0,
    reviewedCount: 0,
  };
  for (const item of items) {
    if (item.reviewStatus === 'ok') summary.okCount += 1;
    else if (item.reviewStatus === 'issue') summary.issueCount += 1;
    else if (item.reviewStatus === 'skip') summary.skipCount += 1;
    else summary.pendingCount += 1;
  }
  summary.reviewedCount = summary.total - summary.pendingCount;
  return summary;
}

export function buildExportReviewItems(
  items: TimestampReviewItem[],
): Array<Record<string, unknown>> {
  return items.map((item) => {
    const base: Record<string, unknown> =
      item.raw && typeof item.raw === 'object' && !Array.isArray(item.raw)
        ? { ...item.raw }
        : {
            Time: item.timeRaw,
            Text: item.text,
            ...(item.speaker
              ? { [item.speakerFieldName || 'Correct Speaker']: item.speaker }
              : {}),
          };
    return {
      ...base,
      reviewStatus: item.reviewStatus,
      reviewNote: item.reviewNote || '',
    };
  });
}

export function extractTimestampReviewFromActivity(
  act: WorkflowActivityState | null | undefined,
): TimestampReviewRuntimeData | null {
  if (!act) return null;
  const meta =
    act.metadata && typeof act.metadata === 'object'
      ? (act.metadata as Record<string, unknown>)
      : null;
  const metaTr =
    meta?.timestampReview && typeof meta.timestampReview === 'object'
      ? (meta.timestampReview as Record<string, unknown>)
      : null;

  const out =
    act.output && typeof act.output === 'object'
      ? (act.output as Record<string, unknown>)
      : null;
  const outResult =
    out?.result && typeof out.result === 'object'
      ? (out.result as Record<string, unknown>)
      : null;

  const rawItems = Array.isArray(outResult?.reviewItems)
    ? (outResult.reviewItems as TimestampReviewItem[])
    : Array.isArray(metaTr?.items)
      ? (metaTr.items as TimestampReviewItem[])
      : null;

  if (!rawItems) return null;

  const normalizedItems: TimestampReviewItem[] = rawItems.map((item, idx) => ({
    id: String(item.id || `tr-${idx + 1}`),
    index: Number(item.index) || idx + 1,
    timeRaw: String(item.timeRaw || ''),
    startMs: Number(item.startMs) || 0,
    endMs: Number(item.endMs) || 0,
    text: String(item.text || ''),
    speaker: String(item.speaker || ''),
    speakerFieldName: item.speakerFieldName,
    extraFields: item.extraFields,
    reviewStatus: (['pending', 'ok', 'issue', 'skip'].includes(
      String(item.reviewStatus || ''),
    )
      ? item.reviewStatus
      : 'pending') as TimestampReviewItemStatus,
    reviewNote: typeof item.reviewNote === 'string' ? item.reviewNote : '',
    raw: item.raw,
  }));

  const audioPath =
    typeof outResult?.audioPath === 'string'
      ? outResult.audioPath
      : typeof metaTr?.audioPath === 'string'
        ? metaTr.audioPath
        : null;
  const audioIsExternal =
    typeof outResult?.audioIsExternal === 'boolean'
      ? outResult.audioIsExternal
      : Boolean(metaTr?.audioIsExternal);
  const audioMissing = Boolean(metaTr?.audioMissing);
  const preRollSec = Number(outResult?.preRollSec ?? metaTr?.preRollSec ?? 2);
  const postRollSec = Number(outResult?.postRollSec ?? metaTr?.postRollSec ?? 2);
  const invalidCount = Number(outResult?.invalidCount ?? metaTr?.invalidCount ?? 0);
  const feedback =
    typeof outResult?.feedback === 'string'
      ? outResult.feedback
      : typeof metaTr?.feedback === 'string'
        ? metaTr.feedback
        : '';

  return {
    items: normalizedItems,
    summary: summarizeReviewItemsClient(normalizedItems),
    audioPath,
    audioIsExternal,
    audioMissing,
    preRollSec: Number.isFinite(preRollSec) ? preRollSec : 2,
    postRollSec: Number.isFinite(postRollSec) ? postRollSec : 2,
    invalidCount: Number.isFinite(invalidCount) ? invalidCount : 0,
    feedback,
  };
}

export function getAudioFileName(audioPath: string | null | undefined): string {
  const clean = String(audioPath || '').trim();
  if (!clean) return '';
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

export function getSpeakerToneIndex(speaker: string): number {
  const clean = String(speaker || '').trim();
  if (!clean) return 0;
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return hash % 4;
}
