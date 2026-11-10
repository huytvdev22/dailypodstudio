import {
  NumberFieldEntry,
  SelectEntry,
  TextFieldEntry,
  isNumberFieldEntryEdited,
  isSelectEntryEdited,
  isTextFieldEntryEdited,
} from '@bpmn-io/properties-panel';
import type {
  DesignerScenarioSummary,
} from '../types';

interface BpmnElement {
  id: string;
  type: string;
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
  };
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
  getValue?: () => string | number;
  setValue?: (value: string | number) => void;
  getOptions?: () => Array<{
    label: string;
    value: string;
  }>;
  label?: string;
  description?: string;
  min?: string;
  disabled?: boolean;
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

function textEntry(
  id: string,
  label: string,
  element: BpmnElement,
  modeling: ModelingService,
  property: string,
  options: {
    description?: string;
    disabled?: boolean;
  } = {},
): PropertiesEntry {
  return {
    id,
    label,
    description: options.description,
    disabled: options.disabled,
    element,
    component: TextFieldEntry,
    isEdited: isTextFieldEntryEdited,
    getValue: () =>
      String(
        element.businessObject[property] || '',
      ),
    setValue: (value) => {
      if (options.disabled) return;
      modeling.updateProperties(element, {
        [property]:
          String(value || '').trim() || undefined,
      });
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
  onChanged?: (value: string) => void,
): PropertiesEntry {
  return {
    id,
    label,
    element,
    component: SelectEntry,
    isEdited: isSelectEntryEdited,
    getValue: () =>
      String(
        element.businessObject[property] || '',
      ),
    setValue: (value) => {
      const normalized = String(value || '').trim();
      modeling.updateProperties(element, {
        [property]: normalized || undefined,
      });
      onChanged?.(normalized);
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
): PropertiesEntry {
  return {
    id,
    label,
    description,
    min: '0',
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

export class DailyPodcastPropertiesProvider {
  static readonly $inject = [
    'propertiesPanel',
    'modeling',
    'config.dailyPodcastPropertiesProvider',
  ];

  private readonly modeling: ModelingService;

  private readonly options: DailyPodcastPropertiesProviderOptions;

  constructor(
    propertiesPanel: PropertiesPanelService,
    modeling: ModelingService,
    config: DailyPodcastPropertiesProviderOptions,
  ) {
    this.modeling = modeling;
    this.options = config;
    propertiesPanel.registerProvider(800, this);
  }

  getGroups(element: BpmnElement) {
    return (groups: PropertiesGroup[]) => {
      if (!isServiceTask(element)) return groups;

      const taskType = String(
        element.businessObject.taskType || '',
      );
      const scenarioId = String(
        element.businessObject.scenarioId || '',
      );
      const selectedScenario =
        this.options.scenarios.find(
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
            ...this.options.taskTypes.map(
              (registeredTaskType) => ({
                label: registeredTaskType,
                value: registeredTaskType,
              }),
            ),
          ],
          (nextTaskType) => {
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

      if (taskType !== 'scenario.execute') {
        return nextGroups;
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
            ...this.options.scenarios.map(
              (scenario) => ({
                label: scenario.group
                  ? `${scenario.group} / ${scenario.name}`
                  : scenario.name,
                value: scenario.id,
              }),
            ),
          ],
          (nextScenarioId) => {
            const scenario =
              this.options.scenarios.find(
                (candidate) =>
                  candidate.id === nextScenarioId,
              ) || null;

            this.modeling.updateProperties(element, {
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
        ),
        textEntry(
          'dps-scenario-name',
          'Scenario Name',
          element,
          this.modeling,
          'scenarioName',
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
        ),
      ];

      if (selectedScenario) {
        scenarioEntries.push(
          textEntry(
            'dps-scenario-variable-summary',
            'Scenario Variables',
            element,
            this.modeling,
            'scenarioVariableSummary',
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
      ];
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
