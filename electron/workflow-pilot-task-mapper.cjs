'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  WorkflowEnginePortError,
} = require('./workflow-engine-port.cjs');

const PILOT_ACTIVITY_IDS = Object.freeze({
  GENERATE_SCRIPT: 'GenerateScript',
  REVIEW_SCRIPT: 'ReviewScript',
  PROVIDE_FEEDBACK: 'ProvideFeedback',
  GENERATE_TTS_SCRIPT: 'GenerateTtsScript',
  SPLIT_SCRIPT: 'SplitScript',
  SPLIT_TTS_SCRIPT: 'SplitTtsScript',
});

const PILOT_TASK_TYPES = Object.freeze({
  GENERATE_SCRIPT: 'scenario.execute',
  GENERATE_TTS_SCRIPT: 'scenario.execute',
  SPLIT_SCRIPT: 'script.split',
  SPLIT_TTS_SCRIPT: 'script.split',
});

const NEW_CHAT_URL =
  'https://aistudio.google.com/prompts/new_chat';
const HISTORY_URL_PATTERN =
  /^https:\/\/aistudio\.google\.com\/(?:u\/\d+\/)?prompts\/[a-zA-Z0-9_-]+(?:[/?#].*)?$/;

function requireObject(value, fieldName) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new WorkflowEnginePortError(
      `${fieldName} phải là object hợp lệ.`,
      {
        code: 'INVALID_WORKFLOW_PILOT_INPUT',
        details: {
          field: fieldName,
        },
      },
    );
  }

  return value;
}

function requireText(value, fieldName) {
  const normalizedValue = String(
    value || '',
  ).trim();

  if (!normalizedValue) {
    throw new WorkflowEnginePortError(
      `${fieldName} là bắt buộc.`,
      {
        code: 'INVALID_WORKFLOW_PILOT_INPUT',
        details: {
          field: fieldName,
        },
      },
    );
  }

  return normalizedValue;
}

function normalizeScenarioTemplate(scenario) {
  const source = requireObject(
    scenario,
    'scenario',
  );
  const scenarioId = requireText(
    source.id || source.scenarioId,
    'scenario.id',
  );
  const title = requireText(
    source.title || source.name,
    'scenario.title',
  );
  const questions = Array.isArray(source.questions)
    ? source.questions
        .map((question) => {
          if (typeof question === 'string') {
            return {
              text: question,
            };
          }

          if (
            question &&
            typeof question === 'object'
          ) {
            return {
              ...question,
              text: String(
                question.text ||
                  question.prompt ||
                  '',
              ),
            };
          }

          return null;
        })
        .filter(
          (question) =>
            question &&
            question.text.trim(),
        )
    : [];
  const prompt = String(
    source.prompt || '',
  ).trim();

  if (!prompt && questions.length === 0) {
    throw new WorkflowEnginePortError(
      'Scenario Template phải có prompt hoặc questions.',
      {
        code: 'INVALID_WORKFLOW_PILOT_INPUT',
        details: {
          field: 'scenario.prompt',
          scenarioId,
        },
      },
    );
  }

  return Object.freeze({
    ...source,
    id: scenarioId,
    title,
    prompt,
    questions,
  });
}

function normalizeWorkerConfiguration(configuration) {
  const source =
    configuration &&
    typeof configuration === 'object' &&
    !Array.isArray(configuration)
      ? configuration
      : {};
  const mode =
    source.mode === 'parallel'
      ? 'parallel'
      : 'sequential';
  const workerCount =
    mode === 'parallel'
      ? Math.max(
          1,
          Math.min(
            5,
            Number(source.workerCount) || 1,
          ),
        )
      : 1;

  return Object.freeze({
    mode,
    workerCount,
    startAt: Math.max(
      0,
      Number(source.startAt) || 0,
    ),
  });
}

