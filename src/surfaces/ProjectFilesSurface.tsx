import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clipboard,
  ExternalLink,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  FolderSearch2,
  RefreshCw,
  RotateCcw,
  Save,
} from 'lucide-react';
import {
  ProjectData,
  ProjectFileInfo,
  ProjectFileNode,
} from '../types';
import { Button } from '../components/Button';
import styles from './ProjectFilesSurface.module.css';

export interface ProjectFilesSurfaceProps {
  project: ProjectData;
  onNotify: (message: string) => void;
}

interface DirectoryState {
  [relativePath: string]: ProjectFileNode[];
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

function getNodeIcon(node: ProjectFileNode) {
  if (node.type === 'directory') {
    return <Folder size={14} strokeWidth={1.8} />;
  }

  switch (node.previewKind) {
    case 'text':
      return node.extension === '.json' ? (
        <FileCode2 size={14} strokeWidth={1.8} />
      ) : (
        <FileText size={14} strokeWidth={1.8} />
      );
    case 'audio':
      return <FileAudio size={14} strokeWidth={1.8} />;
    case 'image':
      return <FileImage size={14} strokeWidth={1.8} />;
    case 'video':
      return <FileVideo size={14} strokeWidth={1.8} />;
    default:
      return <File size={14} strokeWidth={1.8} />;
  }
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
  const [errorMessage, setErrorMessage] = useState<string | null>(
    null,
  );

  const hasUnsavedChanges =
    selectedFile?.previewKind === 'text' &&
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

  const refreshTree = useCallback(async () => {
    setIsLoadingTree(true);
    setErrorMessage(null);

    try {
      await reloadExpandedDirectories();
      onNotify('Đã làm mới cây tệp dự án.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể đọc thư mục dự án.',
      );
    } finally {
      setIsLoadingTree(false);
    }
  }, [onNotify, reloadExpandedDirectories]);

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

  const selectFile = async (node: ProjectFileNode) => {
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
  };

  const toggleDirectory = async (node: ProjectFileNode) => {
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
  };

  const reloadSelectedFile = async () => {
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
  };

  const saveSelectedFile = useCallback(async () => {
    if (!selectedFile || selectedFile.previewKind !== 'text') return;

    try {
      const savedFile = await api.writeProjectTextFile(
        selectedFile.relativePath,
        editorContent,
      );
      setSelectedFile(savedFile);
      setEditorContent(savedFile.content);
      setSavedContent(savedFile.content);
      onNotify('Đã lưu tệp.');
      void refreshTree();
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
  ]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 's' &&
        selectedFile?.previewKind === 'text'
      ) {
        event.preventDefault();
        void saveSelectedFile();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saveSelectedFile, selectedFile]);

  const copyEditorContent = async () => {
    await navigator.clipboard.writeText(editorContent);
    onNotify('Đã sao chép nội dung.');
  };

  function findNode(relativePath: string) {
    return Object.values(directoryState)
      .flat()
      .find((node) => node.relativePath === relativePath);
  }

  function handleTreeNodeClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const relativePath = event.currentTarget.dataset.relativePath;
    if (!relativePath) return;

    const node = findNode(relativePath);
    if (!node) return;

    if (node.type === 'directory') {
      void toggleDirectory(node);
    } else {
      void selectFile(node);
    }
  }

  function handleTreeNodeDoubleClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const relativePath = event.currentTarget.dataset.relativePath;
    const nodeType = event.currentTarget.dataset.nodeType;

    if (relativePath && nodeType === 'file') {
      void api.openProjectPath(relativePath);
    }
  }

  function handleRefreshTree() {
    void refreshTree();
  }

  function handleOpenProjectDirectory() {
    void api.openProjectPath('');
  }

  function handleCopyEditorContent() {
    void copyEditorContent();
  }

  function handleReloadSelectedFile() {
    void reloadSelectedFile();
  }

  function handleSaveSelectedFile() {
    void saveSelectedFile();
  }

  function handleRevealSelectedFile() {
    if (selectedFile) {
      void api.revealProjectPath(selectedFile.relativePath);
    }
  }

  function handleOpenSelectedFile() {
    if (selectedFile) {
      void api.openProjectPath(selectedFile.relativePath);
    }
  }

  function handleEditorContentChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setEditorContent(event.target.value);
  }

  const renderNodes = (
    parentPath: string,
    depth = 0,
  ): React.ReactNode => {
    const nodes = directoryState[parentPath] || [];

    return nodes.map((node) => {
      const isDirectory = node.type === 'directory';
      const isExpanded = expandedPaths.has(node.relativePath);
      const isSelected = selectedPath === node.relativePath;

      return (
        <React.Fragment key={node.relativePath}>
          <button
            type="button"
            data-relative-path={node.relativePath}
            data-node-type={node.type}
            className={`${styles.treeNode} ${
              isSelected ? styles.selectedNode : ''
            }`}
            style={{ paddingLeft: `${8 + depth * 16}px` }}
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
            <span className={styles.nodeIcon}>
              {isDirectory && isExpanded ? (
                <FolderOpen size={14} strokeWidth={1.8} />
              ) : (
                getNodeIcon(node)
              )}
            </span>
            <span className={styles.nodeName}>{node.name}</span>
          </button>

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
                Text có thể chỉnh sửa. Audio, ảnh và video dùng trình
                xem native.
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
                      <Button
                        variant="primary"
                        onClick={handleSaveSelectedFile}
                        disabled={!hasUnsavedChanges}
                        icon={<Save size={13} strokeWidth={1.8} />}
                      >
                        Lưu
                      </Button>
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
                </div>
              </div>

              <div className={styles.previewBody}>
                {selectedFile.previewKind === 'text' && (
                  <textarea
                    className={styles.editor}
                    value={editorContent}
                    onChange={handleEditorContentChange}
                    spellCheck={false}
                    aria-label={`Chỉnh sửa ${selectedFile.name}`}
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
