// src/components/Base64ToWavModal.tsx
// Kế thừa 100% logic từ my-ytb-tool/public/tools/audio-base64-to-wav/logic.js
// Parse chuỗi data:audio/wav;base64,... hoặc file HTML chứa thẻ audio và tải file WAV
import React, { useState, useRef } from 'react';
import { 
  FileAudio, 
  UploadCloud, 
  FileText, 
  Trash2, 
  Download, 
  Zap, 
  CheckCircle2, 
  AlertTriangle, 
  X 
} from 'lucide-react';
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
    reader.readAsText(file);
  };

  function handleClearFile() {
    setSelectedFileName('');
    setSelectedFileMeta('');
    setFileContent('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleClearAll() {
    setInputString('');
    handleClearFile();
    setParseResult(null);
    setErrorMsg(null);
  }

  // Thực hiện phân tích nội dung (dù là dạng chuỗi hay file)
  async function handleParse() {
    setErrorMsg(null);
    const rawToParse = tabMode === 'string' ? inputString.trim() : fileContent.trim();

    if (!rawToParse) {
      setErrorMsg(tabMode === 'string' ? 'Vui lòng dán chuỗi Base64 hoặc thẻ <audio>' : 'Vui lòng chọn một file HTML hợp lệ.');
      return;
    }

    setIsProcessing(true);
    setProgressText('Đang phân tích cú pháp chuỗi âm thanh Base64...');

    try {
      const api = window.podcastStudioApi;
      if (!api) {
        throw new Error('API PodcastStudio không khả dụng');
      }

      const res = await api.parseBase64Audio(rawToParse);

      if (!res.success) {
        throw new Error('Không tìm thấy dữ liệu âm thanh hợp lệ trong nội dung đã cung cấp.');
      }

      setParseResult({
        source: res.source,
        mimeType: res.mimeType,
        dataUrl: res.dataUrl,
        rawInput: rawToParse,
        sizeFormatted: res.sizeFormatted,
        durationFormatted: res.durationFormatted,
      });

      // Tạo tên file mặc định
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      setOutputFileName(`audio_${timestamp}.wav`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Lỗi khi phân tích chuỗi Base64');
      setParseResult(null);
    } finally {
      setIsProcessing(false);
    }
  }

  // Tải file WAV về máy
  async function handleDownload() {
    if (!parseResult) return;
    const api = window.podcastStudioApi;
    if (!api) return;

    try {
      setIsProcessing(true);
      setProgressText('Đang lưu file WAV...');

      const res = await api.convertBase64ToWav({
        rawInput: parseResult.rawInput,
        defaultName: outputFileName,
      });

      if (res.success && res.outputFilePath) {
        if (onDownloaded) onDownloaded(res.outputFilePath);
        onClose();
      } else {
        setErrorMsg('Không thể lưu file WAV.');
      }
    } catch (err: any) {
      setErrorMsg(`Lỗi lưu file: ${err.message}`);
    } finally {
      setIsProcessing(false);
    }
  }

  function handleOverlayClick(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function handleTabClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const mode = event.currentTarget.dataset.tabMode;
    if (mode === 'string' || mode === 'file') {
      setTabMode(mode);
    }
  }

  function handleInputStringChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setInputString(event.target.value);
  }

  function handleFileInputChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (file) {
      handleFile(file);
    }
  }

  function handleDragOver(
    event: React.DragEvent<HTMLDivElement>,
  ) {
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave() {
    setIsDragging(false);
  }

  function handleDrop(
    event: React.DragEvent<HTMLDivElement>,
  ) {
    event.preventDefault();
    setIsDragging(false);

    const file = event.dataTransfer.files?.[0];
    if (file) {
      handleFile(file);
    }
  }

  function handleOpenFilePicker() {
    fileInputRef.current?.click();
  }

  function handleOutputFileNameChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setOutputFileName(event.target.value);
  }

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        background: 'rgba(0, 0, 0, 0.75)',
        backdropFilter: 'blur(10px)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
      onClick={handleOverlayClick}
    >
      <div
        className="surface-card"
        style={{
          width: '640px',
          maxWidth: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-md)',
          padding: '24px',
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.6)',
        }}
      >
        {/* Header Modal */}
        <div className="card-header" style={{ marginBottom: '16px' }}>
          <div className="flex-row gap-2">
            <FileAudio size={18} strokeWidth={2} className="text-accent" />
            <div className="card-title" style={{ fontSize: '15px' }}>Chuyển Đổi Base64 Sang File WAV</div>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            title="Đóng modal"
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        {/* Tab switch: Nhập chuỗi | Chọn file */}
        <div className="flex-row gap-2" style={{ marginBottom: '16px', borderBottom: '1px solid var(--color-border)', paddingBottom: '10px' }}>
          <button
            type="button"
            data-tab-mode="string"
            className={`button font-mono ${tabMode === 'string' ? 'button-primary' : 'button-secondary'}`}
            onClick={handleTabClick}
            style={{ height: '30px', fontSize: '12px' }}
          >
            Nhập Chuỗi Base64
          </button>
          <button
            type="button"
            data-tab-mode="file"
            className={`button font-mono ${tabMode === 'file' ? 'button-primary' : 'button-secondary'}`}
            onClick={handleTabClick}
            style={{ height: '30px', fontSize: '12px' }}
          >
            Chọn File HTML / TXT
          </button>
        </div>

        {/* Nội dung Tab 1: Nhập chuỗi */}
        {tabMode === 'string' && (
          <div style={{ marginBottom: '16px' }}>
            <textarea
              className="textarea font-mono"
              rows={6}
              placeholder="Dán chuỗi data:audio/wav;base64,... hoặc thẻ <audio src='...'> vào đây..."
              value={inputString}
              onChange={handleInputStringChange}
              style={{ fontSize: '12px' }}
            />
          </div>
        )}

        {/* Nội dung Tab 2: Chọn File HTML */}
        {tabMode === 'file' && (
          <div className="flex-col gap-2" style={{ marginBottom: '16px' }}>
            <input
              type="file"
              ref={fileInputRef}
              accept=".html,.htm,.txt"
              style={{ display: 'none' }}
              onChange={handleFileInputChange}
            />
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={handleOpenFilePicker}
              style={{
                border: `2px dashed ${isDragging ? 'var(--color-accent)' : 'var(--color-border)'}`,
                borderRadius: 'var(--radius-md)',
                padding: '24px',
                textAlign: 'center',
                cursor: 'pointer',
                background: isDragging ? 'var(--color-surface-control-active)' : 'var(--color-canvas)',
                transition: 'all 0.2s ease',
              }}
            >
              <div className="flex-center" style={{ marginBottom: '8px' }}>
                <UploadCloud size={28} strokeWidth={1.5} className="text-accent" />
              </div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                Kéo thả file HTML vào đây, hoặc <span className="text-accent" style={{ textDecoration: 'underline' }}>bấm để chọn file</span>
              </div>
              <div className="text-muted text-xs" style={{ marginTop: '4px' }}>
                Hỗ trợ file HTML/TXT chứa thẻ audio từ Google AI Studio hoặc web bất kỳ
              </div>
            </div>

            {selectedFileName && (
              <div
                className="flex-between"
                style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-canvas)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div className="flex-row gap-2">
                  <FileText size={14} className="text-accent" />
                  <div>
                    <div className="font-mono text-xs" style={{ fontWeight: 600 }}>{selectedFileName}</div>
                    <div className="text-muted font-mono text-xs">{selectedFileMeta}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleClearFile}
                  className="icon-button text-danger"
                  title="Gỡ file"
                >
                  <Trash2 size={13} strokeWidth={1.8} />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Thông báo lỗi nếu có */}
        {errorMsg && (
          <div
            className="flex-row gap-2"
            style={{
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              background: 'rgba(201, 74, 74, 0.12)',
              border: '1px solid var(--color-danger)',
              color: 'var(--color-danger)',
              fontSize: '12px',
              marginBottom: '16px',
            }}
          >
            <AlertTriangle size={14} strokeWidth={2} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Thanh trạng thái đang xử lý */}
        {isProcessing && (
          <div className="font-mono text-accent text-xs" style={{ marginBottom: '14px' }}>
            {progressText}
          </div>
        )}

        {/* Nút hành động Parse & Clear */}
        <div className="flex-row gap-2" style={{ marginBottom: '16px' }}>
          <Button 
            variant="primary" 
            onClick={handleParse} 
            disabled={isProcessing}
            icon={<Zap size={13} strokeWidth={2} />}
          >
            Phân Tích & Chuẩn Bị Tải
          </Button>
          <Button 
            variant="secondary" 
            onClick={handleClearAll} 
            disabled={isProcessing}
            icon={<Trash2 size={13} strokeWidth={1.8} />}
          >
            Xoá Làm Lại
          </Button>
        </div>

        {/* Card hiển thị Kết quả phân tích */}
        {parseResult && (
          <div
            className="flex-col gap-3"
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(64, 145, 108, 0.08)',
              border: '1px solid var(--color-success)',
            }}
          >
            <div className="flex-between">
              <span className="flex-row gap-1 font-mono text-xs" style={{ fontWeight: 700, color: 'var(--color-success)' }}>
                <CheckCircle2 size={13} strokeWidth={2} /> Đã phân tích thành công WAV Audio!
              </span>
              <span className="badge badge-success font-mono">{parseResult.source}</span>
            </div>

            {/* Grid hiển thị thông số */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
              <div style={{ padding: '8px', background: 'var(--color-canvas)', borderRadius: 'var(--radius-sm)' }}>
                <div className="text-muted font-mono text-xs">Dung lượng</div>
                <div className="font-tabular font-mono text-xs" style={{ fontWeight: 600 }}>
                  {parseResult.sizeFormatted}
                </div>
              </div>
              <div style={{ padding: '8px', background: 'var(--color-canvas)', borderRadius: 'var(--radius-sm)' }}>
                <div className="text-muted font-mono text-xs">Thời lượng</div>
                <div className="font-tabular font-mono text-xs" style={{ fontWeight: 600 }}>
                  {parseResult.durationFormatted}
                </div>
              </div>
              <div style={{ padding: '8px', background: 'var(--color-canvas)', borderRadius: 'var(--radius-sm)' }}>
                <div className="text-muted font-mono text-xs">Định dạng</div>
                <div className="font-mono text-xs" style={{ fontWeight: 600 }}>
                  {parseResult.mimeType}
                </div>
              </div>
            </div>

            {/* Audio Preview Player */}
            <div>
              <label className="text-muted font-mono text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                Nghe thử âm thanh:
              </label>
              <audio
                controls
                src={parseResult.dataUrl}
                style={{ width: '100%', height: '36px', borderRadius: 'var(--radius-sm)' }}
              />
            </div>

            {/* Đặt tên file xuất & Nút Tải xuống */}
            <div className="flex-row gap-2" style={{ marginTop: '4px' }}>
              <input
                type="text"
                className="input font-mono"
                value={outputFileName}
                onChange={handleOutputFileNameChange}
                placeholder="Tên file (.wav)"
                style={{ height: '34px', flex: 1 }}
              />
              <Button 
                variant="primary" 
                onClick={handleDownload} 
                icon={<Download size={13} strokeWidth={2} />}
                style={{ height: '34px' }}
              >
                Tải Xuống File WAV
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
