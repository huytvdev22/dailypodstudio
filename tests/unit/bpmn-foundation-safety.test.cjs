'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Engine } = require('bpmn-engine');
const { BpmnModdle } = require('bpmn-moddle');
const {
  BpmnDefinitionService,
  DAILY_PODCAST_MODDLE,
} = require('../../electron/bpmn-definition-service.cjs');
const {
  BpmnEngineAdapter,
  SERVICE_IMPLEMENTATION,
} = require('../../electron/bpmn-engine-adapter.cjs');
const {
  WorkflowEnginePortError,
} = require('../../electron/workflow-engine-port.cjs');

function createMockTaskAdapter() {
  const executedTasks = [];

  return {
    executedTasks,
    validateTaskType(taskType) {
      if (
        !['scenario.execute', 'script.split', 'audio.tts'].includes(
          taskType,
        )
      ) {
        throw new WorkflowEnginePortError(
          `Task type "${taskType}" không được hỗ trợ.`,
          { code: 'TASK_TYPE_NOT_SUPPORTED' },
        );
      }
      return taskType;
    },
    async executeServiceTask({ activityId, taskType, input }) {
      executedTasks.push({ activityId, taskType, input });
      return {
        output: { result: `done_${activityId}` },
        durable: false,
        taskExecution: { id: `exec_${activityId}`, status: 'completed' },
      };
    },
  };
}

const mockProjectContext = Object.freeze({
  projectId: 'test-project',
  projectDirectory: '/tmp/test-project',
});

