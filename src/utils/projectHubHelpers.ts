import type { RecentProject } from '../types';

export const UNASSIGNED_CHANNEL_KEY = '__unassigned__';
export const UNASSIGNED_CHANNEL_LABEL = 'Chưa phân kênh';

export interface ChannelSummary {
  key: string;
  label: string;
  count: number;
  isUnassigned: boolean;
  latestOpenedMs: number;
}

export interface ProjectChannelGroup {
  key: string;
  label: string;
  isUnassigned: boolean;
  projects: RecentProject[];
}

export function normalizeSearchText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

export function getProjectChannelKey(channel?: string): string {
  const trimmed = String(channel || '').trim();
  return trimmed ? trimmed.toLowerCase() : UNASSIGNED_CHANNEL_KEY;
}

function toTimestampMs(value?: string): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

export function collectChannelSummaries(
  projects: RecentProject[],
): ChannelSummary[] {
  const map = new Map<string, ChannelSummary>();

  for (const project of projects) {
    const rawChannel = String(project.channel || '').trim();
    const isUnassigned = !rawChannel;
    const key = isUnassigned ? UNASSIGNED_CHANNEL_KEY : rawChannel.toLowerCase();
    const openedMs = toTimestampMs(project.lastOpenedAt || project.updatedAt);

    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      if (openedMs > existing.latestOpenedMs) {
        existing.latestOpenedMs = openedMs;
      }
    } else {
      map.set(key, {
        key,
        label: isUnassigned ? UNASSIGNED_CHANNEL_LABEL : rawChannel,
        count: 1,
        isUnassigned,
        latestOpenedMs: openedMs,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isUnassigned !== b.isUnassigned) {
      return a.isUnassigned ? 1 : -1;
    }
    if (b.latestOpenedMs !== a.latestOpenedMs) {
      return b.latestOpenedMs - a.latestOpenedMs;
    }
    return a.label.localeCompare(b.label, 'vi');
  });
}

export function filterRecentProjects(
  projects: RecentProject[],
  {
    searchQuery,
    selectedChannel,
  }: { searchQuery: string; selectedChannel: string },
): RecentProject[] {
  const normalizedChannel =
    selectedChannel && selectedChannel !== 'all'
      ? selectedChannel === UNASSIGNED_CHANNEL_KEY
        ? UNASSIGNED_CHANNEL_KEY
        : selectedChannel.trim().toLowerCase()
      : 'all';

  const tokens = normalizeSearchText(searchQuery)
    .split(/\s+/)
    .filter(Boolean);

  return projects.filter((project) => {
    if (normalizedChannel !== 'all') {
      const key = getProjectChannelKey(project.channel);
      if (key !== normalizedChannel) return false;
    }

    if (tokens.length === 0) return true;

    const haystack = normalizeSearchText(
      `${project.name || ''} ${project.channel || ''} ${project.projectDirectory || ''}`,
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

export function groupProjectsByChannel(
  projects: RecentProject[],
): ProjectChannelGroup[] {
  const groupMap = new Map<
    string,
    ProjectChannelGroup & { latestOpenedMs: number }
  >();

  for (const project of projects) {
    const rawChannel = String(project.channel || '').trim();
    const isUnassigned = !rawChannel;
    const key = isUnassigned ? UNASSIGNED_CHANNEL_KEY : rawChannel.toLowerCase();
    const openedMs = toTimestampMs(project.lastOpenedAt || project.updatedAt);

    const existing = groupMap.get(key);
    if (existing) {
      existing.projects.push(project);
      if (openedMs > existing.latestOpenedMs) {
        existing.latestOpenedMs = openedMs;
      }
    } else {
      groupMap.set(key, {
        key,
        label: isUnassigned ? UNASSIGNED_CHANNEL_LABEL : rawChannel,
        isUnassigned,
        projects: [project],
        latestOpenedMs: openedMs,
      });
    }
  }

  return Array.from(groupMap.values())
    .sort((a, b) => {
      if (a.isUnassigned !== b.isUnassigned) {
        return a.isUnassigned ? 1 : -1;
      }
      if (b.latestOpenedMs !== a.latestOpenedMs) {
        return b.latestOpenedMs - a.latestOpenedMs;
      }
      return a.label.localeCompare(b.label, 'vi');
    })
    .map(({ latestOpenedMs: _ignored, ...group }) => group);
}

export function collectChannelSuggestions(
  projects: RecentProject[],
  extraChannels: string[] = [],
): string[] {
  const seen = new Map<string, string>();

  const register = (raw?: string) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, trimmed);
    }
  };

  for (const project of projects) {
    register(project.channel);
  }
  for (const extra of extraChannels) {
    register(extra);
  }

  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'vi'));
}
