// src/surfaces/ChunkerSurface.tsx
// Trạm 2: Chia nhỏ Văn bản (Text Chunker) - Tuân thủ Mục 8 Trạm 2 của design.md
import React, { useState, useEffect } from 'react';
import { ChunkItem } from '../types';
import { Button } from '../components/Button';

export interface ChunkerSurfaceProps {
  initialScript?: string;
  onProceedToAiStudio?: (chunks: ChunkItem[]) => void;
}

export const ChunkerSurface: React.FC<ChunkerSurfaceProps> = ({
  initialScript = '',
  onProceedToAiStudio,
}) => {
  const [scriptInput, setScriptInput] = useState<string>(initialScript);
  const [charLimit, setCharLimit] = useState<number>(450);
  const [splitBySpeaker, setSplitBySpeaker] = useState<boolean>(true);
  const [preserveQuotes, setPreserveQuotes] = useState<boolean>(true);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [isSplitting, setIsSplitting] = useState<boolean>(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  // Nạp chunks đã lưu trước đó nếu có
  useEffect(() => {
    const api = window.podcastStudioApi;
    if (api) {
      api.getChunks().then((saved) => {
        if (saved && saved.length > 0 && chunks.length === 0) {
          setChunks(saved);
        }
      });
    }
  }, []);

  // Tự động phân tách nếu có initialScript được chuyển từ Trạm 1 sang
  useEffect(() => {
    if (initialScript && initialScript.trim() && initialScript !== scriptInput) {
      setScriptInput(initialScript);
      handlePerformSplit(initialScript, charLimit, splitBySpeaker, preserveQuotes);
    }
  }, [initialScript]);

  // Thực hiện phân tách kịch bản
  const handlePerformSplit = async (
    textToSplit: string = scriptInput,
    limit: number = charLimit,
    bySpeaker: boolean = splitBySpeaker,
    pQuotes: boolean = preserveQuotes
  ) => {
    const api = window.podcastStudioApi;
    if (!api || !textToSplit.trim()) {
      showToast('⚠️ Vui lòng nhập hoặc chuyển kịch bản vào trước');
      return;
    }

    try {
      setIsSplitting(true);
      const resultChunks = await api.splitScript({
        scriptText: textToSplit,
        charLimit: limit,
        splitBySpeaker: bySpeaker,
        preserveQuotes: pQuotes,
      });

      setChunks(resultChunks);
      await api.saveChunks(resultChunks);
      showToast(`✅ Đã phân tách thành công ${resultChunks.length} chunks!`);
    } catch (err: any) {
      showToast(`❌ Lỗi phân tách: ${err.message}`);
    } finally {
      setIsSplitting(false);
    }
  };

  // Chỉnh sửa trực tiếp nội dung một chunk
  const handleChunkTextChange = (index: number, newText: string) => {
    const updated = [...chunks];
    const item = updated[index];
    if (!item) return;

    item.text = newText;
    item.charCount = newText.length;
    item.isOverLimit = newText.length > charLimit;
    item.hasIncompleteQuote = (newText.match(/[“「]/g) || []).length > (newText.match(/[”」]/g) || []).length;

    setChunks(updated);
    window.podcastStudioApi?.saveChunks(updated);
  };

  // Thay đổi speaker của chunk
  const handleSpeakerChange = (index: number, newSpeaker: string) => {
    const updated = [...chunks];
    if (updated[index]) {
      updated[index].speaker = newSpeaker;
      setChunks(updated);
      window.podcastStudioApi?.saveChunks(updated);
    }
  };

  // Xóa chunk
  const handleDeleteChunk = (index: number) => {
    const updated = chunks.filter((_, i) => i !== index).map((c, i) => ({ ...c, sequence: i + 1 }));
    setChunks(updated);
    window.podcastStudioApi?.saveChunks(updated);
    showToast('Đã xóa chunk');
  };

  // Thêm chunk mới
  const handleAddChunk = () => {
    const newChunk: ChunkItem = {
      sequence: chunks.length + 1,
      speaker: 'Speaker',
      text: '',
      charCount: 0,
      isOverLimit: false,
      hasIncompleteQuote: false,
    };
    const updated = [...chunks, newChunk];
    setChunks(updated);
    window.podcastStudioApi?.saveChunks(updated);
  };

  // Copy nội dung chunk
  const handleCopyChunk = (index: number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 1500);
  };

  // Copy toàn bộ kịch bản đã phân chia
  const handleCopyAll = () => {
    const fullText = chunks.map((c) => `[${c.speaker}] ${c.text}`).join('\n\n');
    navigator.clipboard.writeText(fullText);
    showToast('Đã copy toàn bộ chunks vào Clipboard!');
  };

  // Thống kê
  const totalCharacters = chunks.reduce((sum, c) => sum + c.charCount, 0);
  const overLimitCount = chunks.filter((c) => c.isOverLimit).length;

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 2: Chia nhỏ Văn bản (Text Chunker)</h1>
          <p className="surface-subtitle">
            Kế thừa từ split-text. Tự động chia theo câu tiếng Trung (。？！), bảo toàn cặp ngoặc kép và tách theo Speaker.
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
              👉 Chuyển sang Trạm 3: Sinh Audio
            </Button>
          )}
        </div>
      </div>

      {/* 2. Control Toolbar Card */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Cấu hình & Nhập Kịch bản Gốc</div>
          <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
            <label style={{ fontSize: '12px', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              Giới hạn ký tự:
              <input
                type="number"
                className="input"
                style={{ width: '80px', height: '28px', padding: '2px 8px' }}
                value={charLimit}
                onChange={(e) => setCharLimit(parseInt(e.target.value, 10) || 450)}
                min={100}
                max={2000}
              />
            </label>

            <label style={{ fontSize: '12px', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={splitBySpeaker}
                onChange={(e) => setSplitBySpeaker(e.target.checked)}
              />
              Tách theo Speaker
            </label>

            <label style={{ fontSize: '12px', color: 'var(--color-text-secondary)', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={preserveQuotes}
                onChange={(e) => setPreserveQuotes(e.target.checked)}
              />
              Giữ ngoặc kép (“”)
            </label>
          </div>
        </div>

        <textarea
          className="textarea"
          rows={6}
          placeholder="Nhập hoặc dán nội dung kịch bản cần chia nhỏ tại đây..."
          value={scriptInput}
          onChange={(e) => setScriptInput(e.target.value)}
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: '1.5' }}
        />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
          <span style={{ fontSize: '12px', color: 'var(--color-text-tertiary)' }}>
            Độ dài: <strong>{scriptInput.length}</strong> ký tự
          </span>
          <Button
            variant="primary"
            onClick={() => handlePerformSplit()}
            disabled={!scriptInput.trim() || isSplitting}
          >
            {isSplitting ? '⏳ Đang phân tách...' : '✂️ Tự động tách Chunk (Chunker)'}
          </Button>
        </div>
      </div>

      {/* 3. Thống kê & Danh sách Chunk Cards Grid */}
      <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <span style={{ fontSize: '15px', fontWeight: 600 }}>Danh sách Chunks</span>
          <span className="badge badge-info">{chunks.length} chunks</span>
          <span style={{ fontSize: '12px', color: 'var(--color-text-tertiary)' }}>
            Tổng: <strong>{totalCharacters}</strong> ký tự (~{(totalCharacters / 3).toFixed(0)}s thoại)
          </span>
          {overLimitCount > 0 && (
            <span className="badge badge-warning">
              ⚠️ Có {overLimitCount} chunk quá {charLimit} ký tự
            </span>
          )}
        </div>
        <Button variant="secondary" onClick={handleAddChunk} style={{ height: '28px', fontSize: '12px' }}>
          ➕ Thêm chunk thủ công
        </Button>
      </div>

      {/* Grid thẻ Chunk (Mục 8 Trạm 2 của design.md) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {chunks.map((chunk, idx) => {
          const isOver = chunk.isOverLimit || chunk.charCount > charLimit;
          const isCopied = copiedIndex === idx;

          return (
            <div
              key={chunk.sequence}
              className="surface-card"
              style={{
                margin: 0,
                padding: '14px 16px',
                borderColor: isOver ? 'var(--orange-300)' : 'var(--color-border)',
                background: isOver ? 'rgb(255 133 73 / 4%)' : 'var(--color-background-elevated)',
              }}
            >
              {/* Header Thẻ Chunk */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span
                    style={{
                      background: 'var(--blue-900)',
                      color: 'var(--blue-100)',
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-xs)',
                      fontSize: '11px',
                      fontWeight: 700,
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    #{chunk.sequence}
                  </span>

                  {/* Speaker Badge / Input */}
                  <input
                    type="text"
                    value={chunk.speaker}
                    onChange={(e) => handleSpeakerChange(idx, e.target.value)}
                    className="input"
                    style={{
                      width: '100px',
                      height: '24px',
                      padding: '1px 6px',
                      fontSize: '11px',
                      fontWeight: 600,
                      background: 'var(--color-background-control)',
                    }}
                    title="Nhấp để đổi tên Speaker cho chunk này"
                  />

                  {chunk.hasIncompleteQuote && (
                    <span className="badge badge-warning" style={{ fontSize: '10px', padding: '1px 6px' }}>
                      ⚠️ Chưa đóng ngoặc kép
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  {/* Bộ đếm ký tự */}
                  <span
                    style={{
                      fontSize: '11px',
                      fontFamily: 'var(--font-mono)',
                      fontWeight: 600,
                      color: isOver ? 'var(--orange-300)' : 'var(--color-text-tertiary)',
                    }}
                  >
                    {chunk.charCount} / {charLimit} ký tự
                  </span>

                  {/* Nút copy riêng chunk */}
                  <button
                    className="button button-secondary"
                    style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}
                    onClick={() => handleCopyChunk(idx, chunk.text)}
                  >
                    {isCopied ? '✅ Đã copy' : '📋 Copy'}
                  </button>

                  {/* Nút xóa chunk */}
                  <button
                    className="button button-danger"
                    style={{ height: '26px', width: '26px', padding: 0 }}
                    onClick={() => handleDeleteChunk(idx)}
                    title="Xóa chunk này"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Textarea chỉnh sửa trực tiếp từng chunk */}
              <textarea
                className="textarea"
                rows={3}
                value={chunk.text}
                onChange={(e) => handleChunkTextChange(idx, e.target.value)}
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '13px',
                  lineHeight: '1.6',
                  background: 'rgb(0 0 0 / 20%)',
                }}
              />
            </div>
          );
        })}

        {chunks.length === 0 && (
          <div className="surface-card" style={{ textAlign: 'center', padding: '40px 0', color: 'var(--color-text-tertiary)' }}>
            Chưa có chunk nào. Hãy dán kịch bản ở trên và bấm <strong>"✂️ Tự động tách Chunk"</strong> hoặc bấm chuyển từ Trạm 1 sang!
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
