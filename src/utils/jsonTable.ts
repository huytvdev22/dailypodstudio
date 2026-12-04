export type JsonTableCellKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'object'
  | 'array';

export interface JsonTableCell {
  kind: JsonTableCellKind;
  displayText: string;
  copyText: string;
  rawValue: unknown;
}

export interface JsonTableRow {
  rowKey: string;
  cells: Record<string, JsonTableCell>;
}

export interface JsonTableModel {
  kind: 'object-array' | 'object' | 'primitive-array';
  columns: string[];
  rows: JsonTableRow[];
  totalRows: number;
  truncatedRows: number;
  truncatedColumns: number;
}

const MAX_TABLE_ROWS = 200;
const MAX_TABLE_COLUMNS = 30;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function formatTableCell(val: unknown): JsonTableCell {
  if (val === null || val === undefined) {
    return {
      kind: 'null',
      displayText: 'null',
      copyText: '',
      rawValue: val,
    };
  }
  if (typeof val === 'number') {
    return {
      kind: 'number',
      displayText: String(val),
      copyText: String(val),
      rawValue: val,
    };
  }
  if (typeof val === 'boolean') {
    return {
      kind: 'boolean',
      displayText: val ? 'true' : 'false',
      copyText: val ? 'true' : 'false',
      rawValue: val,
    };
  }
  if (Array.isArray(val)) {
    let jsonText = '';
    try {
      jsonText = JSON.stringify(val, null, 2);
    } catch {
      jsonText = String(val);
    }
    return {
      kind: 'array',
      displayText: `[${val.length} mục]`,
      copyText: jsonText,
      rawValue: val,
    };
  }
  if (typeof val === 'object') {
    let jsonText = '';
    try {
      jsonText = JSON.stringify(val, null, 2);
    } catch {
      jsonText = String(val);
    }
    const keys = Object.keys(val as Record<string, unknown>);
    return {
      kind: 'object',
      displayText: `{${keys.length} trường}`,
      copyText: jsonText,
      rawValue: val,
    };
  }
  const str = String(val);
  return {
    kind: 'string',
    displayText: str,
    copyText: str,
    rawValue: val,
  };
}

/**
 * Chuyển đổi JSON/Object/Array đã parse thành mô hình bảng (cột + hàng) để hiển thị dễ đọc.
 */
export function buildJsonTableModel(
  structured: unknown,
  searchQuery = '',
): JsonTableModel | null {
  if (structured === null || structured === undefined || typeof structured !== 'object') {
    return null;
  }

  const q = String(searchQuery || '').trim().toLowerCase();

  if (Array.isArray(structured)) {
    const hasObjectItem = structured.some((item) => isPlainObject(item));
    if (hasObjectItem) {
      const allKeys: string[] = [];
      const seenKeys = new Set<string>();
      for (const item of structured.slice(0, MAX_TABLE_ROWS)) {
        if (!isPlainObject(item)) continue;
        for (const key of Object.keys(item)) {
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            allKeys.push(key);
          }
        }
      }
      const visibleKeys = allKeys.slice(0, MAX_TABLE_COLUMNS);
      const truncatedColumns = Math.max(0, allKeys.length - visibleKeys.length);
      const columns = ['#', ...visibleKeys];

      const allRows: JsonTableRow[] = structured
        .slice(0, MAX_TABLE_ROWS)
        .map((item, idx) => {
          const cells: Record<string, JsonTableCell> = {
            '#': {
              kind: 'number',
              displayText: String(idx + 1),
              copyText: String(idx + 1),
              rawValue: idx + 1,
            },
          };
          if (isPlainObject(item)) {
            for (const key of visibleKeys) {
              cells[key] = Object.prototype.hasOwnProperty.call(item, key)
                ? formatTableCell(item[key])
                : { kind: 'null', displayText: '—', copyText: '', rawValue: undefined };
            }
          } else {
            for (const key of visibleKeys) {
              cells[key] = {
                kind: 'null',
                displayText: '—',
                copyText: '',
                rawValue: undefined,
              };
            }
          }
          return { rowKey: `row-${idx}`, cells };
        });

      const filteredRows = q
        ? allRows.filter((row) =>
            columns.some((col) => {
              const c = row.cells[col];
              return (
                col.toLowerCase().includes(q) ||
                c?.displayText.toLowerCase().includes(q) ||
                c?.copyText.toLowerCase().includes(q)
              );
            }),
          )
        : allRows;

      return {
        kind: 'object-array',
        columns,
        rows: filteredRows,
        totalRows: structured.length,
        truncatedRows: Math.max(0, structured.length - MAX_TABLE_ROWS),
        truncatedColumns,
      };
    }

    const columns = ['#', 'Giá trị'];
    const allRows: JsonTableRow[] = structured
      .slice(0, MAX_TABLE_ROWS)
      .map((item, idx) => ({
        rowKey: `arr-${idx}`,
        cells: {
          '#': {
            kind: 'number',
            displayText: String(idx + 1),
            copyText: String(idx + 1),
            rawValue: idx + 1,
          },
          'Giá trị': formatTableCell(item),
        },
      }));

    const filteredRows = q
      ? allRows.filter(
          (row) =>
            row.cells['#'].displayText.toLowerCase().includes(q) ||
            row.cells['Giá trị'].displayText.toLowerCase().includes(q) ||
            row.cells['Giá trị'].copyText.toLowerCase().includes(q),
        )
      : allRows;

    return {
      kind: 'primitive-array',
      columns,
      rows: filteredRows,
      totalRows: structured.length,
      truncatedRows: Math.max(0, structured.length - MAX_TABLE_ROWS),
      truncatedColumns: 0,
    };
  }

  const entries = Object.entries(structured as Record<string, unknown>);
  const columns = ['Trường', 'Giá trị'];
  const allRows: JsonTableRow[] = entries
    .slice(0, MAX_TABLE_ROWS)
    .map(([key, val]) => ({
      rowKey: `obj-${key}`,
      cells: {
        Trường: {
          kind: 'string',
          displayText: key,
          copyText: key,
          rawValue: key,
        },
        'Giá trị': formatTableCell(val),
      },
    }));

  const filteredRows = q
    ? allRows.filter(
        (row) =>
          row.cells.Trường.displayText.toLowerCase().includes(q) ||
          row.cells['Giá trị'].displayText.toLowerCase().includes(q) ||
          row.cells['Giá trị'].copyText.toLowerCase().includes(q),
      )
    : allRows;

  return {
    kind: 'object',
    columns,
    rows: filteredRows,
    totalRows: entries.length,
    truncatedRows: Math.max(0, entries.length - MAX_TABLE_ROWS),
    truncatedColumns: 0,
  };
}
