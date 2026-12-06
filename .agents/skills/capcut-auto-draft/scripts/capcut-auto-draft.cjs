#!/usr/bin/env node
'use strict';

/**
 * capcut-auto-draft.cjs
 *
 * Tự động hóa các quy trình CapCut Desktop trên macOS qua `cua-driver`:
 *   - Tạo draft mới từ template (--name), import thư mục audio (--audio-dir), chạy Auto captions.
 *   - Hoặc mở dự án sẵn có (--open-project) / thao tác trực tiếp trên Editor đang mở (--use-current).
 *   - Khóa các track Video & Audio/Music (--lock-media-tracks) và xóa toàn bộ subtitle (--clear-subtitles).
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

const VIDEO_IMAGE_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.jpg', '.jpeg', '.png', '.webp']);

function parseArgs(argv) {
  const opts = {
    template: 'cdp-template_new',
    name: '',
    openProject: '',
    useCurrent: false,
    audioDir: '',
    srtPath: '',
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
    if (a === '--template' && argv[i + 1]) opts.template = argv[++i];
    else if (a === '--name' && argv[i + 1]) opts.name = argv[++i];
    else if (a === '--open-project' && argv[i + 1]) opts.openProject = argv[++i];
    else if (a === '--use-current') opts.useCurrent = true;
    else if (a === '--audio-dir' && argv[i + 1]) opts.audioDir = argv[++i];
    else if (a === '--srt' && argv[i + 1]) opts.srtPath = argv[++i];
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

  if (opts.name && opts.openProject) {
    throw new Error('Không dùng đồng thời --name và --open-project.');
  }
  if (!opts.name && !opts.openProject && !opts.useCurrent) {
    throw new Error('Cần truyền một trong các tham số: --name "<tên mới>", --open-project "<tên sẵn có>", hoặc --use-current.');
  }
  if (opts.clearSubtitles) {
    // Luôn tự động khóa track Video & Audio trước khi xóa toàn bộ trên track Text chưa khóa
    opts.lockMediaTracks = true;
  }
  if (opts.generateCaptions === null) {
    opts.generateCaptions = Boolean(opts.audioDir);
  }
  return opts;
}

function printUsage() {
  console.log(`Sử dụng:
  node capcut-auto-draft.cjs --name "<tên dự án mới>" [options]
  node capcut-auto-draft.cjs --open-project "<tên dự án có sẵn>" [options]
  node capcut-auto-draft.cjs --use-current [options]

Tùy chọn:
  --template <tên>           Tên dự án mẫu để duplicate (mặc định: cdp-template_new)
  --name <tên>               Tạo dự án mới từ template và đổi sang tên này
  --open-project <tên>       Mở dự án đã có trên màn hình Home của CapCut
  --use-current              Thao tác trực tiếp trên màn hình Editor đang mở
  --audio-dir <đường dẫn>    Thư mục chứa các file audio cần import và đưa lên timeline
  --srt <đường dẫn>          File phụ đề (.srt/.lrc/.ass) để import qua Local captions và thêm lên timeline
  --append-video <đường dẫn> Import video/ảnh (.mp4/.mov/.jpg/.png...) giữ path gốc và nối vào sau Video track (lặp được nhiều lần)
  --extend-last-video        Kéo dài clip cuối cùng trên Main Video track tới hết thời lượng dự án
  --track-presets <spec>     Áp preset cho từng track Text (vd: "1:cdp,2:pinyin-v1,3:en", 1=track dưới cùng)
  --generate-captions        Chạy Text -> Auto captions -> Generate (mặc định: bật khi có --audio-dir)
  --no-generate-captions     Bỏ qua bước Auto captions
  --wait-captions            Chờ cửa sổ Generating captions... chạy xong (mặc định: bật)
  --no-wait-captions         Không chờ sau khi bấm Generate
  --caption-timeout <giây>   Thời gian chờ tối đa cho Auto captions (mặc định: 300)
  --lock-media-tracks        Khóa track Video và các track Audio/Music bên dưới
  --clear-subtitles          Khóa track Video/Audio rồi xóa toàn bộ subtitle trên track Text
  --debug-dir <đường dẫn>    Nơi lưu ảnh chụp khi xảy ra lỗi (mặc định: /tmp/capcut-auto-draft-debug)
  --dry-run                  Kiểm tra môi trường & đầu vào, không thao tác GUI`);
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

  if (opts.srtPath) {
    const absSrt = path.resolve(opts.srtPath);
    if (!fs.existsSync(absSrt) || !fs.statSync(absSrt).isFile()) {
      throw new Error(`File phụ đề không tồn tại: ${absSrt}`);
    }
    if (!['.srt', '.lrc', '.ass'].includes(path.extname(absSrt).toLowerCase())) {
      throw new Error(`Định dạng phụ đề không hợp lệ (chỉ hỗ trợ .srt, .lrc, .ass): ${absSrt}`);
    }
    opts.srtPath = absSrt;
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
    let editorWin = null;

    if (opts.useCurrent) {
      const mainWin = getMainCapCutWindow(pid);
      if (!mainWin) throw new Error('Không tìm thấy cửa sổ CapCut đang mở.');
      dismissPopupWindows(pid, mainWin.window_id, opts.session);
      if (!isEditorWindow(pid, mainWin.window_id, opts.session)) {
        throw new Error('CapCut hiện không ở màn hình Editor (--use-current yêu cầu đang mở sẵn dự án).');
      }
      editorWin = mainWin;
    } else if (opts.openProject) {
      const home = ensureOnHomeScreen(pid, opts.session);
      activeWinId = home.windowId;
      editorWin = openExistingProject(pid, home, opts.openProject, opts.session);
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

    if (opts.srtPath) {
      importSrtAndAddToTimeline(pid, editorWin.window_id, opts.srtPath, opts.session);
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

    const targetLabel = opts.openProject || opts.name || 'dự án hiện tại';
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
