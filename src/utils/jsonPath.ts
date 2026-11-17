export type JsonNodeKind =
  | 'object'
  | 'array'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null';

export interface JsonTreeNode {
  path: string;
  key: string;
  kind: JsonNodeKind;
  summary: string;
  preview: string;
  children: JsonTreeNode[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Thử parse JSON linh hoạt từ chuỗi text (hỗ trợ JSON thuần hoặc bọc trong markdown fence).
 */
export function parseJsonLenient(rawValue: unknown): {
  ok: boolean;
  value: unknown;
  error: string | null;
} {
  if (rawValue === null || rawValue === undefined) {
    return { ok: false, value: null, error: 'Dữ liệu trống.' };
  }
  if (typeof rawValue === 'object') {
    return { ok: true, value: rawValue, error: null };
  }

  const text = String(rawValue).trim();
  if (!text) {
    return { ok: false, value: null, error: 'Chuỗi rỗng.' };
  }

  try {
    return { ok: true, value: JSON.parse(text), error: null };
  } catch {
    // fallback fence / outer braces
  }

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      return { ok: true, value: JSON.parse(fenceMatch[1].trim()), error: null };
    } catch {
      // continue
    }
  }

  const firstObj = text.indexOf('{');
  const lastObj = text.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    try {
      return {
        ok: true,
        value: JSON.parse(text.slice(firstObj, lastObj + 1)),
        error: null,
      };
    } catch {
      // continue
    }
  }

  const firstArr = text.indexOf('[');
  const lastArr = text.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    try {
      return {
        ok: true,
        value: JSON.parse(text.slice(firstArr, lastArr + 1)),
        error: null,
      };
    } catch {
      // ignore
    }
  }

  return { ok: false, value: null, error: 'Không phải JSON hợp lệ.' };
}

function isJsonSchemaDefinition(obj: unknown): obj is Record<string, unknown> {
  if (!isPlainObject(obj)) return false;
  if (typeof obj.$schema === 'string') return true;
  if (
    obj.type === 'object' &&
    (isPlainObject(obj.properties) || Array.isArray(obj.required))
  ) {
    return true;
  }
  if (obj.type === 'array' && isPlainObject(obj.items)) {
    return true;
  }
  return false;
}

function synthesizeSampleFromSchema(schema: unknown): unknown {
  if (!isPlainObject(schema)) return '';
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;

  const schemaType = Array.isArray(schema.type) ? schema.type[0] : schema.type;

  if (schemaType === 'object' || isPlainObject(schema.properties)) {
    const out: Record<string, unknown> = {};
    const props = isPlainObject(schema.properties) ? schema.properties : {};
    for (const [key, propSchema] of Object.entries(props)) {
      out[key] = synthesizeSampleFromSchema(propSchema);
    }
    return out;
  }

  if (schemaType === 'array' || schema.items !== undefined) {
    return [synthesizeSampleFromSchema(schema.items)];
  }

  if (schemaType === 'number' || schemaType === 'integer') return 0;
  if (schemaType === 'boolean') return false;
  if (schemaType === 'null') return null;
  return '';
}

/**
 * Dựng dữ liệu JSON mẫu từ chuỗi JSON mẫu hoặc JSON Schema chuẩn để hiển thị Tree Picker trước khi chạy.
 */
export function buildSampleFromSchemaOrJson(schemaText?: string): unknown {
  const raw = String(schemaText || '').trim();
  if (!raw) return null;
  const parsed = parseJsonLenient(raw);
  if (!parsed.ok) return null;
  if (isJsonSchemaDefinition(parsed.value)) {
    return synthesizeSampleFromSchema(parsed.value);
  }
  return parsed.value;
}

export function validateSchemaTextSyntax(schemaText?: string): string | null {
  const raw = String(schemaText || '').trim();
  if (!raw) return null;
  const parsed = parseJsonLenient(raw);
  if (!parsed.ok) {
    return 'JSON Schema / Mẫu Output chưa đúng cú pháp JSON.';
  }
  if (typeof parsed.value !== 'object' || parsed.value === null) {
    return 'Schema nên là một JSON Object {...} hoặc Array [...].';
  }
  return null;
}

export function getJsonNodeKind(value: unknown): JsonNodeKind {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const t = typeof value;
  if (t === 'number') return 'number';
  if (t === 'boolean') return 'boolean';
  if (t === 'object') return 'object';
  return 'string';
}

function buildNodeRecursive(
  key: string,
  value: unknown,
  path: string,
  depth: number,
): JsonTreeNode {
  const kind = getJsonNodeKind(value);

  if (kind === 'object' && isPlainObject(value)) {
    const entries = Object.entries(value);
    return {
      path,
      key,
      kind,
      summary: `${entries.length} keys {}`,
      preview: '',
      children:
        depth < 6
          ? entries.map(([childKey, childVal]) =>
              buildNodeRecursive(
                childKey,
                childVal,
                path ? `${path}.${childKey}` : childKey,
                depth + 1,
              ),
            )
          : [],
    };
  }

  if (kind === 'array' && Array.isArray(value)) {
    return {
      path,
      key,
      kind,
      summary: `List of ${value.length} ()`,
      preview: '',
      children:
        depth < 6
          ? value.slice(0, 20).map((item, idx) =>
              buildNodeRecursive(
                String(idx),
                item,
                path ? `${path}.${idx}` : String(idx),
                depth + 1,
              ),
            )
          : [],
    };
  }

  const rawText = value === null ? 'null' : String(value);
  const preview =
    rawText.length > 36 ? `${rawText.slice(0, 36)}…` : rawText;

  return {
    path,
    key,
    kind,
    summary: kind === 'number' ? '123' : kind === 'boolean' ? 'bool' : kind === 'null' ? 'null' : 'Aa',
    preview,
    children: [],
  };
}

/**
 * Chuyển đối tượng/mảng JSON thành danh sách node cây cấp 1 để render trong JsonTreePicker.
 */
export function buildJsonTree(value: unknown): JsonTreeNode[] {
  if (isPlainObject(value)) {
    return Object.entries(value).map(([key, childVal]) =>
      buildNodeRecursive(key, childVal, key, 0),
    );
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item, idx) =>
      buildNodeRecursive(String(idx), item, String(idx), 0),
    );
  }
  return [];
}
