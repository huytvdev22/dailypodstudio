#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function parseArgs(argv) {
  const opts = {
    dir: null,
    mp4: null,
    wav: null,
    windowTitle: 'cdp',
    session: 'clipchamp',
    pid: null,
    skipClear: false,
    skipImport: false,
    skipTrim: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir') opts.dir = argv[++i];
    else if (arg === '--mp4') opts.mp4 = argv[++i];
    else if (arg === '--wav') opts.wav = argv[++i];
    else if (arg === '--window-title') opts.windowTitle = argv[++i];
    else if (arg === '--session') opts.session = argv[++i];
    else if (arg === '--pid') opts.pid = Number(argv[++i]);
    else if (arg === '--skip-clear') opts.skipClear = true;
    else if (arg === '--skip-import') opts.skipImport = true;
    else if (arg === '--skip-trim') opts.skipTrim = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log([
        'Usage: node scripts/clipchamp-cua.cjs [options]',
        '',
        'Options:',
        '  --dir <path>           Episode folder containing .mp4 and .WAV files (searched recursively)',
        '  --mp4 <path>           Explicit path to .mp4 file',
        '  --wav <path>           Explicit path to .WAV/.wav file',
        '  --window-title <str>   Clipchamp window title (default: cdp)',
        '  --session <name>       cua-driver session name (default: clipchamp)',
        '  --pid <number>         Brave Browser PID (auto-detected if omitted)',
        '  --skip-clear           Keep existing media in the side panel',
        '  --skip-import          Skip importing files into the side panel',
        '  --skip-trim            Skip splitting/deleting trailing Audio visualizer tail',
        '  --dry-run              Only print detected PID, window, files, and timeline state',
      ].join('\n'));
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function nfc(str) {
  return String(str || '').normalize('NFC');
}

function cua(tool, args) {
  const out = execFileSync('cua-driver', ['call', tool, JSON.stringify(args)], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.trim() ? JSON.parse(out) : {};
}

function tryCua(tool, args) {
  try {
    return { ok: true, data: cua(tool, args) };
  } catch (err) {
    const stderr = err && err.stderr ? String(err.stderr).trim() : '';
    const stdout = err && err.stdout ? String(err.stdout).trim() : '';
    return { ok: false, error: stdout || stderr || err.message };
  }
}

function findBravePid() {
  const out = execFileSync('pgrep', ['-x', 'Brave Browser'], { encoding: 'utf8' }).trim();
  const pid = Number(out.split(/\s+/)[0]);
  if (!Number.isFinite(pid) || pid <= 0) {
    throw new Error('Could not find Brave Browser PID. Pass --pid <number>.');
  }
  return pid;
}

function listWindows(pid) {
  const res = cua('list_windows', { pid });
  return Array.isArray(res.windows) ? res.windows : [];
}

function findClipchampWindow(pid, expectedTitle) {
  const windows = listWindows(pid);
  const exact = windows.find((w) => w.is_on_screen && w.title === expectedTitle);
  if (exact) return exact;
  const partial = windows.find(
    (w) => w.is_on_screen && nfc(w.title).toLowerCase().includes(nfc(expectedTitle).toLowerCase()),
  );
  if (partial) return partial;
  throw new Error(
    `Could not find on-screen window matching "${expectedTitle}" on PID ${pid}. Available: ${windows
      .filter((w) => w.is_on_screen)
      .map((w) => `${w.window_id}:${w.title}`)
      .join(', ')}`,
  );
}

function getWindowState(pid, windowId, session, maxElements = 800) {
  return cua('get_window_state', {
    pid,
    window_id: windowId,
    include_accessibility_tree: true,
    include_screenshot: false,
    max_elements: maxElements,
    session,
  });
}

function findFilesRecursive(rootDir, extLower, results = []) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      findFilesRecursive(full, extLower, results);
    } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === extLower) {
      results.push(full);
    }
  }
  return results;
}

function resolveMediaFiles(opts) {
  let mp4 = opts.mp4 ? path.resolve(opts.mp4) : null;
  let wav = opts.wav ? path.resolve(opts.wav) : null;
  if (opts.dir) {
    const dir = path.resolve(opts.dir);
    if (!mp4) {
      const mp4s = findFilesRecursive(dir, '.mp4');
      if (mp4s.length === 0) throw new Error(`No .mp4 file found under ${dir}`);
      mp4 = mp4s[0];
    }
    if (!wav) {
      const wavs = findFilesRecursive(dir, '.wav');
      if (wavs.length === 0) throw new Error(`No .wav/.WAV file found under ${dir}`);
      wav = wavs[0];
    }
  }
  if (!opts.skipImport) {
    if (!mp4 || !fs.existsSync(mp4)) throw new Error(`Missing .mp4 file: ${mp4}`);
    if (!wav || !fs.existsSync(wav)) throw new Error(`Missing .WAV file: ${wav}`);
  }
  return { mp4, wav };
}

