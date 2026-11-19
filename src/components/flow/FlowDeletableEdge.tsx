import React, { useCallback, useLayoutEffect, useRef } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
} from '@xyflow/react';
import { X } from 'lucide-react';
import { useFlowNodeActions } from './FlowNodeActionsContext';
import styles from './FlowDeletableEdge.module.css';

export const FlowDeletableEdge: React.FC<EdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  selected,
  markerEnd,
  data,
}) => {
  const { onDeleteEdge } = useFlowNodeActions();
  const labelWrapRef = useRef<HTMLDivElement | null>(null);
  const edgeMeta = data as
    | { isRunningPath?: boolean; isControlEdge?: boolean }
    | undefined;
  const isRunningPath = Boolean(edgeMeta?.isRunningPath);
  const isControlEdge = Boolean(edgeMeta?.isControlEdge);

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  useLayoutEffect(() => {
    const el = labelWrapRef.current;
    if (!el) return;
    el.style.transform = `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`;
  }, [labelX, labelY]);

  const handleDeleteClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      onDeleteEdge(id);
    },
    [id, onDeleteEdge],
  );

  return (
    <>
      <g className={styles.edgeGroup}>
        {isRunningPath && (
          <path d={edgePath} className={styles.edgeRunningGlow} />
        )}
        <BaseEdge
          id={id}
          path={edgePath}
          markerEnd={markerEnd}
          className={`${styles.edgePath} ${
            isControlEdge ? styles.edgePathControl : ''
          } ${isRunningPath ? styles.edgePathRunning : ''} ${
            selected ? styles.edgePathSelected : ''
          }`}
        />
      </g>
      <EdgeLabelRenderer>
        <div
          ref={labelWrapRef}
          className={`${styles.edgeLabelContainer} nodrag nopan`}
        >
          {Boolean(label) && (
            <span
              className={`${styles.edgeTextBadge} ${
                isRunningPath ? styles.edgeTextBadgeRunning : ''
              }`}
            >
              {String(label)}
            </span>
          )}
          <button
            type="button"
            className={`${styles.deleteEdgeBtn} ${
              selected ? styles.deleteEdgeBtnVisible : ''
            }`}
            onClick={handleDeleteClick}
            title="Xóa đường nối này"
            aria-label="Xóa đường nối"
          >
            <X size={11} strokeWidth={2.3} />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
};
