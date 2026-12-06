'use strict';

const fs = require('fs');
const path = require('path');
const { log, sleep, cuaCall, cuaCallRaw, bringWindowToFront } = require('../cua-helpers.cjs');
const { findWindowByTitle, openPanelSelectAllAndImport } = require('./media.cjs');
const {
  getEditorSnapshotWithImage,
  findMediaTrackLockTargets,
  countOrangeSubtitlePixels,
  sampleLockStats,
  isLockIconLocked,
  detectTextTrackLockYs,
  getDeleteButtonPoint,
  lockMediaTracks,
} = require('./timeline.cjs');

function listCapCutWindowsSafe(pid) {
  const res = cuaCall('list_windows', { pid });
  return res.windows || [];
}

function findGeneratingCaptionsWindow(pid, editorWindowId) {
  return (
    listCapCutWindowsSafe(pid).find(
      (w) =>
        w.is_on_screen &&
        w.window_id !== editorWindowId &&
        w.bounds &&
        w.bounds.width >= 260 &&
        w.bounds.width <= 420 &&
        w.bounds.height >= 140 &&
        w.bounds.height <= 260
    ) || null
  );
}

function runAutoCaptions(pid, editorWindowId, opts) {
  const session = opts.session;
  log('Mở tab Text -> Auto captions...');
  bringWindowToFront(pid, editorWindowId, session);
  cuaCall('run_steps', {
    pid,
    window_id: editorWindowId,
    delivery_mode: 'foreground',
    delay_ms: 500,
    session,
    steps: [
      { click: { x: 122, y: 55 } },
      { click: { x: 65, y: 215 } },
    ],
  });
  sleep(600);

  let popup = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    log(`Bấm nút Generate (lần thử ${attempt}/3)...`);
    bringWindowToFront(pid, editorWindowId, session);
    sleep(200);
    cuaCall('click', {
      pid,
      window_id: editorWindowId,
      x: 410,
      y: 409,
      delivery_mode: 'foreground',
      session,
    });

    const appearDeadline = Date.now() + 3000;
    while (Date.now() < appearDeadline) {
      sleep(350);
      popup = findGeneratingCaptionsWindow(pid, editorWindowId);
      if (popup) break;
    }
    if (popup) break;
  }

  if (!popup) {
    throw new Error('Không thấy cửa sổ nổi Generating captions... xuất hiện sau 3 lần click Generate.');
  }
  log(`Cửa sổ Generating captions... đã bật (window_id=${popup.window_id}, ${popup.bounds.width}x${popup.bounds.height}).`);

  if (!opts.waitCaptions) {
    log('Bỏ qua bước chờ (--no-wait-captions).');
    return;
  }

  log(`Đang chờ CapCut tạo Auto captions (timeout ${opts.captionTimeoutSec}s)...`);
  const doneDeadline = Date.now() + opts.captionTimeoutSec * 1000;
  let lastLog = Date.now();
  while (Date.now() < doneDeadline) {
    sleep(2000);
    const stillRunning = findGeneratingCaptionsWindow(pid, editorWindowId);
    if (!stillRunning) {
      log('Auto captions đã chạy xong!');
      return;
    }
    if (Date.now() - lastLog >= 15000) {
      log('...vẫn đang tạo Auto captions...');
      lastLog = Date.now();
    }
  }
  throw new Error(`Hết thời gian chờ (${opts.captionTimeoutSec}s) mà cửa sổ Generating captions... vẫn chưa đóng.`);
}

function getCurrentProgress(pid, editorWindowId, session) {
  const res = cuaCallRaw(
    'verify_state',
    {
      pid,
      window_id: editorWindowId,
      stable_samples: 1,
      timeout_ms: 1500,
      session,
      expect: [{ element: { selector: { role: 'AXStaticText', label_contains: 'currentProgress' }, exists: true } }],
    },
    { allowFail: true }
  );
  if (
    res.ok &&
    res.parsed &&
    res.parsed.predicates &&
    res.parsed.predicates[0] &&
    res.parsed.predicates[0].observed_json
  ) {
    const obs = JSON.parse(res.parsed.predicates[0].observed_json);
    const label = obs.label || '';
    const m = label.match(/currentProgress\|(.+)/);
    return m ? m[1] : label;
  }
  return '';
}

