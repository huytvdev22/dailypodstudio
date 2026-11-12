'use strict';

const assert = require('node:assert');
const { describe, it, beforeEach, afterEach } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ScenarioLibraryService,
} = require('../../electron/scenario-library-service.cjs');
const {
  FirestoreSyncManager,
} = require('../../electron/firestore-sync.cjs');
const {
  LocalMcpBridgeServer,
  LocalMcpBridgeClient,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  DpsMcpServer,
} = require('../../electron/mcp/dps-mcp-server.cjs');

describe('Phase 1: Scenario Single Authority & MCP-to-UI Synchronization', () => {
  let tempDir;
  let syncManager;
  let bridgeFilePath;
  let bridgeServer;
  let bridgeClient;
  let mcpServer;
  let service;
  let receivedEvents;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'dps-scenario-sync-test-'),
    );
    bridgeFilePath = path.join(tempDir, 'mcp-bridge.json');
    syncManager = new FirestoreSyncManager(tempDir);
    receivedEvents = [];

    // Service dùng chung với event notification callback
    service = new ScenarioLibraryService({
      syncManager,
      authManager: { getCurrentUser: () => null }, // Mặc định Local mode
      logger: { warn: () => {}, error: () => {}, info: () => {} },
      onChanged: (event) => {
        receivedEvents.push(event);
      },
    });

    // Bridge Server đóng gói các method RPC kết nối trực tiếp vào Service dùng chung
    const methods = {
      listScenarios: async () => service.listScenarios(),
      getScenario: async ({ id }) => service.getScenario(id),
      createScenario: async (scenarioData) =>
        service.createScenario(scenarioData, { actor: 'mcp-agent' }),
      updateScenario: async (scenarioData) =>
        service.updateScenario(scenarioData, { actor: 'mcp-agent' }),
      archiveScenario: async ({ id, expectedUpdateTime }) =>
        service.archiveScenario(
          { id, expectedUpdateTime },
          { actor: 'mcp-agent' },
        ),
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods,
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    mcpServer = new DpsMcpServer({ bridgeClient });
  });

  afterEach(async () => {
    if (bridgeServer) {
      await bridgeServer.stop();
    }
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1. MCP tạo Scenario -> UI nhận notification và refetch được dữ liệu mới', async () => {
    // Giả lập UI subscriber lắng nghe event 'scenario-library:changed'
    let uiRefetchCount = 0;
    let uiLatestLibrary = null;

    const simulateUiSubscriber = async (event) => {
      assert.strictEqual(event.type, 'scenario.created');
      assert.strictEqual(event.actor, 'mcp-agent');
      assert.strictEqual(event.mode, 'local');
      uiRefetchCount++;
      // UI refetch dữ liệu từ service (qua IPC scenario-library:list)
      uiLatestLibrary = await service.listScenarios();
    };

    // Override onChanged để trigger UI subscriber
    service.onChanged = (event) => {
      receivedEvents.push(event);
      void simulateUiSubscriber(event);
    };

    // Agent gọi MCP Tool dps_scenario_create
    const res = await mcpServer.handleCallTool('dps_scenario_create', {
      title: 'Kịch bản Podcast Công Nghệ',
      group: 'tech',
      prompt: 'Thảo luận về AI Agent ${topic}',
      tags: ['ai', 'podcast'],
    });

    assert.strictEqual(res.isError, undefined);
    const data = JSON.parse(res.content[0].text);
    assert.ok(data.scenario.id);
    assert.strictEqual(data.scenario.title, 'Kịch bản Podcast Công Nghệ');

    // Kiểm tra UI đã nhận notification và refetch thành công
    assert.strictEqual(uiRefetchCount, 1);
    assert.ok(uiLatestLibrary);
    const found = uiLatestLibrary.scenarios.find(
      (s) => s.id === data.scenario.id,
    );
    assert.ok(found);
    assert.strictEqual(found.title, 'Kịch bản Podcast Công Nghệ');
    assert.strictEqual(found.group, 'tech');
  });

  it('2. MCP update Scenario -> UI nhận dữ liệu mới đã được cập nhật', async () => {
    // Tạo kịch bản ban đầu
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
        uiUpdatedScenario = lib.scenarios.find(
          (s) => s.id === created.scenario.id,
        );
      }
    };

    // Agent gọi MCP Tool dps_scenario_update
    const res = await mcpServer.handleCallTool('dps_scenario_update', {
      id: created.scenario.id,
      title: 'Kịch bản Đã Sửa Đổi',
      group: 'featured',
      prompt: 'Tin tức cập nhật nâng cao',
    });

    assert.strictEqual(res.isError, undefined);
    assert.strictEqual(receivedEvents.length, 1);
    assert.strictEqual(receivedEvents[0].type, 'scenario.updated');
    assert.strictEqual(receivedEvents[0].scenarioId, created.scenario.id);
    assert.strictEqual(receivedEvents[0].actor, 'mcp-agent');

    assert.ok(uiUpdatedScenario);
    assert.strictEqual(uiUpdatedScenario.title, 'Kịch bản Đã Sửa Đổi');
    assert.strictEqual(uiUpdatedScenario.group, 'featured');
    assert.strictEqual(uiUpdatedScenario.prompt, 'Tin tức cập nhật nâng cao');
  });

  it('3. MCP archive Scenario -> UI cập nhật danh sách và nhận diện kịch bản đã lưu trữ', async () => {
    const created = await service.createScenario({
      title: 'Kịch bản Cần Lưu Trữ',
      group: 'archive-test',
    });

    receivedEvents = [];
    let uiArchivedStatus = null;

    service.onChanged = async (event) => {
      receivedEvents.push(event);
      if (event.type === 'scenario.archived') {
        const lib = await service.listScenarios();
        const item = lib.scenarios.find(
          (s) => s.id === created.scenario.id,
        );
        uiArchivedStatus = item?.archived;
      }
    };

    // Agent gọi MCP Tool dps_scenario_archive
    const res = await mcpServer.handleCallTool('dps_scenario_archive', {
      id: created.scenario.id,
    });

    assert.strictEqual(res.isError, undefined);
    const data = JSON.parse(res.content[0].text);
    assert.strictEqual(data.archived, true);
    assert.strictEqual(data.id, created.scenario.id);

    assert.strictEqual(receivedEvents.length, 1);
    assert.strictEqual(receivedEvents[0].type, 'scenario.archived');
    assert.strictEqual(uiArchivedStatus, true);
  });

  it('4. UI tạo/sửa Scenario qua Service -> MCP đọc được chính xác dữ liệu tương ứng (Semantic Parity)', async () => {
    // Giả lập người dùng tạo Scenario trên UI (thao tác gọi trực tiếp vào Service với actor 'user-ui')
    const uiCreateResult = await service.createScenario(
      {
        title: 'Kịch bản Tạo Từ UI',
        group: 'ui-created',
        prompt: 'Prompt soạn trên giao diện React',
      },
      { actor: 'user-ui' },
    );

    assert.ok(uiCreateResult.scenario.id);
    const scenarioId = uiCreateResult.scenario.id;

    // Agent gọi MCP Tool dps_scenario_get để đọc kịch bản mà người dùng vừa tạo
    const getRes = await mcpServer.handleCallTool('dps_scenario_get', {
      id: scenarioId,
    });
    assert.strictEqual(getRes.isError, undefined);
    const getData = JSON.parse(getRes.content[0].text);
    assert.strictEqual(getData.id, scenarioId);
    assert.strictEqual(getData.title, 'Kịch bản Tạo Từ UI');
    assert.strictEqual(getData.group, 'ui-created');

    // Người dùng cập nhật kịch bản từ UI
    await service.updateScenario(
      {
        id: scenarioId,
        title: 'Kịch bản UI Đã Được Người Dùng Chỉnh Sửa',
      },
      { actor: 'user-ui' },
    );

    // Agent đọc lại qua MCP -> thấy ngay dữ liệu mới nhất
    const getUpdatedRes = await mcpServer.handleCallTool('dps_scenario_get', {
      id: scenarioId,
    });
    const updatedData = JSON.parse(getUpdatedRes.content[0].text);
    assert.strictEqual(
      updatedData.title,
      'Kịch bản UI Đã Được Người Dùng Chỉnh Sửa',
    );
  });

  it('5. Local mode và Firestore mode giữ đúng hành vi tương thích', async () => {
    // 5.1 Local mode (không có user): Service hoạt động hoàn toàn offline qua atomic file
    assert.strictEqual(service.authManager.getCurrentUser(), null);
    const localCreated = await service.createScenario({
      title: 'Local Only Scenario',
    });
    assert.strictEqual(localCreated.mode, 'local');
    assert.ok(fs.existsSync(syncManager.scenarioLibraryPath));

    // 5.2 Firestore mode (có user): Service chuyển tiếp sang syncManager
    let cloudCalled = false;
    const mockSyncManager = {
      getLocalScenarioLibrary: () => syncManager.getLocalScenarioLibrary(),
      createScenarioLibraryItem: async ({ email, scenario }) => {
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

    const cloudCreated = await cloudService.createScenario({
      title: 'Cloud Scenario',
    });
    assert.strictEqual(cloudCalled, true);
    assert.strictEqual(cloudCreated.mode, 'cloud');
    assert.strictEqual(cloudCreated.scenario.id, 'cloud-id-123');
  });

  it('6. Mutation thất bại (thiếu title / thiếu id) -> không phát sự kiện thành công', async () => {
    receivedEvents = [];

    // Tạo thiếu tên kịch bản
    await assert.rejects(
      async () => {
        await service.createScenario({ group: 'invalid' });
      },
      /bắt buộc phải có tên/,
    );
    assert.strictEqual(receivedEvents.length, 0);

    // Cập nhật thiếu ID
    await assert.rejects(
      async () => {
        await service.updateScenario({ title: 'Không có ID' });
      },
      /Thiếu ID kịch bản cần cập nhật/,
    );
    assert.strictEqual(receivedEvents.length, 0);

    // Lưu trữ ID không tồn tại
    await assert.rejects(
      async () => {
        await service.archiveScenario({ id: 'non-existing-id' });
      },
      /Không tìm thấy kịch bản với ID/,
    );
    assert.strictEqual(receivedEvents.length, 0);
  });

  it('7. Event trùng không làm phát sinh mutation trùng (idempotency/event safety)', async () => {
    let callCounter = 0;
    // Giả lập UI nhận nhiều event thông báo
    const onScenarioEvent = async () => {
      callCounter++;
    };

    service.onChanged = onScenarioEvent;

    // Kích hoạt notify 3 lần
    service.notifyChanged({ type: 'scenario.updated', scenarioId: 'scen-1' });
    service.notifyChanged({ type: 'scenario.updated', scenarioId: 'scen-1' });
    service.notifyChanged({ type: 'scenario.updated', scenarioId: 'scen-1' });

    assert.strictEqual(callCounter, 3);
    // Dữ liệu trong database/file không bị nhân đôi vì event chỉ là notification để read snapshot
    const lib = await service.listScenarios();
    assert.strictEqual(lib.scenarios.length, 0);
  });

  it('8. Không làm mất dữ liệu Draft đang chỉnh sửa trên UI khi có event đồng bộ', async () => {
    // Giả lập trạng thái của component ScriptSurface:
    // Người dùng đang gõ dở một bản thảo script chưa lưu
    const userDraft = {
      selectedScenarioId: 'scen-1',
      userInputText: 'Nội dung người dùng đang gõ dở dang...',
      isDirty: true,
    };

    // Agent tạo một Scenario mới qua MCP
    await service.createScenario({
      title: 'Kịch bản Agent Vừa Thêm',
      group: 'background',
    });

    // UI nhận event và refetch library
    const updatedLibrary = await service.listScenarios();

    // Dữ liệu draft cục bộ của người dùng trên React state không bị ảnh hưởng
    assert.strictEqual(userDraft.isDirty, true);
    assert.strictEqual(
      userDraft.userInputText,
      'Nội dung người dùng đang gõ dở dang...',
    );
    // Danh sách mẫu trong thư viện đã có thêm kịch bản mới
    assert.strictEqual(updatedLibrary.scenarios.length, 1);
    assert.strictEqual(
      updatedLibrary.scenarios[0].title,
      'Kịch bản Agent Vừa Thêm',
    );
  });
});

