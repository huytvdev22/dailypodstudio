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
const { createDefaultPodcastFlowGraph } = require('../../electron/workflow-graph/graph-schema.cjs');

async function runTests() {
  console.log('🧪 Bắt đầu Unit Test cho Flow Library & Project Working Flow...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-flow-library-test-'));
  const database = new DurableExecutionDatabase({
    databasePath: path.join(tempDir, 'runtime.sqlite'),
  });
  await database.initialize();

  const store = new DurableExecutionStore({ database });
  const registry = new TaskExecutorRegistry();
  for (const taskType of ['scenario.execute', 'script.split', 'audio.generate-chunk']) {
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

  await database.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log('✅ Unit Test Flow Library & Project Working Flow hoàn tất!');
}

runTests().catch((err) => {
  console.error('❌ Test thất bại:', err);
  process.exit(1);
});
