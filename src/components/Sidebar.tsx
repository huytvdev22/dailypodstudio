// src/components/Sidebar.tsx
import React from 'react';
import {
  Radio,
  Workflow,
  MessageSquare,
  Layers,
  BookOpen,
  Mic,
  Settings,
  FolderKanban,
  FolderSearch2,
  ExternalLink,
  ChevronLeft,
} from 'lucide-react';
import { GoogleUser } from '../types';
import { StatusDot } from './StatusDot';

export type SurfaceId =
  | 'workflow'
  | 'conversations'
  | 'flows'
  | 'scenarios'
  | 'speech-profiles'
  | 'project-files'
  | 'settings';

export type WorkflowRuntimeStatus = 'idle' | 'busy' | 'ready' | 'error';

export interface SidebarProps {
  activeSurface: SurfaceId;
  onSelectSurface: (id: SurfaceId) => void;
  workflowStatuses: Partial<Record<SurfaceId, WorkflowRuntimeStatus>>;
  user: GoogleUser | null;
  isSyncing: boolean;
  projectName: string;
  availableUpdateVersion?: string | null;
  isCollapsed?: boolean;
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
  availableUpdateVersion,
  isCollapsed = false,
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
    <aside
      className={`dps-app-sidebar ${isCollapsed ? 'dps-is-collapsed' : ''}`}
      aria-hidden={isCollapsed || undefined}
    >
      <div className="dps-sidebar-header">
        <div className="dps-app-logo">
          <Radio size={15} strokeWidth={2} />
        </div>
        <div>
          <div className="dps-app-brand-name">Podcast Studio</div>
        </div>
        <div className="dps-app-brand-badge dps-font-tabular">v2.0</div>
      </div>

      <div className="dps-sidebar-project">
        <div className="dps-sidebar-project-context">
          <span className="dps-sidebar-project-icon">
            <FolderKanban size={14} strokeWidth={1.8} />
          </span>
          <span className="dps-sidebar-project-copy">
            <span>Dự án hiện tại</span>
            <strong title={projectName}>{projectName}</strong>
          </span>
        </div>
        <button
          type="button"
          className="dps-sidebar-project-close"
          onClick={onOpenProjectDirectory}
          title="Mở thư mục dự án trong File Explorer"
          aria-label="Mở thư mục dự án trong File Explorer"
        >
          <ExternalLink size={14} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className="dps-sidebar-project-close"
          onClick={onCloseProject}
          title="Đóng dự án và về Project Hub"
          aria-label="Đóng dự án và về Project Hub"
        >
          <ChevronLeft size={15} strokeWidth={1.8} />
        </button>
      </div>

      <nav className="dps-sidebar-nav">
        <div className="dps-sidebar-group">
          <h2>Dự án hiện tại</h2>

          <button
            type="button"
            data-surface-id="workflow"
            className={`dps-sidebar-item ${activeSurface === 'workflow' ? 'dps-is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="dps-sidebar-item-icon">
              <Workflow size={15} strokeWidth={1.8} />
            </span>
            <span className="dps-sidebar-item-label">Workflow Studio</span>
            <StatusDot
              status={workflowStatuses.workflow || 'idle'}
              title="Trạng thái Workflow Studio"
            />
          </button>

          <button
            type="button"
            data-surface-id="conversations"
            className={`dps-sidebar-item ${
              activeSurface === 'conversations' ? 'dps-is-active' : ''
            }`}
            onClick={handleSelectSurface}
          >
            <span className="dps-sidebar-item-icon">
              <MessageSquare size={15} strokeWidth={1.8} />
            </span>
            <span className="dps-sidebar-item-label">Hội thoại</span>
          </button>

          <button
            type="button"
            data-surface-id="project-files"
            className={`dps-sidebar-item ${
              activeSurface === 'project-files' ? 'dps-is-active' : ''
            }`}
            onClick={handleSelectSurface}
          >
            <span className="dps-sidebar-item-icon">
              <FolderSearch2 size={15} strokeWidth={1.8} />
            </span>
            <span className="dps-sidebar-item-label">Tệp dự án</span>
          </button>
        </div>

        <div className="dps-sidebar-group">
          <h2>Thư viện kênh</h2>

          <button
            type="button"
            data-surface-id="flows"
            className={`dps-sidebar-item ${activeSurface === 'flows' ? 'dps-is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="dps-sidebar-item-icon">
              <Layers size={15} strokeWidth={1.8} />
            </span>
            <span className="dps-sidebar-item-label">Flow Library</span>
          </button>

          <button
            type="button"
            data-surface-id="scenarios"
            className={`dps-sidebar-item ${activeSurface === 'scenarios' ? 'dps-is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="dps-sidebar-item-icon">
              <BookOpen size={15} strokeWidth={1.8} />
            </span>
            <span className="dps-sidebar-item-label">Scenario Library</span>
          </button>

          <button
            type="button"
            data-surface-id="speech-profiles"
            className={`dps-sidebar-item ${
              activeSurface === 'speech-profiles' ? 'dps-is-active' : ''
            }`}
            onClick={handleSelectSurface}
          >
            <span className="dps-sidebar-item-icon">
              <Mic size={15} strokeWidth={1.8} />
            </span>
            <span className="dps-sidebar-item-label">Speech Profiles</span>
          </button>
        </div>

        <div className="dps-sidebar-group">
          <h2>Hệ thống</h2>
          <button
            type="button"
            data-surface-id="settings"
            className={`dps-sidebar-item ${activeSurface === 'settings' ? 'dps-is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="dps-sidebar-item-icon">
              <Settings size={15} strokeWidth={1.8} />
            </span>
            <span className="dps-sidebar-item-label">Cài đặt & Gateway</span>
            {availableUpdateVersion && (
              <span
                className="dps-sidebar-update-badge"
                title={`Có bản cập nhật mới v${availableUpdateVersion}`}
              >
                v{availableUpdateVersion}
              </span>
            )}
          </button>
        </div>
      </nav>

      <div className="dps-sidebar-footer">
        <button
          type="button"
          data-surface-id="settings"
          className="dps-sidebar-account"
          onClick={handleSelectSurface}
          title={user ? `Tài khoản: ${user.email}` : 'Chưa kết nối tài khoản đồng bộ'}
        >
          <StatusDot status={isSyncing ? 'busy' : user ? 'ready' : 'idle'} />
          <span className="dps-sidebar-account-email">
            {user?.email || 'Chưa đăng nhập Sync'}
          </span>
          <Settings size={13} strokeWidth={1.8} />
        </button>
      </div>
    </aside>
  );
};
