// electron/main.cjs
// Tuân thủ toàn diện design.md: Window Chrome, PowerSaveBlocker, CDP Port, Preload IPC Bridge
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  protocol,
  shell,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const { PodcastPowerController } = require('./power-controller.cjs');
const { WindowStateManager } = require('./window-state.cjs');
const { AuthManager } = require('./auth.cjs');
const { FirestoreSyncManager } = require('./firestore-sync.cjs');
const { splitScriptIntoChunks } = require('./text-chunker.cjs');
const { GeminiService } = require('./gemini-service.cjs');
const { WebGatewayService } = require('./web-gateway-service.cjs');
const { SpeechGatewayService } = require('./speech-gateway-service.cjs');
const { AiStudioHost } = require('./ai-studio-host.cjs');
const { ScenarioStudioHost } = require('./scenario-studio-host.cjs');
const { parseCapcutDraft } = require('./capcut-parser.cjs');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');
const { ProjectManager } = require('./project-manager.cjs');
const { ProjectFileService } = require('./project-file-service.cjs');
const {
  AutomationExecutionGuard,
} = require('./automation-execution-guard.cjs');
const {
  TaskExecutorRegistry,
  TASK_TYPES,
  registerDefaultTaskExecutors,
  WorkflowScenarioRunner,
} = require('./task-executors/index.cjs');
const {
  DurableExecutionDatabase,
} = require('./durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('./durable-execution-store.cjs');
const {
  DurableTaskRunner,
} = require('./durable-task-runner.cjs');
const {
  DurableExecutionRecovery,
} = require('./durable-execution-recovery.cjs');
const {
  BpmnTaskAdapter,
} = require('./bpmn-task-adapter.cjs');
const {
  BpmnEngineAdapter,
} = require('./bpmn-engine-adapter.cjs');
const {
  WorkflowManager,
} = require('./workflow-manager.cjs');
const {
  WorkflowPilotTaskMapper,
} = require('./workflow-pilot-task-mapper.cjs');
const {
  BpmnDefinitionService,
} = require('./bpmn-definition-service.cjs');
const {
  ScenarioLibraryService,
} = require('./scenario-library-service.cjs');
const {
  LocalMcpBridgeServer,
} = require('./mcp/local-mcp-bridge.cjs');
const {
  runMockWorkflow,
} = require('./mcp/mock-workflow-runner.cjs');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'podcast-project',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

// Bật cờ Chrome DevTools Protocol (CDP) trước khi app ready (Mục 6.1 của design.md)
// Dùng cổng 9225 để tránh xung đột với Google Chrome người dùng chạy cổng 9222
const CDP_PORT = 9225;
app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
app.commandLine.appendSwitch('remote-debugging-port', String(CDP_PORT));

// BẬT CỜ ANTI-BOT / STEALTH: Ngăn Chromium kích hoạt trạng thái automation bị Google phát hiện
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
app.commandLine.appendSwitch('disable-infobars');

// Loại bỏ hoàn toàn fingerprint Electron khỏi User-Agent mặc định của toàn app
app.userAgentFallback = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

let mainWindow = null;
let powerController = null;
let windowStateManager = null;
let authManager = null;
let syncManager = null;
let geminiService = null;
let webGatewayService = null;
let speechGatewayService = null;
let aiStudioHost = null;
let scenarioStudioHost = null;
let workflowScenarioRunner = null;
let projectManager = null;
let projectFileService = null;
let automationExecutionGuard = null;
let taskExecutorRegistry = null;
let durableExecutionDatabase = null;
let durableExecutionStore = null;
let durableTaskRunner = null;
let durableExecutionRecovery = null;
let startupRecoveryReport = null;
let bpmnTaskAdapter = null;
let workflowEnginePort = null;
let workflowManager = null;
let workflowRecoveryReport = null;
let workflowPilotTaskMapper = null;
let bpmnDefinitionService = null;
let scenarioLibraryService = null;
let localMcpBridgeServer = null;

const isMac = process.platform === 'darwin';

function getProjectStorageSettingsPath() {
  return path.join(
    app.getPath('userData'),
    'project-storage-settings.json',
  );
}

function getProjectStorageSettings() {
  const settingsPath = getProjectStorageSettingsPath();
  return readJsonSafe(settingsPath, {
    projectsDirectory: '',
  });
}

function getAutomationState() {
  const owner = automationExecutionGuard?.getOwner() || null;
  return {
    isRunning: Boolean(owner),
    owner,
  };
}

function getActiveProjectWorkflow() {
  const project = projectManager?.getActiveProject();
  if (!project?.id || !workflowManager) {
    return null;
  }
  return workflowManager.getActiveWorkflowForProject(project.id);
}

async function stopActiveAutomation(timeoutMs = 15000) {
  const owner = automationExecutionGuard?.getOwner();
  if (!owner) {
    return {
      stopped: true,
      owner: null,
    };
  }

  if (owner.kind === 'scenario') {
    await scenarioStudioHost?.stopRun();
    const stopped =
      (await scenarioStudioHost?.waitForIdle(timeoutMs)) ?? true;
    if (!stopped) {
      throw new Error(
        'Scenario automation chưa dừng an toàn trong thời gian cho phép.',
      );
    }
  } else if (owner.kind === 'workflow-scenario') {
    await workflowScenarioRunner?.stopRun();
    const stopped =
      (await workflowScenarioRunner?.waitForIdle(timeoutMs)) ?? true;
    if (!stopped) {
      throw new Error(
        'Workflow Scenario automation chưa dừng an toàn trong thời gian cho phép.',
      );
    }
  } else if (owner.kind === 'audio') {
    await speechGatewayService?.stopBatchAutomation();
    const stopped =
      (await speechGatewayService?.waitForIdle(timeoutMs)) ?? true;
    if (!stopped) {
      throw new Error(
        'Audio automation chưa dừng an toàn trong thời gian cho phép.',
      );
    }
  } else {
    throw new Error(
      `Không thể dừng automation không xác định "${owner.kind}".`,
    );
  }

  const remainingOwner = automationExecutionGuard?.getOwner() || null;
  if (remainingOwner) {
    throw new Error(
      'Automation đã nhận yêu cầu dừng nhưng chưa giải phóng quyền thực thi.',
    );
  }

  return {
    stopped: true,
    owner,
  };
}

async function createWindow() {
  const userDataPath = app.getPath('userData');
  windowStateManager = new WindowStateManager(userDataPath);
  authManager = new AuthManager(userDataPath);
  syncManager = new FirestoreSyncManager(userDataPath);
  scenarioLibraryService = new ScenarioLibraryService({
    syncManager,
    authManager,
    logger: console,
    onChanged: (event) => {
      mainWindow?.webContents?.send('scenario-library:changed', event);
    },
  });
  geminiService = new GeminiService(userDataPath);
  webGatewayService = new WebGatewayService(userDataPath);
  projectManager = new ProjectManager(userDataPath);
  projectFileService = new ProjectFileService(projectManager);
  automationExecutionGuard = new AutomationExecutionGuard();
  powerController = new PodcastPowerController(console);

  speechGatewayService = new SpeechGatewayService({
    webGatewayService,
    userDataPath,
    powerController,
    projectManager,
    projectFileService,
    executionGuard: automationExecutionGuard,
    logger: console,
  });

  aiStudioHost = new AiStudioHost({
    cdpPort: CDP_PORT,
    userDataPath,
    powerController,
    projectManager,
    projectFileService,
    executionGuard: automationExecutionGuard,
    logger: console,
  });

  scenarioStudioHost = new ScenarioStudioHost({
    cdpPort: CDP_PORT,
    userDataPath,
    powerController,
    projectManager,
    projectFileService,
    executionGuard: automationExecutionGuard,
    logger: console,
  });
  workflowScenarioRunner = new WorkflowScenarioRunner({
    webGatewayService,
    projectManager,
    projectFileService,
    executionGuard: automationExecutionGuard,
    logger: console,
  });
  taskExecutorRegistry = registerDefaultTaskExecutors(
    new TaskExecutorRegistry(),
    {
      scenarioRunner: workflowScenarioRunner,
      speechService: speechGatewayService,
      splitScript: splitScriptIntoChunks,
      parseDraft: parseCapcutDraft,
    },
  );
  durableExecutionDatabase =
    new DurableExecutionDatabase({
      databasePath: path.join(
        userDataPath,
        'workflow-runtime',
        'workflow-runtime.sqlite',
      ),
      logger: console,
    });
  await durableExecutionDatabase.initialize();
  durableExecutionStore = new DurableExecutionStore({
    database: durableExecutionDatabase,
  });
  durableTaskRunner = new DurableTaskRunner({
    registry: taskExecutorRegistry,
    store: durableExecutionStore,
    logger: console,
  });
  durableExecutionRecovery =
    new DurableExecutionRecovery({
      store: durableExecutionStore,
      taskRunner: durableTaskRunner,
      logger: console,
    });
  startupRecoveryReport =
    durableExecutionRecovery.reconcileStartup();
  bpmnTaskAdapter = new BpmnTaskAdapter({
    durableTaskRunner,
    taskExecutorRegistry,
    logger: console,
  });
  workflowPilotTaskMapper =
    new WorkflowPilotTaskMapper({
      projectFileService,
      logger: console,
    });
  workflowEnginePort = new BpmnEngineAdapter({
    taskAdapter: bpmnTaskAdapter,
    taskInputMapper:
      workflowPilotTaskMapper,
    logger: console,
  });
  bpmnDefinitionService =
    new BpmnDefinitionService({
      taskExecutorRegistry,
      scenarioProvider: () =>
        ({
          scenarioTemplates:
            syncManager.getLocalScenarioLibrary()
              .scenarios?.filter(
                (scenario) =>
                  !scenario?.archived &&
                  String(
                    scenario?.id || '',
                  ).trim(),
              ) || [],
        }),
      legacyScenarioProvider: () =>
        syncManager.getLocalConfigs(),
      logger: console,
    });
  workflowManager = new WorkflowManager({
    enginePort: workflowEnginePort,
    store: durableExecutionStore,
    definitionService: bpmnDefinitionService,
    durableTaskRunner,
    automationExecutionGuard,
    projectManager,
    workflowPilotTaskMapper,
    logger: console,
    onStateChanged: (workflowState) => {
      mainWindow?.webContents.send(
        'workflow-runtime:state-changed',
        workflowState,
      );
    },
  });

  projectManager.setWorkflowAssignmentValidator({
    validatePublishedDefinition: (definitionId, version) => {
      const definition = durableExecutionStore.getWorkflowDefinition(
        definitionId,
        version,
      );
      if (!definition?.bpmnSource) {
        const error = new Error(
          `Workflow definition "${definitionId}" version ${version} không tồn tại hoặc chưa được publish.`,
        );
        error.code = 'WORKFLOW_DEFINITION_NOT_FOUND';
        throw error;
      }
      return definition;
    },
    hasActiveExecution: (projectId) => {
      const active =
        durableExecutionStore.getActiveWorkflowInstanceByProject(projectId);
      return Boolean(active);
    },
  });

  workflowRecoveryReport =
    await workflowManager.recoverWorkflows();

  const initialBounds = windowStateManager.getBounds();

  mainWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: 980,
    minHeight: 640,
    title: 'Daily Podcast Studio',
    show: false,
    /*
     * Không dùng transparent BrowserWindow trên macOS. Khi Project Hub được
     * thay bằng Workspace và native WebContentsView thay đổi visibility,
     * compositor của macOS có thể chỉ còn lớp trong suốt/đen dù React vẫn
     * render bình thường. Dùng cửa sổ opaque giữ framebuffer ổn định trong
     * toàn bộ vòng đời chuyển Project Hub -> Workspace.
     */
    backgroundColor: '#181818',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    transparent: false,
    ...(isMac
      ? {
          trafficLightPosition: { x: 16, y: 17 }, // Căn chỉnh nút đỏ/vàng/xanh chuẩn macOS
        }
      : {
          titleBarOverlay: {
            color: '#181818',
            symbolColor: '#a8a8a8',
            height: 46,
          },
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Keep the application shell at 100%. Native WebContentsView bounds are
  // calculated against this renderer, so zooming the shell with Ctrl +/- can
  // desynchronize the embedded Google AI Studio views from their containers.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta)) return;

    const key = input.key.toLowerCase();
    const isZoomIn = key === '+' || key === '=' || input.code === 'NumpadAdd';
    const isZoomOut = key === '-' || input.code === 'NumpadSubtract';
    const isZoomReset = key === '0' || input.code === 'Numpad0';

    if (!isZoomIn && !isZoomOut && !isZoomReset) return;

    event.preventDefault();
    mainWindow.webContents.setZoomFactor(1);
  });

  // Also normalize zoom after each renderer navigation or reload.
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.setZoomFactor(1);
  });

  /*
   * Renderer React có thể lỗi sau khi Project Hub chuyển sang Workspace.
   * Trước đây các lỗi này chỉ xuất hiện trong DevTools, khiến cửa sổ Electron
   * còn nguyên nhưng phần giao diện biến thành một nền đen trống. Chuyển tiếp
   * console/error của renderer sang terminal để luôn thấy stack trace thật.
   */
  mainWindow.webContents.on(
    'console-message',
    (_event, level, message, line, sourceId) => {
      if (level < 2) return;

      console.error(
        `[Renderer:${level === 3 ? 'error' : 'warning'}] ` +
          `${message}` +
          (sourceId
            ? `\n  at ${sourceId}:${line || 0}`
            : ''),
      );
    },
  );

  mainWindow.webContents.on(
    'render-process-gone',
    (_event, details) => {
      console.error(
        '[Renderer] Render process terminated:',
        details,
      );
    },
  );

  mainWindow.webContents.on(
    'did-fail-load',
    (
      _event,
      errorCode,
      errorDescription,
      validatedUrl,
      isMainFrame,
    ) => {
      if (!isMainFrame) return;

      console.error(
        '[Renderer] Main frame failed to load:',
        {
          errorCode,
          errorDescription,
          validatedUrl,
        },
      );
    },
  );

  // Lưu trạng thái cửa sổ khi di chuyển / thay đổi kích thước
  mainWindow.on('resize', () => windowStateManager.saveState(mainWindow));
  mainWindow.on('move', () => windowStateManager.saveState(mainWindow));
  mainWindow.on('close', () => windowStateManager.saveState(mainWindow));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    /*
     * Không khởi tạo WebContentsView của Google AI Studio ngay khi mở app.
     * Native child view trên macOS có thể phủ một surface đen lên renderer
     * trong lúc chuyển từ Project Hub sang Workspace, kể cả khi đã đặt bounds
     * ngoài màn hình hoặc setVisible(false).
     *
     * AI Studio view sẽ được khởi tạo lazy khi AiStudioSurface thực sự mount
     * và gửi bounds qua IPC studio:set-browser-bounds.
     */
    scenarioStudioHost.attachView(mainWindow);
    speechGatewayService.attachWindow(mainWindow);
  });

  await loadAppInterface(mainWindow);

  const mcpEnabled =
    process.env.DAILY_PODCAST_MCP_ENABLED === '1' ||
    process.env.DAILY_PODCAST_MCP_ENABLED === 'true';

  if (mcpEnabled) {
    try {
      localMcpBridgeServer = new LocalMcpBridgeServer({
        userDataPath,
        logger: console,
      });

      localMcpBridgeServer.registerMethod('getSystemStatus', async () => ({
        status: 'running',
        appName: 'Daily Podcast Studio',
        version: '1.0.0',
        pid: process.pid,
        activeProject: projectManager?.getActiveProject() || null,
      }));

      localMcpBridgeServer.registerMethod('getActiveProject', async ({ projectId } = {}) => {
        if (projectId) {
          return projectManager.getProjectById(projectId);
        }
        const project = projectManager?.getActiveProject();
        return project || { active: false };
      });

      localMcpBridgeServer.registerMethod('getProject', async ({ projectId } = {}) => {
        if (!projectId) {
          throw new Error('Project ID là bắt buộc.');
        }
        return projectManager.getProjectById(projectId);
      });

      localMcpBridgeServer.registerMethod('listProjects', async () => {
        return projectManager?.getRecentProjects() || [];
      });

      localMcpBridgeServer.registerMethod('listScenarios', async () => {
        return bpmnDefinitionService?.listScenarios() || [];
      });

      localMcpBridgeServer.registerMethod('getScenario', async ({ id }) => {
        return scenarioLibraryService.getScenario(id);
      });

      localMcpBridgeServer.registerMethod('createScenario', async (scenarioData = {}) => {
        return scenarioLibraryService.createScenario(scenarioData, {
          actor: 'mcp-agent',
        });
      });

      localMcpBridgeServer.registerMethod('updateScenario', async (scenarioData = {}) => {
        return scenarioLibraryService.updateScenario(scenarioData, {
          actor: 'mcp-agent',
        });
      });

      localMcpBridgeServer.registerMethod('archiveScenario', async ({ id, expectedUpdateTime }) => {
        return scenarioLibraryService.archiveScenario(
          { id, expectedUpdateTime },
          { actor: 'mcp-agent' },
        );
      });

      localMcpBridgeServer.registerMethod('listWorkflowDefinitions', async () => {
        return workflowManager?.listDesignerDefinitions() || [];
      });

      localMcpBridgeServer.registerMethod('getWorkflowState', async ({ instanceId }) => {
        if (!instanceId) throw new Error('Thiếu instanceId.');
        return workflowManager.getWorkflowState(instanceId);
      });

      localMcpBridgeServer.registerMethod('getWorkflowDashboard', async ({ instanceId }) => {
        if (!instanceId) throw new Error('Thiếu instanceId.');
        return workflowManager.getWorkflowDashboard(instanceId);
      });

      localMcpBridgeServer.registerMethod('getWorkflowLogs', async ({ instanceId, limit = 50 }) => {
        if (!instanceId) throw new Error('Thiếu instanceId.');
        const dashboard = workflowManager.getWorkflowDashboard(instanceId);
        const logs = [];
        if (dashboard?.timeline) {
          for (const item of dashboard.timeline) {
            if (item.executionId) {
              const events = durableExecutionStore.listExecutionEvents(item.executionId);
              logs.push(...events);
            }
          }
        }
        return logs.slice(0, limit);
      });

      localMcpBridgeServer.registerMethod('captureScreenshot', async () => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          throw new Error('Cửa sổ Daily Podcast Studio chưa sẵn sàng để chụp ảnh.');
        }
        const image = await mainWindow.webContents.capturePage();
        const size = image.getSize();

        // Kiểm tra xem có WebContentsView nào đang hiển thị không (Google AI Studio view)
        let embeddedViewInfo = null;
        try {
          const activeView =
            scenarioStudioHost?.getActiveView?.() ||
            aiStudioHost?.getActiveView?.() ||
            null;
          if (activeView && !activeView.webContents?.isDestroyed?.()) {
            const viewImage = await activeView.webContents.capturePage();
            const viewSize = viewImage.getSize();
            embeddedViewInfo = {
              width: viewSize.width,
              height: viewSize.height,
              dataUrl: viewImage.toDataURL(),
            };
          }
        } catch (_err) {
          // Bỏ qua lỗi chụp child view nếu không có view
        }

        return {
          success: true,
          width: size.width,
          height: size.height,
          dataUrl: image.toDataURL(),
          hasEmbeddedView: Boolean(embeddedViewInfo),
          embeddedView: embeddedViewInfo,
          capturedAt: new Date().toISOString(),
        };
      });

      localMcpBridgeServer.registerMethod('getBrowserStatus', async () => {
        const scenarioTabs = scenarioStudioHost?.getTabsState?.() || null;
        const aiStudioTabs = aiStudioHost?.getWorkerTabsState?.() || null;
        const activeScenarioView = scenarioStudioHost?.getActiveView?.();
        const activeAiView = aiStudioHost?.getActiveView?.();
        const activeView = activeScenarioView || activeAiView || null;

        return {
          scenarioStudio: scenarioTabs,
          aiStudio: aiStudioTabs,
          hasActiveView: Boolean(activeView && !activeView.webContents?.isDestroyed?.()),
          activeHost: activeScenarioView ? 'scenarioStudio' : (activeAiView ? 'aiStudio' : 'none'),
          activeUrl: activeView && !activeView.webContents?.isDestroyed?.() ? activeView.webContents.getURL() : '',
        };
      });

      localMcpBridgeServer.registerMethod('runWorkflowMock', async (params) => {
        return runMockWorkflow(params);
      });

      localMcpBridgeServer.registerMethod('openProject', async ({ projectFile }) => {
        if (!projectFile) throw new Error('Thiếu đường dẫn projectFile.');
        return projectManager.openProject(projectFile);
      });

      localMcpBridgeServer.registerMethod('createProject', async ({
        name,
        parentDirectory = null,
        workflowDefinition = undefined,
      }) => {
        if (!name) throw new Error('Thiếu tên dự án (name).');

        let resolvedParentDir = parentDirectory;
        if (!resolvedParentDir) {
          const settings = getProjectStorageSettings();
          resolvedParentDir = settings?.projectsDirectory;
        }
        if (!resolvedParentDir) {
          resolvedParentDir = path.join(os.homedir(), 'DailyPodcastProjects');
        }

        const absoluteParentDir = path.resolve(resolvedParentDir);
        fs.mkdirSync(absoluteParentDir, { recursive: true });

        const createdProject = projectManager.createProject({
          name,
          parentDirectory: absoluteParentDir,
          workflowDefinition,
        });

        return createdProject;
      });

      localMcpBridgeServer.registerMethod('closeProject', async ({ stopAutomation = false } = {}) => {
        const activeProject = projectManager.getActiveProject();
        if (!activeProject) {
          return {
            closed: true,
            message: 'Không có dự án nào đang mở.',
          };
        }

        const owner = automationExecutionGuard?.getOwner?.();
        const activeWorkflow = getActiveProjectWorkflow?.();

        if (owner || activeWorkflow) {
          if (!stopAutomation) {
            return {
              closed: false,
              requiresConfirmation: true,
              message: 'Dự án đang có tiến trình tự động hoặc workflow đang chạy. Truyền stopAutomation: true nếu muốn dừng và đóng dự án.',
              automation: getAutomationState?.(),
              workflow: activeWorkflow,
            };
          }

          if (activeWorkflow) {
            await workflowManager.cancelWorkflow(activeWorkflow.instanceId);
          } else {
            await stopActiveAutomation?.(10000);
          }
        }

        const closedProjectId = activeProject.id;
        const closedProjectName = activeProject.name;
        projectManager.closeProject();

        return {
          closed: true,
          projectId: closedProjectId,
          projectName: closedProjectName,
        };
      });

      localMcpBridgeServer.registerMethod('setWorkflowAssignment', async ({
        projectId,
        definitionId,
        version,
        definitionVersion,
      }) => {
        const targetVersion = version !== undefined ? version : definitionVersion;
        return projectManager.setWorkflowAssignment(
          projectId,
          definitionId,
          targetVersion,
        );
      });

      localMcpBridgeServer.registerMethod('startAssignedWorkflow', async ({
        projectId = null,
        variables = {},
        pilotConfiguration = null,
        metadata = {},
      }) => {
        let resolvedProjectId = projectId;
        if (!resolvedProjectId) {
          const activeProject = projectManager.getActiveProject();
          if (!activeProject?.id) {
            throw new Error(
              'Chưa có dự án nào được mở. Vui lòng cung cấp projectId hoặc mở hoặc tạo dự án trước khi khởi chạy workflow.',
            );
          }
          resolvedProjectId = activeProject.id;
        }

        return workflowManager.startAssignedWorkflow({
          projectId: resolvedProjectId,
          variables,
          pilotConfiguration,
          metadata: {
            ...metadata,
            triggerSource: 'mcp-control-plane',
          },
        });
      });

      localMcpBridgeServer.registerMethod('startWorkflow', async ({
        projectId = null,
        definitionId = null,
        definitionVersion = 1,
        variables = {},
        pilotConfiguration = null,
        allowOverride = false,
        metadata = {},
      }) => {
        let resolvedProjectId = projectId;
        if (!resolvedProjectId) {
          const activeProject = projectManager.getActiveProject();
          if (!activeProject?.id || !activeProject?.projectDirectory) {
            throw new Error('Chưa có dự án nào được mở. Vui lòng cung cấp projectId hoặc mở hoặc tạo dự án trước khi khởi chạy workflow.');
          }
          resolvedProjectId = activeProject.id;
        }

        const project = projectManager.getProjectById(resolvedProjectId);
        const assigned = project.workflowDefinition || {
          definitionId: 'daily-podcast-pilot',
          definitionVersion: 1,
        };

        // If definitionId is omitted or matches the project's assigned definition, use startAssignedWorkflow
        if (
          !definitionId ||
          (definitionId === assigned.definitionId &&
            Number(definitionVersion || 1) === Number(assigned.definitionVersion))
        ) {
          return workflowManager.startAssignedWorkflow({
            projectId: resolvedProjectId,
            variables,
            pilotConfiguration,
            metadata: {
              ...metadata,
              triggerSource: 'mcp-control-plane',
            },
          });
        }

        let projectContext = {
          projectId: project.id,
          projectDirectory: project.projectDirectory,
        };

        let startVariables = { ...variables };
        if (pilotConfiguration && workflowPilotTaskMapper && !startVariables.workflowPilot) {
          const scenarioLibrary =
            scenarioLibraryService?.listScenarios?.()?.scenarios ||
            syncManager?.getLocalScenarioLibrary?.()?.scenarios ||
            [];
          const selectedScenario = scenarioLibrary.find(
            (s) => s.id === pilotConfiguration.scenarioId,
          );
          const ttsScenario = scenarioLibrary.find(
            (s) => s.id === pilotConfiguration.ttsScenarioId,
          );

          const resolvedConfig = {
            ...pilotConfiguration,
            scenario: pilotConfiguration.scenario || selectedScenario,
            ttsScenario: pilotConfiguration.ttsScenario || ttsScenario,
          };

          const prepared = workflowPilotTaskMapper.prepareStartVariables(resolvedConfig);
          startVariables = {
            ...prepared,
            ...startVariables,
          };
        }

        return workflowManager.startWorkflow({
          projectContext,
          definitionId,
          definitionVersion: definitionVersion || 1,
          variables: startVariables,
          metadata: {
            ...metadata,
            pilotConfiguration,
            allowDefinitionOverride: Boolean(allowOverride || metadata?.allowDefinitionOverride),
            triggerSource: 'mcp-control-plane',
          },
        });
      });

      localMcpBridgeServer.registerMethod('cancelWorkflow', async ({ instanceId }) => {
        if (!instanceId) throw new Error('Thiếu instanceId.');
        return workflowManager.cancelWorkflow(instanceId);
      });

      localMcpBridgeServer.registerMethod('completeUserTask', async ({
        instanceId,
        activityId,
        executionId = null,
        decision,
        variables = {},
        note = '',
      }) => {
        if (!instanceId || !activityId || !decision) {
          throw new Error('Thiếu instanceId, activityId hoặc decision.');
        }

        let resolvedExecutionId = executionId;
        if (!resolvedExecutionId) {
          const state = workflowManager.getWorkflowState(instanceId);
          const waiting = state.waitingActivities?.find(
            (a) => a.activityId === activityId,
          );
          if (waiting?.executionId) {
            resolvedExecutionId = waiting.executionId;
          }
        }

        return workflowManager.completeUserTask({
          instanceId,
          activityId,
          executionId: resolvedExecutionId,
          decision,
          formValues: variables,
          variables,
          actor: 'mcp-agent',
          note,
        });
      });

      localMcpBridgeServer.registerMethod('submitRuntimeInput', async ({
        instanceId,
        activityId,
        executionId = null,
        values = {},
      }) => {
        if (!instanceId || !activityId || !values) {
          throw new Error('Thiếu instanceId, activityId hoặc values.');
        }

        let resolvedExecutionId = executionId;
        if (!resolvedExecutionId) {
          const runtimeInputs = workflowManager.getRuntimeInputForms(instanceId);
          const form = runtimeInputs.find((f) => f.activityId === activityId);
          if (form?.executionId) {
            resolvedExecutionId = form.executionId;
          }
        }

        return workflowManager.submitRuntimeInput({
          instanceId,
          activityId,
          executionId: resolvedExecutionId,
          input: values,
        });
      });

      localMcpBridgeServer.registerMethod('retryTaskExecution', async ({
        instanceId,
        executionId,
        reason = '',
      }) => {
        if (!instanceId || !executionId) {
          throw new Error('Thiếu instanceId hoặc executionId.');
        }

        // Rà soát bảo mật: Không tin cậy boolean/actor từ Agent để bỏ qua reconciliation guard
        const inspection = workflowManager.inspectTaskReconciliation({
          instanceId,
          executionId,
        });

        if (
          inspection?.execution?.status === 'needs-reconciliation' &&
          inspection?.sideEffectStatus === 'unresolved'
        ) {
          throw new Error(
            'MCP Agent không được phép tự ý bỏ qua bước reconciliation bằng cách đặt sideEffectReconciled=true. Tác vụ có thể đã gây side effect bên ngoài hoặc hỏng artifact. Bắt buộc người dùng phải đối soát trên giao diện Electron UI trước khi retry.',
          );
        }

        return workflowManager.retryTaskExecution({
          instanceId,
          executionId,
          reason,
          sideEffectReconciled: inspection?.sideEffectStatus === 'clean',
          actor: 'mcp-agent',
        });
      });

      localMcpBridgeServer.registerMethod('confirmTaskReconciliation', async ({
        instanceId,
        executionId,
        note = '',
      }) => {
        if (!instanceId || !executionId) {
          throw new Error('Thiếu instanceId hoặc executionId.');
        }

        // Rà soát bảo mật: Agent không được phép tự confirm unresolved side effect
        const inspection = workflowManager.inspectTaskReconciliation({
          instanceId,
          executionId,
        });

        if (
          inspection?.execution?.status === 'needs-reconciliation' &&
          inspection?.sideEffectStatus === 'unresolved'
        ) {
          throw new Error(
            'MCP Agent không có quyền tự phê duyệt đối soát (reconciliation) cho task có unresolved side effect. Tác vụ có thể đã gây tác động ngoài hoặc hỏng artifact. Bắt buộc người dùng phải kiểm tra và phê duyệt thực tế trên giao diện Electron UI.',
          );
        }

        return workflowManager.confirmTaskReconciliation({
          instanceId,
          executionId,
          note,
          actor: 'mcp-agent',
        });
      });

      await localMcpBridgeServer.start();
    } catch (error) {
      console.error('[MCP Bridge] Không thể khởi động Local MCP Bridge:', error);
    }
  }
}