function sliceSection(treeMarkdown, marker, maxLines = 70) {
  const lines = String(treeMarkdown || '').split('\n');
  const idx = lines.findIndex((l) => nfc(l).includes(nfc(marker)));
  if (idx < 0) return [];
  return lines.slice(idx, idx + maxLines);
}

function clearOldMedia(pid, windowId, session) {
  console.log('[1/4] Clearing existing media in side panel...');
  for (let round = 0; round < 10; round += 1) {
    const s = getWindowState(pid, windowId, session);
    const panel = sliceSection(s.tree_markdown, 'Thanh bên nội dung', 60);
    const moreLine = panel.find((l) => nfc(l).includes('AXPopUpButton "Tùy chọn khác"'));
    if (!moreLine) {
      console.log(`  Done clearing media (checked ${round + 1} time(s)).`);
      return;
    }
    const m = moreLine.match(/\[(\d+)\]/);
    if (!m) break;
    const tok = `${s.snapshot_id}:${m[1]}`;
    console.log(`  Opening menu (${tok})...`);
    cua('click', { element_token: tok, delivery_mode: 'foreground', session });
    sleep(500);

    const sMenu = getWindowState(pid, windowId, session);
    const deleteLine = String(sMenu.tree_markdown || '')
      .split('\n')
      .find((l) => /AXMenuItem\s+"X[oó]a"/i.test(nfc(l)));
    if (!deleteLine) {
      throw new Error('Could not find "Xóa" menu item after clicking "Tùy chọn khác".');
    }
    const md = deleteLine.match(/\[(\d+)\]/);
    cua('click', { element_token: `${sMenu.snapshot_id}:${md[1]}`, session });
    sleep(500);

    const sConfirm = getWindowState(pid, windowId, session);
    const confirmLine = String(sConfirm.tree_markdown || '')
      .split('\n')
      .find((l) => nfc(l).includes('AXButton "Có, loại bỏ"'));
    if (confirmLine) {
      const mc = confirmLine.match(/\[(\d+)\]/);
      cua('click', { element_token: `${sConfirm.snapshot_id}:${mc[1]}`, session });
      sleep(800);
    }
  }
}

function waitForWindow(predicate, pid, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = listWindows(pid).find(predicate);
    if (found) return found;
    sleep(300);
  }
  return null;
}

function importFileViaOpenDialog(pid, windowId, session, filePath) {
  console.log(`  Importing: ${path.basename(filePath)}`);
  const s = getWindowState(pid, windowId, session);
  const panel = sliceSection(s.tree_markdown, 'Thanh bên nội dung', 30);
  const importLine = panel.find((l) => nfc(l).includes('AXButton "Nhập phương tiện"'));
  if (!importLine) throw new Error('Could not find "Nhập phương tiện" button.');
  const mi = importLine.match(/\[(\d+)\]/);
  cua('click', {
    element_token: `${s.snapshot_id}:${mi[1]}`,
    delivery_mode: 'foreground',
    session,
  });

  const openWin = waitForWindow((w) => w.is_on_screen && w.title === 'Open', pid, 8000);
  if (!openWin) throw new Error('macOS Open dialog did not appear.');

  cua('hotkey', {
    pid,
    window_id: openWin.window_id,
    keys: ['cmd', 'shift', 'g'],
    delivery_mode: 'foreground',
    session,
  });

  const gotoWin = waitForWindow(
    (w) => w.is_on_screen && w.title === '' && w.bounds && w.bounds.width >= 400 && w.bounds.width <= 500,
    pid,
    6000,
  );
  if (!gotoWin) throw new Error('Go to Folder sheet did not appear.');

  const sGoto = getWindowState(pid, gotoWin.window_id, session, 100);
  const fieldMatch = String(sGoto.tree_markdown || '').match(/\[(\d+)\] AXTextField.*PathTextField/);
  if (!fieldMatch) throw new Error('Could not find PathTextField in Go to Folder sheet.');
  cua('set_value', {
    element_token: `${sGoto.snapshot_id}:${fieldMatch[1]}`,
    value: filePath,
    session,
  });
  cua('press_key', {
    pid,
    window_id: gotoWin.window_id,
    key: 'return',
    delivery_mode: 'foreground',
    session,
  });
  sleep(1000);

  const sOpen = getWindowState(pid, openWin.window_id, session, 500);
  const okMatch = String(sOpen.tree_markdown || '').match(/\[(\d+)\] AXButton "Open".*OKButton/);
  if (!okMatch) throw new Error('Could not find Open button (OKButton) in Open dialog.');
  cua('click', { element_token: `${sOpen.snapshot_id}:${okMatch[1]}`, session });
  sleep(1500);

  // Poll until AXProgressIndicator disappears in side panel
  for (let i = 0; i < 60; i += 1) {
    const sAfter = getWindowState(pid, windowId, session);
    const panelText = sliceSection(sAfter.tree_markdown, 'Thanh bên nội dung', 45).join('\n');
    if (!panelText.includes('AXProgressIndicator')) {
      console.log(`  Imported successfully (poll ${i + 1}).`);
      return;
    }
    sleep(2500);
  }
  throw new Error(`Timed out waiting for import of ${path.basename(filePath)}`);
}

