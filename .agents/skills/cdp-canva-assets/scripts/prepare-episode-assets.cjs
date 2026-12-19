'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { removeWhiteBackgroundFile } = require('./lib/png-bg-remove.cjs');
const { removeForegroundBgVision } = require('./lib/vision-bg-remove.cjs');
const {
  splitPinyinSyllables,
  splitEnglishTwoLines,
  resolveHskBadge,
  selectTemplatePages,
} = require('./lib/canva-ops-builder.cjs');

const CDP_EPISODES_FOLDER_ID = 'FAHdBT3cUeA';

function parseArgs(argv) {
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

function isPngFile(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(8);
    fs.readSync(fd, buf, 0, 8, 0);
    return buf.toString('hex') === '89504e470d0a1a0a';
  } finally {
    fs.closeSync(fd);
  }
}

function ensurePngInput(inputPath, tempDir, label) {
  if (isPngFile(inputPath)) return inputPath;
  const converted = path.join(tempDir, `${label}_converted.png`);
  execFileSync('/usr/bin/sips', ['-s', 'format', 'png', inputPath, '--out', converted], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return converted;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const episodeDir = args['episode-dir'];
  const thumbImg = args['thumb-img'];
  const bgImg = args['bg-img'];
  const hostsImg = args['hosts-img'];

  if (!episodeDir || !thumbImg || !bgImg || !hostsImg) {
    console.error(
      'Usage: node prepare-episode-assets.cjs --episode-dir <dir> --thumb-img <path> --bg-img <path> --hosts-img <path> [--title-json <path>] [--out-dir <dir>] [--episode-name <name>] [--hanzi <str>] [--pinyin <str>] [--en-line1 <str>] [--en-line2 <str>] [--footer-en <str>] [--hsk <str>] [--hsk-color <hex>] [--skip-bg-remove]'
    );
    process.exit(1);
  }

  for (const [flag, p] of [['--thumb-img', thumbImg], ['--bg-img', bgImg], ['--hosts-img', hostsImg]]) {
    if (!fs.existsSync(p)) {
      throw new Error(`Input file not found for ${flag}: ${p}`);
    }
  }

  const titleJsonPath = args['title-json'] || path.join(episodeDir, 'title_desc.json');
  const titleData = fs.existsSync(titleJsonPath)
    ? JSON.parse(fs.readFileSync(titleJsonPath, 'utf8'))
    : {};
  let thumbMeta = titleData.thumbnail_text || {};

  // Fallback: read ==thumbnail== JSON block & HSK badge from Tiêu đề_blog_json title.txt
  let fallbackHsk = '';
  let fallbackEpisodeTitleEn = '';
  const titleTxtPath = path.join(episodeDir, 'Tiêu đề_blog_json title.txt');
  if (fs.existsSync(titleTxtPath)) {
    const rawTxt = fs.readFileSync(titleTxtPath, 'utf8');
    const firstLine = rawTxt.split(/\r?\n/)[0] || '';
    const hskMatch = firstLine.match(/HSK\s*\d+(?:\s*[-–]\s*\d+\+?)?/i);
    if (hskMatch) fallbackHsk = hskMatch[0];
    fallbackEpisodeTitleEn = firstLine.split('|')[0].trim();
    if (!thumbMeta.line1_zh) {
      const markerIdx = rawTxt.indexOf('==thumbnail==');
      if (markerIdx >= 0) {
        const jsonMatch = rawTxt.slice(markerIdx).match(/\{[\s\S]*?\}/);
        if (jsonMatch) {
          try {
            thumbMeta = JSON.parse(jsonMatch[0]);
          } catch (_) {}
        }
      }
    }
  }

  const outDir = path.resolve(args['out-dir'] || path.join(episodeDir, '.canva-work'));
  fs.mkdirSync(outDir, { recursive: true });

  const episodeName = args['episode-name'] || path.basename(path.resolve(episodeDir));
  const hanzi = String(args.hanzi || thumbMeta.line1_zh || '').trim();
  if (!hanzi) {
    throw new Error('Missing Hanzi title (provide --hanzi or thumbnail_text.line1_zh in title_desc.json)');
  }

  const hanziChars = Array.from(hanzi);
  const rawPinyin = String(args.pinyin || thumbMeta.line3_pinyin || '').trim();
  const pinyinList = splitPinyinSyllables(rawPinyin, hanziChars.length);

  const thumbEnSource = String(thumbMeta.line2_en || fallbackEpisodeTitleEn || '').trim().toUpperCase();
  const footerEn = String(args['footer-en'] || fallbackEpisodeTitleEn || thumbMeta.line2_en || '').trim();
  const autoTwoLines = splitEnglishTwoLines(thumbEnSource);
  const enLine1 = String(args['en-line1'] || autoTwoLines[0]).trim().toUpperCase();
  const enLine2 = String(args['en-line2'] || autoTwoLines[1]).trim().toUpperCase();

  const hskResolved = resolveHskBadge(args.hsk || titleData.level_badge || fallbackHsk || 'HSK 1-3');
  const hskText = hskResolved.text;
  const hskColor = args['hsk-color'] || hskResolved.color;
  const template = selectTemplatePages(hanziChars.length);

  let thumbFgOut = path.resolve(thumbImg);
  let thumbFgStats = null;
  if (!args['skip-bg-remove']) {
    thumbFgOut = path.join(outDir, 'thumb_fg_nobg.png');
    thumbFgStats = removeForegroundBgVision(thumbImg, thumbFgOut);
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    episodeDir: path.resolve(episodeDir),
    episodeName,
    outDir,
    targetFolderId: args['folder-id'] || CDP_EPISODES_FOLDER_ID,
    titles: {
      episode: episodeName,
      background: `${episodeName} - background`,
      thumbnail: `${episodeName} - thumbnail`,
    },
    pages: {
      thumbnail: 1,
      background: 2,
    },
    template,
    text: {
      hanzi,
      hanziCount: hanziChars.length,
      rawPinyin,
      pinyinList,
      pinyinMatchExact: pinyinList.length === hanziChars.length,
      enLine1,
      enLine2,
      footerEn,
      hskText,
      hskColor,
    },
    images: {
      thumbBase: path.resolve(thumbImg),
      thumbFg: thumbFgOut,
      bgBase: path.resolve(bgImg),
      hostsFg: path.resolve(hostsImg),
    },
    bgRemoval: {
      skipped: Boolean(args['skip-bg-remove']),
      hosts: null,
      thumbFg: thumbFgStats,
    },
  };

  const manifestPath = path.join(outDir, 'episode-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(JSON.stringify({ manifestPath, ...manifest }, null, 2));
}

main();
