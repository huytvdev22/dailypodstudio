import { useCallback, useEffect, useRef, useState } from 'react';
import { McpAgentStatusState } from '../components/McpAgentStatusPill';
import { SurfaceId } from '../components/Sidebar';
import { DomainEventEnvelope } from '../types';

const IDLE_STATUS: McpAgentStatusState = {
  phase: 'idle',
  label: '',
  targetProjectId: null,
  targetSurface: null,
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

function resolveTargetSurfaceFromEvent(event: DomainEventEnvelope): SurfaceId | null {
  const rawSurface = event.payload?.targetSurface;
  if (
    rawSurface === 'workflow' ||
    rawSurface === 'flows' ||
    rawSurface === 'scenarios' ||
    rawSurface === 'speech-profiles' ||
    rawSurface === 'project-files' ||
    rawSurface === 'settings'
  ) {
    return rawSurface;
  }
  if (event.type.startsWith('workflow.library')) return 'flows';
  if (event.type.startsWith('workflow.') || event.type.startsWith('execution.')) {
    return 'workflow';
  }
  if (event.type === 'project.files.changed') return 'project-files';
  if (event.type === 'gateway.settings.changed') return 'settings';
  if (event.type.startsWith('scenario.')) return 'scenarios';
  if (event.type.startsWith('speech-profile.')) return 'speech-profiles';
  return null;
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
  const activeCallsRef = useRef<
    Map<string, { label: string; projectId: string | null; surface: SurfaceId | null }>
  >(new Map());
  const activeMcpRunsRef = useRef<Map<string, string | null>>(new Map());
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

    void api.getAutomationState?.().then((autoState) => {
      if (autoState?.isRunning && autoState.owner?.projectId) {
        const ownerKind = String(autoState.owner.kind || '');
        const instanceId = ownerKind.startsWith('workflow-graph:')
          ? ownerKind.slice('workflow-graph:'.length)
          : ownerKind || autoState.owner.projectId;
        activeMcpRunsRef.current.set(instanceId, autoState.owner.projectId);
        setStatus({
          phase: 'active',
          label: 'Đang chạy Workflow podcast',
          targetProjectId: autoState.owner.projectId,
          targetSurface: 'workflow',
        });
      }
    });

    const unsubscribe = api.onDomainEvent((event) => {
      const payload = event.payload || {};
      const eventSurface = resolveTargetSurfaceFromEvent(event);

      if (event.type === 'mcp.agent.started') {
        const callId = String(payload.callId || event.entityId || event.eventId);
        const label = String(payload.label || payload.method || 'Đang xử lý');
        const projectId = event.projectId || null;
        activeCallsRef.current.set(callId, {
          label,
          projectId,
          surface: eventSurface,
        });
        clearHideTimer();
        setStatus((prev) => ({
          phase: 'active',
          label,
          targetProjectId: projectId ?? prev.targetProjectId ?? null,
          targetSurface: eventSurface ?? prev.targetSurface ?? null,
        }));
        return;
      }

      if (event.type === 'mcp.agent.finished') {
        const callId = String(payload.callId || event.entityId || '');
        const prevEntry = callId ? activeCallsRef.current.get(callId) : undefined;
        if (callId) activeCallsRef.current.delete(callId);

        const resolvedProjectId =
          event.projectId ?? prevEntry?.projectId ?? null;
        const resolvedSurface = eventSurface ?? prevEntry?.surface ?? null;

        if (payload.instanceRunning === true && typeof payload.instanceId === 'string') {
          activeMcpRunsRef.current.set(payload.instanceId, resolvedProjectId);
        }

        if (activeCallsRef.current.size > 0) {
          const latest = Array.from(activeCallsRef.current.values()).pop();
          setStatus({
            phase: 'active',
            label: latest?.label || 'Đang xử lý',
            targetProjectId: latest?.projectId ?? resolvedProjectId,
            targetSurface: latest?.surface ?? resolvedSurface,
          });
          return;
        }

        if (activeMcpRunsRef.current.size > 0) {
          const latestRunProjectId =
            Array.from(activeMcpRunsRef.current.values()).pop() ?? resolvedProjectId;
          setStatus({
            phase: 'active',
            label: 'Đang chạy Workflow podcast',
            targetProjectId: latestRunProjectId,
            targetSurface: 'workflow',
          });
          return;
        }

        const label = String(payload.label || payload.method || 'Hoàn tất');
        if (payload.status === 'failed') {
          setStatus({
            phase: 'error',
            label: `${label}${payload.errorMessage ? ` (${String(payload.errorMessage)})` : ''}`,
            updatedAt: formatTimeLabel(event.occurredAt),
            targetProjectId: resolvedProjectId,
            targetSurface: resolvedSurface,
          });
          scheduleResetToIdle(ERROR_DISPLAY_MS);
          return;
        }

        if (payload.mutatesData) {
          setStatus({
            phase: 'updated',
            label,
            updatedAt: formatTimeLabel(event.occurredAt),
            targetProjectId: resolvedProjectId,
            targetSurface: resolvedSurface,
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
        (event.type === 'workflow.instance.created' ||
          event.type === 'workflow.node.retried') &&
        event.entityId &&
        (event.origin === 'mcp' || event.actorId === 'mcp-agent')
      ) {
        activeMcpRunsRef.current.set(event.entityId, event.projectId || null);
        clearHideTimer();
        setStatus({
          phase: 'active',
          label: 'Đang chạy Workflow podcast',
          targetProjectId: event.projectId || null,
          targetSurface: 'workflow',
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
        const runProjectId =
          activeMcpRunsRef.current.get(event.entityId) || event.projectId || null;
        activeMcpRunsRef.current.delete(event.entityId);
        if (activeCallsRef.current.size === 0 && activeMcpRunsRef.current.size === 0) {
          if (event.type === 'execution.completed') {
            setStatus({
              phase: 'updated',
              label: 'Workflow đã hoàn thành',
              updatedAt: formatTimeLabel(event.occurredAt),
              targetProjectId: runProjectId,
              targetSurface: 'workflow',
            });
            scheduleResetToIdle(UPDATED_DISPLAY_MS);
          } else if (event.type === 'execution.failed') {
            setStatus({
              phase: 'error',
              label: 'Workflow chạy thất bại',
              updatedAt: formatTimeLabel(event.occurredAt),
              targetProjectId: runProjectId,
              targetSurface: 'workflow',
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
          setStatus((prev) => ({
            phase: 'updated',
            label: message,
            updatedAt: formatTimeLabel(event.occurredAt),
            targetProjectId: event.projectId ?? prev.targetProjectId ?? null,
            targetSurface: eventSurface ?? prev.targetSurface ?? null,
          }));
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
