'use strict';

const crypto = require('node:crypto');
const { MAX_STORED_NOTIFICATIONS } = require('./notification-constants.cjs');

function safeParseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function createNotificationId() {
  return `ntf_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function mapNotificationRow(row) {
  if (!row) return null;
  return {
    id: row.notification_id,
    category: row.category || 'system',
    eventType: row.event_type || null,
    level: row.level || 'info',
    title: row.title || '',
    message: row.message || '',
    projectId: row.project_id || null,
    source: row.source || 'system',
    dedupeKey: row.dedupe_key || null,
    actionTarget: safeParseJson(row.action_target_json, null),
    channelsRequested: safeParseJson(row.channels_requested_json, []),
    deliveryResults: safeParseJson(row.delivery_results_json, {}),
    metadata: safeParseJson(row.metadata_json, {}),
    readAt: row.read_at || null,
    createdAt: row.created_at,
  };
}

/**
 * Store SQLite cho bảng `notifications`.
 */
class NotificationStore {
  constructor({ database, maxRecords = MAX_STORED_NOTIFICATIONS } = {}) {
    if (!database) {
      throw new Error('NotificationStore yêu cầu DurableExecutionDatabase.');
    }
    this.db = database;
    this.maxRecords = Math.max(20, Number(maxRecords || MAX_STORED_NOTIFICATIONS));
  }

  insert(record) {
    const id = record.id || createNotificationId();
    const createdAt = record.createdAt || new Date().toISOString();

    return this.db.transaction(() => {
      this.db.run(
        `
          INSERT INTO notifications (
            notification_id,
            category,
            event_type,
            level,
            title,
            message,
            project_id,
            source,
            dedupe_key,
            action_target_json,
            channels_requested_json,
            delivery_results_json,
            metadata_json,
            read_at,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          id,
          String(record.category || 'system'),
          record.eventType ? String(record.eventType) : null,
          String(record.level || 'info'),
          String(record.title || ''),
          String(record.message || ''),
          record.projectId ? String(record.projectId) : null,
          String(record.source || 'system'),
          record.dedupeKey ? String(record.dedupeKey) : null,
          record.actionTarget ? JSON.stringify(record.actionTarget) : null,
          JSON.stringify(Array.isArray(record.channelsRequested) ? record.channelsRequested : []),
          JSON.stringify(record.deliveryResults && typeof record.deliveryResults === 'object' ? record.deliveryResults : {}),
          JSON.stringify(record.metadata && typeof record.metadata === 'object' ? record.metadata : {}),
          record.readAt ? String(record.readAt) : null,
          createdAt,
        ],
      );

      this.pruneExcessLocked();
      return this.getById(id);
    });
  }

  pruneExcessLocked() {
    const total = Number(this.db.getScalar('SELECT COUNT(*) FROM notifications') || 0);
    if (total <= this.maxRecords) return 0;

    this.db.run(
      `
        DELETE FROM notifications
        WHERE notification_id NOT IN (
          SELECT notification_id
          FROM notifications
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?
        )
      `,
      [this.maxRecords],
    );
    return total - this.maxRecords;
  }

  updateDeliveryResults(notificationId, deliveryResults) {
    if (!notificationId) return null;
    const existing = this.getById(notificationId);
    if (!existing) return null;

    const merged = {
      ...(existing.deliveryResults || {}),
      ...(deliveryResults || {}),
    };

    this.db.run(
      `
        UPDATE notifications
        SET delivery_results_json = ?
        WHERE notification_id = ?
      `,
      [JSON.stringify(merged), notificationId],
    );

    return this.getById(notificationId);
  }

  getById(notificationId) {
    if (!notificationId) return null;
    const row = this.db.get(
      'SELECT * FROM notifications WHERE notification_id = ?',
      [String(notificationId)],
    );
    return mapNotificationRow(row);
  }

  countUnread({ projectId = null } = {}) {
    if (projectId) {
      return Number(
        this.db.getScalar(
          'SELECT COUNT(*) FROM notifications WHERE read_at IS NULL AND project_id = ?',
          [String(projectId)],
        ) || 0,
      );
    }
    return Number(
      this.db.getScalar('SELECT COUNT(*) FROM notifications WHERE read_at IS NULL') || 0,
    );
  }

  list({
    unreadOnly = false,
    projectId = null,
    category = null,
    limit = 50,
    offset = 0,
  } = {}) {
    const whereClauses = [];
    const params = [];

    if (unreadOnly) {
      whereClauses.push('read_at IS NULL');
    }
    if (projectId) {
      whereClauses.push('project_id = ?');
      params.push(String(projectId));
    }
    if (category) {
      whereClauses.push('category = ?');
      params.push(String(category));
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
    const clampedLimit = Math.max(1, Math.min(200, Number(limit || 50)));
    const clampedOffset = Math.max(0, Number(offset || 0));

    const rows = this.db.query(
      `
        SELECT *
        FROM notifications
        ${whereSql}
        ORDER BY created_at DESC, rowid DESC
        LIMIT ? OFFSET ?
      `,
      [...params, clampedLimit, clampedOffset],
    );

    const total = Number(
      this.db.getScalar(`SELECT COUNT(*) FROM notifications ${whereSql}`, params) || 0,
    );
    const unreadCount = this.countUnread();

    return {
      items: rows.map(mapNotificationRow),
      unreadCount,
      total,
    };
  }

  markRead(notificationId) {
    if (!notificationId) return null;
    const existing = this.getById(notificationId);
    if (!existing) return null;
    if (existing.readAt) return existing;

    const readAt = new Date().toISOString();
    this.db.run(
      `
        UPDATE notifications
        SET read_at = ?
        WHERE notification_id = ? AND read_at IS NULL
      `,
      [readAt, String(notificationId)],
    );
    return this.getById(notificationId);
  }

  markAllRead({ projectId = null } = {}) {
    const readAt = new Date().toISOString();
    if (projectId) {
      this.db.run(
        `
          UPDATE notifications
          SET read_at = ?
          WHERE read_at IS NULL AND project_id = ?
        `,
        [readAt, String(projectId)],
      );
    } else {
      this.db.run(
        `
          UPDATE notifications
          SET read_at = ?
          WHERE read_at IS NULL
        `,
        [readAt],
      );
    }
    return {
      readAt,
      unreadCount: this.countUnread(),
    };
  }

  deleteById(notificationId) {
    if (!notificationId) return false;
    const existing = this.getById(notificationId);
    if (!existing) return false;
    this.db.run('DELETE FROM notifications WHERE notification_id = ?', [
      String(notificationId),
    ]);
    return true;
  }

  clearAll({ onlyRead = false } = {}) {
    if (onlyRead) {
      this.db.run('DELETE FROM notifications WHERE read_at IS NOT NULL');
    } else {
      this.db.run('DELETE FROM notifications');
    }
    return {
      unreadCount: this.countUnread(),
    };
  }
}

module.exports = {
  NotificationStore,
  createNotificationId,
  mapNotificationRow,
};
