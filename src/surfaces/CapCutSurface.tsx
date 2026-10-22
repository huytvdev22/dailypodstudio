// src/surfaces/CapCutSurface.tsx
// Trạm 4: CapCut Draft Parser & Xuất Subtitle - Tuân thủ Mục 8 Trạm 4 của design.md
import React, { useState } from 'react';
import { CapCutParseResult } from '../types';
import { Button } from '../components/Button';

export interface CapCutSurfaceProps {
  onProceedToReview?: () => void;
}

export const CapCutSurface: React.FC<CapCutSurfaceProps> = ({ onProceedToReview }) => {
  const [parseResult, setParseResult] = useState<CapCutParseResult | null>(null);
  const [activeTab, setActiveTab] = useState<'phrase' | 'word'>('phrase');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [fileName, setFileName] = useState<string>('');
  const [fileSizeStr, setFileSizeStr] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  // Xử lý nạp file JSON từ CapCut
  const handleProcessFile = async (file: File) => {
    setErrorMsg(null);
    if (!file.name.endsWith('.json')) {
      setErrorMsg('Vui lòng chọn file có định dạng .json (draft_info.json của CapCut)');
      return;
    }

    setFileName(file.name);
    setFileSizeStr((file.size / 1024).toFixed(1) + ' KB');

    try {
      const text = await file.text();
      const jsonData = JSON.parse(text);
      const api = window.podcastStudioApi;
      if (!api) return;

      const res = await api.parseCapcutDraft(jsonData);
      setParseResult(res);
      showToast(`✅ Đã bóc tách ${res.summary.totalPhrases} câu thoại từ ${file.name}`);
    } catch (err: any) {
      setErrorMsg(`Lỗi phân tích file: ${err.message}`);
    }
  };

  // Xuất file SRT qua Dialog Main Process
  const handleExportSrt = async (type: 'phrase' | 'word') => {
    const api = window.podcastStudioApi;
    if (!api || !parseResult) return;

    const content = type === 'phrase' ? parseResult.phraseSrt : parseResult.wordSrt;
    const defaultName = type === 'phrase' ? 'capcut_subtitles_phrase.srt' : 'capcut_subtitles_word.srt';

    const res = await api.saveSrtFile({ content, defaultName });
    if (res.success && res.filePath) {
      showToast(`✅ Đã lưu file: ${res.filePath}`);
    }
  };

  // Copy SRT vào clipboard
  const handleCopySrt = (type: 'phrase' | 'word') => {
    if (!parseResult) return;
    const content = type === 'phrase' ? parseResult.phraseSrt : parseResult.wordSrt;
    navigator.clipboard.writeText(content);
    showToast(`Đã copy ${type === 'phrase' ? 'Phrase' : 'Word'} SRT vào Clipboard!`);
  };

  const msToTime = (ms: number) => {
    const pad = (n: number, z = 2) => String(n).padStart(z, '0');
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const sec = s % 60;
    const milli = ms % 1000;
    return `${pad(m)}:${pad(sec)}.${pad(milli, 3)}`;
  };

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 4: CapCut Parser & Xuất Subtitle</h1>
          <p className="surface-subtitle">
            Kế thừa từ capcut-parser. Kéo thả file draft_info.json để trích xuất phụ đề phrase-level và word-level thành file SRT chuẩn xác.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {onProceedToReview && (
            <Button
              variant="secondary"
              onClick={onProceedToReview}
              disabled={!parseResult}
            >
              👉 Chuyển sang Trạm 5: Nghe thử
            </Button>
          )}
        </div>
      </div>

      {/* 2. Dropzone Area kéo thả file */}
      <div
        className="surface-card"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files[0];
          if (file) handleProcessFile(file);
        }}
        style={{
          border: isDragging ? '2px dashed var(--blue-300)' : '2px dashed var(--color-border-heavy)',
          background: isDragging ? 'rgb(51 156 255 / 8%)' : 'rgb(0 0 0 / 15%)',
          borderRadius: 'var(--radius-md)',
          padding: '36px 20px',
          textAlign: 'center',
          cursor: 'pointer',
          transition: 'all 0.2s ease',
        }}
        onClick={() => {
          const input = document.getElementById('capcut-file-input') as HTMLInputElement;
          input?.click();
        }}
      >
        <input
          id="capcut-file-input"
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleProcessFile(file);
          }}
        />
        <div style={{ fontSize: '36px', marginBottom: '10px' }}>🎬</div>
        <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
          Kéo thả file draft_info.json của CapCut vào đây
        </div>
        <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginTop: '6px' }}>
          hoặc bấm để chọn file từ máy tính
        </div>
        {fileName && (
          <div style={{ marginTop: '12px', display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
            <span className="badge badge-info">{fileName} ({fileSizeStr})</span>
          </div>
        )}
      </div>

      {/* Thông báo lỗi nếu có */}
      {errorMsg && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 'var(--radius-sm)',
            background: 'rgb(250 66 62 / 12%)',
            border: '1px solid var(--red-300)',
            color: 'var(--red-300)',
            fontSize: '13px',
            marginBottom: '16px',
          }}
        >
          ⚠️ {errorMsg}
        </div>
      )}

      {/* 3. Kết quả phân tích & xem trước phụ đề */}
      {parseResult && (
        <div className="surface-card">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div className="card-title">Kết Quả Bóc Tách Phụ Đề</div>
              <span className="badge badge-success">
                {parseResult.summary.totalPhrases} câu ({parseResult.summary.totalDurationSec}s)
              </span>
              {parseResult.summary.hasWordTiming && (
                <span className="badge badge-info">{parseResult.summary.totalWords} chữ (Word Timing)</span>
              )}
            </div>

            {/* Các nút xuất file SRT */}
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button variant="secondary" onClick={() => handleCopySrt(activeTab)}>
                📋 Copy {activeTab === 'phrase' ? 'Phrase' : 'Word'} SRT
              </Button>
              <Button variant="primary" onClick={() => handleExportSrt('phrase')}>
                📥 Xuất Phrase SRT
              </Button>
              {parseResult.summary.hasWordTiming && (
                <Button variant="secondary" onClick={() => handleExportSrt('word')}>
                  📥 Xuất Word SRT
                </Button>
              )}
            </div>
          </div>

          {/* Tabs chuyển đổi giữa Phrase và Word */}
          <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', borderBottom: '1px solid var(--color-border)', paddingBottom: '10px' }}>
            <button
              className={`button ${activeTab === 'phrase' ? 'button-primary' : 'button-secondary'}`}
              onClick={() => setActiveTab('phrase')}
              style={{ height: '30px', fontSize: '12px' }}
            >
              💬 Phrase-level (Câu thoại: {parseResult.phrases.length})
            </button>
            <button
              className={`button ${activeTab === 'word' ? 'button-primary' : 'button-secondary'}`}
              onClick={() => setActiveTab('word')}
              disabled={!parseResult.summary.hasWordTiming}
              style={{ height: '30px', fontSize: '12px' }}
            >
              🔤 Word-level (Từng chữ: {parseResult.words.length})
            </button>
          </div>

          {/* Bảng hiển thị danh sách dòng phụ đề */}
          <div
            style={{
              maxHeight: '440px',
              overflowY: 'auto',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--color-background-control)', borderBottom: '1px solid var(--color-border)' }}>
                  <th style={{ padding: '8px 12px', width: '50px', color: 'var(--color-text-tertiary)' }}>#</th>
                  <th style={{ padding: '8px 12px', width: '180px', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)' }}>Timeline</th>
                  <th style={{ padding: '8px 12px', color: 'var(--color-text-primary)' }}>Nội dung Subtitle</th>
                </tr>
              </thead>
              <tbody>
                {(activeTab === 'phrase' ? parseResult.phrases : parseResult.words).map((item) => (
                  <tr
                    key={item.index}
                    style={{
                      borderBottom: '1px solid var(--color-border-light)',
                      transition: 'background 0.1s ease',
                    }}
                  >
                    <td style={{ padding: '8px 12px', color: 'var(--color-text-tertiary)', fontFamily: 'var(--font-mono)' }}>
                      {item.index}
                    </td>
                    <td style={{ padding: '8px 12px', color: 'var(--blue-100)', fontFamily: 'var(--font-mono)', fontSize: '11px' }}>
                      {msToTime(item.start_ms)} → {msToTime(item.end_ms)}
                    </td>
                    <td style={{ padding: '8px 12px', fontWeight: activeTab === 'word' ? 600 : 400, color: 'var(--color-text-primary)' }}>
                      {item.text}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
