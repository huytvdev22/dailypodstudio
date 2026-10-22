// src/surfaces/ScriptSurface.tsx
// Trạm 1: Tạo & Đồng bộ Kịch bản (Script Generation & Sync)
import React, { useState } from 'react';
import { GoogleUser, ConfigsData, SpeechProfilesData } from '../types';
import { Button } from '../components/Button';

export interface ScriptSurfaceProps {
  user: GoogleUser | null;
  configs: ConfigsData | null;
  profiles: SpeechProfilesData | null;
  isSyncing: boolean;
  onTriggerSync: () => void;
  onSelectScriptForChunker: (scriptText: string) => void;
  onOpenSettings: () => void;
}

export const ScriptSurface: React.FC<ScriptSurfaceProps> = ({
  user,
  configs,
  profiles,
  isSyncing,
  onTriggerSync,
  onSelectScriptForChunker,
  onOpenSettings,
}) => {
  const [selectedTemplateIndex, setSelectedTemplateIndex] = useState<number>(0);
  const [manualScript, setManualScript] = useState<string>('');

  const templates = configs?.scenarioTemplates || [];
  const currentTemplate = templates[selectedTemplateIndex];
  const allProfiles = Object.entries(profiles?.profiles || {});

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title">Trạm 1: Kịch bản & Đồng bộ Cloud</h1>
          <p className="surface-subtitle">
            Kế thừa trực tiếp từ Firestore (content-helper). Đồng bộ kịch bản và profile giọng AI Studio.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {user ? (
            <Button
              variant="secondary"
              onClick={onTriggerSync}
              disabled={isSyncing}
            >
              {isSyncing ? '⏳ Đang đồng bộ...' : '🔄 Đồng bộ từ Cloud'}
            </Button>
          ) : (
            <Button variant="primary" onClick={onOpenSettings}>
              🔑 Đăng nhập Google để Sync
            </Button>
          )}
        </div>
      </div>

      {/* 2. Banner Tài khoản Sync */}
      <div className="surface-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: '12px', color: 'var(--color-text-tertiary)', textTransform: 'uppercase', fontWeight: 600 }}>
            Tài khoản Google liên kết
          </div>
          <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--color-text-primary)', marginTop: '2px' }}>
            {user ? user.email : 'Chưa kết nối tài khoản'}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginTop: '4px' }}>
            Đã đồng bộ {templates.length} kịch bản & {allProfiles.length} cấu hình giọng nói AI Studio.
          </div>
        </div>
        {!user && (
          <Button variant="primary" onClick={onOpenSettings}>
            Kết nối ngay
          </Button>
        )}
      </div>

      {/* 3. Danh sách Kịch bản đã đồng bộ */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Kịch bản đã đồng bộ từ Firestore (configs)</div>
          <div className="badge badge-info">{templates.length} kịch bản</div>
        </div>

        {templates.length > 0 ? (
          <div>
            {/* Template Selector Tabs */}
            <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '10px', marginBottom: '14px' }}>
              {templates.map((tpl, idx) => (
                <button
                  key={idx}
                  className={`button ${idx === selectedTemplateIndex ? 'button-primary' : 'button-secondary'}`}
                  style={{ fontSize: '12px', height: '28px', whiteSpace: 'nowrap' }}
                  onClick={() => setSelectedTemplateIndex(idx)}
                >
                  {tpl.title || `Kịch bản #${idx + 1}`}
                </button>
              ))}
            </div>

            {/* Template Content Preview */}
            {currentTemplate && (
              <div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginBottom: '8px' }}>
                  <strong>Nội dung kịch bản:</strong>
                </div>
                <textarea
                  className="textarea"
                  rows={8}
                  readOnly
                  value={currentTemplate.prompt || ''}
                  style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: '1.5' }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
                  <Button
                    variant="primary"
                    onClick={() => onSelectScriptForChunker(currentTemplate.prompt)}
                  >
                    👉 Chuyển sang Trạm 2: Chia câu (Chunker)
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-text-tertiary)' }}>
            Chưa có kịch bản nào được đồng bộ. Hãy kết nối tài khoản Google và bấm "Đồng bộ từ Cloud".
          </div>
        )}
      </div>

      {/* 4. Nhập kịch bản trực tiếp (Tùy chọn) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Hoặc nhập kịch bản trực tiếp tại đây</div>
        </div>
        <textarea
          className="textarea"
          rows={6}
          placeholder="Dán kịch bản tiếng Trung (CDP), tiếng Nhật (JDP) hoặc tiếng Tây Ban Nha (SPD) vào đây..."
          value={manualScript}
          onChange={(e) => setManualScript(e.target.value)}
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
          <Button
            variant="primary"
            disabled={!manualScript.trim()}
            onClick={() => onSelectScriptForChunker(manualScript)}
          >
            👉 Chuyển sang Trạm 2: Chia câu (Chunker)
          </Button>
        </div>
      </div>

      {/* 5. Cấu hình Giọng đọc AI Studio đã sync (speech_profiles) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Cấu hình giọng Google AI Studio đã đồng bộ (speech_profiles)</div>
          <div className="badge badge-success">{allProfiles.length} profiles</div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '12px' }}>
          {allProfiles.map(([name, profile]) => (
            <div
              key={name}
              style={{
                background: 'var(--color-background-control)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-sm)',
                padding: '12px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--blue-100)' }}>{name}</span>
                {name === profiles?.activeProfileName && <span className="badge badge-success">Mặc định</span>}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', lineHeight: '1.6' }}>
                <div><strong>Speaker 1:</strong> {profile.InputValue1 || 'N/A'} ({profile.Voice1 || 'N/A'})</div>
                <div><strong>Speaker 2:</strong> {profile.InputValue2 || 'N/A'} ({profile.Voice2 || 'N/A'})</div>
                {profile.scene && <div><strong>Scene:</strong> {profile.scene.slice(0, 50)}...</div>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
