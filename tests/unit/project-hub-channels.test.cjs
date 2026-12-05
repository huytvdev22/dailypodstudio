'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  ProjectManager,
  MAX_RECENT_PROJECTS,
  normalizeChannelName,
} = require('../../electron/project-manager.cjs');
const { readJsonSafe, writeAtomicJson } = require('../../electron/atomic-file.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');
const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');
const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const { SpeechGatewayService } = require('../../electron/speech-gateway-service.cjs');
const { DurableExecutionDatabase } = require('../../electron/durable-execution-database.cjs');
const { DurableExecutionStore } = require('../../electron/durable-execution-store.cjs');
const { DurableTaskRunner } = require('../../electron/durable-task-runner.cjs');
const { TaskExecutorRegistry } = require('../../electron/task-executors/task-executor-registry.cjs');
const { GraphWorkflowEngine } = require('../../electron/workflow-graph/graph-workflow-engine.cjs');
const { WorkflowService } = require('../../electron/workflow-service.cjs');
const { ScenarioLibraryService } = require('../../electron/scenario-library-service.cjs');
const { createMcpBridgeMethods } = require('../../electron/mcp/mcp-bridge-controller.cjs');

test('ProjectManager: lưu channel, backfill từ project.json cũ, updateProjectChannel và giữ thứ tự', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-hub-channels-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const pm = new ProjectManager(userDataPath);

  const proj1 = pm.createProject({
    name: 'Episode 01',
    parentDirectory: projectsDir,
    channel: '  Kênh Trung   ',
  });
  assert.strictEqual(proj1.channel, 'Kênh Trung');
  assert.strictEqual(readJsonSafe(proj1.projectFile).channel, 'Kênh Trung');

  const proj2 = pm.createProject({
    name: 'Episode 02',
    parentDirectory: projectsDir,
    channel: '',
  });
  assert.strictEqual(proj2.channel, '');

  // Kiểm tra chuẩn hoá độ dài tối đa 60 ký tự
  assert.strictEqual(normalizeChannelName('a'.repeat(90)).length, 60);

  // Mô phỏng projects-index.json cũ chưa có trường channel -> getRecentProjects phải backfill từ project.json
  const indexRaw = readJsonSafe(pm.indexPath);
  const legacyEntries = indexRaw.recentProjects.map((item) => {
    const copy = { ...item };
    delete copy.channel;
    return copy;
  });
  writeAtomicJson(pm.indexPath, { recentProjects: legacyEntries });

  const backfilled = pm.getRecentProjects();
  assert.strictEqual(backfilled.length, 2);
  // Mới mở nhất (Episode 02) vẫn đứng đầu, Episode 01 đứng thứ 2 và được backfill channel
  assert.strictEqual(backfilled[0].name, 'Episode 02');
  assert.strictEqual(backfilled[0].channel, '');
  assert.strictEqual(backfilled[1].name, 'Episode 01');
  assert.strictEqual(backfilled[1].channel, 'Kênh Trung');

  const prevLastOpened = backfilled[1].lastOpenedAt;

  // Đổi kênh cho Episode 01 (không làm đảo vị trí danh sách)
  const updated = pm.updateProjectChannel({
    projectFile: proj1.projectFile,
    channel: 'Kênh Tài Chính',
  });
  assert.strictEqual(updated.project.channel, 'Kênh Tài Chính');
  assert.strictEqual(readJsonSafe(proj1.projectFile).channel, 'Kênh Tài Chính');
  assert.strictEqual(updated.recentProjects[0].name, 'Episode 02');
  assert.strictEqual(updated.recentProjects[1].name, 'Episode 01');
  assert.strictEqual(updated.recentProjects[1].channel, 'Kênh Tài Chính');
  assert.strictEqual(updated.recentProjects[1].lastOpenedAt, prevLastOpened);

  // Đổi kênh cho project đang active -> activeProject cũng được cập nhật
  const updatedActive = pm.updateProjectChannel({
    projectId: proj2.id,
    channel: 'Kênh Tech',
  });
  assert.strictEqual(updatedActive.project.channel, 'Kênh Tech');
  assert.strictEqual(pm.getActiveProject().channel, 'Kênh Tech');

  assert.throws(
    () => pm.updateProjectChannel({ projectId: 'missing-id', channel: 'ABC' }),
    /Không tìm thấy dự án/,
  );
});

