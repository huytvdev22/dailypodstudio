const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  writeAtomicJson,
  readJsonSafe,
} = require('./atomic-file.cjs');

const PROJECT_FILE_NAME = 'project.json';
const PROJECTS_INDEX_FILE_NAME = 'projects-index.json';
const PROJECT_SCHEMA_VERSION = 1;
const MAX_RECENT_PROJECTS = 20;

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

    if (project.schemaVersion !== PROJECT_SCHEMA_VERSION) {
      throw new Error(
        `Unsupported project schema version: ${project.schemaVersion}`,
      );
    }

    return this.#activateProject(projectFile, project);
  }

  closeProject() {
    this.activeProject = null;
    return true;
  }

  getActiveProject() {
    return this.activeProject;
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
