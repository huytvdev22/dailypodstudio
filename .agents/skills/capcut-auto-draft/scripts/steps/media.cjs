'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  AUDIO_EXTS,
  EDITOR_FRAME,
  log,
  sleep,
  cuaCallRaw,
  cuaCall,
  listCapCutWindows,
  bringWindowToFront,
} = require('../cua-helpers.cjs');
const {
  getEditorSnapshotWithImage,
  getElementBoxInScreenshot,
  findMediaTrackLockTargets,
  detectTextTrackLockYs,
  detectTracksByHeaderPixels,
  setTrackLockState,
} = require('./timeline.cjs');

function normalizeEditorFrame(pid, editorWin, session) {
  const b = editorWin.bounds;
  if (Math.abs(b.width - EDITOR_FRAME.width) > 4 || Math.abs(b.height - EDITOR_FRAME.height) > 4) {
    log(`Chuẩn hóa kích thước Editor về ${EDITOR_FRAME.width}x${EDITOR_FRAME.height}...`);
    cuaCallRaw('set_window_frame', { pid, window_id: editorWin.window_id, ...EDITOR_FRAME, session }, { allowFail: true });
    sleep(500);
  }
  bringWindowToFront(pid, editorWin.window_id, session);
  cuaCall('get_window_state', {
    pid,
    window_id: editorWin.window_id,
    include_screenshot: true,
    include_accessibility_tree: false,
    session,
  });
}

function findWindowByTitle(pid, title) {
  return listCapCutWindows(pid).find((w) => w.is_on_screen && w.title === title) || null;
}

function findGoToSheet(pid, openWindowId, session) {
  const wins = listCapCutWindows(pid).filter(
    (w) =>
      w.is_on_screen &&
      w.window_id !== openWindowId &&
      w.title === '' &&
      w.bounds &&
      w.bounds.width >= 300 &&
      w.bounds.height >= 40 &&
      w.bounds.height <= 400
  );
  for (const w of wins) {
    const st = cuaCallRaw(
      'get_window_state',
      { pid, window_id: w.window_id, include_screenshot: false, max_elements: 10, session },
      { allowFail: true }
    );
    if (st.ok && st.parsed && (st.parsed.tree_markdown || '').includes('GoToWindow')) {
      return w;
    }
  }
  return null;
}

/**
 * Tạo symlink ASCII /tmp/cc_in -> targetDir, mở Go to Folder (Cmd+Shift+G),
 * triple-click + Backspace + type_text('/tmp/cc_in') + Return để NSOpenPanel điều hướng tới targetDir.
 * Caller chịu trách nhiệm dọn /tmp/cc_in trong finally nếu cần.
 */
function navigateOpenPanelToDirViaSymlink(pid, openWin, targetDir, session) {
  const absDir = path.resolve(targetDir);
  const symlinkPath = '/tmp/cc_in';
  try {
    fs.rmSync(symlinkPath, { force: true });
  } catch (_) {}
  fs.symlinkSync(absDir, symlinkPath);

  bringWindowToFront(pid, openWin.window_id, session);
  cuaCall('hotkey', {
    pid,
    window_id: openWin.window_id,
    keys: ['cmd', 'shift', 'g'],
    delivery_mode: 'foreground',
    session,
  });

  let gotoWin = null;
  const gotoDeadline = Date.now() + 5000;
  while (Date.now() < gotoDeadline) {
    sleep(300);
    gotoWin = findGoToSheet(pid, openWin.window_id, session);
    if (gotoWin) break;
  }
  if (!gotoWin) {
    throw new Error('Không thấy sheet Go to Folder mở ra sau Cmd+Shift+G.');
  }

  execFileSync('open', ['-a', 'CapCut']);
  sleep(300);
  const screen = cuaCall('get_screen_size', {});
  const desk = cuaCall('get_desktop_state', { session });
  const clickX = Math.round(((gotoWin.bounds.x + 80) * desk.screenshot_width) / screen.width);
  const clickY = Math.round(((gotoWin.bounds.y + 18) * desk.screenshot_height) / screen.height);

  cuaCall('click', { scope: 'desktop', x: clickX, y: clickY, count: 3, session });
  sleep(150);
  cuaCall('press_key', { scope: 'desktop', key: 'backspace', session });
  sleep(150);
  cuaCall('type_text', { scope: 'desktop', text: symlinkPath, session });
  sleep(350);
  cuaCall('press_key', { scope: 'desktop', key: 'return', session });

  sleep(700);
  if (findGoToSheet(pid, openWin.window_id, session)) {
    cuaCallRaw('press_key', { scope: 'desktop', key: 'return', session }, { allowFail: true });
    sleep(700);
  }
  if (findGoToSheet(pid, openWin.window_id, session)) {
    throw new Error(`Sheet Go to Folder không đóng sau khi nhập "${symlinkPath}" -> "${absDir}".`);
  }
}

