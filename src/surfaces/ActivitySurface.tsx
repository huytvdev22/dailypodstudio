// src/surfaces/ActivitySurface.tsx
import React, { useState, useEffect } from 'react';
import { 
  Activity, 
  RotateCcw,
  Copy,
  BarChart3,
  CheckCircle2
} from 'lucide-react';
import { EpisodeMeta } from '../types';
import { Button } from '../components/Button';

export interface ActivitySurfaceProps {
  onNotify?: (msg: string) => void;
}

export const ActivitySurface: React.FC<ActivitySurfaceProps> = ({ onNotify }) => {
  const [episodes, setEpisodes] = useState<EpisodeMeta[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const loadEpisodes = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    setIsLoading(true);
    try {
      const data = await api.getEpisodes();
      setEpisodes(data || []);
    } catch (err: any) {
      if (onNotify) onNotify(`Lỗi tải danh sách lịch sử: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadEpisodes();
  }, []);

  // Tổng hợp dữ liệu thống kê từ các episode gần nhất
  const allResults = episodes.flatMap((ep) => ep.results || []);
  const totalChunks = allResults.length;
  const totalBytes = allResults.reduce((acc, curr) => acc + (curr.sizeBytes || 0), 0);
  const totalDurationSec = allResults.reduce((acc, curr) => acc + (curr.duration || 0), 0);
  const avgDurationMs = totalChunks > 0 ? Math.round((totalDurationSec / totalChunks) * 1000) : 0;

  const handleCopySummary = () => {
    const text = `Podcast Studio Trace Summary:\n- Tổng chunks: ${totalChunks}\n- Tổng dung lượng: ${(totalBytes / 1024 / 1024).toFixed(2)} MB\n- Tổng thời lượng: ${totalDurationSec.toFixed(1)}s\n- Thời lượng trung bình: ${avgDurationMs}ms/chunk`;
    navigator.clipboard.writeText(text);
    if (onNotify) onNotify('Đã sao chép báo cáo Trace vào Clipboard!');
  };

  return (
    <div className="surface-container">
      {/* 1. Header */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Activity size={20} strokeWidth={2} className="text-accent" />
            <span>Trạm 6: Vết Hoạt Động & Chẩn Đoán (Trace Activity Explorer)</span>
          </h1>
          <p className="surface-subtitle">
            Theo dõi dòng thời gian waterfall, độ trễ mili-giây, dung lượng byte và tính ổn định của từng chunk
          </p>
        </div>
        <div className="flex-row gap-2">
          <Button 
            variant="secondary" 
            onClick={loadEpisodes} 
            disabled={isLoading}
            icon={<RotateCcw size={14} strokeWidth={1.8} />}
          >
            Làm mới
          </Button>
          <Button 
            variant="secondary" 
            onClick={handleCopySummary}
            icon={<Copy size={14} strokeWidth={1.8} />}
          >
            Sao chép số liệu
          </Button>
        </div>
      </div>

      {/* 2. Thẻ số liệu kỹ thuật tổng quan (Metrics Cards) */}
      <div className="surface-card flex-between">
        <div className="flex-col gap-1">
          <span className="text-muted text-xs">TỔNG CHUNKS RENDER</span>
          <span className="font-tabular text-title font-mono text-accent">{totalChunks}</span>
        </div>
        <div className="flex-col gap-1">
          <span className="text-muted text-xs">DUNG LƯỢNG AUDIO ĐÃ SINH</span>
          <span className="font-tabular text-title font-mono">
            {(totalBytes / 1024 / 1024).toFixed(2)} <span className="text-xs text-muted">MB</span>
          </span>
        </div>
        <div className="flex-col gap-1">
          <span className="text-muted text-xs">TỔNG THỜI LƯỢNG PHÁT</span>
          <span className="font-tabular text-title font-mono">
            {totalDurationSec.toFixed(1)} <span className="text-xs text-muted">giây</span>
          </span>
        </div>
        <div className="flex-col gap-1">
          <span className="text-muted text-xs">ĐỘ DÀI TRUNG BÌNH</span>
          <span className="font-tabular text-title font-mono">
            {avgDurationMs} <span className="text-xs text-muted">ms / chunk</span>
          </span>
        </div>
      </div>

      {/* 3. Dòng thời gian chi tiết từng Chunk (Waterfall Timeline) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title flex-row gap-2">
            <BarChart3 size={16} strokeWidth={1.8} />
            <span>Biểu Đồ Thực Thi Chi Tiết (Waterfall View)</span>
          </div>
          <span className="badge badge-accent font-tabular">{allResults.length} mẩu ghi</span>
        </div>

        {allResults.length === 0 ? (
          <div className="flex-col flex-center gap-2 text-muted" style={{ padding: '40px 0' }}>
            <Activity size={32} strokeWidth={1.5} className="text-muted" />
            <span>Chưa có dữ liệu mẻ chạy nào. Hãy hoàn thành một đợt render ở Trạm 3.</span>
          </div>
        ) : (
          <div className="trace-timeline">
            {allResults.map((chunk, index) => {
              const maxDuration = 30; // giả định tối đa 30s để tính % bar
              const durationSec = chunk.duration || 0;
              const fillPercent = Math.min(100, Math.max(8, (durationSec / maxDuration) * 100));

              return (
                <div key={`${chunk.chunkFileName}-${index}`} className="trace-item">
                  <span className="font-tabular font-mono text-muted text-xs" style={{ minWidth: '70px' }}>
                    #{chunk.sequence} [{chunk.speaker || 'Voice'}]
                  </span>

                  <span className="font-mono text-xs" style={{ minWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={chunk.chunkFileName}>
                    {chunk.chunkFileName}
                  </span>

                  <div className="trace-bar-bg">
                    <div 
                      className="trace-bar-fill is-success" 
                      style={{ width: `${fillPercent}%` }} 
                    />
                  </div>

                  <span className="font-tabular font-mono text-xs" style={{ minWidth: '65px', textAlign: 'right' }}>
                    {durationSec.toFixed(1)}s
                  </span>

                  <span className="font-tabular font-mono text-muted text-xs" style={{ minWidth: '75px', textAlign: 'right' }}>
                    {chunk.sizeFormatted || `${Math.round(chunk.sizeBytes / 1024)} KB`}
                  </span>

                  <span className="badge badge-success font-tabular">
                    <CheckCircle2 size={11} strokeWidth={2} /> OK
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
