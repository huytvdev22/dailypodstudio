// electron/main.cjs
// Electron Main Entry: Window Chrome, Core Services, Preload IPC Bridge
const {
  app,
  BrowserWindow,
  Notification,
  dialog,
  ipcMain,
  net,
  protocol,
  safeStorage,
  shell,
} = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const netNode = require('node:net');
const { pathToFileURL } = require('node:url');

const { PodcastPowerController } = require('./power-controller.cjs');
const { WindowStateManager } = require('./window-state.cjs');
const { AuthManager } = require('./auth.cjs');
const { FirestoreSyncManager } = require('./firestore-sync.cjs');
const { splitScriptIntoChunks } = require('./text-chunker.cjs');
const { WebGatewayService } = require('./web-gateway-service.cjs');
const { SpeechGatewayService } = require('./speech-gateway-service.cjs');
const { ImageGatewayService } = require('./image-gateway-service.cjs');
const {
  SpeechProfileService,
  GEMINI_TTS_VOICES,
} = require('./speech-profile-service.cjs');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');
const { ProjectManager } = require('./project-manager.cjs');
const { buildInitialProjectTextSettings } = require('./project-text-model.cjs');
const { ProjectFileService } = require('./project-file-service.cjs');
const { CapCutDraftService } = require('./capcut-draft-service.cjs');
const { AutomationExecutionGuard } = require('./automation-execution-guard.cjs');
const {
  TaskExecutorRegistry,
  registerDefaultTaskExecutors,
  WorkflowScenarioRunner,
} = require('./task-executors/index.cjs');
const { DurableExecutionDatabase } = require('./durable-execution-database.cjs');
const { DurableExecutionStore } = require('./durable-execution-store.cjs');
const { DurableTaskRunner } = require('./durable-task-runner.cjs');
const { DurableExecutionRecovery } = require('./durable-execution-recovery.cjs');
const { ScenarioLibraryService } = require('./scenario-library-service.cjs');
const { DomainEventBus } = require('./domain-event-bus.cjs');
const { ConversationService } = require('./conversation-service.cjs');
const { FLOW_NODE_SPECS, createDefaultPodcastFlowGraph } = require('./workflow-graph/graph-schema.cjs');
const { validateSrt, applySrtRefFix } = require('./workflow-graph/srt-validator.cjs');
const { GraphWorkflowEngine } = require('./workflow-graph/graph-workflow-engine.cjs');
const { WorkflowService } = require('./workflow-service.cjs');
const { LocalMcpBridgeServer } = require('./mcp/local-mcp-bridge.cjs');
const { createMcpBridgeMethods } = require('./mcp/mcp-bridge-controller.cjs');
const { NotificationStore } = require('./notifications/notification-store.cjs');
const { NotificationSettingsStore } = require('./notifications/notification-settings-store.cjs');
const { NotificationService } = require('./notifications/notification-service.cjs');
const { TelegramActionStore } = require('./notifications/telegram-action-store.cjs');
const { TelegramBotController } = require('./notifications/telegram-bot-controller.cjs');
const { UpdaterSettingsStore } = require('./updater/updater-settings-store.cjs');
const { AppUpdaterService } = require('./updater/app-updater-service.cjs');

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

let mainWindow = null;
let powerController = null;
let windowStateManager = null;
let authManager = null;
let syncManager = null;
let webGatewayService = null;
let speechProfileService = null;
let speechGatewayService = null;
let imageGatewayService = null;
let workflowScenarioRunner = null;
let projectManager = null;
let projectFileService = null;
let capcutDraftService = null;
let automationExecutionGuard = null;
let taskExecutorRegistry = null;
let durableExecutionDatabase = null;
let durableExecutionStore = null;
let durableTaskRunner = null;
let durableExecutionRecovery = null;
let startupRecoveryReport = null;
let scenarioLibraryService = null;
let domainEventBus = null;
let graphWorkflowEngine = null;
let workflowService = null;
let conversationService = null;
let notificationService = null;
let telegramBotController = null;
let appUpdaterService = null;
let startupUpdateCheckTimer = null;
let isStartupRecoveryInProgress = false;
let localMcpBridgeServer = null;
const rendererConsoleErrors = [];
let isAppQuitting = false;

const isMac = process.platform === 'darwin';
const isSmokeTest =
  process.argv.includes('--smoke-test') || Boolean(process.env.DPS_SMOKE_FILE);

if (process.env.DPS_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.DPS_USER_DATA_DIR));
}
if (process.platform === 'win32') {
  app.setAppUserModelId('dev.huytv.dailypodcaststudio');
}

function getProjectStorageSettingsPath() {
  return path.join(app.getPath('userData'), 'project-storage-settings.json');
}

function getProjectStorageSettings() {
  return readJsonSafe(getProjectStorageSettingsPath(), {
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

async function stopActiveAutomation(timeoutMs = 15000) {
  const owner = automationExecutionGuard?.getOwner();
  if (!owner) {
    return { stopped: true, owner: null };
  }

  if (owner.kind === 'scenario' || owner.kind === 'workflow-scenario') {
    await workflowScenarioRunner?.stopRun();
    const stopped = (await workflowScenarioRunner?.waitForIdle(timeoutMs)) ?? true;
    if (!stopped) {
      throw new Error('Scenario automation chưa dừng an toàn trong thời gian cho phép.');
    }
  } else if (owner.kind === 'audio') {
    await speechGatewayService?.stopBatchAutomation();
    const stopped = (await speechGatewayService?.waitForIdle(timeoutMs)) ?? true;
    if (!stopped) {
      throw new Error('Audio automation chưa dừng an toàn trong thời gian cho phép.');
    }
  } else if (owner.kind.startsWith('workflow-graph:')) {
    const instanceId = owner.kind.slice('workflow-graph:'.length);
    await workflowService?.cancelWorkflow(instanceId);
  } else {
    throw new Error(`Không thể dừng automation không xác định "${owner.kind}".`);
  }

  const remainingOwner = automationExecutionGuard?.getOwner() || null;
  if (remainingOwner) {
    throw new Error('Automation đã nhận yêu cầu dừng nhưng chưa giải phóng quyền thực thi.');
  }

  return { stopped: true, owner };
}

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = new netNode.Socket();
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
      await win.loadURL(devServerUrl);
      return;
    }
  }

  if (fs.existsSync(distIndex)) {
    await win.loadFile(distIndex);
  } else {
    await win.loadURL(devServerUrl);
  }
}