// Helper kiểm tra dev server có đang chạy không
function isPortOpen(port, host = '127.0.0.1') {
  const net = require('node:net');
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(250);
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

async function loadAppInterface(win) {
  const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
  const devServerUrl = 'http://127.0.0.1:5173';
  const distIndex = path.join(__dirname, '../dist/index.html');

  if (isDev) {
    const isDevRunning = await isPortOpen(5173);
    if (isDevRunning) {
      console.log('[Main] Connecting to Vite dev server:', devServerUrl);
      await win.loadURL(devServerUrl);
      return;
    }
  }

  if (fs.existsSync(distIndex)) {
    console.log('[Main] Loading UI from bundle:', distIndex);
    await win.loadFile(distIndex);
  } else {
    console.log('[Main] Waiting for dev server at:', devServerUrl);
    await win.loadURL(devServerUrl);
  }
}

// ==========================================
// ĐĂNG KÝ CÁC IPC HANDLERS (Preload Bridge)
// ==========================================
function registerIpcHandlers() {
  let nextTaskExecutionSequence = 1;
  const createTaskExecutionRequest = ({
    taskType,
    input,
    signal,
    reportProgress,
  }) => {
    const project =
      projectManager?.getActiveProject();
    const projectContext =
      projectFileService.createProjectContext(project);
    const executionId =
      `${taskType}_${Date.now()}_${nextTaskExecutionSequence}`;

    nextTaskExecutionSequence += 1;

    return {
      executionId,
      projectContext,
      input,
      signal,
      reportProgress,
    };
  };

  const assertLegacyAutomationCanStart = (
    taskLabel,
  ) => {
    const activeWorkflow =
      getActiveProjectWorkflow();

    if (!activeWorkflow) return;

    throw new Error(
      `BPMN Workflow "${activeWorkflow.instanceId}" đang sở hữu quy trình của Project ` +
        `ở trạng thái "${activeWorkflow.status}". Không thể khởi chạy ${taskLabel} ` +
        'qua entry point cũ cho đến khi Workflow hoàn thành hoặc được hủy an toàn.',
    );
  };

  const assertProjectCanChange = () => {
    const owner = automationExecutionGuard?.getOwner();
    const activeWorkflow =
      getActiveProjectWorkflow();

    if (owner) {
      throw new Error(
        `Project "${owner.projectId}" đang chạy ${owner.kind}. ` +
          'Hãy dừng automation an toàn trước khi chuyển Project.',
      );
    }

    if (activeWorkflow) {
      throw new Error(
        `Project đang có BPMN Workflow "${activeWorkflow.instanceId}" ` +
          `ở trạng thái "${activeWorkflow.status}". Hãy hoàn thành hoặc hủy ` +
          'Workflow an toàn trước khi chuyển Project.',
      );
    }
  };

  // Project Hub
  ipcMain.handle('project-storage:get-settings', () => {
    return getProjectStorageSettings();
  });

  ipcMain.handle('project-storage:choose-directory', async () => {
    const currentSettings = getProjectStorageSettings();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn thư mục chung chứa các dự án',
      defaultPath: currentSettings.projectsDirectory || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });

    if (result.canceled || !result.filePaths[0]) {
      return {
        canceled: true,
        settings: currentSettings,
      };
    }

    const settings = {
      projectsDirectory: path.resolve(result.filePaths[0]),
    };
    writeAtomicJson(getProjectStorageSettingsPath(), settings);

    return {
      canceled: false,
      settings,
    };
  });

  ipcMain.handle('project-storage:save-settings', (_event, settings) => {
    const projectsDirectory = String(
      settings?.projectsDirectory || '',
    ).trim();

    if (!projectsDirectory) {
      throw new Error('Vui lòng chọn thư mục chung chứa các dự án.');
    }

    const resolvedDirectory = path.resolve(projectsDirectory);
    fs.mkdirSync(resolvedDirectory, { recursive: true });

    const normalizedSettings = {
      projectsDirectory: resolvedDirectory,
    };
    writeAtomicJson(getProjectStorageSettingsPath(), normalizedSettings);
    return normalizedSettings;
  });

  ipcMain.handle(
    'project:create',
    async (
      _event,
      {
        name,
        workflowDefinition = null,
      },
    ) => {
    assertProjectCanChange();
    const settings = getProjectStorageSettings();
    const projectsDirectory = String(
      settings.projectsDirectory || '',
    ).trim();

    if (!projectsDirectory) {
      throw new Error(
        'Chưa cấu hình thư mục chung chứa dự án. Vui lòng chọn thư mục tại phần Cài đặt.',
      );
    }

    const resolvedDirectory = path.resolve(projectsDirectory);
    fs.mkdirSync(resolvedDirectory, { recursive: true });

    return {
      canceled: false,
      project: projectManager.createProject({
        name,
        parentDirectory: resolvedDirectory,
        workflowDefinition:
          workflowDefinition || null,
      }),
    };
    },
  );

  ipcMain.handle('project:open', async (_event, projectFile) => {
    assertProjectCanChange();
    let selectedPath = projectFile;

    if (!selectedPath) {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Mở dự án Podcast Studio',
        properties: ['openFile'],
        filters: [
          { name: 'Podcast Studio Project', extensions: ['json'] },
        ],
      });

      if (result.canceled || !result.filePaths[0]) {
        return { canceled: true };
      }

      selectedPath = result.filePaths[0];
    }

    return {
      canceled: false,
      project: projectManager.openProject(selectedPath),
    };
  });

  ipcMain.handle('project:close', async (_event, options = {}) => {
    const owner = automationExecutionGuard?.getOwner();
    const activeWorkflow =
      getActiveProjectWorkflow();

    if (owner || activeWorkflow) {
      if (options?.stopAutomation !== true) {
        return {
          closed: false,
          requiresConfirmation: true,
          automation: getAutomationState(),
          workflow: activeWorkflow,
        };
      }

      if (activeWorkflow) {
        await workflowManager.cancelWorkflow(
          activeWorkflow.instanceId,
        );
      } else {
        await stopActiveAutomation(
          Math.max(
            1000,
            Math.min(60000, Number(options?.timeoutMs) || 15000),
          ),
        );
      }
    }

    return projectManager.closeProject();
  });

  ipcMain.handle('project:get-active', () => {
    return projectManager.getActiveProject();
  });

  ipcMain.handle('automation:get-state', () => {
    return getAutomationState();
  });

  ipcMain.handle('automation:stop-active', (_event, options = {}) => {
    return stopActiveAutomation(
      Math.max(
        1000,
        Math.min(60000, Number(options?.timeoutMs) || 15000),
      ),
    );
  });

  ipcMain.handle('project:save-settings', (_event, settings) => {
    return projectManager.saveSettings(settings);
  });

  ipcMain.handle(
    'project:set-workflow-assignment',
    async (
      _event,
      { projectId, definitionId, version, definitionVersion },
    ) => {
      const targetVersion = version !== undefined ? version : definitionVersion;
      return projectManager.setWorkflowAssignment(
        projectId,
        definitionId,
        targetVersion,
      );
    },
  );

  ipcMain.handle('project:get-recent', () => {
    return projectManager.getRecentProjects();
  });

  ipcMain.handle('project:remove-recent', (_event, projectFile) => {
    return projectManager.removeRecentProject(projectFile);
  });

  ipcMain.handle('project:reveal', (_event, projectDirectory) => {
    if (!projectDirectory) return false;
    shell.showItemInFolder(path.join(projectDirectory, 'project.json'));
    return true;
  });

  ipcMain.handle('project:list-files', (_event, relativePath = '') => {
    return projectFileService.listDirectory(relativePath);
  });

  ipcMain.handle('project:get-file-info', (_event, relativePath) => {
    const fileInfo = projectFileService.getFileInfo(relativePath);
    return {
      ...fileInfo,
      mediaUrl:
        fileInfo.previewKind === 'audio' ||
        fileInfo.previewKind === 'image' ||
        fileInfo.previewKind === 'video'
          ? `podcast-project://media/${encodeURIComponent(
              fileInfo.relativePath,
            )}`
          : undefined,
    };
  });

  ipcMain.handle('project:read-text-file', (_event, relativePath) => {
    return projectFileService.readTextFile(relativePath);
  });

  ipcMain.handle(
    'project:write-text-file',
    (_event, { relativePath, content }) => {
      return projectFileService.writeTextFile(relativePath, content);
    },
  );

  ipcMain.handle('project:open-path', async (_event, relativePath = '') => {
    const targetPath = projectFileService.openPath(relativePath);
    const errorMessage = await shell.openPath(targetPath);
    if (errorMessage) throw new Error(errorMessage);
    return true;
  });

  ipcMain.handle('project:reveal-path', (_event, relativePath = '') => {
    const targetPath = projectFileService.revealPath(relativePath);
    const stats = fs.statSync(targetPath);

    if (stats.isDirectory()) {
      void shell.openPath(targetPath);
    } else {
      shell.showItemInFolder(targetPath);
    }

    return true;
  });

  ipcMain.handle('studio:save-google-user', (_event, userData) => {
    return authManager.saveUser(userData);
  });

  ipcMain.handle('studio:get-google-user', () => {
    return authManager.getCurrentUser();
  });

  ipcMain.handle('studio:google-logout', () => {
    authManager.logout();
    return true;
  });

  // 2. Đồng bộ dữ liệu Firestore
  ipcMain.handle('studio:sync-configs', async (_event, manualEmail) => {
    const user = authManager.getCurrentUser();
    const email = manualEmail || user?.email;
    if (!email) {
      throw new Error('Chưa đăng nhập hoặc chưa cung cấp email tài khoản Google');
    }

    // Bật powerSaveBlocker trong khi sync (Mục 10.1 của design.md)
    powerController.startBlock();
    try {
      mainWindow?.webContents.send('studio:sync-progress', { status: 'syncing', email });
      const result = await syncManager.syncFromCloud(email, user?.accessToken);
      mainWindow?.webContents.send('studio:sync-progress', { status: 'completed', result });
      return result;
    } catch (err) {
      mainWindow?.webContents.send('studio:sync-progress', { status: 'error', error: err.message });
      throw err;
    } finally {
      powerController.stopBlock();
    }
  });

  ipcMain.handle('studio:get-local-configs', () => {
    return syncManager.getLocalConfigs();
  });

  ipcMain.handle(
    'scenario-library:assign-id',
    async (_event, reference) => {
      const user = authManager.getCurrentUser();
      if (!user?.email) {
        throw new Error(
          'Cần kết nối tài khoản Firestore trước khi migrate Scenario.',
        );
      }

      return syncManager.migrateLegacyScenario({
        email: user.email,
        accessToken: user.accessToken,
        reference: reference || {},
      });
    },
  );

  ipcMain.handle(
    'scenario-library:list',
    async () => {
      return scenarioLibraryService.listScenarios();
    },
  );

  ipcMain.handle(
    'scenario-library:create',
    async (_event, scenario) => {
      return scenarioLibraryService.createScenario(scenario || {}, {
        actor: 'user-ui',
      });
    },
  );

  ipcMain.handle(
    'scenario-library:update',
    async (_event, scenario) => {
      return scenarioLibraryService.updateScenario(scenario || {}, {
        actor: 'user-ui',
      });
    },
  );

  ipcMain.handle(
    'scenario-library:archive',
    async (_event, options) => {
      return scenarioLibraryService.archiveScenario(
        {
          id: options?.scenarioId || options?.id,
          expectedUpdateTime: options?.expectedUpdateTime,
        },
        { actor: 'user-ui' },
      );
    },
  );

  ipcMain.handle('studio:get-local-profiles', () => {
    return syncManager.getLocalSpeechProfiles();
  });

  // 3. Trạm 2: Chia nhỏ kịch bản (Text Chunker)
  ipcMain.handle('studio:split-script', async (_event, options) => {
    const execution = await taskExecutorRegistry.execute(
      TASK_TYPES.SCRIPT_SPLIT,
      createTaskExecutionRequest({
        taskType: TASK_TYPES.SCRIPT_SPLIT,
        input: {
          scriptText: options.scriptText,
          options,
        },
      }),
    );

    return execution.output.chunks;
  });

  ipcMain.handle('studio:save-chunks', (_event, chunks) => {
    const project = projectManager.getActiveProject();
    if (!project?.projectDirectory) {
      throw new Error('Chưa có dự án đang mở để lưu chunks.');
    }

    const runtimeDirectory = path.join(
      project.projectDirectory,
      '.podcast-studio',
    );
    fs.mkdirSync(runtimeDirectory, { recursive: true });
    const chunksPath = path.join(runtimeDirectory, 'current_chunks.json');
    writeAtomicJson(chunksPath, chunks);
    return true;
  });

  ipcMain.handle('studio:get-chunks', () => {
    const project = projectManager.getActiveProject();
    if (!project?.projectDirectory) return [];

    const chunksPath = path.join(
      project.projectDirectory,
      '.podcast-studio',
      'current_chunks.json',
    );
    return readJsonSafe(chunksPath, []);
  });

  ipcMain.handle('studio:save-chunker-settings', (_event, settings) => {
    const project = projectManager.getActiveProject();
    if (!project?.projectDirectory) {
      throw new Error('Chưa có dự án đang mở để lưu cấu hình chia đoạn.');
    }

    const runtimeDirectory = path.join(
      project.projectDirectory,
      '.podcast-studio',
    );
    fs.mkdirSync(runtimeDirectory, { recursive: true });
    const settingsPath = path.join(
      runtimeDirectory,
      'chunker_settings.json',
    );
    writeAtomicJson(settingsPath, settings);
    return true;
  });

  ipcMain.handle('studio:get-chunker-settings', () => {
    const project = projectManager.getActiveProject();
    if (!project?.projectDirectory) return null;

    const settingsPath = path.join(
      project.projectDirectory,
      '.podcast-studio',
      'chunker_settings.json',
    );
    return readJsonSafe(settingsPath, null);
  });

  // 4. Gemini Content Generator
  ipcMain.handle('studio:generate-script-gemini', async (_event, { topic, channel }) => {
    return await geminiService.generatePodcastScript(topic, channel);
  });

  ipcMain.handle('studio:get-gemini-settings', () => {
    return geminiService.getSettings();
  });

  ipcMain.handle('studio:save-gemini-settings', (_event, settings) => {
    return geminiService.saveSettings(settings);
  });

  // 4b. Web Gateway API (codex-chatgpt-web)
  ipcMain.handle('gateway:get-settings', () => {
    return webGatewayService.getSettings();
  });

  ipcMain.handle('gateway:save-settings', (_event, settings) => {
    return webGatewayService.saveSettings(settings);
  });

  ipcMain.handle('gateway:check-health', async (_event, options = {}) => {
    return await webGatewayService.checkHealth(options);
  });

  ipcMain.handle('gateway:list-models', async (_event, options = {}) => {
    return await webGatewayService.listModels(options);
  });

  // Trạm 2: Scenario Runner & Google AI Studio Chat Workers
  ipcMain.handle('scenario:ensure-workers', (_event, { count, studioUrl }) => {
    return scenarioStudioHost?.ensureWorkers(count, studioUrl);
  });

  ipcMain.handle('scenario:set-browser-bounds', (_event, bounds) => {
    return scenarioStudioHost?.setBounds(bounds);
  });

  ipcMain.handle('scenario:switch-worker-tab', (_event, workerId) => {
    return scenarioStudioHost?.switchTab(workerId);
  });

  ipcMain.handle('scenario:set-browser-visibility', (_event, visible) => {
    return scenarioStudioHost?.setVisibility(visible);
  });

  ipcMain.handle('scenario:get-worker-tabs-state', () => {
    return scenarioStudioHost?.getTabsState();
  });

  ipcMain.handle('scenario:reload-browser', () => {
    return scenarioStudioHost?.reloadActive();
  });

  ipcMain.handle('scenario:toggle-devtools', () => {
    return scenarioStudioHost?.toggleDevTools();
  });

  ipcMain.handle('scenario:zoom-in', () => {
    return scenarioStudioHost?.zoomIn();
  });

  ipcMain.handle('scenario:zoom-out', () => {
    return scenarioStudioHost?.zoomOut();
  });

  ipcMain.handle('scenario:reset-zoom', () => {
    return scenarioStudioHost?.resetZoom();
  });

  ipcMain.handle('scenario:toggle-color-scheme', () => {
    return scenarioStudioHost?.toggleColorScheme();
  });

  ipcMain.handle('scenario:navigate-browser', (_event, studioUrl) => {
    return scenarioStudioHost?.navigate(studioUrl);
  });

  ipcMain.handle('scenario:start-run', async (_event, options) => {
    assertLegacyAutomationCanStart(
      'Scenario Runner',
    );
    const execution = await taskExecutorRegistry.execute(
      TASK_TYPES.SCENARIO_EXECUTE,
      createTaskExecutionRequest({
        taskType: TASK_TYPES.SCENARIO_EXECUTE,
        input: options,
        reportProgress: (progress) => {
          mainWindow?.webContents.send(
            'scenario:run-progress',
            progress,
          );
          mainWindow?.webContents.send(
            'scenario:executor-progress',
            progress,
          );
        },
      }),
    );

    return execution.output.manifest;
  });

  ipcMain.handle('scenario:stop-run', () => {
    return workflowScenarioRunner?.stopRun();
  });

  ipcMain.handle('scenario:get-last-run', () => {
    return workflowScenarioRunner?.getLastRun();
  });

  // 5. Trạm 3: AI Studio Host & Playwright Automation
  ipcMain.handle('studio:set-browser-bounds', (_event, bounds) => {
    aiStudioHost?.attachView(mainWindow);
    aiStudioHost?.setBounds(bounds);
    return true;
  });

  ipcMain.handle('studio:show-browser', () => {
    aiStudioHost?.attachView(mainWindow);
    aiStudioHost?.showView();
    return true;
  });

  ipcMain.handle('studio:hide-browser', () => {
    aiStudioHost?.hideView();
    return true;
  });

  ipcMain.handle('studio:reload-browser', () => {
    aiStudioHost?.attachView(mainWindow);
    aiStudioHost?.reloadView();
    return true;
  });

  ipcMain.handle('studio:toggle-devtools', () => {
    return aiStudioHost?.toggleDevTools();
  });

  ipcMain.handle('studio:zoom-in', () => {
    return aiStudioHost?.zoomIn();
  });

  ipcMain.handle('studio:zoom-out', () => {
    return aiStudioHost?.zoomOut();
  });

  ipcMain.handle('studio:reset-zoom', () => {
    return aiStudioHost?.resetZoom();
  });

  ipcMain.handle('studio:navigate-default-url', () => {
    aiStudioHost?.attachView(mainWindow);
    aiStudioHost?.navigateDefaultUrl();
    return true;
  });

  ipcMain.handle('studio:switch-worker-tab', (_event, tabId) => {
    return aiStudioHost?.switchWorkerTab(tabId);
  });

  ipcMain.handle('studio:set-webview-visibility', (_event, visible) => {
    if (visible) {
      aiStudioHost?.attachView(mainWindow);
    }
    return aiStudioHost?.setWebviewVisibility(visible);
  });

  ipcMain.handle('studio:get-worker-tabs-state', () => {
    return aiStudioHost?.getWorkerTabsState();
  });

  ipcMain.handle(
    'studio:start-ai-studio-batch',
    async (_event, { chunks, profile, concurrency, model, temperature }) => {
      assertLegacyAutomationCanStart('AI Studio Batch');
      speechGatewayService?.attachWindow(mainWindow);
      return await speechGatewayService.runBatchAutomation(
        { chunks, profile, concurrency, model, temperature },
        (progress) => {
          mainWindow?.webContents.send('studio:ai-studio-progress', progress);
        },
      );
    },
  );

  ipcMain.handle('studio:stop-ai-studio-batch', () => {
    return speechGatewayService?.stopBatchAutomation();
  });

  ipcMain.handle(
    'studio:generate-single-chunk',
    async (_event, { chunk, profile, model, temperature }) => {
      assertLegacyAutomationCanStart('Single Audio Chunk');
      speechGatewayService?.attachWindow(mainWindow);
      const execution = await taskExecutorRegistry.execute(
        TASK_TYPES.AUDIO_GENERATE_CHUNK,
        createTaskExecutionRequest({
          taskType: TASK_TYPES.AUDIO_GENERATE_CHUNK,
          input: {
            chunk,
            segmentId: chunk?.sequence,
            profile,
            model,
            temperature,
          },
          reportProgress: (progress) => {
            mainWindow?.webContents.send(
              'studio:ai-studio-progress',
              progress,
            );
          },
        }),
      );

      return execution.output.result;
    },
  );

  ipcMain.handle('studio:get-chunk-statuses', () => {
    return speechGatewayService?.getAllChunkStatuses() || {};
  });

  ipcMain.handle('studio:clear-chunk-statuses', () => {
    return speechGatewayService?.clearChunkStatuses() || true;
  });

  ipcMain.handle('studio:get-episodes', () => {
    return speechGatewayService?.getEpisodesList() || [];
  });

  // 6. Trạm 4: CapCut Draft Parser & SRT Export
  ipcMain.handle('studio:parse-capcut-draft', async (_event, draftJson) => {
    const execution = await taskExecutorRegistry.execute(
      TASK_TYPES.CAPCUT_PARSE,
      createTaskExecutionRequest({
        taskType: TASK_TYPES.CAPCUT_PARSE,
        input: {
          draftJson,
        },
      }),
    );

    const {
      assets: _assets,
      ...legacyResult
    } = execution.output;

    return legacyResult;
  });

  ipcMain.handle('task-executor:list-types', () => {
    return taskExecutorRegistry.listTaskTypes();
  });

  ipcMain.handle(
    'task-executor:execute',
    (_event, { taskType, executionId, input }) => {
      const project =
        projectManager?.getActiveProject();
      const projectContext =
        projectFileService.createProjectContext(project);

      return taskExecutorRegistry.execute(taskType, {
        executionId:
          String(executionId || '').trim() ||
          `${taskType}_${Date.now()}_${nextTaskExecutionSequence++}`,
        projectContext,
        input,
      });
    },
  );

  ipcMain.handle(
    'durable-task:execute',
    (
      _event,
      {
        taskType,
        executionId,
        idempotencyKey,
        input,
        processInstanceId,
        activityId,
        attempt,
      },
    ) => {
      const project =
        projectManager?.getActiveProject();
      const projectContext =
        projectFileService.createProjectContext(project);
      const normalizedExecutionId =
        String(executionId || '').trim() ||
        `${taskType}_${Date.now()}_${nextTaskExecutionSequence++}`;

      return durableTaskRunner.execute({
        executionId: normalizedExecutionId,
        idempotencyKey:
          String(idempotencyKey || '').trim() ||
          normalizedExecutionId,
        taskType,
        projectContext,
        input,
        processInstanceId:
          processInstanceId || null,
        activityId: activityId || null,
        attempt:
          Math.max(1, Number(attempt) || 1),
      });
    },
  );

  ipcMain.handle(
    'durable-task:get-execution',
    (_event, executionId) => {
      return durableExecutionStore.getTaskExecution(
        executionId,
      );
    },
  );

  ipcMain.handle(
    'durable-task:list-executions',
    (_event, filters = {}) => {
      return durableExecutionStore.listTaskExecutions(
        filters,
      );
    },
  );

  ipcMain.handle(
    'durable-task:reconcile-execution',
    (_event, executionId) => {
      return durableExecutionRecovery
        .reconcileCompletedExecution(executionId);
    },
  );

  ipcMain.handle(
    'durable-task:get-startup-recovery',
    () => startupRecoveryReport,
  );

  ipcMain.handle(
    'workflow-runtime:list-definitions',
    () =>
      durableExecutionStore.listWorkflowDefinitions(),
  );

  ipcMain.handle(
    'workflow-runtime:get-start-configuration',
    (_event, options) =>
      workflowManager.getStartConfiguration(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:list-definitions',
    () => workflowManager.listDesignerDefinitions(),
  );

  ipcMain.handle(
    'workflow-designer:get-definition',
    (_event, options) =>
      workflowManager.getDesignerDefinition(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:list-task-types',
    () => bpmnDefinitionService.listTaskTypes(),
  );

  ipcMain.handle(
    'workflow-designer:list-scenarios',
    () => bpmnDefinitionService.listScenarios(),
  );

  ipcMain.handle(
    'workflow-designer:validate',
    (_event, options) =>
      workflowManager.validateDesignerDefinition(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:save-draft',
    (_event, options) =>
      workflowManager.saveDefinitionDraft(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:create-draft-from-published',
    (_event, options) =>
      workflowManager.createDraftFromPublished(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:publish',
    (_event, options) =>
      workflowManager.publishDefinition(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:delete-draft',
    (_event, options) =>
      workflowManager.deleteDefinitionDraft(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:archive-workflow',
    (_event, options) =>
      workflowManager.archiveWorkflow(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:unarchive-workflow',
    (_event, options) =>
      workflowManager.unarchiveWorkflow(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-designer:delete-workflow',
    (_event, options) =>
      workflowManager.deleteWorkflow(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-runtime:start-assigned',
    async (
      _event,
      {
        projectId = null,
        variables = {},
        pilotConfiguration = null,
        metadata = {},
        instanceId = null,
      } = {},
    ) => {
      const resolvedProjectId =
        projectId || projectManager?.getActiveProject()?.id;
      if (!resolvedProjectId) {
        throw new Error('Chưa có dự án nào được chọn hoặc mở.');
      }

      return workflowManager.startAssignedWorkflow({
        projectId: resolvedProjectId,
        variables,
        pilotConfiguration,
        metadata,
        instanceId,
      });
    },
  );

  ipcMain.handle(
    'workflow-runtime:start',
    async (
      _event,
      {
        definitionId = null,
        definitionVersion = null,
        variables = {},
        pilotConfiguration = null,
        taskBindings = null,
        metadata = {},
        instanceId = null,
      } = {},
    ) => {
      const project =
        projectManager?.getActiveProject();
      if (!project?.id) {
        throw new Error('Chưa có dự án nào được mở.');
      }

      const assigned = project.workflowDefinition || {
        definitionId: 'daily-podcast-pilot',
        definitionVersion: 1,
      };

      // If definitionId is omitted or matches the project's assigned definition, use startAssignedWorkflow
      if (
        !definitionId ||
        (definitionId === assigned.definitionId &&
          Number(definitionVersion || 1) ===
            Number(assigned.definitionVersion))
      ) {
        return workflowManager.startAssignedWorkflow({
          projectId: project.id,
          variables,
          pilotConfiguration,
          metadata,
          instanceId,
        });
      }

      const projectContext =
        projectFileService.createProjectContext(project);
      const targetVersion = definitionVersion || 1;
      const workflowVariables =
        (definitionId === 'daily-podcast-pilot' ||
          definitionId === 'podcast-pilot-e2e') &&
        pilotConfiguration
          ? {
              ...variables,
              ...workflowPilotTaskMapper
                .prepareStartVariables(
                  pilotConfiguration,
                ),
            }
          : variables;

      return workflowManager.startWorkflow({
        instanceId,
        projectContext,
        definitionId,
        definitionVersion: targetVersion,
        variables: workflowVariables,
        taskBindings,
        metadata,
      });
    },
  );

  ipcMain.handle(
    'workflow-runtime:get-active',
    (_event, requestedProjectId = null) => {
      const resolvedProjectId =
        requestedProjectId || projectManager?.getActiveProject()?.id;

      if (!resolvedProjectId) return null;

      return workflowManager
        .getProjectWorkflowState(resolvedProjectId);
    },
  );

  ipcMain.handle(
    'workflow-runtime:get-latest',
    (_event, requestedProjectId = null) => {
      const resolvedProjectId =
        requestedProjectId || projectManager?.getActiveProject()?.id;

      if (!resolvedProjectId) return null;

      return workflowManager
        .getLatestWorkflowForProject(resolvedProjectId);
    },
  );

  ipcMain.handle(
    'workflow-runtime:get-state',
    (_event, instanceId) =>
      workflowManager.getWorkflowState(instanceId),
  );

  ipcMain.handle(
    'workflow-runtime:get-dashboard',
    (_event, instanceId) =>
      workflowManager.getWorkflowDashboard(
        instanceId,
      ),
  );

  ipcMain.handle(
    'workflow-runtime:get-runtime-input-forms',
    (_event, instanceId) =>
      workflowManager.getRuntimeInputForms(
        instanceId,
      ),
  );

  ipcMain.handle(
    'workflow-runtime:submit-runtime-input',
    (_event, options) =>
      workflowManager.submitRuntimeInput(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-runtime:complete-user-task',
    (
      _event,
      {
        instanceId,
        activityId,
        executionId,
        decision,
        variables = {},
        submissionId,
        actor,
      },
    ) =>
      workflowManager.completeUserTask({
        instanceId,
        activityId,
        executionId,
        decision,
        variables,
        submissionId,
        actor,
      }),
  );

  ipcMain.handle(
    'workflow-runtime:retry-task',
    (_event, options) =>
      workflowManager.retryTaskExecution(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-runtime:inspect-reconciliation',
    (_event, options) =>
      workflowManager.inspectTaskReconciliation(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-runtime:confirm-reconciliation',
    (_event, options) =>
      workflowManager.confirmTaskReconciliation(
        options || {},
      ),
  );

  ipcMain.handle(
    'workflow-runtime:cancel',
    (_event, instanceId) =>
      workflowManager.cancelWorkflow(instanceId),
  );

  ipcMain.handle(
    'workflow-runtime:get-recovery-report',
    () => workflowRecoveryReport,
  );

  ipcMain.handle(
    'workflow-runtime:set-live-view-bounds',
    async (_event, bounds) => {
      return workflowScenarioRunner?.setLiveViewBounds(bounds);
    },
  );

  ipcMain.handle(
    'workflow-runtime:show-live-view',
    async () => {
      return workflowScenarioRunner?.showLiveView();
    },
  );

  ipcMain.handle(
    'workflow-runtime:hide-live-view',
    async () => {
      return workflowScenarioRunner?.hideLiveView();
    },
  );

  ipcMain.handle(
    'workflow-runtime:toggle-live-view',
    async () => {
      return workflowScenarioRunner?.toggleLiveView();
    },
  );

  ipcMain.handle(
    'workflow-runtime:get-live-view-state',
    async () => {
      return workflowScenarioRunner?.getLiveViewState();
    },
  );

  ipcMain.handle(
    'workflow-runtime:inspect-live-view',
    async () => {
      return workflowScenarioRunner?.inspectLiveView();
    },
  );

  ipcMain.handle('studio:save-srt-file', async (_event, { content, defaultName }) => {
    const { dialog } = require('electron');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Lưu File Phụ Đề SRT',
      defaultPath: defaultName || 'subtitles.srt',
      filters: [{ name: 'SRT Subtitles', extensions: ['srt'] }],
    });
    if (!result.canceled && result.filePath) {
      fs.writeFileSync(result.filePath, content, 'utf8');
      return { success: true, filePath: result.filePath };
    }
    return { success: false };
  });

  // 7. Trạm 5: Audio Review & Gemini Linguistic Assistants
  ipcMain.handle('studio:generate-phonetic-script', async (_event, scriptText) => {
    return await geminiService.generatePhonetics(scriptText);
  });

  ipcMain.handle('studio:translate-script', async (_event, { scriptText, targetLang }) => {
    return await geminiService.translateScript(scriptText, targetLang);
  });

  // 8. Tiện ích File System & Media Native
  ipcMain.handle('studio:open-path', (_event, targetPath) => {
    let p = targetPath;
    if (!p) {
      p = path.join(app.getPath('userData'), 'episodes');
    } else if (!path.isAbsolute(p)) {
      // Nếu truyền tên episode (ví dụ 'podcast_20261026_1923'), mở thẳng vào thư mục chunks/
      const chunksFolder = path.join(app.getPath('userData'), 'episodes', p, 'chunks');
      if (fs.existsSync(chunksFolder)) {
        p = chunksFolder;
      } else {
        p = path.join(app.getPath('userData'), 'episodes', p);
      }
    }
    if (!fs.existsSync(p)) {
      fs.mkdirSync(p, { recursive: true });
    }
    shell.openPath(p);
    return true;
  });

  ipcMain.handle('studio:get-audio-data-url', (_event, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error(`File âm thanh không tồn tại: ${filePath}`);
    }
    const buffer = fs.readFileSync(filePath);
    return `data:audio/wav;base64,${buffer.toString('base64')}`;
  });

  ipcMain.handle('studio:save-wav-dialog', async (_event, { sourcePath, defaultName }) => {
    const { dialog } = require('electron');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Tải Xuống File Âm Thanh WAV',
      defaultPath: defaultName || 'audio.wav',
      filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
    });
    if (!result.canceled && result.filePath) {
      fs.copyFileSync(sourcePath, result.filePath);
      return { success: true, filePath: result.filePath };
    }
    return { success: false };
  });

  ipcMain.handle('studio:convert-base64-to-wav', async (_event, { rawInput, defaultName }) => {
    const { dialog } = require('electron');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Lưu File WAV từ Base64',
      defaultPath: defaultName || 'output.wav',
      filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
    });
    if (!result.canceled && result.filePath) {
      const { saveBase64ToWavFile } = require('./wav-parser.cjs');
      const meta = saveBase64ToWavFile(rawInput, result.filePath);
      return { success: true, ...meta };
    }
    return { success: false };
  });

  ipcMain.handle('studio:parse-base64-audio', (_event, rawInput) => {
    const { parseBase64Audio } = require('./wav-parser.cjs');
    return parseBase64Audio(rawInput);
  });


  // 9. Điều khiển cửa sổ (Window Controls)
  ipcMain.handle('studio:window-minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('studio:window-maximize', () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow?.maximize();
    }
  });

  ipcMain.handle('studio:window-close', () => {
    mainWindow?.close();
  });
}

// Khởi chạy vòng đời Electron
app.whenReady().then(async () => {
  protocol.handle('podcast-project', (request) => {
    try {
      if (!projectFileService) {
        return new Response('Project file service is not ready.', {
          status: 503,
        });
      }

      const requestUrl = new URL(request.url);
      if (requestUrl.hostname !== 'media') {
        return new Response('Unsupported project resource.', {
          status: 404,
        });
      }

      const encodedPath = requestUrl.pathname.replace(/^\/+/, '');
      const relativePath = decodeURIComponent(encodedPath);
      const { resolvedPath } =
        projectFileService.resolveProjectPath(relativePath);

      if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
        return new Response('Project file not found.', { status: 404 });
      }

      return net.fetch(pathToFileURL(resolvedPath).toString(), {
        headers: request.headers,
      });
    } catch (error) {
      return new Response(
        error instanceof Error ? error.message : 'Invalid project path.',
        { status: 400 },
      );
    }
  });

  try {
    await createWindow();
    registerIpcHandlers();
  } catch (error) {
    console.error(
      '[Main] Không thể khởi tạo ứng dụng:',
      error,
    );
    dialog.showErrorBox(
      'Không thể khởi động Daily Podcast Studio',
      error instanceof Error
        ? error.message
        : 'Durable execution database không thể khởi tạo.',
    );
    app.quit();
    return;
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow().catch((error) => {
        console.error(
          '[Main] Không thể tạo lại cửa sổ:',
          error,
        );
      });
    }
  });
});

app.on('before-quit', () => {
  try {
    localMcpBridgeServer?.stop();
    workflowManager?.dispose();
    durableExecutionDatabase?.close();
  } catch (error) {
    console.error(
      '[Main] Không thể đóng durable execution database:',
      error,
    );
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
