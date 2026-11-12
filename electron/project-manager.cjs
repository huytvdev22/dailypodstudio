const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  writeAtomicJson,
  readJsonSafe,
} = require('./atomic-file.cjs');

const PROJECT_FILE_NAME = 'project.json';
const PROJECTS_INDEX_FILE_NAME = 'projects-index.json';
const PROJECT_SCHEMA_VERSION = 2;
const MAX_RECENT_PROJECTS = 20;

const DEFAULT_WORKFLOW_DEFINITION = null;

function normalizeWorkflowDefinition(selection) {
  if (
    !selection ||
    typeof selection !== 'object' ||
    Array.isArray(selection)
  ) {
    return null;
  }

  const definitionId = String(selection.definitionId || '').trim();
  if (!definitionId) {
    return null;
  }

  const definitionVersion = Math.max(
    1,
    Math.floor(Number(selection.definitionVersion) || 1),
  );

  return {
    definitionId,
    definitionVersion,
  };
}

function hasLegacyWorkflowConfiguration(project) {
  const workflow = project?.workflow;

  return Boolean(
    workflow &&
      typeof workflow === 'object' &&
      !Array.isArray(workflow) &&
      (
        Array.isArray(workflow.tasks) ||
        workflow.templateId ||
        workflow.templateName ||
        workflow.inputMappings ||
        workflow.outputMappings
      ),
  );
}

function ensureProjectStructure(projectDirectory, project) {
  const paths = {
    sourceScript:
      project?.paths?.sourceScript ||
      'script/source.txt',
    processedScript:
      project?.paths?.processedScript ||
      'script/processed.txt',
    chunkAudioDirectory:
      project?.paths?.chunkAudioDirectory ||
      'audio/chunks',
    mergedAudio:
      project?.paths?.mergedAudio ||
      'audio/merged/final.wav',
    subtitlesDirectory:
      project?.paths?.subtitlesDirectory ||
      'subtitles',
    exportsDirectory:
      project?.paths?.exportsDirectory ||
      'exports',
  };

  const directories = new Set([
    path.dirname(paths.sourceScript),
    path.dirname(paths.processedScript),
    paths.chunkAudioDirectory,
    path.dirname(paths.mergedAudio),
    paths.subtitlesDirectory,
    paths.exportsDirectory,
  ]);

  for (const relativeDirectory of directories) {
    fs.mkdirSync(
      path.resolve(projectDirectory, relativeDirectory),
      { recursive: true },
    );
  }

  for (const relativeFile of [
    paths.sourceScript,
    paths.processedScript,
  ]) {
    const filePath = path.resolve(
      projectDirectory,
      relativeFile,
    );

    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, '', 'utf8');
    }
  }

  return paths;
}

class ProjectManager {
  constructor(userDataPath, options = {}) {
    this.indexPath = path.join(userDataPath, PROJECTS_INDEX_FILE_NAME);
    this.activeProject = null;
    this.assignmentValidator = options.assignmentValidator || null;
  }

  setWorkflowAssignmentValidator(validator) {
    this.assignmentValidator = validator;
  }

  setWorkflowAssignment(projectId, definitionId, version, options = {}) {
    const normalizedProjectId = String(projectId || '').trim();
    if (!normalizedProjectId) {
      throw new Error('Project ID is required.');
    }

    const normalizedDefinitionId = String(definitionId || '').trim();
    if (!normalizedDefinitionId) {
      throw new Error('Workflow Definition ID is required.');
    }

    const normalizedVersion = Math.max(1, Math.floor(Number(version) || 0));
    if (!Number.isFinite(normalizedVersion) || normalizedVersion < 1) {
      throw new Error('Workflow Definition Version must be a positive integer.');
    }

    // 1. Resolve Project by ID without changing UI Active Project
    const project = this.getProjectById(normalizedProjectId);
    const projectFile = path.resolve(project.projectFile);

    // 2. Active execution guard
    const validator = options.validator || this.assignmentValidator;
    if (validator && typeof validator.hasActiveExecution === 'function') {
      const hasActive = validator.hasActiveExecution(normalizedProjectId);
      if (hasActive) {
        const error = new Error(
          `Không thể thay đổi workflow assignment cho dự án "${project.name || normalizedProjectId}" khi đang có workflow đang chạy.`,
        );
        error.code = 'WORKFLOW_ASSIGNMENT_BUSY';
        throw error;
      }
    }

    // 3. Published definition existence & immutability check
    if (validator && typeof validator.validatePublishedDefinition === 'function') {
      validator.validatePublishedDefinition(normalizedDefinitionId, normalizedVersion);
    }

    // 4. Safe atomic update to project.json
    const rawProject = readJsonSafe(projectFile);
    if (!rawProject || typeof rawProject !== 'object') {
      throw new Error(`Invalid project file: ${projectFile}`);
    }

    const updatedAssignment = {
      definitionId: normalizedDefinitionId,
      definitionVersion: normalizedVersion,
    };

    const updatedProject = {
      ...rawProject,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      workflowDefinition: {
        ...updatedAssignment,
      },
    };

    writeAtomicJson(projectFile, updatedProject);

    // 5. If this happens to be the current active project, keep in-memory cache in sync
    // WITHOUT switching active project or calling #activateProject
    if (this.activeProject && this.activeProject.id === normalizedProjectId) {
      this.activeProject.workflowDefinition = { ...updatedAssignment };
      this.activeProject.updatedAt = updatedProject.updatedAt;
    }

    return {
      projectId: normalizedProjectId,
      ...updatedAssignment,
      updatedAt: updatedProject.updatedAt,
    };
  }

