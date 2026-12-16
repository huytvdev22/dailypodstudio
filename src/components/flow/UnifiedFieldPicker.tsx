import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Link2,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  LocalFilePickerKind,
  ScenarioDateTimeFormat,
  ScenarioVariableMode,
  UnifiedFieldBinding,
} from '../../types';
import type { UpstreamNodeOption } from '../../utils/blockIoRegistry';
import { buildJsonTree, type JsonTreeNode } from '../../utils/jsonPath';
import {
  DATE_TIME_FORMAT_OPTIONS,
  formatDateTimePreset,
  isTruthyVariableValue,
  parseDateTimeInputValue,
  resolveDateTimeBindingPreview,
  resolveDateTimePickerInputType,
  resolveVariableMode,
  toDatePickerInputValue,
} from '../../utils/scenarioVariableBindings';
import { FlowImeInput, FlowImeTextarea } from './FlowImeField';
import { JsonTreePicker } from './JsonTreePicker';
import { SearchableSelect, type SearchableSelectOption } from './SearchableSelect';
import { VariableTypeSelect } from './VariableTypeSelect';
import styles from './UnifiedFieldPicker.module.css';

export interface UnifiedFieldPickerProps {
  fieldKey: string;
  binding?: UnifiedFieldBinding;
  textValue?: string;
  options?: string[];
  flowVariables: string[];
  upstreamNodes: UpstreamNodeOption[];
  hasWiredIn?: boolean;
  fileKind?: LocalFilePickerKind;
  placeholder?: string;
  multiline?: boolean;
  onChangeBinding: (fieldKey: string, nextBinding: UnifiedFieldBinding) => void;
  onChangeTextValue?: (fieldKey: string, nextValue: string) => void;
  onClearBinding?: (fieldKey: string) => void;
}

function hasMatchingJsonNodes(nodes: JsonTreeNode[], q: string): boolean {
  for (const node of nodes) {
    if (
      node.key.toLowerCase().includes(q) ||
      node.path.toLowerCase().includes(q) ||
      (node.preview && node.preview.toLowerCase().includes(q))
    ) {
      return true;
    }
    if (node.children.length > 0 && hasMatchingJsonNodes(node.children, q)) {
      return true;
    }
  }
  return false;
}

function hasMatchingJsonField(sample: unknown, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return hasMatchingJsonNodes(buildJsonTree(sample), q);
}

interface UpstreamNodeSectionProps {
  upstream: UpstreamNodeOption;
  isExpanded: boolean;
  selectedNodeId: string;
  selectedPath: string;
  filterQuery?: string;
  onToggleExpand: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onSelectNodeField: (nodeId: string, path: string) => void;
}

const UpstreamNodeSection: React.FC<UpstreamNodeSectionProps> = ({
  upstream,
  isExpanded,
  selectedNodeId,
  selectedPath,
  filterQuery = '',
  onToggleExpand,
  onSelectNodeField,
}) => {
  const isNodeSelected = selectedNodeId === upstream.nodeId;
  const isWholePrimarySelected = isNodeSelected && !selectedPath;

  const handlePickPath = useCallback(
    (path: string) => {
      onSelectNodeField(upstream.nodeId, path);
    },
    [onSelectNodeField, upstream.nodeId],
  );

  const handlePickWholePrimary = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      onSelectNodeField(upstream.nodeId, '');
    },
    [onSelectNodeField, upstream.nodeId],
  );

  return (
    <div
      className={`${styles.upstreamGroup} ${
        isNodeSelected ? styles.upstreamGroupSelected : ''
      }`}
    >
      <button
        type="button"
        className={styles.upstreamGroupHeader}
        data-upstream-id={upstream.nodeId}
        onClick={onToggleExpand}
        aria-expanded={isExpanded}
      >
        <span className={styles.upstreamGroupLeft}>
          {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span className={styles.upstreamGroupLabel} title={upstream.label}>
            {upstream.label}
          </span>
        </span>
        <span
          className={`${styles.upstreamOriginBadge} ${
            upstream.origin === 'schema' ? styles.upstreamOriginSchema : ''
          }`}
        >
          {upstream.origin === 'runtime' ? 'Đã chạy' : 'Schema'}
        </span>
      </button>

      {isExpanded && (
        <div className={styles.upstreamGroupBody}>
          <button
            type="button"
            className={`${styles.upstreamPickWholeBtn} ${
              isWholePrimarySelected ? styles.upstreamPickWholeBtnActive : ''
            }`}
            onClick={handlePickWholePrimary}
            title={`Dùng kết quả chính của "${upstream.label}"`}
          >
            <Link2 size={11} />
            <span>Kết quả chính ({upstream.label})</span>
          </button>

          <JsonTreePicker
            data={upstream.sample}
            origin={upstream.origin}
            sourceLabel={upstream.label}
            selectedPath={isNodeSelected ? selectedPath : ''}
            embedded
            filterQuery={filterQuery}
            onSelectPath={handlePickPath}
          />
        </div>
      )}
    </div>
  );
};

