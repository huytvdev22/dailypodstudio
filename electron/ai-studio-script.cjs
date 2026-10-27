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
            // Nếu có card "The Energetic Co-Host", click vào để vào editor
            const allCards = Array.from(document.querySelectorAll('mat-card, [data-testid="dialog-example-card"], .dialog-example-card'));
            const coHostCard = allCards.find(c => (c.textContent || '').toLowerCase().includes('the energetic co-host'));
            if (coHostCard) {
              const clickTarget = coHostCard.querySelector('.card-text-content, .card-title') || coHostCard;
              try { clickTarget.click(); } catch (_) {}
            }

            // Kiểm tra xem Speech Editor đã sẵn sàng chưa (có nút Text/Composer và thẻ ms-voice-settings)
            const hasTextToggle = !!document.querySelector('button[data-value="TEXT"], button[role="radio"][data-value="TEXT"]');
            const hasVoiceSettings = document.querySelectorAll('ms-voice-settings').length >= 2;

            if (hasTextToggle && hasVoiceSettings) {
              clearInterval(poll);
              setTimeout(() => res(true), 300);
              return;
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

      // 3. Helper: Tự động phát hiện speaker nào xuất hiện đầu tiên trong kịch bản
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

            } else if (Date.now() - startTime >= timeoutMs) {
              clearInterval(findSettingInterval);
              res(false);
            }
          }, 100);
        });
      }

      // 5. Helper: Đặt tên Speaker cho Thẻ giọng
      function setSpeakerName(index, valueToSet, timeoutMs = 4000) {
        if (!valueToSet) return Promise.resolve(false);
        return new Promise((res) => {
          const startTime = Date.now();
          const pollInterval = setInterval(() => {
            const allVoiceSettings = document.querySelectorAll('ms-voice-settings');
            if (index < allVoiceSettings.length) {
              const input = allVoiceSettings[index].querySelector('input[aria-label="Speaker name"], input.speaker-alias-input, input');
              if (input) {
                clearInterval(pollInterval);
                if (input.value === valueToSet) {
                  return res(true);
                }
                input.focus();
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                if (setter) setter.call(input, valueToSet);
                else input.value = valueToSet;
                input.dispatchEvent(new Event('input', { bubbles: true }));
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
      function setPromptTextareaValue(text) {
        const ta = document.querySelector('.text-mode-container textarea') ||
          document.querySelector('.transcript-text textarea') ||
          document.querySelector('textarea[aria-label="Enter a prompt"]');

        if (!ta) return false;
        try {
          ta.focus();
          const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          // Xóa rỗng trước để triệt tiêu mọi text cũ còn sót lại
          if (nativeSetter) {
            nativeSetter.call(ta, '');
            nativeSetter.call(ta, text);
          } else {
            ta.value = '';
            ta.value = text;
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
      await waitForEditorReady();

      // BƯỚC 2: BẮT BUỘC CHUYỂN SANG TEXT MODE (chờ đến khi .text-mode-container xuất hiện)
      await ensureTextMode();

      // BƯỚC 3: Phân tích thứ tự Speaker xuất hiện đầu tiên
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

      // BƯỚC 4: CHỌN GIỌNG NÓI TRƯỚC (chờ Dialog đóng hoàn toàn)
      if (slot0Voice) await selectVoice(0, slot0Voice);
      if (slot1Voice) await selectVoice(1, slot1Voice);

      // BƯỚC 5: ĐẶT TÊN SPEAKER SAU KHI GIỌNG ĐÃ CỐ ĐỊNH
      if (slot0Speaker) await setSpeakerName(0, slot0Speaker);
      if (slot1Speaker) await setSpeakerName(1, slot1Speaker);

      // BƯỚC 6: Điền Scene & Sample Context (từ Profile Firestore)
      const sceneText = settings.scene !== undefined ? settings.scene : (settings.sceneInstructions || '');
      if (sceneText) {
        await setTextareaValueByLabel('Scene', sceneText);
      }
      const sampleContextText = settings.sampleContext !== undefined ? settings.sampleContext : (settings.styleInstructions || '');
      if (sampleContextText) {
        await setTextareaValueByLabel('Sample Context', sampleContextText);
      }

      // BƯỚC 7: Điền kịch bản vào Prompt Textarea của Text Mode
      setPromptTextareaValue(chunkText);

      // BƯỚC 8: Bấm Run
      await clickRunButton();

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
