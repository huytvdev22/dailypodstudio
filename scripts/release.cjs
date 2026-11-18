#!/usr/bin/env node
'use strict';

/**
 * Release & Version Manager cho Daily Podcast Studio.
 * Kiểm tra verify, đồng bộ version trong package.json + package-lock.json,
 * tạo commit tiếng Việt và gắn tag vX.Y.Z để kích hoạt GitHub Actions Release.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: options.inherit ? 'inherit' : 'pipe',
    env: {
      ...process.env,
      ...(options.env || {}),
    },
  });
}

function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || '',
  };
}

function bumpVersion(current, spec) {
  if (['patch', 'minor', 'major'].includes(spec)) {
    const parsed = parseSemver(current);
    if (!parsed) throw new Error(`Version hiện tại không hợp lệ: ${current}`);
    if (spec === 'major') return `${parsed.major + 1}.0.0`;
    if (spec === 'minor') return `${parsed.major}.${parsed.minor + 1}.0`;
    return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
  }
  if (!parseSemver(spec)) {
    throw new Error(
      `Tham số version không hợp lệ: "${spec}". Dùng patch | minor | major | X.Y.Z[-prerelease]`,
    );
  }
  return spec;
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const skipVerify = args.includes('--skip-verify');
  const push = args.includes('--push');
  const spec = args.find((arg) => !arg.startsWith('--'));

  if (!spec) {
    console.error(
      'Cách dùng: node scripts/release.cjs <patch|minor|major|X.Y.Z> [--push] [--dry-run] [--skip-verify]',
    );
    process.exit(1);
  }

  const status = run('git', ['status', '--porcelain']).trim();
  if (status && !dryRun) {
    throw new Error('Working tree đang có thay đổi chưa commit. Hãy commit hoặc stash trước khi release.');
  }

  const pkgPath = path.join(ROOT_DIR, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const oldVersion = pkg.version;
  const newVersion = bumpVersion(oldVersion, spec);
  const tagName = `v${newVersion}`;

  const existingTag = run('git', ['tag', '--list', tagName]).trim();
  if (existingTag) {
    throw new Error(`Tag ${tagName} đã tồn tại.`);
  }

  console.log(`Phát hành: ${oldVersion} -> ${newVersion} (${tagName})${dryRun ? ' [DRY RUN]' : ''}`);

  if (!skipVerify) {
    console.log('Đang chạy kiểm chứng tổng thể (ENFORCE_CSS_MODULES=1 npm run verify)...');
    if (!dryRun) {
      run('npm', ['run', 'verify'], {
        inherit: true,
        env: { ENFORCE_CSS_MODULES: '1' },
      });
    }
  }

  if (dryRun) {
    console.log('[DRY RUN] Hoàn tất mô phỏng, không ghi file hay tạo tag.');
    return;
  }

  run('npm', ['version', newVersion, '--no-git-tag-version'], { inherit: true });
  run('git', ['add', 'package.json', 'package-lock.json'], { inherit: true });
  run('git', ['commit', '-m', `Phát hành phiên bản ${tagName}`], { inherit: true });
  run('git', ['tag', '-a', tagName, '-m', `Phát hành ${tagName}`], { inherit: true });

  console.log(`Đã tạo commit và tag ${tagName}.`);
  if (push) {
    run('git', ['push', 'origin', 'HEAD', tagName], { inherit: true });
    console.log(`Đã đẩy branch và tag ${tagName} lên origin.`);
  } else {
    console.log(`Chạy lệnh sau để kích hoạt GitHub Actions Release:\n  git push origin HEAD ${tagName}`);
  }
}

try {
  main();
} catch (error) {
  console.error(`[release] Lỗi: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
