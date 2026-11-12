'use strict';

const crypto = require('node:crypto');
const {
  WORKFLOW_ENGINE_EVENTS,
  WorkflowEnginePortError,
} = require('./workflow-engine-port.cjs');

const WORKFLOW_STATUSES = Object.freeze({
  CREATED: 'created',
  RUNNING: 'running',
  WAITING: 'waiting',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLING: 'cancelling',
  CANCELLED: 'cancelled',
  NEEDS_RECONCILIATION: 'needs-reconciliation',
});

const TERMINAL_WORKFLOW_STATUSES = new Set([
  WORKFLOW_STATUSES.COMPLETED,
  WORKFLOW_STATUSES.FAILED,
  WORKFLOW_STATUSES.CANCELLED,
]);

function normalizeProjectContext(projectContext) {
  const projectId = String(
    projectContext?.projectId || '',
  ).trim();
  const projectDirectory = String(
    projectContext?.projectDirectory || '',
  ).trim();

  if (!projectId || !projectDirectory) {
    throw new WorkflowEnginePortError(
      'Workflow cần Project Context đầy đủ.',
      {
        code: 'INVALID_WORKFLOW_PROJECT_CONTEXT',
      },
    );
  }

  return Object.freeze({
    projectId,
    projectDirectory,
  });
}

function serializeError(error) {
  if (!error) return null;

  return {
    name: error.name || 'Error',
    code:
      error.code ||
      'WORKFLOW_OPERATION_FAILED',
    message:
      error.message ||
      'Workflow operation failed.',
    details: error.details || null,
  };
}

function applyUserTaskOutputMappings(mappings, result) {
  if (
    !mappings ||
    typeof mappings !== 'object' ||
    Array.isArray(mappings)
  ) {
    return {};
  }

  const mapped = {};
  for (const [targetKey, mapping] of Object.entries(mappings)) {
    const normalizedTarget = String(targetKey || '').trim();
    if (!normalizedTarget || mapping === null || mapping === undefined) {
      continue;
    }

    if (typeof mapping === 'string') {
      const raw = mapping.trim();
      const pathExpression = raw.startsWith('=') ? raw.substring(1).trim() : raw;
      if (!pathExpression) continue;
      const pathSegments = pathExpression.split('.').filter(Boolean);
      let current = result;
      for (const seg of pathSegments) {
        current =
          current && typeof current === 'object' ? current[seg] : undefined;
      }
      mapped[normalizedTarget] =
        current !== undefined ? current : result[pathExpression];
    } else if (typeof mapping === 'object' && !Array.isArray(mapping)) {
      if (mapping.source === 'static') {
        mapped[normalizedTarget] = mapping.value;
      } else {
        const pathExpression = String(
          mapping.path || mapping.field || mapping.variable || '',
        ).trim();
        if (!pathExpression) {
          mapped[normalizedTarget] = result;
        } else {
          mapped[normalizedTarget] = pathExpression
            .split('.')
            .filter(Boolean)
            .reduce(
              (curr, seg) =>
                curr && typeof curr === 'object' ? curr[seg] : undefined,
              result,
            );
        }
      }
    }
  }

  return mapped;
}

class WorkflowManager {
  constructor({
    enginePort,
    store,
    definitionService = null,
    durableTaskRunner = null,
    automationExecutionGuard = null,
    projectManager = null,
    workflowPilotTaskMapper = null,
    logger = console,
    onStateChanged = null,
  }) {
    if (!enginePort || !store) {
      throw new WorkflowEnginePortError(
        'WorkflowManager cần Workflow Engine Port và Durable Execution Store.',
        {
          code: 'INVALID_WORKFLOW_MANAGER',
        },
      );
    }

    this.enginePort = enginePort;
    this.store = store;
    this.definitionService = definitionService;
    this.durableTaskRunner =
      durableTaskRunner;
    this.automationExecutionGuard =
      automationExecutionGuard;
    this.projectManager = projectManager;
    this.workflowPilotTaskMapper = workflowPilotTaskMapper;
    this.logger = logger;
    this.onStateChanged = onStateChanged;
    this.instancePolicies = new Map();
    this.snapshotQueue = new Map();

    this.unsubscribeEngine =
      this.enginePort.subscribe((event) => {
        void this.handleEngineEvent(event).catch(
          (error) => {
            this.logger.error(
              '[WorkflowManager] Không thể xử lý engine event:',
              error,
            );
          },
        );
      });
  }

  requireDefinitionService() {
    if (!this.definitionService) {
      throw new WorkflowEnginePortError(
        'BPMN Definition Service chưa được khởi tạo.',
        {
          code:
            'BPMN_DEFINITION_SERVICE_NOT_AVAILABLE',
        },
      );
    }

    return this.definitionService;
  }

  listDesignerDefinitions() {
    const published =
      this.store.listWorkflowDefinitions().map(
        (definition) => ({
          definitionId: definition.definitionId,
          name:
            definition.metadata?.name ||
            definition.definitionId,
          description:
            definition.metadata?.description || '',
          version: definition.version,
          status: 'published',
          isArchived: Boolean(definition.metadata?.isArchived),
          metadata: definition.metadata || {},
          bpmnSource: definition.bpmnSource,
          createdAt: definition.createdAt,
          updatedAt: definition.updatedAt,
        }),
      );
    const drafts =
      this.store.listWorkflowDefinitionDrafts().map((draft) => ({
        ...draft,
        isArchived: false,
      }));

    return [...drafts, ...published].sort(
      (left, right) =>
        String(right.updatedAt || '').localeCompare(
          String(left.updatedAt || ''),
        ),
    );
  }

  getDesignerDefinition({
    definitionId,
    version,
    status = 'published',
  }) {
    const normalizedDefinitionId = String(
      definitionId || '',
    ).trim();
    const normalizedVersion = Number(version);

    if (
      !normalizedDefinitionId ||
      !Number.isInteger(normalizedVersion) ||
      normalizedVersion <= 0
    ) {
      throw new WorkflowEnginePortError(
        'Definition ID và version không hợp lệ.',
        {
          code: 'INVALID_BPMN_DEFINITION_REFERENCE',
        },
      );
    }

    const definition =
      status === 'draft'
        ? this.store.getWorkflowDefinitionDraft(
            normalizedDefinitionId,
            normalizedVersion,
          )
        : this.store.getWorkflowDefinition(
            normalizedDefinitionId,
            normalizedVersion,
          );

    if (!definition) {
      throw new WorkflowEnginePortError(
        `Không tìm thấy BPMN definition "${normalizedDefinitionId}" version ${normalizedVersion}.`,
        {
          code: 'WORKFLOW_DEFINITION_NOT_FOUND',
        },
      );
    }

    return status === 'draft'
      ? definition
      : {
          ...definition,
          name:
            definition.metadata?.name ||
            definition.definitionId,
          description:
            definition.metadata?.description || '',
          status: 'published',
        };
  }

  async validateDesignerDefinition({
    definitionId,
    version,
    bpmnXml,
  }) {
    return this.requireDefinitionService()
      .validateDesignerDefinition({
        definitionId,
        version,
        bpmnXml,
        enginePort: this.enginePort,
      });
  }

  async saveDefinitionDraft({
    definitionId,
    draftVersion = null,
    name,
    description = '',
    bpmnXml,
    basePublishedVersion = null,
    metadata = {},
  }) {
    const normalizedDefinitionId = String(
      definitionId || '',
    ).trim();
    if (!normalizedDefinitionId) {
      throw new WorkflowEnginePortError(
        'Definition ID không được để trống.',
        { code: 'INVALID_BPMN_DEFINITION_REFERENCE' },
      );
    }
    const resolvedDraftVersion =
      Number(draftVersion) ||
      this.store.getNextWorkflowDefinitionVersion(
        normalizedDefinitionId,
      );

    // Kiểm tra cú pháp BPMN XML cơ bản
    await this.requireDefinitionService().parseDefinition(bpmnXml);

    let validationMetadata = {};
    try {
      const validation =
        await this.validateDesignerDefinition({
          definitionId: normalizedDefinitionId,
          version: resolvedDraftVersion,
          bpmnXml,
        });
      validationMetadata = {
        executableProcessIds: validation.executableProcessIds,
        activities: validation.activities,
        warnings: validation.warnings,
        unsupportedExtensions: validation.unsupportedExtensions,
        valid: true,
      };
    } catch (err) {
      // Cho phép lưu bản nháp đang thiết kế dở dang
      validationMetadata = {
        valid: false,
        draftStatus: 'draft-in-progress',
        validationError: err.message,
      };
    }

    return this.store.saveWorkflowDefinitionDraft({
      definitionId: normalizedDefinitionId,
      draftVersion: resolvedDraftVersion,
      name:
        String(name || '').trim() ||
        normalizedDefinitionId,
      description: String(description || '').trim(),
      bpmnSource: bpmnXml,
      basePublishedVersion:
        basePublishedVersion === null
          ? null
          : Number(basePublishedVersion),
      metadata: {
        ...metadata,
        validation: validationMetadata,
      },
    });
  }

  async createDraftFromPublished({
    definitionId,
    version,
  }) {
    const published = this.getDesignerDefinition({
      definitionId,
      version,
      status: 'published',
    });
    const nextVersion =
      this.store.getNextWorkflowDefinitionVersion(
        definitionId,
      );
    const existing =
      this.store.getWorkflowDefinitionDraft(
        definitionId,
        nextVersion,
      );

    if (existing) return existing;

    return this.store.saveWorkflowDefinitionDraft({
      definitionId,
      draftVersion: nextVersion,
      name: published.name,
      description: published.description,
      bpmnSource: published.bpmnSource,
      basePublishedVersion: published.version,
      metadata: {
        ...(published.metadata || {}),
        taskBindings: undefined,
        copiedFromPublishedVersion:
          published.version,
      },
    });
  }

