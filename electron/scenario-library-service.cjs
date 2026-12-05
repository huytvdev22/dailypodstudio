'use strict';

const crypto = require('node:crypto');
const { writeAtomicJson } = require('./atomic-file.cjs');

/**
 * Service quản lý duy nhất toàn bộ nghiệp vụ Scenario Library (Single Domain Authority)
 * phục vụ đồng thời cả Human Interface (Electron UI qua IPC) và Agent Interface (MCP Bridge RPC).
 */
class ScenarioLibraryService {
  constructor({
    syncManager,
    authManager = null,
    onChanged = null,
    logger = console,
  } = {}) {
    if (!syncManager) {
      throw new Error('ScenarioLibraryService cần syncManager.');
    }
    this.syncManager = syncManager;
    this.authManager = authManager;
    this.onChanged = onChanged;
    this.logger = logger;
  }

  notifyChanged(payload) {
    if (typeof this.onChanged === 'function') {
      try {
        this.onChanged({
          ...payload,
          occurredAt: new Date().toISOString(),
        });
      } catch (err) {
        this.logger.error?.(
          '[ScenarioLibraryService] Lỗi khi kích hoạt callback onChanged:',
          err,
        );
      }
    }
  }

  async listScenarios() {
    const user = this.authManager?.getCurrentUser?.();
    if (!user?.email) {
      return this.syncManager.getLocalScenarioLibrary();
    }

    try {
      return await this.syncManager.listScenarioLibrary(
        user.email,
        user.accessToken || null,
      );
    } catch (error) {
      const localLibrary = this.syncManager.getLocalScenarioLibrary();
      if (localLibrary.scenarios?.length > 0) {
        this.logger.warn?.(
          '[ScenarioLibraryService] Không thể đồng bộ từ cloud, sử dụng local cache:',
          error,
        );
        return localLibrary;
      }
      throw error;
    }
  }

  getScenario(id) {
    if (!id) throw new Error('Thiếu ID kịch bản.');
    const library =
      this.syncManager?.getLocalScenarioLibrary?.()?.scenarios || [];
    let scenario = library.find((s) => s.id === id);
    if (!scenario) {
      const legacyTemplates =
        this.syncManager?.getLocalConfigs?.()?.scenarioTemplates || [];
      scenario = legacyTemplates.find(
        (s) => s.id === id || s.title === id || s.name === id,
      );
    }
    if (!scenario) {
      throw new Error(`Không tìm thấy kịch bản với ID: "${id}".`);
    }
    return {
      ...scenario,
      createdAt: scenario.createdAt || scenario.createTime || null,
      updatedAt:
        scenario.updatedAt ||
        scenario.updateTime ||
        scenario.createdAt ||
        null,
    };
  }

  async createScenario(scenarioData = {}, { actor = 'system' } = {}) {
    const title = String(
      scenarioData?.title || scenarioData?.name || '',
    ).trim();
    if (!title) {
      throw new Error('Kịch bản mới bắt buộc phải có tên (title hoặc name).');
    }

    const user = this.authManager?.getCurrentUser?.();
    if (user?.email) {
      const result = await this.syncManager.createScenarioLibraryItem({
        email: user.email,
        accessToken: user.accessToken || null,
        scenario: scenarioData,
      });

      this.notifyChanged({
        type: 'scenario.created',
        scenarioId: result.scenario?.id,
        actor,
        mode: 'cloud',
      });

      return {
        ...result,
        mode: 'cloud',
      };
    }

    // Chế độ lưu trữ cục bộ (Local Scenario Library)
    const now = new Date().toISOString();
    const id = scenarioData.id || crypto.randomUUID();
    const newScenario = {
      ...scenarioData,
      id,
      title,
      name: title,
      group: scenarioData.group || 'default',
      questions: Array.isArray(scenarioData.questions)
        ? scenarioData.questions
        : [],
      prompt: scenarioData.prompt || '',
      tags: Array.isArray(scenarioData.tags) ? scenarioData.tags : [],
      ...(scenarioData.outputMode === 'json' || scenarioData.outputMode === 'text'
        ? {
            outputMode: scenarioData.outputMode,
            outputSchemaText:
              typeof scenarioData.outputSchemaText === 'string'
                ? scenarioData.outputSchemaText
                : '',
          }
        : {}),
      createdAt: now,
      updatedAt: now,
    };

    const localLibrary = this.syncManager.getLocalScenarioLibrary();
    localLibrary.scenarios = [
      newScenario,
      ...(localLibrary.scenarios || []),
    ];
    writeAtomicJson(this.syncManager.scenarioLibraryPath, localLibrary);

    this.notifyChanged({
      type: 'scenario.created',
      scenarioId: id,
      actor,
      mode: 'local',
    });

    return {
      scenario: newScenario,
      library: localLibrary,
      mode: 'local',
    };
  }

