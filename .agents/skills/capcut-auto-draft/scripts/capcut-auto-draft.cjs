#!/usr/bin/env node
'use strict';

/**
 * capcut-auto-draft.cjs
 *
 * Tự động hóa CapCut Desktop trên macOS theo kiến trúc Hybrid:
 *   - Pha JSON offline (--engine json / auto): < 0.5s, dùng Node.js + afinfo/mdls/sips
 *     để nhân bản template, chèn audio, xóa/nạp đa .srt áp preset blueprint từ template,
 *     nối video/ảnh nền giữ path gốc và kéo dài khớp cuối tập.
 *   - Pha GUI (cua-driver): mở project (--open), Auto captions (--generate-captions),
 *     hoặc thao tác trực tiếp trên Editor đang mở (--use-current).
 */

const fs = require('fs');
const path = require('path');
const {
  AUDIO_EXTS,
  log,
  cuaCallRaw,
  ensureDaemonRunning,
  saveDebugScreenshot,
  getMainCapCutWindow,
  dismissPopupWindows,
  isEditorWindow,
} = require('./cua-helpers.cjs');
const {
  ensureCapCutLaunched,
  ensureOnHomeScreen,
  openExistingProject,
  duplicateRenameAndOpen,
} = require('./steps/home.cjs');
const { normalizeEditorFrame, importAudioFolderAndAddToTimeline, appendMediaFilesToVideoTrack } = require('./steps/media.cjs');
const { runAutoCaptions, importSrtAndAddToTimeline, applyPresetsToTextTracks } = require('./steps/captions.cjs');
const { lockMediaTracks, clearSubtitlesOnUnlockedTextTrack } = require('./steps/timeline.cjs');
const {
  DEFAULT_DRAFTS_ROOT,
  createDraftFromTemplateJson,
  updateExistingDraftJson,
} = require('./steps/draft-json.cjs');

const VIDEO_IMAGE_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.jpg', '.jpeg', '.png', '.webp']);

function parseArgs(argv) {
  const opts = {
    engine: 'auto',
    draftsRoot: DEFAULT_DRAFTS_ROOT,
    template: 'cdp-template_new',
    name: '',
    project: '',
    openProject: '',
    useCurrent: false,
    overwrite: false,
    openAfterJson: false,
    autoQuit: true,
    audioDir: '',
    outroAudio: '',
    srtPaths: [],
    appendVideos: [],
    extendLastVideo: false,
    trackPresets: [],
    generateCaptions: null,
    waitCaptions: true,
    captionTimeoutSec: 300,
    lockMediaTracks: false,
    clearSubtitles: false,
    dryRun: false,
    debugDir: '/tmp/capcut-auto-draft-debug',
    session: `capcut_auto_${Date.now().toString(36)}`,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--engine' && argv[i + 1]) opts.engine = argv[++i].toLowerCase();
    else if (a === '--drafts-root' && argv[i + 1]) opts.draftsRoot = argv[++i];
    else if (a === '--template' && argv[i + 1]) opts.template = argv[++i];
    else if (a === '--name' && argv[i + 1]) opts.name = argv[++i];
    else if (a === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (a === '--open-project' && argv[i + 1]) opts.openProject = argv[++i];
    else if (a === '--use-current') opts.useCurrent = true;
    else if (a === '--overwrite') opts.overwrite = true;
    else if (a === '--open') opts.openAfterJson = true;
    else if (a === '--no-auto-quit') opts.autoQuit = false;
    else if (a === '--audio-dir' && argv[i + 1]) opts.audioDir = argv[++i];
    else if (a === '--outro-audio' && argv[i + 1]) opts.outroAudio = argv[++i];
    else if (a === '--srt' && argv[i + 1]) opts.srtPaths.push(argv[++i]);
    else if (a === '--append-video' && argv[i + 1]) opts.appendVideos.push(argv[++i]);
    else if (a === '--extend-last-video') opts.extendLastVideo = true;
    else if (a === '--track-presets' && argv[i + 1]) {
      const raw = argv[++i];
      for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
        const [idxStr, preset] = part.split(':').map((s) => s.trim());
        const trackIndex = Number(idxStr);
        if (!Number.isInteger(trackIndex) || trackIndex < 1 || !preset) {
          throw new Error(`--track-presets không hợp lệ ("${part}"). Định dạng đúng: "1:cdp,2:pinyin-v1,3:en"`);
        }
        opts.trackPresets.push({ trackIndex, preset });
      }
    }
    else if (a === '--generate-captions') opts.generateCaptions = true;
    else if (a === '--no-generate-captions') opts.generateCaptions = false;
    else if (a === '--wait-captions') opts.waitCaptions = true;
    else if (a === '--no-wait-captions') opts.waitCaptions = false;
    else if (a === '--caption-timeout' && argv[i + 1]) opts.captionTimeoutSec = Number(argv[++i]) || 300;
    else if (a === '--lock-media-tracks') opts.lockMediaTracks = true;
    else if (a === '--clear-subtitles') opts.clearSubtitles = true;
    else if (a === '--debug-dir' && argv[i + 1]) opts.debugDir = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--help' || a === '-h') {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Tham số không hợp lệ: ${a}`);
    }
  }

  if (!['auto', 'json', 'gui'].includes(opts.engine)) {
    throw new Error(`--engine phải là auto | json | gui (nhận "${opts.engine}").`);
  }
  if (opts.name && (opts.project || opts.openProject)) {
    throw new Error('Không dùng đồng thời --name với --project / --open-project.');
  }
  if (opts.project && opts.openProject && opts.project !== opts.openProject) {
    throw new Error('Không truyền hai tên khác nhau cho --project và --open-project.');
  }
  if (!opts.name && !opts.project && !opts.openProject && !opts.useCurrent) {
    throw new Error('Cần truyền một trong các tham số: --name "<tên mới>", --project "<tên sẵn có>", --open-project "<tên sẵn có>", hoặc --use-current.');
  }
  if (opts.engine === 'json' && opts.useCurrent) {
    throw new Error('Không dùng --engine json chung với --use-current (hãy truyền --project "<tên dự án>").');
  }
  if (opts.clearSubtitles) {
    opts.lockMediaTracks = true;
  }

  // Resolve engine
  let resolvedEngine = opts.engine;
  if (resolvedEngine === 'auto') {
    if (opts.useCurrent) {
      resolvedEngine = 'gui';
    } else if (opts.name || opts.project) {
      resolvedEngine = 'json';
    } else if (
      opts.openProject &&
      (opts.srtPaths.length > 0 || opts.appendVideos.length > 0 || opts.extendLastVideo || opts.outroAudio)
    ) {
      resolvedEngine = 'json';
      opts.openAfterJson = true;
    } else {
      resolvedEngine = 'gui';
    }
  }
  opts.resolvedEngine = resolvedEngine;

  if (opts.generateCaptions === null) {
    // Chỉ tự bật Auto captions khi chạy luồng GUI thuần với --audio-dir và chưa có --srt
    opts.generateCaptions = Boolean(resolvedEngine === 'gui' && opts.audioDir && opts.srtPaths.length === 0);
  }

  return opts;
}

