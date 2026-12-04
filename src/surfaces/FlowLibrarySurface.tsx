import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightCircle,
  Copy,
  Download,
  Layers,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  FlowLibraryItem,
  ProjectData,
  ScenarioLibraryData,
  SpeechProfilesData,
} from '../types';
import { Button } from '../components/Button';
import { FlowPreviewCanvas } from '../components/flow/FlowPreviewCanvas';
import {
  compareUpdatedAtDesc,
  formatCompactUpdatedAt,
} from '../utils/formatTimestamp';
import styles from './FlowLibrarySurface.module.css';

export interface FlowLibrarySurfaceProps {
  project: ProjectData;
  flows: FlowLibraryItem[];
  scenarioLibrary: ScenarioLibraryData;
  profilesData: SpeechProfilesData | null;
  onRefreshFlows: () => Promise<void>;
  onRefreshDependencies?: () => Promise<void>;
  onAppliedToProject: (flowName: string) => void;
  onNotify: (message: string) => void;
}

interface EditableFlowForm {
  definitionId: string | null;
  name: string;
  channelTag: string;
  description: string;
  revision: number | null;
  seedFromCurrentProject: boolean;
  resetInputValues: boolean;
}

function formatWarningNotice(warnings?: string[]): string {
  if (!warnings || warnings.length === 0) return '';
  if (warnings.length === 1) return `Lưu ý: ${warnings[0]}`;
  return `Lưu ý: ${warnings[0]} (+${warnings.length - 1} cảnh báo khác)`;
}

function toEditableForm(item?: FlowLibraryItem | null): EditableFlowForm {
  if (!item) {
    return {
      definitionId: null,
      name: '',
      channelTag: '',
      description: '',
      revision: null,
      seedFromCurrentProject: false,
      resetInputValues: true,
    };
  }

  return {
    definitionId: item.definitionId,
    name: item.name || '',
    channelTag: item.channelTag || '',
    description: item.description || '',
    revision: item.revision ?? null,
    seedFromCurrentProject: false,
    resetInputValues: true,
  };
}