  async updateScenario(scenarioData = {}, { actor = 'system' } = {}) {
    const id = String(scenarioData?.id || '').trim();
    if (!id) {
      throw new Error('Thiếu ID kịch bản cần cập nhật.');
    }

    const user = this.authManager?.getCurrentUser?.();
    if (user?.email) {
      const library = this.syncManager.getLocalScenarioLibrary();
      const target = library.scenarios?.find((s) => s.id === id);
      const scenarioToUpdate = {
        ...scenarioData,
        updateTime:
          scenarioData.updateTime ||
          scenarioData.updatedAt ||
          target?.updateTime,
      };

      const result = await this.syncManager.updateScenarioLibraryItem({
        email: user.email,
        accessToken: user.accessToken || null,
        scenario: scenarioToUpdate,
      });

      this.notifyChanged({
        type: 'scenario.updated',
        scenarioId: id,
        actor,
        mode: 'cloud',
      });

      return {
        ...result,
        mode: 'cloud',
      };
    }

    // Chế độ cập nhật cục bộ
    const localLibrary = this.syncManager.getLocalScenarioLibrary();
    const index = (localLibrary.scenarios || []).findIndex(
      (s) => s.id === id,
    );
    if (index === -1) {
      throw new Error(
        `Không tìm thấy kịch bản với ID: "${id}" để cập nhật.`,
      );
    }

    const existing = localLibrary.scenarios[index];
    const now = new Date().toISOString();
    const resolvedOutputMode =
      scenarioData.outputMode === 'json' || scenarioData.outputMode === 'text'
        ? scenarioData.outputMode
        : existing.outputMode;
    const resolvedOutputSchemaText =
      typeof scenarioData.outputSchemaText === 'string'
        ? scenarioData.outputSchemaText
        : typeof existing.outputSchemaText === 'string'
          ? existing.outputSchemaText
          : undefined;
    const updatedScenario = {
      ...existing,
      ...scenarioData,
      id,
      title: scenarioData.title || scenarioData.name || existing.title,
      name: scenarioData.title || scenarioData.name || existing.title,
      ...(resolvedOutputMode ? { outputMode: resolvedOutputMode } : {}),
      ...(resolvedOutputSchemaText !== undefined
        ? { outputSchemaText: resolvedOutputSchemaText }
        : {}),
      updatedAt: now,
    };

    localLibrary.scenarios[index] = updatedScenario;
    writeAtomicJson(this.syncManager.scenarioLibraryPath, localLibrary);

    this.notifyChanged({
      type: 'scenario.updated',
      scenarioId: id,
      actor,
      mode: 'local',
    });

    return {
      scenario: updatedScenario,
      library: localLibrary,
      mode: 'local',
    };
  }

  async archiveScenario(
    { id, expectedUpdateTime } = {},
    { actor = 'system' } = {},
  ) {
    const scenarioId = String(id || '').trim();
    if (!scenarioId) {
      throw new Error('Thiếu ID kịch bản cần lưu trữ.');
    }

    const user = this.authManager?.getCurrentUser?.();
    if (user?.email) {
      const library = this.syncManager.getLocalScenarioLibrary();
      const target = library.scenarios?.find((s) => s.id === scenarioId);
      const result = await this.syncManager.archiveScenarioLibraryItem({
        email: user.email,
        accessToken: user.accessToken || null,
        scenarioId,
        expectedUpdateTime: expectedUpdateTime || target?.updateTime,
      });

      this.notifyChanged({
        type: 'scenario.archived',
        scenarioId,
        actor,
        mode: 'cloud',
      });

      return {
        success: true,
        id: scenarioId,
        archived: true,
        scenario: result.scenario,
        library: result.library,
        mode: 'cloud',
      };
    }

    // Chế độ lưu trữ cục bộ
    const localLibrary = this.syncManager.getLocalScenarioLibrary();
    const index = (localLibrary.scenarios || []).findIndex(
      (s) => s.id === scenarioId,
    );
    if (index === -1) {
      throw new Error(
        `Không tìm thấy kịch bản với ID: "${scenarioId}" để lưu trữ.`,
      );
    }

    const archivedScenario = {
      ...localLibrary.scenarios[index],
      archived: true,
      updatedAt: new Date().toISOString(),
    };
    localLibrary.scenarios[index] = archivedScenario;
    writeAtomicJson(this.syncManager.scenarioLibraryPath, localLibrary);

    this.notifyChanged({
      type: 'scenario.archived',
      scenarioId: scenarioId,
      actor,
      mode: 'local',
    });

    return {
      success: true,
      id: scenarioId,
      archived: true,
      scenario: archivedScenario,
      library: localLibrary,
      mode: 'local',
    };
  }
}

module.exports = {
  ScenarioLibraryService,
};

