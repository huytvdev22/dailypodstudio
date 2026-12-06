import React, { useCallback, useMemo } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ListOrdered,
  Loader2,
  PanelLeftClose,
  Play,
  Plus,
  Square,
  X,
} from 'lucide-react';
import type { ProjectWorkflowState, WorkflowQueueState } from '../types';
import styles from './ProjectFlowQueuePanel.module.css';

export interface ProjectFlowQueuePanelProps {
  flows: ProjectWorkflowState[];
  activeFlowId: string | null;
  queueState: WorkflowQueueState;
  projectBusy: boolean;
  onSelectFlow: (flowId: string) => void;
  onRunOrEnqueueFlow: (flowId: string) => void;
  onStopRunningFlow: (flowId: string) => void;
  onRemoveQueueItem: (queueId: string) => void;
  onResumeQueue: () => void;
  onClearQueue: () => void;
  onReorderQueue: (queueIds: string[]) => void;
  onClose: () => void;
}

const ACTIVE_INSTANCE_STATUSES = new Set([
  'created',
  'running',
  'waiting',
  'cancelling',
  'needs-reconciliation',
]);

function getStatusDotClass(status?: string | null): string {
  switch (status) {
    case 'waiting':
      return styles.statusWaiting;
    case 'completed':
      return styles.statusCompleted;
    case 'failed':
    case 'needs-reconciliation':
      return styles.statusFailed;
    case 'cancelled':
      return styles.statusCancelled;
    default:
      return styles.statusIdle;
  }
}

function getStatusTooltip(status?: string | null): string {
  switch (status) {
    case 'created':
    case 'running':
    case 'cancelling':
      return 'Đang chạy';
    case 'waiting':
      return 'Đang chờ duyệt (Human Review)';
    case 'completed':
      return 'Hoàn tất';
    case 'failed':
    case 'needs-reconciliation':
      return 'Chạy lỗi';
    case 'cancelled':
      return 'Đã hủy';
    default:
      return 'Chưa chạy';
  }
}

