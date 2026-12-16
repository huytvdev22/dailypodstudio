'use strict';

const path = require('node:path');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

let UndiciAgent = null;
try {
  ({ Agent: UndiciAgent } = require('undici'));
} catch {
  UndiciAgent = null;
}

const DEFAULT_GATEWAY_SETTINGS = Object.freeze({
  baseUrl: 'http://127.0.0.1:17841',
  defaultTextModel: 'ai-studio/gemini-4-hydrogen',
  defaultImageModel: '',
  defaultReasoning: 'high',
  defaultTtsModel: 'gemini-2.5-pro-preview-tts',
  ttsTemperature: 1,
  requestTimeoutMs: 900000,
});

const SUPPORTED_REASONING_LEVELS = new Set(['low', 'medium', 'high']);
const IMAGE_ASPECT_RATIO_TO_SIZE = Object.freeze({
  '1:1': '1024x1024',
  '16:9': '1376x768',
  '9:16': '768x1376',
  '4:3': '1200x900',
  '3:4': '900x1200',
});
const IMAGE_OUTPUT_FORMAT_TO_MIME = Object.freeze({
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
});

class WebGatewayError extends Error {
  /**
   * Chuẩn hóa lỗi giao tiếp với Web Gateway API.
   */
  constructor(
    message,
    {
      code = 'GATEWAY_ERROR',
      statusCode = null,
      details = null,
      retryable = false,
      cause = null,
    } = {},
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = 'WebGatewayError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    this.retryable = Boolean(retryable);
  }
}

function normalizeGatewayBaseUrl(rawUrl) {
  const value = String(rawUrl || DEFAULT_GATEWAY_SETTINGS.baseUrl).trim();
  if (!value) {
    throw new WebGatewayError('Base URL của Web Gateway không được để trống.', {
      code: 'INVALID_GATEWAY_URL',
    });
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new WebGatewayError(`Base URL không hợp lệ: "${value}"`, {
      code: 'INVALID_GATEWAY_URL',
    });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new WebGatewayError(
      `Base URL phải dùng giao thức http hoặc https: "${value}"`,
      { code: 'INVALID_GATEWAY_URL' },
    );
  }

  return parsed.toString().replace(/\/+$/u, '');
}

function normalizeReasoningLevel(value, fallback = DEFAULT_GATEWAY_SETTINGS.defaultReasoning) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return fallback;
  return SUPPORTED_REASONING_LEVELS.has(normalized) ? normalized : fallback;
}

function normalizeSettings(raw = {}, fallback = DEFAULT_GATEWAY_SETTINGS) {
  const baseUrl =
    raw.baseUrl !== undefined
      ? normalizeGatewayBaseUrl(raw.baseUrl)
      : normalizeGatewayBaseUrl(fallback.baseUrl);
  const defaultTextModel =
    String(raw.defaultTextModel ?? fallback.defaultTextModel).trim() ||
    DEFAULT_GATEWAY_SETTINGS.defaultTextModel;
  const defaultImageModel = String(
    raw.defaultImageModel ?? fallback.defaultImageModel ?? '',
  ).trim();
  const defaultTtsModel =
    String(raw.defaultTtsModel ?? fallback.defaultTtsModel).trim() ||
    DEFAULT_GATEWAY_SETTINGS.defaultTtsModel;
  const defaultReasoning = normalizeReasoningLevel(
    raw.defaultReasoning ?? fallback.defaultReasoning,
  );
  const rawTemp = Number(raw.ttsTemperature ?? fallback.ttsTemperature);
  const ttsTemperature =
    Number.isFinite(rawTemp) && rawTemp >= 0 && rawTemp <= 2
      ? rawTemp
      : DEFAULT_GATEWAY_SETTINGS.ttsTemperature;
  const rawTimeout = Number(raw.requestTimeoutMs ?? fallback.requestTimeoutMs);
  const requestTimeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 5000
      ? Math.round(rawTimeout)
      : DEFAULT_GATEWAY_SETTINGS.requestTimeoutMs;

  return {
    baseUrl,
    defaultTextModel,
    defaultImageModel,
    defaultReasoning,
    defaultTtsModel,
    ttsTemperature,
    requestTimeoutMs,
  };
}

function sleepWithSignal(delayMs, signal) {
  if (!Number.isFinite(delayMs) || delayMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createLinkedSignal(externalSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const onAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }

  const timer =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new Error(`Request timeout sau ${timeoutMs}ms`));
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onAbort);
      }
    },
  };
}

