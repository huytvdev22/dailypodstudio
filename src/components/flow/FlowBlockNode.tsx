import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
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
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Link2,
  PanelBottomOpen,
  Plus,
  RefreshCw,
  RotateCw,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FlowNodeSpec,
  FlowNodeType,
  JsonExtractField,
  ScenarioDateTimeFormat,
  ScenarioVariableBinding,
  ScenarioVariableMode,
  WorkflowGraphNodeData,
} from '../../types';
import { extractScenarioConfigurableVariables } from '../../utils/promptVariables';
import {
  buildUpdatedBindingMap,
  DATE_TIME_FORMAT_OPTIONS,
  isTruthyVariableValue,
  resolveVariableMode,
} from '../../utils/scenarioVariableBindings';
import { BlockTypeIcon } from './BlockTypeIcon';
import { DataTreeViewer } from '../DataTreeViewer';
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
import { useFlowNodeActions } from './FlowNodeActionsContext';
import { FlowImeInput, FlowImeTextarea } from './FlowImeField';
import { JsonTreePicker } from './JsonTreePicker';
import { VariableTypeSelect } from './VariableTypeSelect';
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

function buildSummary(type: string, data: FlowBlockNodePayload): string {
  if (data.runtimeMessage) return data.runtimeMessage;

  switch (type) {
    case 'podcast.scenario':
      return data.scenarioTitle || data.scenarioId || 'Chưa chọn kịch bản';
    case 'podcast.send-prompt': {
      const hasUrl = Boolean(String(data.conversationUrl || '').trim());
      const refCount = Array.isArray(data.referenceImages)
        ? data.referenceImages.length
        : 0;
      const parts = [hasUrl ? 'Tiếp tục hội thoại' : 'Hội thoại mới'];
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
    case 'podcast.script-split':
      return `${data.chunkCount || 5} chunks · ${data.charLimit || 450} chars`;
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
    case 'podcast.capcut-parser':
      return data.draftName
        ? String(data.draftName)
        : 'Chưa chọn dự án CapCut';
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
    case 'flow.file-read':
      return data.relativePath ? String(data.relativePath) : 'Chọn tệp trong dự án';
    case 'flow.file-write':
      return data.relativePathTemplate !== undefined &&
        data.relativePathTemplate !== null
        ? String(data.relativePathTemplate || 'Chưa cấu hình đường dẫn')
        : 'subtitles/{{item}}.srt';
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
    projectTextFiles,
    projectImageFiles,
    gatewayModels,
    defaultImageModel,
    capcutDrafts,
    capcutDirectoryExists,
    availableFlowVariables,
    connectedHandlesByNodeId,
    connectedOutputHandlesByNodeId,
    upstreamSamplesByNodeHandle,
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
    onRefreshProjectTextFiles,
    onRefreshProjectImageFiles,
    onRefreshCapCutDrafts,
    onOpenProjectPath,
  } = useFlowNodeActions();

  const updateNodeInternals = useUpdateNodeInternals();
  const fieldIdPrefix = useId();
  const [trayOpen, setTrayOpen] = useState(false);
  const [trayTab, setTrayTab] = useState<'input' | 'output'>('output');
  const [varsExpanded, setVarsExpanded] = useState(true);
  const [imageRefsExpanded, setImageRefsExpanded] = useState(false);
  const [openPickerVar, setOpenPickerVar] = useState<string | null>(null);
  const [openFlowVarPicker, setOpenFlowVarPicker] = useState(false);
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

  const scenarioVariables = useMemo(() => {
    if (type !== 'podcast.scenario') return [];
    const selectedScenario = scenarios.find(
      (sc) => sc.id === String(data.scenarioId || ''),
    );
    return extractScenarioConfigurableVariables(selectedScenario);
  }, [type, scenarios, data.scenarioId]);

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

  const geminiImageModels = useMemo(
    () =>
      gatewayModels.filter(
        (m) => m.provider === 'gemini' || m.id.startsWith('gemini/'),
      ),
    [gatewayModels],
  );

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
  const handleScenarioChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { scenarioId: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleScenarioVarChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => {
      const varName = e.currentTarget.dataset.varName;
      if (!varName) return;
      const nextValues = { ...scenarioValues };
      if (e.target.value === '' && e.target.tagName === 'INPUT') {
        delete nextValues[varName];
      } else {
        nextValues[varName] = e.target.value;
      }
      onUpdateNodeData(id, { values: nextValues });
    },
    [id, onUpdateNodeData, scenarioValues],
  );

  const handleScenarioVarTextCommit = useCallback(
    (nextValue: string, element: HTMLInputElement) => {
      const varName = element.dataset.varName;
      if (!varName) return;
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

  const handleToggleVars = useCallback(() => {
    setVarsExpanded((prev) => !prev);
  }, []);

  const handleSelectVarBindingMode = useCallback(
    (varName: string, nextMode: ScenarioVariableMode) => {
      onUpdateNodeData(id, {
        variableBindings: buildUpdatedBindingMap(variableBindings, varName, {
          mode: nextMode,
        }),
      });
      if (nextMode !== 'json' && openPickerVar === varName) {
        setOpenPickerVar(null);
      } else if (
        nextMode === 'json' &&
        connectedHandles.includes(`var:${varName}`)
      ) {
        setOpenPickerVar(varName);
      }
    },
    [connectedHandles, id, onUpdateNodeData, openPickerVar, variableBindings],
  );

  const handleVarRefNameChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const varName = e.currentTarget.dataset.varName;
      if (!varName) return;
      onUpdateNodeData(id, {
        variableBindings: buildUpdatedBindingMap(variableBindings, varName, {
          mode: 'variable',
          variableName: e.target.value,
        }),
      });
    },
    [id, onUpdateNodeData, variableBindings],
  );

  const handleVarDateFormatChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const varName = e.currentTarget.dataset.varName;
      if (!varName) return;
      onUpdateNodeData(id, {
        variableBindings: buildUpdatedBindingMap(variableBindings, varName, {
          mode: 'datetime',
          dateFormat: e.target.value as ScenarioDateTimeFormat,
        }),
      });
    },
    [id, onUpdateNodeData, variableBindings],
  );

  const handleToggleBooleanVar = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const varName = e.currentTarget.dataset.varName;
      if (!varName) return;
      const nextBool = !isTruthyVariableValue(scenarioValues[varName]);
      onUpdateNodeData(id, {
        values: {
          ...scenarioValues,
          [varName]: nextBool ? 'true' : 'false',
        },
      });
    },
    [id, onUpdateNodeData, scenarioValues],
  );

  const handleVarJsonPathCommit = useCallback(
    (nextPath: string, element: HTMLInputElement) => {
      const varName = element.dataset.varName;
      if (!varName) return;
      const current = variableBindings[varName] || {};
      onUpdateNodeData(id, {
        variableBindings: {
          ...variableBindings,
          [varName]: {
            ...current,
            mode: 'json',
            path: nextPath,
          },
        },
      });
    },
    [id, onUpdateNodeData, variableBindings],
  );

  const handleToggleVarPicker = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const varName = e.currentTarget.dataset.varName;
      if (!varName) return;
      setOpenPickerVar((prev) => (prev === varName ? null : varName));
    },
    [],
  );

  const handleSelectVarJsonPath = useCallback(
    (selectedPath: string) => {
      if (!openPickerVar) return;
      const current = variableBindings[openPickerVar] || {};
      onUpdateNodeData(id, {
        variableBindings: {
          ...variableBindings,
          [openPickerVar]: {
            ...current,
            mode: 'json',
            path: selectedPath,
          },
        },
      });
      setOpenPickerVar(null);
    },
    [id, onUpdateNodeData, openPickerVar, variableBindings],
  );

  const handleCloseVarPicker = useCallback(() => {
    setOpenPickerVar(null);
  }, []);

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
      onUpdateNodeData(id, { chunkCount: Number(e.target.value) || 0 });
    },
    [id, onUpdateNodeData],
  );

  const handleCharLimitChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, { charLimit: Number(e.target.value) || 450 });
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
  const flowVarTypeMode = resolveVariableMode(flowVarBinding);

  const handleFlowVarSetMode = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const nextMode = e.currentTarget.dataset.varMode === 'get' ? 'get' : 'set';
      onUpdateNodeData(id, { mode: nextMode });
    },
    [id, onUpdateNodeData],
  );

  const handleFlowVarSelectTypeMode = useCallback(
    (_varName: string, nextMode: ScenarioVariableMode) => {
      onUpdateNodeData(id, {
        valueBinding: {
          ...flowVarBinding,
          mode: nextMode,
          ...(nextMode === 'datetime' && !flowVarBinding.dateFormat
            ? { dateFormat: 'DD/MM/YYYY' }
            : {}),
        },
      });
    },
    [flowVarBinding, id, onUpdateNodeData],
  );

  const handleFlowVarInitialValueChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, { initialValue: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleFlowVarInitialTextCommit = useCallback(
    (nextValue: string) => {
      onUpdateNodeData(id, { initialValue: nextValue });
    },
    [id, onUpdateNodeData],
  );

  const handleFlowVarToggleBool = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const nextBool = !isTruthyVariableValue(data.initialValue);
      onUpdateNodeData(id, { initialValue: nextBool ? 'true' : 'false' });
    },
    [data.initialValue, id, onUpdateNodeData],
  );

  const handleFlowVarJsonPathCommit = useCallback(
    (nextPath: string) => {
      onUpdateNodeData(id, {
        valueBinding: {
          ...flowVarBinding,
          mode: 'json',
          path: nextPath,
        },
      });
    },
    [flowVarBinding, id, onUpdateNodeData],
  );

  const handleFlowVarTogglePicker = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      setOpenFlowVarPicker((prev) => !prev);
    },
    [],
  );

  const handleFlowVarSelectJsonPath = useCallback(
    (selectedPath: string) => {
      onUpdateNodeData(id, {
        valueBinding: {
          ...flowVarBinding,
          mode: 'json',
          path: selectedPath,
        },
      });
      setOpenFlowVarPicker(false);
    },
    [flowVarBinding, id, onUpdateNodeData],
  );

  const handleFlowVarClosePicker = useCallback(() => {
    setOpenFlowVarPicker(false);
  }, []);

  const handleFlowVarRefNameChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, {
        valueBinding: {
          ...flowVarBinding,
          mode: 'variable',
          variableName: e.target.value,
        },
      });
    },
    [flowVarBinding, id, onUpdateNodeData],
  );

  const handleFlowVarDateFormatChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, {
        valueBinding: {
          ...flowVarBinding,
          mode: 'datetime',
          dateFormat: e.target.value as ScenarioDateTimeFormat,
        },
      });
    },
    [flowVarBinding, id, onUpdateNodeData],
  );

  const handleFileReadPathChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { relativePath: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleRefreshFilesClick = useCallback(() => {
    onRefreshProjectTextFiles?.();
  }, [onRefreshProjectTextFiles]);

  const handleCapCutDraftNameChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { draftName: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleSrtValidateAutoFixChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onUpdateNodeData(id, { autoFixFromRef: e.target.checked });
    },
    [id, onUpdateNodeData],
  );

  const handleRefreshCapCutDraftsClick = useCallback(() => {
    onRefreshCapCutDrafts?.();
  }, [onRefreshCapCutDrafts]);

  const handleFileWriteTemplateCommit = useCallback(
    (nextTemplate: string) => {
      onUpdateNodeData(id, { relativePathTemplate: nextTemplate });
    },
    [id, onUpdateNodeData],
  );

  const handleFileWriteConflictModeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, {
        conflictMode: e.target.value === 'skip' ? 'skip' : 'overwrite',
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

  const handleSendPromptConversationUrlCommit = useCallback(
    (nextUrl: string) => {
      onUpdateNodeData(id, { conversationUrl: nextUrl });
    },
    [id, onUpdateNodeData],
  );

  const handleImageAspectRatioChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { aspectRatio: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleImageOutputFormatChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { outputFormat: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleImageModelChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      onUpdateNodeData(id, { model: e.target.value });
    },
    [id, onUpdateNodeData],
  );

  const handleImagePathTemplateCommit = useCallback(
    (nextPathTemplate: string) => {
      onUpdateNodeData(id, { relativePathTemplate: nextPathTemplate });
    },
    [id, onUpdateNodeData],
  );

  const handleImageConflictModeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const next = e.target.value;
      onUpdateNodeData(id, {
        conflictMode:
          next === 'overwrite' || next === 'skip' ? next : 'versioned',
      });
    },
    [id, onUpdateNodeData],
  );

  const handleToggleImageRefs = useCallback(() => {
    setImageRefsExpanded((prev) => !prev);
  }, []);

  const handleAddReferenceImageChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const selectedPath = e.target.value.trim();
      e.target.value = '';
      if (!selectedPath) return;
      const existing = Array.isArray(data.referenceImages)
        ? (data.referenceImages as string[])
        : [];
      if (existing.includes(selectedPath)) return;
      onUpdateNodeData(id, {
        referenceImages: [...existing, selectedPath],
      });
    },
    [data.referenceImages, id, onUpdateNodeData],
  );

  const handleRemoveReferenceImageClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const targetPath = e.currentTarget.dataset.path;
      if (!targetPath) return;
      const existing = Array.isArray(data.referenceImages)
        ? (data.referenceImages as string[])
        : [];
      onUpdateNodeData(id, {
        referenceImages: existing.filter((p) => p !== targetPath),
      });
    },
    [data.referenceImages, id, onUpdateNodeData],
  );

  const handleRefreshImageFilesClick = useCallback(() => {
    onRefreshProjectImageFiles?.();
  }, [onRefreshProjectImageFiles]);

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
  const scenarioSessionTag =
    type === 'podcast.scenario'
      ? data.continueChatSession === true
        ? 'Primary Project'
        : data.conversationKeyMode === 'variable' && data.conversationKeyVariable
          ? `Key: vars.${String(data.conversationKeyVariable)}`
          : String(data.conversationKey || '').trim()
            ? `Key: ${String(data.conversationKey).trim()}`
            : ''
      : '';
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
                <div className={`${styles.startVarBox} nodrag nowheel`}>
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
                <Handle
                  type="source"
                  position={Position.Right}
                  id={varKey}
                  className={buildPortHandleClass(
                    varKey,
                    'output',
                    connectedOutputHandles.includes(varKey),
                  )}
                />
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
            <div className={`${styles.inlineBody} nodrag nowheel`}>
              <select
                className={styles.inlineControl}
                value={String(data.scenarioId || '')}
                onChange={handleScenarioChange}
                aria-label="Chọn kịch bản"
              >
                <option value="">-- Chọn kịch bản --</option>
                {scenarios.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.title}
                  </option>
                ))}
              </select>
              {(data.outputMode === 'json' || scenarioSessionTag) && (
                <div className={styles.scenarioTagsRow}>
                  {data.outputMode === 'json' && (
                    <span className={styles.scenarioModeTag}>
                      Output: JSON
                      {String(data.outputSchemaText || '').trim()
                        ? ' · Schema'
                        : ''}
                    </span>
                  )}
                  {scenarioSessionTag && (
                    <span className={styles.scenarioSessionTag} title={scenarioSessionTag}>
                      {scenarioSessionTag}
                    </span>
                  )}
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
                    const handleId = `var:${variable.name}`;
                    const isWired = connectedHandles.includes(handleId);
                    const binding = variableBindings[variable.name] || {};
                    const mode = resolveVariableMode(binding);
                    const sample = upstreamSamples[handleId];
                    const hasOptions = variable.options.length > 0;
                    const currentValue = hasOptions
                      ? String(
                          scenarioValues[variable.name] ??
                            variable.options[0] ??
                            '',
                        )
                      : String(scenarioValues[variable.name] ?? '');
                    const isBoolTrue = isTruthyVariableValue(
                      scenarioValues[variable.name],
                    );
                    const selectedRefVar = String(binding.variableName || '');
                    const hasUnknownRefVar =
                      Boolean(selectedRefVar) &&
                      !availableFlowVariables.includes(selectedRefVar);

                    return (
                      <React.Fragment key={variable.name}>
                        <div className={styles.varRow}>
                          <Handle
                            type="target"
                            position={Position.Left}
                            id={handleId}
                            className={buildPortHandleClass(
                              handleId,
                              'input',
                              isWired,
                            )}
                          />
                          <span className={styles.varName} title={variable.name}>
                            {variable.name}
                          </span>
                          <div className={`${styles.varSplitBox} nodrag nowheel`}>
                            <VariableTypeSelect
                              mode={mode}
                              varName={variable.name}
                              onSelectMode={handleSelectVarBindingMode}
                            />
                            {mode === 'json' ? (
                              <>
                                <FlowImeInput
                                  type="text"
                                  className={styles.varSplitInput}
                                  data-var-name={variable.name}
                                  value={String(binding.path || '')}
                                  onCommitValue={handleVarJsonPathCommit}
                                  placeholder={
                                    isWired
                                      ? 'path (vd: part1)'
                                      : 'Chờ nối dây JSON...'
                                  }
                                  title={
                                    isWired
                                      ? String(binding.path || '')
                                      : 'Chờ nối dây JSON vào cổng trái (vẫn giữ path cũ)'
                                  }
                                />
                                <button
                                  type="button"
                                  className={styles.varSplitPickerBtn}
                                  data-var-name={variable.name}
                                  onClick={handleToggleVarPicker}
                                  title="Chọn field từ cây JSON"
                                >
                                  <ChevronDown size={11} />
                                </button>
                              </>
                            ) : isWired ? (
                              <div
                                className={styles.varSplitWired}
                                title={`Nhận trực tiếp từ dây nối vào cổng ${handleId}`}
                              >
                                <Link2 size={10} />
                                <span>Từ dây nối</span>
                              </div>
                            ) : mode === 'variable' ? (
                              <select
                                className={styles.varSplitSelect}
                                data-var-name={variable.name}
                                value={selectedRefVar}
                                onChange={handleVarRefNameChange}
                                aria-label={`Chọn biến Flow cho ${variable.name}`}
                              >
                                <option value="">-- Chọn biến --</option>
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
                                className={styles.varSplitSelect}
                                data-var-name={variable.name}
                                value={binding.dateFormat || 'DD/MM/YYYY'}
                                onChange={handleVarDateFormatChange}
                                aria-label={`Chọn định dạng ngày giờ cho ${variable.name}`}
                              >
                                {DATE_TIME_FORMAT_OPTIONS.map((fmt) => (
                                  <option key={fmt.value} value={fmt.value}>
                                    {fmt.label}
                                  </option>
                                ))}
                              </select>
                            ) : mode === 'boolean' ? (
                              <button
                                type="button"
                                className={`${styles.varSplitBoolBtn} ${
                                  isBoolTrue ? styles.varSplitBoolTrue : ''
                                }`}
                                data-var-name={variable.name}
                                onClick={handleToggleBooleanVar}
                                aria-pressed={isBoolTrue}
                              >
                                <span>{isBoolTrue ? 'true' : 'false'}</span>
                                <span className={styles.varBoolSwitch} />
                              </button>
                            ) : mode === 'number' ? (
                              <input
                                type="number"
                                className={`${styles.varSplitInput} nokey`}
                                data-var-name={variable.name}
                                value={String(scenarioValues[variable.name] ?? '')}
                                onChange={handleScenarioVarChange}
                                placeholder="0"
                              />
                            ) : hasOptions ? (
                              <select
                                className={styles.varSplitSelect}
                                data-var-name={variable.name}
                                value={currentValue}
                                onChange={handleScenarioVarChange}
                                aria-label={`Chọn ${variable.name}`}
                              >
                                {variable.options.map((option) => (
                                  <option key={option} value={option}>
                                    {option}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <FlowImeInput
                                type="text"
                                className={styles.varSplitInput}
                                data-var-name={variable.name}
                                value={currentValue}
                                onCommitValue={handleScenarioVarTextCommit}
                                placeholder="Enter text..."
                              />
                            )}
                          </div>
                        </div>
                        {mode === 'json' &&
                          varsExpanded &&
                          openPickerVar === variable.name && (
                            <div className={styles.varPickerPopover}>
                              <JsonTreePicker
                                data={sample?.value ?? null}
                                origin={sample?.origin ?? null}
                                sourceLabel={sample?.sourceLabel}
                                selectedPath={String(binding.path || '')}
                                onSelectPath={handleSelectVarJsonPath}
                                onClose={handleCloseVarPicker}
                              />
                            </div>
                          )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {type === 'podcast.send-prompt' && (() => {
          const hasWiredUrl = connectedHandles.includes('conversationUrl');
          const hasWiredImage = connectedHandles.includes('image');
          const hasWiredPrompt = connectedHandles.includes('prompt');
          const staticUrl = String(data.conversationUrl || '').trim();
          const staticRefs = Array.isArray(data.referenceImages)
            ? (data.referenceImages as string[])
            : [];
          const sessionTag = hasWiredUrl
            ? 'Tiếp tục (cổng URL)'
            : staticUrl
              ? 'Tiếp tục URL'
              : 'Hội thoại mới';

          return (
            <div className={`${styles.inlineBody} nodrag nowheel`}>
              <div className={styles.scenarioTagsRow}>
                <span className={styles.scenarioSessionTag}>{sessionTag}</span>
                {data.outputMode === 'json' && (
                  <span className={styles.scenarioModeTag}>
                    Output: JSON
                    {String(data.outputSchemaText || '').trim() ? ' · Schema' : ''}
                  </span>
                )}
                {(hasWiredImage || staticRefs.length > 0) && (
                  <span className={styles.scenarioSessionTag}>
                    {hasWiredImage
                      ? staticRefs.length > 0
                        ? `+ ${staticRefs.length} ảnh & cổng`
                        : '+ cổng image'
                      : `${staticRefs.length} ảnh`}
                  </span>
                )}
              </div>

              <FlowImeTextarea
                rows={2}
                className={styles.inlineTextarea}
                value={String(data.promptTemplate ?? '')}
                onCommitValue={handleImagePromptTemplateCommit}
                placeholder={
                  hasWiredPrompt
                    ? 'Template (để trống dùng cổng prompt, hoặc {{prompt}})'
                    : 'Nhập prompt gửi AI (hỗ trợ {{vars.*}} / {{item}})...'
                }
                aria-label="Prompt hoặc Template gửi AI"
              />

              {!hasWiredUrl && (
                <div className={styles.inlineRow}>
                  <FlowImeInput
                    type="text"
                    className={`${styles.inlineControl} ${styles.inlineControlMono}`}
                    value={String(data.conversationUrl ?? '')}
                    onCommitValue={handleSendPromptConversationUrlCommit}
                    placeholder="Conversation URL (trống = cuộc trò chuyện mới)"
                    aria-label="Conversation URL"
                  />
                </div>
              )}
            </div>
          );
        })()}

        {type === 'flow.json-extract' && (
          <div className={`${styles.extractSection} nodrag nowheel`}>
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
                      title="Xóa cổng"
                    >
                      <X size={11} />
                    </button>
                    {field.key.trim() && (
                      <Handle
                        type="source"
                        position={Position.Right}
                        id={field.key.trim()}
                        className={buildPortHandleClass(
                          field.key.trim(),
                          'output',
                          connectedOutputHandles.includes(field.key.trim()),
                        )}
                      />
                    )}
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
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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
          <div className={`${styles.inlineBody} nodrag nowheel`}>
            <div className={styles.inlineRow}>
              <span className={styles.inlineFieldLabel}>Chunks</span>
              <input
                type="number"
                className={`${styles.inlineNumber} nokey`}
                value={Number(data.chunkCount ?? 5)}
                onChange={handleChunkCountChange}
                min={0}
              />
              <span className={styles.inlineFieldLabel}>Max chars</span>
              <input
                type="number"
                className={`${styles.inlineNumber} nokey`}
                value={Number(data.charLimit ?? 450)}
                onChange={handleCharLimitChange}
                min={80}
              />
            </div>
          </div>
        )}

        {type === 'podcast.subtitle-merge' && (
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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

        {type === 'podcast.capcut-parser' && (
          <div className={`${styles.inlineBody} nodrag nowheel`}>
            <div className={styles.inlineRow}>
              <select
                className={styles.inlineControl}
                value={String(data.draftName || '')}
                onChange={handleCapCutDraftNameChange}
                aria-label="Chọn dự án CapCut"
              >
                <option value="">
                  {capcutDirectoryExists
                    ? '-- Chọn dự án CapCut --'
                    : '-- Chưa thấy thư mục CapCut --'}
                </option>
                {Boolean(data.draftName) &&
                  !capcutDrafts.some(
                    (draft) => draft.name === String(data.draftName),
                  ) && (
                    <option value={String(data.draftName)}>
                      {String(data.draftName)} (chưa tìm thấy)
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
          </div>
        )}

        {type === 'podcast.srt-validate' && (
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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

        {type === 'podcast.tts-chunk' && (
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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
          const hasWiredImage = connectedHandles.includes('image');
          const modeBadgeText =
            staticRefs.length > 0 || hasWiredImage ? 'Edit (/edits)' : 'Generate';
          const selectedModelVal = String(data.model || '');
          const modelMissingInList =
            Boolean(selectedModelVal) &&
            !geminiImageModels.some((m) => m.id === selectedModelVal);

          return (
            <div className={`${styles.inlineBody} nodrag nowheel`}>
              <div className={styles.scenarioTagsRow}>
                <span className={styles.imageModeTag}>{modeBadgeText}</span>
                {hasWiredImage && (
                  <span className={styles.scenarioSessionTag}>+ cổng image</span>
                )}
                {connectedHandles.includes('conversationKey') && (
                  <span className={styles.scenarioSessionTag}>+ phiên chat</span>
                )}
              </div>

              <FlowImeTextarea
                rows={2}
                className={styles.inlineTextarea}
                value={String(data.promptTemplate ?? '')}
                onCommitValue={handleImagePromptTemplateCommit}
                placeholder="Prompt / Template (để trống dùng cổng prompt, hoặc {{prompt}} / {{item}})"
                aria-label="Prompt hoặc Template tạo ảnh"
              />

              <div className={styles.inlineRow}>
                <span className={styles.inlineFieldLabel}>Tỉ lệ</span>
                <select
                  className={styles.inlineControl}
                  value={String(data.aspectRatio || '16:9')}
                  onChange={handleImageAspectRatioChange}
                  aria-label="Tỉ lệ khung hình"
                >
                  <option value="auto">Auto (prompt)</option>
                  <option value="16:9">16:9 (Ngang)</option>
                  <option value="9:16">9:16 (Dọc)</option>
                  <option value="1:1">1:1 (Vuông)</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4</option>
                </select>
                <select
                  className={styles.inlineControlCompact}
                  value={String(data.outputFormat || 'png')}
                  onChange={handleImageOutputFormatChange}
                  aria-label="Định dạng ảnh"
                >
                  <option value="png">PNG</option>
                  <option value="jpeg">JPG</option>
                  <option value="webp">WEBP</option>
                </select>
              </div>

              <div className={styles.inlineRow}>
                <span className={styles.inlineFieldLabel}>Model</span>
                <select
                  className={styles.inlineControl}
                  value={selectedModelVal}
                  onChange={handleImageModelChange}
                  aria-label="Model Gemini tạo ảnh"
                >
                  <option value="">
                    {defaultImageModel
                      ? `Mặc định (${defaultImageModel})`
                      : 'Tự chọn gemini/*'}
                  </option>
                  {modelMissingInList && (
                    <option value={selectedModelVal}>{selectedModelVal}</option>
                  )}
                  {geminiImageModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName || m.id}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.inlineRow}>
                <FlowImeInput
                  type="text"
                  className={`${styles.inlineControl} ${styles.inlineControlMono}`}
                  value={String(data.relativePathTemplate ?? 'images/image_{{index}}.png')}
                  onCommitValue={handleImagePathTemplateCommit}
                  placeholder="images/image_{{index}}.png"
                  aria-label="Đường dẫn lưu ảnh"
                />
                <select
                  className={styles.inlineControlCompact}
                  value={String(data.conflictMode || 'versioned')}
                  onChange={handleImageConflictModeChange}
                  aria-label="Xử lý trùng tên"
                >
                  <option value="versioned">_v2</option>
                  <option value="overwrite">Ghi đè</option>
                  <option value="skip">Skip</option>
                </select>
              </div>

              <div className={styles.collapsibleBlock}>
                <button
                  type="button"
                  className={styles.collapsibleHeaderBtn}
                  aria-expanded={imageRefsExpanded}
                  onClick={handleToggleImageRefs}
                >
                  <span>Ảnh tham chiếu ({staticRefs.length})</span>
                  {imageRefsExpanded ? (
                    <ChevronUp size={12} />
                  ) : (
                    <ChevronDown size={12} />
                  )}
                </button>
                {imageRefsExpanded && (
                  <div className={styles.collapsibleBody}>
                    <div className={styles.inlineRow}>
                      <select
                        className={styles.inlineControl}
                        defaultValue=""
                        onChange={handleAddReferenceImageChange}
                        aria-label="Thêm ảnh tham chiếu từ dự án"
                      >
                        <option value="">+ Chọn ảnh từ dự án...</option>
                        {projectImageFiles
                          .filter((f) => !staticRefs.includes(f.relativePath))
                          .map((f) => (
                            <option key={f.relativePath} value={f.relativePath}>
                              {f.relativePath}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className={styles.varPickerBtn}
                        onClick={handleRefreshImageFilesClick}
                        title="Làm mới danh sách ảnh trong dự án"
                      >
                        <RefreshCw size={11} />
                      </button>
                    </div>
                    {staticRefs.length > 0 && (
                      <div className={styles.refChipsWrap}>
                        {staticRefs.map((refPath) => (
                          <span key={refPath} className={styles.refChip}>
                            <span className={styles.refChipText} title={refPath}>
                              {refPath.split('/').pop() || refPath}
                            </span>
                            <button
                              type="button"
                              className={styles.refChipRemove}
                              data-path={refPath}
                              onClick={handleRemoveReferenceImageClick}
                              title={`Gỡ ${refPath}`}
                            >
                              <X size={10} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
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
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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
            <div className={`${styles.inlineBody} nodrag nowheel`}>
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
            <div className={`${styles.inlineBody} nodrag nowheel`}>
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
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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

            {flowVarMode === 'set' && (() => {
              const isValueWired = connectedHandles.includes('value');
              const valueSample = upstreamSamples.value;
              const isBoolTrue = isTruthyVariableValue(data.initialValue);
              const refVarName = String(flowVarBinding.variableName || '');
              const hasUnknownRef =
                Boolean(refVarName) &&
                !availableFlowVariables.includes(refVarName);

              return (
                <>
                  <div className={styles.varSplitBox}>
                    <VariableTypeSelect
                      mode={flowVarTypeMode}
                      varName="value"
                      onSelectMode={handleFlowVarSelectTypeMode}
                    />
                    {flowVarTypeMode === 'json' ? (
                      <>
                        <FlowImeInput
                          type="text"
                          className={styles.varSplitInput}
                          value={String(flowVarBinding.path || '')}
                          onCommitValue={handleFlowVarJsonPathCommit}
                          placeholder={
                            isValueWired
                              ? 'path (trống = cả JSON)'
                              : 'JSON hoặc path...'
                          }
                        />
                        <button
                          type="button"
                          className={styles.varSplitPickerBtn}
                          onClick={handleFlowVarTogglePicker}
                          title="Chọn field từ cây JSON"
                        >
                          <ChevronDown size={11} />
                        </button>
                      </>
                    ) : isValueWired ? (
                      <div
                        className={styles.varSplitWired}
                        title="Đang nhận trực tiếp giá trị từ dây nối vào cổng value"
                      >
                        <Link2 size={10} />
                        <span>Từ dây nối</span>
                      </div>
                    ) : flowVarTypeMode === 'variable' ? (
                      <select
                        className={styles.varSplitSelect}
                        value={refVarName}
                        onChange={handleFlowVarRefNameChange}
                        aria-label="Chọn biến nguồn"
                      >
                        <option value="">-- Chọn biến --</option>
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
                    ) : flowVarTypeMode === 'datetime' ? (
                      <select
                        className={styles.varSplitSelect}
                        value={flowVarBinding.dateFormat || 'DD/MM/YYYY'}
                        onChange={handleFlowVarDateFormatChange}
                        aria-label="Chọn định dạng ngày giờ"
                      >
                        {DATE_TIME_FORMAT_OPTIONS.map((fmt) => (
                          <option key={fmt.value} value={fmt.value}>
                            {fmt.label}
                          </option>
                        ))}
                      </select>
                    ) : flowVarTypeMode === 'boolean' ? (
                      <button
                        type="button"
                        className={`${styles.varSplitBoolBtn} ${
                          isBoolTrue ? styles.varSplitBoolTrue : ''
                        }`}
                        onClick={handleFlowVarToggleBool}
                        aria-pressed={isBoolTrue}
                      >
                        <span>{isBoolTrue ? 'true' : 'false'}</span>
                        <span className={styles.varBoolSwitch} />
                      </button>
                    ) : flowVarTypeMode === 'number' ? (
                      <input
                        type="number"
                        className={`${styles.varSplitInput} nokey`}
                        value={String(data.initialValue ?? '')}
                        onChange={handleFlowVarInitialValueChange}
                        placeholder="0"
                      />
                    ) : (
                      <FlowImeInput
                        type="text"
                        className={styles.varSplitInput}
                        value={String(data.initialValue ?? '')}
                        onCommitValue={handleFlowVarInitialTextCommit}
                        placeholder="Giá trị mặc định..."
                      />
                    )}
                  </div>

                  {flowVarTypeMode === 'json' && openFlowVarPicker && (
                    <div className={styles.varPickerPopover}>
                      <JsonTreePicker
                        data={valueSample?.value ?? null}
                        origin={valueSample?.origin ?? null}
                        sourceLabel={valueSample?.sourceLabel}
                        selectedPath={String(flowVarBinding.path || '')}
                        onSelectPath={handleFlowVarSelectJsonPath}
                        onClose={handleFlowVarClosePicker}
                      />
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {type === 'flow.file-read' && (
          <div className={`${styles.inlineBody} nodrag nowheel`}>
            <div className={styles.inlineRow}>
              <select
                className={styles.inlineControl}
                value={String(data.relativePath || '')}
                onChange={handleFileReadPathChange}
                aria-label="Chọn tệp trong dự án"
              >
                <option value="">-- Chọn tệp trong dự án --</option>
                {Boolean(data.relativePath) &&
                  !projectTextFiles.some(
                    (f) => f.relativePath === String(data.relativePath),
                  ) && (
                    <option value={String(data.relativePath)}>
                      {String(data.relativePath)}
                    </option>
                  )}
                {projectTextFiles.map((file) => (
                  <option key={file.relativePath} value={file.relativePath}>
                    {file.relativePath}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={styles.varPickerBtn}
                onClick={handleRefreshFilesClick}
                title="Làm mới danh sách tệp trong dự án"
              >
                <RefreshCw size={11} />
              </button>
            </div>
          </div>
        )}

        {type === 'flow.file-write' && (
          <div className={`${styles.inlineBody} nodrag nowheel`}>
            <FlowImeInput
              type="text"
              className={`${styles.inlineControl} ${styles.inlineControlMono}`}
              value={String(data.relativePathTemplate ?? 'subtitles/{{item}}.srt')}
              onCommitValue={handleFileWriteTemplateCommit}
              placeholder="subtitles/{{item}}.srt"
            />
            <div className={styles.inlineRow}>
              <span className={styles.inlineFieldLabel}>Nếu đã có</span>
              <select
                className={styles.inlineControl}
                value={String(data.conflictMode || 'overwrite')}
                onChange={handleFileWriteConflictModeChange}
                aria-label="Chế độ khi tệp đã tồn tại"
              >
                <option value="overwrite">Ghi đè</option>
                <option value="skip">Bỏ qua (Skip)</option>
              </select>
            </div>
          </div>
        )}

        {type === 'flow.notify' && (
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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
          <div className={`${styles.inlineBody} nodrag nowheel`}>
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
          <div className={`${styles.displayCardBody} nodrag nowheel`}>
            <div className={styles.displayHeader}>
              <span className={styles.displayKindBadge}>{displayKindLabel}</span>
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
              <DataTreeViewer
                data={data.runtimeOutput}
                compact
                maxHeight={180}
                emptyText="Chờ dữ liệu khi chạy Flow..."
              />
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
        <div className={`${styles.ioPanel} nodrag nowheel`}>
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
            <button
              type="button"
              className={styles.ioCloseBtn}
              onClick={handleCloseTray}
              title="Đóng bảng Input/Output"
            >
              <X size={12} />
            </button>
          </div>
          <div className={styles.ioBody}>
            {trayTab === 'input' ? (
              <DataTreeViewer
                data={data.runtimeInputPreview}
                compact
                maxHeight={160}
                emptyText="Chưa có dữ liệu đầu vào."
              />
            ) : data.runtimeError ? (
              `ERROR [${data.runtimeError.code || 'ERR'}]: ${data.runtimeError.message || ''}`
            ) : (
              <DataTreeViewer
                data={data.runtimeOutput}
                compact
                maxHeight={160}
                emptyText="Chưa có dữ liệu đầu ra."
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
