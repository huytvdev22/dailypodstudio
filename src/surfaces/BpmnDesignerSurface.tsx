import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import {
  BpmnPropertiesPanelModule,
  BpmnPropertiesProviderModule,
} from 'bpmn-js-properties-panel';
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Download,
  FilePlus2,
  FolderOpen,
  GitBranch,
  Maximize2,
  MoreVertical,
  Redo2,
  Save,
  Send,
  Trash2,
  Undo2,
  Upload,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DesignerDefinition,
  DesignerDefinitionValidation,
  DesignerScenarioSummary,
  ProjectData,
} from '../types';
import dailyPodcastModdle from '../bpmn/dailyPodcastModdle';
import DailyPodcastPropertiesProviderModule from '../bpmn/dailyPodcastPropertiesProvider';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '@bpmn-io/properties-panel/dist/assets/properties-panel.css';
import styles from './BpmnDesignerSurface.module.css';

const START_ONLY_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
  xmlns:dps="https://dailypodcast.studio/schema/bpmn"
  id="Definitions_NewWorkflow"
  targetNamespace="https://dailypodcast.studio/workflows">
  <bpmn:process id="NewWorkflow" name="New Workflow" isExecutable="true">
    <bpmn:startEvent id="StartEvent_1" name="Start" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="NewWorkflow">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="180" y="160" width="36" height="36" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

export interface BpmnDesignerSurfaceProps {
  project?: ProjectData | null;
  onNotify: (message: string) => void;
  onProjectUpdated?: (project: ProjectData) => void;
}

interface ModelerLike {
  importXML: (
    xml: string,
  ) => Promise<{ warnings?: Array<{ message: string }> }>;
  saveXML: (
    options: { format: boolean },
  ) => Promise<{ xml?: string }>;
  get: (service: string) => any;
  destroy: () => void;
}

const LIGHT_MODELER_TOKENS = {
  '--bio-surface': 'hsl(0, 0%, 100%)',
  '--bio-surface-overlay': 'hsl(0, 0%, 100%)',
  '--bio-surface-subtle': 'hsl(225, 10%, 97%)',
  '--bio-surface-medium': 'hsl(225, 10%, 95%)',
  '--bio-text': 'hsl(225, 10%, 15%)',
  '--bio-text-subtle': 'hsl(225, 10%, 35%)',
  '--bio-text-subtlest': 'hsl(225, 10%, 55%)',
  '--bio-border': 'hsl(225, 10%, 75%)',
  '--bio-border-disabled': 'hsl(225, 10%, 85%)',
  '--bio-primary': 'hsl(205, 100%, 40%)',
  '--bio-primary-surface': 'hsl(205, 100%, 95%)',
  '--bio-selected-surface': 'hsl(225, 10%, 92%)',
  '--bio-selected-text': 'hsl(225, 10%, 15%)',
  '--bio-focus': 'hsl(205, 100%, 40%)',
  '--bio-focus-surface': 'hsl(205, 100%, 95%)',
  '--bio-canvas-accent': 'hsl(205, 100%, 40%)',
  '--bio-canvas-accent-subtle': 'hsl(205, 100%, 75%)',
  '--canvas-fill-color': '#ffffff',
  '--context-pad-entry-background-color': '#ffffff',
  '--context-pad-entry-hover-background-color': '#e9ebee',
  '--palette-background-color': '#f7f8fa',
  '--palette-entry-color': '#22242a',
  '--palette-entry-hover-color': '#0066cc',
  '--palette-entry-selected-color': '#0066cc',
  '--palette-separator-color': '#b8bec7',
  '--palette-border-color': '#b8bec7',
  '--popup-background-color': '#ffffff',
  '--popup-border-color': '#c8ccd2',
  '--popup-entry-title-color': '#374151',
  '--popup-entry-selected-color': '#22242a',
  '--popup-entry-selected-background-color': '#e5e7eb',
  '--popup-disabled-color': '#5f6875',
  '--popup-description-color': '#4b5563',
  '--popup-no-results-color': '#6b7280',
  '--popup-search-border-color': '#7c8592',
  '--popup-search-focus-border-color': '#0066cc',
  '--popup-search-focus-background-color': '#ffffff',
  '--popup-button-background-color': '#ffffff',
  '--popup-button-hover-background-color': '#e9ebee',
} as const;

function enforceLightModelerTheme(modeler: ModelerLike) {
  const canvas = modeler.get('canvas');
  const container = canvas?.getContainer?.() as HTMLElement | undefined;

  if (!container) return () => {};

  container.classList.add('dps-light-modeler');
  container.style.backgroundColor = '#f7f8fa';
  container.style.color = '#22242a';
  container.style.colorScheme = 'light';

  Object.entries(LIGHT_MODELER_TOKENS).forEach(([property, value]) => {
    container.style.setProperty(property, value);
  });

  function findThemeElements<T extends HTMLElement>(
    root: ParentNode,
    selector: string,
  ) {
    const elements = Array.from(root.querySelectorAll<T>(selector));
    if (root instanceof HTMLElement && root.matches(selector)) {
      elements.unshift(root as T);
    }
    return elements;
  }

  function applyLightPopupTheme(root: ParentNode) {
    const popupElements = findThemeElements<HTMLElement>(
      root,
      [
        '.djs-popup',
        '.djs-popup-parent',
        '.djs-popup-header',
        '.djs-popup-body',
        '.djs-popup-results',
      ].join(','),
    );

    popupElements.forEach((element) => {
      element.style.setProperty('background-color', '#ffffff', 'important');
      element.style.setProperty('color', '#22242a', 'important');
      element.style.colorScheme = 'light';
    });

    findThemeElements<HTMLElement>(
      root,
      [
        '.djs-popup-title',
        '.djs-popup-label',
        '.djs-popup-entry-name',
        '.djs-popup-entry-content',
        '.djs-popup-entry-description',
        '.djs-popup-body .entry',
        '.djs-popup-body .entry-header',
      ].join(','),
    ).forEach((element) => {
      element.style.setProperty(
        'color',
        element.closest('.entry.disabled') ? '#5f6875' : '#22242a',
        'important',
      );
      element.style.setProperty('opacity', '1', 'important');
    });

    findThemeElements<HTMLElement>(
      root,
      [
        '.djs-popup [class*="bpmn-icon"]',
        '.djs-context-pad [class*="bpmn-icon"]',
        '.djs-palette [class*="bpmn-icon"]',
        '.djs-popup-search-icon',
      ].join(','),
    ).forEach((element) => {
      element.style.setProperty(
        'color',
        element.closest('.entry.disabled') ? '#5f6875' : '#22242a',
        'important',
      );
      element.style.setProperty('opacity', '1', 'important');
      element.style.setProperty('filter', 'none', 'important');
    });

    findThemeElements<HTMLInputElement>(root, '.djs-popup input').forEach(
      (input) => {
        input.style.setProperty('background-color', '#ffffff', 'important');
        input.style.setProperty('color', '#22242a', 'important');
        input.style.setProperty('border-color', '#7c8592', 'important');
        input.style.setProperty('opacity', '1', 'important');
        input.style.colorScheme = 'light';
      },
    );
  }

  applyLightPopupTheme(container);

  const themeObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (node instanceof HTMLElement) {
          applyLightPopupTheme(node);
          if (node.matches('.djs-popup, .djs-popup-parent')) {
            applyLightPopupTheme(container);
          }
        }
      });
    });
  });

  themeObserver.observe(container, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'aria-disabled'],
  });

  const eventBus = modeler.get('eventBus');
  const handlePopupOpened = () => {
    applyLightPopupTheme(container);
    window.requestAnimationFrame(() => {
      applyLightPopupTheme(container);
    });
  };

  eventBus?.on?.('popupMenu.opened', handlePopupOpened);

  return () => {
    themeObserver.disconnect();
    eventBus?.off?.('popupMenu.opened', handlePopupOpened);
  };
}

