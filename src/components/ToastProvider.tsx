import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from 'lucide-react';
import {
  EXIT_ANIMATION_MS,
  REDUCED_EXIT_ANIMATION_MS,
  RESUME_GRACE_MS,
  ToastOptions,
  ToastRecord,
  ToastVariant,
  inferToastVariant,
  resolveToastDuration,
  upsertToastRecord,
} from '../utils/toastHelpers';
import styles from './ToastProvider.module.css';

export type { ToastOptions, ToastVariant } from '../utils/toastHelpers';

export type ShowToastFn = (message: string, options?: ToastOptions) => string;

export interface ToastContextValue {
  showToast: ShowToastFn;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

interface TimerEntry {
  timeoutId: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
  paused: boolean;
}

type DocumentWithAriaNotify = Document & {
  ariaNotify?: (
    announcement: string,
    options?: { priority?: 'normal' | 'high' },
  ) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

function getExitAnimationMs(): number {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return REDUCED_EXIT_ANIMATION_MS;
  }
  return EXIT_ANIMATION_MS;
}

function getVariantClass(variant: ToastVariant): string {
  switch (variant) {
    case 'success':
      return styles.toastSuccess;
    case 'warning':
      return styles.toastWarning;
    case 'error':
      return styles.toastError;
    case 'info':
    default:
      return styles.toastInfo;
  }
}

function getIconWrapClass(variant: ToastVariant): string {
  switch (variant) {
    case 'success':
      return styles.iconSuccess;
    case 'warning':
      return styles.iconWarning;
    case 'error':
      return styles.iconError;
    case 'info':
    default:
      return styles.iconInfo;
  }
}

function renderVariantIcon(variant: ToastVariant): React.ReactNode {
  switch (variant) {
    case 'success':
      return <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />;
    case 'error':
      return <AlertCircle size={14} strokeWidth={2} aria-hidden="true" />;
    case 'info':
    default:
      return <Info size={14} strokeWidth={2} aria-hidden="true" />;
  }
}

interface ToastItemProps {
  toast: ToastRecord;
  registerItemElement: (id: string, element: HTMLLIElement | null) => void;
  registerCloseButton: (id: string, element: HTMLButtonElement | null) => void;
  onDismiss: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
}

const ToastItem: React.FC<ToastItemProps> = ({
  toast,
  registerItemElement,
  registerCloseButton,
  onDismiss,
  onPause,
  onResume,
}) => {
  const setItemRef = useCallback(
    (element: HTMLLIElement | null) => {
      registerItemElement(toast.id, element);
    },
    [registerItemElement, toast.id],
  );

  const setCloseRef = useCallback(
    (element: HTMLButtonElement | null) => {
      registerCloseButton(toast.id, element);
    },
    [registerCloseButton, toast.id],
  );

  const handleDismissClick = useCallback(() => {
    onDismiss(toast.id);
  }, [onDismiss, toast.id]);

  const handleActionClick = useCallback(() => {
    toast.action?.onClick();
    onDismiss(toast.id);
  }, [onDismiss, toast]);

  const handleMouseEnter = useCallback(() => {
    onPause(toast.id);
  }, [onPause, toast.id]);

  const handleMouseLeave = useCallback(() => {
    onResume(toast.id);
  }, [onResume, toast.id]);

  const handleFocus = useCallback(() => {
    onPause(toast.id);
  }, [onPause, toast.id]);

  const handleBlur = useCallback(
    (event: React.FocusEvent<HTMLLIElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        onResume(toast.id);
      }
    },
    [onResume, toast.id],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLLIElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onDismiss(toast.id);
      }
    },
    [onDismiss, toast.id],
  );

  return (
    <li
      ref={setItemRef}
      className={`${styles.toastItem} ${getVariantClass(toast.variant)}`}
      data-testid="dps-toast-item"
      data-variant={toast.variant}
      data-closing={toast.closing ? 'true' : undefined}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <span className={`${styles.iconWrap} ${getIconWrapClass(toast.variant)}`}>
        {renderVariantIcon(toast.variant)}
      </span>
      <div className={styles.body}>
        <p className={styles.message}>{toast.message}</p>
        {toast.repeatCount > 1 && (
          <span
            className={styles.repeatBadge}
            aria-label={`Lặp lại ${toast.repeatCount} lần`}
          >
            ×{toast.repeatCount}
          </span>
        )}
        {toast.action && (
          <button
            type="button"
            className={styles.actionButton}
            onClick={handleActionClick}
            data-testid="dps-toast-action"
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <button
        ref={setCloseRef}
        type="button"
        className={styles.closeButton}
        onClick={handleDismissClick}
        aria-label="Đóng thông báo"
        title="Đóng thông báo"
      >
        <X size={13} strokeWidth={2.2} aria-hidden="true" />
      </button>
    </li>
  );
};

export const ToastProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState<{
    text: string;
    priority: 'polite' | 'assertive';
  }>({ text: '', priority: 'polite' });

  const toastsRef = useRef<ToastRecord[]>([]);
  toastsRef.current = toasts;

  const regionRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const itemElementsRef = useRef<Map<string, HTMLLIElement>>(new Map());
  const closeButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const timersRef = useRef<Map<string, TimerEntry>>(new Map());
  const closingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  const announcementRafRef = useRef<number | null>(null);
  const idCounterRef = useRef(0);

  const clearAutoDismissTimer = useCallback((id: string) => {
    const entry = timersRef.current.get(id);
    if (entry?.timeoutId) {
      clearTimeout(entry.timeoutId);
    }
    timersRef.current.delete(id);
  }, []);

  const clearClosingTimer = useCallback((id: string) => {
    const timer = closingTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      closingTimersRef.current.delete(id);
    }
  }, []);

  const restoreOrShiftFocusOnDismiss = useCallback((dismissedId: string) => {
    const itemEl = itemElementsRef.current.get(dismissedId);
    const activeEl = document.activeElement;
    if (!itemEl || !activeEl || !itemEl.contains(activeEl)) {
      return;
    }

    const activeToasts = toastsRef.current.filter((item) => !item.closing);
    const currentIndex = activeToasts.findIndex(
      (item) => item.id === dismissedId,
    );
    const nextTarget =
      (currentIndex !== -1 ? activeToasts[currentIndex + 1] : undefined) ||
      (currentIndex > 0 ? activeToasts[currentIndex - 1] : undefined);

    if (nextTarget) {
      closeButtonRefs.current.get(nextTarget.id)?.focus();
      return;
    }

    if (previousFocusRef.current?.isConnected) {
      previousFocusRef.current.focus();
    }
    previousFocusRef.current = null;
  }, []);

  const removeToastImmediately = useCallback(
    (id: string) => {
      clearAutoDismissTimer(id);
      clearClosingTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearAutoDismissTimer, clearClosingTimer],
  );

  const dismissToast = useCallback(
    (id: string) => {
      clearAutoDismissTimer(id);
      if (closingTimersRef.current.has(id)) return;

      restoreOrShiftFocusOnDismiss(id);

      setToasts((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, closing: true } : item,
        ),
      );

      const exitMs = getExitAnimationMs();
      const timeoutId = setTimeout(() => {
        closingTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, exitMs);

      closingTimersRef.current.set(id, timeoutId);
    },
    [clearAutoDismissTimer, restoreOrShiftFocusOnDismiss],
  );

  const scheduleAutoDismiss = useCallback(
    (id: string, durationMs: number) => {
      clearAutoDismissTimer(id);
      if (durationMs <= 0) return;

      const timeoutId = setTimeout(() => {
        timersRef.current.delete(id);
        dismissToast(id);
      }, durationMs);

      timersRef.current.set(id, {
        timeoutId,
        remainingMs: durationMs,
        startedAt: Date.now(),
        paused: false,
      });
    },
    [clearAutoDismissTimer, dismissToast],
  );

  const pauseToastTimer = useCallback((id: string) => {
    const entry = timersRef.current.get(id);
    if (!entry || entry.paused) return;

    if (entry.timeoutId) {
      clearTimeout(entry.timeoutId);
    }
    const elapsed = Date.now() - entry.startedAt;
    const remainingMs = Math.max(RESUME_GRACE_MS, entry.remainingMs - elapsed);
    timersRef.current.set(id, {
      timeoutId: null,
      remainingMs,
      startedAt: entry.startedAt,
      paused: true,
    });
  }, []);

  const resumeToastTimer = useCallback(
    (id: string) => {
      const entry = timersRef.current.get(id);
      if (!entry || !entry.paused) return;

      const target = toastsRef.current.find(
        (item) => item.id === id && !item.closing,
      );
      if (!target || target.persistent) {
        timersRef.current.delete(id);
        return;
      }

      const nextDuration = Math.max(RESUME_GRACE_MS, entry.remainingMs);
      scheduleAutoDismiss(id, nextDuration);
    },
    [scheduleAutoDismiss],
  );

  const announceToast = useCallback(
    (message: string, variant: ToastVariant) => {
      const doc = document as DocumentWithAriaNotify;
      if (typeof doc.ariaNotify === 'function') {
        doc.ariaNotify(message, {
          priority: variant === 'error' ? 'high' : 'normal',
        });
        return;
      }

      const priority = variant === 'error' ? 'assertive' : 'polite';
      if (announcementRafRef.current !== null) {
        cancelAnimationFrame(announcementRafRef.current);
        announcementRafRef.current = null;
      }

      setLiveAnnouncement({ text: '', priority });
      announcementRafRef.current = requestAnimationFrame(() => {
        announcementRafRef.current = null;
        setLiveAnnouncement({ text: message, priority });
      });
    },
    [],
  );

  const showToast = useCallback<ShowToastFn>(
    (rawMessage: string, options?: ToastOptions) => {
      const message = rawMessage.trim();
      if (!message) return '';

      const variant = options?.variant ?? inferToastVariant(message);
      const { durationMs, persistent } = resolveToastDuration(variant, options);
      const explicitId = options?.id?.trim() || undefined;
      idCounterRef.current += 1;
      const generatedId = explicitId || `dps-toast-${idCounterRef.current}`;

      const result = upsertToastRecord(toastsRef.current, {
        id: generatedId,
        message,
        variant,
        durationMs,
        persistent,
        explicitId,
        now: Date.now(),
        action: options?.action,
      });

      result.evictedIds.forEach((evictedId) => {
        clearAutoDismissTimer(evictedId);
        clearClosingTimer(evictedId);
      });

      if (result.isDuplicate) {
        clearClosingTimer(result.activeId);
      }

      toastsRef.current = result.nextToasts;
      setToasts(result.nextToasts);

      if (persistent) {
        clearAutoDismissTimer(result.activeId);
      } else {
        scheduleAutoDismiss(result.activeId, durationMs);
      }

      announceToast(message, variant);
      return result.activeId;
    },
    [
      announceToast,
      clearAutoDismissTimer,
      clearClosingTimer,
      scheduleAutoDismiss,
    ],
  );

  const clearToasts = useCallback(() => {
    timersRef.current.forEach((entry) => {
      if (entry.timeoutId) clearTimeout(entry.timeoutId);
    });
    timersRef.current.clear();

    closingTimersRef.current.forEach((timer) => clearTimeout(timer));
    closingTimersRef.current.clear();

    previousFocusRef.current = null;
    toastsRef.current = [];
    setToasts([]);
  }, []);

  const registerItemElement = useCallback(
    (id: string, element: HTMLLIElement | null) => {
      if (element) {
        itemElementsRef.current.set(id, element);
      } else {
        itemElementsRef.current.delete(id);
      }
    },
    [],
  );

  const registerCloseButton = useCallback(
    (id: string, element: HTMLButtonElement | null) => {
      if (element) {
        closeButtonRefs.current.set(id, element);
      } else {
        closeButtonRefs.current.delete(id);
      }
    },
    [],
  );

  const handleRegionFocusCapture = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const regionEl = regionRef.current;
      const relatedTarget = event.relatedTarget as HTMLElement | null;
      if (
        regionEl &&
        relatedTarget &&
        !regionEl.contains(relatedTarget)
      ) {
        previousFocusRef.current = relatedTarget;
      }
    },
    [],
  );

  // Đồng bộ Top Layer popover="manual" theo danh sách toast hiện có
  useEffect(() => {
    const regionEl = regionRef.current as
      | (HTMLDivElement & {
          showPopover?: () => void;
          hidePopover?: () => void;
        })
      | null;
    if (!regionEl) return;

    const hasToasts = toasts.length > 0;
    if (typeof regionEl.showPopover === 'function') {
      let isOpen = false;
      try {
        isOpen = regionEl.matches(':popover-open');
      } catch {
        isOpen = regionEl.classList.contains(':popover-open');
      }

      try {
        if (hasToasts && !isOpen) {
          regionEl.showPopover();
        } else if (!hasToasts && isOpen) {
          regionEl.hidePopover?.();
        }
      } catch {
        regionEl.classList.toggle(':popover-open', hasToasts);
      }
    } else {
      regionEl.classList.toggle(':popover-open', hasToasts);
    }

    if (!hasToasts && previousFocusRef.current) {
      previousFocusRef.current = null;
    }
  }, [toasts.length]);

  // Cleanup toàn bộ timer khi unmount
  useEffect(() => {
    const timers = timersRef.current;
    const closingTimers = closingTimersRef.current;
    return () => {
      timers.forEach((entry) => {
        if (entry.timeoutId) clearTimeout(entry.timeoutId);
      });
      timers.clear();
      closingTimers.forEach((timer) => clearTimeout(timer));
      closingTimers.clear();
      if (announcementRafRef.current !== null) {
        cancelAnimationFrame(announcementRafRef.current);
      }
    };
  }, [removeToastImmediately]);

  const contextValue = useMemo<ToastContextValue>(
    () => ({
      showToast,
      dismissToast,
      clearToasts,
    }),
    [showToast, dismissToast, clearToasts],
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}

      {/* Pre-mounted fallback live region cho trình duyệt chưa hỗ trợ document.ariaNotify() */}
      <p className={styles.srOnly}>Thông báo trạng thái hệ thống</p>
      <div
        className={styles.srOnly}
        aria-live={liveAnnouncement.priority}
        aria-atomic="true"
      >
        {liveAnnouncement.text}
      </div>

      <div
        ref={regionRef}
        role="region"
        aria-label="Thông báo"
        popover="manual"
        className={styles.toastRegion}
        data-testid="toast-region"
        onFocusCapture={handleRegionFocusCapture}
      >
        {toasts.length > 0 && (
          <ul className={styles.toastList}>
            {toasts.map((toast) => (
              <ToastItem
                key={toast.id}
                toast={toast}
                registerItemElement={registerItemElement}
                registerCloseButton={registerCloseButton}
                onDismiss={dismissToast}
                onPause={pauseToastTimer}
                onResume={resumeToastTimer}
              />
            ))}
          </ul>
        )}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast phải được sử dụng bên trong ToastProvider.');
  }
  return ctx;
}

export function useOptionalToast(): ToastContextValue | null {
  return useContext(ToastContext);
}
