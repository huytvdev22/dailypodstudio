'use strict';

const { EventEmitter } = require('node:events');
const { Engine } = require('bpmn-engine');
const { BpmnModdle } = require('bpmn-moddle');
const {
  DAILY_PODCAST_MODDLE,
} = require('./bpmn-definition-service.cjs');
const {
  WORKFLOW_ENGINE_EVENTS,
  WORKFLOW_ENGINE_STATUSES,
  WorkflowEnginePort,
  WorkflowEnginePortError,
  normalizeEngineActivity,
  normalizeEngineState,
} = require('./workflow-engine-port.cjs');

const SERVICE_IMPLEMENTATION =
  '${environment.services.workflowService}';

async function prepareExecutableBpmnXml(
  bpmnXml,
  taskBindings = {},
) {
  const moddle = new BpmnModdle({
    dps: DAILY_PODCAST_MODDLE,
  });

  const { rootElement } = await moddle.fromXML(bpmnXml);
  let modified = false;

  function visit(container) {
    for (const el of container?.flowElements || []) {
      if (
        el.$type === 'bpmn:ServiceTask' &&
        taskBindings[el.id]?.taskType
      ) {
        if (!el.implementation) {
          el.implementation = SERVICE_IMPLEMENTATION;
          modified = true;
        }
      }
      if (el.$type === 'bpmn:SubProcess') {
        visit(el);
      }
    }
  }

  for (const root of rootElement?.rootElements || []) {
    if (root.$type === 'bpmn:Process') {
      visit(root);
    }
  }

  if (!modified) {
    return bpmnXml;
  }

  const { xml } = await moddle.toXML(rootElement, {
    format: true,
  });
  return xml;
}

function validateConditionExpression(
  conditionExpression,
  flowId,
) {
  if (!conditionExpression) return;

  if (conditionExpression.language) {
    throw new WorkflowEnginePortError(
      `Sequence Flow "${flowId}" có script language "${conditionExpression.language}" không được hỗ trợ. Runtime chỉ hỗ trợ Boolean Variable Expression thuần túy.`,
      {
        code: 'UNSUPPORTED_CONDITION_EXPRESSION',
        details: {
          flowId,
          language: conditionExpression.language,
        },
      },
    );
  }

  const body = String(
    conditionExpression.body || '',
  ).trim();

  if (!body) {
    throw new WorkflowEnginePortError(
      `Sequence Flow "${flowId}" có conditionExpression rỗng.`,
      {
        code: 'INVALID_BPMN_CONDITION_EXPRESSION',
        details: { flowId },
      },
    );
  }

  if (body.startsWith('=')) {
    throw new WorkflowEnginePortError(
      `Sequence Flow "${flowId}" chứa biểu thức FEEL "${body}" không được hỗ trợ trong DPS Runtime.`,
      {
        code: 'UNSUPPORTED_CONDITION_EXPRESSION',
        details: {
          flowId,
          expression: body,
          syntax: 'feel',
        },
      },
    );
  }

  const match = body.match(
    /^\$\{environment\.variables\.([a-zA-Z_][a-zA-Z0-9_]*)\}$/,
  );

  if (!match) {
    throw new WorkflowEnginePortError(
      `Sequence Flow "${flowId}" chứa biểu thức "${body}" không được hỗ trợ. Chỉ hỗ trợ biểu thức biến boolean định dạng "\${environment.variables.<varName>}".`,
      {
        code: 'UNSUPPORTED_CONDITION_EXPRESSION',
        details: { flowId, expression: body },
      },
    );
  }
}

function createExpressionsHandler(_context) {
  return {
    resolveExpression(expression, message) {
      if (
        typeof expression === 'string' &&
        expression.includes('environment.services.')
      ) {
        const match = expression.match(
          /^\$\{environment\.services\.([a-zA-Z_][a-zA-Z0-9_]*)\}$/,
        );
        if (match) {
          return message?.environment?.services?.[match[1]];
        }
      }

      if (typeof expression !== 'string') {
        throw new WorkflowEnginePortError(
          `Condition expression không hợp lệ: ${String(
            expression,
          )}`,
          {
            code: 'UNSUPPORTED_CONDITION_EXPRESSION',
            details: { expression },
          },
        );
      }

      const trimmed = expression.trim();
      const match = trimmed.match(
        /^\$\{environment\.variables\.([a-zA-Z_][a-zA-Z0-9_]*)\}$/,
      );

      if (!match) {
        throw new WorkflowEnginePortError(
          `Condition expression không được hỗ trợ: "${trimmed}". DPS Runtime chỉ hỗ trợ biểu thức biến boolean dạng "\${environment.variables.<varName>}".`,
          {
            code: 'UNSUPPORTED_CONDITION_EXPRESSION',
            details: { expression: trimmed },
          },
        );
      }

      const varName = match[1];
      const variables =
        message?.environment?.variables || {};

      if (
        !(varName in variables) ||
        variables[varName] === undefined
      ) {
        throw new WorkflowEnginePortError(
          `Thiếu biến điều kiện "${varName}" trong execution context.`,
          {
            code: 'MISSING_CONDITION_VARIABLE',
            details: { variableName: varName },
          },
        );
      }

      const value = variables[varName];

      if (typeof value !== 'boolean') {
        throw new WorkflowEnginePortError(
          `Biến điều kiện "${varName}" phải có kiểu boolean, nhận được ${typeof value}.`,
          {
            code: 'CONDITION_VARIABLE_NOT_BOOLEAN',
            details: {
              variableName: varName,
              actualType: typeof value,
              actualValue: value,
            },
          },
        );
      }

      return value;
    },
    isExpression(text) {
      return (
        typeof text === 'string' &&
        /^\${(.+?)}$/.test(text.trim())
      );
    },
    hasExpression(text) {
      return (
        typeof text === 'string' && /\${(.+?)}/.test(text)
      );
    },
  };
}

