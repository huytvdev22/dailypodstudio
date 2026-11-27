'use strict';

const crypto = require('node:crypto');

const ACTIVE_STATUSES = Object.freeze(['pending', 'awaiting_feedback', 'chatting', 'processing']);
const MAX_STORED_BINDINGS = 200;
const MAX_STORED_UI_TOKENS = 400;

function safeParseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function createActionToken() {
  return `tga_${crypto.randomBytes(6).toString('hex')}`;
}

function createTurnToken() {
  return `tgt_${crypto.randomBytes(6).toString('hex')}`;
}

function createUiToken() {
  return `tgu_${crypto.randomBytes(6).toString('hex')}`;
}

function mapBindingRow(row) {
  if (!row) return null;
  const rawIndices = safeParseJson(row.failed_indices_json, []);
  const failedIndices = Array.isArray(rawIndices)
    ? rawIndices.map((idx) => Number(idx)).filter((idx) => Number.isInteger(idx) && idx >= 0)
    : [];

  return {
    actionToken: row.action_token,
    kind: row.kind,
    instanceId: row.instance_id,
    projectId: row.project_id || null,
    nodeId: row.node_id || null,
    forEachNodeId: row.for_each_node_id || null,
    failedIndices,
    chatId: String(row.chat_id || ''),
    messageId: row.message_id !== null && row.message_id !== undefined ? Number(row.message_id) : null,
    promptMessageId:
      row.prompt_message_id !== null && row.prompt_message_id !== undefined
        ? Number(row.prompt_message_id)
        : null,
    messageTextHtml: row.message_text_html || '',
    status: row.status || 'pending',
    chatMode: row.chat_mode || null,
    chatTargetPath: row.chat_target_path || null,
    resolutionLabel: row.resolution_label || null,
    resolvedBy: row.resolved_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapReviewTurnRow(row) {
  if (!row) return null;
  return {
    turnToken: row.turn_token,
    parentActionToken: row.parent_action_token,
    turnType: row.turn_type,
    turnIndex: Number(row.turn_index || 0),
    chatId: String(row.chat_id || ''),
    messageId: row.message_id !== null && row.message_id !== undefined ? Number(row.message_id) : null,
    conversationUid: row.conversation_uid || null,
    assistantMessageId: row.assistant_message_id || null,
    draftText: row.draft_text !== null && row.draft_text !== undefined ? String(row.draft_text) : null,
    imageRelativePath: row.image_relative_path || null,
    status: row.status || 'active',
    createdAt: row.created_at,
  };
}

function mapChatSessionRow(row) {
  if (!row) return null;
  return {
    chatId: String(row.chat_id || ''),
    selectedProjectId: row.selected_project_id || null,
    inputMode: row.input_mode || 'idle',
    modeContext: safeParseJson(row.mode_context_json, {}),
    aiRouterEnabled: row.ai_router_enabled !== 0,
    updatedAt: row.updated_at || null,
  };
}

function mapUiTokenRow(row) {
  if (!row) return null;
  return {
    uiToken: row.ui_token,
    kind: row.kind,
    chatId: String(row.chat_id || ''),
    payload: safeParseJson(row.payload_json, {}),
    createdAt: row.created_at,
  };
}

/**
 * Store SQLite bền vững cho ánh xạ nút bấm inline Telegram <-> Workflow action.
 * Đảm bảo callback_data luôn ngắn (< 32 bytes) và chống bấm đúp nguyên tử.
 */
class TelegramActionStore {
  constructor({ database, maxRecords = MAX_STORED_BINDINGS } = {}) {
    if (!database) {
      throw new Error('TelegramActionStore yêu cầu DurableExecutionDatabase.');
    }
    this.db = database;
    this.maxRecords = Math.max(20, Number(maxRecords || MAX_STORED_BINDINGS));
  }

  create(record = {}) {
    const actionToken = record.actionToken || createActionToken();
    const now = new Date().toISOString();
    const failedIndices = Array.isArray(record.failedIndices)
      ? record.failedIndices
          .map((idx) => Number(idx))
          .filter((idx) => Number.isInteger(idx) && idx >= 0)
      : [];

    return this.db.transaction(() => {
      this.db.run(
        `
          INSERT INTO telegram_action_bindings (
            action_token,
            kind,
            instance_id,
            project_id,
            node_id,
            for_each_node_id,
            failed_indices_json,
            chat_id,
            message_id,
            prompt_message_id,
            message_text_html,
            status,
            chat_mode,
            chat_target_path,
            resolution_label,
            resolved_by,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          actionToken,
          String(record.kind || 'human_review'),
          String(record.instanceId || ''),
          record.projectId ? String(record.projectId) : null,
          record.nodeId ? String(record.nodeId) : null,
          record.forEachNodeId ? String(record.forEachNodeId) : null,
          JSON.stringify(failedIndices),
          String(record.chatId || ''),
          record.messageId !== null && record.messageId !== undefined ? Number(record.messageId) : null,
          record.promptMessageId !== null && record.promptMessageId !== undefined
            ? Number(record.promptMessageId)
            : null,
          String(record.messageTextHtml || ''),
          String(record.status || 'pending'),
          record.chatMode ? String(record.chatMode) : null,
          record.chatTargetPath ? String(record.chatTargetPath) : null,
          record.resolutionLabel ? String(record.resolutionLabel) : null,
          record.resolvedBy ? String(record.resolvedBy) : null,
          now,
          now,
        ],
      );

      this.pruneOldRecordsLocked();
      return this.getByToken(actionToken);
    });
  }

  getByToken(actionToken) {
    if (!actionToken) return null;
    const row = this.db.get(
      'SELECT * FROM telegram_action_bindings WHERE action_token = ?',
      [String(actionToken)],
    );
    return mapBindingRow(row);
  }

  attachMessage(actionToken, { messageId = null, messageTextHtml = undefined } = {}) {
    if (!actionToken) return null;
    const existing = this.getByToken(actionToken);
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextMessageId =
      messageId !== null && messageId !== undefined ? Number(messageId) : existing.messageId;
    const nextHtml =
      messageTextHtml !== undefined ? String(messageTextHtml) : existing.messageTextHtml;

    this.db.run(
      `
        UPDATE telegram_action_bindings
        SET message_id = ?, message_text_html = ?, updated_at = ?
        WHERE action_token = ?
      `,
      [nextMessageId, nextHtml, now, String(actionToken)],
    );

    return this.getByToken(actionToken);
  }

  setAwaitingFeedback(actionToken, { promptMessageId = null } = {}) {
    if (!actionToken) return null;
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const existing = this.getByToken(actionToken);
      if (
        !existing ||
        (existing.status !== 'pending' &&
          existing.status !== 'awaiting_feedback' &&
          existing.status !== 'chatting')
      ) {
        return null;
      }
      this.db.run(
        `
          UPDATE telegram_action_bindings
          SET status = 'awaiting_feedback',
              chat_mode = NULL,
              chat_target_path = NULL,
              prompt_message_id = ?,
              updated_at = ?
          WHERE action_token = ?
        `,
        [
          promptMessageId !== null && promptMessageId !== undefined
            ? Number(promptMessageId)
            : existing.promptMessageId,
          now,
          String(actionToken),
        ],
      );
      return this.getByToken(actionToken);
    });
  }

  resetToPending(actionToken) {
    if (!actionToken) return null;
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const existing = this.getByToken(actionToken);
      if (!existing || existing.status === 'resolved' || existing.status === 'expired') {
        return existing;
      }
      this.db.run(
        `
          UPDATE telegram_action_bindings
          SET status = 'pending',
              prompt_message_id = NULL,
              chat_mode = NULL,
              chat_target_path = NULL,
              updated_at = ?
          WHERE action_token = ?
        `,
        [now, String(actionToken)],
      );
      return this.getByToken(actionToken);
    });
  }

  setChatting(actionToken, { chatMode = 'text', chatTargetPath = null, promptMessageId = null } = {}) {
    if (!actionToken) return { binding: null, deactivatedBindings: [] };
    const now = new Date().toISOString();
    const resolvedMode = chatMode === 'image' ? 'image' : 'text';
    const resolvedTargetPath = chatTargetPath ? String(chatTargetPath) : null;

    return this.db.transaction(() => {
      const existing = this.getByToken(actionToken);
      if (
        !existing ||
        (existing.status !== 'pending' &&
          existing.status !== 'awaiting_feedback' &&
          existing.status !== 'chatting')
      ) {
        return { binding: null, deactivatedBindings: [] };
      }

      const otherRows = this.db.query(
        `
          SELECT *
          FROM telegram_action_bindings
          WHERE chat_id = ?
            AND action_token != ?
            AND status IN ('chatting', 'awaiting_feedback')
        `,
        [String(existing.chatId), String(actionToken)],
      );
      const deactivatedBindings = otherRows.map(mapBindingRow);

      if (deactivatedBindings.length > 0) {
        this.db.run(
          `
            UPDATE telegram_action_bindings
            SET status = 'pending',
                prompt_message_id = NULL,
                chat_mode = NULL,
                chat_target_path = NULL,
                updated_at = ?
            WHERE chat_id = ?
              AND action_token != ?
              AND status IN ('chatting', 'awaiting_feedback')
          `,
          [now, String(existing.chatId), String(actionToken)],
        );
      }

      const nextPromptId =
        promptMessageId !== null && promptMessageId !== undefined
          ? Number(promptMessageId)
          : existing.promptMessageId;

      this.db.run(
        `
          UPDATE telegram_action_bindings
          SET status = 'chatting',
              chat_mode = ?,
              chat_target_path = ?,
              prompt_message_id = ?,
              updated_at = ?
          WHERE action_token = ?
        `,
        [resolvedMode, resolvedTargetPath, nextPromptId, now, String(actionToken)],
      );

      return {
        binding: this.getByToken(actionToken),
        deactivatedBindings,
      };
    });
  }

  updateChatTargetPath(actionToken, chatTargetPath = null) {
    if (!actionToken) return null;
    const now = new Date().toISOString();
    this.db.run(
      `
        UPDATE telegram_action_bindings
        SET chat_target_path = ?, updated_at = ?
        WHERE action_token = ?
      `,
      [chatTargetPath ? String(chatTargetPath) : null, now, String(actionToken)],
    );
    return this.getByToken(actionToken);
  }

  findAwaitingByPrompt(chatId, promptMessageId) {
    if (!chatId || promptMessageId === null || promptMessageId === undefined) return null;
    const row = this.db.get(
      `
        SELECT *
        FROM telegram_action_bindings
        WHERE chat_id = ?
          AND prompt_message_id = ?
          AND status = 'awaiting_feedback'
        ORDER BY updated_at DESC
        LIMIT 1
      `,
      [String(chatId), Number(promptMessageId)],
    );
    return mapBindingRow(row);
  }

  findLatestAwaitingByChat(chatId) {
    if (!chatId) return null;
    const row = this.db.get(
      `
        SELECT *
        FROM telegram_action_bindings
        WHERE chat_id = ?
          AND status = 'awaiting_feedback'
        ORDER BY updated_at DESC
        LIMIT 1
      `,
      [String(chatId)],
    );
    return mapBindingRow(row);
  }

  findChattingByMessage(chatId, messageId) {
    if (!chatId || messageId === null || messageId === undefined) return null;
    const numericMsgId = Number(messageId);
    const directRow = this.db.get(
      `
        SELECT *
        FROM telegram_action_bindings
        WHERE chat_id = ?
          AND status = 'chatting'
          AND (message_id = ? OR prompt_message_id = ?)
        ORDER BY updated_at DESC
        LIMIT 1
      `,
      [String(chatId), numericMsgId, numericMsgId],
    );
    if (directRow) {
      return mapBindingRow(directRow);
    }

    const turnRow = this.db.get(
      `
        SELECT b.*
        FROM telegram_review_turns t
        JOIN telegram_action_bindings b
          ON b.action_token = t.parent_action_token
        WHERE t.chat_id = ?
          AND t.message_id = ?
          AND b.status = 'chatting'
        ORDER BY t.created_at DESC
        LIMIT 1
      `,
      [String(chatId), numericMsgId],
    );
    return mapBindingRow(turnRow);
  }

  findLatestChattingByChat(chatId) {
    if (!chatId) return null;
    const row = this.db.get(
      `
        SELECT *
        FROM telegram_action_bindings
        WHERE chat_id = ?
          AND status = 'chatting'
        ORDER BY updated_at DESC
        LIMIT 1
      `,
      [String(chatId)],
    );
    return mapBindingRow(row);
  }

  createReviewTurn(record = {}) {
    const turnToken = record.turnToken || createTurnToken();
    const now = new Date().toISOString();
    this.db.run(
      `
        INSERT INTO telegram_review_turns (
          turn_token,
          parent_action_token,
          turn_type,
          turn_index,
          chat_id,
          message_id,
          conversation_uid,
          assistant_message_id,
          draft_text,
          image_relative_path,
          status,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        turnToken,
        String(record.parentActionToken || ''),
        String(record.turnType || 'text_reply'),
        Number(record.turnIndex || 0),
        String(record.chatId || ''),
        record.messageId !== null && record.messageId !== undefined ? Number(record.messageId) : null,
        record.conversationUid ? String(record.conversationUid) : null,
        record.assistantMessageId ? String(record.assistantMessageId) : null,
        record.draftText !== null && record.draftText !== undefined ? String(record.draftText) : null,
        record.imageRelativePath ? String(record.imageRelativePath) : null,
        String(record.status || 'active'),
        now,
      ],
    );
    return this.getReviewTurn(turnToken);
  }

  attachTurnMessage(turnToken, messageId) {
    if (!turnToken || messageId === null || messageId === undefined) return null;
    this.db.run(
      `
        UPDATE telegram_review_turns
        SET message_id = ?
        WHERE turn_token = ?
      `,
      [Number(messageId), String(turnToken)],
    );
    return this.getReviewTurn(turnToken);
  }

  getReviewTurn(turnToken) {
    if (!turnToken) return null;
    const row = this.db.get(
      'SELECT * FROM telegram_review_turns WHERE turn_token = ?',
      [String(turnToken)],
    );
    return mapReviewTurnRow(row);
  }

  getNextTurnIndex(parentActionToken) {
    if (!parentActionToken) return 1;
    const val = this.db.getScalar(
      `
        SELECT COALESCE(MAX(turn_index), 0) + 1
        FROM telegram_review_turns
        WHERE parent_action_token = ?
          AND turn_type IN ('text_reply', 'image_revision')
      `,
      [String(parentActionToken)],
    );
    return Math.max(1, Number(val || 1));
  }

  listReviewTurnsByBinding(parentActionToken) {
    if (!parentActionToken) return [];
    const rows = this.db.query(
      `
        SELECT *
        FROM telegram_review_turns
        WHERE parent_action_token = ?
        ORDER BY created_at ASC, rowid ASC
      `,
      [String(parentActionToken)],
    );
    return rows.map(mapReviewTurnRow);
  }

  markReviewTurnsResolvedByBinding(parentActionToken) {
    if (!parentActionToken) return 0;
    this.db.run(
      `
        UPDATE telegram_review_turns
        SET status = 'resolved'
        WHERE parent_action_token = ?
          AND status = 'active'
      `,
      [String(parentActionToken)],
    );
    return 1;
  }

  /**
   * Claim nguyên tử chuyển status -> 'processing' để chặn bấm đúp / race condition.
   */
  claimForProcessing(actionToken, allowedStatuses = ['pending', 'awaiting_feedback']) {
    if (!actionToken) return { claimed: false, binding: null };
    const allowed = new Set(Array.isArray(allowedStatuses) ? allowedStatuses : ['pending']);

    return this.db.transaction(() => {
      const existing = this.getByToken(actionToken);
      if (!existing) {
        return { claimed: false, binding: null };
      }
      if (!allowed.has(existing.status)) {
        return { claimed: false, binding: existing };
      }

      const now = new Date().toISOString();
      this.db.run(
        `
          UPDATE telegram_action_bindings
          SET status = 'processing', updated_at = ?
          WHERE action_token = ?
        `,
        [now, String(actionToken)],
      );
      return {
        claimed: true,
        binding: this.getByToken(actionToken),
      };
    });
  }

  markResolved(actionToken, { resolutionLabel = null, resolvedBy = 'telegram', status = 'resolved' } = {}) {
    if (!actionToken) return null;
    const now = new Date().toISOString();
    const targetStatus = status === 'expired' ? 'expired' : 'resolved';
    this.db.run(
      `
        UPDATE telegram_action_bindings
        SET status = ?,
            resolution_label = ?,
            resolved_by = ?,
            updated_at = ?
        WHERE action_token = ?
      `,
      [
        targetStatus,
        resolutionLabel ? String(resolutionLabel) : null,
        resolvedBy ? String(resolvedBy) : null,
        now,
        String(actionToken),
      ],
    );
    return this.getByToken(actionToken);
  }

  listActiveByInstance(instanceId, { nodeId = null, kind = null } = {}) {
    if (!instanceId) return [];
    const clauses = [
      'instance_id = ?',
      `status IN (${ACTIVE_STATUSES.map(() => '?').join(', ')})`,
    ];
    const params = [String(instanceId), ...ACTIVE_STATUSES];

    if (nodeId) {
      clauses.push('node_id = ?');
      params.push(String(nodeId));
    }
    if (kind) {
      clauses.push('kind = ?');
      params.push(String(kind));
    }

    const rows = this.db.query(
      `
        SELECT *
        FROM telegram_action_bindings
        WHERE ${clauses.join(' AND ')}
        ORDER BY created_at DESC, rowid DESC
      `,
      params,
    );
    return rows.map(mapBindingRow);
  }

  findLatestByInstanceAndKind(instanceId, kind, { chatId = null } = {}) {
    if (!instanceId || !kind) return null;
    const clauses = ['instance_id = ?', 'kind = ?'];
    const params = [String(instanceId), String(kind)];
    if (chatId) {
      clauses.push('chat_id = ?');
      params.push(String(chatId));
    }
    const row = this.db.get(
      `
        SELECT *
        FROM telegram_action_bindings
        WHERE ${clauses.join(' AND ')}
        ORDER BY created_at DESC, rowid DESC
        LIMIT 1
      `,
      params,
    );
    return mapBindingRow(row);
  }

  pruneOldRecordsLocked() {
    const total = Number(
      this.db.getScalar('SELECT COUNT(*) FROM telegram_action_bindings') || 0,
    );
    if (total <= this.maxRecords) return 0;

    this.db.run(
      `
        DELETE FROM telegram_action_bindings
        WHERE status IN ('resolved', 'expired')
          AND action_token NOT IN (
            SELECT action_token
            FROM telegram_action_bindings
            ORDER BY created_at DESC, rowid DESC
            LIMIT ?
          )
      `,
      [this.maxRecords],
    );
      this.db.run(
        `
        DELETE FROM telegram_review_turns
        WHERE parent_action_token NOT IN (
          SELECT action_token
          FROM telegram_action_bindings
        )
      `,
      );
      return total;
  }

  getChatSession(chatId) {
    if (!chatId) return null;
    const key = String(chatId);
    const row = this.db.get('SELECT * FROM telegram_chat_sessions WHERE chat_id = ?', [key]);
    if (row) return mapChatSessionRow(row);
    return {
      chatId: key,
      selectedProjectId: null,
      inputMode: 'idle',
      modeContext: {},
      aiRouterEnabled: true,
      updatedAt: null,
    };
  }

  upsertChatSession(chatId, patch = {}) {
    if (!chatId) return null;
    const key = String(chatId);
    const now = new Date().toISOString();
    const prev = this.getChatSession(key);
    const nextProjectId =
      patch.selectedProjectId !== undefined
        ? patch.selectedProjectId
          ? String(patch.selectedProjectId)
          : null
        : prev.selectedProjectId;
    const nextMode =
      patch.inputMode !== undefined ? String(patch.inputMode || 'idle') : prev.inputMode;
    const nextContext =
      patch.modeContext !== undefined && patch.modeContext && typeof patch.modeContext === 'object'
        ? patch.modeContext
        : prev.modeContext || {};
    const nextAiEnabled =
      typeof patch.aiRouterEnabled === 'boolean'
        ? patch.aiRouterEnabled
        : prev.aiRouterEnabled !== false;

    this.db.run(
      `
        INSERT INTO telegram_chat_sessions (
          chat_id,
          selected_project_id,
          input_mode,
          mode_context_json,
          ai_router_enabled,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(chat_id) DO UPDATE SET
          selected_project_id = excluded.selected_project_id,
          input_mode = excluded.input_mode,
          mode_context_json = excluded.mode_context_json,
          ai_router_enabled = excluded.ai_router_enabled,
          updated_at = excluded.updated_at
      `,
      [
        key,
        nextProjectId,
        nextMode,
        JSON.stringify(nextContext),
        nextAiEnabled ? 1 : 0,
        now,
      ],
    );

    return this.getChatSession(key);
  }

  setSelectedProject(chatId, projectId) {
    return this.upsertChatSession(chatId, {
      selectedProjectId: projectId ? String(projectId) : null,
    });
  }

  setChatInputMode(chatId, inputMode = 'idle', modeContext = {}) {
    return this.upsertChatSession(chatId, {
      inputMode: String(inputMode || 'idle'),
      modeContext: modeContext && typeof modeContext === 'object' ? modeContext : {},
    });
  }

  clearChatInputMode(chatId) {
    return this.setChatInputMode(chatId, 'idle', {});
  }

  setAiRouterEnabled(chatId, enabled) {
    return this.upsertChatSession(chatId, { aiRouterEnabled: Boolean(enabled) });
  }

  createUiToken({ kind = 'nav', chatId = '', payload = {} } = {}) {
    const uiToken = createUiToken();
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      this.db.run(
        `
          INSERT INTO telegram_ui_tokens (
            ui_token,
            kind,
            chat_id,
            payload_json,
            created_at
          ) VALUES (?, ?, ?, ?, ?)
        `,
        [
          uiToken,
          String(kind || 'nav'),
          String(chatId || ''),
          JSON.stringify(payload && typeof payload === 'object' ? payload : {}),
          now,
        ],
      );

      const total = Number(this.db.getScalar('SELECT COUNT(*) FROM telegram_ui_tokens') || 0);
      if (total > MAX_STORED_UI_TOKENS) {
        this.db.run(
          `
            DELETE FROM telegram_ui_tokens
            WHERE ui_token NOT IN (
              SELECT ui_token
              FROM telegram_ui_tokens
              ORDER BY created_at DESC, rowid DESC
              LIMIT ?
            )
          `,
          [MAX_STORED_UI_TOKENS],
        );
      }

      return this.getUiToken(uiToken);
    });
  }

  getUiToken(uiToken) {
    if (!uiToken) return null;
    const row = this.db.get('SELECT * FROM telegram_ui_tokens WHERE ui_token = ?', [
      String(uiToken),
    ]);
    return mapUiTokenRow(row);
  }

  deleteUiToken(uiToken) {
    if (!uiToken) return false;
    this.db.run('DELETE FROM telegram_ui_tokens WHERE ui_token = ?', [String(uiToken)]);
    return true;
  }
}

module.exports = {
  TelegramActionStore,
  createActionToken,
  createTurnToken,
  createUiToken,
  mapBindingRow,
  mapReviewTurnRow,
  mapChatSessionRow,
  mapUiTokenRow,
};