function printUsage() {
  console.log(`Sử dụng:
  [Pha 1 - JSON < 0.5s] Khởi tạo dự án mới & nạp audio để cắt nối:
    node capcut-auto-draft.cjs --name "<tên tập mới>" --audio-dir "<chunks_dir>" [--outro-audio "<nhạc kết>"] [--open]

  [Pha 2 - JSON < 0.5s] Hậu kỳ giữ nguyên audio đã cắt, nạp đa .srt + preset + nền:
    node capcut-auto-draft.cjs --project "<tên tập>" --clear-subtitles \\
      --srt "<final.srt>" --srt "<pinyin.srt>" --srt "<en.srt>" \\
      --append-video "<bg.mp4>" --append-video "<bg.jpg>" --extend-last-video [--open]

  [GUI Mode] Thao tác trực tiếp trên Editor đang mở (--use-current) hoặc ép --engine gui:
    node capcut-auto-draft.cjs --use-current [options]

Tùy chọn:
  --engine <auto|json|gui>   Chọn engine thực thi (mặc định: auto)
  --template <tên>           Dự án mẫu để clone & rút 3 style subtitle blueprint (mặc định: cdp-template_new)
  --name <tên>               Tạo dự án mới từ template và đổi sang tên này
  --project <tên>            Tên dự án sẵn có để cập nhật bằng JSON engine
  --open-project <tên>       Mở dự án đã có (dùng JSON nếu có thay đổi media/srt, rồi mở trên UI)
  --use-current              Thao tác trực tiếp trên màn hình Editor đang mở (GUI)
  --overwrite                Cho phép ghi đè nếu dự án --name đã tồn tại (JSON engine)
  --open                     Mở CapCut Desktop vào thẳng dự án sau khi JSON engine ghi xong
  --no-auto-quit             Không tự thoát CapCut nếu app đang mở (chỉ báo lỗi)
  --audio-dir <đường dẫn>    Thư mục chứa các file audio cần import và đưa lên timeline
  --outro-audio <đường dẫn>  File nhạc kết nối thêm vào cuối track Audio
  --srt <đường dẫn>          File phụ đề (.srt/.lrc/.ass); truyền nhiều lần theo thứ tự track #1 -> #N
  --append-video <đường dẫn> Import video/ảnh (.mp4/.mov/.jpg/.png...) giữ path gốc và nối sau Video track
  --extend-last-video        Kéo dài clip cuối trên Main Video track khớp hết tổng thời lượng dự án
  --track-presets <spec>     (GUI) Áp preset cho từng track Text (vd: "1:cdp,2:pinyin-v1,3:en")
  --generate-captions        Chạy Text -> Auto captions -> Generate trên UI
  --no-generate-captions     Bỏ qua bước Auto captions
  --wait-captions            Chờ cửa sổ Generating captions... chạy xong (mặc định: bật)
  --no-wait-captions         Không chờ sau khi bấm Generate
  --caption-timeout <giây>   Thời gian chờ tối đa cho Auto captions (mặc định: 300)
  --lock-media-tracks        (GUI) Khóa track Video và các track Audio/Music
  --clear-subtitles          Xóa toàn bộ subtitle cũ trên track Text trước khi nạp .srt mới
  --drafts-root <đường dẫn>  Thư mục gốc com.lveditor.draft của CapCut
  --debug-dir <đường dẫn>    Nơi lưu ảnh chụp khi xảy ra lỗi GUI (mặc định: /tmp/capcut-auto-draft-debug)
  --dry-run                  Kiểm tra tham số & đường dẫn, không ghi file hay thao tác GUI`);
}

