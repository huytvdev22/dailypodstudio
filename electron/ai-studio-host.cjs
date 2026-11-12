// electron/ai-studio-host.cjs
// Tuân thủ toàn diện Mục 6 của design.md: Tự động hoá 100% Google AI Studio
// Sử dụng Playwright-Core kết nối qua CDP (Chrome DevTools Protocol) + WebContentsView
// Kế thừa toàn bộ logic đã kiểm chứng từ content-helper (GoogleAIStudioSpeechPanel)
// Hỗ trợ xử lý song song đa tab (Worker Pool Concurrency) cho từng Chunk kịch bản

const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { writeAtomicFile, writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');
const {
  buildSpeechExecutionPlan,
} = require('./ai-studio-speech-domain.cjs');
const {
  AiStudioSpeechAdapter,
} = require('./ai-studio-speech-adapter.cjs');
const { saveBase64ToWavFile, estimateWavDuration, formatBytes, formatDuration } = require('./wav-parser.cjs');

const CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const FIREFOX_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0';
const SPEECH_STUDIO_URL = [
  'https:',
  '',
  'aistudio.google.com',
  'generate-speech?model=gemini-2.5-pro-preview-tts',
].join('/');

/**
 * Cơ chế bypass lỗi "This browser or app may not be secure" (Trình duyệt không an toàn) của Google:
 * 1. Khi truy cập accounts.google.com: Chuyển User-Agent sang Firefox và xóa sạch headers sec-ch-ua.
 * 2. Khi trở về aistudio.google.com: Phục hồi 100% User-Agent Chrome chuẩn.
 * 3. Hỗ trợ chuyển hướng an toàn cho cửa sổ popup đăng nhập.
 */
function setupGoogleAuthBypass(webContents, session) {
  // 1. Chỉ can thiệp ở Network Header level bằng onBeforeSendHeaders
  // KHÔNG can thiệp did-start-navigation hay loadURL để tránh vòng lặp reload/nhấp nháy
  if (session && !session._hasGoogleAuthBypass) {
    session._hasGoogleAuthBypass = true;
    session.webRequest.onBeforeSendHeaders((details, callback) => {
      const requestHeaders = { ...details.requestHeaders };
      const url = details.url || '';

      const isGoogleAuth =
        url.includes('accounts.google.com') ||
        url.includes('accounts.youtube.com') ||
        url.includes('google.com/signin');

      if (isGoogleAuth) {
        requestHeaders['User-Agent'] = FIREFOX_UA;
        delete requestHeaders['sec-ch-ua'];
        delete requestHeaders['sec-ch-ua-mobile'];
        delete requestHeaders['sec-ch-ua-platform'];
      } else {
        requestHeaders['User-Agent'] = CHROME_UA;
      }

      callback({ cancel: false, requestHeaders });
    });
  }

  webContents.setUserAgent(CHROME_UA);

  // Xóa cờ navigator.webdriver khi DOM load
  webContents.on('dom-ready', () => {
    webContents.executeJavaScript(`
      try {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        delete Object.getPrototypeOf(navigator).webdriver;
      } catch (_) {}
    `).catch(() => {});
  });
}

/**
 * Gắn workerId vào renderer page để ghép chính xác WebContentsView với
 * Playwright Page. URL không đủ làm định danh vì nhiều worker có thể cùng mở
 * một URL /generate-speech.
 */
function markAudioWorkerPage(webContents, workerId) {
  const safeWorkerId = Math.max(1, Number(workerId) || 1);
  const markerScript = `
    globalThis.__DAILY_PODCAST_AUDIO_WORKER_ID__ =
      ${safeWorkerId};
  `;

  const applyMarker = () => {
    if (!webContents || webContents.isDestroyed()) return;
    webContents.executeJavaScript(markerScript).catch(() => {});
  };

  // Navigation tạo document mới nên phải gắn lại marker sau mỗi dom-ready.
  webContents.on('dom-ready', applyMarker);
  applyMarker();
}

async function readAudioWorkerId(page) {
  return page
    .evaluate(
      () =>
        globalThis.__DAILY_PODCAST_AUDIO_WORKER_ID__ ??
        null,
    )
    .catch(() => null);
}

class AiStudioHost {
  constructor({
    cdpPort = 9225,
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

    this.view = null;
    this.browser = null;
    this.mainWindow = null;

    // Quản lý xử lý song song (Worker Pool Concurrency Controller)
    this.taskQueue = [];
    this.concurrency = 2; // Mặc định 2 luồng song song
    this.activeWorkers = 0;
    this.activeTasks = new Map(); // workerId -> task
    this.workerPages = new Map(); // workerId -> Playwright Page
    this.workerViews = new Map(); // workerId -> WebContentsView ngầm
    this.chunkStatuses = new Map(); // sequence -> { status, result, error }
    this.batchGeneration = 0;
    this.executionLease = null;
    this.executionContext = null;
    this.idleWaiters = new Set();

    this.activeTabId = 1; // Tab hiện tại đang hiển thị (1 = main view, 2 = workerView 2, ...)
    this.isWebviewHidden = false; // Chế độ chạy nền (Headless Mode)
    this.zoomFactor = 1;
    this.currentBounds = { x: 0, y: 0, width: 0, height: 0 };

    this.metaLock = Promise.resolve();
  }

  getProjectAudioPaths(projectContext = this.executionContext) {
    const activeProject = this.projectManager?.getActiveProject();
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
    const chunksRoot = path.resolve(
      projectRoot,
      configuredChunksDirectory,
    );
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
      existingRunNumbers.length > 0
        ? Math.max(...existingRunNumbers) + 1
        : 1;
    const chunkDirectoryName =
      `chunk_${String(nextRunNumber).padStart(3, '0')}`;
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
          ? {
              name: entry.name,
              number: Number(match[1]),
            }
          : null;
      })
      .filter(Boolean)
      .sort((left, right) => right.number - left.number)[0];

    return latestEntry
      ? path.join(chunksRoot, latestEntry.name)
      : null;
  }

  getNextAudioFile(
    sequence,
    chunkDirectory,
    projectContext = this.executionContext,
  ) {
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

  /**
   * Cập nhật tuần tự file audio/manifest.json của project đang mở.
   * Manifest chỉ lưu file mới nhất được chọn cho từng chunk; các WAV cũ vẫn được giữ nguyên.
   */
  async saveProjectChunkResult(
    profile,
    chunkResult,
    projectContext = this.executionContext,
  ) {
    /*
     * Một lần ghi manifest thất bại không được làm metaLock bị rejected vĩnh
     * viễn. Mỗi lần ghi mới phục hồi chuỗi lock trước, nhưng lỗi của chính lần
     * ghi hiện tại vẫn được ném ra để chunk không bị báo completed sai.
     */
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
        /*
         * Nghiệp vụ chỉ coi chunk thành công khi file WAV và manifest đều
         * được ghi thành công. Không nuốt lỗi manifest vì điều đó khiến UI
         * báo completed trong khi kết quả chưa được project ghi nhận.
         */
        this.logger.error(
          `[AiStudioHost] Failed to update audio manifest: ${metaErr.message}`,
        );
        metaErr.code =
          metaErr.code || 'AUDIO_MANIFEST_SAVE_FAILED';
        throw metaErr;
      }
    });
    this.metaLock = saveOperation;
    await saveOperation;
  }

  /**
   * Khởi tạo WebContentsView nhúng Google AI Studio vào cửa sổ chính
   */
  attachView(mainWindow) {
    this.mainWindow = mainWindow;
    if (this.view) return;

    const { WebContentsView, session } = require('electron');
    const studioSession = session.fromPartition('persist:google-ai-studio');

    this.view = new WebContentsView({
      webPreferences: {
        partition: 'persist:google-ai-studio',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false, // Ngăn Chromium bóp nghẽn CPU/timer khi chạy nền hoặc mất focus
      },
    });

    // Cài đặt cơ chế bảo vệ và bypass Google Login cho WebContentsView chính
    setupGoogleAuthBypass(this.view.webContents, studioSession);
    markAudioWorkerPage(this.view.webContents, 1);

    mainWindow.contentView.addChildView(this.view);
    /*
     * Khi vừa mở Project, AI Studio chưa hoạt động và chưa có automation.
     * Không được giữ native WebContentsView visible ở thời điểm này. Trên
     * macOS, native child view vẫn có thể được compositor phủ thành một lớp
     * đen lên toàn bộ React Workspace dù bounds đã được đẩy ra ngoài màn hình.
     *
     * Khi người dùng thực sự mở AI Studio, setWebviewVisibility(true) sẽ đưa
     * view trở lại. Khi automation đang chạy nền, updateWebviewVisibilityAndBounds
     * vẫn giữ view render theo execution state.
     */
    this.view.setBounds({ x: -10000, y: -10000, width: 1280, height: 800 });
    this.view.setVisible(false);

    const targetUrl = SPEECH_STUDIO_URL;
    this.logger.info(`[AiStudioHost] Loading Google AI Studio: ${targetUrl}`);
    this.view.webContents.loadURL(targetUrl).catch((err) => {
      this.logger.warn(`[AiStudioHost] Could not load AI Studio immediately: ${err.message}`);
    });
  }

  setBounds(bounds) {
    try {
      const w = Math.round(bounds.width || 0);
      const h = Math.round(bounds.height || 0);
      this.currentBounds = {
        x: Math.max(0, Math.round(bounds.x || 0)),
        y: Math.max(0, Math.round(bounds.y || 0)),
        width: w,
        height: h,
      };
      this.updateWebviewVisibilityAndBounds();
    } catch (err) {
      this.logger.warn(`[AiStudioHost] Failed to set bounds: ${err.message}`);
    }
  }

  switchWorkerTab(tabId) {
    this.activeTabId = Math.max(1, Number(tabId) || 1);
    this.logger.info(`[AiStudioHost] 📑 Switched to Worker Tab #${this.activeTabId}`);
    this.updateWebviewVisibilityAndBounds();
    this.broadcastWorkerTabsUpdate();
    return { success: true, activeTabId: this.activeTabId, isHidden: this.isWebviewHidden };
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

    if (this.view && !this.view.webContents.isDestroyed()) {
      this.view.webContents.setZoomFactor(this.zoomFactor);
    }

    for (const workerView of this.workerViews.values()) {
      if (!workerView.webContents.isDestroyed()) {
        workerView.webContents.setZoomFactor(this.zoomFactor);
      }
    }

    this.broadcastWorkerTabsUpdate();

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

  getActiveView() {
    if (this.isWebviewHidden) return null;
    if (this.activeTabId === 1) return this.view || null;
    return this.workerViews.get(this.activeTabId) || null;
  }

  setWebviewVisibility(visible) {
    this.isWebviewHidden = !visible;
    this.logger.info(`[AiStudioHost] 👁️ WebContentsView visibility: ${visible ? 'Visible' : 'Hidden (background mode to save CPU/GPU)'}`);
    this.updateWebviewVisibilityAndBounds();
    this.broadcastWorkerTabsUpdate();
    return { success: true, isHidden: this.isWebviewHidden, activeTabId: this.activeTabId };
  }

  updateWebviewVisibilityAndBounds() {
    const { width, height, x, y } = this.currentBounds;
    const isZeroSize = width <= 10 || height <= 10;
    const OFFSCREEN_BOUNDS = { x: -10000, y: -10000, width: 1280, height: 800 };
    const shouldKeepRenderingInBackground = Boolean(
      this.executionLease ||
        this.taskQueue.length > 0 ||
        this.activeWorkers > 0,
    );

    if (this.isWebviewHidden || isZeroSize) {
      if (this.view) {
        this.view.setBounds(OFFSCREEN_BOUNDS);
        this.view.setVisible(
          shouldKeepRenderingInBackground,
        );
      }
      for (const wv of this.workerViews.values()) {
        wv.setBounds(OFFSCREEN_BOUNDS);
        wv.setVisible(
          shouldKeepRenderingInBackground,
        );
      }
      return;
    }

    // Nếu tab đang chọn là Luồng 1 (WebContentsView chính)
    if (this.activeTabId === 1) {
      for (const wv of this.workerViews.values()) {
        wv.setBounds(OFFSCREEN_BOUNDS);
        wv.setVisible(true);
      }
      if (this.view) {
        this.view.setBounds({ x, y, width, height });
        this.view.setVisible(true);
      }
    } else {
      // Nếu tab đang chọn là các luồng ngầm (Luồng 2, 3...)
      if (this.view) {
        this.view.setBounds(OFFSCREEN_BOUNDS);
        this.view.setVisible(true);
      }
      for (const [wId, wv] of this.workerViews.entries()) {
        if (wId === this.activeTabId) {
          wv.setBounds({ x, y, width, height });
          wv.setVisible(true);
        } else {
          wv.setBounds(OFFSCREEN_BOUNDS);
          wv.setVisible(true);
        }
      }
    }
  }

  showView() {
    this.updateWebviewVisibilityAndBounds();
  }

  hideView() {
    const OFFSCREEN_BOUNDS = { x: -10000, y: -10000, width: 1280, height: 800 };
    const shouldKeepRenderingInBackground = Boolean(
      this.executionLease ||
        this.taskQueue.length > 0 ||
        this.activeWorkers > 0,
    );
    if (this.view) {
      this.view.setBounds(OFFSCREEN_BOUNDS);
      this.view.setVisible(
        shouldKeepRenderingInBackground,
      );
    }
    for (const wv of this.workerViews.values()) {
      wv.setBounds(OFFSCREEN_BOUNDS);
      wv.setVisible(
        shouldKeepRenderingInBackground,
      );
    }
  }

  reloadView() {
    if (this.activeTabId === 1 && this.view) {
      this.view.webContents.reload();
    } else if (this.workerViews.has(this.activeTabId)) {
      this.workerViews.get(this.activeTabId).webContents.reload();
    }
  }

  toggleDevTools() {
    const activeView =
      this.activeTabId === 1
        ? this.view
        : this.workerViews.get(this.activeTabId);

    if (!activeView || activeView.webContents.isDestroyed()) {
      throw new Error('Worker hiện tại chưa được khởi tạo.');
    }

    if (activeView.webContents.isDevToolsOpened()) {
      activeView.webContents.closeDevTools();
      return {
        success: true,
        isDevToolsOpened: false,
        workerId: this.activeTabId,
      };
    }

    activeView.webContents.openDevTools({
      mode: 'detach',
      activate: true,
    });

    return {
      success: true,
      isDevToolsOpened: true,
      workerId: this.activeTabId,
    };
  }

  navigateDefaultUrl() {
    const targetUrl = SPEECH_STUDIO_URL;
    this.logger.info(`[AiStudioHost] 🧭 Navigating Worker Tab #${this.activeTabId} to the default URL: ${targetUrl}`);
    if (this.activeTabId === 1 && this.view) {
      this.view.webContents.loadURL(targetUrl);
    } else if (this.workerViews.has(this.activeTabId)) {
      this.workerViews.get(this.activeTabId).webContents.loadURL(targetUrl);
    }
  }

  getWorkerTabsState() {
    const tabs = [];
    const maxWorkers = Math.max(this.concurrency || 2, this.activeTasks.size, 1);
    for (let i = 1; i <= maxWorkers; i++) {
      const currentTask = this.activeTasks.get(i);
      tabs.push({
        workerId: i,
        status: currentTask ? 'running' : 'idle',
        chunkSeq: currentTask?.chunk?.sequence || null,
        speaker: currentTask?.chunk?.speaker || null,
        isCreated: i === 1 || this.workerViews.has(i),
      });
    }
    return {
      activeTabId: this.activeTabId,
      isWebviewHidden: this.isWebviewHidden,
      concurrency: this.concurrency,
      zoomFactor: this.zoomFactor,
      zoomPercent: Math.round(this.zoomFactor * 100),
      tabs,
    };
  }

  broadcastWorkerTabsUpdate() {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('studio:worker-tabs-update', this.getWorkerTabsState());
    }
  }

  /**
   * Kết nối Playwright vào Chromium của Electron qua cổng CDP với chế độ Stealth
   */
  async ensureBrowser() {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }

    const cdpUrl = `http://127.0.0.1:${this.cdpPort}`;
    this.logger.info(`[AiStudioHost] Connecting Playwright via CDP: ${cdpUrl}`);

    try {
      this.browser = await chromium.connectOverCDP(cdpUrl);
      this.logger.info(`[AiStudioHost] Playwright CDP connection established.`);

      // Áp dụng Stealth script vào các browser context
      for (const ctx of this.browser.contexts()) {
        await ctx.addInitScript(() => {
          try {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
          } catch (_) {}
        });
      }

      return this.browser;
    } catch (err) {
      this.logger.error(`[AiStudioHost] CDP connection failed: ${err.message}`);
      throw err;
    }
  }

  /**
   * Thực hiện điền cấu hình giọng nói và nạp kịch bản cho 1 Chunk trên 1 page Playwright cụ thể
   */
  async executeChunkSpeechOnPage(
    page,
    {
      chunk,
      profile,
      chunkDirectory,
      projectContext = this.executionContext,
      signal,
    },
  ) {
    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    const targetUrl = SPEECH_STUDIO_URL;
    const currentUrl = page.url();

    // Nếu người dùng đang ở trang đăng nhập Google, tuyệt đối không can thiệp hay tự ý goto
    if (currentUrl.includes('accounts.google.com') || currentUrl.includes('google.com/signin')) {
      throw new Error('Vui lòng chọn tài khoản và hoàn tất đăng nhập Google trên Web View trước khi sinh audio.');
    }

    if (!currentUrl.includes('generate-speech')) {
      this.logger.info(`[AiStudioHost] Navigating to Speech Generation: ${targetUrl}`);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    }

    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(600);

    /*
     * Không xóa src của thẻ audio do Angular sở hữu. Thao tác DOM trực tiếp
     * có thể bị Angular phục hồi và làm trạng thái player lệch khỏi model.
     * Thay vào đó, đọc bytes của mọi audio hiện có và ghi nhận fingerprint.
     * Kết quả mới chỉ được chấp nhận khi nội dung bytes có fingerprint mới.
     */
    const previousAudioFingerprints = await page.evaluate(async () => {
      const audioSources = Array.from(
        document.querySelectorAll('ms-music-player audio, audio'),
      )
        .map((audio) => audio.getAttribute('src') || audio.src || '')
        .filter(
          (src) =>
            src.startsWith('data:audio/') ||
            src.startsWith('blob:'),
        );
      const fingerprints = [];

      for (const src of audioSources) {
        try {
          const response = await fetch(src);
          const bytes = new Uint8Array(await response.arrayBuffer());
          let hash = 2166136261;

          for (const byte of bytes) {
            hash ^= byte;
            hash = Math.imul(hash, 16777619);
          }

          fingerprints.push(
            `${bytes.byteLength}:${(hash >>> 0).toString(16)}`,
          );
        } catch (_) {}
      }

      return fingerprints;
    });

    // 1. Chỉ dừng phát audio cũ, giữ nguyên src và Angular binding.
    await page.evaluate(() => {
      const allAudios = Array.from(document.querySelectorAll('audio'));
      for (const audio of allAudios) {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch (_) {}
      }
    });

    // 2. Chuẩn hóa nghiệp vụ tại Node side và điều khiển UI bằng Playwright.
    const executionPlan = buildSpeechExecutionPlan(
      profile,
      chunk.text,
    );
    const speechAdapter = new AiStudioSpeechAdapter(page, {
      logger: this.logger,
    });

    this.logger.info(
      `[AiStudioHost] 🚀 Configuring Chunk #${chunk.sequence}: ` +
        `Speaker 1="${executionPlan.speakerMap.speaker1.originalName}" ` +
        `(${executionPlan.speakerMap.speaker1.voice}), ` +
        `Speaker 2="${executionPlan.speakerMap.speaker2.originalName}" ` +
        `(${executionPlan.speakerMap.speaker2.voice})`,
    );

    await speechAdapter.waitForEditorReady();
    await speechAdapter.ensureMode('COMPOSER');

    const voicesBefore = await speechAdapter.readSpeakerVoices();
    const speaker1VoiceResult =
      await speechAdapter.selectSpeakerVoice(
        1,
        executionPlan.speakerMap.speaker1.voice,
      );
    const speaker2VoiceResult =
      await speechAdapter.selectSpeakerVoice(
        2,
        executionPlan.speakerMap.speaker2.voice,
      );

    await speechAdapter.fillProfileContext({
      scene: executionPlan.scene,
      sampleContext: executionPlan.sampleContext,
    });
    await speechAdapter.ensureMode('TEXT');
    await speechAdapter.fillNormalizedTranscript(
      executionPlan.normalizedTranscript,
    );
    await speechAdapter.clickRun();

    this.logger.info(
      `[AiStudioHost] ✅ Configuration completed and Run clicked: ` +
        `Speaker 1="${executionPlan.speakerMap.speaker1.originalName}" ` +
        `(${speaker1VoiceResult.currentVoice}), ` +
        `Speaker 2="${executionPlan.speakerMap.speaker2.originalName}" ` +
        `(${speaker2VoiceResult.currentVoice})`,
    );

    // 3. Đợi 1.5 giây để AI Studio chắc chắn chuyển sang trạng thái sinh âm thanh
    await page.waitForTimeout(1500);

    // 4. Chờ quá trình sinh hoàn tất: Khi tạo xong AI Studio tự động play và nút Pause xuất hiện
    this.logger.info(`[AiStudioHost] ⏳ Waiting for AI Studio to generate audio for Chunk #${chunk.sequence}...`);

    let audioDataUrl = null;
    let processingObserved = false;
    const maxWaitTime = 300000; // 5 phút
    const startWait = Date.now();

    while (Date.now() - startWait < maxWaitTime) {
      if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

      const checkResult = await page.evaluate(
        async ({ ignoredFingerprints, hasObservedProcessing }) => {
        // 1. Tìm tất cả thẻ audio trên trang (bao gồm ms-music-player audio hoặc thẻ audio độc lập)
        const allAudios = Array.from(document.querySelectorAll('ms-music-player audio, audio'));

        // 2. Kiểm tra trạng thái nút Run (đang bận nếu type là button hoặc chứa Stop)
        const runBtn = document.querySelector('ms-run-button button');
        const isStillProcessing = runBtn
          ? (runBtn.getAttribute('type') === 'button' ||
             runBtn.innerText.includes('Stop') ||
             runBtn.classList.contains('stoppable') ||
             runBtn.getAttribute('aria-label')?.includes('Stop'))
          : false;

        // 3. Kiểm tra các nút tương tác Play/Pause / Download
        const pauseBtn =
          document.querySelector('button.play-pause-button[aria-label="Pause"]') ||
          document.querySelector('button[aria-label="Pause"]') ||
          document.querySelector('ms-music-player button[aria-label="Pause"]');

        const downloadBtn =
          document.querySelector('button[aria-label="Download"]') ||
          document.querySelector('.download-button') ||
          document.querySelector('ms-music-player .download-button');

        /*
         * Chỉ đọc file sau khi đã quan sát trạng thái processing và Run đã
         * kết thúc. Đọc trực tiếp bytes từ blob/data URL trong page, tạo
         * fingerprint theo nội dung rồi chuyển ngay sang data URL. Không
         * phụ thuộc tên blob URL vì Angular có thể tái sử dụng hoặc thay URL.
         */
        if (
          hasObservedProcessing &&
          !isStillProcessing
        ) {
          for (const audio of allAudios) {
            const src = audio.getAttribute('src') || audio.src || '';
            if (
              !src.startsWith('data:audio/') &&
              !src.startsWith('blob:')
            ) {
              continue;
            }

            try {
              const response = await fetch(src);
              const blob = await response.blob();
              const bytes = new Uint8Array(await blob.arrayBuffer());
              let hash = 2166136261;

              for (const byte of bytes) {
                hash ^= byte;
                hash = Math.imul(hash, 16777619);
              }

              const fingerprint =
                `${bytes.byteLength}:${(hash >>> 0).toString(16)}`;
              if (ignoredFingerprints.includes(fingerprint)) {
                continue;
              }

              const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = () =>
                  reject(reader.error || new Error('Không thể đọc audio blob.'));
                reader.readAsDataURL(blob);
              });

              if (pauseBtn) {
                try {
                  pauseBtn.dispatchEvent(
                    new MouseEvent('click', {
                      bubbles: true,
                      cancelable: true,
                    }),
                  );
                } catch (_) {}
              }

              allAudios.forEach((audioElement) => {
                try {
                  audioElement.pause();
                  audioElement.currentTime = 0;
                } catch (_) {}
              });

              return {
                completed: true,
                dataUrl,
                fingerprint,
                byteLength: bytes.byteLength,
                isStillProcessing,
                hasDownloadButton: Boolean(downloadBtn),
              };
            } catch (_) {}
          }
        }

        return { completed: false, isStillProcessing };
        },
        {
          ignoredFingerprints: previousAudioFingerprints,
          hasObservedProcessing: processingObserved,
        },
      );

      if (checkResult.isStillProcessing) {
        processingObserved = true;
      }

      if (checkResult.completed && checkResult.dataUrl) {
        audioDataUrl = checkResult.dataUrl;
        this.logger.info(
          `[AiStudioHost] 🎯 Captured new audio bytes for Chunk #${chunk.sequence} ` +
            `(${checkResult.byteLength} bytes, fingerprint ${checkResult.fingerprint}) and clicked Pause.`,
        );
        break;
      }

      await page.waitForTimeout(200);
    }

    if (!audioDataUrl) {
      throw new Error(`Timeout quá 5 phút khi chờ sinh âm thanh cho Chunk #${chunk.sequence}.`);
    }


    // 9. Mỗi lượt chạy sở hữu một thư mục chunk_NNN. Các đoạn trong lượt
    // được lưu thành audio1.wav, audio2.wav... Nếu tạo lại riêng một đoạn,
    // file mới tăng hậu tố audio1_1.wav, audio1_2.wav... và không ghi đè.
    const nextAudioFile = this.getNextAudioFile(
      chunk.sequence,
      chunkDirectory,
      projectContext,
    );
    const chunkFileName = nextAudioFile.fileName;
    const chunkFilePath = nextAudioFile.filePath;

    const saveMeta = saveBase64ToWavFile(
      audioDataUrl,
      chunkFilePath,
    );

    const chunkResult = {
      sequence: chunk.sequence,
      speaker: chunk.speaker,
      normalizedTranscript: executionPlan.normalizedTranscript,
      speakerMap: executionPlan.speakerMap,
      voiceStateBeforeRun: voicesBefore,
      chunkFileName,
      chunkFilePath,
      chunkRelativePath: nextAudioFile.relativePath,
      version: nextAudioFile.version,
      sizeBytes: saveMeta.sizeBytes,
      sizeFormatted: saveMeta.sizeFormatted,
      duration: saveMeta.duration,
      durationFormatted: saveMeta.durationFormatted,
    };

    await this.saveProjectChunkResult(
      profile,
      chunkResult,
      projectContext,
    );

    this.logger.info(`[AiStudioHost] ✅ Saved audio for Chunk #${chunk.sequence} (${saveMeta.sizeFormatted}, ${saveMeta.durationFormatted}): ${chunkFilePath}`);
    return chunkResult;
  }

  /**
   * Đưa 1 Chunk vào hàng đợi xử lý song song (Song song hóa qua Browser Context Pages)
   */
  async enqueueChunkSpeech({
    chunk,
    profile,
    chunkDirectory,
    batchGeneration = this.batchGeneration,
    projectContext = this.executionContext,
    signal,
    awaitCompletion = false,
  }) {
    let acquiredForSingleChunk = false;

    if (!this.executionLease) {
      if (
        this.taskQueue.length > 0 ||
        this.activeWorkers > 0
      ) {
        throw new Error('Một phiên sinh audio đang chạy.');
      }

      if (!projectContext) {
        const activeProject =
          this.projectManager?.getActiveProject();
        projectContext =
          this.projectFileService.createProjectContext(
            activeProject,
          );
      } else {
        projectContext =
          this.projectFileService.createProjectContext({
            id: projectContext.projectId,
            projectDirectory:
              projectContext.projectDirectory,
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
      projectContext.projectId !==
        this.executionContext?.projectId ||
      projectContext.projectDirectory !==
        this.executionContext?.projectDirectory
    ) {
      throw new Error(
        'Project Context của audio chunk không khớp phiên automation đang chạy.',
      );
    }

    const seq = chunk.sequence;

    try {
      // Đảm bảo luôn lấy đúng Profile từ Firestore synced nếu chưa có hoặc thiếu field
      let targetProfile = profile;
      if (!targetProfile || !targetProfile.InputValue1) {
        const speechProfilesPath = path.join(this.userDataPath, 'synced_speech_profiles.json');
        const savedProfiles = readJsonSafe(speechProfilesPath, null);
        if (savedProfiles && savedProfiles.profiles) {
          const activeName = savedProfiles.activeProfileName || 'cdps';
          targetProfile = savedProfiles.profiles[activeName] || Object.values(savedProfiles.profiles)[0];
        }
      }

      this.logger.info(`[AiStudioHost] 🎙️ Queued Chunk #${seq} with Firestore profile: Spk1="${targetProfile?.InputValue1}" (${targetProfile?.Voice1}), Spk2="${targetProfile?.InputValue2}" (${targetProfile?.Voice2})`);

      this.chunkStatuses.set(seq, { status: 'queued', message: 'Đã vào hàng đợi...' });
      this.broadcastChunkStatus(seq, 'queued', 'Đã xếp vào hàng đợi sinh voice...');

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
        signal?.addEventListener(
          'abort',
          externalAbortHandler,
          { once: true },
        );
      }

      const taskItem = {
        chunk,
        profile: targetProfile,
        projectContext,
        chunkDirectory:
          chunkDirectory ||
          this.getLatestChunkRunDirectory(projectContext) ||
          this.createNextChunkRunDirectory(projectContext)
            .chunkDirectory,
        abortController,
        batchGeneration,
        resolveCompletion,
        rejectCompletion,
        disposeExternalAbort: () => {
          signal?.removeEventListener(
            'abort',
            externalAbortHandler,
          );
        },
      };

      this.taskQueue.push(taskItem);
      void this.processQueue();

      if (awaitCompletion) {
        return await completionPromise;
      }

      completionPromise.catch(() => {});
      return {
        status: 'queued',
        sequence: seq,
      };
    } catch (error) {
      if (acquiredForSingleChunk) {
        this.releaseExecutionOwnership();
      }
      throw error;
    }
  }

  /**
   * Lấy trang AI Studio chính đang được nhúng trong WebContentsView của Electron
   */
  async getMainAiStudioPage() {
    const browser = await this.ensureBrowser();
    const contexts = browser.contexts();
    const aiStudioPages = contexts.flatMap((context) =>
      context
        .pages()
        .filter((page) =>
          page.url().includes('aistudio.google.com'),
        ),
    );

    /*
     * Nguồn định danh chính là marker workerId, không phải URL.
     * Nhiều Audio Worker có thể cùng mở /generate-speech nên `.find()` theo
     * URL có thể trả về page của Worker khác.
     */
    for (const page of aiStudioPages) {
      if ((await readAudioWorkerId(page)) !== 1) continue;

      if (!page.url().includes('/generate-speech')) {
        await page.goto(SPEECH_STUDIO_URL, {
          waitUntil: 'domcontentloaded',
          timeout: 45000,
        });
      }

      return page;
    }

    // Nếu trang đang ở màn hình đăng nhập Google, ném lỗi rõ ràng để không tự động chạy script
    for (const ctx of contexts) {
      for (const p of ctx.pages()) {
        const url = p.url();
        if (url.includes('accounts.google.com') || url.includes('google.com/signin')) {
          throw new Error('Bạn đang ở màn hình Đăng nhập Google. Vui lòng chọn tài khoản và đăng nhập xong trước.');
        }
      }
    }

    /*
     * Fallback dành cho lần đầu nâng cấp khi WebContentsView được tạo trước
     * khi marker được đăng ký. Chỉ chấp nhận URL nếu khớp duy nhất một page;
     * tuyệt đối không chọn tùy ý khi có nhiều /generate-speech page.
     */
    const mainViewUrl = this.view?.webContents.getURL() || '';
    const matchingMainPages = aiStudioPages.filter(
      (page) => page.url() === mainViewUrl,
    );
    const mainViewPage =
      matchingMainPages.length === 1
        ? matchingMainPages[0]
        : null;

    if (mainViewPage) {
      markAudioWorkerPage(this.view.webContents, 1);
      await mainViewPage.goto(SPEECH_STUDIO_URL, {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      });
      return mainViewPage;
    }

    throw new Error(
      'Không xác định được Playwright Page của Audio Worker #1. ' +
        'Vui lòng tải lại Web View tạo giọng.',
    );
  }

  /**
   * Lấy hoặc khởi tạo Playwright Page tương ứng cho từng Worker
   * - Worker 1: Dùng WebContentsView chính (để người dùng thấy trực quan)
   * - Worker 2, 3...: Khởi tạo WebContentsView ngầm trong Electron (cùng partition persist:google-ai-studio),
   *   sau đó kết nối Playwright qua CDP để điều khiển song song chuẩn xác
   */
  async getWorkerPage(workerId) {
    if (workerId === 1) {
      return await this.getMainAiStudioPage();
    }

    const existingPage = this.workerPages.get(workerId);
    if (existingPage && !existingPage.isClosed()) {
      return existingPage;
    }

    this.logger.info(`[AiStudioHost] 🌐 Initializing background Worker View #${workerId}...`);
    const { WebContentsView, session } = require('electron');
    const studioSession = session.fromPartition('persist:google-ai-studio');

    const workerView = new WebContentsView({
      webPreferences: {
        partition: 'persist:google-ai-studio', // Dùng chung 100% session & tài khoản Google đã đăng nhập
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false, // Ngăn chặn bóp nghẽn CPU/timers cho worker ngầm
      },
    });

    // Cài đặt cơ chế bảo vệ và bypass Google Login cho workerView
    setupGoogleAuthBypass(workerView.webContents, studioSession);
    markAudioWorkerPage(workerView.webContents, workerId);

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.contentView.addChildView(workerView);
      const OFFSCREEN_BOUNDS = { x: -10000, y: -10000, width: 1280, height: 800 };
      if (this.activeTabId === workerId && !this.isWebviewHidden && this.currentBounds.width > 10) {
        workerView.setBounds(this.currentBounds);
        workerView.setVisible(true);
      } else {
        workerView.setBounds(OFFSCREEN_BOUNDS);
        workerView.setVisible(true);
      }
    }

    this.workerViews.set(workerId, workerView);
    this.broadcastWorkerTabsUpdate();

    const targetUrl = SPEECH_STUDIO_URL;
    this.logger.info(`[AiStudioHost] Worker #${workerId}: Loading AI Studio...`);
    try {
      await workerView.webContents.loadURL(targetUrl);
    } catch (loadErr) {
      if (loadErr.message && loadErr.message.includes('ERR_ABORTED')) {
        this.logger.info(`[AiStudioHost] Worker #${workerId}: Ignoring ERR_ABORTED during redirect.`);
      } else {
        throw loadErr;
      }
    }

    // Chờ Playwright nhận diện đúng page này qua marker workerId.
    const browser = await this.ensureBrowser();
    let playwrightPage = null;
    const startFind = Date.now();

    while (Date.now() - startFind < 25000) {
      const contexts = browser.contexts();

      for (const ctx of contexts) {
        for (const p of ctx.pages()) {
          if (!p.url().includes('aistudio.google.com')) continue;
          if ((await readAudioWorkerId(p)) !== workerId) continue;

          playwrightPage = p;
          break;
        }
        if (playwrightPage) break;
      }

      if (playwrightPage) break;
      await new Promise((r) => setTimeout(r, 600));
    }

    if (!playwrightPage) {
      throw new Error(
        `Không thể ghép Playwright Page với Audio Worker #${workerId}.`,
      );
    }

    this.workerPages.set(workerId, playwrightPage);
    this.logger.info(`[AiStudioHost] ✅ Worker #${workerId} connected to Playwright.`);
    return playwrightPage;
  }

  /**
   * Tìm workerId khả dụng từ 1 đến concurrency
   */
  getNextAvailableWorkerId() {
    for (let i = 1; i <= this.concurrency; i++) {
      if (!this.activeTasks.has(i)) return i;
    }
    return 1;
  }

  /**
   * Bộ điều phối Worker Pool xử lý song song (Concurrency Controller)
   */
  async processQueue() {
    if (this.taskQueue.length === 0 && this.activeWorkers === 0) return;

    this.powerController.startBlock();

    while (this.activeWorkers < this.concurrency && this.taskQueue.length > 0) {
      const task = this.taskQueue.shift();
      if (!task) break;

      const workerId = this.getNextAvailableWorkerId();
      this.activeWorkers++;
      this.activeTasks.set(workerId, task);

      this.runWorkerTask(workerId, task).finally(() => {
        this.activeWorkers = Math.max(0, this.activeWorkers - 1);

        if (this.activeTasks.get(workerId) === task) {
          this.activeTasks.delete(workerId);
        }

        if (this.taskQueue.length > 0) {
          this.processQueue();
        } else if (
          this.activeWorkers === 0 &&
          task.batchGeneration === this.batchGeneration
        ) {
          this.finishAllBatch();
        }
      });

      // Giãn cách khởi động 1.8 giây giữa các workers để bảo đảm không nghẽn tài nguyên và loadURL cùng lúc
      if (this.activeWorkers < this.concurrency && this.taskQueue.length > 0) {
        await new Promise((r) => setTimeout(r, 1800));
      }
    }
  }

  /**
   * Thực thi tác vụ sinh audio của 1 chunk trên 1 worker cụ thể
   */
  async runWorkerTask(workerId, task) {
    const seq = task.chunk.sequence;
    const workerLabel = `Luồng #${workerId}`;

    this.chunkStatuses.set(seq, { status: 'rendering', message: `Đang xử lý trên ${workerLabel}...` });
    this.broadcastChunkStatus(seq, 'rendering', `[${workerLabel}] Đang sinh Audio cho Đoạn #${seq} (${task.chunk.speaker})...`);
    this.broadcastWorkerTabsUpdate();

    try {
      const page = await this.getWorkerPage(workerId);
      task.page = page;

      const result = await this.executeChunkSpeechOnPage(page, {
        chunk: task.chunk,
        profile: task.profile,
        chunkDirectory: task.chunkDirectory,
        projectContext: task.projectContext,
        signal: task.abortController.signal,
      });

      this.chunkStatuses.set(seq, { status: 'completed', result });
      this.broadcastChunkStatus(seq, 'completed', `✅ Hoàn thành Đoạn #${seq}! Đã lưu ${result.chunkFileName}`, result);
      task.resolveCompletion?.(result);
    } catch (err) {
      if (task.abortController.signal.aborted || err.message?.includes('Target page, context or browser has been closed') || err.message?.includes('Target closed')) {
        this.logger.info(`[AiStudioHost] [${workerLabel}] Chunk #${seq} stopped by user.`);
        this.chunkStatuses.set(seq, { status: 'idle', message: 'Đã dừng' });
        this.broadcastChunkStatus(seq, 'idle', `⏹ Đoạn #${seq} đã dừng theo yêu cầu.`);
        const cancellationError = new Error(
          `Audio chunk #${seq} đã bị hủy.`,
        );
        cancellationError.code = 'ERR_ABORTED';
        task.rejectCompletion?.(cancellationError);
      } else {
        let cleanupResult = null;

        if (task.page && !task.page.isClosed()) {
          try {
            const speechAdapter = new AiStudioSpeechAdapter(
              task.page,
              {
                logger: this.logger,
              },
            );
            cleanupResult =
              await speechAdapter.cleanupAfterFailure();
          } catch (cleanupError) {
            cleanupResult = {
              recoverable: false,
              reason: 'cleanup-failed',
              error: cleanupError.message,
            };
            this.logger.warn(
              `[AiStudioHost] [${workerLabel}] Failed to clean Worker after Chunk #${seq}: ${cleanupError.message}`,
            );
          }
        }

        const errorDetails = {
          message: err.message,
          code: err.code || 'AUDIO_GENERATION_FAILED',
          details: err.details || null,
          stage:
            err.details?.stage ||
            err.code ||
            'execute-chunk-speech',
          workerId,
          chunkSequence: seq,
          pageUrl:
            task.page && !task.page.isClosed()
              ? task.page.url()
              : null,
          cleanup: cleanupResult,
        };

        this.logger.error(
          `[AiStudioHost] [${workerLabel}] Failed to generate audio for Chunk #${seq} ` +
            `[${errorDetails.code}]: ${err.message}`,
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
      this.broadcastWorkerTabsUpdate();
      // Nghỉ ngắn giữa các chunk trên cùng worker để DOM ổn định
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  /**
   * Xử lý dọn dẹp khi toàn bộ batch đã hoàn tất
   */
  async finishAllBatch() {
    this.powerController.stopBlock();

    // Dọn dẹp đóng các tab ngầm Playwright
    for (const [wId, page] of this.workerPages.entries()) {
      if (wId > 1 && !page.isClosed()) {
        try {
          await page.close();
        } catch (_) {}
      }
    }
    this.workerPages.clear();

    // Dọn dẹp đóng các WebContentsView ngầm của Electron
    for (const [wId, view] of this.workerViews.entries()) {
      try {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.contentView.removeChildView(view);
        }
        view.webContents.close();
      } catch (_) {}
    }
    this.workerViews.clear();
    this.activeTabId = 1;
    this.updateWebviewVisibilityAndBounds();
    this.broadcastWorkerTabsUpdate();

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('studio:ai-studio-progress', {
        status: 'all-completed',
        message: '🎉 Đã hoàn tất xử lý toàn bộ các đoạn trong hàng đợi!',
      });
    }

    this.releaseExecutionOwnership();
    this.resolveIdleWaiters();
  }

  /**
   * Phát thông báo trạng thái của Chunk tới Renderer UI
   */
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

  /**
   * Xóa sạch toàn bộ trạng thái chunks đã ghi nhận
   */
  clearChunkStatuses() {
    this.chunkStatuses.clear();
    return true;
  }

  /**
   * Lấy toàn bộ trạng thái hiện tại của các chunks
   */
  getAllChunkStatuses() {
    const statuses = {};
    for (const [seq, data] of this.chunkStatuses.entries()) {
      statuses[seq] = data;
    }
    return statuses;
  }

  /**
   * Chạy Batch hàng loạt cho tất cả chunks theo cơ chế Worker Pool đa luồng
   */
  async runBatchAutomation({ chunks, profile, concurrency = 2 }, onProgress) {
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

    const activeProject = this.projectManager?.getActiveProject();
    const executionContext =
      this.projectFileService.createProjectContext(activeProject);
    const executionLease = this.executionGuard?.acquire({
      ...executionContext,
      kind: 'audio',
    });

    this.executionContext = executionContext;
    this.executionLease = executionLease;
    this.concurrency = Math.max(1, Math.min(4, Number(concurrency) || 2));
    const batchGeneration = ++this.batchGeneration;
    try {
      const { chunkDirectory } =
        this.createNextChunkRunDirectory(executionContext);
      this.logger.info(`[AiStudioHost] 🚀 Starting Worker Pool (${this.concurrency} concurrent workers) for ${chunks.length} chunks...`);
      for (const chunk of chunks) {
        await this.enqueueChunkSpeech({
          chunk,
          profile,
          chunkDirectory,
          batchGeneration,
          projectContext: executionContext,
        });
      }
      return { status: 'queued', total: chunks.length, concurrency: this.concurrency };
    } catch (error) {
      this.releaseExecutionOwnership();
      throw error;
    }
  }

  async generateSingleChunk({
    chunk,
    profile,
    projectContext,
    signal,
  }) {
    const result = await this.enqueueChunkSpeech({
      chunk,
      profile,
      projectContext,
      signal,
      awaitCompletion: true,
    });

    const stopped = await this.waitForIdle(15000);
    if (!stopped) {
      throw new Error(
        `Audio chunk #${chunk?.sequence} đã tạo xong nhưng browser worker chưa cleanup trong thời gian cho phép.`,
      );
    }

    return result;
  }

  /**
   * Dừng khẩn cấp toàn bộ các tác vụ đang chạy trên tất cả workers
   */
  async stopBatchAutomation() {
    this.logger.info('[AiStudioHost] Stopping all Worker Pool tasks...');
    /*
     * Vô hiệu hóa generation hiện tại trước khi abort. Promise của worker cũ
     * vẫn chạy tới finally, nhưng không còn được phép phát all-completed hoặc
     * kết thúc nhầm một batch mới được tạo ngay sau thao tác Dừng.
     */
    this.batchGeneration++;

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

    // Huỷ tất cả các task đang chạy
    for (const [wId, task] of this.activeTasks.entries()) {
      try {
        task.abortController.abort();
        this.chunkStatuses.set(task.chunk.sequence, {
          status: 'idle',
          message: 'Đang dừng',
        });
        this.broadcastChunkStatus(
          task.chunk.sequence,
          'idle',
          `⏹ Đang dừng Đoạn #${task.chunk.sequence} trên Luồng #${wId}.`,
        );
      } catch (_) {}
    }

    // Đóng toàn bộ tab ngầm Playwright
    for (const [wId, page] of this.workerPages.entries()) {
      if (wId > 1 && !page.isClosed()) {
        try {
          page.close().catch(() => {});
        } catch (_) {}
      }
    }
    this.workerPages.clear();

    // Dọn dẹp đóng các WebContentsView ngầm của Electron
    for (const [wId, view] of this.workerViews.entries()) {
      try {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.contentView.removeChildView(view);
        }
        view.webContents.close();
      } catch (_) {}
    }
    this.workerViews.clear();
    this.activeTabId = 1;
    this.updateWebviewVisibilityAndBounds();
    this.broadcastWorkerTabsUpdate();

    /*
     * Không đặt activeWorkers về 0 và không xóa activeTasks tại đây. Worker
     * đang chạy phải tự kết thúc trong finally để bộ đếm chỉ giảm đúng một
     * lần. Việc reset sớm trước đây làm activeWorkers âm và gây race với
     * batch kế tiếp.
     */
    this.powerController.stopBlock();

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('studio:ai-studio-progress', {
        status: 'aborted',
        message: '⏹ Đã dừng hàng đợi tác vụ sinh audio.',
      });
    }

    const stopped = await this.waitForIdle(15000);
    if (!stopped) {
      throw new Error(
        'Không thể xác nhận các tác vụ sinh audio đã dừng trong thời gian cho phép.',
      );
    }

    return true;
  }

  releaseExecutionOwnership() {
    this.executionGuard?.release(this.executionLease);
    this.executionLease = null;
    this.executionContext = null;
  }

  resolveIdleWaiters() {
    if (this.taskQueue.length > 0 || this.activeWorkers > 0) return;

    for (const resolve of this.idleWaiters) {
      resolve(true);
    }
    this.idleWaiters.clear();
  }

  isRunning() {
    return (
      this.taskQueue.length > 0 ||
      this.activeWorkers > 0 ||
      this.executionLease !== null
    );
  }

  async waitForIdle(timeoutMs = 15000) {
    if (this.taskQueue.length === 0 && this.activeWorkers === 0) {
      this.releaseExecutionOwnership();
      return true;
    }

    return new Promise((resolve) => {
      let timeoutId;
      const onIdle = (result) => {
        clearTimeout(timeoutId);
        this.idleWaiters.delete(onIdle);
        if (result) this.releaseExecutionOwnership();
        resolve(result);
      };
      timeoutId = setTimeout(() => onIdle(false), timeoutMs);
      this.idleWaiters.add(onIdle);
    });
  }


  /**
   * Trả trạng thái audio của project đang mở dưới dạng danh sách một phần tử
   * để các surface cũ tiếp tục hoạt động trong quá trình bỏ mô hình episode.
   */
  getEpisodesList() {
    try {
      const { project, manifestPath } = this.getProjectAudioPaths();
      const manifest = readJsonSafe(manifestPath, null);
      if (!manifest?.results?.length) return [];

      return [{
        ...manifest,
        id: project.id,
        name: project.name,
      }];
    } catch (_error) {
      return [];
    }
  }
}

module.exports = { AiStudioHost };
