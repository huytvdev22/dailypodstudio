import React, { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Clock3,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  Radio,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import {
  GatewayReasoningLevel,
  ProjectData,
  RecentProject,
  WebGatewayModel,
} from '../types';
import {
  DEFAULT_FALLBACK_REASONING,
  DEFAULT_FALLBACK_TEXT_MODEL,
  extractTextProviderFromModel,
  filterModelsByProvider,
  normalizeReasoningOrEmpty,
} from '../utils/projectTextModel';
import { Button } from './Button';
import styles from './ProjectHub.module.css';

export interface ProjectHubProps {
  onProjectOpened: (project: ProjectData) => void;
  titlebarActions?: React.ReactNode;
  isSettingsOpen?: boolean;
  onToggleSettings?: () => void;
  onCloseSettings?: () => void;
  onOpenUpdaterSettings?: () => void;
  availableUpdateVersion?: string | null;
  settingsView?: React.ReactNode;
}

const isWindowsPlatform =
  typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent);

const stageLabels: Record<string, string> = {
  workflow: 'Workflow Studio',
  'project-files': 'Tệp dự án',
  settings: 'Cài đặt',
};

const formatLastOpened = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Chưa xác định';

  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
};

export const ProjectHub: React.FC<ProjectHubProps> = ({
  onProjectOpened,
  titlebarActions,
  isSettingsOpen = false,
  onToggleSettings,
  onCloseSettings,
  onOpenUpdaterSettings,
  availableUpdateVersion,
  settingsView,
}) => {
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [projectName, setProjectName] = useState('');
  const [projectsDirectory, setProjectsDirectory] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentAiProjectId, setRecentAiProjectId] = useState<string | null>(null);
  const [runningProjectId, setRunningProjectId] = useState<string | null>(null);
  const [gatewayModels, setGatewayModels] = useState<WebGatewayModel[]>([]);
  const [selectedTextModel, setSelectedTextModel] = useState<string>(
    DEFAULT_FALLBACK_TEXT_MODEL,
  );
  const [selectedTextReasoning, setSelectedTextReasoning] =
    useState<GatewayReasoningLevel>(DEFAULT_FALLBACK_REASONING);

  const loadRecentProjects = async () => {
    const projects = await window.podcastStudioApi.getRecentProjects();
    setRecentProjects(projects);
  };

  useEffect(() => {
    void loadRecentProjects();
    void window.podcastStudioApi
      .getProjectStorageSettings()
      .then((settings) => {
        setProjectsDirectory(settings.projectsDirectory || '');
      });

    const api = window.podcastStudioApi;
    void api?.getGatewaySettings?.().then((gw) => {
      if (!gw) return;
      if (gw.defaultTextModel) setSelectedTextModel(gw.defaultTextModel);
      const r = normalizeReasoningOrEmpty(gw.defaultReasoning);
      if (r) setSelectedTextReasoning(r);
    });
    void api
      ?.listGatewayModels?.()
      .then((items) => {
        if (Array.isArray(items)) setGatewayModels(items);
      })
      .catch(() => {});
    const syncAutomationRunning = () => {
      void api?.getAutomationState?.().then((state) => {
        setRunningProjectId(state?.isRunning ? state.owner?.projectId || null : null);
      });
    };
    syncAutomationRunning();

    if (!api?.onDomainEvent) return undefined;

    const unsubscribe = api.onDomainEvent((event) => {
      if (
        event.type === 'project.list.changed' ||
        event.type === 'project.activated' ||
        event.type === 'project.closed'
      ) {
        if (event.type === 'project.list.changed' && event.origin === 'mcp') {
          const createdId =
            typeof event.payload?.projectId === 'string'
              ? event.payload.projectId
              : event.projectId;
          if (createdId) {
            setRecentAiProjectId(createdId);
          }
        }
        void loadRecentProjects();
      }

      if (
        event.type.startsWith('workflow.') ||
        event.type.startsWith('execution.') ||
        event.type === 'mcp.agent.finished'
      ) {
        syncAutomationRunning();
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (isSettingsOpen) return;
    void window.podcastStudioApi
      .getProjectStorageSettings()
      .then((settings) => {
        setProjectsDirectory(settings.projectsDirectory || '');
      });
  }, [isSettingsOpen]);

  const runProjectAction = async (
    action: () => Promise<{ canceled: boolean; project?: ProjectData }>,
  ) => {
    setIsBusy(true);
    setError(null);

    try {
      const result = await action();
      if (result.project) onProjectOpened(result.project);
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : 'Không thể mở dự án.',
      );
      await loadRecentProjects();
    } finally {
      setIsBusy(false);
    }
  };

  async function handleChooseDirectory() {
    setIsBusy(true);
    setError(null);
    try {
      const directoryResult =
        await window.podcastStudioApi.chooseProjectsDirectory();

      if (!directoryResult.canceled && directoryResult.settings?.projectsDirectory) {
        setProjectsDirectory(directoryResult.settings.projectsDirectory);
      }
    } catch (directoryError) {
      setError(
        directoryError instanceof Error
          ? directoryError.message
          : 'Không thể chọn thư mục chứa dự án.',
      );
    } finally {
      setIsBusy(false);
    }
  }

  const createTextModelOptions = useMemo(
    () =>
      filterModelsByProvider(gatewayModels, '', [
        DEFAULT_FALLBACK_TEXT_MODEL,
        selectedTextModel,
      ]),
    [gatewayModels, selectedTextModel],
  );

  const selectedTextProvider = useMemo(
    () => extractTextProviderFromModel(selectedTextModel),
    [selectedTextModel],
  );

  const handleTextModelChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setSelectedTextModel(event.target.value);
    },
    [],
  );

  const handleTextReasoningChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const next = normalizeReasoningOrEmpty(event.target.value);
      if (next) setSelectedTextReasoning(next);
    },
    [],
  );

  async function handleCreateProject(event: FormEvent) {
    event.preventDefault();
    const name = projectName.trim();
    if (!name) return;

    let targetDirectory = projectsDirectory;

    if (!targetDirectory) {
      setIsBusy(true);
      setError(null);

      try {
        const directoryResult =
          await window.podcastStudioApi.chooseProjectsDirectory();

        if (directoryResult.canceled) return;

        targetDirectory =
          directoryResult.settings.projectsDirectory;
        setProjectsDirectory(targetDirectory);
      } catch (directoryError) {
        setError(
          directoryError instanceof Error
            ? directoryError.message
            : 'Không thể chọn thư mục chung chứa dự án.',
        );
        return;
      } finally {
        setIsBusy(false);
      }
    }

    await runProjectAction(() =>
      window.podcastStudioApi.createProject(name, {
        textProvider: selectedTextProvider || undefined,
        textModel: selectedTextModel || undefined,
        textReasoning: selectedTextReasoning,
      }),
    );
  }

  function handleStartCreating() {
    const api = window.podcastStudioApi;
    void api?.getGatewaySettings?.().then((gw) => {
      if (!gw) return;
      if (gw.defaultTextModel) setSelectedTextModel(gw.defaultTextModel);
      const r = normalizeReasoningOrEmpty(gw.defaultReasoning);
      if (r) setSelectedTextReasoning(r);
    });
    void api
      ?.listGatewayModels?.()
      .then((items) => {
        if (Array.isArray(items)) setGatewayModels(items);
      })
      .catch(() => {});
    setIsCreating(true);
  }

  function handleOpenProject() {
    void runProjectAction(() =>
      window.podcastStudioApi.openProject(),
    );
  }

  function handleProjectNameChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setProjectName(event.target.value);
  }

  function handleCancelCreating() {
    setIsCreating(false);
    setProjectName('');
    setError(null);
  }

  function handleOpenRecent(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const projectFile = event.currentTarget.dataset.projectFile;
    if (!projectFile) return;

    void runProjectAction(() =>
      window.podcastStudioApi.openProject(projectFile),
    );
  }

  function handleRevealProject(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const projectDirectory =
      event.currentTarget.dataset.projectDirectory;
    if (!projectDirectory) return;

    void window.podcastStudioApi.revealProject(projectDirectory);
  }

  async function handleRemoveRecent(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    event.stopPropagation();
    const projectFile = event.currentTarget.dataset.projectFile;
    if (!projectFile) return;

    const projects =
      await window.podcastStudioApi.removeRecentProject(projectFile);
    setRecentProjects(projects);
  }

  return (
    <div className={styles['project-hub']}>
      <header
        className={`${styles['project-hub-titlebar']} ${
          isWindowsPlatform ? styles['project-hub-titlebar-win'] : ''
        } dps-window-drag`}
      >
        {isSettingsOpen ? (
          <div className={styles.titlebarLeftGroup}>
            {onCloseSettings && (
              <button
                type="button"
                className={`${styles.hubBackBtn} dps-no-drag`}
                onClick={onCloseSettings}
                data-testid="hub-settings-back-button"
                title="Quay lại Project Hub"
              >
                <ArrowLeft size={14} strokeWidth={2} />
                <span>Dự án</span>
              </button>
            )}
            <span className={styles.titlebarDivider} aria-hidden="true" />
            <div className={styles['project-hub-brand']}>
              <span className={styles['project-hub-logo']}>
                <Radio size={17} strokeWidth={1.9} />
              </span>
              <span>Daily Podcast Studio</span>
              <span className={styles.titlebarBreadcrumb}>/ Cài đặt</span>
            </div>
          </div>
        ) : (
          <div className={styles['project-hub-brand']}>
            <span className={styles['project-hub-logo']}>
              <Radio size={17} strokeWidth={1.9} />
            </span>
            <span>Daily Podcast Studio</span>
          </div>
        )}
        {(availableUpdateVersion || onToggleSettings || titlebarActions) && (
          <div className={`${styles['project-hub-titlebar-actions']} dps-no-drag`}>
            {availableUpdateVersion && !isSettingsOpen && onOpenUpdaterSettings && (
              <button
                type="button"
                className={styles.titlebarUpdateBtn}
                onClick={onOpenUpdaterSettings}
                data-testid="hub-update-button"
                title={`Có bản cập nhật mới v${availableUpdateVersion}. Nhấn để xem và tải về`}
              >
                <Sparkles size={13} strokeWidth={2} />
                <span>Cập nhật v{availableUpdateVersion}</span>
              </button>
            )}
            {onToggleSettings && (
              <button
                type="button"
                className={`${styles.titlebarSettingsBtn} ${
                  isSettingsOpen ? styles.titlebarSettingsBtnActive : ''
                }`}
                onClick={onToggleSettings}
                aria-pressed={Boolean(isSettingsOpen)}
                data-testid="hub-settings-button"
                title={isSettingsOpen ? 'Đóng Cài đặt' : 'Mở Cài đặt ứng dụng'}
              >
                <Settings size={14} strokeWidth={1.9} />
                <span>Cài đặt</span>
              </button>
            )}
            {titlebarActions}
          </div>
        )}
      </header>

      {isSettingsOpen && settingsView ? (
        <div className={styles.settingsViewBody} data-testid="hub-settings-view">
          {settingsView}
        </div>
      ) : (
        <main className={styles['project-hub-content']}>
        <section className={styles['project-hub-hero']}>
          <div>
            <p className={styles['project-hub-eyebrow']}>PROJECT HUB</p>
            <h1>Tiếp tục sản xuất podcast</h1>
            <p className={styles['project-hub-description']}>
              Mỗi dự án quản lý riêng kịch bản, audio, phụ đề và tệp xuất.
            </p>
          </div>

          <div className={styles['project-hub-actions']}>
            <Button
              variant="primary"
              icon={<FilePlus2 size={16} />}
              onClick={handleStartCreating}
              disabled={isBusy}
            >
              Tạo dự án
            </Button>
            <Button
              icon={<FolderOpen size={16} />}
              onClick={handleOpenProject}
              disabled={isBusy}
            >
              Mở project.json
            </Button>
          </div>
        </section>

        {isCreating && (
          <form
            className={styles['project-create-panel']}
            onSubmit={handleCreateProject}
          >
            <div className={styles['project-create-copy']}>
              <strong>Tạo dự án mới</strong>
              <span>
                {projectsDirectory
                  ? `Sẽ tạo: ${projectsDirectory}/${projectName.trim() || '<tên-dự-án>'}`
                  : 'Vui lòng chọn thư mục lưu trữ dự án.'}
              </span>
              <div className={styles['project-create-actions']}>
                <Button
                  type="button"
                  onClick={handleCancelCreating}
                  disabled={isBusy}
                >
                  Hủy
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={
                    !projectName.trim() ||
                    !projectsDirectory ||
                    isBusy
                  }
                >
                  Tạo dự án
                </Button>
              </div>
            </div>

            <div className={styles['project-create-field']}>
              <div className={styles['project-field-header']}>
                <span>Thư mục lưu trữ</span>
                <button
                  type="button"
                  className={styles['change-directory-btn']}
                  onClick={handleChooseDirectory}
                  disabled={isBusy}
                  title="Chọn thư mục khác trên máy tính"
                >
                  <FolderOpen size={13} />
                  <span>Đổi thư mục</span>
                </button>
              </div>
              <input
                readOnly
                value={projectsDirectory || 'Chưa chọn thư mục...'}
                className={styles['project-directory-input']}
                title={projectsDirectory}
                onClick={handleChooseDirectory}
                placeholder="Nhấp để chọn thư mục..."
              />
            </div>

            <label className={styles['project-create-field']}>
              <span>Tên dự án</span>
              <input
                autoFocus
                value={projectName}
                onChange={handleProjectNameChange}
                placeholder="Ví dụ: Podcast Episode 24"
                maxLength={120}
                disabled={isBusy}
              />
            </label>

            <div className={styles['project-create-model-row']}>
              <label className={styles['project-create-field']}>
                <span>
                  Text Model mặc định (/v2/responses · khóa provider:{' '}
                  {selectedTextProvider || 'mặc định'})
                </span>
                <select
                  value={selectedTextModel}
                  onChange={handleTextModelChange}
                  disabled={isBusy}
                >
                  {createTextModelOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.provider ? `[${m.provider}] ` : ''}
                      {m.displayName || m.id}
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles['project-create-field']}>
                <span>Reasoning mặc định</span>
                <select
                  value={selectedTextReasoning}
                  onChange={handleTextReasoningChange}
                  disabled={isBusy}
                >
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
              </label>
            </div>

            <div className={styles['project-create-hint']}>
              Provider <code>{selectedTextProvider || 'mặc định'}</code> sẽ được khóa cố
              định cho toàn bộ block Scenario, Send Prompt và Hội thoại của dự án
              này (không áp dụng cho Tạo ảnh và TTS). Trong cùng provider, bạn vẫn có
              thể đổi model tại Cài đặt dự án.
            </div>
          </form>
        )}

        {error && (
          <div className={styles['project-hub-error']} role="alert">
            {error}
          </div>
        )}

        <section className={styles['recent-projects']}>
          <div className={styles['recent-projects-heading']}>
            <div>
              <p className={styles['project-hub-eyebrow']}>GẦN ĐÂY</p>
              <h2>Dự án đang làm</h2>
            </div>
            <span>{recentProjects.length} dự án</span>
          </div>

          {recentProjects.length === 0 ? (
            <div className={styles['project-empty-state']}>
              <FolderOpen size={24} strokeWidth={1.6} />
              <strong>Chưa có dự án gần đây</strong>
              <span>Tạo dự án đầu tiên hoặc mở một project.json có sẵn.</span>
            </div>
          ) : (
            <div className={styles['project-list']}>
              {recentProjects.map((project) => (
                <article
                  key={project.projectFile}
                  className={`${styles['project-card']} ${
                    project.available ? '' : styles['is-missing']
                  }`}
                >
                  <button
                    type="button"
                    data-project-file={project.projectFile}
                    className={styles['project-card-main']}
                    onClick={handleOpenRecent}
                    disabled={!project.available || isBusy}
                  >
                    <span className={styles['project-card-icon']}>
                      <FolderOpen size={18} strokeWidth={1.8} />
                    </span>
                    <span className={styles['project-card-copy']}>
                      <strong>{project.name}</strong>
                      <span className={styles['project-card-path']}>
                        {project.projectDirectory}
                      </span>
                    </span>
                    <span className={styles['project-card-meta']}>
                      <span className={styles['project-badge-row']}>
                        {runningProjectId === project.id && (
                          <span className={styles['project-running-badge']}>
                            Đang chạy
                          </span>
                        )}
                        {recentAiProjectId === project.id && (
                          <span className={styles['project-ai-badge']}>Mới từ AI</span>
                        )}
                        <span className={styles['project-stage-badge']}>
                          {project.available
                            ? stageLabels[project.currentStage] || 'Dự án'
                            : 'Không tìm thấy'}
                        </span>
                      </span>
                      <span>
                        <Clock3 size={12} />
                        {formatLastOpened(project.lastOpenedAt)}
                      </span>
                    </span>
                  </button>

                  <div className={styles['project-card-tools']}>
                    <button
                      type="button"
                      data-project-directory={project.projectDirectory}
                      aria-label={`Mở thư mục ${project.name}`}
                      title="Mở thư mục dự án"
                      disabled={!project.available}
                      onClick={handleRevealProject}
                    >
                      <ExternalLink size={15} />
                    </button>
                    <button
                      type="button"
                      data-project-file={project.projectFile}
                      aria-label={`Xóa ${project.name} khỏi danh sách gần đây`}
                      title="Xóa khỏi danh sách gần đây"
                      onClick={handleRemoveRecent}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
      )}
    </div>
  );
};
