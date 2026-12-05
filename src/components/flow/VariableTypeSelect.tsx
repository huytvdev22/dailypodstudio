import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Braces, Clock, Crosshair, File, ToggleLeft } from 'lucide-react';
import type { ScenarioVariableMode } from '../../types';
import styles from './VariableTypeSelect.module.css';

interface VariableTypeOption {
  mode: ScenarioVariableMode;
  label: string;
  desc: string;
  keywords: string;
}

const VARIABLE_TYPE_OPTIONS: VariableTypeOption[] = [
  {
    mode: 'string',
    label: 'String',
    desc: 'Chuỗi văn bản / Droplist',
    keywords: 'string text chuoi aa',
  },
  {
    mode: 'number',
    label: 'Number',
    desc: 'Giá trị số',
    keywords: 'number int float so 123',
  },
  {
    mode: 'boolean',
    label: 'Bool',
    desc: 'Đúng / Sai (true / false)',
    keywords: 'bool boolean true false',
  },
  {
    mode: 'json',
    label: 'Select',
    desc: 'Chọn field từ cây JSON',
    keywords: 'select json path field object',
  },
  {
    mode: 'variable',
    label: 'Get Variable',
    desc: 'Lấy từ biến của Flow',
    keywords: 'variable get var start flow',
  },
  {
    mode: 'datetime',
    label: 'Date / Time',
    desc: 'Ngày / giờ lúc chạy Flow',
    keywords: 'date time now today ngay gio /',
  },
  {
    mode: 'file',
    label: 'File',
    desc: 'Chọn tệp từ máy (điền đường dẫn)',
    keywords: 'file path tep anh image browse local chon',
  },
];

export interface VariableTypeSelectProps {
  mode: ScenarioVariableMode;
  varName: string;
  preferRefMode?: boolean;
  onSelectMode: (varName: string, mode: ScenarioVariableMode) => void;
}

function renderTriggerIcon(mode: ScenarioVariableMode) {
  switch (mode) {
    case 'number':
      return <span>123</span>;
    case 'boolean':
      return <ToggleLeft size={12} strokeWidth={2.1} />;
    case 'ref':
    case 'json':
      return <Crosshair size={12} strokeWidth={2} />;
    case 'variable':
      return <Braces size={12} strokeWidth={2} />;
    case 'datetime':
      return <Clock size={12} strokeWidth={2} />;
    case 'file':
      return <File size={12} strokeWidth={2} />;
    case 'string':
    default:
      return <span>Aa</span>;
  }
}

function getTriggerAccentClass(mode: ScenarioVariableMode): string {
  if (mode === 'json' || mode === 'ref') return styles.typeTriggerJson;
  if (mode === 'variable') return styles.typeTriggerVar;
  if (mode === 'datetime') return styles.typeTriggerDate;
  if (mode === 'file') return styles.typeTriggerFile;
  return '';
}

export const VariableTypeSelect: React.FC<VariableTypeSelectProps> = ({
  mode,
  varName,
  preferRefMode = false,
  onSelectMode,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const anchorRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return VARIABLE_TYPE_OPTIONS;
    return VARIABLE_TYPE_OPTIONS.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.desc.toLowerCase().includes(q) ||
        opt.keywords.includes(q),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const focusTimer = window.setTimeout(() => {
      searchRef.current?.focus();
    }, 10);

    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (
        anchorRef.current &&
        !anchorRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideMouseDown);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', handleOutsideMouseDown);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const handleToggleOpen = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setOpen((prev) => !prev);
    },
    [],
  );

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setQuery(event.target.value);
    },
    [],
  );

  const handlePickMode = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const rawPicked = event.currentTarget.dataset.mode as
        | ScenarioVariableMode
        | undefined;
      if (!rawPicked) return;
      const pickedMode: ScenarioVariableMode =
        preferRefMode && rawPicked === 'json' ? 'ref' : rawPicked;
      onSelectMode(varName, pickedMode);
      setOpen(false);
    },
    [onSelectMode, preferRefMode, varName],
  );

  const normalizedMode: ScenarioVariableMode = mode === 'ref' ? 'json' : mode;
  const activeOption = VARIABLE_TYPE_OPTIONS.find((o) => o.mode === normalizedMode);

  return (
    <div
      ref={anchorRef}
      className={`${styles.typeAnchor} nodrag`}
      data-type-menu-open={open ? 'true' : 'false'}
    >
      <button
        type="button"
        className={`${styles.typeTrigger} ${getTriggerAccentClass(mode)}`}
        onClick={handleToggleOpen}
        aria-expanded={open}
        aria-label={`Chọn kiểu dữ liệu cho ${varName}`}
        title={`Kiểu biến: ${activeOption?.label || 'String'} (bấm để đổi)`}
      >
        {renderTriggerIcon(mode)}
      </button>

      {open && (
        <div
          className={styles.typeMenu}
          role="menu"
          aria-label={`Kiểu dữ liệu cho ${varName}`}
          data-flow-wheel-lock="true"
        >
          <div className={styles.menuSearchWrap}>
            <input
              ref={searchRef}
              type="text"
              className={styles.menuSearchInput}
              value={query}
              onChange={handleSearchChange}
              placeholder="Tìm kiểu biến..."
            />
          </div>

          <div className={styles.menuList}>
            {filteredOptions.length === 0 ? (
              <div className={styles.menuEmpty}>Không tìm thấy kiểu phù hợp.</div>
            ) : (
              filteredOptions.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  role="menuitem"
                  data-mode={opt.mode}
                  onClick={handlePickMode}
                  className={`${styles.menuItem} ${
                    opt.mode === normalizedMode ? styles.menuItemActive : ''
                  }`}
                >
                  <span className={styles.menuItemIcon}>
                    {renderTriggerIcon(opt.mode)}
                  </span>
                  <span className={styles.menuItemText}>
                    <span className={styles.menuItemLabel}>{opt.label}</span>
                    <span className={styles.menuItemDesc}>{opt.desc}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