  createProject({
    name,
    parentDirectory,
    workflowDefinition = DEFAULT_WORKFLOW_DEFINITION,
  }) {
    const projectName = this.#validateProjectName(name);
    const rootDirectory = path.resolve(parentDirectory);
    const projectDirectory = path.join(rootDirectory, projectName);
    const projectFile = path.join(projectDirectory, PROJECT_FILE_NAME);
    const normalizedWorkflowDefinition =
      normalizeWorkflowDefinition(workflowDefinition);

    if (fs.existsSync(projectDirectory)) {
      throw new Error(`Project directory already exists: ${projectDirectory}`);
    }

    const now = new Date().toISOString();
    const project = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: crypto.randomUUID(),
      name: projectName,
      createdAt: now,
      updatedAt: now,
      currentStage: 'scripts',
      paths: {
        sourceScript: 'script/source.txt',
        processedScript: 'script/processed.txt',
        chunkAudioDirectory: 'audio/chunks',
        mergedAudio: 'audio/merged/final.wav',
        subtitlesDirectory: 'subtitles',
        exportsDirectory: 'exports',
      },
      settings: {},
      chunks: [],
      workflowDefinition: normalizedWorkflowDefinition
        ? { ...normalizedWorkflowDefinition }
        : null,
    };

    project.paths = ensureProjectStructure(
      projectDirectory,
      project,
    );
    writeAtomicJson(projectFile, project);
    return this.#activateProject(projectFile, project);
  }

  openProject(selectedPath) {
    const resolvedPath = path.resolve(selectedPath);
    const projectFile = fs.statSync(resolvedPath).isDirectory()
      ? path.join(resolvedPath, PROJECT_FILE_NAME)
      : resolvedPath;
    const project = readJsonSafe(projectFile);

    if (!project || typeof project !== 'object') {
      throw new Error(`Invalid project file: ${projectFile}`);
    }

    if (
      project.schemaVersion !== 1 &&
      project.schemaVersion !== PROJECT_SCHEMA_VERSION
    ) {
      throw new Error(
        `Unsupported project schema version: ${project.schemaVersion}`,
      );
    }

    const migratedProject = {
      ...project,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      paths: ensureProjectStructure(
        path.dirname(projectFile),
        project,
      ),
      workflowDefinition:
        normalizeWorkflowDefinition(
          project.workflowDefinition,
        ),
    };

    if (
      project.schemaVersion !== PROJECT_SCHEMA_VERSION ||
      JSON.stringify(project.paths || {}) !==
        JSON.stringify(migratedProject.paths)
    ) {
      migratedProject.updatedAt = new Date().toISOString();
      writeAtomicJson(projectFile, migratedProject);
    }

    return this.#activateProject(
      projectFile,
      {
        ...migratedProject,
        legacyWorkflowStatus:
          hasLegacyWorkflowConfiguration(project)
            ? 'ignored-preserved-on-disk'
            : 'none',
      },
    );
  }

  closeProject() {
    this.activeProject = null;
    return true;
  }

  getActiveProject() {
    return this.activeProject;
  }

  saveSettings(settings) {
    if (!this.activeProject) {
      throw new Error('No active project.');
    }

    const updatedProject = {
      ...this.activeProject,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      settings: {
        ...(this.activeProject.settings || {}),
        ...(settings || {}),
      },
    };

    const projectFile = updatedProject.projectFile;
    const projectDirectory = updatedProject.projectDirectory;
    const persistedProject = { ...updatedProject };

    delete persistedProject.projectFile;
    delete persistedProject.projectDirectory;

    writeAtomicJson(projectFile, persistedProject);

    return this.#activateProject(projectFile, persistedProject);
  }

  getRecentProjects() {
    const index = this.#readIndex();
    let changed = false;

    const projects = index.recentProjects.map((item) => {
      const available = fs.existsSync(item.projectFile);
      if (item.available !== available) changed = true;
      return { ...item, available };
    });

    if (changed) {
      writeAtomicJson(this.indexPath, { recentProjects: projects });
    }

    return projects;
  }

  removeRecentProject(projectFile) {
    const normalizedPath = path.resolve(projectFile);
    const index = this.#readIndex();
    const recentProjects = index.recentProjects.filter(
      (item) => path.resolve(item.projectFile) !== normalizedPath,
    );

    writeAtomicJson(this.indexPath, { recentProjects });
    return recentProjects;
  }

  getProjectById(projectId) {
    const normalizedId = String(projectId || '').trim();
    if (!normalizedId) {
      throw new Error('Project ID is required.');
    }

    const index = this.#readIndex();
    const entry = index.recentProjects.find(
      (item) => String(item.id || '').trim() === normalizedId,
    );

    if (!entry) {
      throw new Error(`Project not found with ID: ${normalizedId}`);
    }

    const projectFile = path.resolve(entry.projectFile);
    if (!fs.existsSync(projectFile)) {
      throw new Error(`Project file does not exist: ${projectFile}`);
    }

    const project = readJsonSafe(projectFile);
    if (!project || typeof project !== 'object') {
      throw new Error(`Invalid project file: ${projectFile}`);
    }

    const projectDirectory =
      entry.projectDirectory || path.dirname(projectFile);

    return {
      ...project,
      id: entry.id,
      name: project.name || entry.name,
      projectFile,
      projectDirectory: path.resolve(projectDirectory),
      workflowDefinition: normalizeWorkflowDefinition(
        project.workflowDefinition,
      ),
    };
  }

  getProjectsReferencingWorkflow(definitionId) {
    const normalizedDefId = String(definitionId || '').trim();
    if (!normalizedDefId) return [];

    const index = this.#readIndex();
    const referencing = [];

    for (const item of index.recentProjects || []) {
      try {
        if (!item.projectFile || !fs.existsSync(item.projectFile)) continue;
        const project = readJsonSafe(item.projectFile);
        if (
          project?.workflowDefinition &&
          String(project.workflowDefinition.definitionId || '').trim() ===
            normalizedDefId
        ) {
          referencing.push({
            id: project.id || item.id,
            name: project.name || item.name,
            projectFile: item.projectFile,
          });
        }
      } catch {
        // bỏ qua các file hỏng hoặc không đọc được
      }
    }

    return referencing;
  }

  resolveProjectContext(projectId) {
    const project = this.getProjectById(projectId);
    const resolvedProjectId = String(project.id || '').trim();
    const resolvedProjectDirectory = String(
      project.projectDirectory || '',
    ).trim();

    if (!resolvedProjectId || !resolvedProjectDirectory) {
      throw new Error(
        'Project Context must contain projectId and projectDirectory.',
      );
    }

    return Object.freeze({
      projectId: resolvedProjectId,
      projectDirectory: path.resolve(resolvedProjectDirectory),
      projectFile: path.resolve(project.projectFile),
      name: String(project.name || '').trim(),
    });
  }

  #activateProject(projectFile, project) {
    const now = new Date().toISOString();
    const projectDirectory = path.dirname(projectFile);

    this.activeProject = {
      ...project,
      projectFile,
      projectDirectory,
    };

    const index = this.#readIndex();
    const recentEntry = {
      id: project.id,
      name: project.name,
      projectFile,
      projectDirectory,
      lastOpenedAt: now,
      updatedAt: project.updatedAt,
      currentStage: project.currentStage,
      available: true,
    };

    const recentProjects = [
      recentEntry,
      ...index.recentProjects.filter(
        (item) => path.resolve(item.projectFile) !== path.resolve(projectFile),
      ),
    ].slice(0, MAX_RECENT_PROJECTS);

    writeAtomicJson(this.indexPath, { recentProjects });
    return this.activeProject;
  }

  #readIndex() {
    const index = readJsonSafe(this.indexPath, { recentProjects: [] });
    return {
      recentProjects: Array.isArray(index?.recentProjects)
        ? index.recentProjects
        : [],
    };
  }

  #validateProjectName(name) {
    const value = String(name || '').trim();

    if (!value) {
      throw new Error('Project name is required.');
    }

    if (/[<>:"/\\|?*\u0000-\u001F]/.test(value) || value.endsWith('.')) {
      throw new Error('Project name contains invalid file name characters.');
    }

    return value;
  }
}

module.exports = {
  ProjectManager,
  PROJECT_FILE_NAME,
  PROJECT_SCHEMA_VERSION,
  DEFAULT_WORKFLOW_DEFINITION,
  normalizeWorkflowDefinition,
};
