const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MAX_TEXT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024;
const IGNORED_NAMES = new Set([
  '.git',
  '.idea',
  '.vscode',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'thumbs.db',
  'desktop.ini',
  '.ds_store',
]);
const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.json',
  '.srt',
  '.csv',
  '.log',
]);
const AUDIO_EXTENSIONS = new Set([
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
]);
const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.svg',
]);
const EDITABLE_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
]);
const IMAGE_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});
const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
]);

class ProjectFileService {
  constructor(projectManager) {
    this.projectManager = projectManager;
  }

  getActiveProject() {
    const project = this.projectManager?.getActiveProject();
    if (!project?.projectDirectory) {
      throw new Error('Chưa có dự án đang mở.');
    }
    return project;
  }

  createProjectContext(project = this.getActiveProject()) {
    const projectId = String(project?.id || '').trim();
    const projectDirectory = String(
      project?.projectDirectory || '',
    ).trim();

    if (!projectId || !projectDirectory) {
      throw new Error(
        'Project Context phải có projectId và projectDirectory.',
      );
    }

    return Object.freeze({
      projectId,
      projectDirectory: path.resolve(projectDirectory),
    });
  }

  resolveProjectPath(relativePath = '', projectContext = null) {
    const project = projectContext
      ? {
          id: String(projectContext.projectId || '').trim(),
          projectDirectory: String(
            projectContext.projectDirectory || '',
          ).trim(),
        }
      : this.getActiveProject();

    if (!project.id || !project.projectDirectory) {
      throw new Error(
        'Project Context phải có projectId và projectDirectory.',
      );
    }

    const projectRoot = path.resolve(project.projectDirectory);
    const normalizedRelativePath = String(relativePath || '')
      .replaceAll('\\', '/')
      .replace(/^\/+/, '');
    const resolvedPath = path.resolve(
      projectRoot,
      normalizedRelativePath,
    );
    const relativeToRoot = path.relative(projectRoot, resolvedPath);

    if (
      relativeToRoot.startsWith('..') ||
      path.isAbsolute(relativeToRoot)
    ) {
      throw new Error('Đường dẫn nằm ngoài thư mục dự án.');
    }

    return {
      project,
      projectRoot,
      resolvedPath,
      relativePath: relativeToRoot
        .split(path.sep)
        .join('/'),
    };
  }

  classifyFile(extension) {
    if (TEXT_EXTENSIONS.has(extension)) return 'text';
    if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
    if (IMAGE_EXTENSIONS.has(extension)) return 'image';
    if (VIDEO_EXTENSIONS.has(extension)) return 'video';
    return 'other';
  }

  getNode(relativePath, directoryEntry, stats) {
    const extension = directoryEntry.isDirectory()
      ? ''
      : path.extname(directoryEntry.name).toLowerCase();

    return {
      name: directoryEntry.name,
      relativePath,
      type: directoryEntry.isDirectory() ? 'directory' : 'file',
      extension,
      previewKind: directoryEntry.isDirectory()
        ? 'directory'
        : this.classifyFile(extension),
      size: directoryEntry.isFile() ? stats.size : undefined,
      modifiedAt: stats.mtime.toISOString(),
    };
  }

  listDirectory(relativePath = '', projectContext = null) {
    const { resolvedPath, relativePath: safeRelativePath } =
      this.resolveProjectPath(relativePath, projectContext);

    if (!fs.existsSync(resolvedPath)) {
      throw new Error('Thư mục không tồn tại.');
    }

    const directoryStats = fs.statSync(resolvedPath);
    if (!directoryStats.isDirectory()) {
      throw new Error('Đường dẫn không phải là thư mục.');
    }

    return fs
      .readdirSync(resolvedPath, { withFileTypes: true })
      .filter((entry) => {
        const lowerName = entry.name.toLowerCase();
        return (
          !IGNORED_NAMES.has(lowerName) &&
          !entry.isSymbolicLink()
        );
      })
      .map((entry) => {
        const entryRelativePath = safeRelativePath
          ? `${safeRelativePath}/${entry.name}`
          : entry.name;
        const entryPath = path.join(resolvedPath, entry.name);
        return this.getNode(
          entryRelativePath,
          entry,
          fs.statSync(entryPath),
        );
      })
      .sort((nodeA, nodeB) => {
        if (nodeA.type !== nodeB.type) {
          return nodeA.type === 'directory' ? -1 : 1;
        }
        return nodeA.name.localeCompare(
          nodeB.name,
          undefined,
          { numeric: true, sensitivity: 'base' },
        );
      });
  }

