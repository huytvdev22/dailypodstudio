export type CodeEditorMode = 'js-expression' | 'json' | 'template';

export type CodeTokenType =
  | 'keyword'
  | 'string'
  | 'number'
  | 'boolean'
  | 'builtin'
  | 'variable'
  | 'operator'
  | 'templateTag'
  | 'property'
  | 'comment'
  | 'punctuation'
  | 'plain';

export interface CodeToken {
  text: string;
  type: CodeTokenType;
}

export interface CodeValidationResult {
  valid: boolean;
  error: string | null;
  warning: string | null;
}

export interface CodeCompletionItem {
  label: string;
  insertText: string;
  detail: string;
  kind: 'variable' | 'property' | 'builtin' | 'snippet';
}

export interface CodePresetItem {
  id: string;
  label: string;
  description: string;
  code: string;
}

export const JSON_SCHEMA_PRESETS: CodePresetItem[] = [
  {
    id: 'schema-3-prompts',
    label: 'Schema 3 Prompt ảnh (object)',
    description: 'Bắt buộc trả đúng 3 thuộc tính prompt_1, prompt_2, prompt_3',
    code: JSON.stringify(
      {
        type: 'object',
        required: ['prompt_1', 'prompt_2', 'prompt_3'],
        properties: {
          prompt_1: { type: 'string' },
          prompt_2: { type: 'string' },
          prompt_3: { type: 'string' },
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'schema-prompts-array',
    label: 'Schema danh sách prompts[] (mảng)',
    description: 'Trả mảng chuỗi prompts dùng trực tiếp cho ForEach',
    code: JSON.stringify(
      {
        type: 'object',
        required: ['prompts'],
        properties: {
          prompts: { type: 'array', items: { type: 'string' } },
        },
      },
      null,
      2,
    ),
  },
];

const JS_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'return',
  'if',
  'else',
  'for',
  'of',
  'in',
  'typeof',
  'instanceof',
  'new',
  'function',
  'try',
  'catch',
  'throw',
]);

const JS_BUILTINS = new Set([
  'JSON',
  'Math',
  'String',
  'Number',
  'Boolean',
  'Array',
  'Object',
  'RegExp',
  'parseInt',
  'parseFloat',
  'isNaN',
  'filter',
  'map',
  'reduce',
  'join',
  'split',
  'trim',
  'slice',
  'includes',
  'keys',
  'values',
  'entries',
  'parse',
  'stringify',
  'length',
]);

const SANDBOX_VARS = new Set([
  'data',
  'vars',
  'item',
  'index',
  'input',
  'outputs',
]);

const JS_ALLOWED_GLOBALS = new Set([
  ...SANDBOX_VARS,
  'JSON',
  'Math',
  'String',
  'Number',
  'Boolean',
  'Array',
  'Object',
  'RegExp',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'undefined',
  'null',
  'true',
  'false',
  'NaN',
  'Infinity',
]);

/**
 * Tách chuỗi code thành các token bảo toàn 100% ký tự gốc (ghép lại === input)
 * để lớp `<pre>` highlight khớp chính xác từng pixel với `<textarea>`.
 */
export function tokenizeCode(code: string, mode: CodeEditorMode): CodeToken[] {
  if (!code) return [];

  if (mode === 'template') {
    const tokens: CodeToken[] = [];
    const regex = /(\{\{[^}]*\}\}?|\{\{[^}]*$)/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(code)) !== null) {
      if (match.index > lastIdx) {
        tokens.push({ text: code.slice(lastIdx, match.index), type: 'plain' });
      }
      tokens.push({ text: match[0], type: 'templateTag' });
      lastIdx = regex.lastIndex;
    }
    if (lastIdx < code.length) {
      tokens.push({ text: code.slice(lastIdx), type: 'plain' });
    }
    return tokens;
  }

  const tokens: CodeToken[] = [];
  let i = 0;
  const len = code.length;

  const pushToken = (text: string, type: CodeTokenType) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === type) {
      prev.text += text;
    } else {
      tokens.push({ text, type });
    }
  };

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    // Comments (JS)
    if (mode === 'js-expression' && ch === '/' && next === '/') {
      const end = code.indexOf('\n', i);
      const sliceEnd = end === -1 ? len : end;
      pushToken(code.slice(i, sliceEnd), 'comment');
      i = sliceEnd;
      continue;
    }
    if (mode === 'js-expression' && ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      const sliceEnd = end === -1 ? len : end + 2;
      pushToken(code.slice(i, sliceEnd), 'comment');
      i = sliceEnd;
      continue;
    }

    // Strings ('...', "...", `...`)
    if (ch === '"' || ch === "'" || (mode === 'js-expression' && ch === '`')) {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (code[j] === '\\') {
          j += 2;
          continue;
        }
        if (code[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      const rawStr = code.slice(i, j);
      if (mode === 'json' && quote === '"') {
        let k = j;
        while (k < len && (code[k] === ' ' || code[k] === '\t')) k += 1;
        pushToken(rawStr, code[k] === ':' ? 'property' : 'string');
      } else {
        pushToken(rawStr, 'string');
      }
      i = j;
      continue;
    }

    // Numbers
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '-' && next >= '0' && next <= '9' && mode === 'json')
    ) {
      let j = i + 1;
      while (j < len && /[0-9.eExXbBoO_-]/.test(code[j])) {
        j += 1;
      }
      pushToken(code.slice(i, j), 'number');
      i = j;
      continue;
    }

    // Identifiers
    if (/[a-zA-Z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[a-zA-Z0-9_$]/.test(code[j])) {
        j += 1;
      }
      const ident = code.slice(i, j);
      if (ident === 'true' || ident === 'false' || ident === 'null' || ident === 'undefined') {
        pushToken(ident, 'boolean');
      } else if (mode === 'js-expression') {
        if (JS_KEYWORDS.has(ident)) {
          pushToken(ident, 'keyword');
        } else if (SANDBOX_VARS.has(ident)) {
          pushToken(ident, 'variable');
        } else if (JS_BUILTINS.has(ident)) {
          pushToken(ident, 'builtin');
        } else {
          // Check if preceded by `.` -> property
          let back = i - 1;
          while (back >= 0 && code[back] === ' ') back -= 1;
          if (back >= 0 && code[back] === '.') {
            pushToken(ident, 'property');
          } else {
            pushToken(ident, 'plain');
          }
        }
      } else {
        pushToken(ident, 'plain');
      }
      i = j;
      continue;
    }

    // Operators & punctuation
    if (ch === '=' && next === '>') {
      pushToken('=>', 'keyword');
      i += 2;
      continue;
    }
    if ('+-*/%=!<>&|?:'.includes(ch)) {
      pushToken(ch, 'operator');
      i += 1;
      continue;
    }
    if ('()[]{},.;'.includes(ch)) {
      pushToken(ch, 'punctuation');
      i += 1;
      continue;
    }

    pushToken(ch, 'plain');
    i += 1;
  }

  return tokens;
}

