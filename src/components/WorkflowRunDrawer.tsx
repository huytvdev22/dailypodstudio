import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  History,
  ImagePlus,
  Loader2,
  MessageSquare,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Square,
  Star,
  User,
  UserCheck,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import type { Edge } from '@xyflow/react';
import type {
  ConversationDetail,
  ConversationMessage,
  GatewayReasoningLevel,
  ProjectConversation,
  WorkflowActivityState,
  WorkflowRuntimeState,
  WorkflowWaitingTask,
} from '../types';
import type { FlowBlockNodeType } from './flow/FlowBlockNode';
import { BlockTypeIcon } from './flow/BlockTypeIcon';
import { Button } from './Button';
import { CollapsibleMessageContent } from './CollapsibleMessageContent';
import { ConversationComposer } from './ConversationComposer';
import { getRuntimeStatusMeta, type RuntimeBadgeTone } from '../utils/flowTabHelpers';
import {
  buildActivitySummary,
  countWords,
  extractImageGenerateViewModel,
  extractTtsChunkViewModel,
  formatDurationMs,
  formatMessageTime,
  formatStepIoPreview,
  parseForEachItemIndex,
  resolveMessagesForActivity,
  resolveSourceBadgeLabel,
  sortActivitiesChronologically,
} from '../utils/workflowRunTimeline';
import {
  buildProjectMediaUrl,
  extractDisplayImageItems,
  formatImageMetaLine,
} from '../utils/imageAssets';
import styles from './WorkflowRunDrawer.module.css';

export interface GeneratedAudioChunkItem {
  executionId: string;
  name: string;
  relativePath: string;
  duration?: number | null;
}

export interface WorkflowRunDrawerProps {
  open: boolean;
  projectId: string;
  flowName: string;
  graphNodes: FlowBlockNodeType[];
  graphEdges?: Edge[];
  runtimeState: WorkflowRuntimeState | null;
  generatedAudioChunks: GeneratedAudioChunkItem[];
  waitingTask: WorkflowWaitingTask | null;
  draftText: string;
  initialDraftText: string;
  feedbackText: string;
  retryingKey: string | null;
  retryingNodeId: string | null;
  onDraftChange: (nextText: string) => void;
  onFeedbackChange: (nextFeedback: string) => void;
  onApprove: () => Promise<void> | void;
  onReject: () => Promise<void> | void;
  onStopFlow: () => Promise<void> | void;
  onRunFlow: () => Promise<void> | void;
  onRetryNode: (nodeId: string) => Promise<void> | void;
  onRetryIteration: (forEachNodeId: string, itemIndex: number) => void;
  onOpenConversationsTab?: () => void;
  onOpenProjectPath?: (relativePath: string) => void;
  onCollapse: () => void;
  onNotify?: (
    msg: string,
    opts?: { variant?: 'info' | 'success' | 'warning' | 'error' },
  ) => void;
}

const TONE_CLASS_MAP: Record<RuntimeBadgeTone, string> = {
  accent: styles.toneAccent,
  success: styles.toneSuccess,
  warning: styles.toneWarning,
  danger: styles.toneDanger,
  neutral: styles.toneNeutral,
};

function resolveActivityStatusMeta(
  status: string,
): { label: string; tone: RuntimeBadgeTone } {
  return getRuntimeStatusMeta(status);
}

