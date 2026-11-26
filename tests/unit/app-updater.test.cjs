'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  compareSemver,
  isNewerVersion,
  parseChecksumsTxt,
  parseSemver,
} = require('../../electron/updater/semver-utils.cjs');
const {
  UpdaterSettingsStore,
} = require('../../electron/updater/updater-settings-store.cjs');
const {
  AppUpdaterService,
  selectReleaseAssets,
} = require('../../electron/updater/app-updater-service.cjs');
const { DomainEventBus } = require('../../electron/domain-event-bus.cjs');
const { AutomationExecutionGuard } = require('../../electron/automation-execution-guard.cjs');

test('semver-utils: parse, so sánh prerelease và parse checksums.txt', () => {
  assert.deepStrictEqual(parseSemver('v1.2.3-beta.1')?.normalized, '1.2.3-beta.1');
  assert.strictEqual(compareSemver('v1.2.0', '1.1.9'), 1);
  assert.strictEqual(compareSemver('1.2.0-beta.2', '1.2.0-beta.1'), 1);
  assert.strictEqual(compareSemver('1.2.0-beta.1', '1.2.0'), -1);
  assert.strictEqual(isNewerVersion('v1.1.0', '1.0.0'), true);
  assert.strictEqual(isNewerVersion('v1.0.0', '1.0.0'), false);

  const map = parseChecksumsTxt(
    [
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  daily-podcast-studio-1.2.0-mac-arm64.zip',
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb *daily-podcast-studio-1.2.0-win-x64.exe',
    ].join('\n'),
  );
  assert.strictEqual(
    map.get('daily-podcast-studio-1.2.0-mac-arm64.zip'),
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  );
  assert.strictEqual(
    map.get('daily-podcast-studio-1.2.0-win-x64.exe'),
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  );
});

test('UpdaterSettingsStore: mã hóa githubToken qua safeStorage và masking', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-upd-settings-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str) => Buffer.from(`ENC:${str}`, 'utf8'),
    decryptString: (buf) => buf.toString('utf8').slice(4),
  };

  const store = new UpdaterSettingsStore(tempRoot, { safeStorage: fakeSafeStorage });
  const pub = store.saveSettings({
    includePrerelease: true,
    githubToken: 'github_pat_1234567890abcd',
  });

  assert.strictEqual(pub.includePrerelease, true);
  assert.strictEqual(pub.hasGithubToken, true);
  assert.strictEqual(pub.githubTokenMasked, '••••abcd');
  assert.strictEqual(pub.githubToken, undefined);

  const raw = fs.readFileSync(path.join(tempRoot, 'updater-settings.json'), 'utf8');
  assert.ok(!raw.includes('github_pat_1234567890abcd'));

  const reloaded = new UpdaterSettingsStore(tempRoot, { safeStorage: fakeSafeStorage });
  assert.strictEqual(reloaded.getInternalSettings().githubToken, 'github_pat_1234567890abcd');

  reloaded.saveSettings({ clearGithubToken: true });
  assert.strictEqual(reloaded.getInternalSettings().githubToken, '');
});