  async publishDefinition({
    definitionId,
    draftVersion,
  }) {
    const draft = this.getDesignerDefinition({
      definitionId,
      version: draftVersion,
      status: 'draft',
    });
    const existingPublished =
      this.store.getWorkflowDefinition(
        definitionId,
        draftVersion,
      );

    if (existingPublished) {
      throw new WorkflowEnginePortError(
        `BPMN definition "${definitionId}" version ${draftVersion} đã được publish và là immutable.`,
        {
          code:
            'WORKFLOW_DEFINITION_VERSION_IMMUTABLE',
        },
      );
    }

    // 1. Kiểm tra tính hoàn chỉnh: Không publish workflow chỉ có Start Event hoặc thiếu End Event
    const { rootElement } = await this.requireDefinitionService().parseDefinition(draft.bpmnSource);
    const processes = (rootElement?.rootElements || []).filter(
      (element) => element.$type === 'bpmn:Process',
    );
    let hasEndEvent = false;
    let activityCount = 0;
    for (const process of processes) {
      for (const element of process.flowElements || []) {
        if (element.$type === 'bpmn:EndEvent') hasEndEvent = true;
        if (
          element.$type !== 'bpmn:StartEvent' &&
          element.$type !== 'bpmn:SequenceFlow'
        ) {
          activityCount++;
        }
      }
    }

    if (!hasEndEvent || activityCount === 0) {
      throw new WorkflowEnginePortError(
        'Không thể xuất bản Workflow: Workflow chưa hoàn chỉnh (cần ít nhất một bước thực thi và một End Event).',
        {
          code: 'BPMN_WORKFLOW_INCOMPLETE',
          details: {
            definitionId,
            draftVersion,
            hasEndEvent,
            activityCount,
          },
        },
      );
    }

    // 2. Runtime & Binding Validation
    const validation =
      await this.validateDesignerDefinition({
        definitionId,
        version: draftVersion,
        bpmnXml: draft.bpmnSource,
      });

    const published =
      await this.registerDefinition({
        definitionId,
        version: draftVersion,
        bpmnXml: draft.bpmnSource,
        taskBindings: validation.taskBindings,
        metadata: {
          ...(draft.metadata || {}),
          name: draft.name,
          description: draft.description,
          status: 'published',
          scenarioSnapshots:
            Object.fromEntries(
              Object.entries(
                validation.taskBindings,
              )
                .filter(
                  ([, binding]) =>
                    binding.taskType ===
                    'scenario.execute',
                )
                .map(
                  ([activityId, binding]) => [
                    activityId,
                    binding.scenarioSnapshot,
                  ],
                ),
            ),
        },
      });

    this.store.deleteWorkflowDefinitionDraft(
      definitionId,
      draftVersion,
    );

    return {
      ...published,
      status: 'published',
    };
  }

  deleteDefinitionDraft({ definitionId, draftVersion }) {
    const normalizedDefinitionId = String(definitionId || '').trim();
    const normalizedVersion = Number(draftVersion);
    if (!normalizedDefinitionId || !Number.isInteger(normalizedVersion)) {
      throw new WorkflowEnginePortError(
        'Definition ID và draft version không hợp lệ.',
        { code: 'INVALID_BPMN_DEFINITION_REFERENCE' },
      );
    }

    const draft = this.store.getWorkflowDefinitionDraft(
      normalizedDefinitionId,
      normalizedVersion,
    );
    if (!draft) {
      throw new WorkflowEnginePortError(
        `Không tìm thấy draft "${normalizedDefinitionId}" v${normalizedVersion}.`,
        { code: 'WORKFLOW_DEFINITION_NOT_FOUND' },
      );
    }

    this.store.deleteWorkflowDefinitionDraft(
      normalizedDefinitionId,
      normalizedVersion,
    );

    return {
      success: true,
      definitionId: normalizedDefinitionId,
      draftVersion: normalizedVersion,
    };
  }

  archiveWorkflow({ definitionId }) {
    const normalizedDefinitionId = String(definitionId || '').trim();
    if (!normalizedDefinitionId) {
      throw new WorkflowEnginePortError(
        'Definition ID là bắt buộc khi lưu trữ Workflow.',
        { code: 'INVALID_BPMN_DEFINITION_REFERENCE' },
      );
    }

    const definitions = this.store
      .listWorkflowDefinitions()
      .filter((def) => def.definitionId === normalizedDefinitionId);

    if (definitions.length === 0) {
      throw new WorkflowEnginePortError(
        `Workflow "${normalizedDefinitionId}" không tồn tại hoặc chưa được xuất bản.`,
        { code: 'WORKFLOW_DEFINITION_NOT_FOUND' },
      );
    }

    this.store.setWorkflowArchived(normalizedDefinitionId, true);

    return {
      success: true,
      definitionId: normalizedDefinitionId,
      isArchived: true,
    };
  }

  unarchiveWorkflow({ definitionId }) {
    const normalizedDefinitionId = String(definitionId || '').trim();
    if (!normalizedDefinitionId) {
      throw new WorkflowEnginePortError(
        'Definition ID là bắt buộc khi bỏ lưu trữ Workflow.',
        { code: 'INVALID_BPMN_DEFINITION_REFERENCE' },
      );
    }

    this.store.setWorkflowArchived(normalizedDefinitionId, false);

    return {
      success: true,
      definitionId: normalizedDefinitionId,
      isArchived: false,
    };
  }

  deleteWorkflow({ definitionId }) {
    const normalizedDefinitionId = String(definitionId || '').trim();
    if (!normalizedDefinitionId) {
      throw new WorkflowEnginePortError(
        'Definition ID là bắt buộc khi xóa Workflow.',
        { code: 'INVALID_BPMN_DEFINITION_REFERENCE' },
      );
    }

    // 1. Kiểm tra xem có Project nào đang được gán workflow này không
    if (
      this.projectManager &&
      typeof this.projectManager.getProjectsReferencingWorkflow === 'function'
    ) {
      const referencingProjects =
        this.projectManager.getProjectsReferencingWorkflow(
          normalizedDefinitionId,
        );
      if (referencingProjects.length > 0) {
        const projectNames = referencingProjects
          .map((p) => `"${p.name}"`)
          .join(', ');
        throw new WorkflowEnginePortError(
          `Không thể xóa vĩnh viễn Workflow "${normalizedDefinitionId}" vì đang được gán cho dự án (${projectNames}). Vui lòng gỡ gán hoặc chọn Lưu trữ (Archive).`,
          {
            code: 'WORKFLOW_IN_USE',
            details: {
              definitionId: normalizedDefinitionId,
              referencingProjects,
            },
          },
        );
      }
    }

    // 2. Kiểm tra xem có active execution hoặc execution history nào không
    const instanceCount =
      this.store.countWorkflowInstancesByDefinition(
        normalizedDefinitionId,
      );
    if (instanceCount > 0) {
      throw new WorkflowEnginePortError(
        `Không thể xóa vĩnh viễn Workflow "${normalizedDefinitionId}" vì đã có ${instanceCount} phiên thực thi trong lịch sử. Vui lòng chọn Lưu trữ (Archive) để bảo toàn dữ liệu kiểm toán.`,
        {
          code: 'WORKFLOW_HAS_EXECUTION_HISTORY',
          details: {
            definitionId: normalizedDefinitionId,
            instanceCount,
          },
        },
      );
    }

    // 3. Xóa hoàn toàn definitions và drafts
    this.store.deleteWorkflowDefinition(normalizedDefinitionId);

    return {
      success: true,
      definitionId: normalizedDefinitionId,
    };
  }

  async registerDefinition({
    definitionId,
    version,
    bpmnXml,
    metadata = {},
    taskBindings = {},
    sourceReference = null,
  }) {
    const validation =
      await this.enginePort.validateDefinition({
        definitionId,
        version,
        bpmnXml,
        taskBindings,
      });

    this.store.createWorkflowDefinition({
      definitionId,
      version,
      metadata: {
        ...metadata,
        taskBindings,
        validation: {
          executableProcessIds:
            validation.executableProcessIds,
          activities: validation.activities,
        },
      },
      bpmnSource: bpmnXml,
      bpmnSourceReference: sourceReference,
    });

    return this.store.getWorkflowDefinition(
      definitionId,
      version,
    );
  }