async function createWindow() {
  const userDataPath = app.getPath('userData');
  domainEventBus = new DomainEventBus({ logger: console });
  domainEventBus.subscribe((event) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('domain:event', event);
    }
  });
  ensureAppUpdaterService(userDataPath);
  windowStateManager = new WindowStateManager(userDataPath);
  authManager = new AuthManager(userDataPath);
  syncManager = new FirestoreSyncManager(userDataPath);
  scenarioLibraryService = new ScenarioLibraryService({
    syncManager,
    authManager,
    logger: console,
    onChanged: (event) => {
      mainWindow?.webContents?.send('scenario-library:changed', event);
      domainEventBus?.emit({
        type: event?.type || 'scenario.updated',
        entityId: event?.scenarioId || null,
        origin: event?.actor === 'mcp-agent' ? 'mcp' : 'ui',
        actorId: event?.actor || 'system',
        payload: event,
      });
    },
  });
  webGatewayService = new WebGatewayService(userDataPath);
  speechProfileService = new SpeechProfileService({
    userDataPath,
    syncManager,
    logger: console,
    onChanged: (event) => {
      mainWindow?.webContents?.send('speech-profiles:changed', event);
      domainEventBus?.emit({
        type: event?.type || 'speech-profile.updated',
        entityId: event?.profileName || null,
        origin: event?.actor === 'mcp-agent' ? 'mcp' : 'ui',
        actorId: event?.actor || 'system',
        payload: event,
      });
    },
  });
  projectManager = new ProjectManager(userDataPath);
  projectFileService = new ProjectFileService(projectManager);
  capcutDraftService = new CapCutDraftService({ userDataPath });
  automationExecutionGuard = new AutomationExecutionGuard();
  powerController = new PodcastPowerController(console);

  speechGatewayService = new SpeechGatewayService({
    webGatewayService,
    userDataPath,
    powerController,
    projectManager,
    projectFileService,
    speechProfileService,
    executionGuard: automationExecutionGuard,
    logger: console,
  });
  imageGatewayService = new ImageGatewayService({
    webGatewayService,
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
  taskExecutorRegistry = registerDefaultTaskExecutors(new TaskExecutorRegistry(), {
    scenarioRunner: workflowScenarioRunner,
    speechService: speechGatewayService,
    imageService: imageGatewayService,
    projectManager,
    splitScript: splitScriptIntoChunks,
  });

  durableExecutionDatabase = new DurableExecutionDatabase({
    databasePath: path.join(userDataPath, 'workflow-runtime', 'workflow-runtime.sqlite'),
    logger: console,
  });
  await durableExecutionDatabase.initialize();
  conversationService = new ConversationService({
    database: durableExecutionDatabase,
    webGatewayService,
    projectManager,
    domainEventBus,
    logger: console,
  });
  workflowScenarioRunner.conversationService = conversationService;
  durableExecutionStore = new DurableExecutionStore({
    database: durableExecutionDatabase,
  });
  durableTaskRunner = new DurableTaskRunner({
    registry: taskExecutorRegistry,
    store: durableExecutionStore,
    logger: console,
  });
  durableExecutionRecovery = new DurableExecutionRecovery({
    store: durableExecutionStore,
    taskRunner: durableTaskRunner,
    logger: console,
  });
  startupRecoveryReport = durableExecutionRecovery.reconcileStartup();
  try {
    const startupCompactReport = durableExecutionStore.compactHistoricalWorkflowData({
      keepLatestPerFlow: 1,
      maxEventAgeDays: 14,
      compactTerminalTaskAfterDays: 3,
      vacuum: true,
    });
    const compactedTotal =
      startupCompactReport.compactedInstances +
      startupCompactReport.compactedActivities +
      startupCompactReport.sanitizedProgressRows +
      startupCompactReport.compactedTasks +
      startupCompactReport.deletedEvents +
      startupCompactReport.deletedSnapshots;
    if (compactedTotal > 0 || startupCompactReport.vacuumed) {
      const beforeMb = (startupCompactReport.fileSizeBefore / (1024 * 1024)).toFixed(2);
      const afterMb = (startupCompactReport.fileSizeAfter / (1024 * 1024)).toFixed(2);
      console.log(
        `[Database] Compact lịch sử workflow: instances=${startupCompactReport.compactedInstances}, activities=${startupCompactReport.compactedActivities}, progress=${startupCompactReport.sanitizedProgressRows}, tasks=${startupCompactReport.compactedTasks}, events=${startupCompactReport.deletedEvents}, snapshots=${startupCompactReport.deletedSnapshots}, vacuum=${startupCompactReport.vacuumed} (${beforeMb} MB -> ${afterMb} MB)`,
      );
    }
  } catch (compactError) {
    console.warn(
      '[Database] Bỏ qua lỗi compact lịch sử workflow khi khởi động:',
      compactError?.message || compactError,
    );
  }

  const notificationStore = new NotificationStore({
    database: durableExecutionDatabase,
  });
  const notificationSettingsStore = new NotificationSettingsStore(userDataPath, {
    safeStorage,
    logger: console,
  });
  const windowIconForNotif = path.join(__dirname, '../assets/icon.png');
  notificationService = new NotificationService({
    store: notificationStore,
    settingsStore: notificationSettingsStore,
    domainEventBus,
    projectManager,
    app,
    NotificationClass: Notification,
    getMainWindow: () => mainWindow,
    iconPath: fs.existsSync(windowIconForNotif) ? windowIconForNotif : null,
    onNotificationClicked: (notification) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(
          'notification:navigate',
          notification.actionTarget || (notification.projectId ? { projectId: notification.projectId, surface: 'workflow' } : null),
        );
      }
    },
    logger: console,
  });
  notificationService.attachDomainEventBus(domainEventBus);
  notificationService.syncDockBadge();

  ensureAppUpdaterService(userDataPath);

  graphWorkflowEngine = new GraphWorkflowEngine({
    store: durableExecutionStore,
    taskRunner: durableTaskRunner,
    executionGuard: automationExecutionGuard,
    scenarioLibraryService,
    speechService: speechGatewayService,
    projectFileService,
    projectManager,
    webGatewayService,
    capcutDraftService,
    conversationService,
    notificationService,
    eventBus: domainEventBus,
    logger: console,
  });
  conversationService.isConversationInUseByRunningWorkflow = (
    projectId,
    conversationUid,
    gatewayKey,
  ) =>
    graphWorkflowEngine.isConversationInUseByRunningWorkflow(
      projectId,
      conversationUid,
      gatewayKey,
    );
  workflowService = new WorkflowService({
    store: durableExecutionStore,
    graphEngine: graphWorkflowEngine,
    taskExecutorRegistry,
    scenarioLibraryService,
    speechProfileService,
    eventBus: domainEventBus,
    logger: console,
  });
  workflowService.ensureDefaultFlowDraft();

  const telegramActionStore = new TelegramActionStore({
    database: durableExecutionDatabase,
  });
  telegramBotController = new TelegramBotController({
    telegramAdapter: notificationService.getChannelAdapter('telegram'),
    actionStore: telegramActionStore,
    settingsStore: notificationSettingsStore,
    workflowService,
    conversationService,
    durableExecutionStore,
    domainEventBus,
    projectManager,
    projectFileService,
    webGatewayService,
    notificationService,
    remoteMethods: buildSharedMcpMethods({
      defaultActor: 'telegram-bot',
      defaultOrigin: 'telegram',
    }),
    logger: console,
  });
  notificationService.setTelegramDeliveryInterceptor((notification, ctx) =>
    telegramBotController.handleOutboundTelegramNotification(notification, ctx),
  );
  telegramBotController.attachDomainEventBus(domainEventBus);
  if (!isSmokeTest) {
    telegramBotController.start();
  }

  const initialBounds = windowStateManager.getBounds();
  const windowIconPath = path.join(__dirname, '../assets/icon.png');
  mainWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: 980,
    minHeight: 640,
    title: 'Daily Podcast Studio',
    ...(fs.existsSync(windowIconPath) ? { icon: windowIconPath } : {}),
    show: false,
    backgroundColor: '#ffffff',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    transparent: false,
    ...(isMac
      ? {
          trafficLightPosition: { x: 16, y: 15 },
        }
      : {
          titleBarOverlay: {
            color: '#f9fafb',
            symbolColor: '#4b5563',
            height: 44,
          },
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level < 2) return;
    if (level >= 3) {
      rendererConsoleErrors.push({
        timestamp: new Date().toISOString(),
        message,
        sourceId: sourceId || '',
        line: line || 0,
      });
      if (rendererConsoleErrors.length > 50) {
        rendererConsoleErrors.shift();
      }
    }
    console.error(
      `[Renderer:${level === 3 ? 'error' : 'warning'}] ${message}` +
        (sourceId ? `\n  at ${sourceId}:${line || 0}` : ''),
    );
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Renderer] Render process terminated:', details);
  });

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      if (!isMainFrame) return;
      console.error('[Renderer] Main frame failed to load:', {
        errorCode,
        errorDescription,
        validatedUrl,
      });
    },
  );

  mainWindow.on('resize', () => windowStateManager.saveState(mainWindow));
  mainWindow.on('move', () => windowStateManager.saveState(mainWindow));
  mainWindow.on('close', (event) => {
    windowStateManager.saveState(mainWindow);
    if (process.platform === 'darwin' && !isAppQuitting && !isSmokeTest) {
      event.preventDefault();
      if (mainWindow.isFullScreen()) {
        mainWindow.setFullScreen(false);
      }
      mainWindow.hide();
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (process.env.DPS_HEADLESS !== '1' && !isSmokeTest) {
      mainWindow.show();
    }
    speechGatewayService.attachWindow(mainWindow);

    if (
      !isSmokeTest &&
      process.env.DPS_HEADLESS !== '1' &&
      appUpdaterService?.getSettings?.().autoCheckOnStartup &&
      !startupUpdateCheckTimer
    ) {
      startupUpdateCheckTimer = setTimeout(() => {
        startupUpdateCheckTimer = null;
        void appUpdaterService?.checkForUpdates({ manual: false });
      }, 5000);
    }
  });

  if (!localMcpBridgeServer) {
    localMcpBridgeServer = new LocalMcpBridgeServer({
      userDataPath,
      domainEventBus,
      methods: buildSharedMcpMethods(),
      logger: console,
    });
    await localMcpBridgeServer.start();
  }

  await loadAppInterface(mainWindow);
}

function buildSharedMcpMethods(overrides = {}) {
  return createMcpBridgeMethods({
    app,
    domainEventBus,
    projectManager,
    projectFileService,
    scenarioLibraryService,
    speechProfileService,
    workflowService,
    conversationService,
    notificationService,
    webGatewayService,
    speechGatewayService,
    syncManager,
    durableExecutionStore,
    automationExecutionGuard,
    splitScriptIntoChunks,
    getProjectStorageSettings,
    getAutomationState,
    stopActiveAutomation,
    getMainWindow: () => mainWindow,
    getRendererConsoleErrors: () => [...rendererConsoleErrors],
    ...overrides,
  });
}

