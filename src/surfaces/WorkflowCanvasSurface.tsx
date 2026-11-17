import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type NodeMouseHandler,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ChevronDown,
  ChevronUp,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Workflow,
} from 'lucide-react';
import {
  FlowNodeSpec,
  FlowNodeType,
  ProjectData,
  ScenarioLibraryData,
  SpeechProfilesData,
  WorkflowGraph,
  WorkflowGraphNodeData,
  WorkflowRuntimeState,
} from '../types';
import { Button } from '../components/Button';
import {
  FlowBlockNode,
  FlowBlockNodeType,
} from '../components/flow/FlowBlockNode';
import styles from './WorkflowCanvasSurface.module.css';

export interface WorkflowCanvasSurfaceProps {
  project: ProjectData;
  scenarioLibrary: ScenarioLibraryData;
  profiles: SpeechProfilesData | null;
  onNotify: (message: string) => void;
}

const nodeTypes: NodeTypes = {
  'flow.start': FlowBlockNode,
  'flow.variable': FlowBlockNode,
  'flow.template': FlowBlockNode,
  'flow.evaluate': FlowBlockNode,
  'flow.condition': FlowBlockNode,
  'flow.for-each': FlowBlockNode,
  'flow.human-review': FlowBlockNode,
  'flow.display': FlowBlockNode,
  'podcast.scenario': FlowBlockNode,
  'podcast.script-split': FlowBlockNode,
  'podcast.tts-chunk': FlowBlockNode,
};

const PODCAST_BLOCKS: FlowNodeType[] = [
  'podcast.scenario',
  'podcast.script-split',
  'podcast.tts-chunk',
];

const LOGIC_BLOCKS: FlowNodeType[] = [
  'flow.variable',
  'flow.template',
  'flow.evaluate',
  'flow.condition',
  'flow.for-each',
  'flow.human-review',
  'flow.display',
];

function toReactFlowNodes(
  graph: WorkflowGraph,
  specs: Record<string, FlowNodeSpec>,
  runtimeState: WorkflowRuntimeState | null,
  scenarioTitleById: Map<string, string>,
): FlowBlockNodeType[] {
  const stateByNode = new Map<string, { status: string; message?: string }>();
  for (const act of runtimeState?.nodeStates || []) {
    stateByNode.set(act.activityId, {
      status: act.status,
      message: act.progress?.message || act.error?.message,
    });
  }

  return (graph.nodes || []).map((node) => {
    const rt = stateByNode.get(node.id);
    const scenarioId = String(node.data?.scenarioId || '');
    return {
      id: node.id,
      type: node.type,
      position: node.position,
      data: {
        ...node.data,
        spec: specs[node.type],
        runtimeStatus: rt?.status,
        runtimeMessage: rt?.message,
        scenarioTitle: scenarioId ? scenarioTitleById.get(scenarioId) : undefined,
      },
    };
  });
}

function toReactFlowEdges(
  graph: WorkflowGraph,
  isRunning: boolean,
): Edge[] {
  return (graph.edges || []).map((edge) => ({
    id: edge.id,
    source: edge.source,
    sourceHandle: edge.sourceHandle,
    target: edge.target,
    targetHandle: edge.targetHandle,
    animated: isRunning,
    label:
      edge.sourceHandle === 'true' ||
      edge.sourceHandle === 'false' ||
      edge.sourceHandle === 'approved' ||
      edge.sourceHandle === 'rejected' ||
      edge.sourceHandle === 'item' ||
      edge.sourceHandle === 'done'
        ? edge.sourceHandle
        : undefined,
  }));
}

function stripNodeRuntimePayload(nodes: FlowBlockNodeType[]): WorkflowGraph['nodes'] {
  return nodes.map((node) => {
    const cleanData: WorkflowGraphNodeData = { ...node.data };
    delete cleanData.spec;
    delete cleanData.runtimeStatus;
    delete cleanData.runtimeMessage;
    delete cleanData.scenarioTitle;
    return {
      id: node.id,
      type: (node.type || 'flow.variable') as FlowNodeType,
      position: node.position,
      data: cleanData,
    };
  });
}

