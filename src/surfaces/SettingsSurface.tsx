// src/surfaces/SettingsSurface.tsx
// Màn hình Cài đặt & Quản lý Tài khoản Google / Firestore Sync / Gemini API
import React, { useState, useEffect } from 'react';
import { 
  Settings, 
  Mail, 
  RefreshCw, 
  Key, 
  Shield, 
  User, 
  LogOut, 
  CheckCircle2, 
  Save, 
  Database,
  FolderOpen,
} from 'lucide-react';
import { GoogleUser } from '../types';
import { Button } from '../components/Button';

export interface SettingsSurfaceProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  onSaveManualUser: (email: string) => void;
  onLogout: () => void;
  onTriggerSync: () => void;
}

export const SettingsSurface: React.FC<SettingsSurfaceProps> = ({
  user,
  isSyncing,
  onSaveManualUser,
  onLogout,
  onTriggerSync,
}) => {
  const [inputEmail, setInputEmail] = useState<string>('');
  const [geminiApiKey, setGeminiApiKey] = useState<string>('');
  const [geminiModel, setGeminiModel] = useState<string>('gemini-2.5-flash');
  const [projectsDirectory, setProjectsDirectory] =
    useState<string>('');
  const [isChoosingProjectsDirectory, setIsChoosingProjectsDirectory] =
    useState(false);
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

      api.getProjectStorageSettings().then((settings) => {
        setProjectsDirectory(settings.projectsDirectory || '');
      });
    }
  }, []);

  async function handleChooseProjectsDirectory() {
    const api = window.podcastStudioApi;
    if (!api) return;

    try {
      setIsChoosingProjectsDirectory(true);
      const result = await api.chooseProjectsDirectory();

      if (!result.canceled) {
        setProjectsDirectory(result.settings.projectsDirectory);
        showToast('Đã cập nhật thư mục chung chứa dự án.');
      }
    } catch (error) {
      showToast(
        error instanceof Error
          ? `Lỗi chọn thư mục: ${error.message}`
          : 'Không thể chọn thư mục chứa dự án.',
      );
    } finally {
      setIsChoosingProjectsDirectory(false);
    }
  }

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (inputEmail.trim()) {
      onSaveManualUser(inputEmail.trim());
      setInputEmail('');
    }
  }

  async function handleSaveGeminiSettings(e: React.FormEvent) {
    e.preventDefault();
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      await api.saveGeminiSettings({
        apiKey: geminiApiKey.trim(),
        model: geminiModel,
      });
      showToast('Đã lưu cấu hình Gemini API Key thành công!');
    } catch (err: any) {
      showToast(`Lỗi lưu cấu hình: ${err.message}`);
    }
  }

  function handleInputEmailChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setInputEmail(event.target.value);
  }

  function handleGeminiApiKeyChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setGeminiApiKey(event.target.value);
  }

  function handleGeminiModelChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setGeminiModel(event.target.value);
  }

  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Settings size={20} strokeWidth={2} className="text-accent" />
            <span>Hệ Thống: Cài Đặt & Quản Lý Kết Nối</span>
          </h1>
        </div>
      </div>

      {/* 1. Trạng thái tài khoản hiện tại */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title flex-row gap-2">
            <Database size={16} strokeWidth={1.8} />
            <span>Tài khoản Google đang kết nối</span>
          </div>
          {user && (
            <span className="badge badge-success font-mono">
              <CheckCircle2 size={11} strokeWidth={2} /> Đã kết nối
            </span>
          )}
        </div>

        {user ? (
          <div>
            <div className="flex-row gap-3" style={{ marginBottom: '16px' }}>
              <div
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: 'var(--radius-round)',
                  background: 'var(--color-surface-alt)',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--color-accent)',
                }}
              >
                <User size={20} strokeWidth={1.8} />
              </div>
              <div>
                <div style={{ fontWeight: 600, fontSize: '15px' }}>{user.name}</div>
                <div className="text-muted font-mono text-xs">
                  {user.email}
                </div>
                {user.updatedAt && (
                  <div className="font-mono text-xs" style={{ color: 'var(--color-text-disabled)', marginTop: '2px' }}>
                    Lần cập nhật cuối: {new Date(user.updatedAt).toLocaleString('vi-VN')}
                  </div>
                )}
              </div>
            </div>

            <div className="flex-row gap-2">
              <Button 
                variant="primary" 
                onClick={onTriggerSync} 
                disabled={isSyncing}
                icon={<RefreshCw size={13} strokeWidth={1.8} className={isSyncing ? 'state-pulse' : ''} />}
              >
                {isSyncing ? 'Đang đồng bộ Firestore...' : 'Đồng bộ ngay'}
              </Button>
              <Button 
                variant="secondary" 
                onClick={onLogout}
                icon={<LogOut size={13} strokeWidth={1.8} />}
              >
                Đổi Email khác / Ngắt kết nối
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <p className="text-muted text-xs" style={{ marginBottom: '16px', lineHeight: '1.6' }}>
              Nhập địa chỉ Email Google đã dùng trên Chrome Extension <code>content-helper</code> để app tự động tải toàn bộ kịch bản và cấu hình giọng nói từ Firestore về máy tính (không cần đăng nhập OAuth phức tạp).
            </p>

            <form onSubmit={handleManualSubmit} className="flex-row gap-2">
              <input
                type="email"
                className="input font-mono"
                placeholder="Nhập địa chỉ email Google (vd: user@gmail.com)..."
                value={inputEmail}
                onChange={handleInputEmailChange}
                style={{ maxWidth: '420px', height: '36px' }}
                required
              />
              <Button 
                variant="primary" 
                type="submit" 
                disabled={!inputEmail.trim() || isSyncing} 
                icon={<Mail size={14} strokeWidth={1.8} />}
                style={{ height: '36px', padding: '0 18px' }}
              >
                {isSyncing ? 'Đang đồng bộ...' : 'Kết nối & Đồng bộ Firestore'}
              </Button>
            </form>

            <div className="text-muted text-xs font-mono" style={{ marginTop: '16px', lineHeight: '1.5' }}>
              <em>Lưu ý:</em> Tại bước 3: Sinh Audio, bạn sẽ đăng nhập tài khoản Google trực tiếp trên giao diện Google AI Studio một lần duy nhất.
            </div>
          </div>
        )}
      </div>

      {/* 2. Thư mục chung chứa dự án */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title flex-row gap-2">
            <FolderOpen size={16} strokeWidth={1.8} />
            <span>Thư mục chứa dự án</span>
          </div>
          <span
            className={`badge ${
              projectsDirectory
                ? 'badge-success'
                : 'badge-neutral'
            } font-mono`}
          >
            {projectsDirectory ? 'Đã cấu hình' : 'Chưa cấu hình'}
          </span>
        </div>

        <p
          className="text-muted text-xs"
          style={{ marginBottom: '12px', lineHeight: '1.5' }}
        >
          Mỗi dự án mới sẽ được tạo thành một thư mục có cùng tên bên
          trong thư mục chung này. Khi tạo dự án, bạn chỉ cần nhập tên
          và nhấn Tạo.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto',
            alignItems: 'end',
            gap: '10px',
          }}
        >
          <label className="flex-col gap-1 text-xs">
            <span className="text-muted">
              Đường dẫn thư mục chung
            </span>
            <input
              className="input font-mono"
              value={projectsDirectory}
              readOnly
              placeholder="Chưa chọn thư mục chứa dự án"
            />
          </label>

          <Button
            type="button"
            variant="primary"
            onClick={handleChooseProjectsDirectory}
            disabled={isChoosingProjectsDirectory}
            icon={<FolderOpen size={13} strokeWidth={1.8} />}
          >
            {isChoosingProjectsDirectory
              ? 'Đang chọn...'
              : projectsDirectory
                ? 'Đổi thư mục'
                : 'Chọn thư mục'}
          </Button>
        </div>
      </div>

      {/* 3. Cấu hình Gemini AI API Key */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title flex-row gap-2">
            <Key size={16} strokeWidth={1.8} />
            <span>Cấu hình Google Gemini API Key</span>
          </div>
          <span className="badge badge-accent font-mono">{geminiApiKey ? 'Đã cấu hình' : 'Chưa có key'}</span>
        </div>
        <p className="text-muted text-xs" style={{ marginBottom: '14px', lineHeight: '1.5' }}>
          API Key dùng để tự động sinh kịch bản đàm thoại 2 người cho podcast (CDP, JDP, SPD) tại bước 2: Tạo kịch bản AI.
        </p>

        <form onSubmit={handleSaveGeminiSettings}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 220px', gap: '12px', marginBottom: '12px' }}>
            <div>
              <label className="text-muted font-mono text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                Gemini API Key
              </label>
              <input
                type="password"
                className="input font-mono"
                placeholder="Dán Gemini API Key của bạn vào đây..."
                value={geminiApiKey}
                onChange={handleGeminiApiKeyChange}
              />
            </div>

            <div>
              <label className="text-muted font-mono text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                Mô hình
              </label>
              <select
                className="select font-mono"
                value={geminiModel}
                onChange={handleGeminiModelChange}
                style={{ height: '34px' }}
              >
                <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                <option value="gemini-1.5-flash">gemini-1.5-flash</option>
                <option value="gemini-1.5-pro">gemini-1.5-pro</option>
              </select>
            </div>
          </div>

          <div className="flex-row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="primary" type="submit" icon={<Save size={13} strokeWidth={2} />}>
              Lưu Cấu hình Gemini
            </Button>
          </div>
        </form>
      </div>

      {/* 4. Thông tin dự án Firestore */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title flex-row gap-2">
            <Shield size={16} strokeWidth={1.8} />
            <span>Thông tin Cloud Backend</span>
          </div>
        </div>
        <div className="font-mono text-muted text-xs" style={{ lineHeight: '1.8' }}>
          <div>Project ID: <strong className="text-primary">chatgpt-content-helper-ex</strong></div>
          <div>Collection Kịch bản: <strong className="text-accent">configs/{'{email}'}</strong></div>
          <div>Collection Giọng AI Studio: <strong className="text-accent">speech_profiles/{'{email}'}</strong></div>
        </div>
      </div>

      {/* Toast thông báo */}
      {toastMsg && (
        <div className="toast font-mono">
          {toastMsg}
        </div>
      )}
    </div>
  );
};