function normalizeStudioConfiguration(configuration) {
  const source =
    configuration &&
    typeof configuration === 'object' &&
    !Array.isArray(configuration)
      ? configuration
      : {};
  const continueSession =
    source.continueSession === true;
  const historyUrl = String(
    source.historyUrl || '',
  ).trim();

  if (
    continueSession &&
    (
      !HISTORY_URL_PATTERN.test(historyUrl) ||
      historyUrl.endsWith('/new_chat')
    )
  ) {
    throw new WorkflowEnginePortError(
      'historyUrl không phải Google AI Studio conversation URL hợp lệ.',
      {
        code: 'INVALID_WORKFLOW_PILOT_INPUT',
        details: {
          field: 'studio.historyUrl',
        },
      },
    );
  }

  return Object.freeze({
    continueSession:
      continueSession &&
      HISTORY_URL_PATTERN.test(historyUrl) &&
      !historyUrl.endsWith('/new_chat'),
    historyUrl,
    studioUrl:
      continueSession && historyUrl
        ? historyUrl
        : NEW_CHAT_URL,
  });
}

function normalizeSplitOptions(options) {
  const source =
    options &&
    typeof options === 'object' &&
    !Array.isArray(options)
      ? options
      : {};

  return Object.freeze({
    ...source,
    chunkCount: Math.max(
      1,
      Number(source.chunkCount) || 1,
    ),
    overlapLines: Math.max(
      0,
      Number(source.overlapLines) || 0,
    ),
    charLimit: Math.max(
      1,
      Number(source.charLimit) || 450,
    ),
  });
}

function isPathInsideProject(
  filePath,
  projectDirectory,
) {
  const projectRoot = path.resolve(
    projectDirectory,
  );
  const resolvedFilePath = path.resolve(filePath);
  const relativePath = path.relative(
    projectRoot,
    resolvedFilePath,
  );

  return (
    relativePath !== '' &&
    !relativePath.startsWith('..') &&
    !path.isAbsolute(relativePath)
  );
}

class WorkflowPilotTaskMapper {
  constructor({
    projectFileService,
    logger = console,
  }) {
    if (!projectFileService) {
      throw new WorkflowEnginePortError(
        'WorkflowPilotTaskMapper cần ProjectFileService.',
        {
          code:
            'INVALID_WORKFLOW_PILOT_TASK_MAPPER',
        },
      );
    }

    this.projectFileService =
      projectFileService;
    this.logger = logger;
  }

  prepareStartVariables({
    scenario,
    scenarioId,
    ttsScenario,
    ttsScenarioId,
    values = {},
    worker = {},
    studio = {},
    splitOptions = {},
  }) {
    const normalizedScenario =
      normalizeScenarioTemplate({
        ...scenario,
        id:
          scenario?.id ||
          scenario?.scenarioId ||
          scenarioId,
      });
    const normalizedTtsScenario = ttsScenario
      ? normalizeScenarioTemplate({
          ...ttsScenario,
          id:
            ttsScenario?.id ||
            ttsScenario?.scenarioId ||
            ttsScenarioId,
        })
      : null;
    const normalizedValues =
      values &&
      typeof values === 'object' &&
      !Array.isArray(values)
        ? Object.fromEntries(
            Object.entries(values).map(
              ([key, value]) => [
                key,
                String(value ?? ''),
              ],
            ),
          )
        : {};

    return Object.freeze({
      reviewApproved: false,
      reviewDecision: null,
      workflowPilot: Object.freeze({
        scenario:
          normalizedScenario,
        scenarioId:
          normalizedScenario.id,
        ttsScenario:
          normalizedTtsScenario,
        ttsScenarioId:
          normalizedTtsScenario?.id ||
          ttsScenarioId ||
          'podcast-tts-transform',
        values: Object.freeze(
          normalizedValues,
        ),
        worker:
          normalizeWorkerConfiguration(worker),
        studio:
          normalizeStudioConfiguration(studio),
        splitOptions:
          normalizeSplitOptions(splitOptions),
      }),
    });
  }

