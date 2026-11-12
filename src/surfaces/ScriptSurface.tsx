// src/surfaces/ScriptSurface.tsx
// Bước 1: Kịch bản & Sync
import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { 
  FileText, 
  Fingerprint,
  Plus,
  RefreshCw, 
  Search, 
  Mail,
  Sliders,
  X,
  Calendar,
  Clock,
} from 'lucide-react';
import {
  GoogleUser,
  ConfigsData,
  ScenarioLibraryData,
  SpeechProfilesData,
  ScenarioTemplate,
} from '../types';
import { Button } from '../components/Button';
import styles from './ScriptSurface.module.css';

export interface ScriptSurfaceProps {
  user: GoogleUser | null;
  configs: ConfigsData | null;
  scenarioLibrary: ScenarioLibraryData;
  profiles: SpeechProfilesData | null;
  isSyncing: boolean;
  onTriggerSync: () => void;
  onOpenSettings: () => void;
  onScenarioLibraryChanged: (
    library: ScenarioLibraryData,
  ) => void;
  onNotify: (message: string) => void;
}

type ScenarioLibraryItem = ScenarioTemplate & {
  sourceIndex: number | null;
  sourceKey: string | null;
  sourceType:
    | 'scenario-library'
    | 'scenarioTemplates'
    | 'legacy-config-key';
  hasStoredId: boolean;
};

