'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const {
  isNewerVersion,
  parseChecksumsTxt,
  parseSemver,
} = require('./semver-utils.cjs');

const DEFAULT_GITHUB_OWNER = 'huytvdev22';
const DEFAULT_GITHUB_REPO = 'dailypodstudio';
const DEFAULT_API_BASE_URL = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 20000;
const DOWNLOAD_PROGRESS_THROTTLE_MS = 180;

function resolveMacAppBundlePath(execPath) {
  if (!execPath) return null;
  const resolved = path.resolve(execPath);
  const marker = '.app/Contents/MacOS/';
  const idx = resolved.indexOf(marker);
  if (idx === -1) return null;
  return resolved.slice(0, idx + 4);
}

function canWriteDirectory(dirPath) {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function selectReleaseAssets(release, { platform = process.platform, arch = process.arch } = {}) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const checksumAsset = assets.find((a) => a?.name === 'checksums.txt') || null;

  let primaryAsset = null;
  let fallbackAsset = null;

  if (platform === 'darwin') {
    const zipCandidates = assets.filter((a) => /-mac-arm64\.zip$/i.test(a?.name || '') || /-mac.*\.zip$/i.test(a?.name || ''));
    const dmgCandidates = assets.filter((a) => /-mac-arm64\.dmg$/i.test(a?.name || '') || /\.dmg$/i.test(a?.name || ''));
    primaryAsset =
      zipCandidates.find((a) => a.name.includes('arm64')) ||
      zipCandidates[0] ||
      dmgCandidates[0] ||
      null;
    fallbackAsset = dmgCandidates[0] || null;
  } else if (platform === 'win32') {
    const exeCandidates = assets.filter((a) => /\.exe$/i.test(a?.name || ''));
    primaryAsset =
      exeCandidates.find((a) => a.name.includes(arch === 'x64' ? 'x64' : arch)) ||
      exeCandidates[0] ||
      null;
  }

  return {
    primaryAsset,
    fallbackAsset,
    checksumAsset,
  };
}

/**
 * Service kiểm tra, tải và xác thực SHA-256 bản phát hành từ GitHub Releases.
 */
