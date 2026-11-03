import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Cpu,
  Play,
  Square,
  RotateCcw,
  Copy,
  Volume2,
  CheckCircle2,
  AlertTriangle,
  Layers,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import {
  ChunkItem,
  SpeechProfilesData,
  AiStudioProgressPayload,
  ChunkRenderResult,
  SingleChunkProgressPayload,
  ProjectData,
} from '../types';
import { Button } from '../components/Button';
import { StudioBrowserHost } from '../components/StudioBrowserHost';
import { ChunkPreparationSection } from '../components/ChunkPreparationSection';
import styles from './AiStudioSurface.module.css';

export interface AiStudioSurfaceProps {
  profiles: SpeechProfilesData | null;
  project: ProjectData;
}

export const AiStudioSurface: React.FC<AiStudioSurfaceProps> = ({
  profiles,
  project,
}) => {
  const aiStudioLayoutRef = useRef<HTMLDivElement | null>(null);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [projectScript, setProjectScript] = useState('');
  const [projectScriptPath, setProjectScriptPath] =
    useState<string | undefined>(undefined);
  const [projectScriptStatus, setProjectScriptStatus] = useState<
    'ready' | 'unconfigured' | 'missing' | 'empty'
  >('unconfigured');

  const [selectedProfileName, setSelectedProfileName] = useState<string>('');
  const [isAutomating, setIsAutomating] = useState<boolean>(false);
  const [progressPayload, setProgressPayload] = useState<AiStudioProgressPayload | null>(null);
  const [completedResults, setCompletedResults] = useState<Record<number, ChunkRenderResult>>({});
  const [chunkStatuses, setChunkStatuses] = useState<Record<number, SingleChunkProgressPayload>>({});
  const [concurrency, setConcurrency] = useState<number>(2);
  const [activityLogs, setActivityLogs] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isAudioConfigOpen, setIsAudioConfigOpen] =
    useState<boolean>(true);
  const [isChunkProgressOpen, setIsChunkProgressOpen] =
    useState<boolean>(true);
  const [audioControlsHost, setAudioControlsHost] =
    useState<HTMLDivElement | null>(null);
  const [leftPanePercent, setLeftPanePercent] = useState(() => {
    const savedValue = Number(
      localStorage.getItem('ai_studio_left_pane_percent'),
    );

    return Number.isFinite(savedValue) &&
      savedValue >= 30 &&
      savedValue <= 70
      ? savedValue
      : 50;
  });
  const [isResizingPanes, setIsResizingPanes] = useState(false);

  // Audio Preview
  const [previewingChunkSeq, setPreviewingChunkSeq] = useState<number | null>(null);
  const [previewingAudioUrl, setPreviewingAudioUrl] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const addLog = (msg: string) => {
    const timeStr = new Date().toLocaleTimeString('vi-VN');
    setActivityLogs((prev) => [`[${timeStr}] ${msg}`, ...prev.slice(0, 50)]);
  };

  useEffect(() => {
    /*
     * Surface được giữ mount để tác vụ đang chạy không mất trạng thái khi
     * chuyển bước. Vì vậy khi đổi sang project khác phải chủ động xóa toàn bộ
     * state thuộc project trước, tránh hiển thị chunks/kết quả của project cũ
     * trong lúc dữ liệu project mới đang được nạp.
     */
    setChunks([]);
    setProjectScript('');
    setProjectScriptPath(undefined);
    setProjectScriptStatus('unconfigured');
    setIsAutomating(false);
    setProgressPayload(null);
    setCompletedResults({});
    setChunkStatuses({});
    setActivityLogs([]);
    setPreviewingChunkSeq(null);
    setPreviewingAudioUrl(null);
  }, [project.id]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    const fileKey = project.workflow?.audioScriptFileKey;
    const fileDefinition = fileKey
      ? project.workflow?.files?.[fileKey]
      : undefined;

    let disposed = false;

    if (!api || !fileKey || !fileDefinition?.path) {
      setProjectScript('');
      setProjectScriptPath(undefined);
      setProjectScriptStatus('unconfigured');
      return undefined;
    }

    setProjectScriptPath(fileDefinition.path);

    void api
      .readProjectTextFile(fileDefinition.path)
      .then((file) => {
        if (disposed) return;

        const content = file.content || '';
        setProjectScript(content);
        setProjectScriptStatus(
          content.trim() ? 'ready' : 'empty',
        );
      })
      .catch(() => {
        if (disposed) return;
        setProjectScript('');
        setProjectScriptStatus('missing');
      });

    return () => {
      disposed = true;
    };
  }, [
    project.id,
    project.updatedAt,
    project.workflow?.audioScriptFileKey,
    project.workflow?.files,
  ]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    const fileKey = project.workflow?.audioScriptFileKey;
    const fileDefinition = fileKey
      ? project.workflow?.files?.[fileKey]
      : undefined;

    if (!api || !fileDefinition?.path) return undefined;

    /*
     * Bước 3 được mount sẵn nhưng file kịch bản có thể chỉ được tạo sau khi
     * Bước 2 hoàn thành. Nạp lại file ngay khi Scenario Runner ghi xong output
     * để tránh giữ trạng thái "missing" từ lần đọc trước đó.
     */
    const unsubscribe = api.onScenarioRunProgress((payload) => {
      if (payload.status !== 'completed') return;

      void api
        .readProjectTextFile(fileDefinition.path)
        .then((file) => {
          const content = file.content || '';
          setProjectScriptPath(fileDefinition.path);
          setProjectScript(content);
          setProjectScriptStatus(
            content.trim() ? 'ready' : 'empty',
          );
        })
        .catch(() => {
          setProjectScript('');
          setProjectScriptStatus('missing');
        });
    });

    return unsubscribe;
  }, [
    project.id,
    project.workflow?.audioScriptFileKey,
    project.workflow?.files,
  ]);

  // Nạp chunks và profile mặc định khi mount
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    void api.getChunks().then((saved) => {
      setChunks(saved || []);
    });

    void api.getChunkStatuses().then((savedStatuses) => {
      const nextStatuses = savedStatuses || {};
      setChunkStatuses(nextStatuses);
      const map: Record<number, ChunkRenderResult> = {};
      for (const [seq, st] of Object.entries(nextStatuses)) {
        if (st.status === 'completed' && st.result) {
          map[Number(seq)] = st.result;
        }
      }
      setCompletedResults(map);
    });

    void api.getEpisodes().then((episodes) => {
      const currentEpisode = episodes[0];

      if (!currentEpisode?.results?.length) return;

      setCompletedResults((current) => ({
        ...Object.fromEntries(
          currentEpisode.results.map((result) => [
            result.sequence,
            result,
          ]),
        ),
        ...current,
      }));
      setChunkStatuses((current) => ({
        ...Object.fromEntries(
          currentEpisode.results.map((result) => [
            result.sequence,
            {
              sequence: result.sequence,
              status: 'completed' as const,
              message: `Đã khôi phục ${result.chunkFileName}.`,
              result,
            },
          ]),
        ),
        ...current,
      }));
    });
  }, [project.id]);

  useEffect(() => {
    if (profiles?.activeProfileName && !selectedProfileName) {
      setSelectedProfileName(profiles.activeProfileName);
    } else if (profiles?.profiles && !selectedProfileName) {
      const first = Object.keys(profiles.profiles)[0];
      if (first) setSelectedProfileName(first);
    }
  }, [profiles]);

  // Lắng nghe sự kiện IPC từ Main Process (Playwright Runner & Worker Pool)
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    const unsubscribeProgress = api.onAiStudioProgress((payload) => {
      setProgressPayload(payload);
      if (payload.message) addLog(payload.message);

      if (payload.status === 'chunk-completed' && payload.result) {
        setCompletedResults((prev) => ({
          ...prev,
          [payload.result!.sequence]: payload.result!,
        }));
      } else if (payload.status === 'all-completed') {
        setIsAutomating(false);
        showToast('Tất cả các đoạn audio đã hoàn thành!');
      } else if (payload.status === 'aborted') {
        setIsAutomating(false);
        showToast('Đã dừng tiến trình sinh audio.');
      } else if (payload.status === 'error') {
        setIsAutomating(false);
        showToast(`Lỗi: ${payload.error || 'Thất bại'}`);
      }
    });

    const unsubscribeChunkStatus = api.onChunkStatusChanged((payload) => {
      if (payload.message) addLog(payload.message);
      setChunkStatuses((prev) => ({
        ...prev,
        [payload.sequence]: payload,
      }));

      if (payload.status === 'completed' && payload.result) {
        setCompletedResults((prev) => ({
          ...prev,
          [payload.result!.sequence]: payload.result!,
        }));
      }
    });

    return () => {
      unsubscribeProgress();
      unsubscribeChunkStatus();
    };
  }, [profiles]);

  const profileList = Object.entries(profiles?.profiles || {});
  const activeProfile = selectedProfileName && profiles?.profiles ? profiles.profiles[selectedProfileName] : null;
  const pendingChunks = chunks.filter((c) => !completedResults[c.sequence]);
  const canGenerateAudio =
    projectScriptStatus === 'ready' &&
    chunks.length > 0 &&
    Boolean(activeProfile);

  async function handleRunSingleChunk(chunk: ChunkItem) {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (projectScriptStatus !== 'ready') {
      showToast('Không thể tạo audio khi file kịch bản chưa sẵn sàng.');
      return;
    }

    if (!selectedProfileName || !activeProfile) {
      showToast('Vui lòng chọn Profile giọng trước');
      return;
    }

    try {
      setCompletedResults((current) => {
        const next = { ...current };
        delete next[chunk.sequence];
        return next;
      });
      setChunkStatuses((prev) => ({
        ...prev,
        [chunk.sequence]: {
          sequence: chunk.sequence,
          status: 'queued',
          message: 'Đang xếp hàng chạy riêng lẻ...',
        },
      }));

      addLog(`[Tạo Voice] Đoạn #${chunk.sequence} [${chunk.speaker}]...`);
      await api.generateSingleChunkAudio({
        chunk,
        profile: activeProfile,
      });
      showToast(`Đã gửi yêu cầu tạo bản audio mới cho đoạn #${chunk.sequence}`);
    } catch (err: any) {
      showToast(`Lỗi: ${err.message}`);
    }
  }

  async function handleStartAutomation(forceRerunAll: boolean = false) {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (chunks.length === 0) {
      showToast('Chưa có danh sách kịch bản chunks.');
      return;
    }

    if (projectScriptStatus !== 'ready') {
      showToast('Không thể tạo audio khi file kịch bản chưa sẵn sàng.');
      return;
    }

    if (!activeProfile) {
      showToast('Vui lòng chọn một Cấu hình giọng đọc (Profile) trước.');
      return;
    }

    const chunksToRun = forceRerunAll ? chunks : pendingChunks;
    if (chunksToRun.length === 0) {
      showToast('Tất cả các chunks đã hoàn thành!');
      return;
    }

    if (forceRerunAll) {
      setCompletedResults({});
      await api.clearChunkStatuses();
    }

    try {
      setIsAutomating(true);
      addLog(`[Khởi chạy] Mẻ chạy ${chunksToRun.length} chunks (${concurrency} workers)...`);

      await api.startAiStudioBatch({
        chunks: chunksToRun,
        profile: activeProfile,
        concurrency,
      });
    } catch (err: any) {
      setIsAutomating(false);
      showToast(`Lỗi: ${err.message}`);
    }
  }

  async function handleStopAutomation() {
    const api = window.podcastStudioApi;
    if (!api) return;

    try {
      addLog('[Dừng khẩn cấp] Đang ngắt kết nối Playwright...');
      await api.stopAiStudioBatch();
      showToast('Đã gửi yêu cầu dừng.');
    } catch (err: any) {
      showToast(`Lỗi dừng: ${err.message}`);
    }
  }

  async function handleTogglePlayChunk(result: ChunkRenderResult) {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (previewingChunkSeq === result.sequence) {
      setPreviewingChunkSeq(null);
      setPreviewingAudioUrl(null);
      return;
    }

    try {
      const dataUrl = await api.getAudioDataUrl(result.chunkFilePath);
      setPreviewingAudioUrl(dataUrl);
      setPreviewingChunkSeq(result.sequence);
    } catch (err: any) {
      showToast(`Lỗi nạp audio: ${err.message}`);
    }
  }

  async function handleCopyChunkBase64(result: ChunkRenderResult) {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const dataUrl = await api.getAudioDataUrl(result.chunkFilePath);
      navigator.clipboard.writeText(dataUrl);
      showToast(`Đã sao chép Base64 audio của Đoạn #${result.sequence}!`);
    } catch (err: any) {
      showToast(`Lỗi đọc base64: ${err.message}`);
    }
  }

  const completedCount = Object.keys(completedResults).length;
  const percentage = chunks.length > 0 ? Math.round((completedCount / chunks.length) * 100) : 0;

  const updatePaneRatio = (clientX: number) => {
    const layoutElement = aiStudioLayoutRef.current;
    if (!layoutElement) return;

    const rect = layoutElement.getBoundingClientRect();
    if (rect.width <= 0) return;

    const nextPercent = Math.max(
      30,
      Math.min(
        70,
        ((clientX - rect.left) / rect.width) * 100,
      ),
    );

    setLeftPanePercent(Math.round(nextPercent * 10) / 10);
  };

  function handleResizePointerDown(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    if (window.innerWidth <= 1040) return;
    if (event.button !== 0) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsResizingPanes(true);
  }

  function handleResizePointerMove(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    if (!isResizingPanes) return;
    updatePaneRatio(event.clientX);
  }

  function handleResizePointerEnd(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    setIsResizingPanes(false);
    localStorage.setItem(
      'ai_studio_left_pane_percent',
      String(leftPanePercent),
    );
  }

  function handleResizeKeyDown(
    event: React.KeyboardEvent<HTMLDivElement>,
  ) {
    if (event.key === 'Home') {
      event.preventDefault();
      setLeftPanePercent(30);
      localStorage.setItem(
        'ai_studio_left_pane_percent',
        '30',
      );
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      setLeftPanePercent(70);
      localStorage.setItem(
        'ai_studio_left_pane_percent',
        '70',
      );
      return;
    }

    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight'
    ) {
      return;
    }

    event.preventDefault();
    const direction = event.key === 'ArrowLeft' ? -1 : 1;

    setLeftPanePercent((currentPercent) => {
      const nextPercent = Math.max(
        30,
        Math.min(70, currentPercent + direction * 2),
      );

      localStorage.setItem(
        'ai_studio_left_pane_percent',
        String(nextPercent),
      );

      return nextPercent;
    });
  }

  function handleResetPaneRatio() {
    setLeftPanePercent(50);
    localStorage.setItem(
      'ai_studio_left_pane_percent',
      '50',
    );
  }

  function handleToggleAudioConfig() {
    setIsAudioConfigOpen((open) => !open);
  }

  function handleProfileChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setSelectedProfileName(event.target.value);
  }

  function handleConcurrencyChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setConcurrency(Number(event.target.value));
  }

  function handleContinueAutomation() {
    void handleStartAutomation(false);
  }

  function handleRestartAutomation() {
    void handleStartAutomation(true);
  }

  function handleChunksChanged(nextChunks: ChunkItem[]) {
    setChunks(nextChunks);
    setCompletedResults({});
    setChunkStatuses({});
    setProgressPayload(null);
    setPreviewingChunkSeq(null);
    setPreviewingAudioUrl(null);

    const api = window.podcastStudioApi;
    if (api) {
      void api.clearChunkStatuses();
    }
  }

  function handleToggleChunkProgress() {
    setIsChunkProgressOpen((open) => !open);
  }

  function getChunkFromEvent(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const sequence = Number(event.currentTarget.dataset.chunkSequence);
    return chunks.find((chunk) => chunk.sequence === sequence);
  }

  function getCompletedResultFromEvent(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const sequence = Number(event.currentTarget.dataset.chunkSequence);
    return completedResults[sequence];
  }

  function handleRunSingleChunkClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const chunk = getChunkFromEvent(event);
    if (chunk) {
      void handleRunSingleChunk(chunk);
    }
  }

  function handleTogglePlayChunkClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const result = getCompletedResultFromEvent(event);
    if (result) {
      void handleTogglePlayChunk(result);
    }
  }

  function handleCopyChunkBase64Click(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const result = getCompletedResultFromEvent(event);
    if (result) {
      void handleCopyChunkBase64(result);
    }
  }

  function handlePreviewEnded() {
    setPreviewingChunkSeq(null);
    setPreviewingAudioUrl(null);
  }

  function handleCopyActivityLog() {
    const text = activityLogs.slice().reverse().join('\n');
    void navigator.clipboard.writeText(text);
    showToast('Đã copy toàn bộ Nhật ký vào Clipboard!');
  }

  return (
    <div
      ref={aiStudioLayoutRef}
      className={`surface-container ${styles.page} ${
        isResizingPanes ? styles.isResizing : ''
      }`}
      style={{
        gridTemplateColumns: `${leftPanePercent}% 10px minmax(0, 1fr)`,
      }}
    >
      {/* 1. Header Surface */}
      <div className={`surface-header ${styles.header}`}>
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Cpu size={20} strokeWidth={2} className="text-accent" />
            <span>3. Sinh Audio</span>
          </h1>
        </div>
      </div>

      {/* Cấu hình Audio được portal vào đầu cột trái để các section ngang cấp */}
      {audioControlsHost && createPortal(
      <div className={styles.controls}>
        <button
          type="button"
          className={styles.sectionToggle}
          onClick={handleToggleAudioConfig}
          aria-expanded={isAudioConfigOpen}
        >
          <span className={styles.sectionToggleMain}>
            {isAudioConfigOpen ? (
              <ChevronDown size={15} strokeWidth={2} />
            ) : (
              <ChevronRight size={15} strokeWidth={2} />
            )}
            <span className={`state-dot ${isAutomating ? 'is-busy' : completedCount > 0 ? 'is-ready' : ''}`} />
            <strong>Cấu hình Audio & Worker</strong>
          </span>
          <span className="flex-row gap-2">
            <span className="badge badge-accent font-tabular font-mono">{chunks.length} Chunks</span>
            {completedCount > 0 && (
              <span className="badge badge-success font-tabular font-mono">Đã xong {completedCount}/{chunks.length}</span>
            )}
          </span>
        </button>

        {isAudioConfigOpen && (
          <div className={styles.sectionBody}>
        {/* Khu vực này chỉ chứa cấu hình; thao tác sinh audio nằm cùng phần kết quả. */}
        <div className={styles.controlGrid}>
          {/* Chọn cấu hình giọng đọc */}
          <div>
            <label className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 600, display: 'block', marginBottom: '6px' }}>
              Profile giọng
            </label>
            <select
              className="select font-mono"
              value={selectedProfileName}
              onChange={handleProfileChange}
              disabled={isAutomating}
              style={{ height: '34px' }}
            >
              {profileList.map(([name, prof]) => (
                <option key={name} value={name}>
                  {name} ({prof.InputValue1 || 'Spk1'}: {prof.Voice1 || 'Voice1'} | {prof.InputValue2 || 'Spk2'}: {prof.Voice2 || 'Voice2'})
                </option>
              ))}
              {profileList.length === 0 && (
                <option value="">Chưa có profile nào - Hãy đồng bộ ở bước 1</option>
              )}
            </select>
          </div>

          {/* Lựa chọn số luồng song song Worker Pool */}
          <div>
            <label className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 600, display: 'block', marginBottom: '6px' }}>
              Số luồng
            </label>
            <select
              className="select font-mono"
              value={concurrency}
              onChange={handleConcurrencyChange}
              disabled={isAutomating}
              style={{ height: '34px' }}
              title="Số luồng song song qua Worker Pool"
            >
              <option value={1}>1 luồng</option>
              <option value={2}>2 luồng</option>
              <option value={3}>3 luồng</option>
            </select>
          </div>
        </div>
          </div>
        )}
      </div>
      , audioControlsHost)}

      {/* 3. Phân bổ 2 Cột: Bảng Chunk Queue & Google AI Studio Browser */}
      <div className={styles.workspace}>
        {/* Cột Trái: Danh Sách Chunks & Trạng Thái Chi Tiết */}
        <div className={styles.leftColumn}>
          <div
            ref={setAudioControlsHost}
            className={styles.controlsHost}
          />

          <ChunkPreparationSection
            onChunksChanged={handleChunksChanged}
            projectScript={projectScript}
            projectScriptPath={projectScriptPath}
            projectScriptStatus={projectScriptStatus}
          />

          <div
            className={styles.controls}
          >
            <button
              type="button"
              className={styles.sectionToggle}
              onClick={handleToggleChunkProgress}
              aria-expanded={isChunkProgressOpen}
            >
              <span className={styles.sectionToggleMain}>
                {isChunkProgressOpen ? (
                  <ChevronDown size={15} strokeWidth={2} />
                ) : (
                  <ChevronRight size={15} strokeWidth={2} />
                )}
                <Layers size={16} strokeWidth={1.8} />
                <strong>Kết quả chia & tiến độ Audio</strong>
              </span>
              <span className={styles.sectionSummary}>
                {completedCount}/{chunks.length} Xong
              </span>
            </button>

            {isChunkProgressOpen && (
              <div className={styles.chunkResultsBody}>
                <div className={styles.chunkList}>
                  {chunks.map((chunk) => {
                const completed = completedResults[chunk.sequence];
                const st = chunkStatuses[chunk.sequence];
                const isBusy = st?.status === 'rendering';
                const isQueued = st?.status === 'queued';
                const isError = st?.status === 'error';
                const isPlayingThis = previewingChunkSeq === chunk.sequence;

                return (
                  <div
                    key={chunk.sequence}
                    style={{
                      background: completed
                        ? 'var(--color-surface-control)'
                        : isBusy
                        ? 'var(--color-surface-control-active)'
                        : 'var(--color-canvas)',
                      border: isBusy
                        ? '1px solid var(--color-accent)'
                        : completed
                        ? '1px solid var(--color-border)'
                        : '1px solid var(--color-border-subtle)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '10px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <div className="flex-between">
                      <div className="flex-row gap-2">
                        <span className="font-tabular font-mono text-xs" style={{ fontWeight: 700 }}>
                          #{chunk.sequence} [{chunk.speaker || 'Voice'}]
                        </span>
                        <span className="text-muted font-tabular font-mono text-xs">
                          {chunk.charCount} ký tự
                        </span>
                      </div>

                      {/* Trạng thái chunk */}
                      {completed ? (
                        <span className="badge badge-success font-tabular font-mono">
                          <CheckCircle2 size={11} strokeWidth={2} /> Đã xong
                        </span>
                      ) : isBusy ? (
                        <span className="badge badge-accent font-mono state-pulse">
                          Đang sinh audio...
                        </span>
                      ) : isQueued ? (
                        <span className="badge badge-warning font-mono">
                          Đang chờ...
                        </span>
                      ) : isError ? (
                        <div className="flex-row gap-1">
                          <span className="badge badge-danger font-mono" title={st?.error}>
                            <AlertTriangle size={11} strokeWidth={2} /> Lỗi
                          </span>
                          <Button
                            variant="secondary"
                            data-chunk-sequence={chunk.sequence}
                            onClick={handleRunSingleChunkClick}
                            disabled={
                              isAutomating || !canGenerateAudio
                            }
                            icon={<RotateCcw size={10} strokeWidth={1.8} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title={
                              projectScriptStatus !== 'ready'
                                ? 'File kịch bản chưa sẵn sàng'
                                : 'Thử tạo một bản audio mới cho đoạn này'
                            }
                          >
                            Thử lại
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="primary"
                          data-chunk-sequence={chunk.sequence}
                          onClick={handleRunSingleChunkClick}
                          disabled={
                            isAutomating || !canGenerateAudio
                          }
                          icon={<Cpu size={11} strokeWidth={2} />}
                          style={{ height: '24px', fontSize: '11px', padding: '0 8px' }}
                          title={
                            projectScriptStatus !== 'ready'
                              ? 'File kịch bản chưa sẵn sàng'
                              : 'Tạo bản audio đầu tiên cho riêng đoạn này trên Google AI Studio'
                          }
                        >
                          Tạo Audio
                        </Button>
                      )}
                    </div>

                    <div
                      className="text-muted font-mono text-xs"
                      style={{
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={chunk.text}
                    >
                      {chunk.text}
                    </div>

                    {/* Metadata & Actions khi Chunk đã hoàn tất */}
                    {completed && (
                      <div
                        className="flex-between font-mono"
                        style={{
                          marginTop: '2px',
                          paddingTop: '4px',
                          borderTop: '1px dashed var(--color-border)',
                        }}
                      >
                        <div className="text-muted font-tabular text-xs">
                          {completed.durationFormatted || 'N/A'} • {completed.sizeFormatted || ''}
                        </div>
                        <div className="flex-row gap-1">
                          <Button
                            variant="secondary"
                            data-chunk-sequence={chunk.sequence}
                            onClick={handleTogglePlayChunkClick}
                            icon={isPlayingThis ? <Square size={10} strokeWidth={2} /> : <Volume2 size={10} strokeWidth={2} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title="Nghe thử audio chunk này"
                          >
                            {isPlayingThis ? 'Dừng' : 'Nghe'}
                          </Button>
                          <Button
                            variant="secondary"
                            data-chunk-sequence={chunk.sequence}
                            onClick={handleCopyChunkBase64Click}
                            icon={<Copy size={10} strokeWidth={1.8} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title="Sao chép Base64 vào Clipboard"
                          >
                            Base64
                          </Button>
                          <Button
                            variant="secondary"
                            data-chunk-sequence={chunk.sequence}
                            onClick={handleRunSingleChunkClick}
                            disabled={
                              isBusy ||
                              isAutomating ||
                              !canGenerateAudio
                            }
                            icon={<RotateCcw size={10} strokeWidth={1.8} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title={
                              projectScriptStatus !== 'ready'
                                ? 'File kịch bản chưa sẵn sàng'
                                : 'Tạo thêm một file audio mới, không ghi đè bản hiện tại'
                            }
                          >
                            Tạo bản mới
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

                  {chunks.length === 0 && (
                    <div className={styles.chunkEmptyState}>
                      Chưa có đoạn nào. Mở phần Chuẩn bị kịch bản phía trên
                      để chia nội dung.
                    </div>
                  )}
                </div>

                <div
                  style={{
                    marginTop: '10px',
                    paddingTop: '10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    borderTop: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div>
                    <div
                      className="flex-between font-mono text-xs"
                      style={{ marginBottom: '6px' }}
                    >
                      <span className="text-muted">
                        {projectScriptStatus !== 'ready'
                          ? 'File kịch bản chưa sẵn sàng, chức năng tạo audio đang bị khóa'
                          : isAutomating
                            ? progressPayload?.message ||
                              'Đang thực thi Playwright...'
                            : completedCount > 0
                              ? `Hoàn tất ${completedCount}/${chunks.length} đoạn (${percentage}%)`
                              : 'Sẵn sàng tạo audio'}
                      </span>
                      <span
                        className="font-tabular text-accent"
                        style={{ fontWeight: 600 }}
                      >
                        {percentage}%
                      </span>
                    </div>
                    <div className="trace-bar-bg" style={{ height: '8px' }}>
                      <div
                        className={`trace-bar-fill ${
                          completedCount === chunks.length &&
                          chunks.length > 0
                            ? 'is-success'
                            : ''
                        }`}
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                  </div>

                  <div
                    className="flex-row gap-2"
                    style={{
                      justifyContent: 'flex-end',
                      flexWrap: 'wrap',
                    }}
                  >
                    {isAutomating ? (
                      <Button
                        variant="danger"
                        onClick={handleStopAutomation}
                        icon={<Square size={14} strokeWidth={2} />}
                        style={{ height: '34px' }}
                      >
                        Dừng
                      </Button>
                    ) : (
                      <>
                        {pendingChunks.length > 0 && (
                          <Button
                            variant="primary"
                            onClick={handleContinueAutomation}
                            disabled={!canGenerateAudio}
                            icon={<Play size={14} strokeWidth={2} />}
                            style={{
                              height: '34px',
                              whiteSpace: 'nowrap',
                            }}
                            title={
                              projectScriptStatus !== 'ready'
                                ? 'File kịch bản chưa sẵn sàng'
                                : completedCount > 0
                                  ? 'Tạo audio cho các đoạn chưa hoàn thành'
                                  : 'Tạo audio cho toàn bộ các đoạn'
                            }
                          >
                            {completedCount > 0
                              ? `Tạo ${pendingChunks.length} đoạn còn lại`
                              : `Tạo Audio (${chunks.length})`}
                          </Button>
                        )}

                        <Button
                          variant={
                            pendingChunks.length > 0
                              ? 'secondary'
                              : 'primary'
                          }
                          onClick={handleRestartAutomation}
                          disabled={!canGenerateAudio}
                          icon={<RotateCcw size={14} strokeWidth={1.8} />}
                          style={{
                            height: '34px',
                            whiteSpace: 'nowrap',
                          }}
                          title={
                            projectScriptStatus !== 'ready'
                              ? 'File kịch bản chưa sẵn sàng'
                              : 'Tạo một thư mục chunk mới và sinh lại toàn bộ các đoạn'
                          }
                        >
                          Tạo chunk mới ({chunks.length})
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Audio Preview Player mini */}
          {previewingAudioUrl && (
            <div className="surface-card flex-between" style={{ padding: '10px 14px', marginBottom: '14px' }}>
              <div className="flex-row gap-2 font-mono text-xs">
                <Volume2 size={14} className="text-accent" strokeWidth={2} />
                <span>Đang nghe: <strong>Đoạn #{previewingChunkSeq}</strong></span>
              </div>
              <audio
                controls
                autoPlay
                src={previewingAudioUrl}
                style={{ height: '28px', maxWidth: '240px' }}
                onEnded={handlePreviewEnded}
              />
            </div>
          )}

          {/* Activity Logs Console */}
          <div className={`surface-card ${styles.logPanel}`}>
            <div className="card-header" style={{ marginBottom: '8px' }}>
              <div className="card-title text-xs font-mono">Nhật Ký Tác Vụ</div>
              <div className="flex-row gap-1">
                <Button
                  variant="secondary"
                  onClick={handleCopyActivityLog}
                  icon={<Copy size={11} strokeWidth={1.8} />}
                  style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                  title="Sao chép toàn bộ nhật ký tác vụ vào Clipboard"
                >
                  Copy Log
                </Button>
                <span className="badge badge-accent font-mono" style={{ fontSize: '9px' }}>Playwright CDP</span>
              </div>
            </div>

            <div
              className="font-mono text-muted text-xs"
              style={{
                height: '180px',
                overflowY: 'auto',
                background: 'var(--color-canvas)',
                borderRadius: 'var(--radius-sm)',
                padding: '8px 10px',
                lineHeight: '1.6',
                display: 'flex',
                flexDirection: 'column-reverse',
                border: '1px solid var(--color-border)',
              }}
            >
              {activityLogs.map((log, i) => (
                <div key={i} style={{ wordBreak: 'break-all' }}>
                  {log}
                </div>
              ))}
              {activityLogs.length === 0 && (
                <div>Chưa có hoạt động nào được ghi nhận.</div>
              )}
            </div>
          </div>
        </div>

        <div
          className={styles.paneResizer}
          role="separator"
          tabIndex={0}
          aria-label="Điều chỉnh độ rộng bảng điều khiển và Worker Browser"
          aria-orientation="vertical"
          aria-valuemin={30}
          aria-valuemax={70}
          aria-valuenow={Math.round(leftPanePercent)}
          title="Kéo để thay đổi độ rộng, nhấp đúp để đặt lại 50/50"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerEnd}
          onPointerCancel={handleResizePointerEnd}
          onLostPointerCapture={handleResizePointerEnd}
          onDoubleClick={handleResetPaneRatio}
          onKeyDown={handleResizeKeyDown}
        >
          <span className={styles.paneResizerGrip} />
        </div>

        {/* Cột Phải: WebContentsView nhúng Google AI Studio */}
        <div className={styles.browserColumn}>
          <StudioBrowserHost concurrency={concurrency} />
        </div>
      </div>

      {/* Toast thông báo nhanh */}
      {toastMessage && (
        <div className="toast font-mono">
          {toastMessage}
        </div>
      )}

    </div>
  );
};