/**
 * Dùng chung cho mọi hộp thoại NSOpenPanel cần chọn toàn bộ file trong thư mục (Import audio, Import SRT, ...).
 */
function openPanelSelectAllAndImport(pid, openWin, targetDir, session) {
  const symlinkPath = '/tmp/cc_in';
  try {
    navigateOpenPanelToDirViaSymlink(pid, openWin, targetDir, session);

    log('Chọn toàn bộ file trong thư mục và bấm Import...');
    bringWindowToFront(pid, openWin.window_id, session);
    cuaCall('run_steps', {
      pid,
      window_id: openWin.window_id,
      delivery_mode: 'foreground',
      delay_ms: 350,
      session,
      steps: [
        { hotkey: { keys: ['cmd', 'a'] } },
        { click: { role: 'button', name: 'Import' } },
      ],
    });

    const closeDeadline = Date.now() + 8000;
    while (Date.now() < closeDeadline) {
      sleep(400);
      if (!findWindowByTitle(pid, 'Open')) break;
    }
    if (findWindowByTitle(pid, 'Open')) {
      throw new Error('Hộp thoại Open không đóng sau khi bấm Import.');
    }
  } finally {
    try {
      fs.unlinkSync(symlinkPath);
    } catch (_) {}
  }
}

function importAudioFolderAndAddToTimeline(pid, editorWindowId, audioDir, session) {
  const absDir = path.resolve(audioDir);
  const audioFiles = fs
    .readdirSync(absDir)
    .filter((f) => !f.startsWith('.') && AUDIO_EXTS.has(path.extname(f).toLowerCase()))
    .sort();
  log(`Chuẩn bị import ${audioFiles.length} file audio từ "${absDir}": ${audioFiles.join(', ')}`);

  bringWindowToFront(pid, editorWindowId, session);
  cuaCall('click', {
    pid,
    window_id: editorWindowId,
    x: 168,
    y: 95,
    delivery_mode: 'foreground',
    session,
  });

  let openWin = null;
  const openDeadline = Date.now() + 8000;
  while (Date.now() < openDeadline) {
    sleep(400);
    openWin = findWindowByTitle(pid, 'Open');
    if (openWin) break;
  }
  if (!openWin) {
    throw new Error('Không thấy hộp thoại Open mở ra sau khi click nút Import.');
  }
  log(`Hộp thoại Open đã mở (window_id=${openWin.window_id}).`);

  openPanelSelectAllAndImport(pid, openWin, absDir, session);
  sleep(1200);

  log('Kéo thả các file audio vừa import xuống Timeline theo thứ tự...');
  bringWindowToFront(pid, editorWindowId, session);
  cuaCall('drag', {
    pid,
    window_id: editorWindowId,
    from_x: 210,
    from_y: 230,
    to_x: 280,
    to_y: 675,
    duration_ms: 800,
    steps: 25,
    delivery_mode: 'foreground',
    session,
  });
  sleep(1000);
  log('Đã thả các file audio xuống Timeline.');
}

function findFileTokenInOpenPanelTree(treeMarkdown, baseName) {
  const normBase = baseName.normalize('NFC').toLowerCase();
  const lines = (treeMarkdown || '').split('\n');
  let lastRowToken = null;

  for (const line of lines) {
    const rowMatch = line.match(/\[(\d+)\]\s+AX(?:Row|Cell|OutlineRow|StaticText|TextField)\b/);
    if (rowMatch && /\bAX(?:Row|Cell|OutlineRow)\b/.test(line)) {
      lastRowToken = rowMatch[1];
    }
    const normLine = line.normalize('NFC').toLowerCase();
    if (normLine.includes(normBase)) {
      const ownToken = line.match(/\[(\d+)\]/);
      if (ownToken) return ownToken[1];
      if (lastRowToken) return lastRowToken;
    }
  }
  return null;
}

