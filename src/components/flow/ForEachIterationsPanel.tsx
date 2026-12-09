import React, { useCallback, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, RotateCw } from 'lucide-react';
import type { WorkflowForEachIterationItem } from '../../types';
import styles from './ForEachIterationsPanel.module.css';

interface ForEachIterationsPanelProps {
  instanceId: string | null;
  forEachNodeId: string;
  forEachLabel: string;
  iterations: WorkflowForEachIterationItem[];
  isRunningWorkflow: boolean;
  retryingKey?: string | null;
  retryingKeys?: string[];
  onRetryIteration: (forEachNodeId: string, itemIndex: number) => void;
  onRetryIterations?: (forEachNodeId: string, itemIndices: number[]) => void;
}

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case 'completed':
      return 'dps-badge dps-badge-success';
    case 'failed':
      return 'dps-badge dps-badge-warning';
    case 'running':
      return 'dps-badge dps-badge-accent';
    default:
      return 'dps-badge dps-badge-neutral';
  }
}

function getCardStatusClass(status: string): string {
  switch (status) {
    case 'completed':
      return styles.itemCardCompleted;
    case 'failed':
      return styles.itemCardFailed;
    case 'running':
      return styles.itemCardRunning;
    default:
      return '';
  }
}

function getStatusLabel(status: string): string {
  switch (status) {
    case 'completed':
      return 'Done';
    case 'failed':
      return 'Error';
    case 'running':
      return 'Running';
    default:
      return 'Pending';
  }
}