export const FlowLibrarySurface: React.FC<FlowLibrarySurfaceProps> = ({
  project,
  flows,
  scenarioLibrary,
  profilesData,
  onRefreshFlows,
  onRefreshDependencies,
  onAppliedToProject,
  onNotify,
}) => {
  const sortedFlows = useMemo(
    () =>
      [...flows].sort((a, b) =>
        compareUpdatedAtDesc(
          a.updatedAt || a.createdAt,
          b.updatedAt || b.createdAt,
        ),
      ),
    [flows],
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(
    sortedFlows[0]?.definitionId || null,
  );
  const [isCreatingNew, setIsCreatingNew] = useState(sortedFlows.length === 0);
  const [form, setForm] = useState<EditableFlowForm>(() =>
    toEditableForm(sortedFlows[0] || null),
  );
  const [preserveInputsOnApply, setPreserveInputsOnApply] = useState(true);
  const [applyAsNewTab, setApplyAsNewTab] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const selectedFlow = useMemo(
    () => sortedFlows.find((item) => item.definitionId === selectedId) || null,
    [sortedFlows, selectedId],
  );

  useEffect(() => {
    if (!isCreatingNew && !selectedFlow && sortedFlows.length > 0) {
      setSelectedId(sortedFlows[0].definitionId);
      setForm(toEditableForm(sortedFlows[0]));
    }
  }, [isCreatingNew, selectedFlow, sortedFlows]);

  const scenarioMap = useMemo(() => {
    const map = new Map<string, { title: string; archived: boolean }>();
    for (const item of scenarioLibrary.scenarios || []) {
      if (item.id) {
        map.set(item.id, {
          title: item.title,
          archived: Boolean(item.archived),
        });
      }
    }
    return map;
  }, [scenarioLibrary.scenarios]);

  const scenarioTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, info] of scenarioMap.entries()) {
      map.set(id, info.title);
    }
    return map;
  }, [scenarioMap]);

  const profileMap = useMemo(
    () => profilesData?.profiles || {},
    [profilesData?.profiles],
  );

  const filteredFlows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedFlows;
    return sortedFlows.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.channelTag.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q),
    );
  }, [searchQuery, sortedFlows]);

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleSelectFlow = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const targetId = event.currentTarget.dataset.definitionId;
      if (!targetId) return;
      const found = flows.find((item) => item.definitionId === targetId);
      if (!found) return;
      setIsCreatingNew(false);
      setSelectedId(found.definitionId);
      setForm(toEditableForm(found));
    },
    [flows],
  );

  const handleStartNew = useCallback(() => {
    setIsCreatingNew(true);
    setSelectedId(null);
    setForm(toEditableForm(null));
  }, []);

  const handleFieldChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const field = event.currentTarget.dataset.field as
        | 'name'
        | 'channelTag'
        | 'description'
        | undefined;
      if (!field) return;
      const value = event.target.value;
      setForm((prev) => ({
        ...prev,
        [field]: value,
      }));
    },
    [],
  );

  const handleSeedCheckboxChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const checked = event.target.checked;
      setForm((prev) => ({
        ...prev,
        seedFromCurrentProject: checked,
      }));
    },
    [],
  );

  const handleResetInputsCheckboxChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const checked = event.target.checked;
      setForm((prev) => ({
        ...prev,
        resetInputValues: checked,
      }));
    },
    [],
  );

  const handlePreserveOnApplyChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setPreserveInputsOnApply(event.target.checked);
    },
    [],
  );

  const handleSave = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const api = window.podcastStudioApi;
      if (!api) return;

      setIsSaving(true);
      try {
        let savedItem: FlowLibraryItem;
        if (isCreatingNew || !form.definitionId) {
          if (form.seedFromCurrentProject) {
            savedItem = await api.saveProjectFlowToLibrary({
              projectId: project.id,
              name: form.name,
              channelTag: form.channelTag,
              description: form.description,
              resetInputValues: form.resetInputValues,
              linkProject: false,
            });
          } else {
            savedItem = await api.createLibraryFlow({
              name: form.name,
              channelTag: form.channelTag,
              description: form.description,
              resetInputValues: form.resetInputValues,
            });
          }
          onNotify(`Đã lưu Flow mẫu "${savedItem.name}" vào thư viện.`);
        } else {
          savedItem = await api.updateLibraryFlow({
            definitionId: form.definitionId,
            name: form.name,
            channelTag: form.channelTag,
            description: form.description,
            expectedRevision: form.revision,
          });
          onNotify(`Đã cập nhật thông tin Flow "${savedItem.name}".`);
        }

        await onRefreshFlows();
        setIsCreatingNew(false);
        setSelectedId(savedItem.definitionId);
        setForm(toEditableForm(savedItem));
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Không thể lưu Flow mẫu.',
        );
      } finally {
        setIsSaving(false);
      }
    },
    [form, isCreatingNew, onNotify, onRefreshFlows, project.id],
  );

  const handleDuplicate = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.duplicateLibraryFlow || !selectedFlow) return;
    try {
      const cloned = await api.duplicateLibraryFlow({
        definitionId: selectedFlow.definitionId,
      });
      await onRefreshFlows();
      setIsCreatingNew(false);
      setSelectedId(cloned.definitionId);
      setForm(toEditableForm(cloned));
      onNotify(`Đã nhân bản thành "${cloned.name}".`);
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể nhân bản Flow.',
      );
    }
  }, [onNotify, onRefreshFlows, selectedFlow]);

  const handleDelete = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.deleteLibraryFlow || !selectedFlow) return;
    if (selectedFlow.isDefault) {
      onNotify('Không thể xoá Flow mẫu 3 bước mặc định.');
      return;
    }
    if (!window.confirm(`Xoá Flow mẫu "${selectedFlow.name}" khỏi thư viện?`)) {
      return;
    }
    try {
      await api.deleteLibraryFlow({ definitionId: selectedFlow.definitionId });
      await onRefreshFlows();
      const next = flows.find(
        (item) => item.definitionId !== selectedFlow.definitionId,
      );
      if (next) {
        setSelectedId(next.definitionId);
        setForm(toEditableForm(next));
      } else {
        setIsCreatingNew(true);
        setSelectedId(null);
        setForm(toEditableForm(null));
      }
      onNotify(`Đã xoá Flow "${selectedFlow.name}".`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Không thể xoá Flow.');
    }
  }, [flows, onNotify, onRefreshFlows, selectedFlow]);

  const handleApplyAsNewTabChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setApplyAsNewTab(event.target.checked);
    },
    [],
  );

  const handleApplyToProject = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.applyLibraryFlowToProject || !selectedFlow) return;
    try {
      const applied = await api.applyLibraryFlowToProject({
        projectId: project.id,
        definitionId: selectedFlow.definitionId,
        preserveProjectInputs: preserveInputsOnApply,
        createNewTab: applyAsNewTab,
      });
      if (applied?.flowId && typeof window !== 'undefined') {
        window.sessionStorage.setItem(`dps.activeFlow.${project.id}`, applied.flowId);
      }
      onAppliedToProject(selectedFlow.name);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể áp dụng Flow mẫu vào dự án.',
      );
    }
  }, [
    applyAsNewTab,
    onAppliedToProject,
    onNotify,
    preserveInputsOnApply,
    project.id,
    selectedFlow,
  ]);

  const handleImportBundle = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.importLibraryFlows || isImporting) return;
    setIsImporting(true);
    try {
      const res = await api.importLibraryFlows({
        conflictStrategy: 'rename',
        importDependencies: true,
      });
      if (res.canceled) return;

      await Promise.all([onRefreshFlows(), onRefreshDependencies?.()]);
      const firstImported = res.importedFlows?.[0];
      if (firstImported) {
        setIsCreatingNew(false);
        setSelectedId(firstImported.definitionId);
        setForm(toEditableForm(firstImported));
      }

      const summary = res.summary;
      const parts: string[] = [];
      if (summary) {
        const flowTotal = summary.flowsCreated + summary.flowsUpdated;
        parts.push(`Đã nhập ${flowTotal} Flow`);
        if (summary.scenariosCreated > 0 || summary.scenariosReused > 0) {
          parts.push(
            `${summary.scenariosCreated} kịch bản mới / ${summary.scenariosReused} dùng lại`,
          );
        }
        if (summary.profilesCreated > 0 || summary.profilesReused > 0) {
          parts.push(
            `${summary.profilesCreated} Speech Profile mới / ${summary.profilesReused} dùng lại`,
          );
        }
      } else {
        parts.push('Đã nhập Flow Library Bundle.');
      }

      const warningText = formatWarningNotice(res.warnings);
      if (warningText) {
        parts.push(warningText);
      }
      onNotify(parts.join(' • '));
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể nhập Flow Library Bundle.',
      );
    } finally {
      setIsImporting(false);
    }
  }, [isImporting, onNotify, onRefreshDependencies, onRefreshFlows]);

  const handleExportAll = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.exportLibraryFlows || isExporting || flows.length === 0) return;
    setIsExporting(true);
    try {
      const res = await api.exportLibraryFlows({
        includeDependencies: true,
        resetInputValues: true,
      });
      if (res.canceled) return;

      const stats = res.stats;
      const warningText = formatWarningNotice(res.warnings);
      const warningSuffix = warningText ? ` • ${warningText}` : '';
      onNotify(
        `Đã xuất ${stats?.flowCount ?? flows.length} Flow (${stats?.scenarioCount ?? 0} kịch bản, ${stats?.profileCount ?? 0} Speech Profile).${warningSuffix}`,
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể xuất Flow Library Bundle.',
      );
    } finally {
      setIsExporting(false);
    }
  }, [flows.length, isExporting, onNotify]);

  const handleExportSelected = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.exportLibraryFlows || !selectedFlow || isExporting) return;
    setIsExporting(true);
    try {
      const res = await api.exportLibraryFlows({
        definitionIds: [selectedFlow.definitionId],
        includeDependencies: true,
        resetInputValues: true,
      });
      if (res.canceled) return;

      const stats = res.stats;
      const warningText = formatWarningNotice(res.warnings);
      const warningSuffix = warningText ? ` • ${warningText}` : '';
      onNotify(
        `Đã xuất Flow "${selectedFlow.name}" (${stats?.scenarioCount ?? 0} kịch bản, ${stats?.profileCount ?? 0} Speech Profile).${warningSuffix}`,
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể xuất Flow Bundle.',
      );
    } finally {
      setIsExporting(false);
    }
  }, [isExporting, onNotify, selectedFlow]);

  return (
    <section className={styles.surface}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarTitle}>
          <Layers size={17} strokeWidth={1.8} className="dps-text-accent" />
          <span>Flow Library</span>
          <span className="dps-badge dps-badge-neutral dps-font-tabular">
            {flows.length} flow mẫu
          </span>
        </div>
        <div className={styles.toolbarActions}>
          <Button
            type="button"
            variant="secondary"
            onClick={handleImportBundle}
            disabled={isImporting}
          >
            <Upload size={14} strokeWidth={1.8} />
            <span>{isImporting ? 'Đang nhập...' : 'Nhập Bundle'}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={handleExportAll}
            disabled={flows.length === 0 || isExporting}
          >
            <Download size={14} strokeWidth={1.8} />
            <span>{isExporting ? 'Đang xuất...' : 'Xuất tất cả'}</span>
          </Button>
          <Button type="button" variant="primary" onClick={handleStartNew}>
            <Plus size={14} strokeWidth={1.8} />
            <span>Tạo Flow mẫu mới</span>
          </Button>
        </div>
      </div>

      <div className={styles.splitLayout}>
        <div className={styles.listPane}>
          <div className={styles.searchBox}>
            <input
              type="text"
              className="dps-input"
              value={searchQuery}
              onChange={handleSearchChange}
              placeholder="Tìm flow theo tên, kênh, mô tả..."
            />
          </div>

          <div className={styles.flowList}>
            {filteredFlows.map((item) => {
              const updatedMeta = formatCompactUpdatedAt(
                item.updatedAt || item.createdAt,
              );
              return (
                <button
                  key={item.definitionId}
                  type="button"
                  data-definition-id={item.definitionId}
                  onClick={handleSelectFlow}
                  className={`${styles.flowItem} ${
                    !isCreatingNew && selectedId === item.definitionId
                      ? styles.flowItemActive
                      : ''
                  }`}
                >
                  <div className={styles.flowItemHeader}>
                    <span className={styles.flowItemTitle}>{item.name}</span>
                    {item.isDefault ? (
                      <span
                        className={`dps-badge dps-badge-neutral ${styles.noWrapBadge}`}
                      >
                        Mặc định
                      </span>
                    ) : item.channelTag ? (
                      <span
                        className={`dps-badge dps-badge-accent ${styles.noWrapBadge}`}
                      >
                        {item.channelTag}
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.flowItemMeta}>
                    <span className={styles.flowItemStats}>
                      {item.summary.nodeCount} block • {item.summary.edgeCount}{' '}
                      dây
                    </span>
                    <span className={`${styles.flowItemRightMeta} dps-font-tabular`}>
                      {updatedMeta.label && (
                        <span title={updatedMeta.fullTitle}>
                          {updatedMeta.label} ·{' '}
                        </span>
                      )}
                      <span>rev {item.revision}</span>
                    </span>
                  </div>
                </button>
              );
            })}

            {filteredFlows.length === 0 && (
              <div className={styles.emptyPane}>
                <Layers size={24} strokeWidth={1.5} />
                <span>Không tìm thấy Flow mẫu phù hợp.</span>
              </div>
            )}
          </div>
        </div>

        <div className={styles.editorPane}>
          <form className={styles.formGrid} onSubmit={handleSave}>
            {!isCreatingNew && selectedFlow && (
              <div className={styles.applyBox}>
                <div className={styles.applyRow}>
                  <div>
                    <div className={styles.fieldLabel}>
                      Dùng lại cho dự án "{project.name}"
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    onClick={handleApplyToProject}
                  >
                    <ArrowRightCircle size={14} strokeWidth={1.8} />
                    <span>
                      {applyAsNewTab
                        ? 'Thêm thành Flow mới vào dự án'
                        : 'Áp dụng vào Flow đầu tiên'}
                    </span>
                  </Button>
                </div>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={applyAsNewTab}
                    onChange={handleApplyAsNewTabChange}
                  />
                  <span>
                    Thêm thành một tab Flow mới trong dự án (không ghi đè Flow hiện có)
                  </span>
                </label>
                {!applyAsNewTab && (
                  <label className={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={preserveInputsOnApply}
                      onChange={handlePreserveOnApplyChange}
                    />
                    <span>
                      Giữ lại giá trị biến đầu vào hiện có của dự án (như "topic")
                    </span>
                  </label>
                )}
              </div>
            )}

            <div className={styles.fieldRow}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>
                  {isCreatingNew ? 'Tên Flow mẫu mới' : 'Tên Flow mẫu'}
                </label>
                <input
                  type="text"
                  className="dps-input"
                  data-field="name"
                  value={form.name}
                  onChange={handleFieldChange}
                  placeholder="Ví dụ: Kênh Trung - Podcast 2 người"
                  required
                />
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Nhãn kênh (tuỳ chọn)</label>
                <input
                  type="text"
                  className="dps-input"
                  data-field="channelTag"
                  value={form.channelTag}
                  onChange={handleFieldChange}
                  placeholder="Ví dụ: Kênh Trung"
                />
              </div>
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel}>Mô tả</label>
              <textarea
                className={`dps-input ${styles.descriptionArea}`}
                data-field="description"
                value={form.description}
                onChange={handleFieldChange}
                placeholder="Ghi chú kịch bản, tốc độ chunk hoặc quy trình riêng của kênh..."
              />
            </div>

            {isCreatingNew && (
              <div className={styles.summaryCard}>
                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={form.seedFromCurrentProject}
                    onChange={handleSeedCheckboxChange}
                  />
                  <span>
                    Sao chép cấu trúc Flow đang mở trong dự án "{project.name}"
                  </span>
                </label>
                {form.seedFromCurrentProject && (
                  <label className={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={form.resetInputValues}
                      onChange={handleResetInputsCheckboxChange}
                    />
                    <span>
                      Đặt lại giá trị biến đầu vào trên block Start về rỗng (giữ tên biến)
                    </span>
                  </label>
                )}
              </div>
            )}

            {!isCreatingNew && selectedFlow && (
              <>
                <FlowPreviewCanvas
                  flowKey={`${selectedFlow.definitionId}-rev-${selectedFlow.revision}`}
                  flowName={selectedFlow.name}
                  graph={selectedFlow.graph}
                  scenarioTitleById={scenarioTitleById}
                  updatedAt={selectedFlow.updatedAt || selectedFlow.createdAt}
                />

                <div className={styles.summaryCard}>
                <div className={styles.summaryHeader}>
                  <span className={styles.fieldLabel}>
                    Cấu trúc & Tham chiếu trong Flow
                  </span>
                  <div className={styles.summaryStats}>
                    <span className="dps-badge dps-badge-neutral">
                      {selectedFlow.summary.nodeCount} blocks
                    </span>
                    <span className="dps-badge dps-badge-neutral">
                      {selectedFlow.summary.edgeCount} connections
                    </span>
                    {selectedFlow.summary.variableNames.length > 0 && (
                      <span className="dps-badge dps-badge-neutral">
                        Biến: {selectedFlow.summary.variableNames.join(', ')}
                      </span>
                    )}
                  </div>
                </div>

                <div className={styles.dependencyList}>
                  {selectedFlow.summary.scenarioIds.map((scenarioId) => {
                    const info = scenarioMap.get(scenarioId);
                    const isMissing = !info || info.archived;
                    return (
                      <div
                        key={scenarioId}
                        className={`${styles.dependencyRow} ${
                          isMissing ? styles.dependencyWarn : ''
                        }`}
                      >
                        <span>
                          Kịch bản:{' '}
                          <strong>{info?.title || scenarioId}</strong>
                        </span>
                        {isMissing ? (
                          <span className="dps-badge dps-badge-warning">
                            <AlertTriangle size={11} /> Không còn tồn tại
                          </span>
                        ) : (
                          <span className="dps-badge dps-badge-success">Sẵn sàng</span>
                        )}
                      </div>
                    );
                  })}

                  {selectedFlow.summary.profileNames.map((profileName) => {
                    const found = Boolean(profileMap[profileName]);
                    return (
                      <div
                        key={profileName}
                        className={`${styles.dependencyRow} ${
                          !found ? styles.dependencyWarn : ''
                        }`}
                      >
                        <span>
                          Speech Profile: <strong>{profileName}</strong>
                        </span>
                        {!found ? (
                          <span className="dps-badge dps-badge-warning">
                            <AlertTriangle size={11} /> Không tìm thấy profile
                          </span>
                        ) : (
                          <span className="dps-badge dps-badge-success">Sẵn sàng</span>
                        )}
                      </div>
                    );
                  })}

                  {selectedFlow.summary.scenarioIds.length === 0 &&
                    selectedFlow.summary.profileNames.length === 0 && (
                      <span className="dps-text-muted">
                        Flow chưa gắn cố định kịch bản hoặc Speech Profile cụ thể.
                      </span>
                    )}
                </div>
              </div>
              </>
            )}

            <div className={styles.editorFooter}>
              <div className={styles.footerActions}>
                {!isCreatingNew && selectedFlow && (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleExportSelected}
                      disabled={isExporting}
                    >
                      <Download size={14} strokeWidth={1.8} />
                      <span>Xuất Flow</span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleDuplicate}
                    >
                      <Copy size={14} strokeWidth={1.8} />
                      <span>Nhân bản</span>
                    </Button>
                    {!selectedFlow.isDefault && (
                      <Button type="button" variant="danger" onClick={handleDelete}>
                        <Trash2 size={14} strokeWidth={1.8} />
                        <span>Xoá mẫu</span>
                      </Button>
                    )}
                  </>
                )}
              </div>

              <Button type="submit" variant="primary" disabled={isSaving}>
                <Save size={14} strokeWidth={1.8} />
                <span>
                  {isSaving
                    ? 'Đang lưu...'
                    : isCreatingNew
                      ? 'Lưu vào Flow Library'
                      : 'Lưu thông tin'}
                </span>
              </Button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
};