function registerIpcHandlers() {
  const assertProjectCanChange = (targetProjectId = null) => {
    const owner = automationExecutionGuard?.getOwner();
    if (!owner) return;
    if (targetProjectId && owner.projectId === targetProjectId) {
      return;
    }
    throw new Error(
      `Project "${owner.projectId}" đang chạy ${owner.kind}. Hãy dừng automation an toàn trước khi chuyển Project.`,
    );
  };

  const resolveProjectIdAtPath = (selectedPath) => {
    try {
      const resolvedPath = path.resolve(selectedPath);
      const projectFile =
        fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isDirectory()
          ? path.join(resolvedPath, 'project.json')
          : resolvedPath;
      const raw = readJsonSafe(projectFile, null);
      return typeof raw?.id === 'string' ? raw.id : null;
    } catch {
      return null;
    }
  };

  // Project Storage & Hub
  ipcMain.handle('project-storage:get-settings', () => getProjectStorageSettings());

  ipcMain.handle('project-storage:choose-directory', async () => {
    const currentSettings = getProjectStorageSettings();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn thư mục chung chứa các dự án',
      defaultPath: currentSettings.projectsDirectory || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });

    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true, settings: currentSettings };
    }

    const settings = { projectsDirectory: path.resolve(result.filePaths[0]) };
    writeAtomicJson(getProjectStorageSettingsPath(), settings);
    return { canceled: false, settings };
  });

  ipcMain.handle('project-storage:save-settings', (_event, settings) => {
    const projectsDirectory = String(settings?.projectsDirectory || '').trim();
    if (!projectsDirectory) {
      throw new Error('Vui lòng chọn thư mục chung chứa các dự án.');
    }

    const resolvedDirectory = path.resolve(projectsDirectory);
    fs.mkdirSync(resolvedDirectory, { recursive: true });
    const normalizedSettings = { projectsDirectory: resolvedDirectory };
    writeAtomicJson(getProjectStorageSettingsPath(), normalizedSettings);
    return normalizedSettings;
  });

  ipcMain.handle('project:create', async (_event, payload = {}) => {
    assertProjectCanChange();
    const { name, channel, textProvider, textModel, textReasoning } =
      typeof payload === 'string' ? { name: payload } : payload || {};
    const settings = getProjectStorageSettings();
    const projectsDirectory = String(settings.projectsDirectory || '').trim();
    if (!projectsDirectory) {
      throw new Error(
        'Chưa cấu hình thư mục chung chứa dự án. Vui lòng chọn thư mục tại phần Cài đặt.',
      );
    }

    const resolvedDirectory = path.resolve(projectsDirectory);
    fs.mkdirSync(resolvedDirectory, { recursive: true });
    const initialTextSettings = buildInitialProjectTextSettings(
      { textProvider, textModel, textReasoning },
      webGatewayService,
    );
    return {
      canceled: false,
      project: projectManager.createProject({
        name,
        parentDirectory: resolvedDirectory,
        channel: channel || '',
        settings: initialTextSettings,
      }),
    };
  });

  const uiBridgeMethods = buildSharedMcpMethods({
    defaultActor: 'user-ui',
    defaultOrigin: 'ui',
  });

  ipcMain.handle('project:clone', async (_event, payload = {}) => {
    const openImmediately = payload?.openImmediately !== false;
    if (openImmediately) {
      assertProjectCanChange();
    }
    const settings = getProjectStorageSettings();
    const projectsDirectory = String(
      payload?.parentDirectory || settings.projectsDirectory || '',
    ).trim();
    if (!projectsDirectory) {
      throw new Error(
        'Chưa cấu hình thư mục chung chứa dự án. Vui lòng chọn thư mục tại phần Cài đặt.',
      );
    }

    const clonedProject = await uiBridgeMethods.cloneProject({
      sourceProjectFile: payload?.sourceProjectFile || null,
      sourceProjectId: payload?.sourceProjectId || null,
      name: payload?.name,
      channel: payload?.channel,
      parentDirectory: projectsDirectory,
      copyFiles: Boolean(payload?.copyFiles),
      keepStartValues: payload?.keepStartValues !== false,
      activateInUI: openImmediately,
    });

    return {
      canceled: false,
      project: clonedProject,
      openImmediately,
    };
  });

  ipcMain.handle('project:open', async (_event, projectFile) => {
    let selectedPath = projectFile;
    if (!selectedPath) {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Mở dự án Podcast Studio',
        properties: ['openFile'],
        filters: [{ name: 'Podcast Studio Project', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePaths[0]) {
        return { canceled: true };
      }
      selectedPath = result.filePaths[0];
    }

    assertProjectCanChange(resolveProjectIdAtPath(selectedPath));

    return {
      canceled: false,
      project: projectManager.openProject(selectedPath),
    };
  });

  ipcMain.handle('project:close', async (_event, options = {}) => {
    const owner = automationExecutionGuard?.getOwner();
    if (owner) {
      if (options?.stopAutomation !== true) {
        return {
          closed: false,
          requiresConfirmation: true,
          automation: getAutomationState(),
        };
      }
      await stopActiveAutomation(
        Math.max(1000, Math.min(60000, Number(options?.timeoutMs) || 15000)),
      );
    }
    return projectManager.closeProject();
  });

  ipcMain.handle('project:get-active', () => projectManager.getActiveProject());
  ipcMain.handle('automation:get-state', () => getAutomationState());
  ipcMain.handle('automation:stop-active', (_event, options = {}) =>
    stopActiveAutomation(
      Math.max(1000, Math.min(60000, Number(options?.timeoutMs) || 15000)),
    ),
  );
  ipcMain.handle('project:save-settings', (_event, settings) => {
    const updated = projectManager.saveSettings(settings);
    domainEventBus?.emit?.({
      type: 'project.updated',
      projectId: updated.id,
      entityId: updated.id,
      origin: 'ui',
      actorId: 'user-ui',
      payload: { project: updated },
    });
    return updated;
  });
  ipcMain.handle('project:get-recent', () => projectManager.getRecentProjects());
  ipcMain.handle('project:remove-recent', (_event, projectFile) =>
    projectManager.removeRecentProject(projectFile),
  );
  ipcMain.handle('project:update-channel', (_event, params = {}) => {
    const result = projectManager.updateProjectChannel(params);
    const active = projectManager.getActiveProject();
    domainEventBus?.emit?.({
      type: 'project.list.changed',
      projectId: result.project?.id || null,
      entityId: result.project?.id || null,
      origin: 'ui',
      actorId: 'user-ui',
      payload: {
        action: 'channel-updated',
        projectId: result.project?.id || null,
        channel: result.project?.channel || '',
      },
    });
    if (active && result.project?.id && active.id === result.project.id) {
      domainEventBus?.emit?.({
        type: 'project.updated',
        projectId: active.id,
        entityId: active.id,
        origin: 'ui',
        actorId: 'user-ui',
        payload: { project: active },
      });
    }
    return result;
  });
  ipcMain.handle('project:rename', (_event, params = {}) => {
    const result = projectManager.renameProject(params);
    const active = projectManager.getActiveProject();
    domainEventBus?.emit?.({
      type: 'project.list.changed',
      projectId: result.project?.id || null,
      entityId: result.project?.id || null,
      origin: 'ui',
      actorId: 'user-ui',
      payload: {
        action: 'renamed',
        projectId: result.project?.id || null,
        name: result.project?.name || '',
      },
    });
    if (active && result.project?.id && active.id === result.project.id) {
      domainEventBus?.emit?.({
        type: 'project.updated',
        projectId: active.id,
        entityId: active.id,
        origin: 'ui',
        actorId: 'user-ui',
        payload: { project: active },
      });
    }
    return {
      ...result,
      activeProject:
        active && result.project?.id && active.id === result.project.id
          ? active
          : null,
    };
  });
  ipcMain.handle('project:remove-missing-recent', () => {
    const recentProjects = projectManager.removeMissingRecentProjects();
    domainEventBus?.emit?.({
      type: 'project.list.changed',
      origin: 'ui',
      actorId: 'user-ui',
      payload: { action: 'cleaned-missing' },
    });
    return recentProjects;
  });
  ipcMain.handle('project:reveal', (_event, projectDirectory) => {
    if (!projectDirectory) return false;
    shell.showItemInFolder(path.join(projectDirectory, 'project.json'));
    return true;
  });

  // Project Files Sandbox
  ipcMain.handle('project:list-files', (_event, relativePath = '') =>
    projectFileService.listDirectory(relativePath),
  );
  ipcMain.handle('project:list-text-files', () =>
    projectFileService.listProjectTextFiles(),
  );
  ipcMain.handle('project:list-image-files', () =>
    projectFileService.listProjectImageFiles(),
  );
  ipcMain.handle('project:list-media-files', () =>
    projectFileService.listProjectMediaFiles(),
  );
  ipcMain.handle('project:get-file-info', (_event, relativePath) => {
    const fileInfo = projectFileService.getFileInfo(relativePath);
    return {
      ...fileInfo,
      mediaUrl:
        fileInfo.previewKind === 'audio' ||
        fileInfo.previewKind === 'image' ||
        fileInfo.previewKind === 'video'
          ? `podcast-project://media/${encodeURIComponent(fileInfo.relativePath)}`
          : undefined,
    };
  });
  ipcMain.handle('project:read-text-file', (_event, relativePath) =>
    projectFileService.readTextFile(relativePath),
  );
  ipcMain.handle('project:write-text-file', (_event, { relativePath, content }) => {
    const written = projectFileService.writeTextFile(relativePath, content);
    const activeProject = projectManager.getActiveProject();
    domainEventBus?.emit({
      type: 'project.files.changed',
      projectId: activeProject?.id || null,
      entityId: written.relativePath,
      origin: 'ui',
      actorId: 'user-ui',
      payload: {
        action: 'updated',
        relativePath: written.relativePath,
      },
    });
    return written;
  });
  ipcMain.handle(
    'project:delete-paths',
    async (_event, { relativePaths } = {}) => {
      const result = await projectFileService.deletePaths(relativePaths, null, {
        trashItem: (fullPath) => shell.trashItem(fullPath),
      });
      const activeProject = projectManager.getActiveProject();
      domainEventBus?.emit({
        type: 'project.files.changed',
        projectId: activeProject?.id || null,
        entityId: result.deleted[0] || null,
        origin: 'ui',
        actorId: 'user-ui',
        payload: {
          action: 'deleted',
          deleted: result.deleted,
        },
      });
      return result;
    },
  );
  ipcMain.handle(
    'project:rename-path',
    (_event, { relativePath, newName } = {}) => {
      const result = projectFileService.renamePath(relativePath, newName);
      const activeProject = projectManager.getActiveProject();
      domainEventBus?.emit({
        type: 'project.files.changed',
        projectId: activeProject?.id || null,
        entityId: result.newRelativePath,
        origin: 'ui',
        actorId: 'user-ui',
        payload: {
          action: 'renamed',
          oldRelativePath: result.oldRelativePath,
          relativePath: result.newRelativePath,
        },
      });
      return result;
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

  ipcMain.handle('dialog:choose-file', async (_event, options = {}) => {
    const kind = String(options?.kind || 'all').trim().toLowerCase();
    let filters;
    if (kind === 'image') {
      filters = [
        { name: 'Tệp ảnh', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
        { name: 'Tất cả tệp', extensions: ['*'] },
      ];
    } else if (kind === 'text') {
      filters = [
        { name: 'Tệp văn bản', extensions: ['txt', 'md', 'json', 'srt', 'csv', 'log'] },
        { name: 'Tất cả tệp', extensions: ['*'] },
      ];
    } else if (kind === 'srt') {
      filters = [
        { name: 'Tệp phụ đề SRT', extensions: ['srt', 'txt'] },
        { name: 'Tất cả tệp', extensions: ['*'] },
      ];
    } else if (kind === 'media') {
      filters = [
        {
          name: 'Tệp Audio / Video',
          extensions: ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'mp4', 'webm', 'mov', 'm4v'],
        },
        { name: 'Tất cả tệp', extensions: ['*'] },
      ];
    }

    let resolvedDefaultPath;
    const rawDefault = String(options?.defaultPath || '').trim();
    if (rawDefault) {
      const expanded =
        rawDefault === '~' || rawDefault.startsWith('~/') || rawDefault.startsWith('~\\')
          ? path.join(os.homedir(), rawDefault.slice(1))
          : rawDefault;
      if (path.isAbsolute(expanded)) {
        const candidate = path.resolve(expanded);
        if (fs.existsSync(candidate)) {
          resolvedDefaultPath = candidate;
        } else if (fs.existsSync(path.dirname(candidate))) {
          resolvedDefaultPath = path.dirname(candidate);
        }
      }
    }
    if (!resolvedDefaultPath) {
      const activeDir = projectManager.getActiveProject()?.projectDirectory;
      if (activeDir && fs.existsSync(activeDir)) {
        resolvedDefaultPath = activeDir;
      }
    }

    const dialogOptions = {
      title: String(options?.title || 'Chọn tệp').trim() || 'Chọn tệp',
      defaultPath: resolvedDefaultPath,
      properties: ['openFile'],
      ...(filters ? { filters } : {}),
    };
    const ownerWindow =
      mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const result = ownerWindow
      ? await dialog.showOpenDialog(ownerWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true, filePath: null };
    }

    return {
      canceled: false,
      filePath: path.resolve(result.filePaths[0]),
    };
  });

  // Google Account & Firestore Sync
  ipcMain.handle('studio:save-google-user', (_event, userData) =>
    authManager.saveUser(userData),
  );
  ipcMain.handle('studio:get-google-user', () => authManager.getCurrentUser());
  ipcMain.handle('studio:google-logout', () => {
    authManager.logout();
    return true;
  });
  ipcMain.handle('studio:sync-configs', async (_event, manualEmail) => {
    const user = authManager.getCurrentUser();
    const email = manualEmail || user?.email;
    if (!email) {
      throw new Error('Chưa đăng nhập hoặc chưa cung cấp email tài khoản Google');
    }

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
  ipcMain.handle('studio:get-local-configs', () => syncManager.getLocalConfigs());
  ipcMain.handle('studio:get-local-profiles', () => speechProfileService.getProfiles());

  // Speech Profiles (Single Domain Authority)
  ipcMain.handle('speech-profiles:list', () => speechProfileService.getProfiles());
  ipcMain.handle('speech-profiles:get-voices', () => [...GEMINI_TTS_VOICES]);
  ipcMain.handle('speech-profiles:save', (_event, params = {}) =>
    speechProfileService.saveProfile(params, { actor: 'user-ui' }),
  );
  ipcMain.handle('speech-profiles:delete', (_event, params = {}) =>
    speechProfileService.deleteProfile(params, { actor: 'user-ui' }),
  );
  ipcMain.handle('speech-profiles:set-active', (_event, params = {}) =>
    speechProfileService.setActiveProfile(params, { actor: 'user-ui' }),
  );

  // Scenario Library (Single Domain Authority)
  ipcMain.handle('scenario-library:list', async () => scenarioLibraryService.listScenarios());
  ipcMain.handle('scenario-library:assign-id', async (_event, reference) => {
    const user = authManager.getCurrentUser();
    if (!user?.email) {
      throw new Error('Cần kết nối tài khoản Firestore trước khi migrate Scenario.');
    }
    return syncManager.migrateLegacyScenario({
      email: user.email,
      accessToken: user.accessToken,
      reference: reference || {},
    });
  });
  ipcMain.handle('scenario-library:create', async (_event, scenario) =>
    scenarioLibraryService.createScenario(scenario || {}, { actor: 'user-ui' }),
  );
  ipcMain.handle('scenario-library:update', async (_event, scenario) =>
    scenarioLibraryService.updateScenario(scenario || {}, { actor: 'user-ui' }),
  );
  ipcMain.handle('scenario-library:archive', async (_event, options) =>
    scenarioLibraryService.archiveScenario(
      {
        id: options?.scenarioId || options?.id,
        expectedUpdateTime: options?.expectedUpdateTime,
      },
      { actor: 'user-ui' },
    ),
  );

  // Web Gateway API (codex-chatgpt-web)
  ipcMain.handle('gateway:get-settings', () => webGatewayService.getSettings());
  ipcMain.handle('gateway:save-settings', (_event, settings) =>
    webGatewayService.saveSettings(settings),
  );
  ipcMain.handle('gateway:check-health', async (_event, options = {}) =>
    webGatewayService.checkHealth(options),
  );
  ipcMain.handle('gateway:list-models', async (_event, options = {}) =>
    webGatewayService.listModels(options),
  );

  // MCP Server config info cho AI Agent (Antigravity / Cursor / Claude)
  ipcMain.handle('mcp:get-config-info', () => {
    const candidates = app.isPackaged
      ? [
          path.join(process.resourcesPath, 'app.asar.unpacked', 'electron', 'mcp', 'dps-mcp-server.cjs'),
          path.join(process.resourcesPath, 'electron', 'mcp', 'dps-mcp-server.cjs'),
          path.join(__dirname, 'mcp', 'dps-mcp-server.cjs'),
        ]
      : [path.join(__dirname, 'mcp', 'dps-mcp-server.cjs')];
    const resolvedPath = candidates.find((p) => fs.existsSync(p)) || candidates[0];
    const configObject = {
      mcpServers: {
        'daily-podcast-studio': {
          command: 'node',
          args: [resolvedPath],
        },
      },
    };
    return {
      serverName: 'daily-podcast-studio',
      serverScriptPath: resolvedPath,
      exists: fs.existsSync(resolvedPath),
      configSnippet: JSON.stringify(configObject, null, 2),
    };
  });

  // CapCut Drafts Storage & Listing
  ipcMain.handle('capcut:get-settings', () => capcutDraftService.getSettings());
  ipcMain.handle('capcut:choose-directory', async () => {
    const currentSettings = capcutDraftService.getSettings();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn thư mục chứa dự án CapCut (com.lveditor.draft)',
      defaultPath: currentSettings.directoryExists
        ? currentSettings.draftsDirectory
        : undefined,
      properties: ['openDirectory'],
    });

    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true, settings: currentSettings };
    }

    const settings = capcutDraftService.saveSettings({
      draftsDirectory: result.filePaths[0],
    });
    domainEventBus?.emit({
      type: 'capcut.settings.changed',
      entityId: 'capcut-storage',
      origin: 'ui',
      actorId: 'user-ui',
      payload: { settings },
    });
    return { canceled: false, settings };
  });
  ipcMain.handle('capcut:save-settings', (_event, settings = {}) => {
    const updated = capcutDraftService.saveSettings(settings);
    domainEventBus?.emit({
      type: 'capcut.settings.changed',
      entityId: 'capcut-storage',
      origin: 'ui',
      actorId: 'user-ui',
      payload: { settings: updated },
    });
    return updated;
  });
  ipcMain.handle('capcut:list-drafts', () => capcutDraftService.listDrafts());

  // SRT Validate & Manual Quick Fix
  ipcMain.handle('srt:validate', (_event, payload = {}) => {
    const filePath = String(payload?.filePath || '').trim();
    const fromFile = Boolean(payload?.fromFile);
    let targetSrt =
      payload?.srt !== undefined && payload?.srt !== null
        ? String(payload.srt)
        : '';

    if (filePath && (fromFile || payload?.srt === undefined || payload?.srt === null)) {
      const fileData = projectFileService.readTextFile(filePath);
      targetSrt = String(fileData.content ?? '');
    }

    const refSrt =
      payload?.refSrt !== undefined && payload?.refSrt !== null
        ? String(payload.refSrt)
        : '';
    const checkIntegrity = payload?.checkIntegrity !== false;
    const label =
      String(payload?.label || '').trim() ||
      (filePath ? path.basename(filePath) : 'Validate SRT');

    const validation = validateSrt(targetSrt, {
      refSrt,
      checkIntegrity,
    });
    const report = {
      ...validation,
      fixedCount: 0,
      autoFixed: false,
      filePath: filePath || null,
      label,
      checkIntegrity,
    };

    if (payload?.instanceId && payload?.executionId) {
      workflowService.updateSrtValidateActivityResult(
        {
          instanceId: payload.instanceId,
          activityId: payload.activityId || null,
          executionId: payload.executionId,
          srt: targetSrt,
          report,
          filePath: filePath || undefined,
        },
        { actor: 'user-ui', origin: 'ui' },
      );
    }

    return {
      srt: targetSrt,
      report,
    };
  });

  ipcMain.handle('srt:apply-fix', (_event, payload = {}) => {
    const filePath = String(payload?.filePath || '').trim();
    const saveToFilePath = String(payload?.saveToFilePath || '').trim();
    const fromFile = Boolean(payload?.fromFile);
    const saveOnly = Boolean(payload?.saveOnly);
    let currentSrt =
      payload?.srt !== undefined && payload?.srt !== null
        ? String(payload.srt)
        : '';

    if (filePath && (fromFile || payload?.srt === undefined || payload?.srt === null)) {
      const fileData = projectFileService.readTextFile(filePath);
      currentSrt = String(fileData.content ?? '');
    }

    const refSrt =
      payload?.refSrt !== undefined && payload?.refSrt !== null
        ? String(payload.refSrt)
        : '';
    const blockId =
      payload?.blockId !== undefined && payload?.blockId !== null
        ? String(payload.blockId)
        : null;
    const checkIntegrity = payload?.checkIntegrity !== false;

    const fixResult =
      !saveOnly && refSrt.trim()
        ? applySrtRefFix(currentSrt, refSrt, { blockId })
        : {
            fixedSrt: currentSrt,
            fixedCount: 0,
            fixedBlockIds: [],
          };

    const targetSavePath = saveToFilePath || filePath;
    let savedPath = null;
    if (
      targetSavePath &&
      (fixResult.fixedCount > 0 || Boolean(saveToFilePath) || saveOnly)
    ) {
      const writtenFile = projectFileService.writeOrCreateTextFile(
        targetSavePath,
        fixResult.fixedSrt,
        { overwrite: true },
      );
      savedPath = writtenFile.relativePath;
      const activeProject = projectManager.getActiveProject();
      domainEventBus?.emit({
        type: 'project.files.changed',
        projectId: activeProject?.id || null,
        entityId: writtenFile.relativePath,
        origin: 'ui',
        actorId: 'user-ui',
        payload: {
          relativePath: writtenFile.relativePath,
          written: Boolean(writtenFile.written),
        },
      });
    }

    const effectiveFilePath = savedPath || filePath || null;
    const label =
      String(payload?.label || '').trim() ||
      (effectiveFilePath ? path.basename(effectiveFilePath) : 'Validate SRT');

    const validation = validateSrt(fixResult.fixedSrt, {
      refSrt,
      checkIntegrity,
    });
    const report = {
      ...validation,
      fixedCount: fixResult.fixedCount,
      autoFixed: fixResult.fixedCount > 0,
      filePath: effectiveFilePath,
      label,
      checkIntegrity,
    };

    if (payload?.instanceId && payload?.executionId) {
      workflowService.updateSrtValidateActivityResult(
        {
          instanceId: payload.instanceId,
          activityId: payload.activityId || null,
          executionId: payload.executionId,
          srt: fixResult.fixedSrt,
          report,
          filePath: savedPath || undefined,
        },
        { actor: 'user-ui', origin: 'ui' },
      );
    }

    return {
      fixedSrt: fixResult.fixedSrt,
      fixedCount: fixResult.fixedCount,
      fixedBlockIds: fixResult.fixedBlockIds,
      savedPath,
      report,
    };
  });

  // Task Executor & Durable Runtime Foundation
  ipcMain.handle('task-executor:list-types', () => taskExecutorRegistry.listTaskTypes());
  ipcMain.handle('durable-task:get-startup-recovery', () => startupRecoveryReport);

  // Graph Workflow Service (Single Domain Authority)
  ipcMain.handle('workflow:get-node-specs', () => FLOW_NODE_SPECS);
  ipcMain.handle('workflow:get-default-template', () => createDefaultPodcastFlowGraph());
  ipcMain.handle('workflow:list-definitions', () => workflowService.listDefinitions());
  ipcMain.handle('workflow:get-draft', (_event, { definitionId, draftVersion } = {}) =>
    workflowService.getDraft(definitionId, draftVersion),
  );
  ipcMain.handle('workflow:save-draft', (_event, params = {}) =>
    workflowService.saveDraft(params, { actor: 'user-ui', origin: 'ui' }),
  );
  ipcMain.handle('workflow:publish', (_event, params = {}) =>
    workflowService.publishDefinition(params, { actor: 'user-ui', origin: 'ui' }),
  );
  ipcMain.handle('workflow:list-project-flows', (_event, projectId) => {
    const targetProjectId = projectId || projectManager.getActiveProject()?.id;
    return targetProjectId ? workflowService.listProjectFlows(targetProjectId) : [];
  });
  ipcMain.handle('workflow:get-project-flow', (_event, projectIdOrParams) => {
    const isObj =
      projectIdOrParams && typeof projectIdOrParams === 'object';
    const targetProjectId =
      (isObj ? projectIdOrParams.projectId : projectIdOrParams) ||
      projectManager.getActiveProject()?.id;
    const flowId = isObj ? projectIdOrParams.flowId || null : null;
    return targetProjectId
      ? workflowService.getProjectFlow(targetProjectId, flowId)
      : null;
  });
  ipcMain.handle('workflow:create-project-flow', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.createProjectFlow(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:rename-project-flow', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.renameProjectFlow(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:duplicate-project-flow', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.duplicateProjectFlow(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:delete-project-flow', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.deleteProjectFlow(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:reorder-project-flows', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.reorderProjectFlows(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:save-project-flow', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.saveProjectFlow(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:apply-library-flow', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.applyLibraryFlowToProject(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:reset-project-flow', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.resetProjectFlowToDefault(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:create-library-flow', (_event, params = {}) =>
    workflowService.createLibraryFlow(params, { actor: 'user-ui', origin: 'ui' }),
  );
  ipcMain.handle('workflow:update-library-flow', (_event, params = {}) =>
    workflowService.updateLibraryFlow(params, { actor: 'user-ui', origin: 'ui' }),
  );
  ipcMain.handle('workflow:duplicate-library-flow', (_event, params = {}) =>
    workflowService.duplicateLibraryFlow(params, { actor: 'user-ui', origin: 'ui' }),
  );
  ipcMain.handle('workflow:delete-library-flow', (_event, params = {}) =>
    workflowService.deleteLibraryFlow(params, { actor: 'user-ui', origin: 'ui' }),
  );
  ipcMain.handle('workflow:save-project-flow-to-library', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.saveProjectFlowToLibrary(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:update-library-flow-from-project', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.updateLibraryFlowFromProject(
      { ...params, projectId: targetProjectId },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:export-library-bundle', async (_event, params = {}) => {
    const exported = workflowService.exportLibraryFlows({
      definitionIds: params?.definitionIds || null,
      includeDependencies: params?.includeDependencies !== false,
      resetInputValues: params?.resetInputValues !== false,
      appVersion: app.getVersion(),
    });

    const ownerWindow =
      mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const dialogOptions = {
      title: 'Xuất Flow Library Bundle',
      defaultPath: path.join(app.getPath('documents'), exported.suggestedFileName),
      filters: [{ name: 'DPS Flow Bundle (*.dpsflow.json)', extensions: ['json'] }],
    };
    const result = ownerWindow
      ? await dialog.showSaveDialog(ownerWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (result.canceled || !result.filePath) {
      return { canceled: true, filePath: null };
    }
    const targetPath = result.filePath;

    writeAtomicJson(targetPath, exported.bundle);
    return {
      canceled: false,
      filePath: targetPath,
      stats: exported.stats,
      warnings: exported.warnings,
    };
  });
  ipcMain.handle('workflow:import-library-bundle', async (_event, params = {}) => {
    const ownerWindow =
      mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const dialogOptions = {
      title: 'Nhập Flow Library Bundle',
      properties: ['openFile'],
      filters: [{ name: 'DPS Flow Bundle (*.dpsflow.json, *.json)', extensions: ['json'] }],
    };
    const result = ownerWindow
      ? await dialog.showOpenDialog(ownerWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true, filePath: null };
    }
    const targetPath = result.filePaths[0];

    if (!fs.existsSync(targetPath)) {
      const err = new Error(`Không tìm thấy file Flow Bundle tại "${targetPath}".`);
      err.code = 'NOT_FOUND';
      throw err;
    }

    const stat = fs.statSync(targetPath);
    const maxBytes = 10 * 1024 * 1024;
    if (stat.size > maxBytes) {
      const err = new Error('File Flow Bundle vượt quá giới hạn dung lượng 10MB.');
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    const rawText = fs.readFileSync(targetPath, 'utf8');
    let parsedBundle;
    try {
      parsedBundle = JSON.parse(rawText);
    } catch (error) {
      const err = new Error(`File Flow Bundle không phải JSON hợp lệ: ${error.message}`);
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    const imported = await workflowService.importLibraryFlows(
      {
        bundle: parsedBundle,
        conflictStrategy: params?.conflictStrategy || 'rename',
        importDependencies: params?.importDependencies !== false,
      },
      { actor: 'user-ui', origin: 'ui' },
    );

    return {
      canceled: false,
      filePath: targetPath,
      ...imported,
    };
  });
  ipcMain.handle('workflow:start', async (_event, params = {}) => {
    const activeProject = projectManager.getActiveProject();
    const projectContext = params.projectContext || (activeProject
      ? {
          projectId: activeProject.id,
          projectDirectory: activeProject.projectDirectory,
        }
      : null);
    return workflowService.startWorkflow(
      {
        ...params,
        projectContext,
      },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:cancel', (_event, instanceId) =>
    workflowService.cancelWorkflow(instanceId),
  );
  ipcMain.handle('workflow:get-queue', (_event, projectId) => {
    const targetProjectId = projectId || projectManager.getActiveProject()?.id;
    return targetProjectId
      ? workflowService.getWorkflowQueue(targetProjectId)
      : { items: [], isPaused: false, pauseReason: null };
  });
  ipcMain.handle('workflow:enqueue-flow', (_event, params = {}) => {
    const activeProject = projectManager.getActiveProject();
    const projectContext = params.projectContext || (activeProject
      ? {
          projectId: activeProject.id,
          projectDirectory: activeProject.projectDirectory,
        }
      : null);
    return workflowService.enqueueProjectFlow(
      {
        projectContext,
        flowId: params.flowId ?? null,
      },
      { actor: 'user-ui', origin: 'ui' },
    );
  });
  ipcMain.handle('workflow:remove-queue-item', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.removeQueueItem(targetProjectId, params.queueId);
  });
  ipcMain.handle('workflow:clear-queue', (_event, projectId) => {
    const targetProjectId = projectId || projectManager.getActiveProject()?.id;
    return workflowService.clearQueue(targetProjectId);
  });
  ipcMain.handle('workflow:resume-queue', (_event, params = {}) => {
    const activeProject = projectManager.getActiveProject();
    const projectContext = params.projectContext || (activeProject
      ? {
          projectId: activeProject.id,
          projectDirectory: activeProject.projectDirectory,
        }
      : null);
    return workflowService.resumeQueue({ projectContext });
  });
  ipcMain.handle('workflow:reorder-queue', (_event, params = {}) => {
    const targetProjectId = params.projectId || projectManager.getActiveProject()?.id;
    return workflowService.reorderQueue(targetProjectId, params.queueIds || []);
  });
  ipcMain.handle('workflow:get-state', (_event, instanceId) =>
    workflowService.getWorkflowState(instanceId),
  );
  ipcMain.handle('workflow:get-latest-project-state', (_event, projectIdOrParams) => {
    const isObj =
      projectIdOrParams && typeof projectIdOrParams === 'object';
    const targetProjectId =
      (isObj ? projectIdOrParams.projectId : projectIdOrParams) ||
      projectManager.getActiveProject()?.id;
    const flowId = isObj ? projectIdOrParams.flowId || null : null;
    return targetProjectId
      ? workflowService.getLatestProjectWorkflowState(targetProjectId, flowId)
      : null;
  });
  ipcMain.handle('workflow:complete-user-task', (_event, params = {}) =>
    workflowService.completeUserTask(params, { actor: 'user-ui' }),
  );
  ipcMain.handle('workflow:refine-review-image', (_event, params = {}) =>
    workflowService.refineHumanReviewImage(params, { actor: 'user-ui' }),
  );
  ipcMain.handle('workflow:select-review-image', (_event, params = {}) =>
    workflowService.selectHumanReviewImage(params, { actor: 'user-ui' }),
  );
  ipcMain.handle('workflow:retry-iteration', (_event, params = {}) =>
    workflowService.retryIteration(params, { actor: 'user-ui' }),
  );
  ipcMain.handle('workflow:retry-node', (_event, params = {}) =>
    workflowService.retryNode(params, { actor: 'user-ui' }),
  );

  // Project Conversations (Single Domain Authority)
  const resolveActiveConversationProject = (projectId) => {
    const active = projectManager.getActiveProject();
    if (projectId) {
      return projectManager.resolveProjectContext(projectId);
    }
    if (!active) {
      throw new Error('Chưa có Project nào đang mở.');
    }
    return {
      projectId: active.id,
      projectDirectory: active.projectDirectory,
    };
  };

  ipcMain.handle('conversations:list', (_event, params = {}) =>
    conversationService.listConversations(
      resolveActiveConversationProject(params.projectId),
      {
        includeBatch: params.includeBatch !== false,
        search: params.search || '',
      },
    ),
  );
  ipcMain.handle('conversations:get', (_event, params = {}) =>
    conversationService.getConversation(
      resolveActiveConversationProject(params.projectId),
      {
        conversationUid: params.conversationUid || null,
        gatewayConversationKey: params.gatewayConversationKey || null,
      },
    ),
  );
  ipcMain.handle('conversations:list-by-instance', (_event, params = {}) =>
    conversationService.listMessagesByWorkflowInstance(
      resolveActiveConversationProject(params.projectId),
      params.instanceId,
      { runIds: Array.isArray(params.runIds) ? params.runIds : [] },
    ),
  );
  ipcMain.handle('conversations:create', (_event, params = {}) =>
    conversationService.createConversation(
      resolveActiveConversationProject(params.projectId),
      {
        title: params.title,
        setPrimary: Boolean(params.setPrimary),
        kind: params.kind || 'manual',
        model: params.model,
        reasoning: params.reasoning,
        actor: 'user-ui',
        origin: 'ui',
      },
    ),
  );
  ipcMain.handle('conversations:set-primary', (_event, params = {}) =>
    conversationService.setPrimaryConversation(
      resolveActiveConversationProject(params.projectId),
      {
        conversationUid: params.conversationUid,
        expectedRevision: params.expectedRevision,
        actor: 'user-ui',
        origin: 'ui',
      },
    ),
  );
  ipcMain.handle('conversations:rename', (_event, params = {}) =>
    conversationService.renameConversation(
      resolveActiveConversationProject(params.projectId),
      {
        conversationUid: params.conversationUid,
        title: params.title,
        expectedRevision: params.expectedRevision,
        actor: 'user-ui',
        origin: 'ui',
      },
    ),
  );
  ipcMain.handle('conversations:delete', (_event, params = {}) =>
    conversationService.deleteConversation(
      resolveActiveConversationProject(params.projectId),
      {
        conversationUid: params.conversationUid,
        actor: 'user-ui',
        origin: 'ui',
      },
    ),
  );
  ipcMain.handle('conversations:send-message', (_event, params = {}) =>
    conversationService.sendMessage(
      resolveActiveConversationProject(params.projectId),
      {
        conversationUid: params.conversationUid,
        gatewayConversationKey: params.gatewayConversationKey,
        prompt: params.prompt,
        model: params.model,
        reasoning: params.reasoning,
        sourceType: params.sourceType || 'manual-chat',
        instanceId: params.instanceId || null,
        nodeId: params.nodeId || null,
        idempotencyKey: params.idempotencyKey || null,
        actor: 'user-ui',
        origin: 'ui',
      },
    ),
  );
  ipcMain.handle('conversations:cancel-message', (_event, params = {}) =>
    conversationService.cancelMessage(
      resolveActiveConversationProject(params.projectId),
      {
        conversationUid: params.conversationUid,
      },
    ),
  );
  ipcMain.handle('conversations:recover-context', (_event, params = {}) =>
    conversationService.recoverConversationContext(
      resolveActiveConversationProject(params.projectId),
      {
        conversationUid: params.conversationUid,
        contextText: params.contextText,
        followUpPrompt: params.followUpPrompt,
        model: params.model,
        reasoning: params.reasoning,
        sourceType: params.sourceType || 'human-review-chat',
        instanceId: params.instanceId || null,
        nodeId: params.nodeId || null,
        actor: 'user-ui',
        origin: 'ui',
      },
    ),
  );

  // Notification System (Single Domain Authority)
  ipcMain.handle('notification:list', (_event, params = {}) =>
    notificationService.listNotifications(params),
  );
  ipcMain.handle('notification:send', (_event, params = {}) =>
    notificationService.notify({
      ...params,
      source: params.source || 'ui',
      origin: 'ui',
      actorId: 'user-ui',
    }),
  );
  ipcMain.handle('notification:mark-read', (_event, params = {}) =>
    notificationService.markRead(params.notificationId, {
      origin: 'ui',
      actorId: 'user-ui',
    }),
  );
  ipcMain.handle('notification:mark-all-read', (_event, params = {}) =>
    notificationService.markAllRead({
      projectId: params.projectId || null,
      origin: 'ui',
      actorId: 'user-ui',
    }),
  );
  ipcMain.handle('notification:delete', (_event, params = {}) =>
    notificationService.deleteNotification(params.notificationId, {
      origin: 'ui',
      actorId: 'user-ui',
    }),
  );
  ipcMain.handle('notification:clear', (_event, params = {}) =>
    notificationService.clearNotifications({
      onlyRead: Boolean(params.onlyRead),
      origin: 'ui',
      actorId: 'user-ui',
    }),
  );
  ipcMain.handle('notification:get-settings', () =>
    notificationService.getSettings(),
  );
  ipcMain.handle('notification:save-settings', (_event, patch = {}) =>
    notificationService.saveSettings(patch, {
      origin: 'ui',
      actorId: 'user-ui',
    }),
  );
  ipcMain.handle('notification:set-dnd', (_event, enabled) =>
    notificationService.setDoNotDisturb(enabled, {
      origin: 'ui',
      actorId: 'user-ui',
    }),
  );
  ipcMain.handle('notification:test-channel', (_event, params = {}) =>
    notificationService.testChannel(params.channel, params.overrideConfig || null),
  );
  ipcMain.handle('notification:get-telegram-status', () =>
    telegramBotController
      ? telegramBotController.getStatus()
      : {
          state: 'stopped',
          lastPollAt: null,
          lastError: null,
          updatedAt: new Date().toISOString(),
        },
  );

  // App Updater
  ipcMain.handle('updater:get-state', () => appUpdaterService.getState());
  ipcMain.handle('updater:check', (_event, params = {}) =>
    appUpdaterService.checkForUpdates({ manual: params.manual !== false }),
  );
  ipcMain.handle('updater:download', () => appUpdaterService.downloadUpdate());
  ipcMain.handle('updater:cancel-download', () =>
    appUpdaterService.cancelDownload(),
  );
  ipcMain.handle('updater:install', () => appUpdaterService.installAndRestart());
  ipcMain.handle('updater:open-folder', () =>
    appUpdaterService.openDownloadedFolder(),
  );
  ipcMain.handle('updater:ignore-version', () =>
    appUpdaterService.ignoreCurrentUpdate(),
  );
  ipcMain.handle('updater:get-settings', () => appUpdaterService.getSettings());
  ipcMain.handle('updater:save-settings', (_event, patch = {}) =>
    appUpdaterService.saveSettings(patch),
  );

  // Window Controls
  ipcMain.handle('studio:window-minimize', () => mainWindow?.minimize());
  ipcMain.handle('studio:window-maximize', () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow?.maximize();
    }
  });
  ipcMain.handle('studio:window-close', () => mainWindow?.close());
}

function ensureAppUpdaterService(userDataPath = app.getPath('userData')) {
  if (!appUpdaterService) {
    const updaterSettingsStore = new UpdaterSettingsStore(userDataPath, {
      safeStorage,
      logger: console,
    });
    appUpdaterService = new AppUpdaterService({
      userDataPath,
      settingsStore: updaterSettingsStore,
      currentVersion: app.getVersion(),
      productName: 'Daily Podcast Studio',
      platform: process.platform,
      arch: process.arch,
      isPackaged: app.isPackaged,
      execPath: process.execPath,
      app,
      shell,
      domainEventBus,
      notificationService,
      automationExecutionGuard,
      logger: console,
    });
    return appUpdaterService;
  }

  if (domainEventBus) {
    appUpdaterService.domainEventBus = domainEventBus;
  }
  if (notificationService) {
    appUpdaterService.notificationService = notificationService;
  }
  if (automationExecutionGuard) {
    appUpdaterService.automationExecutionGuard = automationExecutionGuard;
  }
  return appUpdaterService;
}

function isDatabaseSchemaNewerError(error) {
  if (!error || typeof error !== 'object') return false;
  return (
    error.code === 'DATABASE_SCHEMA_NEWER_THAN_APP' ||
    error.details?.causeCode === 'DATABASE_SCHEMA_NEWER_THAN_APP' ||
    error.cause?.code === 'DATABASE_SCHEMA_NEWER_THAN_APP'
  );
}

async function runStartupRecoveryUpdate(error) {
  isStartupRecoveryInProgress = true;
  let progressWindow = null;
  let progressPollTimer = null;
  let cancelledByUser = false;
  let closingProgressProgrammatically = false;

  const closeProgressWindow = () => {
    if (!progressWindow || progressWindow.isDestroyed()) return;
    closingProgressProgrammatically = true;
    try {
      progressWindow.close();
    } finally {
      progressWindow = null;
    }
  };

  try {
    const updater = ensureAppUpdaterService();
    const detailMessage =
      error instanceof Error
        ? error.message
        : 'Database hiện tại được tạo bởi phiên bản Daily Podcast Studio mới hơn.';

    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: 'Cần cập nhật Daily Podcast Studio',
      message: 'Dữ liệu hiện tại thuộc phiên bản ứng dụng mới hơn',
      detail: `${detailMessage}\n\nBạn có muốn kiểm tra và cập nhật lên phiên bản mới ngay bây giờ không?`,
      buttons: ['Kiểm tra & Cập nhật ngay', 'Thoát'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });

    if (response !== 0) {
      app.quit();
      return;
    }

    const updateProgressText = (text) => {
      if (!progressWindow || progressWindow.isDestroyed()) return;
      progressWindow.webContents
        .executeJavaScript(`document.getElementById('status').textContent = ${JSON.stringify(text)};`)
        .catch(() => {});
    };

    try {
      if (process.env.DPS_HEADLESS !== '1') {
        const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;margin:0;padding:22px 24px;background:#111827;color:#f9fafb;display:flex;flex-direction:column;justify-content:center;height:100vh;box-sizing:border-box}h3{margin:0 0 8px;font-size:15px;font-weight:600}p{margin:0;font-size:13px;color:#d1d5db;line-height:1.45}</style></head><body><h3>Đang cập nhật Daily Podcast Studio</h3><p id="status">Đang kiểm tra phiên bản mới từ GitHub Releases...</p></body></html>`;
        progressWindow = new BrowserWindow({
          width: 440,
          height: 150,
          resizable: false,
          minimizable: false,
          maximizable: false,
          title: 'Cập nhật Daily Podcast Studio',
          backgroundColor: '#111827',
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        });
        progressWindow.on('closed', () => {
          progressWindow = null;
          if (!closingProgressProgrammatically) {
            cancelledByUser = true;
            updater.cancelDownload();
          }
        });
        await progressWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      }
    } catch {
      progressWindow = null;
    }

    progressPollTimer = setInterval(() => {
      const st = updater.getState();
      if (st.status === 'downloading' && st.availableRelease) {
        const pct = st.progress?.percent ?? 0;
        updateProgressText(`Đang tải phiên bản v${st.availableRelease.version}... (${pct}%)`);
      }
    }, 300);

    try {
      const checkState = await updater.checkForUpdates({ manual: true });
      if (cancelledByUser) {
        app.quit();
        return;
      }
      if (checkState.status === 'error') {
        throw new Error(checkState.error || 'Không thể kiểm tra bản cập nhật mới.');
      }
      if (checkState.status !== 'available' && checkState.status !== 'downloaded') {
        throw new Error(
          `Phiên bản hiện tại (v${app.getVersion()}) chưa tìm thấy bản phát hành mới hơn trên GitHub Releases (có thể dữ liệu được tạo bởi bản dev cục bộ chưa phát hành). Vui lòng cài đặt thủ công bản mới hơn.`,
        );
      }

      if (checkState.status === 'available') {
        updateProgressText(`Đang tải phiên bản v${checkState.availableRelease.version}...`);
        const downloadState = await updater.downloadUpdate();
        if (cancelledByUser) {
          app.quit();
          return;
        }
        if (downloadState.status !== 'downloaded') {
          throw new Error(downloadState.error || 'Tải gói cập nhật thất bại.');
        }
      }

      updateProgressText('Đang xác thực và cài đặt bản cập nhật...');
      const installResult = await updater.installAndRestart();
      if (!installResult?.installed) {
        closeProgressWindow();
        await dialog.showMessageBox({
          type: 'info',
          title: 'Đã tải gói cập nhật',
          message:
            installResult?.message ||
            'Đã mở gói cập nhật. Vui lòng hoàn tất cài đặt rồi mở lại Daily Podcast Studio.',
          buttons: ['Đóng'],
        });
        app.quit();
      }
    } catch (updateError) {
      closeProgressWindow();
      if (!cancelledByUser) {
        dialog.showErrorBox(
          'Không thể tự động cập nhật Daily Podcast Studio',
          updateError instanceof Error
            ? updateError.message
            : 'Không thể tải và cài đặt bản cập nhật mới.',
        );
      }
      app.quit();
    }
  } finally {
    if (progressPollTimer) {
      clearInterval(progressPollTimer);
    }
    closeProgressWindow();
    isStartupRecoveryInProgress = false;
  }
}

app.whenReady().then(async () => {
  protocol.handle('podcast-project', (request) => {
    try {
      if (!projectFileService) {
        return new Response('Project file service is not ready.', { status: 503 });
      }
      const requestUrl = new URL(request.url);
      if (requestUrl.hostname === 'external-media') {
        const rawPath = requestUrl.searchParams.get('path') || '';
        const { resolvedPath } = projectFileService.resolveReadableFilePath(
          rawPath,
          null,
          { allowExternalAbsolute: true },
        );
        if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
          return new Response('Media file not found.', { status: 404 });
        }
        const ext = path.extname(resolvedPath).toLowerCase();
        const kind = projectFileService.classifyFile(ext);
        if (kind !== 'audio' && kind !== 'video') {
          return new Response('Unsupported external media format.', { status: 403 });
        }
        return net.fetch(pathToFileURL(resolvedPath).toString(), { headers: request.headers });
      }
      if (requestUrl.hostname !== 'media') {
        return new Response('Unsupported project resource.', { status: 404 });
      }
      const encodedPath = requestUrl.pathname.replace(/^\/+/, '');
      const relativePath = decodeURIComponent(encodedPath);
      const { resolvedPath } = projectFileService.resolveProjectPath(relativePath);
      if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
        return new Response('Project file not found.', { status: 404 });
      }
      return net.fetch(pathToFileURL(resolvedPath).toString(), { headers: request.headers });
    } catch (error) {
      return new Response(
        error instanceof Error ? error.message : 'Invalid project path.',
        { status: 400 },
      );
    }
  });

  try {
    ensureAppUpdaterService();
    await createWindow();
    registerIpcHandlers();
    if (isSmokeTest) {
      const rootMounted = await mainWindow.webContents.executeJavaScript(`
        new Promise((resolve) => {
          const deadline = Date.now() + 8000;
          const check = () => {
            const root = document.getElementById('root');
            if (root && root.childElementCount > 0) {
              resolve(true);
              return;
            }
            if (Date.now() >= deadline) {
              resolve(false);
              return;
            }
            setTimeout(check, 50);
          };
          check();
        })
      `);
      if (!rootMounted) {
        throw new Error('Smoke test: React root did not mount within timeout.');
      }
      if (rendererConsoleErrors.length > 0) {
        throw new Error(
          `Smoke test: Renderer console errors detected: ${JSON.stringify(rendererConsoleErrors)}`,
        );
      }
      if (!durableExecutionDatabase?.healthy) {
        throw new Error('Smoke test: DurableExecutionDatabase is not healthy.');
      }
      if (process.env.DPS_SMOKE_FILE) {
        writeAtomicJson(path.resolve(process.env.DPS_SMOKE_FILE), {
          ok: true,
          packaged: app.isPackaged,
          version: app.getVersion(),
          platform: process.platform,
          arch: process.arch,
          dbHealthy: Boolean(durableExecutionDatabase?.healthy),
          mcpBridgePort: localMcpBridgeServer?.port ?? null,
          mcpBridgeFile: localMcpBridgeServer?.bridgeFilePath ?? null,
          rendererErrors: rendererConsoleErrors.length,
        });
      }
      await localMcpBridgeServer?.stop();
      durableExecutionDatabase?.close();
      app.exit(0);
      return;
    }
  } catch (error) {
    console.error('[Main] Không thể khởi tạo ứng dụng:', error);
    if (isSmokeTest) {
      try {
        await localMcpBridgeServer?.stop();
        durableExecutionDatabase?.close();
      } catch {}
      app.exit(1);
      return;
    }
    if (isDatabaseSchemaNewerError(error)) {
      await runStartupRecoveryUpdate(error);
      return;
    }
    dialog.showErrorBox(
      'Không thể khởi động Daily Podcast Studio',
      error instanceof Error ? error.message : 'Durable execution database không thể khởi tạo.',
    );
    app.quit();
    return;
  }

  app.on('activate', () => {
    if (isStartupRecoveryInProgress) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
      mainWindow.focus();
      return;
    }
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow().catch((error) => {
        console.error('[Main] Không thể tạo lại cửa sổ:', error);
      });
    }
  });
});

app.on('before-quit', () => {
  isAppQuitting = true;
  try {
    graphWorkflowEngine?.abortAllActiveRunsForShutdown?.();
  } catch (error) {
    console.error('[Main] Không thể dọn các workflow đang chạy khi thoát app:', error);
  }
  try {
    telegramBotController?.stop();
  } catch (error) {
    console.error('[Main] Không thể dừng Telegram Bot Controller:', error);
  }
  try {
    void localMcpBridgeServer?.stop();
  } catch (error) {
    console.error('[Main] Không thể dừng Local MCP Bridge:', error);
  }
  try {
    durableExecutionDatabase?.close();
  } catch (error) {
    console.error('[Main] Không thể đóng durable execution database:', error);
  }
});

app.on('window-all-closed', () => {
  if (isStartupRecoveryInProgress) {
    return;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
