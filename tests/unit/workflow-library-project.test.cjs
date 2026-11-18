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
    updatedGraphA.nodes[2].data.charLimit = 777;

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
      description: 'Dành cho các tập Tech 777 ký tự',
      resetInputValues: true,
      linkProject: true,
    });

    assert.ok(channelTemplate.definitionId.startsWith('flow-'));
    assert.strictEqual(channelTemplate.channelTag, 'Tech');
    assert.strictEqual(channelTemplate.graph.nodes[2].data.charLimit, 777);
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
    assert.strictEqual(appliedB.graph.nodes[2].data.charLimit, 777);
    assert.strictEqual(appliedB.graph.variables.topic, 'Topic riêng của Project B');
  }

  console.log('--- 4. Cập nhật ngược mẫu gốc, nhân bản và kiểm tra bảo vệ mẫu mặc định ---');
  {
    const flowA = workflowService.getProjectFlow('project-A');
    flowA.graph.nodes[2].data.charLimit = 888;
    workflowService.saveProjectFlow({
      projectId: 'project-A',
      graph: flowA.graph,
    });

    const updatedTemplate = workflowService.updateLibraryFlowFromProject({
      projectId: 'project-A',
      definitionId: channelTemplate.definitionId,
      resetInputValues: true,
    });
    assert.strictEqual(updatedTemplate.graph.nodes[2].data.charLimit, 888);

    const duplicated = workflowService.duplicateLibraryFlow({
      definitionId: channelTemplate.definitionId,
      newName: 'Kênh Tech v2',
    });
    assert.strictEqual(duplicated.name, 'Kênh Tech v2');
    assert.strictEqual(duplicated.graph.nodes[2].data.charLimit, 888);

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

  await database.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log('✅ Unit Test Flow Library & Project Working Flow hoàn tất!');
}

runTests().catch((err) => {
  console.error('❌ Test thất bại:', err);
  process.exit(1);
});
