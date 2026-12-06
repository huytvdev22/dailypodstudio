'use strict';

const fs = require('fs');
const path = require('path');
const { log, sleep, cuaCall, cuaCallRaw, bringWindowToFront } = require('../cua-helpers.cjs');
const { findWindowByTitle, openPanelSelectAllAndImport } = require('./media.cjs');
const {
  getEditorSnapshotWithImage,
  findMediaTrackLockTargets,
  countOrangeSubtitlePixels,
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

function movePlayheadToStart(pid, editorWindowId, session) {
  const attempts = [
    [{ click: { x: 174, y: 478 } }],
    [{ click: { x: 172, y: 478 } }, { press_key: { key: 'home' } }],
    [{ click: { x: 170, y: 478 } }],
  ];

  let cur = getCurrentProgress(pid, editorWindowId, session);
  if (cur === '00:00:00:00') {
    log('Playhead đã ở đúng mốc 00:00:00:00.');
    return;
  }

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
      log(`Đã đưa Playhead về đúng mốc 00:00:00:00 (lần thử ${i + 1}).`);
      return;
    }
  }
  log(`Cảnh báo: currentProgress hiện tại là "${cur}" (kỳ vọng 00:00:00:00).`);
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

module.exports = {
  runAutoCaptions,
  importSrtAndAddToTimeline,
};
