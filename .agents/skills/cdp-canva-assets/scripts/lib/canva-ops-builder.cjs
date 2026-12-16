'use strict';

const fs = require('fs');

// Canonical Mandarin Pinyin syllable inventory (diacritics stripped, v = ü)
const PINYIN_SYLLABLES = new Set([
  'a', 'o', 'e', 'er', 'ai', 'ei', 'ao', 'ou', 'an', 'en', 'ang', 'eng',
  'yi', 'ya', 'yo', 'ye', 'yai', 'yao', 'you', 'yan', 'yin', 'yang', 'ying', 'yong',
  'wu', 'wa', 'wo', 'wai', 'wei', 'wan', 'wen', 'wang', 'weng',
  'yu', 'yue', 'yuan', 'yun',
  'ba', 'bo', 'bai', 'bei', 'bao', 'ban', 'ben', 'bang', 'beng', 'bi', 'bie', 'biao', 'bian', 'bin', 'bing', 'bu',
  'pa', 'po', 'pai', 'pei', 'pao', 'pou', 'pan', 'pen', 'pang', 'peng', 'pi', 'pie', 'piao', 'pian', 'pin', 'ping', 'pu',
  'ma', 'mo', 'me', 'mai', 'mei', 'mao', 'mou', 'man', 'men', 'mang', 'meng', 'mi', 'mie', 'miao', 'miu', 'mian', 'min', 'ming', 'mu',
  'fa', 'fo', 'fei', 'fou', 'fan', 'fen', 'fang', 'feng', 'fu', 'fiao',
  'da', 'de', 'dai', 'dei', 'dao', 'dou', 'dan', 'den', 'dang', 'deng', 'di', 'dia', 'die', 'diao', 'diu', 'dian', 'ding', 'dong', 'du', 'duo', 'dui', 'duan', 'dun',
  'ta', 'te', 'tai', 'tei', 'tao', 'tou', 'tan', 'tang', 'teng', 'ti', 'tie', 'tiao', 'tian', 'ting', 'tong', 'tu', 'tuo', 'tui', 'tuan', 'tun',
  'na', 'ne', 'nai', 'nei', 'nao', 'nou', 'nan', 'nen', 'nang', 'neng', 'ni', 'nia', 'nie', 'niao', 'niu', 'nian', 'nin', 'niang', 'ning', 'nong', 'nu', 'nuo', 'nuan', 'nun', 'nv', 'nve', 'nue',
  'la', 'le', 'lo', 'lai', 'lei', 'lao', 'lou', 'lan', 'lang', 'leng', 'li', 'lia', 'lie', 'liao', 'liu', 'lian', 'lin', 'liang', 'ling', 'long', 'lu', 'luo', 'luan', 'lun', 'lv', 'lve', 'lue',
  'ga', 'ge', 'gai', 'gei', 'gao', 'gou', 'gan', 'gen', 'gang', 'geng', 'gong', 'gu', 'gua', 'guo', 'guai', 'gui', 'guan', 'gun', 'guang',
  'ka', 'ke', 'kai', 'kei', 'kao', 'kou', 'kan', 'ken', 'kang', 'keng', 'kong', 'ku', 'kua', 'kuo', 'kuai', 'kui', 'kuan', 'kun', 'kuang',
  'ha', 'he', 'hai', 'hei', 'hao', 'hou', 'han', 'hen', 'hang', 'heng', 'hong', 'hu', 'hua', 'huo', 'huai', 'hui', 'huan', 'hun', 'huang',
  'ji', 'jia', 'jie', 'jiao', 'jiu', 'jian', 'jin', 'jiang', 'jing', 'jiong', 'ju', 'jue', 'juan', 'jun',
  'qi', 'qia', 'qie', 'qiao', 'qiu', 'qian', 'qin', 'qiang', 'qing', 'qiong', 'qu', 'que', 'quan', 'qun',
  'xi', 'xia', 'xie', 'xiao', 'xiu', 'xian', 'xin', 'xiang', 'xing', 'xiong', 'xu', 'xue', 'xuan', 'xun',
  'zha', 'zhe', 'zhi', 'zhai', 'zhei', 'zhao', 'zhou', 'zhan', 'zhen', 'zhang', 'zheng', 'zhong', 'zhu', 'zhua', 'zhuo', 'zhuai', 'zhui', 'zhuan', 'zhun', 'zhuang',
  'cha', 'che', 'chi', 'chai', 'chao', 'chou', 'chan', 'chen', 'chang', 'cheng', 'chong', 'chu', 'chua', 'chuo', 'chuai', 'chui', 'chuan', 'chun', 'chuang',
  'sha', 'she', 'shi', 'shai', 'shei', 'shao', 'shou', 'shan', 'shen', 'shang', 'sheng', 'shu', 'shua', 'shuo', 'shuai', 'shui', 'shuan', 'shun', 'shuang',
  're', 'ri', 'rao', 'rou', 'ran', 'ren', 'rang', 'reng', 'rong', 'ru', 'rua', 'ruo', 'rui', 'ruan', 'run',
  'za', 'ze', 'zi', 'zai', 'zei', 'zao', 'zou', 'zan', 'zen', 'zang', 'zeng', 'zong', 'zu', 'zuo', 'zui', 'zuan', 'zun',
  'ca', 'ce', 'ci', 'cai', 'cei', 'cao', 'cou', 'can', 'cen', 'cang', 'ceng', 'cong', 'cu', 'cuo', 'cui', 'cuan', 'cun',
  'sa', 'se', 'si', 'sai', 'sao', 'sou', 'san', 'sen', 'sang', 'seng', 'song', 'su', 'suo', 'sui', 'suan', 'sun',
]);

