const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  writeAtomicJson,
  readJsonSafe,
} = require('./atomic-file.cjs');
const {
  normalizeTextProvider,
  extractTextProviderFromModel,
  normalizeReasoningOrEmpty,
  assertModelMatchesLockedProvider,
} = require('./project-text-model.cjs');

const PROJECT_FILE_NAME = 'project.json';
const PROJECTS_INDEX_FILE_NAME = 'projects-index.json';
const PROJECT_SCHEMA_VERSION = 2;
const MAX_RECENT_PROJECTS = 200;
const MAX_CHANNEL_NAME_LENGTH = 60;

function normalizeChannelName(value) {
  return String(value ?? '').trim().slice(0, MAX_CHANNEL_NAME_LENGTH);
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
  constructor(userDataPath) {
    this.indexPath = path.join(userDataPath, PROJECTS_INDEX_FILE_NAME);
    this.activeProject = null;
  }

  createProject({
    name,
    parentDirectory,
    channel = '',
    settings = {},
  }) {
    const projectName = this.#validateProjectName(name);
    const normalizedChannel = normalizeChannelName(channel);
    const rootDirectory = path.resolve(parentDirectory);
    const projectDirectory = path.join(rootDirectory, projectName);
    const projectFile = path.join(projectDirectory, PROJECT_FILE_NAME);

    if (fs.existsSync(projectDirectory)) {
      throw new Error(`Project directory already exists: ${projectDirectory}`);
    }

    const now = new Date().toISOString();
    const initialSettings = this.#normalizeProjectTextSettings(settings, {});
    const project = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: crypto.randomUUID(),
      name: projectName,
      channel: normalizedChannel,
      createdAt: now,
      updatedAt: now,
      currentStage: 'workflow',
      paths: {
        sourceScript: 'script/source.txt',
        processedScript: 'script/processed.txt',
        chunkAudioDirectory: 'audio/chunks',
        mergedAudio: 'audio/merged/final.wav',
        subtitlesDirectory: 'subtitles',
        exportsDirectory: 'exports',
      },
      settings: initialSettings,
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
    };

    if (
      project.schemaVersion !== PROJECT_SCHEMA_VERSION ||
      JSON.stringify(project.paths || {}) !==
        JSON.stringify(migratedProject.paths)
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

  saveSettings(settings) {
    if (!this.activeProject) {
      throw new Error('No active project.');
    }

    const nextSettings = this.#normalizeProjectTextSettings(
      settings,
      this.activeProject.settings || {},
    );
    const updatedProject = {
      ...this.activeProject,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      settings: nextSettings,
    };

    const projectFile = updatedProject.projectFile;
    const persistedProject = { ...updatedProject };

    delete persistedProject.projectFile;
    delete persistedProject.projectDirectory;

    writeAtomicJson(projectFile, persistedProject);

    return this.#activateProject(projectFile, persistedProject);
  }

  saveProjectSettingsById(projectId, settings) {
    const cleanId = String(projectId || '').trim();
    if (!cleanId || (this.activeProject && this.activeProject.id === cleanId)) {
      return this.saveSettings(settings);
    }

    const targetProject = this.getProjectById(cleanId);
    const nextSettings = this.#normalizeProjectTextSettings(
      settings,
      targetProject.settings || {},
    );
    const updatedProject = {
      ...targetProject,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      settings: nextSettings,
    };

    const projectFile = updatedProject.projectFile;
    const projectDirectory = updatedProject.projectDirectory;
    const persistedProject = { ...updatedProject };
    delete persistedProject.projectFile;
    delete persistedProject.projectDirectory;

    writeAtomicJson(projectFile, persistedProject);
    return {
      ...persistedProject,
      projectFile,
      projectDirectory,
    };
  }

  getRecentProjects() {
    const index = this.#readIndex();
    let changed = false;

    const projects = index.recentProjects.map((item) => {
      const available = fs.existsSync(item.projectFile);
      if (item.available !== available) changed = true;

      let channel = item.channel;
      if (channel === undefined) {
        if (available) {
          const fileData = readJsonSafe(item.projectFile, null);
          channel = normalizeChannelName(fileData?.channel);
        } else {
          channel = '';
        }
        changed = true;
      } else {
        const normalized = normalizeChannelName(channel);
        if (normalized !== channel) {
          channel = normalized;
          changed = true;
        }
      }

      return { ...item, channel, available };
    });

    if (changed) {
      writeAtomicJson(this.indexPath, { recentProjects: projects });
    }

    return projects;
  }

  updateProjectChannel({
    projectFile = null,
    projectId = null,
    channel = '',
  } = {}) {
    const index = this.#readIndex();
    const normalizedFile = projectFile ? path.resolve(String(projectFile)) : '';
    const normalizedId = String(projectId || '').trim();

    const targetIdx = index.recentProjects.findIndex((item) => {
      if (normalizedFile && item.projectFile) {
        if (path.resolve(item.projectFile) === normalizedFile) return true;
      }
      if (normalizedId && String(item.id || '').trim() === normalizedId) {
        return true;
      }
      return false;
    });

    if (targetIdx === -1) {
      throw new Error('Không tìm thấy dự án cần cập nhật kênh.');
    }

    const entry = index.recentProjects[targetIdx];
    const nextChannel = normalizeChannelName(channel);
    const available = Boolean(entry.projectFile && fs.existsSync(entry.projectFile));

    if (available) {
      const fileData = readJsonSafe(entry.projectFile, null);
      if (fileData && typeof fileData === 'object') {
        writeAtomicJson(entry.projectFile, {
          ...fileData,
          channel: nextChannel,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const updatedEntry = {
      ...entry,
      channel: nextChannel,
      available,
    };
    const nextRecent = [...index.recentProjects];
    nextRecent[targetIdx] = updatedEntry;
    writeAtomicJson(this.indexPath, { recentProjects: nextRecent });

    if (
      this.activeProject &&
      ((this.activeProject.projectFile &&
        entry.projectFile &&
        path.resolve(this.activeProject.projectFile) === path.resolve(entry.projectFile)) ||
        (this.activeProject.id && entry.id && this.activeProject.id === entry.id))
    ) {
      this.activeProject = {
        ...this.activeProject,
        channel: nextChannel,
      };
    }

    return {
      project: updatedEntry,
      recentProjects: this.getRecentProjects(),
    };
  }

  removeMissingRecentProjects() {
    const index = this.#readIndex();
    const recentProjects = index.recentProjects.filter(
      (item) => Boolean(item?.projectFile && fs.existsSync(item.projectFile)),
    );

    writeAtomicJson(this.indexPath, { recentProjects });
    return this.getRecentProjects();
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
    };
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
      channel: normalizeChannelName(project.channel),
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

  #normalizeProjectTextSettings(incomingSettings = {}, existingSettings = {}) {
    const incoming =
      incomingSettings && typeof incomingSettings === 'object'
        ? incomingSettings
        : {};
    const existing =
      existingSettings && typeof existingSettings === 'object'
        ? existingSettings
        : {};
    const next = { ...existing, ...incoming };

    const touchesTextConfig =
      Object.prototype.hasOwnProperty.call(incoming, 'textProvider') ||
      Object.prototype.hasOwnProperty.call(incoming, 'textModel') ||
      Object.prototype.hasOwnProperty.call(incoming, 'textReasoning');
    if (!touchesTextConfig) {
      return next;
    }

    const existingLockedProvider = normalizeTextProvider(existing.textProvider);
    const reqProvider = normalizeTextProvider(incoming.textProvider);
    const hasModelKey = Object.prototype.hasOwnProperty.call(incoming, 'textModel');
    const reqModel = hasModelKey ? String(incoming.textModel || '').trim() : undefined;
    const hasReasoningKey = Object.prototype.hasOwnProperty.call(
      incoming,
      'textReasoning',
    );
    const rawReasoning = hasReasoningKey
      ? String(incoming.textReasoning || '').trim()
      : '';
    const reqReasoning = hasReasoningKey
      ? normalizeReasoningOrEmpty(rawReasoning)
      : undefined;

    if (hasReasoningKey && rawReasoning && !reqReasoning) {
      const err = new Error(
        `Mức reasoning "${rawReasoning}" không hợp lệ (chỉ hỗ trợ low, medium, high).`,
      );
      err.code = 'INVALID_REASONING';
      throw err;
    }

    if (existingLockedProvider) {
      if (reqProvider && reqProvider !== existingLockedProvider) {
        const err = new Error(
          `Dự án đã khóa Text Provider "${existingLockedProvider}". Không thể đổi sang "${reqProvider}"; hãy tạo dự án mới nếu muốn dùng provider khác.`,
        );
        err.code = 'PROJECT_PROVIDER_LOCKED';
        throw err;
      }
      if (reqModel) {
        assertModelMatchesLockedProvider({
          lockedProvider: existingLockedProvider,
          model: reqModel,
          contextLabel: 'cài đặt dự án',
        });
      }
      next.textProvider = existingLockedProvider;
    } else {
      const inferredProvider =
        reqProvider || (reqModel ? extractTextProviderFromModel(reqModel) : '');
      if (reqProvider && reqModel) {
        assertModelMatchesLockedProvider({
          lockedProvider: reqProvider,
          model: reqModel,
          contextLabel: 'cài đặt dự án',
        });
      }
      if (inferredProvider) {
        next.textProvider = inferredProvider;
      } else {
        delete next.textProvider;
      }
    }

    if (hasModelKey) {
      if (reqModel) {
        next.textModel = reqModel;
      } else {
        delete next.textModel;
      }
    }

    if (hasReasoningKey) {
      if (reqReasoning) {
        next.textReasoning = reqReasoning;
      } else {
        delete next.textReasoning;
      }
    }

    return next;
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
  MAX_RECENT_PROJECTS,
  normalizeChannelName,
};
