'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const artifactsDirectory = path.join(root, 'artifacts');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const expectedVersion = manifest.version;
const productName = manifest.build.productName;

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-package-smoke-'));
const markerPath = path.join(scratch, 'ready.json');
const userDataDir = path.join(scratch, 'user-data');
let macAppBundle = null;

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || scratch,
    env: options.env || process.env,
    input: options.input,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    timeout: options.timeout || 60_000,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} failed with status ${result.status}: ${result.stderr?.trim() || result.stdout?.trim() || 'no output'}`,
    );
  }
  return result;
}

function findSingleArtifact(pattern, label) {
  if (!fs.existsSync(artifactsDirectory)) {
    throw new Error(`Artifacts directory does not exist: ${artifactsDirectory}`);
  }
  const matches = fs
    .readdirSync(artifactsDirectory)
    .filter((name) => pattern.test(name))
    .sort();
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly one ${label} in ${artifactsDirectory}; found ${matches.join(', ') || 'none'}`,
    );
  }
  return path.join(artifactsDirectory, matches[0]);
}

function windowsInstallLocation() {
  const guid = manifest.build.nsis.guid;
  const registryKey = `HKCU\\Software\\${guid}`;
  const result = spawnSync('reg.exe', ['query', registryKey, '/v', 'InstallLocation'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `Windows installer did not register ${registryKey}: ${result.stderr?.trim() || 'no output'}`,
    );
  }
  const match = result.stdout.match(/^\s*InstallLocation\s+REG_SZ\s+(.+?)\s*$/mi);
  if (!match || !path.win32.isAbsolute(match[1])) {
    throw new Error(`Windows installer registered an invalid InstallLocation: ${result.stdout.trim()}`);
  }
  return match[1];
}

function smokeEnvironment() {
  const env = {
    ...process.env,
    ELECTRON_ENABLE_LOGGING: '1',
    TMPDIR: scratch,
    DPS_USER_DATA_DIR: userDataDir,
    DPS_SMOKE_FILE: markerPath,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function verifyUnpackedMcpServer(mcpServerPath, bridgeFilePath) {
  if (!fs.existsSync(mcpServerPath)) {
    throw new Error(`Unpacked MCP server is missing: ${mcpServerPath}`);
  }
  const requests = [
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'smoke-test', version: '1.0.0' },
      },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    }),
  ].join('\n') + '\n';

  const result = runChecked(process.execPath, [mcpServerPath], {
    env: {
      ...process.env,
      DPS_MCP_BRIDGE_FILE: bridgeFilePath,
    },
    input: requests,
    timeout: 20_000,
  });

  const lines = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  const initResp = lines.find((item) => item.id === 1);
  const toolsResp = lines.find((item) => item.id === 2);
  if (!initResp?.result?.protocolVersion) {
    throw new Error(`MCP initialize failed: ${result.stdout}`);
  }
  const tools = toolsResp?.result?.tools;
  if (!Array.isArray(tools) || !tools.some((tool) => tool.name === 'dps_get_system_status')) {
    throw new Error(`MCP tools/list missing dps_get_system_status: ${result.stdout}`);
  }
}

try {
  let executable;
  let resourcesRoot;
  const env = smokeEnvironment();

  if (process.platform === 'darwin') {
    const archive = findSingleArtifact(/-mac-arm64\.zip$/, 'macOS arm64 archive');
    const stage = path.join(scratch, 'stage');
    fs.mkdirSync(stage);
    runChecked('ditto', ['-x', '-k', archive, stage]);
    macAppBundle = path.join(stage, `${productName}.app`);
    runChecked('codesign', ['--verify', '--deep', '--strict', macAppBundle]);
    executable = path.join(macAppBundle, 'Contents', 'MacOS', productName);
    resourcesRoot = path.join(macAppBundle, 'Contents', 'Resources');
  } else if (process.platform === 'win32') {
    const installer = findSingleArtifact(/-win-x64\.exe$/, 'Windows x64 installer');
    runChecked(installer, ['/S', '/currentuser'], { timeout: 120_000 });
    try {
      spawnSync('taskkill.exe', ['/F', '/IM', `${productName}.exe`], { windowsHide: true });
    } catch {}
    const installDir = windowsInstallLocation();
    executable = path.join(installDir, `${productName}.exe`);
    resourcesRoot = path.join(installDir, 'resources');
  } else {
    throw new Error(`Unsupported package smoke platform: ${process.platform}`);
  }

  if (!fs.existsSync(executable)) {
    throw new Error(`Packaged executable is missing: ${executable}`);
  }

  runChecked(executable, ['--smoke-test'], { env, timeout: 120_000 });

  if (!fs.existsSync(markerPath)) {
    throw new Error('Packaged app did not write its smoke readiness marker');
  }
  const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  if (
    marker.ok !== true ||
    marker.packaged !== true ||
    marker.version !== expectedVersion ||
    marker.platform !== process.platform ||
    marker.dbHealthy !== true ||
    marker.rendererErrors !== 0
  ) {
    throw new Error(`Unexpected packaged smoke marker: ${JSON.stringify(marker)}`);
  }

  const unpackedMcpServer = path.join(
    resourcesRoot,
    'app.asar.unpacked',
    'electron',
    'mcp',
    'dps-mcp-server.cjs',
  );
  verifyUnpackedMcpServer(
    unpackedMcpServer,
    marker.mcpBridgeFile || path.join(userDataDir, 'mcp-bridge.json'),
  );

  process.stdout.write(`PACKAGED_SMOKE_OK ${process.platform}/${process.arch} v${expectedVersion}\n`);
} finally {
  try {
    if (macAppBundle) {
      const launchServices =
        '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
      if (fs.existsSync(launchServices)) {
        spawnSync(launchServices, ['-u', macAppBundle], { encoding: 'utf8' });
        spawnSync(launchServices, ['-gc'], { encoding: 'utf8' });
      }
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
