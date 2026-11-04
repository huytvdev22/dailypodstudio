import React, { useMemo } from 'react';
import {
  EmbeddedBrowserShell,
  EmbeddedBrowserTab,
} from './EmbeddedBrowserShell';
import {
  EmbeddedBrowserAdapter,
  EmbeddedBrowserState,
  useEmbeddedBrowserController,
} from './useEmbeddedBrowserController';

export interface ScenarioBrowserHostProps {
  workerCount: number;
  studioUrl: string;
  isActive?: boolean;
}

export const ScenarioBrowserHost: React.FC<ScenarioBrowserHostProps> = ({
  workerCount,
  studioUrl,
  isActive = true,
}) => {
  const fallbackTabs = useMemo<EmbeddedBrowserTab[]>(
    () =>
      Array.from(
        { length: Math.max(1, workerCount) },
        (_, index) => ({
          workerId: index + 1,
          status: 'idle',
          isCreated: false,
        }),
      ),
    [workerCount],
  );

  const adapter = useMemo<EmbeddedBrowserAdapter>(() => {
    const api = window.podcastStudioApi;
    const normalizeState = (
      state: Awaited<ReturnType<typeof api.getScenarioWorkerTabsState>>,
    ): EmbeddedBrowserState => ({
      activeTabId: state.activeTabId,
      isHidden: state.isHidden,
      colorScheme: state.colorScheme || 'dark',
      zoomFactor: state.zoomFactor || 1,
      zoomPercent: state.zoomPercent || 100,
      currentUrl: state.currentUrl || '',
      tabs: state.tabs.map((tab) => ({
        workerId: tab.workerId,
        status: tab.status,
        isCreated: tab.isCreated,
        taskSequence: tab.currentTaskSequence,
        detail: tab.currentTaskSequence
          ? `Đang chạy Prompt #${tab.currentTaskSequence}`
          : 'Đang chờ / Rảnh',
      })),
    });

    return {
      prepare: async () =>
        normalizeState(
          await api.ensureScenarioWorkers({
            count: workerCount,
            studioUrl,
          }),
        ),
      getState: async () =>
        normalizeState(await api.getScenarioWorkerTabsState()),
      subscribe: (listener) =>
        api.onScenarioWorkerTabsUpdate((state) =>
          listener(normalizeState(state)),
        ),
      setBounds: (bounds) => api.setScenarioBrowserBounds(bounds),
      setVisibility: async (visible) =>
        normalizeState(
          await api.setScenarioBrowserVisibility(visible),
        ),
      switchTab: async (workerId) =>
        normalizeState(await api.switchScenarioWorkerTab(workerId)),
      navigateHome: () => api.navigateScenarioBrowser(studioUrl),
      reload: () => api.reloadScenarioBrowser(),
      toggleDevTools: () => api.toggleScenarioBrowserDevTools(),
      toggleColorScheme: async () =>
        normalizeState(
          await api.toggleScenarioBrowserColorScheme(),
        ),
      zoomIn: () => api.zoomInScenarioBrowser(),
      zoomOut: () => api.zoomOutScenarioBrowser(),
      resetZoom: () => api.resetScenarioBrowserZoom(),
    };
  }, [studioUrl, workerCount]);

  const controller = useEmbeddedBrowserController({
    adapter,
    fallbackTabs,
    prepareDependencies: [workerCount, studioUrl],
    isActive,
  });

  return (
    <EmbeddedBrowserShell
      tabs={controller.state.tabs}
      activeTabId={controller.state.activeTabId}
      isHidden={controller.state.isHidden}
      isPreparing={controller.isPreparing}
      errorMessage={controller.errorMessage}
      colorScheme={controller.state.colorScheme}
      zoomFactor={controller.state.zoomFactor}
      zoomPercent={controller.state.zoomPercent}
      currentUrl={controller.state.currentUrl}
      viewportRef={controller.viewportRef}
      viewportLabel="Google AI Studio Scenario Worker Browser"
      hiddenTitle="Worker Browser đang chạy nền"
      hiddenDescription="Web View đang được ẩn. Các tác vụ chạy kịch bản vẫn tiếp tục hoạt động bình thường."
      onSwitchTab={controller.switchTab}
      onToggleVisibility={controller.toggleVisibility}
      onNavigateHome={controller.navigateHome}
      onReload={controller.reload}
      onToggleDevTools={controller.toggleDevTools}
      onToggleColorScheme={controller.toggleColorScheme}
      onZoomOut={controller.zoomOut}
      onZoomIn={controller.zoomIn}
      onResetZoom={controller.resetZoom}
    />
  );
};