export const WorkflowCanvasSurface: React.FC<WorkflowCanvasSurfaceProps> = ({
  project,
  scenarioLibrary,
  profiles,
  onNotify,
}) => {
  const [specs, setSpecs] = useState<Record<string, FlowNodeSpec>>({});
  const [flowName, setFlowName] = useState('3-Step Podcast Flow');
  const [draftRevision, setDraftRevision] = useState<number | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowBlockNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [runtimeState, setRuntimeState] =
    useState<WorkflowRuntimeState | null>(null);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<'outputs' | 'audio'>('outputs');
  const [reviewFeedback, setReviewFeedback] = useState('');
  const [reviewEditedText, setReviewEditedText] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const activeScenarios = useMemo(
    () => scenarioLibrary.scenarios.filter((s) => !s.archived),
    [scenarioLibrary.scenarios],
  );

  const scenarioTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of activeScenarios) {
      if (s.id) map.set(s.id, s.title);
    }
    return map;
  }, [activeScenarios]);

  const profileNames = useMemo(
    () => Object.keys(profiles?.profiles || {}),
    [profiles],
  );

  const loadWorkflowWorkspace = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;

    try {
      const [nodeSpecs, draft, latestRuntime] = await Promise.all([
        api.getFlowNodeSpecs(),
        api.getWorkflowDraft({ definitionId: 'default-podcast-flow' }),
        api.getLatestProjectWorkflowState(project.id),
      ]);

      setSpecs(nodeSpecs || {});
      setRuntimeState(latestRuntime || null);

      const graph =
        draft?.graph || (await api.getDefaultFlowTemplate());
      setFlowName(draft?.name || '3-Step Podcast Flow');
      setDraftRevision(draft?.revision ?? null);

      const running = latestRuntime?.instance.status === 'running';
      setNodes(
        toReactFlowNodes(graph, nodeSpecs || {}, latestRuntime, scenarioTitleById),
      );
      setEdges(toReactFlowEdges(graph, running));
    } catch (error) {
      console.error('[WorkflowCanvasSurface] Lỗi tải workflow:', error);
    }
    // Chỉ nạp lại graph khi đổi project để tránh ghi đè thao tác đang kéo/thêm block trên canvas
  }, [project.id, setEdges, setNodes]);

  useEffect(() => {
    void loadWorkflowWorkspace();
  }, [loadWorkflowWorkspace]);

  // Cập nhật tên scenario hiển thị trên các node hiện tại khi library thay đổi
  useEffect(() => {
    setNodes((curr) =>
      curr.map((node) => {
        const scenarioId = String(node.data?.scenarioId || '');
        if (!scenarioId) return node;
        const nextTitle = scenarioTitleById.get(scenarioId);
        if (node.data.scenarioTitle === nextTitle) return node;
        return {
          ...node,
          data: {
            ...node.data,
            scenarioTitle: nextTitle,
          },
        };
      }),
    );
  }, [scenarioTitleById, setNodes]);

  useEffect(() => {
    if (!showAddMenu) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowAddMenu(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showAddMenu]);

  // Đồng bộ trạng thái runtime khi nhận Domain Event từ Main Process
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.onDomainEvent) return;

    const unsubscribe = api.onDomainEvent((event) => {
      if (event.projectId && event.projectId !== project.id) return;
      if (
        event.type.startsWith('workflow.') ||
        event.type.startsWith('execution.')
      ) {
        void api.getLatestProjectWorkflowState(project.id).then((state) => {
          if (!state) return;
          setRuntimeState(state);

          const statusMap = new Map<string, { status: string; message?: string }>();
          for (const act of state.nodeStates || []) {
            statusMap.set(act.activityId, {
              status: act.status,
              message: act.progress?.message || act.error?.message,
            });
          }

          setNodes((curr) =>
            curr.map((n) => {
              const rt = statusMap.get(n.id);
              return {
                ...n,
                data: {
                  ...n.data,
                  runtimeStatus: rt?.status,
                  runtimeMessage: rt?.message,
                },
              };
            }),
          );

          const isRunning = state.instance.status === 'running';
          setEdges((curr) => curr.map((e) => ({ ...e, animated: isRunning })));

          if (
            state.instance.status === 'waiting' &&
            state.waitingTasks?.[0]
          ) {
            const waitingData = state.waitingTasks[0].metadata?.data;
            setReviewEditedText(
              typeof waitingData === 'string'
                ? waitingData
                : JSON.stringify(waitingData ?? '', null, 2),
            );
            setSelectedNodeId(state.waitingTasks[0].activityId);
            setInspectorOpen(true);
          }
        });
      }
    });

    return () => unsubscribe();
  }, [project.id, setEdges, setNodes]);

  const buildCurrentGraph = useCallback((): WorkflowGraph => {
    const cleanNodes = stripNodeRuntimePayload(nodes);
    const startNode = cleanNodes.find((n) => n.type === 'flow.start');
    return {
      schemaVersion: 1,
      variables:
        (startNode?.data?.variables as Record<string, unknown>) || {},
      nodes: cleanNodes,
      edges: edges.map((e) => ({
        id: e.id,
        source: e.source,
        sourceHandle: e.sourceHandle || 'output',
        target: e.target,
        targetHandle: e.targetHandle || 'input',
      })),
    };
  }, [edges, nodes]);

  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) => addEdge(connection, eds));
    },
    [setEdges],
  );

  const handleToggleAddMenu = useCallback(() => {
    setShowAddMenu((prev) => !prev);
  }, []);

  const handleAddBlockClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const type = event.currentTarget.dataset.blockType as FlowNodeType | undefined;
      if (!type) return;
      const spec = specs[type];
      if (!spec) return;
      const id = `${type.replace(/\./g, '-')}-${Date.now().toString().slice(-4)}`;
      const newNode: FlowBlockNodeType = {
        id,
        type,
        position: {
          x: 240 + (nodes.length % 4) * 140,
          y: 120 + (nodes.length % 3) * 110,
        },
        data: {
          label: spec.label,
          spec,
          ...(type === 'podcast.script-split'
            ? { chunkCount: 5, charLimit: 450, overlapLines: 0 }
            : {}),
          ...(type === 'flow.for-each'
            ? { concurrency: 1, continueOnError: false }
            : {}),
          ...(type === 'flow.condition' ? { expression: 'Boolean(data)' } : {}),
          ...(type === 'flow.evaluate' ? { expression: 'data' } : {}),
          ...(type === 'flow.template' ? { template: '{{data}}' } : {}),
        },
      };
      setNodes((curr) => [...curr, newNode]);
      setSelectedNodeId(id);
      setInspectorOpen(true);
      setShowAddMenu(false);
    },
    [nodes.length, setNodes, specs],
  );

  const handleSaveDraft = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    setIsSaving(true);
    try {
      const saved = await api.saveWorkflowDraft({
        definitionId: 'default-podcast-flow',
        name: flowName,
        graph: buildCurrentGraph(),
        expectedRevision: draftRevision,
      });
      setDraftRevision(saved.revision);
      onNotify(`Đã lưu Flow Draft (rev ${saved.revision}).`);
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể lưu Flow Draft.',
      );
    } finally {
      setIsSaving(false);
    }
  }, [buildCurrentGraph, draftRevision, flowName, onNotify]);

  const handleResetTemplate = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    const template = await api.getDefaultFlowTemplate();
    setNodes(toReactFlowNodes(template, specs, null, scenarioTitleById));
    setEdges(toReactFlowEdges(template, false));
    setSelectedNodeId(null);
    onNotify('Đã khôi phục mẫu 3 bước cốt lõi.');
  }, [onNotify, scenarioTitleById, setEdges, setNodes, specs]);

  const handleRunFlow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const graph = buildCurrentGraph();
      const saved = await api.saveWorkflowDraft({
        definitionId: 'default-podcast-flow',
        name: flowName,
        graph,
        expectedRevision: draftRevision,
      });
      setDraftRevision(saved.revision);
      const state = await api.startWorkflow({
        graph,
        inputVariables: graph.variables,
      });
      setRuntimeState(state);
      onNotify('Đã bắt đầu chạy Flow.');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể chạy Flow.');
    }
  }, [buildCurrentGraph, draftRevision, flowName, onNotify]);

  const handleStopFlow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api || !runtimeState?.instance.instanceId) return;
    try {
      const updated = await api.cancelWorkflow(runtimeState.instance.instanceId);
      if (updated) setRuntimeState(updated);
      onNotify('Đã dừng Flow.');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể dừng Flow.');
    }
  }, [onNotify, runtimeState?.instance.instanceId]);

  const handleReviewDecision = useCallback(
    async (decision: 'approve' | 'reject') => {
      const api = window.podcastStudioApi;
      if (!api || !runtimeState?.instance.instanceId) return;
      try {
        const waitingTask = runtimeState.waitingTasks?.[0];
        const updated = await api.completeWorkflowUserTask({
          instanceId: runtimeState.instance.instanceId,
          nodeId: waitingTask?.activityId,
          decision,
          feedback: reviewFeedback,
          editedData: decision === 'approve' ? reviewEditedText : undefined,
        });
        if (updated) setRuntimeState(updated);
        setReviewFeedback('');
        onNotify(
          decision === 'approve'
            ? 'Đã duyệt bước Human Review.'
            : 'Đã gửi feedback để chạy lại.',
        );
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Lỗi xử lý Human Review.',
        );
      }
    },
    [onNotify, reviewEditedText, reviewFeedback, runtimeState],
  );

  const handleApproveReview = useCallback(() => {
    void handleReviewDecision('approve');
  }, [handleReviewDecision]);

  const handleRejectReview = useCallback(() => {
    void handleReviewDecision('reject');
  }, [handleReviewDecision]);

  const updateSelectedNodeData = useCallback(
    (patch: Partial<WorkflowGraphNodeData>) => {
      if (!selectedNodeId) return;
      setNodes((curr) =>
        curr.map((node) => {
          if (node.id !== selectedNodeId) return node;
          const nextScenarioId =
            patch.scenarioId !== undefined
              ? String(patch.scenarioId)
              : String(node.data.scenarioId || '');
          return {
            ...node,
            data: {
              ...node.data,
              ...patch,
              scenarioTitle: nextScenarioId
                ? scenarioTitleById.get(nextScenarioId)
                : undefined,
            },
          };
        }),
      );
    },
    [scenarioTitleById, selectedNodeId, setNodes],
  );

  const handleDeleteSelectedNode = useCallback(() => {
    if (!selectedNodeId) return;
    const target = nodes.find((n) => n.id === selectedNodeId);
    if (!target || target.type === 'flow.start') return;
    setNodes((curr) => curr.filter((n) => n.id !== selectedNodeId));
    setEdges((curr) =>
      curr.filter(
        (e) => e.source !== selectedNodeId && e.target !== selectedNodeId,
      ),
    );
    setSelectedNodeId(null);
  }, [nodes, selectedNodeId, setEdges, setNodes]);

  const handleNodeClick: NodeMouseHandler<FlowBlockNodeType> = useCallback(
    (_event, node) => {
      setSelectedNodeId(node.id);
      setInspectorOpen(true);
      setShowAddMenu(false);
    },
    [],
  );

  const handleToggleInspector = useCallback(() => {
    setInspectorOpen((prev) => !prev);
  }, []);

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null);
    setShowAddMenu(false);
  }, []);

  const handleSelectOutputsTab = useCallback(() => {
    setDrawerTab('outputs');
    setDrawerOpen(true);
  }, []);

  const handleSelectAudioTab = useCallback(() => {
    setDrawerTab('audio');
    setDrawerOpen(true);
  }, []);

  const handleToggleDrawer = useCallback(() => {
    setDrawerOpen((prev) => !prev);
  }, []);

  const handleReviewEditedChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      setReviewEditedText(event.target.value);
    },
    [],
  );

  const handleReviewFeedbackChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setReviewFeedback(event.target.value);
    },
    [],
  );

  const handleNodeLabelChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ label: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleStartTopicChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      const startNode = nodes.find((n) => n.id === selectedNodeId);
      const existingVars =
        (startNode?.data.variables as Record<string, unknown>) || {};
      updateSelectedNodeData({
        variables: {
          ...existingVars,
          topic: value,
        },
      });
    },
    [nodes, selectedNodeId, updateSelectedNodeData],
  );

  const handleScenarioSelectChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({ scenarioId: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleContinueSessionChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ continueChatSession: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleChunkCountChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ chunkCount: Number(event.target.value) || 1 });
    },
    [updateSelectedNodeData],
  );

  const handleCharLimitChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ charLimit: Number(event.target.value) || 450 });
    },
    [updateSelectedNodeData],
  );

  const handleOverlapLinesChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ overlapLines: Number(event.target.value) || 0 });
    },
    [updateSelectedNodeData],
  );

  const handleProfileSelectChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({ profileName: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleTemperatureChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ temperature: Number(event.target.value) });
    },
    [updateSelectedNodeData],
  );

  const handleConcurrencyChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({
        concurrency: Math.max(1, Math.min(2, Number(event.target.value) || 1)),
      });
    },
    [updateSelectedNodeData],
  );

  const handleContinueOnErrorChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ continueOnError: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleExpressionChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      updateSelectedNodeData({ expression: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleTemplateChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      updateSelectedNodeData({ template: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleVariableNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ variableName: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleInitialValueChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ initialValue: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId],
  );

  const isRunning = runtimeState?.instance.status === 'running';
  const waitingTask = runtimeState?.waitingTasks?.[0] || null;

  const generatedAudioChunks = useMemo(() => {
    const items: Array<{
      executionId: string;
      name: string;
      relativePath: string;
      duration?: number | null;
    }> = [];
    for (const act of runtimeState?.nodeStates || []) {
      if (act.taskType === 'audio.generate-chunk' && act.output?.asset) {
        const asset = act.output.asset as {
          relativePath?: string;
          duration?: number | null;
        };
        if (asset.relativePath) {
          items.push({
            executionId: act.executionId,
            name: act.name,
            relativePath: asset.relativePath,
            duration: asset.duration,
          });
        }
      }
    }
    return items;
  }, [runtimeState]);

  return (
    <div className={styles.studioSurface}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <Workflow size={17} strokeWidth={1.8} className="dps-text-accent" />
          <span className={styles.flowName}>{flowName}</span>
          {draftRevision !== null && (
            <span className="dps-badge dps-badge-neutral dps-font-tabular">
              rev {draftRevision}
            </span>
          )}
          {runtimeState?.instance && (
            <span
              className={`dps-badge dps-font-mono ${
                runtimeState.instance.status === 'completed'
                  ? 'dps-badge-success'
                  : runtimeState.instance.status === 'failed'
                    ? 'dps-badge-warning'
                    : runtimeState.instance.status === 'running'
                      ? 'dps-badge-accent'
                      : 'dps-badge-neutral'
              }`}
            >
              {runtimeState.instance.status}
            </span>
          )}
        </div>

        <div className={styles.toolbarActions}>
          <div className={styles.addBlockWrapper}>
            <Button
              type="button"
              variant="secondary"
              onClick={handleToggleAddMenu}
            >
              <Plus size={14} strokeWidth={2} />
              <span>Thêm Block</span>
            </Button>

            {showAddMenu && (
              <div className={styles.addBlockMenu}>
                <div className={styles.menuSectionTitle}>3 Bước Podcast</div>
                {PODCAST_BLOCKS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    data-block-type={t}
                    className={styles.menuItem}
                    onClick={handleAddBlockClick}
                  >
                    <span className={styles.menuItemTitle}>
                      {specs[t]?.label || t}
                    </span>
                    <span className={styles.menuItemDesc}>
                      {specs[t]?.description}
                    </span>
                  </button>
                ))}
                <div className={styles.menuSectionTitle}>
                  Lập trình & Điều phối (Postman Flows)
                </div>
                {LOGIC_BLOCKS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    data-block-type={t}
                    className={styles.menuItem}
                    onClick={handleAddBlockClick}
                  >
                    <span className={styles.menuItemTitle}>
                      {specs[t]?.label || t}
                    </span>
                    <span className={styles.menuItemDesc}>
                      {specs[t]?.description}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <Button
            type="button"
            variant="secondary"
            onClick={handleResetTemplate}
          >
            <RotateCcw size={14} strokeWidth={1.8} />
            <span>Mẫu 3 bước</span>
          </Button>

          <Button
            type="button"
            variant="secondary"
            onClick={handleSaveDraft}
            disabled={isSaving}
          >
            <Save size={14} strokeWidth={1.8} />
            <span>Lưu</span>
          </Button>

          {isRunning ? (
            <Button
              type="button"
              variant="danger"
              onClick={handleStopFlow}
            >
              <Square size={13} strokeWidth={2} />
              <span>Dừng Flow</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              onClick={handleRunFlow}
            >
              <Play size={14} strokeWidth={2} />
              <span>Run Flow</span>
            </Button>
          )}

          <Button
            type="button"
            variant="secondary"
            aria-expanded={inspectorOpen}
            onClick={handleToggleInspector}
            title={inspectorOpen ? 'Đóng Block Inspector' : 'Mở Block Inspector'}
          >
            {inspectorOpen ? (
              <PanelRightClose size={14} strokeWidth={1.8} />
            ) : (
              <PanelRightOpen size={14} strokeWidth={1.8} />
            )}
            <span>Inspector</span>
          </Button>
        </div>
      </div>

      <div className={styles.mainArea}>
        <div className={styles.canvasColumn}>
          <div className={styles.flowFrame}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={handleNodeClick}
              onPaneClick={handlePaneClick}
              deleteKeyCode={['Backspace', 'Delete']}
              colorMode="light"
              fitView
              fitViewOptions={{ padding: 0.18 }}
            >
              <Background color="#e2e8f0" gap={20} size={1.25} />
              <Controls />
              <MiniMap />
            </ReactFlow>
          </div>

          <div
            className={`${styles.bottomDrawer} ${
              drawerOpen ? styles.drawerOpen : ''
            }`}
          >
            <div className={styles.drawerHeader}>
              <div className={styles.drawerTabs}>
                <button
                  type="button"
                  className={`${styles.drawerTab} ${
                    drawerTab === 'outputs' ? styles.drawerTabActive : ''
                  }`}
                  onClick={handleSelectOutputsTab}
                >
                  Outputs & Logs
                </button>
                <button
                  type="button"
                  className={`${styles.drawerTab} ${
                    drawerTab === 'audio' ? styles.drawerTabActive : ''
                  }`}
                  onClick={handleSelectAudioTab}
                >
                  Audio Chunks ({generatedAudioChunks.length})
                </button>
              </div>

              <button
                type="button"
                className="dps-icon-button"
                aria-expanded={drawerOpen}
                onClick={handleToggleDrawer}
                title={drawerOpen ? 'Thu gọn Output' : 'Mở Output'}
              >
                {drawerOpen ? (
                  <ChevronDown size={15} />
                ) : (
                  <ChevronUp size={15} />
                )}
              </button>
            </div>

            {drawerOpen && (
              <div className={styles.drawerContent}>
                {drawerTab === 'outputs' ? (
                  <div className={styles.outputGrid}>
                    {Object.values(runtimeState?.displayOutputs || {}).map(
                      (disp) => (
                        <div key={disp.nodeId} className={styles.outputCard}>
                          <span className={styles.fieldLabel}>{disp.label}</span>
                          <pre className={styles.outputPre}>
                            {typeof disp.data === 'string'
                              ? disp.data
                              : JSON.stringify(disp.data, null, 2)}
                          </pre>
                        </div>
                      ),
                    )}
                    {(runtimeState?.nodeStates || []).map((act) => (
                      <div key={act.executionId} className={styles.outputCard}>
                        <div className="dps-flex-between">
                          <span className={styles.fieldLabel}>{act.name}</span>
                          <span className="dps-badge dps-badge-neutral">{act.status}</span>
                        </div>
                        <pre className={styles.outputPre}>
                          {act.error?.message ||
                            act.progress?.message ||
                            (act.output ? JSON.stringify(act.output, null, 2) : '—')}
                        </pre>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={styles.audioList}>
                    {generatedAudioChunks.length === 0 ? (
                      <span className={styles.fieldHint}>
                        Chưa có chunk audio WAV nào được sinh trong phiên này.
                      </span>
                    ) : (
                      generatedAudioChunks.map((chunk) => (
                        <div key={chunk.executionId} className={styles.audioRow}>
                          <div className={styles.audioMeta}>
                            <span className={styles.fieldLabel}>
                              {chunk.relativePath.split('/').pop()}
                            </span>
                            <span className={styles.fieldHint}>
                              {chunk.duration ? `${chunk.duration}s` : 'WAV'}
                            </span>
                          </div>
                          <audio
                            className={styles.audioPlayer}
                            controls
                            src={`podcast-project://media/${encodeURIComponent(
                              chunk.relativePath,
                            )}`}
                          />
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {inspectorOpen && (
          <aside className={styles.inspectorPane}>
            <div className={styles.inspectorHeader}>
              <span className={styles.inspectorTitle}>
                {selectedNode
                  ? String(selectedNode.data.label || selectedNode.type)
                  : 'Block Inspector'}
              </span>
              <div className={styles.inspectorHeaderActions}>
                {selectedNode && selectedNode.type !== 'flow.start' && (
                  <button
                    type="button"
                    className="dps-icon-button"
                    onClick={handleDeleteSelectedNode}
                    title="Xóa block"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="dps-icon-button"
                  aria-expanded={inspectorOpen}
                  onClick={handleToggleInspector}
                  title="Đóng Block Inspector"
                >
                  <PanelRightClose size={15} />
                </button>
              </div>
            </div>

          <div className={styles.inspectorBody}>
            {waitingTask && (
              <div className={styles.reviewBanner}>
                <div className={styles.reviewBannerTitle}>
                  Chờ duyệt: {waitingTask.metadata?.title || waitingTask.name}
                </div>
                <textarea
                  className={`dps-textarea ${styles.codeTextarea}`}
                  value={reviewEditedText}
                  onChange={handleReviewEditedChange}
                />
                <input
                  type="text"
                  className="dps-input"
                  placeholder="Ghi chú feedback nếu Reject..."
                  value={reviewFeedback}
                  onChange={handleReviewFeedbackChange}
                />
                <div className={styles.reviewActions}>
                  <Button
                    type="button"
                    variant="primary"
                    onClick={handleApproveReview}
                  >
                    Approve
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleRejectReview}
                  >
                    Reject
                  </Button>
                </div>
              </div>
            )}

            {!selectedNode ? (
              <p className={styles.fieldHint}>
                Nhấp vào một block trên canvas để chỉnh cấu hình, chọn kịch bản,
                viết biểu thức Evaluate / Condition hoặc cấu hình Speech Profile.
              </p>
            ) : (
              <>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Nhãn hiển thị</label>
                  <input
                    type="text"
                    className="dps-input"
                    value={String(selectedNode.data.label || '')}
                    onChange={handleNodeLabelChange}
                  />
                </div>

                {selectedNode.type === 'flow.start' && (
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>
                      Chủ đề / Biến {'{{topic}}'}
                    </label>
                    <input
                      type="text"
                      className="dps-input"
                      value={String(
                        (
                          selectedNode.data.variables as
                            | Record<string, unknown>
                            | undefined
                        )?.topic || '',
                      )}
                      onChange={handleStartTopicChange}
                      placeholder="Nhập chủ đề podcast..."
                    />
                  </div>
                )}

                {selectedNode.type === 'podcast.scenario' && (
                  <>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>
                        Kịch bản (Scenario Library)
                      </label>
                      <select
                        className="dps-select"
                        value={String(selectedNode.data.scenarioId || '')}
                        onChange={handleScenarioSelectChange}
                      >
                        <option value="">-- Chọn kịch bản --</option>
                        {activeScenarios.map((s) => (
                          <option key={s.id || s.title} value={s.id || ''}>
                            {s.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className={styles.checkboxRow}>
                      <input
                        type="checkbox"
                        checked={selectedNode.data.continueChatSession !== false}
                        onChange={handleContinueSessionChange}
                      />
                      <span>Nối tiếp conversationKey của Project</span>
                    </label>
                  </>
                )}

                {selectedNode.type === 'podcast.script-split' && (
                  <>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>
                        Số đoạn chia (chunkCount)
                      </label>
                      <input
                        type="number"
                        className="dps-input"
                        min={1}
                        value={Number(selectedNode.data.chunkCount || 5)}
                        onChange={handleChunkCountChange}
                      />
                    </div>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>
                        Giới hạn ký tự / đoạn (charLimit)
                      </label>
                      <input
                        type="number"
                        className="dps-input"
                        min={100}
                        value={Number(selectedNode.data.charLimit || 450)}
                        onChange={handleCharLimitChange}
                      />
                    </div>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>
                        Số dòng gối đầu (overlapLines)
                      </label>
                      <input
                        type="number"
                        className="dps-input"
                        min={0}
                        value={Number(selectedNode.data.overlapLines || 0)}
                        onChange={handleOverlapLinesChange}
                      />
                    </div>
                  </>
                )}

                {selectedNode.type === 'podcast.tts-chunk' && (
                  <>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Speech Profile</label>
                      <select
                        className="dps-select"
                        value={String(selectedNode.data.profileName || '')}
                        onChange={handleProfileSelectChange}
                      >
                        <option value="">
                          Mặc định ({profiles?.activeProfileName || 'auto'})
                        </option>
                        {profileNames.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Temperature</label>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={2}
                        className="dps-input"
                        value={Number(selectedNode.data.temperature ?? 1)}
                        onChange={handleTemperatureChange}
                      />
                    </div>
                  </>
                )}

                {selectedNode.type === 'flow.for-each' && (
                  <>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>
                        Concurrency (1-2 luồng)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={2}
                        className="dps-input"
                        value={Number(selectedNode.data.concurrency || 1)}
                        onChange={handleConcurrencyChange}
                      />
                    </div>
                    <label className={styles.checkboxRow}>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedNode.data.continueOnError)}
                        onChange={handleContinueOnErrorChange}
                      />
                      <span>Tiếp tục các chunk khác nếu 1 chunk lỗi</span>
                    </label>
                  </>
                )}

                {(selectedNode.type === 'flow.evaluate' ||
                  selectedNode.type === 'flow.condition') && (
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>
                      Biểu thức JS Sandbox
                    </label>
                    <textarea
                      className={`dps-textarea ${styles.codeTextarea}`}
                      value={String(selectedNode.data.expression || '')}
                      onChange={handleExpressionChange}
                      placeholder="Ví dụ: data.length > 0"
                    />
                    <span className={styles.fieldHint}>
                      Biến có sẵn: data, vars, item, index, input, outputs.
                    </span>
                  </div>
                )}

                {selectedNode.type === 'flow.template' && (
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>Nội dung Template</label>
                    <textarea
                      className={`dps-textarea ${styles.codeTextarea}`}
                      value={String(selectedNode.data.template || '')}
                      onChange={handleTemplateChange}
                      placeholder="Chủ đề: {{vars.topic}}"
                    />
                  </div>
                )}

                {selectedNode.type === 'flow.variable' && (
                  <>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Tên biến</label>
                      <input
                        type="text"
                        className="dps-input"
                        value={String(selectedNode.data.variableName || '')}
                        onChange={handleVariableNameChange}
                      />
                    </div>
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>Giá trị mặc định</label>
                      <input
                        type="text"
                        className="dps-input"
                        value={String(selectedNode.data.initialValue ?? '')}
                        onChange={handleInitialValueChange}
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </div>
          </aside>
        )}
      </div>
    </div>
  );
};
