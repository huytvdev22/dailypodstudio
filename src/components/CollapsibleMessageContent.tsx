import React, { useCallback, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ConversationMessageRole } from '../types';
import {
  computeMessageCollapseMetrics,
  sliceMessagePreview,
} from '../utils/workflowRunTimeline';
import { parseJsonLenient } from '../utils/jsonPath';
import { DataTreeViewer } from './DataTreeViewer';
import { MarkdownContent } from './MarkdownContent';
import styles from './CollapsibleMessageContent.module.css';

export interface CollapsibleMessageContentProps {
  messageId: string;
  role: ConversationMessageRole | string;
  content: string;
  isRaw?: boolean;
  isLatestAssistant?: boolean;
  expanded?: boolean;
  onToggleExpand?: (messageId: string) => void;
}

const CollapsibleMessageContentInner: React.FC<CollapsibleMessageContentProps> = ({
  messageId,
  role,
  content,
  isRaw = false,
  isLatestAssistant = false,
  expanded,
  onToggleExpand,
}) => {
  const [localExpandedMap, setLocalExpandedMap] = useState<Record<string, boolean>>({});

  const metrics = useMemo(
    () => computeMessageCollapseMetrics(content, role, isLatestAssistant),
    [content, isLatestAssistant, role],
  );

  const resolvedExpanded =
    expanded !== undefined
      ? expanded
      : localExpandedMap[messageId] !== undefined
        ? localExpandedMap[messageId]
        : metrics.defaultExpanded;

  const isCollapsed = metrics.isCollapsible && !resolvedExpanded;
  const isUser = role === 'user';

  const structuredJson = useMemo(() => {
    if (isUser || isRaw) return null;
    const trimmed = String(content || '').trim();
    if (
      !trimmed.startsWith('{') &&
      !trimmed.startsWith('[') &&
      !/^```(?:json)?\s*[{[]/i.test(trimmed)
    ) {
      return null;
    }
    const parsed = parseJsonLenient(trimmed);
    if (parsed.ok && parsed.value && typeof parsed.value === 'object') {
      return parsed.value;
    }
    return null;
  }, [content, isRaw, isUser]);

  const shouldClipBody = isCollapsed && structuredJson === null;

  const displayContent = useMemo(
    () => (shouldClipBody ? sliceMessagePreview(content, role) : content),
    [content, role, shouldClipBody],
  );

  const handleToggleClick = useCallback(() => {
    if (onToggleExpand) {
      onToggleExpand(messageId);
      return;
    }
    setLocalExpandedMap((prev) => {
      const current =
        prev[messageId] !== undefined ? prev[messageId] : metrics.defaultExpanded;
      return { ...prev, [messageId]: !current };
    });
  }, [messageId, metrics.defaultExpanded, onToggleExpand]);

  return (
    <div className={styles.root}>
      <div
        className={`${styles.bodyContainer} ${
          shouldClipBody
            ? isUser
              ? styles.bodyClippedUser
              : styles.bodyClippedAssistant
            : ''
        }`}
      >
        {isUser || isRaw ? (
          <pre className={styles.rawPre}>{displayContent}</pre>
        ) : structuredJson !== null ? (
          <DataTreeViewer
            data={structuredJson}
            compact
            maxHeight={isCollapsed ? 240 : undefined}
          />
        ) : (
          <MarkdownContent content={displayContent} />
        )}
        {shouldClipBody && (
          <div
            className={`${styles.fadeOverlay} ${
              isUser ? styles.fadeUser : styles.fadeAssistant
            }`}
            aria-hidden="true"
          />
        )}
      </div>

      {metrics.isCollapsible && (
        <div className={styles.toggleRow}>
          <span className={styles.statsLabel}>
            {metrics.lineCount.toLocaleString('vi-VN')} dòng ·{' '}
            {metrics.charCount.toLocaleString('vi-VN')} ký tự
          </span>
          <button
            type="button"
            className={styles.toggleBtn}
            aria-expanded={!isCollapsed}
            onClick={handleToggleClick}
          >
            {isCollapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
            <span>{isCollapsed ? 'Xem đầy đủ' : 'Thu gọn'}</span>
          </button>
        </div>
      )}
    </div>
  );
};

export const CollapsibleMessageContent = React.memo(CollapsibleMessageContentInner);