function addMediaToTimeline(pid, windowId, session, extRegex, label) {
  const s = getWindowState(pid, windowId, session);
  const lines = String(s.tree_markdown || '').split('\n');
  const addLine = lines.find(
    (l) => nfc(l).includes('AXButton "Thêm ') && nfc(l).includes('vào dòng thời gian"') && extRegex.test(nfc(l)),
  );
  if (!addLine) throw new Error(`Could not find timeline add button for ${label}`);
  const m = addLine.match(/\[(\d+)\]/);
  console.log(`  Adding ${label} to timeline (${s.snapshot_id}:${m[1]})...`);
  cua('click', {
    element_token: `${s.snapshot_id}:${m[1]}`,
    delivery_mode: 'foreground',
    session,
  });
  sleep(1500);
}

function closeGapOnAudioRow(pid, windowId, session) {
  const s = getWindowState(pid, windowId, session);
  const lines = String(s.tree_markdown || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (nfc(lines[i]).includes('AXRow "Xóa khoảng cách này Âm thanh.')) {
      for (let j = i + 1; j < Math.min(i + 5, lines.length); j += 1) {
        const m = lines[j].match(/\[(\d+)\] AXButton "Xóa khoảng cách này"/);
        if (m) {
          console.log(`  Closing leading gap on Audio track (${s.snapshot_id}:${m[1]})...`);
          cua('click', {
            element_token: `${s.snapshot_id}:${m[1]}`,
            delivery_mode: 'foreground',
            session,
          });
          sleep(1200);
          return;
        }
      }
    }
  }
  console.log('  No leading gap found on Audio track (already aligned).');
}

function muteVideoTrack(pid, windowId, session) {
  const s = getWindowState(pid, windowId, session);
  const lines = String(s.tree_markdown || '').split('\n');
  const muteLine = lines.find(
    (l) => nfc(l).includes('AXButton "Tắt tiếng âm thanh ') && /\.mp4"/i.test(nfc(l)),
  );
  if (!muteLine) {
    console.log('  Video track already muted (or mute button not found).');
    return;
  }
  const m = muteLine.match(/\[(\d+)\]/);
  console.log(`  Muting video track (${s.snapshot_id}:${m[1]})...`);
  cua('click', {
    element_token: `${s.snapshot_id}:${m[1]}`,
    delivery_mode: 'foreground',
    session,
  });
  sleep(1000);
}

function parseTrackSegments(treeMarkdown, trackNumber) {
  const regex = new RegExp(
    `Đang theo dõi ${trackNumber}\\.[^"\n]*?Thời gian bắt đầu lúc ([\\d.]+) giây\\. Thời lượng là ([\\d.]+) giây`,
    'g',
  );
  const seen = new Set();
  const segments = [];
  let match;
  while ((match = regex.exec(nfc(treeMarkdown))) !== null) {
    const start = Number(match[1]);
    const duration = Number(match[2]);
    const key = `${start}:${duration}`;
    if (!seen.has(key)) {
      seen.add(key);
      segments.push({ start, duration });
    }
  }
  return segments;
}