export const UnifiedFieldPicker: React.FC<UnifiedFieldPickerProps> = ({
  fieldKey,
  binding,
  textValue,
  options,
  flowVariables,
  upstreamNodes,
  hasWiredIn = false,
  fileKind = 'all',
  placeholder,
  multiline = false,
  onChangeBinding,
  onChangeTextValue,
  onClearBinding,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [fileDropdownOpen, setFileDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [projectFiles, setProjectFiles] = useState<Array<{ relativePath: string; name: string }>>([]);
  const [loadingProjectFiles, setLoadingProjectFiles] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const refSearchInputRef = useRef<HTMLInputElement>(null);

  const resolvedMode = resolveVariableMode(binding);
  const isRefMode = resolvedMode === 'ref' || resolvedMode === 'json';
  const isFileMode = resolvedMode === 'file';
  const isDateTimeMode = resolvedMode === 'datetime';

  const currentTextValue = useMemo(() => {
    if (textValue !== undefined) return textValue;
    if (binding?.value !== undefined && binding?.value !== null) {
      return String(binding.value);
    }
    return '';
  }, [binding?.value, textValue]);

  const effectivePlaceholder = useMemo(() => {
    if (placeholder) return placeholder;
    return 'Nhập giá trị tĩnh (hoặc bấm Aa → Select)...';
  }, [placeholder]);

  const activeUpstreamNodeId = useMemo(() => {
    const rawId = String(binding?.nodeId || '').trim();
    if (rawId) return rawId;
    if (resolvedMode === 'json' && upstreamNodes.length > 0) {
      return upstreamNodes[0].nodeId;
    }
    return '';
  }, [binding?.nodeId, resolvedMode, upstreamNodes]);

  const activeUpstreamLabel = useMemo(() => {
    if (!activeUpstreamNodeId) return '';
    const found = upstreamNodes.find((u) => u.nodeId === activeUpstreamNodeId);
    return found?.label || activeUpstreamNodeId;
  }, [activeUpstreamNodeId, upstreamNodes]);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setPopoverOpen(false);
        setSearchQuery('');
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
        setSearchQuery('');
      }
    };
    document.addEventListener('pointerdown', handleOutsideMouseDown, true);
    document.addEventListener('mousedown', handleOutsideMouseDown, true);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleOutsideMouseDown, true);
      document.removeEventListener('mousedown', handleOutsideMouseDown, true);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [popoverOpen]);

  useEffect(() => {
    if (!isFileMode) return;
    const api = window.podcastStudioApi;
    if (!api) return;
    let cancelled = false;
    setLoadingProjectFiles(true);

    const loadFiles = async () => {
      try {
        const merged = new Map<string, { relativePath: string; name: string }>();
        if (fileKind === 'image') {
          const images = (await api.listProjectImageFiles?.()) || [];
          for (const item of images) {
            merged.set(item.relativePath, {
              relativePath: item.relativePath,
              name: item.name,
            });
          }
        } else if (fileKind === 'audio') {
          const audioFiles = (await api.listProjectAudioFiles?.()) || [];
          for (const item of audioFiles) {
            merged.set(item.relativePath, {
              relativePath: item.relativePath,
              name: item.name,
            });
          }
        } else if (fileKind === 'text' || fileKind === 'srt') {
          const texts = (await api.listProjectTextFiles?.()) || [];
          for (const item of texts) {
            if (fileKind === 'srt' && item.extension.toLowerCase() !== '.srt') {
              continue;
            }
            merged.set(item.relativePath, {
              relativePath: item.relativePath,
              name: item.name,
            });
          }
        } else {
          const [texts, images, rootEntries] = await Promise.all([
            api.listProjectTextFiles?.() ?? Promise.resolve([]),
            api.listProjectImageFiles?.() ?? Promise.resolve([]),
            api.listProjectFiles?.('') ?? Promise.resolve([]),
          ]);
          for (const item of [...texts, ...images]) {
            merged.set(item.relativePath, {
              relativePath: item.relativePath,
              name: item.name,
            });
          }
          for (const entry of rootEntries) {
            if (entry.type === 'file' && !merged.has(entry.relativePath)) {
              merged.set(entry.relativePath, {
                relativePath: entry.relativePath,
                name: entry.name,
              });
            }
          }
        }
        if (!cancelled) {
          setProjectFiles(
            Array.from(merged.values()).sort((a, b) =>
              a.relativePath.localeCompare(b.relativePath),
            ),
          );
        }
      } catch (err) {
        console.error('[UnifiedFieldPicker] Không tải được tệp trong dự án:', err);
      } finally {
        if (!cancelled) {
          setLoadingProjectFiles(false);
        }
      }
    };

    void loadFiles();
    return () => {
      cancelled = true;
    };
  }, [fileDropdownOpen, fileKind, isFileMode]);

  const pickLocalFile = useCallback(
    async (baseBinding: UnifiedFieldBinding, defaultPathCandidate?: string) => {
      const chooseFn = window.podcastStudioApi?.chooseLocalFile;
      if (!chooseFn) return;
      try {
        const result = await chooseFn({
          kind: fileKind,
          defaultPath: defaultPathCandidate?.trim() || undefined,
        });
        if (!result?.canceled && result?.filePath) {
          onChangeBinding(fieldKey, {
            ...baseBinding,
            mode: 'file',
            value: result.filePath,
          });
        }
      } catch (err) {
        console.error('[UnifiedFieldPicker] Không mở được hộp thoại chọn tệp:', err);
      }
    },
    [fieldKey, fileKind, onChangeBinding],
  );

  const handleSelectMode = useCallback(
    (_varKey: string, nextMode: ScenarioVariableMode) => {
      const targetMode: ScenarioVariableMode =
        nextMode === 'json' ? 'ref' : nextMode;
      const nextBinding: UnifiedFieldBinding = {
        ...(binding || {}),
        mode: targetMode,
      };
      if (targetMode === 'ref' && !nextBinding.nodeId && upstreamNodes.length > 0) {
        nextBinding.nodeId = upstreamNodes[0].nodeId;
      }
      if (targetMode === 'datetime') {
        if (!nextBinding.dateFormat) {
          nextBinding.dateFormat = 'DD/MM/YYYY';
        }
        if (nextBinding.value !== undefined && !parseDateTimeInputValue(nextBinding.value)) {
          nextBinding.value = undefined;
        }
        onChangeBinding(fieldKey, nextBinding);
        setPopoverOpen(true);
        setSearchQuery('');
        return;
      }
      if (targetMode === 'file') {
        const existingPath = String(
          nextBinding.value ?? (textValue !== undefined ? textValue : ''),
        ).trim();
        if (existingPath && nextBinding.value === undefined) {
          nextBinding.value = existingPath;
        }
        onChangeBinding(fieldKey, nextBinding);
        setPopoverOpen(false);
        setSearchQuery('');
        return;
      }
      onChangeBinding(fieldKey, nextBinding);
      if (targetMode === 'ref') {
        setPopoverOpen(true);
        setSearchQuery('');
      } else {
        setPopoverOpen(false);
        setSearchQuery('');
      }
    },
    [binding, fieldKey, onChangeBinding, textValue, upstreamNodes],
  );

  const handleFileSelectOpenChange = useCallback((nextOpen: boolean) => {
    setFileDropdownOpen(nextOpen);
  }, []);

  const handleBrowseLocalFileClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      void pickLocalFile(
        {
          ...(binding || {}),
          mode: 'file',
        },
        currentTextValue,
      );
    },
    [binding, currentTextValue, pickLocalFile],
  );

  const handleFileSelectChange = useCallback(
    (nextVal: string) => {
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'file',
        value: nextVal,
      });
    },
    [binding, fieldKey, onChangeBinding],
  );

  useEffect(() => {
    if (!popoverOpen || !isRefMode) return;
    const rafId = window.requestAnimationFrame(() => {
      refSearchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isRefMode, popoverOpen]);

  const handleTogglePopover = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setPopoverOpen((prev) => !prev);
      setSearchQuery('');
    },
    [],
  );

  const handleOpenRefSearch = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      if (!popoverOpen) {
        setPopoverOpen(true);
        setSearchQuery('');
      }
    },
    [popoverOpen],
  );

  const handleRefSearchKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setPopoverOpen(false);
        setSearchQuery('');
      }
    },
    [],
  );

  const handleClosePopover = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setPopoverOpen(false);
      setSearchQuery('');
    },
    [],
  );

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleClearSearch = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setSearchQuery('');
    },
    [],
  );

  const handleToggleNodeSection = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const targetId = event.currentTarget.dataset.upstreamId;
      if (!targetId) return;
      setCollapsedNodes((prev) => {
        const idx = upstreamNodes.findIndex((u) => u.nodeId === targetId);
        const defaultOpen =
          targetId === activeUpstreamNodeId ||
          (!activeUpstreamNodeId && idx === 0);
        const currOpen = prev[targetId] !== undefined ? prev[targetId] : defaultOpen;
        return {
          ...prev,
          [targetId]: !currOpen,
        };
      });
    },
    [activeUpstreamNodeId, upstreamNodes],
  );

  const handleSelectNodeField = useCallback(
    (nodeId: string, path: string) => {
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'ref',
        nodeId,
        path,
      });
      setPopoverOpen(false);
      setSearchQuery('');
    },
    [binding, fieldKey, onChangeBinding],
  );

  const handleManualPathCommit = useCallback(
    (nextPath: string) => {
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: binding?.mode === 'json' ? 'json' : 'ref',
        nodeId: activeUpstreamNodeId || undefined,
        path: nextPath.trim(),
      });
    },
    [activeUpstreamNodeId, binding, fieldKey, onChangeBinding],
  );

  const handleClear = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setPopoverOpen(false);
      setSearchQuery('');
      if (onClearBinding) {
        onClearBinding(fieldKey);
      } else {
        onChangeBinding(fieldKey, { mode: 'string', value: '' });
      }
    },
    [fieldKey, onChangeBinding, onClearBinding],
  );

  const handleTextCommit = useCallback(
    (nextVal: string) => {
      if (onChangeTextValue) {
        onChangeTextValue(fieldKey, nextVal);
      } else {
        onChangeBinding(fieldKey, {
          ...(binding || {}),
          mode: resolvedMode,
          value: nextVal,
        });
      }
    },
    [binding, fieldKey, onChangeBinding, onChangeTextValue, resolvedMode],
  );

  const handleNumberChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      if (onChangeTextValue) {
        onChangeTextValue(fieldKey, nextVal);
      } else {
        onChangeBinding(fieldKey, {
          ...(binding || {}),
          mode: 'number',
          value: nextVal,
        });
      }
    },
    [binding, fieldKey, onChangeBinding, onChangeTextValue],
  );

  const searchableOptions = useMemo<SearchableSelectOption[]>(
    () => (options || []).map((opt) => ({ value: opt, label: opt })),
    [options],
  );

  const projectFileSelectOptions = useMemo<SearchableSelectOption[]>(
    () =>
      projectFiles.map((file) => ({
        value: file.relativePath,
        label: file.relativePath,
        keywords: file.name,
      })),
    [projectFiles],
  );

  const handleSelectOptionChange = useCallback(
    (nextVal: string) => {
      if (onChangeTextValue) {
        onChangeTextValue(fieldKey, nextVal);
      } else {
        onChangeBinding(fieldKey, {
          ...(binding || {}),
          mode: 'string',
          value: nextVal,
        });
      }
    },
    [binding, fieldKey, onChangeBinding, onChangeTextValue],
  );

  const handleToggleBoolean = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const nextBool = !isTruthyVariableValue(currentTextValue);
      if (onChangeTextValue) {
        onChangeTextValue(fieldKey, nextBool ? 'true' : 'false');
      } else {
        onChangeBinding(fieldKey, {
          ...(binding || {}),
          mode: 'boolean',
          value: nextBool,
        });
      }
    },
    [binding, currentTextValue, fieldKey, onChangeBinding, onChangeTextValue],
  );

  const handleVariableNameChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'variable',
        variableName: event.target.value,
      });
    },
    [binding, fieldKey, onChangeBinding],
  );

  const currentDateFormat: ScenarioDateTimeFormat =
    binding?.dateFormat || 'DD/MM/YYYY';
  const datePickerInputType = resolveDateTimePickerInputType(currentDateFormat);
  const datePickerInputValue = useMemo(
    () => toDatePickerInputValue(binding?.value, currentDateFormat),
    [binding?.value, currentDateFormat],
  );
  const dateTimePreview = useMemo(
    () =>
      resolveDateTimeBindingPreview({
        value: binding?.value,
        dateFormat: currentDateFormat,
      }),
    [binding?.value, currentDateFormat],
  );

  const handleDatePickerValueChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'datetime',
        dateFormat: currentDateFormat,
        value: nextVal || undefined,
      });
    },
    [binding, currentDateFormat, fieldKey, onChangeBinding],
  );

  const handleFillNowDateTime = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const yyyy = String(now.getFullYear());
      const mm = pad(now.getMonth() + 1);
      const dd = pad(now.getDate());
      const hh = pad(now.getHours());
      const min = pad(now.getMinutes());
      const nextRaw =
        datePickerInputType === 'time'
          ? `${hh}:${min}`
          : datePickerInputType === 'datetime-local'
            ? `${yyyy}-${mm}-${dd}T${hh}:${min}`
            : `${yyyy}-${mm}-${dd}`;
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'datetime',
        dateFormat: currentDateFormat,
        value: nextRaw,
      });
    },
    [binding, currentDateFormat, datePickerInputType, fieldKey, onChangeBinding],
  );

  const handleUseRuntimeNowDateTime = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'datetime',
        dateFormat: currentDateFormat,
        value: undefined,
      });
    },
    [binding, currentDateFormat, fieldKey, onChangeBinding],
  );

  const handleDateFormatChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'datetime',
        dateFormat: event.target.value as ScenarioDateTimeFormat,
      });
    },
    [binding, fieldKey, onChangeBinding],
  );

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const visibleUpstreams = useMemo(() => {
    if (!trimmedQuery) {
      return upstreamNodes.map((upstream) => ({
        upstream,
        fieldFilter: '',
      }));
    }
    const matched: Array<{
      upstream: UpstreamNodeOption;
      fieldFilter: string;
    }> = [];
    for (const upstream of upstreamNodes) {
      const labelMatch = upstream.label.toLowerCase().includes(trimmedQuery);
      if (labelMatch) {
        matched.push({ upstream, fieldFilter: '' });
      } else if (hasMatchingJsonField(upstream.sample, trimmedQuery)) {
        matched.push({ upstream, fieldFilter: trimmedQuery });
      }
    }
    return matched;
  }, [trimmedQuery, upstreamNodes]);

  const isBoolTrue = isTruthyVariableValue(currentTextValue);
  const selectedVarName = String(binding?.variableName || '');
  const hasUnknownVar =
    Boolean(selectedVarName) && !flowVariables.includes(selectedVarName);
  const hasBindingConfigured = Boolean(
    binding &&
      (binding.mode !== 'string' ||
        (binding.value !== undefined && String(binding.value) !== '')),
  );

  return (
    <div ref={wrapRef} className={`${styles.pickerWrap} nodrag`}>
      <div
        className={`${styles.splitRow} ${
          resolvedMode === 'string' && multiline && !(options && options.length > 0)
            ? styles.splitRowMultiline
            : ''
        }`}
      >
        <VariableTypeSelect
          mode={resolvedMode}
          varName={fieldKey}
          preferRefMode
          onSelectMode={handleSelectMode}
        />

        {isRefMode ? (
          popoverOpen ? (
            <div className={styles.refInlineControl} onClick={handleOpenRefSearch}>
              <input
                ref={refSearchInputRef}
                type="text"
                className={`${styles.refInlineSearchInput} nokey`}
                value={searchQuery}
                onChange={handleSearchChange}
                onKeyDown={handleRefSearchKeyDown}
                placeholder={
                  activeUpstreamLabel
                    ? `Tìm trường (${activeUpstreamLabel})...`
                    : 'Chọn hoặc gõ tìm block, trường...'
                }
                aria-label="Tìm block hoặc trường dữ liệu"
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.refInlineIconBtn}
                  onClick={handleClearSearch}
                  title="Xóa từ khóa tìm kiếm"
                  aria-label="Xóa từ khóa tìm kiếm"
                >
                  <X size={11} />
                </button>
              )}
              <button
                type="button"
                className={styles.refInlineIconBtn}
                onClick={handleClosePopover}
                aria-label="Đóng danh sách nguồn dữ liệu"
                tabIndex={-1}
              >
                <ChevronDown
                  size={12}
                  className={`${styles.refChevron} ${styles.refChevronOpen}`}
                />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={styles.refTriggerBtn}
              onClick={handleTogglePopover}
              aria-expanded={false}
              title={
                activeUpstreamLabel
                  ? `${activeUpstreamLabel} › ${binding?.path || '(kết quả chính)'}`
                  : 'Chọn field từ block phía trước'
              }
            >
              <span className={styles.refTriggerSummary}>
                {activeUpstreamLabel ? (
                  <>
                    <span className={styles.refNodeChip}>{activeUpstreamLabel}</span>
                    <span className={styles.refPathText}>
                      {binding?.path ? `› ${binding.path}` : '› chính'}
                    </span>
                  </>
                ) : binding?.path ? (
                  <span className={styles.refPathText}>{binding.path}</span>
                ) : (
                  <span className={styles.refPlaceholder}>
                    Chọn hoặc gõ tìm nguồn...
                  </span>
                )}
              </span>
              <ChevronDown size={12} className={styles.refChevron} />
            </button>
          )
        ) : resolvedMode === 'variable' ? (
          <select
            className={styles.selectInput}
            value={selectedVarName}
            onChange={handleVariableNameChange}
            aria-label={`Chọn biến Flow cho ${fieldKey}`}
          >
            <option value="">-- Chọn biến --</option>
            {hasUnknownVar && (
              <option value={selectedVarName}>
                {selectedVarName} (chưa khai báo)
              </option>
            )}
            {flowVariables.map((flowVar) => (
              <option key={flowVar} value={flowVar}>
                vars.{flowVar}
              </option>
            ))}
          </select>
        ) : resolvedMode === 'datetime' ? (
          <button
            type="button"
            className={styles.refTriggerBtn}
            onClick={handleTogglePopover}
            aria-expanded={popoverOpen}
            title={
              dateTimePreview.isFixed
                ? `Ngày/giờ cố định: ${dateTimePreview.formattedText} (${currentDateFormat})`
                : `Tự động lấy ngày/giờ lúc chạy Flow (${currentDateFormat}) — bấm để chọn lịch`
            }
          >
            <span className={styles.refTriggerSummary}>
              <Calendar size={12} className={styles.dateTriggerIcon} />
              {dateTimePreview.isFixed ? (
                <span className={styles.dateTriggerValue}>
                  {dateTimePreview.formattedText}
                </span>
              ) : (
                <span className={styles.refPlaceholder}>
                  Lúc chạy · {currentDateFormat}
                </span>
              )}
            </span>
            <ChevronDown size={11} className={styles.refChevron} />
          </button>
        ) : resolvedMode === 'boolean' ? (
          <button
            type="button"
            className={`${styles.boolBtn} ${isBoolTrue ? styles.boolBtnTrue : ''}`}
            onClick={handleToggleBoolean}
            aria-pressed={isBoolTrue}
          >
            <span>{isBoolTrue ? 'true' : 'false'}</span>
            <span className={styles.boolSwitch} />
          </button>
        ) : resolvedMode === 'file' ? (
          <>
            <SearchableSelect
              embedded
              value={currentTextValue}
              options={projectFileSelectOptions}
              placeholder="Chọn hoặc gõ tên tệp..."
              emptyText={
                loadingProjectFiles
                  ? 'Đang tải danh sách tệp...'
                  : 'Không có tệp phù hợp trong dự án.'
              }
              ariaLabel={`Chọn tệp trong dự án cho ${fieldKey}`}
              allowCustomValue
              onOpenChange={handleFileSelectOpenChange}
              onChange={handleFileSelectChange}
            />
            <button
              type="button"
              className={styles.fileBrowseBtn}
              onClick={handleBrowseLocalFileClick}
              title="Chọn tệp từ máy (Finder / Explorer)..."
              aria-label={`Chọn tệp từ máy cho ${fieldKey}`}
            >
              <FolderOpen size={12} />
            </button>
          </>
        ) : resolvedMode === 'number' ? (
          <input
            type="number"
            className={`${styles.textInput} nokey`}
            value={currentTextValue}
            onChange={handleNumberChange}
            placeholder="0"
          />
        ) : options && options.length > 0 ? (
          <SearchableSelect
            embedded
            value={currentTextValue || options[0] || ''}
            options={searchableOptions}
            placeholder="Chọn hoặc gõ tìm giá trị..."
            ariaLabel={`Chọn giá trị cho ${fieldKey}`}
            onChange={handleSelectOptionChange}
          />
        ) : multiline ? (
          <FlowImeTextarea
            rows={2}
            className={styles.textArea}
            value={currentTextValue}
            onCommitValue={handleTextCommit}
            placeholder={effectivePlaceholder}
          />
        ) : (
          <FlowImeInput
            type="text"
            className={styles.textInput}
            value={currentTextValue}
            onCommitValue={handleTextCommit}
            placeholder={effectivePlaceholder}
          />
        )}

        {onClearBinding && (hasBindingConfigured || hasWiredIn) && (
          <button
            type="button"
            className={styles.clearBtn}
            onClick={handleClear}
            title="Xóa nguồn dữ liệu (để trống)"
            aria-label={`Xóa binding cho ${fieldKey}`}
          >
            <RotateCcw size={10} />
          </button>
        )}
      </div>

      {isDateTimeMode && popoverOpen && (
        <div className={styles.refPopover} data-flow-wheel-lock="true">
          <div className={styles.refPopoverHeader}>
            <span className={styles.refPopoverTitle}>Chọn ngày / giờ</span>
            <span className={styles.refPopoverActions}>
              {dateTimePreview.isFixed && (
                <button
                  type="button"
                  className={styles.refResetWiredBtn}
                  onClick={handleUseRuntimeNowDateTime}
                  title="Chuyển về tự động lấy thời điểm lúc chạy Flow"
                >
                  Lúc chạy
                </button>
              )}
              <button
                type="button"
                className={styles.refCloseBtn}
                onClick={handleClosePopover}
                aria-label="Đóng bộ chọn ngày giờ"
              >
                <X size={12} />
              </button>
            </span>
          </div>

          <div className={styles.datePopoverBody}>
            <div className={styles.dateFieldHeader}>
              <span className={styles.dateFieldLabel}>
                {datePickerInputType === 'time'
                  ? 'Chọn giờ cụ thể'
                  : datePickerInputType === 'datetime-local'
                    ? 'Chọn ngày & giờ cụ thể'
                    : 'Chọn ngày cụ thể'}
              </span>
              <button
                type="button"
                className={styles.dateQuickBtn}
                onClick={handleFillNowDateTime}
              >
                {datePickerInputType === 'time' ? 'Bây giờ' : 'Hôm nay'}
              </button>
            </div>
            <input
              type={datePickerInputType}
              className={`${styles.dateNativeInput} nokey`}
              value={datePickerInputValue}
              onChange={handleDatePickerValueChange}
              aria-label={`Chọn ngày giờ cho ${fieldKey}`}
            />

            <div className={styles.dateFieldHeader}>
              <span className={styles.dateFieldLabel}>Định dạng xuất</span>
            </div>
            <select
              className={styles.dateFormatSelect}
              value={currentDateFormat}
              onChange={handleDateFormatChange}
              aria-label={`Chọn định dạng ngày giờ cho ${fieldKey}`}
            >
              {DATE_TIME_FORMAT_OPTIONS.map((fmt) => (
                <option key={fmt.value} value={fmt.value}>
                  {fmt.label} ({formatDateTimePreset(fmt.value)})
                </option>
              ))}
            </select>

            <div className={styles.datePreviewLine}>
              {dateTimePreview.isFixed ? (
                <>
                  <span>Kết quả:</span>
                  <strong>{dateTimePreview.formattedText}</strong>
                </>
              ) : (
                <span>
                  Chưa chốt ngày — tự lấy giờ lúc chạy ({dateTimePreview.formattedText})
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {isRefMode && popoverOpen && (
        <div className={styles.refPopover} data-flow-wheel-lock="true">
          <div className={styles.refNodesList}>
            {upstreamNodes.length === 0 ? (
              <div className={styles.refEmpty}>
                Chưa có block nào nối vào phía trước. Hãy nối dây từ block trước
                vào cổng <code>in</code> để duyệt cây Output Schema.
              </div>
            ) : visibleUpstreams.length === 0 ? (
              <div className={styles.refEmpty}>
                Không tìm thấy block hoặc trường nào khớp.
              </div>
            ) : (
              visibleUpstreams.map(({ upstream, fieldFilter }, idx) => {
                const defaultOpen =
                  upstream.nodeId === activeUpstreamNodeId ||
                  (!activeUpstreamNodeId && idx === 0);
                const isExpanded = trimmedQuery
                  ? true
                  : collapsedNodes[upstream.nodeId] !== undefined
                    ? collapsedNodes[upstream.nodeId]
                    : defaultOpen;

                return (
                  <UpstreamNodeSection
                    key={upstream.nodeId}
                    upstream={upstream}
                    isExpanded={isExpanded}
                    selectedNodeId={activeUpstreamNodeId}
                    selectedPath={String(binding?.path || '')}
                    filterQuery={fieldFilter}
                    onToggleExpand={handleToggleNodeSection}
                    onSelectNodeField={handleSelectNodeField}
                  />
                );
              })
            )}
          </div>

          <div className={styles.refFooter}>
            <span className={styles.refFooterLabel}>Path:</span>
            <FlowImeInput
              type="text"
              className={styles.refFooterInput}
              value={String(binding?.path || '')}
              onCommitValue={handleManualPathCommit}
              placeholder="vd: script.prompt_a (trống = chính)"
            />
          </div>
        </div>
      )}
    </div>
  );
};
