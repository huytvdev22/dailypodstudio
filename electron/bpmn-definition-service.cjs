'use strict';

const crypto = require('node:crypto');
const {
  BpmnModdle,
} = require('bpmn-moddle');
const {
  WorkflowEnginePortError,
} = require('./workflow-engine-port.cjs');

const DAILY_PODCAST_NAMESPACE =
  'https://dailypodcast.studio/schema/bpmn';

const DAILY_PODCAST_MODDLE = Object.freeze({
  name: 'DailyPodcastStudio',
  uri: DAILY_PODCAST_NAMESPACE,
  prefix: 'dps',
  xml: {
    tagAlias: 'lowerCase',
  },
  types: [
    {
      name: 'ServiceTaskBinding',
      extends: ['bpmn:ServiceTask'],
      properties: [
        {
          name: 'taskType',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'scenarioId',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'scenarioName',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'scenarioContentHash',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'executionMode',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'startAt',
          isAttr: true,
          type: 'Integer',
        },
        {
          name: 'continueChatSession',
          isAttr: true,
          type: 'Boolean',
          default: true,
        },
        {
          name: 'inputMappings',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'outputMappings',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'executionSettings',
          isAttr: true,
          type: 'String',
        },
      ],
    },
    {
      name: 'UserTaskBinding',
      extends: ['bpmn:UserTask'],
      properties: [
        {
          name: 'outputMappings',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'formFields',
          isAttr: true,
          type: 'String',
        },
      ],
    },
  ],
  enumerations: [],
  associations: [],
});

const SUPPORTED_SCENARIO_EXECUTION_MODES = new Set([
  'sequential',
]);

function createValidationError(message, code, details = null) {
  return new WorkflowEnginePortError(message, {
    code,
    details,
  });
}

function requireText(value, fieldName, details = {}) {
  const normalized = String(value || '').trim();

  if (!normalized) {
    throw createValidationError(
      `Thiếu ${fieldName}.`,
      'INVALID_BPMN_DESIGNER_METADATA',
      {
        ...details,
        field: fieldName,
      },
    );
  }

  return normalized;
}

function parseJsonAttribute(
  value,
  fieldName,
  activityId,
  defaultValue,
) {
  const source = String(value || '').trim();
  if (!source) return defaultValue;

  try {
    const parsed = JSON.parse(source);

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed)
    ) {
      throw new Error('Giá trị phải là object JSON.');
    }

    return parsed;
  } catch (error) {
    throw createValidationError(
      `Service Task "${activityId}" có ${fieldName} không hợp lệ.`,
      'INVALID_BPMN_TASK_CONFIGURATION',
      {
        activityId,
        field: fieldName,
        reason: error.message,
      },
    );
  }
}

function normalizeScenarioTemplates(configs) {
  if (!configs || typeof configs !== 'object') return [];

  const source = Array.isArray(configs.scenarioTemplates)
    ? configs.scenarioTemplates
    : Object.entries(configs).map(([title, value]) => ({
        ...(value && typeof value === 'object' ? value : {}),
        title,
      }));

  return source
    .map((scenario, index) => {
      const storedId = String(
        scenario?.id || scenario?.scenarioId || '',
      ).trim();

      return {
        ...scenario,
        id: storedId,
        hasStoredId: Boolean(storedId),
        sourceIndex: index,
        title: String(
          scenario?.title ||
            scenario?.name ||
            `Scenario ${index + 1}`,
        ).trim(),
        prompt:
          typeof scenario?.prompt === 'string'
            ? scenario.prompt
            : '',
        questions: Array.isArray(scenario?.questions)
          ? scenario.questions
          : [],
      };
    })
    .filter((scenario) => scenario.id && scenario.title);
}

