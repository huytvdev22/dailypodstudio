import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Maximize2,
  Minimize2,
  Play,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  buildContextCompletions,
  evaluateSyntaxDryRun,
  tokenizeCode,
  validateCodeSyntax,
  type CodeCompletionItem,
  type CodeEditorMode,
  type CodePresetItem,
  type CodeTokenType,
} from '../utils/codeSyntax';
import styles from './CodeEditorField.module.css';

const TOKEN_CLASS_MAP: Record<CodeTokenType, string> = {
  keyword: styles.tokKeyword,
  string: styles.tokString,
  number: styles.tokNumber,
  boolean: styles.tokBoolean,
  builtin: styles.tokBuiltin,
  variable: styles.tokVariable,
  operator: styles.tokOperator,
  templateTag: styles.tokTemplateTag,
  property: styles.tokProperty,
  comment: styles.tokComment,
  punctuation: styles.tokPunctuation,
  plain: styles.tokPlain,
};

const MODE_LABELS: Record<CodeEditorMode, string> = {
  'js-expression': 'JS Sandbox',
  json: 'JSON',
  template: 'Template',
};

const AUTO_CLOSE_PAIRS: Record<string, string> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '"': '"',
  "'": "'",
};

export interface CodeEditorFieldProps {
  value: string;
  onChange: (nextValue: string) => void;
  mode: CodeEditorMode;
  placeholder?: string;
  allowEmpty?: boolean;
  sampleData?: unknown;
  flowVariables?: Array<{ name: string; preview?: string }>;
  presets?: CodePresetItem[];
  externalError?: string | null;
}