  mapServiceTaskInput({
    activityId,
    variables,
    output,
    taskOutputs,
    projectContext,
    binding = null,
  }) {
    const resolvedTaskOutputs = {
      ...(
        output?.taskOutputs &&
        typeof output.taskOutputs === 'object' &&
        !Array.isArray(output.taskOutputs)
          ? output.taskOutputs
          : {}
      ),
      ...(
        taskOutputs &&
        typeof taskOutputs === 'object' &&
        !Array.isArray(taskOutputs)
          ? taskOutputs
          : {}
      ),
    };

    if (
      binding &&
      typeof binding === 'object' &&
      (
        binding.scenarioSnapshot ||
        binding.inputMappings ||
        binding.outputMappings ||
        binding.executionSettings
      )
    ) {
      return this.mapDefinitionTaskInput({
        activityId,
        binding,
        variables,
        output,
        taskOutputs: resolvedTaskOutputs,
        projectContext,
      });
    }

    const workflowPilot =
      requireObject(
        variables?.workflowPilot,
        'workflowPilot',
      );

    switch (activityId) {
      case PILOT_ACTIVITY_IDS.GENERATE_SCRIPT:
        return this.mapGenerateScriptInput({
          workflowPilot,
          variables,
          output,
          taskOutputs: resolvedTaskOutputs,
        });
      case PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT:
        return this.mapGenerateTtsScriptInput({
          workflowPilot,
          variables,
          taskOutputs: resolvedTaskOutputs,
          projectContext,
        });
      case PILOT_ACTIVITY_IDS.SPLIT_TTS_SCRIPT:
        return this.mapSplitScriptInput({
          workflowPilot,
          taskOutputs: resolvedTaskOutputs,
          projectContext,
          sourceActivityId: PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT,
        });
      case PILOT_ACTIVITY_IDS.SPLIT_SCRIPT:
        return this.mapSplitScriptInput({
          workflowPilot,
          taskOutputs: resolvedTaskOutputs,
          projectContext,
          sourceActivityId: resolvedTaskOutputs[
            PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT
          ]
            ? PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT
            : PILOT_ACTIVITY_IDS.GENERATE_SCRIPT,
        });
      default:
        throw new WorkflowEnginePortError(
          `Workflow Pilot không hỗ trợ activity "${activityId}".`,
          {
            code:
              'UNSUPPORTED_WORKFLOW_PILOT_ACTIVITY',
            details: {
              activityId,
            },
          },
        );
    }
  }

