// src/components/Sidebar.tsx
import React from 'react';
import { GoogleUser } from '../types';
import { StatusDot } from './StatusDot';
import { Button } from './Button';

export type SurfaceId = 'scripts' | 'chunker' | 'ai-studio' | 'capcut' | 'review' | 'settings';

export interface SidebarProps {
  activeSurface: SurfaceId;
  onSelectSurface: (id: SurfaceId) => void;
  user: GoogleUser | null;
  isSyncing: boolean;
  onTriggerSync: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSurface,
  onSelectSurface,
  user,
  isSyncing,
  onTriggerSync,
}) => {
  return (
    <aside className="app-sidebar">
      {/* 1. Header Identity */}
      <div className="sidebar-header">
        <div className="app-logo">🎙️</div>
        <div>
          <div className="app-brand-name">Podcast Studio</div>
        </div>
        <div className="app-brand-badge">v1.0</div>
      </div>

      {/* 2. Navigation items */}
      <nav className="sidebar-nav">
        <div className="sidebar-group">
          <h2>Quy trình sản xuất</h2>

          <button
            className={`sidebar-item ${activeSurface === 'scripts' ? 'is-active' : ''}`}
            onClick={() => onSelectSurface('scripts')}
          >
            <StatusDot status="ready" />
            <span className="sidebar-item-label">1. Kịch bản & Sync</span>
          </button>

          <button
            className={`sidebar-item ${activeSurface === 'chunker' ? 'is-active' : ''}`}
            onClick={() => onSelectSurface('chunker')}
          >
            <StatusDot status="idle" />
            <span className="sidebar-item-label">2. Chia câu (Chunker)</span>
          </button>

          <button
            className={`sidebar-item ${activeSurface === 'ai-studio' ? 'is-active' : ''}`}
            onClick={() => onSelectSurface('ai-studio')}
          >
            <StatusDot status="idle" />
            <span className="sidebar-item-label">3. Sinh Audio (AI)</span>
          </button>

          <button
            className={`sidebar-item ${activeSurface === 'capcut' ? 'is-active' : ''}`}
            onClick={() => onSelectSurface('capcut')}
          >
            <StatusDot status="idle" />
            <span className="sidebar-item-label">4. CapCut Subtitles</span>
          </button>

          <button
            className={`sidebar-item ${activeSurface === 'review' ? 'is-active' : ''}`}
            onClick={() => onSelectSurface('review')}
          >
            <StatusDot status="idle" />
            <span className="sidebar-item-label">5. Nghe thử (Review)</span>
          </button>
        </div>

        <div className="sidebar-group">
          <h2>Hệ thống</h2>
          <button
            className={`sidebar-item ${activeSurface === 'settings' ? 'is-active' : ''}`}
            onClick={() => onSelectSurface('settings')}
          >
            <span style={{ fontSize: '14px' }}>⚙️</span>
            <span className="sidebar-item-label">Tài khoản & Sync</span>
          </button>
        </div>
      </nav>

      {/* 3. Footer: Sync status & Quick trigger */}
      <div className="sidebar-footer">
        <Button
          variant="secondary"
          onClick={onTriggerSync}
          disabled={!user || isSyncing}
          style={{ width: '100%', fontSize: '12px' }}
        >
          {isSyncing ? '⏳ Đang đồng bộ...' : '☁️ Đồng bộ Firestore'}
        </Button>
      </div>
    </aside>
  );
};
