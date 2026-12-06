'use strict';

const crypto = require('node:crypto');
const {
  COMPACT_PAYLOAD_THRESHOLD_BYTES,
  buildCompactedPlaceholder,
  isCompactedPlaceholder,
  sanitizeProgressForPersistence,
} = require('./durable-payload-sanitizer.cjs');

const TASK_EXECUTION_STATUSES = Object.freeze({
  PENDING: 'pending',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted',
  NEEDS_RECONCILIATION: 'needs-reconciliation',
});

const ARTIFACT_STATUSES = Object.freeze({
  STAGED: 'staged',
  COMMITTED: 'committed',
  MISSING: 'missing',
  CORRUPTED: 'corrupted',
});

function serializeJson(value) {
  return JSON.stringify(value ?? null);
}

function parseJson(value, defaultValue = null) {
  if (value === null || value === undefined || value === '') {
    return defaultValue;
  }

  try {
    return JSON.parse(value);
  } catch (_error) {
    return defaultValue;
  }
}

function createId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function mapTaskExecution(row) {
  if (!row) return null;

  return {
    executionId: row.execution_id,
    processInstanceId: row.process_instance_id || null,
    taskType: row.task_type,
    activityId: row.activity_id || null,
    projectContext: {
      projectId: row.project_id,
      projectDirectory: row.project_directory,
    },
    input: parseJson(row.input_json, {}),
    output: parseJson(row.output_json, null),
    status: row.status,
    attempt: Number(row.attempt),
    error:
      row.error_message || row.error_code
        ? {
            category: row.error_category || 'unknown',
            code: row.error_code || 'TASK_EXECUTION_FAILED',
            message: row.error_message || '',
            details: parseJson(row.error_details_json, null),
          }
        : null,
    startedAt: row.started_at || null,
    endedAt: row.ended_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    idempotencyKey: row.idempotency_key,
  };
}

