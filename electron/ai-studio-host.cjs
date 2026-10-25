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

class AiStudioHost {
  constructor({ cdpPort = 9225, userDataPath, powerController, logger = console }) {
    this.cdpPort = cdpPort;
    this.userDataPath = userDataPath;
    this.powerController = powerController;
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
    this.currentBounds = { x: 0, y: 0, width: 0, height: 0 };

    this.episodesDir = path.join(this.userDataPath, 'episodes');
    if (!fs.existsSync(this.episodesDir)) {
      fs.mkdirSync(this.episodesDir, { recursive: true });
    }
  }

  /**
   * Khởi tạo WebContentsView nhúng Google AI Studio vào cửa sổ chính
   */
  attachView(mainWindow) {
    this.mainWindow = mainWindow;
    if (this.view) return;

    const { WebContentsView } = require('electron');
    this.view = new WebContentsView({
      webPreferences: {
        partition: 'persist:google-ai-studio',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    // Giả lập 100% User-Agent chuẩn của Google Chrome trên macOS (loại bỏ Electron để không bị Google AI Studio chặn bot)
    const cleanChromeUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
    this.view.webContents.setUserAgent(cleanChromeUA);

    // Xóa cờ navigator.webdriver ngay khi DOM load
    this.view.webContents.on('dom-ready', () => {
      this.view.webContents.executeJavaScript(`
        try {
          Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        } catch (_) {}
      `).catch(() => {});
    });

    mainWindow.contentView.addChildView(this.view);
    this.view.setVisible(false); // Ẩn mặc định cho đến khi vào Trạm 3

    const targetUrl = 'https://aistudio.google.com/generate-speech?model=gemini-2.5-pro-preview-tts';
    this.logger.info(`[AiStudioHost] Đang nạp trang Google AI Studio: ${targetUrl}`);
    this.view.webContents.loadURL(targetUrl).catch((err) => {
      this.logger.warn(`[AiStudioHost] Không thể nạp trang AI Studio ngay: ${err.message}`);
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
      this.logger.warn(`[AiStudioHost] Lỗi setBounds: ${err.message}`);
    }
  }

  switchWorkerTab(tabId) {
    this.activeTabId = Math.max(1, Number(tabId) || 1);
    this.logger.info(`[AiStudioHost] 📑 Chuyển sang Tab Luồng #${this.activeTabId}`);
    this.updateWebviewVisibilityAndBounds();
    this.broadcastWorkerTabsUpdate();
    return { success: true, activeTabId: this.activeTabId, isHidden: this.isWebviewHidden };
  }

  setWebviewVisibility(visible) {
    this.isWebviewHidden = !visible;
    this.logger.info(`[AiStudioHost] 👁️ Cập nhật chế độ hiển thị WebContentsView: ${visible ? 'Hiện trực quan' : 'Ẩn (Chạy nền tiết kiệm CPU/GPU)'}`);
    this.updateWebviewVisibilityAndBounds();
    this.broadcastWorkerTabsUpdate();
    return { success: true, isHidden: this.isWebviewHidden, activeTabId: this.activeTabId };
  }

  updateWebviewVisibilityAndBounds() {
    const { width, height, x, y } = this.currentBounds;
    const isZeroSize = width <= 10 || height <= 10;

    // Nếu đang bật chế độ Chạy nền (Headless) hoặc kích thước container không hợp lệ: ẩn toàn bộ
    if (this.isWebviewHidden || isZeroSize) {
      if (this.view) this.view.setVisible(false);
      for (const wv of this.workerViews.values()) {
        wv.setVisible(false);
      }
      return;
    }

    // Nếu tab đang chọn là Luồng 1 (WebContentsView chính)
    if (this.activeTabId === 1) {
      for (const wv of this.workerViews.values()) {
        wv.setVisible(false);
      }
      if (this.view) {
        this.view.setBounds({ x, y, width, height });
        this.view.setVisible(true);
      }
    } else {
      // Nếu tab đang chọn là các luồng ngầm (Luồng 2, 3...)
      if (this.view) this.view.setVisible(false);
      for (const [wId, wv] of this.workerViews.entries()) {
        if (wId === this.activeTabId) {
          wv.setBounds({ x, y, width, height });
          wv.setVisible(true);
        } else {
          wv.setVisible(false);
        }
      }
    }
  }

  showView() {
    this.updateWebviewVisibilityAndBounds();
  }

  hideView() {
    if (this.view) this.view.setVisible(false);
    for (const wv of this.workerViews.values()) {
      wv.setVisible(false);
    }
  }

  reloadView() {
    if (this.activeTabId === 1 && this.view) {
      this.view.webContents.reload();
    } else if (this.workerViews.has(this.activeTabId)) {
      this.workerViews.get(this.activeTabId).webContents.reload();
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
    this.logger.info(`[AiStudioHost] Đang kết nối Playwright qua CDP: ${cdpUrl}`);

    try {
      this.browser = await chromium.connectOverCDP(cdpUrl);
      this.logger.info(`[AiStudioHost] Kết nối Playwright CDP thành công!`);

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
      this.logger.error(`[AiStudioHost] Lỗi kết nối CDP: ${err.message}`);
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
      this.logger.info(`[AiStudioHost] Phát hiện dòng thoại: "${s1}" ở index ${idx1}, "${s2}" ở index ${idx2}`);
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
          this.logger.info(`[AiStudioHost] Speaker [${speakerIndex}] đã chọn sẵn giọng "${cleanVoiceName}". Bỏ qua.`);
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
      this.logger.warn(`[AiStudioHost] Lỗi chọn voice "${voiceName}" cho slot ${speakerIndex}: ${err.message}`);
      return false;
    }
  }

  /**
   * Thực hiện điền cấu hình giọng nói và nạp kịch bản cho 1 Chunk trên 1 page Playwright cụ thể
   */
  async executeChunkSpeechOnPage(page, { chunk, profile, episodeId, signal }) {
    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    const targetUrl = 'https://aistudio.google.com/generate-speech?model=gemini-2.5-pro-preview-tts';
    const currentUrl = page.url();

    if (!currentUrl.includes('generate-speech')) {
      this.logger.info(`[AiStudioHost] Điều hướng tới trang Speech Generation: ${targetUrl}`);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    }

    await page.waitForLoadState('domcontentloaded');

    // 1. Dọn dẹp và xóa hoàn toàn thẻ Audio cũ trên DOM trước khi chạy đoạn mới (tránh nhận nhầm audio cũ)
    await page.evaluate(() => {
      const oldAudio = document.querySelector('ms-music-player audio, audio');
      if (oldAudio) {
        try { oldAudio.pause(); } catch (_) {}
        oldAudio.removeAttribute('src');
        oldAudio.remove();
      }
    });

    // 2. Thực thi toàn bộ luồng tự động hoá điền cấu hình & bấm Run
    this.logger.info(`[AiStudioHost] 🚀 Chạy tự động hoá chuẩn extension cho Đoạn #${chunk.sequence}...`);
    const scriptResult = await page.evaluate(executeAiStudioScript, {
      settings: profile,
      chunkText: chunk.text,
    });
    this.logger.info(`[AiStudioHost] ✅ Đã hoàn tất điền cấu hình & bấm Run: Slot0="${scriptResult?.slot0Speaker}" (${scriptResult?.slot0Voice}), Slot1="${scriptResult?.slot1Speaker}" (${scriptResult?.slot1Voice})`);

    // 3. Đợi 2 giây để AI Studio chắc chắn chuyển sang trạng thái sinh âm thanh (nút Run chuyển sang Stop)
    await page.waitForTimeout(2000);

    // 4. Chờ quá trình sinh hoàn tất: Khi tạo xong AI Studio tự động play và nút Pause xuất hiện
    this.logger.info(`[AiStudioHost] ⏳ Đang đợi AI Studio sinh xong âm thanh cho Đoạn #${chunk.sequence}...`);

    let audioSrc = null;
    const maxWaitTime = 300000; // 5 phút
    const startWait = Date.now();

    while (Date.now() - startWait < maxWaitTime) {
      if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

      const checkResult = await page.evaluate(() => {
        // Dấu hiệu 1: Nút Run đang bận
        const runBtn = document.querySelector('ms-run-button button');
        const isStillProcessing = runBtn ? (
          runBtn.innerText.includes('Stop') ||
          runBtn.classList.contains('stoppable') ||
          runBtn.getAttribute('aria-label')?.includes('Stop')
        ) : false;

        // Dấu hiệu 2: Nút Pause xuất hiện (chuẩn thẻ HTML của AI Studio khi tạo xong và tự động phát)
        const pauseBtn =
          document.querySelector('button.play-pause-button[aria-label="Pause"]') ||
          document.querySelector('button[aria-label="Pause"]') ||
          document.querySelector('ms-music-player button.play-pause-button');

        // Dấu hiệu 3: Thẻ audio có src
        const audioEl = document.querySelector('ms-music-player audio, audio');
        const currentSrc = audioEl ? (audioEl.getAttribute('src') || audioEl.src) : null;
        const hasAudio = currentSrc && (currentSrc.startsWith('data:audio/') || currentSrc.startsWith('blob:'));

        // Điều kiện hoàn tất chuẩn xác:
        // Đã có audio VÀ (Nút Pause đang hiển thị HOẶC Nút Run đã hết trạng thái bận)
        if (hasAudio && (!isStillProcessing || pauseBtn)) {
          // Tự động click nút Pause ngay lập tức vì mặc định tạo xong nó sẽ tự play
          if (pauseBtn) {
            pauseBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          }
          if (audioEl && !audioEl.paused) {
            try { audioEl.pause(); } catch (_) {}
          }

          return { completed: true, src: currentSrc };
        }
        return { completed: false, isStillProcessing };
      });

      if (checkResult.completed && checkResult.src) {
        audioSrc = checkResult.src;
        this.logger.info(`[AiStudioHost] 🎯 Đã bắt thành công Audio cho Đoạn #${chunk.sequence} và tự động click Pause!`);
        break;
      }

      await page.waitForTimeout(400);
    }

    if (!audioSrc) {
      throw new Error(`Timeout quá 5 phút khi chờ sinh âm thanh cho Chunk #${chunk.sequence}.`);
    }


    // 9. Trích xuất âm thanh và lưu file WAV bằng logic chuẩn từ audio-base64-to-wav
    const episodeDir = path.join(this.episodesDir, episodeId || 'default_episode');
    const chunksDir = path.join(episodeDir, 'chunks');
    if (!fs.existsSync(chunksDir)) {
      fs.mkdirSync(chunksDir, { recursive: true });
    }

    const chunkFileName = `chunk_${String(chunk.sequence).padStart(3, '0')}.wav`;
    const chunkFilePath = path.join(chunksDir, chunkFileName);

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
      sizeBytes: saveMeta.sizeBytes,
      sizeFormatted: saveMeta.sizeFormatted,
      duration: saveMeta.duration,
      durationFormatted: saveMeta.durationFormatted,
    };

    // Tự động cập nhật episode.json để đồng bộ kết quả tức thì
    try {
      const metaPath = path.join(episodeDir, 'episode.json');
      const epMeta = readJsonSafe(metaPath, {
        id: episodeId || 'default_episode',
        createdAt: new Date().toISOString(),
        profile,
        totalChunks: 0,
        status: 'in-progress',
        results: [],
      });
      const idx = epMeta.results.findIndex((r) => r.sequence === chunk.sequence);
      if (idx >= 0) {
        epMeta.results[idx] = chunkResult;
      } else {
        epMeta.results.push(chunkResult);
        epMeta.results.sort((a, b) => a.sequence - b.sequence);
      }
      epMeta.totalChunks = Math.max(epMeta.totalChunks, epMeta.results.length);
      writeAtomicJson(metaPath, epMeta);
    } catch (metaErr) {
      this.logger.warn(`[AiStudioHost] Không thể ghi episode.json: ${metaErr.message}`);
    }

    this.logger.info(`[AiStudioHost] ✅ Đã lưu file âm thanh Chunk #${chunk.sequence} (${saveMeta.sizeFormatted}, ${saveMeta.durationFormatted}): ${chunkFilePath}`);
    return chunkResult;
  }

  /**
   * Đưa 1 Chunk vào hàng đợi xử lý song song (Song song hóa qua Browser Context Pages)
   */
  async enqueueChunkSpeech({ chunk, profile, episodeId = 'ep_default' }) {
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

    this.logger.info(`[AiStudioHost] 🎙️ Xếp hàng Chunk #${seq} với Profile Firestore: Spk1="${targetProfile?.InputValue1}" (${targetProfile?.Voice1}), Spk2="${targetProfile?.InputValue2}" (${targetProfile?.Voice2})`);

    this.chunkStatuses.set(seq, { status: 'queued', message: 'Đã vào hàng đợi...' });
    this.broadcastChunkStatus(seq, 'queued', 'Đã xếp vào hàng đợi sinh voice...');

    const taskItem = {
      chunk,
      profile: targetProfile,
      episodeId,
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

    for (const ctx of contexts) {
      for (const p of ctx.pages()) {
        const url = p.url();
        if (url.includes('aistudio.google.com')) {
          return p;
        }
      }
    }

    if (contexts.length > 0 && contexts[0].pages().length > 0) {
      return contexts[0].pages()[0];
    }

    throw new Error('Chưa tìm thấy trang Google AI Studio trong ứng dụng. Vui lòng mở Trạm 3 để nạp trang.');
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

    this.logger.info(`[AiStudioHost] 🌐 Đang khởi tạo Worker View ngầm cho Luồng #${workerId}...`);
    const { WebContentsView } = require('electron');

    const cleanChromeUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
    const workerView = new WebContentsView({
      webPreferences: {
        partition: 'persist:google-ai-studio', // Dùng chung 100% session & tài khoản Google đã đăng nhập
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    workerView.webContents.setUserAgent(cleanChromeUA);
    workerView.webContents.on('dom-ready', () => {
      workerView.webContents.executeJavaScript(`
        try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); } catch (_) {}
      `).catch(() => {});
    });

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.contentView.addChildView(workerView);
      if (this.activeTabId === workerId && !this.isWebviewHidden && this.currentBounds.width > 10) {
        workerView.setBounds(this.currentBounds);
        workerView.setVisible(true);
      } else {
        workerView.setVisible(false);
        workerView.setBounds({ x: 0, y: 0, width: 200, height: 200 });
      }
    }

    this.workerViews.set(workerId, workerView);
    this.broadcastWorkerTabsUpdate();

    const targetUrl = 'https://aistudio.google.com/generate-speech?model=gemini-2.5-pro-preview-tts';
    this.logger.info(`[AiStudioHost] Luồng #${workerId}: Đang nạp trang AI Studio...`);
    try {
      await workerView.webContents.loadURL(targetUrl);
    } catch (loadErr) {
      if (loadErr.message && loadErr.message.includes('ERR_ABORTED')) {
        this.logger.info(`[AiStudioHost] Luồng #${workerId}: Bỏ qua ERR_ABORTED trong quá trình nạp (redirect).`);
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
    this.logger.info(`[AiStudioHost] ✅ Luồng #${workerId} đã kết nối thành công với Playwright!`);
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
        episodeId: task.episodeId,
        signal: task.abortController.signal,
      });

      this.chunkStatuses.set(seq, { status: 'completed', result });
      this.broadcastChunkStatus(seq, 'completed', `✅ Hoàn thành Đoạn #${seq}! Đã lưu ${result.chunkFileName}`, result);
    } catch (err) {
      if (task.abortController.signal.aborted || err.message?.includes('Target page, context or browser has been closed') || err.message?.includes('Target closed')) {
        this.logger.info(`[AiStudioHost] [${workerLabel}] Đoạn #${seq} đã dừng do người dùng dừng tác vụ.`);
        this.chunkStatuses.set(seq, { status: 'idle', message: 'Đã dừng' });
        this.broadcastChunkStatus(seq, 'idle', `⏹ Đoạn #${seq} đã dừng theo yêu cầu.`);
      } else {
        this.logger.error(`[AiStudioHost] [${workerLabel}] Lỗi sinh Audio Chunk #${seq}: ${err.message}`);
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
  async runBatchAutomation({ chunks, profile, episodeId = 'ep_' + Date.now(), concurrency = 2 }, onProgress) {
    this.concurrency = Math.max(1, Math.min(4, Number(concurrency) || 2));
    this.logger.info(`[AiStudioHost] 🚀 Khởi chạy Worker Pool (${this.concurrency} luồng song song) cho ${chunks.length} chunks...`);
    for (const chunk of chunks) {
      await this.enqueueChunkSpeech({ chunk, profile, episodeId });
    }
    return { status: 'queued', total: chunks.length, concurrency: this.concurrency };
  }

  /**
   * Dừng khẩn cấp toàn bộ các tác vụ đang chạy trên tất cả workers
   */
  stopBatchAutomation() {
    this.logger.info('[AiStudioHost] Dừng khẩn cấp toàn bộ tác vụ Worker Pool...');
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
   * Lấy danh sách các tập Podcast đã tạo
   */
  getEpisodesList() {
    if (!fs.existsSync(this.episodesDir)) return [];
    const entries = fs.readdirSync(this.episodesDir, { withFileTypes: true });
    const list = [];
    for (const ent of entries) {
      if (ent.isDirectory()) {
        const metaPath = path.join(this.episodesDir, ent.name, 'episode.json');
        const meta = readJsonSafe(metaPath, null);
        if (meta) {
          list.push(meta);
        }
      }
    }
    return list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  }
}

module.exports = { AiStudioHost };
