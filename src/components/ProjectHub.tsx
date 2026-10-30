import React, { FormEvent, useEffect, useState } from 'react';
import {
  Clock3,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  Radio,
  X,
} from 'lucide-react';
import { ProjectData, RecentProject } from '../types';
import { Button } from './Button';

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
  const [isCreating, setIsCreating] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRecentProjects = async () => {
    const projects = await window.podcastStudioApi.getRecentProjects();
    setRecentProjects(projects);
  };

  useEffect(() => {
    void loadRecentProjects();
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

  const handleCreateProject = async (event: FormEvent) => {
    event.preventDefault();
    const name = projectName.trim();
    if (!name) return;

    await runProjectAction(() =>
      window.podcastStudioApi.createProject(name),
    );
  };

  const handleRemoveRecent = async (
    event: React.MouseEvent,
    projectFile: string,
  ) => {
    event.stopPropagation();
    const projects =
      await window.podcastStudioApi.removeRecentProject(projectFile);
    setRecentProjects(projects);
  };

  return (
    <div className="project-hub">
      <header className="project-hub-titlebar draggable">
        <div className="project-hub-brand">
          <span className="project-hub-logo">
            <Radio size={17} strokeWidth={1.9} />
          </span>
          <span>Daily Podcast Studio</span>
        </div>
      </header>

      <main className="project-hub-content">
        <section className="project-hub-hero">
          <div>
            <p className="project-hub-eyebrow">PROJECT HUB</p>
            <h1>Tiếp tục sản xuất podcast</h1>
            <p className="project-hub-description">
              Mỗi dự án quản lý riêng kịch bản, audio, phụ đề và tệp xuất.
            </p>
          </div>

          <div className="project-hub-actions">
            <Button
              variant="primary"
              icon={<FilePlus2 size={16} />}
              onClick={() => setIsCreating(true)}
              disabled={isBusy}
            >
              Tạo dự án
            </Button>
            <Button
              icon={<FolderOpen size={16} />}
              onClick={() =>
                void runProjectAction(() =>
                  window.podcastStudioApi.openProject(),
                )
              }
              disabled={isBusy}
            >
              Mở project.json
            </Button>
          </div>
        </section>

        {isCreating && (
          <form className="project-create-panel" onSubmit={handleCreateProject}>
            <div className="project-create-copy">
              <strong>Tạo dự án mới</strong>
              <span>
                Sau khi nhập tên, chọn thư mục cha để lưu toàn bộ dự án.
              </span>
            </div>
            <label className="project-name-field">
              <span>Tên dự án</span>
              <input
                autoFocus
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
                placeholder="Ví dụ: Podcast Episode 24"
                maxLength={120}
              />
            </label>
            <div className="project-create-actions">
              <Button
                type="button"
                onClick={() => {
                  setIsCreating(false);
                  setProjectName('');
                  setError(null);
                }}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={!projectName.trim() || isBusy}
              >
                Chọn thư mục và tạo
              </Button>
            </div>
          </form>
        )}

        {error && (
          <div className="project-hub-error" role="alert">
            {error}
          </div>
        )}

        <section className="recent-projects">
          <div className="recent-projects-heading">
            <div>
              <p className="project-hub-eyebrow">GẦN ĐÂY</p>
              <h2>Dự án đang làm</h2>
            </div>
            <span>{recentProjects.length} dự án</span>
          </div>

          {recentProjects.length === 0 ? (
            <div className="project-empty-state">
              <FolderOpen size={24} strokeWidth={1.6} />
              <strong>Chưa có dự án gần đây</strong>
              <span>Tạo dự án đầu tiên hoặc mở một project.json có sẵn.</span>
            </div>
          ) : (
            <div className="project-list">
              {recentProjects.map((project) => (
                <article
                  key={project.projectFile}
                  className={`project-card ${
                    project.available ? '' : 'is-missing'
                  }`}
                >
                  <button
                    type="button"
                    className="project-card-main"
                    onClick={() =>
                      void runProjectAction(() =>
                        window.podcastStudioApi.openProject(
                          project.projectFile,
                        ),
                      )
                    }
                    disabled={!project.available || isBusy}
                  >
                    <span className="project-card-icon">
                      <FolderOpen size={18} strokeWidth={1.8} />
                    </span>
                    <span className="project-card-copy">
                      <strong>{project.name}</strong>
                      <span className="project-card-path">
                        {project.projectDirectory}
                      </span>
                    </span>
                    <span className="project-card-meta">
                      <span className="project-stage-badge">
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

                  <div className="project-card-tools">
                    <button
                      type="button"
                      aria-label={`Mở thư mục ${project.name}`}
                      title="Mở thư mục dự án"
                      disabled={!project.available}
                      onClick={() =>
                        void window.podcastStudioApi.revealProject(
                          project.projectDirectory,
                        )
                      }
                    >
                      <ExternalLink size={15} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Xóa ${project.name} khỏi danh sách gần đây`}
                      title="Xóa khỏi danh sách gần đây"
                      onClick={(event) =>
                        void handleRemoveRecent(event, project.projectFile)
                      }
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
