'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  WebGatewayError,
  WebGatewayService,
} = require('../../electron/web-gateway-service.cjs');
const { ProjectManager } = require('../../electron/project-manager.cjs');
const { ProjectFileService } = require('../../electron/project-file-service.cjs');
const {
  ImageGatewayService,
  readImageDimensionsFromBuffer,
} = require('../../electron/image-gateway-service.cjs');
const {
  GenerateImageExecutor,
  TASK_TYPES,
  TaskExecutionError,
} = require('../../electron/task-executors/index.cjs');

// Ảnh PNG 1x1 hợp lệ
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function createPngBufferWithDimensions(width, height) {
  const buf = Buffer.from(PNG_1X1_BASE64, 'base64');
  // Patch IHDR width/height bytes cho test parse kích thước
  const copy = Buffer.from(buf);
  copy.writeUInt32BE(width, 16);
  copy.writeUInt32BE(height, 20);
  return copy;
}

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

test('WebGatewayService & ImageGatewayService & GenerateImageExecutor — Generate/Edit, Versioning & Fallback', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-image-gw-test-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const userDataPath = path.join(tempRoot, 'userData');
  const projectsDir = path.join(tempRoot, 'projects');
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  const projectManager = new ProjectManager(userDataPath);
  const project = projectManager.createProject({
    name: 'Image Test Project',
    parentDirectory: projectsDir,
  });
  const projectFileService = new ProjectFileService(projectManager);
  const projectContext = projectManager.resolveProjectContext(project.id);

  await t.test('lưu defaultImageModel bền vững trong web-gateway-settings.json', () => {
    const gateway = new WebGatewayService(userDataPath);
    assert.strictEqual(gateway.getSettings().defaultImageModel, '');
    const saved = gateway.saveSettings({
      defaultImageModel: 'gemini/gemini-3-pro',
    });
    assert.strictEqual(saved.defaultImageModel, 'gemini/gemini-3-pro');
    const reloaded = new WebGatewayService(userDataPath);
    assert.strictEqual(reloaded.getSettings().defaultImageModel, 'gemini/gemini-3-pro');
  });

  await t.test('tạo mới (/generations), chỉnh sửa (/edits), ánh xạ tỉ lệ và header thread_id', async () => {
    const requests = [];
    const customPng = createPngBufferWithDimensions(1376, 768);
    const server = await startMockGatewayServer(async (req, res, body) => {
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });

      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            models: [
              { slug: 'ai-studio/gemini-4-hydrogen', display_name: 'Gemini 4 Hydrogen' },
              { slug: 'gemini/gemini-3-pro', display_name: 'Gemini Web 3 Pro' },
            ],
          }),
        );
        return;
      }

      if (
        req.method === 'POST' &&
        (req.url === '/v1/images/generations' || req.url === '/v1/images/edits')
      ) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            created: 1700000000,
            conversation_id: body.conversation_id || 'gemconv123456',
            conversation_url:
              body.conversation_url || 'https://gemini.google.com/app/gemconv123456',
            data: [
              {
                b64_json: customPng.toString('base64'),
                revised_prompt: `Revised: ${body.prompt}`,
              },
            ],
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    try {
      const gateway = new WebGatewayService(userDataPath);
      gateway.saveSettings({ baseUrl: server.baseUrl, defaultImageModel: '' });

      const imageService = new ImageGatewayService({
        webGatewayService: gateway,
        projectManager,
        projectFileService,
      });

      // 1. Generate lần đầu -> auto fallback model gemini/gemini-3-pro
      const gen1 = await imageService.generateImage({
        prompt: 'Tranh thủy mặc núi non buổi sớm',
        aspectRatio: '16:9',
        outputFormat: 'png',
        relativePath: 'images/cover.png',
        conflictMode: 'versioned',
        conversationKey: 'img-session-1',
        projectContext,
      });

      assert.strictEqual(gen1.mode, 'generate');
      assert.strictEqual(gen1.model, 'gemini/gemini-3-pro');
      assert.strictEqual(gen1.relativePath, 'images/cover.png');
      assert.strictEqual(gen1.version, 1);
      assert.strictEqual(gen1.width, 1376);
      assert.strictEqual(gen1.height, 768);
      assert.strictEqual(gen1.conversationId, 'gemconv123456');
      assert.strictEqual(
        gen1.conversationUrl,
        'https://gemini.google.com/app/gemconv123456',
      );
      assert.strictEqual(fs.existsSync(gen1.path), true);

      const genReq = requests.find((r) => r.url === '/v1/images/generations');
      assert.ok(genReq);
      assert.strictEqual(genReq.body.size, '1376x768');
      assert.strictEqual(genReq.body.output_format, 'png');
      assert.strictEqual(
        genReq.headers['x-codex-turn-metadata'],
        JSON.stringify({ thread_id: 'img-session-1' }),
      );

      // 1b. Truyền conversationUrl & conversationId tường minh vào generateImage
      const followUp = await imageService.generateImage({
        prompt: 'Đổi tông màu vàng ấm hơn',
        model: 'gemini/gemini-3-pro',
        conversationId: 'gemconv_custom_99',
        conversationUrl: 'https://gemini.google.com/app/gemconv_custom_99',
        relativePath: 'images/follow_up.png',
        conflictMode: 'overwrite',
        projectContext,
      });
      assert.strictEqual(followUp.conversationId, 'gemconv_custom_99');
      assert.strictEqual(
        followUp.conversationUrl,
        'https://gemini.google.com/app/gemconv_custom_99',
      );
      const followUpReq = requests[requests.length - 1];
      assert.strictEqual(followUpReq.body.conversation_id, 'gemconv_custom_99');
      assert.strictEqual(
        followUpReq.body.conversation_url,
        'https://gemini.google.com/app/gemconv_custom_99',
      );

      // 2. Tạo trùng đường dẫn ở chế độ versioned -> tự đánh _v2
      const gen2 = await imageService.generateImage({
        prompt: 'Ảnh phiên bản 2',
        aspectRatio: 'auto',
        relativePath: 'images/cover.png',
        conflictMode: 'versioned',
        projectContext,
      });
      assert.strictEqual(gen2.relativePath, 'images/cover_v2.png');
      assert.strictEqual(gen2.version, 2);
      const latestGenReq = requests[requests.length - 1];
      assert.strictEqual(latestGenReq.body.size, undefined);
      assert.strictEqual(latestGenReq.headers['x-codex-turn-metadata'], undefined);

      // 3. Chế độ skip không gọi HTTP nếu file đã tồn tại
      const reqCountBeforeSkip = requests.length;
      const skipped = await imageService.generateImage({
        prompt: 'Sẽ bị skip',
        relativePath: 'images/cover.png',
        conflictMode: 'skip',
        projectContext,
      });
      assert.strictEqual(requests.length, reqCountBeforeSkip);
      assert.strictEqual(skipped.skipped, true);
      assert.strictEqual(skipped.written, false);
      assert.strictEqual(skipped.relativePath, 'images/cover.png');

      // 4. Có referenceImages -> tự gọi POST /v1/images/edits (gộp + khử trùng)
      const edited = await imageService.generateImage({
        prompt: 'Thêm đàn chim trên bầu trời',
        referenceImages: ['images/cover.png', './images/cover.png', 'images/cover_v2.png'],
        relativePath: 'images/cover_edited.webp',
        outputFormat: 'webp',
        conflictMode: 'overwrite',
        projectContext,
      });
      assert.strictEqual(edited.mode, 'edit');
      assert.strictEqual(edited.relativePath, 'images/cover_edited.webp');
      assert.deepStrictEqual(edited.referenceImages, [
        'images/cover.png',
        'images/cover_v2.png',
      ]);

      const editReq = requests.find((r) => r.url === '/v1/images/edits');
      assert.ok(editReq);
      assert.strictEqual(editReq.body.images.length, 2);
      assert.ok(editReq.body.images[0].image_url.startsWith('data:image/png;base64,'));

      // 4b. Cho phép đọc ảnh tham chiếu theo đường dẫn tuyệt đối ngoài thư mục dự án
      const externalDir = path.join(tempRoot, 'external-refs');
      fs.mkdirSync(externalDir, { recursive: true });
      const externalImgPath = path.join(externalDir, 'a.png');
      fs.writeFileSync(externalImgPath, Buffer.from(PNG_1X1_BASE64, 'base64'));

      const editedExternal = await imageService.generateImage({
        prompt: 'Chỉnh sửa ảnh từ đường dẫn tuyệt đối ngoài dự án',
        referenceImages: [externalImgPath],
        relativePath: 'images/cover_external_ref.png',
        conflictMode: 'overwrite',
        projectContext,
      });
      assert.strictEqual(editedExternal.mode, 'edit');
      assert.deepStrictEqual(editedExternal.referenceImages, [externalImgPath]);
      const latestEditReq = requests[requests.length - 1];
      assert.strictEqual(latestEditReq.url, '/v1/images/edits');
      assert.strictEqual(latestEditReq.body.images.length, 1);
      assert.ok(
        latestEditReq.body.images[0].image_url.startsWith('data:image/png;base64,'),
      );

      // 4c. Đường dẫn GHI đầu ra vẫn bị giữ trong sandbox dự án
      await assert.rejects(
        () =>
          imageService.generateImage({
            prompt: 'Không được ghi ra ngoài dự án',
            relativePath: '../outside.png',
            projectContext,
          }),
        /Đường dẫn nằm ngoài thư mục dự án/,
      );

      // 5. Từ chối model không phải gemini/*
      await assert.rejects(
        () =>
          imageService.generateImage({
            prompt: 'Sai provider',
            model: 'ai-studio/gemini-4-hydrogen',
            projectContext,
          }),
        (err) => err.code === 'IMAGE_MODEL_UNAVAILABLE',
      );
    } finally {
      await server.close();
    }
  });

  await t.test('GenerateImageExecutor validate prompt & hủy bằng AbortSignal', async () => {
    const server = await startMockGatewayServer(async (req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gemini/gemini-3-pro', owned_by: 'gemini' }] }));
        return;
      }
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ b64_json: PNG_1X1_BASE64 }] }));
        }
      }, 2500);
    });

    try {
      const gateway = new WebGatewayService(userDataPath);
      gateway.saveSettings({ baseUrl: server.baseUrl, defaultImageModel: 'gemini/gemini-3-pro' });
      const imageService = new ImageGatewayService({
        webGatewayService: gateway,
        projectManager,
        projectFileService,
      });
      const executor = new GenerateImageExecutor({ imageService });
      assert.strictEqual(executor.taskType, TASK_TYPES.IMAGE_GENERATE);

      await assert.rejects(
        () =>
          executor.run({
            executionId: 'exec-img-empty',
            projectContext,
            input: { prompt: '   ' },
          }),
        (err) => err instanceof TaskExecutionError && err.code === 'INVALID_IMAGE_PROMPT',
      );

      const abortController = new AbortController();
      setTimeout(() => abortController.abort(), 40);
      await assert.rejects(
        () =>
          executor.run({
            executionId: 'exec-img-abort',
            projectContext,
            input: { prompt: 'Chờ bị hủy' },
            signal: abortController.signal,
          }),
        (err) => err instanceof WebGatewayError && err.code === 'GATEWAY_ABORTED',
      );
    } finally {
      await server.close();
    }
  });

  await t.test('readImageDimensionsFromBuffer đọc đúng header PNG', () => {
    const dims = readImageDimensionsFromBuffer(createPngBufferWithDimensions(1024, 768));
    assert.deepStrictEqual(dims, { width: 1024, height: 768 });
  });
});
