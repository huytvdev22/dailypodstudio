import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  Copy,
  ListTree,
  Search,
  Table2,
} from 'lucide-react';
import { parseJsonLenient } from '../utils/jsonPath';
import { buildJsonTableModel } from '../utils/jsonTable';
import styles from './DataTreeViewer.module.css';

export type DataViewerMode = 'tree' | 'table' | 'json';

export interface DataTreeViewerProps {
  data: unknown;
  compact?: boolean;
  emptyText?: string;
  initialView?: DataViewerMode;
  maxHeight?: number;
}

type NodeKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

interface ParsedTreeEntry {
  key: string;
  path: string;
  kind: NodeKind;
  value: unknown;
  childCount: number;
  children: ParsedTreeEntry[];
}

function resolveNodeKind(val: unknown): NodeKind {
  if (val === null || val === undefined) return 'null';
  if (Array.isArray(val)) return 'array';
  if (typeof val === 'object') return 'object';
  if (typeof val === 'number') return 'number';
  if (typeof val === 'boolean') return 'boolean';
  return 'string';
}

function buildDataTreeEntries(
  value: unknown,
  basePath = 'data',
  depth = 0,
): ParsedTreeEntry[] {
  if (depth > 8 || value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item, idx) => {
      const childPath = `${basePath}[${idx}]`;
      const kind = resolveNodeKind(item);
      const children =
        kind === 'object' || kind === 'array'
          ? buildDataTreeEntries(item, childPath, depth + 1)
          : [];
      return {
        key: `[${idx}]`,
        path: childPath,
        kind,
        value: item,
        childCount:
          kind === 'array'
            ? (item as unknown[]).length
            : kind === 'object'
              ? Object.keys(item as Record<string, unknown>).length
              : 0,
        children,
      };
    });
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .slice(0, 100)
      .map(([k, v]) => {
        const safeProp = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k)
          ? `${basePath}.${k}`
          : `${basePath}[${JSON.stringify(k)}]`;
        const kind = resolveNodeKind(v);
        const children =
          kind === 'object' || kind === 'array'
            ? buildDataTreeEntries(v, safeProp, depth + 1)
            : [];
        return {
          key: k,
          path: safeProp,
          kind,
          value: v,
          childCount:
            kind === 'array'
              ? (v as unknown[]).length
              : kind === 'object'
                ? Object.keys(v as Record<string, unknown>).length
                : 0,
          children,
        };
      });
  }
  return [];
}

function filterTreeByQuery(
  entries: ParsedTreeEntry[],
  query: string,
): ParsedTreeEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  const out: ParsedTreeEntry[] = [];
  for (const entry of entries) {
    const keyMatch = entry.key.toLowerCase().includes(q);
    const valMatch =
      entry.kind !== 'object' &&
      entry.kind !== 'array' &&
      String(entry.value ?? '')
        .toLowerCase()
        .includes(q);
    const filteredChildren = filterTreeByQuery(entry.children, q);
    if (keyMatch || valMatch || filteredChildren.length > 0) {
      out.push({
        ...entry,
        children: keyMatch ? entry.children : filteredChildren,
      });
    }
  }
  return out;
}

