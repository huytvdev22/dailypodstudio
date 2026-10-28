// src/components/Titlebar.tsx
import React from 'react';
import { GoogleUser } from '../types';

export interface TitlebarProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  onOpenSettings: () => void;
}

export const Titlebar: React.FC<TitlebarProps> = () => {
  return (
    <header className="app-titlebar draggable">
      <div className="titlebar-left" />

      <div className="titlebar-center">
        <span>Daily Podcast Studio</span>
      </div>

      <div className="titlebar-right no-drag" aria-hidden="true" />
    </header>
  );
};
