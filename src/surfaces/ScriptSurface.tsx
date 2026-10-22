// src/surfaces/ScriptSurface.tsx
// Trạm 1: Tạo & Đồng bộ Kịch bản (Script Generation & Sync)
import React, { useState, useMemo } from 'react';
import { GoogleUser, ConfigsData, SpeechProfilesData, ScenarioTemplate } from '../types';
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
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [selectedTemplateTitle, setSelectedTemplateTitle] = useState<string>('');
  const [manualScript, setManualScript] = useState<string>('');

  // State cho Gemini AI Generator
  const [geminiTopic, setGeminiTopic] = useState<string>('');
  const [geminiChannel, setGeminiChannel] = useState<'cdp' | 'jdp' | 'spd'>('cdp');
  const [isGeneratingGemini, setIsGeneratingGemini] = useState<boolean>(false);
  const [geminiResult, setGeminiResult] = useState<string>('');
  const [geminiError, setGeminiError] = useState<string | null>(null);

  // 1. Chuẩn hóa toàn bộ 125 kịch bản từ Firestore
  const allTemplates: ScenarioTemplate[] = useMemo(() => {
    if (!configs) return [];

    // Trường hợp 1: Dạng mảng scenarioTemplates
    if (Array.isArray(configs.scenarioTemplates)) {
      return configs.scenarioTemplates;
    }

    // Trường hợp 2: Dạng Object Key-Value thực tế từ Firestore (125 kịch bản)
    const list: ScenarioTemplate[] = [];
    for (const [title, val] of Object.entries(configs)) {
      if (!val || typeof val !== 'object') continue;

      let promptText = '';
      if (typeof val === 'string') {
        promptText = val;
      } else if (val.questions && Array.isArray(val.questions) && val.questions[0]?.text) {
        promptText = val.questions[0].text;
      } else if (val.prompt) {
        promptText = val.prompt;
      }

      list.push({
        title,
        prompt: promptText,
        group: val.group || 'khác',
        questions: val.questions || [],
      });
    }

    return list;
  }, [configs]);

  // 2. Lấy danh sách các nhóm duy nhất
  const groups = useMemo(() => {
    const set = new Set<string>();
    allTemplates.forEach((t) => {
      if (t.group) set.add(t.group.toLowerCase());
    });
    return Array.from(set).sort();
  }, [allTemplates]);

  // 3. Lọc danh sách theo nhóm và từ khóa tìm kiếm
  const filteredTemplates = useMemo(() => {
    return allTemplates.filter((t) => {
      const matchGroup = selectedGroup === 'all' || (t.group || '').toLowerCase() === selectedGroup.toLowerCase();
      const matchSearch =
        !searchKeyword.trim() ||
        t.title.toLowerCase().includes(searchKeyword.toLowerCase()) ||
        t.prompt.toLowerCase().includes(searchKeyword.toLowerCase());
      return matchGroup && matchSearch;
    });
  }, [allTemplates, selectedGroup, searchKeyword]);

  // Kịch bản đang được chọn
  const activeTemplate = useMemo(() => {
    if (selectedTemplateTitle) {
      const found = allTemplates.find((t) => t.title === selectedTemplateTitle);
      if (found) return found;
    }
    return filteredTemplates[0] || null;
  }, [allTemplates, filteredTemplates, selectedTemplateTitle]);

  const allProfiles = Object.entries(profiles?.profiles || {});

  // Xử lý tạo kịch bản với Gemini
  const handleGenerateGemini = async () => {
    const api = window.podcastStudioApi;
    if (!api) return;
    if (!geminiTopic.trim()) {
      setGeminiError('Vui lòng nhập chủ đề podcast');
      return;
    }

    try {
      setIsGeneratingGemini(true);
      setGeminiError(null);
      const scriptText = await api.generateScriptWithGemini(geminiTopic.trim(), geminiChannel);
      if (scriptText) {
        setGeminiResult(scriptText);
      } else {
        setGeminiError('Không nhận được kịch bản từ Gemini.');
      }
    } catch (err: any) {
      setGeminiError(err.message || 'Lỗi khi tạo kịch bản với Gemini');
    } finally {
      setIsGeneratingGemini(false);
    }
  };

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
            <Button variant="secondary" onClick={onTriggerSync} disabled={isSyncing}>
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
          <div style={{ fontSize: '11px', color: 'var(--color-text-tertiary)', textTransform: 'uppercase', fontWeight: 600 }}>
            Tài khoản Google liên kết
          </div>
          <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--color-text-primary)', marginTop: '2px' }}>
            {user ? user.email : 'Chưa kết nối tài khoản'}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginTop: '4px' }}>
            Đã đồng bộ <strong style={{ color: 'var(--blue-100)' }}>{allTemplates.length}</strong> kịch bản &{' '}
            <strong style={{ color: 'var(--green-300)' }}>{allProfiles.length}</strong> cấu hình giọng nói AI Studio.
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
          <div className="badge badge-info">{allTemplates.length} kịch bản</div>
        </div>

        {allTemplates.length > 0 ? (
          <div>
            {/* Thanh tìm kiếm & Bộ lọc nhóm */}
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap' }}>
              <input
                type="text"
                className="input"
                placeholder="🔍 Tìm kịch bản theo tên hoặc nội dung..."
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                style={{ flex: 1, minWidth: '220px', height: '32px' }}
              />

              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto' }}>
                <button
                  className={`button ${selectedGroup === 'all' ? 'button-primary' : 'button-secondary'}`}
                  style={{ height: '32px', fontSize: '12px', padding: '0 10px' }}
                  onClick={() => setSelectedGroup('all')}
                >
                  Tất cả ({allTemplates.length})
                </button>
                {groups.map((grp) => {
                  const count = allTemplates.filter((t) => (t.group || '').toLowerCase() === grp).length;
                  return (
                    <button
                      key={grp}
                      className={`button ${selectedGroup === grp ? 'button-primary' : 'button-secondary'}`}
                      style={{ height: '32px', fontSize: '12px', padding: '0 10px', textTransform: 'uppercase' }}
                      onClick={() => setSelectedGroup(grp)}
                    >
                      {grp} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Layout 2 cột: Danh sách bên trái, Nội dung bên phải */}
            <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: '14px' }}>
              {/* Cột trái: Danh sách kịch bản */}
              <div
                style={{
                  maxHeight: '420px',
                  overflowY: 'auto',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  background: 'rgb(0 0 0 / 20%)',
                }}
              >
                {filteredTemplates.map((tpl) => {
                  const isSelected = activeTemplate?.title === tpl.title;
                  return (
                    <div
                      key={tpl.title}
                      onClick={() => setSelectedTemplateTitle(tpl.title)}
                      style={{
                        padding: '10px 12px',
                        cursor: 'pointer',
                        borderBottom: '1px solid var(--color-border-light)',
                        background: isSelected ? 'var(--color-background-control-active)' : 'transparent',
                        borderLeft: isSelected ? '3px solid var(--blue-300)' : '3px solid transparent',
                        transition: 'all 0.14s ease',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                        <span
                          style={{
                            fontSize: '12px',
                            fontWeight: isSelected ? 600 : 500,
                            color: isSelected ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {tpl.title}
                        </span>
                        {tpl.group && (
                          <span
                            className="badge"
                            style={{
                              fontSize: '9px',
                              padding: '1px 5px',
                              textTransform: 'uppercase',
                              background: 'var(--color-background-control)',
                              color: 'var(--color-text-tertiary)',
                              flexShrink: 0,
                            }}
                          >
                            {tpl.group}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {filteredTemplates.length === 0 && (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--color-text-tertiary)', fontSize: '12px' }}>
                    Không tìm thấy kịch bản phù hợp.
                  </div>
                )}
              </div>

              {/* Cột phải: Xem chi tiết kịch bản đang chọn */}
              <div>
                {activeTemplate ? (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--blue-100)' }}>
                        {activeTemplate.title}
                      </span>
                      <span className="badge badge-info">{activeTemplate.group || 'khác'}</span>
                    </div>

                    <textarea
                      className="textarea"
                      rows={14}
                      readOnly
                      value={activeTemplate.prompt || '(Kịch bản không có nội dung văn bản trực tiếp)'}
                      style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: '1.6' }}
                    />

                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
                      <Button
                        variant="primary"
                        disabled={!activeTemplate.prompt}
                        onClick={() => onSelectScriptForChunker(activeTemplate.prompt)}
                      >
                        👉 Chuyển sang Trạm 2: Chia câu (Chunker)
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div style={{ padding: '40px', textAlign: 'center', color: 'var(--color-text-tertiary)' }}>
                    Chọn một kịch bản ở danh sách bên trái để xem nội dung.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-text-tertiary)' }}>
            Chưa có kịch bản nào được đồng bộ. Hãy kết nối tài khoản Google và bấm "Đồng bộ từ Cloud".
          </div>
        )}
      </div>

      {/* 4. Tạo Kịch bản Podcast Mới Bằng Gemini AI */}
      <div className="surface-card" style={{ border: '1px solid var(--blue-300)', background: 'rgb(51 156 255 / 4%)' }}>
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '16px' }}>✨</span>
            <div className="card-title">Tạo Kịch bản Podcast Mới Bằng Gemini AI</div>
          </div>
          <span className="badge badge-info">gemini-2.5-flash</span>
        </div>

        <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', marginBottom: '14px' }}>
          Tự động sinh kịch bản đàm thoại 2 người với phong cách tự nhiên, đúng định dạng Speaker chuẩn bị cho AI Studio.
        </p>

        {/* Lựa chọn kênh và chủ đề */}
        <div style={{ display: 'grid', gridTemplateColumns: '180px 1fr auto', gap: '10px', alignItems: 'center', marginBottom: '12px' }}>
          {/* Chọn kênh */}
          <select
            className="input"
            value={geminiChannel}
            onChange={(e) => setGeminiChannel(e.target.value as 'cdp' | 'jdp' | 'spd')}
            style={{ height: '36px' }}
          >
            <option value="cdp">🇨🇳 CDP (Tiếng Trung)</option>
            <option value="jdp">🇯🇵 JDP (Tiếng Nhật)</option>
            <option value="spd">🇪🇸 SPD (Tây Ban Nha)</option>
          </select>

          {/* Ô nhập chủ đề */}
          <input
            type="text"
            className="input"
            placeholder="Nhập chủ đề podcast (VD: Đi ăn lẩu Haidilao, Thuê nhà ở Tokyo, Mua sắm...)"
            value={geminiTopic}
            onChange={(e) => setGeminiTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isGeneratingGemini) handleGenerateGemini();
            }}
            style={{ height: '36px' }}
          />

          {/* Nút bấm sinh */}
          <Button
            variant="primary"
            onClick={handleGenerateGemini}
            disabled={isGeneratingGemini || !geminiTopic.trim()}
          >
            {isGeneratingGemini ? '⏳ Đang viết kịch bản...' : '✨ Sinh Kịch Bản'}
          </Button>
        </div>

        {/* Thông báo lỗi nếu có */}
        {geminiError && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              background: 'rgb(250 66 62 / 12%)',
              border: '1px solid var(--red-300)',
              color: 'var(--red-300)',
              fontSize: '12px',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span>⚠️ {geminiError}</span>
            <Button variant="secondary" onClick={onOpenSettings} style={{ height: '26px', fontSize: '11px' }}>
              ⚙️ Mở Cài Đặt API Key
            </Button>
          </div>
        )}

        {/* Vùng hiển thị kịch bản được tạo */}
        {geminiResult && (
          <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--color-border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--blue-100)' }}>
                  Kịch bản đàm thoại được tạo ({geminiResult.length} ký tự):
                </span>
                <span className="badge badge-success">Sẵn sàng phân tách</span>
              </div>
              <Button
                variant="secondary"
                onClick={() => {
                  navigator.clipboard.writeText(geminiResult);
                }}
                style={{ height: '28px', fontSize: '11px' }}
              >
                📋 Copy
              </Button>
            </div>

            <textarea
              className="textarea"
              rows={8}
              value={geminiResult}
              onChange={(e) => setGeminiResult(e.target.value)}
              style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: '1.6' }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
              <Button
                variant="primary"
                onClick={() => onSelectScriptForChunker(geminiResult)}
              >
                👉 Chuyển sang Trạm 2: Chia câu (Chunker)
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 5. Nhập kịch bản trực tiếp (Tùy chọn) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Hoặc dán kịch bản trực tiếp tại đây</div>
        </div>
        <textarea
          className="textarea"
          rows={5}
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
                padding: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--blue-100)' }}>{name}</span>
                {name === profiles?.activeProfileName && <span className="badge badge-success">Mặc định</span>}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', lineHeight: '1.6' }}>
                <div>
                  <strong>Speaker 1:</strong> {profile.InputValue1 || 'N/A'} ({profile.Voice1 || 'N/A'})
                </div>
                <div>
                  <strong>Speaker 2:</strong> {profile.InputValue2 || 'N/A'} ({profile.Voice2 || 'N/A'})
                </div>
                {profile.scene && <div><strong>Scene:</strong> {profile.scene.slice(0, 50)}...</div>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
