// electron/ai-studio-host.cjs
// Tuân thủ toàn diện Mục 6 của design.md: Tự động hoá 100% Google AI Studio
// Sử dụng Playwright-Core kết nối qua CDP (Chrome DevTools Protocol) + WebContentsView
// Kế thừa toàn bộ logic đã kiểm chứng từ content-helper (GoogleAIStudioSpeechPanel)
// Hỗ trợ xử lý song song đa tab (Worker Pool Concurrency) cho từng Chunk kịch bản

const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { writeAtomicFile, writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');
const { executeAiStudioScript } = require('./ai-studio-script.cjs');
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

class AiStudioHost {
  constructor({
    cdpPort = 9225,
    userDataPath,
    powerController,
    projectManager,
    logger = console,
  }) {
    this.cdpPort = cdpPort;
    this.userDataPath = userDataPath;
    this.powerController = powerController;
    this.projectManager = projectManager;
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

    this.activeTabId = 1; // Tab hiện tại đang hiển thị (1 = main view, 2 = workerView 2, ...)
    this.isWebviewHidden = false; // Chế độ chạy nền (Headless Mode)
    this.zoomFactor = 1;
    this.currentBounds = { x: 0, y: 0, width: 0, height: 0 };

    this.metaLock = Promise.resolve();
  }

  getProjectAudioPaths() {
    const project = this.projectManager?.getActiveProject();
    if (!project?.projectDirectory) {
      throw new Error('Chưa có dự án đang mở để lưu audio.');
    }

    const projectRoot = path.resolve(project.projectDirectory);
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

  createNextChunkRunDirectory() {
    const { chunksRoot } = this.getProjectAudioPaths();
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

  getLatestChunkRunDirectory() {
    const { chunksRoot } = this.getProjectAudioPaths();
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

  getNextAudioFile(sequence, chunkDirectory) {
    const numericSequence = Number(sequence);
    if (!Number.isInteger(numericSequence) || numericSequence <= 0) {
      throw new Error('Số thứ tự đoạn audio không hợp lệ.');
    }

    const { projectRoot } = this.getProjectAudioPaths();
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
  async saveProjectChunkResult(profile, chunkResult) {
    this.metaLock = this.metaLock.then(async () => {
      try {
        const { project, manifestPath } = this.getProjectAudioPaths();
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
        this.logger.warn(
          `[AiStudioHost] Failed to update audio manifest: ${metaErr.message}`,
        );
      }
    });
    await this.metaLock;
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

    mainWindow.contentView.addChildView(this.view);
    // Giữ visible: true nhưng đẩy ra ngoài màn hình để Chromium duy trì 100% render loop, timer và RAF
    this.view.setBounds({ x: -10000, y: -10000, width: 1280, height: 800 });
    this.view.setVisible(true);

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

    // KỸ THUẬT CALM TECH CHO CHẾ ĐỘ CHẠY NỀN:
    // Tuyệt đối KHÔNG dùng setVisible(false) vì Chromium sẽ ngắt hoàn toàn RequestAnimationFrame,
    // bóp nghẽn timers, và khiến Angular của Google AI Studio không cập nhật DOM hay nhận diện audio.
    // Thay vào đó, đặt Bounds ra ngoài màn hình (-10000, -10000) và giữ setVisible(true).
    if (this.isWebviewHidden || isZeroSize) {
      if (this.view) {
        this.view.setBounds(OFFSCREEN_BOUNDS);
        this.view.setVisible(true);
      }
      for (const wv of this.workerViews.values()) {
        wv.setBounds(OFFSCREEN_BOUNDS);
        wv.setVisible(true);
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
    if (this.view) {
      this.view.setBounds(OFFSCREEN_BOUNDS);
      this.view.setVisible(true);
    }
    for (const wv of this.workerViews.values()) {
      wv.setBounds(OFFSCREEN_BOUNDS);
      wv.setVisible(true);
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
   * Phát hiện thứ tự Speaker xuất hiện đầu tiên trong đoạn kịch bản thoại
   * Kế thừa chuẩn xác 100% từ GoogleAIStudioSpeechPanel.js
   * @param {string} text - Văn bản kịch bản thoại của chunk
   * @param {string} speaker1 - Tên Speaker 1 (vd: "李明")
   * @param {string} speaker2 - Tên Speaker 2 (vd: "王雨")
   * @returns {1|2} 1 nếu Speaker 1 nói trước (hoặc mặc định), 2 nếu Speaker 2 nói trước
   */
  detectSpeakerOrder(text, speaker1, speaker2) {
    if (!text || typeof text !== 'string') return 1;
    const s1 = (speaker1 || '').trim();
    const s2 = (speaker2 || '').trim();
    if (!s1 || !s2 || s1.toLowerCase() === s2.toLowerCase()) return 1;

    const escapeReg = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 1. Tìm speaker ở đầu dòng hoặc trước dấu hai chấm (: hoặc ： fullwidth)
    // Hỗ trợ cả emotion tag đứng trước: [excited] Tên: hoặc [Tên (Li Ming):]
    const pattern1 = `(?:^|\\n)\\s*(?:\\[[^\\]]+\\]\\s*)?${escapeReg(s1)}(?:\\s*\\([^)]+\\))?\\s*[:：]`;
    const pattern2 = `(?:^|\\n)\\s*(?:\\[[^\\]]+\\]\\s*)?${escapeReg(s2)}(?:\\s*\\([^)]+\\))?\\s*[:：]`;

    const reg1 = new RegExp(pattern1, 'i');
    const reg2 = new RegExp(pattern2, 'i');

    const match1 = text.match(reg1);
    const match2 = text.match(reg2);

    const idx1 = match1 ? match1.index : -1;
    const idx2 = match2 ? match2.index : -1;

    if (idx1 !== -1 && idx2 !== -1) {
      this.logger.info(`[AiStudioHost] Detected dialogue lines: "${s1}" at index ${idx1}, "${s2}" at index ${idx2}`);
      return idx1 < idx2 ? 1 : 2;
    }
    if (idx1 !== -1) return 1;
    if (idx2 !== -1) return 2;

    // 2. Fallback: Nếu không có dấu hai chấm, tìm vị trí xuất hiện đầu tiên của tên
    const pos1 = text.indexOf(s1);
    const pos2 = text.indexOf(s2);
    if (pos1 !== -1 && pos2 !== -1) {
      return pos1 < pos2 ? 1 : 2;
    }
    if (pos2 !== -1 && pos1 === -1) return 2;

    return 1;
  }

  /**
   * Chọn giọng đọc (Voice Selection) trong Dialog của AI Studio
   * Kế thừa từ selectVoice trong GoogleAIStudioSpeechPanel.js
   */
  async selectVoiceOnPage(page, speakerIndex, voiceName) {
    if (!voiceName || !voiceName.trim()) return false;
    const cleanVoiceName = voiceName.trim();

    try {
      const voiceSettings = page.locator('ms-voice-settings');
      const count = await voiceSettings.count();
      if (speakerIndex >= count) return false;

      const targetSetting = voiceSettings.nth(speakerIndex);

      // 1. Kiểm tra nếu giọng hiện tại đã đúng rồi thì bỏ qua
      const currentVoiceEl = targetSetting.locator('.voice-display-name').first();
      if (await currentVoiceEl.isVisible({ timeout: 1000 }).catch(() => false)) {
        const currentText = (await currentVoiceEl.textContent() || '').trim().toLowerCase();
        if (currentText === cleanVoiceName.toLowerCase()) {
          this.logger.info(`[AiStudioHost] Speaker [${speakerIndex}] already uses voice "${cleanVoiceName}". Skipping.`);
          return true;
        }
      }

      // 2. Mở dialog chọn giọng
      const trigger = targetSetting.locator('.active-voice-card-trigger, button[aria-label="Open voice settings"]').first();
      if (!(await trigger.isVisible({ timeout: 3000 }).catch(() => false))) {
        return false;
      }
      await trigger.click();

      // 3. Đợi Dialog mat-dialog-container xuất hiện
      const dialog = page.locator('mat-dialog-container, ms-speaker-settings-panel').first();
      await dialog.waitFor({ state: 'visible', timeout: 5000 });

      // Tìm kiếm bằng ô search voices
      const searchInput = dialog.locator('input[aria-label="Search voices"], .voice-search-input input').first();
      if (await searchInput.isVisible({ timeout: 2000 }).catch(() => false)) {
        await searchInput.fill(cleanVoiceName);
        await page.waitForTimeout(600);
      }

      // Click vào voice card
      const voiceCard = dialog.locator('.voice-card, button.voice-card-content')
        .filter({ hasText: new RegExp(cleanVoiceName, 'i') }).first();

      if (await voiceCard.isVisible({ timeout: 3000 }).catch(() => false)) {
        await voiceCard.click();
        await page.waitForTimeout(400);
      }

      // 4. Đóng Dialog
      const closeBtn = dialog.locator('button[aria-label="Close panel"], button[data-test-close-button], button[mat-dialog-close]').first();
      if (await closeBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await closeBtn.click();
      } else {
        await page.keyboard.press('Escape');
      }
      await page.waitForTimeout(400);
      return true;
    } catch (err) {
      this.logger.warn(`[AiStudioHost] Failed to select voice "${voiceName}" for slot ${speakerIndex}: ${err.message}`);
      return false;
    }
  }

  /**
   * Thực hiện điền cấu hình giọng nói và nạp kịch bản cho 1 Chunk trên 1 page Playwright cụ thể
   */
  async executeChunkSpeechOnPage(
    page,
    { chunk, profile, chunkDirectory, signal },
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

    // 1. Dọn dẹp trạng thái audio cũ trước khi chạy đoạn mới (tránh nhận nhầm audio cũ)
    // KHÔNG dùng .remove() để không làm hỏng Angular template binding của ms-music-player
    await page.evaluate(() => {
      const allAudios = Array.from(document.querySelectorAll('audio'));
      for (const a of allAudios) {
        try {
          a.pause();
          a.currentTime = 0;
        } catch (_) {}
        a.removeAttribute('src');
        a.src = '';
      }
    });

    // 2. Thực thi toàn bộ luồng tự động hoá điền cấu hình & bấm Run
    this.logger.info(`[AiStudioHost] 🚀 Running extension-compatible automation for Chunk #${chunk.sequence}...`);
    const scriptResult = await page.evaluate(executeAiStudioScript, {
      settings: profile,
      chunkText: chunk.text,
    });
    this.logger.info(`[AiStudioHost] ✅ Configuration completed and Run clicked: Slot0="${scriptResult?.slot0Speaker}" (${scriptResult?.slot0Voice}), Slot1="${scriptResult?.slot1Speaker}" (${scriptResult?.slot1Voice})`);

    // 3. Đợi 1.5 giây để AI Studio chắc chắn chuyển sang trạng thái sinh âm thanh
    await page.waitForTimeout(1500);

    // 4. Chờ quá trình sinh hoàn tất: Khi tạo xong AI Studio tự động play và nút Pause xuất hiện
    this.logger.info(`[AiStudioHost] ⏳ Waiting for AI Studio to generate audio for Chunk #${chunk.sequence}...`);

    let audioSrc = null;
    const maxWaitTime = 300000; // 5 phút
    const startWait = Date.now();

    while (Date.now() - startWait < maxWaitTime) {
      if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

      const checkResult = await page.evaluate(() => {
        // 1. Tìm tất cả thẻ audio trên trang (bao gồm ms-music-player audio hoặc thẻ audio độc lập)
        const allAudios = Array.from(document.querySelectorAll('ms-music-player audio, audio'));
        const activeAudio = allAudios.find((a) => {
          const src = a.getAttribute('src') || a.src || '';
          return src.startsWith('data:audio/') || src.startsWith('blob:');
        });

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

        // ĐIỀU KIỆN HOÀN TẤT CHUẨN XÁC:
        // Đã có thẻ audio với data/blob src VÀ một trong các điều kiện sau:
        // - Audio đang phát (!activeAudio.paused hoặc activeAudio.currentTime > 0)
        // - Hoặc có nút Pause hiển thị
        // - Hoặc có nút Download hiển thị
        // - Hoặc nút Run đã kết thúc (không còn Stop / type submit)
        const isAudioPlaying = activeAudio && (!activeAudio.paused || activeAudio.currentTime > 0);
        const hasFinishedIndicators = !isStillProcessing || !!pauseBtn || !!downloadBtn;

        if (activeAudio && (isAudioPlaying || hasFinishedIndicators)) {
          const currentSrc = activeAudio.getAttribute('src') || activeAudio.src;

          // PAUSE TRIỆT ĐỂ: Dừng toàn bộ thẻ audio lập tức để không phát âm thanh ồn ào ra loa
          allAudios.forEach((a) => {
            try {
              a.pause();
              a.currentTime = 0;
            } catch (_) {}
          });

          // Dispatch click nút Pause trên UI để đồng bộ state của Angular Material
          if (pauseBtn) {
            try {
              pauseBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            } catch (_) {}
          } else {
            const anyPlayPause = document.querySelector('button.play-pause-button, ms-music-player button.play-pause-button');
            if (anyPlayPause && anyPlayPause.getAttribute('aria-label') === 'Pause') {
              try {
                anyPlayPause.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
              } catch (_) {}
            }
          }

          return { completed: true, src: currentSrc };
        }

        return { completed: false, isStillProcessing };
      });

      if (checkResult.completed && checkResult.src) {
        audioSrc = checkResult.src;
        this.logger.info(`[AiStudioHost] 🎯 Captured audio for Chunk #${chunk.sequence} and clicked Pause.`);
        break;
      }

      await page.waitForTimeout(200);
    }

    if (!audioSrc) {
      throw new Error(`Timeout quá 5 phút khi chờ sinh âm thanh cho Chunk #${chunk.sequence}.`);
    }


    // 9. Mỗi lượt chạy sở hữu một thư mục chunk_NNN. Các đoạn trong lượt
    // được lưu thành audio1.wav, audio2.wav... Nếu tạo lại riêng một đoạn,
    // file mới tăng hậu tố audio1_1.wav, audio1_2.wav... và không ghi đè.
    const nextAudioFile = this.getNextAudioFile(
      chunk.sequence,
      chunkDirectory,
    );
    const chunkFileName = nextAudioFile.fileName;
    const chunkFilePath = nextAudioFile.filePath;

    let rawDataToSave = audioSrc;
    if (!audioSrc.startsWith('data:audio/')) {
      const base64FromBlob = await page.evaluate(async (src) => {
        const response = await fetch(src);
        const blob = await response.blob();
        return new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
      }, audioSrc);
      rawDataToSave = base64FromBlob;
    }

    const saveMeta = saveBase64ToWavFile(rawDataToSave, chunkFilePath);

    const chunkResult = {
      sequence: chunk.sequence,
      speaker: chunk.speaker,
      chunkFileName,
      chunkFilePath,
      chunkRelativePath: nextAudioFile.relativePath,
      version: nextAudioFile.version,
      sizeBytes: saveMeta.sizeBytes,
      sizeFormatted: saveMeta.sizeFormatted,
      duration: saveMeta.duration,
      durationFormatted: saveMeta.durationFormatted,
    };

    await this.saveProjectChunkResult(profile, chunkResult);

    this.logger.info(`[AiStudioHost] ✅ Saved audio for Chunk #${chunk.sequence} (${saveMeta.sizeFormatted}, ${saveMeta.durationFormatted}): ${chunkFilePath}`);
    return chunkResult;
  }

  /**
   * Đưa 1 Chunk vào hàng đợi xử lý song song (Song song hóa qua Browser Context Pages)
   */
  async enqueueChunkSpeech({ chunk, profile, chunkDirectory }) {
    const seq = chunk.sequence;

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

    const taskItem = {
      chunk,
      profile: targetProfile,
      chunkDirectory:
        chunkDirectory ||
        this.getLatestChunkRunDirectory() ||
        this.createNextChunkRunDirectory().chunkDirectory,
      abortController: new AbortController(),
    };

    this.taskQueue.push(taskItem);
    this.processQueue();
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
     * Không lấy trang AI Studio đầu tiên một cách tùy ý.
     * Ứng dụng đồng thời có trang Chat và trang Generate Speech; logic cũ
     * có thể chọn nhầm /prompts/new_chat nên toàn bộ selector Speaker,
     * Voice và ms-voice-settings đều không tồn tại.
     */
    const speechPage = aiStudioPages.find((page) =>
      page.url().includes('/generate-speech'),
    );
    if (speechPage) {
      return speechPage;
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
     * Nếu WebContentsView chính mới chuyển hướng hoặc Playwright chưa cập
     * nhật URL, đối chiếu chính xác bằng URL của view rồi điều hướng trang
     * đó tới Generate Speech. Không fallback sang trang Chat.
     */
    const mainViewUrl = this.view?.webContents.getURL() || '';
    const mainViewPage = aiStudioPages.find(
      (page) => page.url() === mainViewUrl,
    );

    if (mainViewPage) {
      await mainViewPage.goto(SPEECH_STUDIO_URL, {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      });
      return mainViewPage;
    }

    throw new Error(
      'Không tìm thấy trang Generate Speech của Google AI Studio. Vui lòng tải lại Web View tạo giọng.',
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

    // Chờ Playwright nhận diện page này qua CDP
    const browser = await this.ensureBrowser();
    let playwrightPage = null;
    const startFind = Date.now();

    while (Date.now() - startFind < 25000) {
      const contexts = browser.contexts();
      const mainPage = await this.getMainAiStudioPage().catch(() => null);

      for (const ctx of contexts) {
        for (const p of ctx.pages()) {
          if (p === mainPage) continue;

          // Kiểm tra xem page này đã được worker khác nhận chưa
          let isAssigned = false;
          for (const [otherId, otherPage] of this.workerPages.entries()) {
            if (otherId !== workerId && otherPage === p) {
              isAssigned = true;
              break;
            }
          }

          if (!isAssigned && p.url().includes('aistudio.google.com')) {
            playwrightPage = p;
            break;
          }
        }
        if (playwrightPage) break;
      }

      if (playwrightPage) break;
      await new Promise((r) => setTimeout(r, 600));
    }

    if (!playwrightPage) {
      throw new Error(`Không thể kết nối Playwright tới Worker View ngầm #${workerId}.`);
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
        this.activeWorkers--;
        this.activeTasks.delete(workerId);

        if (this.taskQueue.length > 0) {
          this.processQueue();
        } else if (this.activeWorkers === 0) {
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
        signal: task.abortController.signal,
      });

      this.chunkStatuses.set(seq, { status: 'completed', result });
      this.broadcastChunkStatus(seq, 'completed', `✅ Hoàn thành Đoạn #${seq}! Đã lưu ${result.chunkFileName}`, result);
    } catch (err) {
      if (task.abortController.signal.aborted || err.message?.includes('Target page, context or browser has been closed') || err.message?.includes('Target closed')) {
        this.logger.info(`[AiStudioHost] [${workerLabel}] Chunk #${seq} stopped by user.`);
        this.chunkStatuses.set(seq, { status: 'idle', message: 'Đã dừng' });
        this.broadcastChunkStatus(seq, 'idle', `⏹ Đoạn #${seq} đã dừng theo yêu cầu.`);
      } else {
        this.logger.error(`[AiStudioHost] [${workerLabel}] Failed to generate audio for Chunk #${seq}: ${err.message}`);
        this.chunkStatuses.set(seq, { status: 'error', error: err.message });
        this.broadcastChunkStatus(seq, 'error', `❌ Lỗi Đoạn #${seq}: ${err.message}`, null, err.message);
      }
    } finally {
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
    this.concurrency = Math.max(1, Math.min(4, Number(concurrency) || 2));
    const { chunkDirectory } = this.createNextChunkRunDirectory();
    this.logger.info(`[AiStudioHost] 🚀 Starting Worker Pool (${this.concurrency} concurrent workers) for ${chunks.length} chunks...`);
    for (const chunk of chunks) {
      await this.enqueueChunkSpeech({
        chunk,
        profile,
        chunkDirectory,
      });
    }
    return { status: 'queued', total: chunks.length, concurrency: this.concurrency };
  }

  /**
   * Dừng khẩn cấp toàn bộ các tác vụ đang chạy trên tất cả workers
   */
  stopBatchAutomation() {
    this.logger.info('[AiStudioHost] Stopping all Worker Pool tasks...');
    this.taskQueue = [];

    // Huỷ tất cả các task đang chạy
    for (const [wId, task] of this.activeTasks.entries()) {
      try {
        task.abortController.abort();
        this.broadcastChunkStatus(task.chunk.sequence, 'error', 'Tác vụ đã bị người dùng dừng.');
      } catch (_) {}
    }
    this.activeTasks.clear();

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

    this.activeWorkers = 0;
    this.powerController.stopBlock();

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send('studio:ai-studio-progress', {
        status: 'aborted',
        message: '⏹ Đã dừng hàng đợi tác vụ sinh audio.',
      });
    }
    return true;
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
