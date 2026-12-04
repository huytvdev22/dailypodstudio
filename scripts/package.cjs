'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const electronBuilderCli = require.resolve('electron-builder/out/cli/cli.js', { paths: [root] });

const requested = process.argv[2];
const nativeTarget =
  process.platform === 'darwin'
    ? '--mac'
    : process.platform === 'win32'
      ? '--win'
      : null;

const target = requested || nativeTarget;
if (!['--mac', '--win'].includes(target)) {
  throw new Error(`Unsupported packaging target: ${requested || process.platform}`);
}
if (target !== nativeTarget) {
  throw new Error(
    `Cross-packaging ${target} from ${process.platform}/${process.arch} is disabled. ` +
      'Build macOS Apple Silicon on macOS and Windows x64 on Windows.',
  );
}

const env = { ...process.env };
// GitHub Actions passes empty strings for unset secrets; electron-builder treats empty CSC_LINK as cwd.
for (const key of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) {
  if (typeof env[key] === 'string' && env[key].trim() === '') {
    delete env[key];
  }
}
if (!env.CSC_LINK && !env.CSC_NAME) {
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
}

const builderArgs = [
  electronBuilderCli,
  target,
  target === '--mac' ? '--arm64' : '--x64',
  '--publish',
  'never',
];

if (target === '--mac' && !env.CSC_LINK && !env.CSC_NAME) {
  builderArgs.push('--config.mac.identity=-');
}

const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-package-'));
const artifactsDirectory = path.join(root, 'artifacts');

function runChecked(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} failed with status ${result.status ?? 'unknown'}`);
  }
}

function assertUnpackedResources(resourcesRoot, expectedTarget) {
  const mcpServerPath = path.join(
    resourcesRoot,
    'app.asar.unpacked',
    'electron',
    'mcp',
    'dps-mcp-server.cjs',
  );
  const prebuildFile =
    expectedTarget === '--win' ? 'win32-x64.node' : 'darwin-arm64.node';
  const sqlitePrebuildPath = path.join(
    resourcesRoot,
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3',
    'prebuilds',
    prebuildFile,
  );
  if (!fs.existsSync(mcpServerPath)) {
    throw new Error(`Missing unpacked MCP server: ${mcpServerPath}`);
  }
  if (!fs.existsSync(sqlitePrebuildPath)) {
    throw new Error(
      `Missing unpacked better-sqlite3 prebuild: ${sqlitePrebuildPath}`,
    );
  }
}

function verifyPackagedMacArchive() {
  const archives = fs
    .readdirSync(staging)
    .filter((name) => /-mac-arm64\.zip$/.test(name));
  if (archives.length !== 1) {
    throw new Error(
      `Expected exactly one macOS arm64 ZIP for verification; found ${archives.join(', ') || 'none'}`,
    );
  }
  const verificationRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-mac-verify-'));
  try {
    runChecked('ditto', ['-x', '-k', path.join(staging, archives[0]), verificationRoot]);
    const appBundle = path.join(verificationRoot, `${manifest.build.productName}.app`);
    runChecked('codesign', ['--verify', '--deep', '--strict', appBundle]);
    assertUnpackedResources(
      path.join(appBundle, 'Contents', 'Resources'),
      '--mac',
    );
  } finally {
    fs.rmSync(verificationRoot, { recursive: true, force: true });
  }
}

try {
  runChecked(process.execPath, [
    ...builderArgs,
    `--config.directories.output=${staging}`,
  ]);

  if (target === '--mac') {
    verifyPackagedMacArchive();
  } else {
    const winUnpacked = path.join(staging, 'win-unpacked', 'resources');
    assertUnpackedResources(winUnpacked, '--win');
  }

  fs.mkdirSync(artifactsDirectory, { recursive: true });
  for (const entry of fs.readdirSync(artifactsDirectory, { withFileTypes: true })) {
    if (entry.isFile() && /\.(?:dmg|exe|zip|blockmap)$/i.test(entry.name)) {
      fs.rmSync(path.join(artifactsDirectory, entry.name), { force: true });
    }
  }

  const artifacts = fs
    .readdirSync(staging, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:dmg|exe|zip|blockmap)$/i.test(entry.name));

  if (!artifacts.some((entry) => /\.(?:dmg|exe|zip)$/i.test(entry.name))) {
    throw new Error(`electron-builder produced no distributable artifact in ${staging}`);
  }

  for (const artifact of artifacts) {
    fs.copyFileSync(
      path.join(staging, artifact.name),
      path.join(artifactsDirectory, artifact.name),
    );
  }

  process.stdout.write(
    `PACKAGED_OK ${target} -> ${artifacts.map((a) => a.name).join(', ')}\n`,
  );
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
