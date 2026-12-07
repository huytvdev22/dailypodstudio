'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { AUDIO_EXTS, log, sleep } = require('../cua-helpers.cjs');

const DEFAULT_DRAFTS_ROOT = path.join(
  os.homedir(),
  'Movies',
  'CapCut',
  'User Data',
  'Projects',
  'com.lveditor.draft'
);
const BACKUP_DIR = '/tmp/capcut-auto-draft-backups';
const DRAFT_PATH_PLACEHOLDER = '##_draftpath_placeholder_0E685133-18CE-45ED-8CB8-2904A212EC80_##';

/**
 * Clone media từ nguồn ngoài vào thư mục nội bộ `<projectDir>/materials/<subdir>/`
 * bằng APFS Copy-on-Write (`COPYFILE_FICLONE`) để tránh macOS App Sandbox chặn đọc
 * (`File not accessible` / popup `Link media`) khi mở draft trên CapCut Desktop.
 */
function stageMediaIntoDraft(srcPath, projectDir, subdir) {
  const absSrc = path.resolve(srcPath);
  const statSrc = fs.statSync(absSrc);
  const parsed = path.parse(path.basename(absSrc).normalize('NFC'));
  const materialsSubDir = path.join(projectDir, 'materials', subdir);
  fs.mkdirSync(materialsSubDir, { recursive: true });

  let candidateName = `${parsed.name}${parsed.ext}`;
  let destPath = path.join(materialsSubDir, candidateName);
  let suffix = 2;
  while (fs.existsSync(destPath)) {
    try {
      const existingStat = fs.statSync(destPath);
      if (existingStat.size === statSrc.size) break;
    } catch (_) {}
    candidateName = `${parsed.name}_${suffix}${parsed.ext}`;
    destPath = path.join(materialsSubDir, candidateName);
    suffix++;
  }

  if (!fs.existsSync(destPath)) {
    try {
      fs.copyFileSync(absSrc, destPath, fs.constants.COPYFILE_FICLONE);
    } catch (_) {
      fs.copyFileSync(absSrc, destPath);
    }
    try {
      fs.chmodSync(destPath, 0o644);
    } catch (_) {}
  }

  return {
    destPath,
    destName: candidateName,
    draftInfoPath: `${DRAFT_PATH_PLACEHOLDER}/materials/${subdir}/${candidateName}`,
    metaFilePath: `./materials/${subdir}/${candidateName}`,
    size: statSrc.size,
  };
}

const uuid = () => crypto.randomUUID().toUpperCase();
const uuidLower = () => crypto.randomUUID().toLowerCase();
const deepClone = (obj) => JSON.parse(JSON.stringify(obj));

function isCapCutRunning() {
  try {
    const out = execFileSync('pgrep', ['-x', 'CapCut'], { encoding: 'utf8' }).trim();
    return Boolean(out);
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}

/**
 * Bảo đảm CapCut đã đóng hoàn toàn trước khi ghi JSON/metadata xuống đĩa
 * (tránh bị trạng thái RAM của app ghi đè ngược khi app đóng/save).
 */
function ensureCapCutClosed({ autoQuit = true } = {}) {
  if (!isCapCutRunning()) return;
  if (!autoQuit) {
    throw new Error('CapCut đang chạy. Vui lòng đóng CapCut trước hoặc bỏ cờ --no-auto-quit để script tự đóng an toàn.');
  }

  log('CapCut đang mở; đóng sạch CapCut trước khi thao tác JSON (--engine json)...');
  try {
    execFileSync('osascript', ['-e', 'tell application "CapCut" to quit'], { encoding: 'utf8' });
  } catch (_) {}

  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (!isCapCutRunning()) {
      // Chờ thêm 500ms để CapCut flush xong file cuối cùng xuống đĩa
      sleep(500);
      log('CapCut đã thoát hoàn toàn.');
      return;
    }
    sleep(400);
  }
  throw new Error('CapCut không tự thoát sau 10 giây (có thể đang mở hộp thoại cần lưu/hủy). Hãy đóng CapCut thủ công rồi chạy lại.');
}

function backupFileSafe(srcPath, label) {
  if (!fs.existsSync(srcPath)) return null;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const safeLabel = String(label || path.basename(srcPath)).replace(/[^a-zA-Z0-9._-]/g, '_');
  const destPath = path.join(BACKUP_DIR, `${Date.now()}_${safeLabel}`);
  fs.copyFileSync(srcPath, destPath);

  // Giữ tối đa 15 bản backup gần nhất để không phình /tmp
  try {
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith(`_${safeLabel}`))
      .sort();
    while (files.length > 15) {
      const oldest = files.shift();
      fs.rmSync(path.join(BACKUP_DIR, oldest), { force: true });
    }
  } catch (_) {}
  return destPath;
}

function getAudioDurationUs(filePath) {
  const out = execFileSync('afinfo', [filePath], { encoding: 'utf8' });
  const m = out.match(/estimated duration:\s*([0-9.]+)\s*sec/i);
  if (!m) throw new Error(`Không đọc được thời lượng audio bằng afinfo: ${filePath}`);
  return Math.round(Number(m[1]) * 1e6);
}

function getMediaMeta(filePath, isImage = false) {
  const out = execFileSync(
    'mdls',
    ['-name', 'kMDItemDurationSeconds', '-name', 'kMDItemPixelWidth', '-name', 'kMDItemPixelHeight', filePath],
    { encoding: 'utf8' }
  );
  const wMatch = out.match(/kMDItemPixelWidth\s*=\s*(\d+)/);
  const hMatch = out.match(/kMDItemPixelHeight\s*=\s*(\d+)/);
  const dMatch = out.match(/kMDItemDurationSeconds\s*=\s*([0-9.]+)/);
  let width = wMatch ? Number(wMatch[1]) : 0;
  let height = hMatch ? Number(hMatch[1]) : 0;

  if ((!width || !height) && isImage) {
    const sOut = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], { encoding: 'utf8' });
    const sw = sOut.match(/pixelWidth:\s*(\d+)/);
    const sh = sOut.match(/pixelHeight:\s*(\d+)/);
    if (sw) width = Number(sw[1]);
    if (sh) height = Number(sh[1]);
  }
  const durationUs = !isImage && dMatch ? Math.round(Number(dMatch[1]) * 1e6) : 0;
  return { width: width || 1920, height: height || 1080, durationUs };
}

function parseSrtTimeToUs(ts) {
  const m = ts.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) throw new Error(`Timestamp SRT không hợp lệ: "${ts}"`);
  const [, hh, mm, ss, ms] = m;
  return (((Number(hh) * 60 + Number(mm)) * 60 + Number(ss)) * 1000 + Number(ms)) * 1000;
}

function parseSrtFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const blocks = raw.split(/\r?\n\s*\r?\n/);
  const cues = [];
  for (const blk of blocks) {
    const lines = blk.split(/\r?\n/).map((l) => l.trimEnd());
    while (lines.length && !lines[0].trim()) lines.shift();
    if (lines.length < 2) continue;

    let timeLineIdx = 0;
    if (/^\d+$/.test(lines[0].trim())) timeLineIdx = 1;
    if (timeLineIdx >= lines.length) continue;

    const tm = lines[timeLineIdx].match(/^(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})/);
    if (!tm) continue;

    const startUs = parseSrtTimeToUs(tm[1]);
    const endUs = parseSrtTimeToUs(tm[2]);
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    if (!text || endUs <= startUs) continue;
    cues.push({ startUs, endUs, text });
  }
  return cues;
}

function ensureMaterialArrays(materials) {
  const keys = [
    'audios',
    'beats',
    'canvases',
    'material_animations',
    'material_colors',
    'placeholder_infos',
    'sound_channel_mappings',
    'speeds',
    'texts',
    'videos',
    'vocal_separations',
  ];
  for (const k of keys) {
    if (!Array.isArray(materials[k])) materials[k] = [];
  }
}

function buildAudioMaterial(filePath, name, durationUs) {
  const matId = uuid();
  const localId = uuidLower();
  return {
    localId,
    material: {
      id: matId,
      unique_id: '',
      type: 'extract_music',
      name,
      duration: durationUs,
      path: filePath,
      category_name: 'local',
      wave_points: [],
      music_id: uuidLower(),
      app_id: 0,
      text_id: '',
      tone_type: '',
      source_platform: 0,
      video_id: '',
      effect_id: '',
      resource_id: '',
      third_resource_id: '',
      category_id: '',
      intensifies_path: '',
      formula_id: '',
      check_flag: 1,
      team_id: '',
      local_material_id: localId,
      tone_speaker: '',
      mock_tone_speaker: '',
      tone_effect_id: '',
      tone_effect_name: '',
      tone_platform: '',
      cloned_model_type: '',
      tone_category_id: '',
      tone_category_name: '',
      tone_second_category_id: '',
      tone_second_category_name: '',
      tone_emotion_name_key: '',
      tone_emotion_style: '',
      tone_emotion_role: '',
      tone_emotion_selection: '',
      tone_emotion_scale: 0,
      moyin_emotion: '',
      request_id: '',
      query: '',
      search_id: '',
      sound_separate_type: '',
      is_text_edit_overdub: false,
      is_ugc: false,
      is_ai_clone_tone: false,
      is_ai_clone_tone_post: false,
      source_from: '',
      copyright_limit_type: 'none',
      aigc_history_id: '',
      aigc_item_id: '',
      music_source: '',
      pgc_id: '',
      pgc_name: '',
      similiar_music_info: { original_song_id: '', original_song_name: '' },
      ai_music_type: 0,
      ai_music_enter_from: '',
      lyric_type: 0,
      tts_task_id: '',
      tts_generate_scene: '',
      ai_music_generate_scene: 0,
      tts_benefit_info: { benefit_type: 'none', benefit_log_id: '', benefit_log_extra: '', benefit_amount: -1 },
    },
  };
}

function attachAudioExtraRefs(materials) {
  const speedId = uuid();
  const placeholderId = uuid();
  const beatId = uuid();
  const chMapId = uuid();
  const vocalId = uuid();

  materials.speeds.push({ id: speedId, type: 'speed', mode: 0, speed: 1, curve_speed: null });
  materials.placeholder_infos.push({ id: placeholderId, type: 'placeholder_info', meta_type: 'none', res_path: '', res_text: '', error_path: '', error_text: '' });
  materials.beats.push({
    id: beatId,
    type: 'beats',
    enable_ai_beats: false,
    gear: 404,
    gear_count: 0,
    mode: 404,
    user_beats: [],
    user_delete_ai_beats: null,
    ai_beats: { melody_url: '', melody_path: '', beats_url: '', beats_path: '', melody_percents: [0], beat_speed_infos: [] },
  });
  materials.sound_channel_mappings.push({ id: chMapId, type: 'none', audio_channel_mapping: 0, is_config_open: false });
  materials.vocal_separations.push({ id: vocalId, type: 'vocal_separation', choice: 0, removed_sounds: [], time_range: null, production_path: '', final_algorithm: '', enter_from: '' });

  return [speedId, placeholderId, beatId, chMapId, vocalId];
}

function buildAudioSegment(materialId, startUs, durationUs, refs) {
  return {
    id: uuid(),
    source_timerange: { start: 0, duration: durationUs },
    target_timerange: { start: startUs, duration: durationUs },
    render_timerange: { start: 0, duration: 0 },
    desc: '',
    state: 0,
    speed: 1,
    is_loop: false,
    is_tone_modify: false,
    reverse: false,
    intensifies_audio: false,
    cartoon: false,
    volume: 1,
    last_nonzero_volume: 1,
    clip: null,
    uniform_scale: null,
    material_id: materialId,
    extra_material_refs: refs,
    render_index: 0,
    keyframe_refs: [],
    enable_lut: false,
    enable_adjust: false,
    enable_hsl: false,
    visible: true,
    group_id: '',
    enable_color_curves: true,
    enable_hsl_curves: true,
    track_render_index: 4,
    hdr_settings: null,
    enable_color_wheels: true,
    track_attribute: 0,
    is_placeholder: false,
    template_id: '',
    enable_smart_color_adjust: false,
    template_scene: 'default',
    common_keyframes: [],
    caption_info: null,
    responsive_layout: { enable: false, target_follow: '', size_layout: 0, horizontal_pos_layout: 0, vertical_pos_layout: 0 },
    enable_color_match_adjust: false,
    enable_color_correct_adjust: false,
    enable_adjust_mask: false,
    raw_segment_id: '',
    lyric_keyframes: null,
    enable_video_mask: true,
    digital_human_template_group_id: '',
    color_correct_alg_result: '',
    source: 'segmentsourcenormal',
    enable_mask_stroke: false,
    enable_mask_shadow: false,
    enable_color_adjust_pro: false,
    segment_color_tag: '',
  };
}

