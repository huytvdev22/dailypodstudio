'use strict';

const fs = require('fs');
const path = require('path');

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

async function uploadSingleFile(filePath, uploadUrl) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Upload file does not exist: ${filePath}`);
  }
  const body = fs.readFileSync(filePath);
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`Canva upload failed (${res.status}) for ${path.basename(filePath)}: ${text}`);
  }
  return {
    status: res.status,
    bytes: body.length,
    mediaId: parsed.mediaId || parsed.id || null,
    file: path.resolve(filePath),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  let jobs = [];
  if (args['jobs-json']) {
    const raw = JSON.parse(fs.readFileSync(args['jobs-json'], 'utf8'));
    if (Array.isArray(raw)) {
      jobs = raw;
    } else {
      jobs = Object.entries(raw).map(([name, val]) => ({ name, ...val }));
    }
  } else if (args.file && args.url) {
    jobs = [{ name: args.name || 'asset', file: args.file, url: args.url }];
  } else {
    console.error('Usage: node upload-to-canva.cjs --jobs-json <jobs.json> [--out <uploaded-assets.json>] OR --file <path> --url <uploadUrl> [--name <key>]');
    process.exit(1);
  }

  const results = {};
  for (const job of jobs) {
    if (!job.file || !job.url) {
      throw new Error(`Invalid upload job entry for "${job.name}": requires file and url`);
    }
    results[job.name] = await uploadSingleFile(job.file, job.url);
  }

  const jsonStr = JSON.stringify(results, null, 2);
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, jsonStr, 'utf8');
  }
  console.log(jsonStr);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
