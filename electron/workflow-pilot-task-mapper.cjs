'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  WorkflowEnginePortError,
} = require('./workflow-engine-port.cjs');

const PILOT_ACTIVITY_IDS = Object.freeze({
  GENERATE_SCRIPT: 'GenerateScript',
  SPLIT_SCRIPT: 'SplitScript',
});

const PILOT_TASK_TYPES = Object.freeze({
  GENERATE_SCRIPT: 'scenario.execute',
  SPLIT_SCRIPT: 'script.split',
});

const NEW_CHAT_URL =
  'https://aistudio.google.com/prompts/new_chat';
const HISTORY_URL_PATTERN =
  /^https:\/\/aistudio\.google\.com\/prompts\/[a-zA-Z0-9_-]+(?:[/?#].*)?$/;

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
    projectTaskId = null,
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
        projectTaskId:
          String(projectTaskId || '').trim() ||
          null,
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
  }) {
    const workflowPilot =
      requireObject(
        variables?.workflowPilot,
        'workflowPilot',
      );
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

    switch (activityId) {
      case PILOT_ACTIVITY_IDS.GENERATE_SCRIPT:
        return this.mapGenerateScriptInput({
          workflowPilot,
        });
      case PILOT_ACTIVITY_IDS.SPLIT_SCRIPT:
        return this.mapSplitScriptInput({
          workflowPilot,
          taskOutputs: resolvedTaskOutputs,
          projectContext,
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

  mapGenerateScriptInput({
    workflowPilot,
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

    return {
      scenario,
      scenarioId: scenario.id,
      projectTaskId:
        String(
          workflowPilot.projectTaskId || '',
        ).trim() || undefined,
      values: {
        ...(workflowPilot.values || {}),
      },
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

  mapSplitScriptInput({
    workflowPilot,
    taskOutputs,
    projectContext,
  }) {
    const generateOutput =
      taskOutputs?.[
        PILOT_ACTIVITY_IDS.GENERATE_SCRIPT
      ];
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
          workflowPilot.splitOptions,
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
