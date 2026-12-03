import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  Code2,
  Copy,
  Loader2,
  MessageSquare,
  RefreshCw,
  Square,
  User,
} from 'lucide-react';
import type {
  ConversationMessage,
  GatewayReasoningLevel,
  ProjectConversation,
} from '../types';
import { Button } from './Button';
import { CollapsibleMessageContent } from './CollapsibleMessageContent';
import { ConversationComposer } from './ConversationComposer';
import {
  formatMessageTime,
  resolveSourceBadgeLabel,
} from '../utils/workflowRunTimeline';
import styles from './ConversationThread.module.css';

export interface ConversationThreadProps {
  conversation: ProjectConversation | null;
  messages: ConversationMessage[];
  mode: 'review' | 'standalone';
  isSending: boolean;
  isExpired?: boolean;
  errorMessage?: string | null;
  disabledReason?: string | null;
  appliedMessageId?: string | null;
  activeDraftContent?: string;
  projectTextProvider?: string;
  projectTextModel?: string;
  projectTextReasoning?: GatewayReasoningLevel;
  onSend: (params: {
    prompt: string;
    model?: string;
    reasoning?: GatewayReasoningLevel;
  }) => Promise<void> | void;
  onCancel: () => Promise<void> | void;
  onRecoverContext?: (followUpPrompt?: string) => Promise<void> | void;
  onApplyAsDraft?: (content: string, messageId: string) => void;
  onNotify?: (
    msg: string,
    opts?: { variant?: 'info' | 'success' | 'warning' | 'error' },
  ) => void;
}

export const ConversationThread: React.FC<ConversationThreadProps> = ({
  conversation,
  messages,
  mode,
  isSending,
  isExpired = false,
  errorMessage = null,
  disabledReason = null,
  appliedMessageId = null,
  activeDraftContent = '',
  projectTextProvider,
  projectTextModel,
  projectTextReasoning,
  onSend,
  onCancel,
  onRecoverContext,
  onApplyAsDraft,
  onNotify,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rawViewIds, setRawViewIds] = useState<Record<string, boolean>>({});
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, isSending, conversation?.conversationUid]);

  const effectiveExpired = Boolean(
    isExpired || conversation?.status === 'expired',
  );

  const handleCancelClick = useCallback(() => {
    void onCancel();
  }, [onCancel]);

  const handleCopyMessage = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const messageId = event.currentTarget.dataset.messageId;
      if (!messageId) return;
      const found = messages.find((m) => m.messageId === messageId);
      if (!found) return;
      void navigator.clipboard.writeText(found.content);
      setCopiedId(messageId);
      onNotify?.('Đã sao chép nội dung tin nhắn.', { variant: 'info' });
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === messageId ? null : curr));
      }, 1500);
    },
    [messages, onNotify],
  );

  const handleToggleRawMessage = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const messageId = event.currentTarget.dataset.messageId;
      if (!messageId) return;
      setRawViewIds((prev) => ({
        ...prev,
        [messageId]: !prev[messageId],
      }));
    },
    [],
  );

  const handleApplyMessageClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (!onApplyAsDraft) return;
      const messageId = event.currentTarget.dataset.messageId;
      if (!messageId) return;
      const found = messages.find((m) => m.messageId === messageId);
      if (!found) return;
      onApplyAsDraft(found.content, found.messageId);
    },
    [messages, onApplyAsDraft],
  );

  const normalizedDraft = activeDraftContent.trim();

  const latestAssistantMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'assistant') {
        return messages[i].messageId;
      }
    }
    return null;
  }, [messages]);

  return (
    <div className={styles.threadRoot}>
      <div ref={viewportRef} className={styles.messagesViewport}>
        {messages.length === 0 && !isSending ? (
          <div className={styles.emptyThread}>
            <span className={styles.emptyIcon}>
              <MessageSquare size={17} strokeWidth={1.8} />
            </span>
            <div className={styles.emptyTitle}>
              {conversation?.title || 'Chưa có tin nhắn nào'}
            </div>
            <div className={styles.emptyDesc}>
              {mode === 'review'
                ? 'Nhắn tiếp vào ô bên dưới để yêu cầu AI tinh chỉnh kịch bản trong đúng phiên hội thoại này.'
                : 'Nhập yêu cầu bên dưới để bắt đầu trao đổi với AI trong ngữ cảnh của dự án.'}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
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
            const isApplied =
              !isUser &&
              mode === 'review' &&
              Boolean(
                (appliedMessageId && appliedMessageId === msg.messageId) ||
                  (!appliedMessageId &&
                    normalizedDraft &&
                    msg.content.trim() === normalizedDraft),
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
                      <span>{isUser ? 'Bạn' : 'AI'}</span>
                    </span>
                    <span className={styles.sourcePill}>
                      {resolveSourceBadgeLabel(msg)}
                    </span>
                    {!isUser && msg.model && (
                      <span className={styles.metaText}>{msg.model}</span>
                    )}
                    <span className={styles.metaText}>
                      {formatMessageTime(msg.createdAt)}
                    </span>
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
                      {copiedId === msg.messageId ? (
                        <Check size={11} />
                      ) : (
                        <Copy size={11} />
                      )}
                      <span>
                        {copiedId === msg.messageId ? 'Đã copy' : 'Copy'}
                      </span>
                    </button>
                  </div>
                </div>

                <CollapsibleMessageContent
                  messageId={msg.messageId}
                  role={msg.role}
                  content={msg.content}
                  isRaw={isRaw}
                  isLatestAssistant={msg.messageId === latestAssistantMessageId}
                />

                {!isUser && mode === 'review' && onApplyAsDraft && (
                  <div className={styles.messageFooter}>
                    {isApplied ? (
                      <span className={styles.appliedPill}>
                        <Check size={12} />
                        <span>Đang dùng làm bản chốt</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={styles.applyBtn}
                        data-message-id={msg.messageId}
                        onClick={handleApplyMessageClick}
                      >
                        <ArrowRight size={12} />
                        <span>Dùng làm bản chốt</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {isSending && (
          <div className={styles.pendingCard}>
            <div className={styles.pendingLeft}>
              <Loader2 size={14} className={styles.spinner} />
              <span>AI đang xử lý yêu cầu qua Web Gateway...</span>
            </div>
            <Button type="button" variant="secondary" onClick={handleCancelClick}>
              <Square size={11} fill="currentColor" />
              <span>Hủy lượt gửi</span>
            </Button>
          </div>
        )}

        {errorMessage && !effectiveExpired && (
          <div className={styles.errorBanner}>
            <AlertTriangle size={14} />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      <ConversationComposer
        conversation={conversation}
        mode={mode}
        isSending={isSending}
        isExpired={effectiveExpired}
        disabledReason={disabledReason}
        projectTextProvider={projectTextProvider}
        projectTextModel={projectTextModel}
        projectTextReasoning={projectTextReasoning}
        onSend={onSend}
        onCancel={onCancel}
        onRecoverContext={onRecoverContext}
      />
    </div>
  );
};
