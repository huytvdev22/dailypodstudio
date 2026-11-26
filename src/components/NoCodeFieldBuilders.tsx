import React, { useCallback, useMemo, useState } from 'react';
import { Code2, Play, Plus, Sparkles, Table2, Trash2 } from 'lucide-react';
import { CodeEditorField } from './CodeEditorField';
import { DataTreeViewer } from './DataTreeViewer';
import type { CodePresetItem } from '../utils/codeSyntax';
import { evaluateSyntaxDryRun } from '../utils/codeSyntax';
import {
  buildConditionExpressionFromVisual,
  buildEvaluateExpressionFromVisual,
  buildJsonSchemaFromSimpleFields,
  extractObjectKeysFromSample,
  parseEvaluateVisualFromExpression,
  parseSimpleSchemaFields,
  type ConditionVisualConfig,
  type ConditionVisualOp,
  type EvaluateVisualConfig,
  type EvaluateVisualOp,
  type SchemaFieldKind,
  type SimpleSchemaField,
} from '../utils/noCodeBuilders';
import styles from './NoCodeFieldBuilders.module.css';

// ============================================================================
// 1. SCENARIO SCHEMA BUILDER (BẢNG TRƯỜNG ĐƠN GIẢN <-> JSON SCHEMA)
// ============================================================================

export interface ScenarioSchemaBuilderProps {
  value: string;
  onChange: (nextValue: string) => void;
  presets: CodePresetItem[];
  externalError?: string | null;
}

