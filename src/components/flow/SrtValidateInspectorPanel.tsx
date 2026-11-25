import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileWarning,
  FolderOpen,
  GitCompare,
  RefreshCw,
  Save,
  Wand2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { SrtValidateRunEntry, SrtValidationErrorItem } from '../../types';
import styles from './SrtValidateInspectorPanel.module.css';

interface SrtValidateInspectorPanelProps {
  fieldIdPrefix: string;
  autoFixFromRef: boolean;
  checkIntegrity: boolean;
  entries: SrtValidateRunEntry[];
  busyKey: string | null;
  statusBanner: {
    tone: 'success' | 'warning' | 'danger' | 'info';
    message: string;
  } | null;
  onToggleAutoFixFromRef: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onToggleCheckIntegrity: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onQuickFixEntry: (entry: SrtValidateRunEntry, blockId?: string | null) => void;
  onQuickFixAllEntries: () => void;
  onRevalidateEntry: (entry: SrtValidateRunEntry) => void;
  onOpenFileEntry: (filePath: string) => void;
  onSaveNewFileEntry: (entry: SrtValidateRunEntry, targetPath: string) => void;
}

function suggestSavePath(entry: SrtValidateRunEntry): string {
  if (entry.filePath) return entry.filePath;
  const safeBase = String(entry.label || 'subtitle')
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `subtitles/${safeBase || 'validated_subtitle'}.srt`;
}

function renderErrorIcon(type: SrtValidationErrorItem['type']) {
  switch (type) {
    case 'format':
      return <XCircle size={13} className={`${styles.errorIcon} ${styles.errorIconDanger}`} />;
    case 'diff':
      return <GitCompare size={13} className={`${styles.errorIcon} ${styles.errorIconInfo}`} />;
    case 'logic':
    case 'overlap':
      return <Clock size={13} className={`${styles.errorIcon} ${styles.errorIconLogic}`} />;
    case 'missing_block':
    case 'extra_block':
    case 'duplicate_id':
      return (
        <FileWarning size={13} className={`${styles.errorIcon} ${styles.errorIconWarning}`} />
      );
    default:
      return (
        <AlertTriangle size={13} className={`${styles.errorIcon} ${styles.errorIconWarning}`} />
      );
  }
}

function getBannerClass(tone: 'success' | 'warning' | 'danger' | 'info'): string {
  switch (tone) {
    case 'success':
      return `${styles.banner} ${styles.bannerSuccess}`;
    case 'warning':
      return `${styles.banner} ${styles.bannerWarning}`;
    case 'danger':
      return `${styles.banner} ${styles.bannerDanger}`;
    default:
      return `${styles.banner} ${styles.bannerInfo}`;
  }
}

