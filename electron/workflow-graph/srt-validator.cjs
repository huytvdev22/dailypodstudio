'use strict';

const TIME_LINE_REGEX = /^(\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2},\d{3})$/;
const INTEGER_ID_REGEX = /^\d+$/;

function normalizeSrtText(rawText) {
  if (typeof rawText !== 'string') return '';
  return rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function timeToMs(timeString) {
  if (typeof timeString !== 'string') return -1;
  const parts = timeString.trim().split(',');
  if (parts.length !== 2) return -1;
  const hms = parts[0].split(':');
  if (hms.length !== 3) return -1;

  const h = Number.parseInt(hms[0], 10);
  const m = Number.parseInt(hms[1], 10);
  const s = Number.parseInt(hms[2], 10);
  const ms = Number.parseInt(parts[1], 10);

  if (
    !Number.isInteger(h) ||
    !Number.isInteger(m) ||
    !Number.isInteger(s) ||
    !Number.isInteger(ms) ||
    m < 0 ||
    m > 59 ||
    s < 0 ||
    s > 59 ||
    ms < 0 ||
    ms > 999
  ) {
    return -1;
  }

  return (h * 3600 + m * 60 + s) * 1000 + ms;
}

/**
 * Tách chuỗi SRT thành các block giữ nguyên số dòng bắt đầu (1-based) theo văn bản chuẩn hoá.
 * Hỗ trợ dòng trống có chứa khoảng trắng dư (vd "   \n") để không làm gãy parse.
 */
function parseSrtBlocks(rawText) {
  const normalized = normalizeSrtText(rawText);
  if (!normalized.trim()) {
    return { normalized, blocks: [] };
  }

  const lines = normalized.split('\n');
  const blocks = [];
  let buffer = [];
  let blockStartLine = 1;

  const flushBuffer = () => {
    if (buffer.length === 0) return;
    // Bỏ trailing whitespace từng dòng nhưng giữ nguyên nội dung dòng
    const trimmedLines = buffer.map((line) => line.trimEnd());
    blocks.push({
      startLine: blockStartLine,
      lines: trimmedLines,
      rawBlock: trimmedLines.join('\n'),
    });
    buffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') {
      flushBuffer();
      continue;
    }
    if (buffer.length === 0) {
      blockStartLine = i + 1;
    }
    buffer.push(line);
  }
  flushBuffer();

  return { normalized, blocks };
}

function buildRefBlocksMap(refText) {
  const map = new Map();
  const { blocks } = parseSrtBlocks(refText);
  for (const block of blocks) {
    if (block.lines.length < 2) continue;
    const id = block.lines[0].trim();
    if (!INTEGER_ID_REGEX.test(id)) continue;
    if (map.has(id)) continue;
    map.set(id, {
      id,
      fullText: block.rawBlock,
      timeLine: block.lines[1].trim(),
      textLines: block.lines.slice(2).join('\n'),
    });
  }
  return map;
}

