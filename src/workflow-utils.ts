import {
  ConfigsData,
  ProjectTaskInputMapping,
  ProjectTaskOutputMapping,
  ProjectVariableDefinition,
  ProjectWorkflowFile,
  ProjectWorkflowTask,
  ScenarioTemplate,
} from './types';

export interface ScenarioVariableDescriptor {
  key: string;
  options: string[];
}

export function fuzzySearchScenario(
  query: string,
  text: string,
): number {
  if (!query) return 1;

  const normalizedQuery = query
    .toLocaleLowerCase('vi')
    .replace(/\s+/g, '');
  const normalizedText = text.toLocaleLowerCase('vi');
  let score = 0;
  let textIndex = -1;
  let lastMatchIndex = -1;

  for (
    let index = 0;
    index < normalizedQuery.length;
    index += 1
  ) {
    const character = normalizedQuery[index];
    textIndex = normalizedText.indexOf(character, textIndex + 1);

    if (textIndex === -1) return 0;

    score += 10;

    if (textIndex === 0 && index === 0) {
      score += 50;
    }

    if (
      lastMatchIndex !== -1 &&
      textIndex === lastMatchIndex + 1
    ) {
      score += 20;
    }

    if (
      textIndex > 0 &&
      /[\s[\]\-_]/.test(normalizedText[textIndex - 1])
    ) {
      score += 30;
    }

    lastMatchIndex = textIndex;
  }

  return score;
}

export function normalizeScenarioTemplates(
  configs: ConfigsData | null,
): ScenarioTemplate[] {
  if (!configs) return [];

  if (Array.isArray(configs.scenarioTemplates)) {
    return configs.scenarioTemplates
      .map((template: any, index: number) => ({
        ...template,
        id: String(
          template.id ||
            template.title ||
            template.name ||
            `scenario-${index + 1}`,
        ),
        title:
          template.title ||
          template.name ||
          `Kịch bản ${index + 1}`,
        prompt:
          typeof template.prompt === 'string'
            ? template.prompt
            : '',
        questions: Array.isArray(template.questions)
          ? template.questions
          : [],
        tags: Array.isArray(template.tags)
          ? template.tags
          : [],
      }))
      .filter((template: ScenarioTemplate) => template.title);
  }

  return Object.entries(configs)
    .filter(([, value]) => value && typeof value === 'object')
    .map(([title, value]: [string, any]) => ({
      id: String(value.id || title),
      title,
      prompt:
        typeof value.prompt === 'string'
          ? value.prompt
          : value.questions?.[0]?.text || '',
      group: value.group || 'Khác',
      channel: value.channel,
      questions: Array.isArray(value.questions)
        ? value.questions
        : [],
      tags: Array.isArray(value.tags) ? value.tags : [],
    }));
}

export function getScenarioPromptTexts(
  template: ScenarioTemplate,
): string[] {
  const questionPrompts = Array.isArray(template.questions)
    ? template.questions
        .map((question) =>
          typeof question === 'string'
            ? question
            : String(
                (question as {
                  text?: string;
                  prompt?: string;
                })?.text ||
                  (question as { prompt?: string })?.prompt ||
                  '',
              ),
        )
        .filter((prompt) => prompt.trim())
    : [];

  if (questionPrompts.length > 0) {
    return questionPrompts;
  }

  return template.prompt?.trim() ? [template.prompt] : [];
}

export function extractScenarioVariables(
  template: ScenarioTemplate,
): ScenarioVariableDescriptor[] {
  const variables = new Map<string, ScenarioVariableDescriptor>();

  getScenarioPromptTexts(template).forEach((prompt) => {
    const matches = prompt.matchAll(
      /\$\{([^}|]+)(?:\|([^}]+))?\}/g,
    );

    for (const match of matches) {
      const key = String(match[1] || '').trim();
      const options = String(match[2] || '')
        .split(',')
        .map((option) => option.trim())
        .filter(Boolean);

      if (
        !key ||
        key === 'previous_output' ||
        /^step_\d+_output$/.test(key)
      ) {
        continue;
      }

      const current = variables.get(key);
      if (!current || current.options.length === 0) {
        variables.set(key, { key, options });
      }
    }
  });

  return Array.from(variables.values());
}

export function createVariableDefinition(
  key: string,
  options: string[] = [],
): ProjectVariableDefinition {
  const readableLabel = key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (character) =>
      character.toLocaleUpperCase('vi'),
    );

  return {
    key,
    label: readableLabel,
    type: options.length > 0 ? 'select' : 'textarea',
    required: true,
    defaultValue: options[0] || '',
    ...(options.length > 0 ? { options } : {}),
  };
}

export function createDefaultFileDefinition(
  taskId: string,
  taskName: string,
): ProjectWorkflowFile {
  return {
    key: `${taskId}_output`,
    label: `Đầu ra: ${taskName}`,
    path: `outputs/${taskId}.md`,
    kind: 'markdown',
  };
}

export function createProjectWorkflowTask(
  template: ScenarioTemplate,
  order: number,
): {
  task: ProjectWorkflowTask;
  variableDefinitions: Record<
    string,
    ProjectVariableDefinition
  >;
  files: Record<string, ProjectWorkflowFile>;
} {
  const scenarioId = String(template.id || template.title);
  const taskId = scenarioId
    .trim()
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || `task-${order}`;

  const descriptors = extractScenarioVariables(template);
  const variableDefinitions: Record<
    string,
    ProjectVariableDefinition
  > = {};
  const inputMappings: Record<
    string,
    ProjectTaskInputMapping
  > = {};

  descriptors.forEach(({ key, options }) => {
    variableDefinitions[key] = createVariableDefinition(
      key,
      options,
    );
    inputMappings[key] = {
      source: 'project-variable',
      key,
    };
  });

  const outputFile = createDefaultFileDefinition(
    taskId,
    template.title,
  );
  const outputs: Record<string, ProjectTaskOutputMapping> = {
    result: {
      fileKey: outputFile.key,
    },
  };

  return {
    task: {
      id: taskId,
      scenarioId,
      name: template.title,
      description: String(template.prompt || '').slice(0, 240),
      order,
      enabled: true,
      tags: [
        ...(template.tags || []),
        ...(template.group ? [template.group] : []),
      ],
      inputMappings,
      outputs,
    },
    variableDefinitions,
    files: {
      [outputFile.key]: outputFile,
    },
  };
}
