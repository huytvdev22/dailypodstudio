// electron/ai-studio-host.cjs
// Tuân thủ toàn diện Mục 6 của design.md: Tự động hoá 100% Google AI Studio
// Sử dụng Playwright-Core kết nối qua CDP (Chrome DevTools Protocol) + WebContentsView
// Kế thừa toàn bộ logic đã kiểm chứng từ content-helper (GoogleAIStudioSpeechPanel)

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
    this.page = null;
    this.isRunning = false;
    this.abortController = null;
    this.mainWindow = null;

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

    const targetUrl = 'https://aistudio.google.com/prompts/new_chat';
    this.logger.info(`[AiStudioHost] Đang nạp trang Google AI Studio: ${targetUrl}`);
    this.view.webContents.loadURL(targetUrl).catch((err) => {
      this.logger.warn(`[AiStudioHost] Không thể nạp trang AI Studio ngay: ${err.message}`);
    });
  }

  /**
   * Cập nhật vị trí hiển thị (Bounds) của WebContentsView khớp với DOM bên Renderer
   */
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
    if (this.view) {
      this.view.setVisible(true);
    }
  }

  hideView() {
    if (this.view) {
      this.view.setVisible(false);
    }
  }

  reloadView() {
    if (this.view) {
      this.view.webContents.reload();
    }
  }

  /**
   * Kết nối Playwright vào Chromium của Electron qua cổng CDP
   */
  async ensureConnected() {
    if (this.browser && this.page && !this.page.isClosed()) {
      return this.page;
    }

    const cdpUrl = `http://127.0.0.1:${this.cdpPort}`;
    this.logger.info(`[AiStudioHost] Đang kết nối Playwright qua CDP: ${cdpUrl}`);

    try {
      this.browser = await chromium.connectOverCDP(cdpUrl);
      const contexts = this.browser.contexts();

      // Tìm page đang nạp Google AI Studio
      for (const ctx of contexts) {
        for (const p of ctx.pages()) {
          const url = p.url();
          if (url.includes('aistudio.google.com')) {
            this.page = p;
            this.logger.info(`[AiStudioHost] Đã gắn kết nối Playwright vào tab AI Studio (${url})`);
            return this.page;
          }
        }
      }

      // Nếu chưa có tab AI Studio cụ thể, lấy tab đầu tiên
      if (!this.page && contexts.length > 0 && contexts[0].pages().length > 0) {
        this.page = contexts[0].pages()[0];
        this.logger.info(`[AiStudioHost] Đã gắn vào tab hiện hành: ${this.page.url()}`);
        return this.page;
      }

      throw new Error('Chưa tìm thấy trang Google AI Studio trong Chromium Electron.');
    } catch (err) {
      this.logger.error(`[AiStudioHost] Lỗi kết nối CDP: ${err.message}`);
      throw err;
    }
  }

  /**
   * Kế thừa logic phát hiện Speaker xuất hiện trước từ GoogleAIStudioSpeechPanel
   */
  detectFirstSpeaker(text, spk1, spk2) {
    if (!text || !spk1 || !spk2) return 1;
    const cleanSpk1 = spk1.trim().replace(/[:：]/g, '');
    const cleanSpk2 = spk2.trim().replace(/[:：]/g, '');

    const idx1 = text.indexOf(cleanSpk1);
    const idx2 = text.indexOf(cleanSpk2);

    if (idx1 === -1 && idx2 !== -1) return 2;
    if (idx2 === -1 && idx1 !== -1) return 1;
    if (idx1 !== -1 && idx2 !== -1) {
      return idx2 < idx1 ? 2 : 1;
    }
    return 1;
  }

  /**
   * Thực hiện điền cấu hình giọng nói và nạp kịch bản cho 1 Chunk
   */
  async executeChunkSpeech({ chunk, profile, episodeId, signal }) {
    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    const page = await this.ensureConnected();

    // 1. Kiểm tra trạng thái đăng nhập hoặc giao diện sẵn sàng
    await page.waitForLoadState('domcontentloaded');

    // 2. Điền Scene & Sample Context nếu có trong profile
    const sceneText = profile?.scene || profile?.sceneInstructions || '';
    if (sceneText) {
      try {
        const sceneArea = page.locator('textarea[aria-label*="Scene"], mat-form-field:has-text("Scene") textarea').first();
        if (await sceneArea.isVisible({ timeout: 2000 }).catch(() => false)) {
          await sceneArea.fill(sceneText);
        }
      } catch (_) {}
    }

    const sampleContextText = profile?.sampleContext || profile?.styleInstructions || '';
    if (sampleContextText) {
      try {
        const sampleArea = page.locator('textarea[aria-label*="Sample Context"], mat-form-field:has-text("Sample Context") textarea').first();
        if (await sampleArea.isVisible({ timeout: 2000 }).catch(() => false)) {
          await sampleArea.fill(sampleContextText);
        }
      } catch (_) {}
    }

    // 3. Phân tích thứ tự Speaker (Kế thừa từ GoogleAIStudioSpeechPanel.js)
    let spk1 = profile?.InputValue1 || '';
    let voice1 = profile?.Voice1 || '';
    let spk2 = profile?.InputValue2 || '';
    let voice2 = profile?.Voice2 || '';

    if (spk1 && spk2) {
      const firstSpeaker = this.detectFirstSpeaker(chunk.text, spk1, spk2);
      if (firstSpeaker === 2) {
        // Hoán đổi nếu Speaker 2 nói trước
        const tmpS = spk1; spk1 = spk2; spk2 = tmpS;
        const tmpV = voice1; voice1 = voice2; voice2 = tmpV;
      }
    }

    // 4. Điền nội dung kịch bản chunk vào ô Prompt
    const promptInput = page.locator('textarea[aria-label*="prompt"], div[contenteditable="true"], ms-autosize-textarea textarea').first();
    await promptInput.waitFor({ state: 'visible', timeout: 15000 });
    await promptInput.click();
    await promptInput.fill(chunk.text);

    if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

    // 5. Bấm nút Run
    const runButton = page.locator('ms-run-button button, button:has-text("Run")').first();
    await runButton.waitFor({ state: 'visible', timeout: 8000 });
    await runButton.click();

    // 6. Chờ quá trình sinh hoàn tất (Tối đa 3 phút)
    // Dấu hiệu: Thẻ audio có src data:audio/ hoặc nút run chuyển về trạng thái Run (không còn Stop)
    this.logger.info(`[AiStudioHost] Đang chờ Google AI Studio hoàn tất render Chunk #${chunk.sequence}...`);

    let audioSrc = null;
    const maxWaitTime = 180000;
    const startWait = Date.now();

    while (Date.now() - startWait < maxWaitTime) {
      if (signal?.aborted) throw new Error('Tác vụ đã bị huỷ bởi người dùng.');

      // Kiểm tra thẻ audio
      const audioLocator = page.locator('ms-music-player audio, audio').first();
      const hasAudio = await audioLocator.count();
      if (hasAudio > 0) {
        const src = await audioLocator.getAttribute('src');
        if (src && (src.startsWith('data:audio/') || src.startsWith('blob:') || src.startsWith('http'))) {
          // Kiểm tra xem nút Run đã xong chưa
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

    // 7. Trích xuất âm thanh và lưu file WAV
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
      // Trường hợp audio là blob URL, đọc buffer trực tiếp từ browser context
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

    this.logger.info(`[AiStudioHost] ✅ Đã lưu file âm thanh: ${chunkFilePath}`);
    return {
      sequence: chunk.sequence,
      speaker: chunk.speaker,
      chunkFileName,
      chunkFilePath,
      sizeBytes: fs.statSync(chunkFilePath).size,
    };
  }

  /**
   * Chạy tự động hoá hàng loạt (Batch Processing) cho danh sách chunks
   */
  async runBatchAutomation({ chunks, profile, episodeId = 'ep_' + Date.now() }, onProgress) {
    if (this.isRunning) {
      throw new Error('Đang có một tiến trình sinh âm thanh đang chạy.');
    }

    this.isRunning = true;
    this.abortController = new AbortController();
    const { signal } = this.abortController;

    // Chặn sleep macOS trong suốt quá trình chạy
    this.powerController.startBlock();

    const episodeDir = path.join(this.episodesDir, episodeId);
    if (!fs.existsSync(episodeDir)) {
      fs.mkdirSync(episodeDir, { recursive: true });
    }

    const episodeMetaPath = path.join(episodeDir, 'episode.json');
    const episodeMeta = {
      id: episodeId,
      createdAt: new Date().toISOString(),
      profile: profile || {},
      totalChunks: chunks.length,
      status: 'in-progress',
      results: [],
    };
    writeAtomicJson(episodeMetaPath, episodeMeta);

    try {
      this.logger.info(`[AiStudioHost] Bắt đầu chạy Batch (${chunks.length} chunks)...`);

      for (let i = 0; i < chunks.length; i++) {
        if (signal.aborted) {
          throw new Error('Tiến trình đã bị người dùng huỷ.');
        }

        const chunk = chunks[i];
        if (onProgress) {
          onProgress({
            currentIndex: i,
            total: chunks.length,
            percentage: Math.round(((i) / chunks.length) * 100),
            status: 'rendering',
            currentChunk: chunk,
            message: `Đang sinh Audio cho Chunk #${chunk.sequence} (${chunk.speaker})...`,
          });
        }

        // Thực thi chunk
        const result = await this.executeChunkSpeech({ chunk, profile, episodeId, signal });
        episodeMeta.results.push(result);
        writeAtomicJson(episodeMetaPath, episodeMeta);

        if (onProgress) {
          onProgress({
            currentIndex: i + 1,
            total: chunks.length,
            percentage: Math.round(((i + 1) / chunks.length) * 100),
            status: 'chunk-completed',
            currentChunk: chunk,
            result,
            message: `✅ Hoàn thành Chunk #${chunk.sequence}! Đã lưu ${result.chunkFileName}`,
          });
        }

        // Nghỉ một chút giữa các chunk để chống rate-limit
        await new Promise((res) => setTimeout(res, 2000));
      }

      episodeMeta.status = 'completed';
      writeAtomicJson(episodeMetaPath, episodeMeta);

      if (onProgress) {
        onProgress({
          currentIndex: chunks.length,
          total: chunks.length,
          percentage: 100,
          status: 'all-completed',
          message: `🎉 Đã hoàn tất toàn bộ ${chunks.length} chunks!`,
        });
      }

      return episodeMeta;
    } catch (err) {
      episodeMeta.status = signal.aborted ? 'aborted' : 'failed';
      episodeMeta.error = err.message;
      writeAtomicJson(episodeMetaPath, episodeMeta);

      if (onProgress) {
        onProgress({
          status: signal.aborted ? 'aborted' : 'error',
          error: err.message,
          message: signal.aborted ? '⏹ Đã dừng tiến trình sinh audio.' : `❌ Lỗi: ${err.message}`,
        });
      }
      throw err;
    } finally {
      this.isRunning = false;
      this.abortController = null;
      this.powerController.stopBlock();
    }
  }

  /**
   * Dừng khẩn cấp tiến trình đang chạy
   */
  stopBatchAutomation() {
    if (this.abortController) {
      this.logger.info('[AiStudioHost] Nhận yêu cầu dừng khẩn cấp từ người dùng.');
      this.abortController.abort();
      this.isRunning = false;
      return true;
    }
    return false;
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
