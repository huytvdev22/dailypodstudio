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
  Library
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
import styles from './ScriptSurface.module.css';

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
    'workflow',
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
    <div className={`surface-container ${styles.page}`}>
      {/* 1. Header Surface */}
      <div className={`surface-header ${styles.header}`}>
        <div>
          <h1 className="surface-title flex-row gap-2">
            <FileText
              size={17}
              strokeWidth={2}
              className="text-accent"
            />
            <span>1. Kịch bản & Sync</span>
          </h1>
        </div>
        <div className={styles.headerActions}>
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

      <div className={styles.tabs}>
        <button
          type="button"
          data-tab="workflow"
          onClick={handleTabChange}
          className={`${styles.tab} ${
            activeTab === 'workflow' ? styles.tabActive : ''
          }`}
        >
          <Workflow size={15} strokeWidth={1.9} />
          <span>Cấu hình workflow</span>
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

        <button
          type="button"
          data-tab="library"
          onClick={handleTabChange}
          className={`${styles.tab} ${
            activeTab === 'library' ? styles.tabActive : ''
          }`}
        >
          <Library size={15} strokeWidth={1.9} />
          <span>Thư viện đã đồng bộ</span>
          <span className="badge badge-neutral font-tabular">
            {allTemplates.length}
          </span>
        </button>
      </div>

      {activeTab === 'library' ? (
        <>
          {/* 2. Banner Tài khoản Sync */}
          <div className={`surface-card ${styles.syncCard}`}>
            <div>
              <div className="text-muted text-xs uppercase font-mono">
                Email kết nối Firestore
              </div>
              <div className={`font-mono text-base ${styles.syncEmail}`}>
                {user ? user.email : 'Chưa kết nối email'}
              </div>
              <div className={`text-muted text-xs ${styles.syncSummary}`}>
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
          <div className={`surface-card ${styles.libraryCard}`}>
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
            <div className={styles.libraryToolbar}>
              <div className={styles.searchField}>
                <input
                  type="text"
                  className={`input font-ui ${styles.searchInput}`}
                  placeholder="Tìm kịch bản theo tên hoặc nội dung..."
                  value={searchKeyword}
                  onChange={handleSearchKeywordChange}
                />
                <Search
                  size={14}
                  strokeWidth={1.8}
                  className={styles.searchIcon}
                />
              </div>

              <div className={styles.groupFilters}>
                <button
                  type="button"
                  className={`button ${styles.groupButton} ${
                    selectedGroup === 'all'
                      ? 'button-primary'
                      : 'button-secondary'
                  }`}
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
                      className={`button ${styles.groupButton} ${
                        styles.groupButtonNamed
                      } ${
                        selectedGroup === grp
                          ? 'button-primary'
                          : 'button-secondary'
                      }`}
                      onClick={handleSelectGroup}
                    >
                      {grp} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Layout 2 cột: Danh sách bên trái, Nội dung bên phải */}
            <div className={styles.templateWorkspace}>
              {/* Cột trái: Danh sách kịch bản */}
              <div className={styles.templateList}>
                {filteredTemplates.map((tpl) => {
                  const isSelected = activeTemplate?.title === tpl.title;
                  return (
                    <div
                      key={tpl.title}
                      data-template-title={tpl.title}
                      onClick={handleSelectTemplate}
                      className={`${styles.templateItem} ${
                        isSelected ? styles.templateItemSelected : ''
                      }`}
                    >
                      <div className={styles.templateItemHeader}>
                        <span
                          className={`${styles.templateTitle} ${
                            isSelected
                              ? styles.templateTitleSelected
                              : ''
                          }`}
                        >
                          {tpl.title}
                        </span>
                        {tpl.group && (
                          <span className={`badge badge-neutral font-mono ${styles.templateGroup}`}>
                            {tpl.group}
                          </span>
                        )}
                      </div>
                      <div className={styles.templateExcerpt}>
                        {tpl.prompt ? tpl.prompt.slice(0, 60) : 'Chưa có prompt'}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Cột phải: Xem trước nội dung kịch bản */}
              <div className={styles.templatePreview}>
                {activeTemplate ? (
                  <div className={styles.previewContent}>
                    <div className={styles.previewHeader}>
                      <div>
                        <div className={styles.previewTitle}>
                          {activeTemplate.title}
                        </div>
                        <div className="text-muted font-mono text-xs">
                          Nhóm: <span className="text-accent">{activeTemplate.group || 'N/A'}</span>
                        </div>
                      </div>
                      <span className="badge badge-neutral font-tabular font-mono">
                        {activeTemplate.prompt ? activeTemplate.prompt.length : 0} ký tự
                      </span>
                    </div>

                    <textarea
                      rows={12}
                      readOnly
                      value={activeTemplate.prompt}
                      className={`textarea font-mono ${styles.previewTextarea}`}
                    />

                  </div>
                ) : (
                  <div className={styles.emptyPreview}>
                    Chọn một kịch bản ở danh sách bên trái để xem nội dung.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className={styles.emptyLibrary}>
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
        <div className={styles.profilesGrid}>
          {allProfiles.map(([name, profile]) => (
            <div key={name} className={styles.profileCard}>
              <div className={styles.profileHeader}>
                <span className={styles.profileName}>{name}</span>
                {name === profiles?.activeProfileName && <span className="badge badge-success font-mono">Mặc định</span>}
              </div>
              <div className={styles.profileDetails}>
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
        <div className={styles.workflowView}>
          <WorkflowConfigurator
            configs={configs}
            project={project}
            onProjectUpdated={onProjectUpdated}
            onNotify={onNotify}
          />
        </div>
      )}
    </div>
  );
};
