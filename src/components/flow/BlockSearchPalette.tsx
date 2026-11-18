import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  Code2,
  Eye,
  FileText,
  FolderOpen,
  GitBranch,
  MessageSquare,
  Play,
  Repeat,
  Save,
  Scissors,
  Search,
  StickyNote,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import type { FlowNodeType } from '../../types';
import { FLOW_BLOCK_CATALOG, type FlowBlockCatalogItem } from './blockCatalog';
import styles from './BlockSearchPalette.module.css';

interface BlockSearchPaletteProps {
  open: boolean;
  anchorPosition?: { x: number; y: number } | null;
  connectionHint?: string | null;
  onlyConnectableTargets?: boolean;
  onSelect: (type: FlowNodeType) => void;
  onClose: () => void;
}

function renderCatalogIcon(type: FlowNodeType) {
  switch (type) {
    case 'podcast.scenario':
      return <FileText size={14} strokeWidth={2} />;
    case 'podcast.chat-session':
      return <MessageSquare size={14} strokeWidth={2} />;
    case 'podcast.script-split':
      return <Scissors size={14} strokeWidth={2} />;
    case 'podcast.tts-chunk':
      return <Volume2 size={14} strokeWidth={2} />;
    case 'flow.start':
      return <Play size={14} strokeWidth={2} />;
    case 'flow.variable':
      return <Braces size={14} strokeWidth={2} />;
    case 'flow.template':
      return <FileText size={14} strokeWidth={2} />;
    case 'flow.evaluate':
      return <Code2 size={14} strokeWidth={2} />;
    case 'flow.condition':
      return <GitBranch size={14} strokeWidth={2} />;
    case 'flow.for-each':
      return <Repeat size={14} strokeWidth={2} />;
    case 'flow.human-review':
      return <UserCheck size={14} strokeWidth={2} />;
    case 'flow.display':
      return <Eye size={14} strokeWidth={2} />;
    case 'flow.note':
      return <StickyNote size={14} strokeWidth={2} />;
    case 'flow.json-extract':
      return <Braces size={14} strokeWidth={2} />;
    case 'flow.file-read':
      return <FolderOpen size={14} strokeWidth={2} />;
    case 'flow.file-write':
      return <Save size={14} strokeWidth={2} />;
    default:
      return <Code2 size={14} strokeWidth={2} />;
  }
}

function getTileClass(category: FlowBlockCatalogItem['category']): string {
  if (category === 'podcast') return `${styles.iconTile} ${styles.iconTilePodcast}`;
  if (category === 'output') return `${styles.iconTile} ${styles.iconTileOutput}`;
  return `${styles.iconTile} ${styles.iconTileLogic}`;
}

