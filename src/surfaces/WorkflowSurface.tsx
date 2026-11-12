import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import BpmnViewer from 'bpmn-js/lib/Viewer';
import {
  CheckCircle2,
  CircleStop,
  ExternalLink,
  EyeOff,
  FilePlus2,
  FileText,
  FolderOpen,
  GitBranch,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Terminal,
  Workflow,
  X,
  XCircle,
} from 'lucide-react';
import {
  ConfigsData,
  ProjectData,
  WorkflowActivityState,
  WorkflowDashboard,
  WorkflowDashboardActivity,
  WorkflowDefinitionSummary,
  WorkflowProcessState,
  WorkflowReconciliationReport,
  WorkflowStartConfiguration,
  WorkflowStartFormField,
} from '../types';
import { Button } from '../components/Button';
import styles from './WorkflowSurface.module.css';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';

export interface WorkflowSurfaceProps {
  configs: ConfigsData | null;
  project: ProjectData;
  onNotify?: (message: string) => void;
  onProjectUpdated?: (project: ProjectData) => void;
  onNavigateToDesigner?: () => void;
}

const terminalStatuses = new Set([
  'completed',
  'failed',
  'cancelled',
]);

const statusLabels: Record<
  WorkflowProcessState['status'],
  string
> = {
  created: 'Đã tạo',
  running: 'Đang chạy',
  waiting: 'Chờ duyệt',
  completed: 'Hoàn thành',
  failed: 'Thất bại',
  cancelling: 'Đang hủy',
  cancelled: 'Đã hủy',
  'needs-reconciliation': 'Cần đối soát',
};

function getGenerateTaskOutput(
  workflowState: WorkflowProcessState | null,
) {
  const taskOutputs =
    workflowState?.output?.taskOutputs;

  if (
    !taskOutputs ||
    typeof taskOutputs !== 'object' ||
    Array.isArray(taskOutputs)
  ) {
    return null;
  }

  const generateOutput = (
    taskOutputs as Record<string, unknown>
  ).GenerateScript;

  return generateOutput &&
    typeof generateOutput === 'object' &&
    !Array.isArray(generateOutput)
    ? (generateOutput as Record<string, any>)
    : null;
}

function getScriptArtifact(
  workflowState: WorkflowProcessState | null,
) {
  const generateOutput =
    getGenerateTaskOutput(workflowState);
  const projectOutputs = Array.isArray(
    generateOutput?.manifest?.projectOutputs,
  )
    ? generateOutput.manifest.projectOutputs
    : [];
  const outputReferences = Array.isArray(
    generateOutput?.outputReferences,
  )
    ? generateOutput.outputReferences
    : [];
  const outputs = Array.isArray(
    generateOutput?.manifest?.outputs,
  )
    ? generateOutput.manifest.outputs
    : [];
  const projectOutput =
    projectOutputs
      .slice()
      .reverse()
      .find(
        (item: any) =>
          item?.relativePath ||
          item?.resolvedPath,
      ) || null;
  const outputReference =
    outputReferences
      .slice()
      .reverse()
      .find(
        (item: any) =>
          item?.relativePath ||
          item?.path,
      ) || null;
  const scenarioOutput =
    outputs
      .slice()
      .sort(
        (left: any, right: any) =>
          Number(right?.sequence || 0) -
          Number(left?.sequence || 0),
      )[0] || null;

  if (projectOutput) {
    return {
      relativePath:
        projectOutput.relativePath || '',
      filePath:
        projectOutput.resolvedPath || '',
      label:
        projectOutput.key ||
        'Project script output',
    };
  }

  if (outputReference) {
    return {
      relativePath:
        outputReference.relativePath || '',
      filePath:
        outputReference.path || '',
      label:
        outputReference.outputKey ||
        'Scenario script output',
    };
  }

  if (scenarioOutput) {
    return {
      relativePath: '',
      filePath:
        scenarioOutput.outputFile || '',
      label: `Prompt #${
        scenarioOutput.sequence || 1
      }`,
    };
  }

  return null;
}

function formatActivityType(type: string | null) {
  if (!type) return 'BPMN Activity';
  return type.replace(/^bpmn:/, '');
}

