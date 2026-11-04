import React from 'react';
import {
  CodeXml,
  Eye,
  EyeOff,
  Home,
  LockKeyhole,
  Moon,
  Minus,
  Plus,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { Button } from './Button';
import zoomStyles from './BrowserZoomControls.module.css';
import styles from './EmbeddedBrowserShell.module.css';

export interface EmbeddedBrowserTab {
  workerId: number;
  status: 'idle' | 'busy' | 'running' | string;
  isCreated: boolean;
  taskSequence?: number;
  detail?: string;
}

export interface EmbeddedBrowserShellProps {
  tabs: EmbeddedBrowserTab[];
  activeTabId: number;
  isHidden: boolean;
  isPreparing?: boolean;
  errorMessage?: string | null;
  colorScheme?: 'dark' | 'light';
  zoomFactor: number;
  zoomPercent: number;
  currentUrl?: string;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  viewportLabel: string;
  hiddenTitle?: string;
  hiddenDescription?: string;
  onSwitchTab: (workerId: number) => void | Promise<void>;
  onToggleVisibility: () => void | Promise<void>;
  onNavigateHome: () => void | Promise<void>;
  onReload: () => void | Promise<void>;
  onToggleDevTools?: () => void | Promise<void>;
  onToggleColorScheme?: () => void | Promise<void>;
  onZoomOut: () => void | Promise<void>;
  onZoomIn: () => void | Promise<void>;
  onResetZoom: () => void | Promise<void>;
}

export const EmbeddedBrowserShell: React.FC<
  EmbeddedBrowserShellProps
> = ({
  tabs,
  activeTabId,
  isHidden,
  isPreparing = false,
  errorMessage = null,
  colorScheme,
  zoomFactor,
  zoomPercent,
  currentUrl,
  viewportRef,
  viewportLabel,
  hiddenTitle = 'Chế độ chạy nền đang bật',
  hiddenDescription =
    'Web View đang được ẩn. Các tác vụ tự động vẫn tiếp tục hoạt động bình thường.',
  onSwitchTab,
  onToggleVisibility,
  onNavigateHome,
  onReload,
  onToggleDevTools,
  onToggleColorScheme,
  onZoomOut,
  onZoomIn,
  onResetZoom,
}) => {
  const activeTab = tabs.find((tab) => tab.workerId === activeTabId);
  const inspectDisabled =
    isPreparing || isHidden || !activeTab?.isCreated;

  function handleSwitchTab(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const workerId = Number(event.currentTarget.dataset.workerId);

    if (Number.isFinite(workerId)) {
      void onSwitchTab(workerId);
    }
  }

  function handleZoomOut() {
    void onZoomOut();
  }

  function handleResetZoom() {
    void onResetZoom();
  }

  function handleZoomIn() {
    void onZoomIn();
  }

  function handleToggleVisibility() {
    void onToggleVisibility();
  }

  function handleNavigateHome() {
    void onNavigateHome();
  }

  function handleReload() {
    void onReload();
  }

  function handleToggleDevTools() {
    void onToggleDevTools?.();
  }

  function handleToggleColorScheme() {
    void onToggleColorScheme?.();
  }

  return (
    <section className={`chrome-browser-card ${styles.browserCard}`}>
      <div className="chrome-tab-strip">
        <div className="chrome-tabs-list">
          {tabs.map((tab) => {
            const isBusy =
              tab.status === 'busy' || tab.status === 'running';

            return (
              <button
                key={tab.workerId}
                type="button"
                data-worker-id={tab.workerId}
                className={`chrome-tab ${
                  activeTabId === tab.workerId && !isHidden
                    ? 'is-active'
                    : ''
                }`}
                onClick={handleSwitchTab}
                title={`Chuyển sang Luồng #${tab.workerId}`}
              >
                <span
                  className={`chrome-tab-dot ${
                    isBusy ? 'is-busy' : 'is-idle'
                  }`}
                />
                <span>
                  Luồng #{tab.workerId}
                  {tab.taskSequence ? ` · #${tab.taskSequence}` : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div className="chrome-tab-actions">
          {onToggleColorScheme && colorScheme && (
            <Button
              variant="icon"
              onClick={handleToggleColorScheme}
              disabled={isPreparing}
              icon={
                colorScheme === 'dark' ? (
                  <Sun size={14} strokeWidth={1.8} />
                ) : (
                  <Moon size={14} strokeWidth={1.8} />
                )
              }
              title={
                colorScheme === 'dark'
                  ? 'Chuyển Web View sang giao diện sáng'
                  : 'Chuyển Web View sang giao diện tối'
              }
              aria-label={
                colorScheme === 'dark'
                  ? 'Chuyển Web View sang giao diện sáng'
                  : 'Chuyển Web View sang giao diện tối'
              }
            />
          )}

          <div
            className={zoomStyles.zoom}
            role="group"
            aria-label="Điều khiển thu phóng Worker Browser"
          >
            <button
              type="button"
              className={zoomStyles.button}
              onClick={handleZoomOut}
              disabled={zoomFactor <= 0.5}
              title="Thu nhỏ Worker Browser"
              aria-label="Thu nhỏ Worker Browser"
            >
              <Minus size={13} strokeWidth={2} />
            </button>

            <button
              type="button"
              className={`${zoomStyles.value} font-tabular`}
              onClick={handleResetZoom}
              title="Đặt lại mức thu phóng về 100%"
              aria-label={`Đặt lại thu phóng, hiện tại ${zoomPercent} phần trăm`}
            >
              {zoomPercent}%
            </button>

            <button
              type="button"
              className={zoomStyles.button}
              onClick={handleZoomIn}
              disabled={zoomFactor >= 2}
              title="Phóng to Worker Browser"
              aria-label="Phóng to Worker Browser"
            >
              <Plus size={13} strokeWidth={2} />
            </button>
          </div>

          <Button
            variant="icon"
            onClick={handleToggleVisibility}
            icon={
              isHidden ? (
                <Eye size={14} strokeWidth={1.8} />
              ) : (
                <EyeOff size={14} strokeWidth={1.8} />
              )
            }
            title={isHidden ? 'Hiện Worker Browser' : 'Chạy nền Worker Browser'}
            aria-label={
              isHidden ? 'Hiện Worker Browser' : 'Chạy nền Worker Browser'
            }
          />
          <Button
            variant="icon"
            onClick={handleNavigateHome}
            icon={<Home size={14} strokeWidth={1.8} />}
            title="Mở trang mặc định"
            aria-label="Mở trang mặc định"
          />
          <Button
            variant="icon"
            onClick={handleReload}
            icon={<RefreshCw size={14} strokeWidth={1.8} />}
            title="Tải lại Worker hiện tại"
            aria-label="Tải lại Worker hiện tại"
          />
          {onToggleDevTools && (
            <Button
              variant="icon"
              onClick={handleToggleDevTools}
              disabled={inspectDisabled}
              icon={<CodeXml size={14} strokeWidth={1.8} />}
              title={`Bật hoặc tắt Inspect cho Luồng #${activeTabId}`}
              aria-label={`Bật hoặc tắt Inspect cho Luồng #${activeTabId}`}
            />
          )}
        </div>
      </div>

      {currentUrl !== undefined && (
        <div className={styles.addressBar}>
          <LockKeyhole
            size={13}
            strokeWidth={1.8}
            className={styles.addressIcon}
            aria-hidden="true"
          />
          <div
            className={styles.addressValue}
            title={currentUrl || 'Chưa có địa chỉ'}
            aria-label={`Địa chỉ Web View: ${currentUrl || 'Chưa có địa chỉ'}`}
          >
            {currentUrl || 'Chưa có địa chỉ'}
          </div>
        </div>
      )}

      <div
        ref={viewportRef}
        className={styles.browserViewport}
        aria-label={viewportLabel}
      >
        {(isPreparing || isHidden || errorMessage) && (
          <div className={`headless-container ${styles.statePanel}`}>
            {errorMessage ? (
              <>
                <div className="text-danger">
                  Không thể mở Worker Browser
                </div>
                <div className="text-muted text-xs">{errorMessage}</div>
              </>
            ) : isHidden ? (
              <>
                <div className="headless-icon-badge">
                  <EyeOff size={24} strokeWidth={1.8} />
                </div>
                <div className={styles.stateTitle}>{hiddenTitle}</div>
                <div className={styles.stateDescription}>
                  {hiddenDescription}
                </div>
                <div className="headless-workers-grid">
                  {tabs.map((tab) => (
                    <div
                      key={tab.workerId}
                      className="headless-worker-card font-mono"
                    >
                      <div className="flex-between">
                        <span className="text-accent">
                          Luồng #{tab.workerId}
                        </span>
                        <span
                          className={`chrome-tab-dot ${
                            tab.status === 'busy' ||
                            tab.status === 'running'
                              ? 'is-busy'
                              : 'is-idle'
                          }`}
                        />
                      </div>
                      <div className="text-muted text-xs">
                        {tab.detail || 'Đang chờ / Rảnh'}
                      </div>
                    </div>
                  ))}
                </div>
                <Button
                  variant="primary"
                  onClick={handleToggleVisibility}
                  icon={<Eye size={13} strokeWidth={2} />}
                >
                  Mở lại giao diện Web View
                </Button>
              </>
            ) : (
              <>
                <RefreshCw
                  size={24}
                  strokeWidth={1.6}
                  className="state-pulse"
                />
                <div>Đang chuẩn bị {tabs.length} Worker...</div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