  mapDefinitionTaskInput({
    activityId,
    binding,
    variables,
    output,
    taskOutputs,
    projectContext,
  }) {
    const workflowVariables =
      variables &&
      typeof variables === 'object' &&
      !Array.isArray(variables)
        ? variables
        : {};
    const inputMappings =
      binding.inputMappings &&
      typeof binding.inputMappings === 'object' &&
      !Array.isArray(binding.inputMappings)
        ? binding.inputMappings
        : {};
    const explicitlyMappedValues = Object.fromEntries(
      Object.entries(inputMappings).map(
        ([scenarioVariable, mapping]) => [
          scenarioVariable,
          this.resolveDefinitionMapping({
            mapping,
            variables: workflowVariables,
            output,
            taskOutputs,
          }),
        ],
      ),
    );

    if (binding.taskType === 'scenario.execute') {
      const scenario =
        normalizeScenarioTemplate(
          binding.scenarioSnapshot,
        );
      const activityStartValues =
        workflowVariables.startFormValues?.[
          activityId
        ] &&
        typeof workflowVariables
          .startFormValues[activityId] ===
          'object' &&
        !Array.isArray(
          workflowVariables
            .startFormValues[activityId],
        )
          ? workflowVariables
              .startFormValues[activityId]
          : {};
      const mappedValues = {
        ...activityStartValues,
        ...explicitlyMappedValues,
      };

      if (
        !mappedValues.feedback &&
        (workflowVariables.feedback ||
          workflowVariables.userTasks?.ProvideFeedback?.feedback ||
          workflowVariables.userTasks?.ProvideFeedback?.manualTaskNote ||
          workflowVariables.ProvideFeedback?.feedback ||
          workflowVariables.ProvideFeedback?.manualTaskNote ||
          workflowVariables.manualTaskNote ||
          workflowVariables.rejectionFeedback)
      ) {
        mappedValues.feedback = String(
          workflowVariables.feedback ||
            workflowVariables.userTasks?.ProvideFeedback?.feedback ||
            workflowVariables.userTasks?.ProvideFeedback?.manualTaskNote ||
            workflowVariables.ProvideFeedback?.feedback ||
            workflowVariables.ProvideFeedback?.manualTaskNote ||
            workflowVariables.manualTaskNote ||
            workflowVariables.rejectionFeedback,
        );
      }

      if (
        (activityId === PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT ||
          binding.scenarioId === 'podcast-tts-transform' ||
          !mappedValues.approved_script) &&
        taskOutputs?.[PILOT_ACTIVITY_IDS.GENERATE_SCRIPT]
      ) {
        const approvedOutput =
          taskOutputs[PILOT_ACTIVITY_IDS.GENERATE_SCRIPT];
        const artifact = this.resolveScriptArtifact({
          generateOutput: approvedOutput,
          projectContext,
        });
        const text = fs.readFileSync(artifact.filePath, 'utf8');
        if (!mappedValues.approved_script) {
          mappedValues.approved_script = text;
        }
        if (!mappedValues.script) {
          mappedValues.script = text;
        }

        const conversationUrl =
          approvedOutput.conversationUrl ||
          approvedOutput.manifest?.studioUrl ||
          approvedOutput.manifest?.historyUrl ||
          approvedOutput.studioUrl ||
          null;
        if (
          conversationUrl &&
          HISTORY_URL_PATTERN.test(conversationUrl) &&
          !conversationUrl.endsWith('/new_chat')
        ) {
          if (!binding.executionSettings) {
            binding.executionSettings = {};
          }
          binding.executionSettings.studioUrl = conversationUrl;
        }
      }

      this.validateScenarioTaskValues({
        activityId,
        scenario,
        inputMappings,
        values: mappedValues,
      });
      const executionSettings =
        binding.executionSettings &&
        typeof binding.executionSettings ===
          'object' &&
        !Array.isArray(binding.executionSettings)
          ? binding.executionSettings
          : {};

      const continueChatSession =
        binding.continueChatSession !== false &&
        binding.continueChatSession !== 'false';

      let effectiveStudioUrl = continueChatSession
        ? executionSettings.studioUrl || null
        : null;
      if (continueChatSession && !effectiveStudioUrl) {
        // Tự động kế thừa conversationUrl từ task trước trong cùng workflow instance
        const outputsList = Object.values(taskOutputs || {});
        for (let i = outputsList.length - 1; i >= 0; i -= 1) {
          const out = outputsList[i];
          const candidateUrl =
            out?.conversationUrl ||
            out?.studioUrl ||
            out?.manifest?.studioUrl ||
            out?.manifest?.historyUrl ||
            null;
          if (
            candidateUrl &&
            HISTORY_URL_PATTERN.test(candidateUrl) &&
            !candidateUrl.endsWith('/new_chat')
          ) {
            effectiveStudioUrl = candidateUrl;
            break;
          }
        }

        // Nếu chưa có trong taskOutputs, tìm trong process variables hoặc projectContext
        if (!effectiveStudioUrl) {
          const varUrl =
            workflowVariables.studioConversationUrl ||
            workflowVariables.__lastConversationUrl ||
            projectContext?.studioConversationUrl ||
            null;
          if (
            varUrl &&
            HISTORY_URL_PATTERN.test(varUrl) &&
            !varUrl.endsWith('/new_chat')
          ) {
            effectiveStudioUrl = varUrl;
          }
        }
      }

      return {
        scenario,
        scenarioId:
          binding.scenarioId || scenario.id,
        values: mappedValues,
        startAt: Math.max(
          0,
          Number(binding.startAt) || 0,
        ),
        mode:
          binding.executionMode || 'sequential',
        workerCount: Math.max(
          1,
          Number(
            executionSettings.workerCount,
          ) || 1,
        ),
        continueChatSession,
        studioUrl: effectiveStudioUrl,
      };
    }

    if (binding.taskType === 'script.split') {
      const sourceActivityId =
        activityId === PILOT_ACTIVITY_IDS.SPLIT_TTS_SCRIPT
          ? PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT
          : taskOutputs?.[PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT]
            ? PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT
            : PILOT_ACTIVITY_IDS.GENERATE_SCRIPT;

      return this.mapSplitScriptInput({
        workflowPilot: workflowVariables.workflowPilot,
        taskOutputs,
        projectContext,
        sourceActivityId,
        binding,
      });
    }

    return {
      ...(binding.input &&
      typeof binding.input === 'object' &&
      !Array.isArray(binding.input)
        ? binding.input
        : {}),
      ...explicitlyMappedValues,
      workflowVariables: {
        ...workflowVariables,
      },
      workflowOutput: {
        ...(output &&
        typeof output === 'object' &&
        !Array.isArray(output)
          ? output
          : {}),
      },
      taskOutputs: {
        ...taskOutputs,
      },
      projectContext,
      activityId,
    };
  }

