// src/components/Titlebar.tsx
import React from 'react';
import { GoogleUser } from '../types';

export interface TitlebarProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  projectName?: string;
  surfaceLabel?: string;
  onOpenSettings: () => void;
}

export const Titlebar: React.FC<TitlebarProps> = ({
  projectName,
  surfaceLabel,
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
    </header>
  );
};
