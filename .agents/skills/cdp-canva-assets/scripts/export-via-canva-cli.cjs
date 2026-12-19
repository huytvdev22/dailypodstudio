'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveCanvaBinary() {
  const candidates = [
    process.env.CANVA_CLI_BIN,
    'canva',
    '/Users/huytv/.local/bin/canva',
    '/Users/huytv/.local/share/node/bin/canva',
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
      return bin;
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    'Không tìm thấy @canva/cli (`canva`). Cài bằng: npm install -g @canva/cli@latest rồi chạy `canva login`.'
  );
}

function runCanvaJson(canvaBin, subArgs, { input, profile } = {}) {
  const fullArgs = [...subArgs];
  if (profile) {
    fullArgs.push('--profile', String(profile));
  }
  let stdout = '';
  try {
    stdout = execFileSync(canvaBin, fullArgs, {
      input,
      encoding: 'utf8',
      stdio: [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    const out = String(err.stdout || '').trim();
    const errText = String(err.stderr || '').trim();
    if (out.startsWith('{')) {
      const parsed = JSON.parse(out);
      const code = parsed?.error?.code || 'CLI_ERROR';
      const msg = parsed?.error?.message || err.message;
      const status = parsed?.meta?.status ?? '';
      throw new Error(`Canva CLI error [${code}]${status ? ` (HTTP ${status})` : ''}: ${msg}`);
    }
    throw new Error(`Canva CLI failed: ${errText || err.message}`);
  }

  const trimmed = stdout.trim();
  const parsed = JSON.parse(trimmed);
  if (!parsed || parsed.ok !== true) {
    const code = parsed?.error?.code || 'API_ERROR';
    const msg = parsed?.error?.message || 'Unknown Canva API error';
    const status = parsed?.meta?.status ?? '';
    throw new Error(`Canva API error [${code}]${status ? ` (HTTP ${status})` : ''}: ${msg}`);
  }
  return parsed.data;
}

function buildImageFormat(ext, width, height, pageNumber, { jpgQuality, exportQuality }) {
  if (ext === 'png') {
    return {
      type: 'png',
      export_quality: exportQuality,
      lossless: true,
      width,
      height,
      pages: [pageNumber],
    };
  }
  if (ext === 'jpg' || ext === 'jpeg') {
    return {
      type: 'jpg',
      quality: jpgQuality,
      width,
      height,
      pages: [pageNumber],
    };
  }
  throw new Error(`Định dạng ảnh không hỗ trợ: ${ext} (chỉ dùng jpg hoặc png).`);
}

function extractJob(data) {
  if (data && data.job && typeof data.job === 'object') return data.job;
  if (data && typeof data === 'object' && ('status' in data || 'id' in data)) return data;
  throw new Error('Phản hồi Canva Exports API không đúng cấu trúc mong đợi (thiếu job).');
}

async function createAndWaitExport(canvaBin, body, label, { profile, timeoutMs }) {
  const createdData = runCanvaJson(
    canvaBin,
    ['api', 'exports', 'create', '--body', '-'],
    { input: JSON.stringify(body), profile }
  );
  let job = extractJob(createdData);
  const jobId = job.id;
  if (!jobId) {
    throw new Error(`Không nhận được export job ID cho "${label}".`);
  }

  const deadline = Date.now() + timeoutMs;
  let delayMs = 1500;
  while (job.status === 'in_progress') {
    if (Date.now() >= deadline) {
      throw new Error(`Export job "${label}" (id=${jobId}) vẫn đang in_progress sau ${Math.round(timeoutMs / 1000)}s.`);
    }
    await sleep(delayMs);
    delayMs = Math.min(Math.round(delayMs * 1.5), 8000);
    const pollData = runCanvaJson(canvaBin, ['api', 'exports', 'get', jobId], { profile });
    job = extractJob(pollData);
  }

  if (job.status !== 'success') {
    const code = job?.error?.code || 'EXPORT_FAILED';
    const msg = job?.error?.message || `status=${job.status}`;
    throw new Error(`Export "${label}" (id=${jobId}) thất bại [${code}]: ${msg}`);
  }

  const urls = Array.isArray(job.urls) ? job.urls : [];
  if (urls.length === 0) {
    throw new Error(`Export "${label}" (id=${jobId}) thành công nhưng không trả về URL tải xuống.`);
  }
  return { jobId, url: urls[0] };
}

function normalizeExt(raw, fallback) {
  const v = String(raw || fallback).replace(/^\./, '').toLowerCase();
  return v === 'jpeg' ? 'jpg' : v;
}

function parsePositiveInt(raw, fallback, label) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${label} phải là số nguyên dương (nhận: ${raw}).`);
  }
  return n;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const designId = args['design-id'];
  const outDir = args['out-dir'];
  if (!designId || !outDir) {
    console.error(
      'Usage: node export-via-canva-cli.cjs --design-id <id> --out-dir <episodeDir> ' +
        '[--format <png|jpg>] [--thum-ext <png|jpg>] [--bg-ext <png|jpg>] ' +
        '[--thumb-page 1] [--bg-page 2] [--jpg-quality 90] [--mp4-quality horizontal_1080p] ' +
        '[--export-quality pro] [--skip-mp4] [--profile <name>] [--timeout-sec 180] [--dry-run]'
    );
    process.exit(1);
  }

  const defaultExt = normalizeExt(args.format, 'png');
  const thumExt = normalizeExt(args['thum-ext'], defaultExt);
  const bgExt = normalizeExt(args['bg-ext'], defaultExt);
  const thumbPage = parsePositiveInt(args['thumb-page'], 1, '--thumb-page');
  const bgPage = parsePositiveInt(args['bg-page'], 2, '--bg-page');
  const jpgQuality = parsePositiveInt(args['jpg-quality'], 90, '--jpg-quality');
  const mp4Quality = String(args['mp4-quality'] || 'horizontal_1080p');
  const exportQuality = String(args['export-quality'] || 'pro');
  const timeoutMs = parsePositiveInt(args['timeout-sec'], 180, '--timeout-sec') * 1000;
  const profile = args.profile ? String(args.profile) : undefined;
  const skipMp4 = Boolean(args['skip-mp4']);

  const jobs = [
    {
      key: 'thum',
      formatType: thumExt,
      body: {
        design_id: designId,
        format: buildImageFormat(thumExt, 1280, 720, thumbPage, { jpgQuality, exportQuality }),
      },
    },
    {
      key: 'background',
      formatType: bgExt,
      body: {
        design_id: designId,
        format: buildImageFormat(bgExt, 1920, 1080, bgPage, { jpgQuality, exportQuality }),
      },
    },
  ];
  if (!skipMp4) {
    jobs.push({
      key: 'bgVideo',
      formatType: 'mp4',
      body: {
        design_id: designId,
        format: {
          type: 'mp4',
          quality: mp4Quality,
          export_quality: exportQuality,
          pages: [bgPage],
        },
      },
    });
  }

  const canvaBin = resolveCanvaBinary();

  if (args['dry-run']) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          canvaBin,
          designId,
          outDir: path.resolve(outDir),
          profile: profile || null,
          jobs,
        },
        null,
        2
      )
    );
    return;
  }

  // Kiểm tra định dạng khả dụng trước khi tạo export job
  const formatsData = runCanvaJson(
    canvaBin,
    ['api', 'designs', 'list-export-formats', designId],
    { profile }
  );
  const availableFormats = formatsData?.formats || {};
  const unsupported = [];
  for (const job of jobs) {
    if (!availableFormats[job.formatType]) {
      unsupported.push(`${job.key}:${job.formatType}`);
    }
  }
  if (unsupported.length > 0) {
    throw new Error(
      `Design ${designId} không hỗ trợ định dạng yêu cầu: ${unsupported.join(', ')}. ` +
        `Các định dạng khả dụng: ${Object.keys(availableFormats).join(', ') || '(trống)'}.`
    );
  }

  const results = {};
  const exportJobIds = {};
  for (const job of jobs) {
    const res = await createAndWaitExport(canvaBin, job.body, job.key, { profile, timeoutMs });
    results[job.key] = res.url;
    exportJobIds[job.key] = res.jobId;
  }

  const downloadScript = path.join(__dirname, 'download-exports.cjs');
  if (!fs.existsSync(downloadScript)) {
    throw new Error(`Thiếu script download-exports.cjs tại: ${downloadScript}`);
  }

  const dlArgs = [
    downloadScript,
    '--out-dir',
    outDir,
    '--thum-ext',
    thumExt,
    '--bg-ext',
    bgExt,
    '--thum-url',
    results.thum,
    '--bg-img-url',
    results.background,
  ];
  if (!skipMp4 && results.bgVideo) {
    dlArgs.push('--bg-mp4-url', results.bgVideo);
  }

  const dlStdout = execFileSync(process.execPath, dlArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const downloadReport = JSON.parse(dlStdout);

  console.log(
    JSON.stringify(
      {
        designId,
        via: 'canva-cli',
        exportJobIds,
        downloadReport,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
