export type SchemaFieldKind = 'string' | 'array-string' | 'number' | 'boolean';

export interface SimpleSchemaField {
  key: string;
  kind: SchemaFieldKind;
}

export type EvaluateVisualOp =
  | 'pick-array'
  | 'pick-field'
  | 'split-text'
  | 'join-list';

export interface EvaluateVisualConfig {
  op: EvaluateVisualOp;
  fields: string[];
  singleField: string;
  delimiter: 'newline' | 'comma' | 'semicolon';
}

export type ConditionVisualOp =
  | 'non-empty'
  | 'empty'
  | 'equals'
  | 'not-equals'
  | 'contains'
  | 'array-gt'
  | 'number-gt'
  | 'number-lt'
  | 'is-true';

export interface ConditionVisualConfig {
  target: string; // 'data' | 'data.field' | 'vars.name'
  op: ConditionVisualOp;
  compareValue: string;
}

/**
 * Chuyển chuỗi JSON Schema chuẩn hoặc object mẫu thành danh sách field đơn giản (nếu biểu diễn được).
 */
export function parseSimpleSchemaFields(
  schemaText: string,
): SimpleSchemaField[] | null {
  const raw = String(schemaText || '').trim();
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (
      obj.type === 'object' &&
      obj.properties &&
      typeof obj.properties === 'object' &&
      !Array.isArray(obj.properties)
    ) {
      const fields: SimpleSchemaField[] = [];
      for (const [k, propRaw] of Object.entries(
        obj.properties as Record<string, unknown>,
      )) {
        if (!propRaw || typeof propRaw !== 'object') return null;
        const prop = propRaw as Record<string, unknown>;
        if (prop.type === 'array') {
          const items = prop.items as Record<string, unknown> | undefined;
          if (items && items.type && items.type !== 'string') return null;
          fields.push({ key: k, kind: 'array-string' });
        } else if (prop.type === 'number' || prop.type === 'integer') {
          fields.push({ key: k, kind: 'number' });
        } else if (prop.type === 'boolean') {
          fields.push({ key: k, kind: 'boolean' });
        } else if (!prop.type || prop.type === 'string') {
          fields.push({ key: k, kind: 'string' });
        } else {
          return null;
        }
      }
      return fields;
    }

    // Hỗ trợ object mẫu đơn giản như { "prompt_1": "", "prompt_2": "" }
    const fields: SimpleSchemaField[] = [];
    for (const [k, val] of Object.entries(obj)) {
      if (Array.isArray(val)) {
        fields.push({ key: k, kind: 'array-string' });
      } else if (typeof val === 'number') {
        fields.push({ key: k, kind: 'number' });
      } else if (typeof val === 'boolean') {
        fields.push({ key: k, kind: 'boolean' });
      } else if (typeof val === 'string') {
        fields.push({ key: k, kind: 'string' });
      } else {
        return null;
      }
    }
    return fields;
  } catch {
    return null;
  }
}

/**
 * Tạo chuỗi JSON Schema chuẩn từ danh sách thuộc tính đơn giản của UI No-code.
 */
export function buildJsonSchemaFromSimpleFields(
  fields: SimpleSchemaField[],
): string {
  const cleanFields = fields
    .map((f) => ({ key: f.key.trim(), kind: f.kind }))
    .filter((f) => Boolean(f.key));

  if (cleanFields.length === 0) return '';

  const required: string[] = [];
  const properties: Record<string, unknown> = {};
  for (const field of cleanFields) {
    required.push(field.key);
    if (field.kind === 'array-string') {
      properties[field.key] = { type: 'array', items: { type: 'string' } };
    } else if (field.kind === 'number') {
      properties[field.key] = { type: 'number' };
    } else if (field.kind === 'boolean') {
      properties[field.key] = { type: 'boolean' };
    } else {
      properties[field.key] = { type: 'string' };
    }
  }

  return JSON.stringify(
    {
      type: 'object',
      required,
      properties,
    },
    null,
    2,
  );
}

/**
 * Sinh JS Expression chuẩn Sandbox cho Evaluate từ cấu hình No-code.
 */
export function buildEvaluateExpressionFromVisual(
  cfg: EvaluateVisualConfig,
): string {
  if (cfg.op === 'pick-array') {
    const clean = cfg.fields.map((f) => f.trim()).filter(Boolean);
    if (clean.length === 0) return '[]';
    const accessors = clean.map((key) => `obj[${JSON.stringify(key)}]`);
    return `((obj) => [${accessors.join(', ')}].filter((v) => v !== undefined && v !== null && String(v).trim() !== ''))(typeof data === 'string' ? JSON.parse(data) : (data || {}))`;
  }

  if (cfg.op === 'pick-field') {
    const key = cfg.singleField.trim();
    if (!key) return 'data';
    return `((obj) => obj?.[${JSON.stringify(key)}] ?? null)(typeof data === 'string' ? JSON.parse(data) : (data || {}))`;
  }

  const sepLiteral =
    cfg.delimiter === 'comma'
      ? "',' "
      : cfg.delimiter === 'semicolon'
        ? "';'"
        : "'\\n'";

  if (cfg.op === 'split-text') {
    const splitExpr =
      cfg.delimiter === 'newline' ? '/\\r?\\n/' : sepLiteral.trim();
    return `String(data ?? '').split(${splitExpr}).map((s) => s.trim()).filter(Boolean)`;
  }

  // join-list
  const joinSep =
    cfg.delimiter === 'comma'
      ? "', '"
      : cfg.delimiter === 'semicolon'
        ? "'; '"
        : "'\\n'";
  return `Array.isArray(data) ? data.join(${joinSep}) : String(data ?? '')`;
}