function getElementCenterByLabel(pid, editorWindowId, labelContains, bounds, screenshotWidth, screenshotHeight, session) {
  const res = cuaCallRaw(
    'verify_state',
    {
      pid,
      window_id: editorWindowId,
      stable_samples: 1,
      timeout_ms: 1500,
      session,
      expect: [{ element: { selector: { role: 'AXStaticText', label_contains: labelContains }, exists: true } }],
    },
    { allowFail: true }
  );
  if (
    res.ok &&
    res.parsed &&
    res.parsed.predicates &&
    res.parsed.predicates[0] &&
    res.parsed.predicates[0].observed_json
  ) {
    const obs = JSON.parse(res.parsed.predicates[0].observed_json);
    if (obs.frame && bounds && bounds.width > 0 && bounds.height > 0) {
      return {
        x: Math.round(((obs.frame.x + obs.frame.w / 2 - bounds.x) * screenshotWidth) / bounds.width),
        y: Math.round(((obs.frame.y + obs.frame.h / 2 - bounds.y) * screenshotHeight) / bounds.height),
      };
    }
  }
  return null;
}

function movePlayheadToStart(pid, editorWindowId, session) {
  let cur = getCurrentProgress(pid, editorWindowId, session);
  if (cur === '00:00:00:00') {
    log('Playhead đã ở đúng mốc 00:00:00:00.');
    return;
  }

  const snap = getEditorSnapshotWithImage(pid, editorWindowId, session);
  const rulerPt = getElementCenterByLabel(
    pid,
    editorWindowId,
    'TimeLineRulerAdsorb',
    snap.bounds,
    snap.screenshotWidth,
    snap.screenshotHeight,
    session
  );
  const rulerY = rulerPt ? rulerPt.y - 6 : 495;

  // Thước 00:00 nằm ngay sau cột Cover (~x=185 khi mới mở, hoặc ~x=172 / ~x=129)
  const attempts = [
    [{ click: { x: 185, y: rulerY } }],
    [{ click: { x: 172, y: rulerY } }],
    [{ click: { x: 185, y: rulerY } }, { press_key: { key: 'home' } }],
  ];

  for (let i = 0; i < attempts.length; i++) {
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('run_steps', {
      pid,
      window_id: editorWindowId,
      delivery_mode: 'foreground',
      delay_ms: 200,
      session,
      steps: attempts[i],
    });
    sleep(300);
    cur = getCurrentProgress(pid, editorWindowId, session);
    if (cur === '00:00:00:00') {
      log(`Đã đưa Playhead về đúng mốc 00:00:00:00 (rulerY=${rulerY}, lần thử ${i + 1}).`);
      return;
    }
  }
  log(`Cảnh báo: currentProgress hiện tại là "${cur}" (kỳ vọng 00:00:00:00, rulerY=${rulerY}).`);
}

function findSrtCardFrame(pid, editorWindowId, baseName, bounds, screenshotWidth, screenshotHeight, session) {
  const res = cuaCallRaw(
    'verify_state',
    {
      pid,
      window_id: editorWindowId,
      stable_samples: 1,
      timeout_ms: 2000,
      session,
      expect: [{ element: { selector: { role: 'AXStaticText', label_contains: `EffectItemView:${baseName}` }, exists: true } }],
    },
    { allowFail: true }
  );
  if (
    res.ok &&
    res.parsed &&
    res.parsed.predicates &&
    res.parsed.predicates[0] &&
    res.parsed.predicates[0].observed_json
  ) {
    const obs = JSON.parse(res.parsed.predicates[0].observed_json);
    if (obs.frame && bounds && bounds.width > 0 && bounds.height > 0) {
      const scaleX = screenshotWidth / bounds.width;
      const scaleY = screenshotHeight / bounds.height;
      const left = Math.round((obs.frame.x - bounds.x) * scaleX);
      const top = Math.round((obs.frame.y - bounds.y) * scaleY);
      const right = Math.round((obs.frame.x + obs.frame.w - bounds.x) * scaleX);
      const bottom = Math.round((obs.frame.y + obs.frame.h - bounds.y) * scaleY);
      return {
        found: true,
        left,
        top,
        right,
        bottom,
        cx: Math.round((left + right) / 2),
        cy: Math.round((top + bottom) / 2),
      };
    }
  }
  return { found: false, left: 135, top: 120, right: 209, bottom: 194, cx: 172, cy: 157 };
}

