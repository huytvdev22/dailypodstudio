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
  sourceType:
    | 'scenarioTemplates'
    | 'legacy-config-key';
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

export interface AssignScenarioIdResult
  extends ScenarioMutationResult {
  sourceUnchanged: boolean;
}

export type ProjectVariableType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'list'
  | 'file-reference';

export interface ProjectVariableDefinition {
  key: string;
  label: string;
  type: ProjectVariableType;
  required: boolean;
  defaultValue: string;
  options?: string[];
}

export interface ProjectWorkflowDefinitionSelection {
  definitionId: string;
  definitionVersion: number;
}

export type ConfigsData = Record<string, any>;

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

export interface RegexRule {
  pattern: string;
  replacement: string;
  enabled: boolean;
}

export interface ChunkerSettings {
  regexRules: RegexRule[];
  chunkCount: number;
  overlapLines: number;
  cachedScript?: string;
}


export interface ChunkItem {
  sequence: number;
  speaker: string;
  text: string;
  charCount: number;
  lineCount?: number;
  isOverLimit: boolean;
  hasIncompleteQuote: boolean;
}

export interface GeminiSettings {
  apiKey: string;
  model: string;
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

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChunkRenderResult {
  sequence: number;
  speaker: string;
  chunkFileName: string;
  chunkFilePath: string;
  chunkRelativePath?: string;
  version?: number;
  sizeBytes: number;
  sizeFormatted?: string;
  duration?: number | null;
  durationFormatted?: string;
}

export interface AiStudioProgressPayload {
  currentIndex?: number;
  total?: number;
  percentage?: number;
  status: 'rendering' | 'chunk-completed' | 'all-completed' | 'aborted' | 'error';
  currentChunk?: ChunkItem;
  result?: ChunkRenderResult;
  message: string;
  error?: string;
}

export interface SingleChunkProgressPayload {
  sequence: number;
  status: 'idle' | 'queued' | 'rendering' | 'completed' | 'error';
  message?: string;
  result?: ChunkRenderResult;
  error?: string;
}

export interface WorkerTabItem {
  workerId: number;
  status: 'running' | 'idle';
  chunkSeq?: number | null;
  speaker?: string | null;
  isCreated: boolean;
}

export interface WorkerTabsState {
  activeTabId: number;
  isWebviewHidden: boolean;
  concurrency?: number;
  zoomFactor?: number;
  zoomPercent?: number;
  tabs: WorkerTabItem[];
}

export type ScenarioRunMode = 'sequential' | 'parallel';

export type ScenarioTaskStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ScenarioTaskState {
  taskId: string;
  sequence: number;
  label: string;
  prompt: string;
  status: ScenarioTaskStatus;
  attempt: number;
  workerId?: number;
  outputFile?: string;
  lastError?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ScenarioRunOutput {
  sequence: number;
  content: string;
  outputFile: string;
}

export interface ScenarioResolvedInput {
  source:
    | 'process-variable'
    | 'literal'
    | 'manual'
    | 'file-reference';
  sourceLabel: string;
  hasValue: boolean;
}

export interface ScenarioProjectOutput {
  key: string;
  relativePath: string;
  resolvedPath: string;
}

export interface ScenarioRunManifest {
  schemaVersion: number;
  runId: string;
  scenarioName: string;
  /**
   * Dấu vân tay của toàn bộ dữ liệu tạo kịch bản tại thời điểm chạy:
   * prompt, chủ đề/giá trị đầu vào, mapping file và cấu hình liên quan.
   * UI dùng giá trị này để phát hiện kết quả cũ cần tạo lại toàn bộ.
   */
  inputFingerprint?: string;
  status: 'running' | 'stopping' | 'completed' | 'failed' | 'cancelled';
  mode: ScenarioRunMode;
  workerCount: number;
  studioUrl: string;
  values: Record<string, string>;
  resolvedInputs?: Record<string, ScenarioResolvedInput>;
  projectOutputs?: ScenarioProjectOutput[];
  tasks: Record<string, ScenarioTaskState>;
  outputs: ScenarioRunOutput[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  error?: string;
}

export interface ScenarioWorkerTabItem {
  workerId: number;
  status: 'busy' | 'idle';
  isCreated: boolean;
  currentTaskSequence?: number;
}

export interface ScenarioWorkerTabsState {
  activeTabId: number;
  isHidden: boolean;
  colorScheme?: 'dark' | 'light';
  zoomFactor?: number;
  zoomPercent?: number;
  currentUrl?: string;
  tabs: ScenarioWorkerTabItem[];
}

export interface ScenarioBrowserZoomResult {
  success: boolean;
  zoomFactor: number;
  zoomPercent: number;
}

export interface ScenarioRunProgressPayload {
  runId?: string;
  timestamp: string;
  status:
    | 'started'
    | 'session-url-captured'
    | 'task-running'
    | 'task-completed'
    | 'task-error'
    | 'completed'
    | 'cancelled'
    | 'error';
  sequence?: number;
  workerId?: number;
  completed?: number;
  total?: number;
  result?: string;
  /**
   * URL do AI Studio tạo tự động sau lần chat đầu tiên.
   * Người dùng không nhập thủ công; mỗi project chỉ lưu một URL mặc định.
   * :codex-annotation{index="1"}
   */
  studioUrl?: string;
  message?: string;
  error?: string;
}

export interface EpisodeMeta {
  id: string;
  createdAt: string;
  profile: any;
  totalChunks: number;
  status: 'in-progress' | 'completed' | 'aborted' | 'failed';
  results: ChunkRenderResult[];
  error?: string;
}

export interface CapCutSubtitleItem {
  index: number;
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface CapCutParseResult {
  phrases: CapCutSubtitleItem[];
  words: CapCutSubtitleItem[];
  summary: {
    totalPhrases: number;
    totalWords: number;
    totalDurationSec: number;
    hasWordTiming: boolean;
  };
  phraseSrt: string;
  wordSrt: string;
}

export interface MergeWavResult {
  outputPath: string;
  totalBytes: number;
  totalDataBytes: number;
  mergedFilesCount: number;
  durationSec: number;
}

export type ProjectStage =
  | 'scripts'
  | 'scenario-runner'
  | 'chunker'
  | 'ai-studio'
  | 'capcut'
  | 'review';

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
  chunks: unknown[];
  workflowDefinition?: ProjectWorkflowDefinitionSelection;
  /**
   * Trạng thái chỉ đọc do ProjectManager cung cấp khi mở Project cũ.
   * Legacy workflow trong project.json được giữ nguyên trên disk nhưng không
   * được đưa vào bất kỳ đường thực thi nào.
   */
  legacyWorkflowStatus?: 'none' | 'ignored-preserved-on-disk';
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

export interface ScenarioRunnerProjectSettings {
  continueSession: boolean;
  historyUrl: string;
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

export type WorkflowProcessStatus =
  | 'created'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'cancelling'
  | 'cancelled'
  | 'needs-reconciliation';

export interface WorkflowActivityState {
  activityId: string;
  executionId: string | null;
  type: string | null;
  name: string;
  state: string | null;
  taskType?: string | null;
  metadata: Record<string, unknown>;
}

export interface WorkflowProcessState {
  instanceId: string;
  projectContext: {
    projectId: string;
    projectDirectory: string | null;
  };
  definitionId: string;
  definitionVersion: number;
  status: WorkflowProcessStatus;
  startedAt: string;
  endedAt: string | null;
  updatedAt: string;
  activeActivities: WorkflowActivityState[];
  waitingActivities: WorkflowActivityState[];
  runtimeInputForms: WorkflowRuntimeInputForm[];
  variables: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error: {
    code?: string;
    message: string;
    details?: unknown;
  } | null;
}

export interface WorkflowRuntimeInputForm {
  instanceId: string;
  activityId: string;
  executionId: string;
  status: 'waiting' | 'submitted';
  requiredFields: WorkflowStartFormField[];
  executionContext: {
    processInstanceId: string;
    activityId: string;
    executionId: string;
    taskType: string | null;
    scenarioId: string | null;
    definitionId: string;
    definitionVersion: number;
    projectContext: {
      projectId: string;
      projectDirectory: string | null;
    };
  };
  input: Record<string, unknown> | null;
  submissionId: string | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
}

export type WorkflowDashboardActivityStatus =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'needs-reconciliation';

export interface WorkflowDashboardArtifact {
  artifactId: string;
  projectId: string;
  executionId: string;
  artifactType: string;
  version: number;
  filePath: string;
  relativePath: string | null;
  status: string;
  sizeBytes: number | null;
  checksum: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowTaskExecutionAttempt {
  attempt: number;
  executionId: string;
  status: WorkflowDashboardActivityStatus;
  taskType?: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationMs?: number | null;
  input?: Record<string, unknown> | null;
  output?: Record<string, unknown> | null;
  error?: {
    code?: string;
    message?: string;
    category?: string;
    details?: unknown;
  } | null;
  artifacts?: WorkflowDashboardArtifact[];
  progress?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkflowDashboardActivity {
  instanceId: string;
  activityId: string;
  executionId: string | null;
  type: string | null;
  name: string;
  taskType: string | null;
  status: WorkflowDashboardActivityStatus;
  progress: Record<string, unknown> | null;
  input?: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  error: {
    code?: string;
    message?: string;
    category?: string;
    details?: unknown;
  } | null;
  artifacts: WorkflowDashboardArtifact[];
  attempts?: WorkflowTaskExecutionAttempt[];
  metadata: Record<string, unknown>;
  startedAt: string | null;
  endedAt: string | null;
  durationMs?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDashboard {
  instanceId: string;
  definitionId: string;
  definitionVersion: number;
  processStatus: WorkflowProcessStatus;
  bpmnXml: string;
  activities: WorkflowDashboardActivity[];
  activeActivityIds: string[];
  updatedAt: string;
}

export interface SubmitWorkflowRuntimeInputOptions {
  instanceId: string;
  activityId: string;
  executionId: string;
  input: Record<string, unknown>;
  submissionId?: string;
}

export interface WorkflowDefinitionSummary {
  definitionId: string;
  version: number;
  metadata: {
    name?: string;
    description?: string;
    defaultTemplate?: boolean;
    [key: string]: unknown;
  };
  bpmnSource: string | null;
  bpmnSourceReference: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DesignerScenarioVariable {
  name: string;
  label?: string;
  description?: string;
  type: ProjectVariableType | string;
  required: boolean;
  options: string[];
  defaultValue: unknown;
  validation?: Record<string, unknown>;
  source?: WorkflowStartFieldSource;
  branchRequired?: boolean;
}

export type WorkflowStartFieldSource =
  | 'user-input'
  | 'previous-task-output'
  | 'static-configuration';

export type WorkflowStartFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'list'
  | 'file-reference';

export interface WorkflowStartFormField {
  id: string;
  activityId: string;
  scenarioId: string;
  name: string;
  label: string;
  description: string;
  type: WorkflowStartFieldType;
  required: boolean;
  options: unknown[];
  defaultValue: unknown;
  validation: Record<string, unknown>;
  source: WorkflowStartFieldSource;
  branchRequired: boolean;
  collectAtStart: boolean;
  mapping: unknown;
  order: number;
}

export interface WorkflowStartFormGroup {
  id: string;
  activityId: string;
  activityName: string;
  scenarioId: string;
  scenarioName: string;
  scenarioContentHash: string | null;
  order: number;
  fields: WorkflowStartFormField[];
}

export interface WorkflowStartForm {
  version: number;
  groups: WorkflowStartFormGroup[];
  fieldCount: number;
  startFieldCount: number;
}

export interface WorkflowStartConfiguration {
  definitionId: string;
  definitionVersion: number;
  definitionName: string;
  taskBindings: Record<
    string,
    Record<string, unknown>
  >;
  startForm: WorkflowStartForm;
}

export interface DesignerScenarioSummary {
  id: string;
  name: string;
  group: string | null;
  contentHash: string;
  variables: DesignerScenarioVariable[];
  promptCount: number;
}

export interface DesignerDefinition {
  definitionId: string;
  name: string;
  description: string;
  status: 'draft' | 'published';
  isArchived?: boolean;
  version?: number;
  draftVersion?: number;
  basePublishedVersion?: number | null;
  bpmnSource: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface DesignerDefinitionReference {
  definitionId: string;
  version: number;
  status: 'draft' | 'published';
}

export interface DesignerDefinitionInput {
  definitionId: string;
  version: number;
  bpmnXml: string;
}

export interface DesignerDefinitionValidation {
  valid: true;
  definitionId: string;
  version: number;
  executableProcessIds: string[];
  activities: Array<{
    activityId: string;
    name: string;
    type: string;
  }>;
  serviceTasks: Array<{
    activityId: string;
    name: string;
    taskType: string | null;
  }>;
  taskBindings: Record<string, Record<string, unknown>>;
  warnings: Array<{ message: string }>;
  unsupportedExtensions: string[];
}

export interface SaveDesignerDraftInput {
  definitionId: string;
  draftVersion?: number | null;
  name: string;
  description?: string;
  bpmnXml: string;
  basePublishedVersion?: number | null;
  metadata?: Record<string, unknown>;
}

export interface WorkflowPilotConfiguration {
  scenario: ScenarioTemplate;
  scenarioId?: string;
  values?: Record<string, string>;
  worker?: {
    mode?: ScenarioRunMode;
    workerCount?: number;
    startAt?: number;
  };
  studio?: {
    continueSession?: boolean;
    historyUrl?: string;
  };
  splitOptions?: {
    chunkCount?: number;
    overlapLines?: number;
    charLimit?: number;
    splitBySpeaker?: boolean;
    preserveQuotes?: boolean;
  };
}

export interface StartWorkflowOptions {
  definitionId?: string;
  definitionVersion?: number;
  variables?: Record<string, unknown>;
  pilotConfiguration?: WorkflowPilotConfiguration;
  metadata?: Record<string, unknown>;
  instanceId?: string;
}

export interface CompleteWorkflowUserTaskOptions {
  instanceId: string;
  activityId: string;
  executionId?: string | null;
  decision: 'approve' | 'reject' | 'return';
  variables?: Record<string, unknown>;
  submissionId?: string;
  actor?: string;
}

export interface RetryWorkflowTaskOptions {
  instanceId: string;
  executionId: string;
  submissionId?: string;
  actor?: string;
  reason?: string;
  sideEffectReconciled?: boolean;
}

export interface InspectWorkflowReconciliationOptions {
  instanceId: string;
  executionId: string;
}

export interface ConfirmWorkflowReconciliationOptions {
  instanceId: string;
  executionId: string;
  submissionId?: string;
  actor?: string;
  note?: string;
}

export interface WorkflowReconciliationReport {
  execution: {
    executionId: string;
    processInstanceId: string | null;
    taskType: string;
    activityId: string | null;
    projectContext: {
      projectId: string;
      projectDirectory: string;
    };
    input: Record<string, unknown>;
    output: Record<string, unknown> | null;
    status: string;
    attempt: number;
    error: {
      category: string;
      code: string;
      message: string;
      details: unknown;
    } | null;
    startedAt: string | null;
    endedAt: string | null;
    createdAt: string;
    updatedAt: string;
    idempotencyKey: string;
  };
  artifacts: WorkflowDashboardArtifact[];
  validArtifacts: WorkflowDashboardArtifact[];
  invalidArtifacts: WorkflowDashboardArtifact[];
  output: Record<string, unknown> | null;
  canConfirm: boolean;
  canRetry: boolean;
  sideEffectStatus?: 'clean' | 'unresolved' | 'unknown';
  reconciliationWarning?: string | null;
  automaticRetry: false;
}

export interface PodcastStudioAPI {
  // Project Hub
  createProject: (
    name: string,
    workflowDefinition?: ProjectWorkflowDefinitionSelection | null,
  ) => Promise<ProjectDialogResult>;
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
  saveProjectSettings: (
    settings: Record<string, unknown>,
  ) => Promise<ProjectData>;
  setProjectWorkflowAssignment: (
    projectId: string,
    definitionId: string,
    version: number,
  ) => Promise<{
    projectId: string;
    definitionId: string;
    definitionVersion: number;
    updatedAt: string;
  }>;
  getRecentProjects: () => Promise<RecentProject[]>;
  removeRecentProject: (projectFile: string) => Promise<RecentProject[]>;
  revealProject: (projectDirectory: string) => Promise<boolean>;
  listProjectFiles: (
    relativePath?: string,
  ) => Promise<ProjectFileNode[]>;
  getProjectFileInfo: (
    relativePath: string,
  ) => Promise<ProjectFileInfo>;
  readProjectTextFile: (
    relativePath: string,
  ) => Promise<ProjectTextFile>;
  writeProjectTextFile: (
    relativePath: string,
    content: string,
  ) => Promise<ProjectTextFile>;
  openProjectPath: (relativePath?: string) => Promise<boolean>;
  revealProjectPath: (relativePath?: string) => Promise<boolean>;

  saveGoogleUser: (user: Partial<GoogleUser> & { email: string }) => Promise<GoogleUser>;
  getGoogleUser: () => Promise<GoogleUser | null>;
  logoutGoogle: () => Promise<boolean>;

  syncConfigs: (email?: string) => Promise<SyncResult>;
  getLocalConfigs: () => Promise<ConfigsData>;
  listScenarioLibrary: () => Promise<ScenarioLibraryData>;
  assignScenarioId: (
    reference: ScenarioSourceReference,
  ) => Promise<AssignScenarioIdResult>;
  createScenario: (
    scenario: Omit<ScenarioTemplate, 'id'>,
  ) => Promise<ScenarioMutationResult>;
  updateScenario: (
    scenario: ScenarioTemplate & {
      id: string;
      updateTime: string;
    },
  ) => Promise<ScenarioMutationResult>;
  archiveScenario: (options: {
    scenarioId: string;
    expectedUpdateTime: string;
  }) => Promise<ScenarioMutationResult>;
  onScenarioLibraryChanged?: (
    cb: (event: {
      type: string;
      scenarioId?: string;
      actor?: string;
      mode?: string;
      occurredAt?: string;
    }) => void,
  ) => () => void;
  getLocalProfiles: () => Promise<SpeechProfilesData>;

  // Trạm 2: Chunker API
  splitScript: (options: {
    scriptText: string;
    regexRules?: RegexRule[];
    chunkCount?: number;
    overlapLines?: number;
    charLimit?: number;
    splitBySpeaker?: boolean;
    preserveQuotes?: boolean;
  }) => Promise<ChunkItem[]>;
  saveChunks: (chunks: ChunkItem[]) => Promise<boolean>;
  getChunks: () => Promise<ChunkItem[]>;
  saveChunkerSettings: (settings: ChunkerSettings) => Promise<boolean>;
  getChunkerSettings: () => Promise<ChunkerSettings | null>;

  // Gemini Content Generator
  generateScriptWithGemini: (topic: string, channel: 'cdp' | 'jdp' | 'spd') => Promise<string>;
  getGeminiSettings: () => Promise<GeminiSettings>;
  saveGeminiSettings: (settings: Partial<GeminiSettings>) => Promise<GeminiSettings>;

  // Web Gateway API (codex-chatgpt-web)
  getGatewaySettings: () => Promise<WebGatewaySettings>;
  saveGatewaySettings: (settings: Partial<WebGatewaySettings>) => Promise<WebGatewaySettings>;
  checkGatewayHealth: (options?: { baseUrl?: string; timeoutMs?: number }) => Promise<WebGatewayHealth>;
  listGatewayModels: (options?: { baseUrl?: string; timeoutMs?: number }) => Promise<WebGatewayModel[]>;

  // Trạm 2: Scenario Runner & Google AI Studio Chat Workers
  ensureScenarioWorkers: (options: {
    count: number;
    studioUrl: string;
  }) => Promise<ScenarioWorkerTabsState>;
  setScenarioBrowserBounds: (bounds: BrowserBounds) => Promise<boolean>;
  switchScenarioWorkerTab: (workerId: number) => Promise<ScenarioWorkerTabsState>;
  setScenarioBrowserVisibility: (visible: boolean) => Promise<ScenarioWorkerTabsState>;
  getScenarioWorkerTabsState: () => Promise<ScenarioWorkerTabsState>;
  reloadScenarioBrowser: () => Promise<boolean>;
  toggleScenarioBrowserDevTools: () => Promise<{
    success: boolean;
    isDevToolsOpened: boolean;
    workerId: number;
  }>;
  zoomInScenarioBrowser: () => Promise<ScenarioBrowserZoomResult>;
  zoomOutScenarioBrowser: () => Promise<ScenarioBrowserZoomResult>;
  resetScenarioBrowserZoom: () => Promise<ScenarioBrowserZoomResult>;
  toggleScenarioBrowserColorScheme: () => Promise<ScenarioWorkerTabsState>;
  navigateScenarioBrowser: (studioUrl: string) => Promise<boolean>;
  startScenarioRun: (options: {
    scenario: ScenarioTemplate;
    values: Record<string, string>;
    startAt: number;
    mode: ScenarioRunMode;
    workerCount: number;
    studioUrl: string;
  }) => Promise<ScenarioRunManifest>;
  stopScenarioRun: () => Promise<boolean>;
  getLastScenarioRun: () => Promise<ScenarioRunManifest | null>;
  onScenarioRunProgress: (
    cb: (payload: ScenarioRunProgressPayload) => void,
  ) => () => void;
  onScenarioWorkerTabsUpdate: (
    cb: (payload: ScenarioWorkerTabsState) => void,
  ) => () => void;

  // Trạm 3: AI Studio Host & Automation (Mục 6 design.md)
  setBrowserBounds: (bounds: BrowserBounds) => Promise<boolean>;
  showBrowser: () => Promise<boolean>;
  hideBrowser: () => Promise<boolean>;
  reloadBrowser: () => Promise<boolean>;
  toggleBrowserDevTools: () => Promise<{
    success: boolean;
    isDevToolsOpened: boolean;
    workerId: number;
  }>;
  zoomInBrowser: () => Promise<ScenarioBrowserZoomResult>;
  zoomOutBrowser: () => Promise<ScenarioBrowserZoomResult>;
  resetBrowserZoom: () => Promise<ScenarioBrowserZoomResult>;
  navigateDefaultUrl: () => Promise<boolean>;
  switchWorkerTab: (tabId: number) => Promise<{ success: boolean; activeTabId: number; isHidden: boolean }>;
  setWebviewVisibility: (visible: boolean) => Promise<{ success: boolean; isHidden: boolean; activeTabId: number }>;
  getWorkerTabsState: () => Promise<WorkerTabsState>;
  startAiStudioBatch: (options: {
    chunks: ChunkItem[];
    profile: any;
    concurrency?: number;
  }) => Promise<EpisodeMeta>;
  stopAiStudioBatch: () => Promise<boolean>;
  generateSingleChunkAudio: (options: {
    chunk: ChunkItem;
    profile: any;
  }) => Promise<void>;
  getChunkStatuses: () => Promise<Record<number, SingleChunkProgressPayload>>;
  clearChunkStatuses: () => Promise<boolean>;
  getEpisodes: () => Promise<EpisodeMeta[]>;

  onAiStudioProgress: (cb: (payload: AiStudioProgressPayload) => void) => () => void;
  onChunkStatusChanged: (cb: (payload: SingleChunkProgressPayload) => void) => () => void;
  onWorkerTabsUpdate: (cb: (payload: WorkerTabsState) => void) => () => void;

  // BPMN Workflow Runtime
  listWorkflowDefinitions: () => Promise<
    WorkflowDefinitionSummary[]
  >;
  getWorkflowStartConfiguration: (options: {
    definitionId: string;
    definitionVersion: number;
  }) => Promise<WorkflowStartConfiguration>;
  startWorkflow: (
    options?: StartWorkflowOptions,
  ) => Promise<WorkflowProcessState>;
  startAssignedWorkflow: (options?: {
    projectId?: string;
    variables?: Record<string, unknown>;
    pilotConfiguration?: unknown;
    metadata?: Record<string, unknown>;
    instanceId?: string | null;
  }) => Promise<WorkflowProcessState>;
  getActiveWorkflow: (
    projectId?: string,
  ) => Promise<WorkflowProcessState | null>;
  getLatestWorkflow: (
    projectId?: string,
  ) => Promise<WorkflowProcessState | null>;
  getWorkflowState: (
    instanceId: string,
  ) => Promise<WorkflowProcessState>;
  getWorkflowDashboard: (
    instanceId: string,
  ) => Promise<WorkflowDashboard>;
  getWorkflowRuntimeInputForms: (
    instanceId: string,
  ) => Promise<WorkflowRuntimeInputForm[]>;
  submitWorkflowRuntimeInput: (
    options: SubmitWorkflowRuntimeInputOptions,
  ) => Promise<WorkflowProcessState>;
  completeWorkflowUserTask: (
    options: CompleteWorkflowUserTaskOptions,
  ) => Promise<WorkflowProcessState>;
  retryWorkflowTask: (
    options: RetryWorkflowTaskOptions,
  ) => Promise<WorkflowDashboard>;
  inspectWorkflowReconciliation: (
    options: InspectWorkflowReconciliationOptions,
  ) => Promise<WorkflowReconciliationReport>;
  confirmWorkflowReconciliation: (
    options: ConfirmWorkflowReconciliationOptions,
  ) => Promise<WorkflowDashboard>;
  cancelWorkflow: (
    instanceId: string,
  ) => Promise<WorkflowProcessState>;
  getWorkflowRecoveryReport: () => Promise<
    WorkflowProcessState[]
  >;
  setWorkflowLiveViewBounds: (bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => Promise<void>;
  showWorkflowLiveView: () => Promise<void>;
  hideWorkflowLiveView: () => Promise<void>;
  toggleWorkflowLiveView: () => Promise<boolean>;
  getWorkflowLiveViewState: () => Promise<{
    isRunning: boolean;
    hasView: boolean;
    isLiveViewActive: boolean;
    isWindowPopup?: boolean;
    studioUrl: string | null;
    currentUrl?: string | null;
    runId: string | null;
  }>;
  inspectWorkflowLiveView: () => Promise<boolean>;
  onWorkflowStateChanged: (
    cb: (state: WorkflowProcessState) => void,
  ) => () => void;

  // BPMN Designer
  listDesignerDefinitions: () => Promise<
    DesignerDefinition[]
  >;
  getDesignerDefinition: (
    options: DesignerDefinitionReference,
  ) => Promise<DesignerDefinition>;
  listDesignerTaskTypes: () => Promise<string[]>;
  listDesignerScenarios: () => Promise<
    DesignerScenarioSummary[]
  >;
  validateDesignerDefinition: (
    options: DesignerDefinitionInput,
  ) => Promise<DesignerDefinitionValidation>;
  saveDesignerDefinitionDraft: (
    options: SaveDesignerDraftInput,
  ) => Promise<DesignerDefinition>;
  createDesignerDraftFromPublished: (
    options: {
      definitionId: string;
      version: number;
    },
  ) => Promise<DesignerDefinition>;
  publishDesignerDefinition: (
    options: {
      definitionId: string;
      draftVersion: number;
    },
  ) => Promise<DesignerDefinition>;
  deleteDesignerDraft: (options: {
    definitionId: string;
    draftVersion: number;
  }) => Promise<{ success: boolean; definitionId: string; draftVersion: number }>;
  archiveWorkflow: (options: {
    definitionId: string;
  }) => Promise<{ success: boolean; definitionId: string; isArchived: boolean }>;
  unarchiveWorkflow: (options: {
    definitionId: string;
  }) => Promise<{ success: boolean; definitionId: string; isArchived: boolean }>;
  deleteWorkflow: (options: {
    definitionId: string;
  }) => Promise<{ success: boolean; definitionId: string }>;

  // Trạm 4: CapCut Parser & Subtitle
  parseCapcutDraft: (draftJson: any) => Promise<CapCutParseResult>;
  saveSrtFile: (options: { content: string; defaultName?: string }) => Promise<{ success: boolean; filePath?: string }>;

  // Trạm 5: Audio Review & Linguistics
  generatePhonetics: (scriptText: string) => Promise<string>;
  translateScript: (options: { scriptText: string; targetLang?: string }) => Promise<string>;
  getAudioDataUrl: (filePath: string) => Promise<string>;
  saveWavDialog: (options: { sourcePath: string; defaultName?: string }) => Promise<{ success: boolean; filePath?: string }>;
  convertBase64ToWav: (options: { rawInput: string; defaultName?: string }) => Promise<{ success: boolean; outputFilePath?: string; sizeBytes?: number; sizeFormatted?: string; duration?: number | null; durationFormatted?: string }>;
  parseBase64Audio: (rawInput: string) => Promise<{
    success: boolean;
    source: string;
    mimeType: string;
    base64Data: string;
    dataUrl: string;
    sizeBytes: number;
    sizeFormatted: string;
    duration: number | null;
    durationFormatted: string;
  }>;

  // File System Explorer
  openPath: (targetPath?: string) => Promise<boolean>;

  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<void>;
  closeWindow: () => Promise<void>;

  onSyncProgress: (cb: (payload: SyncProgressPayload) => void) => () => void;
  onLog: (cb: (msg: string) => void) => () => void;
}

export interface AutomationTraceSpan {
  spanId: string;
  name: string;
  category: 'chunker' | 'ai-studio' | 'audio-merge' | 'capcut';
  startTime: number;
  durationMs: number;
  status: 'completed' | 'failed' | 'running';
  detail?: Record<string, unknown>;
}

declare global {
  interface Window {
    podcastStudioApi: PodcastStudioAPI;
  }
}
