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
    <header className="app-titlebar window-drag-region">
      <div className="titlebar-left" />

      <div className="titlebar-center">
        <span>{projectName || 'Daily Podcast Studio'}</span>
        {surfaceLabel && (
          <>
            <span>/</span>
            <span>{surfaceLabel}</span>
          </>
        )}
      </div>

      <div className="titlebar-right no-drag" aria-hidden="true" />
    </header>
  );
};
