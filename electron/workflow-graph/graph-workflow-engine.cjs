'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  FLOW_NODE_TYPES,
  getNodeSpec,
  validateWorkflowGraph,
} = require('./graph-schema.cjs');
const {
  deepCloneJsonSafe,
  evaluateExpression,
  renderTemplate,
} = require('./safe-evaluator.cjs');
const { createId } = require('../durable-execution-store.cjs');

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function summarizePreview(value, depth = 0) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') {
    return value.length > 280 ? `${value.slice(0, 280)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (depth >= 2) {
    return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
  }
  if (Array.isArray(value)) {
    const sliced = value.slice(0, 12).map((item) => summarizePreview(item, depth + 1));
    if (value.length > 12) {
      sliced.push(`… (+${value.length - 12} items)`);
    }
    return sliced;
  }
  if (typeof value === 'object') {
    const out = {};
    const entries = Object.entries(value).slice(0, 20);
    for (const [k, v] of entries) {
      out[k] = summarizePreview(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function buildAdjacency(graph) {
  const incoming = new Map();
  const outgoing = new Map();

  for (const node of graph.nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }

  for (const edge of graph.edges) {
    incoming.get(edge.target)?.push(edge);
    outgoing.get(edge.source)?.push(edge);
  }

  return { incoming, outgoing };
}

function collectSubgraphNodes(startEdges, outgoing) {
  const visited = new Set();
  const queue = startEdges.map((edge) => edge.target);

  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (!nodeId || visited.has(nodeId)) continue;
    visited.add(nodeId);

    const nextEdges = outgoing.get(nodeId) || [];
    for (const edge of nextEdges) {
      if (!visited.has(edge.target)) {
        queue.push(edge.target);
      }
    }
  }

  return visited;
}

class GraphWorkflowEngine {
  /**
   * Runtime Engine cho JSON Graph Workflow:
   * - Hỗ trợ 3 bước Podcast cốt lõi (Scenario, Split Script, TTS Chunk)
   * - Hỗ trợ các block lập trình tổng quát (Start, Variable, Template, Evaluate, Condition, ForEach, Human Review, Display)
   * - Quản lý bền vững qua DurableTaskRunner, DurableExecutionStore và AutomationExecutionGuard.
   */
  constructor({
    store,
    taskRunner,
    executionGuard = null,
    scenarioLibraryService = null,
    speechService = null,
    eventBus = null,
    logger = console,
    maxNodeVisits = 100,
  }) {
    if (!store || !taskRunner) {
      throw new Error(
        'GraphWorkflowEngine cần DurableExecutionStore và DurableTaskRunner.',
      );
    }

    this.store = store;
    this.taskRunner = taskRunner;
    this.executionGuard = executionGuard;
    this.scenarioLibraryService = scenarioLibraryService;
    this.speechService = speechService;
    this.eventBus = eventBus;
    this.logger = logger;
    this.maxNodeVisits = Math.max(10, Number(maxNodeVisits) || 100);

    // Map<instanceId, { abortController, lease, completionPromise }>
    this.activeRuns = new Map();
  }

  emitEvent(type, { projectId, entityId, revision = null, origin = 'system', actorId = 'engine', payload }) {
    this.eventBus?.emit?.({
      type,
      projectId,
      entityId,
      revision,
      origin,
      actorId,
      payload,
    });
  }

  createAudioRunDirectory(projectContext) {
    if (this.speechService?.createNextChunkRunDirectory) {
      return this.speechService.createNextChunkRunDirectory(projectContext).chunkDirectory;
    }

    const chunksRoot = path.join(projectContext.projectDirectory, 'audio', 'chunks');
    fs.mkdirSync(chunksRoot, { recursive: true });
    const chunkDir = path.join(chunksRoot, `chunk_${Date.now()}`);
    fs.mkdirSync(chunkDir, { recursive: true });
    return chunkDir;
  }

  resolveProfile(nodeData = {}, inputs = {}) {
    if (isPlainObject(inputs.profile)) {
      return inputs.profile;
    }
    if (isPlainObject(nodeData.profile)) {
      return nodeData.profile;
    }

    const profileName = String(
      (typeof inputs.profile === 'string' ? inputs.profile : '') ||
        nodeData.profileName ||
        '',
    ).trim();

    if (this.speechService?.resolveProfileFallback) {
      return this.speechService.resolveProfileFallback(
        profileName ? { profileName } : {},
      );
    }

    return profileName ? { profileName } : {};
  }

  resolveScenario(nodeData = {}, inputs = {}) {
    if (isPlainObject(inputs.scenario)) {
      return inputs.scenario;
    }
    if (isPlainObject(nodeData.scenarioSnapshot)) {
      return nodeData.scenarioSnapshot;
    }

    const scenarioId = String(nodeData.scenarioId || '').trim();
    if (!scenarioId) {
      throw new Error(
        `Block "${nodeData.label || 'Run Scenario'}" chưa chọn kịch bản (scenarioId).`,
      );
    }

    if (!this.scenarioLibraryService?.getScenario) {
      throw new Error('ScenarioLibraryService chưa sẵn sàng để nạp kịch bản.');
    }

    return this.scenarioLibraryService.getScenario(scenarioId);
  }

  resolveNodeInputs(nodeId, incoming, runtimeState, localOutputs = null) {
    const edges = incoming.get(nodeId) || [];
    const resolved = {};

    for (const edge of edges) {
      const sourceOutput =
        (localOutputs && localOutputs[edge.source]) ||
        runtimeState.nodeOutputs[edge.source];

      if (!sourceOutput || typeof sourceOutput !== 'object') {
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(sourceOutput, edge.sourceHandle)) {
        resolved[edge.targetHandle] = sourceOutput[edge.sourceHandle];
      }
    }

    return resolved;
  }

  updateNodeState(
    {
      instanceId,
      projectId,
      node,
      executionId,
      status,
      progress = undefined,
      output = undefined,
      error = undefined,
      metadata = {},
    },
  ) {
    const spec = getNodeSpec(node.type);
    const record = this.store.upsertWorkflowActivityState({
      instanceId,
      activityId: node.id,
      executionId: executionId || `${instanceId}:${node.id}`,
      type: node.type,
      name: String(node.data?.label || spec?.label || node.id),
      taskType: spec?.taskType || null,
      status,
      progress,
      output,
      error,
      metadata,
    });

    this.emitEvent('workflow.node.updated', {
      projectId,
      entityId: instanceId,
      payload: {
        instanceId,
        nodeId: node.id,
        executionId: record.executionId,
        status,
        progress,
        output,
        error,
      },
    });

    return record;
  }

  persistSnapshot(instanceId, definitionId, definitionVersion, runtimeState) {
    if (!definitionId || !definitionVersion) return null;
    try {
      return this.store.createWorkflowSnapshot({
        instanceId,
        definitionId,
        definitionVersion,
        engineState: {
          queue: runtimeState.queue,
          visitCounts: runtimeState.visitCounts,
          waitingNodeId: runtimeState.waitingNodeId || null,
        },
        workflowState: {
          variables: runtimeState.variables,
          nodeOutputs: runtimeState.nodeOutputs,
          displayOutputs: runtimeState.displayOutputs,
        },
      });
    } catch (error) {
      this.logger?.warn?.(
        `[GraphWorkflowEngine] Không thể lưu snapshot cho ${instanceId}: ${error.message}`,
      );
      return null;
    }
  }

  acquireGuard(projectContext, instanceId) {
    if (!this.executionGuard) return null;
    return this.executionGuard.acquire({
      projectId: projectContext.projectId,
      projectDirectory: projectContext.projectDirectory,
      kind: `workflow-graph:${instanceId}`,
    });
  }

  releaseRunLease(instanceId) {
    const active = this.activeRuns.get(instanceId);
    if (!active) return;
    if (active.lease && this.executionGuard) {
      this.executionGuard.release(active.lease);
      active.lease = null;
    }
  }

  /**
   * Bắt đầu thực thi một JSON Graph Workflow mới cho Project.
   */
  async start({
    projectContext,
    graph,
    definitionId = null,
    definitionVersion = null,
    inputVariables = {},
    actor = 'user-ui',
    origin = 'ui',
    awaitCompletion = false,
  }) {
    if (!projectContext?.projectId || !projectContext?.projectDirectory) {
      throw new Error('Workflow cần projectContext (projectId, projectDirectory).');
    }

    const validation = validateWorkflowGraph(graph, {
      taskExecutorRegistry: this.taskRunner.registry,
    });
    if (!validation.valid) {
      throw new Error(`Workflow Graph không hợp lệ: ${validation.errors.join('; ')}`);
    }

    const normalizedGraph = validation.graph;
    const existingActive = this.store.getActiveWorkflowInstanceByProject(
      projectContext.projectId,
    );
    if (existingActive) {
      throw new Error(
        `Project "${projectContext.projectId}" đang có workflow "${existingActive.instanceId}" ở trạng thái "${existingActive.status}".`,
      );
    }

    const instanceId = createId('wf');
    const lease = this.acquireGuard(projectContext, instanceId);
    const abortController = new AbortController();

    const startNode = normalizedGraph.nodes.find(
      (node) => node.type === FLOW_NODE_TYPES.START,
    );
    const mergedVariables = {
      ...(normalizedGraph.variables || {}),
      ...(startNode?.data?.variables || {}),
      ...(isPlainObject(inputVariables) ? inputVariables : {}),
    };

    const runtimeState = {
      graph: normalizedGraph,
      variables: mergedVariables,
      nodeOutputs: {},
      displayOutputs: {},
      visitCounts: {},
      queue: [startNode.id],
      waitingNodeId: null,
      audioRunDirectory: null,
    };

    try {
      this.store.transaction(() => {
        this.store.createWorkflowInstance({
          instanceId,
          projectId: projectContext.projectId,
          projectDirectory: projectContext.projectDirectory,
          definitionId,
          definitionVersion,
          status: 'running',
          metadata: {
            engine: 'json-graph-v1',
            actor,
            origin,
            graph: normalizedGraph,
            variables: mergedVariables,
          },
        });
      });
    } catch (error) {
      if (lease && this.executionGuard) {
        this.executionGuard.release(lease);
      }
      throw error;
    }

    this.emitEvent('workflow.instance.created', {
      projectId: projectContext.projectId,
      entityId: instanceId,
      origin,
      actorId: actor,
      payload: {
        instanceId,
        status: 'running',
      },
    });

    const runEntry = {
      abortController,
      lease,
      runtimeState,
      projectContext,
      definitionId,
      definitionVersion,
      completionPromise: null,
    };
    this.activeRuns.set(instanceId, runEntry);

    const completionPromise = this.driveExecution(instanceId).catch((error) => {
      this.logger?.error?.(
        `[GraphWorkflowEngine] Lỗi thực thi instance ${instanceId}:`,
        error,
      );
    });
    runEntry.completionPromise = completionPromise;

    if (awaitCompletion) {
      await completionPromise;
    }

    return this.getInstanceState(instanceId);
  }

  async driveExecution(instanceId) {
    const runEntry = this.activeRuns.get(instanceId);
    if (!runEntry) return null;

    const {
      abortController,
      runtimeState,
      projectContext,
      definitionId,
      definitionVersion,
    } = runEntry;
    const { graph } = runtimeState;
    const nodeMap = new Map(graph.nodes.map((node) => [node.id, node]));
    const { incoming, outgoing } = buildAdjacency(graph);

    try {
      while (runtimeState.queue.length > 0) {
        if (abortController.signal.aborted) {
          throw new Error('Workflow đã bị hủy bởi người dùng.');
        }

        const nodeId = runtimeState.queue.shift();
        const node = nodeMap.get(nodeId);
        if (!node) continue;

        const visitCount = (runtimeState.visitCounts[nodeId] || 0) + 1;
        if (visitCount > this.maxNodeVisits) {
          throw new Error(
            `Block "${node.data?.label || node.id}" vượt quá giới hạn lặp (${this.maxNodeVisits} lần).`,
          );
        }
        runtimeState.visitCounts[nodeId] = visitCount;

        const inputs = this.resolveNodeInputs(node.id, incoming, runtimeState);
        const execKey = `${instanceId}:${node.id}:v${visitCount}`;

        const outcome = await this.executeSingleNode({
          instanceId,
          projectContext,
          node,
          inputs,
          runtimeState,
          outgoing,
          incoming,
          executionId: execKey,
          signal: abortController.signal,
        });

        if (outcome.waiting) {
          runtimeState.waitingNodeId = node.id;
          this.store.transaction(() => {
            this.store.updateWorkflowInstanceStatus(instanceId, 'waiting', {
              metadata: {
                ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
                runtimeState: {
                  variables: runtimeState.variables,
                  nodeOutputs: runtimeState.nodeOutputs,
                  displayOutputs: runtimeState.displayOutputs,
                  visitCounts: runtimeState.visitCounts,
                  waitingNodeId: node.id,
                },
              },
            });
            this.store.replaceWaitingActivities(instanceId, [
              {
                activityId: node.id,
                executionId: execKey,
                type: node.type,
                name: String(node.data?.label || 'Human Review'),
                state: 'waiting',
                metadata: {
                  title: node.data?.title || node.data?.label || 'Duyệt nội dung',
                  instructions: node.data?.instructions || '',
                  allowEdit: node.data?.allowEdit !== false,
                  data: inputs.data ?? null,
                },
              },
            ]);
            this.persistSnapshot(
              instanceId,
              definitionId,
              definitionVersion,
              runtimeState,
            );
          });

          // Khi tạm dừng chờ người dùng duyệt, giải phóng AutomationExecutionGuard
          // để ứng dụng không bị khóa chuyển/đóng project.
          this.releaseRunLease(instanceId);

          this.emitEvent('workflow.task.waiting', {
            projectId: projectContext.projectId,
            entityId: instanceId,
            payload: {
              instanceId,
              nodeId: node.id,
              executionId: execKey,
            },
          });

          return this.getInstanceState(instanceId);
        }

        runtimeState.nodeOutputs[node.id] = outcome.outputs;

        const activePorts = outcome.activePorts || Object.keys(outcome.outputs);
        const nextEdges = (outgoing.get(node.id) || []).filter(
          (edge) =>
            !edge.sourceHandle ||
            activePorts.includes(edge.sourceHandle) ||
            edge.sourceHandle === 'output',
        );

        for (const edge of nextEdges) {
          if (!runtimeState.queue.includes(edge.target)) {
            runtimeState.queue.push(edge.target);
          }
        }

        this.persistSnapshot(
          instanceId,
          definitionId,
          definitionVersion,
          runtimeState,
        );
      }

      this.store.updateWorkflowInstanceStatus(instanceId, 'completed', {
        ended: true,
        metadata: {
          ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
          runtimeState: {
            variables: runtimeState.variables,
            nodeOutputs: runtimeState.nodeOutputs,
            displayOutputs: runtimeState.displayOutputs,
            visitCounts: runtimeState.visitCounts,
            waitingNodeId: null,
          },
        },
      });

      this.emitEvent('execution.completed', {
        projectId: projectContext.projectId,
        entityId: instanceId,
        payload: {
          instanceId,
          status: 'completed',
          displayOutputs: runtimeState.displayOutputs,
        },
      });
    } catch (error) {
      const isCancelled =
        abortController.signal.aborted ||
        error?.category === 'cancellation' ||
        error?.code === 'TASK_CANCELLED' ||
        String(error?.message || '').toLowerCase().includes('hủy');
      const terminalStatus = isCancelled ? 'cancelled' : 'failed';

      this.store.updateWorkflowInstanceStatus(instanceId, terminalStatus, {
        ended: true,
        error: {
          message: error.message || 'Workflow thất bại.',
          code: error.code || (isCancelled ? 'WORKFLOW_CANCELLED' : 'WORKFLOW_FAILED'),
        },
        metadata: {
          ...(this.store.getWorkflowInstance(instanceId)?.metadata || {}),
          runtimeState: {
            variables: runtimeState.variables,
            nodeOutputs: runtimeState.nodeOutputs,
            displayOutputs: runtimeState.displayOutputs,
            visitCounts: runtimeState.visitCounts,
            waitingNodeId: null,
          },
        },
      });

      this.emitEvent('execution.failed', {
        projectId: projectContext.projectId,
        entityId: instanceId,
        payload: {
          instanceId,
          status: terminalStatus,
          error: error.message,
        },
      });
    } finally {
      this.releaseRunLease(instanceId);
      const currentInstance = this.store.getWorkflowInstance(instanceId);
      if (!currentInstance || TERMINAL_STATUSES.has(currentInstance.status)) {
        this.activeRuns.delete(instanceId);
      }
    }

    return this.getInstanceState(instanceId);
  }

  async executeSingleNode({
    instanceId,
    projectContext,
    node,
    inputs,
    runtimeState,
    outgoing,
    incoming,
    executionId,
    signal,
    scope = {},
  }) {
    const projectId = projectContext.projectId;
    const inputPreview = summarizePreview(inputs);
    this.updateNodeState({
      instanceId,
      projectId,
      node,
      executionId,
      status: 'running',
      metadata: {
        inputPreview,
      },
    });

    try {
      let result;

      switch (node.type) {
        case FLOW_NODE_TYPES.START: {
          const safeVars = isPlainObject(runtimeState.variables)
            ? deepCloneJsonSafe(runtimeState.variables)
            : {};
          result = {
            outputs: {
              ...safeVars,
              trigger: true,
              variables: deepCloneJsonSafe(runtimeState.variables),
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.NOTE: {
          result = {
            outputs: {},
          };
          break;
        }

        case FLOW_NODE_TYPES.VARIABLE: {
          const variableName = String(node.data?.variableName || '').trim();
          const mode = node.data?.mode === 'get' ? 'get' : 'set';
          let value;
          if (mode === 'get') {
            value = variableName ? runtimeState.variables[variableName] : undefined;
          } else {
            value =
              inputs.value !== undefined
                ? inputs.value
                : node.data?.initialValue;
            if (variableName) {
              runtimeState.variables[variableName] = deepCloneJsonSafe(value);
            }
          }
          result = {
            outputs: { value },
          };
          break;
        }

        case FLOW_NODE_TYPES.TEMPLATE: {
          const text = renderTemplate(node.data?.template || '', {
            data: inputs.data,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: scope.index,
            outputs: runtimeState.nodeOutputs,
          });
          result = {
            outputs: { text },
          };
          break;
        }

        case FLOW_NODE_TYPES.EVALUATE: {
          const evaluated = evaluateExpression(node.data?.expression || 'data', {
            data: inputs.data !== undefined ? inputs.data : inputs.trigger,
            input: inputs,
            vars: runtimeState.variables,
            item: scope.item,
            index: scope.index,
            outputs: runtimeState.nodeOutputs,
          });
          result = {
            outputs: { result: evaluated },
          };
          break;
        }

        case FLOW_NODE_TYPES.CONDITION: {
          const passed = Boolean(
            evaluateExpression(node.data?.expression || 'Boolean(data)', {
              data: inputs.data !== undefined ? inputs.data : inputs.trigger,
              input: inputs,
              vars: runtimeState.variables,
              item: scope.item,
              index: scope.index,
              outputs: runtimeState.nodeOutputs,
            }),
          );
          const passPayload = inputs.data !== undefined ? inputs.data : true;
          result = {
            outputs: passed ? { true: passPayload } : { false: passPayload },
            activePorts: passed ? ['true'] : ['false'],
          };
          break;
        }

        case FLOW_NODE_TYPES.HUMAN_REVIEW: {
          this.updateNodeState({
            instanceId,
            projectId,
            node,
            executionId,
            status: 'waiting',
            metadata: {
              reviewData: inputs.data ?? null,
              inputPreview,
            },
          });
          return { waiting: true };
        }

        case FLOW_NODE_TYPES.DISPLAY: {
          const value = inputs.data ?? null;
          runtimeState.displayOutputs[node.id] = {
            nodeId: node.id,
            label: String(node.data?.label || 'Display'),
            format: node.data?.format || 'auto',
            data: deepCloneJsonSafe(value),
            updatedAt: new Date().toISOString(),
          };
          result = {
            outputs: { data: value },
          };
          break;
        }

        case FLOW_NODE_TYPES.SCENARIO: {
          const scenario = this.resolveScenario(node.data, inputs);
          const mergedValues = {
            ...runtimeState.variables,
            ...(isPlainObject(node.data?.values) ? node.data.values : {}),
            ...(isPlainObject(inputs.values)
              ? inputs.values
              : inputs.values !== undefined
                ? { feedback: String(inputs.values) }
                : {}),
          };

          const taskResult = await this.taskRunner.execute({
            executionId,
            idempotencyKey: executionId,
            taskType: getNodeSpec(node.type).taskType,
            projectContext,
            processInstanceId: instanceId,
            activityId: node.id,
            input: {
              scenario,
              values: mergedValues,
              model: node.data?.model,
              reasoning: node.data?.reasoning,
              mode: node.data?.mode || 'sequential',
              startAt: node.data?.startAt || 0,
              continueChatSession: node.data?.continueChatSession !== false,
              conversationKey: inputs.conversationKey || node.data?.conversationKey,
              manageGuard: false,
            },
            signal,
            reportProgress: (progress) => {
              this.updateNodeState({
                instanceId,
                projectId,
                node,
                executionId,
                status: 'running',
                progress,
              });
            },
          });

          const out = taskResult.output || {};
          result = {
            outputs: {
              script: out.scriptContent || '',
              outputs: out.outputReferences || [],
              conversationKey: out.conversationKey || null,
              runId: out.runId || null,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.SCRIPT_SPLIT: {
          const rawScript = inputs.script ?? inputs.trigger;
          const scriptText =
            typeof rawScript === 'string'
              ? rawScript
              : String(
                  rawScript?.scriptContent ||
                    rawScript?.script ||
                    rawScript?.text ||
                    node.data?.scriptText ||
                    '',
                );

          const splitOptions = {
            overlapLines: Number(node.data?.overlapLines) || 0,
            ...(Number(node.data?.charLimit) > 0
              ? { charLimit: Number(node.data.charLimit) }
              : {}),
            ...(Number(node.data?.chunkCount) > 0
              ? { chunkCount: Number(node.data.chunkCount) }
              : {}),
            ...(Array.isArray(node.data?.regexRules)
              ? { regexRules: node.data.regexRules }
              : {}),
          };

          const taskResult = await this.taskRunner.execute({
            executionId,
            idempotencyKey: executionId,
            taskType: getNodeSpec(node.type).taskType,
            projectContext,
            processInstanceId: instanceId,
            activityId: node.id,
            input: {
              scriptText,
              options: splitOptions,
            },
            signal,
            reportProgress: (progress) => {
              this.updateNodeState({
                instanceId,
                projectId,
                node,
                executionId,
                status: 'running',
                progress,
              });
            },
          });

          const out = taskResult.output || {};
          const splitChunks = Array.isArray(out.chunks) ? out.chunks : [];
          if (splitChunks.length === 0) {
            throw new Error(
              `Block "${node.data?.label || node.id}" không tách được chunk nào từ kịch bản (kiểm tra tên nhân vật / regexRules hoặc kết quả Scenario).`,
            );
          }
          result = {
            outputs: {
              chunks: splitChunks,
              totalChunks: Number(out.totalChunks) || splitChunks.length,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.TTS_CHUNK: {
          const chunk = isPlainObject(inputs.chunk)
            ? inputs.chunk
            : isPlainObject(scope.item)
              ? scope.item
              : null;

          if (!chunk) {
            throw new Error(
              `Block "${node.data?.label || node.id}" thiếu chunk đầu vào.`,
            );
          }

          if (!runtimeState.audioRunDirectory) {
            runtimeState.audioRunDirectory =
              this.createAudioRunDirectory(projectContext);
          }

          const profile = this.resolveProfile(node.data, inputs);
          const taskResult = await this.taskRunner.execute({
            executionId,
            idempotencyKey: executionId,
            taskType: getNodeSpec(node.type).taskType,
            projectContext,
            processInstanceId: instanceId,
            activityId: node.id,
            input: {
              chunk,
              profile,
              chunkDirectory: runtimeState.audioRunDirectory,
              model: node.data?.model,
              temperature: node.data?.temperature,
              manageGuard: false,
            },
            signal,
            reportProgress: (progress) => {
              this.updateNodeState({
                instanceId,
                projectId,
                node,
                executionId,
                status: 'running',
                progress,
              });
            },
          });

          const out = taskResult.output || {};
          result = {
            outputs: {
              asset: out.asset || null,
              audioPath: out.asset?.path || null,
              duration: out.asset?.duration ?? null,
              result: out.result || null,
            },
          };
          break;
        }

        case FLOW_NODE_TYPES.FOR_EACH: {
          const items = Array.isArray(inputs.items) ? inputs.items : [];
          const maxItems = Math.max(1, Math.min(500, Number(node.data?.maxItems) || 500));
          if (items.length > maxItems) {
            throw new Error(
              `ForEach vượt quá giới hạn tối đa ${maxItems} phần tử (nhận ${items.length}).`,
            );
          }

          const loopEdges = (outgoing.get(node.id) || []).filter(
            (edge) => edge.sourceHandle === 'item',
          );
          const bodyNodeIds = collectSubgraphNodes(loopEdges, outgoing);
          const continueOnError = Boolean(node.data?.continueOnError);
          const concurrency = Math.max(
            1,
            Math.min(2, Number(node.data?.concurrency) || 1),
          );

          const results = new Array(items.length);
          const errors = [];
          let completedCount = 0;

          if (items.length > 0 && bodyNodeIds.size > 0) {
            let nextIndex = 0;
            const workerCount = Math.min(concurrency, items.length);

            const runWorker = async () => {
              while (true) {
                if (signal.aborted) {
                  throw new Error('ForEach đã bị hủy.');
                }
                const currentIndex = nextIndex;
                nextIndex += 1;
                if (currentIndex >= items.length) break;

                const currentItem = items[currentIndex];
                try {
                  const iterationResult = await this.executeForEachIteration({
                    instanceId,
                    projectContext,
                    forEachNode: node,
                    loopEdges,
                    bodyNodeIds,
                    item: currentItem,
                    index: currentIndex,
                    runtimeState,
                    incoming,
                    outgoing,
                    signal,
                  });

                  results[currentIndex] = {
                    index: currentIndex,
                    status: 'completed',
                    output: iterationResult,
                  };
                } catch (iterError) {
                  const errInfo = {
                    index: currentIndex,
                    status: 'failed',
                    message: iterError.message,
                  };
                  results[currentIndex] = errInfo;
                  errors.push(errInfo);
                  if (!continueOnError) {
                    throw iterError;
                  }
                } finally {
                  completedCount += 1;
                  this.updateNodeState({
                    instanceId,
                    projectId,
                    node,
                    executionId,
                    status: 'running',
                    progress: {
                      completed: completedCount,
                      total: items.length,
                      message: `Đã xử lý ${completedCount}/${items.length} phần tử`,
                    },
                  });
                }
              }
            };

            await Promise.all(
              Array.from({ length: workerCount }, () => runWorker()),
            );
          }

          const donePayload = {
            items: results.map((entry) => entry?.output ?? null),
            results,
            errors,
            completedCount: results.filter((r) => r?.status === 'completed').length,
            totalCount: items.length,
          };

          result = {
            outputs: { done: donePayload },
            activePorts: ['done'],
          };
          break;
        }

        default:
          throw new Error(`Không hỗ trợ block type "${node.type}".`);
      }

      this.updateNodeState({
        instanceId,
        projectId,
        node,
        executionId,
        status: 'completed',
        output: result.outputs,
        metadata: {
          inputPreview,
        },
      });

      return result;
    } catch (error) {
      this.updateNodeState({
        instanceId,
        projectId,
        node,
        executionId,
        status: 'failed',
        error: {
          message: error.message,
          code: error.code || 'NODE_EXECUTION_FAILED',
        },
        metadata: {
          inputPreview,
        },
      });
      throw error;
    }
  }

  async executeForEachIteration({
    instanceId,
    projectContext,
    forEachNode,
    loopEdges,
    bodyNodeIds,
    item,
    index,
    runtimeState,
    incoming,
    outgoing,
    signal,
  }) {
    const nodeMap = new Map(runtimeState.graph.nodes.map((n) => [n.id, n]));
    const localOutputs = {
      [forEachNode.id]: {
        item,
      },
    };
    const localQueue = [];
    for (const edge of loopEdges) {
      if (!localQueue.includes(edge.target)) {
        localQueue.push(edge.target);
      }
    }

    let lastLeafOutput = item;

    while (localQueue.length > 0) {
      if (signal.aborted) {
        throw new Error('ForEach iteration đã bị hủy.');
      }

      const targetId = localQueue.shift();
      if (!bodyNodeIds.has(targetId)) continue;
      const targetNode = nodeMap.get(targetId);
      if (!targetNode) continue;

      const inputs = this.resolveNodeInputs(
        targetNode.id,
        incoming,
        runtimeState,
        localOutputs,
      );
      const iterExecId = `${instanceId}:${targetNode.id}:item-${index}`;

      const outcome = await this.executeSingleNode({
        instanceId,
        projectContext,
        node: targetNode,
        inputs,
        runtimeState,
        outgoing,
        incoming,
        executionId: iterExecId,
        signal,
        scope: { item, index },
      });

      localOutputs[targetNode.id] = outcome.outputs;
      lastLeafOutput = outcome.outputs;

      const activePorts = outcome.activePorts || Object.keys(outcome.outputs);
      const nextEdges = (outgoing.get(targetNode.id) || []).filter(
        (edge) =>
          bodyNodeIds.has(edge.target) &&
          (!edge.sourceHandle ||
            activePorts.includes(edge.sourceHandle) ||
            edge.sourceHandle === 'output'),
      );

      for (const edge of nextEdges) {
        if (!localQueue.includes(edge.target)) {
          localQueue.push(edge.target);
        }
      }
    }

    return lastLeafOutput;
  }

  /**
   * Hoàn thành Human Review để tiếp tục hoặc lặp lại Flow.
   */
  async completeUserTask({
    instanceId,
    nodeId,
    decision,
    feedback = '',
    editedData = undefined,
    actor = 'user-ui',
    submissionId = null,
    awaitCompletion = false,
  }) {
    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }
    if (instance.status !== 'waiting') {
      throw new Error(
        `Workflow "${instanceId}" đang ở trạng thái "${instance.status}", không phải waiting.`,
      );
    }

    if (submissionId) {
      const existingAction =
        this.store.getWorkflowUserActionBySubmissionId(submissionId);
      if (existingAction) {
        return this.getInstanceState(instanceId);
      }
    }

    const normalizedDecision = String(decision || '').trim().toLowerCase();
    if (normalizedDecision !== 'approve' && normalizedDecision !== 'reject') {
      throw new Error('Decision phải là "approve" hoặc "reject".');
    }

    const waitingActivities = this.store.listWaitingActivities(instanceId);
    const waitingNode = nodeId
      ? waitingActivities.find((w) => w.activityId === nodeId)
      : waitingActivities[0];
    if (!waitingNode) {
      throw new Error(`Không tìm thấy bước đang chờ duyệt cho "${instanceId}".`);
    }

    const savedGraph = instance.metadata?.graph;
    const savedRuntime = instance.metadata?.runtimeState;
    if (!savedGraph || !savedRuntime) {
      throw new Error(`Thiếu dữ liệu runtimeState để resume "${instanceId}".`);
    }

    const projectContext = instance.projectContext;
    const lease = this.acquireGuard(projectContext, instanceId);
    const abortController = new AbortController();

    const runtimeState = {
      graph: savedGraph,
      variables: { ...(savedRuntime.variables || {}) },
      nodeOutputs: { ...(savedRuntime.nodeOutputs || {}) },
      displayOutputs: { ...(savedRuntime.displayOutputs || {}) },
      visitCounts: { ...(savedRuntime.visitCounts || {}) },
      queue: [],
      waitingNodeId: null,
      audioRunDirectory: null,
    };

    const reviewPayload =
      editedData !== undefined
        ? editedData
        : waitingNode.metadata?.data ?? null;

    if (normalizedDecision === 'approve') {
      runtimeState.nodeOutputs[waitingNode.activityId] = {
        approved: reviewPayload,
      };
    } else {
      runtimeState.nodeOutputs[waitingNode.activityId] = {
        rejected: feedback || 'Cần chỉnh sửa lại nội dung.',
      };
    }

    const { outgoing } = buildAdjacency(savedGraph);
    const activePort = normalizedDecision === 'approve' ? 'approved' : 'rejected';
    const nextEdges = (outgoing.get(waitingNode.activityId) || []).filter(
      (edge) => edge.sourceHandle === activePort,
    );
    runtimeState.queue = nextEdges.map((e) => e.target);

    try {
      this.store.transaction(() => {
        this.store.createWorkflowUserAction({
          instanceId,
          activityId: waitingNode.activityId,
          executionId: waitingNode.executionId,
          actionType: 'human-review',
          decision: normalizedDecision,
          submissionId,
          actor,
          input: { feedback, hasEditedData: editedData !== undefined },
        });
        this.store.replaceWaitingActivities(instanceId, []);
        this.store.upsertWorkflowActivityState({
          instanceId,
          activityId: waitingNode.activityId,
          executionId: waitingNode.executionId,
          status: 'completed',
          output: runtimeState.nodeOutputs[waitingNode.activityId],
        });
        this.store.updateWorkflowInstanceStatus(instanceId, 'running');
      });
    } catch (error) {
      if (lease && this.executionGuard) {
        this.executionGuard.release(lease);
      }
      throw error;
    }

    this.emitEvent('workflow.task.completed', {
      projectId: projectContext.projectId,
      entityId: instanceId,
      actorId: actor,
      payload: {
        instanceId,
        nodeId: waitingNode.activityId,
        decision: normalizedDecision,
      },
    });

    const runEntry = {
      abortController,
      lease,
      runtimeState,
      projectContext,
      definitionId: instance.definitionId,
      definitionVersion: instance.definitionVersion,
      completionPromise: null,
    };
    this.activeRuns.set(instanceId, runEntry);

    const completionPromise = this.driveExecution(instanceId).catch((error) => {
      this.logger?.error?.(
        `[GraphWorkflowEngine] Lỗi resume instance ${instanceId}:`,
        error,
      );
    });
    runEntry.completionPromise = completionPromise;

    if (awaitCompletion) {
      await completionPromise;
    }

    return this.getInstanceState(instanceId);
  }

  async cancel(instanceId) {
    const active = this.activeRuns.get(instanceId);
    if (active) {
      active.abortController.abort(new Error('Workflow bị hủy theo yêu cầu.'));
      await active.completionPromise;
      return this.getInstanceState(instanceId);
    }

    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) {
      throw new Error(`Không tìm thấy workflow instance "${instanceId}".`);
    }

    if (instance.status === 'waiting') {
      this.store.transaction(() => {
        this.store.replaceWaitingActivities(instanceId, []);
        this.store.updateWorkflowInstanceStatus(instanceId, 'cancelled', {
          ended: true,
          error: {
            message: 'Workflow bị hủy khi đang chờ duyệt.',
            code: 'WORKFLOW_CANCELLED',
          },
        });
      });
      this.emitEvent('execution.failed', {
        projectId: instance.projectContext.projectId,
        entityId: instanceId,
        payload: {
          instanceId,
          status: 'cancelled',
        },
      });
    }

    return this.getInstanceState(instanceId);
  }

  getInstanceState(instanceId) {
    const instance = this.store.getWorkflowInstance(instanceId);
    if (!instance) return null;

    return {
      instance,
      nodeStates: this.store.listWorkflowActivityStates(instanceId),
      waitingTasks: this.store.listWaitingActivities(instanceId),
      userActions: this.store.listWorkflowUserActions(instanceId),
      displayOutputs: instance.metadata?.runtimeState?.displayOutputs || {},
    };
  }
}

module.exports = {
  GraphWorkflowEngine,
};