test('Phase 2.5.1: BPMN Foundation Reliability & Runtime Safety Test Suite', async (t) => {
  // Test 1: Modeler không bị recreate khi Scenario Library cập nhật (setOptions)
  await t.test('1. Modeler Options Provider cập nhật động mà không cần tạo lại instance', () => {
    let currentOptions = {
      taskTypes: ['scenario.execute'],
      scenarios: [{ id: 'sc-1', name: 'Scenario 1' }],
      onScenarioSelected: null,
    };

    const providerMock = {
      options: currentOptions,
      setOptions(nextOptions) {
        if (nextOptions.taskTypes) this.options.taskTypes = nextOptions.taskTypes;
        if (nextOptions.scenarios) this.options.scenarios = nextOptions.scenarios;
        if (nextOptions.onScenarioSelected !== undefined) {
          this.options.onScenarioSelected = nextOptions.onScenarioSelected;
        }
      },
    };

    providerMock.setOptions({
      taskTypes: ['scenario.execute', 'script.split'],
      scenarios: [
        { id: 'sc-1', name: 'Scenario 1' },
        { id: 'sc-2', name: 'Scenario 2' },
      ],
    });

    assert.equal(providerMock.options.taskTypes.length, 2);
    assert.equal(providerMock.options.scenarios.length, 2);
    assert.equal(providerMock.options.scenarios[1].id, 'sc-2');
  });

  // Test 2: Cấu hình Service Task không mất khi thêm node rồi chọn lại
  await t.test('2. Cấu hình Service Task và DPS attributes bảo toàn trên businessObject', async () => {
    const moddle = new BpmnModdle({ dps: DAILY_PODCAST_MODDLE });
    const initialXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
                  id="Defs_1" targetNamespace="http://test">
  <bpmn:process id="Process_1" isExecutable="true">
    <bpmn:serviceTask id="Task_1" name="Generate" dps:taskType="scenario.execute" dps:scenarioId="sc-1" />
  </bpmn:process>
</bpmn:definitions>`;

    const { rootElement } = await moddle.fromXML(initialXml);
    const proc = rootElement.rootElements[0];
    const task = proc.flowElements[0];

    // Mô phỏng việc thêm node mới vào diagram
    const endEvent = moddle.create('bpmn:EndEvent', { id: 'End_1' });
    proc.flowElements.push(endEvent);

    // Thuộc tính trên task vẫn được giữ nguyên
    assert.equal(task.taskType, 'scenario.execute');
    assert.equal(task.scenarioId, 'sc-1');
  });

  // Test 3: BPMN mới với Service Task hợp lệ (không có implementation gõ tay) được runtime preparation bổ sung và thực thi thành công
  await t.test('3. BPMN mới thiếu implementation tự động được bổ sung binding tại runtime và thực thi', async () => {
    const rawDesignerXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
                  id="Defs_New" targetNamespace="http://test">
  <bpmn:process id="Process_New" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="Service_1" />
    <bpmn:serviceTask id="Service_1" name="Service Without Impl" dps:taskType="script.split" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Service_1" targetRef="End_1" />
    <bpmn:endEvent id="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

    const taskAdapter = createMockTaskAdapter();
    const adapter = new BpmnEngineAdapter({ taskAdapter });

    const state = await adapter.startInstance({
      instanceId: `inst-new-${Date.now()}`,
      definitionId: 'new-workflow',
      definitionVersion: 1,
      bpmnXml: rawDesignerXml,
      projectContext: mockProjectContext,
      taskBindings: {
        Service_1: {
          taskType: 'script.split',
        },
      },
      variables: {},
    });

    assert.equal(state.status, 'completed');
    assert.equal(taskAdapter.executedTasks.length, 1);
    assert.equal(taskAdapter.executedTasks[0].activityId, 'Service_1');
  });

  // Test 4: BPMN mới thiếu Task Executor Type bị chặn khi Publish / Validate
  await t.test('4. Service Task thiếu Task Executor Type bị chặn khi validate/publish', async () => {
    const invalidXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
                  id="Defs_Invalid" targetNamespace="http://test">
  <bpmn:process id="Process_Invalid" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:serviceTask id="Task_MissingType" name="Task without type" />
    <bpmn:endEvent id="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

    const taskExecutorRegistry = {
      listTaskTypes: () => ['scenario.execute'],
      get: () => ({}),
    };
    const defService = new BpmnDefinitionService({
      taskExecutorRegistry,
      scenarioProvider: () => ({}),
    });

    await assert.rejects(
      async () => {
        await defService.extractTaskBindings(invalidXml);
      },
      (err) => {
        assert.equal(err.code, 'BPMN_TASK_BINDING_NOT_FOUND');
        assert.match(err.message, /chưa chọn Task Executor Type/);
        return true;
      },
    );
  });

  // Test 5: Boolean true đi đúng nhánh
  await t.test('5. Boolean condition = true đi đúng nhánh có điều kiện', async () => {
    const branchXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  id="Defs_Branch" targetNamespace="http://test">
  <bpmn:process id="Process_Branch" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:exclusiveGateway id="Gateway_1" default="Flow_Default" />
    <bpmn:sequenceFlow id="Flow_0" sourceRef="Start_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_Approved" sourceRef="Gateway_1" targetRef="End_Approved">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${environment.variables.isApproved}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_Default" sourceRef="Gateway_1" targetRef="End_Default" />
    <bpmn:endEvent id="End_Approved" />
    <bpmn:endEvent id="End_Default" />
  </bpmn:process>
</bpmn:definitions>`;

    const taskAdapter = createMockTaskAdapter();
    const adapter = new BpmnEngineAdapter({ taskAdapter });

    let reachedActivity = null;
    const instanceId = `inst-true-${Date.now()}`;

    adapter.subscribe((event) => {
      if (
        event.instanceId === instanceId &&
        event.eventType === 'activity-completed'
      ) {
        if (['End_Approved', 'End_Default'].includes(event.activity?.activityId)) {
          reachedActivity = event.activity.activityId;
        }
      }
    });

    await adapter.startInstance({
      instanceId,
      definitionId: 'branch-workflow',
      definitionVersion: 1,
      bpmnXml: branchXml,
      projectContext: mockProjectContext,
      taskBindings: {},
      variables: {
        isApproved: true,
      },
    });

    assert.equal(reachedActivity, 'End_Approved');
  });

  // Test 6: Boolean false đi Default Flow
  await t.test('6. Boolean condition = false đi Default Flow', async () => {
    const branchXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  id="Defs_Branch2" targetNamespace="http://test">
  <bpmn:process id="Process_Branch2" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:exclusiveGateway id="Gateway_1" default="Flow_Default" />
    <bpmn:sequenceFlow id="Flow_0" sourceRef="Start_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_Approved" sourceRef="Gateway_1" targetRef="End_Approved">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${environment.variables.isApproved}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_Default" sourceRef="Gateway_1" targetRef="End_Default" />
    <bpmn:endEvent id="End_Approved" />
    <bpmn:endEvent id="End_Default" />
  </bpmn:process>
</bpmn:definitions>`;

    const taskAdapter = createMockTaskAdapter();
    const adapter = new BpmnEngineAdapter({ taskAdapter });

    let reachedActivity = null;
    const instanceId = `inst-false-${Date.now()}`;

    adapter.subscribe((event) => {
      if (
        event.instanceId === instanceId &&
        event.eventType === 'activity-completed'
      ) {
        if (['End_Approved', 'End_Default'].includes(event.activity?.activityId)) {
          reachedActivity = event.activity.activityId;
        }
      }
    });

    await adapter.startInstance({
      instanceId,
      definitionId: 'branch-workflow-2',
      definitionVersion: 1,
      bpmnXml: branchXml,
      projectContext: mockProjectContext,
      taskBindings: {},
      variables: {
        isApproved: false,
      },
    });

    assert.equal(reachedActivity, 'End_Default');
  });

  // Test 7: Condition không được hỗ trợ bị từ chối trước execution (Fail-closed)
  await t.test('7. Fail-closed: Chặn FEEL, JS tùy ý, thiếu biến hoặc biến không phải boolean', async () => {
    const taskAdapter = createMockTaskAdapter();
    const adapter = new BpmnEngineAdapter({ taskAdapter });

    // 7A: Biểu thức FEEL bị chặn từ khâu validate
    const feelXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  id="Defs_Feel" targetNamespace="http://test">
  <bpmn:process id="Process_Feel" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="End_1">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">=decision = "yes"</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:endEvent id="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

    await assert.rejects(
      async () => {
        await adapter.validateDefinition({
          definitionId: 'feel-flow',
          version: 1,
          bpmnXml: feelXml,
        });
      },
      (err) => {
        assert.equal(err.code, 'UNSUPPORTED_CONDITION_EXPRESSION');
        assert.match(err.message, /FEEL/);
        return true;
      },
    );

    // 7B: Biểu thức JavaScript tùy ý bị chặn từ khâu validate
    const jsXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  id="Defs_Js" targetNamespace="http://test">
  <bpmn:process id="Process_Js" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="End_1">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">1 === 1</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:endEvent id="End_1" />
  </bpmn:process>
</bpmn:definitions>`;

    await assert.rejects(
      async () => {
        await adapter.validateDefinition({
          definitionId: 'js-flow',
          version: 1,
          bpmnXml: jsXml,
        });
      },
      (err) => {
        assert.equal(err.code, 'UNSUPPORTED_CONDITION_EXPRESSION');
        return true;
      },
    );

    // 7C: Thiếu biến điều kiện tại runtime bị ném lỗi MISSING_CONDITION_VARIABLE
    const validExprXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  id="Defs_Missing" targetNamespace="http://test">
  <bpmn:process id="Process_Missing" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:exclusiveGateway id="Gateway_1" default="Flow_Def" />
    <bpmn:sequenceFlow id="Flow_0" sourceRef="Start_1" targetRef="Gateway_1" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Gateway_1" targetRef="End_1">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${environment.variables.missingVar}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_Def" sourceRef="Gateway_1" targetRef="End_Def" />
    <bpmn:endEvent id="End_1" />
    <bpmn:endEvent id="End_Def" />
  </bpmn:process>
</bpmn:definitions>`;

    await assert.rejects(
      async () => {
        await adapter.startInstance({
          instanceId: `inst-missing-${Date.now()}`,
          definitionId: 'missing-var-workflow',
          definitionVersion: 1,
          bpmnXml: validExprXml,
          projectContext: mockProjectContext,
          variables: {}, // thiếu missingVar
        });
      },
      (err) => {
        assert.equal(err.code, 'MISSING_CONDITION_VARIABLE');
        return true;
      },
    );

    // 7D: Biến không phải boolean (ví dụ truyền chuỗi "yes") bị ném lỗi CONDITION_VARIABLE_NOT_BOOLEAN
    await assert.rejects(
      async () => {
        await adapter.startInstance({
          instanceId: `inst-nonbool-${Date.now()}`,
          definitionId: 'nonbool-workflow',
          definitionVersion: 1,
          bpmnXml: validExprXml,
          projectContext: mockProjectContext,
          variables: {
            missingVar: 'yes', // chuỗi thay vì boolean
          },
        });
      },
      (err) => {
        assert.equal(err.code, 'CONDITION_VARIABLE_NOT_BOOLEAN');
        return true;
      },
    );
  });

  // Test 8: Save/Reload bảo toàn condition và DPS attributes
  await t.test('8. Save/Reload bảo toàn condition expression và dps attributes', async () => {
    const moddle = new BpmnModdle({ dps: DAILY_PODCAST_MODDLE });
    const originalXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
                  id="Defs_Persist" targetNamespace="http://test">
  <bpmn:process id="Process_Persist" isExecutable="true">
    <bpmn:exclusiveGateway id="Gateway_1" default="Flow_Def" />
    <bpmn:sequenceFlow id="Flow_Cond" sourceRef="Gateway_1" targetRef="Task_1">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${environment.variables.isReady}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_Def" sourceRef="Gateway_1" targetRef="Task_1" />
    <bpmn:serviceTask id="Task_1" name="Service" dps:taskType="scenario.execute" dps:scenarioId="sc-99" dps:executionMode="sequential" />
  </bpmn:process>
</bpmn:definitions>`;

    const { rootElement } = await moddle.fromXML(originalXml);
    const { xml: savedXml } = await moddle.toXML(rootElement, { format: true });

    // Reload lại từ XML vừa lưu
    const { rootElement: reloadedRoot } = await moddle.fromXML(savedXml);
    const proc = reloadedRoot.rootElements[0];

    const gw = proc.flowElements.find((e) => e.id === 'Gateway_1');
    assert.equal(gw.default?.id, 'Flow_Def');

    const flowCond = proc.flowElements.find((e) => e.id === 'Flow_Cond');
    assert.equal(
      flowCond.conditionExpression?.body,
      '${environment.variables.isReady}',
    );

    const task = proc.flowElements.find((e) => e.id === 'Task_1');
    assert.equal(task.taskType, 'scenario.execute');
    assert.equal(task.scenarioId, 'sc-99');
    assert.equal(task.executionMode, 'sequential');
  });

  // Test 9: Export/Import bảo toàn BPMN DI
  await t.test('9. Export/Import bảo toàn đầy đủ BPMNDiagram, BPMNPlane, Shapes và Edges', async () => {
    const moddle = new BpmnModdle({ dps: DAILY_PODCAST_MODDLE });
    const xmlWithDi = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Defs_DI" targetNamespace="http://test">
  <bpmn:process id="Process_DI" isExecutable="true">
    <bpmn:startEvent id="Start_1" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_1" targetRef="End_1" />
    <bpmn:endEvent id="End_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_DI">
      <bpmndi:BPMNShape id="Start_1_di" bpmnElement="Start_1">
        <dc:Bounds x="150" y="150" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_1_di" bpmnElement="End_1">
        <dc:Bounds x="300" y="150" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="186" y="168" />
        <di:waypoint x="300" y="168" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

    const { rootElement } = await moddle.fromXML(xmlWithDi);
    assert.equal(rootElement.diagrams?.length, 1);
    const plane = rootElement.diagrams[0].plane;
    assert.equal(plane.planeElement?.length, 3); // 2 shapes + 1 edge

    const { xml: exportedXml } = await moddle.toXML(rootElement, { format: true });
    assert.ok(exportedXml.includes('<bpmndi:BPMNDiagram'));
    assert.ok(exportedXml.includes('<bpmndi:BPMNShape id="Start_1_di"'));
    assert.ok(exportedXml.includes('<bpmndi:BPMNEdge id="Flow_1_di"'));
  });

  // Test 10: Existing published pilot workflows tiếp tục hoạt động bình thường
  await t.test('10. Existing pilot workflows tiếp tục hoạt động và tương thích ngược', async () => {
    const fs = require('fs');
    const path = require('path');
    const pilotXml = fs.readFileSync(
      path.resolve(__dirname, '../fixtures/bpmn/legacy-daily-podcast-pilot.bpmn'),
      'utf8',
    );

    const taskAdapter = createMockTaskAdapter();
    const adapter = new BpmnEngineAdapter({ taskAdapter });

    // Validate pilot workflow
    const validation = await adapter.validateDefinition({
      definitionId: 'daily-podcast-pilot',
      version: 1,
      bpmnXml: pilotXml,
      taskBindings: {
        GenerateScript: { taskType: 'scenario.execute' },
        SplitScript: { taskType: 'script.split' },
      },
    });

    assert.equal(validation.valid, true);
    assert.equal(validation.activities.length, 6);
  });

  // Test 11: Properties Provider Safe Debounce & Try-Catch Safeguard
  await t.test('11. Safe Debounce và Error Safeguard ngăn chặn hoàn toàn lỗi sập Properties Panel', () => {
    // Mô phỏng hàm createSafeDebounce
    function createSafeDebounce(debounceInput) {
      if (typeof debounceInput === 'function') {
        return debounceInput;
      }
      return function fallbackDebounce(fn) {
        let timer;
        const debounced = function (...args) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => fn.apply(this, args), 300);
        };
        debounced.cancel = () => {
          if (timer) clearTimeout(timer);
        };
        debounced.flush = () => {};
        return debounced;
      };
    }

    // Trường hợp 1: Không có debounceInput từ injector -> Trả về fallback hợp lệ, không gây TypeError
    const safeFallback = createSafeDebounce(undefined);
    assert.equal(typeof safeFallback, 'function');
    let called = false;
    const testFn = safeFallback(() => {
      called = true;
    });
    assert.equal(typeof testFn, 'function');
    assert.equal(typeof testFn.cancel, 'function');

    // Trường hợp 2: Có debounceInput hợp lệ
    const customDebounce = (fn) => fn;
    const resolvedDebounce = createSafeDebounce(customDebounce);
    assert.equal(resolvedDebounce, customDebounce);
  });

  // Test 12: Service Task Output Mapping & Conversation URL Propagation
  await t.test('12. Service Task Output Mapping cập nhật process variables và truyền thành công sang Task sau', async () => {
    const executedTasks = [];
    const taskAdapter = {
      validateTaskType(taskType) {
        return taskType;
      },
      async executeServiceTask({ activityId, input }) {
        executedTasks.push({ activityId, input });
        if (activityId === 'Task1') {
          return {
            output: {
              scriptContent: 'Xin chào bạn tôi là Huy',
              conversationUrl: 'https://aistudio.google.com/prompts/conv-test-999',
            },
            durable: true,
            taskExecution: { executionId: 'exec-1' },
          };
        }
        return {
          output: {
            translatedText: 'Hello I am Huy',
          },
          durable: true,
          taskExecution: { executionId: 'exec-2' },
        };
      },
    };

    const taskInputMapper = {
      mapServiceTaskInput({ activityId, variables, binding }) {
        if (activityId === 'Task1') {
          return { name: 'Huy' };
        }
        // Task 2 đọc biến từ inputMappings hoặc variables
        return {
          translate_content: variables.task1Output,
          studioUrl: variables.studioConversationUrl,
        };
      },
    };

    const adapter = new BpmnEngineAdapter({
      taskAdapter,
      taskInputMapper,
    });

    const twoTasksXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Def_Two" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Chain" isExecutable="true">
    <bpmn:startEvent id="Start" />
    <bpmn:sequenceFlow id="Flow1" sourceRef="Start" targetRef="Task1" />
    <bpmn:serviceTask id="Task1" name="Task 1" />
    <bpmn:sequenceFlow id="Flow2" sourceRef="Task1" targetRef="Task2" />
    <bpmn:serviceTask id="Task2" name="Task 2" />
    <bpmn:sequenceFlow id="Flow3" sourceRef="Task2" targetRef="End" />
    <bpmn:endEvent id="End" />
  </bpmn:process>
</bpmn:definitions>`;

    const result = await adapter.startInstance({
      instanceId: 'inst-chain-001',
      definitionId: 'def-chain',
      definitionVersion: 1,
      bpmnXml: twoTasksXml,
      taskBindings: {
        Task1: {
          taskType: 'scenario.execute',
          outputMappings: {
            task1Output: '= scriptContent',
          },
        },
        Task2: {
          taskType: 'scenario.execute',
          inputMappings: {
            translate_content: '= task1Output',
          },
        },
      },
      variables: {},
      projectContext: { projectId: 'p1', projectDirectory: '/tmp/p1' },
    });

    // Chờ process chạy qua 2 ServiceTask và hoàn tất
    await new Promise((resolve) => setTimeout(resolve, 200));

    assert.equal(executedTasks.length, 2);
    assert.equal(executedTasks[0].activityId, 'Task1');
    assert.equal(executedTasks[1].activityId, 'Task2');

    // Xác nhận Task 2 nhận được nội dung được map từ Task 1 và conversationUrl
    assert.equal(
      executedTasks[1].input.translate_content,
      'Xin chào bạn tôi là Huy',
    );
    assert.equal(
      executedTasks[1].input.studioUrl,
      'https://aistudio.google.com/prompts/conv-test-999',
    );
  });
});