test('AppUpdaterService: check, redirect an toàn, verify SHA-256, ignore và guard chặn cài đặt', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-upd-svc-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const settingsStore = new UpdaterSettingsStore(tempRoot);
  settingsStore.saveSettings({ githubToken: 'secret-gh-token' });

  const eventBus = new DomainEventBus({ logger: { info() {}, warn() {}, error() {} } });
  const guard = new AutomationExecutionGuard();
  const sentNotifications = [];
  const fakeNotifService = {
    async notify(payload) {
      sentNotifications.push(payload);
      return { id: 'ntf-1' };
    },
  };

  const zipPayload = Buffer.from('FAKE_MAC_ZIP_BINARY_CONTENT_v1.2.0', 'utf8');
  const validSha256 = crypto.createHash('sha256').update(zipPayload).digest('hex');

  const releaseJson = {
    tag_name: 'v1.2.0',
    name: 'v1.2.0',
    body: '### Có gì mới\n- Hỗ trợ thông báo',
    published_at: '2026-11-26T00:00:00Z',
    html_url: 'https://github.com/huytvdev22/dailypodstudio/releases/tag/v1.2.0',
    prerelease: false,
    draft: false,
    assets: [
      {
        name: 'daily-podcast-studio-1.2.0-mac-arm64.zip',
        size: zipPayload.length,
        url: 'https://api.github.com/repos/huytvdev22/dailypodstudio/releases/assets/101',
        browser_download_url:
          'https://github.com/huytvdev22/dailypodstudio/releases/download/v1.2.0/daily-podcast-studio-1.2.0-mac-arm64.zip',
      },
      {
        name: 'daily-podcast-studio-1.2.0-mac-arm64.dmg',
        size: 1234,
        url: 'https://api.github.com/repos/huytvdev22/dailypodstudio/releases/assets/102',
      },
      {
        name: 'daily-podcast-studio-1.2.0-win-x64.exe',
        size: 5678,
        url: 'https://api.github.com/repos/huytvdev22/dailypodstudio/releases/assets/103',
      },
      {
        name: 'checksums.txt',
        size: 120,
        url: 'https://api.github.com/repos/huytvdev22/dailypodstudio/releases/assets/104',
      },
    ],
  };

  // Kiểm tra asset selector cho cả mac & win
  const macPick = selectReleaseAssets(releaseJson, { platform: 'darwin', arch: 'arm64' });
  assert.strictEqual(macPick.primaryAsset.name, 'daily-podcast-studio-1.2.0-mac-arm64.zip');
  const winPick = selectReleaseAssets(releaseJson, { platform: 'win32', arch: 'x64' });
  assert.strictEqual(winPick.primaryAsset.name, 'daily-podcast-studio-1.2.0-win-x64.exe');

  let checksumToServe = `${validSha256}  daily-podcast-studio-1.2.0-mac-arm64.zip\n`;
  let cdnAuthHeaderSeen = false;

  const mockFetch = async (url, init = {}) => {
    const strUrl = String(url);
    if (strUrl.endsWith('/releases/latest')) {
      assert.strictEqual(init.headers?.Authorization, 'Bearer secret-gh-token');
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        async json() {
          return releaseJson;
        },
      };
    }
    if (strUrl.endsWith('/assets/104')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        async text() {
          return checksumToServe;
        },
      };
    }
    if (strUrl.endsWith('/assets/101')) {
      return {
        ok: false,
        status: 302,
        headers: new Headers({
          location: 'https://objects.githubusercontent.com/signed-zip-payload',
        }),
      };
    }
    if (strUrl.includes('objects.githubusercontent.com')) {
      if (init.headers?.Authorization) {
        cdnAuthHeaderSeen = true;
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': String(zipPayload.length) }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(zipPayload);
            controller.close();
          },
        }),
      };
    }
    throw new Error(`Unexpected fetch URL: ${strUrl}`);
  };

  const shownFolders = [];
  const updater = new AppUpdaterService({
    userDataPath: tempRoot,
    settingsStore,
    currentVersion: '1.1.0',
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: false,
    shell: { showItemInFolder: (p) => shownFolders.push(p) },
    domainEventBus: eventBus,
    notificationService: fakeNotifService,
    automationExecutionGuard: guard,
    fetchImpl: mockFetch,
    logger: { info() {}, warn() {}, error() {} },
  });

  // 1. Check bản mới -> available + gửi notification
  const checked = await updater.checkForUpdates({ manual: false });
  assert.strictEqual(checked.status, 'available');
  assert.strictEqual(checked.availableRelease.version, '1.2.0');
  assert.strictEqual(sentNotifications.length, 1);
  assert.deepStrictEqual(sentNotifications[0].actionTarget, { surface: 'settings' });

  // 2. Download thành công & không leak GitHub token sang domain CDN redirect
  const downloaded = await updater.downloadUpdate();
  assert.strictEqual(downloaded.error, null);
  assert.strictEqual(downloaded.status, 'downloaded');
  assert.strictEqual(downloaded.verifiedSha256, validSha256);
  assert.strictEqual(cdnAuthHeaderSeen, false);
  assert.ok(fs.existsSync(downloaded.downloadedFilePath));

  // 3. AutomationExecutionGuard bận -> chặn installAndRestart
  const lease = guard.acquire({
    projectId: 'proj-1',
    projectDirectory: tempRoot,
    kind: 'workflow-graph:1',
  });
  await assert.rejects(
    () => updater.installAndRestart(),
    /Đang có tác vụ/,
  );
  lease.release();

  // 4. Dev mode install -> mở thư mục tải
  const devInstall = await updater.installAndRestart();
  assert.strictEqual(devInstall.mode, 'dev-opened-folder');
  assert.strictEqual(shownFolders.length, 1);

  // 5. Sai SHA-256 -> từ chối và xóa file
  checksumToServe =
    '0000000000000000000000000000000000000000000000000000000000000000  daily-podcast-studio-1.2.0-mac-arm64.zip\n';
  updater.updateState({ status: 'available', downloadedFilePath: null, verifiedSha256: null });
  const badDownload = await updater.downloadUpdate();
  assert.strictEqual(badDownload.status, 'error');
  assert.match(badDownload.error, /SHA-256/);

  // 6. Bỏ qua phiên bản -> auto-check trả up-to-date
  await updater.checkForUpdates({ manual: true });
  updater.ignoreCurrentUpdate();
  const afterIgnore = await updater.checkForUpdates({ manual: false });
  assert.strictEqual(afterIgnore.status, 'up-to-date');
});
