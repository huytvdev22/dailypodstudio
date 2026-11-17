const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MAX_TEXT_FILE_BYTES = 10 * 1024 * 1024;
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

  getFileInfo(relativePath, projectContext = null) {
    const { resolvedPath, relativePath: safeRelativePath } =
      this.resolveProjectPath(relativePath, projectContext);

    if (!fs.existsSync(resolvedPath)) {
      throw new Error('Tệp không tồn tại.');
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

  readTextFile(relativePath, projectContext = null) {
    const fileInfo = this.getFileInfo(
      relativePath,
      projectContext,
    );
    if (fileInfo.previewKind !== 'text') {
      throw new Error('Định dạng tệp này không hỗ trợ chỉnh sửa văn bản.');
    }
    if (fileInfo.size > MAX_TEXT_FILE_BYTES) {
      throw new Error(
        'Tệp vượt quá giới hạn 10 MB của trình chỉnh sửa.',
      );
    }

    const { resolvedPath } = this.resolveProjectPath(
      relativePath,
      projectContext,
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
}

module.exports = {
  MAX_TEXT_FILE_BYTES,
  ProjectFileService,
};