function normalizeBpmnError(error) {
  if (error instanceof WorkflowEnginePortError) {
    return error;
  }

  if (error?.inner instanceof WorkflowEnginePortError) {
    return error.inner;
  }

  if (error?.cause instanceof WorkflowEnginePortError) {
    return error.cause;
  }

  if (error?.inner?.cause instanceof WorkflowEnginePortError) {
    return error.inner.cause;
  }

  return new WorkflowEnginePortError(
    error instanceof Error
      ? error.message
      : 'BPMN Engine xảy ra lỗi không xác định.',
    {
      code: 'BPMN_ENGINE_EXECUTION_FAILED',
      cause: error,
    },
  );
}

function getActivityContent(api) {
  return api?.content || {};
}

function getActivityDescriptor(api) {
  const content = getActivityContent(api);

  return normalizeEngineActivity({
    activityId: content.id || api?.id,
    executionId: content.executionId || null,
    type: content.type || api?.type || null,
    name: content.name || content.id || api?.id,
    state: content.state || null,
  });
}

function getEnvironmentVariables(execution) {
  return {
    ...(execution?.environment?.variables || {}),
  };
}

function getEnvironmentOutput(execution) {
  const output = execution?.environment?.output;

  return output && typeof output === 'object'
    ? { ...output }
    : null;
}

function applyServiceTaskOutputMappings(mappings, result) {
  if (
    !mappings ||
    typeof mappings !== 'object' ||
    Array.isArray(mappings) ||
    !result ||
    typeof result !== 'object'
  ) {
    return {};
  }

  const mapped = {};
  for (const [targetKey, mapping] of Object.entries(mappings)) {
    const normalizedTarget = String(targetKey || '').trim();
    if (!normalizedTarget || mapping === null || mapping === undefined) {
      continue;
    }

    if (typeof mapping === 'string') {
      const raw = mapping.trim();
      const pathExpression = raw.startsWith('=')
        ? raw.substring(1).trim()
        : raw;
      if (!pathExpression) continue;
      const pathSegments = pathExpression.split('.').filter(Boolean);
      let current = result;
      for (const seg of pathSegments) {
        current =
          current && typeof current === 'object' ? current[seg] : undefined;
      }
      mapped[normalizedTarget] =
        current !== undefined ? current : result[pathExpression];
    } else if (typeof mapping === 'object' && !Array.isArray(mapping)) {
      if (mapping.source === 'static') {
        mapped[normalizedTarget] = mapping.value;
      } else {
        const pathExpression = String(
          mapping.path || mapping.field || mapping.variable || '',
        ).trim();
        if (!pathExpression) {
          mapped[normalizedTarget] = result;
        } else {
          mapped[normalizedTarget] = pathExpression
            .split('.')
            .filter(Boolean)
            .reduce(
              (curr, seg) =>
                curr && typeof curr === 'object' ? curr[seg] : undefined,
              result,
            );
        }
      }
    }
  }

  return mapped;
}

class BpmnEngineAdapter extends WorkflowEnginePort {
  constructor({
    taskAdapter,
    taskInputMapper = null,
    logger = console,
  }) {
    super();

    if (!taskAdapter) {
      throw new WorkflowEnginePortError(
        'BpmnEngineAdapter cần BpmnTaskAdapter.',
        {
          code: 'INVALID_BPMN_ENGINE_ADAPTER',
        },
      );
    }

    this.taskAdapter = taskAdapter;
    this.taskInputMapper = taskInputMapper;
    this.logger = logger;
    this.executions = new Map();
    this.listeners = new Set();
  }

