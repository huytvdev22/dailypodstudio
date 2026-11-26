export interface DisplayImageItem {
  relativePath: string;
  fileName: string;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  version: number | null;
  mode: string | null;
  model: string | null;
  aspectRatio: string | null;
  revisedPrompt: string | null;
  conversationId: string | null;
  conversationUrl: string | null;
}

export interface DisplayAudioItem {
  relativePath: string;
  fileName: string;
  durationSec: number | null;
  sizeBytes: number | null;
  sizeFormatted: string | null;
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
const AUDIO_EXT_REGEX = /\.(wav|mp3|m4a|ogg|flac|aac)$/i;

/**
 * Tạo URL an toàn cho ảnh trong dự án qua giao thức `podcast-project://media/...`.
 */
export function buildProjectMediaUrl(
  relativePath: string,
  cacheBuster?: string | number | null,
): string {
  const base = `podcast-project://media/${encodeURIComponent(relativePath)}`;
  if (cacheBuster === undefined || cacheBuster === null || cacheBuster === '') {
    return base;
  }
  return `${base}?v=${encodeURIComponent(String(cacheBuster))}`;
}

export function extractSingleImageItem(raw: unknown): DisplayImageItem | null {
  if (typeof raw === 'string') {
    const relPath = raw.trim();
    if (!relPath || !IMAGE_EXT_REGEX.test(relPath)) return null;
    return {
      relativePath: relPath,
      fileName: relPath.split('/').pop() || relPath,
      width: null,
      height: null,
      sizeBytes: null,
      version: null,
      mode: null,
      model: null,
      aspectRatio: null,
      revisedPrompt: null,
      conversationId: null,
      conversationUrl: null,
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const candidate =
    obj.image && typeof obj.image === 'object' && !Array.isArray(obj.image)
      ? (obj.image as Record<string, unknown>)
      : obj.asset && typeof obj.asset === 'object' && !Array.isArray(obj.asset)
        ? (obj.asset as Record<string, unknown>)
        : obj;

  const relPath =
    typeof candidate.relativePath === 'string'
      ? candidate.relativePath.trim()
      : '';
  if (!relPath) return null;

  const kind = typeof candidate.kind === 'string' ? candidate.kind : '';
  if (!kind.startsWith('image/') && !IMAGE_EXT_REGEX.test(relPath)) {
    return null;
  }

  const fileName =
    (typeof candidate.fileName === 'string' && candidate.fileName.trim()) ||
    relPath.split('/').pop() ||
    relPath;

  return {
    relativePath: relPath,
    fileName,
    width:
      typeof candidate.width === 'number' && Number.isFinite(candidate.width)
        ? candidate.width
        : null,
    height:
      typeof candidate.height === 'number' && Number.isFinite(candidate.height)
        ? candidate.height
        : null,
    sizeBytes:
      typeof candidate.sizeBytes === 'number' &&
      Number.isFinite(candidate.sizeBytes)
        ? candidate.sizeBytes
        : null,
    version:
      typeof candidate.version === 'number' && Number.isFinite(candidate.version)
        ? candidate.version
        : null,
    mode: typeof candidate.mode === 'string' ? candidate.mode : null,
    model: typeof candidate.model === 'string' ? candidate.model : null,
    aspectRatio:
      typeof candidate.aspectRatio === 'string' ? candidate.aspectRatio : null,
    revisedPrompt:
      typeof candidate.revisedPrompt === 'string'
        ? candidate.revisedPrompt
        : null,
    conversationId:
      typeof candidate.conversationId === 'string' &&
      candidate.conversationId.trim()
        ? candidate.conversationId.trim()
        : null,
    conversationUrl:
      typeof candidate.conversationUrl === 'string' &&
      candidate.conversationUrl.trim()
        ? candidate.conversationUrl.trim()
        : null,
  };
}

export function extractDisplayImageItems(value: unknown): DisplayImageItem[] {
  if (Array.isArray(value)) {
    const items: DisplayImageItem[] = [];
    for (const entry of value) {
      const parsed = extractSingleImageItem(entry);
      if (parsed) items.push(parsed);
    }
    return items;
  }
  const single = extractSingleImageItem(value);
  return single ? [single] : [];
}

export function formatImageMetaLine(item: DisplayImageItem): string {
  const parts: string[] = [];
  if (item.width && item.height) {
    parts.push(`${item.width}×${item.height}`);
  }
  if (item.mode) {
    parts.push(item.mode === 'edit' ? 'Edit' : 'Generate');
  }
  if (item.sizeBytes && item.sizeBytes > 0) {
    const kb = Math.round(item.sizeBytes / 1024);
    parts.push(kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`);
  }
  return parts.join(' · ');
}

export function extractSingleAudioItem(raw: unknown): DisplayAudioItem | null {
  if (typeof raw === 'string') {
    const relPath = raw.trim();
    if (!relPath || !AUDIO_EXT_REGEX.test(relPath)) return null;
    return {
      relativePath: relPath,
      fileName: relPath.split('/').pop() || relPath,
      durationSec: null,
      sizeBytes: null,
      sizeFormatted: null,
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const candidate =
    obj.audio && typeof obj.audio === 'object' && !Array.isArray(obj.audio)
      ? (obj.audio as Record<string, unknown>)
      : obj.asset && typeof obj.asset === 'object' && !Array.isArray(obj.asset)
        ? (obj.asset as Record<string, unknown>)
        : obj;

  const relPath =
    typeof candidate.relativePath === 'string'
      ? candidate.relativePath.trim()
      : '';
  if (!relPath) return null;

  const kind = typeof candidate.kind === 'string' ? candidate.kind : '';
  if (!kind.startsWith('audio/') && !AUDIO_EXT_REGEX.test(relPath)) {
    return null;
  }

  const fileName =
    (typeof candidate.fileName === 'string' && candidate.fileName.trim()) ||
    relPath.split('/').pop() ||
    relPath;

  return {
    relativePath: relPath,
    fileName,
    durationSec:
      typeof candidate.durationSec === 'number' && Number.isFinite(candidate.durationSec)
        ? candidate.durationSec
        : null,
    sizeBytes:
      typeof candidate.sizeBytes === 'number' && Number.isFinite(candidate.sizeBytes)
        ? candidate.sizeBytes
        : null,
    sizeFormatted:
      typeof candidate.sizeFormatted === 'string' && candidate.sizeFormatted.trim()
        ? candidate.sizeFormatted.trim()
        : null,
  };
}

export function extractDisplayAudioItems(value: unknown): DisplayAudioItem[] {
  if (Array.isArray(value)) {
    const items: DisplayAudioItem[] = [];
    for (const entry of value) {
      const parsed = extractSingleAudioItem(entry);
      if (parsed) items.push(parsed);
    }
    return items;
  }
  const single = extractSingleAudioItem(value);
  return single ? [single] : [];
}
