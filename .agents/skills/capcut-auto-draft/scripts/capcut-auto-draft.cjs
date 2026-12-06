#!/usr/bin/env node
'use strict';

/**
 * capcut-auto-draft.cjs
 *
 * Tự động hóa quy trình tạo draft CapCut trên macOS qua `cua-driver`:
 *   1. Đảm bảo daemon CuaDriver.app và CapCut đang chạy; tắt popup phụ nếu có.
 *   2. Quay về màn hình Home (nếu đang ở Editor), chuẩn hóa kích thước cửa sổ.
 *   3. Tìm dự án mẫu (--template), đảm bảo Grid View, Duplicate -> Rename -> Mở dự án.
 *   4. Import toàn bộ file audio từ --audio-dir (qua NSOpenPanel + Go to Folder) và kéo xuống Timeline.
 *   5. Chuyển sang Text -> Auto captions -> Generate và (tùy chọn) chờ hoàn tất.
 *
 * Thiết kế không chụp screenshot trong luồng chạy bình thường; chỉ lưu ảnh debug khi gặp lỗi.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const CAPCUT_BUNDLE_ID = 'com.lemon.lvoverseas';
const CUA_BIN = process.env.CUA_DRIVER_PATH || 'cua-driver';
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.aiff', '.opus']);

// Frame chuẩn để tọa độ custom UI ổn định mà không cần dò bằng screenshot
const HOME_FRAME = { x: 168, y: 66, width: 1104, height: 736 };
const EDITOR_FRAME = { x: 0, y: 25, width: 1440, height: 816 };

function parseArgs(argv) {
  const opts = {
    template: 'cdp-template_new',
    name: '',
    audioDir: '',
    generateCaptions: null,
    waitCaptions: true,
    captionTimeoutSec: 300,
    dryRun: false,
    debugDir: '/tmp/capcut-auto-draft-debug',
    session: `capcut_auto_${Date.now().toString(36)}`,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--template' && argv[i + 1]) opts.template = argv[++i];
    else if (a === '--name' && argv[i + 1]) opts.name = argv[++i];
    else if (a === '--audio-dir' && argv[i + 1]) opts.audioDir = argv[++i];
    else if (a === '--generate-captions') opts.generateCaptions = true;
    else if (a === '--no-generate-captions') opts.generateCaptions = false;
    else if (a === '--wait-captions') opts.waitCaptions = true;
    else if (a === '--no-wait-captions') opts.waitCaptions = false;
    else if (a === '--caption-timeout' && argv[i + 1]) opts.captionTimeoutSec = Number(argv[++i]) || 300;
    else if (a === '--debug-dir' && argv[i + 1]) opts.debugDir = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--help' || a === '-h') {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Tham số không hợp lệ: ${a}`);
    }
  }

  if (!opts.name) {
    throw new Error('Thiếu tham số bắt buộc: --name "<tên dự án mới>"');
  }
  if (opts.generateCaptions === null) {
    opts.generateCaptions = Boolean(opts.audioDir);
  }
  return opts;
}

function printUsage() {
  console.log(`Sử dụng:
  node capcut-auto-draft.cjs --name "<tên dự án mới>" [options]

Tùy chọn:
  --template <tên>           Tên dự án mẫu để duplicate (mặc định: cdp-template_new)
  --name <tên>               Tên dự án mới sau khi rename (bắt buộc)
  --audio-dir <đường dẫn>    Thư mục chứa các file audio cần import và đưa lên timeline
  --generate-captions        Chạy Text -> Auto captions -> Generate (mặc định: bật khi có --audio-dir)
  --no-generate-captions     Bỏ qua bước Auto captions
  --wait-captions            Chờ cửa sổ Generating captions... chạy xong (mặc định: bật)
  --no-wait-captions         Không chờ sau khi bấm Generate
  --caption-timeout <giây>   Thời gian chờ tối đa cho Auto captions (mặc định: 300)
  --debug-dir <đường dẫn>    Nơi lưu ảnh chụp khi xảy ra lỗi (mặc định: /tmp/capcut-auto-draft-debug)
  --dry-run                  Kiểm tra môi trường & đầu vào, không thao tác GUI`);
}

function copyUtf8ToClipboard(text) {
  execFileSync('pbcopy', [], {
    input: text,
    encoding: 'utf8',
    env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
  });
}

function log(msg) {
  const ts = new Date().toTimeString().slice(0, 8);
  console.log(`[${ts}] ${msg}`);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function cuaCallRaw(tool, argsObj, { allowFail = false } = {}) {
  const res = spawnSync(CUA_BIN, ['call', tool, JSON.stringify(argsObj)], {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });

  const out = (res.stdout || '').trim();
  const err = (res.stderr || '').trim();

  if (res.status !== 0) {
    if (allowFail) {
      let parsed = null;
      try {
        parsed = out ? JSON.parse(out) : null;
      } catch (_) {}
      return { ok: false, status: res.status, parsed, stdout: out, stderr: err };
    }
    throw new Error(`cua-driver call ${tool} thất bại (exit ${res.status}): ${out || err}`);
  }

  let parsed = null;
  try {
    parsed = out ? JSON.parse(out) : {};
  } catch (e) {
    if (allowFail) return { ok: false, status: res.status, parsed: null, stdout: out, stderr: err };
    throw new Error(`Không parse được JSON từ ${tool}: ${e.message}\nOutput: ${out.slice(0, 500)}`);
  }
  return { ok: true, status: 0, parsed, stdout: out, stderr: err };
}

function cuaCall(tool, argsObj) {
  return cuaCallRaw(tool, argsObj, { allowFail: false }).parsed;
}

function ensureDaemonRunning() {
  const check = spawnSync(CUA_BIN, ['status'], { encoding: 'utf8' });
  if (check.status === 0 && /daemon is running/i.test(check.stdout || '')) {
    return;
  }
  log('Daemon CuaDriver chưa chạy, đang khởi động /Applications/CuaDriver.app...');
  execFileSync('open', ['-g', '-a', '/Applications/CuaDriver.app']);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    sleep(600);
    const st = spawnSync(CUA_BIN, ['status'], { encoding: 'utf8' });
    if (st.status === 0 && /daemon is running/i.test(st.stdout || '')) {
      log('Daemon CuaDriver đã sẵn sàng.');
      return;
    }
  }
  throw new Error('Không thể khởi động daemon CuaDriver sau 15 giây.');
}

function saveDebugScreenshot(pid, windowId, session, debugDir, label) {
  try {
    fs.mkdirSync(debugDir, { recursive: true });
    const file = path.join(debugDir, `${Date.now()}_${label}.png`);
    const res = windowId
      ? cuaCallRaw(
          'get_window_state',
          { pid, window_id: windowId, include_screenshot: true, include_accessibility_tree: false, session },
          { allowFail: true }
        )
      : cuaCallRaw('get_desktop_state', { session }, { allowFail: true });
    if (res.ok && res.parsed && res.parsed.screenshot_png_b64) {
      fs.writeFileSync(file, Buffer.from(res.parsed.screenshot_png_b64, 'base64'));
      log(`Đã lưu ảnh debug lỗi: ${file}`);
    }
  } catch (_) {}
}

function listCapCutWindows(pid) {
  const res = cuaCall('list_windows', { pid });
  return res.windows || [];
}

function getMainCapCutWindow(pid) {
  const wins = listCapCutWindows(pid).filter((w) => w.is_on_screen && w.layer === 0);
  // Ưu tiên cửa sổ tên "CapCut" lớn nhất
  const named = wins
    .filter((w) => w.title === 'CapCut' && w.bounds && w.bounds.width >= 800 && w.bounds.height >= 500)
    .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
  if (named.length > 0) return named[0];
  return wins.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0] || null;
}

function bringWindowToFront(pid, windowId, session) {
  const res = cuaCallRaw('bring_to_front', { pid, window_id: windowId, session }, { allowFail: true });
  if (res.ok) return res.parsed;
  const p = res.parsed;
  // CapCut có cửa sổ nổi EditPilot (layer 0 nhỏ ở góc dưới phải) khiến cua-driver trả status "partial"
  // dù cửa sổ chính đã focused=true và front_process_matches_target=true.
  if (p && p.exact_window_effect && p.exact_window_effect.focused && p.observed && p.observed.front_process_matches_target) {
    return p;
  }
  throw new Error(`bring_to_front thất bại (window_id=${windowId}): ${res.stdout || res.stderr}`);
}

function dismissPopupWindows(pid, mainWindowId, session) {
  const wins = listCapCutWindows(pid).filter(
    (w) =>
      w.is_on_screen &&
      w.window_id !== mainWindowId &&
      w.bounds &&
      // Bỏ qua nút nổi EditPilot nhỏ góc dưới phải (~183x88) hoặc tooltip cực nhỏ
      !(w.bounds.width <= 200 && w.bounds.height <= 100) &&
      w.bounds.width > 50 &&
      w.bounds.height > 50
  );

  for (const w of wins) {
    log(`Phát hiện cửa sổ phụ (id=${w.window_id}, title="${w.title || ''}", ${w.bounds.width}x${w.bounds.height}), gửi Esc để đóng...`);
    cuaCallRaw('bring_to_front', { pid, window_id: w.window_id, session }, { allowFail: true });
    cuaCallRaw(
      'press_key',
      { pid, window_id: w.window_id, key: 'escape', delivery_mode: 'foreground', session },
      { allowFail: true }
    );
    sleep(400);
  }
}

function ensureCapCutLaunched(session) {
  const apps = cuaCall('list_apps', {}).apps || [];
  const capcut = apps.find((a) => a.bundle_id === CAPCUT_BUNDLE_ID);
  if (!capcut) {
    throw new Error('Không tìm thấy CapCut (com.lemon.lvoverseas) trên máy.');
  }
  if (capcut.running && capcut.pid > 0) {
    log(`CapCut đang chạy (pid=${capcut.pid}).`);
    return capcut.pid;
  }
  log('Đang mở CapCut...');
  const launched = cuaCall('launch_app', { bundle_id: CAPCUT_BUNDLE_ID, session });
  const pid = launched.pid;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const main = getMainCapCutWindow(pid);
    if (main) {
      sleep(800);
      return pid;
    }
    sleep(500);
  }
  throw new Error('CapCut khởi động quá chậm (không thấy cửa sổ chính sau 20s).');
}

function isEditorWindow(pid, windowId, session) {
  const res = cuaCallRaw(
    'get_window_state',
    {
      pid,
      window_id: windowId,
      include_screenshot: false,
      query: 'root_Media',
      max_elements: 15,
      session,
    },
    { allowFail: true }
  );
  return Boolean(res.ok && res.parsed && (res.parsed.tree_markdown || '').includes('root_Media'));
}

function isHomeWindow(pid, windowId, session) {
  const res = cuaCallRaw(
    'get_window_state',
    {
      pid,
      window_id: windowId,
      include_screenshot: false,
      query: 'HomePageDraft',
      max_elements: 15,
      session,
    },
    { allowFail: true }
  );
  return Boolean(res.ok && res.parsed && (res.parsed.tree_markdown || '').includes('HomePageDraft'));
}

function ensureOnHomeScreen(pid, session) {
  let main = getMainCapCutWindow(pid);
  if (!main) throw new Error('Không tìm thấy cửa sổ chính của CapCut.');

  dismissPopupWindows(pid, main.window_id, session);

  if (isEditorWindow(pid, main.window_id, session)) {
    log(`CapCut đang ở màn hình Editor (window_id=${main.window_id}), quay về Home...`);
    cuaCall('invoke_menu', {
      pid,
      window_id: main.window_id,
      path: ['CapCut', 'Back to home page'],
      delivery_mode: 'foreground',
      session,
    });
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      sleep(600);
      const cur = getMainCapCutWindow(pid);
      if (cur && isHomeWindow(pid, cur.window_id, session)) {
        main = cur;
        break;
      }
    }
  }

  if (!isHomeWindow(pid, main.window_id, session)) {
    throw new Error(`Không xác nhận được màn hình Home của CapCut (window_id=${main.window_id}).`);
  }

  dismissPopupWindows(pid, main.window_id, session);

  // Chuẩn hóa frame Home về 1104x736 để mọi tỷ lệ pixel đồng nhất
  const b = main.bounds;
  if (Math.abs(b.width - HOME_FRAME.width) > 4 || Math.abs(b.height - HOME_FRAME.height) > 4) {
    log(`Chuẩn hóa kích thước cửa sổ Home về ${HOME_FRAME.width}x${HOME_FRAME.height}...`);
    cuaCallRaw('set_window_frame', { pid, window_id: main.window_id, ...HOME_FRAME, session }, { allowFail: true });
    sleep(400);
  }

  bringWindowToFront(pid, main.window_id, session);
  // Nạp 1 lần screenshot context cho cua-driver (không lưu file)
  const snap = cuaCall('get_window_state', {
    pid,
    window_id: main.window_id,
    include_screenshot: true,
    include_accessibility_tree: false,
    session,
  });

  return {
    windowId: main.window_id,
    bounds: snap.window_bounds || main.bounds,
    screenshotWidth: snap.screenshot_width,
    screenshotHeight: snap.screenshot_height,
  };
}

function getDraftTitles(pid, windowId, session) {
  const st = cuaCall('get_window_state', {
    pid,
    window_id: windowId,
    include_screenshot: false,
    query: 'HomePageDraftTitle',
    max_elements: 100,
    session,
  });
  const titles = [];
  for (const line of (st.tree_markdown || '').split('\n')) {
    const m = line.match(/HomePageDraftTitle:([^"]+)"/);
    if (m) titles.push(m[1]);
  }
  return titles;
}

/**
 * Lấy tọa độ nút Trash (automationrecycleBinBtn) bằng verify_state để định vị
 * hàng điều khiển Projects (Search / View Switcher / Grid hàng 1) không phụ thuộc độ cuộn.
 */