export const BlockSearchPalette: React.FC<BlockSearchPaletteProps> = ({
  open,
  anchorPosition,
  connectionHint,
  onlyConnectableTargets = false,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FLOW_BLOCK_CATALOG.filter((item) => {
      if (onlyConnectableTargets && item.inputs.length === 0) {
        return false;
      }
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q))
      );
    });
  }, [query, onlyConnectableTargets]);

  const podcastItems = useMemo(
    () => filteredItems.filter((item) => item.category === 'podcast'),
    [filteredItems],
  );
  const otherItems = useMemo(
    () => filteredItems.filter((item) => item.category !== 'podcast'),
    [filteredItems],
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open, anchorPosition]);

  useEffect(() => {
    const el = popoverRef.current;
    if (!el || !open) return;
    if (!anchorPosition) {
      el.style.left = '';
      el.style.top = '';
      return;
    }
    const maxW = window.innerWidth - 332;
    const maxH = window.innerHeight - 430;
    const clampedLeft = Math.max(12, Math.min(anchorPosition.x + 8, maxW));
    const clampedTop = Math.max(56, Math.min(anchorPosition.y - 24, maxH));
    el.style.left = `${clampedLeft}px`;
    el.style.top = `${clampedTop}px`;
  }, [open, anchorPosition]);

  useEffect(() => {
    if (activeIndex >= filteredItems.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, filteredItems.length]);

  const handleQueryChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setQuery(e.target.value);
      setActiveIndex(0);
    },
    [],
  );

  const handleClearQuery = useCallback(() => {
    setQuery('');
    setActiveIndex(0);
    inputRef.current?.focus();
  }, []);

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filteredItems.length > 0) {
          setActiveIndex((prev) => (prev + 1) % filteredItems.length);
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filteredItems.length > 0) {
          setActiveIndex(
            (prev) => (prev - 1 + filteredItems.length) % filteredItems.length,
          );
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const picked = filteredItems[activeIndex];
        if (picked) {
          onSelect(picked.type);
        }
      }
    },
    [filteredItems, activeIndex, onSelect, onClose],
  );

  const handleItemClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const type = e.currentTarget.dataset.blockType as FlowNodeType | undefined;
      if (type) {
        onSelect(type);
      }
    },
    [onSelect],
  );

  const handleItemMouseEnter = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(e.currentTarget.dataset.index);
      if (Number.isFinite(idx)) {
        setActiveIndex(idx);
      }
    },
    [],
  );

  if (!open) return null;

  const flatOffset = podcastItems.length;

  return (
    <>
      <div className={styles.backdrop} onClick={onClose} aria-hidden="true" />
      <div
        ref={popoverRef}
        className={
          anchorPosition
            ? styles.popover
            : `${styles.popover} ${styles.popoverCentered}`
        }
        role="dialog"
        aria-label="Search for blocks"
      >
        {connectionHint && (
          <div className={styles.hintBar}>
            <span>Kéo nối từ port</span>
            <span className={styles.hintBadge}>{connectionHint}</span>
          </div>
        )}

        <div className={styles.searchWrap}>
          <div className={styles.searchBox}>
            <Search size={14} className={styles.searchIcon} />
            <input
              ref={inputRef}
              type="text"
              className={styles.searchInput}
              value={query}
              onChange={handleQueryChange}
              onKeyDown={handleInputKeyDown}
              placeholder="Search for blocks..."
              aria-label="Search for blocks"
            />
            {query && (
              <button
                type="button"
                className={styles.clearBtn}
                onClick={handleClearQuery}
                title="Xóa từ khóa"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className={styles.list}>
          {filteredItems.length === 0 ? (
            <div className={styles.emptyState}>
              Không tìm thấy block phù hợp với &ldquo;{query}&rdquo;.
            </div>
          ) : (
            <>
              {podcastItems.length > 0 && (
                <>
                  <div className={styles.sectionTitle}>3 Bước Podcast</div>
                  {podcastItems.map((item, idx) => (
                    <button
                      key={item.type}
                      type="button"
                      data-block-type={item.type}
                      data-index={idx}
                      className={`${styles.itemBtn} ${
                        activeIndex === idx ? styles.itemBtnActive : ''
                      }`}
                      onClick={handleItemClick}
                      onMouseEnter={handleItemMouseEnter}
                    >
                      <span className={getTileClass(item.category)}>
                        {renderCatalogIcon(item.type)}
                      </span>
                      <span className={styles.itemText}>
                        <div className={styles.itemTitle}>{item.label}</div>
                        <div className={styles.itemDesc}>{item.description}</div>
                      </span>
                    </button>
                  ))}
                </>
              )}

              {otherItems.length > 0 && (
                <>
                  <div className={styles.sectionTitle}>Logic &amp; Dữ liệu</div>
                  {otherItems.map((item, idx) => {
                    const flatIdx = flatOffset + idx;
                    return (
                      <button
                        key={item.type}
                        type="button"
                        data-block-type={item.type}
                        data-index={flatIdx}
                        className={`${styles.itemBtn} ${
                          activeIndex === flatIdx ? styles.itemBtnActive : ''
                        }`}
                        onClick={handleItemClick}
                        onMouseEnter={handleItemMouseEnter}
                      >
                        <span className={getTileClass(item.category)}>
                          {renderCatalogIcon(item.type)}
                        </span>
                        <span className={styles.itemText}>
                          <div className={styles.itemTitle}>{item.label}</div>
                          <div className={styles.itemDesc}>{item.description}</div>
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </>
          )}
        </div>

        <div className={styles.footer}>
          <span>↑↓ chọn block</span>
          <span>↵ thêm vào flow · Esc đóng</span>
        </div>
      </div>
    </>
  );
};
