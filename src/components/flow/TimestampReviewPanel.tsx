import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  FolderOpen,
  Headphones,
  MessageSquarePlus,
  MinusCircle,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type {
  ProjectTextFileSummary,
  TimestampReviewItem,
  TimestampReviewItemStatus,
  TimestampReviewRuntimeData,
} from '../../types';
import {
  buildExportReviewItems,
  buildTimestampMediaUrl,
  computeSegmentPlaybackWindow,
  formatMsClock,
  formatSecDuration,
  getAudioFileName,
  getSpeakerToneIndex,
  summarizeReviewItemsClient,
} from '../../utils/timestampReview';
import styles from './TimestampReviewPanel.module.css';

export interface TimestampReviewSubmissionPayload {
  items: Array<{
    id: string;
    reviewStatus: TimestampReviewItemStatus;
    reviewNote: string;
  }>;
  audioPath: string | null;
  audioIsExternal: boolean;
  preRollSec: number;
  postRollSec: number;
  feedback: string;
}

interface TimestampReviewPanelProps {
  data: TimestampReviewRuntimeData;
  isWaiting?: boolean;
  isSubmitting?: boolean;
  compact?: boolean;
  onSubmitReview?: (payload: TimestampReviewSubmissionPayload) => void;
  onNotify?: (message: string, options?: { variant?: 'success' | 'error' | 'info' | 'warning' }) => void;
}

type ReviewFilter = 'all' | TimestampReviewItemStatus;
type PlayMode = 'padded' | 'exact';

const PADDING_PRESETS = [1, 2, 3, 5];
const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5];

function getSpeakerToneClass(speaker: string): string {
  const tone = getSpeakerToneIndex(speaker);
  if (tone === 1) return styles.speakerTone1;
  if (tone === 2) return styles.speakerTone2;
  if (tone === 3) return styles.speakerTone3;
  return styles.speakerTone0;
}

