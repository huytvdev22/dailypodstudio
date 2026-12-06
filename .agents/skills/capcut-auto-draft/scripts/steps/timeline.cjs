'use strict';

const {
  log,
  sleep,
  cuaCallRaw,
  cuaCall,
  bringWindowToFront,
  decodePngRgba,
} = require('../cua-helpers.cjs');

const LOCK_ICON_X = 44;

function getEditorSnapshotWithImage(pid, editorWindowId, session) {
  const snap = cuaCall('get_window_state', {
    pid,
    window_id: editorWindowId,
    include_screenshot: true,
    include_accessibility_tree: false,
    session,
  });
  const rgba = snap.screenshot_png_b64
    ? decodePngRgba(Buffer.from(snap.screenshot_png_b64, 'base64'))
    : null;
  return {
    bounds: snap.window_bounds,
    screenshotWidth: snap.screenshot_width,
    screenshotHeight: snap.screenshot_height,
    rgba,
  };
}

function getElementFrameByLabel(pid, editorWindowId, labelContains, session) {
  const res = cuaCallRaw(
    'verify_state',
    {
      pid,
      window_id: editorWindowId,
      stable_samples: 1,
      timeout_ms: 2000,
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
    return obs.frame || null;
  }
  return null;
}

function frameCenterToScreenshotY(frame, bounds, screenshotHeight) {
  return Math.round(((frame.y + frame.h / 2 - bounds.y) * screenshotHeight) / bounds.height);
}

function findMediaTrackLockTargets(pid, editorWindowId, bounds, screenshotHeight, session) {
  const st = cuaCall('get_window_state', {
    pid,
    window_id: editorWindowId,
    include_screenshot: false,
    max_elements: 250,
    session,
  });

  const audioLabels = [];
  const seenLabels = new Set();
  for (const line of (st.tree_markdown || '').split('\n')) {
    const m = line.match(/\((MTLSAudioP:[^)]+)\)/);
    if (m && !seenLabels.has(m[1])) {
      seenLabels.add(m[1]);
      audioLabels.push(m[1]);
    }
  }

  let videoY = null;
  const coverFrame = getElementFrameByLabel(pid, editorWindowId, 'automationcoverItem', session);
  if (coverFrame && bounds && bounds.height > 0) {
    // Icon ổ khóa nằm ở nửa trên của row Video (lệch ~9px phía trên tâm thumbnail Cover)
    videoY = frameCenterToScreenshotY(coverFrame, bounds, screenshotHeight) - 9;
  }
  if (!videoY) {
    videoY = 614; // fallback cho Editor chuẩn 1440x816
  }

  const audioYs = [];
  for (const label of audioLabels) {
    const f = getElementFrameByLabel(pid, editorWindowId, label, session);
    if (!f || !bounds || bounds.height <= 0) continue;
    // Icon ổ khóa Audio nằm ở nửa trên của waveform (lệch ~8px phía trên tâm waveform)
    const cy = frameCenterToScreenshotY(f, bounds, screenshotHeight) - 8;
    if (!audioYs.some((existing) => Math.abs(existing - cy) < 20)) {
      audioYs.push(cy);
    }
  }
  if (audioYs.length === 0) {
    audioYs.push(677); // fallback cho track Audio đầu tiên trên Editor chuẩn 1440x816
  }

  audioYs.sort((a, b) => a - b);

  const targets = [{ kind: 'video', label: 'Video', x: LOCK_ICON_X, y: videoY }];
  audioYs.forEach((y, idx) => {
    targets.push({
      kind: 'audio',
      label: audioYs.length > 1 ? `Audio #${idx + 1}` : 'Audio/Music',
      x: LOCK_ICON_X,
      y,
    });
  });

  return { videoY, targets };
}

function sampleLockStats(rgba, cx, cy) {
  if (!rgba) return null;
  const { width, height, data } = rgba;
  let cyanCount = 0;
  let brightCount = 0;
  let maxLum = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let total = 0;

  for (let y = Math.max(0, cy - 7); y <= Math.min(height - 1, cy + 7); y++) {
    for (let x = Math.max(0, cx - 7); x <= Math.min(width - 1, cx + 7); x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r + g + b) / 3;
      if (lum > maxLum) maxLum = lum;
      if (lum > 110) brightCount++;
      if (b - r > 12 && g > 60 && b > 70) cyanCount++;
      sumR += r;
      sumG += g;
      sumB += b;
      total++;
    }
  }

  return {
    cyanCount,
    brightCount,
    maxLum: Math.round(maxLum),
    avgRgb: total > 0 ? [Math.round(sumR / total), Math.round(sumG / total), Math.round(sumB / total)] : [0, 0, 0],
  };
}

/**
 * CapCut hiển thị icon ổ khóa chưa khóa bằng nét trắng/xám (cyan=0); khi khóa icon chuyển sang màu cyan.
 */
function isLockIconLocked(stats) {
  if (!stats) return false;
  return stats.cyanCount >= 4;
}

