import React from 'react';
import { Bot, CheckCircle2, AlertCircle, X } from 'lucide-react';
import styles from './McpAgentStatusPill.module.css';

export type McpAgentPhase = 'idle' | 'active' | 'updated' | 'error';

export interface McpAgentStatusState {
  phase: McpAgentPhase;
  label: string;
  updatedAt?: string;
}

export interface McpAgentStatusPillProps {
  status: McpAgentStatusState;
  onDismiss: () => void;
}

export const McpAgentStatusPill: React.FC<McpAgentStatusPillProps> = ({
  status,
  onDismiss,
}) => {
  if (status.phase === 'idle') {
    return null;
  }

  const phaseClass =
    status.phase === 'active'
      ? styles.pillActive
      : status.phase === 'updated'
        ? styles.pillUpdated
        : styles.pillError;

  const dotClass =
    status.phase === 'active'
      ? styles.dotActive
      : status.phase === 'updated'
        ? styles.dotUpdated
        : styles.dotError;

  const prefix =
    status.phase === 'active'
      ? 'AI đang điều khiển'
      : status.phase === 'updated'
        ? 'AI vừa cập nhật'
        : 'AI thao tác lỗi';

  const fullTitle = `${prefix}: ${status.label}${
    status.updatedAt ? ` (${status.updatedAt})` : ''
  }`;

  return (
    <div
      className={`${styles.pill} ${phaseClass} dps-no-drag`}
      role="status"
      aria-live="polite"
      title={fullTitle}
      data-testid="mcp-agent-status-pill"
      data-phase={status.phase}
    >
      <span className={`${styles.dot} ${dotClass}`} />
      {status.phase === 'active' && (
        <Bot size={13} strokeWidth={2} className={styles.icon} />
      )}
      {status.phase === 'updated' && (
        <CheckCircle2 size={13} strokeWidth={2} className={styles.icon} />
      )}
      {status.phase === 'error' && (
        <AlertCircle size={13} strokeWidth={2} className={styles.icon} />
      )}
      <span className={styles.text}>
        {prefix} · {status.label}
      </span>
      {status.phase !== 'active' && (
        <button
          type="button"
          className={styles.dismissButton}
          onClick={onDismiss}
          aria-label="Ẩn thông báo AI Agent"
        >
          <X size={11} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
};
