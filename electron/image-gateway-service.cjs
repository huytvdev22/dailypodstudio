'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MAX_REFERENCE_IMAGES = 8;
const OUTPUT_EXT_BY_FORMAT = Object.freeze({
  png: '.png',
  jpeg: '.jpg',
  webp: '.webp',
});
const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});
const VALID_CONFLICT_MODES = new Set(['versioned', 'overwrite', 'skip']);

function isGeminiModelId(modelId) {
  return String(modelId || '')
    .trim()
    .toLowerCase()
    .startsWith('gemini/');
}

function readImageDimensionsFromBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { width: null, height: null };
  }

  // PNG: 8-byte signature + IHDR chunk (width at 16, height at 20)
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 30 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunkHeader = buffer.toString('ascii', 12, 16);
    if (chunkHeader === 'VP8 ' && buffer.length >= 30) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunkHeader === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }
    if (chunkHeader === 'VP8X' && buffer.length >= 30) {
      const w = 1 + buffer[24] + (buffer[25] << 8) + (buffer[26] << 16);
      const h = 1 + buffer[27] + (buffer[28] << 8) + (buffer[29] << 16);
      return { width: w, height: h };
    }
  }

  // JPEG: SOI (0xFFD8) -> SOFn marker
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) {
        break;
      }
      const segmentLen = buffer.readUInt16BE(offset + 2);
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 9 <= buffer.length) {
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      if (segmentLen < 2) break;
      offset += 2 + segmentLen;
    }
  }

  return { width: null, height: null };
}

function normalizeRelativeTargetPath(rawRelativePath, outputFormat = 'png') {
  const targetExt = OUTPUT_EXT_BY_FORMAT[outputFormat] || '.png';
  const cleaned = String(rawRelativePath || '')
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\/+/, '');
  const fallbackName = `images/image_${Date.now()}${targetExt}`;
  const candidate = cleaned || fallbackName;
  const parsed = path.posix.parse(candidate);
  const currentExt = parsed.ext.toLowerCase();
  const hasKnownImageExt = Object.prototype.hasOwnProperty.call(
    MIME_BY_EXT,
    currentExt,
  );
  const finalExt = hasKnownImageExt ? targetExt : targetExt;
  const basePath = hasKnownImageExt
    ? path.posix.join(parsed.dir, parsed.name)
    : candidate.replace(/\/+$/, '') || `images/image_${Date.now()}`;
  return `${basePath}${finalExt}`;
}

function writeBinaryAtomic(targetPath, buffer) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tempPath, buffer);
    fs.renameSync(tempPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // Bỏ qua lỗi dọn file tạm
    }
    throw err;
  }
}

class ImageGatewayService {
  /**
   * Điều phối tạo/chỉnh sửa ảnh qua Web Gateway (/v1/images/generations & /v1/images/edits)
   * và lưu kết quả an toàn vào thư mục sandbox của dự án.
   */
  constructor({
    webGatewayService,
    projectManager = null,
    projectFileService,
    executionGuard = null,
    logger = console,
  } = {}) {
    if (!webGatewayService) {
      throw new Error('ImageGatewayService cần webGatewayService.');
    }
    if (!projectFileService) {
      throw new Error('ImageGatewayService cần projectFileService.');
    }

    this.webGatewayService = webGatewayService;
    this.projectManager = projectManager;
    this.projectFileService = projectFileService;
    this.executionGuard = executionGuard;
    this.logger = logger;
  }

  resolveProjectContext(projectContext = null) {
    if (projectContext?.projectId && projectContext?.projectDirectory) {
      return this.projectFileService.createProjectContext({
        id: projectContext.projectId,
        projectDirectory: projectContext.projectDirectory,
      });
    }
    return this.projectFileService.createProjectContext();
  }

