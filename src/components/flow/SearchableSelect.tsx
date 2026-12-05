import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import styles from './SearchableSelect.module.css';

export interface SearchableSelectOption {
  value: string;
  label: string;
  subtitle?: string;
  keywords?: string;
}

export interface SearchableSelectProps {
  value: string;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  popoverTitle?: string;
  emptyText?: string;
  allowEmptyOptionLabel?: string;
  ariaLabel?: string;
  embedded?: boolean;
  onChange: (nextValue: string) => void;
}

/**
 * Droplist có thanh tìm kiếm đồng bộ giao diện với UnifiedFieldPicker,
 * hỗ trợ chọn Kịch bản hoặc giá trị tĩnh nhiều lựa chọn trên cả Block và Inspector.
 */
export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  options,
  placeholder = '-- Chọn --',
  searchPlaceholder = 'Tìm kiếm...',
  popoverTitle,
  emptyText = 'Không tìm thấy mục phù hợp.',
  allowEmptyOptionLabel,
  ariaLabel,
  embedded = false,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);

    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutsideMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.subtitle || ''} ${opt.keywords || ''} ${opt.value}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  const handleToggle = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setOpen((prev) => {
      if (!prev) setQuery('');
      return !prev;
    });
  }, []);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setQuery(event.target.value);
    },
    [],
  );

  const handleClearSearch = useCallback(() => {
    setQuery('');
    searchInputRef.current?.focus();
  }, []);

  const handleSelectOption = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const nextVal = event.currentTarget.dataset.optionValue ?? '';
      onChange(nextVal);
      setOpen(false);
      setQuery('');
    },
    [onChange],
  );

  const displayLabel = selectedOption
    ? selectedOption.label
    : value
      ? value
      : placeholder;

  return (
    <div
      ref={wrapRef}
      className={`${embedded ? styles.wrapEmbedded : styles.wrap} nodrag`}
    >
      <button
        type="button"
        className={`${styles.trigger} ${
          embedded ? styles.triggerEmbedded : ''
        } ${open ? styles.triggerOpen : ''}`}
        onClick={handleToggle}
        aria-expanded={open}
        aria-label={ariaLabel}
        title={displayLabel}
      >
        <span
          className={`${styles.triggerLabel} ${
            !selectedOption && !value ? styles.triggerPlaceholder : ''
          }`}
        >
          {displayLabel}
        </span>
        <ChevronDown
          size={12}
          className={`${styles.triggerChevron} ${
            open ? styles.triggerChevronOpen : ''
          }`}
        />
      </button>

      {open && (
        <div
          className={`${styles.popover} ${
            embedded ? styles.popoverEmbedded : ''
          }`}
          data-flow-wheel-lock="true"
        >
          {popoverTitle && (
            <div className={styles.popoverHeader}>
              <span className={styles.popoverTitle}>{popoverTitle}</span>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={handleClose}
                aria-label="Đóng danh sách"
              >
                <X size={12} />
              </button>
            </div>
          )}

          <div className={styles.searchBar}>
            <Search size={11} className={styles.searchIcon} />
            <input
              ref={searchInputRef}
              type="text"
              className={`${styles.searchInput} nokey`}
              value={query}
              onChange={handleSearchChange}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
            />
            {query && (
              <button
                type="button"
                className={styles.searchClearBtn}
                onClick={handleClearSearch}
                aria-label="Xóa từ khóa tìm kiếm"
              >
                <X size={10} />
              </button>
            )}
          </div>

          <div className={styles.list}>
            {allowEmptyOptionLabel && !query.trim() && (
              <button
                type="button"
                className={`${styles.optionItem} ${
                  value === '' ? styles.optionItemActive : ''
                }`}
                data-option-value=""
                onClick={handleSelectOption}
              >
                <span className={styles.optionText}>
                  <span className={styles.optionLabel}>
                    {allowEmptyOptionLabel}
                  </span>
                </span>
                {value === '' && <Check size={12} className={styles.optionCheck} />}
              </button>
            )}

            {filteredOptions.length === 0 ? (
              <div className={styles.empty}>{emptyText}</div>
            ) : (
              filteredOptions.map((opt) => {
                const isActive = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={`${styles.optionItem} ${
                      isActive ? styles.optionItemActive : ''
                    }`}
                    data-option-value={opt.value}
                    onClick={handleSelectOption}
                    title={opt.label}
                  >
                    <span className={styles.optionText}>
                      <span className={styles.optionLabel}>{opt.label}</span>
                      {opt.subtitle && (
                        <span className={styles.optionSubtitle}>
                          {opt.subtitle}
                        </span>
                      )}
                    </span>
                    {isActive && (
                      <Check size={12} className={styles.optionCheck} />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
