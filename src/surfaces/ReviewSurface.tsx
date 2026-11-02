import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  Headphones, 
  Play, 
  Pause, 
  RotateCcw, 
  RotateCw, 
  FolderOpen, 
  Upload, 
  Languages, 
  Zap, 
  Sliders, 
  Layers,
  Download,
  FileAudio,
  RefreshCw
} from 'lucide-react';
import { EpisodeMeta, ChunkRenderResult } from '../types';
import { Button } from '../components/Button';

export interface DialogueRow {
  speaker: string;
  original: string;
  phonetic?: string;
  translation?: string;
}

export const ReviewSurface: React.FC = () => {
  const [episodes, setEpisodes] = useState<EpisodeMeta[]>([]);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [audioUrl, setAudioUrl] = useState<string>('');
  const [currentPlayingPath, setCurrentPlayingPath] = useState<string>('');
  const [currentPlayingLabel, setCurrentPlayingLabel] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);

  // Kịch bản đối chiếu 3 cột: Gốc (Trung) - Phiên âm (Pinyin) - Dịch nghĩa (Việt)
  const [originalScript, setOriginalScript] = useState<string>('');
  const [phoneticScript, setPhoneticScript] = useState<string>('');
  const [translatedScript, setTranslatedScript] = useState<string>('');

  const [isMergingWav, setIsMergingWav] = useState<boolean>(false);
  const [isGeneratingPhonetic, setIsGeneratingPhonetic] = useState<boolean>(false);
  const [isTranslating, setIsTranslating] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Nạp danh sách các tập episodes đã sinh WAV
  const loadEpisodes = async (autoSelectFirst = false) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const list = await api.getEpisodes();
      setEpisodes(list || []);

      // Ưu tiên chọn tập đang làm việc trong localStorage (current_session / current_episode_name)
      const currentSessionId = localStorage.getItem('current_episode_name');
      if (currentSessionId && list && list.some((ep) => ep.id === currentSessionId)) {
        if (!selectedEpisodeId || autoSelectFirst) {
          setSelectedEpisodeId(currentSessionId);
        }
      } else if (list && list.length > 0 && (!selectedEpisodeId || autoSelectFirst)) {
        setSelectedEpisodeId(list[0].id);
      }
    } catch (err: any) {
      showToast(`Lỗi nạp danh sách tập: ${err.message}`);
    }
  };

  useEffect(() => {
    loadEpisodes(true);
  }, []);

  // Lắng nghe sự kiện sinh audio thời gian thực từ Worker Pool (Tự động push chunk vào current_session)
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    const unsubscribeChunkStatus = api.onChunkStatusChanged((payload) => {
      if (payload.status === 'completed' && payload.result) {
        const newChunk: ChunkRenderResult = payload.result;
        const currentSessionId = newChunk.episodeId || localStorage.getItem('current_episode_name') || selectedEpisodeId;

        setEpisodes((prevEpisodes) => {
          const targetEpId = currentSessionId || selectedEpisodeId || prevEpisodes[0]?.id;
          if (!targetEpId) return prevEpisodes;

          const epIndex = prevEpisodes.findIndex((e) => e.id === targetEpId);
          if (epIndex === -1) {
            // Nếu tập chưa có trong danh sách (tập mới đang render), tạo entry mới và push lên đầu
            const newEp: EpisodeMeta = {
              id: targetEpId,
              createdAt: new Date().toISOString(),
              profile: null,
              totalChunks: 1,
              status: 'in-progress',
              results: [newChunk],
            };
            return [newEp, ...prevEpisodes];
          }

          const existingEp = prevEpisodes[epIndex];
          const existingResults = existingEp.results || [];
          const chunkIndex = existingResults.findIndex(
            (r) => r.sequence === newChunk.sequence || r.chunkFileName === newChunk.chunkFileName
          );

          let updatedResults: ChunkRenderResult[];
          if (chunkIndex >= 0) {
            updatedResults = [...existingResults];
            updatedResults[chunkIndex] = newChunk;
          } else {
            updatedResults = [...existingResults, newChunk].sort((a, b) => a.sequence - b.sequence);
          }

          const updatedEp: EpisodeMeta = {
            ...existingEp,
            results: updatedResults,
            totalChunks: Math.max(existingEp.totalChunks || 0, updatedResults.length),
          };

          const nextEpisodes = [...prevEpisodes];
          nextEpisodes[epIndex] = updatedEp;
          return nextEpisodes;
        });

        // Nếu màn hình chưa chọn tập nào hoặc đang ở tập mới, tự động trỏ vào tập này
        if (!selectedEpisodeId && currentSessionId) {
          setSelectedEpisodeId(currentSessionId);
        }

        showToast(`Đã thêm Chunk #${newChunk.sequence} (${newChunk.chunkFileName}) vào danh sách!`);
      }
    });

    const unsubscribeProgress = api.onAiStudioProgress((payload) => {
      if (payload.status === 'all-completed') {
        // Đồng bộ lại toàn bộ từ đĩa khi tất cả worker hoàn thành
        loadEpisodes();
        showToast('Tất cả các đoạn audio đã hoàn thành!');
      }
    });

    return () => {
      unsubscribeChunkStatus();
      unsubscribeProgress();
    };
  }, [selectedEpisodeId]);

  // Tự động nạp file âm thanh khi người dùng chọn tập
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api || !selectedEpisodeId) return;

    const currentEp = episodes.find((e) => e.id === selectedEpisodeId);
    if (!currentEp || !currentEp.results || currentEp.results.length === 0) {
      setAudioUrl('');
      setCurrentPlayingPath('');
      setCurrentPlayingLabel('');
      return;
    }

    // Tìm file merge_final.wav trước, nếu không có thì lấy chunk đầu tiên
    const finalChunk = currentEp.results.find((r) => r.chunkFileName.includes('final') || r.chunkFileName.includes('merged'));
    const targetChunk = finalChunk || currentEp.results[0];

    if (targetChunk && targetChunk.chunkFilePath) {
      api.getAudioDataUrl(targetChunk.chunkFilePath)
        .then((url) => {
          setAudioUrl(url);
          setCurrentPlayingPath(targetChunk.chunkFilePath);
          setCurrentPlayingLabel(targetChunk.chunkFileName || `Chunk #${targetChunk.sequence}`);
          setIsPlaying(false);
          setCurrentTime(0);
        })
        .catch((err) => {
          showToast(`Lỗi nạp audio: ${err.message}`);
        });
    }
  }, [selectedEpisodeId, episodes]);

  // Điều khiển Audio: Play / Pause
  async function togglePlay() {
    if (!audioRef.current) return;
    
    // Nếu chưa có file nào được nạp nhưng có danh sách chunks, chọn chunk đầu tiên
    const currentEp = episodes.find((e) => e.id === selectedEpisodeId);
    if (!audioUrl && currentEp?.results?.[0]) {
      handlePlayChunk(currentEp.results[0]);
      return;
    }

    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      try {
        if (audioUrl && audioRef.current.src !== audioUrl) {
          audioRef.current.src = audioUrl;
        }
        await audioRef.current.play();
        setIsPlaying(true);
      } catch (e: any) {
        showToast(`Lỗi phát: ${e.message}`);
      }
    }
  }

  // Phát một chunk cụ thể từ danh sách
  async function handlePlayChunk(chunk: ChunkRenderResult) {
    const api = window.podcastStudioApi;
    if (!api || !chunk.chunkFilePath) return;

    try {
      // Nếu đang phát đúng chunk này -> tạm dừng
      if (currentPlayingPath === chunk.chunkFilePath && isPlaying) {
        audioRef.current?.pause();
        setIsPlaying(false);
        return;
      }

      // Lấy data URL của file WAV từ IPC
      let targetUrl = audioUrl;
      if (currentPlayingPath !== chunk.chunkFilePath || !targetUrl) {
        targetUrl = await api.getAudioDataUrl(chunk.chunkFilePath);
        setAudioUrl(targetUrl);
      }

      setCurrentPlayingPath(chunk.chunkFilePath);
      setCurrentPlayingLabel(chunk.chunkFileName || `Chunk #${chunk.sequence}`);

      const audio = audioRef.current;
      if (audio) {
        // Gán trực tiếp src cho DOM audio để chạy ngay lập tức không phụ thuộc chu kỳ render
        if (audio.src !== targetUrl) {
          audio.src = targetUrl;
        }
        audio.currentTime = 0;

        try {
          await audio.play();
          setIsPlaying(true);
        } catch (playErr: any) {
          // Trường hợp Chromium cần đợi giải mã buffer base64 (canplay event)
          audio.oncanplay = () => {
            audio.play().then(() => setIsPlaying(true)).catch((err) => {
              showToast(`Lỗi phát audio: ${err.message}`);
            });
            audio.oncanplay = null;
          };
        }
      }
    } catch (err: any) {
      showToast(`Lỗi nạp chunk audio: ${err.message}`);
    }
  }

  // Tải một file WAV cụ thể ra máy tính
  async function handleDownloadChunk(chunk: ChunkRenderResult) {
    const api = window.podcastStudioApi;
    if (!api || !chunk.chunkFilePath) return;

    try {
      const res = await api.saveWavDialog({
        sourcePath: chunk.chunkFilePath,
        defaultName: chunk.chunkFileName || `chunk_${chunk.sequence}.wav`,
      });
      if (res && res.success) {
        showToast(`Đã lưu file: ${res.filePath}`);
      }
    } catch (err: any) {
      showToast(`Lỗi khi lưu file: ${err.message}`);
    }
  }

  // Điều khiển tua ±5s
  function handleSeek(seconds: number) {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, Math.min(duration, audioRef.current.currentTime + seconds));
  }

  // Thay đổi tốc độ phát
  function handleSpeedChange(rate: number) {
    if (!audioRef.current) return;
    audioRef.current.playbackRate = rate;
    setPlaybackRate(rate);
  }

  // Ghép toàn bộ các chunks của episode thành 1 file WAV hoàn chỉnh
  async function handleMergeEpisodeWavs() {
    const api = window.podcastStudioApi;
    if (!api || !selectedEpisodeId) return;

    const ep = episodes.find((e) => e.id === selectedEpisodeId);
    if (!ep || !ep.results || ep.results.length === 0) {
      showToast('Tập này chưa có file WAV chunk nào để ghép.');
      return;
    }

    try {
      setIsMergingWav(true);
      const chunkPaths = ep.results
        .filter((r) => r.chunkFilePath && !r.chunkFileName.includes('merged_full'))
        .map((r) => r.chunkFilePath);

      if (chunkPaths.length === 0) {
        showToast('Không có chunks hợp lệ để ghép');
        return;
      }

      const res = await api.mergeWavChunks({
        episodeId: ep.id,
        chunkFilePaths: chunkPaths,
      });

      if (res && res.outputPath) {
        showToast(`Ghép audio thành công: ${res.durationSec.toFixed(1)}s (${res.mergedFilesCount} chunks)`);
        const url = await api.getAudioDataUrl(res.outputPath);
        setAudioUrl(url);
        setCurrentPlayingPath(res.outputPath);
        setCurrentPlayingLabel('merged_full.wav');
        setIsPlaying(false);
        loadEpisodes();
      } else {
        showToast('Không nhận được kết quả file sau khi ghép.');
      }
    } catch (err: any) {
      showToast(`Lỗi: ${err.message}`);
    } finally {
      setIsMergingWav(false);
    }
  }

  // Mở thư mục chứa file WAV trên hệ điều hành (mở thẳng vào chunks/ của tập)
  async function handleOpenFolder() {
    const api = window.podcastStudioApi;
    if (!api) return;
    await api.openPath(selectedEpisodeId);
  }

  // Tải file audio từ bên ngoài vào để kiểm âm
  function handleAudioUpload(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setAudioUrl(url);
      setIsPlaying(false);
      showToast(`Đã nạp file: ${file.name}`);
    }
  }

  // Sinh phiên âm Pinyin qua Gemini AI
  async function handleGeneratePhonetics() {
    const api = window.podcastStudioApi;
    if (!api || !originalScript.trim()) {
      showToast('Vui lòng nhập kịch bản gốc tiếng Trung');
      return;
    }

    try {
      setIsGeneratingPhonetic(true);
      const result = await api.generatePhonetics(originalScript);
      setPhoneticScript(result);
      showToast('Đã tạo phiên âm Pinyin thành công!');
    } catch (err: any) {
      showToast(`Lỗi tạo Pinyin: ${err.message}`);
    } finally {
      setIsGeneratingPhonetic(false);
    }
  }

  // Dịch kịch bản sang tiếng Việt qua Gemini AI
  async function handleTranslate() {
    const api = window.podcastStudioApi;
    if (!api || !originalScript.trim()) {
      showToast('Vui lòng nhập kịch bản gốc để dịch');
      return;
    }

    try {
      setIsTranslating(true);
      const result = await api.translateScript({ scriptText: originalScript });
      setTranslatedScript(result);
      showToast('Đã dịch kịch bản sang tiếng Việt!');
    } catch (err: any) {
      showToast(`Lỗi dịch: ${err.message}`);
    } finally {
      setIsTranslating(false);
    }
  }

  // Định dạng thời gian mm:ss
  const formatSec = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Định dạng kích thước file
  const formatBytes = (bytes?: number) => {
    if (!bytes) return '0 KB';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.round(bytes / 1024)} KB`;
  };

  // Tính tổng dung lượng các chunks
  const currentEp = episodes.find((e) => e.id === selectedEpisodeId);
  const totalEpisodeBytes = useMemo(() => {
    if (!currentEp?.results) return 0;
    return currentEp.results.reduce((acc, r) => acc + (r.sizeBytes || 0), 0);
  }, [currentEp]);

  // Phân tích kịch bản thành các hàng đối chiếu đàm thoại (Dialogue Rows)
  const dialogueRows: DialogueRow[] = useMemo(() => {
    if (!originalScript.trim()) return [];

    const origLines = originalScript.split('\n').filter((l) => l.trim().length > 0);
    const phonLines = phoneticScript.split('\n').filter((l) => l.trim().length > 0);
    const tranLines = translatedScript.split('\n').filter((l) => l.trim().length > 0);

    return origLines.map((line, idx) => {
      const match = line.match(/^([^:：]+)[:：](.*)$/);
      const speaker = match ? match[1].trim() : `Line ${idx + 1}`;
      const content = match ? match[2].trim() : line.trim();

      const pLine = phonLines[idx] || '';
      const pMatch = pLine.match(/^([^:：]+)[:：](.*)$/);
      let phonContent = pMatch ? pMatch[2].trim() : pLine;

      const tLine = tranLines[idx] || '';
      const tranMatch = tLine.match(/^([^:：]+)[:：](.*)$/);
      let tranContent = tranMatch ? tranMatch[2].trim() : tLine;

      return {
        speaker,
        original: content,
        phonetic: phonContent,
        translation: tranContent,
      };
    });
  }, [originalScript, phoneticScript, translatedScript]);

  function handleEpisodeChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setSelectedEpisodeId(event.target.value);
  }

  function handleAudioPlay() {
    setIsPlaying(true);
  }

  function handleAudioPause() {
    setIsPlaying(false);
  }

  function handleAudioTimeUpdate() {
    if (audioRef.current) {
      setCurrentTime(audioRef.current.currentTime);
    }
  }

  function handleAudioLoadedMetadata() {
    if (audioRef.current) {
      setDuration(audioRef.current.duration);
    }
  }

  function handleAudioEnded() {
    setIsPlaying(false);
  }

  function handleAudioError(
    event: React.SyntheticEvent<HTMLAudioElement>,
  ) {
    console.error('Audio element playback error:', event);
    setIsPlaying(false);
  }

  function handleSeekBackward() {
    handleSeek(-5);
  }

  function handleSeekForward() {
    handleSeek(5);
  }

  function handleTimelineChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const nextTime = Number.parseFloat(event.target.value);
    setCurrentTime(nextTime);

    if (audioRef.current) {
      audioRef.current.currentTime = nextTime;
    }
  }

  function handleSpeedButtonClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const rate = Number(event.currentTarget.dataset.playbackRate);
    if (Number.isFinite(rate)) {
      handleSpeedChange(rate);
    }
  }

  function handleRefreshEpisodes() {
    void loadEpisodes();
  }

  function findChunkFromEvent(
    event: React.MouseEvent<HTMLElement>,
  ) {
    const sequence = Number(event.currentTarget.dataset.chunkSequence);
    return currentEp?.results?.find(
      (chunk) => chunk.sequence === sequence,
    );
  }

  function handleChunkRowClick(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    const chunk = findChunkFromEvent(event);
    if (chunk) {
      void handlePlayChunk(chunk);
    }
  }

  function handleChunkPlayClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    event.stopPropagation();
    const chunk = findChunkFromEvent(event);
    if (chunk) {
      void handlePlayChunk(chunk);
    }
  }

  function handleChunkDownloadClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    event.stopPropagation();
    const chunk = findChunkFromEvent(event);
    if (chunk) {
      void handleDownloadChunk(chunk);
    }
  }

  function handleChunkMouseEnter(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    if (event.currentTarget.dataset.selected !== 'true') {
      event.currentTarget.style.background =
        'var(--color-surface-hover)';
    }
  }

  function handleChunkMouseLeave(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    if (event.currentTarget.dataset.selected !== 'true') {
      event.currentTarget.style.background =
        event.currentTarget.dataset.baseBackground || 'transparent';
    }
  }

  function handleOriginalScriptChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setOriginalScript(event.target.value);
  }

  function handlePhoneticScriptChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setPhoneticScript(event.target.value);
  }

  function handleTranslatedScriptChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setTranslatedScript(event.target.value);
  }

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Headphones size={20} strokeWidth={2} className="text-accent" />
            <span>5. Nghe thử</span>
          </h1>
        </div>
      </div>

      {/* 2. Waveform & Audio Player Card */}
      <div className="surface-card">
        <div className="card-header">
          <div className="flex-row gap-2">
            <Sliders size={16} strokeWidth={1.8} className="text-accent" />
            <div className="card-title">Trình Phát Âm Thanh Podcast</div>
          </div>

          <div className="flex-row gap-2">
            {episodes.length > 0 && (
              <select
                className="select font-mono"
                value={selectedEpisodeId}
                onChange={handleEpisodeChange}
                style={{ height: '32px', fontSize: '12px' }}
              >
                {episodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.id} ({ep.results?.length || 0} chunks)
                  </option>
                ))}
              </select>
            )}

            <Button
              variant="primary"
              onClick={handleMergeEpisodeWavs}
              disabled={isMergingWav || episodes.length === 0}
              icon={<Layers size={13} strokeWidth={2} />}
              style={{ height: '32px', fontSize: '12px' }}
            >
              {isMergingWav ? 'Đang ghép...' : 'Ghép Audio Hoàn Chỉnh'}
            </Button>

            <Button
              variant="secondary"
              onClick={handleOpenFolder}
              icon={<FolderOpen size={13} strokeWidth={1.8} />}
              style={{ height: '32px', fontSize: '12px' }}
              title="Mở thư mục episodes trên máy tính"
            >
              Mở Thư Mục
            </Button>

            <label className="button button-secondary flex-row gap-1" style={{ height: '32px', fontSize: '12px', cursor: 'pointer' }}>
              <Upload size={13} strokeWidth={1.8} /> Tải File Audio
              <input type="file" accept="audio/*" onChange={handleAudioUpload} style={{ display: 'none' }} />
            </label>
          </div>
        </div>

        {/* Thẻ audio ẩn */}
        <audio
          ref={audioRef}
          src={audioUrl}
          onPlay={handleAudioPlay}
          onPause={handleAudioPause}
          onTimeUpdate={handleAudioTimeUpdate}
          onLoadedMetadata={handleAudioLoadedMetadata}
          onEnded={handleAudioEnded}
          onError={handleAudioError}
        />

        {/* Thanh điều khiển phát Audio chuyên nghiệp */}
        <div className="flex-row gap-3" style={{ marginTop: '10px' }}>
          {/* Nút Play/Pause lớn 42x42px */}
          <button
            type="button"
            onClick={togglePlay}
            disabled={!audioUrl}
            style={{
              width: '42px',
              height: '42px',
              borderRadius: 'var(--radius-round)',
              background: 'var(--color-accent)',
              border: 'none',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: audioUrl ? 'pointer' : 'not-allowed',
              opacity: audioUrl ? 1 : 0.4,
              transition: 'all 0.14s ease',
              boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
            }}
          >
            {isPlaying ? <Pause size={18} strokeWidth={2.5} /> : <Play size={18} strokeWidth={2.5} style={{ marginLeft: '2px' }} />}
          </button>

          {/* Nút tua ±5s */}
          <Button
            variant="secondary"
            onClick={handleSeekBackward}
            disabled={!audioUrl}
            icon={<RotateCcw size={12} strokeWidth={1.8} />}
            style={{ height: '32px', padding: '0 8px', fontSize: '11px' }}
          >
            5s
          </Button>
          <Button
            variant="secondary"
            onClick={handleSeekForward}
            disabled={!audioUrl}
            icon={<RotateCw size={12} strokeWidth={1.8} />}
            style={{ height: '32px', padding: '0 8px', fontSize: '11px' }}
          >
            5s
          </Button>

          {/* Timeline slider */}
          <div className="flex-row gap-2" style={{ flex: 1 }}>
            <span className="font-tabular font-mono text-muted text-xs">
              {formatSec(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration || 100}
              value={currentTime}
              onChange={handleTimelineChange}
              disabled={!audioUrl}
              style={{ flex: 1, accentColor: 'var(--color-accent)', cursor: 'pointer' }}
            />
            <span className="font-tabular font-mono text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              {formatSec(duration)}
            </span>
          </div>

          {/* Chọn tốc độ phát */}
          <div className="flex-row gap-1">
            {[1.0, 1.25, 1.5].map((rate) => (
              <button
                key={rate}
                type="button"
                data-playback-rate={rate}
                className={`button font-mono ${playbackRate === rate ? 'button-primary' : 'button-secondary'}`}
                onClick={handleSpeedButtonClick}
                style={{ height: '28px', fontSize: '11px', padding: '0 8px' }}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>

        {/* Nhãn hiển thị file đang phát */}
        {currentPlayingLabel && (
          <div className="text-xs font-mono flex-row gap-2" style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px solid var(--color-border-subtle)' }}>
            <span className="text-muted">Đang chọn:</span>
            <span className="text-accent" style={{ fontWeight: 600 }}>{currentPlayingLabel}</span>
            {currentEp?.results && (
              <span className="text-muted" style={{ marginLeft: 'auto' }}>
                Tổng {currentEp.results.length} chunks ({formatBytes(totalEpisodeBytes)})
              </span>
            )}
          </div>
        )}
      </div>

      {/* 3. Danh Sách Chunks Âm Thanh Đã Sinh */}
      <div className="surface-card">
        <div className="card-header">
          <div className="flex-row gap-2">
            <FileAudio size={16} strokeWidth={1.8} className="text-accent" />
            <div className="card-title">
              Danh Sách Chunks Âm Thanh Đã Sinh ({currentEp?.results?.length || 0})
            </div>
          </div>

          <div className="flex-row gap-2">
            {totalEpisodeBytes > 0 && (
              <span className="badge badge-accent font-mono text-xs">
                {formatBytes(totalEpisodeBytes)}
              </span>
            )}
            <Button
              variant="secondary"
              onClick={handleRefreshEpisodes}
              icon={<RefreshCw size={12} strokeWidth={1.8} />}
              style={{ height: '30px', fontSize: '11px' }}
              title="Quét lại file WAV từ đĩa"
            >
              Làm Mới
            </Button>
            <Button
              variant="secondary"
              onClick={handleOpenFolder}
              icon={<FolderOpen size={12} strokeWidth={1.8} />}
              style={{ height: '30px', fontSize: '11px' }}
              title="Mở thư mục chunks của tập này"
            >
              Mở Thư Mục Chunks
            </Button>
          </div>
        </div>

        {currentEp && currentEp.results && currentEp.results.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {currentEp.results.map((chunk, index) => {
              const isCurrentPlaying = currentPlayingPath === chunk.chunkFilePath && isPlaying;
              const isSelected = currentPlayingPath === chunk.chunkFilePath;

              return (
                <div
                  key={chunk.chunkFilePath || index}
                  data-chunk-sequence={chunk.sequence}
                  data-selected={isSelected}
                  data-base-background={
                    index % 2 === 0
                      ? 'var(--color-surface-control)'
                      : 'transparent'
                  }
                  onClick={handleChunkRowClick}
                  title="Nhấn để nghe file âm thanh này"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '60px 1fr 120px 80px 90px 100px',
                    gap: '10px',
                    alignItems: 'center',
                    padding: '8px 12px',
                    cursor: 'pointer',
                    userSelect: 'none',
                    background: isSelected 
                      ? 'rgba(194, 94, 46, 0.12)' 
                      : (index % 2 === 0 ? 'var(--color-surface-control)' : 'transparent'),
                    border: isSelected 
                      ? '1px solid var(--color-accent)' 
                      : '1px solid var(--color-border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    transition: 'all 0.12s ease',
                  }}
                  onMouseEnter={handleChunkMouseEnter}
                  onMouseLeave={handleChunkMouseLeave}
                >
                  {/* Cột 1: Thứ tự */}
                  <div>
                    <span 
                      className={`badge font-mono ${isSelected ? 'badge-accent' : 'badge-neutral'}`}
                      style={{ fontSize: '11px' }}
                    >
                      #{chunk.sequence}
                    </span>
                  </div>

                  {/* Cột 2: Tên file WAV */}
                  <div className="flex-row gap-2" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <FileAudio size={14} className={isSelected ? 'text-accent' : 'text-muted'} />
                    <span className="font-mono text-xs" style={{ fontWeight: isSelected ? 600 : 400, color: 'var(--color-text-primary)' }}>
                      {chunk.chunkFileName}
                    </span>
                  </div>

                  {/* Cột 3: Người nói */}
                  <div>
                    <span className="badge badge-neutral font-mono text-xs">
                      {chunk.speaker || 'Voice'}
                    </span>
                  </div>

                  {/* Cột 4: Thời lượng */}
                  <div className="font-mono font-tabular text-xs text-muted">
                    {chunk.durationFormatted || (chunk.duration ? formatSec(chunk.duration) : '--')}
                  </div>

                  {/* Cột 5: Kích thước */}
                  <div className="font-mono font-tabular text-xs text-muted">
                    {chunk.sizeFormatted || formatBytes(chunk.sizeBytes)}
                  </div>

                  {/* Cột 6: Actions */}
                  <div className="flex-row gap-1" style={{ justifyContent: 'flex-end' }}>
                    {/* Nút Nghe thử */}
                    <button
                      type="button"
                      data-chunk-sequence={chunk.sequence}
                      onClick={handleChunkPlayClick}
                      title={isCurrentPlaying ? 'Tạm dừng' : 'Nghe thử chunk này'}
                      style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: 'var(--radius-sm)',
                        background: isCurrentPlaying ? 'var(--color-accent)' : 'var(--color-surface-hover)',
                        color: isCurrentPlaying ? '#ffffff' : 'var(--color-text-primary)',
                        border: '1px solid var(--color-border-subtle)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      {isCurrentPlaying ? (
                        <Pause size={13} strokeWidth={2.2} />
                      ) : (
                        <Play size={13} strokeWidth={2.2} style={{ marginLeft: '1px' }} />
                      )}
                    </button>

                    {/* Nút Tải về */}
                    <button
                      type="button"
                      data-chunk-sequence={chunk.sequence}
                      onClick={handleChunkDownloadClick}
                      title="Lưu file WAV này ra máy tính"
                      style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--color-surface-hover)',
                        color: 'var(--color-text-primary)',
                        border: '1px solid var(--color-border-subtle)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      <Download size={13} strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-muted text-center" style={{ padding: '32px 0' }}>
            <FileAudio size={28} className="text-muted" style={{ margin: '0 auto 8px', opacity: 0.5 }} />
            <div>Chưa có file WAV chunk nào trong tập này.</div>
            <div className="text-xs" style={{ marginTop: '4px', opacity: 0.8 }}>
              Hãy sang <strong>bước 4: Sinh Audio</strong> để chạy sinh WAV cho các chunks.
            </div>
          </div>
        )}
      </div>

      {/* 3. Khung Nhập & Sinh Trợ Thủ Ngôn Ngữ */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title flex-row gap-2">
            <Languages size={16} strokeWidth={1.8} />
            <span>Kịch Bản Đối Chiếu Song Ngữ & Phiên Âm</span>
          </div>
          <div className="flex-row gap-2">
            <Button
              variant="secondary"
              onClick={handleGeneratePhonetics}
              disabled={isGeneratingPhonetic || !originalScript.trim()}
              icon={<Zap size={13} strokeWidth={2} />}
            >
              {isGeneratingPhonetic ? 'Đang tạo Pinyin...' : 'Tạo Pinyin (Gemini)'}
            </Button>
            <Button
              variant="secondary"
              onClick={handleTranslate}
              disabled={isTranslating || !originalScript.trim()}
              icon={<Languages size={13} strokeWidth={1.8} />}
            >
              {isTranslating ? 'Đang dịch...' : 'Dịch Tiếng Việt (Gemini)'}
            </Button>
          </div>
        </div>

        {/* 3 Textareas nhập liệu nếu muốn tuỳ biến */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', marginBottom: '14px' }}>
          <div>
            <label className="text-muted font-mono text-xs" style={{ fontWeight: 600, display: 'block', marginBottom: '4px' }}>
              1. Kịch bản gốc (Tiếng Trung/Nhật)
            </label>
            <textarea
              className="textarea font-mono"
              rows={4}
              value={originalScript}
              onChange={handleOriginalScriptChange}
              placeholder="Dán kịch bản gốc vào đây..."
              style={{ fontSize: '11px' }}
            />
          </div>

          <div>
            <label className="text-accent font-mono text-xs" style={{ fontWeight: 600, display: 'block', marginBottom: '4px' }}>
              2. Phiên âm Pinyin có dấu
            </label>
            <textarea
              className="textarea font-mono"
              rows={4}
              value={phoneticScript}
              onChange={handlePhoneticScriptChange}
              placeholder="Phiên âm Pinyin sẽ xuất hiện ở đây..."
              style={{ fontSize: '11px' }}
            />
          </div>

          <div>
            <label className="text-success font-mono text-xs" style={{ fontWeight: 600, display: 'block', marginBottom: '4px' }}>
              3. Bản dịch tiếng Việt
            </label>
            <textarea
              className="textarea font-mono"
              rows={4}
              value={translatedScript}
              onChange={handleTranslatedScriptChange}
              placeholder="Bản dịch tiếng Việt sẽ xuất hiện ở đây..."
              style={{ fontSize: '11px' }}
            />
          </div>
        </div>
      </div>

      {/* 4. Bảng Đối Chiếu 3 Cột Trực Quan (Interactive Bilingual Grid) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Bảng Đối Chiếu Kịch Bản 3 Lớp</div>
          <span className="badge badge-accent font-tabular font-mono">{dialogueRows.length} câu thoại</span>
        </div>

        {dialogueRows.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {dialogueRows.map((row, index) => (
              <div
                key={index}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '100px 1.5fr 1.5fr 1.5fr',
                  gap: '12px',
                  alignItems: 'center',
                  padding: '10px 14px',
                  background: index % 2 === 0 ? 'var(--color-surface-control)' : 'transparent',
                  border: '1px solid var(--color-border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                {/* Cột 1: Speaker Badge */}
                <div>
                  <span className="badge badge-neutral font-mono" style={{ fontSize: '11px' }}>
                    {row.speaker}
                  </span>
                </div>

                {/* Cột 2: Gốc */}
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-text-primary)' }}>
                  {row.original}
                </div>

                {/* Cột 3: Pinyin */}
                <div className="font-mono text-accent text-xs">
                  {row.phonetic || <span className="text-muted">---</span>}
                </div>

                {/* Cột 4: Tiếng Việt */}
                <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                  {row.translation || <span className="text-muted">---</span>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-muted text-center" style={{ padding: '36px 0' }}>
            Chưa có nội dung đối chiếu. Hãy dán kịch bản gốc và bấm <strong>"Tạo Pinyin"</strong> hoặc <strong>"Dịch Tiếng Việt"</strong>.
          </div>
        )}
      </div>

      {/* Toast thông báo */}
      {toastMessage && (
        <div className="toast font-mono">
          {toastMessage}
        </div>
      )}
    </div>
  );
};
