import React, { FormEvent, useEffect, useState } from 'react';
import {
  Clock3,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  Radio,
  X,
} from 'lucide-react';
import {
  ProjectData,
  RecentProject,
  WorkflowDefinitionSummary,
} from '../types';
import { Button } from './Button';
import styles from './ProjectHub.module.css';

export interface ProjectHubProps {
  onProjectOpened: (project: ProjectData) => void;
}

const stageLabels: Record<string, string> = {
  scripts: 'Kịch bản',
  'scenario-runner': 'Tạo kịch bản AI',
  chunker: 'Sinh Audio',
  'ai-studio': 'Sinh Audio',
  capcut: 'CapCut Subtitles',
  review: 'Nghe thử',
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
}) => {
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [projectName, setProjectName] = useState('');
  const [projectsDirectory, setProjectsDirectory] = useState('');
  const [workflowDefinitions, setWorkflowDefinitions] =
    useState<WorkflowDefinitionSummary[]>([]);
  const [selectedWorkflowKey, setSelectedWorkflowKey] =
    useState('daily-podcast-pilot:1');
  const [isCreating, setIsCreating] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    void window.podcastStudioApi
      .listWorkflowDefinitions()
      .then((definitions) => {
        const publishedDefinitions = definitions.filter(
          (definition) =>
            Boolean(definition.bpmnSource),
        );
        setWorkflowDefinitions(publishedDefinitions);

        const defaultDefinition =
          publishedDefinitions.find(
            (definition) =>
              definition.metadata.defaultTemplate === true,
          ) || publishedDefinitions[0];

        if (defaultDefinition) {
          setSelectedWorkflowKey(
            `${defaultDefinition.definitionId}:${defaultDefinition.version}`,
          );
        }
      })
      .catch(() => {
        setWorkflowDefinitions([]);
      });
  }, []);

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

    const selectedWorkflow =
      workflowDefinitions.find(
        (definition) =>
          `${definition.definitionId}:${definition.version}` ===
          selectedWorkflowKey,
      );

    await runProjectAction(() =>
      window.podcastStudioApi.createProject(
        name,
        selectedWorkflow
          ? {
              definitionId:
                selectedWorkflow.definitionId,
              definitionVersion:
                selectedWorkflow.version,
            }
          : {
              definitionId:
                'daily-podcast-pilot',
              definitionVersion: 1,
            },
      ),
    );
  }

  function handleStartCreating() {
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

  function handleWorkflowDefinitionChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setSelectedWorkflowKey(
      event.currentTarget.value,
    );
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
      <header className={`${styles['project-hub-titlebar']} draggable`}>
        <div className={styles['project-hub-brand']}>
          <span className={styles['project-hub-logo']}>
            <Radio size={17} strokeWidth={1.9} />
          </span>
          <span>Daily Podcast Studio</span>
        </div>
      </header>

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
                  ? `Dự án sẽ được tạo tại ${projectsDirectory}\\${projectName.trim() || '<tên-dự-án>'}`
                  : 'Lần tạo đầu tiên, ứng dụng sẽ yêu cầu chọn thư mục chung và ghi nhớ cho các dự án tiếp theo.'}
              </span>
            </div>
            <label className={styles['project-name-field']}>
              <span>Tên dự án</span>
              <input
                autoFocus
                value={projectName}
                onChange={handleProjectNameChange}
                placeholder="Ví dụ: Podcast Episode 24"
                maxLength={120}
              />
            </label>
            <label className={styles['project-name-field']}>
              <span>Workflow Definition</span>
              <select
                value={selectedWorkflowKey}
                onChange={
                  handleWorkflowDefinitionChange
                }
                disabled={
                  isBusy ||
                  workflowDefinitions.length === 0
                }
              >
                {workflowDefinitions.length === 0 ? (
                  <option value="daily-podcast-pilot:1">
                    Daily Podcast Pilot · v1
                  </option>
                ) : (
                  workflowDefinitions.map(
                    (definition) => (
                      <option
                        key={`${definition.definitionId}:${definition.version}`}
                        value={`${definition.definitionId}:${definition.version}`}
                      >
                        {definition.metadata.name ||
                          definition.definitionId}{' '}
                        · v{definition.version}
                      </option>
                    ),
                  )
                )}
              </select>
            </label>
            <div className={styles['project-create-actions']}>
              <Button
                type="button"
                onClick={handleCancelCreating}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  !projectName.trim() ||
                  isBusy
                }
              >
                {projectsDirectory
                  ? 'Tạo dự án'
                  : 'Chọn thư mục và tạo'}
              </Button>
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
                      <span className={styles['project-stage-badge']}>
                        {project.available
                          ? stageLabels[project.currentStage] || 'Dự án'
                          : 'Không tìm thấy'}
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
    </div>
  );
};
