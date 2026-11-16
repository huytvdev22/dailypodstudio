'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { writeAtomicJson, writeAtomicFile } = require('../../atomic-file.cjs');
const {
  normalizeScenarioSteps,
  replaceVariables,
} = require('./helpers.cjs');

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
    logger = console,
  } = {}) {
    this.webGatewayService = webGatewayService || null;
    this.projectManager = projectManager || null;
    this.projectFileService = projectFileService || null;
    this.executionGuard = executionGuard || null;
    this.logger = logger;

    this.activeRun = null;
    this.lastRun = null;
    this.abortController = null;
    this.projectConversations = new Map();
  }

  getLastRun() {
    return this.lastRun ? { ...this.lastRun } : null;
  }

  async runScenario(options) {
    if (this.activeRun) {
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
      model,
      reasoning,
      conversationKey: requestedConversationKey,
      conversationId: requestedConversationId,
      continueChatSession = true,
      signal,
      reportProgress,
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

    if (continueChatSession && !activeConversationKey && !activeConversationId) {
      const cached = this.projectConversations.get(projectId);
      if (cached) {
        activeConversationKey = cached.conversationKey || null;
        activeConversationId = cached.conversationId || null;
      } else {
        const saved = readSavedProjectConversation(projectDirectory);
        if (saved) {
          activeConversationKey = saved.conversationKey;
          activeConversationId = saved.conversationId;
          this.projectConversations.set(projectId, saved);
        }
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
    if (this.executionGuard) {
      executionLease = this.executionGuard.acquire({
        projectId,
        projectDirectory,
        kind: 'workflow-scenario',
      });
    }

    const internalAbort = new AbortController();
    this.abortController = internalAbort;
    const unlinkAbort = linkAbortSignals(signal, internalAbort);

    this.activeRun = {
      runId,
      scenarioName: scenario?.title || 'Kịch bản Workflow',
      status: 'running',
      model: model || null,
      conversationKey: activeConversationKey,
      conversationId: activeConversationId,
      projectContext,
      steps,
      outputs: [],
      createdAt: new Date().toISOString(),
    };

    reportProgress?.({
      status: 'running',
      message: `Bắt đầu thực thi ${steps.length} bước qua Gateway /v2/responses...`,
    });

    try {
      const outputs = [];
      let resolvedModel = model || null;

      for (const step of steps) {
        if (internalAbort.signal.aborted) {
          throw new Error('Scenario execution đã bị hủy.');
        }

        reportProgress?.({
          status: 'running',
          message: `Đang gửi prompt #${step.sequence}: ${step.label}`,
          sequence: step.sequence,
        });

        const prompt = replaceVariables(step.prompt, values, outputs);
        const response = await this.webGatewayService.runV2Response({
          model: resolvedModel || undefined,
          prompt,
          reasoning,
          conversationKey: activeConversationKey || undefined,
          conversationId:
            !activeConversationKey && activeConversationId
              ? activeConversationId
              : undefined,
          signal: internalAbort.signal,
        });

        resolvedModel = response.model || resolvedModel;
        if (response.conversationKey) {
          activeConversationKey = response.conversationKey;
        }
        if (response.conversationId) {
          activeConversationId = response.conversationId;
        }

        const content = response.outputText;
        const outputFile = path.join(
          outputsDir,
          `step_${String(step.sequence).padStart(3, '0')}.md`,
        );
        writeAtomicFile(outputFile, content);

        const stepRecord = {
          sequence: step.sequence,
          label: step.label,
          content,
          outputFile,
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
        };
        outputs.push(stepRecord);
        this.activeRun.outputs = [...outputs];
        this.activeRun.conversationKey = activeConversationKey;
        this.activeRun.conversationId = activeConversationId;

        reportProgress?.({
          status: 'running',
          message: `Hoàn tất bước #${step.sequence}: ${step.label}`,
          sequence: step.sequence,
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
        });
      }

      const scriptDir = path.join(projectDirectory, 'script');
      fs.mkdirSync(scriptDir, { recursive: true });
      const projectScriptFile = path.join(scriptDir, 'generated.md');
      const finalContent = outputs.map((o) => o.content).join('\n\n---\n\n');
      writeAtomicFile(projectScriptFile, finalContent);

      const completedAt = new Date().toISOString();
      const manifest = {
        schemaVersion: 2,
        runId,
        scenarioName: scenario?.title || 'Kịch bản Workflow',
        status: 'completed',
        model: resolvedModel,
        conversationKey: activeConversationKey,
        conversationId: activeConversationId,
        projectContext,
        outputs: outputs.map((o) => ({
          sequence: o.sequence,
          label: o.label,
          outputFile: o.outputFile,
        })),
        projectOutputs: [
          {
            outputKey: 'generated-script',
            key: 'generated-script',
            resolvedPath: projectScriptFile,
            relativePath: path.relative(projectDirectory, projectScriptFile),
          },
        ],
        createdAt: this.activeRun.createdAt,
        completedAt,
      };

      const manifestPath = path.join(runsDir, 'manifest.json');
      writeAtomicJson(manifestPath, manifest);

      this.activeRun.status = 'completed';
      this.lastRun = manifest;

      if (activeConversationKey || activeConversationId) {
        this.projectConversations.set(projectId, {
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
        });
        persistProjectConversation(projectDirectory, {
          conversationKey: activeConversationKey,
          conversationId: activeConversationId,
        });
      }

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
        conversationKey: activeConversationKey,
        conversationId: activeConversationId,
      };
    } catch (error) {
      if (this.activeRun) {
        this.activeRun.status = internalAbort.signal.aborted
          ? 'cancelled'
          : 'failed';
        this.activeRun.error = error.message;
      }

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

      this.abortController = null;
      this.activeRun = null;
    }
  }

  async startRun(options) {
    return this.runScenario(options);
  }

  async stopRun() {
    if (this.abortController) {
      this.abortController.abort(new Error('Scenario execution đã bị hủy bởi người dùng.'));
    }

    if (this.activeRun) {
      this.activeRun.status = 'cancelled';
    }

    return true;
  }

  async waitForIdle(timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (this.activeRun && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return !this.activeRun;
  }

  async dispose() {
    await this.stopRun();
  }
}

module.exports = {
  WorkflowScenarioRunner,
};
