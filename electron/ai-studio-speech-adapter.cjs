'use strict';

const DEFAULT_TIMEOUTS = Object.freeze({
  editor: 15000,
  mode: 8000,
  control: 5000,
  voiceSelection: 8000,
});

class SpeechDomError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'SpeechDomError';
    this.code = code;
    this.details = details;
  }
}

class AiStudioSpeechAdapter {
  constructor(page, { logger = console, timeouts = {} } = {}) {
    if (!page) {
      throw new SpeechDomError(
        'MISSING_PLAYWRIGHT_PAGE',
        'Không có Playwright Page để điều khiển AI Studio.',
      );
    }

    this.page = page;
    this.logger = logger;
    this.timeouts = {
      ...DEFAULT_TIMEOUTS,
      ...timeouts,
    };
  }

  async waitForEditorReady() {
    await this.dismissWelcomeDialog();

    const textModeButton = this.page.locator(
      'button[data-value="TEXT"]',
    );

    if (
      await textModeButton
        .isVisible({ timeout: 700 })
        .catch(() => false)
    ) {
      return true;
    }

    const templateCard = this.page
      .locator(
        'mat-card[role="button"][data-testid="dialog-example-card"]',
      )
      .filter({ hasText: 'The Energetic Co-Host' })
      .first();

    if (
      !(await templateCard
        .isVisible({
          timeout: this.timeouts.editor,
        })
        .catch(() => false))
    ) {
      throw new SpeechDomError(
        'SPEECH_TEMPLATE_NOT_FOUND',
        'Không tìm thấy template bắt buộc "The Energetic Co-Host".',
        {
          url: this.page.url(),
        },
      );
    }

    /*
     * WebContentsView có thể được đặt ngoài viewport khi chạy nền.
     * DOM click tránh yêu cầu actionability/viewport của Playwright,
     * nhưng vẫn click chính mat-card[role="button"] của Angular.
     */
    await templateCard.evaluate((card) => {
      card.focus();
      card.click();
      card.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
        }),
      );
    });

    await textModeButton.waitFor({
      state: 'visible',
      timeout: this.timeouts.editor,
    });

    return true;
  }

  async dismissWelcomeDialog() {
    const result = await this.page.evaluate(() => {
      const welcomeDialog = document.querySelector(
        'mat-dialog-container#g1-welcome-dialog',
      );

      if (!welcomeDialog) {
        return {
          found: false,
          dismissed: false,
        };
      }

      const buttons = Array.from(
        welcomeDialog.querySelectorAll('button'),
      );
      const continueButton = buttons.find((button) => {
        const text = (
          button.innerText ||
          button.textContent ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .toLocaleLowerCase();
        const ariaLabel = (
          button.getAttribute('aria-label') || ''
        )
          .trim()
          .toLocaleLowerCase();

        return (
          text === 'continue' ||
          text.includes('continue') ||
          ariaLabel === 'continue'
        );
      });

      if (!continueButton) {
        return {
          found: true,
          dismissed: false,
          availableButtons: buttons.map((button) => ({
            text: (
              button.innerText ||
              button.textContent ||
              ''
            )
              .replace(/\s+/g, ' ')
              .trim(),
            ariaLabel:
              button.getAttribute('aria-label') || '',
          })),
        };
      }

      continueButton.click();

      return {
        found: true,
        dismissed: true,
      };
    });

    if (!result.found) {
      return false;
    }

    if (!result.dismissed) {
      throw new SpeechDomError(
        'WELCOME_DIALOG_NOT_DISMISSED',
        'Google AI Studio đang hiển thị Welcome dialog nhưng không tìm thấy nút Continue.',
        result,
      );
    }

    await this.page.waitForFunction(
      () =>
        !document.querySelector(
          'mat-dialog-container#g1-welcome-dialog',
        ),
      null,
      { timeout: this.timeouts.control },
    );

    return true;
  }

  async ensureMode(mode) {
    if (mode !== 'TEXT' && mode !== 'COMPOSER') {
      throw new SpeechDomError(
        'INVALID_SPEECH_MODE',
        `Chế độ AI Studio không hợp lệ: "${mode}".`,
        { mode },
      );
    }

    const modeButton = this.page.locator(
      `button[data-value="${mode}"]`,
    );

    await modeButton.waitFor({
      state: 'attached',
      timeout: this.timeouts.mode,
    });

    const isActive = async () =>
      (await modeButton.getAttribute('aria-checked')) === 'true';

    if (!(await isActive())) {
      await modeButton.evaluate((button) => {
        button.click();
      });
    }

    await this.page.waitForFunction(
      (expectedMode) =>
        document
          .querySelector(
            `button[data-value="${expectedMode}"]`,
          )
          ?.getAttribute('aria-checked') === 'true',
      mode,
      { timeout: this.timeouts.mode },
    );

    if (mode === 'COMPOSER') {
      /*
       * ms-voice-settings nằm trong Run settings panel. Composer có thể đã
       * active nhưng panel này vẫn đang đóng, nên phải chủ động mở panel
       * trước khi đọc hoặc thay đổi cấu hình Voice.
       */
      await this.ensureRunSettingsOpen();
    } else {
      await this.getPromptTextarea().waitFor({
        state: 'attached',
        timeout: this.timeouts.mode,
      });
    }

    return true;
  }

  async ensureRunSettingsOpen() {
    const hasBothSpeakerSettings = async () => {
      const labels = await this.page
        .locator('ms-voice-settings .speaker-alias-tag')
        .allTextContents();
      const normalizedLabels = labels.map((label) =>
        label.replace(/\s+/g, ' ').trim(),
      );

      return (
        normalizedLabels.includes('Speaker 1') &&
        normalizedLabels.includes('Speaker 2')
      );
    };

    if (await hasBothSpeakerSettings()) {
      return true;
    }

    const toggleButton = this.page
      .locator(
        'button[aria-label="Toggle run settings panel"]',
      )
      .first();

    await toggleButton.waitFor({
      state: 'attached',
      timeout: this.timeouts.control,
    });

    const disabled =
      (await toggleButton.getAttribute('aria-disabled')) ===
        'true' || (await toggleButton.isDisabled());

    if (disabled) {
      throw new SpeechDomError(
        'RUN_SETTINGS_TOGGLE_DISABLED',
        'Nút mở Run settings đang bị vô hiệu hóa.',
      );
    }

    await toggleButton.evaluate((button) => {
      button.click();
    });

    try {
      await this.page.waitForFunction(
        () => {
          const labels = Array.from(
            document.querySelectorAll(
              'ms-voice-settings .speaker-alias-tag',
            ),
          ).map((element) =>
            (element.textContent || '')
              .replace(/\s+/g, ' ')
              .trim(),
          );

          return (
            labels.includes('Speaker 1') &&
            labels.includes('Speaker 2')
          );
        },
        null,
        { timeout: this.timeouts.mode },
      );
    } catch (error) {
      const diagnostics = await this.page.evaluate(() => ({
        toggleFound: Boolean(
          document.querySelector(
            'button[aria-label="Toggle run settings panel"]',
          ),
        ),
        voiceSettingsCount:
          document.querySelectorAll('ms-voice-settings').length,
        speakerLabels: Array.from(
          document.querySelectorAll(
            'ms-voice-settings .speaker-alias-tag',
          ),
        ).map((element) =>
          (element.textContent || '')
            .replace(/\s+/g, ' ')
            .trim(),
        ),
      }));

      throw new SpeechDomError(
        'RUN_SETTINGS_NOT_OPENED',
        'Không thể mở Run settings để truy cập cấu hình hai Speaker.',
        {
          diagnostics,
          cause: error.message,
        },
      );
    }

    return true;
  }

  async ensureRunSettingsClosed() {
    const isRunSettingsOpen = async () => {
      const labels = await this.page
        .locator('ms-voice-settings .speaker-alias-tag')
        .allTextContents();
      const normalizedLabels = labels.map((label) =>
        label.replace(/\s+/g, ' ').trim(),
      );

      return (
        normalizedLabels.includes('Speaker 1') ||
        normalizedLabels.includes('Speaker 2')
      );
    };

    if (!(await isRunSettingsOpen())) {
      return true;
    }

    const toggleButton = this.page
      .locator(
        'button[aria-label="Toggle run settings panel"]',
      )
      .first();

    await toggleButton.waitFor({
      state: 'visible',
      timeout: this.timeouts.control,
    });

    const disabled =
      (await toggleButton.getAttribute('aria-disabled')) ===
        'true' || (await toggleButton.isDisabled());

    if (disabled) {
      throw new SpeechDomError(
        'RUN_SETTINGS_CLOSE_TOGGLE_DISABLED',
        'Nút đóng Run settings đang bị vô hiệu hóa.',
      );
    }

    await toggleButton.evaluate((button) => {
      button.click();
    });

    try {
      await this.page.waitForFunction(
        () => {
          const visibleSpeakerSettings = Array.from(
            document.querySelectorAll(
              'ms-voice-settings .speaker-alias-tag',
            ),
          ).filter((element) =>
            Boolean(element.getClientRects().length),
          );

          return visibleSpeakerSettings.length === 0;
        },
        null,
        { timeout: this.timeouts.mode },
      );
    } catch (error) {
      throw new SpeechDomError(
        'RUN_SETTINGS_NOT_CLOSED',
        'Không thể đóng Run settings trước khi tạo Voice.',
        {
          cause: error.message,
        },
      );
    }

    return true;
  }

  getPromptTextarea() {
    return this.page
      .locator(
        [
          '.text-mode-container textarea',
          '.transcript-text textarea',
          'textarea[aria-label="Enter a prompt"]',
        ].join(', '),
      )
      .first();
  }

  async inspectSpeaker(speakerNumber) {
    if (speakerNumber !== 1 && speakerNumber !== 2) {
      throw new SpeechDomError(
        'INVALID_SPEAKER_NUMBER',
        `Speaker number phải là 1 hoặc 2, nhận "${speakerNumber}".`,
        { speakerNumber },
      );
    }

    const result = await this.page.evaluate((expectedNumber) => {
      const expectedLabel = `Speaker ${expectedNumber}`;
      const settings = Array.from(
        document.querySelectorAll('ms-voice-settings'),
      ).find(
        (element) =>
          element
            .querySelector('.speaker-alias-tag')
            ?.textContent?.replace(/\s+/g, ' ')
            .trim() === expectedLabel,
      );

      if (!settings) {
        return {
          found: false,
          speakerNumber: expectedNumber,
        };
      }

      const trigger = settings.querySelector(
        'button.active-voice-card-trigger' +
          '[aria-label="Open voice settings"]',
      );

      return {
        found: true,
        speakerNumber: expectedNumber,
        slotLabel:
          settings
            .querySelector('.speaker-alias-tag')
            ?.textContent?.trim() || '',
        currentVoice:
          settings
            .querySelector('.voice-display-name')
            ?.textContent?.trim() || '',
        alias:
          settings
            .querySelector(
              'input.speaker-alias-input' +
                '[aria-label="Speaker name"]',
            )
            ?.value?.trim() || '',
        canOpen: Boolean(trigger),
        disabled:
          Boolean(trigger?.disabled) ||
          trigger?.getAttribute('aria-disabled') === 'true',
      };
    }, speakerNumber);

    if (!result.found) {
      throw new SpeechDomError(
        'SPEAKER_SETTINGS_NOT_FOUND',
        `Không tìm thấy cấu hình Speaker ${speakerNumber}.`,
        {
          speakerNumber,
          url: this.page.url(),
        },
      );
    }

    return result;
  }

  async readSpeakerVoices() {
    const [speaker1, speaker2] = await Promise.all([
      this.inspectSpeaker(1),
      this.inspectSpeaker(2),
    ]);

    return {
      speaker1: speaker1.currentVoice,
      speaker2: speaker2.currentVoice,
    };
  }

  async openSpeakerSettings(speakerNumber) {
    await this.dismissWelcomeDialog();

    const state = await this.inspectSpeaker(speakerNumber);

    if (!state.canOpen || state.disabled) {
      throw new SpeechDomError(
        'SPEAKER_SETTINGS_TRIGGER_UNAVAILABLE',
        `Nút mở cài đặt Speaker ${speakerNumber} không khả dụng.`,
        {
          speakerNumber,
          state,
        },
      );
    }

    const clicked = await this.page.evaluate(
      (expectedNumber) => {
        const expectedLabel = `Speaker ${expectedNumber}`;
        const settings = Array.from(
          document.querySelectorAll('ms-voice-settings'),
        ).find(
          (element) =>
            element
              .querySelector('.speaker-alias-tag')
              ?.textContent?.replace(/\s+/g, ' ')
              .trim() === expectedLabel,
        );
        const trigger = settings?.querySelector(
          'button.active-voice-card-trigger' +
            '[aria-label="Open voice settings"]',
        );

        if (!trigger) return false;

        trigger.click();
        return true;
      },
      speakerNumber,
    );

    if (!clicked) {
      throw new SpeechDomError(
        'SPEAKER_SETTINGS_OPEN_FAILED',
        `Không thể click cài đặt Speaker ${speakerNumber}.`,
        { speakerNumber },
      );
    }

    /*
     * Trang có thể giữ lại các dialog ẩn như #g1-welcome-dialog trong DOM.
     * Không dùng `.first()` trên toàn bộ mat-dialog-container vì có thể chọn
     * nhầm dialog ẩn. Panel Voice thật luôn chứa ms-speaker-settings-panel.
     */
    const dialog = this.page
      .locator('mat-dialog-container')
      .filter({
        has: this.page.locator('ms-speaker-settings-panel'),
      })
      .last();

    /*
     * Worker WebContentsView có thể được đặt ngoài viewport khi chạy nền.
     * Khi đó Playwright đánh giá dialog là "hidden" dù Angular đã mở panel
     * và ms-speaker-settings-panel đã được gắn đầy đủ vào DOM. Workflow chỉ
     * thao tác bằng DOM evaluate nên điều kiện đúng ở đây là "attached".
     */
    await dialog.waitFor({
      state: 'attached',
      timeout: this.timeouts.control,
    });

    await this.page.waitForFunction(
      () => {
        const panels = Array.from(
          document.querySelectorAll(
            'mat-dialog-container ms-speaker-settings-panel',
          ),
        );

        return panels.some(
          (panel) =>
            panel.querySelectorAll(
              '.voice-card[data-voice-name]',
            ).length > 0 &&
            Boolean(
              panel.querySelector(
                'input[aria-label="Search voices"]',
              ),
            ),
        );
      },
      null,
      { timeout: this.timeouts.control },
    );

    return dialog;
  }

  async closeSpeakerSettings() {
    const dialog = this.page
      .locator('mat-dialog-container')
      .filter({
        has: this.page.locator('ms-speaker-settings-panel'),
      })
      .last();
    const closeButton = dialog
      .locator(
        [
          'button[aria-label="Close panel"]',
          'button[data-test-close-button]',
          'button[mat-dialog-close]',
        ].join(', '),
      )
      .first();

    if (
      await closeButton
        .isVisible({ timeout: 300 })
        .catch(() => false)
    ) {
      await closeButton.evaluate((button) => button.click());
    } else {
      await this.page
        .locator('.cdk-overlay-backdrop')
        .last()
        .evaluate((backdrop) => backdrop.click())
        .catch(() => {});
    }

    await dialog
      .waitFor({
        state: 'hidden',
        timeout: this.timeouts.control,
      })
      .catch(() => {});
  }

  async selectSpeakerVoice(speakerNumber, voiceName) {
    const requestedVoice = String(voiceName ?? '').trim();

    if (!requestedVoice) {
      throw new SpeechDomError(
        'INVALID_VOICE_NAME',
        `Voice của Speaker ${speakerNumber} đang trống.`,
        { speakerNumber },
      );
    }

    const currentState = await this.inspectSpeaker(speakerNumber);
    if (
      currentState.currentVoice.toLocaleLowerCase() ===
      requestedVoice.toLocaleLowerCase()
    ) {
      return {
        changed: false,
        speakerNumber,
        previousVoice: currentState.currentVoice,
        currentVoice: currentState.currentVoice,
      };
    }

    const dialog = await this.openSpeakerSettings(speakerNumber);
    const requestedVoiceLower = requestedVoice.toLocaleLowerCase();
    /*
     * Không giữ Locator của dialog qua nhiều lần mở/đóng. Angular tháo panel
     * khỏi DOM ngay sau khi chọn Voice, nên Locator cũ có thể chờ vô hạn khi
     * thao tác Speaker tiếp theo. Mỗi action luôn tìm panel đang gắn hiện tại.
     */
    const inspectVoiceCard = async () =>
      this.page.evaluate((expectedVoice) => {
        const normalize = (value) =>
          String(value || '').trim().toLocaleLowerCase();
        const dialogElement = Array.from(
          document.querySelectorAll('mat-dialog-container'),
        ).find((element) =>
          element.querySelector('ms-speaker-settings-panel'),
        );

        if (!dialogElement) {
          return {
            panelFound: false,
            found: false,
            dataVoiceName: '',
          };
        }

        const card = Array.from(
          dialogElement.querySelectorAll('.voice-card'),
        ).find((element) => {
          const dataVoiceName = normalize(
            element.getAttribute('data-voice-name'),
          );
          const visibleVoiceName = normalize(
            element.querySelector('.voice-name')?.textContent,
          );

          return (
            dataVoiceName === normalize(expectedVoice) ||
            visibleVoiceName === normalize(expectedVoice)
          );
        });

        return card
          ? {
              panelFound: true,
              found: true,
              dataVoiceName:
                card.getAttribute('data-voice-name') || '',
            }
          : {
              panelFound: true,
              found: false,
              dataVoiceName: '',
            };
      }, requestedVoice);

    let voiceCardState = await inspectVoiceCard();

    if (!voiceCardState.panelFound) {
      throw new SpeechDomError(
        'VOICE_PANEL_DISAPPEARED',
        `Panel Voice của Speaker ${speakerNumber} đã đóng trước khi chọn Voice.`,
        {
          speakerNumber,
          requestedVoice,
        },
      );
    }

    /*
     * Google AI Studio giữ lại giá trị Search voices giữa hai lần mở panel.
     * Vì vậy khi đổi Umbriel rồi khôi phục Puck, danh sách có thể vẫn đang bị
     * lọc theo Umbriel. Luôn gán lại ô Search theo Voice cần chọn, kể cả khi
     * card hiện đã tồn tại, rồi chờ Angular render lại kết quả tương ứng.
     */
    const searchApplied = await this.page.evaluate(
      (expectedVoice) => {
        const dialogElement = Array.from(
          document.querySelectorAll('mat-dialog-container'),
        ).find((element) =>
          element.querySelector('ms-speaker-settings-panel'),
        );
        if (!dialogElement) return false;

        const searchInput = dialogElement.querySelector(
          'input[aria-label="Search voices"], ' +
            'input[placeholder="Search voices"]',
        );

        if (!searchInput) return false;

        searchInput.focus();
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value',
        )?.set;

        if (setter) {
          setter.call(searchInput, '');
        } else {
          searchInput.value = '';
        }
        searchInput.dispatchEvent(
          new Event('input', {
            bubbles: true,
            composed: true,
          }),
        );

        if (setter) {
          setter.call(searchInput, expectedVoice);
        } else {
          searchInput.value = expectedVoice;
        }
        searchInput.dispatchEvent(
          new Event('input', {
            bubbles: true,
            composed: true,
          }),
        );
        searchInput.dispatchEvent(
          new Event('change', {
            bubbles: true,
            composed: true,
          }),
        );
        return true;
      },
      requestedVoice,
    );

    if (!searchApplied) {
      await this.closeSpeakerSettings();
      throw new SpeechDomError(
        'VOICE_SEARCH_INPUT_NOT_FOUND',
        'Không tìm thấy ô Search voices trong Speaker settings.',
        {
          speakerNumber,
          requestedVoice,
        },
      );
    }

    await this.page.waitForFunction(
      (expectedVoice) => {
        const normalize = (value) =>
          String(value || '').trim().toLocaleLowerCase();
        const dialogElement = Array.from(
          document.querySelectorAll('mat-dialog-container'),
        ).find((element) =>
          element.querySelector('ms-speaker-settings-panel'),
        );

        if (!dialogElement) return false;

        return Array.from(
          dialogElement.querySelectorAll('.voice-card'),
        ).some((card) => {
          const dataVoiceName = normalize(
            card.getAttribute('data-voice-name'),
          );
          const visibleVoiceName = normalize(
            card.querySelector('.voice-name')?.textContent,
          );

          return (
            dataVoiceName === normalize(expectedVoice) ||
            visibleVoiceName === normalize(expectedVoice)
          );
        });
      },
      requestedVoice,
      { timeout: this.timeouts.voiceSelection },
    ).catch(() => {});

    voiceCardState = await inspectVoiceCard();

    if (!voiceCardState.found) {
      const visibleVoices = await this.page.evaluate(() => {
        const dialogElement = Array.from(
          document.querySelectorAll('mat-dialog-container'),
        ).find((element) =>
          element.querySelector('ms-speaker-settings-panel'),
        );

        return dialogElement
          ? Array.from(
              dialogElement.querySelectorAll(
                '.voice-card[data-voice-name]',
              ),
            )
            .map((card) =>
              card.getAttribute('data-voice-name'),
            )
            .filter(Boolean)
          : [];
      });

      await this.closeSpeakerSettings();

      throw new SpeechDomError(
        'VOICE_NOT_FOUND',
        `Không tìm thấy Voice "${requestedVoice}" cho Speaker ${speakerNumber}.`,
        {
          speakerNumber,
          requestedVoice,
          visibleVoices,
        },
      );
    }

    const dataVoiceName = voiceCardState.dataVoiceName;
    if (
      String(dataVoiceName || '').toLocaleLowerCase() !==
      requestedVoiceLower
    ) {
      await this.closeSpeakerSettings();
      throw new SpeechDomError(
        'VOICE_CARD_MISMATCH',
        `Voice card không khớp Voice yêu cầu "${requestedVoice}".`,
        {
          speakerNumber,
          requestedVoice,
          dataVoiceName,
        },
      );
    }

    const voiceSelected = await this.page.evaluate(
      (expectedVoice) => {
        const normalize = (value) =>
          String(value || '').trim().toLocaleLowerCase();
        const dialogElement = Array.from(
          document.querySelectorAll('mat-dialog-container'),
        ).find((element) =>
          element.querySelector('ms-speaker-settings-panel'),
        );
        if (!dialogElement) return false;

        const card = Array.from(
          dialogElement.querySelectorAll('.voice-card'),
        ).find((element) => {
          const dataVoiceName = normalize(
            element.getAttribute('data-voice-name'),
          );
          const visibleVoiceName = normalize(
            element.querySelector('.voice-name')?.textContent,
          );

          return (
            dataVoiceName === normalize(expectedVoice) ||
            visibleVoiceName === normalize(expectedVoice)
          );
        });
        const selectButton =
          card?.querySelector('button.voice-card-content') ||
          card;

        if (!selectButton) return false;
        selectButton.click();
        return true;
      },
      requestedVoice,
    );

    if (!voiceSelected) {
      await this.closeSpeakerSettings();
      throw new SpeechDomError(
        'VOICE_SELECTION_CLICK_FAILED',
        `Không thể chọn Voice "${requestedVoice}" cho Speaker ${speakerNumber}.`,
        {
          speakerNumber,
          requestedVoice,
        },
      );
    }

    await this.page.waitForTimeout(500);
    /*
     * Chọn Voice thường khiến Angular tự đóng panel. Chỉ đóng thủ công nếu
     * panel vẫn còn trong DOM để không click nhầm backdrop hoặc dialog khác.
     */
    const panelStillOpen = await this.page.evaluate(() =>
      Array.from(
        document.querySelectorAll('mat-dialog-container'),
      ).some((element) =>
        element.querySelector('ms-speaker-settings-panel'),
      ),
    );
    if (panelStillOpen) {
      await this.closeSpeakerSettings();
    }

    await this.page.waitForFunction(
      ({ expectedNumber, expectedVoice }) => {
        const expectedLabel = `Speaker ${expectedNumber}`;
        const settings = Array.from(
          document.querySelectorAll('ms-voice-settings'),
        ).find(
          (element) =>
            element
              .querySelector('.speaker-alias-tag')
              ?.textContent?.replace(/\s+/g, ' ')
              .trim() === expectedLabel,
        );
        const currentVoice =
          settings
            ?.querySelector('.voice-display-name')
            ?.textContent?.trim() || '';

        return (
          currentVoice.toLocaleLowerCase() ===
          expectedVoice.toLocaleLowerCase()
        );
      },
      {
        expectedNumber: speakerNumber,
        expectedVoice: requestedVoice,
      },
      { timeout: this.timeouts.voiceSelection },
    );

    const verifiedState = await this.inspectSpeaker(speakerNumber);

    return {
      changed: true,
      speakerNumber,
      previousVoice: currentState.currentVoice,
      currentVoice: verifiedState.currentVoice,
    };
  }

  async setTextareaValue(locator, value) {
    const normalizedValue = String(value ?? '');
    await locator.waitFor({
      state: 'attached',
      timeout: this.timeouts.control,
    });

    await locator.evaluate((textarea, nextValue) => {
      textarea.focus();
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        'value',
      )?.set;

      if (setter) {
        setter.call(textarea, nextValue);
      } else {
        textarea.value = nextValue;
      }

      textarea.dispatchEvent(
        new Event('input', {
          bubbles: true,
          composed: true,
        }),
      );
      textarea.dispatchEvent(
        new Event('change', {
          bubbles: true,
          composed: true,
        }),
      );
      textarea.blur();
    }, normalizedValue);
  }

  async fillProfileContext({ scene, sampleContext }) {
    if (scene) {
      await this.setTextareaValue(
        this.page.locator('textarea[aria-label="Scene"]'),
        scene,
      );
    }

    if (sampleContext) {
      await this.setTextareaValue(
        this.page.locator(
          'textarea[aria-label="Sample Context"]',
        ),
        sampleContext,
      );
    }
  }

  async fillNormalizedTranscript(normalizedTranscript) {
    const transcript = String(normalizedTranscript ?? '').trim();

    if (!transcript) {
      throw new SpeechDomError(
        'EMPTY_NORMALIZED_TRANSCRIPT',
        'Transcript chuẩn hóa đang trống.',
      );
    }

    const textarea = this.getPromptTextarea();
    await this.setTextareaValue(textarea, transcript);
    await this.page.waitForTimeout(300);

    const currentValue = await textarea.inputValue();
    const hasSpeaker1 =
      /(^|\n)\s*Speaker 1\s*:/iu.test(currentValue);
    const hasSpeaker2 =
      /(^|\n)\s*Speaker 2\s*:/iu.test(currentValue);

    if (!hasSpeaker1 || !hasSpeaker2) {
      throw new SpeechDomError(
        'SPEAKER_LABELS_NOT_DETECTED',
        'AI Studio chưa nhận đủ Speaker 1 và Speaker 2.',
        {
          hasSpeaker1,
          hasSpeaker2,
          currentValue,
        },
      );
    }

    return currentValue;
  }

  async clickRun() {
    /*
     * Run settings chỉ cần mở trong giai đoạn chọn Voice và điền cấu hình.
     * Đóng panel trước khi bấm Run để vùng Text và trình phát Audio rộng,
     * gọn hơn trong suốt quá trình tạo Voice.
     */
    await this.ensureRunSettingsClosed();

    const runButton = this.page
      .locator(
        [
          'button.ctrl-enter-submits',
          'button.ms-button-primary[type="submit"]',
          'ms-run-button button',
        ].join(', '),
      )
      .first();

    await runButton.waitFor({
      state: 'visible',
      timeout: this.timeouts.control,
    });

    const disabled =
      (await runButton.getAttribute('aria-disabled')) ===
        'true' || (await runButton.isDisabled());

    if (disabled) {
      throw new SpeechDomError(
        'RUN_BUTTON_DISABLED',
        'Nút Run chưa sẵn sàng.',
      );
    }

    await runButton.evaluate((button) => {
      button.click();
      button.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
        }),
      );
    });

    return true;
  }

  async cleanupAfterFailure() {
    await this.closeSpeakerSettings().catch(() => {});

    const url = this.page.url();
    if (!url.includes('/generate-speech')) {
      return {
        recoverable: false,
        reason: 'not-on-generate-speech-page',
        url,
      };
    }

    const hasModeControls = await this.page
      .locator('button[data-value="TEXT"]')
      .isVisible({ timeout: 500 })
      .catch(() => false);

    if (!hasModeControls) {
      return {
        recoverable: false,
        reason: 'speech-editor-not-ready',
        url,
      };
    }

    await this.ensureMode('COMPOSER').catch(() => {});

    return {
      recoverable: true,
      reason: 'editor-cleaned',
      url,
    };
  }
}

module.exports = {
  AiStudioSpeechAdapter,
  DEFAULT_TIMEOUTS,
  SpeechDomError,
};