  async validateDefinition({
    definitionId,
    version,
    bpmnXml,
    taskBindings = {},
  }) {
    const normalizedDefinitionId = String(
      definitionId || '',
    ).trim();
    const normalizedVersion = Number(version);
    const normalizedBpmnXml = String(
      bpmnXml || '',
    ).trim();

    if (
      !normalizedDefinitionId ||
      !Number.isInteger(normalizedVersion) ||
      normalizedVersion <= 0 ||
      !normalizedBpmnXml
    ) {
      throw new WorkflowEnginePortError(
        'BPMN definition cần definitionId, version và BPMN XML hợp lệ.',
        {
          code: 'INVALID_BPMN_DEFINITION',
        },
      );
    }

    for (const [
      activityId,
      binding,
    ] of Object.entries(taskBindings)) {
      if (!String(activityId || '').trim()) {
        throw new WorkflowEnginePortError(
          'BPMN task binding thiếu activity ID.',
          {
            code: 'INVALID_BPMN_TASK_BINDING',
          },
        );
      }

      if (binding?.taskType || binding?.activityType === 'bpmn:ServiceTask') {
        this.taskAdapter.validateTaskType(
          binding?.taskType,
        );
      }
    }

    try {
      const engine = new Engine({
        name:
          `${normalizedDefinitionId}:v${normalizedVersion}`,
        source: normalizedBpmnXml,
      });
      const definitions =
        await engine.getDefinitions();
      const executableProcesses =
        definitions.flatMap((definition) =>
          definition.getExecutableProcesses(),
        );

      if (executableProcesses.length === 0) {
        throw new WorkflowEnginePortError(
          'BPMN definition không có executable process.',
          {
            code: 'BPMN_PROCESS_NOT_EXECUTABLE',
          },
        );
      }

      const knownActivities = new Map();

      for (const process of executableProcesses) {
        for (const activity of process.getActivities()) {
          knownActivities.set(activity.id, activity);
        }

        const sequenceFlows =
          typeof process.getSequenceFlows === 'function'
            ? process.getSequenceFlows()
            : [];
        for (const flow of sequenceFlows) {
          if (flow.behaviour?.conditionExpression) {
            validateConditionExpression(
              flow.behaviour.conditionExpression,
              flow.id,
            );
          }
        }
      }

      for (const [activityId, binding] of Object.entries(
        taskBindings,
      )) {
        const activity =
          knownActivities.get(activityId);

        if (!activity) {
          throw new WorkflowEnginePortError(
            `Không tìm thấy BPMN activity "${activityId}".`,
            {
              code: 'BPMN_ACTIVITY_NOT_FOUND',
              details: {
                activityId,
              },
            },
          );
        }

        if (
          binding?.taskType &&
          activity.type !== 'bpmn:ServiceTask'
        ) {
          throw new WorkflowEnginePortError(
            `Activity "${activityId}" có taskType nhưng không phải Service Task.`,
            {
              code: 'INVALID_BPMN_TASK_BINDING',
              details: {
                activityId,
                activityType: activity.type,
              },
            },
          );
        }
      }

      return {
        valid: true,
        definitionId: normalizedDefinitionId,
        version: normalizedVersion,
        executableProcessIds:
          executableProcesses.map(
            (process) => process.id,
          ),
        activities: [...knownActivities.values()].map(
          (activity) => ({
            activityId: activity.id,
            name: activity.name || activity.id,
            type: activity.type,
          }),
        ),
        taskBindings: Object.fromEntries(
          Object.entries(taskBindings).map(
            ([activityId, binding]) => [
              activityId,
              {
                ...binding,
                taskType:
                  binding?.taskType
                    ? this.taskAdapter.validateTaskType(
                        binding.taskType,
                      )
                    : null,
              },
            ],
          ),
        ),
      };
    } catch (error) {
      throw normalizeBpmnError(error);
    }
  }

  async startInstance({
    instanceId,
    definitionId,
    definitionVersion,
    bpmnXml,
    projectContext,
    taskBindings = {},
    variables = {},
  }) {
    const normalizedInstanceId = String(
      instanceId || '',
    ).trim();

    if (!normalizedInstanceId) {
      throw new WorkflowEnginePortError(
        'Workflow instance thiếu instanceId.',
        {
          code: 'INVALID_WORKFLOW_INSTANCE',
        },
      );
    }

    if (this.executions.has(normalizedInstanceId)) {
      throw new WorkflowEnginePortError(
        `Workflow instance "${normalizedInstanceId}" đang được nạp.`,
        {
          code: 'WORKFLOW_INSTANCE_ALREADY_LOADED',
        },
      );
    }

    await this.validateDefinition({
      definitionId,
      version: definitionVersion,
      bpmnXml,
      taskBindings,
    });

    const executableBpmnXml = await prepareExecutableBpmnXml(
      bpmnXml,
      taskBindings,
    );

    const context = this.createRuntimeContext({
      instanceId: normalizedInstanceId,
      definitionId,
      definitionVersion,
      bpmnXml: executableBpmnXml,
      projectContext,
      taskBindings,
    });
    const engine = this.createEngine(
      context,
      variables,
    );

    context.engine = engine;
    this.executions.set(
      normalizedInstanceId,
      context,
    );

    try {
      const execution = await engine.execute({
        listener: context.listener,
        variables: {
          ...variables,
          projectId:
            projectContext.projectId,
        },
        services: {
          workflowService:
            context.workflowService,
        },
      });

      context.execution = execution;
      await this.refreshContext(context);
      if (
        context.status === WORKFLOW_ENGINE_STATUSES.FAILED &&
        context.error
      ) {
        throw context.error;
      }
      return this.getExecutionState(
        normalizedInstanceId,
      );
    } catch (error) {
      context.status =
        WORKFLOW_ENGINE_STATUSES.FAILED;
      context.error = normalizeBpmnError(error);
      this.emitEvent(
        WORKFLOW_ENGINE_EVENTS.PROCESS_FAILED,
        context,
        {
          error: {
            code: context.error.code,
            message: context.error.message,
          },
        },
      );
      throw context.error;
    }
  }

