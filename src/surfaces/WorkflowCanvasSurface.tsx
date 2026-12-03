import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  addEdge,
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  PanOnScrollMode,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeTypes,
  type FinalConnectionState,
  type NodeMouseHandler,
  type NodeTypes,
  type OnConnectStart,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Activity,
  AlertTriangle,
  BookmarkPlus,
  ChevronDown,
  Copy,
  ExternalLink,
  LayoutGrid,
  Link2,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Square,
  StickyNote,
  Trash2,
  Undo2,
  UserCheck,
} from 'lucide-react';
import type {
  CapCutDraftSummary,
  CapCutStorageSettings,
  FlowLibraryItem,
  FlowNodeSpec,
  FlowNodeType,
  ForEachInputFormat,
  JsonExtractField,
  ProjectData,
  ProjectImageFileSummary,
  ProjectTextFileSummary,
  ProjectWorkflowState,
  ScenarioDateTimeFormat,
  ScenarioLibraryData,
  ScenarioVariableBinding,
  ScenarioVariableMode,
  SpeechProfile,
  SpeechProfilesData,
  SrtValidateRunEntry,
  SrtValidateRuntimeSummary,
  SrtValidationReport,
  WebGatewayModel,
  WorkflowActivityState,
  WorkflowForEachIterationItem,
  WorkflowGraph,
  WorkflowGraphNodeData,
  WorkflowRuntimeState,
} from '../types';
import { Button } from '../components/Button';
import { CodeEditorField } from '../components/CodeEditorField';
import { DataTreeViewer } from '../components/DataTreeViewer';
import { PromptCodeEditor } from '../components/PromptCodeEditor';
import {
  ConditionVisualBuilder,
  EvaluateVisualBuilder,
  ScenarioSchemaBuilder,
} from '../components/NoCodeFieldBuilders';
import { WorkflowRunDrawer } from '../components/WorkflowRunDrawer';
import { ProjectFlowTabs } from '../components/ProjectFlowTabs';
import { getRuntimeStatusMeta } from '../utils/flowTabHelpers';
import type { CodePresetItem } from '../utils/codeSyntax';
import { resolveUiProjectTextConfig } from '../utils/projectTextModel';
import {
  buildProjectMediaUrl,
  extractDisplayImageItems,
  formatImageMetaLine,
} from '../utils/imageAssets';
import {
  FlowBlockNode,
  type FlowBlockNodeType,
} from '../components/flow/FlowBlockNode';
import { FlowDeletableEdge } from '../components/flow/FlowDeletableEdge';
import {
  FlowNodeActionsProvider,
  type UpstreamSampleInfo,
} from '../components/flow/FlowNodeActionsContext';
import { ForEachIterationsPanel } from '../components/flow/ForEachIterationsPanel';
import { SrtValidateInspectorPanel } from '../components/flow/SrtValidateInspectorPanel';
import { BlockSearchPalette } from '../components/flow/BlockSearchPalette';
import { BlockTypeIcon } from '../components/flow/BlockTypeIcon';
import { JsonTreePicker } from '../components/flow/JsonTreePicker';
import { VariableTypeSelect } from '../components/flow/VariableTypeSelect';
import {
  FLOW_BLOCK_BY_TYPE,
  formatCapCutDraftOptionLabel,
  pickBestTargetHandle,
  resolveBlockMetadata,
  type BlockVisualTone,
} from '../components/flow/blockCatalog';
import { computeAutoLayout } from '../utils/autoLayout';
import { extractScenarioConfigurableVariables } from '../utils/promptVariables';
import {
  buildSampleFromSchemaOrJson,
  parseJsonLenient,
  validateSchemaTextSyntax,
} from '../utils/jsonPath';
import {
  buildUpdatedBindingMap,
  DATE_TIME_FORMAT_OPTIONS,
  isTruthyVariableValue,
  resolveVariableMode,
  shouldAutoSwitchToJsonOnConnect,
} from '../utils/scenarioVariableBindings';
import { computeRunningPathEdgeIds } from '../utils/runningPath';
import styles from './WorkflowCanvasSurface.module.css';

const EVALUATE_CODE_PRESETS: CodePresetItem[] = [
  {
    id: 'eval-obj-to-array',
    label: 'Gom 3 thuộc tính JSON → Mảng',
    description:
      'Lấy [prompt_1, prompt_2, prompt_3] cho ForEach (hỗ trợ cả JSON string & object)',
    code: "((obj) => [obj.prompt_1, obj.prompt_2, obj.prompt_3].filter(Boolean))(typeof data === 'string' ? JSON.parse(data) : (data || {}))",
  },
  {
    id: 'eval-parse-json',
    label: 'Parse chuỗi JSON đầu vào',
    description: 'Chuyển JSON string từ Scenario sang object/array',
    code: "typeof data === 'string' ? JSON.parse(data) : data",
  },
  {
    id: 'eval-object-values',
    label: 'Lấy mọi giá trị thuộc tính → Mảng',
    description: 'Object.values(data) lọc giá trị rỗng',
    code: "Object.values(typeof data === 'string' ? JSON.parse(data) : (data || {})).filter(Boolean)",
  },
  {
    id: 'eval-filter-array',
    label: 'Lọc mảng theo điều kiện',
    description: 'Giữ lại các phần tử khác rỗng trong mảng data',
    code: 'Array.isArray(data) ? data.filter((x) => Boolean(x)) : []',
  },
];

const CONDITION_CODE_PRESETS: CodePresetItem[] = [
  {
    id: 'cond-non-empty',
    label: 'Kiểm tra khác rỗng',
    description: 'True khi chuỗi hoặc mảng có dữ liệu',
    code: 'Boolean(data) && (typeof data === "string" ? data.trim().length > 0 : Array.isArray(data) ? data.length > 0 : true)',
  },
  {
    id: 'cond-array-len',
    label: 'Mảng có từ 1 phần tử trở lên',
    description: 'Kiểm tra độ dài danh sách đầu vào',
    code: 'Array.isArray(data) && data.length > 0',
  },
  {
    id: 'cond-json-flag',
    label: 'Kiểm tra cờ trong JSON (data.ok)',
    description: 'True khi thuộc tính data.ok === true',
    code: 'Boolean(data && data.ok === true)',
  },
];

const JSON_SCHEMA_PRESETS: CodePresetItem[] = [
  {
    id: 'schema-3-prompts',
    label: 'Schema 3 Prompt ảnh (object)',
    description: 'Bắt buộc trả đúng 3 thuộc tính prompt_1, prompt_2, prompt_3',
    code: JSON.stringify(
      {
        type: 'object',
        required: ['prompt_1', 'prompt_2', 'prompt_3'],
        properties: {
          prompt_1: { type: 'string' },
          prompt_2: { type: 'string' },
          prompt_3: { type: 'string' },
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'schema-prompts-array',
    label: 'Schema danh sách prompts[] (mảng)',
    description: 'Trả mảng chuỗi prompts dùng trực tiếp cho ForEach',
    code: JSON.stringify(
      {
        type: 'object',
        required: ['prompts'],
        properties: {
          prompts: { type: 'array', items: { type: 'string' } },
        },
      },
      null,
      2,
    ),
  },
];

const JSON_VARIABLE_PRESETS: CodePresetItem[] = [
  {
    id: 'var-json-prompts',
    label: 'Object 3 prompt mẫu',
    description: 'Cấu trúc 3 thuộc tính prompt_1, prompt_2, prompt_3',
    code: JSON.stringify(
      {
        prompt_1: 'Prompt ảnh 1',
        prompt_2: 'Prompt ảnh 2',
        prompt_3: 'Prompt ảnh 3',
      },
      null,
      2,
    ),
  },
];

const DEFAULT_SPLIT_REGEX_RULES: Array<{
  pattern: string;
  replacement: string;
  enabled: boolean;
}> = [
  {
    pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*',
    replacement: '',
    enabled: true,
  },
  { pattern: '\\n\\n', replacement: '\\n', enabled: true },
  { pattern: '：', replacement: ':', enabled: true },
];

const DEFAULT_SPLIT_REGEX_RULES_TEXT = JSON.stringify(
  DEFAULT_SPLIT_REGEX_RULES,
  null,
  2,
);

const SPLIT_REGEX_PRESETS: CodePresetItem[] = [
  {
    id: 'split-regex-default',
    label: 'Mặc định (lọc 6 nhân vật + chuẩn hóa)',
    description: 'Giữ các nhân vật mặc định, gộp dòng trống và đổi ： thành :',
    code: DEFAULT_SPLIT_REGEX_RULES_TEXT,
  },
  {
    id: 'split-regex-no-speaker-filter',
    label: 'Không lọc tên nhân vật',
    description: 'Chỉ gộp dòng trống kép và chuẩn hóa dấu ： thành :',
    code: JSON.stringify(
      [
        { pattern: '\\n\\n', replacement: '\\n', enabled: true },
        { pattern: '：', replacement: ':', enabled: true },
      ],
      null,
      2,
    ),
  },
  {
    id: 'split-regex-strip-markdown',
    label: 'Bỏ markdown ** + lọc mặc định',
    description: 'Xóa cặp dấu ** rồi chạy bộ lọc nhân vật mặc định',
    code: JSON.stringify(
      [
        { pattern: '\\*\\*', replacement: '', enabled: true },
        ...DEFAULT_SPLIT_REGEX_RULES,
      ],
      null,
      2,
    ),
  },
];

function parseRegexRulesJson(raw: string):
  | {
      ok: true;
      rules: Array<{ pattern: string; replacement: string; enabled: boolean }>;
    }
  | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Quy tắc Regex phải là mảng JSON (dùng [] nếu không áp dụng rule nào).',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'JSON không hợp lệ.',
    };
  }
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'Quy tắc Regex phải là mảng JSON: [{ "pattern": "...", "replacement": "...", "enabled": true }].',
    };
  }
  const normalized: Array<{ pattern: string; replacement: string; enabled: boolean }> = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const item = parsed[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        ok: false,
        error: `Phần tử #${i + 1} phải là object { pattern, replacement, enabled }.`,
      };
    }
    const record = item as Record<string, unknown>;
    if (typeof record.pattern !== 'string') {
      return {
        ok: false,
        error: `Phần tử #${i + 1} thiếu thuộc tính "pattern" dạng chuỗi.`,
      };
    }
    if (record.replacement !== undefined && typeof record.replacement !== 'string') {
      return {
        ok: false,
        error: `Phần tử #${i + 1} có "replacement" không phải chuỗi.`,
      };
    }
    if (record.enabled !== undefined && typeof record.enabled !== 'boolean') {
      return {
        ok: false,
        error: `Phần tử #${i + 1} có "enabled" không phải boolean.`,
      };
    }
    if (record.enabled !== false && record.pattern) {
      try {
        new RegExp(record.pattern, 'gm');
      } catch (regexErr) {
        return {
          ok: false,
          error: `Regex ở phần tử #${i + 1} không hợp lệ: ${
            regexErr instanceof Error ? regexErr.message : String(regexErr)
          }`,
        };
      }
    }
    normalized.push({
      pattern: record.pattern,
      replacement: typeof record.replacement === 'string' ? record.replacement : '',
      enabled: record.enabled !== false,
    });
  }
  return { ok: true, rules: normalized };
}

export interface WorkflowCanvasSurfaceProps {
  project: ProjectData;
  flowLibrary: FlowLibraryItem[];
  scenarioLibrary: ScenarioLibraryData;
  profiles: SpeechProfilesData | null;
  onRefreshFlowLibrary: () => Promise<void>;
  onOpenConversationsTab?: () => void;
  onNotify: (message: string) => void;
}

interface PendingConnectionSource {
  source: string;
  sourceHandle: string | null;
}

interface PaletteState {
  open: boolean;
  anchorScreen: { x: number; y: number } | null;
  flowPosition: { x: number; y: number } | null;
  sourceConnection: PendingConnectionSource | null;
}

interface HistorySnapshot {
  nodes: FlowBlockNodeType[];
  edges: Edge[];
}

const MAX_HISTORY_STEPS = 30;

const FLOW_NODE_COMPONENT_MAP: Record<FlowNodeType, typeof FlowBlockNode> = {
  'flow.start': FlowBlockNode,
  'flow.variable': FlowBlockNode,
  'flow.template': FlowBlockNode,
  'flow.evaluate': FlowBlockNode,
  'flow.condition': FlowBlockNode,
  'flow.for-each': FlowBlockNode,
  'flow.collect': FlowBlockNode,
  'flow.human-review': FlowBlockNode,
  'flow.display': FlowBlockNode,
  'flow.notify': FlowBlockNode,
  'flow.note': FlowBlockNode,
  'flow.json-extract': FlowBlockNode,
  'flow.file-read': FlowBlockNode,
  'flow.file-write': FlowBlockNode,
  'flow.speaker-split': FlowBlockNode,
  'podcast.scenario': FlowBlockNode,
  'podcast.send-prompt': FlowBlockNode,
  'podcast.chat-session': FlowBlockNode,
  'podcast.script-split': FlowBlockNode,
  'podcast.subtitle-merge': FlowBlockNode,
  'podcast.json-to-srt': FlowBlockNode,
  'podcast.capcut-parser': FlowBlockNode,
  'podcast.srt-validate': FlowBlockNode,
  'podcast.tts-chunk': FlowBlockNode,
  'podcast.image-generate': FlowBlockNode,
};

const nodeTypes: NodeTypes = FLOW_NODE_COMPONENT_MAP as unknown as NodeTypes;

const edgeTypes: EdgeTypes = {
  smoothstep: FlowDeletableEdge,
  default: FlowDeletableEdge,
};

const DEFAULT_EDGE_OPTIONS = {
  type: 'smoothstep',
};

const FIT_VIEW_OPTIONS = {
  padding: 0.2,
};

const DELETE_KEYS = ['Backspace', 'Delete'];

const REACT_FLOW_PRO_OPTIONS = {
  hideAttribution: true,
};

const INSPECTOR_TONE_CLASS: Record<BlockVisualTone, string> = {
  scenario: styles.toneScenario,
  split: styles.toneSplit,
  tts: styles.toneTts,
  image: styles.toneImage,
  logic: styles.toneLogic,
  output: styles.toneOutput,
};

const CONTROL_EDGE_HANDLES = new Set([
  'trigger',
  'done',
  'true',
  'false',
  'approved',
  'rejected',
]);

function isControlEdgeHandles(
  sourceHandle?: string | null,
  targetHandle?: string | null,
): boolean {
  return (
    CONTROL_EDGE_HANDLES.has(String(sourceHandle || '').trim()) ||
    CONTROL_EDGE_HANDLES.has(String(targetHandle || '').trim())
  );
}

function computeSrtValidateRuntimeSummary(
  activities: WorkflowActivityState[] | undefined,
): SrtValidateRuntimeSummary | undefined {
  if (!activities || activities.length === 0) return undefined;
  let total = 0;
  let validCount = 0;
  let invalidCount = 0;
  let totalErrors = 0;
  let fixableCount = 0;
  for (const act of activities) {
    const out = (act.output || {}) as {
      report?: SrtValidationReport;
      invalid?: SrtValidationReport;
    };
    const report = out.report || out.invalid;
    if (!report) continue;
    total += 1;
    if (report.isValid) {
      validCount += 1;
    } else {
      invalidCount += 1;
    }
    totalErrors += Number(report.errorCount || 0);
    fixableCount += Number(report.fixableCount || 0);
  }
  if (total === 0) return undefined;
  return { total, validCount, invalidCount, totalErrors, fixableCount };
}

function filterEffectiveActivityStates(
  nodeStates: WorkflowActivityState[] | undefined,
  retryBaselineCounts: Record<string, number> | undefined,
): WorkflowActivityState[] {
  const list = nodeStates || [];
  if (!retryBaselineCounts || Object.keys(retryBaselineCounts).length === 0) {
    return list;
  }
  const seenCounts = new Map<string, number>();
  const effective: WorkflowActivityState[] = [];
  for (const act of list) {
    const nextIdx = (seenCounts.get(act.activityId) || 0) + 1;
    seenCounts.set(act.activityId, nextIdx);
    const baseline = retryBaselineCounts[act.activityId];
    if (typeof baseline === 'number' && nextIdx <= baseline) {
      continue;
    }
    effective.push(act);
  }
  return effective;
}

function buildActivityStateIndex(
  nodeStates: WorkflowActivityState[] | undefined,
  retryBaselineCounts?: Record<string, number>,
) {
  const effectiveStates = filterEffectiveActivityStates(
    nodeStates,
    retryBaselineCounts,
  );
  const actMap = new Map<string, WorkflowActivityState>();
  const actsByNodeId = new Map<string, WorkflowActivityState[]>();
  for (const act of effectiveStates) {
    actMap.set(act.activityId, act);
    const list = actsByNodeId.get(act.activityId);
    if (list) {
      list.push(act);
    } else {
      actsByNodeId.set(act.activityId, [act]);
    }
  }
  return { actMap, actsByNodeId, effectiveStates };
}

function toReactFlowNodes(
  graph: WorkflowGraph,
  specs: Record<string, FlowNodeSpec>,
  runtimeState: WorkflowRuntimeState | null,
  scenarioTitleById: Map<string, string>,
): FlowBlockNodeType[] {
  const { actMap, actsByNodeId } = buildActivityStateIndex(
    runtimeState?.nodeStates,
    runtimeState?.retryBaselineCounts,
  );

  return (graph.nodes || []).map((node) => {
    const act = actMap.get(node.id);
    const scenarioId = String(node.data?.scenarioId || '');
    return {
      id: node.id,
      type: node.type,
      position: node.position,
      data: {
        ...node.data,
        spec: specs[node.type],
        runtimeStatus: act?.status,
        runtimeMessage: act?.progress?.message || act?.error?.message,
        runtimeInputPreview: act?.metadata?.inputPreview,
        runtimeOutput: act?.output ?? null,
        runtimeSrtSummary:
          node.type === 'podcast.srt-validate'
            ? computeSrtValidateRuntimeSummary(actsByNodeId.get(node.id))
            : undefined,
        displayOutputData:
          node.type === 'flow.display'
            ? runtimeState?.displayOutputs?.[node.id]?.data
            : undefined,
        runtimeError: act?.error ?? null,
        scenarioTitle: scenarioId ? scenarioTitleById.get(scenarioId) : undefined,
      },
    };
  });
}

function toReactFlowEdges(
  graph: WorkflowGraph,
  runtimeState: WorkflowRuntimeState | null = null,
): Edge[] {
  const effectiveStates = filterEffectiveActivityStates(
    runtimeState?.nodeStates,
    runtimeState?.retryBaselineCounts,
  );
  const runningPathEdgeIds = computeRunningPathEdgeIds(
    graph.edges || [],
    effectiveStates,
    runtimeState?.instance.status,
  );
  return (graph.edges || []).map((edge) => {
    const isRunningPath = runningPathEdgeIds.has(edge.id);
    const isControlEdge = isControlEdgeHandles(
      edge.sourceHandle,
      edge.targetHandle,
    );
    return {
      id: edge.id,
      type: 'smoothstep',
      source: edge.source,
      sourceHandle: edge.sourceHandle,
      target: edge.target,
      targetHandle: edge.targetHandle,
      animated: isRunningPath,
      zIndex: isRunningPath ? 10 : 0,
      data: { isRunningPath, isControlEdge },
      label:
        edge.sourceHandle === 'true' ||
        edge.sourceHandle === 'false' ||
        edge.sourceHandle === 'valid' ||
        edge.sourceHandle === 'invalid' ||
        edge.sourceHandle === 'approved' ||
        edge.sourceHandle === 'rejected' ||
        edge.sourceHandle === 'item' ||
        edge.sourceHandle === 'done'
          ? edge.sourceHandle
          : undefined,
    };
  });
}

function stripNodeRuntimePayload(nodes: FlowBlockNodeType[]): WorkflowGraph['nodes'] {
  return nodes.map((node) => {
    const cleanData: WorkflowGraphNodeData = { ...node.data };
    delete cleanData.spec;
    delete cleanData.runtimeStatus;
    delete cleanData.runtimeMessage;
    delete cleanData.runtimeInputPreview;
    delete cleanData.runtimeOutput;
    delete cleanData.runtimeSrtSummary;
    delete cleanData.displayOutputData;
    delete cleanData.runtimeError;
    delete cleanData.scenarioTitle;
    return {
      id: node.id,
      type: (node.type || 'flow.variable') as FlowNodeType,
      position: node.position,
      data: cleanData,
    };
  });
}

function getClientCoords(
  event: MouseEvent | TouchEvent,
): { x: number; y: number } | null {
  if ('changedTouches' in event && event.changedTouches.length > 0) {
    return {
      x: event.changedTouches[0].clientX,
      y: event.changedTouches[0].clientY,
    };
  }
  if ('clientX' in event) {
    return { x: event.clientX, y: event.clientY };
  }
  return null;
}