class AppUpdaterService {
  constructor({
    userDataPath,
    settingsStore,
    currentVersion,
    productName = 'Daily Podcast Studio',
    platform = process.platform,
    arch = process.arch,
    isPackaged = false,
    execPath = process.execPath,
    app = null,
    shell = null,
    domainEventBus = null,
    notificationService = null,
    automationExecutionGuard = null,
    githubOwner = DEFAULT_GITHUB_OWNER,
    githubRepo = DEFAULT_GITHUB_REPO,
    apiBaseUrl = DEFAULT_API_BASE_URL,
    fetchImpl = globalThis.fetch,
    logger = console,
  }) {
    if (!userDataPath) throw new Error('AppUpdaterService yêu cầu userDataPath.');
    if (!settingsStore) throw new Error('AppUpdaterService yêu cầu UpdaterSettingsStore.');

    this.userDataPath = userDataPath;
    this.updatesDir = path.join(userDataPath, 'updates');
    this.settingsStore = settingsStore;
    this.currentVersion = parseSemver(currentVersion)?.normalized || String(currentVersion || '1.0.0');
    this.productName = productName;
    this.platform = platform;
    this.arch = arch;
    this.isPackaged = Boolean(isPackaged);
    this.execPath = execPath;
    this.app = app;
    this.shell = shell;
    this.domainEventBus = domainEventBus;
    this.notificationService = notificationService;
    this.automationExecutionGuard = automationExecutionGuard;
    this.githubOwner = githubOwner;
    this.githubRepo = githubRepo;
    this.apiBaseUrl = String(apiBaseUrl || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.logger = logger;

    this.downloadAbortController = null;
    this.lastProgressEmitAt = 0;

    this.state = {
      status: 'idle',
      currentVersion: this.currentVersion,
      platform: this.platform,
      arch: this.arch,
      isPackaged: this.isPackaged,
      availableRelease: null,
      progress: null,
      downloadedFilePath: null,
      verifiedSha256: null,
      error: null,
      lastCheckedAt: this.settingsStore.getInternalSettings().lastCheckedAt,
    };
  }

  getState() {
    return JSON.parse(JSON.stringify(this.state));
  }

  emitStateChanged(extra = {}) {
    this.domainEventBus?.emit?.({
      type: 'updater.state.changed',
      origin: 'system',
      actorId: 'app-updater',
      payload: {
        state: this.getState(),
        ...extra,
      },
    });
  }

  updateState(patch) {
    this.state = {
      ...this.state,
      ...patch,
    };
    this.emitStateChanged();
    return this.getState();
  }

  buildGithubHeaders({ accept = 'application/vnd.github+json', includeAuth = true } = {}) {
    const token = this.settingsStore.getInternalSettings().githubToken;
    const headers = {
      Accept: accept,
      'User-Agent': `${this.productName}/${this.currentVersion}`,
    };
    if (includeAuth && token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  /**
   * Fetch theo chuỗi redirect có kiểm soát để không gửi GitHub token sang domain lưu trữ ngoài (S3/CDN).
   */
  async fetchWithSafeRedirects(rawUrl, { accept = 'application/octet-stream', signal, maxRedirects = 5 } = {}) {
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('Fetch API không khả dụng.');
    }

    let currentUrl = rawUrl;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const parsed = new URL(currentUrl);
      const isGithubHost =
        parsed.hostname === 'api.github.com' || parsed.hostname === 'github.com';

      const response = await this.fetchImpl(currentUrl, {
        method: 'GET',
        headers: this.buildGithubHeaders({ accept, includeAuth: isGithubHost }),
        redirect: 'manual',
        signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers?.get?.('location');
        if (!location) {
          throw new Error(`Redirect thiếu header Location từ ${parsed.hostname}`);
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      return response;
    }

    throw new Error('Quá nhiều lượt chuyển hướng khi tải từ GitHub.');
  }

  async fetchLatestCandidateRelease() {
    const { includePrerelease } = this.settingsStore.getInternalSettings();
    const endpoint = includePrerelease
      ? `${this.apiBaseUrl}/repos/${this.githubOwner}/${this.githubRepo}/releases?per_page=10`
      : `${this.apiBaseUrl}/repos/${this.githubOwner}/${this.githubRepo}/releases/latest`;

    const response = await this.fetchWithSafeRedirects(endpoint, {
      accept: 'application/vnd.github+json',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      const err = new Error(
        `GitHub Releases API trả về HTTP ${response.status}${
          bodyText ? `: ${bodyText.slice(0, 180)}` : ''
        }`,
      );
      err.status = response.status;
      throw err;
    }

    const payload = await response.json();
    if (Array.isArray(payload)) {
      return (
        payload.find((rel) => rel && !rel.draft && (includePrerelease || !rel.prerelease)) ||
        null
      );
    }
    return payload && !payload.draft ? payload : null;
  }

  async fetchChecksumsMap(checksumAsset) {
    if (!checksumAsset) {
      throw new Error('Bản phát hành thiếu tệp checksums.txt nên không thể xác thực SHA-256.');
    }
    const downloadUrl =
      checksumAsset.downloadUrl || checksumAsset.url || checksumAsset.browser_download_url;
    const response = await this.fetchWithSafeRedirects(downloadUrl, {
      accept: 'application/octet-stream',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Không thể tải checksums.txt (HTTP ${response.status}).`);
    }
    const text = await response.text();
    const map = parseChecksumsTxt(text);
    if (map.size === 0) {
      throw new Error('Tệp checksums.txt rỗng hoặc sai định dạng.');
    }
    return map;
  }

  async checkForUpdates({ manual = false } = {}) {
    if (this.state.status === 'checking' || this.state.status === 'downloading') {
      return this.getState();
    }

    const previousAvailable = this.state.availableRelease;
    this.updateState({
      status: 'checking',
      error: null,
    });

    try {
      const release = await this.fetchLatestCandidateRelease();
      const checkedAt = new Date().toISOString();
      this.settingsStore.saveSettings({ lastCheckedAt: checkedAt });

      if (!release || !release.tag_name) {
        return this.updateState({
          status: 'up-to-date',
          availableRelease: null,
          lastCheckedAt: checkedAt,
          error: null,
        });
      }

      const parsedTag = parseSemver(release.tag_name);
      if (!parsedTag || !isNewerVersion(parsedTag.normalized, this.currentVersion)) {
        return this.updateState({
          status: 'up-to-date',
          availableRelease: null,
          downloadedFilePath: null,
          verifiedSha256: null,
          lastCheckedAt: checkedAt,
          error: null,
        });
      }

      const { primaryAsset, fallbackAsset, checksumAsset } = selectReleaseAssets(release, {
        platform: this.platform,
        arch: this.arch,
      });

      if (!primaryAsset) {
        throw new Error(
          `Bản ${release.tag_name} chưa có gói cài đặt phù hợp cho ${this.platform}/${this.arch}.`,
        );
      }

      const ignoredVersion = this.settingsStore.getInternalSettings().ignoredVersion;
      if (!manual && ignoredVersion && ignoredVersion === parsedTag.normalized) {
        return this.updateState({
          status: 'up-to-date',
          availableRelease: null,
          lastCheckedAt: checkedAt,
          error: null,
        });
      }

      const safeFileName = path.basename(primaryAsset.name);
      const releaseInfo = {
        version: parsedTag.normalized,
        tagName: release.tag_name,
        name: release.name || release.tag_name,
        notes: String(release.body || '').trim(),
        publishedAt: release.published_at || null,
        htmlUrl: release.html_url || null,
        prerelease: Boolean(release.prerelease),
        asset: {
          name: safeFileName,
          size: Number(primaryAsset.size || 0),
          downloadUrl: primaryAsset.url || primaryAsset.browser_download_url,
          browserDownloadUrl: primaryAsset.browser_download_url || null,
        },
        fallbackAsset: fallbackAsset
          ? {
              name: path.basename(fallbackAsset.name),
              size: Number(fallbackAsset.size || 0),
              downloadUrl: fallbackAsset.url || fallbackAsset.browser_download_url,
            }
          : null,
        checksumAsset: checksumAsset
          ? {
              name: path.basename(checksumAsset.name),
              downloadUrl: checksumAsset.url || checksumAsset.browser_download_url,
            }
          : null,
      };

      const targetFile = path.join(this.updatesDir, releaseInfo.version, safeFileName);
      const alreadyDownloaded =
        previousAvailable?.version === releaseInfo.version &&
        this.state.downloadedFilePath === targetFile &&
        fs.existsSync(targetFile) &&
        Boolean(this.state.verifiedSha256);

      const nextState = this.updateState({
        status: alreadyDownloaded ? 'downloaded' : 'available',
        availableRelease: releaseInfo,
        lastCheckedAt: checkedAt,
        error: null,
      });

      // Thông báo qua Common NotificationService nếu có bản mới (với dedupeKey theo version)
      if (!alreadyDownloaded && this.notificationService) {
        void this.notificationService.notify({
          category: 'system',
          eventType: 'updater.available',
          level: 'info',
          title: `Có bản cập nhật mới v${releaseInfo.version}`,
          message: `Phiên bản hiện tại là v${this.currentVersion}. Mở Cài đặt để xem thay đổi và tải về.`,
          source: 'system',
          dedupeKey: `app-update:${releaseInfo.version}`,
          dedupeWindowMs: manual ? 0 : 12 * 60 * 60 * 1000,
          actionTarget: { surface: 'settings' },
          channels: ['in-app', 'os'],
        });
      }

      return nextState;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger?.warn?.('[AppUpdaterService] Kiểm tra cập nhật thất bại:', msg);
      return this.updateState({
        status: 'error',
        error: msg,
      });
    }
  }

  async downloadUpdate() {
    if (this.state.status === 'downloading') {
      return this.getState();
    }
    const releaseInfo = this.state.availableRelease;
    if (!releaseInfo?.asset?.downloadUrl) {
      throw new Error('Không có bản cập nhật nào để tải.');
    }

    const versionDir = path.join(this.updatesDir, releaseInfo.version);
    fs.mkdirSync(versionDir, { recursive: true });
    const targetPath = path.join(versionDir, path.basename(releaseInfo.asset.name));
    const partPath = `${targetPath}.part`;

    this.downloadAbortController = new AbortController();
    this.lastProgressEmitAt = 0;

    this.updateState({
      status: 'downloading',
      error: null,
      downloadedFilePath: null,
      verifiedSha256: null,
      progress: {
        percent: 0,
        bytesDownloaded: 0,
        totalBytes: releaseInfo.asset.size || 0,
        speedBytesPerSec: 0,
      },
    });

    try {
      const checksumsMap = await this.fetchChecksumsMap(releaseInfo.checksumAsset);
      const expectedSha256 = checksumsMap.get(releaseInfo.asset.name);
      if (!expectedSha256) {
        throw new Error(
          `Không tìm thấy mã SHA-256 cho "${releaseInfo.asset.name}" trong checksums.txt.`,
        );
      }

      const response = await this.fetchWithSafeRedirects(releaseInfo.asset.downloadUrl, {
        accept: 'application/octet-stream',
        signal: this.downloadAbortController.signal,
      });

      if (!response.ok) {
        throw new Error(`Tải gói cập nhật thất bại (HTTP ${response.status}).`);
      }

      const headerTotal = Number(response.headers?.get?.('content-length') || 0);
      const totalBytes = headerTotal > 0 ? headerTotal : releaseInfo.asset.size || 0;

      const hash = crypto.createHash('sha256');
      const writeStream = fs.createWriteStream(partPath, { mode: 0o600 });
      let bytesDownloaded = 0;
      const startedAt = Date.now();

      try {
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;

            const buf = Buffer.from(value);
            hash.update(buf);
            bytesDownloaded += buf.length;
            await new Promise((resolve, reject) => {
              writeStream.write(buf, (err) => (err ? reject(err) : resolve()));
            });

            const now = Date.now();
            if (now - this.lastProgressEmitAt >= DOWNLOAD_PROGRESS_THROTTLE_MS) {
              this.lastProgressEmitAt = now;
              const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
              const percent =
                totalBytes > 0
                  ? Math.min(99, Math.round((bytesDownloaded / totalBytes) * 100))
                  : 0;
              this.updateState({
                progress: {
                  percent,
                  bytesDownloaded,
                  totalBytes,
                  speedBytesPerSec: Math.round(bytesDownloaded / elapsedSec),
                },
              });
            }
          }
        } else {
          const buf = Buffer.from(await response.arrayBuffer());
          hash.update(buf);
          bytesDownloaded = buf.length;
          await new Promise((resolve, reject) => {
            writeStream.write(buf, (err) => (err ? reject(err) : resolve()));
          });
        }
      } finally {
        await new Promise((resolve) => writeStream.end(resolve));
      }

      const actualSha256 = hash.digest('hex').toLowerCase();
      if (actualSha256 !== expectedSha256) {
        fs.rmSync(partPath, { force: true });
        throw new Error(
          `Kiểm tra toàn vẹn SHA-256 thất bại cho ${releaseInfo.asset.name}. Tệp tải về đã bị hủy.`,
        );
      }

      fs.renameSync(partPath, targetPath);

      const doneState = this.updateState({
        status: 'downloaded',
        downloadedFilePath: targetPath,
        verifiedSha256: actualSha256,
        progress: {
          percent: 100,
          bytesDownloaded,
          totalBytes: totalBytes || bytesDownloaded,
          speedBytesPerSec: 0,
        },
        error: null,
      });

      if (this.notificationService) {
        void this.notificationService.notify({
          category: 'system',
          eventType: 'updater.downloaded',
          level: 'success',
          title: `Đã tải xong bản cập nhật v${releaseInfo.version}`,
          message: 'Đã xác thực SHA-256 thành công. Mở Cài đặt để cài đặt & khởi động lại.',
          source: 'system',
          dedupeKey: `app-update-ready:${releaseInfo.version}`,
          actionTarget: { surface: 'settings' },
          channels: ['in-app', 'os'],
        });
      }

      return doneState;
    } catch (error) {
      fs.rmSync(partPath, { force: true });
      const isAborted =
        this.downloadAbortController?.signal?.aborted ||
        error?.name === 'AbortError';
      if (isAborted) {
        return this.updateState({
          status: 'available',
          progress: null,
          error: null,
        });
      }
      const msg = error instanceof Error ? error.message : String(error);
      return this.updateState({
        status: 'error',
        progress: null,
        error: msg,
      });
    } finally {
      this.downloadAbortController = null;
    }
  }

  cancelDownload() {
    if (this.state.status === 'downloading' && this.downloadAbortController) {
      this.downloadAbortController.abort();
      return { cancelled: true };
    }
    return { cancelled: false };
  }

  async installAndRestart() {
    const owner = this.automationExecutionGuard?.getOwner?.();
    if (owner) {
      throw new Error(
        `Đang có tác vụ "${owner.kind}" chạy. Hãy chờ hoàn tất hoặc dừng tác vụ trước khi cập nhật ứng dụng.`,
      );
    }

    const filePath = this.state.downloadedFilePath;
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error('Chưa có tệp cập nhật hợp lệ đã tải xong.');
    }

    // Chế độ dev hoặc file là .dmg -> mở file/thư mục cho người dùng kiểm tra
    if (!this.isPackaged) {
      this.shell?.showItemInFolder?.(filePath);
      return {
        installed: false,
        mode: 'dev-opened-folder',
        filePath,
        message: 'Đang chạy ở chế độ Development — đã mở thư mục chứa bộ cài.',
      };
    }

    if (this.platform === 'win32') {
      const child = spawn(filePath, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
      setTimeout(() => {
        this.app?.quit?.();
      }, 250);
      return {
        installed: true,
        mode: 'win-installer',
        filePath,
      };
    }

    if (this.platform === 'darwin') {
      return this.installMacUpdate(filePath);
    }

    this.shell?.showItemInFolder?.(filePath);
    return {
      installed: false,
      mode: 'opened-in-folder',
      filePath,
    };
  }

  installMacUpdate(zipOrDmgPath) {
    const currentAppPath = resolveMacAppBundlePath(this.execPath);
    const isTranslocated = Boolean(
      currentAppPath && currentAppPath.includes('/AppTranslocation/'),
    );
    const parentDir = currentAppPath ? path.dirname(currentAppPath) : null;
    const isWritable = Boolean(parentDir && canWriteDirectory(parentDir));

    if (
      !zipOrDmgPath.endsWith('.zip') ||
      !currentAppPath ||
      isTranslocated ||
      !isWritable
    ) {
      this.shell?.openPath?.(zipOrDmgPath);
      return {
        installed: false,
        mode: 'mac-opened-file',
        filePath: zipOrDmgPath,
        message:
          'Không thể tự ghi đè ứng dụng từ vị trí hiện tại — đã mở gói cập nhật để bạn cài thủ công.',
      };
    }

    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-update-stage-'));
    execFileSync('ditto', ['-x', '-k', zipOrDmgPath, stagingDir], {
      stdio: 'ignore',
    });

    const appEntries = fs
      .readdirSync(stagingDir)
      .filter((name) => name.endsWith('.app'));
    if (appEntries.length === 0) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw new Error('Gói cập nhật macOS không chứa tệp .app hợp lệ.');
    }

    const stagedAppPath = path.join(stagingDir, appEntries[0]);
    const mcpEntry = path.join(
      stagedAppPath,
      'Contents',
      'Resources',
      'app.asar.unpacked',
      'electron',
      'mcp',
      'dps-mcp-server.cjs',
    );
    if (!fs.existsSync(mcpEntry)) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw new Error('Gói cập nhật thiếu thành phần nội bộ bắt buộc.');
    }

    try {
      execFileSync('codesign', ['--verify', '--deep', '--strict', stagedAppPath], {
        stdio: 'ignore',
      });
    } catch {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw new Error('Xác thực chữ ký gói .app mới thất bại.');
    }

    try {
      execFileSync('xattr', ['-cr', stagedAppPath], { stdio: 'ignore' });
    } catch {
      // Không chặn nếu xattr không có thuộc tính để xóa.
    }

    const scriptPath = path.join(stagingDir, 'apply-update.sh');
    const backupAppPath = `${currentAppPath}.backup-${Date.now()}`;
    const pid = process.pid;

    const scriptBody = `#!/bin/bash
set -e
PID=${pid}
TARGET_APP=${JSON.stringify(currentAppPath)}
STAGED_APP=${JSON.stringify(stagedAppPath)}
BACKUP_APP=${JSON.stringify(backupAppPath)}
STAGE_DIR=${JSON.stringify(stagingDir)}

for i in $(seq 1 60); do
  if ! kill -0 "$PID" 2>/dev/null; then
    break
  fi
  sleep 0.25
done

if [ -d "$TARGET_APP" ]; then
  mv "$TARGET_APP" "$BACKUP_APP"
fi

if mv "$STAGED_APP" "$TARGET_APP"; then
  rm -rf "$BACKUP_APP"
  xattr -cr "$TARGET_APP" 2>/dev/null || true
  open -n "$TARGET_APP"
else
  if [ -d "$BACKUP_APP" ] && [ ! -d "$TARGET_APP" ]; then
    mv "$BACKUP_APP" "$TARGET_APP"
  fi
  exit 1
fi

rm -rf "$STAGE_DIR"
`;
    fs.writeFileSync(scriptPath, scriptBody, { mode: 0o700 });

    const updaterProc = spawn('/bin/bash', [scriptPath], {
      detached: true,
      stdio: 'ignore',
    });
    updaterProc.unref();

    setTimeout(() => {
      this.app?.quit?.();
    }, 250);

    return {
      installed: true,
      mode: 'mac-self-replace',
      targetAppPath: currentAppPath,
    };
  }

  openDownloadedFolder() {
    const filePath = this.state.downloadedFilePath;
    if (filePath && fs.existsSync(filePath)) {
      this.shell?.showItemInFolder?.(filePath);
      return { opened: true, filePath };
    }
    return { opened: false, filePath: null };
  }

  ignoreCurrentUpdate() {
    const ver = this.state.availableRelease?.version || null;
    if (!ver) return this.getState();
    this.settingsStore.saveSettings({ ignoredVersion: ver });
    return this.updateState({
      status: 'up-to-date',
      availableRelease: null,
      error: null,
    });
  }

  getSettings() {
    return this.settingsStore.getPublicSettings();
  }

  saveSettings(patch = {}) {
    const updated = this.settingsStore.saveSettings(patch);
    this.domainEventBus?.emit?.({
      type: 'updater.settings.changed',
      origin: 'ui',
      actorId: 'user-ui',
      payload: { settings: updated },
    });
    return updated;
  }
}

module.exports = {
  AppUpdaterService,
  selectReleaseAssets,
  resolveMacAppBundlePath,
};
