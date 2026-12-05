import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  FolderOpen,
  Link2,
  RotateCcw,
  Search,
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
  isTruthyVariableValue,
  resolveVariableMode,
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
            <span>Dùng kết quả chính của &ldquo;{upstream.label}&rdquo;</span>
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
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [projectFiles, setProjectFiles] = useState<Array<{ relativePath: string; name: string }>>([]);
  const [loadingProjectFiles, setLoadingProjectFiles] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const resolvedMode = resolveVariableMode(binding);
  const isRefMode = resolvedMode === 'ref' || resolvedMode === 'json';
  const isFileMode = resolvedMode === 'file';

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
    document.addEventListener('mousedown', handleOutsideMouseDown);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideMouseDown);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [popoverOpen]);

  useEffect(() => {
    if (!isFileMode || !popoverOpen) return;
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
  }, [fileKind, isFileMode, popoverOpen]);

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
      if (targetMode === 'datetime' && !nextBinding.dateFormat) {
        nextBinding.dateFormat = 'DD/MM/YYYY';
      }
      if (targetMode === 'file') {
        const existingPath = String(
          nextBinding.value ?? (textValue !== undefined ? textValue : ''),
        ).trim();
        if (existingPath && nextBinding.value === undefined) {
          nextBinding.value = existingPath;
        }
        onChangeBinding(fieldKey, nextBinding);
        setPopoverOpen(true);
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

  const handleToggleFilePopoverClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setPopoverOpen((prev) => {
        if (!prev) setSearchQuery('');
        return !prev;
      });
    },
    [],
  );

  const handleBrowseLocalFileClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setPopoverOpen(false);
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

  const handleSelectProjectFile = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const relativePath = event.currentTarget.dataset.relativePath;
      if (!relativePath) return;
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'file',
        value: relativePath,
      });
      setPopoverOpen(false);
      setSearchQuery('');
    },
    [binding, fieldKey, onChangeBinding],
  );

  const handleFileTextCommit = useCallback(
    (nextVal: string) => {
      onChangeBinding(fieldKey, {
        ...(binding || {}),
        mode: 'file',
        value: nextVal,
      });
    },
    [binding, fieldKey, onChangeBinding],
  );

  const handleTogglePopover = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setPopoverOpen((prev) => !prev);
      setSearchQuery('');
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
          <button
            type="button"
            className={styles.refTriggerBtn}
            onClick={handleTogglePopover}
            aria-expanded={popoverOpen}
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
                  Chọn field từ block trước...
                </span>
              )}
            </span>
            <ChevronDown size={11} className={styles.refChevron} />
          </button>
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
          <select
            className={styles.selectInput}
            value={binding?.dateFormat || 'DD/MM/YYYY'}
            onChange={handleDateFormatChange}
            aria-label={`Chọn định dạng ngày giờ cho ${fieldKey}`}
          >
            {DATE_TIME_FORMAT_OPTIONS.map((fmt) => (
              <option key={fmt.value} value={fmt.value}>
                {fmt.label}
              </option>
            ))}
          </select>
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
            <FlowImeInput
              type="text"
              className={styles.filePathInput}
              value={currentTextValue}
              onCommitValue={handleFileTextCommit}
              placeholder="Chọn tệp hoặc dán đường dẫn..."
            />
            <button
              type="button"
              className={styles.fileBrowseBtn}
              onClick={handleToggleFilePopoverClick}
              title="Chọn tệp trong dự án hoặc từ máy"
              aria-label={`Chọn tệp cho ${fieldKey}`}
            >
              <FolderOpen size={11} />
              <span>Chọn</span>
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
            placeholder="-- Chọn giá trị --"
            searchPlaceholder="Tìm giá trị..."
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

        {onClearBinding && hasBindingConfigured && (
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

      {isFileMode && popoverOpen && (
        <div className={styles.refPopover} data-flow-wheel-lock="true">
          <div className={styles.refPopoverHeader}>
            <span className={styles.refPopoverTitle}>Chọn tệp</span>
            <span className={styles.refPopoverActions}>
              {onClearBinding && hasBindingConfigured && (
                <button
                  type="button"
                  className={styles.refResetWiredBtn}
                  onClick={handleClear}
                  title="Xóa tệp đã chọn"
                >
                  Xóa
                </button>
              )}
              <button
                type="button"
                className={styles.refCloseBtn}
                onClick={handleClosePopover}
                aria-label="Đóng chọn tệp"
              >
                <X size={12} />
              </button>
            </span>
          </div>

          <div className={styles.fileExternalBtnWrap}>
            <button
              type="button"
              className={styles.fileExternalBtn}
              onClick={handleBrowseLocalFileClick}
            >
              <FolderOpen size={13} />
              <span>Chọn tệp từ máy (Finder / Explorer)...</span>
            </button>
          </div>

          <div className={styles.fileSectionLabel}>Tệp trong dự án</div>

          {projectFiles.length > 0 && (
            <div className={styles.refSearchBar}>
              <Search size={11} className={styles.refSearchIcon} />
              <input
                type="text"
                className={`${styles.refSearchInput} nokey`}
                value={searchQuery}
                onChange={handleSearchChange}
                placeholder="Tìm tệp trong dự án..."
                aria-label="Tìm tệp trong dự án"
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.refSearchClearBtn}
                  onClick={handleClearSearch}
                  aria-label="Xóa từ khóa tìm kiếm"
                >
                  <X size={10} />
                </button>
              )}
            </div>
          )}

          <div className={styles.refNodesList}>
            {loadingProjectFiles ? (
              <div className={styles.refEmpty}>Đang tải danh sách tệp...</div>
            ) : projectFiles.length === 0 ? (
              <div className={styles.refEmpty}>
                Dự án chưa có tệp phù hợp. Bạn có thể chọn tệp từ máy ở nút phía trên.
              </div>
            ) : (
              (() => {
                const q = searchQuery.trim().toLowerCase();
                const filtered = q
                  ? projectFiles.filter(
                      (f) =>
                        f.relativePath.toLowerCase().includes(q) ||
                        f.name.toLowerCase().includes(q),
                    )
                  : projectFiles;
                if (filtered.length === 0) {
                  return (
                    <div className={styles.refEmpty}>
                      Không tìm thấy tệp nào khớp trong dự án.
                    </div>
                  );
                }
                return filtered.map((file) => {
                  const isActive = currentTextValue.trim() === file.relativePath;
                  return (
                    <button
                      key={file.relativePath}
                      type="button"
                      className={`${styles.fileProjectItem} ${
                        isActive ? styles.fileProjectItemActive : ''
                      }`}
                      data-relative-path={file.relativePath}
                      onClick={handleSelectProjectFile}
                      title={file.relativePath}
                    >
                      <FileText size={12} />
                      <span className={styles.fileProjectPath}>{file.relativePath}</span>
                    </button>
                  );
                });
              })()
            )}
          </div>
        </div>
      )}

      {isRefMode && popoverOpen && (
        <div className={styles.refPopover} data-flow-wheel-lock="true">
          <div className={styles.refPopoverHeader}>
            <span
              className={styles.refPopoverTitle}
              title="Chọn nguồn dữ liệu từ block trước"
            >
              Nguồn dữ liệu
            </span>
            <span className={styles.refPopoverActions}>
              {onClearBinding && (hasWiredIn || hasBindingConfigured) && (
                <button
                  type="button"
                  className={styles.refResetWiredBtn}
                  onClick={handleClear}
                  title="Xóa nguồn dữ liệu (để trống)"
                >
                  Xóa nguồn
                </button>
              )}
              <button
                type="button"
                className={styles.refCloseBtn}
                onClick={handleClosePopover}
                aria-label="Đóng chọn nguồn dữ liệu"
              >
                <X size={12} />
              </button>
            </span>
          </div>

          {upstreamNodes.length > 0 && (
            <div className={styles.refSearchBar}>
              <Search size={11} className={styles.refSearchIcon} />
              <input
                type="text"
                className={`${styles.refSearchInput} nokey`}
                value={searchQuery}
                onChange={handleSearchChange}
                placeholder="Tìm block hoặc trường dữ liệu..."
                aria-label="Tìm block hoặc trường dữ liệu"
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.refSearchClearBtn}
                  onClick={handleClearSearch}
                  aria-label="Xóa từ khóa tìm kiếm"
                >
                  <X size={10} />
                </button>
              )}
            </div>
          )}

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