interface DataTreeBranchProps {
  entry: ParsedTreeEntry;
  depth: number;
  compact: boolean;
  forceOpen: boolean;
  expandedPaths: Record<string, boolean>;
  copiedPath: string | null;
  onToggleExpand: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onCopyEntryValue: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

const DataTreeBranch: React.FC<DataTreeBranchProps> = ({
  entry,
  depth,
  compact,
  forceOpen,
  expandedPaths,
  copiedPath,
  onToggleExpand,
  onCopyEntryValue,
}) => {
  const hasChildren = entry.children.length > 0;
  const defaultOpen = depth < 1;
  const isExpanded = forceOpen
    ? true
    : expandedPaths[entry.path] !== undefined
      ? expandedPaths[entry.path]
      : defaultOpen;

  const [expandedText, setExpandedText] = useState(false);
  const handleToggleLongText = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedText((prev) => !prev);
  }, []);

  const renderValue = () => {
    if (entry.kind === 'object') {
      return (
        <span className={styles.typePill}>
          {'{'}
          {entry.childCount}
          {'}'}
        </span>
      );
    }
    if (entry.kind === 'array') {
      return (
        <span className={`${styles.typePill} ${styles.typePillArray}`}>
          [{entry.childCount}]
        </span>
      );
    }
    if (entry.kind === 'null') {
      return (
        <span className={styles.valNull}>
          {entry.value === undefined ? 'undefined' : 'null'}
        </span>
      );
    }
    if (entry.kind === 'boolean') {
      return <span className={styles.valBoolean}>{String(entry.value)}</span>;
    }
    if (entry.kind === 'number') {
      return <span className={styles.valNumber}>{String(entry.value)}</span>;
    }
    const rawStr = String(entry.value ?? '');
    const limit = compact ? 90 : 180;
    const isLong = rawStr.length > limit;
    const displayStr =
      !isLong || expandedText ? rawStr : `${rawStr.slice(0, limit)}…`;
    return (
      <span className={styles.valStringWrap}>
        <span className={styles.valString}>&quot;{displayStr}&quot;</span>
        {isLong && (
          <button
            type="button"
            className={styles.moreTextBtn}
            onClick={handleToggleLongText}
          >
            {expandedText ? 'Thu gọn' : `Xem hết (${rawStr.length})`}
          </button>
        )}
      </span>
    );
  };

  const isCopied = copiedPath === entry.path;

  return (
    <div className={styles.branchGroup}>
      <div className={styles.branchRow}>
        {hasChildren ? (
          <button
            type="button"
            className={styles.chevronBtn}
            data-tree-path={entry.path}
            data-current-open={isExpanded ? '1' : '0'}
            onClick={onToggleExpand}
            aria-expanded={isExpanded}
          >
            {isExpanded ? (
              <ChevronDown size={12} />
            ) : (
              <ChevronRight size={12} />
            )}
          </button>
        ) : (
          <span className={styles.leafSpacer} />
        )}

        <span className={styles.keyText}>{entry.key}</span>
        <span className={styles.colonText}>:</span>
        <div className={styles.valSlot}>{renderValue()}</div>

        <button
          type="button"
          className={styles.rowCopyBtn}
          data-copy-path={entry.path}
          data-copy-value={
            typeof entry.value === 'string'
              ? entry.value
              : JSON.stringify(entry.value ?? null, null, 2)
          }
          onClick={onCopyEntryValue}
          title={`Sao chép giá trị (${entry.path})`}
        >
          {isCopied ? <Check size={10} /> : <Copy size={10} />}
        </button>
      </div>

      {hasChildren && isExpanded && (
        <div className={styles.branchChildren}>
          {entry.children.map((child) => (
            <DataTreeBranch
              key={child.path}
              entry={child}
              depth={depth + 1}
              compact={compact}
              forceOpen={forceOpen}
              expandedPaths={expandedPaths}
              copiedPath={copiedPath}
              onToggleExpand={onToggleExpand}
              onCopyEntryValue={onCopyEntryValue}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const DataTreeViewer: React.FC<DataTreeViewerProps> = ({
  data,
  compact = false,
  emptyText = 'Chưa có dữ liệu.',
  initialView = 'tree',
  maxHeight,
}) => {
  const [viewMode, setViewMode] = useState<DataViewerMode>(initialView);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>(
    {},
  );
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  useEffect(() => {
    setViewMode(initialView);
  }, [initialView]);

  const normalized = useMemo(() => {
    if (data === null || data === undefined) {
      return { kind: 'empty' as const, structured: null, rawText: '' };
    }
    if (typeof data === 'object') {
      return {
        kind: 'structured' as const,
        structured: data,
        rawText: JSON.stringify(data, null, 2),
      };
    }
    const str = String(data);
    if (!str.trim()) {
      return { kind: 'empty' as const, structured: null, rawText: '' };
    }
    const parsed = parseJsonLenient(str);
    if (parsed.ok && parsed.value && typeof parsed.value === 'object') {
      return {
        kind: 'structured' as const,
        structured: parsed.value,
        rawText: JSON.stringify(parsed.value, null, 2),
      };
    }
    return { kind: 'text' as const, structured: null, rawText: str };
  }, [data]);

  const rootEntries = useMemo(() => {
    if (normalized.kind !== 'structured') return [];
    return buildDataTreeEntries(normalized.structured, 'data', 0);
  }, [normalized]);

  const visibleEntries = useMemo(
    () => filterTreeByQuery(rootEntries, searchQuery),
    [rootEntries, searchQuery],
  );

  const tableModel = useMemo(() => {
    if (normalized.kind !== 'structured' || viewMode !== 'table') {
      return null;
    }
    return buildJsonTableModel(normalized.structured, searchQuery);
  }, [normalized.kind, normalized.structured, searchQuery, viewMode]);

  const handleToggleExpand = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const targetPath = event.currentTarget.dataset.treePath;
      const wasOpen = event.currentTarget.dataset.currentOpen === '1';
      if (!targetPath) return;
      setExpandedPaths((prev) => ({
        ...prev,
        [targetPath]: !wasOpen,
      }));
    },
    [],
  );

  const handleExpandAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    const walk = (list: ParsedTreeEntry[]) => {
      for (const item of list) {
        if (item.children.length > 0) {
          next[item.path] = true;
          walk(item.children);
        }
      }
    };
    walk(rootEntries);
    setExpandedPaths(next);
  }, [rootEntries]);

  const handleCollapseAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    const walk = (list: ParsedTreeEntry[]) => {
      for (const item of list) {
        if (item.children.length > 0) {
          next[item.path] = false;
          walk(item.children);
        }
      }
    };
    walk(rootEntries);
    setExpandedPaths(next);
  }, [rootEntries]);

  const handleCopyEntryValue = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const targetPath = event.currentTarget.dataset.copyPath || '';
      const val = event.currentTarget.dataset.copyValue ?? '';
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(val);
      }
      setCopiedPath(targetPath);
      window.setTimeout(() => setCopiedPath(null), 1200);
    },
    [],
  );

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleSwitchMode = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const m = event.currentTarget.dataset.viewMode;
      if (m === 'tree' || m === 'table' || m === 'json') {
        setViewMode(m);
      }
    },
    [],
  );

  if (normalized.kind === 'empty') {
    return <span className={styles.emptyText}>{emptyText}</span>;
  }

  if (normalized.kind === 'text') {
    return (
      <pre
        className={`${styles.plainTextPre} ${maxHeight ? styles.plainTextScrollable : ''}`}
        style={maxHeight ? { maxHeight } : undefined}
      >
        {normalized.rawText}
      </pre>
    );
  }

  return (
    <div
      className={`${styles.viewerRoot} ${compact ? styles.viewerCompact : ''}`}
    >
      <div className={styles.viewerToolbar}>
        {!compact ? (
          <div className={styles.searchWrap}>
            <Search size={11} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              value={searchQuery}
              onChange={handleSearchChange}
              placeholder="Tìm key / giá trị..."
            />
          </div>
        ) : (
          <span className={styles.compactSummaryBadge}>
            {Array.isArray(normalized.structured)
              ? `Array [${normalized.structured.length}]`
              : `Object {${Object.keys(normalized.structured as Record<string, unknown>).length}}`}
          </span>
        )}

        <div className={styles.toolbarRight}>
          {viewMode === 'tree' && (
            <>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={handleExpandAll}
                title="Mở rộng tất cả"
              >
                <ChevronsUpDown size={11} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={handleCollapseAll}
                title="Thu gọn tất cả"
              >
                <ChevronsDownUp size={11} />
              </button>
            </>
          )}
          <div className={styles.modeSwitch}>
            <button
              type="button"
              data-view-mode="tree"
              onClick={handleSwitchMode}
              className={`${styles.modeBtn} ${
                viewMode === 'tree' ? styles.modeBtnActive : ''
              }`}
              title="Xem dạng cây JSON"
            >
              <ListTree size={10} />
              <span>Cây</span>
            </button>
            <button
              type="button"
              data-view-mode="table"
              onClick={handleSwitchMode}
              className={`${styles.modeBtn} ${
                viewMode === 'table' ? styles.modeBtnActive : ''
              }`}
              title="Parse JSON thành bảng"
            >
              <Table2 size={10} />
              <span>Bảng</span>
            </button>
            <button
              type="button"
              data-view-mode="json"
              onClick={handleSwitchMode}
              className={`${styles.modeBtn} ${
                viewMode === 'json' ? styles.modeBtnActive : ''
              }`}
              title="Xem JSON thô"
            >
              <Code2 size={10} />
              <span>JSON</span>
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'table' ? (
        <div
          className={styles.tableWrap}
          style={maxHeight ? { maxHeight } : undefined}
        >
          {!tableModel || tableModel.rows.length === 0 ? (
            <div className={styles.emptyText}>
              {tableModel && tableModel.totalRows > 0
                ? 'Không có dòng nào khớp từ khóa.'
                : 'Không có dữ liệu bảng để hiển thị.'}
            </div>
          ) : (
            <>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    {tableModel.columns.map((col) => (
                      <th
                        key={col}
                        className={`${styles.tableHeadCell} ${
                          col === '#' ? styles.tableHeadIndex : ''
                        }`}
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tableModel.rows.map((row) => (
                    <tr key={row.rowKey} className={styles.tableRow}>
                      {tableModel.columns.map((col) => {
                        const cell = row.cells[col];
                        const cellCopyKey = `${row.rowKey}::${col}`;
                        const isCopied = copiedPath === cellCopyKey;
                        const isIndexCol = col === '#';
                        const isKeyCol =
                          tableModel.kind === 'object' && col === 'Trường';
                        const kindClass =
                          cell?.kind === 'number'
                            ? styles.valNumber
                            : cell?.kind === 'boolean'
                              ? styles.valBoolean
                              : cell?.kind === 'null'
                                ? styles.valNull
                                : cell?.kind === 'string' && !isKeyCol && !isIndexCol
                                  ? styles.valString
                                  : '';

                        return (
                          <td
                            key={col}
                            className={`${styles.tableCell} ${
                              isIndexCol ? styles.tableCellIndex : ''
                            } ${isKeyCol ? styles.tableCellKey : ''} ${
                              isCopied ? styles.tableCellCopied : ''
                            }`}
                            title={cell?.copyText || cell?.displayText}
                          >
                            {isIndexCol ? (
                              <span>{cell?.displayText}</span>
                            ) : (
                              <button
                                type="button"
                                className={styles.tableCellBtn}
                                data-copy-path={cellCopyKey}
                                data-copy-value={cell?.copyText ?? ''}
                                onClick={handleCopyEntryValue}
                              >
                                <span
                                  className={`${styles.tableCellText} ${kindClass}`}
                                >
                                  {cell?.kind === 'object' ||
                                  cell?.kind === 'array' ? (
                                    <span
                                      className={`${styles.typePill} ${
                                        cell.kind === 'array'
                                          ? styles.typePillArray
                                          : ''
                                      }`}
                                    >
                                      {cell.displayText}
                                    </span>
                                  ) : (
                                    cell?.displayText
                                  )}
                                </span>
                                <span className={styles.tableCellCopyIcon}>
                                  {isCopied ? (
                                    <Check size={10} />
                                  ) : (
                                    <Copy size={10} />
                                  )}
                                </span>
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {(tableModel.truncatedRows > 0 ||
                tableModel.truncatedColumns > 0) && (
                <div className={styles.tableTruncatedNote}>
                  Đang hiển thị tối đa {tableModel.rows.length}/{tableModel.totalRows} dòng
                  {tableModel.truncatedColumns > 0
                    ? ` (ẩn bớt ${tableModel.truncatedColumns} cột)`
                    : ''}
                  .
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <div
          className={styles.treeBody}
          style={maxHeight ? { maxHeight } : undefined}
        >
          {viewMode === 'json' ? (
            <pre className={styles.plainTextPre}>{normalized.rawText}</pre>
          ) : visibleEntries.length === 0 ? (
            <span className={styles.emptyText}>Không có thuộc tính nào khớp.</span>
          ) : (
            visibleEntries.map((entry) => (
              <DataTreeBranch
                key={entry.path}
                entry={entry}
                depth={0}
                compact={compact}
                forceOpen={Boolean(searchQuery.trim())}
                expandedPaths={expandedPaths}
                copiedPath={copiedPath}
                onToggleExpand={handleToggleExpand}
                onCopyEntryValue={handleCopyEntryValue}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};
