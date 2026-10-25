// src/surfaces/ScriptSurface.tsx
// Trạm 1: Tạo & Đồng bộ Kịch bản (Script Generation & Sync)
import React, { useState, useMemo } from 'react';
import { 
  FileText, 
  RefreshCw, 
  Search, 
  ArrowRight, 
  Zap, 
  AlertCircle, 
  Copy, 
  Mail,
  Sliders
} from 'lucide-react';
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

  // 1. Chuẩn hóa toàn bộ kịch bản từ Firestore
  const allTemplates: ScenarioTemplate[] = useMemo(() => {
    if (!configs) return [];

    if (Array.isArray(configs.scenarioTemplates)) {
      return configs.scenarioTemplates;
    }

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

  // 3. Lọc danh sách theo nhóm và từ khóa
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
          <h1 className="surface-title flex-row gap-2">
            <FileText size={20} strokeWidth={2} className="text-accent" />
            <span>Trạm 1: Kịch Bản & Đồng Bộ Cloud</span>
          </h1>
          <p className="surface-subtitle">
            Kế thừa trực tiếp từ Firestore (content-helper). Đồng bộ kịch bản và profile giọng AI Studio.
          </p>
        </div>
        <div className="flex-row gap-2">
          {user ? (
            <Button 
              variant="secondary" 
              onClick={onTriggerSync} 
              disabled={isSyncing}
              icon={<RefreshCw size={14} strokeWidth={1.8} className={isSyncing ? 'state-pulse' : ''} />}
            >
              {isSyncing ? 'Đang đồng bộ...' : 'Đồng bộ từ Cloud'}
            </Button>
          ) : (
            <Button 
              variant="primary" 
              onClick={onOpenSettings}
              icon={<Mail size={14} strokeWidth={1.8} />}
            >
              Kết nối Email để Sync
            </Button>
          )}
        </div>
      </div>

      {/* 2. Banner Tài khoản Sync */}
      <div className="surface-card flex-between">
        <div>
          <div className="text-muted text-xs uppercase font-mono">
            Email kết nối Firestore
          </div>
          <div className="font-mono text-base" style={{ marginTop: '2px', fontWeight: 600 }}>
            {user ? user.email : 'Chưa kết nối email'}
          </div>
          <div className="text-muted text-xs" style={{ marginTop: '4px' }}>
            Đã đồng bộ <strong className="text-accent font-tabular font-mono">{allTemplates.length}</strong> kịch bản &{' '}
            <strong className="text-success font-tabular font-mono">{allProfiles.length}</strong> cấu hình giọng nói AI Studio.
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
          <div className="card-title flex-row gap-2">
            <Sliders size={16} strokeWidth={1.8} />
            <span>Kịch bản đã đồng bộ từ Firestore (configs)</span>
          </div>
          <span className="badge badge-accent font-tabular font-mono">{allTemplates.length} kịch bản</span>
        </div>

        {allTemplates.length > 0 ? (
          <div>
            {/* Thanh tìm kiếm & Bộ lọc nhóm */}
            <div className="flex-row gap-2" style={{ marginBottom: '14px', flexWrap: 'wrap' }}>
              <div className="flex-row" style={{ flex: 1, minWidth: '220px', position: 'relative' }}>
                <input
                  type="text"
                  className="input font-ui"
                  placeholder="Tìm kịch bản theo tên hoặc nội dung..."
                  value={searchKeyword}
                  onChange={(e) => setSearchKeyword(e.target.value)}
                  style={{ paddingLeft: '32px' }}
                />
                <Search size={14} strokeWidth={1.8} className="text-muted" style={{ position: 'absolute', left: '10px' }} />
              </div>

              <div className="flex-row gap-1" style={{ overflowX: 'auto' }}>
                <button
                  type="button"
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
                      type="button"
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
                  background: 'var(--color-canvas)',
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
                        borderBottom: '1px solid var(--color-border-subtle)',
                        background: isSelected ? 'var(--color-surface-control-active)' : 'transparent',
                        borderLeft: isSelected ? '3px solid var(--color-accent)' : '3px solid transparent',
                        transition: 'all 0.14s ease',
                      }}
                    >
                      <div className="flex-between gap-1">
                        <span
                          style={{
                            fontSize: '12.5px',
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
                          <span className="badge badge-neutral font-mono" style={{ fontSize: '10px', textTransform: 'uppercase' }}>
                            {tpl.group}
                          </span>
                        )}
                      </div>
                      <div
                        className="text-muted font-mono"
                        style={{
                          fontSize: '11px',
                          marginTop: '4px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {tpl.prompt ? tpl.prompt.slice(0, 60) : 'Chưa có prompt'}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Cột phải: Xem trước nội dung kịch bản */}
              <div
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '16px',
                  background: 'var(--color-canvas)',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {activeTemplate ? (
                  <div className="flex-col gap-2" style={{ height: '100%' }}>
                    <div className="flex-between">
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 600 }}>{activeTemplate.title}</div>
                        <div className="text-muted font-mono text-xs">
                          Nhóm: <span className="text-accent">{activeTemplate.group || 'N/A'}</span>
                        </div>
                      </div>
                      <span className="badge badge-neutral font-tabular font-mono">
                        {activeTemplate.prompt ? activeTemplate.prompt.length : 0} ký tự
                      </span>
                    </div>

                    <textarea
                      className="textarea font-mono"
                      rows={12}
                      readOnly
                      value={activeTemplate.prompt}
                      style={{ fontSize: '12px', lineHeight: '1.6', flex: 1 }}
                    />

                    <div className="flex-row" style={{ justifyContent: 'flex-end', marginTop: '10px' }}>
                      <Button
                        variant="primary"
                        disabled={!activeTemplate.prompt}
                        onClick={() => onSelectScriptForChunker(activeTemplate.prompt)}
                        icon={<ArrowRight size={14} strokeWidth={2} />}
                      >
                        Chuyển sang Trạm 2: Chia câu (Chunker)
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="text-muted text-center" style={{ padding: '40px' }}>
                    Chọn một kịch bản ở danh sách bên trái để xem nội dung.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-muted text-center" style={{ padding: '24px 0' }}>
            Chưa có kịch bản nào được đồng bộ. Hãy kết nối tài khoản Google và bấm "Đồng bộ từ Cloud".
          </div>
        )}
      </div>

      {/* 4. Tạo Kịch bản Podcast Mới Bằng Gemini AI */}
      <div className="surface-card card-highlight-accent">
        <div className="card-header">
          <div className="card-title flex-row gap-2">
            <Zap size={16} strokeWidth={2} className="text-accent" />
            <span>Tạo Kịch Bản Mới Bằng Gemini AI</span>
          </div>
          <span className="badge badge-accent font-mono">gemini-2.5-flash</span>
        </div>

        <p className="text-muted text-xs" style={{ marginBottom: '14px' }}>
          Tự động sinh kịch bản đàm thoại 2 người với phong cách tự nhiên, đúng định dạng Speaker chuẩn bị cho AI Studio.
        </p>

        {/* Lựa chọn kênh và chủ đề */}
        <div style={{ display: 'grid', gridTemplateColumns: '180px 1fr auto', gap: '10px', alignItems: 'center', marginBottom: '12px' }}>
          <select
            className="select font-ui"
            value={geminiChannel}
            onChange={(e) => setGeminiChannel(e.target.value as 'cdp' | 'jdp' | 'spd')}
            style={{ height: '34px' }}
          >
            <option value="cdp">CDP (Tiếng Trung)</option>
            <option value="jdp">JDP (Tiếng Nhật)</option>
            <option value="spd">SPD (Tây Ban Nha)</option>
          </select>

          <input
            type="text"
            className="input font-ui"
            placeholder="Nhập chủ đề podcast (VD: Đi ăn lẩu Haidilao, Thuê nhà ở Tokyo, Mua sắm...)"
            value={geminiTopic}
            onChange={(e) => setGeminiTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isGeneratingGemini) handleGenerateGemini();
            }}
            style={{ height: '34px' }}
          />

          <Button
            variant="primary"
            onClick={handleGenerateGemini}
            disabled={isGeneratingGemini || !geminiTopic.trim()}
            icon={<Zap size={14} strokeWidth={2} />}
          >
            {isGeneratingGemini ? 'Đang viết kịch bản...' : 'Sinh Kịch Bản'}
          </Button>
        </div>

        {/* Thông báo lỗi nếu có */}
        {geminiError && (
          <div
            className="flex-between"
            style={{
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              background: 'rgba(201, 74, 74, 0.12)',
              border: '1px solid var(--color-danger)',
              color: 'var(--color-danger)',
              fontSize: '12px',
              marginBottom: '12px',
            }}
          >
            <span className="flex-row gap-1">
              <AlertCircle size={14} strokeWidth={1.8} /> {geminiError}
            </span>
            <Button variant="secondary" onClick={onOpenSettings} style={{ height: '26px', fontSize: '11px' }}>
              Mở Cài Đặt API Key
            </Button>
          </div>
        )}

        {/* Vùng hiển thị kịch bản được tạo */}
        {geminiResult && (
          <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--color-border)' }}>
            <div className="flex-between" style={{ marginBottom: '8px' }}>
              <div className="flex-row gap-2">
                <span className="text-accent font-mono text-xs" style={{ fontWeight: 600 }}>
                  Kịch bản đàm thoại được tạo ({geminiResult.length} ký tự):
                </span>
                <span className="badge badge-success font-mono">Sẵn sàng phân tách</span>
              </div>
              <Button
                variant="secondary"
                onClick={() => navigator.clipboard.writeText(geminiResult)}
                icon={<Copy size={13} strokeWidth={1.8} />}
                style={{ height: '28px', fontSize: '11px' }}
              >
                Sao chép
              </Button>
            </div>

            <textarea
              className="textarea font-mono"
              rows={8}
              value={geminiResult}
              onChange={(e) => setGeminiResult(e.target.value)}
              style={{ fontSize: '12px', lineHeight: '1.6' }}
            />

            <div className="flex-row" style={{ justifyContent: 'flex-end', marginTop: '10px' }}>
              <Button
                variant="primary"
                onClick={() => onSelectScriptForChunker(geminiResult)}
                icon={<ArrowRight size={14} strokeWidth={2} />}
              >
                Chuyển sang Trạm 2: Chia câu (Chunker)
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 5. Nhập kịch bản trực tiếp */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Hoặc dán kịch bản trực tiếp tại đây</div>
        </div>
        <textarea
          className="textarea font-mono"
          rows={5}
          placeholder="Dán kịch bản tiếng Trung (CDP), tiếng Nhật (JDP) hoặc tiếng Tây Ban Nha (SPD) vào đây..."
          value={manualScript}
          onChange={(e) => setManualScript(e.target.value)}
          style={{ fontSize: '12px' }}
        />
        <div className="flex-row" style={{ justifyContent: 'flex-end', marginTop: '12px' }}>
          <Button
            variant="primary"
            disabled={!manualScript.trim()}
            onClick={() => onSelectScriptForChunker(manualScript)}
            icon={<ArrowRight size={14} strokeWidth={2} />}
          >
            Chuyển sang Trạm 2: Chia câu (Chunker)
          </Button>
        </div>
      </div>

      {/* 6. Cấu hình Giọng đọc AI Studio đã sync (speech_profiles) */}
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Cấu hình giọng Google AI Studio đã đồng bộ (speech_profiles)</div>
          <div className="badge badge-success font-tabular font-mono">{allProfiles.length} profiles</div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '12px' }}>
          {allProfiles.map(([name, profile]) => (
            <div
              key={name}
              style={{
                background: 'var(--color-canvas)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-sm)',
                padding: '12px',
              }}
            >
              <div className="flex-between" style={{ marginBottom: '6px' }}>
                <span className="text-accent font-mono" style={{ fontWeight: 600, fontSize: '13px' }}>{name}</span>
                {name === profiles?.activeProfileName && <span className="badge badge-success font-mono">Mặc định</span>}
              </div>
              <div className="text-muted font-mono" style={{ fontSize: '11px', lineHeight: '1.6' }}>
                <div>
                  <strong className="text-primary">Speaker 1:</strong> {profile.InputValue1 || 'N/A'} ({profile.Voice1 || 'N/A'})
                </div>
                <div>
                  <strong className="text-primary">Speaker 2:</strong> {profile.InputValue2 || 'N/A'} ({profile.Voice2 || 'N/A'})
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
