'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { ProjectManager } = require('../../electron/project-manager.cjs');
const {
  DurableExecutionDatabase,
} = require('../../electron/durable-execution-database.cjs');
const {
  DurableExecutionStore,
} = require('../../electron/durable-execution-store.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');
const {
  WorkflowManager,
} = require('../../electron/workflow-manager.cjs');
const {
  BpmnDefinitionService,
} = require('../../electron/bpmn-definition-service.cjs');
const {
  TaskExecutorRegistry,
} = require('../../electron/task-executor-registry.cjs');
const {
  WorkflowEnginePort,
  WORKFLOW_ENGINE_STATUSES,
} = require('../../electron/workflow-engine-port.cjs');

const START_ONLY_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
  id="Definitions_StartOnly"
  targetNamespace="https://dailypodcast.studio/workflows">
  <bpmn:process id="Process_StartOnly" name="Start Only Process" isExecutable="true">
    <bpmn:startEvent id="StartEvent_1" name="Start" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_StartOnly">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="180" y="160" width="36" height="36" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

const COMPLETE_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
  id="Definitions_Complete"
  targetNamespace="https://dailypodcast.studio/workflows">
  <bpmn:process id="Process_Complete" name="Complete Process" isExecutable="true">
    <bpmn:startEvent id="StartEvent_1" name="Start">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:serviceTask id="Task_1" name="Mock Service Task" dps:taskType="mock.execute">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="EndEvent_1" name="End">
      <bpmn:incoming>Flow_2</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="EndEvent_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_Complete">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="180" y="160" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_1_di" bpmnElement="Task_1">
        <dc:Bounds x="260" y="140" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_1_di" bpmnElement="EndEvent_1">
        <dc:Bounds x="400" y="160" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="216" y="178" />
        <di:waypoint x="260" y="178" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_2_di" bpmnElement="Flow_2">
        <di:waypoint x="360" y="178" />
        <di:waypoint x="400" y="178" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

class MockEnginePort extends WorkflowEnginePort {
  constructor() {
    super();
    this.states = new Map();
  }

  async validateDefinition({ definitionId, version, bpmnXml }) {
    if (!bpmnXml || !bpmnXml.includes('definitions')) {
      throw new Error('Invalid XML');
    }
    return {
      valid: true,
      definitionId,
      version,
      executableProcessIds: ['Process_1'],
      activities: [],
      warnings: [],
      unsupportedExtensions: [],
    };
  }

  async startInstance(request) {
    const state = {
      instanceId: request.instanceId,
      status: WORKFLOW_ENGINE_STATUSES.COMPLETED,
      activeActivities: [],
      waitingActivities: [],
      variables: { ...(request.variables || {}) },
      output: {},
      error: null,
    };
    this.states.set(request.instanceId, state);
    return state;
  }

  getExecutionState(instanceId) {
    return this.states.get(instanceId);
  }

  getActiveActivities() {
    return [];
  }

  getWaitingActivities() {
    return [];
  }

  async stopInstance(instanceId) {
    return this.states.get(instanceId);
  }

  async recoverInstance(request) {
    return this.states.get(request.instanceId);
  }

  async resumeInstance(instanceId) {
    return this.states.get(instanceId);
  }

  async exportState(instanceId) {
    return { workflowState: this.states.get(instanceId) };
  }

  subscribe() {
    return () => {};
  }
}

