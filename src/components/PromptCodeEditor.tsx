import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Code2 } from 'lucide-react';
import {
  countPromptLines,
  extractPromptVariables,
  PromptVariableKind,
  tokenizePrompt,
} from '../utils/promptVariables';
import styles from './PromptCodeEditor.module.css';

export interface PromptCodeEditorProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  compact?: boolean;
  headerTitle?: string;
  dataQuestionIndex?: number;
  ariaLabel?: string;
}

function getTokenClassName(kind: PromptVariableKind): string {
  if (kind === 'step') return styles.varTokenStep;
  if (kind === 'vars') return styles.varTokenVars;
  return styles.varToken;
}

export const PromptCodeEditor: React.FC<PromptCodeEditorProps> = ({
  id,
  name,
  value,
  onChange,
  placeholder,
  compact = false,
  headerTitle,
  dataQuestionIndex,
  ariaLabel,
}) => {
  const preRef = useRef<HTMLPreElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const segments = useMemo(() => tokenizePrompt(value), [value]);
  const lineCount = useMemo(() => countPromptLines(value), [value]);
  const variableCount = useMemo(
    () => extractPromptVariables([{ label: '', text: value }]).length,
    [value],
  );

  const handleScroll = useCallback(
    (event: React.UIEvent<HTMLTextAreaElement>) => {
      if (!preRef.current) return;
      preRef.current.scrollTop = event.currentTarget.scrollTop;
      preRef.current.scrollLeft = event.currentTarget.scrollLeft;
    },
    [],
  );

  useEffect(() => {
    if (!preRef.current || !textareaRef.current) return;
    preRef.current.scrollTop = textareaRef.current.scrollTop;
    preRef.current.scrollLeft = textareaRef.current.scrollLeft;
  }, [value]);

  const trailingNewlineFix = value.endsWith('\n') ? '\u200b' : '';

  return (
    <div className={styles.editorShell}>
      <div
        className={`${styles.editorHeader} ${
          compact ? styles.editorHeaderCompact : ''
        }`}
      >
        <div className={styles.editorHeaderLeft}>
          <Code2 size={13} strokeWidth={1.9} />
          <span className={styles.editorTitle}>
            {headerTitle || 'PROMPT EDITOR'}
          </span>
          <span className={styles.syntaxHint}>{'{{biến}} / ${biến}'}</span>
        </div>

        <div className={styles.editorStats}>
          <span>{lineCount} dòng</span>
          <span className={styles.statDivider}>·</span>
          <span>{value.length} ký tự</span>
          <span className={styles.statDivider}>·</span>
          <span>{variableCount} biến</span>
        </div>
      </div>

      <div
        className={`${styles.editorViewport} ${
          compact ? styles.editorViewportCompact : ''
        }`}
      >
        <pre ref={preRef} className={styles.highlightLayer} aria-hidden="true">
          {segments.map((segment, index) =>
            segment.type === 'variable' ? (
              <mark key={index} className={getTokenClassName(segment.kind)}>
                {segment.raw}
              </mark>
            ) : (
              <React.Fragment key={index}>{segment.value}</React.Fragment>
            ),
          )}
          {trailingNewlineFix}
        </pre>

        <textarea
          ref={textareaRef}
          id={id}
          name={name}
          className={styles.textareaLayer}
          value={value}
          onChange={onChange}
          onScroll={handleScroll}
          placeholder={placeholder}
          aria-label={ariaLabel}
          data-question-index={dataQuestionIndex}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          autoComplete="off"
        />
      </div>
    </div>
  );
};