function stripToneToAscii(str) {
  const nfd = String(str || '').normalize('NFD');
  let out = '';
  for (const ch of nfd) {
    if (ch === '\u0308') {
      // Diaeresis on 'u' becomes 'v' (e.g. nǚ -> nv, lǜ -> lv)
      if (out.endsWith('u') || out.endsWith('U')) {
        out = out.slice(0, -1) + (out.endsWith('U') ? 'V' : 'v');
      }
      continue;
    }
    if (/[\u0300-\u036f]/.test(ch)) continue;
    out += ch;
  }
  return out.replace(/ü/g, 'v').replace(/Ü/g, 'V').toLowerCase();
}

function segmentChunkDP(origChunk, expectedSubCount) {
  const chars = Array.from(origChunk);
  const plainChars = chars.map((ch) => stripToneToAscii(ch));
  const plain = plainChars.join('');
  const n = plain.length;

  // Map each plain char back to original accented Unicode slice
  // Because stripToneToAscii maps 1 Unicode letter (incl. NFD base) to 1 char here
  const memo = new Map();

  function solve(pos) {
    if (pos === n) return [[]];
    if (memo.has(pos)) return memo.get(pos);
    const paths = [];
    const maxLen = Math.min(6, n - pos);
    for (let len = maxLen; len >= 1; len--) {
      const sub = plain.slice(pos, pos + len);
      if (PINYIN_SYLLABLES.has(sub)) {
        const rest = solve(pos + len);
        for (const r of rest) {
          paths.push([chars.slice(pos, pos + len).join(''), ...r]);
        }
      }
    }
    memo.set(pos, paths);
    return paths;
  }

  const all = solve(0);
  if (all.length === 0) return [origChunk];

  if (expectedSubCount != null) {
    const exact = all.find((p) => p.length === expectedSubCount);
    if (exact) return exact;
  }
  // Prefer fewest syllables (greedy longest-match bias)
  all.sort((a, b) => a.length - b.length);
  return all[0];
}

/**
 * Split a Mandarin Pinyin phrase (with joined syllables like "dōngtiān bié yìngchēng"
 * or apostrophes like "xī'ān shì") into an array of single-character syllables.
 */
