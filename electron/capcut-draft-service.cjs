'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readJsonSafe, writeAtomicJson } = require('./atomic-file.cjs');

const MAX_CAPCUT_DRAFT_BYTES = 100 * 1024 * 1024;
const CAPCUT_SETTINGS_FILENAME = 'capcut-storage-settings.json';

function getDefaultCapCutDraftsDirectory({
  platform = process.platform,
  homeDir = os.homedir(),
  env = process.env,
} = {}) {
  if (platform === 'darwin') {
    return path.join(
      homeDir,
      'Movies',
      'CapCut',
      'User Data',
      'Projects',
      'com.lveditor.draft',
    );
  }
  if (platform === 'win32') {
    const localAppData =
      String(env?.LOCALAPPDATA || '').trim() ||
      path.join(homeDir, 'AppData', 'Local');
    return path.join(
      localAppData,
      'CapCut',
      'User Data',
      'Projects',
      'com.lveditor.draft',
    );
  }
  return '';
}

function getPreferredDraftFilenames(platform = process.platform) {
  return platform === 'win32'
    ? ['draft_content.json', 'draft_info.json']
    : ['draft_info.json', 'draft_content.json'];
}

function isSafeDraftDirectoryName(draftName) {
  const name = String(draftName || '').trim();
  if (!name || name === '.' || name === '..' || name.startsWith('.')) {
    return false;
  }
  if (name.includes('/') || name.includes('\\')) {
    return false;
  }
  return path.basename(name) === name;
}

class CapCutDraftService {
  constructor({
    userDataPath,
    platform = process.platform,
    homeDir = os.homedir(),
    env = process.env,
  }) {
    if (!userDataPath) {
      throw new Error('CapCutDraftService cần userDataPath.');
    }
    this.userDataPath = path.resolve(userDataPath);
    this.platform = platform;
    this.homeDir = homeDir;
    this.env = env;
    this.settingsPath = path.join(this.userDataPath, CAPCUT_SETTINGS_FILENAME);
  }

  getDefaultDirectory() {
    return getDefaultCapCutDraftsDirectory({
      platform: this.platform,
      homeDir: this.homeDir,
      env: this.env,
    });
  }

  getPreferredFilenames() {
    return getPreferredDraftFilenames(this.platform);
  }

  getSettings() {
    const raw = readJsonSafe(this.settingsPath, { draftsDirectory: '' });
    const configuredDirectory =
      typeof raw?.draftsDirectory === 'string' && raw.draftsDirectory.trim()
        ? path.resolve(raw.draftsDirectory.trim())
        : '';
    const defaultDirectory = this.getDefaultDirectory();
    const draftsDirectory = configuredDirectory || defaultDirectory;
    const directoryExists = Boolean(
      draftsDirectory &&
        fs.existsSync(draftsDirectory) &&
        fs.statSync(draftsDirectory).isDirectory(),
    );

    return {
      draftsDirectory,
      configuredDirectory,
      defaultDirectory,
      isUsingDefault: !configuredDirectory,
      directoryExists,
      platform: this.platform,
    };
  }

  saveSettings(input = {}) {
    const rawDir = String(input?.draftsDirectory ?? '').trim();
    const normalizedDir = rawDir ? path.resolve(rawDir) : '';
    writeAtomicJson(this.settingsPath, { draftsDirectory: normalizedDir });
    return this.getSettings();
  }