  validateScenarioTaskValues({
    activityId,
    scenario,
    inputMappings,
    values,
  }) {
    const declarations = Array.isArray(
      scenario?.variables,
    )
      ? scenario.variables
      : [];
    const missingBranchFields = declarations
      .filter((declaration) => {
        if (
          declaration?.branchRequired !== true ||
          declaration?.required === false ||
          declaration?.name === 'feedback'
        ) {
          return false;
        }

        const value =
          values[String(declaration?.name || '').trim()];
        return (
          value === null ||
          value === undefined ||
          (typeof value === 'string' &&
            !value.trim()) ||
          (Array.isArray(value) &&
            value.length === 0)
        );
      })
      .map((declaration) => ({
        name: String(
          declaration?.name || '',
        ).trim(),
        label: String(
          declaration?.label ||
            declaration?.title ||
            declaration?.name ||
            '',
        ).trim(),
        description: String(
          declaration?.description || '',
        ).trim(),
        type: String(
          declaration?.type || 'text',
        ).trim(),
        required: true,
        options: Array.isArray(
          declaration?.options,
        )
          ? declaration.options
          : [],
        defaultValue:
          declaration?.defaultValue ?? null,
        validation:
          declaration?.validation &&
          typeof declaration.validation ===
            'object' &&
          !Array.isArray(
            declaration.validation,
          )
            ? declaration.validation
            : {},
      }))
      .filter((field) => field.name);

    if (missingBranchFields.length > 0) {
      throw new WorkflowEnginePortError(
        `Service Task "${activityId}" đang chờ ${missingBranchFields.length} runtime input bắt buộc.`,
        {
          code:
            'WORKFLOW_RUNTIME_INPUT_REQUIRED',
          details: {
            activityId,
            scenarioId: scenario.id,
            requiredFields:
              missingBranchFields,
            phase: '5.3.1',
            waitContract: {
              type:
                'dynamic-task-input-required',
              status: 'waiting',
              resumable: true,
            },
          },
        },
      );
    }

    for (const declaration of declarations) {
      const name = String(
        declaration?.name || '',
      ).trim();
      if (!name) continue;

      const value = values[name];
      const empty =
        value === null ||
        value === undefined ||
        (typeof value === 'string' &&
          !value.trim()) ||
        (Array.isArray(value) &&
          value.length === 0);

      if (!empty || declaration.required === false) {
        continue;
      }

      if (name === 'feedback') {
        continue;
      }

      const mapping = inputMappings[name];
      const mappingSource = String(
        mapping?.source || '',
      ).trim();

      if (
        mappingSource ===
          'previous-task-output' ||
        mappingSource === 'workflow-output'
      ) {
        throw new WorkflowEnginePortError(
          `Không resolve được mapping "${name}" của Service Task "${activityId}" từ ${mappingSource}.`,
          {
            code:
              'WORKFLOW_TASK_MAPPING_NOT_RESOLVED',
            details: {
              activityId,
              scenarioId: scenario.id,
              field: name,
              source: mappingSource,
              path:
                mapping?.path ||
                mapping?.variable ||
                null,
            },
          },
        );
      }

      throw new WorkflowEnginePortError(
        `Service Task "${activityId}" thiếu input bắt buộc "${name}".`,
        {
          code: 'INVALID_WORKFLOW_TASK_INPUT',
          details: {
            activityId,
            scenarioId: scenario.id,
            field: name,
            source:
              mappingSource ||
              declaration.source ||
              'user-input',
          },
        },
      );
    }
  }

