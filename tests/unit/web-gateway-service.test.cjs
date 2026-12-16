'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_GATEWAY_SETTINGS,
  WebGatewayError,
  WebGatewayService,
} = require('../../electron/web-gateway-service.cjs');

async function startMockGatewayServer(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let jsonBody = null;
    if (rawBody) {
      try {
        jsonBody = JSON.parse(rawBody);
      } catch {
        jsonBody = null;
      }
    }

    await handler(req, res, jsonBody);
  });

  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections?.();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('WebGatewayService — Settings persistence, /healthz, /v1/models, /v2/responses & TTS API', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-gateway-test-'));

  await t.test('quản lý cấu hình mặc định và lưu atomic JSON', () => {
    const service = new WebGatewayService(tempDir);
    const initial = service.getSettings();
    assert.strictEqual(initial.baseUrl, DEFAULT_GATEWAY_SETTINGS.baseUrl);
    assert.strictEqual(initial.defaultTextModel, 'ai-studio/gemini-4-hydrogen');
    assert.strictEqual(initial.defaultTtsModel, 'gemini-2.5-pro-preview-tts');
    assert.strictEqual(initial.requestTimeoutMs, 900000);
    assert.ok(service.dispatcher, 'Undici dispatcher phải được khởi tạo khi dùng globalThis.fetch');

    const saved = service.saveSettings({
      baseUrl: 'http://127.0.0.1:17842/',
      defaultReasoning: 'medium',
      ttsTemperature: 1.4,
    });
    assert.strictEqual(saved.baseUrl, 'http://127.0.0.1:17842');
    assert.strictEqual(saved.defaultReasoning, 'medium');
    assert.strictEqual(saved.ttsTemperature, 1.4);

    const reloaded = new WebGatewayService(tempDir);
    assert.strictEqual(reloaded.getSettings().baseUrl, 'http://127.0.0.1:17842');
  });

  await t.test('checkHealth, listModels, runV2Response và generateSpeech giao tiếp đúng contract', async () => {
    const receivedRequests = [];
    const mockServer = await startMockGatewayServer(async (req, res, body) => {
      receivedRequests.push({ method: req.method, url: req.url, body });

      if (req.method === 'GET' && req.url === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            service: 'codex-chatgpt-web',
            version: '6.10.2',
            port: 17841,
            accepting_turns: true,
          }),
        );
        return;
      }

      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: [
              {
                id: 'ai-studio/gemini-4-hydrogen',
                display_name: 'Gemini 4 Hydrogen',
                owned_by: 'ai-studio',
              },
              {
                id: 'm365-copilot/gpt-5.6',
                display_name: 'M365 - GPT 5.6',
                owned_by: 'm365-copilot',
              },
            ],
          }),
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/v2/responses') {
        const key = body.conversation_key || 'conv-key-turn-1';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'resp_v2_123',
            object: 'v2.response',
            model: body.model,
            provider: 'ai-studio',
            conversation_key: key,
            conversation_id: 'prompt-abc-999',
            output_text: `Trả lời cho: ${body.prompt}`,
          }),
        );
        return;
      }

      if (
        req.method === 'POST' &&
        req.url === '/v1beta/models/gemini-2.5-pro-preview-tts:streamGenerateContent'
      ) {
        const wavBase64 = Buffer.from('RIFFmockwavdata').toString('base64');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [
                      {
                        inlineData: {
                          mimeType: 'audio/wav',
                          data: wavBase64,
                        },
                      },
                    ],
                  },
                  finishReason: 'STOP',
                  index: 0,
                },
              ],
              modelVersion: 'gemini-2.5-pro-preview-tts',
            },
          ]),
        );
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: { message: 'Not found' } }));
    });

    try {
      const service = new WebGatewayService(tempDir);
      service.saveSettings({ baseUrl: mockServer.baseUrl });

      const health = await service.checkHealth();
      assert.strictEqual(health.ok, true);
      assert.strictEqual(health.acceptingTurns, true);

      const models = await service.listModels();
      assert.strictEqual(models.length, 2);
      assert.strictEqual(models[0].id, 'ai-studio/gemini-4-hydrogen');

      const turn1 = await service.runV2Response({
        prompt: 'Xin chào',
      });
      assert.strictEqual(turn1.conversationKey, 'conv-key-turn-1');
      assert.strictEqual(turn1.conversationId, 'prompt-abc-999');
      assert.strictEqual(turn1.outputText, 'Trả lời cho: Xin chào');

      const turn2 = await service.runV2Response({
        prompt: 'Tiếp tục nhé',
        conversationKey: turn1.conversationKey,
      });
      assert.strictEqual(turn2.conversationKey, 'conv-key-turn-1');

      const speech = await service.generateSpeech({
        text: 'Speaker 1: Hello\nSpeaker 2: Hi',
        speakers: [
          { speaker: 'Speaker 1', voice: 'Puck' },
          { speaker: 'Speaker 2', voice: 'Zephyr' },
        ],
      });
      assert.strictEqual(speech.mimeType, 'audio/wav');
      assert.strictEqual(
        Buffer.from(speech.audioBase64, 'base64').toString('utf8'),
        'RIFFmockwavdata',
      );

      const v2Turn2Req = receivedRequests.find(
        (r) => r.url === '/v2/responses' && r.body?.prompt === 'Tiếp tục nhé',
      );
      assert.strictEqual(v2Turn2Req.body.stream, false);
      assert.strictEqual(v2Turn2Req.body.model, 'ai-studio/gemini-4-hydrogen');
      assert.strictEqual(v2Turn2Req.body.conversation_key, 'conv-key-turn-1');
    } finally {
      await mockServer.close();
    }
  });

  await t.test('phân loại lỗi HTTP 409, 502 và AbortSignal', async () => {
    const mockServer = await startMockGatewayServer(async (req, res) => {
      if (req.url === '/v2/responses') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Conversation đang bận' } }));
        return;
      }
      if (req.url.includes('streamGenerateContent')) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Adapter failed' } }));
        return;
      }
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Draining' } }));
    });

    try {
      const service = new WebGatewayService(tempDir);
      service.saveSettings({ baseUrl: mockServer.baseUrl });

      await assert.rejects(
        () => service.runV2Response({ prompt: 'Test conflict' }),
        (err) =>
          err instanceof WebGatewayError &&
          err.code === 'GATEWAY_CONFLICT' &&
          err.statusCode === 409,
      );

      const abortController = new AbortController();
      setTimeout(() => abortController.abort(), 30);

      await assert.rejects(
        () =>
          service.generateSpeech({
            text: 'Speaker 1: Hi',
            speakers: [{ speaker: 'Speaker 1', voice: 'Puck' }],
            signal: abortController.signal,
          }),
        (err) => err instanceof WebGatewayError && err.code === 'GATEWAY_ABORTED',
      );
    } finally {
      await mockServer.close();
    }
  });

  await t.test('runV2Response tự retry khi nhận HTTP 502 tạm thời', async () => {
    let attempts = 0;
    const mockServer = await startMockGatewayServer(async (req, res, body) => {
      if (req.url === '/v2/responses') {
        attempts += 1;
        if (attempts < 3) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                message:
                  '[AI Studio Web Error] error Failed to generate content: permission denied. Please try again. close',
              },
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'resp_v2_retry_ok',
            object: 'v2.response',
            model: body.model,
            provider: 'ai-studio',
            conversation_key: 'retry-key',
            conversation_id: null,
            output_text: 'Thành công ở lần thử 3',
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const service = new WebGatewayService(tempDir);
      service.saveSettings({ baseUrl: mockServer.baseUrl });
      const res = await service.runV2Response({
        prompt: 'Test retry 502',
        maxRetries: 2,
        retryDelayMs: 10,
      });
      assert.strictEqual(attempts, 3);
      assert.strictEqual(res.outputText, 'Thành công ở lần thử 3');
      assert.strictEqual(res.conversationId, null);
    } finally {
      await mockServer.close();
    }
  });

  await t.test('generateSpeech tự retry khi nhận HTTP 502 tạm thời', async () => {
    let attempts = 0;
    const wavBase64 = Buffer.from('RIFFretrywav').toString('base64');
    const mockServer = await startMockGatewayServer(async (req, res) => {
      if (req.url.includes(':streamGenerateContent')) {
        attempts += 1;
        if (attempts < 2) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                message:
                  '[AI Studio Web Error] Http response at 400 or 500 level, error: , http status code: 403',
              },
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              candidates: [
                {
                  content: {
                    role: 'model',
                    parts: [{ inlineData: { mimeType: 'audio/wav', data: wavBase64 } }],
                  },
                },
              ],
            },
          ]),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const service = new WebGatewayService(tempDir);
      service.saveSettings({ baseUrl: mockServer.baseUrl });
      const res = await service.generateSpeech({
        text: 'Speaker 1: Retry audio',
        speakers: [{ speaker: 'Speaker 1', voice: 'Puck' }],
        maxRetries: 2,
        retryDelayMs: 10,
      });
      assert.strictEqual(attempts, 2);
      assert.strictEqual(Buffer.from(res.audioBase64, 'base64').toString('utf8'), 'RIFFretrywav');
    } finally {
      await mockServer.close();
    }
  });

  await t.test('runV2Response gửi conversation_url, images (tối đa 3) và trả lại conversationUrl', async () => {
    const receivedBodies = [];
    const mockServer = await startMockGatewayServer(async (req, res, body) => {
      if (req.method === 'POST' && req.url === '/v2/responses') {
        receivedBodies.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'resp-url-1',
            model: body.model,
            conversation_key: body.conversation_key || 'conv-url-key-1',
            conversation_id: 'conv-url-id-1',
            conversation_url:
              body.conversation_url || 'https://aistudio.google.com/prompts/new-conv-1',
            output_text: `Phản hồi cho: ${body.prompt}`,
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const service = new WebGatewayService(tempDir);
      service.saveSettings({ baseUrl: mockServer.baseUrl });

      const turn1 = await service.runV2Response({
        prompt: 'Bắt đầu hội thoại mới',
        images: [
          'data:image/png;base64,AAA',
          { dataUrl: 'data:image/png;base64,BBB' },
          { image_url: 'data:image/png;base64,CCC' },
          'data:image/png;base64,DDD',
        ],
      });
      assert.strictEqual(
        turn1.conversationUrl,
        'https://aistudio.google.com/prompts/new-conv-1',
      );
      assert.strictEqual(receivedBodies[0].conversation_url, undefined);
      assert.deepStrictEqual(receivedBodies[0].images, [
        'data:image/png;base64,AAA',
        'data:image/png;base64,BBB',
        'data:image/png;base64,CCC',
      ]);

      const turn2 = await service.runV2Response({
        prompt: 'Hỏi tiếp',
        conversationUrl: turn1.conversationUrl,
      });
      assert.strictEqual(turn2.conversationUrl, turn1.conversationUrl);
      assert.strictEqual(
        receivedBodies[1].conversation_url,
        'https://aistudio.google.com/prompts/new-conv-1',
      );
    } finally {
      await mockServer.close();
    }
  });

  await t.test('runV2Response trả lỗi ngay không retry khi gặp Model unavailable / retryable=false', async () => {
    let callCount = 0;
    const mockServer = await startMockGatewayServer(async (req, res) => {
      if (req.method === 'POST' && req.url === '/v2/responses') {
        callCount += 1;
        res.writeHead(callCount === 1 ? 503 : 502, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              message:
                "[AI Studio Web Error] error Failed to generate content: Model isn't available right now. Please wait a minute and try again. close",
              retryable: false,
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const service = new WebGatewayService(tempDir);
      service.saveSettings({ baseUrl: mockServer.baseUrl });

      await assert.rejects(
        () =>
          service.runV2Response({
            prompt: 'Test non-retryable model error',
            maxRetries: 2,
            retryDelayMs: 50,
          }),
        (err) =>
          err instanceof WebGatewayError &&
          err.statusCode === 503 &&
          err.retryable === false &&
          err.message.includes("Model isn't available right now"),
      );
      assert.strictEqual(callCount, 1);
    } finally {
      await mockServer.close();
    }
  });

  fs.rmSync(tempDir, { recursive: true, force: true });
});