export const ProjectFlowQueuePanel: React.FC<ProjectFlowQueuePanelProps> = ({
  flows,
  activeFlowId,
  queueState,
  projectBusy,
  onSelectFlow,
  onRunOrEnqueueFlow,
  onStopRunningFlow,
  onRemoveQueueItem,
  onResumeQueue,
  onClearQueue,
  onReorderQueue,
  onClose,
}) => {
  const queueItemByFlowId = useMemo(() => {
    const map = new Map<string, { queueId: string; position: number; index: number }>();
    queueState.items.forEach((item, index) => {
      map.set(item.flowId, {
        queueId: item.queueId,
        position: index + 1,
        index,
      });
    });
    return map;
  }, [queueState.items]);

  const handleSelectFlowClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const flowId = event.currentTarget.dataset.flowId;
      if (flowId) onSelectFlow(flowId);
    },
    [onSelectFlow],
  );

  const handleRunOrEnqueueClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const flowId = event.currentTarget.dataset.flowId;
      if (flowId) onRunOrEnqueueFlow(flowId);
    },
    [onRunOrEnqueueFlow],
  );

  const handleStopClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const flowId = event.currentTarget.dataset.flowId;
      if (flowId) onStopRunningFlow(flowId);
    },
    [onStopRunningFlow],
  );

  const handleRemoveQueueClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const queueId = event.currentTarget.dataset.queueId;
      if (queueId) onRemoveQueueItem(queueId);
    },
    [onRemoveQueueItem],
  );

  const handleMoveQueueItem = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const queueId = event.currentTarget.dataset.queueId;
      const direction = event.currentTarget.dataset.moveDir;
      if (!queueId || !direction) return;
      const idx = queueState.items.findIndex((item) => item.queueId === queueId);
      if (idx === -1) return;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= queueState.items.length) return;
      const nextIds = queueState.items.map((item) => item.queueId);
      const [moved] = nextIds.splice(idx, 1);
      nextIds.splice(targetIdx, 0, moved);
      onReorderQueue(nextIds);
    },
    [onReorderQueue, queueState.items],
  );

  return (
    <aside
      className={styles.panel}
      aria-label="Danh sách Flow và Hàng đợi chạy"
      data-testid="project-flow-queue-panel"
    >
      <div className={styles.header}>
        <div className={styles.headerTitle}>
          <ListOrdered size={14} strokeWidth={2} aria-hidden="true" />
          <span>Danh sách Flow</span>
          <span className={styles.countBadge}>{flows.length}</span>
        </div>
        <button
          type="button"
          className={styles.closeBtn}
          onClick={onClose}
          title="Thu gọn danh sách Flow"
          aria-label="Thu gọn danh sách Flow"
        >
          <PanelLeftClose size={14} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>

      {queueState.items.length > 0 && (
        <section className={styles.queueSection} aria-label="Hàng đợi chạy">
          <div className={styles.queueHeader}>
            <span className={styles.queueTitle}>
              Hàng đợi chạy ({queueState.items.length})
            </span>
            {!queueState.isPaused && (
              <button
                type="button"
                className={styles.queueClearBtn}
                onClick={onClearQueue}
                title="Xóa toàn bộ hàng đợi"
              >
                Xóa hết
              </button>
            )}
          </div>

          {queueState.isPaused && (
            <div className={styles.pausedBanner} role="status">
              <span>
                {queueState.pauseReason ||
                  'Hàng đợi đang tạm dừng do lượt chạy trước chưa hoàn tất.'}
              </span>
              <div className={styles.pausedActions}>
                <button
                  type="button"
                  className={styles.resumeBtn}
                  onClick={onResumeQueue}
                >
                  <Play size={11} fill="currentColor" aria-hidden="true" />
                  <span>Chạy tiếp</span>
                </button>
                <button
                  type="button"
                  className={styles.clearPausedBtn}
                  onClick={onClearQueue}
                >
                  Xóa hàng đợi
                </button>
              </div>
            </div>
          )}

          <div className={styles.queueList}>
            {queueState.items.map((item, idx) => (
              <div
                key={item.queueId}
                className={`${styles.queueItem} ${
                  item.status === 'paused' ? styles.queueItemPaused : ''
                }`}
              >
                <div className={styles.queueItemMain} title={item.flowName}>
                  <span className={styles.queuePosBadge}>#{idx + 1}</span>
                  <span className={styles.queueItemName}>{item.flowName}</span>
                </div>
                <div className={styles.queueItemControls}>
                  {queueState.items.length > 1 && (
                    <>
                      <button
                        type="button"
                        className={styles.iconTinyBtn}
                        data-queue-id={item.queueId}
                        data-move-dir="up"
                        onClick={handleMoveQueueItem}
                        disabled={idx === 0}
                        title="Đưa lên trước"
                        aria-label={`Đưa ${item.flowName} lên trước`}
                      >
                        <ArrowUp size={11} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={styles.iconTinyBtn}
                        data-queue-id={item.queueId}
                        data-move-dir="down"
                        onClick={handleMoveQueueItem}
                        disabled={idx === queueState.items.length - 1}
                        title="Đưa xuống sau"
                        aria-label={`Đưa ${item.flowName} xuống sau`}
                      >
                        <ArrowDown size={11} aria-hidden="true" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={styles.iconTinyBtn}
                    data-queue-id={item.queueId}
                    onClick={handleRemoveQueueClick}
                    title={`Hủy "${item.flowName}" khỏi hàng đợi`}
                    aria-label={`Hủy ${item.flowName} khỏi hàng đợi`}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className={styles.flowsSection}>
        <div className={styles.flowsSectionTitle}>Các tab Flow</div>
        <div className={styles.flowList}>
          {flows.map((flow) => {
            const isActive = flow.flowId === activeFlowId;
            const status = flow.latestRunStatus || null;
            const isFlowRunning =
              status === 'created' ||
              status === 'running' ||
              status === 'cancelling';
            const isFlowActiveRun = Boolean(
              status && ACTIVE_INSTANCE_STATUSES.has(status),
            );
            const queuedInfo = queueItemByFlowId.get(flow.flowId);
            const statusTip = getStatusTooltip(status);

            return (
              <div
                key={flow.flowId}
                className={`${styles.flowRow} ${
                  isActive ? styles.flowRowActive : ''
                }`}
                data-flow-id={flow.flowId}
              >
                <button
                  type="button"
                  data-flow-id={flow.flowId}
                  onClick={handleSelectFlowClick}
                  className={styles.flowRowMain}
                  title={`${flow.name} · ${statusTip}`}
                >
                  {isFlowRunning ? (
                    <Loader2
                      size={13}
                      strokeWidth={2.1}
                      className={styles.statusSpinner}
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className={`${styles.statusDot} ${getStatusDotClass(status)}`}
                      aria-hidden="true"
                    />
                  )}
                  <span className={styles.flowRowName}>{flow.name}</span>
                </button>

                {isFlowActiveRun ? (
                  <button
                    type="button"
                    data-flow-id={flow.flowId}
                    onClick={handleStopClick}
                    className={`${styles.rowActionBtn} ${styles.rowActionStop}`}
                    title={`Dừng "${flow.name}"`}
                    aria-label={`Dừng ${flow.name}`}
                  >
                    <Square size={10} fill="currentColor" aria-hidden="true" />
                    <span>Dừng</span>
                  </button>
                ) : queuedInfo ? (
                  <button
                    type="button"
                    data-queue-id={queuedInfo.queueId}
                    onClick={handleRemoveQueueClick}
                    className={`${styles.rowActionBtn} ${styles.rowActionQueued}`}
                    title={`Đang ở vị trí #${queuedInfo.position} trong hàng đợi · Bấm để hủy`}
                    aria-label={`Hủy ${flow.name} khỏi hàng đợi`}
                  >
                    <span>#{queuedInfo.position}</span>
                    <X size={10} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    data-flow-id={flow.flowId}
                    onClick={handleRunOrEnqueueClick}
                    className={`${styles.rowActionBtn} ${
                      projectBusy ? '' : styles.rowActionRun
                    }`}
                    title={
                      projectBusy
                        ? `Xếp "${flow.name}" vào hàng đợi`
                        : `Chạy "${flow.name}" ngay`
                    }
                    aria-label={
                      projectBusy
                        ? `Xếp ${flow.name} vào hàng đợi`
                        : `Chạy ${flow.name}`
                    }
                  >
                    {projectBusy ? (
                      <>
                        <Plus size={11} strokeWidth={2.2} aria-hidden="true" />
                        <span>Chờ</span>
                      </>
                    ) : (
                      <>
                        <Play size={10} fill="currentColor" aria-hidden="true" />
                        <span>Chạy</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};
