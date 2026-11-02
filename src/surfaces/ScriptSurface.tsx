// src/surfaces/ScriptSurface.tsx
// Bước 1: Kịch bản & Sync
import React, { useState, useMemo } from 'react';
import { 
  FileText, 
  RefreshCw, 
  Search, 
  Mail,
  Sliders,
  Workflow,
  Library,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import {
  GoogleUser,
  ConfigsData,
  SpeechProfilesData,
  ScenarioTemplate,
  ProjectData,
} from '../types';
import { Button } from '../components/Button';
import { WorkflowConfigurator } from '../components/WorkflowConfigurator';

export interface ScriptSurfaceProps {
  user: GoogleUser | null;
  configs: ConfigsData | null;
  profiles: SpeechProfilesData | null;
  project: ProjectData;
  isSyncing: boolean;
  onTriggerSync: () => void;
  onOpenSettings: () => void;
  onProjectUpdated: (project: ProjectData) => void;
  onNotify: (message: string) => void;
}

export const ScriptSurface: React.FC<ScriptSurfaceProps> = ({
  user,
  configs,
  profiles,
  project,
  isSyncing,
  onTriggerSync,
  onOpenSettings,
  onProjectUpdated,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'library' | 'workflow'>(
    'library',
  );
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [selectedTemplateTitle, setSelectedTemplateTitle] = useState<string>('');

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
  const workflowTasks = project.workflow?.tasks || [];
  const enabledWorkflowTasks = workflowTasks.filter(
    (task) => task.enabled,
  );
  const workflowFileKeys = new Set(
    Object.keys(project.workflow?.files || {}),
  );
  const scenarioIds = new Set(
    allTemplates.flatMap((template) => [
      String(template.id || template.title),
      template.title,
    ]),
  );
  const workflowIssueCount = workflowTasks.reduce((count, task) => {
    let taskIssues = 0;

    if (!scenarioIds.has(task.scenarioId)) {
      taskIssues += 1;
    }

    for (const mapping of Object.values(task.inputMappings || {})) {
      if (
        (mapping.source === 'project-file' ||
          mapping.source === 'project-file-path') &&
        (!mapping.fileKey || !workflowFileKeys.has(mapping.fileKey))
      ) {
        taskIssues += 1;
      }

      if (
        mapping.source === 'project-variable' &&
        !mapping.key
      ) {
        taskIssues += 1;
      }
    }

    for (const output of Object.values(task.outputs || {})) {
      if (!output.fileKey || !workflowFileKeys.has(output.fileKey)) {
        taskIssues += 1;
      }
    }

    return count + taskIssues;
  }, 0);
  const isWorkflowReady =
    workflowTasks.length > 0 && workflowIssueCount === 0;

  function handleSearchKeywordChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setSearchKeyword(event.target.value);
  }

  function handleSelectAllGroups() {
    setSelectedGroup('all');
  }

  function handleSelectGroup(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const group = event.currentTarget.dataset.group;
    if (group) {
      setSelectedGroup(group);
    }
  }

  function handleSelectTemplate(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    const templateTitle = event.currentTarget.dataset.templateTitle;
    if (templateTitle) {
      setSelectedTemplateTitle(templateTitle);
    }
  }

  function handleTabChange(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const tab = event.currentTarget.dataset.tab;
    if (tab === 'library' || tab === 'workflow') {
      setActiveTab(tab);
    }
  }

  return (
    <div className="surface-container">
      {/* 1. Header Surface */}
      <div className="surface-header">
        <div>
          <h1 className="surface-title flex-row gap-2">
            <FileText size={20} strokeWidth={2} className="text-accent" />
            <span>1. Kịch bản & Sync</span>
          </h1>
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

      <div
        className="surface-card"
        style={{
          padding: '6px',
          marginBottom: '18px',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '6px',
        }}
      >
        <button
          type="button"
          data-tab="library"
          className={`button ${
            activeTab === 'library'
              ? 'button-primary'
              : 'button-secondary'
          }`}
          onClick={handleTabChange}
          style={{
            minHeight: '42px',
            justifyContent: 'space-between',
            padding: '0 14px',
          }}
        >
          <span className="flex-row gap-2">
            <Library size={15} strokeWidth={1.9} />
            Thư viện kịch bản
          </span>
          <span className="badge badge-neutral font-tabular">
            {allTemplates.length}
          </span>
        </button>

        <button
          type="button"
          data-tab="workflow"
          className={`button ${
            activeTab === 'workflow'
              ? 'button-primary'
              : 'button-secondary'
          }`}
          onClick={handleTabChange}
          style={{
            minHeight: '42px',
            justifyContent: 'space-between',
            padding: '0 14px',
          }}
        >
          <span className="flex-row gap-2">
            <Workflow size={15} strokeWidth={1.9} />
            Cấu hình workflow
          </span>
          <span
            className={`badge ${
              isWorkflowReady
                ? 'badge-success'
                : workflowTasks.length > 0
                  ? 'badge-warning'
                  : 'badge-neutral'
            } font-tabular`}
          >
            {workflowTasks.length > 0
              ? `${enabledWorkflowTasks.length}/${workflowTasks.length} tác vụ`
              : 'Chưa cấu hình'}
          </span>
        </button>
      </div>

      {activeTab === 'library' ? (
        <>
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
            <span>Kịch bản đã đồng bộ từ Firestore</span>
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
                  onChange={handleSearchKeywordChange}
                  style={{ paddingLeft: '32px' }}
                />
                <Search size={14} strokeWidth={1.8} className="text-muted" style={{ position: 'absolute', left: '10px' }} />
              </div>

              <div className="flex-row gap-1" style={{ overflowX: 'auto' }}>
                <button
                  type="button"
                  className={`button ${selectedGroup === 'all' ? 'button-primary' : 'button-secondary'}`}
                  style={{ height: '32px', fontSize: '12px', padding: '0 10px' }}
                  onClick={handleSelectAllGroups}
                >
                  Tất cả ({allTemplates.length})
                </button>
                {groups.map((grp) => {
                  const count = allTemplates.filter((t) => (t.group || '').toLowerCase() === grp).length;
                  return (
                    <button
                      key={grp}
                      type="button"
                      data-group={grp}
                      className={`button ${selectedGroup === grp ? 'button-primary' : 'button-secondary'}`}
                      style={{ height: '32px', fontSize: '12px', padding: '0 10px', textTransform: 'uppercase' }}
                      onClick={handleSelectGroup}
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
                      data-template-title={tpl.title}
                      onClick={handleSelectTemplate}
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

          {/* 4. Cấu hình Giọng đọc AI Studio đã sync (speech_profiles) */}
          <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Cấu hình giọng Google AI Studio đã đồng bộ</div>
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
        </>
      ) : (
        <>
          <div
            className="surface-card flex-between"
            style={{ marginBottom: '14px' }}
          >
            <div className="flex-row gap-3">
              {isWorkflowReady ? (
                <CheckCircle2
                  size={20}
                  strokeWidth={2}
                  className="text-success"
                />
              ) : (
                <AlertTriangle
                  size={20}
                  strokeWidth={2}
                  className={
                    workflowTasks.length > 0
                      ? 'text-warning'
                      : 'text-muted'
                  }
                />
              )}
              <div>
                <div style={{ fontWeight: 600 }}>
                  {isWorkflowReady
                    ? 'Workflow đã sẵn sàng'
                    : workflowTasks.length > 0
                      ? 'Workflow cần hoàn thiện'
                      : 'Project chưa có workflow'}
                </div>
                <div
                  className="text-muted text-xs"
                  style={{ marginTop: '3px' }}
                >
                  {workflowTasks.length === 0
                    ? 'Thêm kịch bản từ thư viện, cấu hình biến và file đầu ra để bắt đầu.'
                    : `${enabledWorkflowTasks.length} tác vụ đang bật${
                        workflowIssueCount > 0
                          ? ` · ${workflowIssueCount} vấn đề cần xử lý`
                          : ' · Không phát hiện lỗi mapping cơ bản'
                      }.`}
                </div>
              </div>
            </div>
            <span
              className={`badge ${
                isWorkflowReady
                  ? 'badge-success'
                  : workflowTasks.length > 0
                    ? 'badge-warning'
                    : 'badge-neutral'
              } font-mono`}
            >
              {project.workflow?.templateName || 'Cấu hình riêng'}
            </span>
          </div>

          <WorkflowConfigurator
            configs={configs}
            project={project}
            onProjectUpdated={onProjectUpdated}
            onNotify={onNotify}
          />
        </>
      )}
    </div>
  );
};