function validateSrt(rawText, options = {}) {
  const { refSrt = '', checkIntegrity = true } = options || {};
  const srtText = typeof rawText === 'string' ? rawText : '';
  const refText = typeof refSrt === 'string' ? refSrt : '';
  const hasRefSrt = Boolean(refText.trim());
  const refBlocksMap = hasRefSrt ? buildRefBlocksMap(refText) : new Map();

  const { blocks } = parseSrtBlocks(srtText);
  const errors = [];

  if (blocks.length === 0) {
    errors.push({
      startLine: 1,
      blockIndex: 1,
      blockId: null,
      type: 'format',
      message: 'Nội dung SRT đang trống hoặc không có block hợp lệ.',
      content: '',
      currentTimeLine: '',
      canAutofix: false,
      refData: null,
    });

    return {
      isValid: false,
      errorCount: errors.length,
      fixableCount: 0,
      blockCount: 0,
      refBlockCount: refBlocksMap.size,
      hasRefSrt,
      errors,
    };
  }

  let lastEndTime = -1;
  const seenIds = new Set();

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const lines = block.lines;
    const rawId = (lines[0] || '').trim();
    const isIdNumeric = INTEGER_ID_REGEX.test(rawId);
    const validBlockId = isIdNumeric ? rawId : null;

    if (lines.length < 3) {
      errors.push({
        startLine: block.startLine,
        blockIndex: validBlockId || i + 1,
        blockId: validBlockId,
        type: 'format',
        message: 'Block thiếu thông tin (id, thời gian hoặc text).',
        content: block.rawBlock,
        currentTimeLine: lines[1] ? lines[1].trim() : '',
        canAutofix: false,
        refData: validBlockId && refBlocksMap.has(validBlockId) ? refBlocksMap.get(validBlockId) : null,
      });
      continue;
    }

    if (!isIdNumeric) {
      errors.push({
        startLine: block.startLine,
        blockIndex: i + 1,
        blockId: null,
        type: 'format',
        message: `ID không hợp lệ: "${rawId}"`,
        content: block.rawBlock,
        currentTimeLine: lines[1].trim(),
        canAutofix: false,
        refData: null,
      });
    } else if (checkIntegrity) {
      if (seenIds.has(rawId)) {
        errors.push({
          startLine: block.startLine,
          blockIndex: rawId,
          blockId: rawId,
          type: 'duplicate_id',
          message: `Trùng lặp ID block #${rawId}.`,
          content: block.rawBlock,
          currentTimeLine: lines[1].trim(),
          canAutofix: false,
          refData: refBlocksMap.has(rawId) ? refBlocksMap.get(rawId) : null,
        });
      }
      seenIds.add(rawId);

      if (hasRefSrt && !refBlocksMap.has(rawId)) {
        errors.push({
          startLine: block.startLine,
          blockIndex: rawId,
          blockId: rawId,
          type: 'extra_block',
          message: `Block #${rawId} bị thừa, không tồn tại trong SRT gốc.`,
          content: block.rawBlock,
          currentTimeLine: lines[1].trim(),
          canAutofix: false,
          refData: null,
        });
      }
    }

    const timeLine = lines[1].trim();
    const refDataForFix =
      hasRefSrt && validBlockId && refBlocksMap.has(validBlockId)
        ? refBlocksMap.get(validBlockId)
        : null;

    if (refDataForFix && refDataForFix.timeLine !== timeLine) {
      errors.push({
        startLine: block.startLine,
        blockIndex: validBlockId,
        blockId: validBlockId,
        type: 'diff',
        message: 'Thời gian bị sai lệch so với file gốc',
        content: block.rawBlock,
        currentTimeLine: timeLine,
        canAutofix: true,
        refData: refDataForFix,
      });
    }

    const timeMatch = timeLine.match(TIME_LINE_REGEX);
    if (!timeMatch) {
      errors.push({
        startLine: block.startLine,
        blockIndex: validBlockId || rawId || i + 1,
        blockId: validBlockId,
        type: 'format',
        message: 'Sai định dạng thời gian. Cần định dạng HH:MM:SS,mmm --> HH:MM:SS,mmm',
        content: block.rawBlock,
        currentTimeLine: timeLine,
        canAutofix: Boolean(refDataForFix),
        refData: refDataForFix,
      });
      continue;
    }

    const startMs = timeToMs(timeMatch[1]);
    const endMs = timeToMs(timeMatch[2]);

    if (startMs < 0 || endMs < 0) {
      errors.push({
        startLine: block.startLine,
        blockIndex: validBlockId || rawId || i + 1,
        blockId: validBlockId,
        type: 'format',
        message: 'Giá trị giờ/phút/giây trong timestamp không hợp lệ.',
        content: block.rawBlock,
        currentTimeLine: timeLine,
        canAutofix: Boolean(refDataForFix),
        refData: refDataForFix,
      });
      continue;
    }

    if (startMs >= endMs) {
      errors.push({
        startLine: block.startLine,
        blockIndex: validBlockId || rawId || i + 1,
        blockId: validBlockId,
        type: 'logic',
        message: 'Thời gian bắt đầu lớn hơn hoặc bằng thời gian kết thúc',
        content: block.rawBlock,
        currentTimeLine: timeLine,
        canAutofix: Boolean(refDataForFix),
        refData: refDataForFix,
      });
    }

    if (lastEndTime !== -1 && startMs < lastEndTime) {
      errors.push({
        startLine: block.startLine,
        blockIndex: validBlockId || rawId || i + 1,
        blockId: validBlockId,
        type: 'overlap',
        message: 'Thời gian bắt đầu nhỏ hơn thời gian kết thúc của block trước',
        content: block.rawBlock,
        currentTimeLine: timeLine,
        canAutofix: Boolean(refDataForFix),
        refData: refDataForFix,
      });
    }

    lastEndTime = endMs;
  }

  if (checkIntegrity && hasRefSrt && refBlocksMap.size > 0) {
    for (const [refId, refData] of refBlocksMap.entries()) {
      if (!seenIds.has(refId)) {
        errors.push({
          startLine: null,
          blockIndex: refId,
          blockId: refId,
          type: 'missing_block',
          message: `Thiếu block #${refId} so với SRT gốc.`,
          content: '',
          currentTimeLine: '',
          canAutofix: false,
          refData,
        });
      }
    }
  }

  const fixableCount = errors.filter((err) => err.canAutofix).length;

  return {
    isValid: errors.length === 0,
    errorCount: errors.length,
    fixableCount,
    blockCount: blocks.length,
    refBlockCount: refBlocksMap.size,
    hasRefSrt,
    errors,
  };
}

function applySrtRefFix(rawText, refText, options = {}) {
  const { blockId = null } = options || {};
  const targetId = blockId !== null && blockId !== undefined ? String(blockId).trim() : null;
  const refBlocksMap = buildRefBlocksMap(refText || '');
  const { blocks } = parseSrtBlocks(rawText || '');

  if (refBlocksMap.size === 0 || blocks.length === 0) {
    return {
      fixedSrt: normalizeSrtText(rawText || '').trim(),
      fixedCount: 0,
      fixedBlockIds: [],
    };
  }

  let fixedCount = 0;
  const fixedBlockIds = [];
  const nextBlocks = [];

  for (const block of blocks) {
    const lines = [...block.lines];
    if (lines.length >= 2) {
      const id = lines[0].trim();
      const shouldInspect = targetId === null || id === targetId;
      if (shouldInspect && INTEGER_ID_REGEX.test(id) && refBlocksMap.has(id)) {
        const refTimeLine = refBlocksMap.get(id).timeLine;
        if (lines[1].trim() !== refTimeLine) {
          lines[1] = refTimeLine;
          fixedCount += 1;
          fixedBlockIds.push(id);
        }
      }
    }
    nextBlocks.push(lines.join('\n'));
  }

  return {
    fixedSrt: nextBlocks.join('\n\n'),
    fixedCount,
    fixedBlockIds,
  };
}

module.exports = {
  normalizeSrtText,
  timeToMs,
  parseSrtBlocks,
  buildRefBlocksMap,
  validateSrt,
  applySrtRefFix,
};
