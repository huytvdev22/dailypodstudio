export interface ImeSyncState {
  prevExternal: string;
  pendingCommits: string[];
}

export interface ReconcileResult {
  shouldSyncLocal: boolean;
  nextLocalValue: string;
}

const MAX_PENDING_COMMITS = 32;

export function createImeSyncState(initialValue: string): ImeSyncState {
  return {
    prevExternal: initialValue,
    pendingCommits: [],
  };
}

export function recordLocalCommit(state: ImeSyncState, value: string): void {
  state.pendingCommits.push(value);
  if (state.pendingCommits.length > MAX_PENDING_COMMITS) {
    state.pendingCommits.splice(
      0,
      state.pendingCommits.length - MAX_PENDING_COMMITS,
    );
  }
}

export function reconcileExternalValue(
  state: ImeSyncState,
  externalValue: string,
  isComposing: boolean,
): ReconcileResult {
  if (externalValue === state.prevExternal) {
    return { shouldSyncLocal: false, nextLocalValue: externalValue };
  }
  state.prevExternal = externalValue;

  const matchedIndex = state.pendingCommits.indexOf(externalValue);
  if (matchedIndex !== -1) {
    state.pendingCommits.splice(0, matchedIndex + 1);
    return { shouldSyncLocal: false, nextLocalValue: externalValue };
  }

  state.pendingCommits.length = 0;
  if (isComposing) {
    return { shouldSyncLocal: false, nextLocalValue: externalValue };
  }

  return { shouldSyncLocal: true, nextLocalValue: externalValue };
}

export function sanitizeExtractFieldKey(raw: string): string {
  return raw.replace(/\s+/g, '_');
}
