'use strict';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Thử parse JSON linh hoạt từ chuỗi đầu ra của LLM:
 * hỗ trợ JSON thuần, JSON bọc trong ```json ... ``` hoặc cặp {...}/[...] ngoài cùng.
 */
function parseJsonLenient(rawValue) {
  if (rawValue === null || rawValue === undefined) {
    return { ok: false, value: null, error: 'Dữ liệu đầu vào rỗng.' };
  }

  if (typeof rawValue === 'object') {
    return { ok: true, value: rawValue, error: null };
  }

  const text = String(rawValue).trim();
  if (!text) {
    return { ok: false, value: null, error: 'Chuỗi rỗng, không phải JSON hợp lệ.' };
  }

  try {
    return { ok: true, value: JSON.parse(text), error: null };
  } catch {
    // Thử tìm trong code fence ```json ... ``` hoặc ``` ... ```
  }

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return { ok: true, value: JSON.parse(fenceMatch[1].trim()), error: null };
    } catch {
      // Thử bước tách ngoặc bên dưới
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
      // Tiếp tục thử array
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
      // Hết cách parse
    }
  }

  return {
    ok: false,
    value: null,
    error: 'Kết quả AI không phải JSON hợp lệ.',
  };
}

function isJsonSchemaDefinition(obj) {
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

function getJsonValueType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function validateAgainstJsonSchema(data, schema, pathLabel, errors) {
  if (!isPlainObject(schema)) return;

  if (schema.type) {
    const expectedTypes = Array.isArray(schema.type)
      ? schema.type
      : [schema.type];
    const actualType = getJsonValueType(data);
    const matches = expectedTypes.some((t) => {
      if (t === 'integer') {
        return typeof data === 'number' && Number.isInteger(data);
      }
      return t === actualType;
    });
    if (!matches) {
      errors.push(
        `Tại "${pathLabel}": kỳ vọng kiểu ${expectedTypes.join('|')}, nhận được ${actualType}.`,
      );
      return;
    }
  }

  if (isPlainObject(data)) {
    const requiredKeys = Array.isArray(schema.required) ? schema.required : [];
    for (const reqKey of requiredKeys) {
      if (!Object.prototype.hasOwnProperty.call(data, reqKey)) {
        errors.push(`Thiếu thuộc tính bắt buộc "${pathLabel === 'root' ? reqKey : `${pathLabel}.${reqKey}`}".`);
      }
    }

    if (isPlainObject(schema.properties)) {
      for (const [propKey, propSchema] of Object.entries(schema.properties)) {
        if (!Object.prototype.hasOwnProperty.call(data, propKey)) {
          if (requiredKeys.length === 0) {
            errors.push(
              `Thiếu thuộc tính "${pathLabel === 'root' ? propKey : `${pathLabel}.${propKey}`}".`,
            );
          }
          continue;
        }
        validateAgainstJsonSchema(
          data[propKey],
          propSchema,
          pathLabel === 'root' ? propKey : `${pathLabel}.${propKey}`,
          errors,
        );
      }
    }
  } else if (Array.isArray(data) && schema.items) {
    data.forEach((item, idx) => {
      validateAgainstJsonSchema(item, schema.items, `${pathLabel}[${idx}]`, errors);
    });
  }
}

function validateAgainstSampleShape(data, sample, pathLabel, errors) {
  if (sample === null || sample === undefined) return;

  if (Array.isArray(sample)) {
    if (!Array.isArray(data)) {
      errors.push(
        `Tại "${pathLabel}": kỳ vọng mảng (array), nhận được ${getJsonValueType(data)}.`,
      );
      return;
    }
    if (sample.length > 0 && data.length > 0) {
      validateAgainstSampleShape(data[0], sample[0], `${pathLabel}[0]`, errors);
    }
    return;
  }

  if (isPlainObject(sample)) {
    if (!isPlainObject(data)) {
      errors.push(
        `Tại "${pathLabel}": kỳ vọng object, nhận được ${getJsonValueType(data)}.`,
      );
      return;
    }
    for (const [key, expectedVal] of Object.entries(sample)) {
      const nextLabel = pathLabel === 'root' ? key : `${pathLabel}.${key}`;
      if (!Object.prototype.hasOwnProperty.call(data, key)) {
        errors.push(`Thiếu thuộc tính bắt buộc "${nextLabel}".`);
        continue;
      }
      if (data[key] === undefined) {
        errors.push(`Thuộc tính "${nextLabel}" không hợp lệ (undefined).`);
        continue;
      }
      validateAgainstSampleShape(data[key], expectedVal, nextLabel, errors);
    }
    return;
  }

  const expectedType = typeof sample;
  const actualType = getJsonValueType(data);
  if (actualType !== expectedType) {
    errors.push(
      `Tại "${pathLabel}": kỳ vọng kiểu ${expectedType}, nhận được ${actualType}.`,
    );
  }
}

function validateAgainstSchemaOrSample(parsedValue, schemaText) {
  const rawSchema = String(schemaText || '').trim();
  if (!rawSchema) {
    return { valid: true, errors: [] };
  }

  const parsedSchema = parseJsonLenient(rawSchema);
  if (!parsedSchema.ok) {
    return {
      valid: false,
      errors: ['JSON Schema / Mẫu Output khai báo trên block không hợp lệ.'],
    };
  }

  const errors = [];
  if (isJsonSchemaDefinition(parsedSchema.value)) {
    validateAgainstJsonSchema(parsedValue, parsedSchema.value, 'root', errors);
  } else {
    validateAgainstSampleShape(parsedValue, parsedSchema.value, 'root', errors);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function tokenizeJsonPath(rawPath) {
  const text = String(rawPath || '').trim();
  if (!text) return [];
  const parts = [];
  const normalized = text.replace(/\[(\d+)\]/g, '.$1');
  for (const segment of normalized.split('.')) {
    const clean = segment.trim();
    if (clean) parts.push(clean);
  }
  return parts;
}

function getJsonValueByPath(root, rawPath) {
  const parts = tokenizeJsonPath(rawPath);
  if (parts.length === 0) {
    return { found: root !== undefined, value: root };
  }

  let current = root;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return { found: false, value: undefined };
    }
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[idx];
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(current, part)) {
      return { found: false, value: undefined };
    }
    current = current[part];
  }

  return { found: true, value: current };
}

