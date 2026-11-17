'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');
const { buildSpeechExecutionPlan } = require('./ai-studio-speech-domain.cjs');
const { saveBase64ToWavFile } = require('./wav-parser.cjs');

function buildGeminiTtsPromptText(executionPlan, profile = {}) {
  const sections = [
    "Read the following transcript based on the audio profile and director's note.",
  ];

  const spk1Profile = String(profile?.audioProfile1 || '').trim();
  const spk2Profile = String(profile?.audioProfile2 || '').trim();
  if (spk1Profile || spk2Profile) {
    sections.push('', '# Audio Profile');
    if (spk1Profile) sections.push(`For Speaker 1: ${spk1Profile}`);
    if (spk2Profile) sections.push(`For Speaker 2: ${spk2Profile}`);
  }

  const spk1Note = String(profile?.directorNote1 || '').trim();
  const spk2Note = String(profile?.directorNote2 || '').trim();
  if (spk1Note || spk2Note) {
    sections.push('', "# Director's note");
    if (spk1Note) sections.push(`For Speaker 1: ${spk1Note}`);
    if (spk2Note) sections.push(`For Speaker 2: ${spk2Note}`);
  }

  if (executionPlan.scene) {
    sections.push('', '## Scene:', executionPlan.scene);
  }
  if (executionPlan.sampleContext) {
    sections.push('', '## Sample Context:', executionPlan.sampleContext);
  }
  sections.push('', '## Transcript:', executionPlan.normalizedTranscript);

  return sections.join('\n');
}

class SpeechGatewayService {
  /**
   * Quản lý hàng đợi sinh audio WAV qua Gateway TTS API (`/v1beta/models/:model:streamGenerateContent`).
   */
  constructor({
    webGatewayService,
    userDataPath,
    powerController = null,
    projectManager = null,
    projectFileService,
    speechProfileService = null,
    executionGuard = null,
    logger = console,
  } = {}) {
    if (!webGatewayService) {
      throw new Error('SpeechGatewayService cần webGatewayService.');
    }
    if (!projectFileService) {
      throw new Error('SpeechGatewayService cần projectFileService.');
    }

    this.webGatewayService = webGatewayService;
    this.userDataPath = userDataPath || '';
    this.powerController = powerController;
    this.projectManager = projectManager;
    this.projectFileService = projectFileService;
    this.speechProfileService = speechProfileService;
    this.executionGuard = executionGuard;
    this.logger = logger;

    this.mainWindow = null;
    this.taskQueue = [];
    this.activeWorkers = 0;
    this.activeTasks = new Set();
    this.activeDirectControllers = new Set();
    this.concurrency = 1;
    this.batchGeneration = 0;
    this.executionLease = null;
    this.executionContext = null;
    this.idleWaiters = new Set();
    this.chunkStatuses = new Map();
    this.metaLock = Promise.resolve();
    this.progressCallback = null;
  }

  attachWindow(mainWindow) {
    this.mainWindow = mainWindow;
  }