  /**
   * Chuẩn hóa đường dẫn tệp cần đọc; giữ nguyên sandbox mặc định,
   * chỉ cho phép đường dẫn tuyệt đối ngoài dự án khi `allowExternalAbsolute: true`.
   */
  resolveReadableFilePath(
    filePath = '',
    projectContext = null,
    { allowExternalAbsolute = false } = {},
  ) {
    const raw = String(filePath || '').trim();
    if (allowExternalAbsolute && raw) {
      const expanded =
        raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')
          ? path.join(os.homedir(), raw.slice(1))
          : raw;
      if (path.isAbsolute(expanded)) {
        const resolvedPath = path.resolve(expanded);
        let project = null;
        let projectRoot = '';
        if (projectContext) {
          const pid = String(projectContext.projectId || '').trim();
          const pdir = String(projectContext.projectDirectory || '').trim();
          if (pid && pdir) {
            project = { id: pid, projectDirectory: pdir };
            projectRoot = path.resolve(pdir);
          }
        } else {
          const active = this.projectManager?.getActiveProject?.();
          if (active?.projectDirectory) {
            project = active;
            projectRoot = path.resolve(active.projectDirectory);
          }
        }

        if (projectRoot) {
          const relativeToRoot = path.relative(projectRoot, resolvedPath);
          if (
            !relativeToRoot.startsWith('..') &&
            !path.isAbsolute(relativeToRoot)
          ) {
            return {
              project,
              projectRoot,
              resolvedPath,
              relativePath: relativeToRoot.split(path.sep).join('/'),
              isExternal: false,
            };
          }
        }

        return {
          project,
          projectRoot,
          resolvedPath,
          relativePath: resolvedPath,
          isExternal: true,
        };
      }
    }

    const resolved = this.resolveProjectPath(raw, projectContext);
    return {
      ...resolved,
      isExternal: false,
    };
  }

  getFileInfo(relativePath, projectContext = null, options = {}) {
    const {
      resolvedPath,
      relativePath: safeRelativePath,
      isExternal,
    } = this.resolveReadableFilePath(relativePath, projectContext, options);

    if (!fs.existsSync(resolvedPath)) {
      throw new Error(
        isExternal ? `Tệp không tồn tại: ${resolvedPath}` : 'Tệp không tồn tại.',
      );
    }

    const stats = fs.statSync(resolvedPath);
    if (!stats.isFile()) {
      throw new Error('Đường dẫn không phải là tệp.');
    }

    const extension = path.extname(resolvedPath).toLowerCase();
    return {
      name: path.basename(resolvedPath),
      relativePath: safeRelativePath,
      extension,
      previewKind: this.classifyFile(extension),
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
      mediaUrl: pathToFileURL(resolvedPath).toString(),
    };
  }

  readTextFile(relativePath, projectContext = null, options = {}) {
    const fileInfo = this.getFileInfo(
      relativePath,
      projectContext,
      options,
    );
    if (fileInfo.previewKind !== 'text') {
      throw new Error('Định dạng tệp này không hỗ trợ chỉnh sửa văn bản.');
    }
    if (fileInfo.size > MAX_TEXT_FILE_BYTES) {
      throw new Error(
        'Tệp vượt quá giới hạn 10 MB của trình chỉnh sửa.',
      );
    }

    const { resolvedPath } = this.resolveReadableFilePath(
      relativePath,
      projectContext,
      options,
    );
    let content = fs.readFileSync(resolvedPath, 'utf8');

    if (fileInfo.extension === '.json') {
      try {
        content = `${JSON.stringify(JSON.parse(content), null, 2)}\n`;
      } catch (_error) {
        // Giữ nguyên JSON chưa hợp lệ để người dùng tiếp tục chỉnh sửa.
      }
    }

    return {
      ...fileInfo,
      content,
    };
  }