function getHomeProjectsAnchor(pid, windowId, bounds, screenshotWidth, screenshotHeight, session) {
  const res = cuaCallRaw(
    'verify_state',
    {
      pid,
      window_id: windowId,
      stable_samples: 1,
      timeout_ms: 2000,
      session,
      expect: [{ element: { selector: { role: 'AXButton', label_contains: 'automationrecycleBinBtn' }, exists: true } }],
    },
    { allowFail: true }
  );

  if (res.ok && res.parsed && res.parsed.predicates && res.parsed.predicates[0] && res.parsed.predicates[0].observed_json) {
    const obs = JSON.parse(res.parsed.predicates[0].observed_json);
    if (obs.frame && bounds && bounds.width > 0 && bounds.height > 0) {
      const scaleX = screenshotWidth / bounds.width;
      const scaleY = screenshotHeight / bounds.height;
      const trashCx = (obs.frame.x + obs.frame.w / 2 - bounds.x) * scaleX;
      const trashCy = (obs.frame.y + obs.frame.h / 2 - bounds.y) * scaleY;
      return {
        trashX: Math.round(trashCx),
        trashY: Math.round(trashCy),
        viewBtnX: Math.round(trashCx - 74),
        viewBtnY: Math.round(trashCy),
        searchBtnX: Math.round(trashCx - 124),
        searchBtnY: Math.round(trashCy),
        // Trong Grid View chuẩn 1104x736 (screenshot 1366x911): hàng card đầu cách thanh Projects ~108px
        firstCardX: 360,
        firstCardY: Math.round(trashCy + 108),
      };
    }
  }

  // Fallback theo frame chuẩn 1104x736 chưa cuộn
  return {
    trashX: 1142,
    trashY: 612,
    viewBtnX: 1068,
    viewBtnY: 612,
    searchBtnX: 1018,
    searchBtnY: 612,
    firstCardX: 360,
    firstCardY: 720,
  };
}

