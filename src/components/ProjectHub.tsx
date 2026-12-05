import React, { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  Layers,
  List,
  Pencil,
  Radio,
  Search,
  Settings,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  GatewayReasoningLevel,
  ProjectData,
  RecentProject,
  WebGatewayModel,
} from '../types';
import {
  DEFAULT_FALLBACK_REASONING,
  DEFAULT_FALLBACK_TEXT_MODEL,
  extractTextProviderFromModel,
  filterModelsByProvider,
  normalizeReasoningOrEmpty,
} from '../utils/projectTextModel';
import {
  collectChannelSuggestions,
  collectChannelSummaries,
  filterRecentProjects,
  groupProjectsByChannel,
  UNASSIGNED_CHANNEL_KEY,
} from '../utils/projectHubHelpers';
import { Button } from './Button';
import styles from './ProjectHub.module.css';

export interface ProjectHubProps {
  onProjectOpened: (project: ProjectData) => void;
  titlebarActions?: React.ReactNode;
  isSettingsOpen?: boolean;
  onToggleSettings?: () => void;
  onCloseSettings?: () => void;
  onOpenUpdaterSettings?: () => void;
  availableUpdateVersion?: string | null;
  settingsView?: React.ReactNode;
}

type HubViewMode = 'grouped' | 'list';

const HUB_VIEW_MODE_STORAGE_KEY = 'dps.projectHub.viewMode';
const CHANNEL_DATALIST_ID = 'dps-hub-channel-suggestions';

const isWindowsPlatform =
  typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent);

const stageLabels: Record<string, string> = {
  workflow: 'Workflow Studio',
  'project-files': 'Tệp dự án',
  settings: 'Cài đặt',
};

const readStoredViewMode = (): HubViewMode => {
  if (typeof window === 'undefined') return 'grouped';
  try {
    const raw = window.localStorage.getItem(HUB_VIEW_MODE_STORAGE_KEY);
    return raw === 'list' ? 'list' : 'grouped';
  } catch {
    return 'grouped';
  }
};

const formatLastOpened = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Chưa xác định';

  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
};

const suggestCloneProjectName = (
  sourceName: string,
  existingProjects: RecentProject[],
): string => {
  const cleanBase = String(sourceName || 'project').trim() || 'project';
  const existingNames = new Set(
    existingProjects.map((item) => String(item.name || '').trim().toLowerCase()),
  );
  let candidate = `${cleanBase}-copy`;
  if (!existingNames.has(candidate.toLowerCase())) {
    return candidate;
  }
  let idx = 2;
  while (existingNames.has(`${cleanBase}-copy-${idx}`.toLowerCase())) {
    idx += 1;
  }
  return `${cleanBase}-copy-${idx}`;
};