function attachVideoExtraRefs(materials) {
  const speedId = uuid();
  const placeholderId = uuid();
  const canvasId = uuid();
  const animId = uuid();
  const chMapId = uuid();
  const colorId = uuid();
  const vocalId = uuid();

  materials.speeds.push({ id: speedId, type: 'speed', mode: 0, speed: 1, curve_speed: null });
  materials.placeholder_infos.push({ id: placeholderId, type: 'placeholder_info', meta_type: 'none', res_path: '', res_text: '', error_path: '', error_text: '' });
  materials.canvases.push({ id: canvasId, type: 'canvas_color', color: '', blur: 0, image: '', album_image: '', image_id: '', image_name: '', source_platform: 0, team_id: '' });
  materials.material_animations.push({ id: animId, type: 'sticker_animation', animations: [], multi_language_current: 'none' });
  materials.sound_channel_mappings.push({ id: chMapId, type: '', audio_channel_mapping: 0, is_config_open: false });
  materials.material_colors.push({ id: colorId, is_color_clip: false, is_gradient: false, solid_color: '', gradient_colors: [], gradient_percents: [], gradient_angle: 90, width: 0, height: 0 });
  materials.vocal_separations.push({ id: vocalId, type: 'vocal_separation', choice: 0, removed_sounds: [], time_range: null, production_path: '', final_algorithm: '', enter_from: '' });

  return [speedId, placeholderId, canvasId, animId, chMapId, colorId, vocalId];
}

function buildMetaMaterialEntry(filePath, name, metetype, durationUs, width, height, id, realStatPath) {
  const nowSec = Math.floor(Date.now() / 1000);
  const nowUs = Date.now() * 1000;
  let createSec = nowSec;
  try {
    createSec = Math.floor(fs.statSync(realStatPath || filePath).birthtimeMs / 1000) || nowSec;
  } catch (_) {}
  return {
    ai_group_type: '',
    create_time: createSec,
    duration: durationUs,
    enter_from: 0,
    extra_info: name,
    file_Path: filePath,
    height,
    id,
    import_time: nowSec,
    import_time_ms: nowUs,
    item_source: 1,
    material_color_tag: '',
    md5: '',
    metetype,
    roughcut_time_range: { duration: durationUs, start: 0 },
    sub_time_range: { duration: -1, start: -1 },
    type: 0,
    width,
  };
}

function isImagePath(filePath) {
  return ['.jpg', '.jpeg', '.png', '.webp'].includes(path.extname(filePath).toLowerCase());
}

/**
 * Đọc 3 text style blueprint từ template (sắp theo render_index tăng dần: Track #1 dưới cùng -> trên).
 */
function readTextBlueprintsFromTemplate(draftsRoot, templateName) {
  const tmplInfoPath = path.join(draftsRoot, templateName, 'draft_info.json');
  if (!fs.existsSync(tmplInfoPath)) {
    return [];
  }
  const tmplInfo = JSON.parse(fs.readFileSync(tmplInfoPath, 'utf8'));
  const textById = new Map(((tmplInfo.materials && tmplInfo.materials.texts) || []).map((m) => [m.id, m]));
  const textTracks = (tmplInfo.tracks || []).filter((t) => t && t.type === 'text' && Array.isArray(t.segments) && t.segments.length > 0);

  return textTracks
    .map((tr) => {
      const seg = tr.segments[0];
      const mat = textById.get(seg.material_id);
      return mat ? { tr, seg, mat } : null;
    })
    .filter(Boolean)
    .sort((a, b) => (a.seg.render_index || 0) - (b.seg.render_index || 0));
}

function buildFallbackBlueprint(trackIdx) {
  const matId = uuid();
  const yMap = [-0.08571428571428585, -0.4414565826330532, -0.7634950754495349];
  const scaleMap = [1, 0.9, 0.8];
  const idx = Math.min(trackIdx, yMap.length - 1);
  return {
    seg: {
      id: uuid(),
      material_id: matId,
      target_timerange: { start: 0, duration: 3000000 },
      clip: { scale: { x: scaleMap[idx], y: scaleMap[idx] }, rotation: 0, transform: { x: 0, y: yMap[idx] }, flip: { vertical: false, horizontal: false }, alpha: 1 },
      extra_material_refs: [],
      render_index: 14000 + trackIdx,
      visible: true,
    },
    mat: {
      id: matId,
      type: 'subtitle',
      content: JSON.stringify({ styles: [{ fill: { alpha: 1, content: { render_type: 'solid', solid: { alpha: 1, color: [1, 1, 1] } } }, range: [0, 1], size: 7, useLetterColor: true }], text: ' ' }),
      font_size: 7,
      alignment: 1,
      check_flag: 7,
      line_max_width: 0.82,
      fixed_width: 718.2042121887206,
      fixed_height: -1,
    },
  };
}

function buildSubtitleTracksFromSrts(srtPaths, blueprints, materials, nowMs) {
  const builtTracks = [];
  let maxSrtEndUs = 0;

  for (let i = 0; i < srtPaths.length; i++) {
    const absSrt = path.resolve(srtPaths[i]);
    const bp = blueprints[i] || blueprints[blueprints.length - 1] || buildFallbackBlueprint(i);
    const cues = parseSrtFile(absSrt);
    let parsedBpContent = null;
    try {
      parsedBpContent = JSON.parse(bp.mat.content);
    } catch (_) {
      parsedBpContent = { styles: [{ size: bp.mat.font_size || 7, range: [0, 1], useLetterColor: true }], text: '' };
    }

    const groupId = `import_${nowMs}_${i + 1}`;
    const segments = [];

    for (const cue of cues) {
      if (cue.endUs > maxSrtEndUs) maxSrtEndUs = cue.endUs;

      const matClone = deepClone(bp.mat);
      matClone.id = uuid();
      matClone.type = 'subtitle';
      matClone.group_id = groupId;
      matClone.line_max_width = 0.82;
      matClone.fixed_width = 718.2042121887206;
      matClone.fixed_height = -1;

      const cClone = deepClone(parsedBpContent);
      cClone.text = cue.text;
      if (Array.isArray(cClone.styles) && cClone.styles[0]) {
        cClone.styles[0].range = [0, cue.text.length];
      }
      matClone.content = JSON.stringify(cClone);
      materials.texts.push(matClone);

      const animId = uuid();
      materials.material_animations.push({
        id: animId,
        type: 'sticker_animation',
        animations: [],
        multi_language_current: 'none',
      });

      const segClone = deepClone(bp.seg);
      segClone.id = uuid();
      segClone.material_id = matClone.id;
      segClone.target_timerange = { start: cue.startUs, duration: cue.endUs - cue.startUs };
      segClone.extra_material_refs = [animId];
      segClone.group_id = groupId;
      segments.push(segClone);
    }

    builtTracks.push({
      id: uuid(),
      type: 'text',
      segments,
      flag: 0,
      attribute: 0,
      name: '',
      is_default_name: true,
    });
  }

  return { builtTracks, maxSrtEndUs };
}

