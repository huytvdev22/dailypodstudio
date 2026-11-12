import {
  NumberFieldEntry,
  SelectEntry,
  TextAreaEntry,
  TextFieldEntry,
  isNumberFieldEntryEdited,
  isSelectEntryEdited,
  isTextAreaEntryEdited,
  isTextFieldEntryEdited,
} from '@bpmn-io/properties-panel';
import type {
  DesignerScenarioSummary,
} from '../types';

interface BpmnElement {
  id: string;
  type: string;
  source?: BpmnElement;
  target?: BpmnElement;
  businessObject: Record<string, unknown> & {
    $type?: string;
    id?: string;
    name?: string;
    taskType?: string;
    scenarioId?: string;
    scenarioName?: string;
    scenarioContentHash?: string;
    executionMode?: string;
    startAt?: number;
    inputMappings?: string;
    outputMappings?: string;
    executionSettings?: string;
    default?: unknown;
    sourceRef?: {
      id?: string;
      $type?: string;
      default?: unknown;
    };
    conditionExpression?: {
      $type?: string;
      body?: string;
    };
  };
}

interface BpmnFactory {
  create: (type: string, attrs?: Record<string, unknown>) => any;
}

interface ElementRegistry {
  get: (id: string) => BpmnElement | undefined;
}

interface ModelingService {
  updateProperties: (
    element: BpmnElement,
    properties: Record<string, unknown>,
  ) => void;
}

interface PropertiesPanelService {
  registerProvider: (
    priority: number,
    provider: {
      getGroups: (
        element: BpmnElement,
      ) => (
        groups: PropertiesGroup[],
      ) => PropertiesGroup[];
    },
  ) => void;
}

interface PropertiesGroup {
  id: string;
  label: string;
  entries: PropertiesEntry[];
}

interface PropertiesEntry {
  id: string;
  element: BpmnElement;
  component: unknown;
  isEdited?: unknown;
  debounce?: (fn: any) => any;
  getValue?: () => string | number;
  setValue?: (value: string | number) => void;
  getOptions?: () => Array<{
    label: string;
    value: string;
  }>;
  label?: string;
  description?: string;
  placeholder?: string;
  rows?: number;
  monospace?: boolean;
  min?: string;
  disabled?: boolean;
  validate?: (value: string) => string | undefined;
}

export interface DailyPodcastPropertiesProviderOptions {
  taskTypes: string[];
  scenarios: DesignerScenarioSummary[];
  onScenarioSelected?: (
    scenario: DesignerScenarioSummary | null,
  ) => void;
}

function isServiceTask(element: BpmnElement) {
  return (
    element?.businessObject?.$type ===
    'bpmn:ServiceTask'
  );
}

function isUserTask(element: BpmnElement) {
  return (
    element?.businessObject?.$type ===
    'bpmn:UserTask' ||
    element?.type === 'bpmn:UserTask'
  );
}

function validateJson(value: string): string | undefined {
  const trimmed = String(value || '').trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return 'Giá trị phải là JSON object (ví dụ: { ... })';
    }
    return undefined;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return `Cú pháp JSON không hợp lệ: ${message}`;
  }
}

function isSequenceFlow(element: BpmnElement) {
  return (
    element?.businessObject?.$type ===
    'bpmn:SequenceFlow' ||
    element?.type === 'bpmn:SequenceFlow'
  );
}

function isExclusiveGateway(element?: BpmnElement | null) {
  return (
    element?.businessObject?.$type ===
    'bpmn:ExclusiveGateway' ||
    element?.type === 'bpmn:ExclusiveGateway'
  );
}

function createSafeDebounce(debounceInput?: unknown): (fn: any) => any {
  if (typeof debounceInput === 'function') {
    return debounceInput as (fn: any) => any;
  }
  return function fallbackDebounce<T extends (...args: any[]) => any>(fn: T): T {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const debounced = function (this: any, ...args: any[]) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), 300);
    } as any;
    debounced.cancel = () => {
      if (timer) clearTimeout(timer);
    };
    debounced.flush = () => {};
    return debounced;
  };
}