  emitProgress(payload) {
    this.progressCallback?.(payload);
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('studio:ai-studio-progress', payload);
    }
  }

  broadcastChunkStatus(sequence, status, message, result = null, error = null) {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('studio:chunk-status-changed', {
        sequence,
        status,
        message,
        result,
        error,
      });
    }
  }

  getProjectAudioPaths(projectContext = this.executionContext) {
    const activeProject = this.projectManager?.getActiveProject?.();
    const context =
      projectContext ||
      (activeProject
        ? this.projectFileService.createProjectContext(activeProject)
        : null);

    if (!context?.projectId || !context?.projectDirectory) {
      throw new Error('Chưa có dự án đang mở để lưu audio.');
    }

    const project =
      activeProject?.id === context.projectId
        ? activeProject
        : {
            id: context.projectId,
            name: context.projectId,
            projectDirectory: context.projectDirectory,
            paths: {},
          };
    const projectRoot = path.resolve(context.projectDirectory);
    const configuredChunksDirectory =
      project.paths?.chunkAudioDirectory || 'audio/chunks';
    const chunksRoot = path.resolve(projectRoot, configuredChunksDirectory);
    const relativeToProject = path.relative(projectRoot, chunksRoot);

    if (
      relativeToProject.startsWith('..') ||
      path.isAbsolute(relativeToProject)
    ) {
      throw new Error('Thư mục audio chunks nằm ngoài phạm vi dự án.');
    }

    const audioRoot = path.dirname(chunksRoot);
    return {
      project,
      projectRoot,
      audioRoot,
      chunksRoot,
      manifestPath: path.join(audioRoot, 'manifest.json'),
    };
  }

  createNextChunkRunDirectory(projectContext = this.executionContext) {
    const { chunksRoot } = this.getProjectAudioPaths(projectContext);
    fs.mkdirSync(chunksRoot, { recursive: true });

    const existingRunNumbers = fs
      .readdirSync(chunksRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name.match(/^chunk_(\d+)$/i))
      .filter(Boolean)
      .map((match) => Number(match[1]))
      .filter(Number.isFinite);
    const nextRunNumber =
      existingRunNumbers.length > 0 ? Math.max(...existingRunNumbers) + 1 : 1;
    const chunkDirectoryName = `chunk_${String(nextRunNumber).padStart(3, '0')}`;
    const chunkDirectory = path.join(chunksRoot, chunkDirectoryName);
    fs.mkdirSync(chunkDirectory, { recursive: true });

    return {
      chunkDirectory,
      chunkDirectoryName,
      runNumber: nextRunNumber,
    };
  }

  getLatestChunkRunDirectory(projectContext = this.executionContext) {
    const { chunksRoot } = this.getProjectAudioPaths(projectContext);
    fs.mkdirSync(chunksRoot, { recursive: true });

    const latestEntry = fs
      .readdirSync(chunksRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const match = entry.name.match(/^chunk_(\d+)$/i);
        return match
          ? { name: entry.name, number: Number(match[1]) }
          : null;
      })
      .filter(Boolean)
      .sort((left, right) => right.number - left.number)[0];

    return latestEntry ? path.join(chunksRoot, latestEntry.name) : null;
  }

  getNextAudioFile(sequence, chunkDirectory, projectContext = this.executionContext) {
    const numericSequence = Number(sequence);
    if (!Number.isInteger(numericSequence) || numericSequence <= 0) {
      throw new Error('Số thứ tự đoạn audio không hợp lệ.');
    }

    const { projectRoot } = this.getProjectAudioPaths(projectContext);
    const baseName = `audio${numericSequence}`;
    let version = 0;
    let fileName = `${baseName}.wav`;
    let filePath = path.join(chunkDirectory, fileName);

    while (fs.existsSync(filePath)) {
      version += 1;
      fileName = `${baseName}_${version}.wav`;
      filePath = path.join(chunkDirectory, fileName);
    }

    return {
      fileName,
      filePath,
      relativePath: path.relative(projectRoot, filePath).split(path.sep).join('/'),
      version,
    };
  }

  async saveProjectChunkResult(
    profile,
    chunkResult,
    projectContext = this.executionContext,
  ) {
    const saveOperation = this.metaLock
      .catch(() => {})
      .then(async () => {
        try {
          const { project, manifestPath } =
            this.getProjectAudioPaths(projectContext);
          const manifest = readJsonSafe(manifestPath, {
            schemaVersion: 1,
            projectId: project.id,
            createdAt: new Date().toISOString(),
            profile,
            totalChunks: 0,
            status: 'in-progress',
            results: [],
          });
          const idx = manifest.results.findIndex(
            (result) => result.sequence === chunkResult.sequence,
          );
          if (idx >= 0) {
            manifest.results[idx] = chunkResult;
          } else {
            manifest.results.push(chunkResult);
            manifest.results.sort((a, b) => a.sequence - b.sequence);
          }
          manifest.profile = profile;
          manifest.updatedAt = new Date().toISOString();
          manifest.totalChunks = Math.max(
            manifest.totalChunks || 0,
            manifest.results.length,
          );
          writeAtomicJson(manifestPath, manifest);
        } catch (metaErr) {
          this.logger.error?.(
            `[SpeechGatewayService] Failed to update audio manifest: ${metaErr.message}`,
          );
          metaErr.code = metaErr.code || 'AUDIO_MANIFEST_SAVE_FAILED';
          throw metaErr;
        }
      });

    this.metaLock = saveOperation;
    await saveOperation;
  }

  resolveProfileFallback(profile) {
    if (profile && (profile.InputValue1 || profile.Voice1)) {
      return profile;
    }

    if (this.speechProfileService?.resolveProfile) {
      return this.speechProfileService.resolveProfile(profile);
    }

    if (!this.userDataPath) return profile;
    const speechProfilesPath = path.join(
      this.userDataPath,
      'synced_speech_profiles.json',
    );
    const savedProfiles = readJsonSafe(speechProfilesPath, null);
    if (savedProfiles?.profiles) {
      const requestedName = String(profile?.profileName || '').trim();
      const activeName =
        requestedName || savedProfiles.activeProfileName || 'cdps';
      return (
        savedProfiles.profiles[activeName] ||
        Object.values(savedProfiles.profiles)[0] ||
        profile
      );
    }

    return profile;
  }

  async executeChunkSpeech({
    chunk,
    profile,
    chunkDirectory,
    projectContext,
    model,
    temperature,
    signal,
  }) {
    const executionPlan = buildSpeechExecutionPlan(profile, chunk.content);
    const promptText = buildGeminiTtsPromptText(executionPlan, profile);
    const speakers = [
      {
        speaker: 'Speaker 1',
        voice: executionPlan.speakerMap.speaker1.voice,
      },
      {
        speaker: 'Speaker 2',
        voice: executionPlan.speakerMap.speaker2.voice,
      },
    ];

    const ttsResponse = await this.webGatewayService.generateSpeech({
      model,
      text: promptText,
      temperature,
      speakers,
      signal,
    });

    const nextAudioFile = this.getNextAudioFile(
      chunk.sequence,
      chunkDirectory,
      projectContext,
    );
    const saveMeta = saveBase64ToWavFile(
      ttsResponse.audioBase64,
      nextAudioFile.filePath,
    );

    const chunkResult = {
      sequence: chunk.sequence,
      speaker: chunk.speaker,
      normalizedTranscript: executionPlan.normalizedTranscript,
      speakerMap: executionPlan.speakerMap,
      model: ttsResponse.model,
      chunkFileName: nextAudioFile.fileName,
      chunkFilePath: nextAudioFile.filePath,
      chunkRelativePath: nextAudioFile.relativePath,
      version: nextAudioFile.version,
      sizeBytes: saveMeta.sizeBytes,
      sizeFormatted: saveMeta.sizeFormatted,
      duration: saveMeta.duration,
      durationFormatted: saveMeta.durationFormatted,
    };

    await this.saveProjectChunkResult(profile, chunkResult, projectContext);

    this.logger.info?.(
      `[SpeechGatewayService] ✅ Saved audio for Chunk #${chunk.sequence} (${saveMeta.sizeFormatted}, ${saveMeta.durationFormatted}): ${nextAudioFile.filePath}`,
    );

    return chunkResult;
  }

  async enqueueChunkSpeech({
    chunk,
    profile,
    chunkDirectory,
    batchGeneration = this.batchGeneration,
    projectContext = this.executionContext,
    model,
    temperature,
    signal,
    awaitCompletion = false,
  }) {
    let acquiredForSingleChunk = false;

    if (!this.executionLease) {
      if (this.taskQueue.length > 0 || this.activeWorkers > 0) {
        throw new Error('Một phiên sinh audio đang chạy.');
      }

      if (!projectContext) {
        const activeProject = this.projectManager?.getActiveProject?.();
        projectContext = this.projectFileService.createProjectContext(activeProject);
      } else {
        projectContext = this.projectFileService.createProjectContext({
          id: projectContext.projectId,
          projectDirectory: projectContext.projectDirectory,
        });
      }

      this.executionLease = this.executionGuard?.acquire({
        ...projectContext,
        kind: 'audio',
      });
      this.executionContext = projectContext;
      acquiredForSingleChunk = true;
    } else if (!projectContext) {
      projectContext = this.executionContext;
    } else if (
      projectContext.projectId !== this.executionContext?.projectId ||
      projectContext.projectDirectory !== this.executionContext?.projectDirectory
    ) {
      throw new Error(
        'Project Context của audio chunk không khớp phiên automation đang chạy.',
      );
    }

    const seq = chunk.sequence;

    try {
      const targetProfile = this.resolveProfileFallback(profile);

      this.chunkStatuses.set(seq, {
        status: 'queued',
        message: 'Đã vào hàng đợi...',
      });
      this.broadcastChunkStatus(
        seq,
        'queued',
        'Đã xếp vào hàng đợi sinh voice qua Gateway...',
      );

      const abortController = new AbortController();
      let resolveCompletion;
      let rejectCompletion;
      const completionPromise = new Promise((resolve, reject) => {
        resolveCompletion = resolve;
        rejectCompletion = reject;
      });
      const externalAbortHandler = () => {
        abortController.abort();
      };

      if (signal?.aborted) {
        abortController.abort();
      } else {
        signal?.addEventListener('abort', externalAbortHandler, { once: true });
      }

      const taskItem = {
        chunk,
        profile: targetProfile,
        projectContext,
        chunkDirectory:
          chunkDirectory ||
          this.getLatestChunkRunDirectory(projectContext) ||
          this.createNextChunkRunDirectory(projectContext).chunkDirectory,
        model,
        temperature,
        abortController,
        batchGeneration,
        resolveCompletion,
        rejectCompletion,
        disposeExternalAbort: () => {
          signal?.removeEventListener('abort', externalAbortHandler);
        },
      };

      this.taskQueue.push(taskItem);
      void this.processQueue();

      if (awaitCompletion) {
        return await completionPromise;
      }

      completionPromise.catch(() => {});
      return { status: 'queued', sequence: seq };
    } catch (error) {
      if (acquiredForSingleChunk) {
        this.releaseExecutionOwnership();
      }
      throw error;
    }
  }

  async processQueue() {
    while (this.activeWorkers < this.concurrency && this.taskQueue.length > 0) {
      const task = this.taskQueue.shift();
      if (!task) break;

      this.activeWorkers += 1;
      this.activeTasks.add(task);

      this.runTask(task).finally(() => {
        this.activeWorkers = Math.max(0, this.activeWorkers - 1);
        this.activeTasks.delete(task);

        if (this.taskQueue.length > 0) {
          void this.processQueue();
        } else if (this.activeWorkers === 0) {
          if (task.batchGeneration === this.batchGeneration) {
            this.finishAllBatch();
          } else {
            for (const controller of this.activeDirectControllers) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }

    this.powerController?.stopBlock?.();
            this.releaseExecutionOwnership();
            this.resolveIdleWaiters();
          }
        }
      });
    }
  }

  async runTask(task) {
    const seq = task.chunk.sequence;

    this.chunkStatuses.set(seq, {
      status: 'rendering',
      message: `Đang gọi Gateway TTS cho Đoạn #${seq}...`,
    });
    this.broadcastChunkStatus(
      seq,
      'rendering',
      `Đang sinh Audio qua Gateway cho Đoạn #${seq} (${task.chunk.speaker || '2 Speakers'})...`,
    );

    try {
      const result = await this.executeChunkSpeech({
        chunk: task.chunk,
        profile: task.profile,
        chunkDirectory: task.chunkDirectory,
        projectContext: task.projectContext,
        model: task.model,
        temperature: task.temperature,
        signal: task.abortController.signal,
      });

      this.chunkStatuses.set(seq, { status: 'completed', result });
      this.broadcastChunkStatus(
        seq,
        'completed',
        `✅ Hoàn thành Đoạn #${seq}! Đã lưu ${result.chunkFileName}`,
        result,
      );
      this.emitProgress({
        status: 'chunk-completed',
        sequence: seq,
        message: `✅ Hoàn thành Đoạn #${seq}: ${result.chunkFileName}`,
        result,
      });
      task.resolveCompletion?.(result);
    } catch (err) {
      if (task.abortController.signal.aborted || err?.code === 'GATEWAY_ABORTED') {
        this.chunkStatuses.set(seq, { status: 'idle', message: 'Đã dừng' });
        this.broadcastChunkStatus(
          seq,
          'idle',
          `⏹ Đoạn #${seq} đã dừng theo yêu cầu.`,
        );
        const cancellationError = new Error(`Audio chunk #${seq} đã bị hủy.`);
        cancellationError.code = 'ERR_ABORTED';
        task.rejectCompletion?.(cancellationError);
      } else {
        const errorDetails = {
          message: err.message,
          code: err.code || 'AUDIO_GENERATION_FAILED',
          details: err.details || null,
          chunkSequence: seq,
        };

        this.logger.error?.(
          `[SpeechGatewayService] Failed to generate audio for Chunk #${seq} [${errorDetails.code}]: ${err.message}`,
        );
        this.chunkStatuses.set(seq, {
          status: 'error',
          error: err.message,
          errorDetails,
        });
        this.broadcastChunkStatus(
          seq,
          'error',
          `❌ Lỗi Đoạn #${seq} [${errorDetails.code}]: ${err.message}`,
          null,
          errorDetails,
        );
        err.details = err.details || errorDetails;
        task.rejectCompletion?.(err);
      }
    } finally {
      task.disposeExternalAbort?.();
    }
  }

  finishAllBatch() {
    for (const controller of this.activeDirectControllers) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }

    this.powerController?.stopBlock?.();

    this.emitProgress({
      status: 'all-completed',
      message: '🎉 Đã hoàn tất xử lý toàn bộ các đoạn audio!',
    });

    this.releaseExecutionOwnership();
    this.resolveIdleWaiters();
  }

  clearChunkStatuses() {
    this.chunkStatuses.clear();
    return true;
  }

  getAllChunkStatuses() {
    const statuses = {};
    for (const [seq, data] of this.chunkStatuses.entries()) {
      statuses[seq] = data;
    }
    return statuses;
  }

  async runBatchAutomation(
    { chunks, profile, concurrency = 1, model, temperature },
    onProgress,
  ) {
    if (!Array.isArray(chunks) || chunks.length === 0) {
      throw new Error('Danh sách audio chunk đang trống.');
    }

    if (
      this.executionLease ||
      this.taskQueue.length > 0 ||
      this.activeWorkers > 0
    ) {
      throw new Error('Một phiên sinh audio đang chạy.');
    }

    const activeProject = this.projectManager?.getActiveProject?.();
    const executionContext =
      this.projectFileService.createProjectContext(activeProject);
    const executionLease = this.executionGuard?.acquire({
      ...executionContext,
      kind: 'audio',
    });

    this.executionContext = executionContext;
    this.executionLease = executionLease;
    this.progressCallback = typeof onProgress === 'function' ? onProgress : null;
    this.concurrency = Math.max(1, Math.min(2, Number(concurrency) || 1));
    const batchGeneration = ++this.batchGeneration;

    this.powerController?.startBlock?.('Đang sinh Audio Podcast qua Web Gateway');

    try {
      const { chunkDirectory } =
        this.createNextChunkRunDirectory(executionContext);
      for (const chunk of chunks) {
        await this.enqueueChunkSpeech({
          chunk,
          profile,
          chunkDirectory,
          batchGeneration,
          projectContext: executionContext,
          model,
          temperature,
        });
      }
      return {
        status: 'queued',
        total: chunks.length,
        concurrency: this.concurrency,
      };
    } catch (error) {
      for (const controller of this.activeDirectControllers) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }

    this.powerController?.stopBlock?.();
      this.releaseExecutionOwnership();
      throw error;
    }
  }

  /**
   * Sinh 1 chunk audio trực tiếp (không đi qua hàng đợi nội bộ) để Graph Engine
   * tự điều phối concurrency và giữ AutomationExecutionGuard ở cấp Workflow.
   */
  async synthesizeChunk({
    chunk,
    profile,
    projectContext,
    chunkDirectory,
    model,
    temperature,
    signal,
  }) {
    const normalizedContext = projectContext
      ? this.projectFileService.createProjectContext({
          id: projectContext.projectId,
          projectDirectory: projectContext.projectDirectory,
        })
      : this.projectFileService.createProjectContext(
          this.projectManager?.getActiveProject?.(),
        );
    const targetProfile = this.resolveProfileFallback(profile);
    const resolvedChunkDirectory =
      chunkDirectory ||
      this.getLatestChunkRunDirectory(normalizedContext) ||
      this.createNextChunkRunDirectory(normalizedContext).chunkDirectory;

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) {
      controller.abort(signal?.reason);
    } else {
      signal?.addEventListener('abort', onExternalAbort, { once: true });
    }

    this.activeDirectControllers.add(controller);
    this.chunkStatuses.set(chunk.sequence, {
      status: 'running',
      message: 'Đang gọi Web Gateway TTS...',
    });

    try {
      const result = await this.executeChunkSpeech({
        chunk,
        profile: targetProfile,
        chunkDirectory: resolvedChunkDirectory,
        projectContext: normalizedContext,
        model,
        temperature,
        signal: controller.signal,
      });

      this.chunkStatuses.set(chunk.sequence, {
        status: 'completed',
        message: `Đã lưu (${result.durationFormatted})`,
        result,
      });

      return result;
    } catch (error) {
      this.chunkStatuses.set(chunk.sequence, {
        status: 'error',
        message: error.message,
      });
      throw error;
    } finally {
      signal?.removeEventListener('abort', onExternalAbort);
      this.activeDirectControllers.delete(controller);
      if (
        this.taskQueue.length === 0 &&
        this.activeWorkers === 0 &&
        this.activeDirectControllers.size === 0
      ) {
        this.resolveIdleWaiters();
      }
    }
  }

  async generateSingleChunk({
    chunk,
    profile,
    projectContext,
    model,
    temperature,
    signal,
  }) {
    const result = await this.enqueueChunkSpeech({
      chunk,
      profile,
      projectContext,
      model,
      temperature,
      signal,
      awaitCompletion: true,
    });

    const stopped = await this.waitForIdle(15000);
    if (!stopped) {
      throw new Error(
        `Audio chunk #${chunk?.sequence} đã tạo xong nhưng service chưa cleanup trong thời gian cho phép.`,
      );
    }

    return result;
  }

  async stopBatchAutomation() {
    this.batchGeneration += 1;

    const queuedTasks = this.taskQueue.splice(0);
    for (const task of queuedTasks) {
      const sequence = task.chunk.sequence;
      this.chunkStatuses.set(sequence, {
        status: 'idle',
        message: 'Đã hủy trước khi bắt đầu',
      });
      this.broadcastChunkStatus(
        sequence,
        'idle',
        `⏹ Đoạn #${sequence} đã được hủy trước khi bắt đầu.`,
      );
    }

    for (const task of this.activeTasks) {
      try {
        task.abortController.abort();
        this.chunkStatuses.set(task.chunk.sequence, {
          status: 'idle',
          message: 'Đang dừng',
        });
        this.broadcastChunkStatus(
          task.chunk.sequence,
          'idle',
          `⏹ Đang dừng Đoạn #${task.chunk.sequence}...`,
        );
      } catch {
        // ignore
      }
    }

    for (const controller of this.activeDirectControllers) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }

    this.powerController?.stopBlock?.();

    this.emitProgress({
      status: 'aborted',
      message: '⏹ Đã dừng hàng đợi tác vụ sinh audio.',
    });

    const stopped = await this.waitForIdle(15000);
    if (!stopped) {
      throw new Error(
        'Không thể xác nhận các tác vụ sinh audio đã dừng trong thời gian cho phép.',
      );
    }

    return true;
  }

  releaseExecutionOwnership() {
    this.executionGuard?.release?.(this.executionLease);
    this.executionLease = null;
    this.executionContext = null;
  }

  resolveIdleWaiters() {
    if (
      this.taskQueue.length > 0 ||
      this.activeWorkers > 0 ||
      this.activeDirectControllers.size > 0
    ) {
      return;
    }

    for (const resolve of this.idleWaiters) {
      resolve(true);
    }
    this.idleWaiters.clear();
  }

  isRunning() {
    return (
      this.taskQueue.length > 0 ||
      this.activeWorkers > 0 ||
      this.activeDirectControllers.size > 0 ||
      this.executionLease !== null
    );
  }

  async waitForIdle(timeoutMs = 15000) {
    if (
      this.taskQueue.length === 0 &&
      this.activeWorkers === 0 &&
      this.activeDirectControllers.size === 0
    ) {
      this.releaseExecutionOwnership();
      return true;
    }

    return new Promise((resolve) => {
      const onIdle = (result) => {
        clearTimeout(timeoutId);
        this.idleWaiters.delete(onIdle);
        if (result) this.releaseExecutionOwnership();
        resolve(result);
      };
      const timeoutId = setTimeout(() => onIdle(false), timeoutMs);
      this.idleWaiters.add(onIdle);
    });
  }

  getEpisodesList() {
    try {
      const { project, manifestPath } = this.getProjectAudioPaths();
      const manifest = readJsonSafe(manifestPath, null);
      if (!manifest?.results?.length) return [];

      return [
        {
          ...manifest,
          id: project.id,
          name: project.name,
        },
      ];
    } catch {
      return [];
    }
  }
}

module.exports = {
  SpeechGatewayService,
  buildGeminiTtsPromptText,
};