function synthesizeSampleFromSchema(schema) {
  if (!isPlainObject(schema)) return '';
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;

  const schemaType = Array.isArray(schema.type) ? schema.type[0] : schema.type;

  if (schemaType === 'object' || isPlainObject(schema.properties)) {
    const out = {};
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

function buildSampleFromSchemaOrJson(schemaText) {
  const raw = String(schemaText || '').trim();
  if (!raw) return null;
  const parsed = parseJsonLenient(raw);
  if (!parsed.ok) return null;
  if (isJsonSchemaDefinition(parsed.value)) {
    return synthesizeSampleFromSchema(parsed.value);
  }
  return parsed.value;
}

function resolveScenarioOutputConfig(scenario, nodeData) {
  const scenarioMode = scenario?.outputMode;
  if (scenarioMode === 'json' || scenarioMode === 'text') {
    return {
      outputMode: scenarioMode,
      outputSchemaText:
        typeof scenario.outputSchemaText === 'string'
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

function buildScenarioJsonPromptSuffix(outputMode, outputSchemaText) {
  if (outputMode !== 'json') return '';
  const rawSchema = String(outputSchemaText || '').trim();
  const lines = [];
  if (rawSchema) {
    const sample = buildSampleFromSchemaOrJson(rawSchema);
    const formattedSample =
      sample !== null && sample !== undefined
        ? JSON.stringify(sample, null, 2)
        : rawSchema;
    lines.push('JSON đầu ra mong muốn:');
    lines.push('```json');
    lines.push(formattedSample);
    lines.push('```');
  }
  lines.push(
    'Yêu cầu định dạng đầu ra: Trả về toàn bộ nội dung trong codeblock (```json ... ```), không chú thích, mô tả gì thêm, nội dung chỉ chứa JSON.',
  );
  return lines.join('\n');
}

function appendJsonFormatInstructionToPrompt(prompt, outputMode, outputSchemaText) {
  const basePrompt = String(prompt ?? '');
  const suffix = buildScenarioJsonPromptSuffix(outputMode, outputSchemaText);
  if (!suffix) return basePrompt;
  const trimmed = basePrompt.trimEnd();
  return trimmed ? `${trimmed}\n\n${suffix}` : suffix;
}

module.exports = {
  parseJsonLenient,
  validateAgainstSchemaOrSample,
  getJsonValueByPath,
  isJsonSchemaDefinition,
  buildSampleFromSchemaOrJson,
  resolveScenarioOutputConfig,
  buildScenarioJsonPromptSuffix,
  appendJsonFormatInstructionToPrompt,
};
