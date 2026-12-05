import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  Braces,
  Check,
  Copy,
  Plus,
  RefreshCw,
  Save,
} from 'lucide-react';
import { ScenarioLibraryData, ScenarioTemplate } from '../types';
import { Button } from '../components/Button';
import { ScenarioSchemaBuilder } from '../components/NoCodeFieldBuilders';
import { PromptCodeEditor } from '../components/PromptCodeEditor';
import { JSON_SCHEMA_PRESETS } from '../utils/codeSyntax';
import { validateSchemaTextSyntax } from '../utils/jsonPath';
import {
  DetectedPromptVariable,
  extractPromptVariables,
  PromptVariableKind,
} from '../utils/promptVariables';
import {
  compareUpdatedAtDesc,
  formatCompactUpdatedAt,
} from '../utils/formatTimestamp';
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
  outputMode: 'text' | 'json';
  outputSchemaText: string;
  updateTime?: string | null;
}

function toEditableForm(scenario?: ScenarioTemplate | null): EditableScenarioForm {
  if (!scenario) {
    return {
      title: '',
      group: 'Podcast',
      channel: 'cdp',
      prompt: '',
      outputMode: 'text',
      outputSchemaText: '',
      updateTime: null,
    };
  }

  const fallbackPrompt = Array.isArray(scenario.questions)
    ? String(scenario.questions[0]?.text || '')
    : '';

  return {
    id: scenario.id,
    title: scenario.title || '',
    group: scenario.group || 'Podcast',
    channel: scenario.channel || 'cdp',
    prompt: scenario.prompt || fallbackPrompt,
    outputMode: scenario.outputMode === 'json' ? 'json' : 'text',
    outputSchemaText:
      typeof scenario.outputSchemaText === 'string'
        ? scenario.outputSchemaText
        : '',
    updateTime: scenario.updateTime || scenario.updatedAt || null,
  };
}

function getVariableChipClassName(kind: PromptVariableKind): string {
  if (kind === 'step') {
    return `${styles.variableChip} ${styles.variableChipStep}`;
  }
  if (kind === 'vars') {
    return `${styles.variableChip} ${styles.variableChipVars}`;
  }
  return styles.variableChip;
}

