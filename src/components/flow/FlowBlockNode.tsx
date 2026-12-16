import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Handle,
  NodeToolbar,
  Position,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Link2,
  Maximize2,
  Minimize2,
  PanelBottomOpen,
  Plus,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FlowNodeSpec,
  FlowNodeType,
  JsonExtractField,
  ScenarioVariableBinding,
  UnifiedFieldBinding,
  WorkflowGraphNodeData,
} from '../../types';
import { extractScenarioConfigurableVariables } from '../../utils/promptVariables';
import { BlockTypeIcon } from './BlockTypeIcon';
import { DataTreeViewer, type DataViewerMode } from '../DataTreeViewer';
import { validateCodeSyntax } from '../../utils/codeSyntax';
import {
  buildProjectMediaUrl,
  extractDisplayImageItems,
  extractSingleImageItem,
  formatImageMetaLine,
} from '../../utils/imageAssets';
import {
  formatCapCutDraftOptionLabel,
  resolveBlockMetadata,
  type BlockVisualTone,
} from './blockCatalog';
import { sanitizeExtractFieldKey } from '../../utils/imeFieldSync';
import { attachCanvasNodeWheelGuard } from '../../utils/canvasWheelBehavior';
import {
  resolveDateTimeBindingPreview,
  resolveScenarioOutputConfig,
} from '../../utils/scenarioVariableBindings';
import { useFlowNodeActions } from './FlowNodeActionsContext';
import { FlowImeInput, FlowImeTextarea } from './FlowImeField';
import { JsonTreePicker } from './JsonTreePicker';
import { SearchableSelect, type SearchableSelectOption } from './SearchableSelect';
import { UnifiedFieldPicker } from './UnifiedFieldPicker';
import styles from './FlowBlockNode.module.css';

export interface FlowBlockNodePayload extends WorkflowGraphNodeData {
  spec?: FlowNodeSpec;
  runtimeStatus?: string;
  runtimeMessage?: string;
  scenarioTitle?: string;
  runtimeInputPreview?: unknown;
  runtimeOutput?: Record<string, unknown> | null;
  displayOutputData?: unknown;
  runtimeError?: { message?: string; code?: string } | null;
}

export type FlowBlockNodeType = Node<FlowBlockNodePayload, FlowNodeType>;

const CONTROL_PORTS = new Set([
  'trigger',
  'done',
  'true',
  'false',
  'approved',
  'rejected',
]);

const ICON_TONE_CLASS_BY_TONE: Record<BlockVisualTone, string> = {
  scenario: styles.iconToneScenario,
  split: styles.iconToneSplit,
  tts: styles.iconToneTts,
  image: styles.iconToneImage,
  logic: styles.iconToneLogic,
  output: styles.iconToneOutput,
};

function getStripStatusClass(status?: string): string {
  switch (status) {
    case 'running':
      return styles.stripRunning;
    case 'completed':
      return styles.stripCompleted;
    case 'waiting':
      return styles.stripWaiting;
    case 'failed':
      return styles.stripFailed;
    default:
      return styles.stripIdle;
  }
}

function getStatusLabelVi(status?: string): string {
  switch (status) {
    case 'running':
      return 'Đang chạy';
    case 'completed':
      return 'Hoàn tất';
    case 'waiting':
      return 'Chờ duyệt';
    case 'failed':
      return 'Lỗi';
    default:
      return 'Chưa chạy (Idle)';
  }
}

interface DisplayAudioItem {
  relativePath: string;
  fileName: string;
  duration?: number | null;
  segmentId?: number | null;
}

function extractSingleAudioItem(
  raw: unknown,
  fallbackIndex: number,
): DisplayAudioItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const candidate =
    obj.audio && typeof obj.audio === 'object' && !Array.isArray(obj.audio)
      ? (obj.audio as Record<string, unknown>)
      : obj.asset && typeof obj.asset === 'object' && !Array.isArray(obj.asset)
        ? (obj.asset as Record<string, unknown>)
        : obj;
  const relPath =
    typeof candidate.relativePath === 'string'
      ? candidate.relativePath.trim()
      : '';
  if (!relPath) return null;
  const kind = typeof candidate.kind === 'string' ? candidate.kind : '';
  const isAudioExt = /\.(wav|mp3|ogg|m4a|flac|aac)$/i.test(relPath);
  if (!kind.startsWith('audio/') && !isAudioExt) return null;

  const fileName =
    (typeof candidate.fileName === 'string' && candidate.fileName.trim()) ||
    relPath.split('/').pop() ||
    `chunk_${fallbackIndex + 1}.wav`;
  const duration =
    typeof candidate.duration === 'number' && Number.isFinite(candidate.duration)
      ? candidate.duration
      : null;
  const segmentId =
    typeof candidate.segmentId === 'number' ? candidate.segmentId : null;
  return { relativePath: relPath, fileName, duration, segmentId };
}

function extractDisplayAudioItems(value: unknown): DisplayAudioItem[] {
  if (Array.isArray(value)) {
    const items: DisplayAudioItem[] = [];
    value.forEach((entry, idx) => {
      const parsed = extractSingleAudioItem(entry, idx);
      if (parsed) items.push(parsed);
    });
    return items;
  }
  const single = extractSingleAudioItem(value, 0);
  return single ? [single] : [];
}

