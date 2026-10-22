// src/surfaces/AiStudioSurface.tsx
import React from 'react';

export const AiStudioSurface: React.FC = () => {
  return (
    <div className="surface-container">
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 3: Sinh Audio AI Studio</h1>
          <p className="surface-subtitle">
            Kế thừa từ GoogleAIStudioSpeechPanel. Tự động hóa qua Playwright CDP + WebContentsView.
          </p>
        </div>
      </div>
      <div className="surface-card">
        <div style={{ textAlign: 'center', padding: '36px 0', color: 'var(--color-text-secondary)' }}>
          <div style={{ fontSize: '32px', marginBottom: '12px' }}>🎙️</div>
          <div style={{ fontWeight: 600, fontSize: '15px' }}>Trạm 3: Tự động hóa Google AI Studio</div>
          <div style={{ fontSize: '12px', color: 'var(--color-text-tertiary)', marginTop: '4px' }}>
            Sẽ triển khai trong Giai đoạn 3 (Nạp chunk, theo dõi tiến trình, trích xuất Base64 audio).
          </div>
        </div>
      </div>
    </div>
  );
};