  createRuntimeContext({
    instanceId,
    definitionId,
    definitionVersion,
    bpmnXml,
    projectContext,
    taskBindings,
  }) {
    const listener = new EventEmitter();
    const context = {
      instanceId,
      definitionId,
      definitionVersion,
      bpmnXml,
      projectContext,
      taskBindings: {
        ...taskBindings,
      },
      engine: null,
      execution: null,
      listener,
      status: WORKFLOW_ENGINE_STATUSES.IDLE,
      activeActivities: new Map(),
      waitingActivities: new Map(),
      error: null,
      latestTaskExecutions: new Map(),
      taskOutputs: {},
      runtimeInputWaits: new Map(),
      serviceTaskRetries: new Map(),
      workflowService: null,
    };

    context.workflowService =
      this.createWorkflowService(context);
    this.bindListener(context);
    return context;
  }

  createWorkflowService(context) {
    const adapter = this;

    return function workflowService(
      executionScope,
      callback,
    ) {
      const activityId = String(
        executionScope?.id ||
          executionScope?.content?.id ||
          '',
      ).trim();
      const engineExecutionId = String(
        executionScope?.executionId ||
          executionScope?.content?.executionId ||
          '',
      ).trim();
      const binding =
        context.taskBindings[activityId];

      if (!binding) {
        callback(
          new WorkflowEnginePortError(
            `Service Task "${activityId}" chưa được binding.`,
            {
              code: 'BPMN_TASK_BINDING_NOT_FOUND',
              details: {
                activityId,
              },
            },
          ),
        );
        return;
      }

      const waitKey =
        engineExecutionId || activityId;
      const resolveInput = () =>
        typeof binding.resolveInput === 'function'
          ? binding.resolveInput({
              variables:
                executionScope.environment
                  ?.variables || {},
              output:
                executionScope.environment
                  ?.output || {},
              taskOutputs: {
                ...context.taskOutputs,
              },
              projectContext:
                context.projectContext,
              activityId,
            })
          : adapter.taskInputMapper
            ? adapter.taskInputMapper.mapServiceTaskInput({
                activityId,
                variables:
                  executionScope.environment
                    ?.variables || {},
                output:
                  executionScope.environment
                    ?.output || {},
                taskOutputs: {
                  ...context.taskOutputs,
                },
                projectContext:
                  context.projectContext,
                binding,
              })
            : {
                ...(binding.input || {}),
                workflowVariables: {
                  ...(executionScope.environment
                    ?.variables || {}),
                },
                workflowOutput: {
                  ...(executionScope.environment
                    ?.output || {}),
                },
              };
      const dispatch = () => {
        let input;

        try {
          input = resolveInput();
        } catch (error) {
          if (
            error?.code !==
            'WORKFLOW_RUNTIME_INPUT_REQUIRED'
          ) {
            callback(error);
            return;
          }

          const waitingActivity =
            normalizeEngineActivity({
              activityId,
              executionId: engineExecutionId,
              type: 'bpmn:ServiceTask',
              name:
                executionScope?.content?.name ||
                activityId,
              state: 'wait-input',
              taskType: binding.taskType,
              metadata: {
                waitingType: 'runtime-input',
                requiredFields:
                  error.details?.requiredFields ||
                  [],
                scenarioId:
                  error.details?.scenarioId ||
                  binding.scenarioId ||
                  null,
              },
            });

          context.runtimeInputWaits.set(
            waitKey,
            {
              activityId,
              executionId:
                engineExecutionId,
              taskType: binding.taskType,
              binding,
              requiredFields:
                error.details?.requiredFields ||
                [],
              scenarioId:
                error.details?.scenarioId ||
                binding.scenarioId ||
                null,
              dispatch,
            },
          );
          context.activeActivities.set(
            waitKey,
            waitingActivity,
          );
          context.waitingActivities.set(
            waitKey,
            waitingActivity,
          );
          context.status =
            WORKFLOW_ENGINE_STATUSES.WAITING;
          adapter.emitEvent(
            WORKFLOW_ENGINE_EVENTS.ACTIVITY_WAITING,
            context,
            {
              activity: waitingActivity,
            },
          );
          adapter.emitEvent(
            WORKFLOW_ENGINE_EVENTS.STATE_CHANGED,
            context,
            {
              status:
                WORKFLOW_ENGINE_STATUSES.WAITING,
            },
          );
          return;
        }

        context.runtimeInputWaits.delete(waitKey);
        context.waitingActivities.delete(waitKey);
        context.status =
          WORKFLOW_ENGINE_STATUSES.RUNNING;

        adapter.taskAdapter
          .executeServiceTask({
            processInstanceId:
              context.instanceId,
            activityId,
            engineExecutionId,
            taskType: binding.taskType,
            projectContext:
              context.projectContext,
            input,
            onExecutionStarted: (
              taskExecution,
            ) => {
              context.latestTaskExecutions.set(
                waitKey,
                taskExecution,
              );
            },
          })
          .then((result) => {
            const taskOutput = result?.output || {};
            context.taskOutputs[activityId] = {
              ...taskOutput,
              durable: result.durable,
              taskExecution:
                result.taskExecution,
            };
            const environmentOutput =
              executionScope.environment.output;
            executionScope.environment.output = {
              ...(environmentOutput &&
              typeof environmentOutput === 'object'
                ? environmentOutput
                : {}),
              taskOutputs: {
                ...(environmentOutput?.taskOutputs || {}),
                ...context.taskOutputs,
              },
            };
            context.latestTaskExecutions.set(
              waitKey,
              result.taskExecution,
            );

            // Áp dụng output mappings cho Service Task vào process variables
            const outputMappings = binding.outputMappings;
            const mappedVariables = applyServiceTaskOutputMappings(
              outputMappings,
              taskOutput,
            );

            const taskConversationKey =
              taskOutput.conversationKey ||
              taskOutput.manifest?.conversationKey ||
              null;
            const taskConversationId =
              taskOutput.conversationId ||
              taskOutput.manifest?.conversationId ||
              null;
            if (
              taskConversationKey &&
              typeof taskConversationKey === 'string'
            ) {
              mappedVariables.__lastConversationKey = taskConversationKey;
              mappedVariables.gatewayConversationKey = taskConversationKey;
            }
            if (
              taskConversationId &&
              typeof taskConversationId === 'string'
            ) {
              mappedVariables.__lastConversationId = taskConversationId;
              mappedVariables.gatewayConversationId = taskConversationId;
            }

            if (Object.keys(mappedVariables).length > 0) {
              if (!executionScope.environment.variables) {
                executionScope.environment.variables = {};
              }
              Object.assign(
                executionScope.environment.variables,
                mappedVariables,
              );

              const execution =
                context.engine?.execution || context.execution;
              if (execution?.environment?.variables) {
                Object.assign(
                  execution.environment.variables,
                  mappedVariables,
                );
              }
              for (const definition of execution?.definitions || []) {
                if (definition.environment?.variables) {
                  Object.assign(
                    definition.environment.variables,
                    mappedVariables,
                  );
                }
                for (const process of definition.getExecutableProcesses?.() || []) {
                  if (process.environment?.variables) {
                    Object.assign(
                      process.environment.variables,
                      mappedVariables,
                    );
                  }
                }
              }
            }

            callback(null, {
              ...result.output,
              taskExecution:
                result.taskExecution,
            });
          })
          .catch((error) => {
            context.latestTaskExecutions.delete(
              waitKey,
            );
            context.serviceTaskRetries.set(
              waitKey,
              {
                activityId,
                executionId: engineExecutionId,
                dispatch,
                callback,
                error,
              },
            );

            const failedActivity =
              normalizeEngineActivity({
                activityId,
                executionId: engineExecutionId,
                type: 'bpmn:ServiceTask',
                name:
                  executionScope?.content?.name ||
                  activityId,
                state: 'failed',
                taskType: binding.taskType,
                metadata: {
                  waitingType: 'manual-retry',
                  error:
                    error?.message ||
                    'Task execution failed',
                },
              });

            context.activeActivities.set(
              waitKey,
              failedActivity,
            );
            context.waitingActivities.set(
              waitKey,
              failedActivity,
            );
            context.status =
              WORKFLOW_ENGINE_STATUSES.FAILED;
            context.error =
              normalizeBpmnError(error);

            adapter.emitEvent(
              WORKFLOW_ENGINE_EVENTS.ACTIVITY_FAILED,
              context,
              {
                activity: failedActivity,
                error: {
                  code: context.error.code,
                  message: context.error.message,
                },
              },
            );
            adapter.emitEvent(
              WORKFLOW_ENGINE_EVENTS.STATE_CHANGED,
              context,
              {
                status:
                  WORKFLOW_ENGINE_STATUSES.FAILED,
              },
            );
          });
      };

      dispatch();
    };
  }