  findDraftFileInDirectory(draftDirPath) {
    for (const candidateName of this.getPreferredFilenames()) {
      const candidatePath = path.join(draftDirPath, candidateName);
      if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
        return {
          draftFileName: candidateName,
          filePath: candidatePath,
        };
      }
    }
    return null;
  }

  listDrafts() {
    const settings = this.getSettings();
    if (!settings.draftsDirectory || !settings.directoryExists) {
      return {
        draftsDirectory: settings.draftsDirectory,
        directoryExists: false,
        drafts: [],
      };
    }

    const entries = fs.readdirSync(settings.draftsDirectory, {
      withFileTypes: true,
    });
    const drafts = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        continue;
      }

      const draftDirPath = path.join(settings.draftsDirectory, entry.name);
      const found = this.findDraftFileInDirectory(draftDirPath);
      if (!found) {
        continue;
      }

      try {
        const stats = fs.statSync(found.filePath);
        drafts.push({
          name: entry.name,
          draftFileName: found.draftFileName,
          size: stats.size,
          modifiedAt: stats.mtime.toISOString(),
          modifiedAtMs: stats.mtimeMs,
        });
      } catch {
        // Bỏ qua thư mục không thể đọc stat
      }
    }

    drafts.sort((a, b) => {
      if (b.modifiedAtMs !== a.modifiedAtMs) {
        return b.modifiedAtMs - a.modifiedAtMs;
      }
      return a.name.localeCompare(b.name, 'vi');
    });

    return {
      draftsDirectory: settings.draftsDirectory,
      directoryExists: true,
      drafts,
    };
  }

  readDraftJson(draftName) {
    const normalizedName = String(draftName || '').trim();
    if (!isSafeDraftDirectoryName(normalizedName)) {
      const err = new Error('Tên thư mục dự án CapCut không hợp lệ.');
      err.code = 'CAPCUT_DRAFT_INVALID_NAME';
      throw err;
    }

    const settings = this.getSettings();
    if (!settings.draftsDirectory || !settings.directoryExists) {
      const err = new Error(
        `Không tìm thấy thư mục dự án CapCut (${settings.draftsDirectory || 'chưa cấu hình'}). Vui lòng kiểm tra trong Cài đặt.`,
      );
      err.code = 'CAPCUT_ROOT_NOT_FOUND';
      throw err;
    }

    const rootPath = path.resolve(settings.draftsDirectory);
    const resolvedDraftDir = path.resolve(rootPath, normalizedName);
    if (path.dirname(resolvedDraftDir) !== rootPath) {
      const err = new Error('Đường dẫn dự án CapCut nằm ngoài thư mục gốc cho phép.');
      err.code = 'CAPCUT_DRAFT_OUT_OF_ROOT';
      throw err;
    }

    if (
      !fs.existsSync(resolvedDraftDir) ||
      !fs.statSync(resolvedDraftDir).isDirectory()
    ) {
      const err = new Error(
        `Không tìm thấy thư mục dự án CapCut "${normalizedName}" trong ${rootPath}.`,
      );
      err.code = 'CAPCUT_DRAFT_NOT_FOUND';
      throw err;
    }

    const found = this.findDraftFileInDirectory(resolvedDraftDir);
    if (!found) {
      const err = new Error(
        `Dự án CapCut "${normalizedName}" không có file ${this.getPreferredFilenames().join(' hoặc ')}.`,
      );
      err.code = 'CAPCUT_DRAFT_FILE_MISSING';
      throw err;
    }

    const stats = fs.statSync(found.filePath);
    if (stats.size > MAX_CAPCUT_DRAFT_BYTES) {
      const err = new Error(
        `File ${found.draftFileName} vượt quá giới hạn đọc an toàn (${Math.round(MAX_CAPCUT_DRAFT_BYTES / (1024 * 1024))} MB).`,
      );
      err.code = 'CAPCUT_DRAFT_FILE_TOO_LARGE';
      throw err;
    }

    const rawText = fs.readFileSync(found.filePath, 'utf-8');
    let data;
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      const err = new Error(
        `Không parse được JSON từ ${found.draftFileName}: ${parseErr.message}`,
      );
      err.code = 'CAPCUT_DRAFT_INVALID_JSON';
      throw err;
    }

    return {
      draftName: normalizedName,
      draftFileName: found.draftFileName,
      filePath: found.filePath,
      size: stats.size,
      modifiedAt: stats.mtime.toISOString(),
      data,
    };
  }
}

module.exports = {
  MAX_CAPCUT_DRAFT_BYTES,
  CAPCUT_SETTINGS_FILENAME,
  getDefaultCapCutDraftsDirectory,
  getPreferredDraftFilenames,
  isSafeDraftDirectoryName,
  CapCutDraftService,
};
