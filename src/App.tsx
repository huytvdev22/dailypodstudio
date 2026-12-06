// src/App.tsx
import React, { useCallback, useEffect, useState } from 'react';
import {
  AppUpdaterState,
  FlowLibraryItem,
  GoogleUser,
  ProjectData,
  ScenarioLibraryData,
  SpeechProfilesData,
} from './types';
import { Titlebar } from './components/Titlebar';
import { Sidebar, SurfaceId } from './components/Sidebar';
import { ProjectHub } from './components/ProjectHub';
import { McpAgentStatusPill } from './components/McpAgentStatusPill';
import { NotificationBell } from './components/NotificationBell';
import { ToastProvider, useToast } from './components/ToastProvider';
import { useMcpAgentStatus } from './hooks/useMcpAgentStatus';
import { useNotifications } from './hooks/useNotifications';
import type { NotificationActionTarget } from './types';
import { WorkflowCanvasSurface } from './surfaces/WorkflowCanvasSurface';
import { ConversationsSurface } from './surfaces/ConversationsSurface';
import { FlowLibrarySurface } from './surfaces/FlowLibrarySurface';
import { ScenarioLibrarySurface } from './surfaces/ScenarioLibrarySurface';
import { SpeechProfilesSurface } from './surfaces/SpeechProfilesSurface';
import { ProjectFilesSurface } from './surfaces/ProjectFilesSurface';
import { SettingsSurface } from './surfaces/SettingsSurface';

export type { WorkflowRuntimeStatus } from './components/Sidebar';

function normalizeScenarioLibrary(
  library: ScenarioLibraryData | null | undefined,
): ScenarioLibraryData {
  return {
    scenarios: Array.isArray(library?.scenarios) ? library.scenarios : [],
    syncedAt: typeof library?.syncedAt === 'string' ? library.syncedAt : null,
  };
}

