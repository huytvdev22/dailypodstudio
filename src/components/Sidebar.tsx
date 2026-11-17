// src/components/Sidebar.tsx
import React from 'react';
import {
  Radio,
  Workflow,
  BookOpen,
  Settings,
  FolderKanban,
  FolderSearch2,
  ExternalLink,
  ChevronLeft,
} from 'lucide-react';
import { GoogleUser } from '../types';
import { StatusDot } from './StatusDot';

export type SurfaceId = 'workflow' | 'scenarios' | 'project-files' | 'settings';

export type WorkflowRuntimeStatus = 'idle' | 'busy' | 'ready' | 'error';

export interface SidebarProps {
  activeSurface: SurfaceId;
  onSelectSurface: (id: SurfaceId) => void;
  workflowStatuses: Partial<Record<SurfaceId, WorkflowRuntimeStatus>>;
  user: GoogleUser | null;
  isSyncing: boolean;
  projectName: string;
  onOpenProjectDirectory: () => void;
  onCloseProject: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSurface,
  onSelectSurface,
  workflowStatuses,
  user,
  isSyncing,
  projectName,
  onOpenProjectDirectory,
  onCloseProject,
}) => {
  function handleSelectSurface(event: React.MouseEvent<HTMLButtonElement>) {
    const surfaceId = event.currentTarget.dataset.surfaceId as SurfaceId | undefined;
    if (surfaceId) {
      onSelectSurface(surfaceId);
    }
  }

  return (
    <aside className="app-sidebar">
      <div className="sidebar-header">
        <div className="app-logo">
          <Radio size={15} strokeWidth={2} />
        </div>
        <div>
          <div className="app-brand-name">Podcast Studio</div>
        </div>
        <div className="app-brand-badge font-tabular">v2.0</div>
      </div>

      <div className="sidebar-project">
        <div className="sidebar-project-context">
          <span className="sidebar-project-icon">
            <FolderKanban size={14} strokeWidth={1.8} />
          </span>
          <span className="sidebar-project-copy">
            <span>Dự án hiện tại</span>
            <strong title={projectName}>{projectName}</strong>
          </span>
        </div>
        <button
          type="button"
          className="sidebar-project-close"
          onClick={onOpenProjectDirectory}
          title="Mở thư mục dự án trong File Explorer"
          aria-label="Mở thư mục dự án trong File Explorer"
        >
          <ExternalLink size={14} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className="sidebar-project-close"
          onClick={onCloseProject}
          title="Đóng dự án và về Project Hub"
          aria-label="Đóng dự án và về Project Hub"
        >
          <ChevronLeft size={15} strokeWidth={1.8} />
        </button>
      </div>

      <nav className="sidebar-nav">
        <div className="sidebar-group">
          <h2>Không gian làm việc</h2>

          <button
            type="button"
            data-surface-id="workflow"
            className={`sidebar-item ${activeSurface === 'workflow' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon">
              <Workflow size={15} strokeWidth={1.8} />
            </span>
            <span className="sidebar-item-label">Workflow Studio</span>
            <StatusDot
              status={workflowStatuses.workflow || 'idle'}
              title="Trạng thái Workflow Studio"
            />
          </button>

          <button
            type="button"
            data-surface-id="scenarios"
            className={`sidebar-item ${activeSurface === 'scenarios' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon">
              <BookOpen size={15} strokeWidth={1.8} />
            </span>
            <span className="sidebar-item-label">Scenario Library</span>
          </button>

          <button
            type="button"
            data-surface-id="project-files"
            className={`sidebar-item ${
              activeSurface === 'project-files' ? 'is-active' : ''
            }`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon">
              <FolderSearch2 size={15} strokeWidth={1.8} />
            </span>
            <span className="sidebar-item-label">Duyệt tệp dự án</span>
          </button>
        </div>

        <div className="sidebar-group">
          <h2>Hệ thống</h2>
          <button
            type="button"
            data-surface-id="settings"
            className={`sidebar-item ${activeSurface === 'settings' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon">
              <Settings size={15} strokeWidth={1.8} />
            </span>
            <span className="sidebar-item-label">Cài đặt & Gateway</span>
          </button>
        </div>
      </nav>

      <div className="sidebar-footer">
        <button
          type="button"
          data-surface-id="settings"
          className="sidebar-account"
          onClick={handleSelectSurface}
          title={user ? `Tài khoản: ${user.email}` : 'Chưa kết nối tài khoản'}
        >
          <StatusDot status={isSyncing ? 'busy' : user ? 'ready' : 'idle'} />
          <span className="sidebar-account-email">
            {user?.email || 'Chưa kết nối email'}
          </span>
          <Settings size={13} strokeWidth={1.8} />
        </button>
      </div>
    </aside>
  );
};