export const CodeEditorField: React.FC<CodeEditorFieldProps> = ({
  value,
  onChange,
  mode,
  placeholder,
  allowEmpty = true,
  sampleData,
  flowVariables = [],
  presets = [],
  externalError = null,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const [expanded, setExpanded] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [completionOpen, setCompletionOpen] = useState(false);
  const [completionQuery, setCompletionQuery] = useState('');
  const [completionReplaceStart, setCompletionReplaceStart] = useState<number>(0);
  const [activeCompletionIdx, setActiveCompletionIdx] = useState(0);
  const [dryRunResult, setDryRunResult] = useState<
    { ok: true; text: string } | { ok: false; error: string } | null
  >(null);

  const validation = useMemo(
    () => validateCodeSyntax(value, mode, { allowEmpty }),
    [allowEmpty, mode, value],
  );

  const tokens = useMemo(() => tokenizeCode(value, mode), [mode, value]);

  const lineNumbers = useMemo(() => {
    const count = Math.max(1, String(value || '').split('\n').length);
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [value]);

  const contextCompletions = useMemo(
    () => buildContextCompletions({ mode, sampleData, flowVariables }),
    [flowVariables, mode, sampleData],
  );

  const filteredCompletions = useMemo(() => {
    if (!completionOpen) return [];
    const q = completionQuery.trim().toLowerCase();
    if (!q) return contextCompletions.slice(0, 12);
    return contextCompletions
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.detail.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [completionOpen, completionQuery, contextCompletions]);

  const quickChips = useMemo(
    () => contextCompletions.slice(0, 8),
    [contextCompletions],
  );

  const syncScroll = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = el.scrollTop;
      highlightRef.current.scrollLeft = el.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = el.scrollTop;
    }
  }, []);

  const applyCompletion = useCallback(
    (item: CodeCompletionItem) => {
      const el = textareaRef.current;
      const cursor = el ? el.selectionStart : value.length;
      const start = Math.max(0, Math.min(completionReplaceStart, cursor));
      const next =
        value.slice(0, start) + item.insertText + value.slice(cursor);
      onChange(next);
      setCompletionOpen(false);
      window.requestAnimationFrame(() => {
        if (!textareaRef.current) return;
        const nextPos = start + item.insertText.length;
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      });
    },
    [completionReplaceStart, onChange, value],
  );

  const insertAtCursor = useCallback(
    (snippet: string) => {
      const el = textareaRef.current;
      if (!el) {
        onChange(value ? `${value}${snippet}` : snippet);
        return;
      }
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? start;
      const next = value.slice(0, start) + snippet + value.slice(end);
      onChange(next);
      window.requestAnimationFrame(() => {
        if (!textareaRef.current) return;
        const pos = start + snippet.length;
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(pos, pos);
      });
    },
    [onChange, value],
  );

  const updateCompletionTrigger = useCallback(
    (nextText: string, cursorPos: number) => {
      if (contextCompletions.length === 0) {
        setCompletionOpen(false);
        return;
      }
      const beforeCursor = nextText.slice(0, cursorPos);
      if (mode === 'template') {
        const match = /\{\{([a-zA-Z0-9_.$[\]-]*)$/.exec(beforeCursor);
        if (match) {
          setCompletionReplaceStart(cursorPos - match[0].length);
          setCompletionQuery(match[1]);
          setActiveCompletionIdx(0);
          setCompletionOpen(true);
          return;
        }
      } else if (mode === 'js-expression') {
        const match = /(?:^|[^a-zA-Z0-9_$])((?:data|vars|item|outputs)\.[a-zA-Z0-9_.$[\]]*|(?:data|vars|item)\.?)$/.exec(
          beforeCursor,
        );
        if (match && match[1].includes('.')) {
          setCompletionReplaceStart(cursorPos - match[1].length);
          setCompletionQuery(match[1]);
          setActiveCompletionIdx(0);
          setCompletionOpen(true);
          return;
        }
      }
      setCompletionOpen(false);
    },
    [contextCompletions.length, mode],
  );

  const handleTextareaChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const nextVal = event.target.value;
      const cursorPos = event.target.selectionStart ?? nextVal.length;
      onChange(nextVal);
      updateCompletionTrigger(nextVal, cursorPos);
    },
    [onChange, updateCompletionTrigger],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing || event.key === 'Process') {
        return;
      }
      if (completionOpen && filteredCompletions.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveCompletionIdx((prev) =>
            (prev + 1) % filteredCompletions.length,
          );
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveCompletionIdx((prev) =>
            (prev - 1 + filteredCompletions.length) %
            filteredCompletions.length,
          );
          return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          const chosen =
            filteredCompletions[activeCompletionIdx] || filteredCompletions[0];
          if (chosen) applyCompletion(chosen);
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setCompletionOpen(false);
          return;
        }
      }

      // Ctrl+Space -> mở gợi ý biến theo ngữ cảnh
      if (event.ctrlKey && event.code === 'Space') {
        event.preventDefault();
        if (contextCompletions.length > 0) {
          const cursor = event.currentTarget.selectionStart ?? value.length;
          setCompletionReplaceStart(cursor);
          setCompletionQuery('');
          setActiveCompletionIdx(0);
          setCompletionOpen(true);
        }
        return;
      }

      // Tab -> thụt lề 2 space
      if (event.key === 'Tab') {
        event.preventDefault();
        const el = event.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const next = `${value.slice(0, start)}  ${value.slice(end)}`;
        onChange(next);
        window.requestAnimationFrame(() => {
          el.setSelectionRange(start + 2, start + 2);
        });
        return;
      }

      // Auto-close brackets / quotes khi không phải template prose
      if (
        mode !== 'template' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        AUTO_CLOSE_PAIRS[event.key]
      ) {
        const el = event.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const closing = AUTO_CLOSE_PAIRS[event.key];
        const nextChar = value[end] || '';
        const canAutoClose =
          start !== end ||
          !nextChar ||
          /^[\s)\]},]$/.test(nextChar);
        if (canAutoClose) {
          event.preventDefault();
          const selected = value.slice(start, end);
          const next = `${value.slice(0, start)}${event.key}${selected}${closing}${value.slice(end)}`;
          onChange(next);
          window.requestAnimationFrame(() => {
            el.setSelectionRange(start + 1, end + 1);
          });
        }
      }
    },
    [
      activeCompletionIdx,
      applyCompletion,
      completionOpen,
      contextCompletions.length,
      filteredCompletions,
      mode,
      onChange,
      value,
    ],
  );

  const handleFormatJson = useCallback(() => {
    if (mode !== 'json') return;
    try {
      const parsed = JSON.parse(value.trim());
      onChange(JSON.stringify(parsed, null, 2));
    } catch {
      // Giữ nguyên khi JSON lỗi
    }
  }, [mode, onChange, value]);

  const handleToggleExpand = useCallback(() => {
    setExpanded((prev) => !prev);
  }, []);

  const handleTogglePresetMenu = useCallback(() => {
    setPresetOpen((prev) => !prev);
  }, []);

  const handleSelectPresetClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const presetId = event.currentTarget.dataset.presetId;
      const found = presets.find((p) => p.id === presetId);
      if (!found) return;
      onChange(found.code);
      setPresetOpen(false);
    },
    [onChange, presets],
  );

  const handleQuickChipClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const text = event.currentTarget.dataset.insert;
      if (!text) return;
      insertAtCursor(text);
    },
    [insertAtCursor],
  );

  const handleCompletionClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      const chosen = filteredCompletions[idx];
      if (chosen) applyCompletion(chosen);
    },
    [applyCompletion, filteredCompletions],
  );

  const handleDryRunClick = useCallback(() => {
    const varsMap: Record<string, unknown> = {};
    for (const fv of flowVariables) {
      if (fv.name) varsMap[fv.name] = fv.preview ?? '';
    }
    const res = evaluateSyntaxDryRun(value, mode, {
      data: sampleData,
      vars: varsMap,
      item: Array.isArray(sampleData) ? sampleData[0] : sampleData,
      index: 0,
    });
    if (res.ok) {
      const formatted =
        typeof res.value === 'string'
          ? res.value
          : JSON.stringify(res.value, null, 2);
      setDryRunResult({ ok: true, text: formatted ?? String(res.value) });
    } else {
      setDryRunResult({ ok: false, error: res.error });
    }
  }, [flowVariables, mode, sampleData, value]);

  const handleCloseDryRun = useCallback(() => {
    setDryRunResult(null);
  }, []);

  const effectiveError = externalError || validation.error;
  const hasContent = Boolean(value.trim());

  return (
    <div className={styles.wrapper}>
      <div
        className={`${styles.editorFrame} ${
          effectiveError ? styles.editorFrameError : ''
        }`}
      >
        <div className={styles.toolbar}>
          <div className={styles.toolbarLeft}>
            <span className={styles.modeBadge}>
              <Code2 size={11} />
              <span>{MODE_LABELS[mode]}</span>
            </span>

            {effectiveError ? (
              <span className={styles.statusError}>
                <AlertTriangle size={11} />
                <span>Lỗi cú pháp</span>
              </span>
            ) : validation.warning ? (
              <span className={styles.statusWarning}>
                <AlertTriangle size={11} />
                <span>Cảnh báo</span>
              </span>
            ) : hasContent ? (
              <span className={styles.statusValid}>
                <CheckCircle2 size={11} />
                <span>Hợp lệ</span>
              </span>
            ) : null}
          </div>

          <div className={styles.toolbarActions}>
            {mode === 'json' && (
              <button
                type="button"
                className={styles.toolBtn}
                onClick={handleFormatJson}
                disabled={!hasContent || Boolean(validation.error)}
                title="Định dạng JSON gọn đẹp (2 spaces)"
              >
                <Wand2 size={10} />
                <span>Format</span>
              </button>
            )}

            {(mode === 'js-expression' || mode === 'template') && (
              <button
                type="button"
                className={styles.toolBtn}
                onClick={handleDryRunClick}
                disabled={!hasContent || Boolean(validation.error)}
                title="Chạy thử nhanh biểu thức trên dữ liệu mẫu đầu vào"
              >
                <Play size={10} />
                <span>Thử mẫu</span>
              </button>
            )}

            {presets.length > 0 && (
              <div className={styles.presetMenuWrap}>
                <button
                  type="button"
                  className={styles.toolBtn}
                  onClick={handleTogglePresetMenu}
                  title="Chèn nhanh biểu thức / JSON mẫu"
                >
                  <Sparkles size={10} />
                  <span>Mẫu nhanh</span>
                </button>
                {presetOpen && (
                  <div className={styles.presetMenu}>
                    {presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={styles.presetItemBtn}
                        data-preset-id={preset.id}
                        onClick={handleSelectPresetClick}
                      >
                        <span className={styles.presetItemTitle}>
                          {preset.label}
                        </span>
                        <span className={styles.presetItemDesc}>
                          {preset.description}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              className={styles.toolBtn}
              onClick={handleToggleExpand}
              title={expanded ? 'Thu gọn chiều cao' : 'Mở rộng khung soạn thảo'}
            >
              {expanded ? <Minimize2 size={10} /> : <Maximize2 size={10} />}
            </button>
          </div>
        </div>

        <div
          className={`${styles.surfaceWrap} ${
            expanded ? styles.surfaceWrapExpanded : ''
          }`}
        >
          <div ref={gutterRef} className={styles.gutter} aria-hidden="true">
            {lineNumbers.map((num) => (
              <div key={num}>{num}</div>
            ))}
          </div>

          <div className={styles.codeStack}>
            <pre
              ref={highlightRef}
              aria-hidden="true"
              className={`${styles.highlightLayer} ${
                expanded ? styles.highlightLayerExpanded : ''
              }`}
            >
              {tokens.map((tok, idx) => (
                <span key={idx} className={TOKEN_CLASS_MAP[tok.type]}>
                  {tok.text}
                </span>
              ))}
              {value.endsWith('\n') ? '\n ' : ''}
            </pre>

            <textarea
              ref={textareaRef}
              className={styles.inputLayer}
              value={value}
              onChange={handleTextareaChange}
              onKeyDown={handleKeyDown}
              onScroll={syncScroll}
              placeholder={placeholder}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="none"
            />
          </div>

          {completionOpen && filteredCompletions.length > 0 && (
            <div className={styles.completionPopup} role="listbox">
              {filteredCompletions.map((item, idx) => (
                <button
                  key={`${item.insertText}-${idx}`}
                  type="button"
                  data-index={idx}
                  className={`${styles.completionItem} ${
                    idx === activeCompletionIdx
                      ? styles.completionItemActive
                      : ''
                  }`}
                  onClick={handleCompletionClick}
                >
                  <span className={styles.completionLabel}>{item.label}</span>
                  <span className={styles.completionDetail}>{item.detail}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {quickChips.length > 0 && (
        <div className={styles.quickBar}>
          <span className={styles.quickLabel}>Chèn nhanh (Ctrl+Space):</span>
          {quickChips.map((chip) => (
            <button
              key={chip.insertText}
              type="button"
              className={styles.quickChip}
              data-insert={chip.insertText}
              onClick={handleQuickChipClick}
              title={chip.detail}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {effectiveError && (
        <div className={styles.errorBox}>
          <AlertTriangle size={13} />
          <span>{effectiveError}</span>
        </div>
      )}

      {!effectiveError && validation.warning && (
        <div className={styles.warningBox}>
          <AlertTriangle size={13} />
          <span>{validation.warning}</span>
        </div>
      )}

      {dryRunResult && (
        <div className={styles.dryRunBox}>
          <div className={styles.dryRunHeader}>
            <span>
              {dryRunResult.ok
                ? 'Kết quả chạy thử với dữ liệu mẫu:'
                : `Lỗi chạy thử: ${dryRunResult.error}`}
            </span>
            <button
              type="button"
              className={styles.dryRunCloseBtn}
              onClick={handleCloseDryRun}
            >
              <X size={12} />
            </button>
          </div>
          {dryRunResult.ok && (
            <pre className={styles.dryRunPre}>{dryRunResult.text}</pre>
          )}
        </div>
      )}
    </div>
  );
};
