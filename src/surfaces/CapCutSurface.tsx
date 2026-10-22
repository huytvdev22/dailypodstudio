// src/surfaces/CapCutSurface.tsx
import React from 'react';

export const CapCutSurface: React.FC = () => {
  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 4: CapCut Draft Parser & Xuất Subtitle</h1>
          <p className="surface-subtitle">
            Kế thừa từ capcut-parser. Kéo thả file draft_info.json để trích xuất phụ đề phrase-level và word-level.
          </p>
        </div>
      </div>
      <div className="surface-card">
        <div style={{ textAlign: 'center', padding: '36px 0', color: 'var(--color-text-secondary)' }}>
          <div style={{ fontSize: '32px', marginBottom: '12px' }}>🎬</div>
          <div style={{ fontWeight: 600, fontSize: '15px' }}>Trạm 4: CapCut Parser</div>
          <div style={{ fontSize: '12px', color: 'var(--color-text-tertiary)', marginTop: '4px' }}>
            Sẽ triển khai trong Giai đoạn 4 theo lộ trình PLAN.md.
          </div>
        </div>
      </div>
    </div>
  );
};