function normalizeLegacyScenarioTemplates(configs) {
  if (!configs || typeof configs !== 'object') return [];

  const source = Array.isArray(configs.scenarioTemplates)
    ? configs.scenarioTemplates
    : Object.entries(configs).map(([title, value]) => ({
        ...(value && typeof value === 'object' ? value : {}),
        title,
      }));

  return source.map((scenario, index) => {
    const storedId = String(
      scenario?.id || scenario?.scenarioId || '',
    ).trim();

    return {
      ...scenario,
      id:
        storedId ||
        String(
          scenario?.title ||
            scenario?.name ||
            `scenario-${index + 1}`,
        ).trim(),
      hasStoredId: Boolean(storedId),
      sourceIndex: index,
      title: String(
        scenario?.title ||
          scenario?.name ||
          `Scenario ${index + 1}`,
      ).trim(),
      prompt:
        typeof scenario?.prompt === 'string'
          ? scenario.prompt
          : '',
      questions: Array.isArray(scenario?.questions)
        ? scenario.questions
        : [],
    };
  });
}

function getScenarioPromptTexts(scenario) {
  const questions = Array.isArray(scenario?.questions)
    ? scenario.questions
        .map((question) =>
          typeof question === 'string'
            ? question
            : String(
                question?.text ||
                  question?.prompt ||
                  '',
              ),
        )
        .filter((prompt) => prompt.trim())
    : [];

  if (questions.length > 0) return questions;

  return String(scenario?.prompt || '').trim()
    ? [String(scenario.prompt)]
    : [];
}

function inferScenarioVariables(scenario) {
  const variables = new Map();
  const declarations = [];
  const definitions =
    scenario?.variableDefinitions &&
    typeof scenario.variableDefinitions === 'object' &&
    !Array.isArray(scenario.variableDefinitions)
      ? scenario.variableDefinitions
      : {};

  for (const [name, definition] of Object.entries(
    definitions,
  )) {
    declarations.push({
      name,
      ...(definition &&
      typeof definition === 'object' &&
      !Array.isArray(definition)
        ? definition
        : {}),
    });
  }

  if (Array.isArray(scenario?.variables)) {
    declarations.push(...scenario.variables);
  }

  const normalizeDeclaration = (
    name,
    declaration = {},
    inferredOptions = [],
  ) => ({
    name,
    label: String(
      declaration.label ||
        declaration.title ||
        name,
    ).trim(),
    description: String(
      declaration.description ||
        declaration.helpText ||
        '',
    ).trim(),
    type: String(
      declaration.type ||
        (inferredOptions.length > 0
          ? 'select'
          : 'text'),
    ).trim(),
    required: declaration.required !== false,
    options:
      Array.isArray(declaration.options) &&
      declaration.options.length > 0
        ? declaration.options
        : inferredOptions,
    defaultValue:
      declaration.defaultValue ??
      declaration.default ??
      null,
    validation:
      declaration.validation &&
      typeof declaration.validation === 'object' &&
      !Array.isArray(declaration.validation)
        ? declaration.validation
        : {},
    source: String(
      declaration.source || 'user-input',
    ).trim(),
    branchRequired:
      declaration.branchRequired === true,
  });

  for (const declaration of declarations) {
    const name = String(
      declaration?.name ||
        declaration?.key ||
        '',
    ).trim();
    if (!name) continue;

    variables.set(
      name,
      normalizeDeclaration(name, declaration),
    );
  }

  for (const prompt of getScenarioPromptTexts(scenario)) {
    for (const match of prompt.matchAll(
      /\$\{([^}|]+)(?:\|([^}]+))?\}/g,
    )) {
      const name = String(match[1] || '').trim();
      if (
        !name ||
        name === 'previous_output' ||
        /^step_\d+_output$/.test(name)
      ) {
        continue;
      }

      const options = String(match[2] || '')
        .split(',')
        .map((option) => option.trim())
        .filter(Boolean);
      const declared =
        variables.get(name) ||
        {};

      variables.set(
        name,
        normalizeDeclaration(
          name,
          declared,
          options,
        ),
      );
    }
  }

  return [...variables.values()];
}

