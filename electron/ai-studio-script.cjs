/**
 * AI Studio Automation Script - Sao chép nguyên bản 100% logic từ GoogleAIStudioSpeechPanel.js
 * Chạy trực tiếp trong ngữ cảnh trang web Google AI Studio thông qua page.evaluate()
 */

function executeAiStudioScript({ settings, chunkText }) {
  return new Promise(async (resolve, reject) => {
    try {
      // 1. Helper: Click chọn Podcast Card "The Energetic Co-Host" nếu chưa vào Speech Editor
      async function clickPodcastCard(timeoutMs = 4000) {
        if (document.querySelector('ms-voice-settings, ms-speech-editor')) {
          return false;
        }
        const startTime = Date.now();
        return new Promise((res) => {
          const pollInterval = setInterval(() => {
            let targetCard = null;
            const titleCandidates = Array.from(document.querySelectorAll('.card-title, h3, .title-text, [data-testid="dialog-example-card"] h3'));
            const matchedTitle = titleCandidates.find(el => (el.textContent || '').trim().toLowerCase() === 'the energetic co-host');
            if (matchedTitle) {
              targetCard = matchedTitle.closest('mat-card, [data-testid="dialog-example-card"], .dialog-example-card, mat-card-content')
                || matchedTitle.closest('.display-media-container')?.parentElement;
            }
            if (!targetCard) {
              const allCards = Array.from(document.querySelectorAll('mat-card, [data-testid="dialog-example-card"], .dialog-example-card'));
              targetCard = allCards.find(card => (card.textContent || '').toLowerCase().includes('the energetic co-host'));
            }
            if (!targetCard) {
              const allCards = Array.from(document.querySelectorAll('mat-card, [data-testid="dialog-example-card"], .dialog-example-card'));
              targetCard = allCards.find(card => {
                const iconText = card.querySelector('.dialog-icon')?.textContent?.trim()?.toLowerCase();
                const txt = (card.textContent || '').toLowerCase();
                return iconText === 'podcasts' || txt.includes('podcast style conversation');
              });
            }
            if (targetCard) {
              clearInterval(pollInterval);
              const clickTarget = targetCard.querySelector('.card-text-content, .card-title') || targetCard;
              try { clickTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
              clickTarget.click();
              try {
                clickTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
              } catch (_) {}
              if (clickTarget !== targetCard) {
                try { targetCard.click(); } catch (_) {}
              }
              return res(true);
            }
            if (Date.now() - startTime >= timeoutMs) {
              clearInterval(pollInterval);
              return res(false);
            }
          }, 150);
        });
      }

      // 2. Helper: Tự động phát hiện speaker nào xuất hiện đầu tiên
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

      // 3. Helper: Đặt tên Speaker
      function setSpeakerName(index, valueToSet, timeoutMs = 3000) {
        if (!valueToSet) return Promise.resolve(false);
        return new Promise((res) => {
          const startTime = Date.now();
          const pollInterval = setInterval(() => {
            const allVoiceSettings = document.querySelectorAll('ms-voice-settings');
            if (index < allVoiceSettings.length) {
              const input = allVoiceSettings[index].querySelector('input[aria-label="Speaker name"], input.speaker-alias-input');
              if (input) {
                clearInterval(pollInterval);
                input.focus();
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                if (setter) {
                  setter.call(input, valueToSet);
                } else {
                  input.value = valueToSet;
                }
                input.dispatchEvent(new Event('input', { bubbles: true }));
                try {
                  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: valueToSet }));
                } catch (_) {}
                input.dispatchEvent(new Event('change', { bubbles: true }));
                input.blur();
                return res(true);
              }
            }
            if (Date.now() - startTime >= timeoutMs) {
              clearInterval(pollInterval);
              return res(false);
            }
          }, 100);
        });
      }

      // 4. Helper: Chọn Voice cho Slot
      function selectVoice(speakerIndex, voiceName, timeoutMs = 8000) {
        return new Promise(async (res) => {
          if (!voiceName || !voiceName.trim()) return res(false);
          const cleanVoiceName = voiceName.trim();
          const startTime = Date.now();

          const findSettingInterval = setInterval(async () => {
            const allVoiceSettings = document.querySelectorAll('ms-voice-settings');
            const targetSetting = allVoiceSettings[speakerIndex];

            if (targetSetting) {
              clearInterval(findSettingInterval);

              // Kiểm tra nếu giọng hiện tại đã đúng rồi thì bỏ qua
              const currentVoiceEl = targetSetting.querySelector('.voice-display-name');
              if (currentVoiceEl && currentVoiceEl.textContent.trim().toLowerCase() === cleanVoiceName.toLowerCase()) {
                return res(true);
              }

              // Tìm trigger mở Dialog: .active-voice-card-trigger hoặc button[aria-label="Open voice settings"]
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

                  // Nếu chưa thấy trong danh sách mặc định, sử dụng ô Search voices
                  if (!voiceCard) {
                    const searchInput = dialog.querySelector('input[aria-label="Search voices"], .voice-search-input input');
                    if (searchInput) {
                      searchInput.focus();
                      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                      if (setter) {
                        setter.call(searchInput, cleanVoiceName);
                      } else {
                        searchInput.value = cleanVoiceName;
                      }
                      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
                      searchInput.dispatchEvent(new Event('change', { bubbles: true }));

                      await new Promise(r => setTimeout(r, 600));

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
                    await new Promise(r => setTimeout(r, 400));
                  }

                  // Đóng Dialog
                  const closeBtn = dialog.querySelector('button[aria-label="Close panel"], button[data-test-close-button], button[mat-dialog-close], .panel-header button');
                  if (closeBtn) {
                    closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
                  } else {
                    const backdrop = document.querySelector('.cdk-overlay-backdrop');
                    if (backdrop) backdrop.click();
                  }

                  await new Promise(r => setTimeout(r, 400));
                  res(true);
                } else if (dialogAttempts > 40) {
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

      // 5. Helper: Điền Textarea bằng Label (Scene & Sample Context)
      function setTextareaValueByLabel(labelText, valueToSet, timeoutMs = 6000) {
        if (valueToSet === undefined || valueToSet === null || valueToSet === '') {
          return Promise.resolve(false);
        }
        return new Promise((res) => {
          const startTime = Date.now();
          const pollInterval = setInterval(() => {
            let targetTextarea = null;
            let parentMsAutosize = null;

            const allTextareas = Array.from(document.querySelectorAll('textarea'));
            for (const ta of allTextareas) {
              const ariaLabel = (ta.getAttribute('aria-label') || '').trim().toLowerCase();
              if (ariaLabel === labelText.toLowerCase()) {
                targetTextarea = ta;
                parentMsAutosize = ta.closest('ms-autosize-textarea');
                break;
              }
            }

            if (!targetTextarea) {
              const allMs = Array.from(document.querySelectorAll('ms-autosize-textarea'));
              for (const ms of allMs) {
                const al = (ms.getAttribute('arialabel') || ms.getAttribute('aria-label') || '').trim().toLowerCase();
                if (al === labelText.toLowerCase()) {
                  parentMsAutosize = ms;
                  targetTextarea = ms.shadowRoot ? ms.shadowRoot.querySelector('textarea') : ms.querySelector('textarea');
                  if (targetTextarea) break;
                }
              }
            }

            if (!targetTextarea) {
              const allTitles = Array.from(document.querySelectorAll('h4, h3, .section-title'));
              for (const title of allTitles) {
                if (title.textContent.trim().toLowerCase() === labelText.toLowerCase()) {
                  const item = title.closest('.context-container-item') || title.parentElement;
                  if (item) {
                    targetTextarea = item.querySelector('textarea');
                    parentMsAutosize = item.querySelector('ms-autosize-textarea');
                    if (targetTextarea) break;
                  }
                }
              }
            }

            if (!targetTextarea) {
              for (const ta of allTextareas) {
                const ph = (ta.getAttribute('placeholder') || '').toLowerCase();
                if (labelText.toLowerCase() === 'scene' && ph.includes('bustling street')) {
                  targetTextarea = ta;
                  parentMsAutosize = ta.closest('ms-autosize-textarea');
                  break;
                } else if (labelText.toLowerCase().includes('sample') && ph.includes('previous speaker')) {
                  targetTextarea = ta;
                  parentMsAutosize = ta.closest('ms-autosize-textarea');
                  break;
                }
              }
            }

            if (targetTextarea) {
              clearInterval(pollInterval);
              try {
                targetTextarea.focus();
                const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
                if (nativeSetter) {
                  nativeSetter.call(targetTextarea, valueToSet);
                } else {
                  targetTextarea.value = valueToSet;
                }
                targetTextarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                try {
                  targetTextarea.dispatchEvent(new InputEvent('input', {
                    bubbles: true,
                    cancelable: true,
                    inputType: 'insertText',
                    data: valueToSet
                  }));
                } catch (_) {}
                targetTextarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

                if (parentMsAutosize) {
                  parentMsAutosize.setAttribute('data-value', valueToSet);
                  parentMsAutosize.dispatchEvent(new Event('input', { bubbles: true }));
                  parentMsAutosize.dispatchEvent(new Event('change', { bubbles: true }));
                }
                targetTextarea.blur();
              } catch (_) {}
              setTimeout(() => res(true), 250);
            } else if (Date.now() - startTime >= timeoutMs) {
              clearInterval(pollInterval);
              res(false);
            }
          }, 100);
        });
      }

      // 6. Helper: Click nút Text Mode
      function clickTextModeButton(timeoutMs = 5000) {
        return new Promise((res) => {
          let attempts = 0;
          const maxAttempts = timeoutMs / 100;
          const pollInterval = setInterval(() => {
            attempts++;
            const textButton = document.querySelector('button[data-value="TEXT"]');
            if (textButton) {
              clearInterval(pollInterval);
              textButton.click();
              setTimeout(() => res(true), 400);
            } else if (attempts >= maxAttempts) {
              clearInterval(pollInterval);
              res(false);
            }
          }, 100);
        });
      }

      // 7. Helper: Lấy ô Prompt Textarea
      function getPromptTextarea() {
        let ta = document.querySelector('textarea[aria-label="Enter a prompt"]');
        if (ta) return ta;
        ta = document.querySelector('.text-mode-container textarea')
          || document.querySelector('.transcript-text textarea')
          || document.querySelector('.style-instructions-textarea textarea');
        if (ta) return ta;
        const allTextareas = Array.from(document.querySelectorAll('textarea'));
        ta = allTextareas.find(el => {
          const ph = el.getAttribute('placeholder') || '';
          return ph.includes('Speaker 1:') || ph.includes("Type '[' for tags");
        });
        if (ta) return ta;
        return document.querySelector('.prompt-input textarea');
      }

      // 8. Helper: Điền Prompt Textarea
      function setPromptTextareaValue(textarea, text) {
        if (!textarea) return false;
        try {
          textarea.focus();
          const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          if (nativeSetter) {
            nativeSetter.call(textarea, text);
          } else {
            textarea.value = text;
          }
          textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          try {
            textarea.dispatchEvent(new InputEvent('input', {
              bubbles: true,
              cancelable: true,
              inputType: 'insertText',
              data: text
            }));
          } catch (_) {}
          textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
          return true;
        } catch (_) {
          return false;
        }
      }

      // 9. Helper: Click nút Run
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
      // THỰC THI LUỒNG HOÀN CHỈNH TỪ GOOGLEAISTUDIOSPEECHPANEL.JS
      // =========================================================================

      // B1: Chọn template nếu chưa ở trong editor
      await clickPodcastCard();
      await new Promise(r => setTimeout(r, 600));

      // B2: Chuyển sang Text Mode
      await clickTextModeButton();
      await new Promise(r => setTimeout(r, 400));

      // B3: Điền Scene & Sample Context (từ Profile)
      const sceneText = settings.scene !== undefined ? settings.scene : (settings.sceneInstructions || '');
      if (sceneText) {
        await setTextareaValueByLabel('Scene', sceneText);
      }
      const sampleContextText = settings.sampleContext !== undefined ? settings.sampleContext : (settings.styleInstructions || '');
      if (sampleContextText) {
        await setTextareaValueByLabel('Sample Context', sampleContextText);
      }

      // B4: Điền kịch bản vào ô Prompt
      const ta = getPromptTextarea();
      if (ta && chunkText) {
        setPromptTextareaValue(ta, chunkText);
      }

      // B5: Phân tích thứ tự Speaker & Chọn Voice vào các ô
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

      // Cập nhật tên Speaker
      if (slot0Speaker) await setSpeakerName(0, slot0Speaker);
      if (slot1Speaker) await setSpeakerName(1, slot1Speaker);

      // Cập nhật Voice tương ứng
      if (slot0Voice) await selectVoice(0, slot0Voice);
      if (slot1Voice) await selectVoice(1, slot1Voice);

      // B6: Bấm Run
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