  async startAssignedWorkflow({
    projectId,
    variables = {},
    pilotConfiguration = null,
    metadata = {},
    instanceId = null,
  }) {
    const normalizedProjectId = String(projectId || '').trim();
    if (!normalizedProjectId) {
      throw new WorkflowEnginePortError(
        'Project ID là bắt buộc khi khởi chạy Assigned Workflow.',
        {
          code: 'INVALID_PROJECT_ID',
        },
      );
    }

    if (!this.projectManager) {
      throw new WorkflowEnginePortError(
        'ProjectManager chưa được cấu hình cho WorkflowManager.',
        {
          code: 'PROJECT_MANAGER_NOT_CONFIGURED',
        },
      );
    }

    // 1. Resolve project by ID independent of UI active project
    const project = this.projectManager.getProjectById(normalizedProjectId);
    const projectContext =
      this.projectManager.resolveProjectContext(normalizedProjectId);

    // 2. Resolve assigned definition
    if (
      !project.workflowDefinition ||
      !project.workflowDefinition.definitionId
    ) {
      throw new WorkflowEnginePortError(
        `Dự án "${project.name || normalizedProjectId}" chưa được gán Workflow nào. Vui lòng chọn và gán một Published Workflow trước khi chạy.`,
        {
          code: 'WORKFLOW_NOT_ASSIGNED',
          details: {
            projectId: normalizedProjectId,
          },
        },
      );
    }

    const definitionId = String(project.workflowDefinition.definitionId).trim();
    const definitionVersion = Math.max(
      1,
      Number(project.workflowDefinition.definitionVersion) || 1,
    );

    // 3. Verify definition exists and is published
    const definition = this.store.getWorkflowDefinition(
      definitionId,
      definitionVersion,
    );
    if (!definition?.bpmnSource) {
      throw new WorkflowEnginePortError(
        `Không tìm thấy published BPMN definition "${definitionId}" version ${definitionVersion} được gán cho dự án "${project.name || normalizedProjectId}".`,
        {
          code: 'WORKFLOW_DEFINITION_NOT_FOUND',
          details: {
            projectId: normalizedProjectId,
            definitionId,
            definitionVersion,
          },
        },
      );
    }

    // 4. Backwards compatibility for pilot workflows
    let workflowVariables = variables;
    if (
      (definitionId === 'daily-podcast-pilot' ||
        definitionId === 'podcast-pilot-e2e') &&
      pilotConfiguration &&
      this.workflowPilotTaskMapper
    ) {
      const prepared =
        this.workflowPilotTaskMapper.prepareStartVariables(pilotConfiguration);
      workflowVariables = {
        ...variables,
        ...prepared,
      };
    }

    // 5. Delegate to startWorkflow
    return this.startWorkflow({
      instanceId,
      projectContext,
      definitionId,
      definitionVersion,
      variables: workflowVariables,
      metadata: {
        ...metadata,
        assignedDefinitionId: definitionId,
        assignedDefinitionVersion: definitionVersion,
        startedVia: 'assigned-workflow',
      },
    });
  }

  async startWorkflow({
    projectContext,
    definitionId,
    definitionVersion,
    variables = {},
    metadata = {},
    taskBindings = null,
    instanceId = null,
  }) {
    const normalizedProjectContext =
      normalizeProjectContext(projectContext);

    // Guard: Prevent unauthorized definition override when project has an assigned workflow
    if (this.projectManager && normalizedProjectContext.projectId) {
      try {
        const project = this.projectManager.getProjectById(
          normalizedProjectContext.projectId,
        );
        const assignedDefinitionId = String(
          project.workflowDefinition?.definitionId || 'daily-podcast-pilot',
        ).trim();
        const assignedDefinitionVersion = Math.max(
          1,
          Number(project.workflowDefinition?.definitionVersion) || 1,
        );

        const isMatchingAssignment =
          assignedDefinitionId === definitionId &&
          assignedDefinitionVersion === Number(definitionVersion);

        if (!isMatchingAssignment) {
          const isExplicitOverride =
            metadata?.allowDefinitionOverride === true ||
            metadata?.allowOverride === true ||
            metadata?.testRun === true;

          if (!isExplicitOverride) {
            throw new WorkflowEnginePortError(
              `Dự án "${project.name || normalizedProjectContext.projectId}" đang được gán workflow "${assignedDefinitionId}" v${assignedDefinitionVersion}. Yêu cầu chạy workflow "${definitionId}" v${definitionVersion} bị từ chối vì không khớp assignment.`,
              {
                code: 'WORKFLOW_ASSIGNMENT_MISMATCH',
                details: {
                  projectId: normalizedProjectContext.projectId,
                  assignedDefinitionId,
                  assignedDefinitionVersion,
                  requestedDefinitionId: definitionId,
                  requestedDefinitionVersion: definitionVersion,
                },
              },
            );
          }
        }
      } catch (error) {
        if (error?.code === 'WORKFLOW_ASSIGNMENT_MISMATCH') {
          throw error;
        }
      }
    }

    const definition =
      this.store.getWorkflowDefinition(
        definitionId,
        definitionVersion,
      );

    if (!definition?.bpmnSource) {
      throw new WorkflowEnginePortError(
        `Không tìm thấy BPMN definition "${definitionId}" version ${definitionVersion}.`,
        {
          code: 'WORKFLOW_DEFINITION_NOT_FOUND',
        },
      );
    }

    const startConfiguration =
      await this.getStartConfiguration({
        definitionId,
        definitionVersion,
      });
    const normalizedStartVariables =
      this.normalizeStartVariables({
        startForm: startConfiguration.startForm,
        variables,
      });

    const activeInstance =
      this.store.getActiveWorkflowInstanceByProject(
        normalizedProjectContext.projectId,
      );

    if (activeInstance) {
      throw new WorkflowEnginePortError(
        `Project "${normalizedProjectContext.projectId}" đã có active workflow "${activeInstance.instanceId}".`,
        {
          code: 'PROJECT_ALREADY_HAS_ACTIVE_WORKFLOW',
          details: {
            activeInstanceId:
              activeInstance.instanceId,
            activeStatus: activeInstance.status,
          },
        },
      );
    }

    const automationOwner =
      this.automationExecutionGuard?.getOwner();

    if (
      automationOwner &&
      automationOwner.projectId !==
        normalizedProjectContext.projectId
    ) {
      throw new WorkflowEnginePortError(
        `Project "${automationOwner.projectId}" đang sở hữu quyền automation.`,
        {
          code: 'AUTOMATION_OWNED_BY_ANOTHER_PROJECT',
          details: {
            owner: automationOwner,
          },
        },
      );
    }

    const normalizedInstanceId =
      String(instanceId || '').trim() ||
      `workflow_${crypto.randomUUID()}`;
    const resolvedTaskBindings =
      taskBindings ||
      startConfiguration.taskBindings ||
      {};
    const startSnapshot = {
      definitionId,
      definitionVersion,
      createdAt: new Date().toISOString(),
      startForm: startConfiguration.startForm,
      taskBindings: resolvedTaskBindings,
      variables: normalizedStartVariables,
    };

    this.store.transaction(() => {
      this.store.createWorkflowInstance({
        instanceId: normalizedInstanceId,
        projectId:
          normalizedProjectContext.projectId,
        projectDirectory:
          normalizedProjectContext.projectDirectory,
        definitionId,
        definitionVersion,
        status: WORKFLOW_STATUSES.CREATED,
        metadata: {
          ...metadata,
          taskBindings: resolvedTaskBindings,
          startConfigurationSnapshot:
            startSnapshot,
        },
      });
    });

    this.instancePolicies.set(
      normalizedInstanceId,
      {
        definitionId,
        definitionVersion,
        projectContext:
          normalizedProjectContext,
        taskBindings: resolvedTaskBindings,
      },
    );

    try {
      this.store.updateWorkflowInstanceStatus(
        normalizedInstanceId,
        WORKFLOW_STATUSES.RUNNING,
      );

      const engineState =
        await this.enginePort.startInstance({
          instanceId: normalizedInstanceId,
          definitionId,
          definitionVersion,
          bpmnXml: definition.bpmnSource,
          projectContext:
            normalizedProjectContext,
          taskBindings: resolvedTaskBindings,
          variables:
            normalizedStartVariables,
        });

      await this.persistEngineState(
        normalizedInstanceId,
        engineState,
      );

      return this.getWorkflowState(
        normalizedInstanceId,
      );
    } catch (error) {
      this.store.updateWorkflowInstanceStatus(
        normalizedInstanceId,
        WORKFLOW_STATUSES.FAILED,
        {
          error: serializeError(error),
          ended: true,
        },
      );
      throw error;
    }
  }

  async getStartConfiguration({
    definitionId,
    definitionVersion,
  }) {
    const definition =
      this.store.getWorkflowDefinition(
        definitionId,
        definitionVersion,
      );

    if (!definition?.bpmnSource) {
      throw new WorkflowEnginePortError(
        `Không tìm thấy BPMN definition "${definitionId}" version ${definitionVersion}.`,
        {
          code: 'WORKFLOW_DEFINITION_NOT_FOUND',
        },
      );
    }

    if (!this.definitionService) {
      return {
        definitionId,
        definitionVersion,
        definitionName:
          definition.metadata?.name ||
          definitionId,
        taskBindings:
          definition.metadata?.taskBindings ||
          {},
        startForm: {
          version: 1,
          groups: [],
          fieldCount: 0,
          startFieldCount: 0,
        },
      };
    }

    try {
      const extracted =
        await this.definitionService
          .extractTaskBindings(
            definition.bpmnSource,
          );

      return {
        definitionId,
        definitionVersion,
        definitionName:
          definition.metadata?.name ||
          definitionId,
        taskBindings: extracted.taskBindings,
        startForm: extracted.startForm,
      };
    } catch (error) {
      if (
        definition.metadata?.taskBindings &&
        Object.keys(definition.metadata.taskBindings).length > 0
      ) {
        return {
          definitionId,
          definitionVersion,
          definitionName:
            definition.metadata?.name ||
            definitionId,
          taskBindings:
            definition.metadata.taskBindings,
          startForm: {
            version: 1,
            groups: [],
            fieldCount: 0,
            startFieldCount: 0,
          },
        };
      }
      throw error;
    }
  }

