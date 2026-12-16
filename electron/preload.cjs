// electron/preload.cjs
// Preload Bridge an toàn qua contextBridge
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, listener) {
  const wrapped = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

contextBridge.exposeInMainWorld('podcastStudioApi', {
  // Project Hub & Settings
  createProject: (name, options = {}) =>
    ipcRenderer.invoke(
      'project:create',
      typeof name === 'object' ? name : { name, ...(options || {}) },
    ),
  cloneProject: (params) => ipcRenderer.invoke('project:clone', params),
  getProjectStorageSettings: () => ipcRenderer.invoke('project-storage:get-settings'),
  chooseProjectsDirectory: () => ipcRenderer.invoke('project-storage:choose-directory'),
  saveProjectStorageSettings: (settings) =>
    ipcRenderer.invoke('project-storage:save-settings', settings),
  openProject: (projectFile) => ipcRenderer.invoke('project:open', projectFile),
  closeProject: (options) => ipcRenderer.invoke('project:close', options),
  getActiveProject: () => ipcRenderer.invoke('project:get-active'),
  getAutomationState: () => ipcRenderer.invoke('automation:get-state'),
  stopActiveAutomation: (options) => ipcRenderer.invoke('automation:stop-active', options),
  saveProjectSettings: (settings) => ipcRenderer.invoke('project:save-settings', settings),
  getRecentProjects: () => ipcRenderer.invoke('project:get-recent'),
  removeRecentProject: (projectFile) => ipcRenderer.invoke('project:remove-recent', projectFile),
  updateProjectChannel: (params) => ipcRenderer.invoke('project:update-channel', params),
  renameProject: (params) => ipcRenderer.invoke('project:rename', params),
  removeMissingRecentProjects: () => ipcRenderer.invoke('project:remove-missing-recent'),
  revealProject: (projectDirectory) => ipcRenderer.invoke('project:reveal', projectDirectory),

  // Project Files Sandbox
  listProjectFiles: (relativePath = '') => ipcRenderer.invoke('project:list-files', relativePath),
  listProjectTextFiles: () => ipcRenderer.invoke('project:list-text-files'),
  listProjectImageFiles: () => ipcRenderer.invoke('project:list-image-files'),
  listProjectMediaFiles: () => ipcRenderer.invoke('project:list-media-files'),
  getProjectFileInfo: (relativePath) => ipcRenderer.invoke('project:get-file-info', relativePath),
  readProjectTextFile: (relativePath) => ipcRenderer.invoke('project:read-text-file', relativePath),
  writeProjectTextFile: (relativePath, content) =>
    ipcRenderer.invoke('project:write-text-file', { relativePath, content }),
  deleteProjectPaths: (relativePaths) =>
    ipcRenderer.invoke('project:delete-paths', { relativePaths }),
  renameProjectPath: (relativePath, newName) =>
    ipcRenderer.invoke('project:rename-path', { relativePath, newName }),
  openProjectPath: (relativePath = '') => ipcRenderer.invoke('project:open-path', relativePath),
  revealProjectPath: (relativePath = '') => ipcRenderer.invoke('project:reveal-path', relativePath),
  chooseLocalFile: (options = {}) => ipcRenderer.invoke('dialog:choose-file', options),

  // Google Account & Firestore Sync
  saveGoogleUser: (userData) => ipcRenderer.invoke('studio:save-google-user', userData),
  getGoogleUser: () => ipcRenderer.invoke('studio:get-google-user'),
  logoutGoogle: () => ipcRenderer.invoke('studio:google-logout'),
  syncConfigs: (email) => ipcRenderer.invoke('studio:sync-configs', email),
  getLocalConfigs: () => ipcRenderer.invoke('studio:get-local-configs'),
  getLocalProfiles: () => ipcRenderer.invoke('studio:get-local-profiles'),

  // Speech Profiles
  listSpeechProfiles: () => ipcRenderer.invoke('speech-profiles:list'),
  getSpeechVoicePresets: () => ipcRenderer.invoke('speech-profiles:get-voices'),
  saveSpeechProfile: (params) => ipcRenderer.invoke('speech-profiles:save', params),
  deleteSpeechProfile: (params) => ipcRenderer.invoke('speech-profiles:delete', params),
  setActiveSpeechProfile: (params) =>
    ipcRenderer.invoke('speech-profiles:set-active', params),
  onSpeechProfilesChanged: (cb) => subscribe('speech-profiles:changed', cb),

  // Scenario Library
  listScenarioLibrary: () => ipcRenderer.invoke('scenario-library:list'),
  assignScenarioId: (reference) => ipcRenderer.invoke('scenario-library:assign-id', reference),
  createScenario: (scenario) => ipcRenderer.invoke('scenario-library:create', scenario),
  updateScenario: (scenario) => ipcRenderer.invoke('scenario-library:update', scenario),
  archiveScenario: (options) => ipcRenderer.invoke('scenario-library:archive', options),
  onScenarioLibraryChanged: (cb) => subscribe('scenario-library:changed', cb),

  // Web Gateway API (codex-chatgpt-web)
  getGatewaySettings: () => ipcRenderer.invoke('gateway:get-settings'),
  saveGatewaySettings: (settings) => ipcRenderer.invoke('gateway:save-settings', settings),
  checkGatewayHealth: (options = {}) => ipcRenderer.invoke('gateway:check-health', options),
  listGatewayModels: (options = {}) => ipcRenderer.invoke('gateway:list-models', options),
  getMcpConfigInfo: () => ipcRenderer.invoke('mcp:get-config-info'),

  // CapCut Drafts
  getCapCutSettings: () => ipcRenderer.invoke('capcut:get-settings'),
  chooseCapCutDraftsDirectory: () => ipcRenderer.invoke('capcut:choose-directory'),
  saveCapCutSettings: (settings) => ipcRenderer.invoke('capcut:save-settings', settings),
  listCapCutDrafts: () => ipcRenderer.invoke('capcut:list-drafts'),

  // SRT Validate & Quick Fix
  validateSrt: (params = {}) => ipcRenderer.invoke('srt:validate', params),
  applySrtFix: (params = {}) => ipcRenderer.invoke('srt:apply-fix', params),

  // Task Executor Registry
  listTaskExecutorTypes: () => ipcRenderer.invoke('task-executor:list-types'),

  // Graph Workflow Service
  getFlowNodeSpecs: () => ipcRenderer.invoke('workflow:get-node-specs'),
  getDefaultFlowTemplate: () => ipcRenderer.invoke('workflow:get-default-template'),
  listWorkflowDefinitions: () => ipcRenderer.invoke('workflow:list-definitions'),
  getWorkflowDraft: (params) => ipcRenderer.invoke('workflow:get-draft', params),
  saveWorkflowDraft: (params) => ipcRenderer.invoke('workflow:save-draft', params),
  publishWorkflowDefinition: (params) => ipcRenderer.invoke('workflow:publish', params),
  listProjectFlows: (projectId) =>
    ipcRenderer.invoke('workflow:list-project-flows', projectId),
  getProjectFlow: (projectIdOrParams) =>
    ipcRenderer.invoke('workflow:get-project-flow', projectIdOrParams),
  createProjectFlow: (params) =>
    ipcRenderer.invoke('workflow:create-project-flow', params),
  renameProjectFlow: (params) =>
    ipcRenderer.invoke('workflow:rename-project-flow', params),
  duplicateProjectFlow: (params) =>
    ipcRenderer.invoke('workflow:duplicate-project-flow', params),
  deleteProjectFlow: (params) =>
    ipcRenderer.invoke('workflow:delete-project-flow', params),
  reorderProjectFlows: (params) =>
    ipcRenderer.invoke('workflow:reorder-project-flows', params),
  saveProjectFlow: (params) => ipcRenderer.invoke('workflow:save-project-flow', params),
  applyLibraryFlowToProject: (params) =>
    ipcRenderer.invoke('workflow:apply-library-flow', params),
  resetProjectFlowToDefault: (params) =>
    ipcRenderer.invoke('workflow:reset-project-flow', params),
  createLibraryFlow: (params) =>
    ipcRenderer.invoke('workflow:create-library-flow', params),
  updateLibraryFlow: (params) =>
    ipcRenderer.invoke('workflow:update-library-flow', params),
  duplicateLibraryFlow: (params) =>
    ipcRenderer.invoke('workflow:duplicate-library-flow', params),
  deleteLibraryFlow: (params) =>
    ipcRenderer.invoke('workflow:delete-library-flow', params),
  saveProjectFlowToLibrary: (params) =>
    ipcRenderer.invoke('workflow:save-project-flow-to-library', params),
  updateLibraryFlowFromProject: (params) =>
    ipcRenderer.invoke('workflow:update-library-flow-from-project', params),
  exportLibraryFlows: (params = {}) =>
    ipcRenderer.invoke('workflow:export-library-bundle', params),
  importLibraryFlows: (params = {}) =>
    ipcRenderer.invoke('workflow:import-library-bundle', params),
  startWorkflow: (params) => ipcRenderer.invoke('workflow:start', params),
  cancelWorkflow: (instanceId) => ipcRenderer.invoke('workflow:cancel', instanceId),
  getWorkflowQueue: (projectId) => ipcRenderer.invoke('workflow:get-queue', projectId),
  enqueueWorkflowFlow: (params) => ipcRenderer.invoke('workflow:enqueue-flow', params),
  removeWorkflowQueueItem: (params) =>
    ipcRenderer.invoke('workflow:remove-queue-item', params),
  clearWorkflowQueue: (projectId) =>
    ipcRenderer.invoke('workflow:clear-queue', projectId),
  resumeWorkflowQueue: (params) =>
    ipcRenderer.invoke('workflow:resume-queue', params),
  reorderWorkflowQueue: (params) =>
    ipcRenderer.invoke('workflow:reorder-queue', params),
  getWorkflowState: (instanceId) => ipcRenderer.invoke('workflow:get-state', instanceId),
  getLatestProjectWorkflowState: (projectIdOrParams) =>
    ipcRenderer.invoke('workflow:get-latest-project-state', projectIdOrParams),
  completeWorkflowUserTask: (params) =>
    ipcRenderer.invoke('workflow:complete-user-task', params),
  refineWorkflowReviewImage: (params) =>
    ipcRenderer.invoke('workflow:refine-review-image', params),
  selectWorkflowReviewImage: (params) =>
    ipcRenderer.invoke('workflow:select-review-image', params),
  retryWorkflowIteration: (params) =>
    ipcRenderer.invoke('workflow:retry-iteration', params),
  retryWorkflowNode: (params) =>
    ipcRenderer.invoke('workflow:retry-node', params),
  onDomainEvent: (cb) => subscribe('domain:event', cb),

  // Project Conversations
  listConversations: (params = {}) =>
    ipcRenderer.invoke('conversations:list', params),
  getConversation: (params = {}) =>
    ipcRenderer.invoke('conversations:get', params),
  listConversationMessagesByInstance: (params = {}) =>
    ipcRenderer.invoke('conversations:list-by-instance', params),
  createConversation: (params = {}) =>
    ipcRenderer.invoke('conversations:create', params),
  setPrimaryConversation: (params = {}) =>
    ipcRenderer.invoke('conversations:set-primary', params),
  renameConversation: (params = {}) =>
    ipcRenderer.invoke('conversations:rename', params),
  deleteConversation: (params = {}) =>
    ipcRenderer.invoke('conversations:delete', params),
  sendConversationMessage: (params = {}) =>
    ipcRenderer.invoke('conversations:send-message', params),
  cancelConversationMessage: (params = {}) =>
    ipcRenderer.invoke('conversations:cancel-message', params),
  recoverConversationContext: (params = {}) =>
    ipcRenderer.invoke('conversations:recover-context', params),

  // Notifications
  listNotifications: (params = {}) => ipcRenderer.invoke('notification:list', params),
  sendNotification: (params = {}) => ipcRenderer.invoke('notification:send', params),
  markNotificationRead: (notificationId) =>
    ipcRenderer.invoke('notification:mark-read', { notificationId }),
  markAllNotificationsRead: (params = {}) =>
    ipcRenderer.invoke('notification:mark-all-read', params),
  deleteNotification: (notificationId) =>
    ipcRenderer.invoke('notification:delete', { notificationId }),
  clearNotifications: (params = {}) => ipcRenderer.invoke('notification:clear', params),
  getNotificationSettings: () => ipcRenderer.invoke('notification:get-settings'),
  saveNotificationSettings: (patch = {}) =>
    ipcRenderer.invoke('notification:save-settings', patch),
  setNotificationDnd: (enabled) => ipcRenderer.invoke('notification:set-dnd', enabled),
  testNotificationChannel: (params = {}) =>
    ipcRenderer.invoke('notification:test-channel', params),
  getTelegramPollingStatus: () =>
    ipcRenderer.invoke('notification:get-telegram-status'),
  onNotificationNavigate: (cb) => subscribe('notification:navigate', cb),

  // App Updater
  getUpdaterState: () => ipcRenderer.invoke('updater:get-state'),
  checkForUpdates: (params = {}) => ipcRenderer.invoke('updater:check', params),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  cancelUpdateDownload: () => ipcRenderer.invoke('updater:cancel-download'),
  installUpdateAndRestart: () => ipcRenderer.invoke('updater:install'),
  openUpdateFolder: () => ipcRenderer.invoke('updater:open-folder'),
  ignoreUpdateVersion: () => ipcRenderer.invoke('updater:ignore-version'),
  getUpdaterSettings: () => ipcRenderer.invoke('updater:get-settings'),
  saveUpdaterSettings: (patch = {}) =>
    ipcRenderer.invoke('updater:save-settings', patch),

  // Window Controls
  minimizeWindow: () => ipcRenderer.invoke('studio:window-minimize'),
  maximizeWindow: () => ipcRenderer.invoke('studio:window-maximize'),
  closeWindow: () => ipcRenderer.invoke('studio:window-close'),

  // Push Events
  onSyncProgress: (cb) => subscribe('studio:sync-progress', cb),
});