function createScenarioSnapshot(scenario) {
  const snapshot = {
    id: scenario.id,
    title: scenario.title,
    group: scenario.group || null,
    prompt: scenario.prompt || '',
    questions: scenario.questions || [],
    variableDefinitions:
      scenario.variableDefinitions || null,
    variables: inferScenarioVariables(scenario),
    conversationSettings:
      scenario.conversationSettings || null,
  };
  const serialized = JSON.stringify(snapshot);

  return Object.freeze({
    ...snapshot,
    contentHash: crypto
      .createHash('sha256')
      .update(serialized)
      .digest('hex'),
  });
}

function normalizeVariableSource(mapping, declaration) {
  if (typeof mapping === 'string') {
    const trimmed = mapping.trim();
    if (trimmed.startsWith('=')) {
      return 'previous-task-output';
    }
    if (trimmed.length > 0) {
      return 'static-configuration';
    }
  }

  const mappingSource = String(
    mapping?.source || '',
  ).trim();
  const declarationSource = String(
    declaration?.source || '',
  ).trim();
  const source = mappingSource || declarationSource;

  if (
    source === 'previous-task-output' ||
    source === 'workflow-output'
  ) {
    return 'previous-task-output';
  }

  if (
    source === 'static' ||
    source === 'static-configuration'
  ) {
    return 'static-configuration';
  }

  return 'user-input';
}

function normalizeStartFormFieldType(type) {
  const normalizedType = String(
    type || 'text',
  )
    .trim()
    .toLowerCase();

  if (
    [
      'text',
      'textarea',
      'number',
      'select',
      'list',
      'file-reference',
    ].includes(normalizedType)
  ) {
    return normalizedType;
  }

  return 'text';
}

function createStartFormModel({
  taskBindings,
  serviceTasks,
}) {
  const groups = serviceTasks
    .filter(
      (task) =>
        task.taskType === 'scenario.execute',
    )
    .map((task, taskIndex) => {
      const binding =
        taskBindings[task.activityId] || {};
      const scenario =
        binding.scenarioSnapshot || {};
      const inputMappings =
        binding.inputMappings &&
        typeof binding.inputMappings === 'object' &&
        !Array.isArray(binding.inputMappings)
          ? binding.inputMappings
          : {};
      const fields = Array.isArray(
        scenario.variables,
      )
        ? scenario.variables.map(
            (declaration, variableIndex) => {
              const name = String(
                declaration?.name || '',
              ).trim();
              const mapping =
                inputMappings[name];
              const source =
                normalizeVariableSource(
                  mapping,
                  declaration,
                );

              return {
                id: `${task.activityId}:${name}`,
                activityId: task.activityId,
                scenarioId:
                  binding.scenarioId ||
                  scenario.id,
                name,
                label: String(
                  declaration?.label ||
                    declaration?.title ||
                    name,
                ).trim(),
                description: String(
                  declaration?.description || '',
                ).trim(),
                type: normalizeStartFormFieldType(
                  declaration?.type,
                ),
                required:
                  declaration?.required !== false,
                options: Array.isArray(
                  declaration?.options,
                )
                  ? declaration.options
                  : [],
                defaultValue:
                  declaration?.defaultValue ??
                  null,
                validation:
                  declaration?.validation &&
                  typeof declaration.validation ===
                    'object' &&
                  !Array.isArray(
                    declaration.validation,
                  )
                    ? declaration.validation
                    : {},
                source,
                branchRequired:
                  declaration?.branchRequired ===
                  true,
                collectAtStart:
                  source === 'user-input' &&
                  declaration?.branchRequired !==
                    true,
                mapping:
                  mapping === undefined
                    ? null
                    : mapping,
                order: variableIndex,
              };
            },
          )
        : [];

      return {
        id: task.activityId,
        activityId: task.activityId,
        activityName: task.name,
        scenarioId:
          binding.scenarioId || scenario.id,
        scenarioName:
          scenario.title ||
          binding.scenarioId ||
          task.name,
        scenarioContentHash:
          binding.scenarioContentHash ||
          scenario.contentHash ||
          null,
        order: taskIndex,
        fields,
      };
    });

  return {
    version: 1,
    groups,
    fieldCount: groups.reduce(
      (count, group) =>
        count + group.fields.length,
      0,
    ),
    startFieldCount: groups.reduce(
      (count, group) =>
        count +
        group.fields.filter(
          (field) => field.collectAtStart,
        ).length,
      0,
    ),
  };
}