const WorkflowCanvasInner: React.FC<WorkflowCanvasSurfaceProps> = ({
  project,
  flowLibrary,
  scenarioLibrary,
  profiles,
  onRefreshFlowLibrary,
  onOpenConversationsTab,
  onNotify,
}) => {
  const { screenToFlowPosition, fitView } = useReactFlow();

  const [specs, setSpecs] = useState<Record<string, FlowNodeSpec>>({});
  const [projectTextFiles, setProjectTextFiles] = useState<ProjectTextFileSummary[]>([]);
  const [projectImageFiles, setProjectImageFiles] = useState<ProjectImageFileSummary[]>([]);
  const [gatewayModels, setGatewayModels] = useState<WebGatewayModel[]>([]);
  const [defaultImageModel, setDefaultImageModel] = useState<string>('');
  const [defaultTextModel, setDefaultTextModel] = useState<string>('');
  const [defaultReasoning, setDefaultReasoning] = useState<'low' | 'medium' | 'high'>('high');
  const [capcutSettings, setCapcutSettings] = useState<CapCutStorageSettings | null>(
    null,
  );
  const [capcutDrafts, setCapcutDrafts] = useState<CapCutDraftSummary[]>([]);
  const [projectFlows, setProjectFlows] = useState<ProjectWorkflowState[]>([]);
  const [activeFlowId, setActiveFlowId] = useState<string | null>(null);
  const activeFlowIdRef = useRef<string | null>(null);
  activeFlowIdRef.current = activeFlowId;
  const [flowName, setFlowName] = useState('Podcast Flow');
  const [sourceDefinitionId, setSourceDefinitionId] = useState<string | null>(
    null,
  );
  const [draftRevision, setDraftRevision] = useState<number | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherSearch, setSwitcherSearch] = useState('');
  const [renameRequestToken, setRenameRequestToken] = useState(0);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [saveAsModalOpen, setSaveAsModalOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState('');
  const [saveAsChannelTag, setSaveAsChannelTag] = useState('');
  const [saveAsDescription, setSaveAsDescription] = useState('');
  const [saveAsResetInputs, setSaveAsResetInputs] = useState(true);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowBlockNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [runtimeState, setRuntimeState] =
    useState<WorkflowRuntimeState | null>(null);
  const [srtValidateBusyKey, setSrtValidateBusyKey] = useState<string | null>(
    null,
  );
  const [srtValidateBanner, setSrtValidateBanner] = useState<{
    tone: 'success' | 'warning' | 'danger' | 'info';
    message: string;
  } | null>(null);

  const [paletteState, setPaletteState] = useState<PaletteState>({
    open: false,
    anchorScreen: null,
    flowPosition: null,
    sourceConnection: null,
  });

  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorJsonPickerVar, setInspectorJsonPickerVar] = useState<
    string | null
  >(null);
  const [inspectorFlowVarPickerOpen, setInspectorFlowVarPickerOpen] =
    useState(false);
  const [inspectorExtractPickerIdx, setInspectorExtractPickerIdx] = useState<
    number | null
  >(null);
  const [regexRulesDraft, setRegexRulesDraft] = useState<{
    nodeId: string;
    text: string;
    baseJson: string;
    error: string | null;
  } | null>(null);
  const [runDrawerOpen, setRunDrawerOpen] = useState(false);
  const [reviewInitialText, setReviewInitialText] = useState('');
  const [reviewFeedback, setReviewFeedback] = useState('');
  const [reviewEditedText, setReviewEditedText] = useState('');
  const lastOpenedWaitingExecRef = useRef<string | null>(null);
  const lastWaitingSelectedImgRef = useRef<string | null>(null);
  const userCollapsedRunIdRef = useRef<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [retryingNodeId, setRetryingNodeId] = useState<string | null>(null);
  const [inspectorIoTab, setInspectorIoTab] = useState<'output' | 'input'>('output');
  const inspectorFieldPrefix = useId();
  const [speakerSplitMaxCharsBlurred, setSpeakerSplitMaxCharsBlurred] =
    useState(false);

  useEffect(() => {
    setSpeakerSplitMaxCharsBlurred(false);
  }, [selectedNodeId]);

  const [historyCounts, setHistoryCounts] = useState({ past: 0, future: 0 });
  const historyPastRef = useRef<HistorySnapshot[]>([]);
  const historyFutureRef = useRef<HistorySnapshot[]>([]);
  const nodesRef = useRef<FlowBlockNodeType[]>(nodes);
  const edgesRef = useRef<Edge[]>(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;

  const pendingSourceRef = useRef<PendingConnectionSource | null>(null);
  const canvasFrameRef = useRef<HTMLDivElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const saveMenuRef = useRef<HTMLDivElement | null>(null);

  const pushHistory = useCallback(() => {
    historyPastRef.current = [
      ...historyPastRef.current.slice(-(MAX_HISTORY_STEPS - 1)),
      { nodes: nodesRef.current, edges: edgesRef.current },
    ];
    historyFutureRef.current = [];
    setHistoryCounts({
      past: historyPastRef.current.length,
      future: 0,
    });
    setIsDirty(true);
  }, []);

  const handleUndo = useCallback(() => {
    const past = historyPastRef.current;
    if (past.length === 0) return;
    const prevSnapshot = past[past.length - 1];
    historyPastRef.current = past.slice(0, -1);
    historyFutureRef.current = [
      ...historyFutureRef.current.slice(-(MAX_HISTORY_STEPS - 1)),
      { nodes: nodesRef.current, edges: edgesRef.current },
    ];
    setNodes(prevSnapshot.nodes);
    setEdges(prevSnapshot.edges);
    setIsDirty(true);
    setHistoryCounts({
      past: historyPastRef.current.length,
      future: historyFutureRef.current.length,
    });
  }, [setEdges, setNodes]);

  const handleRedo = useCallback(() => {
    const future = historyFutureRef.current;
    if (future.length === 0) return;
    const nextSnapshot = future[future.length - 1];
    historyFutureRef.current = future.slice(0, -1);
    historyPastRef.current = [
      ...historyPastRef.current.slice(-(MAX_HISTORY_STEPS - 1)),
      { nodes: nodesRef.current, edges: edgesRef.current },
    ];
    setNodes(nextSnapshot.nodes);
    setEdges(nextSnapshot.edges);
    setIsDirty(true);
    setHistoryCounts({
      past: historyPastRef.current.length,
      future: historyFutureRef.current.length,
    });
  }, [setEdges, setNodes]);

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

  const refreshProjectTextFiles = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.listProjectTextFiles) return;
    try {
      const files = await api.listProjectTextFiles();
      setProjectTextFiles(Array.isArray(files) ? files : []);
    } catch {
      setProjectTextFiles([]);
    }
  }, []);

  const refreshProjectImageFiles = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.listProjectImageFiles) return;
    try {
      const files = await api.listProjectImageFiles();
      setProjectImageFiles(Array.isArray(files) ? files : []);
    } catch {
      setProjectImageFiles([]);
    }
  }, []);

  const refreshGatewayImageInfo = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const [settings, models] = await Promise.all([
        api.getGatewaySettings?.().catch(() => null),
        api.listGatewayModels?.().catch(() => []),
      ]);
      if (settings && typeof settings.defaultImageModel === 'string') {
        setDefaultImageModel(settings.defaultImageModel);
      }
      if (settings && typeof settings.defaultTextModel === 'string') {
        setDefaultTextModel(settings.defaultTextModel);
      }
      if (
        settings &&
        (settings.defaultReasoning === 'low' ||
          settings.defaultReasoning === 'medium' ||
          settings.defaultReasoning === 'high')
      ) {
        setDefaultReasoning(settings.defaultReasoning);
      }
      if (Array.isArray(models) && models.length > 0) {
        setGatewayModels(models);
      }
    } catch {
      // Gateway có thể đang tắt; giữ nguyên cache cũ
    }
  }, []);

  const handleOpenProjectPath = useCallback(
    (relativePath: string) => {
      const api = window.podcastStudioApi;
      if (!api?.openProjectPath || !relativePath) return;
      void api.openProjectPath(relativePath).catch((err) => {
        onNotify(
          err instanceof Error
            ? `Không thể mở tệp: ${err.message}`
            : 'Không thể mở tệp.',
        );
      });
    },
    [onNotify],
  );

  const refreshCapCutDrafts = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.getCapCutSettings || !api?.listCapCutDrafts) return;
    try {
      const [settings, listing] = await Promise.all([
        api.getCapCutSettings(),
        api.listCapCutDrafts(),
      ]);
      if (settings) setCapcutSettings(settings);
      setCapcutDrafts(Array.isArray(listing?.drafts) ? listing.drafts : []);
    } catch {
      setCapcutDrafts([]);
    }
  }, []);

  const loadWorkflowWorkspace = useCallback(
    async (requestedFlowId?: string | null) => {
      const api = window.podcastStudioApi;
      if (!api) return;

      try {
        const storageKey = `dps.activeFlow.${project.id}`;
        const rememberedFlowId =
          typeof window !== 'undefined'
            ? window.sessionStorage.getItem(storageKey)
            : null;

        const [nodeSpecs, flowsList] = await Promise.all([
          api.getFlowNodeSpecs(),
          api.listProjectFlows
            ? api.listProjectFlows(project.id)
            : api
                .getProjectFlow(project.id)
                .then((single) => (single ? [single] : [])),
        ]);

        const candidateId =
          requestedFlowId ?? activeFlowIdRef.current ?? rememberedFlowId;
        const chosenFlow =
          flowsList.find((item) => item.flowId === candidateId) ||
          flowsList[0] ||
          null;
        const resolvedFlowId = chosenFlow?.flowId || null;

        if (resolvedFlowId && typeof window !== 'undefined') {
          window.sessionStorage.setItem(storageKey, resolvedFlowId);
        }

        const latestRuntime = resolvedFlowId
          ? await api.getLatestProjectWorkflowState({
              projectId: project.id,
              flowId: resolvedFlowId,
            })
          : await api.getLatestProjectWorkflowState(project.id);

        setSpecs(nodeSpecs || {});
        setProjectFlows(flowsList);
        setActiveFlowId(resolvedFlowId);
        activeFlowIdRef.current = resolvedFlowId;
        setRuntimeState(latestRuntime || null);
        userCollapsedRunIdRef.current = null;
        if (
          latestRuntime?.instance?.status === 'waiting' &&
          latestRuntime.waitingTasks?.[0]
        ) {
          const task = latestRuntime.waitingTasks[0];
          const waitingData = task.metadata?.data;
          const initialText =
            typeof waitingData === 'string'
              ? waitingData
              : JSON.stringify(waitingData ?? '', null, 2);
          lastOpenedWaitingExecRef.current = task.executionId;
          setReviewInitialText(initialText);
          setReviewEditedText(initialText);
          setReviewFeedback('');
          setRunDrawerOpen(true);
        } else {
          lastOpenedWaitingExecRef.current = null;
          setRunDrawerOpen(false);
        }

        const graph = chosenFlow?.graph || (await api.getDefaultFlowTemplate());
        const resolvedName = chosenFlow?.name || 'Podcast Flow';
        setFlowName(resolvedName);
        setSourceDefinitionId(chosenFlow?.sourceDefinitionId ?? null);
        setDraftRevision(chosenFlow?.revision ?? null);
        setIsDirty(false);

        setNodes(
          toReactFlowNodes(graph, nodeSpecs || {}, latestRuntime, scenarioTitleById),
        );
        setEdges(toReactFlowEdges(graph, latestRuntime || null));
        setSelectedNodeId(null);
        historyPastRef.current = [];
        historyFutureRef.current = [];
        setHistoryCounts({ past: 0, future: 0 });
      } catch (error) {
        console.error('[WorkflowCanvasSurface] Lỗi tải workflow:', error);
      }
    },
    [project.id, scenarioTitleById, setEdges, setNodes],
  );

  useEffect(() => {
    activeFlowIdRef.current = null;
    void loadWorkflowWorkspace(null);
    void refreshProjectTextFiles();
    void refreshProjectImageFiles();
    void refreshCapCutDrafts();
    void refreshGatewayImageInfo();
  }, [
    loadWorkflowWorkspace,
    project.id,
    refreshCapCutDrafts,
    refreshGatewayImageInfo,
    refreshProjectImageFiles,
    refreshProjectTextFiles,
  ]);

  // Cập nhật tên scenario hiển thị trên các node khi library thay đổi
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

  // Phím tắt Cmd/Ctrl+Z & Cmd/Ctrl+Shift+Z khi focus không nằm trong ô nhập liệu
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleRedo, handleUndo]);

  const applyRuntimeStateToCanvas = useCallback(
    (state: WorkflowRuntimeState | null | undefined) => {
      if (!state) return;
      setRuntimeState(state);

      const { actMap, actsByNodeId, effectiveStates } = buildActivityStateIndex(
        state.nodeStates,
        state.retryBaselineCounts,
      );

      setNodes((curr) =>
        curr.map((n) => {
          const act = actMap.get(n.id);
          return {
            ...n,
            data: {
              ...n.data,
              runtimeStatus: act?.status,
              runtimeMessage: act?.progress?.message || act?.error?.message,
              runtimeInputPreview: act?.metadata?.inputPreview,
              runtimeOutput: act?.output ?? null,
              runtimeSrtSummary:
                n.type === 'podcast.srt-validate'
                  ? computeSrtValidateRuntimeSummary(actsByNodeId.get(n.id))
                  : undefined,
              displayOutputData:
                n.type === 'flow.display'
                  ? state.displayOutputs?.[n.id]?.data
                  : undefined,
              runtimeError: act?.error ?? null,
            },
          };
        }),
      );

      const runningPathEdgeIds = computeRunningPathEdgeIds(
        edgesRef.current,
        effectiveStates,
        state.instance.status,
      );
      setEdges((curr) =>
        curr.map((e) => {
          const isRunningPath = runningPathEdgeIds.has(e.id);
          const isControlEdge = isControlEdgeHandles(
            e.sourceHandle,
            e.targetHandle,
          );
          return {
            ...e,
            animated: isRunningPath,
            zIndex: isRunningPath ? 10 : 0,
            data: { ...(e.data || {}), isRunningPath, isControlEdge },
          };
        }),
      );

      if (state.instance.status === 'waiting' && state.waitingTasks?.[0]) {
        const task = state.waitingTasks[0];
        const waitingData = task.metadata?.data;
        const nextSelectedImg =
          typeof task.metadata?.selectedImageRelativePath === 'string'
            ? task.metadata.selectedImageRelativePath
            : null;
        if (lastOpenedWaitingExecRef.current !== task.executionId) {
          lastOpenedWaitingExecRef.current = task.executionId;
          lastWaitingSelectedImgRef.current = nextSelectedImg;
          userCollapsedRunIdRef.current = null;
          const initialText =
            typeof waitingData === 'string'
              ? waitingData
              : JSON.stringify(waitingData ?? '', null, 2);
          setReviewInitialText(initialText);
          setReviewEditedText(initialText);
          setReviewFeedback('');
          setSelectedNodeId(task.activityId);
          setRunDrawerOpen(true);
        } else if (
          nextSelectedImg &&
          lastWaitingSelectedImgRef.current !== nextSelectedImg
        ) {
          lastWaitingSelectedImgRef.current = nextSelectedImg;
          const nextText =
            typeof waitingData === 'string'
              ? waitingData
              : JSON.stringify(waitingData ?? '', null, 2);
          setReviewInitialText(nextText);
          setReviewEditedText(nextText);
        }
      } else {
        lastOpenedWaitingExecRef.current = null;
        lastWaitingSelectedImgRef.current = null;
      }
    },
    [setEdges, setNodes],
  );

  // Đồng bộ trạng thái runtime & Project Flow khi nhận Domain Event từ Main Process
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.onDomainEvent) return;

    const unsubscribe = api.onDomainEvent((event) => {
      if (
        event.type === 'workflow.project-flow.updated' &&
        (!event.projectId || event.projectId === project.id)
      ) {
        if (event.origin === 'mcp') {
          void loadWorkflowWorkspace(activeFlowIdRef.current);
        } else if (api.listProjectFlows) {
          void api.listProjectFlows(project.id).then((list) => {
            setProjectFlows(list);
          });
        }
        return;
      }
      if (
        event.type === 'project.files.changed' &&
        (!event.projectId || event.projectId === project.id)
      ) {
        void refreshProjectTextFiles();
        void refreshProjectImageFiles();
        return;
      }
      if (event.type === 'gateway.settings.changed') {
        void refreshGatewayImageInfo();
        return;
      }
      if (event.type === 'capcut.settings.changed') {
        void refreshCapCutDrafts();
        return;
      }
      if (event.projectId && event.projectId !== project.id) return;
      if (
        event.type.startsWith('workflow.') ||
        event.type.startsWith('execution.')
      ) {
        const currentFlowId = activeFlowIdRef.current;
        void api
          .getLatestProjectWorkflowState(
            currentFlowId
              ? { projectId: project.id, flowId: currentFlowId }
              : project.id,
          )
          .then((state) => {
            if (
              state?.instance?.projectFlowId &&
              currentFlowId &&
              state.instance.projectFlowId !== currentFlowId
            ) {
              return;
            }
            applyRuntimeStateToCanvas(state);
          });
      }
    });

    return () => unsubscribe();
  }, [
    applyRuntimeStateToCanvas,
    loadWorkflowWorkspace,
    project.id,
    refreshCapCutDrafts,
    refreshGatewayImageInfo,
    refreshProjectImageFiles,
    refreshProjectTextFiles,
  ]);

  // Đóng popover Thêm Flow & Save Menu khi click ra ngoài (kể cả vùng canvas React Flow), Tab ra ngoài hoặc nhấn Escape
  useEffect(() => {
    if (!switcherOpen && !saveMenuOpen) return;

    const closeOutsideTarget = (target: Node | null) => {
      if (
        switcherOpen &&
        switcherRef.current &&
        (!target || !switcherRef.current.contains(target))
      ) {
        setSwitcherOpen(false);
      }
      if (
        saveMenuOpen &&
        saveMenuRef.current &&
        (!target || !saveMenuRef.current.contains(target))
      ) {
        setSaveMenuOpen(false);
      }
    };

    const handleOutsidePointerDown = (event: PointerEvent | MouseEvent) => {
      closeOutsideTarget(event.target as Node | null);
    };

    const handleOutsideFocusIn = (event: FocusEvent) => {
      closeOutsideTarget(event.target as Node | null);
    };

    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSwitcherOpen(false);
        setSaveMenuOpen(false);
      }
    };

    const handleWindowBlur = () => {
      setSwitcherOpen(false);
      setSaveMenuOpen(false);
    };

    // Dùng capture phase trên window để bắt sự kiện trước khi @xyflow/react (d3-zoom/drag) gọi stopPropagation
    window.addEventListener('pointerdown', handleOutsidePointerDown, true);
    window.addEventListener('mousedown', handleOutsidePointerDown, true);
    document.addEventListener('focusin', handleOutsideFocusIn, true);
    window.addEventListener('keydown', handleEsc);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      window.removeEventListener('mousedown', handleOutsidePointerDown, true);
      document.removeEventListener('focusin', handleOutsideFocusIn, true);
      window.removeEventListener('keydown', handleEsc);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [saveMenuOpen, switcherOpen]);

  const buildCurrentGraph = useCallback((): WorkflowGraph => {
    const cleanNodes = stripNodeRuntimePayload(nodesRef.current);
    const startNode = cleanNodes.find((n) => n.type === 'flow.start');
    return {
      schemaVersion: 1,
      variables:
        (startNode?.data?.variables as Record<string, unknown>) || {},
      nodes: cleanNodes,
      edges: edgesRef.current.map((e) => ({
        id: e.id,
        source: e.source,
        sourceHandle: e.sourceHandle || 'output',
        target: e.target,
        targetHandle: e.targetHandle || 'input',
      })),
    };
  }, []);

  const createFlowNode = useCallback(
    (type: FlowNodeType, position: { x: number; y: number }): FlowBlockNodeType => {
      const catalogItem = FLOW_BLOCK_BY_TYPE[type];
      const spec = specs[type] || (catalogItem
        ? {
            type: catalogItem.type,
            label: catalogItem.label,
            category: catalogItem.category,
            description: catalogItem.description,
            inputs: catalogItem.inputs,
            outputs: catalogItem.outputs,
            taskType: null,
          }
        : undefined);
      const id = `${type.replace(/\./g, '-')}-${Date.now().toString().slice(-4)}`;
      return {
        id,
        type,
        position,
        data: {
          ...(catalogItem?.defaultData || { label: type }),
          spec,
        },
      };
    },
    [specs],
  );

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      onNodesChange(changes);
      if (
        changes.some(
          (c) =>
            c.type === 'add' ||
            c.type === 'remove' ||
            (c.type === 'position' && c.dragging === false),
        )
      ) {
        setIsDirty(true);
      }
    },
    [onNodesChange],
  );

  const handleEdgesChange = useCallback(
    (changes: Parameters<typeof onEdgesChange>[0]) => {
      onEdgesChange(changes);
      if (changes.some((c) => c.type === 'add' || c.type === 'remove')) {
        setIsDirty(true);
      }
    },
    [onEdgesChange],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      pushHistory();
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            type: 'smoothstep',
            data: {
              isControlEdge: isControlEdgeHandles(
                connection.sourceHandle,
                connection.targetHandle,
              ),
            },
          },
          eds,
        ),
      );
      if (
        connection.target &&
        connection.targetHandle?.startsWith('var:')
      ) {
        const varName = connection.targetHandle.slice(4).trim();
        const sourceNode = nodesRef.current.find(
          (n) => n.id === connection.source,
        );
        const targetNode = nodesRef.current.find(
          (n) => n.id === connection.target,
        );
        if (varName && targetNode?.type === 'podcast.scenario') {
          const currentBindings =
            targetNode.data.variableBindings &&
            typeof targetNode.data.variableBindings === 'object' &&
            !Array.isArray(targetNode.data.variableBindings)
              ? (targetNode.data.variableBindings as Record<
                  string,
                  ScenarioVariableBinding
                >)
              : {};
          const currentMode = resolveVariableMode(currentBindings[varName]);
          if (
            currentMode === 'string' &&
            shouldAutoSwitchToJsonOnConnect(
              sourceNode
                ? {
                    type: sourceNode.type,
                    data: sourceNode.data as Record<string, unknown>,
                  }
                : undefined,
              connection.sourceHandle,
            )
          ) {
            setNodes((curr) =>
              curr.map((node) =>
                node.id === targetNode.id
                  ? {
                      ...node,
                      data: {
                        ...node.data,
                        variableBindings: buildUpdatedBindingMap(
                          currentBindings,
                          varName,
                          { mode: 'json' },
                        ),
                      },
                    }
                  : node,
              ),
            );
          }
        }
      } else if (connection.target && connection.targetHandle === 'value') {
        const sourceNode = nodesRef.current.find(
          (n) => n.id === connection.source,
        );
        const targetNode = nodesRef.current.find(
          (n) => n.id === connection.target,
        );
        if (
          targetNode?.type === 'flow.variable' &&
          targetNode.data?.mode !== 'get'
        ) {
          const currentBinding =
            targetNode.data.valueBinding &&
            typeof targetNode.data.valueBinding === 'object' &&
            !Array.isArray(targetNode.data.valueBinding)
              ? (targetNode.data.valueBinding as ScenarioVariableBinding)
              : {};
          const currentMode = resolveVariableMode(currentBinding);
          if (
            currentMode === 'string' &&
            shouldAutoSwitchToJsonOnConnect(
              sourceNode
                ? {
                    type: sourceNode.type,
                    data: sourceNode.data as Record<string, unknown>,
                  }
                : undefined,
              connection.sourceHandle,
            )
          ) {
            setNodes((curr) =>
              curr.map((node) =>
                node.id === targetNode.id
                  ? {
                      ...node,
                      data: {
                        ...node.data,
                        valueBinding: {
                          ...currentBinding,
                          mode: 'json',
                        },
                      },
                    }
                  : node,
              ),
            );
          }
        }
      }
      setIsDirty(true);
    },
    [pushHistory, setEdges, setNodes],
  );

  const handleConnectStart: OnConnectStart = useCallback(
    (_event, params) => {
      if (params.handleType === 'source' && params.nodeId) {
        pendingSourceRef.current = {
          source: params.nodeId,
          sourceHandle: params.handleId || null,
        };
      } else {
        pendingSourceRef.current = null;
      }
    },
    [],
  );

  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      const pending = pendingSourceRef.current;
      pendingSourceRef.current = null;

      if (connectionState.isValid) return;

      const sourceNodeId =
        connectionState.fromNode?.id || pending?.source || null;
      const sourceHandleId =
        connectionState.fromHandle?.id || pending?.sourceHandle || null;
      const isFromSource =
        connectionState.fromHandle?.type === 'source' || Boolean(pending);

      if (!sourceNodeId || !isFromSource) return;

      const coords = getClientCoords(event);
      if (!coords) return;

      const flowPosition = screenToFlowPosition(coords);
      setPaletteState({
        open: true,
        anchorScreen: coords,
        flowPosition,
        sourceConnection: {
          source: sourceNodeId,
          sourceHandle: sourceHandleId,
        },
      });
    },
    [screenToFlowPosition],
  );

  const handleOpenDockPalette = useCallback(() => {
    setPaletteState((prev) => {
      if (prev.open && !prev.anchorScreen) {
        return {
          open: false,
          anchorScreen: null,
          flowPosition: null,
          sourceConnection: null,
        };
      }
      const frame = canvasFrameRef.current?.getBoundingClientRect();
      const centerScreen = frame
        ? {
            x: frame.left + frame.width / 2,
            y: frame.top + frame.height / 2 - 40,
          }
        : { x: 480, y: 260 };

      return {
        open: true,
        anchorScreen: null,
        flowPosition: screenToFlowPosition(centerScreen),
        sourceConnection: null,
      };
    });
  }, [screenToFlowPosition]);

  const handleClosePalette = useCallback(() => {
    setPaletteState({
      open: false,
      anchorScreen: null,
      flowPosition: null,
      sourceConnection: null,
    });
  }, []);

  const handleSelectPaletteBlock = useCallback(
    (type: FlowNodeType) => {
      const targetPos = paletteState.flowPosition || {
        x: 240 + (nodesRef.current.length % 4) * 140,
        y: 140 + (nodesRef.current.length % 3) * 110,
      };

      pushHistory();
      const newNode = createFlowNode(type, targetPos);
      setNodes((curr) => [...curr, newNode]);

      if (paletteState.sourceConnection) {
        const { source, sourceHandle } = paletteState.sourceConnection;
        const targetHandle = pickBestTargetHandle(sourceHandle, type);
        if (targetHandle) {
          const newEdge: Edge = {
            id: `e-${source}-${newNode.id}-${Date.now().toString().slice(-4)}`,
            type: 'smoothstep',
            source,
            sourceHandle: sourceHandle || 'output',
            target: newNode.id,
            targetHandle,
            data: {
              isControlEdge: isControlEdgeHandles(sourceHandle, targetHandle),
            },
          };
          setEdges((eds) => addEdge(newEdge, eds));
        }
      }

      setSelectedNodeId(newNode.id);
      handleClosePalette();
    },
    [
      createFlowNode,
      handleClosePalette,
      paletteState.flowPosition,
      paletteState.sourceConnection,
      pushHistory,
      setEdges,
      setNodes,
    ],
  );

  const handleAddNote = useCallback(() => {
    const frame = canvasFrameRef.current?.getBoundingClientRect();
    const centerScreen = frame
      ? {
          x: frame.left + frame.width / 2 - 100,
          y: frame.top + frame.height / 2 + 80,
        }
      : { x: 380, y: 340 };
    pushHistory();
    const noteNode = createFlowNode('flow.note', screenToFlowPosition(centerScreen));
    setNodes((curr) => [...curr, noteNode]);
    setSelectedNodeId(noteNode.id);
  }, [createFlowNode, pushHistory, screenToFlowPosition, setNodes]);

  const handleUpdateNodeData = useCallback(
    (nodeId: string, patch: Record<string, unknown>) => {
      setIsDirty(true);
      setNodes((curr) =>
        curr.map((node) => {
          if (node.id !== nodeId) return node;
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
    [scenarioTitleById, setNodes],
  );

  const handleDuplicateNode = useCallback(
    (nodeId: string) => {
      const target = nodesRef.current.find((n) => n.id === nodeId);
      if (!target) return;
      pushHistory();
      const copyId = `${String(target.type || 'block').replace(/\./g, '-')}-${Date.now()
        .toString()
        .slice(-4)}`;
      const cloned: FlowBlockNodeType = {
        ...target,
        id: copyId,
        selected: false,
        position: {
          x: target.position.x + 36,
          y: target.position.y + 36,
        },
        data: {
          ...target.data,
          label: `${String(target.data.label || target.type)} (copy)`,
          runtimeStatus: undefined,
          runtimeMessage: undefined,
          runtimeInputPreview: undefined,
          runtimeOutput: null,
          displayOutputData: undefined,
          runtimeError: null,
        },
      };
      setNodes((curr) => [...curr, cloned]);
      setSelectedNodeId(copyId);
    },
    [pushHistory, setNodes],
  );

  const handleDeleteNodeById = useCallback(
    (nodeId: string) => {
      const target = nodesRef.current.find((n) => n.id === nodeId);
      if (!target) return;
      pushHistory();
      setNodes((curr) => curr.filter((n) => n.id !== nodeId));
      setEdges((curr) =>
        curr.filter((e) => e.source !== nodeId && e.target !== nodeId),
      );
      if (selectedNodeId === nodeId) {
        setSelectedNodeId(null);
      }
    },
    [pushHistory, selectedNodeId, setEdges, setNodes],
  );

  const handleDeleteEdgeById = useCallback(
    (edgeId: string) => {
      pushHistory();
      setEdges((curr) => curr.filter((e) => e.id !== edgeId));
    },
    [pushHistory, setEdges],
  );

  const handleOpenInspector = useCallback((nodeId: string) => {
    setSelectedNodeId(nodeId);
    setInspectorOpen(true);
  }, []);

  const handleOpenHumanReviewFromNode = useCallback((nodeId?: string) => {
    if (nodeId) {
      setSelectedNodeId(nodeId);
    }
    userCollapsedRunIdRef.current = null;
    setRunDrawerOpen(true);
  }, []);

  const handleRetryNode = useCallback(
    async (nodeId: string) => {
      const api = window.podcastStudioApi;
      const instanceId = runtimeState?.instance.instanceId;
      if (!api?.retryWorkflowNode || !instanceId) {
        onNotify('Chưa có lượt chạy trước đó để chạy lại block này.');
        return;
      }

      setRetryingNodeId(nodeId);
      setSelectedNodeId(nodeId);
      try {
        const graph = buildCurrentGraph();
        if (api.saveProjectFlow) {
          try {
            const saved = await api.saveProjectFlow({
              projectId: project.id,
              flowId: activeFlowId,
              name: flowName,
              graph,
              expectedRevision: draftRevision,
              sourceDefinitionId,
            });
            setDraftRevision(saved.revision);
            setIsDirty(false);
          } catch {
            // Vẫn tiếp tục retry với updatedGraph ngay cả khi draft chưa lưu được
          }
        }
        const updated = await api.retryWorkflowNode({
          instanceId,
          nodeId,
          updatedGraph: graph,
        });
        applyRuntimeStateToCanvas(updated);
        onNotify('Đang chạy lại từ block này...');
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Không thể chạy lại block này.',
        );
      } finally {
        setRetryingNodeId(null);
      }
    },
    [
      applyRuntimeStateToCanvas,
      activeFlowId,
      buildCurrentGraph,
      draftRevision,
      flowName,
      onNotify,
      project.id,
      runtimeState?.instance.instanceId,
      sourceDefinitionId,
    ],
  );

  const connectedHandlesByNodeId = useMemo<Record<string, string[]>>(() => {
    const map: Record<string, string[]> = {};
    for (const edge of edges) {
      if (!edge.target || !edge.targetHandle) continue;
      if (!map[edge.target]) map[edge.target] = [];
      if (!map[edge.target].includes(edge.targetHandle)) {
        map[edge.target].push(edge.targetHandle);
      }
    }
    return map;
  }, [edges]);

  const connectedOutputHandlesByNodeId = useMemo<Record<string, string[]>>(() => {
    const map: Record<string, string[]> = {};
    for (const edge of edges) {
      if (!edge.source || !edge.sourceHandle) continue;
      if (!map[edge.source]) map[edge.source] = [];
      if (!map[edge.source].includes(edge.sourceHandle)) {
        map[edge.source].push(edge.sourceHandle);
      }
    }
    return map;
  }, [edges]);

  interface UpstreamNodeMeta {
    id: string;
    type: string | undefined;
    label: string;
    outputMode: unknown;
    outputSchemaText: string;
    mode: unknown;
    variableName: string;
    runtimeOutput: Record<string, unknown> | undefined;
  }

  const upstreamNodesMetaRef = useRef<UpstreamNodeMeta[]>([]);

  const upstreamRelevantNodesSnapshot = useMemo<UpstreamNodeMeta[]>(() => {
    const prev = upstreamNodesMetaRef.current;
    const next: UpstreamNodeMeta[] = nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: String(n.data?.label || ''),
      outputMode: n.data?.outputMode,
      outputSchemaText: String(n.data?.outputSchemaText || ''),
      mode: n.data?.mode,
      variableName: String(n.data?.variableName || ''),
      runtimeOutput: n.data?.runtimeOutput as
        | Record<string, unknown>
        | undefined,
    }));
    if (
      prev.length === next.length &&
      next.every((item, i) => {
        const p = prev[i];
        return (
          p.id === item.id &&
          p.type === item.type &&
          p.label === item.label &&
          p.outputMode === item.outputMode &&
          p.outputSchemaText === item.outputSchemaText &&
          p.mode === item.mode &&
          p.variableName === item.variableName &&
          p.runtimeOutput === item.runtimeOutput
        );
      })
    ) {
      return prev;
    }
    upstreamNodesMetaRef.current = next;
    return next;
  }, [nodes]);

  const upstreamSamplesByNodeHandle = useMemo<
    Record<string, Record<string, UpstreamSampleInfo>>
  >(() => {
    const nodeById = new Map(
      upstreamRelevantNodesSnapshot.map((n) => [n.id, n]),
    );
    const result: Record<string, Record<string, UpstreamSampleInfo>> = {};

    const resolveNodePortSample = (
      sourceNodeId: string,
      sourceHandle: string,
      depth = 0,
    ): UpstreamSampleInfo | null => {
      if (depth > 3) return null;
      const src = nodeById.get(sourceNodeId);
      if (!src) return null;
      const sourceLabel = src.label || src.type || sourceNodeId;

      // 1. Ưu tiên runtimeOutput thực tế nếu đã chạy
      const rawOut = src.runtimeOutput;
      if (
        rawOut &&
        Object.prototype.hasOwnProperty.call(rawOut, sourceHandle) &&
        rawOut[sourceHandle] !== undefined &&
        rawOut[sourceHandle] !== null
      ) {
        const parsed = parseJsonLenient(rawOut[sourceHandle]);
        if (
          parsed.ok &&
          parsed.value !== null &&
          typeof parsed.value === 'object'
        ) {
          return {
            value: parsed.value,
            sourceLabel,
            origin: 'runtime',
          };
        }
      }

      // 2. Fallback sang JSON Schema / Mẫu Output đã khai báo trên Run Scenario hoặc Send Prompt
      if (
        ((src.type === 'podcast.scenario' && sourceHandle === 'script') ||
          (src.type === 'podcast.send-prompt' && sourceHandle === 'response')) &&
        src.outputMode === 'json'
      ) {
        const sample = buildSampleFromSchemaOrJson(src.outputSchemaText);
        if (sample !== null && typeof sample === 'object') {
          return {
            value: sample,
            sourceLabel,
            origin: 'schema',
          };
        }
      }

      // 3. Nếu upstream là Merge Subtitles và chưa có runtimeOutput, cung cấp mẫu schema chuẩn
      if (src.type === 'podcast.subtitle-merge') {
        const sampleSegment = {
          start: '00:00:00,000',
          end: '00:00:02,500',
          text: 'サンプル字幕',
        };
        if (sourceHandle === 'result') {
          return {
            value: { corrected_transcript: [sampleSegment] },
            sourceLabel,
            origin: 'schema',
          };
        }
        if (sourceHandle === 'segments') {
          return {
            value: [sampleSegment],
            sourceLabel,
            origin: 'schema',
          };
        }
      }

      if (src.type === 'podcast.capcut-parser') {
        if (sourceHandle === 'phraseSrt' || sourceHandle === 'wordSrt') {
          return {
            value: '1\n00:00:00,000 --> 00:00:02,000\nPhụ đề mẫu CapCut',
            sourceLabel,
            origin: 'schema',
          };
        }
      }

      if (src.type === 'podcast.srt-validate') {
        if (sourceHandle === 'valid' || sourceHandle === 'srt') {
          return {
            value: '1\n00:00:00,000 --> 00:00:02,000\nPhụ đề hợp lệ mẫu',
            sourceLabel,
            origin: 'schema',
          };
        }
        if (sourceHandle === 'invalid' || sourceHandle === 'report') {
          return {
            value: {
              isValid: false,
              errorCount: 1,
              fixableCount: 1,
              blockCount: 10,
              errors: [
                {
                  startLine: 1,
                  blockIndex: '1',
                  blockId: '1',
                  type: 'diff',
                  message: 'Thời gian bị sai lệch so với file gốc',
                },
              ],
            },
            sourceLabel,
            origin: 'schema',
          };
        }
      }

      // 4. Nếu upstream là JSON Extract và nối từ cổng json, kế thừa nguồn của cổng data
      if (src.type === 'flow.json-extract' && sourceHandle === 'json') {
        const parentEdge = edges.find(
          (e) => e.target === src.id && (e.targetHandle || 'data') === 'data',
        );
        if (parentEdge) {
          return resolveNodePortSample(
            parentEdge.source,
            parentEdge.sourceHandle || 'output',
            depth + 1,
          );
        }
      }

      // 5. Nếu upstream là Variable (Set hoặc Get), kế thừa sample từ cổng value hoặc node Set cùng tên
      if (src.type === 'flow.variable' && sourceHandle === 'value') {
        if (src.mode === 'get') {
          const varName = src.variableName.trim();
          const setter = varName
            ? upstreamRelevantNodesSnapshot.find(
                (n) =>
                  n.type === 'flow.variable' &&
                  n.mode !== 'get' &&
                  n.variableName.trim() === varName,
              )
            : null;
          if (setter && setter.id !== src.id) {
            return resolveNodePortSample(setter.id, 'value', depth + 1);
          }
        } else {
          const parentEdge = edges.find(
            (e) => e.target === src.id && e.targetHandle === 'value',
          );
          if (parentEdge) {
            return resolveNodePortSample(
              parentEdge.source,
              parentEdge.sourceHandle || 'output',
              depth + 1,
            );
          }
        }
      }

      return null;
    };

    for (const edge of edges) {
      if (!edge.target || !edge.targetHandle) continue;
      const sample = resolveNodePortSample(
        edge.source,
        edge.sourceHandle || 'output',
      );
      if (!sample) continue;
      if (!result[edge.target]) result[edge.target] = {};
      result[edge.target][edge.targetHandle] = sample;
    }

    return result;
  }, [edges, upstreamRelevantNodesSnapshot]);

  const availableFlowVarsKey = useMemo(() => {
    const names = new Set<string>();
    for (const node of nodes) {
      if (
        node.type === 'flow.start' &&
        node.data?.variables &&
        typeof node.data.variables === 'object' &&
        !Array.isArray(node.data.variables)
      ) {
        for (const key of Object.keys(
          node.data.variables as Record<string, unknown>,
        )) {
          const trimmed = key.trim();
          if (trimmed) names.add(trimmed);
        }
      } else if (
        node.type === 'flow.variable' &&
        node.data?.mode !== 'get'
      ) {
        const varName = String(node.data?.variableName || '').trim();
        if (varName) names.add(varName);
      }
    }
    return JSON.stringify(Array.from(names));
  }, [nodes]);

  const availableFlowVariables = useMemo<string[]>(
    () => JSON.parse(availableFlowVarsKey) as string[],
    [availableFlowVarsKey],
  );

  const codeEditorFlowVars = useMemo(
    () => availableFlowVariables.map((name) => ({ name })),
    [availableFlowVariables],
  );

  const forEachNodesTopologyKey = useMemo(
    () => JSON.stringify(nodes.map((n) => [n.id, n.type || ''])),
    [nodes],
  );

  const forEachBodyNodeIds = useMemo(() => {
    const entries = JSON.parse(forEachNodesTopologyKey) as Array<
      [string, string]
    >;
    const map: Record<string, boolean> = {};
    const nodeTypeById = new Map(entries);
    const outgoing = new Map<string, Edge[]>();
    for (const edge of edges) {
      const list = outgoing.get(edge.source);
      if (list) list.push(edge);
      else outgoing.set(edge.source, [edge]);
    }
    for (const [nodeId, nodeType] of entries) {
      if (nodeType !== 'flow.for-each') continue;
      const startEdges = (outgoing.get(nodeId) || []).filter(
        (e) => e.sourceHandle === 'item' || (!e.sourceHandle && e.target),
      );
      const queue = startEdges.map((e) => e.target);
      const visited = new Set<string>();
      while (queue.length > 0) {
        const cur = queue.shift();
        if (!cur || visited.has(cur) || cur === nodeId) continue;
        visited.add(cur);
        if (nodeTypeById.get(cur) === 'flow.collect') continue;
        map[cur] = true;
        for (const nextEdge of outgoing.get(cur) || []) {
          queue.push(nextEdge.target);
        }
      }
    }
    return map;
  }, [edges, forEachNodesTopologyKey]);

  const nodeActionsValue = useMemo(
    () => ({
      scenarios: activeScenarios,
      profileNames,
      projectTextFiles,
      projectImageFiles,
      gatewayModels,
      defaultImageModel,
      capcutDrafts,
      capcutDirectoryExists: Boolean(capcutSettings?.directoryExists),
      availableFlowVariables,
      connectedHandlesByNodeId,
      connectedOutputHandlesByNodeId,
      upstreamSamplesByNodeHandle,
      isRunningWorkflow: runtimeState?.instance.status === 'running',
      hasRuntimeInstance: Boolean(runtimeState?.instance.instanceId),
      retryingNodeId,
      forEachBodyNodeIds,
      onUpdateNodeData: handleUpdateNodeData,
      onDuplicateNode: handleDuplicateNode,
      onDeleteNode: handleDeleteNodeById,
      onDeleteEdge: handleDeleteEdgeById,
      onRetryNode: handleRetryNode,
      onOpenInspector: handleOpenInspector,
      onOpenHumanReview: handleOpenHumanReviewFromNode,
      onRefreshProjectTextFiles: refreshProjectTextFiles,
      onRefreshProjectImageFiles: refreshProjectImageFiles,
      onRefreshCapCutDrafts: refreshCapCutDrafts,
      onOpenProjectPath: handleOpenProjectPath,
    }),
    [
      activeScenarios,
      profileNames,
      projectTextFiles,
      projectImageFiles,
      gatewayModels,
      defaultImageModel,
      capcutDrafts,
      capcutSettings?.directoryExists,
      availableFlowVariables,
      connectedHandlesByNodeId,
      connectedOutputHandlesByNodeId,
      upstreamSamplesByNodeHandle,
      runtimeState?.instance.status,
      runtimeState?.instance.instanceId,
      retryingNodeId,
      forEachBodyNodeIds,
      handleUpdateNodeData,
      handleDuplicateNode,
      handleDeleteNodeById,
      handleDeleteEdgeById,
      handleRetryNode,
      handleOpenInspector,
      handleOpenHumanReviewFromNode,
      refreshProjectTextFiles,
      refreshProjectImageFiles,
      refreshCapCutDrafts,
      handleOpenProjectPath,
    ],
  );

  const handleAutoLayout = useCallback(() => {
    pushHistory();
    setNodes((curr) => computeAutoLayout(curr, edgesRef.current));
    setIsDirty(true);
    window.setTimeout(() => {
      void fitView({ padding: 0.16, maxZoom: 1, duration: 240 });
    }, 30);
  }, [fitView, pushHistory, setNodes]);

  const handleFitView = useCallback(() => {
    void fitView({ padding: 0.2, duration: 220 });
  }, [fitView]);

  const handleSaveDraft = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    setIsSaving(true);
    try {
      const saved = await api.saveProjectFlow({
        projectId: project.id,
        flowId: activeFlowId,
        name: flowName,
        graph: buildCurrentGraph(),
        expectedRevision: draftRevision,
        sourceDefinitionId,
      });
      setDraftRevision(saved.revision);
      setIsDirty(false);
      setProjectFlows((curr) =>
        curr.map((item) => (item.flowId === saved.flowId ? saved : item)),
      );
      onNotify(`Đã lưu Flow "${saved.name}" (rev ${saved.revision}).`);
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể lưu Project Flow.',
      );
    } finally {
      setIsSaving(false);
    }
  }, [
    activeFlowId,
    buildCurrentGraph,
    draftRevision,
    flowName,
    onNotify,
    project.id,
    sourceDefinitionId,
  ]);

  const handleSelectProjectFlow = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      const targetFlowId = event.currentTarget.dataset.flowId;
      if (!targetFlowId || targetFlowId === activeFlowId) return;

      if (
        isDirty &&
        !window.confirm(
          `Flow "${flowName}" có thay đổi chưa lưu. Bạn muốn chuyển sang Flow khác và bỏ các thay đổi chưa lưu này?`,
        )
      ) {
        return;
      }

      setSwitcherOpen(false);
      setSaveMenuOpen(false);
      await loadWorkflowWorkspace(targetFlowId);
    },
    [activeFlowId, flowName, isDirty, loadWorkflowWorkspace],
  );

  const handleCreateBlankProjectFlow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.createProjectFlow) return;
    if (
      isDirty &&
      !window.confirm(
        `Flow "${flowName}" có thay đổi chưa lưu. Tạo Flow mới và chuyển sang tab mới?`,
      )
    ) {
      return;
    }

    try {
      const created = await api.createProjectFlow({
        projectId: project.id,
        name: `Flow ${projectFlows.length + 1}`,
      });
      setSwitcherOpen(false);
      await loadWorkflowWorkspace(created.flowId);
      onNotify(`Đã tạo Flow mới "${created.name}".`);
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể tạo Flow mới.',
      );
    }
  }, [
    flowName,
    isDirty,
    loadWorkflowWorkspace,
    onNotify,
    project.id,
    projectFlows.length,
  ]);

  const handleDuplicateCurrentProjectFlow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.duplicateProjectFlow || !activeFlowId) return;

    try {
      if (isDirty) {
        await api.saveProjectFlow({
          projectId: project.id,
          flowId: activeFlowId,
          name: flowName,
          graph: buildCurrentGraph(),
          expectedRevision: draftRevision,
          sourceDefinitionId,
        });
      }
      const duplicated = await api.duplicateProjectFlow({
        projectId: project.id,
        flowId: activeFlowId,
      });
      setSwitcherOpen(false);
      await loadWorkflowWorkspace(duplicated.flowId);
      onNotify(`Đã nhân bản thành "${duplicated.name}".`);
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể nhân bản Flow.',
      );
    }
  }, [
    activeFlowId,
    buildCurrentGraph,
    draftRevision,
    flowName,
    isDirty,
    loadWorkflowWorkspace,
    onNotify,
    project.id,
    sourceDefinitionId,
  ]);

  const handleDeleteProjectFlowTab = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const targetFlowId = event.currentTarget.dataset.flowId;
      if (!targetFlowId) return;
      const api = window.podcastStudioApi;
      if (!api?.deleteProjectFlow) return;

      const targetFlow = projectFlows.find((item) => item.flowId === targetFlowId);
      if (
        !window.confirm(
          `Xoá Flow "${targetFlow?.name || targetFlowId}" khỏi dự án này?`,
        )
      ) {
        return;
      }

      try {
        await api.deleteProjectFlow({
          projectId: project.id,
          flowId: targetFlowId,
        });
        const remaining = projectFlows.filter((item) => item.flowId !== targetFlowId);
        const nextFlowId =
          targetFlowId === activeFlowId
            ? remaining[0]?.flowId || null
            : activeFlowId;
        await loadWorkflowWorkspace(nextFlowId);
        onNotify(`Đã xoá Flow "${targetFlow?.name || targetFlowId}".`);
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Không thể xoá Flow.',
        );
      }
    },
    [activeFlowId, loadWorkflowWorkspace, onNotify, project.id, projectFlows],
  );

  const handleReorderProjectFlows = useCallback(
    async (orderedFlowIds: string[]) => {
      const api = window.podcastStudioApi;
      const previousFlows = projectFlows;
      const byId = new Map(previousFlows.map((item) => [item.flowId, item]));
      const nextFlows: ProjectWorkflowState[] = [];
      orderedFlowIds.forEach((flowId, index) => {
        const item = byId.get(flowId);
        if (item) {
          nextFlows.push({ ...item, sortOrder: index });
        }
      });

      if (nextFlows.length === previousFlows.length) {
        setProjectFlows(nextFlows);
      }

      if (!api?.reorderProjectFlows) return;

      try {
        const persisted = await api.reorderProjectFlows({
          projectId: project.id,
          flowIds: orderedFlowIds,
        });
        setProjectFlows(persisted);
      } catch (error) {
        setProjectFlows(previousFlows);
        onNotify(
          error instanceof Error
            ? error.message
            : 'Không thể cập nhật thứ tự các tab Flow.',
        );
      }
    },
    [onNotify, project.id, projectFlows],
  );

  const handleResetTemplate = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    if (
      isDirty &&
      !window.confirm(
        'Canvas hiện tại có thay đổi chưa lưu. Khôi phục về Mẫu 3 bước mặc định sẽ ghi đè cấu trúc hiện tại?',
      )
    ) {
      return;
    }
    setSaveMenuOpen(false);
    pushHistory();
    const resetFlow = await api.resetProjectFlowToDefault({
      projectId: project.id,
      flowId: activeFlowId,
    });
    setFlowName(resetFlow.name || '3-Step Podcast Flow');
    setSourceDefinitionId(resetFlow.sourceDefinitionId ?? 'default-podcast-flow');
    setDraftRevision(resetFlow.revision);
    setIsDirty(false);
    setNodes(toReactFlowNodes(resetFlow.graph, specs, null, scenarioTitleById));
    setEdges(toReactFlowEdges(resetFlow.graph, null));
    setSelectedNodeId(null);
    onNotify('Đã khôi phục mẫu 3 bước cốt lõi cho Flow đang mở.');
    window.setTimeout(() => {
      void fitView({ padding: 0.2, duration: 220 });
    }, 40);
  }, [
    activeFlowId,
    fitView,
    isDirty,
    onNotify,
    project.id,
    pushHistory,
    scenarioTitleById,
    setEdges,
    setNodes,
    specs,
  ]);

  const handleRunFlow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const graph = buildCurrentGraph();
      const saved = await api.saveProjectFlow({
        projectId: project.id,
        flowId: activeFlowId,
        name: flowName,
        graph,
        expectedRevision: draftRevision,
        sourceDefinitionId,
      });
      setDraftRevision(saved.revision);
      setIsDirty(false);
      setProjectFlows((curr) =>
        curr.map((item) => (item.flowId === saved.flowId ? saved : item)),
      );
      const state = await api.startWorkflow({
        flowId: saved.flowId,
        graph,
        inputVariables: graph.variables,
      });
      userCollapsedRunIdRef.current = null;
      setRunDrawerOpen(true);
      applyRuntimeStateToCanvas(state);
      onNotify(`Đã bắt đầu chạy Flow "${saved.name}".`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể chạy Flow.');
    }
  }, [
    activeFlowId,
    applyRuntimeStateToCanvas,
    buildCurrentGraph,
    draftRevision,
    flowName,
    onNotify,
    project.id,
    sourceDefinitionId,
  ]);

  // Phím tắt Cmd/Ctrl + S để lưu nhanh Project Flow
  useEffect(() => {
    const handleSaveShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void handleSaveDraft();
      }
    };
    window.addEventListener('keydown', handleSaveShortcut);
    return () => window.removeEventListener('keydown', handleSaveShortcut);
  }, [handleSaveDraft]);

  const sourceTemplate = useMemo(
    () =>
      flowLibrary.find((item) => item.definitionId === sourceDefinitionId) || null,
    [flowLibrary, sourceDefinitionId],
  );

  const filteredSwitcherFlows = useMemo(() => {
    const q = switcherSearch.trim().toLowerCase();
    if (!q) return flowLibrary;
    return flowLibrary.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.channelTag.toLowerCase().includes(q),
    );
  }, [flowLibrary, switcherSearch]);

  const handleToggleSwitcher = useCallback(() => {
    setSaveMenuOpen(false);
    setSwitcherOpen((prev) => {
      const next = !prev;
      if (next) {
        setSwitcherSearch('');
      }
      return next;
    });
  }, []);

  const handleSwitcherSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSwitcherSearch(event.target.value);
    },
    [],
  );

  const handleRequestInlineRename = useCallback(() => {
    setSaveMenuOpen(false);
    setSwitcherOpen(false);
    setRenameRequestToken((prev) => prev + 1);
  }, []);

  const handleDuplicateFromSaveMenu = useCallback(() => {
    setSaveMenuOpen(false);
    void handleDuplicateCurrentProjectFlow();
  }, [handleDuplicateCurrentProjectFlow]);

  const handleDropdownMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (
        !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) ||
        (event.target as HTMLElement | null)?.tagName === 'INPUT'
      ) {
        return;
      }
      const items = Array.from(
        event.currentTarget.querySelectorAll<HTMLButtonElement>(
          '[role="menuitem"]:not(:disabled)',
        ),
      );
      if (items.length === 0) return;
      const currentIndex = items.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      const nextIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : currentIndex === -1
              ? 0
              : (currentIndex +
                  (event.key === 'ArrowUp' ? -1 : 1) +
                  items.length) %
                items.length;
      event.preventDefault();
      items[nextIndex]?.focus();
    },
    [],
  );

  const handleApplyFlowRename = useCallback(
    async (targetFlowId: string, rawNextName: string) => {
      const nextName = rawNextName.trim();
      if (!nextName || !targetFlowId) return;
      const isRenamingActive = targetFlowId === activeFlowId;
      if (isRenamingActive) {
        setFlowName(nextName);
      }
      const api = window.podcastStudioApi;
      if (api?.renameProjectFlow) {
        try {
          const saved = await api.renameProjectFlow({
            projectId: project.id,
            flowId: targetFlowId,
            name: nextName,
          });
          if (isRenamingActive) {
            setDraftRevision(saved.revision);
          }
          setProjectFlows((curr) =>
            curr.map((item) => (item.flowId === saved.flowId ? saved : item)),
          );
          onNotify(`Đã đổi tên Flow thành "${nextName}".`);
        } catch (error) {
          onNotify(
            error instanceof Error ? error.message : 'Không thể đổi tên Flow.',
          );
        }
        return;
      }
      if (isRenamingActive && api?.saveProjectFlow) {
        try {
          const saved = await api.saveProjectFlow({
            projectId: project.id,
            flowId: targetFlowId,
            name: nextName,
            graph: buildCurrentGraph(),
            expectedRevision: draftRevision,
            sourceDefinitionId,
          });
          setDraftRevision(saved.revision);
          setIsDirty(false);
          onNotify(`Đã đổi tên Flow thành "${nextName}".`);
        } catch (error) {
          onNotify(
            error instanceof Error ? error.message : 'Không thể đổi tên Flow.',
          );
        }
      }
    },
    [
      activeFlowId,
      buildCurrentGraph,
      draftRevision,
      onNotify,
      project.id,
      sourceDefinitionId,
    ],
  );

  const handleApplyLibraryFlowFromSwitcher = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      const targetId = event.currentTarget.dataset.definitionId;
      if (!targetId) return;
      const api = window.podcastStudioApi;
      if (!api?.applyLibraryFlowToProject) return;

      if (
        isDirty &&
        !window.confirm(
          'Canvas hiện tại có thay đổi chưa lưu. Thêm Flow mẫu thành một tab Flow mới?',
        )
      ) {
        return;
      }

      try {
        const applied = await api.applyLibraryFlowToProject({
          projectId: project.id,
          definitionId: targetId,
          createNewTab: true,
        });
        setSwitcherOpen(false);
        await loadWorkflowWorkspace(applied.flowId);
        onNotify(`Đã thêm Flow "${applied.name}" thành tab mới trong dự án.`);
        window.setTimeout(() => {
          void fitView({ padding: 0.2, duration: 220 });
        }, 40);
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Không thể nạp Flow mẫu.',
        );
      }
    },
    [fitView, isDirty, loadWorkflowWorkspace, onNotify, project.id],
  );

  const handleToggleSaveMenu = useCallback(() => {
    setSwitcherOpen(false);
    setSaveMenuOpen((prev) => !prev);
  }, []);

  const handleOpenSaveAsModal = useCallback(() => {
    setSaveMenuOpen(false);
    setSaveAsName(`${flowName} (Final)`);
    setSaveAsChannelTag('');
    setSaveAsDescription('');
    setSaveAsResetInputs(true);
    setSaveAsModalOpen(true);
  }, [flowName]);

  const handleCloseSaveAsModal = useCallback(() => {
    setSaveAsModalOpen(false);
  }, []);

  const handleSaveAsFieldChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const field = event.currentTarget.dataset.field as
        | 'name'
        | 'channelTag'
        | 'description'
        | undefined;
      if (!field) return;
      const val = event.target.value;
      if (field === 'name') setSaveAsName(val);
      if (field === 'channelTag') setSaveAsChannelTag(val);
      if (field === 'description') setSaveAsDescription(val);
    },
    [],
  );

  const handleSaveAsResetInputsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSaveAsResetInputs(event.target.checked);
    },
    [],
  );

  const handleConfirmSaveAsLibrary = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const api = window.podcastStudioApi;
      if (!api?.saveProjectFlowToLibrary) return;

      try {
        const graph = buildCurrentGraph();
        const savedProject = await api.saveProjectFlow({
          projectId: project.id,
          flowId: activeFlowId,
          name: flowName,
          graph,
          expectedRevision: draftRevision,
          sourceDefinitionId,
        });
        setDraftRevision(savedProject.revision);
        setIsDirty(false);

        const created = await api.saveProjectFlowToLibrary({
          projectId: project.id,
          flowId: activeFlowId,
          name: saveAsName,
          channelTag: saveAsChannelTag,
          description: saveAsDescription,
          graph,
          resetInputValues: saveAsResetInputs,
          linkProject: true,
        });
        setSourceDefinitionId(created.definitionId);
        setSaveAsModalOpen(false);
        await onRefreshFlowLibrary();
        onNotify(`Đã lưu thành Flow mẫu "${created.name}" trong Flow Library.`);
      } catch (error) {
        onNotify(
          error instanceof Error
            ? error.message
            : 'Không thể lưu thành Flow mẫu mới.',
        );
      }
    },
    [
      activeFlowId,
      buildCurrentGraph,
      draftRevision,
      flowName,
      onNotify,
      onRefreshFlowLibrary,
      project.id,
      saveAsChannelTag,
      saveAsDescription,
      saveAsName,
      saveAsResetInputs,
      sourceDefinitionId,
    ],
  );

  const handleUpdateSourceTemplate = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.updateLibraryFlowFromProject || !sourceTemplate) return;
    setSaveMenuOpen(false);
    if (
      !window.confirm(
        `Cập nhật cấu trúc hiện tại đè lên Flow mẫu "${sourceTemplate.name}" trong Flow Library? (Các tập sau của kênh này sẽ dùng cấu trúc mới này.)`,
      )
    ) {
      return;
    }

    try {
      const graph = buildCurrentGraph();
      await api.updateLibraryFlowFromProject({
        projectId: project.id,
        definitionId: sourceTemplate.definitionId,
        graph,
        resetInputValues: true,
      });
      await onRefreshFlowLibrary();
      onNotify(`Đã cập nhật Flow mẫu "${sourceTemplate.name}".`);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể cập nhật Flow mẫu gốc.',
      );
    }
  }, [
    buildCurrentGraph,
    onNotify,
    onRefreshFlowLibrary,
    project.id,
    sourceTemplate,
  ]);

  const handleStopFlow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api || !runtimeState?.instance.instanceId) return;
    try {
      const updated = await api.cancelWorkflow(runtimeState.instance.instanceId);
      if (updated) applyRuntimeStateToCanvas(updated);
      onNotify('Đã dừng Flow.');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể dừng Flow.');
    }
  }, [applyRuntimeStateToCanvas, onNotify, runtimeState?.instance.instanceId]);

  const handleReviewDecision = useCallback(
    async (decision: 'approve' | 'reject') => {
      const api = window.podcastStudioApi;
      if (!api || !runtimeState?.instance.instanceId) return;
      try {
        const waitingTask = runtimeState.waitingTasks?.[0];
        const hasEditedText = reviewEditedText !== reviewInitialText;
        let resolvedEditedData: unknown;
        if (decision === 'approve' && hasEditedText) {
          const isImageReview =
            extractDisplayImageItems(waitingTask?.metadata?.data).length > 0;
          if (isImageReview) {
            try {
              resolvedEditedData = JSON.parse(reviewEditedText);
            } catch {
              resolvedEditedData = reviewEditedText;
            }
          } else {
            resolvedEditedData = reviewEditedText;
          }
        }
        const updated = await api.completeWorkflowUserTask({
          instanceId: runtimeState.instance.instanceId,
          nodeId: waitingTask?.activityId,
          decision,
          feedback: reviewFeedback,
          editedData: resolvedEditedData,
        });
        if (updated) applyRuntimeStateToCanvas(updated);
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
    [
      applyRuntimeStateToCanvas,
      onNotify,
      reviewEditedText,
      reviewFeedback,
      reviewInitialText,
      runtimeState,
    ],
  );

  const handleRefineReviewImage = useCallback(
    async (params: {
      prompt: string;
      model?: string;
      aspectRatio?: string;
      targetRelativePath?: string;
      attachReferenceImage?: boolean;
    }) => {
      const api = window.podcastStudioApi;
      if (!api?.refineWorkflowReviewImage || !runtimeState?.instance.instanceId) {
        return;
      }
      const task = runtimeState.waitingTasks?.[0];
      const updated = await api.refineWorkflowReviewImage({
        instanceId: runtimeState.instance.instanceId,
        nodeId: task?.activityId,
        prompt: params.prompt,
        model: params.model,
        aspectRatio: params.aspectRatio,
        targetRelativePath: params.targetRelativePath,
        attachReferenceImage: params.attachReferenceImage,
      });
      if (updated) {
        const nextTask = updated.waitingTasks?.[0];
        if (nextTask) {
          const nextText =
            typeof nextTask.metadata?.data === 'string'
              ? nextTask.metadata.data
              : JSON.stringify(nextTask.metadata?.data ?? '', null, 2);
          lastWaitingSelectedImgRef.current =
            typeof nextTask.metadata?.selectedImageRelativePath === 'string'
              ? nextTask.metadata.selectedImageRelativePath
              : null;
          setReviewInitialText(nextText);
          setReviewEditedText(nextText);
        }
        applyRuntimeStateToCanvas(updated);
      }
      void refreshProjectImageFiles();
    },
    [applyRuntimeStateToCanvas, refreshProjectImageFiles, runtimeState],
  );

  const handleSelectReviewImage = useCallback(
    async (relativePath: string) => {
      const api = window.podcastStudioApi;
      if (!api?.selectWorkflowReviewImage || !runtimeState?.instance.instanceId) {
        return;
      }
      const task = runtimeState.waitingTasks?.[0];
      const updated = await api.selectWorkflowReviewImage({
        instanceId: runtimeState.instance.instanceId,
        nodeId: task?.activityId,
        relativePath,
      });
      if (updated) {
        const nextTask = updated.waitingTasks?.[0];
        if (nextTask) {
          const nextText =
            typeof nextTask.metadata?.data === 'string'
              ? nextTask.metadata.data
              : JSON.stringify(nextTask.metadata?.data ?? '', null, 2);
          lastWaitingSelectedImgRef.current =
            typeof nextTask.metadata?.selectedImageRelativePath === 'string'
              ? nextTask.metadata.selectedImageRelativePath
              : relativePath;
          setReviewInitialText(nextText);
          setReviewEditedText(nextText);
        }
        applyRuntimeStateToCanvas(updated);
      }
      onNotify('Đã cập nhật ảnh Bản chốt (Cổng approved).');
    },
    [applyRuntimeStateToCanvas, onNotify, runtimeState],
  );

  const handleOpenHumanReviewDrawer = useCallback(() => {
    userCollapsedRunIdRef.current = null;
    setRunDrawerOpen(true);
  }, []);

  const handleCollapseHumanReviewDrawer = useCallback(() => {
    userCollapsedRunIdRef.current =
      runtimeState?.instance?.instanceId || 'collapsed';
    setRunDrawerOpen(false);
  }, [runtimeState?.instance?.instanceId]);

  const handleApproveReview = useCallback(() => {
    void handleReviewDecision('approve');
  }, [handleReviewDecision]);

  const handleRejectReview = useCallback(() => {
    void handleReviewDecision('reject');
  }, [handleReviewDecision]);

  const updateSelectedNodeData = useCallback(
    (patch: Partial<WorkflowGraphNodeData>) => {
      if (!selectedNodeId) return;
      handleUpdateNodeData(selectedNodeId, patch);
    },
    [handleUpdateNodeData, selectedNodeId],
  );

  const handleHumanReviewTitleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ title: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleHumanReviewInstructionsChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      updateSelectedNodeData({ instructions: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleHumanReviewAllowEditChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ allowEdit: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleHumanReviewUsePrimaryChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ usePrimaryConversation: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleDeleteSelectedNode = useCallback(() => {
    if (!selectedNodeId) return;
    handleDeleteNodeById(selectedNodeId);
  }, [handleDeleteNodeById, selectedNodeId]);

  const handleNodeClick: NodeMouseHandler<FlowBlockNodeType> = useCallback(
    (_event, node) => {
      setSelectedNodeId(node.id);
      setInspectorOpen(true);
    },
    [],
  );

  const handleNodeDoubleClick: NodeMouseHandler<FlowBlockNodeType> = useCallback(
    (_event, node) => {
      setSelectedNodeId(node.id);
      setInspectorOpen(true);
    },
    [],
  );

  const handleNodeDragStart = useCallback(() => {
    pushHistory();
  }, [pushHistory]);

  const handleToggleInspector = useCallback(() => {
    setInspectorOpen((prev) => !prev);
  }, []);

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null);
    setInspectorOpen(false);
    setSwitcherOpen(false);
    setSaveMenuOpen(false);
    handleClosePalette();
  }, [handleClosePalette]);

  const handleNodeLabelChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ label: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleStartVarTextareaChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const varKey = event.currentTarget.dataset.varKey;
      if (!varKey) return;
      const startNode = nodesRef.current.find((n) => n.id === selectedNodeId);
      const existingVars =
        (startNode?.data.variables as Record<string, unknown>) || {};
      updateSelectedNodeData({
        variables: {
          ...existingVars,
          [varKey]: event.target.value,
        },
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleStartTopicChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const value = event.target.value;
      const startNode = nodesRef.current.find((n) => n.id === selectedNodeId);
      const existingVars =
        (startNode?.data.variables as Record<string, unknown>) || {};
      updateSelectedNodeData({
        variables: {
          ...existingVars,
          topic: value,
        },
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleScenarioSelectChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({ scenarioId: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleScenarioValueChange = useCallback(
    (
      event: React.ChangeEvent<
        HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement
      >,
    ) => {
      const varName = event.currentTarget.dataset.varName;
      if (!varName || !selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentValues =
        target?.data.values &&
        typeof target.data.values === 'object' &&
        !Array.isArray(target.data.values)
          ? { ...(target.data.values as Record<string, unknown>) }
          : {};
      const nextValue = event.target.value;
      if (nextValue === '') {
        delete currentValues[varName];
      } else {
        currentValues[varName] = nextValue;
      }
      updateSelectedNodeData({ values: currentValues });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleContinueSessionChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ continueChatSession: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleConversationKeyModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextMode = event.target.value === 'variable' ? 'variable' : 'text';
      updateSelectedNodeData({ conversationKeyMode: nextMode });
    },
    [updateSelectedNodeData],
  );

  const handleConversationKeyChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ conversationKey: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleConversationKeyVarChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({ conversationKeyVariable: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleOutputModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextMode = event.target.value === 'json' ? 'json' : 'text';
      updateSelectedNodeData({ outputMode: nextMode });
    },
    [updateSelectedNodeData],
  );

  const handleOutputSchemaValueChange = useCallback(
    (nextValue: string) => {
      updateSelectedNodeData({ outputSchemaText: nextValue });
    },
    [updateSelectedNodeData],
  );

  const getSelectedNodeBindings = useCallback((): Record<
    string,
    ScenarioVariableBinding
  > => {
    if (!selectedNodeId) return {};
    const target = nodesRef.current.find((n) => n.id === selectedNodeId);
    return target?.data.variableBindings &&
      typeof target.data.variableBindings === 'object' &&
      !Array.isArray(target.data.variableBindings)
      ? {
          ...(target.data.variableBindings as Record<
            string,
            ScenarioVariableBinding
          >),
        }
      : {};
  }, [selectedNodeId]);

  const handleInspectorSelectVarMode = useCallback(
    (varName: string, nextMode: ScenarioVariableMode) => {
      if (!selectedNodeId) return;
      const currentBindings = getSelectedNodeBindings();
      updateSelectedNodeData({
        variableBindings: buildUpdatedBindingMap(currentBindings, varName, {
          mode: nextMode,
        }),
      });
      if (nextMode !== 'json' && inspectorJsonPickerVar === varName) {
        setInspectorJsonPickerVar(null);
      } else if (
        nextMode === 'json' &&
        edgesRef.current.some(
          (e) =>
            e.target === selectedNodeId && e.targetHandle === `var:${varName}`,
        )
      ) {
        setInspectorJsonPickerVar(varName);
      }
    },
    [
      getSelectedNodeBindings,
      inspectorJsonPickerVar,
      selectedNodeId,
      updateSelectedNodeData,
    ],
  );

  const handleInspectorVarRefNameChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const varName = event.currentTarget.dataset.varName;
      if (!varName || !selectedNodeId) return;
      const currentBindings = getSelectedNodeBindings();
      updateSelectedNodeData({
        variableBindings: buildUpdatedBindingMap(currentBindings, varName, {
          mode: 'variable',
          variableName: event.target.value,
        }),
      });
    },
    [getSelectedNodeBindings, selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorVarDateFormatChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const varName = event.currentTarget.dataset.varName;
      if (!varName || !selectedNodeId) return;
      const currentBindings = getSelectedNodeBindings();
      updateSelectedNodeData({
        variableBindings: buildUpdatedBindingMap(currentBindings, varName, {
          mode: 'datetime',
          dateFormat: event.target.value as ScenarioDateTimeFormat,
        }),
      });
    },
    [getSelectedNodeBindings, selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorToggleBoolVar = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const varName = event.currentTarget.dataset.varName;
      if (!varName || !selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentValues =
        target?.data.values &&
        typeof target.data.values === 'object' &&
        !Array.isArray(target.data.values)
          ? { ...(target.data.values as Record<string, unknown>) }
          : {};
      const nextBool = !isTruthyVariableValue(currentValues[varName]);
      currentValues[varName] = nextBool ? 'true' : 'false';
      updateSelectedNodeData({ values: currentValues });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorVarPathChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const varName = event.currentTarget.dataset.varName;
      if (!varName || !selectedNodeId) return;
      const currentBindings = getSelectedNodeBindings();
      updateSelectedNodeData({
        variableBindings: buildUpdatedBindingMap(currentBindings, varName, {
          mode: 'json',
          path: event.target.value,
        }),
      });
    },
    [getSelectedNodeBindings, selectedNodeId, updateSelectedNodeData],
  );

  const handleToggleInspectorVarPicker = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const varName = event.currentTarget.dataset.varName;
      if (!varName) return;
      setInspectorJsonPickerVar((prev) => (prev === varName ? null : varName));
    },
    [],
  );

  const handleSelectInspectorVarPath = useCallback(
    (selectedPath: string) => {
      if (!inspectorJsonPickerVar || !selectedNodeId) return;
      const currentBindings = getSelectedNodeBindings();
      updateSelectedNodeData({
        variableBindings: buildUpdatedBindingMap(
          currentBindings,
          inspectorJsonPickerVar,
          {
            mode: 'json',
            path: selectedPath,
          },
        ),
      });
      setInspectorJsonPickerVar(null);
    },
    [
      getSelectedNodeBindings,
      inspectorJsonPickerVar,
      selectedNodeId,
      updateSelectedNodeData,
    ],
  );

  const handleCloseInspectorVarPicker = useCallback(() => {
    setInspectorJsonPickerVar(null);
  }, []);

  const handleInspectorAddExtractField = useCallback(() => {
    if (!selectedNodeId) return;
    const target = nodesRef.current.find((n) => n.id === selectedNodeId);
    const currentFields = Array.isArray(target?.data.extractFields)
      ? (target.data.extractFields as JsonExtractField[])
      : [];
    const used = new Set(currentFields.map((f) => f.key));
    let n = currentFields.length + 1;
    let candidate = `part${n}`;
    while (used.has(candidate)) {
      n += 1;
      candidate = `part${n}`;
    }
    updateSelectedNodeData({
      extractFields: [...currentFields, { key: candidate, path: candidate }],
    });
  }, [selectedNodeId, updateSelectedNodeData]);

  const handleInspectorExtractFieldChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const idx = Number(event.currentTarget.dataset.fieldIdx);
      const fieldProp = event.currentTarget.dataset.fieldProp as
        | 'key'
        | 'path'
        | undefined;
      if (!Number.isInteger(idx) || !fieldProp || !selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentFields = Array.isArray(target?.data.extractFields)
        ? (target.data.extractFields as JsonExtractField[])
        : [];
      const value =
        fieldProp === 'key'
          ? event.target.value.replace(/\s+/g, '_')
          : event.target.value;
      updateSelectedNodeData({
        extractFields: currentFields.map((item, i) =>
          i === idx ? { ...item, [fieldProp]: value } : item,
        ),
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorRemoveExtractField = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.fieldIdx);
      if (!Number.isInteger(idx) || !selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentFields = Array.isArray(target?.data.extractFields)
        ? (target.data.extractFields as JsonExtractField[])
        : [];
      updateSelectedNodeData({
        extractFields: currentFields.filter((_, i) => i !== idx),
      });
      if (inspectorExtractPickerIdx === idx) {
        setInspectorExtractPickerIdx(null);
      }
    },
    [inspectorExtractPickerIdx, selectedNodeId, updateSelectedNodeData],
  );

  const handleToggleInspectorExtractPicker = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.fieldIdx);
      if (!Number.isInteger(idx)) return;
      setInspectorExtractPickerIdx((prev) => (prev === idx ? null : idx));
    },
    [],
  );

  const handleSelectInspectorExtractPath = useCallback(
    (selectedPath: string) => {
      if (inspectorExtractPickerIdx === null || !selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentFields = Array.isArray(target?.data.extractFields)
        ? (target.data.extractFields as JsonExtractField[])
        : [];
      updateSelectedNodeData({
        extractFields: currentFields.map((item, i) =>
          i === inspectorExtractPickerIdx ? { ...item, path: selectedPath } : item,
        ),
      });
      setInspectorExtractPickerIdx(null);
    },
    [inspectorExtractPickerIdx, selectedNodeId, updateSelectedNodeData],
  );

  const handleCloseInspectorExtractPicker = useCallback(() => {
    setInspectorExtractPickerIdx(null);
  }, []);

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

  const handleSoftMaxCharsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const raw = event.target.value;
      updateSelectedNodeData({
        softMaxChars: raw === '' ? 0 : Math.floor(Number(raw) || 0),
      });
    },
    [updateSelectedNodeData],
  );

  const handleHardMaxCharsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const raw = event.target.value;
      updateSelectedNodeData({
        hardMaxChars: raw === '' ? 0 : Math.floor(Number(raw) || 0),
      });
    },
    [updateSelectedNodeData],
  );

  const handleSpeakerSplitMaxCharsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const raw = event.target.value;
      updateSelectedNodeData({
        maxChars: raw === '' ? 0 : Math.floor(Number(raw) || 0),
      });
    },
    [updateSelectedNodeData],
  );

  const handleSpeakerSplitMaxCharsBlur = useCallback(() => {
    setSpeakerSplitMaxCharsBlurred(true);
  }, []);

  const handleSpeakerSplitCsvTemplateChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ csvTemplate: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleJsonToSrtMergeGapsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ mergeGaps: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleJsonToSrtInputChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      updateSelectedNodeData({ jsonInput: event.target.value });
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
        concurrency: Math.max(1, Math.min(4, Number(event.target.value) || 1)),
      });
    },
    [updateSelectedNodeData],
  );

  const handleForEachInputFormatChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({
        inputFormat: event.target.value as ForEachInputFormat,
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

  const handleExpressionValueChange = useCallback(
    (nextValue: string) => {
      updateSelectedNodeData({ expression: nextValue });
    },
    [updateSelectedNodeData],
  );

  const handleTemplateValueChange = useCallback(
    (nextValue: string) => {
      updateSelectedNodeData({ template: nextValue });
    },
    [updateSelectedNodeData],
  );

  const handleVariableNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      updateSelectedNodeData({ variableName: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleInitialValueChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      updateSelectedNodeData({ initialValue: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleInitialJsonValueChange = useCallback(
    (nextValue: string) => {
      updateSelectedNodeData({ initialValue: nextValue });
    },
    [updateSelectedNodeData],
  );

  const handleInspectorVariableModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextMode = event.target.value === 'get' ? 'get' : 'set';
      updateSelectedNodeData({ mode: nextMode });
    },
    [updateSelectedNodeData],
  );

  const handleInspectorFlowVarTypeMode = useCallback(
    (_varName: string, nextMode: ScenarioVariableMode) => {
      if (!selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentBinding =
        target?.data.valueBinding &&
        typeof target.data.valueBinding === 'object' &&
        !Array.isArray(target.data.valueBinding)
          ? (target.data.valueBinding as ScenarioVariableBinding)
          : {};
      updateSelectedNodeData({
        valueBinding: {
          ...currentBinding,
          mode: nextMode,
          ...(nextMode === 'datetime' && !currentBinding.dateFormat
            ? { dateFormat: 'DD/MM/YYYY' }
            : {}),
        },
      });
      setInspectorFlowVarPickerOpen(false);
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorFlowVarPathChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (!selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentBinding =
        target?.data.valueBinding &&
        typeof target.data.valueBinding === 'object' &&
        !Array.isArray(target.data.valueBinding)
          ? (target.data.valueBinding as ScenarioVariableBinding)
          : {};
      updateSelectedNodeData({
        valueBinding: {
          ...currentBinding,
          mode: 'json',
          path: event.target.value,
        },
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleToggleInspectorFlowVarPicker = useCallback(() => {
    setInspectorFlowVarPickerOpen((prev) => !prev);
  }, []);

  const handleSelectInspectorFlowVarPath = useCallback(
    (selectedPath: string) => {
      if (!selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentBinding =
        target?.data.valueBinding &&
        typeof target.data.valueBinding === 'object' &&
        !Array.isArray(target.data.valueBinding)
          ? (target.data.valueBinding as ScenarioVariableBinding)
          : {};
      updateSelectedNodeData({
        valueBinding: {
          ...currentBinding,
          mode: 'json',
          path: selectedPath,
        },
      });
      setInspectorFlowVarPickerOpen(false);
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleCloseInspectorFlowVarPicker = useCallback(() => {
    setInspectorFlowVarPickerOpen(false);
  }, []);

  const handleInspectorFlowVarRefNameChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      if (!selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentBinding =
        target?.data.valueBinding &&
        typeof target.data.valueBinding === 'object' &&
        !Array.isArray(target.data.valueBinding)
          ? (target.data.valueBinding as ScenarioVariableBinding)
          : {};
      updateSelectedNodeData({
        valueBinding: {
          ...currentBinding,
          mode: 'variable',
          variableName: event.target.value,
        },
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorFlowVarDateFormatChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      if (!selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentBinding =
        target?.data.valueBinding &&
        typeof target.data.valueBinding === 'object' &&
        !Array.isArray(target.data.valueBinding)
          ? (target.data.valueBinding as ScenarioVariableBinding)
          : {};
      updateSelectedNodeData({
        valueBinding: {
          ...currentBinding,
          mode: 'datetime',
          dateFormat: event.target.value as ScenarioDateTimeFormat,
        },
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorFlowVarToggleBool = useCallback(() => {
    if (!selectedNodeId) return;
    const target = nodesRef.current.find((n) => n.id === selectedNodeId);
    const nextBool = !isTruthyVariableValue(target?.data.initialValue);
    updateSelectedNodeData({ initialValue: nextBool ? 'true' : 'false' });
  }, [selectedNodeId, updateSelectedNodeData]);

  const handleFileReadPathChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => {
      updateSelectedNodeData({ relativePath: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleFileReadNormalizeChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ normalizeLineEndings: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleCapCutDraftNameChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({ draftName: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleChooseCapCutDirectory = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.chooseCapCutDraftsDirectory) return;
    try {
      const result = await api.chooseCapCutDraftsDirectory();
      if (!result.canceled) {
        setCapcutSettings(result.settings);
        await refreshCapCutDrafts();
        onNotify('Đã cập nhật thư mục dự án CapCut.');
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Lỗi chọn thư mục CapCut: ${err.message}`
          : 'Không thể chọn thư mục dự án CapCut.',
      );
    }
  }, [onNotify, refreshCapCutDrafts]);

  const handleSrtAutoFixChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ autoFixFromRef: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleSrtCheckIntegrityChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ checkIntegrity: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleFileWriteTemplateChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ relativePathTemplate: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleFileWriteConflictModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({
        conflictMode: event.target.value === 'skip' ? 'skip' : 'overwrite',
      });
    },
    [updateSelectedNodeData],
  );

  const handleImagePromptTemplateChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      updateSelectedNodeData({ promptTemplate: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleImageAspectRatioChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({
        aspectRatio: event.target.value as WorkflowGraphNodeData['aspectRatio'],
      });
    },
    [updateSelectedNodeData],
  );

  const handleImageOutputFormatChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({
        outputFormat: event.target.value as WorkflowGraphNodeData['outputFormat'],
      });
    },
    [updateSelectedNodeData],
  );

  const handleImageModelChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({ model: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleImagePathTemplateChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ relativePathTemplate: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleImageConflictModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const next = event.target.value;
      updateSelectedNodeData({
        conflictMode:
          next === 'overwrite' || next === 'skip' ? next : 'versioned',
      });
    },
    [updateSelectedNodeData],
  );

  const handleImageConversationKeyChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ conversationKey: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleSendPromptConversationUrlChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ conversationUrl: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleInspectorAddReferenceImageChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const targetPath = event.target.value.trim();
      event.target.value = '';
      if (!targetPath || !selectedNodeId) return;
      const node = nodesRef.current.find((n) => n.id === selectedNodeId);
      const existing = Array.isArray(node?.data?.referenceImages)
        ? (node.data.referenceImages as string[])
        : [];
      if (existing.includes(targetPath)) return;
      if (node?.type === 'podcast.send-prompt' && existing.length >= 3) {
        return;
      }
      updateSelectedNodeData({ referenceImages: [...existing, targetPath] });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleInspectorRemoveReferenceImageClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const targetPath = event.currentTarget.dataset.path;
      if (!targetPath || !selectedNodeId) return;
      const node = nodesRef.current.find((n) => n.id === selectedNodeId);
      const existing = Array.isArray(node?.data?.referenceImages)
        ? (node.data.referenceImages as string[])
        : [];
      updateSelectedNodeData({
        referenceImages: existing.filter((p) => p !== targetPath),
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleOpenInspectorImageClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const relPath = event.currentTarget.dataset.path;
      if (!relPath) return;
      handleOpenProjectPath(relPath);
    },
    [handleOpenProjectPath],
  );

  const handleNotifyTitleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ title: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleNotifyMessageValueChange = useCallback(
    (nextValue: string) => {
      updateSelectedNodeData({ message: nextValue });
    },
    [updateSelectedNodeData],
  );

  const handleNotifyLevelChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({ level: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleNotifyChannelModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({
        channelMode: event.target.value === 'custom' ? 'custom' : 'default',
      });
    },
    [updateSelectedNodeData],
  );

  const handleNotifyChannelToggle = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const channel = event.currentTarget.dataset.channel;
      if (!channel || !selectedNodeId) return;
      const targetNode = nodesRef.current.find((n) => n.id === selectedNodeId);
      const current = Array.isArray(targetNode?.data?.channels)
        ? new Set(targetNode.data.channels.map(String))
        : new Set<string>(['in-app', 'os']);
      if (event.target.checked) {
        current.add(channel);
      } else {
        current.delete(channel);
      }
      updateSelectedNodeData({ channels: Array.from(current) });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleNotifyFailOnErrorChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({ failOnError: event.target.checked });
    },
    [updateSelectedNodeData],
  );

  const handleSessionModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      updateSelectedNodeData({
        sessionMode: event.target.value as 'batch' | 'single' | 'fresh',
      });
    },
    [updateSelectedNodeData],
  );

  const handleTurnsPerTabChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateSelectedNodeData({
        turnsPerTab: Math.max(1, Math.min(100, Number(event.target.value) || 3)),
      });
    },
    [updateSelectedNodeData],
  );

  const handleNoteTextChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      updateSelectedNodeData({ noteText: event.target.value });
    },
    [updateSelectedNodeData],
  );

  const handleSplitRegexRulesChange = useCallback(
    (nextValue: string) => {
      if (!selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentRules = Array.isArray(target?.data.regexRules)
        ? target.data.regexRules
        : DEFAULT_SPLIT_REGEX_RULES;
      const currentSerialized = JSON.stringify(currentRules, null, 2);
      const parsed = parseRegexRulesJson(nextValue);
      if (!parsed.ok) {
        setRegexRulesDraft({
          nodeId: selectedNodeId,
          text: nextValue,
          baseJson: currentSerialized,
          error: parsed.error,
        });
        return;
      }
      const nextBaseJson = JSON.stringify(parsed.rules, null, 2);
      setRegexRulesDraft({
        nodeId: selectedNodeId,
        text: nextValue,
        baseJson: nextBaseJson,
        error: null,
      });
      updateSelectedNodeData({ regexRules: parsed.rules });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleInlineProfileFieldChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const field = event.currentTarget.dataset.field as
        | keyof SpeechProfile
        | undefined;
      if (!field || !selectedNodeId) return;
      const target = nodesRef.current.find((n) => n.id === selectedNodeId);
      const currentProfile = (target?.data.profile as SpeechProfile | undefined) || {};
      updateSelectedNodeData({
        profile: {
          ...currentProfile,
          [field]: event.target.value,
        },
      });
    },
    [selectedNodeId, updateSelectedNodeData],
  );

  const handleRetryIteration = useCallback(
    async (forEachNodeId: string, itemIndex: number) => {
      const api = window.podcastStudioApi;
      const instanceId = runtimeState?.instance.instanceId;
      if (!api?.retryWorkflowIteration || !instanceId) return;

      const key = `${forEachNodeId}:${itemIndex}`;
      setRetryingKey(key);
      try {
        const updated = await api.retryWorkflowIteration({
          instanceId,
          forEachNodeId,
          itemIndex,
        });
        applyRuntimeStateToCanvas(updated);
        onNotify(`Đang chạy lại phần tử #${itemIndex + 1}...`);
      } catch (error) {
        onNotify(
          error instanceof Error
            ? error.message
            : 'Không thể chạy lại phần tử này.',
        );
      } finally {
        setRetryingKey(null);
      }
    },
    [applyRuntimeStateToCanvas, onNotify, runtimeState?.instance.instanceId],
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId],
  );

  const selectedNodeMeta = useMemo(() => {
    if (!selectedNode) return null;
    const nodeType = String(selectedNode.type || 'flow.variable');
    return resolveBlockMetadata(nodeType, specs[nodeType]);
  }, [selectedNode, specs]);

  const handleCopySelectedNodeType = useCallback(() => {
    if (!selectedNodeMeta) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(selectedNodeMeta.type);
      onNotify(`Đã sao chép block type: ${selectedNodeMeta.type}`);
    }
  }, [onNotify, selectedNodeMeta]);

  const selectedNodeConnectedVars = useMemo(() => {
    if (!selectedNode) return new Set<string>();
    const handles = connectedHandlesByNodeId[selectedNode.id] || [];
    return new Set(
      handles.filter((h) => h.startsWith('var:')).map((h) => h.slice(4)),
    );
  }, [connectedHandlesByNodeId, selectedNode]);

  const selectedActivityState = useMemo(() => {
    if (!selectedNode || !runtimeState?.nodeStates) return null;
    const effective = filterEffectiveActivityStates(
      runtimeState.nodeStates,
      runtimeState.retryBaselineCounts,
    );
    const matches = effective.filter((a) => a.activityId === selectedNode.id);
    return matches.length > 0 ? matches[matches.length - 1] : null;
  }, [runtimeState?.nodeStates, runtimeState?.retryBaselineCounts, selectedNode]);

  const selectedSrtValidateEntries = useMemo<SrtValidateRunEntry[]>(() => {
    if (
      !selectedNode ||
      selectedNode.type !== 'podcast.srt-validate' ||
      !runtimeState?.nodeStates
    ) {
      return [];
    }
    const instanceId = runtimeState.instance.instanceId;
    return runtimeState.nodeStates
      .filter((act) => act.activityId === selectedNode.id)
      .flatMap((act) => {
        const output = (act.output || {}) as {
          srt?: unknown;
          valid?: unknown;
          report?: SrtValidationReport;
          invalid?: SrtValidationReport;
        };
        const report = output.report || output.invalid;
        if (!report) return [];
        const srtMeta = (
          (act.metadata || {}) as {
            srtValidation?: {
              label?: string;
              filePath?: string | null;
              hasRefSrt?: boolean;
              checkIntegrity?: boolean;
              refSrtText?: string;
            };
          }
        ).srtValidation;
        const srtText =
          typeof output.srt === 'string'
            ? output.srt
            : typeof output.valid === 'string'
              ? output.valid
              : '';
        const filePath = report.filePath ?? srtMeta?.filePath ?? null;
        const label =
          String(report.label || srtMeta?.label || '').trim() ||
          (filePath ? filePath.split('/').pop() || filePath : 'Validate SRT');
        const refSrtText = String(srtMeta?.refSrtText || '');
        const hasRefSrt = Boolean(
          srtMeta?.hasRefSrt ?? report.hasRefSrt ?? refSrtText.trim(),
        );
        return [
          {
            instanceId,
            activityId: act.activityId,
            executionId: act.executionId,
            label,
            filePath,
            srtText,
            refSrtText,
            hasRefSrt,
            checkIntegrity:
              report.checkIntegrity ?? srtMeta?.checkIntegrity ?? true,
            report,
            updatedAt: act.updatedAt,
          },
        ];
      });
  }, [runtimeState, selectedNode]);

  useEffect(() => {
    setSrtValidateBanner(null);
  }, [selectedNodeId]);

  const reloadCurrentWorkflowState = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.getLatestProjectWorkflowState) return;
    const currentFlowId = activeFlowIdRef.current;
    const latestState = await api.getLatestProjectWorkflowState(
      currentFlowId
        ? { projectId: project.id, flowId: currentFlowId }
        : project.id,
    );
    if (latestState) {
      applyRuntimeStateToCanvas(latestState);
    }
  }, [applyRuntimeStateToCanvas, project.id]);

  const handleQuickFixSrtEntry = useCallback(
    async (entry: SrtValidateRunEntry, blockId?: string | null) => {
      const api = window.podcastStudioApi;
      if (!api?.applySrtFix) return;
      const busyToken = blockId
        ? `${entry.executionId}:${blockId}`
        : entry.executionId;
      setSrtValidateBusyKey(busyToken);
      try {
        const currentCheckIntegrity =
          selectedNode?.type === 'podcast.srt-validate'
            ? selectedNode.data.checkIntegrity !== false
            : entry.checkIntegrity;
        const result = await api.applySrtFix({
          srt: entry.srtText,
          filePath: entry.filePath,
          fromFile: Boolean(entry.filePath),
          refSrt: entry.refSrtText,
          blockId: blockId || null,
          checkIntegrity: currentCheckIntegrity,
          instanceId: entry.instanceId,
          activityId: entry.activityId,
          executionId: entry.executionId,
          label: entry.label,
        });
        await reloadCurrentWorkflowState();
        if (result.fixedCount > 0) {
          const saveNote = result.savedPath
            ? ` và đã lưu vào ${result.savedPath}`
            : '';
          const remainNote = result.report.isValid
            ? ' — Đã hợp lệ!'
            : ` — Còn ${result.report.errorCount} lỗi khác.`;
          setSrtValidateBanner({
            tone: result.report.isValid ? 'success' : 'warning',
            message: `${entry.label}: Đã sửa ${result.fixedCount} block${saveNote}${remainNote}`,
          });
        } else {
          setSrtValidateBanner({
            tone: 'info',
            message: `${entry.label}: Không có block nào phù hợp để sửa theo SRT gốc.`,
          });
        }
      } catch (err) {
        setSrtValidateBanner({
          tone: 'danger',
          message:
            err instanceof Error
              ? `Lỗi Quick Fix: ${err.message}`
              : 'Không thể tự động sửa SRT.',
        });
      } finally {
        setSrtValidateBusyKey(null);
      }
    },
    [reloadCurrentWorkflowState, selectedNode],
  );

  const handleQuickFixAllSrtEntries = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.applySrtFix) return;
    const fixableEntries = selectedSrtValidateEntries.filter(
      (item) => item.report.fixableCount > 0 && item.hasRefSrt,
    );
    if (fixableEntries.length === 0) return;

    setSrtValidateBusyKey('__all__');
    let totalFixedBlocks = 0;
    let totalSavedFiles = 0;
    let remainingInvalid = 0;
    try {
      const currentCheckIntegrity =
        selectedNode?.type === 'podcast.srt-validate'
          ? selectedNode.data.checkIntegrity !== false
          : true;

      for (const entry of fixableEntries) {
        const result = await api.applySrtFix({
          srt: entry.srtText,
          filePath: entry.filePath,
          fromFile: Boolean(entry.filePath),
          refSrt: entry.refSrtText,
          blockId: null,
          checkIntegrity: currentCheckIntegrity,
          instanceId: entry.instanceId,
          activityId: entry.activityId,
          executionId: entry.executionId,
          label: entry.label,
        });
        totalFixedBlocks += result.fixedCount;
        if (result.savedPath) totalSavedFiles += 1;
        if (!result.report.isValid) remainingInvalid += 1;
      }

      await reloadCurrentWorkflowState();
      setSrtValidateBanner({
        tone: remainingInvalid === 0 ? 'success' : 'warning',
        message: `Quick Fix hoàn tất: đã sửa ${totalFixedBlocks} block trên ${fixableEntries.length} mục${
          totalSavedFiles > 0 ? ` (đã lưu ${totalSavedFiles} tệp)` : ''
        }${remainingInvalid > 0 ? ` · Còn ${remainingInvalid} mục có lỗi cần kiểm tra thêm.` : '.'}`,
      });
    } catch (err) {
      setSrtValidateBanner({
        tone: 'danger',
        message:
          err instanceof Error
            ? `Lỗi Quick Fix tất cả: ${err.message}`
            : 'Không thể Quick Fix toàn bộ danh sách.',
      });
    } finally {
      setSrtValidateBusyKey(null);
    }
  }, [reloadCurrentWorkflowState, selectedNode, selectedSrtValidateEntries]);

  const handleRevalidateSrtEntry = useCallback(
    async (entry: SrtValidateRunEntry) => {
      const api = window.podcastStudioApi;
      if (!api?.validateSrt) return;
      setSrtValidateBusyKey(entry.executionId);
      try {
        const currentCheckIntegrity =
          selectedNode?.type === 'podcast.srt-validate'
            ? selectedNode.data.checkIntegrity !== false
            : entry.checkIntegrity;
        const result = await api.validateSrt({
          srt: entry.srtText,
          filePath: entry.filePath,
          fromFile: Boolean(entry.filePath),
          refSrt: entry.refSrtText,
          checkIntegrity: currentCheckIntegrity,
          instanceId: entry.instanceId,
          activityId: entry.activityId,
          executionId: entry.executionId,
          label: entry.label,
        });
        await reloadCurrentWorkflowState();
        setSrtValidateBanner({
          tone: result.report.isValid ? 'success' : 'warning',
          message: result.report.isValid
            ? `${entry.label}: Đã kiểm tra lại — Hợp lệ (${result.report.blockCount} block).`
            : `${entry.label}: Đã kiểm tra lại — Còn ${result.report.errorCount} lỗi.`,
        });
      } catch (err) {
        setSrtValidateBanner({
          tone: 'danger',
          message:
            err instanceof Error
              ? `Không thể kiểm tra lại: ${err.message}`
              : 'Lỗi kiểm tra lại SRT.',
        });
      } finally {
        setSrtValidateBusyKey(null);
      }
    },
    [reloadCurrentWorkflowState, selectedNode],
  );

  const handleOpenSrtFileEntry = useCallback(
    async (filePath: string) => {
      const api = window.podcastStudioApi;
      if (!api?.openProjectPath) return;
      try {
        await api.openProjectPath(filePath);
      } catch (err) {
        onNotify(
          err instanceof Error
            ? `Không mở được tệp ${filePath}: ${err.message}`
            : `Không mở được tệp ${filePath}.`,
        );
      }
    },
    [onNotify],
  );

  const handleSaveNewSrtFileEntry = useCallback(
    async (entry: SrtValidateRunEntry, targetPath: string) => {
      const api = window.podcastStudioApi;
      if (!api?.applySrtFix) return;
      setSrtValidateBusyKey(entry.executionId);
      try {
        const currentCheckIntegrity =
          selectedNode?.type === 'podcast.srt-validate'
            ? selectedNode.data.checkIntegrity !== false
            : entry.checkIntegrity;
        const result = await api.applySrtFix({
          srt: entry.srtText,
          saveToFilePath: targetPath,
          saveOnly: true,
          refSrt: entry.refSrtText,
          checkIntegrity: currentCheckIntegrity,
          instanceId: entry.instanceId,
          activityId: entry.activityId,
          executionId: entry.executionId,
          label: entry.label,
        });
        await reloadCurrentWorkflowState();
        setSrtValidateBanner({
          tone: 'success',
          message: `Đã lưu tệp mới vào ${result.savedPath || targetPath}.`,
        });
      } catch (err) {
        setSrtValidateBanner({
          tone: 'danger',
          message:
            err instanceof Error
              ? `Không thể lưu tệp: ${err.message}`
              : 'Lỗi khi lưu tệp SRT mới.',
        });
      } finally {
        setSrtValidateBusyKey(null);
      }
    },
    [reloadCurrentWorkflowState, selectedNode],
  );

  const isRunning = runtimeState?.instance.status === 'running';
  const waitingTask = runtimeState?.waitingTasks?.[0] || null;

  const handleRetrySelectedNode = useCallback(() => {
    if (!selectedNode) return;
    void handleRetryNode(selectedNode.id);
  }, [handleRetryNode, selectedNode]);

  const handleSelectInspectorIoTab = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const next = event.currentTarget.dataset.tab as 'output' | 'input' | undefined;
      if (next) setInspectorIoTab(next);
    },
    [],
  );

  const selectedInputValue =
    selectedActivityState?.metadata?.inputPreview !== undefined
      ? selectedActivityState.metadata.inputPreview
      : selectedNode?.data.runtimeInputPreview;

  const selectedOutputValue =
    selectedActivityState?.output !== undefined &&
    selectedActivityState.output !== null
      ? selectedActivityState.output
      : selectedNode?.data.runtimeOutput ?? null;

  const selectedAudioAsset = useMemo(() => {
    if (!selectedOutputValue || typeof selectedOutputValue !== 'object') {
      return null;
    }
    const outObj = selectedOutputValue as {
      audio?: {
        relativePath?: string;
        fileName?: string;
        duration?: number | null;
        durationFormatted?: string;
        sizeFormatted?: string;
      };
      asset?: {
        relativePath?: string;
        fileName?: string;
        duration?: number | null;
        durationFormatted?: string;
        sizeFormatted?: string;
      };
    };
    const maybe = outObj.audio || outObj.asset;
    return maybe?.relativePath ? maybe : null;
  }, [selectedOutputValue]);

  const selectedImageAssets = useMemo(
    () => extractDisplayImageItems(selectedOutputValue),
    [selectedOutputValue],
  );

  const projectTextConfig = useMemo(
    () =>
      resolveUiProjectTextConfig(project, {
        defaultTextModel: defaultTextModel || undefined,
        defaultReasoning,
      }),
    [defaultReasoning, defaultTextModel, project],
  );

  const geminiImageModels = useMemo(
    () =>
      gatewayModels.filter(
        (m) => m.provider === 'gemini' || m.id.startsWith('gemini/'),
      ),
    [gatewayModels],
  );

  const selectedOutputChunks = useMemo(() => {
    if (!selectedOutputValue || typeof selectedOutputValue !== 'object') {
      return null;
    }
    const chunks = (selectedOutputValue as { chunks?: unknown }).chunks;
    if (!Array.isArray(chunks)) return null;
    return chunks.map((c) => (typeof c === 'string' ? c : JSON.stringify(c, null, 2)));
  }, [selectedOutputValue]);

  const selectedOutputScript = useMemo(() => {
    if (!selectedOutputValue || typeof selectedOutputValue !== 'object') {
      return null;
    }
    const script = (selectedOutputValue as { script?: unknown }).script;
    return typeof script === 'string' && script.length > 0 ? script : null;
  }, [selectedOutputValue]);

  const selectedScenarioVariables = useMemo(() => {
    if (selectedNode?.type !== 'podcast.scenario') return [];
    const scenarioId = String(selectedNode.data.scenarioId || '');
    const selectedScenario = activeScenarios.find((s) => s.id === scenarioId);
    return extractScenarioConfigurableVariables(selectedScenario);
  }, [activeScenarios, selectedNode]);

  const selectedScenarioValues = useMemo<Record<string, unknown>>(() => {
    if (
      selectedNode?.data.values &&
      typeof selectedNode.data.values === 'object' &&
      !Array.isArray(selectedNode.data.values)
    ) {
      return selectedNode.data.values as Record<string, unknown>;
    }
    return {};
  }, [selectedNode]);

  const selectedIoText = useMemo(() => {
    if (inspectorIoTab === 'input') {
      if (selectedInputValue === undefined || selectedInputValue === null) {
        return '';
      }
      return typeof selectedInputValue === 'string'
        ? selectedInputValue
        : JSON.stringify(selectedInputValue, null, 2);
    }
    if (selectedOutputScript) return selectedOutputScript;
    if (selectedOutputValue === undefined || selectedOutputValue === null) {
      return '';
    }
    return typeof selectedOutputValue === 'string'
      ? selectedOutputValue
      : JSON.stringify(selectedOutputValue, null, 2);
  }, [inspectorIoTab, selectedInputValue, selectedOutputScript, selectedOutputValue]);

  const handleCopyInspectorIo = useCallback(() => {
    if (!selectedIoText) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(selectedIoText);
      onNotify('Đã sao chép nội dung.');
    }
  }, [onNotify, selectedIoText]);

  const forEachGroups = useMemo(() => {
    const latestByNode = new Map<
      string,
      { nodeId: string; label: string; iterations: WorkflowForEachIterationItem[] }
    >();
    for (const act of runtimeState?.nodeStates || []) {
      if (act.type === 'flow.for-each' && Array.isArray(act.metadata?.iterations)) {
        latestByNode.set(act.activityId, {
          nodeId: act.activityId,
          label: act.name,
          iterations: act.metadata.iterations,
        });
      }
    }
    return Array.from(latestByNode.values());
  }, [runtimeState?.nodeStates]);

  const selectedForEachGroup = useMemo(() => {
    if (!selectedNode) return null;
    const direct = forEachGroups.find((g) => g.nodeId === selectedNode.id);
    if (direct) return direct;
    const incomingFromLoop = edges.find(
      (e) => e.target === selectedNode.id && e.sourceHandle === 'item',
    );
    if (!incomingFromLoop) return null;
    return forEachGroups.find((g) => g.nodeId === incomingFromLoop.source) || null;
  }, [edges, forEachGroups, selectedNode]);

  const generatedAudioChunks = useMemo(() => {
    const seenPaths = new Set<string>();
    const items: Array<{
      executionId: string;
      name: string;
      relativePath: string;
      duration?: number | null;
    }> = [];
    const audioExtRegex = /\.(wav|mp3|m4a|aac|ogg|flac|opus)$/i;

    for (const grp of forEachGroups) {
      for (const it of grp.iterations) {
        const asset = it.asset as
          | (typeof it.asset & { kind?: string })
          | undefined;
        const rel = asset?.relativePath;
        if (!rel || seenPaths.has(rel)) continue;
        const kind = String(asset?.kind || '')
          .trim()
          .toLowerCase();
        const isAudio =
          kind.startsWith('audio/') ||
          (!kind.startsWith('image/') &&
            (audioExtRegex.test(rel) ||
              typeof asset?.duration === 'number' ||
              typeof it.duration === 'number'));
        if (!isAudio) continue;
        seenPaths.add(rel);
        items.push({
          executionId: `${grp.nodeId}-item-${it.index}`,
          name: `#${it.index + 1} (${grp.label})`,
          relativePath: rel,
          duration: asset?.duration ?? it.duration,
        });
      }
    }

    for (const act of runtimeState?.nodeStates || []) {
      const rawAudio = act.output?.audio || act.output?.asset;
      if (act.taskType === 'audio.generate-chunk' && rawAudio) {
        const asset = rawAudio as {
          relativePath?: string;
          duration?: number | null;
        };
        if (asset.relativePath && !seenPaths.has(asset.relativePath)) {
          seenPaths.add(asset.relativePath);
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
  }, [forEachGroups, runtimeState]);

  const runtimeStatusMeta = runtimeState?.instance
    ? getRuntimeStatusMeta(runtimeState.instance.status)
    : null;

  const runtimeBadgeClass =
    runtimeStatusMeta?.tone === 'success'
      ? 'dps-badge-success'
      : runtimeStatusMeta?.tone === 'danger'
        ? styles.runtimeBadgeDanger
        : runtimeStatusMeta?.tone === 'warning'
          ? 'dps-badge-warning'
          : runtimeStatusMeta?.tone === 'accent'
            ? 'dps-badge-accent'
            : 'dps-badge-neutral';

  const dockWatchMeta = useMemo(() => {
    const acts = runtimeState?.nodeStates || [];
    const totalCount = acts.length;
    const doneCount = acts.filter((a) => a.status === 'completed').length;
    const progressSuffix = totalCount > 0 ? `${doneCount}/${totalCount}` : '';

    if (waitingTask) {
      return {
        cls: styles.dockWatchWaiting,
        label: 'Review',
        count: progressSuffix,
      };
    }
    if (isRunning) {
      return {
        cls: styles.dockWatchRunning,
        label: 'Running',
        count: progressSuffix,
      };
    }
    if (runtimeState?.instance?.status === 'completed') {
      return {
        cls: styles.dockWatchCompleted,
        label: 'Timeline',
        count: progressSuffix,
      };
    }
    if (runtimeState?.instance?.status === 'failed') {
      return {
        cls: styles.dockWatchFailed,
        label: 'Failed',
        count: progressSuffix,
      };
    }
    return {
      cls: '',
      label: 'Timeline',
      count: '',
    };
  }, [isRunning, runtimeState?.instance?.status, runtimeState?.nodeStates, waitingTask]);

  const addFlowTrailingAction = (
    <div ref={switcherRef} className={styles.switcherWrapper}>
      <div className={styles.splitGroup}>
        <button
          type="button"
          className={`${styles.splitBtn} ${styles.splitBtnIcon}`}
          onClick={handleCreateBlankProjectFlow}
          title="Thêm Flow trống mới vào dự án"
          aria-label="Thêm Flow trống mới"
        >
          <Plus size={14} strokeWidth={2.1} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`${styles.splitBtn} ${styles.splitBtnCaret}`}
          onClick={handleToggleSwitcher}
          aria-haspopup="menu"
          aria-expanded={switcherOpen}
          title="Tìm và thêm từ Flow Library"
          aria-label="Tuỳ chọn thêm Flow"
        >
          <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      {switcherOpen && (
        <div
          className={styles.popoverPanel}
          role="menu"
          aria-label="Danh sách Flow mẫu"
          onKeyDown={handleDropdownMenuKeyDown}
        >
          <input
            type="text"
            className="dps-input"
            value={switcherSearch}
            onChange={handleSwitcherSearchChange}
            placeholder="Tìm flow..."
            aria-label="Tìm flow"
            autoFocus
          />
          <div className={styles.popoverList}>
            {filteredSwitcherFlows.length === 0 ? (
              <div className={styles.popoverEmpty}>
                {flowLibrary.length === 0
                  ? 'Chưa có Flow mẫu nào.'
                  : 'Không tìm thấy Flow phù hợp.'}
              </div>
            ) : (
              filteredSwitcherFlows.map((item) => {
                const isCurrentSource =
                  sourceDefinitionId === item.definitionId;
                return (
                  <button
                    key={item.definitionId}
                    type="button"
                    role="menuitem"
                    data-definition-id={item.definitionId}
                    onClick={handleApplyLibraryFlowFromSwitcher}
                    className={`${styles.popoverFlowItem} ${
                      isCurrentSource ? styles.popoverFlowItemActive : ''
                    }`}
                  >
                    <div className={styles.popoverFlowTitle}>{item.name}</div>
                    <span className={styles.popoverFlowMeta}>
                      {item.channelTag || `${item.summary.nodeCount} block`}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <FlowNodeActionsProvider value={nodeActionsValue}>
      <div className={styles.studioSurface}>
        <div className={styles.toolbar}>
          <div className={styles.toolbarLeft}>
            <ProjectFlowTabs
              flows={projectFlows}
              activeFlowId={activeFlowId}
              isDirty={isDirty}
              renameRequestToken={renameRequestToken}
              onSelectFlow={handleSelectProjectFlow}
              onDeleteFlow={handleDeleteProjectFlowTab}
              onRenameFlow={handleApplyFlowRename}
              onReorderFlows={handleReorderProjectFlows}
              trailingAction={addFlowTrailingAction}
            />
          </div>

          <div
            className={styles.toolbarActions}
            role="toolbar"
            aria-label="Công cụ Flow"
          >
            {runtimeStatusMeta && (
              <span
                className={`dps-badge ${runtimeBadgeClass}`}
                title={`Trạng thái chạy gần nhất: ${runtimeState?.instance?.status || ''}`}
              >
                {runtimeStatusMeta.label}
              </span>
            )}
            {draftRevision !== null && (
              <span
                className={styles.revMeta}
                title={`Phiên bản lưu gần nhất: rev ${draftRevision}`}
              >
                v{draftRevision}
              </span>
            )}

            <div
              ref={saveMenuRef}
              className={styles.splitBtnWrapper}
              role="group"
              aria-label="Lưu Flow"
            >
              <div
                className={`${styles.splitGroup} ${styles.saveSplitGroup}`}
                data-dirty={isDirty ? 'true' : undefined}
              >
                <button
                  type="button"
                  className={`${styles.splitBtn} ${styles.splitBtnMain}`}
                  onClick={handleSaveDraft}
                  disabled={isSaving}
                  title={
                    isDirty
                      ? 'Có thay đổi chưa lưu — Lưu Flow (Cmd/Ctrl + S)'
                      : 'Lưu Flow cho dự án hiện tại (Cmd/Ctrl + S)'
                  }
                >
                  {isDirty && (
                    <span
                      className={styles.saveDirtyDot}
                      aria-hidden="true"
                    />
                  )}
                  <Save size={13} strokeWidth={1.9} aria-hidden="true" />
                  <span>{isSaving ? 'Đang lưu...' : 'Lưu'}</span>
                </button>
                <button
                  type="button"
                  className={`${styles.splitBtn} ${styles.splitBtnCaret}`}
                  onClick={handleToggleSaveMenu}
                  aria-haspopup="menu"
                  aria-expanded={saveMenuOpen}
                  title="Tuỳ chọn lưu và mẫu Flow"
                  aria-label="Tuỳ chọn lưu và mẫu Flow"
                >
                  <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              {saveMenuOpen && (
                <div
                  className={styles.saveMenuPanel}
                  role="menu"
                  aria-label="Tuỳ chọn lưu và mẫu Flow"
                  onKeyDown={handleDropdownMenuKeyDown}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.saveMenuItem}
                    onClick={handleOpenSaveAsModal}
                  >
                    <BookmarkPlus size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>Lưu thành Flow mẫu mới...</span>
                  </button>

                  {sourceTemplate && !sourceTemplate.isDefault && (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.saveMenuItem}
                      onClick={handleUpdateSourceTemplate}
                    >
                      <RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />
                      <span>Cập nhật mẫu "{sourceTemplate.name}"</span>
                    </button>
                  )}

                  <hr className={styles.menuSeparator} />

                  <button
                    type="button"
                    role="menuitem"
                    className={styles.saveMenuItem}
                    onClick={handleRequestInlineRename}
                  >
                    <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>Đổi tên Flow hiện tại</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className={styles.saveMenuItem}
                    onClick={handleDuplicateFromSaveMenu}
                  >
                    <Copy size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>Nhân bản Flow hiện tại</span>
                  </button>

                  <hr className={styles.menuSeparator} />

                  <button
                    type="button"
                    role="menuitem"
                    className={styles.saveMenuItem}
                    onClick={handleResetTemplate}
                  >
                    <RotateCcw size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span>Khôi phục Mẫu 3 bước mặc định</span>
                  </button>
                </div>
              )}
            </div>

            <span
              className={styles.toolbarSeparator}
              role="separator"
              aria-orientation="vertical"
            />

            <button
              type="button"
              className={styles.inspectorToggleBtn}
              aria-pressed={inspectorOpen}
              onClick={handleToggleInspector}
              title={inspectorOpen ? 'Đóng Block Inspector' : 'Mở Block Inspector'}
            >
              {inspectorOpen ? (
                <PanelRightClose size={14} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <PanelRightOpen size={14} strokeWidth={1.8} aria-hidden="true" />
              )}
              <span>Inspector</span>
            </button>
          </div>
        </div>

        <div className={styles.mainArea}>
          <div className={styles.canvasColumn}>
            <div ref={canvasFrameRef} className={styles.flowFrame}>
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
                connectionLineType={ConnectionLineType.SmoothStep}
                onNodesChange={handleNodesChange}
                onEdgesChange={handleEdgesChange}
                onConnect={onConnect}
                onConnectStart={handleConnectStart}
                onConnectEnd={handleConnectEnd}
                onNodeClick={handleNodeClick}
                onNodeDoubleClick={handleNodeDoubleClick}
                onNodeDragStart={handleNodeDragStart}
                onPaneClick={handlePaneClick}
                panOnScroll
                panOnScrollMode={PanOnScrollMode.Free}
                zoomOnPinch
                zoomOnScroll={false}
                deleteKeyCode={DELETE_KEYS}
                colorMode="light"
                proOptions={REACT_FLOW_PRO_OPTIONS}
                fitView
                fitViewOptions={FIT_VIEW_OPTIONS}
              >
                <Background color="#e2e8f0" gap={20} size={1.25} />
                <Controls position="top-left" showInteractive={false} />
                <MiniMap
                  position="bottom-left"
                  pannable
                  zoomable
                  nodeColor="#cbd5e1"
                  maskColor="rgb(241 245 249 / 65%)"
                  className={styles.miniMap}
                />

                {waitingTask && !runDrawerOpen && (
                  <Panel position="top-center" className={styles.centerPanel}>
                    <div className={styles.waitingCanvasBanner}>
                      <UserCheck size={14} />
                      <span className={styles.waitingCanvasBannerText}>
                        Đang chờ duyệt:{' '}
                        <strong>
                          {waitingTask.metadata?.title || waitingTask.name}
                        </strong>
                      </span>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={handleOpenHumanReviewDrawer}
                      >
                        Mở lại khung duyệt
                      </Button>
                    </div>
                  </Panel>
                )}

                {/* Floating Bottom-Center Action Dock (Postman Flows style) */}
                <Panel position="bottom-center" className={styles.centerPanel}>
                  <div className={styles.bottomDock}>
                    <button
                      type="button"
                      className={styles.dockBtn}
                      onClick={handleUndo}
                      disabled={historyCounts.past === 0}
                      title="Hoàn tác (Cmd/Ctrl+Z)"
                    >
                      <Undo2 size={14} />
                    </button>
                    <button
                      type="button"
                      className={styles.dockBtn}
                      onClick={handleRedo}
                      disabled={historyCounts.future === 0}
                      title="Làm lại (Cmd/Ctrl+Shift+Z)"
                    >
                      <Redo2 size={14} />
                    </button>

                    <span className={styles.dockDivider} />

                    <button
                      type="button"
                      className={styles.dockBtn}
                      onClick={handleFitView}
                      title="Căn vừa màn hình"
                    >
                      <Maximize2 size={14} />
                    </button>
                    <button
                      type="button"
                      className={styles.dockBtn}
                      onClick={handleAutoLayout}
                      title="Sắp xếp tự động"
                    >
                      <LayoutGrid size={14} />
                    </button>

                    <span className={styles.dockDivider} />

                    {isRunning ? (
                      <button
                        type="button"
                        className={styles.dockStopBtn}
                        onClick={handleStopFlow}
                      >
                        <Square size={12} fill="currentColor" />
                        <span>Stop</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.dockRunBtn}
                        onClick={handleRunFlow}
                      >
                        <Play size={13} fill="currentColor" />
                        <span>Run</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className={`${styles.dockWatchBtn} ${dockWatchMeta.cls}`}
                      onClick={handleOpenHumanReviewDrawer}
                      title="Mở Run Timeline (xem các bước chạy, hội thoại & Human Review)"
                    >
                      {dockWatchMeta.cls ? (
                        <span className={styles.dockWatchDot} aria-hidden="true" />
                      ) : (
                        <Activity size={13} />
                      )}
                      <span>{dockWatchMeta.label}</span>
                      {dockWatchMeta.count && (
                        <span className={styles.dockWatchCount}>
                          {dockWatchMeta.count}
                        </span>
                      )}
                    </button>

                    <span className={styles.dockDivider} />

                    <button
                      type="button"
                      className={styles.dockBtn}
                      onClick={handleOpenDockPalette}
                      title="Tìm & thêm Block vào Flow"
                    >
                      <Plus size={14} />
                      <span>Block</span>
                    </button>
                    <button
                      type="button"
                      className={styles.dockBtn}
                      onClick={handleAddNote}
                      title="Thêm ghi chú (Note)"
                    >
                      <StickyNote size={14} />
                    </button>
                  </div>
                </Panel>
              </ReactFlow>

              <BlockSearchPalette
                open={paletteState.open}
                anchorPosition={paletteState.anchorScreen}
                connectionHint={
                  paletteState.sourceConnection
                    ? paletteState.sourceConnection.sourceHandle || 'output'
                    : null
                }
                onlyConnectableTargets={Boolean(paletteState.sourceConnection)}
                onSelect={handleSelectPaletteBlock}
                onClose={handleClosePalette}
              />
            </div>
          </div>

          {inspectorOpen && (
            <aside className={styles.inspectorPane}>
              <div className={styles.inspectorHeader}>
                {selectedNode && selectedNodeMeta ? (
                  <div className={styles.inspectorHeaderIdentity}>
                    <span
                      className={`${styles.inspectorIconBox} ${
                        INSPECTOR_TONE_CLASS[selectedNodeMeta.visualTone]
                      }`}
                    >
                      <BlockTypeIcon type={selectedNodeMeta.type} size={13} />
                    </span>
                    <div className={styles.inspectorHeaderText}>
                      <span
                        className={styles.inspectorTitle}
                        title={String(
                          selectedNode.data.label || selectedNodeMeta.blockLabel,
                        )}
                      >
                        {String(
                          selectedNode.data.label || selectedNodeMeta.blockLabel,
                        )}
                      </span>
                      <div className={styles.inspectorSubrow}>
                        <span className={styles.inspectorSubLabel}>
                          {selectedNodeMeta.blockLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`${styles.inspectorCategoryPill} ${styles.inspectorCategoryPillCompact} ${
                            INSPECTOR_TONE_CLASS[selectedNodeMeta.visualTone]
                          }`}
                        >
                          {selectedNodeMeta.categoryLabel}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <span className={styles.inspectorTitle}>Block Inspector</span>
                )}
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
                      Đang chờ duyệt: {waitingTask.metadata?.title || waitingTask.name}
                    </div>
                    <span className={styles.fieldHint}>
                      Mở khung duyệt 2 cột để xem toàn văn kịch bản, nhắn tiếp AI tinh chỉnh hoặc chỉnh tay trước khi Approve/Reject.
                    </span>
                    <div className={styles.reviewActions}>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={handleOpenHumanReviewDrawer}
                      >
                        <UserCheck size={13} />
                        <span>Mở khung duyệt &amp; tinh chỉnh</span>
                      </Button>
                    </div>
                  </div>
                )}

                {!selectedNode ? (
                  <p className={styles.fieldHint}>
                    Nhấp vào một block trên canvas để chỉnh cấu hình chi tiết hoặc
                    chỉnh trực tiếp ngay trên card của block.
                  </p>
                ) : (
                  <>
                    {selectedActivityState?.error?.message && (
                      <div className={styles.inspectorRuntimeError}>
                        <div>{selectedActivityState.error.message}</div>
                      </div>
                    )}

                    {selectedNodeMeta && (
                      <div className={styles.inspectorMetaCard}>
                        <div className={styles.inspectorMetaTop}>
                          <span className={styles.inspectorMetaBlockLabel}>
                            Block: {selectedNodeMeta.blockLabel}
                          </span>
                          <span
                            className={`${styles.inspectorCategoryPill} ${
                              INSPECTOR_TONE_CLASS[selectedNodeMeta.visualTone]
                            }`}
                          >
                            <span className={styles.inspectorCategoryDot} />
                            <span>{selectedNodeMeta.categoryLabel}</span>
                          </span>
                        </div>
                        <div className={styles.inspectorMetaTypeRow}>
                          <code
                            className={styles.inspectorMetaTypeCode}
                            title={selectedNodeMeta.type}
                          >
                            {selectedNodeMeta.type}
                          </code>
                          <div className={styles.inspectorMetaTypeActions}>
                            <span
                              className={styles.inspectorMetaNodeId}
                              title={`Node ID: ${selectedNode.id}`}
                            >
                              #{selectedNode.id}
                            </span>
                            <button
                              type="button"
                              className={styles.inspectorCopyTypeBtn}
                              onClick={handleCopySelectedNodeType}
                              title="Sao chép Block Type"
                            >
                              <Copy size={10} />
                              <span>Copy</span>
                            </button>
                          </div>
                        </div>
                        {selectedNodeMeta.description && (
                          <p className={styles.inspectorMetaDesc}>
                            {selectedNodeMeta.description}
                          </p>
                        )}
                        {selectedNode.type !== 'flow.note' && (
                          <div className={styles.inspectorReplayRow}>
                            <button
                              type="button"
                              className={
                                selectedActivityState?.status === 'failed'
                                  ? styles.inspectorRetryBtn
                                  : styles.inspectorReplayBtn
                              }
                              disabled={
                                !runtimeState?.instance.instanceId ||
                                isRunning ||
                                retryingNodeId === selectedNode.id
                              }
                              onClick={handleRetrySelectedNode}
                              title={
                                !runtimeState?.instance.instanceId
                                  ? 'Cần chạy Flow ít nhất 1 lần trước khi chạy lại từ block này'
                                  : forEachBodyNodeIds[selectedNode.id]
                                    ? 'Chạy lại vòng lặp ForEach chứa block này'
                                    : 'Giữ kết quả các bước trước và chạy lại từ block này trở đi'
                              }
                            >
                              <RotateCw size={12} />
                              <span>
                                {retryingNodeId === selectedNode.id
                                  ? 'Đang chạy lại...'
                                  : 'Chạy lại từ block này'}
                              </span>
                            </button>
                            {forEachBodyNodeIds[selectedNode.id] && (
                              <span className={styles.inspectorReplayHint}>
                                Chạy lại cả ForEach
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel}>
                        Tên hiển thị trên canvas
                      </label>
                      <input
                        type="text"
                        className="dps-input"
                        value={String(selectedNode.data.label || '')}
                        onChange={handleNodeLabelChange}
                      />
                    </div>

                    {selectedNode.type === 'flow.start' && (
                      <>
                        {Object.entries(
                          (selectedNode.data.variables as
                            | Record<string, unknown>
                            | undefined) || {},
                        ).map(([varKey, varVal]) => (
                          <div key={varKey} className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Biến <span className="dps-font-mono">{`{{${varKey}}}`}</span>
                            </label>
                            <textarea
                              className={`dps-textarea ${styles.codeTextarea}`}
                              rows={3}
                              data-var-key={varKey}
                              value={String(varVal ?? '')}
                              onChange={handleStartVarTextareaChange}
                              placeholder={`Nhập giá trị cho ${varKey} (giữ nguyên dấu xuống dòng)...`}
                            />
                          </div>
                        ))}
                        {Object.keys(
                          (selectedNode.data.variables as
                            | Record<string, unknown>
                            | undefined) || {},
                        ).length === 0 && (
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Chủ đề mặc định ({'{{topic}}'})
                            </label>
                            <textarea
                              className={`dps-textarea ${styles.codeTextarea}`}
                              rows={2}
                              value=""
                              onChange={handleStartTopicChange}
                              placeholder="Nhập chủ đề hoặc dùng + Add input trên card Start..."
                            />
                          </div>
                        )}
                        <span className={styles.fieldHint}>
                          Dùng nút &ldquo;+ Add input&rdquo; trên card Start để
                          thêm biến. Ô nhập hỗ trợ nhiều dòng (giữ nguyên dấu xuống dòng cho file .srt).
                        </span>
                      </>
                    )}

                    {selectedNode.type === 'flow.note' && (
                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>Nội dung ghi chú</label>
                        <textarea
                          className={`dps-textarea ${styles.codeTextarea}`}
                          value={String(selectedNode.data.noteText || '')}
                          onChange={handleNoteTextChange}
                        />
                      </div>
                    )}

                    {selectedNode.type === 'flow.human-review' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>Tiêu đề bước duyệt</label>
                          <input
                            type="text"
                            className="dps-input"
                            value={String(selectedNode.data.title || '')}
                            onChange={handleHumanReviewTitleChange}
                            placeholder="Duyệt nội dung"
                          />
                        </div>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>Hướng dẫn duyệt (tùy chọn)</label>
                          <textarea
                            className={`dps-textarea ${styles.codeTextarea}`}
                            rows={2}
                            value={String(selectedNode.data.instructions || '')}
                            onChange={handleHumanReviewInstructionsChange}
                            placeholder="Ví dụ: Kiểm tra độ dài và giọng văn mở đầu trước khi tách chunk..."
                          />
                        </div>
                        <label className={styles.checkboxRow}>
                          <input
                            type="checkbox"
                            checked={selectedNode.data.allowEdit !== false}
                            onChange={handleHumanReviewAllowEditChange}
                          />
                          <span>Cho phép sửa tay Bản chốt trước khi Approve</span>
                        </label>
                        <label className={styles.checkboxRow}>
                          <input
                            type="checkbox"
                            checked={selectedNode.data.usePrimaryConversation === true}
                            onChange={handleHumanReviewUsePrimaryChange}
                          />
                          <span>Mở chat với Primary nếu không nối conversationKey</span>
                        </label>
                        <span className={styles.fieldHint}>
                          Kéo dây từ cổng conversationKey của Run Scenario vào cổng conversationKey của Human Review để bật khung chat tinh chỉnh song song 2 cột.
                        </span>
                      </>
                    )}

                    {selectedNode.type === 'podcast.scenario' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Model /v2/responses của dự án
                          </label>
                          <div className={styles.fieldHint}>
                            <strong>{projectTextConfig.textModel}</strong> ·{' '}
                            <span>reasoning: {projectTextConfig.textReasoning}</span>
                            {projectTextConfig.isProviderLocked
                              ? ` · khóa provider "${projectTextConfig.lockedProvider}"`
                              : ' · theo Settings mặc định'}
                            . Đổi model cùng provider tại <strong>Cài đặt</strong> của dự án.
                          </div>
                        </div>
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
                          {Boolean(selectedNode.data.scenarioId) &&
                            !scenarioTitleById.has(
                              String(selectedNode.data.scenarioId),
                            ) && (
                              <div className={styles.warningBanner}>
                                <AlertTriangle size={13} />
                                <span>
                                  Kịch bản "{String(selectedNode.data.scenarioId)}"
                                  không còn tồn tại hoặc đã lưu trữ — hãy chọn lại.
                                </span>
                              </div>
                            )}
                        </div>
                        <label className={styles.checkboxRow}>
                          <input
                            type="checkbox"
                            checked={selectedNode.data.continueChatSession === true}
                            onChange={handleContinueSessionChange}
                          />
                          <span>Dùng Primary Conversation của Project</span>
                        </label>
                        {selectedNode.data.continueChatSession !== true && (
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Conversation Key (tùy chọn)
                            </label>
                            <select
                              className="dps-select"
                              value={
                                selectedNode.data.conversationKeyMode === 'variable'
                                  ? 'variable'
                                  : 'text'
                              }
                              onChange={handleConversationKeyModeChange}
                            >
                              <option value="text">
                                Nhập khóa hoặc để trống (phiên mới)
                              </option>
                              <option value="variable">
                                Gán từ biến Flow (vars.*)
                              </option>
                            </select>
                            {selectedNode.data.conversationKeyMode === 'variable' ? (
                              <select
                                className="dps-select"
                                value={String(
                                  selectedNode.data.conversationKeyVariable || '',
                                )}
                                onChange={handleConversationKeyVarChange}
                              >
                                <option value="">-- Chọn biến Flow --</option>
                                {availableFlowVariables.map((flowVar) => (
                                  <option key={flowVar} value={flowVar}>
                                    vars.{flowVar}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                className="dps-input"
                                value={String(
                                  selectedNode.data.conversationKey || '',
                                )}
                                onChange={handleConversationKeyChange}
                                placeholder="Để trống = phiên mới (vd: kich-ban-chinh)"
                              />
                            )}
                            <span className={styles.fieldHint}>
                              Mặc định mở phiên chat mới. Các block cùng
                              Conversation Key sẽ tự nối tiếp chung 1 đoạn chat.
                            </span>
                          </div>
                        )}
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Parse Output
                          </label>
                          <select
                            className="dps-select"
                            value={
                              selectedNode.data.outputMode === 'json'
                                ? 'json'
                                : 'text'
                            }
                            onChange={handleOutputModeChange}
                          >
                            <option value="text">Text (Văn bản thường)</option>
                            <option value="json">
                              JSON (Bắt buộc đúng Schema)
                            </option>
                          </select>
                        </div>
                        {selectedNode.data.outputMode === 'json' && (
                          <div className={styles.fieldGroup}>
                            <div className={styles.fieldLabelRow}>
                              <label className={styles.fieldLabel}>
                                Cấu trúc JSON đầu ra (Schema)
                              </label>
                            </div>
                            <ScenarioSchemaBuilder
                              value={String(
                                selectedNode.data.outputSchemaText || '',
                              )}
                              onChange={handleOutputSchemaValueChange}
                              presets={JSON_SCHEMA_PRESETS}
                              externalError={validateSchemaTextSyntax(
                                String(selectedNode.data.outputSchemaText || ''),
                              )}
                            />
                            <span className={styles.fieldHint}>
                              Dùng để kiểm tra kết quả AI (sai format sẽ báo
                              lỗi để Retry) và dựng sẵn cây trường cho các
                              block sau chọn trực quan trước khi chạy.
                            </span>
                          </div>
                        )}
                        {selectedScenarioVariables.length > 0 && (
                          <>
                            <div className={styles.inspectorSectionTitle}>
                              Biến đầu vào kịch bản ({selectedScenarioVariables.length})
                            </div>
                            {selectedScenarioVariables.map((variable) => {
                              const isWired = selectedNodeConnectedVars.has(
                                variable.name,
                              );
                              const bindings =
                                (selectedNode.data.variableBindings as
                                  | Record<string, ScenarioVariableBinding>
                                  | undefined) || {};
                              const binding = bindings[variable.name] || {};
                              const mode = resolveVariableMode(binding);
                              const sample =
                                upstreamSamplesByNodeHandle[selectedNode.id]?.[
                                  `var:${variable.name}`
                                ];
                              const hasOptions = variable.options.length > 0;
                              const currentValue = hasOptions
                                ? String(
                                    selectedScenarioValues[variable.name] ??
                                      variable.options[0] ??
                                      '',
                                  )
                                : String(
                                    selectedScenarioValues[variable.name] ?? '',
                                  );
                              const isLongField =
                                /transcript|script|content|text|prompt|body|srt|sub|subtitle|raw|data/i.test(
                                  variable.name,
                                ) || currentValue.includes('\n');
                              const isBoolTrue = isTruthyVariableValue(
                                selectedScenarioValues[variable.name],
                              );
                              const selectedRefVar = String(
                                binding.variableName || '',
                              );
                              const hasUnknownRefVar =
                                Boolean(selectedRefVar) &&
                                !availableFlowVariables.includes(selectedRefVar);

                              return (
                                <div
                                  key={variable.name}
                                  className={styles.fieldGroup}
                                >
                                  <label className={styles.fieldLabel}>
                                    <span className="dps-font-mono">
                                      {variable.name}
                                    </span>
                                  </label>
                                  <div className={styles.inspectorVarSplit}>
                                    <VariableTypeSelect
                                      mode={mode}
                                      varName={variable.name}
                                      onSelectMode={handleInspectorSelectVarMode}
                                    />
                                    {mode === 'json' ? (
                                      <>
                                        <input
                                          type="text"
                                          className={styles.inspectorVarSplitInput}
                                          data-var-name={variable.name}
                                          value={String(binding.path || '')}
                                          onChange={handleInspectorVarPathChange}
                                          placeholder={
                                            isWired
                                              ? 'JSON path (vd: part1)'
                                              : 'Chờ nối dây JSON...'
                                          }
                                        />
                                        <button
                                          type="button"
                                          className={
                                            styles.inspectorVarSplitPickerBtn
                                          }
                                          data-var-name={variable.name}
                                          onClick={handleToggleInspectorVarPicker}
                                          title="Chọn trên cây JSON"
                                        >
                                          <ChevronDown size={13} />
                                        </button>
                                      </>
                                    ) : isWired ? (
                                      <div className={styles.inspectorVarSplitWired}>
                                        <Link2 size={12} />
                                        <span>Từ dây nối (raw)</span>
                                      </div>
                                    ) : mode === 'variable' ? (
                                      <select
                                        className={styles.inspectorVarSplitSelect}
                                        data-var-name={variable.name}
                                        value={selectedRefVar}
                                        onChange={handleInspectorVarRefNameChange}
                                      >
                                        <option value="">
                                          -- Chọn biến Flow --
                                        </option>
                                        {hasUnknownRefVar && (
                                          <option value={selectedRefVar}>
                                            {selectedRefVar} (chưa khai báo)
                                          </option>
                                        )}
                                        {availableFlowVariables.map((flowVar) => (
                                          <option key={flowVar} value={flowVar}>
                                            vars.{flowVar}
                                          </option>
                                        ))}
                                      </select>
                                    ) : mode === 'datetime' ? (
                                      <select
                                        className={styles.inspectorVarSplitSelect}
                                        data-var-name={variable.name}
                                        value={binding.dateFormat || 'DD/MM/YYYY'}
                                        onChange={
                                          handleInspectorVarDateFormatChange
                                        }
                                      >
                                        {DATE_TIME_FORMAT_OPTIONS.map((fmt) => (
                                          <option
                                            key={fmt.value}
                                            value={fmt.value}
                                          >
                                            {fmt.label}
                                          </option>
                                        ))}
                                      </select>
                                    ) : mode === 'boolean' ? (
                                      <button
                                        type="button"
                                        className={`${styles.inspectorVarBoolBtn} ${
                                          isBoolTrue
                                            ? styles.inspectorVarBoolTrue
                                            : ''
                                        }`}
                                        data-var-name={variable.name}
                                        onClick={handleInspectorToggleBoolVar}
                                        aria-pressed={isBoolTrue}
                                      >
                                        <span>
                                          {isBoolTrue ? 'true' : 'false'}
                                        </span>
                                        <span
                                          className={styles.inspectorVarBoolSwitch}
                                        />
                                      </button>
                                    ) : mode === 'number' ? (
                                      <input
                                        type="number"
                                        className={styles.inspectorVarSplitInput}
                                        data-var-name={variable.name}
                                        value={String(
                                          selectedScenarioValues[variable.name] ??
                                            '',
                                        )}
                                        onChange={handleScenarioValueChange}
                                        placeholder="0"
                                      />
                                    ) : hasOptions ? (
                                      <select
                                        className={styles.inspectorVarSplitSelect}
                                        data-var-name={variable.name}
                                        value={currentValue}
                                        onChange={handleScenarioValueChange}
                                      >
                                        {variable.options.map((option) => (
                                          <option key={option} value={option}>
                                            {option}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <input
                                        type="text"
                                        className={styles.inspectorVarSplitInput}
                                        data-var-name={variable.name}
                                        value={currentValue}
                                        onChange={handleScenarioValueChange}
                                        placeholder="Để trống nếu lấy từ Start / luồng nối vào..."
                                      />
                                    )}
                                  </div>
                                  {mode === 'string' &&
                                    !isWired &&
                                    !hasOptions &&
                                    isLongField && (
                                      <textarea
                                        className={`dps-textarea ${styles.codeTextarea}`}
                                        rows={3}
                                        data-var-name={variable.name}
                                        value={currentValue}
                                        onChange={handleScenarioValueChange}
                                        placeholder="Nhập nội dung dài..."
                                      />
                                    )}
                                  {mode === 'json' &&
                                    inspectorJsonPickerVar === variable.name && (
                                      <JsonTreePicker
                                        data={sample?.value ?? null}
                                        origin={sample?.origin ?? null}
                                        sourceLabel={sample?.sourceLabel}
                                        selectedPath={String(binding.path || '')}
                                        onSelectPath={
                                          handleSelectInspectorVarPath
                                        }
                                        onClose={handleCloseInspectorVarPicker}
                                      />
                                    )}
                                </div>
                              );
                            })}
                          </>
                        )}
                      </>
                    )}

                    {selectedNode.type === 'podcast.send-prompt' && (() => {
                      const staticRefs = Array.isArray(
                        selectedNode.data.referenceImages,
                      )
                        ? (selectedNode.data.referenceImages as string[])
                        : [];

                      return (
                        <>
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Model /v2/responses của dự án
                            </label>
                            <div className={styles.fieldHint}>
                              <strong>{projectTextConfig.textModel}</strong> ·{' '}
                              <span>reasoning: {projectTextConfig.textReasoning}</span>
                              {projectTextConfig.isProviderLocked
                                ? ` · khóa provider "${projectTextConfig.lockedProvider}"`
                                : ' · theo Settings mặc định'}
                              . Đổi model cùng provider tại <strong>Cài đặt</strong> của dự án.
                            </div>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Prompt / Template
                            </label>
                            <PromptCodeEditor
                              compact
                              headerTitle="PROMPT TEMPLATE"
                              value={String(selectedNode.data.promptTemplate ?? '')}
                              onChange={handleImagePromptTemplateChange}
                              placeholder="Để trống nếu dùng thẳng cổng prompt, hoặc viết: {{prompt}}"
                              ariaLabel="Prompt hoặc Template Send Prompt"
                            />
                            <span className={styles.fieldHint}>
                              Biến hỗ trợ: {'{{prompt}}'}, {'{{data}}'}, {'{{item}}'},{' '}
                              {'{{index}}'}, {'{{vars.ten_bien}}'}. Nếu để trống sẽ lấy trực tiếp chuỗi từ cổng prompt.
                            </span>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Conversation URL (tùy chọn)
                            </label>
                            <input
                              type="text"
                              className="dps-input"
                              value={String(
                                selectedNode.data.conversationUrl || '',
                              )}
                              onChange={handleSendPromptConversationUrlChange}
                              placeholder="Để trống = bắt đầu cuộc trò chuyện mới"
                            />
                            <span className={styles.fieldHint}>
                              Hỗ trợ {'{{...}}'}. Nếu nối dây cổng conversationUrl sẽ ưu tiên dây nối (nhận cả URL, conversationKey hoặc Chat Session). Nếu URL đã truyền không mở được hoặc hết hạn, block sẽ báo lỗi ngay để tránh mất ngữ cảnh.
                            </span>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Parse Output
                            </label>
                            <select
                              className="dps-select"
                              value={
                                selectedNode.data.outputMode === 'json'
                                  ? 'json'
                                  : 'text'
                              }
                              onChange={handleOutputModeChange}
                            >
                              <option value="text">Text (Văn bản thường)</option>
                              <option value="json">
                                JSON (Bắt buộc đúng Schema)
                              </option>
                            </select>
                          </div>

                          {selectedNode.data.outputMode === 'json' && (
                            <div className={styles.fieldGroup}>
                              <div className={styles.fieldLabelRow}>
                                <label className={styles.fieldLabel}>
                                  Cấu trúc JSON đầu ra (Schema)
                                </label>
                              </div>
                              <ScenarioSchemaBuilder
                                value={String(
                                  selectedNode.data.outputSchemaText || '',
                                )}
                                onChange={handleOutputSchemaValueChange}
                                presets={JSON_SCHEMA_PRESETS}
                                externalError={validateSchemaTextSyntax(
                                  String(
                                    selectedNode.data.outputSchemaText || '',
                                  ),
                                )}
                              />
                              <span className={styles.fieldHint}>
                                Dùng để kiểm tra kết quả AI (sai format sẽ báo lỗi để Retry) và dựng sẵn cây trường cho các block sau chọn trực quan trước khi chạy.
                              </span>
                            </div>
                          )}

                          <div className={styles.fieldGroup}>
                            <div className={styles.fieldLabelRow}>
                              <label className={styles.fieldLabel}>
                                Ảnh đính kèm ({staticRefs.length}/3)
                              </label>
                              <button
                                type="button"
                                className={styles.inlineLinkBtn}
                                onClick={refreshProjectImageFiles}
                              >
                                Làm mới ảnh
                              </button>
                            </div>
                            <select
                              className="dps-select"
                              defaultValue=""
                              disabled={staticRefs.length >= 3}
                              onChange={handleInspectorAddReferenceImageChange}
                            >
                              <option value="">
                                {staticRefs.length >= 3
                                  ? 'Đã đạt tối đa 3 ảnh đính kèm'
                                  : '+ Thêm ảnh đính kèm từ dự án...'}
                              </option>
                              {projectImageFiles
                                .filter((f) => !staticRefs.includes(f.relativePath))
                                .map((f) => (
                                  <option key={f.relativePath} value={f.relativePath}>
                                    {f.relativePath}
                                  </option>
                                ))}
                            </select>
                            {staticRefs.length > 0 && (
                              <div className={styles.inspectorRefChips}>
                                {staticRefs.map((refPath) => (
                                  <span key={refPath} className={styles.inspectorRefChip}>
                                    <span title={refPath}>{refPath}</span>
                                    <button
                                      type="button"
                                      className={styles.inspectorRefChipRemove}
                                      data-path={refPath}
                                      onClick={handleInspectorRemoveReferenceImageClick}
                                      title="Gỡ ảnh đính kèm"
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                            <span className={styles.fieldHint}>
                              Có thể nối thêm ảnh từ cổng image (tổng cộng gửi tối đa 3 ảnh kèm prompt).
                            </span>
                          </div>
                        </>
                      );
                    })()}

                    {selectedNode.type === 'podcast.chat-session' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Chế độ quản lý Tab Gateway
                          </label>
                          <select
                            className="dps-select"
                            value={String(selectedNode.data.sessionMode || 'batch')}
                            onChange={handleSessionModeChange}
                          >
                            <option value="batch">
                              Gom N lượt dùng chung 1 Tab (Auto-rotate)
                            </option>
                            <option value="single">
                              1 Tab cố định suốt phiên chạy
                            </option>
                            <option value="fresh">
                              Mỗi lượt tạo 1 Tab mới hoàn toàn
                            </option>
                          </select>
                        </div>
                        {(selectedNode.data.sessionMode || 'batch') === 'batch' && (
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Số lượt tối đa trên mỗi Tab
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={100}
                              className="dps-input"
                              value={Number(selectedNode.data.turnsPerTab ?? 3)}
                              onChange={handleTurnsPerTabChange}
                            />
                            <span className={styles.fieldHint}>
                              Ví dụ: 12 ngôn ngữ với 3 lượt/tab sẽ mở 4 Tab xoay vòng
                              trên Gateway. Lưu đầu ra conversationKey vào Variable
                              rồi chọn biến đó ở Conversation Key trên Run Scenario.
                            </span>
                          </div>
                        )}
                      </>
                    )}

                    {selectedNode.type === 'podcast.script-split' && (() => {
                      const currentRules = Array.isArray(
                        selectedNode.data.regexRules,
                      )
                        ? selectedNode.data.regexRules
                        : DEFAULT_SPLIT_REGEX_RULES;
                      const serializedRules = JSON.stringify(
                        currentRules,
                        null,
                        2,
                      );
                      const isDraftActive =
                        regexRulesDraft !== null &&
                        regexRulesDraft.nodeId === selectedNode.id &&
                        regexRulesDraft.baseJson === serializedRules;
                      const regexEditorValue = isDraftActive
                        ? regexRulesDraft.text
                        : serializedRules;
                      const regexEditorError = isDraftActive
                        ? regexRulesDraft.error
                        : null;

                      return (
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
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Quy tắc lọc Regex (regexRules)
                            </label>
                            <CodeEditorField
                              mode="json"
                              value={regexEditorValue}
                              onChange={handleSplitRegexRulesChange}
                              allowEmpty={false}
                              presets={SPLIT_REGEX_PRESETS}
                              externalError={regexEditorError}
                              placeholder={DEFAULT_SPLIT_REGEX_RULES_TEXT}
                            />
                            <span className={styles.fieldHint}>
                              Mặc định giữ lại nhân vật trong rule đầu, gộp dòng
                              trống và chuẩn hóa dấu <code>:</code>. Bạn có thể
                              sửa trực tiếp mảng JSON ở trên hoặc chọn{' '}
                              <strong>Mẫu nhanh</strong>.
                            </span>
                          </div>
                        </>
                      );
                    })()}

                    {selectedNode.type === 'podcast.subtitle-merge' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Soft Limit (ký tự)
                          </label>
                          <input
                            type="number"
                            className="dps-input"
                            min={1}
                            value={
                              selectedNode.data.softMaxChars === 0
                                ? ''
                                : Number(selectedNode.data.softMaxChars ?? 17)
                            }
                            onChange={handleSoftMaxCharsChange}
                          />
                        </div>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Hard Limit (ký tự)
                          </label>
                          <input
                            type="number"
                            className="dps-input"
                            min={1}
                            value={
                              selectedNode.data.hardMaxChars === 0
                                ? ''
                                : Number(selectedNode.data.hardMaxChars ?? 20)
                            }
                            onChange={handleHardMaxCharsChange}
                          />
                          <span className={styles.fieldHint}>
                            Mặc định giữ nguyên: Max Time 7000ms · Max Gap 750ms
                            (gộp theo dấu câu CJK: 。！？…、).
                          </span>
                        </div>
                        {(Number(selectedNode.data.softMaxChars ?? 17) < 1 ||
                          Number(selectedNode.data.hardMaxChars ?? 20) < 1 ||
                          Number(selectedNode.data.softMaxChars ?? 17) >
                            Number(selectedNode.data.hardMaxChars ?? 20)) && (
                          <div className={styles.warningBanner}>
                            <AlertTriangle size={13} />
                            <span>
                              Soft Limit và Hard Limit phải &gt;= 1 và Soft Limit
                              không được lớn hơn Hard Limit.
                            </span>
                          </div>
                        )}
                      </>
                    )}

                    {selectedNode.type === 'podcast.json-to-srt' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label
                            htmlFor={`${inspectorFieldPrefix}-json-to-srt-merge-gaps`}
                            className={styles.checkboxRow}
                          >
                            <input
                              id={`${inspectorFieldPrefix}-json-to-srt-merge-gaps`}
                              type="checkbox"
                              checked={selectedNode.data.mergeGaps !== false}
                              onChange={handleJsonToSrtMergeGapsChange}
                              aria-describedby={`${inspectorFieldPrefix}-json-to-srt-merge-hint`}
                            />
                            <span>Nối liền thời gian (Merge gaps)</span>
                          </label>
                          <span
                            id={`${inspectorFieldPrefix}-json-to-srt-merge-hint`}
                            className={styles.fieldHint}
                          >
                            Khi bật, end của mỗi câu được đặt bằng start của câu
                            kế tiếp trừ 10ms (giữ tối thiểu bằng start của câu
                            hiện tại để tránh timestamp âm).
                          </span>
                        </div>
                        <div className={styles.fieldGroup}>
                          <label
                            htmlFor={`${inspectorFieldPrefix}-json-to-srt-input`}
                            className={styles.fieldLabel}
                          >
                            Input JSON (tùy chọn khi không nối dây)
                          </label>
                          <textarea
                            id={`${inspectorFieldPrefix}-json-to-srt-input`}
                            className="dps-textarea"
                            rows={5}
                            value={String(selectedNode.data.jsonInput ?? '')}
                            onChange={handleJsonToSrtInputChange}
                            placeholder='{"corrected_transcript": [...]}'
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-describedby={`${inspectorFieldPrefix}-json-to-srt-input-hint`}
                          />
                          <span
                            id={`${inspectorFieldPrefix}-json-to-srt-input-hint`}
                            className={styles.fieldHint}
                          >
                            Ưu tiên dữ liệu từ cổng nối json (hỗ trợ trực tiếp
                            cổng result hoặc segments từ Merge Subtitles).
                          </span>
                        </div>
                      </>
                    )}

                    {selectedNode.type === 'podcast.capcut-parser' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <div className={styles.fieldLabelRow}>
                            <label
                              htmlFor={`${inspectorFieldPrefix}-capcut-draft-select`}
                              className={styles.fieldLabel}
                            >
                              Dự án CapCut
                            </label>
                            <button
                              type="button"
                              className={styles.inlineLinkBtn}
                              onClick={refreshCapCutDrafts}
                            >
                              Làm mới danh sách
                            </button>
                          </div>
                          <select
                            id={`${inspectorFieldPrefix}-capcut-draft-select`}
                            className="dps-select"
                            value={String(selectedNode.data.draftName || '')}
                            onChange={handleCapCutDraftNameChange}
                          >
                            <option value="">
                              {capcutSettings?.directoryExists
                                ? '-- Chọn dự án CapCut --'
                                : '-- Chưa tìm thấy thư mục CapCut --'}
                            </option>
                            {Boolean(selectedNode.data.draftName) &&
                              !capcutDrafts.some(
                                (draft) =>
                                  draft.name === String(selectedNode.data.draftName),
                              ) && (
                                <option value={String(selectedNode.data.draftName)}>
                                  {String(selectedNode.data.draftName)} (chưa tìm thấy)
                                </option>
                              )}
                            {capcutDrafts.map((draft) => (
                              <option key={draft.name} value={draft.name}>
                                {formatCapCutDraftOptionLabel(draft)}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className={styles.fieldGroup}>
                          <div className={styles.fieldLabelRow}>
                            <label
                              htmlFor={`${inspectorFieldPrefix}-capcut-root-dir`}
                              className={styles.fieldLabel}
                            >
                              Thư mục gốc CapCut
                            </label>
                            <button
                              type="button"
                              className={styles.inlineLinkBtn}
                              onClick={handleChooseCapCutDirectory}
                            >
                              Đổi thư mục...
                            </button>
                          </div>
                          <input
                            id={`${inspectorFieldPrefix}-capcut-root-dir`}
                            type="text"
                            className="dps-input"
                            value={String(capcutSettings?.draftsDirectory || '')}
                            readOnly
                            placeholder="Chưa cấu hình thư mục CapCut"
                          />
                          <span className={styles.fieldHint}>
                            {capcutSettings?.directoryExists
                              ? `Đang quét ${capcutDrafts.length} dự án hợp lệ (${capcutSettings.platform === 'win32' ? 'ưu tiên draft_content.json' : 'ưu tiên draft_info.json'}).`
                              : 'Không tìm thấy thư mục CapCut tại đường dẫn trên. Nhấn "Đổi thư mục..." để chọn thư mục com.lveditor.draft.'}
                          </span>
                        </div>
                      </>
                    )}

                    {selectedNode.type === 'podcast.srt-validate' && (
                      <SrtValidateInspectorPanel
                        fieldIdPrefix={inspectorFieldPrefix}
                        autoFixFromRef={Boolean(selectedNode.data.autoFixFromRef)}
                        checkIntegrity={selectedNode.data.checkIntegrity !== false}
                        entries={selectedSrtValidateEntries}
                        busyKey={srtValidateBusyKey}
                        statusBanner={srtValidateBanner}
                        onToggleAutoFixFromRef={handleSrtAutoFixChange}
                        onToggleCheckIntegrity={handleSrtCheckIntegrityChange}
                        onQuickFixEntry={handleQuickFixSrtEntry}
                        onQuickFixAllEntries={handleQuickFixAllSrtEntries}
                        onRevalidateEntry={handleRevalidateSrtEntry}
                        onOpenFileEntry={handleOpenSrtFileEntry}
                        onSaveNewFileEntry={handleSaveNewSrtFileEntry}
                      />
                    )}

                    {selectedNode.type === 'podcast.tts-chunk' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Speech Profile
                          </label>
                          <select
                            className="dps-select"
                            value={String(selectedNode.data.profileName || '')}
                            onChange={handleProfileSelectChange}
                          >
                            <option value="">
                              Mặc định ({profiles?.activeProfileName || 'auto / inline'})
                            </option>
                            {profileNames.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                          {Boolean(selectedNode.data.profileName) &&
                            !profiles?.profiles?.[
                              String(selectedNode.data.profileName)
                            ] && (
                              <div className={styles.warningBanner}>
                                <AlertTriangle size={13} />
                                <span>
                                  Speech Profile "
                                  {String(selectedNode.data.profileName)}" không còn
                                  tồn tại — hãy chọn lại hoặc tạo mới.
                                </span>
                              </div>
                            )}
                          {(() => {
                            const selectedProfileKey = String(
                              selectedNode.data.profileName ||
                                profiles?.activeProfileName ||
                                '',
                            );
                            const resolvedProfile = selectedProfileKey
                              ? profiles?.profiles?.[selectedProfileKey]
                              : undefined;
                            if (!resolvedProfile) return null;
                            return (
                              <span className={styles.fieldHint}>
                                {resolvedProfile.InputValue1 || '?'} (
                                {resolvedProfile.Voice1 || '?'}) •{' '}
                                {resolvedProfile.InputValue2 || '?'} (
                                {resolvedProfile.Voice2 || '?'})
                              </span>
                            );
                          })()}
                        </div>
                        {!selectedNode.data.profileName && (
                          <>
                            <div className={styles.inspectorSectionTitle}>
                              Cấu hình giọng trực tiếp (Inline Profile)
                            </div>
                            <div className={styles.inspectorGrid2}>
                              <div className={styles.fieldGroup}>
                                <label className={styles.fieldLabel}>Speaker 1</label>
                                <input
                                  type="text"
                                  className="dps-input"
                                  data-field="InputValue1"
                                  value={String(
                                    (selectedNode.data.profile as SpeechProfile | undefined)
                                      ?.InputValue1 || '',
                                  )}
                                  onChange={handleInlineProfileFieldChange}
                                  placeholder="Ví dụ: Minh"
                                />
                              </div>
                              <div className={styles.fieldGroup}>
                                <label className={styles.fieldLabel}>Voice 1</label>
                                <input
                                  type="text"
                                  className="dps-input"
                                  data-field="Voice1"
                                  value={String(
                                    (selectedNode.data.profile as SpeechProfile | undefined)
                                      ?.Voice1 || '',
                                  )}
                                  onChange={handleInlineProfileFieldChange}
                                  placeholder="Charon"
                                />
                              </div>
                              <div className={styles.fieldGroup}>
                                <label className={styles.fieldLabel}>Speaker 2</label>
                                <input
                                  type="text"
                                  className="dps-input"
                                  data-field="InputValue2"
                                  value={String(
                                    (selectedNode.data.profile as SpeechProfile | undefined)
                                      ?.InputValue2 || '',
                                  )}
                                  onChange={handleInlineProfileFieldChange}
                                  placeholder="Ví dụ: Linh"
                                />
                              </div>
                              <div className={styles.fieldGroup}>
                                <label className={styles.fieldLabel}>Voice 2</label>
                                <input
                                  type="text"
                                  className="dps-input"
                                  data-field="Voice2"
                                  value={String(
                                    (selectedNode.data.profile as SpeechProfile | undefined)
                                      ?.Voice2 || '',
                                  )}
                                  onChange={handleInlineProfileFieldChange}
                                  placeholder="Aoede"
                                />
                              </div>
                            </div>
                          </>
                        )}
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

                    {selectedNode.type === 'podcast.image-generate' && (() => {
                      const staticRefs = Array.isArray(
                        selectedNode.data.referenceImages,
                      )
                        ? (selectedNode.data.referenceImages as string[])
                        : [];
                      const selectedModelVal = String(selectedNode.data.model || '');
                      const modelMissing =
                        Boolean(selectedModelVal) &&
                        !geminiImageModels.some((m) => m.id === selectedModelVal);

                      return (
                        <>
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Prompt / Template
                            </label>
                            <textarea
                              rows={3}
                              className="dps-textarea"
                              value={String(selectedNode.data.promptTemplate ?? '')}
                              onChange={handleImagePromptTemplateChange}
                              placeholder="Để trống nếu dùng thẳng cổng prompt, hoặc viết style template như: Phong cách tối giản, ấm áp: {{prompt}}"
                            />
                            <span className={styles.fieldHint}>
                              Biến hỗ trợ: {'{{prompt}}'}, {'{{item}}'}, {'{{index}}'},{' '}
                              {'{{vars.ten_bien}}'}.
                            </span>
                          </div>

                          <div className={styles.inspectorGrid2}>
                            <div className={styles.fieldGroup}>
                              <label className={styles.fieldLabel}>Tỉ lệ khung hình</label>
                              <select
                                className="dps-select"
                                value={String(selectedNode.data.aspectRatio || '16:9')}
                                onChange={handleImageAspectRatioChange}
                              >
                                <option value="auto">Auto (theo prompt)</option>
                                <option value="16:9">16:9 (Ngang)</option>
                                <option value="9:16">9:16 (Dọc)</option>
                                <option value="1:1">1:1 (Vuông)</option>
                                <option value="4:3">4:3</option>
                                <option value="3:4">3:4</option>
                              </select>
                            </div>

                            <div className={styles.fieldGroup}>
                              <label className={styles.fieldLabel}>Định dạng ảnh</label>
                              <select
                                className="dps-select"
                                value={String(selectedNode.data.outputFormat || 'png')}
                                onChange={handleImageOutputFormatChange}
                              >
                                <option value="png">PNG</option>
                                <option value="jpeg">JPEG</option>
                                <option value="webp">WEBP</option>
                              </select>
                            </div>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Model Gemini (gemini/*)
                            </label>
                            <select
                              className="dps-select"
                              value={selectedModelVal}
                              onChange={handleImageModelChange}
                            >
                              <option value="">
                                {defaultImageModel
                                  ? `Mặc định Settings (${defaultImageModel})`
                                  : 'Tự chọn model gemini/* khả dụng'}
                              </option>
                              {modelMissing && (
                                <option value={selectedModelVal}>
                                  {selectedModelVal}
                                </option>
                              )}
                              {geminiImageModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.displayName || m.id}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Đường dẫn lưu trong dự án
                            </label>
                            <input
                              type="text"
                              className="dps-input"
                              value={String(
                                selectedNode.data.relativePathTemplate ??
                                  'images/image_{{index}}.png',
                              )}
                              onChange={handleImagePathTemplateChange}
                              placeholder="images/image_{{index}}.png"
                            />
                            <span className={styles.fieldHint}>
                              Để trống để tự sinh theo timestamp; hỗ trợ {'{{index}}'} (1, 2, 3...) và {'{{item}}'}.
                            </span>
                          </div>

                          <div className={styles.inspectorGrid2}>
                            <div className={styles.fieldGroup}>
                              <label className={styles.fieldLabel}>Khi trùng tệp</label>
                              <select
                                className="dps-select"
                                value={String(
                                  selectedNode.data.conflictMode || 'versioned',
                                )}
                                onChange={handleImageConflictModeChange}
                              >
                                <option value="versioned">Tạo bản mới (_v2)</option>
                                <option value="overwrite">Ghi đè (Overwrite)</option>
                                <option value="skip">Bỏ qua (Skip)</option>
                              </select>
                            </div>

                            <div className={styles.fieldGroup}>
                              <label className={styles.fieldLabel}>
                                Conversation Key (tùy chọn)
                              </label>
                              <input
                                type="text"
                                className="dps-input"
                                value={String(
                                  selectedNode.data.conversationKey || '',
                                )}
                                onChange={handleImageConversationKeyChange}
                                placeholder="Trống = phiên độc lập"
                              />
                            </div>
                          </div>

                          <div className={styles.fieldGroup}>
                            <div className={styles.fieldLabelRow}>
                              <label className={styles.fieldLabel}>
                                Ảnh tham chiếu / Chỉnh sửa ({staticRefs.length})
                              </label>
                              <button
                                type="button"
                                className={styles.inlineLinkBtn}
                                onClick={refreshProjectImageFiles}
                              >
                                Làm mới ảnh
                              </button>
                            </div>
                            <select
                              className="dps-select"
                              defaultValue=""
                              onChange={handleInspectorAddReferenceImageChange}
                            >
                              <option value="">
                                + Thêm ảnh tham chiếu từ dự án...
                              </option>
                              {projectImageFiles
                                .filter((f) => !staticRefs.includes(f.relativePath))
                                .map((f) => (
                                  <option key={f.relativePath} value={f.relativePath}>
                                    {f.relativePath}
                                  </option>
                                ))}
                            </select>
                            {staticRefs.length > 0 && (
                              <div className={styles.inspectorRefChips}>
                                {staticRefs.map((refPath) => (
                                  <span key={refPath} className={styles.inspectorRefChip}>
                                    <span title={refPath}>{refPath}</span>
                                    <button
                                      type="button"
                                      className={styles.inspectorRefChipRemove}
                                      data-path={refPath}
                                      onClick={handleInspectorRemoveReferenceImageClick}
                                      title="Gỡ ảnh tham chiếu"
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                            <span className={styles.fieldHint}>
                              Nếu có ảnh tĩnh hoặc nối cổng image, block tự chuyển sang POST /v1/images/edits.
                            </span>
                          </div>
                        </>
                      );
                    })()}

                    {selectedNode.type === 'flow.for-each' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Cách đọc đầu vào (cổng items)
                          </label>
                          <select
                            className="dps-select"
                            value={String(selectedNode.data.inputFormat || 'auto')}
                            onChange={handleForEachInputFormatChange}
                          >
                            <option value="auto">
                              Tự động (Array hoặc tách dấu phẩy ,)
                            </option>
                            <option value="comma">
                              Danh sách cách nhau bởi dấu phẩy (,)
                            </option>
                            <option value="newline">
                              Mỗi dòng một phần tử (\n)
                            </option>
                            <option value="array">Chỉ nhận Array JSON</option>
                          </select>
                          <span className={styles.fieldHint}>
                            Khi nối chuỗi như &ldquo;English, Japanese, Korean&rdquo; từ
                            Variable/Start vào cổng items, chế độ Tự động sẽ tự tách thành mảng 3 phần tử.
                          </span>
                        </div>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Concurrency (1-4 luồng)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={4}
                            className="dps-input"
                            value={Math.max(
                              1,
                              Math.min(4, Number(selectedNode.data.concurrency || 1)),
                            )}
                            onChange={handleConcurrencyChange}
                          />
                        </div>
                        <label className={styles.checkboxRow}>
                          <input
                            type="checkbox"
                            checked={Boolean(selectedNode.data.continueOnError)}
                            onChange={handleContinueOnErrorChange}
                          />
                          <span>Tiếp tục các phần tử khác nếu 1 phần tử lỗi</span>
                        </label>
                      </>
                    )}

                    {selectedNode.type === 'flow.evaluate' && (
                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>
                          Biến đổi dữ liệu (Evaluate)
                        </label>
                        <EvaluateVisualBuilder
                          value={String(selectedNode.data.expression || '')}
                          onChange={handleExpressionValueChange}
                          sampleData={
                            upstreamSamplesByNodeHandle[selectedNode.id]?.data
                              ?.value
                          }
                          flowVariables={codeEditorFlowVars}
                          presets={EVALUATE_CODE_PRESETS}
                        />
                      </div>
                    )}

                    {selectedNode.type === 'flow.condition' && (
                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>
                          Điều kiện rẽ nhánh (Condition)
                        </label>
                        <ConditionVisualBuilder
                          value={String(selectedNode.data.expression || '')}
                          onChange={handleExpressionValueChange}
                          sampleData={
                            upstreamSamplesByNodeHandle[selectedNode.id]?.data
                              ?.value
                          }
                          flowVariables={codeEditorFlowVars}
                          presets={CONDITION_CODE_PRESETS}
                        />
                      </div>
                    )}

                    {selectedNode.type === 'flow.template' && (
                      <div className={styles.fieldGroup}>
                        <label className={styles.fieldLabel}>
                          Nội dung Template
                        </label>
                        <CodeEditorField
                          mode="template"
                          value={String(selectedNode.data.template || '')}
                          onChange={handleTemplateValueChange}
                          sampleData={
                            upstreamSamplesByNodeHandle[selectedNode.id]?.data
                              ?.value
                          }
                          flowVariables={codeEditorFlowVars}
                          placeholder="Chủ đề: {{vars.topic}}"
                        />
                      </div>
                    )}

                    {selectedNode.type === 'flow.variable' && (() => {
                      const varMode = selectedNode.data.mode === 'get' ? 'get' : 'set';
                      const valueBinding =
                        selectedNode.data.valueBinding &&
                        typeof selectedNode.data.valueBinding === 'object' &&
                        !Array.isArray(selectedNode.data.valueBinding)
                          ? (selectedNode.data.valueBinding as ScenarioVariableBinding)
                          : {};
                      const valueTypeMode = resolveVariableMode(valueBinding);
                      const isValueWired = (
                        connectedHandlesByNodeId[selectedNode.id] || []
                      ).includes('value');
                      const sample =
                        upstreamSamplesByNodeHandle[selectedNode.id]?.value;
                      const isBoolTrue = isTruthyVariableValue(
                        selectedNode.data.initialValue,
                      );
                      const refVarName = String(valueBinding.variableName || '');
                      const hasUnknownRef =
                        Boolean(refVarName) &&
                        !availableFlowVariables.includes(refVarName);
                      const currentVarName = String(
                        selectedNode.data.variableName || '',
                      );
                      const hasUnknownGetVar =
                        Boolean(currentVarName) &&
                        !availableFlowVariables.includes(currentVarName);

                      return (
                        <>
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Chế độ hoạt động
                            </label>
                            <select
                              className="dps-select"
                              value={varMode}
                              onChange={handleInspectorVariableModeChange}
                            >
                              <option value="set">
                                Set (Gán giá trị vào biến Flow)
                              </option>
                              <option value="get">
                                Get (Đọc giá trị biến Flow)
                              </option>
                            </select>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>Tên biến</label>
                            {varMode === 'get' ? (
                              <select
                                className="dps-select"
                                value={currentVarName}
                                onChange={handleVariableNameChange}
                              >
                                <option value="">-- Chọn biến Flow --</option>
                                {hasUnknownGetVar && (
                                  <option value={currentVarName}>
                                    {currentVarName} (chưa khai báo)
                                  </option>
                                )}
                                {availableFlowVariables.map((flowVar) => (
                                  <option key={flowVar} value={flowVar}>
                                    vars.{flowVar}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                className="dps-input"
                                value={currentVarName}
                                onChange={handleVariableNameChange}
                                placeholder="Ví dụ: script"
                              />
                            )}
                          </div>

                          {varMode === 'set' && (
                            <div className={styles.fieldGroup}>
                              <label className={styles.fieldLabel}>
                                Kiểu &amp; giá trị đầu vào
                              </label>
                              <div className={styles.inspectorVarSplit}>
                                <VariableTypeSelect
                                  mode={valueTypeMode}
                                  varName="value"
                                  onSelectMode={handleInspectorFlowVarTypeMode}
                                />
                                {valueTypeMode === 'json' ? (
                                  <>
                                    <input
                                      type="text"
                                      className={styles.inspectorVarSplitInput}
                                      value={String(valueBinding.path || '')}
                                      onChange={handleInspectorFlowVarPathChange}
                                      placeholder={
                                        isValueWired
                                          ? 'JSON path (để trống = cả JSON)'
                                          : 'JSON path...'
                                      }
                                    />
                                    <button
                                      type="button"
                                      className={styles.inspectorVarSplitPickerBtn}
                                      onClick={handleToggleInspectorFlowVarPicker}
                                      title="Chọn trên cây JSON"
                                    >
                                      <ChevronDown size={13} />
                                    </button>
                                  </>
                                ) : isValueWired ? (
                                  <div className={styles.inspectorVarSplitWired}>
                                    <Link2 size={12} />
                                    <span>Từ dây nối (cổng value)</span>
                                  </div>
                                ) : valueTypeMode === 'variable' ? (
                                  <select
                                    className={styles.inspectorVarSplitSelect}
                                    value={refVarName}
                                    onChange={handleInspectorFlowVarRefNameChange}
                                  >
                                    <option value="">-- Chọn biến Flow --</option>
                                    {hasUnknownRef && (
                                      <option value={refVarName}>
                                        {refVarName} (chưa khai báo)
                                      </option>
                                    )}
                                    {availableFlowVariables.map((flowVar) => (
                                      <option key={flowVar} value={flowVar}>
                                        vars.{flowVar}
                                      </option>
                                    ))}
                                  </select>
                                ) : valueTypeMode === 'datetime' ? (
                                  <select
                                    className={styles.inspectorVarSplitSelect}
                                    value={valueBinding.dateFormat || 'DD/MM/YYYY'}
                                    onChange={
                                      handleInspectorFlowVarDateFormatChange
                                    }
                                  >
                                    {DATE_TIME_FORMAT_OPTIONS.map((fmt) => (
                                      <option key={fmt.value} value={fmt.value}>
                                        {fmt.label}
                                      </option>
                                    ))}
                                  </select>
                                ) : valueTypeMode === 'boolean' ? (
                                  <button
                                    type="button"
                                    className={`${styles.inspectorVarBoolBtn} ${
                                      isBoolTrue ? styles.inspectorVarBoolTrue : ''
                                    }`}
                                    onClick={handleInspectorFlowVarToggleBool}
                                    aria-pressed={isBoolTrue}
                                  >
                                    <span>{isBoolTrue ? 'true' : 'false'}</span>
                                    <span
                                      className={styles.inspectorVarBoolSwitch}
                                    />
                                  </button>
                                ) : valueTypeMode === 'number' ? (
                                  <input
                                    type="number"
                                    className={styles.inspectorVarSplitInput}
                                    value={String(
                                      selectedNode.data.initialValue ?? '',
                                    )}
                                    onChange={handleInitialValueChange}
                                    placeholder="0"
                                  />
                                ) : (
                                  <input
                                    type="text"
                                    className={styles.inspectorVarSplitInput}
                                    value={String(
                                      selectedNode.data.initialValue ?? '',
                                    )}
                                    onChange={handleInitialValueChange}
                                    placeholder="Nhập giá trị mặc định..."
                                  />
                                )}
                              </div>

                              {valueTypeMode === 'string' && !isValueWired && (
                                <textarea
                                  className={`dps-textarea ${styles.codeTextarea}`}
                                  rows={3}
                                  value={String(
                                    selectedNode.data.initialValue ?? '',
                                  )}
                                  onChange={handleInitialValueChange}
                                  placeholder="Nhập giá trị hoặc danh sách (hỗ trợ nhiều dòng)..."
                                />
                              )}

                              {valueTypeMode === 'json' && !isValueWired && (
                                <CodeEditorField
                                  mode="json"
                                  value={String(
                                    selectedNode.data.initialValue ?? '',
                                  )}
                                  onChange={handleInitialJsonValueChange}
                                  presets={JSON_VARIABLE_PRESETS}
                                  placeholder='Nhập JSON mẫu khi không nối dây (vd: {"part1": "..."})'
                                />
                              )}

                              {valueTypeMode === 'json' &&
                                inspectorFlowVarPickerOpen && (
                                  <JsonTreePicker
                                    data={sample?.value ?? null}
                                    origin={sample?.origin ?? null}
                                    sourceLabel={sample?.sourceLabel}
                                    selectedPath={String(valueBinding.path || '')}
                                    onSelectPath={handleSelectInspectorFlowVarPath}
                                    onClose={handleCloseInspectorFlowVarPicker}
                                  />
                                )}
                            </div>
                          )}
                        </>
                      );
                    })()}

                    {selectedNode.type === 'flow.file-read' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <div className={styles.fieldLabelRow}>
                            <label className={styles.fieldLabel}>
                              Chọn tệp trong dự án
                            </label>
                            <button
                              type="button"
                              className={styles.inlineLinkBtn}
                              onClick={refreshProjectTextFiles}
                            >
                              Làm mới danh sách
                            </button>
                          </div>
                          <select
                            className="dps-select"
                            value={String(selectedNode.data.relativePath || '')}
                            onChange={handleFileReadPathChange}
                          >
                            <option value="">-- Chọn tệp trong dự án --</option>
                            {projectTextFiles.map((file) => (
                              <option key={file.relativePath} value={file.relativePath}>
                                {file.relativePath}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Hoặc nhập đường dẫn tương đối
                          </label>
                          <input
                            type="text"
                            className="dps-input"
                            value={String(selectedNode.data.relativePath || '')}
                            onChange={handleFileReadPathChange}
                            placeholder="Ví dụ: subtitles/raw.srt"
                          />
                        </div>
                        <label className={styles.checkboxRow}>
                          <input
                            type="checkbox"
                            checked={selectedNode.data.normalizeLineEndings !== false}
                            onChange={handleFileReadNormalizeChange}
                          />
                          <span>Chuẩn hóa xuống dòng CRLF → LF (\n)</span>
                        </label>
                      </>
                    )}

                    {selectedNode.type === 'flow.file-write' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Đường dẫn tệp đích (hỗ trợ template)
                          </label>
                          <input
                            type="text"
                            className="dps-input"
                            value={String(
                              selectedNode.data.relativePathTemplate ??
                                'subtitles/{{item}}.srt',
                            )}
                            onChange={handleFileWriteTemplateChange}
                            placeholder="subtitles/{{item}}.srt"
                          />
                          <span className={styles.fieldHint}>
                            Biến hỗ trợ: {'{{item}}'}, {'{{index}}'}, {'{{vars.ten_bien}}'}.
                            Tự động tạo thư mục cha trong sandbox dự án.
                          </span>
                        </div>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Xử lý nếu tệp đã tồn tại
                          </label>
                          <select
                            className="dps-select"
                            value={String(
                              selectedNode.data.conflictMode || 'overwrite',
                            )}
                            onChange={handleFileWriteConflictModeChange}
                          >
                            <option value="overwrite">Ghi đè (Overwrite)</option>
                            <option value="skip">Bỏ qua nếu đã có (Skip)</option>
                          </select>
                        </div>
                      </>
                    )}

                    {selectedNode.type === 'flow.notify' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Tiêu đề thông báo (hỗ trợ template)
                          </label>
                          <input
                            type="text"
                            className="dps-input"
                            value={String(selectedNode.data.title ?? '')}
                            onChange={handleNotifyTitleChange}
                            placeholder="Ví dụ: Hoàn tất kịch bản {{vars.topic}}"
                          />
                        </div>

                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>
                            Nội dung thông báo (hỗ trợ {'{{data}}'}, {'{{vars}}'})
                          </label>
                          <CodeEditorField
                            mode="template"
                            value={String(selectedNode.data.message ?? '{{data}}')}
                            onChange={handleNotifyMessageValueChange}
                            sampleData={
                              upstreamSamplesByNodeHandle[selectedNode.id]?.data
                                ?.value
                            }
                            flowVariables={codeEditorFlowVars}
                            placeholder="Để trống sẽ tự lấy dữ liệu từ cổng data"
                          />
                        </div>

                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>Mức độ</label>
                          <select
                            className="dps-select"
                            value={String(selectedNode.data.level || 'info')}
                            onChange={handleNotifyLevelChange}
                          >
                            <option value="info">Info</option>
                            <option value="success">Success</option>
                            <option value="warning">Warning</option>
                            <option value="error">Error</option>
                          </select>
                        </div>

                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel}>Kênh phát</label>
                          <select
                            className="dps-select"
                            value={String(
                              selectedNode.data.channelMode || 'default',
                            )}
                            onChange={handleNotifyChannelModeChange}
                          >
                            <option value="default">
                              Theo mặc định Settings (Block Notify)
                            </option>
                            <option value="custom">Chọn kênh riêng trên node</option>
                          </select>
                        </div>

                        {selectedNode.data.channelMode === 'custom' && (
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Danh sách kênh gửi
                            </label>
                            <div className={styles.checkboxRow}>
                              <label className={styles.checkboxRow}>
                                <input
                                  type="checkbox"
                                  data-channel="in-app"
                                  checked={
                                    Array.isArray(selectedNode.data.channels)
                                      ? selectedNode.data.channels.includes('in-app')
                                      : true
                                  }
                                  onChange={handleNotifyChannelToggle}
                                />
                                <span>In-app</span>
                              </label>
                              <label className={styles.checkboxRow}>
                                <input
                                  type="checkbox"
                                  data-channel="os"
                                  checked={
                                    Array.isArray(selectedNode.data.channels)
                                      ? selectedNode.data.channels.includes('os')
                                      : true
                                  }
                                  onChange={handleNotifyChannelToggle}
                                />
                                <span>OS</span>
                              </label>
                              <label className={styles.checkboxRow}>
                                <input
                                  type="checkbox"
                                  data-channel="telegram"
                                  checked={
                                    Array.isArray(selectedNode.data.channels)
                                      ? selectedNode.data.channels.includes('telegram')
                                      : false
                                  }
                                  onChange={handleNotifyChannelToggle}
                                />
                                <span>Telegram</span>
                              </label>
                              <label className={styles.checkboxRow}>
                                <input
                                  type="checkbox"
                                  data-channel="webhook"
                                  checked={
                                    Array.isArray(selectedNode.data.channels)
                                      ? selectedNode.data.channels.includes('webhook')
                                      : false
                                  }
                                  onChange={handleNotifyChannelToggle}
                                />
                                <span>Webhook</span>
                              </label>
                            </div>
                          </div>
                        )}

                        <label className={styles.checkboxRow}>
                          <input
                            type="checkbox"
                            checked={selectedNode.data.failOnError === true}
                            onChange={handleNotifyFailOnErrorChange}
                          />
                          <span>
                            Làm lỗi Workflow nếu gửi kênh ngoài thất bại
                          </span>
                        </label>
                      </>
                    )}

                    {selectedNode.type === 'flow.speaker-split' && (
                      <>
                        <div className={styles.fieldGroup}>
                          <label
                            htmlFor={`${inspectorFieldPrefix}-speaker-max-chars`}
                            className={styles.fieldLabel}
                          >
                            Max Chars
                          </label>
                          <span
                            id={`${inspectorFieldPrefix}-speaker-max-chars-hint`}
                            className={styles.fieldHint}
                          >
                            Mỗi lượt speaker là 1 dòng; nếu một lượt vượt ngưỡng
                            này sẽ tự cắt theo ranh giới câu.
                          </span>
                          <input
                            id={`${inspectorFieldPrefix}-speaker-max-chars`}
                            type="number"
                            inputMode="numeric"
                            required
                            min={1}
                            className="dps-input"
                            value={
                              selectedNode.data.maxChars === 0
                                ? ''
                                : Number(selectedNode.data.maxChars ?? 5000)
                            }
                            onChange={handleSpeakerSplitMaxCharsChange}
                            onBlur={handleSpeakerSplitMaxCharsBlur}
                            aria-invalid={
                              speakerSplitMaxCharsBlurred &&
                              Number(selectedNode.data.maxChars ?? 5000) < 1
                            }
                            aria-describedby={
                              speakerSplitMaxCharsBlurred &&
                              Number(selectedNode.data.maxChars ?? 5000) < 1
                                ? `${inspectorFieldPrefix}-speaker-max-chars-hint ${inspectorFieldPrefix}-speaker-max-chars-err`
                                : `${inspectorFieldPrefix}-speaker-max-chars-hint`
                            }
                          />
                          {speakerSplitMaxCharsBlurred &&
                            Number(selectedNode.data.maxChars ?? 5000) < 1 && (
                              <div
                                id={`${inspectorFieldPrefix}-speaker-max-chars-err`}
                                className={styles.warningBanner}
                              >
                                <AlertTriangle size={13} />
                                <span>
                                  Error: Max Chars phải là số nguyên dương
                                  (&gt;= 1).
                                </span>
                              </div>
                            )}
                        </div>
                        <div className={styles.fieldGroup}>
                          <label
                            htmlFor={`${inspectorFieldPrefix}-speaker-csv-tpl`}
                            className={styles.fieldLabel}
                          >
                            CSV Template (${'{row}'})
                          </label>
                          <input
                            id={`${inspectorFieldPrefix}-speaker-csv-tpl`}
                            type="text"
                            className="dps-input"
                            value={String(
                              selectedNode.data.csvTemplate ??
                                '<p class="zh">${row}</p>',
                            )}
                            onChange={handleSpeakerSplitCsvTemplateChange}
                            placeholder='<p class="zh">${row}</p>'
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-describedby={`${inspectorFieldPrefix}-speaker-csv-hint`}
                          />
                          <span
                            id={`${inspectorFieldPrefix}-speaker-csv-hint`}
                            className={styles.fieldHint}
                          >
                            Cổng list trả mảng text gốc (string[]); cổng csv trả
                            từng dòng đã bọc template nối bằng xuống dòng (\n).
                          </span>
                        </div>
                      </>
                    )}

                    {selectedNode.type === 'flow.json-extract' && (
                      <>
                        <div className={styles.fieldLabelRow}>
                          <span className={styles.fieldLabel}>
                            Các cổng tách JSON
                          </span>
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={handleInspectorAddExtractField}
                          >
                            <Plus size={12} />
                            <span>Thêm cổng</span>
                          </Button>
                        </div>
                        {(Array.isArray(selectedNode.data.extractFields)
                          ? (selectedNode.data.extractFields as JsonExtractField[])
                          : []
                        ).map((field, idx) => {
                          const sample =
                            upstreamSamplesByNodeHandle[selectedNode.id]?.data;
                          return (
                            <div
                              key={`insp-extract-${idx}`}
                              className={styles.extractFieldCard}
                            >
                              <div className={styles.extractFieldTop}>
                                <input
                                  type="text"
                                  className="dps-input"
                                  data-field-idx={idx}
                                  data-field-prop="key"
                                  value={String(field.key || '')}
                                  onChange={handleInspectorExtractFieldChange}
                                  placeholder="Tên cổng (vd: part1)"
                                />
                                <input
                                  type="text"
                                  className="dps-input"
                                  data-field-idx={idx}
                                  data-field-prop="path"
                                  value={String(field.path || '')}
                                  onChange={handleInspectorExtractFieldChange}
                                  placeholder="JSON path"
                                />
                                <Button
                                  type="button"
                                  variant="secondary"
                                  data-field-idx={idx}
                                  onClick={handleToggleInspectorExtractPicker}
                                  title="Chọn trên cây JSON"
                                >
                                  <ChevronDown size={13} />
                                </Button>
                                <button
                                  type="button"
                                  className="dps-icon-button"
                                  data-field-idx={idx}
                                  onClick={handleInspectorRemoveExtractField}
                                  title="Xóa cổng"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                              {inspectorExtractPickerIdx === idx && (
                                <JsonTreePicker
                                  data={sample?.value ?? null}
                                  origin={sample?.origin ?? null}
                                  sourceLabel={sample?.sourceLabel}
                                  selectedPath={String(field.path || '')}
                                  onSelectPath={handleSelectInspectorExtractPath}
                                  onClose={handleCloseInspectorExtractPicker}
                                />
                              )}
                            </div>
                          );
                        })}
                      </>
                    )}

                    {(selectedOutputValue !== null ||
                      selectedInputValue !== undefined) && (
                      <div className={styles.inspectorIoCard}>
                        <div className={styles.inspectorIoHeader}>
                          <div className={styles.inspectorIoTabs}>
                            <button
                              type="button"
                              data-tab="output"
                              onClick={handleSelectInspectorIoTab}
                              className={`${styles.inspectorIoTabBtn} ${
                                inspectorIoTab === 'output'
                                  ? styles.inspectorIoTabBtnActive
                                  : ''
                              }`}
                            >
                              Output
                            </button>
                            <button
                              type="button"
                              data-tab="input"
                              onClick={handleSelectInspectorIoTab}
                              className={`${styles.inspectorIoTabBtn} ${
                                inspectorIoTab === 'input'
                                  ? styles.inspectorIoTabBtnActive
                                  : ''
                              }`}
                            >
                              Input
                            </button>
                          </div>
                          {Boolean(selectedIoText) && (
                            <button
                              type="button"
                              className={styles.inspectorCopyBtn}
                              onClick={handleCopyInspectorIo}
                              title="Sao chép dữ liệu"
                            >
                              <Copy size={11} />
                              <span>Copy</span>
                            </button>
                          )}
                        </div>

                        <div className={styles.inspectorIoBody}>
                          {inspectorIoTab === 'input' ? (
                            selectedInputValue !== undefined &&
                            selectedInputValue !== null ? (
                              <DataTreeViewer
                                data={selectedInputValue}
                                maxHeight={260}
                                emptyText="Không có dữ liệu đầu vào."
                              />
                            ) : (
                              <span className={styles.fieldHint}>
                                Không có dữ liệu đầu vào.
                              </span>
                            )
                          ) : selectedImageAssets.length > 0 ? (
                            <div className={styles.inspectorImageList}>
                              {selectedImageAssets.map((img, imgIdx) => (
                                <div
                                  key={`${img.relativePath}-${imgIdx}`}
                                  className={styles.inspectorImageCard}
                                >
                                  <img
                                    className={styles.inspectorImagePreview}
                                    src={buildProjectMediaUrl(
                                      img.relativePath,
                                      `${img.version ?? ''}-${img.sizeBytes ?? ''}`,
                                    )}
                                    alt={img.fileName}
                                  />
                                  <div className={styles.inspectorImageFooter}>
                                    <div className={styles.fieldHint}>
                                      <strong>{img.fileName}</strong>
                                      {formatImageMetaLine(img)
                                        ? ` · ${formatImageMetaLine(img)}`
                                        : ''}
                                    </div>
                                    <button
                                      type="button"
                                      className={styles.inlineLinkBtn}
                                      data-path={img.relativePath}
                                      onClick={handleOpenInspectorImageClick}
                                    >
                                      <ExternalLink size={11} />
                                      <span>Mở tệp</span>
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : selectedAudioAsset?.relativePath ? (
                            <>
                              <div className={styles.fieldHint}>
                                {selectedAudioAsset.fileName ||
                                  selectedAudioAsset.relativePath.split('/').pop()}
                                {selectedAudioAsset.durationFormatted
                                  ? ` · ${selectedAudioAsset.durationFormatted}`
                                  : ''}
                                {selectedAudioAsset.sizeFormatted
                                  ? ` · ${selectedAudioAsset.sizeFormatted}`
                                  : ''}
                              </div>
                              <audio
                                className={styles.inspectorAudioPlayer}
                                controls
                                src={`podcast-project://media/${encodeURIComponent(selectedAudioAsset.relativePath)}`}
                              />
                            </>
                          ) : selectedOutputChunks ? (
                            <div className={styles.inspectorChunkList}>
                              <div className={styles.fieldHint}>
                                Đã tách {selectedOutputChunks.length} đoạn chunk:
                              </div>
                              {selectedOutputChunks.map((chunkText, chunkIdx) => (
                                <div
                                  key={`chunk-${chunkIdx}`}
                                  className={styles.inspectorChunkItem}
                                >
                                  <span className={styles.inspectorChunkTitle}>
                                    Chunk #{chunkIdx + 1}
                                  </span>
                                  <pre className={styles.inspectorIoPre}>
                                    {chunkText}
                                  </pre>
                                </div>
                              ))}
                            </div>
                          ) : selectedOutputValue !== undefined &&
                            selectedOutputValue !== null ? (
                            <DataTreeViewer
                              data={selectedOutputScript ?? selectedOutputValue}
                              maxHeight={260}
                              emptyText="Chưa có dữ liệu đầu ra."
                            />
                          ) : (
                            <span className={styles.fieldHint}>
                              Chưa có dữ liệu đầu ra.
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {selectedForEachGroup && (
                      <div className={styles.fieldGroup}>
                        <div className={styles.inspectorSectionTitle}>
                          Chi tiết từng phần tử lặp ({selectedForEachGroup.iterations.length})
                        </div>
                        <ForEachIterationsPanel
                          instanceId={runtimeState?.instance.instanceId || null}
                          forEachNodeId={selectedForEachGroup.nodeId}
                          forEachLabel={selectedForEachGroup.label}
                          iterations={selectedForEachGroup.iterations}
                          isRunningWorkflow={isRunning}
                          retryingKey={retryingKey}
                          onRetryIteration={handleRetryIteration}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            </aside>
          )}

          <WorkflowRunDrawer
            open={runDrawerOpen}
            projectId={project.id}
            flowName={flowName}
            graphNodes={nodes}
            graphEdges={edges}
            runtimeState={runtimeState}
            generatedAudioChunks={generatedAudioChunks}
            waitingTask={waitingTask}
            draftText={reviewEditedText}
            initialDraftText={reviewInitialText}
            feedbackText={reviewFeedback}
            retryingKey={retryingKey}
            retryingNodeId={retryingNodeId}
            availableImageModels={geminiImageModels}
            defaultImageModel={defaultImageModel}
            projectTextProvider={projectTextConfig.textProvider}
            projectTextModel={projectTextConfig.textModel}
            projectTextReasoning={projectTextConfig.textReasoning}
            onDraftChange={setReviewEditedText}
            onFeedbackChange={setReviewFeedback}
            onApprove={handleApproveReview}
            onReject={handleRejectReview}
            onRefineReviewImage={handleRefineReviewImage}
            onSelectReviewImage={handleSelectReviewImage}
            onStopFlow={handleStopFlow}
            onRunFlow={handleRunFlow}
            onRetryNode={handleRetryNode}
            onRetryIteration={handleRetryIteration}
            onOpenConversationsTab={onOpenConversationsTab}
            onOpenProjectPath={handleOpenProjectPath}
            onCollapse={handleCollapseHumanReviewDrawer}
            onNotify={onNotify}
          />
        </div>

        {saveAsModalOpen && (
          <div className={styles.modalBackdrop}>
            <form className={styles.modalCard} onSubmit={handleConfirmSaveAsLibrary}>
              <div className={styles.modalTitle}>Lưu thành Flow mẫu mới</div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Tên Flow mẫu</label>
                <input
                  type="text"
                  className="dps-input"
                  data-field="name"
                  value={saveAsName}
                  onChange={handleSaveAsFieldChange}
                  placeholder="Ví dụ: Kênh Trung - 3 bước chuẩn"
                  required
                  autoFocus
                />
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Nhãn kênh (tuỳ chọn)</label>
                <input
                  type="text"
                  className="dps-input"
                  data-field="channelTag"
                  value={saveAsChannelTag}
                  onChange={handleSaveAsFieldChange}
                  placeholder="Ví dụ: Kênh Trung"
                />
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Mô tả ngắn</label>
                <textarea
                  className={`dps-textarea ${styles.codeTextarea}`}
                  data-field="description"
                  value={saveAsDescription}
                  onChange={handleSaveAsFieldChange}
                  placeholder="Ghi chú kịch bản hoặc giọng đọc đi kèm..."
                />
              </div>

              <label className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={saveAsResetInputs}
                  onChange={handleSaveAsResetInputsChange}
                />
                <span>
                  Xoá giá trị biến đầu vào trên Start (giữ tên biến như "topic")
                </span>
              </label>

              <div className={styles.modalActions}>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleCloseSaveAsModal}
                >
                  <span>Huỷ</span>
                </Button>
                <Button type="submit" variant="primary">
                  <BookmarkPlus size={14} strokeWidth={1.8} />
                  <span>Lưu vào Flow Library</span>
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </FlowNodeActionsProvider>
  );
};

export const WorkflowCanvasSurface: React.FC<WorkflowCanvasSurfaceProps> = (
  props,
) => (
  <ReactFlowProvider>
    <WorkflowCanvasInner {...props} />
  </ReactFlowProvider>
);
