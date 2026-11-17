// src/types.ts
// Các kiểu dữ liệu cốt lõi của Daily Podcast Studio

export interface GoogleUser {
  email: string;
  name: string;
  avatar?: string;
  accessToken?: string;
  updatedAt?: string;
}

export interface SpeechProfile {
  InputValue1?: string;
  InputValue2?: string;
  Voice1?: string;
  Voice2?: string;
  scene?: string;
  sceneInstructions?: string;
  sampleContext?: string;
  styleInstructions?: string;
  autoSetValue?: boolean;
  autoPasteClipboard?: boolean;
}

export interface SpeechProfilesData {
  profiles: Record<string, SpeechProfile>;
  activeProfileName: string;
}

export interface ScenarioTemplate {
  id?: string;
  title: string;
  prompt: string;
  group?: string;
  channel?: 'cdp' | 'jdp' | 'spd' | string;
  questions?: Array<{ text?: string; type?: string }>;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
  createTime?: string | null;
  updateTime?: string | null;
  archived?: boolean;
  archivedAt?: string;
}

export interface ScenarioSourceReference {
  sourceType: 'scenarioTemplates' | 'legacy-config-key';
  index?: number;
  key?: string;
  title: string;
}

export interface ScenarioLibraryData {
  scenarios: ScenarioTemplate[];
  syncedAt: string | null;
}

export interface ScenarioMutationResult {
  scenario: ScenarioTemplate;
  library: ScenarioLibraryData;
}

export interface AssignScenarioIdResult extends ScenarioMutationResult {
  sourceUnchanged: boolean;
}

export type ConfigsData = Record<string, unknown>;

export interface SyncResult {
  email: string;
  timestamp: string;
  configs?: ConfigsData;
  speechProfiles?: SpeechProfilesData;
  errors: string[];
}

export interface SyncProgressPayload {
  status: 'syncing' | 'completed' | 'error';
  email?: string;
  result?: SyncResult;
  error?: string;
}

export type GatewayReasoningLevel = 'low' | 'medium' | 'high';

export interface WebGatewaySettings {
  baseUrl: string;
  defaultTextModel: string;
  defaultReasoning: GatewayReasoningLevel;
  defaultTtsModel: string;
  ttsTemperature: number;
  requestTimeoutMs: number;
}

export interface WebGatewayHealth {
  ok: boolean;
  baseUrl: string;
  status: string;
  service: string | null;
  version: string | null;
  port: number | null;
  acceptingTurns: boolean;
}

export interface WebGatewayModel {
  id: string;
  displayName: string;
  provider: string | null;
  description: string | null;
}

export type ProjectStage = 'workflow' | 'project-files' | 'settings' | string;

export interface ProjectData {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  currentStage: ProjectStage;
  projectFile: string;
  projectDirectory: string;
  paths: {
    sourceScript: string;
    processedScript: string;
    chunkAudioDirectory: string;
    mergedAudio: string;
    subtitlesDirectory: string;
    exportsDirectory: string;
  };
  settings: Record<string, unknown>;
}

export interface RecentProject {
  id: string;
  name: string;
  projectFile: string;
  projectDirectory: string;
  lastOpenedAt: string;
  updatedAt: string;
  currentStage: ProjectStage;
  available: boolean;
}

export interface ProjectDialogResult {
  canceled: boolean;
  project?: ProjectData;
}

export interface AutomationExecutionOwner {
  token: number;
  projectId: string;
  projectDirectory: string;
  kind: 'scenario' | 'audio' | string;
  acquiredAt: string;
}

export interface AutomationExecutionState {
  isRunning: boolean;
  owner: AutomationExecutionOwner | null;
}

export interface CloseProjectResult {
  closed: boolean;
  requiresConfirmation?: boolean;
  automation?: AutomationExecutionState;
}

export interface StopAutomationResult {
  stopped: boolean;
  owner: AutomationExecutionOwner | null;
}

export interface ProjectStorageSettings {
  projectsDirectory: string;
}

export interface ProjectStorageDirectoryResult {
  canceled: boolean;
  settings: ProjectStorageSettings;
}

export type ProjectFilePreviewKind =
  | 'directory'
  | 'text'
  | 'audio'
  | 'image'
  | 'video'
  | 'other';

