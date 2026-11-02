// src/App.tsx
import React, { useState, useEffect } from 'react';
import {
  GoogleUser,
  ConfigsData,
  ProjectData,
  SpeechProfilesData,
} from './types';
import { Titlebar } from './components/Titlebar';
import { Sidebar, SurfaceId } from './components/Sidebar';
import { ProjectHub } from './components/ProjectHub';
import { ScriptSurface } from './surfaces/ScriptSurface';
import { ScenarioRunnerSurface } from './surfaces/ScenarioRunnerSurface';
import { AiStudioSurface } from './surfaces/AiStudioSurface';
import { CapCutSurface } from './surfaces/CapCutSurface';
import { ReviewSurface } from './surfaces/ReviewSurface';
import { ActivitySurface } from './surfaces/ActivitySurface';
import { SettingsSurface } from './surfaces/SettingsSurface';
import { ProjectFilesSurface } from './surfaces/ProjectFilesSurface';

export const App: React.FC = () => {
  const [activeProject, setActiveProject] = useState<ProjectData | null>(null);
  const [isProjectLoading, setIsProjectLoading] = useState(true);
  const [activeSurface, setActiveSurface] = useState<SurfaceId>('scripts');
  const [user, setUser] = useState<GoogleUser | null>(null);
  const [configs, setConfigs] = useState<ConfigsData | null>(null);
  const [profiles, setProfiles] = useState<SpeechProfilesData | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  function showToast(msg: string) {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  }

  // Nạp dữ liệu ban đầu
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    api
      .getActiveProject()
      .then((project) => {
        setActiveProject(project);
        if (project?.currentStage) {
          setActiveSurface(
            project.currentStage === 'chunker'
              ? 'ai-studio'
              : project.currentStage,
          );
        }
      })
      .finally(() => setIsProjectLoading(false));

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
        showToast('Đã đồng bộ xong dữ liệu từ Firestore!');
        api.getLocalConfigs().then(setConfigs);
        api.getLocalProfiles().then(setProfiles);
      } else if (payload.status === 'error') {
        setIsSyncing(false);
        showToast(`Lỗi đồng bộ: ${payload.error || 'Không xác định'}`);
      }
    });

    return () => {
      unsubscribeSync();
    };
  }, []);

  // Xử lý lưu email Google kết nối Firestore
  async function handleSaveManualUser(email: string) {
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
  }

  // Xử lý đăng xuất
  async function handleLogout() {
    const api = window.podcastStudioApi;
    if (!api) return;
    await api.logoutGoogle();
    setUser(null);
    showToast('Đã đăng xuất tài khoản Google.');
  }

  // Xử lý kích hoạt Sync từ Firestore
  async function handleTriggerSync(targetEmail?: string) {
    const api = window.podcastStudioApi;
    const emailToUse = targetEmail || user?.email;
    if (!api || !emailToUse) {
      showToast('Vui lòng kết nối tài khoản Google trước');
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
  }

  function handleProjectOpened(project: ProjectData) {
    setActiveProject(project);
    setActiveSurface(
      project.currentStage === 'chunker'
        ? 'ai-studio'
        : project.currentStage,
    );
  }

  function handleProjectUpdated(project: ProjectData) {
    setActiveProject(project);
  }

  function handleOpenSettings() {
    setActiveSurface('settings');
  }

  function handleOpenProjectDirectory() {
    void window.podcastStudioApi.openProjectPath();
  }

  function handleCloseProject() {
    void window.podcastStudioApi.closeProject().then(() => {
      setActiveProject(null);
      setActiveSurface('scripts');
    });
  }

  function handleTriggerSyncClick() {
    void handleTriggerSync();
  }

  if (isProjectLoading) {
    return (
      <div className="project-hub-loading">
        <span className="state-dot is-busy" />
        <span>Đang tải Project Hub...</span>
      </div>
    );
  }

  if (!activeProject) {
    return (
      <ProjectHub onProjectOpened={handleProjectOpened} />
    );
  }

  return (
    <div className="app-shell">
      {/* Titlebar cố định ở đỉnh */}
      <Titlebar
        user={user}
        isSyncing={isSyncing}
        onOpenSettings={handleOpenSettings}
      />

      {/* Sidebar điều hướng 252px */}
      <Sidebar
        activeSurface={activeSurface}
        onSelectSurface={setActiveSurface}
        user={user}
        isSyncing={isSyncing}
        projectName={activeProject.name}
        onOpenProjectDirectory={handleOpenProjectDirectory}
        onCloseProject={handleCloseProject}
      />

      {/* Vùng làm việc chính Workspace */}
      <main
        className={`workspace ${
          activeSurface === 'project-files'
            ? 'workspace-project-files'
            : ''
        }`}
      >
        {activeSurface === 'scripts' && (
          <ScriptSurface
            user={user}
            configs={configs}
            profiles={profiles}
            project={activeProject}
            isSyncing={isSyncing}
            onTriggerSync={handleTriggerSyncClick}
            onOpenSettings={handleOpenSettings}
            onProjectUpdated={handleProjectUpdated}
            onNotify={showToast}
          />
        )}

        {activeSurface === 'scenario-runner' && (
          <ScenarioRunnerSurface
            configs={configs}
            project={activeProject}
          />
        )}

        {activeSurface === 'ai-studio' && (
          <AiStudioSurface
            profiles={profiles}
            project={activeProject}
          />
        )}
        {activeSurface === 'capcut' && (
          <CapCutSurface />
        )}
        {activeSurface === 'review' && <ReviewSurface />}
        {activeSurface === 'activity' && <ActivitySurface onNotify={showToast} />}
        {activeSurface === 'project-files' && (
          <ProjectFilesSurface
            project={activeProject}
            onNotify={showToast}
          />
        )}

        {activeSurface === 'settings' && (
          <SettingsSurface
            user={user}
            isSyncing={isSyncing}
            onSaveManualUser={handleSaveManualUser}
            onLogout={handleLogout}
            onTriggerSync={handleTriggerSyncClick}
          />
        )}
      </main>

      {/* Toast thông báo nhanh góc màn hình */}
      {toastMessage && (
        <div className="toast font-mono">
          {toastMessage}
        </div>
      )}
    </div>
  );
};
