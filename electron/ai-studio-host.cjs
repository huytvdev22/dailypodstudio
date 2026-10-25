// electron/ai-studio-host.cjs
// Tuân thủ toàn diện Mục 6 của design.md: Tự động hoá 100% Google AI Studio
// Sử dụng Playwright-Core kết nối qua CDP (Chrome DevTools Protocol) + WebContentsView
// Kế thừa toàn bộ logic đã kiểm chứng từ content-helper (GoogleAIStudioSpeechPanel)
// Hỗ trợ xử lý song song đa tab (Worker Pool Concurrency) cho từng Chunk kịch bản

const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { writeAtomicFile, writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

class AiStudioHost {
  constructor({ cdpPort = 9225, userDataPath, powerController, logger = console }) {
    this.cdpPort = cdpPort;
    this.userDataPath = userDataPath;
    this.powerController = powerController;
    this.logger = logger;

    this.view = null;
    this.browser = null;
    this.mainWindow = null;

    // Quản lý xử lý song song (Concurrency Controller)
    this.taskQueue = [];
    this.isProcessingQueue = false;
    this.currentTask = null;
    this.chunkStatuses = new Map(); // sequence -> { status, result, error }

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

    mainWindow.contentView.addChildView(this.view);
    this.view.setVisible(false); // Ẩn mặc định cho đến khi vào Trạm 3

    const targetUrl = 'https://aistudio.google.com/generate-speech?model=gemini-2.5-pro-preview-tts';
    this.logger.info(`[AiStudioHost] Đang nạp trang Google AI Studio: ${targetUrl}`);
    this.view.webContents.loadURL(targetUrl).catch((err) => {
      this.logger.warn(`[AiStudioHost] Không thể nạp trang AI Studio ngay: ${err.message}`);
    });
  }

  setBounds(bounds) {
    if (!this.view) return;
    try {
      this.view.setBounds({
        x: Math.max(0, Math.round(bounds.x || 0)),
        y: Math.max(0, Math.round(bounds.y || 0)),
        width: Math.max(10, Math.round(bounds.width || 0)),
        height: Math.max(10, Math.round(bounds.height || 0)),
      });
    } catch (err) {
      this.logger.warn(`[AiStudioHost] Lỗi setBounds: ${err.message}`);
    }
  }

  showView() {
    if (this.view) this.view.setVisible(true);
  }

  hideView() {
    if (this.view) this.view.setVisible(false);
  }

  reloadView() {
    if (this.view) this.view.webContents.reload();
  }

  /**
   * Kết nối Playwright vào Chromium của Electron qua cổng CDP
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

    // 1. Kiểm tra nếu đang ở trang chọn template: Click card "The Energetic Co-Host"
    const isEditorReady = await page.locator('ms-voice-settings, ms-speech-editor').count() > 0;
    if (!isEditorReady) {
      const coHostCard = page.locator('mat-card:has-text("The Energetic Co-Host"), [data-testid="dialog-example-card"]:has-text("The Energetic Co-Host")').first();
      if (await coHostCard.isVisible({ timeout: 5000 }).catch(() => false)) {
        this.logger.info('[AiStudioHost] Click chọn mẫu "The Energetic Co-Host"...');
        await coHostCard.click();
        await page.waitForTimeout(2000);
      }
    }

    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    // =========================================================================
    // BƯỚC 1: Click button "Text" (data-value="TEXT") để chuyển sang chế độ Text Prompt
    // =========================================================================
    this.logger.info('[AiStudioHost] B1: Chuyển sang chế độ nhập kịch bản (Text Mode)...');
    try {
      // Đóng panel phụ nếu có dialog đang mở
      const closeBtn = page.locator('button[data-test-close-button], button[aria-label="Close panel"], button[mat-dialog-close]').first();
      if (await closeBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
        await closeBtn.click();
        await page.waitForTimeout(300);
      }

      const textBtn = page.locator('button[data-value="TEXT"]').first();
      if (await textBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
        await textBtn.click();
        await page.waitForTimeout(500);
      } else {
        await page.evaluate(() => {
          const btn = document.querySelector('button[data-value="TEXT"]');
          if (btn) btn.click();
        });
        await page.waitForTimeout(500);
      }
    } catch (err) {
      this.logger.warn(`[AiStudioHost] Cảnh báo khi click nút Text: ${err.message}`);
    }

    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    // =========================================================================
    // BƯỚC 2: Điền nội dung kịch bản chunk vào ô <textarea aria-label="Enter a prompt">
    // =========================================================================
    this.logger.info(`[AiStudioHost] B2: Điền nội dung kịch bản Đoạn #${chunk.sequence} vào Prompt...`);
    const promptInput = page.locator('textarea[aria-label="Enter a prompt"], .transcript-text textarea, .style-instructions-textarea textarea, textarea[aria-label*="prompt"]').first();
    await promptInput.waitFor({ state: 'visible', timeout: 15000 });
    await promptInput.click();
    await promptInput.fill(chunk.text);
    await page.waitForTimeout(300);

    // Kích hoạt dispatch events để Angular Form đồng bộ chắc chắn
    await page.evaluate(({ text }) => {
      let ta = document.querySelector('textarea[aria-label="Enter a prompt"]')
        || document.querySelector('.transcript-text textarea')
        || document.querySelector('.style-instructions-textarea textarea');
      if (ta) {
        ta.focus();
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        if (nativeSetter) {
          nativeSetter.call(ta, text);
        } else {
          ta.value = text;
        }
        ta.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        try {
          ta.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: text }));
        } catch (_) {}
        ta.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      }
    }, { text: chunk.text });

    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    // =========================================================================
    // BƯỚC 3: Phân tích thứ tự Speaker từ kịch bản & Chọn Voice vào các ô
    // =========================================================================
    this.logger.info('[AiStudioHost] B3: Phân tích thứ tự Speaker và gán Voice tương ứng...');
    let spk1 = profile?.InputValue1 || '';
    let voice1 = profile?.Voice1 || '';
    let spk2 = profile?.InputValue2 || '';
    let voice2 = profile?.Voice2 || '';

    let slot0Speaker = spk1;
    let slot0Voice = voice1;
    let slot1Speaker = spk2;
    let slot1Voice = voice2;

    if (spk1 && spk2) {
      const firstSpeaker = this.detectSpeakerOrder(chunk.text, spk1, spk2);
      if (firstSpeaker === 2) {
        this.logger.info(`[AiStudioHost] 🔄 Phát hiện Speaker 2 ("${spk2}") nói trước Speaker 1 ("${spk1}"). Đảo slot 0 và 1!`);
        slot0Speaker = spk2;
        slot0Voice = voice2;
        slot1Speaker = spk1;
        slot1Voice = voice1;
      } else {
        this.logger.info(`[AiStudioHost] ✅ Speaker 1 ("${spk1}") nói trước hoặc theo thứ tự mặc định.`);
      }
    }

    // Đặt tên Speaker Slot 0 & Slot 1
    const voiceSettings = page.locator('ms-voice-settings');
    await voiceSettings.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const count = await voiceSettings.count();

    if (count >= 2) {
      if (slot0Speaker) {
        const input0 = voiceSettings.nth(0).locator('input[aria-label="Speaker name"], input.speaker-alias-input').first();
        if (await input0.isVisible({ timeout: 2000 }).catch(() => false)) {
          await input0.fill(slot0Speaker);
        }
      }
      if (slot1Speaker) {
        const input1 = voiceSettings.nth(1).locator('input[aria-label="Speaker name"], input.speaker-alias-input').first();
        if (await input1.isVisible({ timeout: 2000 }).catch(() => false)) {
          await input1.fill(slot1Speaker);
        }
      }

      // Chọn Voice tương ứng cho từng Slot
      if (slot0Voice) {
        await this.selectVoiceOnPage(page, 0, slot0Voice);
      }
      if (slot1Voice) {
        await this.selectVoiceOnPage(page, 1, slot1Voice);
      }
    }

    // Điền Scene & Sample Context nếu có trong profile
    const sceneText = profile?.scene || profile?.sceneInstructions || '';
    if (sceneText) {
      try {
        const sceneArea = page.locator('textarea[aria-label="Scene"], mat-form-field:has-text("Scene") textarea').first();
        if (await sceneArea.isVisible({ timeout: 2000 }).catch(() => false)) {
          await sceneArea.fill(sceneText);
        }
      } catch (_) {}
    }

    const sampleContextText = profile?.sampleContext || profile?.styleInstructions || '';
    if (sampleContextText) {
      try {
        const sampleArea = page.locator('textarea[aria-label="Sample Context"], mat-form-field:has-text("Sample Context") textarea').first();
        if (await sampleArea.isVisible({ timeout: 2000 }).catch(() => false)) {
          await sampleArea.fill(sampleContextText);
        }
      } catch (_) {}
    }

    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    // =========================================================================
    // BƯỚC 4: Kích hoạt nút Run (button.ctrl-enter-submits)
    // =========================================================================
    this.logger.info('[AiStudioHost] B4: Click nút Run để sinh giọng...');
    const runButton = page.locator('button.ctrl-enter-submits, ms-run-button button:has-text("Run"), ms-run-button button').first();
    await runButton.waitFor({ state: 'visible', timeout: 8000 });
    await runButton.click();

    // 8. Chờ quá trình sinh hoàn tất (Tối đa 3 phút)
    this.logger.info(`[AiStudioHost] Đang chờ Google AI Studio sinh Audio cho Chunk #${chunk.sequence}...`);

    let audioSrc = null;
    const maxWaitTime = 180000;
    const startWait = Date.now();

    while (Date.now() - startWait < maxWaitTime) {
      if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

      const audioLocator = page.locator('ms-music-player audio, audio').first();
      const hasAudio = await audioLocator.count();
      if (hasAudio > 0) {
        const src = await audioLocator.getAttribute('src');
        if (src && (src.startsWith('data:audio/') || src.startsWith('blob:') || src.startsWith('http'))) {
          const isButtonBusy = await page.locator('ms-run-button button[type="button"]').count();
          if (isButtonBusy === 0) {
            audioSrc = src;
            break;
          }
        }
      }
      await page.waitForTimeout(500);
    }

    if (!audioSrc) {
      throw new Error(`Timeout quá 3 phút khi chờ sinh âm thanh cho Chunk #${chunk.sequence}.`);
    }

    // 9. Trích xuất âm thanh và lưu file WAV
    const episodeDir = path.join(this.episodesDir, episodeId || 'default_episode');
    const chunksDir = path.join(episodeDir, 'chunks');
    if (!fs.existsSync(chunksDir)) {
      fs.mkdirSync(chunksDir, { recursive: true });
    }

    const chunkFileName = `chunk_${String(chunk.sequence).padStart(3, '0')}.wav`;
    const chunkFilePath = path.join(chunksDir, chunkFileName);

    if (audioSrc.startsWith('data:audio/')) {
      const base64Data = audioSrc.replace(/^data:audio\/\w+;base64,/, '');
      const audioBuffer = Buffer.from(base64Data, 'base64');
      writeAtomicFile(chunkFilePath, audioBuffer);
    } else {
      const base64FromBlob = await page.evaluate(async (src) => {
        const response = await fetch(src);
        const blob = await response.blob();
        return new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
      }, audioSrc);

      const base64Data = base64FromBlob.replace(/^data:audio\/\w+;base64,/, '');
      writeAtomicFile(chunkFilePath, Buffer.from(base64Data, 'base64'));
    }

    this.logger.info(`[AiStudioHost] ✅ Đã lưu file âm thanh Chunk #${chunk.sequence}: ${chunkFilePath}`);
    return {
      sequence: chunk.sequence,
      speaker: chunk.speaker,
      chunkFileName,
      chunkFilePath,
      sizeBytes: fs.statSync(chunkFilePath).size,
    };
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
   * Bộ điều phối hàng đợi tác vụ sinh audio tự động
   */
  async processQueue() {
    if (this.taskQueue.length === 0) return;
    if (this.isProcessingQueue) return;

    this.isProcessingQueue = true;
    this.powerController.startBlock();

    while (this.taskQueue.length > 0) {
      const task = this.taskQueue.shift();
      if (!task) break;

      const seq = task.chunk.sequence;
      this.currentTask = task;

      this.chunkStatuses.set(seq, { status: 'rendering', message: 'Đang mở trang AI Studio và điền cấu hình...' });
      this.broadcastChunkStatus(seq, 'rendering', `Đang sinh Audio cho Đoạn #${seq} (${task.chunk.speaker})...`);

      try {
        const page = await this.getMainAiStudioPage();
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
        this.logger.error(`[AiStudioHost] Lỗi sinh Audio Chunk #${seq}: ${err.message}`);
        this.chunkStatuses.set(seq, { status: 'error', error: err.message });
        this.broadcastChunkStatus(seq, 'error', `❌ Lỗi Đoạn #${seq}: ${err.message}`, null, err.message);
      } finally {
        this.currentTask = null;
        // Nghỉ một chút giữa các chunk để DOM ổn định
        await new Promise((r) => setTimeout(r, 1200));
      }
    }

    this.isProcessingQueue = false;
    this.powerController.stopBlock();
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
   * Chạy Batch hàng loạt cho tất cả chunks (tương thích nút Batch Run cũ)
   */
  async runBatchAutomation({ chunks, profile, episodeId = 'ep_' + Date.now() }, onProgress) {
    this.logger.info(`[AiStudioHost] Đẩy toàn bộ ${chunks.length} chunks vào hàng đợi xử lý song song...`);
    for (const chunk of chunks) {
      await this.enqueueChunkSpeech({ chunk, profile, episodeId });
    }
    return { status: 'queued', total: chunks.length };
  }

  /**
   * Dừng khẩn cấp toàn bộ các tác vụ đang chạy
   */
  stopBatchAutomation() {
    this.logger.info('[AiStudioHost] Dừng khẩn cấp toàn bộ tác vụ...');
    this.taskQueue = [];
    if (this.currentTask) {
      this.currentTask.abortController.abort();
      this.broadcastChunkStatus(this.currentTask.chunk.sequence, 'error', 'Tác vụ đã bị người dùng dừng.');
      this.currentTask = null;
    }
    this.isProcessingQueue = false;
    this.powerController.stopBlock();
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