function textEntry(
  id: string,
  label: string,
  element: BpmnElement,
  modeling: ModelingService,
  property: string,
  debounce: (fn: any) => any,
  options: {
    description?: string;
    disabled?: boolean;
    getValue?: () => string;
    setValue?: (value: string) => void;
  } = {},
): PropertiesEntry {
  return {
    id,
    label,
    description: options.description,
    disabled: options.disabled,
    debounce,
    element,
    component: TextFieldEntry,
    isEdited: isTextFieldEntryEdited,
    getValue: options.getValue || (() =>
      String(
        element.businessObject[property] || '',
      )),
    setValue: (value) => {
      if (options.disabled) return;
      const normalized = String(value || '').trim();
      if (options.setValue) {
        options.setValue(normalized);
      } else {
        modeling.updateProperties(element, {
          [property]: normalized || undefined,
        });
      }
    },
  };
}

function selectEntry(
  id: string,
  label: string,
  element: BpmnElement,
  modeling: ModelingService,
  property: string,
  choices: Array<{
    label: string;
    value: string;
  }>,
  options: {
    getValue?: () => string;
    setValue?: (value: string) => void;
    onChanged?: (value: string) => void;
  } = {},
): PropertiesEntry {
  return {
    id,
    label,
    element,
    component: SelectEntry,
    isEdited: isSelectEntryEdited,
    getValue: options.getValue || (() =>
      String(
        element.businessObject[property] || '',
      )),
    setValue: (value) => {
      const normalized = String(value || '').trim();
      if (options.setValue) {
        options.setValue(normalized);
      } else {
        modeling.updateProperties(element, {
          [property]: normalized || undefined,
        });
      }
      options.onChanged?.(normalized);
    },
    getOptions: () => choices,
  };
}

function numberEntry(
  id: string,
  label: string,
  element: BpmnElement,
  modeling: ModelingService,
  property: string,
  description: string,
  debounce: (fn: any) => any,
): PropertiesEntry {
  return {
    id,
    label,
    description,
    min: '0',
    debounce,
    element,
    component: NumberFieldEntry,
    isEdited: isNumberFieldEntryEdited,
    getValue: () =>
      Number(element.businessObject[property]) || 0,
    setValue: (value) => {
      const normalized = Math.max(
        0,
        Number(value) || 0,
      );
      modeling.updateProperties(element, {
        [property]: normalized,
      });
    },
  };
}

function textAreaEntry(
  id: string,
  label: string,
  element: BpmnElement,
  modeling: ModelingService,
  property: string,
  debounce: (fn: any) => any,
  options: {
    description?: string;
    placeholder?: string;
    rows?: number;
    monospace?: boolean;
    disabled?: boolean;
    validate?: (value: string) => string | undefined;
    getValue?: () => string;
    setValue?: (value: string) => void;
  } = {},
): PropertiesEntry {
  return {
    id,
    label,
    description: options.description,
    placeholder: options.placeholder,
    rows: options.rows || 4,
    monospace: options.monospace ?? true,
    disabled: options.disabled,
    debounce,
    element,
    component: TextAreaEntry,
    isEdited: isTextAreaEntryEdited,
    validate: options.validate,
    getValue:
      options.getValue ||
      (() => String(element.businessObject[property] || '')),
    setValue: (value) => {
      if (options.disabled) return;
      const normalized = String(value || '').trim();
      if (options.setValue) {
        options.setValue(normalized);
      } else {
        modeling.updateProperties(element, {
          [property]: normalized || undefined,
        });
      }
    },
  };
}

export class DailyPodcastPropertiesProvider {
  static readonly $inject = [
    'propertiesPanel',
    'modeling',
    'injector',
    'config.dailyPodcastPropertiesProvider',
  ];

  private readonly modeling: ModelingService;

  private readonly bpmnFactory?: BpmnFactory;

  private readonly elementRegistry?: ElementRegistry;

  private readonly debounce: (fn: any) => any;

  private readonly options: DailyPodcastPropertiesProviderOptions;

