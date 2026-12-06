'use strict';

const {
  CAPCUT_BUNDLE_ID,
  HOME_FRAME,
  log,
  sleep,
  copyUtf8ToClipboard,
  cuaCallRaw,
  cuaCall,
  getMainCapCutWindow,
  bringWindowToFront,
  dismissPopupWindows,
  isEditorWindow,
  isHomeWindow,
} = require('../cua-helpers.cjs');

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

  const b = main.bounds;
  if (Math.abs(b.width - HOME_FRAME.width) > 4 || Math.abs(b.height - HOME_FRAME.height) > 4) {
    log(`Chuẩn hóa kích thước cửa sổ Home về ${HOME_FRAME.width}x${HOME_FRAME.height}...`);
    cuaCallRaw('set_window_frame', { pid, window_id: main.window_id, ...HOME_FRAME, session }, { allowFail: true });
    sleep(400);
  }

  bringWindowToFront(pid, main.window_id, session);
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
        firstCardX: 360,
        firstCardY: Math.round(trashCy + 108),
      };
    }
  }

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

function filterTemplateBySearch(pid, windowId, anchor, queryText, session) {
  log(`Lọc dự án "${queryText}" qua ô Search...`);
  copyUtf8ToClipboard(queryText);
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

function locateProjectCard(pid, home, targetName, session) {
  const { windowId, bounds, screenshotWidth, screenshotHeight } = home;
  const allTitles = getDraftTitles(pid, windowId, session);
  log(`Tìm thấy ${allTitles.length} dự án trên Home (top 5: ${allTitles.slice(0, 5).join(', ') || 'trống'}).`);

  let anchor = getHomeProjectsAnchor(pid, windowId, bounds, screenshotWidth, screenshotHeight, session);
  ensureGridView(pid, windowId, anchor, session);
  anchor = getHomeProjectsAnchor(pid, windowId, bounds, screenshotWidth, screenshotHeight, session);

  let visibleTitles = getDraftTitles(pid, windowId, session);
  let usedSearch = false;
  if (visibleTitles[0] !== targetName) {
    filterTemplateBySearch(pid, windowId, anchor, targetName, session);
    usedSearch = true;
    visibleTitles = getDraftTitles(pid, windowId, session);
  }

  let cardX = anchor.firstCardX;
  const cardY = anchor.firstCardY;

  if (visibleTitles[0] !== targetName) {
    const idx = visibleTitles.indexOf(targetName);
    if (idx >= 0 && idx < 6) {
      cardX = 360 + idx * 164;
      log(`Tìm thấy "${targetName}" ở cột ${idx} (x=${cardX}).`);
    } else {
      throw new Error(
        `Không tìm thấy dự án "${targetName}" ở đầu danh sách (hiện có: ${visibleTitles.slice(0, 6).join(', ')}).`
      );
    }
  }

  return { anchor, cardX, cardY, visibleTitles, usedSearch };
}

function openCardAndWaitEditor(pid, homeWindowId, cardX, cardY, projectName, session) {
  log(`Mở dự án "${projectName}" tại (${cardX}, ${cardY})...`);
  bringWindowToFront(pid, homeWindowId, session);
  cuaCall('click', {
    pid,
    window_id: homeWindowId,
    x: cardX,
    y: cardY,
    delivery_mode: 'foreground',
    session,
  });

  const edDeadline = Date.now() + 15000;
  while (Date.now() < edDeadline) {
    sleep(700);
    const cur = getMainCapCutWindow(pid);
    if (cur && cur.window_id !== homeWindowId && isEditorWindow(pid, cur.window_id, session)) {
      log(`Đã vào màn hình Editor (window_id=${cur.window_id}).`);
      return cur;
    }
  }
  throw new Error(`Không thấy màn hình Editor mở ra sau khi click dự án "${projectName}".`);
}

function openExistingProject(pid, home, projectName, session) {
  const { cardX, cardY } = locateProjectCard(pid, home, projectName, session);
  return openCardAndWaitEditor(pid, home.windowId, cardX, cardY, projectName, session);
}

function duplicateRenameAndOpen(pid, home, opts) {
  const { windowId } = home;
  const session = opts.session;
  const { anchor, cardX, cardY, visibleTitles, usedSearch } = locateProjectCard(pid, home, opts.template, session);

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

  const newCardX = 360;
  const newCardY = anchor.firstCardY;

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

  return openCardAndWaitEditor(pid, windowId, newCardX, newCardY, opts.name, session);
}

module.exports = {
  ensureCapCutLaunched,
  ensureOnHomeScreen,
  getDraftTitles,
  openExistingProject,
  duplicateRenameAndOpen,
};
