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
  Headphones,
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
  Send,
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
  WebGatewayModel,
  WorkflowActivityState,
  WorkflowImageReviewRevision,
  WorkflowRuntimeState,
  WorkflowWaitingTask,
} from '../types';
import type { FlowBlockNodeType } from './flow/FlowBlockNode';
import { BlockTypeIcon } from './flow/BlockTypeIcon';
import { Button } from './Button';
import { CollapsibleMessageContent } from './CollapsibleMessageContent';
import { ConversationComposer } from './ConversationComposer';
import { DataTreeViewer } from './DataTreeViewer';
import {
  TimestampReviewPanel,
  type TimestampReviewSubmissionPayload,
} from './flow/TimestampReviewPanel';
import { extractTimestampReviewFromActivity } from '../utils/timestampReview';
import { getRuntimeStatusMeta, type RuntimeBadgeTone } from '../utils/flowTabHelpers';
import { formatTimelineTimeRange } from '../utils/formatTimestamp';
import {
  buildActivitySummary,
  collapseForEachRetryActivities,
  computeMessageCollapseMetrics,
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
  extractDisplayAudioItems,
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
  availableImageModels?: WebGatewayModel[];
  defaultImageModel?: string;
  projectTextProvider?: string;
  projectTextModel?: string;
  projectTextReasoning?: GatewayReasoningLevel;
  onDraftChange: (nextText: string) => void;
  onFeedbackChange: (nextFeedback: string) => void;
  onApprove: () => Promise<void> | void;
  onReject: () => Promise<void> | void;
  onCompleteTimestampReview?: (
    payload: TimestampReviewSubmissionPayload,
  ) => Promise<void> | void;
  onRefineReviewImage?: (params: {
    prompt: string;
    model?: string;
    aspectRatio?: string;
    targetRelativePath?: string;
    attachReferenceImage?: boolean;
  }) => Promise<void>;
  onSelectReviewImage?: (relativePath: string) => Promise<void>;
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
  availableImageModels = [],
  defaultImageModel = '',
  projectTextProvider,
  projectTextModel,
  projectTextReasoning,
  onDraftChange,
  onFeedbackChange,
  onApprove,
  onReject,
  onCompleteTimestampReview,
  onRefineReviewImage,
  onSelectReviewImage,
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
  const [expandedMessageIds, setExpandedMessageIds] = useState<
    Record<string, boolean>
  >({});
  const [submittingDecision, setSubmittingDecision] = useState<
    'approve' | 'reject' | null
  >(null);
  const [imageRefinePrompt, setImageRefinePrompt] = useState('');
  const [imageRefineModel, setImageRefineModel] = useState('');
  const [imageRefineAspectRatio, setImageRefineAspectRatio] = useState('');
  const [imageAttachRef, setImageAttachRef] = useState(false);
  const [branchSourcePath, setBranchSourcePath] = useState<string | null>(null);
  const [isRefiningImage, setIsRefiningImage] = useState(false);
  const [refineImageError, setRefineImageError] = useState<string | null>(null);
  const [showRawImageJson, setShowRawImageJson] = useState(false);

  const [playingAudioPath, setPlayingAudioPath] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const instanceId = runtimeState?.instance?.instanceId || null;
  const instanceStatus = runtimeState?.instance?.status || null;
  const isRunning = instanceStatus === 'running';

  const waitingImageItems = useMemo(
    () => extractDisplayImageItems(waitingTask?.metadata?.data),
    [waitingTask?.metadata?.data],
  );
  const waitingAudioItems = useMemo(
    () => extractDisplayAudioItems(waitingTask?.metadata?.data),
    [waitingTask?.metadata?.data],
  );
  const isTimestampReviewWaiting =
    waitingTask?.type === 'podcast.timestamp-review';
  const isImageReviewTask =
    !isTimestampReviewWaiting &&
    (waitingImageItems.length > 0 ||
      (Array.isArray(waitingTask?.metadata?.imageRevisions) &&
        waitingTask.metadata.imageRevisions.length > 0));
  const waitingConvUid = waitingTask?.metadata?.conversationUid || null;
  const waitingGatewayKey = waitingTask?.metadata?.conversationKey || null;
  const waitingHasConversation = Boolean(
    !isImageReviewTask &&
      waitingAudioItems.length === 0 &&
      (waitingTask?.metadata?.hasConversation ||
        waitingConvUid ||
        waitingGatewayKey),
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
    () =>
      collapseForEachRetryActivities(
        sortActivitiesChronologically(runtimeState?.nodeStates || []),
      ),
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
        act.type !== 'podcast.send-prompt' &&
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
    if (waitingTask.type === 'podcast.timestamp-review') {
      const cardEl = document.getElementById(`run-step-${waitingTask.executionId}`);
      if (cardEl) {
        cardEl.scrollIntoView({ block: 'start' });
        return;
      }
    }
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

  const handleToggleMessageCard = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const messageId = event.currentTarget.dataset.messageId;
      if (!messageId) return;
      setExpandedMessageIds((prev) => ({ ...prev, [messageId]: !prev[messageId] }));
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

  const imageReviewRevisions = useMemo<WorkflowImageReviewRevision[]>(() => {
    const stored = waitingTask?.metadata?.imageRevisions;
    if (Array.isArray(stored) && stored.length > 0) {
      return stored;
    }
    return waitingImageItems.map((img, index) => ({
      id: `fallback_${index}_${img.relativePath}`,
      isOriginal: true,
      prompt: img.revisedPrompt || null,
      model: img.model || null,
      aspectRatio: img.aspectRatio || null,
      mode: img.mode || null,
      attachedReference: false,
      targetSlotRelativePath: img.relativePath,
      conversationId: img.conversationId || null,
      conversationUrl: img.conversationUrl || null,
      asset: {
        ...img,
        kind: 'image/png',
      },
    }));
  }, [waitingImageItems, waitingTask?.metadata?.imageRevisions]);

  const waitingImageConvUrl = useMemo(() => {
    const branchMatch = branchSourcePath
      ? imageReviewRevisions.find((r) => r.asset?.relativePath === branchSourcePath)
      : null;
    return (
      branchMatch?.conversationUrl ||
      branchMatch?.asset?.conversationUrl ||
      waitingTask?.metadata?.conversationUrl ||
      waitingImageItems[0]?.conversationUrl ||
      imageReviewRevisions[imageReviewRevisions.length - 1]?.conversationUrl ||
      null
    );
  }, [
    branchSourcePath,
    imageReviewRevisions,
    waitingImageItems,
    waitingTask?.metadata?.conversationUrl,
  ]);

  const waitingImageConvId = useMemo(() => {
    if (waitingImageConvUrl) {
      const m = /\/app\/([a-zA-Z0-9_-]+)/.exec(waitingImageConvUrl);
      if (m?.[1]) return m[1];
    }
    return (
      waitingTask?.metadata?.conversationId ||
      waitingImageItems[0]?.conversationId ||
      null
    );
  }, [
    waitingImageConvUrl,
    waitingImageItems,
    waitingTask?.metadata?.conversationId,
  ]);

  const selectedImagePathSet = useMemo(
    () => new Set(waitingImageItems.map((img) => img.relativePath)),
    [waitingImageItems],
  );

  const imageModelOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string }>();
    for (const m of availableImageModels) {
      if (m?.id) {
        map.set(m.id, { id: m.id, label: m.displayName || m.id });
      }
    }
    const extraIds = [
      defaultImageModel,
      waitingImageItems[0]?.model || '',
      ...imageReviewRevisions.map((r) => r.model || r.asset?.model || ''),
    ];
    for (const rawId of extraIds) {
      const id = String(rawId || '').trim();
      if (id && !map.has(id)) {
        map.set(id, { id, label: id });
      }
    }
    return Array.from(map.values());
  }, [
    availableImageModels,
    defaultImageModel,
    imageReviewRevisions,
    waitingImageItems,
  ]);

  useEffect(() => {
    setImageRefinePrompt('');
    setBranchSourcePath(null);
    setRefineImageError(null);
    setShowRawImageJson(false);
    const defaultModelForTask =
      waitingImageItems[0]?.model || defaultImageModel || '';
    setImageRefineModel(defaultModelForTask);
    setImageRefineAspectRatio('');
    setImageAttachRef(!waitingImageConvUrl);
  }, [waitingTask?.executionId]);

  useEffect(() => {
    if (!branchSourcePath && !waitingImageConvUrl) {
      setImageAttachRef(true);
    }
  }, [branchSourcePath, waitingImageConvUrl]);

  const handleOpenImageClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.stopPropagation();
      const relPath = event.currentTarget.dataset.path;
      if (!relPath) return;
      onOpenProjectPath?.(relPath);
    },
    [onOpenProjectPath],
  );

  const handleImageRefinePromptChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      setImageRefinePrompt(event.target.value);
    },
    [],
  );

  const handleImageRefineModelChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setImageRefineModel(event.target.value);
    },
    [],
  );

  const handleImageRefineAspectRatioChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setImageRefineAspectRatio(event.target.value);
    },
    [],
  );

  const handleImageAttachRefChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setImageAttachRef(event.target.checked);
    },
    [],
  );

  const handleToggleRawImageJson = useCallback(() => {
    setShowRawImageJson((prev) => !prev);
  }, []);

  const handleCopyImageConvUrl = useCallback(() => {
    if (!waitingImageConvUrl) return;
    void navigator.clipboard.writeText(waitingImageConvUrl);
    onNotify?.('Đã sao chép Conversation URL của Gemini.', { variant: 'info' });
  }, [onNotify, waitingImageConvUrl]);

  const handleSelectRevisionClick = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const relPath = event.currentTarget.dataset.path;
      if (!relPath || !onSelectReviewImage) return;
      setRefineImageError(null);
      try {
        await onSelectReviewImage(relPath);
      } catch (err) {
        setRefineImageError(
          err instanceof Error
            ? err.message
            : 'Không thể chuyển Bản chốt sang phiên bản ảnh này.',
        );
      }
    },
    [onSelectReviewImage],
  );

  const handlePickBranchSourceClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const relPath = event.currentTarget.dataset.path;
      if (!relPath) return;
      setBranchSourcePath(relPath);
      const rev = imageReviewRevisions.find(
        (item) => item.asset?.relativePath === relPath,
      );
      const revConvUrl = rev?.conversationUrl || rev?.asset?.conversationUrl || null;
      const sameConv = revConvUrl
        ? imageReviewRevisions.filter(
            (r) =>
              r.conversationUrl === revConvUrl ||
              r.asset?.conversationUrl === revConvUrl,
          )
        : [];
      const latestInConv =
        sameConv.length > 0 ? sameConv[sameConv.length - 1] : null;
      const isLatestInConv = Boolean(
        revConvUrl && latestInConv?.asset?.relativePath === relPath,
      );
      setImageAttachRef(!isLatestInConv);
    },
    [imageReviewRevisions],
  );

  const handleClearBranchSource = useCallback(() => {
    setBranchSourcePath(null);
    setImageAttachRef(!waitingImageConvUrl);
  }, [waitingImageConvUrl]);

  const handleSubmitImageRefine = useCallback(async () => {
    const cleanPrompt = imageRefinePrompt.trim();
    if (!cleanPrompt || isRefiningImage || !onRefineReviewImage) return;
    setIsRefiningImage(true);
    setRefineImageError(null);
    try {
      const targetPath =
        branchSourcePath || waitingImageItems[0]?.relativePath || undefined;
      await onRefineReviewImage({
        prompt: cleanPrompt,
        model: imageRefineModel || undefined,
        aspectRatio: imageRefineAspectRatio || undefined,
        targetRelativePath: targetPath,
        attachReferenceImage: imageAttachRef,
      });
      setImageRefinePrompt('');
      setBranchSourcePath(null);
      setImageAttachRef(false);
    } catch (err) {
      setRefineImageError(
        err instanceof Error ? err.message : 'Lỗi khi gửi prompt chỉnh sửa ảnh.',
      );
    } finally {
      setIsRefiningImage(false);
    }
  }, [
    branchSourcePath,
    imageAttachRef,
    imageRefineAspectRatio,
    imageRefineModel,
    imageRefinePrompt,
    isRefiningImage,
    onRefineReviewImage,
    waitingImageItems,
  ]);

  const handleImageRefineFormSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void handleSubmitImageRefine();
    },
    [handleSubmitImageRefine],
  );

  const handleImageRefineTextareaKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        void handleSubmitImageRefine();
      }
    },
    [handleSubmitImageRefine],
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

  const totalRunTimeRange = useMemo(
    () =>
      formatTimelineTimeRange(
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
    const isCardExpanded = Boolean(expandedMessageIds[msg.messageId]);
    const isLatestAi = msg.messageId === latestAssistantMessageId;
    const msgMetrics = computeMessageCollapseMetrics(msg.content, msg.role, false);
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
        } ${isApplied ? styles.messageAssistantApplied : ''} ${
          !isCardExpanded ? styles.messageCardCollapsed : ''
        }`}
      >
        <div className={styles.messageHeader}>
          <button
            type="button"
            className={styles.messageIdentityTrigger}
            data-message-id={msg.messageId}
            aria-expanded={isCardExpanded}
            onClick={handleToggleMessageCard}
            title={isCardExpanded ? 'Thu gọn nội dung' : 'Nhấn để mở rộng nội dung'}
          >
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
            <span className={styles.metaText}>
              · {msgMetrics.lineCount.toLocaleString('vi-VN')} dòng ·{' '}
              {msgMetrics.charCount.toLocaleString('vi-VN')} ký tự
            </span>
          </button>

          <div className={styles.messageHeaderActions}>
            {isCardExpanded && !isUser && (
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
            <button
              type="button"
              className={styles.messageChevronBtn}
              data-message-id={msg.messageId}
              aria-expanded={isCardExpanded}
              onClick={handleToggleMessageCard}
              title={isCardExpanded ? 'Thu gọn' : 'Mở rộng'}
            >
              {isCardExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
        </div>

        {isCardExpanded && (
          <CollapsibleMessageContent
            messageId={msg.messageId}
            role={msg.role}
            content={msg.content}
            isRaw={isRaw}
            expanded
          />
        )}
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
    const timeRange = formatTimelineTimeRange(act.startedAt, act.endedAt);
    const statusMeta = resolveActivityStatusMeta(act.status);
    const isExpanded = Boolean(expandedStepIds[act.executionId]);
    const inputRaw = act.metadata?.inputPreview;
    const outputRaw =
      displayOut?.data !== undefined ? displayOut.data : act.output;
    const inputText = isExpanded ? formatStepIoPreview(inputRaw) : '';
    const outputText = isExpanded ? formatStepIoPreview(outputRaw) : '';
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
            {timeRange.label && (
              <span className={styles.stepTimeStamp} title={timeRange.title}>
                {timeRange.label}
              </span>
            )}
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

            {act.status !== 'failed' &&
              Boolean(instanceId) &&
              !isRunning &&
              act.type !== 'flow.note' && (
                <div>
                  <button
                    type="button"
                    className={styles.miniBtn}
                    data-node-id={act.activityId}
                    disabled={isRetryingThis}
                    onClick={handleRetryNodeClick}
                    title="Chạy lại Flow từ bước này trở đi (giữ kết quả các bước trước)"
                  >
                    <RotateCw size={11} />
                    <span>{isRetryingThis ? 'Đang chạy lại...' : 'Chạy lại từ đây'}</span>
                  </button>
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
                <div className={styles.ioTreeBox}>
                  <DataTreeViewer data={inputRaw} maxHeight={260} />
                </div>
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
                <div className={styles.ioTreeBox}>
                  <DataTreeViewer data={outputRaw} maxHeight={260} />
                </div>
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
    const timeRange = formatTimelineTimeRange(act.startedAt, act.endedAt);
    const convUid =
      (typeof act.metadata?.conversationUid === 'string' &&
        act.metadata.conversationUid) ||
      msgs[0]?.conversationUid ||
      null;
    const convInfo = convUid ? conversationsByUid.get(convUid) || null : null;
    const scenarioLabel = nodeInfo?.data?.scenarioTitle || '';
    const isRetryingThis = retryingNodeId === act.activityId;
    const isExpandedIo = Boolean(expandedStepIds[`io-${act.executionId}`]);
    const rawOutputScript =
      msgs.length === 0 && act.status === 'completed'
        ? (act.output?.script ?? act.output?.response)
        : undefined;
    const outputScript =
      typeof rawOutputScript === 'string'
        ? rawOutputScript
        : rawOutputScript !== undefined && rawOutputScript !== null
          ? JSON.stringify(rawOutputScript, null, 2)
          : '';

    return (
      <div
        key={act.executionId}
        id={`run-step-${act.executionId}`}
        className={styles.sectionBlock}
      >
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <span className={`${styles.stepIconBadge} ${styles.scenarioIconBadge}`}>
              <BlockTypeIcon type={act.type || 'podcast.scenario'} size={12} />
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
            {Boolean(instanceId) && !isRunning && act.status !== 'failed' && (
              <button
                type="button"
                className={styles.miniBtn}
                data-node-id={act.activityId}
                disabled={isRetryingThis}
                onClick={handleRetryNodeClick}
                title="Chạy lại Flow từ bước này trở đi"
              >
                <RotateCw size={11} />
                <span>{isRetryingThis ? 'Đang chạy...' : 'Chạy lại'}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.miniBtn}
              data-execution-id={`io-${act.executionId}`}
              onClick={handleToggleTechStep}
            >
              <span>{isExpandedIo ? 'Ẩn I/O' : 'I/O'}</span>
            </button>
            {timeRange.label && (
              <span className={styles.stepTimeStamp} title={timeRange.title}>
                {timeRange.label}
              </span>
            )}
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
              <div className={styles.ioTreeBox}>
                <DataTreeViewer
                  data={{
                    input: act.metadata?.inputPreview ?? null,
                    output: act.output ?? null,
                  }}
                  maxHeight={260}
                />
              </div>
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
    const timeRange = formatTimelineTimeRange(act.startedAt, act.endedAt);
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
            {isActiveWaiting && waitingImageItems.length > 0 && (
              waitingImageConvUrl ? (
                <button
                  type="button"
                  className={styles.convUrlBadgeBtn}
                  onClick={handleCopyImageConvUrl}
                  title={`Conversation URL: ${waitingImageConvUrl} (Nhấn để sao chép)`}
                >
                  <span>Conversation: {waitingImageConvId || 'Gemini'}</span>
                  <Copy size={10} />
                </button>
              ) : (
                <span className={styles.sectionSubMeta}>
                  (Duyệt ảnh — chỉnh sửa kèm ảnh nguồn)
                </span>
              )
            )}
            {isActiveWaiting &&
              waitingImageItems.length === 0 &&
              waitingAudioItems.length > 0 && (
                <span className={styles.sectionSubMeta}>
                  (Duyệt âm thanh — nghe thử trước khi duyệt)
                </span>
              )}
            {isActiveWaiting &&
              waitingImageItems.length === 0 &&
              waitingAudioItems.length === 0 &&
              !waitingHasConversation && (
                <span className={styles.sectionSubMeta}>
                  (Chế độ duyệt tay — chưa nối cổng conversationKey)
                </span>
              )}
          </div>

          <div className={styles.sectionRight}>
            {timeRange.label && (
              <span className={styles.stepTimeStamp} title={timeRange.title}>
                {timeRange.label}
              </span>
            )}
            <span className={`${styles.statusPill} ${TONE_CLASS_MAP[statusMeta.tone]}`}>
              {statusMeta.label}
              {duration ? ` · ${duration}` : ''}
            </span>
          </div>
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

        {isActiveWaiting &&
          !waitingHasConversation &&
          imageReviewRevisions.length > 0 && (
            <div className={styles.imageReviewTimeline}>
              {imageReviewRevisions.map((rev, idx) => {
                const asset = rev.asset;
                const relPath = asset.relativePath;
                const fileName =
                  (typeof asset.fileName === 'string' && asset.fileName) ||
                  relPath.split('/').pop() ||
                  relPath;
                const isSelectedApproved = selectedImagePathSet.has(relPath);
                const isBranchTarget = branchSourcePath === relPath;
                const dimsLabel =
                  asset.width && asset.height
                    ? `${asset.width}×${asset.height}`
                    : '';
                const sizeLabel =
                  typeof asset.sizeBytes === 'number' && asset.sizeBytes > 0
                    ? asset.sizeBytes >= 1024 * 1024
                      ? `${(asset.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                      : `${Math.round(asset.sizeBytes / 1024)} KB`
                    : '';
                const modeLabel =
                  rev.mode === 'edit' || asset.mode === 'edit'
                    ? 'Edit'
                    : 'Generate';
                const metaLine = [dimsLabel, modeLabel, sizeLabel, rev.model || asset.model]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <React.Fragment key={rev.id || `${relPath}-${idx}`}>
                    {!rev.isOriginal && rev.prompt && (
                      <div className={`${styles.messageCard} ${styles.messageUser}`}>
                        <div className={styles.messageHeader}>
                          <span className={styles.roleBadge}>
                            <User size={12} />
                            <span>Yêu cầu sửa #{idx}</span>
                          </span>
                          <span className={styles.sourceBadge}>
                            {rev.attachedReference
                              ? 'Đính kèm ảnh nguồn'
                              : 'Cùng conversation URL'}
                          </span>
                          {rev.model && (
                            <span className={styles.metaText}>{rev.model}</span>
                          )}
                        </div>
                        <div className={styles.reviewRefinePromptText}>
                          {rev.prompt}
                        </div>
                      </div>
                    )}

                    <div
                      className={`${styles.messageCard} ${styles.messageAssistant} ${
                        isSelectedApproved ? styles.reviewImageSelectedCard : ''
                      }`}
                    >
                      <div className={styles.messageHeader}>
                        <span className={styles.roleBadge}>
                          <ImagePlus size={12} />
                          <span>
                            {rev.isOriginal
                              ? 'Ảnh ban đầu'
                              : `Phiên bản sửa #${idx}`}
                          </span>
                        </span>
                        {isSelectedApproved && (
                          <span className={styles.selectedApprovedBadge}>
                            <Check size={11} />
                            <span>Đang chọn làm Bản chốt</span>
                          </span>
                        )}
                      </div>

                      <div className={styles.reviewImageCard}>
                        <button
                          type="button"
                          className={styles.reviewImageThumbBtn}
                          data-path={relPath}
                          onClick={handleOpenImageClick}
                          title={`Nhấn để mở ${relPath}`}
                        >
                          <img
                            className={styles.reviewImageThumb}
                            src={buildProjectMediaUrl(
                              relPath,
                              `${asset.version ?? ''}-${asset.sizeBytes ?? ''}`,
                            )}
                            alt={fileName}
                          />
                        </button>
                        <div className={styles.reviewImageMetaRow}>
                          <div className={styles.reviewImageText}>
                            <strong>{fileName}</strong>
                            {metaLine && <span> · {metaLine}</span>}
                            {asset.revisedPrompt && rev.isOriginal && (
                              <div className={styles.reviewImagePrompt}>
                                {asset.revisedPrompt}
                              </div>
                            )}
                          </div>
                          <div className={styles.reviewImageCardActions}>
                            {!isSelectedApproved && onSelectReviewImage && (
                              <button
                                type="button"
                                className={styles.applyDraftBtn}
                                data-path={relPath}
                                onClick={handleSelectRevisionClick}
                                disabled={isRefiningImage}
                              >
                                <Check size={11} />
                                <span>Dùng làm Bản chốt</span>
                              </button>
                            )}
                            {allowEdit &&
                              imageReviewRevisions.length > 1 &&
                              onRefineReviewImage && (
                                <button
                                  type="button"
                                  className={`${styles.miniBtn} ${
                                    isBranchTarget ? styles.miniBtnActive : ''
                                  }`}
                                  data-path={relPath}
                                  onClick={handlePickBranchSourceClick}
                                  disabled={isRefiningImage}
                                  title="Chọn ảnh này làm nguồn cho lượt sửa tiếp theo"
                                >
                                  <RotateCcw size={11} />
                                  <span>Sửa từ bản này</span>
                                </button>
                              )}
                            <button
                              type="button"
                              className={styles.miniBtn}
                              data-path={relPath}
                              onClick={handleOpenImageClick}
                            >
                              <ExternalLink size={11} />
                              <span>Mở ảnh</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}

              {isRefiningImage && (
                <div className={styles.pendingCard}>
                  <div className={styles.pendingLeft}>
                    <Loader2 size={14} className={styles.spinner} />
                    <span>
                      {imageAttachRef
                        ? 'Đang gửi prompt kèm ảnh nguồn qua Gemini Web...'
                        : 'Đang gửi prompt tiếp tục vào conversation Gemini...'}
                    </span>
                  </div>
                </div>
              )}

              {refineImageError && (
                <div className={styles.errorBox}>
                  <span>{refineImageError}</span>
                </div>
              )}
            </div>
          )}

        {isActiveWaiting &&
          !waitingHasConversation &&
          waitingImageItems.length === 0 &&
          waitingAudioItems.length > 0 && (
            <div className={styles.stepSection} data-testid="human-review-audio-list">
              {waitingAudioItems.map((audioItem, idx) => {
                const isPlaying = playingAudioPath === audioItem.relativePath;
                const sizeText =
                  audioItem.sizeFormatted ||
                  (audioItem.sizeBytes && audioItem.sizeBytes > 0
                    ? `${Math.round(audioItem.sizeBytes / 1024)} KB`
                    : '');
                return (
                  <div key={`${audioItem.relativePath}-${idx}`} className={styles.chunkRow}>
                    <div className={styles.chunkLeft}>
                      <button
                        type="button"
                        className={`${styles.playCircleBtn} ${
                          isPlaying ? styles.playCircleBtnActive : ''
                        }`}
                        data-audio-path={audioItem.relativePath}
                        onClick={handlePlayAudioClick}
                        title={isPlaying ? 'Tạm dừng' : 'Nghe thử file âm thanh'}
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
                            #{idx + 1} {audioItem.fileName}
                          </strong>
                          {audioItem.durationSec !== null && (
                            <span className={styles.metaText}>{audioItem.durationSec}s</span>
                          )}
                          {sizeText && <span className={styles.metaText}>{sizeText}</span>}
                        </div>
                        <span className={styles.metaText}>{audioItem.relativePath}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

        {isActiveWaiting &&
          !waitingHasConversation &&
          waitingImageItems.length === 0 &&
          waitingAudioItems.length === 0 &&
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

  const handleTimestampReviewSubmit = useCallback(
    async (payload: TimestampReviewSubmissionPayload) => {
      if (!onCompleteTimestampReview) return;
      setSubmittingDecision('approve');
      try {
        await onCompleteTimestampReview(payload);
      } finally {
        setSubmittingDecision(null);
      }
    },
    [onCompleteTimestampReview],
  );

  const renderTimestampReviewActivity = (act: WorkflowActivityState) => {
    const statusMeta = resolveActivityStatusMeta(act.status);
    const duration = formatDurationMs(act.startedAt, act.endedAt);
    const timeRange = formatTimelineTimeRange(act.startedAt, act.endedAt);
    const isActiveWaiting =
      act.status === 'waiting' && waitingTask?.activityId === act.activityId;
    const trData = extractTimestampReviewFromActivity(act);
    const isExpanded = isActiveWaiting || Boolean(expandedStepIds[act.executionId]);
    const summaryText = trData
      ? `${trData.summary.total} mốc · ${trData.summary.okCount} Đúng · ${trData.summary.issueCount} Sai`
      : buildActivitySummary(act);

    return (
      <div
        key={act.executionId}
        id={`run-step-${act.executionId}`}
        className={`${styles.stepSection} ${styles.reviewSection} ${
          isActiveWaiting ? styles.reviewSectionActive : ''
        }`}
      >
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <span className={`${styles.stepIconBadge} ${styles.reviewIconBadge}`}>
              <Headphones size={12} />
            </span>
            <span className={styles.stepName}>
              {act.name || 'Timestamp Review'}
            </span>
            <span className={`${styles.statusPill} ${TONE_CLASS_MAP[statusMeta.tone]}`}>
              {statusMeta.label}
            </span>
            <span className={styles.stepMetaText}>{summaryText}</span>
          </div>
          <div className={styles.sectionHeaderRight}>
            {timeRange.label && (
              <span className={styles.stepTimeStamp} title={timeRange.title}>
                {timeRange.label}
              </span>
            )}
            {duration && <span className={styles.stepMetaText}>{duration}</span>}
            {!isActiveWaiting && trData && (
              <button
                type="button"
                className={styles.miniBtn}
                data-execution-id={act.executionId}
                aria-expanded={isExpanded}
                onClick={handleToggleTechStep}
              >
                {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                <span>{isExpanded ? 'Thu gọn' : 'Mở nghe lại'}</span>
              </button>
            )}
          </div>
        </div>

        {act.error?.message && (
          <div className={styles.errorBox}>
            <AlertTriangle size={13} />
            <span>{act.error.message}</span>
          </div>
        )}

        {trData && isExpanded && (
          <TimestampReviewPanel
            data={trData}
            isWaiting={isActiveWaiting}
            isSubmitting={submittingDecision !== null}
            onSubmitReview={isActiveWaiting ? handleTimestampReviewSubmit : undefined}
            onNotify={onNotify}
          />
        )}
      </div>
    );
  };

  const renderImageGenerateActivity = (act: WorkflowActivityState) => {
    const vm = extractImageGenerateViewModel(act, orderedActivities, graphEdges);
    const statusMeta = resolveActivityStatusMeta(act.status);
    const duration = formatDurationMs(act.startedAt, act.endedAt);
    const timeRange = formatTimelineTimeRange(act.startedAt, act.endedAt);
    const isExpanded = Boolean(expandedStepIds[act.executionId]);
    const isFailed = act.status === 'failed';
    const isItemRunning = act.status === 'running';

    const canRetryIteration = Boolean(
      instanceId && vm.forEachNodeId && vm.itemIndex !== null,
    );
    const canRetryStandalone = Boolean(
      instanceId && !canRetryIteration,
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
              {timeRange.label && (
                <span className={styles.stepTimeStamp} title={timeRange.title}>
                  {timeRange.label}
                </span>
              )}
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
    const timeRange = formatTimelineTimeRange(act.startedAt, act.endedAt);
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
      instanceId && !canRetryIteration,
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
              {timeRange.label && (
                <span className={styles.stepTimeStamp} title={timeRange.title}>
                  {timeRange.label}
                </span>
              )}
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
  const showDraftRightPanel = Boolean(
    waitingTask && !isTimestampReviewWaiting && isDraftPanelOpen,
  );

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
                {totalRunTimeRange.label && (
                  <span
                    className={styles.headerTimeMeta}
                    title={totalRunTimeRange.title}
                  >
                    {totalRunTimeRange.label}
                    {totalRunDuration ? ` · ${totalRunDuration}` : ''}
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
                const stepTime = formatTimelineTimeRange(act.startedAt, act.endedAt);
                return (
                  <React.Fragment key={act.executionId}>
                    {idx > 0 && <span className={styles.stepSeparator}>›</span>}
                    <button
                      type="button"
                      className={`${styles.stepChip} ${chipClass}`}
                      data-step-dom-id={`run-step-${act.executionId}`}
                      title={
                        stepTime.label
                          ? `${chipLabel} (${stepTime.label})`
                          : chipLabel
                      }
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
                    if (
                      act.type === 'podcast.scenario' ||
                      act.type === 'podcast.send-prompt'
                    ) {
                      return renderScenarioActivity(act);
                    }
                    if (act.type === 'flow.human-review') {
                      return renderHumanReviewActivity(act);
                    }
                    if (act.type === 'podcast.timestamp-review') {
                      return renderTimestampReviewActivity(act);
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
              {waitingTask && isTimestampReviewWaiting ? (
                <div className={styles.footerStatusRow}>
                  <div className={styles.footerStatusInfo}>
                    <Headphones size={14} />
                    <span>
                      Đang tạm dừng tại <strong>{waitingTask.name || 'Timestamp Review'}</strong> — nghe kiểm tra các mốc và bấm <strong>Hoàn tất review</strong> ở thẻ phía trên.
                    </span>
                  </div>
                  <div className={styles.footerStatusActions}>
                    <Button type="button" variant="secondary" onClick={handleStopClick}>
                      <Square size={11} fill="currentColor" />
                      <span>Dừng Flow</span>
                    </Button>
                  </div>
                </div>
              ) : waitingTask ? (
                <>
                  {waitingHasConversation && (
                    <ConversationComposer
                      conversation={waitingConvDetail?.conversation || null}
                      mode="review"
                      compact
                      isSending={isSendingChat}
                      isExpired={isExpiredChat}
                      projectTextProvider={projectTextProvider}
                      projectTextModel={projectTextModel}
                      projectTextReasoning={projectTextReasoning}
                      onSend={handleSendMessage}
                      onCancel={handleCancelSend}
                      onRecoverContext={handleRecoverContext}
                    />
                  )}

                  {!waitingHasConversation &&
                    waitingImageItems.length > 0 &&
                    allowEdit &&
                    onRefineReviewImage && (
                      <form
                        className={styles.imageRefineComposer}
                        onSubmit={handleImageRefineFormSubmit}
                      >
                        <div className={styles.imageRefineToolbar}>
                          <div className={styles.imageRefineControlsLeft}>
                            <label className={styles.imageRefineField}>
                              <span>Model:</span>
                              <select
                                className={styles.imageRefineSelect}
                                value={imageRefineModel}
                                onChange={handleImageRefineModelChange}
                                disabled={isRefiningImage}
                              >
                                <option value="">Theo ảnh gốc</option>
                                {imageModelOptions.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className={styles.imageRefineField}>
                              <span>Tỉ lệ:</span>
                              <select
                                className={styles.imageRefineSelect}
                                value={imageRefineAspectRatio}
                                onChange={handleImageRefineAspectRatioChange}
                                disabled={isRefiningImage}
                              >
                                <option value="">Giữ tỉ lệ ảnh</option>
                                <option value="auto">Auto</option>
                                <option value="16:9">16:9</option>
                                <option value="9:16">9:16</option>
                                <option value="1:1">1:1</option>
                                <option value="4:3">4:3</option>
                                <option value="3:4">3:4</option>
                              </select>
                            </label>

                            <label
                              className={styles.imageRefineCheckboxLabel}
                              title="Bật để đính kèm file ảnh hiện tại lên /v1/images/edits thay vì chỉ gửi prompt vào conversation URL"
                            >
                              <input
                                type="checkbox"
                                checked={imageAttachRef}
                                onChange={handleImageAttachRefChange}
                                disabled={isRefiningImage}
                              />
                              <span>Đính kèm ảnh nguồn</span>
                            </label>
                          </div>

                          {branchSourcePath && (
                            <span className={styles.branchSourcePill}>
                              <span>
                                Sửa từ:{' '}
                                {branchSourcePath.split('/').pop() ||
                                  branchSourcePath}
                              </span>
                              <button
                                type="button"
                                className={styles.branchClearBtn}
                                onClick={handleClearBranchSource}
                                title="Quay về sửa nối tiếp phiên bản mới nhất"
                              >
                                <X size={10} />
                              </button>
                            </span>
                          )}
                        </div>

                        <div className={styles.imageRefineInputRow}>
                          <textarea
                            className={styles.imageRefineTextarea}
                            value={imageRefinePrompt}
                            onChange={handleImageRefinePromptChange}
                            onKeyDown={handleImageRefineTextareaKeyDown}
                            disabled={isRefiningImage}
                            rows={2}
                            placeholder={
                              waitingImageConvUrl
                                ? 'Nhập yêu cầu chỉnh sửa ảnh vào cùng conversation Gemini (Ctrl/Cmd+Enter để gửi)...'
                                : 'Nhập yêu cầu chỉnh sửa ảnh (kèm ảnh nguồn qua Gemini Web)...'
                            }
                          />
                          <Button
                            type="submit"
                            variant="primary"
                            disabled={
                              isRefiningImage || !imageRefinePrompt.trim()
                            }
                          >
                            {isRefiningImage ? (
                              <Loader2 size={13} className={styles.spinner} />
                            ) : (
                              <Send size={13} />
                            )}
                            <span>
                              {isRefiningImage ? 'Đang sửa...' : 'Gửi sửa ảnh'}
                            </span>
                          </Button>
                        </div>
                      </form>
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
                    {waitingImageItems.length > 0 ? (
                      <ImagePlus size={12} />
                    ) : (
                      <FileText size={12} />
                    )}
                    <span>Bản chốt (Cổng approved)</span>
                  </span>
                  {waitingImageItems.length > 0 ? (
                    <span className={styles.columnMeta}>
                      {waitingImageItems.length} ảnh ·{' '}
                      {waitingImageItems[0].fileName}
                    </span>
                  ) : (
                    <>
                      <span className={styles.columnMeta}>
                        {wordCount.toLocaleString('vi-VN')} từ ·{' '}
                        {charCount.toLocaleString('vi-VN')} ký tự
                      </span>
                      {isManuallyEdited && (
                        <span className={styles.editedBadge}>Đã chỉnh tay</span>
                      )}
                    </>
                  )}
                </div>

                <div className={styles.draftToolbarActions}>
                  {waitingImageItems.length > 0 ? (
                    <button
                      type="button"
                      className={styles.toolBtn}
                      onClick={handleToggleRawImageJson}
                      title="Chuyển giữa xem trước ảnh và JSON raw"
                    >
                      <Code2 size={11} />
                      <span>{showRawImageJson ? 'Xem ảnh' : 'Xem JSON'}</span>
                    </button>
                  ) : (
                    <>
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
                    </>
                  )}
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

              {waitingImageItems.length > 0 && !showRawImageJson ? (
                <div className={styles.draftImagePreviewWrap}>
                  {waitingImageItems.map((img, idx) => (
                    <div
                      key={`approved-${img.relativePath}-${idx}`}
                      className={styles.draftImageCard}
                    >
                      <button
                        type="button"
                        className={styles.draftImageBtn}
                        data-path={img.relativePath}
                        onClick={handleOpenImageClick}
                        title={`Nhấn để mở ${img.relativePath}`}
                      >
                        <img
                          className={styles.draftImagePreview}
                          src={buildProjectMediaUrl(
                            img.relativePath,
                            `${img.version ?? ''}-${img.sizeBytes ?? ''}`,
                          )}
                          alt={img.fileName}
                        />
                      </button>
                      <div className={styles.draftImageFooter}>
                        <div className={styles.draftImageMeta}>
                          <strong>{img.fileName}</strong>
                          <div>
                            {[
                              formatImageMetaLine(img),
                              img.model || null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                          {img.conversationUrl && (
                            <div className={styles.draftImageConvHint}>
                              Conversation: {img.conversationId || img.conversationUrl}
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
              ) : (
                <div className={styles.draftEditorWrap}>
                  <textarea
                    className={styles.draftTextarea}
                    value={draftText}
                    onChange={handleDraftTextareaChange}
                    readOnly={!allowEdit}
                    placeholder="Nội dung sẽ đi ra cổng approved khi bạn bấm Approve..."
                  />
                </div>
              )}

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
