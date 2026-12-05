import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  RefreshCw,
  RotateCw,
  Save,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AppUpdaterSettings,
  AppUpdaterSettingsPatch,
  AppUpdaterState,
} from '../types';
import {
  formatCompactUpdatedAt,
  formatFullDateTime,
} from '../utils/formatTimestamp';
import { Button } from './Button';
import { MarkdownContent } from './MarkdownContent';
import type { ShowToastFn } from './ToastProvider';
import styles from './AppUpdaterSection.module.css';

export interface AppUpdaterSectionProps {
  onNotify: ShowToastFn;
  initialState?: AppUpdaterState | null;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = bytes / 1024;
  return `${Math.max(1, Math.round(kb))} KB`;
}

function getStatusBadge(state: AppUpdaterState): {
  label: string;
  className: string;
} {
  switch (state.status) {
    case 'checking':
      return { label: 'Đang kiểm tra...', className: 'dps-badge-neutral' };
    case 'up-to-date':
      return { label: 'Đã mới nhất', className: 'dps-badge-success' };
    case 'available':
      return {
        label: `Có bản v${state.availableRelease?.version || ''}`,
        className: 'dps-badge-warning',
      };
    case 'downloading':
      return {
        label: `Đang tải ${state.progress?.percent ?? 0}%`,
        className: 'dps-badge-neutral',
      };
    case 'downloaded':
      return {
        label: `Sẵn sàng cài v${state.availableRelease?.version || ''}`,
        className: 'dps-badge-success',
      };
    case 'error':
      return { label: 'Lỗi cập nhật', className: 'dps-badge-danger' };
    case 'idle':
    default:
      return {
        label: `v${state.currentVersion}`,
        className: 'dps-badge-neutral',
      };
  }
}

