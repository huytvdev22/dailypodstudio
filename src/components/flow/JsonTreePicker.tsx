import React, { useCallback, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { buildJsonTree, type JsonTreeNode } from '../../utils/jsonPath';
import styles from './JsonTreePicker.module.css';

export interface JsonTreePickerProps {
  data: unknown;
  origin?: 'runtime' | 'schema' | null;
  sourceLabel?: string;
  selectedPath?: string;
  onSelectPath: (path: string) => void;
  onClose?: () => void;
}

interface TreeBranchProps {
  node: JsonTreeNode;
  selectedPath?: string;
  expandedSet: Set<string>;
  onToggleExpand: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onPickNode: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

function getKindClassName(node: JsonTreeNode): string {
  if (node.kind === 'object' || node.kind === 'array') {
    return `${styles.treeKindBadge} ${styles.treeKindStruct}`;
  }
  if (node.kind === 'number') {
    return `${styles.treeKindBadge} ${styles.treeKindNumber}`;
  }
  return styles.treeKindBadge;
}

const TreeBranch: React.FC<TreeBranchProps> = ({
  node,
  selectedPath,
  expandedSet,
  onToggleExpand,
  onPickNode,
}) => {
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedSet.has(node.path);
  const isSelected = selectedPath === node.path;

  return (
    <div className={styles.treeGroup}>
      <div
        className={`${styles.treeRow} ${
          isSelected ? styles.treeRowSelected : ''
        }`}
      >
        {hasChildren ? (
          <button
            type="button"
            className={styles.treeToggleBtn}
            data-node-path={node.path}
            onClick={onToggleExpand}
            aria-expanded={isExpanded}
            aria-label={`Mở rộng ${node.key}`}
          >
            {isExpanded ? (
              <ChevronDown size={12} />
            ) : (
              <ChevronRight size={12} />
            )}
          </button>
        ) : (
          <span className={styles.treeLeafSpacer} />
        )}

        <button
          type="button"
          className={styles.treeSelectBtn}
          data-node-path={node.path}
          onClick={onPickNode}
          title={`Chọn đường dẫn: ${node.path}`}
        >
          <span className={styles.treeKey}>{node.key}:</span>
          <span className={getKindClassName(node)}>{node.summary}</span>
          {node.preview && (
            <span className={styles.treePreview}>{node.preview}</span>
          )}
        </button>
      </div>

      {hasChildren && isExpanded && (
        <div className={styles.treeChildren}>
          {node.children.map((child) => (
            <TreeBranch
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              expandedSet={expandedSet}
              onToggleExpand={onToggleExpand}
              onPickNode={onPickNode}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const JsonTreePicker: React.FC<JsonTreePickerProps> = ({
  data,
  origin,
  sourceLabel,
  selectedPath,
  onSelectPath,
  onClose,
}) => {
  const treeNodes = useMemo(() => buildJsonTree(data), [data]);

  const [collapsedPaths, setCollapsedPaths] = useState<Record<string, boolean>>(
    {},
  );

  const expandedSet = useMemo(() => {
    const set = new Set<string>();
    const collectDefaults = (nodes: JsonTreeNode[], depth: number) => {
      for (const n of nodes) {
        const defaultOpen = depth < 2;
        const overridden = collapsedPaths[n.path];
        const isOpen = overridden !== undefined ? overridden : defaultOpen;
        if (isOpen) set.add(n.path);
        if (n.children.length > 0) collectDefaults(n.children, depth + 1);
      }
    };
    collectDefaults(treeNodes, 0);
    return set;
  }, [treeNodes, collapsedPaths]);

  const handleToggleExpand = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const targetPath = event.currentTarget.dataset.nodePath;
      if (!targetPath) return;
      setCollapsedPaths((prev) => ({
        ...prev,
        [targetPath]: !expandedSet.has(targetPath),
      }));
    },
    [expandedSet],
  );

  const handlePickNode = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const targetPath = event.currentTarget.dataset.nodePath;
      if (!targetPath) return;
      onSelectPath(targetPath);
    },
    [onSelectPath],
  );

  return (
    <div className={`${styles.pickerRoot} nodrag nowheel`}>
      <div className={styles.pickerHeader}>
        <div className={styles.pickerSourceInfo}>
          <span>{sourceLabel || 'Cây JSON'}</span>
          {origin && (
            <span
              className={`${styles.pickerOriginBadge} ${
                origin === 'schema' ? styles.pickerOriginSchema : ''
              }`}
            >
              {origin === 'runtime' ? 'Dữ liệu đã chạy' : 'Từ Schema'}
            </span>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            className={styles.pickerCloseBtn}
            onClick={onClose}
            aria-label="Đóng cây JSON"
          >
            <X size={12} />
          </button>
        )}
      </div>

      <div className={styles.pickerBody}>
        {treeNodes.length === 0 ? (
          <div className={styles.pickerEmpty}>
            Block trước chưa có dữ liệu JSON mẫu (chưa bật{' '}
            <code>Parse Output: JSON</code> + khai báo Schema hoặc chưa chạy thử).
            Bạn vẫn có thể nhập tay JSON path ở ô phía trên.
          </div>
        ) : (
          treeNodes.map((node) => (
            <TreeBranch
              key={node.path}
              node={node}
              selectedPath={selectedPath}
              expandedSet={expandedSet}
              onToggleExpand={handleToggleExpand}
              onPickNode={handlePickNode}
            />
          ))
        )}
      </div>
    </div>
  );
};
