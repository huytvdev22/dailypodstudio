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
  Send,
  Square,
  User,
} from 'lucide-react';
import type {
  ConversationMessage,
  GatewayReasoningLevel,
  ProjectConversation,
  WebGatewayModel,
} from '../types';
import { Button } from './Button';
import { MarkdownContent } from './MarkdownContent';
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

function formatMessageTime(iso: string): string {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function resolveSourceBadgeLabel(msg: ConversationMessage): string {
  const stepSeq = msg.metadata?.stepSequence;
  switch (msg.sourceType) {
    case 'scenario-step':
      return stepSeq ? `Run Scenario · Bước #${stepSeq}` : 'Run Scenario';
    case 'human-review-chat':
      return 'Human Review';
    case 'context-recovery':
      return 'Khôi phục ngữ cảnh';
    default:
      return 'Thủ công';
  }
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
  onSend,
  onCancel,
  onRecoverContext,
  onApplyAsDraft,
  onNotify,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [models, setModels] = useState<WebGatewayModel[]>([]);
  const [defaultModel, setDefaultModel] = useState('ai-studio/gemini-4-hydrogen');
  const [defaultReasoning, setDefaultReasoning] =
    useState<GatewayReasoningLevel>('high');
  const [selectedModel, setSelectedModel] = useState('');
  const [selectedReasoning, setSelectedReasoning] = useState<
    GatewayReasoningLevel | ''
  >('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rawViewIds, setRawViewIds] = useState<Record<string, boolean>>({});
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;
    let active = true;

    void api.getGatewaySettings?.().then((settings) => {
      if (!active || !settings) return;
      if (settings.defaultTextModel) setDefaultModel(settings.defaultTextModel);
      if (settings.defaultReasoning) setDefaultReasoning(settings.defaultReasoning);
    });

    void api
      .listGatewayModels?.()
      .then((items) => {
        if (!active || !Array.isArray(items)) return;
        setModels(items);
      })
      .catch(() => {
        // Bỏ qua khi Gateway chưa sẵn sàng
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setSelectedModel(conversation?.model || '');
    const convReasoning = conversation?.reasoning;
    if (
      convReasoning === 'low' ||
      convReasoning === 'medium' ||
      convReasoning === 'high'
    ) {
      setSelectedReasoning(convReasoning);
    } else {
      setSelectedReasoning('');
    }
  }, [conversation?.conversationUid, conversation?.model, conversation?.reasoning]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, isSending, conversation?.conversationUid]);

  const effectiveExpired = Boolean(
    isExpired || conversation?.status === 'expired',
  );

  const modelOptions = useMemo(() => {
    const known = new Map<string, WebGatewayModel>();
    if (defaultModel) {
      known.set(defaultModel, {
        id: defaultModel,
        displayName: defaultModel,
        provider: null,
        description: null,
      });
    }
    if (conversation?.model && !known.has(conversation.model)) {
      known.set(conversation.model, {
        id: conversation.model,
        displayName: conversation.model,
        provider: null,
        description: null,
      });
    }
    for (const m of models) {
      if (m.id) known.set(m.id, m);
    }
    return Array.from(known.values());
  }, [conversation?.model, defaultModel, models]);

  const handleModelChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setSelectedModel(event.target.value);
    },
    [],
  );

  const handleReasoningChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const val = event.target.value;
      if (val === 'low' || val === 'medium' || val === 'high' || val === '') {
        setSelectedReasoning(val);
      }
    },
    [],
  );

  const handlePromptChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      setPromptInput(event.target.value);
    },
    [],
  );

  const submitCurrentPrompt = useCallback(async () => {
    const clean = promptInput.trim();
    if (!clean || isSending || Boolean(disabledReason)) return;
    setPromptInput('');
    try {
      await onSend({
        prompt: clean,
        model: selectedModel || undefined,
        reasoning: (selectedReasoning || undefined) as
          | GatewayReasoningLevel
          | undefined,
      });
    } catch {
      // Khôi phục lại ô nhập nếu gửi lỗi để user không bị mất câu vừa gõ
      setPromptInput((curr) => (curr ? curr : clean));
    }
  }, [
    disabledReason,
    isSending,
    onSend,
    promptInput,
    selectedModel,
    selectedReasoning,
  ]);

  const handleTextareaKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== 'Enter') return;
      if (event.shiftKey) return;
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      void submitCurrentPrompt();
    },
    [submitCurrentPrompt],
  );

  const handleSendClick = useCallback(() => {
    void submitCurrentPrompt();
  }, [submitCurrentPrompt]);

  const handleCancelClick = useCallback(() => {
    void onCancel();
  }, [onCancel]);

  const handleRecoverClick = useCallback(() => {
    if (!onRecoverContext) return;
    const followUp = promptInput.trim();
    setPromptInput('');
    void onRecoverContext(followUp || undefined);
  }, [onRecoverContext, promptInput]);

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

                {isUser || isRaw ? (
                  <pre className={styles.rawPre}>{msg.content}</pre>
                ) : (
                  <MarkdownContent content={msg.content} />
                )}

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

        {effectiveExpired && (
          <div className={styles.expiredBanner}>
            <div className={styles.expiredTop}>
              <AlertTriangle size={15} />
              <div>
                <strong>Phiên hội thoại trên Gateway đã hết hạn hoặc mất kết nối.</strong>{' '}
                Bạn có thể mở phiên mới tự động nạp lại ngữ cảnh gần nhất để tiếp tục không bị đứt mạch.
              </div>
            </div>
            {onRecoverContext && (
              <div className={styles.expiredActions}>
                <Button
                  type="button"
                  variant="primary"
                  disabled={isSending}
                  onClick={handleRecoverClick}
                >
                  <RefreshCw size={12} />
                  <span>Mở phiên mới kèm ngữ cảnh gần nhất</span>
                </Button>
              </div>
            )}
          </div>
        )}

        {errorMessage && !effectiveExpired && (
          <div className={styles.errorBanner}>
            <AlertTriangle size={14} />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      <div className={styles.composerWrap}>
        <div className={styles.composerControlsRow}>
          <div className={styles.composerSelectors}>
            <select
              className={styles.compactSelect}
              value={selectedModel}
              onChange={handleModelChange}
              aria-label="Chọn Model AI"
              disabled={isSending}
            >
              <option value="">Mặc định ({defaultModel})</option>
              {modelOptions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName || m.id}
                </option>
              ))}
            </select>

            <select
              className={styles.compactSelect}
              value={selectedReasoning}
              onChange={handleReasoningChange}
              aria-label="Chọn mức Reasoning"
              disabled={isSending}
            >
              <option value="">Reasoning: Mặc định ({defaultReasoning})</option>
              <option value="low">Reasoning: Low</option>
              <option value="medium">Reasoning: Medium</option>
              <option value="high">Reasoning: High</option>
            </select>
          </div>

          <span className={styles.composerHint}>
            Enter để gửi · Shift+Enter xuống dòng
          </span>
        </div>

        <div className={styles.composerInputBox}>
          <textarea
            className={styles.composerTextarea}
            value={promptInput}
            onChange={handlePromptChange}
            onKeyDown={handleTextareaKeyDown}
            disabled={isSending || Boolean(disabledReason)}
            placeholder={
              disabledReason ||
              (mode === 'review'
                ? 'Nhắn tiếp để tinh chỉnh kịch bản (vd: rút ngắn phần mở đầu, thêm ví dụ thực tế)...'
                : 'Nhắn với AI trong hội thoại này...')
            }
          />
          <div className={styles.composerActions}>
            <div>
              {disabledReason && (
                <span className={styles.disabledNotice}>
                  <AlertTriangle size={12} />
                  <span>{disabledReason}</span>
                </span>
              )}
            </div>

            {isSending ? (
              <Button type="button" variant="secondary" onClick={handleCancelClick}>
                <Square size={12} fill="currentColor" />
                <span>Hủy</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                disabled={!promptInput.trim() || Boolean(disabledReason)}
                onClick={handleSendClick}
              >
                <Send size={12} />
                <span>Gửi</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
