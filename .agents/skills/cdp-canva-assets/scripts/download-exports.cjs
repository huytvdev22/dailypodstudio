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

function inspectImageDimensions(filePath) {
  const out = execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const w = out.match(/pixelWidth:\s*(\d+)/);
  const h = out.match(/pixelHeight:\s*(\d+)/);
  return {
    width: w ? Number(w[1]) : null,
    height: h ? Number(h[1]) : null,
  };
}

function inspectMp4Metadata(filePath) {
  const buf = fs.readFileSync(filePath);
  let durationSec = null;
  const mvhdIdx = buf.indexOf('mvhd');
  if (mvhdIdx >= 0 && mvhdIdx + 36 <= buf.length) {
    const version = buf[mvhdIdx + 4];
    const timescale = version === 0 ? buf.readUInt32BE(mvhdIdx + 16) : buf.readUInt32BE(mvhdIdx + 24);
    const duration = version === 0 ? buf.readUInt32BE(mvhdIdx + 20) : Number(buf.readBigUInt64BE(mvhdIdx + 28));
    if (timescale > 0) {
      durationSec = Number((duration / timescale).toFixed(3));
    }
  }

  let width = null;
  let height = null;
  let pos = 0;
  while ((pos = buf.indexOf('tkhd', pos)) >= 0) {
    const ver = buf[pos + 4];
    const off = ver === 0 ? pos + 80 : pos + 92;
    if (off + 8 <= buf.length) {
      const w = buf.readUInt32BE(off) / 65536;
      const h = buf.readUInt32BE(off + 4) / 65536;
      if (w > 0 && h > 0) {
        width = Math.round(w);
        height = Math.round(h);
        break;
      }
    }
    pos += 4;
  }

  return { width, height, durationSec };
}

async function downloadToFile(url, destPath) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download ${path.basename(destPath)}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) {
    throw new Error(`Downloaded empty file for ${path.basename(destPath)}`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  return buf.length;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = args['out-dir'];
  if (!outDir) {
    console.error('Usage: node download-exports.cjs --out-dir <episodeDir> [--thum-url <url>] [--bg-img-url <url> | --bg-jpg-url <url>] [--bg-mp4-url <url>] [--format <png|jpg>] [--thum-ext <png|jpg>] [--bg-ext <png|jpg>]');
    process.exit(1);
  }

  const defaultExt = String(args.format || 'png').replace(/^\./, '').toLowerCase();
  const thumExt = String(args['thum-ext'] || defaultExt).replace(/^\./, '').toLowerCase();
  const bgExt = String(args['bg-ext'] || defaultExt).replace(/^\./, '').toLowerCase();
  const bgImgUrl = args['bg-img-url'] || args['bg-jpg-url'];

  const jobs = [
    { key: 'thum', url: args['thum-url'], filename: `thum.${thumExt}`, type: 'image', expectW: 1280, expectH: 720 },
    { key: 'background', url: bgImgUrl, filename: `background.${bgExt}`, type: 'image', expectW: 1920, expectH: 1080 },
    { key: 'bgVideo', url: args['bg-mp4-url'], filename: 'cdp background.mp4', type: 'mp4', expectW: 1920, expectH: 1080 },
  ].filter((j) => Boolean(j.url));

  if (jobs.length === 0) {
    throw new Error('Provide at least one export URL (--thum-url, --bg-jpg-url/--bg-img-url, or --bg-mp4-url)');
  }

  const report = { outDir: path.resolve(outDir), files: {}, allPassed: true };
  for (const job of jobs) {
    const dest = path.join(outDir, job.filename);
    const bytes = await downloadToFile(job.url, dest);
    const meta = job.type === 'image' ? inspectImageDimensions(dest) : inspectMp4Metadata(dest);
    const dimsOk = meta.width === job.expectW && meta.height === job.expectH;
    const durOk = job.type !== 'mp4' || (typeof meta.durationSec === 'number' && meta.durationSec > 0);
    const passed = dimsOk && durOk;
    if (!passed) report.allPassed = false;

    report.files[job.key] = {
      path: path.resolve(dest),
      bytes,
      ...meta,
      passed,
    };
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.allPassed) process.exit(2);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
