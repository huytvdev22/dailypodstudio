import React, { useState, useEffect } from 'react';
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
  const [selectedProfileName, setSelectedProfileName] = useState<string>('');
  const [episodeName, setEpisodeName] = useState<string>(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `podcast_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  });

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
        addLog(`Đã nạp ${saved.length} chunks sẵn sàng từ Trạm 2.`);
      } else {
        setChunks([]);
      }
    });

    if (profiles && profiles.profiles) {
      const names = Object.keys(profiles.profiles);
      if (names.length > 0) {
        setSelectedProfileName(profiles.activeProfileName || names[0]);
      }
    }

    api.getChunkStatuses().then((statuses) => {
      if (statuses) {
        setChunkStatuses(statuses);
        const completed: Record<number, ChunkRenderResult> = {};
        for (const [seq, data] of Object.entries(statuses)) {
          if (data.status === 'completed' && data.result) {
            completed[Number(seq)] = data.result;
          }
        }
        setCompletedResults(completed);
      }
    });

    // Đăng ký nhận sự kiện tiến trình từ Main Process
    const unsubscribeProgress = api.onAiStudioProgress((payload) => {
      setProgressPayload(payload);
      addLog(payload.message);

      if (payload.status === 'chunk-completed' && payload.result) {
        setCompletedResults((prev) => ({
          ...prev,
          [payload.result!.sequence]: payload.result!,
        }));
      } else if (payload.status === 'all-completed') {
        setIsAutomating(false);
        showToast('🎉 Đã hoàn thành sinh Audio cho toàn bộ kịch bản!');
      } else if (payload.status === 'aborted') {
        setIsAutomating(false);
        showToast('⏹ Đã dừng tiến trình sinh audio.');
      } else if (payload.status === 'error') {
        setIsAutomating(false);
        showToast(`❌ Lỗi: ${payload.error || 'Thất bại'}`);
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

  // Danh sách profile giọng đọc có sẵn
  const profileList = Object.entries(profiles?.profiles || {});
  const activeProfile = selectedProfileName && profiles?.profiles ? profiles.profiles[selectedProfileName] : null;

  // Lọc các chunks chưa hoàn thành
  const pendingChunks = chunks.filter((c) => !completedResults[c.sequence]);

  // Chạy chủ động 1 đoạn lẻ
  const handleRunSingleChunk = async (chunk: ChunkItem) => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (!activeProfile) {
      showToast('⚠️ Vui lòng chọn một Cấu hình giọng đọc AI Studio trước.');
      return;
    }

    const currentStatus = chunkStatuses[chunk.sequence]?.status;
    if (currentStatus === 'rendering' || currentStatus === 'queued') {
      showToast(`Đoạn #${chunk.sequence} đang được xử lý trong hàng đợi.`);
      return;
    }

    // Đánh dấu queued và dọn kết quả cũ để cập nhật UI
    setChunkStatuses((prev) => ({
      ...prev,
      [chunk.sequence]: { sequence: chunk.sequence, status: 'queued', message: 'Đã xếp vào hàng đợi...' },
    }));
    setCompletedResults((prev) => {
      const next = { ...prev };
      delete next[chunk.sequence];
      return next;
    });

    addLog(`🎙️ Đang gửi yêu cầu tạo voice cho Đoạn #${chunk.sequence} [${chunk.speaker}]...`);
    showToast(`Đã đưa Đoạn #${chunk.sequence} vào hàng đợi sinh audio!`);

    try {
      await api.generateSingleChunkAudio({
        chunk,
        profile: activeProfile,
        episodeId: episodeName.trim() || 'default_episode',
      });
    } catch (err: any) {
      showToast(`❌ Lỗi gửi Đoạn #${chunk.sequence}: ${err.message}`);
      setChunkStatuses((prev) => ({
        ...prev,
        [chunk.sequence]: { sequence: chunk.sequence, status: 'error', error: err.message },
      }));
    }
  };

  // Bắt đầu chạy Batch Automation (Thông minh: Chạy tiếp pendingChunks hoặc chạy lại toàn bộ nếu forceAll)
  const handleStartAutomation = async (forceAll = false) => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (chunks.length === 0) {
      showToast('⚠️ Chưa có chunks kịch bản nào. Hãy phân tách ở Trạm 2 trước!');
      return;
    }

    if (!activeProfile) {
      showToast('⚠️ Vui lòng chọn một Cấu hình giọng đọc AI Studio');
      return;
    }

    const chunksToRun = forceAll || pendingChunks.length === 0 ? chunks : pendingChunks;

    if (chunksToRun.length === 0) {
      showToast('🎉 Toàn bộ các đoạn đã được sinh Audio xong!');
      return;
    }

    setIsAutomating(true);
    if (forceAll) {
      setCompletedResults({});
      setChunkStatuses({});
      await api.clearChunkStatuses();
    }

    addLog(`🚀 Đang chuẩn bị tự động hoá ${chunksToRun.length} chunks (${concurrency} luồng)... Bắt đầu sau 2 giây...`);
    showToast(`⏳ Đang khởi động quy trình tự động hoá sau 2 giây...`);

    // Delay 2 giây theo yêu cầu để UI ổn định và chuẩn bị tiến trình
    await new Promise((r) => setTimeout(r, 2000));

    try {
      await api.startAiStudioBatch({
        chunks: chunksToRun,
        profile: activeProfile,
        episodeId: episodeName.trim() || 'default_episode',
        concurrency,
      });
    } catch (err: any) {
      setIsAutomating(false);
      addLog(`❌ Lỗi batch: ${err.message}`);
      showToast(`❌ Lỗi batch: ${err.message}`);
    }
  };


  // Dừng khẩn cấp
  const handleStopAutomation = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    addLog('⏹ Đang gửi lệnh dừng khẩn cấp tới Playwright...');
    await api.stopAiStudioBatch();
  };

  // Tải file WAV của chunk riêng lẻ qua hộp thoại hệ thống macOS
  const handleDownloadChunkWav = async (result: ChunkRenderResult) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const res = await api.saveWavDialog({
        sourcePath: result.chunkFilePath,
        defaultName: result.chunkFileName,
      });
      if (res.success) {
        showToast(`⬇️ Đã lưu file: ${result.chunkFileName}`);
      }
    } catch (err: any) {
      showToast(`❌ Lỗi tải WAV: ${err.message}`);
    }
  };

  // Bật/tắt nghe thử âm thanh của chunk
  const handleTogglePlayChunk = async (result: ChunkRenderResult) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    if (previewingChunkSeq === result.sequence) {
      setPreviewingChunkSeq(null);
      setPreviewingAudioUrl(null);
      return;
    }
    try {
      const url = await api.getAudioDataUrl(result.chunkFilePath);
      setPreviewingAudioUrl(url);
      setPreviewingChunkSeq(result.sequence);
    } catch (err: any) {
      showToast(`❌ Không thể phát audio: ${err.message}`);
    }
  };

  // Sao chép chuỗi Base64 (data:audio/wav;base64,...) của Chunk vào Clipboard
  const handleCopyChunkBase64 = async (result: ChunkRenderResult) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const dataUrl = await api.getAudioDataUrl(result.chunkFilePath);
      await navigator.clipboard.writeText(dataUrl);
      showToast(`📋 Đã copy Base64 của Đoạn #${result.sequence} vào Clipboard!`);
    } catch (err: any) {
      showToast(`❌ Lỗi copy Base64: ${err.message}`);
    }
  };


  const completedCount = Object.keys(completedResults).length;
  const percentage = chunks.length > 0 ? Math.round((completedCount / chunks.length) * 100) : 0;

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 3: Sinh Audio AI Studio (Playwright Automation)</h1>
          <p className="surface-subtitle">
            Tự động hoá 100% bằng Playwright-Core kết nối qua CDP. Tự nạp prompt, chọn giọng và bắt file .wav vào máy.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className="button button-secondary"
            onClick={() => setIsBase64ModalOpen(true)}
            title="Mở công cụ chuyển đổi nhanh Base64 / File HTML sang WAV"
          >
            🔄 Base64 ➔ WAV
          </button>
          <button
            className="button button-ghost"
            onClick={async () => {
              await window.podcastStudioApi?.clearChunkStatuses();
              setCompletedResults({});
              showToast('🗑 Đã xóa sạch trạng thái các kết quả chunk!');
            }}
            title="Xóa trạng thái hoàn tất của các chunks"
          >
            🗑 Xoá Kết Quả
          </button>
          <button
            className="button button-secondary"
            onClick={() => window.podcastStudioApi?.openPath()}
            title="Mở thư mục lưu file WAV trên máy tính"
          >
            📁 Mở Thư Mục Audio
          </button>

          {onProceedToCapCut && (
            <Button
              variant="secondary"
              onClick={onProceedToCapCut}
              disabled={completedCount === 0}
            >
              👉 Chuyển sang Trạm 4: CapCut ({completedCount} files)
            </Button>
          )}
        </div>
      </div>


      {/* 2. Top Automation Bar (Thanh điều khiển trung tâm) */}
      <div className="surface-card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className={`state-dot ${isAutomating ? 'is-busy' : completedCount > 0 ? 'is-ready' : ''}`} />
            <div className="card-title">Bảng Điều Khiển Tác Vụ Sinh Âm Thanh Hàng Loạt</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="badge badge-info">{chunks.length} Chunks</span>
            {completedCount > 0 && (
              <span className="badge badge-success">Đã xong {completedCount}/{chunks.length}</span>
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
            <label style={{ fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', display: 'block', marginBottom: '6px' }}>
              Cấu hình giọng đọc (Profile đã sync)
            </label>
            <select
              className="input"
              value={selectedProfileName}
              onChange={(e) => setSelectedProfileName(e.target.value)}
              disabled={isAutomating}
              style={{ height: '36px' }}
            >
              {profileList.map(([name, prof]) => (
                <option key={name} value={name}>
                  {name} ({prof.InputValue1 || 'Spk1'}: {prof.Voice1 || 'Voice1'} | {prof.InputValue2 || 'Spk2'}: {prof.Voice2 || 'Voice2'})
                </option>
              ))}
              {profileList.length === 0 && (
                <option value="">(Chưa có profile nào - Hãy đồng bộ ở Trạm 1)</option>
              )}
            </select>
          </div>

          {/* Đặt tên thư mục tập podcast */}
          <div>
            <label style={{ fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', display: 'block', marginBottom: '6px' }}>
              Mã / Tên tập Podcast (Thư mục lưu WAV)
            </label>
            <input
              type="text"
              className="input"
              value={episodeName}
              onChange={(e) => setEpisodeName(e.target.value)}
              disabled={isAutomating}
              placeholder="VD: ep_001_haidilao"
              style={{ height: '36px' }}
            />
          </div>

          {/* Lựa chọn số luồng song song Worker Pool */}
          <div>
            <label style={{ fontSize: '11px', fontWeight: 600, color: 'var(--color-text-secondary)', display: 'block', marginBottom: '6px' }}>
              Luồng xử lý (Workers)
            </label>
            <select
              className="input"
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              disabled={isAutomating}
              style={{ height: '36px' }}
              title="Số luồng song song qua Worker Pool"
            >
              <option value={1}>1 luồng (Tuần tự)</option>
              <option value={2}>2 luồng (Nhanh x2)</option>
              <option value={3}>3 luồng (Nhanh x3)</option>
            </select>
          </div>

          {/* Nút bấm Bắt đầu / Dừng khẩn cấp / Tiếp tục */}
          <div>
            {isAutomating ? (
              <Button variant="danger" onClick={handleStopAutomation} style={{ height: '36px' }}>
                ⏹ Dừng Khẩn Cấp
              </Button>
            ) : completedCount > 0 && pendingChunks.length > 0 ? (
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button
                  variant="primary"
                  onClick={() => handleStartAutomation(false)}
                  disabled={chunks.length === 0 || !activeProfile}
                  style={{ height: '36px', whiteSpace: 'nowrap' }}
                  title="Chạy tiếp các đoạn kịch bản chưa hoàn thành"
                >
                  ▶ Chạy Tiếp ({pendingChunks.length} Chunks)
                </Button>
                <button
                  className="button button-ghost"
                  onClick={() => handleStartAutomation(true)}
                  disabled={chunks.length === 0 || !activeProfile}
                  style={{ height: '36px', fontSize: '11px', whiteSpace: 'nowrap' }}
                  title="Xoá kết quả cũ và chạy lại toàn bộ từ đầu"
                >
                  🔄 Chạy Lại Tất Cả
                </button>
              </div>
            ) : completedCount === chunks.length && chunks.length > 0 ? (
              <Button
                variant="primary"
                onClick={() => handleStartAutomation(true)}
                disabled={chunks.length === 0 || !activeProfile}
                style={{ height: '36px' }}
                title="Tất cả đã xong. Bấm để chạy lại toàn bộ từ đầu."
              >
                🔄 Chạy Lại Toàn Bộ ({chunks.length} Chunks)
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => handleStartAutomation(false)}
                disabled={chunks.length === 0 || !activeProfile}
                style={{ height: '36px' }}
              >
                ▶ Bắt Đầu Tự Động Hoá ({chunks.length} Chunks)
              </Button>
            )}
          </div>
        </div>

        {/* Thanh Tiến Độ Hoàn Thành (Progress Bar) */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '6px' }}>
            <span style={{ color: 'var(--color-text-secondary)' }}>
              {isAutomating
                ? progressPayload?.message || 'Đang thực thi Playwright...'
                : completedCount > 0
                ? `Hoàn tất ${completedCount}/${chunks.length} chunks (${percentage}%)`
                : 'Sẵn sàng khởi chạy'}
            </span>
            <span style={{ fontWeight: 600, color: 'var(--blue-100)' }}>{percentage}%</span>
          </div>
          <div
            style={{
              width: '100%',
              height: '8px',
              borderRadius: 'var(--radius-round)',
              background: 'rgb(0 0 0 / 30%)',
              overflow: 'hidden',
              border: '1px solid var(--color-border)',
            }}
          >
            <div
              style={{
                width: `${percentage}%`,
                height: '100%',
                background: 'linear-gradient(90deg, var(--blue-300), var(--green-300))',
                transition: 'width 0.3s ease',
              }}
            />
          </div>
        </div>
      </div>

      {/* 3. Bố cục Chia đôi: Danh sách Chunks & Trình duyệt Google AI Studio */}
      <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: '16px', alignItems: 'start' }}>
        {/* Cột Trái: Danh sách Chunks & Nhật ký Trace */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Card danh sách chunks */}
          <div className="surface-card" style={{ marginBottom: 0 }}>
            <div className="card-header" style={{ marginBottom: '10px' }}>
              <div className="card-title" style={{ fontSize: '13px' }}>Danh sách Chunks Cần Chạy</div>
              <span className="badge badge-info">{chunks.length} câu thoại</span>
            </div>

            <div
              style={{
                maxHeight: '320px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              {chunks.map((chunk) => {
                const isCurrent = isAutomating && progressPayload?.currentChunk?.sequence === chunk.sequence;
                const completed = completedResults[chunk.sequence];
                const statusData = chunkStatuses[chunk.sequence];
                const status = statusData?.status || (completed ? 'completed' : 'idle');
                const isPlayingThis = previewingChunkSeq === chunk.sequence;
                const isBusy = status === 'rendering' || status === 'queued' || isCurrent;

                return (
                  <div
                    key={chunk.sequence}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-sm)',
                      background: isBusy
                        ? 'var(--color-background-control-active)'
                        : completed
                        ? 'rgb(64 201 119 / 8%)'
                        : 'var(--color-background-control)',
                      border: isBusy
                        ? '1px solid var(--blue-300)'
                        : completed
                        ? '1px solid rgb(64 201 119 / 30%)'
                        : '1px solid var(--color-border-light)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--blue-100)' }}>
                        #{chunk.sequence} [{chunk.speaker}]
                      </span>
                      {completed ? (
                        <span className="badge badge-success" style={{ fontSize: '9px', padding: '1px 6px' }}>
                          ✅ {completed.chunkFileName}
                        </span>
                      ) : status === 'rendering' || isCurrent ? (
                        <span className="badge badge-warning" style={{ fontSize: '9px', padding: '1px 6px' }}>
                          ⚙️ Đang render...
                        </span>
                      ) : status === 'queued' ? (
                        <span className="badge badge-info" style={{ fontSize: '9px', padding: '1px 6px' }}>
                          ⏳ Đã xếp hàng
                        </span>
                      ) : status === 'error' ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <span className="badge badge-danger" style={{ fontSize: '9px', padding: '1px 6px' }}>
                            ❌ Lỗi
                          </span>
                          <button
                            className="button button-ghost"
                            onClick={() => handleRunSingleChunk(chunk)}
                            disabled={isAutomating}
                            style={{ fontSize: '10px', padding: '1px 6px' }}
                            title="Thử chạy lại đoạn này"
                          >
                            🔁 Thử lại
                          </button>
                        </div>
                      ) : (
                        <button
                          className="button button-primary"
                          onClick={() => handleRunSingleChunk(chunk)}
                          disabled={isAutomating}
                          style={{
                            fontSize: '11px',
                            padding: '2px 10px',
                            height: '24px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                          title="Chạy chủ động tạo voice cho riêng đoạn này trên Google AI Studio"
                        >
                          ▶ Tạo Voice
                        </button>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: '11px',
                        color: 'var(--color-text-secondary)',
                        fontFamily: 'var(--font-mono)',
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
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          marginTop: '2px',
                          paddingTop: '4px',
                          borderTop: '1px dashed rgb(255 255 255 / 10%)',
                        }}
                      >
                        <div style={{ fontSize: '10px', color: 'var(--color-text-tertiary)' }}>
                          ⏱️ {completed.durationFormatted || 'N/A'} • 💾 {completed.sizeFormatted || ''}
                        </div>
                        <div style={{ display: 'flex', gap: '4px' }}>
                          <button
                            className="button button-ghost"
                            onClick={() => handleTogglePlayChunk(completed)}
                            style={{ fontSize: '10px', padding: '2px 6px' }}
                            title="Nghe thử audio chunk này"
                          >
                            {isPlayingThis ? '⏹ Dừng' : '▶ Nghe'}
                          </button>
                          <button
                            className="button button-ghost"
                            onClick={() => handleCopyChunkBase64(completed)}
                            style={{ fontSize: '10px', padding: '2px 6px' }}
                            title="Sao chép chuỗi data:audio/wav;base64,... vào Clipboard"
                          >
                            📋 Base64
                          </button>
                          <button
                            className="button button-secondary"
                            onClick={() => handleDownloadChunkWav(completed)}
                            style={{ fontSize: '10px', padding: '2px 6px' }}
                            title="Tải riêng file WAV này về máy"
                          >
                            ⬇️ Tải WAV
                          </button>
                          <button
                            className="button button-ghost"
                            onClick={() => handleRunSingleChunk(chunk)}
                            disabled={isBusy || isAutomating}
                            style={{ fontSize: '10px', padding: '2px 6px' }}
                            title="Tạo lại riêng đoạn này trên AI Studio"
                          >
                            🔄 Tạo lại
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Trình phát audio mini khi đang nghe thử */}
                    {completed && isPlayingThis && previewingAudioUrl && (
                      <audio
                        controls
                        autoPlay
                        src={previewingAudioUrl}
                        style={{ width: '100%', height: '28px', marginTop: '4px' }}
                      />
                    )}
                  </div>
                );
              })}


              {chunks.length === 0 && (
                <div style={{ padding: '24px', textAlign: 'center', color: 'var(--color-text-tertiary)', fontSize: '12px' }}>
                  Chưa có chunk nào. Hãy dán kịch bản và phân tách tại Trạm 2.
                </div>
              )}
            </div>
          </div>

          {/* Card Activity Trace Logs */}
          <div className="surface-card" style={{ marginBottom: 0 }}>
            <div className="card-header" style={{ marginBottom: '8px' }}>
              <div className="card-title" style={{ fontSize: '13px' }}>Nhật Ký Tác Vụ (Activity Trace)</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  className="button button-ghost"
                  onClick={() => {
                    const text = activityLogs.slice().reverse().join('\n');
                    navigator.clipboard.writeText(text);
                    showToast('📋 Đã copy toàn bộ Nhật ký vào Clipboard!');
                  }}
                  style={{ fontSize: '10px', padding: '1px 8px', height: '22px' }}
                  title="Sao chép toàn bộ nhật ký tác vụ vào Clipboard"
                >
                  📋 Copy Log
                </button>
                <span className="badge badge-info" style={{ fontSize: '9px' }}>Playwright CDP</span>
              </div>
            </div>

            <div
              style={{
                height: '180px',
                overflowY: 'auto',
                background: 'rgb(0 0 0 / 30%)',
                borderRadius: 'var(--radius-sm)',
                padding: '8px 10px',
                fontFamily: 'var(--font-mono)',
                fontSize: '10px',
                lineHeight: '1.6',
                color: 'var(--color-text-secondary)',
                display: 'flex',
                flexDirection: 'column-reverse',
              }}
            >
              {activityLogs.map((log, i) => (
                <div key={i} style={{ wordBreak: 'break-all' }}>
                  {log}
                </div>
              ))}
              {activityLogs.length === 0 && (
                <div style={{ color: 'var(--color-text-tertiary)' }}>Chưa có hoạt động nào được ghi nhận.</div>
              )}
            </div>
          </div>
        </div>

        {/* Cột Phải: WebContentsView nhúng Google AI Studio */}
        <div>
          <StudioBrowserHost />
        </div>
      </div>

      {/* Toast thông báo nhanh */}
      {toastMessage && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            zIndex: 9999,
            background: 'var(--gray-750)',
            border: '1px solid var(--color-border-heavy)',
            color: 'var(--color-text-primary)',
            padding: '10px 16px',
            borderRadius: 'var(--radius-sm)',
            fontSize: '13px',
            boxShadow: '0 8px 24px rgb(0 0 0 / 50%)',
          }}
        >
          {toastMessage}
        </div>
      )}

      {/* Tiện ích độc lập Base64 -> WAV (kế thừa từ audio-base64-to-wav) */}
      <Base64ToWavModal
        isOpen={isBase64ModalOpen}
        onClose={() => setIsBase64ModalOpen(false)}
        onDownloaded={(savedPath) => showToast(`🎉 Đã tải file WAV thành công: ${savedPath}`)}
      />
    </div>
  );
};