test('ProjectManager: MAX_RECENT_PROJECTS >= 200 và removeMissingRecentProjects dọn đúng mục thiếu', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-hub-limit-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  assert.ok(MAX_RECENT_PROJECTS >= 200);
  const pm = new ProjectManager(userDataPath);

  const created = [];
  for (let i = 1; i <= 25; i += 1) {
    created.push(
      pm.createProject({
        name: `Project ${i}`,
        parentDirectory: projectsDir,
        channel: i % 2 === 0 ? 'Kênh Chẵn' : 'Kênh Lẻ',
      }),
    );
  }

  let recent = pm.getRecentProjects();
  assert.strictEqual(recent.length, 25);

  // Xoá thư mục của 2 project trên đĩa -> available = false
  fs.rmSync(created[0].projectDirectory, { recursive: true, force: true });
  fs.rmSync(created[1].projectDirectory, { recursive: true, force: true });

  recent = pm.getRecentProjects();
  const missing = recent.filter((item) => !item.available);
  assert.strictEqual(missing.length, 2);

  const cleaned = pm.removeMissingRecentProjects();
  assert.strictEqual(cleaned.length, 23);
  assert.ok(cleaned.every((item) => item.available));
});

test('MCP Bridge Parity: createProject(channel) & updateProjectChannel cập nhật dữ liệu và phát event', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-hub-mcp-'));

  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const database = new DurableExecutionDatabase({
    databasePath: path.join(userDataPath, 'runtime.sqlite'),
    logger: { info() {}, warn() {}, error() {} },
  });
  await database.initialize();
  t.after(() => { try { database.close(); } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); } });

  const store = new DurableExecutionStore({ database });
  const registry = new TaskExecutorRegistry();
  const taskRunner = new DurableTaskRunner({ registry, store });
  const graphEngine = new GraphWorkflowEngine({ store, taskRunner });
  const eventBus = new DomainEventBus({ logger: { info() {}, warn() {}, error() {} } });
  const events = [];
  eventBus.subscribe((ev) => events.push(ev));

  const projectManager = new ProjectManager(userDataPath);
  const projectFileService = new ProjectFileService(projectManager);
  const executionGuard = new AutomationExecutionGuard();
  const webGatewayService = new WebGatewayService(userDataPath);
  const speechGatewayService = new SpeechGatewayService({
    webGatewayService,
    userDataPath,
    projectManager,
    projectFileService,
    executionGuard,
    logger: { info() {}, warn() {}, error() {} },
  });
  const scenarioLibraryService = new ScenarioLibraryService({
    syncManager: {
      getLocalScenarioLibrary: () => ({ scenarios: [] }),
      getLocalConfigs: () => ({ scenarioTemplates: [] }),
    },
    authManager: { getCurrentUser: () => null },
    logger: { info() {}, warn() {}, error() {} },
  });
  const workflowService = new WorkflowService({
    store,
    graphEngine,
    taskExecutorRegistry: registry,
    eventBus,
    logger: { info() {}, warn() {}, error() {} },
  });

  const methods = createMcpBridgeMethods({
    app: { getVersion: () => '1.8.0' },
    domainEventBus: eventBus,
    projectManager,
    projectFileService,
    scenarioLibraryService,
    workflowService,
    webGatewayService,
    speechGatewayService,
    syncManager: { getLocalSpeechProfiles: () => ({ profiles: {} }) },
    durableExecutionStore: store,
    automationExecutionGuard: executionGuard,
    splitScriptIntoChunks: () => [],
    getProjectStorageSettings: () => ({ projectsDirectory: projectsDir }),
    getAutomationState: () => ({ isRunning: false }),
    stopActiveAutomation: async () => {},
    getMainWindow: () => null,
    getRendererConsoleErrors: () => [],
  });

  const created = await methods.createProject({
    name: 'MCP Channel Proj',
    channel: 'Kênh AI',
  });
  assert.strictEqual(created.channel, 'Kênh AI');

  const updated = await methods.updateProjectChannel({
    projectId: created.id,
    channel: 'Kênh Podcast Mới',
  });
  assert.strictEqual(updated.project.channel, 'Kênh Podcast Mới');
  assert.ok(
    events.some(
      (ev) =>
        ev.type === 'project.list.changed' &&
        ev.payload?.action === 'channel-updated' &&
        ev.payload?.channel === 'Kênh Podcast Mới',
    ),
  );

  // Đổi tên hiển thị của project không active (giữ nguyên thư mục gốc)
  const renamed = await methods.renameProject({
    projectId: created.id,
    name: 'Tập 01: Khởi động & Review?',
  });
  assert.strictEqual(renamed.project.name, 'Tập 01: Khởi động & Review?');
  assert.strictEqual(renamed.project.projectDirectory, created.projectDirectory);
  assert.strictEqual(readJsonSafe(created.projectFile).name, 'Tập 01: Khởi động & Review?');
  assert.ok(fs.existsSync(created.projectDirectory));
  assert.ok(
    events.some(
      (ev) =>
        ev.type === 'project.list.changed' &&
        ev.payload?.action === 'renamed' &&
        ev.payload?.name === 'Tập 01: Khởi động & Review?',
    ),
  );

  // Khi project đang active -> phải phát thêm event project.updated và đồng bộ activeProject
  projectManager.openProject(created.projectFile);
  await methods.renameProject({
    name: 'Tập 01 (Bản chốt)',
  });
  assert.strictEqual(projectManager.getActiveProject().name, 'Tập 01 (Bản chốt)');
  assert.ok(
    events.some(
      (ev) =>
        ev.type === 'project.updated' &&
        ev.projectId === created.id &&
        ev.payload?.project?.name === 'Tập 01 (Bản chốt)',
    ),
  );
});