  createEngine(context, variables = {}) {
    const engine = new Engine({
      name: context.instanceId,
      source: context.bpmnXml,
      variables: {
        ...variables,
      },
      services: {
        workflowService:
          context.workflowService,
      },
      expressions: createExpressionsHandler(context),
    });

    engine.on('end', (execution) => {
      context.execution = execution;
      context.status =
        WORKFLOW_ENGINE_STATUSES.COMPLETED;
      context.activeActivities.clear();
      context.waitingActivities.clear();
      this.emitEvent(
        WORKFLOW_ENGINE_EVENTS.PROCESS_COMPLETED,
        context,
        {
          output: getEnvironmentOutput(execution),
        },
      );
      this.emitEvent(
        WORKFLOW_ENGINE_EVENTS.STATE_CHANGED,
        context,
        {
          status:
            WORKFLOW_ENGINE_STATUSES.COMPLETED,
        },
      );
    });

    engine.on('error', (error) => {
      context.error = normalizeBpmnError(error);
      context.status =
        WORKFLOW_ENGINE_STATUSES.FAILED;
      this.emitEvent(
        WORKFLOW_ENGINE_EVENTS.PROCESS_FAILED,
        context,
        {
          error: {
            code: context.error.code,
            message: context.error.message,
          },
        },
      );
      this.emitEvent(
        WORKFLOW_ENGINE_EVENTS.STATE_CHANGED,
        context,
        {
          status:
            WORKFLOW_ENGINE_STATUSES.FAILED,
        },
      );
    });

    engine.on('stop', (execution) => {
      context.execution = execution;
      context.status =
        WORKFLOW_ENGINE_STATUSES.STOPPED;
      this.emitEvent(
        WORKFLOW_ENGINE_EVENTS.PROCESS_STOPPED,
        context,
      );
      this.emitEvent(
        WORKFLOW_ENGINE_EVENTS.STATE_CHANGED,
        context,
        {
          status:
            WORKFLOW_ENGINE_STATUSES.STOPPED,
        },
      );
    });

    return engine;
  }

