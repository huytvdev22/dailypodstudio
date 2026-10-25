// src/surfaces/CapCutSurface.tsx
// Trạm 4: CapCut Draft Parser & Xuất Subtitle - Tuân thủ Mục 8 Trạm 4 của design.md
import React, { useState } from 'react';
import { 
  Subtitles, 
  UploadCloud, 
  Copy, 
  Download, 
  ArrowRight, 
  AlertTriangle, 
  MessageSquare, 
  Type 
} from 'lucide-react';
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
      showToast(`Đã bóc tách ${res.summary.totalPhrases} câu thoại từ ${file.name}`);
    } catch (err: any) {
      setErrorMsg(`Lỗi phân tích file: ${err.message}`);
    }
  };

  const handleExportSrt = async (type: 'phrase' | 'word') => {
    const api = window.podcastStudioApi;
    if (!api || !parseResult) return;

    const content = type === 'phrase' ? parseResult.phraseSrt : parseResult.wordSrt;
    const defaultName = type === 'phrase' ? 'capcut_subtitles_phrase.srt' : 'capcut_subtitles_word.srt';

    const res = await api.saveSrtFile({ content, defaultName });
    if (res.success && res.filePath) {
      showToast(`Đã lưu file: ${res.filePath}`);
    }
  };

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
          <h1 className="surface-title flex-row gap-2">
            <Subtitles size={20} strokeWidth={2} className="text-accent" />
            <span>Trạm 4: CapCut Parser & Xuất Subtitle</span>
          </h1>
          <p className="surface-subtitle">
            Kế thừa từ capcut-parser. Kéo thả file draft_info.json để trích xuất phụ đề phrase-level và word-level thành file SRT chuẩn xác.
          </p>
        </div>
        <div className="flex-row gap-2">
          {onProceedToReview && (
            <Button
              variant="secondary"
              onClick={onProceedToReview}
              disabled={!parseResult}
              icon={<ArrowRight size={14} strokeWidth={2} />}
            >
              Chuyển sang Trạm 5: Nghe thử
            </Button>
          )}
        </div>
      </div>

      {/* 2. Dropzone Area kéo thả file */}
      <div
        className="surface-card text-center cursor-pointer"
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
          border: isDragging ? '2px dashed var(--color-accent)' : '2px dashed var(--color-border)',
          background: isDragging ? 'var(--color-surface-control-active)' : 'var(--color-canvas)',
          borderRadius: 'var(--radius-md)',
          padding: '36px 20px',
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
        <div className="flex-center" style={{ marginBottom: '10px' }}>
          <UploadCloud size={36} strokeWidth={1.5} className="text-accent" />
        </div>
        <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
          Kéo thả file draft_info.json của CapCut vào đây
        </div>
        <div className="text-muted text-xs" style={{ marginTop: '6px' }}>
          hoặc bấm để chọn file từ máy tính
        </div>
        {fileName && (
          <div style={{ marginTop: '12px' }} className="flex-row flex-center gap-2">
            <span className="badge badge-accent font-tabular font-mono">{fileName} ({fileSizeStr})</span>
          </div>
        )}
      </div>

      {/* Thông báo lỗi nếu có */}
      {errorMsg && (
        <div
          className="flex-row gap-2"
          style={{
            padding: '12px 16px',
            borderRadius: 'var(--radius-sm)',
            background: 'rgba(201, 74, 74, 0.12)',
            border: '1px solid var(--color-danger)',
            color: 'var(--color-danger)',
            fontSize: '13px',
            marginBottom: '16px',
          }}
        >
          <AlertTriangle size={15} strokeWidth={2} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 3. Kết quả phân tích & xem trước phụ đề */}
      {parseResult && (
        <div className="surface-card">
          <div className="card-header">
            <div className="flex-row gap-2">
              <div className="card-title">Kết Quả Bóc Tách Phụ Đề</div>
              <span className="badge badge-success font-tabular font-mono">
                {parseResult.summary.totalPhrases} câu ({parseResult.summary.totalDurationSec}s)
              </span>
              {parseResult.summary.hasWordTiming && (
                <span className="badge badge-accent font-tabular font-mono">{parseResult.summary.totalWords} chữ (Word Timing)</span>
              )}
            </div>

            {/* Các nút xuất file SRT */}
            <div className="flex-row gap-2">
              <Button 
                variant="secondary" 
                onClick={() => handleCopySrt(activeTab)}
                icon={<Copy size={13} strokeWidth={1.8} />}
              >
                Copy {activeTab === 'phrase' ? 'Phrase' : 'Word'} SRT
              </Button>
              <Button 
                variant="primary" 
                onClick={() => handleExportSrt('phrase')}
                icon={<Download size={13} strokeWidth={2} />}
              >
                Xuất Phrase SRT
              </Button>
              {parseResult.summary.hasWordTiming && (
                <Button 
                  variant="secondary" 
                  onClick={() => handleExportSrt('word')}
                  icon={<Download size={13} strokeWidth={1.8} />}
                >
                  Xuất Word SRT
                </Button>
              )}
            </div>
          </div>

          {/* Tabs chuyển đổi giữa Phrase và Word */}
          <div className="flex-row gap-2" style={{ marginBottom: '14px', borderBottom: '1px solid var(--color-border)', paddingBottom: '10px' }}>
            <button
              type="button"
              className={`button font-mono ${activeTab === 'phrase' ? 'button-primary' : 'button-secondary'}`}
              onClick={() => setActiveTab('phrase')}
              style={{ height: '30px', fontSize: '12px' }}
            >
              <MessageSquare size={13} strokeWidth={1.8} /> Phrase-level (Câu thoại: {parseResult.phrases.length})
            </button>
            <button
              type="button"
              className={`button font-mono ${activeTab === 'word' ? 'button-primary' : 'button-secondary'}`}
              onClick={() => setActiveTab('word')}
              disabled={!parseResult.summary.hasWordTiming}
              style={{ height: '30px', fontSize: '12px' }}
            >
              <Type size={13} strokeWidth={1.8} /> Word-level (Từng chữ: {parseResult.words.length})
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
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--color-surface-control)', borderBottom: '1px solid var(--color-border)' }}>
                  <th style={{ padding: '8px 12px', width: '50px', color: 'var(--color-text-muted)' }}>#</th>
                  <th style={{ padding: '8px 12px', width: '180px', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-mono)' }}>Timeline</th>
                  <th style={{ padding: '8px 12px', color: 'var(--color-text-primary)' }}>Nội dung Subtitle</th>
                </tr>
              </thead>
              <tbody>
                {(activeTab === 'phrase' ? parseResult.phrases : parseResult.words).map((item) => (
                  <tr
                    key={item.index}
                    style={{
                      borderBottom: '1px solid var(--color-border-subtle)',
                      transition: 'background 0.1s ease',
                    }}
                  >
                    <td className="font-tabular font-mono text-muted" style={{ padding: '8px 12px' }}>
                      {item.index}
                    </td>
                    <td className="font-tabular font-mono text-accent" style={{ padding: '8px 12px', fontSize: '11px' }}>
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
        <div className="toast font-mono">
          {toastMsg}
        </div>
      )}
    </div>
  );
};
