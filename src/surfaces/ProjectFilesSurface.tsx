import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  Captions,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Clipboard,
  Copy,
  ExternalLink,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  FolderSearch2,
  Lock,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ProjectData,
  ProjectFileInfo,
  ProjectFileNode,
} from '../types';
import { Button } from '../components/Button';
import { ProjectTextEditor } from '../components/ProjectTextEditor';
import styles from './ProjectFilesSurface.module.css';

export interface ProjectFilesSurfaceProps {
  project: ProjectData;
  onNotify: (message: string) => void;
}

interface DirectoryState {
  [relativePath: string]: ProjectFileNode[];
}

function isProtectedProjectPath(relativePath: string): boolean {
  const normalized = String(relativePath || '')
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!normalized || normalized === '.') return true;
  if (normalized === 'project.json') return true;
  return (
    normalized === '.podcast-studio' ||
    normalized.startsWith('.podcast-studio/')
  );
}

function formatBytes(bytes?: number): string {
  if (!Number.isFinite(bytes)) return '';
  if (!bytes) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB'];
  const unitIndex = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** unitIndex;

  return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function getNodeVisual(
  node: ProjectFileNode,
  isExpanded = false,
): { icon: React.ReactNode; className: string } {
  if (node.type === 'directory') {
    return {
      icon: isExpanded ? (
        <FolderOpen size={14} strokeWidth={1.8} />
      ) : (
        <Folder size={14} strokeWidth={1.8} />
      ),
      className: styles.iconFolder,
    };
  }

  const ext = node.extension.toLowerCase();
  if (ext === '.srt') {
    return {
      icon: <Captions size={14} strokeWidth={1.8} />,
      className: styles.iconSrt,
    };
  }
  if (ext === '.json') {
    return {
      icon: <FileJson size={14} strokeWidth={1.8} />,
      className: styles.iconJson,
    };
  }
  if (ext === '.md' || ext === '.markdown') {
    return {
      icon: <FileCode2 size={14} strokeWidth={1.8} />,
      className: styles.iconMarkdown,
    };
  }

  switch (node.previewKind) {
    case 'text':
      return {
        icon: <FileText size={14} strokeWidth={1.8} />,
        className: styles.iconText,
      };
    case 'audio':
      return {
        icon: <FileAudio size={14} strokeWidth={1.8} />,
        className: styles.iconAudio,
      };
    case 'image':
      return {
        icon: <FileImage size={14} strokeWidth={1.8} />,
        className: styles.iconImage,
      };
    case 'video':
      return {
        icon: <FileVideo size={14} strokeWidth={1.8} />,
        className: styles.iconVideo,
      };
    default:
      return {
        icon: <File size={14} strokeWidth={1.8} />,
        className: '',
      };
  }
}

function getTreeIndentStyle(depth: number): React.CSSProperties {
  return { paddingLeft: `${8 + depth * 16}px` };
}

export const ProjectFilesSurface: React.FC<
  ProjectFilesSurfaceProps
> = ({ project, onNotify }) => {
  const api = window.podcastStudioApi;
  const [directoryState, setDirectoryState] =
    useState<DirectoryState>({});
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(
    () => new Set(['']),
  );
  const [selectedPath, setSelectedPath] = useState('');
  const [selectedFile, setSelectedFile] =
    useState<ProjectFileInfo | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [isLoadingTree, setIsLoadingTree] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isMutatingFiles, setIsMutatingFiles] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(
    () => new Set(),
  );
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(
    null,
  );

  const selectedIsProtected = useMemo(
    () =>
      selectedFile ? isProtectedProjectPath(selectedFile.relativePath) : false,
    [selectedFile],
  );

  const hasUnsavedChanges =
    selectedFile?.previewKind === 'text' &&
    !selectedIsProtected &&
    editorContent !== savedContent;

  const confirmDiscardChanges = useCallback(() => {
    if (!hasUnsavedChanges) return true;
    return window.confirm(
      'Tệp hiện tại có thay đổi chưa lưu. Bạn có muốn bỏ các thay đổi này không?',
    );
  }, [hasUnsavedChanges]);

  const loadDirectory = useCallback(
    async (relativePath = '', force = false) => {
      if (!force && directoryState[relativePath]) {
        return directoryState[relativePath];
      }

      const nodes = await api.listProjectFiles(relativePath);
      setDirectoryState((current) => ({
        ...current,
        [relativePath]: nodes,
      }));
      return nodes;
    },
    [api, directoryState],
  );

  const reloadExpandedDirectories = useCallback(async () => {
    const pathsToReload = Array.from(expandedPaths);
    const entries = await Promise.all(
      pathsToReload.map(async (relativePath) => [
        relativePath,
        await api.listProjectFiles(relativePath),
      ] as const),
    );
    setDirectoryState(Object.fromEntries(entries));
  }, [api, expandedPaths]);

  const refreshTree = useCallback(
    async (silent = false) => {
      setIsLoadingTree(true);
      setErrorMessage(null);

      try {
        await reloadExpandedDirectories();
        if (!silent) {
          onNotify('Đã làm mới cây tệp dự án.');
        }
      } catch (error) {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Không thể đọc thư mục dự án.',
        );
      } finally {
        setIsLoadingTree(false);
      }
    },
    [onNotify, reloadExpandedDirectories],
  );

  useEffect(() => {
    if (!api?.onDomainEvent) return undefined;

    const unsubscribe = api.onDomainEvent((event) => {
      if (event.projectId && event.projectId !== project.id) return;
      if (
        event.type !== 'project.files.changed' &&
        event.type !== 'execution.completed'
      ) {
        return;
      }

      void reloadExpandedDirectories().catch(() => {});

      const changedPath =
        typeof event.payload?.relativePath === 'string'
          ? event.payload.relativePath
          : '';
      if (
        selectedPath &&
        (!changedPath || changedPath === selectedPath) &&
        !hasUnsavedChanges
      ) {
        if (selectedFile?.previewKind === 'text') {
          void api
            .readProjectTextFile(selectedPath)
            .then((textFile) => {
              setSelectedFile(textFile);
              setEditorContent(textFile.content);
              setSavedContent(textFile.content);
            })
            .catch(() => {});
        } else {
          void api
            .getProjectFileInfo(selectedPath)
            .then(setSelectedFile)
            .catch(() => {});
        }
      }
    });

    return () => unsubscribe();
  }, [
    api,
    hasUnsavedChanges,
    project.id,
    reloadExpandedDirectories,
    selectedFile?.previewKind,
    selectedPath,
  ]);

  useEffect(() => {
    setDirectoryState({});
    setExpandedPaths(new Set(['']));
    setSelectedPath('');
    setSelectedFile(null);
    setEditorContent('');
    setSavedContent('');
    setCheckedPaths(new Set());
    setMultiSelectMode(false);
    setRenamingPath(null);
    setSearchQuery('');
    void loadDirectory('', true).catch((error) => {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể đọc thư mục dự án.',
      );
    });
  }, [project.id]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges) return;
      event.preventDefault();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () =>
      window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const selectFile = useCallback(
    async (node: ProjectFileNode) => {
      if (node.type !== 'file' || node.relativePath === selectedPath) {
        return;
      }
      if (!confirmDiscardChanges()) return;

      setSelectedPath(node.relativePath);
      setSelectedFile(null);
      setEditorContent('');
      setSavedContent('');
      setIsLoadingFile(true);
      setErrorMessage(null);

      try {
        if (node.previewKind === 'text') {
          const textFile = await api.readProjectTextFile(
            node.relativePath,
          );
          setSelectedFile(textFile);
          setEditorContent(textFile.content);
          setSavedContent(textFile.content);
        } else {
          setSelectedFile(
            await api.getProjectFileInfo(node.relativePath),
          );
        }
      } catch (error) {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Không thể mở tệp.',
        );
      } finally {
        setIsLoadingFile(false);
      }
    },
    [api, confirmDiscardChanges, selectedPath],
  );

  const toggleDirectory = useCallback(
    async (node: ProjectFileNode) => {
      const isExpanded = expandedPaths.has(node.relativePath);

      if (isExpanded) {
        setExpandedPaths((current) => {
          const next = new Set(current);
          next.delete(node.relativePath);
          return next;
        });
        return;
      }

      try {
        await loadDirectory(node.relativePath);
        setExpandedPaths((current) => {
          const next = new Set(current);
          next.add(node.relativePath);
          return next;
        });
      } catch (error) {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Không thể mở thư mục.',
        );
      }
    },
    [expandedPaths, loadDirectory],
  );

  const reloadSelectedFile = useCallback(async () => {
    if (!selectedFile || selectedFile.previewKind !== 'text') return;
    if (!confirmDiscardChanges()) return;

    setIsLoadingFile(true);
    try {
      const textFile = await api.readProjectTextFile(
        selectedFile.relativePath,
      );
      setSelectedFile(textFile);
      setEditorContent(textFile.content);
      setSavedContent(textFile.content);
      onNotify('Đã nạp lại nội dung từ ổ đĩa.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể nạp lại tệp.',
      );
    } finally {
      setIsLoadingFile(false);
    }
  }, [api, confirmDiscardChanges, onNotify, selectedFile]);

  const saveSelectedFile = useCallback(async () => {
    if (
      !selectedFile ||
      selectedFile.previewKind !== 'text' ||
      selectedIsProtected
    ) {
      return;
    }

    try {
      const savedFile = await api.writeProjectTextFile(
        selectedFile.relativePath,
        editorContent,
      );
      setSelectedFile(savedFile);
      setEditorContent(savedFile.content);
      setSavedContent(savedFile.content);
      onNotify('Đã lưu tệp.');
      void refreshTree(true);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể lưu tệp.',
      );
    }
  }, [
    api,
    editorContent,
    onNotify,
    refreshTree,
    selectedFile,
    selectedIsProtected,
  ]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 's' &&
        selectedFile?.previewKind === 'text' &&
        !selectedIsProtected
      ) {
        event.preventDefault();
        void saveSelectedFile();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saveSelectedFile, selectedFile, selectedIsProtected]);

  const performDeletePaths = useCallback(
    async (paths: string[]) => {
      if (!api?.deleteProjectPaths || paths.length === 0) return;
      const safeTargets = paths.filter((p) => !isProtectedProjectPath(p));
      if (safeTargets.length === 0) {
        onNotify('Không thể xóa tệp hoặc thư mục hệ thống của dự án.');
        return;
      }

      const confirmMsg =
        safeTargets.length === 1
          ? `Chuyển "${safeTargets[0]}" vào Thùng rác?`
          : `Chuyển ${safeTargets.length} mục đã chọn vào Thùng rác?`;
      if (!window.confirm(confirmMsg)) return;

      setIsMutatingFiles(true);
      setErrorMessage(null);
      try {
        const result = await api.deleteProjectPaths(safeTargets);
        const deletedSet = new Set(result.deleted || safeTargets);
        if (
          selectedPath &&
          (deletedSet.has(selectedPath) ||
            Array.from(deletedSet).some((d) =>
              selectedPath.startsWith(`${d}/`),
            ))
        ) {
          setSelectedPath('');
          setSelectedFile(null);
          setEditorContent('');
          setSavedContent('');
        }
        setCheckedPaths((curr) => {
          const next = new Set(curr);
          for (const d of deletedSet) {
            next.delete(d);
          }
          return next;
        });
        await reloadExpandedDirectories();
        onNotify(
          `Đã chuyển ${result.deleted.length} mục vào Thùng rác.`,
        );
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'Không thể xóa tệp.';
        setErrorMessage(msg);
        onNotify(msg);
      } finally {
        setIsMutatingFiles(false);
      }
    },
    [api, onNotify, reloadExpandedDirectories, selectedPath],
  );

  const commitRename = useCallback(async () => {
    if (!renamingPath || !api?.renameProjectPath) {
      setRenamingPath(null);
      return;
    }
    const trimmed = renameDraft.trim();
    const oldName = renamingPath.split('/').pop() || renamingPath;
    if (!trimmed || trimmed === oldName) {
      setRenamingPath(null);
      return;
    }

    setIsMutatingFiles(true);
    setErrorMessage(null);
    try {
      const res = await api.renameProjectPath(renamingPath, trimmed);
      if (selectedPath === res.oldRelativePath) {
        setSelectedPath(res.newRelativePath);
        if (selectedFile?.previewKind === 'text') {
          const refreshed = await api.readProjectTextFile(res.newRelativePath);
          setSelectedFile(refreshed);
        } else if (selectedFile) {
          const refreshed = await api.getProjectFileInfo(res.newRelativePath);
          setSelectedFile(refreshed);
        }
      }
      setRenamingPath(null);
      await reloadExpandedDirectories();
      onNotify(`Đã đổi tên thành "${trimmed}".`);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Không thể đổi tên.';
      setErrorMessage(msg);
      onNotify(msg);
    } finally {
      setIsMutatingFiles(false);
    }
  }, [
    api,
    onNotify,
    reloadExpandedDirectories,
    renameDraft,
    renamingPath,
    selectedFile,
    selectedPath,
  ]);

  const copyEditorContent = useCallback(async () => {
    await navigator.clipboard.writeText(editorContent);
    onNotify('Đã sao chép nội dung.');
  }, [editorContent, onNotify]);

  const findNode = useCallback(
    (relativePath: string) =>
      Object.values(directoryState)
        .flat()
        .find((node) => node.relativePath === relativePath),
    [directoryState],
  );

  const handleTreeNodeClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const relativePath = event.currentTarget.dataset.relativePath;
      if (!relativePath) return;

      const node = findNode(relativePath);
      if (!node) return;

      if (node.type === 'directory') {
        void toggleDirectory(node);
      } else {
        void selectFile(node);
      }
    },
    [findNode, selectFile, toggleDirectory],
  );

  const handleTreeNodeDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const relativePath = event.currentTarget.dataset.relativePath;
      const nodeType = event.currentTarget.dataset.nodeType;

      if (relativePath && nodeType === 'file') {
        void api.openProjectPath(relativePath);
      }
    },
    [api],
  );

  const handleRefreshTree = useCallback(() => {
    void refreshTree(false);
  }, [refreshTree]);

  const handleCollapseAll = useCallback(() => {
    setExpandedPaths(new Set(['']));
  }, []);

  const handleToggleMultiSelect = useCallback(() => {
    setMultiSelectMode((prev) => {
      if (prev) {
        setCheckedPaths(new Set());
      }
      return !prev;
    });
  }, []);

  const handleOpenProjectDirectory = useCallback(() => {
    void api.openProjectPath('');
  }, [api]);

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
  }, []);

  const handleCheckboxChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const relPath = event.currentTarget.dataset.relativePath;
      if (!relPath || isProtectedProjectPath(relPath)) return;
      const checked = event.currentTarget.checked;
      setCheckedPaths((curr) => {
        const next = new Set(curr);
        if (checked) {
          next.add(relPath);
        } else {
          next.delete(relPath);
        }
        return next;
      });
    },
    [],
  );

  const handleClearChecked = useCallback(() => {
    setCheckedPaths(new Set());
  }, []);

  const handleBulkDelete = useCallback(() => {
    void performDeletePaths(Array.from(checkedPaths));
  }, [checkedPaths, performDeletePaths]);

  const handleCopyNodePath = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const relPath = event.currentTarget.dataset.relativePath;
      if (!relPath) return;
      await navigator.clipboard.writeText(relPath);
      onNotify(`Đã sao chép đường dẫn: ${relPath}`);
    },
    [onNotify],
  );

  const handleStartRenameNode = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const relPath = event.currentTarget.dataset.relativePath;
      if (!relPath || isProtectedProjectPath(relPath)) return;
      setRenamingPath(relPath);
      setRenameDraft(relPath.split('/').pop() || relPath);
    },
    [],
  );

  const handleDeleteSingleNode = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const relPath = event.currentTarget.dataset.relativePath;
      if (!relPath) return;
      void performDeletePaths([relPath]);
    },
    [performDeletePaths],
  );

  const handleRenameInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setRenameDraft(event.target.value);
    },
    [],
  );

  const handleRenameInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setRenamingPath(null);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        void commitRename();
      }
    },
    [commitRename],
  );

  const handleRenameBlur = useCallback(() => {
    void commitRename();
  }, [commitRename]);

  const handleRenameFormSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void commitRename();
    },
    [commitRename],
  );

  const handleCopyEditorContent = useCallback(() => {
    void copyEditorContent();
  }, [copyEditorContent]);

  const handleCopySelectedPath = useCallback(async () => {
    if (!selectedFile) return;
    await navigator.clipboard.writeText(selectedFile.relativePath);
    onNotify(`Đã sao chép đường dẫn: ${selectedFile.relativePath}`);
  }, [onNotify, selectedFile]);

  const handleReloadSelectedFile = useCallback(() => {
    void reloadSelectedFile();
  }, [reloadSelectedFile]);

  const handleSaveSelectedFile = useCallback(() => {
    void saveSelectedFile();
  }, [saveSelectedFile]);

  const handleDeleteSelectedFile = useCallback(() => {
    if (!selectedFile || selectedIsProtected) return;
    void performDeletePaths([selectedFile.relativePath]);
  }, [performDeletePaths, selectedFile, selectedIsProtected]);

  const handleRevealSelectedFile = useCallback(() => {
    if (selectedFile) {
      void api.revealProjectPath(selectedFile.relativePath);
    }
  }, [api, selectedFile]);

  const handleOpenSelectedFile = useCallback(() => {
    if (selectedFile) {
      void api.openProjectPath(selectedFile.relativePath);
    }
  }, [api, selectedFile]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesSearchTree = useCallback(
    (node: ProjectFileNode): boolean => {
      if (!normalizedQuery) return true;
      if (
        node.name.toLowerCase().includes(normalizedQuery) ||
        node.relativePath.toLowerCase().includes(normalizedQuery)
      ) {
        return true;
      }
      if (node.type === 'directory') {
        const children = directoryState[node.relativePath] || [];
        return children.some((child) => matchesSearchTree(child));
      }
      return false;
    },
    [directoryState, normalizedQuery],
  );

  const renderNodes = (
    parentPath: string,
    depth = 0,
  ): React.ReactNode => {
    const nodes = (directoryState[parentPath] || []).filter(matchesSearchTree);

    return nodes.map((node) => {
      const isDirectory = node.type === 'directory';
      const isExpanded = expandedPaths.has(node.relativePath);
      const isSelected = selectedPath === node.relativePath;
      const isProtected = isProtectedProjectPath(node.relativePath);
      const isChecked = checkedPaths.has(node.relativePath);
      const isRenaming = renamingPath === node.relativePath;
      const visual = getNodeVisual(node, isExpanded);

      return (
        <React.Fragment key={node.relativePath}>
          <div
            className={`${styles.treeRow} ${
              isSelected ? styles.treeRowSelected : ''
            } ${isChecked ? styles.treeRowChecked : ''}`}
          >
            {multiSelectMode && !isProtected && (
              <input
                type="checkbox"
                className={styles.treeCheckbox}
                checked={isChecked}
                data-relative-path={node.relativePath}
                onChange={handleCheckboxChange}
                aria-label={`Chọn ${node.name}`}
              />
            )}

            {isRenaming ? (
              <form
                className={styles.renameInlineForm}
                style={getTreeIndentStyle(depth)}
                onSubmit={handleRenameFormSubmit}
              >
                <span className={`${styles.nodeIcon} ${visual.className}`}>
                  {visual.icon}
                </span>
                <input
                  type="text"
                  className={styles.renameInlineInput}
                  value={renameDraft}
                  onChange={handleRenameInputChange}
                  onKeyDown={handleRenameInputKeyDown}
                  onBlur={handleRenameBlur}
                  autoFocus
                  aria-label="Nhập tên mới"
                />
              </form>
            ) : (
              <button
                type="button"
                data-relative-path={node.relativePath}
                data-node-type={node.type}
                className={`${styles.treeNode} ${
                  isSelected ? styles.selectedNode : ''
                }`}
                style={getTreeIndentStyle(depth)}
                title={node.relativePath}
                onClick={handleTreeNodeClick}
                onDoubleClick={handleTreeNodeDoubleClick}
              >
                <span className={styles.expander}>
                  {isDirectory ? (
                    isExpanded ? (
                      <ChevronDown size={12} />
                    ) : (
                      <ChevronRight size={12} />
                    )
                  ) : null}
                </span>
                <span className={`${styles.nodeIcon} ${visual.className}`}>
                  {visual.icon}
                </span>
                <span className={styles.nodeName}>{node.name}</span>
              </button>
            )}

            {isProtected ? (
              <span
                className={styles.nodeProtectedBadge}
                title="Tệp/thư mục hệ thống được bảo vệ"
              >
                <Lock size={11} />
              </span>
            ) : (
              !isRenaming && (
                <div className={styles.nodeActions}>
                  <button
                    type="button"
                    className={styles.nodeActionBtn}
                    data-relative-path={node.relativePath}
                    onClick={handleCopyNodePath}
                    title="Sao chép đường dẫn"
                    aria-label={`Sao chép đường dẫn ${node.name}`}
                  >
                    <Copy size={11} />
                  </button>
                  {api?.renameProjectPath && (
                    <button
                      type="button"
                      className={styles.nodeActionBtn}
                      data-relative-path={node.relativePath}
                      onClick={handleStartRenameNode}
                      title="Đổi tên"
                      aria-label={`Đổi tên ${node.name}`}
                    >
                      <Pencil size={11} />
                    </button>
                  )}
                  {api?.deleteProjectPaths && (
                    <button
                      type="button"
                      className={`${styles.nodeActionBtn} ${styles.nodeActionDanger}`}
                      data-relative-path={node.relativePath}
                      onClick={handleDeleteSingleNode}
                      title="Chuyển vào Thùng rác"
                      aria-label={`Xóa ${node.name}`}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              )
            )}
          </div>

          {isDirectory &&
            isExpanded &&
            renderNodes(node.relativePath, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const fileMeta = useMemo(() => {
    if (!selectedFile) return '';
    const modifiedAt = new Date(
      selectedFile.modifiedAt,
    ).toLocaleString('vi');
    return `${formatBytes(selectedFile.size)} · ${modifiedAt}`;
  }, [selectedFile]);

  return (
    <div className={styles.page}>
      <div className={styles.explorer}>
        <aside className={styles.treePane}>
          <div className={styles.paneHeader}>
            <div className={styles.treeHeaderMain}>
              <div className={styles.treeHeaderIdentity}>
                <span>Cây thư mục</span>
                <small title={project.projectDirectory}>
                  {project.projectDirectory}
                </small>
              </div>

              <div className={styles.treeHeaderActions}>
                <button
                  type="button"
                  className={`${styles.treeHeaderButton} ${
                    multiSelectMode ? styles.treeHeaderButtonActive : ''
                  }`}
                  onClick={handleToggleMultiSelect}
                  title="Chọn nhiều tệp để xóa"
                  aria-label="Chọn nhiều tệp để xóa"
                  aria-pressed={multiSelectMode}
                >
                  <CheckSquare size={14} strokeWidth={1.8} />
                </button>

                <button
                  type="button"
                  className={styles.treeHeaderButton}
                  onClick={handleCollapseAll}
                  title="Thu gọn tất cả thư mục"
                  aria-label="Thu gọn tất cả thư mục"
                >
                  <ChevronsDownUp size={14} strokeWidth={1.8} />
                </button>

                <button
                  type="button"
                  className={styles.treeHeaderButton}
                  onClick={handleRefreshTree}
                  disabled={isLoadingTree}
                  title="Làm mới cây thư mục"
                  aria-label="Làm mới cây thư mục"
                >
                  <RefreshCw
                    size={14}
                    strokeWidth={1.8}
                    className={isLoadingTree ? 'dps-state-pulse' : ''}
                  />
                </button>

                <button
                  type="button"
                  className={styles.treeHeaderButton}
                  onClick={handleOpenProjectDirectory}
                  title="Mở thư mục dự án trong File Explorer"
                  aria-label="Mở thư mục dự án trong File Explorer"
                >
                  <ExternalLink size={14} strokeWidth={1.8} />
                </button>
              </div>
            </div>
          </div>

          <div className={styles.treeSearchBar}>
            <div className={styles.treeSearchBox}>
              <Search size={12} strokeWidth={1.8} />
              <input
                type="text"
                className={styles.treeSearchInput}
                value={searchQuery}
                onChange={handleSearchChange}
                placeholder="Lọc nhanh tệp đang mở..."
                aria-label="Lọc nhanh tệp trong cây thư mục"
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.treeSearchClear}
                  onClick={handleClearSearch}
                  aria-label="Xóa từ khóa tìm kiếm"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          </div>

          <div className={styles.tree}>
            {isLoadingTree && !directoryState[''] ? (
              <div className={styles.emptyState}>
                <RefreshCw
                  size={20}
                  className="dps-state-pulse"
                />
                Đang đọc thư mục...
              </div>
            ) : (
              renderNodes('')
            )}
          </div>

          {multiSelectMode && checkedPaths.size > 0 && (
            <div className={styles.bulkBar}>
              <span className={styles.bulkCount}>
                Đã chọn {checkedPaths.size} mục
              </span>
              <div className={styles.bulkActions}>
                <button
                  type="button"
                  className={styles.bulkCancelBtn}
                  onClick={handleClearChecked}
                >
                  Bỏ chọn
                </button>
                <button
                  type="button"
                  className={styles.bulkDeleteBtn}
                  onClick={handleBulkDelete}
                  disabled={isMutatingFiles}
                >
                  <Trash2 size={12} />
                  <span>Xóa</span>
                </button>
              </div>
            </div>
          )}
        </aside>

        <section className={styles.previewPane}>
          {errorMessage && (
            <div className={styles.errorBanner}>{errorMessage}</div>
          )}

          {!selectedFile && !isLoadingFile ? (
            <div className={styles.emptyPreview}>
              <FolderSearch2 size={34} strokeWidth={1.5} />
              <strong>Chọn một tệp để xem trước</strong>
              <span>
                Tệp văn bản hỗ trợ số dòng, tô sáng SRT/JSON/Markdown và tìm kiếm (Cmd/Ctrl+F). Audio, ảnh và video dùng trình xem native.
              </span>
            </div>
          ) : isLoadingFile ? (
            <div className={styles.emptyPreview}>
              <RefreshCw size={26} className="dps-state-pulse" />
              <span>Đang mở tệp...</span>
            </div>
          ) : selectedFile ? (
            <>
              <div className={styles.previewHeader}>
                <div className={styles.fileIdentity}>
                  <div className={styles.fileTitleRow}>
                    <h2>{selectedFile.name}</h2>
                    {hasUnsavedChanges && (
                      <span className={styles.unsavedBadge}>
                        Chưa lưu
                      </span>
                    )}
                  </div>
                  <span>{selectedFile.relativePath}</span>
                  <small>{fileMeta}</small>
                </div>

                <div className={styles.previewActions}>
                  <Button
                    variant="secondary"
                    onClick={handleCopySelectedPath}
                    icon={<Copy size={13} strokeWidth={1.8} />}
                    title="Sao chép đường dẫn tương đối trong dự án"
                  >
                    Copy path
                  </Button>
                  {selectedFile.previewKind === 'text' && (
                    <>
                      <Button
                        variant="secondary"
                        onClick={handleCopyEditorContent}
                        icon={<Clipboard size={13} strokeWidth={1.8} />}
                      >
                        Copy
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={handleReloadSelectedFile}
                        icon={<RotateCcw size={13} strokeWidth={1.8} />}
                      >
                        Nạp lại
                      </Button>
                      {!selectedIsProtected && (
                        <Button
                          variant="primary"
                          onClick={handleSaveSelectedFile}
                          disabled={!hasUnsavedChanges}
                          icon={<Save size={13} strokeWidth={1.8} />}
                        >
                          Lưu
                        </Button>
                      )}
                    </>
                  )}
                  <Button
                    variant="secondary"
                    onClick={handleRevealSelectedFile}
                    icon={<FolderOpen size={13} strokeWidth={1.8} />}
                    title="Hiển thị tệp trong File Explorer"
                  >
                    Hiển thị
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={handleOpenSelectedFile}
                    icon={<ExternalLink size={13} strokeWidth={1.8} />}
                  >
                    Mở ngoài
                  </Button>
                  {!selectedIsProtected && api?.deleteProjectPaths && (
                    <Button
                      variant="secondary"
                      onClick={handleDeleteSelectedFile}
                      disabled={isMutatingFiles}
                      icon={<Trash2 size={13} strokeWidth={1.8} />}
                      title="Chuyển tệp này vào Thùng rác"
                    >
                      Xóa
                    </Button>
                  )}
                </div>
              </div>

              <div className={styles.previewBody}>
                {selectedFile.previewKind === 'text' && (
                  <ProjectTextEditor
                    value={editorContent}
                    extension={selectedFile.extension}
                    readOnly={selectedIsProtected}
                    ariaLabel={`Chỉnh sửa ${selectedFile.name}`}
                    onChange={setEditorContent}
                    onSave={handleSaveSelectedFile}
                  />
                )}

                {selectedFile.previewKind === 'audio' &&
                  selectedFile.mediaUrl && (
                    <div className={styles.mediaPreview}>
                      <FileAudio size={42} strokeWidth={1.4} />
                      <audio
                        key={selectedFile.mediaUrl}
                        controls
                        src={selectedFile.mediaUrl}
                      />
                    </div>
                  )}

                {selectedFile.previewKind === 'image' &&
                  selectedFile.mediaUrl && (
                    <div className={styles.imagePreview}>
                      <img
                        key={selectedFile.mediaUrl}
                        src={selectedFile.mediaUrl}
                        alt={selectedFile.name}
                      />
                    </div>
                  )}

                {selectedFile.previewKind === 'video' &&
                  selectedFile.mediaUrl && (
                    <div className={styles.videoPreview}>
                      <video
                        key={selectedFile.mediaUrl}
                        controls
                        src={selectedFile.mediaUrl}
                      />
                    </div>
                  )}

                {selectedFile.previewKind === 'other' && (
                  <div className={styles.emptyPreview}>
                    <File size={38} strokeWidth={1.4} />
                    <strong>Chưa hỗ trợ xem trước định dạng này</strong>
                    <span>
                      Sử dụng “Mở ngoài” để mở bằng ứng dụng mặc định.
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
};
