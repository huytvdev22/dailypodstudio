'use strict';

const assert = require('node:assert');
const {
  createScenarioSnapshot,
  createStartFormModel,
  inferScenarioVariables,
} = require('../../electron/bpmn-definition-service.cjs');
const {
  WorkflowPilotTaskMapper,
} = require('../../electron/workflow-pilot-task-mapper.cjs');

function createMapper() {
  return new WorkflowPilotTaskMapper({
    projectFileService: {},
    logger: {
      info() {},
      warn() {},
      error() {},
    },
  });
}

function testReadsAllDeclaredVariableTypes() {
  const variables = inferScenarioVariables({
    variableDefinitions: {
      title: {
        label: 'Episode title',
        type: 'text',
        required: true,
      },
      brief: {
        type: 'textarea',
        required: false,
      },
      duration: {
        type: 'number',
        defaultValue: 15,
        validation: {
          min: 1,
          max: 60,
        },
      },
      language: {
        type: 'select',
        options: ['vi', 'en'],
      },
      speakers: {
        type: 'list',
      },
      sourceFile: {
        type: 'file-reference',
      },
    },
  });

  assert.deepStrictEqual(
    variables.map((variable) => variable.type),
    [
      'text',
      'textarea',
      'number',
      'select',
      'list',
      'file-reference',
    ],
  );
  assert.strictEqual(
    variables[0].label,
    'Episode title',
  );
  assert.deepStrictEqual(
    variables[2].validation,
    {
      min: 1,
      max: 60,
    },
  );
}

function testBuildsGroupsWithoutMergingDuplicateNames() {
  const firstScenario = createScenarioSnapshot({
    id: 'scenario-one',
    title: 'Scenario One',
    prompt: '${topic}',
    variableDefinitions: {
      topic: {
        label: 'First topic',
        type: 'text',
      },
    },
  });
  const secondScenario = createScenarioSnapshot({
    id: 'scenario-two',
    title: 'Scenario Two',
    prompt: '${topic}',
    variableDefinitions: {
      topic: {
        label: 'Second topic',
        type: 'textarea',
      },
    },
  });
  const startForm = createStartFormModel({
    serviceTasks: [
      {
        activityId: 'Task_First',
        name: 'First task',
        taskType: 'scenario.execute',
      },
      {
        activityId: 'Task_Second',
        name: 'Second task',
        taskType: 'scenario.execute',
      },
    ],
    taskBindings: {
      Task_First: {
        taskType: 'scenario.execute',
        scenarioId: 'scenario-one',
        scenarioSnapshot: firstScenario,
        inputMappings: {},
      },
      Task_Second: {
        taskType: 'scenario.execute',
        scenarioId: 'scenario-two',
        scenarioSnapshot: secondScenario,
        inputMappings: {},
      },
    },
  });

  assert.strictEqual(startForm.groups.length, 2);
  assert.deepStrictEqual(
    startForm.groups.map((group) => group.order),
    [0, 1],
  );
  assert.deepStrictEqual(
    startForm.groups.map(
      (group) => group.fields[0].id,
    ),
    [
      'Task_First:topic',
      'Task_Second:topic',
    ],
  );
  assert.deepStrictEqual(
    startForm.groups.map(
      (group) => group.fields[0].label,
    ),
    ['First topic', 'Second topic'],
  );
}

