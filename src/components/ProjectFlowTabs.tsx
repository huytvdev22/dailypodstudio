import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  BookmarkPlus,
  Copy,
  Loader2,
  Pencil,
  Save,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import type { ProjectWorkflowState } from '../types';
import {
  MAX_FLOW_TAB_NAME_LENGTH,
  normalizeFlowTabName,
  resolveNextTabFocusIndex,
} from '../utils/flowTabHelpers';
import styles from './ProjectFlowTabs.module.css';

export interface ProjectFlowTabsProps {
  flows: ProjectWorkflowState[];
  activeFlowId: string | null;
  queuePositionByFlowId?: Map<string, number>;
  isDirty: boolean;
  renameRequestToken?: number;
  onSelectFlow: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onDeleteFlow: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onDeleteFlowById?: (flowId: string) => Promise<void> | void;
  onRenameFlow: (flowId: string, nextName: string) => Promise<void> | void;
  onReorderFlows: (flowIds: string[]) => void;
  onSaveActiveFlow?: () => Promise<void> | void;
  onDuplicateFlow?: (flowId: string) => Promise<void> | void;
  onSaveFlowAsTemplate?: (flowId: string) => void;
  trailingAction?: React.ReactNode;
}

interface TabContextMenuState {
  flowId: string;
  x: number;
  y: number;
}

interface DragSession {
  flowId: string;
  startX: number;
  lastClientX: number;
  pointerOffsetInTab: number;
  draggedWidth: number;
  initialOrderIds: string[];
  currentOrderIds: string[];
  hasMoved: boolean;
  currentTranslateX: number;
}

const DRAG_ACTIVATION_THRESHOLD_PX = 5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function escapeAttributeValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/"/g, '\\"');
}

function areArraysEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

const isMacPlatform =
  typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform || navigator.userAgent);

const FLOW_RUN_STATUS_LABELS: Record<string, string> = {
  created: 'Đang khởi tạo',
  running: 'Đang chạy',
  waiting: 'Chờ duyệt (Human Review)',
  cancelling: 'Đang hủy',
  completed: 'Hoàn tất',
  failed: 'Chạy lỗi',
  cancelled: 'Đã hủy',
  'needs-reconciliation': 'Cần đối chiếu',
};