function splitPinyinSyllables(pinyinStr, expectedCount) {
  const cleaned = String(pinyinStr || '')
    .trim()
    .replace(/[，。！？、,.!?]/g, ' ')
    .replace(/['’]/g, ' ');
  if (!cleaned) return [];
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);

  const tokens = [];
  for (const tok of rawTokens) {
    // Pass 1: greedy/DP segmentation per whitespace chunk
    tokens.push(...segmentChunkDP(tok, null));
  }

  // If count matches or no expectation given, return directly
  if (expectedCount == null || tokens.length === expectedCount) {
    return tokens;
  }

  // Fallback: if exact total count didn't match, try distributing per chunk
  const perChunk = rawTokens.map((t) => segmentChunkDP(t, null));
  const flat = perChunk.flat();
  if (flat.length === expectedCount) return flat;

  // Handle "r" erhua suffix attached when trailing 'er' might or might not be separate
  return flat;
}

/**
 * Split English title into 2 balanced uppercase lines for cdp-thumbnail top-left header.
 */
function splitEnglishTwoLines(text) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!clean) return ['', ''];
  const words = clean.split(' ');
  if (words.length <= 1) return [clean, ''];
  if (words.length === 2) return [words[0], words[1]];

  const totalLen = clean.length;
  let bestIdx = 1;
  let bestScore = Infinity;

  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(' ');
    const l2 = words.slice(i).join(' ');
    // Slightly prefer line 2 (larger orange-brown display text) having <= 16 chars
    const diff = Math.abs(l1.length - l2.length);
    const line2Penalty = l2.length > 16 ? (l2.length - 16) * 3 : 0;
    const line1Penalty = l1.length > 20 ? (l1.length - 20) * 2 : 0;
    const score = diff + line2Penalty + line1Penalty;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  // Ensure neither side overflows absurdly when totalLen > 0
  if (totalLen > 0) {
    return [words.slice(0, bestIdx).join(' '), words.slice(bestIdx).join(' ')];
  }
  return [clean, ''];
}

/**
 * Normalize HSK level badge label and select brush fill hex color.
 */
function resolveHskBadge(levelBadge) {
  const raw = String(levelBadge || 'HSK 1-3').trim();
  const hskMatch = raw.match(/HSK\s*\d+(?:\s*[-–—~]\s*\d+)?/i);
  const text = hskMatch ? hskMatch[0].replace(/\s+/g, ' ').replace(/\s*[-–—~]\s*/, '-').toUpperCase() : raw.split('·')[0].trim().toUpperCase();

  const isBeginner = /HSK\s*[12](?:\b|[-–—~])/i.test(text) || /beginner/i.test(raw);
  const color = isBeginner ? '#DD4F33' : '#00B65E';
  return { text, color };
}

/**
 * Select matching Canva template design ID and page number based on Hanzi character count.
 */
function selectTemplatePages(hanziCount) {
  const n = Number(hanziCount) || 5;
  if (n <= 4) {
    return {
      bgDesignId: 'DAG2Dvq9-dE',
      bgPage: 135,
      thumbDesignId: 'DAG2DunDaRE',
      thumbPage: 145,
      templateSlots: 4,
    };
  }
  return {
    bgDesignId: 'DAG2Dvq9-dE',
    bgPage: 137,
    thumbDesignId: 'DAG2DunDaRE',
    thumbPage: 147,
    templateSlots: 5,
  };
}

function isHanziText(str) {
  return /[\u4e00-\u9fff]/.test(String(str || ''));
}

function getElementText(el) {
  if (!Array.isArray(el.textRegions)) return '';
  return el.textRegions.map((r) => r.characters || '').join('');
}

function getFontSize(el) {
  return el.textRegions?.[0]?.formatting?.fontSize || 0;
}

/**
 * Dynamically locate Hanzi + per-character Pinyin group elements without hardcoding locator_ids.
 */
function locateHanziPinyinGroup(elements) {
  for (const el of elements) {
    if (el.type !== 'group' || !Array.isArray(el.children)) continue;
    const hanziEl = el.children.find((c) => c.type === 'text' && isHanziText(getElementText(c)) && getFontSize(c) >= 60);
    if (!hanziEl) continue;

    const pinyinEls = el.children
      .filter((c) => c.type === 'text' && c.locator_id !== hanziEl.locator_id)
      .sort((a, b) => a.left - b.left);

    return { group: el, hanziEl, pinyinEls };
  }
  return null;
}

