import React, { useMemo } from 'react';
import styles from './MarkdownContent.module.css';

interface MarkdownContentProps {
  content: string;
  className?: string;
}

function renderInlineNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const tokenKey = `${keyPrefix}-t-${idx}`;
    idx += 1;

    if (token.startsWith('[') && token.endsWith(')')) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
      if (linkMatch) {
        nodes.push(
          <span key={tokenKey} title={linkMatch[2]}>
            {linkMatch[1]}
          </span>,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      nodes.push(
        <code key={tokenKey} className={styles.inlineCode}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      nodes.push(<strong key={tokenKey}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*') && token.length >= 2) {
      nodes.push(<em key={tokenKey}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(token);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function parseMarkdownBlocks(rawContent: string): React.ReactNode[] {
  const lines = String(rawContent || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];

  let i = 0;
  let blockIdx = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={`b-${blockIdx}`} className={styles.codeBlock}>
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      blockIdx += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`b-${blockIdx}`} className={styles.hr} />);
      blockIdx += 1;
      i += 1;
      continue;
    }

    // Headings (# đến ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const key = `b-${blockIdx}`;
      blockIdx += 1;
      i += 1;
      if (level === 1) {
        blocks.push(
          <h1 key={key} className={styles.h1}>
            {renderInlineNodes(headingText, key)}
          </h1>,
        );
      } else if (level === 2) {
        blocks.push(
          <h2 key={key} className={styles.h2}>
            {renderInlineNodes(headingText, key)}
          </h2>,
        );
      } else {
        blocks.push(
          <h3 key={key} className={styles.h3}>
            {renderInlineNodes(headingText, key)}
          </h3>,
        );
      }
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const key = `b-${blockIdx}`;
      blockIdx += 1;
      blocks.push(
        <blockquote key={key} className={styles.blockquote}>
          {quoteLines.map((qLine, qIdx) => (
            <div key={`${key}-q-${qIdx}`}>
              {renderInlineNodes(qLine, `${key}-q-${qIdx}`)}
            </div>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      const key = `b-${blockIdx}`;
      blockIdx += 1;
      blocks.push(
        <ul key={key} className={styles.list}>
          {items.map((itemText, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`} className={styles.listItem}>
              {renderInlineNodes(itemText, `${key}-li-${itemIdx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      const key = `b-${blockIdx}`;
      blockIdx += 1;
      blocks.push(
        <ol key={key} className={styles.list}>
          {items.map((itemText, itemIdx) => (
            <li key={`${key}-oli-${itemIdx}`} className={styles.listItem}>
              {renderInlineNodes(itemText, `${key}-oli-${itemIdx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (gom các dòng liền nhau không phải syntax block)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith('```') ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^(#{1,3})\s+/.test(curTrim) ||
        curTrim.startsWith('>') ||
        /^[-*+]\s+/.test(curTrim) ||
        /^\d+\.\s+/.test(curTrim)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }

    const key = `b-${blockIdx}`;
    blockIdx += 1;
    blocks.push(
      <p key={key} className={styles.paragraph}>
        {paraLines.map((pLine, pIdx) => (
          <React.Fragment key={`${key}-p-${pIdx}`}>
            {pIdx > 0 && <br />}
            {renderInlineNodes(pLine, `${key}-p-${pIdx}`)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return blocks;
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({
  content,
  className,
}) => {
  const renderedBlocks = useMemo(() => parseMarkdownBlocks(content), [content]);
  return (
    <div className={className ? `${styles.markdownRoot} ${className}` : styles.markdownRoot}>
      {renderedBlocks}
    </div>
  );
};
