// src/components/Titlebar.tsx
import React from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { GoogleUser } from '../types';

export interface TitlebarProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  projectName?: string;
  surfaceLabel?: string;
  onOpenSettings: () => void;
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  rightSlot?: React.ReactNode;
}

const isWindowsPlatform =
  typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent);

export const Titlebar: React.FC<TitlebarProps> = ({
  projectName,
  surfaceLabel,
  isSidebarCollapsed = false,
  onToggleSidebar,
  rightSlot,
}) => {
  return (
    <header className="dps-app-titlebar dps-window-drag">
      <div
        className={`dps-titlebar-left dps-no-drag ${
          isWindowsPlatform ? 'dps-titlebar-left-win' : ''
        }`}
      >
        {onToggleSidebar && (
          <button
            type="button"
            className="dps-titlebar-sidebar-toggle"
            onClick={onToggleSidebar}
            aria-label={isSidebarCollapsed ? 'Mở menu sidebar' : 'Đóng menu sidebar'}
            aria-expanded={!isSidebarCollapsed}
            title={isSidebarCollapsed ? 'Mở menu sidebar' : 'Đóng menu sidebar'}
          >
            {isSidebarCollapsed ? (
              <PanelLeftOpen size={15} strokeWidth={1.8} />
            ) : (
              <PanelLeftClose size={15} strokeWidth={1.8} />
            )}
          </button>
        )}
      </div>

      <div className="dps-titlebar-center">
        <span>{projectName || 'Daily Podcast Studio'}</span>
        {surfaceLabel && (
          <>
            <span>/</span>
            <span>{surfaceLabel}</span>
          </>
        )}
      </div>

      <div className="dps-titlebar-right dps-no-drag" aria-hidden="true" />

      {rightSlot && (
        <div
          className={`dps-titlebar-actions dps-no-drag ${
            isWindowsPlatform ? 'dps-titlebar-actions-win' : ''
          }`}
        >
          {rightSlot}
        </div>
      )}
    </header>
  );
};