function appendAudioFilesToTrack(audioFiles, startUs, audioTrack, materials, metaGroup0, projectDir) {
  let cursor = startUs;
  let addedBytes = 0;

  for (const rawPath of audioFiles) {
    const fpath = path.resolve(rawPath);
    const fname = path.basename(fpath);
    const staged = projectDir ? stageMediaIntoDraft(fpath, projectDir, 'audio') : {
      destPath: fpath,
      destName: fname,
      draftInfoPath: fpath,
      metaFilePath: fpath,
      size: (() => { try { return fs.statSync(fpath).size; } catch (_) { return 0; } })(),
    };
    addedBytes += staged.size;
    const durUs = getAudioDurationUs(staged.destPath);
    const { localId, material } = buildAudioMaterial(staged.draftInfoPath, staged.destName, durUs);
    materials.audios.push(material);
    const refs = attachAudioExtraRefs(materials);

    audioTrack.segments.push(buildAudioSegment(material.id, cursor, durUs, refs));
    metaGroup0.value.push(buildMetaMaterialEntry(staged.metaFilePath, staged.destName, 'music', durUs, 0, 0, localId, staged.destPath));
    cursor += durUs;
  }

  return { endUs: cursor, addedBytes };
}

function appendVideoFilesToTrack(filePaths, startUs, videoTrack, materials, metaGroup0, templates, projectDir) {
  const { introMatTemplate, baseSegTemplate } = templates;
  let cursor = startUs;
  let addedBytes = 0;
  let addedCount = 0;

  const existingVideoById = new Map((materials.videos || []).map((v) => [v.id, v]));
  const existingMatsOnTrack = (videoTrack.segments || [])
    .map((s) => existingVideoById.get(s.material_id))
    .filter(Boolean);
  const existingPathsOnTrack = new Set(existingMatsOnTrack.map((m) => String(m.path || '').normalize('NFC')));
  const existingNamesOnTrack = new Set(existingMatsOnTrack.map((m) => String(m.material_name || '').normalize('NFC')));

  for (const rawPath of filePaths) {
    const absPath = path.resolve(rawPath);
    const baseNameNfc = path.basename(absPath).normalize('NFC');
    if (existingPathsOnTrack.has(absPath.normalize('NFC')) || existingNamesOnTrack.has(baseNameNfc)) {
      log(`Bỏ qua "${path.basename(absPath)}" vì đã có sẵn trên Main Video track.`);
      continue;
    }

    const staged = projectDir ? stageMediaIntoDraft(absPath, projectDir, 'video') : {
      destPath: absPath,
      destName: path.basename(absPath),
      draftInfoPath: absPath,
      metaFilePath: absPath,
      size: (() => { try { return fs.statSync(absPath).size; } catch (_) { return 0; } })(),
    };
    if (existingPathsOnTrack.has(staged.draftInfoPath.normalize('NFC'))) {
      log(`Bỏ qua "${staged.destName}" vì đã có sẵn trên Main Video track.`);
      continue;
    }

    const isImg = isImagePath(staged.destPath);
    const meta = getMediaMeta(staged.destPath, isImg);
    addedBytes += staged.size;

    const clipDurUs = isImg ? 5000000 : meta.durationUs || 5000000;
    const matClone = deepClone(introMatTemplate);
    const localId = uuidLower();
    matClone.id = uuid();
    matClone.type = isImg ? 'photo' : 'video';
    matClone.duration = isImg ? 10800000000 : clipDurUs;
    matClone.path = staged.draftInfoPath;
    matClone.material_name = staged.destName;
    matClone.width = meta.width;
    matClone.height = meta.height;
    matClone.has_audio = false;
    matClone.category_name = 'local';
    matClone.local_material_id = isImg ? '' : localId;
    materials.videos.push(matClone);

    const refs = attachVideoExtraRefs(materials);
    const segClone = deepClone(baseSegTemplate);
    segClone.id = uuid();
    segClone.material_id = matClone.id;
    segClone.source_timerange = { start: 0, duration: clipDurUs };
    segClone.target_timerange = { start: cursor, duration: clipDurUs };
    segClone.extra_material_refs = refs;
    segClone.clip = { scale: { x: 1, y: 1 }, rotation: 0, transform: { x: 0, y: 0 }, flip: { vertical: false, horizontal: false }, alpha: 1 };
    videoTrack.segments.push(segClone);

    metaGroup0.value.push(
      buildMetaMaterialEntry(
        staged.metaFilePath,
        staged.destName,
        isImg ? 'photo' : 'video',
        isImg ? 5000000 : clipDurUs,
        meta.width,
        meta.height,
        localId,
        staged.destPath
      )
    );

    cursor += clipDurUs;
    addedCount++;
  }

  return { endUs: cursor, addedBytes, addedCount };
}

function writeSyncedDraftInfo(projectDir, timelineId, draftInfoObj) {
  const str = JSON.stringify(draftInfoObj);
  const targets = [
    path.join(projectDir, 'draft_info.json'),
    path.join(projectDir, 'draft_info.json.bak'),
    path.join(projectDir, 'template-2.tmp'),
  ];
  if (timelineId) {
    const tlDir = path.join(projectDir, 'Timelines', timelineId);
    fs.mkdirSync(tlDir, { recursive: true });
    targets.push(
      path.join(tlDir, 'draft_info.json'),
      path.join(tlDir, 'draft_info.json.bak'),
      path.join(tlDir, 'template-2.tmp')
    );
  }
  for (const p of targets) {
    fs.writeFileSync(p, str);
  }
}

function upsertRootMetaInfoEntry({ draftsRoot, projectName, projectDir, draftId, totalDuration, totalFileBytes, nowUs, templateName }) {
  const rmiPath = path.join(draftsRoot, 'root_meta_info.json');
  if (!fs.existsSync(rmiPath)) return;
  backupFileSafe(rmiPath, 'root_meta_info.json');

  const rmi = JSON.parse(fs.readFileSync(rmiPath, 'utf8'));
  const store = Array.isArray(rmi.all_draft_store) ? rmi.all_draft_store : [];
  const existingIdx = store.findIndex((d) => d.draft_name === projectName);
  const tmplEntry = (templateName && store.find((d) => d.draft_name === templateName)) || store[0] || {};

  if (existingIdx >= 0) {
    const entry = store[existingIdx];
    entry.tm_duration = totalDuration;
    entry.tm_draft_modified = nowUs;
    if (totalFileBytes > 0) entry.draft_timeline_materials_size = totalFileBytes;
    // Đẩy dự án vừa sửa lên đầu danh sách Home giống hành vi CapCut
    store.splice(existingIdx, 1);
    store.unshift(entry);
  } else {
    const newEntry = deepClone(tmplEntry);
    newEntry.cloud_draft_cover = false;
    newEntry.cloud_draft_sync = false;
    newEntry.draft_cover = path.join(projectDir, 'draft_cover.jpg');
    newEntry.draft_fold_path = projectDir;
    newEntry.draft_id = draftId;
    newEntry.draft_json_file = path.join(projectDir, 'draft_info.json');
    newEntry.draft_name = projectName;
    newEntry.draft_root_path = draftsRoot;
    newEntry.draft_timeline_materials_size = totalFileBytes || newEntry.draft_timeline_materials_size || 0;
    newEntry.tm_draft_cloud_completed = '';
    newEntry.tm_draft_cloud_entry_id = -1;
    newEntry.tm_draft_cloud_modified = 0;
    newEntry.tm_draft_create = nowUs;
    newEntry.tm_draft_modified = nowUs;
    newEntry.tm_draft_removed = 0;
    newEntry.tm_duration = totalDuration;
    store.unshift(newEntry);
    if (typeof rmi.draft_ids === 'number') rmi.draft_ids += 1;
  }

  rmi.all_draft_store = store;
  fs.writeFileSync(rmiPath, JSON.stringify(rmi));
}

