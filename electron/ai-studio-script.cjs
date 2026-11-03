/**
 * AI Studio Automation Script - Điều khiển Google AI Studio Speech Playground
 * Tương thích 100% với cả Luồng 1 (trang chính) và các Luồng Worker ngầm (mới load)
 */

function executeAiStudioScript({ settings, chunkText }) {
  return new Promise(async (resolve, reject) => {
    try {
      // 1. Helper: Đợi Speech Editor tải hoàn tất và sẵn sàng
      function waitForEditorReady(timeoutMs = 15000) {
        return new Promise((res) => {
          const startTime = Date.now();
          const poll = setInterval(() => {
            // Kiểm tra Editor trước để không click lại card sau khi đã mở.
            const hasTextToggle = !!document.querySelector('button[data-value="TEXT"], button[role="radio"][data-value="TEXT"]');
            /*
             * Khi đang ở Text mode, voice-chip và ms-speech-block đều bị tháo
             * khỏi DOM. Vì vậy chỉ cần có nút chuyển chế độ là Editor đã mở.
             * Workflow sẽ chủ động chuyển về Composer trước khi chọn Voice.
             */
            const isEditorReady = hasTextToggle;

            if (isEditorReady) {
              clearInterval(poll);
              setTimeout(() => res(true), 300);
              return;
            }

            /*
             * Giữ nguyên cơ chế click nhiều tầng đã hoạt động trong extension.
             * Kết quả kiểm tra DOM thực tế cho thấy card là mat-card[role="button"],
             * trong khi .card-text-content chỉ là div không có role/click handler.
             * Logic cũ chỉ click div con nên Angular không chuyển vào Speech Editor,
             * dẫn tới không có ms-voice-settings để cấu hình Speaker.
             */
            let targetCard = null;
            const titleCandidates = Array.from(
              document.querySelectorAll(
                '.card-title, h3, .title-text, [data-testid="dialog-example-card"] h3',
              ),
            );
            const matchedTitle = titleCandidates.find(
              (element) =>
                (element.textContent || '').trim().toLowerCase() ===
                'the energetic co-host',
            );

            if (matchedTitle) {
              targetCard =
                matchedTitle.closest(
                  'mat-card, [data-testid="dialog-example-card"], .dialog-example-card, mat-card-content',
                ) ||
                matchedTitle.closest('.display-media-container')?.parentElement;
            }

            if (!targetCard) {
              const allCards = Array.from(
                document.querySelectorAll(
                  'mat-card, [data-testid="dialog-example-card"], .dialog-example-card',
                ),
              );
              targetCard = allCards.find((card) =>
                (card.textContent || '')
                  .toLowerCase()
                  .includes('the energetic co-host'),
              );
            }

            if (!targetCard) {
              const allCards = Array.from(
                document.querySelectorAll(
                  'mat-card, [data-testid="dialog-example-card"], .dialog-example-card',
                ),
              );
              targetCard = allCards.find((card) => {
                const iconText = card
                  .querySelector('.dialog-icon')
                  ?.textContent?.trim()
                  ?.toLowerCase();
                const text = (card.textContent || '').toLowerCase();
                return (
                  iconText === 'podcasts' ||
                  text.includes('podcast style conversation')
                );
              });
            }

            if (targetCard) {
              const clickTarget =
                targetCard.querySelector(
                  '.card-text-content, .card-title',
                ) || targetCard;

              try {
                clickTarget.scrollIntoView?.({
                  block: 'nearest',
                  inline: 'nearest',
                });
              } catch (_) {}

              try {
                clickTarget.click();
                clickTarget.dispatchEvent(
                  new MouseEvent('click', {
                    bubbles: true,
                    cancelable: true,
                    view: window,
                  }),
                );
              } catch (_) {}

              // Quan trọng: click trực tiếp mat-card[role="button"] của Angular.
              if (clickTarget !== targetCard) {
                try {
                  targetCard.click();
                  targetCard.dispatchEvent(
                    new MouseEvent('click', {
                      bubbles: true,
                      cancelable: true,
                      view: window,
                    }),
                  );
                } catch (_) {}
              }
            }

            if (Date.now() - startTime >= timeoutMs) {
              clearInterval(poll);
              res(false);
            }
          }, 150);
        });
      }

      // 2. Helper: Bắt buộc chuyển sang Text Mode (chờ .text-mode-container xuất hiện 100%)
      function ensureTextMode(timeoutMs = 8000) {
        return new Promise((res) => {
          const startTime = Date.now();
          const poll = setInterval(() => {
            // Kiểm tra xem đã có .text-mode-container chưa
            const textModeContainer = document.querySelector('.text-mode-container, .transcript-text');
            const textBtn = document.querySelector('button[data-value="TEXT"]') ||
              Array.from(document.querySelectorAll('button[role="radio"]')).find(b => (b.innerText || '').includes('Text'));

            const isAlreadyActive = textBtn && (
              textBtn.classList.contains('ms-button-active') ||
              textBtn.getAttribute('aria-checked') === 'true'
            );

            if (textModeContainer && isAlreadyActive) {
              clearInterval(poll);
              setTimeout(() => res(true), 200);
              return;
            }

            if (textBtn) {
              textBtn.click();
              try {
                textBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
              } catch (_) {}
            }

            if (Date.now() - startTime >= timeoutMs) {
              clearInterval(poll);
              res(false);
            }
          }, 200);
        });
      }

      // 3. Helper: Chuyển về Composer để cấu hình Voice trên UI mới.
      function ensureComposerMode(timeoutMs = 8000) {
        return new Promise((res) => {
          const startTime = Date.now();
          const poll = setInterval(() => {
            const composerButton = document.querySelector(
              'button[data-value="COMPOSER"]',
            );
            const isAlreadyActive =
              composerButton &&
              (composerButton.classList.contains('ms-button-active') ||
                composerButton.getAttribute('aria-checked') === 'true');
            const voiceChipLabels = Array.from(
              document.querySelectorAll(
                'ms-speech-block button.voice-chip .voice-chip-label',
              ),
            ).map((element) =>
              (element.textContent || '').trim().toLowerCase(),
            );
            const hasBothVoiceChips =
              voiceChipLabels.some((label) =>
                label.startsWith('speaker 1 -'),
              ) &&
              voiceChipLabels.some((label) =>
                label.startsWith('speaker 2 -'),
              );

            if (isAlreadyActive && hasBothVoiceChips) {
              clearInterval(poll);
              setTimeout(() => res(true), 250);
              return;
            }

            if (composerButton && !isAlreadyActive) {
              composerButton.click();
              composerButton.dispatchEvent(
                new MouseEvent('click', {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  view: window,
                }),
              );
            }

            if (Date.now() - startTime >= timeoutMs) {
              clearInterval(poll);
              res(false);
            }
          }, 150);
        });
      }

      // 4. Helper: Tự động phát hiện speaker nào xuất hiện đầu tiên trong kịch bản
      function detectSpeakerOrder(text, speaker1, speaker2) {
        if (!text || typeof text !== 'string') return 1;
        const s1 = (speaker1 || '').trim();
        const s2 = (speaker2 || '').trim();
        if (!s1 || !s2 || s1.toLowerCase() === s2.toLowerCase()) return 1;

        const escapeReg = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern1 = `(?:^|\\n)\\s*(?:\\[[^\\]]+\\]\\s*)?${escapeReg(s1)}(?:\\s*\\([^)]+\\))?\\s*[:：]`;
        const pattern2 = `(?:^|\\n)\\s*(?:\\[[^\\]]+\\]\\s*)?${escapeReg(s2)}(?:\\s*\\([^)]+\\))?\\s*[:：]`;

        const reg1 = new RegExp(pattern1, 'i');
        const reg2 = new RegExp(pattern2, 'i');
        const match1 = text.match(reg1);
        const match2 = text.match(reg2);
        const idx1 = match1 ? match1.index : -1;
        const idx2 = match2 ? match2.index : -1;

        if (idx1 !== -1 && idx2 !== -1) return idx1 < idx2 ? 1 : 2;
        if (idx1 !== -1) return 1;
        if (idx2 !== -1) return 2;

        const pos1 = text.indexOf(s1);
        const pos2 = text.indexOf(s2);
        if (pos1 !== -1 && pos2 !== -1) return pos1 < pos2 ? 1 : 2;
        if (pos2 !== -1 && pos1 === -1) return 2;
        return 1;
      }

      // 4. Helper: Chọn Voice cho Slot (có kiểm tra giọng cũ và đợi Dialog đóng hoàn toàn)
      function selectVoice(speakerIndex, voiceName, timeoutMs = 8000) {
        return new Promise((res) => {
          if (!voiceName || !voiceName.trim()) return res(false);
          const cleanVoiceName = voiceName.trim();
          const startTime = Date.now();

          const findSettingInterval = setInterval(async () => {
            const allVoiceSettings = document.querySelectorAll('ms-voice-settings');
            const targetSetting = allVoiceSettings[speakerIndex];
            const speakerNumber = speakerIndex + 1;
            const voiceChip = Array.from(
              document.querySelectorAll('button.voice-chip'),
            ).find((button) =>
              (button.querySelector('.voice-chip-label')?.textContent || '')
                .trim()
                .toLowerCase()
                .startsWith(`speaker ${speakerNumber} -`),
            );

            if (targetSetting) {
              clearInterval(findSettingInterval);

              // Kiểm tra nếu giọng hiện tại đã đúng rồi thì bỏ qua không mở dialog
              const currentVoiceEl = targetSetting.querySelector('.voice-display-name');
              if (currentVoiceEl && currentVoiceEl.textContent.trim().toLowerCase() === cleanVoiceName.toLowerCase()) {
                return res(true);
              }

              // Mở Dialog chọn giọng
              const trigger = targetSetting.querySelector('.active-voice-card-trigger, button[aria-label="Open voice settings"]');
              if (!trigger) return res(false);

              trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

              // Đợi Dialog mat-dialog-container xuất hiện
              let dialogAttempts = 0;
              const checkDialogInterval = setInterval(async () => {
                dialogAttempts++;
                const dialog = document.querySelector('mat-dialog-container, ms-speaker-settings-panel');

                if (dialog) {
                  clearInterval(checkDialogInterval);

                  // Tìm thẻ voice-card có data-voice-name khớp
                  let voiceCard = Array.from(dialog.querySelectorAll('.voice-card')).find(card => {
                    const name = (card.getAttribute('data-voice-name') || '').trim().toLowerCase();
                    const cardNameEl = card.querySelector('.voice-name');
                    const textName = cardNameEl ? cardNameEl.textContent.trim().toLowerCase() : '';
                    return name === cleanVoiceName.toLowerCase() || textName === cleanVoiceName.toLowerCase();
                  });

                  // Nếu chưa thấy trong danh sách, sử dụng ô Search voices
                  if (!voiceCard) {
                    const searchInput = dialog.querySelector('input[aria-label="Search voices"], .voice-search-input input');
                    if (searchInput) {
                      searchInput.focus();
                      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                      if (setter) setter.call(searchInput, cleanVoiceName);
                      else searchInput.value = cleanVoiceName;
                      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
                      searchInput.dispatchEvent(new Event('change', { bubbles: true }));

                      await new Promise(r => setTimeout(r, 500));

                      voiceCard = Array.from(dialog.querySelectorAll('.voice-card')).find(card => {
                        const name = (card.getAttribute('data-voice-name') || '').trim().toLowerCase();
                        const cardNameEl = card.querySelector('.voice-name');
                        const textName = cardNameEl ? cardNameEl.textContent.trim().toLowerCase() : '';
                        return name.includes(cleanVoiceName.toLowerCase()) || textName.includes(cleanVoiceName.toLowerCase());
                      });
                    }
                  }

                  if (voiceCard) {
                    const clickTarget = voiceCard.querySelector('button.voice-card-content') || voiceCard;
                    clickTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
                    await new Promise(r => setTimeout(r, 300));
                  }

                  // Đóng Dialog
                  const closeBtn = dialog.querySelector('button[aria-label="Close panel"], button[data-test-close-button], button[mat-dialog-close], .panel-header button');
                  if (closeBtn) {
                    closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
                  } else {
                    const backdrop = document.querySelector('.cdk-overlay-backdrop');
                    if (backdrop) backdrop.click();
                  }

                  // Đợi dialog và backdrop biến mất hoàn toàn khỏi DOM
                  let closeAttempts = 0;
                  const waitCloseInterval = setInterval(() => {
                    closeAttempts++;
                    const stillOpen = document.querySelector('mat-dialog-container, .cdk-overlay-backdrop');
                    if (!stillOpen || closeAttempts > 30) {
                      clearInterval(waitCloseInterval);
                      setTimeout(() => res(true), 250);
                    }
                  }, 80);

                } else if (dialogAttempts > 50) {
                  clearInterval(checkDialogInterval);
                  res(false);
                }
              }, 100);

            } else if (voiceChip) {
              clearInterval(findSettingInterval);

              const currentLabel = (
                voiceChip.querySelector('.voice-chip-label')?.textContent ||
                ''
              ).trim();
              const currentVoice = currentLabel
                .replace(/^Speaker\s+\d+\s*-\s*/i, '')
                .trim();

              if (
                currentVoice.toLowerCase() ===
                cleanVoiceName.toLowerCase()
              ) {
                return res(true);
              }

              voiceChip.click();
              voiceChip.dispatchEvent(
                new MouseEvent('click', {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  view: window,
                }),
              );

              let dialogAttempts = 0;
              const checkDialogInterval = setInterval(async () => {
                dialogAttempts += 1;
                const dialog = document.querySelector(
                  'mat-dialog-container, ms-speaker-settings-panel',
                );

                if (dialog) {
                  clearInterval(checkDialogInterval);

                  let voiceCard = Array.from(
                    dialog.querySelectorAll('.voice-card'),
                  ).find((card) => {
                    const name = (
                      card.getAttribute('data-voice-name') || ''
                    )
                      .trim()
                      .toLowerCase();
                    const textName = (
                      card.querySelector('.voice-name')?.textContent || ''
                    )
                      .trim()
                      .toLowerCase();
                    return (
                      name === cleanVoiceName.toLowerCase() ||
                      textName === cleanVoiceName.toLowerCase()
                    );
                  });

                  if (!voiceCard) {
                    const searchInput = dialog.querySelector(
                      'input[aria-label="Search voices"], input[placeholder="Search voices"], .voice-search-input input',
                    );
                    if (searchInput) {
                      searchInput.focus();
                      const setter = Object.getOwnPropertyDescriptor(
                        window.HTMLInputElement.prototype,
                        'value',
                      )?.set;
                      if (setter) {
                        setter.call(searchInput, cleanVoiceName);
                      } else {
                        searchInput.value = cleanVoiceName;
                      }
                      searchInput.dispatchEvent(
                        new Event('input', { bubbles: true }),
                      );
                      searchInput.dispatchEvent(
                        new Event('change', { bubbles: true }),
                      );
                      await new Promise((resolve) =>
                        setTimeout(resolve, 600),
                      );

                      voiceCard = Array.from(
                        dialog.querySelectorAll('.voice-card'),
                      ).find((card) => {
                        const name = (
                          card.getAttribute('data-voice-name') || ''
                        )
                          .trim()
                          .toLowerCase();
                        const textName = (
                          card.querySelector('.voice-name')?.textContent || ''
                        )
                          .trim()
                          .toLowerCase();
                        return (
                          name.includes(cleanVoiceName.toLowerCase()) ||
                          textName.includes(cleanVoiceName.toLowerCase())
                        );
                      });
                    }
                  }

                  if (!voiceCard) {
                    const closeButton = dialog.querySelector(
                      'button[aria-label="Close panel"], button[data-test-close-button], button[mat-dialog-close]',
                    );
                    closeButton?.click();
                    return res(false);
                  }

                  const clickTarget =
                    voiceCard.querySelector('button.voice-card-content') ||
                    voiceCard;
                  clickTarget.click();
                  clickTarget.dispatchEvent(
                    new MouseEvent('click', {
                      bubbles: true,
                      cancelable: true,
                      composed: true,
                      view: window,
                    }),
                  );
                  await new Promise((resolve) =>
                    setTimeout(resolve, 400),
                  );

                  const closeButton = dialog.querySelector(
                    'button[aria-label="Close panel"], button[data-test-close-button], button[mat-dialog-close], .panel-header button',
                  );
                  if (closeButton) {
                    closeButton.click();
                  } else {
                    document
                      .querySelector('.cdk-overlay-backdrop')
                      ?.click();
                  }

                  await new Promise((resolve) =>
                    setTimeout(resolve, 400),
                  );
                  return res(true);
                }

                if (dialogAttempts > 50) {
                  clearInterval(checkDialogInterval);
                  res(false);
                }
              }, 100);
            } else if (Date.now() - startTime >= timeoutMs) {
              clearInterval(findSettingInterval);
              res(false);
            }
          }, 100);
        });
      }

      // 5. Helper: Đặt tên Speaker cho Thẻ giọng
      function setSpeakerName(index, valueToSet, timeoutMs = 3000) {
        if (!valueToSet) return Promise.resolve(false);
        return new Promise((res) => {
          const startTime = Date.now();
          const pollInterval = setInterval(() => {
            const allVoiceSettings = document.querySelectorAll('ms-voice-settings');
            if (index < allVoiceSettings.length) {
              const input = allVoiceSettings[index].querySelector(
                'input[aria-label="Speaker name"], input.speaker-alias-input',
              );
              if (input) {
                clearInterval(pollInterval);
                input.focus();
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                if (setter) setter.call(input, valueToSet);
                else input.value = valueToSet;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                try {
                  input.dispatchEvent(
                    new InputEvent('input', {
                      bubbles: true,
                      inputType: 'insertText',
                      data: valueToSet,
                    }),
                  );
                } catch (_) {}
                input.dispatchEvent(new Event('change', { bubbles: true }));
                input.blur();
                setTimeout(() => res(true), 150);
                return;
              }
            }
            if (Date.now() - startTime >= timeoutMs) {
              clearInterval(pollInterval);
              res(false);
            }
          }, 100);
        });
      }

      // 6. Helper: Điền Textarea bằng Label (Scene & Sample Context)
      function setTextareaValueByLabel(labelText, valueToSet, timeoutMs = 6000) {
        if (valueToSet === undefined || valueToSet === null || valueToSet === '') {
          return Promise.resolve(false);
        }
        return new Promise((res) => {
          const startTime = Date.now();
          const pollInterval = setInterval(() => {
            let targetTextarea = null;

            const allTextareas = Array.from(document.querySelectorAll('textarea'));
            for (const ta of allTextareas) {
              const ariaLabel = (ta.getAttribute('aria-label') || '').trim().toLowerCase();
              if (ariaLabel === labelText.toLowerCase()) {
                targetTextarea = ta;
                break;
              }
            }

            if (!targetTextarea) {
              for (const ta of allTextareas) {
                const ph = (ta.getAttribute('placeholder') || '').toLowerCase();
                if (labelText.toLowerCase() === 'scene' && ph.includes('bustling street')) {
                  targetTextarea = ta;
                  break;
                } else if (labelText.toLowerCase().includes('sample') && ph.includes('previous speaker')) {
                  targetTextarea = ta;
                  break;
                }
              }
            }

            if (targetTextarea) {
              clearInterval(pollInterval);
              try {
                targetTextarea.focus();
                const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
                if (nativeSetter) nativeSetter.call(targetTextarea, valueToSet);
                else targetTextarea.value = valueToSet;
                targetTextarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                targetTextarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
                targetTextarea.blur();
              } catch (_) {}
              setTimeout(() => res(true), 200);
            } else if (Date.now() - startTime >= timeoutMs) {
              clearInterval(pollInterval);
              res(false);
            }
          }, 100);
        });
      }

      // 7. Helper: Gán kịch bản vào Prompt Textarea của Text Mode (xóa sạch text cũ và không dùng insertText)
      function setPromptTextareaValue(text, speaker1, speaker2) {
        const ta = document.querySelector('.text-mode-container textarea') ||
          document.querySelector('.transcript-text textarea') ||
          document.querySelector('textarea[aria-label="Enter a prompt"]');

        if (!ta) return false;
        try {
          const escapeRegExp = (value) =>
            value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          let normalizedText = String(text || '');

          /*
           * Giao diện Speech mới không còn input đổi tên Speaker.
           * Text mode bắt buộc dùng nhãn "Speaker 1:" và "Speaker 2:".
           * Voice vẫn được chọn bằng hai voice-chip trong Composer mode.
           */
          if (speaker1) {
            normalizedText = normalizedText.replace(
              new RegExp(
                `(^|\\n)(\\s*(?:\\[[^\\]]+\\]\\s*)?)${escapeRegExp(
                  speaker1,
                )}(?:\\s*\\([^)]+\\))?\\s*[:：]`,
                'gi',
              ),
              '$1$2Speaker 1:',
            );
          }
          if (speaker2) {
            normalizedText = normalizedText.replace(
              new RegExp(
                `(^|\\n)(\\s*(?:\\[[^\\]]+\\]\\s*)?)${escapeRegExp(
                  speaker2,
                )}(?:\\s*\\([^)]+\\))?\\s*[:：]`,
                'gi',
              ),
              '$1$2Speaker 2:',
            );
          }

          ta.focus();
          const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          // Xóa rỗng trước để triệt tiêu mọi text cũ còn sót lại
          if (nativeSetter) {
            nativeSetter.call(ta, '');
            nativeSetter.call(ta, normalizedText);
          } else {
            ta.value = '';
            ta.value = normalizedText;
          }
          // Chỉ dispatch Event('input') và Event('change'), tuyệt đối KHÔNG dispatch InputEvent insertText
          ta.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          ta.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
          return true;
        } catch (_) {
          return false;
        }
      }

      // 8. Helper: Click nút Run
      function clickRunButton(timeoutMs = 6000) {
        return new Promise((res) => {
          let attempts = 0;
          const maxAttempts = timeoutMs / 100;
          const pollInterval = setInterval(() => {
            attempts++;
            const runBtn =
              document.querySelector('button[type="submit"].ctrl-enter-submits') ||
              document.querySelector('button.ms-button-primary[type="submit"]') ||
              document.querySelector('ms-run-button button');

            if (runBtn && runBtn.getAttribute('aria-disabled') !== 'true') {
              clearInterval(pollInterval);
              runBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
              setTimeout(() => res(true), 500);
            } else if (attempts >= maxAttempts) {
              clearInterval(pollInterval);
              res(false);
            }
          }, 100);
        });
      }

      // =========================================================================
      // THỰC THI LUỒNG HOÀN CHỈNH TỰ ĐỘNG HÓA AI STUDIO
      // =========================================================================

      // BƯỚC 1: Đợi Editor tải hoàn tất và sẵn sàng (đặc biệt quan trọng với Worker ngầm mới nạp trang)
      if (!(await waitForEditorReady())) {
        throw new Error(
          'Không thể mở Speech Editor từ mẫu The Energetic Co-Host.',
        );
      }

      /*
       * Mỗi lần chạy trước kết thúc tại Text mode. Nếu không chuyển lại
       * Composer, button.voice-chip không tồn tại và không thể chọn Voice.
       */
      if (!(await ensureComposerMode())) {
        throw new Error(
          'Không thể chuyển AI Studio sang Composer để chọn Voice.',
        );
      }

      // BƯỚC 2: Phân tích thứ tự Speaker xuất hiện đầu tiên
      let slot0Speaker = settings.InputValue1 || '';
      let slot0Voice = settings.Voice1 || '';
      let slot1Speaker = settings.InputValue2 || '';
      let slot1Voice = settings.Voice2 || '';

      if (slot0Speaker && slot1Speaker && chunkText) {
        const firstSpeaker = detectSpeakerOrder(chunkText, settings.InputValue1, settings.InputValue2);
        if (firstSpeaker === 2) {
          slot0Speaker = settings.InputValue2 || '';
          slot0Voice = settings.Voice2 || '';
          slot1Speaker = settings.InputValue1 || '';
          slot1Voice = settings.Voice1 || '';
        }
      }

      /*
       * Giữ đúng thứ tự đã hoạt động ổn định trong extension:
       * đặt tên Speaker trước, sau đó mới mở từng dialog để chọn Voice.
       *
       * AI Studio dùng tên Speaker để nhận diện các dòng hội thoại.
       * Chọn Voice trước khi cập nhật Speaker khiến giao diện vẫn giữ
       * speaker mặc định và hiển thị cảnh báo "No speakers detected".
       */
      // BƯỚC 3: Điền Scene & Sample Context khi Composer vẫn đang hoạt động.
      const sceneText = settings.scene !== undefined ? settings.scene : (settings.sceneInstructions || '');
      if (sceneText) {
        await setTextareaValueByLabel('Scene', sceneText);
      }
      const sampleContextText = settings.sampleContext !== undefined ? settings.sampleContext : (settings.styleInstructions || '');
      if (sampleContextText) {
        await setTextareaValueByLabel('Sample Context', sampleContextText);
      }

      /*
       * UI hiện tại của AI Studio đã bỏ ms-voice-settings và input Speaker name.
       * Voice phải được chọn trong Composer qua button.voice-chip. Sau đó Text
       * mode chỉ nhận diện đúng nhãn cố định "Speaker 1:" và "Speaker 2:".
       */
      // BƯỚC 4: Chọn Voice trong Composer mode.
      if (slot0Voice && !(await selectVoice(0, slot0Voice))) {
        throw new Error(`Không thể chọn Voice "${slot0Voice}" cho Speaker 1.`);
      }
      if (slot1Voice && !(await selectVoice(1, slot1Voice))) {
        throw new Error(`Không thể chọn Voice "${slot1Voice}" cho Speaker 2.`);
      }

      // BƯỚC 5: Chuyển sang Text mode sau khi hai Voice đã được chọn.
      if (!(await ensureTextMode())) {
        throw new Error('Không thể chuyển AI Studio sang Text mode.');
      }

      // BƯỚC 6: Điền kịch bản với nhãn Speaker 1/Speaker 2 bắt buộc.
      if (
        !setPromptTextareaValue(
          chunkText,
          slot0Speaker,
          slot1Speaker,
        )
      ) {
        throw new Error('Không tìm thấy ô Text để điền kịch bản.');
      }
      await new Promise((res) => setTimeout(res, 650));

      const promptValue = (
        document.querySelector(
          '.text-mode-container textarea, .transcript-text textarea, textarea[aria-label="Enter a prompt"]',
        )?.value || ''
      ).trim();
      if (
        !/(^|\n)\s*Speaker 1\s*:/i.test(promptValue) ||
        !/(^|\n)\s*Speaker 2\s*:/i.test(promptValue)
      ) {
        throw new Error(
          'AI Studio chưa nhận đủ nhãn "Speaker 1:" và "Speaker 2:" trong Text mode.',
        );
      }

      // BƯỚC 8: Bấm Run
      if (!(await clickRunButton())) {
        throw new Error(
          'Nút Run chưa sẵn sàng sau khi cấu hình Speaker và Voice.',
        );
      }

      resolve({
        success: true,
        slot0Speaker,
        slot0Voice,
        slot1Speaker,
        slot1Voice
      });
    } catch (err) {
      reject(err);
    }
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { executeAiStudioScript };
}
