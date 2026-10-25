// src/surfaces/ReviewSurface.tsx
// Trạm 5: Nghe thử & Bàn giao (Audio Reviewer)
// Kế thừa và nâng cấp từ module audio-review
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
  Layers
} from 'lucide-react';
import { EpisodeMeta } from '../types';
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
  const loadEpisodes = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    try {
      const list = await api.getEpisodes();
      setEpisodes(list || []);
      if (list && list.length > 0 && !selectedEpisodeId) {
        setSelectedEpisodeId(list[0].id);
      }
    } catch (err: any) {
      showToast(`Lỗi nạp danh sách tập: ${err.message}`);
    }
  };

  useEffect(() => {
    loadEpisodes();
  }, []);

  // Tự động tải file âm thanh khi người dùng chọn tập
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api || !selectedEpisodeId) return;

    const currentEp = episodes.find((e) => e.id === selectedEpisodeId);
    if (!currentEp || !currentEp.results || currentEp.results.length === 0) return;

    // Tìm file merge_final.wav trước
    const finalChunk = currentEp.results.find((r) => r.chunkFileName.includes('final') || r.chunkFileName.includes('merged'));
    const targetPath = finalChunk ? finalChunk.chunkFilePath : currentEp.results[0].chunkFilePath;

    if (targetPath) {
      api.getAudioDataUrl(targetPath)
        .then((url) => {
          setAudioUrl(url);
          setIsPlaying(false);
          setCurrentTime(0);
        })
        .catch((err) => {
          showToast(`Lỗi nạp audio: ${err.message}`);
        });
    }
  }, [selectedEpisodeId, episodes]);

  // Điều khiển Audio: Play / Pause
  const togglePlay = () => {
    if (!audioRef.current || !audioUrl) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().then(() => setIsPlaying(true)).catch((e) => showToast(`Lỗi: ${e.message}`));
    }
  };

  // Điều khiển tua ±5s
  const handleSeek = (seconds: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, Math.min(duration, audioRef.current.currentTime + seconds));
  };

  // Thay đổi tốc độ phát
  const handleSpeedChange = (rate: number) => {
    if (!audioRef.current) return;
    audioRef.current.playbackRate = rate;
    setPlaybackRate(rate);
  };

  // Ghép toàn bộ các chunks của episode thành 1 file WAV hoàn chỉnh
  const handleMergeEpisodeWavs = async () => {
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
  };

  // Mở thư mục chứa file WAV trên hệ điều hành
  const handleOpenFolder = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    await api.openPath();
  };

  // Tải file audio từ bên ngoài vào để kiểm âm
  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setAudioUrl(url);
      setIsPlaying(false);
      showToast(`Đã nạp file: ${file.name}`);
    }
  };

  // Sinh phiên âm Pinyin qua Gemini AI
  const handleGeneratePhonetics = async () => {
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
  };

  // Dịch kịch bản sang tiếng Việt qua Gemini AI
  const handleTranslate = async () => {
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
  };

  // Định dạng thời gian mm:ss
  const formatSec = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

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

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Headphones size={20} strokeWidth={2} className="text-accent" />
            <span>Trạm 5: Nghe Thử & Bàn Giao (Audio Reviewer)</span>
          </h1>
          <p className="surface-subtitle">
            Kế thừa từ audio-review. Nghe thử âm thanh, ghép WAV hoàn chỉnh, đối chiếu Pinyin có dấu và bản dịch nghĩa.
          </p>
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
                onChange={(e) => setSelectedEpisodeId(e.target.value)}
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
          onTimeUpdate={() => {
            if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
          }}
          onLoadedMetadata={() => {
            if (audioRef.current) setDuration(audioRef.current.duration);
          }}
          onEnded={() => setIsPlaying(false)}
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
            onClick={() => handleSeek(-5)}
            disabled={!audioUrl}
            icon={<RotateCcw size={12} strokeWidth={1.8} />}
            style={{ height: '32px', padding: '0 8px', fontSize: '11px' }}
          >
            5s
          </Button>
          <Button
            variant="secondary"
            onClick={() => handleSeek(5)}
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
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setCurrentTime(val);
                if (audioRef.current) audioRef.current.currentTime = val;
              }}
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
                className={`button font-mono ${playbackRate === rate ? 'button-primary' : 'button-secondary'}`}
                onClick={() => handleSpeedChange(rate)}
                style={{ height: '28px', fontSize: '11px', padding: '0 8px' }}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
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
              onChange={(e) => setOriginalScript(e.target.value)}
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
              onChange={(e) => setPhoneticScript(e.target.value)}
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
              onChange={(e) => setTranslatedScript(e.target.value)}
              placeholder="Bản dịch tiếng Việt sẽ xuất hiện ở đây..."
              style={{ fontSize: '11px' }}
            />
          </div>
        </div>
      </div>

      {/* 4. Bảng Đối Chiếu 3 Cột Trực Quan (Interactive Bilingual Grid) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Bảng Đối Chiếu Kịch Bản 3 Lớp (Bilingual Matrix)</div>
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
