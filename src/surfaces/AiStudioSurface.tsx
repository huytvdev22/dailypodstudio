import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Play,
  Square,
  RotateCcw,
  Copy,
  Download,
  Volume2,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Layers,
  FolderOpen,
  FileAudio
} from 'lucide-react';
import {
  ChunkItem,
  SpeechProfilesData,
  AiStudioProgressPayload,
  ChunkRenderResult,
  SingleChunkProgressPayload,
} from '../types';
import { Button } from '../components/Button';
import { StudioBrowserHost } from '../components/StudioBrowserHost';
import { Base64ToWavModal } from '../components/Base64ToWavModal';

export interface AiStudioSurfaceProps {
  profiles: SpeechProfilesData | null;
  onProceedToCapCut?: () => void;
}

export const AiStudioSurface: React.FC<AiStudioSurfaceProps> = ({
  profiles,
  onProceedToCapCut,
}) => {
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [episodeName, setEpisodeName] = useState<string>(() => {
    const saved = localStorage.getItem('current_episode_name');
    if (saved && saved.trim()) return saved.trim();
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const newName = `podcast_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
    localStorage.setItem('current_episode_name', newName);
    return newName;
  });

  useEffect(() => {
    if (episodeName) localStorage.setItem('current_episode_name', episodeName);
  }, [episodeName]);

  const [selectedProfileName, setSelectedProfileName] = useState<string>('');
  const [isAutomating, setIsAutomating] = useState<boolean>(false);
  const [progressPayload, setProgressPayload] = useState<AiStudioProgressPayload | null>(null);
  const [completedResults, setCompletedResults] = useState<Record<number, ChunkRenderResult>>({});
  const [chunkStatuses, setChunkStatuses] = useState<Record<number, SingleChunkProgressPayload>>({});
  const [concurrency, setConcurrency] = useState<number>(2);
  const [activityLogs, setActivityLogs] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Tiện ích Base64 -> WAV Modal & Audio Preview
  const [isBase64ModalOpen, setIsBase64ModalOpen] = useState<boolean>(false);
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

  // Nạp chunks và profile mặc định khi mount
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    api.getChunks().then((saved) => {
      if (saved && saved.length > 0) {
        setChunks(saved);
      }
    });

    api.getChunkStatuses().then((savedStatuses) => {
      if (savedStatuses) {
        setChunkStatuses(savedStatuses);
        const map: Record<number, ChunkRenderResult> = {};
        for (const [seq, st] of Object.entries(savedStatuses)) {
          if (st.status === 'completed' && st.result) {
            map[Number(seq)] = st.result;
          }
        }
        setCompletedResults(map);
      }
    });
  }, []);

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

  const handleRunSingleChunk = async (chunk: ChunkItem) => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (!selectedProfileName || !activeProfile) {
      showToast('Vui lòng chọn Profile giọng trước');
      return;
    }

    try {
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
        episodeId: episodeName,
      });
      showToast(`Đã gửi yêu cầu xử lý âm thanh cho đoạn #${chunk.sequence}`);
    } catch (err: any) {
      showToast(`Lỗi: ${err.message}`);
    }
  };

  const handleStartAutomation = async (forceRerunAll: boolean = false) => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (chunks.length === 0) {
      showToast('Chưa có danh sách kịch bản chunks.');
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
        episodeId: episodeName,
        concurrency,
      });
    } catch (err: any) {
      setIsAutomating(false);
      showToast(`Lỗi: ${err.message}`);
    }
  };

  const handleStopAutomation = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;

    try {
      addLog('[Dừng khẩn cấp] Đang ngắt kết nối Playwright...');
      await api.stopAiStudioBatch();
      showToast('Đã gửi yêu cầu dừng.');
    } catch (err: any) {
      showToast(`Lỗi dừng: ${err.message}`);
    }
  };

  const handleOpenEpisodeFolder = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      await api.openPath();
    } catch (err: any) {
      showToast(`Lỗi mở thư mục: ${err.message}`);
    }
  };

  const handleTogglePlayChunk = async (result: ChunkRenderResult) => {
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
  };

  const handleCopyChunkBase64 = async (result: ChunkRenderResult) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const dataUrl = await api.getAudioDataUrl(result.chunkFilePath);
      navigator.clipboard.writeText(dataUrl);
      showToast(`Đã sao chép Base64 audio của Đoạn #${result.sequence}!`);
    } catch (err: any) {
      showToast(`Lỗi đọc base64: ${err.message}`);
    }
  };

  const handleDownloadChunkWav = async (result: ChunkRenderResult) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const res = await api.saveWavDialog({
        sourcePath: result.chunkFilePath,
        defaultName: result.chunkFileName,
      });
      if (res?.success) {
        showToast(`Đã lưu file WAV: ${result.chunkFileName}`);
      }
    } catch (err: any) {
      showToast(`Lỗi lưu file: ${err.message}`);
    }
  };

  const completedCount = Object.keys(completedResults).length;
  const percentage = chunks.length > 0 ? Math.round((completedCount / chunks.length) * 100) : 0;

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Cpu size={20} strokeWidth={2} className="text-accent" />
            <span>Trạm 3: Sinh Audio AI Studio</span>
          </h1>
          <p className="surface-subtitle">
            Tự động hóa hoàn toàn Google AI Studio qua Playwright CDP Worker Pool. Xử lý đa tab song song.
          </p>
        </div>
        <div className="flex-row gap-2">
          <Button
            variant="secondary"
            onClick={() => setIsBase64ModalOpen(true)}
            icon={<FileAudio size={14} strokeWidth={1.8} />}
          >
            Chuyển đổi Base64 Audio
          </Button>
          <Button
            variant="secondary"
            onClick={handleOpenEpisodeFolder}
            icon={<FolderOpen size={14} strokeWidth={1.8} />}
          >
            Mở Thư Mục Tập
          </Button>
          {onProceedToCapCut && (
            <Button
              variant="secondary"
              onClick={onProceedToCapCut}
              disabled={completedCount === 0}
              icon={<ArrowRight size={14} strokeWidth={2} />}
            >
              Chuyển sang Trạm 4: CapCut ({completedCount} files)
            </Button>
          )}
        </div>
      </div>

      {/* 2. Top Automation Bar */}
      <div className="surface-card">
        <div className="card-header">
          <div className="flex-row gap-2">
            <span className={`state-dot ${isAutomating ? 'is-busy' : completedCount > 0 ? 'is-ready' : ''}`} />
            <div className="card-title">Bảng Điều Khiển Tác Vụ Sinh Âm Thanh Hàng Loạt</div>
          </div>
          <div className="flex-row gap-2">
            <span className="badge badge-accent font-tabular font-mono">{chunks.length} Chunks</span>
            {completedCount > 0 && (
              <span className="badge badge-success font-tabular font-mono">Đã xong {completedCount}/{chunks.length}</span>
            )}
          </div>
        </div>

        {/* Cấu hình Batch: Profile giọng + Tên tập + Số luồng + Nút Run */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr 140px auto',
            gap: '12px',
            alignItems: 'end',
            marginBottom: '16px',
          }}
        >
          {/* Chọn cấu hình giọng đọc */}
          <div>
            <label className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 600, display: 'block', marginBottom: '6px' }}>
              Cấu hình giọng đọc
            </label>
            <select
              className="select font-mono"
              value={selectedProfileName}
              onChange={(e) => setSelectedProfileName(e.target.value)}
              disabled={isAutomating}
              style={{ height: '34px' }}
            >
              {profileList.map(([name, prof]) => (
                <option key={name} value={name}>
                  {name} ({prof.InputValue1 || 'Spk1'}: {prof.Voice1 || 'Voice1'} | {prof.InputValue2 || 'Spk2'}: {prof.Voice2 || 'Voice2'})
                </option>
              ))}
              {profileList.length === 0 && (
                <option value="">Chưa có profile nào - Hãy đồng bộ ở Trạm 1</option>
              )}
            </select>
          </div>

          {/* Đặt tên thư mục tập podcast */}
          <div>
            <label className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 600, display: 'block', marginBottom: '6px' }}>
              Mã / Tên tập Podcast
            </label>
            <input
              type="text"
              className="input font-mono"
              value={episodeName}
              onChange={(e) => setEpisodeName(e.target.value)}
              disabled={isAutomating}
              placeholder="VD: ep_001_haidilao"
              style={{ height: '34px' }}
            />
          </div>

          {/* Lựa chọn số luồng song song Worker Pool */}
          <div>
            <label className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 600, display: 'block', marginBottom: '6px' }}>
              Luồng xử lý
            </label>
            <select
              className="select font-mono"
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              disabled={isAutomating}
              style={{ height: '34px' }}
              title="Số luồng song song qua Worker Pool"
            >
              <option value={1}>1 luồng</option>
              <option value={2}>2 luồng</option>
              <option value={3}>3 luồng</option>
            </select>
          </div>

          {/* Nút bấm Bắt đầu / Dừng khẩn cấp / Tiếp tục */}
          <div>
            {isAutomating ? (
              <Button 
                variant="danger" 
                onClick={handleStopAutomation} 
                icon={<Square size={14} strokeWidth={2} />}
                style={{ height: '34px' }}
              >
                Dừng Khẩn Cấp
              </Button>
            ) : completedCount > 0 && pendingChunks.length > 0 ? (
              <div className="flex-row gap-2">
                <Button
                  variant="primary"
                  onClick={() => handleStartAutomation(false)}
                  disabled={chunks.length === 0 || !activeProfile}
                  icon={<Play size={14} strokeWidth={2} />}
                  style={{ height: '34px', whiteSpace: 'nowrap' }}
                  title="Chạy tiếp các đoạn kịch bản chưa hoàn thành"
                >
                  Chạy Tiếp ({pendingChunks.length} Chunks)
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => handleStartAutomation(true)}
                  disabled={chunks.length === 0 || !activeProfile}
                  icon={<RotateCcw size={14} strokeWidth={1.8} />}
                  style={{ height: '34px', fontSize: '11px', whiteSpace: 'nowrap' }}
                  title="Xoá kết quả cũ và chạy lại toàn bộ từ đầu"
                >
                  Chạy Lại Tất Cả
                </Button>
              </div>
            ) : completedCount === chunks.length && chunks.length > 0 ? (
              <Button
                variant="primary"
                onClick={() => handleStartAutomation(true)}
                disabled={chunks.length === 0 || !activeProfile}
                icon={<RotateCcw size={14} strokeWidth={2} />}
                style={{ height: '34px' }}
                title="Tất cả đã xong. Bấm để chạy lại toàn bộ từ đầu."
              >
                Chạy Lại Toàn Bộ ({chunks.length} Chunks)
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => handleStartAutomation(false)}
                disabled={chunks.length === 0 || !activeProfile}
                icon={<Play size={14} strokeWidth={2} />}
                style={{ height: '34px' }}
              >
                Bắt Đầu Tự Động Hoá ({chunks.length} Chunks)
              </Button>
            )}
          </div>
        </div>

        {/* Thanh Tiến Độ Hoàn Thành (Progress Bar) */}
        <div>
          <div className="flex-between font-mono text-xs" style={{ marginBottom: '6px' }}>
            <span className="text-muted">
              {isAutomating
                ? progressPayload?.message || 'Đang thực thi Playwright...'
                : completedCount > 0
                ? `Hoàn tất ${completedCount}/${chunks.length} chunks (${percentage}%)`
                : 'Sẵn sàng khởi chạy'}
            </span>
            <span className="font-tabular text-accent" style={{ fontWeight: 600 }}>{percentage}%</span>
          </div>
          <div className="trace-bar-bg" style={{ height: '8px' }}>
            <div
              className={`trace-bar-fill ${completedCount === chunks.length && chunks.length > 0 ? 'is-success' : ''}`}
              style={{ width: `${percentage}%` }}
            />
          </div>
        </div>
      </div>

      {/* 3. Phân bổ 2 Cột: Bảng Chunk Queue & Google AI Studio Browser */}
      <div style={{ display: 'grid', gridTemplateColumns: '460px 1fr', gap: '16px', alignItems: 'start' }}>
        {/* Cột Trái: Danh Sách Chunks & Trạng Thái Chi Tiết */}
        <div>
          <div className="surface-card">
            <div className="card-header">
              <div className="card-title flex-row gap-2">
                <Layers size={16} strokeWidth={1.8} />
                <span>Tiến Độ Từng Đoạn</span>
              </div>
              <span className="badge badge-neutral font-tabular font-mono">
                {completedCount}/{chunks.length} Xong
              </span>
            </div>

            <div
              style={{
                maxHeight: '440px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                paddingRight: '4px',
              }}
            >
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
                            onClick={() => handleRunSingleChunk(chunk)}
                            disabled={isAutomating}
                            icon={<RotateCcw size={10} strokeWidth={1.8} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title="Thử chạy lại đoạn này"
                          >
                            Thử lại
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="primary"
                          onClick={() => handleRunSingleChunk(chunk)}
                          disabled={isAutomating}
                          icon={<Cpu size={11} strokeWidth={2} />}
                          style={{ height: '24px', fontSize: '11px', padding: '0 8px' }}
                          title="Chạy chủ động tạo voice cho riêng đoạn này trên Google AI Studio"
                        >
                          Tạo Voice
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
                            onClick={() => handleTogglePlayChunk(completed)}
                            icon={isPlayingThis ? <Square size={10} strokeWidth={2} /> : <Volume2 size={10} strokeWidth={2} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title="Nghe thử audio chunk này"
                          >
                            {isPlayingThis ? 'Dừng' : 'Nghe'}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => handleCopyChunkBase64(completed)}
                            icon={<Copy size={10} strokeWidth={1.8} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title="Sao chép Base64 vào Clipboard"
                          >
                            Base64
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => handleDownloadChunkWav(completed)}
                            icon={<Download size={10} strokeWidth={1.8} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title="Tải riêng file WAV này về máy"
                          >
                            Tải
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => handleRunSingleChunk(chunk)}
                            disabled={isBusy || isAutomating}
                            icon={<RotateCcw size={10} strokeWidth={1.8} />}
                            style={{ height: '22px', fontSize: '10px', padding: '0 6px' }}
                            title="Tạo lại riêng đoạn này trên AI Studio"
                          >
                            Tạo lại
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {chunks.length === 0 && (
                <div className="text-muted text-center" style={{ padding: '30px 0' }}>
                  Chưa có kịch bản chunks nào. Hãy qua Trạm 2: Chia câu (Chunker) trước.
                </div>
              )}
            </div>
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
                onEnded={() => {
                  setPreviewingChunkSeq(null);
                  setPreviewingAudioUrl(null);
                }}
              />
            </div>
          )}

          {/* Activity Logs Console */}
          <div className="surface-card" style={{ padding: '14px' }}>
            <div className="card-header" style={{ marginBottom: '8px' }}>
              <div className="card-title text-xs font-mono">Nhật Ký Tác Vụ</div>
              <div className="flex-row gap-1">
                <Button
                  variant="secondary"
                  onClick={() => {
                    const text = activityLogs.slice().reverse().join('\n');
                    navigator.clipboard.writeText(text);
                    showToast('Đã copy toàn bộ Nhật ký vào Clipboard!');
                  }}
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

        {/* Cột Phải: WebContentsView nhúng Google AI Studio */}
        <div>
          <StudioBrowserHost concurrency={concurrency} />
        </div>
      </div>

      {/* Toast thông báo nhanh */}
      {toastMessage && (
        <div className="toast font-mono">
          {toastMessage}
        </div>
      )}

      {/* Tiện ích độc lập Base64 -> WAV */}
      <Base64ToWavModal
        isOpen={isBase64ModalOpen}
        onClose={() => setIsBase64ModalOpen(false)}
        onDownloaded={(savedPath) => showToast(`Đã tải file WAV thành công: ${savedPath}`)}
      />
    </div>
  );
};
