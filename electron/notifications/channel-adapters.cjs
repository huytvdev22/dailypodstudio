'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_EXTERNAL_TIMEOUT_MS } = require('./notification-constants.cjs');

const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
});

function guessMimeType(filePath, fallback = 'application/octet-stream') {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return MIME_BY_EXT[ext] || fallback;
}

function sanitizeSecretInError(rawMessage, secret) {
  const text = String(rawMessage || '');
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) return text;
  return text.split(cleanSecret).join('***');
}

const LEVEL_EMOJI = Object.freeze({
  info: 'ℹ️',
  success: '✅',
  warning: '⚠️',
  error: '❌',
});

function escapeTelegramHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function validateHttpUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return { valid: false, reason: 'Chưa cấu hình URL.' };
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'URL phải dùng giao thức http:// hoặc https://.' };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, reason: 'URL không hợp lệ.' };
  }
}

/**
 * In-app Adapter: dữ liệu được lưu vào SQLite và broadcast qua DomainEventBus
 * để React UI cập nhật Chuông & ToastProvider.
 */
class InAppChannelAdapter {
  constructor() {
    this.name = 'in-app';
  }

  async send(_notification, { settings }) {
    if (settings?.inApp?.enabled === false) {
      return { status: 'skipped', reason: 'Kênh In-app đang tắt.' };
    }
    return {
      status: 'sent',
      showToast: settings?.inApp?.showToast !== false,
    };
  }
}

/**
 * OS Desktop Adapter: dùng Electron Notification API kèm âm thanh mặc định của OS.
 */
class OsChannelAdapter {
  constructor({
    NotificationClass = null,
    getMainWindow = null,
    iconPath = null,
    onNotificationClicked = null,
    logger = console,
  } = {}) {
    this.name = 'os';
    this.NotificationClass = NotificationClass;
    this.getMainWindow = getMainWindow;
    this.iconPath = iconPath;
    this.onNotificationClicked = onNotificationClicked;
    this.logger = logger;
  }