export const ForEachIterationsPanel: React.FC<ForEachIterationsPanelProps> = ({
  instanceId,
  forEachNodeId,
  forEachLabel,
  iterations,
  isRunningWorkflow,
  retryingKey,
  retryingKeys,
  onRetryIteration,
  onRetryIterations,
}) => {
  const [expandedMap, setExpandedMap] = useState<Record<number, boolean>>({});
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [selectedMap, setSelectedMap] = useState<Record<number, boolean>>({});

  const activeRetryingSet = useMemo(() => {
    const next = new Set<string>(retryingKeys || []);
    if (retryingKey) {
      next.add(retryingKey);
    }
    return next;
  }, [retryingKey, retryingKeys]);

  const failedIndices = useMemo(
    () => iterations.filter((it) => it.status === 'failed').map((it) => it.index),
    [iterations],
  );

  const selectedIndices = useMemo(
    () =>
      iterations
        .filter((it) => Boolean(selectedMap[it.index]))
        .map((it) => it.index),
    [iterations, selectedMap],
  );

  const allFailedSelected =
    failedIndices.length > 0 &&
    failedIndices.every((idx) => Boolean(selectedMap[idx]));

  const isAnyRetrying = useMemo(
    () =>
      iterations.some((it) =>
        activeRetryingSet.has(`${forEachNodeId}:${it.index}`),
      ),
    [activeRetryingSet, forEachNodeId, iterations],
  );

  const handleToggleExpand = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      if (!Number.isFinite(idx)) return;
      setExpandedMap((prev) => ({ ...prev, [idx]: !prev[idx] }));
    },
    [],
  );

  const handleCopyFullText = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      if (!Number.isFinite(idx)) return;
      const targetItem = iterations.find((it) => it.index === idx);
      if (!targetItem) return;
      const copyPayload =
        targetItem.fullText ||
        targetItem.textPreview ||
        (targetItem.outputPreview
          ? JSON.stringify(targetItem.outputPreview, null, 2)
          : '');
      if (!copyPayload) return;
      void navigator.clipboard?.writeText?.(copyPayload);
      setCopiedIndex(idx);
      window.setTimeout(() => {
        setCopiedIndex((prev) => (prev === idx ? null : prev));
      }, 1500);
    },
    [iterations],
  );

  const handleRetryClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      if (!Number.isFinite(idx)) return;
      onRetryIteration(forEachNodeId, idx);
    },
    [forEachNodeId, onRetryIteration],
  );

  const handleToggleSelect = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      if (!Number.isFinite(idx)) return;
      const checked = event.currentTarget.checked;
      setSelectedMap((prev) => {
        if (!checked) {
          const next = { ...prev };
          delete next[idx];
          return next;
        }
        return { ...prev, [idx]: true };
      });
    },
    [],
  );

  const handleToggleSelectAllFailed = useCallback(() => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (allFailedSelected) {
        for (const idx of failedIndices) {
          delete next[idx];
        }
      } else {
        for (const idx of failedIndices) {
          next[idx] = true;
        }
      }
      return next;
    });
  }, [allFailedSelected, failedIndices]);

  const handleClearSelection = useCallback(() => {
    setSelectedMap({});
  }, []);

  const handleRetryAllFailed = useCallback(() => {
    if (failedIndices.length === 0) return;
    if (onRetryIterations) {
      onRetryIterations(forEachNodeId, failedIndices);
    } else if (failedIndices.length === 1) {
      onRetryIteration(forEachNodeId, failedIndices[0]);
    }
    setSelectedMap({});
  }, [failedIndices, forEachNodeId, onRetryIteration, onRetryIterations]);

  const handleRetrySelected = useCallback(() => {
    if (selectedIndices.length === 0) return;
    if (onRetryIterations) {
      onRetryIterations(forEachNodeId, selectedIndices);
    } else if (selectedIndices.length === 1) {
      onRetryIteration(forEachNodeId, selectedIndices[0]);
    }
    setSelectedMap({});
  }, [forEachNodeId, onRetryIteration, onRetryIterations, selectedIndices]);

  if (iterations.length === 0) {
    return (
      <div className={styles.empty}>
        Chưa có dữ liệu lặp cho block &ldquo;{forEachLabel}&rdquo;. Hãy chạy Flow để xem
        từng phần tử.
      </div>
    );
  }

  const completedCount = iterations.filter((it) => it.status === 'completed').length;
  const failedCount = iterations.filter((it) => it.status === 'failed').length;

  return (
    <div className={styles.panel}>
      <div className={styles.summaryBar}>
        <strong>{forEachLabel}</strong>
        <div className={styles.summaryStats}>
          <span className="dps-badge dps-badge-success">
            {completedCount}/{iterations.length} xong
          </span>
          {failedCount > 0 && (
            <span className="dps-badge dps-badge-warning">{failedCount} lỗi</span>
          )}
        </div>
      </div>

      {Boolean(instanceId) &&
        (failedCount > 0 || selectedIndices.length > 0) && (
          <div className={styles.bulkActionBar}>
            <div className={styles.bulkActionGroup}>
              {failedCount > 0 && (
                <button
                  type="button"
                  className={styles.bulkRetryBtn}
                  disabled={isRunningWorkflow || isAnyRetrying}
                  onClick={handleRetryAllFailed}
                  title="Chạy lại toàn bộ các phần tử đang bị lỗi"
                >
                  <RotateCw size={11} />
                  <span>
                    {isAnyRetrying
                      ? 'Đang chạy lại...'
                      : `Retry tất cả lỗi (${failedCount})`}
                  </span>
                </button>
              )}

              {selectedIndices.length > 0 && (
                <button
                  type="button"
                  className={styles.bulkRetryBtn}
                  disabled={isRunningWorkflow || isAnyRetrying}
                  onClick={handleRetrySelected}
                  title="Chạy lại các phần tử đã chọn"
                >
                  <RotateCw size={11} />
                  <span>Retry đã chọn ({selectedIndices.length})</span>
                </button>
              )}
            </div>

            <div className={styles.bulkActionGroup}>
              {failedCount > 1 && (
                <button
                  type="button"
                  className={styles.bulkSecondaryBtn}
                  disabled={isRunningWorkflow || isAnyRetrying}
                  onClick={handleToggleSelectAllFailed}
                >
                  {allFailedSelected ? 'Bỏ chọn lỗi' : 'Chọn tất cả lỗi'}
                </button>
              )}
              {selectedIndices.length > 0 && (
                <button
                  type="button"
                  className={styles.bulkSecondaryBtn}
                  disabled={isRunningWorkflow || isAnyRetrying}
                  onClick={handleClearSelection}
                >
                  Bỏ chọn
                </button>
              )}
            </div>
          </div>
        )}

      <div className={styles.list}>
        {iterations.map((item) => {
          const isExpanded = Boolean(expandedMap[item.index]);
          const itemRetryKey = `${forEachNodeId}:${item.index}`;
          const isRetrying = activeRetryingSet.has(itemRetryKey);
          const isSelected = Boolean(selectedMap[item.index]);
          const fullBody =
            item.fullText ||
            item.textPreview ||
            (item.outputPreview
              ? JSON.stringify(item.outputPreview, null, 2)
              : item.inputPreview
                ? JSON.stringify(item.inputPreview, null, 2)
                : '');
          const textBody = isExpanded
            ? fullBody
            : item.textPreview || fullBody;
          const isCopied = copiedIndex === item.index;
          const assetRelPath = item.asset?.relativePath || '';
          const assetKind = String(item.asset?.kind || '');
          const isImageAsset =
            Boolean(assetRelPath) &&
            (assetKind.startsWith('image/') ||
              /\.(png|jpe?g|webp|gif)$/i.test(assetRelPath));
          const isAudioAsset = Boolean(assetRelPath) && !isImageAsset;

          return (
            <div
              key={item.index}
              className={`${styles.itemCard} ${getCardStatusClass(item.status)} ${
                isSelected ? styles.itemCardSelected : ''
              }`}
            >
              <div className={styles.itemHeader}>
                <div className={styles.itemTitleGroup}>
                  {Boolean(instanceId) && (
                    <input
                      type="checkbox"
                      className={styles.itemCheckbox}
                      data-index={item.index}
                      checked={isSelected}
                      disabled={isRunningWorkflow || isRetrying}
                      onChange={handleToggleSelect}
                      aria-label={`Chọn phần tử #${item.index + 1}`}
                    />
                  )}
                  <span className={styles.itemIndex}>#{item.index + 1}</span>
                  <span className={getStatusBadgeClass(item.status)}>
                    {getStatusLabel(item.status)}
                  </span>
                  {item.retryCount > 0 && (
                    <span className={styles.retryCount}>
                      retry {item.retryCount}x
                    </span>
                  )}
                </div>

                <div className={styles.itemActions}>
                  {Boolean(fullBody) && (
                    <>
                      <button
                        type="button"
                        data-index={item.index}
                        className={styles.previewBtn}
                        onClick={handleCopyFullText}
                        title="Copy toàn bộ kết quả (giữ nguyên xuống dòng)"
                      >
                        {isCopied ? <Check size={12} /> : <Copy size={12} />}
                        <span>{isCopied ? 'Đã copy' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        data-index={item.index}
                        className={styles.previewBtn}
                        onClick={handleToggleExpand}
                      >
                        {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        <span>{isExpanded ? 'Thu gọn' : 'Xem đủ'}</span>
                      </button>
                    </>
                  )}

                  {Boolean(instanceId) && (
                    <button
                      type="button"
                      data-index={item.index}
                      className={styles.retryBtn}
                      disabled={isRunningWorkflow || isRetrying}
                      onClick={handleRetryClick}
                      title="Chạy lại độc lập phần tử này"
                    >
                      <RotateCw size={11} />
                      <span>{isRetrying ? 'Đang chạy...' : 'Retry'}</span>
                    </button>
                  )}
                </div>
              </div>

              {Boolean(textBody) && (
                <div
                  className={`${styles.previewText} ${
                    isExpanded ? styles.previewTextExpanded : ''
                  }`}
                >
                  {textBody}
                </div>
              )}

              {item.speakerMap?.speaker1?.originalName &&
                item.speakerMap?.speaker2?.originalName && (
                  <div className={styles.speakerMapBar}>
                    <span>
                      Speaker 1: {item.speakerMap.speaker1.originalName} (
                      {item.speakerMap.speaker1.voice || '—'})
                    </span>
                    <span>·</span>
                    <span>
                      Speaker 2: {item.speakerMap.speaker2.originalName} (
                      {item.speakerMap.speaker2.voice || '—'})
                    </span>
                  </div>
                )}

              {isImageAsset && (
                <div className={styles.imagePreviewWrap}>
                  <img
                    className={styles.imagePreviewThumb}
                    src={`podcast-project://media/${encodeURIComponent(assetRelPath)}`}
                    alt={item.asset?.fileName || assetRelPath}
                  />
                  <div className={styles.audioMeta}>
                    <span>{assetRelPath.split('/').pop()}</span>
                    <span>
                      {item.asset?.width && item.asset?.height
                        ? `${item.asset.width}×${item.asset.height}`
                        : 'IMAGE'}
                    </span>
                  </div>
                </div>
              )}

              {isAudioAsset && (
                <div className={styles.audioWrap}>
                  <div className={styles.audioMeta}>
                    <span>{assetRelPath.split('/').pop()}</span>
                    <span>
                      {item.asset?.durationFormatted ||
                        (item.duration ? `${item.duration}s` : 'WAV')}
                      {item.asset?.sizeFormatted ? ` · ${item.asset.sizeFormatted}` : ''}
                    </span>
                  </div>
                  <audio
                    className={styles.audioPlayer}
                    controls
                    src={`podcast-project://media/${encodeURIComponent(assetRelPath)}`}
                  />
                </div>
              )}

              {item.error?.message && (
                <div className={styles.errorBox}>{item.error.message}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