function testClassifiesVariableSources() {
  const snapshot = createScenarioSnapshot({
    id: 'source-scenario',
    title: 'Source Scenario',
    prompt: '${topic} ${previousText} ${tone}',
    variableDefinitions: {
      topic: {
        source: 'user-input',
      },
      previousText: {
        source: 'previous-task-output',
      },
      tone: {
        source: 'static',
      },
      optionalBranch: {
        source: 'user-input',
        branchRequired: true,
      },
    },
  });
  const startForm = createStartFormModel({
    serviceTasks: [
      {
        activityId: 'Task_Source',
        name: 'Source task',
        taskType: 'scenario.execute',
      },
    ],
    taskBindings: {
      Task_Source: {
        taskType: 'scenario.execute',
        scenarioId: snapshot.id,
        scenarioSnapshot: snapshot,
        inputMappings: {
          previousText: {
            source: 'previous-task-output',
            path: 'Task_Previous.text',
          },
          tone: {
            source: 'static',
            value: 'friendly',
          },
        },
      },
    },
  });
  const fields = Object.fromEntries(
    startForm.groups[0].fields.map((field) => [
      field.name,
      field,
    ]),
  );

  assert.strictEqual(
    fields.topic.collectAtStart,
    true,
  );
  assert.strictEqual(
    fields.previousText.source,
    'previous-task-output',
  );
  assert.strictEqual(
    fields.previousText.collectAtStart,
    false,
  );
  assert.strictEqual(
    fields.tone.source,
    'static-configuration',
  );
  assert.strictEqual(
    fields.tone.collectAtStart,
    false,
  );
  assert.strictEqual(
    fields.optionalBranch.collectAtStart,
    false,
  );

  // Kiểm tra mapping dạng string chuẩn Camunda: "= expression" và static string
  const camundaStartForm = createStartFormModel({
    serviceTasks: [
      {
        activityId: 'Task_Camunda',
        name: 'Camunda Task',
        taskType: 'scenario.execute',
      },
    ],
    taskBindings: {
      Task_Camunda: {
        taskType: 'scenario.execute',
        scenarioId: snapshot.id,
        scenarioSnapshot: snapshot,
        inputMappings: {
          previousText: '= generatedScript',
          tone: 'chuyên nghiệp',
        },
      },
    },
  });
  const camundaFields = Object.fromEntries(
    camundaStartForm.groups[0].fields.map((field) => [
      field.name,
      field,
    ]),
  );

  assert.strictEqual(
    camundaFields.topic.collectAtStart,
    true,
  );
  assert.strictEqual(
    camundaFields.previousText.source,
    'previous-task-output',
  );
  assert.strictEqual(
    camundaFields.previousText.collectAtStart,
    false,
  );
  assert.strictEqual(
    camundaFields.tone.source,
    'static-configuration',
  );
  assert.strictEqual(
    camundaFields.tone.collectAtStart,
    false,
  );
}

function testMapperPassesActivityScopedValues() {
  const mapper = createMapper();
  const scenario = createScenarioSnapshot({
    id: 'mapped-scenario',
    title: 'Mapped Scenario',
    prompt: '${topic} ${previousText} ${tone}',
    variableDefinitions: {
      topic: {
        type: 'text',
      },
      previousText: {
        source: 'previous-task-output',
      },
      tone: {
        source: 'static',
      },
    },
  });
  const input = mapper.mapDefinitionTaskInput({
    activityId: 'Task_Mapped',
    binding: {
      taskType: 'scenario.execute',
      scenarioId: scenario.id,
      scenarioSnapshot: scenario,
      inputMappings: {
        previousText: {
          source: 'previous-task-output',
          path: 'Task_Previous.text',
        },
        tone: {
          source: 'static',
          value: 'friendly',
        },
      },
    },
    variables: {
      startFormValues: {
        Task_Mapped: {
          topic: 'Banking technology',
        },
        Task_Other: {
          topic: 'Must not be merged',
        },
      },
    },
    output: {},
    taskOutputs: {
      Task_Previous: {
        text: 'Previous result',
      },
    },
    projectContext: {
      projectId: 'project-1',
      projectDirectory: '/tmp/project-1',
    },
  });

  assert.deepStrictEqual(input.values, {
    topic: 'Banking technology',
    previousText: 'Previous result',
    tone: 'friendly',
  });
}

function assertMappingError(
  action,
  expectedCode,
  expectedDetails = {},
) {
  assert.throws(action, (error) => {
    assert.strictEqual(error.code, expectedCode);

    for (const [key, value] of Object.entries(
      expectedDetails,
    )) {
      assert.deepStrictEqual(
        error.details?.[key],
        value,
      );
    }

    return true;
  });
}

function testRejectsMissingRequiredTaskInput() {
  const mapper = createMapper();
  const scenario = createScenarioSnapshot({
    id: 'missing-input-scenario',
    title: 'Missing Input Scenario',
    prompt: '${topic}',
    variableDefinitions: {
      topic: {
        label: 'Topic',
        type: 'text',
        required: true,
      },
    },
  });

  assertMappingError(
    () =>
      mapper.mapDefinitionTaskInput({
        activityId: 'Task_Missing',
        binding: {
          taskType: 'scenario.execute',
          scenarioId: scenario.id,
          scenarioSnapshot: scenario,
          inputMappings: {},
        },
        variables: {
          startFormValues: {
            Task_Missing: {},
          },
        },
        output: {},
        taskOutputs: {},
        projectContext: {
          projectId: 'project-missing',
          projectDirectory:
            '/tmp/project-missing',
        },
      }),
    'INVALID_WORKFLOW_TASK_INPUT',
    {
      activityId: 'Task_Missing',
      field: 'topic',
    },
  );
}