test.describe('Phase B: BPMN Designer Simplification & Workflow Lifecycle', () => {
  let tempDir;
  let userDataDir;
  let projectsRootDir;
  let projectManager;
  let database;
  let store;
  let guard;
  let mockEngine;
  let registry;
  let definitionService;
  let workflowManager;

  test.beforeEach(async () => {
    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'dps-phase-b-test-'),
    );
    userDataDir = path.join(tempDir, 'user-data');
    projectsRootDir = path.join(tempDir, 'projects');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(projectsRootDir, { recursive: true });

    projectManager = new ProjectManager(userDataDir);

    const dbPath = path.join(tempDir, 'workflow-phase-b.sqlite');
    database = new DurableExecutionDatabase({
      databasePath: dbPath,
      logger: { info() {}, warn() {}, error() {} },
    });
    await database.initialize();

    store = new DurableExecutionStore({ database });
    guard = new AutomationExecutionGuard();
    mockEngine = new MockEnginePort();

    registry = new TaskExecutorRegistry();
    registry.register({
      taskType: 'mock.execute',
      async execute() {
        return { success: true };
      },
    });

    definitionService = new BpmnDefinitionService({
      taskExecutorRegistry: registry,
      scenarioProvider: () => ({}),
      logger: { info() {}, warn() {}, error() {} },
    });

    workflowManager = new WorkflowManager({
      enginePort: mockEngine,
      store,
      automationExecutionGuard: guard,
      projectManager,
      definitionService,
      logger: { info() {}, warn() {}, error() {} },
    });

    projectManager.setWorkflowAssignmentValidator({
      validatePublishedDefinition: (definitionId, version) => {
        const def = store.getWorkflowDefinition(definitionId, version);
        if (!def?.bpmnSource) {
          const err = new Error(
            `Workflow definition "${definitionId}" version ${version} không tồn tại hoặc chưa được publish.`,
          );
          err.code = 'WORKFLOW_DEFINITION_NOT_FOUND';
          throw err;
        }
        return def;
      },
      hasActiveExecution: (projectId) => {
        const active = store.getActiveWorkflowInstanceByProject(projectId);
        return Boolean(active);
      },
    });
  });

  test.afterEach(async () => {
    if (database) {
      database.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('1. Start-Only BPMN Template có cấu trúc XML hợp lệ', async () => {
    const parsed = await definitionService.parseDefinition(START_ONLY_BPMN_XML);
    assert.ok(parsed.rootElement);
    assert.strictEqual(parsed.rootElement.$type, 'bpmn:Definitions');
    const process = (parsed.rootElement.rootElements || []).find(
      (e) => e.$type === 'bpmn:Process',
    );
    assert.ok(process);
    assert.strictEqual(process.flowElements.length, 1);
    assert.strictEqual(process.flowElements[0].$type, 'bpmn:StartEvent');
  });

  test('2. Save Draft chấp nhận Start-Only BPMN template (không ép buộc runtime execution validation)', async () => {
    const draft = await workflowManager.saveDefinitionDraft({
      definitionId: 'my-draft-flow',
      draftVersion: 1,
      name: 'My Draft Flow',
      bpmnXml: START_ONLY_BPMN_XML,
    });

    assert.strictEqual(draft.definitionId, 'my-draft-flow');
    assert.strictEqual(draft.draftVersion, 1);
    assert.ok(draft.bpmnSource.includes('StartEvent_1'));

    const reloaded = store.getWorkflowDefinitionDraft('my-draft-flow', 1);
    assert.strictEqual(reloaded.name, 'My Draft Flow');
  });

  test('3. Publish Workflow Start-Only bị từ chối với mã lỗi BPMN_WORKFLOW_INCOMPLETE', async () => {
    await workflowManager.saveDefinitionDraft({
      definitionId: 'my-incomplete-flow',
      draftVersion: 1,
      name: 'Incomplete Flow',
      bpmnXml: START_ONLY_BPMN_XML,
    });

    await assert.rejects(
      async () => {
        await workflowManager.publishDefinition({
          definitionId: 'my-incomplete-flow',
          draftVersion: 1,
        });
      },
      (err) => {
        assert.strictEqual(err.code, 'BPMN_WORKFLOW_INCOMPLETE');
        assert.ok(err.message.includes('chưa hoàn chỉnh'));
        return true;
      },
    );
  });

  test('4. Publish Workflow hoàn chỉnh (có task và EndEvent) thành công', async () => {
    await workflowManager.saveDefinitionDraft({
      definitionId: 'my-complete-flow',
      draftVersion: 1,
      name: 'Complete Flow',
      bpmnXml: COMPLETE_BPMN_XML,
    });

    const published = await workflowManager.publishDefinition({
      definitionId: 'my-complete-flow',
      draftVersion: 1,
    });

    assert.strictEqual(published.definitionId, 'my-complete-flow');
    assert.strictEqual(published.version, 1);
    assert.strictEqual(published.status, 'published');

    // Sau khi publish, draft được xóa
    const draft = store.getWorkflowDefinitionDraft('my-complete-flow', 1);
    assert.strictEqual(draft, null);

    // Published tồn tại trong store
    const def = store.getWorkflowDefinition('my-complete-flow', 1);
    assert.ok(def);
  });

  test('5. Delete Draft chỉ xóa draft được chọn, không xóa published version', async () => {
    // 1. Publish v1
    await workflowManager.saveDefinitionDraft({
      definitionId: 'flow-with-draft',
      draftVersion: 1,
      name: 'Flow With Draft',
      bpmnXml: COMPLETE_BPMN_XML,
    });
    await workflowManager.publishDefinition({
      definitionId: 'flow-with-draft',
      draftVersion: 1,
    });

    // 2. Tạo Draft v2 từ published v1
    await workflowManager.createDraftFromPublished({
      definitionId: 'flow-with-draft',
      version: 1,
    });

    assert.ok(store.getWorkflowDefinitionDraft('flow-with-draft', 2));

    // 3. Xóa Draft v2
    const res = workflowManager.deleteDefinitionDraft({
      definitionId: 'flow-with-draft',
      draftVersion: 2,
    });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.draftVersion, 2);

    // Draft v2 đã biến mất
    assert.strictEqual(store.getWorkflowDefinitionDraft('flow-with-draft', 2), null);
    // Published v1 vẫn còn nguyên vẹn
    assert.ok(store.getWorkflowDefinition('flow-with-draft', 1));
  });

  test('6. Archive và Unarchive Workflow cập nhật cờ isArchived', async () => {
    await workflowManager.saveDefinitionDraft({
      definitionId: 'flow-to-archive',
      draftVersion: 1,
      name: 'Flow To Archive',
      bpmnXml: COMPLETE_BPMN_XML,
    });
    await workflowManager.publishDefinition({
      definitionId: 'flow-to-archive',
      draftVersion: 1,
    });

    // Archive
    const archRes = workflowManager.archiveWorkflow({
      definitionId: 'flow-to-archive',
    });
    assert.strictEqual(archRes.isArchived, true);

    const list1 = workflowManager.listDesignerDefinitions();
    const item1 = list1.find((d) => d.definitionId === 'flow-to-archive');
    assert.strictEqual(item1.isArchived, true);

    // Unarchive
    const unarchRes = workflowManager.unarchiveWorkflow({
      definitionId: 'flow-to-archive',
    });
    assert.strictEqual(unarchRes.isArchived, false);

    const list2 = workflowManager.listDesignerDefinitions();
    const item2 = list2.find((d) => d.definitionId === 'flow-to-archive');
    assert.strictEqual(item2.isArchived, false);
  });

  test('7. Delete Workflow đang được Project gán bị từ chối với WORKFLOW_IN_USE', async () => {
    await workflowManager.saveDefinitionDraft({
      definitionId: 'in-use-flow',
      draftVersion: 1,
      name: 'In Use Flow',
      bpmnXml: COMPLETE_BPMN_XML,
    });
    await workflowManager.publishDefinition({
      definitionId: 'in-use-flow',
      draftVersion: 1,
    });

    const project = projectManager.createProject({
      name: 'Project_Active_User',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: 'in-use-flow',
        definitionVersion: 1,
      },
    });
    assert.ok(project);

    assert.throws(
      () => {
        workflowManager.deleteWorkflow({
          definitionId: 'in-use-flow',
        });
      },
      (err) => {
        assert.strictEqual(err.code, 'WORKFLOW_IN_USE');
        assert.ok(err.message.includes('đang được gán cho dự án'));
        return true;
      },
    );
  });

  test('8. Delete Workflow đã có lịch sử thực thi bị từ chối với WORKFLOW_HAS_EXECUTION_HISTORY', async () => {
    await workflowManager.saveDefinitionDraft({
      definitionId: 'flow-with-history',
      draftVersion: 1,
      name: 'Flow With History',
      bpmnXml: COMPLETE_BPMN_XML,
    });
    await workflowManager.publishDefinition({
      definitionId: 'flow-with-history',
      draftVersion: 1,
    });

    const project = projectManager.createProject({
      name: 'Project_For_Execution',
      parentDirectory: projectsRootDir,
      workflowDefinition: {
        definitionId: 'flow-with-history',
        definitionVersion: 1,
      },
    });

    // Chạy workflow để tạo execution instance
    await workflowManager.startAssignedWorkflow({
      projectId: project.id,
    });

    // Publish một workflow khác và gán cho project để project không còn trỏ vào 'flow-with-history'
    await workflowManager.saveDefinitionDraft({
      definitionId: 'other-flow',
      draftVersion: 1,
      name: 'Other Flow',
      bpmnXml: COMPLETE_BPMN_XML,
    });
    await workflowManager.publishDefinition({
      definitionId: 'other-flow',
      draftVersion: 1,
    });
    projectManager.setWorkflowAssignment(project.id, 'other-flow', 1);

    assert.throws(
      () => {
        workflowManager.deleteWorkflow({
          definitionId: 'flow-with-history',
        });
      },
      (err) => {
        assert.strictEqual(err.code, 'WORKFLOW_HAS_EXECUTION_HISTORY');
        assert.ok(err.message.includes('thực thi trong lịch sử'));
        return true;
      },
    );
  });

  test('9. Delete Workflow an toàn (chưa chạy, không project nào dùng) thành công', async () => {
    await workflowManager.saveDefinitionDraft({
      definitionId: 'flow-to-delete',
      draftVersion: 1,
      name: 'Flow To Delete',
      bpmnXml: COMPLETE_BPMN_XML,
    });
    await workflowManager.publishDefinition({
      definitionId: 'flow-to-delete',
      draftVersion: 1,
    });
    await workflowManager.createDraftFromPublished({
      definitionId: 'flow-to-delete',
      version: 1,
    });

    // Thao tác xóa vĩnh viễn
    const res = workflowManager.deleteWorkflow({
      definitionId: 'flow-to-delete',
    });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.definitionId, 'flow-to-delete');

    // Cả definition và draft đều đã bị xóa sạch khỏi store
    assert.strictEqual(store.getWorkflowDefinition('flow-to-delete', 1), null);
    assert.strictEqual(store.getWorkflowDefinitionDraft('flow-to-delete', 2), null);
  });
});