function selectSingleFileInOpenPanel(pid, openWin, baseName, session) {
  const normVariants = Array.from(new Set([baseName, baseName.normalize('NFC'), baseName.normalize('NFD')]));

  for (let pass = 1; pass <= 2; pass++) {
    // 1. Đọc cây AX của Open window (kèm query trước, rồi đọc rộng hơn)
    for (const q of [baseName, undefined]) {
      const st = cuaCallRaw(
        'get_window_state',
        {
          pid,
          window_id: openWin.window_id,
          include_screenshot: true,
          include_accessibility_tree: true,
          ...(q ? { query: q } : {}),
          max_elements: 250,
          timeout_ms: 3500,
          session,
        },
        { allowFail: true }
      );
      if (st.ok && st.parsed) {
        const token = findFileTokenInOpenPanelTree(st.parsed.tree_markdown, baseName);
        if (token && st.parsed.snapshot_id) {
          const elementToken = `${st.parsed.snapshot_id}:${token}`;
          log(`  Chọn file "${baseName}" qua AX element_token=${elementToken}...`);
          bringWindowToFront(pid, openWin.window_id, session);
          const clk = cuaCallRaw(
            'click',
            { pid, window_id: openWin.window_id, element_token: elementToken, delivery_mode: 'foreground', session },
            { allowFail: true }
          );
          if (clk.ok) return true;
        }

        // Thử verify_state theo value_contains / label_contains trên Open window
        if (st.parsed.window_bounds && st.parsed.screenshot_width && st.parsed.screenshot_height) {
          for (const variant of normVariants) {
            for (const selectorField of ['value_contains', 'label_contains', 'title_contains']) {
              const v = cuaCallRaw(
                'verify_state',
                {
                  pid,
                  window_id: openWin.window_id,
                  stable_samples: 1,
                  timeout_ms: 1200,
                  session,
                  expect: [{ element: { selector: { [selectorField]: variant }, exists: true } }],
                },
                { allowFail: true }
              );
              const obsRaw = v.ok && v.parsed && v.parsed.predicates && v.parsed.predicates[0] && v.parsed.predicates[0].observed_json;
              if (obsRaw) {
                const obs = JSON.parse(obsRaw);
                if (obs.frame) {
                  const b = st.parsed.window_bounds;
                  const cx = Math.round(((obs.frame.x + obs.frame.w / 2 - b.x) * st.parsed.screenshot_width) / b.width);
                  const cy = Math.round(((obs.frame.y + obs.frame.h / 2 - b.y) * st.parsed.screenshot_height) / b.height);
                  log(`  Chọn file "${baseName}" tại (${cx}, ${cy}) [${selectorField}]...`);
                  bringWindowToFront(pid, openWin.window_id, session);
                  cuaCall('click', { pid, window_id: openWin.window_id, x: cx, y: cy, delivery_mode: 'foreground', session });
                  return true;
                }
              }
            }
          }
        }
      }
    }

    if (pass === 1) {
      log(`  Chưa thấy "${baseName}" trong vùng hiển thị đầu của Open, cuộn danh sách xuống...`);
      const snap = cuaCallRaw(
        'get_window_state',
        { pid, window_id: openWin.window_id, include_screenshot: true, include_accessibility_tree: false, session },
        { allowFail: true }
      );
      const sw = (snap.ok && snap.parsed && snap.parsed.screenshot_width) || 820;
      const sh = (snap.ok && snap.parsed && snap.parsed.screenshot_height) || 500;
      bringWindowToFront(pid, openWin.window_id, session);
      cuaCallRaw(
        'scroll',
        {
          pid,
          window_id: openWin.window_id,
          x: Math.round(sw * 0.55),
          y: Math.round(sh * 0.45),
          direction: 'down',
          amount: 8,
          delivery_mode: 'foreground',
          session,
        },
        { allowFail: true }
      );
      sleep(450);
    }
  }
  return false;
}

