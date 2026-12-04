'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { escapeTelegramHtml } = require('./channel-adapters.cjs');
const { TelegramCommandCenter } = require('./telegram-command-center.cjs');
const { TelegramAiRouter } = require('./telegram-ai-router.cjs');

const INLINE_TEXT_MAX_CHARS = 2500;
const EXCERPT_CHARS = 1200;
const DEFAULT_REJECT_FEEDBACK = 'Cần chỉnh sửa lại nội dung.';
const BACKOFF_STEPS_MS = Object.freeze([2000, 5000, 15000, 30000]);
const CHAT_ACTION_INTERVAL_MS = 4000;
const MAX_SINGLE_PHOTO_BUTTONS = 5;
const TIMELINE_DEBOUNCE_INITIAL_MS = 350;
const TIMELINE_DEBOUNCE_UPDATE_MS = 2000;
const TIMELINE_REANCHOR_COOLDOWN_MS = 12000;
const TIMELINE_COMPLETED_NOTI_WAIT_MS = 2500;
const TIMELINE_MAX_HTML_CHARS = 3800;
const TIMELINE_MAX_FOR_EACH_ITEMS = 6;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.flac', '.aac']);
const MEDIA_CONTAINER_KEYS = ['image', 'audio', 'asset', 'data', 'items', 'approved'];

function formatShortTime(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resolveExistingMediaPath(candidate, projectDirectory, allowedExtensions) {
  if (!candidate || typeof candidate !== 'object') return null;

  const tryPaths = [];
  if (typeof candidate.filePath === 'string' && candidate.filePath.trim()) {
    tryPaths.push(candidate.filePath.trim());
  }
  if (typeof candidate.relativePath === 'string' && candidate.relativePath.trim() && projectDirectory) {
    tryPaths.push(path.join(projectDirectory, candidate.relativePath.trim()));
  }
  if (typeof candidate.path === 'string' && candidate.path.trim()) {
    const raw = candidate.path.trim();
    tryPaths.push(path.isAbsolute(raw) ? raw : (projectDirectory ? path.join(projectDirectory, raw) : raw));
  }

  for (const p of tryPaths) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        const ext = path.extname(p).toLowerCase();
        if (allowedExtensions.has(ext)) {
          return p;
        }
      }
    } catch {
      // Bỏ qua đường dẫn không truy cập được.
    }
  }
  return null;
}

function resolveRelativeMediaPath(candidate, absPath, projectDirectory) {
  if (typeof candidate?.relativePath === 'string' && candidate.relativePath.trim()) {
    return candidate.relativePath.trim();
  }
  if (projectDirectory && absPath) {
    const rel = path.relative(projectDirectory, absPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
  }
  if (typeof candidate?.path === 'string' && candidate.path.trim()) {
    return candidate.path.trim();
  }
  return absPath || '';
}

function collectMediaSlotsFromWaitingActivity(
  waitingActivity,
  projectDirectory,
  allowedExtensions,
  { checkImageRevisions = false } = {},
) {
  const found = [];
  const seen = new Set();
  const addSlot = (candidate, resolvedPath) => {
    if (resolvedPath && !seen.has(resolvedPath)) {
      seen.add(resolvedPath);
      found.push({
        absPath: resolvedPath,
        relativePath: resolveRelativeMediaPath(candidate, resolvedPath, projectDirectory),
      });
    }
  };

  const meta = waitingActivity?.metadata || {};
  if (meta.data !== undefined) {
    const walk = (value, depth = 0) => {
      if (depth > 4 || value === null || value === undefined) return;
      if (Array.isArray(value)) {
        for (const item of value) {
          walk(item, depth + 1);
        }
        return;
      }
      if (isPlainObject(value)) {
        const resolved = resolveExistingMediaPath(value, projectDirectory, allowedExtensions);
        if (resolved) {
          addSlot(value, resolved);
          return;
        }
        for (const key of MEDIA_CONTAINER_KEYS) {
          if (key in value) {
            walk(value[key], depth + 1);
          }
        }
      }
    };
    walk(meta.data, 0);
  }

  if (found.length === 0 && checkImageRevisions && Array.isArray(meta.imageRevisions)) {
    for (const rev of meta.imageRevisions) {
      const candidate = rev?.asset || rev;
      const resolved = resolveExistingMediaPath(candidate, projectDirectory, allowedExtensions);
      addSlot(candidate, resolved);
    }
  }

  return found;
}

function collectImageSlotsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectMediaSlotsFromWaitingActivity(waitingActivity, projectDirectory, IMAGE_EXTENSIONS, {
    checkImageRevisions: true,
  });
}

function collectImagePathsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectImageSlotsFromWaitingActivity(waitingActivity, projectDirectory).map((s) => s.absPath);
}

function collectAudioPathsFromWaitingActivity(waitingActivity, projectDirectory) {
  return collectMediaSlotsFromWaitingActivity(waitingActivity, projectDirectory, AUDIO_EXTENSIONS).map(
    (s) => s.absPath,
  );
}

function extractReviewCapabilities(waitingActivity, projectDirectory) {
  const meta = waitingActivity?.metadata || {};
  const imageSlots = collectImageSlotsFromWaitingActivity(waitingActivity, projectDirectory);
  const hasConversationMeta = Boolean(
    meta.hasConversation || meta.conversationUid || meta.conversationKey,
  );
  const hasImageConversationMeta = Boolean(
    meta.hasConversation ||
      meta.conversationUrl ||
      meta.conversationId ||
      (Array.isArray(meta.imageRevisions) && meta.imageRevisions.length > 0),
  );
  const isImageReview = imageSlots.length > 0 && hasImageConversationMeta;
  const hasTextChat =
    !isImageReview &&
    hasConversationMeta &&
    Boolean(meta.conversationUid || meta.conversationKey);

  return {
    meta,
    imageSlots,
    isImageReview,
    hasTextChat,
    chatEligible: isImageReview || hasTextChat,
  };
}

function serializeReviewDataForPreview(data) {
  if (data === null || data === undefined) {
    return { text: '', isJson: false };
  }
  if (typeof data === 'string') {
    return { text: data.trim(), isJson: false };
  }
  try {
    return { text: JSON.stringify(data, null, 2), isJson: true };
  } catch {
    return { text: String(data), isJson: false };
  }
}

function buildHumanReviewKeyboard(
  actionToken,
  { awaitingFeedback = false, chatting = false, chatEligible = false } = {},
) {
  if (awaitingFeedback) {
    return {
      inline_keyboard: [
        [
          { text: '❌ Dùng lý do mặc định', callback_data: `rv:fb_def:${actionToken}` },
          { text: '↩️ Quay lại', callback_data: `rv:fb_can:${actionToken}` },
        ],
      ],
    };
  }

  const rows = [
    [
      { text: '✅ Phê duyệt', callback_data: `rv:ok:${actionToken}` },
      { text: '❌ Từ chối nhanh', callback_data: `rv:rej:${actionToken}` },
    ],
    [{ text: '✏️ Từ chối kèm góp ý', callback_data: `rv:fb:${actionToken}` }],
  ];

  if (chatting) {
    rows.push([{ text: '↩️ Thoát chat AI', callback_data: `rv:chat_end:${actionToken}` }]);
  } else if (chatEligible) {
    rows.push([{ text: '💬 Nhắn tiếp AI', callback_data: `rv:chat:${actionToken}` }]);
  }

  return { inline_keyboard: rows };
}

function buildTextReplyKeyboard(turnToken, actionToken, turnIndex) {
  return {
    inline_keyboard: [
      [{ text: `✅ Duyệt bản này (Lượt #${turnIndex})`, callback_data: `rv:use:${turnToken}` }],
      [{ text: '↩️ Thoát chat AI', callback_data: `rv:chat_end:${actionToken}` }],
    ],
  };
}

function buildImageRevisionKeyboard(turnToken, actionToken, turnIndex) {
  return {
    inline_keyboard: [
      [{ text: `✅ Chọn & Duyệt bản này (Lượt #${turnIndex})`, callback_data: `rv:use:${turnToken}` }],
      [
        { text: '🖼 Chỉnh tiếp ảnh này', callback_data: `rv:img:${turnToken}` },
        { text: '↩️ Thoát chat AI', callback_data: `rv:chat_end:${actionToken}` },
      ],
    ],
  };
}

function buildWorkflowFailedKeyboard(actionToken, { forEachNodeId = null, failedIndices = [], nodeId = null } = {}) {
  if (forEachNodeId && failedIndices.length > 0) {
    return {
      inline_keyboard: [
        [
          {
            text: `🔄 Thử lại phần tử lỗi (${failedIndices.length})`,
            callback_data: `rt:iter:${actionToken}`,
          },
        ],
        [
          { text: '🔁 Chạy lại cả block', callback_data: `rt:node:${actionToken}` },
          { text: '⏹ Hủy', callback_data: `wf:stop:${actionToken}` },
        ],
        [{ text: '📋 Xem Log lỗi', callback_data: `rt:log:${actionToken}` }],
      ],
    };
  }

  if (nodeId) {
    return {
      inline_keyboard: [
        [
          { text: '🔄 Thử lại bước lỗi', callback_data: `rt:node:${actionToken}` },
          { text: '⏹ Hủy', callback_data: `wf:stop:${actionToken}` },
        ],
        [{ text: '📋 Xem Log lỗi', callback_data: `rt:log:${actionToken}` }],
      ],
    };
  }

  return {
    inline_keyboard: [
      [
        { text: '📋 Xem Log lỗi', callback_data: `rt:log:${actionToken}` },
        { text: '⏹ Đóng thông báo', callback_data: `wf:stop:${actionToken}` },
      ],
    ],
  };
}

function buildRunTimelineKeyboard(actionToken, { interactiveEnabled = true, isTerminal = false } = {}) {
  if (!interactiveEnabled || isTerminal || !actionToken) {
    return { inline_keyboard: [] };
  }
  return {
    inline_keyboard: [[{ text: '⏹ Dừng Flow', callback_data: `wf:stop:${actionToken}` }]],
  };
}

function formatTimelineDuration(startedAt, endedAt = null, fallbackEndNow = false) {
  if (!startedAt) return '';
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return '';
  const endMs = endedAt ? Date.parse(endedAt) : fallbackEndNow ? Date.now() : NaN;
  if (!Number.isFinite(endMs) || endMs < startMs) return '';
  const diffMs = endMs - startMs;
  if (diffMs < 1000) return `${Math.max(1, Math.round(diffMs))}ms`;
  const totalSeconds = diffMs / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.round(totalSeconds % 60);
  return `${mins}m ${secs}s`;
}

function parseForEachItemIndex(executionId) {
  if (!executionId) return null;
  const match = /:item-(\d+)(?::r\d+)?$/.exec(String(executionId));
  if (!match) return null;
  const idx = Number(match[1]);
  return Number.isInteger(idx) && idx >= 0 ? idx : null;
}

