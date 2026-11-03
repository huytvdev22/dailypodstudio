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

export interface StudioBrowserHostProps {
  concurrency?: number;
  onReload?: () => void;
  isActive?: boolean;
}

export const StudioBrowserHost: React.FC<StudioBrowserHostProps> = ({
  concurrency = 2,
  isActive = true,
}) => {
  const fallbackTabs = useMemo<EmbeddedBrowserTab[]>(
    () =>
      Array.from(
        { length: Math.max(1, concurrency) },
        (_, index) => ({
          workerId: index + 1,
          status: 'idle',
          isCreated: index === 0,
        }),
      ),
    [concurrency],
  );

  const adapter = useMemo<EmbeddedBrowserAdapter>(() => {
    const api = window.podcastStudioApi;
    const normalizeState = (
      state: Awaited<ReturnType<typeof api.getWorkerTabsState>>,
    ): EmbeddedBrowserState => ({
      activeTabId: state.activeTabId || 1,
      isHidden: Boolean(state.isWebviewHidden),
      zoomFactor: state.zoomFactor || 1,
      zoomPercent: state.zoomPercent || 100,
      tabs: (state.tabs || []).map((tab) => ({
        workerId: tab.workerId,
        status: tab.status,
        isCreated: Boolean(tab.isCreated),
        taskSequence: tab.chunkSeq || undefined,
        detail:
          tab.status === 'running'
            ? `Đang tạo Đoạn #${tab.chunkSeq || '?'}${
                tab.speaker ? ` (${tab.speaker})` : ''
              }`
            : 'Đang chờ / Rảnh',
      })),
    });

    return {
      getState: async () =>
        normalizeState(await api.getWorkerTabsState()),
      subscribe: (listener) =>
        api.onWorkerTabsUpdate((state) =>
          listener(normalizeState(state)),
        ),
      setBounds: (bounds) => api.setBrowserBounds(bounds),
      setVisibility: async (visible) => {
        await api.setWebviewVisibility(visible);
        return normalizeState(await api.getWorkerTabsState());
      },
      switchTab: async (workerId) => {
        await api.switchWorkerTab(workerId);
        return normalizeState(await api.getWorkerTabsState());
      },
      navigateHome: () => api.navigateDefaultUrl(),
      reload: () => api.reloadBrowser(),
      toggleDevTools: () => api.toggleBrowserDevTools(),
      zoomIn: () => api.zoomInBrowser(),
      zoomOut: () => api.zoomOutBrowser(),
      resetZoom: () => api.resetBrowserZoom(),
    };
  }, []);

  const controller = useEmbeddedBrowserController({
    adapter,
    fallbackTabs,
    prepareDependencies: [],
    isActive,
  });

  return (
    <EmbeddedBrowserShell
      tabs={controller.state.tabs}
      activeTabId={controller.state.activeTabId}
      isHidden={controller.state.isHidden}
      isPreparing={controller.isPreparing}
      errorMessage={controller.errorMessage}
      zoomFactor={controller.state.zoomFactor}
      zoomPercent={controller.state.zoomPercent}
      viewportRef={controller.viewportRef}
      viewportLabel="Google AI Studio Audio Worker Browser"
      hiddenTitle="Chế độ chạy nền đang bật"
      hiddenDescription="Web View đang được ẩn để giảm tải hiển thị. Các tác vụ Playwright và sinh âm thanh vẫn tiếp tục hoạt động bình thường."
      onSwitchTab={controller.switchTab}
      onToggleVisibility={controller.toggleVisibility}
      onNavigateHome={controller.navigateHome}
      onReload={controller.reload}
      onToggleDevTools={controller.toggleDevTools}
      onZoomOut={controller.zoomOut}
      onZoomIn={controller.zoomIn}
      onResetZoom={controller.resetZoom}
    />
  );
};
