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

export interface ChunkPreparationSectionProps {
  onChunksChanged: (chunks: ChunkItem[]) => void;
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
> = ({ onChunksChanged }) => {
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
      if (saved.cachedScript) {
        setScriptInput(saved.cachedScript);
      }
    });

    void api.getChunks().then((savedChunks) => {
      if (savedChunks?.length) {
        publishChunks(savedChunks);
      }
    });
  }, []);

  const handleSplit = async () => {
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
  };

  const handleClear = async () => {
    setScriptInput('');
    publishChunks([]);
    setMessage(null);

    const api = window.podcastStudioApi;
    if (api) {
      await api.saveChunks([]);
      await api.clearChunkStatuses();
    }

    saveSettings(regexRules, chunkCount, overlapLines, '');
  };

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

  const addRule = () => {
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
  };

  return (
    <section className="ai-studio-compact-section">
      <button
        type="button"
        className="compact-section-toggle"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
      >
        <span className="compact-section-toggle-main">
          {isOpen ? (
            <ChevronDown size={15} strokeWidth={2} />
          ) : (
            <ChevronRight size={15} strokeWidth={2} />
          )}
          <Scissors size={15} strokeWidth={1.8} />
          <strong>Chuẩn bị kịch bản</strong>
        </span>
        <span className="compact-section-summary font-mono">
          {chunks.length} chunks
        </span>
      </button>

      {isOpen && (
        <div className="compact-section-body chunk-preparation-body">
          <div className="chunk-preparation-heading">
            <label htmlFor="chunk-script-input">
              Nội dung kịch bản
            </label>
            <button
              type="button"
              className="compact-text-button text-danger"
              onClick={() => void handleClear()}
              disabled={!scriptInput && chunks.length === 0}
            >
              <Trash2 size={12} strokeWidth={1.8} />
              Xóa
            </button>
          </div>

          <textarea
            id="chunk-script-input"
            className="textarea font-mono chunk-preparation-input"
            rows={5}
            placeholder="Dán kịch bản podcast thô vào đây..."
            value={scriptInput}
            onChange={(event) => {
              const nextScript = event.target.value;
              setScriptInput(nextScript);
              saveSettings(
                regexRules,
                chunkCount,
                overlapLines,
                nextScript,
              );
            }}
          />

          <div className="chunk-preparation-settings">
            <label>
              <span>Dòng/đoạn</span>
              <input
                type="number"
                className="input font-mono"
                min={1}
                max={50}
                value={chunkCount}
                onChange={(event) => {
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
                }}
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
                onChange={(event) => {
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
                }}
              />
            </label>

            <Button
              variant="primary"
              onClick={() => void handleSplit()}
              disabled={!scriptInput.trim() || isProcessing}
              style={{ height: '30px' }}
            >
              {isProcessing ? 'Đang chia...' : 'Xử lý & Chia'}
            </Button>
          </div>

          <button
            type="button"
            className="chunk-rules-toggle"
            onClick={() => setIsRulesOpen((open) => !open)}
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
            <div className="chunk-rules-list">
              {regexRules.map((rule, index) => (
                <div className="chunk-rule-row" key={index}>
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(event) =>
                      updateRule(
                        index,
                        'enabled',
                        event.target.checked,
                      )
                    }
                    aria-label={`Bật quy tắc ${index + 1}`}
                  />
                  <input
                    type="text"
                    className="input font-mono"
                    value={rule.pattern}
                    onChange={(event) =>
                      updateRule(
                        index,
                        'pattern',
                        event.target.value,
                      )
                    }
                    placeholder="Regex"
                  />
                  <input
                    type="text"
                    className="input font-mono"
                    value={rule.replacement}
                    onChange={(event) =>
                      updateRule(
                        index,
                        'replacement',
                        event.target.value,
                      )
                    }
                    placeholder="Thay bằng"
                  />
                  <button
                    type="button"
                    className="icon-button text-danger"
                    onClick={() => removeRule(index)}
                    aria-label={`Xóa quy tắc ${index + 1}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}

              <button
                type="button"
                className="compact-text-button"
                onClick={addRule}
              >
                <Plus size={12} />
                Thêm quy tắc
              </button>
            </div>
          )}

          {message && (
            <div className="chunk-preparation-message font-mono">
              {message}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