export const ProjectHub: React.FC<ProjectHubProps> = ({
  onProjectOpened,
  titlebarActions,
  isSettingsOpen = false,
  onToggleSettings,
  onCloseSettings,
  onOpenUpdaterSettings,
  availableUpdateVersion,
  settingsView,
}) => {
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [projectName, setProjectName] = useState('');
  const [projectChannel, setProjectChannel] = useState('');
  const [projectsDirectory, setProjectsDirectory] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentAiProjectId, setRecentAiProjectId] = useState<string | null>(null);
  const [runningProjectId, setRunningProjectId] = useState<string | null>(null);
  const [gatewayModels, setGatewayModels] = useState<WebGatewayModel[]>([]);
  const [selectedTextModel, setSelectedTextModel] = useState<string>(
    DEFAULT_FALLBACK_TEXT_MODEL,
  );
  const [selectedTextReasoning, setSelectedTextReasoning] =
    useState<GatewayReasoningLevel>(DEFAULT_FALLBACK_REASONING);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedChannel, setSelectedChannel] = useState<string>('all');
  const [viewMode, setViewMode] = useState<HubViewMode>(readStoredViewMode);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [extraChannelSuggestions, setExtraChannelSuggestions] = useState<string[]>([]);
  const [editingChannelFile, setEditingChannelFile] = useState<string | null>(null);
  const [editingChannelValue, setEditingChannelValue] = useState('');
  const [isSavingChannel, setIsSavingChannel] = useState(false);

  const [editingNameFile, setEditingNameFile] = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState('');
  const [isSavingName, setIsSavingName] = useState(false);

  const [cloningSourceFile, setCloningSourceFile] = useState<string | null>(null);
  const [cloneName, setCloneName] = useState('');
  const [cloneChannel, setCloneChannel] = useState('');
  const [cloneCopyFiles, setCloneCopyFiles] = useState(false);
  const [cloneKeepStartValues, setCloneKeepStartValues] = useState(true);
  const [cloneOpenImmediately, setCloneOpenImmediately] = useState(true);
  const [isCloningProject, setIsCloningProject] = useState(false);

  const loadRecentProjects = useCallback(async () => {
    const projects = await window.podcastStudioApi.getRecentProjects();
    setRecentProjects(projects);
  }, []);

  useEffect(() => {
    void loadRecentProjects();
    void window.podcastStudioApi
      .getProjectStorageSettings()
      .then((settings) => {
        setProjectsDirectory(settings.projectsDirectory || '');
      });

    const api = window.podcastStudioApi;
    void api?.getGatewaySettings?.().then((gw) => {
      if (!gw) return;
      if (gw.defaultTextModel) setSelectedTextModel(gw.defaultTextModel);
      const r = normalizeReasoningOrEmpty(gw.defaultReasoning);
      if (r) setSelectedTextReasoning(r);
    });
    void api
      ?.listGatewayModels?.()
      .then((items) => {
        if (Array.isArray(items)) setGatewayModels(items);
      })
      .catch(() => {});

    void Promise.allSettled([
      api?.listWorkflowDefinitions?.() ?? Promise.resolve(null),
      api?.listScenarioLibrary?.() ?? Promise.resolve(null),
    ]).then(([flowRes, scenarioRes]) => {
      const collected: string[] = [];
      if (flowRes.status === 'fulfilled' && flowRes.value?.libraryFlows) {
        for (const item of flowRes.value.libraryFlows) {
          if (item?.channelTag) collected.push(item.channelTag);
        }
      }
      if (scenarioRes.status === 'fulfilled' && scenarioRes.value?.scenarios) {
        for (const sc of scenarioRes.value.scenarios) {
          if (sc?.channel) collected.push(sc.channel);
        }
      }
      if (collected.length > 0) {
        setExtraChannelSuggestions(collected);
      }
    });

    const syncAutomationRunning = () => {
      void api?.getAutomationState?.().then((state) => {
        setRunningProjectId(state?.isRunning ? state.owner?.projectId || null : null);
      });
    };
    syncAutomationRunning();

    if (!api?.onDomainEvent) return undefined;

    const unsubscribe = api.onDomainEvent((event) => {
      if (
        event.type === 'project.list.changed' ||
        event.type === 'project.activated' ||
        event.type === 'project.closed'
      ) {
        if (event.type === 'project.list.changed' && event.origin === 'mcp') {
          const createdId =
            typeof event.payload?.projectId === 'string'
              ? event.payload.projectId
              : event.projectId;
          if (createdId) {
            setRecentAiProjectId(createdId);
          }
        }
        void loadRecentProjects();
      }

      if (
        event.type.startsWith('workflow.') ||
        event.type.startsWith('execution.') ||
        event.type === 'mcp.agent.finished'
      ) {
        syncAutomationRunning();
      }
    });

    return () => unsubscribe();
  }, [loadRecentProjects]);

  useEffect(() => {
    if (isSettingsOpen) return;
    void window.podcastStudioApi
      .getProjectStorageSettings()
      .then((settings) => {
        setProjectsDirectory(settings.projectsDirectory || '');
      });
  }, [isSettingsOpen]);

  const channelSummaries = useMemo(
    () => collectChannelSummaries(recentProjects),
    [recentProjects],
  );

  useEffect(() => {
    if (selectedChannel === 'all') return;
    const stillExists = channelSummaries.some((c) => c.key === selectedChannel);
    if (!stillExists) {
      setSelectedChannel('all');
    }
  }, [channelSummaries, selectedChannel]);

  const channelSuggestions = useMemo(
    () => collectChannelSuggestions(recentProjects, extraChannelSuggestions),
    [extraChannelSuggestions, recentProjects],
  );

  const filteredProjects = useMemo(
    () =>
      filterRecentProjects(recentProjects, {
        searchQuery,
        selectedChannel,
      }),
    [recentProjects, searchQuery, selectedChannel],
  );

  const groupedProjects = useMemo(
    () => groupProjectsByChannel(filteredProjects),
    [filteredProjects],
  );

  const missingCount = useMemo(
    () => recentProjects.filter((project) => !project.available).length,
    [recentProjects],
  );

  const hasActiveFilters =
    searchQuery.trim().length > 0 || selectedChannel !== 'all';

  const runProjectAction = useCallback(
    async (action: () => Promise<{ canceled: boolean; project?: ProjectData }>) => {
      setIsBusy(true);
      setError(null);

      try {
        const result = await action();
        if (result.project) onProjectOpened(result.project);
      } catch (actionError) {
        setError(
          actionError instanceof Error
            ? actionError.message
            : 'Không thể mở dự án.',
        );
        await loadRecentProjects();
      } finally {
        setIsBusy(false);
      }
    },
    [loadRecentProjects, onProjectOpened],
  );

  const handleChooseDirectory = useCallback(async () => {
    setIsBusy(true);
    setError(null);
    try {
      const directoryResult =
        await window.podcastStudioApi.chooseProjectsDirectory();

      if (!directoryResult.canceled && directoryResult.settings?.projectsDirectory) {
        setProjectsDirectory(directoryResult.settings.projectsDirectory);
      }
    } catch (directoryError) {
      setError(
        directoryError instanceof Error
          ? directoryError.message
          : 'Không thể chọn thư mục chứa dự án.',
      );
    } finally {
      setIsBusy(false);
    }
  }, []);

  const createTextModelOptions = useMemo(
    () =>
      filterModelsByProvider(gatewayModels, '', [
        DEFAULT_FALLBACK_TEXT_MODEL,
        selectedTextModel,
      ]),
    [gatewayModels, selectedTextModel],
  );

  const selectedTextProvider = useMemo(
    () => extractTextProviderFromModel(selectedTextModel),
    [selectedTextModel],
  );

  const handleTextModelChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setSelectedTextModel(event.target.value);
    },
    [],
  );

  const handleTextReasoningChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const next = normalizeReasoningOrEmpty(event.target.value);
      if (next) setSelectedTextReasoning(next);
    },
    [],
  );

  const handleCreateProject = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      const name = projectName.trim();
      if (!name) return;

      let targetDirectory = projectsDirectory;

      if (!targetDirectory) {
        setIsBusy(true);
        setError(null);

        try {
          const directoryResult =
            await window.podcastStudioApi.chooseProjectsDirectory();

          if (directoryResult.canceled) return;

          targetDirectory = directoryResult.settings.projectsDirectory;
          setProjectsDirectory(targetDirectory);
        } catch (directoryError) {
          setError(
            directoryError instanceof Error
              ? directoryError.message
              : 'Không thể chọn thư mục chung chứa dự án.',
          );
          return;
        } finally {
          setIsBusy(false);
        }
      }

      await runProjectAction(() =>
        window.podcastStudioApi.createProject(name, {
          channel: projectChannel.trim() || undefined,
          textProvider: selectedTextProvider || undefined,
          textModel: selectedTextModel || undefined,
          textReasoning: selectedTextReasoning,
        }),
      );
    },
    [
      projectChannel,
      projectName,
      projectsDirectory,
      runProjectAction,
      selectedTextModel,
      selectedTextProvider,
      selectedTextReasoning,
    ],
  );

  const handleStartCreating = useCallback(() => {
    const api = window.podcastStudioApi;
    void api?.getGatewaySettings?.().then((gw) => {
      if (!gw) return;
      if (gw.defaultTextModel) setSelectedTextModel(gw.defaultTextModel);
      const r = normalizeReasoningOrEmpty(gw.defaultReasoning);
      if (r) setSelectedTextReasoning(r);
    });
    void api
      ?.listGatewayModels?.()
      .then((items) => {
        if (Array.isArray(items)) setGatewayModels(items);
      })
      .catch(() => {});

    if (
      selectedChannel !== 'all' &&
      selectedChannel !== UNASSIGNED_CHANNEL_KEY
    ) {
      const activeChannelInfo = channelSummaries.find(
        (c) => c.key === selectedChannel,
      );
      if (activeChannelInfo && !activeChannelInfo.isUnassigned) {
        setProjectChannel(activeChannelInfo.label);
      }
    }
    setIsCreating(true);
  }, [channelSummaries, selectedChannel]);

  const handleOpenProject = useCallback(() => {
    void runProjectAction(() => window.podcastStudioApi.openProject());
  }, [runProjectAction]);

  const handleProjectNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setProjectName(event.target.value);
    },
    [],
  );

  const handleProjectChannelChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setProjectChannel(event.target.value);
    },
    [],
  );

  const handleCancelCreating = useCallback(() => {
    setIsCreating(false);
    setProjectName('');
    setProjectChannel('');
    setError(null);
  }, []);

  const handleOpenRecent = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const projectFile = event.currentTarget.dataset.projectFile;
      if (!projectFile) return;

      void runProjectAction(() =>
        window.podcastStudioApi.openProject(projectFile),
      );
    },
    [runProjectAction],
  );

  const handleRevealProject = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const projectDirectory = event.currentTarget.dataset.projectDirectory;
      if (!projectDirectory) return;

      void window.podcastStudioApi.revealProject(projectDirectory);
    },
    [],
  );

  const handleRemoveRecent = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const projectFile = event.currentTarget.dataset.projectFile;
      if (!projectFile) return;

      const projects =
        await window.podcastStudioApi.removeRecentProject(projectFile);
      setRecentProjects(projects);
    },
    [],
  );

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
  }, []);

  const handleResetFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedChannel('all');
  }, []);

  const handleViewModeClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const mode = event.currentTarget.dataset.viewMode as HubViewMode | undefined;
      if (mode !== 'grouped' && mode !== 'list') return;
      setViewMode(mode);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(HUB_VIEW_MODE_STORAGE_KEY, mode);
        } catch {
          // Bỏ qua nếu bị chặn localStorage
        }
      }
    },
    [],
  );

  const handleSelectChannelChip = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const key = event.currentTarget.dataset.channelKey;
      if (!key) return;
      setSelectedChannel(key);
    },
    [],
  );

  const handleToggleChannelGroup = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const key = event.currentTarget.dataset.channelKey;
      if (!key) return;
      setCollapsedGroups((prev) => ({
        ...prev,
        [key]: !prev[key],
      }));
    },
    [],
  );

  const handleCleanMissingProjects = useCallback(async () => {
    if (missingCount === 0 || isBusy) return;
    if (
      !window.confirm(
        `Xoá ${missingCount} dự án không còn tìm thấy trên đĩa khỏi danh sách gần đây?`,
      )
    ) {
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const next = await window.podcastStudioApi.removeMissingRecentProjects();
      setRecentProjects(next);
    } catch (cleanError) {
      setError(
        cleanError instanceof Error
          ? cleanError.message
          : 'Không thể dọn danh sách dự án thiếu.',
      );
    } finally {
      setIsBusy(false);
    }
  }, [isBusy, missingCount]);

  const handleOpenChannelEditor = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const projectFile = event.currentTarget.dataset.projectFile;
      const currentChannel = event.currentTarget.dataset.currentChannel || '';
      if (!projectFile) return;

      if (editingChannelFile === projectFile) {
        setEditingChannelFile(null);
        setEditingChannelValue('');
        return;
      }
      setEditingChannelFile(projectFile);
      setEditingChannelValue(currentChannel);
      setEditingNameFile(null);
      setEditingNameValue('');
      setCloningSourceFile(null);
    },
    [editingChannelFile],
  );

  const handleOpenRenameEditor = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const projectFile = event.currentTarget.dataset.projectFile;
      const currentName = event.currentTarget.dataset.currentName || '';
      if (!projectFile) return;

      if (editingNameFile === projectFile) {
        setEditingNameFile(null);
        setEditingNameValue('');
        return;
      }
      setEditingNameFile(projectFile);
      setEditingNameValue(currentName);
      setEditingChannelFile(null);
      setEditingChannelValue('');
      setCloningSourceFile(null);
    },
    [editingNameFile],
  );

  const handleOpenClonePanel = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const projectFile = event.currentTarget.dataset.projectFile;
      if (!projectFile) return;

      if (cloningSourceFile === projectFile) {
        setCloningSourceFile(null);
        return;
      }
      const source = recentProjects.find(
        (item) => item.projectFile === projectFile,
      );
      if (!source) return;
      setEditingChannelFile(null);
      setEditingChannelValue('');
      setEditingNameFile(null);
      setEditingNameValue('');
      setCloningSourceFile(projectFile);
      setCloneName(suggestCloneProjectName(source.name, recentProjects));
      setCloneChannel(String(source.channel || '').trim());
      setCloneCopyFiles(false);
      setCloneKeepStartValues(true);
      setCloneOpenImmediately(true);
    },
    [cloningSourceFile, recentProjects],
  );

  const handleCloseClonePanel = useCallback(() => {
    setCloningSourceFile(null);
  }, []);

  const handleCloneNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setCloneName(event.target.value);
    },
    [],
  );

  const handleCloneChannelChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setCloneChannel(event.target.value);
    },
    [],
  );

  const handleCloneModeChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setCloneCopyFiles(event.currentTarget.value === 'full');
    },
    [],
  );

  const handleCloneKeepStartChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setCloneKeepStartValues(event.target.checked);
    },
    [],
  );

  const handleCloneOpenImmediatelyChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setCloneOpenImmediately(event.target.checked);
    },
    [],
  );

  const handleCloneKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setCloningSourceFile(null);
      }
    },
    [],
  );

  const handleCloneSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!cloningSourceFile || isCloningProject) return;
      const nextName = cloneName.trim();
      if (!nextName) return;

      const cloneFn = window.podcastStudioApi?.cloneProject;
      if (!cloneFn) {
        setError('Phiên bản hiện tại chưa hỗ trợ API nhân bản dự án.');
        return;
      }

      let targetDirectory = projectsDirectory;
      if (!targetDirectory) {
        setIsBusy(true);
        setError(null);
        try {
          const directoryResult =
            await window.podcastStudioApi.chooseProjectsDirectory();
          if (directoryResult.canceled) return;
          targetDirectory = directoryResult.settings.projectsDirectory;
          setProjectsDirectory(targetDirectory);
        } catch (directoryError) {
          setError(
            directoryError instanceof Error
              ? directoryError.message
              : 'Không thể chọn thư mục chung chứa dự án.',
          );
          return;
        } finally {
          setIsBusy(false);
        }
      }

      const sourceProject = recentProjects.find(
        (item) => item.projectFile === cloningSourceFile,
      );

      setIsCloningProject(true);
      setIsBusy(true);
      setError(null);
      try {
        const res = await cloneFn({
          sourceProjectId: sourceProject?.id || undefined,
          sourceProjectFile: cloningSourceFile,
          name: nextName,
          channel: cloneChannel.trim(),
          parentDirectory: targetDirectory,
          copyFiles: cloneCopyFiles,
          keepStartValues: cloneKeepStartValues,
          openImmediately: cloneOpenImmediately,
        });
        setCloningSourceFile(null);
        if (cloneOpenImmediately && res?.project) {
          onProjectOpened(res.project);
        } else {
          await loadRecentProjects();
        }
      } catch (cloneError) {
        setError(
          cloneError instanceof Error
            ? cloneError.message
            : 'Không thể nhân bản dự án.',
        );
      } finally {
        setIsCloningProject(false);
        setIsBusy(false);
      }
    },
    [
      cloneChannel,
      cloneCopyFiles,
      cloneKeepStartValues,
      cloneName,
      cloneOpenImmediately,
      cloningSourceFile,
      isCloningProject,
      loadRecentProjects,
      onProjectOpened,
      projectsDirectory,
      recentProjects,
    ],
  );

  const handleCloseChannelEditor = useCallback(() => {
    setEditingChannelFile(null);
    setEditingChannelValue('');
  }, []);

  const handleEditingChannelChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setEditingChannelValue(event.target.value);
    },
    [],
  );

  const saveChannelForProject = useCallback(
    async (projectFile: string, nextChannel: string) => {
      if (!projectFile || isSavingChannel) return;
      setIsSavingChannel(true);
      setError(null);
      try {
        const res = await window.podcastStudioApi.updateProjectChannel({
          projectFile,
          channel: nextChannel,
        });
        if (Array.isArray(res?.recentProjects)) {
          setRecentProjects(res.recentProjects);
        } else {
          await loadRecentProjects();
        }
        setEditingChannelFile(null);
        setEditingChannelValue('');
      } catch (saveError) {
        setError(
          saveError instanceof Error
            ? saveError.message
            : 'Không thể cập nhật kênh cho dự án.',
        );
      } finally {
        setIsSavingChannel(false);
      }
    },
    [isSavingChannel, loadRecentProjects],
  );

  const handleSaveChannelSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!editingChannelFile) return;
      await saveChannelForProject(editingChannelFile, editingChannelValue);
    },
    [editingChannelFile, editingChannelValue, saveChannelForProject],
  );

  const handleEditingChannelKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setEditingChannelFile(null);
        setEditingChannelValue('');
      }
    },
    [],
  );

  const handlePickChannelSuggestion = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const channelName = event.currentTarget.dataset.channelName;
      if (!channelName || !editingChannelFile) return;
      void saveChannelForProject(editingChannelFile, channelName);
    },
    [editingChannelFile, saveChannelForProject],
  );

  const handleCloseNameEditor = useCallback(() => {
    setEditingNameFile(null);
    setEditingNameValue('');
  }, []);

  const handleEditingNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setEditingNameValue(event.target.value);
    },
    [],
  );

  const handleSaveNameSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!editingNameFile || isSavingName) return;
      const nextName = editingNameValue.trim();
      if (!nextName) return;

      setIsSavingName(true);
      setError(null);
      try {
        const res = await window.podcastStudioApi.renameProject({
          projectFile: editingNameFile,
          name: nextName,
        });
        if (Array.isArray(res?.recentProjects)) {
          setRecentProjects(res.recentProjects);
        } else {
          await loadRecentProjects();
        }
        setEditingNameFile(null);
        setEditingNameValue('');
      } catch (renameError) {
        setError(
          renameError instanceof Error
            ? renameError.message
            : 'Không thể đổi tên dự án.',
        );
      } finally {
        setIsSavingName(false);
      }
    },
    [editingNameFile, editingNameValue, isSavingName, loadRecentProjects],
  );

  const handleEditingNameKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setEditingNameFile(null);
        setEditingNameValue('');
      }
    },
    [],
  );

  const quickChannelChips = useMemo(
    () => channelSuggestions.slice(0, 5),
    [channelSuggestions],
  );

  const renderProjectCard = (project: RecentProject) => {
    const isEditingThis = editingChannelFile === project.projectFile;
    const isRenamingThis = editingNameFile === project.projectFile;
    const isCloningThis = cloningSourceFile === project.projectFile;
    const channelLabel = String(project.channel || '').trim();
    const showStageBadge =
      !project.available ||
      (project.currentStage && project.currentStage !== 'workflow');

    return (
      <article
        key={project.projectFile}
        className={`${styles['project-card']} ${
          project.available ? '' : styles['is-missing']
        }`}
      >
        <div className={styles['project-card-row']}>
          <button
            type="button"
            data-project-file={project.projectFile}
            className={styles['project-card-main']}
            onClick={handleOpenRecent}
            disabled={!project.available || isBusy}
          >
            <span className={styles['project-card-icon']}>
              <FolderOpen size={18} strokeWidth={1.8} />
            </span>
            <span className={styles['project-card-copy']}>
              <span className={styles['project-card-title-row']}>
                <strong>{project.name}</strong>
                {channelLabel && (
                  <span className={styles['project-channel-pill']}>
                    <Tag size={10} strokeWidth={2} />
                    <span>{channelLabel}</span>
                  </span>
                )}
              </span>
              <span className={styles['project-card-path']}>
                {project.projectDirectory}
              </span>
            </span>
            <span className={styles['project-card-meta']}>
              <span className={styles['project-badge-row']}>
                {runningProjectId === project.id && (
                  <span className={styles['project-running-badge']}>
                    Đang chạy
                  </span>
                )}
                {recentAiProjectId === project.id && (
                  <span className={styles['project-ai-badge']}>Mới từ AI</span>
                )}
                {showStageBadge && (
                  <span className={styles['project-stage-badge']}>
                    {project.available
                      ? stageLabels[project.currentStage] || 'Dự án'
                      : 'Không tìm thấy'}
                  </span>
                )}
              </span>
              <span>
                <Clock3 size={12} />
                {formatLastOpened(project.lastOpenedAt)}
              </span>
            </span>
          </button>

          <div className={styles['project-card-tools']}>
            <button
              type="button"
              data-project-file={project.projectFile}
              aria-label={`Nhân bản dự án ${project.name}`}
              title="Nhân bản dự án (Clone)"
              disabled={!project.available || isBusy || isCloningProject}
              onClick={handleOpenClonePanel}
            >
              <Copy size={15} />
            </button>
            <button
              type="button"
              data-project-file={project.projectFile}
              data-current-name={project.name}
              aria-label={`Đổi tên hiển thị ${project.name}`}
              title="Đổi tên hiển thị"
              disabled={!project.available || isBusy}
              onClick={handleOpenRenameEditor}
            >
              <Pencil size={15} />
            </button>
            <button
              type="button"
              data-project-file={project.projectFile}
              data-current-channel={channelLabel}
              aria-label={`Gán hoặc đổi kênh cho ${project.name}`}
              title="Gán / đổi kênh"
              disabled={isBusy}
              onClick={handleOpenChannelEditor}
            >
              <Tag size={15} />
            </button>
            <button
              type="button"
              data-project-directory={project.projectDirectory}
              aria-label={`Mở thư mục ${project.name}`}
              title="Mở thư mục dự án"
              disabled={!project.available}
              onClick={handleRevealProject}
            >
              <ExternalLink size={15} />
            </button>
            <button
              type="button"
              data-project-file={project.projectFile}
              aria-label={`Xóa ${project.name} khỏi danh sách gần đây`}
              title="Xóa khỏi danh sách gần đây"
              onClick={handleRemoveRecent}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {isCloningThis && (
          <form
            className={styles.clonePanel}
            onSubmit={handleCloneSubmit}
            data-testid="project-clone-panel"
          >
            <div className={styles.cloneHeader}>
              <strong>Nhân bản từ &ldquo;{project.name}&rdquo;</strong>
              {projectsDirectory && (
                <span className={styles.clonePathPreview}>
                  Sẽ tạo: {projectsDirectory}/{cloneName.trim() || '<tên-mới>'}
                </span>
              )}
            </div>

            <div className={styles.cloneFieldsRow}>
              <label className={styles['project-create-field']}>
                <span>Tên dự án mới</span>
                <input
                  type="text"
                  autoFocus
                  value={cloneName}
                  onChange={handleCloneNameChange}
                  onKeyDown={handleCloneKeyDown}
                  placeholder="Nhập tên dự án mới..."
                  maxLength={120}
                  disabled={isCloningProject}
                />
              </label>

              <label className={styles['project-create-field']}>
                <span>Kênh (tuỳ chọn)</span>
                <input
                  type="text"
                  list={CHANNEL_DATALIST_ID}
                  value={cloneChannel}
                  onChange={handleCloneChannelChange}
                  onKeyDown={handleCloneKeyDown}
                  placeholder="Giữ nguyên hoặc đổi kênh..."
                  maxLength={60}
                  disabled={isCloningProject}
                />
              </label>
            </div>

            <div className={styles.cloneModeGroup} role="radiogroup" aria-label="Chế độ nhân bản dự án">
              <label
                className={`${styles.cloneModeCard} ${
                  !cloneCopyFiles ? styles.cloneModeCardActive : ''
                }`}
              >
                <input
                  type="radio"
                  name={`clone-mode-${project.id || project.name}`}
                  value="flows-only"
                  checked={!cloneCopyFiles}
                  onChange={handleCloneModeChange}
                  disabled={isCloningProject}
                />
                <div className={styles.cloneModeCopy}>
                  <strong>Chỉ nhân bản Flow &amp; Cài đặt</strong>
                  <span>
                    Sao chép toàn bộ tab Flow, biến, cài đặt model với ID mới; bỏ qua lịch sử chạy, hội thoại và tệp audio/exports cũ.
                  </span>
                </div>
              </label>

              <label
                className={`${styles.cloneModeCard} ${
                  cloneCopyFiles ? styles.cloneModeCardActive : ''
                }`}
              >
                <input
                  type="radio"
                  name={`clone-mode-${project.id || project.name}`}
                  value="full"
                  checked={cloneCopyFiles}
                  onChange={handleCloneModeChange}
                  disabled={isCloningProject}
                />
                <div className={styles.cloneModeCopy}>
                  <strong>Clone kèm toàn bộ tệp trong thư mục dự án</strong>
                  <span>
                    Sao chép Flow, Cài đặt và toàn bộ tệp thực tế hiện có trong thư mục dự án (script, subtitles, ảnh...) để test hoặc backup nhanh.
                  </span>
                </div>
              </label>
            </div>

            <div className={styles.cloneFooter}>
              <div className={styles.cloneOptions}>
                <label className={styles.cloneCheckboxRow}>
                  <input
                    type="checkbox"
                    checked={cloneKeepStartValues}
                    onChange={handleCloneKeepStartChange}
                    disabled={isCloningProject}
                  />
                  <span>Giữ giá trị tĩnh ở block Start</span>
                </label>
                <label className={styles.cloneCheckboxRow}>
                  <input
                    type="checkbox"
                    checked={cloneOpenImmediately}
                    onChange={handleCloneOpenImmediatelyChange}
                    disabled={isCloningProject}
                  />
                  <span>Mở dự án mới ngay</span>
                </label>
              </div>

              <div className={styles.cloneActions}>
                <Button
                  type="button"
                  onClick={handleCloseClonePanel}
                  disabled={isCloningProject}
                >
                  Hủy
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!cloneName.trim() || isCloningProject}
                  icon={<Copy size={13} strokeWidth={2} />}
                >
                  {isCloningProject ? 'Đang nhân bản...' : 'Nhân bản dự án'}
                </Button>
              </div>
            </div>
          </form>
        )}

        {isRenamingThis && (
          <form
            className={styles['project-channel-editor']}
            onSubmit={handleSaveNameSubmit}
            data-testid="project-rename-editor"
          >
            <div className={styles['project-channel-editor-row']}>
              <input
                type="text"
                autoFocus
                value={editingNameValue}
                onChange={handleEditingNameChange}
                onKeyDown={handleEditingNameKeyDown}
                placeholder="Nhập tên hiển thị mới cho dự án..."
                maxLength={120}
                disabled={isSavingName}
                className={styles['project-channel-editor-input']}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={isSavingName || !editingNameValue.trim()}
              >
                {isSavingName ? 'Đang lưu...' : 'Lưu tên'}
              </Button>
              <Button
                type="button"
                onClick={handleCloseNameEditor}
                disabled={isSavingName}
              >
                Hủy
              </Button>
            </div>
            <span className={styles['project-channel-suggestion-label']}>
              Chỉ đổi tên hiển thị; giữ nguyên thư mục trên ổ đĩa.
            </span>
          </form>
        )}

        {isEditingThis && (
          <form
            className={styles['project-channel-editor']}
            onSubmit={handleSaveChannelSubmit}
          >
            <div className={styles['project-channel-editor-row']}>
              <input
                type="text"
                autoFocus
                list={CHANNEL_DATALIST_ID}
                value={editingChannelValue}
                onChange={handleEditingChannelChange}
                onKeyDown={handleEditingChannelKeyDown}
                placeholder="Nhập tên kênh (bỏ trống để gỡ khỏi kênh)..."
                maxLength={60}
                disabled={isSavingChannel}
                className={styles['project-channel-editor-input']}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={isSavingChannel}
              >
                {isSavingChannel ? 'Đang lưu...' : 'Lưu kênh'}
              </Button>
              <Button
                type="button"
                onClick={handleCloseChannelEditor}
                disabled={isSavingChannel}
              >
                Hủy
              </Button>
            </div>
            {quickChannelChips.length > 0 && (
              <div className={styles['project-channel-suggestion-row']}>
                <span className={styles['project-channel-suggestion-label']}>
                  Gán nhanh:
                </span>
                {quickChannelChips.map((chipName) => (
                  <button
                    key={chipName}
                    type="button"
                    data-channel-name={chipName}
                    disabled={isSavingChannel}
                    onClick={handlePickChannelSuggestion}
                    className={styles['project-channel-suggestion-chip']}
                  >
                    {chipName}
                  </button>
                ))}
              </div>
            )}
          </form>
        )}
      </article>
    );
  };

  return (
    <div className={styles['project-hub']}>
      <datalist id={CHANNEL_DATALIST_ID}>
        {channelSuggestions.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>

      <header
        className={`${styles['project-hub-titlebar']} ${
          isWindowsPlatform ? styles['project-hub-titlebar-win'] : ''
        } dps-window-drag`}
      >
        {isSettingsOpen ? (
          <div className={styles.titlebarLeftGroup}>
            {onCloseSettings && (
              <button
                type="button"
                className={`${styles.hubBackBtn} dps-no-drag`}
                onClick={onCloseSettings}
                data-testid="hub-settings-back-button"
                title="Quay lại Project Hub"
              >
                <ArrowLeft size={14} strokeWidth={2} />
                <span>Dự án</span>
              </button>
            )}
            <span className={styles.titlebarDivider} aria-hidden="true" />
            <div className={styles['project-hub-brand']}>
              <span className={styles['project-hub-logo']}>
                <Radio size={17} strokeWidth={1.9} />
              </span>
              <span>Daily Podcast Studio</span>
              <span className={styles.titlebarBreadcrumb}>/ Cài đặt</span>
            </div>
          </div>
        ) : (
          <div className={styles['project-hub-brand']}>
            <span className={styles['project-hub-logo']}>
              <Radio size={17} strokeWidth={1.9} />
            </span>
            <span>Daily Podcast Studio</span>
          </div>
        )}
        {(availableUpdateVersion || onToggleSettings || titlebarActions) && (
          <div className={`${styles['project-hub-titlebar-actions']} dps-no-drag`}>
            {availableUpdateVersion && !isSettingsOpen && onOpenUpdaterSettings && (
              <button
                type="button"
                className={styles.titlebarUpdateBtn}
                onClick={onOpenUpdaterSettings}
                data-testid="hub-update-button"
                title={`Có bản cập nhật mới v${availableUpdateVersion}. Nhấn để xem và tải về`}
              >
                <Sparkles size={13} strokeWidth={2} />
                <span>Cập nhật v{availableUpdateVersion}</span>
              </button>
            )}
            {onToggleSettings && (
              <button
                type="button"
                className={`${styles.titlebarSettingsBtn} ${
                  isSettingsOpen ? styles.titlebarSettingsBtnActive : ''
                }`}
                onClick={onToggleSettings}
                aria-pressed={Boolean(isSettingsOpen)}
                data-testid="hub-settings-button"
                title={isSettingsOpen ? 'Đóng Cài đặt' : 'Mở Cài đặt ứng dụng'}
              >
                <Settings size={14} strokeWidth={1.9} />
                <span>Cài đặt</span>
              </button>
            )}
            {titlebarActions}
          </div>
        )}
      </header>

      {isSettingsOpen && settingsView ? (
        <div className={styles.settingsViewBody} data-testid="hub-settings-view">
          {settingsView}
        </div>
      ) : (
        <main className={styles['project-hub-content']}>
          <section className={styles['project-hub-hero']}>
            <div>
              <p className={styles['project-hub-eyebrow']}>PROJECT HUB</p>
              <h1>Tiếp tục sản xuất podcast</h1>
              <p className={styles['project-hub-description']}>
                Mỗi dự án quản lý riêng kịch bản, audio, phụ đề và tệp xuất.
              </p>
            </div>

            <div className={styles['project-hub-actions']}>
              <Button
                variant="primary"
                icon={<FilePlus2 size={16} />}
                onClick={handleStartCreating}
                disabled={isBusy}
              >
                Tạo dự án
              </Button>
              <Button
                icon={<FolderOpen size={16} />}
                onClick={handleOpenProject}
                disabled={isBusy}
              >
                Mở project.json
              </Button>
            </div>
          </section>

          {isCreating && (
            <form
              className={styles['project-create-panel']}
              onSubmit={handleCreateProject}
            >
              <div className={styles['project-create-copy']}>
                <strong>Tạo dự án mới</strong>
                <span>
                  {projectsDirectory
                    ? `Sẽ tạo: ${projectsDirectory}/${projectName.trim() || '<tên-dự-án>'}`
                    : 'Vui lòng chọn thư mục lưu trữ dự án.'}
                </span>
                <div className={styles['project-create-actions']}>
                  <Button
                    type="button"
                    onClick={handleCancelCreating}
                    disabled={isBusy}
                  >
                    Hủy
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={
                      !projectName.trim() || !projectsDirectory || isBusy
                    }
                  >
                    Tạo dự án
                  </Button>
                </div>
              </div>

              <div className={styles['project-create-field']}>
                <div className={styles['project-field-header']}>
                  <span>Thư mục lưu trữ</span>
                  <button
                    type="button"
                    className={styles['change-directory-btn']}
                    onClick={handleChooseDirectory}
                    disabled={isBusy}
                    title="Chọn thư mục khác trên máy tính"
                  >
                    <FolderOpen size={13} />
                    <span>Đổi thư mục</span>
                  </button>
                </div>
                <input
                  readOnly
                  value={projectsDirectory || 'Chưa chọn thư mục...'}
                  className={styles['project-directory-input']}
                  title={projectsDirectory}
                  onClick={handleChooseDirectory}
                  placeholder="Nhấp để chọn thư mục..."
                />
              </div>

              <div className={styles['project-create-identity-row']}>
                <label className={styles['project-create-field']}>
                  <span>Tên dự án</span>
                  <input
                    autoFocus
                    value={projectName}
                    onChange={handleProjectNameChange}
                    placeholder="Ví dụ: Podcast Episode 24"
                    maxLength={120}
                    disabled={isBusy}
                  />
                </label>

                <label className={styles['project-create-field']}>
                  <span>Kênh (tuỳ chọn)</span>
                  <input
                    list={CHANNEL_DATALIST_ID}
                    value={projectChannel}
                    onChange={handleProjectChannelChange}
                    placeholder="Ví dụ: Kênh Trung, Tech..."
                    maxLength={60}
                    disabled={isBusy}
                  />
                </label>
              </div>

              <div className={styles['project-create-model-row']}>
                <label className={styles['project-create-field']}>
                  <span>
                    Text Model mặc định (/v2/responses · khóa provider:{' '}
                    {selectedTextProvider || 'mặc định'})
                  </span>
                  <select
                    value={selectedTextModel}
                    onChange={handleTextModelChange}
                    disabled={isBusy}
                  >
                    {createTextModelOptions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.provider ? `[${m.provider}] ` : ''}
                        {m.displayName || m.id}
                      </option>
                    ))}
                  </select>
                </label>

                <label className={styles['project-create-field']}>
                  <span>Reasoning mặc định</span>
                  <select
                    value={selectedTextReasoning}
                    onChange={handleTextReasoningChange}
                    disabled={isBusy}
                  >
                    <option value="low">low</option>
                    <option value="medium">medium</option>
                    <option value="high">high</option>
                  </select>
                </label>
              </div>

              <div className={styles['project-create-hint']}>
                Provider <code>{selectedTextProvider || 'mặc định'}</code> sẽ được khóa cố
                định cho toàn bộ block Scenario, Send Prompt và Hội thoại của dự án
                này (không áp dụng cho Tạo ảnh và TTS). Trong cùng provider, bạn vẫn có
                thể đổi model tại Cài đặt dự án.
              </div>
            </form>
          )}

          {error && (
            <div className={styles['project-hub-error']} role="alert">
              {error}
            </div>
          )}

          <section className={styles['recent-projects']}>
            <div className={styles['recent-projects-heading']}>
              <div>
                <p className={styles['project-hub-eyebrow']}>DỰ ÁN</p>
                <h2>
                  {viewMode === 'grouped'
                    ? 'Dự án theo kênh'
                    : 'Dự án mở gần đây'}
                </h2>
              </div>
              <span>
                {hasActiveFilters
                  ? `${filteredProjects.length}/${recentProjects.length} dự án`
                  : `${recentProjects.length} dự án`}
              </span>
            </div>

            {recentProjects.length > 0 && (
              <>
                <div className={styles.hubToolbarRow}>
                  <div className={styles.hubSearchBox}>
                    <Search
                      size={14}
                      strokeWidth={1.9}
                      className={styles.hubSearchIcon}
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={handleSearchChange}
                      placeholder="Tìm theo tên dự án, kênh hoặc thư mục..."
                      aria-label="Tìm kiếm dự án"
                      className={styles.hubSearchInput}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={handleClearSearch}
                        aria-label="Xóa từ khóa tìm kiếm"
                        title="Xóa tìm kiếm"
                        className={styles.hubSearchClearBtn}
                      >
                        <X size={13} strokeWidth={2} />
                      </button>
                    )}
                  </div>

                  <div className={styles.hubToolbarRight}>
                    <div
                      className={styles.hubViewToggle}
                      role="group"
                      aria-label="Chế độ hiển thị dự án"
                    >
                      <button
                        type="button"
                        data-view-mode="grouped"
                        onClick={handleViewModeClick}
                        aria-pressed={viewMode === 'grouped'}
                        className={`${styles.hubViewToggleBtn} ${
                          viewMode === 'grouped' ? styles.hubViewToggleBtnActive : ''
                        }`}
                      >
                        <Layers size={13} strokeWidth={1.9} />
                        <span>Nhóm theo kênh</span>
                      </button>
                      <button
                        type="button"
                        data-view-mode="list"
                        onClick={handleViewModeClick}
                        aria-pressed={viewMode === 'list'}
                        className={`${styles.hubViewToggleBtn} ${
                          viewMode === 'list' ? styles.hubViewToggleBtnActive : ''
                        }`}
                      >
                        <List size={13} strokeWidth={1.9} />
                        <span>Gần đây</span>
                      </button>
                    </div>

                    {missingCount > 0 && (
                      <button
                        type="button"
                        onClick={handleCleanMissingProjects}
                        disabled={isBusy}
                        title="Xóa toàn bộ dự án không còn tồn tại trên đĩa khỏi danh sách"
                        className={styles.hubCleanMissingBtn}
                      >
                        <Trash2 size={13} strokeWidth={1.8} />
                        <span>Dọn {missingCount} mục thiếu</span>
                      </button>
                    )}
                  </div>
                </div>

                {channelSummaries.length > 0 && (
                  <div
                    className={styles.hubChannelBar}
                    role="tablist"
                    aria-label="Lọc dự án theo kênh"
                  >
                    <button
                      type="button"
                      data-channel-key="all"
                      onClick={handleSelectChannelChip}
                      aria-pressed={selectedChannel === 'all'}
                      className={`${styles.hubChannelChip} ${
                        selectedChannel === 'all' ? styles.hubChannelChipActive : ''
                      }`}
                    >
                      <span>Tất cả ({recentProjects.length})</span>
                    </button>
                    {channelSummaries.map((chip) => (
                      <button
                        key={chip.key}
                        type="button"
                        data-channel-key={chip.key}
                        onClick={handleSelectChannelChip}
                        aria-pressed={selectedChannel === chip.key}
                        className={`${styles.hubChannelChip} ${
                          selectedChannel === chip.key
                            ? styles.hubChannelChipActive
                            : ''
                        }`}
                      >
                        {!chip.isUnassigned && <Tag size={11} strokeWidth={1.9} />}
                        <span>
                          {chip.label} ({chip.count})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {recentProjects.length === 0 ? (
              <div className={styles['project-empty-state']}>
                <FolderOpen size={24} strokeWidth={1.6} />
                <strong>Chưa có dự án gần đây</strong>
                <span>Tạo dự án đầu tiên hoặc mở một project.json có sẵn.</span>
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className={styles['project-empty-state']}>
                <Search size={24} strokeWidth={1.6} />
                <strong>Không tìm thấy dự án phù hợp</strong>
                <span>Thử từ khóa khác hoặc chuyển về bộ lọc Tất cả kênh.</span>
                <Button type="button" onClick={handleResetFilters}>
                  Xóa bộ lọc
                </Button>
              </div>
            ) : viewMode === 'grouped' ? (
              <div className={styles.hubGroupList}>
                {groupedProjects.map((group) => {
                  const isCollapsed = Boolean(collapsedGroups[group.key]);
                  return (
                    <section key={group.key} className={styles.hubGroupSection}>
                      <button
                        type="button"
                        data-channel-key={group.key}
                        aria-expanded={!isCollapsed}
                        onClick={handleToggleChannelGroup}
                        className={styles.hubGroupHeaderBtn}
                      >
                        <span className={styles.hubGroupHeaderLeft}>
                          {isCollapsed ? (
                            <ChevronRight size={14} strokeWidth={2} />
                          ) : (
                            <ChevronDown size={14} strokeWidth={2} />
                          )}
                          <Tag
                            size={13}
                            strokeWidth={1.9}
                            className={
                              group.isUnassigned
                                ? styles.hubGroupUnassignedIcon
                                : styles.hubGroupAssignedIcon
                            }
                          />
                          <span>{group.label}</span>
                        </span>
                        <span className={styles.hubGroupCount}>
                          {group.projects.length} dự án
                        </span>
                      </button>

                      {!isCollapsed && (
                        <div className={styles['project-list']}>
                          {group.projects.map(renderProjectCard)}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            ) : (
              <div className={styles['project-list']}>
                {filteredProjects.map(renderProjectCard)}
              </div>
            )}
          </section>
        </main>
      )}
    </div>
  );
};
