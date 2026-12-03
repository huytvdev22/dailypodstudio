import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConversationDetail,
  GatewayReasoningLevel,
  ProjectConversation,
  ProjectData,
  WebGatewaySettings,
} from '../types';
import { resolveUiProjectTextConfig } from '../utils/projectTextModel';
import { Button } from '../components/Button';
import { ConversationThread } from '../components/ConversationThread';
import styles from './ConversationsSurface.module.css';

export interface ConversationsSurfaceProps {
  project: ProjectData;
  onNotify: (
    msg: string,
    opts?: { variant?: 'info' | 'success' | 'warning' | 'error' },
  ) => void;
}

function getKindLabel(kind: string): string {
  switch (kind) {
    case 'standard':
      return 'Run Scenario';
    case 'batch':
      return 'Batch / ForEach';
    default:
      return 'Thủ công';
  }
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '';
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

function shortenKey(key: string | null): string {
  if (!key) return '';
  return key.length > 18 ? `${key.slice(0, 8)}…${key.slice(-6)}` : key;
}

export const ConversationsSurface: React.FC<ConversationsSurfaceProps> = ({
  project,
  onNotify,
}) => {
  const [conversations, setConversations] = useState<ProjectConversation[]>([]);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [batchExpanded, setBatchExpanded] = useState(false);
  const [sendingUid, setSendingUid] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);

  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSetPrimary, setNewSetPrimary] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [gatewaySettings, setGatewaySettings] =
    useState<WebGatewaySettings | null>(null);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.getGatewaySettings) return undefined;
    let active = true;
    void api
      .getGatewaySettings()
      .then((settings) => {
        if (active && settings) setGatewaySettings(settings);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const projectTextConfig = useMemo(
    () => resolveUiProjectTextConfig(project, gatewaySettings),
    [gatewaySettings, project],
  );

  const loadList = useCallback(
    async (preferredUid?: string | null) => {
      const api = window.podcastStudioApi;
      if (!api?.listConversations) return;
      try {
        const list = await api.listConversations({
          projectId: project.id,
          includeBatch: true,
        });
        const items = Array.isArray(list) ? list : [];
        setConversations(items);

        setSelectedUid((curr) => {
          const target = preferredUid !== undefined ? preferredUid : curr;
          if (target && items.some((c) => c.conversationUid === target)) {
            return target;
          }
          const primary = items.find((c) => c.isPrimary);
          return primary?.conversationUid || items[0]?.conversationUid || null;
        });
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Không thể tải danh sách hội thoại.',
          { variant: 'error' },
        );
      }
    },
    [onNotify, project.id],
  );

  const loadDetail = useCallback(
    async (uid: string | null) => {
      const api = window.podcastStudioApi;
      if (!api?.getConversation || !uid) {
        setDetail(null);
        return;
      }
      try {
        const next = await api.getConversation({
          projectId: project.id,
          conversationUid: uid,
        });
        setDetail(next);
        if (next?.conversation?.isBusy) {
          setSendingUid(uid);
        }
      } catch {
        setDetail(null);
      }
    },
    [project.id],
  );

  useEffect(() => {
    setSelectedUid(null);
    setDetail(null);
    setChatError(null);
    setConfirmingDelete(false);
    setRenaming(false);
    void loadList(null);
  }, [loadList, project.id]);

  useEffect(() => {
    setChatError(null);
    setConfirmingDelete(false);
    setRenaming(false);
    void loadDetail(selectedUid);
  }, [loadDetail, selectedUid]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.onDomainEvent) return;

    const unsubscribe = api.onDomainEvent((event) => {
      if (event.projectId && event.projectId !== project.id) return;
      if (
        event.type === 'conversation.updated' ||
        event.type === 'conversation.deleted'
      ) {
        void loadList();
        if (selectedUid && event.entityId === selectedUid) {
          if (event.type === 'conversation.deleted') {
            setDetail(null);
          } else {
            void loadDetail(selectedUid);
          }
        }
      } else if (event.type === 'conversation.turn.started') {
        if (event.entityId) setSendingUid(event.entityId);
      } else if (event.type === 'conversation.turn.finished') {
        setSendingUid((curr) => (curr === event.entityId ? null : curr));
      }
    });

    return () => unsubscribe();
  }, [loadDetail, loadList, project.id, selectedUid]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const hay = `${c.title} ${c.gatewayConversationKey || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [conversations, searchQuery]);

  const primaryConversation = useMemo(
    () => filteredConversations.find((c) => c.isPrimary) || null,
    [filteredConversations],
  );

  const mainConversations = useMemo(
    () =>
      filteredConversations.filter(
        (c) => !c.isPrimary && c.kind !== 'batch',
      ),
    [filteredConversations],
  );

  const batchConversations = useMemo(
    () =>
      filteredConversations.filter(
        (c) => !c.isPrimary && c.kind === 'batch',
      ),
    [filteredConversations],
  );

  const hasAnyPrimary = useMemo(
    () => conversations.some((c) => c.isPrimary),
    [conversations],
  );

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleSelectItem = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const uid = event.currentTarget.dataset.conversationUid;
      if (uid) setSelectedUid(uid);
    },
    [],
  );

  const handleToggleBatchSection = useCallback(() => {
    setBatchExpanded((prev) => !prev);
  }, []);

  const handleOpenCreateModal = useCallback(() => {
    setNewTitle('');
    setNewSetPrimary(!hasAnyPrimary);
    setCreateModalOpen(true);
  }, [hasAnyPrimary]);

  const handleCloseCreateModal = useCallback(() => {
    setCreateModalOpen(false);
  }, []);

  const handleNewTitleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setNewTitle(event.target.value);
    },
    [],
  );

  const handleNewSetPrimaryChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setNewSetPrimary(event.target.checked);
    },
    [],
  );

  const handleConfirmCreate = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const api = window.podcastStudioApi;
      if (!api?.createConversation) return;
      try {
        const created = await api.createConversation({
          projectId: project.id,
          title: newTitle.trim() || 'Hội thoại mới',
          setPrimary: newSetPrimary,
          kind: 'manual',
        });
        setCreateModalOpen(false);
        await loadList(created.conversationUid);
        onNotify('Đã tạo hội thoại mới.', { variant: 'success' });
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Không thể tạo hội thoại mới.',
          { variant: 'error' },
        );
      }
    },
    [loadList, newSetPrimary, newTitle, onNotify, project.id],
  );

  const activeConv = detail?.conversation || null;

  const handleSetPrimary = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.setPrimaryConversation || !activeConv) return;
    try {
      await api.setPrimaryConversation({
        projectId: project.id,
        conversationUid: activeConv.conversationUid,
        expectedRevision: activeConv.revision,
      });
      await loadList(activeConv.conversationUid);
      await loadDetail(activeConv.conversationUid);
      onNotify(`Đã đặt "${activeConv.title}" làm Primary Conversation.`, {
        variant: 'success',
      });
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể đặt làm Primary.',
        { variant: 'error' },
      );
    }
  }, [activeConv, loadDetail, loadList, onNotify, project.id]);

  const handleStartRename = useCallback(() => {
    if (!activeConv) return;
    setRenameDraft(activeConv.title);
    setRenaming(true);
  }, [activeConv]);

  const handleCancelRename = useCallback(() => {
    setRenaming(false);
  }, []);

  const handleRenameInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setRenameDraft(event.target.value);
    },
    [],
  );

  const handleSaveRename = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const api = window.podcastStudioApi;
      if (!api?.renameConversation || !activeConv) return;
      const clean = renameDraft.trim();
      if (!clean) return;
      try {
        await api.renameConversation({
          projectId: project.id,
          conversationUid: activeConv.conversationUid,
          title: clean,
          expectedRevision: activeConv.revision,
        });
        setRenaming(false);
        await loadList(activeConv.conversationUid);
        await loadDetail(activeConv.conversationUid);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Không thể đổi tên hội thoại.',
          { variant: 'error' },
        );
      }
    },
    [activeConv, loadDetail, loadList, onNotify, project.id, renameDraft],
  );

  const handleRequestDelete = useCallback(() => {
    setConfirmingDelete(true);
  }, []);

  const handleCancelDelete = useCallback(() => {
    setConfirmingDelete(false);
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.deleteConversation || !activeConv) return;
    try {
      await api.deleteConversation({
        projectId: project.id,
        conversationUid: activeConv.conversationUid,
      });
      setConfirmingDelete(false);
      await loadList(null);
      onNotify('Đã xóa hội thoại khỏi danh sách.', { variant: 'info' });
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể xóa hội thoại.',
        { variant: 'error' },
      );
    }
  }, [activeConv, loadList, onNotify, project.id]);

  const handleCopyKey = useCallback(() => {
    if (!activeConv?.gatewayConversationKey) return;
    void navigator.clipboard.writeText(activeConv.gatewayConversationKey);
    setCopiedKey(true);
    onNotify('Đã sao chép conversationKey.', { variant: 'info' });
    window.setTimeout(() => setCopiedKey(false), 1500);
  }, [activeConv?.gatewayConversationKey, onNotify]);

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
      if (!api?.sendConversationMessage || !activeConv) return;
      setSendingUid(activeConv.conversationUid);
      setChatError(null);
      try {
        const res = await api.sendConversationMessage({
          projectId: project.id,
          conversationUid: activeConv.conversationUid,
          prompt,
          model,
          reasoning,
          sourceType: 'manual-chat',
        });
        setDetail(res);
        await loadList(activeConv.conversationUid);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('đã bị hủy') && !msg.includes('GATEWAY_ABORTED')) {
          setChatError(msg);
          if (!msg.includes('CONVERSATION_EXPIRED') && !msg.includes('hết hạn')) {
            onNotify(msg, { variant: 'error' });
          }
        }
        await loadDetail(activeConv.conversationUid);
        throw err;
      } finally {
        setSendingUid((curr) =>
          curr === activeConv.conversationUid ? null : curr,
        );
      }
    },
    [activeConv, loadDetail, loadList, onNotify, project.id],
  );

  const handleCancelSend = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.cancelConversationMessage || !activeConv) return;
    await api.cancelConversationMessage({
      projectId: project.id,
      conversationUid: activeConv.conversationUid,
    });
    setSendingUid(null);
  }, [activeConv, project.id]);

  const handleRecoverContext = useCallback(
    async (followUpPrompt?: string) => {
      const api = window.podcastStudioApi;
      if (!api?.recoverConversationContext || !activeConv) return;
      setSendingUid(activeConv.conversationUid);
      setChatError(null);
      try {
        const res = await api.recoverConversationContext({
          projectId: project.id,
          conversationUid: activeConv.conversationUid,
          followUpPrompt,
          sourceType: 'manual-chat',
        });
        setDetail(res);
        await loadList(activeConv.conversationUid);
        onNotify('Đã mở phiên mới kèm ngữ cảnh gần nhất.', {
          variant: 'success',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setChatError(msg);
        onNotify(msg, { variant: 'error' });
      } finally {
        setSendingUid(null);
      }
    },
    [activeConv, loadList, onNotify, project.id],
  );

  const renderConversationItem = (conv: ProjectConversation) => {
    const isSelected = conv.conversationUid === selectedUid;
    const isBusy = Boolean(conv.isBusy || sendingUid === conv.conversationUid);
    const itemClasses = [
      styles.convItem,
      conv.isPrimary ? styles.convItemPrimary : '',
      isSelected
        ? conv.isPrimary
          ? styles.convItemPrimarySelected
          : styles.convItemSelected
        : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        key={conv.conversationUid}
        type="button"
        data-conversation-uid={conv.conversationUid}
        onClick={handleSelectItem}
        className={itemClasses}
      >
        <div className={styles.convItemTop}>
          {conv.isPrimary && (
            <Star
              size={12}
              fill="currentColor"
              className={styles.primaryStarIcon}
            />
          )}
          <span className={styles.convItemTitle} title={conv.title}>
            {conv.title}
          </span>
        </div>

        <div className={styles.convItemMeta}>
          <span className={styles.convItemLeftMeta}>
            <span>{getKindLabel(conv.kind)}</span>
            <span>·</span>
            <span>{conv.messageCount ?? 0} tin</span>
            {conv.status === 'expired' && (
              <span className={styles.expiredTag}>Hết hạn</span>
            )}
            {isBusy && <span className={styles.busyTag}>Đang trả lời</span>}
          </span>
          <span>{formatShortTime(conv.lastMessageAt || conv.updatedAt)}</span>
        </div>
      </button>
    );
  };

  return (
    <div className={styles.page}>
      <aside className={styles.listPane}>
        <div className={styles.listHeader}>
          <div className={styles.listHeaderTop}>
            <span className={styles.listTitle}>Hội thoại dự án</span>
            <Button
              type="button"
              variant="primary"
              onClick={handleOpenCreateModal}
            >
              <Plus size={13} />
              <span>Mới</span>
            </Button>
          </div>

          <div className={styles.searchBox}>
            <Search size={13} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              value={searchQuery}
              onChange={handleSearchChange}
              placeholder="Tìm tên hoặc conversationKey..."
            />
          </div>
        </div>

        <div className={styles.listScroll}>
          <div className={styles.sectionBlock}>
            <div className={styles.sectionLabel}>
              <span>Primary Conversation</span>
            </div>
            {primaryConversation ? (
              renderConversationItem(primaryConversation)
            ) : (
              <div className={styles.primaryEmptyHint}>
                Chưa có Primary Conversation. Tick &ldquo;Dùng Primary của Project&rdquo; khi chạy Flow hoặc chọn một hội thoại bên dưới để đặt làm Primary.
              </div>
            )}
          </div>

          <div className={styles.sectionBlock}>
            <div className={styles.sectionLabel}>
              <span>Hội thoại chính ({mainConversations.length})</span>
            </div>
            {mainConversations.length === 0 ? (
              <div className={styles.emptyListHint}>
                Chưa có hội thoại lẻ hoặc chat thủ công nào.
              </div>
            ) : (
              mainConversations.map(renderConversationItem)
            )}
          </div>

          {batchConversations.length > 0 && (
            <div className={styles.sectionBlock}>
              <button
                type="button"
                className={styles.collapseToggle}
                aria-expanded={batchExpanded}
                onClick={handleToggleBatchSection}
              >
                <span className={styles.collapseToggleLeft}>
                  {batchExpanded ? (
                    <ChevronDown size={13} />
                  ) : (
                    <ChevronRight size={13} />
                  )}
                  <span>Phiên lặp / Batch ({batchConversations.length})</span>
                </span>
              </button>

              {batchExpanded && batchConversations.map(renderConversationItem)}
            </div>
          )}
        </div>
      </aside>

      <section className={styles.detailPane}>
        {activeConv ? (
          <>
            <header className={styles.detailHeader}>
              <div className={styles.detailTitleArea}>
                <div className={styles.detailTitleRow}>
                  {renaming ? (
                    <form
                      className={styles.renameForm}
                      onSubmit={handleSaveRename}
                    >
                      <input
                        type="text"
                        className={styles.renameInput}
                        value={renameDraft}
                        onChange={handleRenameInputChange}
                        autoFocus
                      />
                      <Button type="submit" variant="primary">
                        Lưu
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleCancelRename}
                      >
                        Hủy
                      </Button>
                    </form>
                  ) : (
                    <>
                      <span className={styles.detailTitle} title={activeConv.title}>
                        {activeConv.title}
                      </span>
                      {activeConv.isPrimary && (
                        <span className={styles.primaryBadge}>
                          <Star size={11} fill="currentColor" />
                          <span>Primary</span>
                        </span>
                      )}
                      <button
                        type="button"
                        className="dps-icon-button"
                        onClick={handleStartRename}
                        title="Đổi tên hội thoại"
                      >
                        <Pencil size={13} />
                      </button>
                    </>
                  )}
                </div>

                <div className={styles.detailSubRow}>
                  <span>{getKindLabel(activeConv.kind)}</span>
                  <span>·</span>
                  <span>{detail?.messages.length || 0} tin nhắn</span>
                  {activeConv.gatewayConversationKey && (
                    <>
                      <span>·</span>
                      <button
                        type="button"
                        className={styles.keyChip}
                        onClick={handleCopyKey}
                        title={`Sao chép key: ${activeConv.gatewayConversationKey}`}
                      >
                        {copiedKey ? <Check size={10} /> : <Copy size={10} />}
                        <span>{shortenKey(activeConv.gatewayConversationKey)}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className={styles.detailActions}>
                {!activeConv.isPrimary && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleSetPrimary}
                  >
                    <Star size={13} />
                    <span>Đặt làm Primary</span>
                  </Button>
                )}

                {confirmingDelete ? (
                  <>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={handleConfirmDelete}
                    >
                      Xác nhận xóa
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleCancelDelete}
                    >
                      <X size={13} />
                    </Button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="dps-icon-button"
                    onClick={handleRequestDelete}
                    title="Xóa hội thoại"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </header>

            <ConversationThread
              conversation={activeConv}
              messages={detail?.messages || []}
              mode="standalone"
              isSending={Boolean(
                activeConv.isBusy || sendingUid === activeConv.conversationUid,
              )}
              isExpired={activeConv.status === 'expired'}
              errorMessage={chatError}
              projectTextProvider={projectTextConfig.textProvider}
              projectTextModel={projectTextConfig.textModel}
              projectTextReasoning={projectTextConfig.textReasoning}
              onSend={handleSendMessage}
              onCancel={handleCancelSend}
              onRecoverContext={handleRecoverContext}
              onNotify={onNotify}
            />
          </>
        ) : (
          <div className={styles.emptyDetailState}>
            <span className={styles.emptyDetailIcon}>
              <MessageSquare size={20} />
            </span>
            <div className={styles.emptyDetailTitle}>
              Quản lý Hội thoại của {project.name}
            </div>
            <div className={styles.emptyDetailDesc}>
              Tạo hội thoại mới để trao đổi trực tiếp với AI, hoặc chạy một Flow có bước Run Scenario — toàn bộ lịch sử và phiên Primary sẽ hiển thị tại đây.
            </div>
            <Button
              type="button"
              variant="primary"
              onClick={handleOpenCreateModal}
            >
              <Plus size={14} />
              <span>Tạo hội thoại mới</span>
            </Button>
          </div>
        )}
      </section>

      {createModalOpen && (
        <div className={styles.modalBackdrop}>
          <form className={styles.modalCard} onSubmit={handleConfirmCreate}>
            <div className={styles.modalTitle}>Tạo hội thoại mới</div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Tên hội thoại</label>
              <input
                type="text"
                className="dps-input"
                value={newTitle}
                onChange={handleNewTitleChange}
                placeholder="Ví dụ: Kịch bản tập 12 - Thói quen buổi sáng"
                autoFocus
              />
            </div>

            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={newSetPrimary}
                onChange={handleNewSetPrimaryChange}
              />
              <span>Đặt làm Primary Conversation của Project</span>
            </label>

            <div className={styles.modalActions}>
              <Button
                type="button"
                variant="secondary"
                onClick={handleCloseCreateModal}
              >
                Hủy
              </Button>
              <Button type="submit" variant="primary">
                Tạo hội thoại
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