function sortActivitiesChronologically(activities = []) {
  return [...activities]
    .map((act, index) => ({ act, index }))
    .sort((a, b) => {
      const aTime = a.act?.startedAt ? Date.parse(a.act.startedAt) : NaN;
      const bTime = b.act?.startedAt ? Date.parse(b.act.startedAt) : NaN;
      if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
        return aTime - bTime;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.act);
}

function resolveParentForEachNodeIdForTimeline(targetNodeId, orderedActivities = [], graphEdges = []) {
  const forEachActs = orderedActivities.filter((act) => act?.type === 'flow.for-each');
  if (forEachActs.length === 0) return null;

  if (Array.isArray(graphEdges) && graphEdges.length > 0) {
    const outgoing = new Map();
    for (const edge of graphEdges) {
      if (!edge?.source || !edge?.target) continue;
      const list = outgoing.get(edge.source) || [];
      list.push(edge);
      outgoing.set(edge.source, list);
    }
    for (const feAct of forEachActs) {
      const visited = new Set();
      const queue = [];
      for (const edge of outgoing.get(feAct.activityId) || []) {
        if (edge.sourceHandle === 'done') continue;
        queue.push(edge.target);
      }
      while (queue.length > 0) {
        const curr = queue.shift();
        if (curr === targetNodeId) return feAct.activityId;
        if (visited.has(curr)) continue;
        visited.add(curr);
        for (const nextEdge of outgoing.get(curr) || []) {
          queue.push(nextEdge.target);
        }
      }
    }
  }

  return forEachActs.length === 1 ? forEachActs[0].activityId : null;
}

function resolveStepStatusIcon(status) {
  switch (String(status || '').toLowerCase()) {
    case 'completed':
      return '✅';
    case 'failed':
      return '❌';
    case 'cancelled':
      return '⏹';
    case 'waiting':
      return '⏸';
    case 'running':
      return '🔄';
    default:
      return '⏳';
  }
}

function formatTimelineChildItemLine(itemIndex, iterMeta = null, childActs = []) {
  const sortedChildren = sortActivitiesChronologically(childActs);
  const failedAct = sortedChildren.find((a) => a?.status === 'failed');
  const runningAct = sortedChildren.find((a) => a?.status === 'running' || a?.status === 'waiting');
  const ttsAct = sortedChildren.find((a) => a?.type === 'podcast.tts-chunk');
  const imgAct = sortedChildren.find((a) => a?.type === 'podcast.image-generate' || a?.type === 'image-generate');

  const rawStatus =
    iterMeta?.status ||
    (failedAct ? 'failed' : runningAct ? runningAct.status : sortedChildren.length > 0 && sortedChildren.every((a) => a.status === 'completed') ? 'completed' : 'pending');
  const icon = resolveStepStatusIcon(rawStatus);

  const audioObj = ttsAct?.output?.audio || ttsAct?.output?.asset || iterMeta?.asset || null;
  const audioFileName =
    (typeof audioObj?.fileName === 'string' && audioObj.fileName.trim()) ||
    (typeof audioObj?.relativePath === 'string' && audioObj.relativePath.split('/').pop()) ||
    '';
  const audioDuration =
    typeof audioObj?.duration === 'number' && Number.isFinite(audioObj.duration)
      ? audioObj.duration
      : typeof iterMeta?.duration === 'number' && Number.isFinite(iterMeta.duration)
        ? iterMeta.duration
        : null;

  if (audioFileName) {
    const durPart = audioDuration !== null ? ` (${audioDuration.toFixed(1)}s)` : '';
    return `   ${icon} #${itemIndex + 1} <code>${escapeTelegramHtml(audioFileName)}</code>${durPart}`;
  }

  const imageObj = imgAct?.output?.image || imgAct?.output?.asset || null;
  const imageName =
    (typeof imageObj?.fileName === 'string' && imageObj.fileName.trim()) ||
    (typeof imageObj?.relativePath === 'string' && imageObj.relativePath.split('/').pop()) ||
    '';
  if (imageName) {
    return `   ${icon} #${itemIndex + 1} <code>${escapeTelegramHtml(imageName)}</code>`;
  }

  if (failedAct?.error?.message) {
    const shortErr = String(failedAct.error.message).replace(/\s+/g, ' ').trim().slice(0, 80);
    return `   ${icon} #${itemIndex + 1} ${escapeTelegramHtml(shortErr)}`;
  }

  const stepDur = runningAct
    ? formatTimelineDuration(runningAct.startedAt, null, true)
    : sortedChildren[0]
      ? formatTimelineDuration(sortedChildren[0].startedAt, sortedChildren[sortedChildren.length - 1]?.endedAt)
      : '';
  const durSuffix = stepDur ? ` (${stepDur})` : '';
  const stateLabel =
    rawStatus === 'completed'
      ? 'Xong'
      : rawStatus === 'running'
        ? 'Đang chạy...'
        : rawStatus === 'waiting'
          ? 'Chờ duyệt'
          : rawStatus === 'failed'
            ? 'Lỗi'
            : 'Chờ lượt';
  return `   ${icon} #${itemIndex + 1} ${stateLabel}${durSuffix}`;
}

function buildTimelineStepSummary(act, childGroup = null) {
  if (!act) return '';
  if (act.error?.message) {
    const cleanErr = String(act.error.message).replace(/\s+/g, ' ').trim();
    return cleanErr.length > 90 ? `${cleanErr.slice(0, 87)}...` : cleanErr;
  }

  switch (act.type) {
    case 'flow.start':
      return 'Khởi chạy';
    case 'podcast.script-split':
    case 'flow.speaker-split': {
      const count = Array.isArray(act.output?.chunks)
        ? act.output.chunks.length
        : Number(act.output?.totalChunks || 0);
      return count > 0 ? `${count} đoạn` : '';
    }
    case 'flow.file-write': {
      const rel = typeof act.output?.relativePath === 'string' ? act.output.relativePath : '';
      return rel ? `Đã lưu ${rel}` : 'Đã ghi tệp';
    }
    case 'flow.file-read': {
      const rel = typeof act.output?.relativePath === 'string' ? act.output.relativePath : '';
      return rel ? `Đã đọc ${rel}` : 'Đã đọc tệp';
    }
    case 'flow.human-review': {
      if (act.status === 'waiting') return 'Chờ duyệt';
      if (act.output?.rejected !== undefined) return 'Đã từ chối';
      if (act.status === 'completed') return 'Đã phê duyệt';
      return '';
    }
    case 'podcast.tts-chunk': {
      const audio = act.output?.audio || act.output?.asset;
      const name =
        (typeof audio?.fileName === 'string' && audio.fileName.trim()) ||
        (typeof audio?.relativePath === 'string' && audio.relativePath.split('/').pop()) ||
        '';
      const dur =
        typeof audio?.duration === 'number' && Number.isFinite(audio.duration)
          ? ` (${audio.duration.toFixed(1)}s)`
          : '';
      return name ? `${name}${dur}` : '';
    }
    case 'flow.for-each': {
      const metaIters = Array.isArray(act.metadata?.iterations) ? act.metadata.iterations : [];
      const total =
        Number(act.progress?.total || 0) ||
        metaIters.length ||
        (childGroup ? childGroup.size : 0);
      const done =
        act.progress?.completed !== undefined && act.progress?.completed !== null
          ? Number(act.progress.completed)
          : metaIters.filter((it) => it?.status === 'completed' || it?.status === 'failed').length;
      if (total > 0) {
        return `${done}/${total} phần tử`;
      }
      return '';
    }
    case 'podcast.scenario': {
      if (act.status === 'completed') {
        const script = act.output?.script;
        if (typeof script === 'string' && script.trim()) {
          const words = script.trim().split(/\s+/).length;
          return `${words} từ`;
        }
        return 'Hoàn tất';
      }
      return 'Đang xử lý AI...';
    }
    case 'flow.condition':
      if (act.status === 'completed') {
        return act.output?.true !== undefined ? 'Nhánh: true' : 'Nhánh: false';
      }
      return '';
    case 'flow.collect': {
      const list = act.output?.list || act.output?.items;
      return Array.isArray(list) ? `Gom ${list.length} mục` : '';
    }
    default:
      return '';
  }
}

function buildRunTimelineTelegramCard({
  instance,
  activities = [],
  flowName = '',
  projectName = '',
  actionToken = null,
  interactiveEnabled = true,
} = {}) {
  const ordered = sortActivitiesChronologically(activities);
  const graphEdges = Array.isArray(instance?.metadata?.graph?.edges)
    ? instance.metadata.graph.edges
    : [];

  const topLevel = [];
  const childrenByForEach = new Map();

  for (const act of ordered) {
    const itemIndex = parseForEachItemIndex(act?.executionId);
    if (itemIndex === null) {
      topLevel.push(act);
      continue;
    }
    const parentId = resolveParentForEachNodeIdForTimeline(act.activityId, ordered, graphEdges);
    if (!parentId) {
      topLevel.push(act);
      continue;
    }
    let itemMap = childrenByForEach.get(parentId);
    if (!itemMap) {
      itemMap = new Map();
      childrenByForEach.set(parentId, itemMap);
    }
    const list = itemMap.get(itemIndex) || [];
    list.push(act);
    itemMap.set(itemIndex, list);
  }

  const instStatus = String(instance?.status || 'running').toLowerCase();
  const isTerminal =
    instStatus === 'completed' || instStatus === 'failed' || instStatus === 'cancelled';

  let headerIcon = '🔄';
  let headerStatusText = 'Workflow đang chạy';
  if (instStatus === 'completed') {
    headerIcon = '✅';
    headerStatusText = 'Workflow hoàn tất';
  } else if (instStatus === 'failed') {
    headerIcon = '❌';
    headerStatusText = 'Workflow gặp lỗi';
  } else if (instStatus === 'cancelled') {
    headerIcon = '⏹';
    headerStatusText = 'Workflow đã dừng';
  } else if (instStatus === 'waiting') {
    headerIcon = '⏸';
    headerStatusText = 'Workflow đang chờ duyệt';
  }

  const completedTopCount = topLevel.filter((a) => a?.status === 'completed').length;
  const totalElapsed = formatTimelineDuration(
    instance?.startedAt,
    instance?.endedAt,
    !isTerminal,
  );
  const headerLines = [`${headerIcon} <b>${escapeTelegramHtml(headerStatusText)}</b>`];

  const metaParts = [];
  if (flowName) metaParts.push(`🎬 <b>${escapeTelegramHtml(flowName)}</b>`);
  if (projectName) metaParts.push(`📁 <i>${escapeTelegramHtml(projectName)}</i>`);
  if (metaParts.length > 0) {
    headerLines.push(metaParts.join(' · '));
  }

  const statsParts = [];
  if (topLevel.length > 0) {
    statsParts.push(`Tiến độ: <b>${completedTopCount}/${topLevel.length}</b> bước`);
  }
  if (totalElapsed) {
    statsParts.push(`Thời gian: <code>${escapeTelegramHtml(totalElapsed)}</code>`);
  }
  if (statsParts.length > 0) {
    headerLines.push(statsParts.join(' · '));
  }

  const stepBlocks = topLevel.map((act, idx) => {
    const icon = resolveStepStatusIcon(act.status);
    const label = escapeTelegramHtml(act.name || act.type || act.activityId || `Bước ${idx + 1}`);
    const isStepRunning = act.status === 'running' || act.status === 'waiting';
    const dur = formatTimelineDuration(act.startedAt, act.endedAt, isStepRunning && !isTerminal);
    const childGroup = act.type === 'flow.for-each' ? childrenByForEach.get(act.activityId) : null;
    const summary = buildTimelineStepSummary(act, childGroup);
    const durPart = dur ? ` <i>(${escapeTelegramHtml(dur)})</i>` : '';
    const summaryPart = summary ? ` — ${escapeTelegramHtml(summary)}` : '';
    const lines = [`${icon} <b>${idx + 1}. ${label}</b>${durPart}${summaryPart}`];

    if (act.type === 'flow.for-each') {
      const metaIters = Array.isArray(act.metadata?.iterations) ? act.metadata.iterations : [];
      const indexSet = new Set();
      for (const it of metaIters) {
        if (Number.isInteger(Number(it?.index))) indexSet.add(Number(it.index));
      }
      if (childGroup) {
        for (const k of childGroup.keys()) indexSet.add(k);
      }
      const sortedIndices = Array.from(indexSet).sort((a, b) => a - b);
      if (sortedIndices.length > 0) {
        // Ưu tiên hiển thị các phần tử đang chạy/lỗi hoặc mới xong gần nhất nếu danh sách dài.
        const maxShow = TIMELINE_MAX_FOR_EACH_ITEMS;
        let visibleIndices = sortedIndices;
        let hiddenDoneCount = 0;
        if (sortedIndices.length > maxShow) {
          const activeOrFailed = sortedIndices.filter((itemIdx) => {
            const iterMeta = metaIters.find((it) => it?.index === itemIdx);
            const cActs = childGroup?.get(itemIdx) || [];
            const st = iterMeta?.status || cActs.find((a) => a.status === 'failed' || a.status === 'running')?.status;
            return st === 'running' || st === 'failed' || st === 'waiting';
          });
          if (activeOrFailed.length > 0) {
            const firstActive = Math.min(...activeOrFailed);
            const startSlice = Math.max(0, Math.min(firstActive - 1, sortedIndices.length - maxShow));
            visibleIndices = sortedIndices.slice(startSlice, startSlice + maxShow);
            hiddenDoneCount = startSlice;
          } else {
            hiddenDoneCount = sortedIndices.length - maxShow;
            visibleIndices = sortedIndices.slice(-maxShow);
          }
        }
        if (hiddenDoneCount > 0) {
          lines.push(`   <i>… (+${hiddenDoneCount} phần tử trước)</i>`);
        }
        for (const itemIdx of visibleIndices) {
          const iterMeta = metaIters.find((it) => it?.index === itemIdx) || null;
          const cActs = childGroup?.get(itemIdx) || [];
          lines.push(formatTimelineChildItemLine(itemIdx, iterMeta, cActs));
        }
      }
    }

    return lines.join('\n');
  });

  const headerHtml = headerLines.join('\n');
  let footerHtml = '';
  if (instStatus === 'failed' && instance?.error?.message) {
    const shortErr = String(instance.error.message).replace(/\s+/g, ' ').trim().slice(0, 180);
    footerHtml = `\n\n⚠️ <i>${escapeTelegramHtml(shortErr)}</i>`;
  } else if (isTerminal) {
    footerHtml = `\n\n<i>Cập nhật lúc ${formatShortTime()}</i>`;
  }

  // Giới hạn độ dài an toàn (< 4096 của Telegram) bằng cách gộp bớt các bước đầu đã xong.
  let visibleSteps = [...stepBlocks];
  let collapsedCount = 0;
  const composeText = (blocks, skipped) => {
    const prefix = skipped > 0 ? [`<i>… (+${skipped} bước trước đã xử lý)</i>`] : [];
    const body = [...prefix, ...blocks].join('\n');
    return `${headerHtml}${body ? `\n\n${body}` : ''}${footerHtml}`;
  };

  let textHtml = composeText(visibleSteps, collapsedCount);
  while (textHtml.length > TIMELINE_MAX_HTML_CHARS && visibleSteps.length > 2) {
    visibleSteps.shift();
    collapsedCount += 1;
    textHtml = composeText(visibleSteps, collapsedCount);
  }
  if (textHtml.length > 4096) {
    textHtml = `${textHtml.slice(0, 4090)}…`;
  }

  const replyMarkup = buildRunTimelineKeyboard(actionToken, {
    interactiveEnabled,
    isTerminal,
  });

  // Hash bỏ qua bộ đếm thời gian đang trôi ở header khi trạng thái các bước không đổi nếu không có sự thay đổi nào mới.
  const hashPayload = JSON.stringify({
    textHtml,
    replyMarkup,
  });

  return {
    textHtml,
    replyMarkup,
    isTerminal,
    hash: hashPayload,
  };
}

function parseCallbackData(raw) {
  const value = String(raw || '').trim();
  const parts = value.split(':');
  if (parts.length !== 3) return null;
  const [group, action, token] = parts;
  if (!group || !action || !token) return null;
  return { group, action, token };
}

function extractFailureContext(durableExecutionStore, instanceId) {
  if (!durableExecutionStore || !instanceId) {
    return { nodeId: null, nodeName: null, forEachNodeId: null, failedIndices: [], totalItems: 0 };
  }

  const instance = durableExecutionStore.getWorkflowInstance(instanceId);
  const runtimeState = instance?.metadata?.runtimeState || {};
  const graph = instance?.metadata?.graph || {};
  const nodeNameById = new Map(
    (Array.isArray(graph.nodes) ? graph.nodes : []).map((n) => [
      n.id,
      String(n.data?.label || n.data?.title || n.type || n.id),
    ]),
  );

  // 1. Ưu tiên kiểm tra lỗi trong các vòng lặp ForEach để chỉ chạy lại đúng phần tử lỗi.
  const forEachStates = runtimeState.forEachStates || {};
  for (const [feNodeId, feState] of Object.entries(forEachStates)) {
    const iterItems = Array.isArray(feState?.iterationItems) ? feState.iterationItems : [];
    const failedIndices = iterItems
      .filter((it) => it && it.status === 'failed' && Number.isInteger(Number(it.index)))
      .map((it) => Number(it.index))
      .sort((a, b) => a - b);
    if (failedIndices.length > 0) {
      return {
        nodeId: feNodeId,
        nodeName: nodeNameById.get(feNodeId) || feNodeId,
        forEachNodeId: feNodeId,
        failedIndices,
        totalItems: Array.isArray(feState?.items) ? feState.items.length : iterItems.length,
      };
    }
  }

  // 2. Fallback: tìm node thường gần nhất có status === 'failed'.
  const states = durableExecutionStore.listWorkflowActivityStates(instanceId) || [];
  const failedActivities = states
    .filter((st) => st && st.status === 'failed' && st.activityId)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  if (failedActivities.length > 0) {
    const latest = failedActivities[0];
    return {
      nodeId: latest.activityId,
      nodeName: latest.name || nodeNameById.get(latest.activityId) || latest.activityId,
      forEachNodeId: null,
      failedIndices: [],
      totalItems: 0,
    };
  }

  return { nodeId: null, nodeName: null, forEachNodeId: null, failedIndices: [], totalItems: 0 };
}

/**
 * Bộ điều khiển Telegram 2 chiều chạy trong Electron Main:
 * - Long Polling `getUpdates` (timeout=25s) có backoff & xử lý 409 Conflict.
 * - Gửi thông báo Human Review (preview ảnh/text/file + nút duyệt/từ chối/góp ý) và Workflow Failed (retry thông minh).
 * - Nhận callback_query / ForceReply từ đúng `chatId` đã cấu hình và gọi thẳng `WorkflowService`.
 * - Đồng bộ ngược (Sync-back): tự gỡ nút cũ trên Telegram khi workflow được xử lý từ Desktop UI hoặc MCP.
 */
class TelegramBotController {
  constructor({
    telegramAdapter,
    actionStore,
    settingsStore,
    workflowService,
    conversationService = null,
    durableExecutionStore,
    domainEventBus = null,
    projectManager = null,
    projectFileService = null,
    webGatewayService = null,
    notificationService = null,
    remoteMethods = null,
    aiRouterRunner = null,
    pollTimeoutSec = 25,
    timelineDebounceInitialMs = TIMELINE_DEBOUNCE_INITIAL_MS,
    timelineDebounceUpdateMs = TIMELINE_DEBOUNCE_UPDATE_MS,
    timelineReanchorCooldownMs = TIMELINE_REANCHOR_COOLDOWN_MS,
    timelineCompletedWaitMs = TIMELINE_COMPLETED_NOTI_WAIT_MS,
    logger = console,
  }) {
    if (!telegramAdapter) throw new Error('TelegramBotController yêu cầu TelegramChannelAdapter.');
    if (!actionStore) throw new Error('TelegramBotController yêu cầu TelegramActionStore.');
    if (!settingsStore) throw new Error('TelegramBotController yêu cầu NotificationSettingsStore.');
    if (!workflowService) throw new Error('TelegramBotController yêu cầu WorkflowService.');

    this.telegramAdapter = telegramAdapter;
    this.actionStore = actionStore;
    this.settingsStore = settingsStore;
    this.workflowService = workflowService;
    this.conversationService = conversationService;
    this.durableExecutionStore = durableExecutionStore;
    this.domainEventBus = domainEventBus;
    this.projectManager = projectManager;
    this.projectFileService = projectFileService;
    this.webGatewayService = webGatewayService;
    this.notificationService = notificationService;
    this.remoteMethods = remoteMethods;
    this.aiRouterRunner = aiRouterRunner;
    this.pollTimeoutSec = pollTimeoutSec;
    this.timelineDebounceInitialMs = Math.max(0, Number(timelineDebounceInitialMs ?? TIMELINE_DEBOUNCE_INITIAL_MS));
    this.timelineDebounceUpdateMs = Math.max(0, Number(timelineDebounceUpdateMs ?? TIMELINE_DEBOUNCE_UPDATE_MS));
    this.timelineReanchorCooldownMs = Math.max(
      0,
      Number(timelineReanchorCooldownMs ?? TIMELINE_REANCHOR_COOLDOWN_MS),
    );
    this.timelineCompletedWaitMs = Math.max(
      0,
      Number(timelineCompletedWaitMs ?? TIMELINE_COMPLETED_NOTI_WAIT_MS),
    );
    this.logger = logger;

    this.running = false;
    this.loopToken = 0;
    this.currentAbortController = null;
    this.backoffTimer = null;
    this.updateOffset = 0;
    this.consecutiveErrors = 0;
    this.activeConfigKey = '';
    this.unsubscribeBus = null;
    this.retryingBatchInstances = new Set();
    this.inFlightChatTurns = new Map();
    this.timelineTimers = new Map();
    this.timelineInFlight = new Set();
    this.timelinePending = new Map();
    this.timelineRenderHashes = new Map();
    this.timelineRetryAfterUntil = new Map();
    this.nodeProgressSnapshot = new Map();
    this.latestNonTimelineMessageIds = new Map();
    this.lastTimelineReanchorAt = new Map();
    this.timelineKnownStatuses = new Map();

    this.unsubscribeAdapterSent = this.telegramAdapter.onMessageSent?.(
      ({ chatId, messageId, messageTag }) => {
        if (messageTag === 'run_timeline') return;
        this.recordNonTimelineMessageId(chatId, messageId);
      },
    );

    this.status = {
      state: 'stopped',
      lastPollAt: null,
      lastError: null,
      updatedAt: new Date().toISOString(),
    };

    this.commandCenter = new TelegramCommandCenter({
      telegramAdapter,
      actionStore,
      settingsStore,
      remoteMethods,
      projectManager,
      projectFileService,
      workflowService,
      conversationService,
      durableExecutionStore,
      domainEventBus,
      notificationService,
      onResendHumanReview: async ({ projectId, instanceId }) => {
        const currentCreds = this.getActiveCredentials();
        if (!currentCreds.ready) return;
        const waitingList = this.durableExecutionStore?.listWaitingActivities?.(instanceId) || [];
        const nodeId = waitingList[0]?.activityId || null;
        await this.sendInteractiveHumanReview(
          {
            title: 'Workflow đang chờ duyệt',
            projectId,
            projectName: this.resolveTimelineContextLabels({ projectId, projectContext: this.projectManager?.resolveProjectContext?.(projectId) }).projectName,
            actionTarget: { projectId, instanceId, nodeId },
          },
          currentCreds,
        );
      },
      onResendWorkflowFailed: async ({ projectId, instanceId }) => {
        const currentCreds = this.getActiveCredentials();
        if (!currentCreds.ready) return;
        const inst = this.durableExecutionStore?.getWorkflowInstance?.(instanceId);
        await this.sendInteractiveWorkflowFailed(
          {
            title: 'Workflow gặp lỗi',
            message: inst?.error?.message || 'Quá trình thực thi workflow bị gián đoạn.',
            projectId,
            projectName: this.resolveTimelineContextLabels({ projectId, projectContext: inst?.projectContext }).projectName,
            actionTarget: { projectId, instanceId },
          },
          currentCreds,
        );
      },
      onPullLiveTimelines: async ({ creds, chatId, replyToMessageId = null }) =>
        this.pullLiveTimelines({ creds, chatId, replyToMessageId }),
      logger,
    });

    this.aiRouter = new TelegramAiRouter({
      telegramAdapter,
      actionStore,
      remoteMethods,
      webGatewayService,
      commandCenter: this.commandCenter,
      gatewayRunner: aiRouterRunner,
      logger,
    });
  }

  getStatus() {
    return { ...this.status };
  }

  updateStatus(patch = {}) {
    const next = {
      ...this.status,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const changed =
      next.state !== this.status.state ||
      next.lastError !== this.status.lastError;
    this.status = next;

    if (changed) {
      this.domainEventBus?.emit?.({
        type: 'telegram.polling.status',
        origin: 'system',
        actorId: 'telegram-bot',
        payload: { status: this.getStatus() },
      });
    }
  }

  getActiveCredentials() {
    const settings = this.settingsStore.getInternalSettings();
    const enabled = Boolean(
      settings.enabled &&
        settings.telegram?.enabled &&
        settings.telegram?.interactiveEnabled !== false,
    );
    const botToken = String(settings.telegram?.botToken || '').trim();
    const chatId = String(settings.telegram?.chatId || '').trim();
    return {
      enabled,
      botToken,
      chatId,
      ready: Boolean(enabled && botToken && chatId),
      settings,
    };
  }

  getLiveTimelineCredentials() {
    const settings = this.settingsStore.getInternalSettings();
    const enabled = Boolean(
      settings.enabled &&
        !settings.doNotDisturb &&
        settings.telegram?.enabled &&
        settings.telegram?.liveTimelineEnabled !== false,
    );
    const botToken = String(settings.telegram?.botToken || '').trim();
    const chatId = String(settings.telegram?.chatId || '').trim();
    return {
      enabled,
      interactiveEnabled: settings.telegram?.interactiveEnabled !== false,
      botToken,
      chatId,
      ready: Boolean(enabled && botToken && chatId),
      settings,
    };
  }

  clearTimelineTimers() {
    for (const timer of this.timelineTimers.values()) {
      clearTimeout(timer);
    }
    this.timelineTimers.clear();
    this.timelinePending.clear();
  }

  recordNonTimelineMessageId(chatId, messageId) {
    if (chatId === null || chatId === undefined) return;
    const numId = Number(messageId);
    if (!Number.isInteger(numId) || numId <= 0) return;
    const key = String(chatId).trim();
    if (!key) return;
    const prev = this.latestNonTimelineMessageIds.get(key) || 0;
    if (numId > prev) {
      this.latestNonTimelineMessageIds.set(key, numId);
    }
  }

  cleanupTimelineInstanceCache(instanceId) {
    if (!instanceId) return;
    this.timelineRenderHashes.delete(instanceId);
    this.timelineRetryAfterUntil.delete(instanceId);
    this.timelineKnownStatuses.delete(instanceId);
    this.lastTimelineReanchorAt.delete(instanceId);
    const prefix = `${instanceId}:`;
    for (const key of this.nodeProgressSnapshot.keys()) {
      if (key.startsWith(prefix)) {
        this.nodeProgressSnapshot.delete(key);
      }
    }
  }

  resolveTimelineContextLabels(instance) {
    const projectId =
      instance?.projectContext?.projectId || instance?.projectId || null;
    const projectFlowId =
      instance?.projectFlowId || instance?.metadata?.projectFlowId || null;

    let flowName = '';
    if (projectFlowId) {
      try {
        let flow = null;
        if (projectId && this.durableExecutionStore?.getProjectWorkflow) {
          flow = this.durableExecutionStore.getProjectWorkflow(
            projectId,
            projectFlowId,
          );
        }
        if (!flow && this.durableExecutionStore?.getProjectWorkflowById) {
          flow = this.durableExecutionStore.getProjectWorkflowById(projectFlowId);
        }
        if (flow?.name) flowName = String(flow.name).trim();
      } catch {
        // Bỏ qua nếu không truy xuất được tên flow.
      }
    }
    if (!flowName) {
      flowName = String(
        instance?.metadata?.flowName || instance?.metadata?.graph?.name || '',
      ).trim();
    }
    if (!flowName && instance?.definitionId) {
      try {
        const def = instance.definitionVersion
          ? this.durableExecutionStore?.getWorkflowDefinition?.(
              instance.definitionId,
              instance.definitionVersion,
            )
          : this.durableExecutionStore?.getWorkflowDefinitionDraft?.(
              instance.definitionId,
              1,
            );
        if (def?.name) flowName = String(def.name).trim();
      } catch {
        // Bỏ qua nếu không truy xuất được tên definition.
      }
    }

    let projectName = '';
    if (projectId && this.projectManager) {
      try {
        const active = this.projectManager.getActiveProject?.();
        if (active && active.id === projectId && active.name) {
          projectName = active.name;
        } else {
          const ctx = this.projectManager.resolveProjectContext?.(projectId);
          if (ctx?.name) projectName = ctx.name;
        }
      } catch {
        // Fallback bên dưới.
      }
    }
    if (!projectName && instance?.projectContext?.projectDirectory) {
      projectName = path.basename(instance.projectContext.projectDirectory);
    }
    return { flowName, projectName };
  }

  scheduleWorkflowTimelineUpdate(
    instanceId,
    { delayMs = this.timelineDebounceUpdateMs, immediate = false, forceReanchor = false } = {},
  ) {
    if (!instanceId) return;
    const creds = this.getLiveTimelineCredentials();
    if (!creds.ready) return;

    const existingTimer = this.timelineTimers.get(instanceId);
    if (existingTimer) {
      if (!immediate && !forceReanchor) {
        return; // Đã có timer đang chờ -> gộp vào lần flush sắp tới.
      }
      clearTimeout(existingTimer);
      this.timelineTimers.delete(instanceId);
    }

    if (this.timelineInFlight.has(instanceId)) {
      const prevPending = this.timelinePending.get(instanceId);
      this.timelinePending.set(instanceId, {
        immediate: Boolean(immediate || forceReanchor || prevPending?.immediate),
        forceReanchor: Boolean(forceReanchor || prevPending?.forceReanchor),
      });
      return;
    }

    const now = Date.now();
    const retryUntil = this.timelineRetryAfterUntil.get(instanceId) || 0;
    const retryDelay = retryUntil > now ? retryUntil - now : 0;
    const waitMs = Math.max(
      immediate || forceReanchor ? 0 : Math.max(0, Number(delayMs || 0)),
      retryDelay,
    );

    if (waitMs <= 0) {
      void this.flushWorkflowTimeline(instanceId, { forceReanchor });
      return;
    }

    const timer = setTimeout(() => {
      this.timelineTimers.delete(instanceId);
      void this.flushWorkflowTimeline(instanceId, { forceReanchor });
    }, waitMs);
    timer.unref?.();
    this.timelineTimers.set(instanceId, timer);
  }

  async sendAndBindTimelineCard({ creds, binding, instanceId, card, disableNotification = false }) {
    const res = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: creds.chatId,
      textHtml: card.textHtml,
      replyMarkup: card.replyMarkup,
      disableNotification,
      messageTag: 'run_timeline',
    });
    if (res?.ok && res.result?.message_id) {
      if (!card.isTerminal && binding.status === 'resolved') {
        this.actionStore.resetToPending(binding.actionToken);
      }
      this.actionStore.attachMessage(binding.actionToken, {
        messageId: res.result.message_id,
        messageTextHtml: card.textHtml,
      });
      this.timelineRenderHashes.set(instanceId, card.hash);
      if (card.isTerminal) {
        this.actionStore.markResolved(binding.actionToken, {
          resolutionLabel: card.textHtml,
          resolvedBy: 'system',
        });
        this.cleanupTimelineInstanceCache(instanceId);
      }
    } else if (res?.errorCode === 429) {
      const waitSec = Math.max(2, Number(res.retryAfterSec || 5));
      this.timelineRetryAfterUntil.set(instanceId, Date.now() + (waitSec + 1) * 1000);
      this.timelinePending.set(instanceId, { immediate: false, forceReanchor: false });
    }
    return res;
  }

  async deleteOrStripOldTimelineMessage({ creds, oldMessageId }) {
    if (!oldMessageId) return;
    try {
      const delRes = await this.telegramAdapter.deleteMessage?.({
        botToken: creds.botToken,
        chatId: creds.chatId,
        messageId: oldMessageId,
      });
      if (delRes?.ok) return;
    } catch {
      // Fallback sang gỡ bàn phím bên dưới nếu quá hạn 48h hoặc tin đã bị xóa.
    }
    try {
      await this.telegramAdapter.editMessageReplyMarkup?.({
        botToken: creds.botToken,
        chatId: creds.chatId,
        messageId: oldMessageId,
        replyMarkup: { inline_keyboard: [] },
      });
    } catch {
      // Bỏ qua lỗi không đáng kể trên tin cũ.
    }
  }

  async flushWorkflowTimeline(instanceId, { forceReanchor = false } = {}) {
    if (!instanceId || !this.durableExecutionStore) return null;
    if (this.timelineInFlight.has(instanceId)) {
      const prevPending = this.timelinePending.get(instanceId);
      this.timelinePending.set(instanceId, {
        immediate: true,
        forceReanchor: Boolean(forceReanchor || prevPending?.forceReanchor),
      });
      return null;
    }

    const creds = this.getLiveTimelineCredentials();
    if (!creds.ready) return null;

    this.timelineInFlight.add(instanceId);
    try {
      const instance = this.durableExecutionStore.getWorkflowInstance?.(instanceId) || null;
      const activities = this.durableExecutionStore.listWorkflowActivityStates?.(instanceId) || [];
      if (!instance || activities.length === 0) {
        return null;
      }

      const instStatus = String(instance.status || 'running').toLowerCase();
      const prevStatus = this.timelineKnownStatuses.get(instanceId) || null;
      this.timelineKnownStatuses.set(instanceId, instStatus);

      const existingBinding = this.actionStore.findLatestByInstanceAndKind(
        instanceId,
        'run_timeline',
        { chatId: creds.chatId },
      );

      const binding =
        existingBinding ||
        this.actionStore.create({
          kind: 'run_timeline',
          instanceId,
          projectId: instance.projectContext?.projectId || instance.projectId || null,
          nodeId: null,
          chatId: creds.chatId,
          status: 'pending',
        });

      const { flowName, projectName } = this.resolveTimelineContextLabels(instance);
      const card = buildRunTimelineTelegramCard({
        instance,
        activities,
        flowName,
        projectName,
        actionToken: binding.actionToken,
        interactiveEnabled: creds.interactiveEnabled,
      });

      if (!binding.messageId) {
        return this.sendAndBindTimelineCard({
          creds,
          binding,
          instanceId,
          card,
          disableNotification: forceReanchor,
        });
      }

      const hasHashChanged = this.timelineRenderHashes.get(instanceId) !== card.hash;
      const exitedWaiting =
        prevStatus === 'waiting' && instStatus !== 'waiting' && instStatus !== 'failed';
      const justCompleted = instStatus === 'completed';
      const shouldYieldBottom =
        !forceReanchor && (instStatus === 'waiting' || instStatus === 'failed');

      const latestOtherMsgId = this.latestNonTimelineMessageIds.get(String(creds.chatId)) || 0;
      const isBuried = latestOtherMsgId > Number(binding.messageId);
      const alreadyResolvedTerminal =
        existingBinding?.status === 'resolved' && card.isTerminal && !forceReanchor;

      if (alreadyResolvedTerminal && !isBuried) {
        return { ok: true, skippedAlreadyResolved: true };
      }

      const lastReanchorMs = this.lastTimelineReanchorAt.get(instanceId) || 0;
      const cooldownElapsed = Date.now() - lastReanchorMs >= this.timelineReanchorCooldownMs;

      const shouldReanchor = Boolean(
        forceReanchor ||
          (!shouldYieldBottom &&
            isBuried &&
            (hasHashChanged || exitedWaiting) &&
            (exitedWaiting || justCompleted || cooldownElapsed)),
      );

      if (shouldReanchor) {
        const oldMessageId = binding.messageId;
        const sendRes = await this.sendAndBindTimelineCard({
          creds,
          binding,
          instanceId,
          card,
          disableNotification: true,
        });
        if (sendRes?.ok && sendRes.result?.message_id) {
          if (!card.isTerminal) {
            this.lastTimelineReanchorAt.set(instanceId, Date.now());
          }
          if (oldMessageId && Number(oldMessageId) !== Number(sendRes.result.message_id)) {
            await this.deleteOrStripOldTimelineMessage({ creds, oldMessageId });
          }
        }
        return sendRes;
      }

      if (!hasHashChanged) {
        if (card.isTerminal && binding.status !== 'resolved') {
          this.actionStore.markResolved(binding.actionToken, {
            resolutionLabel: 'Timeline đã hoàn tất',
            resolvedBy: 'system',
          });
          this.cleanupTimelineInstanceCache(instanceId);
        }
        return { ok: true, skippedUnchanged: true };
      }

      const editRes = await this.telegramAdapter.editMessageText({
        botToken: creds.botToken,
        chatId: creds.chatId,
        messageId: binding.messageId,
        textHtml: card.textHtml,
        replyMarkup: card.replyMarkup,
      });

      if (editRes?.ok) {
        this.actionStore.attachMessage(binding.actionToken, {
          messageId: binding.messageId,
          messageTextHtml: card.textHtml,
        });
        this.timelineRenderHashes.set(instanceId, card.hash);
        if (card.isTerminal) {
          this.actionStore.markResolved(binding.actionToken, {
            resolutionLabel: 'Timeline đã hoàn tất',
            resolvedBy: 'system',
          });
          this.cleanupTimelineInstanceCache(instanceId);
        }
      } else if (editRes?.errorCode === 400) {
        const errLower = String(editRes?.error || '').toLowerCase();
        if (errLower.includes('not modified')) {
          this.timelineRenderHashes.set(instanceId, card.hash);
          if (card.isTerminal) {
            this.actionStore.markResolved(binding.actionToken, {
              resolutionLabel: 'Timeline đã hoàn tất',
              resolvedBy: 'system',
            });
            this.cleanupTimelineInstanceCache(instanceId);
          }
        } else if (
          errLower.includes('message to edit not found') ||
          errLower.includes('message_id_invalid')
        ) {
          return this.sendAndBindTimelineCard({
            creds,
            binding,
            instanceId,
            card,
            disableNotification: true,
          });
        }
      } else if (editRes?.errorCode === 429) {
        const waitSec = Math.max(2, Number(editRes.retryAfterSec || 5));
        this.timelineRetryAfterUntil.set(instanceId, Date.now() + (waitSec + 1) * 1000);
        this.timelinePending.set(instanceId, { immediate: false, forceReanchor: false });
      }
      return editRes;
    } catch (error) {
      this.logger?.warn?.('[TelegramBotController] Lỗi cập nhật Live Run Timeline:', error);
      return null;
    } finally {
      this.timelineInFlight.delete(instanceId);
      const pending = this.timelinePending.get(instanceId);
      if (pending) {
        this.timelinePending.delete(instanceId);
        this.scheduleWorkflowTimelineUpdate(instanceId, {
          delayMs: this.timelineDebounceUpdateMs,
          immediate: Boolean(pending.immediate),
          forceReanchor: Boolean(pending.forceReanchor),
        });
      }
    }
  }

  async pullLiveTimelines({ creds, chatId, replyToMessageId = null }) {
    const liveCreds = this.getLiveTimelineCredentials();
    if (!liveCreds.ready) {
      const settings = this.settingsStore.getInternalSettings();
      let reason = 'Live Run Timeline hiện đang tắt trong Cài đặt.';
      if (settings.doNotDisturb) {
        reason = 'Chế độ Không làm phiền (DND) đang bật. Tắt DND (`/dnd off`) để hiển thị Live Timeline.';
      } else if (settings.telegram?.liveTimelineEnabled === false) {
        reason =
          'Tùy chọn "Hiện Run Timeline trực tiếp trên Telegram" đang tắt trong Cài đặt & Gateway.';
      }
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: `ℹ️ ${escapeTelegramHtml(reason)}`,
      });
      return { pulledCount: 0, skippedReason: reason };
    }

    const recoverable = this.durableExecutionStore?.listRecoverableWorkflowInstances?.() || [];
    const active = recoverable.filter((inst) => {
      const st = String(inst?.status || '').toLowerCase();
      return st === 'running' || st === 'waiting' || st === 'created';
    });

    let targets = active;
    if (targets.length === 0) {
      const selectedCtx = this.commandCenter?.resolveSelectedProjectContext?.(chatId);
      const recentList = selectedCtx?.projectId
        ? this.durableExecutionStore?.listWorkflowInstancesByProject?.(selectedCtx.projectId, {
            limit: 5,
          }) || []
        : [];
      const fallbackRecent =
        recentList.length > 0 ? recentList : recoverable;
      if (fallbackRecent.length > 0) {
        const sortedRecent = [...fallbackRecent].sort((a, b) =>
          String(b?.startedAt || '').localeCompare(String(a?.startedAt || '')),
        );
        targets = [sortedRecent[0]];
      }
    } else {
      targets = [...active]
        .sort((a, b) => String(a?.startedAt || '').localeCompare(String(b?.startedAt || '')))
        .slice(-3);
    }

    if (targets.length === 0) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: 'ℹ️ Hiện chưa có workflow nào đang chạy hoặc gần đây để hiển thị Live Timeline.',
      });
      return { pulledCount: 0 };
    }

    let pulledCount = 0;
    for (const inst of targets) {
      const res = await this.flushWorkflowTimeline(inst.instanceId, { forceReanchor: true });
      if (res?.ok) {
        pulledCount += 1;
      }
    }

    if (pulledCount === 0) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: 'ℹ️ Workflow chưa có bước hoạt động nào để dựng Live Timeline.',
      });
    }
    return { pulledCount };
  }

  attachDomainEventBus(domainEventBus) {
    if (!domainEventBus || typeof domainEventBus.subscribe !== 'function') {
      return () => {};
    }
    this.domainEventBus = domainEventBus;
    this.unsubscribeBus?.();
    this.unsubscribeBus = domainEventBus.subscribe((event) => {
      this.handleDomainEvent(event);
    });
    return this.unsubscribeBus;
  }

  handleDomainEvent(event) {
    if (!event || !event.type) return;

    if (event.type === 'notification.settings.changed') {
      this.reconfigure();
      return;
    }

    // Đồng bộ ngược: khi workflow được xử lý từ Desktop UI hoặc MCP -> tự gỡ nút cũ trên Telegram.
    const instanceId = event.payload?.instanceId || event.entityId || null;
    if (!instanceId) return;

    if (event.type === 'workflow.instance.created') {
      this.scheduleWorkflowTimelineUpdate(instanceId, {
        delayMs: this.timelineDebounceInitialMs,
      });
      return;
    }

    if (event.type === 'workflow.task.waiting') {
      this.scheduleWorkflowTimelineUpdate(instanceId, { immediate: true });
      return;
    }

    if (event.type === 'workflow.node.updated') {
      const nodeId = event.payload?.nodeId || null;
      const nodeStatus = String(event.payload?.status || '');
      if (nodeId && nodeStatus !== 'waiting' && event.actorId !== 'telegram-bot') {
        void this.syncBackResolvedBindings(instanceId, {
          nodeId,
          kind: 'human_review',
          actorId: event.actorId,
          label: this.buildExternalResolutionLabel(event.actorId, 'Đã xử lý bước duyệt'),
        });
      }

      const executionId = String(event.payload?.executionId || nodeId || '');
      const completed = event.payload?.progress?.completed;
      const snapKey = `${instanceId}:${executionId}`;
      const snapVal = `${nodeStatus}:${completed ?? ''}`;
      if (this.nodeProgressSnapshot.get(snapKey) !== snapVal) {
        this.nodeProgressSnapshot.set(snapKey, snapVal);
        const existingBinding = this.actionStore.findLatestByInstanceAndKind(
          instanceId,
          'run_timeline',
        );
        this.scheduleWorkflowTimelineUpdate(instanceId, {
          delayMs: existingBinding
            ? this.timelineDebounceUpdateMs
            : this.timelineDebounceInitialMs,
          immediate: nodeStatus === 'waiting',
        });
      }
      return;
    }

    if (event.type === 'execution.completed') {
      void this.syncBackResolvedBindings(instanceId, {
        actorId: event.actorId,
        label: `✅ Workflow đã hoàn tất lúc ${formatShortTime()}`,
      });
      const settings = this.settingsStore.getInternalSettings();
      const completedRule = settings?.rules?.['workflow.completed'];
      const expectsCompletedTelegramNoti = Boolean(
        this.notificationService?.unsubscribeBus &&
          settings?.enabled &&
          !settings?.doNotDisturb &&
          settings?.telegram?.enabled &&
          completedRule?.enabled === true &&
          (Array.isArray(completedRule?.channels)
            ? completedRule.channels.includes('telegram')
            : completedRule?.channels?.telegram === true),
      );
      if (expectsCompletedTelegramNoti && this.timelineCompletedWaitMs > 0) {
        // Nhường tối đa ~900ms để NotificationService gửi tin "Workflow hoàn tất" (báo chuông) trước,
        // ngay khi xong handleOutboundTelegramNotification sẽ kích hoạt đẩy Live Card xuống đáy.
        this.scheduleWorkflowTimelineUpdate(instanceId, {
          delayMs: this.timelineCompletedWaitMs,
        });
      } else {
        this.scheduleWorkflowTimelineUpdate(instanceId, { immediate: true });
      }
      return;
    }

    if (event.type === 'execution.failed') {
      if (event.payload?.status === 'cancelled') {
        void this.syncBackResolvedBindings(instanceId, {
          actorId: event.actorId,
          label: `⏹ Workflow đã dừng/hủy lúc ${formatShortTime()}`,
        });
      }
      this.scheduleWorkflowTimelineUpdate(instanceId, { immediate: true });
      return;
    }

    if (
      event.type === 'workflow.started' ||
      event.type === 'execution.started' ||
      event.type === 'workflow.resumed' ||
      event.type === 'workflow.node.retried'
    ) {
      if (event.actorId !== 'telegram-bot') {
        void this.syncBackResolvedBindings(instanceId, {
          kind: 'workflow_failed',
          actorId: event.actorId,
          label: this.buildExternalResolutionLabel(event.actorId, 'Đã chạy lại workflow'),
        });
      }
      this.scheduleWorkflowTimelineUpdate(instanceId, {
        delayMs: this.timelineDebounceInitialMs,
      });
    }
  }

  buildExternalResolutionLabel(actorId, actionText) {
    const source = actorId === 'mcp-agent' ? 'qua MCP' : 'trên Desktop';
    return `ℹ️ ${actionText} ${source} lúc ${formatShortTime()}`;
  }

  async syncBackResolvedBindings(instanceId, { nodeId = null, kind = null, actorId = 'user-ui', label } = {}) {
    const activeBindings = this.actionStore
      .listActiveByInstance(instanceId, { nodeId, kind })
      .filter((binding) => binding.kind !== 'run_timeline');
    if (activeBindings.length === 0) return;

    const creds = this.getActiveCredentials();
    if (!creds.botToken) return;

    for (const binding of activeBindings) {
      if (binding.status === 'processing') continue;
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: label,
        resolvedBy: actorId || 'external',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, label);
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
    }
  }

  getWaitingContextForBinding(binding) {
    if (!binding?.instanceId || !this.durableExecutionStore) {
      return { instance: null, waitingActivity: null, projectDirectory: null, capabilities: null };
    }
    const instance = this.durableExecutionStore.getWorkflowInstance(binding.instanceId) || null;
    const waitingList = this.durableExecutionStore.listWaitingActivities(binding.instanceId) || [];
    const waitingActivity =
      (binding.nodeId
        ? waitingList.find((w) => w.activityId === binding.nodeId)
        : waitingList[0]) || null;
    const projectDirectory = instance?.projectContext?.projectDirectory || null;
    const capabilities = waitingActivity
      ? extractReviewCapabilities(waitingActivity, projectDirectory)
      : null;
    return { instance, waitingActivity, projectDirectory, capabilities };
  }

  buildRestoredKeyboardForBinding(binding) {
    if (!binding) {
      return { inline_keyboard: [] };
    }
    if (binding.kind === 'run_timeline') {
      return buildRunTimelineKeyboard(binding.actionToken, {
        interactiveEnabled: true,
        isTerminal: binding.status === 'resolved' || binding.status === 'expired',
      });
    }
    if (binding.kind !== 'human_review') {
      return buildWorkflowFailedKeyboard(binding?.actionToken || '', {
        forEachNodeId: binding?.forEachNodeId || null,
        failedIndices: binding?.failedIndices || [],
        nodeId: binding?.nodeId || null,
      });
    }
    const { capabilities } = this.getWaitingContextForBinding(binding);
    return buildHumanReviewKeyboard(binding.actionToken, {
      chatEligible: Boolean(capabilities?.chatEligible),
    });
  }

  async restoreBindingKeyboard(botToken, binding) {
    if (!botToken || !binding?.chatId || !binding?.messageId) return;
    try {
      await this.telegramAdapter.editMessageReplyMarkup({
        botToken,
        chatId: binding.chatId,
        messageId: binding.messageId,
        replyMarkup: this.buildRestoredKeyboardForBinding(binding),
      });
    } catch {
      // Bỏ qua lỗi không đáng kể khi khôi phục bàn phím cũ.
    }
  }

  async cleanupReviewTurnsMarkup(botToken, binding) {
    if (!binding?.actionToken) return;
    this.actionStore.markReviewTurnsResolvedByBinding(binding.actionToken);
    if (!botToken || !binding.chatId) return;

    const turns = this.actionStore.listReviewTurnsByBinding(binding.actionToken);
    for (const turn of turns) {
      if (!turn?.messageId) continue;
      try {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken,
          chatId: binding.chatId,
          messageId: turn.messageId,
          replyMarkup: { inline_keyboard: [] },
        });
      } catch {
        // Tin nhắn có thể đã bị xóa hoặc không còn bàn phím.
      }
    }
  }

  startChatActionHeartbeat(botToken, chatId, action = 'typing') {
    const trigger = () => {
      void this.telegramAdapter
        .sendChatAction?.({ botToken, chatId, action })
        ?.catch?.(() => {});
    };
    trigger();
    const timer = setInterval(trigger, CHAT_ACTION_INTERVAL_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  async updateTelegramMessageAsResolved(botToken, binding, statusLine) {
    if (!binding?.chatId || !binding?.messageId) return;
    try {
      const baseHtml = binding.messageTextHtml || '';
      if (baseHtml) {
        const nextHtml = `${baseHtml}\n\n<b>${escapeTelegramHtml(statusLine)}</b>`;
        await this.telegramAdapter.editMessageText({
          botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          textHtml: nextHtml.slice(0, 4096),
          replyMarkup: { inline_keyboard: [] },
        });
      } else {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          replyMarkup: { inline_keyboard: [] },
        });
      }
    } catch (error) {
      this.logger?.warn?.('[TelegramBotController] Không thể cập nhật lại tin nhắn Telegram:', error);
    }
  }

  start() {
    const creds = this.getActiveCredentials();
    if (!creds.ready) {
      this.stop();
      return false;
    }

    const configKey = `${creds.botToken.slice(-8)}:${creds.chatId}`;
    if (this.running && this.activeConfigKey === configKey) {
      return true;
    }

    this.stop();
    this.running = true;
    this.activeConfigKey = configKey;
    this.consecutiveErrors = 0;
    const myLoopToken = ++this.loopToken;

    this.updateStatus({ state: 'listening', lastError: null });
    void this.commandCenter.ensureBotCommandsRegistered(creds.botToken);
    void this.runPollLoop(myLoopToken);
    return true;
  }

  reconfigure() {
    const creds = this.getActiveCredentials();
    if (!creds.ready) {
      this.stop();
      return;
    }
    const nextKey = `${creds.botToken.slice(-8)}:${creds.chatId}`;
    if (!this.running || this.activeConfigKey !== nextKey) {
      this.updateOffset = 0;
      this.start();
    }
  }

  stop() {
    this.running = false;
    this.activeConfigKey = '';
    this.loopToken += 1;
    this.clearTimelineTimers();
    if (this.backoffTimer) {
      clearTimeout(this.backoffTimer);
      this.backoffTimer = null;
    }
    if (this.currentAbortController) {
      try {
        this.currentAbortController.abort();
      } catch {
        // Bỏ qua lỗi abort.
      }
      this.currentAbortController = null;
    }
    this.updateStatus({ state: 'stopped', lastError: null });
  }

  waitBackoff(ms, myLoopToken) {
    return new Promise((resolve) => {
      if (!this.running || this.loopToken !== myLoopToken) {
        resolve();
        return;
      }
      this.backoffTimer = setTimeout(() => {
        this.backoffTimer = null;
        resolve();
      }, ms);
    });
  }

  async runPollLoop(myLoopToken) {
    while (this.running && this.loopToken === myLoopToken) {
      const creds = this.getActiveCredentials();
      if (!creds.ready) {
        this.stop();
        return;
      }

      const abortController = new AbortController();
      this.currentAbortController = abortController;

      const res = await this.telegramAdapter.getUpdates({
        botToken: creds.botToken,
        offset: this.updateOffset,
        timeoutSec: this.pollTimeoutSec,
        signal: abortController.signal,
      });

      this.currentAbortController = null;
      if (!this.running || this.loopToken !== myLoopToken) {
        return;
      }

      if (res.ok) {
        this.consecutiveErrors = 0;
        this.updateStatus({
          state: 'listening',
          lastPollAt: new Date().toISOString(),
          lastError: null,
        });

        const updates = Array.isArray(res.result) ? res.result : [];
        for (const update of updates) {
          const updateId = Number(update?.update_id);
          if (Number.isInteger(updateId) && updateId >= this.updateOffset) {
            this.updateOffset = updateId + 1;
          }
          try {
            await this.handleUpdate(update);
          } catch (error) {
            this.logger?.error?.('[TelegramBotController] Lỗi xử lý update Telegram:', error);
          }
        }
        continue;
      }

      if (res.aborted) {
        return;
      }

      this.consecutiveErrors += 1;
      const isConflict = res.errorCode === 409 || res.statusCode === 409;
      const errorMsg = isConflict
        ? 'Xung đột kết nối Telegram (409): Bot đang được một tiến trình hoặc Webhook khác đọc.'
        : (res.error || 'Mất kết nối Long Polling Telegram.');
      this.updateStatus({
        state: 'error',
        lastError: errorMsg,
      });

      const delayMs =
        BACKOFF_STEPS_MS[Math.min(this.consecutiveErrors - 1, BACKOFF_STEPS_MS.length - 1)];
      await this.waitBackoff(delayMs, myLoopToken);
    }
  }

  /**
   * Interceptor gửi thông báo Telegram giàu nội dung (preview ảnh/text/file + inline buttons)
   * cho `workflow.task.waiting` và `execution.failed`.
   */
  async handleOutboundTelegramNotification(notification, { settings }) {
    const tgConfig = settings?.telegram || {};
    if (tgConfig.enabled === false) {
      return { status: 'skipped', reason: 'Kênh Telegram đang tắt.' };
    }
    if (settings?.doNotDisturb) {
      return { status: 'skipped', reason: 'Đang bật chế độ Không làm phiền (DND).' };
    }

    if (notification.eventType === 'execution.completed') {
      const instanceId = notification.actionTarget?.instanceId || null;
      const delivery = await this.telegramAdapter.send(notification, { settings });
      if (instanceId && tgConfig.liveTimelineEnabled !== false) {
        this.scheduleWorkflowTimelineUpdate(instanceId, { immediate: true });
      }
      return delivery;
    }

    if (tgConfig.interactiveEnabled === false) {
      return null; // Để NotificationService dùng TelegramChannelAdapter.send 1 chiều mặc định.
    }

    const botToken = String(tgConfig.botToken || '').trim();
    const chatId = String(tgConfig.chatId || '').trim();
    if (!botToken || !chatId) {
      return { status: 'skipped', reason: 'Chưa cấu hình Telegram Bot Token / Chat ID.' };
    }

    if (notification.eventType === 'workflow.task.waiting') {
      return this.sendInteractiveHumanReview(notification, { botToken, chatId, settings });
    }

    if (notification.eventType === 'execution.failed') {
      const instanceId = notification.actionTarget?.instanceId || null;
      if (instanceId && this.retryingBatchInstances.has(instanceId)) {
        return {
          status: 'skipped',
          reason: 'Đang chạy lại tuần tự các phần tử ForEach từ Telegram.',
        };
      }
      return this.sendInteractiveWorkflowFailed(notification, { botToken, chatId, settings });
    }

    return null;
  }

  async sendInteractiveHumanReview(notification, { botToken, chatId, settings }) {
    const instanceId = notification.actionTarget?.instanceId || null;
    const nodeId = notification.actionTarget?.nodeId || null;
    if (!instanceId) {
      return null;
    }

    const instance = this.durableExecutionStore?.getWorkflowInstance(instanceId) || null;
    const waitingList = this.durableExecutionStore?.listWaitingActivities(instanceId) || [];
    const waitingActivity =
      (nodeId ? waitingList.find((w) => w.activityId === nodeId) : waitingList[0]) || null;

    const resolvedNodeId = waitingActivity?.activityId || nodeId || null;
    const projectDirectory = instance?.projectContext?.projectDirectory || null;
    const reviewTitle =
      waitingActivity?.metadata?.title || waitingActivity?.name || 'Duyệt nội dung';
    const instructions = String(waitingActivity?.metadata?.instructions || '').trim();
    const caps = extractReviewCapabilities(waitingActivity, projectDirectory);
    const imageSlots = caps.imageSlots;
    const audioPaths = collectAudioPathsFromWaitingActivity(waitingActivity, projectDirectory);

    // 1. Tạo binding bền vững trong SQLite trước để có parentActionToken gắn nút cho ảnh (nếu <= 5 ảnh).
    const binding = this.actionStore.create({
      kind: 'human_review',
      instanceId,
      projectId: notification.projectId || instance?.projectId || null,
      nodeId: resolvedNodeId,
      chatId,
    });

    // 2. Gửi preview ảnh / âm thanh (nếu có) hoặc tệp text/JSON đính kèm nếu nội dung dài.
    let sentImagesCount = 0;
    let sentAudioCount = 0;

    if (imageSlots.length > 0) {
      if (imageSlots.length <= MAX_SINGLE_PHOTO_BUTTONS) {
        for (let idx = 0; idx < imageSlots.length; idx += 1) {
          const slot = imageSlots[idx];
          const photoCaption =
            imageSlots.length === 1
              ? `🖼 <b>${escapeTelegramHtml(reviewTitle)}</b>${
                  notification.projectName ? ` — <i>${escapeTelegramHtml(notification.projectName)}</i>` : ''
                }`
              : `🖼 <b>Ảnh #${idx + 1}/${imageSlots.length}</b> — ${escapeTelegramHtml(reviewTitle)}`;
          let turn = null;
          let photoReplyMarkup = null;
          if (caps.isImageReview) {
            turn = this.actionStore.createReviewTurn({
              parentActionToken: binding.actionToken,
              turnType: 'image_slot',
              turnIndex: 0,
              chatId,
              imageRelativePath: slot.relativePath,
            });
            photoReplyMarkup = {
              inline_keyboard: [
                [{ text: '🖼 Chỉnh ảnh này', callback_data: `rv:img:${turn.turnToken}` }],
              ],
            };
          }
          try {
            const photoRes = await this.telegramAdapter.sendPhoto({
              botToken,
              chatId,
              filePath: slot.absPath,
              caption: photoCaption,
              replyMarkup: photoReplyMarkup,
            });
            if (photoRes.ok) {
              sentImagesCount += 1;
              if (turn && photoRes.result?.message_id) {
                this.actionStore.attachTurnMessage(turn.turnToken, photoRes.result.message_id);
              }
            } else {
              this.logger?.warn?.('[TelegramBotController] Gửi ảnh preview thất bại:', photoRes.error);
            }
          } catch (error) {
            this.logger?.warn?.('[TelegramBotController] Lỗi gửi ảnh preview:', error);
          }
        }
      } else {
        const caption = `🖼 <b>${escapeTelegramHtml(reviewTitle)}</b>${
          notification.projectName ? ` — <i>${escapeTelegramHtml(notification.projectName)}</i>` : ''
        }\n(Hiển thị 10/${imageSlots.length} ảnh)`;
        try {
          const mediaRes = await this.telegramAdapter.sendMediaGroup({
            botToken,
            chatId,
            filePaths: imageSlots.map((s) => s.absPath),
            caption,
          });
          if (mediaRes.ok) {
            sentImagesCount = Math.min(10, imageSlots.length);
          } else {
            this.logger?.warn?.('[TelegramBotController] Gửi ảnh preview thất bại:', mediaRes.error);
          }
        } catch (error) {
          this.logger?.warn?.('[TelegramBotController] Lỗi gửi ảnh preview:', error);
        }
      }
    }

    if (audioPaths.length > 0) {
      const audioCaption = `🔊 <b>${escapeTelegramHtml(reviewTitle)}</b>${
        notification.projectName ? ` — <i>${escapeTelegramHtml(notification.projectName)}</i>` : ''
      }${audioPaths.length > 10 ? `\n(Hiển thị 10/${audioPaths.length} file âm thanh)` : ''}`;
      try {
        const audioRes = await this.telegramAdapter.sendAudioGroup({
          botToken,
          chatId,
          filePaths: audioPaths,
          caption: audioCaption,
        });
        if (audioRes.ok) {
          sentAudioCount = Math.min(10, audioPaths.length);
        } else {
          this.logger?.warn?.('[TelegramBotController] Gửi audio preview thất bại:', audioRes.error);
        }
      } catch (error) {
        this.logger?.warn?.('[TelegramBotController] Lỗi gửi audio preview:', error);
      }
    }

    const { text: serializedData, isJson } = serializeReviewDataForPreview(
      waitingActivity?.metadata?.data,
    );
    let attachedDocument = false;
    let inlinePreviewBlock = '';

    if (serializedData && imageSlots.length === 0 && audioPaths.length === 0) {
      if (serializedData.length <= INLINE_TEXT_MAX_CHARS) {
        inlinePreviewBlock = `\n\n<pre>${escapeTelegramHtml(serializedData)}</pre>`;
      } else {
        const safeName = String(resolvedNodeId || 'review').replace(/[^a-zA-Z0-9_-]+/g, '_');
        const ext = isJson ? 'json' : 'txt';
        const mime = isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8';
        try {
          const docRes = await this.telegramAdapter.sendDocument({
            botToken,
            chatId,
            fileName: `review_${safeName}.${ext}`,
            contentBuffer: Buffer.from(serializedData, 'utf8'),
            mimeType: mime,
            caption: `📄 Toàn bộ nội dung chờ duyệt (${serializedData.length} ký tự)`,
          });
          attachedDocument = Boolean(docRes.ok);
        } catch (error) {
          this.logger?.warn?.('[TelegramBotController] Lỗi đính kèm file preview:', error);
        }

        const excerpt = `${serializedData.slice(0, EXCERPT_CHARS)}...`;
        inlinePreviewBlock = `\n\n<pre>${escapeTelegramHtml(excerpt)}</pre>${
          attachedDocument
            ? '\n<i>📎 Đã đính kèm tệp đầy đủ ở tin nhắn ngay phía trên.</i>'
            : ''
        }`;
      }
    } else {
      const mediaNotes = [];
      if (sentImagesCount > 0) {
        mediaNotes.push(`🖼 Đã gửi kèm ${sentImagesCount} ảnh preview ở phía trên.`);
      }
      if (sentAudioCount > 0) {
        mediaNotes.push(`🔊 Đã gửi kèm ${sentAudioCount} file âm thanh nghe thử ở phía trên.`);
      }
      if (mediaNotes.length > 0) {
        inlinePreviewBlock = `\n<i>${mediaNotes.join('\n')}</i>`;
      }
    }

    const headerLines = [
      `⚠️ <b>${escapeTelegramHtml(notification.title || 'Workflow đang chờ duyệt')}</b>`,
    ];
    if (notification.projectName) {
      headerLines.push(`📁 <i>${escapeTelegramHtml(notification.projectName)}</i>`);
    }
    headerLines.push(`🧩 Bước: <b>${escapeTelegramHtml(reviewTitle)}</b>`);
    if (instructions) {
      headerLines.push(`📝 <i>${escapeTelegramHtml(instructions.slice(0, 400))}</i>`);
    }

    const textHtml = `${headerLines.join('\n')}${inlinePreviewBlock}`.slice(0, 4096);
    const replyMarkup = buildHumanReviewKeyboard(binding.actionToken, {
      chatEligible: caps.chatEligible,
    });

    const delivery = await this.telegramAdapter.send(notification, {
      settings,
      telegramPayload: { textHtml, replyMarkup },
    });

    if (delivery.status === 'sent' && delivery.messageId) {
      this.actionStore.attachMessage(binding.actionToken, {
        messageId: delivery.messageId,
        messageTextHtml: textHtml,
      });
    } else {
      this.actionStore.markResolved(binding.actionToken, {
        status: 'expired',
        resolutionLabel: 'Gửi tin nhắn thất bại',
        resolvedBy: 'system',
      });
      this.actionStore.markReviewTurnsResolvedByBinding(binding.actionToken);
    }

    return delivery;
  }

  async sendInteractiveWorkflowFailed(notification, { botToken: _botToken, chatId, settings }) {
    const instanceId = notification.actionTarget?.instanceId || null;
    if (!instanceId) {
      return null;
    }

    const failureCtx = extractFailureContext(this.durableExecutionStore, instanceId);
    const binding = this.actionStore.create({
      kind: 'workflow_failed',
      instanceId,
      projectId: notification.projectId || null,
      nodeId: failureCtx.nodeId,
      forEachNodeId: failureCtx.forEachNodeId,
      failedIndices: failureCtx.failedIndices,
      chatId,
    });

    const lines = [
      `❌ <b>${escapeTelegramHtml(notification.title || 'Workflow gặp lỗi')}</b>`,
    ];
    if (notification.projectName) {
      lines.push(`📁 <i>${escapeTelegramHtml(notification.projectName)}</i>`);
    }
    if (failureCtx.nodeName) {
      lines.push(`🧩 Bước lỗi: <b>${escapeTelegramHtml(failureCtx.nodeName)}</b>`);
    }
    if (failureCtx.forEachNodeId && failureCtx.failedIndices.length > 0) {
      const displayIndices = failureCtx.failedIndices
        .slice(0, 10)
        .map((idx) => `#${idx + 1}`)
        .join(', ');
      const extra =
        failureCtx.failedIndices.length > 10
          ? ` (+${failureCtx.failedIndices.length - 10})`
          : '';
      const totalLabel = failureCtx.totalItems > 0 ? `/${failureCtx.totalItems}` : '';
      lines.push(
        `🔁 Phần tử lỗi: <b>${escapeTelegramHtml(displayIndices)}${extra}</b> (${failureCtx.failedIndices.length}${totalLabel})`,
      );
    }
    if (notification.message) {
      lines.push(`\n${escapeTelegramHtml(notification.message)}`);
    }

    const textHtml = lines.join('\n').slice(0, 4096);
    const replyMarkup = buildWorkflowFailedKeyboard(binding.actionToken, failureCtx);

    const delivery = await this.telegramAdapter.send(notification, {
      settings,
      telegramPayload: { textHtml, replyMarkup },
    });

    if (delivery.status === 'sent' && delivery.messageId) {
      this.actionStore.attachMessage(binding.actionToken, {
        messageId: delivery.messageId,
        messageTextHtml: textHtml,
      });
    } else {
      this.actionStore.markResolved(binding.actionToken, {
        status: 'expired',
        resolutionLabel: 'Gửi tin nhắn thất bại',
        resolvedBy: 'system',
      });
    }

    return delivery;
  }

  async handleUpdate(update) {
    if (!update || typeof update !== 'object') return;
    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return;
    }
    if (update.message) {
      await this.handleIncomingMessage(update.message);
    }
  }

  isAuthorizedChat(incomingChatId) {
    const creds = this.getActiveCredentials();
    if (!creds.ready) return false;
    return String(incomingChatId || '').trim() === String(creds.chatId).trim();
  }

  async handleCallbackQuery(callbackQuery) {
    const creds = this.getActiveCredentials();
    if (!creds.ready) return;

    const incomingChatId = callbackQuery?.message?.chat?.id;
    if (!this.isAuthorizedChat(incomingChatId)) {
      // Bảo mật: bỏ qua im lặng mọi callback không đến từ đúng Chat ID đã cấu hình.
      return;
    }

    const callbackQueryId = String(callbackQuery.id || '');
    const parsed = parseCallbackData(callbackQuery.data);
    if (!parsed) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Hành động không hợp lệ.',
      });
      return;
    }

    // Menu điều khiển & AI Router callbacks sử dụng uiToken (tgu_...).
    if (parsed.group === 'cmd') {
      await this.commandCenter.handleUiCallback({
        creds,
        callbackQueryId,
        action: parsed.action,
        uiToken: parsed.token,
        message: callbackQuery.message,
      });
      return;
    }

    if (parsed.group === 'ai') {
      await this.aiRouter.handlePlanCallback({
        creds,
        callbackQueryId,
        action: parsed.action,
        uiToken: parsed.token,
        message: callbackQuery.message,
      });
      return;
    }

    // Các nút gắn theo từng lượt phản hồi / từng ảnh sử dụng turnToken (tgt_...).
    if (parsed.group === 'rv' && (parsed.action === 'img' || parsed.action === 'use')) {
      await this.handleReviewTurnCallback({
        creds,
        callbackQueryId,
        action: parsed.action,
        turnToken: parsed.token,
      });
      return;
    }

    const binding = this.actionStore.getByToken(parsed.token);
    if (!binding || binding.chatId !== String(creds.chatId)) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác không tồn tại hoặc đã hết hạn.',
      });
      return;
    }

    if (parsed.group === 'rt' && parsed.action === 'log') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Đang lấy nhật ký lỗi...',
      });
      await this.commandCenter.sendWorkflowLogsToTelegram({
        creds,
        chatId: binding.chatId,
        instanceId: binding.instanceId,
        replyToMessageId: binding.messageId || null,
      });
      return;
    }

    if (binding.status === 'resolved' || binding.status === 'expired') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: binding.resolutionLabel || 'Bước này đã được xử lý trước đó.',
      });
      await this.updateTelegramMessageAsResolved(
        creds.botToken,
        binding,
        binding.resolutionLabel || 'ℹ️ Đã được xử lý trước đó',
      );
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      return;
    }

    // Các nút chuyển trạng thái feedback / chat cho Human Review
    if (parsed.group === 'rv' && parsed.action === 'fb') {
      await this.handleStartRejectWithFeedback(creds, callbackQueryId, binding);
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'fb_can') {
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Đã quay lại các nút duyệt.',
      });
      await this.restoreBindingKeyboard(creds.botToken, binding);
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'chat') {
      await this.handleStartChatSession(creds, callbackQueryId, binding);
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'chat_end') {
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Đã thoát chế độ chat AI.',
      });
      await this.restoreBindingKeyboard(creds.botToken, binding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        textHtml: '↩️ Đã thoát chế độ chat AI. Bạn có thể bấm lại nút trên thẻ chờ duyệt hoặc tin nhắn phản hồi.',
      });
      return;
    }
    if (parsed.group === 'rv' && parsed.action === 'cancel_ai') {
      await this.handleCancelInFlightChat(creds, callbackQueryId, binding);
      return;
    }

    // Các nút thực thi domain action -> claim nguyên tử chống bấm đúp.
    const claim = this.actionStore.claimForProcessing(binding.actionToken, [
      'pending',
      'awaiting_feedback',
      'chatting',
    ]);
    if (!claim.claimed) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác đang được xử lý, vui lòng chờ...',
      });
      return;
    }

    if (parsed.group === 'rv' && parsed.action === 'ok') {
      await this.executeHumanReviewDecision({
        creds,
        callbackQueryId,
        binding: claim.binding,
        decision: 'approve',
        feedback: '',
        submissionId: `tg_cb_${callbackQueryId}`,
      });
      return;
    }

    if (parsed.group === 'rv' && (parsed.action === 'rej' || parsed.action === 'fb_def')) {
      await this.executeHumanReviewDecision({
        creds,
        callbackQueryId,
        binding: claim.binding,
        decision: 'reject',
        feedback: DEFAULT_REJECT_FEEDBACK,
        submissionId: `tg_cb_${callbackQueryId}`,
      });
      return;
    }

    if (parsed.group === 'rt' && parsed.action === 'iter') {
      await this.executeRetryFailedIterations({
        creds,
        callbackQueryId,
        binding: claim.binding,
      });
      return;
    }

    if (parsed.group === 'rt' && parsed.action === 'node') {
      await this.executeRetryNode({
        creds,
        callbackQueryId,
        binding: claim.binding,
      });
      return;
    }

    if (parsed.group === 'wf' && parsed.action === 'stop') {
      await this.executeCancelOrDismiss({
        creds,
        callbackQueryId,
        binding: claim.binding,
      });
      return;
    }

    this.actionStore.resetToPending(binding.actionToken);
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Hành động chưa được hỗ trợ.',
    });
  }

  async handleReviewTurnCallback({ creds, callbackQueryId, action, turnToken }) {
    const turn = this.actionStore.getReviewTurn(turnToken);
    if (!turn || turn.chatId !== String(creds.chatId)) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Phiên bản này không tồn tại hoặc đã hết hạn.',
      });
      return;
    }

    const binding = this.actionStore.getByToken(turn.parentActionToken);
    if (!binding || binding.chatId !== String(creds.chatId)) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác không tồn tại hoặc đã hết hạn.',
      });
      return;
    }

    if (binding.status === 'resolved' || binding.status === 'expired' || turn.status !== 'active') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: binding.resolutionLabel || 'Bước này đã được xử lý trước đó.',
      });
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      return;
    }

    if (action === 'img') {
      await this.activateChatSession(creds, callbackQueryId, binding, {
        chatMode: 'image',
        chatTargetPath: turn.imageRelativePath || null,
        replyToMessageId: turn.messageId || binding.messageId || null,
      });
      return;
    }

    if (action === 'use') {
      const claim = this.actionStore.claimForProcessing(binding.actionToken, [
        'pending',
        'awaiting_feedback',
        'chatting',
      ]);
      if (!claim.claimed) {
        await this.telegramAdapter.answerCallbackQuery({
          botToken: creds.botToken,
          callbackQueryId,
          text: 'Thao tác đang được xử lý, vui lòng chờ...',
        });
        return;
      }

      if (turn.turnType === 'image_revision') {
        try {
          await this.workflowService.selectHumanReviewImage(
            {
              instanceId: binding.instanceId,
              nodeId: binding.nodeId || undefined,
              relativePath: turn.imageRelativePath,
            },
            { actor: 'telegram-bot' },
          );
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          this.actionStore.resetToPending(binding.actionToken);
          await this.restoreBindingKeyboard(creds.botToken, binding);
          await this.telegramAdapter.answerCallbackQuery({
            botToken: creds.botToken,
            callbackQueryId,
            text: errMsg.slice(0, 180),
            showAlert: true,
          });
          return;
        }

        await this.executeHumanReviewDecision({
          creds,
          callbackQueryId,
          binding: claim.binding,
          decision: 'approve',
          feedback: '',
          versionLabel: `bản ảnh lượt #${turn.turnIndex}`,
          submissionId: `tg_cb_${callbackQueryId}`,
        });
        return;
      }

      await this.executeHumanReviewDecision({
        creds,
        callbackQueryId,
        binding: claim.binding,
        decision: 'approve',
        feedback: '',
        editedData: turn.draftText !== null ? turn.draftText : undefined,
        versionLabel: `bản lượt #${turn.turnIndex}`,
        submissionId: `tg_cb_${callbackQueryId}`,
      });
    }
  }

  async handleStartChatSession(creds, callbackQueryId, binding) {
    const { instance, waitingActivity, capabilities } = this.getWaitingContextForBinding(binding);
    if (!instance || instance.status !== 'waiting' || !waitingActivity) {
      const resolvedLabel = `ℹ️ Bước này đã được xử lý trước đó (${formatShortTime()})`;
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: resolvedLabel,
        resolvedBy: 'system',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, resolvedLabel);
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Bước duyệt này đã kết thúc trước đó.',
      });
      return;
    }

    if (!capabilities?.chatEligible) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Bước này là duyệt tay (chưa nối cổng AI), không thể nhắn tiếp.',
        showAlert: true,
      });
      return;
    }

    const chatMode = capabilities.isImageReview ? 'image' : 'text';
    const defaultTargetPath = capabilities.isImageReview
      ? capabilities.imageSlots[capabilities.imageSlots.length - 1]?.relativePath || null
      : null;

    await this.activateChatSession(creds, callbackQueryId, binding, {
      chatMode,
      chatTargetPath: defaultTargetPath,
      replyToMessageId: binding.messageId || null,
    });
  }

  async activateChatSession(
    creds,
    callbackQueryId,
    binding,
    { chatMode = 'text', chatTargetPath = null, replyToMessageId = null } = {},
  ) {
    const { binding: nextBinding, deactivatedBindings } = this.actionStore.setChatting(
      binding.actionToken,
      { chatMode, chatTargetPath },
    );
    if (!nextBinding) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Thao tác đang bận hoặc đã kết thúc.',
      });
      return;
    }

    for (const prev of deactivatedBindings || []) {
      await this.restoreBindingKeyboard(creds.botToken, prev);
    }

    if (binding.messageId) {
      try {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: binding.messageId,
          replyMarkup: buildHumanReviewKeyboard(binding.actionToken, { chatting: true }),
        });
      } catch {
        // Bỏ qua lỗi khi không cập nhật được markup thẻ cũ.
      }
    }

    const isImage = chatMode === 'image';
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: isImage ? 'Hãy nhập prompt chỉnh sửa ảnh bên dưới.' : 'Hãy nhập tin nhắn gửi tới AI.',
    });

    const targetName = chatTargetPath ? path.basename(chatTargetPath) : '';
    const promptTextHtml = isImage
      ? `🖼 <b>Đang bật chế độ chỉnh ảnh AI</b>${
          targetName ? ` (ảnh đang chọn: <code>${escapeTelegramHtml(targetName)}</code>)` : ''
        }.\nNhập yêu cầu chỉnh sửa liên tiếp, hoặc gõ <code>/done</code> để thoát:`
      : '💬 <b>Đang bật chế độ chat tiếp với AI.</b>\nBạn có thể nhắn liên tiếp nhiều câu để chỉnh sửa nội dung, hoặc gõ <code>/done</code> để thoát:';

    const promptRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      textHtml: promptTextHtml,
      replyToMessageId: replyToMessageId || binding.messageId || null,
      replyMarkup: {
        force_reply: true,
        selective: true,
        input_field_placeholder: isImage
          ? 'Nhập yêu cầu chỉnh sửa ảnh cho AI...'
          : 'Nhắn tiếp để AI chỉnh sửa nội dung...',
      },
    });

    if (promptRes.ok && promptRes.result?.message_id) {
      this.actionStore.setChatting(binding.actionToken, {
        chatMode,
        chatTargetPath,
        promptMessageId: promptRes.result.message_id,
      });
    }
  }

  async handleCancelInFlightChat(creds, callbackQueryId, binding) {
    const activeTurn = this.inFlightChatTurns.get(binding.actionToken);
    if (!activeTurn || activeTurn.type !== 'text' || !this.conversationService?.cancelMessage) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Không có lượt gửi AI nào đang chạy.',
      });
      return;
    }

    if (!activeTurn.conversationUid || !activeTurn.projectId) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Chưa xác định được hội thoại để hủy.',
      });
      return;
    }

    activeTurn.cancelled = true;
    const cancelRes = this.conversationService.cancelMessage(activeTurn.projectId, {
      conversationUid: activeTurn.conversationUid,
    });
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: cancelRes?.cancelled ? 'Đang hủy lượt gửi AI...' : 'Lượt gửi đã hoàn tất trước đó.',
    });
  }

  async handleStartRejectWithFeedback(creds, callbackQueryId, binding) {
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Hãy nhập góp ý vào ô trả lời bên dưới.',
    });

    if (binding.messageId) {
      await this.telegramAdapter.editMessageReplyMarkup({
        botToken: creds.botToken,
        chatId: binding.chatId,
        messageId: binding.messageId,
        replyMarkup: buildHumanReviewKeyboard(binding.actionToken, { awaitingFeedback: true }),
      });
    }

    const promptRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      textHtml:
        '✏️ <b>Nhập góp ý / lý do từ chối</b> bằng cách trả lời tin nhắn này (hoặc gõ <code>/cancel</code> để hủy):',
      replyToMessageId: binding.messageId || null,
      replyMarkup: {
        force_reply: true,
        selective: true,
        input_field_placeholder: 'Nhập yêu cầu chỉnh sửa cho AI...',
      },
    });

    this.actionStore.setAwaitingFeedback(binding.actionToken, {
      promptMessageId: promptRes.ok ? (promptRes.result?.message_id ?? null) : null,
    });
  }

  async handleIncomingMessage(message) {
    const creds = this.getActiveCredentials();
    if (!creds.ready) return;

    const incomingChatId = message?.chat?.id;
    if (!this.isAuthorizedChat(incomingChatId)) {
      return;
    }

    this.recordNonTimelineMessageId(incomingChatId, message?.message_id);

    const rawText = String(message?.text || '').trim();
    const replyToId = message?.reply_to_message?.message_id ?? null;

    // 1. Ưu tiên xử lý luồng nhập góp ý từ chối (`awaiting_feedback`) nếu đang kích hoạt.
    const feedbackBinding =
      (replyToId !== null
        ? this.actionStore.findAwaitingByPrompt(creds.chatId, replyToId)
        : null) || this.actionStore.findLatestAwaitingByChat(creds.chatId);

    if (feedbackBinding) {
      if (!rawText) return;
      if (rawText.toLowerCase() === '/cancel') {
        this.actionStore.resetToPending(feedbackBinding.actionToken);
        await this.restoreBindingKeyboard(creds.botToken, feedbackBinding);
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: feedbackBinding.chatId,
          textHtml: '↩️ Đã hủy nhập góp ý. Bạn có thể bấm lại nút trên tin nhắn chờ duyệt.',
        });
        return;
      }

      const claim = this.actionStore.claimForProcessing(feedbackBinding.actionToken, [
        'awaiting_feedback',
      ]);
      if (!claim.claimed) return;

      await this.executeHumanReviewDecision({
        creds,
        callbackQueryId: null,
        binding: claim.binding,
        decision: 'reject',
        feedback: rawText,
        submissionId: `tg_msg_${message.message_id || Date.now()}`,
        replyMessageId: message.message_id || null,
      });
      return;
    }

    // 1.5 Xử lý các lệnh menu / điều khiển toàn cục (/menu, /status, /projects, /run, /files, /chat, /screen, /dnd, /voice, /model)
    if (rawText.startsWith('/')) {
      const lowerCmd = rawText.split(/\s+/)[0].split('@')[0].toLowerCase();
      if (lowerCmd === '/ai') {
        const aiText = rawText.slice(3).trim();
        this.actionStore.clearChatInputMode(creds.chatId);
        if (!aiText) {
          await this.telegramAdapter.sendMessage({
            botToken: creds.botToken,
            chatId: creds.chatId,
            replyToMessageId: message.message_id || null,
            textHtml: '🤖 Hãy nhập yêu cầu sau lệnh <code>/ai</code>, vd: <code>/ai kiểm tra gateway và liệt kê file audio</code>.',
          });
          return;
        }
        await this.aiRouter.handleNaturalLanguageRequest({ creds, message, userText: aiText });
        return;
      }
      if (lowerCmd !== '/done' && lowerCmd !== '/cancel' && lowerCmd !== '/save') {
        const handledCmd = await this.commandCenter.handleSlashCommand({ creds, message, rawText });
        if (handledCmd) return;
      }
    }

    // 2. Xử lý luồng chat liên tục (`chatting`) khi người dùng đã bấm '💬 Nhắn tiếp AI' / '🖼 Chỉnh ảnh này'.
    const chatBinding =
      (replyToId !== null
        ? this.actionStore.findChattingByMessage(creds.chatId, replyToId)
        : null) || this.actionStore.findLatestChattingByChat(creds.chatId);

    if (!chatBinding) {
      // 3. Xử lý các wizard nhập liệu /save / project_chat ở Command Center
      const handledSession = await this.commandCenter.handleSessionInputMessage({
        creds,
        message,
        rawText,
      });
      if (handledSession) return;

      // 4. Ở trạng thái rảnh (idle): định tuyến câu chữ tự nhiên sang AI Router (nếu bật & có Gateway/Runner)
      const session = this.actionStore.getChatSession(creds.chatId);
      if (rawText && session?.aiRouterEnabled !== false && (this.webGatewayService || this.aiRouterRunner)) {
        await this.aiRouter.handleNaturalLanguageRequest({ creds, message, userText: rawText });
      }
      return;
    }

    if (!rawText) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml:
          'ℹ️ Hiện bot chỉ hỗ trợ tin nhắn văn bản (chữ) để trao đổi với AI. Gõ <code>/done</code> để thoát chế độ chat.',
      });
      return;
    }

    const lowerCmd = rawText.toLowerCase();
    if (lowerCmd === '/done' || lowerCmd === '/cancel') {
      this.actionStore.resetToPending(chatBinding.actionToken);
      await this.restoreBindingKeyboard(creds.botToken, chatBinding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml: '↩️ Đã thoát chế độ chat AI. Bạn có thể bấm lại nút trên thẻ chờ duyệt hoặc tin nhắn phản hồi.',
      });
      return;
    }

    if (this.inFlightChatTurns.has(chatBinding.actionToken)) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml: '⏳ AI đang xử lý lượt trước, vui lòng đợi phản hồi xong hoặc bấm Hủy.',
      });
      return;
    }

    const { instance, waitingActivity, projectDirectory, capabilities } =
      this.getWaitingContextForBinding(chatBinding);
    if (!instance || instance.status !== 'waiting' || !waitingActivity) {
      const resolvedLabel = `ℹ️ Bước này đã được xử lý trước đó (${formatShortTime()})`;
      this.actionStore.markResolved(chatBinding.actionToken, {
        resolutionLabel: resolvedLabel,
        resolvedBy: 'system',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, chatBinding, resolvedLabel);
      await this.cleanupReviewTurnsMarkup(creds.botToken, chatBinding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: chatBinding.chatId,
        replyToMessageId: message.message_id || null,
        textHtml: 'ℹ️ Bước duyệt này đã kết thúc trước đó nên phiên chat AI đã được đóng.',
      });
      return;
    }

    if (chatBinding.chatMode === 'image') {
      await this.executeImageRefineTurn({
        creds,
        binding: chatBinding,
        prompt: rawText,
        replyToMessageId: message.message_id || null,
        projectDirectory,
      });
      return;
    }

    await this.executeTextChatTurn({
      creds,
      binding: chatBinding,
      instance,
      waitingActivity,
      capabilities,
      prompt: rawText,
      replyToMessageId: message.message_id || null,
    });
  }

  async executeTextChatTurn({
    creds,
    binding,
    instance,
    waitingActivity,
    capabilities,
    prompt,
    replyToMessageId,
  }) {
    const meta = capabilities?.meta || waitingActivity?.metadata || {};
    const projectId = binding.projectId || instance?.projectId || null;
    const gatewayConversationKey = meta.conversationKey || null;
    let conversationUid = meta.conversationUid || null;

    if (!this.conversationService || !projectId || (!conversationUid && !gatewayConversationKey)) {
      this.actionStore.resetToPending(binding.actionToken);
      await this.restoreBindingKeyboard(creds.botToken, binding);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId,
        textHtml: '⚠️ Bước này chưa sẵn sàng cho hội thoại AI (thiếu ConversationService hoặc conversationKey).',
      });
      return;
    }

    if (!conversationUid && gatewayConversationKey && this.conversationService.getRowByGatewayKey) {
      const existingRow = this.conversationService.getRowByGatewayKey(
        projectId,
        String(gatewayConversationKey),
      );
      conversationUid = existingRow?.conversation_uid || null;
    }

    const placeholderRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      replyToMessageId,
      textHtml: '⏳ <i>Đang gửi yêu cầu tới AI...</i>',
      replyMarkup: conversationUid
        ? {
            inline_keyboard: [
              [{ text: '⏹ Hủy lượt này', callback_data: `rv:cancel_ai:${binding.actionToken}` }],
            ],
          }
        : null,
    });
    const placeholderMsgId = placeholderRes.ok ? (placeholderRes.result?.message_id ?? null) : null;

    const flightState = {
      type: 'text',
      projectId,
      conversationUid,
      cancelled: false,
    };
    this.inFlightChatTurns.set(binding.actionToken, flightState);
    const stopTyping = this.startChatActionHeartbeat(creds.botToken, binding.chatId, 'typing');

    try {
      const result = await this.conversationService.sendMessage(projectId, {
        conversationUid,
        gatewayConversationKey: conversationUid ? null : gatewayConversationKey,
        prompt,
        sourceType: 'human-review-chat',
        instanceId: binding.instanceId,
        nodeId: binding.nodeId || waitingActivity.activityId || null,
        actor: 'telegram-bot',
        origin: 'telegram',
      });

      const replyText = String(result?.assistantMessage?.content || '').trim();
      const resolvedUid = result?.conversation?.conversationUid || conversationUid;
      const assistantMsgId = result?.assistantMessage?.messageId || null;

      const latestBinding = this.actionStore.getByToken(binding.actionToken);
      if (!latestBinding || latestBinding.status === 'resolved' || latestBinding.status === 'expired') {
        if (placeholderMsgId) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: 'ℹ️ Bước duyệt đã hoàn tất trước khi phản hồi AI trả về.',
            replyMarkup: { inline_keyboard: [] },
          });
        }
        return;
      }

      const turnIndex = this.actionStore.getNextTurnIndex(binding.actionToken);
      const turn = this.actionStore.createReviewTurn({
        parentActionToken: binding.actionToken,
        turnType: 'text_reply',
        turnIndex,
        chatId: binding.chatId,
        conversationUid: resolvedUid,
        assistantMessageId: assistantMsgId,
        draftText: replyText,
      });

      const turnKeyboard = buildTextReplyKeyboard(turn.turnToken, binding.actionToken, turnIndex);
      const escapedReply = escapeTelegramHtml(replyText || '(AI trả về nội dung trống)');

      if (replyText.length <= INLINE_TEXT_MAX_CHARS && escapedReply.length <= 3500) {
        const finalHtml =
          `✨ <b>AI phản hồi (Lượt #${turnIndex})</b>\n\n` +
          `<pre>${escapedReply}</pre>\n\n` +
          `<i>Bạn có thể nhắn tiếp để chỉnh sửa, gõ /done để thoát hoặc bấm nút bên dưới để chốt bản này.</i>`;

        if (placeholderMsgId) {
          const editRes = await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: finalHtml.slice(0, 4096),
            replyMarkup: turnKeyboard,
          });
          if (editRes.ok) {
            this.actionStore.attachTurnMessage(turn.turnToken, placeholderMsgId);
            return;
          }
        }

        const sentRes = await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId,
          textHtml: finalHtml.slice(0, 4096),
          replyMarkup: turnKeyboard,
        });
        if (sentRes.ok && sentRes.result?.message_id) {
          this.actionStore.attachTurnMessage(turn.turnToken, sentRes.result.message_id);
        }
        return;
      }

      // Phản hồi dài > 2500 ký tự -> gửi file .txt đầy đủ + trích đoạn kèm nút Duyệt bản này.
      if (placeholderMsgId) {
        const delRes = await this.telegramAdapter.deleteMessage?.({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
        });
        if (!delRes?.ok) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: `✨ Đã nhận phản hồi AI <b>Lượt #${turnIndex}</b> (${replyText.length} ký tự) ở bên dưới.`,
            replyMarkup: { inline_keyboard: [] },
          });
        }
      }

      const safeNode = String(binding.nodeId || 'review').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const docRes = await this.telegramAdapter.sendDocument({
        botToken: creds.botToken,
        chatId: binding.chatId,
        fileName: `ai_${safeNode}_turn_${turnIndex}.txt`,
        contentBuffer: Buffer.from(replyText, 'utf8'),
        mimeType: 'text/plain; charset=utf-8',
        caption: `📄 Phản hồi AI Lượt #${turnIndex} (${replyText.length} ký tự)`,
      });

      const excerpt = `${replyText.slice(0, EXCERPT_CHARS)}...`;
      const excerptHtml =
        `✨ <b>AI phản hồi (Lượt #${turnIndex})</b>\n\n` +
        `<pre>${escapeTelegramHtml(excerpt)}</pre>\n` +
        `${docRes.ok ? '<i>📎 Đã đính kèm tệp đầy đủ ở tin nhắn ngay phía trên.</i>\n' : ''}` +
        `<i>Nhắn tiếp để chỉnh sửa, gõ /done để thoát hoặc bấm nút bên dưới để chốt trọn vẹn bản này.</i>`;

      const excerptRes = await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        textHtml: excerptHtml.slice(0, 4096),
        replyMarkup: turnKeyboard,
      });
      if (excerptRes.ok && excerptRes.result?.message_id) {
        this.actionStore.attachTurnMessage(turn.turnToken, excerptRes.result.message_id);
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const errCode = error?.code || '';
      let noticeHtml;
      if (errCode === 'CONVERSATION_EXPIRED' || errMsg.includes('CONVERSATION_EXPIRED') || errMsg.includes('hết hạn')) {
        noticeHtml =
          '⌛ <b>Phiên hội thoại trên Gateway đã hết hạn.</b>\nVui lòng mở ứng dụng <b>Daily Podcast Studio trên Desktop</b> để khôi phục ngữ cảnh rồi tiếp tục.';
      } else if (errCode === 'CONVERSATION_BUSY' || errCode === 'CONVERSATION_LOCKED_BY_WORKFLOW') {
        noticeHtml = `⏳ ${escapeTelegramHtml(errMsg)}`;
      } else if (flightState.cancelled || errMsg.includes('GATEWAY_ABORTED') || errMsg.includes('đã bị hủy')) {
        noticeHtml = '⏹ Đã hủy lượt gửi AI này. Bạn vẫn có thể nhắn câu mới hoặc gõ <code>/done</code> để thoát.';
      } else {
        noticeHtml = `⚠️ Không thể gửi tin nhắn tới AI: ${escapeTelegramHtml(errMsg)}`;
      }

      if (placeholderMsgId) {
        await this.telegramAdapter.editMessageText({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
          textHtml: noticeHtml,
          replyMarkup: { inline_keyboard: [] },
        });
      } else {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId,
          textHtml: noticeHtml,
        });
      }
    } finally {
      stopTyping();
      this.inFlightChatTurns.delete(binding.actionToken);
    }
  }

  async executeImageRefineTurn({
    creds,
    binding,
    prompt,
    replyToMessageId,
    projectDirectory,
  }) {
    const placeholderRes = await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId: binding.chatId,
      replyToMessageId,
      textHtml: '⏳ <i>Đang tạo lại ảnh với AI...</i>',
    });
    const placeholderMsgId = placeholderRes.ok ? (placeholderRes.result?.message_id ?? null) : null;

    this.inFlightChatTurns.set(binding.actionToken, {
      type: 'image',
      cancelled: false,
    });
    const stopUploadAction = this.startChatActionHeartbeat(
      creds.botToken,
      binding.chatId,
      'upload_photo',
    );

    try {
      const updatedState = await this.workflowService.refineHumanReviewImage(
        {
          instanceId: binding.instanceId,
          nodeId: binding.nodeId || undefined,
          prompt,
          targetRelativePath: binding.chatTargetPath || '',
        },
        { actor: 'telegram-bot' },
      );

      const waitingList =
        updatedState?.waitingTasks ||
        this.durableExecutionStore?.listWaitingActivities(binding.instanceId) ||
        [];
      const waitingTask =
        (binding.nodeId
          ? waitingList.find((w) => w.activityId === binding.nodeId)
          : waitingList[0]) || null;

      const revisions = Array.isArray(waitingTask?.metadata?.imageRevisions)
        ? waitingTask.metadata.imageRevisions
        : [];
      const latestRev = revisions[revisions.length - 1] || null;
      const resolvedProjDir =
        projectDirectory ||
        this.durableExecutionStore?.getWorkflowInstance(binding.instanceId)?.projectContext
          ?.projectDirectory ||
        null;
      const newRelPath = latestRev?.asset?.relativePath || '';
      const absPath = resolveExistingMediaPath(
        latestRev?.asset,
        resolvedProjDir,
        IMAGE_EXTENSIONS,
      );

      if (!newRelPath || !absPath) {
        throw new Error('Không tìm thấy tệp ảnh mới sau khi chỉnh sửa.');
      }

      const latestBinding = this.actionStore.getByToken(binding.actionToken);
      if (!latestBinding || latestBinding.status === 'resolved' || latestBinding.status === 'expired') {
        if (placeholderMsgId) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: 'ℹ️ Bước duyệt đã hoàn tất trước khi tạo xong ảnh.',
            replyMarkup: { inline_keyboard: [] },
          });
        }
        return;
      }

      this.actionStore.updateChatTargetPath(binding.actionToken, newRelPath);
      const turnIndex = this.actionStore.getNextTurnIndex(binding.actionToken);
      const turn = this.actionStore.createReviewTurn({
        parentActionToken: binding.actionToken,
        turnType: 'image_revision',
        turnIndex,
        chatId: binding.chatId,
        draftText: prompt,
        imageRelativePath: newRelPath,
      });

      const caption =
        `🖼 <b>Ảnh mới (Lượt #${turnIndex})</b>\n` +
        `📝 <i>${escapeTelegramHtml(prompt.slice(0, 300))}</i>\n` +
        `<i>Nhắn tiếp để chỉnh sửa, gõ /done để thoát hoặc bấm nút bên dưới để chốt ảnh này.</i>`;

      const photoRes = await this.telegramAdapter.sendPhoto({
        botToken: creds.botToken,
        chatId: binding.chatId,
        filePath: absPath,
        caption,
        replyToMessageId,
        replyMarkup: buildImageRevisionKeyboard(turn.turnToken, binding.actionToken, turnIndex),
      });

      if (photoRes.ok && photoRes.result?.message_id) {
        this.actionStore.attachTurnMessage(turn.turnToken, photoRes.result.message_id);
      }

      if (placeholderMsgId) {
        const delRes = await this.telegramAdapter.deleteMessage?.({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
        });
        if (!delRes?.ok) {
          await this.telegramAdapter.editMessageText({
            botToken: creds.botToken,
            chatId: binding.chatId,
            messageId: placeholderMsgId,
            textHtml: `🖼 Đã tạo xong ảnh <b>Lượt #${turnIndex}</b> bên dưới.`,
          });
        }
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const errorHtml = `⚠️ Không thể chỉnh sửa ảnh: ${escapeTelegramHtml(errMsg)}`;
      if (placeholderMsgId) {
        await this.telegramAdapter.editMessageText({
          botToken: creds.botToken,
          chatId: binding.chatId,
          messageId: placeholderMsgId,
          textHtml: errorHtml,
        });
      } else {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId,
          textHtml: errorHtml,
        });
      }
    } finally {
      stopUploadAction();
      this.inFlightChatTurns.delete(binding.actionToken);
    }
  }

  async executeHumanReviewDecision({
    creds,
    callbackQueryId,
    binding,
    decision,
    feedback,
    editedData = undefined,
    versionLabel = null,
    submissionId,
    replyMessageId = null,
  }) {
    const isApprove = decision === 'approve';
    if (callbackQueryId) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: isApprove ? 'Đang phê duyệt workflow...' : 'Đang gửi yêu cầu từ chối...',
      });
    }

    try {
      const existingTurns = this.actionStore.listReviewTurnsByBinding(binding.actionToken);
      const hasGeneratedTurns = existingTurns.some(
        (t) => t.turnType === 'text_reply' || t.turnType === 'image_revision',
      );

      await this.workflowService.completeUserTask(
        {
          instanceId: binding.instanceId,
          nodeId: binding.nodeId || undefined,
          decision,
          feedback: isApprove ? '' : (feedback || DEFAULT_REJECT_FEEDBACK),
          editedData: isApprove && editedData !== undefined ? editedData : undefined,
          submissionId,
        },
        { actor: 'telegram-bot' },
      );

      const shortFeedback =
        !isApprove && feedback && feedback !== DEFAULT_REJECT_FEEDBACK
          ? `: "${feedback.slice(0, 120)}${feedback.length > 120 ? '...' : ''}"`
          : '';
      let approveSuffix = '';
      if (versionLabel) {
        approveSuffix = ` (${versionLabel})`;
      } else if (hasGeneratedTurns) {
        approveSuffix = ' (bản gốc)';
      }

      const statusLine = isApprove
        ? `✅ Đã phê duyệt${approveSuffix} qua Telegram lúc ${formatShortTime()}`
        : `❌ Đã từ chối qua Telegram lúc ${formatShortTime()}${shortFeedback}`;

      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: statusLine,
        resolvedBy: 'telegram-bot',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);
      await this.cleanupReviewTurnsMarkup(creds.botToken, binding);

      if (replyMessageId) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId: binding.chatId,
          replyToMessageId: replyMessageId,
          textHtml: `✅ Đã gửi góp ý và chạy tiếp nhánh từ chối cho workflow.`,
        });
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const isAlreadyDone =
        errMsg.includes('không phải waiting') ||
        errMsg.includes('Không tìm thấy bước đang chờ duyệt') ||
        errMsg.includes('Không tìm thấy workflow instance');

      if (isAlreadyDone) {
        const resolvedLabel = `ℹ️ Bước này đã được xử lý trước đó (${formatShortTime()})`;
        this.actionStore.markResolved(binding.actionToken, {
          resolutionLabel: resolvedLabel,
          resolvedBy: 'system',
        });
        await this.updateTelegramMessageAsResolved(creds.botToken, binding, resolvedLabel);
        await this.cleanupReviewTurnsMarkup(creds.botToken, binding);
      } else {
        this.actionStore.resetToPending(binding.actionToken);
        await this.restoreBindingKeyboard(creds.botToken, binding);
      }

      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: replyMessageId || binding.messageId || null,
        textHtml: `⚠️ Không thể xử lý yêu cầu: ${escapeTelegramHtml(errMsg)}`,
      });
    }
  }

  async executeRetryFailedIterations({ creds, callbackQueryId, binding }) {
    const indices = Array.isArray(binding.failedIndices) ? binding.failedIndices : [];
    if (!binding.forEachNodeId || indices.length === 0) {
      await this.executeRetryNode({ creds, callbackQueryId, binding });
      return;
    }

    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: `Đang chạy lại ${indices.length} phần tử lỗi...`,
    });

    const inProgressLabel = `🔄 Đang chạy lại ${indices.length} phần tử lỗi qua Telegram lúc ${formatShortTime()}...`;
    await this.updateTelegramMessageAsResolved(creds.botToken, binding, inProgressLabel);

    this.retryingBatchInstances.add(binding.instanceId);
    const retried = [];
    let failedStopError = null;

    try {
      for (const itemIndex of indices) {
        try {
          await this.workflowService.retryIteration(
            {
              instanceId: binding.instanceId,
              forEachNodeId: binding.forEachNodeId,
              itemIndex,
              awaitCompletion: true,
            },
            { actor: 'telegram-bot' },
          );
          retried.push(itemIndex);
        } catch (iterError) {
          failedStopError = {
            itemIndex,
            message: iterError instanceof Error ? iterError.message : String(iterError),
          };
          break;
        }
      }
    } finally {
      this.retryingBatchInstances.delete(binding.instanceId);
    }

    const doneLabel = failedStopError
      ? `⚠️ Đã thử lại ${retried.length}/${indices.length} phần tử; dừng ở #${failedStopError.itemIndex + 1}`
      : `🔄 Đã chạy lại ${retried.length}/${indices.length} phần tử lỗi qua Telegram lúc ${formatShortTime()}`;

    this.actionStore.markResolved(binding.actionToken, {
      resolutionLabel: doneLabel,
      resolvedBy: 'telegram-bot',
    });
    await this.updateTelegramMessageAsResolved(creds.botToken, binding, doneLabel);

    if (failedStopError) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: binding.messageId || null,
        textHtml: `❌ Thử lại phần tử <b>#${failedStopError.itemIndex + 1}</b> gặp lỗi: ${escapeTelegramHtml(failedStopError.message)}`,
      });
    }
  }

  async executeRetryNode({ creds, callbackQueryId, binding }) {
    if (!binding.nodeId) {
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: '⚠️ Không xác định được bước lỗi để chạy lại.',
        resolvedBy: 'system',
      });
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Không xác định được bước lỗi để chạy lại.',
        showAlert: true,
      });
      return;
    }

    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Đang chạy lại bước lỗi...',
    });

    try {
      await this.workflowService.retryNode(
        {
          instanceId: binding.instanceId,
          nodeId: binding.nodeId,
        },
        { actor: 'telegram-bot' },
      );

      const statusLine = `🔄 Đã kích hoạt chạy lại qua Telegram lúc ${formatShortTime()}`;
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: statusLine,
        resolvedBy: 'telegram-bot',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: binding.messageId || null,
        textHtml: `⚠️ Không thể chạy lại bước lỗi: ${escapeTelegramHtml(errMsg)}`,
      });
    }
  }

  async executeCancelOrDismiss({ creds, callbackQueryId, binding }) {
    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
      text: 'Đang hủy / đóng yêu cầu...',
    });

    try {
      const instance = this.durableExecutionStore?.getWorkflowInstance(binding.instanceId);
      if (
        instance &&
        (instance.status === 'running' ||
          instance.status === 'waiting' ||
          instance.status === 'created')
      ) {
        await this.workflowService.cancelWorkflow(binding.instanceId);
      }

      const statusLine = `⏹ Đã hủy / bỏ qua qua Telegram lúc ${formatShortTime()}`;
      if (binding.kind === 'run_timeline') {
        this.actionStore.resetToPending(binding.actionToken);
        const flushed = await this.flushWorkflowTimeline(binding.instanceId);
        const latestInst = this.durableExecutionStore?.getWorkflowInstance?.(binding.instanceId);
        const alreadyTerminal =
          latestInst?.status === 'completed' ||
          latestInst?.status === 'failed' ||
          latestInst?.status === 'cancelled';
        if (!alreadyTerminal || !flushed) {
          this.actionStore.markResolved(binding.actionToken, {
            resolutionLabel: statusLine,
            resolvedBy: 'telegram-bot',
          });
          await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);
        }
        return;
      }
      this.actionStore.markResolved(binding.actionToken, {
        resolutionLabel: statusLine,
        resolvedBy: 'telegram-bot',
      });
      await this.updateTelegramMessageAsResolved(creds.botToken, binding, statusLine);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.actionStore.resetToPending(binding.actionToken);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId: binding.chatId,
        replyToMessageId: binding.messageId || null,
        textHtml: `⚠️ Không thể hủy workflow: ${escapeTelegramHtml(errMsg)}`,
      });
    }
  }
}

module.exports = {
  TelegramBotController,
  buildHumanReviewKeyboard,
  buildTextReplyKeyboard,
  buildImageRevisionKeyboard,
  buildWorkflowFailedKeyboard,
  buildRunTimelineKeyboard,
  buildRunTimelineTelegramCard,
  buildTimelineStepSummary,
  collectAudioPathsFromWaitingActivity,
  collectImagePathsFromWaitingActivity,
  collectImageSlotsFromWaitingActivity,
  extractReviewCapabilities,
  extractFailureContext,
  parseCallbackData,
  serializeReviewDataForPreview,
  INLINE_TEXT_MAX_CHARS,
  EXCERPT_CHARS,
  MAX_SINGLE_PHOTO_BUTTONS,
  DEFAULT_REJECT_FEEDBACK,
};
