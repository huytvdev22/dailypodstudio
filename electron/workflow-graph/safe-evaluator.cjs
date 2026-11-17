'use strict';

const vm = require('node:vm');

function deepCloneJsonSafe(value) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

function getByPath(root, dottedPath) {
  const pathParts = String(dottedPath || '')
    .trim()
    .split('.')
    .filter(Boolean);

  let current = root;
  for (const part of pathParts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, part)) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

/**
 * Nội suy chuỗi template kiểu {{path.to.value}} với dữ liệu từ flow scope.
 */
function renderTemplate(templateText, scope = {}) {
  const source = String(templateText ?? '');
  return source.replace(/\{\{\s*([a-zA-Z0-9_.$[\]-]+)\s*\}\}/g, (_match, expr) => {
    const resolved =
      getByPath(scope, expr) ??
      getByPath(scope.data, expr) ??
      getByPath(scope.vars, expr);

    if (resolved === undefined || resolved === null) {
      return '';
    }
    if (typeof resolved === 'object') {
      return JSON.stringify(resolved);
    }
    return String(resolved);
  });
}

/**
 * Đánh giá biểu thức JS thuần trong sandbox cô lập (không có process, require, fs, fetch).
 */
function evaluateExpression(expression, scope = {}, { timeoutMs = 100 } = {}) {
  const code = String(expression ?? '').trim();
  if (!code) {
    throw new Error('Biểu thức Evaluate / Condition không được để trống.');
  }

  const sandbox = Object.create(null);
  sandbox.data = deepCloneJsonSafe(scope.data ?? null);
  sandbox.input = deepCloneJsonSafe(scope.input ?? {});
  sandbox.vars = deepCloneJsonSafe(scope.vars ?? {});
  sandbox.item = deepCloneJsonSafe(scope.item ?? null);
  sandbox.index = Number.isInteger(scope.index) ? scope.index : null;
  sandbox.outputs = deepCloneJsonSafe(scope.outputs ?? {});
  sandbox.JSON = JSON;
  sandbox.Math = Math;
  sandbox.String = String;
  sandbox.Number = Number;
  sandbox.Boolean = Boolean;
  sandbox.Array = Array;
  sandbox.Object = Object;
  sandbox.RegExp = RegExp;

  const context = vm.createContext(sandbox, {
    codeGeneration: {
      strings: false,
      wasm: false,
    },
  });

  const script = new vm.Script(`"use strict";\n(${code})`, {
    filename: 'flow-expression.vm',
  });

  const result = script.runInContext(context, {
    timeout: Math.max(10, Math.min(1000, Number(timeoutMs) || 100)),
  });

  return deepCloneJsonSafe(result);
}

module.exports = {
  deepCloneJsonSafe,
  getByPath,
  renderTemplate,
  evaluateExpression,
};