function lockMediaTracks(pid, editorWindowId, session) {
  const beforeSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
  const { videoY, targets } = findMediaTrackLockTargets(
    pid,
    editorWindowId,
    beforeSnap.bounds,
    beforeSnap.screenshotHeight,
    session
  );

  log(`Tìm thấy ${targets.length} track cần khóa: ${targets.map((t) => `${t.label}@(${t.x},${t.y})`).join(', ')}`);

  for (const t of targets) {
    const beforeStats = sampleLockStats(beforeSnap.rgba, t.x, t.y);
    const alreadyLocked = isLockIconLocked(beforeStats);
    log(`  [${t.label}] trước khi click: ${JSON.stringify(beforeStats)} -> locked=${alreadyLocked}`);
    if (alreadyLocked) {
      log(`  [${t.label}] đã khóa sẵn, bỏ qua.`);
      continue;
    }

    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('click', {
      pid,
      window_id: editorWindowId,
      x: t.x,
      y: t.y,
      delivery_mode: 'foreground',
      session,
    });
    sleep(300);

    const afterSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
    const afterStats = sampleLockStats(afterSnap.rgba, t.x, t.y);
    const lockedNow = isLockIconLocked(afterStats);
    log(`  [${t.label}] sau khi click: ${JSON.stringify(afterStats)} -> locked=${lockedNow}`);
  }

  return { videoY, targets };
}

function countOrangeSubtitlePixels(rgba, textTrackY) {
  if (!rgba) return -1;
  const { width, height, data } = rgba;
  const xMin = 180;
  const xMax = Math.min(width - 1, 1220);
  const yMin = Math.max(0, textTrackY - 14);
  const yMax = Math.min(height - 1, textTrackY + 14);
  let orange = 0;

  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (r > 130 && g > 45 && g < 115 && b < 75 && r - b > 60) {
        orange++;
      }
    }
  }
  return orange;
}

function getDeleteButtonPoint(pid, editorWindowId, bounds, screenshotWidth, screenshotHeight, session) {
  const f = getElementFrameByLabel(pid, editorWindowId, 'del', session);
  if (f && bounds && bounds.width > 0 && bounds.height > 0) {
    return {
      x: Math.round(((f.x + f.w / 2 - bounds.x) * screenshotWidth) / bounds.width),
      y: Math.round(((f.y + f.h / 2 - bounds.y) * screenshotHeight) / bounds.height),
    };
  }
  return { x: 293, y: 443 };
}

function clearSubtitlesOnUnlockedTextTrack(pid, editorWindowId, videoY, session) {
  const textTrackY = Math.max(480, (videoY || 623) - 62);
  const beforeSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
  const beforeOrange = countOrangeSubtitlePixels(beforeSnap.rgba, textTrackY);
  const delPt = getDeleteButtonPoint(
    pid,
    editorWindowId,
    beforeSnap.bounds,
    beforeSnap.screenshotWidth,
    beforeSnap.screenshotHeight,
    session
  );
  log(`Xóa toàn bộ subtitle trên track Text (y=${textTrackY}, del@(${delPt.x},${delPt.y}), pixel cam trước xóa=${beforeOrange})...`);

  const clickPoints = [260, 380];
  let afterOrange = beforeOrange;

  for (let attempt = 0; attempt < clickPoints.length; attempt++) {
    const clickX = clickPoints[attempt];
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('run_steps', {
      pid,
      window_id: editorWindowId,
      delivery_mode: 'foreground',
      delay_ms: 250,
      session,
      steps: [
        { click: { x: clickX, y: textTrackY } },
        { hotkey: { keys: ['cmd', 'a'] } },
        { click: { x: delPt.x, y: delPt.y } },
      ],
    });
    sleep(700);

    const afterSnap = getEditorSnapshotWithImage(pid, editorWindowId, session);
    afterOrange = countOrangeSubtitlePixels(afterSnap.rgba, textTrackY);
    log(`  Sau lần xóa #${attempt + 1}: pixel cam subtitle=${afterOrange}`);
    if (afterOrange <= 50) {
      break;
    }
  }

  if (afterOrange > 50 && beforeOrange > 50 && afterOrange >= beforeOrange * 0.5) {
    throw new Error(
      `Không xác nhận được subtitle đã bị xóa (pixel cam trước=${beforeOrange}, sau=${afterOrange}).`
    );
  }
  log('Đã xóa xong toàn bộ subtitle trên track Text.');
}

/**
 * Quét cột icon khóa (x=40..48) phía trên Video track để tìm tọa độ Y chính xác
 * của các track Text đang hiển thị (trả về mảng Y theo thứ tự từ dưới lên: Text #1 trước).
 */
function detectTextTrackLockYs(rgba, videoY, minY = 510) {
  const fallback = [videoY - 48, videoY - 73, videoY - 98];
  if (!rgba || !videoY) return fallback;
  const { width, data } = rgba;
  const startY = Math.max(490, minY);
  const endY = Math.max(startY, videoY - 20);
  const activeRows = [];

  for (let y = startY; y <= endY; y++) {
    let maxLum = 0;
    let cyan = 0;
    for (let x = 40; x <= 48; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r + g + b) / 3;
      if (lum > maxLum) maxLum = lum;
      if (b - r > 12 && g > 60 && b > 70) cyan++;
    }
    if (maxLum > 55 || cyan > 0) activeRows.push(y);
  }

  if (activeRows.length === 0) return fallback;

  const clusters = [];
  let start = activeRows[0];
  let prev = activeRows[0];
  for (let i = 1; i < activeRows.length; i++) {
    if (activeRows[i] - prev > 6) {
      clusters.push(Math.round((start + prev) / 2));
      start = activeRows[i];
    }
    prev = activeRows[i];
  }
  clusters.push(Math.round((start + prev) / 2));

  // Đảo ngược để track dưới cùng ngay trên Video là Track #1 (index 0)
  return clusters.sort((a, b) => b - a);
}

module.exports = {
  getEditorSnapshotWithImage,
  findMediaTrackLockTargets,
  countOrangeSubtitlePixels,
  sampleLockStats,
  isLockIconLocked,
  detectTextTrackLockYs,
  getDeleteButtonPoint,
  lockMediaTracks,
  clearSubtitlesOnUnlockedTextTrack,
};