function resolveInitialSurface(stage?: string): SurfaceId {
  if (
    stage === 'conversations' ||
    stage === 'flows' ||
    stage === 'scenarios' ||
    stage === 'speech-profiles' ||
    stage === 'project-files' ||
    stage === 'settings'
  ) {
    return stage;
  }
  return 'workflow';
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'dps.sidebarCollapsed';

function loadSidebarCollapsedPreference(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function getSurfaceLabel(surface: SurfaceId): string {
  switch (surface) {
    case 'conversations':
      return 'Hội thoại';
    case 'flows':
      return 'Flow Library';
    case 'scenarios':
      return 'Scenario Library';
    case 'speech-profiles':
      return 'Speech Profiles';
    case 'project-files':
      return 'Project Files';
    case 'settings':
      return 'Settings';
    default:
      return 'Workflow Studio';
  }
}

const AppContent: React.FC = () => {
  const [activeProject, setActiveProject] = useState<ProjectData | null>(null);
  const [isProjectLoading, setIsProjectLoading] = useState(true);
  const [activeSurface, setActiveSurface] = useState<SurfaceId>('workflow');
  const [user, setUser] = useState<GoogleUser | null>(null);
  const [scenarioLibrary, setScenarioLibrary] = useState<ScenarioLibraryData>({
    scenarios: [],
    syncedAt: null,
  });
  const [flowLibrary, setFlowLibrary] = useState<FlowLibraryItem[]>([]);
  const [profiles, setProfiles] = useState<SpeechProfilesData | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [workflowStatuses, setWorkflowStatuses] = useState<
    Partial<Record<SurfaceId, 'idle' | 'busy' | 'ready' | 'error'>>
  >({
    workflow: 'idle',
  });
  const [isHubSettingsOpen, setIsHubSettingsOpen] = useState(false);
  const [updaterState, setUpdaterState] = useState<AppUpdaterState | null>(null);
  const [settingsFocusSection, setSettingsFocusSection] = useState<
    'updater' | null
  >(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(
    loadSidebarCollapsedPreference,
  );

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // Bỏ qua lỗi storage nếu bị chặn
      }
      return next;
    });
  }, []);

  const { showToast } = useToast();

  const { status: mcpAgentStatus, dismiss: dismissMcpAgentStatus } =
    useMcpAgentStatus(showToast);

  // Chặn Cmd/Ctrl + A bôi đen toàn bộ text giao diện khi không đứng trong ô nhập liệu hoặc CodeMirror
  useEffect(() => {
    const handleGlobalSelectAll = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) {
        return;
      }
      if (event.key.toLowerCase() !== 'a') return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable ||
        Boolean(target?.closest?.('.cm-editor'))
      ) {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', handleGlobalSelectAll);
    return () => window.removeEventListener('keydown', handleGlobalSelectAll);
  }, []);

  const handleNavigateNotificationTarget = useCallback(
    async (target: NotificationActionTarget) => {
      const api = window.podcastStudioApi;
      if (!api || !target) return;
      const targetProjectId = target.projectId || null;
      const targetSurface: SurfaceId = target.surface || 'workflow';

      try {
        if (targetProjectId && targetProjectId !== activeProject?.id) {
          const recent = await api.getRecentProjects();
          const found = recent.find((item) => item.id === targetProjectId);
          if (found?.projectFile) {
            const opened = await api.openProject(found.projectFile);
            if (opened?.project) {
              setIsHubSettingsOpen(false);
              setActiveProject(opened.project);
              setActiveSurface(targetSurface);
              if (target.surface === 'settings' && target.section === 'updater') {
                setSettingsFocusSection('updater');
              }
              return;
            }
          }
        }
        if (target.surface === 'settings') {
          if (target.section === 'updater') {
            setSettingsFocusSection('updater');
          }
          if (activeProject) {
            setActiveSurface('settings');
          } else {
            setIsHubSettingsOpen(true);
          }
          return;
        }
        if (target.surface && activeProject) {
          setActiveSurface(targetSurface);
        }
      } catch (error) {
        showToast(
          error instanceof Error
            ? error.message
            : 'Không thể điều hướng tới mục thông báo.',
          { variant: 'error' },
        );
      }
    },
    [activeProject, showToast],
  );

  const {
    notifications,
    unreadCount,
    doNotDisturb,
    markRead,
    markAllRead,
    deleteNotification,
    clearNotifications,
    toggleDoNotDisturb,
  } = useNotifications({
    showToast,
    onNavigateTarget: handleNavigateNotificationTarget,
  });

  const handleFocusAiTarget = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    const targetProjectId = mcpAgentStatus.targetProjectId;
    const targetSurface = mcpAgentStatus.targetSurface || 'workflow';

    try {
      if (targetProjectId && targetProjectId !== activeProject?.id) {
        const recent = await api.getRecentProjects();
        const found = recent.find((item) => item.id === targetProjectId);
        if (found?.projectFile) {
          const opened = await api.openProject(found.projectFile);
          if (opened?.project) {
            setActiveProject(opened.project);
            setActiveSurface(targetSurface);
            return;
          }
        }
      }
      if (targetSurface) {
        setActiveSurface(targetSurface);
      }
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : 'Không thể chuyển sang màn hình AI Agent đang thao tác.',
        { variant: 'error' },
      );
    }
  }, [
    activeProject?.id,
    mcpAgentStatus.targetProjectId,
    mcpAgentStatus.targetSurface,
    showToast,
  ]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    api
      .getActiveProject()
      .then((project) => {
        setActiveProject(project);
        if (project?.currentStage) {
          setActiveSurface(resolveInitialSurface(project.currentStage));
        }
      })
      .finally(() => setIsProjectLoading(false));

    api.getGoogleUser().then(setUser);

    api
      .listScenarioLibrary()
      .then((library) => setScenarioLibrary(normalizeScenarioLibrary(library)))
      .catch((error) => {
        console.error('[App] Không thể nạp Scenario Library:', error);
        setScenarioLibrary(normalizeScenarioLibrary(null));
      });

    api.getLocalProfiles().then(setProfiles);

    api
      .getUpdaterState?.()
      .then((loaded) => {
        if (loaded) setUpdaterState(loaded);
      })
      .catch(() => {});

    if (api.listWorkflowDefinitions) {
      api
        .listWorkflowDefinitions()
        .then((res) => {
          setFlowLibrary(Array.isArray(res?.libraryFlows) ? res.libraryFlows : []);
        })
        .catch((error) => {
          console.error('[App] Không thể nạp Flow Library:', error);
        });
    }

    const unsubscribeSync = api.onSyncProgress((payload) => {
      if (payload.status === 'syncing') {
        setIsSyncing(true);
      } else if (payload.status === 'completed') {
        setIsSyncing(false);
        showToast('Đã đồng bộ xong dữ liệu từ Firestore!', { variant: 'success' });
        api
          .listScenarioLibrary()
          .then((library) => setScenarioLibrary(normalizeScenarioLibrary(library)))
          .catch((error) => {
            console.error('[App] Không thể làm mới Scenario Library:', error);
          });
        api.getLocalProfiles().then(setProfiles);

    if (api.listWorkflowDefinitions) {
      api
        .listWorkflowDefinitions()
        .then((res) => {
          setFlowLibrary(Array.isArray(res?.libraryFlows) ? res.libraryFlows : []);
        })
        .catch((error) => {
          console.error('[App] Không thể nạp Flow Library:', error);
        });
    }
      } else if (payload.status === 'error') {
        setIsSyncing(false);
        showToast(`Lỗi đồng bộ: ${payload.error || 'Không xác định'}`, {
          variant: 'error',
        });
      }
    });

    const unsubscribeScenarioChanged = api.onScenarioLibraryChanged
      ? api.onScenarioLibraryChanged(() => {
          api
            .listScenarioLibrary()
            .then((library) => setScenarioLibrary(normalizeScenarioLibrary(library)))
            .catch((error) => {
              console.error(
                '[App] Không thể làm mới Scenario Library khi nhận sự kiện changed:',
                error,
              );
            });
        })
      : null;

    const unsubscribeSpeechProfilesChanged = api.onSpeechProfilesChanged
      ? api.onSpeechProfilesChanged(() => {
          api
            .getLocalProfiles()
            .then(setProfiles)
            .catch((error) => {
              console.error(
                '[App] Không thể làm mới Speech Profiles khi nhận sự kiện changed:',
                error,
              );
            });
        })
      : null;

    const unsubscribeDomainEvent = api.onDomainEvent
      ? api.onDomainEvent((event) => {
          if (event.type === 'project.activated') {
            setIsHubSettingsOpen(false);
            void api.getActiveProject().then((proj) => {
              setActiveProject(proj);
              if (proj?.currentStage) {
                setActiveSurface(resolveInitialSurface(proj.currentStage));
              }
            });
          } else if (event.type === 'project.closed') {
            setIsHubSettingsOpen(false);
            setActiveProject(null);
          } else if (event.type === 'project.updated') {
            const payloadProject = event.payload?.project as
              | ProjectData
              | undefined;
            if (payloadProject?.id) {
              setActiveProject((curr) =>
                curr && curr.id === payloadProject.id ? payloadProject : curr,
              );
            } else {
              void api.getActiveProject().then((proj) => {
                if (proj) {
                  setActiveProject((curr) =>
                    curr && curr.id === proj.id ? proj : curr,
                  );
                }
              });
            }
          } else if (event.type === 'updater.state.changed') {
            const nextState = event.payload?.state as AppUpdaterState | undefined;
            if (nextState) {
              setUpdaterState(nextState);
            }
          } else if (event.type === 'workflow.instance.created') {
            setWorkflowStatuses((prev) => ({ ...prev, workflow: 'busy' }));
          } else if (event.type === 'workflow.task.waiting') {
            setWorkflowStatuses((prev) => ({ ...prev, workflow: 'busy' }));
          } else if (event.type === 'execution.completed') {
            setWorkflowStatuses((prev) => ({ ...prev, workflow: 'ready' }));
          } else if (event.type === 'execution.failed') {
            setWorkflowStatuses((prev) => ({ ...prev, workflow: 'error' }));
          } else if (event.type === 'workflow.library.changed') {
            void api.listWorkflowDefinitions?.().then((res) => {
              setFlowLibrary(Array.isArray(res?.libraryFlows) ? res.libraryFlows : []);
            });
          }
        })
      : null;

    return () => {
      unsubscribeSync();
      unsubscribeScenarioChanged?.();
      unsubscribeSpeechProfilesChanged?.();
      unsubscribeDomainEvent?.();
    };
  }, [showToast]);

  async function handleSaveManualUser(email: string) {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const saved = await api.saveGoogleUser({ email });
      setUser(saved);
      showToast(`Đã lưu email ${email}! Bắt đầu đồng bộ...`, {
        variant: 'success',
      });
      void handleTriggerSync(email);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(`Lỗi: ${message}`, { variant: 'error' });
    }
  }

  async function handleLogout() {
    const api = window.podcastStudioApi;
    if (!api) return;
    await api.logoutGoogle();
    setUser(null);
    showToast('Đã đăng xuất tài khoản Google.', { variant: 'info' });
  }

  async function handleTriggerSync(targetEmail?: string) {
    const api = window.podcastStudioApi;
    const emailToUse = targetEmail || user?.email;
    if (!api || !emailToUse) {
      showToast('Vui lòng kết nối tài khoản Google trước', {
        variant: 'warning',
      });
      return;
    }

    try {
      setIsSyncing(true);
      const result = await api.syncConfigs(emailToUse);
      if (result.errors && result.errors.length > 0) {
        showToast(`Đồng bộ xong với ${result.errors.length} cảnh báo`, {
          variant: 'warning',
        });
      } else {
        showToast('Đồng bộ Firestore thành công!', { variant: 'success' });
      }
      api
        .listScenarioLibrary()
        .then((library) => setScenarioLibrary(normalizeScenarioLibrary(library)))
        .catch((error) => {
          console.error('[App] Không thể làm mới Scenario Library sau sync:', error);
        });
      api.getLocalProfiles().then(setProfiles);

    if (api.listWorkflowDefinitions) {
      api
        .listWorkflowDefinitions()
        .then((res) => {
          setFlowLibrary(Array.isArray(res?.libraryFlows) ? res.libraryFlows : []);
        })
        .catch((error) => {
          console.error('[App] Không thể nạp Flow Library:', error);
        });
    }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      showToast(`Lỗi đồng bộ: ${message}`, { variant: 'error' });
    } finally {
      setIsSyncing(false);
    }
  }

  function handleProjectOpened(project: ProjectData) {
    setIsHubSettingsOpen(false);
    setActiveProject(project);
    setWorkflowStatuses({ workflow: 'idle' });
    setActiveSurface(resolveInitialSurface(project.currentStage));
  }

  const handleOpenSettings = useCallback(() => {
    if (activeProject) {
      setActiveSurface('settings');
    } else {
      setIsHubSettingsOpen(true);
    }
  }, [activeProject]);

  const handleToggleHubSettings = useCallback(() => {
    setSettingsFocusSection(null);
    setIsHubSettingsOpen((prev) => !prev);
  }, []);

  const handleCloseHubSettings = useCallback(() => {
    setSettingsFocusSection(null);
    setIsHubSettingsOpen(false);
  }, []);

  const handleOpenHubUpdaterSettings = useCallback(() => {
    setSettingsFocusSection('updater');
    setIsHubSettingsOpen(true);
  }, []);

  const handleSettingsFocusHandled = useCallback(() => {
    setSettingsFocusSection(null);
  }, []);

  const handleProjectUpdated = useCallback((updatedProject: ProjectData) => {
    setActiveProject(updatedProject);
  }, []);

  const handleOpenConversationsTab = useCallback(() => {
    setActiveSurface('conversations');
  }, []);

  function handleOpenProjectDirectory() {
    void window.podcastStudioApi.openProjectPath();
  }

  async function handleCloseProject() {
    const api = window.podcastStudioApi;

    try {
      const result = await api.closeProject();
      const requiresConfirmation =
        typeof result === 'object' && result.requiresConfirmation === true;

      if (requiresConfirmation) {
        showToast('Đang dừng automation an toàn...', { variant: 'info' });
        const stoppedResult = await api.closeProject({
          stopAutomation: true,
          timeoutMs: 15000,
        });

        if (typeof stoppedResult === 'object' && stoppedResult.closed === false) {
          throw new Error('Automation chưa dừng hoàn toàn nên Project chưa được đóng.');
        }
      }

      setIsHubSettingsOpen(false);
      setActiveProject(null);
      setActiveSurface('workflow');
      setWorkflowStatuses({});
    } catch (error) {
      showToast(
        error instanceof Error
          ? `Không thể đóng Project: ${error.message}`
          : 'Không thể đóng Project an toàn.',
        { variant: 'error' },
      );
    }
  }

  function handleTriggerSyncClick() {
    void handleTriggerSync();
  }

  const refreshScenarioLibrary = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    const library = await api.listScenarioLibrary();
    setScenarioLibrary(normalizeScenarioLibrary(library));
  }, []);

  const refreshSpeechProfiles = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    const nextProfiles = await api.getLocalProfiles();
    setProfiles(nextProfiles);
  }, []);

  const refreshFlowLibrary = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.listWorkflowDefinitions) return;
    const res = await api.listWorkflowDefinitions();
    setFlowLibrary(Array.isArray(res?.libraryFlows) ? res.libraryFlows : []);
  }, []);

  const refreshFlowDependencies = useCallback(async () => {
    await Promise.all([refreshScenarioLibrary(), refreshSpeechProfiles()]);
  }, [refreshScenarioLibrary, refreshSpeechProfiles]);

  const handleAppliedFlowToProject = useCallback(
    (appliedName: string) => {
      setActiveSurface('workflow');
      showToast(`Đã áp dụng Flow "${appliedName}" cho dự án.`, {
        variant: 'success',
      });
    },
    [showToast],
  );

  const availableUpdateVersion =
    updaterState &&
    (updaterState.status === 'available' || updaterState.status === 'downloaded')
      ? updaterState.availableRelease?.version || null
      : null;

  if (isProjectLoading) {
    return (
      <div className="dps-project-hub-loading">
        <McpAgentStatusPill
          status={mcpAgentStatus}
          onDismiss={dismissMcpAgentStatus}
        />
        <span className="dps-state-dot dps-is-busy" />
        <span>Đang tải Project Hub...</span>
      </div>
    );
  }

  if (!activeProject) {
    return (
      <>
        <ProjectHub
          onProjectOpened={handleProjectOpened}
          isSettingsOpen={isHubSettingsOpen}
          onToggleSettings={handleToggleHubSettings}
          onCloseSettings={handleCloseHubSettings}
          onOpenUpdaterSettings={handleOpenHubUpdaterSettings}
          availableUpdateVersion={availableUpdateVersion}
          settingsView={
            <SettingsSurface
              user={user}
              isSyncing={isSyncing}
              onSaveManualUser={handleSaveManualUser}
              onLogout={handleLogout}
              onTriggerSync={handleTriggerSyncClick}
              onNotify={showToast}
              focusSection={settingsFocusSection}
              onFocusSectionHandled={handleSettingsFocusHandled}
              initialUpdaterState={updaterState}
            />
          }
          titlebarActions={
            <NotificationBell
              notifications={notifications}
              unreadCount={unreadCount}
              doNotDisturb={doNotDisturb}
              onMarkRead={markRead}
              onMarkAllRead={markAllRead}
              onDelete={deleteNotification}
              onClearAll={clearNotifications}
              onToggleDnd={toggleDoNotDisturb}
              onNavigateTarget={handleNavigateNotificationTarget}
              onOpenSettings={handleOpenSettings}
            />
          }
        />
        <McpAgentStatusPill
          status={mcpAgentStatus}
          showFocusAction={Boolean(mcpAgentStatus.targetProjectId)}
          onFocusTarget={handleFocusAiTarget}
          onDismiss={dismissMcpAgentStatus}
        />
      </>
    );
  }

  const canFocusAiSurfaceInWorkspace = Boolean(
    (mcpAgentStatus.targetProjectId &&
      mcpAgentStatus.targetProjectId !== activeProject.id) ||
      (mcpAgentStatus.targetSurface &&
        mcpAgentStatus.targetSurface !== activeSurface),
  );

  return (
    <div
      className={`dps-app-shell ${
        isSidebarCollapsed ? 'dps-is-sidebar-collapsed' : ''
      }`}
    >
      <Titlebar
        user={user}
        isSyncing={isSyncing}
        projectName={activeProject.name}
        surfaceLabel={getSurfaceLabel(activeSurface)}
        onOpenSettings={handleOpenSettings}
        isSidebarCollapsed={isSidebarCollapsed}
        onToggleSidebar={handleToggleSidebar}
        rightSlot={
          <NotificationBell
            notifications={notifications}
            unreadCount={unreadCount}
            doNotDisturb={doNotDisturb}
            onMarkRead={markRead}
            onMarkAllRead={markAllRead}
            onDelete={deleteNotification}
            onClearAll={clearNotifications}
            onToggleDnd={toggleDoNotDisturb}
            onNavigateTarget={handleNavigateNotificationTarget}
            onOpenSettings={handleOpenSettings}
          />
        }
      />

      <McpAgentStatusPill
        status={mcpAgentStatus}
        showFocusAction={canFocusAiSurfaceInWorkspace}
        onFocusTarget={handleFocusAiTarget}
        onDismiss={dismissMcpAgentStatus}
      />

      <Sidebar
        activeSurface={activeSurface}
        onSelectSurface={setActiveSurface}
        workflowStatuses={workflowStatuses}
        user={user}
        isSyncing={isSyncing}
        projectName={activeProject.name}
        availableUpdateVersion={availableUpdateVersion}
        isCollapsed={isSidebarCollapsed}
        onOpenProjectDirectory={handleOpenProjectDirectory}
        onCloseProject={handleCloseProject}
      />

      <main
        className={`dps-workspace ${
          activeSurface === 'project-files' ? 'dps-workspace-project-files' : ''
        }`}
      >
        {activeSurface === 'workflow' && (
          <WorkflowCanvasSurface
            project={activeProject}
            flowLibrary={flowLibrary}
            scenarioLibrary={scenarioLibrary}
            profiles={profiles}
            onRefreshFlowLibrary={refreshFlowLibrary}
            onOpenConversationsTab={handleOpenConversationsTab}
            onNotify={showToast}
          />
        )}

        {activeSurface === 'conversations' && (
          <ConversationsSurface project={activeProject} onNotify={showToast} />
        )}

        {activeSurface === 'flows' && (
          <FlowLibrarySurface
            project={activeProject}
            flows={flowLibrary}
            scenarioLibrary={scenarioLibrary}
            profilesData={profiles}
            onRefreshFlows={refreshFlowLibrary}
            onRefreshDependencies={refreshFlowDependencies}
            onAppliedToProject={handleAppliedFlowToProject}
            onNotify={showToast}
          />
        )}

        {activeSurface === 'scenarios' && (
          <ScenarioLibrarySurface
            scenarioLibrary={scenarioLibrary}
            isSyncing={isSyncing}
            onTriggerSync={handleTriggerSyncClick}
            onRefreshLibrary={refreshScenarioLibrary}
            onNotify={showToast}
          />
        )}

        {activeSurface === 'speech-profiles' && (
          <SpeechProfilesSurface
            profilesData={profiles}
            onRefreshProfiles={refreshSpeechProfiles}
            onNotify={showToast}
          />
        )}

        {activeSurface === 'project-files' && (
          <ProjectFilesSurface project={activeProject} onNotify={showToast} />
        )}

        {activeSurface === 'settings' && (
          <SettingsSurface
            user={user}
            isSyncing={isSyncing}
            onSaveManualUser={handleSaveManualUser}
            onLogout={handleLogout}
            onTriggerSync={handleTriggerSyncClick}
            onNotify={showToast}
            focusSection={settingsFocusSection}
            onFocusSectionHandled={handleSettingsFocusHandled}
            initialUpdaterState={updaterState}
            activeProject={activeProject}
            onProjectUpdated={handleProjectUpdated}
          />
        )}
      </main>
    </div>
  );
};

export const App: React.FC = () => (
  <ToastProvider>
    <AppContent />
  </ToastProvider>
);