function validateInputPaths(opts) {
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

  if (opts.outroAudio) {
    const absOutro = path.resolve(opts.outroAudio);
    if (!fs.existsSync(absOutro) || !fs.statSync(absOutro).isFile()) {
      throw new Error(`File nhạc kết không tồn tại: ${absOutro}`);
    }
    if (!AUDIO_EXTS.has(path.extname(absOutro).toLowerCase())) {
      throw new Error(`Định dạng nhạc kết không hợp lệ: ${absOutro}`);
    }
    opts.outroAudio = absOutro;
  }

  if (opts.srtPaths.length > 0) {
    opts.srtPaths = opts.srtPaths.map((sp) => {
      const absSrt = path.resolve(sp);
      if (!fs.existsSync(absSrt) || !fs.statSync(absSrt).isFile()) {
        throw new Error(`File phụ đề không tồn tại: ${absSrt}`);
      }
      if (!['.srt', '.lrc', '.ass'].includes(path.extname(absSrt).toLowerCase())) {
        throw new Error(`Định dạng phụ đề không hợp lệ (chỉ hỗ trợ .srt, .lrc, .ass): ${absSrt}`);
      }
      return absSrt;
    });
  }

  if (opts.appendVideos.length > 0) {
    opts.appendVideos = opts.appendVideos.map((vp) => {
      const absV = path.resolve(vp);
      if (!fs.existsSync(absV) || !fs.statSync(absV).isFile()) {
        throw new Error(`File video/ảnh không tồn tại: ${absV}`);
      }
      const ext = path.extname(absV).toLowerCase();
      if (!VIDEO_IMAGE_EXTS.has(ext)) {
        throw new Error(`Định dạng video/ảnh không hợp lệ (${ext}): ${absV}`);
      }
      return absV;
    });
  }
}