export const ScenarioSchemaBuilder: React.FC<ScenarioSchemaBuilderProps> = ({
  value,
  onChange,
  presets,
  externalError = null,
}) => {
  const parsedSimple = useMemo(() => parseSimpleSchemaFields(value), [value]);
  const [tab, setTab] = useState<'simple' | 'code'>(() =>
    parsedSimple === null ? 'code' : 'simple',
  );
  const [localFields, setLocalFields] = useState<SimpleSchemaField[]>(() =>
    parsedSimple && parsedSimple.length > 0 ? parsedSimple : [],
  );

  const fieldsToRender = parsedSimple !== null ? parsedSimple : localFields;

  const commitFields = useCallback(
    (nextFields: SimpleSchemaField[]) => {
      setLocalFields(nextFields);
      onChange(buildJsonSchemaFromSimpleFields(nextFields));
    },
    [onChange],
  );

  const handleSwitchTab = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const m = event.currentTarget.dataset.tab;
      if (m === 'simple' || m === 'code') {
        if (m === 'simple' && parsedSimple !== null) {
          setLocalFields(parsedSimple);
        }
        setTab(m);
      }
    },
    [parsedSimple],
  );

  const handleAddField = useCallback(() => {
    const nextIdx = fieldsToRender.length + 1;
    commitFields([
      ...fieldsToRender,
      { key: `field_${nextIdx}`, kind: 'string' },
    ]);
  }, [commitFields, fieldsToRender]);

  const handleFieldKeyChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      const next = fieldsToRender.map((item, i) =>
        i === idx ? { ...item, key: event.target.value } : item,
      );
      commitFields(next);
    },
    [commitFields, fieldsToRender],
  );

  const handleFieldKindChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      const kind = event.target.value as SchemaFieldKind;
      const next = fieldsToRender.map((item, i) =>
        i === idx ? { ...item, kind } : item,
      );
      commitFields(next);
    },
    [commitFields, fieldsToRender],
  );

  const handleRemoveField = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const idx = Number(event.currentTarget.dataset.index);
      commitFields(fieldsToRender.filter((_, i) => i !== idx));
    },
    [commitFields, fieldsToRender],
  );

  const handlePreset3Prompts = useCallback(() => {
    setTab('simple');
    commitFields([
      { key: 'prompt_1', kind: 'string' },
      { key: 'prompt_2', kind: 'string' },
      { key: 'prompt_3', kind: 'string' },
    ]);
  }, [commitFields]);

  const handlePresetPromptsArray = useCallback(() => {
    setTab('simple');
    commitFields([{ key: 'prompts', kind: 'array-string' }]);
  }, [commitFields]);

  return (
    <div className={styles.builderRoot}>
      <div className={styles.modeHeader}>
        <div className={styles.modeTabs}>
          <button
            type="button"
            data-tab="simple"
            onClick={handleSwitchTab}
            className={`${styles.modeTabBtn} ${
              tab === 'simple' ? styles.modeTabBtnActive : ''
            }`}
          >
            <Table2 size={11} />
            <span>Bảng trường (Dễ)</span>
          </button>
          <button
            type="button"
            data-tab="code"
            onClick={handleSwitchTab}
            className={`${styles.modeTabBtn} ${
              tab === 'code' ? styles.modeTabBtnActive : ''
            }`}
          >
            <Code2 size={11} />
            <span>JSON Code</span>
          </button>
        </div>

        <div className={styles.presetRow}>
          <button
            type="button"
            className={styles.presetBtn}
            onClick={handlePreset3Prompts}
          >
            <Sparkles size={10} />
            <span>+ 3 Prompt ảnh</span>
          </button>
          <button
            type="button"
            className={styles.presetBtn}
            onClick={handlePresetPromptsArray}
          >
            <span>+ Mảng prompts[]</span>
          </button>
        </div>
      </div>

      {tab === 'simple' && parsedSimple !== null ? (
        <div className={styles.visualCard}>
          {fieldsToRender.length === 0 ? (
            <div className={styles.helperText}>
              Chưa khai báo thuộc tính nào. Bấm &ldquo;+ Thêm trường&rdquo; hoặc
              chọn mẫu nhanh ở trên để AI trả về đúng cấu trúc mong muốn.
            </div>
          ) : (
            <div className={styles.fieldList}>
              {fieldsToRender.map((field, idx) => (
                <div key={`schema-row-${idx}`} className={styles.schemaRow}>
                  <input
                    type="text"
                    className={styles.schemaKeyInput}
                    data-index={idx}
                    value={field.key}
                    onChange={handleFieldKeyChange}
                    placeholder="Tên thuộc tính (vd: prompt_1)"
                  />
                  <select
                    className={styles.schemaTypeSelect}
                    data-index={idx}
                    value={field.kind}
                    onChange={handleFieldKindChange}
                  >
                    <option value="string">Văn bản</option>
                    <option value="array-string">Danh sách chữ</option>
                    <option value="number">Số</option>
                    <option value="boolean">Đúng / Sai</option>
                  </select>
                  <button
                    type="button"
                    className={styles.removeRowBtn}
                    data-index={idx}
                    onClick={handleRemoveField}
                    title="Xóa thuộc tính"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            className={styles.addRowBtn}
            onClick={handleAddField}
          >
            <Plus size={12} />
            <span>Thêm thuộc tính JSON</span>
          </button>
        </div>
      ) : (
        <CodeEditorField
          mode="json"
          value={value}
          onChange={onChange}
          presets={presets}
          externalError={externalError}
          placeholder={'{\n  "prompt_1": "",\n  "prompt_2": "",\n  "prompt_3": ""\n}'}
        />
      )}
    </div>
  );
};

// ============================================================================
// 2. EVALUATE VISUAL BUILDER (NO-CODE <-> JS SANDBOX)
// ============================================================================

export interface EvaluateVisualBuilderProps {
  value: string;
  onChange: (nextValue: string) => void;
  sampleData?: unknown;
  flowVariables: Array<{ name: string; preview?: string }>;
  presets: CodePresetItem[];
}

export const EvaluateVisualBuilder: React.FC<EvaluateVisualBuilderProps> = ({
  value,
  onChange,
  sampleData,
  flowVariables,
  presets,
}) => {
  const parsedVisual = useMemo(
    () => parseEvaluateVisualFromExpression(value),
    [value],
  );
  const sampleKeys = useMemo(
    () => extractObjectKeysFromSample(sampleData),
    [sampleData],
  );

  const [tab, setTab] = useState<'simple' | 'code'>(() =>
    parsedVisual ? 'simple' : 'code',
  );
  const [manualFieldInput, setManualFieldInput] = useState('');
  const [previewVal, setPreviewVal] = useState<unknown>(undefined);
  const [showPreview, setShowPreview] = useState(false);

  const activeConfig: EvaluateVisualConfig = useMemo(() => {
    if (parsedVisual) return parsedVisual;
    return {
      op: 'pick-array',
      fields: sampleKeys.slice(0, 3),
      singleField: sampleKeys[0] || '',
      delimiter: 'newline',
    };
  }, [parsedVisual, sampleKeys]);

  const applyConfig = useCallback(
    (nextCfg: EvaluateVisualConfig) => {
      onChange(buildEvaluateExpressionFromVisual(nextCfg));
    },
    [onChange],
  );

  const handleSwitchTab = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const m = event.currentTarget.dataset.tab;
      if (m === 'simple' || m === 'code') {
        setTab(m);
      }
    },
    [],
  );

  const handleOpChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const op = event.target.value as EvaluateVisualOp;
      const defaultFields =
        activeConfig.fields.length > 0
          ? activeConfig.fields
          : sampleKeys.slice(0, 3);
      applyConfig({
        ...activeConfig,
        op,
        fields: defaultFields,
        singleField: activeConfig.singleField || sampleKeys[0] || '',
      });
    },
    [activeConfig, applyConfig, sampleKeys],
  );

  const handleTogglePickField = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const key = event.currentTarget.dataset.fieldKey || '';
      if (!key) return;
      const checked = event.target.checked;
      const nextFields = checked
        ? Array.from(new Set([...activeConfig.fields, key]))
        : activeConfig.fields.filter((f) => f !== key);
      applyConfig({ ...activeConfig, op: 'pick-array', fields: nextFields });
    },
    [activeConfig, applyConfig],
  );

  const handleManualFieldInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setManualFieldInput(event.target.value);
    },
    [],
  );

  const handleAddManualField = useCallback(() => {
    const clean = manualFieldInput.trim();
    if (!clean) return;
    const nextFields = Array.from(new Set([...activeConfig.fields, clean]));
    applyConfig({ ...activeConfig, op: 'pick-array', fields: nextFields });
    setManualFieldInput('');
  }, [activeConfig, applyConfig, manualFieldInput]);

  const handleSingleFieldChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      applyConfig({
        ...activeConfig,
        op: 'pick-field',
        singleField: event.target.value,
      });
    },
    [activeConfig, applyConfig],
  );

  const handleDelimiterChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const delimiter = event.target.value as 'newline' | 'comma' | 'semicolon';
      applyConfig({ ...activeConfig, delimiter });
    },
    [activeConfig, applyConfig],
  );

  const handleTestVisual = useCallback(() => {
    const res = evaluateSyntaxDryRun(value, 'js-expression', {
      data: sampleData,
      vars: Object.fromEntries(
        flowVariables.map((v) => [v.name, v.preview ?? '']),
      ),
      item: Array.isArray(sampleData) ? sampleData[0] : sampleData,
      index: 0,
    });
    if (res.ok) {
      setPreviewVal(res.value);
      setShowPreview(true);
    } else {
      setPreviewVal({ error: res.error });
      setShowPreview(true);
    }
  }, [flowVariables, sampleData, value]);

  const allCandidateFields = useMemo(
    () => Array.from(new Set([...sampleKeys, ...activeConfig.fields])),
    [activeConfig.fields, sampleKeys],
  );

  return (
    <div className={styles.builderRoot}>
      <div className={styles.modeHeader}>
        <div className={styles.modeTabs}>
          <button
            type="button"
            data-tab="simple"
            onClick={handleSwitchTab}
            className={`${styles.modeTabBtn} ${
              tab === 'simple' ? styles.modeTabBtnActive : ''
            }`}
          >
            <Sparkles size={11} />
            <span>Đơn giản (Không code)</span>
          </button>
          <button
            type="button"
            data-tab="code"
            onClick={handleSwitchTab}
            className={`${styles.modeTabBtn} ${
              tab === 'code' ? styles.modeTabBtnActive : ''
            }`}
          >
            <Code2 size={11} />
            <span>Nâng cao (JS)</span>
          </button>
        </div>

        {tab === 'simple' && sampleData !== undefined && (
          <button
            type="button"
            className={styles.previewBtn}
            onClick={handleTestVisual}
          >
            <Play size={10} />
            <span>Thử dữ liệu mẫu</span>
          </button>
        )}
      </div>

      {tab === 'simple' && parsedVisual ? (
        <div className={styles.visualCard}>
          <div className={styles.subLabel}>Kiểu xử lý dữ liệu</div>
          <select
            className={styles.controlFull}
            value={activeConfig.op}
            onChange={handleOpChange}
          >
            <option value="pick-array">
              Gom nhiều trường JSON thành Danh sách (cho ForEach)
            </option>
            <option value="pick-field">Lấy 1 trường con từ JSON</option>
            <option value="split-text">Tách chữ thành Danh sách</option>
            <option value="join-list">Gộp Danh sách thành 1 đoạn chữ</option>
          </select>

          {activeConfig.op === 'pick-array' && (
            <>
              <div className={styles.subLabel}>
                Chọn các trường cần gom thành danh sách:
              </div>
              {allCandidateFields.length > 0 && (
                <div className={styles.checkboxGrid}>
                  {allCandidateFields.map((fieldKey) => {
                    const checked = activeConfig.fields.includes(fieldKey);
                    return (
                      <label key={fieldKey} className={styles.checkboxPill}>
                        <span className={styles.checkboxLeft}>
                          <input
                            type="checkbox"
                            data-field-key={fieldKey}
                            checked={checked}
                            onChange={handleTogglePickField}
                          />
                          <span className={styles.checkboxMono}>{fieldKey}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className={styles.manualFieldRow}>
                <input
                  type="text"
                  className={styles.schemaKeyInput}
                  value={manualFieldInput}
                  onChange={handleManualFieldInputChange}
                  placeholder="Hoặc gõ tên trường (vd: prompt_1)..."
                />
                <button
                  type="button"
                  className={styles.manualAddBtn}
                  onClick={handleAddManualField}
                >
                  + Chọn
                </button>
              </div>
              <span className={styles.helperText}>
                Nối output `result` vào cổng `items` của ForEach để tạo ảnh
                hoặc đọc giọng song song.
              </span>
            </>
          )}

          {activeConfig.op === 'pick-field' && (
            <>
              <div className={styles.subLabel}>Tên trường cần lấy</div>
              {sampleKeys.length > 0 ? (
                <select
                  className={styles.controlFull}
                  value={activeConfig.singleField}
                  onChange={handleSingleFieldChange}
                >
                  <option value="">-- Chọn trường --</option>
                  {sampleKeys.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className={styles.schemaKeyInput}
                  value={activeConfig.singleField}
                  onChange={handleSingleFieldChange}
                  placeholder="Ví dụ: prompts"
                />
              )}
            </>
          )}

          {(activeConfig.op === 'split-text' ||
            activeConfig.op === 'join-list') && (
            <>
              <div className={styles.subLabel}>
                {activeConfig.op === 'split-text'
                  ? 'Tách theo ký tự'
                  : 'Ghép bằng ký tự'}
              </div>
              <select
                className={styles.controlFull}
                value={activeConfig.delimiter}
                onChange={handleDelimiterChange}
              >
                <option value="newline">Xuống dòng (Enter)</option>
                <option value="comma">Dấu phẩy (,)</option>
                <option value="semicolon">Dấu chấm phẩy (;)</option>
              </select>
            </>
          )}

          {showPreview && (
            <div className={styles.previewBox}>
              <div className={styles.previewHeader}>
                <span>Kết quả đầu ra mẫu:</span>
                <button
                  type="button"
                  className={styles.manualAddBtn}
                  onClick={handleTestVisual}
                >
                  Chạy lại
                </button>
              </div>
              <DataTreeViewer data={previewVal} compact maxHeight={150} />
            </div>
          )}
        </div>
      ) : (
        <>
          {tab === 'simple' && !parsedVisual && (
            <div className={styles.helperText}>
              Biểu thức hiện tại là code JS tùy biến nên đang mở ở chế độ Nâng
              cao để không làm mất code của bạn.
            </div>
          )}
          <CodeEditorField
            mode="js-expression"
            value={value}
            onChange={onChange}
            allowEmpty={false}
            sampleData={sampleData}
            flowVariables={flowVariables}
            presets={presets}
            placeholder="Ví dụ: [data.prompt_1, data.prompt_2]"
          />
        </>
      )}
    </div>
  );
};

// ============================================================================
// 3. CONDITION VISUAL BUILDER (NO-CODE RULE <-> JS EXPRESSION)
// ============================================================================

export interface ConditionVisualBuilderProps {
  value: string;
  onChange: (nextValue: string) => void;
  sampleData?: unknown;
  flowVariables: Array<{ name: string; preview?: string }>;
  presets: CodePresetItem[];
}

export const ConditionVisualBuilder: React.FC<ConditionVisualBuilderProps> = ({
  value,
  onChange,
  sampleData,
  flowVariables,
  presets,
}) => {
  const sampleKeys = useMemo(
    () => extractObjectKeysFromSample(sampleData),
    [sampleData],
  );
  const [tab, setTab] = useState<'simple' | 'code'>(() =>
    !value || value === 'Boolean(data)' ? 'simple' : 'code',
  );
  const [rule, setRule] = useState<ConditionVisualConfig>({
    target: 'data',
    op: 'non-empty',
    compareValue: '',
  });

  const targetOptions = useMemo(() => {
    const opts = [{ value: 'data', label: 'Dữ liệu đầu vào (data)' }];
    for (const key of sampleKeys) {
      const safeTarget = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)
        ? `data.${key}`
        : `data[${JSON.stringify(key)}]`;
      opts.push({ value: safeTarget, label: `Trường "${key}"` });
    }
    for (const fv of flowVariables) {
      if (fv.name) {
        opts.push({ value: `vars.${fv.name}`, label: `Biến ${fv.name}` });
      }
    }
    return opts;
  }, [flowVariables, sampleKeys]);

  const applyRule = useCallback(
    (nextRule: ConditionVisualConfig) => {
      setRule(nextRule);
      onChange(buildConditionExpressionFromVisual(nextRule));
    },
    [onChange],
  );

  const handleSwitchTab = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const m = event.currentTarget.dataset.tab;
      if (m === 'simple' || m === 'code') {
        setTab(m);
      }
    },
    [],
  );

  const handleTargetChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      applyRule({ ...rule, target: event.target.value });
    },
    [applyRule, rule],
  );

  const handleOpChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      applyRule({ ...rule, op: event.target.value as ConditionVisualOp });
    },
    [applyRule, rule],
  );

  const handleCompareValueChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      applyRule({ ...rule, compareValue: event.target.value });
    },
    [applyRule, rule],
  );

  const needsCompareValue =
    rule.op === 'equals' ||
    rule.op === 'not-equals' ||
    rule.op === 'contains' ||
    rule.op === 'array-gt' ||
    rule.op === 'number-gt' ||
    rule.op === 'number-lt';

  return (
    <div className={styles.builderRoot}>
      <div className={styles.modeHeader}>
        <div className={styles.modeTabs}>
          <button
            type="button"
            data-tab="simple"
            onClick={handleSwitchTab}
            className={`${styles.modeTabBtn} ${
              tab === 'simple' ? styles.modeTabBtnActive : ''
            }`}
          >
            <Sparkles size={11} />
            <span>Đơn giản (Không code)</span>
          </button>
          <button
            type="button"
            data-tab="code"
            onClick={handleSwitchTab}
            className={`${styles.modeTabBtn} ${
              tab === 'code' ? styles.modeTabBtnActive : ''
            }`}
          >
            <Code2 size={11} />
            <span>Nâng cao (JS)</span>
          </button>
        </div>
      </div>

      {tab === 'simple' ? (
        <div className={styles.visualCard}>
          <div className={styles.subLabel}>Nếu giá trị của</div>
          <select
            className={styles.controlFull}
            value={rule.target}
            onChange={handleTargetChange}
          >
            {targetOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className={styles.subLabel}>Thỏa điều kiện</div>
          <select
            className={styles.controlFull}
            value={rule.op}
            onChange={handleOpChange}
          >
            <option value="non-empty">Có dữ liệu (Không rỗng)</option>
            <option value="empty">Bị rỗng / Trống</option>
            <option value="equals">Bằng chính xác</option>
            <option value="not-equals">Khác với</option>
            <option value="contains">Có chứa chữ</option>
            <option value="array-gt">Số phần tử nhiều hơn (&gt;)</option>
            <option value="number-gt">Lớn hơn (&gt;)</option>
            <option value="number-lt">Nhỏ hơn (&lt;)</option>
            <option value="is-true">Là Đúng (True)</option>
          </select>

          {needsCompareValue && (
            <>
              <div className={styles.subLabel}>Giá trị so sánh</div>
              <input
                type="text"
                className={styles.schemaKeyInput}
                value={rule.compareValue}
                onChange={handleCompareValueChange}
                placeholder="Nhập chữ hoặc số để so sánh..."
              />
            </>
          )}

          <span className={styles.helperText}>
            Đúng → chạy nhánh <strong>true</strong> · Sai → chạy nhánh{' '}
            <strong>false</strong>.
          </span>
        </div>
      ) : (
        <CodeEditorField
          mode="js-expression"
          value={value}
          onChange={onChange}
          allowEmpty={false}
          sampleData={sampleData}
          flowVariables={flowVariables}
          presets={presets}
          placeholder="Ví dụ: Array.isArray(data) && data.length > 0"
        />
      )}
    </div>
  );
};