  resolveDefinitionMapping({
    mapping,
    variables = {},
    output = {},
    taskOutputs = {},
  }) {
    if (
      mapping === null ||
      mapping === undefined
    ) {
      return mapping;
    }

    // Hỗ trợ dạng FEEL expression kiểu Camunda Modeler: ví dụ "= topic" hoặc "= Task_1.scriptPath"
    if (typeof mapping === 'string') {
      const trimmed = mapping.trim();
      if (!trimmed) return trimmed;

      if (trimmed.startsWith('=')) {
        const expression = trimmed.substring(1).trim();
        if (!expression) return undefined;

        // 1. Tìm trong variables
        const varValue = expression
          .split('.')
          .filter(Boolean)
          .reduce(
            (current, segment) =>
              current && typeof current === 'object'
                ? current[segment]
                : undefined,
            variables,
          );
        if (varValue !== undefined) return varValue;

        // 2. Tìm trong taskOutputs
        const taskOutputValue = expression
          .split('.')
          .filter(Boolean)
          .reduce(
            (current, segment) =>
              current && typeof current === 'object'
                ? current[segment]
                : undefined,
            taskOutputs,
          );
        if (taskOutputValue !== undefined) return taskOutputValue;

        // 3. Tìm trong output
        const outputValue = expression
          .split('.')
          .filter(Boolean)
          .reduce(
            (current, segment) =>
              current && typeof current === 'object'
                ? current[segment]
                : undefined,
            output,
          );
        if (outputValue !== undefined) return outputValue;

        // 4. Tìm trong taskOutputs của task gần nhất (hỗ trợ viết trực tiếp = scriptContent)
        const outputsList = Object.values(taskOutputs || {});
        for (let i = outputsList.length - 1; i >= 0; i -= 1) {
          const latestTaskOutput = outputsList[i];
          if (latestTaskOutput && typeof latestTaskOutput === 'object') {
            const val = expression
              .split('.')
              .filter(Boolean)
              .reduce(
                (current, segment) =>
                  current && typeof current === 'object'
                    ? current[segment]
                    : undefined,
                latestTaskOutput,
              );
            if (val !== undefined) return val;
          }
        }

        return undefined;
      }

      // Nếu không bắt đầu bằng '=', kiểm tra xem có phải tên biến quy trình không
      if (
        variables &&
        typeof variables === 'object' &&
        Object.prototype.hasOwnProperty.call(variables, trimmed)
      ) {
        return variables[trimmed];
      }

      return trimmed;
    }

    if (
      typeof mapping !== 'object' ||
      Array.isArray(mapping)
    ) {
      return mapping;
    }

    const source = String(
      mapping.source || '',
    ).trim();
    const pathExpression = String(
      mapping.path || mapping.variable || '',
    ).trim();

    if (source === 'static') {
      return mapping.value;
    }

    const sourceValue =
      source === 'previous-task-output'
        ? taskOutputs
        : source === 'workflow-output'
          ? output
          : variables;

    if (!pathExpression) {
      return sourceValue;
    }

    return pathExpression
      .split('.')
      .filter(Boolean)
      .reduce(
        (current, segment) =>
          current &&
          typeof current === 'object'
            ? current[segment]
            : undefined,
        sourceValue,
      );
  }

  mapGenerateScriptInput({
    workflowPilot,
    variables = {},
    output = {},
    taskOutputs = {},
  }) {
    const scenario =
      normalizeScenarioTemplate(
        workflowPilot.scenario,
      );
    const worker =
      normalizeWorkerConfiguration(
        workflowPilot.worker,
      );
    const studio =
      normalizeStudioConfiguration(
        workflowPilot.studio,
      );

    const feedback =
      variables.feedback ||
      variables.userTasks?.ProvideFeedback?.feedback ||
      variables.userTasks?.ProvideFeedback?.manualTaskNote ||
      variables.userTasks?.ReviewScript?.manualTaskNote ||
      variables.ProvideFeedback?.feedback ||
      variables.ProvideFeedback?.manualTaskNote ||
      variables.ReviewScript?.manualTaskNote ||
      variables.manualTaskNote ||
      variables.rejectionFeedback ||
      null;

    const values = {
      ...(workflowPilot.values || {}),
    };

    if (feedback) {
      values.feedback = String(feedback);
    }

    return {
      scenario,
      scenarioId: scenario.id,
      values,
      startAt: worker.startAt,
      mode: worker.mode,
      workerCount: worker.workerCount,
      /*
       * ScenarioStudioHost vẫn là authority cuối cùng cho URL theo
       * Project settings. Giá trị này chỉ mô tả intent của pilot.
       */
      studioUrl: studio.studioUrl,
    };
  }