function ensureGridView(pid, windowId, anchor, session) {
  // Mở dropdown View Switcher và chọn mục đầu tiên ("Grid") nằm ngay dưới nút (~+37px)
  bringWindowToFront(pid, windowId, session);
  cuaCall('run_steps', {
    pid,
    window_id: windowId,
    delivery_mode: 'foreground',
    delay_ms: 250,
    session,
    steps: [
      { click: { x: anchor.viewBtnX, y: anchor.viewBtnY } },
      { click: { x: anchor.viewBtnX, y: anchor.viewBtnY + 37 } },
    ],
  });
  sleep(400);
}

function filterTemplateBySearch(pid, windowId, anchor, templateName, session) {
  log(`Lọc dự án mẫu "${templateName}" qua ô Search...`);
  copyUtf8ToClipboard(templateName);
  bringWindowToFront(pid, windowId, session);
  cuaCall('run_steps', {
    pid,
    window_id: windowId,
    delivery_mode: 'foreground',
    delay_ms: 250,
    session,
    steps: [
      { click: { x: anchor.searchBtnX, y: anchor.searchBtnY } },
      { hotkey: { keys: ['cmd', 'a'] } },
      { hotkey: { keys: ['cmd', 'v'] } },
      { press_key: { key: 'return' } },
    ],
  });
  sleep(700);
}