  bindListener(context) {
    const listener = context.listener;

    listener.on(
      'activity.start',
      (api) => {
        const activity =
          getActivityDescriptor(api);
        context.activeActivities.set(
          activity.executionId ||
            activity.activityId,
          activity,
        );
        context.status =
          WORKFLOW_ENGINE_STATUSES.RUNNING;
        this.emitEvent(
          WORKFLOW_ENGINE_EVENTS.ACTIVITY_STARTED,
          context,
          { activity },
        );
      },
    );

    listener.on(
      'activity.wait',
      (api) => {
        const activity =
          getActivityDescriptor(api);
        context.waitingActivities.set(
          activity.executionId ||
            activity.activityId,
          activity,
        );
        context.status =
          WORKFLOW_ENGINE_STATUSES.WAITING;
        this.emitEvent(
          WORKFLOW_ENGINE_EVENTS.ACTIVITY_WAITING,
          context,
          { activity },
        );
        this.emitEvent(
          WORKFLOW_ENGINE_EVENTS.STATE_CHANGED,
          context,
          {
            status:
              WORKFLOW_ENGINE_STATUSES.WAITING,
          },
        );
      },
    );

    listener.on(
      'activity.end',
      (api) => {
        const activity =
          getActivityDescriptor(api);
        const key =
          activity.executionId ||
          activity.activityId;
        context.activeActivities.delete(key);
        context.waitingActivities.delete(key);
        this.emitEvent(
          WORKFLOW_ENGINE_EVENTS.ACTIVITY_COMPLETED,
          context,
          { activity },
        );
      },
    );

    listener.on(
      'activity.error',
      (api) => {
        const activity =
          getActivityDescriptor(api);
        context.status =
          WORKFLOW_ENGINE_STATUSES.FAILED;
        this.emitEvent(
          WORKFLOW_ENGINE_EVENTS.ACTIVITY_FAILED,
          context,
          { activity },
        );
      },
    );
  }

  async refreshContext(context) {
    const execution =
      context.engine?.execution ||
      context.execution;

    if (!execution) return;

    context.execution = execution;

    const postponed =
      execution.getPostponed();
    context.activeActivities.clear();
    context.waitingActivities.clear();

    for (const api of postponed) {
      const activity =
        getActivityDescriptor(api);
      const key =
        activity.executionId ||
        activity.activityId;
      context.activeActivities.set(key, activity);

      if (
        activity.type === 'bpmn:UserTask' ||
        activity.state === 'wait'
      ) {
        context.waitingActivities.set(
          key,
          activity,
        );
      }
    }

    /*
     * Service Task chờ runtime input vẫn giữ callback của cùng activation.
     * bpmn-engine có thể mô tả activation này là executing thay vì wait,
     * nên phải ghép lại descriptor do runtime-input gate quản lý. Thao tác
     * này chỉ phản ánh trạng thái của activation hiện hữu, không tạo token,
     * sequence flow hoặc orchestration path mới.
     */
    for (const [
      key,
      runtimeWait,
    ] of context.runtimeInputWaits) {
      const existing =
        context.activeActivities.get(key);
      const waitingActivity =
        normalizeEngineActivity({
          activityId:
            runtimeWait.activityId,
          executionId:
            runtimeWait.executionId,
          type: 'bpmn:ServiceTask',
          name:
            existing?.name ||
            runtimeWait.activityId,
          state: 'wait-input',
          taskType:
            runtimeWait.taskType,
          metadata: {
            waitingType: 'runtime-input',
            requiredFields:
              runtimeWait.requiredFields ||
              existing?.metadata
                ?.requiredFields ||
              [],
            scenarioId:
              runtimeWait.scenarioId ||
              existing?.metadata?.scenarioId ||
              null,
          },
        });

      context.activeActivities.set(
        key,
        waitingActivity,
      );
      context.waitingActivities.set(
        key,
        waitingActivity,
      );
    }

    if (
      context.waitingActivities.size > 0
    ) {
      context.status =
        WORKFLOW_ENGINE_STATUSES.WAITING;
    } else if (execution.isRunning) {
      context.status =
        WORKFLOW_ENGINE_STATUSES.RUNNING;
    }
  }

  getExecutionState(instanceId) {
    const context =
      this.requireContext(instanceId);
    const execution =
      context.engine?.execution ||
      context.execution;

    return normalizeEngineState({
      instanceId: context.instanceId,
      status: context.status,
      activeActivities: [
        ...context.activeActivities.values(),
      ],
      waitingActivities: [
        ...context.waitingActivities.values(),
      ],
      variables:
        getEnvironmentVariables(execution),
      output: {
        ...(getEnvironmentOutput(execution) || {}),
        taskOutputs: {
          ...context.taskOutputs,
        },
      },
      error: context.error
        ? {
            code: context.error.code,
            message:
              context.error.message,
          }
        : null,
    });
  }

  getActiveActivities(instanceId) {
    return this.getExecutionState(
      instanceId,
    ).activeActivities;
  }