function trimAudioVisualizerTail(pid, windowId, session) {
  const s = getWindowState(pid, windowId, session);
  const videoSegs = parseTrackSegments(s.tree_markdown, 2);
  const vizSegs = parseTrackSegments(s.tree_markdown, 1);
  if (!videoSegs.length || !vizSegs.length) {
    console.log('  Skipping Audio visualizer trim (missing track 1 or track 2 segments).');
    return;
  }
  const videoEnd = videoSegs[0].start + videoSegs[0].duration;
  const vizEnd = vizSegs[0].start + vizSegs[0].duration;
  if (vizSegs.length === 1 && vizEnd <= videoEnd + 0.5) {
    console.log(`  Audio visualizer already matches video end (${vizEnd.toFixed(2)}s <= ${videoEnd.toFixed(2)}s).`);
    return;
  }

  console.log(`  Trimming Audio visualizer tail (${vizEnd.toFixed(2)}s -> ${videoEnd.toFixed(2)}s)...`);
  const lines = String(s.tree_markdown || '').split('\n');
  const textLine = lines.find((l) => nfc(l).includes('Đang theo dõi 1. Thời gian bắt đầu lúc'));
  if (textLine) {
    const m = textLine.match(/\[(\d+)\]/);
    if (m) {
      // Click may report unverifiable AXSelected transition on Clipchamp timeline, so allow fallback
      tryCua('click', {
        element_token: `${s.snapshot_id}:${m[1]}`,
        delivery_mode: 'foreground',
        session,
      });
      sleep(400);
    }
  }

  cua('press_key', { pid, window_id: windowId, key: 'return', delivery_mode: 'foreground', session });
  sleep(600);

  const sAfterSplit = getWindowState(pid, windowId, session);
  const vizAfter = parseTrackSegments(sAfterSplit.tree_markdown, 1);
  if (vizAfter.length >= 2) {
    console.log('  Split succeeded; deleting trailing segment with backspace...');
    cua('press_key', { pid, window_id: windowId, key: 'backspace', delivery_mode: 'foreground', session });
    sleep(1000);
  } else {
    console.log('  Split did not produce 2 segments on Track 1; skipping backspace for safety.');
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pid = opts.pid || findBravePid();
  const win = findClipchampWindow(pid, opts.windowTitle);
  const { mp4, wav } = resolveMediaFiles(opts);

  console.log('Clipchamp cua-driver automation');
  console.log(`  PID: ${pid}`);
  console.log(`  Window: ${win.window_id} (${win.title})`);
  console.log(`  MP4: ${mp4 || '(skipped)'}`);
  console.log(`  WAV: ${wav || '(skipped)'}`);

  if (opts.dryRun) {
    const s = getWindowState(pid, win.window_id, opts.session);
    console.log(`  Snapshot: ${s.snapshot_id}`);
    console.log('  Track 1 (Audio visualizer):', parseTrackSegments(s.tree_markdown, 1));
    console.log('  Track 2 (Video):', parseTrackSegments(s.tree_markdown, 2));
    console.log('  Track 3 (Audio):', parseTrackSegments(s.tree_markdown, 3));
    return;
  }

  if (!opts.skipClear) {
    clearOldMedia(pid, win.window_id, opts.session);
  }
  if (!opts.skipImport) {
    console.log('[2/4] Importing new media...');
    importFileViaOpenDialog(pid, win.window_id, opts.session, mp4);
    importFileViaOpenDialog(pid, win.window_id, opts.session, wav);
  }

  console.log('[3/4] Building timeline...');
  addMediaToTimeline(pid, win.window_id, opts.session, /\.mp4/i, '.mp4');
  addMediaToTimeline(pid, win.window_id, opts.session, /\.wav/i, '.WAV');
  closeGapOnAudioRow(pid, win.window_id, opts.session);
  muteVideoTrack(pid, win.window_id, opts.session);

  if (!opts.skipTrim) {
    console.log('[4/4] Trimming Audio visualizer...');
    trimAudioVisualizerTail(pid, win.window_id, opts.session);
  }

  const finalState = getWindowState(pid, win.window_id, opts.session);
  console.log('Done! Final timeline snapshot:', finalState.snapshot_id);
  console.log('  Track 1 (Audio visualizer):', parseTrackSegments(finalState.tree_markdown, 1));
  console.log('  Track 2 (Video):', parseTrackSegments(finalState.tree_markdown, 2));
  console.log('  Track 3 (Audio):', parseTrackSegments(finalState.tree_markdown, 3));
}

main();
