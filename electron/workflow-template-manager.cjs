const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  readJsonSafe,
  writeAtomicJson,
} = require('./atomic-file.cjs');

const TEMPLATE_SCHEMA_VERSION = 1;
const TEMPLATE_DIRECTORY_NAME = 'workflow-templates';

function normalizeIdentifier(value, fallback = 'workflow-template') {
  const normalized = String(value || '')
    .trim()
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || fallback;
}

function normalizeTemplate(template, existingTemplate = null) {
  if (!template || typeof template !== 'object') {
    throw new Error('Workflow template is required.');
  }

  const name = String(template.name || '').trim();
  if (!name) {
    throw new Error('Workflow template name is required.');
  }

  const now = new Date().toISOString();
  const templateId = normalizeIdentifier(
    template.templateId ||
      existingTemplate?.templateId ||
      `${name}-${crypto.randomUUID().slice(0, 8)}`,
  );

  const variableDefinitions =
    template.variableDefinitions &&
    typeof template.variableDefinitions === 'object' &&
    !Array.isArray(template.variableDefinitions)
      ? template.variableDefinitions
      : {};

  const files =
    template.files &&
    typeof template.files === 'object' &&
    !Array.isArray(template.files)
      ? template.files
      : {};

  const tasks = Array.isArray(template.tasks)
    ? template.tasks
        .filter((task) => task && typeof task === 'object')
        .map((task, index) => ({
          ...task,
          order:
            Number.isFinite(Number(task.order))
              ? Number(task.order)
              : index + 1,
          enabled: task.enabled !== false,
          tags: Array.isArray(task.tags) ? task.tags : [],
          inputMappings:
            task.inputMappings &&
            typeof task.inputMappings === 'object' &&
            !Array.isArray(task.inputMappings)
              ? task.inputMappings
              : {},
          outputs:
            task.outputs &&
            typeof task.outputs === 'object' &&
            !Array.isArray(task.outputs)
              ? task.outputs
              : {},
        }))
        .sort((left, right) => left.order - right.order)
    : [];

  return {
    schemaVersion: TEMPLATE_SCHEMA_VERSION,
    templateId,
    name,
    description: String(template.description || '').trim(),
    tags: Array.isArray(template.tags)
      ? template.tags
          .map((tag) => String(tag || '').trim())
          .filter(Boolean)
      : [],
    createdAt:
      existingTemplate?.createdAt ||
      template.createdAt ||
      now,
    updatedAt: now,
    ...(typeof template.audioScriptFileKey === 'string' &&
    template.audioScriptFileKey
      ? { audioScriptFileKey: template.audioScriptFileKey }
      : {}),
    variableDefinitions,
    files,
    tasks,
  };
}

class WorkflowTemplateManager {
  constructor(userDataPath) {
    this.templateDirectory = path.join(
      userDataPath,
      TEMPLATE_DIRECTORY_NAME,
    );
    fs.mkdirSync(this.templateDirectory, { recursive: true });
  }

  listTemplates() {
    if (!fs.existsSync(this.templateDirectory)) {
      return [];
    }

    return fs
      .readdirSync(this.templateDirectory, {
        withFileTypes: true,
      })
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.toLocaleLowerCase('vi').endsWith('.json'),
      )
      .map((entry) =>
        readJsonSafe(
          path.join(this.templateDirectory, entry.name),
          null,
        ),
      )
      .filter(
        (template) =>
          template &&
          typeof template === 'object' &&
          typeof template.templateId === 'string',
      )
      .sort((left, right) =>
        String(left.name || '').localeCompare(
          String(right.name || ''),
          'vi',
          {
            sensitivity: 'base',
            numeric: true,
          },
        ),
      );
  }

  saveTemplate(template) {
    const requestedId = template?.templateId
      ? normalizeIdentifier(template.templateId)
      : null;
    const existingTemplate = requestedId
      ? this.getTemplate(requestedId)
      : null;
    const requestedName = String(template?.name || '').trim();
    const duplicateTemplate = this.listTemplates().find(
      (item) =>
        item.templateId !== requestedId &&
        String(item.name || '')
          .trim()
          .localeCompare(requestedName, 'vi', {
            sensitivity: 'base',
          }) === 0,
    );

    if (duplicateTemplate) {
      throw new Error(
        `Tên mẫu “${requestedName}” đã tồn tại. Vui lòng chọn tên khác.`,
      );
    }

    const normalizedTemplate = normalizeTemplate(
      template,
      existingTemplate,
    );
    const templatePath = this.#resolveTemplatePath(
      normalizedTemplate.templateId,
    );

    writeAtomicJson(templatePath, normalizedTemplate);
    return normalizedTemplate;
  }

  getTemplate(templateId) {
    const templatePath = this.#resolveTemplatePath(templateId);
    return readJsonSafe(templatePath, null);
  }

  deleteTemplate(templateId) {
    const templatePath = this.#resolveTemplatePath(templateId);

    if (!fs.existsSync(templatePath)) {
      return false;
    }

    fs.unlinkSync(templatePath);
    return true;
  }

  #resolveTemplatePath(templateId) {
    const safeTemplateId = normalizeIdentifier(templateId);
    const resolvedPath = path.resolve(
      this.templateDirectory,
      `${safeTemplateId}.json`,
    );
    const relativePath = path.relative(
      this.templateDirectory,
      resolvedPath,
    );

    if (
      relativePath.startsWith('..') ||
      path.isAbsolute(relativePath)
    ) {
      throw new Error('Invalid workflow template path.');
    }

    return resolvedPath;
  }
}

module.exports = {
  TEMPLATE_SCHEMA_VERSION,
  WorkflowTemplateManager,
  normalizeTemplate,
};
