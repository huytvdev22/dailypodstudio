'use strict';

const {
  createDefaultPodcastFlowGraph,
  validateWorkflowGraph,
} = require('./workflow-graph/graph-schema.cjs');

/**
 * Application Service trung tâm (Single Domain Authority) cho Workflow Definition & Runtime.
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

  ensureDefaultFlowDraft() {
    const drafts = this.store.listWorkflowDefinitionDrafts();
    const existingDefault = drafts.find(
      (d) => d.definitionId === 'default-podcast-flow',
    );
    if (existingDefault?.graph) {
      return existingDefault;
    }

    const defaultGraph = createDefaultPodcastFlowGraph();
    return this.store.saveWorkflowDefinitionDraft({
      definitionId: 'default-podcast-flow',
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
    return {
      drafts: this.store.listWorkflowDefinitionDrafts(),
      published: this.store.listWorkflowDefinitions(),
    };
  }

  getDraft(definitionId = 'default-podcast-flow', draftVersion = 1) {
    this.ensureDefaultFlowDraft();
    return this.store.getWorkflowDefinitionDraft(definitionId, draftVersion);
  }

  saveDraft(
    {
      definitionId = 'default-podcast-flow',
      draftVersion = 1,
      name = 'Podcast Flow',
      description = '',
      graph,
      expectedRevision = null,
      metadata = {},
    },
    { actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const validation = validateWorkflowGraph(graph, {
      taskExecutorRegistry: this.taskExecutorRegistry,
    });
    if (!validation.valid) {
      const error = new Error(
        `Workflow Graph không hợp lệ: ${validation.errors.join('; ')}`,
      );
      error.code = 'VALIDATION_ERROR';
      throw error;
    }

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
      const error = new Error(
        `Xung đột phiên bản draft (expected=${expectedRevision}, actual=${existing.revision}).`,
      );
      error.code = 'CONFLICT';
      throw error;
    }

    const saved = this.store.saveWorkflowDefinitionDraft({
      definitionId,
      draftVersion,
      name: String(name || existing?.name || 'Podcast Flow').trim(),
      description: String(description ?? existing?.description ?? ''),
      graph: validation.graph,
      variables: validation.graph.variables,
      schemaVersion: validation.graph.schemaVersion,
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
      const error = new Error(`Không tìm thấy draft "${definitionId}".`);
      error.code = 'NOT_FOUND';
      throw error;
    }

    const validation = validateWorkflowGraph(draft.graph, {
      taskExecutorRegistry: this.taskExecutorRegistry,
    });
    if (!validation.valid) {
      const error = new Error(
        `Không thể publish flow không hợp lệ: ${validation.errors.join('; ')}`,
      );
      error.code = 'VALIDATION_ERROR';
      throw error;
    }

    const nextVersion = this.store.getNextWorkflowDefinitionVersion(definitionId);
    const published = this.store.createWorkflowDefinition({
      definitionId,
      version: nextVersion,
      graph: validation.graph,
      variables: validation.graph.variables,
      schemaVersion: validation.graph.schemaVersion,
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
  WorkflowService,
};
