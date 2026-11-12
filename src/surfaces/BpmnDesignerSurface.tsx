import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import {
  BpmnPropertiesPanelModule,
  BpmnPropertiesProviderModule,
} from 'bpmn-js-properties-panel';
import {
  CheckCircle2,
  Download,
  FilePlus2,
  Maximize2,
  Redo2,
  Save,
  Send,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DesignerDefinition,
  DesignerDefinitionValidation,
  DesignerScenarioSummary,
} from '../types';
import dailyPodcastModdle from '../bpmn/dailyPodcastModdle';
import DailyPodcastPropertiesProviderModule from '../bpmn/dailyPodcastPropertiesProvider';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '@bpmn-io/properties-panel/dist/assets/properties-panel.css';
import styles from './BpmnDesignerSurface.module.css';

const EMPTY_BPMN_XML = `<?xml version="1.0" encoding="UTF-8"?>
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
    <bpmn:startEvent id="StartEvent_1" name="Start">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:endEvent id="EndEvent_1" name="End">
      <bpmn:incoming>Flow_1</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="EndEvent_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="NewWorkflow">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="180" y="160" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_1_di" bpmnElement="EndEvent_1">
        <dc:Bounds x="360" y="160" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="216" y="178" />
        <di:waypoint x="360" y="178" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

interface BpmnDesignerSurfaceProps {
  onNotify: (message: string) => void;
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

function enforceLightModelerTheme(
  modeler: ModelerLike,
) {
  const canvas = modeler.get('canvas');
  const container = canvas?.getContainer?.() as
    | HTMLElement
    | undefined;

  if (!container) return () => {};

  container.classList.add('dps-light-modeler');
  container.style.backgroundColor = '#f7f8fa';
  container.style.color = '#22242a';
  container.style.colorScheme = 'light';

  Object.entries(LIGHT_MODELER_TOKENS).forEach(
    ([property, value]) => {
      container.style.setProperty(property, value);
    },
  );

  function findThemeElements<T extends HTMLElement>(
    root: ParentNode,
    selector: string,
  ) {
    const elements = Array.from(
      root.querySelectorAll<T>(selector),
    );

    if (
      root instanceof HTMLElement &&
      root.matches(selector)
    ) {
      elements.unshift(root as T);
    }

    return elements;
  }

  function applyLightPopupTheme(root: ParentNode) {
    const popupElements =
      findThemeElements<HTMLElement>(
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
      element.style.setProperty(
        'background-color',
        '#ffffff',
        'important',
      );
      element.style.setProperty(
        'color',
        '#22242a',
        'important',
      );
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
      )
      .forEach((element) => {
        element.style.setProperty(
          'color',
          element.closest('.entry.disabled')
            ? '#5f6875'
            : '#22242a',
          'important',
        );
        element.style.setProperty(
          'opacity',
          '1',
          'important',
        );
      });

    findThemeElements<HTMLElement>(
      root,
        [
          '.djs-popup [class*="bpmn-icon"]',
          '.djs-context-pad [class*="bpmn-icon"]',
          '.djs-palette [class*="bpmn-icon"]',
          '.djs-popup-search-icon',
        ].join(','),
      )
      .forEach((element) => {
        element.style.setProperty(
          'color',
          element.closest('.entry.disabled')
            ? '#5f6875'
            : '#22242a',
          'important',
        );
        element.style.setProperty(
          'opacity',
          '1',
          'important',
        );
        element.style.setProperty(
          'filter',
          'none',
          'important',
        );
      });

    findThemeElements<HTMLInputElement>(
      root,
        '.djs-popup input',
      )
      .forEach((input) => {
        input.style.setProperty(
          'background-color',
          '#ffffff',
          'important',
        );
        input.style.setProperty(
          'color',
          '#22242a',
          'important',
        );
        input.style.setProperty(
          'border-color',
          '#7c8592',
          'important',
        );
        input.style.setProperty(
          'opacity',
          '1',
          'important',
        );
        input.style.colorScheme = 'light';
      });
  }

  applyLightPopupTheme(container);

  const themeObserver = new MutationObserver(
    (mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) {
            applyLightPopupTheme(node);

            if (
              node.matches(
                '.djs-popup, .djs-popup-parent',
              )
            ) {
              applyLightPopupTheme(container);
            }
          }
        });
      });
    },
  );

  themeObserver.observe(container, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'class',
      'style',
      'aria-disabled',
    ],
  });

  const eventBus = modeler.get('eventBus');
  const handlePopupOpened = () => {
    applyLightPopupTheme(container);
    window.requestAnimationFrame(() => {
      applyLightPopupTheme(container);
    });
  };

  eventBus?.on?.(
    'popupMenu.opened',
    handlePopupOpened,
  );

  return () => {
    themeObserver.disconnect();
    eventBus?.off?.(
      'popupMenu.opened',
      handlePopupOpened,
    );
  };
}

function normalizeDefinitionId(value: string) {
  return value
    .trim()
    .toLocaleLowerCase('en')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function downloadXml(
  fileName: string,
  xml: string,
) {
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

export const BpmnDesignerSurface: React.FC<
  BpmnDesignerSurfaceProps
> = ({ onNotify }) => {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const propertiesRef = useRef<HTMLDivElement | null>(
    null,
  );
  const importInputRef =
    useRef<HTMLInputElement | null>(null);
  const modelerRef = useRef<ModelerLike | null>(null);
  const [definitions, setDefinitions] = useState<
    DesignerDefinition[]
  >([]);
  const [scenarios, setScenarios] = useState<
    DesignerScenarioSummary[]
  >([]);
  const [taskTypes, setTaskTypes] = useState<string[]>(
    [],
  );
  const [definitionId, setDefinitionId] =
    useState('new-workflow');
  const [definitionName, setDefinitionName] =
    useState('New Workflow');
  const [description, setDescription] = useState('');
  const [draftVersion, setDraftVersion] = useState(1);
  const [basePublishedVersion, setBasePublishedVersion] =
    useState<number | null>(null);
  const [status, setStatus] = useState<
    'draft' | 'published'
  >('draft');
  const [busyAction, setBusyAction] =
    useState<string | null>(null);
  const [validation, setValidation] =
    useState<DesignerDefinitionValidation | null>(null);
  const [selectedScenario, setSelectedScenario] =
    useState<DesignerScenarioSummary | null>(null);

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
      throw new Error(
        'Không thể xuất BPMN XML từ Designer.',
      );
    }

    return xml;
  }, []);

  const importXml = useCallback(
    async (xml: string) => {
      const result =
        await modelerRef.current?.importXML(xml);
      modelerRef.current
        ?.get('canvas')
        ?.zoom('fit-viewport');
      setValidation(null);

      if (result?.warnings?.length) {
        onNotify(
          `BPMN đã import với ${result.warnings.length} cảnh báo.`,
        );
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
      .then(
        ([
          nextDefinitions,
          nextTaskTypes,
          nextScenarios,
        ]) => {
          if (disposed) return;
          setDefinitions(nextDefinitions);
          setTaskTypes(nextTaskTypes);
          setScenarios(nextScenarios);
        },
      )
      .catch((error) => {
        onNotify(
          `Không thể tải BPMN Designer: ${
            error instanceof Error
              ? error.message
              : String(error)
          }`,
        );
      });

    return () => {
      disposed = true;
    };
  }, [onNotify]);

  useEffect(() => {
    if (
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
    const stopLightThemeGuard =
      enforceLightModelerTheme(modeler);
    void modeler.importXML(EMPTY_BPMN_XML).then(() => {
      modeler.get('canvas')?.zoom('fit-viewport');
    });

    return () => {
      stopLightThemeGuard();
      modeler.destroy();
      modelerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!modelerRef.current) return;

    try {
      const provider =
        modelerRef.current.get(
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

      const eventBus = modelerRef.current.get(
        'eventBus',
      ) as {
        fire?: (
          event: string,
          payload?: Record<string, unknown>,
        ) => void;
      } | null;

      eventBus?.fire?.('propertiesPanel.providersChanged');

      const selection = modelerRef.current.get(
        'selection',
      ) as {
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

  async function handleNewDefinition() {
    const id = `workflow-${Date.now()}`;
    setDefinitionId(id);
    setDefinitionName('New Workflow');
    setDescription('');
    setDraftVersion(1);
    setBasePublishedVersion(null);
    setStatus('draft');
    setValidation(null);
    setSelectedScenario(null);
    await importXml(EMPTY_BPMN_XML);
  }

  async function handleOpenDefinition(
    definition: DesignerDefinition,
  ) {
    setBusyAction('open');

    try {
      if (definition.status === 'published') {
        const draft =
          await window.podcastStudioApi.createDesignerDraftFromPublished(
            {
              definitionId: definition.definitionId,
              version: Number(definition.version),
            },
          );
        setDefinitionId(draft.definitionId);
        setDefinitionName(draft.name);
        setDescription(draft.description);
        setDraftVersion(Number(draft.draftVersion));
        setBasePublishedVersion(
          draft.basePublishedVersion ?? null,
        );
        setStatus('draft');
        await importXml(draft.bpmnSource);
        await refreshDefinitions();
        onNotify(
          `Đã tạo draft v${draft.draftVersion} từ published v${definition.version}.`,
        );
        return;
      }

      setDefinitionId(definition.definitionId);
      setDefinitionName(definition.name);
      setDescription(definition.description);
      setDraftVersion(Number(definition.draftVersion));
      setBasePublishedVersion(
        definition.basePublishedVersion ?? null,
      );
      setStatus('draft');
      await importXml(definition.bpmnSource);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : String(error),
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleValidate() {
    setBusyAction('validate');

    try {
      const result =
        await window.podcastStudioApi.validateDesignerDefinition(
          {
            definitionId:
              normalizeDefinitionId(definitionId),
            version: draftVersion,
            bpmnXml: await getXml(),
          },
        );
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
          error instanceof Error
            ? error.message
            : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveDraft() {
    setBusyAction('save');

    try {
      const saved =
        await window.podcastStudioApi.saveDesignerDefinitionDraft(
          {
            definitionId:
              normalizeDefinitionId(definitionId),
            draftVersion,
            name: definitionName.trim(),
            description: description.trim(),
            bpmnXml: await getXml(),
            basePublishedVersion,
          },
        );
      setDefinitionId(saved.definitionId);
      setDraftVersion(Number(saved.draftVersion));
      setStatus('draft');
      await refreshDefinitions();
      onNotify(
        `Đã lưu draft v${saved.draftVersion}.`,
      );
    } catch (error) {
      onNotify(
        `Không thể lưu draft: ${
          error instanceof Error
            ? error.message
            : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePublish() {
    setBusyAction('publish');

    try {
      const saved =
        await window.podcastStudioApi.saveDesignerDefinitionDraft(
          {
            definitionId:
              normalizeDefinitionId(definitionId),
            draftVersion,
            name: definitionName.trim(),
            description: description.trim(),
            bpmnXml: await getXml(),
            basePublishedVersion,
          },
        );
      const published =
        await window.podcastStudioApi.publishDesignerDefinition(
          {
            definitionId: saved.definitionId,
            draftVersion: Number(saved.draftVersion),
          },
        );
      setStatus('published');
      setValidation(null);
      await refreshDefinitions();
      onNotify(
        `Đã publish ${published.definitionId} v${published.version}.`,
      );
    } catch (error) {
      onNotify(
        `Không thể publish: ${
          error instanceof Error
            ? error.message
            : String(error)
        }`,
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportFile(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      await importXml(await file.text());
      onNotify(`Đã import ${file.name}.`);
    } catch (error) {
      onNotify(
        `BPMN XML không hợp lệ: ${
          error instanceof Error
            ? error.message
            : String(error)
        }`,
      );
    }
  }

  async function handleExport() {
    try {
      downloadXml(
        `${normalizeDefinitionId(definitionId)}-v${draftVersion}.bpmn`,
        await getXml(),
      );
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : String(error),
      );
    }
  }

  function executeCommand(
    serviceName: string,
    method: string,
    ...args: unknown[]
  ) {
    const service =
      modelerRef.current?.get(serviceName);
    service?.[method]?.(...args);
  }

  function handleDefinitionNameChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setDefinitionName(event.currentTarget.value);
  }

  function handleDefinitionIdChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setDefinitionId(event.currentTarget.value);
  }

  function handleDescriptionChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setDescription(event.currentTarget.value);
  }

  function handleImportClick() {
    importInputRef.current?.click();
  }

  function handleDefinitionClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const definitionKey =
      event.currentTarget.dataset.definitionKey;
    const definition = definitions.find(
      (candidate) =>
        `${candidate.definitionId}:${
          candidate.status
        }:${
          candidate.version ??
          candidate.draftVersion
        }` === definitionKey,
    );

    if (definition) {
      void handleOpenDefinition(definition);
    }
  }

  function handleUndo() {
    executeCommand('commandStack', 'undo');
  }

  function handleRedo() {
    executeCommand('commandStack', 'redo');
  }

  function handleZoomIn() {
    executeCommand('zoomScroll', 'stepZoom', 1);
  }

  function handleZoomOut() {
    executeCommand('zoomScroll', 'stepZoom', -1);
  }

  function handleFitViewport() {
    executeCommand(
      'canvas',
      'zoom',
      'fit-viewport',
    );
  }

  return (
    <section className={styles.surface}>
      <header className={styles.toolbar}>
        <div className={styles.identity}>
          <input
            className={styles.nameInput}
            value={definitionName}
            onChange={handleDefinitionNameChange}
            aria-label="Definition name"
            disabled={status === 'published'}
          />
          <div className={styles.definitionMeta}>
            <input
              value={definitionId}
              onChange={handleDefinitionIdChange}
              aria-label="Definition ID"
              disabled={status === 'published'}
            />
            <span>
              {status === 'draft' ? 'DRAFT' : 'PUBLISHED'} v
              {draftVersion}
            </span>
          </div>
        </div>

        <div className={styles.actions}>
          <button type="button" onClick={handleNewDefinition}>
            <FilePlus2 size={14} /> New
          </button>
          <button
            type="button"
            onClick={handleImportClick}
          >
            <Upload size={14} /> Import
          </button>
          <button type="button" onClick={handleExport}>
            <Download size={14} /> Export
          </button>
          <button
            type="button"
            onClick={handleValidate}
            disabled={busyAction !== null}
          >
            <CheckCircle2 size={14} /> Validate
          </button>
          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={
              busyAction !== null ||
              status === 'published'
            }
          >
            <Save size={14} /> Save Draft
          </button>
          <button
            type="button"
            className={styles.primaryAction}
            onClick={handlePublish}
            disabled={
              busyAction !== null ||
              status === 'published'
            }
          >
            <Send size={14} /> Publish
          </button>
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
        <aside className={styles.library}>
          <h2>Definitions</h2>
          <textarea
            value={description}
            onChange={handleDescriptionChange}
            placeholder="Mô tả Definition"
            disabled={status === 'published'}
          />
          <div className={styles.definitionList}>
            {definitions.map((definition) => (
              <button
                type="button"
                key={`${definition.definitionId}-${
                  definition.status
                }-${
                  definition.version ??
                  definition.draftVersion
                }`}
                data-definition-key={`${
                  definition.definitionId
                }:${definition.status}:${
                  definition.version ??
                  definition.draftVersion
                }`}
                className={
                  definition.definitionId ===
                    definitionId &&
                  definition.status === status
                    ? styles.activeDefinition
                    : ''
                }
                onClick={handleDefinitionClick}
              >
                <strong>{definition.name}</strong>
                <span>
                  {definition.status} v
                  {definition.version ??
                    definition.draftVersion}
                </span>
              </button>
            ))}
          </div>
          {selectedScenario && (
            <div className={styles.scenarioSummary}>
              <h3>{selectedScenario.name}</h3>
              <span>
                {selectedScenario.promptCount} prompts
              </span>
              {selectedScenario.variables.map(
                (variable) => (
                  <div key={variable.name}>
                    <code>{variable.name}</code>
                    <span>
                      {variable.type}
                      {variable.required
                        ? ' · required'
                        : ''}
                    </span>
                  </div>
                ),
              )}
            </div>
          )}
        </aside>

        <main className={styles.modeler}>
          <div className={styles.canvasTools}>
            <button
              type="button"
              title="Undo"
              onClick={handleUndo}
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              title="Redo"
              onClick={handleRedo}
            >
              <Redo2 size={15} />
            </button>
            <button
              type="button"
              title="Zoom in"
              onClick={handleZoomIn}
            >
              <ZoomIn size={15} />
            </button>
            <button
              type="button"
              title="Zoom out"
              onClick={handleZoomOut}
            >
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
          <div
            ref={canvasRef}
            className={styles.canvas}
          />
          {validation && (
            <div className={styles.validation}>
              <CheckCircle2 size={14} />
              Valid · {validation.serviceTasks.length}{' '}
              Service Tasks
              {validation.warnings.length > 0 &&
                ` · ${validation.warnings.length} warnings`}
            </div>
          )}
        </main>

        <aside
          ref={propertiesRef}
          className={styles.properties}
          aria-label="BPMN properties panel"
        />
      </div>
    </section>
  );
};
