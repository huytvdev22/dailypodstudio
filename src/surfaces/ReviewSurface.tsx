// src/surfaces/ReviewSurface.tsx
// Trạm 5: Nghe thử & Bàn giao (Audio Reviewer) - Tuân thủ Mục 8 Trạm 5 của design.md
import React, { useState, useEffect, useRef } from 'react';
import { EpisodeMeta } from '../types';
import { Button } from '../components/Button';

export interface ReviewSurfaceProps {
  onBackToAiStudio?: () => void;
}

interface CombinedLine {
  speaker: string | null;
  original: string;
  phonetic?: string;
  translation?: string;
}

export const ReviewSurface: React.FC<ReviewSurfaceProps> = () => {
  const [episodes, setEpisodes] = useState<EpisodeMeta[]>([]);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [audioUrl, setAudioUrl] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);

  // 3 tầng kịch bản
  const [originalScript, setOriginalScript] = useState<string>('');
  const [phoneticScript, setPhoneticScript] = useState<string>('');
  const [translatedScript, setTranslatedScript] = useState<string>('');

  const [isGeneratingPhonetic, setIsGeneratingPhonetic] = useState<boolean>(false);
  const [isTranslating, setIsTranslating] = useState<boolean>(false);
  const [isMergingWav, setIsMergingWav] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  // Nạp danh sách episodes và chunks đã lưu
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    api.getEpisodes().then((eps) => {
      setEpisodes(eps);
      if (eps.length > 0) {
        setSelectedEpisodeId(eps[0].id);
      }
    });

    api.getChunks().then((saved) => {
      if (saved && saved.length > 0 && !originalScript) {
        const fullText = saved.map((c) => `${c.speaker}: ${c.text}`).join('\n');
        setOriginalScript(fullText);
      }
    });
  }, []);

  // Xử lý Audio file người dùng upload trực tiếp
  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setAudioUrl(url);
      showToast(`Đã tải file âm thanh: ${file.name}`);
    }
  };

  // Xử lý ghép toàn bộ file WAV của Episode hiện tại
  const handleMergeEpisodeWavs = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;

    const currentEp = episodes.find((e) => e.id === selectedEpisodeId);
    if (!currentEp || !currentEp.results || currentEp.results.length === 0) {
      showToast('⚠️ Không tìm thấy file WAV nào trong tập podcast này');
      return;
    }

    try {
      setIsMergingWav(true);
      const filePaths = currentEp.results.map((r) => r.chunkFilePath);
      const res = await api.mergeWavChunks({
        episodeId: selectedEpisodeId,
        chunkFilePaths: filePaths,
      });

      showToast(`🎉 Đã ghép nối xong ${res.mergedFilesCount} chunks (${res.durationSec}s)!`);
      // Lấy data URL an toàn để phát âm thanh ngay lập tức
      if (res.outputPath) {
        const dataUrl = await api.getAudioDataUrl(res.outputPath);
        setAudioUrl(dataUrl);
      }
    } catch (err: any) {
      showToast(`❌ Lỗi ghép WAV: ${err.message}`);
    } finally {
      setIsMergingWav(false);
    }
  };

  const handleOpenFolder = () => {
    window.podcastStudioApi?.openPath();
  };

  // Sinh phiên âm Pinyin qua Gemini
  const handleGeneratePhonetics = async () => {
    const api = window.podcastStudioApi;
    if (!api || !originalScript.trim()) {
      showToast('⚠️ Vui lòng nhập hoặc nạp Kịch bản gốc trước');
      return;
    }

    try {
      setIsGeneratingPhonetic(true);
      const result = await api.generatePhonetics(originalScript);
      setPhoneticScript(result);
      showToast('✅ Đã tạo phiên âm Pinyin có dấu thành công!');
    } catch (err: any) {
      showToast(`❌ Lỗi sinh Pinyin: ${err.message}`);
    } finally {
      setIsGeneratingPhonetic(false);
    }
  };

  // Dịch kịch bản qua Gemini
  const handleTranslate = async () => {
    const api = window.podcastStudioApi;
    if (!api || !originalScript.trim()) {
      showToast('⚠️ Vui lòng nhập hoặc nạp Kịch bản gốc trước');
      return;
    }

    try {
      setIsTranslating(true);
      const result = await api.translateScript({
        scriptText: originalScript,
        targetLang: 'Tiếng Việt',
      });
      setTranslatedScript(result);
      showToast('✅ Đã dịch nghĩa sang Tiếng Việt!');
    } catch (err: any) {
      showToast(`❌ Lỗi dịch nghĩa: ${err.message}`);
    } finally {
      setIsTranslating(false);
    }
  };

  // Điều khiển Audio Player
  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play();
      setIsPlaying(true);
    }
  };

  const handleSeek = (seconds: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, Math.min(duration, audioRef.current.currentTime + seconds));
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  };

  const formatSec = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Ghép nối 3 tầng dữ liệu dòng thoại
  const combinedLines: CombinedLine[] = React.useMemo(() => {
    const orig = originalScript.split('\n').filter((l) => l.trim());
    const phon = phoneticScript.split('\n').filter((l) => l.trim());
    const tran = translatedScript.split('\n').filter((l) => l.trim());

    return orig.map((line, idx) => {
      const match = line.match(/^([^:：]+)[:：]\s*(.*)/);
      const speaker = match ? match[1].trim() : null;
      const content = match ? match[2].trim() : line;

      let phonContent = phon[idx] || '';
      const phonMatch = phonContent.match(/^([^:：]+)[:：]\s*(.*)/);
      if (phonMatch) phonContent = phonMatch[2].trim();

      let tranContent = tran[idx] || '';
      const tranMatch = tranContent.match(/^([^:：]+)[:：]\s*(.*)/);
      if (tranMatch) tranContent = tranMatch[2].trim();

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
          <h1 className="surface-title">Trạm 5: Nghe thử & Bàn giao (Audio Reviewer)</h1>
          <p className="surface-subtitle">
            Kế thừa từ audio-review. Nghe thử âm thanh, ghép WAV hoàn chỉnh, đối chiếu Pinyin có dấu và bản dịch nghĩa.
          </p>
        </div>
      </div>

      {/* 2. Waveform & Audio Player Card (Mục 8 Trạm 5 design.md) */}
      <div className="surface-card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '18px' }}>🎧</span>
            <div className="card-title">Trình Phát Âm Thanh Podcast</div>
          </div>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {episodes.length > 0 && (
              <select
                className="input"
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
              style={{ height: '32px', fontSize: '12px' }}
            >
              {isMergingWav ? '⏳ Đang ghép...' : '🎛 Ghép Audio Hoàn Chỉnh'}
            </Button>

            <button
              className="button button-secondary"
              onClick={handleOpenFolder}
              style={{ height: '32px', fontSize: '12px' }}
              title="Mở thư mục episodes trên máy tính"
            >
              📁 Mở Thư Mục
            </button>

            <label
              className="button button-secondary"
              style={{ height: '32px', fontSize: '12px', cursor: 'pointer' }}
            >
              📂 Tải File Audio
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
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginTop: '10px' }}>
          {/* Nút Play/Pause lớn 40x40px */}
          <button
            onClick={togglePlay}
            disabled={!audioUrl}
            style={{
              width: '42px',
              height: '42px',
              borderRadius: 'var(--radius-round)',
              background: 'var(--blue-300)',
              border: 'none',
              color: '#ffffff',
              fontSize: '18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: audioUrl ? 'pointer' : 'not-allowed',
              opacity: audioUrl ? 1 : 0.4,
              transition: 'all 0.14s ease',
            }}
          >
            {isPlaying ? '⏸' : '▶'}
          </button>

          {/* Nút tua ±5s */}
          <button
            className="button button-secondary"
            onClick={() => handleSeek(-5)}
            disabled={!audioUrl}
            style={{ height: '32px', padding: '0 8px', fontSize: '11px' }}
          >
            ↺ -5s
          </button>
          <button
            className="button button-secondary"
            onClick={() => handleSeek(5)}
            disabled={!audioUrl}
            style={{ height: '32px', padding: '0 8px', fontSize: '11px' }}
          >
            +5s ↻
          </button>

          {/* Timeline slider */}
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '12px', fontFamily: 'var(--font-mono)', color: 'var(--color-text-tertiary)' }}>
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
              style={{ flex: 1, accentColor: 'var(--blue-300)', cursor: 'pointer' }}
            />
            <span style={{ fontSize: '12px', fontFamily: 'var(--font-mono)', color: 'var(--color-text-secondary)' }}>
              {formatSec(duration)}
            </span>
          </div>

          {/* Chọn tốc độ phát */}
          <div style={{ display: 'flex', gap: '4px' }}>
            {[1.0, 1.25, 1.5].map((rate) => (
              <button
                key={rate}
                className={`button ${playbackRate === rate ? 'button-primary' : 'button-secondary'}`}
                onClick={() => handleSpeedChange(rate)}
                style={{ height: '28px', fontSize: '11px', padding: '0 8px' }}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3. Khung Nhập & Sinh Trợ Thủ Ngôn Ngữ (Phonetic & Translation) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Kịch Bản Đối Chiếu Song Ngữ & Phiên Âm</div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button
              variant="secondary"
              onClick={handleGeneratePhonetics}
              disabled={isGeneratingPhonetic || !originalScript.trim()}
            >
              {isGeneratingPhonetic ? '⏳ Đang tạo Pinyin...' : '⚡ Tạo Pinyin (Gemini)'}
            </Button>
            <Button
              variant="secondary"
              onClick={handleTranslate}
              disabled={isTranslating || !originalScript.trim()}
            >
              {isTranslating ? '⏳ Đang dịch...' : '🌐 Dịch Tiếng Việt (Gemini)'}
            </Button>
          </div>
        </div>

        {/* 3 Textareas nhập liệu nếu muốn tuỳ biến */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', marginBottom: '14px' }}>
          <div>
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
              1. Kịch bản gốc (Tiếng Trung/Nhật)
            </label>
            <textarea
              className="textarea"
              rows={4}
              value={originalScript}
              onChange={(e) => setOriginalScript(e.target.value)}
              placeholder="Dán kịch bản gốc vào đây..."
              style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}
            />
          </div>

          <div>
            <label style={{ fontSize: '11px', color: 'var(--yellow-100)', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
              2. Phiên âm Pinyin có dấu
            </label>
            <textarea
              className="textarea"
              rows={4}
              value={phoneticScript}
              onChange={(e) => setPhoneticScript(e.target.value)}
              placeholder="Phiên âm Pinyin sẽ xuất hiện ở đây..."
              style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}
            />
          </div>

          <div>
            <label style={{ fontSize: '11px', color: 'var(--green-300)', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
              3. Bản dịch Tiếng Việt
            </label>
            <textarea
              className="textarea"
              rows={4}
              value={translatedScript}
              onChange={(e) => setTranslatedScript(e.target.value)}
              placeholder="Bản dịch tiếng Việt sẽ xuất hiện ở đây..."
              style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}
            />
          </div>
        </div>
      </div>

      {/* 4. Synchronized Transcript Display (Hiển thị 3 tầng trực quan) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Bản Lời Thoại Đồng Bộ 3 Tầng</div>
          <span className="badge badge-info">{combinedLines.length} câu thoại</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {combinedLines.map((line, idx) => (
            <div
              key={idx}
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--color-background-control)',
                border: '1px solid var(--color-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              {/* Header dòng: Speaker + Số thứ tự */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--blue-100)', textTransform: 'uppercase' }}>
                  {line.speaker ? `[${line.speaker}]` : `Câu #${idx + 1}`}
                </span>
                <span style={{ fontSize: '10px', color: 'var(--color-text-tertiary)', fontFamily: 'var(--font-mono)' }}>
                  #{idx + 1}
                </span>
              </div>

              {/* Tầng 1: Chữ Hán / Gốc */}
              <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--color-text-primary)', lineHeight: '1.5' }}>
                {line.original}
              </div>

              {/* Tầng 2: Phiên âm Pinyin vàng nhạt (#ffd35c) */}
              {line.phonetic && (
                <div style={{ fontSize: '13px', color: '#ffd35c', fontFamily: 'var(--font-mono)', lineHeight: '1.4' }}>
                  {line.phonetic}
                </div>
              )}

              {/* Tầng 3: Bản dịch tiếng Việt mờ bên dưới */}
              {line.translation && (
                <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', lineHeight: '1.4', fontStyle: 'italic' }}>
                  {line.translation}
                </div>
              )}
            </div>
          ))}

          {combinedLines.length === 0 && (
            <div style={{ padding: '36px', textAlign: 'center', color: 'var(--color-text-tertiary)' }}>
              Chưa có kịch bản nào. Hãy nạp kịch bản ở trên hoặc sinh từ Trạm 1 & 2!
            </div>
          )}
        </div>
      </div>

      {/* Toast thông báo */}
      {toastMsg && (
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
          {toastMsg}
        </div>
      )}
    </div>
  );
};