function buildHanziPinyinOps(elements, hanzi, pinyinList) {
  const warnings = [];
  const found = locateHanziPinyinGroup(elements);
  if (!found) {
    throw new Error('Could not locate Hanzi/Pinyin group on page');
  }

  const ops = [
    { type: 'replace_text', locator_id: found.hanziEl.locator_id, text: hanzi },
  ];

  const slots = found.pinyinEls;
  const count = Math.min(slots.length, pinyinList.length);
  for (let i = 0; i < count; i++) {
    ops.push({ type: 'replace_text', locator_id: slots[i].locator_id, text: pinyinList[i] });
  }
  if (pinyinList.length < slots.length) {
    for (let i = pinyinList.length; i < slots.length; i++) {
      ops.push({ type: 'delete_element', locator_id: slots[i].locator_id });
    }
    warnings.push(`Deleted ${slots.length - pinyinList.length} unused Pinyin box(es) because hanzi length (${pinyinList.length}) < template slots (${slots.length}).`);
  } else if (pinyinList.length > slots.length) {
    warnings.push(`Template has ${slots.length} Pinyin slots, but ${pinyinList.length} syllables were provided; trailing syllables could not fit.`);
  }

  return { found, ops, warnings };
}

/**
 * Build edit-design operations for cdp-background draft dynamically from read-design content.
 */
function buildBackgroundOperations(designContent, payload) {
  const page = designContent?.pages?.[0];
  if (!page || !Array.isArray(page.elements)) {
    throw new Error('Invalid designContent: missing pages[0].elements');
  }
  const elements = page.elements;
  const ops = [];
  const warnings = [];

  if (payload.title) {
    ops.push({ type: 'update_title', title: payload.title });
  }

  // Landscape background rect (~1920x1023)
  const bgRect = elements.find((el) => el.type === 'rect' && el.fill?.isMediaReplaceable && el.width >= 1500 && el.height >= 800);
  if (!bgRect) throw new Error('Could not locate background landscape rect on cdp-background page');
  if (payload.bgAssetId) {
    ops.push({
      type: 'update_fill',
      locator_id: bgRect.locator_id,
      asset_type: 'image',
      asset_id: payload.bgAssetId,
      alt_text: 'Episode landscape background',
    });
  }

  // Center hosts foreground rect (~565x315, top < 450).
  // Some template pages (e.g. page 137) contain a smaller stray media rect on the right;
  // prefer candidates with height >= 200 in the center band and pick the largest area.
  const hostCandidates = elements.filter((el) =>
    el.type === 'rect' &&
    el.fill?.isMediaReplaceable &&
    el.width >= 300 && el.width <= 1000 &&
    el.height >= 200 &&
    el.top < 450 &&
    el.locator_id !== bgRect.locator_id
  );
  hostCandidates.sort((a, b) => {
    const aCenter = a.left >= 400 && a.left <= 1100 ? 1 : 0;
    const bCenter = b.left >= 400 && b.left <= 1100 ? 1 : 0;
    if (aCenter !== bCenter) return bCenter - aCenter;
    return (b.width * b.height) - (a.width * a.height);
  });
  const hostsRect = hostCandidates[0];
  if (!hostsRect) throw new Error('Could not locate center hosts rect on cdp-background page');
  if (payload.hostsAssetId) {
    ops.push({
      type: 'update_fill',
      locator_id: hostsRect.locator_id,
      asset_type: 'image',
      asset_id: payload.hostsAssetId,
      alt_text: 'Two podcast hosts transparent cutout',
    });
  }

  // Hanzi + Pinyin group
  const hp = buildHanziPinyinOps(elements, payload.hanzi, payload.pinyinList);
  ops.push(...hp.ops);
  warnings.push(...hp.warnings);

  // Bottom-left English title
  const footerEnEl = elements.find((el) =>
    el.type === 'text' &&
    el.top > 950 &&
    el.left < 500 &&
    !/chinese\s*daily/i.test(getElementText(el))
  );
  if (!footerEnEl) throw new Error('Could not locate bottom-left English title on cdp-background page');
  if (payload.footerEn) {
    ops.push({
      type: 'replace_text',
      locator_id: footerEnEl.locator_id,
      text: String(payload.footerEn).toUpperCase(),
    });
  }

  return {
    matched: {
      pageId: page.id,
      bgRect: bgRect.locator_id,
      hostsRect: hostsRect.locator_id,
      hanziEl: hp.found.hanziEl.locator_id,
      pinyinEls: hp.found.pinyinEls.map((e) => e.locator_id),
      footerEnEl: footerEnEl.locator_id,
    },
    operations: ops,
    warnings,
  };
}