function extractInlineAudioData(payload) {
  const candidatesContainer = Array.isArray(payload) ? payload[0] : payload;
  const candidates = candidatesContainer?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }

  for (const candidate of candidates) {
    const parts = candidate?.content?.parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      const inlineData = part?.inlineData || part?.inline_data;
      if (inlineData && typeof inlineData.data === 'string' && inlineData.data.trim()) {
        return {
          mimeType: String(inlineData.mimeType || inlineData.mime_type || 'audio/wav'),
          audioBase64: inlineData.data.trim(),
          modelVersion: candidatesContainer?.modelVersion || null,
        };
      }
    }
  }

  return null;
}

function isNonRetryableGatewayError(data, message = '') {
  if (data?.error?.retryable === false || data?.retryable === false) {
    return true;
  }
  const text = String(message || '').trim();
  if (!text) return false;
  return /model isn['’]t available|model is not available|model unavailable|service is unavailable|service unavailable|quota exceeded|daily limit|insufficient_quota|please wait a minute/i.test(
    text,
  );
}

function mapHttpStatusToErrorCode(status) {
  if (status === 400) return 'GATEWAY_BAD_REQUEST';
  if (status === 409) return 'GATEWAY_CONFLICT';
  if (status === 502) return 'GATEWAY_ADAPTER_ERROR';
  if (status === 503) return 'GATEWAY_UNAVAILABLE';
  return 'GATEWAY_HTTP_ERROR';
}

class WebGatewayService {
  /**
   * Quản lý cấu hình và gọi HTTP API tới codex-chatgpt-web Gateway.
   */
  constructor(userDataPath, { fetchImpl = globalThis.fetch } = {}) {
    if (!userDataPath) {
      throw new Error('WebGatewayService cần userDataPath.');
    }
    if (typeof fetchImpl !== 'function') {
      throw new Error('WebGatewayService cần hàm fetch khả dụng.');
    }

    this.settingsPath = path.join(userDataPath, 'web-gateway-settings.json');
    this.fetchImpl = fetchImpl;
    // Tắt headersTimeout/bodyTimeout mặc định 300s của Undici để requestTimeoutMs toàn quyền kiểm soát.
    this.dispatcher =
      fetchImpl === globalThis.fetch && UndiciAgent
        ? new UndiciAgent({ headersTimeout: 0, bodyTimeout: 0 })
        : null;
    const saved = readJsonSafe(this.settingsPath, {});
    const migratedSaved =
      saved && (saved.requestTimeoutMs === 180000 || saved.requestTimeoutMs === 600000)
        ? { ...saved, requestTimeoutMs: DEFAULT_GATEWAY_SETTINGS.requestTimeoutMs }
        : saved;
    this.settings = normalizeSettings(migratedSaved, DEFAULT_GATEWAY_SETTINGS);
  }

  getSettings() {
    return { ...this.settings };
  }

  saveSettings(newSettings = {}) {
    this.settings = normalizeSettings(newSettings, this.settings);
    writeAtomicJson(this.settingsPath, this.settings);
    return this.getSettings();
  }

  async requestJson(
    endpointPath,
    {
      method = 'GET',
      body = undefined,
      headers = undefined,
      baseUrl = undefined,
      signal = undefined,
      timeoutMs = undefined,
    } = {},
  ) {
    const resolvedBaseUrl = baseUrl
      ? normalizeGatewayBaseUrl(baseUrl)
      : this.settings.baseUrl;
    const effectiveTimeoutMs =
      Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
        ? Number(timeoutMs)
        : this.settings.requestTimeoutMs;
    const url = `${resolvedBaseUrl}${endpointPath}`;
    const linked = createLinkedSignal(signal, effectiveTimeoutMs);
    const mergedHeaders = {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers && typeof headers === 'object' ? headers : {}),
    };

