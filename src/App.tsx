// src/App.tsx
import React, { useState, useEffect } from 'react';
import { GoogleUser, ConfigsData, SpeechProfilesData } from './types';
import { Titlebar } from './components/Titlebar';
import { Sidebar, SurfaceId } from './components/Sidebar';
import { ScriptSurface } from './surfaces/ScriptSurface';
import { ChunkerSurface } from './surfaces/ChunkerSurface';
import { AiStudioSurface } from './surfaces/AiStudioSurface';
import { CapCutSurface } from './surfaces/CapCutSurface';
import { ReviewSurface } from './surfaces/ReviewSurface';
import { SettingsSurface } from './surfaces/SettingsSurface';

export const App: React.FC = () => {
  const [activeSurface, setActiveSurface] = useState<SurfaceId>('scripts');
  const [user, setUser] = useState<GoogleUser | null>(null);
  const [configs, setConfigs] = useState<ConfigsData | null>(null);
  const [profiles, setProfiles] = useState<SpeechProfilesData | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [selectedScript, setSelectedScript] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Nạp dữ liệu ban đầu
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    // 1. Lấy thông tin tài khoản hiện tại
    api.getGoogleUser().then((u) => {
      setUser(u);
    });

    // 2. Lấy dữ liệu local kịch bản & profile
    api.getLocalConfigs().then((cfg) => {
      setConfigs(cfg);
    });
    api.getLocalProfiles().then((prof) => {
      setProfiles(prof);
    });

    // 3. Lắng nghe tiến trình sync
    const unsubscribeSync = api.onSyncProgress((payload) => {
      if (payload.status === 'syncing') {
        setIsSyncing(true);
      } else if (payload.status === 'completed') {
        setIsSyncing(false);
        showToast('✅ Đã đồng bộ xong dữ liệu từ Firestore!');
        api.getLocalConfigs().then(setConfigs);
        api.getLocalProfiles().then(setProfiles);
      } else if (payload.status === 'error') {
        setIsSyncing(false);
        showToast(`❌ Lỗi đồng bộ: ${payload.error || 'Không xác định'}`);
      }
    });

    return () => {
      unsubscribeSync();
    };
  }, []);

  // Xử lý đăng nhập Google OAuth
  const handleLoginGoogle = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const loggedUser = await api.loginGoogle();
      if (loggedUser) {
        setUser(loggedUser);
        showToast(`Chào mừng ${loggedUser.name}! Đang đồng bộ dữ liệu...`);
        handleTriggerSync(loggedUser.email);
      }
    } catch (err: any) {
      showToast(`Lỗi đăng nhập: ${err.message}`);
    }
  };

  // Xử lý lưu email Google thủ công
  const handleSaveManualUser = async (email: string) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const saved = await api.saveGoogleUser({ email });
      setUser(saved);
      showToast(`Đã lưu email ${email}! Bắt đầu đồng bộ...`);
      handleTriggerSync(email);
    } catch (err: any) {
      showToast(`Lỗi: ${err.message}`);
    }
  };

  // Xử lý đăng xuất
  const handleLogout = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    await api.logoutGoogle();
    setUser(null);
    showToast('Đã đăng xuất tài khoản Google.');
  };

  // Xử lý kích hoạt Sync từ Firestore
  const handleTriggerSync = async (targetEmail?: string) => {
    const api = window.podcastStudioApi;
    const emailToUse = targetEmail || user?.email;
    if (!api || !emailToUse) {
      showToast('⚠️ Vui lòng kết nối tài khoản Google trước');
      return;
    }

    try {
      setIsSyncing(true);
      const result = await api.syncConfigs(emailToUse);
      if (result.errors && result.errors.length > 0) {
        showToast(`⚠️ Đồng bộ xong với ${result.errors.length} cảnh báo`);
      } else {
        showToast('✅ Đồng bộ Firestore thành công!');
      }
      api.getLocalConfigs().then(setConfigs);
      api.getLocalProfiles().then(setProfiles);
    } catch (err: any) {
      showToast(`❌ Lỗi đồng bộ: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Chuyển kịch bản sang Trạm 2 (Chunker)
  const handleSelectScriptForChunker = (scriptText: string) => {
    setSelectedScript(scriptText);
    setActiveSurface('chunker');
  };

  return (
    <div className="app-shell">
      {/* Titlebar cố định ở đỉnh */}
      <Titlebar
        user={user}
        isSyncing={isSyncing}
        onOpenSettings={() => setActiveSurface('settings')}
      />

      {/* Sidebar điều hướng 252px */}
      <Sidebar
        activeSurface={activeSurface}
        onSelectSurface={setActiveSurface}
        user={user}
        isSyncing={isSyncing}
        onTriggerSync={() => handleTriggerSync()}
      />

      {/* Vùng làm việc chính Workspace */}
      <main className="workspace">
        {activeSurface === 'scripts' && (
          <ScriptSurface
            user={user}
            configs={configs}
            profiles={profiles}
            isSyncing={isSyncing}
            onTriggerSync={() => handleTriggerSync()}
            onSelectScriptForChunker={handleSelectScriptForChunker}
            onOpenSettings={() => setActiveSurface('settings')}
          />
        )}

        {activeSurface === 'chunker' && (
          <ChunkerSurface
            initialScript={selectedScript}
            onProceedToAiStudio={(chunks) => {
              showToast(`Đã chuẩn bị ${chunks.length} chunks cho Trạm 3: Sinh Audio`);
              setActiveSurface('ai-studio');
            }}
          />
        )}

        {activeSurface === 'ai-studio' && (
          <AiStudioSurface
            profiles={profiles}
            onProceedToCapCut={() => {
              showToast('👉 Chuyển sang Trạm 4: CapCut Parser');
              setActiveSurface('capcut');
            }}
          />
        )}
        {activeSurface === 'capcut' && (
          <CapCutSurface
            onProceedToReview={() => {
              showToast('👉 Chuyển sang Trạm 5: Nghe thử & Bàn giao');
              setActiveSurface('review');
            }}
          />
        )}
        {activeSurface === 'review' && <ReviewSurface />}

        {activeSurface === 'settings' && (
          <SettingsSurface
            user={user}
            isSyncing={isSyncing}
            onLoginGoogle={handleLoginGoogle}
            onSaveManualUser={handleSaveManualUser}
            onLogout={handleLogout}
            onTriggerSync={() => handleTriggerSync()}
          />
        )}
      </main>

      {/* Toast thông báo nhanh góc màn hình */}
      {toastMessage && (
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
            backdropFilter: 'blur(12px)',
            animation: 'fadeIn 0.2s ease',
          }}
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
};