test('ProjectManager: renameProject giữ nguyên folder, giữ thứ tự và chặn lỗi hợp lệ', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-hub-rename-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const pm = new ProjectManager(userDataPath);
  const proj1 = pm.createProject({ name: 'folder-01', parentDirectory: projectsDir });
  const proj2 = pm.createProject({ name: 'folder-02', parentDirectory: projectsDir });

  // Đổi tên proj1 (không active) với dấu : và ? -> giữ nguyên thứ tự và giữ nguyên folder-01
  const res1 = pm.renameProject({
    projectFile: proj1.projectFile,
    name: '  Tập 1: Mở đầu?  ',
  });
  assert.strictEqual(res1.project.name, 'Tập 1: Mở đầu?');
  assert.strictEqual(res1.project.projectDirectory, proj1.projectDirectory);
  assert.strictEqual(path.basename(res1.project.projectDirectory), 'folder-01');
  assert.strictEqual(res1.recentProjects[0].id, proj2.id);
  assert.strictEqual(res1.recentProjects[1].id, proj1.id);
  assert.strictEqual(res1.recentProjects[1].name, 'Tập 1: Mở đầu?');
  assert.strictEqual(readJsonSafe(proj1.projectFile).name, 'Tập 1: Mở đầu?');

  // Đổi tên proj2 (đang active) -> activeProject được cập nhật theo
  const res2 = pm.renameProject({
    projectId: proj2.id,
    name: 'Tập 2: Kết thúc',
  });
  assert.strictEqual(res2.project.name, 'Tập 2: Kết thúc');
  assert.strictEqual(pm.getActiveProject().name, 'Tập 2: Kết thúc');
  assert.strictEqual(pm.getActiveProject().projectDirectory, proj2.projectDirectory);

  // Chặn tên rỗng
  assert.throws(
    () => pm.renameProject({ projectId: proj1.id, name: '   ' }),
    /Tên dự án không được để trống/,
  );

  // Chặn khi project không tồn tại trên đĩa
  fs.rmSync(proj1.projectDirectory, { recursive: true, force: true });
  assert.throws(
    () => pm.renameProject({ projectId: proj1.id, name: 'Tên mới' }),
    /Không tìm thấy tệp dự án/,
  );
});