    try {
      const response = await this.fetchImpl(url, {
        method,
        headers:
          Object.keys(mergedHeaders).length > 0 ? mergedHeaders : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: linked.signal,
        ...(this.dispatcher ? { dispatcher: this.dispatcher } : {}),
      });

      const rawText = await response.text();
      let data = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = { rawText };
        }
      }

      if (!response.ok) {
        const message =
          data?.error?.message ||
          data?.message ||
          `Gateway trả về HTTP ${response.status} khi gọi ${endpointPath}`;
        throw new WebGatewayError(message, {
          code: mapHttpStatusToErrorCode(response.status),
          statusCode: response.status,
          details: data,
          retryable:
            !isNonRetryableGatewayError(data, message) &&
            (response.status === 502 || response.status === 503),
        });
      }

      return data;
    } catch (error) {
      if (error instanceof WebGatewayError) {
        throw error;
      }

      if (linked.didTimeout()) {
        throw new WebGatewayError(
          `Quá thời gian chờ phản hồi từ Web Gateway (${effectiveTimeoutMs}ms) tại ${endpointPath}.`,
          {
            code: 'GATEWAY_TIMEOUT',
            retryable: true,
            cause: error,
          },
        );
      }

      if (signal?.aborted || error?.name === 'AbortError') {
        throw new WebGatewayError('Yêu cầu tới Web Gateway đã bị hủy.', {
          code: 'GATEWAY_ABORTED',
          retryable: false,
          cause: error,
        });
      }

      throw new WebGatewayError(
        `Không thể kết nối tới Web Gateway (${resolvedBaseUrl}): ${error?.message || 'Unknown error'}`,
        {
          code: 'GATEWAY_UNREACHABLE',
          retryable: true,
          cause: error,
        },
      );
    } finally {
      linked.cleanup();
    }
  }

  async checkHealth({ baseUrl, signal, timeoutMs = 5000 } = {}) {
    const resolvedBaseUrl = baseUrl
      ? normalizeGatewayBaseUrl(baseUrl)
      : this.settings.baseUrl;
    const data = await this.requestJson('/healthz', {
      method: 'GET',
      baseUrl: resolvedBaseUrl,
      signal,
      timeoutMs,
    });

    return {
      ok: data?.status === 'ok',
      baseUrl: resolvedBaseUrl,
      status: String(data?.status || 'unknown'),
      service: data?.service || null,
      version: data?.version || null,
      port: data?.port ?? null,
      acceptingTurns: Boolean(data?.accepting_turns),
      raw: data,
    };
  }

  async listModels({ baseUrl, signal, timeoutMs = 10000 } = {}) {
    const data = await this.requestJson('/v1/models', {
      method: 'GET',
      baseUrl,
      signal,
      timeoutMs,
    });

    const items = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : Array.isArray(data)
          ? data
          : [];

    return items
      .map((item) => {
        const id = String(item?.id || item?.slug || '').trim();
        if (!id) return null;
        const inferredProvider = id.includes('/') ? id.split('/')[0].trim() : null;
        return {
          id,
          displayName: String(
            item?.display_name || item?.displayName || item?.name || id,
          ),
          provider: item?.owned_by || item?.provider || inferredProvider,
          description: item?.description || null,
        };
      })
      .filter(Boolean);
  }

  async requestJsonWithRetry(
    endpointPath,
    {
      method = 'GET',
      body = undefined,
      headers = undefined,
      baseUrl = undefined,
      signal = undefined,
      timeoutMs = undefined,
      maxRetries = 2,
      retryDelayMs = 1500,
    } = {},
  ) {
    const totalAttempts = Math.max(1, Number(maxRetries) + 1);
    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      try {
        return await this.requestJson(endpointPath, {
          method,
          body,
          headers,
          baseUrl,
          signal,
          timeoutMs,
        });
      } catch (error) {
        const shouldRetry =
          attempt < totalAttempts &&
          !signal?.aborted &&
          error instanceof WebGatewayError &&
          error.retryable === true &&
          (error.statusCode === 502 || error.statusCode === 503);
        if (!shouldRetry) {
          throw error;
        }
        try {
          await sleepWithSignal(retryDelayMs * attempt, signal);
        } catch (abortErr) {
          throw new WebGatewayError('Yêu cầu tới Web Gateway đã bị hủy.', {
            code: 'GATEWAY_ABORTED',
            retryable: false,
            cause: abortErr,
          });
        }
      }
    }
  }

  async runV2Response({
    model,
    prompt,
    reasoning,
    conversationKey,
    conversationId,
    conversationUrl,
    images,
    baseUrl,
    signal,
    timeoutMs,
    maxRetries = 2,
    retryDelayMs = 1500,
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      throw new WebGatewayError('Prompt gửi tới /v2/responses không được để trống.', {
        code: 'INVALID_GATEWAY_INPUT',
      });
    }

    const resolvedModel =
      String(model || '').trim() || this.settings.defaultTextModel;
    const payload = {
      model: resolvedModel,
      prompt: cleanPrompt,
      stream: false,
    };

    const resolvedReasoning = normalizeReasoningLevel(
      reasoning,
      this.settings.defaultReasoning,
    );
    if (resolvedReasoning) {
      payload.reasoning = resolvedReasoning;
    }
    if (conversationKey) {
      payload.conversation_key = String(conversationKey).trim();
    }
    if (conversationId) {
      payload.conversation_id = String(conversationId).trim();
    }
    const cleanConversationUrl = String(conversationUrl || '').trim();
    if (cleanConversationUrl) {
      payload.conversation_url = cleanConversationUrl;
    }
    if (Array.isArray(images) && images.length > 0) {
      const normalizedImages = images
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object') {
            return String(item.dataUrl || item.image_url || '').trim();
          }
          return '';
        })
        .filter(Boolean)
        .slice(0, 3);
      if (normalizedImages.length > 0) {
        payload.images = normalizedImages;
      }
    }

    const data = await this.requestJsonWithRetry('/v2/responses', {
      method: 'POST',
      body: payload,
      baseUrl,
      signal,
      timeoutMs,
      maxRetries,
      retryDelayMs,
    });

    const outputText = String(data?.output_text ?? '');
    if (!outputText.trim()) {
      throw new WebGatewayError(
        'Gateway /v2/responses trả về output_text rỗng.',
        {
          code: 'EMPTY_GATEWAY_RESPONSE',
          details: data,
          retryable: true,
        },
      );
    }

    return {
      id: data?.id || null,
      model: data?.model || resolvedModel,
      provider: data?.provider || null,
      conversationKey: data?.conversation_key || conversationKey || null,
      conversationId: data?.conversation_id || conversationId || null,
      conversationUrl:
        (typeof data?.conversation_url === 'string' && data.conversation_url.trim()) ||
        cleanConversationUrl ||
        null,
      outputText,
      raw: data,
    };
  }

  async generateSpeech({
    model,
    text,
    temperature,
    speakers,
    baseUrl,
    signal,
    timeoutMs,
    maxRetries = 2,
    retryDelayMs = 1500,
  }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      throw new WebGatewayError('Nội dung prompt TTS không được để trống.', {
        code: 'INVALID_GATEWAY_INPUT',
      });
    }

    if (!Array.isArray(speakers) || speakers.length === 0) {
      throw new WebGatewayError('Cấu hình speakers cho TTS không hợp lệ.', {
        code: 'INVALID_GATEWAY_INPUT',
      });
    }

    const resolvedModel =
      String(model || '').trim() || this.settings.defaultTtsModel;
    const rawTemp = Number(
      temperature !== undefined ? temperature : this.settings.ttsTemperature,
    );
    const resolvedTemperature =
      Number.isFinite(rawTemp) && rawTemp >= 0 && rawTemp <= 2
        ? rawTemp
        : this.settings.ttsTemperature;

    const speakerVoiceConfigs = speakers.map((item) => {
      const speakerName = String(item?.speaker || '').trim();
      const voiceName = String(item?.voice || '').trim();
      if (!speakerName || !voiceName) {
        throw new WebGatewayError(
          'Mỗi speaker TTS phải có cả tên speaker và tên voice.',
          { code: 'INVALID_GATEWAY_INPUT' },
        );
      }
      return {
        speaker: speakerName,
        voice_config: {
          prebuilt_voice_config: {
            voice_name: voiceName,
          },
        },
      };
    });

    const payload = {
      contents: [
        {
          role: 'user',
          parts: [{ text: cleanText }],
        },
      ],
      generationConfig: {
        responseModalities: ['audio'],
        temperature: resolvedTemperature,
        speech_config: {
          multi_speaker_voice_config: {
            speaker_voice_configs: speakerVoiceConfigs,
          },
        },
      },
    };

    const encodedModel = encodeURIComponent(resolvedModel);
    const data = await this.requestJsonWithRetry(
      `/v1beta/models/${encodedModel}:streamGenerateContent`,
      {
        method: 'POST',
        body: payload,
        baseUrl,
        signal,
        timeoutMs,
        maxRetries,
        retryDelayMs,
      },
    );

    const audio = extractInlineAudioData(data);
    if (!audio) {
      throw new WebGatewayError(
        'Gateway TTS không trả về inlineData audio hợp lệ.',
        {
          code: 'EMPTY_GATEWAY_AUDIO',
          details: data,
          retryable: true,
        },
      );
    }

    return {
      ...audio,
      model: resolvedModel,
      raw: data,
    };
  }

  async generateImage({
    model,
    prompt,
    aspectRatio,
    outputFormat = 'png',
    referenceImages = [],
    conversationKey,
    conversationId,
    conversationUrl,
    baseUrl,
    signal,
    timeoutMs,
    maxRetries = 1,
    retryDelayMs = 1500,
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      throw new WebGatewayError('Nội dung prompt tạo ảnh không được để trống.', {
        code: 'INVALID_GATEWAY_INPUT',
      });
    }

    const resolvedModel =
      String(model || '').trim() || this.settings.defaultImageModel;
    if (!resolvedModel) {
      throw new WebGatewayError(
        'Chưa chọn model Gemini (gemini/*) cho tác vụ tạo ảnh.',
        { code: 'INVALID_GATEWAY_INPUT' },
      );
    }

    const rawFormat = String(outputFormat || 'png').trim().toLowerCase();
    const normalizedFormat =
      rawFormat === 'jpg'
        ? 'jpeg'
        : rawFormat === 'jpeg' || rawFormat === 'webp' || rawFormat === 'png'
          ? rawFormat
          : '';
    if (!normalizedFormat) {
      throw new WebGatewayError(
        `Định dạng ảnh không hỗ trợ: "${rawFormat}". Chỉ hỗ trợ png, jpeg, webp.`,
        { code: 'INVALID_GATEWAY_INPUT' },
      );
    }

    const cleanRatio = String(aspectRatio || '').trim();
    const mappedSize =
      cleanRatio && cleanRatio !== 'auto'
        ? IMAGE_ASPECT_RATIO_TO_SIZE[cleanRatio] || null
        : null;
    if (cleanRatio && cleanRatio !== 'auto' && !mappedSize) {
      throw new WebGatewayError(
        `Tỉ lệ ảnh không hỗ trợ: "${cleanRatio}". Chỉ hỗ trợ auto, 1:1, 16:9, 9:16, 4:3, 3:4.`,
        { code: 'INVALID_GATEWAY_INPUT' },
      );
    }

    const normalizedRefs = Array.isArray(referenceImages)
      ? referenceImages
          .map((item) => {
            if (typeof item === 'string') return item.trim();
            if (item && typeof item === 'object') {
              return String(item.image_url || item.dataUrl || '').trim();
            }
            return '';
          })
          .filter(Boolean)
      : [];

    const hasRefs = normalizedRefs.length > 0;
    const cleanConversationId = String(conversationId || '').trim();
    const cleanConversationUrl = String(conversationUrl || '').trim();
    const endpointPath = hasRefs ? '/v1/images/edits' : '/v1/images/generations';
    const payload = {
      model: resolvedModel,
      prompt: cleanPrompt,
      output_format: normalizedFormat,
      ...(mappedSize ? { size: mappedSize } : {}),
      ...(cleanConversationId ? { conversation_id: cleanConversationId } : {}),
      ...(cleanConversationUrl ? { conversation_url: cleanConversationUrl } : {}),
      ...(hasRefs
        ? { images: normalizedRefs.map((imageUrl) => ({ image_url: imageUrl })) }
        : {}),
    };

    const cleanConversationKey = String(conversationKey || '').trim();
    const headers = cleanConversationKey
      ? {
          'x-codex-turn-metadata': JSON.stringify({
            thread_id: cleanConversationKey,
          }),
        }
      : undefined;

    const data = await this.requestJsonWithRetry(endpointPath, {
      method: 'POST',
      body: payload,
      headers,
      baseUrl,
      signal,
      timeoutMs,
      maxRetries,
      retryDelayMs,
    });

    const first = Array.isArray(data?.data) ? data.data[0] : null;
    const imageBase64 =
      typeof first?.b64_json === 'string' ? first.b64_json.trim() : '';
    if (!imageBase64) {
      throw new WebGatewayError(
        `Gateway ${endpointPath} không trả về dữ liệu ảnh b64_json hợp lệ.`,
        {
          code: 'EMPTY_GATEWAY_IMAGE',
          details: data,
          retryable: true,
        },
      );
    }

    const resolvedMimeType =
      IMAGE_OUTPUT_FORMAT_TO_MIME[normalizedFormat] || 'image/png';
    return {
      imageBase64,
      mimeType: resolvedMimeType,
      outputFormat: normalizedFormat,
      revisedPrompt:
        typeof first?.revised_prompt === 'string' && first.revised_prompt.trim()
          ? first.revised_prompt.trim()
          : cleanPrompt,
      model: resolvedModel,
      mode: hasRefs ? 'edit' : 'generate',
      aspectRatio: mappedSize ? cleanRatio : 'auto',
      conversationId:
        (typeof data?.conversation_id === 'string' && data.conversation_id.trim()) ||
        cleanConversationId ||
        null,
      conversationUrl:
        (typeof data?.conversation_url === 'string' &&
          data.conversation_url.trim()) ||
        cleanConversationUrl ||
        null,
      raw: data,
    };
  }
}

module.exports = {
  DEFAULT_GATEWAY_SETTINGS,
  IMAGE_ASPECT_RATIO_TO_SIZE,
  WebGatewayError,
  WebGatewayService,
  normalizeGatewayBaseUrl,
};