export const ScenarioLibrarySurface: React.FC<ScenarioLibrarySurfaceProps> = ({
  scenarioLibrary,
  isSyncing,
  onTriggerSync,
  onRefreshLibrary,
  onNotify,
}) => {
  const activeScenarios = useMemo(
    () =>
      scenarioLibrary.scenarios
        .filter((s) => !s.archived)
        .sort((a, b) =>
          compareUpdatedAtDesc(
            a.updateTime || a.updatedAt || a.createTime || a.createdAt,
            b.updateTime || b.updatedAt || b.createTime || b.createdAt,
          ),
        ),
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
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [previewOptions, setPreviewOptions] = useState<Record<string, string>>(
    {},
  );
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const detectedVariables = useMemo<DetectedPromptVariable[]>(
    () => extractPromptVariables([{ label: 'Prompt chính', text: form.prompt }]),
    [form.prompt],
  );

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

  const handleOutputModeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextMode = event.target.value === 'json' ? 'json' : 'text';
      setForm((prev) => ({ ...prev, outputMode: nextMode }));
    },
    [],
  );

  const handleOutputSchemaChange = useCallback((nextValue: string) => {
    setForm((prev) => ({ ...prev, outputSchemaText: nextValue }));
  }, []);

  const saveCurrentScenario = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api || isSaving) return;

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
        questions: [],
        outputMode: form.outputMode,
        outputSchemaText: form.outputSchemaText,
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
  }, [form, isCreatingNew, isSaving, onNotify, onRefreshLibrary]);

  const handleSave = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      void saveCurrentScenario();
    },
    [saveCurrentScenario],
  );

  const handleToolbarSaveClick = useCallback(() => {
    void saveCurrentScenario();
  }, [saveCurrentScenario]);

  const hasEditableScenario =
    isCreatingNew || Boolean(form.id) || activeScenarios.length > 0;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 's'
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (hasEditableScenario) {
          void saveCurrentScenario();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [hasEditableScenario, saveCurrentScenario]);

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

  const handleCopyVariable = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      const token = event.currentTarget.dataset.variableToken;
      if (!token) return;

      try {
        await navigator.clipboard.writeText(token);
        setCopiedToken(token);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedToken(null);
        }, 1500);
        onNotify(`Đã sao chép biến ${token}`);
      } catch {
        onNotify(`Không thể sao chép tự động, vui lòng copy thủ công: ${token}`);
      }
    },
    [onNotify],
  );

  const handlePreviewOptionChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const varName = event.currentTarget.dataset.variableName;
      if (!varName) return;
      const value = event.target.value;
      setPreviewOptions((prev) => ({ ...prev, [varName]: value }));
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
          <Button type="button" variant="secondary" onClick={handleStartNew}>
            <Plus size={14} strokeWidth={2} />
            <span>Tạo kịch bản</span>
          </Button>
          {hasEditableScenario && form.id && (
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
          {hasEditableScenario && (
            <Button
              type="button"
              variant="primary"
              onClick={handleToolbarSaveClick}
              disabled={isSaving}
              title="Lưu kịch bản (Cmd/Ctrl+S)"
            >
              <Save size={14} strokeWidth={1.8} />
              <span>{isSaving ? 'Đang lưu...' : 'Lưu kịch bản'}</span>
            </Button>
          )}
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
              const promptText =
                scenario.prompt ||
                (Array.isArray(scenario.questions)
                  ? String(scenario.questions[0]?.text || '')
                  : '');
              const variableCount = extractPromptVariables([
                { label: '', text: promptText },
              ]).length;
              const updatedMeta = formatCompactUpdatedAt(
                scenario.updateTime ||
                  scenario.updatedAt ||
                  scenario.createTime ||
                  scenario.createdAt,
              );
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
                    <span className={styles.metaGroup}>
                      <span>{scenario.group || 'Podcast'}</span>
                      <span>•</span>
                      <span className="dps-font-mono">{variableCount} biến</span>
                      {scenario.outputMode === 'json' && (
                        <>
                          <span>•</span>
                          <span className={styles.metaJsonBadge}>JSON</span>
                        </>
                      )}
                    </span>
                    {updatedMeta.label && (
                      <span className={styles.metaTime} title={updatedMeta.fullTitle}>
                        {updatedMeta.label}
                      </span>
                    )}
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
          {!hasEditableScenario ? (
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

              <div className={styles.variablesPanel}>
                <div className={styles.variablesHeader}>
                  <div className={styles.variablesTitleGroup}>
                    <Braces
                      size={14}
                      strokeWidth={1.9}
                      className="dps-text-accent"
                    />
                    <span className={styles.fieldLabel}>
                      Biến nhận diện trong prompt
                    </span>
                    <span className="dps-badge dps-badge-neutral dps-font-tabular">
                      {detectedVariables.length} biến
                    </span>
                  </div>
                  {detectedVariables.length > 0 && (
                    <span className={styles.variablesHint}>
                      Bấm vào biến để sao chép
                    </span>
                  )}
                </div>

                {detectedVariables.length === 0 ? (
                  <p className={styles.variablesEmpty}>
                    Chưa phát hiện biến động nào. Dùng{' '}
                    <code className={styles.variablesEmptyCode}>
                      {'{{topic}}'}
                    </code>
                    ,{' '}
                    <code className={styles.variablesEmptyCode}>
                      {'${ten_bien}'}
                    </code>{' '}
                    hoặc{' '}
                    <code className={styles.variablesEmptyCode}>
                      {'${ten_bien|opt1,opt2}'}
                    </code>{' '}
                    để chèn dữ liệu động / droplist.
                  </p>
                ) : (
                  <div className={styles.variablesList}>
                    {detectedVariables.map((variable) => {
                      const isCopied = copiedToken === variable.token;
                      const chip = (
                        <button
                          key={variable.name}
                          type="button"
                          className={getVariableChipClassName(variable.kind)}
                          data-variable-token={variable.token}
                          onClick={handleCopyVariable}
                          title={`Sao chép ${variable.token}`}
                        >
                          {isCopied ? (
                            <Check size={12} strokeWidth={2.2} />
                          ) : (
                            <Copy size={11} strokeWidth={1.9} />
                          )}
                          <span className={styles.variableToken}>
                            {variable.token}
                          </span>
                          <span className={styles.variableCount}>
                            ×{variable.count}
                          </span>
                        </button>
                      );

                      if (variable.options.length === 0) {
                        return chip;
                      }

                      const selectedPreview =
                        previewOptions[variable.name] &&
                        variable.options.includes(previewOptions[variable.name])
                          ? previewOptions[variable.name]
                          : variable.options[0];

                      return (
                        <div
                          key={variable.name}
                          className={styles.variableOptionCard}
                        >
                          {chip}
                          <select
                            className={styles.variableOptionSelect}
                            data-variable-name={variable.name}
                            value={selectedPreview}
                            onChange={handlePreviewOptionChange}
                            aria-label={`Xem trước lựa chọn cho ${variable.name}`}
                          >
                            {variable.options.map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="scenario-prompt">
                  Prompt chính
                </label>
                <PromptCodeEditor
                  id="scenario-prompt"
                  name="prompt"
                  headerTitle="PROMPT CHÍNH"
                  value={form.prompt}
                  onChange={handlePromptChange}
                  placeholder="Nhập prompt sinh kịch bản podcast..."
                />
              </div>

              <div className={styles.outputConfigPanel}>
                <div className={styles.fieldGroup}>
                  <label
                    className={styles.fieldLabel}
                    htmlFor="scenario-output-mode"
                  >
                    Kiểu dữ liệu đầu ra
                  </label>
                  <select
                    id="scenario-output-mode"
                    className="dps-select"
                    value={form.outputMode}
                    onChange={handleOutputModeChange}
                  >
                    <option value="text">Text (Văn bản thường)</option>
                    <option value="json">
                      JSON (Tự chèn mẫu &amp; yêu cầu trả codeblock JSON)
                    </option>
                  </select>
                </div>

                {form.outputMode === 'json' && (
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel}>
                      Format JSON đầu ra (tùy chọn)
                    </label>
                    <ScenarioSchemaBuilder
                      key={form.id || (isCreatingNew ? 'new' : 'empty')}
                      value={form.outputSchemaText}
                      onChange={handleOutputSchemaChange}
                      presets={JSON_SCHEMA_PRESETS}
                      externalError={validateSchemaTextSyntax(
                        form.outputSchemaText,
                      )}
                    />
                    <span className={styles.outputConfigHint}>
                      Khi chạy, hệ thống tự động nối mẫu JSON mong muốn vào cuối
                      prompt và yêu cầu chỉ trả về trong codeblock JSON (không
                      chú thích thêm).
                    </span>
                  </div>
                )}
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
};