  normalizeStartVariables({
    startForm,
    variables,
  }) {
    const source =
      variables &&
      typeof variables === 'object' &&
      !Array.isArray(variables)
        ? variables
        : {};
    const submitted =
      source.startFormValues &&
      typeof source.startFormValues === 'object' &&
      !Array.isArray(source.startFormValues)
        ? source.startFormValues
        : {};
    const normalizedValues = {};

    for (const group of startForm?.groups || []) {
      const groupValues =
        submitted[group.activityId] &&
        typeof submitted[group.activityId] ===
          'object' &&
        !Array.isArray(
          submitted[group.activityId],
        )
          ? submitted[group.activityId]
          : {};
      const normalizedGroup = {};

      for (const field of group.fields || []) {
        if (!field.collectAtStart) continue;

        const rawValue =
          groupValues[field.name] ??
          field.defaultValue ??
          (field.type === 'list' ? [] : '');
        const empty =
          rawValue === null ||
          rawValue === undefined ||
          (typeof rawValue === 'string' &&
            !rawValue.trim()) ||
          (Array.isArray(rawValue) &&
            rawValue.length === 0);

        if (field.required && empty) {
          throw new WorkflowEnginePortError(
            `"${field.label}" là trường bắt buộc của Service Task "${group.activityName}".`,
            {
              code:
                'INVALID_WORKFLOW_START_FORM',
              details: {
                activityId:
                  group.activityId,
                scenarioId:
                  group.scenarioId,
                field: field.name,
                validation: 'required',
              },
            },
          );
        }

        let value = rawValue;
        if (
          field.type === 'number' &&
          !empty
        ) {
          value = Number(rawValue);
          if (!Number.isFinite(value)) {
            throw new WorkflowEnginePortError(
              `"${field.label}" phải là số hợp lệ.`,
              {
                code:
                  'INVALID_WORKFLOW_START_FORM',
                details: {
                  activityId:
                    group.activityId,
                  field: field.name,
                  validation: 'number',
                },
              },
            );
          }
        }

        const validation =
          field.validation || {};
        const comparableLength =
          typeof value === 'string' ||
          Array.isArray(value)
            ? value.length
            : null;

        if (
          comparableLength !== null &&
          Number.isFinite(
            Number(validation.minLength),
          ) &&
          comparableLength <
            Number(validation.minLength)
        ) {
          throw new WorkflowEnginePortError(
            `"${field.label}" phải có ít nhất ${validation.minLength} ký tự hoặc phần tử.`,
            {
              code:
                'INVALID_WORKFLOW_START_FORM',
              details: {
                activityId:
                  group.activityId,
                field: field.name,
                validation: 'minLength',
              },
            },
          );
        }

        if (
          field.type === 'number' &&
          !empty &&
          Number.isFinite(
            Number(validation.min),
          ) &&
          value < Number(validation.min)
        ) {
          throw new WorkflowEnginePortError(
            `"${field.label}" phải lớn hơn hoặc bằng ${validation.min}.`,
            {
              code:
                'INVALID_WORKFLOW_START_FORM',
              details: {
                activityId:
                  group.activityId,
                field: field.name,
                validation: 'min',
              },
            },
          );
        }

        normalizedGroup[field.name] =
          value;
      }

      normalizedValues[group.activityId] =
        normalizedGroup;
    }

    return {
      ...source,
      startFormValues: normalizedValues,
    };
  }

  async completeUserTask({
    instanceId,
    activityId,
    executionId = null,
    decision,
    variables = {},
    submissionId = null,
    actor = 'user',
  }) {
    const workflowInstance =
      this.requireWorkflowInstance(instanceId);
    const normalizedSubmissionId =
      String(submissionId || '').trim() ||
      `user-task:${instanceId}:${activityId}:${executionId || activityId}:${String(
        decision || '',
      )
        .trim()
        .toLowerCase()}`;
    const existingAction =
      this.store.getWorkflowUserActionBySubmissionId(
        normalizedSubmissionId,
      );

    if (existingAction) {
      if (
        existingAction.instanceId ===
          instanceId &&
        existingAction.activityId ===
          activityId &&
        existingAction.executionId ===
          (executionId || null)
      ) {
        return this.getWorkflowState(
          instanceId,
        );
      }

      throw new WorkflowEnginePortError(
        `Submission "${normalizedSubmissionId}" đã được sử dụng cho một User Task khác.`,
        {
          code:
            'WORKFLOW_USER_TASK_SUBMISSION_CONFLICT',
        },
      );
    }

    if (
      workflowInstance.status !==
      WORKFLOW_STATUSES.WAITING
    ) {
      throw new WorkflowEnginePortError(
        `Workflow "${instanceId}" không ở trạng thái waiting.`,
        {
          code: 'WORKFLOW_NOT_WAITING',
          details: {
            status: workflowInstance.status,
          },
        },
      );
    }

    const normalizedDecision = String(
      decision || '',
    )
      .trim()
      .toLowerCase();

    if (
      normalizedDecision !== 'approve' &&
      normalizedDecision !== 'reject' &&
      normalizedDecision !== 'return'
    ) {
      throw new WorkflowEnginePortError(
        'User Task decision phải là approve, reject hoặc return.',
        {
          code: 'INVALID_USER_TASK_DECISION',
        },
      );
    }

    const waitingActivity =
      this.store
        .listWaitingActivities(instanceId)
        .find(
          (activity) =>
            activity.activityId ===
              activityId &&
            (!executionId ||
              activity.executionId ===
                executionId) &&
            activity.type ===
              'bpmn:UserTask',
        );

    if (!waitingActivity) {
      throw new WorkflowEnginePortError(
        `User Task "${activityId}" không còn ở trạng thái Waiting for Human.`,
        {
          code:
            'WORKFLOW_USER_TASK_NOT_WAITING',
          details: {
            instanceId,
            activityId,
            executionId,
          },
        },
      );
    }

    const definition = this.store.getWorkflowDefinition(
      workflowInstance.definitionId,
      workflowInstance.definitionVersion,
    );
    const taskBinding =
      workflowInstance.metadata?.taskBindings?.[activityId] ||
      definition?.metadata?.taskBindings?.[activityId] ||
      null;
    const outputMappings = taskBinding?.outputMappings || null;

    let existingVariables = {};
    try {
      const currentState = this.enginePort.getExecutionState(instanceId);
      existingVariables = currentState?.variables || {};
    } catch (_error) {
      // Fallback
    }
    const existingUserTasks =
      existingVariables.userTasks &&
      typeof existingVariables.userTasks === 'object' &&
      !Array.isArray(existingVariables.userTasks)
        ? existingVariables.userTasks
        : {};

    const isApproved = normalizedDecision === 'approve';
    const userTaskResult = {
      activityId,
      decision: normalizedDecision,
      approved: isApproved,
      actor,
      submittedAt: new Date().toISOString(),
      ...(variables &&
      typeof variables === 'object' &&
      !Array.isArray(variables)
        ? variables
        : {}),
    };

    const mappedVariables = applyUserTaskOutputMappings(
      outputMappings,
      userTaskResult,
    );

    const signalVariables = {
      ...variables,
      [activityId]: userTaskResult,
      userTasks: {
        ...existingUserTasks,
        [activityId]: userTaskResult,
      },
      ...mappedVariables,
      reviewApproved: isApproved,
      reviewDecision: normalizedDecision,
      manualTaskResult: userTaskResult,
    };

    const nextState =
      await this.enginePort.signalActivity(
        instanceId,
        {
          activityId,
          executionId,
          variables: signalVariables,
        },
      );

    this.store.transaction(() => {
      this.store.createWorkflowUserAction({
        instanceId,
        activityId,
        executionId:
          waitingActivity.executionId ||
          executionId,
        actionType:
          'user-task-completed',
        decision:
          normalizedDecision,
        submissionId:
          normalizedSubmissionId,
        actor,
        input: variables,
        result: {
          nextStatus:
            nextState.status,
        },
        metadata: {
          activityName:
            waitingActivity.name,
          activityType:
            waitingActivity.type,
        },
      });
    });

    await this.persistEngineState(
      instanceId,
      nextState,
    );

    return this.getWorkflowState(instanceId);
  }

