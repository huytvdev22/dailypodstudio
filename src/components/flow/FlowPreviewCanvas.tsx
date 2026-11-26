import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Background,
  ConnectionLineType,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ChevronDown,
  ChevronUp,
  Clock3,
  Maximize2,
  RotateCcw,
  Workflow,
  X,
} from 'lucide-react';
import type {
  FlowNodeType,
  WorkflowGraph,
  WorkflowGraphEdge,
} from '../../types';
import { computeAutoLayout } from '../../utils/autoLayout';
import { formatCompactUpdatedAt } from '../../utils/formatTimestamp';
import { BlockTypeIcon } from './BlockTypeIcon';
import type { FlowBlockNodeType } from './FlowBlockNode';
import {
  FLOW_BLOCK_BY_TYPE,
  resolveBlockMetadata,
  type BlockVisualTone,
} from './blockCatalog';
import styles from './FlowPreviewCanvas.module.css';

export interface FlowPreviewNodeData extends Record<string, unknown> {
  blockType: string;
  blockLabel: string;
  subtitle?: string;
  visualTone: BlockVisualTone;
  inputHandles: string[];
  outputHandles: string[];
}

type FlowPreviewNodeType = Node<FlowPreviewNodeData, 'preview'>;

const CONTROL_HANDLES = new Set([
  'trigger',
  'done',
  'true',
  'false',
  'approved',
  'rejected',
]);

const BRANCH_LABEL_HANDLES = new Set([
  'true',
  'false',
  'valid',
  'invalid',
  'approved',
  'rejected',
  'item',
  'done',
]);

const REACT_FLOW_PRO_OPTIONS = { hideAttribution: true };
const FIT_VIEW_OPTIONS = { padding: 0.08 };
const PREVIEW_NODE_SIZE = { width: 184, height: 46 };
const getPreviewNodeSize = () => PREVIEW_NODE_SIZE;

const NODE_TONE_CLASS: Record<BlockVisualTone, string> = {
  scenario: styles.nodeToneScenario,
  split: styles.nodeToneSplit,
  tts: styles.nodeToneTts,
  image: styles.nodeToneImage,
  logic: styles.nodeToneLogic,
  output: styles.nodeToneOutput,
};

const ICON_TONE_CLASS: Record<BlockVisualTone, string> = {
  scenario: styles.iconToneScenario,
  split: styles.iconToneSplit,
  tts: styles.iconToneTts,
  image: styles.iconToneImage,
  logic: styles.iconToneLogic,
  output: styles.iconToneOutput,
};