  getWaitingActivities(instanceId) {
    return this.getExecutionState(
      instanceId,
    ).waitingActivities;
  }

  async submitRuntimeInput(
    instanceId,
    {
      activityId,
      executionId,
      input = {},
    },
  ) {
    const context =
      this.requireContext(instanceId);
    const waitEntry = [
      ...context.runtimeInputWaits.values(),
    ].find(
      (entry) =>
        entry.activityId === activityId &&
        (!executionId ||
          entry.executionId === executionId),
    );

    if (!waitEntry) {
      throw new WorkflowEnginePortError(
        `Activity "${activityId}" không chờ runtime input hoặc input đã được submit.`,
        {
          code:
            'WORKFLOW_RUNTIME_INPUT_NOT_WAITING',
          details: {
            instanceId,
            activityId,
            executionId: executionId || null,
          },
        },
      );
    }

    const execution =
      context.engine?.execution ||
      context.execution;
    if (!execution) {
      throw new WorkflowEnginePortError(
        `Workflow instance "${instanceId}" chưa có execution để nhận runtime input.`,
        {
          code:
            'WORKFLOW_EXECUTION_NOT_AVAILABLE',
        },
      );
    }

    const currentStartValues =
      execution.environment.variables
        .startFormValues &&
      typeof execution.environment.variables
        .startFormValues === 'object'
        ? execution.environment.variables
            .startFormValues
        : {};
    const nextActivityValues = {
      ...(currentStartValues[activityId] || {}),
      ...input,
    };
    const nextStartValues = Object.assign(
      {},
      currentStartValues,
      Object.fromEntries([
        [activityId, nextActivityValues],
      ]),
    );

    execution.environment.variables
      .startFormValues = nextStartValues;
    for (const definition of execution.definitions) {
      definition.environment.variables
        .startFormValues = nextStartValues;

      for (const process of definition.getExecutableProcesses()) {
        process.environment.variables
          .startFormValues = nextStartValues;
      }
    }

    const waitKey =
      waitEntry.executionId ||
      waitEntry.activityId;
    context.runtimeInputWaits.delete(waitKey);
    context.waitingActivities.delete(waitKey);
    waitEntry.dispatch();

    await new Promise((resolve) =>
      setImmediate(resolve),
    );
    await this.refreshContext(context);

    for (const [
      key,
      runtimeWait,
    ] of context.runtimeInputWaits) {
      const existing =
        context.waitingActivities.get(key);
      if (existing) continue;

      context.waitingActivities.set(
        key,
        normalizeEngineActivity({
          activityId:
            runtimeWait.activityId,
          executionId:
            runtimeWait.executionId,
          type: 'bpmn:ServiceTask',
          name:
            runtimeWait.activityId,
          state: 'wait-input',
          taskType:
            runtimeWait.taskType,
          metadata: {
            waitingType:
              'runtime-input',
          },
        }),
      );
    }

    if (
      context.runtimeInputWaits.size > 0
    ) {
      context.status =
        WORKFLOW_ENGINE_STATUSES.WAITING;
    }

    return this.getExecutionState(instanceId);
  }

  async signalActivity(
    instanceId,
    {
      activityId,
      executionId,
      variables = {},
    },
  ) {
    const context =
      this.requireContext(instanceId);
    const execution =
      context.engine?.execution ||
      context.execution;

    if (!execution) {
      throw new WorkflowEnginePortError(
        `Workflow instance "${instanceId}" chưa có execution.`,
        {
          code: 'WORKFLOW_EXECUTION_NOT_AVAILABLE',
        },
      );
    }

    const waitingActivity = [
      ...context.waitingActivities.values(),
    ].find(
      (activity) =>
        activity.activityId === activityId &&
        (!executionId ||
          activity.executionId === executionId),
    );

    if (!waitingActivity) {
      throw new WorkflowEnginePortError(
        `Activity "${activityId}" không ở trạng thái waiting.`,
        {
          code: 'WORKFLOW_ACTIVITY_NOT_WAITING',
        },
      );
    }

    Object.assign(
      execution.environment.variables,
      variables,
    );
    for (const definition of execution.definitions) {
      Object.assign(
        definition.environment.variables,
        variables,
      );

      for (const process of definition.getExecutableProcesses()) {
        Object.assign(
          process.environment.variables,
          variables,
        );
      }
    }

    context.taskOutputs[activityId] = {
      ...(context.taskOutputs[activityId] || {}),
      ...(variables[activityId] || variables.manualTaskResult || variables),
    };
    const envOutput = execution.environment.output;
    execution.environment.output = {
      ...(envOutput && typeof envOutput === 'object' ? envOutput : {}),
      taskOutputs: {
        ...(envOutput?.taskOutputs || {}),
        ...context.taskOutputs,
      },
    };

    execution.signal({
      id: activityId,
      executionId:
        executionId ||
        waitingActivity.executionId,
      ...variables,
    });

    await new Promise((resolve) =>
      setImmediate(resolve),
    );
    await this.refreshContext(context);
    return this.getExecutionState(instanceId);
  }

