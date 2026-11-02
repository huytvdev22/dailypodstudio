import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GripVertical,
  CheckCircle2,
  Plus,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import {
  ConfigsData,
  ProjectData,
  ProjectTaskInputMapping,
  ProjectTaskInputSource,
  ProjectWorkflowConfig,
  ProjectWorkflowTask,
  ScenarioTemplate,
  WorkflowTemplate,
} from '../types';
import {
  createProjectWorkflowTask,
  extractScenarioVariables,
  fuzzySearchScenario,
  normalizeScenarioTemplates,
} from '../workflow-utils';
import { Button } from './Button';

export interface WorkflowConfiguratorProps {
  configs: ConfigsData | null;
  project: ProjectData;
  onProjectUpdated: (project: ProjectData) => void;
  onNotify: (message: string) => void;
}

const cloneWorkflow = (
  workflow?: ProjectWorkflowConfig,
): ProjectWorkflowConfig => ({
  templateId: workflow?.templateId,
  templateName: workflow?.templateName,
  variableDefinitions: {
    ...(workflow?.variableDefinitions || {}),
  },
  variables: {
    ...(workflow?.variables || {}),
  },
  files: {
    ...(workflow?.files || {}),
  },
  tasks: [...(workflow?.tasks || [])]
    .map((task) => ({
      ...task,
      tags: [...(task.tags || [])],
      inputMappings: { ...task.inputMappings },
      outputs: { ...task.outputs },
    }))
    .sort((left, right) => left.order - right.order),
});

const sourceLabels: Record<ProjectTaskInputSource, string> = {
  'project-variable': 'Biến dự án',
  'project-file': 'Nội dung file dự án',
  'project-file-path': 'Đường dẫn file dự án',
  literal: 'Giá trị cố định',
  manual: 'Nhập khi chạy',
};

const reconcileWorkflowResources = (
  workflow: ProjectWorkflowConfig,
): ProjectWorkflowConfig => {
  const usedVariableKeys = new Set<string>();
  const usedFileKeys = new Set<string>();

  workflow.tasks.forEach((task) => {
    Object.values(task.inputMappings || {}).forEach((mapping) => {
      if (mapping.source === 'project-variable' && mapping.key) {
        usedVariableKeys.add(mapping.key);
      }

      if (
        (mapping.source === 'project-file' ||
          mapping.source === 'project-file-path') &&
        mapping.fileKey
      ) {
        usedFileKeys.add(mapping.fileKey);
      }
    });

    Object.values(task.outputs || {}).forEach((output) => {
      if (output.fileKey) {
        usedFileKeys.add(output.fileKey);
      }
    });
  });

  return {
    ...workflow,
    variableDefinitions: Object.fromEntries(
      Object.entries(workflow.variableDefinitions).filter(([key]) =>
        usedVariableKeys.has(key),
      ),
    ),
    variables: Object.fromEntries(
      Object.entries(workflow.variables).filter(([key]) =>
        usedVariableKeys.has(key),
      ),
    ),
    files: Object.fromEntries(
      Object.entries(workflow.files).filter(([key]) =>
        usedFileKeys.has(key),
      ),
    ),
  };
};

const serializeWorkflow = (
  workflow?: ProjectWorkflowConfig,
): string =>
  JSON.stringify(cloneWorkflow(workflow));

export const WorkflowConfigurator: React.FC<
  WorkflowConfiguratorProps
