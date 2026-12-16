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
  updatedAt?: string;
}

export type SpeechProfileSource = 'local' | 'synced' | 'overridden';

export interface SpeechProfilesData {
  profiles: Record<string, SpeechProfile>;
  activeProfileName: string;
  profileSources?: Record<string, SpeechProfileSource>;
}

export interface SpeechProfileMutationResult {
  name?: string;
  deletedName?: string;
  activeProfileName?: string;
  profile?: SpeechProfile;
  data: SpeechProfilesData;
}

export interface ScenarioTemplate {
  id?: string;
  title: string;
  prompt: string;
  group?: string;
  channel?: 'cdp' | 'jdp' | 'spd' | string;
  questions?: Array<{ text?: string; type?: string }>;
  tags?: string[];
  outputMode?: 'text' | 'json';
  outputSchemaText?: string;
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
  defaultImageModel?: string;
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

export type ProjectStage =
  | 'workflow'
  | 'scenarios'
  | 'project-files'
  | 'settings'
  | string;

export type FlowNodeCategory = 'podcast' | 'logic' | 'output';

export type FlowNodeType =
  | 'flow.start'
  | 'flow.variable'
  | 'flow.template'
  | 'flow.evaluate'
  | 'flow.condition'
  | 'flow.for-each'
  | 'flow.collect'
  | 'flow.human-review'
  | 'flow.display'
  | 'flow.notify'
  | 'flow.note'
  | 'flow.json-extract'
  | 'flow.file-read'
  | 'flow.file-write'
  | 'flow.speaker-split'
  | 'podcast.scenario'
  | 'podcast.send-prompt'
  | 'podcast.chat-session'
  | 'podcast.script-split'
  | 'podcast.subtitle-merge'
  | 'podcast.json-to-srt'
  | 'podcast.capcut-parser'
  | 'podcast.srt-validate'
  | 'podcast.timestamp-review'
  | 'podcast.tts-chunk'
  | 'podcast.image-generate';

export type ScenarioVariableMode =
  | 'string'
  | 'number'
  | 'boolean'
  | 'ref'
  | 'json'
  | 'variable'
  | 'datetime'
  | 'file';

export type UnifiedBindingMode = ScenarioVariableMode;

export type LocalFilePickerKind = 'image' | 'text' | 'srt' | 'audio' | 'all';

export type ScenarioDateTimeFormat =
  | 'DD/MM/YYYY'
  | 'YYYY-MM-DD'
  | 'DD/MM/YYYY HH:mm'
  | 'HH:mm'
  | 'ISO';

export interface ScenarioVariableBinding {
  mode?: ScenarioVariableMode;
  value?: string | number | boolean;
  nodeId?: string;
  path?: string;
  variableName?: string;
  dateFormat?: ScenarioDateTimeFormat;
}

export type UnifiedFieldBinding = ScenarioVariableBinding;

export interface BlockOutputFieldSchema {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'any';
  description?: string;
  children?: BlockOutputFieldSchema[];
}

export interface BlockInputFieldSpec {
  key: string;
  label: string;
  description?: string;
  valueType?: 'string' | 'number' | 'boolean' | 'any' | 'image' | 'array';
  placeholder?: string;
}

export type SrtValidationErrorType =
  | 'format'
  | 'diff'
  | 'logic'
  | 'overlap'
  | 'duplicate_id'
  | 'missing_block'
  | 'extra_block';

export interface SrtValidationRefData {
  id?: string;
  fullText?: string;
  timeLine: string;
  textLines?: string;
}

export interface SrtValidationErrorItem {
  startLine: number | null;
  blockIndex: string | number;
  blockId: string | null;
  type: SrtValidationErrorType;
  message: string;
  content: string;
  currentTimeLine: string;
  canAutofix: boolean;
  refData: SrtValidationRefData | null;
}

export interface SrtValidationReport {
  isValid: boolean;
  errorCount: number;
  fixableCount: number;
  fixedCount?: number;
  autoFixed?: boolean;
  blockCount: number;
  refBlockCount: number;
  hasRefSrt: boolean;
  checkIntegrity?: boolean;
  filePath?: string | null;
  label?: string;
  errors: SrtValidationErrorItem[];
}

export interface SrtValidateRuntimeSummary {
  total: number;
  validCount: number;
  invalidCount: number;
  totalErrors: number;
  fixableCount: number;
}

export type TimestampReviewItemStatus = 'pending' | 'ok' | 'issue' | 'skip';

export interface TimestampReviewItem {
  id: string;
  index: number;
  timeRaw: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string;
  speakerFieldName?: string;
  extraFields?: Record<string, string>;
  reviewStatus: TimestampReviewItemStatus;
  reviewNote: string;
  raw?: Record<string, unknown>;
}

export interface TimestampReviewSummary {
  total: number;
  okCount: number;
  issueCount: number;
  skipCount: number;
  pendingCount: number;
  reviewedCount: number;
}

export interface TimestampReviewRuntimeData {
  items: TimestampReviewItem[];
  summary: TimestampReviewSummary;
  audioPath: string | null;
  audioIsExternal?: boolean;
  audioMissing?: boolean;
  preRollSec: number;
  postRollSec: number;
  invalidCount?: number;
  feedback?: string;
}

export interface SrtValidateRunEntry {
  instanceId: string;
  activityId: string;
  executionId: string;
  label: string;
  filePath: string | null;
  srtText: string;
  refSrtText: string;
  hasRefSrt: boolean;
  checkIntegrity: boolean;
  report: SrtValidationReport;
  updatedAt?: string;
}

export interface SrtValidateResponse {
  srt: string;
  report: SrtValidationReport;
}

export interface SrtApplyFixResponse {
  fixedSrt: string;
  fixedCount: number;
  fixedBlockIds: string[];
  savedPath: string | null;
  report: SrtValidationReport;
}

export interface JsonExtractField {
  key: string;
  path: string;
}

export interface FlowNodeSpec {
  type: FlowNodeType;
  label: string;
  category: FlowNodeCategory;
  description: string;
  inputs: string[];
  outputs: string[];
  legacyInputs?: string[];
  legacyOutputs?: string[];
  primaryInput?: string | null;
  primaryOutput?: string | null;
  inputFields?: BlockInputFieldSpec[];
  outputSchema?: BlockOutputFieldSchema[];
  taskType: string | null;
}

export type ForEachInputFormat = 'auto' | 'comma' | 'newline' | 'array';

export interface WorkflowGraphNodeData extends Record<string, unknown> {
  label?: string;
  scenarioId?: string;
  outputMode?: 'text' | 'json';
  outputSchemaText?: string;
  variableBindings?: Record<string, ScenarioVariableBinding>;
  inputBindings?: Record<string, UnifiedFieldBinding>;
  extractFields?: JsonExtractField[];
  model?: string;
  reasoning?: GatewayReasoningLevel;
  mode?: string;
  continueChatSession?: boolean;
  conversationKeyMode?: 'text' | 'variable';
  conversationKey?: string;
  conversationKeyVariable?: string;
  conversationUrl?: string;
  maxChars?: number;
  csvTemplate?: string;
  chunkCount?: number;
  overlapLines?: number;
  softMaxChars?: number;
  hardMaxChars?: number;
  mergeGaps?: boolean;
  jsonInput?: string;
  regexRules?: Array<{ pattern: string; replacement: string; enabled?: boolean }>;
  profileName?: string;
  profile?: SpeechProfile;
  temperature?: number;
  concurrency?: number;
  continueOnError?: boolean;
  inputFormat?: ForEachInputFormat;
  relativePath?: string;
  normalizeLineEndings?: boolean;
  draftName?: string;
  autoFixFromRef?: boolean;
  checkIntegrity?: boolean;
  runtimeSrtSummary?: SrtValidateRuntimeSummary;
  preRollSec?: number;
  postRollSec?: number;
  pauseForReview?: boolean;
  audioPath?: string;
  itemsJson?: string;
  runtimeTimestampSummary?: TimestampReviewSummary;
  relativePathTemplate?: string;
  conflictMode?: 'versioned' | 'overwrite' | 'skip';
  promptTemplate?: string;
  referenceImages?: string[];
  aspectRatio?: 'auto' | '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
  outputFormat?: 'png' | 'jpeg' | 'webp';
  sessionMode?: 'batch' | 'single' | 'fresh';
  turnsPerTab?: number;
  variableName?: string;
  initialValue?: unknown;
  valueBinding?: ScenarioVariableBinding;
  template?: string;
  expression?: string;
  variables?: Record<string, unknown>;
  title?: string;
  instructions?: string;
  allowEdit?: boolean;
  usePrimaryConversation?: boolean;
  format?: 'auto' | 'text' | 'json' | 'audio' | 'image' | 'tree' | 'table';
  noteText?: string;
}

export interface WorkflowGraphNode {
  id: string;
  type: FlowNodeType;
  position: { x: number; y: number };
  data: WorkflowGraphNodeData;
}

export interface WorkflowGraphEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

export interface WorkflowGraph {
  schemaVersion: number;
  variables: Record<string, unknown>;
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
}

export interface WorkflowDefinitionDraft {
  definitionId: string;
  draftVersion: number;
  name: string;
  description: string;
  graph: WorkflowGraph | null;
  variables: Record<string, unknown>;
  schemaVersion: number;
  revision: number;
  metadata?: Record<string, unknown>;
  status: 'draft';
  createdAt: string;
  updatedAt: string;
}

export interface FlowSummary {
  nodeCount: number;
  edgeCount: number;
  scenarioIds: string[];
  profileNames: string[];
  variableNames: string[];
}

export interface FlowLibraryItem extends WorkflowDefinitionDraft {
  isDefault: boolean;
  channelTag: string;
  summary: FlowSummary;
  publishedVersions: number[];
}

export interface FlowLibraryExportResult {
  canceled: boolean;
  filePath: string | null;
  stats?: {
    flowCount: number;
    scenarioCount: number;
    profileCount: number;
  };
  warnings?: string[];
}

export interface FlowLibraryImportSummary {
  flowsCreated: number;
  flowsUpdated: number;
  flowsSkipped: number;
  scenariosCreated: number;
  scenariosReused: number;
  profilesCreated: number;
  profilesReused: number;
}

export interface FlowLibraryImportResult {
  canceled: boolean;
  filePath: string | null;
  importedFlows?: FlowLibraryItem[];
  summary?: FlowLibraryImportSummary;
  remappedScenarios?: Array<{
    sourceId: string | null;
    targetId: string | null;
    title: string;
    action: 'created' | 'reused';
  }>;
  remappedProfiles?: Array<{
    sourceName: string;
    targetName: string;
    action: 'created' | 'reused';
  }>;
  warnings?: string[];
}

export interface ProjectWorkflowState {
  flowId: string;
  projectId: string;
  name: string;
  sortOrder?: number;
  sourceDefinitionId: string | null;
  sourceDefinitionVersion: number | null;
  graph: WorkflowGraph;
  variables: Record<string, unknown>;
  schemaVersion: number;
  revision: number;
  metadata: Record<string, unknown>;
  latestRunStatus?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowQueueItem {
  queueId: string;
  projectId: string;
  projectDirectory: string;
  flowId: string;
  flowName: string;
  status: 'queued' | 'paused' | 'dispatched' | 'cancelled' | 'skipped' | string;
  position: number;
  pauseReason: string | null;
  dispatchedInstanceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowQueueState {
  items: WorkflowQueueItem[];
  isPaused: boolean;
  pauseReason: string | null;
}

export interface WorkflowForEachIterationItem {
  index: number;
  status: 'pending' | 'running' | 'completed' | 'failed' | string;
  retryCount: number;
  inputPreview?: unknown;
  textPreview?: string;
  fullText?: string;
  outputPreview?: unknown;
  asset?: {
    kind?: string;
    path?: string;
    relativePath?: string;
    fileName?: string;
    width?: number | null;
    height?: number | null;
    version?: number | null;
    duration?: number | null;
    durationFormatted?: string;
    sizeFormatted?: string;
  } | null;
  audioPath?: string | null;
  duration?: number | null;
  speakerMap?: {
    speaker1?: { originalName?: string; voice?: string };
    speaker2?: { originalName?: string; voice?: string };
  } | null;
  error?: { message?: string; code?: string } | null;
  updatedAt?: string;
}

export interface WorkflowActivityState {
  instanceId: string;
  activityId: string;
  executionId: string;
  type: string | null;
  name: string;
  taskType: string | null;
  status: 'running' | 'completed' | 'failed' | 'waiting' | 'cancelled' | string;
  progress: {
    completed?: number;
    total?: number;
    message?: string;
    status?: string;
  } | null;
  output: Record<string, unknown> | null;
  error: { message?: string; code?: string } | null;
  metadata: {
    inputPreview?: unknown;
    reviewData?: unknown;
    iterations?: WorkflowForEachIterationItem[];
    [key: string]: unknown;
  };
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: string;
}

export interface WorkflowImageReviewRevision {
  id: string;
  isOriginal?: boolean;
  prompt?: string | null;
  model?: string | null;
  aspectRatio?: string | null;
  mode?: string | null;
  attachedReference?: boolean;
  sourceRelativePath?: string | null;
  targetSlotRelativePath?: string | null;
  conversationId?: string | null;
  conversationUrl?: string | null;
  asset: Record<string, unknown> & {
    relativePath: string;
    fileName?: string;
    kind?: string;
    width?: number | null;
    height?: number | null;
    sizeBytes?: number | null;
    version?: number | null;
    mode?: string | null;
    model?: string | null;
    aspectRatio?: string | null;
    revisedPrompt?: string | null;
    conversationId?: string | null;
    conversationUrl?: string | null;
  };
  createdAt?: string;
}

export interface WorkflowWaitingTask {
  instanceId: string;
  activityId: string;
  executionId: string;
  type: string;
  name: string;
  state: string | null;
  metadata: {
    title?: string;
    instructions?: string;
    allowEdit?: boolean;
    data?: unknown;
    conversationKey?: string | null;
    conversationUid?: string | null;
    conversationId?: string | null;
    conversationUrl?: string | null;
    selectedImageRelativePath?: string | null;
    imageRevisions?: WorkflowImageReviewRevision[];
    hasConversation?: boolean;
  };
}

export type ConversationKind = 'standard' | 'batch' | 'manual';
export type ConversationStatus = 'active' | 'expired' | 'archived';
export type ConversationMessageRole = 'user' | 'assistant' | 'system';
export type ConversationMessageSourceType =
  | 'scenario-step'
  | 'send-prompt'
  | 'human-review-chat'
  | 'manual-chat'
  | 'context-recovery';

export interface ProjectConversation {
  conversationUid: string;
  projectId: string;
  title: string;
  kind: ConversationKind;
  isPrimary: boolean;
  gatewayConversationKey: string | null;
  gatewayConversationId: string | null;
  model: string | null;
  reasoning: GatewayReasoningLevel | string | null;
  sourceMetadata: Record<string, unknown>;
  status: ConversationStatus;
  revision: number;
  messageCount?: number;
  isBusy?: boolean;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string | null;
}

export interface ConversationMessage {
  messageId: string;
  conversationUid: string;
  projectId: string;
  role: ConversationMessageRole;
  content: string;
  model: string | null;
  reasoning: GatewayReasoningLevel | string | null;
  sourceType: ConversationMessageSourceType | string;
  metadata: Record<string, unknown>;
  latestRunStatus?: string | null;
  createdAt: string;
}

export interface ConversationDetail {
  conversation: ProjectConversation;
  messages: ConversationMessage[];
  userMessage?: ConversationMessage | null;
  assistantMessage?: ConversationMessage | null;
}

export interface WorkflowDisplayOutput {
  nodeId: string;
  label: string;
  format: string;
  data: unknown;
  updatedAt: string;
}

export interface WorkflowRuntimeState {
  instance: {
    instanceId: string;
    projectContext: {
      projectId: string;
      projectDirectory: string | null;
    };
    projectFlowId?: string | null;
    definitionId: string | null;
    definitionVersion: number | null;
    status: 'created' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | string;
    startedAt: string;
    endedAt: string | null;
    updatedAt: string;
    error: { message?: string; code?: string } | null;
  };
  nodeStates: WorkflowActivityState[];
  waitingTasks: WorkflowWaitingTask[];
  userActions: Array<Record<string, unknown>>;
  displayOutputs: Record<string, WorkflowDisplayOutput>;
  retryBaselineCounts?: Record<string, number>;
}

export interface DomainEventEnvelope {
  eventId: string;
  sequence: number;
  type: string;
  projectId: string | null;
  entityId: string | null;
  revision: number | null;
  origin: string;
  actorId: string;
  occurredAt: string;
  payload?: Record<string, unknown>;
}

export interface ProjectData {
  schemaVersion: number;
  id: string;
  name: string;
  channel?: string;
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
  settings: {
    textProvider?: string;
    textModel?: string;
    textReasoning?: GatewayReasoningLevel;
    [key: string]: unknown;
  };
}

export interface RecentProject {
  id: string;
  name: string;
  channel?: string;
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
  clonedFlowsCount?: number;
}

export interface CloneProjectParams {
  sourceProjectId?: string;
  sourceProjectFile?: string;
  name: string;
  channel?: string;
  parentDirectory?: string;
  copyFiles?: boolean;
  keepStartValues?: boolean;
  openImmediately?: boolean;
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

export interface ProjectTextFileSummary {
  name: string;
  relativePath: string;
  extension: string;
  size: number;
  modifiedAt: string;
}

export type ProjectImageFileSummary = ProjectTextFileSummary;

export interface ProjectTextFile extends ProjectFileInfo {
  previewKind: 'text';
  content: string;
}

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error';

export type NotificationChannel = 'in-app' | 'os' | 'telegram' | 'webhook';

export interface NotificationActionTarget {
  projectId?: string | null;
  surface?:
    | 'workflow'
    | 'conversations'
    | 'flows'
    | 'scenarios'
    | 'speech-profiles'
    | 'project-files'
    | 'settings';
  section?: 'updater' | 'notifications' | 'gateway' | null;
  instanceId?: string | null;
  nodeId?: string | null;
  conversationUid?: string | null;
}

export interface NotificationChannelDeliveryResult {
  status: 'sent' | 'skipped' | 'failed';
  reason?: string;
  error?: string;
  statusCode?: number;
  durationMs?: number;
  showToast?: boolean;
}

export interface NotificationRecord {
  id: string;
  category: string;
  eventType: string | null;
  level: NotificationLevel;
  title: string;
  message: string;
  projectId: string | null;
  source: string;
  dedupeKey: string | null;
  actionTarget: NotificationActionTarget | null;
  channelsRequested: NotificationChannel[];
  deliveryResults: Partial<Record<NotificationChannel, NotificationChannelDeliveryResult>>;
  metadata: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListResult {
  items: NotificationRecord[];
  unreadCount: number;
  total: number;
}

export interface NotificationRuleConfig {
  enabled: boolean;
  channels: NotificationChannel[];
}

export interface NotificationSettings {
  enabled: boolean;
  doNotDisturb: boolean;
  dedupeWindowMs: number;
  secureStorageAvailable: boolean;
  os: {
    enabled: boolean;
    soundEnabled: boolean;
    onlyWhenUnfocused: boolean;
    dockBadgeEnabled: boolean;
  };
  inApp: {
    enabled: boolean;
    showToast: boolean;
  };
  telegram: {
    enabled: boolean;
    interactiveEnabled: boolean;
    liveTimelineEnabled: boolean;
    hasBotToken: boolean;
    botTokenMasked: string;
    chatId: string;
    parseMode: 'HTML' | 'MarkdownV2';
  };
  webhook: {
    enabled: boolean;
    url: string;
    method: 'POST';
    timeoutMs: number;
    hasHeaders: boolean;
    headerKeys: string[];
    headersMasked: Record<string, string>;
  };
  rules: Record<string, NotificationRuleConfig>;
}

export interface NotificationSettingsPatch {
  enabled?: boolean;
  doNotDisturb?: boolean;
  dedupeWindowMs?: number;
  os?: Partial<NotificationSettings['os']>;
  inApp?: Partial<NotificationSettings['inApp']>;
  telegram?: {
    enabled?: boolean;
    interactiveEnabled?: boolean;
    liveTimelineEnabled?: boolean;
    botToken?: string;
    clearBotToken?: boolean;
    chatId?: string;
    parseMode?: 'HTML' | 'MarkdownV2';
  };
  webhook?: {
    enabled?: boolean;
    url?: string;
    timeoutMs?: number;
    headers?: Record<string, string>;
    clearHeaders?: boolean;
  };
  rules?: Record<string, Partial<NotificationRuleConfig>>;
}

export interface NotificationTestResult {
  ok: boolean;
  channel: NotificationChannel;
  status?: 'sent' | 'skipped' | 'failed';
  statusCode?: number;
  durationMs?: number;
  reason?: string;
  error?: string;
}

export interface TelegramPollingStatus {
  state: 'listening' | 'stopped' | 'error';
  lastPollAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export type AppUpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface AppUpdaterReleaseInfo {
  version: string;
  tagName: string;
  name: string;
  notes: string;
  publishedAt: string | null;
  htmlUrl: string | null;
  prerelease: boolean;
  asset: {
    name: string;
    size: number;
    downloadUrl: string;
    browserDownloadUrl: string | null;
  };
}

export interface AppUpdaterProgress {
  percent: number;
  bytesDownloaded: number;
  totalBytes: number;
  speedBytesPerSec: number;
}

export interface AppUpdaterState {
  status: AppUpdaterStatus;
  currentVersion: string;
  platform: string;
  arch: string;
  isPackaged: boolean;
  availableRelease: AppUpdaterReleaseInfo | null;
  progress: AppUpdaterProgress | null;
  downloadedFilePath: string | null;
  verifiedSha256: string | null;
  error: string | null;
  lastCheckedAt: string | null;
}

export interface AppUpdaterSettings {
  autoCheckOnStartup: boolean;
  includePrerelease: boolean;
  ignoredVersion: string | null;
  lastCheckedAt: string | null;
  hasGithubToken: boolean;
  githubTokenMasked: string;
  secureStorageAvailable: boolean;
}

export interface AppUpdaterSettingsPatch {
  autoCheckOnStartup?: boolean;
  includePrerelease?: boolean;
  ignoredVersion?: string | null;
  githubToken?: string;
  clearGithubToken?: boolean;
}

export interface AppUpdaterInstallResult {
  installed: boolean;
  mode: string;
  filePath?: string;
  targetAppPath?: string;
  message?: string;
}

export interface CapCutStorageSettings {
  draftsDirectory: string;
  configuredDirectory: string;
  defaultDirectory: string;
  isUsingDefault: boolean;
  directoryExists: boolean;
  platform: string;
}

export interface CapCutDirectoryDialogResult {
  canceled: boolean;
  settings: CapCutStorageSettings;
}

export interface CapCutDraftSummary {
  name: string;
  draftFileName: string;
  size: number;
  modifiedAt: string;
  modifiedAtMs: number;
}

export interface CapCutDraftListResult {
  draftsDirectory: string;
  directoryExists: boolean;
  drafts: CapCutDraftSummary[];
}

export interface PodcastStudioApi {
  // Project Hub & Settings
  createProject: (
    name: string,
    options?: {
      channel?: string;
      textProvider?: string;
      textModel?: string;
      textReasoning?: GatewayReasoningLevel;
    },
  ) => Promise<ProjectDialogResult>;
  cloneProject?: (
    params: CloneProjectParams,
  ) => Promise<ProjectDialogResult & { openImmediately?: boolean }>;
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
  updateProjectChannel: (params: {
    projectFile?: string;
    projectId?: string;
    channel: string;
  }) => Promise<{ project: RecentProject; recentProjects: RecentProject[] }>;
  renameProject: (params: {
    projectFile?: string;
    projectId?: string;
    name: string;
  }) => Promise<{
    project: RecentProject;
    recentProjects: RecentProject[];
    activeProject?: ProjectData | null;
  }>;
  removeMissingRecentProjects: () => Promise<RecentProject[]>;
  revealProject: (projectDirectory: string) => Promise<boolean>;

  // Project Files Sandbox
  listProjectFiles: (relativePath?: string) => Promise<ProjectFileNode[]>;
  listProjectTextFiles: () => Promise<ProjectTextFileSummary[]>;
  listProjectImageFiles?: () => Promise<ProjectImageFileSummary[]>;
  listProjectAudioFiles?: () => Promise<ProjectTextFileSummary[]>;
  getProjectFileInfo: (relativePath: string) => Promise<ProjectFileInfo>;
  readProjectTextFile: (relativePath: string) => Promise<ProjectTextFile>;
  writeProjectTextFile: (
    relativePath: string,
    content: string,
  ) => Promise<ProjectTextFile>;
  deleteProjectPaths?: (
    relativePaths: string[],
  ) => Promise<{ deleted: string[] }>;
  renameProjectPath?: (
    relativePath: string,
    newName: string,
  ) => Promise<{ oldRelativePath: string; newRelativePath: string }>;
  openProjectPath: (relativePath?: string) => Promise<boolean>;
  revealProjectPath: (relativePath?: string) => Promise<boolean>;
  chooseLocalFile?: (options?: {
    title?: string;
    kind?: LocalFilePickerKind;
    defaultPath?: string;
  }) => Promise<{ canceled: boolean; filePath: string | null }>;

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

  // Speech Profiles
  listSpeechProfiles: () => Promise<SpeechProfilesData>;
  getSpeechVoicePresets: () => Promise<string[]>;
  saveSpeechProfile: (params: {
    name: string;
    originalName?: string | null;
    profile: SpeechProfile;
    setAsActive?: boolean;
  }) => Promise<SpeechProfileMutationResult>;
  deleteSpeechProfile: (params: { name: string }) => Promise<SpeechProfileMutationResult>;
  setActiveSpeechProfile: (params: { name: string }) => Promise<SpeechProfileMutationResult>;
  onSpeechProfilesChanged: (callback: (event: unknown) => void) => () => void;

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
  getMcpConfigInfo?: () => Promise<{
    serverName: string;
    serverScriptPath: string;
    exists: boolean;
    configSnippet: string;
  }>;

  // CapCut Drafts
  getCapCutSettings: () => Promise<CapCutStorageSettings>;
  chooseCapCutDraftsDirectory: () => Promise<CapCutDirectoryDialogResult>;
  saveCapCutSettings: (settings: {
    draftsDirectory?: string;
  }) => Promise<CapCutStorageSettings>;
  listCapCutDrafts: () => Promise<CapCutDraftListResult>;

  // SRT Validate & Quick Fix
  validateSrt?: (params: {
    srt?: string;
    filePath?: string | null;
    fromFile?: boolean;
    refSrt?: string;
    checkIntegrity?: boolean;
    instanceId?: string;
    activityId?: string;
    executionId?: string;
    label?: string;
  }) => Promise<SrtValidateResponse>;
  applySrtFix?: (params: {
    srt?: string;
    filePath?: string | null;
    saveToFilePath?: string | null;
    fromFile?: boolean;
    saveOnly?: boolean;
    refSrt?: string;
    blockId?: string | null;
    checkIntegrity?: boolean;
    instanceId?: string;
    activityId?: string;
    executionId?: string;
    label?: string;
  }) => Promise<SrtApplyFixResponse>;

  // Task Executor Registry
  listTaskExecutorTypes: () => Promise<string[]>;

  // Graph Workflow Service
  getFlowNodeSpecs: () => Promise<Record<FlowNodeType, FlowNodeSpec>>;
  getDefaultFlowTemplate: () => Promise<WorkflowGraph>;
  listWorkflowDefinitions: () => Promise<{
    drafts: WorkflowDefinitionDraft[];
    published: Array<Record<string, unknown>>;
    libraryFlows?: FlowLibraryItem[];
  }>;
  getWorkflowDraft: (params?: {
    definitionId?: string;
    draftVersion?: number;
  }) => Promise<WorkflowDefinitionDraft | null>;
  saveWorkflowDraft: (params: {
    definitionId?: string;
    draftVersion?: number;
    name?: string;
    description?: string;
    graph: WorkflowGraph;
    expectedRevision?: number | null;
  }) => Promise<WorkflowDefinitionDraft>;
  publishWorkflowDefinition: (params: {
    definitionId: string;
    draftVersion?: number;
  }) => Promise<Record<string, unknown>>;
  listProjectFlows: (projectId?: string) => Promise<ProjectWorkflowState[]>;
  getProjectFlow: (
    projectIdOrParams?: string | { projectId?: string; flowId?: string | null },
  ) => Promise<ProjectWorkflowState | null>;
  createProjectFlow: (params: {
    projectId?: string;
    name?: string | null;
    definitionId?: string | null;
    graph?: WorkflowGraph | null;
    resetInputValues?: boolean;
  }) => Promise<ProjectWorkflowState>;
  renameProjectFlow: (params: {
    projectId?: string;
    flowId: string;
    name: string;
  }) => Promise<ProjectWorkflowState>;
  duplicateProjectFlow: (params: {
    projectId?: string;
    flowId: string;
    newName?: string | null;
  }) => Promise<ProjectWorkflowState>;
  deleteProjectFlow: (params: {
    projectId?: string;
    flowId: string;
  }) => Promise<{ deletedFlowId: string; projectId: string }>;
  reorderProjectFlows: (params: {
    projectId?: string;
    flowIds: string[];
  }) => Promise<ProjectWorkflowState[]>;
  saveProjectFlow: (params: {
    projectId?: string;
    flowId?: string | null;
    name?: string;
    graph: WorkflowGraph;
    expectedRevision?: number | null;
    sourceDefinitionId?: string | null;
    metadata?: Record<string, unknown>;
  }) => Promise<ProjectWorkflowState>;
  applyLibraryFlowToProject: (params: {
    projectId?: string;
    flowId?: string | null;
    definitionId: string;
    resetInputValues?: boolean;
    preserveProjectInputs?: boolean;
    createNewTab?: boolean;
  }) => Promise<ProjectWorkflowState>;
  resetProjectFlowToDefault: (params?: {
    projectId?: string;
    flowId?: string | null;
  }) => Promise<ProjectWorkflowState>;
  createLibraryFlow: (params: {
    name: string;
    description?: string;
    channelTag?: string;
    graph?: WorkflowGraph | null;
    resetInputValues?: boolean;
  }) => Promise<FlowLibraryItem>;
  updateLibraryFlow: (params: {
    definitionId: string;
    name?: string | null;
    description?: string | null;
    channelTag?: string | null;
    graph?: WorkflowGraph | null;
    resetInputValues?: boolean;
    expectedRevision?: number | null;
  }) => Promise<FlowLibraryItem>;
  duplicateLibraryFlow: (params: {
    definitionId: string;
    newName?: string | null;
  }) => Promise<FlowLibraryItem>;
  deleteLibraryFlow: (params: {
    definitionId: string;
  }) => Promise<{ deletedDefinitionId: string }>;
  saveProjectFlowToLibrary: (params: {
    projectId?: string;
    flowId?: string | null;
    name: string;
    description?: string;
    channelTag?: string;
    graph?: WorkflowGraph | null;
    resetInputValues?: boolean;
    linkProject?: boolean;
  }) => Promise<FlowLibraryItem>;
  updateLibraryFlowFromProject: (params: {
    projectId?: string;
    flowId?: string | null;
    definitionId: string;
    graph?: WorkflowGraph | null;
    resetInputValues?: boolean;
  }) => Promise<FlowLibraryItem>;
  exportLibraryFlows: (params?: {
    definitionIds?: string[] | null;
    includeDependencies?: boolean;
    resetInputValues?: boolean;
  }) => Promise<FlowLibraryExportResult>;
  importLibraryFlows: (params?: {
    conflictStrategy?: 'rename' | 'skip' | 'overwrite';
    importDependencies?: boolean;
  }) => Promise<FlowLibraryImportResult>;
  startWorkflow: (params: {
    flowId?: string | null;
    graph?: WorkflowGraph | null;
    definitionId?: string | null;
    definitionVersion?: number | null;
    inputVariables?: Record<string, unknown>;
  }) => Promise<WorkflowRuntimeState>;
  cancelWorkflow: (instanceId: string) => Promise<WorkflowRuntimeState | null>;
  getWorkflowQueue: (projectId?: string) => Promise<WorkflowQueueState>;
  enqueueWorkflowFlow: (params: {
    flowId?: string | null;
  }) => Promise<{
    item: WorkflowQueueItem;
    queue: WorkflowQueueState;
    dispatched: WorkflowRuntimeState | null;
  }>;
  removeWorkflowQueueItem: (params: {
    projectId?: string;
    queueId: string;
  }) => Promise<WorkflowQueueState>;
  clearWorkflowQueue: (projectId?: string) => Promise<WorkflowQueueState>;
  resumeWorkflowQueue: (params?: {
    projectId?: string;
  }) => Promise<WorkflowQueueState>;
  reorderWorkflowQueue: (params: {
    projectId?: string;
    queueIds: string[];
  }) => Promise<WorkflowQueueState>;
  getWorkflowState: (instanceId: string) => Promise<WorkflowRuntimeState | null>;
  getLatestProjectWorkflowState: (
    projectIdOrParams?: string | { projectId?: string; flowId?: string | null },
  ) => Promise<WorkflowRuntimeState | null>;
  completeWorkflowUserTask: (params: {
    instanceId: string;
    nodeId?: string;
    decision: 'approve' | 'reject';
    feedback?: string;
    editedData?: unknown;
  }) => Promise<WorkflowRuntimeState | null>;
  refineWorkflowReviewImage?: (params: {
    instanceId: string;
    nodeId?: string;
    prompt: string;
    model?: string;
    aspectRatio?: string;
    targetRelativePath?: string;
    attachReferenceImage?: boolean;
  }) => Promise<WorkflowRuntimeState | null>;
  selectWorkflowReviewImage?: (params: {
    instanceId: string;
    nodeId?: string;
    relativePath: string;
  }) => Promise<WorkflowRuntimeState | null>;
  retryWorkflowIteration: (params: {
    instanceId: string;
    forEachNodeId: string;
    itemIndex?: number;
    itemIndices?: number[];
    awaitCompletion?: boolean;
  }) => Promise<WorkflowRuntimeState | null>;
  retryWorkflowNode?: (params: {
    instanceId: string;
    nodeId: string;
    updatedGraph?: WorkflowGraph | null;
    awaitCompletion?: boolean;
  }) => Promise<WorkflowRuntimeState | null>;
  onDomainEvent: (callback: (event: DomainEventEnvelope) => void) => () => void;

  // Project Conversations
  listConversations?: (params?: {
    projectId?: string;
    includeBatch?: boolean;
    search?: string;
  }) => Promise<ProjectConversation[]>;
  getConversation?: (params: {
    projectId?: string;
    conversationUid?: string | null;
    gatewayConversationKey?: string | null;
  }) => Promise<ConversationDetail | null>;
  listConversationMessagesByInstance?: (params: {
    projectId?: string;
    instanceId: string;
    runIds?: string[];
  }) => Promise<{
    conversations: ProjectConversation[];
    messages: ConversationMessage[];
  }>;
  createConversation?: (params?: {
    projectId?: string;
    title?: string;
    setPrimary?: boolean;
    kind?: ConversationKind;
    model?: string;
    reasoning?: string;
  }) => Promise<ProjectConversation>;
  setPrimaryConversation?: (params: {
    projectId?: string;
    conversationUid: string;
    expectedRevision?: number | null;
  }) => Promise<ProjectConversation>;
  renameConversation?: (params: {
    projectId?: string;
    conversationUid: string;
    title: string;
    expectedRevision?: number | null;
  }) => Promise<ProjectConversation>;
  deleteConversation?: (params: {
    projectId?: string;
    conversationUid: string;
  }) => Promise<{ deletedConversationUid: string; wasPrimary: boolean }>;
  sendConversationMessage?: (params: {
    projectId?: string;
    conversationUid?: string | null;
    gatewayConversationKey?: string | null;
    prompt: string;
    model?: string;
    reasoning?: string;
    sourceType?: ConversationMessageSourceType | string;
    instanceId?: string | null;
    nodeId?: string | null;
    idempotencyKey?: string | null;
  }) => Promise<ConversationDetail>;
  cancelConversationMessage?: (params: {
    projectId?: string;
    conversationUid: string;
  }) => Promise<{ cancelled: boolean }>;
  recoverConversationContext?: (params: {
    projectId?: string;
    conversationUid: string;
    contextText?: string;
    followUpPrompt?: string;
    model?: string;
    reasoning?: string;
    sourceType?: ConversationMessageSourceType | string;
    instanceId?: string | null;
    nodeId?: string | null;
  }) => Promise<ConversationDetail>;

  // Notifications
  listNotifications?: (params?: {
    unreadOnly?: boolean;
    projectId?: string | null;
    category?: string | null;
    limit?: number;
    offset?: number;
  }) => Promise<NotificationListResult>;
  sendNotification?: (params: {
    title: string;
    message?: string;
    level?: NotificationLevel;
    category?: string;
    channels?: NotificationChannel[];
    projectId?: string | null;
    dedupeKey?: string;
    actionTarget?: NotificationActionTarget;
  }) => Promise<Record<string, unknown>>;
  markNotificationRead?: (notificationId: string) => Promise<{
    notification: NotificationRecord | null;
    unreadCount: number;
  }>;
  markAllNotificationsRead?: (params?: { projectId?: string | null }) => Promise<{
    readAt: string;
    unreadCount: number;
  }>;
  deleteNotification?: (notificationId: string) => Promise<{
    deleted: boolean;
    unreadCount: number;
  }>;
  clearNotifications?: (params?: { onlyRead?: boolean }) => Promise<{
    unreadCount: number;
  }>;
  getNotificationSettings?: () => Promise<NotificationSettings>;
  saveNotificationSettings?: (
    patch: NotificationSettingsPatch,
  ) => Promise<NotificationSettings>;
  setNotificationDnd?: (enabled: boolean) => Promise<NotificationSettings>;
  testNotificationChannel?: (params: {
    channel: NotificationChannel;
    overrideConfig?: Record<string, unknown> | null;
  }) => Promise<NotificationTestResult>;
  getTelegramPollingStatus?: () => Promise<TelegramPollingStatus>;
  onNotificationNavigate?: (
    callback: (target: NotificationActionTarget | null) => void,
  ) => () => void;

  // App Updater
  getUpdaterState?: () => Promise<AppUpdaterState>;
  checkForUpdates?: (params?: { manual?: boolean }) => Promise<AppUpdaterState>;
  downloadUpdate?: () => Promise<AppUpdaterState>;
  cancelUpdateDownload?: () => Promise<{ cancelled: boolean }>;
  installUpdateAndRestart?: () => Promise<AppUpdaterInstallResult>;
  openUpdateFolder?: () => Promise<{ opened: boolean; filePath: string | null }>;
  ignoreUpdateVersion?: () => Promise<AppUpdaterState>;
  getUpdaterSettings?: () => Promise<AppUpdaterSettings>;
  saveUpdaterSettings?: (
    patch: AppUpdaterSettingsPatch,
  ) => Promise<AppUpdaterSettings>;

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