  async retryTaskExecution({
    instanceId,
    executionId,
    submissionId = null,
    actor = 'user',
    reason = '',
    sideEffectReconciled = false,
  }) {
    const instance =
      this.requireWorkflowInstance(instanceId);
    const original =
      this.store.getTaskExecution(
        executionId,
      );

    if (
      !original ||
      original.processInstanceId !==
        instanceId
    ) {
      throw new WorkflowEnginePortError(
        `Task execution "${executionId}" không thuộc workflow "${instanceId}".`,
        {
          code:
            'WORKFLOW_TASK_EXECUTION_NOT_FOUND',
        },
      );
    }

    if (original.status === 'completed') {
      throw new WorkflowEnginePortError(
        'Completed Task không được retry.',
        {
          code:
            'WORKFLOW_COMPLETED_TASK_RETRY_FORBIDDEN',
        },
      );
    }

    if (
      ![
        'failed',
        'interrupted',
        'needs-reconciliation',
      ].includes(original.status)
    ) {
      throw new WorkflowEnginePortError(
        `Task trạng thái "${original.status}" chưa đủ điều kiện retry.`,
        {
          code:
            'WORKFLOW_TASK_RETRY_NOT_ALLOWED',
        },
      );
    }

    if (
      original.status === 'needs-reconciliation' &&
      !sideEffectReconciled
    ) {
      throw new WorkflowEnginePortError(
        'Không thể retry Task khi chưa đối soát side effect. Idempotency key mới không bảo đảm an toàn khi tác vụ cũ có thể đã sinh tác động ngoài hoặc hỏng artifact.',
        {
          code: 'WORKFLOW_RECONCILIATION_RETRY_BLOCKED',
          details: {
            instanceId,
            executionId,
            status: original.status,
            reconciliationRequired: true,
            sideEffectStatus: 'unknown',
          },
        },
      );
    }

    if (!this.durableTaskRunner) {
      throw new WorkflowEnginePortError(
        'Durable Task Runner chưa được cấu hình cho Workflow Manager.',
        {
          code:
            'DURABLE_TASK_RUNNER_NOT_AVAILABLE',
        },
      );
    }

    const normalizedSubmissionId =
      String(submissionId || '').trim() ||
      `retry:${executionId}:${original.attempt + 1}`;
    const existingAction =
      this.store.getWorkflowUserActionBySubmissionId(
        normalizedSubmissionId,
      );

    if (existingAction) {
      return this.getWorkflowDashboard(
        instanceId,
      );
    }

    const nextAttempt =
      original.attempt + 1;
    const nextExecutionId =
      `${executionId}:attempt:${nextAttempt}`;
    const nextIdempotencyKey =
      `${original.idempotencyKey}:attempt:${nextAttempt}`;
    const lease =
      this.automationExecutionGuard?.acquire(
        {
          ...instance.projectContext,
          kind: 'workflow-task-retry',
        },
      );

    try {
      const result =
        await this.durableTaskRunner.execute({
          executionId:
            nextExecutionId,
          idempotencyKey:
            nextIdempotencyKey,
          taskType:
            original.taskType,
          projectContext:
            original.projectContext,
          input: original.input,
          processInstanceId:
            instanceId,
          activityId:
            original.activityId,
          attempt: nextAttempt,
        });

      this.store.transaction(() => {
        this.store.createWorkflowUserAction({
          instanceId,
          activityId:
            original.activityId,
          executionId:
            nextExecutionId,
          actionType:
            'task-retry',
          decision: 'retry',
          submissionId:
            normalizedSubmissionId,
          actor,
          input: {
            reason,
            originalExecutionId:
              executionId,
          },
          result: {
            status:
              result.durable?.status ||
              'completed',
            output: result.output,
          },
          metadata: {
            attempt: nextAttempt,
            originalIdempotencyKey:
              original.idempotencyKey,
            idempotencyKey:
              nextIdempotencyKey,
          },
        });
        this.store.upsertWorkflowActivityState({
          instanceId,
          activityId:
            original.activityId ||
            original.taskType,
          executionId:
            nextExecutionId,
          type: 'bpmn:ServiceTask',
          name:
            original.activityId ||
            original.taskType,
          taskType:
            original.taskType,
          status:
            result.durable?.status ||
            'completed',
          output: result.output,
          metadata: {
            source: 'manual-retry',
            attempt: nextAttempt,
            originalExecutionId:
              executionId,
            idempotencyKey:
              nextIdempotencyKey,
          },
          endedAt:
            new Date().toISOString(),
        });
      });

      if (
        result.durable?.status === 'completed' ||
        result.output
      ) {
        await this.resumeWorkflowActivation(instanceId);
      }

      return this.getWorkflowDashboard(
        instanceId,
      );
    } finally {
      lease?.release();
    }
  }

  inspectTaskReconciliation({
    instanceId,
    executionId,
  }) {
    this.requireWorkflowInstance(instanceId);
    const execution =
      this.store.getTaskExecution(
        executionId,
      );

    if (
      !execution ||
      execution.processInstanceId !==
        instanceId
    ) {
      throw new WorkflowEnginePortError(
        `Task execution "${executionId}" không thuộc workflow "${instanceId}".`,
        {
          code:
            'WORKFLOW_TASK_EXECUTION_NOT_FOUND',
        },
      );
    }

    const artifacts =
      this.durableTaskRunner
        ? this.durableTaskRunner
            .validateExecutionArtifacts(
              executionId,
            )
        : this.store.listArtifactsByExecution(
            executionId,
          );
    const validArtifacts =
      artifacts.filter(
        (artifact) =>
          artifact.status === 'committed',
      );
    const invalidArtifacts =
      artifacts.filter(
        (artifact) =>
          artifact.status !== 'committed',
      );
    const hasUnresolvedSideEffect =
      execution.status === 'needs-reconciliation' ||
      invalidArtifacts.length > 0;

    return {
      execution,
      artifacts,
      validArtifacts,
      invalidArtifacts,
      output: execution.output,
      canConfirm:
        Boolean(execution.output) &&
        invalidArtifacts.length === 0,
      canRetry:
        ['failed', 'interrupted'].includes(execution.status) ||
        (execution.status === 'needs-reconciliation' && !hasUnresolvedSideEffect),
      sideEffectStatus: hasUnresolvedSideEffect ? 'unresolved' : 'clean',
      reconciliationWarning: hasUnresolvedSideEffect
        ? 'Side effect của task chưa được xác định hoặc có artifact không hợp lệ. Phải đối soát trước khi retry; không được coi idempotency key mới là an toàn.'
        : null,
      automaticRetry: false,
    };
  }

  async confirmTaskReconciliation({
    instanceId,
    executionId,
    submissionId = null,
    actor = 'user',
    note = '',
  }) {
    const normalizedSubmissionId =
      String(submissionId || '').trim() ||
      `reconcile-confirm:${executionId}`;
    const existingAction =
      this.store.getWorkflowUserActionBySubmissionId(
        normalizedSubmissionId,
      );

    /*
     * Kiểm tra idempotency trước trạng thái execution. Lần submit đầu đã
     * chuyển Needs Reconciliation thành Completed, vì vậy duplicate submit
     * cùng submissionId phải trả kết quả hiện có thay vì báo sai trạng thái.
     */
    if (existingAction) {
      if (
        existingAction.instanceId ===
          instanceId &&
        existingAction.executionId ===
          executionId &&
        existingAction.actionType ===
          'reconciliation-confirmed'
      ) {
        return this.getWorkflowDashboard(
          instanceId,
        );
      }

      throw new WorkflowEnginePortError(
        `Submission "${normalizedSubmissionId}" đã được sử dụng cho một reconciliation action khác.`,
        {
          code:
            'WORKFLOW_RECONCILIATION_SUBMISSION_CONFLICT',
        },
      );
    }

    const report =
      this.inspectTaskReconciliation({
        instanceId,
        executionId,
      });

    if (
      report.execution.status !==
      'needs-reconciliation'
    ) {
      throw new WorkflowEnginePortError(
        'Chỉ Task Needs Reconciliation mới được xác nhận.',
        {
          code:
            'WORKFLOW_TASK_NOT_IN_RECONCILIATION',
        },
      );
    }

    if (!report.canConfirm) {
      throw new WorkflowEnginePortError(
        'Không thể xác nhận vì output hoặc artifact/manifest chưa hợp lệ.',
        {
          code:
            'WORKFLOW_RECONCILIATION_CONFIRMATION_UNSAFE',
          details: {
            invalidArtifactIds:
              report.invalidArtifacts.map(
                (artifact) =>
                  artifact.artifactId,
              ),
            hasOutput: Boolean(
              report.output,
            ),
          },
        },
      );
    }

    this.store.transaction(() => {
      this.store.markTaskCompleted(
        executionId,
        report.output,
      );
      this.store.appendExecutionEvent({
        executionId,
        eventType:
          'reconciliation-confirmed',
        metadata: {
          actor,
          note,
          artifactIds:
            report.validArtifacts.map(
              (artifact) =>
                artifact.artifactId,
            ),
        },
      });
      this.store.createWorkflowUserAction({
        instanceId,
        activityId:
          report.execution.activityId,
        executionId,
        actionType:
          'reconciliation-confirmed',
        decision: 'confirm-output',
        submissionId:
          normalizedSubmissionId,
        actor,
        input: {
          note,
        },
        result: {
          status: 'completed',
          output: report.output,
        },
        metadata: {
          artifactIds:
            report.validArtifacts.map(
              (artifact) =>
                artifact.artifactId,
            ),
        },
      });
      this.store.upsertWorkflowActivityState({
        instanceId,
        activityId:
          report.execution.activityId ||
          report.execution.taskType,
        executionId,
        type: 'bpmn:ServiceTask',
        name:
          report.execution.activityId ||
          report.execution.taskType,
        taskType:
          report.execution.taskType,
        status: 'completed',
        output: report.output,
        metadata: {
          source:
            'manual-reconciliation',
          reconciledBy: actor,
          artifactIds:
            report.validArtifacts.map(
              (artifact) =>
                artifact.artifactId,
            ),
        },
        endedAt:
          new Date().toISOString(),
      });
    });

    await this.resumeWorkflowActivation(instanceId);

    return this.getWorkflowDashboard(
      instanceId,
    );
  }

  async resumeWorkflowActivation(instanceId) {
    const instance = this.requireWorkflowInstance(instanceId);
    const definition = this.store.getWorkflowDefinition(
      instance.definitionId,
      instance.definitionVersion,
    );

    let isLoaded = false;
    if (typeof this.enginePort.hasInstance === 'function') {
      isLoaded = this.enginePort.hasInstance(instanceId);
    } else {
      try {
        this.enginePort.getExecutionState(instanceId);
        isLoaded = true;
      } catch (_error) {
        isLoaded = false;
      }
    }

    if (!isLoaded && definition) {
      const snapshot =
        this.store.getLatestWorkflowEngineSnapshot(instanceId);
      if (snapshot) {
        const taskBindings =
          instance.metadata?.taskBindings ||
          definition.metadata?.taskBindings ||
          {};
        this.instancePolicies.set(instanceId, {
          definitionId: instance.definitionId,
          definitionVersion: instance.definitionVersion,
          projectContext: normalizeProjectContext(
            instance.projectContext,
          ),
          taskBindings,
        });

        await this.enginePort.recoverInstance({
          instanceId: instance.instanceId,
          definitionId: instance.definitionId,
          definitionVersion: instance.definitionVersion,
          bpmnXml: definition.bpmnSource,
          projectContext: instance.projectContext,
          taskBindings,
          engineState: snapshot.engineState,
        });
      }
    }

    this.store.updateWorkflowInstanceStatus(
      instanceId,
      WORKFLOW_STATUSES.RUNNING,
    );

    if (typeof this.enginePort.resumeInstance === 'function') {
      try {
        const nextState =
          await this.enginePort.resumeInstance(instanceId);
        if (nextState) {
          const finalStatus =
            nextState.waitingActivities?.length > 0
              ? WORKFLOW_STATUSES.WAITING
              : this.mapEngineStatus(nextState.status);
          await this.persistEngineState(
            instanceId,
            nextState,
            finalStatus,
          );
        }
      } catch (resumeError) {
        this.logger.warn(
          `[WorkflowManager] resumeInstance sau retry/confirm trả về lỗi hoặc dừng:`,
          resumeError,
        );
      }
    }

    if (typeof this.onStateChanged === 'function') {
      try {
        this.onStateChanged(this.getWorkflowState(instanceId));
      } catch (_error) {
        // Safe notification
      }
    }
  }