function getDefaultVideoSegmentTemplate(introSeg) {
  if (introSeg) return introSeg;
  return {
    id: uuid(),
    source_timerange: { start: 0, duration: 5000000 },
    target_timerange: { start: 0, duration: 5000000 },
    render_timerange: { start: 0, duration: 0 },
    desc: '',
    state: 0,
    speed: 1,
    is_loop: false,
    is_tone_modify: false,
    reverse: false,
    intensifies_audio: false,
    cartoon: false,
    volume: 1,
    last_nonzero_volume: 1,
    clip: { scale: { x: 1, y: 1 }, rotation: 0, transform: { x: 0, y: 0 }, flip: { vertical: false, horizontal: false }, alpha: 1 },
    uniform_scale: { on: true, value: 1 },
    material_id: '',
    extra_material_refs: [],
    render_index: 0,
    keyframe_refs: [],
    enable_lut: true,
    enable_adjust: true,
    enable_hsl: false,
    visible: true,
    group_id: '',
    enable_color_curves: true,
    enable_hsl_curves: true,
    track_render_index: 0,
    hdr_settings: { mode: 1, intensity: 1, nits: 1000 },
    enable_color_wheels: true,
    track_attribute: 0,
    is_placeholder: false,
    template_id: '',
    enable_smart_color_adjust: false,
    template_scene: 'default',
    common_keyframes: [],
    caption_info: null,
    responsive_layout: { enable: false, target_follow: '', size_layout: 0, horizontal_pos_layout: 0, vertical_pos_layout: 0 },
    enable_color_match_adjust: false,
    enable_color_correct_adjust: false,
    enable_adjust_mask: false,
    raw_segment_id: '',
    lyric_keyframes: null,
    enable_video_mask: true,
    digital_human_template_group_id: '',
    color_correct_alg_result: '',
    source: 'segmentsourcenormal',
    enable_mask_stroke: false,
    enable_mask_shadow: false,
    enable_color_adjust_pro: false,
    segment_color_tag: '',
  };
}

function getDefaultVideoMaterialTemplate() {
  return {
    id: uuid(),
    unique_id: '',
    type: 'video',
    duration: 5000000,
    path: '',
    media_path: '',
    local_id: '',
    has_audio: false,
    reverse_path: '',
    intensifies_path: '',
    reverse_intensifies_path: '',
    intensifies_audio_path: '',
    cartoon_path: '',
    width: 1920,
    height: 1080,
    category_id: '',
    category_name: 'local',
    material_id: '',
    material_name: '',
    material_url: '',
    crop: { upper_left_x: 0, upper_left_y: 0, upper_right_x: 1, upper_right_y: 0, lower_left_x: 0, lower_left_y: 1, lower_right_x: 1, lower_right_y: 1 },
    crop_ratio: 'free',
    audio_fade: null,
    crop_scale: 1,
    extra_type_option: 0,
    stable: { stable_level: 0, matrix_path: '', time_range: { start: 0, duration: 0 } },
    matting: { flag: 0, path: '', interactiveTime: [], has_use_quick_brush: false, strokes: [], has_use_quick_eraser: false, expansion: 0, feather: 0, reverse: false, custom_matting_id: '', enable_matting_stroke: false, is_clould: false, mask_video_path: '', cloud_product_fps: 0 },
    source: 0,
    source_platform: 0,
    formula_id: '',
    check_flag: 62978047,
    video_algorithm: { algorithms: [], time_range: null, path: '', gameplay_configs: [], ai_in_painting_config: [], complement_frame_config: null, motion_blur_config: null, deflicker: null, noise_reduction: null, quality_enhance: null, super_resolution: null, ai_background_configs: [], smart_complement_frame: null, aigc_generate: null, aigc_generate_list: [], mouth_shape_driver: null, ai_expression_driven: null, ai_motion_driven: null, image_interpretation: null, story_video_modify_video_config: { task_id: '', is_overwrite_last_video: false, tracker_task_id: '', generate_id: '', generate_card_id: '' }, skip_algorithm_index: [] },
    is_unified_beauty_mode: false,
    is_set_beauty_mode: false,
    object_locked: null,
    smart_motion: null,
    multi_camera_info: null,
    freeze: null,
    picture_from: 'none',
    picture_set_category_id: '',
    picture_set_category_name: '',
    team_id: '',
    local_material_id: '',
    origin_material_id: '',
    request_id: '',
    has_sound_separated: false,
    is_text_edit_overdub: false,
    is_ai_generate_content: false,
    aigc_type: 'none',
    is_copyright: false,
    aigc_history_id: '',
    aigc_item_id: '',
    local_material_from: '',
    smart_match_info: null,
    beauty_face_preset_infos: [],
    beauty_body_preset_id: '',
    beauty_face_auto_preset: { preset_id: '', name: '', rate_map: '', scene: '' },
    beauty_face_auto_preset_infos: [],
    beauty_body_auto_preset: null,
    live_photo_timestamp: -1,
    live_photo_cover_path: '',
    content_feature_info: null,
    corner_pin: null,
    surface_trackings: [],
    video_mask_stroke: { resource_id: '', path: '', type: '', color: '', size: 0, alpha: 0, distance: 0, texture: 0, horizontal_shift: 0, vertical_shift: 0 },
    video_mask_shadow: { resource_id: '', path: '', color: '', alpha: 0, blur: 0, distance: 0, angle: 0 },
    pre_applied_vip_materials: [],
  };
}

function getTrackEndUs(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return 0;
  return Math.max(0, ...segments.map((s) => (s.target_timerange?.start || 0) + (s.target_timerange?.duration || 0)));
}

/**
 * Pha 1 (JSON): Clone template thành dự án mới, bỏ text mẫu, nối audio/outro/srt/background cực nhanh (< 0.5s).
 */
