'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { chromium } = require('playwright-core');
const { writeAtomicJson, writeAtomicFile } = require('../../atomic-file.cjs');
const {
  DEFAULT_URL,
  HISTORY_URL_PATTERN,
  OFFSCREEN_BOUNDS,
  COMPOSER_SELECTORS,
  RESPONSE_SELECTORS,
} = require('./constants.cjs');
const {
  normalizeScenarioSteps,
  normalizeStudioUrl,
  replaceVariables,
  safeFileName,
  markScenarioWorkerPage,
  readScenarioWorkerId,
} = require('./helpers.cjs');

class WorkflowScenarioRunner {
  constructor({
    cdpPort = 9222,
    userDataPath,
    projectManager,
    projectFileService,
    executionGuard,
    logger = console,
  } = {}) {
    this.cdpPort = cdpPort;
    this.userDataPath = userDataPath;
    this.projectManager = projectManager;
    this.projectFileService = projectFileService;
    this.executionGuard = executionGuard;
    this.logger = logger;

    this.mainWindow = null;
    this.view = null;
    this.liveWindow = null;
    this.browser = null;
    this.activeRun = null;
    this.activePage = null;
    this.abortController = null;
    this.liveViewBounds = null;
    this.isLiveViewActive = false;
  }

  attachView(mainWindow) {
    this.mainWindow = mainWindow;
  }

  ensureLiveWindow(runId) {
    if (!this.mainWindow) return null;
    const { BrowserWindow } = require('electron');

    if (!this.liveWindow || this.liveWindow.isDestroyed()) {
      this.liveWindow = new BrowserWindow({
        width: 1280,
        height: 850,
        minWidth: 800,
        minHeight: 600,
        title: 'Google AI Studio — Live Web View (Daily Podcast Studio)',
        show: Boolean(this.isLiveViewActive),
        autoHideMenuBar: true,
        webPreferences: {
          partition: 'persist:google-ai-studio',
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });

      this.liveWindow.webContents.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      );

      this.liveWindow.on('close', (event) => {
        // Khi user bấm nút [X] đóng cửa sổ: chỉ ẩn đi để automation ngầm vẫn tiếp tục
        event.preventDefault();
        this.liveWindow.hide();
        this.isLiveViewActive = false;
      });
    }

    if (runId) {
      markScenarioWorkerPage(this.liveWindow.webContents, runId);
    }

    return this.liveWindow;
  }

  showLiveView() {
    this.isLiveViewActive = true;
    const win = this.ensureLiveWindow(this.activeRun?.runId);
    if (win && !win.isDestroyed()) {
      const url = String(win.webContents.getURL() || '').trim();
      if (!url || url === 'about:blank') {
        win.loadURL(this.activeRun?.studioUrl || DEFAULT_URL).catch(() => {});
      }
      win.show();
      win.focus();
    }
    return true;
  }

  hideLiveView() {
    this.isLiveViewActive = false;
    this.liveViewBounds = null;

    if (this.liveWindow && !this.liveWindow.isDestroyed()) {
      this.liveWindow.hide();
    }

    if (this.view && !this.view.webContents.isDestroyed()) {
      this.view.setBounds(OFFSCREEN_BOUNDS);
      this.view.setVisible(false);
    }
    return false;
  }

  toggleLiveView() {
    if (
      this.liveWindow &&
      !this.liveWindow.isDestroyed() &&
      this.liveWindow.isVisible()
    ) {
      return this.hideLiveView();
    }
    return this.showLiveView();
  }

  setLiveViewBounds(bounds) {
    this.isLiveViewActive = true;
    this.liveViewBounds = bounds;

    if (this.view && !this.view.webContents.isDestroyed()) {
      const { x, y, width, height } = bounds || {};
      if (width > 10 && height > 10) {
        this.view.setBounds({ x, y, width, height });
        this.view.setVisible(true);
      } else {
        this.view.setBounds(OFFSCREEN_BOUNDS);
        this.view.setVisible(false);
      }
    }
  }

