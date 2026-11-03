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
  ProjectWorkflowFile,
  ProjectWorkflowTask,
  ScenarioTemplate,
  WorkflowTemplate,
} from '../types';
import {
  createVariableDefinition,
  createProjectWorkflowTask,
  extractScenarioVariables,
  fuzzySearchScenario,
  normalizeScenarioTemplates,
} from '../workflow-utils';
import { Button } from './Button';
import styles from './WorkflowConfigurator.module.css';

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
  audioScriptFileKey: workflow?.audioScriptFileKey,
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
    audioScriptFileKey:
      workflow.audioScriptFileKey &&
      usedFileKeys.has(workflow.audioScriptFileKey)
        ? workflow.audioScriptFileKey
        : undefined,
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

const getEligibleInputFiles = (
  workflow: ProjectWorkflowConfig,
  task: ProjectWorkflowTask,
): ProjectWorkflowFile[] => {
  const outputOwnerByFileKey = new Map<
    string,
    ProjectWorkflowTask
  >();

  workflow.tasks.forEach((workflowTask) => {
    Object.values(workflowTask.outputs || {}).forEach((output) => {
      if (output.fileKey) {
        outputOwnerByFileKey.set(output.fileKey, workflowTask);
      }
    });
  });

  return Object.values(workflow.files).filter((file) => {
    const outputOwner = outputOwnerByFileKey.get(file.key);

    /*
     * File độc lập không phải đầu ra tác vụ luôn có thể dùng.
     * File đầu ra tác vụ chỉ có thể dùng nếu tác vụ tạo file đứng trước
     * tác vụ hiện tại. Nhờ đó loại bỏ tự tham chiếu và tham chiếu tương lai.
     */
    return !outputOwner || outputOwner.order < task.order;
  });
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
  const libraryTriggerRef = useRef<HTMLInputElement | null>(null);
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
      .then((templates) => {
        setWorkflowTemplates(templates);

        /*
         * Dự án mới chưa có tác vụ cần hiển thị ngay trình quản lý mẫu
         * để người dùng có thể áp dụng workflow có sẵn. Với dự án đã có
         * workflow, popup vẫn chỉ mở khi người dùng chủ động yêu cầu.
         */
        if ((project.workflow?.tasks?.length || 0) === 0) {
          setSelectedTemplateId(templates[0]?.templateId || '');
          setIsTemplateModalOpen(true);
        }
      })
      .catch(() => setWorkflowTemplates([]));
  }, [project.id, project.workflow?.tasks?.length]);

  const selectedTask =
    workflow.tasks.find((task) => task.id === selectedTaskId) ||
    workflow.tasks[0] ||
    null;
  const selectedWorkflowTemplate =
    workflowTemplates.find(
      (template) => template.templateId === selectedTemplateId,
    ) || null;
  const normalizedTemplateName = templateName.trim().toLocaleLowerCase('vi');
  const duplicateTemplateName = workflowTemplates.find(
    (template) =>
      template.templateId !== selectedWorkflowTemplate?.templateId &&
      template.name.trim().toLocaleLowerCase('vi') ===
        normalizedTemplateName,
  );

  const formatTemplateUpdatedAt = (value?: string) => {
    if (!value) return 'Chưa có thông tin';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Không xác định';

    return new Intl.DateTimeFormat('vi-VN', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(date);
  };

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
        const searchableText = groupName
          ? `[${groupName}] ${scenario.title}`
          : scenario.title;

        return {
          scenario,
          score: fuzzySearchScenario(keyword, searchableText),
        };
      })
      .filter(({ score }) => score > 0)
      .sort((left, right) =>
        keyword ? right.score - left.score : 0,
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
    setWorkflow((current) => {
      const currentTask = current.tasks.find(
        (item) => item.id === task.id,
      );
      if (!currentTask) return current;

      const scenario = scenarioById.get(currentTask.scenarioId);
      const variableDescriptor = scenario
        ? extractScenarioVariables(scenario).find(
            (descriptor) => descriptor.key === variableKey,
          )
        : undefined;
      const firstFileKey =
        getEligibleInputFiles(current, currentTask)[0]?.key || '';
      const nextMapping: ProjectTaskInputMapping =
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

      const variableDefinition =
        current.variableDefinitions[variableKey] ||
        createVariableDefinition(
          variableKey,
          variableDescriptor?.options || [],
        );
      const variableValue =
        current.variables[variableKey] ??
        variableDefinition.defaultValue;

      const nextWorkflow: ProjectWorkflowConfig = {
        ...current,
        variableDefinitions:
          source === 'project-variable'
            ? Object.fromEntries([
                ...Object.entries(current.variableDefinitions),
                [variableKey, variableDefinition],
              ])
            : current.variableDefinitions,
        variables:
          source === 'project-variable'
            ? Object.fromEntries([
                ...Object.entries(current.variables),
                [variableKey, variableValue],
              ])
            : current.variables,
        tasks: current.tasks.map((item) =>
          item.id === task.id
            ? {
                ...item,
                inputMappings: Object.fromEntries([
                  ...Object.entries(item.inputMappings),
                  [variableKey, nextMapping],
                ]),
              }
            : item,
        ),
      };

      return reconcileWorkflowResources(nextWorkflow);
    });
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

        if (
          (mapping.source === 'project-file' ||
            mapping.source === 'project-file-path') &&
          mapping.fileKey &&
          !getEligibleInputFiles(workflow, task).some(
            (file) => file.key === mapping.fileKey,
          )
        ) {
          errors.push(
            `${task.name}: file đầu vào phải là file độc lập hoặc đầu ra của một tác vụ đứng trước.`,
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

          if (
            (mapping.source === 'project-file' ||
              mapping.source === 'project-file-path') &&
            mapping.fileKey &&
            !getEligibleInputFiles(workflow, task).some(
              (file) => file.key === mapping.fileKey,
            )
          ) {
            taskErrors.push(
              `File của \${${key}} phải đến từ tác vụ đứng trước.`,
            );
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
      setLibraryPopoverPosition({
        top: rect.bottom + 6,
        left: rect.left,
        width: rect.width,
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

  const saveAsTemplate = async (): Promise<boolean> => {
    const name = templateName.trim();
    if (!name) {
      onNotify('Vui lòng nhập tên mẫu workflow.');
      return false;
    }

    if (duplicateTemplateName) {
      onNotify(
        `Tên mẫu “${name}” đã tồn tại. Vui lòng chọn tên khác.`,
      );
      return false;
    }

    const errors = validateWorkflow();
    if (errors.length > 0) {
      onNotify(errors[0]);
      return false;
    }

    try {
      const template =
        await window.podcastStudioApi.saveWorkflowTemplate({
          templateId: selectedWorkflowTemplate?.templateId,
          name,
          description: `Workflow từ dự án ${project.name}`,
          tags: [],
          audioScriptFileKey: workflow.audioScriptFileKey,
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
      return true;
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể lưu mẫu workflow.',
      );
      return false;
    }
  };

  const deleteSelectedTemplate = async () => {
    if (!selectedWorkflowTemplate) return;

    const shouldDelete = window.confirm(
      `Xóa mẫu “${selectedWorkflowTemplate.name}”? Thao tác này không thể hoàn tác.`,
    );
    if (!shouldDelete) return;

    try {
      const deleted =
        await window.podcastStudioApi.deleteWorkflowTemplate(
          selectedWorkflowTemplate.templateId,
        );

      if (!deleted) {
        onNotify('Không tìm thấy mẫu workflow để xóa.');
        return;
      }

      setWorkflowTemplates((current) =>
        current.filter(
          (template) =>
            template.templateId !==
            selectedWorkflowTemplate.templateId,
        ),
      );
      setSelectedTemplateId('');
      setTemplateName('');
      setWorkflow((current) =>
        current.templateId === selectedWorkflowTemplate.templateId
          ? {
              ...current,
              templateId: undefined,
              templateName: undefined,
            }
          : current,
      );
      onNotify(`Đã xóa mẫu “${selectedWorkflowTemplate.name}”.`);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể xóa mẫu workflow.',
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
      audioScriptFileKey: template.audioScriptFileKey,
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
    setIsTemplateModalOpen(false);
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
    const saved = await saveAsTemplate();
    if (saved) {
      setIsTemplateModalOpen(false);
    }
  }

  function handleDeleteSelectedTemplateClick() {
    void deleteSelectedTemplate();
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
      setIsLibraryOpen(false);
      setLibrarySearch('');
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

  function handleAudioScriptFileChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    const fileKey = event.target.value;

    setWorkflow((current) => ({
      ...current,
      audioScriptFileKey: fileKey || undefined,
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
    setIsLibraryOpen(true);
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
    <div className={styles.root}>
      <section
        ref={libraryPickerRef}
        className={`${styles.libraryPicker} ${
          isLibraryOpen ? styles.libraryPickerOpen : ''
        }`}
      >
        <div
          className={`${styles.libraryTrigger} ${
            isLibraryOpen ? styles.libraryTriggerOpen : ''
          }`}
        >
          <span className={styles.libraryTriggerContent}>
            <Search size={14} strokeWidth={1.8} />
            <input
              ref={libraryTriggerRef}
              type="search"
              value={librarySearch}
              onFocus={handleToggleLibrary}
              onClick={handleToggleLibrary}
              onChange={handleLibrarySearchChange}
              onKeyDown={handleLibrarySearchKeyDown}
              placeholder="Tìm và chọn kịch bản để thêm vào workflow..."
              aria-label="Tìm kịch bản để thêm vào workflow"
              aria-expanded={isLibraryOpen}
              aria-haspopup="listbox"
              className={styles.libraryTriggerInput}
            />
          </span>
          <span className={styles.libraryTriggerMeta}>
            {availableScenarios.length}
          </span>
        </div>

        {isLibraryOpen &&
          createPortal(
          <div
            ref={libraryPopoverRef}
            role="listbox"
            aria-label="Thư viện kịch bản"
            className={styles.libraryPopover}
            style={{
              top: `${libraryPopoverPosition.top}px`,
              left: `${libraryPopoverPosition.left}px`,
              width: `${libraryPopoverPosition.width}px`,
              maxHeight: `min(520px, calc(100vh - ${
                libraryPopoverPosition.top + 16
              }px))`,
            }}
          >
            <div className={styles.libraryList}>
              {groupedAvailableScenarios.map(
                ({ groupName, items }) => (
                  <div
                    key={groupName}
                    className={styles.scenarioGroup}
                  >
                    <div className={styles.scenarioGroupHeader}>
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
                        className={styles.scenarioOption}
                      >
                        <span className={styles.scenarioOptionCopy}>
                          <strong>
                            {scenario.title}
                          </strong>
                          {scenario.prompt && (
                            <small>
                              {scenario.prompt}
                            </small>
                          )}
                        </span>
                        <Plus
                          size={14}
                          className={styles.scenarioOptionIcon}
                        />
                      </button>
                    ))}
                  </div>
                ),
              )}

              {availableScenarios.length === 0 && (
                <div className={styles.libraryEmpty}>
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

      <div className={styles.workspaceGrid}>
        <section
          className={`surface-card ${styles.workspaceCard}`}
        >
          <div
            className={`card-header ${styles.cardHeader}`}
          >
            <div className={`card-title ${styles.cardTitle}`}>
              Kịch bản của dự án
            </div>
            <span className="badge badge-success font-tabular">
              {workflow.tasks.length}
            </span>
          </div>

          <div
            className={`${styles.scrollColumn} ${styles.taskList}`}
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
                  className={[
                    styles.taskCard,
                    selectedTask?.id === task.id
                      ? styles.taskCardSelected
                      : '',
                    (taskErrorsById.get(task.id)?.length || 0) > 0
                      ? styles.taskCardInvalid
                      : '',
                    dragOverTaskId === task.id
                      ? styles.taskCardDragOver
                      : '',
                    draggedTaskId === task.id
                      ? styles.taskCardDragging
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div className={styles.taskRow}>
                    <div className={styles.taskIdentity}>
                      <GripVertical
                        size={11}
                        strokeWidth={1.8}
                        className="text-muted"
                        aria-hidden="true"
                      />
                      <span className="badge badge-neutral font-tabular">
                        {task.order}
                      </span>
                      <span className={styles.taskSummary}>
                        <strong className={styles.taskName}>
                          {task.name}
                        </strong>
                        {(taskErrorsById.get(task.id)?.length || 0) >
                          0 && (
                          <small
                            className={styles.taskError}
                            title={taskErrorsById
                              .get(task.id)
                              ?.join('\n')}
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

                    <div className={styles.taskActions}>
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
          className={`surface-card ${styles.workspaceCard}`}
        >
          <div
            className={`card-header ${styles.cardHeader}`}
          >
            <div className={`card-title ${styles.cardTitle}`}>
              Mapping tác vụ
            </div>
            <span className="badge badge-neutral font-tabular">
              {selectedScenarioVariables.length}
            </span>
          </div>

          <div className={styles.mappingContent}>
          {selectedTask && selectedScenario ? (
              <>
              <label className="flex-row gap-1 text-xs">
                <input
                  type="checkbox"
                  data-task-id={selectedTask.id}
                  checked={selectedTask.enabled}
                  onChange={handleTaskEnabledChange}
                />
                <span>Hiển thị tác vụ ở bước 2</span>
              </label>

              <div className={styles.mappingGroup}>
                <span className="text-muted text-xs uppercase font-mono">
                  Biến phát hiện trong prompt
                </span>

                {selectedScenarioVariables.map(({ key }) => {
                  const mapping =
                    selectedTask.inputMappings[key] || {
                      source: 'project-variable' as const,
                      key,
                    };
                  const eligibleInputFiles =
                    getEligibleInputFiles(
                      workflow,
                      selectedTask,
                    );

                  return (
                    <div
                      key={key}
                      className={styles.mappingItem}
                    >
                      <span className="font-mono text-xs text-accent">
                        {`\${${key}}`}
                      </span>

                      <div className={styles.mappingControls}>
                        <select
                          className="select"
                          data-task-id={selectedTask.id}
                          data-variable-key={key}
                          data-mapping-field="source"
                          value={mapping.source}
                          onChange={handleMappingChange}
                        >
                          {Object.entries(sourceLabels)
                            .filter(
                              ([source]) =>
                                source !== 'project-file-path',
                            )
                            .map(([source, label]) => (
                              <option key={source} value={source}>
                                {label}
                              </option>
                            ))}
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
                            {eligibleInputFiles.map((file) => (
                                <option
                                  key={file.key}
                                  value={file.key}
                                >
                                  {file.label}
                                </option>
                              ))}
                          </select>
                        )}

                        {(mapping.source === 'project-file' ||
                          mapping.source ===
                            'project-file-path') &&
                          eligibleInputFiles.length === 0 && (
                            <small className="text-warning">
                              Chưa có file độc lập hoặc đầu ra từ tác vụ
                              đứng trước.
                            </small>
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

              <div className={styles.mappingGroup}>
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

                <label className="flex-col gap-1 text-xs">
                  <span>Kịch bản tạo Audio</span>
                  <select
                    className="select"
                    value={workflow.audioScriptFileKey || ''}
                    onChange={handleAudioScriptFileChange}
                  >
                    <option value="">
                      Chưa chỉ định
                    </option>
                    {Object.entries(workflow.files)
                      .filter(([, file]) =>
                        file.kind === 'text' ||
                        file.kind === 'markdown',
                      )
                      .map(([fileKey, file]) => (
                        <option key={fileKey} value={fileKey}>
                          {file.label} · {file.path}
                        </option>
                      ))}
                  </select>
                  <small className="text-muted">
                    Bước 3 chỉ nạp nội dung từ file được chọn tại đây.
                  </small>
                </label>
              </div>
              </>
          ) : (
            <span className="text-muted text-center text-xs">
              Chọn một kịch bản để cấu hình.
            </span>
          )}
          </div>
        </section>

        <section
          className={`surface-card ${styles.workspaceCard}`}
        >
          <div
            className={`card-header ${styles.cardHeader}`}
          >
            <div className={`card-title ${styles.cardTitle}`}>
              Biến dự án
            </div>
            <span className="badge badge-neutral font-tabular">
              {Object.keys(workflow.variableDefinitions).length}
            </span>
          </div>

          <div className={styles.variablesContent}>
              {Object.values(workflow.variableDefinitions).map(
                (definition) => (
                  <label
                    key={definition.key}
                    className={styles.variableCard}
                  >
                    <span className={styles.variableHeader}>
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

      <div className={styles.actionBar}>
        <button
          type="button"
          onClick={handleWorkflowStatusClick}
          disabled={validationErrors.length === 0}
          title={
            validationErrors.length > 0
              ? 'Đi đến tác vụ có lỗi đầu tiên'
              : undefined
          }
          className={`${styles.statusButton} ${
            validationErrors.length > 0
              ? styles.statusButtonClickable
              : styles.statusButtonDisabled
          }`}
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

        <div className={styles.actionButtons}>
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
          className={styles.modalBackdrop}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-workflow-template-title"
            onMouseDown={handleTemplateModalContentMouseDown}
            className={styles.modal}
          >
            <div className={styles.modalHeader}>
              <div>
                <div
                  id="save-workflow-template-title"
                  className="card-title"
                >
                  Quản lý mẫu workflow
                </div>
                <div
                  className={`text-muted text-xs ${styles.modalDescription}`}
                >
                  Áp dụng mẫu có sẵn hoặc lưu cấu hình hiện tại thành
                  mẫu mới.
                </div>
              </div>
              <span className="badge badge-neutral font-tabular">
                {workflow.tasks.length} tác vụ
              </span>
            </div>

            <div className={styles.templateApplySection}>
              <span className="text-muted text-xs">
                Áp dụng mẫu có sẵn
              </span>
              <div className={styles.templateApplyControls}>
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
                      {template.name} · {formatTemplateUpdatedAt(template.updatedAt)}
                    </option>
                  ))}
                </select>
                <Button
                  onClick={applyTemplate}
                  disabled={!selectedTemplateId}
                >
                  Áp dụng
                </Button>
                <Button
                  variant="danger"
                  onClick={handleDeleteSelectedTemplateClick}
                  disabled={!selectedWorkflowTemplate || isSaving}
                >
                  Xóa
                </Button>
              </div>
              {selectedWorkflowTemplate && (
                <small className="text-muted font-mono">
                  Cập nhật lần cuối:{' '}
                  {formatTemplateUpdatedAt(
                    selectedWorkflowTemplate.updatedAt,
                  )}
                </small>
              )}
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
              {duplicateTemplateName && (
                <small className="text-danger">
                  Tên mẫu này đã tồn tại.
                </small>
              )}
            </label>

            <div className={styles.modalActions}>
              <Button
                onClick={handleCloseTemplateModal}
                disabled={isSaving}
              >
                Hủy
              </Button>
              <Button
                variant="primary"
                onClick={handleConfirmSaveTemplateClick}
                disabled={
                  !templateName.trim() ||
                  Boolean(duplicateTemplateName) ||
                  isSaving
                }
              >
                {selectedWorkflowTemplate ? 'Cập nhật mẫu' : 'Lưu mẫu'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
