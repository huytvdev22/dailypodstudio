import type {
  ScenarioDateTimeFormat,
  ScenarioVariableBinding,
  ScenarioVariableMode,
} from '../types';

export const DATE_TIME_FORMAT_OPTIONS: Array<{
  value: ScenarioDateTimeFormat;
  label: string;
}> = [
  { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
  { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
  { value: 'DD/MM/YYYY HH:mm', label: 'DD/MM/YYYY HH:mm' },
  { value: 'HH:mm', label: 'HH:mm' },
  { value: 'ISO', label: 'ISO 8601' },
];

const VALID_MODES = new Set<ScenarioVariableMode>([
  'string',
  'number',
  'boolean',
  'ref',
  'json',
  'variable',
  'datetime',
  'file',
]);

export function resolveVariableMode(
  binding?: ScenarioVariableBinding,
): ScenarioVariableMode {
  if (binding?.mode && VALID_MODES.has(binding.mode)) {
    return binding.mode;
  }
  return 'string';
}

export function buildUpdatedBindingMap(
  currentBindings: Record<string, ScenarioVariableBinding>,
  varName: string,
  patch: Partial<ScenarioVariableBinding>,
): Record<string, ScenarioVariableBinding> {
  const existing = currentBindings[varName] || {};
  const nextBinding: ScenarioVariableBinding = {
    ...existing,
    ...patch,
  };
  if (nextBinding.mode === 'datetime' && !nextBinding.dateFormat) {
    nextBinding.dateFormat = 'DD/MM/YYYY';
  }
  return {
    ...currentBindings,
    [varName]: nextBinding,
  };
}

export function isTruthyVariableValue(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  return String(value ?? '').trim().toLowerCase() === 'true';
}

export function shouldAutoSwitchToJsonOnConnect(
  sourceNode:
    | {
        type?: string;
        data?: Record<string, unknown>;
      }
    | undefined,
  sourceHandle: string | null | undefined,
): boolean {
  if (!sourceNode) return false;
  const handle = sourceHandle || '';
  if (
    sourceNode.type === 'podcast.scenario' &&
    sourceNode.data?.outputMode === 'json' &&
    (!handle || handle === 'script')
  ) {
    return true;
  }
  if (sourceNode.type === 'flow.json-extract' && handle === 'json') {
    return true;
  }
  return false;
}