  async stopInstance(instanceId) {
    const context =
      this.requireContext(instanceId);

    const activeTaskExecutions = [
      ...context.latestTaskExecutions.values(),
    ];
    const cancellationResults =
      await Promise.allSettled(
        activeTaskExecutions.map(
          (taskExecution) =>
            this.taskAdapter.cancelServiceTask({
              taskType:
                taskExecution.taskType,
              executionId:
                taskExecution.executionId,
            }),
        ),
      );
    const cancellationFailure =
      cancellationResults.find(
        (result) =>
          result.status === 'rejected' ||
          (
            result.status === 'fulfilled' &&
            result.value !== true
          ),
      );

    if (cancellationFailure) {
      throw new WorkflowEnginePortError(
        `Không thể xác nhận cleanup cho toàn bộ Service Task của workflow "${instanceId}".`,
        {
          code:
            'WORKFLOW_TASK_CANCELLATION_INCOMPLETE',
          details: {
            activeTaskExecutions:
              activeTaskExecutions.map(
                (taskExecution) => ({
                  executionId:
                    taskExecution.executionId,
                  taskType:
                    taskExecution.taskType,
                  activityId:
                    taskExecution.activityId,
                }),
              ),
          },
          cause:
            cancellationFailure.status ===
            'rejected'
              ? cancellationFailure.reason
              : undefined,
        },
      );
    }

    await context.engine?.stop();
    context.latestTaskExecutions.clear();
    context.status =
      WORKFLOW_ENGINE_STATUSES.STOPPED;
    this.emitEvent(
      WORKFLOW_ENGINE_EVENTS.PROCESS_STOPPED,
      context,
    );
    return this.getExecutionState(instanceId);
  }

  async exportState(instanceId) {
    const context =
      this.requireContext(instanceId);

    return context.engine.getState();
  }

  async recoverInstance({
    instanceId,
    definitionId,
    definitionVersion,
    bpmnXml,
    projectContext,
    taskBindings = {},
    engineState,
  }) {
    if (this.executions.has(instanceId)) {
      throw new WorkflowEnginePortError(
        `Workflow instance "${instanceId}" đã được recover.`,
        {
          code: 'WORKFLOW_INSTANCE_ALREADY_LOADED',
        },
      );
    }

    const executableBpmnXml = await prepareExecutableBpmnXml(
      bpmnXml,
      taskBindings,
    );

    const context = this.createRuntimeContext({
      instanceId,
      definitionId,
      definitionVersion,
      bpmnXml: executableBpmnXml,
      projectContext,
      taskBindings,
    });
    const engine = this.createEngine(context);

    engine.recover(engineState, {
      listener: context.listener,
      services: {
        workflowService:
          context.workflowService,
      },
    });

    context.engine = engine;
    context.execution = engine.execution;
    context.taskOutputs = {
      ...(engineState?.environment?.output
        ?.taskOutputs || {}),
      ...Object.assign(
        {},
        ...(engineState?.definitions || []).map(
          (definition) =>
            definition?.environment?.output
              ?.taskOutputs || {},
        ),
      ),
      ...(engineState?.workflowState?.output
        ?.taskOutputs || {}),
    };
    context.status =
      WORKFLOW_ENGINE_STATUSES.STOPPED;
    this.executions.set(instanceId, context);
    await this.refreshContext(context);
    return this.getExecutionState(instanceId);
  }

  async resumeInstance(instanceId) {
    const context =
      this.requireContext(instanceId);

    if (
      context.serviceTaskRetries &&
      context.serviceTaskRetries.size > 0
    ) {
      const retries = [
        ...context.serviceTaskRetries.values(),
      ];
      context.serviceTaskRetries.clear();
      context.error = null;
      for (const retryItem of retries) {
        const key =
          retryItem.executionId ||
          retryItem.activityId;
        context.waitingActivities.delete(key);
        retryItem.dispatch();
      }
      await new Promise((resolve) =>
        setImmediate(resolve),
      );
      await this.refreshContext(context);
      return this.getExecutionState(instanceId);
    }

    if (context.engine?.execution?.isRunning) {
      await this.refreshContext(context);
      return this.getExecutionState(instanceId);
    }

    const execution =
      await context.engine.resume({
        listener: context.listener,
        services: {
          workflowService:
            context.workflowService,
        },
      });

    context.execution = execution;
    await this.refreshContext(context);
    return this.getExecutionState(instanceId);
  }

  subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new WorkflowEnginePortError(
        'Workflow engine listener phải là function.',
        {
          code: 'INVALID_WORKFLOW_ENGINE_LISTENER',
        },
      );
    }

    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  emitEvent(eventType, context, payload = {}) {
    const event = Object.freeze({
      eventType,
      instanceId: context.instanceId,
      timestamp: new Date().toISOString(),
      ...payload,
    });

    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.logger.error(
          '[BpmnEngineAdapter] Workflow listener failed:',
          error,
        );
      }
    }
  }

  hasInstance(instanceId) {
    return this.executions.has(String(instanceId || '').trim());
  }

  requireContext(instanceId) {
    const context = this.executions.get(instanceId);

    if (!context) {
      throw new WorkflowEnginePortError(
        `Workflow instance "${instanceId}" chưa được nạp vào BPMN Engine.`,
        {
          code: 'WORKFLOW_INSTANCE_NOT_LOADED',
        },
      );
    }

    return context;
  }
}

module.exports = {
  BpmnEngineAdapter,
  SERVICE_IMPLEMENTATION,
};
