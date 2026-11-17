import React, { useCallback, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import { ScenarioLibraryData, ScenarioTemplate } from '../types';
import { Button } from '../components/Button';
import styles from './ScenarioLibrarySurface.module.css';

export interface ScenarioLibrarySurfaceProps {
  scenarioLibrary: ScenarioLibraryData;
  isSyncing: boolean;
  onTriggerSync: () => void;
  onRefreshLibrary: () => Promise<void>;
  onNotify: (message: string) => void;
}

interface EditableScenarioForm {
  id?: string;
  title: string;
  group: string;
  channel: string;
  prompt: string;
  questions: string[];
  updateTime?: string | null;
}

function toEditableForm(scenario?: ScenarioTemplate | null): EditableScenarioForm {
  if (!scenario) {
    return {
      title: '',
      group: 'Podcast',
      channel: 'cdp',
      prompt: '',
      questions: [],
      updateTime: null,
    };
  }

  return {
    id: scenario.id,
    title: scenario.title || '',
    group: scenario.group || 'Podcast',
    channel: scenario.channel || 'cdp',
    prompt: scenario.prompt || '',
    questions: Array.isArray(scenario.questions)
      ? scenario.questions.map((q) => String(q?.text || ''))
      : [],
    updateTime: scenario.updateTime || scenario.updatedAt || null,
  };
}

export const ScenarioLibrarySurface: React.FC<ScenarioLibrarySurfaceProps> = ({
  scenarioLibrary,
  isSyncing,
  onTriggerSync,
  onRefreshLibrary,
  onNotify,
}) => {
  const activeScenarios = useMemo(
    () => scenarioLibrary.scenarios.filter((s) => !s.archived),
    [scenarioLibrary.scenarios],
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(
    activeScenarios[0]?.id || null,
  );
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [form, setForm] = useState<EditableScenarioForm>(() =>
    toEditableForm(activeScenarios[0] || null),
  );
  const [isSaving, setIsSaving] = useState(false);

  const filteredScenarios = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeScenarios;
    return activeScenarios.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.group || '').toLowerCase().includes(q) ||
        (s.prompt || '').toLowerCase().includes(q),
    );
  }, [activeScenarios, searchQuery]);

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleSelectScenarioClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const targetKey = event.currentTarget.dataset.scenarioKey;
      const found = filteredScenarios.find(
        (s, idx) => (s.id || `${s.title}-${idx}`) === targetKey,
      );
      if (!found) return;
      setIsCreatingNew(false);
      setSelectedId(found.id || null);
      setForm(toEditableForm(found));
    },
    [filteredScenarios],
  );

  const handleStartNew = useCallback(() => {
    setIsCreatingNew(true);
    setSelectedId(null);
    setForm(toEditableForm(null));
  }, []);

  const handleTitleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setForm((prev) => ({ ...prev, title: value }));
    },
    [],
  );

  const handleGroupChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setForm((prev) => ({ ...prev, group: value }));
    },
    [],
  );

  const handleChannelChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setForm((prev) => ({ ...prev, channel: value }));
    },
    [],
  );

  const handlePromptChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const value = event.target.value;
      setForm((prev) => ({ ...prev, prompt: value }));
    },
    [],
  );

  const handleSave = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const api = window.podcastStudioApi;
      if (!api) return;

      if (!form.title.trim()) {
        onNotify('Vui lòng nhập tên kịch bản.');
        return;
      }

      setIsSaving(true);
      try {
        const payload: Partial<ScenarioTemplate> = {
          ...(form.id ? { id: form.id } : {}),
          title: form.title.trim(),
          group: form.group.trim() || 'Podcast',
          channel: form.channel.trim() || 'cdp',
          prompt: form.prompt,
          questions: form.questions
            .map((text) => text.trim())
            .filter(Boolean)
            .map((text) => ({ text, type: 'prompt' })),
          ...(form.updateTime ? { updateTime: form.updateTime } : {}),
        };

        const res =
          isCreatingNew || !form.id
            ? await api.createScenario(payload)
            : await api.updateScenario(payload);

        await onRefreshLibrary();
        setIsCreatingNew(false);
        if (res?.scenario) {
          setSelectedId(res.scenario.id || null);
          setForm(toEditableForm(res.scenario));
        }
        onNotify(
          isCreatingNew || !form.id
            ? 'Đã tạo kịch bản mới.'
            : 'Đã lưu cập nhật kịch bản.',
        );
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Không thể lưu kịch bản.',
        );
      } finally {
        setIsSaving(false);
      }
    },
    [form, isCreatingNew, onNotify, onRefreshLibrary],
  );

  const handleArchive = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api || !form.id) return;

    setIsSaving(true);
    try {
      await api.archiveScenario({
        scenarioId: form.id,
        expectedUpdateTime: form.updateTime || null,
      });
      await onRefreshLibrary();
      setSelectedId(null);
      setForm(toEditableForm(null));
      onNotify('Đã lưu trữ kịch bản.');
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể lưu trữ kịch bản.',
      );
    } finally {
      setIsSaving(false);
    }
  }, [form.id, form.updateTime, onNotify, onRefreshLibrary]);

  const handleAddQuestion = useCallback(() => {
    setForm((prev) => ({
      ...prev,
      questions: [...prev.questions, ''],
    }));
  }, []);

  const handleQuestionChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const idx = Number(event.currentTarget.dataset.questionIndex);
      const value = event.target.value;
      setForm((prev) => ({
        ...prev,
        questions: prev.questions.map((q, i) => (i === idx ? value : q)),
      }));
    },
    [],
  );

  const handleRemoveQuestion = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.questionIndex);
      setForm((prev) => ({
        ...prev,
        questions: prev.questions.filter((_, i) => i !== idx),
      }));
    },
    [],
  );

  return (
    <div className={styles.surface}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarTitle}>
          <BookOpen size={18} strokeWidth={1.8} className="dps-text-accent" />
          <span>Scenario Library</span>
          <span className="dps-badge dps-badge-neutral dps-font-tabular">
            {activeScenarios.length} kịch bản
          </span>
        </div>

        <div className={styles.toolbarActions}>
          <Button
            type="button"
            variant="secondary"
            onClick={onTriggerSync}
            disabled={isSyncing}
          >
            <RefreshCw size={14} strokeWidth={1.8} />
            <span>{isSyncing ? 'Đang đồng bộ...' : 'Đồng bộ Firestore'}</span>
          </Button>
          <Button type="button" variant="primary" onClick={handleStartNew}>
            <Plus size={14} strokeWidth={2} />
            <span>Tạo kịch bản</span>
          </Button>
        </div>
      </div>

      <div className={styles.splitLayout}>
        <aside className={styles.listPane}>
          <div className={styles.searchBox}>
            <input
              type="text"
              className="dps-input"
              placeholder="Tìm kịch bản theo tên hoặc nhóm..."
              value={searchQuery}
              onChange={handleSearchChange}
            />
          </div>

          <div className={styles.scenarioList}>
            {filteredScenarios.map((scenario, idx) => {
              const key = scenario.id || `${scenario.title}-${idx}`;
              const isSelected = !isCreatingNew && scenario.id === selectedId;
              return (
                <button
                  key={key}
                  type="button"
                  data-scenario-key={key}
                  className={`${styles.scenarioItem} ${
                    isSelected ? styles.scenarioItemActive : ''
                  }`}
                  onClick={handleSelectScenarioClick}
                >
                  <span className={styles.scenarioItemTitle}>
                    {scenario.title}
                  </span>
                  <span className={styles.scenarioItemMeta}>
                    <span>{scenario.group || 'Podcast'}</span>
                    <span className="dps-font-mono">
                      {Array.isArray(scenario.questions) &&
                      scenario.questions.length > 0
                        ? `${scenario.questions.length} bước`
                        : '1 prompt'}
                    </span>
                  </span>
                </button>
              );
            })}

            {filteredScenarios.length === 0 && (
              <div className={styles.emptyPane}>
                <span>Chưa có kịch bản phù hợp.</span>
              </div>
            )}
          </div>
        </aside>

        <section className={styles.editorPane}>
          {!isCreatingNew && !form.id && activeScenarios.length === 0 ? (
            <div className={styles.emptyPane}>
              <span>Chọn một kịch bản bên trái hoặc tạo kịch bản mới.</span>
              <Button type="button" variant="primary" onClick={handleStartNew}>
                <Plus size={14} strokeWidth={2} />
                <span>Tạo kịch bản đầu tiên</span>
              </Button>
            </div>
          ) : (
            <form className={styles.formGrid} onSubmit={handleSave}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="scenario-title">
                  Tên kịch bản
                </label>
                <input
                  id="scenario-title"
                  type="text"
                  className="dps-input"
                  value={form.title}
                  onChange={handleTitleChange}
                  placeholder="Ví dụ: Daily Tech Podcast - Tạo Script"
                />
              </div>

              <div className={styles.fieldRow}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="scenario-group">
                    Nhóm
                  </label>
                  <input
                    id="scenario-group"
                    type="text"
                    className="dps-input"
                    value={form.group}
                    onChange={handleGroupChange}
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label
                    className={styles.fieldLabel}
                    htmlFor="scenario-channel"
                  >
                    Channel
                  </label>
                  <input
                    id="scenario-channel"
                    type="text"
                    className="dps-input"
                    value={form.channel}
                    onChange={handleChannelChange}
                  />
                </div>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="scenario-prompt">
                  Prompt chính (hỗ trợ biến {'{{topic}}'}, {'{{feedback}}'})
                </label>
                <textarea
                  id="scenario-prompt"
                  className={`dps-textarea ${styles.promptArea}`}
                  value={form.prompt}
                  onChange={handlePromptChange}
                  placeholder="Nhập prompt sinh kịch bản podcast..."
                />
              </div>

              <div className={styles.questionsSection}>
                <div className="dps-flex-between">
                  <span className={styles.fieldLabel}>
                    Các bước prompt nối tiếp (tùy chọn)
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleAddQuestion}
                  >
                    <Plus size={13} strokeWidth={2} />
                    <span>Thêm bước</span>
                  </Button>
                </div>

                {form.questions.map((question, idx) => (
                  <div key={idx} className={styles.questionRow}>
                    <span className={styles.questionIndex}>#{idx + 1}</span>
                    <textarea
                      className="dps-textarea"
                      rows={2}
                      data-question-index={idx}
                      value={question}
                      onChange={handleQuestionChange}
                      placeholder={`Prompt bước ${idx + 1} (dùng {{step${idx}}} để tham chiếu bước trước)`}
                    />
                    <button
                      type="button"
                      className="dps-icon-button"
                      data-question-index={idx}
                      onClick={handleRemoveQuestion}
                      title="Xóa bước"
                    >
                      <Trash2 size={14} strokeWidth={1.8} />
                    </button>
                  </div>
                ))}
              </div>

              <div className={styles.editorFooter}>
                <div>
                  {form.id && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleArchive}
                      disabled={isSaving}
                    >
                      <Archive size={14} strokeWidth={1.8} />
                      <span>Lưu trữ</span>
                    </Button>
                  )}
                </div>

                <Button type="submit" variant="primary" disabled={isSaving}>
                  <Save size={14} strokeWidth={1.8} />
                  <span>{isSaving ? 'Đang lưu...' : 'Lưu kịch bản'}</span>
                </Button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
};
