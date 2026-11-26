// src/components/Titlebar.tsx
import React from 'react';
import { GoogleUser } from '../types';

export interface TitlebarProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  projectName?: string;
  surfaceLabel?: string;
  onOpenSettings: () => void;
  rightSlot?: React.ReactNode;
}

const isWindowsPlatform =
  typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent);

export const Titlebar: React.FC<TitlebarProps> = ({
  projectName,
  surfaceLabel,
  rightSlot,
}) => {
  return (
    <header className="dps-app-titlebar dps-window-drag">
      <div className="dps-titlebar-left" />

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
