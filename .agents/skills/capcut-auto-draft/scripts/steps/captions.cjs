'use strict';

const { log, sleep, cuaCall, listCapCutWindows, bringWindowToFront } = require('../cua-helpers.cjs');

function findGeneratingCaptionsWindow(pid, editorWindowId) {
  return (
    listCapCutWindows(pid).find(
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

module.exports = {
  runAutoCaptions,
};
