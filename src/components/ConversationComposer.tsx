import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw, Send, Square } from 'lucide-react';
import type {
  GatewayReasoningLevel,
  ProjectConversation,
  WebGatewayModel,
} from '../types';
import { Button } from './Button';
import styles from './ConversationComposer.module.css';

export interface ConversationComposerProps {
  conversation: ProjectConversation | null;
  mode: 'review' | 'standalone';
  isSending: boolean;
  isExpired?: boolean;
  disabledReason?: string | null;
  compact?: boolean;
  onSend: (params: {
    prompt: string;
    model?: string;
    reasoning?: GatewayReasoningLevel;
  }) => Promise<void> | void;
  onCancel: () => Promise<void> | void;
  onRecoverContext?: (followUpPrompt?: string) => Promise<void> | void;
}

export const ConversationComposer: React.FC<ConversationComposerProps> = ({
  conversation,
  mode,
  isSending,
  isExpired = false,
  disabledReason = null,
  compact = false,
  onSend,
  onCancel,
  onRecoverContext,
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

  return (
    <div className={`${styles.composerWrap} ${compact ? styles.composerCompact : ''}`}>
      {isExpired && (
        <div className={styles.expiredBar}>
          <div className={styles.expiredText}>
            <AlertTriangle size={14} />
            <span>
              Phiên hội thoại trên Gateway đã hết hạn. Mở phiên mới kèm ngữ cảnh gần nhất để nhắn tiếp.
            </span>
          </div>
          {onRecoverContext && (
            <Button
              type="button"
              variant="primary"
              disabled={isSending}
              onClick={handleRecoverClick}
            >
              <RefreshCw size={12} />
              <span>Khôi phục ngữ cảnh</span>
            </Button>
          )}
        </div>
      )}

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
          className={`${styles.composerTextarea} ${
            compact ? styles.composerTextareaCompact : ''
          }`}
          value={promptInput}
          onChange={handlePromptChange}
          onKeyDown={handleTextareaKeyDown}
          disabled={isSending || Boolean(disabledReason)}
          placeholder={
            disabledReason ||
            (mode === 'review'
              ? 'Nhắn tiếp vào hội thoại để AI chỉnh kịch bản (vd: rút gọn, đổi giọng tự nhiên hơn)...'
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
  );
};
