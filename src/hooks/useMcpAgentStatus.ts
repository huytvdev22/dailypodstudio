import { useCallback, useEffect, useRef, useState } from 'react';
import { McpAgentStatusState } from '../components/McpAgentStatusPill';
import { DomainEventEnvelope } from '../types';

const IDLE_STATUS: McpAgentStatusState = {
  phase: 'idle',
  label: '',
};

const UPDATED_DISPLAY_MS = 12_000;
const ERROR_DISPLAY_MS = 8_000;

function formatTimeLabel(isoOrNow?: string): string {
  const date = isoOrNow ? new Date(isoOrNow) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function describeMcpMutationEvent(event: DomainEventEnvelope): string | null {
  const payload = event.payload || {};
  switch (event.type) {
    case 'project.list.changed': {
      const name = typeof payload.projectName === 'string' ? payload.projectName : '';
      return name ? `Thêm dự án ${name}` : 'Danh sách dự án';
    }
    case 'project.activated':
      return 'Mở dự án trên giao diện';
    case 'project.closed':
      return 'Đóng dự án hiện tại';
    case 'project.files.changed': {
      const rel = typeof payload.relativePath === 'string' ? payload.relativePath : '';
      return rel ? `Ghi tệp ${rel}` : 'Cập nhật tệp dự án';
    }
    case 'gateway.settings.changed':
      return 'Cập nhật cấu hình Gateway';
    case 'workflow.project-flow.updated':
      return 'Cập nhật Flow dự án';
    case 'workflow.library.changed':
      return 'Cập nhật Flow Library';
    case 'scenario.created':
    case 'scenario.updated':
    case 'scenario.archived':
      return 'Cập nhật Scenario Library';
    case 'speech-profile.saved':
    case 'speech-profile.deleted':
    case 'speech-profile.active-changed':
    case 'speech-profile.updated':
      return 'Cập nhật Speech Profiles';
    default:
      return null;
  }
}

/**
 * Theo dõi hoạt động AI Agent (MCP) và các sự kiện cập nhật dữ liệu từ DomainEventBus
 * để hiển thị trạng thái trực quan trên toàn bộ ứng dụng.
 */
export function useMcpAgentStatus(
  onMutationNotice?: (message: string) => void,
) {
  const [status, setStatus] = useState<McpAgentStatusState>(IDLE_STATUS);
  const activeCallsRef = useRef<Map<string, string>>(new Map());
  const activeMcpRunsRef = useRef<Set<string>>(new Set());
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeCallbackRef = useRef(onMutationNotice);
  noticeCallbackRef.current = onMutationNotice;

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleResetToIdle = useCallback(
    (delayMs: number) => {
      clearHideTimer();
      hideTimerRef.current = setTimeout(() => {
        if (
          activeCallsRef.current.size === 0 &&
          activeMcpRunsRef.current.size === 0
        ) {
          setStatus(IDLE_STATUS);
        }
      }, delayMs);
    },
    [clearHideTimer],
  );

  const dismiss = useCallback(() => {
    clearHideTimer();
    setStatus(IDLE_STATUS);
  }, [clearHideTimer]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.onDomainEvent) return undefined;

    const unsubscribe = api.onDomainEvent((event) => {
      const payload = event.payload || {};

      if (event.type === 'mcp.agent.started') {
        const callId = String(payload.callId || event.entityId || event.eventId);
        const label = String(payload.label || payload.method || 'Đang xử lý');
        activeCallsRef.current.set(callId, label);
        clearHideTimer();
        setStatus({ phase: 'active', label });
        return;
      }

      if (event.type === 'mcp.agent.finished') {
        const callId = String(payload.callId || event.entityId || '');
        if (callId) activeCallsRef.current.delete(callId);

        if (activeCallsRef.current.size > 0) {
          const latest = Array.from(activeCallsRef.current.values()).pop() || 'Đang xử lý';
          setStatus({ phase: 'active', label: latest });
          return;
        }

        if (activeMcpRunsRef.current.size > 0) {
          setStatus({ phase: 'active', label: 'Đang chạy Workflow podcast' });
          return;
        }

        const label = String(payload.label || payload.method || 'Hoàn tất');
        if (payload.status === 'failed') {
          setStatus({
            phase: 'error',
            label: `${label}${payload.errorMessage ? ` (${String(payload.errorMessage)})` : ''}`,
            updatedAt: formatTimeLabel(event.occurredAt),
          });
          scheduleResetToIdle(ERROR_DISPLAY_MS);
          return;
        }

        if (payload.mutatesData) {
          setStatus({
            phase: 'updated',
            label,
            updatedAt: formatTimeLabel(event.occurredAt),
          });
          scheduleResetToIdle(UPDATED_DISPLAY_MS);
        } else {
          setStatus((current) =>
            current.phase === 'active' ? IDLE_STATUS : current,
          );
        }
        return;
      }

      if (
        event.type === 'workflow.instance.created' &&
        event.origin === 'mcp' &&
        event.entityId
      ) {
        activeMcpRunsRef.current.add(event.entityId);
        clearHideTimer();
        setStatus({
          phase: 'active',
          label: 'Đang chạy Workflow podcast',
        });
        return;
      }

      if (
        (event.type === 'execution.completed' ||
          event.type === 'execution.failed' ||
          event.type === 'workflow.cancelled') &&
        event.entityId &&
        activeMcpRunsRef.current.has(event.entityId)
      ) {
        activeMcpRunsRef.current.delete(event.entityId);
        if (activeCallsRef.current.size === 0 && activeMcpRunsRef.current.size === 0) {
          if (event.type === 'execution.completed') {
            setStatus({
              phase: 'updated',
              label: 'Workflow đã hoàn thành',
              updatedAt: formatTimeLabel(event.occurredAt),
            });
            scheduleResetToIdle(UPDATED_DISPLAY_MS);
          } else if (event.type === 'execution.failed') {
            setStatus({
              phase: 'error',
              label: 'Workflow chạy thất bại',
              updatedAt: formatTimeLabel(event.occurredAt),
            });
            scheduleResetToIdle(ERROR_DISPLAY_MS);
          } else {
            setStatus(IDLE_STATUS);
          }
        }
        return;
      }

      if (event.origin === 'mcp') {
        const message = describeMcpMutationEvent(event);
        if (message) {
          clearHideTimer();
          setStatus({
            phase: 'updated',
            label: message,
            updatedAt: formatTimeLabel(event.occurredAt),
          });
          scheduleResetToIdle(UPDATED_DISPLAY_MS);
          noticeCallbackRef.current?.(`AI vừa cập nhật: ${message}`);
        }
      }
    });

    return () => {
      clearHideTimer();
      unsubscribe();
    };
  }, [clearHideTimer, scheduleResetToIdle]);

  return {
    status,
    dismiss,
  };
}