  getRuntimeInputForms(instanceId) {
    this.requireWorkflowInstance(instanceId);

    return this.store.listRuntimeInputs(
      instanceId,
      'waiting',
    );
  }

  getWorkflowDashboard(instanceId) {
    const instance =
      this.requireWorkflowInstance(instanceId);
    const definition =
      this.store.getWorkflowDefinition(
        instance.definitionId,
        instance.definitionVersion,
      );
    const persistedActivities =
      this.store.listWorkflowActivityStates(
        instanceId,
      );
    const taskExecutions =
      this.store.listTaskExecutions({
        processInstanceId: instanceId,
        limit: 1000,
      });
    const waitingActivities =
      this.store.listWaitingActivities(
        instanceId,
      );
    const activityDefinitions =
      definition?.metadata?.validation
        ?.activities || [];
    const activityStates = new Map();

    for (const activity of activityDefinitions) {
      const activityId = String(
        activity?.activityId || '',
      ).trim();
      if (!activityId) continue;

      activityStates.set(activityId, {
        instanceId,
        activityId,
        executionId: null,
        type: activity.type || null,
        name:
          activity.name || activityId,
        taskType:
          instance.metadata
            ?.taskBindings?.[activityId]
            ?.taskType || null,
        status: 'pending',
        progress: null,
        input: null,
        output: null,
        error: null,
        artifacts: [],
        attempts: [],
        metadata: {
          source: 'bpmn-definition',
        },
        startedAt: null,
        endedAt: null,
        durationMs: null,
        createdAt: instance.startedAt,
        updatedAt: instance.updatedAt,
      });
    }

    for (const activity of persistedActivities) {
      const activityId = activity.activityId;
      const current = activityStates.get(activityId);

      if (current) {
        current.type = activity.type || current.type;
        current.name = activity.name || current.name;
        current.taskType = activity.taskType || current.taskType;
        current.status = activity.status;
        current.startedAt = activity.startedAt || current.startedAt;
        current.endedAt = activity.endedAt || current.endedAt;
        current.executionId = activity.executionId || current.executionId;
        current.error = activity.error || current.error;
        current.updatedAt = activity.updatedAt || current.updatedAt;
      } else {
        activityStates.set(activityId, {
          ...activity,
          input: null,
          output: null,
          artifacts: [],
          attempts: [],
          durationMs: null,
        });
      }
    }

    for (const waiting of waitingActivities) {
      const activityId = waiting.activityId;
      const executionId =
        waiting.executionId ||
        waiting.activityId;
      const current =
        activityStates.get(activityId);

      if (current) {
        current.executionId = executionId;
        current.type = waiting.type || current.type;
        current.name = waiting.name || current.name;
        current.taskType =
          waiting.taskType ||
          current.taskType ||
          instance.metadata
            ?.taskBindings?.[activityId]
            ?.taskType ||
          null;
        current.status = 'waiting';
        current.metadata = {
          ...(current.metadata || {}),
          ...(waiting.metadata || {}),
          source: 'workflow-waiting-state',
        };
        current.updatedAt = waiting.updatedAt || current.updatedAt;
      } else {
        activityStates.set(activityId, {
          instanceId,
          activityId,
          executionId,
          type: waiting.type,
          name: waiting.name,
          taskType:
            waiting.taskType ||
            instance.metadata
              ?.taskBindings?.[activityId]
              ?.taskType ||
            null,
          status: 'waiting',
          progress: null,
          input: null,
          output: null,
          error: null,
          artifacts: [],
          attempts: [],
          metadata: {
            ...(waiting.metadata || {}),
            source: 'workflow-waiting-state',
          },
          startedAt: null,
          endedAt: null,
          durationMs: null,
          createdAt: waiting.createdAt,
          updatedAt: waiting.updatedAt,
        });
      }
    }

    for (const execution of taskExecutions) {
      const events =
        this.store.listExecutionEvents(
          execution.executionId,
        );
      const progressEvent = [...events]
        .reverse()
        .find(
          (event) =>
            event.eventType ===
            'task-progress',
        );
      const artifacts =
        this.store.listArtifactsByExecution(
          execution.executionId,
        );
      const activityId =
        execution.activityId ||
        execution.taskType;
      let current = activityStates.get(activityId);

      if (!current) {
        current = {
          instanceId,
          activityId,
          executionId: execution.executionId,
          type: 'bpmn:ServiceTask',
          name: activityId,
          taskType: execution.taskType,
          status: execution.status,
          progress: null,
          input: null,
          output: null,
          error: null,
          artifacts: [],
          attempts: [],
          metadata: {
            source: 'durable-task-execution',
          },
          startedAt: execution.startedAt,
          endedAt: execution.endedAt,
          durationMs: null,
          createdAt: execution.createdAt,
          updatedAt: execution.updatedAt,
        };
        activityStates.set(activityId, current);
      }

      const durationMs =
        execution.startedAt && execution.endedAt
          ? Math.max(
              0,
              new Date(execution.endedAt).getTime() -
                new Date(execution.startedAt).getTime(),
            )
          : null;

      const attemptObj = {
        attempt: execution.attempt || 1,
        executionId: execution.executionId,
        status: execution.status,
        taskType: execution.taskType,
        startedAt: execution.startedAt,
        endedAt: execution.endedAt,
        durationMs,
        input: execution.input || null,
        output: execution.output || null,
        error: execution.error || null,
        artifacts,
        progress: progressEvent?.metadata || null,
        createdAt: execution.createdAt,
        updatedAt: execution.updatedAt,
      };

      current.attempts.push(attemptObj);

      const latestAttemptNumber = Number(current.metadata?.attempt || 0);
      const currentAttemptNumber = Number(execution.attempt || 1);

      if (
        !current.executionId ||
        currentAttemptNumber >= latestAttemptNumber
      ) {
        current.executionId = execution.executionId;
        current.taskType = execution.taskType;
        current.status = execution.status;
        current.progress =
          progressEvent?.metadata ||
          current.progress;
        current.input = execution.input ?? current.input;
        current.output = execution.output ?? current.output;
        current.error = execution.error ?? current.error;
        current.artifacts = artifacts;
        current.startedAt = current.startedAt || execution.startedAt;
        current.endedAt = execution.endedAt || current.endedAt;
        current.durationMs = durationMs ?? current.durationMs;
        current.metadata = {
          ...(current.metadata || {}),
          attempt: currentAttemptNumber,
          idempotencyKey: execution.idempotencyKey,
          source: 'durable-task-execution',
        };
        current.updatedAt = execution.updatedAt;
      }
    }

    for (const activity of activityStates.values()) {
      if (Array.isArray(activity.attempts) && activity.attempts.length > 0) {
        activity.attempts.sort((a, b) => a.attempt - b.attempt);
        const latest = activity.attempts[activity.attempts.length - 1];
        if (!activity.input && latest.input) {
          activity.input = latest.input;
        }
        if (!activity.output && latest.output) {
          activity.output = latest.output;
        }
        if (!activity.error && latest.error) {
          activity.error = latest.error;
        }
      }
    }

    const activities = [
      ...activityStates.values(),
    ].sort((left, right) => {
      const leftTime = String(
        left.createdAt || '',
      );
      const rightTime = String(
        right.createdAt || '',
      );
      const timeOrder =
        leftTime.localeCompare(rightTime);

      if (timeOrder !== 0) {
        return timeOrder;
      }

      return String(
        left.activityId,
      ).localeCompare(
        String(right.activityId),
      );
    });
    const activeActivityIds = [
      ...new Set(
        activities
          .filter((activity) =>
            [
              'running',
              'waiting',
              'needs-reconciliation',
            ].includes(activity.status),
          )
          .map(
            (activity) =>
              activity.activityId,
          ),
      ),
    ];

    return {
      instanceId,
      definitionId:
        instance.definitionId,
      definitionVersion:
        instance.definitionVersion,
      processStatus: instance.status,
      bpmnXml:
        definition?.bpmnSource || '',
      activities,
      activeActivityIds,
      updatedAt: instance.updatedAt,
    };
  }