function normalizeDefinitionId(value: string) {
  return value
    .trim()
    .toLocaleLowerCase('en')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function downloadXml(fileName: string, xml: string) {
  const blob = new Blob([xml], {
    type: 'application/xml;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function saveActiveWorkflowSession(
  projectId: string | null | undefined,
  key: string,
) {
  try {
    if (projectId) {
      localStorage.setItem(
        `dps_bpmn_designer_active_workflow:${projectId}`,
        key,
      );
    }
    localStorage.setItem('dps_bpmn_designer_active_workflow:last', key);
  } catch {
    // Ignore storage errors
  }
}

function getActiveWorkflowSession(
  projectId: string | null | undefined,
): string | null {
  try {
    if (projectId) {
      const perProject = localStorage.getItem(
        `dps_bpmn_designer_active_workflow:${projectId}`,
      );
      if (perProject) return perProject;
    }
    return localStorage.getItem('dps_bpmn_designer_active_workflow:last');
  } catch {
    return null;
  }
}

function clearActiveWorkflowSession(
  projectId: string | null | undefined,
  keyToDelete?: string,
) {
  try {
    if (projectId) {
      const current = localStorage.getItem(
        `dps_bpmn_designer_active_workflow:${projectId}`,
      );
      if (!keyToDelete || current === keyToDelete) {
        localStorage.removeItem(
          `dps_bpmn_designer_active_workflow:${projectId}`,
        );
      }
    }
    const last = localStorage.getItem('dps_bpmn_designer_active_workflow:last');
    if (!keyToDelete || last === keyToDelete) {
      localStorage.removeItem('dps_bpmn_designer_active_workflow:last');
    }
  } catch {
    // Ignore storage errors
  }
}

export const BpmnDesignerSurface: React.FC<BpmnDesignerSurfaceProps> = ({
  project,
  onNotify,
  onProjectUpdated,
}) => {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const propertiesRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const modelerRef = useRef<ModelerLike | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const [definitions, setDefinitions] = useState<DesignerDefinition[]>([]);
  const [taskTypes, setTaskTypes] = useState<string[]>([]);
  const [scenarios, setScenarios] = useState<DesignerScenarioSummary[]>([]);

  const [hasActiveWorkspace, setHasActiveWorkspace] = useState(false);
  const pendingXmlRef = useRef<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newWorkflowName, setNewWorkflowName] = useState('Quy trình Podcast Mới');
  const [newWorkflowId, setNewWorkflowId] = useState('quy-trinh-podcast-moi');
  const [newWorkflowDesc, setNewWorkflowDesc] = useState('');

  const [showSelectExistingModal, setShowSelectExistingModal] = useState(false);
  const [existingModalFilter, setExistingModalFilter] = useState<
    'all' | 'draft' | 'published'
  >('all');
  const [searchExistingTerm, setSearchExistingTerm] = useState('');
  const [selectedExistingWorkflow, setSelectedExistingWorkflow] =
    useState<DesignerDefinition | null>(null);

  const [definitionId, setDefinitionId] = useState('new-workflow');
  const [definitionName, setDefinitionName] = useState('New Workflow');
  const [description, setDescription] = useState('');
  const [draftVersion, setDraftVersion] = useState(1);
  const [basePublishedVersion, setBasePublishedVersion] = useState<
    number | null
  >(null);
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [isArchived, setIsArchived] = useState(false);

  const [isDirty, setIsDirty] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [validation, setValidation] =
    useState<DesignerDefinitionValidation | null>(null);
  const [, setSelectedScenario] =
    useState<DesignerScenarioSummary | null>(null);

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [pendingSwitchAction, setPendingSwitchAction] = useState<
    (() => void) | null
  >(null);

  const [publishSuccessDialog, setPublishSuccessDialog] = useState<{
    definitionId: string;
    version: number;
    name: string;
  } | null>(null);

  const [deleteDialog, setDeleteDialog] = useState<{
    type: 'draft' | 'workflow';
    definitionId: string;
    version?: number;
  } | null>(null);

  const refreshDefinitions = useCallback(async () => {
    const nextDefinitions =
      await window.podcastStudioApi.listDesignerDefinitions();
    setDefinitions(nextDefinitions);
  }, []);

  const getXml = useCallback(async () => {
    const result = await modelerRef.current?.saveXML({
      format: true,
    });
    const xml = String(result?.xml || '').trim();

    if (!xml) {
      throw new Error('Không thể xuất BPMN XML từ Designer.');
    }

    return xml;
  }, []);

  const importXml = useCallback(
    async (xml: string) => {
      const result = await modelerRef.current?.importXML(xml);
      modelerRef.current?.get('canvas')?.zoom('fit-viewport');
      setValidation(null);

      if (result?.warnings?.length) {
        onNotify(`BPMN đã import với ${result.warnings.length} cảnh báo.`);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    let disposed = false;

    Promise.all([
      window.podcastStudioApi.listDesignerDefinitions(),
      window.podcastStudioApi.listDesignerTaskTypes(),
      window.podcastStudioApi.listDesignerScenarios(),
    ])
      .then(([nextDefinitions, nextTaskTypes, nextScenarios]) => {
        if (disposed) return;
        setDefinitions(nextDefinitions);
        setTaskTypes(nextTaskTypes);
        setScenarios(nextScenarios);

        // 1. Khôi phục workflow session đang mở gần nhất cho dự án này (hoặc toàn cục)
        const savedSessionKey = getActiveWorkflowSession(project?.id);
        let target: DesignerDefinition | undefined;

        if (savedSessionKey) {
          const [type, defId, verStr] = savedSessionKey.split(':');
          const ver = Number(verStr);
          target = nextDefinitions.find((d) => {
            if (type === 'draft') {
              return d.definitionId === defId && d.draftVersion === ver;
            }
            return d.definitionId === defId && d.version === ver;
          });
        }

        // 2. Nếu không tìm thấy theo session key, kiểm tra assigned workflow của project
        if (!target) {
          const assignedDefId = project?.workflowDefinition?.definitionId;
          const assignedDefVer = project?.workflowDefinition?.definitionVersion;

          if (assignedDefId) {
            target =
              nextDefinitions.find(
                (d) =>
                  d.status === 'published' &&
                  d.definitionId === assignedDefId &&
                  d.version === assignedDefVer,
              ) ||
              nextDefinitions.find(
                (d) =>
                  d.definitionId === assignedDefId && d.status === 'published',
              ) ||
              nextDefinitions.find((d) => d.definitionId === assignedDefId);
          }
        }

        if (target) {
          setDefinitionId(target.definitionId);
          setDefinitionName(target.name);
          setDescription(target.description || '');
          setDraftVersion(
            target.status === 'published'
              ? Number(target.version)
              : Number(target.draftVersion),
          );
          setBasePublishedVersion(
            target.status === 'draft'
              ? target.basePublishedVersion ?? null
              : null,
          );
          setStatus(target.status);
          setIsArchived(Boolean(target.isArchived));
          pendingXmlRef.current = target.bpmnSource;
          setHasActiveWorkspace(true);
        }
      })
      .catch((error) => {
        onNotify(
          `Không thể tải BPMN Designer: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });

    return () => {
      disposed = true;
    };
  }, [
    onNotify,
    project?.id,
    project?.workflowDefinition?.definitionId,
    project?.workflowDefinition?.definitionVersion,
  ]);

  useEffect(() => {
    if (
      !hasActiveWorkspace ||
      !canvasRef.current ||
      !propertiesRef.current ||
      modelerRef.current
    ) {
      return;
    }

    const modeler = new BpmnModeler({
      container: canvasRef.current,
      propertiesPanel: {
        parent: propertiesRef.current,
      },
      additionalModules: [
        BpmnPropertiesPanelModule,
        BpmnPropertiesProviderModule,
        DailyPodcastPropertiesProviderModule,
      ],
      moddleExtensions: {
        dps: dailyPodcastModdle,
      },
      dailyPodcastPropertiesProvider: {
        taskTypes,
        scenarios,
        onScenarioSelected: setSelectedScenario,
      },
    }) as unknown as ModelerLike;

    modelerRef.current = modeler;
    const stopLightThemeGuard = enforceLightModelerTheme(modeler);

    const eventBus = modeler.get('eventBus');
    const handleCommandStackChanged = () => {
      setIsDirty(true);
    };
    eventBus?.on?.('commandStack.changed', handleCommandStackChanged);

    const xmlToLoad = pendingXmlRef.current || START_ONLY_BPMN_XML;
    pendingXmlRef.current = null;

    void modeler.importXML(xmlToLoad).then(() => {
      modeler.get('canvas')?.zoom('fit-viewport');
      setIsDirty(false);
    });

    return () => {
      eventBus?.off?.('commandStack.changed', handleCommandStackChanged);
      stopLightThemeGuard();
      modeler.destroy();
      modelerRef.current = null;
    };
  }, [hasActiveWorkspace]);

  useEffect(() => {
    if (!modelerRef.current) return;

    try {
      const provider = modelerRef.current.get(
        'dailyPodcastPropertiesProvider',
      ) as {
        setOptions?: (options: {
          taskTypes: string[];
          scenarios: DesignerScenarioSummary[];
          onScenarioSelected: (
            scenario: DesignerScenarioSummary | null,
          ) => void;
        }) => void;
      } | null;

      provider?.setOptions?.({
        taskTypes,
        scenarios,
        onScenarioSelected: setSelectedScenario,
      });

      const eventBus = modelerRef.current.get('eventBus') as {
        fire?: (event: string, payload?: Record<string, unknown>) => void;
      } | null;

      eventBus?.fire?.('propertiesPanel.providersChanged');

      const selection = modelerRef.current.get('selection') as {
        get?: () => unknown[];
      } | null;
      const selectedElements = selection?.get?.() || [];

      if (selectedElements.length > 0) {
        eventBus?.fire?.('elements.changed', {
          elements: selectedElements,
        });
      }
    } catch {
      // Ignore if services are not yet available
    }
  }, [scenarios, taskTypes]);

  // Click outside to close more menu
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(event.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const doLoadDefinition = useCallback(
    async (definition: DesignerDefinition) => {
      setBusyAction('open');
      try {
        const sessionKey =
          definition.status === 'published'
            ? `published:${definition.definitionId}:${definition.version}`
            : `draft:${definition.definitionId}:${definition.draftVersion}`;
        saveActiveWorkflowSession(project?.id, sessionKey);

        if (definition.status === 'published') {
          setDefinitionId(definition.definitionId);
          setDefinitionName(definition.name);
          setDescription(definition.description || '');
          setDraftVersion(Number(definition.version));
          setBasePublishedVersion(null);
          setStatus('published');
          setIsArchived(Boolean(definition.isArchived));
          await importXml(definition.bpmnSource);
          setIsDirty(false);
          onNotify(
            `Đang xem bản xuất bản ${definition.name} v${definition.version} (Chế độ chỉ đọc).`,
          );
        } else {
          setDefinitionId(definition.definitionId);
          setDefinitionName(definition.name);
          setDescription(definition.description || '');
          setDraftVersion(Number(definition.draftVersion));
          setBasePublishedVersion(definition.basePublishedVersion ?? null);
          setStatus('draft');
          setIsArchived(false);
          await importXml(definition.bpmnSource);
          setIsDirty(false);
        }
      } catch (error) {
        onNotify(error instanceof Error ? error.message : String(error));
      } finally {
        setBusyAction(null);
      }
    },
    [importXml, onNotify, project?.id],
  );

  const confirmSwitchIfNeeded = useCallback(
    (action: () => void) => {
      if (isDirty) {
        setPendingSwitchAction(() => action);
        setShowUnsavedModal(true);
      } else {
        action();
      }
    },
    [isDirty],
  );

  const handleSelectWorkflowKey = useCallback(
    (key: string) => {
      const [type, defId, verStr] = key.split(':');
      const ver = Number(verStr);
      const target = definitions.find((d) => {
        if (type === 'draft') {
          return d.definitionId === defId && d.draftVersion === ver;
        }
        return d.definitionId === defId && d.version === ver;
      });

      if (!target) return;

      confirmSwitchIfNeeded(() => {
        saveActiveWorkflowSession(project?.id, key);
        void doLoadDefinition(target);
      });
    },
    [confirmSwitchIfNeeded, definitions, doLoadDefinition, project?.id],
  );

  const handleNewDefinitionDirectly = useCallback(async () => {
    const id = `workflow-${Date.now()}`;
    setDefinitionId(id);
    setDefinitionName('New Workflow');
    setDescription('');
    setDraftVersion(1);
    setBasePublishedVersion(null);
    setStatus('draft');
    setIsArchived(false);
    setValidation(null);
    setSelectedScenario(null);
    saveActiveWorkflowSession(project?.id, `draft:${id}:1`);
    if (modelerRef.current) {
      await importXml(START_ONLY_BPMN_XML);
      setIsDirty(false);
    } else {
      pendingXmlRef.current = START_ONLY_BPMN_XML;
      setHasActiveWorkspace(true);
    }
  }, [importXml, project?.id]);

  const handleNewDefinition = useCallback(() => {
    confirmSwitchIfNeeded(() => {
      setNewWorkflowName('Quy trình Podcast Mới');
      setNewWorkflowId('quy-trinh-podcast-moi');
      setNewWorkflowDesc('');
      setShowCreateModal(true);
    });
  }, [confirmSwitchIfNeeded]);

  const handleConfirmCreateWorkflow = useCallback(async () => {
    const id = normalizeDefinitionId(newWorkflowId || newWorkflowName);
    if (!id) {
      onNotify('Vui lòng nhập định danh hợp lệ cho workflow.');
      return;
    }
    const xml = START_ONLY_BPMN_XML.replace(
      /id="NewWorkflow"/g,
      `id="${id}"`,
    ).replace(/name="New Workflow"/g, `name="${newWorkflowName.trim()}"`);

    setBusyAction('create');
    try {
      const saved = await window.podcastStudioApi.saveDesignerDefinitionDraft({
        definitionId: id,
        draftVersion: 1,
        name: newWorkflowName.trim() || 'New Workflow',
        description: newWorkflowDesc.trim(),
        bpmnXml: xml,
        basePublishedVersion: null,
      });

      setDefinitionId(saved.definitionId);
      setDefinitionName(saved.name);
      setDescription(saved.description || '');
      setDraftVersion(Number(saved.draftVersion));
      setBasePublishedVersion(null);
      setStatus('draft');
      setIsArchived(false);
      setValidation(null);
      setSelectedScenario(null);
      setShowCreateModal(false);

      saveActiveWorkflowSession(
        project?.id,
        `draft:${saved.definitionId}:${saved.draftVersion}`,
      );
      await refreshDefinitions();

      if (modelerRef.current) {
        await importXml(xml);
        setIsDirty(false);
      } else {
        pendingXmlRef.current = xml;
        setHasActiveWorkspace(true);
      }
      onNotify(`Đã tạo bản nháp workflow "${saved.name}".`);
    } catch (error) {
      onNotify(
        `Không thể tạo workflow: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [
    importXml,
    newWorkflowDesc,
    newWorkflowId,
    newWorkflowName,
    onNotify,
    project?.id,
    refreshDefinitions,
  ]);

  const handleConfirmSelectExisting = useCallback(async () => {
    if (!selectedExistingWorkflow) return;
    setBusyAction('assign');
    try {
      if (selectedExistingWorkflow.status === 'published') {
        if (project) {
          const res = await window.podcastStudioApi.setProjectWorkflowAssignment(
            project.id,
            selectedExistingWorkflow.definitionId,
            Number(selectedExistingWorkflow.version),
          );
          if (onProjectUpdated) {
            onProjectUpdated({
              ...project,
              workflowDefinition: {
                definitionId: res.definitionId,
                definitionVersion: res.definitionVersion,
              },
            });
          }
          onNotify(
            `Đã gán và mở workflow "${selectedExistingWorkflow.name}" v${res.definitionVersion} cho dự án.`,
          );
        }
        setShowSelectExistingModal(false);
        saveActiveWorkflowSession(
          project?.id,
          `published:${selectedExistingWorkflow.definitionId}:${selectedExistingWorkflow.version}`,
        );
        if (modelerRef.current) {
          await doLoadDefinition(selectedExistingWorkflow);
        } else {
          pendingXmlRef.current = selectedExistingWorkflow.bpmnSource;
          setDefinitionId(selectedExistingWorkflow.definitionId);
          setDefinitionName(selectedExistingWorkflow.name);
          setDescription(selectedExistingWorkflow.description || '');
          setDraftVersion(Number(selectedExistingWorkflow.version));
          setBasePublishedVersion(null);
          setStatus('published');
          setIsArchived(Boolean(selectedExistingWorkflow.isArchived));
          setHasActiveWorkspace(true);
        }
      } else {
        // Mở bản nháp (draft)
        setShowSelectExistingModal(false);
        saveActiveWorkflowSession(
          project?.id,
          `draft:${selectedExistingWorkflow.definitionId}:${selectedExistingWorkflow.draftVersion}`,
        );
        if (modelerRef.current) {
          await doLoadDefinition(selectedExistingWorkflow);
        } else {
          pendingXmlRef.current = selectedExistingWorkflow.bpmnSource;
          setDefinitionId(selectedExistingWorkflow.definitionId);
          setDefinitionName(selectedExistingWorkflow.name);
          setDescription(selectedExistingWorkflow.description || '');
          setDraftVersion(Number(selectedExistingWorkflow.draftVersion));
          setBasePublishedVersion(selectedExistingWorkflow.basePublishedVersion ?? null);
          setStatus('draft');
          setIsArchived(false);
          setHasActiveWorkspace(true);
        }
        onNotify(
          `Đã mở bản nháp "${selectedExistingWorkflow.name}" v${selectedExistingWorkflow.draftVersion} để tiếp tục thiết kế.`,
        );
      }
    } catch (error) {
      onNotify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [
    doLoadDefinition,
    onNotify,
    onProjectUpdated,
    project,
    selectedExistingWorkflow,
  ]);

  const handleCreateDraftFromCurrent = useCallback(async () => {
    setBusyAction('create-draft');
    try {
      const draft =
        await window.podcastStudioApi.createDesignerDraftFromPublished({
          definitionId,
          version: draftVersion,
        });
      setDefinitionId(draft.definitionId);
      setDefinitionName(draft.name);
      setDescription(draft.description || '');
      setDraftVersion(Number(draft.draftVersion));
      setBasePublishedVersion(draft.basePublishedVersion ?? null);
      setStatus('draft');
      setIsArchived(false);
      saveActiveWorkflowSession(
        project?.id,
        `draft:${draft.definitionId}:${draft.draftVersion}`,
      );
      await importXml(draft.bpmnSource);
      await refreshDefinitions();
      setIsDirty(false);
      onNotify(
        `Đã tạo bản nháp v${draft.draftVersion} từ bản đã xuất bản v${draft.basePublishedVersion}.`,
      );
    } catch (error) {
      onNotify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [
    definitionId,
    draftVersion,
    importXml,
    onNotify,
    project?.id,
    refreshDefinitions,
  ]);

  const handleValidate = useCallback(async () => {
    setBusyAction('validate');
    try {
      const result =
        await window.podcastStudioApi.validateDesignerDefinition({
          definitionId: normalizeDefinitionId(definitionId),
          version: draftVersion,
          bpmnXml: await getXml(),
        });
      setValidation(result);
      onNotify(
        result.warnings.length
          ? `Workflow hợp lệ với ${result.warnings.length} cảnh báo.`
          : 'Workflow hợp lệ.',
      );
    } catch (error) {
      setValidation(null);
      onNotify(
        `Validation thất bại: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [definitionId, draftVersion, getXml, onNotify]);

  const handleSaveDraft = useCallback(async () => {
    setBusyAction('save');
    try {
      const saved =
        await window.podcastStudioApi.saveDesignerDefinitionDraft({
          definitionId: normalizeDefinitionId(definitionId),
          draftVersion,
          name: definitionName.trim(),
          description: description.trim(),
          bpmnXml: await getXml(),
          basePublishedVersion,
        });
      setDefinitionId(saved.definitionId);
      setDraftVersion(Number(saved.draftVersion));
      setStatus('draft');
      setIsDirty(false);
      saveActiveWorkflowSession(
        project?.id,
        `draft:${saved.definitionId}:${saved.draftVersion}`,
      );
      await refreshDefinitions();
      onNotify(`Đã lưu bản nháp v${saved.draftVersion}.`);
    } catch (error) {
      onNotify(
        `Không thể lưu draft: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [
    basePublishedVersion,
    definitionId,
    definitionName,
    description,
    draftVersion,
    getXml,
    onNotify,
    project?.id,
    refreshDefinitions,
  ]);

  const handlePublish = useCallback(async () => {
    setBusyAction('publish');
    try {
      const saved =
        await window.podcastStudioApi.saveDesignerDefinitionDraft({
          definitionId: normalizeDefinitionId(definitionId),
          draftVersion,
          name: definitionName.trim(),
          description: description.trim(),
          bpmnXml: await getXml(),
          basePublishedVersion,
        });
      const published =
        await window.podcastStudioApi.publishDesignerDefinition({
          definitionId: saved.definitionId,
          draftVersion: Number(saved.draftVersion),
        });
      const pubVersion = Number(published.version) || 1;
      setStatus('published');
      setDraftVersion(pubVersion);
      setIsDirty(false);
      setValidation(null);
      saveActiveWorkflowSession(
        project?.id,
        `published:${published.definitionId}:${pubVersion}`,
      );
      await refreshDefinitions();
      onNotify(
        `Đã xuất bản thành công ${published.name || published.definitionId} v${pubVersion}.`,
      );

      // Mở modal hỏi gán cho Project
      if (project) {
        setPublishSuccessDialog({
          definitionId: published.definitionId,
          version: pubVersion,
          name: published.name || published.definitionId,
        });
      }
    } catch (error) {
      onNotify(
        `Không thể xuất bản: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [
    basePublishedVersion,
    definitionId,
    definitionName,
    description,
    draftVersion,
    getXml,
    onNotify,
    project,
    refreshDefinitions,
  ]);

  const handleConfirmAssignAfterPublish = useCallback(async () => {
    if (!publishSuccessDialog || !project) return;
    setBusyAction('assign');
    try {
      const res = await window.podcastStudioApi.setProjectWorkflowAssignment(
        project.id,
        publishSuccessDialog.definitionId,
        publishSuccessDialog.version,
      );
      if (onProjectUpdated) {
        onProjectUpdated({
          ...project,
          workflowDefinition: {
            definitionId: res.definitionId,
            definitionVersion: res.definitionVersion,
          },
        });
      }
      onNotify(
        `Đã gán thành công Workflow "${publishSuccessDialog.name}" v${publishSuccessDialog.version} cho dự án "${project.name}".`,
      );
      setPublishSuccessDialog(null);
    } catch (error) {
      onNotify(
        `Không thể gán workflow: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [onNotify, onProjectUpdated, project, publishSuccessDialog]);

  const handleAssignToProject = useCallback(async () => {
    if (!project) return;
    setBusyAction('assign');
    try {
      const res = await window.podcastStudioApi.setProjectWorkflowAssignment(
        project.id,
        definitionId,
        draftVersion,
      );
      if (onProjectUpdated) {
        onProjectUpdated({
          ...project,
          workflowDefinition: {
            definitionId: res.definitionId,
            definitionVersion: res.definitionVersion,
          },
        });
      }
      onNotify(
        `Đã gán Workflow "${definitionName}" v${draftVersion} cho dự án "${project.name}".`,
      );
    } catch (error) {
      onNotify(
        `Không thể gán workflow: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [
    definitionId,
    definitionName,
    draftVersion,
    onNotify,
    onProjectUpdated,
    project,
  ]);

  const handleArchiveWorkflow = useCallback(async () => {
    setBusyAction('archive');
    try {
      await window.podcastStudioApi.archiveWorkflow({
        definitionId,
      });
      setIsArchived(true);
      await refreshDefinitions();
      onNotify(`Đã lưu trữ Workflow "${definitionName}".`);
    } catch (error) {
      onNotify(
        `Không thể lưu trữ Workflow: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
      setMoreMenuOpen(false);
    }
  }, [definitionId, definitionName, onNotify, refreshDefinitions]);

  const handleUnarchiveWorkflow = useCallback(async () => {
    setBusyAction('unarchive');
    try {
      await window.podcastStudioApi.unarchiveWorkflow({
        definitionId,
      });
      setIsArchived(false);
      await refreshDefinitions();
      onNotify(`Đã hủy lưu trữ Workflow "${definitionName}".`);
    } catch (error) {
      onNotify(
        `Không thể hủy lưu trữ Workflow: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
      setMoreMenuOpen(false);
    }
  }, [definitionId, definitionName, onNotify, refreshDefinitions]);

  const handleDeleteDraftConfirmed = useCallback(async () => {
    if (!deleteDialog || deleteDialog.type !== 'draft') return;
    setBusyAction('delete-draft');
    try {
      const ver = deleteDialog.version || draftVersion;
      await window.podcastStudioApi.deleteDesignerDraft({
        definitionId: deleteDialog.definitionId,
        draftVersion: ver,
      });
      clearActiveWorkflowSession(
        project?.id,
        `draft:${deleteDialog.definitionId}:${ver}`,
      );
      onNotify(`Đã xóa bản nháp v${ver}.`);
      setDeleteDialog(null);
      await refreshDefinitions();
      await handleNewDefinitionDirectly();
    } catch (error) {
      onNotify(
        `Không thể xóa draft: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [
    deleteDialog,
    draftVersion,
    handleNewDefinitionDirectly,
    onNotify,
    project?.id,
    refreshDefinitions,
  ]);

  const handleDeleteWorkflowConfirmed = useCallback(async () => {
    if (!deleteDialog || deleteDialog.type !== 'workflow') return;
    setBusyAction('delete-workflow');
    try {
      await window.podcastStudioApi.deleteWorkflow({
        definitionId: deleteDialog.definitionId,
      });
      clearActiveWorkflowSession(
        project?.id,
        `published:${deleteDialog.definitionId}:${draftVersion}`,
      );
      onNotify(`Đã xóa vĩnh viễn Workflow "${deleteDialog.definitionId}".`);
      setDeleteDialog(null);
      await refreshDefinitions();
      await handleNewDefinitionDirectly();
    } catch (error) {
      onNotify(
        `Không thể xóa Workflow: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }, [
    deleteDialog,
    draftVersion,
    handleNewDefinitionDirectly,
    onNotify,
    project?.id,
    refreshDefinitions,
  ]);

  const handleImportFile = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;

      try {
        await importXml(await file.text());
        setIsDirty(true);
        onNotify(`Đã import ${file.name}.`);
      } catch (error) {
        onNotify(
          `BPMN XML không hợp lệ: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
    [importXml, onNotify],
  );

  const handleExport = useCallback(async () => {
    setMoreMenuOpen(false);
    try {
      downloadXml(
        `${normalizeDefinitionId(definitionId)}-v${draftVersion}.bpmn`,
        await getXml(),
      );
    } catch (error) {
      onNotify(error instanceof Error ? error.message : String(error));
    }
  }, [definitionId, draftVersion, getXml, onNotify]);

  const executeCommand = useCallback(
    (serviceName: string, method: string, ...args: unknown[]) => {
      const service = modelerRef.current?.get(serviceName);
      service?.[method]?.(...args);
    },
    [],
  );

  const handleDefinitionNameChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setDefinitionName(event.currentTarget.value);
      setIsDirty(true);
    },
    [],
  );

  const handleDefinitionIdChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setDefinitionId(event.currentTarget.value);
      setIsDirty(true);
    },
    [],
  );

  const handleWorkflowSelectChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      handleSelectWorkflowKey(event.target.value);
    },
    [handleSelectWorkflowKey],
  );

  const handleOpenDeleteDraftModal = useCallback(() => {
    setMoreMenuOpen(false);
    setDeleteDialog({
      type: 'draft',
      definitionId,
      version: draftVersion,
    });
  }, [definitionId, draftVersion]);

  const handleOpenDeleteWorkflowModal = useCallback(() => {
    setMoreMenuOpen(false);
    setDeleteDialog({
      type: 'workflow',
      definitionId,
    });
  }, [definitionId]);

  const handleCloseDeleteDialog = useCallback(() => {
    setDeleteDialog(null);
  }, []);

  const handleClosePublishDialog = useCallback(() => {
    setPublishSuccessDialog(null);
  }, []);

  const handleUnsavedDiscard = useCallback(() => {
    setShowUnsavedModal(false);
    setIsDirty(false);
    if (pendingSwitchAction) {
      pendingSwitchAction();
      setPendingSwitchAction(null);
    }
  }, [pendingSwitchAction]);

  const handleUnsavedCancel = useCallback(() => {
    setShowUnsavedModal(false);
    setPendingSwitchAction(null);
  }, []);

  const handleUnsavedSaveAndProceed = useCallback(async () => {
    setShowUnsavedModal(false);
    await handleSaveDraft();
    if (pendingSwitchAction) {
      pendingSwitchAction();
      setPendingSwitchAction(null);
    }
  }, [handleSaveDraft, pendingSwitchAction]);

  const handleImportClick = useCallback(() => {
    setMoreMenuOpen(false);
    confirmSwitchIfNeeded(() => {
      importInputRef.current?.click();
    });
  }, [confirmSwitchIfNeeded]);

  const handleToggleMoreMenu = useCallback(() => {
    setMoreMenuOpen((open) => !open);
  }, []);

  const handleUndo = useCallback(() => {
    executeCommand('commandStack', 'undo');
  }, [executeCommand]);

  const handleRedo = useCallback(() => {
    executeCommand('commandStack', 'redo');
  }, [executeCommand]);

  const handleZoomIn = useCallback(() => {
    executeCommand('zoomScroll', 'stepZoom', 1);
  }, [executeCommand]);

  const handleZoomOut = useCallback(() => {
    executeCommand('zoomScroll', 'stepZoom', -1);
  }, [executeCommand]);

  const handleFitViewport = useCallback(() => {
    executeCommand('canvas', 'zoom', 'fit-viewport');
  }, [executeCommand]);

  const handleOpenCreateModalEmpty = useCallback(() => {
    setNewWorkflowName('Quy trình Podcast Mới');
    setNewWorkflowId('quy-trinh-podcast-moi');
    setNewWorkflowDesc('');
    setShowCreateModal(true);
  }, []);

  const handleOpenSelectExistingModalEmpty = useCallback(() => {
    setSelectedExistingWorkflow(null);
    setSearchExistingTerm('');
    setShowSelectExistingModal(true);
  }, []);

  const handleCloseCreateModal = useCallback(() => {
    setShowCreateModal(false);
  }, []);

  const handleCloseSelectExistingModal = useCallback(() => {
    setShowSelectExistingModal(false);
  }, []);

  const handleNewWorkflowNameChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setNewWorkflowName(e.target.value);
      setNewWorkflowId(normalizeDefinitionId(e.target.value));
    },
    [],
  );

  const handleNewWorkflowIdChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setNewWorkflowId(normalizeDefinitionId(e.target.value));
    },
    [],
  );

  const handleNewWorkflowDescChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setNewWorkflowDesc(e.target.value);
    },
    [],
  );

  const handleSearchExistingTermChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearchExistingTerm(e.target.value);
    },
    [],
  );

  const handleSelectExistingItemClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const defKey = e.currentTarget.dataset.defKey;
      if (!defKey) return;
      const [type, defId, verStr] = defKey.split(':');
      const ver = Number(verStr);
      const found = definitions.find((def) => {
        if (type === 'draft') {
          return def.definitionId === defId && def.draftVersion === ver;
        }
        return def.definitionId === defId && def.version === ver;
      });
      if (found) {
        setSelectedExistingWorkflow(found);
      }
    },
    [definitions],
  );

  const handleFilterAll = useCallback(() => {
    setExistingModalFilter('all');
  }, []);

  const handleFilterDraft = useCallback(() => {
    setExistingModalFilter('draft');
  }, []);

  const handleFilterPublished = useCallback(() => {
    setExistingModalFilter('published');
  }, []);

  const drafts = definitions.filter((d) => d.status === 'draft');
  const published = definitions.filter((d) => d.status === 'published');
  const currentKey =
    status === 'draft'
      ? `draft:${definitionId}:${draftVersion}`
      : `published:${definitionId}:${draftVersion}`;

  const isAssignedToCurrentProject = Boolean(
    project?.workflowDefinition &&
      project.workflowDefinition.definitionId === definitionId &&
      project.workflowDefinition.definitionVersion === draftVersion,
  );

  const renderCreateModal = () => (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent}>
        <div className={styles.modalHeader}>
          <h3>Tạo Workflow mới</h3>
        </div>
        <div className={styles.modalBody}>
          <div className={styles.createModalField}>
            <label>Tên Workflow *</label>
            <input
              type="text"
              className={styles.createModalInput}
              value={newWorkflowName}
              onChange={handleNewWorkflowNameChange}
              placeholder="Ví dụ: Quy trình Podcast Công Nghệ"
            />
          </div>
          <div className={styles.createModalField}>
            <label>Workflow ID *</label>
            <input
              type="text"
              className={styles.createModalInput}
              value={newWorkflowId}
              onChange={handleNewWorkflowIdChange}
              placeholder="ví dụ: quy-trinh-podcast-cong-nghe"
            />
          </div>
          <div className={styles.createModalField}>
            <label>Mô tả (tùy chọn)</label>
            <textarea
              className={styles.createModalInput}
              style={{ minHeight: '60px', resize: 'vertical' }}
              value={newWorkflowDesc}
              onChange={handleNewWorkflowDescChange}
              placeholder="Mô tả mục đích của quy trình..."
            />
          </div>
        </div>
        <div className={styles.modalFooter}>
          <button
            type="button"
            onClick={handleCloseCreateModal}
          >
            Hủy
          </button>
          <button
            type="button"
            className={styles.primaryAction}
            onClick={handleConfirmCreateWorkflow}
          >
            Tạo và Bắt đầu Thiết kế
          </button>
        </div>
      </div>
    </div>
  );

  const filteredExistingList = useMemo(() => {
    return definitions.filter((def) => {
      if (existingModalFilter === 'draft' && def.status !== 'draft') return false;
      if (existingModalFilter === 'published' && def.status !== 'published')
        return false;
      if (!searchExistingTerm.trim()) return true;
      const term = searchExistingTerm.toLowerCase();
      return (
        def.name.toLowerCase().includes(term) ||
        def.definitionId.toLowerCase().includes(term) ||
        (def.description && def.description.toLowerCase().includes(term))
      );
    });
  }, [definitions, existingModalFilter, searchExistingTerm]);

  const renderSelectExistingModal = () => (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} style={{ maxWidth: '580px' }}>
        <div className={styles.modalHeader}>
          <h3>Chọn Workflow từ Thư viện</h3>
        </div>
        <div className={styles.modalBody}>
          <input
            type="text"
            className={styles.selectModalSearch}
            value={searchExistingTerm}
            onChange={handleSearchExistingTermChange}
            placeholder="Tìm kiếm theo tên hoặc ID workflow..."
          />

          <div className={styles.modalFilterTabs}>
            <button
              type="button"
              className={`${styles.modalFilterTab} ${
                existingModalFilter === 'all'
                  ? styles.modalFilterTabActive
                  : ''
              }`}
              onClick={handleFilterAll}
            >
              Tất cả ({definitions.length})
            </button>
            <button
              type="button"
              className={`${styles.modalFilterTab} ${
                existingModalFilter === 'draft'
                  ? styles.modalFilterTabActive
                  : ''
              }`}
              onClick={handleFilterDraft}
            >
              Bản nháp ({drafts.length})
            </button>
            <button
              type="button"
              className={`${styles.modalFilterTab} ${
                existingModalFilter === 'published'
                  ? styles.modalFilterTabActive
                  : ''
              }`}
              onClick={handleFilterPublished}
            >
              Đã xuất bản ({published.length})
            </button>
          </div>

          <div className={styles.selectWorkflowList}>
            {filteredExistingList.length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: '24px',
                  color: '#94a3b8',
                  fontSize: '13px',
                }}
              >
                Không tìm thấy Workflow nào phù hợp.
              </div>
            ) : (
              filteredExistingList.map((def) => {
                const itemKey =
                  def.status === 'draft'
                    ? `draft:${def.definitionId}:${def.draftVersion}`
                    : `pub:${def.definitionId}:${def.version}`;
                const isSelected =
                  def.status === 'draft'
                    ? selectedExistingWorkflow?.status === 'draft' &&
                      selectedExistingWorkflow?.definitionId ===
                        def.definitionId &&
                      selectedExistingWorkflow?.draftVersion ===
                        def.draftVersion
                    : selectedExistingWorkflow?.status === 'published' &&
                      selectedExistingWorkflow?.definitionId ===
                        def.definitionId &&
                      selectedExistingWorkflow?.version === def.version;

                return (
                  <div
                    key={itemKey}
                    data-def-key={itemKey}
                    className={`${styles.selectWorkflowItem} ${
                      isSelected ? styles.selectedItem : ''
                    }`}
                    onClick={handleSelectExistingItemClick}
                    style={{
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '13.5px',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                        }}
                      >
                        <span>{def.name}</span>
                        {def.status === 'draft' ? (
                          <span
                            style={{
                              fontSize: '11px',
                              padding: '1px 6px',
                              borderRadius: '4px',
                              background: 'rgba(245, 158, 11, 0.2)',
                              color: '#f59e0b',
                              border: '1px solid rgba(245, 158, 11, 0.4)',
                            }}
                          >
                            Draft v{def.draftVersion}
                          </span>
                        ) : (
                          <span
                            style={{
                              fontSize: '11px',
                              padding: '1px 6px',
                              borderRadius: '4px',
                              background: 'rgba(59, 130, 246, 0.2)',
                              color: '#60a5fa',
                              border: '1px solid rgba(59, 130, 246, 0.4)',
                            }}
                          >
                            v{def.version}
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: '11.5px',
                          color: '#94a3b8',
                          marginTop: '3px',
                        }}
                      >
                        ID: {def.definitionId}
                        {def.description ? ` • ${def.description}` : ''}
                      </div>
                    </div>
                    {isSelected && (
                      <CheckCircle2 size={16} color="#6f8cff" />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
        <div className={styles.modalFooter}>
          <button
            type="button"
            onClick={handleCloseSelectExistingModal}
          >
            Hủy
          </button>
          <button
            type="button"
            className={styles.primaryAction}
            disabled={!selectedExistingWorkflow || busyAction !== null}
            onClick={handleConfirmSelectExisting}
          >
            {selectedExistingWorkflow?.status === 'draft'
              ? 'Mở bản nháp để tiếp tục thiết kế'
              : 'Gán cho dự án & Mở'}
          </button>
        </div>
      </div>
    </div>
  );

  if (!hasActiveWorkspace) {
    return (
      <section className={styles.surface}>
        <div className={styles.emptyStateContainer}>
          <div className={styles.emptyStateBox}>
            <div className={styles.emptyStateIcon}>
              <Workflow size={32} strokeWidth={2} />
            </div>
            <h3 className={styles.emptyStateTitle}>
              Dự án chưa gán BPMN Workflow
            </h3>
            <p className={styles.emptyStateDesc}>
              Dự án này chưa được gán Workflow để thực thi sản xuất podcast. Bạn có thể tạo một quy trình mới từ đầu (với Start Event) hoặc chọn một Workflow đã xuất bản từ thư viện để bắt đầu.
            </p>
            <div className={styles.emptyStateActions}>
              <button
                type="button"
                className={styles.emptyPrimaryButton}
                onClick={handleOpenCreateModalEmpty}
              >
                <FilePlus2 size={16} />
                <span>Tạo mới Workflow</span>
              </button>
              <button
                type="button"
                className={styles.emptySecondaryButton}
                onClick={handleOpenSelectExistingModalEmpty}
              >
                <FolderOpen size={16} />
                <span>Chọn Workflow có sẵn</span>
              </button>
            </div>
          </div>
        </div>

        {showCreateModal && renderCreateModal()}
        {showSelectExistingModal && renderSelectExistingModal()}
      </section>
    );
  }

  return (
    <section className={styles.surface}>
      <header className={styles.toolbar}>
        <div className={styles.leftGroup}>
          <div className={styles.selectorWrapper}>
            <label className={styles.selectorLabel}>Workflow:</label>
            <select
              className={styles.workflowSelect}
              value={currentKey}
              onChange={handleWorkflowSelectChange}
              disabled={busyAction !== null}
            >
              <optgroup label="Bản nháp (Drafts)">
                {drafts.map((d) => (
                  <option
                    key={`draft:${d.definitionId}:${d.draftVersion}`}
                    value={`draft:${d.definitionId}:${d.draftVersion}`}
                  >
                    {d.name} [Draft v{d.draftVersion}]
                  </option>
                ))}
              </optgroup>
              <optgroup label="Đã xuất bản (Published)">
                {published.map((p) => {
                  const isAssigned =
                    project?.workflowDefinition?.definitionId ===
                      p.definitionId &&
                    project?.workflowDefinition?.definitionVersion ===
                      p.version;
                  return (
                    <option
                      key={`published:${p.definitionId}:${p.version}`}
                      value={`published:${p.definitionId}:${p.version}`}
                    >
                      {p.name} [v{p.version}]
                      {p.isArchived ? ' (Lưu trữ)' : ''}
                      {isAssigned ? ' ⭐ (Đang gán)' : ''}
                    </option>
                  );
                })}
              </optgroup>
            </select>
          </div>

          <div className={styles.workflowMeta}>
            <input
              className={styles.nameInput}
              value={definitionName}
              onChange={handleDefinitionNameChange}
              placeholder="Tên Workflow"
              disabled={status === 'published' || busyAction !== null}
              aria-label="Tên Workflow"
            />
            <input
              className={styles.idInput}
              value={definitionId}
              onChange={handleDefinitionIdChange}
              placeholder="Workflow ID"
              disabled={status === 'published' || busyAction !== null}
              aria-label="Workflow ID"
            />
            <span
              className={
                status === 'published'
                  ? styles.publishedBadge
                  : styles.draftBadge
              }
            >
              {status === 'published'
                ? `PUBLISHED v${draftVersion}`
                : `DRAFT v${draftVersion}`}
              {isDirty ? ' • Chưa lưu' : ''}
            </span>
            {isAssignedToCurrentProject && (
              <span
                className={styles.assignedBadge}
                title="Workflow này đang được gán cho dự án hiện tại"
              >
                Đang gán cho dự án
              </span>
            )}
          </div>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            onClick={handleNewDefinition}
            disabled={busyAction !== null}
            title="Tạo Workflow mới (Start-only)"
          >
            <FilePlus2 size={14} /> Mới
          </button>

          {status === 'draft' ? (
            <>
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={busyAction !== null}
                title="Lưu bản nháp"
              >
                <Save size={14} /> Lưu nháp
              </button>
              <button
                type="button"
                onClick={handleValidate}
                disabled={busyAction !== null}
                title="Kiểm tra hợp lệ"
              >
                <CheckCircle2 size={14} /> Kiểm tra
              </button>
              <button
                type="button"
                className={styles.primaryAction}
                onClick={handlePublish}
                disabled={busyAction !== null}
                title="Xuất bản phiên bản này"
              >
                <Send size={14} /> Xuất bản
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleCreateDraftFromCurrent}
              disabled={busyAction !== null}
              title="Tạo bản nháp mới từ phiên bản này để chỉnh sửa"
            >
              <GitBranch size={14} /> Sửa bản này
            </button>
          )}

          <div className={styles.moreMenuWrapper} ref={moreMenuRef}>
            <button
              type="button"
              onClick={handleToggleMoreMenu}
              disabled={busyAction !== null}
            >
              <MoreVertical size={14} /> Thao tác
            </button>
            {moreMenuOpen && (
              <div className={styles.moreMenuDropdown}>
                {status === 'published' &&
                  project &&
                  !isAssignedToCurrentProject &&
                  !isArchived && (
                    <button type="button" onClick={handleAssignToProject}>
                      <CheckCircle2 size={14} /> Gán cho dự án &quot;
                      {project.name}&quot;
                    </button>
                  )}
                <button type="button" onClick={handleImportClick}>
                  <Upload size={14} /> Nhập BPMN XML
                </button>
                <button type="button" onClick={handleExport}>
                  <Download size={14} /> Xuất BPMN XML
                </button>
                {status === 'draft' && (
                  <button
                    type="button"
                    className={styles.dangerItem}
                    onClick={handleOpenDeleteDraftModal}
                  >
                    <Trash2 size={14} /> Xóa bản nháp này
                  </button>
                )}
                {status === 'published' && (
                  <>
                    {isArchived ? (
                      <button
                        type="button"
                        onClick={handleUnarchiveWorkflow}
                      >
                        <ArchiveRestore size={14} /> Bỏ lưu trữ Workflow
                      </button>
                    ) : (
                      <button type="button" onClick={handleArchiveWorkflow}>
                        <Archive size={14} /> Lưu trữ Workflow
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.dangerItem}
                      onClick={handleOpenDeleteWorkflowModal}
                    >
                      <Trash2 size={14} /> Xóa vĩnh viễn Workflow
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <input
            ref={importInputRef}
            hidden
            type="file"
            accept=".bpmn,.xml,application/xml,text/xml"
            onChange={handleImportFile}
          />
        </div>
      </header>

      <div className={styles.content}>
        <main className={styles.modeler}>
          <div className={styles.canvasTools}>
            <button type="button" title="Undo" onClick={handleUndo}>
              <Undo2 size={15} />
            </button>
            <button type="button" title="Redo" onClick={handleRedo}>
              <Redo2 size={15} />
            </button>
            <button type="button" title="Zoom in" onClick={handleZoomIn}>
              <ZoomIn size={15} />
            </button>
            <button type="button" title="Zoom out" onClick={handleZoomOut}>
              <ZoomOut size={15} />
            </button>
            <button
              type="button"
              title="Fit viewport"
              onClick={handleFitViewport}
            >
              <Maximize2 size={15} />
            </button>
          </div>
          <div ref={canvasRef} className={styles.canvas} />
          {validation && (
            <div className={styles.validation}>
              <CheckCircle2 size={14} />
              Valid · {validation.activities?.length || 0} Activities
              {validation.warnings.length > 0 &&
                ` · ${validation.warnings.length} cảnh báo`}
            </div>
          )}
        </main>

        <aside
          ref={propertiesRef}
          className={styles.properties}
          aria-label="BPMN properties panel"
        />
      </div>

      {/* Modal: Cảnh báo Unsaved Changes */}
      {showUnsavedModal && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h3>Thay đổi chưa được lưu</h3>
            </div>
            <div className={styles.modalBody}>
              Workflow hiện tại đang có các thay đổi chưa được lưu vào bản
              nháp. Bạn có muốn lưu lại trước khi chuyển không?
            </div>
            <div className={styles.modalFooter}>
              <button type="button" onClick={handleUnsavedCancel}>
                Hủy
              </button>
              <button type="button" onClick={handleUnsavedDiscard}>
                Bỏ qua thay đổi
              </button>
              <button
                type="button"
                className={styles.primaryAction}
                onClick={handleUnsavedSaveAndProceed}
              >
                Lưu bản nháp
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Gán Workflow sau khi Publish */}
      {publishSuccessDialog && project && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h3>Xuất bản thành công</h3>
            </div>
            <div className={styles.modalBody}>
              Workflow <strong>{publishSuccessDialog.name}</strong> (v
              {publishSuccessDialog.version}) đã được xuất bản thành công!
              <br />
              <br />
              Bạn có muốn gán Workflow này cho dự án hiện tại (
              <strong>{project.name}</strong>) ngay bây giờ không?
            </div>
            <div className={styles.modalFooter}>
              <button type="button" onClick={handleClosePublishDialog}>
                Để sau
              </button>
              <button
                type="button"
                className={styles.primaryAction}
                onClick={handleConfirmAssignAfterPublish}
              >
                Gán cho dự án
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Xác nhận xóa Draft hoặc Workflow */}
      {deleteDialog && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalContent}>
            <div className={styles.modalHeader}>
              <h3>
                {deleteDialog.type === 'draft'
                  ? 'Xác nhận xóa bản nháp'
                  : 'Xác nhận xóa vĩnh viễn Workflow'}
              </h3>
            </div>
            <div className={styles.modalBody}>
              {deleteDialog.type === 'draft' ? (
                <>
                  Bạn có chắc chắn muốn xóa bản nháp v{deleteDialog.version} của
                  Workflow <strong>{deleteDialog.definitionId}</strong>? Thao
                  tác này không ảnh hưởng đến các phiên bản đã xuất bản.
                </>
              ) : (
                <>
                  Bạn có chắc chắn muốn xóa vĩnh viễn Workflow{' '}
                  <strong>{deleteDialog.definitionId}</strong>?
                  <br />
                  <br />
                  Lưu ý: Thao tác này chỉ thực hiện được nếu Workflow chưa từng
                  được chạy và không có dự án nào đang gán. Nếu có dữ liệu, hãy
                  chọn <strong>Lưu trữ (Archive)</strong> thay vì xóa.
                </>
              )}
            </div>
            <div className={styles.modalFooter}>
              <button type="button" onClick={handleCloseDeleteDialog}>
                Hủy
              </button>
              <button
                type="button"
                className={styles.dangerItem}
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  background: '#dc2626',
                  color: '#fff',
                  border: 'none',
                }}
                onClick={
                  deleteDialog.type === 'draft'
                    ? handleDeleteDraftConfirmed
                    : handleDeleteWorkflowConfirmed
                }
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Render Modals khi đang ở active workspace */}
      {showCreateModal && renderCreateModal()}
      {showSelectExistingModal && renderSelectExistingModal()}
    </section>
  );
};
