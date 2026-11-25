import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  History,
  MessageSquare,
  Minimize2,
  RotateCcw,
  Star,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  ConversationDetail,
  GatewayReasoningLevel,
  WorkflowWaitingTask,
} from '../types';
import { Button } from './Button';
import { ConversationThread } from './ConversationThread';
import styles from './HumanReviewDrawer.module.css';

export interface HumanReviewDrawerProps {
  open: boolean;
  projectId: string;
  waitingTask: WorkflowWaitingTask | null;
  draftText: string;
  initialDraftText: string;
  feedbackText: string;
  onDraftChange: (nextText: string) => void;
  onFeedbackChange: (nextFeedback: string) => void;
  onApprove: () => Promise<void> | void;
  onReject: () => Promise<void> | void;
  onCollapse: () => void;
  onNotify?: (
    msg: string,
    opts?: { variant?: 'info' | 'success' | 'warning' | 'error' },
  ) => void;
}

function countWords(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return clean.split(/\s+/).length;
}

export const HumanReviewDrawer: React.FC<HumanReviewDrawerProps> = ({
  open,
  projectId,
  waitingTask,
  draftText,
  initialDraftText,
  feedbackText,
  onDraftChange,
  onFeedbackChange,
  onApprove,
  onReject,
  onCollapse,
  onNotify,
}) => {
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [isLoadingConv, setIsLoadingConv] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isExpired, setIsExpired] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [appliedMessageId, setAppliedMessageId] = useState<string | null>(null);
  const [appliedMessageContent, setAppliedMessageContent] = useState<
    string | null
  >(null);
  const [undoDraftStack, setUndoDraftStack] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [submittingDecision, setSubmittingDecision] = useState<
    'approve' | 'reject' | null
  >(null);

  const conversationUid = waitingTask?.metadata?.conversationUid || null;
  const gatewayConversationKey = waitingTask?.metadata?.conversationKey || null;
  const hasConversation = Boolean(
    waitingTask?.metadata?.hasConversation ||
      conversationUid ||
      gatewayConversationKey,
  );
  const allowEdit = waitingTask?.metadata?.allowEdit !== false;

  const fetchConversation = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.getConversation || (!conversationUid && !gatewayConversationKey)) {
      setDetail(null);
      return;
    }

    setIsLoadingConv(true);
    try {
      const next = await api.getConversation({
        projectId,
        conversationUid,
        gatewayConversationKey,
      });
      setDetail(next);
      setIsExpired(next?.conversation?.status === 'expired');
      if (next?.conversation?.isBusy) {
        setIsSending(true);
      }
    } catch {
      setDetail(null);
    } finally {
      setIsLoadingConv(false);
    }
  }, [conversationUid, gatewayConversationKey, projectId]);

  useEffect(() => {
    if (!open || !hasConversation) return;
    setChatError(null);
    setAppliedMessageId(null);
    setAppliedMessageContent(null);
    setUndoDraftStack(null);
    void fetchConversation();
  }, [fetchConversation, hasConversation, open, waitingTask?.executionId]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!open || !hasConversation || !api?.onDomainEvent) return;

    const targetUid = detail?.conversation?.conversationUid || conversationUid;
    const unsubscribe = api.onDomainEvent((event) => {
      if (event.projectId && event.projectId !== projectId) return;
      if (
        event.type === 'conversation.updated' &&
        (!targetUid || event.entityId === targetUid)
      ) {
        void fetchConversation();
      } else if (
        event.type === 'conversation.turn.started' &&
        targetUid &&
        event.entityId === targetUid
      ) {
        setIsSending(true);
      } else if (
        event.type === 'conversation.turn.finished' &&
        targetUid &&
        event.entityId === targetUid
      ) {
        setIsSending(false);
      }
    });

    return () => unsubscribe();
  }, [
    conversationUid,
    detail?.conversation?.conversationUid,
    fetchConversation,
    hasConversation,
    open,
    projectId,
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

      const targetUid = detail?.conversation?.conversationUid || conversationUid;
      if (!targetUid && !gatewayConversationKey) return;

      setIsSending(true);
      setChatError(null);
      try {
        const res = await api.sendConversationMessage({
          projectId,
          conversationUid: targetUid,
          gatewayConversationKey: targetUid ? null : gatewayConversationKey,
          prompt,
          model,
          reasoning,
          sourceType: 'human-review-chat',
          instanceId: waitingTask?.instanceId || null,
          nodeId: waitingTask?.activityId || null,
        });
        setDetail(res);
        setIsExpired(res.conversation.status === 'expired');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('CONVERSATION_EXPIRED') || msg.includes('hết hạn')) {
          setIsExpired(true);
        } else if (!msg.includes('đã bị hủy') && !msg.includes('GATEWAY_ABORTED')) {
          setChatError(msg);
          onNotify?.(msg, { variant: 'error' });
        }
        throw err;
      } finally {
        setIsSending(false);
      }
    },
    [
      conversationUid,
      detail?.conversation?.conversationUid,
      gatewayConversationKey,
      onNotify,
      projectId,
      waitingTask?.activityId,
      waitingTask?.instanceId,
    ],
  );

  const handleCancelSend = useCallback(async () => {
    const api = window.podcastStudioApi;
    const targetUid = detail?.conversation?.conversationUid || conversationUid;
    if (!api?.cancelConversationMessage || !targetUid) return;
    await api.cancelConversationMessage({
      projectId,
      conversationUid: targetUid,
    });
    setIsSending(false);
  }, [conversationUid, detail?.conversation?.conversationUid, projectId]);

  const handleRecoverContext = useCallback(
    async (followUpPrompt?: string) => {
      const api = window.podcastStudioApi;
      const targetUid = detail?.conversation?.conversationUid || conversationUid;
      if (!api?.recoverConversationContext || !targetUid) return;

      setIsSending(true);
      setChatError(null);
      try {
        const res = await api.recoverConversationContext({
          projectId,
          conversationUid: targetUid,
          contextText: draftText,
          followUpPrompt,
          sourceType: 'human-review-chat',
          instanceId: waitingTask?.instanceId || null,
          nodeId: waitingTask?.activityId || null,
        });
        setDetail(res);
        setIsExpired(false);
        onNotify?.('Đã mở phiên mới kèm ngữ cảnh kịch bản hiện tại.', {
          variant: 'success',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setChatError(msg);
        onNotify?.(msg, { variant: 'error' });
      } finally {
        setIsSending(false);
      }
    },
    [
      conversationUid,
      detail?.conversation?.conversationUid,
      draftText,
      onNotify,
      projectId,
      waitingTask?.activityId,
      waitingTask?.instanceId,
    ],
  );

  const handleApplyAsDraft = useCallback(
    (content: string, messageId: string) => {
      setUndoDraftStack(draftText);
      onDraftChange(content);
      setAppliedMessageId(messageId);
      setAppliedMessageContent(content);
      onNotify?.('Đã đẩy nội dung AI vào Bản chốt bên phải.', {
        variant: 'success',
      });
    },
    [draftText, onDraftChange, onNotify],
  );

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

  const wordCount = useMemo(() => countWords(draftText), [draftText]);
  const charCount = draftText.length;

  const isManuallyEdited = useMemo(() => {
    if (appliedMessageContent !== null) {
      return draftText !== appliedMessageContent;
    }
    return draftText !== initialDraftText;
  }, [appliedMessageContent, draftText, initialDraftText]);

  if (!open || !waitingTask) return null;

  const conv = detail?.conversation || null;
  const reviewTitle = waitingTask.metadata?.title || waitingTask.name || 'Duyệt nội dung';
  const instructions = String(waitingTask.metadata?.instructions || '').trim();

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={`Khung duyệt: ${reviewTitle}`}
      onClick={handleBackdropClick}
    >
      <div
        className={`${styles.drawerPanel} ${
          hasConversation ? styles.drawerWide : styles.drawerCompact
        }`}
        onClick={handleStopPropagation}
      >
        <div className={styles.header}>
          <div className={styles.headerIdentity}>
            <span className={styles.headerBadgeIcon}>
              <UserCheck size={15} strokeWidth={2} />
            </span>
            <div className={styles.headerText}>
              <div className={styles.headerTitle}>
                Duyệt nội dung: {reviewTitle}
              </div>
              <div className={styles.headerSub}>
                {hasConversation ? (
                  <>
                    <span
                      className={`${styles.convChip} ${
                        conv?.isPrimary ? styles.convChipPrimary : ''
                      }`}
                    >
                      {conv?.isPrimary && <Star size={10} fill="currentColor" />}
                      <span>
                        {conv?.title ||
                          (isLoadingConv
                            ? 'Đang tải hội thoại...'
                            : gatewayConversationKey || 'Hội thoại gắn với bước này')}
                      </span>
                    </span>
                    {conv?.model && <span>{conv.model}</span>}
                  </>
                ) : (
                  <span>
                    Chế độ duyệt tay (chưa nối cổng conversationKey)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className={styles.headerActions}>
            <Button type="button" variant="secondary" onClick={onCollapse}>
              <Minimize2 size={13} />
              <span>Thu gọn về Canvas</span>
            </Button>
          </div>
        </div>

        {instructions && (
          <div className={styles.instructionsBar}>
            <strong>Hướng dẫn duyệt:</strong> {instructions}
          </div>
        )}

        <div
          className={`${styles.bodyGrid} ${
            hasConversation ? styles.bodyTwoCol : styles.bodyOneCol
          }`}
        >
          {hasConversation && (
            <div className={styles.chatColumn}>
              <div className={styles.columnSubheader}>
                <span className={styles.columnTitle}>
                  <MessageSquare size={12} />
                  <span>Hội thoại tinh chỉnh</span>
                </span>
                <span className={styles.columnMeta}>
                  {detail?.messages?.length || 0} tin nhắn
                </span>
              </div>

              <ConversationThread
                conversation={conv}
                messages={detail?.messages || []}
                mode="review"
                isSending={isSending}
                isExpired={isExpired}
                errorMessage={chatError}
                appliedMessageId={appliedMessageId}
                activeDraftContent={draftText}
                onSend={handleSendMessage}
                onCancel={handleCancelSend}
                onRecoverContext={handleRecoverContext}
                onApplyAsDraft={handleApplyAsDraft}
                onNotify={onNotify}
              />
            </div>
          )}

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
                <span className={styles.decisionHint}>
                  {isSending
                    ? 'Đang chờ AI trả lời xong trước khi Approve...'
                    : hasConversation
                      ? 'Mẹo: Bấm "Dùng làm bản chốt" ở cột trái rồi sửa thêm nếu cần.'
                      : 'Chỉnh sửa trực tiếp ở trên rồi bấm Approve để chạy tiếp Flow.'}
                </span>

                <div className={styles.decisionButtons}>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={submittingDecision !== null}
                    onClick={handleRejectClick}
                  >
                    <XCircle size={13} />
                    <span>
                      {submittingDecision === 'reject'
                        ? 'Đang trả lại...'
                        : 'Reject'}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={isSending || submittingDecision !== null}
                    onClick={handleApproveClick}
                  >
                    <Check size={13} />
                    <span>
                      {submittingDecision === 'approve'
                        ? 'Đang duyệt...'
                        : 'Approve & Tiếp tục Flow'}
                    </span>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
