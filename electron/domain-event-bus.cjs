'use strict';

const crypto = require('node:crypto');

/**
 * Domain Event Bus dùng chung cho Electron Main, Application Services và MCP Bridge.
 * Mọi mutation sau khi commit persistence đều phát sự kiện qua bus này để UI/MCP đồng bộ.
 */
class DomainEventBus {
  constructor({ logger = console } = {}) {
    this.logger = logger;
    this.listeners = new Set();
    this.sequence = 0;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new Error('DomainEventBus.subscribe cần listener là function.');
    }

    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit({
    type,
    projectId = null,
    entityId = null,
    revision = null,
    origin = 'system',
    actorId = 'system',
    payload = undefined,
    occurredAt = new Date().toISOString(),
  }) {
    const normalizedType = String(type || '').trim();
    if (!normalizedType) {
      throw new Error('DomainEventBus.emit yêu cầu event type.');
    }

    this.sequence += 1;
    const envelope = {
      eventId: `evt-${this.sequence}-${crypto.randomUUID().slice(0, 8)}`,
      sequence: this.sequence,
      type: normalizedType,
      projectId: projectId ? String(projectId) : null,
      entityId: entityId ? String(entityId) : null,
      revision:
        revision === null || revision === undefined ? null : Number(revision),
      origin: String(origin || 'system'),
      actorId: String(actorId || 'system'),
      occurredAt,
      ...(payload !== undefined ? { payload } : {}),
    };

    for (const listener of Array.from(this.listeners)) {
      try {
        listener(envelope);
      } catch (error) {
        this.logger?.error?.(
          `[DomainEventBus] Lỗi trong listener cho sự kiện "${normalizedType}":`,
          error,
        );
      }
    }

    return envelope;
  }
}

module.exports = {
  DomainEventBus,
};
