// src/surfaces/ChunkerSurface.tsx
// Trạm 2: Chia nhỏ Văn bản (Text Chunker Engine)
// Kế thừa và nâng cấp toàn diện từ #processChineseText (my-ytb-tool)
import React, { useState, useEffect } from 'react';
import { ChunkItem, RegexRule, ChunkerSettings } from '../types';
import { Button } from '../components/Button';

export interface ChunkerSurfaceProps {
  initialScript?: string;
  onProceedToAiStudio?: (chunks: ChunkItem[]) => void;
}

const DEFAULT_RULES: RegexRule[] = [
  { pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*', replacement: '', enabled: true },
  { pattern: '\\n\\n', replacement: '\\n', enabled: true },
  { pattern: '：', replacement: ':', enabled: true },
];

export const ChunkerSurface: React.FC<ChunkerSurfaceProps> = ({
  initialScript = '',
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

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  // Nạp cấu hình Chunker đã lưu và các chunks hiện tại
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (api) {
      api.getChunkerSettings().then((saved) => {
        if (saved) {
          if (saved.regexRules && saved.regexRules.length > 0) setRegexRules(saved.regexRules);
          if (saved.chunkCount) setChunkCount(saved.chunkCount);
          if (saved.overlapLines !== undefined) setOverlapLines(saved.overlapLines);
        }
      });

      api.getChunks().then((savedChunks) => {
        if (savedChunks && savedChunks.length > 0 && chunks.length === 0) {
          setChunks(savedChunks);
        }
      });
    }
  }, []);

  // Tự động gán initialScript nếu được chuyển từ Trạm 1 sang
  useEffect(() => {
    if (initialScript && initialScript.trim() && initialScript !== scriptInput) {
      setScriptInput(initialScript);
    }
  }, [initialScript]);

  // Lưu cài đặt Chunker
  const saveCurrentSettings = (rules: RegexRule[], count: number, overlap: number) => {
    const settings: ChunkerSettings = {
      regexRules: rules,
      chunkCount: count,
      overlapLines: overlap,
    };
    window.podcastStudioApi?.saveChunkerSettings(settings);
  };

  // Thêm một quy tắc Regex mới
  const handleAddRule = () => {
    const newRules = [...regexRules, { pattern: '', replacement: '', enabled: true }];
    setRegexRules(newRules);
    saveCurrentSettings(newRules, chunkCount, overlapLines);
  };

  // Cập nhật quy tắc Regex
  const handleUpdateRule = (index: number, field: keyof RegexRule, value: any) => {
    const updated = [...regexRules];
    updated[index] = { ...updated[index], [field]: value };
    setRegexRules(updated);
    saveCurrentSettings(updated, chunkCount, overlapLines);
  };

  // Xóa một quy tắc Regex
  const handleDeleteRule = (index: number) => {
    const updated = regexRules.filter((_, i) => i !== index);
    setRegexRules(updated);
    saveCurrentSettings(updated, chunkCount, overlapLines);
  };

  // Thực hiện phân tách kịch bản (Kế thừa thuật toán #processChineseText)
  const handleProcessAndSplit = async () => {
    const api = window.podcastStudioApi;
    if (!api || !scriptInput.trim()) {
      showToast('⚠️ Vui lòng nhập hoặc dán kịch bản vào ô nội dung');
      return;
    }

    try {
      setIsProcessing(true);
      saveCurrentSettings(regexRules, chunkCount, overlapLines);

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

  // Xóa kịch bản
  const handleClearText = () => {
    setScriptInput('');
    setChunks([]);
    window.podcastStudioApi?.saveChunks([]);
    showToast('Đã xóa nội dung văn bản.');
  };

  // Chỉnh sửa trực tiếp nội dung một chunk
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

  // Xóa chunk
  const handleDeleteChunk = (index: number) => {
    const updated = chunks.filter((_, i) => i !== index).map((c, i) => ({ ...c, sequence: i + 1 }));
    setChunks(updated);
    window.podcastStudioApi?.saveChunks(updated);
    showToast('Đã xóa đoạn');
  };

  // Copy riêng từng chunk
  const handleCopyChunk = (index: number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 1500);
  };

  // Copy toàn bộ
  const handleCopyAll = () => {
    const fullText = chunks.map((c) => c.text).join('\n\n---\n\n');
    navigator.clipboard.writeText(fullText);
    showToast('Đã copy toàn bộ các đoạn vào Clipboard!');
  };

  const totalCharacters = chunks.reduce((sum, c) => sum + c.charCount, 0);

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 2: Xử lý & Chia đoạn (Chunker)</h1>
          <p className="surface-subtitle">
            Kế thừa logic #processChineseText. Lọc dòng thoại theo Regex, gộp dòng trống và chia thành các đoạn có gối dòng (overlap).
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
              disabled={!scriptInput}
              style={{ height: '24px', fontSize: '11px', padding: '0 8px' }}
            >
              🗑️ Clear
            </Button>
          </div>
        </div>

        <textarea
          className="textarea"
          rows={6}
          placeholder="Dán kịch bản podcast thô (chứa Speaker, tiêu đề, ghi chú...) vào đây..."
          value={scriptInput}
          onChange={(e) => setScriptInput(e.target.value)}
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: '1.5' }}
        />
      </div>

      {/* 3. Khối Cấu hình Nâng cao & Âm thanh (TTS) - Theo đúng ảnh của #processChineseText */}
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
                  {/* Checkbox kích hoạt rule */}
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) => handleUpdateRule(idx, 'enabled', e.target.checked)}
                    style={{ cursor: 'pointer', width: '16px', height: '16px' }}
                    title="Bật/Tắt quy tắc này"
                  />

                  {/* Input Regex Pattern */}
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

                  {/* Mũi tên chuyển đổi */}
                  <span style={{ color: 'var(--color-text-tertiary)', fontSize: '12px', userSelect: 'none' }}>
                    →
                  </span>

                  {/* Input Replacement */}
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

                  {/* Nút xóa quy tắc */}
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

              {/* Nút bấm Xử lý & Chia */}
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

      {/* 4. Danh sách các đoạn đã phân chia (Processed Chunks) */}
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

          return (
            <div
              key={chunk.sequence}
              className="surface-card"
              style={{
                margin: 0,
                padding: '14px 16px',
                borderLeft: '4px solid var(--blue-400)',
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
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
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