function visitFlowElements(container, visitor) {
  for (const element of container?.flowElements || []) {
    visitor(element);

    if (element.$type === 'bpmn:SubProcess') {
      visitFlowElements(element, visitor);
    }
  }
}

class BpmnDefinitionService {
  constructor({
    taskExecutorRegistry,
    scenarioProvider,
    legacyScenarioProvider,
    logger = console,
  }) {
    if (!taskExecutorRegistry) {
      throw new Error(
        'BpmnDefinitionService cần Task Executor Registry.',
      );
    }

    this.taskExecutorRegistry = taskExecutorRegistry;
    this.scenarioProvider =
      typeof scenarioProvider === 'function'
        ? scenarioProvider
        : () => ({});
    this.legacyScenarioProvider =
      typeof legacyScenarioProvider === 'function'
        ? legacyScenarioProvider
        : this.scenarioProvider;
    this.logger = logger;
    this.moddle = new BpmnModdle({
      dps: DAILY_PODCAST_MODDLE,
    });
  }

  listTaskTypes() {
    return this.taskExecutorRegistry.listTaskTypes();
  }

  listScenarios() {
    return normalizeScenarioTemplates(
      this.scenarioProvider(),
    ).map((scenario) => {
      const snapshot = createScenarioSnapshot(scenario);

      return {
        id: snapshot.id,
        name: snapshot.title,
        group: snapshot.group,
        contentHash: snapshot.contentHash,
        variables: snapshot.variables,
        promptCount:
          getScenarioPromptTexts(snapshot).length,
      };
    });
  }

  async parseDefinition(bpmnXml) {
    const xml = requireText(
      bpmnXml,
      'BPMN XML',
    );

    try {
      const result = await this.moddle.fromXML(xml);
      return {
        rootElement: result.rootElement,
        warnings: (result.warnings || []).map(
          (warning) => ({
            message: warning.message,
          }),
        ),
      };
    } catch (error) {
      throw createValidationError(
        `BPMN XML không hợp lệ: ${error.message}`,
        'INVALID_BPMN_XML',
      );
    }
  }