export const WorkflowRunDrawer: React.FC<WorkflowRunDrawerProps> = ({
  open,
  projectId,
  flowName,
  graphNodes,
  graphEdges = [],
  runtimeState,
  generatedAudioChunks,
  waitingTask,
  draftText,
  initialDraftText,
  feedbackText,
  retryingKey,
  retryingNodeId,
  onDraftChange,
  onFeedbackChange,
  onApprove,
  onReject,
  onStopFlow,
  onRunFlow,
  onRetryNode,
  onRetryIteration,
  onOpenConversationsTab,
  onOpenProjectPath,
  onCollapse,
  onNotify,
}) => {
  const [instanceConversations, setInstanceConversations] = useState<
    ProjectConversation[]
  >([]);
  const [instanceMessages, setInstanceMessages] = useState<ConversationMessage[]>(
    [],
  );
  const [waitingConvDetail, setWaitingConvDetail] =
    useState<ConversationDetail | null>(null);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [isExpiredChat, setIsExpiredChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [isDraftPanelOpen, setIsDraftPanelOpen] = useState(false);
  const [appliedMessageId, setAppliedMessageId] = useState<string | null>(null);
  const [appliedMessageContent, setAppliedMessageContent] = useState<
    string | null
  >(null);
  const [undoDraftStack, setUndoDraftStack] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [rawViewIds, setRawViewIds] = useState<Record<string, boolean>>({});
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>(
    {},
  );
  const [submittingDecision, setSubmittingDecision] = useState<
    'approve' | 'reject' | null
  >(null);

  const [playingAudioPath, setPlayingAudioPath] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const instanceId = runtimeState?.instance?.instanceId || null;
  const instanceStatus = runtimeState?.instance?.status || null;
  const isRunning = instanceStatus === 'running';

  const waitingConvUid = waitingTask?.metadata?.conversationUid || null;
  const waitingGatewayKey = waitingTask?.metadata?.conversationKey || null;
  const waitingHasConversation = Boolean(
    waitingTask?.metadata?.hasConversation || waitingConvUid || waitingGatewayKey,
  );
  const allowEdit = waitingTask?.metadata?.allowEdit !== false;

  const nodeStatesSignature = useMemo(() => {
    const acts = runtimeState?.nodeStates || [];
    return acts
      .map(
        (a) =>
          `${a.executionId}:${a.status}:${a.progress?.completed ?? ''}:${String(
            a.metadata?.runId || '',
          )}`,
      )
      .join('|');
  }, [runtimeState?.nodeStates]);

  const collectedRunIds = useMemo(() => {
    const set = new Set<string>();
    for (const act of runtimeState?.nodeStates || []) {
      const rId = act.metadata?.runId;
      if (typeof rId === 'string' && rId.trim()) {
        set.add(rId.trim());
      }
    }
    return Array.from(set);
  }, [runtimeState?.nodeStates]);

  const fetchTimelineConversations = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (instanceId && api.listConversationMessagesByInstance) {
      try {
        const bundle = await api.listConversationMessagesByInstance({
          projectId,
          instanceId,
          runIds: collectedRunIds,
        });
        setInstanceConversations(
          Array.isArray(bundle?.conversations) ? bundle.conversations : [],
        );
        setInstanceMessages(Array.isArray(bundle?.messages) ? bundle.messages : []);
      } catch {
        setInstanceConversations([]);
        setInstanceMessages([]);
      }
    } else {
      setInstanceConversations([]);
      setInstanceMessages([]);
    }

    if (
      api.getConversation &&
      waitingTask &&
      (waitingConvUid || waitingGatewayKey)
    ) {
      try {
        const detail = await api.getConversation({
          projectId,
          conversationUid: waitingConvUid,
          gatewayConversationKey: waitingGatewayKey,
        });
        setWaitingConvDetail(detail);
        setIsExpiredChat(detail?.conversation?.status === 'expired');
        if (detail?.conversation?.isBusy) {
          setIsSendingChat(true);
        }
      } catch {
        setWaitingConvDetail(null);
      }
    } else {
      setWaitingConvDetail(null);
    }
  }, [
    collectedRunIds,
    instanceId,
    projectId,
    waitingConvUid,
    waitingGatewayKey,
    waitingTask,
  ]);

  useEffect(() => {
    if (!open) return;
    void fetchTimelineConversations();
  }, [fetchTimelineConversations, open, nodeStatesSignature]);

  useEffect(() => {
    if (!waitingTask) {
      setIsDraftPanelOpen(false);
      return;
    }
    setIsDraftPanelOpen(false);
    setChatError(null);
    setAppliedMessageId(null);
    setAppliedMessageContent(null);
    setUndoDraftStack(null);
  }, [waitingTask]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!open || !api?.onDomainEvent) return;

    const targetWaitingUid =
      waitingConvDetail?.conversation?.conversationUid || waitingConvUid;

    const unsubscribe = api.onDomainEvent((event) => {
      if (event.projectId && event.projectId !== projectId) return;
      if (event.type === 'conversation.updated') {
        void fetchTimelineConversations();
      } else if (
        event.type === 'conversation.turn.started' &&
        targetWaitingUid &&
        event.entityId === targetWaitingUid
      ) {
        setIsSendingChat(true);
      } else if (
        event.type === 'conversation.turn.finished' &&
        targetWaitingUid &&
        event.entityId === targetWaitingUid
      ) {
        setIsSendingChat(false);
        void fetchTimelineConversations();
      }
    });

    return () => unsubscribe();
  }, [
    fetchTimelineConversations,
    open,
    projectId,
    waitingConvDetail?.conversation?.conversationUid,
    waitingConvUid,
  ]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCollapse();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onCollapse, open]);

  useEffect(() => {
    if (!open && audioRef.current) {
      audioRef.current.pause();
      setPlayingAudioPath(null);
    }
  }, [open]);

  const graphNodesById = useMemo(
    () => new Map(graphNodes.map((n) => [n.id, n])),
    [graphNodes],
  );

  const orderedActivities = useMemo(
    () => sortActivitiesChronologically(runtimeState?.nodeStates || []),
    [runtimeState?.nodeStates],
  );

  const duplicateNodeExecutionSet = useMemo(() => {
    const counts = new Map<string, number>();
    for (const act of orderedActivities) {
      counts.set(act.activityId, (counts.get(act.activityId) || 0) + 1);
    }
    const dups = new Set<string>();
    for (const [id, count] of counts.entries()) {
      if (count > 1) dups.add(id);
    }
    return dups;
  }, [orderedActivities]);

  const activityMessagesMap = useMemo(() => {
    const map = new Map<string, ConversationMessage[]>();
    for (const act of orderedActivities) {
      if (
        act.type !== 'podcast.scenario' &&
        act.type !== 'flow.human-review'
      ) {
        continue;
      }
      const msgs = resolveMessagesForActivity(
        act,
        instanceMessages,
        duplicateNodeExecutionSet.has(act.activityId),
      );
      map.set(act.executionId, msgs);
    }
    return map;
  }, [duplicateNodeExecutionSet, instanceMessages, orderedActivities]);

  const latestAssistantMessageId = useMemo(() => {
    let latestId: string | null = null;
    for (const act of orderedActivities) {
      const msgs = activityMessagesMap.get(act.executionId) || [];
      for (const m of msgs) {
        if (m.role === 'assistant') {
          latestId = m.messageId;
        }
      }
    }
    return latestId;
  }, [activityMessagesMap, orderedActivities]);

  // Luôn cuộn nhẹ xuống bước Review / tin mới khi nhận phản hồi mới ở bước chờ duyệt
  useEffect(() => {
    if (!open || !viewportRef.current || !waitingTask) return;
    const el = viewportRef.current;
    el.scrollTop = el.scrollHeight;
  }, [
    open,
    waitingTask,
    instanceMessages.length,
    isSendingChat,
  ]);

  const conversationsByUid = useMemo(() => {
    const map = new Map<string, ProjectConversation>();
    for (const conv of instanceConversations) {
      map.set(conv.conversationUid, conv);
    }
    if (waitingConvDetail?.conversation) {
      map.set(
        waitingConvDetail.conversation.conversationUid,
        waitingConvDetail.conversation,
      );
    }
    return map;
  }, [instanceConversations, waitingConvDetail?.conversation]);

  const activeHeaderConversation = useMemo(() => {
    if (waitingConvDetail?.conversation) return waitingConvDetail.conversation;
    const primary = instanceConversations.find((c) => c.isPrimary);
    return primary || instanceConversations[0] || null;
  }, [instanceConversations, waitingConvDetail?.conversation]);

  const hasAnyTtsChunkActivity = useMemo(
    () => orderedActivities.some((act) => act.type === 'podcast.tts-chunk'),
    [orderedActivities],
  );

  const runningActivity = useMemo(
    () => orderedActivities.find((act) => act.status === 'running') || null,
    [orderedActivities],
  );

  const handleBackdropClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) {
        onCollapse();
      }
    },
    [onCollapse],
  );

  const handleStopPropagation = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
    },
    [],
  );

  const handleJumpToStepClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const targetId = event.currentTarget.dataset.stepDomId;
      if (!targetId || !viewportRef.current) return;
      const el = viewportRef.current.querySelector<HTMLElement>(
        `#${CSS.escape(targetId)}`,
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [],
  );

  const handleJumpToAudioClick = useCallback(() => {
    if (!viewportRef.current) return;
    const firstTtsStep = orderedActivities.find(
      (act) => act.type === 'podcast.tts-chunk',
    );
    const targetDomId = firstTtsStep
      ? `run-step-${firstTtsStep.executionId}`
      : 'run-drawer-audio-summary';
    const el = viewportRef.current.querySelector<HTMLElement>(
      `#${CSS.escape(targetDomId)}`,
    );
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [orderedActivities]);

  const handleToggleTechStep = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const execId = event.currentTarget.dataset.executionId;
      if (!execId) return;
      setExpandedStepIds((prev) => ({ ...prev, [execId]: !prev[execId] }));
    },
    [],
  );

  const handleToggleRawMessage = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const messageId = event.currentTarget.dataset.messageId;
      if (!messageId) return;
      setRawViewIds((prev) => ({ ...prev, [messageId]: !prev[messageId] }));
    },
    [],
  );

  const handleCopyMessage = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const messageId = event.currentTarget.dataset.messageId;
      if (!messageId) return;
      const found = instanceMessages.find((m) => m.messageId === messageId);
      if (!found) return;
      void navigator.clipboard.writeText(found.content);
      setCopiedId(messageId);
      onNotify?.('Đã sao chép nội dung tin nhắn.', { variant: 'info' });
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === messageId ? null : curr));
      }, 1500);
    },
    [instanceMessages, onNotify],
  );

  const handleCopyStepIo = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const text = event.currentTarget.dataset.copyText;
      const copyKey = event.currentTarget.dataset.copyKey || '';
      if (!text) return;
      void navigator.clipboard.writeText(text);
      setCopiedId(copyKey);
      onNotify?.('Đã sao chép dữ liệu bước.', { variant: 'info' });
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === copyKey ? null : curr));
      }, 1500);
    },
    [onNotify],
  );

  const handleApplyMessageClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const messageId = event.currentTarget.dataset.messageId;
      if (!messageId) return;
      const found = instanceMessages.find((m) => m.messageId === messageId);
      if (!found) return;
      setUndoDraftStack(draftText);
      onDraftChange(found.content);
      setAppliedMessageId(found.messageId);
      setAppliedMessageContent(found.content);
      onNotify?.('Đã dùng phản hồi AI này làm Bản chốt (Cổng approved).', {
        variant: 'success',
      });
    },
    [draftText, instanceMessages, onDraftChange, onNotify],
  );

  const handleRetryNodeClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const nodeId = event.currentTarget.dataset.nodeId;
      if (!nodeId) return;
      void onRetryNode(nodeId);
    },
    [onRetryNode],
  );

  const handleRetryIterationClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const forEachId = event.currentTarget.dataset.foreachId;
      const idx = Number(event.currentTarget.dataset.itemIndex);
      if (!forEachId || !Number.isFinite(idx)) return;
      onRetryIteration(forEachId, idx);
    },
    [onRetryIteration],
  );

  const handlePlayAudioClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const relPath = event.currentTarget.dataset.audioPath;
      const player = audioRef.current;
      if (!relPath || !player) return;

      if (playingAudioPath === relPath) {
        if (player.paused) {
          void player.play();
        } else {
          player.pause();
          setPlayingAudioPath(null);
        }
        return;
      }

      player.src = `podcast-project://media/${encodeURIComponent(relPath)}`;
      setPlayingAudioPath(relPath);
      void player.play().catch(() => {
        setPlayingAudioPath(null);
        onNotify?.('Không thể phát tệp audio này.', { variant: 'error' });
      });
    },
    [onNotify, playingAudioPath],
  );

  const handleAudioEnded = useCallback(() => {
    setPlayingAudioPath(null);
  }, []);

  const handleSendMessage = useCallback(
    async ({
      prompt,
      model,
      reasoning,
    }: {
      prompt: string;
      model?: string;
      reasoning?: GatewayReasoningLevel;
    }) => {
      const api = window.podcastStudioApi;
      if (!api?.sendConversationMessage) return;

      const targetUid =
        waitingConvDetail?.conversation?.conversationUid || waitingConvUid;
      if (!targetUid && !waitingGatewayKey) return;

      setIsSendingChat(true);
      setChatError(null);
      try {
        const res = await api.sendConversationMessage({
          projectId,
          conversationUid: targetUid,
          gatewayConversationKey: targetUid ? null : waitingGatewayKey,
          prompt,
          model,
          reasoning,
          sourceType: 'human-review-chat',
          instanceId,
          nodeId: waitingTask?.activityId || null,
        });
        setWaitingConvDetail(res);
        setIsExpiredChat(res.conversation.status === 'expired');
        await fetchTimelineConversations();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('CONVERSATION_EXPIRED') || msg.includes('hết hạn')) {
          setIsExpiredChat(true);
        } else if (!msg.includes('đã bị hủy') && !msg.includes('GATEWAY_ABORTED')) {
          setChatError(msg);
          onNotify?.(msg, { variant: 'error' });
        }
        throw err;
      } finally {
        setIsSendingChat(false);
      }
    },
    [
      fetchTimelineConversations,
      instanceId,
      onNotify,
      projectId,
      waitingConvDetail?.conversation?.conversationUid,
      waitingConvUid,
      waitingGatewayKey,
      waitingTask?.activityId,
    ],
  );

  const handleCancelSend = useCallback(async () => {
    const api = window.podcastStudioApi;
    const targetUid =
      waitingConvDetail?.conversation?.conversationUid || waitingConvUid;
    if (!api?.cancelConversationMessage || !targetUid) return;
    await api.cancelConversationMessage({
      projectId,
      conversationUid: targetUid,
    });
    setIsSendingChat(false);
  }, [
    projectId,
    waitingConvDetail?.conversation?.conversationUid,
    waitingConvUid,
  ]);

  const handleRecoverContext = useCallback(
    async (followUpPrompt?: string) => {
      const api = window.podcastStudioApi;
      const targetUid =
        waitingConvDetail?.conversation?.conversationUid || waitingConvUid;
      if (!api?.recoverConversationContext || !targetUid) return;

      setIsSendingChat(true);
      setChatError(null);
      try {
        const res = await api.recoverConversationContext({
          projectId,
          conversationUid: targetUid,
          contextText: draftText,
          followUpPrompt,
          sourceType: 'human-review-chat',
          instanceId,
          nodeId: waitingTask?.activityId || null,
        });
        setWaitingConvDetail(res);
        setIsExpiredChat(false);
        await fetchTimelineConversations();
        onNotify?.('Đã mở phiên mới kèm ngữ cảnh kịch bản hiện tại.', {
          variant: 'success',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setChatError(msg);
        onNotify?.(msg, { variant: 'error' });
      } finally {
        setIsSendingChat(false);
      }
    },
    [
      draftText,
      fetchTimelineConversations,
      instanceId,
      onNotify,
      projectId,
      waitingConvDetail?.conversation?.conversationUid,
      waitingConvUid,
      waitingTask?.activityId,
    ],
  );

  const handleToggleDraftPanel = useCallback(() => {
    setIsDraftPanelOpen((prev) => !prev);
  }, []);

  const handleCloseDraftPanel = useCallback(() => {
    setIsDraftPanelOpen(false);
  }, []);

  const handleDraftTextareaChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      onDraftChange(event.target.value);
    },
    [onDraftChange],
  );

  const handleFeedbackInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      onFeedbackChange(event.target.value);
    },
    [onFeedbackChange],
  );

  const handleUndoDraft = useCallback(() => {
    if (undoDraftStack === null) return;
    const prev = undoDraftStack;
    setUndoDraftStack(null);
    onDraftChange(prev);
  }, [onDraftChange, undoDraftStack]);

  const handleResetOriginal = useCallback(() => {
    if (draftText === initialDraftText) return;
    setUndoDraftStack(draftText);
    onDraftChange(initialDraftText);
    setAppliedMessageId(null);
    setAppliedMessageContent(null);
  }, [draftText, initialDraftText, onDraftChange]);

  const handleCopyDraft = useCallback(() => {
    void navigator.clipboard.writeText(draftText);
    setCopiedDraft(true);
    onNotify?.('Đã sao chép Bản chốt.', { variant: 'info' });
    window.setTimeout(() => setCopiedDraft(false), 1500);
  }, [draftText, onNotify]);

  const waitingImageItems = useMemo(
    () => extractDisplayImageItems(waitingTask?.metadata?.data),
    [waitingTask?.metadata?.data],
  );

  const handleOpenImageClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.stopPropagation();
      const relPath = event.currentTarget.dataset.path;
      if (!relPath) return;
      onOpenProjectPath?.(relPath);
    },
    [onOpenProjectPath],
  );

  const handleApproveClick = useCallback(async () => {
    setSubmittingDecision('approve');
    try {
      await onApprove();
    } finally {
      setSubmittingDecision(null);
    }
  }, [onApprove]);

  const handleRejectClick = useCallback(async () => {
    setSubmittingDecision('reject');
    try {
      await onReject();
    } finally {
      setSubmittingDecision(null);
    }
  }, [onReject]);

  const handleStopClick = useCallback(() => {
    void onStopFlow();
  }, [onStopFlow]);

  const handleRunClick = useCallback(() => {
    void onRunFlow();
  }, [onRunFlow]);

  const wordCount = useMemo(() => countWords(draftText), [draftText]);
  const charCount = draftText.length;

  const isManuallyEdited = useMemo(() => {
    if (appliedMessageContent !== null) {
      return draftText !== appliedMessageContent;
    }
    return draftText !== initialDraftText;
  }, [appliedMessageContent, draftText, initialDraftText]);

  const completedStepsCount = useMemo(
    () => orderedActivities.filter((a) => a.status === 'completed').length,
    [orderedActivities],
  );

  const totalRunDuration = useMemo(
    () =>
      formatDurationMs(
        runtimeState?.instance?.startedAt,
        runtimeState?.instance?.endedAt,
      ),
    [runtimeState?.instance?.endedAt, runtimeState?.instance?.startedAt],
  );

  const draftSourceSummary = useMemo(() => {
    if (isManuallyEdited) return 'Đã chỉnh tay';
    if (appliedMessageId) return 'Đã chọn từ phản hồi AI';
    return 'Bản gốc từ bước trước';
  }, [appliedMessageId, isManuallyEdited]);

  const renderMessageBubble = (msg: ConversationMessage) => {
    if (msg.role === 'system') {
      return (
        <div key={msg.messageId} className={styles.systemNotice}>
          <RefreshCw size={11} />
          <span>{msg.content}</span>
        </div>
      );
    }

    const isUser = msg.role === 'user';
    const isRaw = Boolean(rawViewIds[msg.messageId]);
    const isLatestAi = msg.messageId === latestAssistantMessageId;
    const normalizedDraft = draftText.trim();
    const isApplied =
      !isUser &&
      Boolean(waitingTask) &&
      Boolean(
        (appliedMessageId && appliedMessageId === msg.messageId) ||
          (!appliedMessageId && normalizedDraft && msg.content.trim() === normalizedDraft),
      );

    return (
      <div
        key={msg.messageId}
        className={`${styles.messageCard} ${
          isUser ? styles.messageUser : styles.messageAssistant
        } ${isApplied ? styles.messageAssistantApplied : ''}`}
      >
        <div className={styles.messageHeader}>
          <div className={styles.messageIdentity}>
            <span className={styles.roleBadge}>
              {isUser ? <User size={12} /> : <Bot size={12} />}
              <span>{isUser ? 'Prompt gửi đi' : 'AI trả về'}</span>
            </span>
            <span className={styles.sourcePill}>{resolveSourceBadgeLabel(msg)}</span>
            {isLatestAi && (
              <span className={styles.latestAiPill}>Mới nhất</span>
            )}
            {!isUser && msg.model && (
              <span className={styles.metaText}>{msg.model}</span>
            )}
            <span className={styles.metaText}>{formatMessageTime(msg.createdAt)}</span>
          </div>

          <div className={styles.messageHeaderActions}>
            {!isUser && (
              <button
                type="button"
                className={styles.miniBtn}
                data-message-id={msg.messageId}
                onClick={handleToggleRawMessage}
                title={isRaw ? 'Xem định dạng Markdown' : 'Xem mã thô'}
              >
                <Code2 size={11} />
                <span>{isRaw ? 'Preview' : 'Raw'}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.miniBtn}
              data-message-id={msg.messageId}
              onClick={handleCopyMessage}
              title="Sao chép nội dung"
            >
              {copiedId === msg.messageId ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedId === msg.messageId ? 'Đã copy' : 'Copy'}</span>
            </button>
            {!isUser && Boolean(waitingTask) && (
              isApplied ? (
                <span className={styles.appliedPill}>
                  <Check size={11} />
                  <span>Đang làm bản chốt</span>
                </span>
              ) : (
                <button
                  type="button"
                  className={styles.applyBtn}
                  data-message-id={msg.messageId}
                  onClick={handleApplyMessageClick}
                >
                  <ArrowRight size={11} />
                  <span>Dùng làm bản chốt</span>
                </button>
              )
            )}
          </div>
        </div>

        <CollapsibleMessageContent
          messageId={msg.messageId}
          role={msg.role}
          content={msg.content}
          isRaw={isRaw}
          isLatestAssistant={false}
        />
      </div>
    );
  };

  const renderTechStepAccordion = (act: WorkflowActivityState) => {
    const nodeInfo = graphNodesById.get(act.activityId);
    const displayOut =
      act.type === 'flow.display'
        ? runtimeState?.displayOutputs?.[act.activityId]
        : undefined;
    const summary = buildActivitySummary(act, nodeInfo?.data, displayOut);
    const duration = formatDurationMs(act.startedAt, act.endedAt);
    const statusMeta = resolveActivityStatusMeta(act.status);
    const isExpanded = Boolean(expandedStepIds[act.executionId]);
    const inputText = formatStepIoPreview(act.metadata?.inputPreview);
    const outputText = formatStepIoPreview(
      displayOut?.data !== undefined ? displayOut.data : act.output,
    );
    const isRetryingThis = retryingNodeId === act.activityId;

    return (
      <div
        key={act.executionId}
        id={`run-step-${act.executionId}`}
        className={styles.techStepCard}
      >
        <button
          type="button"
          className={styles.techStepTrigger}
          data-execution-id={act.executionId}
          aria-expanded={isExpanded}
          onClick={handleToggleTechStep}
        >
          <div className={styles.techStepLeft}>
            <span className={styles.stepIconBadge}>
              <BlockTypeIcon type={act.type || 'flow.variable'} size={12} />
            </span>
            <span className={styles.stepName}>{act.name}</span>
            <span className={styles.stepSummaryText}>· {summary}</span>
          </div>

          <div className={styles.techStepRight}>
            <span className={`${styles.statusPill} ${TONE_CLASS_MAP[statusMeta.tone]}`}>
              {statusMeta.label}
              {duration ? ` · ${duration}` : ''}
            </span>
            {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </div>
        </button>

        {isExpanded && (
          <div className={styles.techStepBody}>
            {act.error?.message && (
              <div className={styles.errorBox}>
                <span>{act.error.message}</span>
                {act.status === 'failed' && !isRunning && (
                  <Button
                    type="button"
                    variant="secondary"
                    data-node-id={act.activityId}
                    disabled={isRetryingThis}
                    onClick={handleRetryNodeClick}
                  >
                    <RotateCw size={11} />
                    <span>{isRetryingThis ? 'Đang chạy lại...' : 'Thử lại'}</span>
                  </Button>
                )}
              </div>
            )}

            {Boolean(inputText) && (
              <div className={styles.ioSection}>
                <div className={styles.ioHeader}>
                  <span className={styles.ioLabel}>Input</span>
                  <button
                    type="button"
                    className={styles.miniBtn}
                    data-copy-text={inputText}
                    data-copy-key={`in-${act.executionId}`}
                    onClick={handleCopyStepIo}
                  >
                    {copiedId === `in-${act.executionId}` ? (
                      <Check size={11} />
                    ) : (
                      <Copy size={11} />
                    )}
                    <span>Copy</span>
                  </button>
                </div>
                <pre className={styles.ioPre}>{inputText}</pre>
              </div>
            )}

            {Boolean(outputText) && (
              <div className={styles.ioSection}>
                <div className={styles.ioHeader}>
                  <span className={styles.ioLabel}>Output</span>
                  <button
                    type="button"
                    className={styles.miniBtn}
                    data-copy-text={outputText}
                    data-copy-key={`out-${act.executionId}`}
                    onClick={handleCopyStepIo}
                  >
                    {copiedId === `out-${act.executionId}` ? (
                      <Check size={11} />
                    ) : (
                      <Copy size={11} />
                    )}
                    <span>Copy</span>
                  </button>
                </div>
                <pre className={styles.ioPre}>{outputText}</pre>
              </div>
            )}

            {!inputText && !outputText && !act.error?.message && (
              <span className={styles.metaText}>
                Bước này không có payload Input/Output bổ sung.
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderScenarioActivity = (act: WorkflowActivityState) => {
    const nodeInfo = graphNodesById.get(act.activityId);
    const msgs = activityMessagesMap.get(act.executionId) || [];
    const statusMeta = resolveActivityStatusMeta(act.status);
    const duration = formatDurationMs(act.startedAt, act.endedAt);
    const convUid =
      (typeof act.metadata?.conversationUid === 'string' &&
        act.metadata.conversationUid) ||
      msgs[0]?.conversationUid ||
      null;
    const convInfo = convUid ? conversationsByUid.get(convUid) || null : null;
    const scenarioLabel = nodeInfo?.data?.scenarioTitle || '';
    const isRetryingThis = retryingNodeId === act.activityId;
    const isExpandedIo = Boolean(expandedStepIds[`io-${act.executionId}`]);
    const outputScript =
      typeof act.output?.script === 'string' ? act.output.script : '';

    return (
      <div
        key={act.executionId}
        id={`run-step-${act.executionId}`}
        className={styles.sectionBlock}
      >
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <span className={`${styles.stepIconBadge} ${styles.scenarioIconBadge}`}>
              <BlockTypeIcon type="podcast.scenario" size={12} />
            </span>
            <span className={styles.stepName}>{act.name}</span>
            {scenarioLabel && (
              <span className={styles.sectionSubMeta}>· {scenarioLabel}</span>
            )}
            {convInfo && (
              <span
                className={`${styles.convChip} ${
                  convInfo.isPrimary ? styles.convChipPrimary : ''
                }`}
              >
                {convInfo.isPrimary && <Star size={10} fill="currentColor" />}
                <span>{convInfo.title}</span>
              </span>
            )}
          </div>

          <div className={styles.sectionRight}>
            <button
              type="button"
              className={styles.miniBtn}
              data-execution-id={`io-${act.executionId}`}
              onClick={handleToggleTechStep}
            >
              <span>{isExpandedIo ? 'Ẩn I/O' : 'I/O'}</span>
            </button>
            <span className={`${styles.statusPill} ${TONE_CLASS_MAP[statusMeta.tone]}`}>
              {statusMeta.label}
              {duration ? ` · ${duration}` : ''}
            </span>
          </div>
        </div>

        {msgs.length > 0 ? (
          msgs.map((msg) => renderMessageBubble(msg))
        ) : (
          <>
            {act.status === 'completed' && outputScript && (
              <div className={`${styles.messageCard} ${styles.messageAssistant}`}>
                <div className={styles.messageHeader}>
                  <span className={styles.roleBadge}>
                    <Bot size={12} />
                    <span>Kết quả Scenario</span>
                  </span>
                </div>
                <CollapsibleMessageContent
                  messageId={`fallback-${act.executionId}`}
                  role="assistant"
                  content={outputScript}
                  isLatestAssistant={false}
                />
              </div>
            )}
          </>
        )}

        {act.status === 'running' && (
          <div className={styles.pendingCard}>
            <div className={styles.pendingLeft}>
              <Loader2 size={14} className={styles.spinner} />
              <span>
                {act.progress?.message || 'Đang thực thi kịch bản qua Web Gateway...'}
              </span>
            </div>
          </div>
        )}

        {act.status === 'failed' && act.error?.message && (
          <div className={styles.errorBox}>
            <span>{act.error.message}</span>
            {!isRunning && (
              <Button
                type="button"
                variant="secondary"
                data-node-id={act.activityId}
                disabled={isRetryingThis}
                onClick={handleRetryNodeClick}
              >
                <RotateCw size={11} />
                <span>{isRetryingThis ? 'Đang chạy lại...' : 'Thử lại bước này'}</span>
              </Button>
            )}
          </div>
        )}

        {isExpandedIo && (
          <div className={styles.techStepCard}>
            <div className={styles.techStepBody}>
              <pre className={styles.ioPre}>
                {formatStepIoPreview({
                  input: act.metadata?.inputPreview,
                  output: act.output,
                })}
              </pre>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderHumanReviewActivity = (act: WorkflowActivityState) => {
    const msgs = activityMessagesMap.get(act.executionId) || [];
    const isActiveWaiting =
      act.status === 'waiting' && waitingTask?.executionId === act.executionId;

    if (!isActiveWaiting && msgs.length === 0) {
      return renderTechStepAccordion(act);
    }

    const statusMeta = resolveActivityStatusMeta(act.status);
    const duration = formatDurationMs(act.startedAt, act.endedAt);
    const instructions = String(waitingTask?.metadata?.instructions || '').trim();

    return (
      <div
        key={act.executionId}
        id={`run-step-${act.executionId}`}
        className={`${styles.sectionBlock} ${
          isActiveWaiting ? styles.reviewSectionActive : ''
        }`}
      >
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <span className={`${styles.stepIconBadge} ${styles.reviewIconBadge}`}>
              <UserCheck size={12} />
            </span>
            <span className={styles.stepName}>
              {isActiveWaiting
                ? waitingTask?.metadata?.title || act.name
                : act.name}
            </span>
            {isActiveWaiting && !waitingHasConversation && (
              <span className={styles.sectionSubMeta}>
                (Chế độ duyệt tay — chưa nối cổng conversationKey)
              </span>
            )}
          </div>

          <span className={`${styles.statusPill} ${TONE_CLASS_MAP[statusMeta.tone]}`}>
            {statusMeta.label}
            {duration ? ` · ${duration}` : ''}
          </span>
        </div>

        {isActiveWaiting && instructions && (
          <div className={styles.instructionsInline}>
            <strong>Hướng dẫn duyệt:</strong> {instructions}
          </div>
        )}

        {msgs.map((msg) => renderMessageBubble(msg))}

        {isSendingChat && isActiveWaiting && (
          <div className={styles.pendingCard}>
            <div className={styles.pendingLeft}>
              <Loader2 size={14} className={styles.spinner} />
              <span>AI đang tinh chỉnh kịch bản qua Web Gateway...</span>
            </div>
            <Button type="button" variant="secondary" onClick={handleCancelSend}>
              <Square size={11} fill="currentColor" />
              <span>Hủy lượt gửi</span>
            </Button>
          </div>
        )}

        {isActiveWaiting && chatError && !isExpiredChat && (
          <div className={styles.errorBox}>
            <span>{chatError}</span>
          </div>
        )}

        {isActiveWaiting && !waitingHasConversation && waitingImageItems.length > 0 && (
          <div className={`${styles.messageCard} ${styles.messageAssistant}`}>
            <div className={styles.messageHeader}>
              <span className={styles.roleBadge}>
                <ImagePlus size={12} />
                <span>Ảnh chờ duyệt ({waitingImageItems.length})</span>
              </span>
            </div>
            <div className={styles.reviewImageGrid}>
              {waitingImageItems.map((img, idx) => (
                <div
                  key={`${img.relativePath}-${idx}`}
                  className={styles.reviewImageCard}
                >
                  <button
                    type="button"
                    className={styles.reviewImageThumbBtn}
                    data-path={img.relativePath}
                    onClick={handleOpenImageClick}
                    title={`Nhấn để mở ${img.relativePath}`}
                  >
                    <img
                      className={styles.reviewImageThumb}
                      src={buildProjectMediaUrl(
                        img.relativePath,
                        `${img.version ?? ''}-${img.sizeBytes ?? ''}`,
                      )}
                      alt={img.fileName}
                    />
                  </button>
                  <div className={styles.reviewImageMetaRow}>
                    <div className={styles.reviewImageText}>
                      <strong>{img.fileName}</strong>
                      {formatImageMetaLine(img) && (
                        <span> · {formatImageMetaLine(img)}</span>
                      )}
                      {img.revisedPrompt && (
                        <div className={styles.reviewImagePrompt}>
                          {img.revisedPrompt}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={styles.miniBtn}
                      data-path={img.relativePath}
                      onClick={handleOpenImageClick}
                    >
                      <ExternalLink size={11} />
                      <span>Mở ảnh</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {isActiveWaiting &&
          !waitingHasConversation &&
          waitingImageItems.length === 0 &&
          Boolean(draftText.trim()) && (
          <div className={`${styles.messageCard} ${styles.messageAssistant}`}>
            <div className={styles.messageHeader}>
              <span className={styles.roleBadge}>
                <FileText size={12} />
                <span>Nội dung chờ duyệt</span>
              </span>
            </div>
            <CollapsibleMessageContent
              messageId={`review-data-${act.executionId}`}
              role="assistant"
              content={draftText}
              isLatestAssistant
            />
          </div>
        )}
      </div>
    );
  };

  const renderImageGenerateActivity = (act: WorkflowActivityState) => {
    const vm = extractImageGenerateViewModel(act, orderedActivities, graphEdges);
    const statusMeta = resolveActivityStatusMeta(act.status);
    const duration = formatDurationMs(act.startedAt, act.endedAt);
    const isExpanded = Boolean(expandedStepIds[act.executionId]);
    const isFailed = act.status === 'failed';
    const isItemRunning = act.status === 'running';

    const canRetryIteration = Boolean(
      instanceId && vm.forEachNodeId && vm.itemIndex !== null,
    );
    const canRetryStandalone = Boolean(
      instanceId && !canRetryIteration && isFailed,
    );
    const isRetrying = canRetryIteration
      ? retryingKey === `${vm.forEachNodeId}:${vm.itemIndex}`
      : retryingNodeId === act.activityId;
    const showBody = isExpanded || Boolean(act.error?.message);

    return (
      <div
        key={act.executionId}
        id={`run-step-${act.executionId}`}
        className={`${styles.ttsChunkCard} ${
          isFailed ? styles.ttsChunkCardFailed : ''
        }`}
      >
        <div className={styles.ttsChunkHeader}>
          {vm.relativePath ? (
            <button
              type="button"
              className={styles.runImageThumbBtn}
              data-path={vm.relativePath}
              onClick={handleOpenImageClick}
              title={`Mở ${vm.relativePath}`}
            >
              <img
                className={styles.runImageMiniThumb}
                src={buildProjectMediaUrl(
                  vm.relativePath,
                  `${vm.version ?? ''}-${vm.sizeBytes ?? ''}`,
                )}
                alt={vm.fileName || act.name}
              />
            </button>
          ) : (
            <span className={`${styles.stepIconBadge} ${styles.imageIconBadge}`}>
              {isItemRunning ? (
                <Loader2 size={12} className={styles.spinner} />
              ) : (
                <ImagePlus size={12} />
              )}
            </span>
          )}

          <button
            type="button"
            className={styles.ttsChunkToggleBtn}
            data-execution-id={act.executionId}
            aria-expanded={isExpanded}
            onClick={handleToggleTechStep}
            title={isExpanded ? 'Thu gọn prompt ảnh' : 'Nhấn để xem prompt & chi tiết'}
          >
            <div className={styles.ttsChunkTitleWrap}>
              {vm.sequence !== null && (
                <span className={styles.imageSeqBadge}>#{vm.sequence}</span>
              )}
              <span className={styles.stepName}>{vm.fileName || act.name}</span>
              {vm.width && vm.height && (
                <span className={styles.ttsAudioDuration}>
                  {vm.width}×{vm.height}
                </span>
              )}
              {vm.mode && (
                <span className={styles.ttsSpeakerBadge}>
                  {vm.mode === 'edit' ? 'Edit' : 'Generate'}
                </span>
              )}
            </div>

            <div className={styles.ttsChunkToggleRight}>
              <span
                className={`${styles.statusPill} ${TONE_CLASS_MAP[statusMeta.tone]}`}
              >
                {statusMeta.label}
                {duration ? ` · ${duration}` : ''}
              </span>
              {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </div>
          </button>

          <div className={styles.chunkActions}>
            {vm.relativePath && (
              <button
                type="button"
                className={styles.miniBtn}
                data-path={vm.relativePath}
                onClick={handleOpenImageClick}
                title="Mở ảnh bằng app hệ thống"
              >
                <ExternalLink size={11} />
                <span>Mở</span>
              </button>
            )}
            {canRetryIteration && (
              <button
                type="button"
                className={styles.miniBtn}
                data-foreach-id={vm.forEachNodeId || undefined}
                data-item-index={vm.itemIndex ?? undefined}
                disabled={isRunning || isRetrying}
                onClick={handleRetryIterationClick}
                title="Chạy lại tạo ảnh cho mục này"
              >
                <RotateCw size={11} />
                <span>{isRetrying ? 'Đang chạy...' : 'Retry'}</span>
              </button>
            )}
            {canRetryStandalone && (
              <button
                type="button"
                className={styles.miniBtn}
                data-node-id={act.activityId}
                disabled={isRunning || isRetrying}
                onClick={handleRetryNodeClick}
                title="Chạy lại bước tạo ảnh này"
              >
                <RotateCw size={11} />
                <span>{isRetrying ? 'Đang chạy...' : 'Retry'}</span>
              </button>
            )}
          </div>
        </div>

        {showBody && (
          <div className={styles.ttsChunkBody}>
            {isExpanded && vm.relativePath && (
              <div className={styles.runImageExpandedBox}>
                <img
                  className={styles.runImageExpandedPreview}
                  src={buildProjectMediaUrl(
                    vm.relativePath,
                    `${vm.version ?? ''}-${vm.sizeBytes ?? ''}`,
                  )}
                  alt={vm.fileName || act.name}
                />
              </div>
            )}
            {isExpanded &&
              (vm.promptText ? (
                <div className={styles.ttsChunkScriptText}>{vm.promptText}</div>
              ) : (
                <div className={styles.ttsEmptyScript}>
                  {isItemRunning
                    ? 'Đang tạo ảnh qua Gemini Web API...'
                    : 'Không có mô tả prompt đầu vào.'}
                </div>
              ))}
            {act.error?.message && (
              <div className={styles.errorBox}>
                <span>{act.error.message}</span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderTtsChunkActivity = (act: WorkflowActivityState) => {
    const vm = extractTtsChunkViewModel(act, orderedActivities, graphEdges);
    const statusMeta = resolveActivityStatusMeta(act.status);
    const duration = formatDurationMs(act.startedAt, act.endedAt);
    const isExpanded = Boolean(expandedStepIds[act.executionId]);
    const isPlaying = Boolean(
      vm.audioRelativePath && playingAudioPath === vm.audioRelativePath,
    );
    const isFailed = act.status === 'failed';
    const isItemRunning = act.status === 'running';

    const canRetryIteration = Boolean(
      instanceId && vm.forEachNodeId && vm.itemIndex !== null,
    );
    const canRetryStandalone = Boolean(
      instanceId && !canRetryIteration && isFailed,
    );
    const isRetrying = canRetryIteration
      ? retryingKey === `${vm.forEachNodeId}:${vm.itemIndex}`
      : retryingNodeId === act.activityId;

    const showBody = isExpanded || Boolean(act.error?.message);

    return (
      <div
        key={act.executionId}
        id={`run-step-${act.executionId}`}
        className={`${styles.ttsChunkCard} ${
          isFailed ? styles.ttsChunkCardFailed : ''
        } ${isPlaying ? styles.ttsChunkCardPlaying : ''}`}
      >
        <div className={styles.ttsChunkHeader}>
          {vm.audioRelativePath ? (
            <button
              type="button"
              className={`${styles.playCircleBtn} ${
                isPlaying ? styles.playCircleBtnActive : ''
              }`}
              data-audio-path={vm.audioRelativePath}
              onClick={handlePlayAudioClick}
              title={isPlaying ? 'Tạm dừng' : 'Nghe thử chunk audio'}
            >
              {isPlaying ? (
                <Pause size={12} fill="currentColor" />
              ) : (
                <Play size={12} fill="currentColor" />
              )}
            </button>
          ) : (
            <span className={`${styles.stepIconBadge} ${styles.ttsIconBadge}`}>
              {isItemRunning ? (
                <Loader2 size={12} className={styles.spinner} />
              ) : (
                <Volume2 size={12} />
              )}
            </span>
          )}

          <button
            type="button"
            className={styles.ttsChunkToggleBtn}
            data-execution-id={act.executionId}
            aria-expanded={isExpanded}
            onClick={handleToggleTechStep}
            title={
              isExpanded
                ? 'Thu gọn nội dung kịch bản'
                : 'Nhấn để xem nội dung kịch bản'
            }
          >
            <div className={styles.ttsChunkTitleWrap}>
              {vm.sequence !== null && (
                <span className={styles.ttsSeqBadge}>#{vm.sequence}</span>
              )}
              <span className={styles.stepName}>
                {vm.audioFileName || act.name}
              </span>
              {vm.audioFileName && (
                <span className={styles.stepSummaryText}>· {act.name}</span>
              )}
              {vm.audioDuration !== null && (
                <span className={styles.ttsAudioDuration}>
                  {vm.audioDuration}s
                </span>
              )}
              {vm.speaker && (
                <span className={styles.ttsSpeakerBadge}>{vm.speaker}</span>
              )}
              {isPlaying && (
                <span className={styles.latestAiPill}>Đang phát...</span>
              )}
            </div>

            <div className={styles.ttsChunkToggleRight}>
              <span
                className={`${styles.statusPill} ${TONE_CLASS_MAP[statusMeta.tone]}`}
              >
                {statusMeta.label}
                {duration ? ` · ${duration}` : ''}
              </span>
              {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </div>
          </button>

          {(canRetryIteration || canRetryStandalone) && (
            <div className={styles.chunkActions}>
              {canRetryIteration && (
                <button
                  type="button"
                  className={styles.miniBtn}
                  data-foreach-id={vm.forEachNodeId || undefined}
                  data-item-index={vm.itemIndex ?? undefined}
                  disabled={isRunning || isRetrying}
                  onClick={handleRetryIterationClick}
                  title="Chạy lại tạo voice cho đoạn này"
                >
                  <RotateCw size={11} />
                  <span>{isRetrying ? 'Đang chạy...' : 'Retry'}</span>
                </button>
              )}
              {canRetryStandalone && (
                <button
                  type="button"
                  className={styles.miniBtn}
                  data-node-id={act.activityId}
                  disabled={isRunning || isRetrying}
                  onClick={handleRetryNodeClick}
                  title="Chạy lại bước tạo voice này"
                >
                  <RotateCw size={11} />
                  <span>{isRetrying ? 'Đang chạy...' : 'Retry'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {showBody && (
          <div className={styles.ttsChunkBody}>
            {isExpanded &&
              (vm.scriptText ? (
                <div className={styles.ttsChunkScriptText}>{vm.scriptText}</div>
              ) : (
                <div className={styles.ttsEmptyScript}>
                  {isItemRunning
                    ? 'Đang gửi đoạn kịch bản sang Gateway TTS...'
                    : 'Không có nội dung kịch bản đầu vào.'}
                </div>
              ))}

            {act.error?.message && (
              <div className={styles.errorBox}>
                <span>{act.error.message}</span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  if (!open) return null;

  const overallStatusMeta = resolveActivityStatusMeta(
    waitingTask ? 'waiting' : instanceStatus || 'idle',
  );
  const showDraftRightPanel = Boolean(waitingTask && isDraftPanelOpen);

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={`Run Timeline: ${flowName}`}
      onClick={handleBackdropClick}
    >
      <div
        className={`${styles.drawerPanel} ${
          showDraftRightPanel ? styles.drawerWithDraft : styles.drawerTimelineOnly
        }`}
        onClick={handleStopPropagation}
      >
        <audio
          ref={audioRef}
          className={styles.hiddenAudio}
          onEnded={handleAudioEnded}
        />

        {/* 1. HEADER */}
        <div className={styles.header}>
          <div className={styles.headerIdentity}>
            <span className={styles.headerBadgeIcon}>
              {waitingTask ? (
                <UserCheck size={15} strokeWidth={2} />
              ) : (
                <MessageSquare size={15} strokeWidth={2} />
              )}
            </span>
            <div className={styles.headerText}>
              <div className={styles.headerTitleRow}>
                <span className={styles.headerTitle}>
                  {flowName} — Run Timeline
                </span>
                <span
                  className={`${styles.statusPill} ${
                    TONE_CLASS_MAP[overallStatusMeta.tone]
                  }`}
                >
                  {overallStatusMeta.label}
                  {orderedActivities.length > 0
                    ? ` · ${completedStepsCount}/${orderedActivities.length} bước`
                    : ''}
                </span>
              </div>
              <div className={styles.headerSub}>
                {activeHeaderConversation ? (
                  <>
                    <span
                      className={`${styles.convChip} ${
                        activeHeaderConversation.isPrimary
                          ? styles.convChipPrimary
                          : ''
                      }`}
                    >
                      {activeHeaderConversation.isPrimary && (
                        <Star size={10} fill="currentColor" />
                      )}
                      <span>{activeHeaderConversation.title}</span>
                    </span>
                    {activeHeaderConversation.model && (
                      <span>{activeHeaderConversation.model}</span>
                    )}
                  </>
                ) : (
                  <span>
                    {instanceId
                      ? `Lượt chạy ${instanceId.slice(0, 12)}…`
                      : 'Chưa có lượt chạy nào trong tab Flow này'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className={styles.headerActions}>
            {(isRunning || Boolean(waitingTask)) && (
              <Button type="button" variant="secondary" onClick={handleStopClick}>
                <Square size={11} fill="currentColor" />
                <span>Dừng Flow</span>
              </Button>
            )}
            {!isRunning && !waitingTask && (
              <Button type="button" variant="secondary" onClick={handleRunClick}>
                <Play size={12} fill="currentColor" />
                <span>{instanceId ? 'Chạy lại' : 'Chạy Flow'}</span>
              </Button>
            )}
            <Button type="button" variant="secondary" onClick={onCollapse}>
              <Minimize2 size={13} />
              <span>Thu gọn về Canvas</span>
            </Button>
          </div>
        </div>

        {/* 2. STEPPER NHẢY NHANH */}
        {orderedActivities.length > 0 && (
          <div className={styles.stepperBar}>
            <div className={styles.stepperList}>
              {orderedActivities.map((act, idx) => {
                const chipClass =
                  act.status === 'waiting'
                    ? styles.stepChipWaiting
                    : act.status === 'running'
                      ? styles.stepChipRunning
                      : act.status === 'failed'
                        ? styles.stepChipFailed
                        : '';
                const iterIdx =
                  act.type === 'podcast.tts-chunk'
                    ? parseForEachItemIndex(act.executionId)
                    : null;
                const chipLabel =
                  iterIdx !== null ? `${act.name} · #${iterIdx + 1}` : act.name;
                return (
                  <React.Fragment key={act.executionId}>
                    {idx > 0 && <span className={styles.stepSeparator}>›</span>}
                    <button
                      type="button"
                      className={`${styles.stepChip} ${chipClass}`}
                      data-step-dom-id={`run-step-${act.executionId}`}
                      onClick={handleJumpToStepClick}
                    >
                      <span>{idx + 1}.</span>
                      <span>{chipLabel}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            {generatedAudioChunks.length > 0 && (
              <button
                type="button"
                className={styles.audioJumpChip}
                onClick={handleJumpToAudioClick}
                title="Nhảy nhanh tới danh sách file Audio TTS"
              >
                <Volume2 size={12} />
                <span>Audio ({generatedAudioChunks.length})</span>
              </button>
            )}
          </div>
        )}

        {/* 3. BODY: 1 CỘT TIMELINE (MẶC ĐỊNH) + CỘT BẢN CHỐT TRƯỢT RA KHI CẦN */}
        <div
          className={`${styles.bodyGrid} ${
            showDraftRightPanel ? styles.bodyTwoCol : styles.bodyOneCol
          }`}
        >
          <div
            className={`${styles.timelineColumn} ${
              showDraftRightPanel ? styles.timelineColumnWithBorder : ''
            }`}
          >
            <div ref={viewportRef} className={styles.timelineViewport}>
              {orderedActivities.length === 0 ? (
                <div className={styles.emptyTimeline}>
                  <MessageSquare size={22} strokeWidth={1.6} />
                  <div className={styles.emptyTitle}>
                    Chưa có tiến trình chạy nào
                  </div>
                  <div className={styles.emptyDesc}>
                    Bấm <strong>Chạy Flow</strong> ở góc trên hoặc nút <strong>Run</strong> trên Canvas để theo dõi từng bước, đọc kịch bản AI và nghe thử audio ngay tại đây.
                  </div>
                </div>
              ) : (
                <>
                  {orderedActivities.map((act) => {
                    if (act.type === 'podcast.scenario') {
                      return renderScenarioActivity(act);
                    }
                    if (act.type === 'flow.human-review') {
                      return renderHumanReviewActivity(act);
                    }
                    if (act.type === 'podcast.tts-chunk') {
                      return renderTtsChunkActivity(act);
                    }
                    if (act.type === 'podcast.image-generate') {
                      return renderImageGenerateActivity(act);
                    }
                    return renderTechStepAccordion(act);
                  })}

                  {/* Nếu có audio chunk nhưng không có node podcast.tts-chunk trong timeline (legacy/fallback), hiện danh sách audio tổng hợp */}
                  {generatedAudioChunks.length > 0 && !hasAnyTtsChunkActivity && (
                    <div
                      id="run-drawer-audio-summary"
                      className={styles.audioSummarySection}
                    >
                      <div className={styles.sectionHeader}>
                        <div className={styles.sectionTitleGroup}>
                          <span
                            className={`${styles.stepIconBadge} ${styles.ttsIconBadge}`}
                          >
                            <Volume2 size={12} />
                          </span>
                          <span className={styles.stepName}>
                            Audio Chunks ({generatedAudioChunks.length})
                          </span>
                        </div>
                      </div>
                      {generatedAudioChunks.map((chunk, idx) => {
                        const isPlaying =
                          playingAudioPath === chunk.relativePath;
                        return (
                          <div key={chunk.executionId} className={styles.chunkRow}>
                            <div className={styles.chunkLeft}>
                              <button
                                type="button"
                                className={`${styles.playCircleBtn} ${
                                  isPlaying ? styles.playCircleBtnActive : ''
                                }`}
                                data-audio-path={chunk.relativePath}
                                onClick={handlePlayAudioClick}
                              >
                                {isPlaying ? (
                                  <Pause size={12} fill="currentColor" />
                                ) : (
                                  <Play size={12} fill="currentColor" />
                                )}
                              </button>
                              <div className={styles.chunkMeta}>
                                <div className={styles.chunkTitleRow}>
                                  <strong>
                                    #{idx + 1}{' '}
                                    {chunk.relativePath.split('/').pop()}
                                  </strong>
                                  {chunk.duration && (
                                    <span className={styles.metaText}>
                                      {chunk.duration}s
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* 4. DYNAMIC FOOTER */}
            <div className={styles.drawerFooter}>
              {waitingTask ? (
                <>
                  {waitingHasConversation && (
                    <ConversationComposer
                      conversation={waitingConvDetail?.conversation || null}
                      mode="review"
                      compact
                      isSending={isSendingChat}
                      isExpired={isExpiredChat}
                      onSend={handleSendMessage}
                      onCancel={handleCancelSend}
                      onRecoverContext={handleRecoverContext}
                    />
                  )}

                  <div className={styles.reviewActionBar}>
                    <div className={styles.reviewBarSummary}>
                      <UserCheck size={14} />
                      <span>
                        {waitingImageItems.length > 0 ? (
                          <>
                            Đang duyệt{' '}
                            <strong>{waitingImageItems.length} ảnh</strong> ·{' '}
                            {waitingImageItems[0].fileName}
                          </>
                        ) : (
                          <>
                            Bản chốt hiện tại:{' '}
                            <strong>
                              {wordCount.toLocaleString('vi-VN')} từ
                            </strong>{' '}
                            · {draftSourceSummary}
                          </>
                        )}
                      </span>
                    </div>

                    <div className={styles.reviewBarActions}>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleToggleDraftPanel}
                      >
                        <FileText size={13} />
                        <span>
                          {isDraftPanelOpen
                            ? 'Ẩn Bản chốt'
                            : 'Mở Bản chốt & Đánh giá'}
                        </span>
                      </Button>

                      <Button
                        type="button"
                        variant="primary"
                        className={styles.approveBtn}
                        disabled={isSendingChat || submittingDecision !== null}
                        onClick={handleApproveClick}
                      >
                        <Check size={13} />
                        <span>
                          {submittingDecision === 'approve'
                            ? 'Đang duyệt...'
                            : 'Duyệt nhanh (Approve)'}
                        </span>
                      </Button>
                    </div>
                  </div>
                </>
              ) : isRunning ? (
                <div className={styles.footerStatusRow}>
                  <div className={styles.footerStatusInfo}>
                    <Loader2 size={14} className={styles.spinner} />
                    <span>
                      Đang chạy:{' '}
                      <strong>{runningActivity?.name || 'Workflow'}</strong>
                      {runningActivity?.progress?.message
                        ? ` — ${runningActivity.progress.message}`
                        : '...'}
                    </span>
                  </div>
                  <div className={styles.footerStatusActions}>
                    <Button type="button" variant="secondary" onClick={handleStopClick}>
                      <Square size={11} fill="currentColor" />
                      <span>Dừng chạy</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className={styles.footerStatusRow}>
                  <div className={styles.footerStatusInfo}>
                    {instanceStatus === 'failed' ? (
                      <AlertTriangle size={15} />
                    ) : (
                      <Check size={15} />
                    )}
                    <span>
                      <strong>{overallStatusMeta.label}</strong>
                      {orderedActivities.length > 0 &&
                        ` · ${completedStepsCount}/${orderedActivities.length} bước`}
                      {generatedAudioChunks.length > 0 &&
                        ` · ${generatedAudioChunks.length} file audio WAV`}
                      {totalRunDuration && ` · ${totalRunDuration}`}
                    </span>
                  </div>
                  <div className={styles.footerStatusActions}>
                    {onOpenConversationsTab && instanceConversations.length > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={onOpenConversationsTab}
                      >
                        <MessageSquare size={12} />
                        <span>Mở tab Hội thoại</span>
                      </Button>
                    )}
                    <Button type="button" variant="primary" onClick={handleRunClick}>
                      <Play size={12} fill="currentColor" />
                      <span>{instanceId ? 'Chạy lại Flow' : 'Chạy Flow'}</span>
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* CỘT BẢN CHỐT TRƯỢT RA KHI USER BẤM "MỞ BẢN CHỐT & ĐÁNH GIÁ" */}
          {showDraftRightPanel && (
            <div className={styles.draftColumn}>
              <div className={styles.draftToolbar}>
                <div className={styles.draftToolbarLeft}>
                  <span className={styles.columnTitle}>
                    <FileText size={12} />
                    <span>Bản chốt (Cổng approved)</span>
                  </span>
                  <span className={styles.columnMeta}>
                    {wordCount.toLocaleString('vi-VN')} từ ·{' '}
                    {charCount.toLocaleString('vi-VN')} ký tự
                  </span>
                  {isManuallyEdited && (
                    <span className={styles.editedBadge}>Đã chỉnh tay</span>
                  )}
                </div>

                <div className={styles.draftToolbarActions}>
                  <button
                    type="button"
                    className={styles.toolBtn}
                    onClick={handleUndoDraft}
                    disabled={undoDraftStack === null}
                    title="Hoàn tác lần thay thế bản chốt gần nhất"
                  >
                    <History size={11} />
                    <span>Hoàn tác</span>
                  </button>
                  <button
                    type="button"
                    className={styles.toolBtn}
                    onClick={handleResetOriginal}
                    disabled={draftText === initialDraftText}
                    title="Khôi phục đúng nội dung ban đầu đưa vào Human Review"
                  >
                    <RotateCcw size={11} />
                    <span>Về bản gốc</span>
                  </button>
                  <button
                    type="button"
                    className={styles.toolBtn}
                    onClick={handleCopyDraft}
                  >
                    {copiedDraft ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedDraft ? 'Đã copy' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.toolBtn}
                    onClick={handleCloseDraftPanel}
                    title="Thu gọn cột Bản chốt về chế độ 1 cột Chat"
                  >
                    <X size={11} />
                    <span>Thu gọn</span>
                  </button>
                </div>
              </div>

              <div className={styles.draftEditorWrap}>
                <textarea
                  className={styles.draftTextarea}
                  value={draftText}
                  onChange={handleDraftTextareaChange}
                  readOnly={!allowEdit}
                  placeholder="Nội dung sẽ đi ra cổng approved khi bạn bấm Approve..."
                />
              </div>

              <div className={styles.decisionFooter}>
                <input
                  type="text"
                  className={styles.feedbackInput}
                  value={feedbackText}
                  onChange={handleFeedbackInputChange}
                  placeholder="Ghi chú lý do / feedback nếu chọn Reject (đi ra cổng rejected)..."
                />

                <div className={styles.decisionActions}>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isSendingChat || submittingDecision !== null}
                    onClick={handleRejectClick}
                  >
                    <XCircle size={13} />
                    <span>
                      {submittingDecision === 'reject'
                        ? 'Đang gửi...'
                        : 'Từ chối (Reject)'}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    className={styles.approveBtn}
                    disabled={isSendingChat || submittingDecision !== null}
                    onClick={handleApproveClick}
                  >
                    <Check size={13} />
                    <span>
                      {submittingDecision === 'approve'
                        ? 'Đang duyệt...'
                        : 'Phê duyệt (Approve)'}
                    </span>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
