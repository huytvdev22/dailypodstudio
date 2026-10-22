// src/surfaces/SettingsSurface.tsx
// Màn hình Cài đặt & Quản lý Tài khoản Google / Firestore Sync
import React, { useState } from 'react';
import { GoogleUser } from '../types';
import { Button } from '../components/Button';

export interface SettingsSurfaceProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  onLoginGoogle: () => void;
  onSaveManualUser: (email: string) => void;
  onLogout: () => void;
  onTriggerSync: () => void;
}

export const SettingsSurface: React.FC<SettingsSurfaceProps> = ({
  user,
  isSyncing,
  onLoginGoogle,
  onSaveManualUser,
  onLogout,
  onTriggerSync,
}) => {
  const [inputEmail, setInputEmail] = useState<string>('');

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputEmail.trim()) {
      onSaveManualUser(inputEmail.trim());
      setInputEmail('');
    }
  };

  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Hệ thống: Tài khoản & Đồng bộ Cloud</h1>
          <p className="surface-subtitle">
            Quản lý tài khoản Google để kéo dữ liệu kịch bản và cấu hình giọng nói từ Firebase Firestore.
          </p>
        </div>
      </div>

      {/* 1. Trạng thái tài khoản hiện tại */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Tài khoản Google đang kết nối</div>
          {user && <span className="badge badge-success">Đã kết nối</span>}
        </div>

        {user ? (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '16px' }}>
              <div 
                style={{ 
                  width: '44px', 
                  height: '44px', 
                  borderRadius: '50%', 
                  background: 'var(--blue-900)', 
                  border: '1px solid var(--blue-300)',
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center',
                  fontSize: '20px'
                }}
              >
                👤
              </div>
              <div>
                <div style={{ fontWeight: 600, fontSize: '15px' }}>{user.name}</div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-tertiary)', fontFamily: 'var(--font-mono)' }}>
                  {user.email}
                </div>
                {user.updatedAt && (
                  <div style={{ fontSize: '11px', color: 'var(--color-text-disabled)', marginTop: '2px' }}>
                    Lần cập nhật cuối: {new Date(user.updatedAt).toLocaleString('vi-VN')}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <Button variant="primary" onClick={onTriggerSync} disabled={isSyncing}>
                {isSyncing ? '⏳ Đang đồng bộ Firestore...' : '🔄 Đồng bộ ngay'}
              </Button>
              <Button variant="danger" onClick={onLogout}>
                Đăng xuất
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)', marginBottom: '16px', lineHeight: '1.5' }}>
              Bạn chưa kết nối tài khoản Google. Hãy đăng nhập bằng tài khoản anh từng dùng trên Chrome Extension <code>content-helper</code> để app tự động tải toàn bộ kịch bản và cấu hình giọng nói về máy.
            </p>

            {/* Cách 1: Đăng nhập Google OAuth */}
            <div style={{ marginBottom: '20px' }}>
              <Button variant="primary" onClick={onLoginGoogle} style={{ height: '38px', padding: '0 20px' }}>
                🔑 Đăng nhập bằng Google (OAuth)
              </Button>
            </div>

            <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '16px', marginTop: '16px' }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: '8px' }}>
                HOẶC: Nhập trực tiếp Email Google để đồng bộ ngay
              </div>
              <form onSubmit={handleManualSubmit} style={{ display: 'flex', gap: '10px' }}>
                <input
                  type="email"
                  className="input"
                  placeholder="Nhập địa chỉ email tài khoản Google (vd: user@gmail.com)..."
                  value={inputEmail}
                  onChange={(e) => setInputEmail(e.target.value)}
                  style={{ maxWidth: '400px' }}
                />
                <Button variant="secondary" type="submit" disabled={!inputEmail.trim()}>
                  Lưu & Đồng bộ
                </Button>
              </form>
              <p style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '6px' }}>
                * Dữ liệu trên Firestore của Chrome Extension được lưu theo khóa là Email người dùng.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 2. Thông tin dự án Firestore */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Thông tin Cloud Backend</div>
        </div>
        <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', lineHeight: '1.8', fontFamily: 'var(--font-mono)' }}>
          <div>Project ID: <strong>chatgpt-content-helper-ex</strong></div>
          <div>Collection Kịch bản: <strong>configs/{'{email}'}</strong></div>
          <div>Collection Giọng AI Studio: <strong>speech_profiles/{'{email}'}</strong></div>
        </div>
      </div>
    </div>
  );
};