/**
 * Build edit-design operations for cdp-thumbnail draft dynamically from read-design content.
 */
function buildThumbnailOperations(designContent, payload) {
  const page = designContent?.pages?.[0];
  if (!page || !Array.isArray(page.elements)) {
    throw new Error('Invalid designContent: missing pages[0].elements');
  }
  const elements = page.elements;
  const ops = [];
  const warnings = [];

  if (payload.title) {
    ops.push({ type: 'update_title', title: payload.title });
  }

  // Find full-bleed background rects (z-order lower = base, z-order higher = cutout foreground)
  const fullRects = elements
    .map((el, index) => ({ el, index }))
    .filter(({ el }) => el.type === 'rect' && el.fill?.isMediaReplaceable && el.width >= 1200 && el.height >= 680);

  // Exclude the left teal gradient overlay (placed at left < -100)
  const sceneRects = fullRects.filter(({ el }) => el.left >= -50);
  if (sceneRects.length === 0) throw new Error('Could not locate thumbnail image layer(s)');

  const baseRect = sceneRects[0].el;
  const fgRect = sceneRects.length >= 2 ? sceneRects[sceneRects.length - 1].el : null;

  if (payload.thumbBaseAssetId) {
    ops.push({
      type: 'update_fill',
      locator_id: baseRect.locator_id,
      asset_type: 'image',
      asset_id: payload.thumbBaseAssetId,
      alt_text: 'Thumbnail scene base image',
    });
  }
  if (fgRect && (payload.thumbFgAssetId || payload.thumbBaseAssetId)) {
    ops.push({
      type: 'update_fill',
      locator_id: fgRect.locator_id,
      asset_type: 'image',
      asset_id: payload.thumbFgAssetId || payload.thumbBaseAssetId,
      alt_text: 'Thumbnail hosts transparent foreground cutout',
    });
  }

  // Top-left 2 English lines (top < 250, left < 300)
  const enLines = elements
    .filter((el) => el.type === 'text' && el.top < 250 && el.left < 300)
    .sort((a, b) => a.top - b.top);
  if (enLines.length < 2) throw new Error('Could not locate top-left 2 English title lines on thumbnail');

  const en1 = String(payload.enLine1 || '').toUpperCase();
  const en2 = String(payload.enLine2 || '').toUpperCase();
  if (en1) {
    ops.push({ type: 'replace_text', locator_id: enLines[0].locator_id, text: en1 });
    if (en1.length > 18) {
      const scaled = Math.max(44, Math.round(62 * (16 / en1.length)));
      ops.push({ type: 'format_text', locator_id: enLines[0].locator_id, formatting: { font_size: scaled } });
    }
  }
  if (en2) {
    ops.push({ type: 'replace_text', locator_id: enLines[1].locator_id, text: en2 });
    if (en2.length > 14) {
      const scaled = Math.max(48, Math.round(75 * (14 / en2.length)));
      ops.push({ type: 'format_text', locator_id: enLines[1].locator_id, formatting: { font_size: scaled } });
    }
  }

  // Hanzi + Pinyin group
  const hp = buildHanziPinyinOps(elements, payload.hanzi, payload.pinyinList);
  ops.push(...hp.ops);
  warnings.push(...hp.warnings);

  // HSK badge group
  const hskGroup = elements.find((el) =>
    el.type === 'group' &&
    Array.isArray(el.children) &&
    el.children.some((c) => c.type === 'text' && /^HSK/i.test(getElementText(c)))
  );
  if (!hskGroup) throw new Error('Could not locate HSK badge group on thumbnail');

  const hskTextEl = hskGroup.children.find((c) => c.type === 'text' && /^HSK/i.test(getElementText(c)));
  const hskBrushEl = hskGroup.children.find((c) => c.type === 'rect' && c.fill?.media?.recoloring);
  if (hskTextEl && payload.hskText) {
    ops.push({ type: 'replace_text', locator_id: hskTextEl.locator_id, text: payload.hskText });
  }
  if (hskBrushEl && payload.hskColor) {
    ops.push({ type: 'recolor_element', locator_id: hskBrushEl.locator_id, color: payload.hskColor });
  }

  return {
    matched: {
      pageId: page.id,
      baseRect: baseRect.locator_id,
      fgRect: fgRect ? fgRect.locator_id : null,
      enLine1El: enLines[0].locator_id,
      enLine2El: enLines[1].locator_id,
      hanziEl: hp.found.hanziEl.locator_id,
      pinyinEls: hp.found.pinyinEls.map((e) => e.locator_id),
      hskTextEl: hskTextEl ? hskTextEl.locator_id : null,
      hskBrushEl: hskBrushEl ? hskBrushEl.locator_id : null,
    },
    operations: ops,
    warnings,
  };
}

