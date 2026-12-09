'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  FLOW_NODE_SPECS,
  createDefaultPodcastFlowGraph,
} = require('../workflow-graph/graph-schema.cjs');
const { runWorkflowE2EMock } = require('./mock-workflow-runner.cjs');
const { buildInitialProjectTextSettings } = require('../project-text-model.cjs');

/**
 * Điều phối RPC cho Local MCP Bridge trong Electron Main Process.
 * Mọi thao tác nghiệp vụ đều gọi qua Domain Services dùng chung với UI
 * và gắn actor='mcp-agent', origin='mcp' để đảm bảo Semantic Parity.
 */
function createMcpBridgeMethods({
  app,
  domainEventBus = null,
  projectManager,
  projectFileService,
  scenarioLibraryService,
  speechProfileService = null,
  workflowService,
  conversationService = null,
  notificationService = null,
  webGatewayService,
  speechGatewayService,
  syncManager,
  durableExecutionStore,
  automationExecutionGuard,
  splitScriptIntoChunks,
  getProjectStorageSettings,
  getAutomationState,
  stopActiveAutomation,
  getMainWindow,
  getRendererConsoleErrors,
  defaultActor = 'mcp-agent',
  defaultOrigin = 'mcp',
}) {
  const resolveTargetProjectContext = (projectId = null) => {
    const normalizedId = String(projectId || '').trim();
    if (normalizedId) {
      return projectManager.resolveProjectContext(normalizedId);
    }

    const activeProject = projectManager.getActiveProject();
    if (!activeProject) {
      const error = new Error(
        'Chưa có Project nào được mở trên UI và không có projectId được truyền vào.',
      );
      error.code = 'NO_PROJECT_CONTEXT';
      throw error;
    }

    return Object.freeze({
      projectId: activeProject.id,
      projectDirectory: activeProject.projectDirectory,
      projectFile: activeProject.projectFile,
      name: activeProject.name,
    });
  };

  const assertWindowReady = () => {
    const win = getMainWindow?.();
    if (!win || win.isDestroyed()) {
      const error = new Error('Cửa sổ Electron UI chưa sẵn sàng hoặc đã bị đóng.');
      error.code = 'WINDOW_UNAVAILABLE';
      throw error;
    }
    return win;
  };

  return {
    async getSystemStatus() {
      const activeProject = projectManager.getActiveProject();
      const profilesData =
        speechProfileService?.getProfiles?.() ||
        syncManager?.getLocalSpeechProfiles?.() ||
        null;
      const gatewaySettings = webGatewayService?.getSettings?.() || null;
      return {
        appName: app?.getName?.() || 'daily-podcast-studio',
        version: app?.getVersion?.() || '1.0.0',
        pid: process.pid,
        platform: process.platform,
        activeProject: activeProject
          ? {
              id: activeProject.id,
              name: activeProject.name,
              projectDirectory: activeProject.projectDirectory,
            }
          : null,
        automation: getAutomationState?.() || { isRunning: false, owner: null },
        gatewaySettings,
        activeProfileName: profilesData?.activeProfileName || null,
        projectsDirectory: getProjectStorageSettings?.()?.projectsDirectory || '',
        windowReady: Boolean(getMainWindow?.() && !getMainWindow().isDestroyed()),
      };
    },

    // Web Gateway & Speech Profiles
    async getGatewaySettings() {
      return webGatewayService.getSettings();
    },

    async saveGatewaySettings(params = {}) {
      const updated = webGatewayService.saveSettings(params);
      domainEventBus?.emit?.({
        type: 'gateway.settings.changed',
        origin: defaultOrigin,
        actorId: 'mcp-agent',
        payload: { settings: updated },
      });
      return updated;
    },

    async checkGatewayHealth(params = {}) {
      return webGatewayService.checkHealth(params);
    },

    async listGatewayModels(params = {}) {
      return webGatewayService.listModels(params);
    },

    async listSpeechProfiles() {
      const data =
        speechProfileService?.getProfiles?.() ||
        syncManager?.getLocalSpeechProfiles?.() ||
        null;
      return {
        activeProfileName: data?.activeProfileName || null,
        profileNames: Object.keys(data?.profiles || {}),
        profiles: data?.profiles || {},
        profileSources: data?.profileSources || {},
      };
    },

    async saveSpeechProfile(params = {}) {
      if (!speechProfileService) {
        throw new Error('SpeechProfileService chưa sẵn sàng.');
      }
      return speechProfileService.saveProfile(params, { actor: defaultActor });
    },

    async deleteSpeechProfile(params = {}) {
      if (!speechProfileService) {
        throw new Error('SpeechProfileService chưa sẵn sàng.');
      }
      return speechProfileService.deleteProfile(params, { actor: defaultActor });
    },

    async setActiveSpeechProfile(params = {}) {
      if (!speechProfileService) {
        throw new Error('SpeechProfileService chưa sẵn sàng.');
      }
      return speechProfileService.setActiveProfile(params, { actor: defaultActor });
    },

    // Project & Project Files Sandbox
    async listProjects() {
      const recent = projectManager.getRecentProjects();
      const active = projectManager.getActiveProject();
      return {
        activeProjectId: active?.id || null,
        projectsDirectory: getProjectStorageSettings?.()?.projectsDirectory || '',
        projects: recent,
      };
    },

    async getActiveProject() {
      return projectManager.getActiveProject();
    },

    async getProject(params = {}) {
      const targetId = String(params.projectId || '').trim();
      if (!targetId) {
        const active = projectManager.getActiveProject();
        if (!active) {
          throw new Error('Không có Active Project và thiếu projectId.');
        }
        return active;
      }
      return projectManager.getProjectById(targetId);
    },

    async createProject(params = {}) {
      const name = String(params.name || '').trim();
      if (!name) {
        throw new Error('Tên dự án (name) không được để trống.');
      }
      const activateInUI = Boolean(params.activateInUI);
      const storage = getProjectStorageSettings?.() || {};
      const parentDir = String(
        params.parentDirectory || storage.projectsDirectory || '',
      ).trim();
      if (!parentDir) {
        throw new Error(
          'Chưa cấu hình thư mục chung chứa dự án và không truyền parentDirectory.',
        );
      }

      const resolvedParent = path.resolve(parentDir);
      fs.mkdirSync(resolvedParent, { recursive: true });
      const initialSettings = buildInitialProjectTextSettings(
        {
          textProvider: params.textProvider,
          textModel: params.textModel,
          textReasoning: params.textReasoning,
        },
        webGatewayService,
      );

      if (activateInUI) {
        const owner = automationExecutionGuard?.getOwner();
        if (owner) {
          throw new Error(
            `Project "${owner.projectId}" đang chạy ${owner.kind}. Không thể chuyển active project trên UI.`,
          );
        }
        const createdActive = projectManager.createProject({
          name,
          parentDirectory: resolvedParent,
          channel: params.channel || '',
          settings: initialSettings,
        });
        domainEventBus?.emit?.({
          type: 'project.list.changed',
          projectId: createdActive.id,
          entityId: createdActive.id,
          origin: defaultOrigin,
          actorId: 'mcp-agent',
          payload: {
            action: 'created',
            projectId: createdActive.id,
            projectName: createdActive.name,
          },
        });
        domainEventBus?.emit?.({
          type: 'project.activated',
          projectId: createdActive.id,
          entityId: createdActive.id,
          origin: defaultOrigin,
          actorId: 'mcp-agent',
          payload: { projectId: createdActive.id },
        });
        return createdActive;
      }

      // Tạo project mới mà không giành active project trên UI
      const prevActive = projectManager.getActiveProject();
      const created = projectManager.createProject({
        name,
        parentDirectory: resolvedParent,
        channel: params.channel || '',
        settings: initialSettings,
      });
      if (prevActive?.projectFile && fs.existsSync(prevActive.projectFile)) {
        projectManager.openProject(prevActive.projectFile);
      } else {
        projectManager.closeProject();
      }
      domainEventBus?.emit?.({
        type: 'project.list.changed',
        projectId: created.id,
        entityId: created.id,
        origin: defaultOrigin,
        actorId: 'mcp-agent',
        payload: {
          action: 'created',
          projectId: created.id,
          projectName: created.name,
        },
      });
      return created;
    },

    async cloneProject(params = {}) {
      const name = String(params.name || '').trim();
      if (!name) {
        throw new Error('Tên dự án mới (name) không được để trống.');
      }
      const activateInUI = Boolean(params.activateInUI);
      const copyFiles = Boolean(params.copyFiles);
      const keepStartValues = params.keepStartValues !== false;

      if (activateInUI) {
        const owner = automationExecutionGuard?.getOwner();
        if (owner) {
          throw new Error(
            `Project "${owner.projectId}" đang chạy ${owner.kind}. Không thể chuyển active project trên UI.`,
          );
        }
      }

      const storage = getProjectStorageSettings?.() || {};
      const parentDir = String(
        params.parentDirectory || storage.projectsDirectory || '',
      ).trim();
      if (!parentDir) {
        throw new Error(
          'Chưa cấu hình thư mục chung chứa dự án và không truyền parentDirectory.',
        );
      }
      const resolvedParent = path.resolve(parentDir);
      fs.mkdirSync(resolvedParent, { recursive: true });

      const prevActive = projectManager.getActiveProject();
      const cloned = projectManager.cloneProject({
        sourceProjectFile: params.sourceProjectFile || null,
        sourceProjectId: params.sourceProjectId || null,
        name,
        parentDirectory: resolvedParent,
        channel: params.channel !== undefined ? params.channel : undefined,
        copyFiles,
        activate: activateInUI,
      });

      let flowSummary = null;
      try {
        flowSummary = workflowService.cloneProjectFlows(
          {
            sourceProjectId: cloned.clonedFromProjectId,
            targetProjectId: cloned.id,
            resetStartValues: !keepStartValues,
          },
          { actor: defaultActor, origin: defaultOrigin },
        );
      } catch (error) {
        try {
          fs.rmSync(cloned.projectDirectory, { recursive: true, force: true });
        } catch {
          // Bỏ qua lỗi xóa thư mục khi rollback
        }
        try {
          projectManager.removeRecentProject(cloned.projectFile);
        } catch {
          // Bỏ qua lỗi xóa recent index khi rollback
        }
        if (activateInUI) {
          if (prevActive?.projectFile && fs.existsSync(prevActive.projectFile)) {
            projectManager.openProject(prevActive.projectFile);
          } else {
            projectManager.closeProject();
          }
        }
        throw error;
      }

      domainEventBus?.emit?.({
        type: 'project.list.changed',
        projectId: cloned.id,
        entityId: cloned.id,
        origin: defaultOrigin,
        actorId: defaultActor,
        payload: {
          action: 'cloned',
          sourceProjectId: cloned.clonedFromProjectId || null,
          projectId: cloned.id,
          projectName: cloned.name,
          clonedFlowsCount: flowSummary?.clonedCount ?? 0,
        },
      });

      if (activateInUI) {
        domainEventBus?.emit?.({
          type: 'project.activated',
          projectId: cloned.id,
          entityId: cloned.id,
          origin: defaultOrigin,
          actorId: defaultActor,
          payload: { projectId: cloned.id },
        });
      }

      return {
        ...cloned,
        clonedFlowsCount: flowSummary?.clonedCount ?? 0,
      };
    },

    async updateProjectChannel(params = {}) {
      const result = projectManager.updateProjectChannel(params);
      domainEventBus?.emit?.({
        type: 'project.list.changed',
        projectId: result.project?.id || null,
        entityId: result.project?.id || null,
        origin: defaultOrigin,
        actorId: defaultActor,
        payload: {
          action: 'channel-updated',
          projectId: result.project?.id || null,
          channel: result.project?.channel || '',
        },
      });
      return result;
    },

    async renameProject(params = {}) {
      const active = projectManager.getActiveProject();
      const targetId = String(params.projectId || '').trim() || (!params.projectFile ? active?.id : '');
      const result = projectManager.renameProject({
        projectFile: params.projectFile || null,
        projectId: targetId || null,
        name: params.name,
      });
      const updatedActive = projectManager.getActiveProject();
      domainEventBus?.emit?.({
        type: 'project.list.changed',
        projectId: result.project?.id || null,
        entityId: result.project?.id || null,
        origin: defaultOrigin,
        actorId: defaultActor,
        payload: {
          action: 'renamed',
          projectId: result.project?.id || null,
          name: result.project?.name || '',
        },
      });
      if (updatedActive && result.project?.id && updatedActive.id === result.project.id) {
        domainEventBus?.emit?.({
          type: 'project.updated',
          projectId: updatedActive.id,
          entityId: updatedActive.id,
          origin: defaultOrigin,
          actorId: defaultActor,
          payload: { project: updatedActive },
        });
      }
      return result;
    },

    async saveProjectSettings(params = {}) {
      const ctx = resolveTargetProjectContext(params.projectId);
      const settingsPatch = {};
      if (params.textProvider !== undefined) settingsPatch.textProvider = params.textProvider;
      if (params.textModel !== undefined) settingsPatch.textModel = params.textModel;
      if (params.textReasoning !== undefined) settingsPatch.textReasoning = params.textReasoning;

      const updated = projectManager.saveProjectSettingsById(
        ctx.projectId,
        settingsPatch,
      );
      domainEventBus?.emit?.({
        type: 'project.updated',
        projectId: updated.id,
        entityId: updated.id,
        origin: defaultOrigin,
        actorId: defaultActor,
        payload: { project: updated },
      });
      return updated;
    },

    async openProject(params = {}) {
      const activateInUI = Boolean(params.activateInUI);
      let projectFile = params.projectFile ? String(params.projectFile).trim() : '';

      if (!projectFile && params.projectId) {
        const found = projectManager.getProjectById(params.projectId);
        projectFile = found.projectFile;
      }

      if (!projectFile) {
        throw new Error('Cần truyền projectId hoặc projectFile.');
      }

      if (!activateInUI) {
        if (params.projectId) {
          return projectManager.getProjectById(params.projectId);
        }
        const project = JSON.parse(fs.readFileSync(path.resolve(projectFile), 'utf8'));
        return {
          ...project,
          projectFile: path.resolve(projectFile),
          projectDirectory: path.dirname(path.resolve(projectFile)),
          note: 'Đọc metadata ở chế độ background (activateInUI=false), không làm thay đổi UI.',
        };
      }

      const targetProject = JSON.parse(fs.readFileSync(path.resolve(projectFile), 'utf8'));
      const owner = automationExecutionGuard?.getOwner();
      if (owner && owner.projectId !== targetProject?.id) {
        throw new Error(
          `Project "${owner.projectId}" đang chạy ${owner.kind}. Hãy dừng automation trước khi đổi Active Project.`,
        );
      }

      const opened = projectManager.openProject(projectFile);
      domainEventBus?.emit?.({
        type: 'project.activated',
        projectId: opened.id,
        entityId: opened.id,
        origin: defaultOrigin,
        actorId: 'mcp-agent',
        payload: { projectId: opened.id },
      });
      return opened;
    },

    async closeProject(params = {}) {
      const owner = automationExecutionGuard?.getOwner();
      if (owner) {
        if (params.stopAutomation !== true) {
          return {
            closed: false,
            requiresConfirmation: true,
            automation: getAutomationState?.(),
          };
        }
        await stopActiveAutomation?.(
          Math.max(1000, Math.min(60000, Number(params.timeoutMs) || 15000)),
        );
      }
      const res = projectManager.closeProject();
      domainEventBus?.emit?.({
        type: 'project.closed',
        origin: defaultOrigin,
        actorId: 'mcp-agent',
        payload: {},
      });
      return res;
    },

    async listProjectFiles(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return projectFileService.listDirectory(
        String(params.relativePath || ''),
        projectContext,
      );
    },

    async readProjectFile(params = {}) {
      if (!params.relativePath) {
        throw new Error('Thiếu relativePath của tệp cần đọc.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return projectFileService.readTextFile(
        String(params.relativePath),
        projectContext,
      );
    },

    async writeProjectFile(params = {}) {
      if (!params.relativePath) {
        throw new Error('Thiếu relativePath của tệp cần ghi.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      const written = projectFileService.writeTextFile(
        String(params.relativePath),
        String(params.content ?? ''),
        projectContext,
      );
      domainEventBus?.emit?.({
        type: 'project.files.changed',
        projectId: projectContext.projectId,
        entityId: String(params.relativePath),
        origin: defaultOrigin,
        actorId: 'mcp-agent',
        payload: { relativePath: String(params.relativePath) },
      });
      return written;
    },

    // Scenario Library (Single Domain Authority)
    async listScenarios() {
      return scenarioLibraryService.listScenarios();
    },

    async getScenario(params = {}) {
      const scenarioId = String(params.scenarioId || params.id || '').trim();
      if (!scenarioId) {
        throw new Error('Thiếu scenarioId.');
      }
      const scenario = scenarioLibraryService.getScenario(scenarioId);
      if (!scenario) {
        const error = new Error(`Không tìm thấy kịch bản "${scenarioId}".`);
        error.code = 'NOT_FOUND';
        throw error;
      }
      return scenario;
    },

    async createScenario(params = {}) {
      return scenarioLibraryService.createScenario(params, { actor: defaultActor });
    },

    async updateScenario(params = {}) {
      return scenarioLibraryService.updateScenario(params, { actor: defaultActor });
    },

    async archiveScenario(params = {}) {
      return scenarioLibraryService.archiveScenario(
        {
          id: params.scenarioId || params.id,
          expectedUpdateTime: params.expectedUpdateTime,
        },
        { actor: defaultActor },
      );
    },

    // Workflow Graph Schema, Draft & Execution
    async getFlowNodeSpecs() {
      return {
        nodeSpecs: FLOW_NODE_SPECS,
        defaultTemplate: createDefaultPodcastFlowGraph(),
      };
    },

    async listWorkflowDefinitions() {
      return workflowService.listDefinitions();
    },

    async getWorkflowDraft(params = {}) {
      return workflowService.getDraft(
        params.definitionId || 'default-podcast-flow',
        params.draftVersion || 1,
      );
    },

    async saveWorkflowDraft(params = {}) {
      return workflowService.saveDraft(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async publishWorkflow(params = {}) {
      return workflowService.publishDefinition(
        {
          definitionId: params.definitionId || 'default-podcast-flow',
          draftVersion: params.draftVersion || 1,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async listProjectFlows(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.listProjectFlows(projectContext.projectId);
    },

    async getProjectFlow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.getProjectFlow(
        projectContext.projectId,
        params.flowId || null,
      );
    },

    async createProjectFlow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.createProjectFlow(
        {
          ...params,
          projectId: projectContext.projectId,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async renameProjectFlow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.renameProjectFlow(
        {
          ...params,
          projectId: projectContext.projectId,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async duplicateProjectFlow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.duplicateProjectFlow(
        {
          ...params,
          projectId: projectContext.projectId,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async deleteProjectFlow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.deleteProjectFlow(
        {
          ...params,
          projectId: projectContext.projectId,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async saveProjectFlow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.saveProjectFlow(
        {
          ...params,
          projectId: projectContext.projectId,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async applyLibraryFlowToProject(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.applyLibraryFlowToProject(
        {
          ...params,
          projectId: projectContext.projectId,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async createLibraryFlow(params = {}) {
      return workflowService.createLibraryFlow(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async updateLibraryFlow(params = {}) {
      return workflowService.updateLibraryFlow(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async duplicateLibraryFlow(params = {}) {
      return workflowService.duplicateLibraryFlow(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async deleteLibraryFlow(params = {}) {
      return workflowService.deleteLibraryFlow(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async exportLibraryFlows(params = {}) {
      return workflowService.exportLibraryFlows({
        ...params,
        appVersion: app?.getVersion?.() || null,
      });
    },

    async importLibraryFlows(params = {}) {
      return workflowService.importLibraryFlows(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async saveProjectFlowToLibrary(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.saveProjectFlowToLibrary(
        {
          ...params,
          projectId: projectContext.projectId,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async startWorkflow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.startWorkflow(
        {
          projectContext,
          flowId: params.flowId ?? null,
          graph: params.graph || null,
          definitionId: params.definitionId ?? null,
          definitionVersion: params.definitionVersion ?? null,
          inputVariables: params.inputVariables || {},
          awaitCompletion: Boolean(params.awaitCompletion),
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async getWorkflowQueue(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.getWorkflowQueue(projectContext.projectId);
    },

    async enqueueWorkflowFlow(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.enqueueProjectFlow(
        {
          projectContext,
          flowId: params.flowId ?? null,
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async removeWorkflowQueueItem(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.removeQueueItem(projectContext.projectId, params.queueId);
    },

    async clearWorkflowQueue(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.clearQueue(projectContext.projectId);
    },

    async resumeWorkflowQueue(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.resumeQueue({ projectContext });
    },

    async cancelWorkflow(params = {}) {
      if (!params.instanceId) {
        throw new Error('Thiếu instanceId cần hủy.');
      }
      return workflowService.cancelWorkflow(String(params.instanceId));
    },

    async getWorkflowState(params = {}) {
      if (!params.instanceId) {
        throw new Error('Thiếu instanceId.');
      }
      const state = workflowService.getWorkflowState(String(params.instanceId));
      if (!state) {
        const error = new Error(`Không tìm thấy workflow instance "${params.instanceId}".`);
        error.code = 'NOT_FOUND';
        throw error;
      }
      return state;
    },

    async getLatestProjectWorkflowState(params = {}) {
      const projectContext = resolveTargetProjectContext(params.projectId);
      return workflowService.getLatestProjectWorkflowState(
        projectContext.projectId,
        params.flowId || null,
      );
    },

    async getWorkflowLogs(params = {}) {
      const instanceId = String(params.instanceId || '').trim();
      if (!instanceId) {
        throw new Error('Thiếu instanceId để truy vấn log.');
      }
      const state = workflowService.getWorkflowState(instanceId);
      const taskExecutions = durableExecutionStore.listTaskExecutions({
        processInstanceId: instanceId,
        limit: Math.max(1, Math.min(200, Number(params.limit) || 100)),
      });
      const eventsByExecution = {};
      const artifactsByExecution = {};
      for (const task of taskExecutions) {
        eventsByExecution[task.executionId] =
          durableExecutionStore.listExecutionEvents(task.executionId);
        artifactsByExecution[task.executionId] =
          durableExecutionStore.listArtifactsByExecution(task.executionId);
      }
      return {
        instance: state?.instance || null,
        nodeStates: state?.nodeStates || [],
        taskExecutions,
        eventsByExecution,
        artifactsByExecution,
      };
    },

    async completeUserTask(params = {}) {
      return workflowService.completeUserTask(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async refineHumanReviewImage(params = {}) {
      if (!params.instanceId || !String(params.prompt || '').trim()) {
        throw new Error('Cần truyền instanceId và prompt để chỉnh sửa ảnh.');
      }
      return workflowService.refineHumanReviewImage(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async selectHumanReviewImage(params = {}) {
      if (!params.instanceId || !String(params.relativePath || '').trim()) {
        throw new Error('Cần truyền instanceId và relativePath để chọn ảnh Bản chốt.');
      }
      return workflowService.selectHumanReviewImage(params, {
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async retryIteration(params = {}) {
      if (!params.instanceId || !params.forEachNodeId) {
        throw new Error('Cần truyền instanceId và forEachNodeId để retry phần tử.');
      }
      const hasIndices =
        Array.isArray(params.itemIndices) && params.itemIndices.length > 0;
      const hasSingleIndex =
        params.itemIndex !== undefined && params.itemIndex !== null;
      if (!hasIndices && !hasSingleIndex) {
        throw new Error('Cần truyền itemIndex hoặc itemIndices để retry phần tử.');
      }
      return workflowService.retryIteration(
        {
          instanceId: String(params.instanceId),
          forEachNodeId: String(params.forEachNodeId),
          ...(hasSingleIndex ? { itemIndex: Number(params.itemIndex) } : {}),
          ...(hasIndices
            ? { itemIndices: params.itemIndices.map((idx) => Number(idx)) }
            : {}),
          awaitCompletion: Boolean(params.awaitCompletion),
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    async retryNode(params = {}) {
      if (!params.instanceId || !params.nodeId) {
        throw new Error('Cần truyền instanceId và nodeId để chạy lại từ block.');
      }
      return workflowService.retryNode(
        {
          instanceId: String(params.instanceId),
          nodeId: String(params.nodeId),
          updatedGraph: params.updatedGraph || null,
          awaitCompletion: Boolean(params.awaitCompletion),
        },
        { actor: defaultActor, origin: defaultOrigin },
      );
    },

    // Project Conversations (Single Domain Authority)
    async listConversations(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.listConversations(projectContext, {
        includeBatch: params.includeBatch !== false,
        search: params.search || '',
      });
    },

    async getConversation(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      const result = conversationService.getConversation(projectContext, {
        conversationUid: params.conversationUid || null,
        gatewayConversationKey: params.gatewayConversationKey || null,
      });
      if (!result) {
        throw new Error('Không tìm thấy hội thoại tương ứng.');
      }
      return result;
    },

    async createConversation(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.createConversation(projectContext, {
        title: params.title,
        setPrimary: Boolean(params.setPrimary),
        kind: params.kind || 'manual',
        model: params.model,
        reasoning: params.reasoning,
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async sendConversationMessage(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.sendMessage(projectContext, {
        conversationUid: params.conversationUid,
        gatewayConversationKey: params.gatewayConversationKey,
        prompt: params.prompt,
        model: params.model,
        reasoning: params.reasoning,
        sourceType: params.sourceType || 'manual-chat',
        instanceId: params.instanceId || null,
        nodeId: params.nodeId || null,
        idempotencyKey: params.idempotencyKey || null,
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async cancelConversationMessage(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.cancelMessage(projectContext, {
        conversationUid: params.conversationUid,
      });
    },

    async setPrimaryConversation(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.setPrimaryConversation(projectContext, {
        conversationUid: params.conversationUid,
        expectedRevision: params.expectedRevision,
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async renameConversation(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.renameConversation(projectContext, {
        conversationUid: params.conversationUid,
        title: params.title,
        expectedRevision: params.expectedRevision,
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async deleteConversation(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.deleteConversation(projectContext, {
        conversationUid: params.conversationUid,
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    async recoverConversationContext(params = {}) {
      if (!conversationService) {
        throw new Error('ConversationService chưa sẵn sàng.');
      }
      const projectContext = resolveTargetProjectContext(params.projectId);
      return conversationService.recoverConversationContext(projectContext, {
        conversationUid: params.conversationUid,
        contextText: params.contextText,
        followUpPrompt: params.followUpPrompt,
        model: params.model,
        reasoning: params.reasoning,
        sourceType: params.sourceType || 'human-review-chat',
        instanceId: params.instanceId || null,
        nodeId: params.nodeId || null,
        actor: defaultActor,
        origin: defaultOrigin,
      });
    },

    // Step 2 helper (standalone test/utility)
    async stepSplitScript(params = {}) {
      let scriptText = String(params.scriptText || '');
      if (!scriptText && params.scriptRelativePath) {
        const projectContext = resolveTargetProjectContext(params.projectId);
        const file = projectFileService.readTextFile(
          String(params.scriptRelativePath),
          projectContext,
        );
        scriptText = file.content || '';
      }
      if (!scriptText.trim()) {
        throw new Error('Cần truyền scriptText hoặc scriptRelativePath hợp lệ.');
      }
      const chunks = splitScriptIntoChunks(scriptText, {
        ...(Number(params.chunkCount) > 0 ? { chunkCount: Number(params.chunkCount) } : {}),
        overlapLines: Number(params.overlapLines) || 0,
        ...(Array.isArray(params.regexRules) ? { regexRules: params.regexRules } : {}),
      });
      return {
        chunks,
        totalChunks: chunks.length,
      };
    },

    // Notifications (Single Domain Authority — không tự cướp focus UI)
    async sendNotification(params = {}) {
      if (!notificationService) {
        throw new Error('NotificationService chưa sẵn sàng.');
      }
      const title = String(params.title || '').trim();
      const message = String(params.message || '').trim();
      if (!title && !message) {
        throw new Error('Cần truyền ít nhất `title` hoặc `message`.');
      }
      let targetProjectId = params.projectId ? String(params.projectId).trim() : null;
      if (!targetProjectId) {
        targetProjectId = projectManager.getActiveProject()?.id || null;
      }
      return notificationService.notify({
        ruleKey: 'mcp.agent',
        category: params.category || 'mcp',
        eventType: 'mcp.notification',
        level: params.level || 'info',
        title: title || 'Thông báo từ AI Agent',
        message,
        projectId: targetProjectId,
        source: 'mcp',
        origin: defaultOrigin,
        actorId: 'mcp-agent',
        channels: Array.isArray(params.channels) ? params.channels : undefined,
        dedupeKey: params.dedupeKey || undefined,
        actionTarget: params.actionTarget || undefined,
        waitForExternal: true,
      });
    },

    async listNotifications(params = {}) {
      if (!notificationService) {
        throw new Error('NotificationService chưa sẵn sàng.');
      }
      return notificationService.listNotifications({
        unreadOnly: Boolean(params.unreadOnly),
        projectId: params.projectId || null,
        category: params.category || null,
        limit: params.limit ?? 50,
      });
    },

    async markNotificationRead(params = {}) {
      if (!notificationService) {
        throw new Error('NotificationService chưa sẵn sàng.');
      }
      if (params.markAll === true) {
        return notificationService.markAllRead({
          projectId: params.projectId || null,
          origin: defaultOrigin,
          actorId: 'mcp-agent',
        });
      }
      if (!params.notificationId) {
        throw new Error('Cần truyền `notificationId` hoặc đặt `markAll: true`.');
      }
      return notificationService.markRead(params.notificationId, {
        origin: defaultOrigin,
        actorId: 'mcp-agent',
      });
    },

    // Self-Test & UI Verification
    async runWorkflowMock(params = {}) {
      return runWorkflowE2EMock(params);
    },

    async captureScreenshot() {
      const win = assertWindowReady();
      const image = await win.webContents.capturePage();
      const png = image.toPNG();
      const size = image.getSize();
      return {
        mimeType: 'image/png',
        width: size.width,
        height: size.height,
        data: png.toString('base64'),
      };
    },

    async inspectUiDom(params = {}) {
      const win = assertWindowReady();
      const switchSurface = params.navigateTo
        ? String(params.navigateTo).trim()
        : '';

      if (switchSurface) {
        await win.webContents.executeJavaScript(`
          (() => {
            const btn = document.querySelector('button[data-surface-id=${JSON.stringify(switchSurface)}]');
            if (btn) btn.click();
          })()
        `);
        await new Promise((r) => setTimeout(r, 150));
      }

      const domSnapshot = await win.webContents.executeJavaScript(`
        (() => {
          const activeNav = document.querySelector('.dps-sidebar-item.dps-is-active');
          const projectTitle = document.querySelector('.dps-sidebar-project strong')?.textContent || null;
          const nodes = Array.from(document.querySelectorAll('.react-flow__node')).map((el) => {
            const rect = el.getBoundingClientRect();
            const handles = Array.from(el.querySelectorAll('.react-flow__handle')).map((h) => ({
              id: h.getAttribute('data-handleid'),
              pos: h.getAttribute('data-handlepos'),
            }));
            return {
              id: el.getAttribute('data-id'),
              text: el.textContent?.slice(0, 140) || '',
              rect: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
              handles,
            };
          });
          const edges = document.querySelectorAll('.react-flow__edge').length;
          const searchDialogOpen = Boolean(document.querySelector('[role="dialog"][aria-label="Search for blocks"]'));
          const inspectorOpen = Boolean(document.querySelector('aside'));
          return {
            title: document.title,
            activeSurface: activeNav?.getAttribute('data-surface-id') || null,
            activeProjectName: projectTitle,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            flow: {
              nodeCount: nodes.length,
              edgeCount: edges,
              searchDialogOpen,
              inspectorOpen,
              nodes,
            },
          };
        })()
      `);

      return {
        ...domSnapshot,
        rendererConsoleErrors: getRendererConsoleErrors?.() || [],
      };
    },
  };
}

module.exports = {
  createMcpBridgeMethods,
};
