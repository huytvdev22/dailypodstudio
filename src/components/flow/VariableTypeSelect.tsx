import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Braces, Clock, Crosshair, File, ToggleLeft } from 'lucide-react';
import type { ScenarioVariableMode } from '../../types';
import styles from './VariableTypeSelect.module.css';

interface VariableTypeOption {
  mode: ScenarioVariableMode;
  label: string;
  desc: string;
}

const VARIABLE_TYPE_OPTIONS: VariableTypeOption[] = [
  {
    mode: 'string',
    label: 'String',
    desc: 'Chuỗi văn bản / Droplist',
  },
  {
    mode: 'json',
    label: 'Select',
    desc: 'Chọn field từ cây JSON',
  },
  {
    mode: 'file',
    label: 'File',
    desc: 'Chọn tệp trong dự án hoặc từ máy',
  },
  {
    mode: 'variable',
    label: 'Get Variable',
    desc: 'Lấy từ biến của Flow',
  },
  {
    mode: 'number',
    label: 'Number',
    desc: 'Giá trị số',
  },
  {
    mode: 'boolean',
    label: 'Bool',
    desc: 'Đúng / Sai (true / false)',
  },
  {
    mode: 'datetime',
    label: 'Date / Time',
    desc: 'Chọn lịch hoặc giờ lúc chạy Flow',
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
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleOutsidePointer = (event: Event) => {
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

    // Dùng capture phase để bắt được mọi cú click trên React Flow pane/node dù có stopPropagation()
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    document.addEventListener('mousedown', handleOutsidePointer, true);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer, true);
      document.removeEventListener('mousedown', handleOutsidePointer, true);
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

  const handleAnchorBlur = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = event.relatedTarget as Node | null;
      if (
        nextTarget &&
        anchorRef.current &&
        !anchorRef.current.contains(nextTarget)
      ) {
        setOpen(false);
      }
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
      onBlur={handleAnchorBlur}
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
          <div className={styles.menuList}>
            {VARIABLE_TYPE_OPTIONS.map((opt) => (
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
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
