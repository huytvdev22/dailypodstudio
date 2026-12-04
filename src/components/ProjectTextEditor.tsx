import React, { useEffect, useRef } from 'react';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { Lock } from 'lucide-react';
import styles from './ProjectTextEditor.module.css';

export interface ProjectTextEditorProps {
  value: string;
  extension?: string;
  readOnly?: boolean;
  ariaLabel?: string;
  onChange: (nextValue: string) => void;
  onSave?: () => void;
}

const srtLanguage = StreamLanguage.define({
  token(stream) {
    if (
      stream.sol() &&
      stream.match(/^\d+\s*$/)
    ) {
      return 'number';
    }
    if (
      stream.sol() &&
      stream.match(/^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}.*$/)
    ) {
      return 'keyword';
    }
    if (stream.match(/^\[[^\]]+\]/)) {
      return 'meta';
    }
    if (stream.match(/^\([^)]+\)/)) {
      return 'comment';
    }
    stream.next();
    return null;
  },
});

const studioLightHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#1d4ed8', fontWeight: '600' },
  { tag: tags.number, color: '#b45309', fontWeight: '600' },
  { tag: tags.string, color: '#047857' },
  { tag: tags.propertyName, color: '#0f766e', fontWeight: '500' },
  { tag: tags.bool, color: '#7c3aed', fontWeight: '600' },
  { tag: tags.null, color: '#6b7280', fontStyle: 'italic' },
  { tag: tags.heading, color: '#1e293b', fontWeight: '700' },
  { tag: tags.meta, color: '#7c3aed', fontWeight: '600' },
  { tag: tags.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: tags.link, color: '#2563eb', textDecoration: 'underline' },
  { tag: tags.punctuation, color: '#64748b' },
]);

function getLanguageExtension(extension = ''): Extension {
  const ext = extension.toLowerCase();
  if (ext === '.json') return json();
  if (ext === '.md' || ext === '.markdown') return markdown();
  if (ext === '.srt') return srtLanguage;
  return [];
}

/**
 * Trình xem & chỉnh sửa tệp dự án dựa trên CodeMirror 6:
 * hỗ trợ số dòng, highlight SRT/JSON/Markdown, word-wrap chuẩn và tìm kiếm Cmd/Ctrl+F.
 */
export const ProjectTextEditor: React.FC<ProjectTextEditorProps> = ({
  value,
  extension = '',
  readOnly = false,
  ariaLabel,
  onChange,
  onSave,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    const saveKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          onSaveRef.current?.();
          return true;
        },
      },
    ]);

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        foldGutter(),
        drawSelection(),
        bracketMatching(),
        highlightSelectionMatches(),
        search({ top: true }),
        EditorView.lineWrapping,
        syntaxHighlighting(studioLightHighlight),
        languageCompartmentRef.current.of(getLanguageExtension(extension)),
        readOnlyCompartmentRef.current.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        saveKeymap,
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel || 'Trình chỉnh sửa tệp dự án',
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: container,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Chỉ khởi tạo EditorView một lần khi mount; doc/language/readOnly đồng bộ qua các effect dưới
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      view.dispatch({
        changes: {
          from: 0,
          to: currentDoc.length,
          insert: value,
        },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: languageCompartmentRef.current.reconfigure(
        getLanguageExtension(extension),
      ),
    });
  }, [extension]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  return (
    <div className={styles.editorRoot}>
      {readOnly && (
        <div className={styles.readOnlyBanner}>
          <Lock size={12} />
          <span>
            Tệp hệ thống của dự án (chỉ xem để tránh làm hỏng cấu hình).
          </span>
        </div>
      )}
      <div ref={mountRef} className={styles.editorMount} />
    </div>
  );
};