/**
 * Mở Go to Folder (Cmd+Shift+G) vào thư mục gốc thông qua symlink ASCII /tmp/cc_in
 * (tránh lỗi Telex/chặn Cmd+V trên NSOpenPanel), chọn đúng 1 file theo tên rồi bấm Import.
 */
function openPanelSelectSingleFileAndImport(pid, openWin, absFilePath, session) {
  const targetPath = path.resolve(absFilePath);
  const targetDir = path.dirname(targetPath);
  const baseName = path.basename(targetPath);
  const symlinkPath = '/tmp/cc_in';

  try {
    navigateOpenPanelToDirViaSymlink(pid, openWin, targetDir, session);
    sleep(600);

    const selected = selectSingleFileInOpenPanel(pid, openWin, baseName, session);
    if (!selected) {
      throw new Error(`Không tìm thấy dòng file "${baseName}" trong hộp thoại Open tại "${targetDir}".`);
    }
    sleep(300);

    log(`Xác nhận bấm Import file "${baseName}"...`);
    bringWindowToFront(pid, openWin.window_id, session);
    sleep(200);
    cuaCall('run_steps', {
      pid,
      window_id: openWin.window_id,
      delivery_mode: 'foreground',
      delay_ms: 250,
      session,
      steps: [{ click: { role: 'button', name: 'Import' } }],
    });

    const closeDeadline = Date.now() + 10000;
    while (Date.now() < closeDeadline) {
      sleep(400);
      if (!findWindowByTitle(pid, 'Open')) return;
    }
    throw new Error(`Hộp thoại Open không đóng sau khi bấm Import file "${baseName}".`);
  } finally {
    try {
      fs.unlinkSync(symlinkPath);
    } catch (_) {}
  }
}

function closeOpenPanelIfOpen(pid, session) {
  for (let i = 0; i < 2; i++) {
    const openWin = findWindowByTitle(pid, 'Open');
    if (!openWin) return;
    const gotoWin = findGoToSheet(pid, openWin.window_id, session);
    if (gotoWin) {
      cuaCallRaw('press_key', { scope: 'desktop', key: 'escape', session }, { allowFail: true });
      sleep(350);
    }
    cuaCallRaw('bring_to_front', { pid, window_id: openWin.window_id, session }, { allowFail: true });
    cuaCallRaw(
      'press_key',
      { pid, window_id: openWin.window_id, key: 'escape', delivery_mode: 'foreground', session },
      { allowFail: true }
    );
    sleep(400);
  }
}

/**
 * Quét vùng danh sách Media Library (x=140..440, y=132..405) trả về tâm thẻ ở DƯỚI CÙNG.
 * Khi import file mới (hoặc chọn file đã import), CapCut cuộn danh sách xuống đáy nên
 * thẻ mục tiêu luôn nằm ở dải thẻ cuối cùng.
 */
function findBottomMostMediaCardPoint(rgba) {
  if (!rgba) return { cx: 260, cy: 362, source: 'bottom_slot_fallback' };
  const { width, height, data } = rgba;
  const xMin = 140;
  const xMax = Math.min(width - 1, 440);
  const yMin = 132;
  const yMax = Math.min(height - 1, 405);

  const cardRows = [];
  for (let y = yMin; y <= yMax; y++) {
    let nonBg = 0;
    for (let x = xMin; x <= xMax; x++) {
      const i = (y * width + x) * 4;
      if (Math.max(data[i], data[i + 1], data[i + 2]) > 48) nonBg++;
    }
    if (nonBg >= 80) cardRows.push(y);
  }

  if (cardRows.length === 0) {
    return { cx: 260, cy: 362, source: 'bottom_slot_fallback' };
  }

  const bands = [];
  let bs = cardRows[0];
  let bp = cardRows[0];
  for (let i = 1; i < cardRows.length; i++) {
    if (cardRows[i] - bp > 4) {
      bands.push({ top: bs, bottom: bp, h: bp - bs + 1 });
      bs = cardRows[i];
    }
    bp = cardRows[i];
  }
  bands.push({ top: bs, bottom: bp, h: bp - bs + 1 });

  const validBands = bands.filter((b) => b.h >= 28);
  const lastBand = validBands.length > 0 ? validBands[validBands.length - 1] : bands[bands.length - 1];
  return {
    cx: 260,
    cy: Math.round((lastBand.top + lastBand.bottom) / 2),
    source: 'bottom_most_card',
  };
}