function testRejectsUnresolvedPreviousTaskMapping() {
  const mapper = createMapper();
  const scenario = createScenarioSnapshot({
    id: 'invalid-mapping-scenario',
    title: 'Invalid Mapping Scenario',
    prompt: '${previousText}',
    variableDefinitions: {
      previousText: {
        required: true,
        source: 'previous-task-output',
      },
    },
  });

  assertMappingError(
    () =>
      mapper.mapDefinitionTaskInput({
        activityId: 'Task_Second',
        binding: {
          taskType: 'scenario.execute',
          scenarioId: scenario.id,
          scenarioSnapshot: scenario,
          inputMappings: {
            previousText: {
              source:
                'previous-task-output',
              path:
                'Task_First.missingProperty',
            },
          },
        },
        variables: {},
        output: {},
        taskOutputs: {
          Task_First: {
            text: 'Available output',
          },
        },
        projectContext: {
          projectId: 'project-invalid-map',
          projectDirectory:
            '/tmp/project-invalid-map',
        },
      }),
    'WORKFLOW_TASK_MAPPING_NOT_RESOLVED',
    {
      activityId: 'Task_Second',
      field: 'previousText',
      source: 'previous-task-output',
      path: 'Task_First.missingProperty',
    },
  );
}

function testRejectsUnsupportedBranchRuntimeInput() {
  const mapper = createMapper();
  const scenario = createScenarioSnapshot({
    id: 'branch-scenario',
    title: 'Branch Scenario',
    prompt: '${branchInstruction}',
    variableDefinitions: {
      branchInstruction: {
        label: 'Branch instruction',
        required: true,
        source: 'user-input',
        branchRequired: true,
      },
    },
  });

  assertMappingError(
    () =>
      mapper.mapDefinitionTaskInput({
        activityId: 'Task_Branch',
        binding: {
          taskType: 'scenario.execute',
          scenarioId: scenario.id,
          scenarioSnapshot: scenario,
          inputMappings: {},
        },
        variables: {
          startFormValues: {},
        },
        output: {},
        taskOutputs: {},
        projectContext: {
          projectId: 'project-branch',
          projectDirectory:
            '/tmp/project-branch',
        },
      }),
    'WORKFLOW_RUNTIME_INPUT_REQUIRED',
    {
      activityId: 'Task_Branch',
      scenarioId: 'branch-scenario',
      requiredFields: [
        {
          name: 'branchInstruction',
          label: 'Branch instruction',
          description: '',
          type: 'text',
          required: true,
          options: [],
          defaultValue: null,
          validation: {},
        },
      ],
      phase: '5.3.1',
      waitContract: {
        type: 'dynamic-task-input-required',
        status: 'waiting',
        resumable: true,
      },
    },
  );
}

function testMapsTwoSequentialScenarioTasks() {
  const mapper = createMapper();
  const firstScenario = createScenarioSnapshot({
    id: 'sequential-first',
    title: 'Sequential First',
    prompt: '${topic}',
    variableDefinitions: {
      topic: {
        required: true,
        source: 'user-input',
      },
    },
  });
  const secondScenario = createScenarioSnapshot({
    id: 'sequential-second',
    title: 'Sequential Second',
    prompt: '${sourceText} ${format}',
    variableDefinitions: {
      sourceText: {
        required: true,
        source: 'previous-task-output',
      },
      format: {
        required: true,
        source: 'static',
      },
    },
  });
  const variables = {
    startFormValues: {
      Task_First: {
        topic: 'Digital banking',
      },
    },
  };
  const firstInput =
    mapper.mapDefinitionTaskInput({
      activityId: 'Task_First',
      binding: {
        taskType: 'scenario.execute',
        scenarioId: firstScenario.id,
        scenarioSnapshot: firstScenario,
        inputMappings: {},
      },
      variables,
      output: {},
      taskOutputs: {},
      projectContext: {
        projectId: 'project-sequential',
        projectDirectory:
          '/tmp/project-sequential',
      },
    });

  assert.deepStrictEqual(firstInput.values, {
    topic: 'Digital banking',
  });

  const firstTaskOutput = {
    text: 'Generated first scenario output',
    runId: 'run-first',
  };
  const secondInput =
    mapper.mapDefinitionTaskInput({
      activityId: 'Task_Second',
      binding: {
        taskType: 'scenario.execute',
        scenarioId: secondScenario.id,
        scenarioSnapshot: secondScenario,
        inputMappings: {
          sourceText: {
            source:
              'previous-task-output',
            path: 'Task_First.text',
          },
          format: {
            source: 'static',
            value: 'summary',
          },
        },
      },
      variables,
      output: {
        taskOutputs: {
          Task_First: firstTaskOutput,
        },
      },
      taskOutputs: {
        Task_First: firstTaskOutput,
      },
      projectContext: {
        projectId: 'project-sequential',
        projectDirectory:
          '/tmp/project-sequential',
      },
    });

  assert.deepStrictEqual(secondInput.values, {
    sourceText:
      'Generated first scenario output',
    format: 'summary',
  });
  assert.strictEqual(
    secondInput.values.topic,
    undefined,
    'User Input của task đầu không được trộn sang task thứ hai.',
  );
}