  async extractTaskBindings(bpmnXml) {
    const { rootElement, warnings } =
      await this.parseDefinition(bpmnXml);
    const processes = (rootElement.rootElements || []).filter(
      (element) => element.$type === 'bpmn:Process',
    );
    const scenarios = new Map(
      normalizeScenarioTemplates(
        this.scenarioProvider(),
      ).map((scenario) => [scenario.id, scenario]),
    );
    const legacyScenarios = new Map(
      normalizeLegacyScenarioTemplates(
        this.legacyScenarioProvider(),
      ).map((scenario) => [scenario.id, scenario]),
    );
    const taskBindings = {};
    const serviceTasks = [];
    const unsupportedExtensions = [];

    for (const process of processes) {
      visitFlowElements(process, (element) => {
        if (element.$type === 'bpmn:UserTask') {
          const activityId = requireText(
            element.id,
            'BPMN Activity ID',
          );
          const outputMappings = parseJsonAttribute(
            element.outputMappings,
            'output mappings',
            activityId,
            {},
          );
          if (
            outputMappings &&
            typeof outputMappings === 'object' &&
            Object.keys(outputMappings).length > 0
          ) {
            taskBindings[activityId] = {
              activityType: 'bpmn:UserTask',
              outputMappings,
            };
          }
          return;
        }

        if (element.$type !== 'bpmn:ServiceTask') return;

        const activityId = requireText(
          element.id,
          'BPMN Activity ID',
        );
        const taskType = String(
          element.taskType || '',
        ).trim();

        serviceTasks.push({
          activityId,
          name: element.name || activityId,
          taskType: taskType || null,
        });

        if (!taskType) {
          throw createValidationError(
            `Service Task "${activityId}" chưa chọn Task Executor Type.`,
            'BPMN_TASK_BINDING_NOT_FOUND',
            { activityId },
          );
        }

        this.taskExecutorRegistry.get(taskType);

        const binding = {
          taskType,
          inputMappings: parseJsonAttribute(
            element.inputMappings,
            'input mappings',
            activityId,
            {},
          ),
          outputMappings: parseJsonAttribute(
            element.outputMappings,
            'output mappings',
            activityId,
            {},
          ),
          executionSettings: parseJsonAttribute(
            element.executionSettings,
            'execution settings',
            activityId,
            {},
          ),
        };

        if (taskType === 'scenario.execute') {
          const scenarioId = requireText(
            element.scenarioId,
            'Scenario ID',
            { activityId },
          );
          const scenario =
            scenarios.get(scenarioId) ||
            legacyScenarios.get(scenarioId);

          if (!scenario) {
            throw createValidationError(
              `Scenario "${scenarioId}" của Service Task "${activityId}" không còn tồn tại trong Scenario Library.`,
              'BPMN_SCENARIO_NOT_FOUND',
              {
                activityId,
                scenarioId,
              },
            );
          }

          const executionMode = String(
            element.executionMode || 'sequential',
          ).trim();

          if (
            !SUPPORTED_SCENARIO_EXECUTION_MODES.has(
              executionMode,
            )
          ) {
            throw createValidationError(
              `Service Task "${activityId}" có execution mode "${executionMode}" không được hỗ trợ.`,
              'INVALID_SCENARIO_EXECUTION_MODE',
              {
                activityId,
                executionMode,
              },
            );
          }

          const startAt = Math.max(
            0,
            Number(element.startAt) || 0,
          );
          const snapshot =
            createScenarioSnapshot(scenario);

          binding.scenarioId = scenarioId;
          binding.scenarioContentHash =
            snapshot.contentHash;
          binding.scenarioSnapshot = snapshot;
          binding.executionMode = executionMode;
          binding.startAt = startAt;
          binding.continueChatSession =
            element.continueChatSession !== 'false' &&
            element.continueChatSession !== false;
        }

        taskBindings[activityId] = binding;
      });
    }

    for (const warning of warnings) {
      if (
        /unrecognized|unknown|unsupported/i.test(
          warning.message,
        )
      ) {
        unsupportedExtensions.push(warning.message);
      }
    }

    return {
      taskBindings,
      serviceTasks,
      startForm: createStartFormModel({
        taskBindings,
        serviceTasks,
      }),
      warnings,
      unsupportedExtensions,
    };
  }

  async validateDesignerDefinition({
    definitionId,
    version,
    bpmnXml,
    enginePort,
  }) {
    const bindingResult =
      await this.extractTaskBindings(bpmnXml);
    const runtimeValidation =
      await enginePort.validateDefinition({
        definitionId,
        version,
        bpmnXml,
        taskBindings:
          bindingResult.taskBindings,
      });

    return {
      ...runtimeValidation,
      ...bindingResult,
      valid: true,
    };
  }
}

module.exports = {
  DAILY_PODCAST_MODDLE,
  DAILY_PODCAST_NAMESPACE,
  BpmnDefinitionService,
  createStartFormModel,
  createScenarioSnapshot,
  inferScenarioVariables,
  normalizeLegacyScenarioTemplates,
  normalizeScenarioTemplates,
};