  async resolveImageModel(requestedModel, signal) {
    const explicit = String(requestedModel || '').trim();
    if (explicit) {
      if (!isGeminiModelId(explicit)) {
        const err = new Error(
          `Model tạo ảnh "${explicit}" không thuộc provider Gemini Web (gemini/*). Hãy chọn model dạng gemini/... trong Settings hoặc trên block.`,
        );
        err.code = 'IMAGE_MODEL_UNAVAILABLE';
        throw err;
      }
      return explicit;
    }

    const configuredDefault = String(
      this.webGatewayService.getSettings?.().defaultImageModel || '',
    ).trim();
    if (configuredDefault) {
      if (!isGeminiModelId(configuredDefault)) {
        const err = new Error(
          `Default Image Model "${configuredDefault}" trong Settings không thuộc Gemini Web (gemini/*).`,
        );
        err.code = 'IMAGE_MODEL_UNAVAILABLE';
        throw err;
      }
      return configuredDefault;
    }

    const models = await this.webGatewayService.listModels({ signal });
    const firstGemini = (Array.isArray(models) ? models : []).find(
      (m) => m?.provider === 'gemini' || isGeminiModelId(m?.id),
    );
    if (!firstGemini?.id) {
      const err = new Error(
        'Không tìm thấy model Gemini (gemini/*) nào đang bật trên Web Gateway (/v1/models). Hãy bật provider Gemini trong codex-chatgpt-web hoặc chọn Image Model trong Settings.',
      );
      err.code = 'IMAGE_MODEL_UNAVAILABLE';
      throw err;
    }
    return firstGemini.id;
  }

  resolveVersionedPath(baseRelPath, projectContext) {
    const firstCandidate = this.projectFileService.resolveProjectPath(
      baseRelPath,
      projectContext,
    );
    if (!fs.existsSync(firstCandidate.resolvedPath)) {
      return {
        ...firstCandidate,
        version: 1,
      };
    }

    const parsed = path.posix.parse(firstCandidate.relativePath);
    for (let version = 2; version <= 9999; version += 1) {
      const nextRel = path.posix.join(
        parsed.dir,
        `${parsed.name}_v${version}${parsed.ext}`,
      );
      const nextResolved = this.projectFileService.resolveProjectPath(
        nextRel,
        projectContext,
      );
      if (!fs.existsSync(nextResolved.resolvedPath)) {
        return {
          ...nextResolved,
          version,
        };
      }
    }

    throw new Error(
      `Đã vượt quá giới hạn phiên bản cho ảnh "${baseRelPath}".`,
    );
  }

  readExistingSkippedAsset(
    resolvedInfo,
    {
      model,
      aspectRatio,
      conversationKey,
      conversationId,
      conversationUrl,
      prompt,
      mode,
      usedRefPaths,
    },
  ) {
    const buffer = fs.readFileSync(resolvedInfo.resolvedPath);
    const dims = readImageDimensionsFromBuffer(buffer);
    const ext = path.extname(resolvedInfo.resolvedPath).toLowerCase();
    return {
      kind: MIME_BY_EXT[ext] || 'image/png',
      path: resolvedInfo.resolvedPath,
      relativePath: resolvedInfo.relativePath,
      fileName: path.basename(resolvedInfo.resolvedPath),
      sizeBytes: buffer.length,
      width: dims.width,
      height: dims.height,
      version: 1,
      mode,
      model,
      aspectRatio: aspectRatio || 'auto',
      revisedPrompt: prompt,
      conversationKey: conversationKey || null,
      conversationId: conversationId || null,
      conversationUrl: conversationUrl || null,
      referenceImages: usedRefPaths,
      written: false,
      skipped: true,
    };
  }

  loadReferenceImages(referenceImages, projectContext) {
    if (!Array.isArray(referenceImages) || referenceImages.length === 0) {
      return { usedRefPaths: [], payloadRefs: [] };
    }

    const dedupedPaths = [];
    const seen = new Set();
    for (const raw of referenceImages) {
      const rel = String(raw || '').trim();
      if (!rel) continue;
      const resolvedRef =
        typeof this.projectFileService.resolveReadableFilePath === 'function'
          ? this.projectFileService.resolveReadableFilePath(rel, projectContext, {
            allowExternalAbsolute: true,
          })
          : this.projectFileService.resolveProjectPath(rel, projectContext);
      const normalized = resolvedRef.relativePath;
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      dedupedPaths.push(normalized);
      if (dedupedPaths.length >= MAX_REFERENCE_IMAGES) break;
    }

    const payloadRefs = [];
    for (const relPath of dedupedPaths) {
      const loaded = this.projectFileService.readImageAsDataUrl(
        relPath,
        projectContext,
        { allowExternalAbsolute: true },
      );
      payloadRefs.push({
        relativePath: loaded.relativePath,
        dataUrl: loaded.dataUrl,
      });
    }

    return {
      usedRefPaths: dedupedPaths,
      payloadRefs,
    };
  }