function runGuiFollowUpForProject(projectName, opts, { needsPresets = false } = {}) {
  ensureDaemonRunning();
  let pid = null;
  let activeWinId = null;

  try {
    pid = ensureCapCutLaunched(opts.session);
    const home = ensureOnHomeScreen(pid, opts.session);
    activeWinId = home.windowId;
    const editorWin = openExistingProject(pid, home, projectName, opts.session);
    activeWinId = editorWin.window_id;
    normalizeEditorFrame(pid, editorWin, opts.session);

    if (opts.generateCaptions) {
      runAutoCaptions(pid, editorWin.window_id, opts);
    }
    if (needsPresets && opts.trackPresets.length > 0) {
      applyPresetsToTextTracks(pid, editorWin.window_id, opts.trackPresets, opts.session);
    }
  } catch (err) {
    if (pid) {
      saveDebugScreenshot(pid, activeWinId, opts.session, opts.debugDir, 'failure');
    }
    throw err;
  } finally {
    cuaCallRaw('end_session', { session: opts.session }, { allowFail: true });
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (process.platform !== 'darwin') {
    throw new Error(
      `Script hiện chỉ hỗ trợ macOS (darwin); hệ điều hành hiện tại là "${process.platform}".`
    );
  }

  validateInputPaths(opts);

  if (opts.dryRun) {
    log('=== DRY RUN ===');
    console.log(JSON.stringify(opts, null, 2));
    return;
  }

  // Nhánh 1: Hybrid JSON Engine (Pha 1 / Pha 2)
  if (opts.resolvedEngine === 'json') {
    try {
      const existingName = opts.project || opts.openProject;
      let targetProjectName = opts.name || existingName;

      if (opts.name) {
        const res = createDraftFromTemplateJson({
          draftsRoot: opts.draftsRoot,
          template: opts.template,
          name: opts.name,
          overwrite: opts.overwrite,
          audioDir: opts.audioDir,
          outroAudio: opts.outroAudio,
          srtPaths: opts.srtPaths,
          appendVideos: opts.appendVideos,
          extendLastVideo: opts.extendLastVideo,
          autoQuit: opts.autoQuit,
        });
        targetProjectName = res.projectName;
      } else {
        const res = updateExistingDraftJson({
          draftsRoot: opts.draftsRoot,
          project: existingName,
          template: opts.template,
          clearSubtitles: opts.clearSubtitles,
          srtPaths: opts.srtPaths,
          outroAudio: opts.outroAudio,
          appendVideos: opts.appendVideos,
          extendLastVideo: opts.extendLastVideo,
          autoQuit: opts.autoQuit,
        });
        targetProjectName = res.projectName;
      }

      // Nếu người dùng truyền thêm --track-presets mà KHÔNG có --srt mới, mở GUI chạy preset;
      // ngược lại nếu đã nạp --srt qua JSON, preset blueprint từ template đã được áp sẵn rồi.
      const needsPresetsGui = Boolean(opts.trackPresets.length > 0 && opts.srtPaths.length === 0);
      if (opts.openAfterJson || opts.generateCaptions || needsPresetsGui) {
        log(`Chuyển sang pha GUI (cua-driver) để mở "${targetProjectName}"...`);
        runGuiFollowUpForProject(targetProjectName, opts, { needsPresets: needsPresetsGui });
      }

      log(`HOÀN TẤT toàn bộ quy trình cho "${targetProjectName}"!`);
    } catch (err) {
      console.error(`[ERROR] ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }

  // Nhánh 2: GUI thuần (cua-driver) cho --use-current hoặc --engine gui
  ensureDaemonRunning();
  let pid = null;
  let activeWinId = null;

  try {
    pid = ensureCapCutLaunched(opts.session);
    let editorWin = null;

    if (opts.useCurrent) {
      const mainWin = getMainCapCutWindow(pid);
      if (!mainWin) throw new Error('Không tìm thấy cửa sổ CapCut đang mở.');
      dismissPopupWindows(pid, mainWin.window_id, opts.session);
      if (!isEditorWindow(pid, mainWin.window_id, opts.session)) {
        throw new Error('CapCut hiện không ở màn hình Editor (--use-current yêu cầu đang mở sẵn dự án).');
      }
      editorWin = mainWin;
    } else if (opts.openProject || opts.project) {
      const home = ensureOnHomeScreen(pid, opts.session);
      activeWinId = home.windowId;
      editorWin = openExistingProject(pid, home, opts.openProject || opts.project, opts.session);
    } else {
      const home = ensureOnHomeScreen(pid, opts.session);
      activeWinId = home.windowId;
      editorWin = duplicateRenameAndOpen(pid, home, opts);
    }

    activeWinId = editorWin.window_id;
    normalizeEditorFrame(pid, editorWin, opts.session);

    if (opts.audioDir) {
      importAudioFolderAndAddToTimeline(pid, editorWin.window_id, opts.audioDir, opts.session);
    }

    if (opts.generateCaptions) {
      runAutoCaptions(pid, editorWin.window_id, opts);
    }

    let videoY = null;
    if (opts.lockMediaTracks) {
      const lockRes = lockMediaTracks(pid, editorWin.window_id, opts.session);
      videoY = lockRes.videoY;
    }

    if (opts.clearSubtitles) {
      clearSubtitlesOnUnlockedTextTrack(pid, editorWin.window_id, videoY, opts.session);
    }

    for (const sp of opts.srtPaths) {
      importSrtAndAddToTimeline(pid, editorWin.window_id, sp, opts.session);
    }

    if (opts.trackPresets.length > 0) {
      applyPresetsToTextTracks(pid, editorWin.window_id, opts.trackPresets, opts.session);
    }

    if (opts.appendVideos.length > 0 || opts.extendLastVideo) {
      appendMediaFilesToVideoTrack(
        pid,
        editorWin.window_id,
        opts.appendVideos,
        { extendLastVideo: opts.extendLastVideo },
        opts.session
      );
    }

    const targetLabel = opts.openProject || opts.project || opts.name || 'dự án hiện tại';
    log(`HOÀN TẤT toàn bộ quy trình cho "${targetLabel}"!`);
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
