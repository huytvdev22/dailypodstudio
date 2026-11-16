'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { WebGatewayService } = require('../../electron/web-gateway-service.cjs');
const {
  SpeechGatewayService,
} = require('../../electron/speech-gateway-service.cjs');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');
const {
  ProjectFileService,
} = require('../../electron/project-file-service.cjs');
const {
  GenerateAudioChunkExecutor,
} = require('../../electron/task-executors/generate-audio-chunk-executor.cjs');
const {
  TASK_ERROR_CATEGORIES,
} = require('../../electron/task-executors/base-task-executor.cjs');

function createMinimalWavBuffer(dataBytesLength = 16000) {
  const byteRate = 48000;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataBytesLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataBytesLength, 40);
  return Buffer.concat([header, Buffer.alloc(dataBytesLength)]);
}

async function startMockTtsServer({ delayMs = 0 } = {}) {
  const requests = [];
  const wavBase64 = createMinimalWavBuffer(24000).toString('base64');

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const body = chunks.length
      ? JSON.parse(Buffer.concat(chunks).toString('utf8'))
      : {};
    requests.push({ url: req.url, body });

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    if (res.writableEnded || res.destroyed) return;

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
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections?.();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('SpeechGatewayService & GenerateAudioChunkExecutor via Gateway TTS API', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-speech-gateway-'));
  const projectDirectory = path.join(tempDir, 'project-audio');
  fs.mkdirSync(projectDirectory, { recursive: true });

  const projectContext = {
    projectId: 'proj-audio-001',
    projectDirectory,
  };

  const mockProjectManager = {
    getActiveProject: () => ({
      id: projectContext.projectId,
      name: 'Audio Test Project',
      projectDirectory,
      paths: {},
    }),
  };

  const profile = {
    InputValue1: 'Minh',
    Voice1: 'Puck',
    InputValue2: 'Lan',
    Voice2: 'Zephyr',
    scene: 'Studio podcast ấm cúng',
    sampleContext: 'Giọng tự nhiên, tốc độ vừa phải',
    audioProfile1: 'Host nam trầm ấm',
    directorNote1: 'Pace: Steady',
  };

  const mockServer = await startMockTtsServer();
  const gatewayService = new WebGatewayService(tempDir);
  gatewayService.saveSettings({ baseUrl: mockServer.baseUrl });

  const guard = new AutomationExecutionGuard();
  const speechService = new SpeechGatewayService({
    webGatewayService: gatewayService,
    userDataPath: tempDir,
    projectManager: mockProjectManager,
    projectFileService: new ProjectFileService(mockProjectManager),
    executionGuard: guard,
  });

  try {
    await t.test('GenerateAudioChunkExecutor sinh file WAV, cập nhật manifest và version khi chạy lại', async () => {
      const executor = new GenerateAudioChunkExecutor({ speechService });

      const firstRun = await executor.execute({
        executionId: 'audio-exec-1',
        projectContext,
        input: {
          chunk: {
            sequence: 1,
            speaker: 'Minh & Lan',
            content: 'Minh: Xin chào mọi người!\nLan: Chào mừng trở lại!',
          },
          profile,
        },
      });

      assert.strictEqual(firstRun.output.segmentId, 1);
      assert.strictEqual(firstRun.output.asset.kind, 'audio/wav');
      assert.strictEqual(firstRun.output.asset.fileName, 'audio1.wav');
      assert.strictEqual(firstRun.output.asset.version, 0);
      assert.ok(fs.existsSync(firstRun.output.asset.path));
      assert.strictEqual(firstRun.output.asset.duration, 0.5);
      assert.strictEqual(guard.isBusy(), false);

      // Kiểm tra payload gửi tới Gateway
      const sentReq = mockServer.requests[0];
      assert.strictEqual(
        sentReq.url,
        '/v1beta/models/gemini-2.5-pro-preview-tts:streamGenerateContent',
      );
      const sentText = sentReq.body.contents[0].parts[0].text;
      assert.ok(sentText.includes('# Audio Profile'));
      assert.ok(sentText.includes('For Speaker 1: Host nam trầm ấm'));
      assert.ok(sentText.includes('## Scene:\nStudio podcast ấm cúng'));
      assert.ok(sentText.includes('Speaker 1: Xin chào mọi người!'));
      assert.ok(sentText.includes('Speaker 2: Chào mừng trở lại!'));

      const speakerConfigs =
        sentReq.body.generationConfig.speech_config.multi_speaker_voice_config
          .speaker_voice_configs;
      assert.deepStrictEqual(speakerConfigs, [
        { speaker: 'Speaker 1', voice_config: { prebuilt_voice_config: { voice_name: 'Puck' } } },
        { speaker: 'Speaker 2', voice_config: { prebuilt_voice_config: { voice_name: 'Zephyr' } } },
      ]);

      // Chạy lại chunk 1 phải tạo version 1 (audio1_1.wav), không ghi đè file cũ
      const secondRun = await executor.execute({
        executionId: 'audio-exec-2',
        projectContext,
        input: {
          chunk: {
            sequence: 1,
            speaker: 'Minh & Lan',
            content: 'Minh: Bản thu thứ hai!\nLan: Nghe rõ hơn rồi!',
          },
          profile,
        },
      });
      assert.strictEqual(secondRun.output.asset.fileName, 'audio1_1.wav');
      assert.strictEqual(secondRun.output.asset.version, 1);
      assert.ok(fs.existsSync(firstRun.output.asset.path));
      assert.ok(fs.existsSync(secondRun.output.asset.path));

      const episodes = speechService.getEpisodesList();
      assert.strictEqual(episodes.length, 1);
      assert.strictEqual(episodes[0].results[0].chunkFileName, 'audio1_1.wav');
    });

    await t.test('runBatchAutomation xử lý toàn bộ hàng đợi và phát sự kiện all-completed', async () => {
      const progressEvents = [];
      await speechService.runBatchAutomation(
        {
          chunks: [
            { sequence: 1, speaker: 'Minh & Lan', content: 'Minh: Một\nLan: Hai' },
            { sequence: 2, speaker: 'Minh & Lan', content: 'Minh: Ba\nLan: Bốn' },
          ],
          profile,
          concurrency: 1,
        },
        (evt) => progressEvents.push(evt),
      );

      const idle = await speechService.waitForIdle(5000);
      assert.strictEqual(idle, true);
      assert.strictEqual(guard.isBusy(), false);
      assert.ok(progressEvents.some((e) => e.status === 'all-completed'));

      const statuses = speechService.getAllChunkStatuses();
      assert.strictEqual(statuses[1].status, 'completed');
      assert.strictEqual(statuses[2].status, 'completed');
    });

    await t.test('GenerateAudioChunkExecutor hủy an toàn khi nhận AbortSignal', async () => {
      const slowServer = await startMockTtsServer({ delayMs: 400 });
      const slowGateway = new WebGatewayService(tempDir);
      slowGateway.saveSettings({ baseUrl: slowServer.baseUrl });
      const slowSpeech = new SpeechGatewayService({
        webGatewayService: slowGateway,
        userDataPath: tempDir,
        projectManager: mockProjectManager,
        projectFileService: new ProjectFileService(mockProjectManager),
      });
      const executor = new GenerateAudioChunkExecutor({ speechService: slowSpeech });
      const abortController = new AbortController();
      setTimeout(() => abortController.abort(), 40);

      try {
        await assert.rejects(
          () =>
            executor.execute({
              executionId: 'audio-cancel-1',
              projectContext,
              signal: abortController.signal,
              input: {
                chunk: {
                  sequence: 3,
                  speaker: 'Minh & Lan',
                  content: 'Minh: Chờ hủy\nLan: Đang hủy',
                },
                profile,
              },
            }),
          (err) => err.category === TASK_ERROR_CATEGORIES.CANCELLATION,
        );
      } finally {
        await slowServer.close();
      }
    });
  } finally {
    await mockServer.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
