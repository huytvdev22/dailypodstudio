// electron/preload.cjs
// Tuân thủ Mục 7.1 của design.md: Định nghĩa Preload Bridge an toàn với contextBridge
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, listener) {
  const wrapped = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

contextBridge.exposeInMainWorld('podcastStudioApi', {
  // Project Hub
  createProject: (
    name,
    workflowDefinition = null,
  ) =>
    ipcRenderer.invoke('project:create', {
      name,
      workflowDefinition,
    }),
  getProjectStorageSettings: () =>
    ipcRenderer.invoke('project-storage:get-settings'),
  chooseProjectsDirectory: () =>
    ipcRenderer.invoke('project-storage:choose-directory'),
  saveProjectStorageSettings: (settings) =>
    ipcRenderer.invoke('project-storage:save-settings', settings),
  openProject: (projectFile) =>
    ipcRenderer.invoke('project:open', projectFile),
  closeProject: (options) =>
    ipcRenderer.invoke('project:close', options),
  getActiveProject: () =>
    ipcRenderer.invoke('project:get-active'),
  getAutomationState: () =>
    ipcRenderer.invoke('automation:get-state'),
  stopActiveAutomation: (options) =>
    ipcRenderer.invoke('automation:stop-active', options),
  saveProjectSettings: (settings) =>
    ipcRenderer.invoke('project:save-settings', settings),
  setProjectWorkflowAssignment: (projectId, definitionId, version) =>
    ipcRenderer.invoke('project:set-workflow-assignment', {
      projectId,
      definitionId,
      version,
    }),
  getRecentProjects: () =>
    ipcRenderer.invoke('project:get-recent'),
  removeRecentProject: (projectFile) =>
    ipcRenderer.invoke('project:remove-recent', projectFile),
  revealProject: (projectDirectory) =>
    ipcRenderer.invoke('project:reveal', projectDirectory),
  listProjectFiles: (relativePath = '') =>
    ipcRenderer.invoke('project:list-files', relativePath),
  getProjectFileInfo: (relativePath) =>
    ipcRenderer.invoke('project:get-file-info', relativePath),
  readProjectTextFile: (relativePath) =>
    ipcRenderer.invoke('project:read-text-file', relativePath),
  writeProjectTextFile: (relativePath, content) =>
    ipcRenderer.invoke('project:write-text-file', {
      relativePath,
      content,
    }),
  openProjectPath: (relativePath = '') =>
    ipcRenderer.invoke('project:open-path', relativePath),
  revealProjectPath: (relativePath = '') =>
    ipcRenderer.invoke('project:reveal-path', relativePath),

  // Quản lý kết nối Email Google & Firestore
  saveGoogleUser: (userData) => ipcRenderer.invoke('studio:save-google-user', userData),
  getGoogleUser: () => ipcRenderer.invoke('studio:get-google-user'),
  logoutGoogle: () => ipcRenderer.invoke('studio:google-logout'),

  // Đồng bộ Cloud Firestore
  syncConfigs: (email) => ipcRenderer.invoke('studio:sync-configs', email),
  getLocalConfigs: () => ipcRenderer.invoke('studio:get-local-configs'),
  listScenarioLibrary: () =>
    ipcRenderer.invoke('scenario-library:list'),
  assignScenarioId: (reference) =>
    ipcRenderer.invoke(
      'scenario-library:assign-id',
      reference,
    ),
  createScenario: (scenario) =>
    ipcRenderer.invoke(
      'scenario-library:create',
      scenario,
    ),
  updateScenario: (scenario) =>
    ipcRenderer.invoke(
      'scenario-library:update',
      scenario,
    ),
  archiveScenario: (options) =>
    ipcRenderer.invoke(
      'scenario-library:archive',
      options,
    ),
  onScenarioLibraryChanged: (cb) =>
    subscribe('scenario-library:changed', cb),
  getLocalProfiles: () => ipcRenderer.invoke('studio:get-local-profiles'),

  // Trạm 2: Bộ máy chia nhỏ kịch bản (Text Chunker)
  splitScript: (options) => ipcRenderer.invoke('studio:split-script', options),
  saveChunks: (chunks) => ipcRenderer.invoke('studio:save-chunks', chunks),
  getChunks: () => ipcRenderer.invoke('studio:get-chunks'),
  saveChunkerSettings: (settings) => ipcRenderer.invoke('studio:save-chunker-settings', settings),
  getChunkerSettings: () => ipcRenderer.invoke('studio:get-chunker-settings'),

  // Gemini Content Generator
  generateScriptWithGemini: (topic, channel) => 
    ipcRenderer.invoke('studio:generate-script-gemini', { topic, channel }),
  getGeminiSettings: () => ipcRenderer.invoke('studio:get-gemini-settings'),
  saveGeminiSettings: (settings) => ipcRenderer.invoke('studio:save-gemini-settings', settings),

  // Web Gateway API (codex-chatgpt-web)
  getGatewaySettings: () => ipcRenderer.invoke('gateway:get-settings'),
  saveGatewaySettings: (settings) => ipcRenderer.invoke('gateway:save-settings', settings),
  checkGatewayHealth: (options = {}) => ipcRenderer.invoke('gateway:check-health', options),
  listGatewayModels: (options = {}) => ipcRenderer.invoke('gateway:list-models', options),

  // Trạm 2: Scenario Runner & Google AI Studio Chat Workers
  ensureScenarioWorkers: (options) =>
    ipcRenderer.invoke('scenario:ensure-workers', options),
  setScenarioBrowserBounds: (bounds) =>
    ipcRenderer.invoke('scenario:set-browser-bounds', bounds),
  switchScenarioWorkerTab: (workerId) =>
    ipcRenderer.invoke('scenario:switch-worker-tab', workerId),
  setScenarioBrowserVisibility: (visible) =>
    ipcRenderer.invoke('scenario:set-browser-visibility', visible),
  getScenarioWorkerTabsState: () =>
    ipcRenderer.invoke('scenario:get-worker-tabs-state'),
  reloadScenarioBrowser: () =>
    ipcRenderer.invoke('scenario:reload-browser'),
  toggleScenarioBrowserDevTools: () =>
    ipcRenderer.invoke('scenario:toggle-devtools'),
  zoomInScenarioBrowser: () =>
    ipcRenderer.invoke('scenario:zoom-in'),
  zoomOutScenarioBrowser: () =>
    ipcRenderer.invoke('scenario:zoom-out'),
  resetScenarioBrowserZoom: () =>
    ipcRenderer.invoke('scenario:reset-zoom'),
  toggleScenarioBrowserColorScheme: () =>
    ipcRenderer.invoke('scenario:toggle-color-scheme'),
  navigateScenarioBrowser: (studioUrl) =>
    ipcRenderer.invoke('scenario:navigate-browser', studioUrl),
  startScenarioRun: (options) =>
    ipcRenderer.invoke('scenario:start-run', options),
  stopScenarioRun: () =>
    ipcRenderer.invoke('scenario:stop-run'),
  getLastScenarioRun: () =>
    ipcRenderer.invoke('scenario:get-last-run'),
  onScenarioRunProgress: (cb) =>
    subscribe('scenario:run-progress', cb),
  onScenarioWorkerTabsUpdate: (cb) =>
    subscribe('scenario:worker-tabs-updated', cb),

  // Trạm 3: Tự động hoá Google AI Studio & WebContentsView (Mục 6 design.md)
  setBrowserBounds: (bounds) => ipcRenderer.invoke('studio:set-browser-bounds', bounds),
  showBrowser: () => ipcRenderer.invoke('studio:show-browser'),
  hideBrowser: () => ipcRenderer.invoke('studio:hide-browser'),
  reloadBrowser: () => ipcRenderer.invoke('studio:reload-browser'),
  toggleBrowserDevTools: () =>
    ipcRenderer.invoke('studio:toggle-devtools'),
  zoomInBrowser: () => ipcRenderer.invoke('studio:zoom-in'),
  zoomOutBrowser: () => ipcRenderer.invoke('studio:zoom-out'),
  resetBrowserZoom: () => ipcRenderer.invoke('studio:reset-zoom'),
  navigateDefaultUrl: () => ipcRenderer.invoke('studio:navigate-default-url'),
  switchWorkerTab: (tabId) => ipcRenderer.invoke('studio:switch-worker-tab', tabId),
  setWebviewVisibility: (visible) => ipcRenderer.invoke('studio:set-webview-visibility', visible),
  getWorkerTabsState: () => ipcRenderer.invoke('studio:get-worker-tabs-state'),
  startAiStudioBatch: (options) => ipcRenderer.invoke('studio:start-ai-studio-batch', options),
  stopAiStudioBatch: () => ipcRenderer.invoke('studio:stop-ai-studio-batch'),
  generateSingleChunkAudio: (options) => ipcRenderer.invoke('studio:generate-single-chunk', options),
  getChunkStatuses: () => ipcRenderer.invoke('studio:get-chunk-statuses'),
  clearChunkStatuses: () => ipcRenderer.invoke('studio:clear-chunk-statuses'),

  getEpisodes: () => ipcRenderer.invoke('studio:get-episodes'),
  onAiStudioProgress: (cb) => subscribe('studio:ai-studio-progress', cb),
  onChunkStatusChanged: (cb) => subscribe('studio:chunk-status-changed', cb),
  onWorkerTabsUpdate: (cb) => subscribe('studio:worker-tabs-update', cb),

  // BPMN Workflow Runtime
  listWorkflowDefinitions: () =>
    ipcRenderer.invoke('workflow-runtime:list-definitions'),
  getWorkflowStartConfiguration: (options = {}) =>
    ipcRenderer.invoke(
      'workflow-runtime:get-start-configuration',
      options,
    ),
  startWorkflow: (options = {}) =>
    ipcRenderer.invoke('workflow-runtime:start', options),
  startAssignedWorkflow: (options = {}) =>
    ipcRenderer.invoke('workflow-runtime:start-assigned', options),
  getActiveWorkflow: (projectId) =>
    ipcRenderer.invoke('workflow-runtime:get-active', projectId),
  getLatestWorkflow: (projectId) =>
    ipcRenderer.invoke('workflow-runtime:get-latest', projectId),
  getWorkflowState: (instanceId) =>
    ipcRenderer.invoke(
      'workflow-runtime:get-state',
      instanceId,
    ),
  getWorkflowDashboard: (instanceId) =>
    ipcRenderer.invoke(
      'workflow-runtime:get-dashboard',
      instanceId,
    ),
  getWorkflowRuntimeInputForms: (instanceId) =>
    ipcRenderer.invoke(
      'workflow-runtime:get-runtime-input-forms',
      instanceId,
    ),
  submitWorkflowRuntimeInput: (options) =>
    ipcRenderer.invoke(
      'workflow-runtime:submit-runtime-input',
      options,
    ),
  completeWorkflowUserTask: (options) =>
    ipcRenderer.invoke(
      'workflow-runtime:complete-user-task',
      options,
    ),
  retryWorkflowTask: (options) =>
    ipcRenderer.invoke(
      'workflow-runtime:retry-task',
      options,
    ),
  inspectWorkflowReconciliation: (options) =>
    ipcRenderer.invoke(
      'workflow-runtime:inspect-reconciliation',
      options,
    ),
  confirmWorkflowReconciliation: (options) =>
    ipcRenderer.invoke(
      'workflow-runtime:confirm-reconciliation',
      options,
    ),
  cancelWorkflow: (instanceId) =>
    ipcRenderer.invoke(
      'workflow-runtime:cancel',
      instanceId,
    ),
  getWorkflowRecoveryReport: () =>
    ipcRenderer.invoke(
      'workflow-runtime:get-recovery-report',
    ),
  setWorkflowLiveViewBounds: (bounds) =>
    ipcRenderer.invoke(
      'workflow-runtime:set-live-view-bounds',
      bounds,
    ),
  showWorkflowLiveView: () =>
    ipcRenderer.invoke(
      'workflow-runtime:show-live-view',
    ),
  hideWorkflowLiveView: () =>
    ipcRenderer.invoke(
      'workflow-runtime:hide-live-view',
    ),
  toggleWorkflowLiveView: () =>
    ipcRenderer.invoke(
      'workflow-runtime:toggle-live-view',
    ),
  getWorkflowLiveViewState: () =>
    ipcRenderer.invoke(
      'workflow-runtime:get-live-view-state',
    ),
  inspectWorkflowLiveView: () =>
    ipcRenderer.invoke(
      'workflow-runtime:inspect-live-view',
    ),
  onWorkflowStateChanged: (cb) =>
    subscribe(
      'workflow-runtime:state-changed',
      cb,
    ),

  // BPMN Designer & versioned definition management
  listDesignerDefinitions: () =>
    ipcRenderer.invoke(
      'workflow-designer:list-definitions',
    ),
  getDesignerDefinition: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:get-definition',
      options,
    ),
  listDesignerTaskTypes: () =>
    ipcRenderer.invoke(
      'workflow-designer:list-task-types',
    ),
  listDesignerScenarios: () =>
    ipcRenderer.invoke(
      'workflow-designer:list-scenarios',
    ),
  validateDesignerDefinition: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:validate',
      options,
    ),
  saveDesignerDefinitionDraft: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:save-draft',
      options,
    ),
  createDesignerDraftFromPublished: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:create-draft-from-published',
      options,
    ),
  publishDesignerDefinition: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:publish',
      options,
    ),
  deleteDesignerDraft: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:delete-draft',
      options,
    ),
  archiveWorkflow: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:archive-workflow',
      options,
    ),
  unarchiveWorkflow: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:unarchive-workflow',
      options,
    ),
  deleteWorkflow: (options) =>
    ipcRenderer.invoke(
      'workflow-designer:delete-workflow',
      options,
    ),

  // Trạm 4: CapCut Draft Parser & Subtitle
  parseCapcutDraft: (draftJson) => ipcRenderer.invoke('studio:parse-capcut-draft', draftJson),
  saveSrtFile: (options) => ipcRenderer.invoke('studio:save-srt-file', options),

  // Trạm 5: Audio Review & Linguistics
  generatePhonetics: (scriptText) => ipcRenderer.invoke('studio:generate-phonetic-script', scriptText),
  translateScript: (options) => ipcRenderer.invoke('studio:translate-script', options),
  getAudioDataUrl: (filePath) => ipcRenderer.invoke('studio:get-audio-data-url', filePath),
  saveWavDialog: (options) => ipcRenderer.invoke('studio:save-wav-dialog', options),
  convertBase64ToWav: (options) => ipcRenderer.invoke('studio:convert-base64-to-wav', options),
  parseBase64Audio: (rawInput) => ipcRenderer.invoke('studio:parse-base64-audio', rawInput),

  // File System Native Explorer
  openPath: (targetPath) => ipcRenderer.invoke('studio:open-path', targetPath),

  // Window Controls
  minimizeWindow: () => ipcRenderer.invoke('studio:window-minimize'),
  maximizeWindow: () => ipcRenderer.invoke('studio:window-maximize'),
  closeWindow: () => ipcRenderer.invoke('studio:window-close'),

  // Lắng nghe sự kiện Push từ Main sang Renderer
  onSyncProgress: (cb) => subscribe('studio:sync-progress', cb),
  onLog: (cb) => subscribe('studio:log', cb),
});