/**
 * Định vị thẻ media vừa import: ưu tiên viền chọn màu cyan (nếu có),
 * sau đó chọn dải thẻ dưới cùng sau khi cuộn Media Library xuống đáy.
 */
function findNewlyImportedMediaCardPoint(rgba) {
  if (!rgba) {
    return { cx: 260, cy: 362, source: 'bottom_slot_fallback' };
  }
  const { width, height, data } = rgba;
  const xMin = 132;
  const xMax = Math.min(width - 1, 448);
  const yMin = 132;
  const yMax = Math.min(height - 1, 410);

  const cyanRows = [];
  for (let y = yMin; y <= yMax; y++) {
    let minX = xMax + 1;
    let maxX = -1;
    let count = 0;
    for (let x = xMin; x <= xMax; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r < 95 && g > 170 && b > 180 && b - r > 85) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (count >= 10 && maxX - minX >= 40) {
      cyanRows.push({ y, minX, maxX, count });
    }
  }

  if (cyanRows.length > 0) {
    const groups = [];
    let cur = [cyanRows[0]];
    for (let i = 1; i < cyanRows.length; i++) {
      if (cyanRows[i].y - cyanRows[i - 1].y <= 60) {
        cur.push(cyanRows[i]);
      } else {
        groups.push(cur);
        cur = [cyanRows[i]];
      }
    }
    groups.push(cur);

    for (const g of groups) {
      const top = g[0].y;
      const bottom = g[g.length - 1].y;
      if (bottom - top >= 28) {
        const minX = Math.min(...g.map((r) => r.minX));
        const maxX = Math.max(...g.map((r) => r.maxX));
        return {
          cx: Math.round((minX + maxX) / 2),
          cy: Math.round((top + bottom) / 2),
          source: 'cyan_selection',
        };
      }
    }
  }

  return findBottomMostMediaCardPoint(rgba);
}

function getTimelineTreeState(pid, editorWindowId, session) {
  return cuaCall('get_window_state', {
    pid,
    window_id: editorWindowId,
    include_screenshot: false,
    max_elements: 1200,
    timeout_ms: 5000,
    session,
  });
}

function getTotalProgressText(treeMarkdown) {
  const m = (treeMarkdown || '').match(/totalProgress\|([0-9:]+)/);
  return m ? m[1] : '';
}

