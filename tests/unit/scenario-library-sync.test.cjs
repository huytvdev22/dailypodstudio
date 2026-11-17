'use strict';

const assert = require('node:assert');
const { describe, it, beforeEach, afterEach } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ScenarioLibraryService } = require('../../electron/scenario-library-service.cjs');
const { FirestoreSyncManager } = require('../../electron/firestore-sync.cjs');

describe('ScenarioLibraryService Single Authority & Event Sync', () => {
  let tempDir;
  let syncManager;
  let service;
  let receivedEvents;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-scenario-sync-test-'));
    syncManager = new FirestoreSyncManager(tempDir);
    receivedEvents = [];

    service = new ScenarioLibraryService({
      syncManager,
      authManager: { getCurrentUser: () => null },
      logger: { warn: () => {}, error: () => {}, info: () => {} },
      onChanged: (event) => {
        receivedEvents.push(event);
      },
    });
  });

  afterEach(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1. createScenario phát sự kiện scenario.created và lưu atomic local', async () => {
    let uiLatestLibrary = null;
    service.onChanged = async (event) => {
      receivedEvents.push(event);
      if (event.type === 'scenario.created') {
        uiLatestLibrary = await service.listScenarios();
      }
    };

    const data = await service.createScenario(
      {
        title: 'Kịch bản Podcast Công Nghệ',
        group: 'tech',
        prompt: 'Thảo luận về AI Agent ${topic}',
        tags: ['ai', 'podcast'],
      },
      { actor: 'user-ui' },
    );

    assert.ok(data.scenario.id);
    assert.strictEqual(receivedEvents.length, 1);
    assert.strictEqual(receivedEvents[0].type, 'scenario.created');
    assert.strictEqual(receivedEvents[0].actor, 'user-ui');
    assert.ok(uiLatestLibrary);
    const found = uiLatestLibrary.scenarios.find((s) => s.id === data.scenario.id);
    assert.ok(found);
    assert.strictEqual(found.title, 'Kịch bản Podcast Công Nghệ');
    assert.strictEqual(found.group, 'tech');
  });

  it('2. updateScenario cập nhật nội dung và phát sự kiện scenario.updated', async () => {
    const created = await service.createScenario({
      title: 'Kịch bản Gốc',
      group: 'news',
      prompt: 'Tin tức ban đầu',
    });

    receivedEvents = [];
    let uiUpdatedScenario = null;
    service.onChanged = async (event) => {
      receivedEvents.push(event);
      if (event.type === 'scenario.updated') {
        const lib = await service.listScenarios();
        uiUpdatedScenario = lib.scenarios.find((s) => s.id === created.scenario.id);
      }
    };

    await service.updateScenario(
      {
        id: created.scenario.id,
        title: 'Kịch bản Đã Sửa Đổi',
        group: 'featured',
        prompt: 'Tin tức cập nhật nâng cao',
      },
      { actor: 'user-ui' },
    );

    assert.strictEqual(receivedEvents.length, 1);
    assert.strictEqual(receivedEvents[0].type, 'scenario.updated');
    assert.ok(uiUpdatedScenario);
    assert.strictEqual(uiUpdatedScenario.title, 'Kịch bản Đã Sửa Đổi');
    assert.strictEqual(uiUpdatedScenario.group, 'featured');
    assert.strictEqual(uiUpdatedScenario.prompt, 'Tin tức cập nhật nâng cao');
  });

  it('3. archiveScenario đánh dấu lưu trữ mà không xóa dữ liệu', async () => {
    const created = await service.createScenario({
      title: 'Kịch bản Cần Lưu Trữ',
      group: 'archive-test',
    });

    receivedEvents = [];
    const res = await service.archiveScenario({ id: created.scenario.id }, { actor: 'user-ui' });

    assert.strictEqual(res.archived, true);
    assert.strictEqual(receivedEvents.length, 1);
    assert.strictEqual(receivedEvents[0].type, 'scenario.archived');
    const fetched = service.getScenario(created.scenario.id);
    assert.strictEqual(fetched.archived, true);
  });

  it('4. Local mode và Firestore mode giữ đúng hành vi tương thích', async () => {
    const localCreated = await service.createScenario({ title: 'Local Only Scenario' });
    assert.strictEqual(localCreated.mode, 'local');
    assert.ok(fs.existsSync(syncManager.scenarioLibraryPath));

    let cloudCalled = false;
    const mockSyncManager = {
      getLocalScenarioLibrary: () => syncManager.getLocalScenarioLibrary(),
      createScenarioLibraryItem: async ({ scenario }) => {
        cloudCalled = true;
        return {
          scenario: { ...scenario, id: 'cloud-id-123', cloudSynced: true },
          library: { scenarios: [] },
        };
      },
    };

    const cloudService = new ScenarioLibraryService({
      syncManager: mockSyncManager,
      authManager: {
        getCurrentUser: () => ({ email: 'test@example.com', accessToken: 'token123' }),
      },
    });

    const cloudCreated = await cloudService.createScenario({ title: 'Cloud Scenario' });
    assert.strictEqual(cloudCalled, true);
    assert.strictEqual(cloudCreated.mode, 'cloud');
    assert.strictEqual(cloudCreated.scenario.id, 'cloud-id-123');
  });

  it('5. Mutation thất bại không phát sự kiện thành công', async () => {
    receivedEvents = [];

    await assert.rejects(
      async () => service.createScenario({ group: 'invalid' }),
      /bắt buộc phải có tên/,
    );
    await assert.rejects(
      async () => service.updateScenario({ title: 'Không có ID' }),
      /Thiếu ID kịch bản cần cập nhật/,
    );
    await assert.rejects(
      async () => service.archiveScenario({ id: 'non-existing-id' }),
      /Không tìm thấy kịch bản với ID/,
    );

    assert.strictEqual(receivedEvents.length, 0);
  });
});