function formatDateTime(isoString?: string | null): string {
  if (!isoString) return '--';
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return '--';
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ScriptSurface: React.FC<ScriptSurfaceProps> = ({
  user,
  configs,
  scenarioLibrary,
  profiles,
  isSyncing,
  onTriggerSync,
  onOpenSettings,
  onScenarioLibraryChanged,
  onNotify,
}) => {
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [selectedTemplateTitle, setSelectedTemplateTitle] = useState<string>('');
  const [librarySelectedGroup, setLibrarySelectedGroup] =
    useState<string>('all');
  const [librarySearchKeyword, setLibrarySearchKeyword] =
    useState<string>('');
  const [selectedLibraryId, setSelectedLibraryId] =
    useState<string>('');
  const [scenarioLibraryLoading, setScenarioLibraryLoading] =
    useState(true);
  const [scenarioMutationPending, setScenarioMutationPending] =
    useState(false);
  const [createScenarioOpen, setCreateScenarioOpen] =
    useState(false);
  const [newScenarioTitle, setNewScenarioTitle] =
    useState('');
  const [newScenarioPrompt, setNewScenarioPrompt] =
    useState('');
  const [newScenarioGroup, setNewScenarioGroup] =
    useState('Khác');
  const [managedTitle, setManagedTitle] = useState('');
  const [managedPrompt, setManagedPrompt] = useState('');
  const [managedGroup, setManagedGroup] = useState('');
  const lastLoadedTemplateIdRef = useRef<string | null>(null);
  const isFormDirtyRef = useRef<boolean>(false);

  useEffect(() => {
    let disposed = false;

    setScenarioLibraryLoading(true);
    void window.podcastStudioApi
      .listScenarioLibrary()
      .then((library) => {
        if (!disposed) {
          onScenarioLibraryChanged(library);
        }
      })
      .catch((error) => {
        if (!disposed) {
          onNotify(
            error instanceof Error
              ? `Không thể tải Scenario Library: ${error.message}`
              : 'Không thể tải Scenario Library.',
          );
        }
      })
      .finally(() => {
        if (!disposed) {
          setScenarioLibraryLoading(false);
        }
      });

    return () => {
      disposed = true;
    };
  }, [
    onNotify,
    onScenarioLibraryChanged,
    user?.email,
  ]);

  const legacyTemplates: ScenarioLibraryItem[] = useMemo(() => {
    if (!configs) return [];

    if (Array.isArray(configs.scenarioTemplates)) {
      return configs.scenarioTemplates.map(
        (template: ScenarioTemplate, index: number) => ({
          ...template,
          sourceIndex: index,
          sourceKey: null,
          sourceType: 'scenarioTemplates',
          hasStoredId: Boolean(
            String(template.id || '').trim(),
          ),
        }),
      );
    }

    const list: ScenarioLibraryItem[] = [];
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
        sourceIndex: null,
        sourceKey: title,
        sourceType: 'legacy-config-key',
        hasStoredId: Boolean(
          String(val.id || val.scenarioId || '').trim(),
        ),
      });
    }

    return list;
  }, [configs]);

  const managedTemplates: ScenarioLibraryItem[] = useMemo(
    () =>
      scenarioLibrary.scenarios
        .filter((template) => !template.archived)
        .map((template) => {
          const createdAt =
            template.createdAt || template.createTime || undefined;
          const updatedAt =
            template.updatedAt ||
            template.updateTime ||
            createdAt ||
            undefined;
          return {
            ...template,
            title: String(template.title || 'Scenario chưa đặt tên'),
            prompt: String(template.prompt || ''),
            group: String(template.group || 'Khác'),
            questions: Array.isArray(template.questions)
              ? template.questions
              : [],
            tags: Array.isArray(template.tags)
              ? template.tags
              : [],
            sourceIndex: null,
            sourceKey: null,
            sourceType: 'scenario-library' as const,
            hasStoredId: true,
            createdAt,
            updatedAt,
          };
        })
        .sort((a, b) => {
          const timeA = new Date(a.updatedAt || a.createdAt || 0).getTime();
          const timeB = new Date(b.updatedAt || b.createdAt || 0).getTime();
          return timeB - timeA;
        }),
    [scenarioLibrary],
  );

  // Giữ nguyên logic nhóm, tìm kiếm và lựa chọn của danh sách legacy.
  const groups = useMemo(() => {
    const set = new Set<string>();
    legacyTemplates.forEach((t) => {
      if (t.group) set.add(t.group.toLowerCase());
    });
    return Array.from(set).sort();
  }, [legacyTemplates]);

  const filteredTemplates = useMemo(() => {
    return legacyTemplates.filter((t) => {
      const matchGroup = selectedGroup === 'all' || (t.group || '').toLowerCase() === selectedGroup.toLowerCase();
      const matchSearch =
        !searchKeyword.trim() ||
        t.title.toLowerCase().includes(searchKeyword.toLowerCase()) ||
        t.prompt.toLowerCase().includes(searchKeyword.toLowerCase());
      return matchGroup && matchSearch;
    });
  }, [legacyTemplates, selectedGroup, searchKeyword]);

  const activeTemplate = useMemo(() => {
    if (selectedTemplateTitle) {
      const found = legacyTemplates.find(
        (t) => t.title === selectedTemplateTitle,
      );
      if (found) return found;
    }
    return filteredTemplates[0] || null;
  }, [
    filteredTemplates,
    legacyTemplates,
    selectedTemplateTitle,
  ]);

  // Scenario Library có bộ tìm kiếm, nhóm và lựa chọn độc lập.
  const libraryGroups = useMemo(() => {
    const set = new Set<string>();
    managedTemplates.forEach((template) => {
      if (template.group) {
        set.add(template.group.toLowerCase());
      }
    });
    return Array.from(set).sort();
  }, [managedTemplates]);

  const filteredManagedTemplates = useMemo(() => {
    const keyword = librarySearchKeyword
      .trim()
      .toLowerCase();

    return managedTemplates.filter((template) => {
      const matchGroup =
        librarySelectedGroup === 'all' ||
        (template.group || '').toLowerCase() ===
          librarySelectedGroup.toLowerCase();
      const matchSearch =
        !keyword ||
        template.title.toLowerCase().includes(keyword) ||
        template.prompt.toLowerCase().includes(keyword);

      return matchGroup && matchSearch;
    });
  }, [
    librarySearchKeyword,
    librarySelectedGroup,
    managedTemplates,
  ]);

  const activeManagedTemplate = useMemo(() => {
    if (selectedLibraryId) {
      const selected = managedTemplates.find(
        (template) =>
          String(template.id || '') === selectedLibraryId,
      );
      if (selected) return selected;
    }

    return filteredManagedTemplates[0] || null;
  }, [
    filteredManagedTemplates,
    managedTemplates,
    selectedLibraryId,
  ]);

  useEffect(() => {
    if (!activeManagedTemplate) {
      lastLoadedTemplateIdRef.current = null;
      isFormDirtyRef.current = false;
      setManagedTitle('');
      setManagedPrompt('');
      setManagedGroup('');
      return;
    }

    const isDifferentTemplate =
      lastLoadedTemplateIdRef.current !== activeManagedTemplate.id;

    if (isDifferentTemplate) {
      lastLoadedTemplateIdRef.current = activeManagedTemplate.id || null;
      isFormDirtyRef.current = false;
      setManagedTitle(
        String(activeManagedTemplate.title || ''),
      );
      setManagedPrompt(
        String(activeManagedTemplate.prompt || ''),
      );
      setManagedGroup(
        String(activeManagedTemplate.group || 'Khác'),
      );
      return;
    }

    // Nếu cùng một kịch bản được cập nhật từ background:
    // Chỉ cập nhật form nếu người dùng chưa chỉnh sửa dở (form chưa dirty)
    if (!isFormDirtyRef.current) {
      setManagedTitle(
        String(activeManagedTemplate.title || ''),
      );
      setManagedPrompt(
        String(activeManagedTemplate.prompt || ''),
      );
      setManagedGroup(
        String(activeManagedTemplate.group || 'Khác'),
      );
    }
  }, [activeManagedTemplate]);

  const managedScenarioChanged = Boolean(
    activeManagedTemplate &&
      (managedTitle.trim() !==
        activeManagedTemplate.title ||
        managedPrompt !== activeManagedTemplate.prompt ||
        (managedGroup.trim() || 'Khác') !==
          (activeManagedTemplate.group || 'Khác')),
  );

  const allProfiles = Object.entries(profiles?.profiles || {});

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

  function handleLibrarySearchKeywordChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setLibrarySearchKeyword(event.target.value);
  }

  function handleSelectAllLibraryGroups() {
    setLibrarySelectedGroup('all');
  }

  function handleSelectLibraryGroup(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const group = event.currentTarget.dataset.group;
    if (group) {
      setLibrarySelectedGroup(group);
    }
  }

  function handleSelectManagedTemplate(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    const scenarioId =
      event.currentTarget.dataset.scenarioId;
    if (scenarioId) {
      setSelectedLibraryId(scenarioId);
    }
  }

  function handleOpenCreateScenario() {
    if (!user) {
      onNotify(
        'Cần kết nối tài khoản Firestore trước khi tạo Scenario.',
      );
      return;
    }

    setNewScenarioTitle('');
    setNewScenarioPrompt('');
    setNewScenarioGroup('Khác');
    setCreateScenarioOpen(true);
  }

  function handleCloseCreateScenario() {
    if (scenarioMutationPending) return;
    setCreateScenarioOpen(false);
  }

  function handleCreateScenarioOverlayMouseDown(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    if (event.target === event.currentTarget) {
      handleCloseCreateScenario();
    }
  }

  function handleNewScenarioTitleChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setNewScenarioTitle(event.target.value);
  }

  function handleNewScenarioGroupChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setNewScenarioGroup(event.target.value);
  }

  function handleNewScenarioPromptChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setNewScenarioPrompt(event.target.value);
  }

  function handleManagedTitleChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    isFormDirtyRef.current = true;
    setManagedTitle(event.target.value);
  }

  function handleManagedGroupChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    isFormDirtyRef.current = true;
    setManagedGroup(event.target.value);
  }

  function handleManagedPromptChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    isFormDirtyRef.current = true;
    setManagedPrompt(event.target.value);
  }

  async function handleSaveManagedScenario() {
    const updateTime =
      activeManagedTemplate?.updateTime ||
      activeManagedTemplate?.updatedAt;

    if (!activeManagedTemplate?.id || !updateTime) {
      onNotify(
        'Scenario thiếu ID hoặc thời gian cập nhật. Hãy đồng bộ lại Scenario Library.',
      );
      return;
    }

    if (!managedTitle.trim()) {
      onNotify('Scenario cần có tên.');
      return;
    }

    setScenarioMutationPending(true);
    try {
      const now = new Date().toISOString();
      const result =
        await window.podcastStudioApi.updateScenario({
          ...activeManagedTemplate,
          id: activeManagedTemplate.id,
          updateTime,
          updatedAt: now,
          title: managedTitle.trim(),
          prompt: managedPrompt,
          group: managedGroup.trim() || 'Khác',
        });
      onScenarioLibraryChanged(result.library);
      isFormDirtyRef.current = false;
      setSelectedLibraryId(
        String(result.scenario.id || ''),
      );
      onNotify(
        `Đã lưu Scenario "${result.scenario.title}" lên Firestore.`,
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? `Không thể lưu Scenario: ${error.message}`
          : 'Không thể lưu Scenario.',
      );
    } finally {
      setScenarioMutationPending(false);
    }
  }

  async function handleArchiveManagedScenario() {
    if (
      !activeManagedTemplate?.id ||
      !activeManagedTemplate.updateTime
    ) {
      onNotify(
        'Scenario thiếu ID hoặc updateTime. Hãy đồng bộ lại Scenario Library.',
      );
      return;
    }

    const confirmed = window.confirm(
      `Lưu trữ Scenario "${activeManagedTemplate.title}"?\n\n` +
        'Scenario sẽ bị ẩn khỏi Library, Workflow và BPMN Picker. ' +
        'Document vẫn được giữ trên Firestore để bảo toàn các tham chiếu cũ.',
    );
    if (!confirmed) return;

    setScenarioMutationPending(true);
    try {
      const result =
        await window.podcastStudioApi.archiveScenario({
          scenarioId: activeManagedTemplate.id,
          expectedUpdateTime:
            activeManagedTemplate.updateTime,
        });
      onScenarioLibraryChanged(result.library);
      isFormDirtyRef.current = false;
      setSelectedLibraryId('');
      onNotify(
        `Đã lưu trữ Scenario "${activeManagedTemplate.title}".`,
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? `Không thể lưu trữ Scenario: ${error.message}`
          : 'Không thể lưu trữ Scenario.',
      );
    } finally {
      setScenarioMutationPending(false);
    }
  }

  async function handleMigrateLegacyScenario() {
    if (
      !activeTemplate ||
      activeTemplate.sourceType === 'scenario-library'
    ) {
      return;
    }

    const confirmed = window.confirm(
      `Migrate riêng Scenario "${activeTemplate.title}" sang Scenario Library?\n\n` +
        'Một document mới có UUID sẽ được tạo trong scenario_libraries. ' +
        'Nguồn legacy vẫn được giữ nguyên và chỉ đọc.',
    );
    if (!confirmed) return;

    setScenarioMutationPending(true);
    try {
      const result =
        await window.podcastStudioApi.assignScenarioId({
          sourceType: activeTemplate.sourceType,
          index:
            activeTemplate.sourceIndex === null
              ? undefined
              : activeTemplate.sourceIndex,
          key: activeTemplate.sourceKey || undefined,
          title: activeTemplate.title,
        });
      onScenarioLibraryChanged(result.library);
      isFormDirtyRef.current = false;
      setSelectedLibraryId(
        String(result.scenario.id || ''),
      );
      onNotify(
        `Đã migrate "${activeTemplate.title}" sang Scenario Library với ID ${result.scenario.id}.`,
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? `Không thể migrate Scenario: ${error.message}`
          : 'Không thể migrate Scenario.',
      );
    } finally {
      setScenarioMutationPending(false);
    }
  }

  async function handleCreateScenario(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const title = newScenarioTitle.trim();
    const prompt = newScenarioPrompt;
    const group = newScenarioGroup.trim() || 'Khác';

    if (!title) {
      onNotify('Vui lòng nhập tên Scenario.');
      return;
    }

    setScenarioMutationPending(true);
    try {
      const now = new Date().toISOString();
      const result =
        await window.podcastStudioApi.createScenario({
          title,
          prompt,
          group,
          questions: [],
          tags: [],
          createdAt: now,
          updatedAt: now,
        });
      onScenarioLibraryChanged(result.library);
      isFormDirtyRef.current = false;
      setSelectedLibraryId(
        String(result.scenario.id || ''),
      );
      setCreateScenarioOpen(false);
      onNotify(
        `Đã tạo Scenario "${title}" với ID ${result.scenario.id}.`,
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? `Không thể tạo Scenario: ${error.message}`
          : 'Không thể tạo Scenario.',
      );
    } finally {
      setScenarioMutationPending(false);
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
                Scenario Library mới có <strong className="text-accent font-tabular font-mono">{managedTemplates.length}</strong> mục; nguồn legacy có{' '}
                <strong className="text-accent font-tabular font-mono">{legacyTemplates.length}</strong> kịch bản;{' '}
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
            <span>Scenario Library</span>
          </div>
          <div className={styles.headerActions}>
            <span className="badge badge-accent font-tabular font-mono">
              {managedTemplates.length} managed
            </span>
            <Button
              variant="secondary"
              type="button"
              onClick={handleOpenCreateScenario}
              disabled={scenarioMutationPending || !user}
              icon={<Plus size={14} strokeWidth={1.8} />}
            >
              Tạo Scenario
            </Button>
          </div>
        </div>

        {scenarioLibraryLoading ? (
          <div className={styles.emptyLibrary}>
            Đang tải Scenario Library từ collection mới...
          </div>
        ) : managedTemplates.length > 0 ? (
          <div>
            {/* Thanh tìm kiếm & Bộ lọc nhóm */}
            <div className={styles.libraryToolbar}>
              <div className={styles.searchField}>
                <input
                  type="text"
                  className={`input font-ui ${styles.searchInput}`}
                  placeholder="Tìm Scenario Library theo tên hoặc nội dung..."
                  value={librarySearchKeyword}
                  onChange={handleLibrarySearchKeywordChange}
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
                    librarySelectedGroup === 'all'
                      ? 'button-primary'
                      : 'button-secondary'
                  }`}
                  onClick={handleSelectAllLibraryGroups}
                >
                  Tất cả ({managedTemplates.length})
                </button>
                {libraryGroups.map((grp) => {
                  const count = managedTemplates.filter(
                    (template) =>
                      (template.group || '').toLowerCase() ===
                      grp,
                  ).length;
                  return (
                    <button
                      key={grp}
                      type="button"
                      data-group={grp}
                      className={`button ${styles.groupButton} ${
                        styles.groupButtonNamed
                      } ${
                        librarySelectedGroup === grp
                          ? 'button-primary'
                          : 'button-secondary'
                      }`}
                      onClick={handleSelectLibraryGroup}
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
                {filteredManagedTemplates.map((tpl) => {
                  const isSelected =
                    activeManagedTemplate?.id === tpl.id;
                  return (
                    <div
                      key={String(tpl.id)}
                      data-scenario-id={tpl.id}
                      onClick={handleSelectManagedTemplate}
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
                        <span className="badge badge-success font-mono">
                          Managed
                        </span>
                      </div>
                      <div className={styles.templateExcerpt}>
                        {tpl.prompt ? tpl.prompt.slice(0, 60) : 'Chưa có prompt'}
                      </div>
                      <div className={styles.templateMetaDates}>
                        <span
                          className={styles.metaDateItem}
                          title={
                            tpl.updatedAt
                              ? `Cập nhật lúc: ${formatDateTime(tpl.updatedAt)}`
                              : undefined
                          }
                        >
                          <Clock size={11} className={styles.metaIcon} />
                          <span>Cập nhật: {formatDateTime(tpl.updatedAt || tpl.createdAt)}</span>
                        </span>
                      </div>
                    </div>
                  );
                  })}
              </div>

              {/* Cột phải: Xem trước nội dung kịch bản */}
              <div className={styles.templatePreview}>
                {activeManagedTemplate ? (
                  <div className={styles.previewContent}>
                    <div className={styles.previewHeader}>
                      <div>
                        <div className={styles.previewTitle}>
                          Chỉnh sửa Scenario
                        </div>
                        <div className="text-muted font-mono text-xs">
                          ID: {activeManagedTemplate.id}
                        </div>
                        <div className={styles.scenarioMetadataRow}>
                          <span
                            className={styles.metadataBadge}
                            title={activeManagedTemplate.createdAt || undefined}
                          >
                            <Calendar size={12} className={styles.metaIcon} />
                            <span>
                              Ngày tạo:{' '}
                              <strong className="font-tabular font-mono">
                                {formatDateTime(activeManagedTemplate.createdAt)}
                              </strong>
                            </span>
                          </span>
                          <span
                            className={styles.metadataBadge}
                            title={
                              activeManagedTemplate.updatedAt ||
                              activeManagedTemplate.createdAt ||
                              undefined
                            }
                          >
                            <Clock size={12} className={styles.metaIcon} />
                            <span>
                              Cập nhật:{' '}
                              <strong className="font-tabular font-mono">
                                {formatDateTime(
                                  activeManagedTemplate.updatedAt ||
                                    activeManagedTemplate.createdAt,
                                )}
                              </strong>
                            </span>
                          </span>
                        </div>
                      </div>
                      <span className="badge badge-neutral font-tabular font-mono">
                        {String(managedPrompt || '').length}{' '}
                        ký tự
                      </span>
                    </div>

                    <input
                      type="text"
                      className="input"
                      value={managedTitle}
                      onChange={handleManagedTitleChange}
                      placeholder="Tên Scenario"
                      disabled={scenarioMutationPending}
                    />
                    <input
                      type="text"
                      className="input"
                      value={managedGroup}
                      onChange={handleManagedGroupChange}
                      placeholder="Nhóm Scenario"
                      disabled={scenarioMutationPending}
                    />
                    <textarea
                      rows={12}
                      value={String(managedPrompt || '')}
                      onChange={handleManagedPromptChange}
                      className={`textarea font-mono ${styles.previewTextarea}`}
                      disabled={scenarioMutationPending}
                    />

                    <div className={styles.headerActions}>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={handleSaveManagedScenario}
                        disabled={
                          scenarioMutationPending ||
                          !managedScenarioChanged ||
                          !managedTitle.trim()
                        }
                      >
                        {scenarioMutationPending
                          ? 'Đang lưu...'
                          : 'Lưu thay đổi'}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        onClick={handleArchiveManagedScenario}
                        disabled={scenarioMutationPending}
                      >
                        Lưu trữ
                      </Button>
                    </div>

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
            Scenario Library chưa có dữ liệu. Bấm “Tạo Scenario”
            hoặc migrate một Scenario từ nguồn legacy bên dưới.
          </div>
        )}
          </div>

          <div className={`surface-card ${styles.libraryCard}`}>
            <div className="card-header">
              <div className="card-title flex-row gap-2">
                <Fingerprint size={16} strokeWidth={1.8} />
                <span>Nguồn kịch bản Legacy, chỉ đọc</span>
              </div>
              <span className="badge badge-warning font-tabular font-mono">
                {legacyTemplates.length} tham khảo
              </span>
            </div>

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
                  Tất cả ({legacyTemplates.length})
                </button>
                {groups.map((grp) => {
                  const count = legacyTemplates.filter(
                    (template) =>
                      (template.group || '').toLowerCase() ===
                      grp,
                  ).length;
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

            <div className={styles.templateWorkspace}>
              <div className={styles.templateList}>
                {filteredTemplates.map((tpl) => (
                  <div
                    key={`${tpl.sourceType}:${tpl.sourceKey || tpl.sourceIndex}:${tpl.title}`}
                    data-template-title={tpl.title}
                    onClick={handleSelectTemplate}
                    className={`${styles.templateItem} ${
                      activeTemplate?.title === tpl.title
                        ? styles.templateItemSelected
                        : ''
                    }`}
                  >
                    <div className={styles.templateItemHeader}>
                      <span className={styles.templateTitle}>
                        {tpl.title}
                      </span>
                      <span className="badge badge-warning font-mono">
                        Readonly
                      </span>
                    </div>
                    <div className={styles.templateExcerpt}>
                      {tpl.prompt
                        ? tpl.prompt.slice(0, 60)
                        : 'Chưa có prompt'}
                    </div>
                  </div>
                ))}
              </div>

              <div className={styles.templatePreview}>
                {activeTemplate &&
                activeTemplate.sourceType !==
                  'scenario-library' ? (
                  <div className={styles.previewContent}>
                    <div className={styles.previewHeader}>
                      <div>
                        <div className={styles.previewTitle}>
                          {activeTemplate.title}
                        </div>
                        <div className="text-muted text-xs">
                          Dữ liệu nguồn chỉ đọc. Migrate sẽ tạo
                          bản sao UUID trong Scenario Library và
                          không sửa dữ liệu cũ.
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleMigrateLegacyScenario}
                        disabled={
                          scenarioMutationPending || !user
                        }
                        icon={
                          <Fingerprint
                            size={14}
                            strokeWidth={1.8}
                          />
                        }
                      >
                        {scenarioMutationPending
                          ? 'Đang migrate...'
                          : 'Migrate sang Library'}
                      </Button>
                    </div>
                    <textarea
                      rows={10}
                      readOnly
                      value={activeTemplate.prompt}
                      className={`textarea font-mono ${styles.previewTextarea}`}
                    />
                  </div>
                ) : (
                  <div className={styles.emptyPreview}>
                    Chọn một kịch bản legacy để tham khảo hoặc
                    migrate đơn lẻ.
                  </div>
                )}
              </div>
            </div>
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

      {createScenarioOpen && (
        <div
          role="presentation"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            background: 'rgba(0, 0, 0, 0.72)',
            backdropFilter: 'blur(8px)',
          }}
          onMouseDown={
            handleCreateScenarioOverlayMouseDown
          }
        >
          <form
            className="surface-card"
            onSubmit={handleCreateScenario}
            style={{
              width: '560px',
              maxWidth: '100%',
              margin: 0,
              padding: '22px',
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              boxShadow: '0 20px 60px rgba(0, 0, 0, 0.65)',
            }}
          >
            <div
              className="card-header"
              style={{ marginBottom: '18px' }}
            >
              <div className="flex-row gap-2">
                <Plus
                  size={18}
                  strokeWidth={2}
                  className="text-accent"
                />
                <div className="card-title">
                  Tạo Scenario mới
                </div>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={handleCloseCreateScenario}
                disabled={scenarioMutationPending}
                title="Đóng"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            <div
              className="flex-col gap-2"
              style={{ marginBottom: '14px' }}
            >
              <label
                htmlFor="new-scenario-title"
                className="text-xs text-muted"
              >
                Tên Scenario
              </label>
              <input
                id="new-scenario-title"
                className="input"
                value={newScenarioTitle}
                onChange={handleNewScenarioTitleChange}
                placeholder="Ví dụ: Daily Podcast News"
                autoFocus
                required
                disabled={scenarioMutationPending}
              />
            </div>

            <div
              className="flex-col gap-2"
              style={{ marginBottom: '14px' }}
            >
              <label
                htmlFor="new-scenario-group"
                className="text-xs text-muted"
              >
                Nhóm
              </label>
              <input
                id="new-scenario-group"
                className="input"
                value={newScenarioGroup}
                onChange={handleNewScenarioGroupChange}
                placeholder="Khác"
                disabled={scenarioMutationPending}
              />
            </div>

            <div
              className="flex-col gap-2"
              style={{ marginBottom: '18px' }}
            >
              <label
                htmlFor="new-scenario-prompt"
                className="text-xs text-muted"
              >
                Prompt ban đầu
              </label>
              <textarea
                id="new-scenario-prompt"
                className="textarea font-mono"
                rows={8}
                value={newScenarioPrompt}
                onChange={handleNewScenarioPromptChange}
                placeholder="Nhập prompt cho Scenario..."
                disabled={scenarioMutationPending}
              />
            </div>

            <div
              className="text-muted text-xs"
              style={{ marginBottom: '18px' }}
            >
              Scenario sẽ được cấp UUID và lưu thành document
              riêng trong collection{' '}
              <span className="font-mono text-accent">
                scenario_libraries
              </span>
              . Dữ liệu kịch bản legacy không bị thay đổi.
            </div>

            <div
              className="flex-row gap-2"
              style={{ justifyContent: 'flex-end' }}
            >
              <Button
                type="button"
                variant="secondary"
                onClick={handleCloseCreateScenario}
                disabled={scenarioMutationPending}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  scenarioMutationPending ||
                  !newScenarioTitle.trim()
                }
                icon={
                  <Plus size={14} strokeWidth={1.8} />
                }
              >
                {scenarioMutationPending
                  ? 'Đang tạo...'
                  : 'Tạo Scenario'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