function checkBalancedBrackets(
  code: string,
  ignoreInsideStrings = true,
): string | null {
  const stack: Array<{ char: string; pos: number }> = [];
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closingToOpen: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ignoreInsideStrings) {
      if (ch === '/' && code[i + 1] === '/') {
        const end = code.indexOf('\n', i);
        i = end === -1 ? code.length : end + 1;
        continue;
      }
      if (ch === '/' && code[i + 1] === '*') {
        const end = code.indexOf('*/', i + 2);
        if (end === -1) return 'Chú thích /* ... */ chưa được đóng.';
        i = end + 2;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        const quote = ch;
        let closed = false;
        i += 1;
        while (i < code.length) {
          if (code[i] === '\\') {
            i += 2;
            continue;
          }
          if (code[i] === quote) {
            closed = true;
            i += 1;
            break;
          }
          i += 1;
        }
        if (!closed) {
          return `Chuỗi ${quote}...${quote} chưa được đóng.`;
        }
        continue;
      }
    }

    if (pairs[ch]) {
      stack.push({ char: ch, pos: i });
    } else if (closingToOpen[ch]) {
      const top = stack.pop();
      if (!top || top.char !== closingToOpen[ch]) {
        return `Thừa dấu đóng "${ch}" hoặc thiếu dấu mở tương ứng.`;
      }
    }
    i += 1;
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return `Thiếu dấu đóng "${pairs[unclosed.char]}" cho "${unclosed.char}".`;
  }
  return null;
}

