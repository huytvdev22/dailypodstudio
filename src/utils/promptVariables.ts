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
  syntax: PromptVariableSyntax;
  kind: PromptVariableKind;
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

/**
 * Tách chuỗi prompt thành các đoạn văn bản thường và biến động ({{var}} hoặc ${var}).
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
    const name = inner.trim();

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
        if (input.label && !existing.sources.includes(input.label)) {
          existing.sources.push(input.label);
        }
      } else {
        registry.set(segment.name, {
          name: segment.name,
          token: segment.raw,
          syntax: segment.syntax,
          kind: segment.kind,
          count: 1,
          sources: input.label ? [input.label] : [],
        });
      }
    }
  }

  return Array.from(registry.values());
}

export function countPromptLines(text: string): number {
  if (!text) return 1;
  return text.split(/\r?\n/).length;
}