export interface ProjectFileNode {
  name: string;
  relativePath: string;
  type: 'file' | 'directory';
  extension: string;
  previewKind: ProjectFilePreviewKind;
  size?: number;
  modifiedAt: string;
}

export interface ProjectFileInfo {
  name: string;
  relativePath: string;
  extension: string;
  previewKind: Exclude<ProjectFilePreviewKind, 'directory'>;
  size: number;
  modifiedAt: string;
  mediaUrl?: string;
}

export interface ProjectTextFile extends ProjectFileInfo {
  previewKind: 'text';
  content: string;
}

export interface PodcastStudioApi {
  // Project Hub & Settings
  createProject: (name: string) => Promise<ProjectDialogResult>;
  getProjectStorageSettings: () => Promise<ProjectStorageSettings>;
  chooseProjectsDirectory: () => Promise<ProjectStorageDirectoryResult>;
  saveProjectStorageSettings: (
    settings: ProjectStorageSettings,
  ) => Promise<ProjectStorageSettings>;
  openProject: (projectFile?: string) => Promise<ProjectDialogResult>;
  closeProject: (options?: {
    stopAutomation?: boolean;
    timeoutMs?: number;
  }) => Promise<boolean | CloseProjectResult>;
  getActiveProject: () => Promise<ProjectData | null>;
  getAutomationState: () => Promise<AutomationExecutionState>;
  stopActiveAutomation: (options?: {
    timeoutMs?: number;
  }) => Promise<StopAutomationResult>;
  saveProjectSettings: (settings: Record<string, unknown>) => Promise<ProjectData>;
  getRecentProjects: () => Promise<RecentProject[]>;
  removeRecentProject: (projectFile: string) => Promise<RecentProject[]>;
  revealProject: (projectDirectory: string) => Promise<boolean>;

  // Project Files Sandbox
  listProjectFiles: (relativePath?: string) => Promise<ProjectFileNode[]>;
  getProjectFileInfo: (relativePath: string) => Promise<ProjectFileInfo>;
  readProjectTextFile: (relativePath: string) => Promise<ProjectTextFile>;
  writeProjectTextFile: (
    relativePath: string,
    content: string,
  ) => Promise<ProjectTextFile>;
  openProjectPath: (relativePath?: string) => Promise<boolean>;
  revealProjectPath: (relativePath?: string) => Promise<boolean>;

  // Google Account & Firestore Sync
  saveGoogleUser: (userData: {
    email: string;
    name?: string;
    accessToken?: string;
  }) => Promise<GoogleUser>;
  getGoogleUser: () => Promise<GoogleUser | null>;
  logoutGoogle: () => Promise<boolean>;
  syncConfigs: (email?: string) => Promise<SyncResult>;
  getLocalConfigs: () => Promise<ConfigsData | null>;
  getLocalProfiles: () => Promise<SpeechProfilesData | null>;

  // Scenario Library
  listScenarioLibrary: () => Promise<ScenarioLibraryData>;
  assignScenarioId: (
    reference: ScenarioSourceReference,
  ) => Promise<AssignScenarioIdResult>;
  createScenario: (
    scenario: Partial<ScenarioTemplate>,
  ) => Promise<ScenarioMutationResult>;
  updateScenario: (
    scenario: Partial<ScenarioTemplate>,
  ) => Promise<ScenarioMutationResult>;
  archiveScenario: (options: {
    scenarioId: string;
    expectedUpdateTime?: string | null;
  }) => Promise<unknown>;
  onScenarioLibraryChanged: (callback: (event: unknown) => void) => () => void;

  // Web Gateway API (codex-chatgpt-web)
  getGatewaySettings: () => Promise<WebGatewaySettings>;
  saveGatewaySettings: (
    settings: Partial<WebGatewaySettings>,
  ) => Promise<WebGatewaySettings>;
  checkGatewayHealth: (options?: { baseUrl?: string }) => Promise<WebGatewayHealth>;
  listGatewayModels: (options?: { baseUrl?: string }) => Promise<WebGatewayModel[]>;

  // Task Executor Registry
  listTaskExecutorTypes: () => Promise<string[]>;

  // Window Controls
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<void>;
  closeWindow: () => Promise<void>;

  // Push Events
  onSyncProgress: (callback: (payload: SyncProgressPayload) => void) => () => void;
}

declare global {
  interface Window {
    podcastStudioApi: PodcastStudioApi;
  }
}