export const AppUpdaterSection: React.FC<AppUpdaterSectionProps> = ({
  onNotify,
  initialState,
}) => {
  const [state, setState] = useState<AppUpdaterState | null>(
    initialState ?? null,
  );
  const [settings, setSettings] = useState<AppUpdaterSettings | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [tokenInput, setTokenInput] = useState<string>('');
  const [clearToken, setClearToken] = useState<boolean>(false);
  const [isInstalling, setIsInstalling] = useState<boolean>(false);
  const [notesExpanded, setNotesExpanded] = useState<boolean>(false);

  const availableVersion = state?.availableRelease?.version ?? null;
  useEffect(() => {
    setNotesExpanded(false);
  }, [availableVersion]);

  useEffect(() => {
    if (initialState) {
      setState((prev) => prev ?? initialState);
    }
  }, [initialState]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.getUpdaterState) return undefined;

    void api.getUpdaterState().then((loaded) => {
      if (loaded) setState(loaded);
    });
    void api.getUpdaterSettings?.().then((loaded) => {
      if (loaded) setSettings(loaded);
    });

    if (!api.onDomainEvent) return undefined;
    const unsubscribe = api.onDomainEvent((event) => {
      if (event.type === 'updater.state.changed') {
        const next = event.payload?.state as AppUpdaterState | undefined;
        if (next) setState(next);
      } else if (event.type === 'updater.settings.changed') {
        const next = event.payload?.settings as AppUpdaterSettings | undefined;
        if (next) setSettings(next);
      }
    });
    return () => unsubscribe?.();
  }, []);

  const applySettingsPatch = useCallback(
    async (patch: AppUpdaterSettingsPatch) => {
      const api = window.podcastStudioApi;
      if (!api?.saveUpdaterSettings) return;
      try {
        const updated = await api.saveUpdaterSettings(patch);
        setSettings(updated);
      } catch (error) {
        onNotify(
          error instanceof Error
            ? error.message
            : 'Không thể lưu cấu hình cập nhật.',
          { variant: 'error' },
        );
      }
    },
    [onNotify],
  );

  const handleCheckClick = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.checkForUpdates) return;
    const next = await api.checkForUpdates({ manual: true });
    setState(next);
    if (next.status === 'up-to-date') {
      onNotify(`Bạn đang dùng phiên bản mới nhất (v${next.currentVersion}).`, {
        variant: 'success',
      });
    } else if (next.status === 'error' && next.error) {
      onNotify(`Kiểm tra cập nhật thất bại: ${next.error}`, {
        variant: 'error',
      });
    }
  }, [onNotify]);

  const handleDownloadClick = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.downloadUpdate) return;
    try {
      const next = await api.downloadUpdate();
      setState(next);
      if (next.status === 'downloaded') {
        onNotify(
          `Đã tải và xác thực SHA-256 cho v${next.availableRelease?.version || ''}!`,
          { variant: 'success' },
        );
      } else if (next.status === 'error' && next.error) {
        onNotify(next.error, { variant: 'error' });
      }
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Lỗi tải bản cập nhật.',
        { variant: 'error' },
      );
    }
  }, [onNotify]);

  const handleCancelDownloadClick = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.cancelUpdateDownload) return;
    await api.cancelUpdateDownload();
  }, []);

  const handleInstallClick = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.installUpdateAndRestart) return;
    setIsInstalling(true);
    try {
      const res = await api.installUpdateAndRestart();
      if (!res.installed && res.message) {
        onNotify(res.message, { variant: 'info' });
      }
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể cài đặt bản cập nhật lúc này.',
        { variant: 'error' },
      );
    } finally {
      setIsInstalling(false);
    }
  }, [onNotify]);

  const handleOpenFolderClick = useCallback(async () => {
    const api = window.podcastStudioApi;
    await api?.openUpdateFolder?.();
  }, []);

  const handleIgnoreClick = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.ignoreUpdateVersion) return;
    const next = await api.ignoreUpdateVersion();
    setState(next);
    onNotify('Đã bỏ qua phiên bản này cho các lần kiểm tra tự động.', {
      variant: 'info',
    });
  }, [onNotify]);

  const handleAutoCheckChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applySettingsPatch({ autoCheckOnStartup: event.target.checked });
    },
    [applySettingsPatch],
  );

  const handleIncludePrereleaseChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applySettingsPatch({ includePrerelease: event.target.checked });
    },
    [applySettingsPatch],
  );

  const handleToggleAdvanced = useCallback(() => {
    setAdvancedOpen((prev) => !prev);
  }, []);

  const handleToggleNotesExpanded = useCallback(() => {
    setNotesExpanded((prev) => !prev);
  }, []);

  const handleTokenChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setTokenInput(event.target.value);
      if (event.target.value.trim()) {
        setClearToken(false);
      }
    },
    [],
  );

  const handleClearTokenClick = useCallback(() => {
    setTokenInput('');
    setClearToken(true);
  }, []);

  const handleSaveTokenSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      await applySettingsPatch(
        clearToken
          ? { clearGithubToken: true }
          : tokenInput.trim()
            ? { githubToken: tokenInput.trim() }
            : {},
      );
      setTokenInput('');
      setClearToken(false);
      onNotify('Đã cập nhật cấu hình GitHub Token.', { variant: 'success' });
    },
    [applySettingsPatch, clearToken, onNotify, tokenInput],
  );

  if (!state) {
    return null;
  }

  const badge = getStatusBadge(state);
  const lastCheckedInfo = formatCompactUpdatedAt(state.lastCheckedAt);
  const isBusy = state.status === 'checking' || state.status === 'downloading';
  const availableRelease = state.availableRelease;
  const releasePublishedText = availableRelease?.publishedAt
    ? formatFullDateTime(availableRelease.publishedAt)
    : '';
  const releaseNotesText = availableRelease?.notes?.trim() || '';
  const hasLongReleaseNotes =
    releaseNotesText.length > 320 || releaseNotesText.split('\n').length > 7;
  const showReleaseBox = Boolean(
    availableRelease &&
      (state.status === 'available' ||
        state.status === 'downloading' ||
        state.status === 'downloaded' ||
        state.status === 'error'),
  );

  return (
    <div className="dps-surface-card" data-testid="app-updater-card">
      <div className="dps-card-header">
        <div className="dps-card-title dps-flex-row dps-gap-2">
          <Sparkles size={16} strokeWidth={1.8} />
          <span>Cập nhật ứng dụng</span>
        </div>
        <span className={`dps-badge dps-font-mono ${badge.className}`}>
          {badge.label}
        </span>
      </div>

      <div className={styles.summaryRow}>
        <div className={styles.versionMeta}>
          <div>
            Phiên bản hiện tại:{' '}
            <strong className="dps-font-mono">v{state.currentVersion}</strong>{' '}
            <span className={styles.platformChip}>
              {state.platform}/{state.arch}
              {!state.isPackaged ? ' · Dev' : ''}
            </span>
          </div>
          {lastCheckedInfo.label && (
            <div className={styles.lastCheckedText} title={lastCheckedInfo.fullTitle}>
              Kiểm tra gần nhất: {lastCheckedInfo.label}
            </div>
          )}
        </div>

        <Button
          type="button"
          variant="primary"
          onClick={handleCheckClick}
          disabled={isBusy}
          icon={<RefreshCw size={13} strokeWidth={2} />}
        >
          {state.status === 'checking' ? 'Đang kiểm tra...' : 'Kiểm tra cập nhật'}
        </Button>
      </div>

      {settings && (
        <label className={styles.checkboxRow}>
          <input
            type="checkbox"
            checked={settings.autoCheckOnStartup}
            onChange={handleAutoCheckChange}
          />
          <span>Tự kiểm tra bản phát hành mới khi mở ứng dụng (không tự tải ngầm)</span>
        </label>
      )}

      {state.error && (
        <div className={styles.errorBanner} role="alert">
          {state.error}
        </div>
      )}

      {showReleaseBox && availableRelease && (
        <div className={styles.releaseBox} data-testid="app-updater-release-box">
          <div className={styles.releaseHeader}>
            <div>
              <strong className={styles.releaseTitle}>
                Phiên bản mới: {availableRelease.tagName}
                {availableRelease.name &&
                availableRelease.name !== availableRelease.tagName
                  ? ` · ${availableRelease.name}`
                  : ''}
                {availableRelease.prerelease ? ' (Pre-release)' : ''}
              </strong>
              <div className={styles.releaseSubMeta}>
                Gói: <code>{availableRelease.asset.name}</code> ·{' '}
                {formatBytes(availableRelease.asset.size)}
                {releasePublishedText ? ` · Phát hành: ${releasePublishedText}` : ''}
              </div>
            </div>
            {(state.status === 'available' || state.status === 'error') && (
              <button
                type="button"
                className={styles.ignoreBtn}
                onClick={handleIgnoreClick}
              >
                Bỏ qua bản này
              </button>
            )}
          </div>

          <div className={styles.releaseNotesPanel}>
            <div className={styles.releaseNotesHeader}>
              <span className={styles.releaseNotesLabel}>
                Nội dung bản phát hành
              </span>
              {hasLongReleaseNotes && (
                <button
                  type="button"
                  className={styles.notesExpandBtn}
                  aria-expanded={notesExpanded}
                  onClick={handleToggleNotesExpanded}
                >
                  {notesExpanded ? 'Thu gọn' : 'Xem toàn bộ'}
                </button>
              )}
            </div>
            {releaseNotesText ? (
              <div
                className={
                  notesExpanded
                    ? `${styles.releaseNotes} ${styles.releaseNotesExpanded}`
                    : styles.releaseNotes
                }
              >
                <MarkdownContent content={releaseNotesText} />
              </div>
            ) : (
              <div className={styles.releaseNotesEmpty}>
                Bản phát hành này chưa có ghi chú chi tiết.
              </div>
            )}
          </div>

          {state.status === 'downloading' && state.progress && (
            <div className={styles.progressSection}>
              <div className={styles.progressBarTrack}>
                <div
                  className={styles.progressBarFill}
                  style={{ width: `${state.progress.percent}%` }}
                />
              </div>
              <div className={styles.progressMeta}>
                <span>
                  {state.progress.percent}% ·{' '}
                  {formatBytes(state.progress.bytesDownloaded)} /{' '}
                  {formatBytes(state.progress.totalBytes)}
                </span>
                {state.progress.speedBytesPerSec > 0 && (
                  <span>{formatBytes(state.progress.speedBytesPerSec)}/s</span>
                )}
              </div>
            </div>
          )}

          {state.status === 'downloaded' && state.verifiedSha256 && (
            <div className={styles.verifiedRow}>
              <ShieldCheck size={13} strokeWidth={2} />
              <span>
                Đã xác thực SHA-256:{' '}
                <code>{state.verifiedSha256.slice(0, 16)}...</code>
              </span>
            </div>
          )}

          <div className={styles.releaseActions}>
            {(state.status === 'available' || state.status === 'error') && (
              <Button
                type="button"
                variant="primary"
                onClick={handleDownloadClick}
                icon={<Download size={13} strokeWidth={2} />}
              >
                {state.status === 'error'
                  ? `Thử tải lại (${formatBytes(availableRelease.asset.size)})`
                  : `Tải về (${formatBytes(availableRelease.asset.size)})`}
              </Button>
            )}

            {state.status === 'downloading' && (
              <Button
                type="button"
                variant="secondary"
                onClick={handleCancelDownloadClick}
                icon={<X size={13} strokeWidth={2} />}
              >
                Hủy tải
              </Button>
            )}

            {state.status === 'downloaded' && (
              <>
                <Button
                  type="button"
                  variant="primary"
                  onClick={handleInstallClick}
                  disabled={isInstalling}
                  icon={<RotateCw size={13} strokeWidth={2} />}
                >
                  {state.isPackaged
                    ? 'Cài đặt & Khởi động lại'
                    : 'Mở gói cập nhật (Dev)'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleOpenFolderClick}
                  icon={<FolderOpen size={13} strokeWidth={2} />}
                >
                  Mở thư mục tải
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      <div className={styles.advancedSection}>
        <button
          type="button"
          className={styles.advancedToggleBtn}
          aria-expanded={advancedOpen}
          onClick={handleToggleAdvanced}
        >
          {advancedOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          <span>Tùy chọn nâng cao (Pre-release / Private repo)</span>
        </button>

        {advancedOpen && settings && (
          <form className={styles.advancedBody} onSubmit={handleSaveTokenSubmit}>
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={settings.includePrerelease}
                onChange={handleIncludePrereleaseChange}
              />
              <span>Nhận cả các bản Pre-release (beta / rc)</span>
            </label>

            <div className={styles.tokenField}>
              <label className={styles.tokenLabel}>
                GitHub Personal Access Token (chỉ cần nếu repo ở chế độ Private)
                {settings.hasGithubToken && !clearToken && (
                  <span className={styles.tokenSavedBadge}>
                    <ShieldCheck size={11} /> Đã lưu ({settings.githubTokenMasked})
                  </span>
                )}
              </label>
              <div className={styles.tokenInputRow}>
                <input
                  type="password"
                  className="dps-input dps-font-mono"
                  value={tokenInput}
                  onChange={handleTokenChange}
                  placeholder={
                    settings.hasGithubToken && !clearToken
                      ? 'Để trống để giữ token cũ, hoặc nhập token mới...'
                      : 'github_pat_... hoặc ghp_...'
                  }
                  autoComplete="off"
                />
                {settings.hasGithubToken && !clearToken && (
                  <button
                    type="button"
                    className={styles.clearTokenBtn}
                    onClick={handleClearTokenClick}
                  >
                    Xóa
                  </button>
                )}
                <Button
                  type="submit"
                  variant="secondary"
                  icon={<Save size={12} strokeWidth={2} />}
                >
                  Lưu Token
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