  constructor(
    propertiesPanel: PropertiesPanelService,
    modeling: ModelingService,
    injector: { get: (name: string, strict?: boolean) => any },
    config?: Partial<DailyPodcastPropertiesProviderOptions>,
  ) {
    this.modeling = modeling;
    this.bpmnFactory = injector?.get('bpmnFactory', false);
    this.elementRegistry = injector?.get('elementRegistry', false);
    this.debounce = createSafeDebounce(injector?.get('debounceInput', false));
    this.options = {
      taskTypes: config?.taskTypes || [],
      scenarios: config?.scenarios || [],
      onScenarioSelected: config?.onScenarioSelected,
    };
    propertiesPanel.registerProvider(800, this);
  }

  setOptions(
    nextOptions: Partial<DailyPodcastPropertiesProviderOptions>,
  ) {
    if (nextOptions.taskTypes) {
      this.options.taskTypes = nextOptions.taskTypes;
    }
    if (nextOptions.scenarios) {
      this.options.scenarios = nextOptions.scenarios;
    }
    if (nextOptions.onScenarioSelected !== undefined) {
      this.options.onScenarioSelected =
        nextOptions.onScenarioSelected;
    }
  }

  private getSequenceFlowGroups(
    element: BpmnElement,
    groups: PropertiesGroup[],
  ): PropertiesGroup[] {
    const source =
      element.source ||
      (element.businessObject?.sourceRef?.id && this.elementRegistry
        ? this.elementRegistry.get(
            element.businessObject.sourceRef.id,
          )
        : null);

    if (!source || !isExclusiveGateway(source)) {
      return groups;
    }

    const getIsDefault = () => {
      const currentSource =
        element.source ||
        (element.businessObject?.sourceRef?.id && this.elementRegistry
          ? this.elementRegistry.get(
              element.businessObject.sourceRef.id,
            )
          : null);
      const gatewayBo = (currentSource?.businessObject ||
        currentSource) as
        | (Record<string, unknown> & {
            id?: string;
            default?: { id?: string } | string;
          })
        | undefined;
      if (!gatewayBo) return false;
      return (
        gatewayBo.default === element.businessObject ||
        (gatewayBo.default &&
          typeof gatewayBo.default === 'object' &&
          gatewayBo.default.id === element.id) ||
        gatewayBo.default === element.id
      );
    };

    const isDefault = getIsDefault();

    const conditionEntries: PropertiesEntry[] = [
      selectEntry(
        'dps-flow-type',
        'Loại Sequence Flow',
        element,
        this.modeling,
        'flowType',
        [
          {
            label: 'Conditional Branch (Rẽ nhánh có điều kiện)',
            value: 'conditional',
          },
          {
            label: 'Default Flow (Nhánh mặc định)',
            value: 'default',
          },
        ],
        {
          getValue: () =>
            getIsDefault() ? 'default' : 'conditional',
          setValue: (nextFlowType) => {
            const currentSource =
              element.source ||
              (element.businessObject?.sourceRef?.id &&
              this.elementRegistry
                ? this.elementRegistry.get(
                    element.businessObject.sourceRef.id,
                  )
                : null);
            if (!currentSource) return;

            if (nextFlowType === 'default') {
              this.modeling.updateProperties(currentSource, {
                default: element.businessObject,
              });
              this.modeling.updateProperties(element, {
                conditionExpression: undefined,
              });
            } else {
              if (getIsDefault()) {
                this.modeling.updateProperties(currentSource, {
                  default: undefined,
                });
              }
            }
          },
        },
      ),
    ];

    if (!isDefault) {
      conditionEntries.push(
        textEntry(
          'dps-condition-variable',
          'Boolean Variable',
          element,
          this.modeling,
          'conditionVariable',
          this.debounce,
          {
            description:
              'Tên biến boolean (ví dụ: reviewApproved). Tự động lưu thành ${environment.variables.<tên_biến>}. Không hỗ trợ JavaScript tùy ý.',
            getValue: () => {
              const body = String(
                element.businessObject?.conditionExpression
                  ?.body || '',
              );
              const match = body.match(
                /^\$\{environment\.variables\.([a-zA-Z_][a-zA-Z0-9_]*)\}$/,
              );
              return match ? match[1] : body;
            },
            setValue: (value) => {
              const raw = String(value || '').trim();
              if (!raw) {
                this.modeling.updateProperties(element, {
                  conditionExpression: undefined,
                });
                return;
              }

              const match = raw.match(
                /^\$\{environment\.variables\.([a-zA-Z_][a-zA-Z0-9_]*)\}$/,
              );
              const varName = match ? match[1] : raw;

              if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(varName)) {
                return;
              }

              if (this.bpmnFactory) {
                const formalExpression =
                  this.bpmnFactory.create(
                    'bpmn:FormalExpression',
                    {
                      body: `\${environment.variables.${varName}}`,
                    },
                  );

                this.modeling.updateProperties(element, {
                  conditionExpression: formalExpression,
                });
              }
            },
          },
        ),
      );
    }

