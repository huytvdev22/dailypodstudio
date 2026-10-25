// src/surfaces/ChunkerSurface.tsx
// Trạm 2: Chia nhỏ Văn bản (Text Chunker Engine)
// Kế thừa và nâng cấp toàn diện từ #processChineseText (my-ytb-tool)
import React, { useState, useEffect } from 'react';
import { 
  Scissors, 
  Copy, 
  ArrowRight, 
  Trash2, 
  Play, 
  Square, 
  Plus, 
  Sliders, 
  Check,
  AlertTriangle, 
  CheckCircle2, 
  Download, 
  ChevronUp, 
  ChevronDown,
  Cpu
} from 'lucide-react';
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

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (api) {
      api.getChunkerSettings().then((saved) => {
        if (saved) {
          if (saved.regexRules && saved.regexRules.length > 0) setRegexRules(saved.regexRules);
          if (saved.chunkCount) setChunkCount(saved.chunkCount);
          if (saved.overlapLines !== undefined) setOverlapLines(saved.overlapLines);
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
    }
  }, []);

  useEffect(() => {
    if (profiles?.activeProfileName && !selectedProfileName) {
      setSelectedProfileName(profiles.activeProfileName);
    } else if (profiles?.profiles && !selectedProfileName) {
      const first = Object.keys(profiles.profiles)[0];
      if (first) setSelectedProfileName(first);
    }
  }, [profiles]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    const unsubscribe = api.onChunkStatusChanged((payload) => {
      setChunkStatuses((prev) => ({
        ...prev,
        [payload.sequence]: payload,
      }));
      if (payload.status === 'completed') {
        showToast(`Đoạn #${payload.sequence} đã tạo xong audio!`);
      } else if (payload.status === 'error') {
        showToast(`Đoạn #${payload.sequence} lỗi: ${payload.error || 'Thất bại'}`);
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (currentAudio) {
        currentAudio.pause();
        currentAudio.src = '';
      }
    };
  }, [currentAudio]);

  const saveCurrentSettings = (rules: RegexRule[], count: number, overlap: number, script?: string) => {
    const api = window.podcastStudioApi;
    if (!api) return;
    const settings: ChunkerSettings = {
      regexRules: rules,
      chunkCount: count,
      overlapLines: overlap,
      cachedScript: script !== undefined ? script : scriptInput,
    };
    api.saveChunkerSettings(settings);
  };

  const handleProcessAndSplit = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    if (!scriptInput.trim()) {
      showToast('Vui lòng nhập hoặc dán kịch bản vào ô nội dung');
      return;
    }

    try {
      setIsProcessing(true);
      const splitResults = await api.splitScript({
        scriptText: scriptInput,
        regexRules: regexRules.filter((r) => r.enabled),
        chunkCount: chunkCount,
        overlapLines: overlapLines,
      });

      setChunks(splitResults);
      await api.saveChunks(splitResults);
      saveCurrentSettings(regexRules, chunkCount, overlapLines, scriptInput);
      showToast(`Đã chia kịch bản thành công: ${splitResults.length} đoạn!`);
    } catch (err: any) {
      showToast(`Lỗi xử lý: ${err.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteChunk = async (index: number) => {
    const updated = chunks.filter((_, idx) => idx !== index);
    setChunks(updated);
    const api = window.podcastStudioApi;
    if (api) {
      await api.saveChunks(updated);
    }
    showToast(`Đã xóa đoạn #${index + 1}`);
  };

  const handleAddRule = () => {
    const updated = [...regexRules, { pattern: '', replacement: '', enabled: true }];
    setRegexRules(updated);
    saveCurrentSettings(updated, chunkCount, overlapLines);
  };

  const handleUpdateRule = (index: number, field: keyof RegexRule, value: any) => {
    const updated = [...regexRules];
    updated[index] = { ...updated[index], [field]: value };
    setRegexRules(updated);
    saveCurrentSettings(updated, chunkCount, overlapLines);
  };

  const handleDeleteRule = (index: number) => {
    const updated = regexRules.filter((_, idx) => idx !== index);
    setRegexRules(updated);
    saveCurrentSettings(updated, chunkCount, overlapLines);
  };

  const handleCopyChunk = (index: number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    showToast(`Đã copy nội dung đoạn #${index + 1}!`);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const handleCopyAll = () => {
    if (chunks.length === 0) return;
    const allText = chunks
      .map((c) => `=== ĐOẠN ${c.sequence} (${c.charCount} ký tự) ===\n${c.text}`)
      .join('\n\n');
    navigator.clipboard.writeText(allText);
    showToast('Đã copy toàn bộ các đoạn vào clipboard!');
  };

  const handleClearText = async () => {
    const api = window.podcastStudioApi;
    setScriptInput('');
    setChunks([]);
    setChunkStatuses({});
    if (api) {
      await api.saveChunks([]);
      await api.clearChunkStatuses();
      saveCurrentSettings(regexRules, chunkCount, overlapLines, '');
    }
    showToast('Đã xóa sạch nội dung kịch bản và kết quả chia đoạn.');
  };

  const handleChunkTextChange = async (index: number, newText: string) => {
    const updated = [...chunks];
    const charCount = newText.length;
    const isOverLimit = charCount > 500;
    const lineCount = newText.split('\n').filter(Boolean).length;

    updated[index] = {
      ...updated[index],
      text: newText,
      charCount,
      lineCount,
      isOverLimit,
    };

    setChunks(updated);
    const api = window.podcastStudioApi;
    if (api) {
      await api.saveChunks(updated);
    }
  };

  const profileList = Object.entries(profiles?.profiles || {});
  const activeProfile = selectedProfileName && profiles?.profiles ? profiles.profiles[selectedProfileName] : null;

  const handleGenerateVoice = async (chunk: ChunkItem) => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (!selectedProfileName || !activeProfile) {
      showToast('Vui lòng chọn một Cấu hình giọng đọc (Profile) trước khi tạo audio.');
      return;
    }

    try {
      setChunkStatuses((prev) => ({
        ...prev,
        [chunk.sequence]: {
          sequence: chunk.sequence,
          status: 'queued',
          message: 'Đã đưa vào hàng đợi...',
        },
      }));

      await api.generateSingleChunkAudio({
        chunk,
        profile: activeProfile,
      });
      showToast(`Đã bắt đầu xử lý âm thanh cho đoạn #${chunk.sequence}`);
    } catch (err: any) {
      showToast(`Lỗi tạo voice đoạn #${chunk.sequence}: ${err.message}`);
    }
  };

  const handleGenerateAllVoice = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    if (chunks.length === 0) {
      showToast('Chưa có đoạn nào để tạo voice.');
      return;
    }
    if (!selectedProfileName || !activeProfile) {
      showToast('Vui lòng chọn một Cấu hình giọng đọc (Profile) trước.');
      return;
    }

    try {
      showToast(`Bắt đầu chạy song song toàn bộ ${chunks.length} đoạn...`);
      for (const chunk of chunks) {
        api.generateSingleChunkAudio({
          chunk,
          profile: activeProfile,
        });
      }
    } catch (err: any) {
      showToast(`Lỗi kích hoạt mẻ chạy: ${err.message}`);
    }
  };

  const handlePlayAudio = async (sequence: number) => {
    const api = window.podcastStudioApi;
    if (!api) return;

    if (playingSeq === sequence) {
      if (currentAudio) currentAudio.pause();
      setPlayingSeq(null);
      return;
    }

    const st = chunkStatuses[sequence];
    const filePath = st?.result?.chunkFilePath;
    if (!filePath) {
      showToast('Chưa tìm thấy file âm thanh của đoạn này.');
      return;
    }

    try {
      const dataUrl = await api.getAudioDataUrl(filePath);
      if (currentAudio) {
        currentAudio.pause();
      }

      const audio = new Audio(dataUrl);
      audio.onended = () => setPlayingSeq(null);
      audio.onerror = () => {
        showToast('Lỗi phát âm thanh');
        setPlayingSeq(null);
      };

      await audio.play();
      setCurrentAudio(audio);
      setPlayingSeq(sequence);
    } catch (err: any) {
      showToast(`Lỗi phát audio: ${err.message}`);
    }
  };

  const totalCharacters = chunks.reduce((sum, c) => sum + c.charCount, 0);

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Scissors size={20} strokeWidth={2} className="text-accent" />
            <span>Trạm 2: Xử Lý & Chia Đoạn (Chunker)</span>
          </h1>
          <p className="surface-subtitle">
            Kế thừa logic #processChineseText. Tự động nhận diện Speaker, cấu hình giọng đọc và sinh Audio song song.
          </p>
        </div>
        <div className="flex-row gap-2">
          <Button 
            variant="secondary" 
            onClick={handleCopyAll} 
            disabled={chunks.length === 0}
            icon={<Copy size={14} strokeWidth={1.8} />}
          >
            Sao chép tất cả
          </Button>
          {onProceedToAiStudio && (
            <Button
              variant="primary"
              disabled={chunks.length === 0}
              onClick={() => onProceedToAiStudio(chunks)}
              icon={<ArrowRight size={14} strokeWidth={2} />}
            >
              Chuyển sang Trạm 3: Sinh Audio AI
            </Button>
          )}
        </div>
      </div>

      {/* 2. Textarea Raw Input với nút Clear */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Dán kịch bản podcast thô vào đây</div>
          <div className="flex-row gap-2">
            <span className="text-muted font-tabular font-mono text-xs">
              {scriptInput.length} ký tự
            </span>
            <Button
              variant="danger"
              onClick={handleClearText}
              disabled={!scriptInput && chunks.length === 0}
              icon={<Trash2 size={12} strokeWidth={1.8} />}
              style={{ height: '24px', fontSize: '11px', padding: '0 8px' }}
              title="Xóa sạch kịch bản và toàn bộ kết quả phân đoạn"
            >
              Xóa tất cả
            </Button>
          </div>
        </div>

        <textarea
          className="textarea font-mono"
          rows={6}
          placeholder="Dán kịch bản podcast thô (chứa Speaker, tiêu đề, ghi chú...) vào đây..."
          value={scriptInput}
          onChange={(e) => {
            const val = e.target.value;
            setScriptInput(val);
            saveCurrentSettings(regexRules, chunkCount, overlapLines, val);
          }}
          style={{ fontSize: '12px', lineHeight: '1.5' }}
        />
      </div>

      {/* 3. Khối Cấu hình Nâng cao & Âm thanh (TTS) */}
      <div className="surface-card">
        <div
          onClick={() => setIsConfigOpen(!isConfigOpen)}
          className="flex-between cursor-pointer"
        >
          <div className="flex-row gap-2" style={{ fontWeight: 600, fontSize: '13px' }}>
            <Sliders size={16} strokeWidth={1.8} className="text-accent" />
            <span>Cấu hình Quy tắc Regex & Phân đoạn</span>
          </div>
          <span className="text-muted text-xs flex-row gap-1">
            {isConfigOpen ? (
              <>Thu gọn <ChevronUp size={14} /></>
            ) : (
              <>Mở rộng <ChevronDown size={14} /></>
            )}
          </span>
        </div>

        {isConfigOpen && (
          <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid var(--color-border)' }}>
            <div className="flex-between" style={{ marginBottom: '10px' }}>
              <span className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 700, letterSpacing: '0.05em' }}>
                QUY TẮC THAY THẾ (REGEX)
              </span>
              <Button
                variant="secondary"
                onClick={handleAddRule}
                icon={<Plus size={12} strokeWidth={2} />}
                style={{ height: '24px', fontSize: '11px', padding: '0 10px' }}
              >
                Thêm quy tắc
              </Button>
            </div>

            <div className="flex-col gap-2" style={{ marginBottom: '16px' }}>
              {regexRules.map((rule, idx) => (
                <div
                  key={idx}
                  className="flex-row gap-2"
                  style={{
                    padding: '6px 10px',
                    background: rule.enabled ? 'var(--color-surface-alt)' : 'var(--color-canvas)',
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
                    className="input font-mono"
                    value={rule.pattern}
                    onChange={(e) => handleUpdateRule(idx, 'pattern', e.target.value)}
                    placeholder="Regex (VD: ^(?!李明|王雨).*)"
                    style={{ flex: 1, fontSize: '12px', height: '30px', padding: '4px 8px' }}
                  />
                  <span className="text-muted text-xs">→</span>
                  <input
                    type="text"
                    className="input font-mono"
                    value={rule.replacement}
                    onChange={(e) => handleUpdateRule(idx, 'replacement', e.target.value)}
                    placeholder="Thay bằng..."
                    style={{ flex: 1, fontSize: '12px', height: '30px', padding: '4px 8px' }}
                  />
                  <button
                    type="button"
                    className="icon-button text-danger"
                    onClick={() => handleDeleteRule(idx)}
                    title="Xóa quy tắc này"
                  >
                    <Trash2 size={13} strokeWidth={1.8} />
                  </button>
                </div>
              ))}
            </div>

            {/* Thanh điều khiển phân đoạn: Số đoạn & Gối dòng */}
            <div
              className="flex-between flex-wrap gap-3"
              style={{
                padding: '12px 16px',
                background: 'var(--color-canvas)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <div className="flex-row gap-3">
                <div className="flex-row gap-2">
                  <label className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 700 }}>
                    SỐ ĐOẠN
                  </label>
                  <input
                    type="number"
                    className="input font-tabular font-mono text-center"
                    min={1}
                    max={50}
                    value={chunkCount}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10) || 1;
                      setChunkCount(val);
                      saveCurrentSettings(regexRules, val, overlapLines);
                    }}
                    style={{ width: '64px', height: '32px', fontWeight: 600 }}
                  />
                </div>

                <div className="flex-row gap-2">
                  <label className="text-muted font-mono text-xs uppercase" style={{ fontWeight: 700 }}>
                    GỐI DÒNG
                  </label>
                  <input
                    type="number"
                    className="input font-tabular font-mono text-center"
                    min={0}
                    max={20}
                    value={overlapLines}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10) || 0;
                      setOverlapLines(val);
                      saveCurrentSettings(regexRules, chunkCount, val);
                    }}
                    style={{ width: '64px', height: '32px', fontWeight: 600 }}
                  />
                </div>
              </div>

              <Button
                variant="primary"
                onClick={handleProcessAndSplit}
                disabled={!scriptInput.trim() || isProcessing}
                icon={<Play size={14} strokeWidth={2} />}
                style={{ height: '34px', padding: '0 18px' }}
              >
                {isProcessing ? 'Đang chia đoạn...' : 'Xử lý & Chia'}
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 4. Thanh cấu hình Giọng đọc & Sinh Audio Song song */}
      {chunks.length > 0 && (
        <div className="surface-card card-highlight-accent">
          <div className="flex-between flex-wrap gap-3">
            <div className="flex-row gap-2" style={{ flex: 1, minWidth: '320px' }}>
              <span className="text-accent font-mono text-xs uppercase" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                Profile Giọng:
              </span>

              <select
                className="select font-mono"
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
                <div className="text-muted font-mono text-xs flex-row gap-2">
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
              icon={<Cpu size={14} strokeWidth={2} />}
              style={{ height: '32px', fontSize: '12px', padding: '0 16px' }}
            >
              Tạo Voice Toàn Bộ ({chunks.length} đoạn)
            </Button>
          </div>
        </div>
      )}

      {/* 5. Danh sách các đoạn đã phân chia */}
      <div className="flex-between" style={{ marginBottom: '14px' }}>
        <div className="flex-row gap-2">
          <span style={{ fontSize: '15px', fontWeight: 600 }}>Kết quả phân đoạn</span>
          <span className="badge badge-accent font-tabular font-mono">{chunks.length} đoạn</span>
          {chunks.length > 0 && (
            <span className="text-muted font-tabular font-mono text-xs">
              Tổng cộng <strong className="text-primary">{totalCharacters}</strong> ký tự
            </span>
          )}
        </div>
      </div>

      {/* Danh sách các đoạn */}
      <div className="flex-col gap-3">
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
                  ? '4px solid var(--color-success)'
                  : status === 'rendering'
                  ? '4px solid var(--color-accent)'
                  : '4px solid var(--color-border)',
              }}
            >
              <div className="flex-between" style={{ marginBottom: '10px' }}>
                <div className="flex-row gap-2">
                  <span
                    className="font-tabular font-mono"
                    style={{
                      background: 'var(--color-surface-alt)',
                      color: 'var(--color-accent)',
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-xs)',
                      fontSize: '12px',
                      fontWeight: 700,
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    Đoạn #{chunk.sequence}
                  </span>

                  <span className="badge badge-neutral font-tabular font-mono">
                    {lineCount} dòng | {chunk.charCount} ký tự
                  </span>

                  {chunk.speaker && (
                    <span className="badge badge-success font-mono" style={{ fontSize: '11px' }}>
                      {chunk.speaker}
                    </span>
                  )}

                  {/* Trạng thái Sinh Audio */}
                  {status === 'queued' && (
                    <span className="badge badge-warning font-mono">
                      Đang chờ lượt...
                    </span>
                  )}
                  {status === 'rendering' && (
                    <span className="badge badge-accent font-mono state-pulse">
                      Đang sinh audio...
                    </span>
                  )}
                  {status === 'completed' && (
                    <span className="badge badge-success font-tabular font-mono">
                      <CheckCircle2 size={12} strokeWidth={2} />
                      {statusData?.result?.chunkFileName}
                      {statusData?.result?.durationFormatted && ` (${statusData.result.durationFormatted} • ${statusData.result.sizeFormatted})`}
                    </span>
                  )}
                  {status === 'error' && (
                    <span className="badge badge-danger font-mono" title={statusData?.error}>
                      <AlertTriangle size={12} strokeWidth={2} /> Lỗi
                    </span>
                  )}
                </div>

                <div className="flex-row gap-1">
                  {/* Nút Tạo Voice / Nghe thử / Tải WAV */}
                  {status === 'completed' && statusData?.result ? (
                    <>
                      <Button
                        variant="secondary"
                        onClick={() => handlePlayAudio(chunk.sequence)}
                        icon={isPlaying ? <Square size={12} strokeWidth={2} /> : <Play size={12} strokeWidth={2} />}
                        style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}
                      >
                        {isPlaying ? 'Dừng' : 'Nghe'}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={async () => {
                          const res = await window.podcastStudioApi?.saveWavDialog({
                            sourcePath: statusData.result!.chunkFilePath,
                            defaultName: statusData.result!.chunkFileName,
                          });
                          if (res?.success) showToast(`Đã lưu file: ${statusData.result!.chunkFileName}`);
                        }}
                        icon={<Download size={12} strokeWidth={1.8} />}
                        style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}
                        title="Tải file WAV về máy"
                      >
                        Tải
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="primary"
                      onClick={() => handleGenerateVoice(chunk)}
                      disabled={status === 'queued' || status === 'rendering'}
                      icon={<Cpu size={12} strokeWidth={2} />}
                      style={{ height: '26px', fontSize: '11px', padding: '0 10px' }}
                    >
                      {status === 'rendering' ? 'Đang chạy' : status === 'queued' ? 'Đã xếp hàng' : 'Tạo Voice'}
                    </Button>
                  )}

                  <Button
                    variant="secondary"
                    onClick={() => handleCopyChunk(idx, chunk.text)}
                    icon={isCopied ? <Check size={12} strokeWidth={2} /> : <Copy size={12} strokeWidth={1.8} />}
                    style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}
                  >
                    {isCopied ? 'Đã copy' : 'Copy'}
                  </Button>

                  <button
                    type="button"
                    className="icon-button text-danger"
                    onClick={() => handleDeleteChunk(idx)}
                    style={{ height: '26px', width: '26px' }}
                    title="Xóa đoạn này"
                  >
                    <Trash2 size={13} strokeWidth={1.8} />
                  </button>
                </div>
              </div>

              <textarea
                className="textarea font-mono"
                rows={Math.min(10, Math.max(3, lineCount + 1))}
                value={chunk.text}
                onChange={(e) => handleChunkTextChange(idx, e.target.value)}
                style={{ fontSize: '12px', lineHeight: '1.6' }}
              />
            </div>
          );
        })}

        {chunks.length === 0 && (
          <div className="surface-card text-muted text-center" style={{ padding: '40px 0' }}>
            Chưa có đoạn nào. Hãy dán kịch bản và bấm nút <strong>"Xử lý & Chia"</strong>.
          </div>
        )}
      </div>

      {/* Toast thông báo */}
      {toastMsg && (
        <div className="toast font-mono">
          {toastMsg}
        </div>
      )}
    </div>
  );
};
