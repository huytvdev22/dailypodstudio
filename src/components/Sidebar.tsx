// src/components/Sidebar.tsx
import React from 'react';
import { 
  Radio, 
  FileText, 
  Workflow,
  Cpu, 
  Subtitles, 
  Headphones, 
  Activity, 
  Settings, 
  FolderKanban,
  FolderSearch2,
  ExternalLink,
  ChevronLeft,
} from 'lucide-react';
import { GoogleUser } from '../types';
import { StatusDot } from './StatusDot';

export type SurfaceId =
  | 'scripts'
  | 'workflow'
  | 'bpmn-designer'
  | 'scenario-runner'
  | 'ai-studio'
  | 'capcut'
  | 'review'
  | 'activity'
  | 'project-files'
  | 'settings';

export type WorkflowRuntimeStatus =
  | 'idle'
  | 'busy'
  | 'ready'
  | 'error';

export interface SidebarProps {
  activeSurface: SurfaceId;
  onSelectSurface: (id: SurfaceId) => void;
  workflowStatuses: Partial<
    Record<SurfaceId, WorkflowRuntimeStatus>
  >;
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
  function handleSelectSurface(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const surfaceId = event.currentTarget.dataset.surfaceId as
      | SurfaceId
      | undefined;

    if (surfaceId) {
      onSelectSurface(surfaceId);
    }
  }

  return (
    <aside className="app-sidebar">
      {/* 1. Header Identity */}
      <div className="sidebar-header">
        <div className="app-logo">
          <Radio size={16} strokeWidth={2} />
        </div>
        <div>
          <div className="app-brand-name">Podcast Studio</div>
        </div>
        <div className="app-brand-badge font-tabular">v1.0</div>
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

      {/* 2. Navigation items */}
      <nav className="sidebar-nav">
        <div className="sidebar-group">
          <h2>Quy trình sản xuất</h2>

          <button
            type="button"
            data-surface-id="scripts"
            className={`sidebar-item ${activeSurface === 'scripts' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon"><FileText size={15} strokeWidth={1.8} /></span>
            <span className="sidebar-item-label">1. Kịch bản & Sync</span>
            <StatusDot
              status={workflowStatuses.scripts || 'idle'}
              title="Trạng thái bước Kịch bản & Sync"
            />
          </button>

          <button
            type="button"
            data-surface-id="workflow"
            className={`sidebar-item ${activeSurface === 'workflow' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon">
              <Workflow size={15} strokeWidth={1.8} />
            </span>
            <span className="sidebar-item-label">
              BPMN Workflow Pilot
            </span>
            <StatusDot
              status={workflowStatuses.workflow || 'idle'}
              title="Trạng thái BPMN Workflow Pilot"
            />
          </button>

          <button
            type="button"
            data-surface-id="bpmn-designer"
            className={`sidebar-item ${
              activeSurface === 'bpmn-designer'
                ? 'is-active'
                : ''
            }`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon">
              <Workflow size={15} strokeWidth={1.8} />
            </span>
            <span className="sidebar-item-label">
              BPMN Designer
            </span>
            <StatusDot
              status={
                workflowStatuses['bpmn-designer'] ||
                'idle'
              }
              title="Trạng thái BPMN Designer"
            />
          </button>

          <button
            type="button"
            data-surface-id="scenario-runner"
            className={`sidebar-item ${activeSurface === 'scenario-runner' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon">
              <Workflow size={15} strokeWidth={1.8} />
            </span>
            <span className="sidebar-item-label">2. Tạo kịch bản AI</span>
            <StatusDot
              status={workflowStatuses['scenario-runner'] || 'idle'}
              title="Trạng thái bước Tạo kịch bản AI"
            />
          </button>

          <button
            type="button"
            data-surface-id="ai-studio"
            className={`sidebar-item ${activeSurface === 'ai-studio' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon"><Cpu size={15} strokeWidth={1.8} /></span>
            <span className="sidebar-item-label">3. Sinh Audio</span>
            <StatusDot
              status={workflowStatuses['ai-studio'] || 'idle'}
              title="Trạng thái bước Sinh Audio"
            />
          </button>

          <button
            type="button"
            data-surface-id="capcut"
            className={`sidebar-item ${activeSurface === 'capcut' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon"><Subtitles size={15} strokeWidth={1.8} /></span>
            <span className="sidebar-item-label">4. CapCut Subtitles</span>
            <StatusDot
              status={workflowStatuses.capcut || 'idle'}
              title="Trạng thái bước CapCut Subtitles"
            />
          </button>

          <button
            type="button"
            data-surface-id="review"
            className={`sidebar-item ${activeSurface === 'review' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon"><Headphones size={15} strokeWidth={1.8} /></span>
            <span className="sidebar-item-label">5. Nghe thử</span>
            <StatusDot
              status={workflowStatuses.review || 'idle'}
              title="Trạng thái bước Nghe thử"
            />
          </button>

          <button
            type="button"
            data-surface-id="activity"
            className={`sidebar-item ${activeSurface === 'activity' ? 'is-active' : ''}`}
            onClick={handleSelectSurface}
          >
            <span className="sidebar-item-icon"><Activity size={15} strokeWidth={1.8} /></span>
            <span className="sidebar-item-label">6. Vết hoạt động</span>
            <StatusDot
              status={workflowStatuses.activity || 'idle'}
              title="Trạng thái bước Vết hoạt động"
            />
          </button>
        </div>

        <div className="sidebar-group">
          <h2>Tệp dự án</h2>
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
            <span className="sidebar-item-label">
              Duyệt tệp dự án
            </span>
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
            <span className="sidebar-item-icon"><Settings size={15} strokeWidth={1.8} /></span>
            <span className="sidebar-item-label">Tài khoản & Sync</span>
          </button>
        </div>
      </nav>

      {/* 3. Footer: Sync status & Quick trigger */}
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
