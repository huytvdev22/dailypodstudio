import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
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
  const [isSaving, setIsSaving] = useState(false);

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
    const keyword = librarySearch.trim().toLocaleLowerCase('vi');

    return scenarios.filter((scenario) => {
      const scenarioId = String(scenario.id || scenario.title);
      if (selectedIds.has(scenarioId)) return false;
      if (!keyword) return true;

      return [
        scenario.title,
        scenario.prompt,
        scenario.group,
        ...(scenario.tags || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase('vi')
        .includes(keyword);
    });
  }, [librarySearch, scenarios, workflow.tasks]);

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
    setWorkflow((current) => ({
      ...current,
      tasks: current.tasks
        .filter((task) => task.id !== taskId)
        .map((task, index) => ({
          ...task,
          order: index + 1,
        })),
    }));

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

  const saveWorkflow = async () => {
    const errors = validateWorkflow();
    if (errors.length > 0) {
      onNotify(errors[0]);
      return;
    }

    setIsSaving(true);

    try {
      const savedProject =
        await window.podcastStudioApi.saveProjectWorkflow(workflow);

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

  function handleSaveAsTemplate() {
    void saveAsTemplate();
  }

  function handleSaveWorkflow() {
    void saveWorkflow();
  }

  function handleResetWorkflow() {
    setWorkflow(cloneWorkflow(project.workflow));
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

  return (
    <div className="flex-col gap-3">
      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Mẫu workflow dùng lại</div>
          <span className="badge badge-neutral font-tabular">
            {workflowTemplates.length} mẫu
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns:
              'minmax(210px, 1fr) auto minmax(210px, 1fr) auto',
            alignItems: 'end',
            gap: '8px',
          }}
        >
          <label className="flex-col gap-1 text-xs">
            <span className="text-muted">Mẫu có sẵn</span>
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
          </label>

          <Button
            onClick={applyTemplate}
            disabled={!selectedTemplateId}
          >
            Áp dụng
          </Button>

          <label className="flex-col gap-1 text-xs">
            <span className="text-muted">Tên mẫu mới</span>
            <input
              className="input"
              value={templateName}
              onChange={handleTemplateNameChange}
              placeholder="Ví dụ: Podcast tiêu chuẩn"
            />
          </label>

          <Button onClick={handleSaveAsTemplate}>
            Lưu thành mẫu
          </Button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns:
            'minmax(240px, 0.75fr) minmax(280px, 0.9fr) minmax(360px, 1.2fr)',
          alignItems: 'start',
          gap: '12px',
        }}
      >
        <section className="surface-card">
          <div className="card-header">
            <div className="card-title">Thư viện kịch bản</div>
            <span className="badge badge-accent">
              {availableScenarios.length}
            </span>
          </div>

          <div
            style={{
              position: 'relative',
              marginBottom: '10px',
            }}
          >
            <Search
              size={14}
              className="text-muted"
              style={{
                position: 'absolute',
                left: '10px',
                top: '9px',
              }}
            />
            <input
              className="input"
              value={librarySearch}
              onChange={handleLibrarySearchChange}
              placeholder="Tìm kịch bản..."
              style={{ paddingLeft: '32px' }}
            />
          </div>

          <div
            className="flex-col gap-1"
            style={{
              maxHeight: '520px',
              overflowY: 'auto',
            }}
          >
            {availableScenarios.map((scenario) => (
              <button
                key={String(scenario.id || scenario.title)}
                type="button"
                data-scenario-id={String(
                  scenario.id || scenario.title,
                )}
                className="button button-secondary"
                onClick={handleScenarioClick}
                style={{
                  height: 'auto',
                  padding: '9px 10px',
                  justifyContent: 'space-between',
                  textAlign: 'left',
                }}
              >
                <span className="flex-col gap-1">
                  <strong>{scenario.title}</strong>
                  <small className="text-muted">
                    {scenario.group || 'Khác'}
                  </small>
                </span>
                <Plus size={14} />
              </button>
            ))}

            {availableScenarios.length === 0 && (
              <span className="text-muted text-center text-xs">
                Không còn kịch bản phù hợp.
              </span>
            )}
          </div>
        </section>

        <section className="surface-card">
          <div className="card-header">
            <div className="card-title">
              Kịch bản của dự án
            </div>
            <span className="badge badge-success font-tabular">
              {workflow.tasks.length}
            </span>
          </div>

          <div className="flex-col gap-2">
            {workflow.tasks
              .slice()
              .sort((left, right) => left.order - right.order)
              .map((task, index, orderedTasks) => (
                <article
                  key={task.id}
                  data-task-id={task.id}
                  onClick={handleTaskClick}
                  style={{
                    padding: '10px',
                    border: `1px solid ${
                      selectedTask?.id === task.id
                        ? 'var(--color-accent)'
                        : 'var(--color-border)'
                    }`,
                    borderRadius: 'var(--radius-sm)',
                    background:
                      selectedTask?.id === task.id
                        ? 'var(--color-surface-control-active)'
                        : 'var(--color-canvas)',
                    cursor: 'pointer',
                  }}
                >
                  <div className="flex-between gap-2">
                    <div
                      className="flex-row gap-2"
                      style={{ minWidth: 0 }}
                    >
                      <span className="badge badge-neutral font-tabular">
                        {task.order}
                      </span>
                      <span
                        className="flex-col gap-1"
                        style={{ minWidth: 0 }}
                      >
                        <strong>{task.name}</strong>
                        <small className="text-muted">
                          {task.scenarioId}
                        </small>
                      </span>
                    </div>

                    <div className="flex-row gap-1">
                      <button
                        type="button"
                        className="icon-button"
                        data-task-id={task.id}
                        data-action="move-up"
                        disabled={index === 0}
                        title="Đưa lên"
                        onClick={handleTaskActionClick}
                      >
                        <ArrowUp size={13} />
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
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        data-task-id={task.id}
                        data-action="remove"
                        title="Xóa khỏi workflow"
                        onClick={handleTaskActionClick}
                      >
                        <Trash2 size={13} />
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

        <section className="surface-card">
          <div className="card-header">
            <div className="card-title">
              Mapping đầu vào và đầu ra
            </div>
          </div>

          {selectedTask && selectedScenario ? (
            <div className="flex-col gap-3">
              <label className="flex-row gap-2 text-xs">
                <input
                  type="checkbox"
                  data-task-id={selectedTask.id}
                  checked={selectedTask.enabled}
                  onChange={handleTaskEnabledChange}
                />
                <span>Hiển thị tác vụ ở bước 2</span>
              </label>

              <div className="flex-col gap-2">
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
                      className="flex-col gap-2"
                      style={{
                        padding: '9px',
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
                          gap: '7px',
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

              <div className="flex-col gap-2">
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
        </section>
      </div>

      <div className="surface-card">
        <div className="card-header">
          <div className="card-title">Biến động của dự án</div>
          <span className="badge badge-neutral font-tabular">
            {Object.keys(workflow.variableDefinitions).length}
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns:
              'repeat(auto-fill, minmax(280px, 1fr))',
            gap: '10px',
          }}
        >
          {Object.values(workflow.variableDefinitions).map(
            (definition) => (
              <label
                key={definition.key}
                className="flex-col gap-1 text-xs"
              >
                <span className="flex-between">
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
                    rows={3}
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
              Biến sẽ tự xuất hiện theo placeholder của các prompt đã
              chọn.
            </span>
          )}
        </div>
      </div>

      <div className="flex-row gap-2">
        <Button
          variant="primary"
          icon={<Save size={14} />}
          disabled={isSaving}
          onClick={handleSaveWorkflow}
        >
          {isSaving ? 'Đang lưu...' : 'Lưu vào project.json'}
        </Button>

        <Button onClick={handleResetWorkflow}>
          Hoàn tác thay đổi chưa lưu
        </Button>
      </div>
    </div>
  );
};