function stripStringsAndComments(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '/') {
      const end = code.indexOf('\n', i);
      i = end === -1 ? code.length : end;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end === -1 ? code.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      out += ' ';
      i += 1;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function collectArrowAndFunctionParams(codeWithoutStrings: string): Set<string> {
  const params = new Set<string>();
  const singleArrow = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=>/g;
  let m: RegExpExecArray | null;
  while ((m = singleArrow.exec(codeWithoutStrings)) !== null) {
    params.add(m[1]);
  }
  const multiArrow = /\(([^()]*)\)\s*=>/g;
  while ((m = multiArrow.exec(codeWithoutStrings)) !== null) {
    for (const part of m[1].split(',')) {
      const clean = part
        .replace(/=.*$/, '')
        .replace(/[{}[\].\s]/g, '')
        .trim();
      if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(clean)) {
        params.add(clean);
      }
    }
  }
  // Also allow local destructured/param words inside `(function(...)` or `const x = ...`
  const decl = /\b(?:const|let|var|function)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
  while ((m = decl.exec(codeWithoutStrings)) !== null) {
    params.add(m[1]);
  }
  return params;
}

function findUnknownSandboxIdentifiers(code: string): string[] {
  const stripped = stripStringsAndComments(code);
  const locals = collectArrowAndFunctionParams(stripped);
  const unknown: string[] = [];
  const seen = new Set<string>();
  const identRegex = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\b/g;
  let match: RegExpExecArray | null;

  while ((match = identRegex.exec(stripped)) !== null) {
    const name = match[1];
    const idx = match.index;
    let back = idx - 1;
    while (back >= 0 && /\s/.test(stripped[back])) back -= 1;
    // Ignore property access `.foo`
    if (back >= 0 && stripped[back] === '.') continue;
    // Ignore object literal key `{ foo: ... }`
    let ahead = idx + name.length;
    while (ahead < stripped.length && /\s/.test(stripped[ahead])) ahead += 1;
    if (ahead < stripped.length && stripped[ahead] === ':' && stripped[ahead + 1] !== ':') {
      continue;
    }

    if (
      JS_KEYWORDS.has(name) ||
      JS_ALLOWED_GLOBALS.has(name) ||
      locals.has(name)
    ) {
      continue;
    }
    if (!seen.has(name)) {
      seen.add(name);
      unknown.push(name);
    }
  }
  return unknown;
}

/**
 * Kiểm tra cú pháp theo thời gian thực cho Evaluate/Condition JS, JSON/Schema và Template.
 */
