const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { chromium } = require('playwright-core');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

const DEFAULT_URL = 'https://aistudio.google.com/prompts/new_chat';
const HISTORY_URL_PATTERN = /^https:\/\/aistudio\.google\.com\/prompts\/[a-zA-Z0-9_-]+(?:[/?#].*)?$/;
const OFFSCREEN_BOUNDS = { x: -10000, y: -10000, width: 1280, height: 800 };
const COMPOSER_SELECTORS = [
  'textarea[aria-label^="Start typing a prompt"]',
  'textarea[aria-label="Start typing a prompt"]',
  'textarea[aria-label="Type something or tab to choose an example prompt"]',
  'textarea[aria-label="Enter a prompt"]',
  'textarea[placeholder^="Start typing a prompt"]',
  'textarea[placeholder*="prompt"]',
  '[contenteditable="true"][role="textbox"]',
  '[contenteditable="true"][aria-label*="prompt"]',
];
const RESPONSE_SELECTORS = [
  'ms-chat-turn .model-prompt-container ms-text-chunk',
  'div.output-chunk',
];
const SCENARIO_WORKER_MARKER =
  '__DAILY_PODCAST_SCENARIO_WORKER_ID__';

function markScenarioWorkerPage(webContents, workerId) {
  const safeWorkerId = Math.max(1, Number(workerId) || 1);
  const markerScript = `
    globalThis.${SCENARIO_WORKER_MARKER} = ${safeWorkerId};
  `;

  const applyMarker = () => {
    if (!webContents || webContents.isDestroyed()) return;
    webContents.executeJavaScript(markerScript).catch(() => {});
  };

  webContents.on('dom-ready', applyMarker);
  applyMarker();
}

async function readScenarioWorkerId(page) {
  return page
    .evaluate(
      (markerName) => globalThis[markerName] ?? null,
      SCENARIO_WORKER_MARKER,
    )
    .catch(() => null);
}

function normalizeStudioUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value || value === DEFAULT_URL) return DEFAULT_URL;
  if (!HISTORY_URL_PATTERN.test(value)) {
    throw new Error('URL AI Studio không hợp lệ.');
  }
  return value;
}

function extractPromptText(question) {
  if (typeof question === 'string') return question;
  return String(question?.text || question?.prompt || '').trim();
}

function normalizeScenarioSteps(template) {
  const questions = Array.isArray(template?.questions) ? template.questions : [];
  const steps = questions
    .map((question, index) => ({
      sequence: index + 1,
      label: question?.label || question?.title || `Prompt ${index + 1}`,
      prompt: extractPromptText(question),
    }))
    .filter((step) => step.prompt);

  if (steps.length > 0) return steps;

  const prompt = String(template?.prompt || '').trim();
  return prompt
    ? [{ sequence: 1, label: template?.title || 'Prompt 1', prompt }]
    : [];
}

function replaceVariables(source, values, outputs) {
  return String(source || '').replace(/\$\{([^}]+)\}/g, (_match, rawKey) => {
    const key = String(rawKey || '').trim();
    if (key === 'previous_output') {
      return outputs.length > 0 ? outputs[outputs.length - 1].content : '';
    }

    const stepMatch = key.match(/^step_(\d+)_output$/);
    if (stepMatch) {
      const sequence = Number(stepMatch[1]);
      return outputs.find((item) => item.sequence === sequence)?.content || '';
    }

    return values[key] === undefined ? '' : String(values[key]);
  });
}

function safeFileName(value) {
  return String(value || 'scenario')
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'scenario';
}

function sortFingerprintValue(value) {
  if (Array.isArray(value)) {
    return value.map(sortFingerprintValue);
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([leftKey], [rightKey]) =>
          leftKey.localeCompare(rightKey),
        )
        .map(([key, nestedValue]) => [
          key,
          sortFingerprintValue(nestedValue),
        ]),
    );
  }

  return value;
}

function createRunFingerprint({
  scenario,
  projectTask,
  values,
  mode,
  workerCount,
  studioUrl,
}) {
  const fingerprintSource = sortFingerprintValue({
    scenario: {
      id: scenario?.id,
      title: scenario?.title,
      prompt: scenario?.prompt,
      questions: scenario?.questions,
    },
    projectTask: projectTask
      ? {
          id: projectTask.id,
          scenarioId: projectTask.scenarioId,
          inputMappings: projectTask.inputMappings,
          outputs: projectTask.outputs,
        }
      : null,
    values,
    mode: mode === 'parallel' ? 'parallel' : 'sequential',
    workerCount:
      mode === 'parallel'
        ? Math.max(1, Math.min(5, Number(workerCount) || 1))
        : 1,
    studioUrl: normalizeStudioUrl(studioUrl),
  });

  return crypto
    .createHash('sha256')
    .update(JSON.stringify(fingerprintSource))
    .digest('hex');
}

class ScenarioStudioHost {
  constructor({
    cdpPort,
    userDataPath,
    powerController,
    projectManager,
    projectFileService,
    executionGuard,
    logger = console,
  }) {
    this.cdpPort = cdpPort;
    this.userDataPath = userDataPath;
    this.powerController = powerController;
    this.projectManager = projectManager;
    this.projectFileService = projectFileService;
    this.executionGuard = executionGuard;
    this.logger = logger;

    this.mainWindow = null;
    this.views = new Map();
    this.pages = new Map();
    this.browser = null;
    this.activeTabId = 1;
    this.isHidden = false;
    this.colorScheme = 'dark';
    this.zoomFactor = 1;
    this.currentBounds = { x: 0, y: 0, width: 0, height: 0 };
    this.workerCount = 1;
    this.activeRun = null;
    this.activeRunPromise = null;
    this.executionLease = null;
    this.executionContext = null;
    this.abortRequested = false;
    this.workerProjectId = null;

    /*
     * Không lưu kết quả scenario dùng chung trong userData.
     * Mỗi project phải có kho phiên chạy riêng để project mới không đọc
     * nhầm kết quả, tiến độ và output của project trước.
     */
    this.legacyRunsDir = path.join(userDataPath, 'scenario-runs');
  }

