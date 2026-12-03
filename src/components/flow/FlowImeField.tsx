import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createImeSyncState,
  reconcileExternalValue,
  recordLocalCommit,
  type ImeSyncState,
} from '../../utils/imeFieldSync';

const BASE_CANVAS_FIELD_CLASSES = 'nodrag nowheel nokey';

function mergeCanvasFieldClassName(className?: string): string {
  return className
    ? `${className} ${BASE_CANVAS_FIELD_CLASSES}`
    : BASE_CANVAS_FIELD_CLASSES;
}

function isSaveShortcut(event: React.KeyboardEvent<HTMLElement>): boolean {
  return (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's';
}

interface UseImeFieldControllerOptions<
  TElement extends HTMLInputElement | HTMLTextAreaElement,
> {
  value: string;
  onCommitValue: (value: string, element: TElement) => void;
  transformOnBlur?: (value: string) => string;
  onKeyDown?: React.KeyboardEventHandler<TElement>;
  onBlur?: React.FocusEventHandler<TElement>;
  onCompositionStart?: React.CompositionEventHandler<TElement>;
  onCompositionUpdate?: React.CompositionEventHandler<TElement>;
  onCompositionEnd?: React.CompositionEventHandler<TElement>;
}

function useImeFieldController<
  TElement extends HTMLInputElement | HTMLTextAreaElement,
>({
  value,
  onCommitValue,
  transformOnBlur,
  onKeyDown,
  onBlur,
  onCompositionStart,
  onCompositionUpdate,
  onCompositionEnd,
}: UseImeFieldControllerOptions<TElement>) {
  const [localValue, setLocalValue] = useState(value);
  const isComposingRef = useRef(false);
  const syncStateRef = useRef<ImeSyncState>(createImeSyncState(value));
  const lastCommittedRef = useRef(value);

  useEffect(() => {
    const result = reconcileExternalValue(
      syncStateRef.current,
      value,
      isComposingRef.current,
    );
    if (result.shouldSyncLocal) {
      lastCommittedRef.current = result.nextLocalValue;
      setLocalValue(result.nextLocalValue);
    }
  }, [value]);

  const commitIfChanged = useCallback(
    (nextValue: string, element: TElement) => {
      if (nextValue === lastCommittedRef.current) return;
      lastCommittedRef.current = nextValue;
      recordLocalCommit(syncStateRef.current, nextValue);
      onCommitValue(nextValue, element);
    },
    [onCommitValue],
  );

  const handleChange = useCallback(
    (event: React.ChangeEvent<TElement>) => {
      const nextValue = event.target.value;
      setLocalValue(nextValue);
      const nativeIsComposing = Boolean(
        (event.nativeEvent as { isComposing?: boolean } | null)?.isComposing,
      );
      if (!isComposingRef.current && !nativeIsComposing) {
        commitIfChanged(nextValue, event.currentTarget);
      }
    },
    [commitIfChanged],
  );

  const handleCompositionStart = useCallback(
    (event: React.CompositionEvent<TElement>) => {
      isComposingRef.current = true;
      event.stopPropagation();
      onCompositionStart?.(event);
    },
    [onCompositionStart],
  );

  const handleCompositionUpdate = useCallback(
    (event: React.CompositionEvent<TElement>) => {
      event.stopPropagation();
      onCompositionUpdate?.(event);
    },
    [onCompositionUpdate],
  );

  const handleCompositionEnd = useCallback(
    (event: React.CompositionEvent<TElement>) => {
      isComposingRef.current = false;
      event.stopPropagation();
      const committed = event.currentTarget.value;
      setLocalValue(committed);
      commitIfChanged(committed, event.currentTarget);
      onCompositionEnd?.(event);
    },
    [commitIfChanged, onCompositionEnd],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<TElement>) => {
      onKeyDown?.(event);
      if (!isSaveShortcut(event)) {
        event.stopPropagation();
      }
    },
    [onKeyDown],
  );

  const handleBlur = useCallback(
    (event: React.FocusEvent<TElement>) => {
      isComposingRef.current = false;
      const currentVal = event.currentTarget.value;
      if (transformOnBlur) {
        const normalized = transformOnBlur(currentVal);
        if (normalized !== currentVal || normalized !== value) {
          setLocalValue(normalized);
          commitIfChanged(normalized, event.currentTarget);
        }
      } else if (
        syncStateRef.current.pendingCommits.length === 0 &&
        currentVal !== value
      ) {
        lastCommittedRef.current = value;
        setLocalValue(value);
      }
      onBlur?.(event);
    },
    [commitIfChanged, onBlur, transformOnBlur, value],
  );

  return {
    localValue,
    handleChange,
    handleCompositionStart,
    handleCompositionUpdate,
    handleCompositionEnd,
    handleKeyDown,
    handleBlur,
  };
}

export interface FlowImeInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'value' | 'onChange' | 'defaultValue'
  > {
  value: string;
  onCommitValue: (value: string, element: HTMLInputElement) => void;
  transformOnBlur?: (value: string) => string;
}

export const FlowImeInput: React.FC<FlowImeInputProps> = ({
  value,
  onCommitValue,
  transformOnBlur,
  className,
  onKeyDown,
  onBlur,
  onCompositionStart,
  onCompositionUpdate,
  onCompositionEnd,
  ...rest
}) => {
  const {
    localValue,
    handleChange,
    handleCompositionStart,
    handleCompositionUpdate,
    handleCompositionEnd,
    handleKeyDown,
    handleBlur,
  } = useImeFieldController<HTMLInputElement>({
    value,
    onCommitValue,
    transformOnBlur,
    onKeyDown,
    onBlur,
    onCompositionStart,
    onCompositionUpdate,
    onCompositionEnd,
  });

  return (
    <input
      {...rest}
      className={mergeCanvasFieldClassName(className)}
      value={localValue}
      onChange={handleChange}
      onCompositionStart={handleCompositionStart}
      onCompositionUpdate={handleCompositionUpdate}
      onCompositionEnd={handleCompositionEnd}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
    />
  );
};

export interface FlowImeTextareaProps
  extends Omit<
    React.TextareaHTMLAttributes<HTMLTextAreaElement>,
    'value' | 'onChange' | 'defaultValue'
  > {
  value: string;
  onCommitValue: (value: string, element: HTMLTextAreaElement) => void;
  transformOnBlur?: (value: string) => string;
}

export const FlowImeTextarea: React.FC<FlowImeTextareaProps> = ({
  value,
  onCommitValue,
  transformOnBlur,
  className,
  onKeyDown,
  onBlur,
  onCompositionStart,
  onCompositionUpdate,
  onCompositionEnd,
  ...rest
}) => {
  const {
    localValue,
    handleChange,
    handleCompositionStart,
    handleCompositionUpdate,
    handleCompositionEnd,
    handleKeyDown,
    handleBlur,
  } = useImeFieldController<HTMLTextAreaElement>({
    value,
    onCommitValue,
    transformOnBlur,
    onKeyDown,
    onBlur,
    onCompositionStart,
    onCompositionUpdate,
    onCompositionEnd,
  });

  return (
    <textarea
      {...rest}
      className={mergeCanvasFieldClassName(className)}
      value={localValue}
      onChange={handleChange}
      onCompositionStart={handleCompositionStart}
      onCompositionUpdate={handleCompositionUpdate}
      onCompositionEnd={handleCompositionEnd}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
    />
  );
};