export function validateCodeSyntax(
  code: string,
  mode: CodeEditorMode,
  options: { allowEmpty?: boolean } = {},
): CodeValidationResult {
  const raw = String(code ?? '');
  const trimmed = raw.trim();

  if (!trimmed) {
    if (options.allowEmpty !== false) {
      return { valid: true, error: null, warning: null };
    }
    return {
      valid: false,
      error: 'Nội dung không được để trống.',
      warning: null,
    };
  }

  if (mode === 'json') {
    try {
      JSON.parse(trimmed);
      return { valid: true, error: null, warning: null };
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const posMatch = /position\s+(\d+)/i.exec(rawMsg);
      const lineMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(rawMsg);
      let detail = rawMsg;
      if (lineMatch) {
        detail = `Lỗi cú pháp JSON tại dòng ${lineMatch[1]}, cột ${lineMatch[2]}.`;
      } else if (posMatch) {
        const pos = Number(posMatch[1]);
        const prefix = trimmed.slice(0, pos);
        const line = prefix.split('\n').length;
        const col = pos - prefix.lastIndexOf('\n');
        detail = `Lỗi cú pháp JSON tại dòng ${line}, cột ${col}.`;
      } else {
        detail = `JSON chưa hợp lệ: ${rawMsg}`;
      }
      return { valid: false, error: detail, warning: null };
    }
  }

  if (mode === 'template') {
    let i = 0;
    let openCount = 0;
    while (i < raw.length) {
      if (raw[i] === '{' && raw[i + 1] === '{') {
        if (openCount > 0) {
          return {
            valid: false,
            error: 'Không thể lồng cặp ngoặc {{ bên trong một thẻ {{...}} chưa đóng.',
            warning: null,
          };
        }
        openCount += 1;
        i += 2;
        continue;
      }
      if (raw[i] === '}' && raw[i + 1] === '}') {
        if (openCount === 0) {
          return {
            valid: false,
            error: 'Thừa dấu đóng "}}" mà chưa có cặp mở "{{".',
            warning: null,
          };
        }
        openCount -= 1;
        i += 2;
        continue;
      }
      i += 1;
    }
    if (openCount > 0) {
      return {
        valid: false,
        error: 'Thiếu dấu đóng "}}" cho biểu thức template.',
        warning: null,
      };
    }
    return { valid: true, error: null, warning: null };
  }

  // mode === 'js-expression'
  const bracketErr = checkBalancedBrackets(raw, true);
  if (bracketErr) {
    return { valid: false, error: bracketErr, warning: null };
  }

  if (/;\s*$/.test(trimmed)) {
    return {
      valid: false,
      error:
        'Biểu thức JS Sandbox đánh giá 1 expression — hãy bỏ dấu ";" ở cuối (nếu viết nhiều câu lệnh hãy bọc trong (() => { ... })()).',
      warning: null,
    };
  }

  try {
    // Chỉ parse kiểm tra cú pháp theo đúng cách safe-evaluator.cjs bọc `(${code})`
    new Function(`"use strict";\nreturn (\n${trimmed}\n);`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      valid: false,
      error: `Lỗi cú pháp JS: ${msg}`,
      warning: null,
    };
  }

  const unknownVars = findUnknownSandboxIdentifiers(trimmed);
  const warning =
    unknownVars.length > 0
      ? `Biến "${unknownVars.slice(0, 3).join(', ')}" không nằm trong sandbox (hỗ trợ: data, vars, item, index, input, outputs, JSON, Math, Object, Array).`
      : null;

  return { valid: true, error: null, warning };
}

function collectSamplePaths(
  value: unknown,
  prefix: string,
  out: CodeCompletionItem[],
  depth = 0,
) {
  if (depth > 2 || value === null || value === undefined || out.length >= 24) {
    return;
  }
  if (Array.isArray(value)) {
    out.push({
      label: `${prefix}.length`,
      insertText: `${prefix}.length`,
      detail: `Array(${value.length})`,
      kind: 'property',
    });
    if (value.length > 0) {
      collectSamplePaths(value[0], `${prefix}[0]`, out, depth + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(
      0,
      12,
    )) {
      const safeProp = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k)
        ? `${prefix}.${k}`
        : `${prefix}[${JSON.stringify(k)}]`;
      const typeLabel = Array.isArray(v)
        ? `Array(${v.length})`
        : v === null
          ? 'null'
          : typeof v;
      out.push({
        label: safeProp,
        insertText: safeProp,
        detail: typeLabel,
        kind: 'property',
      });
      if (v && typeof v === 'object' && depth < 1) {
        collectSamplePaths(v, safeProp, out, depth + 1);
      }
    }
  }
}

/**
 * Dựng danh sách biến/gợi ý theo ngữ cảnh dữ liệu upstream và biến Flow.
 */
