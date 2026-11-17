export type PromptVariableSyntax = 'mustache' | 'dollar';

export type PromptVariableKind = 'input' | 'vars' | 'step';

export interface PromptTextSegment {
  type: 'text';
  value: string;
}

export interface PromptVariableSegment {
  type: 'variable';
  raw: string;
  name: string;
  options: string[];
  syntax: PromptVariableSyntax;
  kind: PromptVariableKind;
}

export type PromptSegment = PromptTextSegment | PromptVariableSegment;

export interface PromptSourceInput {
  label: string;
  text: string;
}

export interface DetectedPromptVariable {
  name: string;
  token: string;
  rawExample: string;
  syntax: PromptVariableSyntax;
  kind: PromptVariableKind;
  options: string[];
  count: number;
  sources: string[];
}

const VARIABLE_TOKEN_PATTERN = /(\{\{[^\n{}]+\}\}|\$\{[^\n{}]+\})/g;

export function classifyPromptVariable(name: string): PromptVariableKind {
  if (name === 'previous_output' || /^step_\d+_output$/.test(name)) {
    return 'step';
  }
  if (name.startsWith('vars.')) {
    return 'vars';
  }
  return 'input';
}

function parseVariableInner(inner: string): {
  name: string;
  options: string[];
} {
  const pipeIndex = inner.indexOf('|');
  const name = (pipeIndex >= 0 ? inner.slice(0, pipeIndex) : inner).trim();
  const options: string[] = [];

  if (pipeIndex >= 0) {
    const rawOptions = inner
      .slice(pipeIndex + 1)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    for (const option of rawOptions) {
      if (!options.includes(option)) {
        options.push(option);
      }
    }
  }

  return { name, options };
}

function formatCanonicalToken(
  name: string,
  syntax: PromptVariableSyntax,
): string {
  return syntax === 'dollar' ? `\${${name}}` : `{{${name}}}`;
}

/**
 * Tách chuỗi prompt thành các đoạn văn bản thường và biến động ({{var}} hoặc ${var|opt1,opt2}).
 * Các cụm ngoặc rỗng (chỉ gồm khoảng trắng) hoặc xuống dòng giữ nguyên dạng văn bản thường.
 */
export function tokenizePrompt(text: string): PromptSegment[] {
  const source = String(text ?? '');
  if (!source) return [];

  const segments: PromptSegment[] = [];
  let lastIndex = 0;

  VARIABLE_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = VARIABLE_TOKEN_PATTERN.exec(source)) !== null) {
    const raw = match[0];
    const syntax: PromptVariableSyntax = raw.startsWith('${') ? 'dollar' : 'mustache';
    const inner = syntax === 'dollar' ? raw.slice(2, -1) : raw.slice(2, -2);
    const { name, options } = parseVariableInner(inner);

    if (!name) {
      continue;
    }

    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        value: source.slice(lastIndex, match.index),
      });
    }

    segments.push({
      type: 'variable',
      raw,
      name,
      options,
      syntax,
      kind: classifyPromptVariable(name),
    });

    lastIndex = match.index + raw.length;
  }

  if (lastIndex < source.length) {
    segments.push({
      type: 'text',
      value: source.slice(lastIndex),
    });
  }

  return segments;
}

/**
 * Trích xuất danh sách biến duy nhất xuất hiện trong một hoặc nhiều prompt, giữ đúng thứ tự xuất hiện.
 * Nếu cùng một biến xuất hiện nhiều lần (ví dụ ${from_language|...} và {{from_language}}),
 * sẽ gộp chung theo tên biến và hợp nhất danh sách options.
 */
export function extractPromptVariables(
  inputs: PromptSourceInput[],
): DetectedPromptVariable[] {
  const registry = new Map<string, DetectedPromptVariable>();

  for (const input of inputs) {
    const segments = tokenizePrompt(input.text);
    for (const segment of segments) {
      if (segment.type !== 'variable') continue;

      const existing = registry.get(segment.name);
      if (existing) {
        existing.count += 1;
        for (const option of segment.options) {
          if (!existing.options.includes(option)) {
            existing.options.push(option);
          }
        }
        if (input.label && !existing.sources.includes(input.label)) {
          existing.sources.push(input.label);
        }
      } else {
        registry.set(segment.name, {
          name: segment.name,
          token: formatCanonicalToken(segment.name, segment.syntax),
          rawExample: segment.raw,
          syntax: segment.syntax,
          kind: segment.kind,
          options: [...segment.options],
          count: 1,
          sources: input.label ? [input.label] : [],
        });
      }
    }
  }

  return Array.from(registry.values());
}

/**
 * Lấy danh sách biến đầu vào có thể cấu hình của một ScenarioTemplate
 * (loại bỏ các biến tham chiếu bước nội bộ như previous_output / step_N_output).
 */
export function extractScenarioConfigurableVariables(scenario?: {
  prompt?: string;
  questions?: Array<{ text?: string } | string>;
} | null): DetectedPromptVariable[] {
  if (!scenario) return [];
  const primaryPrompt =
    String(scenario.prompt || '').trim() ||
    (Array.isArray(scenario.questions)
      ? scenario.questions
          .map((q) => (typeof q === 'string' ? q : String(q?.text || '')))
          .filter(Boolean)
          .join('\n')
      : '');

  return extractPromptVariables([{ label: '', text: primaryPrompt }]).filter(
    (variable) => variable.kind !== 'step',
  );
}

export function countPromptLines(text: string): number {
  if (!text) return 1;
  return text.split(/\r?\n/).length;
}