function ActivityList({
  title,
  activities,
  emptyLabel,
}: {
  title: string;
  activities: WorkflowActivityState[];
  emptyLabel: string;
}) {
  return (
    <div className="surface-card">
      <div className="card-header">
        <div className="card-title flex-row gap-2">
          <GitBranch size={16} strokeWidth={1.8} />
          <span>{title}</span>
        </div>
        <span className="badge badge-accent font-tabular">
          {activities.length}
        </span>
      </div>

      {activities.length === 0 ? (
        <div
          className="text-muted text-sm"
          style={{ padding: '22px 0' }}
        >
          {emptyLabel}
        </div>
      ) : (
        <div className="flex-col gap-2">
          {activities.map((activity) => (
            <div
              key={`${activity.activityId}:${activity.executionId || 'none'}`}
              className="flex-between"
              style={{
                padding: '12px 14px',
                border: '1px solid var(--border-subtle)',
                borderRadius: 8,
              }}
            >
              <div className="flex-col gap-1">
                <strong>{activity.name}</strong>
                <span className="text-muted text-xs font-mono">
                  {activity.activityId}
                  {activity.executionId
                    ? ` • ${activity.executionId}`
                    : ''}
                </span>
              </div>
              <span className="badge">
                {formatActivityType(activity.type)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface WorkflowViewerLike {
  importXML: (
    xml: string,
  ) => Promise<{
    warnings?: Array<{ message: string }>;
  }>;
  get: (service: string) => any;
  destroy: () => void;
}

const dashboardStatusLabels: Record<
  WorkflowDashboardActivity['status'],
  string
> = {
  pending: 'Pending',
  running: 'Running',
  waiting: 'Waiting',
  completed: 'Completed',
  failed: 'Failed',
  'needs-reconciliation':
    'Needs Reconciliation',
};

function getDashboardStatusClass(
  status: WorkflowDashboardActivity['status'],
) {
  if (status === 'completed') {
    return styles.dashboardStatusCompleted;
  }

  if (
    status === 'failed' ||
    status === 'needs-reconciliation'
  ) {
    return styles.dashboardStatusFailed;
  }

  if (status === 'running') {
    return styles.dashboardStatusRunning;
  }

  if (status === 'waiting') {
    return styles.dashboardStatusWaiting;
  }

  return styles.dashboardStatusPending;
}

function formatDateTime(isoString?: string | null) {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return isoString;
  }
}

function formatDuration(durationMs?: number | null) {
  if (durationMs === null || durationMs === undefined) return '—';
  if (durationMs < 1000) return `${durationMs}ms`;
  const seconds = (durationMs / 1000).toFixed(1);
  if (durationMs < 60000) return `${seconds}s`;
  const minutes = Math.floor(durationMs / 60000);
  const remainingSecs = ((durationMs % 60000) / 1000).toFixed(0);
  return `${minutes}m ${remainingSecs}s`;
}

function maskSensitiveData(data: unknown): unknown {
  if (data === null || data === undefined) return data;
  if (typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    return data.map(maskSensitiveData);
  }
  const sensitivePatterns = [
    'key', 'token', 'secret', 'password', 'auth', 'credential',
    'private', 'cert', 'passphrase',
  ];
  const masked: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    const lowerKey = key.toLowerCase();
    const isSensitive = sensitivePatterns.some((pattern) =>
      lowerKey.includes(pattern),
    );
    if (isSensitive) {
      masked[key] = '••••••••';
    } else if (typeof value === 'object' && value !== null) {
      masked[key] = maskSensitiveData(value);
    } else {
      masked[key] = value;
    }
  }
  return masked;
}

function summarizeDashboardValue(
  value: unknown,
) {
  if (
    value === null ||
    value === undefined
  ) {
    return '';
  }

  try {
    const serialized = JSON.stringify(
      value,
      null,
      2,
    );
    return serialized.length > 1200
      ? `${serialized.slice(0, 1200)}\n…`
      : serialized;
  } catch (_error) {
    return String(value);
  }
}

interface TaskExecutionDetailsPanelProps {
  activity: WorkflowDashboardActivity | null;
  workflowState?: WorkflowProcessState | null;
  onClose: () => void;
  onReviewDecision?: (
    activity: WorkflowActivityState,
    decision: 'approve' | 'reject' | 'return',
  ) => void;
  onRetryTask?: (executionId: string) => void;
  onConfirmReconciliation?: (executionId: string) => void;
  pendingAction?: string | null;
  manualTaskNotes?: Record<string, string>;
  onManualTaskNoteChange?: (
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) => void;
  taskActionNotes?: Record<string, string>;
  onTaskActionNoteChange?: (
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) => void;
}

function TaskExecutionDetailsPanel({
  activity,
  workflowState: _workflowState,
  onClose,
  onReviewDecision,
  onRetryTask,
  onConfirmReconciliation,
  pendingAction,
  manualTaskNotes,
  onManualTaskNoteChange,
  taskActionNotes,
  onTaskActionNoteChange,
}: TaskExecutionDetailsPanelProps) {
  const attempts = Array.isArray(activity?.attempts) && activity.attempts.length > 0
    ? activity.attempts
    : null;

  const [selectedAttemptIdx, setSelectedAttemptIdx] = useState<number>(() =>
    attempts ? attempts.length - 1 : 0,
  );

  useEffect(() => {
    if (attempts && attempts.length > 0) {
      setSelectedAttemptIdx(attempts.length - 1);
    } else {
      setSelectedAttemptIdx(0);
    }
  }, [activity?.activityId, attempts?.length]);

  if (!activity) return null;

  const currentAttempt = attempts && attempts[selectedAttemptIdx]
    ? attempts[selectedAttemptIdx]
    : null;

  const displayExecutionId =
    currentAttempt?.executionId || activity.executionId || '—';
  const displayStatus = currentAttempt?.status || activity.status;
  const displayStartedAt = currentAttempt?.startedAt || activity.startedAt;
  const displayEndedAt = currentAttempt?.endedAt || activity.endedAt;
  const displayDuration = formatDuration(
    currentAttempt?.durationMs ?? activity.durationMs,
  );
  const displayInput = currentAttempt?.input ?? activity.input;
  const displayOutput = currentAttempt?.output ?? activity.output;
  const displayError = currentAttempt?.error ?? activity.error;
  const displayArtifacts = currentAttempt?.artifacts ?? activity.artifacts ?? [];

  const maskedInput = maskSensitiveData(displayInput);
  const maskedOutput = maskSensitiveData(displayOutput);

  const [showLiveView, setShowLiveView] = useState(false);
  const [liveViewState, setLiveViewState] = useState<{
    isRunning: boolean;
    hasView: boolean;
    isLiveViewActive: boolean;
    studioUrl: string | null;
    currentUrl?: string | null;
    runId: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const checkState = async () => {
      try {
        const state = await window.podcastStudioApi.getWorkflowLiveViewState();
        if (active) {
          setLiveViewState(state);
          setShowLiveView(Boolean(state.isLiveViewActive));
        }
      } catch (_err) {
        // Bỏ qua lỗi
      }
    };

    checkState();
    const interval = setInterval(checkState, 2000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  const handleToggleLiveView = useCallback(async () => {
    try {
      await window.podcastStudioApi.toggleWorkflowLiveView();
      const state = await window.podcastStudioApi.getWorkflowLiveViewState();
      setLiveViewState(state);
      setShowLiveView(Boolean(state.isLiveViewActive));
    } catch (_err) {
      // Bỏ qua lỗi
    }
  }, []);

  const handleInspectLiveView = useCallback(async () => {
    try {
      await window.podcastStudioApi.inspectWorkflowLiveView();
    } catch (_err) {
      // Bỏ qua lỗi
    }
  }, []);

  const actionKey = `${activity.activityId}:${activity.executionId || activity.activityId}`;
  const isWaitingUserTask = activity.status === 'waiting';
  const isFailed = activity.status === 'failed';
  const isNeedsReconciliation = activity.status === 'needs-reconciliation';

  const handleOverlayClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) {
        handleClose();
      }
    },
    [handleClose],
  );

  const handleAttemptTabClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(e.currentTarget.dataset.idx);
      if (!Number.isNaN(idx)) {
        setSelectedAttemptIdx(idx);
      }
    },
    [],
  );

  const handleDecisionApprove = useCallback(() => {
    if (!activity) return;
    onReviewDecision?.(
      {
        activityId: activity.activityId,
        executionId: activity.executionId,
        name: activity.name,
        type: activity.type,
        state: activity.status,
        metadata: activity.metadata || {},
      },
      'approve',
    );
  }, [activity, onReviewDecision]);

  const handleDecisionReject = useCallback(() => {
    if (!activity) return;
    onReviewDecision?.(
      {
        activityId: activity.activityId,
        executionId: activity.executionId,
        name: activity.name,
        type: activity.type,
        state: activity.status,
        metadata: activity.metadata || {},
      },
      'reject',
    );
  }, [activity, onReviewDecision]);

  const handleDecisionReturn = useCallback(() => {
    if (!activity) return;
    onReviewDecision?.(
      {
        activityId: activity.activityId,
        executionId: activity.executionId,
        name: activity.name,
        type: activity.type,
        state: activity.status,
        metadata: activity.metadata || {},
      },
      'return',
    );
  }, [activity, onReviewDecision]);

  const handleRetryClick = useCallback(() => {
    if (activity?.executionId) {
      onRetryTask?.(activity.executionId);
    }
  }, [activity?.executionId, onRetryTask]);

  const handleConfirmReconcileClick = useCallback(() => {
    if (activity?.executionId) {
      onConfirmReconciliation?.(activity.executionId);
    }
  }, [activity?.executionId, onConfirmReconciliation]);

  return (
    <div
      className={styles.taskDetailsOverlay}
      onClick={handleOverlayClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-details-title"
    >
      <div className={styles.taskDetailsModal}>
        <div className={styles.taskDetailsHeader}>
          <div className={styles.taskDetailsTitleGroup}>
            <GitBranch size={18} className="text-accent" />
            <h3 id="task-details-title" className={styles.taskDetailsTitle}>
              {activity.name}
            </h3>
            <span className="badge badge-accent">
              {formatActivityType(activity.type)}
            </span>
            <span className={getDashboardStatusClass(displayStatus)}>
              {dashboardStatusLabels[displayStatus] || displayStatus}
            </span>
          </div>
          <button
            type="button"
            className={styles.taskDetailsCloseBtn}
            onClick={handleClose}
            aria-label="Đóng chi tiết"
          >
            <X size={18} />
          </button>
        </div>

        <div className={styles.taskDetailsBody}>
          <div className={styles.taskDetailsMetaGrid}>
            <div className={styles.taskDetailsMetaItem}>
              <span className={styles.taskDetailsMetaLabel}>Activity ID</span>
              <span className={styles.taskDetailsMetaValue}>{activity.activityId}</span>
            </div>
            <div className={styles.taskDetailsMetaItem}>
              <span className={styles.taskDetailsMetaLabel}>Execution ID</span>
              <span className={styles.taskDetailsMetaValue}>{displayExecutionId}</span>
            </div>
            <div className={styles.taskDetailsMetaItem}>
              <span className={styles.taskDetailsMetaLabel}>Executor Type</span>
              <span className={styles.taskDetailsMetaValue}>{activity.taskType || '—'}</span>
            </div>
            <div className={styles.taskDetailsMetaItem}>
              <span className={styles.taskDetailsMetaLabel}>Thời gian bắt đầu</span>
              <span className={styles.taskDetailsMetaValue}>{formatDateTime(displayStartedAt)}</span>
            </div>
            <div className={styles.taskDetailsMetaItem}>
              <span className={styles.taskDetailsMetaLabel}>Thời gian kết thúc</span>
              <span className={styles.taskDetailsMetaValue}>{formatDateTime(displayEndedAt)}</span>
            </div>
            <div className={styles.taskDetailsMetaItem}>
              <span className={styles.taskDetailsMetaLabel}>Thời lượng (Duration)</span>
              <span className={styles.taskDetailsMetaValue}>{displayDuration}</span>
            </div>
          </div>

          {/* Live Web View Popup Section for browser-based tasks */}
          {(activity.taskType === 'scenario.execute' ||
            displayStatus === 'running' ||
            liveViewState?.hasView ||
            liveViewState?.isRunning) && (
            <div className={styles.taskDetailsSection}>
              <div className={styles.liveViewCard}>
                <div className={styles.liveViewCardHeader}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <ExternalLink size={16} color="#6f8cff" />
                    <span
                      style={{
                        fontWeight: 600,
                        fontSize: '13.5px',
                        color: '#fff',
                      }}
                    >
                      Cửa sổ Live Web View (Google AI Studio)
                    </span>
                    {liveViewState?.isRunning && (
                      <span
                        style={{
                          fontSize: '11px',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          background: 'rgba(16, 185, 129, 0.2)',
                          color: '#10b981',
                          border: '1px solid rgba(16, 185, 129, 0.4)',
                        }}
                      >
                        Đang chạy
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <Button
                      variant="secondary"
                      onClick={handleInspectLiveView}
                      icon={<Terminal size={14} />}
                      title="Mở DevTools để kiểm tra (inspect) phần tử web view"
                    >
                      Inspect Web View
                    </Button>
                    <Button
                      variant={showLiveView ? 'secondary' : 'primary'}
                      onClick={handleToggleLiveView}
                      icon={
                        showLiveView ? (
                          <EyeOff size={14} />
                        ) : (
                          <ExternalLink size={14} />
                        )
                      }
                    >
                      {showLiveView
                        ? 'Ẩn cửa sổ AI Studio'
                        : 'Mở cửa sổ AI Studio'}
                    </Button>
                  </div>
                </div>

                {liveViewState?.currentUrl && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 10px',
                      background: 'rgba(255, 255, 255, 0.04)',
                      borderRadius: '6px',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      marginBottom: '10px',
                      fontSize: '12px',
                    }}
                  >
                    <span
                      style={{
                        color: '#94a3b8',
                        fontWeight: 500,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      URL hiện tại:
                    </span>
                    <a
                      href={liveViewState.currentUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        color: '#60a5fa',
                        textDecoration: 'none',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontFamily: 'monospace',
                        flex: 1,
                      }}
                      title={liveViewState.currentUrl}
                    >
                      {liveViewState.currentUrl}
                    </a>
                  </div>
                )}

                <div className={styles.liveViewCardDesc}>
                  Google AI Studio hoạt động trong một cửa sổ popup riêng biệt
                  (1280×850). Bạn có thể mở cửa sổ này để quan sát trực tiếp,
                  chọn Model (khuyến nghị <strong>Gemini 1.5 Flash</strong>),
                  chấp nhận điều khoản dịch vụ (TOS) hoặc xử lý lỗi{' '}
                  <em>Permission denied</em>.
                </div>
              </div>
            </div>
          )}

          {attempts && attempts.length > 1 && (
            <div className={styles.attemptTabsContainer}>
              <span className={styles.attemptTabsLabel}>
                <Layers size={13} style={{ display: 'inline', marginRight: 4 }} />
                Lịch sử thực thi ({attempts.length} attempts)
              </span>
              <div className={styles.attemptTabsList}>
                {attempts.map((att, idx) => (
                  <button
                    key={att.executionId || idx}
                    type="button"
                    data-idx={idx}
                    className={`${styles.attemptTab} ${
                      selectedAttemptIdx === idx ? styles.attemptTabActive : ''
                    }`}
                    onClick={handleAttemptTabClick}
                  >
                    <span>Lần #{att.attempt || idx + 1}</span>
                    <span className={getDashboardStatusClass(att.status)}>
                      {dashboardStatusLabels[att.status] || att.status}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {displayError && (
            <div className={styles.taskDetailsSection}>
              <div className={styles.taskDetailsSectionHeader}>
                <span className={styles.taskDetailsSectionTitle} style={{ color: 'var(--color-danger, #ef4444)' }}>
                  <ShieldAlert size={15} style={{ display: 'inline', marginRight: 6 }} />
                  Thông tin lỗi: {displayError.code || 'TASK_FAILED'}
                </span>
              </div>
              <div className={styles.dashboardError}>
                <strong>{displayError.code || 'TASK_FAILED'}</strong>
                <span>{displayError.message || 'Task execution failed.'}</span>
              </div>
            </div>
          )}

          {isWaitingUserTask && (
            <div className={styles.taskDetailsSection}>
              <div className={styles.taskDetailsSectionHeader}>
                <span className={styles.taskDetailsSectionTitle}>
                  Human-in-the-Loop Review
                </span>
              </div>
              <textarea
                className="textarea"
                rows={3}
                placeholder="Ghi chú duyệt kịch bản / lý do phê duyệt hoặc yêu cầu sửa..."
                value={manualTaskNotes?.[actionKey] || ''}
                data-action-key={actionKey}
                onChange={onManualTaskNoteChange}
                disabled={pendingAction !== null}
              />
              <div className={styles.taskDetailsActions}>
                <Button
                  variant="primary"
                  onClick={handleDecisionApprove}
                  disabled={pendingAction !== null}
                  icon={<CheckCircle2 size={14} />}
                >
                  Approve (Duyệt)
                </Button>
                <Button
                  variant="danger"
                  onClick={handleDecisionReject}
                  disabled={pendingAction !== null}
                  icon={<XCircle size={14} />}
                >
                  Reject (Từ chối)
                </Button>
                <Button
                  variant="secondary"
                  onClick={handleDecisionReturn}
                  disabled={pendingAction !== null}
                  icon={<RotateCcw size={14} />}
                >
                  Return (Yêu cầu làm lại)
                </Button>
              </div>
            </div>
          )}

          {isFailed && activity.executionId && (
            <div className={styles.taskDetailsSection}>
              <div className={styles.taskDetailsSectionHeader}>
                <span className={styles.taskDetailsSectionTitle}>Xử lý lỗi</span>
              </div>
              <textarea
                className="textarea"
                rows={2}
                placeholder="Ghi chú hoặc lý do retry..."
                value={taskActionNotes?.[activity.executionId] || ''}
                data-execution-id={activity.executionId}
                onChange={onTaskActionNoteChange}
                disabled={pendingAction !== null}
              />
              <div className={styles.taskDetailsActions}>
                <Button
                  variant="secondary"
                  onClick={handleRetryClick}
                  disabled={pendingAction !== null}
                  icon={
                    pendingAction === `retry:${activity.executionId}` ? (
                      <RefreshCw size={14} className="spin" />
                    ) : (
                      <RotateCcw size={14} />
                    )
                  }
                >
                  {pendingAction === `retry:${activity.executionId}`
                    ? 'Đang retry...'
                    : 'Retry Task'}
                </Button>
              </div>
            </div>
          )}

          {isNeedsReconciliation && activity.executionId && (
            <div className={styles.taskDetailsSection}>
              <div className={styles.taskDetailsSectionHeader}>
                <span className={styles.taskDetailsSectionTitle}>
                  Đối soát Side Effect (Reconciliation)
                </span>
              </div>
              <textarea
                className="textarea"
                rows={2}
                placeholder="Lý do đối soát trước khi xác nhận..."
                value={taskActionNotes?.[activity.executionId] || ''}
                data-execution-id={activity.executionId}
                onChange={onTaskActionNoteChange}
                disabled={pendingAction !== null}
              />
              <div className={styles.taskDetailsActions}>
                <Button
                  variant="primary"
                  onClick={handleConfirmReconcileClick}
                  disabled={pendingAction !== null}
                  icon={<CheckCircle2 size={14} />}
                >
                  Xác nhận đối soát
                </Button>
              </div>
            </div>
          )}

          {displayArtifacts.length > 0 && (
            <div className={styles.taskDetailsSection}>
              <div className={styles.taskDetailsSectionHeader}>
                <span className={styles.taskDetailsSectionTitle}>
                  <FileText size={14} style={{ display: 'inline', marginRight: 6 }} />
                  Artifacts sinh ra ({displayArtifacts.length})
                </span>
              </div>
              <div className={styles.dashboardArtifacts}>
                {displayArtifacts.map((art) => (
                  <span key={art.artifactId} className="font-mono">
                    {art.relativePath || art.filePath}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className={styles.taskDetailsSection}>
            <div className={styles.taskDetailsSectionHeader}>
              <span className={styles.taskDetailsSectionTitle}>Task Output</span>
              <span className={styles.maskedNotice}>Đã bảo vệ secrets</span>
            </div>
            {Boolean(
              (displayOutput as Record<string, unknown>)?.conversationUrl ||
                (displayOutput as Record<string, unknown>)?.studioUrl,
            ) && (
              <div style={{ marginBottom: 10 }}>
                <a
                  href={String(
                    (displayOutput as Record<string, unknown>).conversationUrl ||
                      (displayOutput as Record<string, unknown>).studioUrl,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-secondary btn-sm"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                  }}
                >
                  <ExternalLink size={13} />
                  Mở phiên hội thoại trên Google AI Studio
                </a>
              </div>
            )}
            {maskedOutput ? (
              <pre className={styles.jsonViewerBox}>
                {JSON.stringify(maskedOutput, null, 2)}
              </pre>
            ) : (
              <div className="text-muted text-xs">Chưa có dữ liệu output.</div>
            )}
          </div>

          <div className={styles.taskDetailsSection}>
            <div className={styles.taskDetailsSectionHeader}>
              <span className={styles.taskDetailsSectionTitle}>Task Input</span>
              <span className={styles.maskedNotice}>Đã bảo vệ secrets</span>
            </div>
            {maskedInput ? (
              <pre className={styles.jsonViewerBox}>
                {JSON.stringify(maskedInput, null, 2)}
              </pre>
            ) : (
              <div className="text-muted text-xs">Chưa có dữ liệu input.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface DynamicWorkflowDashboardProps {
  dashboard: WorkflowDashboard;
  selectedActivityId: string | null;
  onSelectActivity: (activityId: string | null) => void;
}

function DynamicWorkflowDashboard({
  dashboard,
  selectedActivityId,
  onSelectActivity,
}: DynamicWorkflowDashboardProps) {
  const canvasRef =
    useRef<HTMLDivElement | null>(null);
  const viewerRef =
    useRef<WorkflowViewerLike | null>(null);

  useEffect(() => {
    if (
      !canvasRef.current ||
      viewerRef.current
    ) {
      return;
    }

    const viewer = new BpmnViewer({
      container: canvasRef.current,
    }) as unknown as WorkflowViewerLike;
    viewerRef.current = viewer;

    const eventBus = viewer.get('eventBus');
    const handleElementClick = (event: any) => {
      const element = event?.element;
      if (
        element &&
        element.id &&
        element.type !== 'bpmn:Process' &&
        element.type !== 'bpmn:Collaboration' &&
        element.type !== 'bpmn:SequenceFlow'
      ) {
        onSelectActivity(element.id);
      }
    };

    if (eventBus) {
      eventBus.on('element.click', handleElementClick);
    }

    const container = canvasRef.current;
    const preventZoomWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    container.addEventListener('wheel', preventZoomWheel, { passive: false });

    return () => {
      container.removeEventListener('wheel', preventZoomWheel);
      if (eventBus) {
        eventBus.off('element.click', handleElementClick);
      }
      viewer.destroy();
      viewerRef.current = null;
    };
  }, [onSelectActivity]);

  // Import XML và Fit-viewport 1 lần duy nhất khi bpmnXml thay đổi
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !dashboard.bpmnXml) {
      return;
    }

    let disposed = false;

    void viewer
      .importXML(dashboard.bpmnXml)
      .then(() => {
        if (disposed) return;

        const canvas = viewer.get('canvas');
        if (canvas && typeof canvas.zoom === 'function') {
          canvas.zoom('fit-viewport');
        }
      })
      .catch((err) => {
        console.error('[DynamicWorkflowDashboard] Không thể load BPMN XML:', err);
      });

    return () => {
      disposed = true;
    };
  }, [dashboard.bpmnXml]);

  // Cập nhật markers trên canvas khi activities hoặc selectedActivityId thay đổi mà KHÔNG re-zoom
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !dashboard.bpmnXml) {
      return;
    }

    const canvas = viewer.get('canvas');
    if (!canvas) return;

    const allMarkers = [
      'dps-dashboard-running',
      'dps-dashboard-waiting',
      'dps-dashboard-reconciliation',
      'dps-dashboard-completed',
      'dps-dashboard-failed',
      'dps-dashboard-selected',
    ];

    dashboard.activities.forEach((activity) => {
      allMarkers.forEach((m) => {
        try {
          canvas.removeMarker(activity.activityId, m);
        } catch (_e) {
          /* marker not present */
        }
      });
    });

    dashboard.activities.forEach((activity) => {
      let marker: string | null = null;
      if (activity.status === 'running') marker = 'dps-dashboard-running';
      else if (activity.status === 'waiting') marker = 'dps-dashboard-waiting';
      else if (activity.status === 'needs-reconciliation') marker = 'dps-dashboard-reconciliation';
      else if (activity.status === 'completed') marker = 'dps-dashboard-completed';
      else if (activity.status === 'failed') marker = 'dps-dashboard-failed';

      if (marker) {
        try {
          canvas.addMarker(activity.activityId, marker);
        } catch (_error) {
          /* element might not exist in XML */
        }
      }

      if (activity.activityId === selectedActivityId) {
        try {
          canvas.addMarker(activity.activityId, 'dps-dashboard-selected');
        } catch (_error) {
          /* element might not exist in XML */
        }
      }
    });
  }, [
    dashboard.activities,
    dashboard.bpmnXml,
    selectedActivityId,
  ]);

  const handleActivityCardClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const id = e.currentTarget.dataset.activityId;
      if (id) {
        onSelectActivity(id);
      }
    },
    [onSelectActivity],
  );

  const handleDetailsClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  return (
    <section
      className={`surface-card ${styles.dashboard}`}
    >
      <div className="card-header">
        <div className="card-title flex-row gap-2">
          <Workflow
            size={17}
            strokeWidth={1.8}
          />
          <span>Dynamic Workflow Dashboard</span>
        </div>
        <span className="text-muted text-xs font-mono">
          BPMN Activities: {dashboard.activities.length} • Đang chạy/chờ:{' '}
          {dashboard.activeActivityIds.length}
        </span>
      </div>

      <div
        ref={canvasRef}
        className={styles.dashboardDiagram}
        aria-label="BPMN execution diagram"
      />

      <div className={styles.dashboardLegend}>
        {(
          Object.keys(
            dashboardStatusLabels,
          ) as Array<
            keyof typeof dashboardStatusLabels
          >
        ).map((status) => (
          <span
            key={status}
            className={getDashboardStatusClass(
              status,
            )}
          >
            {dashboardStatusLabels[status]}
          </span>
        ))}
      </div>

      <div className={styles.dashboardActivities}>
        {dashboard.activities.map(
          (activity) => {
            const progress =
              summarizeDashboardValue(
                activity.progress,
              );
            const output =
              summarizeDashboardValue(
                activity.output,
              );
            const isSelected = selectedActivityId === activity.activityId;

            return (
              <article
                key={activity.activityId}
                data-activity-id={activity.activityId}
                className={`${styles.dashboardActivity} ${styles.activityCardClickable} ${
                  isSelected ? styles.activityCardSelected : ''
                }`}
                onClick={handleActivityCardClick}
                title="Bấm để xem chi tiết task execution"
              >
                <div
                  className={
                    styles.dashboardActivityHeader
                  }
                >
                  <div className="flex-col gap-1">
                    <strong>
                      {activity.name}
                    </strong>
                    <span className="text-muted text-xs font-mono">
                      {activity.activityId}
                      {activity.executionId
                        ? ` • ${activity.executionId}`
                        : ''}
                    </span>
                  </div>
                  <span
                    className={getDashboardStatusClass(
                      activity.status,
                    )}
                  >
                    {
                      dashboardStatusLabels[
                        activity.status
                      ]
                    }
                  </span>
                </div>

                <div
                  className={
                    styles.dashboardActivityMeta
                  }
                >
                  <span>
                    Type:{' '}
                    {formatActivityType(
                      activity.type,
                    )}
                  </span>
                  {activity.taskType && (
                    <span>
                      Executor:{' '}
                      {activity.taskType}
                    </span>
                  )}
                  {activity.metadata
                    .attempt !== undefined && (
                    <span>
                      Attempt:{' '}
                      {String(
                        activity.metadata
                          .attempt,
                      )}
                    </span>
                  )}
                  {activity.durationMs !== undefined && activity.durationMs !== null && (
                    <span>
                      Duration: {formatDuration(activity.durationMs)}
                    </span>
                  )}
                </div>

                {progress && (
                  <details onClick={handleDetailsClick}>
                    <summary>Progress</summary>
                    <pre>{progress}</pre>
                  </details>
                )}

                {activity.error && (
                  <div
                    className={
                      styles.dashboardError
                    }
                  >
                    <strong>
                      {activity.error.code ||
                        'TASK_FAILED'}
                    </strong>
                    <span>
                      {activity.error.message ||
                        'Task execution failed.'}
                    </span>
                  </div>
                )}

                {activity.artifacts.length >
                  0 && (
                  <div
                    className={
                      styles.dashboardArtifacts
                    }
                  >
                    <strong>Artifacts</strong>
                    {activity.artifacts.map(
                      (artifact) => (
                        <span
                          key={
                            artifact.artifactId
                          }
                          className="font-mono"
                        >
                          {artifact.relativePath ||
                            artifact.filePath}
                        </span>
                      ),
                    )}
                  </div>
                )}

                {output && (
                  <details onClick={handleDetailsClick}>
                    <summary>Output</summary>
                    <pre>{output}</pre>
                  </details>
                )}
              </article>
            );
          },
        )}
      </div>
    </section>
  );
}

export const WorkflowSurface: React.FC<
  WorkflowSurfaceProps
> = ({
  configs: _configs,
  project,
  onNotify,
  onProjectUpdated,
  onNavigateToDesigner,
}) => {
  const [workflowState, setWorkflowState] =
    useState<WorkflowProcessState | null>(null);
  const [workflowDashboard, setWorkflowDashboard] =
    useState<WorkflowDashboard | null>(null);
  const [selectedActivityId, setSelectedActivityId] =
    useState<string | null>(null);
  const [showStartForm, setShowStartForm] =
    useState(false);
  const [isLoading, setIsLoading] =
    useState(false);
  const [pendingAction, setPendingAction] =
    useState<string | null>(null);
  const [startConfiguration, setStartConfiguration] =
    useState<WorkflowStartConfiguration | null>(
      null,
    );
  const [loadConfigError, setLoadConfigError] =
    useState<string | null>(null);
  const [showSelectModal, setShowSelectModal] =
    useState(false);
  const [searchWorkflowTerm, setSearchWorkflowTerm] =
    useState('');
  const [startFormValues, setStartFormValues] =
    useState<
      Record<string, Record<string, unknown>>
    >({});
  const [startFormErrors, setStartFormErrors] =
    useState<Record<string, string>>({});
  const [
    runtimeInputValues,
    setRuntimeInputValues,
  ] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [
    runtimeInputErrors,
    setRuntimeInputErrors,
  ] = useState<Record<string, string>>({});
  const [manualTaskNotes, setManualTaskNotes] =
    useState<Record<string, string>>({});
  const [taskActionNotes, setTaskActionNotes] =
    useState<Record<string, string>>({});
  const [
    reconciliationReports,
    setReconciliationReports,
  ] = useState<
    Record<string, WorkflowReconciliationReport>
  >({});
  const [runMode, setRunMode] =
    useState<'sequential' | 'parallel'>(
      'sequential',
    );
  const [workerCount, setWorkerCount] =
    useState(2);
  const [continueSession, setContinueSession] =
    useState(false);
  const [charLimit, setCharLimit] =
    useState(450);
  const [reviewContent, setReviewContent] =
    useState('');
  const [isReviewLoading, setIsReviewLoading] =
    useState(false);
  const runnerSettings =
    project.settings?.scenarioRunner &&
    typeof project.settings.scenarioRunner ===
      'object'
      ? (project.settings
          .scenarioRunner as {
          continueSession?: boolean;
          historyUrl?: string;
        })
      : {};
  const scriptArtifact =
    getScriptArtifact(workflowState);
  const selectedDefinition =
    project.workflowDefinition || null;
  const startFormDraftKey =
    project?.id && selectedDefinition?.definitionId
      ? `workflow_start_form_draft:${project.id}:${selectedDefinition.definitionId}`
      : null;
  const [publishedWorkflows, setPublishedWorkflows] =
    useState<WorkflowDefinitionSummary[]>([]);
  const [assignKey, setAssignKey] =
    useState<string>('');
  const dynamicGroups =
    startConfiguration?.startForm.groups || [];
  const hasDynamicStartForm =
    dynamicGroups.length > 0;

  const notify = useCallback(
    (message: string) => {
      onNotify?.(message);
    },
    [onNotify],
  );

  useEffect(() => {
    void window.podcastStudioApi
      .listWorkflowDefinitions()
      .then((defs) => {
        const published = defs.filter((d) => Boolean(d.bpmnSource));
        setPublishedWorkflows(published);
        if (published.length > 0) {
          setAssignKey(
            `${published[0].definitionId}:${published[0].version}`,
          );
        }
      })
      .catch(() => setPublishedWorkflows([]));
  }, []);

  const loadActiveWorkflow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api || !project?.id) return;

    setIsLoading(true);
    try {
      const state = await api.getActiveWorkflow(project.id);
      setWorkflowState(state);
      setWorkflowDashboard(
        state
          ? await api.getWorkflowDashboard(
              state.instanceId,
            )
          : null,
      );
      if (!state) {
        setShowStartForm(true);
      }
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể tải workflow: ${error.message}`
          : 'Không thể tải workflow hiện tại.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [notify, project?.id]);

  const loadStartConfiguration =
    useCallback(async () => {
      if (!selectedDefinition) {
        setStartConfiguration(null);
        setLoadConfigError(null);
        return;
      }
      try {
        const configuration =
          await window.podcastStudioApi
            .getWorkflowStartConfiguration({
              definitionId:
                selectedDefinition.definitionId,
              definitionVersion:
                selectedDefinition.definitionVersion,
            });
        setStartConfiguration(configuration);
        setLoadConfigError(null);

        let cachedValues: Record<string, Record<string, unknown>> = {};
        if (startFormDraftKey) {
          try {
            const raw = localStorage.getItem(startFormDraftKey);
            if (raw) {
              cachedValues = JSON.parse(raw) as Record<
                string,
                Record<string, unknown>
              >;
            }
          } catch {
            cachedValues = {};
          }
        }

        setStartFormValues((current) => {
          const next = {
            ...current,
          };

          configuration.startForm.groups.forEach(
            (group) => {
              const groupValues = {
                ...(cachedValues[group.activityId] || {}),
                ...(next[group.activityId] || {}),
              };

              group.fields.forEach((field) => {
                if (
                  !field.collectAtStart ||
                  groupValues[field.name] !==
                    undefined
                ) {
                  return;
                }

                groupValues[field.name] =
                  field.defaultValue ??
                  (field.type === 'list'
                    ? []
                    : '');
              });

              next[group.activityId] =
                groupValues;
            },
          );

          return next;
        });
      } catch (error) {
        setStartConfiguration(null);
        const errMsg =
          error instanceof Error
            ? error.message
            : 'Không thể phân tích Dynamic Start Form.';
        setLoadConfigError(errMsg);
        notify(`Lỗi cấu hình Workflow: ${errMsg}`);
      }
    }, [
      notify,
      selectedDefinition?.definitionId,
      selectedDefinition?.definitionVersion,
      startFormDraftKey,
    ]);

  const handleAssignWorkflow = useCallback(
    async (customKey?: string) => {
      const keyToAssign = customKey || assignKey;
      if (!keyToAssign) return;
      const [defId, verStr] = keyToAssign.split(':');
      const ver = Number(verStr) || 1;

      if (
        workflowState &&
        !terminalStatuses.has(workflowState.status)
      ) {
        notify('Không thể thay đổi Workflow khi đang có tiến trình thực thi.');
        return;
      }

      setPendingAction('assign');
      try {
        const res =
          await window.podcastStudioApi.setProjectWorkflowAssignment(
            project.id,
            defId,
            ver,
          );
        const updatedAssignment = {
          definitionId: res.definitionId,
          definitionVersion: res.definitionVersion,
        };
        project.workflowDefinition = updatedAssignment;
        if (onProjectUpdated) {
          onProjectUpdated({
            ...project,
            workflowDefinition: updatedAssignment,
          });
        }
        notify(`Đã gán workflow "${defId}" v${ver} cho dự án.`);
        setShowSelectModal(false);
        void loadStartConfiguration();
      } catch (error) {
        notify(
          error instanceof Error
            ? `Không thể gán workflow: ${error.message}`
            : 'Không thể gán workflow cho dự án.',
        );
      } finally {
        setPendingAction(null);
      }
    },
    [
      assignKey,
      loadStartConfiguration,
      notify,
      onProjectUpdated,
      project,
      workflowState,
    ],
  );
  const handleOpenSelectModal = useCallback(() => {
    setShowSelectModal(true);
  }, []);

  const handleCloseSelectModal = useCallback(() => {
    setShowSelectModal(false);
  }, []);

  const handleSearchTermChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearchWorkflowTerm(e.target.value);
    },
    [],
  );

  const handleModalItemClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const key = e.currentTarget.dataset.workflowKey;
      if (key) setAssignKey(key);
    },
    [],
  );

  const handleConfirmSelectModal = useCallback(() => {
    void handleAssignWorkflow(assignKey);
  }, [assignKey, handleAssignWorkflow]);

  useEffect(() => {
    void loadActiveWorkflow();
    void loadStartConfiguration();

    const unsubscribe =
      window.podcastStudioApi.onWorkflowStateChanged(
        (state) => {
          if (
            state.projectContext?.projectId &&
            state.projectContext.projectId !== project.id
          ) {
            return;
          }
          setWorkflowState(state);
          void window.podcastStudioApi
            .getWorkflowDashboard(
              state.instanceId,
            )
            .then(setWorkflowDashboard)
            .catch((error) => {
              notify(
                error instanceof Error
                  ? `Không thể cập nhật Workflow Dashboard: ${error.message}`
                  : 'Không thể cập nhật Workflow Dashboard.',
              );
            });
        },
      );

    return unsubscribe;
  }, [
    loadActiveWorkflow,
    loadStartConfiguration,
    project.id,
    notify,
  ]);

  useEffect(() => {
    if (
      workflowState?.status !== 'waiting' ||
      !scriptArtifact?.relativePath
    ) {
      setReviewContent('');
      return;
    }

    let disposed = false;
    setIsReviewLoading(true);

    void window.podcastStudioApi
      .readProjectTextFile(
        scriptArtifact.relativePath,
      )
      .then((file) => {
        if (!disposed) {
          setReviewContent(file.content);
        }
      })
      .catch((error) => {
        if (!disposed) {
          notify(
            error instanceof Error
              ? `Không thể đọc script artifact: ${error.message}`
              : 'Không thể đọc script artifact.',
          );
        }
      })
      .finally(() => {
        if (!disposed) {
          setIsReviewLoading(false);
        }
      });

    return () => {
      disposed = true;
    };
  }, [
    notify,
    scriptArtifact?.relativePath,
    workflowState?.status,
  ]);

  function updateStartField(
    activityId: string,
    fieldName: string,
    value: unknown,
  ) {
    const fieldId = `${activityId}:${fieldName}`;

    setStartFormValues((current) => {
      const updated = {
        ...current,
        [activityId]: {
          ...(current[activityId] || {}),
          [fieldName]: value,
        },
      };

      if (startFormDraftKey) {
        try {
          localStorage.setItem(
            startFormDraftKey,
            JSON.stringify(updated),
          );
        } catch {
          // ignore storage quota error
        }
      }

      return updated;
    });
    setStartFormErrors((current) => {
      if (!current[fieldId]) return current;

      const next = {
        ...current,
      };
      delete next[fieldId];
      return next;
    });
  }

  function handleDynamicFieldChange(
    event: React.ChangeEvent<
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
    >,
  ) {
    const activityId =
      event.currentTarget.dataset.activityId;
    const fieldName =
      event.currentTarget.dataset.fieldName;
    const fieldType =
      event.currentTarget.dataset.fieldType;

    if (!activityId || !fieldName) return;

    const rawValue = event.currentTarget.value;
    updateStartField(
      activityId,
      fieldName,
      fieldType === 'list'
        ? rawValue
            .split('\n')
            .map((item) => item.trim())
            .filter(Boolean)
        : fieldType === 'number' &&
            rawValue !== ''
          ? Number(rawValue)
          : rawValue,
    );
  }

  function validateDynamicStartForm() {
    const errors: Record<string, string> = {};

    dynamicGroups.forEach((group) => {
      group.fields.forEach((field) => {
        if (!field.collectAtStart) return;

        const value =
          startFormValues[group.activityId]?.[
            field.name
          ] ?? field.defaultValue;
        const empty =
          value === null ||
          value === undefined ||
          (typeof value === 'string' &&
            !value.trim()) ||
          (Array.isArray(value) &&
            value.length === 0);

        if (field.required && empty) {
          errors[field.id] =
            `${field.label} là bắt buộc.`;
          return;
        }

        const minLength = Number(
          field.validation.minLength,
        );
        if (
          !empty &&
          Number.isFinite(minLength) &&
          (typeof value === 'string' ||
            Array.isArray(value)) &&
          value.length < minLength
        ) {
          errors[field.id] =
            `${field.label} cần ít nhất ${minLength} ký tự hoặc phần tử.`;
        }
      });
    });

    setStartFormErrors(errors);
    const firstError =
      Object.values(errors)[0];
    if (firstError) notify(firstError);

    return Object.keys(errors).length === 0;
  }

  function renderDynamicField(
    groupActivityId: string,
    field: WorkflowStartFormField,
  ) {
    const value =
      startFormValues[groupActivityId]?.[
        field.name
      ] ??
      field.defaultValue ??
      (field.type === 'list' ? [] : '');
    const commonProps = {
      'data-activity-id': groupActivityId,
      'data-field-name': field.name,
      'data-field-type': field.type,
      disabled: pendingAction !== null,
      onChange: handleDynamicFieldChange,
    };

    if (field.type === 'textarea') {
      return (
        <textarea
          {...commonProps}
          className="textarea"
          value={String(value)}
          rows={4}
        />
      );
    }

    if (field.type === 'list') {
      return (
        <textarea
          {...commonProps}
          className="textarea"
          value={
            Array.isArray(value)
              ? value.join('\n')
              : String(value)
          }
          rows={4}
          placeholder="Mỗi dòng là một giá trị"
        />
      );
    }

    if (field.type === 'select') {
      return (
        <select
          {...commonProps}
          className="select"
          value={String(value)}
        >
          <option value="">Chọn giá trị</option>
          {field.options.map((option) => {
            const optionValue =
              typeof option === 'object' &&
              option !== null
                ? String(
                    (option as {
                      value?: unknown;
                    }).value ?? '',
                  )
                : String(option);
            const optionLabel =
              typeof option === 'object' &&
              option !== null
                ? String(
                    (option as {
                      label?: unknown;
                    }).label ?? optionValue,
                  )
                : optionValue;

            return (
              <option
                key={optionValue}
                value={optionValue}
              >
                {optionLabel}
              </option>
            );
          })}
        </select>
      );
    }

    return (
      <input
        {...commonProps}
        className="input"
        type={
          field.type === 'number'
            ? 'number'
            : 'text'
        }
        value={String(value)}
        min={
          field.validation.min === undefined
            ? undefined
            : Number(field.validation.min)
        }
        max={
          field.validation.max === undefined
            ? undefined
            : Number(field.validation.max)
        }
        placeholder={
          field.type === 'file-reference'
            ? 'Đường dẫn file trong Project'
            : undefined
        }
      />
    );
  }

  function handleRunModeChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setRunMode(
      event.currentTarget.value === 'parallel'
        ? 'parallel'
        : 'sequential',
    );
  }

  function handleWorkerCountChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setWorkerCount(
      Math.max(
        1,
        Math.min(
          5,
          Number(event.currentTarget.value) ||
            1,
        ),
      ),
    );
  }

  function handleContinueSessionChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setContinueSession(
      event.currentTarget.checked,
    );
  }

  function handleCharLimitChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setCharLimit(
      Math.max(
        1,
        Number(event.currentTarget.value) ||
          450,
      ),
    );
  }

  function handleOpenScriptArtifact() {
    if (scriptArtifact?.relativePath) {
      void window.podcastStudioApi.openProjectPath(
        scriptArtifact.relativePath,
      );
      return;
    }

    if (scriptArtifact?.filePath) {
      void window.podcastStudioApi.openPath(
        scriptArtifact.filePath,
      );
    }
  }

  async function handleStartWorkflow() {
    if (!selectedDefinition) {
      notify(
        'Dự án chưa được gán Workflow. Vui lòng gán một Published Workflow trước khi bắt đầu.',
      );
      return;
    }

    if (
      hasDynamicStartForm &&
      !validateDynamicStartForm()
    ) {
      return;
    }

    setPendingAction('start');
    try {
      const state = await window.podcastStudioApi.startAssignedWorkflow({
        projectId: project.id,
        variables: hasDynamicStartForm ? { startFormValues } : {},
        pilotConfiguration: {
          worker: {
            mode: runMode,
            workerCount:
              runMode === 'parallel'
                ? workerCount
                : 1,
            startAt: 0,
          },
          studio: {
            continueSession:
              continueSession &&
              Boolean(runnerSettings.historyUrl),
            historyUrl: runnerSettings.historyUrl || '',
          },
          splitOptions: {
            chunkCount: 1,
            overlapLines: 0,
            charLimit,
            splitBySpeaker: true,
            preserveQuotes: true,
          },
        },
        metadata: {
          startedFrom: 'project-workflow-ui',
        },
      });
      setWorkflowState(state);
      setWorkflowDashboard(
        await window.podcastStudioApi.getWorkflowDashboard(
          state.instanceId,
        ),
      );
      setShowStartForm(false);
      if (startFormDraftKey) {
        try {
          localStorage.removeItem(startFormDraftKey);
        } catch {
          // ignore
        }
      }
      notify(
        `Đã bắt đầu ${startConfiguration?.definitionName || selectedDefinition.definitionId}.`,
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể bắt đầu workflow: ${error.message}`
          : 'Không thể bắt đầu workflow.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleReviewDecision(
    activity: WorkflowActivityState,
    decision:
      | 'approve'
      | 'reject'
      | 'return',
  ) {
    const actionKey = `${activity.activityId}:${activity.executionId || activity.activityId}`;
    setPendingAction(
      `${decision}:${activity.executionId || activity.activityId}`,
    );
    try {
      const state =
        await window.podcastStudioApi.completeWorkflowUserTask({
          instanceId: workflowState!.instanceId,
          activityId: activity.activityId,
          executionId: activity.executionId,
          decision,
          submissionId:
            `manual:${workflowState!.instanceId}:${actionKey}:${decision}`,
          variables: {
            manualTaskNote:
              manualTaskNotes[actionKey] ||
              '',
          },
        });
      setWorkflowState(state);
      setWorkflowDashboard(
        await window.podcastStudioApi
          .getWorkflowDashboard(
            state.instanceId,
          ),
      );
      notify(
        decision === 'approve'
          ? 'Đã gửi kết quả Approve. BPMN Gateway quyết định bước tiếp theo.'
          : decision === 'reject'
            ? 'Đã gửi kết quả Reject. BPMN Gateway quyết định bước tiếp theo.'
            : 'Đã gửi kết quả Return. BPMN Gateway quyết định bước tiếp theo.',
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể hoàn thành User Task: ${error.message}`
          : 'Không thể hoàn thành User Task.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  function handleReviewDecisionClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const activityId =
      event.currentTarget.dataset.activityId;
    const executionId =
      event.currentTarget.dataset.executionId || null;
    const decision =
      event.currentTarget.dataset.decision;

    if (
      !activityId ||
      (decision !== 'approve' &&
        decision !== 'reject' &&
        decision !== 'return')
    ) {
      notify(
        'Không xác định được User Task hoặc quyết định cần gửi.',
      );
      return;
    }

    const activity = waitingTasks.find(
      (item) =>
        item.activityId === activityId &&
        item.executionId === executionId,
    );

    if (!activity) {
      notify(
        'User Task không còn ở trạng thái chờ duyệt.',
      );
      return;
    }

    void handleReviewDecision(activity, decision);
  }

  function handleManualTaskNoteChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    const actionKey =
      event.currentTarget.dataset.actionKey;
    if (!actionKey) return;

    setManualTaskNotes((current) =>
      Object.assign(
        {},
        current,
        Object.fromEntries([
          [
            actionKey,
            event.currentTarget.value,
          ],
        ]),
      ),
    );
  }

  function handleTaskActionNoteChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    const executionId =
      event.currentTarget.dataset.executionId;
    if (!executionId) return;

    setTaskActionNotes((current) =>
      Object.assign(
        {},
        current,
        Object.fromEntries([
          [
            executionId,
            event.currentTarget.value,
          ],
        ]),
      ),
    );
  }

  async function refreshWorkflowRuntime(
    instanceId: string,
  ) {
    const [state, dashboard] =
      await Promise.all([
        window.podcastStudioApi
          .getWorkflowState(instanceId),
        window.podcastStudioApi
          .getWorkflowDashboard(instanceId),
      ]);
    setWorkflowState(state);
    setWorkflowDashboard(dashboard);
  }

  const triggerTaskRetry = useCallback(
    async (executionId: string) => {
      if (!workflowState?.instanceId) {
        notify(
          'Không tìm thấy thông tin workflow instance hiện tại. Vui lòng bấm Làm mới.',
        );
        return;
      }
      if (!executionId) {
        notify('Không xác định được executionId của task để retry.');
        return;
      }

      const activity = workflowDashboard?.activities.find(
        (a) => a.executionId === executionId,
      );
      const isNeedsReconciliation =
        activity?.status === 'needs-reconciliation';
      const auditReason = taskActionNotes[executionId]?.trim() || '';

      if (isNeedsReconciliation && !auditReason) {
        notify(
          'Vui lòng nhập lý do / ghi chú đối soát side effect trước khi retry task needs-reconciliation.',
        );
        return;
      }

      setPendingAction(`retry:${executionId}`);
      notify('Đang gửi yêu cầu retry task...');
      try {
        const dashboard = await window.podcastStudioApi.retryWorkflowTask({
          instanceId: workflowState.instanceId,
          executionId,
          submissionId: `retry:${workflowState.instanceId}:${executionId}:${Date.now()}`,
          reason: auditReason,
          sideEffectReconciled: isNeedsReconciliation,
        });
        setWorkflowDashboard(dashboard);
        await refreshWorkflowRuntime(workflowState.instanceId);
        notify(
          'Retry attempt mới đã hoàn thành. Execution và idempotency key cũ được giữ nguyên trong audit history.',
        );
      } catch (error) {
        notify(
          error instanceof Error
            ? `Không thể retry Task: ${error.message}`
            : 'Không thể retry Task.',
        );
      } finally {
        setPendingAction(null);
      }
    },
    [
      workflowState,
      workflowDashboard,
      taskActionNotes,
      notify,
      refreshWorkflowRuntime,
    ],
  );

  const handleTaskRetryClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const executionId = event.currentTarget.dataset.executionId;
      if (executionId) {
        void triggerTaskRetry(executionId);
      }
    },
    [triggerTaskRetry],
  );

  async function handleInspectReconciliationClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const executionId =
      event.currentTarget.dataset.executionId;
    if (!workflowState || !executionId) {
      return;
    }

    setPendingAction(
      `inspect:${executionId}`,
    );
    try {
      const report =
        await window.podcastStudioApi
          .inspectWorkflowReconciliation({
            instanceId:
              workflowState.instanceId,
            executionId,
          });
      setReconciliationReports((prev) => ({
        ...prev,
        [executionId]: report,
      }));
      notify(
        report.reconciliationWarning ||
          (report.canConfirm
            ? `Đối soát hợp lệ: ${report.validArtifacts.length} artifact đã commit, output có thể xác nhận.`
            : `Chưa thể xác nhận: ${report.invalidArtifacts.length} artifact thiếu/hỏng hoặc output chưa có. Không có automatic retry.`),
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể kiểm tra reconciliation: ${error.message}`
          : 'Không thể kiểm tra reconciliation.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleConfirmReconciliationClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const executionId =
      event.currentTarget.dataset.executionId;
    if (!workflowState || !executionId) {
      return;
    }

    setPendingAction(
      `confirm:${executionId}`,
    );
    try {
      const dashboard =
        await window.podcastStudioApi
          .confirmWorkflowReconciliation({
            instanceId:
              workflowState.instanceId,
            executionId,
            submissionId:
              `reconcile-confirm:${workflowState.instanceId}:${executionId}`,
            note:
              taskActionNotes[executionId] ||
              '',
          });
      setWorkflowDashboard(dashboard);
      await refreshWorkflowRuntime(
        workflowState.instanceId,
      );
      notify(
        'Đã xác nhận output và artifact hiện có. Output cũ được giữ nguyên và quyết định đã ghi audit.',
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể xác nhận reconciliation: ${error.message}`
          : 'Không thể xác nhận reconciliation.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleCancelWorkflow() {
    if (!workflowState) return;

    setPendingAction('cancel');
    try {
      const state =
        await window.podcastStudioApi.cancelWorkflow(
          workflowState.instanceId,
        );
      setWorkflowState(state);
      notify('Workflow đã được hủy an toàn.');
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể hủy workflow: ${error.message}`
          : 'Không thể hủy workflow.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  const hasActiveExecution =
    workflowState !== null &&
    !terminalStatuses.has(workflowState.status);

  const canStart =
    Boolean(selectedDefinition) &&
    !loadConfigError &&
    !hasActiveExecution;
  const canCancel =
    workflowState &&
    !terminalStatuses.has(workflowState.status) &&
    workflowState.status !== 'cancelling';
  const waitingTasks =
    workflowState?.waitingActivities || [];
  const runtimeInputForms =
    workflowState?.runtimeInputForms || [];
  const reviewTasks = waitingTasks.filter(
    (activity) =>
      activity.metadata?.waitingType !==
      'runtime-input',
  );

  function getRuntimeInputFormKey(
    activityId: string,
    executionId: string,
  ) {
    return `${activityId}:${executionId}`;
  }

  function handleRuntimeInputChange(
    event: React.ChangeEvent<
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
    >,
  ) {
    const formKey =
      event.currentTarget.dataset.formKey;
    const fieldName =
      event.currentTarget.dataset.fieldName;
    const fieldType =
      event.currentTarget.dataset.fieldType;

    if (!formKey || !fieldName) return;

    const rawValue = event.currentTarget.value;
    const value =
      fieldType === 'list'
        ? rawValue
            .split('\n')
            .map((item) => item.trim())
            .filter(Boolean)
        : fieldType === 'number' &&
            rawValue !== ''
          ? Number(rawValue)
          : rawValue;

    setRuntimeInputValues((current) =>
      Object.assign(
        {},
        current,
        Object.fromEntries([
          [
            formKey,
            Object.assign(
              {},
              current[formKey] || {},
              Object.fromEntries([
                [fieldName, value],
              ]),
            ),
          ],
        ]),
      ),
    );
    setRuntimeInputErrors((current) => {
      const errorKey = `${formKey}:${fieldName}`;
      if (!current[errorKey]) return current;

      const next = {
        ...current,
      };
      delete next[errorKey];
      return next;
    });
  }

  async function handleRuntimeInputSubmit(
    form: (typeof runtimeInputForms)[number],
  ) {
    const formKey = getRuntimeInputFormKey(
      form.activityId,
      form.executionId,
    );
    const values =
      runtimeInputValues[formKey] || {};
    const errors: Record<string, string> = {};

    form.requiredFields.forEach((field) => {
      const value =
        values[field.name] ??
        field.defaultValue;
      const empty =
        value === null ||
        value === undefined ||
        (typeof value === 'string' &&
          !value.trim()) ||
        (Array.isArray(value) &&
          value.length === 0);

      if (field.required && empty) {
        errors[`${formKey}:${field.name}`] =
          `${field.label} là bắt buộc.`;
      }
    });

    setRuntimeInputErrors(errors);
    const firstError =
      Object.values(errors)[0];
    if (firstError) {
      notify(firstError);
      return;
    }

    setPendingAction(
      `runtime-input:${formKey}`,
    );
    try {
      const state =
        await window.podcastStudioApi
          .submitWorkflowRuntimeInput({
            instanceId: form.instanceId,
            activityId: form.activityId,
            executionId: form.executionId,
            input: values,
            submissionId:
              `ui:${form.instanceId}:${form.activityId}:${form.executionId}`,
          });
      setWorkflowState(state);
      setWorkflowDashboard(
        await window.podcastStudioApi
          .getWorkflowDashboard(
            state.instanceId,
          ),
      );
      setRuntimeInputValues((current) => {
        const next = {
          ...current,
        };
        delete next[formKey];
        return next;
      });
      notify(
        `Đã gửi runtime input cho ${form.activityId}.`,
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể gửi runtime input: ${error.message}`
          : 'Không thể gửi runtime input.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  function handleRuntimeInputSubmitClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const activityId =
      event.currentTarget.dataset.activityId;
    const executionId =
      event.currentTarget.dataset.executionId;

    if (!activityId || !executionId) return;

    const form = runtimeInputForms.find(
      (candidate) =>
        candidate.activityId === activityId &&
        candidate.executionId === executionId,
    );

    if (!form) {
      notify(
        'Runtime Input Form không còn ở trạng thái chờ.',
      );
      return;
    }

    void handleRuntimeInputSubmit(form);
  }

  const handleOpenNewStartForm = useCallback(() => {
    setShowStartForm(true);
  }, []);

  const handleBackToDashboard = useCallback(() => {
    setShowStartForm(false);
  }, []);

  const handleCloseSelectedActivity = useCallback(() => {
    setSelectedActivityId(null);
  }, []);

  const handlePanelRetryTask = useCallback(
    (executionId: string) => {
      void triggerTaskRetry(executionId);
    },
    [triggerTaskRetry],
  );

  const handlePanelConfirmReconciliation = useCallback(
    (executionId: string) => {
      const fakeEvent = {
        currentTarget: { dataset: { executionId } },
      } as unknown as React.MouseEvent<HTMLButtonElement>;
      void handleConfirmReconciliationClick(fakeEvent);
    },
    [],
  );

  return (
    <div className={`surface-container ${styles.page}`}>
      <div className={`surface-header ${styles.header}`}>
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Workflow
              size={20}
              strokeWidth={2}
              className="text-accent"
            />
            <span>Project Workflow</span>
          </h1>
          <p className="text-muted text-sm">
            Thực thi và giám sát quy trình sản xuất podcast tự động theo BPMN Definition được gán.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Button
            variant="secondary"
            onClick={loadActiveWorkflow}
            disabled={isLoading || pendingAction !== null}
            icon={
              <RefreshCw
                size={14}
                strokeWidth={1.8}
              />
            }
          >
            Làm mới
          </Button>
          {canStart && (
            <Button
              onClick={handleStartWorkflow}
              disabled={pendingAction !== null}
              icon={
                <Play size={14} strokeWidth={1.8} />
              }
            >
              Start Workflow
            </Button>
          )}
          {workflowState &&
            terminalStatuses.has(workflowState.status) &&
            !showStartForm && (
              <Button
                variant="primary"
                onClick={handleOpenNewStartForm}
                disabled={pendingAction !== null}
                icon={<Play size={14} strokeWidth={1.8} />}
              >
                Cấu hình chạy mới
              </Button>
            )}
          {canCancel && (
            <Button
              variant="secondary"
              onClick={handleCancelWorkflow}
              disabled={pendingAction !== null}
              icon={
                <CircleStop
                  size={14}
                  strokeWidth={1.8}
                />
              }
            >
              Cancel Workflow
            </Button>
          )}
        </div>
      </div>

      {!workflowState || showStartForm ? (
        <div className={styles.content}>
          <div className={`surface-card ${styles.configPanel}`}>
            {showStartForm && workflowState && (
              <div
                className="flex-between"
                style={{
                  padding: '12px 14px',
                  marginBottom: '16px',
                  background: 'rgba(99, 102, 241, 0.08)',
                  borderRadius: '8px',
                  border: '1px solid var(--color-accent, #6366f1)',
                }}
              >
                <div className="flex-col gap-1">
                  <strong>Thiết lập phiên chạy mới</strong>
                  <span className="text-muted text-xs font-mono">
                    Phiên trước: {workflowState.instanceId} ({statusLabels[workflowState.status]})
                  </span>
                </div>
                <Button
                  variant="secondary"
                  onClick={handleBackToDashboard}
                  icon={<RotateCcw size={13} />}
                >
                  Xem kết quả phiên trước
                </Button>
              </div>
            )}
            <div className="card-header">
              <div className="card-title flex-row gap-2">
                <Workflow
                  size={16}
                  strokeWidth={1.8}
                />
                <span>
                  Cấu hình khởi chạy Workflow
                </span>
              </div>
              <span className="badge badge-accent">
                {selectedDefinition ? 'Đã gán Workflow' : 'Chưa gán Workflow'}
              </span>
            </div>

            <div className={styles.form}>
              {(!selectedDefinition || loadConfigError) && (
                <div className={styles.emptyWorkflowBox}>
                  <div className={styles.emptyWorkflowIcon}>
                    <Workflow size={28} />
                  </div>
                  <h4 className={styles.emptyWorkflowTitle}>
                    {loadConfigError
                      ? 'Workflow không hợp lệ hoặc đã bị xóa'
                      : 'Chưa thiết lập Workflow'}
                  </h4>
                  <p className={styles.emptyWorkflowDesc}>
                    {loadConfigError
                      ? `Cấu hình Workflow "${selectedDefinition?.definitionId}" v${selectedDefinition?.definitionVersion} của dự án không còn tồn tại trong hệ thống. Vui lòng chọn một Workflow hợp lệ khác hoặc tạo mới.`
                      : 'Dự án này chưa được gán Workflow để thực thi sản xuất podcast. Bạn có thể tạo Workflow mới trên BPMN Designer hoặc chọn một Workflow có sẵn từ thư viện.'}
                  </p>
                  <div className={styles.emptyWorkflowActions}>
                    <Button
                      variant="primary"
                      onClick={onNavigateToDesigner}
                      icon={<FilePlus2 size={15} />}
                    >
                      Tạo Workflow mới
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={handleOpenSelectModal}
                      icon={<FolderOpen size={15} />}
                    >
                      Chọn Workflow có sẵn
                    </Button>
                  </div>
                </div>
              )}

              {selectedDefinition && !loadConfigError && (
                <>
                  <div className={styles.assignedWorkflowBanner}>
                    <div className={styles.assignedWorkflowInfo}>
                      <span className={styles.assignedWorkflowLabel}>
                        Quy trình đang gán:
                      </span>
                      <strong className={styles.assignedWorkflowName}>
                        {startConfiguration?.definitionName ||
                          selectedDefinition.definitionId}
                      </strong>
                      <span className="badge badge-accent">
                        v
                        {startConfiguration?.definitionVersion ||
                          selectedDefinition.definitionVersion}
                      </span>
                    </div>
                    <Button
                      variant="secondary"
                      onClick={handleOpenSelectModal}
                      disabled={pendingAction !== null}
                      icon={<FolderOpen size={14} />}
                    >
                      Đổi Workflow
                    </Button>
                  </div>

                  {hasDynamicStartForm ? (
                    <>
                      {dynamicGroups.map((group) => (
                        <section
                          key={group.activityId}
                          className={styles.startFormGroup}
                        >
                          <div className={styles.startFormGroupHeader}>
                            <div>
                              <strong>{group.activityName}</strong>
                              <span>{group.scenarioName}</span>
                            </div>
                            <span className="badge">{group.activityId}</span>
                          </div>

                          {group.fields.map((field) =>
                            field.collectAtStart ? (
                              <label
                                key={field.id}
                                className={styles.variableField}
                              >
                                <span className={styles.dynamicFieldLabel}>
                                  {field.label}
                                  {field.required ? ' *' : ''}
                                </span>
                                {field.description && (
                                  <small className={styles.helperText}>
                                    {field.description}
                                  </small>
                                )}
                                {renderDynamicField(group.activityId, field)}
                                {startFormErrors[field.id] && (
                                  <small className={styles.fieldError}>
                                    {startFormErrors[field.id]}
                                  </small>
                                )}
                              </label>
                            ) : (
                              <div
                                key={field.id}
                                className={styles.resolvedField}
                              >
                                <span>{field.label}</span>
                                <span className="badge">
                                  {field.source === 'previous-task-output'
                                    ? 'Previous Task Output'
                                    : field.source === 'static-configuration'
                                      ? 'Static Configuration'
                                      : 'Thu thập khi đến task'}
                                </span>
                              </div>
                            ),
                          )}
                        </section>
                      ))}
                    </>
                  ) : (
                    <div className={styles.noStartFormNotice}>
                      <div className={styles.noStartFormHeader}>
                        <CheckCircle2 size={18} />
                        <span>Quy trình đã sẵn sàng khởi chạy</span>
                      </div>
                      <p>
                        Workflow <strong>{startConfiguration?.definitionName || selectedDefinition.definitionId}</strong> v{startConfiguration?.definitionVersion || selectedDefinition.definitionVersion} không yêu cầu tham số đầu vào khi khởi chạy. Các kịch bản và cấu hình được thiết lập trực tiếp trong từng Task của BPMN.
                      </p>
                    </div>
                  )}

                  <details className={styles.advancedOptions}>
                    <summary className={styles.advancedOptionsSummary}>
                      Tùy chọn thực thi nâng cao (Executor Settings)
                    </summary>
                    <div className={styles.executionGrid}>
                      <label className={styles.field}>
                        <span>EXECUTION MODE</span>
                        <select
                          className="select"
                          value={runMode}
                          onChange={handleRunModeChange}
                          disabled={pendingAction !== null}
                        >
                          <option value="sequential">Sequential</option>
                          <option value="parallel">Parallel</option>
                        </select>
                      </label>

                      <label className={styles.field}>
                        <span>WORKERS</span>
                        <input
                          type="number"
                          className="input"
                          min={1}
                          max={5}
                          value={runMode === 'parallel' ? workerCount : 1}
                          onChange={handleWorkerCountChange}
                          disabled={
                            runMode !== 'parallel' || pendingAction !== null
                          }
                        />
                      </label>

                      <label className={styles.field}>
                        <span>CHUNK CHAR LIMIT</span>
                        <input
                          type="number"
                          className="input"
                          min={1}
                          value={charLimit}
                          onChange={handleCharLimitChange}
                          disabled={pendingAction !== null}
                        />
                      </label>

                      <label className={styles.sessionToggleField}>
                        <span className={styles.sessionToggleCopy}>
                          <strong>Tiếp tục AI Studio conversation</strong>
                          <small>Dùng lại phiên đã lưu của Project</small>
                        </span>
                        <input
                          type="checkbox"
                          className={styles.sessionToggleInput}
                          checked={continueSession}
                          onChange={handleContinueSessionChange}
                          disabled={
                            !runnerSettings.historyUrl ||
                            pendingAction !== null
                          }
                        />
                      </label>
                    </div>

                    {!runnerSettings.historyUrl && (
                      <div className={styles.helperText} style={{ padding: '0 14px 10px' }}>
                        Project chưa có conversation URL. Lần chạy đầu sẽ dùng new chat và ScenarioStudioHost tự lưu URL phiên.
                      </div>
                    )}
                  </details>
                </>
              )}
            </div>
          </div>

          <div className={`surface-card ${styles.emptyPanel}`}>
            <div className={styles.emptyState}>
              <Workflow
                size={34}
                strokeWidth={1.5}
              />
              <strong>
                Chưa có active Process Instance
              </strong>
              <span className="text-sm">
                Kiểm tra thông số khởi chạy và bấm Start Workflow để bắt đầu.
              </span>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="surface-card flex-between">
            <div className="flex-col gap-1">
              <span className="text-muted text-xs">
                PROCESS STATUS
              </span>
              <span className="font-mono">
                {statusLabels[workflowState.status]}
              </span>
            </div>
            <div className="flex-col gap-1">
              <span className="text-muted text-xs">
                DEFINITION
              </span>
              <span className="font-mono text-sm">
                {workflowState.definitionId} v
                {workflowState.definitionVersion}
              </span>
            </div>
            <div className="flex-col gap-1">
              <span className="text-muted text-xs">
                INSTANCE
              </span>
              <span className="font-mono text-xs">
                {workflowState.instanceId}
              </span>
            </div>
            <span
              className={`badge ${
                workflowState.status === 'completed'
                  ? 'badge-success'
                  : workflowState.status === 'failed' ||
                      workflowState.status ===
                        'needs-reconciliation'
                    ? 'badge-danger'
                    : 'badge-accent'
              }`}
            >
              {workflowState.status === 'completed' ? (
                <CheckCircle2 size={12} />
              ) : workflowState.status === 'failed' ||
                workflowState.status ===
                  'needs-reconciliation' ? (
                <ShieldAlert size={12} />
              ) : (
                <RotateCcw size={12} />
              )}
              {statusLabels[workflowState.status]}
            </span>
          </div>

          {workflowState.error && (
            <div className="surface-card">
              <div className="flex-row gap-2">
                <ShieldAlert
                  size={17}
                  className="text-danger"
                />
                <div className="flex-col gap-1">
                  <strong>
                    {workflowState.error.code ||
                      'WORKFLOW_ERROR'}
                  </strong>
                  <span className="text-sm text-muted">
                    {workflowState.error.message}
                  </span>
                </div>
              </div>
            </div>
          )}

          {terminalStatuses.has(workflowState.status) && (
            <div
              className={`${styles.sessionNoticeBanner} ${
                workflowState.status === 'completed'
                  ? styles.sessionNoticeCompleted
                  : workflowState.status === 'failed'
                    ? styles.sessionNoticeFailed
                    : styles.sessionNoticeCancelled
              }`}
            >
              <div className={styles.sessionNoticeContent}>
                <strong>
                  {workflowState.status === 'completed'
                    ? 'Quy trình đã hoàn thành thành công.'
                    : workflowState.status === 'failed'
                      ? 'Quy trình đã kết thúc với lỗi.'
                      : 'Quy trình đã dừng hoặc bị hủy.'}
                </strong>
                <span className="text-muted text-xs font-mono">
                  Instance ID: {workflowState.instanceId} • Kết thúc lúc:{' '}
                  {formatDateTime(workflowState.endedAt)}
                </span>
              </div>
              <div className={styles.sessionNoticeActions}>
                <Button
                  variant="primary"
                  onClick={handleOpenNewStartForm}
                  icon={<Play size={13} strokeWidth={1.8} />}
                >
                  Cấu hình chạy mới
                </Button>
              </div>
            </div>
          )}

          {workflowDashboard && (
            <>
              <DynamicWorkflowDashboard
                dashboard={workflowDashboard}
                selectedActivityId={selectedActivityId}
                onSelectActivity={setSelectedActivityId}
              />

              {selectedActivityId && (
                <TaskExecutionDetailsPanel
                  activity={
                    workflowDashboard.activities.find(
                      (a) => a.activityId === selectedActivityId,
                    ) || null
                  }
                  workflowState={workflowState}
                  onClose={handleCloseSelectedActivity}
                  onReviewDecision={handleReviewDecision}
                  onRetryTask={handlePanelRetryTask}
                  onConfirmReconciliation={handlePanelConfirmReconciliation}
                  pendingAction={pendingAction}
                  manualTaskNotes={manualTaskNotes}
                  onManualTaskNoteChange={handleManualTaskNoteChange}
                  taskActionNotes={taskActionNotes}
                  onTaskActionNoteChange={handleTaskActionNoteChange}
                />
              )}

              {workflowDashboard.activities
                .filter((activity) =>
                  [
                    'failed',
                    'needs-reconciliation',
                  ].includes(
                    activity.status,
                  ),
                )
                .map((activity) => (
                  <div
                    key={`task-action:${activity.executionId}`}
                    className="surface-card"
                  >
                    <div className="card-header">
                      <div className="card-title flex-row gap-2">
                        <ShieldAlert
                          size={16}
                          strokeWidth={1.8}
                        />
                        <span>
                          {activity.status ===
                          'needs-reconciliation'
                            ? 'Reconciliation'
                            : 'Retry Failed Task'}
                          : {activity.name}
                        </span>
                      </div>
                      <span
                        className={
                          activity.status ===
                          'needs-reconciliation'
                            ? styles.dashboardStatusFailed
                            : styles.dashboardStatusFailed
                        }
                      >
                        {
                          dashboardStatusLabels[
                            activity.status
                          ]
                        }
                      </span>
                    </div>

                    <div className={styles.form}>
                      <div className="text-sm text-muted">
                        <div>
                          Activity:{' '}
                          <span className="font-mono">
                            {activity.activityId}
                          </span>
                        </div>
                        <div>
                          Execution:{' '}
                          <span className="font-mono">
                            {activity.executionId}
                          </span>
                        </div>
                        <div>
                          Attempt:{' '}
                          {String(
                            activity.metadata
                              .attempt || 1,
                          )}
                        </div>
                        <div>
                          Artifacts:{' '}
                          {
                            activity.artifacts
                              .length
                          }
                        </div>
                      </div>

                      {activity.error && (
                        <div
                          className={
                            styles.dashboardError
                          }
                        >
                          <strong>
                            {activity.error.code ||
                              'TASK_FAILED'}
                          </strong>
                          <span>
                            {activity.error.message}
                          </span>
                        </div>
                      )}

                      {activity.status ===
                        'needs-reconciliation' && (
                        <div className="surface-card">
                          <div className="flex-row gap-2">
                            <ShieldAlert
                              size={16}
                              className="text-warning"
                            />
                            <span className="text-sm text-muted">
                              {reconciliationReports[
                                activity.executionId || ''
                              ]?.reconciliationWarning ||
                                'Task đang ở trạng thái Cần đối soát. Bắt buộc kiểm tra artifact và đối soát side effect trước khi quyết định Xác nhận hoặc Retry.'}
                            </span>
                          </div>
                        </div>
                      )}

                      <label
                        className={
                          styles.variableField
                        }
                      >
                        <span
                          className={
                            styles.dynamicFieldLabel
                          }
                        >
                          {activity.status ===
                          'needs-reconciliation'
                            ? 'Ghi chú đối soát side effect (bắt buộc khi retry)'
                            : 'Lý do / ghi chú audit'}
                        </span>
                        <textarea
                          className="textarea"
                          rows={3}
                          data-execution-id={
                            activity.executionId ||
                            ''
                          }
                          value={
                            taskActionNotes[
                              activity.executionId ||
                                ''
                            ] || ''
                          }
                          onChange={
                            handleTaskActionNoteChange
                          }
                          disabled={
                            pendingAction !==
                            null
                          }
                        />
                      </label>

                      <div className="flex-row gap-2">
                        {activity.status ===
                          'needs-reconciliation' && (
                          <>
                            <Button
                              variant="secondary"
                              data-execution-id={
                                activity.executionId ||
                                ''
                              }
                              onClick={
                                handleInspectReconciliationClick
                              }
                              disabled={
                                pendingAction !==
                                null
                              }
                            >
                              Kiểm tra artifact
                            </Button>
                            <Button
                              data-execution-id={
                                activity.executionId ||
                                ''
                              }
                              onClick={
                                handleConfirmReconciliationClick
                              }
                              disabled={
                                pendingAction !==
                                null
                              }
                            >
                              Xác nhận output hợp lệ
                            </Button>
                          </>
                        )}
                        <Button
                          variant="secondary"
                          data-execution-id={
                            activity.executionId ||
                            ''
                          }
                          onClick={
                            handleTaskRetryClick
                          }
                          disabled={
                            pendingAction !==
                            null
                          }
                          icon={
                            <RotateCcw
                              size={14}
                              strokeWidth={1.8}
                            />
                          }
                        >
                          {activity.status ===
                          'needs-reconciliation'
                            ? 'Đối soát & Retry'
                            : 'Retry an toàn'}
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
            </>
          )}

          {runtimeInputForms.map((form) => {
            const formKey =
              getRuntimeInputFormKey(
                form.activityId,
                form.executionId,
              );
            const values =
              runtimeInputValues[formKey] ||
              {};

            return (
              <div
                key={formKey}
                className="surface-card"
              >
                <div className="card-header">
                  <div className="card-title flex-row gap-2">
                    <ShieldAlert
                      size={16}
                      strokeWidth={1.8}
                    />
                    <span>
                      Runtime Input:{' '}
                      {form.activityId}
                    </span>
                  </div>
                  <span className="badge badge-accent">
                    Waiting for Input
                  </span>
                </div>

                <p className="text-sm text-muted">
                  BPMN đang tạm dừng trước khi
                  dispatch executor. Nhập đủ dữ
                  liệu để tiếp tục đúng activity
                  hiện tại.
                </p>

                <div className={styles.form}>
                  {form.requiredFields.map(
                    (field) => {
                      const value =
                        values[field.name] ??
                        field.defaultValue ??
                        (field.type === 'list'
                          ? []
                          : '');
                      const commonProps = {
                        'data-form-key':
                          formKey,
                        'data-field-name':
                          field.name,
                        'data-field-type':
                          field.type,
                        disabled:
                          pendingAction !==
                          null,
                        onChange:
                          handleRuntimeInputChange,
                      };
                      const error =
                        runtimeInputErrors[
                          `${formKey}:${field.name}`
                        ];

                      return (
                        <label
                          key={field.name}
                          className={
                            styles.variableField
                          }
                        >
                          <span
                            className={
                              styles.dynamicFieldLabel
                            }
                          >
                            {field.label}
                            {field.required
                              ? ' *'
                              : ''}
                          </span>
                          {field.description && (
                            <small className="text-muted">
                              {
                                field.description
                              }
                            </small>
                          )}
                          {field.type ===
                          'select' ? (
                            <select
                              {...commonProps}
                              className="select"
                              value={String(
                                value,
                              )}
                            >
                              <option value="">
                                Chọn giá trị
                              </option>
                              {field.options.map(
                                (option) => {
                                  const optionValue =
                                    typeof option ===
                                      'object' &&
                                    option !==
                                      null
                                      ? String(
                                          (
                                            option as {
                                              value?: unknown;
                                            }
                                          )
                                            .value ??
                                            '',
                                        )
                                      : String(
                                          option,
                                        );
                                  const optionLabel =
                                    typeof option ===
                                      'object' &&
                                    option !==
                                      null
                                      ? String(
                                          (
                                            option as {
                                              label?: unknown;
                                            }
                                          )
                                            .label ??
                                            optionValue,
                                        )
                                      : optionValue;

                                  return (
                                    <option
                                      key={
                                        optionValue
                                      }
                                      value={
                                        optionValue
                                      }
                                    >
                                      {
                                        optionLabel
                                      }
                                    </option>
                                  );
                                },
                              )}
                            </select>
                          ) : field.type ===
                              'textarea' ||
                            field.type ===
                              'list' ? (
                            <textarea
                              {...commonProps}
                              className="textarea"
                              rows={4}
                              value={
                                Array.isArray(
                                  value,
                                )
                                  ? value.join(
                                      '\n',
                                    )
                                  : String(
                                      value,
                                    )
                              }
                              placeholder={
                                field.type ===
                                'list'
                                  ? 'Mỗi dòng là một giá trị'
                                  : undefined
                              }
                            />
                          ) : (
                            <input
                              {...commonProps}
                              className="input"
                              type={
                                field.type ===
                                'number'
                                  ? 'number'
                                  : 'text'
                              }
                              value={String(
                                value,
                              )}
                              placeholder={
                                field.type ===
                                'file-reference'
                                  ? 'Đường dẫn file trong Project'
                                  : undefined
                              }
                            />
                          )}
                          {error && (
                            <small
                              className={
                                styles.fieldError
                              }
                            >
                              {error}
                            </small>
                          )}
                        </label>
                      );
                    },
                  )}

                  <div className="flex-row gap-2">
                    <Button
                      onClick={
                        handleRuntimeInputSubmitClick
                      }
                      data-activity-id={
                        form.activityId
                      }
                      data-execution-id={
                        form.executionId
                      }
                      disabled={
                        pendingAction !== null
                      }
                      icon={
                        <Play
                          size={14}
                          strokeWidth={1.8}
                        />
                      }
                    >
                      Submit & Resume
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}

          {reviewTasks.map((activity) => (
            <div
              key={`${activity.activityId}:${activity.executionId || 'waiting'}`}
              className="surface-card"
            >
              <div className="card-header">
                <div className="card-title flex-row gap-2">
                  <ShieldAlert
                    size={16}
                    strokeWidth={1.8}
                  />
                  <span>
                    User Task: {activity.name}
                  </span>
                </div>
                <span className="badge badge-accent">
                  Waiting for Human
                </span>
              </div>
              <p className="text-sm text-muted">
                Đây là BPMN User Task đang chờ người dùng.
                Kết quả được gửi vào đúng activation hiện
                tại; BPMN Gateway, không phải Renderer, sẽ
                quyết định bước tiếp theo.
              </p>
              {scriptArtifact && (
                <div
                  className="flex-col gap-2"
                  style={{
                    marginBottom: 16,
                    padding: 14,
                    border:
                      '1px solid var(--border-subtle)',
                    borderRadius: 8,
                  }}
                >
                  <div className="flex-between">
                    <div className="flex-col gap-1">
                      <strong>
                        Script artifact
                      </strong>
                      <span className="text-muted text-xs font-mono">
                        {scriptArtifact.relativePath ||
                          scriptArtifact.filePath}
                      </span>
                    </div>
                    <Button
                      variant="secondary"
                      onClick={
                        handleOpenScriptArtifact
                      }
                    >
                      Mở script
                    </Button>
                  </div>

                  <pre
                    className="text-sm"
                    style={{
                      margin: 0,
                      maxHeight: 280,
                      overflow: 'auto',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {isReviewLoading
                      ? 'Đang tải script...'
                      : reviewContent ||
                        'Script đã được lưu dưới dạng artifact. Bấm “Mở script” để xem trong Project Files.'}
                  </pre>
                </div>
              )}
              <label
                className={
                  styles.variableField
                }
              >
                <span
                  className={
                    styles.dynamicFieldLabel
                  }
                >
                  Ghi chú / kết quả thủ công
                </span>
                <textarea
                  className="textarea"
                  rows={3}
                  data-action-key={`${activity.activityId}:${activity.executionId || activity.activityId}`}
                  value={
                    manualTaskNotes[
                      `${activity.activityId}:${activity.executionId || activity.activityId}`
                    ] || ''
                  }
                  onChange={
                    handleManualTaskNoteChange
                  }
                  disabled={
                    pendingAction !== null
                  }
                />
              </label>
              <div className="flex-row gap-2">
                <Button
                  onClick={handleReviewDecisionClick}
                  data-activity-id={activity.activityId}
                  data-execution-id={
                    activity.executionId || ''
                  }
                  data-decision="approve"
                  disabled={pendingAction !== null}
                  icon={
                    <CheckCircle2
                      size={14}
                      strokeWidth={1.8}
                    />
                  }
                >
                  Approve
                </Button>
                <Button
                  variant="secondary"
                  onClick={handleReviewDecisionClick}
                  data-activity-id={activity.activityId}
                  data-execution-id={
                    activity.executionId || ''
                  }
                  data-decision="reject"
                  disabled={pendingAction !== null}
                  icon={
                    <XCircle
                      size={14}
                      strokeWidth={1.8}
                    />
                  }
                >
                  Reject
                </Button>
                <Button
                  variant="secondary"
                  onClick={handleReviewDecisionClick}
                  data-activity-id={activity.activityId}
                  data-execution-id={
                    activity.executionId || ''
                  }
                  data-decision="return"
                  disabled={pendingAction !== null}
                  icon={
                    <RotateCcw
                      size={14}
                      strokeWidth={1.8}
                    />
                  }
                >
                  Return
                </Button>
              </div>
            </div>
          ))}

          <ActivityList
            title="Active Activities"
            activities={
              workflowState.activeActivities
            }
            emptyLabel="Không có activity đang hoạt động."
          />

          <ActivityList
            title="Waiting User Tasks"
            activities={reviewTasks}
            emptyLabel="Không có User Task đang chờ."
          />
        </>
      )}

      {showSelectModal && (
        <div className={styles.selectModalOverlay}>
          <div className={styles.selectModalContent}>
            <div style={{ marginBottom: '14px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 650 }}>
                Chọn Workflow cho dự án
              </h3>
              <p
                style={{
                  margin: '4px 0 0',
                  fontSize: '12px',
                  color: 'var(--text-muted, #94a3b8)',
                }}
              >
                Chỉ các phiên bản đã xuất bản (Published) mới có thể được gán cho dự án.
              </p>
            </div>

            <input
              type="text"
              className={styles.selectModalSearch}
              placeholder="Tìm kiếm theo tên hoặc ID workflow..."
              value={searchWorkflowTerm}
              onChange={handleSearchTermChange}
            />

            <div className={styles.selectWorkflowList}>
              {publishedWorkflows
                .filter((def) => {
                  if (def.metadata?.isArchived) return false;
                  const term = searchWorkflowTerm.toLowerCase().trim();
                  if (!term) return true;
                  const name = (
                    def.metadata?.name || def.definitionId
                  ).toLowerCase();
                  return (
                    name.includes(term) ||
                    def.definitionId.toLowerCase().includes(term)
                  );
                })
                .map((def) => {
                  const key = `${def.definitionId}:${def.version}`;
                  const isSelected = assignKey === key;
                  const isCurrentAssigned =
                    project.workflowDefinition?.definitionId ===
                      def.definitionId &&
                    project.workflowDefinition?.definitionVersion ===
                      def.version;

                  return (
                    <button
                      key={key}
                      type="button"
                      data-workflow-key={key}
                      className={`${styles.selectWorkflowItem} ${
                        isSelected ? styles.selectedItem : ''
                      }`}
                      onClick={handleModalItemClick}
                    >
                      <div>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: '13px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <span>{def.metadata?.name || def.definitionId}</span>
                          <span
                            style={{
                              fontSize: '11px',
                              color: 'var(--color-primary, #6f8cff)',
                              fontFamily: 'monospace',
                            }}
                          >
                            v{def.version}
                          </span>
                          {isCurrentAssigned && (
                            <span
                              style={{
                                marginLeft: '8px',
                                fontSize: '11px',
                                color: '#a5b4fc',
                              }}
                            >
                              ⭐ Đang gán
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: '11px',
                            color: 'var(--text-muted, #94a3b8)',
                            fontFamily: 'monospace',
                            marginTop: '2px',
                          }}
                        >
                          ID: {def.definitionId}
                        </div>
                      </div>
                      <div
                        style={{
                          fontSize: '12px',
                          color: 'var(--text-muted, #94a3b8)',
                        }}
                      >
                        {isSelected ? '✓ Đã chọn' : ''}
                      </div>
                    </button>
                  );
                })}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '10px',
              }}
            >
              <Button variant="secondary" onClick={handleCloseSelectModal}>
                Hủy
              </Button>
              <Button
                variant="primary"
                onClick={handleConfirmSelectModal}
                disabled={!assignKey || pendingAction !== null}
              >
                Gán cho dự án
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