function createDraftFromTemplateJson(opts) {
  const t0 = Date.now();
  const draftsRoot = path.resolve(opts.draftsRoot || DEFAULT_DRAFTS_ROOT);
  const templateName = opts.template || 'cdp-template_new';
  const targetName = opts.name;
  if (!targetName) throw new Error('Thiếu tên dự án mới (--name).');

  ensureCapCutClosed({ autoQuit: opts.autoQuit !== false });

  const tmplDir = path.join(draftsRoot, templateName);
  const targetDir = path.join(draftsRoot, targetName);
  if (!fs.existsSync(tmplDir)) throw new Error(`Không tìm thấy template CapCut: ${tmplDir}`);
  if (fs.existsSync(targetDir) && !opts.overwrite) {
    throw new Error(`Dự án "${targetName}" đã tồn tại tại ${targetDir}. Truyền --overwrite để ghi đè hoặc dùng --project "${targetName}".`);
  }

  log(`[JSON Phase 1] Clone "${templateName}" -> "${targetName}"...`);
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.cpSync(tmplDir, targetDir, { recursive: true });

  const newDraftId = uuid();
  const newTimelineId = uuid();
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const nowUs = nowMs * 1000;

  // Đổi UUID cho Timelines/<id> và Timelines/project.json
  const projectJsonPath = path.join(targetDir, 'Timelines', 'project.json');
  if (fs.existsSync(projectJsonPath)) {
    const projectJson = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    const oldTimelineId = projectJson.main_timeline_id;
    if (oldTimelineId && fs.existsSync(path.join(targetDir, 'Timelines', oldTimelineId))) {
      fs.renameSync(path.join(targetDir, 'Timelines', oldTimelineId), path.join(targetDir, 'Timelines', newTimelineId));
    }
    projectJson.id = newTimelineId;
    projectJson.main_timeline_id = newTimelineId;
    projectJson.create_time = nowUs;
    projectJson.update_time = nowUs;
    if (Array.isArray(projectJson.timelines) && projectJson.timelines[0]) {
      projectJson.timelines[0].id = newTimelineId;
      projectJson.timelines[0].create_time = nowUs;
      projectJson.timelines[0].update_time = nowUs;
    }
    const pStr = JSON.stringify(projectJson);
    fs.writeFileSync(projectJsonPath, pStr);
    if (fs.existsSync(projectJsonPath + '.bak')) fs.writeFileSync(projectJsonPath + '.bak', pStr);
  }

  const draftInfo = JSON.parse(fs.readFileSync(path.join(targetDir, 'draft_info.json'), 'utf8'));
  ensureMaterialArrays(draftInfo.materials);

  const blueprints = readTextBlueprintsFromTemplate(draftsRoot, templateName);
  // Gỡ bỏ các text mẫu + animation mẫu của chúng khỏi dự án mới
  const sampleTextIds = new Set(
    (draftInfo.tracks || []).filter((t) => t.type === 'text').flatMap((t) => (t.segments || []).map((s) => s.material_id))
  );
  const sampleAnimIds = new Set(
    (draftInfo.tracks || []).filter((t) => t.type === 'text').flatMap((t) => (t.segments || []).flatMap((s) => s.extra_material_refs || []))
  );
  draftInfo.materials.texts = draftInfo.materials.texts.filter((m) => !sampleTextIds.has(m.id));
  draftInfo.materials.material_animations = draftInfo.materials.material_animations.filter((a) => !sampleAnimIds.has(a.id));

  let videoTrack = (draftInfo.tracks || []).find((t) => t.type === 'video');
  if (!videoTrack) {
    videoTrack = { id: uuid(), type: 'video', segments: [], flag: 0, attribute: 0, name: '', is_default_name: true };
  }
  videoTrack.flag = 0;
  videoTrack.attribute = 0;
  const introEnd = getTrackEndUs(videoTrack.segments);

  const metaInfo = JSON.parse(fs.readFileSync(path.join(targetDir, 'draft_meta_info.json'), 'utf8'));
  let metaGroup0 = (metaInfo.draft_materials || []).find((g) => g.type === 0);
  if (!metaGroup0) {
    metaGroup0 = { type: 0, value: [] };
    metaInfo.draft_materials.push(metaGroup0);
  }
  let totalFileBytes = 0;

  // Chèn Audio từ --audio-dir và --outro-audio
  const existingAudioTracks = (draftInfo.tracks || []).filter((t) => t.type === 'audio');
  const audioTrack = existingAudioTracks[0] || { id: uuid(), type: 'audio', segments: [], flag: 0, attribute: 0, name: '', is_default_name: true };
  const audioInputs = [];
  if (opts.audioDir) {
    const absDir = path.resolve(opts.audioDir);
    const files = fs
      .readdirSync(absDir)
      .filter((f) => !f.startsWith('.') && AUDIO_EXTS.has(path.extname(f).toLowerCase()))
      .sort();
    for (const f of files) audioInputs.push(path.join(absDir, f));
  }
  if (opts.outroAudio) audioInputs.push(path.resolve(opts.outroAudio));

  let audioEndUs = getTrackEndUs(audioTrack.segments);
  if (audioInputs.length > 0) {
    const startAudioUs = Math.max(introEnd, audioEndUs);
    const resAud = appendAudioFilesToTrack(audioInputs, startAudioUs, audioTrack, draftInfo.materials, metaGroup0, targetDir);
    audioEndUs = resAud.endUs;
    totalFileBytes += resAud.addedBytes;
    log(`  Đã nối ${audioInputs.length} file audio (tới ${(audioEndUs / 1e6).toFixed(2)}s).`);
  }

  // Chèn phụ đề nếu có --srt
  const srtPaths = opts.srtPaths || [];
  const { builtTracks: textTracks, maxSrtEndUs } = buildSubtitleTracksFromSrts(srtPaths, blueprints, draftInfo.materials, nowMs);
  if (srtPaths.length > 0) {
    log(`  Đã tạo ${textTracks.length} track phụ đề áp sẵn preset mẫu (${textTracks.map((t) => t.segments.length).join('/')} cues).`);
  }

  // Nối video/ảnh nền nếu có --append-video
  const appendVideos = opts.appendVideos || [];
  let videoEndUs = introEnd;
  if (appendVideos.length > 0) {
    const resVid = appendVideoFilesToTrack(appendVideos, introEnd, videoTrack, draftInfo.materials, metaGroup0, {
      introMatTemplate: draftInfo.materials.videos[0] || getDefaultVideoMaterialTemplate(),
      baseSegTemplate: getDefaultVideoSegmentTemplate(videoTrack.segments[0]),
    }, targetDir);
    videoEndUs = resVid.endUs;
    totalFileBytes += resVid.addedBytes;
    log(`  Đã nối ${resVid.addedCount} media lên Main Video track.`);
  }

  let totalDuration = Math.max(introEnd, audioEndUs, maxSrtEndUs, videoEndUs);
  if (opts.extendLastVideo && videoTrack.segments.length > 0) {
    const lastSeg = videoTrack.segments[videoTrack.segments.length - 1];
    const targetEnd = Math.max(audioEndUs, maxSrtEndUs, getTrackEndUs(videoTrack.segments));
    const newDur = Math.max(1000000, targetEnd - lastSeg.target_timerange.start);
    lastSeg.source_timerange = { start: 0, duration: newDur };
    lastSeg.target_timerange.duration = newDur;
    const mat = draftInfo.materials.videos.find((v) => v.id === lastSeg.material_id);
    if (mat && mat.type === 'photo' && mat.duration < newDur) {
      mat.duration = Math.max(10800000000, newDur);
    }
    totalDuration = Math.max(totalDuration, lastSeg.target_timerange.start + newDur);
  }

  const finalTracks = [videoTrack, ...textTracks];
  if (audioTrack.segments.length > 0) finalTracks.push(audioTrack);
  draftInfo.tracks = finalTracks;
  draftInfo.id = newTimelineId;
  draftInfo.name = targetName;
  draftInfo.duration = totalDuration;
  draftInfo.create_time = nowUs;
  draftInfo.update_time = nowUs;

  writeSyncedDraftInfo(targetDir, newTimelineId, draftInfo);

  metaInfo.draft_id = newDraftId;
  metaInfo.draft_name = targetName;
  metaInfo.draft_fold_path = targetDir;
  metaInfo.draft_root_path = draftsRoot;
  metaInfo.draft_cover = path.join(targetDir, 'draft_cover.jpg');
  metaInfo.tm_duration = totalDuration;
  metaInfo.tm_draft_create = nowUs;
  metaInfo.tm_draft_modified = nowUs;
  metaInfo.draft_timeline_materials_size_ = totalFileBytes || metaInfo.draft_timeline_materials_size_ || 0;
  metaInfo.cloud_draft_cover = false;
  metaInfo.cloud_draft_sync = false;
  metaInfo.tm_draft_cloud_completed = '';
  metaInfo.tm_draft_cloud_entry_id = -1;
  metaInfo.tm_draft_cloud_modified = 0;
  fs.writeFileSync(path.join(targetDir, 'draft_meta_info.json'), JSON.stringify(metaInfo));

  fs.writeFileSync(
    path.join(targetDir, 'draft_settings'),
    `[General]\ncloud_last_modify_platform=mac\ndraft_create_time=${nowSec}\ndraft_last_edit_time=${nowSec}\nreal_edit_keys=1\nreal_edit_seconds=1\n`
  );

  upsertRootMetaInfoEntry({
    draftsRoot,
    projectName: targetName,
    projectDir: targetDir,
    draftId: newDraftId,
    totalDuration,
    totalFileBytes,
    nowUs,
    templateName,
  });

  log(`[JSON Phase 1] Hoàn tất tạo "${targetName}" trong ${Date.now() - t0}ms (duration=${(totalDuration / 1e6).toFixed(2)}s).`);
  return { projectName: targetName, projectDir: targetDir, totalDurationUs: totalDuration };
}

