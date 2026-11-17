'use strict';

const crypto = require('node:crypto');
const {
  FLOW_NODE_TYPES,
  createDefaultPodcastFlowGraph,
  validateWorkflowGraph,
} = require('./workflow-graph/graph-schema.cjs');

const DEFAULT_FLOW_ID = 'default-podcast-flow';

const TRANSIENT_NODE_DATA_KEYS = new Set([
  'spec',
  'runtimeStatus',
  'runtimeMessage',
  'runtimeInputPreview',
  'runtimeOutput',
  'runtimeError',
  'scenarioTitle',
]);

function createServiceError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function deepCloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function sanitizeGraphForStorage(rawGraph, { resetInputValues = false } = {}) {
  const cloned = deepCloneJson(rawGraph || {});

  if (Array.isArray(cloned.nodes)) {
    cloned.nodes = cloned.nodes.map((node) => {
      const nextData = { ...(node.data || {}) };
      for (const transientKey of TRANSIENT_NODE_DATA_KEYS) {
        delete nextData[transientKey];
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
    eventBus = null,
    logger = console,
  }) {
    if (!store || !graphEngine) {
      throw new Error('WorkflowService cần DurableExecutionStore và GraphWorkflowEngine.');
    }

    this.store = store;
    this.graphEngine = graphEngine;
    this.taskExecutorRegistry = taskExecutorRegistry;
    this.eventBus = eventBus;
    this.logger = logger;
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
      return existingDefault;
    }

    const defaultGraph = createDefaultPodcastFlowGraph();
    return this.store.saveWorkflowDefinitionDraft({
      definitionId: DEFAULT_FLOW_ID,
      draftVersion: 1,
      name: '3-Step Podcast Flow',
      description:
        'Chạy kịch bản → Chia chunks → Lặp sinh audio từng chunk qua Web Gateway.',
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

    const validatedGraph = this.#validateGraphOrThrow(draft.graph);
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
    const baseGraph = graph || createDefaultPodcastFlowGraph();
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

  // =====================================================================
  // Project Working Flow (Scoped per Project)
  // =====================================================================

  getProjectFlow(projectId) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để lấy Project Flow.');
    }

    const existing = this.store.getProjectWorkflow(projectId);
    if (existing?.graph) {
      return existing;
    }

    // Tự động khởi tạo bản làm việc riêng cho project từ Flow mặc định (giữ được draft trước khi nâng cấp)
    const defaultDraft = this.ensureDefaultFlowDraft();
    const initialGraph = sanitizeGraphForStorage(
      defaultDraft.graph || createDefaultPodcastFlowGraph(),
    );
    return this.store.saveProjectWorkflow({
      projectId,
      name: defaultDraft.name || '3-Step Podcast Flow',
      sourceDefinitionId: defaultDraft.definitionId,
      sourceDefinitionVersion: null,
      graph: initialGraph,
      variables: initialGraph.variables || {},
      schemaVersion: initialGraph.schemaVersion || 1,
      revision: 1,
      metadata: {
        sourceName: defaultDraft.name || '3-Step Podcast Flow',
      },
    });
  }

  saveProjectFlow(
    {
      projectId,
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
    const existing = this.store.getProjectWorkflow(projectId);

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
        : (existing?.sourceDefinitionId ?? DEFAULT_FLOW_ID);

    const saved = this.store.saveProjectWorkflow({
      projectId,
      name: String(name || existing?.name || 'Podcast Flow').trim(),
      sourceDefinitionId: resolvedSourceId,
      sourceDefinitionVersion: existing?.sourceDefinitionVersion ?? null,
      graph: validatedGraph,
      variables: validatedGraph.variables,
      schemaVersion: validatedGraph.schemaVersion,
      revision: (existing?.revision || 0) + 1,
      metadata: {
        ...(existing?.metadata || {}),
        ...(metadata || {}),
      },
    });

    this.eventBus?.emit?.({
      type: 'workflow.project-flow.updated',
      projectId,
      entityId: projectId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        projectId,
        revision: saved.revision,
        sourceDefinitionId: saved.sourceDefinitionId,
      },
    });

    return saved;
  }

  applyLibraryFlowToProject(
    {
      projectId,
      definitionId = DEFAULT_FLOW_ID,
      resetInputValues = false,
      preserveProjectInputs = false,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để áp dụng Flow mẫu.');
    }
    this.ensureDefaultFlowDraft();
    const template = this.store.getWorkflowDefinitionDraft(definitionId, 1);
    if (!template || !template.graph) {
      throw createServiceError('NOT_FOUND', `Không tìm thấy Flow mẫu "${definitionId}".`);
    }

    const existingProjectFlow = this.store.getProjectWorkflow(projectId);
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
      projectId,
      name: template.name || 'Podcast Flow',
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
      entityId: projectId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        projectId,
        revision: saved.revision,
        sourceDefinitionId: template.definitionId,
        appliedFromLibrary: true,
      },
    });

    return saved;
  }

  resetProjectFlowToDefault(
    { projectId } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    if (!projectId) {
      throw createServiceError('VALIDATION_ERROR', 'Thiếu projectId để khôi phục mẫu.');
    }

    const existing = this.store.getProjectWorkflow(projectId);
    const defaultGraph = createDefaultPodcastFlowGraph();
    const saved = this.store.saveProjectWorkflow({
      projectId,
      name: '3-Step Podcast Flow',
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
      entityId: projectId,
      revision: saved.revision,
      origin,
      actorId: actor,
      payload: {
        projectId,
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
      name,
      description = '',
      channelTag = '',
      graph = null,
      resetInputValues = true,
      linkProject = true,
    } = {},
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const projectFlow = projectId ? this.store.getProjectWorkflow(projectId) : null;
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
        projectId,
        name: projectFlow?.name || created.name,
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
        entityId: projectId,
        revision: updatedProjectFlow.revision,
        origin,
        actorId: actor,
        payload: {
          projectId,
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

    const projectFlow = projectId ? this.store.getProjectWorkflow(projectId) : null;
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

    if (!targetGraph && definitionId) {
      if (definitionVersion) {
        const published = this.store.getWorkflowDefinition(
          definitionId,
          definitionVersion,
        );
        targetGraph = published?.graph || null;
      } else {
        const draft = this.store.getWorkflowDefinitionDraft(definitionId, 1);
        targetGraph = draft?.graph || null;
        resolvedDefinitionId = null;
        resolvedDefinitionVersion = null;
      }
    }

    if (!targetGraph && projectContext?.projectId) {
      const projectFlow = this.store.getProjectWorkflow(projectContext.projectId);
      if (projectFlow?.graph) {
        targetGraph = projectFlow.graph;
      }
    }

    if (!targetGraph) {
      const defaultDraft = this.ensureDefaultFlowDraft();
      targetGraph = defaultDraft.graph;
    }

    return this.graphEngine.start({
      projectContext,
      graph: targetGraph,
      definitionId: resolvedDefinitionId,
      definitionVersion: resolvedDefinitionVersion,
      inputVariables,
      actor,
      origin,
      awaitCompletion,
    });
  }

  getLatestProjectWorkflowState(projectId) {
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
}

module.exports = {
  DEFAULT_FLOW_ID,
  WorkflowService,
  extractFlowSummary,
  sanitizeGraphForStorage,
};