  writeTextFile(relativePath, content, projectContext = null) {
    const fileInfo = this.getFileInfo(relativePath, projectContext);
    if (fileInfo.previewKind !== 'text') {
      throw new Error('Định dạng tệp này không hỗ trợ chỉnh sửa văn bản.');
    }

    let nextContent = String(content ?? '');
    if (Buffer.byteLength(nextContent, 'utf8') > MAX_TEXT_FILE_BYTES) {
      throw new Error(
        'Nội dung vượt quá giới hạn 10 MB của trình chỉnh sửa.',
      );
    }

    if (fileInfo.extension === '.json') {
      try {
        nextContent = `${JSON.stringify(
          JSON.parse(nextContent),
          null,
          2,
        )}\n`;
      } catch (_error) {
        // JSON chưa hợp lệ vẫn được phép lưu để hỗ trợ quá trình soạn thảo.
      }
    }

    const { resolvedPath } = this.resolveProjectPath(relativePath, projectContext);
    fs.writeFileSync(resolvedPath, nextContent, 'utf8');

    return {
      ...this.getFileInfo(relativePath, projectContext),
      content: nextContent,
    };
  }

  listProjectFilesByExtensions(
    allowedExtensions,
    projectContext = null,
    { maxDepth = 4, maxFiles = 500 } = {},
  ) {
    const { projectRoot } = this.resolveProjectPath('', projectContext);
    if (!fs.existsSync(projectRoot)) return [];

    const results = [];
    const walk = (dirPath, relPrefix, depth) => {
      if (depth > maxDepth || results.length >= maxFiles) return;
      let entries;
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (results.length >= maxFiles) break;
        const lowerName = entry.name.toLowerCase();
        if (
          IGNORED_NAMES.has(lowerName) ||
          lowerName === '.podcast-studio' ||
          entry.isSymbolicLink()
        ) {
          continue;
        }
        const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath, relPath, depth + 1);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!allowedExtensions.has(ext)) continue;
          const stats = fs.statSync(fullPath);
          results.push({
            name: entry.name,
            relativePath: relPath,
            extension: ext,
            size: stats.size,
            modifiedAt: stats.mtime.toISOString(),
          });
        }
      }
    };

    walk(projectRoot, '', 0);
    return results.sort((a, b) =>
      a.relativePath.localeCompare(b.relativePath, undefined, {
        numeric: true,
        sensitivity: 'base',
      }),
    );
  }

  listProjectTextFiles(projectContext = null, options = {}) {
    return this.listProjectFilesByExtensions(
      TEXT_EXTENSIONS,
      projectContext,
      options,
    );
  }

  listProjectImageFiles(projectContext = null, options = {}) {
    return this.listProjectFilesByExtensions(
      EDITABLE_IMAGE_EXTENSIONS,
      projectContext,
      options,
    );
  }

  listProjectMediaFiles(projectContext = null, options = {}) {
    const mediaExtensions = new Set([...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS]);
    return this.listProjectFilesByExtensions(
      mediaExtensions,
      projectContext,
      options,
    );
  }

  readImageAsDataUrl(relativePath, projectContext = null, options = {}) {
    const fileInfo = this.getFileInfo(relativePath, projectContext, options);
    if (!EDITABLE_IMAGE_EXTENSIONS.has(fileInfo.extension)) {
      throw new Error(
        `Định dạng ảnh tham chiếu không hỗ trợ (${fileInfo.extension || 'unknown'}). Chỉ hỗ trợ PNG, JPG, JPEG, WEBP, GIF.`,
      );
    }
    if (fileInfo.size > MAX_IMAGE_FILE_BYTES) {
      throw new Error(
        `Ảnh tham chiếu "${fileInfo.relativePath}" vượt quá giới hạn 20 MB.`,
      );
    }

    const { resolvedPath } = this.resolveReadableFilePath(
      relativePath,
      projectContext,
      options,
    );
    const buffer = fs.readFileSync(resolvedPath);
    const mimeType = IMAGE_MIME_BY_EXT[fileInfo.extension] || 'image/png';
    return {
      ...fileInfo,
      mimeType,
      dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
    };
  }

  writeOrCreateTextFile(
    relativePath,
    content,
    { overwrite = true, conflictMode = null, projectContext = null } = {},
  ) {
    const cleanRel = String(relativePath || '').trim();
    if (!cleanRel) {
      throw new Error('Đường dẫn tệp cần ghi không được để trống.');
    }
    const { resolvedPath, relativePath: safeRelPath } =
      this.resolveProjectPath(cleanRel, projectContext);
    const ext = path.extname(resolvedPath).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) {
      throw new Error(
        `Chỉ cho phép ghi các tệp văn bản (${Array.from(TEXT_EXTENSIONS).join(', ')}).`,
      );
    }

    const mode =
      conflictMode === 'versioned' ||
      conflictMode === 'skip' ||
      conflictMode === 'overwrite'
        ? conflictMode
        : overwrite === false
          ? 'skip'
          : 'overwrite';

    if (mode !== 'versioned' && fs.existsSync(resolvedPath)) {
      const stats = fs.statSync(resolvedPath);
      if (stats.isDirectory()) {
        throw new Error('Đường dẫn đích là thư mục, không thể ghi tệp.');
      }
      if (mode === 'skip') {
        return {
          ...this.getFileInfo(safeRelPath, projectContext),
          content: fs.readFileSync(resolvedPath, 'utf8'),
          written: false,
          skipped: true,
        };
      }
    }

    let nextContent = String(content ?? '');
    if (Buffer.byteLength(nextContent, 'utf8') > MAX_TEXT_FILE_BYTES) {
      throw new Error(
        'Nội dung vượt quá giới hạn 10 MB của trình chỉnh sửa.',
      );
    }

    if (ext === '.json') {
      try {
        nextContent = `${JSON.stringify(JSON.parse(nextContent), null, 2)}\n`;
      } catch {
        // Giữ nguyên nội dung nếu chưa phải JSON chuẩn
      }
    }

    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

    let finalSafeRelPath = safeRelPath;
    if (mode === 'versioned') {
      const dirRel = path.posix.dirname(safeRelPath);
      const baseStem = path.posix.basename(safeRelPath, ext);
      let wrote = false;
      for (let version = 1; version <= 10000; version += 1) {
        const candidateName =
          version === 1
            ? `${baseStem}${ext}`
            : `${baseStem}_v${version}${ext}`;
        const candidateRel =
          dirRel === '.' ? candidateName : `${dirRel}/${candidateName}`;
        const {
          resolvedPath: candidateResolved,
          relativePath: candidateSafeRel,
        } = this.resolveProjectPath(candidateRel, projectContext);
        try {
          fs.writeFileSync(candidateResolved, nextContent, {
            encoding: 'utf8',
            flag: 'wx',
          });
          finalSafeRelPath = candidateSafeRel;
          wrote = true;
          break;
        } catch (err) {
          if (err && (err.code === 'EEXIST' || err.code === 'EISDIR')) {
            continue;
          }
          throw err;
        }
      }
      if (!wrote) {
        throw new Error(
          `Không thể tạo phiên bản tệp mới cho "${safeRelPath}" (vượt quá 10000 phiên bản).`,
        );
      }
    } else {
      fs.writeFileSync(resolvedPath, nextContent, 'utf8');
    }

    return {
      ...this.getFileInfo(finalSafeRelPath, projectContext),
      content: nextContent,
      written: true,
      skipped: false,
    };
  }

  openPath(relativePath = '') {
    const { resolvedPath } = this.resolveProjectPath(relativePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error('Đường dẫn không tồn tại.');
    }
    return resolvedPath;
  }

  revealPath(relativePath = '') {
    const { resolvedPath } = this.resolveProjectPath(relativePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error('Đường dẫn không tồn tại.');
    }
    return resolvedPath;
  }

  isProtectedProjectPath(relativePath = '') {
    const normalized = String(relativePath || '')
      .replaceAll('\\', '/')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    if (!normalized || normalized === '.') return true;
    if (normalized === 'project.json') return true;
    if (
      normalized === '.podcast-studio' ||
      normalized.startsWith('.podcast-studio/')
    ) {
      return true;
    }
    return false;
  }

  async deletePaths(
    relativePaths = [],
    projectContext = null,
    { trashItem = null } = {},
  ) {
    const rawList = Array.isArray(relativePaths)
      ? relativePaths
      : [relativePaths];
    const uniqueInputs = Array.from(
      new Set(
        rawList
          .map((item) => String(item || '').trim())
          .filter(Boolean),
      ),
    );
    if (uniqueInputs.length === 0) {
      throw new Error('Chưa chọn tệp hoặc thư mục để xóa.');
    }

    const targets = uniqueInputs.map((item) => {
      const resolved = this.resolveProjectPath(item, projectContext);
      if (this.isProtectedProjectPath(resolved.relativePath)) {
        throw new Error(
          `Không được phép xóa tệp hoặc thư mục hệ thống "${resolved.relativePath || 'root'}".`,
        );
      }
      if (!fs.existsSync(resolved.resolvedPath)) {
        throw new Error(`Đường dẫn không tồn tại: ${resolved.relativePath}`);
      }
      return resolved;
    });

    // Sắp xếp đường dẫn sâu hơn trước để nếu xóa cả cha lẫn con thì con xử lý trước hoặc bỏ qua khi cha xóa xong
    targets.sort(
      (a, b) => b.relativePath.length - a.relativePath.length,
    );

    const deleted = [];
    for (const target of targets) {
      if (!fs.existsSync(target.resolvedPath)) continue;
      if (typeof trashItem === 'function') {
        await trashItem(target.resolvedPath);
      } else {
        fs.rmSync(target.resolvedPath, { recursive: true, force: true });
      }
      deleted.push(target.relativePath);
    }

    return { deleted };
  }

  renamePath(relativePath, newName, projectContext = null) {
    const resolved = this.resolveProjectPath(relativePath, projectContext);
    if (this.isProtectedProjectPath(resolved.relativePath)) {
      throw new Error(
        `Không được phép đổi tên tệp hoặc thư mục hệ thống "${resolved.relativePath || 'root'}".`,
      );
    }
    if (!fs.existsSync(resolved.resolvedPath)) {
      throw new Error('Đường dẫn cần đổi tên không tồn tại.');
    }

    const trimmedName = String(newName || '').trim();
    if (
      !trimmedName ||
      trimmedName === '.' ||
      trimmedName === '..' ||
      trimmedName.includes('/') ||
      trimmedName.includes('\\')
    ) {
      throw new Error('Tên mới không hợp lệ.');
    }

    const parentRel = path.posix.dirname(resolved.relativePath);
    const nextRel =
      parentRel === '.' ? trimmedName : `${parentRel}/${trimmedName}`;
    const target = this.resolveProjectPath(nextRel, projectContext);

    if (this.isProtectedProjectPath(target.relativePath)) {
      throw new Error('Không được phép đổi thành tên hệ thống của dự án.');
    }
    if (target.resolvedPath === resolved.resolvedPath) {
      return {
        oldRelativePath: resolved.relativePath,
        newRelativePath: target.relativePath,
      };
    }
    if (fs.existsSync(target.resolvedPath)) {
      throw new Error(`"${trimmedName}" đã tồn tại.`);
    }

    fs.renameSync(resolved.resolvedPath, target.resolvedPath);

    return {
      oldRelativePath: resolved.relativePath,
      newRelativePath: target.relativePath,
    };
  }
}

module.exports = {
  MAX_TEXT_FILE_BYTES,
  ProjectFileService,
};