export const TimestampReviewPanel: React.FC<TimestampReviewPanelProps> = ({
  data,
  isWaiting = false,
  isSubmitting = false,
  compact = false,
  onSubmitReview,
  onNotify,
}) => {
  const [items, setItems] = useState<TimestampReviewItem[]>(data.items);
  const [audioPath, setAudioPath] = useState<string>(data.audioPath || '');
  const [audioIsExternal, setAudioIsExternal] = useState<boolean>(
    Boolean(data.audioIsExternal),
  );
  const [preRollSec, setPreRollSec] = useState<number>(
    Number.isFinite(data.preRollSec) ? data.preRollSec : 2,
  );
  const [postRollSec, setPostRollSec] = useState<number>(
    Number.isFinite(data.postRollSec) ? data.postRollSec : 2,
  );
  const [feedback, setFeedback] = useState<string>(data.feedback || '');
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [activeItemId, setActiveItemId] = useState<string>(data.items[0]?.id || '');
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const item of data.items) {
      if (item.reviewNote || item.reviewStatus === 'issue') {
        initial[item.id] = true;
      }
    }
    return initial;
  });

  // Audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const playStopAtRef = useRef<number | null>(null);
  const playLoopStartRef = useRef<number | null>(null);
  const loopSegmentRef = useRef<boolean>(false);

  const [audioDurationSec, setAudioDurationSec] = useState<number>(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playingItemId, setPlayingItemId] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loopSegment, setLoopSegment] = useState<boolean>(false);
  const [playMode, setPlayMode] = useState<PlayMode>('padded');
  const [projectMediaFiles, setProjectMediaFiles] = useState<ProjectTextFileSummary[]>([]);
  const [copiedMode, setCopiedMode] = useState<'all' | 'flagged' | null>(null);

  // Sync khi dữ liệu run mới thay đổi (dựa theo signature danh sách đầu vào)
  const dataSignature = useMemo(
    () =>
      `${data.audioPath || ''}|${data.items.length}|${data.items
        .map((it) => `${it.id}:${it.startMs}-${it.endMs}:${it.reviewStatus}`)
        .join(',')}`,
    [data.audioPath, data.items],
  );
  const prevSigRef = useRef<string>(dataSignature);

  useEffect(() => {
    if (prevSigRef.current === dataSignature) return;
    prevSigRef.current = dataSignature;
    setItems(data.items);
    setAudioPath(data.audioPath || '');
    setAudioIsExternal(Boolean(data.audioIsExternal));
    setPreRollSec(Number.isFinite(data.preRollSec) ? data.preRollSec : 2);
    setPostRollSec(Number.isFinite(data.postRollSec) ? data.postRollSec : 2);
    setFeedback(data.feedback || '');
    setActiveItemId((prev) =>
      data.items.some((item) => item.id === prev) ? prev : data.items[0]?.id || '',
    );
  }, [data, dataSignature]);

  useEffect(() => {
    loopSegmentRef.current = loopSegment;
  }, [loopSegment]);

  // Nạp danh sách file âm thanh trong dự án
  useEffect(() => {
    let cancelled = false;
    const loadAudioFiles = async () => {
      try {
        const list = (await window.podcastStudioApi?.listProjectAudioFiles?.()) || [];
        if (!cancelled) {
          setProjectMediaFiles(list);
        }
      } catch {
        // Bỏ qua nếu chưa mở dự án
      }
    };
    void loadAudioFiles();
    return () => {
      cancelled = true;
    };
  }, []);

  const mediaUrl = useMemo(
    () => buildTimestampMediaUrl(audioPath, audioIsExternal),
    [audioPath, audioIsExternal],
  );

  useEffect(() => {
    setAudioError(null);
    setAudioDurationSec(0);
    setIsPlaying(false);
    setPlayingItemId(null);
    if (audioRef.current) {
      audioRef.current.pause();
    }
  }, [mediaUrl]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Cleanup khi unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  const summary = useMemo(() => summarizeReviewItemsClient(items), [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((item) => item.reviewStatus === filter);
  }, [filter, items]);

  const activeItem = useMemo(
    () => items.find((item) => item.id === activeItemId) || items[0] || null,
    [activeItemId, items],
  );

  const activeWindow = useMemo(() => {
    if (!activeItem) return null;
    return computeSegmentPlaybackWindow(
      activeItem,
      preRollSec,
      postRollSec,
      audioDurationSec,
    );
  }, [activeItem, audioDurationSec, postRollSec, preRollSec]);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startPlaybackMonitor = useCallback(() => {
    stopRaf();
    const tick = () => {
      const player = audioRef.current;
      if (!player || player.paused) {
        rafRef.current = null;
        return;
      }
      const now = player.currentTime;
      setCurrentTimeSec(now);
      const stopAt = playStopAtRef.current;
      if (stopAt !== null && now >= stopAt) {
        if (loopSegmentRef.current && playLoopStartRef.current !== null) {
          player.currentTime = playLoopStartRef.current;
          setCurrentTimeSec(playLoopStartRef.current);
        } else {
          player.pause();
          setIsPlaying(false);
          setPlayingItemId(null);
          rafRef.current = null;
          return;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopRaf]);

  const stopPlayback = useCallback(() => {
    stopRaf();
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setPlayingItemId(null);
  }, [stopRaf]);

  const playSegment = useCallback(
    async (item: TimestampReviewItem, mode: PlayMode = playMode) => {
      const player = audioRef.current;
      if (!player || !mediaUrl) {
        setAudioError('Chưa chọn tệp âm thanh đối chiếu. Hãy chọn file ở thanh phía trên.');
        return;
      }

      setActiveItemId(item.id);
      setAudioError(null);

      const win = computeSegmentPlaybackWindow(
        item,
        preRollSec,
        postRollSec,
        audioDurationSec,
      );
      const startSec = mode === 'exact' ? win.segmentStartSec : win.windowStartSec;
      const endSec = mode === 'exact' ? win.segmentEndSec : win.windowEndSec;

      playLoopStartRef.current = startSec;
      playStopAtRef.current = endSec;
      player.playbackRate = playbackRate;

      try {
        player.currentTime = startSec;
        setCurrentTimeSec(startSec);
        await player.play();
        setIsPlaying(true);
        setPlayingItemId(item.id);
        startPlaybackMonitor();
      } catch (err) {
        setIsPlaying(false);
        setPlayingItemId(null);
        setAudioError(
          `Không thể phát tệp âm thanh: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [
      audioDurationSec,
      mediaUrl,
      playMode,
      playbackRate,
      postRollSec,
      preRollSec,
      startPlaybackMonitor,
    ],
  );

  const handleAudioLoadedMetadata = useCallback(
    (event: React.SyntheticEvent<HTMLAudioElement>) => {
      const dur = event.currentTarget.duration;
      if (Number.isFinite(dur) && dur > 0) {
        setAudioDurationSec(dur);
      }
      setAudioError(null);
    },
    [],
  );

  const handleAudioError = useCallback(() => {
    setIsPlaying(false);
    setPlayingItemId(null);
    stopRaf();
    if (audioPath) {
      setAudioError(`Không nạp được tệp "${getAudioFileName(audioPath)}". Kiểm tra file có tồn tại không.`);
    }
  }, [audioPath, stopRaf]);

  const handleAudioEnded = useCallback(() => {
    stopRaf();
    setIsPlaying(false);
    setPlayingItemId(null);
  }, [stopRaf]);

  const handleProjectMediaSelect = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextRel = event.target.value;
      if (!nextRel) return;
      setAudioPath(nextRel);
      setAudioIsExternal(false);
      setAudioError(null);
    },
    [],
  );

  const handlePickExternalMedia = useCallback(async () => {
    const chooseFn = window.podcastStudioApi?.chooseLocalFile;
    if (!chooseFn) return;
    try {
      const picked = await chooseFn({
        title: 'Chọn tệp âm thanh đối chiếu',
        kind: 'audio',
        defaultPath: audioPath || undefined,
      });
      if (!picked?.canceled && picked?.filePath) {
        setAudioPath(picked.filePath);
        setAudioIsExternal(true);
        setAudioError(null);
      }
    } catch (err) {
      onNotify?.(
        `Không mở được hộp thoại chọn tệp: ${err instanceof Error ? err.message : String(err)}`,
        { variant: 'error' },
      );
    }
  }, [audioPath, onNotify]);

  const handlePreRollChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const parsed = Number.parseFloat(event.target.value);
      setPreRollSec(Number.isFinite(parsed) && parsed >= 0 ? Math.min(30, parsed) : 0);
    },
    [],
  );

  const handlePostRollChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const parsed = Number.parseFloat(event.target.value);
      setPostRollSec(Number.isFinite(parsed) && parsed >= 0 ? Math.min(30, parsed) : 0);
    },
    [],
  );

  const handlePresetPaddingClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const val = Number(event.currentTarget.dataset.paddingSec);
      if (Number.isFinite(val)) {
        setPreRollSec(val);
        setPostRollSec(val);
      }
    },
    [],
  );

  const handleSpeedClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const rate = Number(event.currentTarget.dataset.speed);
      if (Number.isFinite(rate) && rate > 0) {
        setPlaybackRate(rate);
      }
    },
    [],
  );

  const handleFilterClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const next = event.currentTarget.dataset.filter as ReviewFilter | undefined;
      if (next) setFilter(next);
    },
    [],
  );

  const handleCardSelectClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const id = event.currentTarget.dataset.itemId;
      if (id) setActiveItemId(id);
    },
    [],
  );

  const handleItemPlayClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const id = event.currentTarget.dataset.itemId;
      if (!id) return;
      const target = items.find((it) => it.id === id);
      if (!target) return;
      if (isPlaying && playingItemId === id) {
        stopPlayback();
      } else {
        void playSegment(target, playMode);
      }
    },
    [isPlaying, items, playMode, playSegment, playingItemId, stopPlayback],
  );

  const handleDeckPlayToggle = useCallback(() => {
    if (!activeItem) return;
    if (isPlaying && playingItemId === activeItem.id) {
      stopPlayback();
    } else {
      void playSegment(activeItem, playMode);
    }
  }, [activeItem, isPlaying, playMode, playSegment, playingItemId, stopPlayback]);

  const handleDeckReplay = useCallback(() => {
    if (!activeItem) return;
    void playSegment(activeItem, 'padded');
  }, [activeItem, playSegment]);

  const handleDeckPlayExact = useCallback(() => {
    if (!activeItem) return;
    setPlayMode('exact');
    void playSegment(activeItem, 'exact');
  }, [activeItem, playSegment]);

  const handleDeckPlayPadded = useCallback(() => {
    if (!activeItem) return;
    setPlayMode('padded');
    void playSegment(activeItem, 'padded');
  }, [activeItem, playSegment]);

  const handleToggleLoop = useCallback(() => {
    setLoopSegment((prev) => !prev);
  }, []);

  const handleStepItem = useCallback(
    (delta: number) => {
      if (filteredItems.length === 0) return;
      const curIdx = filteredItems.findIndex((it) => it.id === activeItem?.id);
      const nextIdx =
        curIdx < 0
          ? 0
          : Math.max(0, Math.min(filteredItems.length - 1, curIdx + delta));
      const nextItem = filteredItems[nextIdx];
      if (!nextItem) return;
      setActiveItemId(nextItem.id);
      if (isPlaying) {
        void playSegment(nextItem, playMode);
      }
    },
    [activeItem?.id, filteredItems, isPlaying, playMode, playSegment],
  );

  const handlePrevItem = useCallback(() => {
    handleStepItem(-1);
  }, [handleStepItem]);

  const handleNextItem = useCallback(() => {
    handleStepItem(1);
  }, [handleStepItem]);

  const handleTimelineSeekClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!activeWindow || !audioRef.current || !mediaUrl) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const seekSec =
        activeWindow.windowStartSec + ratio * activeWindow.windowDurationSec;
      audioRef.current.currentTime = seekSec;
      setCurrentTimeSec(seekSec);
      playLoopStartRef.current = activeWindow.windowStartSec;
      playStopAtRef.current = activeWindow.windowEndSec;
      if (audioRef.current.paused) {
        void audioRef.current
          .play()
          .then(() => {
            setIsPlaying(true);
            setPlayingItemId(activeItem?.id || null);
            startPlaybackMonitor();
          })
          .catch(() => {
            // Bỏ qua nếu bị chặn
          });
      }
    },
    [activeItem?.id, activeWindow, mediaUrl, startPlaybackMonitor],
  );

  const updateItemStatus = useCallback(
    (id: string, nextStatus: TimestampReviewItemStatus) => {
      setItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                reviewStatus: item.reviewStatus === nextStatus ? 'pending' : nextStatus,
              }
            : item,
        ),
      );
      if (nextStatus === 'issue') {
        setOpenNotes((prev) => ({ ...prev, [id]: true }));
      }
    },
    [],
  );

  const handleStatusBtnClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const id = event.currentTarget.dataset.itemId;
      const status = event.currentTarget.dataset.status as
        | TimestampReviewItemStatus
        | undefined;
      if (!id || !status) return;
      setActiveItemId(id);
      updateItemStatus(id, status);
    },
    [updateItemStatus],
  );

  const handleToggleNoteClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const id = event.currentTarget.dataset.itemId;
      if (!id) return;
      setOpenNotes((prev) => ({ ...prev, [id]: !prev[id] }));
    },
    [],
  );

  const handleNoteInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const id = event.currentTarget.dataset.itemId;
      if (!id) return;
      const value = event.target.value;
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, reviewNote: value } : item)),
      );
    },
    [],
  );

  const handleFeedbackChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setFeedback(event.target.value);
    },
    [],
  );

  const handleCopyJson = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      const mode = event.currentTarget.dataset.copyMode === 'flagged' ? 'flagged' : 'all';
      const exported = buildExportReviewItems(items);
      const payload =
        mode === 'flagged'
          ? exported.filter((it) => it.reviewStatus === 'issue')
          : exported;
      try {
        await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
        setCopiedMode(mode);
        onNotify?.(
          mode === 'flagged'
            ? `Đã sao chép ${payload.length} mốc đánh dấu Sai.`
            : `Đã sao chép JSON ${payload.length} mốc review.`,
          { variant: 'success' },
        );
        setTimeout(() => {
          setCopiedMode((cur) => (cur === mode ? null : cur));
        }, 1600);
      } catch {
        onNotify?.('Không thể sao chép vào clipboard.', { variant: 'error' });
      }
    },
    [items, onNotify],
  );

  const handleSubmitClick = useCallback(() => {
    if (!onSubmitReview) return;
    stopPlayback();
    onSubmitReview({
      items: items.map((it) => ({
        id: it.id,
        reviewStatus: it.reviewStatus,
        reviewNote: it.reviewNote || '',
      })),
      audioPath: audioPath || null,
      audioIsExternal,
      preRollSec,
      postRollSec,
      feedback: feedback.trim(),
    });
  }, [
    audioIsExternal,
    audioPath,
    feedback,
    items,
    onSubmitReview,
    postRollSec,
    preRollSec,
    stopPlayback,
  ]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const targetTag = (event.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select') {
        return;
      }
      if (event.code === 'Space') {
        event.preventDefault();
        handleDeckPlayToggle();
      } else if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        handleDeckReplay();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        handleStepItem(1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        handleStepItem(-1);
      } else if (activeItem && event.key === '1') {
        event.preventDefault();
        updateItemStatus(activeItem.id, 'ok');
      } else if (activeItem && event.key === '2') {
        event.preventDefault();
        updateItemStatus(activeItem.id, 'issue');
      } else if (activeItem && event.key === '3') {
        event.preventDefault();
        updateItemStatus(activeItem.id, 'skip');
      }
    },
    [activeItem, handleDeckPlayToggle, handleDeckReplay, handleStepItem, updateItemStatus],
  );

  const playheadPct = useMemo(() => {
    if (!activeWindow || activeWindow.windowDurationSec <= 0) return 0;
    const raw =
      ((currentTimeSec - activeWindow.windowStartSec) / activeWindow.windowDurationSec) *
      100;
    return Math.max(0, Math.min(100, raw));
  }, [activeWindow, currentTimeSec]);

  return (
    <div
      className={styles.panel}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      data-testid="timestamp-review-panel"
    >
      <audio
        ref={audioRef}
        src={mediaUrl || undefined}
        preload="metadata"
        onLoadedMetadata={handleAudioLoadedMetadata}
        onError={handleAudioError}
        onEnded={handleAudioEnded}
      />

      {/* Thanh nguồn audio & cài đặt padding ±Ns */}
      <div className={styles.audioBar}>
        <div className={styles.audioTopRow}>
          <div className={styles.audioInfo}>
            <Headphones size={14} className={styles.audioIcon} />
            <span className={styles.audioName} title={audioPath || 'Chưa chọn tệp âm thanh'}>
              {audioPath ? getAudioFileName(audioPath) : 'Chưa chọn tệp âm thanh'}
            </span>
            {audioDurationSec > 0 && (
              <span className={styles.audioDuration}>
                {formatMsClock(audioDurationSec * 1000)}
              </span>
            )}
            {(!audioPath || data.audioMissing) && (
              <span className={styles.audioMissingBadge}>
                <AlertTriangle size={11} />
                <span>{audioPath ? 'File không hợp lệ / không tồn tại' : 'Cần chọn file âm thanh'}</span>
              </span>
            )}
          </div>

          <div className={styles.audioPickerActions}>
            {projectMediaFiles.length > 0 && (
              <select
                className={styles.projectMediaSelect}
                value={!audioIsExternal ? audioPath : ''}
                onChange={handleProjectMediaSelect}
                title="Chọn tệp âm thanh trong dự án"
              >
                <option value="">Tệp âm thanh dự án...</option>
                {projectMediaFiles.map((file) => (
                  <option key={file.relativePath} value={file.relativePath}>
                    {file.relativePath}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={handlePickExternalMedia}
              title="Chọn tệp âm thanh từ máy tính (.wav, .mp3, .m4a...)"
            >
              <FolderOpen size={12} />
              <span>Chọn file...</span>
            </button>
          </div>
        </div>

        <div className={styles.controlsRow}>
          <div className={styles.paddingGroup}>
            <label className={styles.paddingField}>
              <span>Trước</span>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                className={styles.paddingInput}
                value={preRollSec}
                onChange={handlePreRollChange}
                aria-label="Số giây nghe trước mốc"
              />
              <span>s</span>
            </label>
            <label className={styles.paddingField}>
              <span>Sau</span>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                className={styles.paddingInput}
                value={postRollSec}
                onChange={handlePostRollChange}
                aria-label="Số giây nghe sau mốc"
              />
              <span>s</span>
            </label>
            <div className={styles.presetRow}>
              {PADDING_PRESETS.map((sec) => {
                const isActive = preRollSec === sec && postRollSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    data-padding-sec={sec}
                    onClick={handlePresetPaddingClick}
                    className={`${styles.presetChip} ${
                      isActive ? styles.presetChipActive : ''
                    }`}
                  >
                    ±{sec}s
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.speedGroup}>
            {PLAYBACK_SPEEDS.map((rate) => (
              <button
                key={rate}
                type="button"
                data-speed={rate}
                onClick={handleSpeedClick}
                className={`${styles.presetChip} ${
                  playbackRate === rate ? styles.presetChipActive : ''
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {audioError && (
        <div className={styles.errorBanner}>
          <AlertTriangle size={13} />
          <span>{audioError}</span>
        </div>
      )}

      {/* Mini Player Deck cho mốc đang chọn */}
      {activeItem && activeWindow && (
        <div className={styles.playerDeck}>
          <div className={styles.deckHeader}>
            <div className={styles.deckTitle}>
              <span>Mốc #{activeItem.index}</span>
              {activeItem.speaker && (
                <span
                  className={`${styles.speakerBadge} ${getSpeakerToneClass(
                    activeItem.speaker,
                  )}`}
                >
                  {activeItem.speaker}
                </span>
              )}
              <span className={styles.deckClock}>
                {formatMsClock(currentTimeSec * 1000, true)}
              </span>
            </div>

            <div className={styles.deckActions}>
              <button
                type="button"
                className={styles.deckBtn}
                onClick={handlePrevItem}
                title="Mốc trước (↑)"
              >
                <ChevronLeft size={13} />
              </button>
              <button
                type="button"
                className={`${styles.deckBtn} ${styles.deckBtnPrimary}`}
                onClick={handleDeckPlayToggle}
                disabled={!mediaUrl}
                title="Phát / Dừng (Space)"
              >
                {isPlaying && playingItemId === activeItem.id ? (
                  <Pause size={12} />
                ) : (
                  <Play size={12} />
                )}
                <span>
                  {isPlaying && playingItemId === activeItem.id ? 'Dừng' : 'Nghe'}
                </span>
              </button>
              <button
                type="button"
                className={styles.deckBtn}
                onClick={handleDeckReplay}
                disabled={!mediaUrl}
                title="Nghe lại kèm đệm trước/sau (R)"
              >
                <RotateCcw size={12} />
                <span>-{preRollSec}s/+{postRollSec}s</span>
              </button>
              <button
                type="button"
                className={`${styles.deckBtn} ${
                  playMode === 'exact' ? styles.deckBtnActive : ''
                }`}
                onClick={playMode === 'exact' ? handleDeckPlayPadded : handleDeckPlayExact}
                disabled={!mediaUrl}
                title="Nghe đúng đoạn timestamp (không đệm)"
              >
                <span>{playMode === 'exact' ? 'Đang chỉ đoạn chính' : 'Chỉ đoạn chính'}</span>
              </button>
              <button
                type="button"
                className={`${styles.deckBtn} ${loopSegment ? styles.deckBtnActive : ''}`}
                onClick={handleToggleLoop}
                title="Lặp lại đoạn đang nghe"
              >
                <Repeat size={12} />
              </button>
              <button
                type="button"
                className={styles.deckBtn}
                onClick={handleNextItem}
                title="Mốc tiếp theo (↓)"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          </div>

          <div
            className={styles.timelineTrack}
            onClick={handleTimelineSeekClick}
            title="Nhấn để tua trong cửa sổ nghe"
          >
            <div
              className={styles.timelineSegmentBand}
              style={{
                left: `${activeWindow.segmentLeftPct}%`,
                width: `${activeWindow.segmentWidthPct}%`,
              }}
            />
            <div
              className={styles.timelinePlayhead}
              style={{ left: `${playheadPct}%` }}
            />
          </div>

          <div className={styles.timelineLabels}>
            <span>-{preRollSec}s ({formatMsClock(activeWindow.windowStartSec * 1000, true)})</span>
            <span className={styles.timelineCenterLabel}>
              Đoạn chính: {formatMsClock(activeItem.startMs, true)} →{' '}
              {formatMsClock(activeItem.endMs, true)}
            </span>
            <span>+{postRollSec}s ({formatMsClock(activeWindow.windowEndSec * 1000, true)})</span>
          </div>
        </div>
      )}

      {/* Bộ lọc & tiến độ */}
      <div className={styles.filterRow}>
        <div className={styles.filterTabs}>
          <button
            type="button"
            data-filter="all"
            onClick={handleFilterClick}
            className={`${styles.filterTab} ${
              filter === 'all' ? styles.filterTabActive : ''
            }`}
          >
            Tất cả ({summary.total})
          </button>
          <button
            type="button"
            data-filter="pending"
            onClick={handleFilterClick}
            className={`${styles.filterTab} ${
              filter === 'pending' ? styles.filterTabActive : ''
            }`}
          >
            Chưa check ({summary.pendingCount})
          </button>
          <button
            type="button"
            data-filter="ok"
            onClick={handleFilterClick}
            className={`${styles.filterTab} ${
              filter === 'ok' ? styles.filterTabActive : ''
            }`}
          >
            Đúng ({summary.okCount})
          </button>
          <button
            type="button"
            data-filter="issue"
            onClick={handleFilterClick}
            className={`${styles.filterTab} ${
              filter === 'issue' ? styles.filterTabActive : ''
            }`}
          >
            Sai ({summary.issueCount})
          </button>
          <button
            type="button"
            data-filter="skip"
            onClick={handleFilterClick}
            className={`${styles.filterTab} ${
              filter === 'skip' ? styles.filterTabActive : ''
            }`}
          >
            Bỏ qua ({summary.skipCount})
          </button>
        </div>

        <span className={styles.progressSummary}>
          Đã check {summary.reviewedCount}/{summary.total}
        </span>
      </div>

      {/* Danh sách các mốc timestamp */}
      {filteredItems.length === 0 ? (
        <div className={styles.emptyFilterState}>
          Không có mốc nào trong bộ lọc này.
        </div>
      ) : (
        <div className={`${styles.itemList} ${compact ? styles.itemListCompact : ''}`}>
          {filteredItems.map((item) => {
            const isSelected = activeItem?.id === item.id;
            const isItemPlaying = isPlaying && playingItemId === item.id;
            const showNote = Boolean(openNotes[item.id] || item.reviewNote);
            const extraEntries = Object.entries(item.extraFields || {});
            const statusClass =
              item.reviewStatus === 'ok'
                ? styles.itemCardOk
                : item.reviewStatus === 'issue'
                  ? styles.itemCardIssue
                  : item.reviewStatus === 'skip'
                    ? styles.itemCardSkip
                    : '';

            return (
              <div
                key={item.id}
                data-item-id={item.id}
                onClick={handleCardSelectClick}
                className={`${styles.itemCard} ${
                  isSelected ? styles.itemCardActive : ''
                } ${statusClass}`}
              >
                <div className={styles.itemHeader}>
                  <div className={styles.itemLeftMeta}>
                    <button
                      type="button"
                      data-item-id={item.id}
                      onClick={handleItemPlayClick}
                      disabled={!mediaUrl}
                      className={`${styles.playCircleBtn} ${
                        isItemPlaying ? styles.playCircleBtnActive : ''
                      }`}
                      title={
                        isItemPlaying
                          ? 'Tạm dừng'
                          : `Nghe đoạn kèm -${preRollSec}s / +${postRollSec}s`
                      }
                    >
                      {isItemPlaying ? (
                        <Pause size={12} fill="currentColor" />
                      ) : (
                        <Play size={12} fill="currentColor" />
                      )}
                    </button>
                    <span className={styles.indexBadge}>#{item.index}</span>
                    <span className={styles.timeBadge}>{item.timeRaw}</span>
                    <span className={styles.durationPill}>
                      {formatSecDuration(item.endMs - item.startMs)}
                    </span>
                  </div>

                  {item.speaker && (
                    <span
                      className={`${styles.speakerBadge} ${getSpeakerToneClass(
                        item.speaker,
                      )}`}
                      title={item.speakerFieldName || 'Speaker'}
                    >
                      {item.speaker}
                    </span>
                  )}
                </div>

                {item.text && <div className={styles.itemText}>{item.text}</div>}

                {extraEntries.length > 0 && (
                  <div className={styles.extraFieldsRow}>
                    {extraEntries.map(([k, v]) => (
                      <span key={k} className={styles.extraChip}>
                        {k}: {v}
                      </span>
                    ))}
                  </div>
                )}

                <div className={styles.itemActionsRow}>
                  <div className={styles.statusBtnGroup}>
                    <button
                      type="button"
                      data-item-id={item.id}
                      data-status="ok"
                      onClick={handleStatusBtnClick}
                      className={`${styles.statusBtn} ${
                        item.reviewStatus === 'ok' ? styles.statusBtnOkActive : ''
                      }`}
                    >
                      <CheckCircle2 size={12} />
                      <span>Đúng</span>
                    </button>
                    <button
                      type="button"
                      data-item-id={item.id}
                      data-status="issue"
                      onClick={handleStatusBtnClick}
                      className={`${styles.statusBtn} ${
                        item.reviewStatus === 'issue' ? styles.statusBtnIssueActive : ''
                      }`}
                    >
                      <XCircle size={12} />
                      <span>Sai</span>
                    </button>
                    <button
                      type="button"
                      data-item-id={item.id}
                      data-status="skip"
                      onClick={handleStatusBtnClick}
                      className={`${styles.statusBtn} ${
                        item.reviewStatus === 'skip' ? styles.statusBtnSkipActive : ''
                      }`}
                    >
                      <MinusCircle size={12} />
                      <span>Bỏ qua</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    data-item-id={item.id}
                    onClick={handleToggleNoteClick}
                    className={styles.ghostBtn}
                    title="Thêm hoặc ẩn ghi chú cho mốc này"
                  >
                    <MessageSquarePlus size={12} />
                    <span>{item.reviewNote ? 'Sửa ghi chú' : 'Ghi chú'}</span>
                  </button>
                </div>

                {showNote && (
                  <div className={styles.noteInputRow}>
                    <input
                      type="text"
                      data-item-id={item.id}
                      className={styles.noteInput}
                      value={item.reviewNote}
                      onChange={handleNoteInputChange}
                      placeholder="Ghi chú lỗi (vd: giọng thực tế là 王雨, cần đổi lại)..."
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Footer: Copy JSON & Hoàn tất review khi đang tạm dừng */}
      <div className={styles.footerSection}>
        {isWaiting && onSubmitReview && (
          <input
            type="text"
            className={styles.feedbackInput}
            value={feedback}
            onChange={handleFeedbackChange}
            placeholder="Nhận xét tổng hợp sau khi review (tùy chọn)..."
          />
        )}

        <div className={styles.footerButtons}>
          <div className={styles.utilityButtons}>
            <button
              type="button"
              data-copy-mode="all"
              onClick={handleCopyJson}
              className={styles.ghostBtn}
            >
              {copiedMode === 'all' ? <Check size={12} /> : <Copy size={12} />}
              <span>Copy JSON ({summary.total})</span>
            </button>
            {summary.issueCount > 0 && (
              <button
                type="button"
                data-copy-mode="flagged"
                onClick={handleCopyJson}
                className={styles.ghostBtn}
              >
                {copiedMode === 'flagged' ? <Check size={12} /> : <Copy size={12} />}
                <span>Copy mục Sai ({summary.issueCount})</span>
              </button>
            )}
          </div>

          {isWaiting && onSubmitReview && (
            <button
              type="button"
              className={styles.submitBtn}
              onClick={handleSubmitClick}
              disabled={isSubmitting}
              data-testid="timestamp-review-complete-btn"
            >
              <CheckCircle2 size={14} />
              <span>
                {isSubmitting
                  ? 'Đang hoàn tất...'
                  : `Hoàn tất review (${summary.okCount} Đúng · ${summary.issueCount} Sai)`}
              </span>
            </button>
          )}
        </div>

        <div className={styles.shortcutHint}>
          Phím tắt: Space (Nghe/Dừng) · R (Nghe lại ±Ns) · ↑/↓ (Chuyển mốc) · 1 (Đúng) · 2 (Sai) · 3 (Bỏ qua)
        </div>
      </div>
    </div>
  );
};
