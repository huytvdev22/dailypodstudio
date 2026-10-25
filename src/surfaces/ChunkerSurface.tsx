// src/surfaces/ChunkerSurface.tsx
// Trạm 2: Chia nhỏ Văn bản (Text Chunker Engine)
// Kế thừa và nâng cấp toàn diện từ #processChineseText (my-ytb-tool)
// Tích hợp nút Tạo Voice độc lập cho từng đoạn, xử lý song song đa tab Google AI Studio
import React, { useState, useEffect } from 'react';
import { ChunkItem, RegexRule, ChunkerSettings, SpeechProfilesData, SingleChunkProgressPayload } from '../types';
import { Button } from '../components/Button';

export interface ChunkerSurfaceProps {
  initialScript?: string;
  profiles: SpeechProfilesData | null;
  onProceedToAiStudio?: (chunks: ChunkItem[]) => void;
}

const DEFAULT_RULES: RegexRule[] = [
  { pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*', replacement: '', enabled: true },
  { pattern: '\\n\\n', replacement: '\\n', enabled: true },
  { pattern: '：', replacement: ':', enabled: true },
];

export const ChunkerSurface: React.FC<ChunkerSurfaceProps> = ({
  initialScript = '',
  profiles,
  onProceedToAiStudio,
}) => {
  const [scriptInput, setScriptInput] = useState<string>(initialScript);
  const [regexRules, setRegexRules] = useState<RegexRule[]>(DEFAULT_RULES);
  const [chunkCount, setChunkCount] = useState<number>(5);
  const [overlapLines, setOverlapLines] = useState<number>(2);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isConfigOpen, setIsConfigOpen] = useState<boolean>(true);

  // Quản lý Profile và Sinh Audio từng đoạn
  const [selectedProfileName, setSelectedProfileName] = useState<string>('');
  const [chunkStatuses, setChunkStatuses] = useState<Record<number, SingleChunkProgressPayload>>({});
  const [currentAudio, setCurrentAudio] = useState<HTMLAudioElement | null>(null);
  const [playingSeq, setPlayingSeq] = useState<number | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  // Nạp cấu hình Chunker đã lưu, chunks hiện tại và trạng thái audio của chunks
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (api) {
      api.getChunkerSettings().then((saved) => {
        if (saved) {
          if (saved.regexRules && saved.regexRules.length > 0) setRegexRules(saved.regexRules);
          if (saved.chunkCount) setChunkCount(saved.chunkCount);
          if (saved.overlapLines !== undefined) setOverlapLines(saved.overlapLines);
          // Khôi phục nội dung kịch bản podcast từ cache nếu chưa có script truyền sang
          if (saved.cachedScript && !initialScript) {
            setScriptInput(saved.cachedScript);
          }
        }
      });

      api.getChunks().then((savedChunks) => {
        if (savedChunks && savedChunks.length > 0 && chunks.length === 0) {
          setChunks(savedChunks);
        }
      });

      api.getChunkStatuses().then((statuses) => {
        if (statuses) setChunkStatuses(statuses);
      });

      // Lắng nghe thay đổi trạng thái sinh audio từ background Playwright worker
      const unsub = api.onChunkStatusChanged((payload) => {
        setChunkStatuses((prev) => ({
          ...prev,
          [payload.sequence]: payload,
        }));
        if (payload.status === 'completed') {
          showToast(`🎉 Đoạn #${payload.sequence} đã tạo xong Audio!`);
        } else if (payload.status === 'error') {
          showToast(`❌ Lỗi đoạn #${payload.sequence}: ${payload.error || 'Thất bại'}`);
        }
      });

      return () => unsub();
    }
  }, []);

  // Thiết lập profile mặc định khi profiles thay đổi
  useEffect(() => {
    if (profiles && profiles.profiles) {
      const names = Object.keys(profiles.profiles);
      if (names.length > 0 && !selectedProfileName) {
        setSelectedProfileName(profiles.activeProfileName || names[0]);
      }
    }
  }, [profiles]);

  // Tự động gán initialScript nếu được chuyển từ Trạm 1 sang và lưu cache
  useEffect(() => {
    if (initialScript && initialScript.trim() && initialScript !== scriptInput) {
      setScriptInput(initialScript);
      saveCurrentSettings(regexRules, chunkCount, overlapLines, initialScript);
    }
  }, [initialScript]);

  const profileList = Object.entries(profiles?.profiles || {});
  const activeProfile = selectedProfileName && profiles?.profiles ? profiles.profiles[selectedProfileName] : null;

  // Lưu cài đặt Chunker và cache kịch bản
  const saveCurrentSettings = (rules: RegexRule[], count: number, overlap: number, cachedScriptText?: string) => {
    const settings: ChunkerSettings = {
      regexRules: rules,
      chunkCount: count,
      overlapLines: overlap,
      cachedScript: cachedScriptText !== undefined ? cachedScriptText : scriptInput,
    };
    window.podcastStudioApi?.saveChunkerSettings(settings);
  };

  const handleAddRule = () => {
    const newRules = [...regexRules, { pattern: '', replacement: '', enabled: true }];
    setRegexRules(newRules);
    saveCurrentSettings(newRules, chunkCount, overlapLines);
  };

  const handleUpdateRule = (index: number, field: keyof RegexRule, value: any) => {
    const updated = [...regexRules];
    updated[index] = { ...updated[index], [field]: value };
    setRegexRules(updated);
    saveCurrentSettings(updated, chunkCount, overlapLines);
  };

  const handleDeleteRule = (index: number) => {
    const updated = regexRules.filter((_, i) => i !== index);
    setRegexRules(updated);
    saveCurrentSettings(updated, chunkCount, overlapLines);
  };

  // Thực hiện phân tách kịch bản
  const handleProcessAndSplit = async () => {
    const api = window.podcastStudioApi;
    if (!api || !scriptInput.trim()) {
      showToast('⚠️ Vui lòng nhập hoặc dán kịch bản vào ô nội dung');
      return;
    }

    try {
      setIsProcessing(true);
      saveCurrentSettings(regexRules, chunkCount, overlapLines, scriptInput);

      const resultChunks = await api.splitScript({
        scriptText: scriptInput,
        regexRules,
        chunkCount,
        overlapLines,
      });

      setChunks(resultChunks);
      await api.saveChunks(resultChunks);
      showToast(`✅ Đã xử lý & chia thành công ${resultChunks.length} đoạn!`);
    } catch (err: any) {
      showToast(`❌ Lỗi xử lý kịch bản: ${err.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  // Xóa sạch kịch bản, cache và toàn bộ kết quả phân đoạn
  const handleClearText = async () => {
    setScriptInput('');
    setChunks([]);
    setChunkStatuses({});
    const api = window.podcastStudioApi;
    if (api) {
      await api.saveChunks([]);
      await api.clearChunkStatuses();
      await api.saveChunkerSettings({
        regexRules,
        chunkCount,
        overlapLines,
        cachedScript: '',
      });
    }
    showToast('🗑 Đã xóa sạch kịch bản và kết quả phân đoạn!');
  };


  const handleChunkTextChange = (index: number, newText: string) => {
    const updated = [...chunks];
    const item = updated[index];
    if (!item) return;

    item.text = newText;
    item.charCount = newText.length;
    item.lineCount = newText.split('\n').filter(Boolean).length;
    item.isOverLimit = newText.length > 1500;

    setChunks(updated);
    window.podcastStudioApi?.saveChunks(updated);
  };

  const handleDeleteChunk = (index: number) => {
    const updated = chunks.filter((_, i) => i !== index).map((c, i) => ({ ...c, sequence: i + 1 }));
    setChunks(updated);
    window.podcastStudioApi?.saveChunks(updated);
    showToast('Đã xóa đoạn');
  };

  const handleCopyChunk = (index: number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 1500);
  };

  const handleCopyAll = () => {
    const fullText = chunks.map((c) => c.text).join('\n\n---\n\n');
    navigator.clipboard.writeText(fullText);
    showToast('Đã copy toàn bộ các đoạn vào Clipboard!');
  };

  // Kích hoạt sinh audio độc lập cho 1 đoạn (Xử lý song song qua Playwright)
  const handleGenerateVoice = async (chunk: ChunkItem) => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (!activeProfile) {
      showToast('⚠️ Vui lòng chọn một Cấu hình giọng đọc (Profile) trước khi tạo audio.');
      return;
    }

    // Đánh dấu trạng thái queued ngay lập tức trên UI
    setChunkStatuses((prev) => ({
      ...prev,
      [chunk.sequence]: { sequence: chunk.sequence, status: 'queued', message: 'Đã xếp vào hàng đợi...' },
    }));

    showToast(`🚀 Đã gửi Đoạn #${chunk.sequence} vào hàng đợi xử lý song song!`);

    try {
      await api.generateSingleChunkAudio({
        chunk,
        profile: activeProfile,
        episodeId: 'current_session',
      });
    } catch (err: any) {
      showToast(`❌ Lỗi gửi Đoạn #${chunk.sequence}: ${err.message}`);
    }
  };

  // Kích hoạt sinh audio toàn bộ các đoạn (Batch song song)
  const handleGenerateAllVoice = async () => {
    if (chunks.length === 0) {
      showToast('⚠️ Chưa có đoạn nào để tạo voice.');
      return;
    }
    if (!activeProfile) {
      showToast('⚠️ Vui lòng chọn một Cấu hình giọng đọc (Profile) trước.');
      return;
    }

    showToast(`🚀 Đang xếp hàng xử lý song song toàn bộ ${chunks.length} đoạn...`);
    for (const chunk of chunks) {
      handleGenerateVoice(chunk);
    }
  };

  // Nghe thử âm thanh đoạn đã tạo xong
  const handlePlayAudio = async (seq: number) => {
    const statusData = chunkStatuses[seq];
    const filePath = statusData?.result?.chunkFilePath;
    if (!filePath) {
      showToast('⚠️ Chưa tìm thấy file âm thanh của đoạn này.');
      return;
    }

    if (playingSeq === seq && currentAudio) {
      currentAudio.pause();
      setPlayingSeq(null);
      return;
    }

    try {
      const api = window.podcastStudioApi;
      const dataUrl = await api.getAudioDataUrl(filePath);
      if (currentAudio) currentAudio.pause();

      const audio = new Audio(dataUrl);
      setCurrentAudio(audio);
      setPlayingSeq(seq);

      audio.onended = () => setPlayingSeq(null);
      audio.onerror = () => {
        setPlayingSeq(null);
        showToast('❌ Không thể phát file âm thanh này.');
      };
      audio.play();
    } catch (err: any) {
      showToast(`❌ Lỗi phát audio: ${err.message}`);
    }
  };

  const totalCharacters = chunks.reduce((sum, c) => sum + c.charCount, 0);

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 2: Xử lý & Chia đoạn (Chunker)</h1>
          <p className="surface-subtitle">
            Kế thừa logic #processChineseText. Tự động nhận diện thứ tự Speaker, cấu hình giọng đọc và sinh Audio song song.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <Button variant="secondary" onClick={handleCopyAll} disabled={chunks.length === 0}>
            📋 Copy Tất Cả
          </Button>
          {onProceedToAiStudio && (
            <Button
              variant="primary"
              disabled={chunks.length === 0}
              onClick={() => onProceedToAiStudio(chunks)}
            >
              👉 Chuyển sang Trạm 3: Sinh Audio AI
            </Button>
          )}
        </div>
      </div>

      {/* 2. Textarea Raw Input với nút Clear */}
      <div className="surface-card" style={{ position: 'relative' }}>
        <div className="card-header">
          <div className="card-title">Dán đoạn raw text của bạn vào đây</div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', fontFamily: 'var(--font-mono)' }}>
              {scriptInput.length} ký tự
            </span>
            <Button
              variant="danger"
              onClick={handleClearText}
              disabled={!scriptInput && chunks.length === 0}
              style={{ height: '24px', fontSize: '11px', padding: '0 8px' }}
              title="Xóa sạch kịch bản và toàn bộ kết quả phân đoạn"
            >
              🗑️ Xóa Tất Cả
            </Button>
          </div>
        </div>

        <textarea
          className="textarea"
          rows={6}
          placeholder="Dán kịch bản podcast thô (chứa Speaker, tiêu đề, ghi chú...) vào đây..."
          value={scriptInput}
          onChange={(e) => {
            const val = e.target.value;
            setScriptInput(val);
            saveCurrentSettings(regexRules, chunkCount, overlapLines, val);
          }}
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: '1.5' }}
        />

      </div>

      {/* 3. Khối Cấu hình Nâng cao & Âm thanh (TTS) */}
      <div className="surface-card" style={{ border: '1px solid var(--color-border-heavy)' }}>
        <div
          onClick={() => setIsConfigOpen(!isConfigOpen)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '13px' }}>
            <span style={{ color: 'var(--blue-300)' }}>⚙</span>
            <span>Cấu hình Nâng cao & Âm thanh (TTS)</span>
          </div>
          <span style={{ fontSize: '12px', color: 'var(--color-text-tertiary)' }}>
            {isConfigOpen ? '▲ Thu gọn' : '▼ Mở rộng'}
          </span>
        </div>

        {isConfigOpen && (
          <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid var(--color-border)' }}>
            {/* Header phần Regex */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
              <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-secondary)' }}>
                QUY TẮC THAY THẾ (REGEX)
              </span>
              <Button
                variant="secondary"
                onClick={handleAddRule}
                style={{ height: '24px', fontSize: '11px', padding: '0 10px', color: 'var(--blue-300)', borderColor: 'var(--blue-400)' }}
              >
                + Thêm
              </Button>
            </div>

            {/* Danh sách các quy tắc Regex */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
              {regexRules.map((rule, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '6px 10px',
                    background: rule.enabled ? 'var(--color-background-elevated)' : 'var(--color-background-canvas)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)',
                    opacity: rule.enabled ? 1 : 0.5,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) => handleUpdateRule(idx, 'enabled', e.target.checked)}
                    style={{ cursor: 'pointer', width: '16px', height: '16px' }}
                    title="Bật/Tắt quy tắc này"
                  />
                  <input
                    type="text"
                    className="input"
                    value={rule.pattern}
                    onChange={(e) => handleUpdateRule(idx, 'pattern', e.target.value)}
                    placeholder="Regex (VD: ^(?!李明|王雨).*)"
                    style={{
                      flex: 1,
                      fontFamily: 'var(--font-mono)',
                      fontSize: '12px',
                      height: '32px',
                      padding: '4px 8px',
                    }}
                  />
                  <span style={{ color: 'var(--color-text-tertiary)', fontSize: '12px', userSelect: 'none' }}>
                    →
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={rule.replacement}
                    onChange={(e) => handleUpdateRule(idx, 'replacement', e.target.value)}
                    placeholder="Thay bằng..."
                    style={{
                      flex: 1,
                      fontFamily: 'var(--font-mono)',
                      fontSize: '12px',
                      height: '32px',
                      padding: '4px 8px',
                    }}
                  />
                  <button
                    className="button button-danger"
                    onClick={() => handleDeleteRule(idx)}
                    style={{ width: '28px', height: '28px', padding: 0, fontSize: '12px' }}
                    title="Xóa quy tắc này"
                  >
                    🗑️
                  </button>
                </div>
              ))}
            </div>

            {/* Thanh điều khiển phân đoạn: Số đoạn & Gối dòng */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px',
                padding: '12px 16px',
                background: 'var(--color-background-canvas)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <div style={{ display: 'flex', gap: '20px', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                    SỐ ĐOẠN
                  </label>
                  <input
                    type="number"
                    className="input"
                    min={1}
                    max={50}
                    value={chunkCount}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10) || 1;
                      setChunkCount(val);
                      saveCurrentSettings(regexRules, val, overlapLines);
                    }}
                    style={{ width: '64px', height: '32px', textAlign: 'center', fontWeight: 600 }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                    GÓI DÒNG
                  </label>
                  <input
                    type="number"
                    className="input"
                    min={0}
                    max={20}
                    value={overlapLines}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10) || 0;
                      setOverlapLines(val);
                      saveCurrentSettings(regexRules, chunkCount, val);
                    }}
                    style={{ width: '64px', height: '32px', textAlign: 'center', fontWeight: 600 }}
                  />
                </div>
              </div>

              <Button
                variant="primary"
                onClick={handleProcessAndSplit}
                disabled={!scriptInput.trim() || isProcessing}
                style={{ height: '36px', padding: '0 20px', fontWeight: 600 }}
              >
                {isProcessing ? '⏳ Đang xử lý & chia...' : '▶ Xử lý & Chia'}
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 4. Thanh cấu hình Giọng đọc & Sinh Audio Song song */}
      {chunks.length > 0 && (
        <div
          className="surface-card"
          style={{
            background: 'linear-gradient(180deg, var(--color-background-elevated) 0%, var(--gray-750) 100%)',
            border: '1px solid var(--blue-400)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: '320px' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--blue-200)', whiteSpace: 'nowrap' }}>
                🎙️ Profile Giọng:
              </span>
              <select
                className="input"
                value={selectedProfileName}
                onChange={(e) => setSelectedProfileName(e.target.value)}
                style={{ height: '32px', maxWidth: '240px', fontSize: '12px', fontWeight: 600 }}
              >
                {profileList.map(([name]) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>

              {activeProfile && (
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'flex', gap: '8px' }}>
                  <span>
                    <strong>Spk 1:</strong> {activeProfile.InputValue1 || 'N/A'} ({activeProfile.Voice1 || 'N/A'})
                  </span>
                  <span>|</span>
                  <span>
                    <strong>Spk 2:</strong> {activeProfile.InputValue2 || 'N/A'} ({activeProfile.Voice2 || 'N/A'})
                  </span>
                </div>
              )}
            </div>

            <Button
              variant="primary"
              onClick={handleGenerateAllVoice}
              style={{
                height: '32px',
                fontSize: '12px',
                padding: '0 16px',
                background: 'var(--blue-400)',
                color: '#fff',
                fontWeight: 600,
              }}
            >
              🚀 Tạo Voice Toàn Bộ ({chunks.length} đoạn)
            </Button>
          </div>
          <div style={{ marginTop: '8px', fontSize: '11px', color: 'var(--color-text-tertiary)', fontStyle: 'italic' }}>
            ⚡ <em>Tính năng thông minh:</em> Hệ thống tự động nhận diện câu thoại đầu tiên của từng đoạn để đảo thứ tự Thẻ 1 ⇄ Thẻ 2 nếu Speaker 2 nói trước (chuẩn logic GoogleAIStudioSpeechPanel).
          </div>
        </div>
      )}

      {/* 5. Danh sách các đoạn đã phân chia (Processed Chunks) */}
      <div style={{ marginBottom: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <span style={{ fontSize: '15px', fontWeight: 600 }}>Kết quả phân đoạn</span>
          <span className="badge badge-info">{chunks.length} đoạn</span>
          {chunks.length > 0 && (
            <span style={{ fontSize: '12px', color: 'var(--color-text-tertiary)' }}>
              Tổng cộng <strong>{totalCharacters}</strong> ký tự
            </span>
          )}
        </div>
      </div>

      {/* Danh sách các đoạn */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {chunks.map((chunk, idx) => {
          const isCopied = copiedIndex === idx;
          const lineCount = chunk.lineCount || chunk.text.split('\n').filter(Boolean).length;
          const statusData = chunkStatuses[chunk.sequence];
          const status = statusData?.status || 'idle';
          const isPlaying = playingSeq === chunk.sequence;

          return (
            <div
              key={chunk.sequence}
              className="surface-card"
              style={{
                margin: 0,
                padding: '14px 16px',
                borderLeft: status === 'completed'
                  ? '4px solid var(--green-300)'
                  : status === 'rendering'
                  ? '4px solid var(--blue-300)'
                  : '4px solid var(--color-border-heavy)',
                background: 'var(--color-background-elevated)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span
                    style={{
                      background: 'var(--blue-900)',
                      color: 'var(--blue-100)',
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-xs)',
                      fontSize: '12px',
                      fontWeight: 700,
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    Đoạn #{chunk.sequence}
                  </span>

                  <span
                    style={{
                      fontSize: '11px',
                      color: 'var(--color-text-tertiary)',
                      background: 'var(--color-background-control)',
                      padding: '2px 8px',
                      borderRadius: '12px',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    {lineCount} dòng | {chunk.charCount} ký tự
                  </span>

                  {chunk.speaker && (
                    <span className="badge badge-success" style={{ fontSize: '11px' }}>
                      {chunk.speaker}
                    </span>
                  )}

                  {/* Trạng thái Sinh Audio */}
                  {status === 'queued' && (
                    <span className="badge badge-warning" style={{ fontSize: '11px' }}>
                      ⏳ Đang chờ lượt...
                    </span>
                  )}
                  {status === 'rendering' && (
                    <span className="badge badge-info" style={{ fontSize: '11px' }}>
                      ⚙️ Đang sinh audio...
                    </span>
                  )}
                  {status === 'completed' && (
                    <span className="badge badge-success" style={{ fontSize: '11px' }}>
                      ✅ {statusData?.result?.chunkFileName}
                      {statusData?.result?.durationFormatted && ` (${statusData.result.durationFormatted} • ${statusData.result.sizeFormatted})`}
                    </span>
                  )}
                  {status === 'error' && (
                    <span className="badge badge-danger" title={statusData?.error} style={{ fontSize: '11px' }}>
                      ❌ Lỗi
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {/* Nút Tạo Voice / Nghe thử / Tải WAV */}
                  {status === 'completed' && statusData?.result ? (
                    <>
                      <Button
                        variant="secondary"
                        onClick={() => handlePlayAudio(chunk.sequence)}
                        style={{
                          height: '26px',
                          fontSize: '11px',
                          padding: '0 8px',
                          color: isPlaying ? 'var(--orange-300)' : 'var(--green-300)',
                          borderColor: isPlaying ? 'var(--orange-300)' : 'var(--green-400)',
                        }}
                      >
                        {isPlaying ? '⏸ Dừng' : '▶ Nghe'}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={async () => {
                          const res = await window.podcastStudioApi?.saveWavDialog({
                            sourcePath: statusData.result!.chunkFilePath,
                            defaultName: statusData.result!.chunkFileName,
                          });
                          if (res?.success) showToast(`⬇️ Đã lưu file: ${statusData.result!.chunkFileName}`);
                        }}
                        style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}
                        title="Tải file WAV về máy"
                      >
                        ⬇️ Tải
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="primary"
                      onClick={() => handleGenerateVoice(chunk)}
                      disabled={status === 'queued' || status === 'rendering'}
                      style={{
                        height: '26px',
                        fontSize: '11px',
                        padding: '0 10px',
                        background: 'var(--blue-900)',
                        borderColor: 'var(--blue-400)',
                        color: 'var(--blue-100)',
                      }}
                    >
                      {status === 'rendering' ? '⚙️ Đang chạy' : status === 'queued' ? '⏳ Đã xếp hàng' : '🎙️ Tạo Voice'}
                    </Button>
                  )}


                  <Button
                    variant="secondary"
                    onClick={() => handleCopyChunk(idx, chunk.text)}
                    style={{ height: '26px', fontSize: '11px', padding: '0 10px' }}
                  >
                    {isCopied ? '✅ Đã copy!' : '📋 Copy'}
                  </Button>

                  <button
                    className="button button-danger"
                    onClick={() => handleDeleteChunk(idx)}
                    style={{ height: '26px', width: '26px', padding: 0 }}
                    title="Xóa đoạn này"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Textarea hiển thị và cho phép chỉnh sửa nội dung đoạn */}
              <textarea
                className="textarea"
                rows={Math.min(10, Math.max(3, lineCount + 1))}
                value={chunk.text}
                onChange={(e) => handleChunkTextChange(idx, e.target.value)}
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '12px',
                  lineHeight: '1.6',
                  background: 'rgb(0 0 0 / 25%)',
                }}
              />
            </div>
          );
        })}

        {chunks.length === 0 && (
          <div className="surface-card" style={{ textAlign: 'center', padding: '40px 0', color: 'var(--color-text-tertiary)' }}>
            Chưa có đoạn nào. Hãy dán kịch bản và bấm <strong>"▶ Xử lý & Chia"</strong>!
          </div>
        )}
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