  mapGenerateTtsScriptInput({
    workflowPilot,
    variables = {},
    taskOutputs = {},
    projectContext,
  }) {
    const rawGenerateOutput =
      taskOutputs?.[
        PILOT_ACTIVITY_IDS.GENERATE_SCRIPT
      ];
    if (!rawGenerateOutput) {
      throw new WorkflowEnginePortError(
        'GenerateTtsScript cần script đã được Approve từ GenerateScript nhưng không tìm thấy output.',
        {
          code:
            'WORKFLOW_SCRIPT_OUTPUT_NOT_FOUND',
        },
      );
    }

    const scriptArtifact =
      this.resolveScriptArtifact({
        generateOutput: rawGenerateOutput,
        projectContext,
      });
    const approvedScriptText =
      fs.readFileSync(
        scriptArtifact.filePath,
        'utf8',
      );

    const ttsScenario =
      workflowPilot?.ttsScenario
        ? normalizeScenarioTemplate(
            workflowPilot.ttsScenario,
          )
        : normalizeScenarioTemplate({
            id:
              workflowPilot?.ttsScenarioId ||
              'podcast-tts-transform',
            title:
              'Tạo TTS Script từ kịch bản đã duyệt',
            prompt:
              'Chuyển kịch bản sau sang định dạng đối thoại hai người nói (Host 1, Host 2) sẵn sàng cho TTS: ${approved_script}',
            questions: [],
          });

    const worker =
      normalizeWorkerConfiguration(
        workflowPilot?.worker,
      );
    const studio =
      normalizeStudioConfiguration(
        workflowPilot?.studio,
      );

    const conversationUrl =
      rawGenerateOutput.conversationUrl ||
      rawGenerateOutput.manifest?.studioUrl ||
      rawGenerateOutput.manifest?.historyUrl ||
      rawGenerateOutput.studioUrl ||
      workflowPilot?.studio?.historyUrl ||
      workflowPilot?.studio?.studioUrl ||
      null;

    const normalizedConversationUrl =
      conversationUrl &&
      HISTORY_URL_PATTERN.test(conversationUrl) &&
      !conversationUrl.endsWith('/new_chat')
        ? conversationUrl
        : null;

    return {
      scenario: ttsScenario,
      scenarioId: ttsScenario.id,
      values: {
        ...(workflowPilot?.values || {}),
        approved_script: approvedScriptText,
        script: approvedScriptText,
      },
      startAt: worker.startAt,
      mode: worker.mode,
      workerCount: worker.workerCount,
      studioUrl:
        normalizedConversationUrl || studio.studioUrl,
    };
  }

  mapSplitScriptInput({
    workflowPilot,
    taskOutputs,
    projectContext,
    sourceActivityId,
  }) {
    const resolvedSourceActivityId =
      sourceActivityId ||
      (taskOutputs?.[
        PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT
      ]
        ? PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT
        : PILOT_ACTIVITY_IDS.GENERATE_SCRIPT);

    const generateOutput =
      taskOutputs?.[resolvedSourceActivityId];

    if (!generateOutput) {
      throw new WorkflowEnginePortError(
        `SplitTtsScript chỉ nhận output từ "${resolvedSourceActivityId}". Không tìm thấy script output để chia nhỏ.`,
        {
          code:
            resolvedSourceActivityId ===
            PILOT_ACTIVITY_IDS.GENERATE_TTS_SCRIPT
              ? 'WORKFLOW_TTS_SCRIPT_OUTPUT_NOT_FOUND'
              : 'WORKFLOW_SCRIPT_OUTPUT_NOT_FOUND',
          details: {
            sourceActivityId:
              resolvedSourceActivityId,
            availableOutputs: Object.keys(
              taskOutputs || {},
            ),
          },
        },
      );
    }

    const scriptArtifact =
      this.resolveScriptArtifact({
        generateOutput,
        projectContext,
      });

    return {
      scriptText:
        fs.readFileSync(
          scriptArtifact.filePath,
          'utf8',
        ),
      scriptArtifact,
      options:
        normalizeSplitOptions(
          workflowPilot?.splitOptions,
        ),
    };
  }

