// src/App.tsx
import React, {
  useCallback,
  useEffect,
  useState,
} from 'react';
import {
  GoogleUser,
  ConfigsData,
  ProjectData,
  ScenarioLibraryData,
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
import { WorkflowSurface } from './surfaces/WorkflowSurface';
import { BpmnDesignerSurface } from './surfaces/BpmnDesignerSurface';
import { adaptScenarioRunnerConfigs } from './workflow-utils';

export type WorkflowRuntimeStatus =
  | 'idle'
  | 'busy'
  | 'ready'
  | 'error';

export type WorkflowRuntimeStatuses = Partial<
  Record<SurfaceId, WorkflowRuntimeStatus>
>;

function normalizeScenarioLibrary(
  library: ScenarioLibraryData | null | undefined,
): ScenarioLibraryData {
  return {
    scenarios: Array.isArray(library?.scenarios)
      ? library.scenarios
      : [],
    syncedAt:
      typeof library?.syncedAt === 'string'
        ? library.syncedAt
        : null,
  };
}

export const App: React.FC = () => {
  const [activeProject, setActiveProject] = useState<ProjectData | null>(null);
  const [isProjectLoading, setIsProjectLoading] = useState(true);
  const [activeSurface, setActiveSurface] = useState<SurfaceId>('scripts');
  const [user, setUser] = useState<GoogleUser | null>(null);
  const [configs, setConfigs] = useState<ConfigsData | null>(null);
  const [scenarioLibrary, setScenarioLibrary] =
    useState<ScenarioLibraryData>({
      scenarios: [],
      syncedAt: null,
    });
  const [profiles, setProfiles] = useState<SpeechProfilesData | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [workflowStatuses, setWorkflowStatuses] =
    useState<WorkflowRuntimeStatuses>({
      scripts: 'idle',
      workflow: 'idle',
      'bpmn-designer': 'idle',
      'scenario-runner': 'idle',
      'ai-studio': 'idle',
      capcut: 'idle',
      review: 'idle',
      activity: 'idle',
    });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  }, []);

  const handleScenarioLibraryChanged = useCallback(
    (library: ScenarioLibraryData) => {
      setScenarioLibrary(
        normalizeScenarioLibrary(library),
      );
    },
    [],
  );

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
    api
      .listScenarioLibrary()
      .then((library) => {
        setScenarioLibrary(
          normalizeScenarioLibrary(library),
        );
      })
      .catch((error) => {
        console.error(
          '[App] Không thể nạp Scenario Library:',
          error,
        );
        setScenarioLibrary(
          normalizeScenarioLibrary(null),
        );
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
        api
          .listScenarioLibrary()
          .then((library) => {
            setScenarioLibrary(
              normalizeScenarioLibrary(library),
            );
          })
          .catch((error) => {
            console.error(
              '[App] Không thể làm mới Scenario Library:',
              error,
            );
          });
        api.getLocalProfiles().then(setProfiles);
      } else if (payload.status === 'error') {
        setIsSyncing(false);
        showToast(`Lỗi đồng bộ: ${payload.error || 'Không xác định'}`);
      }
    });

    // 4. Lắng nghe thay đổi Scenario Library từ MCP hoặc các thao tác khác
    const unsubscribeScenarioChanged = api.onScenarioLibraryChanged
      ? api.onScenarioLibraryChanged(() => {
          api
            .listScenarioLibrary()
            .then((library) => {
              setScenarioLibrary(
                normalizeScenarioLibrary(library),
              );
            })
            .catch((error) => {
              console.error(
                '[App] Không thể làm mới Scenario Library khi nhận sự kiện changed:',
                error,
              );
            });
        })
      : null;

    return () => {
      unsubscribeSync();
      unsubscribeScenarioChanged?.();
    };
  }, []);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api || !activeProject) return;

    let disposed = false;

    const updateStatus = (
      surface: SurfaceId,
      status: WorkflowRuntimeStatus,
    ) => {
      if (disposed) return;
      setWorkflowStatuses((current) => ({
        ...current,
        [surface]: status,
      }));
    };

    void api.getLastScenarioRun().then((run) => {
      if (!run) return;

      if (run.status === 'running') {
        updateStatus('scenario-runner', 'busy');
      } else if (run.status === 'completed') {
        updateStatus('scenario-runner', 'ready');
      } else if (run.status === 'failed') {
        updateStatus('scenario-runner', 'error');
      }
    });

    void api.getChunkStatuses().then((statuses) => {
      const values = Object.values(statuses || {});

      if (
        values.some(
          (item) =>
            item.status === 'queued' ||
            item.status === 'rendering',
        )
      ) {
        updateStatus('ai-studio', 'busy');
      } else if (values.some((item) => item.status === 'error')) {
        updateStatus('ai-studio', 'error');
      } else if (
        values.length > 0 &&
        values.every((item) => item.status === 'completed')
      ) {
        updateStatus('ai-studio', 'ready');
      }
    });

    const unsubscribeScenario = api.onScenarioRunProgress((payload) => {
      if (
        payload.status === 'started' ||
        payload.status === 'task-running' ||
        payload.status === 'task-completed'
      ) {
        updateStatus('scenario-runner', 'busy');
      } else if (payload.status === 'completed') {
        updateStatus('scenario-runner', 'ready');
      } else if (
        payload.status === 'error' ||
        payload.status === 'task-error'
      ) {
        updateStatus('scenario-runner', 'error');
      } else if (payload.status === 'cancelled') {
        updateStatus('scenario-runner', 'idle');
      }
    });

    const unsubscribeAudioProgress = api.onAiStudioProgress(
      (payload) => {
        if (
          payload.status === 'rendering' ||
          payload.status === 'chunk-completed'
        ) {
          updateStatus('ai-studio', 'busy');
        } else if (payload.status === 'all-completed') {
          updateStatus('ai-studio', 'ready');
        } else if (payload.status === 'error') {
          updateStatus('ai-studio', 'error');
        } else if (payload.status === 'aborted') {
          updateStatus('ai-studio', 'idle');
        }
      },
    );

    const unsubscribeChunk = api.onChunkStatusChanged((payload) => {
      if (
        payload.status === 'queued' ||
        payload.status === 'rendering'
      ) {
        updateStatus('ai-studio', 'busy');
      } else if (payload.status === 'error') {
        updateStatus('ai-studio', 'error');
      } else if (payload.status === 'completed') {
        void api.getChunkStatuses().then((statuses) => {
          const values = Object.values(statuses || {});
          updateStatus(
            'ai-studio',
            values.length > 0 &&
              values.every((item) => item.status === 'completed')
              ? 'ready'
              : 'busy',
          );
        });
      }
    });

    return () => {
      disposed = true;
      unsubscribeScenario();
      unsubscribeAudioProgress();
      unsubscribeChunk();
    };
  }, [activeProject?.id]);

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
      api
        .listScenarioLibrary()
        .then((library) => {
          setScenarioLibrary(
            normalizeScenarioLibrary(library),
          );
        })
        .catch((error) => {
          console.error(
            '[App] Không thể làm mới Scenario Library sau sync:',
            error,
          );
        });
      api.getLocalProfiles().then(setProfiles);
    } catch (err: any) {
      showToast(`❌ Lỗi đồng bộ: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  }

  function handleProjectOpened(project: ProjectData) {
    setActiveProject(project);
    setWorkflowStatuses({
      scripts: 'idle',
      workflow: 'idle',
      'bpmn-designer': 'idle',
      'scenario-runner': 'idle',
      'ai-studio': 'idle',
      capcut: 'idle',
      review: 'idle',
      activity: 'idle',
    });
    setActiveSurface(
      project.currentStage === 'chunker'
        ? 'ai-studio'
        : project.currentStage,
    );
  }

  function handleOpenSettings() {
    setActiveSurface('settings');
  }

  function handleOpenProjectDirectory() {
    void window.podcastStudioApi.openProjectPath();
  }

  async function handleCloseProject() {
    const api = window.podcastStudioApi;

    try {
      const result = await api.closeProject();
      const requiresConfirmation =
        typeof result === 'object' &&
        result.requiresConfirmation === true;

      if (requiresConfirmation) {
        const owner = result.automation?.owner;
        const automationLabel =
          owner?.kind === 'audio'
            ? 'sinh audio'
            : owner?.kind === 'scenario'
              ? 'tạo kịch bản'
              : 'automation';
        const shouldStopAndSwitch = window.confirm(
          `Project đang chạy ${automationLabel}. ` +
            'Bạn có muốn dừng an toàn tác vụ hiện tại và đóng Project không?\n\n' +
            'Các output đã hoàn thành sẽ được giữ nguyên.',
        );

        if (!shouldStopAndSwitch) {
          return;
        }

        showToast('Đang dừng automation an toàn...');
        const stoppedResult = await api.closeProject({
          stopAutomation: true,
          timeoutMs: 15000,
        });

        if (
          typeof stoppedResult === 'object' &&
          stoppedResult.closed === false
        ) {
          throw new Error(
            'Automation chưa dừng hoàn toàn nên Project chưa được đóng.',
          );
        }
      }

      setActiveProject(null);
      setActiveSurface('scripts');
      setWorkflowStatuses({});
    } catch (error) {
      showToast(
        error instanceof Error
          ? `Không thể đóng Project: ${error.message}`
          : 'Không thể đóng Project an toàn.',
      );
    }
  }

  function handleTriggerSyncClick() {
    void handleTriggerSync();
  }

  const handleNavigateToDesigner = useCallback(() => {
    setActiveSurface('bpmn-designer');
  }, []);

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
        workflowStatuses={workflowStatuses}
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
            scenarioLibrary={scenarioLibrary}
            profiles={profiles}
            isSyncing={isSyncing}
            onTriggerSync={handleTriggerSyncClick}
            onOpenSettings={handleOpenSettings}
            onScenarioLibraryChanged={
              handleScenarioLibraryChanged
            }
            onNotify={showToast}
          />
        )}

        {activeSurface === 'workflow' && (
          <WorkflowSurface
            configs={{
              scenarioTemplates:
                scenarioLibrary.scenarios.filter(
                  (scenario) =>
                    !scenario.archived &&
                    Boolean(
                      String(scenario.id || '').trim(),
                    ),
                ),
            }}
            project={activeProject}
            onNotify={showToast}
            onProjectUpdated={handleProjectOpened}
            onNavigateToDesigner={handleNavigateToDesigner}
          />
        )}

        {activeSurface === 'bpmn-designer' && (
          <BpmnDesignerSurface
            project={activeProject}
            onNotify={showToast}
            onProjectUpdated={handleProjectOpened}
          />
        )}

        {activeSurface === 'scenario-runner' && (
          <ScenarioRunnerSurface
            key={activeProject.id}
            configs={adaptScenarioRunnerConfigs(
              configs,
              scenarioLibrary,
            )}
            project={activeProject}
            isActive
          />
        )}

        {activeSurface === 'ai-studio' && (
          <AiStudioSurface
            key={activeProject.id}
            profiles={profiles}
            project={activeProject}
            isActive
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