/**
 * Thử đọc ngược JS Expression do Visual Builder sinh ra về EvaluateVisualConfig.
 */
export function parseEvaluateVisualFromExpression(
  expr: string,
): EvaluateVisualConfig | null {
  const clean = String(expr || '').trim();
  if (!clean || clean === 'data') {
    return {
      op: 'pick-array',
      fields: [],
      singleField: '',
      delimiter: 'newline',
    };
  }

  // Match pick-array pattern (cả dạng dot notation như obj.prompt_1 lẫn bracket obj["prompt_1"])
  const pickArrMatch =
    /^\(\(obj\)\s*=>\s*\[((?:[^[\]]|\[[^[\]]*\])+)\]\.filter\([\s\S]+\)\)\(typeof data === 'string' \? JSON\.parse\(data\) : \(data \|\| \{\}\)\)$/.exec(
      clean,
    );
  if (pickArrMatch?.[1]) {
    const fields: string[] = [];
    const parts = pickArrMatch[1].split(',');
    for (const part of parts) {
      const p = part.trim();
      const bracketM = /^obj\[(.+)\]$/.exec(p);
      const dotM = /^obj\.([a-zA-Z_$][a-zA-Z0-9_$]*)$/.exec(p);
      if (bracketM) {
        try {
          fields.push(String(JSON.parse(bracketM[1])));
        } catch {
          return null;
        }
      } else if (dotM) {
        fields.push(dotM[1]);
      } else {
        return null;
      }
    }
    return {
      op: 'pick-array',
      fields,
      singleField: fields[0] || '',
      delimiter: 'newline',
    };
  }

  const pickFieldMatch =
    /^\(\(obj\)\s*=>\s*obj\?\.\[(.+)\]\s*\?\?\s*null\)\(typeof data === 'string' \? JSON\.parse\(data\) : \(data \|\| \{\}\)\)$/.exec(
      clean,
    );
  if (pickFieldMatch?.[1]) {
    try {
      const key = String(JSON.parse(pickFieldMatch[1]));
      return {
        op: 'pick-field',
        fields: [key],
        singleField: key,
        delimiter: 'newline',
      };
    } catch {
      return null;
    }
  }

  if (clean.startsWith("String(data ?? '').split(")) {
    const delimiter = clean.includes("','")
      ? 'comma'
      : clean.includes("';'")
        ? 'semicolon'
        : 'newline';
    return { op: 'split-text', fields: [], singleField: '', delimiter };
  }

  if (clean.startsWith('Array.isArray(data) ? data.join(')) {
    const delimiter = clean.includes("', '")
      ? 'comma'
      : clean.includes("'; '")
        ? 'semicolon'
        : 'newline';
    return { op: 'join-list', fields: [], singleField: '', delimiter };
  }

  return null;
}

/**
 * Sinh biểu thức JS cho Condition (If) từ quy tắc No-code.
 */
export function buildConditionExpressionFromVisual(
  cfg: ConditionVisualConfig,
): string {
  const target = cfg.target.trim() || 'data';
  const accessExpr = target;
  const valLit = JSON.stringify(cfg.compareValue ?? '');
  const numVal = Number(cfg.compareValue || 0);
  const safeNum = Number.isFinite(numVal) ? numVal : 0;

  switch (cfg.op) {
    case 'non-empty':
      return `((v) => v !== null && v !== undefined && (typeof v === 'string' ? v.trim().length > 0 : Array.isArray(v) ? v.length > 0 : true))(${accessExpr})`;
    case 'empty':
      return `((v) => v === null || v === undefined || (typeof v === 'string' ? v.trim().length === 0 : Array.isArray(v) ? v.length === 0 : false))(${accessExpr})`;
    case 'equals':
      return `String(${accessExpr} ?? '') === ${valLit}`;
    case 'not-equals':
      return `String(${accessExpr} ?? '') !== ${valLit}`;
    case 'contains':
      return `String(${accessExpr} ?? '').toLowerCase().includes(${JSON.stringify(String(cfg.compareValue || '').toLowerCase())})`;
    case 'array-gt':
      return `Array.isArray(${accessExpr}) && ${accessExpr}.length > ${safeNum}`;
    case 'number-gt':
      return `Number(${accessExpr}) > ${safeNum}`;
    case 'number-lt':
      return `Number(${accessExpr}) < ${safeNum}`;
    case 'is-true':
      return `Boolean(${accessExpr})`;
    default:
      return `Boolean(${accessExpr})`;
  }
}

export function extractObjectKeysFromSample(sampleData: unknown): string[] {
  if (!sampleData) return [];
  let obj = sampleData;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      return [];
    }
  }
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    return Object.keys(obj as Record<string, unknown>);
  }
  return [];
}
