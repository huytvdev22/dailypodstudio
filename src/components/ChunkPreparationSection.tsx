import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  Scissors,
  Sliders,
  Trash2,
} from 'lucide-react';
import {
  ChunkItem,
  ChunkerSettings,
  RegexRule,
} from '../types';
import { Button } from './Button';
import styles from './ChunkPreparationSection.module.css';

export interface ChunkPreparationSectionProps {
  onChunksChanged: (chunks: ChunkItem[]) => void;
  projectScript?: string;
  projectScriptPath?: string;
  projectScriptStatus: 'ready' | 'unconfigured' | 'missing' | 'empty';
}

const DEFAULT_RULES: RegexRule[] = [
  {
    pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*',
    replacement: '',
    enabled: true,
  },
  {
    pattern: '\\n\\n',
    replacement: '\\n',
    enabled: true,
  },
  {
    pattern: '：',
    replacement: ':',
    enabled: true,
  },
];

export const ChunkPreparationSection: React.FC<
  ChunkPreparationSectionProps
> = ({
  onChunksChanged,
  projectScript = '',
  projectScriptPath,
  projectScriptStatus,
}) => {
  const [isOpen, setIsOpen] = useState(true);
  const [isRulesOpen, setIsRulesOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scriptInput, setScriptInput] = useState('');
  const [regexRules, setRegexRules] =
    useState<RegexRule[]>(DEFAULT_RULES);
  const [chunkCount, setChunkCount] = useState(5);
  const [overlapLines, setOverlapLines] = useState(0);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const publishChunks = (nextChunks: ChunkItem[]) => {
    setChunks(nextChunks);
    onChunksChanged(nextChunks);
  };

  const saveSettings = (
    rules: RegexRule[],
    count: number,
    overlap: number,
    script: string,
  ) => {
    const settings: ChunkerSettings = {
      regexRules: rules,
      chunkCount: count,
      overlapLines: overlap,
      cachedScript: script,
    };

    void window.podcastStudioApi?.saveChunkerSettings(settings);
  };

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    void api.getChunkerSettings().then((saved) => {
      if (!saved) return;
      if (saved.regexRules?.length) {
        setRegexRules(saved.regexRules);
      }
      if (saved.chunkCount) {
        setChunkCount(saved.chunkCount);
      }
      if (saved.overlapLines !== undefined) {
        setOverlapLines(saved.overlapLines);
      }
      if (
        projectScriptStatus !== 'ready' &&
        saved.cachedScript
      ) {
        setScriptInput(saved.cachedScript);
      }
    });

    void api.getChunks().then((savedChunks) => {
      if (savedChunks?.length) {
        publishChunks(savedChunks);
      }
    });
  }, [projectScriptStatus]);

  useEffect(() => {
    if (projectScriptStatus !== 'ready') return;

    setScriptInput(projectScript);
    setMessage(
      projectScriptPath
        ? `Đã nạp kịch bản từ ${projectScriptPath}.`
        : 'Đã nạp kịch bản từ project.',
    );
    saveSettings(
      regexRules,
      chunkCount,
      overlapLines,
      projectScript,
    );
  }, [projectScript, projectScriptPath, projectScriptStatus]);

  async function handleSplit() {
    const api = window.podcastStudioApi;
    if (!api || !scriptInput.trim()) return;

    try {
      setIsProcessing(true);
      setMessage(null);

      const nextChunks = await api.splitScript({
        scriptText: scriptInput,
        regexRules: regexRules.filter((rule) => rule.enabled),
        chunkCount,
        overlapLines,
      });

      publishChunks(nextChunks);
      await api.saveChunks(nextChunks);
      saveSettings(
        regexRules,
        chunkCount,
        overlapLines,
        scriptInput,
      );
      setMessage(`Đã chia thành ${nextChunks.length} chunks.`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Không thể chia kịch bản.',
      );
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleClear() {
    setScriptInput('');
    publishChunks([]);
    setMessage(null);

    const api = window.podcastStudioApi;
    if (api) {
      await api.saveChunks([]);
      await api.clearChunkStatuses();
    }

    saveSettings(regexRules, chunkCount, overlapLines, '');
  }

  const updateRule = (
    index: number,
    field: keyof RegexRule,
    value: string | boolean,
  ) => {
    const nextRules = regexRules.map((rule, ruleIndex) => {
      if (ruleIndex !== index) return rule;

      if (field === 'enabled') {
        return {
          ...rule,
          enabled: Boolean(value),
        };
      }

      if (field === 'pattern') {
        return {
          ...rule,
          pattern: String(value),
        };
      }

      return {
        ...rule,
        replacement: String(value),
      };
    });

    setRegexRules(nextRules);
    saveSettings(
      nextRules,
      chunkCount,
      overlapLines,
      scriptInput,
    );
  };

  const removeRule = (index: number) => {
    const nextRules = regexRules.filter(
      (_, ruleIndex) => ruleIndex !== index,
    );

    setRegexRules(nextRules);
    saveSettings(
      nextRules,
      chunkCount,
      overlapLines,
      scriptInput,
    );
  };

  function addRule() {
    const nextRules = [
      ...regexRules,
      {
        pattern: '',
        replacement: '',
        enabled: true,
      },
    ];

    setRegexRules(nextRules);
    setIsRulesOpen(true);
    saveSettings(
      nextRules,
      chunkCount,
      overlapLines,
      scriptInput,
    );
  }

  function handleToggleOpen() {
    setIsOpen((open) => !open);
  }

  function handleClearClick() {
    void handleClear();
  }

  function handleScriptInputChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    const nextScript = event.target.value;
    setScriptInput(nextScript);
    saveSettings(
      regexRules,
      chunkCount,
      overlapLines,
      nextScript,
    );
  }

  function handleChunkCountChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const nextCount = Math.max(
      1,
      Number(event.target.value) || 1,
    );
    setChunkCount(nextCount);
    saveSettings(
      regexRules,
      nextCount,
      overlapLines,
      scriptInput,
    );
  }

  function handleOverlapLinesChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const nextOverlap = Math.max(
      0,
      Number(event.target.value) || 0,
    );
    setOverlapLines(nextOverlap);
    saveSettings(
      regexRules,
      chunkCount,
      nextOverlap,
      scriptInput,
    );
  }

  function handleSplitClick() {
    void handleSplit();
  }

  function handleToggleRules() {
    setIsRulesOpen((open) => !open);
  }

  function handleRuleChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const index = Number(event.currentTarget.dataset.ruleIndex);
    const field = event.currentTarget.dataset.ruleField as
      | keyof RegexRule
      | undefined;

    if (!Number.isInteger(index) || !field) return;

    updateRule(
      index,
      field,
      field === 'enabled'
        ? event.target.checked
        : event.target.value,
    );
  }

  function handleRemoveRule(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const index = Number(event.currentTarget.dataset.ruleIndex);
    if (Number.isInteger(index)) {
      removeRule(index);
    }
  }

  return (
    <section className={styles.section}>
      <button
        type="button"
        className={styles.toggle}
        onClick={handleToggleOpen}
        aria-expanded={isOpen}
      >
        <span className={styles.toggleMain}>
          {isOpen ? (
            <ChevronDown size={15} strokeWidth={2} />
          ) : (
            <ChevronRight size={15} strokeWidth={2} />
          )}
          <Scissors size={15} strokeWidth={1.8} />
          <strong>Chuẩn bị kịch bản</strong>
        </span>
        <span className={styles.summary}>
          {chunks.length} chunks
        </span>
      </button>

      {isOpen && (
        <div className={styles.body}>
          {projectScriptStatus !== 'ready' && (
            <div className={styles.sourceWarning} role="alert">
              <strong>Chưa thể tạo voice</strong>
              <span>
                {projectScriptStatus === 'unconfigured'
                  ? 'Workflow chưa chỉ định file “Kịch bản chuyển sang Bước 3”.'
                  : projectScriptStatus === 'missing'
                    ? `File kịch bản đã chỉ định chưa tồn tại${
                        projectScriptPath
                          ? `: ${projectScriptPath}`
                          : '.'
                      }`
                    : 'File kịch bản đã chỉ định đang rỗng.'}
              </span>
            </div>
          )}

          <div className={styles.heading}>
            <div className={styles.sourceHeading}>
              <label htmlFor="chunk-script-input">
                Nội dung kịch bản
              </label>
              {projectScriptPath && (
                <span
                  className={
                    projectScriptStatus === 'ready'
                      ? styles.sourceReady
                      : styles.sourceUnavailable
                  }
                >
                  {projectScriptPath}
                </span>
              )}
            </div>
            <button
              type="button"
              className={`${styles.textButton} ${styles.danger}`}
              onClick={handleClearClick}
              disabled={!scriptInput && chunks.length === 0}
            >
              <Trash2 size={12} strokeWidth={1.8} />
              Xóa
            </button>
          </div>

          <textarea
            id="chunk-script-input"
            className={`textarea font-mono ${styles.scriptInput}`}
            rows={5}
            placeholder="Dán kịch bản podcast thô vào đây..."
            value={scriptInput}
            onChange={handleScriptInputChange}
          />

          <div className={styles.settings}>
            <label>
              <span>Dòng/đoạn</span>
              <input
                type="number"
                className="input font-mono"
                min={1}
                max={50}
                value={chunkCount}
                onChange={handleChunkCountChange}
              />
            </label>

            <label>
              <span>Gối dòng</span>
              <input
                type="number"
                className="input font-mono"
                min={0}
                max={10}
                value={overlapLines}
                onChange={handleOverlapLinesChange}
              />
            </label>

            <Button
              variant="primary"
              onClick={handleSplitClick}
              disabled={!scriptInput.trim() || isProcessing}
              style={{ height: '30px' }}
            >
              {isProcessing ? 'Đang chia...' : 'Xử lý & Chia'}
            </Button>
          </div>

          <button
            type="button"
            className={styles.rulesToggle}
            onClick={handleToggleRules}
            aria-expanded={isRulesOpen}
          >
            <span>
              {isRulesOpen ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )}
              <Sliders size={13} />
              Quy tắc Regex
            </span>
            <span>{regexRules.length}</span>
          </button>

          {isRulesOpen && (
            <div className={styles.rulesList}>
              {regexRules.map((rule, index) => (
                <div className={styles.ruleRow} key={index}>
                  <input
                    type="checkbox"
                    data-rule-index={index}
                    data-rule-field="enabled"
                    checked={rule.enabled}
                    onChange={handleRuleChange}
                    aria-label={`Bật quy tắc ${index + 1}`}
                  />
                  <input
                    type="text"
                    className="input font-mono"
                    data-rule-index={index}
                    data-rule-field="pattern"
                    value={rule.pattern}
                    onChange={handleRuleChange}
                    placeholder="Regex"
                  />
                  <input
                    type="text"
                    className="input font-mono"
                    data-rule-index={index}
                    data-rule-field="replacement"
                    value={rule.replacement}
                    onChange={handleRuleChange}
                    placeholder="Thay bằng"
                  />
                  <button
                    type="button"
                    className="icon-button text-danger"
                    data-rule-index={index}
                    onClick={handleRemoveRule}
                    aria-label={`Xóa quy tắc ${index + 1}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}

              <button
                type="button"
                className={styles.textButton}
                onClick={addRule}
              >
                <Plus size={12} />
                Thêm quy tắc
              </button>
            </div>
          )}

          {message && (
            <div className={styles.message}>
              {message}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
