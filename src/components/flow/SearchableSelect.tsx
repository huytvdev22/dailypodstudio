import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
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
  emptyText?: string;
  ariaLabel?: string;
  embedded?: boolean;
  allowCustomValue?: boolean;
  onOpenChange?: (open: boolean) => void;
  onChange: (nextValue: string) => void;
}

function isLikelyCustomFilePath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return /[/\\]/.test(trimmed) || /\.[a-z0-9]{1,8}$/i.test(trimmed);
}

/**
 * Combobox cho phép gõ lọc trực tiếp ngay trên ô input (cả ở Block và Inspector)
 * và xổ thẳng danh sách lựa chọn bên dưới dạng overlay.
 */
export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  options,
  placeholder = 'Chọn hoặc gõ để tìm...',
  emptyText = 'Không tìm thấy mục phù hợp.',
  ariaLabel,
  embedded = false,
  allowCustomValue = false,
  onOpenChange,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [isEditingQuery, setIsEditingQuery] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const openRef = useRef(false);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value],
  );

  const selectedLabel = selectedOption ? selectedOption.label : value || '';

  const updateOpenState = useCallback(
    (nextOpen: boolean) => {
      if (openRef.current === nextOpen) return;
      openRef.current = nextOpen;
      setOpen(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [onOpenChange],
  );

  const closeAndResetQuery = useCallback(() => {
    updateOpenState(false);
    setIsEditingQuery(false);
    setQuery('');
  }, [updateOpenState]);

  const filteredOptions = useMemo(() => {
    const q = isEditingQuery ? query.trim().toLowerCase() : '';
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.subtitle || ''} ${opt.keywords || ''} ${opt.value}`.toLowerCase();
      return hay.includes(q);
    });
  }, [isEditingQuery, options, query]);

  const dismissPopover = useCallback(() => {
    if (
      allowCustomValue &&
      isEditingQuery &&
      filteredOptions.length === 0 &&
      isLikelyCustomFilePath(query)
    ) {
      const customVal = query.trim();
      if (customVal !== value) {
        onChange(customVal);
      }
    }
    closeAndResetQuery();
  }, [
    allowCustomValue,
    closeAndResetQuery,
    filteredOptions.length,
    isEditingQuery,
    onChange,
    query,
    value,
  ]);

  useEffect(() => {
    if (!open) return undefined;

    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        dismissPopover();
      }
    };
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeAndResetQuery();
        inputRef.current?.blur();
      }
    };
    document.addEventListener('pointerdown', handleOutsideMouseDown, true);
    document.addEventListener('mousedown', handleOutsideMouseDown, true);
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsideMouseDown, true);
      document.removeEventListener('mousedown', handleOutsideMouseDown, true);
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [closeAndResetQuery, dismissPopover, open]);

  const clampedActiveIndex =
    filteredOptions.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), filteredOptions.length - 1);

  const openWithAllOptions = useCallback(() => {
    updateOpenState(true);
    setIsEditingQuery(false);
    setQuery('');
    const selectedIdx = options.findIndex((opt) => opt.value === value);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [options, updateOpenState, value]);

  const commitSelection = useCallback(
    (nextVal: string) => {
      onChange(nextVal);
      closeAndResetQuery();
      inputRef.current?.blur();
    },
    [closeAndResetQuery, onChange],
  );

  const handleInputFocus = useCallback(
    (event: React.FocusEvent<HTMLInputElement>) => {
      openWithAllOptions();
      if (event.currentTarget.value) {
        event.currentTarget.select();
      }
    },
    [openWithAllOptions],
  );

  const handleInputClick = useCallback(
    (event: React.MouseEvent<HTMLInputElement>) => {
      event.stopPropagation();
      if (!open) {
        openWithAllOptions();
        if (event.currentTarget.value) {
          event.currentTarget.select();
        }
      }
    },
    [open, openWithAllOptions],
  );

  const handleWrapBlur = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = event.relatedTarget as Node | null;
      if (nextTarget && wrapRef.current && !wrapRef.current.contains(nextTarget)) {
        dismissPopover();
      }
    },
    [dismissPopover],
  );

  const handleInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextText = event.target.value;
      updateOpenState(true);
      setIsEditingQuery(true);
      setQuery(nextText);
      setActiveIndex(0);
    },
    [updateOpenState],
  );

  const handleCompositionStart = useCallback(() => {
    isComposingRef.current = true;
  }, []);

  const handleCompositionEnd = useCallback(() => {
    isComposingRef.current = false;
  }, []);

  const handleInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (isComposingRef.current) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!open) {
          openWithAllOptions();
          return;
        }
        if (filteredOptions.length > 0) {
          setActiveIndex((prev) => (prev + 1) % filteredOptions.length);
        }
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (!open) {
          openWithAllOptions();
          return;
        }
        if (filteredOptions.length > 0) {
          setActiveIndex(
            (prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length,
          );
        }
        return;
      }

      if (event.key === 'Enter' && open) {
        event.preventDefault();
        const picked =
          clampedActiveIndex >= 0 ? filteredOptions[clampedActiveIndex] : null;
        if (picked) {
          commitSelection(picked.value);
        } else if (allowCustomValue && isEditingQuery && query.trim()) {
          commitSelection(query.trim());
        }
        return;
      }

      if (event.key === 'Escape' && open) {
        event.preventDefault();
        closeAndResetQuery();
        inputRef.current?.blur();
      }
    },
    [
      allowCustomValue,
      clampedActiveIndex,
      closeAndResetQuery,
      commitSelection,
      filteredOptions,
      isEditingQuery,
      open,
      openWithAllOptions,
      query,
    ],
  );

  const handlePreventFocusLoss = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
    },
    [],
  );

  const handleToggleChevron = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (open) {
        closeAndResetQuery();
      } else {
        openWithAllOptions();
        inputRef.current?.focus();
      }
    },
    [closeAndResetQuery, open, openWithAllOptions],
  );

  const handleClearQuery = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setIsEditingQuery(true);
      setQuery('');
      updateOpenState(true);
      setActiveIndex(0);
      inputRef.current?.focus();
    },
    [updateOpenState],
  );

  const handleSelectOption = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const nextVal = event.currentTarget.dataset.optionValue ?? '';
      commitSelection(nextVal);
    },
    [commitSelection],
  );

  const inputValue = isEditingQuery ? query : selectedLabel;

  return (
    <div
      ref={wrapRef}
      className={`${embedded ? styles.wrapEmbedded : styles.wrap} nodrag`}
      onBlur={handleWrapBlur}
    >
      <div
        className={`${styles.control} ${
          embedded ? styles.controlEmbedded : ''
        } ${open ? styles.controlOpen : ''}`}
      >
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          className={`${styles.input} ${
            embedded ? styles.inputEmbedded : ''
          } nokey`}
          value={inputValue}
          placeholder={placeholder}
          title={selectedLabel || placeholder}
          onFocus={handleInputFocus}
          onClick={handleInputClick}
          onChange={handleInputChange}
          onKeyDown={handleInputKeyDown}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
        />
        {isEditingQuery && query && (
          <button
            type="button"
            className={styles.clearBtn}
            onMouseDown={handlePreventFocusLoss}
            onClick={handleClearQuery}
            aria-label="Xóa từ khóa lọc"
            tabIndex={-1}
          >
            <X size={11} />
          </button>
        )}
        <button
          type="button"
          className={styles.chevronBtn}
          onMouseDown={handlePreventFocusLoss}
          onClick={handleToggleChevron}
          aria-label={open ? 'Đóng danh sách' : 'Mở danh sách'}
          tabIndex={-1}
        >
          <ChevronDown
            size={12}
            className={`${styles.triggerChevron} ${
              open ? styles.triggerChevronOpen : ''
            }`}
          />
        </button>
      </div>

      {open && (
        <div className={styles.popover} data-flow-wheel-lock="true">
          <div className={styles.list}>
            {filteredOptions.length === 0 ? (
              <div className={styles.empty}>{emptyText}</div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === clampedActiveIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={`${styles.optionItem} ${
                      isSelected ? styles.optionItemActive : ''
                    } ${isHighlighted ? styles.optionItemHighlighted : ''}`}
                    data-option-value={opt.value}
                    onMouseDown={handlePreventFocusLoss}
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
                    {isSelected && (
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
