'use strict';

const crypto = require('node:crypto');
const {
  FLOW_NODE_TYPES,
  createBlankFlowGraph,
  createDefaultPodcastFlowGraph,
  validateWorkflowGraph,
} = require('./workflow-graph/graph-schema.cjs');
const {
  FLOW_BUNDLE_FORMAT,
  FLOW_BUNDLE_FORMAT_VERSION,
  buildSuggestedBundleFileName,
  sanitizeScenarioForBundle,
  sanitizeSpeechProfileForBundle,
  computeScenarioContentSignature,
  computeSpeechProfileSignature,
  collectBundlePortabilityWarnings,
  parseAndValidateBundleInput,
  pickUniqueName,
  remapGraphDependencies,
} = require('./workflow-library-bundle.cjs');
const {
  normalizeSpeechProfile,
  SpeechDomainError,
} = require('./ai-studio-speech-domain.cjs');

const DEFAULT_FLOW_ID = 'default-podcast-flow';

const TRANSIENT_NODE_DATA_KEYS = new Set([
  'spec',
  'runtimeStatus',
  'runtimeMessage',
  'runtimeInputPreview',
  'runtimeOutput',
  'runtimeError',
  'runtimeSrtSummary',
  'scenarioTitle',
]);

function createServiceError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function stableJsonStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJsonStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const entries = keys
    .filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`);
  return `{${entries.join(',')}}`;
}

function deepCloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function sanitizeGraphForStorage(
  rawGraph,
  { resetInputValues = false, stripStaticConversationRefs = false } = {},
) {
  const cloned = deepCloneJson(rawGraph || {});

  if (Array.isArray(cloned.nodes)) {
    cloned.nodes = cloned.nodes.map((node) => {
      const nextData = { ...(node.data || {}) };
      for (const transientKey of TRANSIENT_NODE_DATA_KEYS) {
        delete nextData[transientKey];
      }

      if (stripStaticConversationRefs) {
        if (typeof nextData.conversationUrl === 'string') {
          delete nextData.conversationUrl;
        }
        if (
          typeof nextData.conversationKey === 'string' &&
          /^https?:\/\//i.test(nextData.conversationKey.trim())
        ) {
          delete nextData.conversationKey;
        }
        if (
          nextData.inputBindings &&
          typeof nextData.inputBindings === 'object' &&
          !Array.isArray(nextData.inputBindings)
        ) {
          const nextInputBindings = { ...nextData.inputBindings };
          if (nextInputBindings.conversationUrl?.mode === 'string') {
            delete nextInputBindings.conversationUrl;
          }
          if (
            nextInputBindings.conversationKey?.mode === 'string' &&
            /^https?:\/\//i.test(
              String(nextInputBindings.conversationKey.value || '').trim(),
            )
          ) {
            delete nextInputBindings.conversationKey;
          }
          nextData.inputBindings = nextInputBindings;
        }
      }

      if (resetInputValues && node.type === FLOW_NODE_TYPES.START) {
        if (
          nextData.variables &&
          typeof nextData.variables === 'object' &&
          !Array.isArray(nextData.variables)
        ) {
          const clearedVars = {};
          for (const key of Object.keys(nextData.variables)) {
            clearedVars[key] = '';
          }
          nextData.variables = clearedVars;
        }
      }

      return {
        ...node,
        data: nextData,
      };
    });
  }

  if (
    resetInputValues &&
    cloned.variables &&
    typeof cloned.variables === 'object' &&
    !Array.isArray(cloned.variables)
  ) {
    const clearedTopVars = {};
    for (const key of Object.keys(cloned.variables)) {
      clearedTopVars[key] = '';
    }
    cloned.variables = clearedTopVars;
  }

  return cloned;
}

function extractFlowSummary(graph) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];
  const scenarioIds = [];
  const profileNames = [];
  const variableNames = Object.keys(graph?.variables || {});

  for (const node of nodes) {
    if (node.type === FLOW_NODE_TYPES.SCENARIO && node.data?.scenarioId) {
      const id = String(node.data.scenarioId).trim();
      if (id && !scenarioIds.includes(id)) scenarioIds.push(id);
    }
    if (node.type === FLOW_NODE_TYPES.TTS_CHUNK && node.data?.profileName) {
      const name = String(node.data.profileName).trim();
      if (name && !profileNames.includes(name)) profileNames.push(name);
    }
  }

  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    scenarioIds,
    profileNames,
    variableNames,
  };
}

function slugifyDefinitionId(name) {
  const ascii = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const suffix = crypto.randomBytes(3).toString('hex');
  return ascii ? `flow-${ascii}-${suffix}` : `flow-${suffix}`;
}

function createProjectFlowId() {
  return `pflow-${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Application Service trung tâm (Single Domain Authority) cho Flow Library,
 * Project Working Flow và Runtime Execution.
 * Cả Electron IPC lẫn MCP Bridge đều gọi trực tiếp qua service này.
 */
class WorkflowService {
  constructor({
    store,
    graphEngine,
    taskExecutorRegistry,
    scenarioLibraryService = null,
    speechProfileService = null,
    eventBus = null,
    logger = console,
  }) {
    if (!store || !graphEngine) {
      throw new Error('WorkflowService cần DurableExecutionStore và GraphWorkflowEngine.');
    }

    this.store = store;
    this.graphEngine = graphEngine;
    this.taskExecutorRegistry = taskExecutorRegistry;
    this.scenarioLibraryService = scenarioLibraryService;
    this.speechProfileService = speechProfileService;
    this.eventBus = eventBus;
    this.logger = logger;
    this.handledTerminalInstanceIds = new Set();

    if (this.eventBus?.subscribe) {
      this.eventBus.subscribe((event) => {
        if (
          event?.type === 'execution.completed' ||
          event?.type === 'execution.failed'
        ) {
          const projectId = String(event?.projectId || '').trim();
          if (!projectId) return;
          const db = this.store?.database;
          if (!db || !db.database || db.closed) return;
          try {
            if (this.store.listWorkflowQueue(projectId).length === 0) return;
          } catch {
            return;
          }
          setImmediate(() => {
            void this.#handleTerminalEventForQueue(event);
          });
        }
      });
    }
  }

  #emitQueueChanged(projectId) {
    if (!projectId || !this.eventBus?.emit) return;
    this.eventBus.emit({
      type: 'workflow.queue.changed',
      projectId,
      entityId: projectId,
      origin: 'system',
      actorId: 'workflow-queue',
      payload: {
        projectId,
        queue: this.getWorkflowQueue(projectId),
      },
    });
  }

  async #handleTerminalEventForQueue(event) {
    const db = this.store?.database;
    if (!db || !db.database || db.closed) return;
    const projectId = String(event?.projectId || '').trim();
    const instanceId = String(
      event?.entityId || event?.payload?.instanceId || '',
    ).trim();
    if (!projectId || !instanceId) return;
    if (this.handledTerminalInstanceIds.has(instanceId)) return;
    this.handledTerminalInstanceIds.add(instanceId);
    if (this.handledTerminalInstanceIds.size > 200) {
      const oldest = this.handledTerminalInstanceIds.values().next().value;
      if (oldest) this.handledTerminalInstanceIds.delete(oldest);
    }

    try {
      const queueItems = this.store.listWorkflowQueue(projectId);
      if (queueItems.length === 0) return;

      if (event.type === 'execution.completed') {
        const hasPaused = queueItems.some((item) => item.status === 'paused');
        if (!hasPaused) {
          await this.#dispatchNextQueueItem(projectId);
        }
        return;
      }

      if (event.type === 'execution.failed') {
        const terminalStatus = event.payload?.status || 'failed';
        const pauseReason =
          terminalStatus === 'cancelled'
            ? 'Flow trước đã bị hủy. Chọn Chạy tiếp hoặc Xóa hàng đợi.'
            : 'Flow trước gặp lỗi. Chọn Chạy tiếp hoặc Xóa hàng đợi.';
        const changed = this.store.pauseWorkflowQueue(projectId, pauseReason);
        if (changed > 0) {
          this.#emitQueueChanged(projectId);
        }
      }
    } catch (error) {
      if (error?.code === 'DATABASE_NOT_OPEN') return;
      this.logger?.warn?.(
        `[WorkflowService] Lỗi xử lý hàng đợi sau kết thúc workflow: ${error?.message || error}`,
      );
    }
  }

  async #dispatchNextQueueItem(projectId) {
    if (!projectId) return null;
    const active = this.store.getActiveWorkflowInstanceByProject(projectId);
    if (active) return null;

    while (true) {
      const nextItem = this.store.getNextQueuedWorkflowItem(projectId);
      if (!nextItem) return null;

      const flow = this.store.getProjectWorkflow(projectId, nextItem.flowId);
      if (!flow) {
        this.store.markWorkflowQueueItemSkipped(
          nextItem.queueId,
          'Flow đã bị xóa trước khi đến lượt.',
        );
        this.#emitQueueChanged(projectId);
        continue;
      }

      try {
        const started = await this.startWorkflow(
          {
            projectContext: {
              projectId,
              projectDirectory: nextItem.projectDirectory,
            },
            flowId: nextItem.flowId,
          },
          { actor: 'workflow-queue', origin: 'system' },
        );
        this.store.markWorkflowQueueItemDispatched(
          nextItem.queueId,
          started?.instance?.instanceId || null,
        );
        this.#emitQueueChanged(projectId);
        return started;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.store.pauseWorkflowQueue(
          projectId,
          `Không thể tự kích hoạt "${flow.name}": ${msg}`,
        );
        this.#emitQueueChanged(projectId);
        return null;
      }
    }
  }

  #validateGraphOrThrow(graph) {
    const validation = validateWorkflowGraph(graph, {
      taskExecutorRegistry: this.taskExecutorRegistry,
    });
    if (!validation.valid) {
      throw createServiceError(
        'VALIDATION_ERROR',
        `Workflow Graph không hợp lệ: ${validation.errors.join('; ')}`,
      );
    }
    return validation.graph;
  }

  #enrichLibraryDraft(draft, publishedList = []) {
    const summary = extractFlowSummary(draft.graph);
    const versions = publishedList
      .filter((pub) => pub.definitionId === draft.definitionId)
      .map((pub) => pub.version);

    return {
      ...draft,
      isDefault:
        draft.definitionId === DEFAULT_FLOW_ID || Boolean(draft.metadata?.isDefault),
      channelTag: String(draft.metadata?.channelTag || ''),
      summary,
      publishedVersions: versions,
    };
  }

  ensureDefaultFlowDraft() {
    const drafts = this.store.listWorkflowDefinitionDrafts();
    const existingDefault = drafts.find(
      (d) => d.definitionId === DEFAULT_FLOW_ID,
    );
    if (existingDefault?.graph) {
      const check = validateWorkflowGraph(existingDefault.graph, {
        taskExecutorRegistry: this.taskExecutorRegistry,
      });
      if (check.valid) {
        return existingDefault;
      }
    }

    const defaultGraph = createDefaultPodcastFlowGraph();
    return this.store.saveWorkflowDefinitionDraft({
      definitionId: DEFAULT_FLOW_ID,
      draftVersion: 1,
      name: '3-Step Podcast Flow',
      description:
        'Chạy kịch bản → Chia chunks → Gom kết quả (Collect) → Hiển thị (Display).',
      graph: defaultGraph,
      variables: defaultGraph.variables,
      schemaVersion: defaultGraph.schemaVersion,
      metadata: {
        isDefault: true,
      },
    });
  }

  listDefinitions() {
    this.ensureDefaultFlowDraft();
    const drafts = this.store.listWorkflowDefinitionDrafts();
    const published = this.store.listWorkflowDefinitions();
    const libraryFlows = drafts.map((draft) =>
      this.#enrichLibraryDraft(draft, published),
    );
    return {
      drafts,
      published,
      libraryFlows,
    };
  }

  getDraft(definitionId = DEFAULT_FLOW_ID, draftVersion = 1) {
    this.ensureDefaultFlowDraft();
    return this.store.getWorkflowDefinitionDraft(definitionId, draftVersion);
  }

  saveDraft(
    {
      definitionId = DEFAULT_FLOW_ID,
      draftVersion = 1,
      name = 'Podcast Flow',
      description = '',
      graph,
      expectedRevision = null,
      metadata = {},
    },
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const sanitized = sanitizeGraphForStorage(graph);
    const validatedGraph = this.#validateGraphOrThrow(sanitized);

    const existing = this.store.getWorkflowDefinitionDraft(
      definitionId,
      draftVersion,
    );
    if (
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      existing &&
      Number(existing.revision) !== Number(expectedRevision)
    ) {
      throw createServiceError(
        'CONFLICT',
        `Xung đột phiên bản draft (expected=${expectedRevision}, actual=${existing.revision}).`,
      );
    }

    const saved = this.store.saveWorkflowDefinitionDraft({
      definitionId,
      draftVersion,
      name: String(name || existing?.name || 'Podcast Flow').trim(),
      description: String(description ?? existing?.description ?? ''),
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: (existing?.revision || 0) + 1,
      metadata: {
        ...(existing?.metadata || {}),
        ...(metadata || {}),
      },
      basePublishedVersion: existing?.basePublishedVersion ?? null,
    });

    this.eventBus?.emit?.({
      type: 'workflow.definition.updated',
      entityId: definitionId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        definitionId,
        draftVersion,
        revision: saved.revision,
      },
    });

    return saved;
  }

  publishDefinition(
    { definitionId, draftVersion = 1 },
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const draft = this.store.getWorkflowDefinitionDraft(definitionId, draftVersion);
    if (!draft || !draft.graph) {
      throw createServiceError('NOT_FOUND', `Không tìm thấy draft "${definitionId}".`);
    }

    const compileCheck = validateWorkflowGraph(draft.graph, {
      taskExecutorRegistry: this.taskExecutorRegistry,
      strictCompile: true,
    });
    if (!compileCheck.valid) {
      throw createServiceError(
        'VALIDATION_ERROR',
        `Workflow Graph chưa đủ cấu hình để Publish: ${compileCheck.errors.join('; ')}`,
      );
    }
    const validatedGraph = compileCheck.graph;
    const nextVersion = this.store.getNextWorkflowDefinitionVersion(definitionId);
    const published = this.store.createWorkflowDefinition({
      definitionId,
      version: nextVersion,
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: draft.revision,
      metadata: {
        ...(draft.metadata || {}),
        name: draft.name,
        description: draft.description,
      },
    });

    this.eventBus?.emit?.({
      type: 'workflow.published',
      entityId: definitionId,
      revision: nextVersion,
      origin,
      actorId: actor,
      payload: {
        definitionId,
        version: nextVersion,
      },
    });

    return published;
  }

  // =====================================================================
  // Flow Library Management (Global Reusable Channel Flows)
  // =====================================================================

  createLibraryFlow(
    {
      name,
      description = '',
      channelTag = '',
      graph = null,
      resetInputValues = false,
      metadata = {},
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const trimmedName = String(name || '').trim();
    if (!trimmedName) {
      throw createServiceError('VALIDATION_ERROR', 'Tên Flow mẫu không được để trống.');
    }

    const definitionId = slugifyDefinitionId(trimmedName);
    const baseGraph = graph || createBlankFlowGraph();
    const sanitized = sanitizeGraphForStorage(baseGraph, { resetInputValues });
    const validatedGraph = this.#validateGraphOrThrow(sanitized);

    const saved = this.store.saveWorkflowDefinitionDraft({
      definitionId,
      draftVersion: 1,
      name: trimmedName,
      description: String(description || ''),
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: 1,
      metadata: {
        ...(metadata || {}),
        channelTag: String(channelTag || '').trim(),
        isDefault: false,
      },
    });

    this.eventBus?.emit?.({
      type: 'workflow.library.changed',
      entityId: definitionId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: { action: 'created', definitionId },
    });

    return this.#enrichLibraryDraft(saved, this.store.listWorkflowDefinitions());
  }

  updateLibraryFlow(
    {
      definitionId,
      name = null,
      description = null,
      channelTag = null,
      graph = null,
      resetInputValues = false,
      expectedRevision = null,
      metadata = {},
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!definitionId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu definitionId của Flow mẫu.');
    }
    this.ensureDefaultFlowDraft();
    const existing = this.store.getWorkflowDefinitionDraft(definitionId, 1);
    if (!existing) {
      throw createServiceError('NOT_FOUND', `Không tìm thấy Flow mẫu "${definitionId}".`);
    }

    if (
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      Number(existing.revision) !== Number(expectedRevision)
    ) {
      throw createServiceError(
        'CONFLICT',
        `Xung đột phiên bản Flow mẫu (expected=${expectedRevision}, actual=${existing.revision}).`,
      );
    }

    const nextName =
      name !== null && name !== undefined
        ? String(name).trim()
        : existing.name;
    if (!nextName) {
      throw createServiceError('VALIDATION_ERROR', 'Tên Flow mẫu không được để trống.');
    }

    const nextGraphRaw = graph
      ? sanitizeGraphForStorage(graph, { resetInputValues })
      : existing.graph || createDefaultPodcastFlowGraph();
    const validatedGraph = this.#validateGraphOrThrow(nextGraphRaw);

    const nextMetadata = {
      ...(existing.metadata || {}),
      ...(metadata || {}),
    };
    if (channelTag !== null && channelTag !== undefined) {
      nextMetadata.channelTag = String(channelTag).trim();
    }

    const saved = this.store.saveWorkflowDefinitionDraft({
      definitionId,
      draftVersion: 1,
      name: nextName,
      description:
        description !== null && description !== undefined
          ? String(description)
          : existing.description || '',
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: (existing.revision || 0) + 1,
      metadata: nextMetadata,
      basePublishedVersion: existing.basePublishedVersion ?? null,
    });

    this.eventBus?.emit?.({
      type: 'workflow.library.changed',
      entityId: definitionId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: { action: 'updated', definitionId },
    });

    return this.#enrichLibraryDraft(saved, this.store.listWorkflowDefinitions());
  }

  duplicateLibraryFlow(
    { definitionId, newName = null } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!definitionId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu definitionId cần nhân bản.');
    }
    this.ensureDefaultFlowDraft();
    const source = this.store.getWorkflowDefinitionDraft(definitionId, 1);
    if (!source || !source.graph) {
      throw createServiceError('NOT_FOUND', `Không tìm thấy Flow mẫu "${definitionId}".`);
    }

    const targetName = String(newName || `${source.name} (bản sao)`).trim();
    return this.createLibraryFlow(
      {
        name: targetName,
        description: source.description || '',
        channelTag: source.metadata?.channelTag || '',
        graph: source.graph,
        resetInputValues: false,
      },
      { actor, origin },
    );
  }

  deleteLibraryFlow(
    { definitionId } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!definitionId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu definitionId cần xoá.');
    }
    if (definitionId === DEFAULT_FLOW_ID) {
      throw createServiceError(
        'VALIDATION_ERROR',
        'Không thể xoá Flow mặc định 3 bước của hệ thống.',
      );
    }

    const existing = this.store.getWorkflowDefinitionDraft(definitionId, 1);
    if (!existing) {
      throw createServiceError('NOT_FOUND', `Không tìm thấy Flow mẫu "${definitionId}".`);
    }

    const instanceCount = this.store.countWorkflowInstancesByDefinition(definitionId);
    if (instanceCount > 0) {
      // Giữ lại bảng workflow_definitions cho lịch sử execution, chỉ xoá draft khỏi Flow Library
      this.store.setWorkflowArchived(definitionId, true);
      this.store.deleteWorkflowDefinitionDraft(definitionId, 1);
    } else {
      this.store.deleteWorkflowDefinition(definitionId);
    }

    this.eventBus?.emit?.({
      type: 'workflow.library.changed',
      entityId: definitionId,
      origin,
      actorId: actor,
      payload: { action: 'deleted', definitionId },
    });

    return { deletedDefinitionId: definitionId };
  }

  exportLibraryFlows({
    definitionIds = null,
    includeDependencies = true,
    resetInputValues = true,
    appVersion = null,
  } = {}) {
    this.ensureDefaultFlowDraft();
    const allDrafts = this.store.listWorkflowDefinitionDrafts();
    const draftById = new Map(allDrafts.map((draft) => [draft.definitionId, draft]));

    let targetDrafts = allDrafts;
    if (Array.isArray(definitionIds) && definitionIds.length > 0) {
      const seenIds = new Set();
      targetDrafts = [];
      for (const rawId of definitionIds) {
        const id = String(rawId || '').trim();
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        const found = draftById.get(id);
        if (!found) {
          throw createServiceError('NOT_FOUND', `Không tìm thấy Flow mẫu "${id}".`);
        }
        targetDrafts.push(found);
      }
    }

    if (targetDrafts.length === 0) {
      throw createServiceError('VALIDATION_ERROR', 'Không có Flow mẫu nào để xuất.');
    }

    const exportedFlows = [];
    const referencedScenarioIds = [];
    const referencedScenarioSet = new Set();
    const referencedProfileNames = [];
    const referencedProfileSet = new Set();

    for (const draft of targetDrafts) {
      const sanitizedGraph = sanitizeGraphForStorage(draft.graph, {
        resetInputValues: Boolean(resetInputValues),
      });
      const summary = extractFlowSummary(sanitizedGraph);

      for (const scenarioId of summary.scenarioIds) {
        if (!referencedScenarioSet.has(scenarioId)) {
          referencedScenarioSet.add(scenarioId);
          referencedScenarioIds.push(scenarioId);
        }
      }
      for (const profileName of summary.profileNames) {
        if (!referencedProfileSet.has(profileName)) {
          referencedProfileSet.add(profileName);
          referencedProfileNames.push(profileName);
        }
      }

      exportedFlows.push({
        sourceDefinitionId: draft.definitionId,
        name: String(draft.name || '').trim() || 'Flow mẫu',
        channelTag: String(draft.metadata?.channelTag || ''),
        description: String(draft.description || ''),
        graph: sanitizedGraph,
      });
    }

    const warnings = [];
    const scenarios = [];
    const speechProfiles = {};

    if (includeDependencies !== false) {
      if (referencedScenarioIds.length > 0) {
        if (!this.scenarioLibraryService?.getScenario) {
          warnings.push(
            'Chưa kết nối ScenarioLibraryService nên không thể đóng gói kèm kịch bản tham chiếu.',
          );
        } else {
          for (const scenarioId of referencedScenarioIds) {
            try {
              const scenario = this.scenarioLibraryService.getScenario(scenarioId);
              if (scenario?.archived) {
                warnings.push(
                  `Kịch bản "${scenario.title || scenarioId}" đã bị lưu trữ nên không được đóng gói vào bundle.`,
                );
                continue;
              }
              const cleanScenario = sanitizeScenarioForBundle(scenario);
              if (cleanScenario) {
                scenarios.push(cleanScenario);
              }
            } catch (_error) {
              warnings.push(
                `Không tìm thấy kịch bản "${scenarioId}" trên máy nguồn để đóng gói vào bundle.`,
              );
            }
          }
        }
      }

      if (referencedProfileNames.length > 0) {
        if (!this.speechProfileService?.getProfiles) {
          warnings.push(
            'Chưa kết nối SpeechProfileService nên không thể đóng gói kèm Speech Profile tham chiếu.',
          );
        } else {
          const allProfiles = this.speechProfileService.getProfiles()?.profiles || {};
          for (const profileName of referencedProfileNames) {
            const foundProfile = allProfiles[profileName];
            if (!foundProfile) {
              warnings.push(
                `Không tìm thấy Speech Profile "${profileName}" trên máy nguồn để đóng gói vào bundle.`,
              );
              continue;
            }
            const cleanProfile = sanitizeSpeechProfileForBundle(foundProfile);
            if (cleanProfile) {
              speechProfiles[profileName] = cleanProfile;
            }
          }
        }
      }
    }

    warnings.push(...collectBundlePortabilityWarnings(exportedFlows));

    const bundle = {
      format: FLOW_BUNDLE_FORMAT,
      formatVersion: FLOW_BUNDLE_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      appVersion: appVersion || null,
      flows: exportedFlows,
      dependencies: {
        scenarios,
        speechProfiles,
      },
    };

    return {
      bundle,
      stats: {
        flowCount: exportedFlows.length,
        scenarioCount: scenarios.length,
        profileCount: Object.keys(speechProfiles).length,
      },
      warnings,
      suggestedFileName: buildSuggestedBundleFileName(exportedFlows),
    };
  }

  async importLibraryFlows(
    {
      bundle,
      conflictStrategy = 'rename',
      importDependencies = true,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const allowedStrategies = new Set(['rename', 'skip', 'overwrite']);
    if (!allowedStrategies.has(conflictStrategy)) {
      throw createServiceError(
        'VALIDATION_ERROR',
        `Chiến lược xử lý trùng tên không hợp lệ: "${conflictStrategy}".`,
      );
    }

    // Bước 0: Fail-fast validate toàn bộ bundle, graph & Speech Profile trước khi ghi bất kỳ dependency nào
    const parsed = parseAndValidateBundleInput(bundle);
    const preparedFlows = parsed.flows.map((flowEntry) => {
      const sanitizedGraph = sanitizeGraphForStorage(flowEntry.graph, {
        resetInputValues: false,
      });
      const validatedGraph = this.#validateGraphOrThrow(sanitizedGraph);
      return {
        ...flowEntry,
        graph: validatedGraph,
      };
    });

    this.ensureDefaultFlowDraft();
    const existingDrafts = this.store.listWorkflowDefinitionDrafts();
    const existingDraftByLowerName = new Map();
    const existingFlowNamesLower = new Set();

    for (const draft of existingDrafts) {
      const lower = String(draft.name || '').trim().toLowerCase();
      if (!lower) continue;
      existingFlowNamesLower.add(lower);
      if (!existingDraftByLowerName.has(lower)) {
        existingDraftByLowerName.set(lower, draft);
      }
    }

    // Xác định trước các flow thực sự sẽ nhập (trừ flow bị skip) để không tạo dependency thừa
    const flowsToProcess = [];
    let flowsSkipped = 0;
    for (const flowEntry of preparedFlows) {
      const lowerName = flowEntry.name.trim().toLowerCase();
      const matchedDraft = existingDraftByLowerName.get(lowerName) || null;
      if (matchedDraft && conflictStrategy === 'skip') {
        flowsSkipped += 1;
        continue;
      }
      flowsToProcess.push(flowEntry);
    }

    const neededScenarioIds = new Set();
    const neededProfileNames = new Set();
    for (const flowEntry of flowsToProcess) {
      const summary = extractFlowSummary(flowEntry.graph);
      for (const scId of summary.scenarioIds) {
        neededScenarioIds.add(scId);
      }
      for (const pName of summary.profileNames) {
        neededProfileNames.add(pName);
      }
    }

    const bundledProfiles =
      importDependencies !== false && flowsToProcess.length > 0
        ? Object.entries(parsed.dependencies.speechProfiles || {}).filter(([name]) =>
            neededProfileNames.has(name),
          )
        : [];

    for (const [profileName, profileValue] of bundledProfiles) {
      try {
        normalizeSpeechProfile(profileValue);
      } catch (error) {
        if (error instanceof SpeechDomainError) {
          throw createServiceError(
            'VALIDATION_ERROR',
            `Speech Profile "${profileName}" trong bundle không hợp lệ: ${error.message}`,
          );
        }
        throw error;
      }
    }

    const warnings = [];
    const profileNameMap = new Map();
    const remappedProfiles = [];
    let profilesCreated = 0;
    let profilesReused = 0;

    // Bước 1: Import / Deduplicate Speech Profiles
    if (bundledProfiles.length > 0) {
      if (!this.speechProfileService) {
        warnings.push(
          'Chưa kết nối SpeechProfileService nên bỏ qua nhập Speech Profile từ bundle.',
        );
      } else {
        const existingProfiles =
          this.speechProfileService.getProfiles()?.profiles || {};
        const existingProfileNamesLower = new Set(
          Object.keys(existingProfiles)
            .map((key) => String(key || '').trim().toLowerCase())
            .filter(Boolean),
        );

        const existingBySignature = new Map();
        for (const [existingName, existingVal] of Object.entries(existingProfiles)) {
          const sig = computeSpeechProfileSignature(existingVal);
          if (sig && !existingBySignature.has(sig)) {
            existingBySignature.set(sig, existingName);
          }
        }

        for (const [origName, bundledProfile] of bundledProfiles) {
          const bundleSig = computeSpeechProfileSignature(bundledProfile);
          const existingMatch = existingProfiles[origName];
          if (
            existingMatch &&
            computeSpeechProfileSignature(existingMatch) === bundleSig
          ) {
            profileNameMap.set(origName, origName);
            profilesReused += 1;
            remappedProfiles.push({
              sourceName: origName,
              targetName: origName,
              action: 'reused',
            });
            continue;
          }

          const matchedByContent = existingBySignature.get(bundleSig);
          if (matchedByContent) {
            profileNameMap.set(origName, matchedByContent);
            profilesReused += 1;
            remappedProfiles.push({
              sourceName: origName,
              targetName: matchedByContent,
              action: 'reused',
            });
            continue;
          }

          if (!existingMatch) {
            this.speechProfileService.saveProfile(
              {
                name: origName,
                profile: bundledProfile,
                setAsActive: false,
              },
              { actor },
            );
            existingProfiles[origName] = bundledProfile;
            existingBySignature.set(bundleSig, origName);
            existingProfileNamesLower.add(origName.trim().toLowerCase());
            profileNameMap.set(origName, origName);
            profilesCreated += 1;
            remappedProfiles.push({
              sourceName: origName,
              targetName: origName,
              action: 'created',
            });
          } else {
            const targetName = pickUniqueName(
              origName,
              existingProfileNamesLower,
              'Imported',
            );
            this.speechProfileService.saveProfile(
              {
                name: targetName,
                profile: bundledProfile,
                setAsActive: false,
              },
              { actor },
            );
            existingProfiles[targetName] = bundledProfile;
            existingBySignature.set(bundleSig, targetName);
            profileNameMap.set(origName, targetName);
            profilesCreated += 1;
            remappedProfiles.push({
              sourceName: origName,
              targetName,
              action: 'created',
            });
          }
        }
      }
    }

    // Bước 2: Import / Deduplicate Scenarios + Remap scenarioId
    const scenarioIdMap = new Map();
    const remappedScenarios = [];
    let scenariosCreated = 0;
    let scenariosReused = 0;
    const bundledScenarios =
      importDependencies !== false && flowsToProcess.length > 0
        ? (parsed.dependencies.scenarios || []).filter((item) => {
            const scId = String(item?.id || '').trim();
            return scId && neededScenarioIds.has(scId);
          })
        : [];

    if (bundledScenarios.length > 0) {
      if (!this.scenarioLibraryService) {
        warnings.push(
          'Chưa kết nối ScenarioLibraryService nên bỏ qua nhập kịch bản từ bundle.',
        );
      } else {
        let existingScenarios = [];
        try {
          const listResult = await this.scenarioLibraryService.listScenarios();
          existingScenarios = Array.isArray(listResult?.scenarios)
            ? listResult.scenarios.filter((item) => item && !item.archived)
            : [];
        } catch (error) {
          warnings.push(
            `Không thể đọc danh sách kịch bản hiện có để đối chiếu trùng lặp: ${error.message}`,
          );
        }

        const existingById = new Map();
        const existingBySignature = new Map();
        const existingTitlesLower = new Set();

        for (const item of existingScenarios) {
          const id = String(item.id || '').trim();
          const title = String(item.title || item.name || '').trim();
          const sig = computeScenarioContentSignature(item);
          if (id) existingById.set(id, item);
          if (sig && !existingBySignature.has(sig)) existingBySignature.set(sig, item);
          if (title) existingTitlesLower.add(title.toLowerCase());
        }

        for (const bundledScenario of bundledScenarios) {
          const origId = String(bundledScenario.id || '').trim();
          const origTitle =
            String(bundledScenario.title || bundledScenario.name || origId || '').trim() ||
            'Imported Scenario';
          const sig = computeScenarioContentSignature(bundledScenario);

          const sameIdItem = origId ? existingById.get(origId) : null;
          if (
            sameIdItem &&
            computeScenarioContentSignature(sameIdItem) === sig
          ) {
            if (origId) scenarioIdMap.set(origId, sameIdItem.id);
            scenariosReused += 1;
            remappedScenarios.push({
              sourceId: origId || null,
              targetId: sameIdItem.id,
              title: sameIdItem.title || sameIdItem.name || origTitle,
              action: 'reused',
            });
            continue;
          }

          const sameContentItem = existingBySignature.get(sig);
          if (sameContentItem) {
            if (origId) scenarioIdMap.set(origId, sameContentItem.id);
            scenariosReused += 1;
            remappedScenarios.push({
              sourceId: origId || null,
              targetId: sameContentItem.id,
              title: sameContentItem.title || sameContentItem.name || origTitle,
              action: 'reused',
            });
            continue;
          }

          const targetTitle = pickUniqueName(
            origTitle,
            existingTitlesLower,
            'Imported',
          );
          const createPayload = {
            ...bundledScenario,
            title: targetTitle,
            name: targetTitle,
          };
          delete createPayload.id;

          const createdResult = await this.scenarioLibraryService.createScenario(
            createPayload,
            { actor },
          );
          const createdScenario = createdResult?.scenario;
          const resolvedId = String(createdScenario?.id || origId || '').trim();

          if (resolvedId) {
            if (origId) {
              scenarioIdMap.set(origId, resolvedId);
            }
            existingById.set(resolvedId, createdScenario || { ...createPayload, id: resolvedId });
            existingBySignature.set(
              sig,
              createdScenario || { ...createPayload, id: resolvedId },
            );
          }

          scenariosCreated += 1;
          remappedScenarios.push({
            sourceId: origId || null,
            targetId: resolvedId || null,
            title: targetTitle,
            action: 'created',
          });
        }
      }
    }

    // Bước 3: Remap dependencies vào Graph và lưu Library Flows
    const importedFlows = [];
    let flowsCreated = 0;
    let flowsUpdated = 0;
    const importedAt = new Date().toISOString();

    for (const flowEntry of flowsToProcess) {
      const remappedGraph = remapGraphDependencies(flowEntry.graph, {
        scenarioIdMap,
        profileNameMap,
      });
      const lowerName = flowEntry.name.trim().toLowerCase();
      const matchedDraft = existingDraftByLowerName.get(lowerName) || null;

      if (
        matchedDraft &&
        conflictStrategy === 'overwrite' &&
        matchedDraft.definitionId !== DEFAULT_FLOW_ID
      ) {
        const updated = this.updateLibraryFlow(
          {
            definitionId: matchedDraft.definitionId,
            name: matchedDraft.name,
            description: flowEntry.description,
            channelTag: flowEntry.channelTag,
            graph: remappedGraph,
            metadata: {
              ...(matchedDraft.metadata || {}),
              importedFromDefinitionId: flowEntry.sourceDefinitionId || null,
              importedAt,
            },
          },
          { actor, origin },
        );
        existingDraftByLowerName.set(lowerName, updated);
        importedFlows.push(updated);
        flowsUpdated += 1;
        continue;
      }

      const targetName = pickUniqueName(
        flowEntry.name,
        existingFlowNamesLower,
        'Imported',
      );
      const created = this.createLibraryFlow(
        {
          name: targetName,
          description: flowEntry.description,
          channelTag: flowEntry.channelTag,
          graph: remappedGraph,
          resetInputValues: false,
          metadata: {
            importedFromDefinitionId: flowEntry.sourceDefinitionId || null,
            importedAt,
          },
        },
        { actor, origin },
      );
      existingDraftByLowerName.set(targetName.trim().toLowerCase(), created);
      importedFlows.push(created);
      flowsCreated += 1;
    }

    warnings.push(...collectBundlePortabilityWarnings(importedFlows));

    return {
      importedFlows,
      summary: {
        flowsCreated,
        flowsUpdated,
        flowsSkipped,
        scenariosCreated,
        scenariosReused,
        profilesCreated,
        profilesReused,
      },
      remappedScenarios,
      remappedProfiles,
      warnings,
    };
  }

  // =====================================================================
  // Project Working Flows (Scoped per Project, hỗ trợ nhiều Flow / Project)
  // =====================================================================

  #ensureDefaultProjectFlow(projectId) {
    const existingList = this.store.listProjectWorkflows(projectId);
    if (existingList.length > 0) {
      return existingList[0];
    }

    // Tự động khởi tạo bản làm việc trống (chỉ có block Start) cho project mới;
    // vẫn đảm bảo mẫu 3 bước mặc định có sẵn trong Flow Library để nạp khi cần.
    this.ensureDefaultFlowDraft();
    const initialGraph = sanitizeGraphForStorage(createBlankFlowGraph());
    return this.store.saveProjectWorkflow({
      flowId: projectId,
      projectId,
      name: 'Podcast Flow',
      sortOrder: 0,
      sourceDefinitionId: null,
      sourceDefinitionVersion: null,
      graph: initialGraph,
      variables: initialGraph.variables || {},
      schemaVersion: initialGraph.schemaVersion || 1,
      revision: 1,
      metadata: {},
    });
  }

  #resolveProjectFlowOrThrow(projectId, flowId = null) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId của Project Flow.');
    }
    if (!flowId) {
      return this.#ensureDefaultProjectFlow(projectId);
    }
    const existing = this.store.getProjectWorkflow(projectId, flowId);
    if (!existing) {
      throw createServiceError(
        'NOT_FOUND',
        `Không tìm thấy Flow "${flowId}" trong project "${projectId}".`,
      );
    }
    return existing;
  }

  listProjectFlows(projectId) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để lấy danh sách Project Flow.');
    }
    this.#ensureDefaultProjectFlow(projectId);
    return this.store.listProjectWorkflows(projectId);
  }

  getProjectFlow(projectId, flowId = null) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để lấy Project Flow.');
    }
    return this.#resolveProjectFlowOrThrow(projectId, flowId);
  }

  createProjectFlow(
    {
      projectId,
      name = null,
      definitionId = null,
      graph = null,
      resetInputValues = false,
      metadata = {},
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để tạo Flow mới.');
    }

    const existingList = this.listProjectFlows(projectId);
    let sourceName = '';
    let sourceDefId = null;
    let channelTag = '';
    let baseGraph = graph;

    if (!baseGraph && definitionId) {
      this.ensureDefaultFlowDraft();
      const template = this.store.getWorkflowDefinitionDraft(definitionId, 1);
      if (!template || !template.graph) {
        throw createServiceError('NOT_FOUND', `Không tìm thấy Flow mẫu "${definitionId}".`);
      }
      baseGraph = template.graph;
      sourceName = template.name || '';
      sourceDefId = template.definitionId;
      channelTag = template.metadata?.channelTag || '';
    }

    const sanitized = sanitizeGraphForStorage(
      baseGraph || createBlankFlowGraph(),
      { resetInputValues },
    );
    const validatedGraph = this.#validateGraphOrThrow(sanitized);

    const resolvedName = String(
      name || sourceName || `Flow ${existingList.length + 1}`,
    ).trim();
    if (!resolvedName) {
      throw createServiceError('VALIDATION_ERROR', 'Tên Flow không được để trống.');
    }

    const flowId = createProjectFlowId();
    const maxSort = existingList.reduce(
      (max, item) => Math.max(max, Number(item.sortOrder) || 0),
      -1,
    );

    const saved = this.store.saveProjectWorkflow({
      flowId,
      projectId,
      name: resolvedName,
      sortOrder: maxSort + 1,
      sourceDefinitionId: sourceDefId,
      sourceDefinitionVersion: null,
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: 1,
      metadata: {
        ...(sourceName ? { sourceName } : {}),
        ...(channelTag ? { channelTag } : {}),
        ...(metadata || {}),
      },
    });

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      entityId: saved.flowId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        action: 'created',
        projectId,
        flowId: saved.flowId,
        revision: saved.revision,
        sourceDefinitionId: saved.sourceDefinitionId,
      },
    });

    return saved;
  }

  saveProjectFlow(
    {
      projectId,
      flowId = null,
      name = null,
      graph,
      expectedRevision = null,
      sourceDefinitionId = undefined,
      metadata = {},
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để lưu Project Flow.');
    }

    const sanitized = sanitizeGraphForStorage(graph);
    const validatedGraph = this.#validateGraphOrThrow(sanitized);
    const existing = flowId
      ? this.#resolveProjectFlowOrThrow(projectId, flowId)
      : this.store.getProjectWorkflow(projectId);

    if (
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      existing &&
      Number(existing.revision) !== Number(expectedRevision)
    ) {
      throw createServiceError(
        'CONFLICT',
        `Xung đột phiên bản Project Flow (expected=${expectedRevision}, actual=${existing.revision}).`,
      );
    }

    const resolvedSourceId =
      sourceDefinitionId !== undefined
        ? sourceDefinitionId
        : (existing?.sourceDefinitionId ?? null);
    const nextName = String(name || existing?.name || 'Podcast Flow').trim();
    const nextMetadata = {
      ...(existing?.metadata || {}),
      ...(metadata || {}),
    };

    if (
      existing &&
      existing.name === nextName &&
      (existing.sourceDefinitionId ?? null) === (resolvedSourceId ?? null) &&
      stableJsonStringify(existing.graph) === stableJsonStringify(validatedGraph) &&
      stableJsonStringify(existing.metadata || {}) === stableJsonStringify(nextMetadata)
    ) {
      return existing;
    }

    const saved = this.store.saveProjectWorkflow({
      flowId: existing?.flowId || flowId || projectId,
      projectId,
      name: nextName,
      sortOrder: existing?.sortOrder,
      sourceDefinitionId: resolvedSourceId,
      sourceDefinitionVersion: existing?.sourceDefinitionVersion ?? null,
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: (existing?.revision || 0) + 1,
      metadata: nextMetadata,
    });

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      entityId: saved.flowId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        action: 'updated',
        projectId,
        flowId: saved.flowId,
        revision: saved.revision,
        sourceDefinitionId: saved.sourceDefinitionId,
      },
    });

    return saved;
  }

  /**
   * Nhân bản toàn bộ các tab Project Flow từ project nguồn sang project mới,
   * dọn sạch dữ liệu runtime và URL phiên chat tĩnh cũ.
   */
  cloneProjectFlows(
    {
      sourceProjectId,
      targetProjectId,
      resetStartValues = false,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const cleanSourceId = String(sourceProjectId || '').trim();
    const cleanTargetId = String(targetProjectId || '').trim();
    if (!cleanSourceId || !cleanTargetId) {
      throw createServiceError(
        'VALIDATION_ERROR',
        'Thiếu sourceProjectId hoặc targetProjectId để nhân bản Flow.',
      );
    }
    if (cleanSourceId === cleanTargetId) {
      throw createServiceError(
        'VALIDATION_ERROR',
        'targetProjectId phải khác sourceProjectId khi nhân bản dự án.',
      );
    }

    const sourceFlows = this.store.listProjectWorkflows(cleanSourceId);
    if (!sourceFlows || sourceFlows.length === 0) {
      const fallbackFlow = this.#ensureDefaultProjectFlow(cleanTargetId);
      return {
        sourceProjectId: cleanSourceId,
        targetProjectId: cleanTargetId,
        clonedCount: 1,
        flows: [fallbackFlow],
      };
    }

    const clonedFlows = [];
    for (let idx = 0; idx < sourceFlows.length; idx += 1) {
      const source = sourceFlows[idx];
      const sanitized = sanitizeGraphForStorage(source.graph, {
        resetInputValues: Boolean(resetStartValues),
        stripStaticConversationRefs: true,
      });
      const validatedGraph = this.#validateGraphOrThrow(sanitized);
      const nextFlowId =
        idx === 0 && source.flowId === cleanSourceId
          ? cleanTargetId
          : createProjectFlowId();
      const saved = this.store.saveProjectWorkflow({
        flowId: nextFlowId,
        projectId: cleanTargetId,
        name: String(source.name || `Flow ${idx + 1}`).trim(),
        sortOrder: Number.isFinite(Number(source.sortOrder))
          ? Number(source.sortOrder)
          : idx,
        sourceDefinitionId: source.sourceDefinitionId ?? null,
        sourceDefinitionVersion: source.sourceDefinitionVersion ?? null,
        graph: validatedGraph,
        variables: validatedGraph.variables,
        schemaVersion: validatedGraph.schemaVersion,
        revision: 1,
        metadata: {
          ...(source.metadata || {}),
          clonedFromFlowId: source.flowId,
        },
      });
      clonedFlows.push(saved);
    }

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId: cleanTargetId,
      entityId: clonedFlows[0]?.flowId || cleanTargetId,
      revision: 1,
      origin,
      actorId: actor,
      payload: {
        action: 'cloned',
        sourceProjectId: cleanSourceId,
        projectId: cleanTargetId,
        clonedCount: clonedFlows.length,
      },
    });

    return {
      sourceProjectId: cleanSourceId,
      targetProjectId: cleanTargetId,
      clonedCount: clonedFlows.length,
      flows: clonedFlows,
    };
  }

  renameProjectFlow(
    { projectId, flowId, name } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const existing = this.#resolveProjectFlowOrThrow(projectId, flowId);
    const nextName = String(name || '').trim();
    if (!nextName) {
      throw createServiceError('VALIDATION_ERROR', 'Tên Flow không được để trống.');
    }

    const saved = this.store.saveProjectWorkflow({
      flowId: existing.flowId,
      projectId,
      name: nextName,
      sortOrder: existing.sortOrder,
      sourceDefinitionId: existing.sourceDefinitionId,
      sourceDefinitionVersion: existing.sourceDefinitionVersion,
      graph: existing.graph,
      variables: existing.variables,
      schemaVersion: existing.schemaVersion,
      revision: (existing.revision || 0) + 1,
      metadata: existing.metadata,
    });

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      entityId: saved.flowId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        action: 'renamed',
        projectId,
        flowId: saved.flowId,
        revision: saved.revision,
      },
    });

    return saved;
  }

  duplicateProjectFlow(
    { projectId, flowId, newName = null } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const existing = this.#resolveProjectFlowOrThrow(projectId, flowId);
    const targetName = String(newName || `${existing.name} (bản sao)`).trim();
    return this.createProjectFlow(
      {
        projectId,
        name: targetName,
        graph: existing.graph,
        resetInputValues: false,
        metadata: {
          ...(existing.metadata || {}),
        },
      },
      { actor, origin },
    );
  }

  deleteProjectFlow(
    { projectId, flowId } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId || !flowId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId hoặc flowId cần xóa.');
    }

    const flows = this.listProjectFlows(projectId);
    const target = flows.find((item) => item.flowId === flowId);
    if (!target) {
      throw createServiceError(
        'NOT_FOUND',
        `Không tìm thấy Flow "${flowId}" trong project "${projectId}".`,
      );
    }
    if (flows.length <= 1) {
      throw createServiceError(
        'VALIDATION_ERROR',
        'Không thể xóa Flow duy nhất còn lại của dự án.',
      );
    }

    const active = this.store.getActiveWorkflowInstanceByProject(projectId);
    if (active && active.projectFlowId === flowId) {
      throw createServiceError(
        'CONFLICT',
        `Flow "${target.name}" đang chạy (${active.status}). Hãy dừng trước khi xóa.`,
      );
    }

    this.store.deleteProjectWorkflowById(flowId);

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      entityId: flowId,
      origin,
      actorId: actor,
      payload: {
        action: 'deleted',
        projectId,
        flowId,
      },
    });

    return {
      deletedFlowId: flowId,
      projectId,
    };
  }

  reorderProjectFlows(
    { projectId, flowIds } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để sắp xếp lại thứ tự Flow.');
    }
    if (!Array.isArray(flowIds) || flowIds.length === 0) {
      throw createServiceError('VALIDATION_ERROR', 'Danh sách flowIds để sắp xếp không hợp lệ.');
    }

    const existingFlows = this.listProjectFlows(projectId);
    const existingSet = new Set(existingFlows.map((item) => item.flowId));
    const seen = new Set();
    const resolvedOrder = [];

    for (const rawId of flowIds) {
      const id = String(rawId || '').trim();
      if (!id || seen.has(id) || !existingSet.has(id)) continue;
      seen.add(id);
      resolvedOrder.push(id);
    }

    if (resolvedOrder.length === 0) {
      throw createServiceError(
        'VALIDATION_ERROR',
        'Không có flowId nào khớp với các Flow hiện có trong dự án.',
      );
    }

    for (const item of existingFlows) {
      if (!seen.has(item.flowId)) {
        seen.add(item.flowId);
        resolvedOrder.push(item.flowId);
      }
    }

    const reordered = this.store.reorderProjectWorkflows(projectId, resolvedOrder);

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      origin,
      actorId: actor,
      payload: {
        action: 'reordered',
        projectId,
        flowIds: resolvedOrder,
      },
    });

    return reordered;
  }

  applyLibraryFlowToProject(
    {
      projectId,
      flowId = null,
      definitionId = DEFAULT_FLOW_ID,
      resetInputValues = false,
      preserveProjectInputs = false,
      createNewTab = false,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để áp dụng Flow mẫu.');
    }
    if (createNewTab) {
      return this.createProjectFlow(
        {
          projectId,
          definitionId,
          resetInputValues,
        },
        { actor, origin },
      );
    }

    this.ensureDefaultFlowDraft();
    const template = this.store.getWorkflowDefinitionDraft(definitionId, 1);
    if (!template || !template.graph) {
      throw createServiceError('NOT_FOUND', `Không tìm thấy Flow mẫu "${definitionId}".`);
    }

    const existingProjectFlow = flowId
      ? this.#resolveProjectFlowOrThrow(projectId, flowId)
      : this.store.getProjectWorkflow(projectId);
    const nextGraph = sanitizeGraphForStorage(template.graph, { resetInputValues });

    if (preserveProjectInputs && existingProjectFlow?.graph?.variables) {
      const prevVars = existingProjectFlow.graph.variables;
      const mergedVars = { ...(nextGraph.variables || {}) };
      for (const key of Object.keys(mergedVars)) {
        if (prevVars[key] !== undefined && String(prevVars[key]).trim() !== '') {
          mergedVars[key] = prevVars[key];
        }
      }
      nextGraph.variables = mergedVars;
      const startNode = (nextGraph.nodes || []).find(
        (n) => n.type === FLOW_NODE_TYPES.START,
      );
      if (startNode) {
        startNode.data = {
          ...(startNode.data || {}),
          variables: { ...mergedVars },
        };
      }
    }

    const validatedGraph = this.#validateGraphOrThrow(nextGraph);
    const saved = this.store.saveProjectWorkflow({
      flowId: existingProjectFlow?.flowId || flowId || projectId,
      projectId,
      name: template.name || 'Podcast Flow',
      sortOrder: existingProjectFlow?.sortOrder,
      sourceDefinitionId: template.definitionId,
      sourceDefinitionVersion: null,
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: (existingProjectFlow?.revision || 0) + 1,
      metadata: {
        ...(existingProjectFlow?.metadata || {}),
        sourceName: template.name,
        channelTag: template.metadata?.channelTag || '',
        appliedAt: new Date().toISOString(),
      },
    });

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      entityId: saved.flowId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        action: 'updated',
        projectId,
        flowId: saved.flowId,
        revision: saved.revision,
        sourceDefinitionId: template.definitionId,
        appliedFromLibrary: true,
      },
    });

    return saved;
  }

  resetProjectFlowToDefault(
    { projectId, flowId = null } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để khôi phục mẫu.');
    }

    const existing = flowId
      ? this.#resolveProjectFlowOrThrow(projectId, flowId)
      : this.store.getProjectWorkflow(projectId);
    const defaultGraph = createDefaultPodcastFlowGraph();
    const saved = this.store.saveProjectWorkflow({
      flowId: existing?.flowId || flowId || projectId,
      projectId,
      name: '3-Step Podcast Flow',
      sortOrder: existing?.sortOrder,
      sourceDefinitionId: DEFAULT_FLOW_ID,
      sourceDefinitionVersion: null,
      graph: defaultGraph,
      variables: defaultGraph.variables,
      schemaVersion: defaultGraph.schemaVersion,
      revision: (existing?.revision || 0) + 1,
      metadata: {
        ...(existing?.metadata || {}),
        sourceName: '3-Step Podcast Flow',
      },
    });

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      entityId: saved.flowId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        action: 'updated',
        projectId,
        flowId: saved.flowId,
        revision: saved.revision,
        sourceDefinitionId: DEFAULT_FLOW_ID,
        resetToDefault: true,
      },
    });

    return saved;
  }

  saveProjectFlowToLibrary(
    {
      projectId,
      flowId = null,
      name,
      description = '',
      channelTag = '',
      graph = null,
      resetInputValues = true,
      linkProject = true,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const projectFlow = projectId
      ? this.store.getProjectWorkflow(projectId, flowId)
      : null;
    const sourceGraph = graph || projectFlow?.graph;
    if (!sourceGraph) {
      throw createServiceError('VALIDATION_ERROR', 'Không có Flow Graph để lưu thành mẫu.');
    }

    const created = this.createLibraryFlow(
      {
        name,
        description,
        channelTag,
        graph: sourceGraph,
        resetInputValues,
      },
      { actor, origin },
    );

    if (linkProject && projectId) {
      const currentGraph = sanitizeGraphForStorage(sourceGraph);
      const validated = this.#validateGraphOrThrow(currentGraph);
      const updatedProjectFlow = this.store.saveProjectWorkflow({
        flowId: projectFlow?.flowId || flowId || projectId,
        projectId,
        name: projectFlow?.name || created.name,
        sortOrder: projectFlow?.sortOrder,
        sourceDefinitionId: created.definitionId,
        sourceDefinitionVersion: null,
        graph: validated,
        variables: validated.variables,
        schemaVersion: validated.schemaVersion,
        revision: (projectFlow?.revision || 0) + 1,
        metadata: {
          ...(projectFlow?.metadata || {}),
          sourceName: created.name,
          channelTag: created.channelTag || '',
        },
      });

      this.eventBus?.emit?.({
        type: 'workflow.project-flow.updated',
        projectId,
        entityId: updatedProjectFlow.flowId,
        revision: updatedProjectFlow.revision,
        origin,
        actorId: actor,
        payload: {
          action: 'updated',
          projectId,
          flowId: updatedProjectFlow.flowId,
          revision: updatedProjectFlow.revision,
          sourceDefinitionId: created.definitionId,
        },
      });
    }

    return created;
  }

  updateLibraryFlowFromProject(
    {
      projectId,
      flowId = null,
      definitionId,
      graph = null,
      resetInputValues = true,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!definitionId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu definitionId của Flow mẫu cần cập nhật.');
    }
    if (definitionId === DEFAULT_FLOW_ID) {
      throw createServiceError(
        'VALIDATION_ERROR',
        'Không thể ghi đè mẫu 3 bước gốc. Hãy lưu thành một Flow mẫu mới cho kênh của bạn.',
      );
    }

    const projectFlow = projectId
      ? this.store.getProjectWorkflow(projectId, flowId)
      : null;
    const sourceGraph = graph || projectFlow?.graph;
    if (!sourceGraph) {
      throw createServiceError('VALIDATION_ERROR', 'Không có Flow Graph để cập nhật mẫu.');
    }

    return this.updateLibraryFlow(
      {
        definitionId,
        graph: sourceGraph,
        resetInputValues,
      },
      { actor, origin },
    );
  }

  // =====================================================================
  // Workflow Runtime Execution
  // =====================================================================

  async startWorkflow(
    {
      projectContext,
      flowId = null,
      graph = null,
      definitionId = null,
      definitionVersion = null,
      inputVariables = {},
      awaitCompletion = false,
    },
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    let targetGraph = graph;
    let resolvedDefinitionId = definitionId;
    let resolvedDefinitionVersion = definitionVersion;
    let resolvedProjectFlowId = flowId || null;
    let resolvedFlowName = null;

    if (!targetGraph && definitionId) {
      if (definitionVersion) {
        const published = this.store.getWorkflowDefinition(
          definitionId,
          definitionVersion,
        );
        targetGraph = published?.graph || null;
        resolvedFlowName = published?.name || null;
      } else {
        const draft = this.store.getWorkflowDefinitionDraft(definitionId, 1);
        targetGraph = draft?.graph || null;
        resolvedFlowName = draft?.name || null;
        resolvedDefinitionId = null;
        resolvedDefinitionVersion = null;
      }
    }

    if (!targetGraph && projectContext?.projectId) {
      const projectFlow = this.store.getProjectWorkflow(
        projectContext.projectId,
        flowId,
      );
      if (projectFlow?.graph) {
        targetGraph = projectFlow.graph;
        resolvedProjectFlowId = projectFlow.flowId;
        resolvedFlowName = projectFlow.name || resolvedFlowName;
      }
    } else if (projectContext?.projectId) {
      if (!resolvedProjectFlowId) {
        const firstFlow = this.store.getProjectWorkflow(projectContext.projectId);
        resolvedProjectFlowId = firstFlow?.flowId || null;
        resolvedFlowName = firstFlow?.name || resolvedFlowName;
      } else {
        const existingFlow = this.store.getProjectWorkflow(
          projectContext.projectId,
          resolvedProjectFlowId,
        );
        resolvedFlowName = existingFlow?.name || resolvedFlowName;
      }
    }

    if (!targetGraph) {
      const defaultDraft = this.ensureDefaultFlowDraft();
      targetGraph = defaultDraft.graph;
    }

    return this.graphEngine.start({
      projectContext,
      graph: targetGraph,
      projectFlowId: resolvedProjectFlowId,
      flowName: resolvedFlowName || null,
      definitionId: resolvedDefinitionId,
      definitionVersion: resolvedDefinitionVersion,
      inputVariables,
      actor,
      origin,
      awaitCompletion,
    });
  }

  getLatestProjectWorkflowState(projectId, flowId = null) {
    if (flowId) {
      const active = this.store.getActiveWorkflowInstanceByProject(projectId);
      if (
        active &&
        (active.projectFlowId === flowId || !active.projectFlowId)
      ) {
        return this.graphEngine.getInstanceState(active.instanceId);
      }
      const latestForFlow = this.store.getLatestWorkflowInstanceByProject(
        projectId,
        flowId,
      );
      if (!latestForFlow) return null;
      return this.graphEngine.getInstanceState(latestForFlow.instanceId);
    }

    const latest =
      this.store.getActiveWorkflowInstanceByProject(projectId) ||
      this.store.getLatestWorkflowInstanceByProject(projectId);

    if (!latest) return null;
    return this.graphEngine.getInstanceState(latest.instanceId);
  }

  getWorkflowState(instanceId) {
    return this.graphEngine.getInstanceState(instanceId);
  }

  listProjectInstances(projectId, options = {}) {
    return this.store.listWorkflowInstancesByProject(projectId, options);
  }

  async completeUserTask(params, { actor = 'user-ui' } = {}) {
    return this.graphEngine.completeUserTask({
      ...params,
      actor,
    });
  }

  async refineHumanReviewImage(params, { actor = 'user-ui' } = {}) {
    return this.graphEngine.refineHumanReviewImage({
      ...params,
      actor,
    });
  }

  selectHumanReviewImage(params, { actor = 'user-ui' } = {}) {
    return this.graphEngine.selectHumanReviewImage({
      ...params,
      actor,
    });
  }

  async retryIteration(params, { actor = 'user-ui' } = {}) {
    return this.graphEngine.retryForEachIteration({
      ...params,
      actor,
    });
  }

  async retryNode(params, { actor = 'user-ui' } = {}) {
    return this.graphEngine.retryFromNode({
      ...params,
      actor,
    });
  }

  async cancelWorkflow(instanceId) {
    return this.graphEngine.cancel(instanceId);
  }

  getWorkflowQueue(projectId) {
    const cleanId = String(projectId || '').trim();
    if (!cleanId) {
      return { items: [], isPaused: false, pauseReason: null };
    }
    const items = this.store.listWorkflowQueue(cleanId);
    const pausedItem = items.find((item) => item.status === 'paused');
    return {
      items,
      isPaused: Boolean(pausedItem),
      pauseReason: pausedItem?.pauseReason || null,
    };
  }

  async enqueueProjectFlow(
    { projectContext, flowId = null } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const projectId = String(projectContext?.projectId || '').trim();
    const projectDirectory = String(projectContext?.projectDirectory || '').trim();
    if (!projectId || !projectDirectory) {
      throw createServiceError(
        'VALIDATION_ERROR',
        'Project Context phải có projectId và projectDirectory.',
      );
    }

    const flow = this.#resolveProjectFlowOrThrow(projectId, flowId);
    const active = this.store.getActiveWorkflowInstanceByProject(projectId);
    if (active && active.projectFlowId === flow.flowId) {
      throw createServiceError(
        'VALIDATION_ERROR',
        `Flow "${flow.name}" đang chạy, không thể xếp trùng vào hàng đợi.`,
      );
    }

    const currentQueue = this.store.listWorkflowQueue(projectId);
    const pausedItem = currentQueue.find((item) => item.status === 'paused');
    const item = this.store.enqueueWorkflowQueueItem({
      projectId,
      projectDirectory,
      flowId: flow.flowId,
      flowName: flow.name,
      status: pausedItem ? 'paused' : 'queued',
      pauseReason: pausedItem?.pauseReason || null,
    });
    this.#emitQueueChanged(projectId);

    // Nếu project đang rảnh hoàn toàn và hàng đợi không bị paused -> chạy luôn
    let dispatched = null;
    if (!active && !pausedItem) {
      dispatched = await this.#dispatchNextQueueItem(projectId);
    }

    return {
      item,
      queue: this.getWorkflowQueue(projectId),
      dispatched,
      actor,
      origin,
    };
  }

  removeQueueItem(projectId, queueId) {
    const cleanId = String(projectId || '').trim();
    if (!cleanId || !queueId) {
      return this.getWorkflowQueue(cleanId);
    }
    this.store.removeWorkflowQueueItem(cleanId, queueId);
    this.#emitQueueChanged(cleanId);
    return this.getWorkflowQueue(cleanId);
  }

  clearQueue(projectId) {
    const cleanId = String(projectId || '').trim();
    if (!cleanId) {
      return { items: [], isPaused: false, pauseReason: null };
    }
    this.store.clearWorkflowQueue(cleanId);
    this.#emitQueueChanged(cleanId);
    return this.getWorkflowQueue(cleanId);
  }

  reorderQueue(projectId, queueIds = []) {
    const cleanId = String(projectId || '').trim();
    if (!cleanId) {
      return { items: [], isPaused: false, pauseReason: null };
    }
    this.store.reorderWorkflowQueue(cleanId, queueIds);
    this.#emitQueueChanged(cleanId);
    return this.getWorkflowQueue(cleanId);
  }

  async resumeQueue({ projectContext } = {}) {
    const projectId = String(projectContext?.projectId || '').trim();
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để tiếp tục hàng đợi.');
    }
    this.store.resumeWorkflowQueue(projectId);
    this.#emitQueueChanged(projectId);
    const active = this.store.getActiveWorkflowInstanceByProject(projectId);
    if (!active) {
      await this.#dispatchNextQueueItem(projectId);
    }
    return this.getWorkflowQueue(projectId);
  }

  updateSrtValidateActivityResult(
    {
      instanceId,
      activityId = null,
      executionId,
      srt,
      report,
      filePath = undefined,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!instanceId || !executionId) {
      return null;
    }

    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      return null;
    }

    let current = activityId
      ? this.store.getWorkflowActivityState({
          instanceId,
          activityId,
          executionId,
        })
      : null;

    if (!current) {
      const states = this.store.listWorkflowActivityStates(instanceId);
      current = states.find((item) => item.executionId === executionId) || null;
    }

    if (!current || current.type !== FLOW_NODE_TYPES.SRT_VALIDATE) {
      return null;
    }

    const nextOutput = report?.isValid
      ? {
          valid: srt,
          srt,
          report,
        }
      : {
          invalid: report,
          srt,
          report,
        };

    const currentMeta =
      current.metadata && typeof current.metadata === 'object'
        ? current.metadata
        : {};
    const currentSrtMeta =
      currentMeta.srtValidation && typeof currentMeta.srtValidation === 'object'
        ? currentMeta.srtValidation
        : {};

    const nextMetadata = {
      ...currentMeta,
      srtValidation: {
        ...currentSrtMeta,
        ...(filePath !== undefined ? { filePath: filePath || null } : {}),
        ...(report?.label ? { label: report.label } : {}),
        lastManualActionAt: new Date().toISOString(),
      },
    };

    const updated = this.store.upsertWorkflowActivityState({
      instanceId,
      activityId: current.activityId,
      executionId: current.executionId,
      type: current.type,
      name: current.name,
      taskType: current.taskType,
      status: 'completed',
      progress: current.progress,
      output: nextOutput,
      error: null,
      metadata: nextMetadata,
    });

    this.eventBus?.emit?.({
      type: 'workflow.node.updated',
      projectId: instance.projectId || null,
      entityId: instanceId,
      origin,
      actorId: actor,
      payload: {
        instanceId,
        nodeId: current.activityId,
        executionId: updated.executionId,
        status: updated.status,
        output: updated.output,
      },
    });

    return updated;
  }
}

module.exports = {
  DEFAULT_FLOW_ID,
  WorkflowService,
  extractFlowSummary,
  sanitizeGraphForStorage,
};
