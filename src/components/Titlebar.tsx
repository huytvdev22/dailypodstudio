// src/components/Titlebar.tsx
import React from 'react';
import { GoogleUser } from '../types';
import { StatusDot } from './StatusDot';

export interface TitlebarProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  onOpenSettings: () => void;
}

export const Titlebar: React.FC<TitlebarProps> = ({ user, isSyncing, onOpenSettings }) => {
  return (
    <header className="app-titlebar draggable">
      <div className="titlebar-left no-drag">
        {/* Vùng đệm 76px trên macOS để tránh chèn lên nút traffic lights */}
      </div>

      <div className="titlebar-center">
        <span>Daily Podcast Studio</span>
      </div>

      <div className="titlebar-right no-drag">
        {user ? (
          <button 
            type="button"
            className="badge badge-success"
            onClick={onOpenSettings}
            title={`Đã kết nối: ${user.email} (Bấm để mở cài đặt)`}
          >
            <StatusDot status={isSyncing ? 'busy' : 'ready'} />
            <span className="font-mono">{user.email}</span>
          </button>
        ) : (
          <button 
            type="button"
            className="badge badge-warning" 
            onClick={onOpenSettings}
            title="Chưa kết nối Email Firestore (Bấm để mở cài đặt)"
          >
            <StatusDot status="idle" />
            <span>Chưa kết nối email</span>
          </button>
        )}
      </div>
    </header>
  );
};
