'use strict';

const crypto = require('node:crypto');

const ACTIVE_STATUSES = Object.freeze(['pending', 'awaiting_feedback', 'processing']);
const MAX_STORED_BINDINGS = 200;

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
    resolutionLabel: row.resolution_label || null,
    resolvedBy: row.resolved_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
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
            resolution_label,
            resolved_by,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      if (!existing || (existing.status !== 'pending' && existing.status !== 'awaiting_feedback')) {
        return null;
      }
      this.db.run(
        `
          UPDATE telegram_action_bindings
          SET status = 'awaiting_feedback',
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
              updated_at = ?
          WHERE action_token = ?
        `,
        [now, String(actionToken)],
      );
      return this.getByToken(actionToken);
    });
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
    return total;
  }
}

module.exports = {
  TelegramActionStore,
  createActionToken,
  mapBindingRow,
};