  getRunsDir(projectContext = this.executionContext) {
    const projectDirectory = String(
      projectContext?.projectDirectory || '',
    ).trim();

    if (!projectDirectory) {
      const project = this.projectManager?.getActiveProject();
      if (!project?.projectDirectory) return null;
      return path.join(
        project.projectDirectory,
        '.podcast-studio',
        'scenario-runs',
      );
    }

    return path.join(
      projectDirectory,
      '.podcast-studio',
      'scenario-runs',
    );
  }

  resolveWorkflowTask(
    projectTaskId,
    project = this.projectManager?.getActiveProject(),
  ) {
    if (!projectTaskId) return null;

    const workflow = project?.workflow;
    const task = workflow?.tasks?.find(
      (candidate) => candidate.id === projectTaskId,
    );

    if (!task) {
      throw new Error(
        `Không tìm thấy tác vụ "${projectTaskId}" trong project hiện tại.`,
      );
    }

    if (task.enabled === false) {
      throw new Error(`Tác vụ "${task.name}" đang bị tắt.`);
    }

    return { project, workflow, task };
  }

  resolveProjectInputs(
    projectTaskId,
    manualValues = {},
    project = this.projectManager?.getActiveProject(),
    executionContext = this.executionContext,
  ) {
    const context = this.resolveWorkflowTask(
      projectTaskId,
      project,
    );
    if (!context) {
      return {
        values: { ...manualValues },
        resolvedInputs: {},
        task: null,
        workflow: null,
      };
    }

    const { workflow, task } = context;
    const values = {};
    const resolvedInputs = {};

    for (const [variableKey, mapping] of Object.entries(
      task.inputMappings || {},
    )) {
      const source = mapping?.source || 'manual';
      let value = '';
      let sourceLabel = source;

      if (source === 'project-variable') {
        const projectVariableKey = mapping.key || variableKey;
        value =
          workflow.variables?.[projectVariableKey] ??
          workflow.variableDefinitions?.[projectVariableKey]
            ?.defaultValue ??
          '';
        sourceLabel = `Biến dự án: ${projectVariableKey}`;
      } else if (
        source === 'project-file' ||
        source === 'project-file-path'
      ) {
        const fileDefinition = workflow.files?.[mapping.fileKey];
        if (!fileDefinition?.path) {
          throw new Error(
            `Chưa cấu hình file project cho \${${variableKey}}.`,
          );
        }

        if (source === 'project-file') {
          value = this.projectFileService.readTextFile(
            fileDefinition.path,
            executionContext,
          ).content;
          sourceLabel = `Nội dung file: ${fileDefinition.path}`;
        } else {
          value = this.projectFileService.resolveProjectPath(
            fileDefinition.path,
            executionContext,
          ).resolvedPath;
          sourceLabel = `Đường dẫn file: ${fileDefinition.path}`;
        }
      } else if (source === 'literal') {
        value = mapping.value ?? '';
        sourceLabel = 'Giá trị cố định';
      } else {
        value =
          manualValues[variableKey] ??
          mapping.defaultValue ??
          '';
        sourceLabel = 'Nhập tại bước 2';
      }

      values[variableKey] = String(value ?? '');
      resolvedInputs[variableKey] = {
        source,
        sourceLabel,
        hasValue: Boolean(String(value ?? '').trim()),
      };
    }

    return {
      values: {
        ...manualValues,
        ...values,
      },
      resolvedInputs,
      task,
      workflow,
    };
  }

  writeProjectOutputs(
    task,
    workflow,
    outputs,
    projectContext = this.executionContext,
  ) {
    if (!task || !workflow) return [];

    const writtenOutputs = [];
    const orderedOutputs = Array.isArray(outputs)
      ? outputs
          .slice()
          .sort((left, right) => left.sequence - right.sequence)
      : [];

    const appendPromptSuffix = (relativePath, sequence) => {
      const extension = path.extname(relativePath);
      const basePath = extension
        ? relativePath.slice(0, -extension.length)
        : relativePath;

      return `${basePath}-prompt-${sequence}${extension}`;
    };

    const writeOutputFile = (relativePath, content) => {
      const { resolvedPath, relativePath: safeRelativePath } =
        this.projectFileService.resolveProjectPath(
          relativePath,
          projectContext,
        );
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

      const tempPath = `${resolvedPath}.tmp`;
      fs.writeFileSync(tempPath, String(content ?? ''), 'utf8');
      fs.renameSync(tempPath, resolvedPath);

      return {
        relativePath: safeRelativePath,
        resolvedPath,
      };
    };

    for (const [outputKey, mapping] of Object.entries(
      task.outputs || {},
    )) {
      const fileDefinition = mapping?.fileKey
        ? workflow.files?.[mapping.fileKey]
        : null;
      const relativePath = String(
        mapping?.pathTemplate || fileDefinition?.path || '',
      ).trim();

      if (!relativePath) {
        throw new Error(
          `Đầu ra "${outputKey}" của tác vụ "${task.name}" chưa có đường dẫn file.`,
        );
      }

      orderedOutputs.forEach((output) => {
        const promptRelativePath = appendPromptSuffix(
          relativePath,
          output.sequence,
        );
        const writtenPrompt = writeOutputFile(
          promptRelativePath,
          output.content,
        );

        writtenOutputs.push({
          key: `${outputKey}-prompt-${output.sequence}`,
          ...writtenPrompt,
        });
      });

      /*
       * Giữ file đầu ra gốc chứa kết quả prompt cuối để không phá vỡ các
       * tác vụ phía sau đang tham chiếu đến đường dẫn đã cấu hình. Đồng thời
       * các file `-prompt-1`, `-prompt-2`, ... lưu đầy đủ từng kết quả.
       */
      const finalOutput = orderedOutputs.at(-1);
      if (finalOutput) {
        const writtenFinal = writeOutputFile(
          relativePath,
          finalOutput.content,
        );

        writtenOutputs.push({
          key: outputKey,
          ...writtenFinal,
        });
      }
    }

    return writtenOutputs;
  }

