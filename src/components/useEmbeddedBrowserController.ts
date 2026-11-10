import { useEffect, useRef, useState } from 'react';
import {
  EmbeddedBrowserTab,
} from './EmbeddedBrowserShell';

export interface EmbeddedBrowserState {
  activeTabId: number;
  isHidden: boolean;
  colorScheme?: 'dark' | 'light';
  zoomFactor: number;
  zoomPercent: number;
  currentUrl?: string;
  tabs: EmbeddedBrowserTab[];
}

export interface EmbeddedBrowserAdapter {
  prepare?: () => Promise<EmbeddedBrowserState | void>;
  getState: () => Promise<EmbeddedBrowserState>;
  subscribe: (
    listener: (state: EmbeddedBrowserState) => void,
  ) => () => void;
  setBounds: (bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => Promise<unknown>;
  setVisibility: (
    visible: boolean,
  ) => Promise<EmbeddedBrowserState | void>;
  switchTab: (
    workerId: number,
  ) => Promise<EmbeddedBrowserState | void>;
  navigateHome: () => Promise<unknown>;
  reload: () => Promise<unknown>;
  toggleDevTools?: () => Promise<unknown>;
  toggleColorScheme?: () => Promise<EmbeddedBrowserState>;
  zoomIn: () => Promise<{
    zoomFactor: number;
    zoomPercent: number;
  }>;
  zoomOut: () => Promise<{
    zoomFactor: number;
    zoomPercent: number;
  }>;
  resetZoom: () => Promise<{
    zoomFactor: number;
    zoomPercent: number;
  }>;
}

export interface UseEmbeddedBrowserControllerOptions {
  adapter: EmbeddedBrowserAdapter;
  fallbackTabs: EmbeddedBrowserTab[];
  prepareDependencies: ReadonlyArray<unknown>;
  isActive?: boolean;
}

const INITIAL_STATE: EmbeddedBrowserState = {
  activeTabId: 1,
  isHidden: false,
  colorScheme: 'dark',
  zoomFactor: 1,
  zoomPercent: 100,
  currentUrl: '',
  tabs: [],
};

export function useEmbeddedBrowserController({
  adapter,
  fallbackTabs,
  prepareDependencies,
  isActive = true,
}: UseEmbeddedBrowserControllerOptions) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;

  const [state, setState] =
    useState<EmbeddedBrowserState>(INITIAL_STATE);
  const [isPreparing, setIsPreparing] = useState(false);
  const [errorMessage, setErrorMessage] =
    useState<string | null>(null);

  const reportError = (error: unknown, fallbackMessage: string) => {
    setErrorMessage(
      error instanceof Error ? error.message : fallbackMessage,
    );
  };