  getActiveView() {
    if (!this.isLiveViewActive) return null;
    if (this.liveWindow && !this.liveWindow.isDestroyed()) {
      return this.liveWindow;
    }
    if (!this.view || this.view.webContents.isDestroyed()) return null;
    return this.view;
  }

  getLiveViewState() {
    const hasWindow = Boolean(this.liveWindow && !this.liveWindow.isDestroyed());
    const isVisible = Boolean(hasWindow && this.liveWindow.isVisible());

    return {
      isRunning: Boolean(this.activeRun),
      hasView: Boolean(
        hasWindow || (this.view && !this.view.webContents.isDestroyed()),
      ),
      isLiveViewActive: isVisible || this.isLiveViewActive,
      studioUrl: this.activeRun?.studioUrl || null,
      runId: this.activeRun?.runId || null,
    };
  }

  async connectPlaywright() {
    if (this.browser?.isConnected()) return this.browser;
    this.browser = await chromium.connectOverCDP(
      `http://127.0.0.1:${this.cdpPort}`,
    );
    return this.browser;
  }

  async waitForComposer(page, timeoutMs = 60000) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      for (const selector of COMPOSER_SELECTORS) {
        const candidates = page.locator(selector);
        const count = await candidates.count().catch(() => 0);

        for (let i = 0; i < count; i += 1) {
          const candidate = candidates.nth(i);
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
      'Không tìm thấy ô nhập prompt trong Google AI Studio. ' +
        'Giao diện AI Studio có thể đã thay đổi hoặc trang chưa tải xong.',
    );
  }

  async disableGroundingIfActive(page) {
    try {
      await page.evaluate(() => {
        // 1. Tìm chip xóa "Grounding with Google Search" ngay dưới ô prompt
        const allElements = Array.from(document.querySelectorAll('*'));
        for (const el of allElements) {
          if (
            el.textContent &&
            el.textContent.includes('Grounding with Google Search')
          ) {
            const closeBtn = el.querySelector(
              'button, mat-icon, [role="button"], svg, .close-icon, [aria-label*="close" i], [aria-label*="remove" i]',
            );
            if (closeBtn && closeBtn !== el) {
              closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
              return true;
            }
          }
        }

        // 2. Tìm toggle switch "Grounding with Google Search" ở panel bên phải
        const switches = Array.from(
          document.querySelectorAll('mat-slide-toggle, [role="switch"]'),
        );
        for (const sw of switches) {
          const parentText =
            sw.parentElement?.textContent || sw.textContent || '';
          if (parentText.includes('Grounding with Google Search')) {
            const isChecked =
              sw.getAttribute('aria-checked') === 'true' ||
              sw.classList.contains('mat-checked') ||
              sw.classList.contains('mdc-switch--checked') ||
              Boolean(sw.querySelector('input:checked'));
            if (isChecked) {
              const clickable =
                sw.querySelector('button, input, [role="switch"]') || sw;
              clickable.dispatchEvent(new MouseEvent('click', { bubbles: true }));
              return true;
            }
          }
        }
        return false;
      });
      await page.waitForTimeout(300);
    } catch (_err) {
      // Bỏ qua nếu giao diện không có grounding
    }
  }

  async submitPrompt(page, prompt, timeoutMs = 30000) {
    await this.disableGroundingIfActive(page);
    const composer = await this.waitForComposer(page, timeoutMs);
    await composer.fill(prompt);

    // Angular / Lit cập nhật trạng thái Run bất đồng bộ sau khi nhập text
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
      { timeout: timeoutMs },
    );