function getFlowRunStatusKind(
  status?: string | null,
): 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | null {
  switch (status) {
    case 'created':
    case 'running':
    case 'cancelling':
      return 'running';
    case 'waiting':
      return 'waiting';
    case 'completed':
      return 'completed';
    case 'failed':
    case 'needs-reconciliation':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

export const ProjectFlowTabs: React.FC<ProjectFlowTabsProps> = ({
  flows,
  activeFlowId,
  queuePositionByFlowId,
  isDirty,
  renameRequestToken = 0,
  onSelectFlow,
  onDeleteFlow,
  onDeleteFlowById,
  onRenameFlow,
  onReorderFlows,
  onSaveActiveFlow,
  onDuplicateFlow,
  onSaveFlowAsTemplate,
  trailingAction,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const renameCommittedRef = useRef(false);
  const lastRenameTokenRef = useRef(renameRequestToken);

  const [draggingFlowId, setDraggingFlowId] = useState<string | null>(null);
  const [dragOrderIds, setDragOrderIds] = useState<string[] | null>(null);
  const [editingFlowId, setEditingFlowId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [contextMenu, setContextMenu] = useState<TabContextMenuState | null>(null);

  const canReorder = flows.length > 1;

  const findTabElement = useCallback((flowId: string): HTMLElement | null => {
    const listEl = listRef.current;
    if (!listEl) return null;
    return listEl.querySelector<HTMLElement>(
      `[data-flow-tab-id="${escapeAttributeValue(flowId)}"]`,
    );
  }, []);

  const syncDraggedTabTransform = useCallback(
    (session: DragSession) => {
      const listEl = listRef.current;
      const draggedEl = findTabElement(session.flowId);
      if (!listEl || !draggedEl) return;

      const listRect = listEl.getBoundingClientRect();
      const desiredLeft = clamp(
        session.lastClientX - session.pointerOffsetInTab,
        listRect.left - 4,
        Math.max(listRect.left - 4, listRect.right - session.draggedWidth + 4),
      );
      const currentLayoutLeft =
        draggedEl.getBoundingClientRect().left - session.currentTranslateX;
      const nextTranslateX = desiredLeft - currentLayoutLeft;
      session.currentTranslateX = nextTranslateX;
      draggedEl.style.transform = `translate3d(${nextTranslateX}px, 0, 0)`;
    },
    [findTabElement],
  );

  useLayoutEffect(() => {
    const session = dragSessionRef.current;
    if (!draggingFlowId || !session?.hasMoved) return;
    syncDraggedTabTransform(session);
  }, [dragOrderIds, draggingFlowId, syncDraggedTabTransform]);

  const clearDragState = useCallback(() => {
    const session = dragSessionRef.current;
    if (session) {
      const draggedEl = findTabElement(session.flowId);
      if (draggedEl) {
        draggedEl.style.transform = '';
      }
    }
    document.body.style.cursor = '';
    dragSessionRef.current = null;
    setDraggingFlowId(null);
    setDragOrderIds(null);
  }, [findTabElement]);

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!dragSessionRef.current) return;
    const handleWindowBlur = () => {
      clearDragState();
    };
    window.addEventListener('blur', handleWindowBlur);
    return () => window.removeEventListener('blur', handleWindowBlur);
  }, [clearDragState, draggingFlowId]);

  // Tự cuộn tab đang chọn vào khung nhìn khi chuyển tab hoặc thêm tab mới
  useEffect(() => {
    if (!activeFlowId) return;
    const tabEl = findTabElement(activeFlowId);
    tabEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeFlowId, findTabElement, flows.length]);

  // Hỗ trợ kích hoạt inline rename từ menu ngoài (ví dụ "Đổi tên Flow hiện tại")
  useEffect(() => {
    if (renameRequestToken === lastRenameTokenRef.current) return;
    lastRenameTokenRef.current = renameRequestToken;
    if (!activeFlowId) return;
    const target = flows.find((item) => item.flowId === activeFlowId);
    if (!target) return;
    renameCommittedRef.current = false;
    setEditingFlowId(target.flowId);
    setEditingName(target.name);
  }, [activeFlowId, flows, renameRequestToken]);

  // Focus & bôi đen tên khi mở ô đổi tên inline
  useEffect(() => {
    if (!editingFlowId) return;
    const inputEl = renameInputRef.current;
    if (!inputEl) return;
    inputEl.focus();
    inputEl.select();
  }, [editingFlowId]);

  const cancelInlineRename = useCallback(() => {
    renameCommittedRef.current = true;
    setEditingFlowId(null);
    setEditingName('');
  }, []);

  const commitInlineRename = useCallback(async () => {
    if (!editingFlowId || renameCommittedRef.current) return;
    renameCommittedRef.current = true;
    const targetId = editingFlowId;
    const targetFlow = flows.find((item) => item.flowId === targetId);
    const nextName = normalizeFlowTabName(
      editingName,
      targetFlow?.name || '',
    );
    setEditingFlowId(null);
    setEditingName('');

    if (nextName) {
      await onRenameFlow(targetId, nextName);
    }
  }, [editingFlowId, editingName, flows, onRenameFlow]);

  const handleTabDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const flowId = event.currentTarget.dataset.flowId;
      if (!flowId) return;
      const target = flows.find((item) => item.flowId === flowId);
      if (!target) return;
      renameCommittedRef.current = false;
      setEditingFlowId(target.flowId);
      setEditingName(target.name);
    },
    [flows],
  );

  const handleRenameInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setEditingName(event.target.value);
    },
    [],
  );

  const handleRenameInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        void commitInlineRename();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        cancelInlineRename();
      }
    },
    [cancelInlineRename, commitInlineRename],
  );

  const handleRenameInputBlur = useCallback(() => {
    void commitInlineRename();
  }, [commitInlineRename]);

  const startInlineRenameById = useCallback(
    (flowId: string) => {
      const target = flows.find((item) => item.flowId === flowId);
      if (!target) return;
      renameCommittedRef.current = false;
      setEditingFlowId(target.flowId);
      setEditingName(target.name);
    },
    [flows],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  useEffect(() => {
    if (!contextMenu) return undefined;

    const handlePointerDownOutside = (event: PointerEvent | MouseEvent) => {
      const targetNode = event.target as Node | null;
      if (
        contextMenuRef.current &&
        targetNode &&
        contextMenuRef.current.contains(targetNode)
      ) {
        return;
      }
      setContextMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setContextMenu(null);
      }
    };
    const handleWindowBlur = () => {
      setContextMenu(null);
    };
    const listEl = listRef.current;

    document.addEventListener('pointerdown', handlePointerDownOutside, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', handleWindowBlur);
    listEl?.addEventListener('scroll', handleWindowBlur, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', handleWindowBlur);
      listEl?.removeEventListener('scroll', handleWindowBlur);
    };
  }, [contextMenu]);

  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return;
    const menuEl = contextMenuRef.current;
    const rect = menuEl.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - rect.height - 8);
    const clampedX = Math.min(Math.max(8, contextMenu.x), maxX);
    const clampedY = Math.min(Math.max(8, contextMenu.y), maxY);
    if (clampedX !== contextMenu.x || clampedY !== contextMenu.y) {
      menuEl.style.left = `${clampedX}px`;
      menuEl.style.top = `${clampedY}px`;
    }
  }, [contextMenu]);

  const handleTabContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const flowId = event.currentTarget.dataset.flowTabId;
      if (!flowId || editingFlowId === flowId) return;
      setContextMenu({
        flowId,
        x: event.clientX,
        y: event.clientY,
      });
    },
    [editingFlowId],
  );

  const handleContextMenuAction = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const action = event.currentTarget.dataset.menuAction;
      const targetFlowId = contextMenu?.flowId;
      closeContextMenu();
      if (!action || !targetFlowId) return;

      if (action === 'save') {
        void onSaveActiveFlow?.();
      } else if (action === 'rename') {
        startInlineRenameById(targetFlowId);
      } else if (action === 'duplicate') {
        void onDuplicateFlow?.(targetFlowId);
      } else if (action === 'save-as-template') {
        onSaveFlowAsTemplate?.(targetFlowId);
      } else if (action === 'delete') {
        void onDeleteFlowById?.(targetFlowId);
      }
    },
    [
      closeContextMenu,
      contextMenu,
      onDeleteFlowById,
      onDuplicateFlow,
      onSaveActiveFlow,
      onSaveFlowAsTemplate,
      startInlineRenameById,
    ],
  );

  const handleTabKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      const listEl = listRef.current;
      if (!listEl) return;
      const tabButtons = Array.from(
        listEl.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      );
      const currentIndex = tabButtons.indexOf(event.currentTarget);
      const nextIndex = resolveNextTabFocusIndex(
        currentIndex,
        tabButtons.length,
        event.key,
      );
      if (nextIndex === null) return;
      event.preventDefault();
      const nextTab = tabButtons[nextIndex];
      nextTab?.focus();
      nextTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    [],
  );

  const handleTabPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !canReorder) return;
      const targetEl = event.target as HTMLElement | null;
      if (
        targetEl?.closest('[data-tab-close="true"]') ||
        targetEl?.closest('input')
      ) {
        return;
      }

      const flowId = event.currentTarget.dataset.flowTabId;
      if (!flowId || flowId === editingFlowId) return;

      const tabRect = event.currentTarget.getBoundingClientRect();
      const initialOrderIds = flows.map((item) => item.flowId);

      dragSessionRef.current = {
        flowId,
        startX: event.clientX,
        lastClientX: event.clientX,
        pointerOffsetInTab: event.clientX - tabRect.left,
        draggedWidth: tabRect.width,
        initialOrderIds,
        currentOrderIds: initialOrderIds,
        hasMoved: false,
        currentTranslateX: 0,
      };

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const session = dragSessionRef.current;
        if (!session) return;

        session.lastClientX = moveEvent.clientX;
        const deltaX = moveEvent.clientX - session.startX;

        if (!session.hasMoved) {
          if (Math.abs(deltaX) < DRAG_ACTIVATION_THRESHOLD_PX) return;
          session.hasMoved = true;
          suppressClickRef.current = true;
          document.body.style.cursor = 'grabbing';
          setDraggingFlowId(session.flowId);
          setDragOrderIds(session.currentOrderIds);
        }

        const listEl = listRef.current;
        if (!listEl) return;

        const listRect = listEl.getBoundingClientRect();
        if (listEl.scrollWidth > listEl.clientWidth) {
          if (moveEvent.clientX < listRect.left + 28) {
            listEl.scrollLeft -= 10;
          } else if (moveEvent.clientX > listRect.right - 28) {
            listEl.scrollLeft += 10;
          }
        }

        syncDraggedTabTransform(session);

        const desiredLeft = clamp(
          moveEvent.clientX - session.pointerOffsetInTab,
          listRect.left - 4,
          Math.max(listRect.left - 4, listRect.right - session.draggedWidth + 4),
        );
        const visualCenter = desiredLeft + session.draggedWidth / 2;

        const order = session.currentOrderIds;
        const currentIndex = order.indexOf(session.flowId);
        if (currentIndex === -1) return;

        if (currentIndex < order.length - 1) {
          const rightId = order[currentIndex + 1];
          const rightEl = findTabElement(rightId);
          if (rightEl) {
            const rightRect = rightEl.getBoundingClientRect();
            const rightCenter = rightRect.left + rightRect.width / 2;
            if (visualCenter > rightCenter) {
              const nextOrder = [...order];
              nextOrder[currentIndex] = rightId;
              nextOrder[currentIndex + 1] = session.flowId;
              session.currentOrderIds = nextOrder;
              setDragOrderIds(nextOrder);
              return;
            }
          }
        }

        if (currentIndex > 0) {
          const leftId = order[currentIndex - 1];
          const leftEl = findTabElement(leftId);
          if (leftEl) {
            const leftRect = leftEl.getBoundingClientRect();
            const leftCenter = leftRect.left + leftRect.width / 2;
            if (visualCenter < leftCenter) {
              const nextOrder = [...order];
              nextOrder[currentIndex] = leftId;
              nextOrder[currentIndex - 1] = session.flowId;
              session.currentOrderIds = nextOrder;
              setDragOrderIds(nextOrder);
            }
          }
        }
      };

      const finishDrag = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);

        const session = dragSessionRef.current;
        const didMove = Boolean(session?.hasMoved);
        const finalOrder = session?.currentOrderIds || [];
        const initialOrder = session?.initialOrderIds || [];

        clearDragState();

        if (didMove) {
          if (suppressTimerRef.current !== null) {
            window.clearTimeout(suppressTimerRef.current);
          }
          suppressTimerRef.current = window.setTimeout(() => {
            suppressClickRef.current = false;
            suppressTimerRef.current = null;
          }, 0);

          if (!areArraysEqual(finalOrder, initialOrder)) {
            onReorderFlows(finalOrder);
          }
        }
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
    },
    [
      canReorder,
      clearDragState,
      editingFlowId,
      findTabElement,
      flows,
      onReorderFlows,
      syncDraggedTabTransform,
    ],
  );

  const handleListClickCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!suppressClickRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClickRef.current = false;
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
    },
    [],
  );

  const displayedFlows = useMemo(() => {
    if (!dragOrderIds) return flows;
    const byId = new Map(flows.map((item) => [item.flowId, item]));
    const ordered = dragOrderIds
      .map((flowId) => byId.get(flowId))
      .filter((item): item is ProjectWorkflowState => Boolean(item));
    if (ordered.length === flows.length) return ordered;
    const seen = new Set(ordered.map((item) => item.flowId));
    return [...ordered, ...flows.filter((item) => !seen.has(item.flowId))];
  }, [dragOrderIds, flows]);

  return (
    <div className={styles.tabsCluster}>
      <div
        ref={listRef}
        className={styles.tabsList}
        role="tablist"
        aria-label="Danh sách Flow trong dự án"
        onClickCapture={handleListClickCapture}
      >
        {displayedFlows.map((item) => {
          const isActive = item.flowId === activeFlowId;
          const isDragging = item.flowId === draggingFlowId;
          const isEditing = item.flowId === editingFlowId;
          const statusKind = getFlowRunStatusKind(item.latestRunStatus);
          const statusLabel = item.latestRunStatus
            ? FLOW_RUN_STATUS_LABELS[item.latestRunStatus] || item.latestRunStatus
            : null;
          const baseTooltip = canReorder
            ? `${item.name} (double-click để đổi tên · kéo để sắp xếp)`
            : `${item.name} (double-click để đổi tên)`;
          const tabTooltip = statusLabel
            ? `${statusLabel} · ${baseTooltip}`
            : baseTooltip;
          return (
            <div
              key={item.flowId}
              data-flow-tab-id={item.flowId}
              data-active={isActive ? 'true' : undefined}
              data-run-status={statusKind || undefined}
              onPointerDown={handleTabPointerDown}
              onContextMenu={handleTabContextMenu}
              className={`${styles.tabItem} ${
                canReorder && !isEditing ? styles.tabItemReorderable : ''
              } ${isDragging ? styles.tabItemDragging : ''}`}
            >
              {isEditing ? (
                <div className={styles.inlineRenameWrap}>
                  <Workflow
                    size={13}
                    strokeWidth={1.9}
                    className={styles.tabIcon}
                    aria-hidden="true"
                  />
                  <input
                    ref={renameInputRef}
                    type="text"
                    className={styles.inlineRenameInput}
                    value={editingName}
                    maxLength={MAX_FLOW_TAB_NAME_LENGTH}
                    aria-label="Đổi tên Flow"
                    onChange={handleRenameInputChange}
                    onKeyDown={handleRenameInputKeyDown}
                    onBlur={handleRenameInputBlur}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  data-flow-id={item.flowId}
                  onClick={onSelectFlow}
                  onDoubleClick={handleTabDoubleClick}
                  onKeyDown={handleTabKeyDown}
                  className={styles.tabTrigger}
                  title={tabTooltip}
                >
                  <span className={styles.tabIconWrap} aria-hidden="true">
                    {statusKind === 'running' ? (
                      <Loader2
                        size={13}
                        strokeWidth={2.1}
                        className={styles.tabStatusSpinner}
                      />
                    ) : (
                      <>
                        <Workflow
                          size={13}
                          strokeWidth={1.9}
                          className={styles.tabIcon}
                        />
                        {statusKind && (
                          <span
                            className={`${styles.tabStatusDot} ${
                              statusKind === 'waiting'
                                ? styles.tabStatusDotWaiting
                                : statusKind === 'completed'
                                  ? styles.tabStatusDotCompleted
                                  : statusKind === 'failed'
                                    ? styles.tabStatusDotFailed
                                    : styles.tabStatusDotCancelled
                            }`}
                          />
                        )}
                      </>
                    )}
                  </span>
                  <span className={styles.tabLabel}>{item.name}</span>
                  {queuePositionByFlowId?.has(item.flowId) && (
                    <span
                      className={styles.queuePositionPill}
                      title={`Đang xếp hàng vị trí #${queuePositionByFlowId.get(item.flowId)}`}
                    >
                      #{queuePositionByFlowId.get(item.flowId)}
                    </span>
                  )}
                  {isActive && isDirty && (
                    <span
                      className={styles.dirtyDot}
                      title="Có thay đổi chưa lưu"
                      aria-label="Có thay đổi chưa lưu"
                    />
                  )}
                </button>
              )}

              {canReorder && !isEditing && (
                <button
                  type="button"
                  data-flow-id={item.flowId}
                  data-tab-close="true"
                  onClick={onDeleteFlow}
                  className={styles.tabCloseBtn}
                  title={`Xoá Flow "${item.name}"`}
                  aria-label={`Xoá Flow ${item.name}`}
                >
                  <X size={11} strokeWidth={2.1} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {trailingAction}

      {contextMenu &&
        (() => {
          const targetFlow = flows.find(
            (item) => item.flowId === contextMenu.flowId,
          );
          if (!targetFlow || typeof document === 'undefined') return null;
          const isTargetActive = targetFlow.flowId === activeFlowId;
          const canDeleteTarget = canReorder;

          return createPortal(
            <div
              ref={contextMenuRef}
              role="menu"
              aria-label={`Tùy chọn cho Flow ${targetFlow.name}`}
              className={styles.contextMenu}
              style={{ left: contextMenu.x, top: contextMenu.y }}
            >
              <div className={styles.contextMenuHeader} title={targetFlow.name}>
                <Workflow size={12} strokeWidth={2} aria-hidden="true" />
                <span>{targetFlow.name}</span>
              </div>

              {onSaveActiveFlow && isTargetActive && (
                <button
                  type="button"
                  role="menuitem"
                  data-menu-action="save"
                  className={styles.contextMenuItem}
                  onClick={handleContextMenuAction}
                >
                  <Save size={13} strokeWidth={1.9} aria-hidden="true" />
                  <span className={styles.contextMenuItemLabel}>
                    {isDirty ? 'Lưu thay đổi' : 'Lưu Flow'}
                  </span>
                  <span className={styles.contextMenuShortcut}>
                    {isMacPlatform ? '⌘S' : 'Ctrl+S'}
                  </span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                data-menu-action="rename"
                className={styles.contextMenuItem}
                onClick={handleContextMenuAction}
              >
                <Pencil size={13} strokeWidth={1.9} aria-hidden="true" />
                <span className={styles.contextMenuItemLabel}>Đổi tên Flow</span>
              </button>

              {onDuplicateFlow && (
                <button
                  type="button"
                  role="menuitem"
                  data-menu-action="duplicate"
                  className={styles.contextMenuItem}
                  onClick={handleContextMenuAction}
                >
                  <Copy size={13} strokeWidth={1.9} aria-hidden="true" />
                  <span className={styles.contextMenuItemLabel}>
                    Nhân bản Flow
                  </span>
                </button>
              )}

              {onSaveFlowAsTemplate && (
                <button
                  type="button"
                  role="menuitem"
                  data-menu-action="save-as-template"
                  className={styles.contextMenuItem}
                  onClick={handleContextMenuAction}
                >
                  <BookmarkPlus size={13} strokeWidth={1.9} aria-hidden="true" />
                  <span className={styles.contextMenuItemLabel}>
                    Lưu thành Flow mẫu mới...
                  </span>
                </button>
              )}

              {onDeleteFlowById && (
                <>
                  <hr className={styles.contextMenuSeparator} />
                  <button
                    type="button"
                    role="menuitem"
                    data-menu-action="delete"
                    disabled={!canDeleteTarget}
                    className={`${styles.contextMenuItem} ${styles.contextMenuItemDanger}`}
                    onClick={handleContextMenuAction}
                    title={
                      canDeleteTarget
                        ? `Xóa Flow "${targetFlow.name}"`
                        : 'Không thể xóa Flow duy nhất của dự án'
                    }
                  >
                    <Trash2 size={13} strokeWidth={1.9} aria-hidden="true" />
                    <span className={styles.contextMenuItemLabel}>Xóa Flow</span>
                  </button>
                </>
              )}
            </div>,
            document.body,
          );
        })()}
    </div>
  );
};
