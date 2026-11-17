'use strict';

function extractPromptText(question) {
  if (typeof question === 'string') return question;
  return String(question?.text || question?.prompt || '').trim();
}

function normalizeScenarioSteps(scenario) {
  const questions = Array.isArray(scenario?.questions) ? scenario.questions : [];
  const steps = questions
    .map((question, index) => ({
      sequence: index + 1,
      label: question?.label || question?.title || `Prompt ${index + 1}`,
      prompt: extractPromptText(question),
    }))
    .filter((step) => Boolean(step.prompt));

  if (steps.length > 0) return steps;

  const prompt = String(scenario?.prompt || '').trim();
  return prompt
    ? [{ sequence: 1, label: scenario?.title || 'Prompt 1', prompt }]
    : [];
}

function parseVariableExpression(rawKey) {
  const source = String(rawKey || '');
  const pipeIndex = source.indexOf('|');
  const key = (pipeIndex >= 0 ? source.slice(0, pipeIndex) : source).trim();
  const options =
    pipeIndex >= 0
      ? source
          .slice(pipeIndex + 1)
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : [];

  return { key, options };
}

function resolveVariableValue(rawKey, values = {}, outputs = []) {
  const { key, options } = parseVariableExpression(rawKey);
  if (!key) return '';

  if (key === 'previous_output') {
    return outputs.length > 0 ? outputs[outputs.length - 1].content : '';
  }

  const stepMatch = key.match(/^step_(\d+)_output$/);
  if (stepMatch) {
    const sequence = Number(stepMatch[1]);
    return outputs.find((item) => item.sequence === sequence)?.content || '';
  }

  const cleanKey = key.startsWith('vars.') ? key.slice(5) : key;
  const candidate =
    values[cleanKey] !== undefined ? values[cleanKey] : values[key];

  if (
    candidate !== undefined &&
    candidate !== null &&
    String(candidate) !== ''
  ) {
    return String(candidate);
  }

  if (options.length > 0) {
    return options[0];
  }

  return candidate === undefined || candidate === null ? '' : String(candidate);
}

function replaceVariables(source, values = {}, outputs = []) {
  return String(source || '')
    .replace(/\$\{([^}]+)\}/g, (_match, rawKey) =>
      resolveVariableValue(rawKey, values, outputs),
    )
    .replace(/\{\{([^}]+)\}\}/g, (_match, rawKey) =>
      resolveVariableValue(rawKey, values, outputs),
    );
}

function safeFileName(value) {
  return (
    String(value || 'scenario')
      .normalize('NFKD')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'scenario'
  );
}

module.exports = {
  extractPromptText,
  normalizeScenarioSteps,
  replaceVariables,
  safeFileName,
};