    const sendButton = page
      .locator('ms-run-button button:not(.stoppable)')
      .first();
    await sendButton.waitFor({ state: 'visible', timeout: timeoutMs });
    await sendButton.click();
  }

  async waitForResponse(page, initialCount, timeoutMs = 600000) {
    const responseLocator = page.locator(RESPONSE_SELECTORS.join(', '));
    const stopButton = page
      .locator(
        'ms-run-button button.stoppable, ms-run-button button:has-text("Stop")',
      )
      .first();

    // Chờ xuất hiện khối kết quả mới, nút Stop hoặc thông báo lỗi Permission Denied
    await page.waitForFunction(
      ({ selectors, count }) => {
        const responses = document.querySelectorAll(selectors);
        const stop = Array.from(
          document.querySelectorAll('ms-run-button button'),
        ).some((button) =>
          String(button.textContent || '').includes('Stop'),
        );
        const hasError = Array.from(
          document.querySelectorAll(
            '.error-message, ms-chat-turn, [role="alert"], div.output-chunk',
          ),
        ).some((el) => {
          const t = el.textContent || '';
          return (
            t.includes('Failed to generate content') ||
            t.includes('Permission denied') ||
            t.includes('permission denied')
          );
        });
        return responses.length > count || stop || hasError;
      },
      { selectors: RESPONSE_SELECTORS.join(', '), count: initialCount },
      { timeout: 60000 },
    );

    // Kiểm tra phát hiện lỗi sớm từ Google AI Studio
    const earlyError = await page.evaluate(() => {
      const candidates = Array.from(
        document.querySelectorAll(
          '.error-message, ms-chat-turn, [role="alert"], div.output-chunk',
        ),
      );
      for (const el of candidates) {
        const text = el.textContent || '';
        if (
          text.includes('Permission denied') ||
          text.includes('Failed to generate content') ||
          text.includes('permission denied')
        ) {
          return text.trim();
        }
      }
      return null;
    });

    if (earlyError) {
      throw new Error(
        `Google AI Studio báo lỗi: "${earlyError}". ` +
          `Nguyên nhân: Tính năng "Grounding with Google Search" đang bật nhưng tài khoản chưa kích hoạt Billing, ` +
          `hoặc Model hiện tại yêu cầu Google Cloud Project. Vui lòng bấm nút "Mở cửa sổ AI Studio" để tắt "Grounding with Google Search" hoặc chuyển sang Model "Gemini 1.5 Flash".`,
      );
    }

    // Chờ nút Stop ẩn đi (kết thúc sinh câu trả lời)
    await stopButton
      .waitFor({ state: 'hidden', timeout: timeoutMs })
      .catch(() => {});
    await page.waitForTimeout(1200);

    // Kiểm tra lại nếu có lỗi xuất hiện sau khi dừng
    const lateError = await page.evaluate(() => {
      const candidates = Array.from(
        document.querySelectorAll(
          '.error-message, ms-chat-turn, [role="alert"], div.output-chunk',
        ),
      );
      for (const el of candidates) {
        const text = el.textContent || '';
        if (
          text.includes('Permission denied') ||
          text.includes('Failed to generate content') ||
          text.includes('permission denied')
        ) {
          return text.trim();
        }
      }
      return null;
    });

    if (lateError) {
      throw new Error(
        `Google AI Studio báo lỗi: "${lateError}". ` +
          `Nguyên nhân: Tính năng "Grounding with Google Search" đang bật nhưng tài khoản chưa kích hoạt Billing, ` +
          `hoặc Model hiện tại yêu cầu Google Cloud Project. Vui lòng bấm nút "Mở cửa sổ AI Studio" để tắt "Grounding with Google Search" hoặc chuyển sang Model "Gemini 1.5 Flash".`,
      );
    }

    const count = await responseLocator.count();
    if (count <= initialCount) {
      throw new Error('Google AI Studio không trả về nội dung mới.');
    }

    const latest = responseLocator.nth(count - 1);
    const content = String(await latest.innerText()).trim();
    if (!content) {
      throw new Error('Nội dung phản hồi từ Google AI Studio rỗng.');
    }

    return content;
  }

  async resolveWorkerPage(runId) {
    const browser = await this.connectPlaywright();
    const deadline = Date.now() + 25000;

    while (Date.now() < deadline) {
      const pages = browser
        .contexts()
        .flatMap((context) => context.pages())
        .filter((page) =>
          page.url().includes('aistudio.google.com'),
        );

      for (const page of pages) {
        const pageMarker = await readScenarioWorkerId(page);
        if (pageMarker === runId) {
          return page;
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    throw new Error(
      `Không thể kết nối Playwright Page cho Workflow Scenario (runId: ${runId}).`,
    );
  }

  async runScenario(options) {
    if (this.activeRun) {
      throw new Error('Một phiên Workflow Scenario đang chạy.');
    }

    const {
      scenario,
      projectContext,
      values = {},
      studioUrl: requestedStudioUrl,
      signal,
      reportProgress,
    } = options || {};

    const projectDirectory = String(
      projectContext?.projectDirectory || '',
    ).trim();
    const projectId = String(projectContext?.projectId || '').trim();

    if (!projectDirectory || !projectId) {
      throw new Error(
        'Project Context (projectId, projectDirectory) là bắt buộc để thực thi Workflow Scenario.',
      );
    }

    const steps = normalizeScenarioSteps(scenario);
    if (steps.length === 0) {
      throw new Error(
        `Kịch bản "${scenario?.title || 'Chưa đặt tên'}" không có prompt nào để thực thi.`,
      );
    }

    const runId = `wf-run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const initialUrl = normalizeStudioUrl(requestedStudioUrl || DEFAULT_URL);

    // Chuẩn bị thư mục lưu tệp run outputs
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

    this.activeRun = {
      runId,
      scenarioName: scenario?.title || 'Kịch bản Workflow',
      status: 'running',
      studioUrl: initialUrl,
      projectContext,
      steps,
      outputs: [],
      createdAt: new Date().toISOString(),
    };

    reportProgress?.({
      status: 'running',
      message: `Bắt đầu thực thi ${steps.length} bước kịch bản...`,
    });

    let page = null;

    try {
      if (this.mainWindow) {
        const liveWin = this.ensureLiveWindow(runId);

        if (this.isLiveViewActive) {
          liveWin.show();
        }

        const currentWebUrl = String(liveWin.webContents.getURL() || '').trim();
        if (initialUrl === DEFAULT_URL || currentWebUrl !== initialUrl) {
          await liveWin.loadURL(initialUrl);
        }

        page = await this.resolveWorkerPage(runId);
        this.activePage = page;
      }

      // Vòng lặp thực thi các prompt steps
      const outputs = [];

      for (const step of steps) {
        if (signal?.aborted) {
          throw new Error('Workflow Scenario execution đã bị hủy.');
        }

        reportProgress?.({
          status: 'running',
          message: `Đang gửi prompt #${step.sequence}: ${step.label}`,
          sequence: step.sequence,
        });

        const prompt = replaceVariables(step.prompt, values, outputs);

        let content = '';
        if (page) {
          const responseLocator = page.locator(
            RESPONSE_SELECTORS.join(', '),
          );
          const initialCount = await responseLocator.count();

          await this.submitPrompt(page, prompt);
          content = await this.waitForResponse(page, initialCount);
        } else {
          // Trường hợp không có browser view (ví dụ môi trường test không có Electron main)
          content = `[Generated output for prompt #${step.sequence}]: ${prompt}`;
        }

        // Ghi tệp atomic cho step
        const outputFile = path.join(
          outputsDir,
          `step_${String(step.sequence).padStart(3, '0')}.md`,
        );
        writeAtomicFile(outputFile, content);

        outputs.push({
          sequence: step.sequence,
          label: step.label,
          content,
          outputFile,
        });
      }

      // Xác định URL phiên AI Studio sau khi chạy xong
      let capturedStudioUrl = initialUrl;
      if (page) {
        const pageUrl = String(page.url() || '').trim();
        if (
          HISTORY_URL_PATTERN.test(pageUrl) &&
          pageUrl !== DEFAULT_URL
        ) {
          capturedStudioUrl = pageUrl;
        }
      }

      // Lưu kết quả kịch bản chính thức vào thư mục dự án: script/generated.md
      const scriptDir = path.join(projectDirectory, 'script');
      fs.mkdirSync(scriptDir, { recursive: true });
      const projectScriptFile = path.join(scriptDir, 'generated.md');
      const finalContent = outputs.map((o) => o.content).join('\n\n---\n\n');
      writeAtomicFile(projectScriptFile, finalContent);

      const completedAt = new Date().toISOString();
      const manifest = {
        schemaVersion: 1,
        runId,
        scenarioName: scenario?.title || 'Kịch bản Workflow',
        status: 'completed',
        studioUrl: capturedStudioUrl,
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
            relativePath: path.relative(
              projectDirectory,
              projectScriptFile,
            ),
          },
        ],
        createdAt: this.activeRun.createdAt,
        completedAt,
      };

      const manifestPath = path.join(runsDir, 'manifest.json');
      writeAtomicJson(manifestPath, manifest);

      this.activeRun.status = 'completed';
      this.activeRun.studioUrl = capturedStudioUrl;

      // ScenarioExecutor chỉ có duy nhất 1 output nghiệp vụ chính thức: file kịch bản hoàn chỉnh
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
        conversationUrl: capturedStudioUrl,
        studioUrl: capturedStudioUrl,
      };
    } catch (error) {
      if (this.activeRun) {
        this.activeRun.status = signal?.aborted ? 'cancelled' : 'failed';
        this.activeRun.error = error.message;
      }
      throw error;
    } finally {
      if (executionLease) {
        try {
          executionLease.release();
        } catch (_leaseErr) {
          // Bỏ qua lỗi release lease
        }
      }

      this.activeRun = null;
      this.activePage = null;

      // Dọn dẹp WebContentsView cũ nếu có
      if (!this.isLiveViewActive && this.view) {
        try {
          if (this.mainWindow) {
            this.mainWindow.contentView.removeChildView(this.view);
          }
          if (!this.view.webContents.isDestroyed()) {
            this.view.webContents.close();
          }
        } catch (_viewErr) {
          // Bỏ qua lỗi giải phóng view
        }
        this.view = null;
      }
    }
  }

  async stopRun() {
    if (this.abortController) {
      this.abortController.abort();
    }

    if (this.activePage) {
      try {
        const stopButton = this.activePage
          .locator(
            'ms-run-button button.stoppable, ms-run-button button:has-text("Stop")',
          )
          .first();
        if (await stopButton.isVisible().catch(() => false)) {
          await stopButton.click().catch(() => {});
        }
      } catch (_stopErr) {
        // Bỏ qua lỗi click Stop
      }
    }

    if (this.activeRun) {
      this.activeRun.status = 'cancelled';
    }

    return true;
  }

  async waitForIdle(timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (this.activeRun && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return !this.activeRun;
  }

  async dispose() {
    await this.stopRun();
    this.hideLiveView();

    if (this.liveWindow && !this.liveWindow.isDestroyed()) {
      try {
        this.liveWindow.destroy();
      } catch (_err) {
        // Bỏ qua lỗi
      }
      this.liveWindow = null;
    }

    if (this.view) {
      try {
        if (this.mainWindow) {
          this.mainWindow.contentView.removeChildView(this.view);
        }
        if (!this.view.webContents.isDestroyed()) {
          this.view.webContents.close();
        }
      } catch (_err) {
        // Bỏ qua lỗi
      }
      this.view = null;
    }

    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
    }
  }
}

module.exports = {
  WorkflowScenarioRunner,
};