function duplicateRenameAndOpen(pid, home, opts) {
  const { windowId, bounds, screenshotWidth, screenshotHeight } = home;
  const session = opts.session;

  const allTitles = getDraftTitles(pid, windowId, session);
  log(`Tìm thấy ${allTitles.length} dự án trên Home (top 5: ${allTitles.slice(0, 5).join(', ') || 'trống'}).`);

  let anchor = getHomeProjectsAnchor(pid, windowId, bounds, screenshotWidth, screenshotHeight, session);
  ensureGridView(pid, windowId, anchor, session);

  // Đọc lại anchor sau khi chuyển Grid View phòng layout dịch nhẹ
  anchor = getHomeProjectsAnchor(pid, windowId, bounds, screenshotWidth, screenshotHeight, session);

  // Nếu template chưa ở vị trí đầu tiên (index 0), lọc bằng Search để đẩy nó lên vị trí thẻ đầu tiên
  let visibleTitles = getDraftTitles(pid, windowId, session);
  let usedSearch = false;
  if (visibleTitles[0] !== opts.template) {
    filterTemplateBySearch(pid, windowId, anchor, opts.template, session);
    usedSearch = true;
    visibleTitles = getDraftTitles(pid, windowId, session);
  }

  if (visibleTitles[0] !== opts.template) {
    // Fallback: tìm vị trí trong 6 cột hàng đầu nếu search không lọc được
    const idx = visibleTitles.indexOf(opts.template);
    if (idx >= 0 && idx < 6) {
      anchor.firstCardX = 360 + idx * 164;
      log(`Tìm thấy "${opts.template}" ở cột ${idx} (x=${anchor.firstCardX}).`);
    } else {
      throw new Error(
        `Không tìm thấy dự án mẫu "${opts.template}" ở đầu danh sách (hiện có: ${visibleTitles.slice(0, 6).join(', ')}).`
      );
    }
  }

  const cardX = anchor.firstCardX;
  const cardY = anchor.firstCardY;

  // 1. Duplicate: Right-click thẻ -> bấm mục Duplicate (+60px X, +108px Y từ tâm card)
  log(`Duplicate dự án "${opts.template}" tại (${cardX}, ${cardY})...`);
  const beforeCount = visibleTitles.length;
  bringWindowToFront(pid, windowId, session);
  cuaCall('run_steps', {
    pid,
    window_id: windowId,
    delivery_mode: 'foreground',
    delay_ms: 300,
    session,
    steps: [
      { right_click: { x: cardX, y: cardY } },
      { click: { x: cardX + 60, y: cardY + 108 } },
    ],
  });

  // Đợi bản copy xuất hiện
  let dupTitle = '';
  const dupDeadline = Date.now() + 8000;
  while (Date.now() < dupDeadline) {
    sleep(500);
    const afterTitles = getDraftTitles(pid, windowId, session);
    if (afterTitles.length > beforeCount || (afterTitles[0] && afterTitles[0] !== opts.template && afterTitles[0].includes(opts.template))) {
      dupTitle = afterTitles[0];
      break;
    }
  }
  if (!dupTitle) {
    throw new Error('Không thấy dự án duplicate mới xuất hiện sau khi bấm Duplicate.');
  }
  log(`Đã duplicate thành: "${dupTitle}".`);

  // Bản duplicate luôn nằm ở thẻ đầu tiên (cột 0 = x 360)
  const newCardX = usedSearch ? 360 : 360;
  const newCardY = anchor.firstCardY;

  // 2. Rename: Right-click thẻ mới -> bấm Rename (+60px X, +62px Y) -> Cmd+A -> Cmd+V -> Return
  log(`Đổi tên "${dupTitle}" -> "${opts.name}"...`);
  copyUtf8ToClipboard(opts.name);
  bringWindowToFront(pid, windowId, session);
  cuaCall('run_steps', {
    pid,
    window_id: windowId,
    delivery_mode: 'foreground',
    delay_ms: 300,
    session,
    steps: [
      { right_click: { x: newCardX, y: newCardY } },
      { click: { x: newCardX + 60, y: newCardY + 62 } },
    ],
  });
  sleep(350);
  cuaCall('run_steps', {
    pid,
    window_id: windowId,
    delivery_mode: 'foreground',
    delay_ms: 200,
    session,
    steps: [
      { hotkey: { keys: ['cmd', 'a'] } },
      { hotkey: { keys: ['cmd', 'v'] } },
      { press_key: { key: 'return' } },
    ],
  });

  // Nếu vừa lọc bằng Search, dự án sau khi đổi tên sẽ không còn khớp từ khóa template nữa -> bấm nút (x) xóa Search
  if (usedSearch) {
    sleep(400);
    log('Xóa bộ lọc Search để hiển thị lại dự án vừa đổi tên...');
    bringWindowToFront(pid, windowId, session);
    cuaCall('click', {
      pid,
      window_id: windowId,
      x: anchor.searchBtnX,
      y: anchor.searchBtnY,
      delivery_mode: 'foreground',
      session,
    });
    sleep(600);
  }

  // Verify tên mới trên cây AX; nếu chưa thấy (ví dụ ô Search đang mở sẵn từ trước), bấm (x) xóa Search rồi kiểm tra lại
  let renamedOk = false;
  let clearedSearchRetry = false;
  const renDeadline = Date.now() + 7000;
  while (Date.now() < renDeadline) {
    sleep(400);
    const titlesNow = getDraftTitles(pid, windowId, session);
    if (titlesNow[0] === opts.name) {
      renamedOk = true;
      break;
    }
    if (!usedSearch && !clearedSearchRetry && Date.now() > renDeadline - 5000) {
      clearedSearchRetry = true;
      log('Chưa thấy tên mới trên danh sách, thử bấm (x) xóa ô Search...');
      bringWindowToFront(pid, windowId, session);
      cuaCall('click', {
        pid,
        window_id: windowId,
        x: anchor.searchBtnX,
        y: anchor.searchBtnY,
        delivery_mode: 'foreground',
        session,
      });
      sleep(500);
    }
  }
  if (!renamedOk) {
    throw new Error(`Không xác nhận được tên dự án mới "${opts.name}" sau khi Rename.`);
  }
  log(`Xác nhận đã đổi tên thành "${opts.name}".`);

  // 3. Mở dự án mới
  log(`Mở dự án "${opts.name}"...`);
  bringWindowToFront(pid, windowId, session);
  cuaCall('click', {
    pid,
    window_id: windowId,
    x: newCardX,
    y: newCardY,
    delivery_mode: 'foreground',
    session,
  });

  // Chờ cửa sổ Editor xuất hiện
  const edDeadline = Date.now() + 15000;
  while (Date.now() < edDeadline) {
    sleep(700);
    const cur = getMainCapCutWindow(pid);
    if (cur && cur.window_id !== windowId && isEditorWindow(pid, cur.window_id, session)) {
      log(`Đã vào màn hình Editor (window_id=${cur.window_id}).`);
      return cur;
    }
  }
  throw new Error('Không thấy màn hình Editor mở ra sau khi click dự án.');
}

