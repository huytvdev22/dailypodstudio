'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DurableExecutionDatabase } = require('../../electron/durable-execution-database.cjs');
const { DurableExecutionStore } = require('../../electron/durable-execution-store.cjs');
const { DurableTaskRunner } = require('../../electron/durable-task-runner.cjs');
const { TaskExecutorRegistry } = require('../../electron/task-executors/task-executor-registry.cjs');
const { GraphWorkflowEngine } = require('../../electron/workflow-graph/graph-workflow-engine.cjs');
const { WorkflowService, DEFAULT_FLOW_ID } = require('../../electron/workflow-service.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { createDefaultPodcastFlowGraph } = require('../../electron/workflow-graph/graph-schema.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');

async function runTests() {
  console.log('🧪 Bắt đầu Unit Test cho Flow Library & Project Working Flow...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-flow-library-test-'));
  const database = new DurableExecutionDatabase({
    databasePath: path.join(tempDir, 'runtime.sqlite'),
  });
  await database.initialize();

  const store = new DurableExecutionStore({ database });
  const registry = new TaskExecutorRegistry();
  for (const taskType of ['scenario.execute', 'script.split', 'audio.generate-chunk', 'prompt.send']) {
    registry.register({
      taskType,
      async execute() {
        return {};
      },
    });
  }
  const taskRunner = new DurableTaskRunner({ registry, store });
  const graphEngine = new GraphWorkflowEngine({ store, taskRunner });
  const events = [];
  const workflowService = new WorkflowService({
    store,
    graphEngine,
    taskExecutorRegistry: registry,
    eventBus: { emit: (ev) => events.push(ev) },
  });

  console.log('--- 1. Hai project độc lập nhau (khởi tạo trống chỉ có Start) ---');
  {
    const flowA = workflowService.getProjectFlow('project-A');
    const flowB = workflowService.getProjectFlow('project-B');
    assert.strictEqual(flowA.projectId, 'project-A');
    assert.strictEqual(flowB.projectId, 'project-B');
    assert.strictEqual(flowA.revision, 1);
    assert.strictEqual(flowA.graph.nodes.length, 1);
    assert.strictEqual(flowA.graph.nodes[0].type, 'flow.start');
    assert.strictEqual(flowA.graph.edges.length, 0);
    assert.strictEqual(flowB.graph.nodes.length, 1);
    assert.strictEqual(flowB.graph.nodes[0].type, 'flow.start');

    const updatedGraphA = createDefaultPodcastFlowGraph();
    updatedGraphA.variables = { topic: 'Chủ đề riêng Kênh A' };
    updatedGraphA.nodes[0].data.variables = { topic: 'Chủ đề riêng Kênh A' };
    updatedGraphA.nodes[2].data.chunkCount = 7;

    const savedA = workflowService.saveProjectFlow({
      projectId: 'project-A',
      name: 'Kênh A Tập 1',
      graph: updatedGraphA,
      expectedRevision: 1,
    });
    assert.strictEqual(savedA.revision, 2);

    const fetchedB = workflowService.getProjectFlow('project-B');
    assert.strictEqual(fetchedB.graph.nodes.length, 1);
    assert.strictEqual(fetchedB.graph.variables.topic, undefined);
  }

  console.log('--- 2. Lưu Project Flow thành mẫu trong Flow Library (reset topic) ---');
  let channelTemplate = null;
  {
    channelTemplate = workflowService.saveProjectFlowToLibrary({
      projectId: 'project-A',
      name: 'Kênh Tech Chuẩn',
      channelTag: 'Tech',
      description: 'Dành cho các tập Tech 7 đoạn',
      resetInputValues: true,
      linkProject: true,
    });

    assert.ok(channelTemplate.definitionId.startsWith('flow-'));
    assert.strictEqual(channelTemplate.channelTag, 'Tech');
    assert.strictEqual(channelTemplate.graph.nodes[2].data.chunkCount, 7);
    assert.strictEqual(channelTemplate.graph.variables.topic, '');
    assert.strictEqual(
      channelTemplate.graph.nodes[0].data.variables.topic,
      '',
    );
    assert.strictEqual(
      workflowService.getProjectFlow('project-A').sourceDefinitionId,
      channelTemplate.definitionId,
    );
  }

  console.log('--- 3. Áp dụng mẫu vào Project B và giữ nguyên topic của Project B ---');
  {
    const graphB = workflowService.getProjectFlow('project-B').graph;
    graphB.variables = { topic: 'Topic riêng của Project B' };
    graphB.nodes[0].data.variables = { topic: 'Topic riêng của Project B' };
    workflowService.saveProjectFlow({
      projectId: 'project-B',
      graph: graphB,
    });

    const appliedB = workflowService.applyLibraryFlowToProject({
      projectId: 'project-B',
      definitionId: channelTemplate.definitionId,
      preserveProjectInputs: true,
    });

    assert.strictEqual(appliedB.sourceDefinitionId, channelTemplate.definitionId);
    assert.strictEqual(appliedB.graph.nodes[2].data.chunkCount, 7);
    assert.strictEqual(appliedB.graph.variables.topic, 'Topic riêng của Project B');
  }

  console.log('--- 4. Cập nhật ngược mẫu gốc, nhân bản và kiểm tra bảo vệ mẫu mặc định ---');
  {
    const flowA = workflowService.getProjectFlow('project-A');
    flowA.graph.nodes[2].data.chunkCount = 8;
    workflowService.saveProjectFlow({
      projectId: 'project-A',
      graph: flowA.graph,
    });

    const updatedTemplate = workflowService.updateLibraryFlowFromProject({
      projectId: 'project-A',
      definitionId: channelTemplate.definitionId,
      resetInputValues: true,
    });
    assert.strictEqual(updatedTemplate.graph.nodes[2].data.chunkCount, 8);

    const duplicated = workflowService.duplicateLibraryFlow({
      definitionId: channelTemplate.definitionId,
      newName: 'Kênh Tech v2',
    });
    assert.strictEqual(duplicated.name, 'Kênh Tech v2');
    assert.strictEqual(duplicated.graph.nodes[2].data.chunkCount, 8);

    assert.throws(
      () => workflowService.deleteLibraryFlow({ definitionId: DEFAULT_FLOW_ID }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  }

  console.log('--- 5. Xoá Flow Library item đã có workflow_instances không bị lỗi FK ---');
  {
    const published = workflowService.publishDefinition({
      definitionId: channelTemplate.definitionId,
    });
    store.createWorkflowInstance({
      instanceId: 'inst-fk-test',
      projectId: 'project-A',
      definitionId: channelTemplate.definitionId,
      definitionVersion: published.version,
      status: 'completed',
    });

    workflowService.deleteLibraryFlow({
      definitionId: channelTemplate.definitionId,
    });

    const list = workflowService.listDefinitions();
    assert.ok(
      !list.libraryFlows.some((f) => f.definitionId === channelTemplate.definitionId),
      'Flow đã xoá không còn trong Flow Library.',
    );
  }

  console.log('--- 6. Tạo Flow mới không truyền graph chỉ tạo duy nhất block Start ---');
  {
    const blankFlow = workflowService.createLibraryFlow({
      name: 'Flow Trống Mới',
      description: 'Tạo trắng chỉ có Start',
    });
    assert.strictEqual(blankFlow.graph.nodes.length, 1);
    assert.strictEqual(blankFlow.graph.nodes[0].type, 'flow.start');
    assert.strictEqual(blankFlow.graph.edges.length, 0);
  }

  console.log('--- 7. Multi-Flow trong cùng 1 Project (tạo, đổi tên, nhân bản, xoá, runtime tách biệt) ---');
  {
    const flowListBefore = workflowService.listProjectFlows('project-A');
    assert.strictEqual(flowListBefore.length, 1);
    const primaryFlow = flowListBefore[0];

    const secondFlow = workflowService.createProjectFlow({
      projectId: 'project-A',
      name: 'Dịch SRT 12 ngôn ngữ',
    });
    assert.ok(secondFlow.flowId.startsWith('pflow-'));
    assert.strictEqual(secondFlow.name, 'Dịch SRT 12 ngôn ngữ');
    assert.strictEqual(workflowService.listProjectFlows('project-A').length, 2);

    const renamedSecond = workflowService.renameProjectFlow({
      projectId: 'project-A',
      flowId: secondFlow.flowId,
      name: 'Clean & Dịch SRT',
    });
    assert.strictEqual(renamedSecond.name, 'Clean & Dịch SRT');

    const thirdFromLib = workflowService.applyLibraryFlowToProject({
      projectId: 'project-A',
      definitionId: DEFAULT_FLOW_ID,
      createNewTab: true,
    });
    assert.notStrictEqual(thirdFromLib.flowId, primaryFlow.flowId);
    assert.notStrictEqual(thirdFromLib.flowId, secondFlow.flowId);
    assert.strictEqual(workflowService.listProjectFlows('project-A').length, 3);

    const duplicated = workflowService.duplicateProjectFlow({
      projectId: 'project-A',
      flowId: secondFlow.flowId,
      newName: 'Clean & Dịch SRT v2',
    });
    assert.strictEqual(duplicated.name, 'Clean & Dịch SRT v2');
    assert.strictEqual(workflowService.listProjectFlows('project-A').length, 4);

    // Chạy Flow 2 và xác nhận trạng thái của Flow 1 không bị lẫn
    const secondGraph = {
      schemaVersion: 1,
      variables: { note: 'hello' },
      nodes: [
        {
          id: 'start-1',
          type: 'flow.start',
          position: { x: 0, y: 0 },
          data: { label: 'Start', variables: { note: 'hello' } },
        },
        {
          id: 'disp-1',
          type: 'flow.display',
          position: { x: 240, y: 0 },
          data: { label: 'Display', format: 'text' },
        },
      ],
      edges: [
        {
          id: 'e-1',
          source: 'start-1',
          sourceHandle: 'note',
          target: 'disp-1',
          targetHandle: 'data',
        },
      ],
    };
    workflowService.saveProjectFlow({
      projectId: 'project-A',
      flowId: secondFlow.flowId,
      graph: secondGraph,
    });

    const projectDirA = path.join(tempDir, 'project-A-dir');
    fs.mkdirSync(projectDirA, { recursive: true });
    const runState2 = await workflowService.startWorkflow({
      projectContext: { projectId: 'project-A', projectDirectory: projectDirA },
      flowId: secondFlow.flowId,
      awaitCompletion: true,
    });
    assert.strictEqual(runState2.instance.projectFlowId, secondFlow.flowId);
    assert.strictEqual(runState2.instance.status, 'completed');

    const latestForSecond = workflowService.getLatestProjectWorkflowState(
      'project-A',
      secondFlow.flowId,
    );
    assert.strictEqual(latestForSecond.instance.instanceId, runState2.instance.instanceId);

    const latestForThird = workflowService.getLatestProjectWorkflowState(
      'project-A',
      thirdFromLib.flowId,
    );
    assert.strictEqual(latestForThird, null);

    // Sắp xếp lại thứ tự các tab Flow và xác nhận lưu bền vững theo sortOrder
    const reordered = workflowService.reorderProjectFlows({
      projectId: 'project-A',
      flowIds: [
        duplicated.flowId,
        primaryFlow.flowId,
        thirdFromLib.flowId,
        secondFlow.flowId,
      ],
    });
    assert.deepStrictEqual(
      reordered.map((item) => item.flowId),
      [
        duplicated.flowId,
        primaryFlow.flowId,
        thirdFromLib.flowId,
        secondFlow.flowId,
      ],
    );
    assert.deepStrictEqual(
      workflowService.listProjectFlows('project-A').map((item) => item.flowId),
      [
        duplicated.flowId,
        primaryFlow.flowId,
        thirdFromLib.flowId,
        secondFlow.flowId,
      ],
    );

    // Nếu truyền thiếu flowId hoặc có flowId trùng/không tồn tại thì vẫn giữ các flow còn lại ở cuối
    const partialReorder = workflowService.reorderProjectFlows({
      projectId: 'project-A',
      flowIds: [secondFlow.flowId, 'non-existent-id', secondFlow.flowId],
    });
    assert.strictEqual(partialReorder[0].flowId, secondFlow.flowId);
    assert.strictEqual(partialReorder.length, 4);

    assert.throws(
      () =>
        workflowService.reorderProjectFlows({
          projectId: 'project-A',
          flowIds: ['non-existent-id'],
        }),
      (err) => err.code === 'VALIDATION_ERROR',
    );

    workflowService.deleteProjectFlow({ projectId: 'project-A', flowId: duplicated.flowId });
    workflowService.deleteProjectFlow({ projectId: 'project-A', flowId: thirdFromLib.flowId });
    workflowService.deleteProjectFlow({ projectId: 'project-A', flowId: secondFlow.flowId });

    // Không cho xoá Flow duy nhất còn lại
    assert.throws(
      () => workflowService.deleteProjectFlow({ projectId: 'project-A', flowId: primaryFlow.flowId }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  }

  console.log('--- 8. Tự động làm mới default-podcast-flow nếu bản lưu cũ chứa port không còn hợp lệ ---');
  {
    store.saveWorkflowDefinitionDraft({
      definitionId: DEFAULT_FLOW_ID,
      draftVersion: 1,
      name: '3-Step Podcast Flow (Legacy)',
      description: 'Legacy invalid graph',
      graph: {
        schemaVersion: 1,
        variables: {},
        nodes: [
          { id: 'start-1', type: 'flow.start', position: { x: 0, y: 0 }, data: {} },
          { id: 'scenario-1', type: 'podcast.scenario', position: { x: 200, y: 0 }, data: {} },
        ],
        edges: [
          {
            id: 'e-legacy',
            source: 'start-1',
            sourceHandle: 'variables',
            target: 'scenario-1',
            targetHandle: 'values',
          },
        ],
      },
      variables: {},
      schemaVersion: 1,
      metadata: { isDefault: true },
    });

    const refreshed = workflowService.ensureDefaultFlowDraft();
    assert.ok(refreshed.graph.nodes.some((n) => n.type === 'flow.collect'));
    assert.ok(!refreshed.graph.edges.some((e) => e.targetHandle === 'values'));
  }

  console.log('--- 9. saveProjectFlow không tăng revision khi nội dung không thay đổi (no-op) ---');
  {
    const flows = workflowService.listProjectFlows('project-A');
    const targetFlow = flows[0];
    const revBefore = targetFlow.revision;

    const sameSaved = workflowService.saveProjectFlow({
      projectId: 'project-A',
      flowId: targetFlow.flowId,
      name: targetFlow.name,
      graph: targetFlow.graph,
      expectedRevision: revBefore,
      sourceDefinitionId: targetFlow.sourceDefinitionId,
    });
    assert.strictEqual(
      sameSaved.revision,
      revBefore,
      'Không được tăng revision khi graph/name/metadata không đổi',
    );

    const renamedSaved = workflowService.saveProjectFlow({
      projectId: 'project-A',
      flowId: targetFlow.flowId,
      name: `${targetFlow.name} (Updated)`,
      graph: targetFlow.graph,
      expectedRevision: revBefore,
      sourceDefinitionId: targetFlow.sourceDefinitionId,
    });
    assert.strictEqual(
      renamedSaved.revision,
      revBefore + 1,
      'Phải tăng revision khi có thay đổi thực tế',
    );
  }

  console.log('--- 10. Clone Project (2 chế độ: Flow sạch vs Kèm toàn bộ tệp) & dọn session URL cũ ---');
  {
    const userDataDir = path.join(tempDir, 'clone-userdata');
    const projectsRoot = path.join(tempDir, 'clone-projects');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(projectsRoot, { recursive: true });

    const pm = new ProjectManager(userDataDir);
    const srcProject = pm.createProject({
      name: 'Tap 136',
      parentDirectory: projectsRoot,
      channel: 'Kênh Trung',
      settings: {
        textProvider: 'ai-studio',
        textModel: 'ai-studio/gemini-2.5-pro',
        textReasoning: 'high',
      },
    });
    fs.writeFileSync(
      path.join(srcProject.projectDirectory, 'final.srt'),
      '1\n00:00:00,000 --> 00:00:01,000\n你好\n',
      'utf8',
    );
    fs.mkdirSync(path.join(srcProject.projectDirectory, 'notes'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(srcProject.projectDirectory, 'notes', 'extra.txt'),
      'Ghi chú mẫu',
      'utf8',
    );

    const srcGraph1 = {
      schemaVersion: 2,
      variables: { ep_number: '136', hsk_level: 'HSK 1 - 3' },
      nodes: [
        {
          id: 'start-1',
          type: 'flow.start',
          position: { x: 0, y: 80 },
          data: {
            label: 'Start',
            variables: { ep_number: '136', hsk_level: 'HSK 1 - 3' },
            runtimeStatus: 'completed',
          },
        },
        {
          id: 'scen-1',
          type: 'podcast.scenario',
          position: { x: 240, y: 80 },
          data: {
            label: '1. Chạy kịch bản',
            scenarioId: 'scen-a',
            conversationKey: 'script-session',
            runtimeStatus: 'completed',
            runtimeOutput: { script: 'old output' },
          },
        },
        {
          id: 'send-1',
          type: 'podcast.send-prompt',
          position: { x: 520, y: 80 },
          data: {
            label: 'Send Prompt',
            conversationUrl: 'https://chatgpt.com/c/old-session-136',
            inputBindings: {
              prompt: { mode: 'ref', nodeId: 'scen-1', path: 'script' },
              conversationUrl: {
                mode: 'string',
                value: 'https://chatgpt.com/c/old-session-136',
              },
              conversationKey: {
                mode: 'ref',
                nodeId: 'scen-1',
                path: 'conversationKey',
              },
            },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start-1', sourceHandle: 'out', target: 'scen-1', targetHandle: 'in' },
        { id: 'e2', source: 'scen-1', sourceHandle: 'out', target: 'send-1', targetHandle: 'in' },
      ],
    };

    const flow1 = workflowService.listProjectFlows(srcProject.id)[0];
    workflowService.saveProjectFlow({
      projectId: srcProject.id,
      flowId: flow1.flowId,
      name: 'Flow Chính',
      graph: srcGraph1,
    });
    workflowService.createProjectFlow({
      projectId: srcProject.id,
      name: 'Flow Phụ 2',
    });

    // Chế độ 1: Chỉ nhân bản Flow & Cài đặt (không copy file, giữ Start)
    const clonedClean = pm.cloneProject({
      sourceProjectId: srcProject.id,
      name: 'Tap 137',
      parentDirectory: projectsRoot,
      copyFiles: false,
      activate: false,
    });
    assert.notStrictEqual(clonedClean.id, srcProject.id);
    assert.strictEqual(clonedClean.channel, 'Kênh Trung');
    assert.strictEqual(clonedClean.settings?.textModel, 'ai-studio/gemini-2.5-pro');
    assert.strictEqual(
      pm.getActiveProject()?.id,
      srcProject.id,
      'activate=false không được đổi active project',
    );
    assert.strictEqual(
      fs.existsSync(path.join(clonedClean.projectDirectory, 'final.srt')),
      false,
      'Chế độ chỉ clone Flow không được copy file final.srt cũ',
    );

    const clonedCleanRes = workflowService.cloneProjectFlows({
      sourceProjectId: srcProject.id,
      targetProjectId: clonedClean.id,
      resetStartValues: false,
    });
    assert.strictEqual(clonedCleanRes.clonedCount, 2);
    const cleanFlows = workflowService.listProjectFlows(clonedClean.id);
    assert.strictEqual(cleanFlows[0].name, 'Flow Chính');
    assert.strictEqual(cleanFlows[1].name, 'Flow Phụ 2');

    const startNode = cleanFlows[0].graph.nodes.find((n) => n.id === 'start-1');
    const scenNode = cleanFlows[0].graph.nodes.find((n) => n.id === 'scen-1');
    const sendNode = cleanFlows[0].graph.nodes.find((n) => n.id === 'send-1');
    assert.strictEqual(startNode.data.variables.ep_number, '136');
    assert.strictEqual(startNode.data.runtimeStatus, undefined);
    assert.strictEqual(scenNode.data.runtimeOutput, undefined);
    assert.strictEqual(
      scenNode.data.conversationKey,
      'script-session',
      'conversationKey nội bộ theo project phải được giữ lại',
    );
    assert.strictEqual(
      sendNode.data.conversationUrl,
      undefined,
      'conversationUrl tĩnh cũ phải bị xóa khi clone',
    );
    assert.strictEqual(sendNode.data.inputBindings.conversationUrl, undefined);
    assert.deepStrictEqual(sendNode.data.inputBindings.conversationKey, {
      mode: 'ref',
      nodeId: 'scen-1',
      path: 'conversationKey',
    });

    // Chế độ 2: Clone kèm toàn bộ tệp + reset biến Start
    const clonedFull = pm.cloneProject({
      sourceProjectFile: srcProject.projectFile,
      name: 'Tap 136 Sandbox',
      parentDirectory: projectsRoot,
      channel: 'Kênh Test',
      copyFiles: true,
      activate: true,
    });
    assert.notStrictEqual(clonedFull.id, srcProject.id);
    assert.strictEqual(clonedFull.channel, 'Kênh Test');
    assert.strictEqual(pm.getActiveProject()?.id, clonedFull.id);
    assert.strictEqual(
      fs.existsSync(path.join(clonedFull.projectDirectory, 'final.srt')),
      true,
      'Chế độ Full Clone phải copy cả final.srt',
    );
    assert.strictEqual(
      fs.readFileSync(path.join(clonedFull.projectDirectory, 'notes', 'extra.txt'), 'utf8'),
      'Ghi chú mẫu',
    );
    const clonedJson = JSON.parse(
      fs.readFileSync(clonedFull.projectFile, 'utf8'),
    );
    assert.strictEqual(
      clonedJson.id,
      clonedFull.id,
      'project.json mới không được bị ghi đè bởi project.json nguồn khi copyFiles=true',
    );

    workflowService.cloneProjectFlows({
      sourceProjectId: srcProject.id,
      targetProjectId: clonedFull.id,
      resetStartValues: true,
    });
    const fullFlows = workflowService.listProjectFlows(clonedFull.id);
    const resetStartNode = fullFlows[0].graph.nodes.find((n) => n.id === 'start-1');
    assert.strictEqual(resetStartNode.data.variables.ep_number, '');
    assert.strictEqual(fullFlows[0].graph.variables.hsk_level, '');
  }

  // 8. Kiểm tra listProjectFlows trả về latestRunStatus chính xác theo từng tab Flow
  {
    const projId = 'project-status-tabs';
    const tab1 = workflowService.createProjectFlow({ projectId: projId, name: 'Tab 1' });
    const tab2 = workflowService.createProjectFlow({ projectId: projId, name: 'Tab 2' });
    const tab3 = workflowService.createProjectFlow({ projectId: projId, name: 'Tab 3' });

    store.createWorkflowInstance({
      instanceId: 'inst-tab1-old',
      projectId: projId,
      projectFlowId: tab1.flowId,
      projectDirectory: tempDir,
      status: 'failed',
      startedAt: '2026-12-06T01:00:00.000Z',
    });
    store.createWorkflowInstance({
      instanceId: 'inst-tab1-new',
      projectId: projId,
      projectFlowId: tab1.flowId,
      projectDirectory: tempDir,
      status: 'completed',
      startedAt: '2026-12-06T02:00:00.000Z',
    });
    store.createWorkflowInstance({
      instanceId: 'inst-tab2-run',
      projectId: projId,
      projectFlowId: tab2.flowId,
      projectDirectory: tempDir,
      status: 'running',
      startedAt: '2026-12-06T03:00:00.000Z',
    });

    const listed = workflowService.listProjectFlows(projId);
    const byId = new Map(listed.map((f) => [f.flowId, f]));
    assert.strictEqual(byId.get(tab1.flowId).latestRunStatus, 'completed');
    assert.strictEqual(byId.get(tab2.flowId).latestRunStatus, 'running');
    assert.strictEqual(byId.get(tab3.flowId).latestRunStatus, null);
  }

  // 9. Kiểm tra Hàng đợi tuần tự (Workflow Queue): enqueue, reorder, auto-dispatch khi completed, pause khi failed, resume & clear
  {
    const qBus = new DomainEventBus({ logger: { info() {}, warn() {}, error() {} } });
    const qService = new WorkflowService({
      store,
      graphEngine,
      taskExecutorRegistry: registry,
      eventBus: qBus,
    });
    const qProjId = 'project-queue-e2e';
    const qProjDir = path.join(tempDir, 'queue-proj');
    fs.mkdirSync(qProjDir, { recursive: true });
    const qCtx = { projectId: qProjId, projectDirectory: qProjDir };

    const qFlow1 = qService.createProjectFlow({ projectId: qProjId, name: 'Q-Flow 1' });
    const qFlow2 = qService.createProjectFlow({ projectId: qProjId, name: 'Q-Flow 2' });
    const qFlow3 = qService.createProjectFlow({ projectId: qProjId, name: 'Q-Flow 3' });

    // Giả lập Q-Flow 1 đang chạy (running)
    store.createWorkflowInstance({
      instanceId: 'inst-q-running',
      projectId: qProjId,
      projectFlowId: qFlow1.flowId,
      projectDirectory: qProjDir,
      status: 'running',
    });

    // Xếp Q-Flow 2 và Q-Flow 3 vào hàng đợi
    const enq2 = await qService.enqueueProjectFlow({
      projectContext: qCtx,
      flowId: qFlow2.flowId,
    });
    assert.strictEqual(enq2.dispatched, null);
    assert.strictEqual(enq2.queue.items.length, 1);

    const enq3 = await qService.enqueueProjectFlow({
      projectContext: qCtx,
      flowId: qFlow3.flowId,
    });
    assert.strictEqual(enq3.queue.items.length, 2);

    // Chặn enqueue trùng
    await assert.rejects(
      () => qService.enqueueProjectFlow({ projectContext: qCtx, flowId: qFlow2.flowId }),
      /đã có trong hàng đợi/,
    );

    // Đảo thứ tự: Q-Flow 3 lên trước Q-Flow 2
    const reordered = qService.reorderQueue(qProjId, [
      enq3.item.queueId,
      enq2.item.queueId,
    ]);
    assert.strictEqual(reordered.items[0].flowId, qFlow3.flowId);
    assert.strictEqual(reordered.items[1].flowId, qFlow2.flowId);

    // Khi Q-Flow 1 hoàn tất -> Q-Flow 3 tự động được kích hoạt
    store.updateWorkflowInstanceStatus('inst-q-running', 'completed', { ended: true });
    qBus.emit({
      type: 'execution.completed',
      projectId: qProjId,
      entityId: 'inst-q-running',
      payload: { instanceId: 'inst-q-running', status: 'completed' },
    });
    await new Promise((resolve) => setTimeout(resolve, 80));

    const queueAfterDispatch = qService.getWorkflowQueue(qProjId);
    assert.strictEqual(queueAfterDispatch.items.length, 1);
    assert.strictEqual(queueAfterDispatch.items[0].flowId, qFlow2.flowId);

    const qFlow3State = qService.getLatestProjectWorkflowState(qProjId, qFlow3.flowId);
    assert.ok(qFlow3State && qFlow3State.instance, 'Q-Flow 3 phải được auto-start');
    assert.strictEqual(qFlow3State.instance.status, 'completed');

    // Khi có flow bị failed -> hàng đợi phải tạm dừng (paused)
    store.createWorkflowInstance({
      instanceId: 'inst-q-failed',
      projectId: qProjId,
      projectFlowId: qFlow3.flowId,
      projectDirectory: qProjDir,
      status: 'failed',
    });
    qBus.emit({
      type: 'execution.failed',
      projectId: qProjId,
      entityId: 'inst-q-failed',
      payload: { instanceId: 'inst-q-failed', status: 'failed', error: 'Lỗi test' },
    });
    await new Promise((resolve) => setTimeout(resolve, 60));

    const pausedQueue = qService.getWorkflowQueue(qProjId);
    assert.strictEqual(pausedQueue.isPaused, true);
    assert.strictEqual(pausedQueue.items[0].status, 'paused');

    // Bấm resume -> tự chạy Q-Flow 2 và dọn sạch queue
    const resumed = await qService.resumeQueue({ projectContext: qCtx });
    assert.strictEqual(resumed.isPaused, false);
    assert.strictEqual(resumed.items.length, 0);

    const qFlow2State = qService.getLatestProjectWorkflowState(qProjId, qFlow2.flowId);
    assert.ok(qFlow2State && qFlow2State.instance, 'Q-Flow 2 phải được chạy sau khi resume');
  }

  await database.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log('✅ Unit Test Flow Library & Project Working Flow hoàn tất!');
}

runTests().catch((err) => {
  console.error('❌ Test thất bại:', err);
  process.exit(1);
});
