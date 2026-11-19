import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Plus, Workflow, X } from 'lucide-react';
import type { ProjectWorkflowState } from '../types';
import styles from './ProjectFlowTabs.module.css';

interface ProjectFlowTabsProps {
  flows: ProjectWorkflowState[];
  activeFlowId: string | null;
  isDirty: boolean;
  onSelectFlow: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onDeleteFlow: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onCreateFlow: () => void;
  onReorderFlows: (flowIds: string[]) => void;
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
  onSelectFlow,
  onDeleteFlow,
  onCreateFlow,
  onReorderFlows,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);

  const [draggingFlowId, setDraggingFlowId] = useState<string | null>(null);
  const [dragOrderIds, setDragOrderIds] = useState<string[] | null>(null);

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

  const handleTabPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !canReorder) return;
      const targetEl = event.target as HTMLElement | null;
      if (targetEl?.closest('[data-tab-close="true"]')) return;

      const flowId = event.currentTarget.dataset.flowTabId;
      if (!flowId) return;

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
    [canReorder, clearDragState, findTabElement, flows, onReorderFlows, syncDraggedTabTransform],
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
          return (
            <div
              key={item.flowId}
              data-flow-tab-id={item.flowId}
              onPointerDown={handleTabPointerDown}
              className={`${styles.tabItem} ${
                canReorder ? styles.tabItemReorderable : ''
              } ${isActive ? styles.tabItemActive : ''} ${
                isDragging ? styles.tabItemDragging : ''
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                data-flow-id={item.flowId}
                onClick={onSelectFlow}
                className={styles.tabTrigger}
                title={
                  canReorder
                    ? `${item.name} (kéo để đổi vị trí tab)`
                    : item.name
                }
              >
                <Workflow size={12} strokeWidth={1.9} className={styles.tabIcon} />
                <span className={styles.tabLabel}>{item.name}</span>
                {isActive && isDirty && (
                  <span className={styles.dirtyDot} title="Có thay đổi chưa lưu" />
                )}
              </button>
              {canReorder && (
                <button
                  type="button"
                  data-flow-id={item.flowId}
                  data-tab-close="true"
                  onClick={onDeleteFlow}
                  className={styles.tabCloseBtn}
                  title={`Xoá Flow "${item.name}"`}
                  aria-label={`Xoá Flow ${item.name}`}
                >
                  <X size={11} strokeWidth={2} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className={styles.tabAddBtn}
        onClick={onCreateFlow}
        title="Thêm Flow trống mới vào dự án"
      >
        <Plus size={12} strokeWidth={2} />
        <span>Thêm Flow</span>
      </button>
    </div>
  );
};
