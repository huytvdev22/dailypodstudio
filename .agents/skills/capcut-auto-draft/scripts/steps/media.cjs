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
 * Dùng chung cho mọi hộp thoại NSOpenPanel (Import audio, Import SRT, ...):
 * Tạo symlink ASCII /tmp/cc_in -> targetDir, mở Go to Folder (Cmd+Shift+G),
 * triple-click + Backspace + type_text('/tmp/cc_in') + Return, rồi Cmd+A -> bấm Import.
 */
function openPanelSelectAllAndImport(pid, openWin, targetDir, session) {
  const absDir = path.resolve(targetDir);
  const symlinkPath = '/tmp/cc_in';
  try {
    fs.rmSync(symlinkPath, { force: true });
  } catch (_) {}
  fs.symlinkSync(absDir, symlinkPath);

  try {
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

module.exports = {
  normalizeEditorFrame,
  findWindowByTitle,
  openPanelSelectAllAndImport,
  importAudioFolderAndAddToTimeline,
};