  normalizeRuntimeInput({
    requiredFields,
    input,
  }) {
    const source =
      input &&
      typeof input === 'object' &&
      !Array.isArray(input)
        ? input
        : {};
    const normalized = {};

    for (const field of requiredFields || []) {
      const name = String(
        field?.name || '',
      ).trim();
      if (!name) continue;

      const rawValue =
        source[name] ??
        field.defaultValue ??
        (field.type === 'list' ? [] : '');
      const empty =
        rawValue === null ||
        rawValue === undefined ||
        (typeof rawValue === 'string' &&
          !rawValue.trim()) ||
        (Array.isArray(rawValue) &&
          rawValue.length === 0);

      if (field.required !== false && empty) {
        throw new WorkflowEnginePortError(
          `"${field.label || name}" là runtime input bắt buộc.`,
          {
            code:
              'INVALID_WORKFLOW_RUNTIME_INPUT',
            details: {
              field: name,
              validation: 'required',
            },
          },
        );
      }

      let value = rawValue;
      if (
        field.type === 'number' &&
        !empty
      ) {
        value = Number(rawValue);
        if (!Number.isFinite(value)) {
          throw new WorkflowEnginePortError(
            `"${field.label || name}" phải là số hợp lệ.`,
            {
              code:
                'INVALID_WORKFLOW_RUNTIME_INPUT',
              details: {
                field: name,
                validation: 'number',
              },
            },
          );
        }
      }

      const validation =
        field.validation || {};
      const minLength = Number(
        validation.minLength,
      );
      if (
        !empty &&
        Number.isFinite(minLength) &&
        (typeof value === 'string' ||
          Array.isArray(value)) &&
        value.length < minLength
      ) {
        throw new WorkflowEnginePortError(
          `"${field.label || name}" phải có ít nhất ${minLength} ký tự hoặc phần tử.`,
          {
            code:
              'INVALID_WORKFLOW_RUNTIME_INPUT',
            details: {
              field: name,
              validation: 'minLength',
            },
          },
        );
      }

      if (
        field.type === 'select' &&
        !empty &&
        Array.isArray(field.options) &&
        field.options.length > 0
      ) {
        const allowedValues =
          field.options.map((option) =>
            typeof option === 'object' &&
            option !== null
              ? option.value
              : option,
          );
        if (!allowedValues.includes(value)) {
          throw new WorkflowEnginePortError(
            `"${field.label || name}" không thuộc danh sách giá trị hợp lệ.`,
            {
              code:
                'INVALID_WORKFLOW_RUNTIME_INPUT',
              details: {
                field: name,
                validation: 'options',
              },
            },
          );
        }
      }

      normalized[name] = value;
    }

    return normalized;
  }

  async submitRuntimeInput({
    instanceId,
    activityId,
    executionId,
    input = {},
    submissionId = null,
  }) {
    const instance =
      this.requireWorkflowInstance(instanceId);
    const normalizedSubmissionId =
      String(submissionId || '').trim() ||
      `runtime_input_${crypto.randomUUID()}`;
    const runtimeInput =
      this.store.getRuntimeInput({
        instanceId,
        activityId,
        executionId,
      });

    if (!runtimeInput) {
      throw new WorkflowEnginePortError(
        `Activity "${activityId}" không có Runtime Input Form đang chờ.`,
        {
          code:
            'WORKFLOW_RUNTIME_INPUT_NOT_FOUND',
          details: {
            instanceId,
            activityId,
            executionId,
          },
        },
      );
    }

    if (runtimeInput.status === 'submitted') {
      if (
        runtimeInput.submissionId ===
        normalizedSubmissionId
      ) {
        return this.getWorkflowState(
          instanceId,
        );
      }

      throw new WorkflowEnginePortError(
        `Runtime input của activity "${activityId}" đã được submit.`,
        {
          code:
            'WORKFLOW_RUNTIME_INPUT_ALREADY_SUBMITTED',
          details: {
            instanceId,
            activityId,
            executionId,
            submissionId:
              runtimeInput.submissionId,
          },
        },
      );
    }

    if (
      instance.status !==
      WORKFLOW_STATUSES.WAITING
    ) {
      throw new WorkflowEnginePortError(
        `Workflow "${instanceId}" không ở trạng thái waiting.`,
        {
          code: 'WORKFLOW_NOT_WAITING',
          details: {
            status: instance.status,
          },
        },
      );
    }

    const normalizedInput =
      this.normalizeRuntimeInput({
        requiredFields:
          runtimeInput.requiredFields,
        input,
      });

    const nextState =
      await this.enginePort.submitRuntimeInput(
        instanceId,
        {
          activityId,
          executionId,
          input: normalizedInput,
        },
      );

    this.store.transaction(() => {
      this.store.submitRuntimeInput({
        instanceId,
        activityId,
        executionId,
        input: normalizedInput,
        submissionId:
          normalizedSubmissionId,
      });
    });

    await this.persistEngineState(
      instanceId,
      nextState,
    );

    return this.getWorkflowState(instanceId);
  }

  async cancelWorkflow(instanceId) {
    const workflowInstance =
      this.requireWorkflowInstance(instanceId);

    if (
      TERMINAL_WORKFLOW_STATUSES.has(
        workflowInstance.status,
      )
    ) {
      return this.getWorkflowState(instanceId);
    }

    this.store.updateWorkflowInstanceStatus(
      instanceId,
      WORKFLOW_STATUSES.CANCELLING,
    );

    try {
      await this.enginePort.stopInstance(
        instanceId,
      );
      this.store.transaction(() => {
        this.store.replaceWaitingActivities(
          instanceId,
          [],
        );
        this.store.updateWorkflowInstanceStatus(
          instanceId,
          WORKFLOW_STATUSES.CANCELLED,
          {
            ended: true,
          },
        );
      });
      return this.getWorkflowState(instanceId);
    } catch (error) {
      this.store.updateWorkflowInstanceStatus(
        instanceId,
        WORKFLOW_STATUSES.NEEDS_RECONCILIATION,
        {
          error: serializeError(error),
        },
      );
      throw error;
    }
  }

  async recoverWorkflows() {
    const recoverableInstances =
      this.store.listRecoverableWorkflowInstances();
    const recovered = [];

    for (const instance of recoverableInstances) {
      const definition =
        this.store.getWorkflowDefinition(
          instance.definitionId,
          instance.definitionVersion,
        );
      const snapshot =
        this.store.getLatestWorkflowSnapshot(
          instance.instanceId,
        );

      if (
        !definition?.bpmnSource ||
        !snapshot?.engineState
      ) {
        this.store.updateWorkflowInstanceStatus(
          instance.instanceId,
          WORKFLOW_STATUSES.NEEDS_RECONCILIATION,
          {
            error: {
              code:
                'WORKFLOW_RECOVERY_DATA_MISSING',
              message:
                'Thiếu BPMN definition hoặc engine snapshot để recovery.',
            },
          },
        );
        continue;
      }

      const taskBindings =
        instance.metadata?.taskBindings ||
        definition.metadata?.taskBindings ||
        {};

      this.instancePolicies.set(
        instance.instanceId,
        {
          definitionId: instance.definitionId,
          definitionVersion:
            instance.definitionVersion,
          projectContext:
            normalizeProjectContext(
              instance.projectContext,
            ),
          taskBindings,
        },
      );

      try {
        await this.enginePort.recoverInstance({
          instanceId: instance.instanceId,
          definitionId: instance.definitionId,
          definitionVersion:
            instance.definitionVersion,
          bpmnXml: definition.bpmnSource,
          projectContext:
            instance.projectContext,
          taskBindings,
          engineState: snapshot.engineState,
        });

        if (
          instance.status ===
          WORKFLOW_STATUSES.WAITING
        ) {
          await this.enginePort.resumeInstance(
            instance.instanceId,
          );

          /*
           * Runtime input và BPMN snapshot được persist riêng. Nếu Electron
           * dừng sau khi input đã commit nhưng trước khi activation dispatch,
           * replay input đã submit vào đúng execution hiện tại. Durable Task
           * Runner vẫn quyết định idempotency: execution Completed được reuse,
           * còn Running/Needs Reconciliation bị chặn và tuyệt đối không tự
           * retry side effect chưa xác định.
           */
          const submittedRuntimeInputs =
            this.store.listRuntimeInputs(
              instance.instanceId,
              'submitted',
            );
          let requiresReconciliation = false;

          for (const runtimeInput of submittedRuntimeInputs) {
            const taskExecutionId =
              `workflow_task_${instance.instanceId}_${runtimeInput.executionId}`;
            const durableExecution =
              this.store.getTaskExecution(
                taskExecutionId,
              );

            if (
              durableExecution?.status ===
                'running' ||
              durableExecution?.status ===
                'needs-reconciliation'
            ) {
              /*
               * Runtime input đã được submit và activation đã từng dispatch.
               * Running sau crash có thể đã tạo external side effect. Không
               * replay input hoặc gọi executor. Workflow phải dừng ở trạng
               * thái Needs Reconciliation để tránh duplicate execution.
               */
              this.store.updateWorkflowInstanceStatus(
                instance.instanceId,
                WORKFLOW_STATUSES.NEEDS_RECONCILIATION,
                {
                  error: {
                    code:
                      'WORKFLOW_RUNTIME_INPUT_EXECUTION_REQUIRES_RECONCILIATION',
                    message:
                      `Task execution "${taskExecutionId}" có side effect chưa xác định và không được tự động retry.`,
                    details: {
                      activityId:
                        runtimeInput.activityId,
                      executionId:
                        runtimeInput.executionId,
                      taskExecutionId,
                      taskExecutionStatus:
                        durableExecution.status,
                      automaticRetry: false,
                    },
                  },
                },
              );
              requiresReconciliation = true;
              break;
            }

            const currentState =
              this.enginePort.getExecutionState(
                instance.instanceId,
              );
            const stillWaiting =
              currentState.waitingActivities.some(
                (activity) =>
                  activity.activityId ===
                    runtimeInput.activityId &&
                  activity.executionId ===
                    runtimeInput.executionId &&
                  activity.metadata?.waitingType ===
                    'runtime-input',
              );

            if (!stillWaiting) continue;

            await this.enginePort.submitRuntimeInput(
              instance.instanceId,
              {
                activityId:
                  runtimeInput.activityId,
                executionId:
                  runtimeInput.executionId,
                input:
                  runtimeInput.input || {},
              },
            );
          }

          if (requiresReconciliation) {
            recovered.push(
              this.getWorkflowState(
                instance.instanceId,
              ),
            );
            continue;
          }

          const state =
            this.enginePort.getExecutionState(
              instance.instanceId,
            );
          await this.persistEngineState(
            instance.instanceId,
            state,
          );
          recovered.push(
            this.getWorkflowState(
              instance.instanceId,
            ),
          );
          continue;
        }

        /*
         * Running/cancelling executions có thể đã phát external side effect
         * trước crash. Không resume tự động. Durable task reconciliation phải
         * xác nhận trạng thái trước khi người dùng hoặc runtime cho phép tiếp.
         */
        this.store.updateWorkflowInstanceStatus(
          instance.instanceId,
          WORKFLOW_STATUSES.NEEDS_RECONCILIATION,
          {
            error: {
              code:
                'WORKFLOW_INTERRUPTED_DURING_EXECUTION',
              message:
                'Workflow bị gián đoạn khi đang thực thi và không được tự động resume.',
            },
          },
        );
      } catch (error) {
        this.store.updateWorkflowInstanceStatus(
          instance.instanceId,
          WORKFLOW_STATUSES.NEEDS_RECONCILIATION,
          {
            error: serializeError(error),
          },
        );
      }
    }

    return recovered;
  }

