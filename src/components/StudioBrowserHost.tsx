import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  RotateCcw,
  Home,
  Minus,
  Plus,
} from 'lucide-react';
import { Button } from './Button';
import { WorkerTabItem } from '../types';
import zoomStyles from './BrowserZoomControls.module.css';

export interface StudioBrowserHostProps {
  concurrency?: number;
  onReload?: () => void;
}

export const StudioBrowserHost: React.FC<StudioBrowserHostProps> = ({ concurrency = 2 }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeTabId, setActiveTabId] = useState<number>(1);
  const [isWebviewHidden, setIsWebviewHidden] = useState<boolean>(false);
  const [workerTabs, setWorkerTabs] = useState<WorkerTabItem[]>([]);
  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [zoomPercent, setZoomPercent] = useState<number>(100);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    // 1. Nạp trạng thái ban đầu của Worker Tabs
    api.getWorkerTabsState().then((state) => {
      if (state) {
        setActiveTabId(state.activeTabId || 1);
        setIsWebviewHidden(Boolean(state.isWebviewHidden));
        setZoomFactor(state.zoomFactor || 1);
        setZoomPercent(state.zoomPercent || 100);
        if (state.tabs && state.tabs.length > 0) {
          setWorkerTabs(state.tabs);
        }
      }
    }).catch(() => {});

    // 2. Lắng nghe cập nhật trạng thái worker tabs theo thời gian thực
    const unsubscribe = api.onWorkerTabsUpdate((state) => {
      if (state) {
        if (state.activeTabId !== undefined) setActiveTabId(state.activeTabId);
        if (state.isWebviewHidden !== undefined) setIsWebviewHidden(Boolean(state.isWebviewHidden));
        if (state.zoomFactor !== undefined) {
          setZoomFactor(state.zoomFactor);
        }
        if (state.zoomPercent !== undefined) {
          setZoomPercent(state.zoomPercent);
        }
        if (state.tabs) setWorkerTabs(state.tabs);
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  // Tính toán bounds cho container WebContentsView
  useEffect(() => {
    const el = containerRef.current;
    const api = window.podcastStudioApi;
    if (!el || !api) return;

    let isVisible = true;
    let rafId: number | null = null;
    const TITLEBAR_HEIGHT = 46;

    const calculateAndApplyBounds = () => {
      if (!containerRef.current || !window.podcastStudioApi || isWebviewHidden) return;
      const rect = containerRef.current.getBoundingClientRect();

      const rawTop = Math.round(rect.top);
      const rawBottom = Math.round(rect.bottom);
      const rawLeft = Math.round(rect.left);
      const rawWidth = Math.round(rect.width);
      const winHeight = window.innerHeight;

      const visibleTop = Math.max(rawTop, TITLEBAR_HEIGHT);
      const visibleBottom = Math.min(rawBottom, winHeight);
      const visibleHeight = visibleBottom - visibleTop;

      if (
        visibleHeight <= 20 ||
        rawWidth <= 20 ||
        rawBottom <= TITLEBAR_HEIGHT ||
        rawTop >= winHeight
      ) {
        if (isVisible) {
          window.podcastStudioApi.hideBrowser();
          isVisible = false;
        }
        return;
      }

      if (!isVisible) {
        window.podcastStudioApi.showBrowser();
        isVisible = true;
      }

      window.podcastStudioApi.setBrowserBounds({
        x: rawLeft,
        y: visibleTop,
        width: rawWidth,
        height: visibleHeight,
      });
    };

    const updateBoundsThrottled = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        calculateAndApplyBounds();
      });
    };

    const resizeObserver = new ResizeObserver(() => {
      updateBoundsThrottled();
    });
    resizeObserver.observe(el);

    window.addEventListener('resize', updateBoundsThrottled, { passive: true });
    window.addEventListener('scroll', updateBoundsThrottled, { capture: true, passive: true });

    const workspaceEl = document.querySelector('.workspace');
    if (workspaceEl) {
      workspaceEl.addEventListener('scroll', updateBoundsThrottled, { passive: true });
    }

    if (!isWebviewHidden) {
      window.podcastStudioApi.showBrowser();
      setTimeout(calculateAndApplyBounds, 50);
      setTimeout(calculateAndApplyBounds, 200);
    }

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      resizeObserver.disconnect();
      window.removeEventListener('resize', updateBoundsThrottled);
      window.removeEventListener('scroll', updateBoundsThrottled, true);
      if (workspaceEl) {
        workspaceEl.removeEventListener('scroll', updateBoundsThrottled);
      }
      window.podcastStudioApi?.hideBrowser();
    };
  }, [isWebviewHidden]);

  // Danh sách các tab hiển thị (tối thiểu là concurrency hoặc số workers)
  const totalTabsCount = Math.max(concurrency, workerTabs.length, 1);
  const displayTabs = Array.from({ length: totalTabsCount }, (_, idx) => {
    const workerId = idx + 1;
    const existing = workerTabs.find((t) => t.workerId === workerId);
    return existing || {
      workerId,
      status: 'idle' as const,
      isCreated: workerId === 1,
    };
  });

  const handleSelectTab = (tabId: number) => {
    setActiveTabId(tabId);
    if (isWebviewHidden) {
      setIsWebviewHidden(false);
      window.podcastStudioApi?.setWebviewVisibility(true);
    }
    window.podcastStudioApi?.switchWorkerTab(tabId);
  };

  const handleToggleWebviewVisibility = () => {
    const nextHidden = !isWebviewHidden;
    setIsWebviewHidden(nextHidden);
    window.podcastStudioApi?.setWebviewVisibility(!nextHidden);
  };

  const handleReload = () => {
    window.podcastStudioApi?.reloadBrowser();
  };

  const handleNavigateDefault = () => {
    window.podcastStudioApi?.navigateDefaultUrl();
  };

  const handleZoomOut = async () => {
    try {
      const result =
        await window.podcastStudioApi.zoomOutBrowser();
      setZoomFactor(result.zoomFactor);
      setZoomPercent(result.zoomPercent);
    } catch (error) {
      console.error(
        '[StudioBrowserHost] Không thể thu nhỏ Worker Browser:',
        error,
      );
    }
  };

  const handleZoomIn = async () => {
    try {
      const result =
        await window.podcastStudioApi.zoomInBrowser();
      setZoomFactor(result.zoomFactor);
      setZoomPercent(result.zoomPercent);
    } catch (error) {
      console.error(
        '[StudioBrowserHost] Không thể phóng to Worker Browser:',
        error,
      );
    }
  };

  const handleResetZoom = async () => {
    try {
      const result =
        await window.podcastStudioApi.resetBrowserZoom();
      setZoomFactor(result.zoomFactor);
      setZoomPercent(result.zoomPercent);
    } catch (error) {
      console.error(
        '[StudioBrowserHost] Không thể đặt lại mức thu phóng:',
        error,
      );
    }
  };

  return (
    <div className="chrome-browser-card">
      {/* 1. Chrome Tab Strip */}
      <div className="chrome-tab-strip">
        <div className="chrome-tabs-list">
          {displayTabs.map((tab) => {
            const isActive = tab.workerId === activeTabId && !isWebviewHidden;
            const isBusy = tab.status === 'running';
            return (
              <div
                key={tab.workerId}
                className={`chrome-tab ${isActive ? 'is-active' : ''}`}
                onClick={() => handleSelectTab(tab.workerId)}
                title={`Chuyển sang xem trực tiếp Luồng #${tab.workerId}`}
              >
                <span className={`chrome-tab-dot ${isBusy ? 'is-busy' : 'is-idle'}`} />
                <span>
                  Luồng #{tab.workerId}
                  {tab.chunkSeq ? ` • #${tab.chunkSeq}` : ''}
                </span>
              </div>
            );
          })}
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
              disabled={zoomFactor <= 0.5}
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
              aria-label={`Đặt lại thu phóng, hiện tại ${zoomPercent} phần trăm`}
            >
              {zoomPercent}%
            </button>

            <button
              type="button"
              className={zoomStyles.button}
              onClick={() => void handleZoomIn()}
              disabled={zoomFactor >= 2}
              title="Phóng to Worker Browser"
              aria-label="Phóng to Worker Browser"
            >
              <Plus size={13} strokeWidth={2} />
            </button>
          </div>

          <Button
            variant="secondary"
            onClick={handleToggleWebviewVisibility}
            icon={isWebviewHidden ? <Eye size={12} strokeWidth={1.8} /> : <EyeOff size={12} strokeWidth={1.8} />}
            style={{ height: '24px', fontSize: '10.5px', padding: '0 8px' }}
            title={isWebviewHidden ? 'Bật lại hiển thị WebContentsView' : 'Ẩn WebContentsView để chạy nền tiết kiệm CPU/GPU'}
          >
            {isWebviewHidden ? 'Hiện Web View' : 'Chạy Nền'}
          </Button>

          <Button
            variant="secondary"
            onClick={handleNavigateDefault}
            icon={<Home size={11} strokeWidth={1.8} />}
            style={{ height: '24px', width: '28px', padding: 0 }}
            title="Về trang tạo giọng nói AI Studio mặc định"
          />

          <Button
            variant="secondary"
            onClick={handleReload}
            icon={<RotateCcw size={11} strokeWidth={1.8} />}
            style={{ height: '24px', width: '28px', padding: 0 }}
            title="Tải lại trang AI Studio của tab này"
          />
        </div>
      </div>

      {/* 2. Nội dung hiển thị: WebContentsView Container hoặc Headless Placeholder */}
      {isWebviewHidden ? (
        <div className="headless-container">
          <div className="headless-icon-badge">
            <EyeOff size={24} strokeWidth={1.8} />
          </div>
          <div className="text-sm font-semibold" style={{ color: 'var(--color-text-primary)', marginBottom: '4px' }}>
            Chế Độ Chạy Nền Đang Bật
          </div>
          <div className="text-xs text-muted" style={{ maxWidth: '380px', lineHeight: 1.5 }}>
            WebContentsView đã được ẩn hoàn toàn để giải phóng 100% GPU render. Các tác vụ Playwright và sinh âm thanh vẫn hoạt động bình thường.
          </div>

          <div className="headless-workers-grid">
            {displayTabs.map((tab) => (
              <div key={tab.workerId} className="headless-worker-card font-mono">
                <div className="flex-between">
                  <span className="text-accent" style={{ fontWeight: 600 }}>Luồng #{tab.workerId}</span>
                  <span className={`chrome-tab-dot ${tab.status === 'running' ? 'is-busy' : 'is-idle'}`} />
                </div>
                <div className="text-muted text-xs">
                  {tab.status === 'running' ? (
                    <>Đang tạo: <strong>Đoạn #{tab.chunkSeq}</strong> {tab.speaker ? `(${tab.speaker})` : ''}</>
                  ) : (
                    'Đang chờ / Rảnh'
                  )}
                </div>
              </div>
            ))}
          </div>

          <Button
            variant="primary"
            onClick={handleToggleWebviewVisibility}
            icon={<Eye size={13} strokeWidth={2} />}
            style={{ height: '28px', fontSize: '11px', marginTop: '6px' }}
          >
            Mở lại giao diện Web View
          </Button>
        </div>
      ) : (
        <div
          ref={containerRef}
          style={{
            flex: 1,
            width: '100%',
            minHeight: '480px',
            background: '#131314',
            position: 'relative',
          }}
        />
      )}
    </div>
  );
};
