// src/surfaces/SettingsSurface.tsx
// Màn hình Cài đặt & Quản lý Tài khoản Google / Firestore Sync / Gemini API
import React, { useState, useEffect } from 'react';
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
  const [geminiApiKey, setGeminiApiKey] = useState<string>('');
  const [geminiModel, setGeminiModel] = useState<string>('gemini-2.5-flash');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (api) {
      api.getGeminiSettings().then((s) => {
        if (s) {
          setGeminiApiKey(s.apiKey || '');
          setGeminiModel(s.model || 'gemini-2.5-flash');
        }
      });
    }
  }, []);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputEmail.trim()) {
      onSaveManualUser(inputEmail.trim());
      setInputEmail('');
    }
  };

  const handleSaveGeminiSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      await api.saveGeminiSettings({
        apiKey: geminiApiKey.trim(),
        model: geminiModel,
      });
      showToast('✅ Đã lưu cấu hình Gemini API Key thành công!');
    } catch (err: any) {
      showToast(`❌ Lỗi lưu cấu hình: ${err.message}`);
    }
  };

  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Hệ thống: Cài đặt & Quản lý Kết nối</h1>
          <p className="surface-subtitle">
            Quản lý tài khoản Google (Firestore Sync) và cấu hình Gemini API Key phục vụ sinh kịch bản.
          </p>
        </div>
      </div>

      {/* 1. Trạng thái tài khoản hiện tại */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Tài khoản Google đang kết nối (Firestore)</div>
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
                  fontSize: '20px',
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
            </div>
          </div>
        )}
      </div>

      {/* 2. Cấu hình Gemini AI API Key (Tạo kịch bản) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Cấu hình Google Gemini API Key (Tạo kịch bản trực tiếp)</div>
          <span className="badge badge-info">{geminiApiKey ? 'Đã cấu hình' : 'Chưa có key'}</span>
        </div>
        <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginBottom: '14px', lineHeight: '1.5' }}>
          API Key dùng để tự động sinh kịch bản đàm thoại 2 người cho podcast (CDP, JDP, SPD) trực tiếp tại Trạm 1 mà không cần vào web.
        </p>

        <form onSubmit={handleSaveGeminiSettings}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 200px', gap: '12px', marginBottom: '12px' }}>
            <div>
              <label style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', display: 'block', marginBottom: '4px' }}>
                Gemini API Key (AIzaSy...)
              </label>
              <input
                type="password"
                className="input"
                placeholder="Dán Gemini API Key của bạn vào đây..."
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
              />
            </div>

            <div>
              <label style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', display: 'block', marginBottom: '4px' }}>
                Mô hình (Model)
              </label>
              <select
                className="input"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                style={{ height: '35px' }}
              >
                <option value="gemini-2.5-flash">gemini-2.5-flash (Khuyến nghị)</option>
                <option value="gemini-1.5-flash">gemini-1.5-flash</option>
                <option value="gemini-1.5-pro">gemini-1.5-pro</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button variant="primary" type="submit">
              💾 Lưu Cấu hình Gemini
            </Button>
          </div>
        </form>
      </div>

      {/* 3. Thông tin dự án Firestore */}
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

      {/* Toast thông báo */}
      {toastMsg && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            zIndex: 9999,
            background: 'var(--gray-750)',
            border: '1px solid var(--color-border-heavy)',
            color: 'var(--color-text-primary)',
            padding: '10px 16px',
            borderRadius: 'var(--radius-sm)',
            fontSize: '13px',
            boxShadow: '0 8px 24px rgb(0 0 0 / 50%)',
          }}
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
};
