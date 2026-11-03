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

function createEmptyWorkflow() {
  return {
    audioScriptFileKey: undefined,
    variableDefinitions: {},
    variables: {},
    files: {},
    tasks: [],
  };
}

function normalizeWorkflow(workflow) {
  const source =
    workflow && typeof workflow === 'object'
      ? workflow
      : {};

  return {
    ...(typeof source.templateId === 'string' && source.templateId
      ? { templateId: source.templateId }
      : {}),
    ...(typeof source.templateName === 'string' && source.templateName
      ? { templateName: source.templateName }
      : {}),
    ...(typeof source.audioScriptFileKey === 'string' &&
    source.audioScriptFileKey
      ? { audioScriptFileKey: source.audioScriptFileKey }
      : {}),
    variableDefinitions:
      source.variableDefinitions &&
      typeof source.variableDefinitions === 'object' &&
      !Array.isArray(source.variableDefinitions)
        ? source.variableDefinitions
        : {},
    variables:
      source.variables &&
      typeof source.variables === 'object' &&
      !Array.isArray(source.variables)
        ? source.variables
        : {},
    files:
      source.files &&
      typeof source.files === 'object' &&
      !Array.isArray(source.files)
        ? source.files
        : {},
    tasks: Array.isArray(source.tasks)
      ? source.tasks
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
      : [],
  };
}

class ProjectManager {
  constructor(userDataPath) {
    this.indexPath = path.join(userDataPath, PROJECTS_INDEX_FILE_NAME);
    this.activeProject = null;
  }

  createProject({ name, parentDirectory }) {
    const projectName = this.#validateProjectName(name);
    const rootDirectory = path.resolve(parentDirectory);
    const projectDirectory = path.join(rootDirectory, projectName);
    const projectFile = path.join(projectDirectory, PROJECT_FILE_NAME);

    if (fs.existsSync(projectDirectory)) {
      throw new Error(`Project directory already exists: ${projectDirectory}`);
    }

    fs.mkdirSync(path.join(projectDirectory, 'script'), { recursive: true });
    fs.mkdirSync(path.join(projectDirectory, 'audio', 'chunks'), { recursive: true });
    fs.mkdirSync(path.join(projectDirectory, 'audio', 'merged'), { recursive: true });
    fs.mkdirSync(path.join(projectDirectory, 'subtitles'), { recursive: true });
    fs.mkdirSync(path.join(projectDirectory, 'exports'), { recursive: true });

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
      workflow: createEmptyWorkflow(),
    };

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
      workflow: normalizeWorkflow(project.workflow),
    };

    if (
      project.schemaVersion !== PROJECT_SCHEMA_VERSION ||
      !project.workflow
    ) {
      migratedProject.updatedAt = new Date().toISOString();
      writeAtomicJson(projectFile, migratedProject);
    }

    return this.#activateProject(projectFile, migratedProject);
  }

  closeProject() {
    this.activeProject = null;
    return true;
  }

  getActiveProject() {
    return this.activeProject;
  }

  saveWorkflow(workflow) {
    if (!this.activeProject) {
      throw new Error('No active project.');
    }

    const updatedProject = {
      ...this.activeProject,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      workflow: normalizeWorkflow(workflow),
    };

    const projectFile = updatedProject.projectFile;
    const projectDirectory = updatedProject.projectDirectory;
    const persistedProject = { ...updatedProject };

    delete persistedProject.projectFile;
    delete persistedProject.projectDirectory;

    writeAtomicJson(projectFile, persistedProject);

    return this.#activateProject(projectFile, persistedProject);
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
};