async function testMapsTwoSequentialScenarioTasksWithFeelExpressionsAndConversationInheritance() {
  const mapper = createMapper();
  const scenarioTranslate = createScenarioSnapshot({
    id: 'test-translate',
    title: 'test-translate',
    prompt:
      'dịch nội dung sang: ${target_language}\nnội dung:\n${translate_content}',
    variableDefinitions: {
      target_language: { required: true },
      translate_content: { required: true },
    },
  });

  const task1Output = {
    scriptContent: 'Xin chào bạn tôi là Huy',
    scriptPath: '/path/to/script.md',
    conversationUrl:
      'https://aistudio.google.com/prompts/chat-conversation-123',
    studioUrl:
      'https://aistudio.google.com/prompts/chat-conversation-123',
  };

  // 1. Biến quy trình sau khi Task 1 hoàn thành và áp dụng outputMappings
  const variables = {
    startFormValues: {
      Activity_0dwaucq: {
        target_language: 'english',
      },
    },
    task1Output: 'Xin chào bạn tôi là Huy',
    __lastConversationUrl:
      'https://aistudio.google.com/prompts/chat-conversation-123',
  };

  const taskOutputs = {
    Activity_0bydawg: task1Output,
  };

  // 2. Task 2 map qua "= task1Output"
  const task2Input = mapper.mapDefinitionTaskInput({
    activityId: 'Activity_0dwaucq',
    binding: {
      taskType: 'scenario.execute',
      scenarioId: scenarioTranslate.id,
      scenarioSnapshot: scenarioTranslate,
      inputMappings: {
        translate_content: '= task1Output',
      },
    },
    variables,
    output: { taskOutputs },
    taskOutputs,
    projectContext: {
      projectId: 'project-chat-chain',
      projectDirectory: '/tmp/project-chat-chain',
    },
  });

  assert.strictEqual(
    task2Input.values.translate_content,
    'Xin chào bạn tôi là Huy',
    'Task 2 phải resolve được translate_content từ = task1Output',
  );
  assert.strictEqual(
    task2Input.values.target_language,
    'english',
    'Task 2 phải giữ nguyên giá trị target_language từ startFormValues',
  );
  assert.strictEqual(
    task2Input.studioUrl,
    'https://aistudio.google.com/prompts/chat-conversation-123',
    'Task 2 phải tự động kế thừa studioUrl từ Task 1 để gửi tiếp vào cùng cuộc trò chuyện',
  );

  // 3. Task 2 map trực tiếp qua "= scriptContent" từ taskOutput gần nhất
  const directInput = mapper.mapDefinitionTaskInput({
    activityId: 'Activity_0dwaucq',
    binding: {
      taskType: 'scenario.execute',
      scenarioId: scenarioTranslate.id,
      scenarioSnapshot: scenarioTranslate,
      inputMappings: {
        translate_content: '= scriptContent',
      },
    },
    variables: {
      startFormValues: {
        Activity_0dwaucq: { target_language: 'english' },
      },
    },
    output: { taskOutputs },
    taskOutputs,
    projectContext: {
      projectId: 'project-chat-chain',
      projectDirectory: '/tmp/project-chat-chain',
    },
  });

  assert.strictEqual(
    directInput.values.translate_content,
    'Xin chào bạn tôi là Huy',
    'Hỗ trợ resolve trực tiếp tên thuộc tính output của task trước (= scriptContent)',
  );
  assert.strictEqual(
    directInput.studioUrl,
    'https://aistudio.google.com/prompts/chat-conversation-123',
  );
}

async function run() {
  const tests = [
    testReadsAllDeclaredVariableTypes,
    testBuildsGroupsWithoutMergingDuplicateNames,
    testClassifiesVariableSources,
    testMapperPassesActivityScopedValues,
    testRejectsMissingRequiredTaskInput,
    testRejectsUnresolvedPreviousTaskMapping,
    testRejectsUnsupportedBranchRuntimeInput,
    testMapsTwoSequentialScenarioTasks,
    testMapsTwoSequentialScenarioTasksWithFeelExpressionsAndConversationInheritance,
  ];

  for (const test of tests) {
    await test();
    console.log(`PASS ${test.name}`);
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
