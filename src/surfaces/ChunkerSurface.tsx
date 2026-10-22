// src/surfaces/ChunkerSurface.tsx
import React from 'react';
import { Button } from '../components/Button';

export interface ChunkerSurfaceProps {
  initialScript?: string;
}

export const ChunkerSurface: React.FC<ChunkerSurfaceProps> = ({ initialScript = '' }) => {
  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 2: Chia nhỏ Văn bản (Text Chunker)</h1>
          <p className="surface-subtitle">
            Kế thừa từ split-text. Tự động chia theo câu tiếng Trung (。？！), bảo toàn cặp ngoặc kép và tách theo Speaker.
          </p>
        </div>
      </div>

      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Văn bản kịch bản nạp vào</div>
        </div>
        <textarea
          className="textarea"
          rows={10}
          placeholder="Nội dung kịch bản..."
          defaultValue={initialScript}
          style={{ fontFamily: 'var(--font-mono)', fontSize: '13px' }}
        />
        <div style={{ display: 'flex', gap: '10px', marginTop: '14px' }}>
          <Button variant="primary">
            ✂️ Tự động tách Chunk (&le; 500 ký tự)
          </Button>
          <span style={{ fontSize: '12px', color: 'var(--color-text-tertiary)', alignSelf: 'center' }}>
            (Sẽ hoàn thiện đầy đủ trong Giai đoạn 2 của PLAN.md)
          </span>
        </div>
      </div>
    </div>
  );
};