  resolveScriptArtifact({
    generateOutput,
    projectContext,
  }) {
    if (
      !generateOutput ||
      typeof generateOutput !== 'object'
    ) {
      throw new WorkflowEnginePortError(
        'Generate Script chưa có output để Review hoặc Split.',
        {
          code:
            'WORKFLOW_SCRIPT_OUTPUT_NOT_FOUND',
        },
      );
    }

    const projectOutputs = Array.isArray(
      generateOutput.manifest
        ?.projectOutputs,
    )
      ? generateOutput.manifest.projectOutputs
      : [];
    const outputReferences = Array.isArray(
      generateOutput.outputReferences,
    )
      ? generateOutput.outputReferences
      : [];
    const scenarioOutputs = Array.isArray(
      generateOutput.manifest?.outputs,
    )
      ? generateOutput.manifest.outputs
      : [];
    const candidates = [
      ...projectOutputs
        .slice()
        .reverse()
        .map((output) => ({
          kind: 'project-output',
          outputKey:
            output.key ||
            output.outputKey ||
            null,
          filePath:
            output.resolvedPath ||
            output.path,
          relativePath:
            output.relativePath || null,
        })),
      ...outputReferences
        .slice()
        .reverse()
        .map((output) => ({
          kind:
            output.kind ||
            'scenario-output',
          outputKey:
            output.outputKey || null,
          filePath:
            output.path ||
            output.filePath,
          relativePath:
            output.relativePath || null,
        })),
      ...scenarioOutputs
        .slice()
        .sort(
          (left, right) =>
            Number(right.sequence) -
            Number(left.sequence),
        )
        .map((output) => ({
          kind: 'scenario-output',
          outputKey: null,
          filePath: output.outputFile,
          relativePath: null,
          sequence: output.sequence,
        })),
    ].filter((candidate) =>
      String(candidate.filePath || '').trim(),
    );

    const selected = candidates.find(
      (candidate) => {
        const filePath = path.resolve(
          String(candidate.filePath),
        );

        return (
          isPathInsideProject(
            filePath,
            projectContext.projectDirectory,
          ) &&
          fs.existsSync(filePath) &&
          fs.statSync(filePath).isFile() &&
          fs.statSync(filePath).size > 0
        );
      },
    );

    if (!selected) {
      throw new WorkflowEnginePortError(
        'Không tìm thấy script artifact hợp lệ trong Project Context.',
        {
          code:
            'WORKFLOW_SCRIPT_ARTIFACT_MISSING',
          details: {
            candidateCount: candidates.length,
          },
        },
      );
    }

    const filePath = path.resolve(
      selected.filePath,
    );
    const relativePath =
      selected.relativePath ||
      path
        .relative(
          path.resolve(
            projectContext.projectDirectory,
          ),
          filePath,
        )
        .split(path.sep)
        .join('/');

    return Object.freeze({
      kind: selected.kind,
      outputKey:
        selected.outputKey || null,
      filePath,
      relativePath,
      sizeBytes: fs.statSync(filePath).size,
    });
  }

  getReviewArtifact({
    taskOutputs,
    projectContext,
  }) {
    return this.resolveScriptArtifact({
      generateOutput:
        taskOutputs?.[
          PILOT_ACTIVITY_IDS.GENERATE_SCRIPT
        ],
      projectContext,
    });
  }
}

module.exports = {
  HISTORY_URL_PATTERN,
  NEW_CHAT_URL,
  PILOT_ACTIVITY_IDS,
  PILOT_TASK_TYPES,
  WorkflowPilotTaskMapper,
  normalizeScenarioTemplate,
  normalizeSplitOptions,
  normalizeStudioConfiguration,
  normalizeWorkerConfiguration,
};