  async generateImage({
    prompt,
    referenceImages = [],
    relativePath = '',
    conflictMode = 'versioned',
    outputFormat = 'png',
    aspectRatio = 'auto',
    model = '',
    conversationKey = '',
    conversationId = '',
    conversationUrl = '',
    projectContext = null,
    signal = undefined,
  } = {}) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      throw new Error('Nội dung prompt tạo ảnh không được để trống.');
    }

    const context = this.resolveProjectContext(projectContext);
    const normalizedConflictMode = VALID_CONFLICT_MODES.has(conflictMode)
      ? conflictMode
      : 'versioned';
    const rawFormat = String(outputFormat || 'png').trim().toLowerCase();
    const normalizedFormat =
      rawFormat === 'jpg'
        ? 'jpeg'
        : rawFormat === 'jpeg' || rawFormat === 'webp' || rawFormat === 'png'
          ? rawFormat
          : 'png';

    const { usedRefPaths, payloadRefs } = this.loadReferenceImages(
      referenceImages,
      context,
    );
    const mode = payloadRefs.length > 0 ? 'edit' : 'generate';
    const baseRelPath = normalizeRelativeTargetPath(
      relativePath,
      normalizedFormat,
    );
    const baseTarget = this.projectFileService.resolveProjectPath(
      baseRelPath,
      context,
    );

    if (
      normalizedConflictMode === 'skip' &&
      fs.existsSync(baseTarget.resolvedPath)
    ) {
      const existingStat = fs.statSync(baseTarget.resolvedPath);
      if (existingStat.isFile()) {
        return this.readExistingSkippedAsset(baseTarget, {
          model: String(model || '').trim() || 'cached',
          aspectRatio,
          conversationKey,
          conversationId,
          conversationUrl,
          prompt: cleanPrompt,
          mode,
          usedRefPaths,
        });
      }
    }

    const resolvedModel = await this.resolveImageModel(model, signal);
    const cleanConversationKey = String(conversationKey || '').trim();
    const cleanConversationId = String(conversationId || '').trim();
    const cleanConversationUrl = String(conversationUrl || '').trim();

    const gatewayResult = await this.webGatewayService.generateImage({
      model: resolvedModel,
      prompt: cleanPrompt,
      aspectRatio,
      outputFormat: normalizedFormat,
      referenceImages: payloadRefs,
      conversationKey: cleanConversationKey || undefined,
      conversationId: cleanConversationId || undefined,
      conversationUrl: cleanConversationUrl || undefined,
      signal,
    });

    const buffer = Buffer.from(gatewayResult.imageBase64, 'base64');
    if (buffer.length === 0) {
      throw new Error('Dữ liệu ảnh trả về từ Gateway bị rỗng.');
    }

    const finalRelPath = normalizeRelativeTargetPath(
      relativePath || baseRelPath,
      gatewayResult.outputFormat || normalizedFormat,
    );
    const targetInfo =
      normalizedConflictMode === 'versioned'
        ? this.resolveVersionedPath(finalRelPath, context)
        : {
          ...this.projectFileService.resolveProjectPath(finalRelPath, context),
          version: 1,
        };

    writeBinaryAtomic(targetInfo.resolvedPath, buffer);
    const dims = readImageDimensionsFromBuffer(buffer);

    return {
      kind: gatewayResult.mimeType || 'image/png',
      path: targetInfo.resolvedPath,
      relativePath: targetInfo.relativePath,
      fileName: path.basename(targetInfo.resolvedPath),
      sizeBytes: buffer.length,
      width: dims.width,
      height: dims.height,
      version: targetInfo.version,
      mode: gatewayResult.mode || mode,
      model: gatewayResult.model || resolvedModel,
      aspectRatio: gatewayResult.aspectRatio || aspectRatio || 'auto',
      revisedPrompt: gatewayResult.revisedPrompt || cleanPrompt,
      conversationKey: cleanConversationKey || null,
      conversationId: gatewayResult.conversationId || cleanConversationId || null,
      conversationUrl:
        gatewayResult.conversationUrl || cleanConversationUrl || null,
      referenceImages: usedRefPaths,
      written: true,
      skipped: false,
    };
  }
}

module.exports = {
  IMAGE_ASPECT_RATIO_TO_FORMAT: OUTPUT_EXT_BY_FORMAT,
  ImageGatewayService,
  MAX_REFERENCE_IMAGES,
  readImageDimensionsFromBuffer,
};