function mergeUniqueHandles(
  baseList: string[],
  extraList: Array<string | null | undefined>,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of baseList) {
    const id = String(item || '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  for (const item of extraList) {
    const id = String(item || '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function isControlEdge(edge: WorkflowGraphEdge): boolean {
  const src = String(edge.sourceHandle || '').trim();
  const dst = String(edge.targetHandle || '').trim();
  return CONTROL_HANDLES.has(src) || CONTROL_HANDLES.has(dst);
}

const FlowPreviewNodeComponent: React.FC<NodeProps<FlowPreviewNodeType>> = ({
  data,
}) => {
  const toneClass = NODE_TONE_CLASS[data.visualTone] || styles.nodeToneLogic;
  const iconToneClass = ICON_TONE_CLASS[data.visualTone] || styles.iconToneLogic;

  return (
    <div className={`${styles.previewNodeCard} ${toneClass}`}>
      {data.inputHandles.length > 0 && (
        <div className={styles.handleRailLeft}>
          {data.inputHandles.map((handleId) => (
            <div key={handleId} className={styles.handleAnchor}>
              <Handle
                type="target"
                position={Position.Left}
                id={handleId}
                isConnectable={false}
                className={styles.previewHandle}
              />
            </div>
          ))}
        </div>
      )}

      <span className={`${styles.iconBox} ${iconToneClass}`}>
        <BlockTypeIcon type={data.blockType} size={13} />
      </span>

      <div className={styles.nodeTextStack}>
        <span className={styles.nodeTypeLabel} title={data.blockLabel}>
          {data.blockLabel}
        </span>
        {data.subtitle && (
          <span className={styles.nodeSubtitle} title={data.subtitle}>
            {data.subtitle}
          </span>
        )}
      </div>

      {data.outputHandles.length > 0 && (
        <div className={styles.handleRailRight}>
          {data.outputHandles.map((handleId) => (
            <div key={handleId} className={styles.handleAnchor}>
              <Handle
                type="source"
                position={Position.Right}
                id={handleId}
                isConnectable={false}
                className={styles.previewHandle}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const FlowPreviewNode = memo(FlowPreviewNodeComponent);

const PREVIEW_NODE_TYPES: NodeTypes = {
  preview: FlowPreviewNode,
};

interface BuiltPreviewGraph {
  nodes: FlowPreviewNodeType[];
  edges: Edge[];
}

function buildPreviewGraph(
  graph: WorkflowGraph | null,
  scenarioTitleById: Map<string, string>,
): BuiltPreviewGraph {
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) {
    return { nodes: [], edges: [] };
  }

  const rawEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const incomingByNode = new Map<string, string[]>();
  const outgoingByNode = new Map<string, string[]>();

  for (const edge of rawEdges) {
    if (edge.target && edge.targetHandle) {
      const list = incomingByNode.get(edge.target) || [];
      list.push(edge.targetHandle);
      incomingByNode.set(edge.target, list);
    }
    if (edge.source && edge.sourceHandle) {
      const list = outgoingByNode.get(edge.source) || [];
      list.push(edge.sourceHandle);
      outgoingByNode.set(edge.source, list);
    }
  }

  const edges: Edge[] = rawEdges.map((edge) => {
    const srcHandle = String(edge.sourceHandle || '').trim();
    const control = isControlEdge(edge);
    return {
      id: edge.id,
      type: 'smoothstep',
      source: edge.source,
      sourceHandle: edge.sourceHandle || undefined,
      target: edge.target,
      targetHandle: edge.targetHandle || undefined,
      selectable: false,
      focusable: false,
      className: control ? styles.previewControlEdge : styles.previewDataEdge,
      label: BRANCH_LABEL_HANDLES.has(srcHandle) ? srcHandle : undefined,
    };
  });

  // Dùng compact auto-layout dựa trên topology & thứ tự nhánh gốc để kéo các block gần nhau, không chồng đè
  const layoutInput: FlowBlockNodeType[] = graph.nodes.map((node, index) => ({
    id: node.id,
    type: node.type as FlowNodeType,
    position: {
      x: Number.isFinite(node.position?.x)
        ? node.position.x
        : (index % 4) * 240,
      y: Number.isFinite(node.position?.y)
        ? node.position.y
        : Math.floor(index / 4) * 110,
    },
    data: { ...node.data },
  }));

  const laidOut = computeAutoLayout(layoutInput, edges, {
    horizontalGap: 34,
    verticalGap: 18,
    noteSectionGap: 24,
    minColumnWidth: 172,
    getNodeSize: getPreviewNodeSize,
  });
  const compactPositionById = new Map(
    laidOut.map((item) => [item.id, item.position]),
  );

  const nodes: FlowPreviewNodeType[] = graph.nodes.map((node, index) => {
    const meta = resolveBlockMetadata(node.type);
    const catalogItem =
      FLOW_BLOCK_BY_TYPE[node.type as keyof typeof FLOW_BLOCK_BY_TYPE];

    const startVariables =
      node.type === 'flow.start' &&
      node.data?.variables &&
      typeof node.data.variables === 'object' &&
      !Array.isArray(node.data.variables)
        ? Object.keys(node.data.variables as Record<string, unknown>)
        : [];

    const inputHandles = mergeUniqueHandles(
      catalogItem?.inputs || [],
      incomingByNode.get(node.id) || [],
    );
    const outputHandles = mergeUniqueHandles(
      [...(catalogItem?.outputs || []), ...startVariables],
      outgoingByNode.get(node.id) || [],
    );

    const rawLabel = String(node.data?.label || '').trim();
    const defaultLabel = String(catalogItem?.defaultData?.label || '').trim();
    const scenarioId = String(node.data?.scenarioId || '').trim();
    const scenarioTitle = scenarioId ? scenarioTitleById.get(scenarioId) : undefined;

    let subtitle: string | undefined;
    if (rawLabel && rawLabel !== defaultLabel && rawLabel !== meta.blockLabel) {
      subtitle = rawLabel;
    } else if (scenarioTitle) {
      subtitle = scenarioTitle;
    } else if (rawLabel && rawLabel !== meta.blockLabel) {
      subtitle = rawLabel;
    }

    const pos = compactPositionById.get(node.id) || {
      x: (index % 4) * 240,
      y: Math.floor(index / 4) * 80,
    };

    return {
      id: node.id,
      type: 'preview',
      position: pos,
      draggable: false,
      selectable: false,
      connectable: false,
      data: {
        blockType: node.type,
        blockLabel: meta.blockLabel,
        subtitle,
        visualTone: meta.visualTone,
        inputHandles,
        outputHandles,
      },
    };
  });

  return { nodes, edges };
}

interface PreviewViewportProps {
  flowKey: string;
  nodes: FlowPreviewNodeType[];
  edges: Edge[];
  showControls: boolean;
  onInstanceReady?: (instance: ReactFlowInstance<FlowPreviewNodeType, Edge>) => void;
}

const PreviewViewport: React.FC<PreviewViewportProps> = ({
  flowKey,
  nodes,
  edges,
  showControls,
  onInstanceReady,
}) => {
  const [internalNodes, setInternalNodes, onNodesChange] =
    useNodesState<FlowPreviewNodeType>(nodes);
  const [internalEdges, setInternalEdges, onEdgesChange] =
    useEdgesState<Edge>(edges);
  const { fitView } = useReactFlow();
  const nodesInitialized = useNodesInitialized();

  useEffect(() => {
    setInternalNodes(nodes);
  }, [nodes, setInternalNodes]);

  useEffect(() => {
    setInternalEdges(edges);
  }, [edges, setInternalEdges]);

  useEffect(() => {
    if (!nodesInitialized || internalNodes.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      void fitView(FIT_VIEW_OPTIONS);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [fitView, flowKey, internalNodes.length, nodesInitialized]);

  return (
    <ReactFlow
      nodes={internalNodes}
      edges={internalEdges}
      nodeTypes={PREVIEW_NODE_TYPES}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onInit={onInstanceReady}
      connectionLineType={ConnectionLineType.SmoothStep}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      elementsSelectable={false}
      zoomOnDoubleClick={false}
      minZoom={0.2}
      maxZoom={1.5}
      panOnDrag
      panOnScroll
      zoomOnPinch
      zoomOnScroll={false}
      fitView
      fitViewOptions={FIT_VIEW_OPTIONS}
      colorMode="light"
      proOptions={REACT_FLOW_PRO_OPTIONS}
    >
      <Background color="#e2e8f0" gap={20} size={1.2} />
      {showControls && <Controls position="top-left" showInteractive={false} />}
    </ReactFlow>
  );
};

export interface FlowPreviewCanvasProps {
  flowKey: string;
  flowName: string;
  graph: WorkflowGraph | null;
  scenarioTitleById: Map<string, string>;
  updatedAt?: string;
}

export const FlowPreviewCanvas: React.FC<FlowPreviewCanvasProps> = ({
  flowKey,
  flowName,
  graph,
  scenarioTitleById,
  updatedAt,
}) => {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const inlineInstanceRef = useRef<ReactFlowInstance<
    FlowPreviewNodeType,
    Edge
  > | null>(null);
  const modalInstanceRef = useRef<ReactFlowInstance<
    FlowPreviewNodeType,
    Edge
  > | null>(null);

  const { nodes, edges } = useMemo(
    () => buildPreviewGraph(graph, scenarioTitleById),
    [graph, scenarioTitleById],
  );

  const updatedMeta = useMemo(
    () => formatCompactUpdatedAt(updatedAt),
    [updatedAt],
  );

  useEffect(() => {
    if (!isModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen]);

  const handleToggleCollapse = useCallback(() => {
    setIsCollapsed((prev) => !prev);
  }, []);

  const handleInlineInstanceReady = useCallback(
    (instance: ReactFlowInstance<FlowPreviewNodeType, Edge>) => {
      inlineInstanceRef.current = instance;
    },
    [],
  );

  const handleModalInstanceReady = useCallback(
    (instance: ReactFlowInstance<FlowPreviewNodeType, Edge>) => {
      modalInstanceRef.current = instance;
    },
    [],
  );

  const handleInlineFitView = useCallback(() => {
    void inlineInstanceRef.current?.fitView({
      ...FIT_VIEW_OPTIONS,
      duration: 180,
    });
  }, []);

  const handleModalFitView = useCallback(() => {
    void modalInstanceRef.current?.fitView({
      ...FIT_VIEW_OPTIONS,
      duration: 180,
    });
  }, []);

  const handleOpenModal = useCallback(() => {
    setIsModalOpen(true);
  }, []);

  const handleCloseModal = useCallback(() => {
    setIsModalOpen(false);
  }, []);

  const handleModalDialogClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
    },
    [],
  );

  return (
    <>
      <div className={styles.previewCard}>
        <div
          className={`${styles.previewHeader} ${
            isCollapsed ? styles.previewHeaderCollapsed : ''
          }`}
        >
          <div className={styles.previewHeaderLeft}>
            <span className={styles.previewTitle}>
              <Workflow size={13} strokeWidth={1.9} />
              <span>Preview sơ đồ Workflow</span>
            </span>
            <span className="dps-badge dps-badge-neutral dps-font-tabular">
              {nodes.length} blocks • {edges.length} dây
            </span>
            {updatedMeta.label && (
              <span
                className={styles.updatedChip}
                title={updatedMeta.fullTitle}
              >
                <Clock3 size={11} strokeWidth={1.8} />
                <span>Cập nhật {updatedMeta.label}</span>
              </span>
            )}
          </div>

          <div className={styles.previewHeaderActions}>
            {!isCollapsed && nodes.length > 0 && (
              <>
                <button
                  type="button"
                  className={styles.actionButton}
                  onClick={handleInlineFitView}
                  title="Căn vừa khung nhìn"
                >
                  <RotateCcw size={12} strokeWidth={1.8} />
                  <span>Fit</span>
                </button>
                <button
                  type="button"
                  className={styles.actionButton}
                  onClick={handleOpenModal}
                  title="Mở rộng xem toàn màn hình"
                >
                  <Maximize2 size={12} strokeWidth={1.8} />
                  <span>Mở rộng</span>
                </button>
              </>
            )}
            <button
              type="button"
              className={styles.actionButton}
              onClick={handleToggleCollapse}
              aria-expanded={!isCollapsed}
            >
              {isCollapsed ? (
                <>
                  <ChevronDown size={13} strokeWidth={1.8} />
                  <span>Mở preview</span>
                </>
              ) : (
                <>
                  <ChevronUp size={13} strokeWidth={1.8} />
                  <span>Thu gọn</span>
                </>
              )}
            </button>
          </div>
        </div>

        {!isCollapsed && (
          <>
            {nodes.length === 0 ? (
              <div className={styles.emptyCanvas}>
                <Workflow size={22} strokeWidth={1.5} />
                <span>Flow mẫu này chưa có block nào để hiển thị preview.</span>
              </div>
            ) : (
              <div className={styles.canvasViewport}>
                <ReactFlowProvider key={`inline-${flowKey}`}>
                  <PreviewViewport
                    flowKey={flowKey}
                    nodes={nodes}
                    edges={edges}
                    showControls={false}
                    onInstanceReady={handleInlineInstanceReady}
                  />
                </ReactFlowProvider>
              </div>
            )}
          </>
        )}
      </div>

      {isModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={styles.modalBackdrop}
            role="dialog"
            aria-modal="true"
            aria-label={`Preview sơ đồ Workflow: ${flowName}`}
            onClick={handleCloseModal}
          >
            <div className={styles.modalDialog} onClick={handleModalDialogClick}>
              <div className={styles.modalHeader}>
                <div className={styles.modalTitleWrap}>
                  <Workflow
                    size={16}
                    strokeWidth={1.9}
                    className="dps-text-accent"
                  />
                  <span className={styles.modalTitle}>{flowName}</span>
                  <span className="dps-badge dps-badge-neutral dps-font-tabular">
                    {nodes.length} blocks • {edges.length} dây
                  </span>
                </div>
                <div className={styles.previewHeaderActions}>
                  <button
                    type="button"
                    className={styles.actionButton}
                    onClick={handleModalFitView}
                  >
                    <RotateCcw size={12} strokeWidth={1.8} />
                    <span>Fit View</span>
                  </button>
                  <button
                    type="button"
                    className={styles.actionButton}
                    onClick={handleCloseModal}
                  >
                    <X size={13} strokeWidth={1.9} />
                    <span>Đóng</span>
                  </button>
                </div>
              </div>

              <div className={styles.modalCanvasViewport}>
                <ReactFlowProvider key={`modal-${flowKey}`}>
                  <PreviewViewport
                    flowKey={flowKey}
                    nodes={nodes}
                    edges={edges}
                    showControls
                    onInstanceReady={handleModalInstanceReady}
                  />
                </ReactFlowProvider>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
