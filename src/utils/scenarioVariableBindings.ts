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

export type DateTimePickerInputType = 'date' | 'datetime-local' | 'time';

export function resolveDateTimePickerInputType(
  format?: ScenarioDateTimeFormat,
): DateTimePickerInputType {
  if (format === 'HH:mm') return 'time';
  if (format === 'DD/MM/YYYY HH:mm' || format === 'ISO') {
    return 'datetime-local';
  }
  return 'date';
}

export function parseDateTimeInputValue(rawValue: unknown): Date | null {
  if (rawValue === undefined || rawValue === null) return null;
  if (rawValue instanceof Date) {
    return Number.isNaN(rawValue.getTime()) ? null : rawValue;
  }
  const str = String(rawValue).trim();
  if (!str) return null;

  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const parsed = new Date(year, month - 1, day, 0, 0, 0, 0);
    if (
      parsed.getFullYear() === year &&
      parsed.getMonth() === month - 1 &&
      parsed.getDate() === day
    ) {
      return parsed;
    }
    return null;
  }

  const localDateTimeMatch = str.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (localDateTimeMatch) {
    const year = Number(localDateTimeMatch[1]);
    const month = Number(localDateTimeMatch[2]);
    const day = Number(localDateTimeMatch[3]);
    const hours = Number(localDateTimeMatch[4]);
    const minutes = Number(localDateTimeMatch[5]);
    const seconds = Number(localDateTimeMatch[6] || 0);
    const parsed = new Date(year, month - 1, day, hours, minutes, seconds, 0);
    if (
      parsed.getFullYear() === year &&
      parsed.getMonth() === month - 1 &&
      parsed.getDate() === day
    ) {
      return parsed;
    }
    return null;
  }

  const timeOnlyMatch = str.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (timeOnlyMatch) {
    const hours = Number(timeOnlyMatch[1]);
    const minutes = Number(timeOnlyMatch[2]);
    const seconds = Number(timeOnlyMatch[3] || 0);
    if (hours <= 23 && minutes <= 59 && seconds <= 59) {
      const now = new Date();
      return new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        hours,
        minutes,
        seconds,
        0,
      );
    }
    return null;
  }

  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function padTwoDigits(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateTimePreset(
  format: ScenarioDateTimeFormat = 'DD/MM/YYYY',
  date: Date = new Date(),
): string {
  const day = padTwoDigits(date.getDate());
  const month = padTwoDigits(date.getMonth() + 1);
  const year = String(date.getFullYear());
  const hours = padTwoDigits(date.getHours());
  const minutes = padTwoDigits(date.getMinutes());

  switch (format) {
    case 'YYYY-MM-DD':
      return `${year}-${month}-${day}`;
    case 'DD/MM/YYYY HH:mm':
      return `${day}/${month}/${year} ${hours}:${minutes}`;
    case 'HH:mm':
      return `${hours}:${minutes}`;
    case 'ISO':
      return date.toISOString();
    case 'DD/MM/YYYY':
    default:
      return `${day}/${month}/${year}`;
  }
}

export function toDatePickerInputValue(
  rawValue: unknown,
  format: ScenarioDateTimeFormat = 'DD/MM/YYYY',
): string {
  const parsed = parseDateTimeInputValue(rawValue);
  if (!parsed) return '';
  const inputType = resolveDateTimePickerInputType(format);
  const yyyy = String(parsed.getFullYear());
  const mm = padTwoDigits(parsed.getMonth() + 1);
  const dd = padTwoDigits(parsed.getDate());
  const hh = padTwoDigits(parsed.getHours());
  const min = padTwoDigits(parsed.getMinutes());
  if (inputType === 'time') return `${hh}:${min}`;
  if (inputType === 'datetime-local') return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
  return `${yyyy}-${mm}-${dd}`;
}

export function resolveDateTimeBindingPreview(
  binding?: Pick<ScenarioVariableBinding, 'value' | 'dateFormat'>,
  fallbackDate: Date = new Date(),
): { isFixed: boolean; formattedText: string } {
  const format = binding?.dateFormat || 'DD/MM/YYYY';
  const parsed = parseDateTimeInputValue(binding?.value);
  return {
    isFixed: Boolean(parsed),
    formattedText: formatDateTimePreset(format, parsed || fallbackDate),
  };
}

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

export function resolveScenarioOutputConfig(
  scenario?: {
    outputMode?: 'text' | 'json' | string;
    outputSchemaText?: string;
  } | null,
  nodeData?: Record<string, unknown> | null,
): { outputMode: 'text' | 'json'; outputSchemaText: string } {
  const scenarioMode = scenario?.outputMode;
  if (scenarioMode === 'json' || scenarioMode === 'text') {
    return {
      outputMode: scenarioMode,
      outputSchemaText:
        typeof scenario?.outputSchemaText === 'string'
          ? scenario.outputSchemaText
          : '',
    };
  }
  return {
    outputMode: nodeData?.outputMode === 'json' ? 'json' : 'text',
    outputSchemaText:
      typeof nodeData?.outputSchemaText === 'string'
        ? nodeData.outputSchemaText
        : '',
  };
}

export function shouldAutoSwitchToJsonOnConnect(
  sourceNode:
    | {
        type?: string;
        data?: Record<string, unknown>;
      }
    | undefined,
  sourceHandle: string | null | undefined,
  sourceScenario?: {
    outputMode?: 'text' | 'json' | string;
    outputSchemaText?: string;
  } | null,
): boolean {
  if (!sourceNode) return false;
  const handle = sourceHandle || '';
  if (
    sourceNode.type === 'podcast.scenario' &&
    resolveScenarioOutputConfig(sourceScenario, sourceNode.data).outputMode === 'json' &&
    (!handle || handle === 'script')
  ) {
    return true;
  }
  if (sourceNode.type === 'flow.json-extract' && handle === 'json') {
    return true;
  }
  return false;
}