export const SrtValidateInspectorPanel: React.FC<SrtValidateInspectorPanelProps> = ({
  fieldIdPrefix,
  autoFixFromRef,
  checkIntegrity,
  entries,
  busyKey,
  statusBanner,
  onToggleAutoFixFromRef,
  onToggleCheckIntegrity,
  onQuickFixEntry,
  onQuickFixAllEntries,
  onRevalidateEntry,
  onOpenFileEntry,
  onSaveNewFileEntry,
}) => {
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [openDiffMap, setOpenDiffMap] = useState<Record<string, boolean>>({});
  const [copiedExecId, setCopiedExecId] = useState<string | null>(null);
  const [saveAsExecId, setSaveAsExecId] = useState<string | null>(null);
  const [saveAsPathDraft, setSaveAsPathDraft] = useState('');

  const entryByExecId = useMemo(
    () => new Map(entries.map((entry) => [entry.executionId, entry])),
    [entries],
  );

  const summary = useMemo(() => {
    let validCount = 0;
    let fixableEntries = 0;
    for (const entry of entries) {
      if (entry.report.isValid) {
        validCount += 1;
      }
      if (entry.report.fixableCount > 0 && entry.hasRefSrt) {
        fixableEntries += 1;
      }
    }
    return {
      total: entries.length,
      validCount,
      invalidCount: entries.length - validCount,
      fixableEntries,
    };
  }, [entries]);

  const handleToggleExpandEntry = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const executionId = event.currentTarget.dataset.executionId;
      if (!executionId) return;
      setExpandedMap((prev) => ({
        ...prev,
        [executionId]: !(prev[executionId] ?? entries.length === 1),
      }));
    },
    [entries.length],
  );

  const handleToggleDiff = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    const diffKey = event.currentTarget.dataset.diffKey;
    if (!diffKey) return;
    setOpenDiffMap((prev) => ({
      ...prev,
      [diffKey]: !prev[diffKey],
    }));
  }, []);

  const handleQuickFixClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const executionId = event.currentTarget.dataset.executionId;
      if (!executionId) return;
      const entry = entryByExecId.get(executionId);
      if (!entry) return;
      const blockId = event.currentTarget.dataset.blockId || null;
      onQuickFixEntry(entry, blockId);
    },
    [entryByExecId, onQuickFixEntry],
  );

  const handleRevalidateClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const executionId = event.currentTarget.dataset.executionId;
      if (!executionId) return;
      const entry = entryByExecId.get(executionId);
      if (!entry) return;
      onRevalidateEntry(entry);
    },
    [entryByExecId, onRevalidateEntry],
  );

  const handleOpenFileClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const filePath = event.currentTarget.dataset.filePath;
      if (!filePath) return;
      onOpenFileEntry(filePath);
    },
    [onOpenFileEntry],
  );

  const handleCopySrtClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const executionId = event.currentTarget.dataset.executionId;
      if (!executionId) return;
      const entry = entryByExecId.get(executionId);
      if (!entry || !navigator.clipboard?.writeText) return;
      void navigator.clipboard.writeText(entry.srtText || '');
      setCopiedExecId(executionId);
      window.setTimeout(() => {
        setCopiedExecId((prev) => (prev === executionId ? null : prev));
      }, 1500);
    },
    [entryByExecId],
  );

  const handleOpenSaveAsClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const executionId = event.currentTarget.dataset.executionId;
      if (!executionId) return;
      const entry = entryByExecId.get(executionId);
      if (!entry) return;
      setSaveAsExecId((prev) => (prev === executionId ? null : executionId));
      setSaveAsPathDraft(suggestSavePath(entry));
    },
    [entryByExecId],
  );

  const handleSaveAsDraftChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSaveAsPathDraft(event.target.value);
    },
    [],
  );

  const handleConfirmSaveAsClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const executionId = event.currentTarget.dataset.executionId;
      if (!executionId) return;
      const entry = entryByExecId.get(executionId);
      if (!entry) return;
      const trimmedPath = saveAsPathDraft.trim();
      if (!trimmedPath) return;
      onSaveNewFileEntry(entry, trimmedPath);
      setSaveAsExecId(null);
    },
    [entryByExecId, onSaveNewFileEntry, saveAsPathDraft],
  );

  const handleCancelSaveAsClick = useCallback(() => {
    setSaveAsExecId(null);
  }, []);

  return (
    <div className={styles.root}>
      <div className={styles.configCard}>
        <label
          htmlFor={`${fieldIdPrefix}-inspector-srt-autofix`}
          className={styles.checkboxLabel}
        >
          <input
            id={`${fieldIdPrefix}-inspector-srt-autofix`}
            type="checkbox"
            checked={autoFixFromRef}
            onChange={onToggleAutoFixFromRef}
          />
          <span>Tự động sửa timeline theo SRT gốc khi chạy</span>
        </label>
        <span className={styles.fieldHint}>
          Mặc định tắt: chỉ kiểm tra & báo lỗi để bạn chủ động duyệt hoặc bấm Quick Fix.
        </span>

        <label
          htmlFor={`${fieldIdPrefix}-inspector-srt-integrity`}
          className={styles.checkboxLabel}
        >
          <input
            id={`${fieldIdPrefix}-inspector-srt-integrity`}
            type="checkbox"
            checked={checkIntegrity}
            onChange={onToggleCheckIntegrity}
          />
          <span>Kiểm tra thiếu/thừa block & trùng ID</span>
        </label>
        <span className={styles.fieldHint}>
          Phát hiện câu bị AI dịch nuốt mất, block thừa hoặc trùng số thứ tự block.
        </span>
      </div>

      {statusBanner && (
        <div className={getBannerClass(statusBanner.tone)} role="status">
          {statusBanner.message}
        </div>
      )}

      <div className={styles.resultsHeader}>
        <span className={styles.resultsTitle}>
          Kết quả kiểm tra {entries.length > 0 ? `(${entries.length})` : ''}
        </span>
        {summary.fixableEntries > 1 && (
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
            disabled={busyKey !== null}
            onClick={onQuickFixAllEntries}
          >
            <Wand2 size={11} />
            Quick Fix tất cả ({summary.fixableEntries})
          </button>
        )}
      </div>

      {entries.length > 1 && (
        <div className={styles.summaryPillRow}>
          <div className={styles.summaryStats}>
            <span>Tổng: {summary.total}</span>
            <span className="dps-badge dps-badge-success">Hợp lệ: {summary.validCount}</span>
            {summary.invalidCount > 0 && (
              <span className="dps-badge dps-badge-warning">Có lỗi: {summary.invalidCount}</span>
            )}
          </div>
        </div>
      )}

      {entries.length === 0 ? (
        <div className={styles.emptyState}>
          Chưa có kết quả từ lần chạy gần nhất.
          <br />
          Nối cổng <strong>srt</strong> (hoặc <strong>filePath</strong>) và bấm{' '}
          <strong>Run</strong> để kiểm tra.
        </div>
      ) : (
        <div className={styles.entryList}>
          {entries.map((entry) => {
            const isExpanded =
              expandedMap[entry.executionId] ??
              (entries.length === 1 && !entry.report.isValid);
            const isEntryBusy =
              busyKey === entry.executionId ||
              busyKey === '__all__' ||
              Boolean(busyKey && busyKey.startsWith(`${entry.executionId}:`));

            return (
              <div
                key={entry.executionId}
                className={
                  entry.report.isValid
                    ? styles.entryCard
                    : `${styles.entryCard} ${styles.entryCardInvalid}`
                }
              >
                <div className={styles.entryHeader}>
                  <div className={styles.entryTopRow}>
                    <div className={styles.entryIdentity}>
                      <span className={styles.entryTitle} title={entry.filePath || entry.label}>
                        {entry.label}
                      </span>
                    </div>
                    {entry.report.isValid ? (
                      <span className="dps-badge dps-badge-success">
                        <CheckCircle2 size={11} /> Hợp lệ · {entry.report.blockCount} block
                      </span>
                    ) : (
                      <span className="dps-badge dps-badge-warning">
                        <AlertTriangle size={11} /> {entry.report.errorCount} lỗi
                      </span>
                    )}
                  </div>

                  {entry.filePath && (
                    <span className={styles.entryMeta} title={entry.filePath}>
                      {entry.filePath}
                    </span>
                  )}

                  <div className={styles.entryActions}>
                    {entry.report.fixableCount > 0 && entry.hasRefSrt && (
                      <button
                        type="button"
                        data-execution-id={entry.executionId}
                        disabled={isEntryBusy}
                        className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                        onClick={handleQuickFixClick}
                        title={
                          entry.filePath
                            ? 'Tự sửa timestamp theo SRT gốc và lưu thẳng vào tệp dự án'
                            : 'Tự sửa timestamp theo SRT gốc'
                        }
                      >
                        <Wand2 size={11} />
                        Quick Fix ({entry.report.fixableCount})
                      </button>
                    )}

                    {entry.filePath && (
                      <>
                        <button
                          type="button"
                          data-execution-id={entry.executionId}
                          disabled={isEntryBusy}
                          className={styles.actionBtn}
                          onClick={handleRevalidateClick}
                          title="Đọc lại nội dung mới nhất của tệp trên đĩa và kiểm tra lại"
                        >
                          <RefreshCw size={11} />
                          Kiểm tra lại
                        </button>
                        <button
                          type="button"
                          data-file-path={entry.filePath}
                          className={styles.actionBtn}
                          onClick={handleOpenFileClick}
                          title="Mở tệp để sửa tay"
                        >
                          <FolderOpen size={11} />
                          Mở tệp
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      data-execution-id={entry.executionId}
                      className={styles.actionBtn}
                      onClick={handleCopySrtClick}
                      title="Copy nội dung SRT hiện tại"
                    >
                      {copiedExecId === entry.executionId ? (
                        <Check size={11} />
                      ) : (
                        <Copy size={11} />
                      )}
                      {copiedExecId === entry.executionId ? 'Đã copy' : 'Copy'}
                    </button>

                    {!entry.filePath && (
                      <button
                        type="button"
                        data-execution-id={entry.executionId}
                        disabled={isEntryBusy}
                        className={styles.actionBtn}
                        onClick={handleOpenSaveAsClick}
                        title="Lưu nội dung SRT này thành tệp mới trong dự án"
                      >
                        <Save size={11} />
                        Lưu file mới
                      </button>
                    )}

                    {entry.report.errors.length > 0 && (
                      <button
                        type="button"
                        data-execution-id={entry.executionId}
                        aria-expanded={isExpanded}
                        className={styles.expandBtn}
                        onClick={handleToggleExpandEntry}
                      >
                        {isExpanded ? 'Thu gọn' : 'Chi tiết'}
                        {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>
                    )}
                  </div>
                </div>

                {saveAsExecId === entry.executionId && (
                  <div className={styles.saveAsRow}>
                    <input
                      type="text"
                      className={styles.saveAsInput}
                      value={saveAsPathDraft}
                      onChange={handleSaveAsDraftChange}
                      placeholder="subtitles/vi.srt"
                      aria-label="Đường dẫn tệp SRT mới trong dự án"
                    />
                    <button
                      type="button"
                      data-execution-id={entry.executionId}
                      disabled={isEntryBusy || !saveAsPathDraft.trim()}
                      className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                      onClick={handleConfirmSaveAsClick}
                    >
                      Lưu
                    </button>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={handleCancelSaveAsClick}
                    >
                      Hủy
                    </button>
                  </div>
                )}

                {isExpanded && entry.report.errors.length > 0 && (
                  <div className={styles.errorList}>
                    {entry.report.errors.map((err, errIndex) => {
                      const diffKey = `${entry.executionId}:${errIndex}`;
                      const isDiffOpen = Boolean(openDiffMap[diffKey]);
                      const locationLabel =
                        err.startLine !== null && err.startLine !== undefined
                          ? `Dòng ${err.startLine} · Block #${err.blockIndex}`
                          : `Block #${err.blockIndex}`;
                      const contentLines = (err.content || '').split(/\n|\r\n/);
                      const shortSnippet = contentLines.slice(0, 3).join('\n');
                      const currTimeLine = err.currentTimeLine || contentLines[1] || '';
                      const currText = contentLines.slice(2).join('\n').trim();
                      const refTimeLine = err.refData?.timeLine || '';
                      const refText = (
                        err.refData?.textLines !== undefined
                          ? err.refData.textLines
                          : (err.refData?.fullText || '').split(/\n|\r\n/).slice(2).join('\n')
                      ).trim();

                      return (
                        <div key={diffKey} className={styles.errorCard}>
                          <div className={styles.errorHeader}>
                            {renderErrorIcon(err.type)}
                            <span className={styles.errorTitle}>
                              {locationLabel}: {err.message}
                            </span>
                          </div>

                          {!err.refData && shortSnippet && (
                            <pre className={styles.errorSnippet}>{shortSnippet}</pre>
                          )}

                          {(err.refData || (err.canAutofix && err.blockId)) && (
                            <div className={styles.errorActions}>
                              {err.refData && (
                                <button
                                  type="button"
                                  data-diff-key={diffKey}
                                  aria-expanded={isDiffOpen}
                                  className={styles.actionBtn}
                                  onClick={handleToggleDiff}
                                >
                                  <GitCompare size={11} />
                                  {isDiffOpen ? 'Ẩn so sánh' : 'Xem so sánh'}
                                </button>
                              )}

                              {err.canAutofix && err.blockId && entry.hasRefSrt && (
                                <button
                                  type="button"
                                  data-execution-id={entry.executionId}
                                  data-block-id={err.blockId}
                                  disabled={isEntryBusy}
                                  className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                                  onClick={handleQuickFixClick}
                                >
                                  <Wrench size={11} />
                                  Sửa qua gốc
                                </button>
                              )}
                            </div>
                          )}

                          {isDiffOpen && err.refData && (
                            <div className={styles.diffBox}>
                              {refTimeLine === currTimeLine ? (
                                <div className={styles.diffLineNeutral}>{currTimeLine}</div>
                              ) : (
                                <>
                                  {refTimeLine && (
                                    <div className={styles.diffLineRef}>
                                      + {refTimeLine}
                                      <span className={styles.diffTag}>Gốc</span>
                                    </div>
                                  )}
                                  {currTimeLine && (
                                    <div className={styles.diffLineCurr}>- {currTimeLine}</div>
                                  )}
                                </>
                              )}

                              {(refText || currText) &&
                                (refText === currText ? (
                                  <div className={styles.diffLineNeutral}>
                                    Nội dung: {currText}
                                  </div>
                                ) : (
                                  <>
                                    {refText && (
                                      <div className={styles.diffLineRef}>
                                        + {refText}
                                        <span className={styles.diffTag}>Gốc</span>
                                      </div>
                                    )}
                                    {currText && (
                                      <div className={styles.diffLineCurr}>- {currText}</div>
                                    )}
                                  </>
                                ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
