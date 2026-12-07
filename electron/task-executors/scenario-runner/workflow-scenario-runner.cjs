'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { writeAtomicJson, writeAtomicFile } = require('../../atomic-file.cjs');
const {
  normalizeScenarioSteps,
  replaceVariables,
} = require('./helpers.cjs');
const {
  resolveProjectTextConfig,
  assertModelMatchesConversationProvider,
  extractTextProviderFromModel,
  normalizeTextProvider,
  normalizeReasoningOrEmpty,
} = require('../../project-text-model.cjs');
const {
  appendJsonFormatInstructionToPrompt,
} = require('../../workflow-graph/json-path.cjs');

function linkAbortSignals(externalSignal, internalController) {
  const onExternalAbort = () => {
    internalController.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      internalController.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return () => {
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };
}

function readSavedProjectConversation(projectDirectory) {
  if (!projectDirectory) return null;
  try {
    const projectJsonPath = path.join(projectDirectory, 'project.json');
    if (!fs.existsSync(projectJsonPath)) return null;
    const projectData = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    const scenarioRunnerSettings = projectData?.settings?.scenarioRunner;
    const conversationKey = String(
      scenarioRunnerSettings?.conversationKey ||
        projectData?.settings?.gatewayConversationKey ||
        '',
    ).trim();
    const conversationId = String(
      scenarioRunnerSettings?.conversationId ||
        projectData?.settings?.gatewayConversationId ||
        '',
    ).trim();

    if (!conversationKey && !conversationId) return null;
    return {
      conversationKey: conversationKey || null,
      conversationId: conversationId || null,
    };
  } catch {
    return null;
  }
}

function persistProjectConversation(
  projectDirectory,
  { conversationKey, conversationId },
) {
  if (!projectDirectory || (!conversationKey && !conversationId)) return;
  try {
    const projectJsonPath = path.join(projectDirectory, 'project.json');
    if (!fs.existsSync(projectJsonPath)) return;
    const projectData = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    if (!projectData.settings || typeof projectData.settings !== 'object') {
      projectData.settings = {};
    }
    if (
      !projectData.settings.scenarioRunner ||
      typeof projectData.settings.scenarioRunner !== 'object'
    ) {
      projectData.settings.scenarioRunner = {};
    }
    if (conversationKey) {
      projectData.settings.scenarioRunner.conversationKey = conversationKey;
      projectData.settings.gatewayConversationKey = conversationKey;
    }
    if (conversationId) {
      projectData.settings.scenarioRunner.conversationId = conversationId;
      projectData.settings.gatewayConversationId = conversationId;
    }
    writeAtomicJson(projectJsonPath, projectData);
  } catch {
    // Bỏ qua lỗi ghi bổ sung vào project.json
  }
}

function clearSavedProjectConversation(projectDirectory) {
  if (!projectDirectory) return;
  try {
    const projectJsonPath = path.join(projectDirectory, 'project.json');
    if (!fs.existsSync(projectJsonPath)) return;
    const projectData = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    if (projectData?.settings?.scenarioRunner) {
      delete projectData.settings.scenarioRunner.conversationKey;
      delete projectData.settings.scenarioRunner.conversationId;
    }
    if (projectData?.settings) {
      delete projectData.settings.gatewayConversationKey;
      delete projectData.settings.gatewayConversationId;
    }
    writeAtomicJson(projectJsonPath, projectData);
  } catch {
    // ignore
  }
}

class WorkflowScenarioRunner {
  /**
   * Thực thi kịch bản multi-step qua HTTP API `/v2/responses` của Web Gateway.
   */
  constructor({
    webGatewayService,
    projectManager,
    projectFileService,
    executionGuard,
    conversationService = null,
    logger = console,
  } = {}) {
    this.webGatewayService = webGatewayService || null;
    this.projectManager = projectManager || null;
    this.projectFileService = projectFileService || null;
    this.executionGuard = executionGuard || null;
    this.conversationService = conversationService || null;
    this.logger = logger;

    this.activeRuns = new Map();
    this.lastRun = null;
    this.projectConversations = new Map();
  }

  get activeRun() {
    const firstEntry = this.activeRuns.values().next().value;
    return firstEntry?.run || null;
  }

  getLastRun() {
    const activeProject = this.projectManager?.getActiveProject?.();
    if (activeProject?.id) {
      if (this.lastRun?.projectContext?.projectId === activeProject.id) {
        return { ...this.lastRun };
      }

      if (activeProject.projectDirectory) {
        const latestPath = path.join(
          activeProject.projectDirectory,
          '.podcast-studio',
          'scenario-runs',
          'latest.json',
        );
        try {
          if (fs.existsSync(latestPath)) {
            const parsed = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
            if (parsed && typeof parsed === 'object') {
              this.lastRun = parsed;
              return { ...parsed };
            }
          }
        } catch {
          // Bỏ qua manifest lỗi định dạng
        }
      }

      return null;
    }

    return this.lastRun ? { ...this.lastRun } : null;
  }

  async runScenario(options) {
    const manageGuardOption = options?.manageGuard !== false;
    if (manageGuardOption && this.activeRuns.size > 0) {
      throw new Error('Một phiên Scenario đang chạy.');
    }

    if (!this.webGatewayService) {
      throw new Error(
        'WorkflowScenarioRunner cần webGatewayService để gọi POST /v2/responses.',
      );
    }

    const {
      scenario,
      projectContext,
      values = {},
      startAt = 0,
      mode = 'sequential',
      model,
      reasoning,
      sessionModel,
      sessionProvider,
      sessionReasoning,
      inputFingerprint,
      conversationKey: requestedConversationKey,
      conversationId: requestedConversationId,
      continueChatSession = true,
      persistProjectSession,
      isBatchSession = false,
      instanceId = null,
      nodeId = null,
      manageGuard = true,
      executionKey,
      signal,
      reportProgress,
      outputMode,
      outputSchemaText,
    } = options || {};

    const projectDirectory = String(
      projectContext?.projectDirectory || '',
    ).trim();
    const projectId = String(projectContext?.projectId || '').trim();

    if (!projectDirectory || !projectId) {
      throw new Error(
        'Project Context (projectId, projectDirectory) là bắt buộc để thực thi Scenario.',
      );
    }

    const allSteps = normalizeScenarioSteps(scenario);
    if (allSteps.length === 0) {
      throw new Error(
        `Kịch bản "${scenario?.title || 'Chưa đặt tên'}" không có prompt nào để thực thi.`,
      );
    }

    const startIndex = Math.max(0, Number(startAt) || 0);
    const steps = allSteps.slice(startIndex);
    if (steps.length === 0) {
      throw new Error(
        `Vị trí bắt đầu (startAt=${startIndex}) vượt quá số bước của kịch bản (${allSteps.length}).`,
      );
    }

    let activeConversationKey = continueChatSession
      ? String(requestedConversationKey || '').trim() || null
      : null;
    let activeConversationId = continueChatSession
      ? String(requestedConversationId || '').trim() || null
      : null;
    let activeConversationUid = null;
    let existingConversationModel = null;
    let existingConversationReasoning = null;
    let usedSavedProjectConversation = false;
    const isPrimarySession =
      persistProjectSession !== undefined
        ? Boolean(persistProjectSession)
        : Boolean(continueChatSession);

    if (continueChatSession && !activeConversationKey && !activeConversationId) {
      const primaryConv = this.conversationService?.getPrimaryConversation?.(projectContext);
      if (primaryConv) {
        activeConversationUid = primaryConv.conversationUid;
        activeConversationKey = primaryConv.gatewayConversationKey || null;
        activeConversationId = primaryConv.gatewayConversationId || null;
        existingConversationModel = primaryConv.model || null;
        existingConversationReasoning = primaryConv.reasoning || null;
        usedSavedProjectConversation = Boolean(activeConversationKey || activeConversationId);
      } else {
        const cached = this.projectConversations.get(projectId);
        if (cached) {
          activeConversationKey = cached.conversationKey || null;
          activeConversationId = cached.conversationId || null;
          usedSavedProjectConversation = Boolean(activeConversationKey || activeConversationId);
        } else {
          const saved = readSavedProjectConversation(projectDirectory);
          if (saved) {
            activeConversationKey = saved.conversationKey;
            activeConversationId = saved.conversationId;
            this.projectConversations.set(projectId, saved);
            usedSavedProjectConversation = Boolean(activeConversationKey || activeConversationId);
          }
        }
      }
    }

    if ((activeConversationKey || activeConversationId) && !existingConversationModel) {
      try {
        const existingConv = this.conversationService?.getConversation?.(projectContext, {
          conversationUid: activeConversationUid || null,
          gatewayConversationKey: activeConversationKey || null,
        })?.conversation;
        if (existingConv) {
          existingConversationModel = existingConv.model || null;
          existingConversationReasoning = existingConv.reasoning || null;
        }
      } catch {
        // Bỏ qua lỗi tra cứu bổ sung
      }
    }

    const runId = `wf-run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const runsDir = path.join(
      projectDirectory,
      '.podcast-studio',
      'scenario-runs',
      runId,
    );
    const outputsDir = path.join(runsDir, 'outputs');
    fs.mkdirSync(outputsDir, { recursive: true });

    let executionLease = null;
    if (manageGuard && this.executionGuard) {
      executionLease = this.executionGuard.acquire({
        projectId,
        projectDirectory,
        kind: 'workflow-scenario',
      });
    }

    const internalAbort = new AbortController();
    const unlinkAbort = linkAbortSignals(signal, internalAbort);

    const createdAt = new Date().toISOString();
    const outputs = [];
    const tasksMap = Object.fromEntries(
      steps.map((step) => [
        String(step.sequence),
        {
          taskId: `step-${step.sequence}`,
          sequence: step.sequence,
          label: step.label,
          prompt: step.prompt,
          status: 'pending',
          attempt: 1,
        },
      ]),
    );
    const latestManifestPath = path.join(
      projectDirectory,
      '.podcast-studio',
      'scenario-runs',
      'latest.json',
    );
    const buildManifest = (status, extra = {}) => ({
      schemaVersion: 2,
      runId,
      scenarioName: scenario?.title || 'Kịch bản Workflow',
      inputFingerprint: inputFingerprint || undefined,
      status,
      mode,
      model: extra.model ?? model ?? null,
      conversationKey: activeConversationKey,
      conversationId: activeConversationId,
      conversationUid: activeConversationUid,
      projectContext,
      values,
      tasks: tasksMap,
      outputs: outputs.map((o) => ({
        sequence: o.sequence,
        label: o.label,
        content: o.content,
        outputFile: o.outputFile,
      })),
      createdAt,
      updatedAt: new Date().toISOString(),
      ...extra,
    });

    const runRecord = {
      runId,
      scenarioName: scenario?.title || 'Kịch bản Workflow',
      status: 'running',
      model: model || null,
      conversationKey: activeConversationKey,
      conversationId: activeConversationId,
      projectContext,
      steps,
      outputs: [],
      createdAt,
    };
    this.activeRuns.set(runId, {
      run: runRecord,
      abortController: internalAbort,
      executionKey: executionKey ? String(executionKey) : null,
    });

    const initialManifest = buildManifest('running');
    writeAtomicJson(path.join(runsDir, 'manifest.json'), initialManifest);
    writeAtomicJson(latestManifestPath, initialManifest);

    reportProgress?.({
      runId,
      timestamp: createdAt,
      status: 'started',
      completed: 0,
      total: steps.length,
      conversationKey: activeConversationKey,
      conversationId: activeConversationId,
      message: `Bắt đầu thực thi ${steps.length} bước qua Gateway /v2/responses...`,
    });

    const projectTextConfig = resolveProjectTextConfig({
      projectContext,
      projectManager: this.projectManager,
      webGatewayService: this.webGatewayService,
    });
    const explicitModel = String(model || '').trim();
    const isContinuingSession = Boolean(activeConversationKey || activeConversationId);
    let currentStep = null;
    let resolvedModel = null;
    let resolvedReasoning = null;

    if (isContinuingSession) {
      const inheritedModel = String(
        sessionModel || existingConversationModel || '',
      ).trim();
      const inheritedReasoning =
        normalizeReasoningOrEmpty(sessionReasoning) ||
        normalizeReasoningOrEmpty(existingConversationReasoning);
      const lockedSessionProvider =
        normalizeTextProvider(sessionProvider) ||
        extractTextProviderFromModel(inheritedModel);

      if (explicitModel && lockedSessionProvider) {
        assertModelMatchesConversationProvider({
          lockedProvider: lockedSessionProvider,
          model: explicitModel,
          contextLabel: 'Run Scenario',
        });
      }

      resolvedModel = explicitModel || inheritedModel || projectTextConfig.textModel || null;
      resolvedReasoning =
        normalizeReasoningOrEmpty(reasoning) ||
        inheritedReasoning ||
        projectTextConfig.textReasoning;
    } else {
      resolvedModel = explicitModel || projectTextConfig.textModel || null;
      resolvedReasoning =
        normalizeReasoningOrEmpty(reasoning) || projectTextConfig.textReasoning;
    }

    try {
      for (let stepIdx = 0; stepIdx < steps.length; stepIdx += 1) {
        const step = steps[stepIdx];
        const isLastStep = stepIdx === steps.length - 1;
        currentStep = step;
        if (internalAbort.signal.aborted) {
          throw new Error('Scenario execution đã bị hủy.');
        }

        const taskEntry = tasksMap[String(step.sequence)];
        if (taskEntry) {
          taskEntry.status = 'running';
          taskEntry.startedAt = new Date().toISOString();
        }

        reportProgress?.({
          runId,
          timestamp: new Date().toISOString(),
          status: 'task-running',
          sequence: step.sequence,
          completed: outputs.length,
          total: steps.length,
          message: `Đang gửi prompt #${step.sequence}: ${step.label}`,
        });

        const renderedPrompt = replaceVariables(step.prompt, values, outputs);
        const resolvedOutputMode = outputMode || scenario?.outputMode;
        const resolvedOutputSchemaText =
          outputSchemaText !== undefined
            ? outputSchemaText
            : scenario?.outputSchemaText;
        const prompt = isLastStep
          ? appendJsonFormatInstructionToPrompt(
              renderedPrompt,
              resolvedOutputMode,
              resolvedOutputSchemaText,
            )
          : renderedPrompt;
        let response;
        try {
          response = await this.webGatewayService.runV2Response({
            model: resolvedModel || undefined,
            prompt,
            reasoning: resolvedReasoning,
            conversationKey: activeConversationKey || undefined,
            conversationId:
              !activeConversationKey && activeConversationId
                ? activeConversationId
                : undefined,
            signal: internalAbort.signal,
          });
        } catch (stepErr) {
          const canFallbackFreshSession =
            outputs.length === 0 &&
            usedSavedProjectConversation &&
            !internalAbort.signal.aborted &&
            stepErr?.code === 'GATEWAY_ADAPTER_ERROR';
          if (!canFallbackFreshSession) {
            throw stepErr;
          }
          // Hội thoại cũ của project có thể đã mất quyền/hết hạn trên AI Studio -> mở phiên mới sạch sẽ.
          const expiredKey = activeConversationKey;
          usedSavedProjectConversation = false;
          activeConversationKey = null;
          activeConversationId = null;
          this.projectConversations.delete(projectId);
          clearSavedProjectConversation(projectDirectory);
          if (this.conversationService && expiredKey) {
            try {
              this.conversationService.markConversationExpired(projectContext, {
                gatewayConversationKey: expiredKey,
              });
            } catch {
              // ignore
            }
          }
          response = await this.webGatewayService.runV2Response({
            model: resolvedModel || undefined,
            prompt,
            reasoning: resolvedReasoning,
            signal: internalAbort.signal,
          });
        }

        const prevConversationKey = activeConversationKey;
        resolvedModel = response.model || resolvedModel;
        if (response.conversationKey) {
          activeConversationKey = response.conversationKey;
        }
        if (response.conversationId) {
          activeConversationId = response.conversationId;
        }

        if (this.conversationService) {
          try {
            const recorded = this.conversationService.recordScenarioStep(projectContext, {
              gatewayConversationKey: activeConversationKey,
              gatewayConversationId: activeConversationId,
              previousGatewayKey: prevConversationKey,
              title: scenario?.title || 'Chạy kịch bản AI',
              kind: isBatchSession ? 'batch' : 'standard',
              model: resolvedModel,
              reasoning: resolvedReasoning,
              prompt,
              responseText: response.outputText,
              responseId: response.id || null,
              runId,
              stepSequence: step.sequence,
              stepLabel: step.label,
              instanceId,
              nodeId,
              isPrimarySession: isPrimarySession && !isBatchSession,
              setPrimaryIfMissing: false,
            });
            if (recorded?.conversationUid) {
              activeConversationUid = recorded.conversationUid;
            }
          } catch (recordErr) {
            this.logger?.warn?.(
              `[WorkflowScenarioRunner] Không thể ghi lịch sử conversation vào SQLite: ${recordErr.message}`,
            );
          }
        }

        const content = response.outputText;
        const outputFile = path.join(
          outputsDir,
          `step_${String(step.sequence).padStart(3, '0')}.md`,
        );
        writeAtomicFile(outputFile, content);

        const stepCompletedAt = new Date().toISOString();
        if (taskEntry) {
          taskEntry.status = 'completed';
          taskEntry.outputFile = outputFile;
          taskEntry.completedAt = stepCompletedAt;
        }

        const stepRecord = {
          sequence: step.sequence,
          label: step.label,
          content,
          outputFile,
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
        };
        outputs.push(stepRecord);
        runRecord.outputs = [...outputs];
        runRecord.conversationKey = activeConversationKey;
        runRecord.conversationId = activeConversationId;

        reportProgress?.({
          runId,
          timestamp: stepCompletedAt,
          status: 'task-completed',
          sequence: step.sequence,
          completed: outputs.length,
          total: steps.length,
          result: content,
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
          message: `Hoàn tất bước #${step.sequence}: ${step.label}`,
        });
      }

      const scriptDir = path.join(projectDirectory, 'script');
      fs.mkdirSync(scriptDir, { recursive: true });
      const projectScriptFile = path.join(scriptDir, 'generated.md');
      const finalContent = outputs.map((o) => o.content).join('\n\n---\n\n');
      writeAtomicFile(projectScriptFile, finalContent);

      const completedAt = new Date().toISOString();
      const manifest = buildManifest('completed', {
        model: resolvedModel,
        projectOutputs: [
          {
            outputKey: 'generated-script',
            key: 'generated-script',
            resolvedPath: projectScriptFile,
            relativePath: path.relative(projectDirectory, projectScriptFile),
          },
        ],
        updatedAt: completedAt,
        completedAt,
      });

      const manifestPath = path.join(runsDir, 'manifest.json');
      writeAtomicJson(manifestPath, manifest);
      writeAtomicJson(latestManifestPath, manifest);

      runRecord.status = 'completed';
      this.lastRun = manifest;

      const shouldPersistProjectConversation =
        persistProjectSession !== undefined
          ? Boolean(persistProjectSession)
          : Boolean(continueChatSession);

      if (shouldPersistProjectConversation && (activeConversationKey || activeConversationId)) {
        this.projectConversations.set(projectId, {
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
        });
        persistProjectConversation(projectDirectory, {
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
        });
      }

      const latestContent =
        outputs[outputs.length - 1]?.content || finalContent;
      reportProgress?.({
        runId,
        timestamp: completedAt,
        status: 'completed',
        completed: outputs.length,
        total: steps.length,
        result: latestContent,
        conversationKey: activeConversationKey,
        conversationId: activeConversationId,
        message: `Hoàn thành ${outputs.length}/${steps.length} bước kịch bản.`,
      });

      const outputReferences = [
        {
          kind: 'project-output',
          outputKey: 'generated-script',
          path: projectScriptFile,
        },
      ];

      return {
        runId,
        status: 'completed',
        outputReferences,
        manifest,
        scriptContent: finalContent,
        scriptPath: projectScriptFile,
        model: resolvedModel,
        reasoning: resolvedReasoning,
        conversationKey: activeConversationKey,
        conversationId: activeConversationId,
        conversationUid: activeConversationUid,
      };
    } catch (error) {
      const isCancelled = internalAbort.signal.aborted;
      const terminalStatus = isCancelled ? 'cancelled' : 'failed';

      if (currentStep && tasksMap[String(currentStep.sequence)]) {
        const currentTask = tasksMap[String(currentStep.sequence)];
        if (currentTask.status !== 'completed') {
          currentTask.status = terminalStatus;
          currentTask.lastError = error.message;
        }
      }

      const failedManifest = buildManifest(terminalStatus, {
        model: resolvedModel,
        error: error.message,
      });
      try {
        writeAtomicJson(path.join(runsDir, 'manifest.json'), failedManifest);
        writeAtomicJson(latestManifestPath, failedManifest);
      } catch {
        // Bỏ qua lỗi phụ khi ghi manifest lỗi
      }
      this.lastRun = failedManifest;

      runRecord.status = terminalStatus;
      runRecord.error = error.message;

      reportProgress?.({
        runId,
        timestamp: new Date().toISOString(),
        status: isCancelled ? 'cancelled' : 'error',
        sequence: currentStep?.sequence,
        completed: outputs.length,
        total: steps.length,
        error: error.message,
        message: error.message,
      });

      if (error?.statusCode === 404 || error?.statusCode === 409) {
        this.logger.warn?.(
          `[WorkflowScenarioRunner] Gateway error (${error.statusCode}) với conversationKey=${activeConversationKey || 'none'}: ${error.message}`,
        );
      }

      if (error?.code === 'GATEWAY_ADAPTER_ERROR') {
        this.projectConversations.delete(projectId);
        clearSavedProjectConversation(projectDirectory);
      }

      throw error;
    } finally {
      unlinkAbort();
      if (executionLease) {
        try {
          if (this.executionGuard) {
            this.executionGuard.release(executionLease);
          } else if (typeof executionLease.release === 'function') {
            executionLease.release();
          }
        } catch {
          // Bỏ qua lỗi release lease
        }
      }

      this.activeRuns.delete(runId);
    }
  }

  async startRun(options) {
    return this.runScenario(options);
  }

  hasActiveRun(targetKey = null) {
    if (!targetKey) {
      return this.activeRuns.size > 0;
    }
    const normalized = String(targetKey);
    for (const [id, entry] of this.activeRuns.entries()) {
      if (id === normalized || entry.executionKey === normalized) {
        return true;
      }
    }
    return false;
  }

  async stopRun(targetKey = null) {
    const reason = new Error('Scenario execution đã bị hủy bởi người dùng.');
    const normalized = targetKey ? String(targetKey) : null;
    for (const [id, entry] of this.activeRuns.entries()) {
      if (normalized && id !== normalized && entry.executionKey !== normalized) {
        continue;
      }
      entry.abortController.abort(reason);
      entry.run.status = 'cancelled';
    }

    return true;
  }

  async waitForIdle(timeoutMs = 15000, targetKey = null) {
    const deadline = Date.now() + timeoutMs;
    while (this.hasActiveRun(targetKey) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return !this.hasActiveRun(targetKey);
  }

  async dispose() {
    await this.stopRun();
  }
}

module.exports = {
  WorkflowScenarioRunner,
};
