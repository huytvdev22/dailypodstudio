'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');
const {
  resolveProjectTextConfig,
  assertModelMatchesLockedProvider,
  normalizeReasoningOrEmpty,
  extractTextProviderFromModel,
} = require('./project-text-model.cjs');

const CONVERSATION_KINDS = new Set(['standard', 'batch', 'manual']);
const CONVERSATION_STATUSES = new Set(['active', 'expired', 'archived']);
const MESSAGE_ROLES = new Set(['user', 'assistant', 'system']);

function createServiceError(message, { code = 'CONVERSATION_ERROR', statusCode = null, details = null } = {}) {
  const err = new Error(message);
  err.code = code;
  if (statusCode !== null) err.statusCode = statusCode;
  if (details !== null) err.details = details;
  return err;
}

function parseJsonSafe(raw, fallback = {}) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function serializeJson(val) {
  return JSON.stringify(val ?? {});
}

function createUid(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function mapConversationRow(row) {
  if (!row) return null;
  return {
    conversationUid: row.conversation_uid,
    projectId: row.project_id,
    title: row.title,
    kind: row.kind || 'manual',
    isPrimary: Boolean(row.is_primary),
    gatewayConversationKey: row.gateway_conversation_key || null,
    gatewayConversationId: row.gateway_conversation_id || null,
    model: row.model || null,
    reasoning: row.reasoning || null,
    sourceMetadata: parseJsonSafe(row.source_metadata_json, {}),
    status: row.status || 'active',
    revision: Number(row.revision) || 1,
    messageCount:
      row.message_count !== undefined && row.message_count !== null
        ? Number(row.message_count)
        : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastMessageAt: row.last_message_at || null,
  };
}

function mapMessageRow(row) {
  if (!row) return null;
  return {
    messageId: row.message_id,
    conversationUid: row.conversation_uid,
    projectId: row.project_id,
    role: row.role,
    content: row.content,
    model: row.model || null,
    reasoning: row.reasoning || null,
    sourceType: row.source_type || 'manual-chat',
    metadata: parseJsonSafe(row.metadata_json, {}),
    createdAt: row.created_at,
  };
}

function deriveShortTitle(rawText, fallback = 'Hội thoại mới') {
  const clean = String(rawText || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return fallback;
  return clean.length > 56 ? `${clean.slice(0, 56).trim()}…` : clean;
}

function readLegacyProjectConversation(projectDirectory) {
  if (!projectDirectory) return null;
  const projectJsonPath = path.join(projectDirectory, 'project.json');
  const projectData = readJsonSafe(projectJsonPath, null);
  if (!projectData || typeof projectData !== 'object') return null;

  const sr = projectData?.settings?.scenarioRunner;
  const conversationKey = String(
    sr?.conversationKey || projectData?.settings?.gatewayConversationKey || '',
  ).trim();
  const conversationId = String(
    sr?.conversationId || projectData?.settings?.gatewayConversationId || '',
  ).trim();

  if (!conversationKey && !conversationId) return null;
  return {
    conversationKey: conversationKey || null,
    conversationId: conversationId || null,
  };
}

function syncProjectJsonPrimaryConversation(projectDirectory, conversationKey, conversationId, projectManager = null, projectId = null) {
  if (!projectDirectory) return;
  const projectJsonPath = path.join(projectDirectory, 'project.json');
  if (!fs.existsSync(projectJsonPath)) return;

  const projectData = readJsonSafe(projectJsonPath, null);
  if (!projectData || typeof projectData !== 'object') return;

  if (!projectData.settings || typeof projectData.settings !== 'object') {
    projectData.settings = {};
  }
  if (!projectData.settings.scenarioRunner || typeof projectData.settings.scenarioRunner !== 'object') {
    projectData.settings.scenarioRunner = {};
  }

  if (conversationKey) {
    projectData.settings.scenarioRunner.conversationKey = conversationKey;
    projectData.settings.gatewayConversationKey = conversationKey;
  } else {
    delete projectData.settings.scenarioRunner.conversationKey;
    delete projectData.settings.gatewayConversationKey;
  }

  if (conversationId) {
    projectData.settings.scenarioRunner.conversationId = conversationId;
    projectData.settings.gatewayConversationId = conversationId;
  } else {
    delete projectData.settings.scenarioRunner.conversationId;
    delete projectData.settings.gatewayConversationId;
  }

  projectData.updatedAt = new Date().toISOString();
  writeAtomicJson(projectJsonPath, projectData);

  // Giữ activeProject trên bộ nhớ đồng bộ nếu đang mở đúng project này
  const active = projectManager?.getActiveProject?.();
  if (active && (!projectId || active.id === projectId)) {
    active.settings = projectData.settings;
    active.updatedAt = projectData.updatedAt;
  }
}

class ConversationService {
  /**
   * Single Domain Authority quản lý hội thoại AI (Primary, Scenario, Batch, Thủ công) theo Project.
   */
  constructor({
    database,
    webGatewayService = null,
    projectManager = null,
    domainEventBus = null,
    isConversationInUseByRunningWorkflow = null,
    logger = console,
  } = {}) {
    if (!database) {
      throw new Error('ConversationService cần DurableExecutionDatabase.');
    }

    this.database = database;
    this.webGatewayService = webGatewayService;
    this.projectManager = projectManager;
    this.domainEventBus = domainEventBus;
    this.isConversationInUseByRunningWorkflow = isConversationInUseByRunningWorkflow;
    this.logger = logger;

    // Map<conversationUid, { abortController, startedAt, sourceType }>
    this.activeTurns = new Map();
    // Map<string, Promise<unknown>> cho idempotencyKey
    this.completedIdempotencyResults = new Map();
    this.bootstrappedProjects = new Set();
  }

  emitEvent(type, { projectId, entityId = null, revision = null, origin = 'ui', actorId = 'user-ui', payload = undefined }) {
    this.domainEventBus?.emit?.({
      type,
      projectId,
      entityId,
      revision,
      origin,
      actorId,
      payload,
    });
  }

  resolveProjectContext(projectContextOrId) {
    if (
      projectContextOrId &&
      typeof projectContextOrId === 'object' &&
      projectContextOrId.projectId
    ) {
      return {
        projectId: String(projectContextOrId.projectId).trim(),
        projectDirectory: projectContextOrId.projectDirectory
          ? String(projectContextOrId.projectDirectory).trim()
          : null,
      };
    }

    const requestedId =
      typeof projectContextOrId === 'string' ? projectContextOrId.trim() : '';
    if (requestedId && this.projectManager?.resolveProjectContext) {
      return this.projectManager.resolveProjectContext(requestedId);
    }

    const active = this.projectManager?.getActiveProject?.();
    if (active?.id) {
      return {
        projectId: active.id,
        projectDirectory: active.projectDirectory || null,
      };
    }

    throw createServiceError('Thiếu Project Context hợp lệ cho ConversationService.', {
      code: 'NO_PROJECT_CONTEXT',
    });
  }

  /**
   * Nếu project cũ đã có conversationKey trong project.json nhưng chưa có trong SQLite,
   * tự bootstrap thành Primary Conversation và nạp lịch sử từ scenario-runs (nếu có).
   */
  ensureBootstrappedFromProject(projectContext) {
    const { projectId, projectDirectory } = this.resolveProjectContext(projectContext);
    if (this.bootstrappedProjects.has(projectId)) return;
    this.bootstrappedProjects.add(projectId);

    const existingCount = Number(
      this.database.getScalar(
        'SELECT COUNT(*) FROM project_conversations WHERE project_id = ?',
        [projectId],
      ) || 0,
    );
    if (existingCount > 0 || !projectDirectory) return;

    const legacy = readLegacyProjectConversation(projectDirectory);
    if (!legacy) return;

    const now = new Date().toISOString();
    const conversationUid = createUid('conv');

    // Quét nhẹ các scenario-runs khớp conversationKey/conversationId để khôi phục lịch sử
    const recoveredMessages = [];
    let inferredTitle = 'Hội thoại chính (Primary)';
    let inferredModel = null;
    const runsRoot = path.join(projectDirectory, '.podcast-studio', 'scenario-runs');
    try {
      if (fs.existsSync(runsRoot)) {
        const entries = fs
          .readdirSync(runsRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => path.join(runsRoot, d.name, 'manifest.json'))
          .filter((p) => fs.existsSync(p));

        const manifests = entries
          .map((manifestPath) => readJsonSafe(manifestPath, null))
          .filter(
            (m) =>
              m &&
              ((legacy.conversationKey && m.conversationKey === legacy.conversationKey) ||
                (legacy.conversationId && m.conversationId === legacy.conversationId)),
          )
          .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

        for (const manifest of manifests) {
          if (manifest.scenarioName) {
            inferredTitle = String(manifest.scenarioName);
          }
          if (manifest.model) {
            inferredModel = String(manifest.model);
          }
          const outputs = Array.isArray(manifest.outputs) ? manifest.outputs : [];
          const tasks = manifest.tasks && typeof manifest.tasks === 'object' ? manifest.tasks : {};
          for (const out of outputs) {
            const task = tasks[String(out.sequence)] || {};
            const stepTs = task.completedAt || manifest.updatedAt || manifest.createdAt || now;
            if (task.prompt) {
              recoveredMessages.push({
                messageId: createUid('msg'),
                role: 'user',
                content: String(task.prompt),
                model: manifest.model || null,
                reasoning: null,
                sourceType: 'scenario-step',
                metadata: {
                  runId: manifest.runId || null,
                  stepSequence: out.sequence,
                  stepLabel: out.label || task.label || null,
                  scenarioTitle: manifest.scenarioName || null,
                  bootstrapped: true,
                },
                createdAt: task.startedAt || stepTs,
              });
            }
            if (out.content) {
              recoveredMessages.push({
                messageId: createUid('msg'),
                role: 'assistant',
                content: String(out.content),
                model: manifest.model || null,
                reasoning: null,
                sourceType: 'scenario-step',
                metadata: {
                  runId: manifest.runId || null,
                  stepSequence: out.sequence,
                  stepLabel: out.label || task.label || null,
                  scenarioTitle: manifest.scenarioName || null,
                  bootstrapped: true,
                },
                createdAt: stepTs,
              });
            }
          }
        }
      }
    } catch {
      // Bỏ qua lỗi đọc manifest cũ khi bootstrap
    }

    const lastMessageAt =
      recoveredMessages.length > 0
        ? recoveredMessages[recoveredMessages.length - 1].createdAt
        : null;

    this.database.transaction(() => {
      this.database.run(
        `
          INSERT INTO project_conversations (
            conversation_uid,
            project_id,
            title,
            kind,
            is_primary,
            gateway_conversation_key,
            gateway_conversation_id,
            model,
            reasoning,
            source_metadata_json,
            status,
            revision,
            created_at,
            updated_at,
            last_message_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          conversationUid,
          projectId,
          inferredTitle,
          'standard',
          1,
          legacy.conversationKey,
          legacy.conversationId,
          inferredModel,
          null,
          serializeJson({ bootstrappedFromProjectJson: true }),
          'active',
          1,
          now,
          now,
          lastMessageAt,
        ],
      );

      for (const msg of recoveredMessages) {
        this.database.run(
          `
            INSERT INTO conversation_messages (
              message_id,
              conversation_uid,
              project_id,
              role,
              content,
              model,
              reasoning,
              source_type,
              metadata_json,
              created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            msg.messageId,
            conversationUid,
            projectId,
            msg.role,
            msg.content,
            msg.model,
            msg.reasoning,
            msg.sourceType,
            serializeJson(msg.metadata),
            msg.createdAt,
          ],
        );
      }
    });
  }

  getRowByUid(projectId, conversationUid) {
    return this.database.get(
      `
        SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_uid = c.conversation_uid) AS message_count
        FROM project_conversations c
        WHERE c.project_id = ? AND c.conversation_uid = ?
      `,
      [projectId, conversationUid],
    );
  }

  getRowByGatewayKey(projectId, gatewayConversationKey) {
    if (!gatewayConversationKey) return null;
    return this.database.get(
      `
        SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_uid = c.conversation_uid) AS message_count
        FROM project_conversations c
        WHERE c.project_id = ? AND c.gateway_conversation_key = ?
        ORDER BY c.is_primary DESC, c.updated_at DESC
        LIMIT 1
      `,
      [projectId, gatewayConversationKey],
    );
  }

  getRowByConversationUrl(projectId, conversationUrl) {
    const cleanUrl = String(conversationUrl || '').trim();
    if (!cleanUrl) return null;
    const rows = this.database.query(
      `
        SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_uid = c.conversation_uid) AS message_count
        FROM project_conversations c
        WHERE c.project_id = ?
        ORDER BY c.is_primary DESC, c.updated_at DESC, c.created_at DESC
      `,
      [projectId],
    );
    return (
      rows.find((row) => {
        const meta = parseJsonSafe(row.source_metadata_json, {});
        return String(meta?.conversationUrl || '').trim() === cleanUrl;
      }) || null
    );
  }

  getPrimaryConversation(projectContextOrId) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);
    const row = this.database.get(
      `
        SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_uid = c.conversation_uid) AS message_count
        FROM project_conversations c
        WHERE c.project_id = ? AND c.is_primary = 1
        LIMIT 1
      `,
      [ctx.projectId],
    );
    return mapConversationRow(row);
  }

  listConversations(projectContextOrId, { includeBatch = true, search = '' } = {}) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);

    const rows = this.database.query(
      `
        SELECT c.*,
          (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_uid = c.conversation_uid) AS message_count
        FROM project_conversations c
        WHERE c.project_id = ? AND c.status != 'archived'
        ORDER BY c.is_primary DESC, COALESCE(c.last_message_at, c.updated_at) DESC, c.created_at DESC
      `,
      [ctx.projectId],
    );

    const normalizedSearch = String(search || '').trim().toLowerCase();
    const mapped = rows
      .map((row) => ({
        ...mapConversationRow(row),
        isBusy: this.activeTurns.has(row.conversation_uid),
      }))
      .filter((item) => {
        if (!includeBatch && item.kind === 'batch' && !item.isPrimary) {
          return false;
        }
        if (normalizedSearch) {
          const haystack = `${item.title} ${item.gatewayConversationKey || ''}`.toLowerCase();
          return haystack.includes(normalizedSearch);
        }
        return true;
      });

    return mapped;
  }

  getConversation(
    projectContextOrId,
    { conversationUid = null, gatewayConversationKey = null, conversationUrl = null } = {},
  ) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);

    let row = null;
    if (conversationUid) {
      row = this.getRowByUid(ctx.projectId, String(conversationUid).trim());
    }
    if (!row && gatewayConversationKey) {
      row = this.getRowByGatewayKey(ctx.projectId, String(gatewayConversationKey).trim());
    }
    if (!row && conversationUrl) {
      row = this.getRowByConversationUrl(ctx.projectId, String(conversationUrl).trim());
    }
    if (!row) return null;

    const messages = this.database
      .query(
        `
          SELECT *
          FROM conversation_messages
          WHERE conversation_uid = ?
          ORDER BY created_at ASC, rowid ASC
        `,
        [row.conversation_uid],
      )
      .map(mapMessageRow);

    return {
      conversation: {
        ...mapConversationRow(row),
        isBusy: this.activeTurns.has(row.conversation_uid),
      },
      messages,
    };
  }

  /**
   * Lấy toàn bộ tin nhắn và metadata hội thoại phát sinh trong một lượt chạy workflow (instanceId).
   * Có hỗ trợ đối chiếu thêm runIds (cho dữ liệu cũ ghi trước khi truyền instanceId xuống taskRunner).
   */
  listMessagesByWorkflowInstance(projectContextOrId, instanceId, { runIds = [] } = {}) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);

    const targetInstanceId = String(instanceId || '').trim();
    const runIdSet = new Set(
      (Array.isArray(runIds) ? runIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    );
    if (!targetInstanceId && runIdSet.size === 0) {
      return { conversations: [], messages: [] };
    }

    const candidateRows = this.database.query(
      `
        SELECT *
        FROM conversation_messages
        WHERE project_id = ?
        ORDER BY created_at ASC, rowid ASC
      `,
      [ctx.projectId],
    );

    const messages = candidateRows
      .map(mapMessageRow)
      .filter((msg) => {
        if (!msg) return false;
        if (targetInstanceId && msg.metadata?.instanceId === targetInstanceId) {
          return true;
        }
        if (
          !msg.metadata?.instanceId &&
          msg.metadata?.runId &&
          runIdSet.has(String(msg.metadata.runId))
        ) {
          return true;
        }
        return false;
      });

    const uidSet = new Set(
      messages.map((m) => m.conversationUid).filter(Boolean),
    );
    const conversations = [];
    for (const uid of uidSet) {
      const convRow = this.getRowByUid(ctx.projectId, uid);
      if (convRow) {
        conversations.push({
          ...mapConversationRow(convRow),
          isBusy: this.activeTurns.has(convRow.conversation_uid),
        });
      }
    }

    return { conversations, messages };
  }

  createConversation(
    projectContextOrId,
    {
      title = '',
      setPrimary = false,
      kind = 'manual',
      model = null,
      reasoning = null,
      sourceMetadata = {},
      actor = 'user-ui',
      origin = 'ui',
    } = {},
  ) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);

    const projectTextConfig = resolveProjectTextConfig({
      projectContext: ctx,
      projectManager: this.projectManager,
      webGatewayService: this.webGatewayService,
    });
    const explicitModel = String(model || '').trim();
    if (explicitModel) {
      try {
        assertModelMatchesLockedProvider({
          lockedProvider: projectTextConfig.lockedProvider,
          model: explicitModel,
          contextLabel: 'tạo hội thoại',
        });
      } catch (err) {
        throw createServiceError(err.message, {
          code: err.code || 'PROJECT_PROVIDER_MISMATCH',
        });
      }
    }
    const resolvedModel = explicitModel || projectTextConfig.textModel || null;
    const resolvedReasoning =
      normalizeReasoningOrEmpty(reasoning) || projectTextConfig.textReasoning || null;

    const normalizedKind = CONVERSATION_KINDS.has(kind) ? kind : 'manual';
    const cleanTitle = String(title || '').trim() || 'Hội thoại mới';
    const conversationUid = createUid('conv');
    const now = new Date().toISOString();
    const shouldPrimary = Boolean(setPrimary);

    this.database.transaction(() => {
      if (shouldPrimary) {
        this.database.run(
          `
            UPDATE project_conversations
            SET is_primary = 0, updated_at = ?
            WHERE project_id = ? AND is_primary = 1
          `,
          [now, ctx.projectId],
        );
      }

      this.database.run(
        `
          INSERT INTO project_conversations (
            conversation_uid,
            project_id,
            title,
            kind,
            is_primary,
            gateway_conversation_key,
            gateway_conversation_id,
            model,
            reasoning,
            source_metadata_json,
            status,
            revision,
            created_at,
            updated_at,
            last_message_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          conversationUid,
          ctx.projectId,
          cleanTitle,
          normalizedKind,
          shouldPrimary ? 1 : 0,
          null,
          null,
          resolvedModel,
          resolvedReasoning,
          serializeJson(sourceMetadata),
          'active',
          1,
          now,
          now,
          null,
        ],
      );
    });

    if (shouldPrimary && ctx.projectDirectory) {
      syncProjectJsonPrimaryConversation(
        ctx.projectDirectory,
        null,
        null,
        this.projectManager,
        ctx.projectId,
      );
    }

    const created = mapConversationRow(this.getRowByUid(ctx.projectId, conversationUid));
    this.emitEvent('conversation.updated', {
      projectId: ctx.projectId,
      entityId: conversationUid,
      revision: created.revision,
      origin,
      actorId: actor,
      payload: { action: 'created', conversation: created },
    });
    return created;
  }

  setPrimaryConversation(
    projectContextOrId,
    { conversationUid, expectedRevision = null, actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);

    const uid = String(conversationUid || '').trim();
    if (!uid) {
      throw createServiceError('Thiếu conversationUid để đặt làm Primary.', {
        code: 'INVALID_INPUT',
      });
    }

    const currentRow = this.getRowByUid(ctx.projectId, uid);
    if (!currentRow) {
      throw createServiceError(`Không tìm thấy hội thoại "${uid}".`, {
        code: 'NOT_FOUND',
      });
    }

    if (
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      Number(currentRow.revision) !== Number(expectedRevision)
    ) {
      throw createServiceError(
        `Xung đột revision trên hội thoại "${uid}": expected=${expectedRevision}, actual=${currentRow.revision}.`,
        { code: 'CONFLICT' },
      );
    }

    const now = new Date().toISOString();
    this.database.transaction(() => {
      this.database.run(
        `
          UPDATE project_conversations
          SET is_primary = 0, updated_at = ?
          WHERE project_id = ? AND is_primary = 1 AND conversation_uid != ?
        `,
        [now, ctx.projectId, uid],
      );
      this.database.run(
        `
          UPDATE project_conversations
          SET is_primary = 1, revision = revision + 1, updated_at = ?
          WHERE project_id = ? AND conversation_uid = ?
        `,
        [now, ctx.projectId, uid],
      );
    });

    const updated = mapConversationRow(this.getRowByUid(ctx.projectId, uid));
    if (ctx.projectDirectory) {
      syncProjectJsonPrimaryConversation(
        ctx.projectDirectory,
        updated.gatewayConversationKey,
        updated.gatewayConversationId,
        this.projectManager,
        ctx.projectId,
      );
    }

    this.emitEvent('conversation.updated', {
      projectId: ctx.projectId,
      entityId: uid,
      revision: updated.revision,
      origin,
      actorId: actor,
      payload: { action: 'set-primary', conversation: updated },
    });
    return updated;
  }

  renameConversation(
    projectContextOrId,
    { conversationUid, title, expectedRevision = null, actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    const uid = String(conversationUid || '').trim();
    const cleanTitle = String(title || '').trim();
    if (!uid || !cleanTitle) {
      throw createServiceError('Cần conversationUid và title hợp lệ.', {
        code: 'INVALID_INPUT',
      });
    }

    const currentRow = this.getRowByUid(ctx.projectId, uid);
    if (!currentRow) {
      throw createServiceError(`Không tìm thấy hội thoại "${uid}".`, {
        code: 'NOT_FOUND',
      });
    }

    if (
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      Number(currentRow.revision) !== Number(expectedRevision)
    ) {
      throw createServiceError(
        `Xung đột revision trên hội thoại "${uid}": expected=${expectedRevision}, actual=${currentRow.revision}.`,
        { code: 'CONFLICT' },
      );
    }

    const now = new Date().toISOString();
    this.database.transaction(() => {
      this.database.run(
        `
          UPDATE project_conversations
          SET title = ?, revision = revision + 1, updated_at = ?
          WHERE project_id = ? AND conversation_uid = ?
        `,
        [cleanTitle, now, ctx.projectId, uid],
      );
    });

    const updated = mapConversationRow(this.getRowByUid(ctx.projectId, uid));
    this.emitEvent('conversation.updated', {
      projectId: ctx.projectId,
      entityId: uid,
      revision: updated.revision,
      origin,
      actorId: actor,
      payload: { action: 'renamed', conversation: updated },
    });
    return updated;
  }

  deleteConversation(
    projectContextOrId,
    { conversationUid, actor = 'user-ui', origin = 'ui' } = {},
  ) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    const uid = String(conversationUid || '').trim();
    if (!uid) {
      throw createServiceError('Thiếu conversationUid để xóa.', {
        code: 'INVALID_INPUT',
      });
    }

    if (this.activeTurns.has(uid)) {
      throw createServiceError('Hội thoại đang chờ phản hồi AI, hãy hủy lượt gửi trước khi xóa.', {
        code: 'CONVERSATION_BUSY',
      });
    }

    const currentRow = this.getRowByUid(ctx.projectId, uid);
    if (!currentRow) {
      throw createServiceError(`Không tìm thấy hội thoại "${uid}".`, {
        code: 'NOT_FOUND',
      });
    }

    const wasPrimary = Boolean(currentRow.is_primary);
    this.database.transaction(() => {
      this.database.run(
        'DELETE FROM project_conversations WHERE project_id = ? AND conversation_uid = ?',
        [ctx.projectId, uid],
      );
    });

    if (wasPrimary && ctx.projectDirectory) {
      syncProjectJsonPrimaryConversation(
        ctx.projectDirectory,
        null,
        null,
        this.projectManager,
        ctx.projectId,
      );
    }

    this.emitEvent('conversation.deleted', {
      projectId: ctx.projectId,
      entityId: uid,
      origin,
      actorId: actor,
      payload: { conversationUid: uid, wasPrimary },
    });
    return { deletedConversationUid: uid, wasPrimary };
  }

  /**
   * Ghi nhận 1 step chạy Scenario từ WorkflowScenarioRunner vào SQLite.
   */
  recordScenarioStep(
    projectContextOrId,
    {
      gatewayConversationKey = null,
      gatewayConversationId = null,
      gatewayConversationUrl = null,
      previousGatewayKey = null,
      title = '',
      kind = 'standard',
      model = null,
      reasoning = null,
      prompt = '',
      responseText = '',
      responseId = null,
      runId = null,
      stepSequence = null,
      stepLabel = null,
      instanceId = null,
      nodeId = null,
      sourceType = 'scenario-step',
      setPrimaryIfMissing = false,
      isPrimarySession = false,
      actor = 'engine',
      origin = 'system',
    } = {},
  ) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);

    const normalizedKey = String(gatewayConversationKey || '').trim() || null;
    const normalizedId = String(gatewayConversationId || '').trim() || null;
    const normalizedUrl = String(gatewayConversationUrl || '').trim() || null;
    const prevKey = String(previousGatewayKey || '').trim() || null;
    const normalizedKind = CONVERSATION_KINDS.has(kind) ? kind : 'standard';
    const resolvedSourceType = String(sourceType || 'scenario-step').trim() || 'scenario-step';
    const now = new Date().toISOString();

    let targetRow = null;
    if (isPrimarySession) {
      targetRow = this.database.get(
        'SELECT * FROM project_conversations WHERE project_id = ? AND is_primary = 1 LIMIT 1',
        [ctx.projectId],
      );
    }
    if (!targetRow && normalizedKey) {
      targetRow = this.getRowByGatewayKey(ctx.projectId, normalizedKey);
    }
    if (!targetRow && prevKey) {
      targetRow = this.getRowByGatewayKey(ctx.projectId, prevKey);
    }
    if (!targetRow && normalizedUrl) {
      targetRow = this.getRowByConversationUrl(ctx.projectId, normalizedUrl);
    }

    let conversationUid = targetRow?.conversation_uid || createUid('conv');
    const resolvedTitle =
      String(title || '').trim() ||
      deriveShortTitle(prompt, 'Chạy kịch bản AI');

    this.database.transaction(() => {
      if (!targetRow) {
        const hasPrimary = Boolean(
          this.database.getScalar(
            'SELECT 1 FROM project_conversations WHERE project_id = ? AND is_primary = 1 LIMIT 1',
            [ctx.projectId],
          ),
        );
        const makePrimary =
          normalizedKind !== 'batch' && (isPrimarySession || (setPrimaryIfMissing && !hasPrimary));

        this.database.run(
          `
            INSERT INTO project_conversations (
              conversation_uid,
              project_id,
              title,
              kind,
              is_primary,
              gateway_conversation_key,
              gateway_conversation_id,
              model,
              reasoning,
              source_metadata_json,
              status,
              revision,
              created_at,
              updated_at,
              last_message_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            conversationUid,
            ctx.projectId,
            resolvedTitle,
            normalizedKind,
            makePrimary ? 1 : 0,
            normalizedKey,
            normalizedId,
            model || null,
            reasoning || null,
            serializeJson({
              scenarioTitle: title || null,
              runId,
              instanceId,
              nodeId,
              ...(normalizedUrl ? { conversationUrl: normalizedUrl } : {}),
            }),
            'active',
            1,
            now,
            now,
            now,
          ],
        );
      } else {
        const existingMeta = parseJsonSafe(targetRow.source_metadata_json, {});
        const mergedMeta = normalizedUrl
          ? { ...existingMeta, conversationUrl: normalizedUrl }
          : existingMeta;
        this.database.run(
          `
            UPDATE project_conversations
            SET
              gateway_conversation_key = COALESCE(?, gateway_conversation_key),
              gateway_conversation_id = COALESCE(?, gateway_conversation_id),
              model = COALESCE(?, model),
              reasoning = COALESCE(?, reasoning),
              source_metadata_json = ?,
              status = 'active',
              revision = revision + 1,
              updated_at = ?,
              last_message_at = ?
            WHERE conversation_uid = ?
          `,
          [
            normalizedKey,
            normalizedId,
            model || null,
            reasoning || null,
            serializeJson(mergedMeta),
            now,
            now,
            conversationUid,
          ],
        );
      }

      const stepMetadata = {
        runId: runId || null,
        stepSequence: stepSequence ?? null,
        stepLabel: stepLabel || null,
        scenarioTitle: title || null,
        instanceId: instanceId || null,
        nodeId: nodeId || null,
        gatewayResponseId: responseId || null,
        ...(normalizedUrl ? { conversationUrl: normalizedUrl } : {}),
      };

      if (String(prompt || '').trim()) {
        this.database.run(
          `
            INSERT INTO conversation_messages (
              message_id,
              conversation_uid,
              project_id,
              role,
              content,
              model,
              reasoning,
              source_type,
              metadata_json,
              created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            createUid('msg'),
            conversationUid,
            ctx.projectId,
            'user',
            String(prompt),
            model || null,
            reasoning || null,
            resolvedSourceType,
            serializeJson(stepMetadata),
            now,
          ],
        );
      }

      if (String(responseText || '').trim()) {
        this.database.run(
          `
            INSERT INTO conversation_messages (
              message_id,
              conversation_uid,
              project_id,
              role,
              content,
              model,
              reasoning,
              source_type,
              metadata_json,
              created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            createUid('msg'),
            conversationUid,
            ctx.projectId,
            'assistant',
            String(responseText),
            model || null,
            reasoning || null,
            resolvedSourceType,
            serializeJson(stepMetadata),
            new Date(Date.now() + 1).toISOString(),
          ],
        );
      }
    });

    const updated = mapConversationRow(this.getRowByUid(ctx.projectId, conversationUid));
    if (updated?.isPrimary && ctx.projectDirectory) {
      syncProjectJsonPrimaryConversation(
        ctx.projectDirectory,
        updated.gatewayConversationKey,
        updated.gatewayConversationId,
        this.projectManager,
        ctx.projectId,
      );
    }

    this.emitEvent('conversation.updated', {
      projectId: ctx.projectId,
      entityId: conversationUid,
      revision: updated?.revision || 1,
      origin,
      actorId: actor,
      payload: { action: resolvedSourceType, conversation: updated },
    });

    return updated;
  }

  /**
   * Đánh dấu conversation đang có ở project.json bị hết hạn khi runner fallback hoặc lỗi 404/adapter.
   */
  markConversationExpired(projectContextOrId, { conversationUid = null, gatewayConversationKey = null } = {}) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    const row = conversationUid
      ? this.getRowByUid(ctx.projectId, conversationUid)
      : gatewayConversationKey
        ? this.getRowByGatewayKey(ctx.projectId, gatewayConversationKey)
        : null;
    if (!row) return null;

    const now = new Date().toISOString();
    this.database.transaction(() => {
      this.database.run(
        `
          UPDATE project_conversations
          SET status = 'expired', revision = revision + 1, updated_at = ?
          WHERE conversation_uid = ?
        `,
        [now, row.conversation_uid],
      );
    });
    const updated = mapConversationRow(this.getRowByUid(ctx.projectId, row.conversation_uid));
    this.emitEvent('conversation.updated', {
      projectId: ctx.projectId,
      entityId: row.conversation_uid,
      revision: updated?.revision || null,
      origin: 'system',
      actorId: 'system',
      payload: { action: 'expired', conversation: updated },
    });
    return updated;
  }

  async sendMessage(
    projectContextOrId,
    {
      conversationUid = null,
      gatewayConversationKey = null,
      conversationUrl = null,
      prompt,
      model = undefined,
      reasoning = undefined,
      sourceType = 'manual-chat',
      instanceId = null,
      nodeId = null,
      idempotencyKey = null,
      actor = 'user-ui',
      origin = 'ui',
    } = {},
  ) {
    if (!this.webGatewayService) {
      throw createServiceError('WebGatewayService chưa sẵn sàng để gửi tin nhắn.', {
        code: 'MISSING_GATEWAY_SERVICE',
      });
    }

    const ctx = this.resolveProjectContext(projectContextOrId);
    this.ensureBootstrappedFromProject(ctx);

    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      throw createServiceError('Nội dung tin nhắn không được để trống.', {
        code: 'INVALID_INPUT',
      });
    }

    if (idempotencyKey) {
      const idemCacheKey = `${ctx.projectId}:${String(idempotencyKey)}`;
      if (this.completedIdempotencyResults.has(idemCacheKey)) {
        return this.completedIdempotencyResults.get(idemCacheKey);
      }
    }

    let row = conversationUid
      ? this.getRowByUid(ctx.projectId, String(conversationUid).trim())
      : null;
    if (!row && gatewayConversationKey) {
      row = this.getRowByGatewayKey(ctx.projectId, String(gatewayConversationKey).trim());
    }
    if (!row && conversationUrl) {
      row = this.getRowByConversationUrl(ctx.projectId, String(conversationUrl).trim());
    }
    if (!row) {
      throw createServiceError('Không tìm thấy hội thoại để gửi tin nhắn.', {
        code: 'NOT_FOUND',
      });
    }

    const uid = row.conversation_uid;
    if (this.activeTurns.has(uid)) {
      throw createServiceError('Hội thoại này đang chờ AI phản hồi. Vui lòng đợi hoặc bấm Hủy.', {
        code: 'CONVERSATION_BUSY',
      });
    }

    if (typeof this.isConversationInUseByRunningWorkflow === 'function') {
      const locked = this.isConversationInUseByRunningWorkflow(
        ctx.projectId,
        uid,
        row.gateway_conversation_key,
      );
      if (locked) {
        throw createServiceError(
          'Hội thoại này đang được một bước Flow chạy (running) sử dụng. Hãy đợi bước đó xong hoặc tạm dừng.',
          { code: 'CONVERSATION_LOCKED_BY_WORKFLOW' },
        );
      }
    }

    const existingMeta = parseJsonSafe(row.source_metadata_json, {});
    const existingConversationUrl = String(existingMeta?.conversationUrl || '').trim() || undefined;
    const projectTextConfig = resolveProjectTextConfig({
      projectContext: ctx,
      projectManager: this.projectManager,
      webGatewayService: this.webGatewayService,
    });
    const explicitModel = String(model || '').trim();
    if (explicitModel) {
      try {
        assertModelMatchesLockedProvider({
          lockedProvider: projectTextConfig.lockedProvider,
          model: explicitModel,
          contextLabel: 'gửi tin nhắn hội thoại',
        });
      } catch (err) {
        throw createServiceError(err.message, {
          code: err.code || 'PROJECT_PROVIDER_MISMATCH',
        });
      }
    }
    const rowModel = String(row.model || '').trim();
    const compatibleRowModel =
      rowModel &&
      (!projectTextConfig.lockedProvider ||
        extractTextProviderFromModel(rowModel) === projectTextConfig.lockedProvider)
        ? rowModel
        : '';
    const resolvedModel =
      explicitModel || compatibleRowModel || projectTextConfig.textModel || undefined;
    const resolvedReasoning =
      normalizeReasoningOrEmpty(reasoning) ||
      normalizeReasoningOrEmpty(row.reasoning) ||
      projectTextConfig.textReasoning ||
      undefined;
    const abortController = new AbortController();
    this.activeTurns.set(uid, {
      abortController,
      startedAt: new Date().toISOString(),
      sourceType,
    });

    this.emitEvent('conversation.turn.started', {
      projectId: ctx.projectId,
      entityId: uid,
      origin,
      actorId: actor,
      payload: { conversationUid: uid, sourceType },
    });

    try {
      const response = await this.webGatewayService.runV2Response({
        model: resolvedModel,
        prompt: cleanPrompt,
        reasoning: resolvedReasoning,
        conversationKey: row.gateway_conversation_key || undefined,
        conversationId:
          !row.gateway_conversation_key && row.gateway_conversation_id
            ? row.gateway_conversation_id
            : undefined,
        conversationUrl: existingConversationUrl,
        signal: abortController.signal,
      });

      const userNow = new Date().toISOString();
      const assistantNow = new Date(Date.now() + 1).toISOString();
      const nextGatewayKey = response.conversationKey || row.gateway_conversation_key || null;
      const nextGatewayId = response.conversationId || row.gateway_conversation_id || null;
      const nextConversationUrl = response.conversationUrl || existingConversationUrl || null;
      const nextMeta = nextConversationUrl
        ? { ...existingMeta, conversationUrl: nextConversationUrl }
        : existingMeta;
      const nextModel = response.model || resolvedModel || row.model || null;
      const nextReasoning = resolvedReasoning || row.reasoning || null;
      const nextTitle =
        row.title === 'Hội thoại mới' && Number(row.message_count || 0) === 0
          ? deriveShortTitle(cleanPrompt, row.title)
          : row.title;

      const userMsgId = createUid('msg');
      const assistantMsgId = createUid('msg');
      const baseMeta = {
        instanceId: instanceId || null,
        nodeId: nodeId || null,
        idempotencyKey: idempotencyKey || null,
        ...(nextConversationUrl ? { conversationUrl: nextConversationUrl } : {}),
      };

      this.database.transaction(() => {
        this.database.run(
          `
            UPDATE project_conversations
            SET
              title = ?,
              gateway_conversation_key = ?,
              gateway_conversation_id = ?,
              model = ?,
              reasoning = ?,
              source_metadata_json = ?,
              status = 'active',
              revision = revision + 1,
              updated_at = ?,
              last_message_at = ?
            WHERE conversation_uid = ?
          `,
          [
            nextTitle,
            nextGatewayKey,
            nextGatewayId,
            nextModel,
            nextReasoning,
            serializeJson(nextMeta),
            assistantNow,
            assistantNow,
            uid,
          ],
        );

        this.database.run(
          `
            INSERT INTO conversation_messages (
              message_id,
              conversation_uid,
              project_id,
              role,
              content,
              model,
              reasoning,
              source_type,
              metadata_json,
              created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            userMsgId,
            uid,
            ctx.projectId,
            'user',
            cleanPrompt,
            nextModel,
            nextReasoning,
            sourceType,
            serializeJson(baseMeta),
            userNow,
          ],
        );

        this.database.run(
          `
            INSERT INTO conversation_messages (
              message_id,
              conversation_uid,
              project_id,
              role,
              content,
              model,
              reasoning,
              source_type,
              metadata_json,
              created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            assistantMsgId,
            uid,
            ctx.projectId,
            'assistant',
            response.outputText,
            nextModel,
            nextReasoning,
            sourceType,
            serializeJson({
              ...baseMeta,
              gatewayResponseId: response.id || null,
            }),
            assistantNow,
          ],
        );
      });

      if (Boolean(row.is_primary) && ctx.projectDirectory) {
        syncProjectJsonPrimaryConversation(
          ctx.projectDirectory,
          nextGatewayKey,
          nextGatewayId,
          this.projectManager,
          ctx.projectId,
        );
      }

      const detail = this.getConversation(ctx, { conversationUid: uid });
      this.emitEvent('conversation.updated', {
        projectId: ctx.projectId,
        entityId: uid,
        revision: detail.conversation.revision,
        origin,
        actorId: actor,
        payload: {
          action: 'message-sent',
          conversation: detail.conversation,
          assistantMessageId: assistantMsgId,
        },
      });

      const result = {
        ...detail,
        userMessage: detail.messages.find((m) => m.messageId === userMsgId) || null,
        assistantMessage:
          detail.messages.find((m) => m.messageId === assistantMsgId) || null,
      };

      if (idempotencyKey) {
        const idemCacheKey = `${ctx.projectId}:${String(idempotencyKey)}`;
        this.completedIdempotencyResults.set(idemCacheKey, result);
        if (this.completedIdempotencyResults.size > 200) {
          const oldest = this.completedIdempotencyResults.keys().next().value;
          this.completedIdempotencyResults.delete(oldest);
        }
      }

      return result;
    } catch (error) {
      const isExpiredError =
        !abortController.signal.aborted &&
        (error?.code === 'GATEWAY_ADAPTER_ERROR' ||
          error?.statusCode === 404 ||
          error?.statusCode === 409) &&
        Boolean(row.gateway_conversation_key || row.gateway_conversation_id);

      if (isExpiredError) {
        this.markConversationExpired(ctx, { conversationUid: uid });
        throw createServiceError(
          'Phiên hội thoại trên Gateway đã hết hạn hoặc không còn tồn tại. Hãy mở phiên mới kèm ngữ cảnh để tiếp tục.',
          {
            code: 'CONVERSATION_EXPIRED',
            statusCode: error?.statusCode || 410,
            details: { conversationUid: uid, gatewayError: error.message },
          },
        );
      }

      throw error;
    } finally {
      this.activeTurns.delete(uid);
      this.emitEvent('conversation.turn.finished', {
        projectId: ctx.projectId,
        entityId: uid,
        origin,
        actorId: actor,
        payload: { conversationUid: uid },
      });
    }
  }

  cancelMessage(projectContextOrId, { conversationUid } = {}) {
    const ctx = this.resolveProjectContext(projectContextOrId);
    const uid = String(conversationUid || '').trim();
    if (!uid) return { cancelled: false };

    const active = this.activeTurns.get(uid);
    if (!active) return { cancelled: false };

    active.abortController.abort(new Error('Người dùng đã hủy lượt gửi tin nhắn.'));
    return { cancelled: true, conversationUid: uid, projectId: ctx.projectId };
  }

  /**
   * Khôi phục ngữ cảnh khi phiên Gateway cũ hết hạn:
   * Tạo phiên Gateway mới sạch sẽ với phần ngữ cảnh gần nhất + yêu cầu tiếp theo,
   * cập nhật lại gateway_conversation_key mới cho chính conversationUid hiện tại.
   */
  async recoverConversationContext(
    projectContextOrId,
    {
      conversationUid,
      contextText = '',
      followUpPrompt = '',
      model = undefined,
      reasoning = undefined,
      sourceType = 'human-review-chat',
      instanceId = null,
      nodeId = null,
      actor = 'user-ui',
      origin = 'ui',
    } = {},
  ) {
    if (!this.webGatewayService) {
      throw createServiceError('WebGatewayService chưa sẵn sàng.', {
        code: 'MISSING_GATEWAY_SERVICE',
      });
    }

    const ctx = this.resolveProjectContext(projectContextOrId);
    const uid = String(conversationUid || '').trim();
    const row = this.getRowByUid(ctx.projectId, uid);
    if (!row) {
      throw createServiceError(`Không tìm thấy hội thoại "${uid}" để khôi phục.`, {
        code: 'NOT_FOUND',
      });
    }

    if (this.activeTurns.has(uid)) {
      throw createServiceError('Hội thoại đang xử lý một lượt khác.', {
        code: 'CONVERSATION_BUSY',
      });
    }

    // Gom ngữ cảnh từ contextText hoặc 4 tin nhắn gần nhất trong DB
    let effectiveContext = String(contextText || '').trim();
    if (!effectiveContext) {
      const recentMsgs = this.database
        .query(
          `
            SELECT role, content
            FROM conversation_messages
            WHERE conversation_uid = ? AND role IN ('user', 'assistant')
            ORDER BY created_at DESC, rowid DESC
            LIMIT 4
          `,
          [uid],
        )
        .reverse();
      effectiveContext = recentMsgs
        .map((m) => `[${m.role === 'user' ? 'Người dùng' : 'AI'}]:\n${m.content}`)
        .join('\n\n---\n\n');
    }

    const cleanFollowUp = String(followUpPrompt || '').trim();
    const bootstrapPrompt = [
      'Dưới đây là ngữ cảnh nội dung gần nhất từ phiên làm việc trước (phiên cũ vừa hết hạn nên chúng ta tiếp tục ở phiên mới này):',
      '',
      '--- NGỮ CẢNH HIỆN TẠI ---',
      effectiveContext || '(Chưa có nội dung trước đó)',
      '--- HẾT NGỮ CẢNH ---',
      '',
      cleanFollowUp
        ? `Yêu cầu tiếp theo của tôi:\n${cleanFollowUp}`
        : 'Hãy xác nhận bạn đã nắm được toàn bộ ngữ cảnh trên và sẵn sàng tinh chỉnh tiếp theo yêu cầu của tôi.',
    ].join('\n');

    const projectTextConfig = resolveProjectTextConfig({
      projectContext: ctx,
      projectManager: this.projectManager,
      webGatewayService: this.webGatewayService,
    });
    const explicitModel = String(model || '').trim();
    if (explicitModel) {
      try {
        assertModelMatchesLockedProvider({
          lockedProvider: projectTextConfig.lockedProvider,
          model: explicitModel,
          contextLabel: 'khôi phục ngữ cảnh hội thoại',
        });
      } catch (err) {
        throw createServiceError(err.message, {
          code: err.code || 'PROJECT_PROVIDER_MISMATCH',
        });
      }
    }
    const rowModel = String(row.model || '').trim();
    const compatibleRowModel =
      rowModel &&
      (!projectTextConfig.lockedProvider ||
        extractTextProviderFromModel(rowModel) === projectTextConfig.lockedProvider)
        ? rowModel
        : '';
    const resolvedModel =
      explicitModel || compatibleRowModel || projectTextConfig.textModel || undefined;
    const resolvedReasoning =
      normalizeReasoningOrEmpty(reasoning) ||
      normalizeReasoningOrEmpty(row.reasoning) ||
      projectTextConfig.textReasoning ||
      undefined;
    const abortController = new AbortController();
    this.activeTurns.set(uid, {
      abortController,
      startedAt: new Date().toISOString(),
      sourceType: 'context-recovery',
    });

    this.emitEvent('conversation.turn.started', {
      projectId: ctx.projectId,
      entityId: uid,
      origin,
      actorId: actor,
      payload: { conversationUid: uid, sourceType: 'context-recovery' },
    });

    try {
      const response = await this.webGatewayService.runV2Response({
        model: resolvedModel,
        prompt: bootstrapPrompt,
        reasoning: resolvedReasoning,
        signal: abortController.signal,
      });

      const sysNow = new Date().toISOString();
      const userNow = new Date(Date.now() + 1).toISOString();
      const assistantNow = new Date(Date.now() + 2).toISOString();
      const nextKey = response.conversationKey || null;
      const nextId = response.conversationId || null;
      const nextModel = response.model || resolvedModel || row.model || null;
      const nextReasoning = resolvedReasoning || row.reasoning || null;

      this.database.transaction(() => {
        this.database.run(
          `
            UPDATE project_conversations
            SET
              gateway_conversation_key = ?,
              gateway_conversation_id = ?,
              model = ?,
              reasoning = ?,
              status = 'active',
              revision = revision + 1,
              updated_at = ?,
              last_message_at = ?
            WHERE conversation_uid = ?
          `,
          [
            nextKey,
            nextId,
            nextModel,
            nextReasoning,
            assistantNow,
            assistantNow,
            uid,
          ],
        );

        this.database.run(
          `
            INSERT INTO conversation_messages (
              message_id,
              conversation_uid,
              project_id,
              role,
              content,
              model,
              reasoning,
              source_type,
              metadata_json,
              created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            createUid('msg'),
            uid,
            ctx.projectId,
            'system',
            'Đã mở phiên Gateway mới và nạp lại ngữ cảnh gần nhất.',
            nextModel,
            nextReasoning,
            'context-recovery',
            serializeJson({ previousGatewayKey: row.gateway_conversation_key || null }),
            sysNow,
          ],
        );

        if (cleanFollowUp) {
          this.database.run(
            `
              INSERT INTO conversation_messages (
                message_id,
                conversation_uid,
                project_id,
                role,
                content,
                model,
                reasoning,
                source_type,
                metadata_json,
                created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `,
            [
              createUid('msg'),
              uid,
              ctx.projectId,
              'user',
              cleanFollowUp,
              nextModel,
              nextReasoning,
              sourceType,
              serializeJson({ instanceId, nodeId, recoveredContext: true }),
              userNow,
            ],
          );
        }

        this.database.run(
          `
            INSERT INTO conversation_messages (
              message_id,
              conversation_uid,
              project_id,
              role,
              content,
              model,
              reasoning,
              source_type,
              metadata_json,
              created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            createUid('msg'),
            uid,
            ctx.projectId,
            'assistant',
            response.outputText,
            nextModel,
            nextReasoning,
            sourceType,
            serializeJson({
              instanceId,
              nodeId,
              gatewayResponseId: response.id || null,
              recoveredContext: true,
            }),
            assistantNow,
          ],
        );
      });

      if (Boolean(row.is_primary) && ctx.projectDirectory) {
        syncProjectJsonPrimaryConversation(
          ctx.projectDirectory,
          nextKey,
          nextId,
          this.projectManager,
          ctx.projectId,
        );
      }

      const detail = this.getConversation(ctx, { conversationUid: uid });
      this.emitEvent('conversation.updated', {
        projectId: ctx.projectId,
        entityId: uid,
        revision: detail.conversation.revision,
        origin,
        actorId: actor,
        payload: { action: 'context-recovered', conversation: detail.conversation },
      });

      return detail;
    } finally {
      this.activeTurns.delete(uid);
      this.emitEvent('conversation.turn.finished', {
        projectId: ctx.projectId,
        entityId: uid,
        origin,
        actorId: actor,
        payload: { conversationUid: uid },
      });
    }
  }
}

module.exports = {
  ConversationService,
  CONVERSATION_KINDS,
  CONVERSATION_STATUSES,
  MESSAGE_ROLES,
};