  async send(notification, { settings, force = false } = {}) {
    if (!force && settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }
    if (!force && settings?.os?.enabled === false) {
      return { status: 'skipped', reason: 'Thông báo OS Desktop đang tắt.' };
    }

    const NotificationCtor = this.NotificationClass;
    if (!NotificationCtor) {
      return { status: 'skipped', reason: 'OS Notification không khả dụng trong môi trường này.' };
    }
    if (typeof NotificationCtor.isSupported === 'function' && !NotificationCtor.isSupported()) {
      return { status: 'skipped', reason: 'Hệ điều hành không hỗ trợ OS Notification.' };
    }

    const win = this.getMainWindow?.();
    if (
      !force &&
      settings?.os?.onlyWhenUnfocused &&
      win &&
      typeof win.isDestroyed === 'function' &&
      !win.isDestroyed() &&
      typeof win.isFocused === 'function' &&
      win.isFocused()
    ) {
      return { status: 'skipped', reason: 'Cửa sổ ứng dụng đang được focus.' };
    }

    try {
      const bodyParts = [];
      if (notification.projectName) {
        bodyParts.push(`[${notification.projectName}]`);
      }
      if (notification.message) {
        bodyParts.push(notification.message);
      }

      const osNotif = new NotificationCtor({
        title: notification.title || 'Daily Podcast Studio',
        body: bodyParts.join(' '),
        silent: settings?.os?.soundEnabled === false,
        ...(this.iconPath ? { icon: this.iconPath } : {}),
      });

      if (typeof osNotif.on === 'function') {
        osNotif.on('click', () => {
          try {
            this.onNotificationClicked?.(notification);
          } catch (error) {
            this.logger?.warn?.('[OsChannelAdapter] Lỗi xử lý click notification:', error);
          }
        });
      }

      osNotif.show();
      return { status: 'sent' };
    } catch (error) {
      return {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

/**
 * Telegram Bot Adapter: gọi Bot API (sendMessage, sendPhoto, sendMediaGroup, sendDocument,
 * editMessageText, editMessageReplyMarkup, answerCallbackQuery, getUpdates).
 * Không bao giờ để lộ Bot Token trong log hoặc thông báo lỗi.
 */
const MESSAGE_CREATING_METHODS = new Set([
  'sendMessage',
  'sendPhoto',
  'sendAudio',
  'sendDocument',
  'sendMediaGroup',
]);

function extractSentMessageId(result) {
  if (Array.isArray(result)) {
    let maxId = 0;
    for (const item of result) {
      const id = Number(item?.message_id);
      if (Number.isInteger(id) && id > maxId) {
        maxId = id;
      }
    }
    return maxId > 0 ? maxId : null;
  }
  const single = Number(result?.message_id);
  return Number.isInteger(single) && single > 0 ? single : null;
}

class TelegramChannelAdapter {
  constructor({ fetchImpl = globalThis.fetch, apiBaseUrl = 'https://api.telegram.org' } = {}) {
    this.name = 'telegram';
    this.fetchImpl = fetchImpl;
    this.apiBaseUrl = String(apiBaseUrl || 'https://api.telegram.org').replace(/\/+$/, '');
    this.messageSentListeners = new Set();
  }

  onMessageSent(listener) {
    if (typeof listener !== 'function') return () => {};
    this.messageSentListeners.add(listener);
    return () => {
      this.messageSentListeners.delete(listener);
    };
  }

  notifyMessageSent(info) {
    for (const listener of this.messageSentListeners) {
      try {
        listener(info);
      } catch {
        // Không làm gián đoạn luồng gửi API nếu observer gặp lỗi nội bộ.
      }
    }
  }

  formatMessage(notification) {
    const emoji = LEVEL_EMOJI[notification.level] || 'ℹ️';
    const title = escapeTelegramHtml(notification.title || 'Daily Podcast Studio');
    const message = escapeTelegramHtml(notification.message || '');
    const projectLine = notification.projectName
      ? `\n📁 <i>${escapeTelegramHtml(notification.projectName)}</i>`
      : '';
    return `${emoji} <b>${title}</b>${projectLine}${message ? `\n${message}` : ''}`;
  }

  async callApi(
    botToken,
    method,
    payload = {},
    {
      timeoutMs = DEFAULT_EXTERNAL_TIMEOUT_MS,
      signal = null,
      isFormData = false,
      trackChatId = null,
      messageTag = null,
    } = {},
  ) {
    const cleanToken = String(botToken || '').trim();
    if (!cleanToken) {
      return { ok: false, error: 'Thiếu Bot Token của Telegram.' };
    }
    if (typeof this.fetchImpl !== 'function') {
      return { ok: false, error: 'Fetch API không khả dụng.' };
    }

    const endpoint = `${this.apiBaseUrl}/bot${encodeURIComponent(cleanToken)}/${method}`;
    const startedAt = Date.now();

    const timeoutSignal = AbortSignal.timeout(Math.max(1000, Number(timeoutMs || DEFAULT_EXTERNAL_TIMEOUT_MS)));
    const combinedSignal =
      signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutSignal])
        : (signal || timeoutSignal);

    try {
      const fetchOptions = {
        method: 'POST',
        signal: combinedSignal,
      };
      if (isFormData) {
        fetchOptions.body = payload;
      } else {
        fetchOptions.headers = { 'Content-Type': 'application/json' };
        fetchOptions.body = JSON.stringify(payload || {});
      }

      const response = await this.fetchImpl(endpoint, fetchOptions);
      const rawText = await response.text();
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!response.ok || (parsed && parsed.ok === false)) {
        const desc = parsed?.description || `HTTP ${response.status}`;
        const errorCode = parsed?.error_code || response.status;
        const retryAfterSec =
          Number.isFinite(Number(parsed?.parameters?.retry_after)) &&
          Number(parsed?.parameters?.retry_after) > 0
            ? Number(parsed.parameters.retry_after)
            : undefined;
        return {
          ok: false,
          statusCode: response.status,
          errorCode,
          ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
          error: `Telegram API lỗi: ${sanitizeSecretInError(desc, cleanToken)}`,
          durationMs: Date.now() - startedAt,
        };
      }

      if (MESSAGE_CREATING_METHODS.has(method)) {
        const sentMessageId = extractSentMessageId(parsed?.result);
        const resolvedChatId =
          trackChatId ??
          (isFormData && typeof payload?.get === 'function' ? payload.get('chat_id') : payload?.chat_id);
        if (sentMessageId && resolvedChatId !== null && resolvedChatId !== undefined) {
          this.notifyMessageSent({
            chatId: String(resolvedChatId),
            messageId: sentMessageId,
            method,
            messageTag: messageTag || null,
          });
        }
      }

      return {
        ok: true,
        statusCode: response.status,
        result: parsed?.result ?? null,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : String(error);
      const isAbort = error?.name === 'AbortError' || signal?.aborted === true;
      return {
        ok: false,
        aborted: isAbort,
        error: `Không thể gửi Telegram: ${sanitizeSecretInError(rawMsg, cleanToken)}`,
        durationMs: Date.now() - startedAt,
      };
    }
  }

  async sendMessage({
    botToken,
    chatId,
    textHtml,
    parseMode = 'HTML',
    replyMarkup = null,
    replyToMessageId = null,
    disableWebPagePreview = true,
    disableNotification = false,
    messageTag = null,
    timeoutMs = DEFAULT_EXTERNAL_TIMEOUT_MS,
  }) {
    const body = {
      chat_id: String(chatId),
      text: String(textHtml || ''),
      parse_mode: parseMode,
      disable_web_page_preview: Boolean(disableWebPagePreview),
    };
    if (disableNotification) {
      body.disable_notification = true;
    }
    if (replyMarkup) {
      body.reply_markup = replyMarkup;
    }
    if (replyToMessageId !== null && replyToMessageId !== undefined) {
      body.reply_to_message_id = Number(replyToMessageId);
      body.allow_sending_without_reply = true;
    }
    return this.callApi(botToken, 'sendMessage', body, {
      timeoutMs,
      trackChatId: chatId,
      messageTag,
    });
  }

  async sendPhoto({
    botToken,
    chatId,
    filePath,
    caption = '',
    parseMode = 'HTML',
    replyMarkup = null,
    replyToMessageId = null,
    timeoutMs = 25000,
  }) {
    const absPath = String(filePath || '').trim();
    if (!absPath || !fs.existsSync(absPath)) {
      return { ok: false, error: 'Không tìm thấy tệp ảnh để gửi Telegram.' };
    }
    const buf = fs.readFileSync(absPath);
    const fileName = path.basename(absPath) || 'image.png';
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', new Blob([buf], { type: guessMimeType(absPath, 'image/png') }), fileName);
    if (caption) {
      form.append('caption', String(caption).slice(0, 1024));
      form.append('parse_mode', parseMode);
    }
    if (replyMarkup) {
      form.append('reply_markup', JSON.stringify(replyMarkup));
    }
    if (replyToMessageId !== null && replyToMessageId !== undefined) {
      form.append('reply_to_message_id', String(Number(replyToMessageId)));
      form.append('allow_sending_without_reply', 'true');
    }
    return this.callApi(botToken, 'sendPhoto', form, { timeoutMs, isFormData: true });
  }

  async sendPhotoBuffer({
    botToken,
    chatId,
    buffer,
    fileName = 'screenshot.png',
    mimeType = 'image/png',
    caption = '',
    parseMode = 'HTML',
    replyMarkup = null,
    replyToMessageId = null,
    timeoutMs = 25000,
  }) {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
    if (buf.length === 0) {
      return { ok: false, error: 'Dữ liệu ảnh trống, không thể gửi Telegram.' };
    }
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', new Blob([buf], { type: mimeType }), fileName);
    if (caption) {
      form.append('caption', String(caption).slice(0, 1024));
      form.append('parse_mode', parseMode);
    }
    if (replyMarkup) {
      form.append('reply_markup', JSON.stringify(replyMarkup));
    }
    if (replyToMessageId !== null && replyToMessageId !== undefined) {
      form.append('reply_to_message_id', String(Number(replyToMessageId)));
      form.append('allow_sending_without_reply', 'true');
    }
    return this.callApi(botToken, 'sendPhoto', form, { timeoutMs, isFormData: true });
  }

  async setMyCommands({ botToken, commands = [], scope = null, timeoutMs = 10000 }) {
    const normalized = Array.isArray(commands)
      ? commands
          .filter((cmd) => cmd && cmd.command && cmd.description)
          .map((cmd) => ({
            command: String(cmd.command).replace(/^\/+/, '').toLowerCase().slice(0, 32),
            description: String(cmd.description).slice(0, 256),
          }))
      : [];
    const body = { commands: normalized };
    if (scope && typeof scope === 'object') {
      body.scope = scope;
    }
    return this.callApi(botToken, 'setMyCommands', body, { timeoutMs });
  }

  async pinChatMessage({
    botToken,
    chatId,
    messageId,
    disableNotification = true,
    timeoutMs = 8000,
  }) {
    if (!messageId) {
      return { ok: false, error: 'Thiếu message_id để ghim tin nhắn.' };
    }
    return this.callApi(
      botToken,
      'pinChatMessage',
      {
        chat_id: String(chatId),
        message_id: Number(messageId),
        disable_notification: Boolean(disableNotification),
      },
      { timeoutMs },
    );
  }

  async unpinChatMessage({ botToken, chatId, messageId = null, timeoutMs = 8000 }) {
    const body = { chat_id: String(chatId) };
    if (messageId !== null && messageId !== undefined) {
      body.message_id = Number(messageId);
    }
    return this.callApi(botToken, 'unpinChatMessage', body, { timeoutMs });
  }

  async getFile({ botToken, fileId, timeoutMs = 10000 }) {
    if (!fileId) {
      return { ok: false, error: 'Thiếu file_id từ Telegram.' };
    }
    return this.callApi(botToken, 'getFile', { file_id: String(fileId) }, { timeoutMs });
  }

  async downloadTelegramFile({
    botToken,
    fileId,
    maxBytes = 20 * 1024 * 1024,
    timeoutMs = 30000,
  }) {
    const cleanToken = String(botToken || '').trim();
    if (!cleanToken) {
      return { ok: false, error: 'Thiếu Telegram Bot Token.' };
    }
    const infoRes = await this.getFile({ botToken: cleanToken, fileId, timeoutMs: 10000 });
    if (!infoRes?.ok || !infoRes.result?.file_path) {
      return {
        ok: false,
        error: infoRes?.error || 'Không lấy được thông tin file từ Telegram.',
      };
    }

    const remotePath = String(infoRes.result.file_path);
    const declaredSize = Number(infoRes.result.file_size || 0);
    if (declaredSize > maxBytes) {
      return {
        ok: false,
        error: `Tệp vượt quá giới hạn tải về của Bot (${Math.round(maxBytes / (1024 * 1024))} MB).`,
      };
    }

    const downloadUrl = `https://api.telegram.org/file/bot${encodeURIComponent(cleanToken)}/${remotePath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(downloadUrl, { signal: controller.signal });
      if (!response.ok) {
        return {
          ok: false,
          statusCode: response.status,
          error: sanitizeSecretInError(`Không thể tải tệp Telegram (HTTP ${response.status}).`, cleanToken),
        };
      }
      const arrBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrBuf);
      if (buffer.length > maxBytes) {
        return {
          ok: false,
          error: `Tệp vượt quá giới hạn tải về (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        };
      }
      return {
        ok: true,
        buffer,
        filePath: remotePath,
        fileSize: buffer.length,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        error: sanitizeSecretInError(`Lỗi tải tệp Telegram: ${msg}`, cleanToken),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async sendChatAction({ botToken, chatId, action = 'typing', timeoutMs = 8000 }) {
    return this.callApi(
      botToken,
      'sendChatAction',
      {
        chat_id: String(chatId),
        action: String(action || 'typing'),
      },
      { timeoutMs },
    );
  }

  async deleteMessage({ botToken, chatId, messageId, timeoutMs = 8000 }) {
    return this.callApi(
      botToken,
      'deleteMessage',
      {
        chat_id: String(chatId),
        message_id: Number(messageId),
      },
      { timeoutMs },
    );
  }

  async sendMediaGroup({ botToken, chatId, filePaths = [], caption = '', parseMode = 'HTML', timeoutMs = 30000 }) {
    const validPaths = filePaths
      .map((p) => String(p || '').trim())
      .filter((p) => p && fs.existsSync(p))
      .slice(0, 10);

    if (validPaths.length === 0) {
      return { ok: false, error: 'Không có tệp ảnh hợp lệ để gửi album Telegram.' };
    }
    if (validPaths.length === 1) {
      return this.sendPhoto({
        botToken,
        chatId,
        filePath: validPaths[0],
        caption,
        parseMode,
        timeoutMs,
      });
    }

    const form = new FormData();
    form.append('chat_id', String(chatId));
    const media = [];
    validPaths.forEach((absPath, idx) => {
      const attachName = `photo_${idx}`;
      const buf = fs.readFileSync(absPath);
      const fileName = path.basename(absPath) || `image_${idx + 1}.png`;
      form.append(
        attachName,
        new Blob([buf], { type: guessMimeType(absPath, 'image/png') }),
        fileName,
      );
      media.push({
        type: 'photo',
        media: `attach://${attachName}`,
        ...(idx === 0 && caption
          ? { caption: String(caption).slice(0, 1024), parse_mode: parseMode }
          : {}),
      });
    });
    form.append('media', JSON.stringify(media));
    return this.callApi(botToken, 'sendMediaGroup', form, { timeoutMs, isFormData: true });
  }

  async sendAudio({
    botToken,
    chatId,
    filePath,
    caption = '',
    title = '',
    parseMode = 'HTML',
    timeoutMs = 30000,
  }) {
    const absPath = String(filePath || '').trim();
    if (!absPath || !fs.existsSync(absPath)) {
      return { ok: false, error: 'Không tìm thấy tệp âm thanh để gửi Telegram.' };
    }
    const buf = fs.readFileSync(absPath);
    if (buf.length > 50 * 1024 * 1024) {
      return {
        ok: false,
        error: 'Tệp âm thanh vượt quá giới hạn gửi 50 MB của Telegram Bot API.',
      };
    }
    const fileName = path.basename(absPath) || 'audio.wav';
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('audio', new Blob([buf], { type: guessMimeType(absPath, 'audio/wav') }), fileName);
    if (title) {
      form.append('title', String(title).slice(0, 128));
    }
    if (caption) {
      form.append('caption', String(caption).slice(0, 1024));
      form.append('parse_mode', parseMode);
    }
    return this.callApi(botToken, 'sendAudio', form, { timeoutMs, isFormData: true });
  }

  async sendAudioGroup({ botToken, chatId, filePaths = [], caption = '', parseMode = 'HTML', timeoutMs = 40000 }) {
    const validPaths = filePaths
      .map((p) => String(p || '').trim())
      .filter((p) => p && fs.existsSync(p))
      .slice(0, 10);

    if (validPaths.length === 0) {
      return { ok: false, error: 'Không có tệp âm thanh hợp lệ để gửi Telegram.' };
    }
    if (validPaths.length === 1) {
      return this.sendAudio({
        botToken,
        chatId,
        filePath: validPaths[0],
        caption,
        parseMode,
        timeoutMs,
      });
    }

    const form = new FormData();
    form.append('chat_id', String(chatId));
    const media = [];
    validPaths.forEach((absPath, idx) => {
      const attachName = `audio_${idx}`;
      const buf = fs.readFileSync(absPath);
      const fileName = path.basename(absPath) || `audio_${idx + 1}.wav`;
      form.append(
        attachName,
        new Blob([buf], { type: guessMimeType(absPath, 'audio/wav') }),
        fileName,
      );
      media.push({
        type: 'audio',
        media: `attach://${attachName}`,
        ...(idx === 0 && caption
          ? { caption: String(caption).slice(0, 1024), parse_mode: parseMode }
          : {}),
      });
    });
    form.append('media', JSON.stringify(media));
    return this.callApi(botToken, 'sendMediaGroup', form, { timeoutMs, isFormData: true });
  }

  async sendDocument({
    botToken,
    chatId,
    fileName = 'content.txt',
    contentBuffer,
    mimeType = 'text/plain; charset=utf-8',
    caption = '',
    parseMode = 'HTML',
    timeoutMs = 25000,
  }) {
    const buf = Buffer.isBuffer(contentBuffer)
      ? contentBuffer
      : Buffer.from(String(contentBuffer || ''), 'utf8');
    if (buf.length > 50 * 1024 * 1024) {
      return {
        ok: false,
        error: 'Tệp đính kèm vượt quá giới hạn gửi 50 MB của Telegram Bot API.',
      };
    }
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('document', new Blob([buf], { type: mimeType }), fileName);
    if (caption) {
      form.append('caption', String(caption).slice(0, 1024));
      form.append('parse_mode', parseMode);
    }
    return this.callApi(botToken, 'sendDocument', form, { timeoutMs, isFormData: true });
  }

  async editMessageText({
    botToken,
    chatId,
    messageId,
    textHtml,
    parseMode = 'HTML',
    replyMarkup = undefined,
    disableWebPagePreview = true,
  }) {
    const body = {
      chat_id: String(chatId),
      message_id: Number(messageId),
      text: String(textHtml || ''),
      parse_mode: parseMode,
      disable_web_page_preview: Boolean(disableWebPagePreview),
    };
    if (replyMarkup !== undefined) {
      body.reply_markup = replyMarkup;
    }
    return this.callApi(botToken, 'editMessageText', body);
  }

  async editMessageReplyMarkup({ botToken, chatId, messageId, replyMarkup = { inline_keyboard: [] } }) {
    return this.callApi(botToken, 'editMessageReplyMarkup', {
      chat_id: String(chatId),
      message_id: Number(messageId),
      reply_markup: replyMarkup,
    });
  }

  async answerCallbackQuery({ botToken, callbackQueryId, text = '', showAlert = false }) {
    const body = {
      callback_query_id: String(callbackQueryId),
    };
    if (text) {
      body.text = String(text).slice(0, 200);
    }
    if (showAlert) {
      body.show_alert = true;
    }
    return this.callApi(botToken, 'answerCallbackQuery', body, { timeoutMs: 8000 });
  }

  async getUpdates({
    botToken,
    offset = 0,
    timeoutSec = 25,
    allowedUpdates = ['callback_query', 'message'],
    signal = null,
  }) {
    const body = {
      timeout: Math.max(0, Math.min(50, Number(timeoutSec || 0))),
      allowed_updates: allowedUpdates,
    };
    if (Number.isInteger(offset) && offset > 0) {
      body.offset = offset;
    }
    return this.callApi(botToken, 'getUpdates', body, {
      timeoutMs: (body.timeout + 10) * 1000,
      signal,
    });
  }

  async send(notification, { settings, overrideConfig = null, force = false, telegramPayload = null } = {}) {
    if (!force && settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }

    const tgConfig = {
      ...(settings?.telegram || {}),
      ...(overrideConfig || {}),
    };

    if (!force && tgConfig.enabled === false) {
      return { status: 'skipped', reason: 'Kênh Telegram đang tắt.' };
    }

    const botToken = String(tgConfig.botToken || '').trim();
    const chatId = String(tgConfig.chatId || '').trim();
    if (!botToken || !chatId) {
      return {
        status: force ? 'failed' : 'skipped',
        ...(force
          ? { error: 'Thiếu Bot Token hoặc Chat ID của Telegram.' }
          : { reason: 'Chưa cấu hình Telegram Bot Token / Chat ID.' }),
      };
    }

    if (typeof this.fetchImpl !== 'function') {
      return { status: 'failed', error: 'Fetch API không khả dụng.' };
    }

    const textHtml =
      telegramPayload && typeof telegramPayload.textHtml === 'string'
        ? telegramPayload.textHtml
        : this.formatMessage(notification);
    const replyMarkup = telegramPayload?.replyMarkup || null;

    const apiRes = await this.sendMessage({
      botToken,
      chatId,
      textHtml,
      parseMode: 'HTML',
      replyMarkup,
    });

    if (!apiRes.ok) {
      return {
        status: 'failed',
        statusCode: apiRes.statusCode,
        error: apiRes.error,
        durationMs: apiRes.durationMs,
      };
    }

    return {
      status: 'sent',
      statusCode: apiRes.statusCode,
      durationMs: apiRes.durationMs,
      chatId,
      messageId: apiRes.result?.message_id ?? null,
    };
  }
}

/**
 * Generic HTTP Webhook Adapter: gửi POST JSON chuẩn (tương thích Discord, Slack, n8n, custom API).
 */
class WebhookChannelAdapter {
  constructor({ fetchImpl = globalThis.fetch } = {}) {
    this.name = 'webhook';
    this.fetchImpl = fetchImpl;
  }

  buildPayload(notification) {
    const levelTag = String(notification.level || 'info').toUpperCase();
    const projectPrefix = notification.projectName ? `[${notification.projectName}] ` : '';
    const summaryLine = `[${levelTag}] ${projectPrefix}${notification.title}${
      notification.message ? `: ${notification.message}` : ''
    }`;

    return {
      event: 'dps.notification',
      text: summaryLine,
      content: summaryLine,
      notification: {
        id: notification.id,
        level: notification.level,
        category: notification.category,
        eventType: notification.eventType || null,
        title: notification.title,
        message: notification.message,
        projectId: notification.projectId || null,
        projectName: notification.projectName || null,
        source: notification.source || 'system',
        actionTarget: notification.actionTarget || null,
        createdAt: notification.createdAt,
      },
    };
  }

  async send(notification, { settings, overrideConfig = null, force = false } = {}) {
    if (!force && settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }

    const whConfig = {
      ...(settings?.webhook || {}),
      ...(overrideConfig || {}),
    };

    if (!force && whConfig.enabled === false) {
      return { status: 'skipped', reason: 'Kênh Webhook đang tắt.' };
    }

    const check = validateHttpUrl(whConfig.url);
    if (!check.valid) {
      return {
        status: force ? 'failed' : 'skipped',
        ...(force ? { error: `Webhook ${check.reason}` } : { reason: `Webhook ${check.reason}` }),
      };
    }

    if (typeof this.fetchImpl !== 'function') {
      return { status: 'failed', error: 'Fetch API không khả dụng.' };
    }

    const timeoutMs = Math.max(
      1000,
      Math.min(30000, Number(whConfig.timeoutMs || DEFAULT_EXTERNAL_TIMEOUT_MS)),
    );
    const customHeaders =
      whConfig.headers && typeof whConfig.headers === 'object' ? whConfig.headers : {};
    const startedAt = Date.now();

    try {
      const response = await this.fetchImpl(check.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...customHeaders,
        },
        body: JSON.stringify(this.buildPayload(notification)),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        return {
          status: 'failed',
          statusCode: response.status,
          error: `Webhook trả về mã lỗi HTTP ${response.status}`,
          durationMs: Date.now() - startedAt,
        };
      }

      return {
        status: 'sent',
        statusCode: response.status,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        status: 'failed',
        error: `Không thể gửi Webhook: ${error instanceof Error ? error.message : String(error)}`,
        durationMs: Date.now() - startedAt,
      };
    }
  }
}

class ChannelAdapterRegistry {
  constructor(adapters = []) {
    this.adapters = new Map();
    for (const adapter of adapters) {
      if (adapter && adapter.name) {
        this.register(adapter);
      }
    }
  }

  register(adapter) {
    if (!adapter?.name || typeof adapter.send !== 'function') {
      throw new Error('ChannelAdapter phải có `name` và method `send()`.');
    }
    this.adapters.set(adapter.name, adapter);
    return this;
  }

  get(name) {
    return this.adapters.get(name) || null;
  }

  listNames() {
    return Array.from(this.adapters.keys());
  }
}

module.exports = {
  ChannelAdapterRegistry,
  InAppChannelAdapter,
  OsChannelAdapter,
  TelegramChannelAdapter,
  WebhookChannelAdapter,
  escapeTelegramHtml,
  validateHttpUrl,
};
