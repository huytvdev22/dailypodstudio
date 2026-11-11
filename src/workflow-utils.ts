import {
  ConfigsData,
  ScenarioLibraryData,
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

/**
 * Chuyển hai nguồn Scenario về contract ConfigsData hiện tại của
 * ScenarioRunnerSurface.
 *
 * Scenario managed được ưu tiên. Scenario legacy vẫn được bổ sung để Runner
 * có thể chạy cả hai nguồn mà không cần thay đổi code của Runner.
 * Hàm này chỉ đọc và tạo object mới, không sửa dữ liệu nguồn.
 */
export function adaptScenarioRunnerConfigs(
  legacyConfigs: ConfigsData | null,
  scenarioLibrary: ScenarioLibraryData | null,
): ConfigsData {
  const managedScenarios = Array.isArray(
    scenarioLibrary?.scenarios,
  )
    ? scenarioLibrary.scenarios.filter(
        (scenario) => !scenario.archived,
      )
    : [];
  const legacyScenarios =
    normalizeScenarioTemplates(legacyConfigs);
  const scenariosByRuntimeKey = new Map<
    string,
    ScenarioTemplate
  >();

  for (const scenario of managedScenarios) {
    const runtimeKey = String(
      scenario.id || scenario.title,
    ).trim();

    if (runtimeKey) {
      scenariosByRuntimeKey.set(runtimeKey, {
        ...scenario,
      });
    }
  }

  for (const scenario of legacyScenarios) {
    const runtimeKey = String(
      scenario.id || scenario.title,
    ).trim();

    if (
      runtimeKey &&
      !scenariosByRuntimeKey.has(runtimeKey)
    ) {
      scenariosByRuntimeKey.set(runtimeKey, {
        ...scenario,
      });
    }
  }

  return {
    scenarioTemplates: [
      ...scenariosByRuntimeKey.values(),
    ],
  };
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