function extractLabelsFromTree(treeMarkdown, labelRegex) {
  const labels = [];
  const seen = new Set();
  const globalRegex = new RegExp(labelRegex.source, labelRegex.flags.includes('g') ? labelRegex.flags : `${labelRegex.flags}g`);
  for (const m of (treeMarkdown || '').matchAll(globalRegex)) {
    const label = m[1];
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function findVideoRightEdgeByPixels(rgba, videoY) {
  if (!rgba || !videoY) return null;
  const { width, height, data } = rgba;
  const yStart = Math.max(0, videoY - 12);
  const yEnd = Math.min(height - 1, videoY + 14);
  for (let x = width - 45; x >= 175; x--) {
    let hit = 0;
    for (let y = yStart; y <= yEnd; y++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx > 78 || mx - mn > 18) hit++;
    }
    if (hit >= 5) return x;
  }
  return null;
}

function findAudioEndXByPixels(rgba, audioY) {
  if (!rgba || !audioY) return null;
  const { width, height, data } = rgba;
  // Quét mép trên track Audio để hạn chế bị widget EditPilot góc dưới phải che
  const yStart = Math.max(0, audioY - 10);
  const yEnd = Math.min(height - 1, audioY + 8);
  for (let x = width - 45; x >= 175; x--) {
    // Tránh vùng nổi EditPilot ở góc dưới phải (x >= 1200, y >= 700)
    if (x >= 1195 && yEnd >= 700) continue;
    let blueHit = 0;
    for (let y = yStart; y <= yEnd; y++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const b = data[i + 2];
      if (b - r > 30 && b > 80) blueHit++;
    }
    if (blueHit >= 4) return x;
  }
  return null;
}

function getLastClipBoxFast(pid, editorWindowId, labelRegex, snap, session, fallbackEdgeFn, trackY) {
  const st = getTimelineTreeState(pid, editorWindowId, session);
  const labels = extractLabelsFromTree(st.tree_markdown, labelRegex);
  const totalProgress = getTotalProgressText(st.tree_markdown);

  let box = null;
  if (labels.length > 0) {
    const lastLabel = labels[labels.length - 1];
    box = getElementBoxInScreenshot(pid, editorWindowId, lastLabel, snap, session);
    if (box) {
      return { box: { label: lastLabel, ...box }, labels, totalProgress };
    }
  }

  // Fallback pixel trong 2ms nếu verify_state timeout
  const pxRight = fallbackEdgeFn ? fallbackEdgeFn(snap.rgba, trackY) : null;
  if (pxRight && pxRight > 180) {
    const cy = trackY || 661;
    return {
      box: {
        label: labels[labels.length - 1] || 'pixel_fallback_clip',
        left: Math.max(175, pxRight - 40),
        right: pxRight,
        top: cy - 12,
        bottom: cy + 12,
        cx: Math.max(175, pxRight - 20),
        cy,
      },
      labels,
      totalProgress,
    };
  }
  return { box: null, labels, totalProgress };
}

function appendMediaFilesToVideoTrack(pid, editorWindowId, filePaths, opts, session) {
  const pathsToAdd = filePaths || [];
  const shouldExtend = Boolean(opts && opts.extendLastVideo);
  if (pathsToAdd.length === 0 && !shouldExtend) return;

  const initSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
  const initState = getTimelineTreeState(pid, editorWindowId, session);
  const initialTotalProgress = getTotalProgressText(initState.tree_markdown);
  log(`Tổng thời lượng dự án ban đầu (totalProgress): ${initialTotalProgress || 'không đọc được'}`);

  const { videoY, targets } = findMediaTrackLockTargets(
    pid,
    editorWindowId,
    initSnap.bounds,
    initSnap.screenshotHeight,
    session,
    initSnap.rgba
  );
  const headerScan = detectTracksByHeaderPixels(initSnap.rgba);
  const textTrackYs = headerScan.textYs.length > 0 ? headerScan.textYs : detectTextTrackLockYs(initSnap.rgba, videoY, 510);
  const firstAudioTarget = targets.find((t) => t.kind === 'audio');
  const audioY = firstAudioTarget ? firstAudioTarget.y : null;

  // Khóa toàn bộ Audio & Text tracks; chỉ mở khóa duy nhất Main Video track
  for (const t of targets) {
    if (t.kind === 'audio') {
      setTrackLockState(pid, editorWindowId, t.y, true, session, { clickOffsets: [3, 0, 2, -2] });
    }
  }
  for (const ty of textTrackYs) {
    setTrackLockState(pid, editorWindowId, ty, true, session, { clickOffsets: [3, 0, 2, -2] });
  }
  setTrackLockState(pid, editorWindowId, videoY, false, session, { clickOffsets: [3, 0, 2, -2] });

  try {
    // Chuyển sang tab Media (góc trên bên trái, ~22, 55)
    log('Chuyển sang tab Media...');
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('click', {
      pid,
      window_id: editorWindowId,
      x: 22,
      y: 55,
      delivery_mode: 'foreground',
      session,
    });
    sleep(500);

    const videoPattern = /\((MTLS(?:Video|Photo|Image)P:[^)]+)\)/;

    for (const rawFilePath of pathsToAdd) {
      const absPath = path.resolve(rawFilePath);
      const baseName = path.basename(absPath);
      const normTarget = baseName.normalize('NFC').toLowerCase();
      log(`Chuẩn bị import & nối "${baseName}" từ "${absPath}"...`);

      const beforeSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
      const importBtn = getElementBoxInScreenshot(pid, editorWindowId, 'barImportViewBtn_', beforeSnap, session) || {
        cx: 169,
        cy: 97,
      };

      bringWindowToFront(pid, editorWindowId, session);
      cuaCall('click', {
        pid,
        window_id: editorWindowId,
        x: importBtn.cx,
        y: importBtn.cy,
        delivery_mode: 'foreground',
        session,
      });

      let openWin = null;
      const openDeadline = Date.now() + 8000;
      while (Date.now() < openDeadline) {
        sleep(350);
        openWin = findWindowByTitle(pid, 'Open');
        if (openWin) break;
      }
      if (!openWin) {
        throw new Error(`Không thấy hộp thoại Open mở ra khi import "${baseName}".`);
      }

      openPanelSelectSingleFileAndImport(pid, openWin, absPath, session);
      sleep(1200);

      // Chủ động cuộn Media Library xuống đáy để thẻ mới nhất luôn nằm ở hàng dưới cùng
      bringWindowToFront(pid, editorWindowId, session);
      cuaCallRaw(
        'scroll',
        {
          pid,
          window_id: editorWindowId,
          x: 240,
          y: 260,
          direction: 'down',
          amount: 15,
          delivery_mode: 'foreground',
          session,
        },
        { allowFail: true }
      );
      sleep(450);

      const afterSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
      const cardPt = findNewlyImportedMediaCardPoint(afterSnap.rgba);
      const lastVidInfo = getLastClipBoxFast(
        pid,
        editorWindowId,
        videoPattern,
        afterSnap,
        session,
        findVideoRightEdgeByPixels,
        videoY
      );
      const lastRight = lastVidInfo.box ? lastVidInfo.box.right : 240;
      const dropX = Math.min(1150, lastRight + 24);

      log(`  Định vị thẻ mới tại (${cardPt.cx}, ${cardPt.cy}) [${cardPt.source}] -> kéo thả vào Video track (${dropX}, ${videoY})...`);
      bringWindowToFront(pid, editorWindowId, session);
      cuaCall('drag', {
        pid,
        window_id: editorWindowId,
        from_x: cardPt.cx,
        from_y: cardPt.cy,
        to_x: dropX,
        to_y: videoY,
        duration_ms: 850,
        steps: 25,
        delivery_mode: 'foreground',
        session,
      });
      sleep(850);

      const afterTree = getTimelineTreeState(pid, editorWindowId, session);
      const afterLabels = extractLabelsFromTree(afterTree.tree_markdown, videoPattern);
      const foundAdded = afterLabels.some((lbl) => lbl.normalize('NFC').toLowerCase().includes(normTarget));
      if (!foundAdded) {
        throw new Error(
          `Không tìm thấy clip "${baseName}" trên Main Video track sau khi import & kéo thả. Clips hiện có: [${afterLabels.join(', ')}]`
        );
      }
      log(`  Đã xác nhận "${baseName}" nằm trên Main Video track.`);
    }

    if (shouldExtend) {
      log('Bắt đầu kéo dài clip cuối trên Main Video track tới hết thời lượng dự án...');
      const preSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
      const preVideo = getLastClipBoxFast(
        pid,
        editorWindowId,
        videoPattern,
        preSnap,
        session,
        findVideoRightEdgeByPixels,
        videoY
      );
      if (!preVideo.box) {
        throw new Error('Không tìm thấy clip nào trên Main Video track để kéo dài.');
      }
      const lastClipPre = preVideo.box;
      const expandToX = Math.min(1180, Math.max(lastClipPre.right + 250, 950));
      log(`  Nhịp 1 (mở rộng trước Zoom Fit): kéo mép phải ${lastClipPre.label} từ x=${lastClipPre.right} -> ${expandToX} (y=${lastClipPre.cy})...`);
      bringWindowToFront(pid, editorWindowId, session);
      cuaCall('click', {
        pid,
        window_id: editorWindowId,
        x: Math.round((lastClipPre.left + lastClipPre.right) / 2),
        y: lastClipPre.cy,
        delivery_mode: 'foreground',
        session,
      });
      sleep(250);
      cuaCall('drag', {
        pid,
        window_id: editorWindowId,
        from_x: lastClipPre.right - 1,
        from_y: lastClipPre.cy,
        to_x: expandToX,
        to_y: lastClipPre.cy,
        duration_ms: 700,
        steps: 20,
        delivery_mode: 'foreground',
        session,
      });
      sleep(500);

      // Nhịp 2: Zoom to Fit toàn bộ Timeline
      const zoomBtn = getElementBoxInScreenshot(pid, editorWindowId, 'quicklyAdjustZoomFit', preSnap, session) || {
        cx: 1172,
        cy: 478,
      };
      log(`  Nhịp 2: Bấm Zoom to Fit (${zoomBtn.cx}, ${zoomBtn.cy})...`);
      bringWindowToFront(pid, editorWindowId, session);
      cuaCall('click', {
        pid,
        window_id: editorWindowId,
        x: zoomBtn.cx,
        y: zoomBtn.cy,
        delivery_mode: 'foreground',
        session,
      });
      sleep(700);

      const fitSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
      const fitAudio = getLastClipBoxFast(
        pid,
        editorWindowId,
        /\((MTLSAudioP:[^)]+)\)/,
        fitSnap,
        session,
        findAudioEndXByPixels,
        audioY
      );
      let targetEndX = fitAudio.box ? fitAudio.box.right : 0;
      if (!targetEndX) {
        const fitText = getLastClipBoxFast(
          pid,
          editorWindowId,
          /\((MTLSTextP:[^)]+)\)/,
          fitSnap,
          session,
          null,
          textTrackYs[0]
        );
        targetEndX = fitText.box ? fitText.box.right : 0;
      }
      if (!targetEndX) {
        throw new Error('Không xác định được mép kết thúc của track Audio/Text khi Zoom to Fit.');
      }

      const fitVideo = getLastClipBoxFast(
        pid,
        editorWindowId,
        videoPattern,
        fitSnap,
        session,
        findVideoRightEdgeByPixels,
        videoY
      );
      if (!fitVideo.box) {
        throw new Error('Không đọc được clip trên Video track sau khi Zoom to Fit.');
      }
      let lastClipFit = fitVideo.box;
      log(`  Nhịp 3: Kéo mép phải ${lastClipFit.label} (left=${lastClipFit.left}, right=${lastClipFit.right}) tới targetEndX=${targetEndX}...`);

      for (let pass = 1; pass <= 2; pass++) {
        bringWindowToFront(pid, editorWindowId, session);
        cuaCall('click', {
          pid,
          window_id: editorWindowId,
          x: Math.round((lastClipFit.left + lastClipFit.right) / 2),
          y: lastClipFit.cy,
          delivery_mode: 'foreground',
          session,
        });
        sleep(250);
        cuaCall('drag', {
          pid,
          window_id: editorWindowId,
          from_x: lastClipFit.right - 1,
          from_y: lastClipFit.cy,
          to_x: targetEndX,
          to_y: lastClipFit.cy,
          duration_ms: 900,
          steps: 30,
          delivery_mode: 'foreground',
          session,
        });
        sleep(600);

        const afterFitSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
        const afterVideoFit = getLastClipBoxFast(
          pid,
          editorWindowId,
          videoPattern,
          afterFitSnap,
          session,
          findVideoRightEdgeByPixels,
          videoY
        );
        lastClipFit = afterVideoFit.box;
        const diffPx = Math.abs(lastClipFit.right - targetEndX);
        log(`  Sau lần kéo ${pass}/2: right=${lastClipFit.right}, targetEndX=${targetEndX}, chênh=${diffPx}px, totalProgress=${afterVideoFit.totalProgress}`);
        if (diffPx <= 2) break;
      }
    }
  } finally {
    // Đóng Open / GoTo sheet nếu còn mở để tránh che editorWindowId khi khôi phục khóa track
    closeOpenPanelIfOpen(pid, session);

    // Khóa lại Main Video track (giữ Video & Audio đều khóa), và mở khóa lại toàn bộ Text track
    try {
      setTrackLockState(pid, editorWindowId, videoY, true, session, { clickOffsets: [3, 0, 2, -2] });
    } catch (e) {
      log(`Cảnh báo khi khóa lại Video track: ${e.message}`);
    }
    const endSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
    const endTextYs = detectTextTrackLockYs(endSnap.rgba, videoY, 510);
    for (const ty of endTextYs) {
      try {
        setTrackLockState(pid, editorWindowId, ty, false, session, { clickOffsets: [3, 0, 2, -2] });
      } catch (e) {
        log(`Cảnh báo khi mở khóa Text track y=${ty}: ${e.message}`);
      }
    }
  }
}

module.exports = {
  normalizeEditorFrame,
  findWindowByTitle,
  openPanelSelectAllAndImport,
  openPanelSelectSingleFileAndImport,
  importAudioFolderAndAddToTimeline,
  appendMediaFilesToVideoTrack,
};
