'use strict';

/**
 * Tiện ích parse/so sánh SemVer và đọc file checksums.txt của GitHub Release.
 */

function parseSemver(rawVersion) {
  const cleaned = String(rawVersion || '').trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(cleaned);
  if (!match) return null;

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
    normalized: `${match[1]}.${match[2]}.${match[3]}${match[4] ? `-${match[4]}` : ''}`,
  };
}

function comparePrereleaseIdentifiers(aParts, bParts) {
  if (aParts.length === 0 && bParts.length === 0) return 0;
  if (aParts.length === 0) return 1;
  if (bParts.length === 0) return -1;

  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    const a = aParts[i];
    const b = bParts[i];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;

    const aNum = /^\d+$/.test(a);
    const bNum = /^\d+$/.test(b);
    if (aNum && bNum) {
      return Number(a) > Number(b) ? 1 : -1;
    }
    if (aNum) return -1;
    if (bNum) return 1;
    return a > b ? 1 : -1;
  }
  return 0;
}

function compareSemver(aRaw, bRaw) {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) {
    throw new Error(`SemVer không hợp lệ: "${aRaw}" vs "${bRaw}"`);
  }

  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  return comparePrereleaseIdentifiers(a.prerelease, b.prerelease);
}

function isNewerVersion(candidateRaw, currentRaw) {
  const a = parseSemver(candidateRaw);
  const b = parseSemver(currentRaw);
  if (!a || !b) return false;
  return compareSemver(candidateRaw, currentRaw) > 0;
}

function parseChecksumsTxt(content) {
  const map = new Map();
  const lines = String(content || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(trimmed);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const fileName = match[2].trim();
    if (fileName) {
      map.set(fileName, hash);
    }
  }
  return map;
}

module.exports = {
  parseSemver,
  compareSemver,
  isNewerVersion,
  parseChecksumsTxt,
};