  getWorkflowState(instanceId) {
    const instance =
      this.requireWorkflowInstance(instanceId);
    let engineState = null;

    try {
      engineState =
        this.enginePort.getExecutionState(
          instanceId,
        );
    } catch (_error) {
      // Sau restart, UI vẫn đọc được persisted waiting activities.
    }

    const waitingActivities =
      engineState?.waitingActivities ||
      this.store.listWaitingActivities(
        instanceId,
      );
    const runtimeInputForms =
      this.store.listRuntimeInputs(
        instanceId,
        'waiting',
      );

    return {
      instanceId: instance.instanceId,
      projectContext:
        instance.projectContext,
      definitionId: instance.definitionId,
      definitionVersion:
        instance.definitionVersion,
      status: instance.status,
      startedAt: instance.startedAt,
      endedAt: instance.endedAt,
      updatedAt: instance.updatedAt,
      activeActivities:
        engineState?.activeActivities || [],
      waitingActivities,
      runtimeInputForms,
      variables:
        engineState?.variables || {},
      output: engineState?.output || null,
      error:
        instance.error ||
        engineState?.error ||
        null,
    };
  }

  getActiveWorkflowForProject(projectId) {
    const instance =
      this.store.getActiveWorkflowInstanceByProject(
        projectId,
      );

    return instance
      ? this.getWorkflowState(
          instance.instanceId,
        )
      : null;
  }

  getLatestWorkflowForProject(projectId) {
    const instance =
      this.store.getLatestWorkflowInstanceByProject(
        projectId,
      );

    return instance
      ? this.getWorkflowState(
          instance.instanceId,
        )
      : null;
  }

  getProjectWorkflowState(projectId) {
    const active = this.getActiveWorkflowForProject(projectId);
    if (active) return active;
    return this.getLatestWorkflowForProject(projectId);
  }

  async handleEngineEvent(event) {
    if (!event?.instanceId) return;

    const activity =
      event.activity || null;

    if (
      activity?.activityId &&
      activity?.executionId
    ) {
      const statusByEvent = {
        [WORKFLOW_ENGINE_EVENTS.ACTIVITY_STARTED]:
          'running',
        [WORKFLOW_ENGINE_EVENTS.ACTIVITY_WAITING]:
          'waiting',
        [WORKFLOW_ENGINE_EVENTS.ACTIVITY_COMPLETED]:
          'completed',
        [WORKFLOW_ENGINE_EVENTS.ACTIVITY_FAILED]:
          'failed',
      };
      const activityStatus =
        statusByEvent[event.eventType];

      if (activityStatus) {
        this.store.upsertWorkflowActivityState({
          instanceId: event.instanceId,
          activityId:
            activity.activityId,
          executionId:
            activity.executionId,
          type: activity.type,
          name: activity.name,
          taskType:
            activity.taskType || null,
          status: activityStatus,
          error:
            event.eventType ===
            WORKFLOW_ENGINE_EVENTS.ACTIVITY_FAILED
              ? event.error || {
                  code:
                    'WORKFLOW_ACTIVITY_FAILED',
                  message:
                    `Activity "${activity.activityId}" thất bại.`,
                }
              : undefined,
          metadata:
            activity.metadata || {},
          startedAt:
            activityStatus === 'running'
              ? new Date().toISOString()
              : undefined,
          endedAt:
            activityStatus ===
              'completed' ||
            activityStatus === 'failed'
              ? new Date().toISOString()
              : undefined,
        });
      }
    }

    switch (event.eventType) {
      case WORKFLOW_ENGINE_EVENTS.ACTIVITY_STARTED:
      case WORKFLOW_ENGINE_EVENTS.ACTIVITY_COMPLETED:
      case WORKFLOW_ENGINE_EVENTS.ACTIVITY_WAITING:
      case WORKFLOW_ENGINE_EVENTS.STATE_CHANGED:
        await this.queueSnapshot(
          event.instanceId,
        );
        break;
      case WORKFLOW_ENGINE_EVENTS.PROCESS_COMPLETED:
        await this.queueSnapshot(
          event.instanceId,
          WORKFLOW_STATUSES.COMPLETED,
        );
        break;
      case WORKFLOW_ENGINE_EVENTS.PROCESS_FAILED:
        await this.queueSnapshot(
          event.instanceId,
          WORKFLOW_STATUSES.FAILED,
          event.error,
        );
        break;
      default:
        break;
    }
  }

  queueSnapshot(
    instanceId,
    terminalStatus = null,
    error = null,
  ) {
    const previous =
      this.snapshotQueue.get(instanceId) ||
      Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(async () => {
        const state =
          this.enginePort.getExecutionState(
            instanceId,
          );
        await this.persistEngineState(
          instanceId,
          state,
          terminalStatus,
          error,
        );
      })
      .finally(() => {
        if (
          this.snapshotQueue.get(instanceId) ===
          next
        ) {
          this.snapshotQueue.delete(instanceId);
        }
      });

    this.snapshotQueue.set(instanceId, next);
    return next;
  }

  async persistEngineState(
    instanceId,
    engineState,
    explicitStatus = null,
    error = null,
  ) {
    const instance =
      this.requireWorkflowInstance(instanceId);
    const engineSnapshot =
      await this.enginePort.exportState(instanceId);
    const status =
      explicitStatus ||
      this.mapEngineStatus(engineState.status);
    const ended =
      status === WORKFLOW_STATUSES.COMPLETED ||
      status === WORKFLOW_STATUSES.FAILED ||
      status === WORKFLOW_STATUSES.CANCELLED;

    this.store.transaction(() => {
      this.store.replaceWaitingActivities(
        instanceId,
        engineState.waitingActivities || [],
      );
      for (const activity of (
        engineState.waitingActivities || []
      )) {
        if (
          activity.metadata?.waitingType !==
          'runtime-input'
        ) {
          continue;
        }

        this.store.upsertRuntimeInputWaiting({
          instanceId,
          activityId:
            activity.activityId,
          executionId:
            activity.executionId ||
            activity.activityId,
          requiredFields:
            activity.metadata
              ?.requiredFields || [],
          executionContext: {
            processInstanceId: instanceId,
            activityId:
              activity.activityId,
            executionId:
              activity.executionId ||
              activity.activityId,
            taskType:
              activity.taskType || null,
            scenarioId:
              activity.metadata
                ?.scenarioId || null,
            definitionId:
              instance.definitionId,
            definitionVersion:
              instance.definitionVersion,
            projectContext:
              instance.projectContext,
          },
        });
      }
      this.store.createWorkflowSnapshot({
        instanceId,
        definitionId: instance.definitionId,
        definitionVersion:
          instance.definitionVersion,
        engineState: engineSnapshot,
        workflowState: engineState,
      });
      this.store.updateWorkflowInstanceStatus(
        instanceId,
        status,
        {
          error:
            error ||
            engineState.error ||
            instance.error,
          ended,
        },
      );
    });

    const state =
      this.getWorkflowState(instanceId);
    this.onStateChanged?.(state);
    return state;
  }

  mapEngineStatus(status) {
    switch (status) {
      case 'waiting':
        return WORKFLOW_STATUSES.WAITING;
      case 'completed':
        return WORKFLOW_STATUSES.COMPLETED;
      case 'failed':
        return WORKFLOW_STATUSES.FAILED;
      case 'stopped':
        return WORKFLOW_STATUSES.CANCELLING;
      case 'running':
      default:
        return WORKFLOW_STATUSES.RUNNING;
    }
  }

  requireWorkflowInstance(instanceId) {
    const instance =
      this.store.getWorkflowInstance(instanceId);

    if (!instance) {
      throw new WorkflowEnginePortError(
        `Không tìm thấy workflow instance "${instanceId}".`,
        {
          code: 'WORKFLOW_INSTANCE_NOT_FOUND',
        },
      );
    }

    return instance;
  }

  dispose() {
    this.unsubscribeEngine?.();
    this.unsubscribeEngine = null;
  }
}

module.exports = {
  WORKFLOW_STATUSES,
  WorkflowManager,
};