export function buildContextCompletions({
  mode,
  sampleData,
  flowVariables = [],
}: {
  mode: CodeEditorMode;
  sampleData?: unknown;
  flowVariables?: Array<{ name: string; preview?: string }>;
}): CodeCompletionItem[] {
  if (mode === 'json') {
    return [];
  }

  const items: CodeCompletionItem[] = [];
  const wrapVar = (expr: string) => (mode === 'template' ? `{{${expr}}}` : expr);

  if (sampleData !== undefined && sampleData !== null) {
    const sampleItems: CodeCompletionItem[] = [];
    collectSamplePaths(sampleData, 'data', sampleItems, 0);
    for (const s of sampleItems) {
      items.push({
        ...s,
        label: wrapVar(s.label),
        insertText: wrapVar(s.insertText),
      });
    }
  }

  for (const fv of flowVariables) {
    const name = String(fv?.name || '').trim();
    if (!name) continue;
    const expr = `vars.${name}`;
    items.push({
      label: wrapVar(expr),
      insertText: wrapVar(expr),
      detail: fv.preview ? `Biến Flow (${fv.preview})` : 'Biến Flow',
      kind: 'variable',
    });
  }

  const baseVars: Array<[string, string]> = [
    ['data', 'Dữ liệu đầu vào từ cổng data'],
    ['vars', 'Đối tượng biến dùng chung của Flow'],
    ['item', 'Phần tử hiện tại trong ForEach'],
    ['index', 'Chỉ số (0, 1, 2...) trong ForEach'],
  ];
  if (mode === 'js-expression') {
    baseVars.push(
      ['input', 'Toàn bộ input ports của block hiện tại'],
      ['outputs', 'Output các block trước theo nodeId'],
      ['JSON.parse(data)', 'Parse chuỗi JSON đầu vào'],
      ['Object.values(data)', 'Lấy mảng tất cả giá trị thuộc tính'],
    );
  }

  const seen = new Set(items.map((it) => it.insertText));
  for (const [expr, detail] of baseVars) {
    const insertText = wrapVar(expr);
    if (seen.has(insertText)) continue;
    seen.add(insertText);
    items.push({
      label: insertText,
      insertText,
      detail,
      kind: expr.includes('(') ? 'builtin' : 'variable',
    });
  }

  return items;
}

/**
 * Chạy thử nhanh JS Expression / Template ngay trên dữ liệu mẫu upstream (chỉ dùng cho nút "Thử mẫu").
 */
export function evaluateSyntaxDryRun(
  code: string,
  mode: CodeEditorMode,
  scope: {
    data?: unknown;
    vars?: Record<string, unknown>;
    item?: unknown;
    index?: number | null;
  },
): { ok: true; value: unknown } | { ok: false; error: string } {
  const clean = String(code ?? '').trim();
  if (!clean) {
    return { ok: false, error: 'Chưa có biểu thức để chạy thử.' };
  }

  if (mode === 'template') {
    const getPath = (root: unknown, dotted: string): unknown => {
      if (!root || typeof root !== 'object') return undefined;
      let cur: unknown = root;
      for (const p of dotted.split('.').filter(Boolean)) {
        if (!cur || typeof cur !== 'object') return undefined;
        cur = (cur as Record<string, unknown>)[p];
      }
      return cur;
    };
    const rendered = String(code ?? '').replace(
      /\{\{\s*([a-zA-Z0-9_.$[\]-]+)\s*\}\}/g,
      (_m, expr: string) => {
        const val =
          getPath({ data: scope.data, vars: scope.vars || {}, item: scope.item, index: scope.index ?? 0 }, expr) ??
          getPath(scope.data, expr) ??
          getPath(scope.vars, expr);
        if (val === undefined || val === null) return '';
        return typeof val === 'object' ? JSON.stringify(val) : String(val);
      },
    );
    return { ok: true, value: rendered };
  }

  if (mode === 'json') {
    try {
      return { ok: true, value: JSON.parse(clean) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  const check = validateCodeSyntax(clean, 'js-expression', { allowEmpty: false });
  if (!check.valid) {
    return { ok: false, error: check.error || 'Lỗi cú pháp JS.' };
  }

  try {
    const fn = new Function(
      'data',
      'vars',
      'item',
      'index',
      'input',
      'outputs',
      'window',
      'document',
      'globalThis',
      'fetch',
      `"use strict";\nreturn (\n${clean}\n);`,
    );
    const clonedData =
      scope.data === undefined ? null : JSON.parse(JSON.stringify(scope.data));
    const clonedVars =
      scope.vars === undefined ? {} : JSON.parse(JSON.stringify(scope.vars));
    const result = fn(
      clonedData,
      clonedVars,
      scope.item ?? null,
      scope.index ?? 0,
      { data: clonedData },
      {},
      undefined,
      undefined,
      undefined,
      undefined,
    );
    return { ok: true, value: result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