/**
 * Pha 2 (JSON): Cập nhật dự án đã cắt audio sẵn (giữ nguyên toàn bộ audio track & cắt nối thủ công),
 * xóa subtitle cũ, nạp đa .srt áp preset blueprint từ template, nối video/ảnh nền và kéo dài hết tập.
 */
function updateExistingDraftJson(opts) {
  const t0 = Date.now();
  const draftsRoot = path.resolve(opts.draftsRoot || DEFAULT_DRAFTS_ROOT);
  const projectName = opts.project;
  const templateName = opts.template || 'cdp-template_new';
  if (!projectName) throw new Error('Thiếu tên dự án cần cập nhật (--project).');

  ensureCapCutClosed({ autoQuit: opts.autoQuit !== false });

  const projectDir = path.join(draftsRoot, projectName);
  const draftInfoPath = path.join(projectDir, 'draft_info.json');
  if (!fs.existsSync(draftInfoPath)) {
    throw new Error(`Không tìm thấy draft_info.json của dự án "${projectName}" tại ${projectDir}.`);
  }

  log(`[JSON Phase 2] Cập nhật dự án "${projectName}" (giữ nguyên audio đã cắt)...`);
  backupFileSafe(draftInfoPath, `${projectName}.draft_info.json`);

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const nowUs = nowMs * 1000;

  let timelineId = '';
  const projectJsonPath = path.join(projectDir, 'Timelines', 'project.json');
  if (fs.existsSync(projectJsonPath)) {
    const pj = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
    timelineId = pj.main_timeline_id || pj.id || '';
    pj.update_time = nowUs;
    if (Array.isArray(pj.timelines) && pj.timelines[0]) pj.timelines[0].update_time = nowUs;
    const pjStr = JSON.stringify(pj);
    fs.writeFileSync(projectJsonPath, pjStr);
    if (fs.existsSync(projectJsonPath + '.bak')) fs.writeFileSync(projectJsonPath + '.bak', pjStr);
  }

  const draftInfo = JSON.parse(fs.readFileSync(draftInfoPath, 'utf8'));
  if (!timelineId) timelineId = draftInfo.id || '';
  ensureMaterialArrays(draftInfo.materials);

  const metaPath = path.join(projectDir, 'draft_meta_info.json');
  const metaInfo = fs.existsSync(metaPath)
    ? JSON.parse(fs.readFileSync(metaPath, 'utf8'))
    : { draft_id: uuid(), draft_name: projectName, draft_materials: [] };
  if (!Array.isArray(metaInfo.draft_materials)) metaInfo.draft_materials = [];
  let metaGroup0 = metaInfo.draft_materials.find((g) => g.type === 0);
  if (!metaGroup0) {
    metaGroup0 = { type: 0, value: [] };
    metaInfo.draft_materials.push(metaGroup0);
  }

  const tracks = Array.isArray(draftInfo.tracks) ? draftInfo.tracks : [];
  let videoTrack = tracks.find((t) => t && t.type === 'video');
  if (!videoTrack) {
    videoTrack = { id: uuid(), type: 'video', segments: [], flag: 0, attribute: 0, name: '', is_default_name: true };
  }
  let audioTracks = tracks.filter((t) => t && t.type === 'audio');
  let textTracks = tracks.filter((t) => t && t.type === 'text');
  const otherTracks = tracks.filter((t) => t && !['video', 'audio', 'text'].includes(t.type));

  let addedBytes = 0;

  // Nếu có --outro-audio: nối vào cuối track Audio đầu tiên
  if (opts.outroAudio) {
    if (audioTracks.length === 0) {
      audioTracks.push({ id: uuid(), type: 'audio', segments: [], flag: 0, attribute: 0, name: '', is_default_name: true });
    }
    const baseAudStart = Math.max(getTrackEndUs(audioTracks[0].segments), getTrackEndUs(videoTrack.segments));
    const resOutro = appendAudioFilesToTrack([opts.outroAudio], baseAudStart, audioTracks[0], draftInfo.materials, metaGroup0, projectDir);
    addedBytes += resOutro.addedBytes;
    log(`  Đã nối nhạc kết "${path.basename(opts.outroAudio)}" tới ${(resOutro.endUs / 1e6).toFixed(2)}s.`);
  }

  // Bảo toàn toàn bộ track Audio & tính điểm kết thúc thực tế sau khi người dùng cắt tay
  const audioEndUs = audioTracks.reduce((max, t) => Math.max(max, getTrackEndUs(t.segments)), 0);

  // Xóa subtitle cũ nếu bật --clear-subtitles
  if (opts.clearSubtitles && textTracks.length > 0) {
    const oldTextMatIds = new Set(textTracks.flatMap((t) => (t.segments || []).map((s) => s.material_id)));
    const usedNonTextAnimIds = new Set(
      [videoTrack, ...audioTracks, ...otherTracks]
        .flatMap((t) => t.segments || [])
        .flatMap((s) => s.extra_material_refs || [])
    );
    const oldTextAnimIds = new Set(
      textTracks.flatMap((t) => (t.segments || []).flatMap((s) => s.extra_material_refs || [])).filter((id) => !usedNonTextAnimIds.has(id))
    );
    draftInfo.materials.texts = draftInfo.materials.texts.filter((m) => !oldTextMatIds.has(m.id));
    draftInfo.materials.material_animations = draftInfo.materials.material_animations.filter((a) => !oldTextAnimIds.has(a.id));
    log(`  Đã xóa sạch ${textTracks.length} track text cũ (${oldTextMatIds.size} segments).`);
    textTracks = [];
  }

  // Nạp các file .srt mới & áp 3 style blueprint từ template
  const srtPaths = opts.srtPaths || [];
  let maxSrtEndUs = textTracks.reduce((max, t) => Math.max(max, getTrackEndUs(t.segments)), 0);
  if (srtPaths.length > 0) {
    const blueprints = readTextBlueprintsFromTemplate(draftsRoot, templateName);
    const { builtTracks, maxSrtEndUs: newSrtEnd } = buildSubtitleTracksFromSrts(srtPaths, blueprints, draftInfo.materials, nowMs);
    textTracks = [...textTracks, ...builtTracks];
    maxSrtEndUs = Math.max(maxSrtEndUs, newSrtEnd);
    log(`  Đã nạp ${srtPaths.length} file .srt với preset từ "${templateName}" (${builtTracks.map((t) => t.segments.length).join('/')} cues).`);
  }

  // Nối thêm video/ảnh nền sau clip cuối hiện có trên Main Video track
  const appendVideos = opts.appendVideos || [];
  let videoEndUs = getTrackEndUs(videoTrack.segments);
  if (appendVideos.length > 0) {
    const resVid = appendVideoFilesToTrack(appendVideos, videoEndUs, videoTrack, draftInfo.materials, metaGroup0, {
      introMatTemplate: draftInfo.materials.videos[0] || getDefaultVideoMaterialTemplate(),
      baseSegTemplate: getDefaultVideoSegmentTemplate(videoTrack.segments[0]),
    }, projectDir);
    videoEndUs = Math.max(videoEndUs, resVid.endUs);
    addedBytes += resVid.addedBytes;
    log(`  Đã nối ${resVid.addedCount} media mới vào Main Video track (end=${(videoEndUs / 1e6).toFixed(2)}s).`);
  }

  // Kéo dài clip cuối trên Video track khớp đúng thời lượng cuối Audio/SRT của bản đã cắt
  const anchorEndUs = Math.max(audioEndUs, maxSrtEndUs);
  let totalDuration = Math.max(anchorEndUs, videoEndUs);
  if (opts.extendLastVideo && videoTrack.segments.length > 0 && anchorEndUs > 0) {
    const lastSeg = videoTrack.segments[videoTrack.segments.length - 1];
    const startUs = lastSeg.target_timerange.start || 0;
    const newDur = Math.max(1000000, anchorEndUs - startUs);
    lastSeg.source_timerange = { start: 0, duration: newDur };
    lastSeg.target_timerange.duration = newDur;
    const mat = draftInfo.materials.videos.find((v) => v.id === lastSeg.material_id);
    if (mat && mat.type === 'photo' && mat.duration < newDur) {
      mat.duration = Math.max(10800000000, newDur);
    }
    totalDuration = Math.max(anchorEndUs, startUs + newDur);
    log(`  Đã kéo dài clip video cuối khớp chính xác ${(totalDuration / 1e6).toFixed(2)}s (${totalDuration} us).`);
  }

  draftInfo.tracks = [videoTrack, ...textTracks, ...otherTracks, ...audioTracks];
  draftInfo.duration = totalDuration;
  draftInfo.update_time = nowUs;

  writeSyncedDraftInfo(projectDir, timelineId, draftInfo);

  metaInfo.draft_name = projectName;
  metaInfo.draft_fold_path = projectDir;
  metaInfo.draft_root_path = draftsRoot;
  metaInfo.tm_duration = totalDuration;
  metaInfo.tm_draft_modified = nowUs;
  if (addedBytes > 0) {
    metaInfo.draft_timeline_materials_size_ = (metaInfo.draft_timeline_materials_size_ || 0) + addedBytes;
  }
  fs.writeFileSync(metaPath, JSON.stringify(metaInfo));

  const settingsPath = path.join(projectDir, 'draft_settings');
  if (fs.existsSync(settingsPath)) {
    let sText = fs.readFileSync(settingsPath, 'utf8');
    if (/^draft_last_edit_time=/m.test(sText)) {
      sText = sText.replace(/^draft_last_edit_time=\d+/m, `draft_last_edit_time=${nowSec}`);
    } else {
      sText += `\ndraft_last_edit_time=${nowSec}\n`;
    }
    fs.writeFileSync(settingsPath, sText);
  }

  upsertRootMetaInfoEntry({
    draftsRoot,
    projectName,
    projectDir,
    draftId: metaInfo.draft_id || uuid(),
    totalDuration,
    totalFileBytes: metaInfo.draft_timeline_materials_size_ || 0,
    nowUs,
    templateName,
  });

  log(`[JSON Phase 2] Hoàn tất cập nhật "${projectName}" trong ${Date.now() - t0}ms.`);
  return { projectName, projectDir, totalDurationUs: totalDuration };
}

module.exports = {
  DEFAULT_DRAFTS_ROOT,
  isCapCutRunning,
  ensureCapCutClosed,
  readTextBlueprintsFromTemplate,
  createDraftFromTemplateJson,
  updateExistingDraftJson,
};