    return [
      ...groups,
      {
        id: 'dps-condition',
        label: 'Condition & Branching',
        entries: conditionEntries,
      },
    ];
  }

  getGroups(element: BpmnElement) {
    return (groups: PropertiesGroup[]) => {
      try {
        if (isSequenceFlow(element)) {
          return this.getSequenceFlowGroups(element, groups);
        }

        if (isUserTask(element)) {
          return [
            ...groups,
            {
              id: 'dps-user-task-mapping',
              label: 'Decision & Output Mapping',
              entries: [
                textAreaEntry(
                  'dps-user-output-mappings',
                  'Output Mappings (JSON)',
                  element,
                  this.modeling,
                  'outputMappings',
                  this.debounce,
                  {
                    rows: 3,
                    monospace: true,
                    placeholder:
                      '{\n  "reviewApproved": "decision == \'approve\'"\n}',
                    description:
                      'Ánh xạ quyết định duyệt hoặc ghi chú vào Process Variables.',
                    validate: validateJson,
                  },
                ),
              ],
            },
          ];
        }

        if (!isServiceTask(element)) return groups;

        const scenarios = this.options.scenarios || [];
        const taskTypes = this.options.taskTypes || [];
        const taskType = String(
          element.businessObject.taskType || '',
        );
        const scenarioId = String(
          element.businessObject.scenarioId || '',
        );
        const selectedScenario =
          scenarios.find(
            (scenario) => scenario.id === scenarioId,
          ) || null;
        const executionEntries: PropertiesEntry[] = [
          selectEntry(
            'dps-task-type',
            'Task Executor Type',
            element,
            this.modeling,
            'taskType',
            [
              {
                label: 'Chọn Task Executor Type',
                value: '',
              },
              ...taskTypes.map(
                (registeredTaskType) => ({
                  label: registeredTaskType,
                  value: registeredTaskType,
                }),
              ),
            ],
            {
              onChanged: (nextTaskType) => {
                if (nextTaskType !== 'scenario.execute') {
                  this.modeling.updateProperties(element, {
                    scenarioId: undefined,
                    scenarioName: undefined,
                    scenarioContentHash: undefined,
                    executionMode: undefined,
                    startAt: undefined,
                  });
                  this.options.onScenarioSelected?.(null);
                }
              },
            },
          ),
        ];

        const nextGroups: PropertiesGroup[] = [
          ...groups,
          {
            id: 'dps-execution',
            label: 'DailyPodStudio Execution',
            entries: executionEntries,
          },
        ];

        const mappingEntries: PropertiesEntry[] = [
          textAreaEntry(
            'dps-input-mappings',
            'Input Mappings (JSON)',
            element,
            this.modeling,
            'inputMappings',
            this.debounce,
            {
              rows: 4,
              monospace: true,
              placeholder:
                '{\n  "targetField": {\n    "source": "previous-task-output",\n    "path": "Task_1.outputField"\n  }\n}',
              description:
                'Ánh xạ đầu vào từ Task trước hoặc biến quy trình. Ví dụ:\n{"scriptPath": {"source": "previous-task-output", "path": "Task_GenerateScript.scriptPath"}}',
              validate: validateJson,
            },
          ),
          textAreaEntry(
            'dps-output-mappings',
            'Output Mappings (JSON)',
            element,
            this.modeling,
            'outputMappings',
            this.debounce,
            {
              rows: 3,
              monospace: true,
              placeholder:
                '{\n  "targetVariable": "sourceOutputField"\n}',
              description:
                'Ánh xạ kết quả đầu ra vào Process Variables. Ví dụ:\n{"generatedScript": "scriptContent"}',
              validate: validateJson,
            },
          ),
        ];

        const mappingGroup: PropertiesGroup = {
          id: 'dps-mapping',
          label: 'Data Mapping (Input & Output)',
          entries: mappingEntries,
        };

        if (taskType !== 'scenario.execute') {
          return [...nextGroups, mappingGroup];
        }

        const scenarioEntries: PropertiesEntry[] = [
          selectEntry(
            'dps-scenario-id',
            'Scenario',
            element,
            this.modeling,
            'scenarioId',
            [
              {
                label: 'Chọn Scenario từ Library',
                value: '',
              },
              ...scenarios.map(
                (scenario) => ({
                  label: scenario.group
                    ? `${scenario.group} / ${scenario.name}`
                    : scenario.name,
                  value: scenario.id,
                }),
              ),
            ],
            {
              setValue: (nextScenarioId) => {
                const scenario =
                  scenarios.find(
                    (candidate) =>
                      candidate.id === nextScenarioId,
                  ) || null;

                this.modeling.updateProperties(element, {
                  scenarioId: scenario?.id || undefined,
                  scenarioName:
                    scenario?.name || undefined,
                  scenarioContentHash:
                    scenario?.contentHash || undefined,
                  executionMode: scenario
                    ? String(
                        element.businessObject
                          .executionMode ||
                          'sequential',
                      )
                    : undefined,
                  startAt: scenario
                    ? Number(
                        element.businessObject.startAt,
                      ) || 0
                    : undefined,
                });
                this.options.onScenarioSelected?.(
                  scenario,
                );
              },
            },
          ),
          textEntry(
            'dps-scenario-name',
            'Scenario Name',
            element,
            this.modeling,
            'scenarioName',
            this.debounce,
            {
              disabled: true,
            },
          ),
          textEntry(
            'dps-scenario-hash',
            'Scenario Content Hash',
            element,
            this.modeling,
            'scenarioContentHash',
            this.debounce,
            {
              description:
                'Snapshot hash dùng để phát hiện Scenario đã thay đổi.',
              disabled: true,
            },
          ),
          selectEntry(
            'dps-execution-mode',
            'Execution Mode',
            element,
            this.modeling,
            'executionMode',
            [
              {
                label: 'Sequential',
                value: 'sequential',
              },
            ],
          ),
          numberEntry(
            'dps-start-at',
            'Start At',
            element,
            this.modeling,
            'startAt',
            '0 chạy toàn bộ Scenario. Giá trị lớn hơn 0 là partial execution tường minh.',
            this.debounce,
          ),
        ];

        if (
          selectedScenario &&
          Array.isArray(selectedScenario.variables)
        ) {
          scenarioEntries.push(
            textEntry(
              'dps-scenario-variable-summary',
              'Scenario Variables',
              element,
              this.modeling,
              'scenarioVariableSummary',
              this.debounce,
              {
                description:
                  selectedScenario.variables
                    .map(
                      (variable) =>
                        `${variable.name}: ${variable.type}${
                          variable.required
                            ? ' (required)'
                            : ''
                        }`,
                    )
                    .join(', ') ||
                  'Scenario không khai báo biến.',
                disabled: true,
              },
            ),
          );
        }

        return [
          ...nextGroups,
          {
            id: 'dps-scenario',
            label: 'Scenario Configuration',
            entries: scenarioEntries,
          },
          mappingGroup,
        ];
      } catch (error) {
        console.error(
          '[DailyPodcastPropertiesProvider] Error in getGroups:',
          error,
        );
        return groups;
      }
    };
  }
}

const DailyPodcastPropertiesProviderModule = {
  __init__: ['dailyPodcastPropertiesProvider'],
  dailyPodcastPropertiesProvider: [
    'type',
    DailyPodcastPropertiesProvider,
  ],
};

export default DailyPodcastPropertiesProviderModule;