function readJsonFirstDocument(filePath) {
  const s = fs.readFileSync(filePath, 'utf8');
  const idx = s.indexOf('\n[Resource offloaded');
  return JSON.parse(idx >= 0 ? s.slice(0, idx) : s);
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

if (require.main === module) {
  const args = parseCliArgs(process.argv.slice(2));
  const kind = args.kind;
  const readJsonPath = args['read-json'];
  const manifestPath = args.manifest;
  const assetsPath = args.assets;

  if (!kind || !readJsonPath || !manifestPath) {
    console.error('Usage: node canva-ops-builder.cjs --kind <background|thumbnail> --read-json <readDesign.json> --manifest <episode-manifest.json> [--assets <uploaded-assets.json>] [--out <ops.json>]');
    process.exit(1);
  }

  const readDoc = readJsonFirstDocument(readJsonPath);
  const designContent = readDoc.design_content || readDoc.bgDraft?.design_content || readDoc.thumbDraft?.design_content || readDoc;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const assets = assetsPath ? JSON.parse(fs.readFileSync(assetsPath, 'utf8')) : {};

  let result;
  if (kind === 'background') {
    result = buildBackgroundOperations(designContent, {
      title: manifest.titles.background,
      bgAssetId: assets.bgBase?.mediaId || assets.bg_v6?.mediaId || null,
      hostsAssetId: assets.hostsFg?.mediaId || assets.hosts_nobg?.mediaId || null,
      hanzi: manifest.text.hanzi,
      pinyinList: manifest.text.pinyinList,
      footerEn: manifest.text.footerEn,
    });
  } else if (kind === 'thumbnail') {
    result = buildThumbnailOperations(designContent, {
      title: manifest.titles.thumbnail,
      thumbBaseAssetId: assets.thumbBase?.mediaId || assets.thumb_v7?.mediaId || null,
      thumbFgAssetId: assets.thumbFg?.mediaId || null,
      enLine1: manifest.text.enLine1,
      enLine2: manifest.text.enLine2,
      hanzi: manifest.text.hanzi,
      pinyinList: manifest.text.pinyinList,
      hskText: manifest.text.hskText,
      hskColor: manifest.text.hskColor,
    });
  } else {
    throw new Error(`Unsupported --kind "${kind}". Use background or thumbnail.`);
  }

  const output = {
    transaction_id: readDoc.transaction?.transaction_id || null,
    page_index: 1,
    is_editable: designContent?.pages?.[0]?.isEditable ?? true,
    is_responsive: false,
    ...result,
  };

  const jsonStr = JSON.stringify(output, null, 2);
  if (args.out) fs.writeFileSync(args.out, jsonStr, 'utf8');
  console.log(jsonStr);
}

module.exports = {
  PINYIN_SYLLABLES,
  stripToneToAscii,
  splitPinyinSyllables,
  splitEnglishTwoLines,
  resolveHskBadge,
  selectTemplatePages,
  buildBackgroundOperations,
  buildThumbnailOperations,
  readJsonFirstDocument,
};
