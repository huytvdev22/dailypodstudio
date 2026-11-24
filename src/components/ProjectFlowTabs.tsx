import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Workflow, X } from 'lucide-react';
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
  isDirty: boolean;
  renameRequestToken?: number;
  onSelectFlow: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onDeleteFlow: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onRenameFlow: (flowId: string, nextName: string) => Promise<void> | void;
  onReorderFlows: (flowIds: string[]) => void;
  trailingAction?: React.ReactNode;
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

export const ProjectFlowTabs: React.FC<ProjectFlowTabsProps> = ({
  flows,
  activeFlowId,
  isDirty,
  renameRequestToken = 0,
  onSelectFlow,
  onDeleteFlow,
  onRenameFlow,
  onReorderFlows,
  trailingAction,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const renameCommittedRef = useRef(false);
  const lastRenameTokenRef = useRef(renameRequestToken);

  const [draggingFlowId, setDraggingFlowId] = useState<string | null>(null);
  const [dragOrderIds, setDragOrderIds] = useState<string[] | null>(null);
  const [editingFlowId, setEditingFlowId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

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
          return (
            <div
              key={item.flowId}
              data-flow-tab-id={item.flowId}
              data-active={isActive ? 'true' : undefined}
              onPointerDown={handleTabPointerDown}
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
                  title={
                    canReorder
                      ? `${item.name} (double-click để đổi tên · kéo để sắp xếp)`
                      : `${item.name} (double-click để đổi tên)`
                  }
                >
                  <Workflow
                    size={13}
                    strokeWidth={1.9}
                    className={styles.tabIcon}
                    aria-hidden="true"
                  />
                  <span className={styles.tabLabel}>{item.name}</span>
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
    </div>
  );
};