function mapArtifact(row) {
  if (!row) return null;

  return {
    artifactId: row.artifact_id,
    projectId: row.project_id,
    executionId: row.execution_id,
    artifactType: row.artifact_type,
    version: Number(row.version),
    filePath: row.file_path,
    relativePath: row.relative_path || null,
    status: row.status,
    sizeBytes:
      row.size_bytes === null || row.size_bytes === undefined
        ? null
        : Number(row.size_bytes),
    checksum: row.checksum || null,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowDefinition(row) {
  if (!row) return null;

  return {
    definitionId: row.definition_id,
    version: Number(row.version),
    metadata: parseJson(row.metadata_json, {}),
    graph: parseJson(row.graph_json, null),
    variables: parseJson(row.variables_json, {}),
    schemaVersion: Number(row.schema_version) || 1,
    revision: Number(row.revision) || 1,
    bpmnSource: row.bpmn_source || null,
    bpmnSourceReference:
      row.bpmn_source_reference || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowDefinitionDraft(row) {
  if (!row) return null;

  return {
    definitionId: row.definition_id,
    draftVersion: Number(row.draft_version),
    name: row.name,
    description: row.description || '',
    bpmnSource: row.bpmn_source || null,
    graph: parseJson(row.graph_json, null),
    variables: parseJson(row.variables_json, {}),
    schemaVersion: Number(row.schema_version) || 1,
    revision: Number(row.revision) || 1,
    metadata: parseJson(row.metadata_json, {}),
    basePublishedVersion:
      row.base_published_version === null ||
      row.base_published_version === undefined
        ? null
        : Number(row.base_published_version),
    status: 'draft',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProjectWorkflow(row) {
  if (!row) return null;

  return {
    flowId: row.flow_id || row.project_id,
    projectId: row.project_id,
    name: row.name,
    sortOrder: Number(row.sort_order) || 0,
    sourceDefinitionId: row.source_definition_id || null,
    sourceDefinitionVersion:
      row.source_definition_version === null ||
      row.source_definition_version === undefined
        ? null
        : Number(row.source_definition_version),
    graph: parseJson(row.graph_json, null),
    variables: parseJson(row.variables_json, {}),
    schemaVersion: Number(row.schema_version) || 1,
    revision: Number(row.revision) || 1,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowQueueItem(row) {
  if (!row) return null;

  return {
    queueId: row.queue_id,
    projectId: row.project_id,
    projectDirectory: row.project_directory,
    flowId: row.flow_id,
    flowName: row.flow_name,
    status: row.status,
    position: Number(row.position) || 0,
    pauseReason: row.pause_reason || null,
    dispatchedInstanceId: row.dispatched_instance_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowInstance(row) {
  if (!row) return null;

  return {
    instanceId: row.instance_id,
    projectContext: {
      projectId: row.project_id,
      projectDirectory:
        row.project_directory || null,
    },
    projectFlowId: row.project_flow_id || null,
    definitionId: row.definition_id || null,
    definitionVersion:
      row.definition_version === null ||
      row.definition_version === undefined
        ? null
        : Number(row.definition_version),
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at || null,
    updatedAt:
      row.updated_at ||
      row.ended_at ||
      row.started_at,
    metadata: parseJson(row.metadata_json, {}),
    error: parseJson(row.error_json, null),
  };
}

function mapWorkflowSnapshot(row) {
  if (!row) return null;

  return {
    snapshotId: row.snapshot_id,
    instanceId: row.instance_id,
    definitionId: row.definition_id,
    definitionVersion: Number(
      row.definition_version,
    ),
    snapshotVersion: Number(
      row.snapshot_version,
    ),
    engineState: parseJson(
      row.engine_state_json,
      null,
    ),
    workflowState: parseJson(
      row.workflow_state_json,
      {},
    ),
    createdAt: row.created_at,
  };
}

function mapWaitingActivity(row) {
  if (!row) return null;

  return {
    instanceId: row.instance_id,
    activityId: row.activity_id,
    executionId: row.execution_id,
    type: row.activity_type,
    name: row.activity_name,
    state: row.state || null,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRuntimeInput(row) {
  if (!row) return null;

  return {
    instanceId: row.instance_id,
    activityId: row.activity_id,
    executionId: row.execution_id,
    status: row.status,
    requiredFields: parseJson(
      row.required_fields_json,
      [],
    ),
    executionContext: parseJson(
      row.execution_context_json,
      {},
    ),
    input: parseJson(row.input_json, null),
    submissionId: row.submission_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at || null,
  };
}

function mapWorkflowActivityState(row) {
  if (!row) return null;

  return {
    instanceId: row.instance_id,
    activityId: row.activity_id,
    executionId: row.execution_id,
    type: row.activity_type || null,
    name: row.activity_name,
    taskType: row.task_type || null,
    status: row.status,
    progress: parseJson(
      row.progress_json,
      null,
    ),
    output: parseJson(row.output_json, null),
    error: parseJson(row.error_json, null),
    metadata: parseJson(
      row.metadata_json,
      {},
    ),
    startedAt: row.started_at || null,
    endedAt: row.ended_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowUserAction(row) {
  if (!row) return null;

  return {
    actionId: row.action_id,
    instanceId: row.instance_id,
    activityId: row.activity_id || null,
    executionId: row.execution_id || null,
    actionType: row.action_type,
    decision: row.decision || null,
    submissionId: row.submission_id || null,
    actor: row.actor || null,
    input: parseJson(row.input_json, {}),
    result: parseJson(row.result_json, null),
    metadata: parseJson(
      row.metadata_json,
      {},
    ),
    createdAt: row.created_at,
  };
}

class DurableExecutionStore {
  constructor({ database }) {
    if (!database) {
      throw new Error(
        'DurableExecutionStore cần DurableExecutionDatabase.',
      );
    }

    this.database = database;
  }

  transaction(operation, options) {
    return this.database.transaction(operation, options);
  }

  createWorkflowDefinition({
    definitionId,
    version,
    metadata = {},
    graph = null,
    variables = {},
    schemaVersion = 1,
    revision = 1,
    bpmnSource = null,
    bpmnSourceReference = null,
  }) {
    const now = new Date().toISOString();

    this.database.run(
      `
        INSERT INTO workflow_definitions (
          definition_id,
          version,
          metadata_json,
          graph_json,
          variables_json,
          schema_version,
          revision,
          bpmn_source,
          bpmn_source_reference,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (definition_id, version)
        DO UPDATE SET
          metadata_json = excluded.metadata_json,
          graph_json = excluded.graph_json,
          variables_json = excluded.variables_json,
          schema_version = excluded.schema_version,
          revision = excluded.revision,
          bpmn_source = excluded.bpmn_source,
          bpmn_source_reference = excluded.bpmn_source_reference,
          updated_at = excluded.updated_at
      `,
      [
        definitionId,
        version,
        serializeJson(metadata),
        graph ? serializeJson(graph) : null,
        serializeJson(variables),
        Number(schemaVersion) || 1,
        Number(revision) || 1,
        bpmnSource,
        bpmnSourceReference,
        now,
        now,
      ],
    );

    return this.getWorkflowDefinition(definitionId, version);
  }

  getWorkflowDefinition(
    definitionId,
    version,
  ) {
    return mapWorkflowDefinition(
      this.database.get(
        `
          SELECT *
          FROM workflow_definitions
          WHERE definition_id = ?
            AND version = ?
        `,
        [definitionId, version],
      ),
    );
  }

  listWorkflowDefinitions() {
    return this.database
      .query(`
        SELECT *
        FROM workflow_definitions
        ORDER BY definition_id ASC, version DESC
      `)
      .map(mapWorkflowDefinition);
  }

  saveWorkflowDefinitionDraft({
    definitionId,
    draftVersion,
    name,
    description = '',
    bpmnSource = null,
    graph = null,
    variables = {},
    schemaVersion = 1,
    revision = null,
    metadata = {},
    basePublishedVersion = null,
  }) {
    const now = new Date().toISOString();
    const existing = this.getWorkflowDefinitionDraft(
      definitionId,
      draftVersion,
    );
    const nextRevision =
      revision !== null && revision !== undefined
        ? Number(revision)
        : (existing?.revision || 0) + 1;

    this.database.run(
      `
        INSERT INTO workflow_definition_drafts (
          definition_id,
          draft_version,
          name,
          description,
          bpmn_source,
          graph_json,
          variables_json,
          schema_version,
          revision,
          metadata_json,
          base_published_version,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (definition_id, draft_version)
        DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          bpmn_source = excluded.bpmn_source,
          graph_json = excluded.graph_json,
          variables_json = excluded.variables_json,
          schema_version = excluded.schema_version,
          revision = excluded.revision,
          metadata_json = excluded.metadata_json,
          base_published_version =
            excluded.base_published_version,
          updated_at = excluded.updated_at
      `,
      [
        definitionId,
        draftVersion,
        name,
        description,
        bpmnSource,
        graph ? serializeJson(graph) : null,
        serializeJson(variables),
        Number(schemaVersion) || 1,
        nextRevision,
        serializeJson(metadata),
        basePublishedVersion,
        existing?.createdAt || now,
        now,
      ],
    );

    return this.getWorkflowDefinitionDraft(
      definitionId,
      draftVersion,
    );
  }

  getWorkflowDefinitionDraft(
    definitionId,
    draftVersion,
  ) {
    return mapWorkflowDefinitionDraft(
      this.database.get(
        `
          SELECT *
          FROM workflow_definition_drafts
          WHERE definition_id = ?
            AND draft_version = ?
        `,
        [definitionId, draftVersion],
      ),
    );
  }

  listWorkflowDefinitionDrafts() {
    return this.database
      .query(`
        SELECT *
        FROM workflow_definition_drafts
        ORDER BY updated_at DESC
      `)
      .map(mapWorkflowDefinitionDraft);
  }

  deleteWorkflowDefinitionDraft(
    definitionId,
    draftVersion,
  ) {
    this.database.run(
      `
        DELETE FROM workflow_definition_drafts
        WHERE definition_id = ?
          AND draft_version = ?
      `,
      [definitionId, draftVersion],
    );
  }

  countWorkflowInstancesByDefinition(definitionId) {
    const row = this.database.get(
      `
        SELECT COUNT(*) AS total
        FROM workflow_instances
        WHERE definition_id = ?
      `,
      [definitionId],
    );

    return Number(row?.total || 0);
  }

  deleteWorkflowDefinition(definitionId) {
    this.database.run(
      `
        DELETE FROM workflow_definition_drafts
        WHERE definition_id = ?
      `,
      [definitionId],
    );
    this.database.run(
      `
        DELETE FROM workflow_definitions
        WHERE definition_id = ?
      `,
      [definitionId],
    );
  }

  setWorkflowArchived(definitionId, isArchived) {
    const definitions = this.database.query(
      `
        SELECT *
        FROM workflow_definitions
        WHERE definition_id = ?
      `,
      [definitionId],
    );

    const now = new Date().toISOString();
    for (const row of definitions) {
      const meta = parseJson(row.metadata_json, {});
      meta.isArchived = Boolean(isArchived);
      this.database.run(
        `
          UPDATE workflow_definitions
          SET metadata_json = ?,
              updated_at = ?
          WHERE definition_id = ?
            AND version = ?
        `,
        [
          serializeJson(meta),
          now,
          definitionId,
          row.version,
        ],
      );
    }
  }

  getNextWorkflowDefinitionVersion(definitionId) {
    const row = this.database.get(
      `
        SELECT COALESCE(MAX(version), 0) AS latest_version
        FROM workflow_definitions
        WHERE definition_id = ?
      `,
      [definitionId],
    );

    return Number(row?.latest_version || 0) + 1;
  }

  listLatestWorkflowStatusesByProject(projectId) {
    if (!projectId) return new Map();
    const rows = this.database.query(
      `
        SELECT flow_key, status
        FROM (
          SELECT
            COALESCE(project_flow_id, project_id) AS flow_key,
            status,
            ROW_NUMBER() OVER (
              PARTITION BY COALESCE(project_flow_id, project_id)
              ORDER BY started_at DESC, rowid DESC
            ) AS rn
          FROM workflow_instances
          WHERE project_id = ?
        )
        WHERE rn = 1
      `,
      [projectId],
    );
    const map = new Map();
    for (const row of rows) {
      if (row?.flow_key) {
        map.set(row.flow_key, row.status || null);
      }
    }
    return map;
  }

  listProjectWorkflows(projectId) {
    if (!projectId) return [];
    const statusMap = this.listLatestWorkflowStatusesByProject(projectId);
    return this.database
      .query(
        `
          SELECT *
          FROM project_workflows
          WHERE project_id = ?
          ORDER BY sort_order ASC, created_at ASC
        `,
        [projectId],
      )
      .map((row) => {
        const mapped = mapProjectWorkflow(row);
        if (!mapped) return mapped;
        return {
          ...mapped,
          latestRunStatus: statusMap.get(mapped.flowId) || null,
        };
      });
  }

  getProjectWorkflowById(flowId) {
    if (!flowId) return null;
    return mapProjectWorkflow(
      this.database.get(
        `
          SELECT *
          FROM project_workflows
          WHERE flow_id = ?
        `,
        [flowId],
      ),
    );
  }

  getProjectWorkflow(projectId, flowId = null) {
    if (!projectId && !flowId) return null;
    if (flowId) {
      const sql = projectId
        ? `
            SELECT *
            FROM project_workflows
            WHERE flow_id = ? AND project_id = ?
          `
        : `
            SELECT *
            FROM project_workflows
            WHERE flow_id = ?
          `;
      const params = projectId ? [flowId, projectId] : [flowId];
      return mapProjectWorkflow(this.database.get(sql, params));
    }

    return mapProjectWorkflow(
      this.database.get(
        `
          SELECT *
          FROM project_workflows
          WHERE project_id = ?
          ORDER BY sort_order ASC, created_at ASC
          LIMIT 1
        `,
        [projectId],
      ),
    );
  }

  saveProjectWorkflow({
    flowId = null,
    projectId,
    name,
    sortOrder = null,
    sourceDefinitionId = null,
    sourceDefinitionVersion = null,
    graph,
    variables = {},
    schemaVersion = 1,
    revision = null,
    metadata = {},
  }) {
    const now = new Date().toISOString();
    const existing = flowId
      ? this.getProjectWorkflowById(flowId)
      : this.getProjectWorkflow(projectId);
    const resolvedFlowId = flowId || existing?.flowId || projectId;
    const resolvedSortOrder =
      sortOrder !== null && sortOrder !== undefined
        ? Number(sortOrder) || 0
        : existing
          ? existing.sortOrder
          : (this.database.getScalar(
              `
                SELECT COALESCE(MAX(sort_order), -1) + 1
                FROM project_workflows
                WHERE project_id = ?
              `,
              [projectId],
            ) ?? 0);
    const nextRevision =
      revision !== null && revision !== undefined
        ? Number(revision)
        : (existing?.revision || 0) + 1;

    this.database.run(
      `
        INSERT INTO project_workflows (
          flow_id,
          project_id,
          name,
          sort_order,
          source_definition_id,
          source_definition_version,
          graph_json,
          variables_json,
          schema_version,
          revision,
          metadata_json,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (flow_id)
        DO UPDATE SET
          name = excluded.name,
          sort_order = excluded.sort_order,
          source_definition_id = excluded.source_definition_id,
          source_definition_version = excluded.source_definition_version,
          graph_json = excluded.graph_json,
          variables_json = excluded.variables_json,
          schema_version = excluded.schema_version,
          revision = excluded.revision,
          metadata_json = excluded.metadata_json,
          updated_at = excluded.updated_at
      `,
      [
        resolvedFlowId,
        projectId,
        name,
        resolvedSortOrder,
        sourceDefinitionId,
        sourceDefinitionVersion,
        serializeJson(graph),
        serializeJson(variables),
        Number(schemaVersion) || 1,
        nextRevision,
        serializeJson(metadata),
        existing?.createdAt || now,
        now,
      ],
    );

    return this.getProjectWorkflowById(resolvedFlowId);
  }

  deleteProjectWorkflowById(flowId) {
    this.database.run(
      `
        DELETE FROM project_workflows
        WHERE flow_id = ?
      `,
      [flowId],
    );
  }

  deleteProjectWorkflow(projectId) {
    this.database.run(
      `
        DELETE FROM project_workflows
        WHERE project_id = ?
      `,
      [projectId],
    );
  }

  reorderProjectWorkflows(projectId, orderedFlowIds = []) {
    if (!projectId) return [];
    const now = new Date().toISOString();

    this.transaction(() => {
      orderedFlowIds.forEach((flowId, index) => {
        this.database.run(
          `
            UPDATE project_workflows
            SET sort_order = ?, updated_at = ?
            WHERE project_id = ? AND flow_id = ?
          `,
          [index, now, projectId, flowId],
        );
      });
    });

    return this.listProjectWorkflows(projectId);
  }

  createWorkflowInstance({
    instanceId,
    projectId,
    projectDirectory = null,
    projectFlowId = null,
    definitionId = null,
    definitionVersion = null,
    status = 'running',
    metadata = {},
  }) {
    const now = new Date().toISOString();

    this.database.run(
      `
        INSERT INTO workflow_instances (
          instance_id,
          project_id,
          project_flow_id,
          definition_id,
          definition_version,
          status,
          started_at,
          project_directory,
          updated_at,
          metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        instanceId,
        projectId,
        projectFlowId,
        definitionId,
        definitionVersion,
        status,
        now,
        projectDirectory,
        now,
        serializeJson(metadata),
      ],
    );

    return this.getWorkflowInstance(instanceId);
  }

  getWorkflowInstance(instanceId) {
    return mapWorkflowInstance(
      this.database.get(
        `
          SELECT *
          FROM workflow_instances
          WHERE instance_id = ?
        `,
        [instanceId],
      ),
    );
  }

  getActiveWorkflowInstanceByProject(projectId) {
    return mapWorkflowInstance(
      this.database.get(
        `
          SELECT *
          FROM workflow_instances
          WHERE project_id = ?
            AND status IN (
              'created',
              'running',
              'waiting',
              'cancelling',
              'needs-reconciliation'
            )
          ORDER BY started_at DESC
          LIMIT 1
        `,
        [projectId],
      ),
    );
  }

  getLatestWorkflowInstanceByProject(projectId, projectFlowId = null) {
    if (projectFlowId) {
      return mapWorkflowInstance(
        this.database.get(
          `
            SELECT *
            FROM workflow_instances
            WHERE project_id = ?
              AND project_flow_id = ?
            ORDER BY started_at DESC
            LIMIT 1
          `,
          [projectId, projectFlowId],
        ),
      );
    }

    return mapWorkflowInstance(
      this.database.get(
        `
          SELECT *
          FROM workflow_instances
          WHERE project_id = ?
          ORDER BY started_at DESC
          LIMIT 1
        `,
        [projectId],
      ),
    );
  }

  listWorkflowInstancesByProject(projectId, { limit = 20, projectFlowId = null } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
    if (projectFlowId) {
      return this.database
        .query(
          `
            SELECT *
            FROM workflow_instances
            WHERE project_id = ?
              AND project_flow_id = ?
            ORDER BY started_at DESC
            LIMIT ?
          `,
          [projectId, projectFlowId, safeLimit],
        )
        .map(mapWorkflowInstance);
    }

    return this.database
      .query(
        `
          SELECT *
          FROM workflow_instances
          WHERE project_id = ?
          ORDER BY started_at DESC
          LIMIT ?
        `,
        [projectId, safeLimit],
      )
      .map(mapWorkflowInstance);
  }

  updateWorkflowInstanceStatus(
    instanceId,
    status,
    {
      metadata,
      error,
      ended = false,
    } = {},
  ) {
    const current =
      this.getWorkflowInstance(instanceId);

    if (!current) return null;

    const now = new Date().toISOString();

    this.database.run(
      `
        UPDATE workflow_instances
        SET
          status = ?,
          metadata_json = ?,
          error_json = ?,
          ended_at = ?,
          updated_at = ?
        WHERE instance_id = ?
      `,
      [
        status,
        serializeJson(
          metadata ?? current.metadata,
        ),
        serializeJson(error !== undefined ? error : current.error),
        ended ? now : current.endedAt,
        now,
        instanceId,
      ],
    );

    return this.getWorkflowInstance(instanceId);
  }

  createWorkflowSnapshot({
    snapshotId = createId('workflow_snapshot'),
    instanceId,
    definitionId,
    definitionVersion,
    engineState,
    workflowState = {},
  }) {
    const latest =
      this.getLatestWorkflowSnapshot(instanceId);
    const snapshotVersion =
      (latest?.snapshotVersion || 0) + 1;
    const createdAt = new Date().toISOString();

    this.database.run(
      `
        INSERT INTO workflow_engine_snapshots (
          snapshot_id,
          instance_id,
          definition_id,
          definition_version,
          snapshot_version,
          engine_state_json,
          workflow_state_json,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        snapshotId,
        instanceId,
        definitionId,
        definitionVersion,
        snapshotVersion,
        serializeJson(engineState),
        serializeJson(workflowState),
        createdAt,
      ],
    );

    return this.getWorkflowSnapshot(snapshotId);
  }

  getWorkflowSnapshot(snapshotId) {
    return mapWorkflowSnapshot(
      this.database.get(
        `
          SELECT *
          FROM workflow_engine_snapshots
          WHERE snapshot_id = ?
        `,
        [snapshotId],
      ),
    );
  }

  getLatestWorkflowSnapshot(instanceId) {
    return mapWorkflowSnapshot(
      this.database.get(
        `
          SELECT *
          FROM workflow_engine_snapshots
          WHERE instance_id = ?
          ORDER BY snapshot_version DESC
          LIMIT 1
        `,
        [instanceId],
      ),
    );
  }

  replaceWaitingActivities(
    instanceId,
    activities = [],
  ) {
    const now = new Date().toISOString();

    this.database.run(
      `
        DELETE FROM workflow_waiting_activities
        WHERE instance_id = ?
      `,
      [instanceId],
    );

    for (const activity of activities) {
      this.database.run(
        `
          INSERT INTO workflow_waiting_activities (
            instance_id,
            activity_id,
            execution_id,
            activity_type,
            activity_name,
            state,
            metadata_json,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          instanceId,
          activity.activityId,
          activity.executionId ||
            activity.activityId,
          activity.type || 'bpmn:UserTask',
          activity.name || activity.activityId,
          activity.state || null,
          serializeJson(activity.metadata || {}),
          now,
          now,
        ],
      );
    }

    return this.listWaitingActivities(instanceId);
  }

  listWaitingActivities(instanceId) {
    return this.database
      .query(
        `
          SELECT *
          FROM workflow_waiting_activities
          WHERE instance_id = ?
          ORDER BY created_at ASC
        `,
        [instanceId],
      )
      .map(mapWaitingActivity);
  }

  upsertRuntimeInputWaiting({
    instanceId,
    activityId,
    executionId,
    requiredFields = [],
    executionContext = {},
  }) {
    const now = new Date().toISOString();
    const current = this.getRuntimeInput({
      instanceId,
      activityId,
      executionId,
    });

    if (current?.status === 'submitted') {
      return current;
    }

    this.database.run(
      `
        INSERT INTO workflow_runtime_inputs (
          instance_id,
          activity_id,
          execution_id,
          status,
          required_fields_json,
          execution_context_json,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?)
        ON CONFLICT (
          instance_id,
          activity_id,
          execution_id
        )
        DO UPDATE SET
          status = 'waiting',
          required_fields_json =
            excluded.required_fields_json,
          execution_context_json =
            excluded.execution_context_json,
          updated_at = excluded.updated_at
      `,
      [
        instanceId,
        activityId,
        executionId,
        serializeJson(requiredFields),
        serializeJson(executionContext),
        current?.createdAt || now,
        now,
      ],
    );

    return this.getRuntimeInput({
      instanceId,
      activityId,
      executionId,
    });
  }

  getRuntimeInput({
    instanceId,
    activityId,
    executionId,
  }) {
    return mapRuntimeInput(
      this.database.get(
        `
          SELECT *
          FROM workflow_runtime_inputs
          WHERE instance_id = ?
            AND activity_id = ?
            AND execution_id = ?
        `,
        [
          instanceId,
          activityId,
          executionId,
        ],
      ),
    );
  }

  listRuntimeInputs(
    instanceId,
    status = null,
  ) {
    return this.database
      .query(
        `
          SELECT *
          FROM workflow_runtime_inputs
          WHERE instance_id = ?
            AND (? IS NULL OR status = ?)
          ORDER BY created_at ASC
        `,
        [instanceId, status, status],
      )
      .map(mapRuntimeInput);
  }

  upsertWorkflowActivityState({
    instanceId,
    activityId,
    executionId,
    type = null,
    name = null,
    taskType = null,
    status,
    progress,
    output,
    error,
    metadata = {},
    startedAt,
    endedAt,
  }) {
    const now = new Date().toISOString();
    const current =
      this.getWorkflowActivityState({
        instanceId,
        activityId,
        executionId,
      });

    this.database.run(
      `
        INSERT INTO workflow_activity_states (
          instance_id,
          activity_id,
          execution_id,
          activity_type,
          activity_name,
          task_type,
          status,
          progress_json,
          output_json,
          error_json,
          metadata_json,
          started_at,
          ended_at,
          created_at,
          updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT (
          instance_id,
          activity_id,
          execution_id
        )
        DO UPDATE SET
          activity_type =
            COALESCE(
              excluded.activity_type,
              activity_type
            ),
          activity_name =
            excluded.activity_name,
          task_type =
            COALESCE(
              excluded.task_type,
              task_type
            ),
          status = excluded.status,
          progress_json =
            COALESCE(
              excluded.progress_json,
              progress_json
            ),
          output_json =
            COALESCE(
              excluded.output_json,
              output_json
            ),
          error_json =
            COALESCE(
              excluded.error_json,
              error_json
            ),
          metadata_json =
            excluded.metadata_json,
          started_at =
            COALESCE(
              started_at,
              excluded.started_at
            ),
          ended_at =
            COALESCE(
              excluded.ended_at,
              ended_at
            ),
          updated_at =
            excluded.updated_at
      `,
      [
        instanceId,
        activityId,
        executionId,
        type ?? current?.type ?? null,
        name ||
          current?.name ||
          activityId,
        taskType ??
          current?.taskType ??
          null,
        status,
        progress === undefined
          ? null
          : serializeJson(sanitizeProgressForPersistence(progress)),
        output === undefined
          ? null
          : serializeJson(output),
        error === undefined
          ? null
          : serializeJson(error),
        serializeJson({
          ...(current?.metadata || {}),
          ...(metadata || {}),
        }),
        startedAt ??
          current?.startedAt ??
          (status === 'running'
            ? now
            : null),
        endedAt ??
          current?.endedAt ??
          ([
            'completed',
            'failed',
            'needs-reconciliation',
          ].includes(status)
            ? now
            : null),
        current?.createdAt || now,
        now,
      ],
    );

    return this.getWorkflowActivityState({
      instanceId,
      activityId,
      executionId,
    });
  }

  getWorkflowActivityState({
    instanceId,
    activityId,
    executionId,
  }) {
    return mapWorkflowActivityState(
      this.database.get(
        `
          SELECT *
          FROM workflow_activity_states
          WHERE instance_id = ?
            AND activity_id = ?
            AND execution_id = ?
        `,
        [
          instanceId,
          activityId,
          executionId,
        ],
      ),
    );
  }

  listWorkflowActivityStates(instanceId) {
    return this.database
      .query(
        `
          SELECT *
          FROM workflow_activity_states
          WHERE instance_id = ?
          ORDER BY created_at ASC, updated_at ASC
        `,
        [instanceId],
      )
      .map(mapWorkflowActivityState);
  }

  createWorkflowUserAction({
    actionId = createId('workflow_action'),
    instanceId,
    activityId = null,
    executionId = null,
    actionType,
    decision = null,
    submissionId = null,
    actor = null,
    input = {},
    result = null,
    metadata = {},
  }) {
    const createdAt = new Date().toISOString();

    this.database.run(
      `
        INSERT INTO workflow_user_actions (
          action_id,
          instance_id,
          activity_id,
          execution_id,
          action_type,
          decision,
          submission_id,
          actor,
          input_json,
          result_json,
          metadata_json,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        actionId,
        instanceId,
        activityId,
        executionId,
        actionType,
        decision,
        submissionId,
        actor,
        serializeJson(input),
        serializeJson(result),
        serializeJson(metadata),
        createdAt,
      ],
    );

    return this.getWorkflowUserAction(
      actionId,
    );
  }

  getWorkflowUserAction(actionId) {
    return mapWorkflowUserAction(
      this.database.get(
        `
          SELECT *
          FROM workflow_user_actions
          WHERE action_id = ?
        `,
        [actionId],
      ),
    );
  }

  getWorkflowUserActionBySubmissionId(
    submissionId,
  ) {
    if (!submissionId) return null;

    return mapWorkflowUserAction(
      this.database.get(
        `
          SELECT *
          FROM workflow_user_actions
          WHERE submission_id = ?
        `,
        [submissionId],
      ),
    );
  }

  listWorkflowUserActions(instanceId) {
    return this.database
      .query(
        `
          SELECT *
          FROM workflow_user_actions
          WHERE instance_id = ?
          ORDER BY created_at ASC
        `,
        [instanceId],
      )
      .map(mapWorkflowUserAction);
  }

  submitRuntimeInput({
    instanceId,
    activityId,
    executionId,
    input,
    submissionId,
  }) {
    const current = this.getRuntimeInput({
      instanceId,
      activityId,
      executionId,
    });

    if (!current) return null;

    if (current.status === 'submitted') {
      return current;
    }

    const now = new Date().toISOString();
    this.database.run(
      `
        UPDATE workflow_runtime_inputs
        SET
          status = 'submitted',
          input_json = ?,
          submission_id = ?,
          submitted_at = ?,
          updated_at = ?
        WHERE instance_id = ?
          AND activity_id = ?
          AND execution_id = ?
          AND status = 'waiting'
      `,
      [
        serializeJson(input),
        submissionId,
        now,
        now,
        instanceId,
        activityId,
        executionId,
      ],
    );

    return this.getRuntimeInput({
      instanceId,
      activityId,
      executionId,
    });
  }

  listRecoverableWorkflowInstances() {
    return this.database
      .query(`
        SELECT *
        FROM workflow_instances
        WHERE status IN (
          'created',
          'running',
          'waiting',
          'cancelling',
          'needs-reconciliation'
        )
        ORDER BY started_at ASC
      `)
      .map(mapWorkflowInstance);
  }

  createTaskExecution({
    executionId,
    processInstanceId = null,
    taskType,
    activityId = null,
    projectContext,
    input = {},
    attempt = 1,
    idempotencyKey,
    status = TASK_EXECUTION_STATUSES.PENDING,
  }) {
    const now = new Date().toISOString();

    this.database.run(
      `
        INSERT INTO task_executions (
          execution_id,
          process_instance_id,
          task_type,
          activity_id,
          project_id,
          project_directory,
          input_json,
          status,
          attempt,
          created_at,
          updated_at,
          idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        executionId,
        processInstanceId,
        taskType,
        activityId,
        projectContext.projectId,
        projectContext.projectDirectory,
        serializeJson(input),
        status,
        attempt,
        now,
        now,
        idempotencyKey,
      ],
    );

    return this.getTaskExecution(executionId);
  }

  getTaskExecution(executionId) {
    return mapTaskExecution(
      this.database.get(
        `
          SELECT *
          FROM task_executions
          WHERE execution_id = ?
        `,
        [executionId],
      ),
    );
  }

  getTaskExecutionByIdempotencyKey(idempotencyKey) {
    return mapTaskExecution(
      this.database.get(
        `
          SELECT *
          FROM task_executions
          WHERE idempotency_key = ?
        `,
        [idempotencyKey],
      ),
    );
  }

  listTaskExecutions({
    projectId,
    processInstanceId,
    status,
    limit = 100,
  } = {}) {
    const conditions = [];
    const parameters = [];

    if (projectId) {
      conditions.push('project_id = ?');
      parameters.push(projectId);
    }

    if (processInstanceId) {
      conditions.push(
        'process_instance_id = ?',
      );
      parameters.push(processInstanceId);
    }

    if (status) {
      conditions.push('status = ?');
      parameters.push(status);
    }

    const whereClause =
      conditions.length > 0
        ? `WHERE ${conditions.join(' AND ')}`
        : '';
    parameters.push(
      Math.max(1, Math.min(1000, Number(limit) || 100)),
    );

    return this.database
      .query(
        `
          SELECT *
          FROM task_executions
          ${whereClause}
          ORDER BY created_at DESC
          LIMIT ?
        `,
        parameters,
      )
      .map(mapTaskExecution);
  }

  markTaskRunning(executionId) {
    const now = new Date().toISOString();

    this.database.run(
      `
        UPDATE task_executions
        SET
          status = ?,
          started_at = COALESCE(started_at, ?),
          updated_at = ?
        WHERE execution_id = ?
          AND status = ?
      `,
      [
        TASK_EXECUTION_STATUSES.RUNNING,
        now,
        now,
        executionId,
        TASK_EXECUTION_STATUSES.PENDING,
      ],
    );

    return this.getTaskExecution(executionId);
  }

  markTaskCompleted(executionId, output) {
    const now = new Date().toISOString();

    this.database.run(
      `
        UPDATE task_executions
        SET
          status = ?,
          output_json = ?,
          error_category = NULL,
          error_code = NULL,
          error_message = NULL,
          error_details_json = NULL,
          ended_at = ?,
          updated_at = ?
        WHERE execution_id = ?
      `,
      [
        TASK_EXECUTION_STATUSES.COMPLETED,
        serializeJson(output),
        now,
        now,
        executionId,
      ],
    );

    return this.getTaskExecution(executionId);
  }

  markTaskFailed(executionId, error) {
    return this.markTaskTerminal(
      executionId,
      TASK_EXECUTION_STATUSES.FAILED,
      error,
    );
  }

  markTaskCancelled(executionId, error = null) {
    return this.markTaskTerminal(
      executionId,
      TASK_EXECUTION_STATUSES.CANCELLED,
      error,
    );
  }

  markTaskInterrupted(executionId, error = null) {
    return this.markTaskTerminal(
      executionId,
      TASK_EXECUTION_STATUSES.INTERRUPTED,
      error,
      false,
    );
  }

  markTaskNeedsReconciliation(executionId, error = null) {
    return this.markTaskTerminal(
      executionId,
      TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION,
      error,
      false,
    );
  }

  markTaskTerminal(
    executionId,
    status,
    error,
    setEndedAt = true,
  ) {
    const now = new Date().toISOString();

    this.database.run(
      `
        UPDATE task_executions
        SET
          status = ?,
          error_category = ?,
          error_code = ?,
          error_message = ?,
          error_details_json = ?,
          ended_at = ?,
          updated_at = ?
        WHERE execution_id = ?
      `,
      [
        status,
        error?.category || null,
        error?.code || null,
        error?.message || null,
        serializeJson(error?.details || null),
        setEndedAt ? now : null,
        now,
        executionId,
      ],
    );

    return this.getTaskExecution(executionId);
  }

  createArtifact({
    artifactId = createId('artifact'),
    projectId,
    executionId,
    artifactType,
    version = 1,
    filePath,
    relativePath = null,
    status = ARTIFACT_STATUSES.STAGED,
    sizeBytes = null,
    checksum = null,
    metadata = {},
  }) {
    const now = new Date().toISOString();
    let resolvedVersion = Math.max(1, Number(version) || 1);
    try {
      const maxRow = this.database.get(
        `
          SELECT MAX(version) AS max_version
          FROM artifacts
          WHERE project_id = ?
            AND artifact_type = ?
            AND file_path = ?
        `,
        [projectId, artifactType, filePath],
      );

      if (
        maxRow &&
        maxRow.max_version != null &&
        Number(maxRow.max_version) >= resolvedVersion
      ) {
        resolvedVersion = Number(maxRow.max_version) + 1;
      }
    } catch (_vErr) {
      // Bỏ qua nếu có lỗi query
    }

    this.database.run(
      `
        INSERT INTO artifacts (
          artifact_id,
          project_id,
          execution_id,
          artifact_type,
          version,
          file_path,
          relative_path,
          status,
          size_bytes,
          checksum,
          metadata_json,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        artifactId,
        projectId,
        executionId,
        artifactType,
        resolvedVersion,
        filePath,
        relativePath,
        status,
        sizeBytes,
        checksum,
        serializeJson(metadata),
        now,
        now,
      ],
    );

    return this.getArtifact(artifactId);
  }

  updateArtifactStatus(
    artifactId,
    status,
    {
      sizeBytes,
      checksum,
      metadata,
    } = {},
  ) {
    const current = this.getArtifact(artifactId);
    if (!current) return null;

    const now = new Date().toISOString();
    this.database.run(
      `
        UPDATE artifacts
        SET
          status = ?,
          size_bytes = ?,
          checksum = ?,
          metadata_json = ?,
          updated_at = ?
        WHERE artifact_id = ?
      `,
      [
        status,
        sizeBytes ?? current.sizeBytes,
        checksum ?? current.checksum,
        serializeJson(metadata ?? current.metadata),
        now,
        artifactId,
      ],
    );

    return this.getArtifact(artifactId);
  }

  getArtifact(artifactId) {
    return mapArtifact(
      this.database.get(
        `
          SELECT *
          FROM artifacts
          WHERE artifact_id = ?
        `,
        [artifactId],
      ),
    );
  }

  listArtifactsByExecution(executionId) {
    return this.database
      .query(
        `
          SELECT *
          FROM artifacts
          WHERE execution_id = ?
          ORDER BY created_at ASC
        `,
        [executionId],
      )
      .map(mapArtifact);
  }

  appendExecutionEvent({
    eventId = createId('event'),
    executionId,
    eventType,
    metadata = {},
    occurredAt = new Date().toISOString(),
  }) {
    const persistedMetadata =
      eventType === 'task-progress'
        ? sanitizeProgressForPersistence(metadata)
        : metadata;

    this.database.run(
      `
        INSERT INTO execution_events (
          event_id,
          execution_id,
          event_type,
          occurred_at,
          metadata_json
        ) VALUES (?, ?, ?, ?, ?)
      `,
      [
        eventId,
        executionId,
        eventType,
        occurredAt,
        serializeJson(persistedMetadata),
      ],
    );

    return {
      eventId,
      executionId,
      eventType,
      occurredAt,
      metadata: persistedMetadata,
    };
  }

  listExecutionEvents(executionId) {
    return this.database
      .query(
        `
          SELECT *
          FROM execution_events
          WHERE execution_id = ?
          ORDER BY occurred_at ASC
        `,
        [executionId],
      )
      .map((row) => ({
        eventId: row.event_id,
        executionId: row.execution_id,
        eventType: row.event_type,
        occurredAt: row.occurred_at,
        metadata: parseJson(row.metadata_json, {}),
      }));
  }

  listUnfinishedTaskExecutions() {
    return this.database
      .query(
        `
          SELECT *
          FROM task_executions
          WHERE status IN (?, ?)
          ORDER BY created_at ASC
        `,
        [
          TASK_EXECUTION_STATUSES.PENDING,
          TASK_EXECUTION_STATUSES.RUNNING,
        ],
      )
      .map(mapTaskExecution);
  }

  /**
   * Thu gọn payload lịch sử cũ trong workflow runtime database mà vẫn giữ
   * nguyên toàn vẹn khóa ngoại, các instance đang chạy/chờ và keepLatestPerFlow
   * lần chạy terminal gần nhất của từng flow để phục vụ retry/xem UI.
   */
  compactHistoricalWorkflowData({
    keepLatestPerFlow = 1,
    maxEventAgeDays = 14,
    compactTerminalTaskAfterDays = 3,
    vacuum = true,
    now = new Date().toISOString(),
  } = {}) {
    const resolvedKeepLatest = Number.isFinite(Number(keepLatestPerFlow))
      ? Math.max(0, Math.floor(Number(keepLatestPerFlow)))
      : 1;
    const resolvedEventDays = Number.isFinite(Number(maxEventAgeDays))
      ? Math.max(0, Number(maxEventAgeDays))
      : 14;
    const resolvedTaskDays = Number.isFinite(Number(compactTerminalTaskAfterDays))
      ? Math.max(0, Number(compactTerminalTaskAfterDays))
      : 3;

    const parsedNowMs = Date.parse(now);
    const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const eventCutoffIso = new Date(
      nowMs - resolvedEventDays * 86400000,
    ).toISOString();
    const taskCutoffIso = new Date(
      nowMs - resolvedTaskDays * 86400000,
    ).toISOString();
    const shouldVacuum = Boolean(vacuum);

    const statsBefore = this.database.getDatabaseStats();

    const oldTerminalInstanceRows = this.database.query(
      `
        SELECT instance_id, metadata_json
        FROM (
          SELECT
            instance_id,
            metadata_json,
            ROW_NUMBER() OVER (
              PARTITION BY project_id, COALESCE(project_flow_id, project_id)
              ORDER BY started_at DESC, instance_id DESC
            ) AS rn
          FROM workflow_instances
          WHERE status IN ('completed', 'failed', 'cancelled')
        )
        WHERE rn > ?
      `,
      [resolvedKeepLatest],
    );

    const oldTerminalInstanceIds = oldTerminalInstanceRows.map(
      (row) => row.instance_id,
    );
    const oldTerminalInstanceSet = new Set(oldTerminalInstanceIds);

    const instancesToCompact = [];
    for (const row of oldTerminalInstanceRows) {
      const meta = parseJson(row.metadata_json, {});
      const safeMeta =
        meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
      if (
        safeMeta.runtimeState !== undefined ||
        safeMeta.graph !== undefined ||
        !safeMeta.compactedAt
      ) {
        const nextMeta = { ...safeMeta };
        if (
          safeMeta.graph &&
          typeof safeMeta.graph === 'object' &&
          !nextMeta.graphSummary
        ) {
          nextMeta.graphSummary = {
            nodeCount: Array.isArray(safeMeta.graph.nodes)
              ? safeMeta.graph.nodes.length
              : 0,
            edgeCount: Array.isArray(safeMeta.graph.edges)
              ? safeMeta.graph.edges.length
              : 0,
          };
        }
        delete nextMeta.runtimeState;
        delete nextMeta.graph;
        nextMeta.compactedAt = safeMeta.compactedAt || nowIso;
        instancesToCompact.push({
          instanceId: row.instance_id,
          nextMetadataJson: serializeJson(nextMeta),
        });
      }
    }

    const activitiesToCompact = [];
    const activityKeySet = new Set();
    const BATCH_SIZE = 200;

    for (let i = 0; i < oldTerminalInstanceIds.length; i += BATCH_SIZE) {
      const batch = oldTerminalInstanceIds.slice(i, i + BATCH_SIZE);
      const placeholders = batch.map(() => '?').join(',');
      const rows = this.database.query(
        `
          SELECT
            instance_id,
            activity_id,
            execution_id,
            progress_json,
            output_json,
            metadata_json
          FROM workflow_activity_states
          WHERE instance_id IN (${placeholders})
        `,
        batch,
      );

      for (const row of rows) {
        const meta = parseJson(row.metadata_json, {});
        const safeMeta =
          meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
        const parsedProgress = parseJson(row.progress_json, null);
        const sanitizedProgress =
          parsedProgress !== null
            ? sanitizeProgressForPersistence(parsedProgress)
            : null;
        const nextProgressJson =
          sanitizedProgress !== null ? serializeJson(sanitizedProgress) : null;
        const progressShrinks =
          row.progress_json !== null &&
          nextProgressJson !== null &&
          nextProgressJson.length < row.progress_json.length;

        const needsCompact =
          !safeMeta.compacted ||
          row.output_json !== null ||
          progressShrinks ||
          Buffer.byteLength(String(row.metadata_json || ''), 'utf8') > 512;

        if (!needsCompact) continue;

        const nextMeta = {
          compacted: true,
          compactedAt: safeMeta.compactedAt || nowIso,
          ...(Array.isArray(safeMeta.iterations)
            ? { iterationCount: safeMeta.iterations.length }
            : typeof safeMeta.iterationCount === 'number'
              ? { iterationCount: safeMeta.iterationCount }
              : {}),
        };

        activitiesToCompact.push({
          instanceId: row.instance_id,
          activityId: row.activity_id,
          executionId: row.execution_id,
          nextProgressJson:
            row.progress_json === null ? null : nextProgressJson,
          nextMetadataJson: serializeJson(nextMeta),
        });
        activityKeySet.add(
          `${row.instance_id}\u0000${row.activity_id}\u0000${row.execution_id}`,
        );
      }
    }

    const bigProgressCandidates = this.database.query(
      `
        SELECT
          instance_id,
          activity_id,
          execution_id,
          progress_json
        FROM workflow_activity_states
        WHERE LENGTH(progress_json) > 1024
      `,
    );

    const progressRowsToSanitize = [];
    for (const row of bigProgressCandidates) {
      const key = `${row.instance_id}\u0000${row.activity_id}\u0000${row.execution_id}`;
      if (activityKeySet.has(key)) continue;
      const parsed = parseJson(row.progress_json, null);
      if (parsed === null) continue;
      const sanitized = sanitizeProgressForPersistence(parsed);
      const nextJson = serializeJson(sanitized);
      if (nextJson.length < row.progress_json.length) {
        progressRowsToSanitize.push({
          instanceId: row.instance_id,
          activityId: row.activity_id,
          executionId: row.execution_id,
          nextProgressJson: nextJson,
        });
      }
    }

    const taskCandidates = this.database.query(
      `
        SELECT
          t.execution_id,
          t.process_instance_id,
          t.input_json,
          t.output_json,
          COALESCE(t.ended_at, t.updated_at, t.created_at) AS terminal_at,
          wi.status AS instance_status
        FROM task_executions t
        LEFT JOIN workflow_instances wi
          ON wi.instance_id = t.process_instance_id
        WHERE t.status IN ('completed', 'failed', 'cancelled')
          AND (
            LENGTH(COALESCE(t.input_json, '')) > ?
            OR LENGTH(COALESCE(t.output_json, '')) > ?
          )
      `,
      [COMPACT_PAYLOAD_THRESHOLD_BYTES, COMPACT_PAYLOAD_THRESHOLD_BYTES],
    );

    const tasksToCompact = [];
    for (const row of taskCandidates) {
      const isOldInstanceTask =
        row.process_instance_id &&
        oldTerminalInstanceSet.has(row.process_instance_id);
      const isTerminalParent =
        !row.process_instance_id ||
        ['completed', 'failed', 'cancelled'].includes(row.instance_status);
      const isAgedTerminalTask =
        isTerminalParent &&
        String(row.terminal_at || '') < taskCutoffIso;

      if (!isOldInstanceTask && !isAgedTerminalTask) continue;

      let nextInputJson = row.input_json;
      let nextOutputJson = row.output_json;
      let changed = false;

      if (
        row.input_json &&
        Buffer.byteLength(row.input_json, 'utf8') >
          COMPACT_PAYLOAD_THRESHOLD_BYTES &&
        !isCompactedPlaceholder(parseJson(row.input_json, null))
      ) {
        nextInputJson = buildCompactedPlaceholder(row.input_json);
        changed = true;
      }

      if (
        row.output_json &&
        Buffer.byteLength(row.output_json, 'utf8') >
          COMPACT_PAYLOAD_THRESHOLD_BYTES &&
        !isCompactedPlaceholder(parseJson(row.output_json, null))
      ) {
        nextOutputJson = buildCompactedPlaceholder(row.output_json);
        changed = true;
      }

      if (changed) {
        tasksToCompact.push({
          executionId: row.execution_id,
          nextInputJson,
          nextOutputJson,
        });
      }
    }

    const progressEventCount = Number(
      this.database.getScalar(
        `
          SELECT COUNT(*)
          FROM execution_events
          WHERE event_type = 'task-progress'
            AND execution_id IN (
              SELECT execution_id
              FROM task_executions
              WHERE status IN ('completed', 'failed', 'cancelled')
            )
        `,
      ) || 0,
    );

    const oldEventCount = Number(
      this.database.getScalar(
        `
          SELECT COUNT(*)
          FROM execution_events
          WHERE event_type != 'task-progress'
            AND occurred_at < ?
            AND execution_id IN (
              SELECT execution_id
              FROM task_executions
              WHERE status IN ('completed', 'failed', 'cancelled')
            )
        `,
        [eventCutoffIso],
      ) || 0,
    );

    const deletedEvents = progressEventCount + oldEventCount;

    const deletedSnapshots = Number(
      this.database.getScalar(
        `
          SELECT COUNT(*)
          FROM workflow_engine_snapshots
          WHERE instance_id IN (
            SELECT instance_id
            FROM workflow_instances
            WHERE status IN ('completed', 'failed', 'cancelled')
          )
        `,
      ) || 0,
    );

    const totalMutations =
      instancesToCompact.length +
      activitiesToCompact.length +
      progressRowsToSanitize.length +
      tasksToCompact.length +
      deletedEvents +
      deletedSnapshots;

    if (totalMutations === 0) {
      let vacuumed = false;
      let statsAfter = statsBefore;
      if (shouldVacuum && statsBefore.freelistCount > 0) {
        statsAfter = this.database.vacuum();
        vacuumed = true;
      }
      return {
        compactedInstances: 0,
        compactedActivities: 0,
        sanitizedProgressRows: 0,
        compactedTasks: 0,
        deletedEvents: 0,
        deletedSnapshots: 0,
        vacuumed,
        bytesBefore: statsBefore.approxBytes,
        bytesAfter: statsAfter.approxBytes,
        fileSizeBefore: statsBefore.fileSizeBytes,
        fileSizeAfter: statsAfter.fileSizeBytes,
      };
    }

    this.transaction(
      () => {
        for (const item of instancesToCompact) {
          this.database.run(
            `
              UPDATE workflow_instances
              SET metadata_json = ?
              WHERE instance_id = ?
            `,
            [item.nextMetadataJson, item.instanceId],
          );
        }

        for (const item of activitiesToCompact) {
          this.database.run(
            `
              UPDATE workflow_activity_states
              SET
                progress_json = ?,
                output_json = NULL,
                metadata_json = ?
              WHERE instance_id = ?
                AND activity_id = ?
                AND execution_id = ?
            `,
            [
              item.nextProgressJson,
              item.nextMetadataJson,
              item.instanceId,
              item.activityId,
              item.executionId,
            ],
          );
        }

        for (const item of progressRowsToSanitize) {
          this.database.run(
            `
              UPDATE workflow_activity_states
              SET progress_json = ?
              WHERE instance_id = ?
                AND activity_id = ?
                AND execution_id = ?
            `,
            [
              item.nextProgressJson,
              item.instanceId,
              item.activityId,
              item.executionId,
            ],
          );
        }

        for (const item of tasksToCompact) {
          this.database.run(
            `
              UPDATE task_executions
              SET
                input_json = ?,
                output_json = ?
              WHERE execution_id = ?
            `,
            [item.nextInputJson, item.nextOutputJson, item.executionId],
          );
        }

        if (progressEventCount > 0) {
          this.database.run(
            `
              DELETE FROM execution_events
              WHERE event_type = 'task-progress'
                AND execution_id IN (
                  SELECT execution_id
                  FROM task_executions
                  WHERE status IN ('completed', 'failed', 'cancelled')
                )
            `,
          );
        }

        if (oldEventCount > 0) {
          this.database.run(
            `
              DELETE FROM execution_events
              WHERE event_type != 'task-progress'
                AND occurred_at < ?
                AND execution_id IN (
                  SELECT execution_id
                  FROM task_executions
                  WHERE status IN ('completed', 'failed', 'cancelled')
                )
            `,
            [eventCutoffIso],
          );
        }

        if (deletedSnapshots > 0) {
          this.database.run(
            `
              DELETE FROM workflow_engine_snapshots
              WHERE instance_id IN (
                SELECT instance_id
                FROM workflow_instances
                WHERE status IN ('completed', 'failed', 'cancelled')
              )
            `,
          );
        }
      },
      { persist: !shouldVacuum },
    );

    let vacuumed = false;
    let statsAfter;
    if (shouldVacuum) {
      statsAfter = this.database.vacuum();
      vacuumed = true;
    } else {
      statsAfter = this.database.getDatabaseStats();
    }

    return {
      compactedInstances: instancesToCompact.length,
      compactedActivities: activitiesToCompact.length,
      sanitizedProgressRows: progressRowsToSanitize.length,
      compactedTasks: tasksToCompact.length,
      deletedEvents,
      deletedSnapshots,
      vacuumed,
      bytesBefore: statsBefore.approxBytes,
      bytesAfter: statsAfter.approxBytes,
      fileSizeBefore: statsBefore.fileSizeBytes,
      fileSizeAfter: statsAfter.fileSizeBytes,
    };
  }

  listWorkflowQueue(projectId) {
    if (!projectId) return [];
    return this.database
      .query(
        `
          SELECT *
          FROM workflow_queue
          WHERE project_id = ?
            AND status IN ('queued', 'paused')
          ORDER BY position ASC, created_at ASC
        `,
        [projectId],
      )
      .map(mapWorkflowQueueItem);
  }

  getWorkflowQueueItem(queueId) {
    if (!queueId) return null;
    return mapWorkflowQueueItem(
      this.database.get(
        `
          SELECT *
          FROM workflow_queue
          WHERE queue_id = ?
        `,
        [queueId],
      ),
    );
  }

  enqueueWorkflowQueueItem({
    queueId = createId('wfq'),
    projectId,
    projectDirectory,
    flowId,
    flowName,
    status = 'queued',
    pauseReason = null,
  }) {
    if (!projectId || !projectDirectory || !flowId) {
      throw new Error('enqueueWorkflowQueueItem cần projectId, projectDirectory và flowId.');
    }

    const existing = this.database.get(
      `
        SELECT *
        FROM workflow_queue
        WHERE project_id = ?
          AND flow_id = ?
          AND status IN ('queued', 'paused')
        LIMIT 1
      `,
      [projectId, flowId],
    );
    if (existing) {
      const err = new Error(`Flow "${flowName || flowId}" đã có trong hàng đợi.`);
      err.code = 'DUPLICATE_QUEUE_ITEM';
      throw err;
    }

    const now = new Date().toISOString();
    const maxRow = this.database.get(
      `
        SELECT COALESCE(MAX(position), 0) AS max_pos
        FROM workflow_queue
        WHERE project_id = ?
          AND status IN ('queued', 'paused')
      `,
      [projectId],
    );
    const nextPos = Number(maxRow?.max_pos || 0) + 1;

    this.database.run(
      `
        INSERT INTO workflow_queue (
          queue_id,
          project_id,
          project_directory,
          flow_id,
          flow_name,
          status,
          position,
          pause_reason,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        queueId,
        projectId,
        projectDirectory,
        flowId,
        String(flowName || flowId),
        status,
        nextPos,
        pauseReason,
        now,
        now,
      ],
    );

    return this.getWorkflowQueueItem(queueId);
  }

  removeWorkflowQueueItem(projectId, queueId) {
    if (!projectId || !queueId) return 0;
    const now = new Date().toISOString();
    const res = this.database.run(
      `
        UPDATE workflow_queue
        SET status = 'cancelled', updated_at = ?
        WHERE project_id = ?
          AND queue_id = ?
          AND status IN ('queued', 'paused')
      `,
      [now, projectId, queueId],
    );
    return res?.changes || 0;
  }

  clearWorkflowQueue(projectId) {
    if (!projectId) return 0;
    const now = new Date().toISOString();
    const res = this.database.run(
      `
        UPDATE workflow_queue
        SET status = 'cancelled', updated_at = ?
        WHERE project_id = ?
          AND status IN ('queued', 'paused')
      `,
      [now, projectId],
    );
    return res?.changes || 0;
  }

  pauseWorkflowQueue(projectId, pauseReason = null) {
    if (!projectId) return 0;
    const now = new Date().toISOString();
    const res = this.database.run(
      `
        UPDATE workflow_queue
        SET status = 'paused', pause_reason = ?, updated_at = ?
        WHERE project_id = ?
          AND status = 'queued'
      `,
      [pauseReason || null, now, projectId],
    );
    return res?.changes || 0;
  }

  resumeWorkflowQueue(projectId) {
    if (!projectId) return 0;
    const now = new Date().toISOString();
    const res = this.database.run(
      `
        UPDATE workflow_queue
        SET status = 'queued', pause_reason = NULL, updated_at = ?
        WHERE project_id = ?
          AND status = 'paused'
      `,
      [now, projectId],
    );
    return res?.changes || 0;
  }

  reorderWorkflowQueue(projectId, queueIds = []) {
    if (!projectId || !Array.isArray(queueIds) || queueIds.length === 0) {
      return this.listWorkflowQueue(projectId);
    }
    const now = new Date().toISOString();
    this.database.transaction(() => {
      let pos = 1;
      for (const qId of queueIds) {
        this.database.run(
          `
            UPDATE workflow_queue
            SET position = ?, updated_at = ?
            WHERE project_id = ?
              AND queue_id = ?
              AND status IN ('queued', 'paused')
          `,
          [pos, now, projectId, qId],
        );
        pos += 1;
      }
    });
    return this.listWorkflowQueue(projectId);
  }

  getNextQueuedWorkflowItem(projectId) {
    if (!projectId) return null;
    return mapWorkflowQueueItem(
      this.database.get(
        `
          SELECT *
          FROM workflow_queue
          WHERE project_id = ?
            AND status = 'queued'
          ORDER BY position ASC, created_at ASC
          LIMIT 1
        `,
        [projectId],
      ),
    );
  }

  markWorkflowQueueItemDispatched(queueId, instanceId = null) {
    if (!queueId) return null;
    const now = new Date().toISOString();
    this.database.run(
      `
        UPDATE workflow_queue
        SET status = 'dispatched',
            dispatched_instance_id = ?,
            updated_at = ?
        WHERE queue_id = ?
      `,
      [instanceId || null, now, queueId],
    );
    return this.getWorkflowQueueItem(queueId);
  }

  markWorkflowQueueItemSkipped(queueId, reason = null) {
    if (!queueId) return null;
    const now = new Date().toISOString();
    this.database.run(
      `
        UPDATE workflow_queue
        SET status = 'skipped',
            pause_reason = ?,
            updated_at = ?
        WHERE queue_id = ?
      `,
      [reason || null, now, queueId],
    );
    return this.getWorkflowQueueItem(queueId);
  }
}

module.exports = {
  TASK_EXECUTION_STATUSES,
  ARTIFACT_STATUSES,
  DurableExecutionStore,
  createId,
};
