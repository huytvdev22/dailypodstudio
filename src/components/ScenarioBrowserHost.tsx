import React, { useEffect, useRef, useState } from 'react';
import {
  CodeXml,
  Eye,
  EyeOff,
  Home,
  Minus,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  ScenarioWorkerTabsState,
} from '../types';
import { Button } from './Button';
import zoomStyles from './BrowserZoomControls.module.css';
import styles from './ScenarioBrowserHost.module.css';

export interface ScenarioBrowserHostProps {
  workerCount: number;
  studioUrl: string;
}

const EMPTY_TABS_STATE: ScenarioWorkerTabsState = {
  activeTabId: 1,
  isHidden: false,
  zoomFactor: 1,
  zoomPercent: 100,
  tabs: [],
};

export const ScenarioBrowserHost: React.FC<ScenarioBrowserHostProps> = ({
  workerCount,
  studioUrl,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [tabsState, setTabsState] =
    useState<ScenarioWorkerTabsState>(EMPTY_TABS_STATE);
  const [isPreparing, setIsPreparing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    let disposed = false;

    const prepareWorkers = async () => {
      setIsPreparing(true);
      setErrorMessage(null);

      try {
        const state = await api.ensureScenarioWorkers({
          count: workerCount,
          studioUrl,
        });

        if (!disposed && state) {
          setTabsState(state);
        }
      } catch (error) {
        if (!disposed) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'Không thể khởi tạo Worker Browser.',
          );
        }
      } finally {
        if (!disposed) {
          setIsPreparing(false);
        }
      }
    };

    void prepareWorkers();

    const unsubscribe = api.onScenarioWorkerTabsUpdate((state) => {
      if (!disposed && state) {
        setTabsState(state);
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
      void api.setScenarioBrowserVisibility(false);
    };
  }, [workerCount, studioUrl]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    const element = containerRef.current;
    if (!api || !element) return;

    let frameId: number | null = null;

    const applyBounds = () => {
      frameId = null;

      const currentElement = containerRef.current;
      if (!currentElement) return;

      const rect = currentElement.getBoundingClientRect();
      const titlebarHeight = 46;
      const visibleTop = Math.max(titlebarHeight, Math.round(rect.top));
      const visibleBottom = Math.min(
        window.innerHeight,
        Math.round(rect.bottom),
      );

      void api.setScenarioBrowserBounds({
        x: Math.max(0, Math.round(rect.left)),
        y: visibleTop,
        width: Math.max(0, Math.round(rect.width)),
        height: Math.max(0, visibleBottom - visibleTop),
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

    void api.setScenarioBrowserVisibility(true);
    scheduleBoundsUpdate();

    const delayedUpdate = window.setTimeout(scheduleBoundsUpdate, 180);

    return () => {
      window.clearTimeout(delayedUpdate);
      resizeObserver.disconnect();
      window.removeEventListener('resize', scheduleBoundsUpdate);
      window.removeEventListener('scroll', scheduleBoundsUpdate, true);

      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
    };
  }, []);

  const handleSwitchTab = async (workerId: number) => {
    try {
      const state =
        await window.podcastStudioApi.switchScenarioWorkerTab(workerId);
      setTabsState(state);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể chuyển Worker tab.',
      );
    }
  };

  const handleToggleVisibility = async () => {
    try {
      const state =
        await window.podcastStudioApi.setScenarioBrowserVisibility(
          tabsState.isHidden,
        );
      setTabsState(state);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể đổi chế độ hiển thị Worker Browser.',
      );
    }
  };

  const handleNavigateHome = async () => {
    try {
      await window.podcastStudioApi.navigateScenarioBrowser(studioUrl);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể mở trang AI Studio.',
      );
    }
  };

  const handleReload = async () => {
    try {
      await window.podcastStudioApi.reloadScenarioBrowser();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể tải lại Worker Browser.',
      );
    }
  };

  const handleToggleDevTools = async () => {
    try {
      setErrorMessage(null);
      await window.podcastStudioApi.toggleScenarioBrowserDevTools();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể mở công cụ Inspect cho Worker Browser.',
      );
    }
  };

  const handleZoomOut = async () => {
    try {
      const result =
        await window.podcastStudioApi.zoomOutScenarioBrowser();

      setTabsState((currentState) => ({
        ...currentState,
        zoomFactor: result.zoomFactor,
        zoomPercent: result.zoomPercent,
      }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể thu nhỏ Worker Browser.',
      );
    }
  };

  const handleZoomIn = async () => {
    try {
      const result =
        await window.podcastStudioApi.zoomInScenarioBrowser();

      setTabsState((currentState) => ({
        ...currentState,
        zoomFactor: result.zoomFactor,
        zoomPercent: result.zoomPercent,
      }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể phóng to Worker Browser.',
      );
    }
  };

  const handleResetZoom = async () => {
    try {
      const result =
        await window.podcastStudioApi.resetScenarioBrowserZoom();

      setTabsState((currentState) => ({
        ...currentState,
        zoomFactor: result.zoomFactor,
        zoomPercent: result.zoomPercent,
      }));
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Không thể đặt lại mức thu phóng.',
      );
    }
  };

  const displayTabs = Array.from(
    { length: Math.max(1, workerCount) },
    (_, index) => {
      const workerId = index + 1;
      return (
        tabsState.tabs.find((tab) => tab.workerId === workerId) || {
          workerId,
          status: 'idle' as const,
          isCreated: false,
        }
      );
    },
  );

  return (
    <section className={`chrome-browser-card ${styles.browserCard}`}>
      <div className="chrome-tab-strip">
        <div className="chrome-tabs-list">
          {displayTabs.map((tab) => (
            <button
              key={tab.workerId}
              type="button"
              className={`chrome-tab ${
                tabsState.activeTabId === tab.workerId ? 'is-active' : ''
              }`}
              onClick={() => void handleSwitchTab(tab.workerId)}
              title={
                tab.currentTaskSequence
                  ? `Worker ${tab.workerId} đang chạy prompt #${tab.currentTaskSequence}`
                  : `Chuyển sang Worker ${tab.workerId}`
              }
            >
              <span
                className={`chrome-tab-dot ${
                  tab.status === 'busy' ? 'is-busy' : 'is-idle'
                }`}
              />
              <span>
                Luồng #{tab.workerId}
                {tab.currentTaskSequence
                  ? ` · #${tab.currentTaskSequence}`
                  : ''}
              </span>
            </button>
          ))}
        </div>

        <div className="chrome-tab-actions">
          <div
            className={zoomStyles.zoom}
            role="group"
            aria-label="Điều khiển thu phóng Worker Browser"
          >
            <button
              type="button"
              className={zoomStyles.button}
              onClick={() => void handleZoomOut()}
              disabled={(tabsState.zoomFactor || 1) <= 0.5}
              title="Thu nhỏ Worker Browser"
              aria-label="Thu nhỏ Worker Browser"
            >
              <Minus size={13} strokeWidth={2} />
            </button>

            <button
              type="button"
              className={`${zoomStyles.value} font-tabular`}
              onClick={() => void handleResetZoom()}
              title="Đặt lại mức thu phóng về 100%"
              aria-label={`Đặt lại thu phóng, hiện tại ${
                tabsState.zoomPercent || 100
              } phần trăm`}
            >
              {tabsState.zoomPercent || 100}%
            </button>

            <button
              type="button"
              className={zoomStyles.button}
              onClick={() => void handleZoomIn()}
              disabled={(tabsState.zoomFactor || 1) >= 2}
              title="Phóng to Worker Browser"
              aria-label="Phóng to Worker Browser"
            >
              <Plus size={13} strokeWidth={2} />
            </button>
          </div>

          <Button
            variant="icon"
            onClick={() => void handleToggleVisibility()}
            icon={
              tabsState.isHidden
                ? <Eye size={14} strokeWidth={1.8} />
                : <EyeOff size={14} strokeWidth={1.8} />
            }
            title={
              tabsState.isHidden
                ? 'Hiện Worker Browser'
                : 'Chạy nền Worker Browser'
            }
            aria-label={
              tabsState.isHidden
                ? 'Hiện Worker Browser'
                : 'Chạy nền Worker Browser'
            }
          />
          <Button
            variant="icon"
            onClick={() => void handleNavigateHome()}
            icon={<Home size={14} strokeWidth={1.8} />}
            title="Mở lại trang AI Studio đã cấu hình"
            aria-label="Mở trang AI Studio"
          />
          <Button
            variant="icon"
            onClick={() => void handleReload()}
            icon={<RefreshCw size={14} strokeWidth={1.8} />}
            title="Tải lại Worker hiện tại"
            aria-label="Tải lại Worker hiện tại"
          />
          <Button
            variant="icon"
            onClick={() => void handleToggleDevTools()}
            disabled={
              isPreparing ||
              tabsState.isHidden ||
              !tabsState.tabs.some(
                (tab) =>
                  tab.workerId === tabsState.activeTabId &&
                  tab.isCreated,
              )
            }
            icon={<CodeXml size={14} strokeWidth={1.8} />}
            title={`Bật hoặc tắt Inspect cho Luồng #${tabsState.activeTabId}`}
            aria-label={`Bật hoặc tắt Inspect cho Luồng #${tabsState.activeTabId}`}
          />
        </div>
      </div>

      <div
        ref={containerRef}
        className={styles.browserViewport}
        aria-label="Google AI Studio Worker Browser"
      >
        {(isPreparing || tabsState.isHidden || errorMessage) && (
          <div className="headless-container">
            {errorMessage ? (
              <>
                <div className="text-danger">Không thể mở Worker Browser</div>
                <div className="text-muted text-xs">{errorMessage}</div>
              </>
            ) : tabsState.isHidden ? (
              <>
                <EyeOff size={24} strokeWidth={1.6} />
                <div>Worker Browser đang chạy nền</div>
              </>
            ) : (
              <>
                <RefreshCw
                  size={24}
                  strokeWidth={1.6}
                  className="state-pulse"
                />
                <div>Đang chuẩn bị {workerCount} Worker...</div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
