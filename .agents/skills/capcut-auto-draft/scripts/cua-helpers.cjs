'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync, spawnSync } = require('child_process');

const CAPCUT_BUNDLE_ID = 'com.lemon.lvoverseas';
const CUA_BIN = process.env.CUA_DRIVER_PATH || 'cua-driver';
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.aiff', '.opus']);

// Frame chuẩn để tọa độ custom UI ổn định mà không cần dò bằng screenshot
const HOME_FRAME = { x: 168, y: 66, width: 1104, height: 736 };
const EDITOR_FRAME = { x: 0, y: 25, width: 1440, height: 816 };

function log(msg) {
  const ts = new Date().toTimeString().slice(0, 8);
  console.log(`[${ts}] ${msg}`);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function copyUtf8ToClipboard(text) {
  execFileSync('pbcopy', [], {
    input: text,
    encoding: 'utf8',
    env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
  });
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
  const named = wins
    .filter((w) => w.title === 'CapCut' && w.bounds && w.bounds.width >= 800 && w.bounds.height >= 500)
    .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
  if (named.length > 0) return named[0];
  return wins.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0] || null;
}

function bringWindowToFront(pid, windowId, session) {
  let lastRes = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = cuaCallRaw('bring_to_front', { pid, window_id: windowId, session }, { allowFail: true });
    if (res.ok) return res.parsed;
    lastRes = res;
    const p = res.parsed;
    // CapCut có cửa sổ nổi EditPilot (layer 0 nhỏ ở góc dưới phải) khiến cua-driver trả status "partial"
    // dù cửa sổ chính đã focused=true và front_process_matches_target=true.
    if (p && p.exact_window_effect && p.exact_window_effect.focused && p.observed && p.observed.front_process_matches_target) {
      return p;
    }
    if (attempt < 3) {
      try {
        execFileSync('open', ['-a', 'CapCut']);
      } catch (_) {}
      sleep(350);
    }
  }
  throw new Error(`bring_to_front thất bại (window_id=${windowId}): ${lastRes.stdout || lastRes.stderr}`);
}

function dismissPopupWindows(pid, mainWindowId, session) {
  const wins = listCapCutWindows(pid).filter(
    (w) =>
      w.is_on_screen &&
      w.window_id !== mainWindowId &&
      w.bounds &&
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

function isEditorWindow(pid, windowId, session) {
  const res = cuaCallRaw(
    'get_window_state',
    {
      pid,
      window_id: windowId,
      include_screenshot: false,
      query: 'root_Media',
      max_elements: 15,
      timeout_ms: 4000,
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
      timeout_ms: 4000,
      session,
    },
    { allowFail: true }
  );
  return Boolean(res.ok && res.parsed && (res.parsed.tree_markdown || '').includes('HomePageDraft'));
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * Giải mã buffer PNG (8-bit RGBA/RGB) sang mảng pixel RGBA thuần Node.js (không cần thư viện ngoài).
 */
function decodePngRgba(pngBuffer) {
  const width = pngBuffer.readUInt32BE(16);
  const height = pngBuffer.readUInt32BE(20);
  const bitDepth = pngBuffer[24];
  const colorType = pngBuffer[25];
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`PNG format không hỗ trợ (bitDepth=${bitDepth}, colorType=${colorType})`);
  }

  let off = 8;
  const idats = [];
  while (off < pngBuffer.length) {
    const len = pngBuffer.readUInt32BE(off);
    const type = pngBuffer.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idats.push(pngBuffer.subarray(off + 8, off + 8 + len));
    else if (type === 'IEND') break;
    off += 12 + len;
  }

  const raw = zlib.inflateSync(Buffer.concat(idats));
  const srcBpp = colorType === 6 ? 4 : 3;
  const stride = width * srcBpp;
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  const rgba = Buffer.alloc(width * height * 4);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    for (let i = 0; i < stride; i++) {
      const v = raw[rowStart + 1 + i];
      const a = i >= srcBpp ? cur[i - srcBpp] : 0;
      const b = prev[i];
      const c = i >= srcBpp ? prev[i - srcBpp] : 0;
      let out = v;
      if (filter === 1) out = (v + a) & 255;
      else if (filter === 2) out = (v + b) & 255;
      else if (filter === 3) out = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) out = (v + paethPredictor(a, b, c)) & 255;
      cur[i] = out;
    }
    cur.copy(prev);

    if (srcBpp === 4) {
      cur.copy(rgba, y * width * 4);
    } else {
      for (let x = 0; x < width; x++) {
        const s = x * 3;
        const d = (y * width + x) * 4;
        rgba[d] = cur[s];
        rgba[d + 1] = cur[s + 1];
        rgba[d + 2] = cur[s + 2];
        rgba[d + 3] = 255;
      }
    }
  }

  return { width, height, data: rgba };
}

module.exports = {
  CAPCUT_BUNDLE_ID,
  CUA_BIN,
  AUDIO_EXTS,
  HOME_FRAME,
  EDITOR_FRAME,
  log,
  sleep,
  copyUtf8ToClipboard,
  cuaCallRaw,
  cuaCall,
  ensureDaemonRunning,
  saveDebugScreenshot,
  listCapCutWindows,
  getMainCapCutWindow,
  bringWindowToFront,
  dismissPopupWindows,
  isEditorWindow,
  isHomeWindow,
  decodePngRgba,
};
