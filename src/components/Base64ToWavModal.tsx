// src/components/Base64ToWavModal.tsx
// Kế thừa 100% logic từ my-ytb-tool/public/tools/audio-base64-to-wav/logic.js
// Parse chuỗi data:audio/wav;base64,... hoặc file HTML chứa thẻ audio và tải file WAV
import React, { useState, useRef } from 'react';
import { Button } from './Button';

interface Base64ToWavModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDownloaded?: (savedPath: string) => void;
}

export const Base64ToWavModal: React.FC<Base64ToWavModalProps> = ({
  isOpen,
  onClose,
  onDownloaded,
}) => {
  const [tabMode, setTabMode] = useState<'string' | 'file'>('string');
  const [inputString, setInputString] = useState<string>('');
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [selectedFileMeta, setSelectedFileMeta] = useState<string>('');
  const [fileContent, setFileContent] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressText, setProgressText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Kết quả parse
  const [parseResult, setParseResult] = useState<{
    source: string;
    mimeType: string;
    dataUrl: string;
    rawInput: string;
    sizeFormatted: string;
    durationFormatted: string;
  } | null>(null);

  const [outputFileName, setOutputFileName] = useState<string>('output.wav');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  // Xử lý khi chọn file HTML
  const handleFile = (file: File) => {
    setErrorMsg(null);
    setSelectedFileName(file.name);
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(file.size) / Math.log(k));
    const sizeStr = parseFloat((file.size / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    setSelectedFileMeta(`${sizeStr} — ${file.type || 'text/html'}`);

    const reader = new FileReader();
    reader.onload = (e) => {
      const content = (e.target?.result as string) || '';
      setFileContent(content);
    };
    reader.onerror = () => {
      setErrorMsg('Không thể đọc file. Vui lòng thử lại.');
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleClearFile = () => {
    setSelectedFileName('');
    setSelectedFileMeta('');
    setFileContent('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    setParseResult(null);
  };

  const handleClearAll = () => {
    setInputString('');
    handleClearFile();
    setParseResult(null);
    setErrorMsg(null);
  };

  // Thực hiện phân tích dữ liệu (Parse)
  const handleParse = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;

    setErrorMsg(null);
    const rawToParse = tabMode === 'string' ? inputString.trim() : fileContent.trim();

    if (!rawToParse) {
      setErrorMsg(
        tabMode === 'string'
          ? 'Vui lòng dán chuỗi Base64 hoặc mã HTML vào ô nhập liệu.'
          : 'Vui lòng chọn hoặc kéo thả file HTML để phân tích.'
      );
      return;
    }

    setIsProcessing(true);
    setProgressText('Đang phân tích WAV header và trích xuất Base64...');

    try {
      const res = await api.parseBase64Audio(rawToParse);
      setParseResult({
        source: res.source,
        mimeType: res.mimeType,
        dataUrl: res.dataUrl,
        rawInput: rawToParse,
        sizeFormatted: res.sizeFormatted,
        durationFormatted: res.durationFormatted,
      });

      // Đặt tên mặc định dựa theo nguồn nếu có
      if (tabMode === 'file' && selectedFileName) {
        setOutputFileName(selectedFileName.replace(/\.[^/.]+$/, '') + '.wav');
      } else {
        setOutputFileName(`audio_${Date.now()}.wav`);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Không tìm thấy dữ liệu Base64 âm thanh hợp lệ.');
      setParseResult(null);
    } finally {
      setIsProcessing(false);
      setProgressText('');
    }
  };

  // Xử lý tải xuống file WAV qua hộp thoại Save Dialog macOS
  const handleDownload = async () => {
    const api = window.podcastStudioApi;
    if (!api || !parseResult) return;

    try {
      const cleanName = (outputFileName.trim() || 'output').replace(/\.wav$/i, '') + '.wav';
      const res = await api.convertBase64ToWav({
        rawInput: parseResult.rawInput,
        defaultName: cleanName,
      });

      if (res.success && res.outputFilePath) {
        if (onDownloaded) onDownloaded(res.outputFilePath);
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(`Lỗi khi lưu file: ${err.message}`);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10000,
        background: 'rgb(0 0 0 / 70%)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="surface-card"
        style={{
          width: '680px',
          maxWidth: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 20px 48px rgb(0 0 0 / 60%)',
          margin: 0,
          padding: '24px',
          overflowY: 'auto',
        }}
      >
        {/* Header Modal */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <div>
            <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
              🔄 Tiện Ích Chuyển Đổi Base64 ➔ WAV
            </h2>
            <p style={{ fontSize: '12px', margin: '4px 0 0', color: 'var(--color-text-secondary)' }}>
              Trích xuất âm thanh từ chuỗi Data URI, Base64 thuần hoặc thẻ audio trong file HTML.
            </p>
          </div>
          <button
            onClick={onClose}
            className="button button-ghost"
            style={{ padding: '4px 8px', fontSize: '16px', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>

        {/* Tab chuyển đổi: Dán chuỗi vs Chọn File */}
        <div
          style={{
            display: 'flex',
            gap: '8px',
            borderBottom: '1px solid var(--color-border)',
            paddingBottom: '8px',
            marginBottom: '16px',
          }}
        >
          <button
            className={`button ${tabMode === 'string' ? 'button-primary' : 'button-secondary'}`}
            style={{ fontSize: '12px', padding: '6px 14px' }}
            onClick={() => {
              setTabMode('string');
              setErrorMsg(null);
            }}
          >
            📝 Dán Chuỗi / HTML
          </button>
          <button
            className={`button ${tabMode === 'file' ? 'button-primary' : 'button-secondary'}`}
            style={{ fontSize: '12px', padding: '6px 14px' }}
            onClick={() => {
              setTabMode('file');
              setErrorMsg(null);
            }}
          >
            📁 Chọn / Kéo Thả File HTML
          </button>
        </div>

        {/* Nội dung Tab 1: Dán chuỗi */}
        {tabMode === 'string' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
            <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
              Dán chuỗi `data:audio/wav;base64,...`, chuỗi Base64 hoặc đoạn mã HTML chứa thẻ `&lt;audio&gt;`:
            </label>
            <textarea
              className="input"
              rows={5}
              placeholder="data:audio/wav;base64,UklGR... hoặc <audio src='data:audio/wav;base64,...'></audio>"
              value={inputString}
              onChange={(e) => {
                setInputString(e.target.value);
                setParseResult(null);
              }}
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '11px',
                lineHeight: '1.4',
                resize: 'vertical',
              }}
            />
          </div>
        )}

        {/* Nội dung Tab 2: Chọn File HTML */}
        {tabMode === 'file' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
            <input
              type="file"
              ref={fileInputRef}
              accept=".html,.htm,.txt"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleFile(e.target.files[0]);
                }
              }}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                  handleFile(e.dataTransfer.files[0]);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: `2px dashed ${isDragging ? 'var(--blue-300)' : 'var(--color-border-heavy)'}`,
                borderRadius: 'var(--radius-md)',
                padding: '24px',
                textAlign: 'center',
                cursor: 'pointer',
                background: isDragging ? 'var(--color-background-control-active)' : 'rgb(0 0 0 / 20%)',
                transition: 'all 0.2s ease',
              }}
            >
              <div style={{ fontSize: '24px', marginBottom: '8px' }}>📂</div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                Kéo thả file HTML vào đây, hoặc <span style={{ color: 'var(--blue-100)', textDecoration: 'underline' }}>bấm để chọn file</span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', marginTop: '4px' }}>
                Hỗ trợ file HTML/TXT chứa thẻ audio từ Google AI Studio hoặc web bất kỳ
              </div>
            </div>

            {selectedFileName && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-background-control)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                    📄 {selectedFileName}
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{selectedFileMeta}</div>
                </div>
                <button
                  onClick={handleClearFile}
                  className="button button-ghost"
                  style={{ fontSize: '11px', color: 'var(--color-danger)' }}
                >
                  Gỡ file
                </button>
              </div>
            )}
          </div>
        )}

        {/* Thông báo lỗi nếu có */}
        {errorMsg && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              background: 'rgb(240 82 82 / 10%)',
              border: '1px solid rgb(240 82 82 / 30%)',
              color: 'var(--color-danger)',
              fontSize: '12px',
              marginBottom: '16px',
            }}
          >
            ⚠️ {errorMsg}
          </div>
        )}

        {/* Thanh trạng thái đang xử lý */}
        {isProcessing && (
          <div style={{ fontSize: '12px', color: 'var(--blue-100)', marginBottom: '14px' }}>
            ⏳ {progressText}
          </div>
        )}

        {/* Nút hành động Parse & Clear */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
          <Button variant="primary" onClick={handleParse} disabled={isProcessing}>
            ⚡ Phân Tích & Chuẩn Bị Tải
          </Button>
          <Button variant="secondary" onClick={handleClearAll} disabled={isProcessing}>
            🗑 Xoá Làm Lại
          </Button>
        </div>

        {/* Card hiển thị Kết quả phân tích (Metadata & Audio Player & Tải xuống) */}
        {parseResult && (
          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-md)',
              background: 'rgb(64 201 119 / 6%)',
              border: '1px solid rgb(64 201 119 / 25%)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--green-100)' }}>
                ✅ Đã phân tích thành công WAV Audio!
              </span>
              <span className="badge badge-success">{parseResult.source}</span>
            </div>

            {/* Grid hiển thị thông số */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
              <div style={{ padding: '8px', background: 'rgb(0 0 0 / 20%)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '10px', color: 'var(--color-text-tertiary)' }}>Dung lượng</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                  💾 {parseResult.sizeFormatted}
                </div>
              </div>
              <div style={{ padding: '8px', background: 'rgb(0 0 0 / 20%)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '10px', color: 'var(--color-text-tertiary)' }}>Thời lượng ước tính</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                  ⏱️ {parseResult.durationFormatted}
                </div>
              </div>
              <div style={{ padding: '8px', background: 'rgb(0 0 0 / 20%)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '10px', color: 'var(--color-text-tertiary)' }}>Định dạng</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                  🎵 {parseResult.mimeType}
                </div>
              </div>
            </div>

            {/* Audio Preview Player */}
            <div>
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)', display: 'block', marginBottom: '4px' }}>
                Nghe thử âm thanh:
              </label>
              <audio
                controls
                src={parseResult.dataUrl}
                style={{ width: '100%', height: '36px', borderRadius: 'var(--radius-sm)' }}
              />
            </div>

            {/* Đặt tên file xuất & Nút Tải xuống */}
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
              <input
                type="text"
                className="input"
                value={outputFileName}
                onChange={(e) => setOutputFileName(e.target.value)}
                placeholder="Tên file (.wav)"
                style={{ height: '36px', flex: 1 }}
              />
              <Button variant="primary" onClick={handleDownload} style={{ height: '36px' }}>
                ⬇️ Tải Xuống File WAV
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