  useEffect(() => {
    let disposed = false;
    const currentAdapter = adapterRef.current;

    const load = async () => {
      setIsPreparing(true);
      setErrorMessage(null);

      try {
        const nextState =
          (await currentAdapter.prepare?.()) ||
          (await currentAdapter.getState());

        if (!disposed && nextState) {
          setState(nextState);
        }
      } catch (error) {
        if (!disposed) {
          reportError(
            error,
            'Không thể khởi tạo Worker Browser.',
          );
        }
      } finally {
        if (!disposed) {
          setIsPreparing(false);
        }
      }
    };

    void load();

    const unsubscribe = currentAdapter.subscribe((nextState) => {
      if (!disposed && nextState) {
        setState(nextState);
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
      void currentAdapter.setVisibility(false);
    };
  }, prepareDependencies);

  useEffect(() => {
    const element = viewportRef.current;
    const currentAdapter = adapterRef.current;
    /*
     * WebContentsView thuộc Electron main process nên không bị ẩn theo
     * display:none của React. Khi chuyển menu hoặc đóng Project, viewport có
     * thể đã bị tháo khỏi DOM trước khi effect đo bounds chạy. Phải gửi lệnh
     * ẩn độc lập với sự tồn tại của element, nếu không native view sẽ tiếp
     * tục phủ lên mọi surface cho đến khi khởi động lại ứng dụng.
     */
    if (!isActive) {
      void currentAdapter.setVisibility(false);
      return;
    }

    if (!element) {
      void currentAdapter.setVisibility(false);
      return;
    }

    let frameId: number | null = null;

    const applyBounds = () => {
      frameId = null;
      const currentElement = viewportRef.current;
      if (!currentElement || state.isHidden || !isActive) return;

      const rect = currentElement.getBoundingClientRect();
      const titlebarHeight = 46;
      const visibleTop = Math.max(
        titlebarHeight,
        Math.round(rect.top),
      );
      const visibleBottom = Math.min(
        window.innerHeight,
        Math.round(rect.bottom),
      );
      const width = Math.max(0, Math.round(rect.width));
      const height = Math.max(0, visibleBottom - visibleTop);

      if (width <= 20 || height <= 20) {
        void currentAdapter.setVisibility(false);
        return;
      }

      void currentAdapter.setVisibility(true);
      void currentAdapter.setBounds({
        x: Math.max(0, Math.round(rect.left)),
        y: visibleTop,
        width,
        height,
      });
    };

    const scheduleBoundsUpdate = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(applyBounds);
    };

    const resizeObserver = new ResizeObserver(scheduleBoundsUpdate);
    resizeObserver.observe(element);
    window.addEventListener('resize', scheduleBoundsUpdate, {
      passive: true,
    });
    window.addEventListener('scroll', scheduleBoundsUpdate, {
      capture: true,
      passive: true,
    });

    scheduleBoundsUpdate();
    const delayedUpdate =
      window.setTimeout(scheduleBoundsUpdate, 180);

    return () => {
      window.clearTimeout(delayedUpdate);
      resizeObserver.disconnect();
      window.removeEventListener('resize', scheduleBoundsUpdate);
      window.removeEventListener(
        'scroll',
        scheduleBoundsUpdate,
        true,
      );

      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [isActive, state.isHidden]);

  const runAction = async (
    action: () => Promise<EmbeddedBrowserState | void>,
    fallbackMessage: string,
  ) => {
    try {
      setErrorMessage(null);
      const nextState = await action();
      if (nextState) setState(nextState);
    } catch (error) {
      reportError(error, fallbackMessage);
    }
  };

  const updateZoom = async (
    action: () => Promise<{
      zoomFactor: number;
      zoomPercent: number;
    }>,
    fallbackMessage: string,
  ) => {
    try {
      setErrorMessage(null);
      const result = await action();
      setState((currentState) => ({
        ...currentState,
        zoomFactor: result.zoomFactor,
        zoomPercent: result.zoomPercent,
      }));
    } catch (error) {
      reportError(error, fallbackMessage);
    }
  };

  return {
    viewportRef,
    state: {
      ...state,
      tabs: state.tabs.length > 0 ? state.tabs : fallbackTabs,
    },
    isPreparing,
    errorMessage,
    switchTab: (workerId: number) =>
      runAction(
        async () => {
          if (state.isHidden) {
            await adapterRef.current.setVisibility(true);
          }
          return adapterRef.current.switchTab(workerId);
        },
        'Không thể chuyển Worker tab.',
      ),
    toggleVisibility: () =>
      runAction(
        () =>
          adapterRef.current.setVisibility(state.isHidden),
        'Không thể đổi chế độ hiển thị Worker Browser.',
      ),
    navigateHome: () =>
      runAction(
        async () => {
          await adapterRef.current.navigateHome();
        },
        'Không thể mở trang mặc định.',
      ),
    reload: () =>
      runAction(
        async () => {
          await adapterRef.current.reload();
        },
        'Không thể tải lại Worker Browser.',
      ),
    toggleDevTools: adapter.toggleDevTools
      ? () =>
          runAction(
            async () => {
              await adapterRef.current.toggleDevTools?.();
            },
            'Không thể mở công cụ Inspect.',
          )
      : undefined,
    toggleColorScheme: adapter.toggleColorScheme
      ? () =>
          runAction(
            () => adapterRef.current.toggleColorScheme!(),
            'Không thể đổi giao diện sáng/tối của Web View.',
          )
      : undefined,
    zoomOut: () =>
      updateZoom(
        () => adapterRef.current.zoomOut(),
        'Không thể thu nhỏ Worker Browser.',
      ),
    zoomIn: () =>
      updateZoom(
        () => adapterRef.current.zoomIn(),
        'Không thể phóng to Worker Browser.',
      ),
    resetZoom: () =>
      updateZoom(
        () => adapterRef.current.resetZoom(),
        'Không thể đặt lại mức thu phóng.',
      ),
  };
}
