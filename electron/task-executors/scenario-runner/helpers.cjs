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

function replaceVariables(source, values = {}, outputs = []) {
  return String(source || '').replace(/\$\{([^}]+)\}/g, (_match, rawKey) => {
    const key = String(rawKey || '').trim();
    if (key === 'previous_output') {
      return outputs.length > 0 ? outputs[outputs.length - 1].content : '';
    }

    const stepMatch = key.match(/^step_(\d+)_output$/);
    if (stepMatch) {
      const sequence = Number(stepMatch[1]);
      return outputs.find((item) => item.sequence === sequence)?.content || '';
    }

    return values[key] === undefined ? '' : String(values[key]);
  });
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