function normalizeEditorFrame(pid, editorWin, session) {
  const b = editorWin.bounds;
  if (Math.abs(b.width - EDITOR_FRAME.width) > 4 || Math.abs(b.height - EDITOR_FRAME.height) > 4) {
    log(`Chuẩn hóa kích thước Editor về ${EDITOR_FRAME.width}x${EDITOR_FRAME.height}...`);
    cuaCallRaw('set_window_frame', { pid, window_id: editorWin.window_id, ...EDITOR_FRAME, session }, { allowFail: true });
    sleep(500);
  }
  bringWindowToFront(pid, editorWin.window_id, session);
  // Nạp screenshot context cho session hiện tại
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
    (w) => w.is_on_screen && w.window_id !== openWindowId && w.title === '' && w.bounds && w.bounds.width >= 300 && w.bounds.height >= 40 && w.bounds.height <= 400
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

function importAudioFolderAndAddToTimeline(pid, editorWindowId, audioDir, session) {
  const absDir = path.resolve(audioDir);
  const audioFiles = fs
    .readdirSync(absDir)
    .filter((f) => !f.startsWith('.') && AUDIO_EXTS.has(path.extname(f).toLowerCase()))
    .sort();
  log(`Chuẩn bị import ${audioFiles.length} file audio từ "${absDir}": ${audioFiles.join(', ')}`);

  // Tạo symlink ASCII thuần (không dấu, không dính Telex) để gõ thẳng vào Go to Folder của NSOpenPanel
  // (app Qt như CapCut trên macOS chặn Cmd+V trên NSOpenPanel và set_value trên GoToWindow làm crash cua-driver 0.73.1)
  const symlinkPath = '/tmp/cc_in';
  try {
    fs.rmSync(symlinkPath, { force: true });
  } catch (_) {}
  fs.symlinkSync(absDir, symlinkPath);

  try {
    // 1. Bấm nút "+ Import" tại (168, 95) trên Editor chuẩn 1440x816
    bringWindowToFront(pid, editorWindowId, session);
    cuaCall('click', {
      pid,
      window_id: editorWindowId,
      x: 168,
      y: 95,
      delivery_mode: 'foreground',
      session,
    });

    // Đợi cửa sổ Open (NSOpenPanel) mở ra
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

    // 2. Mở sheet Go to Folder (Cmd+Shift+G), gõ đường dẫn symlink ASCII qua desktop scope và nhấn Return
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

    // Đợi GoToWindow đóng
    sleep(700);
    if (findGoToSheet(pid, openWin.window_id, session)) {
      cuaCallRaw('press_key', { scope: 'desktop', key: 'return', session }, { allowFail: true });
      sleep(700);
    }
    if (findGoToSheet(pid, openWin.window_id, session)) {
      throw new Error(`Sheet Go to Folder không đóng sau khi nhập "${symlinkPath}" -> "${absDir}".`);
    }

    // 3. Chọn toàn bộ file trong thư mục đích (Cmd+A) và bấm nút Import
    log('Chọn toàn bộ file audio trong thư mục và bấm Import...');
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

    // Đợi hộp thoại Open đóng lại
    const closeDeadline = Date.now() + 8000;
    while (Date.now() < closeDeadline) {
      sleep(400);
      if (!findWindowByTitle(pid, 'Open')) break;
    }
    if (findWindowByTitle(pid, 'Open')) {
      throw new Error('Hộp thoại Open không đóng sau khi bấm Import.');
    }
    sleep(1200);

    // 4. Kéo thả nhóm file đang được chọn sẵn từ Media Bin (210, 230) xuống track Audio trên Timeline (280, 675)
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
  } finally {
    try {
      fs.unlinkSync(symlinkPath);
    } catch (_) {}
  }
}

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
      { click: { x: 122, y: 55 } }, // Tab Text
      { click: { x: 65, y: 215 } }, // Mục Auto captions
    ],
  });
  sleep(600);

  // Click vùng xanh bên dưới nút Generate (410, 409) để tránh badge "... left this month" ở góc trên phải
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

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (process.platform !== 'darwin') {
    throw new Error(
      `Script hiện chỉ hỗ trợ macOS (darwin); hệ điều hành hiện tại là "${process.platform}". Cần bổ sung nhánh cho nền tảng này khi chạy trên máy đích.`
    );
  }

  if (opts.audioDir) {
    const absDir = path.resolve(opts.audioDir);
    if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
      throw new Error(`Thư mục audio không tồn tại: ${absDir}`);
    }
    const files = fs.readdirSync(absDir).filter((f) => !f.startsWith('.') && AUDIO_EXTS.has(path.extname(f).toLowerCase()));
    if (files.length === 0) {
      throw new Error(`Không tìm thấy file audio nào trong: ${absDir}`);
    }
    opts.audioDir = absDir;
  }

  ensureDaemonRunning();

  if (opts.dryRun) {
    log('=== DRY RUN ===');
    console.log(JSON.stringify(opts, null, 2));
    return;
  }

  let pid = null;
  let activeWinId = null;

  try {
    pid = ensureCapCutLaunched(opts.session);
    const home = ensureOnHomeScreen(pid, opts.session);
    activeWinId = home.windowId;

    const editorWin = duplicateRenameAndOpen(pid, home, opts);
    activeWinId = editorWin.window_id;
    normalizeEditorFrame(pid, editorWin, opts.session);

    if (opts.audioDir) {
      importAudioFolderAndAddToTimeline(pid, editorWin.window_id, opts.audioDir, opts.session);
    }

    if (opts.generateCaptions) {
      runAutoCaptions(pid, editorWin.window_id, opts);
    }

    log(`HOÀN TẤT toàn bộ quy trình cho dự án "${opts.name}"!`);
  } catch (err) {
    console.error(`[ERROR] ${err.message}`);
    if (pid) {
      saveDebugScreenshot(pid, activeWinId, opts.session, opts.debugDir, 'failure');
    }
    process.exitCode = 1;
  } finally {
    cuaCallRaw('end_session', { session: opts.session }, { allowFail: true });
  }
}

main();