  attachView(mainWindow) {
    this.mainWindow = mainWindow;
  }

  async dispose() {
    this.abortRequested = true;
    for (const view of this.views.values()) {
      try {
        this.mainWindow?.contentView.removeChildView(view);
        view.webContents.close();
      } catch (_error) {
        // View có thể đã bị Electron giải phóng cùng cửa sổ.
      }
    }
    this.views.clear();
    this.pages.clear();
    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
    }
  }

  async ensureWorkers(count, targetUrl = DEFAULT_URL) {
    if (!this.mainWindow) throw new Error('ScenarioStudioHost chưa gắn với cửa sổ chính.');

    const { WebContentsView, session } = require('electron');
    const normalizedCount = Math.max(1, Math.min(5, Number(count) || 1));
    const url = normalizeStudioUrl(targetUrl);
    const studioSession = session.fromPartition('persist:google-ai-studio');
    const activeProject =
      this.projectManager?.getActiveProject();
    const activeProjectId = String(
      activeProject?.id || '',
    ).trim();

    if (!activeProjectId) {
      throw new Error(
        'Chưa có project đang mở để chuẩn bị Scenario Worker.',
      );
    }

    /*
     * WebContentsView sống ở Electron main process và không tự bị hủy khi
     * React chuyển sang project khác. Nếu project thay đổi, phải đóng toàn bộ
     * Worker cũ thay vì tái sử dụng trang, history và Playwright Page của
     * project trước.
     */
    if (
      this.workerProjectId &&
      this.workerProjectId !== activeProjectId
    ) {
      for (const view of this.views.values()) {
        try {
          this.mainWindow.contentView.removeChildView(view);
          if (!view.webContents.isDestroyed()) {
            view.webContents.close();
          }
        } catch (_error) {
          // Worker có thể đã được Electron giải phóng.
        }
      }

      this.views.clear();
      this.pages.clear();
      this.activeTabId = 1;
      this.workerCount = 1;
    }

    this.workerProjectId = activeProjectId;

    for (let workerId = 1; workerId <= normalizedCount; workerId += 1) {
      let view = this.views.get(workerId);

      if (!view || view.webContents.isDestroyed()) {
        view = new WebContentsView({
          webPreferences: {
            partition: 'persist:google-ai-studio',
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: false,
          },
        });

        view.webContents.setUserAgent(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        );
        view.webContents.setZoomFactor(this.zoomFactor);
        markScenarioWorkerPage(view.webContents, workerId);

        view.webContents.on('did-finish-load', () => {
          view.webContents.setZoomFactor(this.zoomFactor);
          void this.applyColorScheme(view);
        });
        view.webContents.on('did-navigate', () => {
          this.broadcastTabs();
        });
        view.webContents.on('did-navigate-in-page', () => {
          this.broadcastTabs();
        });

        this.mainWindow.contentView.addChildView(view);
        view.setBounds(OFFSCREEN_BOUNDS);
        view.setVisible(true);
        this.views.set(workerId, view);
      }

      /*
       * Worker tồn tại lâu hơn vòng đời của project. Vì vậy luôn đồng bộ URL
       * theo project hiện tại thay vì giữ trang của project trước.
       *
       * Với new_chat, luôn loadURL kể cả URL hiện tại cũng là new_chat:
       * Google AI Studio có thể giữ route/state của phiên cũ trong SPA và chỉ
       * tạo phiên sạch khi document được điều hướng lại.
       */
      const currentUrl = String(
        view.webContents.getURL() || '',
      ).trim();
      const mustNavigate =
        url === DEFAULT_URL || currentUrl !== url;

      if (mustNavigate) {
        this.pages.delete(workerId);
        await view.webContents.loadURL(url).catch((error) => {
          this.logger.warn(
            `[ScenarioStudioHost] Worker ${workerId} loadURL "${url}": ${error.message}`,
          );
          throw error;
        });
      }
    }

    for (const [workerId, view] of this.views.entries()) {
      if (workerId <= normalizedCount) continue;
      this.mainWindow.contentView.removeChildView(view);
      view.webContents.close();
      this.views.delete(workerId);
      this.pages.delete(workerId);
    }

    this.workerCount = normalizedCount;
    if (this.activeTabId > normalizedCount) this.activeTabId = 1;
    this.updateViewBounds();
    this.broadcastTabs();
    return this.getTabsState();
  }

  async connectPlaywright() {
    if (this.browser?.isConnected()) return this.browser;
    this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${this.cdpPort}`);
    return this.browser;
  }

  async resolveWorkerPages() {
    const browser = await this.connectPlaywright();
    const deadline = Date.now() + 25000;
    this.pages.clear();

    while (
      this.pages.size < this.views.size &&
      Date.now() < deadline
    ) {
      const pages = browser
        .contexts()
        .flatMap((context) => context.pages())
        .filter((page) =>
          page.url().includes('aistudio.google.com'),
        );

      for (const workerId of this.views.keys()) {
        if (this.pages.has(workerId)) continue;

        for (const page of pages) {
          if (
            (await readScenarioWorkerId(page)) === workerId
          ) {
            this.pages.set(workerId, page);
            break;
          }
        }
      }

      if (this.pages.size < this.views.size) {
        await new Promise((resolve) =>
          setTimeout(resolve, 250),
        );
      }
    }

    if (this.pages.size !== this.views.size) {
      const missingWorkerIds = Array.from(
        this.views.keys(),
      ).filter((workerId) => !this.pages.has(workerId));

      throw new Error(
        `Không thể ghép Playwright Page với Scenario Worker: ` +
          missingWorkerIds.join(', '),
      );
    }

    return this.pages;
  }

  setBounds(bounds) {
    this.currentBounds = {
      x: Math.max(0, Math.round(bounds?.x || 0)),
      y: Math.max(0, Math.round(bounds?.y || 0)),
      width: Math.max(0, Math.round(bounds?.width || 0)),
      height: Math.max(0, Math.round(bounds?.height || 0)),
    };
    this.updateViewBounds();
    return true;
  }

  updateViewBounds() {
    const { x, y, width, height } = this.currentBounds;
    const shouldHide = this.isHidden || width <= 10 || height <= 10;

    for (const [workerId, view] of this.views.entries()) {
      const isActive = workerId === this.activeTabId && !shouldHide;
      view.setBounds(isActive ? { x, y, width, height } : OFFSCREEN_BOUNDS);
      /*
       * WebContentsView là native child view của BrowserWindow, không tuân
       * theo display:none hoặc lifecycle của React. Chỉ chuyển bounds ra ngoài
       * màn hình vẫn có thể để Chromium compositor giữ surface cũ phía trên
       * menu khác. Đồng bộ cả visibility để view thực sự biến mất khi:
       * - người dùng bấm Ẩn;
       * - chuyển khỏi Scenario Runner;
       * - đóng Project và quay về Project Hub;
       * - viewport có kích thước không hợp lệ.
       */
      view.setVisible(isActive);
    }
  }

  switchTab(workerId) {
    this.activeTabId = Math.max(1, Math.min(this.workerCount, Number(workerId) || 1));
    this.updateViewBounds();
    this.broadcastTabs();
    return this.getTabsState();
  }

  setZoomFactor(rawZoomFactor) {
    const parsedZoomFactor = Number(rawZoomFactor);
    const safeZoomFactor = Number.isFinite(parsedZoomFactor)
      ? parsedZoomFactor
      : 1;

    this.zoomFactor = Math.max(
      0.5,
      Math.min(2, Math.round(safeZoomFactor * 10) / 10),
    );

    for (const view of this.views.values()) {
      if (!view.webContents.isDestroyed()) {
        view.webContents.setZoomFactor(this.zoomFactor);
      }
    }

    this.broadcastTabs();
    return {
      success: true,
      zoomFactor: this.zoomFactor,
      zoomPercent: Math.round(this.zoomFactor * 100),
    };
  }

  zoomIn() {
    return this.setZoomFactor(this.zoomFactor + 0.1);
  }

  zoomOut() {
    return this.setZoomFactor(this.zoomFactor - 0.1);
  }

  resetZoom() {
    return this.setZoomFactor(1);
  }

  setVisibility(visible) {
    this.isHidden = !visible;
    this.updateViewBounds();
    this.broadcastTabs();
    return this.getTabsState();
  }

  async reloadActive() {
    const view = this.views.get(this.activeTabId);
    if (view) await view.webContents.reload();
    return true;
  }

  async applyColorScheme(view) {
    if (!view || view.webContents.isDestroyed()) return;

    const debuggerApi = view.webContents.debugger;
    if (!debuggerApi.isAttached()) {
      debuggerApi.attach('1.3');
    }

    await debuggerApi.sendCommand('Emulation.setEmulatedMedia', {
      media: '',
      features: [
        {
          name: 'prefers-color-scheme',
          value: this.colorScheme,
        },
      ],
    });
  }

  async toggleColorScheme() {
    this.colorScheme =
      this.colorScheme === 'dark' ? 'light' : 'dark';

    await Promise.all(
      Array.from(this.views.values()).map(async (view) => {
        await this.applyColorScheme(view);
        await view.webContents.reload();
      }),
    );

    this.broadcastTabs();
    return this.getTabsState();
  }

  toggleDevTools() {
    const view = this.views.get(this.activeTabId);
    if (!view || view.webContents.isDestroyed()) {
      throw new Error('Worker hiện tại chưa được khởi tạo.');
    }

    if (view.webContents.isDevToolsOpened()) {
      view.webContents.closeDevTools();
      return {
        success: true,
        isDevToolsOpened: false,
        workerId: this.activeTabId,
      };
    }

    view.webContents.openDevTools({
      mode: 'detach',
      activate: true,
    });

    return {
      success: true,
      isDevToolsOpened: true,
      workerId: this.activeTabId,
    };
  }

  async navigate(url = DEFAULT_URL) {
    const safeUrl = normalizeStudioUrl(url);
    const view = this.views.get(this.activeTabId);
    if (!view) throw new Error('Worker hiện tại chưa được khởi tạo.');
    await view.webContents.loadURL(safeUrl);
    this.pages.delete(this.activeTabId);
    return true;
  }

  getTabsState() {
    const activeTasks = this.activeRun?.tasks || {};
    const activeView = this.views.get(this.activeTabId);
    return {
      activeTabId: this.activeTabId,
      isHidden: this.isHidden,
      colorScheme: this.colorScheme,
      zoomFactor: this.zoomFactor,
      zoomPercent: Math.round(this.zoomFactor * 100),
      currentUrl:
        activeView && !activeView.webContents.isDestroyed()
          ? activeView.webContents.getURL()
          : '',
      tabs: Array.from({ length: this.workerCount }, (_, index) => {
        const workerId = index + 1;
        const task = Object.values(activeTasks).find(
          (item) => item.workerId === workerId && item.status === 'running',
        );
        return {
          workerId,
          status: task ? 'busy' : 'idle',
          isCreated: this.views.has(workerId),
          currentTaskSequence: task?.sequence,
        };
      }),
    };
  }

  broadcastTabs() {
    this.mainWindow?.webContents.send('scenario:worker-tabs-updated', this.getTabsState());
  }

  emitProgress(payload) {
    this.mainWindow?.webContents.send('scenario:run-progress', {
      runId: this.activeRun?.runId,
      timestamp: new Date().toISOString(),
      ...payload,
    });
  }

  getRunPath(runId, projectContext = this.executionContext) {
    const runsDir = this.getRunsDir(projectContext);
    if (!runsDir) {
      throw new Error('Chưa có dự án đang mở để truy cập phiên chạy.');
    }

    return path.join(runsDir, safeFileName(runId), 'run.json');
  }

  async persistRun() {
    if (!this.activeRun) return;
    this.activeRun.updatedAt = new Date().toISOString();
    const runPath = this.getRunPath(
      this.activeRun.runId,
      this.activeRun.projectContext,
    );
    fs.mkdirSync(path.dirname(runPath), { recursive: true });
    await writeAtomicJson(runPath, this.activeRun);
  }

  getLastRun() {
    const runsDir = this.getRunsDir();
    if (!runsDir || !fs.existsSync(runsDir)) return null;

    const entries = fs.readdirSync(runsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const filePath = this.getRunPath(entry.name);
        return { filePath, stat: fs.existsSync(filePath) ? fs.statSync(filePath) : null };
      })
      .filter((entry) => entry.stat)
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);

    const latestRun = entries[0]
      ? readJsonSafe(entries[0].filePath, null)
      : null;

    if (
      latestRun &&
      !this.activeRun &&
      (latestRun.status === 'running' ||
        latestRun.status === 'stopping')
    ) {
      latestRun.status = 'cancelled';
      latestRun.completedAt = new Date().toISOString();
      latestRun.updatedAt = latestRun.completedAt;
      latestRun.error =
        'Phiên chạy trước đã bị gián đoạn khi ứng dụng đóng hoặc khởi động lại.';

      Object.values(latestRun.tasks || {}).forEach((task) => {
        if (
          task.status === 'running' ||
          task.status === 'pending'
        ) {
          task.status = 'cancelled';
          task.completedAt = latestRun.completedAt;
        }
      });

      writeAtomicJson(entries[0].filePath, latestRun);
    }

    return latestRun;
  }

  getLatestRunsByTask() {
    const runsDir = this.getRunsDir();
    if (!runsDir || !fs.existsSync(runsDir)) return {};

    const runs = fs
      .readdirSync(runsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const filePath = this.getRunPath(entry.name);
        if (!fs.existsSync(filePath)) return null;

        const run = readJsonSafe(filePath, null);
        const stat = fs.statSync(filePath);
        return run ? { run, modifiedAt: stat.mtimeMs } : null;
      })
      .filter(Boolean)
      .sort((left, right) => right.modifiedAt - left.modifiedAt);

    return runs.reduce((latestByTask, entry) => {
      const taskId = entry.run.projectTaskId;
      if (taskId && !latestByTask[taskId]) {
        latestByTask[taskId] = entry.run;
      }
      return latestByTask;
    }, {});
  }

  async waitForComposer(page) {
    const deadline = Date.now() + 60000;

    while (Date.now() < deadline) {
      for (const selector of COMPOSER_SELECTORS) {
        const candidates = page.locator(selector);
        const count = await candidates.count();

        for (let index = 0; index < count; index += 1) {
          const candidate = candidates.nth(index);
          if (
            await candidate
              .isVisible({ timeout: 250 })
              .catch(() => false)
          ) {
            return candidate;
          }
        }
      }

      await page.waitForTimeout(250);
    }

    throw new Error(
      'Không tìm thấy ô nhập prompt đang hiển thị trong Google AI Studio. ' +
        'Giao diện AI Studio có thể đã thay đổi hoặc trang chưa tải xong.',
    );
  }

  async submitPrompt(page, prompt) {
    const composer = await this.waitForComposer(page);
    await composer.fill(prompt);

    /*
     * Angular cập nhật trạng thái Run bất đồng bộ sau khi textarea thay đổi.
     * Nếu click ngay sau fill(), button vẫn có aria-disabled="true". Click
     * trong thời điểm này có thể tạo request với state chưa hoàn chỉnh và
     * Google AI Studio trả permission denied, trong khi thao tác tay chạy được.
     */
    await page.waitForFunction(
      (expectedPrompt) => {
        const composerElement = Array.from(
          document.querySelectorAll(
            'textarea, [contenteditable="true"][role="textbox"]',
          ),
        ).find((element) => {
          const value =
            element instanceof HTMLTextAreaElement
              ? element.value
              : element.textContent || '';
          return value === expectedPrompt;
        });
        const runButton = document.querySelector(
          'ms-run-button button:not(.stoppable)',
        );

        return Boolean(
          composerElement &&
            runButton &&
            !runButton.disabled &&
            runButton.getAttribute('aria-disabled') !== 'true',
        );
      },
      prompt,
      { timeout: 30000 },
    );

    const sendButton = page
      .locator('ms-run-button button:not(.stoppable)')
      .first();
    await sendButton.waitFor({
      state: 'visible',
      timeout: 30000,
    });
    await sendButton.click();
  }

  async waitForResponse(page, initialCount) {
    const responseLocator = page.locator(RESPONSE_SELECTORS.join(', '));
    const stopButton = page.locator('ms-run-button button.stoppable, ms-run-button button:has-text("Stop")').first();

    await page.waitForFunction(
      ({ selectors, count }) => {
        const responses = document.querySelectorAll(selectors);
        const stop = Array.from(document.querySelectorAll('ms-run-button button'))
          .some((button) => String(button.textContent || '').includes('Stop'));
        return responses.length > count || stop;
      },
      { selectors: RESPONSE_SELECTORS.join(', '), count: initialCount },
      { timeout: 60000 },
    );

    await stopButton.waitFor({ state: 'hidden', timeout: 600000 }).catch(() => {});
    await page.waitForTimeout(1200);

    const count = await responseLocator.count();
    if (count <= initialCount) throw new Error('Google AI Studio không trả về nội dung mới.');

    const latest = responseLocator.nth(count - 1);
    const content = String(await latest.innerText()).trim();
    if (!content) throw new Error('Nội dung phản hồi từ Google AI Studio rỗng.');
    return content;
  }

  async executeTask(workerId, task, values, outputs) {
    const page = this.pages.get(workerId);
    if (!page) throw new Error(`Không tìm thấy Playwright Page của Worker ${workerId}.`);

    const prompt = replaceVariables(task.prompt, values, outputs);
    if (!prompt.trim()) throw new Error(`Prompt #${task.sequence} rỗng sau khi thay biến.`);

    const responseLocator = page.locator(RESPONSE_SELECTORS.join(', '));
    const initialCount = await responseLocator.count();
    await this.submitPrompt(page, prompt);
    return this.waitForResponse(page, initialCount);
  }

  async startRun(options) {
    if (this.activeRunPromise || this.activeRun?.status === 'running') {
      throw new Error('Một phiên tạo kịch bản đang chạy.');
    }

    const {
      scenario,
      values = {},
      projectTaskId,
      startAt = 0,
      mode = 'sequential',
      workerCount = 1,
      studioUrl = DEFAULT_URL,
      projectContext: requestedProjectContext,
    } = options || {};

    const activeProject = this.projectManager?.getActiveProject();
    const activeProjectContext =
      this.projectFileService.createProjectContext(activeProject);
    const executionContext = requestedProjectContext
      ? this.projectFileService.createProjectContext({
          id: requestedProjectContext.projectId,
          projectDirectory:
            requestedProjectContext.projectDirectory,
        })
      : activeProjectContext;

    if (
      executionContext.projectId !==
        activeProjectContext.projectId ||
      executionContext.projectDirectory !==
        activeProjectContext.projectDirectory
    ) {
      throw new Error(
        'Project Context của Scenario Executor không khớp Project đang mở.',
      );
    }

    const projectContext = this.resolveProjectInputs(
      projectTaskId,
      values,
      activeProject,
      executionContext,
    );
    const runnerSettings =
      activeProject?.settings?.scenarioRunner &&
      typeof activeProject.settings.scenarioRunner ===
        'object'
        ? activeProject.settings.scenarioRunner
        : {};
    const savedHistoryUrl = String(
      runnerSettings.historyUrl || '',
    ).trim();
    const canContinueSavedSession =
      runnerSettings.continueSession === true &&
      HISTORY_URL_PATTERN.test(savedHistoryUrl) &&
      savedHistoryUrl !== DEFAULT_URL;

    /*
     * Không tin studioUrl từ renderer làm nguồn nghiệp vụ cuối cùng. Renderer
     * có thể còn state của project trước trong lúc chuyển project. Main
     * process luôn quyết định URL từ settings của project đang active:
     * - Có history hợp lệ và continueSession=true: tiếp tục phiên đó.
     * - Project mới hoặc history trống: bắt buộc mở /prompts/new_chat.
     */
    const projectStudioUrl = canContinueSavedSession
      ? savedHistoryUrl
      : DEFAULT_URL;

    const steps = normalizeScenarioSteps(scenario);
    if (steps.length === 0) throw new Error('Kịch bản không có prompt hợp lệ.');

    const selectedSteps = steps.filter((_step, index) => index >= Math.max(0, Number(startAt) || 0));
    const runId = `scenario_${Date.now()}`;
    const inputFingerprint = createRunFingerprint({
      scenario,
      projectTask: projectContext.task,
      values: projectContext.values,
      mode,
      workerCount,
      studioUrl: projectStudioUrl,
    });
    const tasks = Object.fromEntries(
      selectedSteps.map((step) => [
        String(step.sequence),
        {
          ...step,
          taskId: `step_${String(step.sequence).padStart(3, '0')}`,
          status: 'pending',
          attempt: 0,
        },
      ]),
    );
    const executionLease = this.executionGuard?.acquire({
      ...executionContext,
      kind: 'scenario',
    });

    this.activeRun = {
      schemaVersion: 1,
      runId,
      scenarioName: scenario?.title || 'Kịch bản chưa đặt tên',
      inputFingerprint,
      status: 'running',
      mode: mode === 'parallel' ? 'parallel' : 'sequential',
      workerCount: Math.max(1, Math.min(5, Number(workerCount) || 1)),
      studioUrl: projectStudioUrl,
      projectTaskId: projectContext.task?.id,
      projectTaskName: projectContext.task?.name,
      projectContext: executionContext,
      resolvedInputs: projectContext.resolvedInputs,
      projectOutputs: [],
      values: projectContext.values,
      tasks,
      outputs: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.executionContext = executionContext;
    this.executionLease = executionLease;
    this.abortRequested = false;
    const runPromise = (async () => {
      await this.persistRun();
      await this.ensureWorkers(
        this.activeRun.workerCount,
        this.activeRun.studioUrl,
      );
      await this.resolveWorkerPages();

      const effectiveMode = this.activeRun.mode;
      this.emitProgress({
        status: 'started',
        completed: 0,
        total: selectedSteps.length,
        message: `Đã bắt đầu ${selectedSteps.length} prompt.`,
      });

      if (effectiveMode === 'parallel') {
        await this.runParallel(selectedSteps);
      } else {
        await this.runSequential(selectedSteps);
      }

      this.activeRun.status = this.abortRequested ? 'cancelled' : 'completed';

      if (!this.abortRequested && projectContext.task) {
        this.activeRun.projectOutputs = this.writeProjectOutputs(
          projectContext.task,
          projectContext.workflow,
          this.activeRun.outputs,
          executionContext,
        );
      }

      this.activeRun.completedAt = new Date().toISOString();
      await this.persistRun();

      const completed = this.activeRun.outputs.length;
      this.emitProgress({
        status: this.abortRequested ? 'cancelled' : 'completed',
        completed,
        total: selectedSteps.length,
        result: this.activeRun.outputs.at(-1)?.content || '',
        message: this.abortRequested
          ? 'Đã dừng phiên tạo kịch bản.'
          : 'Đã hoàn thành toàn bộ kịch bản.',
      });

      return this.activeRun;
    })();

    this.activeRunPromise = runPromise;

    try {
      return await runPromise;
    } catch (error) {
      if (this.activeRun) {
        this.activeRun.status = 'failed';
        this.activeRun.error = error.message;
        await this.persistRun();
      }
      this.emitProgress({
        status: 'error',
        error: error.message,
        message: error.message,
      });
      throw error;
    } finally {
      this.executionGuard?.release(this.executionLease);
      this.executionLease = null;
      this.executionContext = null;
      this.activeRunPromise = null;
    }
  }

  async runSequential(steps) {
    for (const step of steps) {
      if (this.abortRequested) break;
      await this.runTask(1, step);
    }
  }

  async runParallel(steps) {
    const queue = [...steps];
    const workerIds = Array.from(
      { length: Math.min(this.activeRun.workerCount, queue.length) },
      (_value, index) => index + 1,
    );

    await Promise.all(
      workerIds.map(async (workerId) => {
        while (queue.length > 0 && !this.abortRequested) {
          const step = queue.shift();
          if (step) await this.runTask(workerId, step);
        }
      }),
    );
  }

  async runTask(workerId, step) {
    const task = this.activeRun.tasks[String(step.sequence)];
    task.status = 'running';
    task.workerId = workerId;
    task.attempt += 1;
    task.startedAt = new Date().toISOString();
    await this.persistRun();
    this.broadcastTabs();
    this.emitProgress({
      status: 'task-running',
      sequence: step.sequence,
      workerId,
      completed: this.activeRun.outputs.length,
      total: Object.keys(this.activeRun.tasks).length,
      message: `Worker ${workerId} đang chạy prompt #${step.sequence}.`,
    });

    try {
      const content = await this.executeTask(
        workerId,
        step,
        this.activeRun.values,
        this.activeRun.outputs,
      );

      /*
       * Mỗi project chỉ có một URL phiên mặc định. Nếu project chưa có URL,
       * tự lấy URL được Google AI Studio tạo sau prompt đầu tiên rồi lưu vào
       * project.json. Người dùng không cần và không được nhập URL thủ công.
       */
      const project =
        this.activeRun?.projectContext?.projectId ===
        this.projectManager?.getActiveProject()?.id
          ? this.projectManager.getActiveProject()
          : null;
      const savedRunnerSettings =
        project?.settings?.scenarioRunner &&
        typeof project.settings.scenarioRunner === 'object'
          ? project.settings.scenarioRunner
          : {};
      const currentHistoryUrl = String(
        savedRunnerSettings.historyUrl || '',
      ).trim();

      /*
       * Google AI Studio đổi /prompts/new_chat sang URL phiên mới bằng
       * client-side routing. Playwright Page thường nhận URL mới trước khi
       * WebContents.getURL() cập nhật, nên chỉ đọc WebContents có thể khiến
       * project hoàn thành Prompt 1 nhưng không lưu được historyUrl.
       *
       * Chờ route phiên mới xuất hiện trên chính Playwright Page đã được ghép
       * đúng Worker. WebContents URL chỉ được dùng làm fallback.
       */
      const workerPage = this.pages.get(workerId);

      if (!currentHistoryUrl && workerPage) {
        await workerPage
          .waitForFunction(
            () => {
              const currentUrl = window.location.href;
              return (
                /^https:\/\/aistudio\.google\.com\/prompts\/[a-zA-Z0-9_-]+(?:[/?#].*)?$/.test(
                  currentUrl,
                ) &&
                !currentUrl.endsWith('/new_chat')
              );
            },
            null,
            { timeout: 15000 },
          )
          .catch(() => {});
      }

      const playwrightHistoryUrl = String(
        workerPage?.url() || '',
      ).trim();
      const webContentsHistoryUrl = String(
        this.views.get(workerId)?.webContents.getURL() || '',
      ).trim();
      const generatedHistoryUrl =
        HISTORY_URL_PATTERN.test(playwrightHistoryUrl) &&
        playwrightHistoryUrl !== DEFAULT_URL
          ? playwrightHistoryUrl
          : webContentsHistoryUrl;

      if (
        project &&
        !currentHistoryUrl &&
        HISTORY_URL_PATTERN.test(generatedHistoryUrl) &&
        generatedHistoryUrl !== DEFAULT_URL
      ) {
        this.projectManager.saveSettings({
          scenarioRunner: {
            ...savedRunnerSettings,
            continueSession: true,
            historyUrl: generatedHistoryUrl,
          },
        });
        this.activeRun.studioUrl = generatedHistoryUrl;
        await this.persistRun();
        this.emitProgress({
          status: 'session-url-captured',
          sequence: step.sequence,
          workerId,
          studioUrl: generatedHistoryUrl,
          message: 'Đã lưu phiên AI Studio mặc định cho project.',
        });
      }

      const runsDir = this.getRunsDir();
      if (!runsDir) {
        throw new Error(
          'Chưa có dự án đang mở để lưu kết quả kịch bản.',
        );
      }

      const outputDir = path.join(
        runsDir,
        safeFileName(this.activeRun.runId),
        'outputs',
      );
      fs.mkdirSync(outputDir, { recursive: true });
      const outputFile = path.join(outputDir, `${task.taskId}.md`);
      const tempFile = `${outputFile}.tmp`;
      fs.writeFileSync(tempFile, content, 'utf8');
      fs.renameSync(tempFile, outputFile);

      task.status = 'completed';
      task.outputFile = outputFile;
      task.completedAt = new Date().toISOString();
      this.activeRun.outputs.push({ sequence: step.sequence, content, outputFile });
      this.activeRun.outputs.sort((a, b) => a.sequence - b.sequence);
      await this.persistRun();

      this.emitProgress({
        status: 'task-completed',
        sequence: step.sequence,
        workerId,
        completed: this.activeRun.outputs.length,
        total: Object.keys(this.activeRun.tasks).length,
        result: content,
        message: `Đã hoàn thành prompt #${step.sequence}.`,
      });
    } catch (error) {
      task.status = 'failed';
      task.lastError = error.message;
      task.completedAt = new Date().toISOString();
      await this.persistRun();
      this.emitProgress({
        status: 'task-error',
        sequence: step.sequence,
        workerId,
        error: error.message,
        message: `Prompt #${step.sequence} lỗi: ${error.message}`,
      });
      throw error;
    } finally {
      this.broadcastTabs();
    }
  }

  async stopRun() {
    this.abortRequested = true;

    const stopRequests = [];

    for (const page of this.pages.values()) {
      stopRequests.push(
        page
          .locator(
            'ms-run-button button.stoppable, ' +
              'ms-run-button button:has-text("Stop")',
          )
          .first()
          .click({ timeout: 3000 })
          .catch(() => {}),
      );
    }

    await Promise.allSettled(stopRequests);

    if (this.activeRun) {
      const stoppedAt = new Date().toISOString();

      this.activeRun.status = 'cancelled';
      this.activeRun.completedAt = stoppedAt;

      Object.values(this.activeRun.tasks || {}).forEach((task) => {
        if (
          task.status === 'running' ||
          task.status === 'pending'
        ) {
          task.status = 'cancelled';
          task.completedAt = stoppedAt;
        }
      });

      await this.persistRun();

      this.emitProgress({
        status: 'cancelled',
        completed: this.activeRun.outputs?.length || 0,
        total: Object.keys(this.activeRun.tasks || {}).length,
        message: 'Đã dừng phiên tạo kịch bản.',
      });

      this.broadcastTabs();
      return this.waitForIdle(15000);
    }

    const latestRun = this.getLastRun();

    if (latestRun) {
      const stoppedAt = new Date().toISOString();
      latestRun.status = 'cancelled';
      latestRun.completedAt = stoppedAt;
      latestRun.updatedAt = stoppedAt;

      Object.values(latestRun.tasks || {}).forEach((task) => {
        if (
          task.status === 'running' ||
          task.status === 'pending'
        ) {
          task.status = 'cancelled';
          task.completedAt = stoppedAt;
        }
      });

      writeAtomicJson(
        this.getRunPath(latestRun.runId),
        latestRun,
      );
    }

    return true;
  }

  isRunning() {
    return Boolean(this.activeRunPromise);
  }

  async waitForIdle(timeoutMs = 15000) {
    const runningPromise = this.activeRunPromise;
    if (!runningPromise) return true;

    let timeoutId;
    const timeout = new Promise((resolve) => {
      timeoutId = setTimeout(() => resolve(false), timeoutMs);
    });
    const stopped = runningPromise
      .then(() => true)
      .catch(() => true);
    const result = await Promise.race([stopped, timeout]);
    clearTimeout(timeoutId);
    return result;
  }
}

module.exports = {
  ScenarioStudioHost,
  DEFAULT_URL,
};
