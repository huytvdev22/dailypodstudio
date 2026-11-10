'use strict';

const crypto = require('node:crypto');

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
    bpmnSource: row.bpmn_source,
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

function mapWorkflowInstance(row) {
  if (!row) return null;

  return {
    instanceId: row.instance_id,
    projectContext: {
      projectId: row.project_id,
      projectDirectory:
        row.project_directory || null,
    },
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

class DurableExecutionStore {
  constructor({ database }) {
    if (!database) {
      throw new Error(
        'DurableExecutionStore cần DurableExecutionDatabase.',
      );
    }

    this.database = database;
  }

  transaction(operation) {
    return this.database.transaction(operation);
  }

  createWorkflowDefinition({
    definitionId,
    version,
    metadata = {},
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
          bpmn_source,
          bpmn_source_reference,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (definition_id, version)
        DO UPDATE SET
          metadata_json = excluded.metadata_json,
          bpmn_source = excluded.bpmn_source,
          bpmn_source_reference = excluded.bpmn_source_reference,
          updated_at = excluded.updated_at
      `,
      [
        definitionId,
        version,
        serializeJson(metadata),
        bpmnSource,
        bpmnSourceReference,
        now,
        now,
      ],
    );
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
    bpmnSource,
    metadata = {},
    basePublishedVersion = null,
  }) {
    const now = new Date().toISOString();
    const existing = this.getWorkflowDefinitionDraft(
      definitionId,
      draftVersion,
    );

    this.database.run(
      `
        INSERT INTO workflow_definition_drafts (
          definition_id,
          draft_version,
          name,
          description,
          bpmn_source,
          metadata_json,
          base_published_version,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (definition_id, draft_version)
        DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          bpmn_source = excluded.bpmn_source,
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

  createWorkflowInstance({
    instanceId,
    projectId,
    projectDirectory = null,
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
          definition_id,
          definition_version,
          status,
          started_at,
          project_directory,
          updated_at,
          metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        instanceId,
        projectId,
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
        serializeJson(error ?? current.error),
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
    status,
    limit = 100,
  } = {}) {
    const conditions = [];
    const parameters = [];

    if (projectId) {
      conditions.push('project_id = ?');
      parameters.push(projectId);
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
        version,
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
        serializeJson(metadata),
      ],
    );

    return {
      eventId,
      executionId,
      eventType,
      occurredAt,
      metadata,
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
}

module.exports = {
  TASK_EXECUTION_STATUSES,
  ARTIFACT_STATUSES,
  DurableExecutionStore,
  createId,
};