function importSrtAndAddToTimeline(pid, editorWindowId, srtPath, session) {
  const absSrt = path.resolve(srtPath);
  const baseName = path.basename(absSrt);
  log(`Chuẩn bị import file phụ đề "${baseName}" từ "${absSrt}"...`);

  const tmpSrtDir = '/tmp/cc_srt_dir';
  fs.rmSync(tmpSrtDir, { recursive: true, force: true });
  fs.mkdirSync(tmpSrtDir, { recursive: true });
  // Copy file thật (không dùng symlink file) để CapCut đọc được nội dung .srt và lưu vào draft
  fs.copyFileSync(absSrt, path.join(tmpSrtDir, baseName));

  try {
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('run_steps', {
      pid,
      window_id: editorWindowId,
      delivery_mode: 'foreground',
      delay_ms: 450,
      session,
      steps: [
        { click: { x: 122, y: 55 } },  // Tab Text
        { click: { x: 65, y: 245 } },  // Mục Local captions
      ],
    });
    sleep(600);

    let snapBefore = getEditorSnapshotWithImage(pid, editorWindowId, session);
    let card = findSrtCardFrame(
      pid,
      editorWindowId,
      baseName,
      snapBefore.bounds,
      snapBefore.screenshotWidth,
      snapBefore.screenshotHeight,
      session
    );

    if (card.found) {
      log(`Thẻ "${baseName}" đã có sẵn trong Local captions (cx=${card.cx}, cy=${card.cy}), bỏ qua bước Import.`);
    } else {
      let openWin = null;
      for (const pt of [
        { x: 290, y: 145, label: '+ Import file (giữa panel)' },
        { x: 165, y: 95, label: '+ Import file (đầu panel)' },
      ]) {
        log(`Bấm ${pt.label} tại (${pt.x}, ${pt.y})...`);
        bringWindowToFront(pid, editorWindowId, session);
        cuaCall('click', {
          pid,
          window_id: editorWindowId,
          x: pt.x,
          y: pt.y,
          delivery_mode: 'foreground',
          session,
        });

        const openDeadline = Date.now() + 3000;
        while (Date.now() < openDeadline) {
          sleep(350);
          openWin = findWindowByTitle(pid, 'Open');
          if (openWin) break;
        }
        if (openWin) break;
      }

      if (!openWin) {
        throw new Error('Không thấy hộp thoại Open mở ra sau khi bấm Import trong Local captions.');
      }
      log(`Hộp thoại Open đã mở (window_id=${openWin.window_id}).`);

      openPanelSelectAllAndImport(pid, openWin, tmpSrtDir, session);
      sleep(1200);

      snapBefore = getEditorSnapshotWithImage(pid, editorWindowId, session);
      card = findSrtCardFrame(
        pid,
        editorWindowId,
        baseName,
        snapBefore.bounds,
        snapBefore.screenshotWidth,
        snapBefore.screenshotHeight,
        session
      );
    }

    // Đưa Playhead về đúng mốc 00:00:00:00 trước khi nhấn nút "+" ở góc thẻ SRT
    movePlayheadToStart(pid, editorWindowId, session);

    const { videoY } = findMediaTrackLockTargets(
      pid,
      editorWindowId,
      snapBefore.bounds,
      snapBefore.screenshotHeight,
      session
    );
    const textTrackY = Math.max(480, (videoY || 623) - 62);
    // Đếm pixel cam trên cả vùng nhiều track Text (hỗ trợ trường hợp thêm track phụ đề thứ 2 phía trên)
    const countAllTextTracksOrange = (rgba) =>
      countOrangeSubtitlePixels(rgba, textTrackY) +
      countOrangeSubtitlePixels(rgba, textTrackY - 36) +
      countOrangeSubtitlePixels(rgba, textTrackY - 72);

    const beforeOrange = countAllTextTracksOrange(snapBefore.rgba);

    // Click chọn thẻ để hiện nút tròn xanh "+" tại góc dưới phải (right - 19, bottom - 19), rồi bấm "+"
    const plusX = card.right - 19;
    const plusY = card.bottom - 19;
    log(`Chọn thẻ "${baseName}" tại (${card.cx}, ${card.cy}) và bấm nút "+" tại (${plusX}, ${plusY})...`);
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('run_steps', {
      pid,
      window_id: editorWindowId,
      delivery_mode: 'foreground',
      delay_ms: 450,
      session,
      steps: [
        { click: { x: card.cx, y: card.cy } },
        { click: { x: plusX, y: plusY } },
      ],
    });
    sleep(1000);

    const snapAfter = getEditorSnapshotWithImage(pid, editorWindowId, session);
    const afterOrange = countAllTextTracksOrange(snapAfter.rgba);
    log(`Kiểm tra dải phụ đề sau khi bấm "+": pixel cam trước=${beforeOrange}, sau=${afterOrange}`);

    if (afterOrange <= beforeOrange + 300) {
      throw new Error(
        `Không thấy phụ đề mới từ "${baseName}" xuất hiện trên Timeline sau khi bấm "+" (pixel cam trước=${beforeOrange}, sau=${afterOrange}).`
      );
    }
    log(`Đã import và thêm "${baseName}" vào Timeline tại mốc 00:00 thành công!`);
  } finally {
    try {
      fs.rmSync(tmpSrtDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

function findPasteAttributesWindow(pid, editorWindowId) {
  return (
    listCapCutWindowsSafe(pid).find(
      (w) =>
        w.is_on_screen &&
        w.window_id !== editorWindowId &&
        w.bounds &&
        w.bounds.width >= 580 &&
        w.bounds.width <= 860 &&
        w.bounds.height >= 170 &&
        w.bounds.height <= 340
    ) || null
  );
}

function findPasteButtonInAccessibilityTree(node) {
  if (!node || typeof node !== 'object') return null;
  const hay = [node.name, node.label, node.title, node.identifier].filter(Boolean).join(' ');
  if (node.role === 'AXButton' && /automationsetupBtn|^Paste$/i.test(hay.trim())) {
    return node;
  }
  const children = node.children || node.items || [];
  for (const ch of children) {
    const found = findPasteButtonInAccessibilityTree(ch);
    if (found) return found;
  }
  return null;
}

function getPasteConfirmPoint(pid, pasteWin, session) {
  const pSnap = getEditorSnapshotWithImage(pid, pasteWin.window_id, session);
  const bounds = pSnap.bounds || pasteWin.bounds;
  const sw = pSnap.screenshotWidth || bounds.width;
  const sh = pSnap.screenshotHeight || bounds.height;

  // Thử verify_state theo AXButton automationsetupBtn trước
  const verifyRes = cuaCallRaw(
    'verify_state',
    {
      pid,
      window_id: pasteWin.window_id,
      stable_samples: 1,
      timeout_ms: 1500,
      session,
      expect: [{ element: { selector: { role: 'AXButton', label_contains: 'automationsetupBtn' }, exists: true } }],
    },
    { allowFail: true }
  );
  if (
    verifyRes.ok &&
    verifyRes.parsed &&
    verifyRes.parsed.predicates &&
    verifyRes.parsed.predicates[0] &&
    verifyRes.parsed.predicates[0].observed_json
  ) {
    const obs = JSON.parse(verifyRes.parsed.predicates[0].observed_json);
    if (obs.frame && bounds && bounds.width > 0 && bounds.height > 0) {
      return {
        x: Math.round(((obs.frame.x + obs.frame.w / 2 - bounds.x) * sw) / bounds.width),
        y: Math.round(((obs.frame.y + obs.frame.h / 2 - bounds.y) * sh) / bounds.height),
        source: 'verify_state',
      };
    }
  }

  // Fallback: duyệt get_accessibility_tree của cửa sổ Paste attributes
  const axRes = cuaCallRaw(
    'get_accessibility_tree',
    { pid, window_id: pasteWin.window_id, max_depth: 6, session },
    { allowFail: true }
  );
  if (axRes.ok && axRes.parsed) {
    const root = axRes.parsed.tree || axRes.parsed.root || axRes.parsed;
    const btn = findPasteButtonInAccessibilityTree(root);
    const frame = btn && (btn.frame || btn.bounds);
    if (frame && bounds && bounds.width > 0 && bounds.height > 0) {
      const w = frame.w ?? frame.width ?? 76;
      const h = frame.h ?? frame.height ?? 28;
      return {
        x: Math.round(((frame.x + w / 2 - bounds.x) * sw) / bounds.width),
        y: Math.round(((frame.y + h / 2 - bounds.y) * sh) / bounds.height),
        source: 'ax_tree',
      };
    }
  }

  // Fallback theo tỷ lệ nút Paste ở góc dưới phải dialog 720x237
  return {
    x: Math.round(sw * 0.905),
    y: Math.round(sh * 0.855),
    source: 'ratio_fallback',
  };
}

function closePasteAttributesDialogIfOpen(pid, editorWindowId, session) {
  const existing = findPasteAttributesWindow(pid, editorWindowId);
  if (!existing) return;
  log(`Phát hiện hộp thoại Paste attributes đang mở sẵn (window_id=${existing.window_id}), đang đóng lại...`);
  // Dialog Paste attributes là modal sheet (layer 8), nên focus lên editorWindowId
  bringWindowToFront(pid, editorWindowId, session);
  cuaCallRaw('press_key', { pid, window_id: existing.window_id, key: 'escape', delivery_mode: 'foreground', session }, { allowFail: true });
  sleep(350);
  if (findPasteAttributesWindow(pid, editorWindowId)) {
    const pSnap = getEditorSnapshotWithImage(pid, existing.window_id, session);
    const sw = pSnap.screenshotWidth || existing.bounds.width;
    const sh = pSnap.screenshotHeight || existing.bounds.height;
    // Nút Cancel nằm ngay bên trái nút Paste (~80% chiều rộng, ~85.5% chiều cao)
    cuaCallRaw(
      'click',
      {
        pid,
        window_id: existing.window_id,
        x: Math.round(sw * 0.805),
        y: Math.round(sh * 0.855),
        delivery_mode: 'foreground',
        session,
      },
      { allowFail: true }
    );
    sleep(400);
  }
}

function confirmPasteAttributesDialog(pid, editorWindowId, session) {
  const appearDeadline = Date.now() + 5000;
  let pasteWin = null;
  while (Date.now() < appearDeadline) {
    pasteWin = findPasteAttributesWindow(pid, editorWindowId);
    if (pasteWin) break;
    sleep(200);
  }
  if (!pasteWin) {
    throw new Error('Không thấy hộp thoại "Paste attributes" xuất hiện sau Cmd+Shift+V.');
  }

  log(`  Đã thấy hộp thoại Paste attributes (window_id=${pasteWin.window_id}), đang bấm Paste...`);
  for (let attempt = 1; attempt <= 2; attempt++) {
    const curWin = findPasteAttributesWindow(pid, editorWindowId);
    if (!curWin) return;
    // Modal layer 8 không hỗ trợ bring_to_front trực tiếp; đưa editorWindowId lên foreground là đủ
    bringWindowToFront(pid, editorWindowId, session);
    sleep(150);
    const pt = getPasteConfirmPoint(pid, curWin, session);
    log(`  Click nút Paste tại (${pt.x}, ${pt.y}) [${pt.source}] (lần ${attempt}/2)...`);
    cuaCall('click', {
      pid,
      window_id: curWin.window_id,
      x: pt.x,
      y: pt.y,
      delivery_mode: 'foreground',
      session,
    });

    const closeDeadline = Date.now() + 3000;
    while (Date.now() < closeDeadline) {
      sleep(200);
      if (!findPasteAttributesWindow(pid, editorWindowId)) {
        log('  Hộp thoại Paste attributes đã đóng, đã dán thuộc tính xong.');
        return;
      }
    }
  }

  throw new Error('Đã click nút Paste nhưng hộp thoại "Paste attributes" vẫn chưa đóng.');
}

function setTrackLockState(pid, editorWindowId, y, shouldLock, session) {
  // Đọc trạng thái khóa tại tâm pixel y, nhưng hitbox nút ổ khóa Text track thường lệch nhẹ +2..+3px
  const clickOffsets = [3, 0, 2, -2];
  for (let i = 0; i < clickOffsets.length; i++) {
    const snap = getEditorSnapshotWithImage(pid, editorWindowId, session);
    const statsBefore = sampleLockStats(snap.rgba, 44, y);
    const lockedNow = isLockIconLocked(statsBefore);
    if (lockedNow === shouldLock) {
      return i > 0;
    }

    const clickY = y + clickOffsets[i];
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('click', {
      pid,
      window_id: editorWindowId,
      x: 44,
      y: clickY,
      delivery_mode: 'foreground',
      session,
    });
    sleep(300);

    const afterSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
    const statsAfter = sampleLockStats(afterSnap.rgba, 44, y);
    const lockedAfter = isLockIconLocked(statsAfter);
    if (lockedAfter === shouldLock) {
      log(`  [Track@y=${y}] (click y=${clickY}) -> ${shouldLock ? 'LOCKED' : 'UNLOCKED'} (cyan=${statsAfter ? statsAfter.cyanCount : '?'})`);
      return true;
    }
    log(`  [Track@y=${y}] Thử ${i + 1}/${clickOffsets.length} (click y=${clickY}) chưa đổi trạng thái khóa (cyan=${statsAfter ? statsAfter.cyanCount : '?'})`);
  }
  throw new Error(`Không thể ${shouldLock ? 'khóa' : 'mở khóa'} track tại y=${y} sau ${clickOffsets.length} lần thử.`);
}

function lockAllTextTracksExcept(pid, editorWindowId, videoY, exceptY, session) {
  const snap = getEditorSnapshotWithImage(pid, editorWindowId, session);
  const ys = detectTextTrackLockYs(snap.rgba, videoY, 510);
  for (const y of ys) {
    const shouldLock = exceptY == null || Math.abs(y - exceptY) > 6;
    setTrackLockState(pid, editorWindowId, y, shouldLock, session);
  }
  return ys;
}

function openTextYoursPresets(pid, editorWindowId, samplePresetName, session) {
  log('Đảm bảo đang ở tab Text -> Yours -> Presets...');
  bringWindowToFront(pid, editorWindowId, session);
  cuaCall('click', {
    pid,
    window_id: editorWindowId,
    x: 122,
    y: 55, // Tab Text (idempotent)
    delivery_mode: 'foreground',
    session,
  });
  sleep(500);

  for (let attempt = 1; attempt <= 2; attempt++) {
    const snap = getEditorSnapshotWithImage(pid, editorWindowId, session);
    const probe = findSrtCardFrame(
      pid,
      editorWindowId,
      samplePresetName,
      snap.bounds,
      snap.screenshotWidth,
      snap.screenshotHeight,
      session
    );
    if (probe.found) {
      log(`Đã ở đúng Text -> Yours -> Presets (tìm thấy "${samplePresetName}").`);
      return;
    }

    log(`Chưa thấy "${samplePresetName}", mở Yours -> Presets (lần ${attempt}/2)...`);
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('run_steps', {
      pid,
      window_id: editorWindowId,
      delivery_mode: 'foreground',
      delay_ms: 350,
      session,
      steps: [
        { click: { x: 65, y: 127 } },  // Yours (tọa độ chính xác 124..130)
        { click: { x: 65, y: 187 } },  // Presets (tọa độ chính xác 184..190 khi Yours mở)
      ],
    });
    sleep(600);
  }
}

function applyPresetsToTextTracks(pid, editorWindowId, trackPresets, session) {
  // trackPresets: [{ trackIndex: 1..N (1 = dưới cùng ngay trên Video), preset: "cdp" }, ...]
  if (!trackPresets || trackPresets.length === 0) return;

  // Đóng dialog Paste attributes còn sót từ lần trước nếu có
  closePasteAttributesDialogIfOpen(pid, editorWindowId, session);

  // Luôn khóa chặt track Video & Audio trước khi thao tác hàng loạt trên Timeline
  const { videoY } = lockMediaTracks(pid, editorWindowId, session);
  const snap = getEditorSnapshotWithImage(pid, editorWindowId, session);
  const delPt = getDeleteButtonPoint(
    pid,
    editorWindowId,
    snap.bounds,
    snap.screenshotWidth,
    snap.screenshotHeight,
    session
  );

  const initialTrackYs = detectTextTrackLockYs(snap.rgba, videoY, 510);
  log(`Phát hiện ${initialTrackYs.length} Text track từ dưới lên tại y=[${initialTrackYs.join(', ')}].`);
  const getTrackY = (idx) => {
    if (idx - 1 < initialTrackYs.length) return initialTrackYs[idx - 1];
    const lastY = initialTrackYs[initialTrackYs.length - 1] || Math.max(480, (videoY || 667) - 49);
    const step = initialTrackYs.length >= 2 ? Math.abs(initialTrackYs[0] - initialTrackYs[1]) : 25;
    return lastY - (idx - initialTrackYs.length) * step;
  };

  // Mở sẵn Text -> Yours -> Presets (tránh toggle đóng nhầm nếu Yours đang mở sẵn)
  openTextYoursPresets(pid, editorWindowId, trackPresets[0].preset, session);

  try {
    for (const item of trackPresets) {
      const targetY = getTrackY(item.trackIndex);
      log(`Áp preset "${item.preset}" cho Text track #${item.trackIndex} (y=${targetY})...`);

      // 1. Đảm bảo toàn bộ track Text đều đang khóa trước khi chèn block mẫu và Playhead ở 00:00:00:00
      lockAllTextTracksExcept(pid, editorWindowId, videoY, null, session);
      movePlayheadToStart(pid, editorWindowId, session);

      // 2. Tìm thẻ preset theo tên EffectItemView:<preset>
      const curSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
      const card = findSrtCardFrame(
        pid,
        editorWindowId,
        item.preset,
        curSnap.bounds,
        curSnap.screenshotWidth,
        curSnap.screenshotHeight,
        session
      );
      if (!card.found) {
        throw new Error(`Không tìm thấy preset "${item.preset}" (EffectItemView:${item.preset}) trong Text -> Yours -> Presets.`);
      }

      // 3. Chọn thẻ preset rồi bấm nút tròn xanh "+" ở góc dưới phải (right - 14, bottom - 16)
      const plusX = card.right - 14;
      const plusY = card.bottom - 16;
      log(`  Chèn block mẫu preset "${item.preset}" qua nút "+" tại (${plusX}, ${plusY})...`);
      bringWindowToFront(pid, editorWindowId, session);
      cuaCall('run_steps', {
        pid,
        window_id: editorWindowId,
        delivery_mode: 'foreground',
        delay_ms: 350,
        session,
        steps: [
          { click: { x: card.cx, y: card.cy } },
          { click: { x: plusX, y: plusY } },
        ],
      });
      sleep(600);

      // 4. Copy attributes (Cmd+Shift+C) từ block mẫu vừa chèn rồi xóa sạch block mẫu đó
      const trashX = Math.max(294, delPt.x - 5);
      const trashY = Math.min(472, delPt.y - 6);
      log(`  Copy attributes (Cmd+Shift+C) và xóa block mẫu tại del(${trashX}, ${trashY})...`);
      bringWindowToFront(pid, editorWindowId, session);
      cuaCall('run_steps', {
        pid,
        window_id: editorWindowId,
        delivery_mode: 'foreground',
        delay_ms: 350,
        session,
        steps: [
          { hotkey: { keys: ['cmd', 'shift', 'c'] } },
          { click: { x: trashX, y: trashY } },
          { press_key: { key: 'backspace' } },
        ],
      });
      sleep(450);

      // 5. Khóa tất cả các track Text còn lại, chỉ mở khóa duy nhất track đích -> chọn tất cả (Cmd+A) -> Paste attributes (Cmd+Shift+V) -> bấm Paste
      lockAllTextTracksExcept(pid, editorWindowId, videoY, targetY, session);
      log(`  Dán attributes (Cmd+Shift+V) cho toàn bộ clip trên Text track #${item.trackIndex}...`);
      bringWindowToFront(pid, editorWindowId, session);
      cuaCall('run_steps', {
        pid,
        window_id: editorWindowId,
        delivery_mode: 'foreground',
        delay_ms: 300,
        session,
        steps: [
          { click: { x: 420, y: targetY } },
          { hotkey: { keys: ['cmd', 'a'] } },
          { hotkey: { keys: ['cmd', 'shift', 'v'] } },
        ],
      });

      // Bấm nút Paste trên hộp thoại modal "Paste attributes" và đợi hộp thoại đóng
      confirmPasteAttributesDialog(pid, editorWindowId, session);
      sleep(400);

      // Khóa lại track đích sau khi dán xong
      setTrackLockState(pid, editorWindowId, targetY, true, session);
    }
  } finally {
    // Mở khóa lại toàn bộ các track Text (giữ nguyên Video & Audio vẫn khóa)
    closePasteAttributesDialogIfOpen(pid, editorWindowId, session);
    const endSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
    const endTrackYs = detectTextTrackLockYs(endSnap.rgba, videoY, 510);
    for (const y of endTrackYs) {
      try {
        setTrackLockState(pid, editorWindowId, y, false, session);
      } catch (e) {
        log(`Cảnh báo khi mở khóa lại track y=${y}: ${e.message}`);
      }
    }
  }
  log('Đã áp preset cho các track subtitle xong.');
}

module.exports = {
  runAutoCaptions,
  importSrtAndAddToTimeline,
  applyPresetsToTextTracks,
};