> = ({
  configs,
  project,
  onProjectUpdated,
  onNotify,
}) => {
  const [workflow, setWorkflow] = useState<ProjectWorkflowConfig>(
    () => cloneWorkflow(project.workflow),
  );
  const [workflowTemplates, setWorkflowTemplates] = useState<
    WorkflowTemplate[]
  >([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [librarySearch, setLibrarySearch] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [isTemplateModalOpen, setIsTemplateModalOpen] =
    useState(false);
  const [draggedTaskId, setDraggedTaskId] = useState('');
  const [dragOverTaskId, setDragOverTaskId] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const libraryPickerRef = useRef<HTMLElement | null>(null);
  const libraryTriggerRef = useRef<HTMLButtonElement | null>(null);
  const libraryPopoverRef = useRef<HTMLDivElement | null>(null);
  const [libraryPopoverPosition, setLibraryPopoverPosition] =
    useState({
      top: 0,
      left: 0,
      width: 680,
    });

  const scenarios = useMemo(
    () => normalizeScenarioTemplates(configs),
    [configs],
  );

  const scenarioById = useMemo(() => {
    const entries = scenarios.flatMap((scenario) => [
      [String(scenario.id || scenario.title), scenario] as const,
      [scenario.title, scenario] as const,
    ]);

    return new Map<string, ScenarioTemplate>(entries);
  }, [scenarios]);

  useEffect(() => {
    setWorkflow(cloneWorkflow(project.workflow));
    setSelectedTaskId(project.workflow?.tasks[0]?.id || '');
  }, [project.id, project.updatedAt]);

  useEffect(() => {
    void window.podcastStudioApi
      .getWorkflowTemplates()
      .then(setWorkflowTemplates)
      .catch(() => setWorkflowTemplates([]));
  }, []);

  const selectedTask =
    workflow.tasks.find((task) => task.id === selectedTaskId) ||
    workflow.tasks[0] ||
    null;

  const selectedScenario = selectedTask
    ? scenarioById.get(selectedTask.scenarioId) || null
    : null;

  const selectedScenarioVariables = selectedScenario
    ? extractScenarioVariables(selectedScenario)
    : [];

  const availableScenarios = useMemo(() => {
    const selectedIds = new Set(
      workflow.tasks.map((task) => task.scenarioId),
    );
    const keyword = librarySearch.trim();

    return scenarios
      .filter((scenario) => {
        const scenarioId = String(scenario.id || scenario.title);
        return !selectedIds.has(scenarioId);
      })
      .map((scenario) => {
        const groupName = String(
          scenario.group || scenario.channel || 'Khác',
        ).trim();
        const searchableText = [
          groupName ? `[${groupName}]` : '',
          scenario.title,
          scenario.prompt,
          ...(scenario.tags || []),
        ]
          .filter(Boolean)
          .join(' ');

        return {
          scenario,
          score: fuzzySearchScenario(keyword, searchableText),
        };
      })
      .filter(({ score }) => score > 0)
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.scenario.title.localeCompare(
            right.scenario.title,
            'vi',
          ),
      )
      .map(({ scenario }) => scenario);
  }, [librarySearch, scenarios, workflow.tasks]);

  const groupedAvailableScenarios = useMemo(() => {
    const groups = new Map<string, ScenarioTemplate[]>();

    availableScenarios.forEach((scenario) => {
      const groupName =
        String(
          scenario.group || scenario.channel || 'Khác',
        ).trim() || 'Khác';
      const groupItems = groups.get(groupName) || [];

      groupItems.push(scenario);
      groups.set(groupName, groupItems);
    });

    return Array.from(groups.entries())
      .sort(([leftGroup], [rightGroup]) =>
        leftGroup.localeCompare(rightGroup, 'vi'),
      )
      .map(([groupName, items]) => ({
        groupName,
        items,
      }));
  }, [availableScenarios]);

  const updateTask = (
    taskId: string,
    updater: (task: ProjectWorkflowTask) => ProjectWorkflowTask,
  ) => {
    setWorkflow((current) => ({
      ...current,
      tasks: current.tasks.map((task) =>
        task.id === taskId ? updater(task) : task,
      ),
    }));
  };

  const addScenario = (scenario: ScenarioTemplate) => {
    const generated = createProjectWorkflowTask(
      scenario,
      workflow.tasks.length + 1,
    );

    setWorkflow((current) => ({
      ...current,
      variableDefinitions: {
        ...current.variableDefinitions,
        ...generated.variableDefinitions,
      },
      variables: {
        ...current.variables,
        ...Object.fromEntries(
          Object.values(generated.variableDefinitions).map(
            (definition) => [
              definition.key,
              current.variables[definition.key] ??
                definition.defaultValue,
            ],
          ),
        ),
      },
      files: {
        ...current.files,
        ...generated.files,
      },
      tasks: [...current.tasks, generated.task],
    }));

    setSelectedTaskId(generated.task.id);
  };

  const moveTask = (taskId: string, direction: -1 | 1) => {
    setWorkflow((current) => {
      const tasks = [...current.tasks].sort(
        (left, right) => left.order - right.order,
      );
      const currentIndex = tasks.findIndex(
        (task) => task.id === taskId,
      );
      const targetIndex = currentIndex + direction;

      if (
        currentIndex < 0 ||
        targetIndex < 0 ||
        targetIndex >= tasks.length
      ) {
        return current;
      }

      [tasks[currentIndex], tasks[targetIndex]] = [
        tasks[targetIndex],
        tasks[currentIndex],
      ];

      return {
        ...current,
        tasks: tasks.map((task, index) => ({
          ...task,
          order: index + 1,
        })),
      };
    });
  };

  const removeTask = (taskId: string) => {
    setWorkflow((current) =>
      reconcileWorkflowResources({
        ...current,
        tasks: current.tasks
        .filter((task) => task.id !== taskId)
        .map((task, index) => ({
          ...task,
          order: index + 1,
        })),
      }),
    );

    const nextTask = workflow.tasks.find(
      (task) => task.id !== taskId,
    );
    setSelectedTaskId(nextTask?.id || '');
  };

  const updateInputSource = (
    task: ProjectWorkflowTask,
    variableKey: string,
    source: ProjectTaskInputSource,
  ) => {
    const firstFileKey = Object.keys(workflow.files)[0] || '';
    const nextMapping =
      source === 'project-variable'
        ? {
            source,
            key: variableKey,
          }
        : source === 'project-file' ||
            source === 'project-file-path'
          ? {
              source,
              fileKey: firstFileKey,
            }
          : source === 'literal'
            ? {
                source,
                value: '',
              }
            : {
                source,
                defaultValue: '',
              };

    updateTask(task.id, (currentTask) => ({
      ...currentTask,
      inputMappings: Object.fromEntries([
        ...Object.entries(currentTask.inputMappings),
        [variableKey, nextMapping],
      ]),
    }));
  };

  const updateMappingItem = (
    taskId: string,
    variableKey: string,
    mappingPatch: Partial<ProjectTaskInputMapping>,
  ) => {
    updateTask(taskId, (task) => {
      const currentMapping = task.inputMappings[variableKey] || {
        source: 'project-variable' as const,
        key: variableKey,
      };

      return {
        ...task,
        inputMappings: Object.fromEntries([
          ...Object.entries(task.inputMappings),
          [
            variableKey,
            {
              ...currentMapping,
              ...mappingPatch,
            },
          ],
        ]),
      };
    });
  };

  const validateWorkflow = (): string[] => {
    const errors: string[] = [];
    const outputPaths = new Map<string, string>();

    workflow.tasks.forEach((task) => {
      const scenario = scenarioById.get(task.scenarioId);

      if (!scenario) {
        errors.push(
          `${task.name}: kịch bản không còn tồn tại trong thư viện.`,
        );
        return;
      }

      extractScenarioVariables(scenario).forEach(({ key }) => {
        const mapping = task.inputMappings[key];

        if (!mapping) {
          errors.push(`${task.name}: biến \${${key}} chưa mapping.`);
          return;
        }

        if (
          mapping.source === 'project-variable' &&
          !workflow.variableDefinitions[mapping.key || '']
        ) {
          errors.push(
            `${task.name}: biến dự án ${mapping.key || key} chưa tồn tại.`,
          );
        }

        if (
          (mapping.source === 'project-file' ||
            mapping.source === 'project-file-path') &&
          !workflow.files[mapping.fileKey || '']
        ) {
          errors.push(
            `${task.name}: file đầu vào chưa được chọn.`,
          );
        }
      });

      Object.values(task.outputs).forEach((output) => {
        const file = output.fileKey
          ? workflow.files[output.fileKey]
          : null;

        if (!file?.path.trim()) {
          errors.push(`${task.name}: chưa cấu hình file đầu ra.`);
          return;
        }

        const owner = outputPaths.get(file.path);
        if (owner && owner !== task.id) {
          errors.push(
            `${task.name}: đường dẫn ${file.path} bị trùng.`,
          );
        }

        outputPaths.set(file.path, task.id);
      });
    });

    return errors;
  };

  const validationErrors = validateWorkflow();
  const isWorkflowReady =
    workflow.tasks.length > 0 && validationErrors.length === 0;
  const isDirty =
    serializeWorkflow(workflow) !==
    serializeWorkflow(project.workflow);

  const taskErrorsById = useMemo(() => {
    const errors = new Map<string, string[]>();
    const outputPathOwners = new Map<string, string>();

    workflow.tasks.forEach((task) => {
      const taskErrors: string[] = [];
      const scenario = scenarioById.get(task.scenarioId);

      if (!scenario) {
        taskErrors.push('Kịch bản nguồn không còn tồn tại.');
      } else {
        extractScenarioVariables(scenario).forEach(({ key }) => {
          const mapping = task.inputMappings[key];

          if (!mapping) {
            taskErrors.push(`Biến \${${key}} chưa được mapping.`);
            return;
          }

          if (
            mapping.source === 'project-variable' &&
            !workflow.variableDefinitions[mapping.key || '']
          ) {
            taskErrors.push(
              `Biến dự án ${mapping.key || key} chưa tồn tại.`,
            );
          }

          if (
            (mapping.source === 'project-file' ||
              mapping.source === 'project-file-path') &&
            !workflow.files[mapping.fileKey || '']
          ) {
            taskErrors.push(`Chưa chọn file cho \${${key}}.`);
          }
        });
      }

      Object.values(task.outputs).forEach((output) => {
        const file = output.fileKey
          ? workflow.files[output.fileKey]
          : undefined;

        if (!file?.path.trim()) {
          taskErrors.push('Chưa cấu hình file đầu ra.');
          return;
        }

        const owner = outputPathOwners.get(file.path);
        if (owner && owner !== task.id) {
          taskErrors.push(`Đường dẫn ${file.path} bị trùng.`);
        } else {
          outputPathOwners.set(file.path, task.id);
        }
      });

      errors.set(task.id, taskErrors);
    });

    return errors;
  }, [scenarioById, workflow]);

  useEffect(() => {
    if (!isDirty) return undefined;

    const handleBeforeUnload = (
      event: BeforeUnloadEvent,
    ) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener(
      'beforeunload',
      handleBeforeUnload,
    );

    return () => {
      window.removeEventListener(
        'beforeunload',
        handleBeforeUnload,
      );
    };
  }, [isDirty]);

  useEffect(() => {
    if (!isLibraryOpen) return undefined;

    const updateLibraryPopoverPosition = () => {
      const trigger = libraryTriggerRef.current;
      if (!trigger) return;

      const rect = trigger.getBoundingClientRect();
      const viewportPadding = 16;
      const desiredWidth = Math.min(
        680,
        window.innerWidth - viewportPadding * 2,
      );
      const left = Math.min(
        Math.max(rect.left, viewportPadding),
        window.innerWidth - desiredWidth - viewportPadding,
      );

      setLibraryPopoverPosition({
        top: rect.bottom + 6,
        left,
        width: desiredWidth,
      });
    };

    const handleDocumentPointerDown = (
      event: MouseEvent,
    ) => {
      const target = event.target;

      if (
        target instanceof Node &&
        !libraryPickerRef.current?.contains(target) &&
        !libraryPopoverRef.current?.contains(target)
      ) {
        setIsLibraryOpen(false);
      }
    };

    updateLibraryPopoverPosition();

    document.addEventListener(
      'mousedown',
      handleDocumentPointerDown,
    );
    window.addEventListener(
      'resize',
      updateLibraryPopoverPosition,
    );
    window.addEventListener(
      'scroll',
      updateLibraryPopoverPosition,
      true,
    );

    return () => {
      document.removeEventListener(
        'mousedown',
        handleDocumentPointerDown,
      );
      window.removeEventListener(
        'resize',
        updateLibraryPopoverPosition,
      );
      window.removeEventListener(
        'scroll',
        updateLibraryPopoverPosition,
        true,
      );
    };
  }, [isLibraryOpen]);

  const saveWorkflow = async () => {
    const reconciledWorkflow =
      reconcileWorkflowResources(workflow);
    const errors = validateWorkflow();
    if (errors.length > 0) {
      onNotify(errors[0]);
      return;
    }

    setIsSaving(true);

    try {
      const savedProject =
        await window.podcastStudioApi.saveProjectWorkflow(
          reconciledWorkflow,
        );

      setWorkflow(cloneWorkflow(savedProject.workflow));
      onProjectUpdated(savedProject);
      onNotify('Đã lưu cấu hình workflow vào project.json.');
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể lưu workflow.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const saveAsTemplate = async () => {
    const name = templateName.trim();
    if (!name) {
      onNotify('Vui lòng nhập tên mẫu workflow.');
      return;
    }

    const errors = validateWorkflow();
    if (errors.length > 0) {
      onNotify(errors[0]);
      return;
    }

    try {
      const template =
        await window.podcastStudioApi.saveWorkflowTemplate({
          name,
          description: `Workflow từ dự án ${project.name}`,
          tags: [],
          variableDefinitions: workflow.variableDefinitions,
          files: workflow.files,
          tasks: workflow.tasks,
        });

      setWorkflowTemplates((current) => [
        template,
        ...current.filter(
          (item) => item.templateId !== template.templateId,
        ),
      ]);
      setSelectedTemplateId(template.templateId);
      setTemplateName(template.name);
      setWorkflow((current) => ({
        ...current,
        templateId: template.templateId,
        templateName: template.name,
      }));
      onNotify(`Đã lưu mẫu “${template.name}”.`);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể lưu mẫu workflow.',
      );
    }
  };

  function applyTemplate() {
    const template = workflowTemplates.find(
      (item) => item.templateId === selectedTemplateId,
    );

    if (!template) return;

    const definitions = { ...template.variableDefinitions };

    setWorkflow({
      templateId: template.templateId,
      templateName: template.name,
      variableDefinitions: definitions,
      variables: Object.fromEntries(
        Object.values(definitions).map((definition) => [
          definition.key,
          definition.defaultValue,
        ]),
      ),
      files: { ...template.files },
      tasks: template.tasks.map((task) => ({
        ...task,
        tags: [...task.tags],
        inputMappings: { ...task.inputMappings },
        outputs: { ...task.outputs },
      })),
    });

    setTemplateName(template.name);
    setSelectedTaskId(template.tasks[0]?.id || '');
    onNotify(`Đã áp dụng mẫu “${template.name}”.`);
  }

  function handleSelectedTemplateChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setSelectedTemplateId(event.target.value);
  }

  function handleTemplateNameChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setTemplateName(event.target.value);
  }

  function handleLibrarySearchChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setLibrarySearch(event.target.value);
  }

  function handleOpenTemplateModal() {
    setTemplateName(workflow.templateName || '');
    setIsTemplateModalOpen(true);
  }

  function handleCloseTemplateModal() {
    if (!isSaving) {
      setIsTemplateModalOpen(false);
    }
  }

  async function handleConfirmSaveTemplate() {
    await saveAsTemplate();
    if (templateName.trim()) {
      setIsTemplateModalOpen(false);
    }
  }

  function handleTemplateModalBackdropMouseDown() {
    handleCloseTemplateModal();
  }

  function handleTemplateModalContentMouseDown(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    event.stopPropagation();
  }

  function handleTemplateNameKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === 'Enter' && templateName.trim()) {
      event.preventDefault();
      void handleConfirmSaveTemplate();
      return;
    }

    if (event.key === 'Escape') {
      handleCloseTemplateModal();
    }
  }

  function handleConfirmSaveTemplateClick() {
    void handleConfirmSaveTemplate();
  }

  function handleSaveWorkflow() {
    void saveWorkflow();
  }

  function handleScenarioClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const scenarioId = event.currentTarget.dataset.scenarioId;
    const scenario = scenarios.find(
      (item) => String(item.id || item.title) === scenarioId,
    );

    if (scenario) {
      addScenario(scenario);
    }
  }

  function handleTaskClick(
    event: React.MouseEvent<HTMLElement>,
  ) {
    const taskId = event.currentTarget.dataset.taskId;

    if (taskId) {
      setSelectedTaskId(taskId);
    }
  }

  function handleTaskActionClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    event.stopPropagation();

    const taskId = event.currentTarget.dataset.taskId;
    const action = event.currentTarget.dataset.action;

    if (!taskId) return;

    if (action === 'move-up') {
      moveTask(taskId, -1);
    } else if (action === 'move-down') {
      moveTask(taskId, 1);
    } else if (action === 'remove') {
      removeTask(taskId);
    }
  }

  function handleTaskEnabledChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const taskId = event.currentTarget.dataset.taskId;

    if (!taskId) return;

    updateTask(taskId, (task) => ({
      ...task,
      enabled: event.target.checked,
    }));
  }

  function handleMappingChange(
    event: React.ChangeEvent<
      HTMLInputElement | HTMLSelectElement
    >,
  ) {
    const taskId = event.currentTarget.dataset.taskId;
    const variableKey = event.currentTarget.dataset.variableKey;
    const mappingField = event.currentTarget.dataset.mappingField;

    if (!taskId || !variableKey || !mappingField) return;

    if (mappingField === 'source') {
      const task = workflow.tasks.find(
        (item) => item.id === taskId,
      );

      if (task) {
        updateInputSource(
          task,
          variableKey,
          event.target.value as ProjectTaskInputSource,
        );
      }
      return;
    }

    if (mappingField === 'project-variable') {
      updateMappingItem(taskId, variableKey, {
        source: 'project-variable',
        key: event.target.value,
      });
      return;
    }

    if (mappingField === 'project-file') {
      const source = event.currentTarget.dataset.source;

      if (
        source === 'project-file' ||
        source === 'project-file-path'
      ) {
        updateMappingItem(taskId, variableKey, {
          source,
          fileKey: event.target.value,
        });
      }
      return;
    }

    if (mappingField === 'literal') {
      updateMappingItem(taskId, variableKey, {
        source: 'literal',
        value: event.target.value,
      });
      return;
    }

    if (mappingField === 'manual') {
      updateMappingItem(taskId, variableKey, {
        source: 'manual',
        defaultValue: event.target.value,
      });
    }
  }

  function handleOutputPathChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const fileKey = event.currentTarget.dataset.fileKey;

    if (!fileKey) return;

    setWorkflow((current) => ({
      ...current,
      files: Object.fromEntries([
        ...Object.entries(current.files),
        [
          fileKey,
          {
            ...current.files[fileKey],
            path: event.target.value,
          },
        ],
      ]),
    }));
  }

  function handleVariableValueChange(
    event: React.ChangeEvent<
      HTMLSelectElement | HTMLTextAreaElement
    >,
  ) {
    const variableKey = event.currentTarget.dataset.variableKey;

    if (!variableKey) return;

    setWorkflow((current) => ({
      ...current,
      variables: Object.fromEntries([
        ...Object.entries(current.variables),
        [variableKey, event.target.value],
      ]),
    }));
  }

  function handleToggleLibrary() {
    setIsLibraryOpen((current) => !current);
  }

  function handleLibrarySearchKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === 'Escape') {
      setIsLibraryOpen(false);
    }
  }

  function handleFocusFirstWorkflowError() {
    const firstInvalidTask = workflow.tasks
      .slice()
      .sort((left, right) => left.order - right.order)
      .find(
        (task) =>
          (taskErrorsById.get(task.id)?.length || 0) > 0,
      );

    if (!firstInvalidTask) return;

    setSelectedTaskId(firstInvalidTask.id);

    window.requestAnimationFrame(() => {
      const taskElement = document.querySelector<HTMLElement>(
        `[data-task-id="${CSS.escape(firstInvalidTask.id)}"]`,
      );

      taskElement?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      taskElement?.focus();
    });
  }

  function handleWorkflowStatusClick() {
    if (validationErrors.length > 0) {
      handleFocusFirstWorkflowError();
    }
  }

  function handleTaskDragStart(
    event: React.DragEvent<HTMLElement>,
  ) {
    const taskId = event.currentTarget.dataset.taskId;
    if (!taskId) return;

    setDraggedTaskId(taskId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', taskId);
  }

  function handleTaskDragOver(
    event: React.DragEvent<HTMLElement>,
  ) {
    event.preventDefault();
    const taskId = event.currentTarget.dataset.taskId;
    if (!taskId || taskId === draggedTaskId) return;

    event.dataTransfer.dropEffect = 'move';
    setDragOverTaskId(taskId);
  }

  function handleTaskDrop(
    event: React.DragEvent<HTMLElement>,
  ) {
    event.preventDefault();
    const sourceId =
      event.dataTransfer.getData('text/plain') || draggedTaskId;
    const targetId = event.currentTarget.dataset.taskId;

    if (!sourceId || !targetId || sourceId === targetId) {
      setDraggedTaskId('');
      setDragOverTaskId('');
      return;
    }

    setWorkflow((current) => {
      const tasks = [...current.tasks].sort(
        (left, right) => left.order - right.order,
      );
      const sourceIndex = tasks.findIndex(
        (task) => task.id === sourceId,
      );
      const targetIndex = tasks.findIndex(
        (task) => task.id === targetId,
      );

      if (sourceIndex < 0 || targetIndex < 0) return current;

      const [movedTask] = tasks.splice(sourceIndex, 1);
      tasks.splice(targetIndex, 0, movedTask);

      return {
        ...current,
        tasks: tasks.map((task, index) => ({
          ...task,
          order: index + 1,
        })),
      };
    });

    setDraggedTaskId('');
    setDragOverTaskId('');
  }

  function handleTaskDragEnd() {
    setDraggedTaskId('');
    setDragOverTaskId('');
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '7px',
        minWidth: 0,
        minHeight: 'calc(100vh - 172px)',
      }}
    >
      <section
        ref={libraryPickerRef}
        style={{
          position: 'relative',
          zIndex: isLibraryOpen ? 20 : 1,
          width: '100%',
          margin: 0,
          minWidth: 0,
        }}
      >
        <button
          ref={libraryTriggerRef}
          type="button"
          onClick={handleToggleLibrary}
          aria-expanded={isLibraryOpen}
          aria-haspopup="listbox"
          style={{
            width: '100%',
            minHeight: '30px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            padding: '0 8px',
            border: `1px solid ${
              isLibraryOpen
                ? 'var(--color-border-focus)'
                : 'var(--color-border)'
            }`,
            borderRadius: 'var(--radius-sm)',
            background: 'var(--color-surface-control)',
            color: 'var(--color-text-primary)',
            cursor: 'pointer',
          }}
        >
          <span className="flex-row gap-2">
            <Search size={14} strokeWidth={1.8} />
            <span className="text-muted">
              Tìm và chọn kịch bản để thêm vào workflow...
            </span>
          </span>
          <span className="flex-row gap-1 text-muted text-xs">
            {availableScenarios.length}
            <ChevronDown
              size={14}
              style={{
                transform: isLibraryOpen
                  ? 'rotate(180deg)'
                  : 'none',
                transition: 'transform 120ms ease',
              }}
            />
          </span>
        </button>

        {isLibraryOpen &&
          createPortal(
          <div
            ref={libraryPopoverRef}
            role="listbox"
            aria-label="Thư viện kịch bản"
            style={{
              position: 'fixed',
              zIndex: 1200,
              top: `${libraryPopoverPosition.top}px`,
              left: `${libraryPopoverPosition.left}px`,
              width: `${libraryPopoverPosition.width}px`,
              maxWidth: 'calc(100vw - 32px)',
              maxHeight: `min(520px, calc(100vh - ${
                libraryPopoverPosition.top + 16
              }px))`,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              border: '1px solid var(--color-border-heavy)',
              borderRadius: 'var(--radius-md)',
              background:
                'var(--color-surface-elevated, #1d1f22)',
              boxShadow:
                '0 18px 48px rgba(0, 0, 0, 0.52), 0 3px 10px rgba(0, 0, 0, 0.34)',
            }}
          >
            <div
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                padding: '8px',
                borderBottom:
                  '1px solid var(--color-border-subtle)',
              }}
            >
              <Search
                size={14}
                className="text-muted"
                style={{
                  position: 'absolute',
                  left: '10px',
                  pointerEvents: 'none',
                }}
              />
              <input
                className="input"
                type="search"
                autoFocus
                value={librarySearch}
                onChange={handleLibrarySearchChange}
                onKeyDown={handleLibrarySearchKeyDown}
                placeholder="Tìm tên, nhóm hoặc nội dung..."
                style={{
                  width: '100%',
                  paddingLeft: '32px',
                  paddingRight: '54px',
                }}
              />
              <span
                className="text-muted font-mono"
                style={{
                  position: 'absolute',
                  right: '10px',
                  fontSize: '10px',
                  pointerEvents: 'none',
                }}
              >
                {availableScenarios.length}
              </span>
            </div>

            <div
              style={{
                minHeight: 0,
                width: '100%',
                maxWidth: '100%',
                padding: '5px',
                overflowY: 'auto',
                overflowX: 'hidden',
                overscrollBehavior: 'contain',
                scrollbarGutter: 'stable',
                boxSizing: 'border-box',
              }}
            >
              {groupedAvailableScenarios.map(
                ({ groupName, items }) => (
                  <div
                    key={groupName}
                    style={{
                      width: '100%',
                      minWidth: 0,
                      maxWidth: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '2px',
                      overflow: 'hidden',
                      boxSizing: 'border-box',
                    }}
                  >
                    <div
                      style={{
                        gridColumn: '1 / -1',
                        minHeight: '25px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '4px 7px',
                        color: 'var(--color-text-muted)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: '9.5px',
                        fontWeight: 600,
                        letterSpacing: '0.055em',
                        textTransform: 'uppercase',
                        borderBottom:
                          '1px solid var(--color-border-subtle)',
                      }}
                    >
                      <span>{groupName}</span>
                      <span>{items.length}</span>
                    </div>

                    {items.map((scenario) => (
                      <button
                        key={String(
                          scenario.id || scenario.title,
                        )}
                        type="button"
                        data-scenario-id={String(
                          scenario.id || scenario.title,
                        )}
                        onClick={handleScenarioClick}
                        style={{
                          width: '100%',
                          maxWidth: '100%',
                          minWidth: 0,
                          minHeight: '42px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '8px 10px',
                          border: '1px solid transparent',
                          borderRadius: 'var(--radius-sm)',
                          background: 'transparent',
                          color: 'var(--color-text-primary)',
                          textAlign: 'left',
                          cursor: 'pointer',
                          overflow: 'hidden',
                          boxSizing: 'border-box',
                        }}
                      >
                        <span
                          className="flex-col gap-1"
                          style={{
                            minWidth: 0,
                            maxWidth: 'calc(100% - 24px)',
                            flex: '1 1 auto',
                            overflow: 'hidden',
                          }}
                        >
                          <strong
                            style={{
                              display: 'block',
                              width: '100%',
                              maxWidth: '100%',
                              overflow: 'hidden',
                              fontSize: '11.5px',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {scenario.title}
                          </strong>
                          {scenario.prompt && (
                            <small
                              className="text-muted"
                              style={{
                                display: 'block',
                                width: '100%',
                                maxWidth: '100%',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {scenario.prompt}
                            </small>
                          )}
                        </span>
                        <Plus
                          size={14}
                          style={{ flex: '0 0 auto' }}
                        />
                      </button>
                    ))}
                  </div>
                ),
              )}

              {availableScenarios.length === 0 && (
                <div
                  className="text-muted text-center text-xs"
                  style={{
                    gridColumn: '1 / -1',
                    padding: '22px',
                  }}
                >
                  {librarySearch.trim()
                    ? 'Không tìm thấy kịch bản phù hợp.'
                    : 'Tất cả kịch bản phù hợp đã được thêm vào workflow.'}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
      </section>

      <div
        className="workflow-configurator-grid"
        style={{
          display: 'grid',
          alignItems: 'stretch',
          gap: '8px',
          minWidth: 0,
          minHeight: 'calc(100vh - 258px)',
          flex: '1 1 auto',
        }}
      >
        <section
          className="surface-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: 0,
            margin: 0,
            padding: '10px',
          }}
        >
          <div
            className="card-header"
            style={{ marginBottom: '6px', minHeight: '20px' }}
          >
            <div className="card-title">
              Kịch bản của dự án
            </div>
            <span className="badge badge-success font-tabular">
              {workflow.tasks.length}
            </span>
          </div>

          <div
            className="flex-col gap-2"
            style={{
              minHeight: 0,
              flex: '1 1 auto',
              overflowY: 'auto',
              gap: '5px',
            }}
          >
            {workflow.tasks
              .slice()
              .sort((left, right) => left.order - right.order)
              .map((task, index, orderedTasks) => (
                <article
                  key={task.id}
                  data-task-id={task.id}
                  draggable
                  onClick={handleTaskClick}
                  onDragStart={handleTaskDragStart}
                  onDragOver={handleTaskDragOver}
                  onDrop={handleTaskDrop}
                  onDragEnd={handleTaskDragEnd}
                  style={{
                    padding: '5px 6px',
                    border: `1px solid ${
                      (taskErrorsById.get(task.id)?.length || 0) > 0
                        ? 'var(--color-warning)'
                        : selectedTask?.id === task.id
                        ? 'var(--color-accent)'
                        : 'var(--color-border)'
                    }`,
                    borderRadius: 'var(--radius-sm)',
                    background:
                      dragOverTaskId === task.id
                        ? 'var(--color-background-status-info)'
                        : selectedTask?.id === task.id
                        ? 'var(--color-surface-control-active)'
                        : 'var(--color-canvas)',
                    cursor:
                      draggedTaskId === task.id
                        ? 'grabbing'
                        : 'grab',
                    opacity:
                      draggedTaskId === task.id ? 0.55 : 1,
                    transform:
                      dragOverTaskId === task.id
                        ? 'translateY(2px)'
                        : 'none',
                    transition:
                      'border-color 120ms ease, background 120ms ease, transform 120ms ease, opacity 120ms ease',
                  }}
                >
                  <div className="flex-between gap-2">
                    <div
                      className="flex-row gap-1"
                      style={{ minWidth: 0 }}
                    >
                      <GripVertical
                        size={11}
                        strokeWidth={1.8}
                        className="text-muted"
                        aria-hidden="true"
                      />
                      <span className="badge badge-neutral font-tabular">
                        {task.order}
                      </span>
                      <span
                        style={{
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          flex: '1 1 auto',
                        }}
                      >
                        <strong
                          style={{
                            minWidth: 0,
                            overflow: 'hidden',
                            fontSize: '11.5px',
                            lineHeight: 1.2,
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {task.name}
                        </strong>
                        {(taskErrorsById.get(task.id)?.length || 0) >
                          0 && (
                          <small
                            className="text-warning"
                            title={taskErrorsById
                              .get(task.id)
                              ?.join('\n')}
                            style={{
                              minWidth: 0,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {taskErrorsById.get(task.id)?.[0]}
                            {(taskErrorsById.get(task.id)?.length || 0) >
                              1
                              ? ` (+${
                                  (taskErrorsById.get(task.id)?.length ||
                                    1) - 1
                                })`
                              : ''}
                          </small>
                        )}
                      </span>
                    </div>

                    <div
                      className="flex-row"
                      style={{ gap: '2px', flex: '0 0 auto' }}
                    >
                      <button
                        type="button"
                        className="icon-button"
                        data-task-id={task.id}
                        data-action="move-up"
                        disabled={index === 0}
                        title="Đưa lên"
                        onClick={handleTaskActionClick}
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        data-task-id={task.id}
                        data-action="move-down"
                        disabled={
                          index === orderedTasks.length - 1
                        }
                        title="Đưa xuống"
                        onClick={handleTaskActionClick}
                      >
                        <ArrowDown size={11} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        data-task-id={task.id}
                        data-action="remove"
                        title="Xóa khỏi workflow"
                        onClick={handleTaskActionClick}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                </article>
              ))}

            {workflow.tasks.length === 0 && (
              <span className="text-muted text-center text-xs">
                Chọn kịch bản từ thư viện bên trái.
              </span>
            )}
          </div>
        </section>

        <section
          className="surface-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: 0,
            margin: 0,
            padding: '10px',
          }}
        >
          <div
            className="card-header"
            style={{ marginBottom: '6px', minHeight: '20px' }}
          >
            <div className="card-title">Mapping tác vụ</div>
            <span className="badge badge-neutral font-tabular">
              {selectedScenarioVariables.length}
            </span>
          </div>

          <div
            style={{
              minHeight: 0,
              flex: '1 1 auto',
              overflowY: 'auto',
              paddingRight: '2px',
            }}
          >
          {selectedTask && selectedScenario ? (
              <div className="flex-col gap-2">
              <label className="flex-row gap-1 text-xs">
                <input
                  type="checkbox"
                  data-task-id={selectedTask.id}
                  checked={selectedTask.enabled}
                  onChange={handleTaskEnabledChange}
                />
                <span>Hiển thị tác vụ ở bước 2</span>
              </label>

              <div className="flex-col gap-1">
                <span className="text-muted text-xs uppercase font-mono">
                  Biến phát hiện trong prompt
                </span>

                {selectedScenarioVariables.map(({ key }) => {
                  const mapping =
                    selectedTask.inputMappings[key] || {
                      source: 'project-variable' as const,
                      key,
                    };

                  return (
                    <div
                      key={key}
                      className="flex-col gap-1"
                      style={{
                        padding: '5px 6px',
                        border:
                          '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      <span className="font-mono text-xs text-accent">
                        {`\${${key}}`}
                      </span>

                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: '4px',
                        }}
                      >
                        <select
                          className="select"
                          data-task-id={selectedTask.id}
                          data-variable-key={key}
                          data-mapping-field="source"
                          value={mapping.source}
                          onChange={handleMappingChange}
                        >
                          {Object.entries(sourceLabels).map(
                            ([source, label]) => (
                              <option key={source} value={source}>
                                {label}
                              </option>
                            ),
                          )}
                        </select>

                        {mapping.source === 'project-variable' && (
                          <select
                            className="select"
                            data-task-id={selectedTask.id}
                            data-variable-key={key}
                            data-mapping-field="project-variable"
                            value={mapping.key || key}
                            onChange={handleMappingChange}
                          >
                            {Object.values(
                              workflow.variableDefinitions,
                            ).map((definition) => (
                              <option
                                key={definition.key}
                                value={definition.key}
                              >
                                {definition.label}
                              </option>
                            ))}
                          </select>
                        )}

                        {(mapping.source === 'project-file' ||
                          mapping.source ===
                            'project-file-path') && (
                          <select
                            className="select"
                            data-task-id={selectedTask.id}
                            data-variable-key={key}
                            data-mapping-field="project-file"
                            data-source={mapping.source}
                            value={mapping.fileKey || ''}
                            onChange={handleMappingChange}
                          >
                            <option value="">Chọn file...</option>
                            {Object.values(workflow.files).map(
                              (file) => (
                                <option
                                  key={file.key}
                                  value={file.key}
                                >
                                  {file.label}
                                </option>
                              ),
                            )}
                          </select>
                        )}

                        {mapping.source === 'literal' && (
                          <input
                            className="input"
                            data-task-id={selectedTask.id}
                            data-variable-key={key}
                            data-mapping-field="literal"
                            value={mapping.value || ''}
                            onChange={handleMappingChange}
                            placeholder="Giá trị cố định"
                          />
                        )}

                        {mapping.source === 'manual' && (
                          <input
                            className="input"
                            data-task-id={selectedTask.id}
                            data-variable-key={key}
                            data-mapping-field="manual"
                            value={mapping.defaultValue || ''}
                            onChange={handleMappingChange}
                            placeholder="Giá trị mặc định"
                          />
                        )}
                      </div>
                    </div>
                  );
                })}

                {selectedScenarioVariables.length === 0 && (
                  <span className="text-success text-xs">
                    Prompt không có biến cần mapping.
                  </span>
                )}
              </div>

              <div className="flex-col gap-1">
                <span className="text-muted text-xs uppercase font-mono">
                  File đầu ra
                </span>

                {Object.entries(selectedTask.outputs).map(
                  ([outputName, output]) => {
                    const file = output.fileKey
                      ? workflow.files[output.fileKey]
                      : undefined;

                    return (
                      <label
                        key={outputName}
                        className="flex-col gap-1 text-xs"
                      >
                        <span className="font-mono">
                          {outputName}
                        </span>
                        <input
                          className="input font-mono"
                          data-file-key={output.fileKey || ''}
                          value={file?.path || ''}
                          onChange={handleOutputPathChange}
                          placeholder="outputs/ten-file.md"
                        />
                      </label>
                    );
                  },
                )}
              </div>
              </div>
          ) : (
            <span className="text-muted text-center text-xs">
              Chọn một kịch bản để cấu hình.
            </span>
          )}
          </div>
        </section>

        <section
          className="surface-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: 0,
            margin: 0,
            padding: '10px',
          }}
        >
          <div
            className="card-header"
            style={{ marginBottom: '6px', minHeight: '20px' }}
          >
            <div className="card-title">Biến dự án</div>
            <span className="badge badge-neutral font-tabular">
              {Object.keys(workflow.variableDefinitions).length}
            </span>
          </div>

          <div
            style={{
              minHeight: 0,
              flex: '1 1 auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '5px',
              overflowY: 'auto',
              paddingRight: '2px',
            }}
          >
              {Object.values(workflow.variableDefinitions).map(
                (definition) => (
                  <label
                    key={definition.key}
                    className="flex-col gap-1 text-xs"
                    style={{
                      padding: '5px 6px',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--color-canvas)',
                      flex: '0 0 auto',
                    }}
                  >
                    <span
                      className="flex-between gap-1"
                      style={{ minHeight: '16px' }}
                    >
                      <strong>{definition.label}</strong>
                      <small className="font-mono text-muted">
                        {`\${${definition.key}}`}
                      </small>
                    </span>

                    {definition.options?.length ? (
                      <select
                        className="select"
                        data-variable-key={definition.key}
                        value={
                          workflow.variables[definition.key] ||
                          definition.defaultValue
                        }
                        onChange={handleVariableValueChange}
                      >
                        {definition.options.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <textarea
                        className="textarea"
                        data-variable-key={definition.key}
                        rows={2}
                        value={
                          workflow.variables[definition.key] || ''
                        }
                        onChange={handleVariableValueChange}
                        placeholder={`Nhập ${definition.label.toLocaleLowerCase(
                          'vi',
                        )}...`}
                      />
                    )}
                  </label>
                ),
              )}

              {Object.keys(workflow.variableDefinitions).length ===
                0 && (
                <span className="text-muted text-xs">
                  Biến sẽ tự xuất hiện theo placeholder của các prompt
                  đã chọn.
                </span>
              )}
          </div>
        </section>
      </div>

      <div
        style={{
          position: 'sticky',
          bottom: 0,
          zIndex: 5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '6px',
          padding: '5px 7px',
          marginTop: 'auto',
          marginLeft: '-1px',
          marginRight: '-1px',
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-sm)',
          boxShadow: '0 -5px 16px rgba(0, 0, 0, 0.18)',
        }}
      >
        <button
          type="button"
          onClick={handleWorkflowStatusClick}
          disabled={validationErrors.length === 0}
          title={
            validationErrors.length > 0
              ? 'Đi đến tác vụ có lỗi đầu tiên'
              : undefined
          }
          style={{
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: 0,
            border: 0,
            background: 'transparent',
            color: 'inherit',
            textAlign: 'left',
            cursor:
              validationErrors.length > 0
                ? 'pointer'
                : 'default',
          }}
        >
          {isWorkflowReady ? (
            <CheckCircle2
              size={15}
              strokeWidth={2}
              className="text-success"
            />
          ) : (
            <AlertTriangle
              size={15}
              strokeWidth={2}
              className={
                workflow.tasks.length > 0
                  ? 'text-warning'
                  : 'text-muted'
              }
            />
          )}
          <span
            className={
              !isDirty
                ? 'text-success'
                : isWorkflowReady
                  ? 'text-warning'
                  : 'text-muted'
            }
          >
            {!isDirty
              ? `${workflow.tasks.length} tác vụ · Đã lưu`
              : isWorkflowReady
                ? `${workflow.tasks.length} tác vụ · Có thay đổi chưa lưu`
              : workflow.tasks.length === 0
                ? 'Chưa có tác vụ trong workflow'
                : validationErrors[0] ||
                  'Workflow cần được hoàn thiện'}
          </span>
        </button>

        <div className="flex-row gap-2">
          <Button onClick={handleOpenTemplateModal}>
            Quản lý mẫu
          </Button>
          <Button
            variant="primary"
            icon={<Save size={14} />}
            disabled={isSaving || !isDirty}
            onClick={handleSaveWorkflow}
          >
            {isSaving
              ? 'Đang lưu...'
              : isDirty
                ? 'Lưu workflow'
                : 'Đã lưu'}
          </Button>
        </div>
      </div>

      {isTemplateModalOpen && (
        <div
          role="presentation"
          onMouseDown={handleTemplateModalBackdropMouseDown}
          style={{
            position: 'fixed',
            zIndex: 1000,
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            background: 'rgba(0, 0, 0, 0.68)',
            backdropFilter: 'blur(4px)',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-workflow-template-title"
            onMouseDown={handleTemplateModalContentMouseDown}
            style={{
              width: 'min(440px, 100%)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              padding: '18px',
              border: '1px solid var(--color-border-heavy)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-surface-elevated)',
              boxShadow: '0 22px 60px rgba(0, 0, 0, 0.58)',
            }}
          >
            <div className="flex-between gap-3">
              <div>
                <div
                  id="save-workflow-template-title"
                  className="card-title"
                >
                  Quản lý mẫu workflow
                </div>
                <div
                  className="text-muted text-xs"
                  style={{ marginTop: '4px' }}
                >
                  Áp dụng mẫu có sẵn hoặc lưu cấu hình hiện tại thành
                  mẫu mới.
                </div>
              </div>
              <span className="badge badge-neutral font-tabular">
                {workflow.tasks.length} tác vụ
              </span>
            </div>

            <div
              className="flex-col gap-2"
              style={{
                paddingBottom: '14px',
                borderBottom:
                  '1px solid var(--color-border-subtle)',
              }}
            >
              <span className="text-muted text-xs">
                Áp dụng mẫu có sẵn
              </span>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) auto',
                  gap: '8px',
                }}
              >
                <select
                  className="select"
                  value={selectedTemplateId}
                  onChange={handleSelectedTemplateChange}
                >
                  <option value="">Chọn mẫu...</option>
                  {workflowTemplates.map((template) => (
                    <option
                      key={template.templateId}
                      value={template.templateId}
                    >
                      {template.name}
                    </option>
                  ))}
                </select>
                <Button
                  onClick={applyTemplate}
                  disabled={!selectedTemplateId}
                >
                  Áp dụng
                </Button>
              </div>
              {isDirty && (
                <small className="text-warning">
                  Áp dụng mẫu sẽ thay thế các thay đổi workflow chưa
                  lưu hiện tại.
                </small>
              )}
            </div>

            <label className="flex-col gap-1 text-xs">
              <span className="text-muted">Tên mẫu</span>
              <input
                className="input"
                autoFocus
                value={templateName}
                onChange={handleTemplateNameChange}
                placeholder="Ví dụ: Podcast tiêu chuẩn"
                onKeyDown={handleTemplateNameKeyDown}
              />
            </label>

            <div
              className="flex-row gap-2"
              style={{ justifyContent: 'flex-end' }}
            >
              <Button
                onClick={handleCloseTemplateModal}
                disabled={isSaving}
              >
                Hủy
              </Button>
              <Button
                variant="primary"
                onClick={handleConfirmSaveTemplateClick}
                disabled={!templateName.trim() || isSaving}
              >
                Lưu mẫu
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