function buildPortHandleClass(
  portId: string,
  direction: 'input' | 'output',
  isConnected: boolean,
): string {
  const isControl = CONTROL_PORTS.has(portId);
  return [
    styles.portHandle,
    isControl ? styles.portHandleControl : styles.portHandleData,
    direction === 'output' ? styles.portHandleOutput : styles.portHandleInput,
    isConnected ? styles.portHandleConnected : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function isDynamicInputBinding(binding?: UnifiedFieldBinding): boolean {
  if (!binding || !binding.mode) return false;
  return (
    binding.mode === 'ref' ||
    binding.mode === 'variable' ||
    binding.mode === 'datetime' ||
    binding.mode === 'json' ||
    binding.mode === 'boolean'
  );
}

function formatDynamicBindingSummary(
  binding: UnifiedFieldBinding | undefined,
  upstreamNodes: Array<{ nodeId: string; label: string }>,
): string {
  if (!binding) return '';
  if (binding.mode === 'ref' && binding.nodeId) {
    const srcLabel =
      binding.nodeId === '__loop__'
        ? 'Vòng lặp'
        : upstreamNodes.find((u) => u.nodeId === binding.nodeId)?.label ||
          binding.nodeId;
    return binding.path ? `${srcLabel} › ${binding.path}` : srcLabel;
  }
  if (binding.mode === 'variable' && binding.variableName) {
    return `vars.${binding.variableName}`;
  }
  if (binding.mode === 'datetime') {
    const preview = resolveDateTimeBindingPreview(binding);
    return preview.isFixed
      ? preview.formattedText
      : `Lúc chạy (${binding.dateFormat || 'DD/MM/YYYY'})`;
  }
  if (binding.mode === 'json') {
    return binding.path ? `JSON › ${binding.path}` : 'JSON tree';
  }
  if (binding.mode === 'boolean') {
    return String(Boolean(binding.value));
  }
  return '';
}

function buildSummary(type: string, data: FlowBlockNodePayload): string {
  if (data.runtimeMessage) return data.runtimeMessage;
  const inputBindings = (
    data.inputBindings &&
    typeof data.inputBindings === 'object' &&
    !Array.isArray(data.inputBindings)
      ? data.inputBindings
      : {}
  ) as Record<string, UnifiedFieldBinding>;

  switch (type) {
    case 'podcast.scenario': {
      const baseTitle = data.scenarioTitle || data.scenarioId || 'Chưa chọn kịch bản';
      const convKeyBinding = inputBindings.conversationKey;
      const hasConvKey =
        data.continueChatSession === true ||
        isDynamicInputBinding(convKeyBinding) ||
        Boolean(
          String(convKeyBinding?.value ?? data.conversationKey ?? '').trim(),
        ) ||
        (data.conversationKeyMode === 'variable' &&
          Boolean(String(data.conversationKeyVariable || '').trim()));
      const modelOverride = !hasConvKey && typeof data.model === 'string'
        ? data.model.trim()
        : '';
      return modelOverride ? `${baseTitle} · ${modelOverride}` : baseTitle;
    }
    case 'podcast.send-prompt': {
      const convUrlBinding = inputBindings.conversationUrl;
      const hasUrl =
        isDynamicInputBinding(convUrlBinding) ||
        Boolean(
          String(convUrlBinding?.value ?? data.conversationUrl ?? '').trim(),
        );
      const refCount = Array.isArray(data.referenceImages)
        ? data.referenceImages.length
        : 0;
      const parts = [hasUrl ? 'Tiếp tục hội thoại' : 'Hội thoại mới'];
      if (!hasUrl && typeof data.model === 'string' && data.model.trim()) {
        parts.push(data.model.trim());
      }
      if (data.outputMode === 'json') parts.push('JSON');
      if (refCount > 0) parts.push(`${refCount} ảnh`);
      return parts.join(' · ');
    }
    case 'podcast.chat-session': {
      const sMode = data.sessionMode || 'batch';
      if (sMode === 'single') return '1 Tab suốt phiên';
      if (sMode === 'fresh') return 'Mỗi lượt 1 Tab mới';
      return `${data.turnsPerTab || 3} lượt / 1 Tab`;
    }
    case 'podcast.script-split': {
      const chunks = Math.max(1, Number(data.chunkCount || 5));
      const overlap = Math.max(0, Number(data.overlapLines || 0));
      return overlap > 0
        ? `${chunks} đoạn · gối ${overlap} dòng`
        : `${chunks} đoạn`;
    }
    case 'podcast.subtitle-merge': {
      const soft = Number(data.softMaxChars ?? 17);
      const hard = Number(data.hardMaxChars ?? 20);
      if (soft < 1 || hard < 1 || soft > hard) {
        return 'Cấu hình Soft/Hard chưa hợp lệ';
      }
      return `Soft ${soft} · Hard ${hard}`;
    }
    case 'podcast.json-to-srt':
      return data.mergeGaps === false
        ? 'Giữ nguyên timestamp'
        : 'Nối liền thời gian (-10ms)';
    case 'podcast.capcut-parser': {
      const draftBinding = inputBindings.draftName;
      if (isDynamicInputBinding(draftBinding)) {
        return formatDynamicBindingSummary(draftBinding, []) || 'Dự án động';
      }
      const draftText = String(draftBinding?.value ?? data.draftName ?? '').trim();
      return draftText || 'Chưa chọn dự án CapCut';
    }
    case 'podcast.srt-validate': {
      const summary = data.runtimeSrtSummary;
      if (summary && summary.total > 0) {
        if (summary.total === 1) {
          return summary.invalidCount === 0
            ? '✓ 1/1 mục hợp lệ'
            : `⚠ ${summary.totalErrors} lỗi${summary.fixableCount > 0 ? ` (${summary.fixableCount} Quick Fix)` : ''}`;
        }
        return summary.invalidCount === 0
          ? `✓ ${summary.validCount}/${summary.total} mục hợp lệ`
          : `${summary.validCount}/${summary.total} hợp lệ · ${summary.totalErrors} lỗi`;
      }
      return data.autoFixFromRef
        ? 'Tự sửa timeline theo SRT gốc'
        : 'Kiểm tra SRT (non-blocking)';
    }
    case 'podcast.timestamp-review': {
      const tsSummary = data.runtimeTimestampSummary;
      const pre = Number.isFinite(Number(data.preRollSec)) ? Number(data.preRollSec) : 2;
      const post = Number.isFinite(Number(data.postRollSec)) ? Number(data.postRollSec) : 2;
      const padLabel = pre === post ? `±${pre}s` : `-${pre}s/+${post}s`;
      if (tsSummary && tsSummary.total > 0) {
        return `${tsSummary.total} mốc · ${tsSummary.okCount} Đúng · ${tsSummary.issueCount} Sai`;
      }
      return data.pauseForReview === false
        ? `Nghe nhanh ${padLabel} (không chặn)`
        : `Tạm dừng nghe review ${padLabel}`;
    }
    case 'podcast.tts-chunk':
      return data.profileName ? `Profile: ${data.profileName}` : 'Profile mặc định';
    case 'podcast.image-generate': {
      const ratio = String(data.aspectRatio || 'auto');
      const fmt = String(data.outputFormat || 'png').toUpperCase();
      const refCount = Array.isArray(data.referenceImages)
        ? data.referenceImages.length
        : 0;
      const modeTag = refCount > 0 ? `Edit (${refCount} ref)` : 'Generate';
      return `${modeTag} · ${ratio} · ${fmt}`;
    }
    case 'flow.for-each':
      return `Concurrency: ${data.concurrency || 1}`;
    case 'flow.collect':
      return 'Gom mảng kết quả';
    case 'flow.condition':
      return data.expression ? String(data.expression) : 'Boolean(data)';
    case 'flow.evaluate':
      return data.expression ? String(data.expression) : 'JS Expression';
    case 'flow.template':
      return data.template ? String(data.template) : 'Template {{...}}';
    case 'flow.variable': {
      const varMode = data.mode === 'get' ? 'Get' : 'Set';
      const vName = String(data.variableName || '').trim();
      return vName ? `${varMode}: ${vName}` : `${varMode} variable`;
    }
    case 'flow.start':
      return 'Input & Variables';
    case 'flow.display':
      return `Format: ${data.format || 'auto'}`;
    case 'flow.notify': {
      const level = String(data.level || 'info').toUpperCase();
      const chMode =
        data.channelMode === 'custom' && Array.isArray(data.channels)
          ? data.channels.join(', ') || 'Không chọn kênh'
          : 'Mặc định Settings';
      return `${level} · ${chMode}`;
    }
    case 'flow.file-read': {
      const readPathBinding = inputBindings.path;
      if (isDynamicInputBinding(readPathBinding)) {
        return formatDynamicBindingSummary(readPathBinding, []) || 'Đường dẫn động';
      }
      const readPathText = String(
        readPathBinding?.value ?? data.relativePath ?? '',
      ).trim();
      return readPathText || 'Chọn tệp trong dự án';
    }
    case 'flow.file-write': {
      const writePathBinding = inputBindings.path;
      if (isDynamicInputBinding(writePathBinding)) {
        return formatDynamicBindingSummary(writePathBinding, []) || 'Đường dẫn động';
      }
      if (
        writePathBinding?.value !== undefined &&
        writePathBinding?.value !== null
      ) {
        return String(writePathBinding.value) || 'Chưa cấu hình đường dẫn';
      }
      return data.relativePathTemplate !== undefined &&
        data.relativePathTemplate !== null
        ? String(data.relativePathTemplate || 'Chưa cấu hình đường dẫn')
        : 'subtitles/{{item}}.srt';
    }
    case 'flow.speaker-split': {
      const maxChars = Number(data.maxChars ?? 5000);
      if (maxChars < 1) return 'Max Chars phải >= 1';
      return `Max ${maxChars} chars · CSV row`;
    }
    default:
      return data.spec?.description || '';
  }
}

export const FlowBlockNode: React.FC<NodeProps<FlowBlockNodeType>> = ({
  id,
  type,
  data,
  selected,
}) => {
  const {
    scenarios,
    profileNames,
    capcutDrafts,
    capcutDirectoryExists,
    availableFlowVariables,
    connectedHandlesByNodeId,
    connectedOutputHandlesByNodeId,
    upstreamSamplesByNodeHandle,
    upstreamNodesByNodeId,
    compileIssuesByNodeId,
    isRunningWorkflow,
    hasRuntimeInstance,
    retryingNodeId,
    forEachBodyNodeIds,
    onUpdateNodeData,
    onDuplicateNode,
    onDeleteNode,
    onRetryNode,
    onOpenInspector,
    onOpenHumanReview,
    onRefreshCapCutDrafts,
    onOpenProjectPath,
  } = useFlowNodeActions();

  const updateNodeInternals = useUpdateNodeInternals();
  const fieldIdPrefix = useId();
  const blockRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => attachCanvasNodeWheelGuard(blockRef.current), []);
  const [trayOpen, setTrayOpen] = useState(false);
  const [trayTab, setTrayTab] = useState<'input' | 'output'>('output');
  const [ioExpanded, setIoExpanded] = useState(false);
  const [varsExpanded, setVarsExpanded] = useState(true);
  const [convKeyExpanded, setConvKeyExpanded] = useState<boolean>(() => {
    const rawBindings =
      data.inputBindings &&
      typeof data.inputBindings === 'object' &&
      !Array.isArray(data.inputBindings)
        ? (data.inputBindings as Record<string, unknown>)
        : null;
    return Boolean(
      data.continueChatSession ||
        String(data.conversationKey || '').trim() ||
        (data.conversationKeyMode === 'variable' &&
          data.conversationKeyVariable) ||
        rawBindings?.conversationKey,
    );
  });
  const [openExtractPickerIdx, setOpenExtractPickerIdx] = useState<number | null>(
    null,
  );
  const [displayCopied, setDisplayCopied] = useState(false);
  const [maxCharsBlurred, setMaxCharsBlurred] = useState(false);

  const inputs = data.spec?.inputs || [];
  const outputs = data.spec?.outputs || [];
  const status = data.runtimeStatus;
  const blockMeta = useMemo(
    () => resolveBlockMetadata(type, data.spec),
    [type, data.spec],
  );
  const label = String(data.label || '').trim() || blockMeta.blockLabel;
  const showTypeSubtitle =
    label.toLowerCase() !== blockMeta.blockLabel.trim().toLowerCase();
  const blockIdentityTooltip = `${blockMeta.blockLabel} (${type}) • ${blockMeta.categoryLabel}`;

  const startVarEntries = useMemo(() => {
    if (type !== 'flow.start') return [];
    const raw =
      data.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)
        ? data.variables
        : {};
    return Object.entries(raw);
  }, [type, data.variables]);

  const selectedScenarioObj = useMemo(() => {
    if (type !== 'podcast.scenario') return null;
    const scenarioId = String(data.scenarioId || '');
    return scenarios.find((sc) => sc.id === scenarioId) || null;
  }, [type, scenarios, data.scenarioId]);

  const scenarioOutputConfig = useMemo(
    () => resolveScenarioOutputConfig(selectedScenarioObj, data),
    [selectedScenarioObj, data],
  );

  const scenarioVariables = useMemo(() => {
    if (type !== 'podcast.scenario') return [];
    return extractScenarioConfigurableVariables(selectedScenarioObj);
  }, [type, selectedScenarioObj]);

  const scenarioVarsSignature = useMemo(
    () => scenarioVariables.map((v) => v.name).join('|'),
    [scenarioVariables],
  );

  const extractFields = useMemo<JsonExtractField[]>(() => {
    if (type !== 'flow.json-extract') return [];
    return Array.isArray(data.extractFields)
      ? data.extractFields.map((item) => ({
          key: String(item?.key || ''),
          path: String(item?.path || ''),
        }))
      : [];
  }, [type, data.extractFields]);

  const extractFieldsSignature = useMemo(
    () => extractFields.map((f) => f.key).join('|'),
    [extractFields],
  );

  const connectedHandles = useMemo(
    () => connectedHandlesByNodeId[id] || [],
    [connectedHandlesByNodeId, id],
  );

  const connectedOutputHandles = useMemo(
    () => connectedOutputHandlesByNodeId[id] || [],
    [connectedOutputHandlesByNodeId, id],
  );

  const displayValue =
    data.displayOutputData !== undefined
      ? data.displayOutputData
      : data.runtimeInputPreview;

  const displayAudioItems = useMemo(() => {
    if (type !== 'flow.display') return [];
    return extractDisplayAudioItems(displayValue);
  }, [displayValue, type]);

  const displayImageItems = useMemo(() => {
    if (type !== 'flow.display') return [];
    return extractDisplayImageItems(displayValue);
  }, [displayValue, type]);

  const cardGeneratedImage = useMemo(() => {
    if (type !== 'podcast.image-generate') return null;
    return extractSingleImageItem(data.runtimeOutput);
  }, [data.runtimeOutput, type]);

  const displayTextValue = useMemo(() => {
    if (type !== 'flow.display') return '';
    if (displayValue === undefined || displayValue === null) return '';
    if (typeof displayValue === 'string') return displayValue;
    try {
      return JSON.stringify(displayValue, null, 2);
    } catch {
      return String(displayValue);
    }
  }, [displayValue, type]);

  const upstreamSamples = useMemo(
    () => upstreamSamplesByNodeHandle[id] || {},
    [upstreamSamplesByNodeHandle, id],
  );

  const upstreamNodes = useMemo(
    () => upstreamNodesByNodeId[id] || [],
    [upstreamNodesByNodeId, id],
  );

  const nodeCompileIssues = useMemo(
    () => compileIssuesByNodeId[id] || [],
    [compileIssuesByNodeId, id],
  );

  const compileWarnSummary = useMemo(() => {
    if (nodeCompileIssues.length === 0) return '';
    const first = nodeCompileIssues[0];
    if (first.code === 'MISSING_REQUIRED_INPUT_BINDING') {
      const missingFields = nodeCompileIssues
        .filter((i) => i.code === 'MISSING_REQUIRED_INPUT_BINDING')
        .map((i) => i.fieldKey)
        .join(', ');
      return `Thiếu nguồn: ${missingFields}`;
    }
    if (nodeCompileIssues.length > 1) {
      return `${first.message} (+${nodeCompileIssues.length - 1})`;
    }
    return first.message;
  }, [nodeCompileIssues]);

  const compileWarnTooltip = useMemo(
    () => nodeCompileIssues.map((i) => i.message).join('\n'),
    [nodeCompileIssues],
  );

  const handleCompileWarnClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      onOpenInspector(id);
    },
    [id, onOpenInspector],
  );

  const inputBindings = useMemo<Record<string, UnifiedFieldBinding>>(() => {
    if (
      data.inputBindings &&
      typeof data.inputBindings === 'object' &&
      !Array.isArray(data.inputBindings)
    ) {
      return data.inputBindings as Record<string, UnifiedFieldBinding>;
    }
    return {};
  }, [data.inputBindings]);

  useEffect(() => {
    if (type === 'podcast.scenario' || type === 'flow.json-extract') {
      updateNodeInternals(id);
    }
  }, [
    id,
    type,
    scenarioVarsSignature,
    extractFieldsSignature,
    varsExpanded,
    convKeyExpanded,
    data.continueChatSession,
    updateNodeInternals,
  ]);

  const scenarioValues = useMemo<Record<string, unknown>>(() => {
    if (
      data.values &&
      typeof data.values === 'object' &&
      !Array.isArray(data.values)
    ) {
      return data.values as Record<string, unknown>;
    }
    return {};
  }, [data.values]);

  const variableBindings = useMemo<Record<string, ScenarioVariableBinding>>(() => {
    if (
      data.variableBindings &&
      typeof data.variableBindings === 'object' &&
      !Array.isArray(data.variableBindings)
    ) {
      return data.variableBindings as Record<string, ScenarioVariableBinding>;
    }
    return {};
  }, [data.variableBindings]);

  const stateClass =
    status === 'running'
      ? styles.blockRunning
      : status === 'completed'
        ? styles.blockCompleted
        : status === 'failed'
          ? styles.blockFailed
          : status === 'waiting'
            ? styles.blockWaiting
            : '';

  const hasRuntimeIo =
    data.runtimeInputPreview !== undefined ||
    Boolean(data.runtimeOutput) ||
    Boolean(data.runtimeError);

  const handleToggleTray = useCallback(() => {
    setTrayOpen((prev) => !prev);
  }, []);

  const handleCloseTray = useCallback(() => {
    setTrayOpen(false);
  }, []);

  const handleToggleIoExpanded = useCallback(() => {
    setIoExpanded((prev) => !prev);
  }, []);

  const handleSelectTrayTab = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const next = e.currentTarget.dataset.tab as 'input' | 'output' | undefined;
      if (next) setTrayTab(next);
    },
    [],
  );

  const handleDuplicate = useCallback(() => {
    onDuplicateNode(id);
  }, [id, onDuplicateNode]);

  const handleDelete = useCallback(() => {
    onDeleteNode(id);
  }, [id, onDeleteNode]);

  const handleRetryClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      onRetryNode(id);
    },
    [id, onRetryNode],
  );

  const handleStatusPillClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      onOpenInspector(id);
    },
    [id, onOpenInspector],
  );

  const handleCopyDisplay = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!displayTextValue || !navigator.clipboard?.writeText) return;
      void navigator.clipboard.writeText(displayTextValue);
      setDisplayCopied(true);
      window.setTimeout(() => setDisplayCopied(false), 1500);
    },
    [displayTextValue],
  );

  const displayViewMode: DataViewerMode =
    data.format === 'table' || data.format === 'json' ? data.format : 'tree';

  const handleDisplayFormatChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const nextVal = e.target.value;
      const resolved: DataViewerMode =
        nextVal === 'table' || nextVal === 'json' ? nextVal : 'tree';
      onUpdateNodeData(id, { format: resolved });
    },
    [id, onUpdateNodeData],
  );

  const isThisNodeRetrying = retryingNodeId === id;
  const isInsideForEachBody = Boolean(forEachBodyNodeIds?.[id]);

  // Start block dynamic variables handlers
  const handleAddStartVariable = useCallback(() => {
    const current =
      data.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)
        ? { ...data.variables }
        : {};
    let idx = Object.keys(current).length + 1;
    let candidate = `input_${idx}`;
    while (Object.prototype.hasOwnProperty.call(current, candidate)) {
      idx += 1;
      candidate = `input_${idx}`;
    }
    current[candidate] = '';
    onUpdateNodeData(id, { variables: current });
  }, [id, data.variables, onUpdateNodeData]);

  const handleStartVarKeyChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const oldKey = e.currentTarget.dataset.varKey;
      const newKey = e.target.value.replace(/\s+/g, '_');
      if (!oldKey || !newKey || newKey === oldKey) return;
      const current =
        data.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)
          ? data.variables
          : {};
      if (Object.prototype.hasOwnProperty.call(current, newKey)) return;
      const rebuilt: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(current)) {
        rebuilt[k === oldKey ? newKey : k] = v;
      }
      onUpdateNodeData(id, { variables: rebuilt });
    },
    [id, data.variables, onUpdateNodeData],
  );

  const handleStartVarValCommit = useCallback(
    (nextVal: string, element: HTMLTextAreaElement) => {
      const varKey = element.dataset.varKey;
      if (!varKey) return;
      const current =
        data.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)
          ? { ...data.variables }
          : {};
      current[varKey] = nextVal;
      onUpdateNodeData(id, { variables: current });
    },
    [id, data.variables, onUpdateNodeData],
  );

  const handleRemoveStartVar = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const varKey = e.currentTarget.dataset.varKey;
      if (!varKey) return;
      const current =
        data.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)
          ? { ...data.variables }
          : {};
      delete current[varKey];
      onUpdateNodeData(id, { variables: current });
    },
    [id, data.variables, onUpdateNodeData],
  );

  // Inline control handlers
  const scenarioSelectOptions = useMemo<SearchableSelectOption[]>(
    () =>
      scenarios
        .filter((sc) => Boolean(sc.id))
        .map((sc) => ({
          value: sc.id || '',
          label: sc.title,
          subtitle: sc.channel ? String(sc.channel).toUpperCase() : undefined,
          keywords: sc.id || '',
        })),
    [scenarios],
  );

  const handleScenarioChange = useCallback(
    (nextScenarioId: string) => {
      onUpdateNodeData(id, {
        scenarioId: nextScenarioId,
        outputMode: undefined,
        outputSchemaText: undefined,
      });
    },
    [id, onUpdateNodeData],
  );

  const handleToggleVars = useCallback(() => {
    setVarsExpanded((prev) => !prev);
  }, []);

  const handleToggleConvKey = useCallback(() => {
    setConvKeyExpanded((prev) => !prev);
  }, []);

  const handleScenarioContinueChatChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, { continueChatSession: e.target.checked });
    },
    [id, onUpdateNodeData],
  );

  const handleScenarioConvKeyBindingChange = useCallback(
    (_fieldKey: string, nextBinding: UnifiedFieldBinding) => {
      const nextMap = { ...inputBindings, conversationKey: nextBinding };
      const patch: Partial<FlowBlockNodePayload> = { inputBindings: nextMap };
      if (nextBinding.mode === 'string' || nextBinding.mode === 'file') {
        patch.conversationKeyMode = 'text';
        patch.conversationKey = String(nextBinding.value ?? '');
        patch.conversationKeyVariable = '';
      } else if (nextBinding.mode === 'variable') {
        patch.conversationKeyMode = 'variable';
        patch.conversationKeyVariable = String(nextBinding.variableName ?? '');
        patch.conversationKey = '';
      } else {
        patch.conversationKeyMode = 'text';
        patch.conversationKey = '';
        patch.conversationKeyVariable = '';
      }
      onUpdateNodeData(id, patch);
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleScenarioConvKeyTextCommit = useCallback(
    (_fieldKey: string, nextValue: string) => {
      const nextMap = { ...inputBindings };
      const existingMode = nextMap.conversationKey?.mode;
      if (nextValue.trim() === '' && existingMode !== 'file') {
        delete nextMap.conversationKey;
      } else {
        nextMap.conversationKey = {
          mode: existingMode === 'file' ? 'file' : 'string',
          value: nextValue,
        };
      }
      onUpdateNodeData(id, {
        inputBindings: nextMap,
        conversationKeyMode: 'text',
        conversationKey: nextValue,
        conversationKeyVariable: '',
      });
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleScenarioConvKeyClear = useCallback(() => {
    const nextMap = { ...inputBindings };
    delete nextMap.conversationKey;
    onUpdateNodeData(id, {
      inputBindings: nextMap,
      conversationKeyMode: 'text',
      conversationKey: '',
      conversationKeyVariable: '',
    });
  }, [id, inputBindings, onUpdateNodeData]);

  const handleScenarioVarBindingChange = useCallback(
    (varName: string, nextBinding: UnifiedFieldBinding) => {
      const patch: Partial<FlowBlockNodePayload> = {
        variableBindings: {
          ...variableBindings,
          [varName]: nextBinding,
        },
      };
      if (nextBinding.mode === 'file' && nextBinding.value !== undefined) {
        const nextValues = { ...scenarioValues };
        const nextValStr = String(nextBinding.value);
        if (nextValStr === '') {
          delete nextValues[varName];
        } else {
          nextValues[varName] = nextValStr;
        }
        patch.values = nextValues;
      }
      onUpdateNodeData(id, patch);
    },
    [id, onUpdateNodeData, scenarioValues, variableBindings],
  );

  const handleScenarioVarTextCommitValue = useCallback(
    (varName: string, nextValue: string) => {
      const nextValues = { ...scenarioValues };
      if (nextValue === '') {
        delete nextValues[varName];
      } else {
        nextValues[varName] = nextValue;
      }
      onUpdateNodeData(id, { values: nextValues });
    },
    [id, onUpdateNodeData, scenarioValues],
  );

  const handleAddExtractField = useCallback(() => {
    const idx = extractFields.length + 1;
    let candidate = `part${idx}`;
    const used = new Set(extractFields.map((f) => f.key));
    let n = idx;
    while (used.has(candidate)) {
      n += 1;
      candidate = `part${n}`;
    }
    onUpdateNodeData(id, {
      extractFields: [...extractFields, { key: candidate, path: candidate }],
    });
  }, [extractFields, id, onUpdateNodeData]);

  const handleExtractFieldCommit = useCallback(
    (value: string, element: HTMLInputElement) => {
      const idx = Number(element.dataset.fieldIdx);
      const fieldProp = element.dataset.fieldProp as
        | 'key'
        | 'path'
        | undefined;
      if (!Number.isInteger(idx) || !fieldProp) return;
      onUpdateNodeData(id, {
        extractFields: extractFields.map((item, i) =>
          i === idx ? { ...item, [fieldProp]: value } : item,
        ),
      });
    },
    [extractFields, id, onUpdateNodeData],
  );

  const handleRemoveExtractField = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(e.currentTarget.dataset.fieldIdx);
      if (!Number.isInteger(idx)) return;
      onUpdateNodeData(id, {
        extractFields: extractFields.filter((_, i) => i !== idx),
      });
      if (openExtractPickerIdx === idx) {
        setOpenExtractPickerIdx(null);
      }
    },
    [extractFields, id, onUpdateNodeData, openExtractPickerIdx],
  );

  const handleToggleExtractPicker = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(e.currentTarget.dataset.fieldIdx);
      if (!Number.isInteger(idx)) return;
      setOpenExtractPickerIdx((prev) => (prev === idx ? null : idx));
    },
    [],
  );

  const handleSelectExtractJsonPath = useCallback(
    (selectedPath: string) => {
      if (openExtractPickerIdx === null) return;
      onUpdateNodeData(id, {
        extractFields: extractFields.map((item, i) =>
          i === openExtractPickerIdx ? { ...item, path: selectedPath } : item,
        ),
      });
      setOpenExtractPickerIdx(null);
    },
    [extractFields, id, onUpdateNodeData, openExtractPickerIdx],
  );

  const handleCloseExtractPicker = useCallback(() => {
    setOpenExtractPickerIdx(null);
  }, []);

  const handleChunkCountChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, {
        chunkCount: Math.max(1, Math.floor(Number(e.target.value) || 1)),
      });
    },
    [id, onUpdateNodeData],
  );

  const handleOverlapLinesChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, {
        overlapLines: Math.max(0, Math.floor(Number(e.target.value) || 0)),
      });
    },
    [id, onUpdateNodeData],
  );

  const handleSoftMaxCharsChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      onUpdateNodeData(id, {
        softMaxChars: raw === '' ? 0 : Math.floor(Number(raw) || 0),
      });
    },
    [id, onUpdateNodeData],
  );

  const handleHardMaxCharsChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      onUpdateNodeData(id, {
        hardMaxChars: raw === '' ? 0 : Math.floor(Number(raw) || 0),
      });
    },
    [id, onUpdateNodeData],
  );

  const handleSpeakerSplitMaxCharsChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      onUpdateNodeData(id, {
        maxChars: raw === '' ? 0 : Math.floor(Number(raw) || 0),
      });
    },
    [id, onUpdateNodeData],
  );

  const handleSpeakerSplitMaxCharsBlur = useCallback(() => {
    setMaxCharsBlurred(true);
  }, []);

  const handleSpeakerSplitCsvTemplateCommit = useCallback(
    (nextTemplate: string) => {
      onUpdateNodeData(id, { csvTemplate: nextTemplate });
    },
    [id, onUpdateNodeData],
  );

  const handleJsonToSrtMergeGapsChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, { mergeGaps: e.target.checked });
    },
    [id, onUpdateNodeData],
  );

  const handleProfileChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { profileName: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleExpressionCommit = useCallback(
    (nextExpression: string) => {
      onUpdateNodeData(id, { expression: nextExpression });
    },
    [id, onUpdateNodeData],
  );

  const handleTemplateCommit = useCallback(
    (nextTemplate: string) => {
      onUpdateNodeData(id, { template: nextTemplate });
    },
    [id, onUpdateNodeData],
  );

  const handleVariableNameChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { variableName: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleVariableNameCommit = useCallback(
    (nextName: string) => {
      onUpdateNodeData(id, { variableName: nextName });
    },
    [id, onUpdateNodeData],
  );

  const flowVarMode: 'set' | 'get' = data.mode === 'get' ? 'get' : 'set';
  const flowVarBinding = useMemo<ScenarioVariableBinding>(
    () =>
      data.valueBinding &&
      typeof data.valueBinding === 'object' &&
      !Array.isArray(data.valueBinding)
        ? (data.valueBinding as ScenarioVariableBinding)
        : {},
    [data.valueBinding],
  );

  const handleFlowVarSetMode = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const nextMode = e.currentTarget.dataset.varMode === 'get' ? 'get' : 'set';
      onUpdateNodeData(id, { mode: nextMode });
    },
    [id, onUpdateNodeData],
  );

  const handleFlowVarUnifiedBindingChange = useCallback(
    (_fieldKey: string, nextBinding: UnifiedFieldBinding) => {
      const patch: Partial<FlowBlockNodePayload> = {
        valueBinding: nextBinding,
        inputBindings: {
          ...inputBindings,
          value: nextBinding,
        },
      };
      if (nextBinding.mode === 'file' && nextBinding.value !== undefined) {
        patch.initialValue = String(nextBinding.value);
      }
      onUpdateNodeData(id, patch);
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleFlowVarUnifiedTextCommit = useCallback(
    (_fieldKey: string, nextValue: string) => {
      onUpdateNodeData(id, {
        initialValue: nextValue,
        valueBinding: {
          ...flowVarBinding,
          value: nextValue,
        },
      });
    },
    [flowVarBinding, id, onUpdateNodeData],
  );

  const handleFileReadBindingChange = useCallback(
    (_fieldKey: string, nextBinding: UnifiedFieldBinding) => {
      const nextBindings = { ...inputBindings };
      const patch: Partial<FlowBlockNodePayload> = {};
      if (
        nextBinding.mode === 'string' ||
        nextBinding.mode === 'number' ||
        nextBinding.mode === 'file'
      ) {
        const textVal = String(nextBinding.value ?? '');
        patch.relativePath = textVal;
        if (nextBinding.mode === 'string' && textVal === '') {
          delete nextBindings.path;
        } else {
          nextBindings.path = nextBinding;
        }
      } else {
        nextBindings.path = nextBinding;
      }
      patch.inputBindings = nextBindings;
      onUpdateNodeData(id, patch);
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleFileReadTextCommit = useCallback(
    (_fieldKey: string, nextValue: string) => {
      const nextBindings = { ...inputBindings };
      if (nextValue) {
        nextBindings.path = {
          ...(inputBindings.path || {}),
          mode: inputBindings.path?.mode === 'file' ? 'file' : 'string',
          value: nextValue,
        };
      } else {
        delete nextBindings.path;
      }
      onUpdateNodeData(id, {
        relativePath: nextValue,
        inputBindings: nextBindings,
      });
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleFileReadClear = useCallback(() => {
    const nextBindings = { ...inputBindings };
    delete nextBindings.path;
    onUpdateNodeData(id, {
      relativePath: '',
      inputBindings: nextBindings,
    });
  }, [id, inputBindings, onUpdateNodeData]);

  const handleCapCutDraftNameChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const nextDraft = e.target.value;
      const nextBindings = { ...inputBindings };
      if (nextDraft) {
        nextBindings.draftName = { mode: 'string', value: nextDraft };
      } else {
        delete nextBindings.draftName;
      }
      onUpdateNodeData(id, {
        draftName: nextDraft,
        inputBindings: nextBindings,
      });
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleSrtValidateAutoFixChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, { autoFixFromRef: e.target.checked });
    },
    [id, onUpdateNodeData],
  );

  const handleTimestampPauseChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, { pauseForReview: e.target.checked });
    },
    [id, onUpdateNodeData],
  );

  const handleRefreshCapCutDraftsClick = useCallback(() => {
    onRefreshCapCutDrafts?.();
  }, [onRefreshCapCutDrafts]);

  const handleFileWriteTemplateCommit = useCallback(
    (nextTemplate: string) => {
      const nextBindings = { ...inputBindings };
      if (nextTemplate) {
        nextBindings.path = { mode: 'string', value: nextTemplate };
      } else {
        delete nextBindings.path;
      }
      onUpdateNodeData(id, {
        relativePathTemplate: nextTemplate,
        inputBindings: nextBindings,
      });
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleFileWriteConflictModeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const next = e.target.value;
      onUpdateNodeData(id, {
        conflictMode:
          next === 'skip' || next === 'versioned' ? next : 'overwrite',
      });
    },
    [id, onUpdateNodeData],
  );

  const handleImagePromptTemplateCommit = useCallback(
    (nextPrompt: string) => {
      onUpdateNodeData(id, { promptTemplate: nextPrompt });
    },
    [id, onUpdateNodeData],
  );

  const handleSendPromptInputBindingChange = useCallback(
    (fieldKey: string, nextBinding: UnifiedFieldBinding) => {
      const nextBindings = { ...inputBindings };
      const patch: Partial<FlowBlockNodePayload> = {};
      if (fieldKey === 'conversationUrl') {
        if (
          nextBinding.mode === 'string' ||
          nextBinding.mode === 'number' ||
          nextBinding.mode === 'file'
        ) {
          const textVal = String(nextBinding.value ?? '');
          patch.conversationUrl = textVal;
          if (nextBinding.mode === 'string' && textVal === '') {
            delete nextBindings.conversationUrl;
          } else {
            nextBindings.conversationUrl = nextBinding;
          }
        } else {
          nextBindings.conversationUrl = nextBinding;
        }
      } else if (fieldKey === 'prompt') {
        if (nextBinding.mode === 'string' && String(nextBinding.value ?? '') === '') {
          delete nextBindings.prompt;
        } else {
          nextBindings.prompt = nextBinding;
        }
      }
      patch.inputBindings = nextBindings;
      onUpdateNodeData(id, patch);
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleSendPromptInputTextCommit = useCallback(
    (fieldKey: string, nextValue: string) => {
      const nextBindings = { ...inputBindings };
      const patch: Partial<FlowBlockNodePayload> = {};
      if (fieldKey === 'conversationUrl') {
        patch.conversationUrl = nextValue;
        if (nextValue) {
          nextBindings.conversationUrl = { mode: 'string', value: nextValue };
        } else {
          delete nextBindings.conversationUrl;
        }
      } else if (fieldKey === 'prompt') {
        if (nextValue) {
          nextBindings.prompt = { mode: 'string', value: nextValue };
        } else {
          delete nextBindings.prompt;
        }
      }
      patch.inputBindings = nextBindings;
      onUpdateNodeData(id, patch);
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleSendPromptInputClear = useCallback(
    (fieldKey: string) => {
      const nextBindings = { ...inputBindings };
      delete nextBindings[fieldKey];
      const patch: Partial<FlowBlockNodePayload> = {
        inputBindings: nextBindings,
      };
      if (fieldKey === 'conversationUrl') {
        patch.conversationUrl = '';
      }
      onUpdateNodeData(id, patch);
    },
    [id, inputBindings, onUpdateNodeData],
  );

  const handleImageAspectRatioChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { aspectRatio: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleOpenImagePathClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      const relPath = e.currentTarget.dataset.path;
      if (!relPath) return;
      onOpenProjectPath?.(relPath);
    },
    [onOpenProjectPath],
  );

  const handleNotifyTitleCommit = useCallback(
    (nextTitle: string) => {
      onUpdateNodeData(id, { title: nextTitle });
    },
    [id, onUpdateNodeData],
  );

  const handleNotifyLevelChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { level: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleSessionModeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, {
        sessionMode: e.target.value as 'batch' | 'single' | 'fresh',
      });
    },
    [id, onUpdateNodeData],
  );

  const handleTurnsPerTabChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, {
        turnsPerTab: Math.max(1, Math.min(100, Number(e.target.value) || 3)),
      });
    },
    [id, onUpdateNodeData],
  );

  const handleConcurrencyChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, {
        concurrency: Math.max(1, Math.min(4, Number(e.target.value) || 1)),
      });
    },
    [id, onUpdateNodeData],
  );

  const handleForEachInputFormatChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, {
        inputFormat: e.target.value as 'auto' | 'comma' | 'newline' | 'array',
      });
    },
    [id, onUpdateNodeData],
  );

  const handleNoteCommit = useCallback(
    (nextNoteText: string) => {
      onUpdateNodeData(id, { noteText: nextNoteText });
    },
    [id, onUpdateNodeData],
  );

  const handleOpenHumanReviewClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      onOpenHumanReview?.(id);
    },
    [id, onOpenHumanReview],
  );

  if (type === 'flow.note') {
    return (
      <div className={styles.nodeRoot}>
        <NodeToolbar isVisible={selected} position={Position.Top} offset={10}>
          <div className={styles.nodeToolbarPill}>
            <button
              type="button"
              className={styles.toolbarBtn}
              onClick={handleDuplicate}
              title="Nhân bản ghi chú"
            >
              <Copy size={12} />
            </button>
            <button
              type="button"
              className={`${styles.toolbarBtn} ${styles.toolbarBtnDanger}`}
              onClick={handleDelete}
              title="Xóa ghi chú"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </NodeToolbar>

        <div className={`${styles.blockNote} ${selected ? styles.blockSelected : ''}`}>
          <div className={styles.noteHeader} title={blockIdentityTooltip}>
            <StickyNote size={12} />
            <span>{label}</span>
            {showTypeSubtitle && (
              <span className={styles.noteTypeTag}>{blockMeta.blockLabel}</span>
            )}
          </div>
          <FlowImeTextarea
            className={styles.noteTextarea}
            value={String(data.noteText ?? '')}
            onCommitValue={handleNoteCommit}
            placeholder="Viết ghi chú cho Flow..."
          />
        </div>
      </div>
    );
  }

  const statusTitle = `Trạng thái: ${getStatusLabelVi(status)} • Bấm để mở Inspector`;
  const scenarioSessionTag = useMemo(() => {
    if (type !== 'podcast.scenario') return '';
    if (data.continueChatSession === true) return 'Primary Project';
    const convBinding = inputBindings.conversationKey;
    if (convBinding?.mode === 'ref' && convBinding.nodeId) {
      const srcLabel =
        convBinding.nodeId === '__loop__'
          ? 'Vòng lặp'
          : upstreamNodes.find((u) => u.nodeId === convBinding.nodeId)?.label ||
            convBinding.nodeId;
      return convBinding.path
        ? `Key: ${srcLabel} › ${convBinding.path}`
        : `Key: ${srcLabel}`;
    }
    if (convBinding?.mode === 'variable' && convBinding.variableName) {
      return `Key: vars.${convBinding.variableName}`;
    }
    if (convBinding?.mode === 'string' && String(convBinding.value ?? '').trim()) {
      return `Key: ${String(convBinding.value).trim()}`;
    }
    if (convBinding?.mode === 'datetime') {
      return 'Key: Date/Time';
    }
    if (data.conversationKeyMode === 'variable' && data.conversationKeyVariable) {
      return `Key: vars.${String(data.conversationKeyVariable)}`;
    }
    if (String(data.conversationKey || '').trim()) {
      return `Key: ${String(data.conversationKey).trim()}`;
    }
    return '';
  }, [
    data.continueChatSession,
    data.conversationKey,
    data.conversationKeyMode,
    data.conversationKeyVariable,
    inputBindings.conversationKey,
    type,
    upstreamNodes,
  ]);
  const displayKindLabel =
    displayImageItems.length > 0
      ? `Ảnh (${displayImageItems.length})`
      : displayAudioItems.length > 0
        ? `Audio (${displayAudioItems.length})`
        : typeof displayValue === 'string'
          ? 'Text'
          : 'JSON';

  return (
    <div
      className={`${styles.nodeRoot} ${
        type === 'podcast.scenario' ||
        type === 'podcast.send-prompt' ||
        type === 'podcast.image-generate' ||
        type === 'flow.display' ||
        type === 'flow.variable'
          ? styles.nodeRootWide
          : ''
      }`}
    >
      <NodeToolbar isVisible={selected} position={Position.Top} offset={10}>
        <div className={styles.nodeToolbarPill}>
          <button
            type="button"
            className={`${styles.toolbarBtn} ${trayOpen ? styles.toolbarBtnActive : ''}`}
            onClick={handleToggleTray}
            title="Xem Input / Output của block"
          >
            <PanelBottomOpen size={12} />
            <span>I/O</span>
          </button>
          <span className={styles.toolbarDivider} />
          <button
            type="button"
            className={`${styles.toolbarBtn} ${
              status === 'failed'
                ? styles.toolbarBtnRetry
                : styles.toolbarBtnRunFromHere
            }`}
            onClick={handleRetryClick}
            disabled={
              !hasRuntimeInstance ||
              Boolean(isRunningWorkflow) ||
              isThisNodeRetrying
            }
            title={
              !hasRuntimeInstance
                ? 'Cần chạy Flow ít nhất 1 lần trước khi chạy lại từ block này'
                : status === 'failed'
                  ? 'Chạy lại từ block lỗi này'
                  : isInsideForEachBody
                    ? 'Chạy lại vòng lặp ForEach chứa block này (giữ kết quả các bước trước)'
                    : 'Chạy lại Flow từ block này trở đi (giữ kết quả các bước trước)'
            }
          >
            <RotateCw size={12} />
            <span>
              {isThisNodeRetrying
                ? 'Đang chạy...'
                : status === 'failed'
                  ? 'Retry'
                  : 'Chạy từ đây'}
            </span>
          </button>
          <span className={styles.toolbarDivider} />
          <button
            type="button"
            className={styles.toolbarBtn}
            onClick={handleDuplicate}
            title="Nhân bản block"
          >
            <Copy size={12} />
          </button>
          <button
            type="button"
            className={`${styles.toolbarBtn} ${styles.toolbarBtnDanger}`}
            onClick={handleDelete}
            title="Xóa block"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </NodeToolbar>

      <div
        ref={blockRef}
        className={`${styles.block} ${type === 'flow.start' ? styles.blockStart : ''} ${
          selected ? styles.blockSelected : ''
        } ${stateClass}`}
      >
        <button
          type="button"
          onClick={handleStatusPillClick}
          className={`${styles.statusStrip} ${getStripStatusClass(status)} nodrag`}
          title={statusTitle}
          aria-label={statusTitle}
        />

        <div className={styles.header}>
          <div className={styles.titleGroup} title={blockIdentityTooltip}>
            <span
              className={`${styles.iconBox} ${
                ICON_TONE_CLASS_BY_TONE[blockMeta.visualTone]
              }`}
            >
              <BlockTypeIcon type={type} size={12} />
            </span>
            <div className={styles.titleStack}>
              <span className={styles.title} title={label}>
                {label}
              </span>
              {showTypeSubtitle && (
                <span className={styles.typeSubtitle}>{blockMeta.blockLabel}</span>
              )}
            </div>
          </div>
        </div>

        {status === 'failed' && (
          <div className={`${styles.errorBanner} nodrag`}>
            <button
              type="button"
              className={styles.errorBannerBtn}
              onClick={handleStatusPillClick}
              title={data.runtimeError?.message || data.runtimeMessage || 'Xem chi tiết lỗi'}
            >
              <AlertCircle size={12} className={styles.errorBannerIcon} />
              <span className={styles.errorBannerText}>
                {data.runtimeError?.message || data.runtimeMessage || 'Thực thi thất bại'}
              </span>
            </button>
            <button
              type="button"
              className={styles.cardRetryBtn}
              onClick={handleRetryClick}
              disabled={Boolean(isRunningWorkflow) || isThisNodeRetrying}
              title="Chạy lại từ block lỗi này"
            >
              <RotateCw size={10} />
              <span>{isThisNodeRetrying ? 'Đang chạy...' : 'Retry'}</span>
            </button>
          </div>
        )}

        {nodeCompileIssues.length > 0 && status !== 'failed' && (
          <div className={`${styles.compileWarnBanner} nodrag`}>
            <button
              type="button"
              className={styles.compileWarnBtn}
              onClick={handleCompileWarnClick}
              title={compileWarnTooltip}
            >
              <AlertTriangle size={12} className={styles.compileWarnIcon} />
              <span className={styles.compileWarnText}>{compileWarnSummary}</span>
            </button>
          </div>
        )}

        {status === 'running' && data.runtimeMessage && (
          <div className={styles.runningBanner} title={data.runtimeMessage}>
            {data.runtimeMessage}
          </div>
        )}

        {/* Inline Controls per Block Type */}
        {type === 'flow.start' && (
          <div className={styles.startVarsList}>
            {startVarEntries.map(([varKey, varVal]) => (
              <div key={varKey} className={styles.startVarRow}>
                <div className={`${styles.startVarBox} nodrag`}>
                  <input
                    type="text"
                    className={`${styles.startVarKey} nokey`}
                    defaultValue={varKey}
                    data-var-key={varKey}
                    onBlur={handleStartVarKeyChange}
                    title="Tên biến đầu vào"
                  />
                  <span className={styles.startVarSep}>=</span>
                  <FlowImeTextarea
                    rows={1}
                    className={styles.startVarVal}
                    value={String(varVal ?? '')}
                    data-var-key={varKey}
                    onCommitValue={handleStartVarValCommit}
                    placeholder="Giá trị (hỗ trợ nhiều dòng)..."
                  />
                  <button
                    type="button"
                    className={styles.startVarRemove}
                    data-var-key={varKey}
                    onClick={handleRemoveStartVar}
                    title="Xóa biến"
                  >
                    <X size={11} />
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              className={`${styles.addVarBtn} nodrag`}
              onClick={handleAddStartVariable}
            >
              <Plus size={11} />
              <span>Add input</span>
            </button>
          </div>
        )}

        {type === 'podcast.scenario' && (
          <>
            <div className={`${styles.inlineBody} nodrag`}>
              <SearchableSelect
                value={String(data.scenarioId || '')}
                options={scenarioSelectOptions}
                placeholder="Chọn hoặc gõ tên kịch bản..."
                emptyText="Không tìm thấy kịch bản nào khớp."
                ariaLabel="Chọn kịch bản"
                onChange={handleScenarioChange}
              />
              {scenarioOutputConfig.outputMode === 'json' && (
                <div className={styles.scenarioTagsRow}>
                  <span className={styles.scenarioModeTag}>
                    Output: JSON
                    {scenarioOutputConfig.outputSchemaText.trim()
                      ? ' · Schema'
                      : ''}
                  </span>
                </div>
              )}
            </div>

            {scenarioVariables.length > 0 && (
              <div className={styles.varsSection}>
                <button
                  type="button"
                  aria-expanded={varsExpanded}
                  className={`${styles.varsHeaderBtn} nodrag`}
                  onClick={handleToggleVars}
                >
                  <span className={styles.varsHeaderLeft}>
                    {varsExpanded ? (
                      <ChevronUp size={12} />
                    ) : (
                      <ChevronDown size={12} />
                    )}
                    <span>Variables ({scenarioVariables.length})</span>
                  </span>
                </button>

                <div
                  className={`${styles.varsList} ${
                    !varsExpanded ? styles.varsListCollapsed : ''
                  }`}
                >
                  {scenarioVariables.map((variable) => {
                    const binding = variableBindings[variable.name] || {};
                    const hasOptions = variable.options.length > 0;
                    const currentValue = hasOptions
                      ? String(
                          scenarioValues[variable.name] ??
                            variable.options[0] ??
                            '',
                        )
                      : String(scenarioValues[variable.name] ?? '');

                    return (
                      <div key={variable.name} className={styles.varRow}>
                        <span className={styles.varName} title={variable.name}>
                          {variable.name}
                        </span>
                        <div className={`${styles.varSplitBox} nodrag`}>
                          <UnifiedFieldPicker
                            fieldKey={variable.name}
                            binding={binding}
                            textValue={currentValue}
                            options={hasOptions ? variable.options : undefined}
                            flowVariables={availableFlowVariables}
                            upstreamNodes={upstreamNodes}
                            placeholder="Nhập giá trị hoặc bấm Aa..."
                            onChangeBinding={handleScenarioVarBindingChange}
                            onChangeTextValue={handleScenarioVarTextCommitValue}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className={styles.varsSection}>
              <button
                type="button"
                aria-expanded={convKeyExpanded}
                className={`${styles.varsHeaderBtn} nodrag`}
                onClick={handleToggleConvKey}
              >
                <span className={styles.varsHeaderLeft}>
                  {convKeyExpanded ? (
                    <ChevronUp size={12} />
                  ) : (
                    <ChevronDown size={12} />
                  )}
                  <span>Conversation Key</span>
                </span>
                {!convKeyExpanded && scenarioSessionTag && (
                  <span
                    className={styles.convKeyCollapsedBadge}
                    title={scenarioSessionTag}
                  >
                    {scenarioSessionTag}
                  </span>
                )}
              </button>

              <div
                className={`${styles.varsList} ${
                  !convKeyExpanded ? styles.varsListCollapsed : ''
                }`}
              >
                <label className={`${styles.convKeyPrimaryRow} nodrag`}>
                  <input
                    type="checkbox"
                    checked={data.continueChatSession === true}
                    onChange={handleScenarioContinueChatChange}
                  />
                  <span>Dùng Primary Conversation</span>
                </label>

                {data.continueChatSession !== true && (() => {
                  const scenarioConvKeyBinding: UnifiedFieldBinding | undefined =
                    !inputBindings.conversationKey &&
                    data.conversationKeyMode === 'variable' &&
                    data.conversationKeyVariable
                      ? {
                          mode: 'variable',
                          variableName: String(data.conversationKeyVariable),
                        }
                      : inputBindings.conversationKey;

                  return (
                    <div className={styles.varRow}>
                      <div className={`${styles.varSplitBox} nodrag`}>
                        <UnifiedFieldPicker
                          fieldKey="conversationKey"
                          binding={scenarioConvKeyBinding}
                          textValue={String(data.conversationKey || '')}
                          flowVariables={availableFlowVariables}
                          upstreamNodes={upstreamNodes}
                          hasWiredIn={false}
                          placeholder="Để trống = phiên mới (hoặc bấm Aa → Select)..."
                          onChangeBinding={handleScenarioConvKeyBindingChange}
                          onChangeTextValue={handleScenarioConvKeyTextCommit}
                          onClearBinding={handleScenarioConvKeyClear}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </>
        )}

        {type === 'podcast.send-prompt' && (() => {
          const convUrlBinding = inputBindings.conversationUrl;
          const hasDynamicUrlBinding = isDynamicInputBinding(convUrlBinding);
          const hasWiredImage =
            connectedHandles.includes('image') ||
            Boolean(inputBindings.image?.nodeId || inputBindings.image?.path);
          const staticUrl = hasDynamicUrlBinding
            ? ''
            : String(convUrlBinding?.value ?? data.conversationUrl ?? '').trim();
          const staticRefs = Array.isArray(data.referenceImages)
            ? (data.referenceImages as string[])
            : [];
          const boundStaticImage = !isDynamicInputBinding(inputBindings.image)
            ? String(inputBindings.image?.value ?? '').trim()
            : '';
          const allStaticRefs =
            boundStaticImage && !staticRefs.includes(boundStaticImage)
              ? [...staticRefs, boundStaticImage]
              : staticRefs;
          const sessionTag = hasDynamicUrlBinding
            ? `Session: ${formatDynamicBindingSummary(convUrlBinding, upstreamNodes)}`
            : connectedHandles.includes('conversationUrl')
              ? 'Tiếp tục (cổng URL)'
              : staticUrl
                ? 'Tiếp tục URL'
                : 'Hội thoại mới';

          return (
            <div className={`${styles.inlineBody} nodrag`}>
              <div className={styles.scenarioTagsRow}>
                <span className={styles.scenarioSessionTag}>{sessionTag}</span>
                {data.outputMode === 'json' && (
                  <span className={styles.scenarioModeTag}>
                    Output: JSON
                    {String(data.outputSchemaText || '').trim() ? ' · Schema' : ''}
                  </span>
                )}
                {(hasWiredImage || allStaticRefs.length > 0) && (
                  <span className={styles.scenarioSessionTag}>
                    {hasWiredImage
                      ? allStaticRefs.length > 0
                        ? `+ ${allStaticRefs.length} ảnh & cổng`
                        : '+ cổng image'
                      : `${allStaticRefs.length} ảnh`}
                  </span>
                )}
              </div>

              <UnifiedFieldPicker
                fieldKey="prompt"
                binding={inputBindings.prompt}
                flowVariables={availableFlowVariables}
                upstreamNodes={upstreamNodes}
                hasWiredIn={false}
                placeholder="Prompt / Nội dung (hoặc bấm Aa → Select...)"
                multiline
                onChangeBinding={handleSendPromptInputBindingChange}
                onChangeTextValue={handleSendPromptInputTextCommit}
                onClearBinding={handleSendPromptInputClear}
              />

              <UnifiedFieldPicker
                fieldKey="conversationUrl"
                binding={convUrlBinding}
                textValue={staticUrl}
                flowVariables={availableFlowVariables}
                upstreamNodes={upstreamNodes}
                hasWiredIn={false}
                placeholder="Conversation URL (trống = cuộc trò chuyện mới)"
                onChangeBinding={handleSendPromptInputBindingChange}
                onChangeTextValue={handleSendPromptInputTextCommit}
                onClearBinding={handleSendPromptInputClear}
              />

              {(() => {
                const templateVars = extractScenarioConfigurableVariables({
                  prompt: String(data.promptTemplate ?? ''),
                }).filter(
                  (item) =>
                    !['prompt', 'data', 'item', 'index', 'zeroIndex', 'input', 'outputs', 'vars'].includes(item.name) &&
                    !item.name.startsWith('vars.') &&
                    !item.name.startsWith('outputs.') &&
                    !item.name.startsWith('input.'),
                );
                if (templateVars.length === 0) return null;
                return (
                  <div className={styles.varsSection}>
                    <button
                      type="button"
                      aria-expanded={varsExpanded}
                      className={`${styles.varsHeaderBtn} nodrag`}
                      onClick={handleToggleVars}
                    >
                      <span className={styles.varsHeaderLeft}>
                        {varsExpanded ? (
                          <ChevronUp size={12} />
                        ) : (
                          <ChevronDown size={12} />
                        )}
                        <span>Variables ({templateVars.length})</span>
                      </span>
                    </button>

                    <div
                      className={`${styles.varsList} ${
                        !varsExpanded ? styles.varsListCollapsed : ''
                      }`}
                    >
                      {templateVars.map((variable) => {
                        const binding = variableBindings[variable.name] || {};
                        const hasOptions = variable.options.length > 0;
                        const currentValue = hasOptions
                          ? String(
                              scenarioValues[variable.name] ??
                                variable.options[0] ??
                                '',
                            )
                          : String(scenarioValues[variable.name] ?? '');

                        return (
                          <div key={variable.name} className={styles.varRow}>
                            <span className={styles.varName} title={variable.name}>
                              {variable.name}
                            </span>
                            <div className={`${styles.varSplitBox} nodrag`}>
                              <UnifiedFieldPicker
                                fieldKey={variable.name}
                                binding={binding}
                                textValue={currentValue}
                                options={hasOptions ? variable.options : undefined}
                                flowVariables={availableFlowVariables}
                                upstreamNodes={upstreamNodes}
                                placeholder="Nhập giá trị hoặc bấm Aa..."
                                onChangeBinding={handleScenarioVarBindingChange}
                                onChangeTextValue={handleScenarioVarTextCommitValue}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          );
        })()}

        {type === 'flow.json-extract' && (
          <div className={`${styles.extractSection} nodrag`}>
            {extractFields.map((field, idx) => {
              const sample = upstreamSamples.data;
              return (
                <React.Fragment key={`extract-${idx}`}>
                  <div className={styles.extractRow}>
                    <FlowImeInput
                      type="text"
                      className={styles.extractKeyInput}
                      data-field-idx={idx}
                      data-field-prop="key"
                      value={field.key}
                      onCommitValue={handleExtractFieldCommit}
                      transformOnBlur={sanitizeExtractFieldKey}
                      placeholder="key"
                      title="Tên cổng Output"
                    />
                    <div className={styles.varControlBox}>
                      <span className={styles.varTypeTag}>{'{}'}</span>
                      <FlowImeInput
                        type="text"
                        className={styles.varInput}
                        data-field-idx={idx}
                        data-field-prop="path"
                        value={field.path}
                        onCommitValue={handleExtractFieldCommit}
                        placeholder="JSON path..."
                      />
                    </div>
                    <button
                      type="button"
                      className={styles.varPickerBtn}
                      data-field-idx={idx}
                      onClick={handleToggleExtractPicker}
                      title="Chọn từ cây JSON"
                    >
                      <ChevronDown size={11} />
                    </button>
                    <button
                      type="button"
                      className={styles.startVarRemove}
                      data-field-idx={idx}
                      onClick={handleRemoveExtractField}
                      title="Xóa trường"
                    >
                      <X size={11} />
                    </button>
                  </div>
                  {openExtractPickerIdx === idx && (
                    <div className={styles.varPickerPopover}>
                      <JsonTreePicker
                        data={sample?.value ?? null}
                        origin={sample?.origin ?? null}
                        sourceLabel={sample?.sourceLabel}
                        selectedPath={field.path}
                        onSelectPath={handleSelectExtractJsonPath}
                        onClose={handleCloseExtractPicker}
                      />
                    </div>
                  )}
                </React.Fragment>
              );
            })}
            <button
              type="button"
              className={`${styles.addVarBtn} nodrag`}
              onClick={handleAddExtractField}
            >
              <Plus size={11} />
              <span>Add field</span>
            </button>
          </div>
        )}

        {type === 'podcast.chat-session' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <select
              className={styles.inlineControl}
              value={String(data.sessionMode || 'batch')}
              onChange={handleSessionModeChange}
              aria-label="Chế độ Chat Session"
            >
              <option value="batch">Gom N lượt / 1 Tab</option>
              <option value="single">1 Tab dùng suốt phiên</option>
              <option value="fresh">Mỗi lượt 1 Tab mới</option>
            </select>
            {(data.sessionMode || 'batch') === 'batch' && (
              <div className={styles.inlineRow}>
                <span className={styles.inlineFieldLabel}>Lượt / Tab</span>
                <input
                  type="number"
                  className={`${styles.inlineNumber} nokey`}
                  value={Number(data.turnsPerTab ?? 3)}
                  onChange={handleTurnsPerTabChange}
                  min={1}
                  max={100}
                />
              </div>
            )}
          </div>
        )}

        {type === 'podcast.script-split' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <div className={styles.inlineRow}>
              <span className={styles.inlineFieldLabel}>Chunks</span>
              <input
                type="number"
                className={`${styles.inlineNumber} nokey`}
                value={Math.max(1, Number(data.chunkCount || 5))}
                onChange={handleChunkCountChange}
                min={1}
              />
              <span className={styles.inlineFieldLabel}>Overlap</span>
              <input
                type="number"
                className={`${styles.inlineNumber} nokey`}
                value={Math.max(0, Number(data.overlapLines ?? 0))}
                onChange={handleOverlapLinesChange}
                min={0}
              />
            </div>
          </div>
        )}

        {type === 'podcast.subtitle-merge' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <div className={styles.inlineRow}>
              <span className={styles.inlineFieldLabel}>Soft</span>
              <input
                type="number"
                className={`${styles.inlineNumber} nokey`}
                value={data.softMaxChars === 0 ? '' : Number(data.softMaxChars ?? 17)}
                onChange={handleSoftMaxCharsChange}
                min={1}
                aria-label="Soft Limit"
              />
              <span className={styles.inlineFieldLabel}>Hard</span>
              <input
                type="number"
                className={`${styles.inlineNumber} nokey`}
                value={data.hardMaxChars === 0 ? '' : Number(data.hardMaxChars ?? 20)}
                onChange={handleHardMaxCharsChange}
                min={1}
                aria-label="Hard Limit"
              />
            </div>
          </div>
        )}

        {type === 'podcast.json-to-srt' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <label
              htmlFor={`${fieldIdPrefix}-merge-gaps`}
              className={styles.inlineCheckboxRow}
            >
              <input
                id={`${fieldIdPrefix}-merge-gaps`}
                type="checkbox"
                className={styles.inlineCheckbox}
                checked={data.mergeGaps !== false}
                onChange={handleJsonToSrtMergeGapsChange}
              />
              <span>Nối liền thời gian (Merge gaps)</span>
            </label>
          </div>
        )}

        {type === 'podcast.capcut-parser' && (() => {
          const draftBinding = inputBindings.draftName;
          const isDynamicDraft = isDynamicInputBinding(draftBinding);
          const currentDraftVal = isDynamicDraft
            ? ''
            : draftBinding?.value !== undefined && draftBinding?.value !== null
              ? String(draftBinding.value)
              : String(data.draftName || '');
          return (
            <div className={`${styles.inlineBody} nodrag`}>
              {isDynamicDraft ? (
                <div className={styles.imageWiredPromptPill}>
                  <Link2 size={10} />
                  <span>
                    {formatDynamicBindingSummary(draftBinding, upstreamNodes)}
                  </span>
                </div>
              ) : (
                <div className={styles.inlineRow}>
                  <select
                    className={styles.inlineControl}
                    value={currentDraftVal}
                    onChange={handleCapCutDraftNameChange}
                    aria-label="Chọn dự án CapCut"
                  >
                    <option value="">
                      {capcutDirectoryExists
                        ? '-- Chọn dự án CapCut --'
                        : '-- Chưa thấy thư mục CapCut --'}
                    </option>
                    {Boolean(currentDraftVal) &&
                      !capcutDrafts.some(
                        (draft) => draft.name === currentDraftVal,
                      ) && (
                        <option value={currentDraftVal}>
                          {currentDraftVal} (chưa tìm thấy)
                        </option>
                      )}
                    {capcutDrafts.map((draft) => (
                      <option key={draft.name} value={draft.name}>
                        {formatCapCutDraftOptionLabel(draft)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={styles.varPickerBtn}
                    onClick={handleRefreshCapCutDraftsClick}
                    title="Làm mới danh sách dự án CapCut"
                  >
                    <RefreshCw size={11} />
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {type === 'podcast.srt-validate' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <label
              htmlFor={`${fieldIdPrefix}-srt-auto-fix`}
              className={styles.inlineCheckboxRow}
            >
              <input
                id={`${fieldIdPrefix}-srt-auto-fix`}
                type="checkbox"
                className={styles.inlineCheckbox}
                checked={Boolean(data.autoFixFromRef)}
                onChange={handleSrtValidateAutoFixChange}
              />
              <span>Auto-fix timeline theo SRT gốc</span>
            </label>
            {data.runtimeSrtSummary && data.runtimeSrtSummary.total > 0 && (
              <div className={styles.srtSummaryBar}>
                <span
                  className={
                    data.runtimeSrtSummary.invalidCount === 0
                      ? `${styles.srtSummaryBadge} ${styles.srtSummaryBadgeOk}`
                      : `${styles.srtSummaryBadge} ${styles.srtSummaryBadgeWarn}`
                  }
                >
                  {data.runtimeSrtSummary.invalidCount === 0
                    ? `✓ ${data.runtimeSrtSummary.validCount}/${data.runtimeSrtSummary.total} hợp lệ`
                    : `⚠ ${data.runtimeSrtSummary.totalErrors} lỗi (${data.runtimeSrtSummary.invalidCount}/${data.runtimeSrtSummary.total} mục)`}
                </span>
                <button
                  type="button"
                  className={styles.srtInspectBtn}
                  onClick={handleStatusPillClick}
                >
                  Xem & Fix
                </button>
              </div>
            )}
          </div>
        )}

        {type === 'podcast.timestamp-review' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <label
              htmlFor={`${fieldIdPrefix}-ts-pause`}
              className={styles.inlineCheckboxRow}
            >
              <input
                id={`${fieldIdPrefix}-ts-pause`}
                type="checkbox"
                className={styles.inlineCheckbox}
                checked={data.pauseForReview !== false}
                onChange={handleTimestampPauseChange}
              />
              <span>Tạm dừng chờ review</span>
            </label>
            {data.runtimeTimestampSummary && data.runtimeTimestampSummary.total > 0 && (
              <div className={styles.srtSummaryBar}>
                <span
                  className={
                    data.runtimeTimestampSummary.issueCount === 0
                      ? `${styles.srtSummaryBadge} ${styles.srtSummaryBadgeOk}`
                      : `${styles.srtSummaryBadge} ${styles.srtSummaryBadgeWarn}`
                  }
                >
                  {data.runtimeTimestampSummary.issueCount === 0
                    ? `✓ ${data.runtimeTimestampSummary.reviewedCount}/${data.runtimeTimestampSummary.total} mốc`
                    : `⚠ ${data.runtimeTimestampSummary.issueCount} sai / ${data.runtimeTimestampSummary.total} mốc`}
                </span>
                <button
                  type="button"
                  className={styles.srtInspectBtn}
                  onClick={handleStatusPillClick}
                >
                  Nghe & Review
                </button>
              </div>
            )}
          </div>
        )}

        {type === 'podcast.tts-chunk' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <select
              className={styles.inlineControl}
              value={String(data.profileName || '')}
              onChange={handleProfileChange}
              aria-label="Chọn Speech Profile"
            >
              <option value="">Profile mặc định</option>
              {profileNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        )}

        {type === 'podcast.image-generate' && (() => {
          const staticRefs = Array.isArray(data.referenceImages)
            ? (data.referenceImages as string[])
            : [];
          const boundStaticImage = !isDynamicInputBinding(inputBindings.image)
            ? String(inputBindings.image?.value ?? '').trim()
            : '';
          const allStaticRefs =
            boundStaticImage && !staticRefs.includes(boundStaticImage)
              ? [...staticRefs, boundStaticImage]
              : staticRefs;
          const hasWiredImage =
            connectedHandles.includes('image') ||
            Boolean(inputBindings.image?.nodeId || inputBindings.image?.path);
          const hasWiredPrompt =
            connectedHandles.includes('prompt') ||
            Boolean(inputBindings.prompt?.nodeId || inputBindings.prompt?.path);
          const convKeyBinding = inputBindings.conversationKey;
          const hasDynamicConvKey = isDynamicInputBinding(convKeyBinding);
          const staticConvKeyVal = String(
            convKeyBinding?.value ?? data.conversationKey ?? '',
          ).trim();
          const hasWiredConvKey =
            connectedHandles.includes('conversationKey') ||
            hasDynamicConvKey ||
            Boolean(staticConvKeyVal);
          const promptTemplateVal = String(data.promptTemplate ?? '');
          const showPromptTextarea =
            !hasWiredPrompt || promptTemplateVal.trim().length > 0;
          const modeBadgeText =
            allStaticRefs.length > 0 || hasWiredImage ? 'Edit' : 'Generate';
          const ratioLabel = String(data.aspectRatio || '16:9');
          const formatLabel = String(data.outputFormat || 'png').toUpperCase();
          const selectedModelVal = String(data.model || '').trim();
          const shortModelLabel = selectedModelVal
            ? selectedModelVal.split('/').pop() || selectedModelVal
            : '';
          const refSummaryLabel =
            allStaticRefs.length === 1
              ? `Ref: ${allStaticRefs[0].split(/[\\/]/).pop() || allStaticRefs[0]}`
              : allStaticRefs.length > 1
                ? `Ref: ${allStaticRefs.length} ảnh`
                : '';

          return (
            <div className={`${styles.inlineBody} nodrag`}>
              <div className={styles.scenarioTagsRow}>
                <span className={styles.imageModeTag}>{modeBadgeText}</span>
                <span className={styles.scenarioModeTag}>
                  {ratioLabel} · {formatLabel}
                </span>
                {refSummaryLabel && (
                  <span
                    className={styles.scenarioSessionTag}
                    title={allStaticRefs.join(', ')}
                  >
                    {refSummaryLabel}
                  </span>
                )}
                {hasWiredImage && (
                  <span className={styles.scenarioSessionTag}>+ cổng image</span>
                )}
                {hasWiredConvKey && (
                  <span className={styles.scenarioSessionTag}>
                    {hasDynamicConvKey
                      ? `+ phiên (${formatDynamicBindingSummary(convKeyBinding, upstreamNodes)})`
                      : staticConvKeyVal
                        ? `Key: ${staticConvKeyVal}`
                        : '+ phiên chat'}
                  </span>
                )}
                {shortModelLabel && (
                  <span
                    className={styles.scenarioSessionTag}
                    title={selectedModelVal}
                  >
                    {shortModelLabel}
                  </span>
                )}
              </div>

              {showPromptTextarea ? (
                <FlowImeTextarea
                  rows={2}
                  className={styles.inlineTextarea}
                  value={promptTemplateVal}
                  onCommitValue={handleImagePromptTemplateCommit}
                  placeholder={
                    hasWiredPrompt
                      ? 'Template (để trống dùng cổng prompt, hoặc {{prompt}})'
                      : 'Nhập prompt tạo ảnh (hỗ trợ {{item}}, {{vars.*}})...'
                  }
                  aria-label="Prompt hoặc Template tạo ảnh"
                />
              ) : (
                <div className={styles.imageWiredPromptPill}>
                  <Link2 size={10} />
                  <span>Dùng prompt từ dây nối</span>
                </div>
              )}

              <div className={styles.inlineRow}>
                <span className={styles.inlineFieldLabel}>Tỉ lệ</span>
                <select
                  className={styles.inlineControl}
                  value={ratioLabel}
                  onChange={handleImageAspectRatioChange}
                  aria-label="Tỉ lệ khung hình"
                >
                  <option value="auto">Auto</option>
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4</option>
                </select>
                <button
                  type="button"
                  className={styles.inspectInlineBtn}
                  onClick={handleStatusPillClick}
                  title="Mở Inspector để chỉnh Model, Đường dẫn, Định dạng và Ảnh tham chiếu"
                >
                  <SlidersHorizontal size={11} />
                  <span>Inspector</span>
                </button>
              </div>

              {cardGeneratedImage && (
                <div className={styles.cardImagePreviewBox}>
                  <button
                    type="button"
                    className={styles.cardImageThumbBtn}
                    data-path={cardGeneratedImage.relativePath}
                    onClick={handleOpenImagePathClick}
                    title={`Mở ${cardGeneratedImage.relativePath}`}
                  >
                    <img
                      className={styles.cardImageThumb}
                      src={buildProjectMediaUrl(
                        cardGeneratedImage.relativePath,
                        `${cardGeneratedImage.version ?? ''}-${cardGeneratedImage.sizeBytes ?? ''}`,
                      )}
                      alt={cardGeneratedImage.fileName}
                    />
                  </button>
                  <div className={styles.cardImageCaption}>
                    <span
                      className={styles.cardImageName}
                      title={cardGeneratedImage.relativePath}
                    >
                      {cardGeneratedImage.fileName}
                    </span>
                    <span className={styles.cardImageMeta}>
                      {formatImageMetaLine(cardGeneratedImage)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {type === 'flow.for-each' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <div className={styles.inlineRow}>
              <span className={styles.inlineFieldLabel}>Đầu vào</span>
              <select
                className={styles.inlineControl}
                value={String(data.inputFormat || 'auto')}
                onChange={handleForEachInputFormatChange}
                aria-label="Cách đọc đầu vào ForEach"
              >
                <option value="auto">Tự động (Array / dấu ,)</option>
                <option value="comma">Tách dấu phẩy (,)</option>
                <option value="newline">Mỗi dòng 1 mục</option>
                <option value="array">Chỉ Array</option>
              </select>
            </div>
            <div className={styles.inlineRow}>
              <span className={styles.inlineFieldLabel}>Song song</span>
              <select
                className={styles.inlineControl}
                value={Math.max(1, Math.min(4, Number(data.concurrency || 1)))}
                onChange={handleConcurrencyChange}
              >
                <option value={1}>1 (Tuần tự)</option>
                <option value={2}>2 (2 luồng)</option>
                <option value={3}>3 (3 luồng)</option>
                <option value={4}>4 (4 luồng)</option>
              </select>
            </div>
          </div>
        )}

        {(type === 'flow.evaluate' || type === 'flow.condition') && (() => {
          const expr = String(data.expression || '');
          const check = validateCodeSyntax(expr, 'js-expression', {
            allowEmpty: true,
          });
          return (
            <div className={`${styles.inlineBody} nodrag`}>
              <FlowImeInput
                type="text"
                className={`${styles.inlineControl} ${styles.inlineControlMono} ${
                  !check.valid ? styles.inlineControlError : ''
                }`}
                value={expr}
                onCommitValue={handleExpressionCommit}
                placeholder={type === 'flow.condition' ? 'Boolean(data)' : 'data'}
                spellCheck={false}
                title={check.error || undefined}
              />
              {!check.valid && check.error && (
                <div className={styles.inlineSyntaxError}>{check.error}</div>
              )}
            </div>
          );
        })()}

        {type === 'flow.template' && (() => {
          const tpl = String(data.template || '');
          const check = validateCodeSyntax(tpl, 'template', {
            allowEmpty: true,
          });
          return (
            <div className={`${styles.inlineBody} nodrag`}>
              <FlowImeInput
                type="text"
                className={`${styles.inlineControl} ${styles.inlineControlMono} ${
                  !check.valid ? styles.inlineControlError : ''
                }`}
                value={tpl}
                onCommitValue={handleTemplateCommit}
                placeholder="{{data}}"
                spellCheck={false}
                title={check.error || undefined}
              />
              {!check.valid && check.error && (
                <div className={styles.inlineSyntaxError}>{check.error}</div>
              )}
            </div>
          );
        })()}

        {type === 'flow.variable' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <div className={styles.inlineRow}>
              <div className={styles.varModeSwitch} role="group" aria-label="Chế độ biến">
                <button
                  type="button"
                  data-var-mode="set"
                  onClick={handleFlowVarSetMode}
                  className={`${styles.varModeBtn} ${
                    flowVarMode === 'set' ? styles.varModeBtnActive : ''
                  }`}
                >
                  Set
                </button>
                <button
                  type="button"
                  data-var-mode="get"
                  onClick={handleFlowVarSetMode}
                  className={`${styles.varModeBtn} ${
                    flowVarMode === 'get' ? styles.varModeBtnActive : ''
                  }`}
                >
                  Get
                </button>
              </div>

              {flowVarMode === 'get' ? (
                <select
                  className={`${styles.inlineControl} ${styles.inlineControlMono}`}
                  value={String(data.variableName || '')}
                  onChange={handleVariableNameChange}
                  aria-label="Chọn biến cần đọc"
                >
                  <option value="">-- Chọn biến Flow --</option>
                  {Boolean(data.variableName) &&
                    !availableFlowVariables.includes(String(data.variableName)) && (
                      <option value={String(data.variableName)}>
                        {String(data.variableName)} (chưa khai báo)
                      </option>
                    )}
                  {availableFlowVariables.map((flowVar) => (
                    <option key={flowVar} value={flowVar}>
                      vars.{flowVar}
                    </option>
                  ))}
                </select>
              ) : (
                <FlowImeInput
                  type="text"
                  className={`${styles.inlineControl} ${styles.inlineControlMono}`}
                  value={String(data.variableName || '')}
                  onCommitValue={handleVariableNameCommit}
                  placeholder="Tên biến (vd: script)..."
                />
              )}
            </div>

            {flowVarMode === 'set' && (
              <UnifiedFieldPicker
                fieldKey="value"
                binding={flowVarBinding}
                textValue={String(data.initialValue ?? '')}
                flowVariables={availableFlowVariables}
                upstreamNodes={upstreamNodes}
                placeholder="Nhập giá trị hoặc bấm Aa..."
                onChangeBinding={handleFlowVarUnifiedBindingChange}
                onChangeTextValue={handleFlowVarUnifiedTextCommit}
              />
            )}
          </div>
        )}

        {type === 'flow.file-read' && (() => {
          const pathBinding = inputBindings.path;
          const isDynamicPath = isDynamicInputBinding(pathBinding);
          const currentReadVal = isDynamicPath
            ? ''
            : pathBinding?.value !== undefined && pathBinding?.value !== null
              ? String(pathBinding.value)
              : String(data.relativePath || '');
          return (
            <div className={`${styles.inlineBody} nodrag`}>
              <UnifiedFieldPicker
                fieldKey="path"
                binding={pathBinding}
                textValue={currentReadVal}
                fileKind="text"
                flowVariables={availableFlowVariables}
                upstreamNodes={upstreamNodes}
                hasWiredIn={false}
                placeholder="Chọn tệp hoặc dán đường dẫn..."
                onChangeBinding={handleFileReadBindingChange}
                onChangeTextValue={handleFileReadTextCommit}
                onClearBinding={handleFileReadClear}
              />
            </div>
          );
        })()}

        {type === 'flow.file-write' && (() => {
          const pathBinding = inputBindings.path;
          const isDynamicPath = isDynamicInputBinding(pathBinding);
          const currentWriteTemplate = isDynamicPath
            ? ''
            : pathBinding?.value !== undefined && pathBinding?.value !== null
              ? String(pathBinding.value)
              : String(data.relativePathTemplate ?? 'subtitles/{{item}}.srt');
          return (
            <div className={`${styles.inlineBody} nodrag`}>
              {isDynamicPath ? (
                <div className={styles.imageWiredPromptPill}>
                  <Link2 size={10} />
                  <span>
                    {formatDynamicBindingSummary(pathBinding, upstreamNodes)}
                  </span>
                </div>
              ) : (
                <FlowImeInput
                  type="text"
                  className={`${styles.inlineControl} ${styles.inlineControlMono}`}
                  value={currentWriteTemplate}
                  onCommitValue={handleFileWriteTemplateCommit}
                  placeholder="subtitles/{{item}}.srt"
                />
              )}
              <div className={styles.inlineRow}>
                <span className={styles.inlineFieldLabel}>Nếu đã có</span>
                <select
                  className={styles.inlineControl}
                  value={String(data.conflictMode || 'overwrite')}
                  onChange={handleFileWriteConflictModeChange}
                  aria-label="Chế độ khi tệp đã tồn tại"
                >
                  <option value="overwrite">Ghi đè</option>
                  <option value="versioned">Tạo bản mới (_v2, _v3)</option>
                  <option value="skip">Bỏ qua (Skip)</option>
                </select>
              </div>
            </div>
          );
        })()}

        {type === 'flow.notify' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <FlowImeInput
              type="text"
              className={styles.inlineControl}
              value={String(data.title ?? '')}
              onCommitValue={handleNotifyTitleCommit}
              placeholder="Tiêu đề thông báo..."
              aria-label="Tiêu đề thông báo"
            />
            <div className={styles.inlineRow}>
              <span className={styles.inlineFieldLabel}>Mức độ</span>
              <select
                className={styles.inlineControl}
                value={String(data.level || 'info')}
                onChange={handleNotifyLevelChange}
                aria-label="Mức độ thông báo"
              >
                <option value="info">Info</option>
                <option value="success">Success</option>
                <option value="warning">Warning</option>
                <option value="error">Error</option>
              </select>
            </div>
          </div>
        )}

        {type === 'flow.speaker-split' && (
          <div className={`${styles.inlineBody} nodrag`}>
            <div className={styles.inlineRow}>
              <label
                htmlFor={`${fieldIdPrefix}-max-chars`}
                className={styles.inlineFieldLabel}
              >
                Max Chars
              </label>
              <input
                id={`${fieldIdPrefix}-max-chars`}
                type="number"
                inputMode="numeric"
                required
                min={1}
                className={`${styles.inlineNumber} ${styles.inlineNumberWide} nokey`}
                value={data.maxChars === 0 ? '' : Number(data.maxChars ?? 5000)}
                onChange={handleSpeakerSplitMaxCharsChange}
                onBlur={handleSpeakerSplitMaxCharsBlur}
                aria-invalid={
                  maxCharsBlurred && Number(data.maxChars ?? 5000) < 1
                }
              />
            </div>
            <div className={styles.inlineRow}>
              <label
                htmlFor={`${fieldIdPrefix}-csv-template`}
                className={styles.inlineFieldLabel}
              >
                CSV
              </label>
              <FlowImeInput
                id={`${fieldIdPrefix}-csv-template`}
                type="text"
                className={`${styles.inlineControl} ${styles.inlineControlMono}`}
                value={String(data.csvTemplate ?? '<p class="zh">${row}</p>')}
                onCommitValue={handleSpeakerSplitCsvTemplateCommit}
                placeholder='<p class="zh">${row}</p>'
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
          </div>
        )}

        {type === 'flow.human-review' && (
          <div className={styles.humanReviewBody}>
            <div className={styles.summary} title={buildSummary(type, data)}>
              {buildSummary(type, data)}
            </div>
            {status === 'waiting' && (
              <div className={`${styles.humanReviewActionRow} nodrag`}>
                <button
                  type="button"
                  className={styles.humanReviewOpenBtn}
                  onClick={handleOpenHumanReviewClick}
                >
                  Mở duyệt &amp; tinh chỉnh
                </button>
              </div>
            )}
          </div>
        )}

        {type === 'flow.display' && (
          <div className={`${styles.displayCardBody} nodrag`}>
            <div className={styles.displayHeader}>
              <span className={styles.displayKindBadge}>{displayKindLabel}</span>
              <div className={styles.displayHeaderActions}>
                <select
                  className={styles.displayFormatSelect}
                  value={displayViewMode}
                  onChange={handleDisplayFormatChange}
                  aria-label="Kiểu hiển thị dữ liệu"
                  title="Chọn kiểu hiển thị mặc định (Cây / Bảng / JSON)"
                >
                  <option value="tree">Cây</option>
                  <option value="table">Bảng</option>
                  <option value="json">JSON</option>
                </select>
                {displayTextValue && (
                  <button
                    type="button"
                    className={styles.displayCopyBtn}
                    onClick={handleCopyDisplay}
                    title="Sao chép kết quả"
                  >
                    {displayCopied ? <Check size={10} /> : <Copy size={10} />}
                    <span>{displayCopied ? 'Đã copy' : 'Copy'}</span>
                  </button>
                )}
              </div>
            </div>
            {displayImageItems.length > 0 ? (
              <div className={styles.displayImageList}>
                {displayImageItems.map((img, idx) => (
                  <div
                    key={`${img.relativePath}-${idx}`}
                    className={styles.displayImageCard}
                  >
                    <button
                      type="button"
                      className={styles.displayImageThumbBtn}
                      data-path={img.relativePath}
                      onClick={handleOpenImagePathClick}
                      title={`Nhấn để mở ${img.relativePath}`}
                    >
                      <img
                        className={styles.displayImageThumb}
                        src={buildProjectMediaUrl(
                          img.relativePath,
                          `${img.version ?? ''}-${img.sizeBytes ?? ''}`,
                        )}
                        alt={img.fileName}
                      />
                    </button>
                    <div className={styles.displayImageMetaRow}>
                      <span
                        className={styles.displayAudioName}
                        title={img.relativePath}
                      >
                        #{idx + 1} · {img.fileName}
                      </span>
                      <div className={styles.displayImageRightMeta}>
                        {img.width && img.height && (
                          <span className={styles.displayAudioDuration}>
                            {img.width}×{img.height}
                          </span>
                        )}
                        <button
                          type="button"
                          className={styles.displayOpenBtn}
                          data-path={img.relativePath}
                          onClick={handleOpenImagePathClick}
                          title="Mở ảnh bằng ứng dụng hệ thống"
                        >
                          <ExternalLink size={10} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : displayAudioItems.length > 0 ? (
              <div className={styles.displayAudioList}>
                {displayAudioItems.map((audio, idx) => (
                  <div
                    key={`${audio.relativePath}-${idx}`}
                    className={styles.displayAudioRow}
                  >
                    <div className={styles.displayAudioMeta}>
                      <span
                        className={styles.displayAudioName}
                        title={audio.relativePath}
                      >
                        #{audio.segmentId ?? idx + 1} · {audio.fileName}
                      </span>
                      {audio.duration !== null && audio.duration !== undefined && (
                        <span className={styles.displayAudioDuration}>
                          {audio.duration}s
                        </span>
                      )}
                    </div>
                    <audio
                      className={styles.displayAudioPlayer}
                      controls
                      preload="none"
                      src={`podcast-project://media/${encodeURIComponent(audio.relativePath)}`}
                    />
                  </div>
                ))}
              </div>
            ) : displayTextValue ? (
              <div className={styles.displayDataBox}>
                <DataTreeViewer
                  data={displayValue}
                  initialView={displayViewMode}
                  compact
                  maxHeight={260}
                  emptyText="Chờ dữ liệu khi chạy Flow..."
                />
              </div>
            ) : (
              <div className={styles.displayEmpty}>
                Chờ dữ liệu khi chạy Flow...
              </div>
            )}
          </div>
        )}

        <div className={styles.portsGrid}>
          <div className={styles.portsColumn}>
            {inputs.map((port) => (
              <div key={port} className={styles.portRow}>
                <Handle
                  type="target"
                  position={Position.Left}
                  id={port}
                  className={buildPortHandleClass(
                    port,
                    'input',
                    connectedHandles.includes(port),
                  )}
                />
                <span>{port}</span>
              </div>
            ))}
          </div>

          {outputs.length > 0 && (
            <div className={`${styles.portsColumn} ${styles.portsColumnRight}`}>
              {outputs.map((port) => (
                <div key={port} className={styles.portRow}>
                  <span>{port}</span>
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={port}
                    className={buildPortHandleClass(
                      port,
                      'output',
                      connectedOutputHandles.includes(port),
                    )}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={`${styles.trayToggleBar} nodrag`}>
          <button
            type="button"
            className={styles.trayToggleBtn}
            onClick={handleToggleTray}
          >
            {trayOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            <span>{trayOpen ? 'Ẩn dữ liệu chạy' : 'Dữ liệu chạy'}</span>
          </button>
          <div className={styles.trayRightGroup}>
            {hasRuntimeIo && (
              <span
                className={data.runtimeError ? styles.trayErrorDot : styles.trayLiveDot}
                title={data.runtimeError ? 'Có lỗi' : 'Đã có dữ liệu runtime'}
              />
            )}
          </div>
        </div>
      </div>

      {trayOpen && (
        <div className={`${styles.ioPanel} nodrag`}>
          <div className={styles.ioHeader}>
            <div className={styles.ioTabs}>
              <button
                type="button"
                data-tab="input"
                onClick={handleSelectTrayTab}
                className={`${styles.ioTabBtn} ${
                  trayTab === 'input' ? styles.ioTabBtnActive : ''
                }`}
              >
                Input
              </button>
              <button
                type="button"
                data-tab="output"
                onClick={handleSelectTrayTab}
                className={`${styles.ioTabBtn} ${
                  trayTab === 'output' ? styles.ioTabBtnActive : ''
                }`}
              >
                Output
              </button>
            </div>
            <div className={styles.ioHeaderActions}>
              <button
                type="button"
                className={styles.ioCloseBtn}
                onClick={handleToggleIoExpanded}
                aria-expanded={ioExpanded}
                title={ioExpanded ? 'Thu gọn khung dữ liệu' : 'Mở rộng xem hết dữ liệu'}
              >
                {ioExpanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </button>
              <button
                type="button"
                className={styles.ioCloseBtn}
                onClick={handleCloseTray}
                title="Đóng bảng Input/Output"
              >
                <X size={12} />
              </button>
            </div>
          </div>
          <div
            className={`${styles.ioBody} ${
              ioExpanded ? styles.ioBodyExpanded : ''
            }`}
          >
            {trayTab === 'input' ? (
              <DataTreeViewer
                data={data.runtimeInputPreview}
                compact
                emptyText="Chưa có dữ liệu đầu vào."
              />
            ) : data.runtimeError ? (
              `ERROR [${data.runtimeError.code || 'ERR'}]: ${data.runtimeError.message || ''}`
            ) : (
              <DataTreeViewer
                data={
                  type === 'flow.display' && displayValue !== undefined
                    ? displayValue
                    : data.runtimeOutput
                }
                compact
                emptyText="Chưa có dữ liệu đầu ra."
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
