import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import {
  CheckCircle2,
  CircleStop,
  GitBranch,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Workflow,
  XCircle,
} from 'lucide-react';
import {
  ConfigsData,
  ProjectData,
  ScenarioTemplate,
  WorkflowActivityState,
  WorkflowDashboard,
  WorkflowDashboardActivity,
  WorkflowDefinitionSummary,
  WorkflowProcessState,
  WorkflowReconciliationReport,
  WorkflowStartConfiguration,
  WorkflowStartFormField,
} from '../types';
import { Button } from '../components/Button';
import styles from './WorkflowSurface.module.css';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';

export interface WorkflowSurfaceProps {
  configs: ConfigsData | null;
  project: ProjectData;
  onNotify?: (message: string) => void;
}

const terminalStatuses = new Set([
  'completed',
  'failed',
  'cancelled',
]);

const statusLabels: Record<
  WorkflowProcessState['status'],
  string
> = {
  created: 'Đã tạo',
  running: 'Đang chạy',
  waiting: 'Chờ duyệt',
  completed: 'Hoàn thành',
  failed: 'Thất bại',
  cancelling: 'Đang hủy',
  cancelled: 'Đã hủy',
  'needs-reconciliation': 'Cần đối soát',
};

function normalizeScenarioTemplates(
  configs: ConfigsData | null,
): ScenarioTemplate[] {
  if (!configs) return [];

  if (Array.isArray(configs.scenarioTemplates)) {
    return configs.scenarioTemplates
      .map((template: any, index: number) => ({
        ...template,
        id:
          template.id ||
          `scenario-${index + 1}`,
        title:
          template.title ||
          template.name ||
          `Kịch bản ${index + 1}`,
        prompt: template.prompt || '',
        questions: Array.isArray(
          template.questions,
        )
          ? template.questions
          : [],
      }))
      .filter(
        (template: ScenarioTemplate) =>
          Boolean(template.title),
      );
  }

  return Object.entries(configs)
    .filter(
      ([, value]) =>
        value &&
        typeof value === 'object' &&
        !Array.isArray(value),
    )
    .map(([title, value]: [string, any]) => ({
      id: value.id || title,
      title:
        value.title ||
        value.name ||
        title,
      prompt:
        typeof value.prompt === 'string'
          ? value.prompt
          : value.questions?.[0]?.text || '',
      group: value.group || 'Khác',
      channel: value.channel,
      questions: Array.isArray(value.questions)
        ? value.questions
        : [],
      tags: value.tags || [],
    }))
    .filter((template) => template.title);
}

function extractScenarioVariables(
  scenario: ScenarioTemplate | null,
) {
  if (!scenario) return [];

  const prompts = [
    scenario.prompt,
    ...(scenario.questions || []).map(
      (question: any) =>
        typeof question === 'string'
          ? question
          : String(
              question?.text ||
                question?.prompt ||
                '',
            ),
    ),
  ];
  const variableKeys = new Set<string>();

  prompts.forEach((prompt) => {
    for (const match of String(
      prompt || '',
    ).matchAll(
      /\$\{([^}|]+)(?:\|[^}]+)?\}/g,
    )) {
      const key = String(
        match[1] || '',
      ).trim();

      if (
        key &&
        key !== 'previous_output' &&
        !/^step_\d+_output$/.test(key)
      ) {
        variableKeys.add(key);
      }
    }
  });

  return [...variableKeys];
}

function getGenerateTaskOutput(
  workflowState: WorkflowProcessState | null,
) {
  const taskOutputs =
    workflowState?.output?.taskOutputs;

  if (
    !taskOutputs ||
    typeof taskOutputs !== 'object' ||
    Array.isArray(taskOutputs)
  ) {
    return null;
  }

  const generateOutput = (
    taskOutputs as Record<string, unknown>
  ).GenerateScript;

  return generateOutput &&
    typeof generateOutput === 'object' &&
    !Array.isArray(generateOutput)
    ? (generateOutput as Record<string, any>)
    : null;
}

function getScriptArtifact(
  workflowState: WorkflowProcessState | null,
) {
  const generateOutput =
    getGenerateTaskOutput(workflowState);
  const projectOutputs = Array.isArray(
    generateOutput?.manifest?.projectOutputs,
  )
    ? generateOutput.manifest.projectOutputs
    : [];
  const outputReferences = Array.isArray(
    generateOutput?.outputReferences,
  )
    ? generateOutput.outputReferences
    : [];
  const outputs = Array.isArray(
    generateOutput?.manifest?.outputs,
  )
    ? generateOutput.manifest.outputs
    : [];
  const projectOutput =
    projectOutputs
      .slice()
      .reverse()
      .find(
        (item: any) =>
          item?.relativePath ||
          item?.resolvedPath,
      ) || null;
  const outputReference =
    outputReferences
      .slice()
      .reverse()
      .find(
        (item: any) =>
          item?.relativePath ||
          item?.path,
      ) || null;
  const scenarioOutput =
    outputs
      .slice()
      .sort(
        (left: any, right: any) =>
          Number(right?.sequence || 0) -
          Number(left?.sequence || 0),
      )[0] || null;

  if (projectOutput) {
    return {
      relativePath:
        projectOutput.relativePath || '',
      filePath:
        projectOutput.resolvedPath || '',
      label:
        projectOutput.key ||
        'Project script output',
    };
  }

  if (outputReference) {
    return {
      relativePath:
        outputReference.relativePath || '',
      filePath:
        outputReference.path || '',
      label:
        outputReference.outputKey ||
        'Scenario script output',
    };
  }

  if (scenarioOutput) {
    return {
      relativePath: '',
      filePath:
        scenarioOutput.outputFile || '',
      label: `Prompt #${
        scenarioOutput.sequence || 1
      }`,
    };
  }

  return null;
}

function formatActivityType(type: string | null) {
  if (!type) return 'BPMN Activity';
  return type.replace(/^bpmn:/, '');
}

function ActivityList({
  title,
  activities,
  emptyLabel,
}: {
  title: string;
  activities: WorkflowActivityState[];
  emptyLabel: string;
}) {
  return (
    <div className="surface-card">
      <div className="card-header">
        <div className="card-title flex-row gap-2">
          <GitBranch size={16} strokeWidth={1.8} />
          <span>{title}</span>
        </div>
        <span className="badge badge-accent font-tabular">
          {activities.length}
        </span>
      </div>

      {activities.length === 0 ? (
        <div
          className="text-muted text-sm"
          style={{ padding: '22px 0' }}
        >
          {emptyLabel}
        </div>
      ) : (
        <div className="flex-col gap-2">
          {activities.map((activity) => (
            <div
              key={`${activity.activityId}:${activity.executionId || 'none'}`}
              className="flex-between"
              style={{
                padding: '12px 14px',
                border: '1px solid var(--border-subtle)',
                borderRadius: 8,
              }}
            >
              <div className="flex-col gap-1">
                <strong>{activity.name}</strong>
                <span className="text-muted text-xs font-mono">
                  {activity.activityId}
                  {activity.executionId
                    ? ` • ${activity.executionId}`
                    : ''}
                </span>
              </div>
              <span className="badge">
                {formatActivityType(activity.type)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface WorkflowViewerLike {
  importXML: (
    xml: string,
  ) => Promise<{
    warnings?: Array<{ message: string }>;
  }>;
  get: (service: string) => any;
  destroy: () => void;
}

const dashboardStatusLabels: Record<
  WorkflowDashboardActivity['status'],
  string
> = {
  pending: 'Pending',
  running: 'Running',
  waiting: 'Waiting',
  completed: 'Completed',
  failed: 'Failed',
  'needs-reconciliation':
    'Needs Reconciliation',
};

function getDashboardStatusClass(
  status: WorkflowDashboardActivity['status'],
) {
  if (status === 'completed') {
    return styles.dashboardStatusCompleted;
  }

  if (
    status === 'failed' ||
    status === 'needs-reconciliation'
  ) {
    return styles.dashboardStatusFailed;
  }

  if (status === 'running') {
    return styles.dashboardStatusRunning;
  }

  if (status === 'waiting') {
    return styles.dashboardStatusWaiting;
  }

  return styles.dashboardStatusPending;
}

function summarizeDashboardValue(
  value: unknown,
) {
  if (
    value === null ||
    value === undefined
  ) {
    return '';
  }

  try {
    const serialized = JSON.stringify(
      value,
      null,
      2,
    );
    return serialized.length > 1200
      ? `${serialized.slice(0, 1200)}\n…`
      : serialized;
  } catch (_error) {
    return String(value);
  }
}

function DynamicWorkflowDashboard({
  dashboard,
}: {
  dashboard: WorkflowDashboard;
}) {
  const canvasRef =
    useRef<HTMLDivElement | null>(null);
  const viewerRef =
    useRef<WorkflowViewerLike | null>(null);

  useEffect(() => {
    if (
      !canvasRef.current ||
      viewerRef.current
    ) {
      return;
    }

    const viewer = new NavigatedViewer({
      container: canvasRef.current,
    }) as unknown as WorkflowViewerLike;
    viewerRef.current = viewer;

    return () => {
      viewer.destroy();
      viewerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !dashboard.bpmnXml) {
      return;
    }

    let disposed = false;

    void viewer
      .importXML(dashboard.bpmnXml)
      .then(() => {
        if (disposed) return;

        const canvas = viewer.get('canvas');
        canvas.zoom('fit-viewport');

        dashboard.activities.forEach(
          (activity) => {
            const marker =
              activity.status === 'running'
                ? 'dps-dashboard-running'
                : activity.status === 'waiting'
                  ? 'dps-dashboard-waiting'
                  : activity.status ===
                        'needs-reconciliation'
                    ? 'dps-dashboard-reconciliation'
                    : null;

            if (!marker) return;

            try {
              canvas.addMarker(
                activity.activityId,
                marker,
              );
            } catch (_error) {
              /*
               * Durable activity history may include an execution from an
               * older definition version. The dashboard keeps the history
               * card but only marks elements present in this BPMN XML.
               */
            }
          },
        );
      });

    return () => {
      disposed = true;
    };
  }, [
    dashboard.activities,
    dashboard.bpmnXml,
  ]);

  return (
    <section
      className={`surface-card ${styles.dashboard}`}
    >
      <div className="card-header">
        <div className="card-title flex-row gap-2">
          <Workflow
            size={17}
            strokeWidth={1.8}
          />
          <span>Dynamic Workflow Dashboard</span>
        </div>
        <span className="text-muted text-xs font-mono">
          SQLite • {dashboard.activities.length}{' '}
          executions
        </span>
      </div>

      <div
        ref={canvasRef}
        className={styles.dashboardDiagram}
        aria-label="BPMN execution diagram"
      />

      <div className={styles.dashboardLegend}>
        {(
          Object.keys(
            dashboardStatusLabels,
          ) as Array<
            keyof typeof dashboardStatusLabels
          >
        ).map((status) => (
          <span
            key={status}
            className={getDashboardStatusClass(
              status,
            )}
          >
            {dashboardStatusLabels[status]}
          </span>
        ))}
      </div>

      <div className={styles.dashboardActivities}>
        {dashboard.activities.map(
          (activity) => {
            const progress =
              summarizeDashboardValue(
                activity.progress,
              );
            const output =
              summarizeDashboardValue(
                activity.output,
              );

            return (
              <article
                key={`${activity.activityId}:${activity.executionId || 'pending'}`}
                className={
                  styles.dashboardActivity
                }
              >
                <div
                  className={
                    styles.dashboardActivityHeader
                  }
                >
                  <div className="flex-col gap-1">
                    <strong>
                      {activity.name}
                    </strong>
                    <span className="text-muted text-xs font-mono">
                      {activity.activityId}
                      {activity.executionId
                        ? ` • ${activity.executionId}`
                        : ''}
                    </span>
                  </div>
                  <span
                    className={getDashboardStatusClass(
                      activity.status,
                    )}
                  >
                    {
                      dashboardStatusLabels[
                        activity.status
                      ]
                    }
                  </span>
                </div>

                <div
                  className={
                    styles.dashboardActivityMeta
                  }
                >
                  <span>
                    Type:{' '}
                    {formatActivityType(
                      activity.type,
                    )}
                  </span>
                  {activity.taskType && (
                    <span>
                      Executor:{' '}
                      {activity.taskType}
                    </span>
                  )}
                  {activity.metadata
                    .attempt !== undefined && (
                    <span>
                      Attempt:{' '}
                      {String(
                        activity.metadata
                          .attempt,
                      )}
                    </span>
                  )}
                </div>

                {progress && (
                  <details>
                    <summary>Progress</summary>
                    <pre>{progress}</pre>
                  </details>
                )}

                {activity.error && (
                  <div
                    className={
                      styles.dashboardError
                    }
                  >
                    <strong>
                      {activity.error.code ||
                        'TASK_FAILED'}
                    </strong>
                    <span>
                      {activity.error.message ||
                        'Task execution failed.'}
                    </span>
                  </div>
                )}

                {activity.artifacts.length >
                  0 && (
                  <div
                    className={
                      styles.dashboardArtifacts
                    }
                  >
                    <strong>Artifacts</strong>
                    {activity.artifacts.map(
                      (artifact) => (
                        <span
                          key={
                            artifact.artifactId
                          }
                          className="font-mono"
                        >
                          {artifact.relativePath ||
                            artifact.filePath}
                        </span>
                      ),
                    )}
                  </div>
                )}

                {output && (
                  <details>
                    <summary>Output</summary>
                    <pre>{output}</pre>
                  </details>
                )}
              </article>
            );
          },
        )}
      </div>
    </section>
  );
}

export const WorkflowSurface: React.FC<
  WorkflowSurfaceProps
> = ({ configs, project, onNotify }) => {
  const [workflowState, setWorkflowState] =
    useState<WorkflowProcessState | null>(null);
  const [workflowDashboard, setWorkflowDashboard] =
    useState<WorkflowDashboard | null>(null);
  const [isLoading, setIsLoading] =
    useState(false);
  const [pendingAction, setPendingAction] =
    useState<string | null>(null);
  const [startConfiguration, setStartConfiguration] =
    useState<WorkflowStartConfiguration | null>(
      null,
    );
  const [startFormValues, setStartFormValues] =
    useState<
      Record<string, Record<string, unknown>>
    >({});
  const [startFormErrors, setStartFormErrors] =
    useState<Record<string, string>>({});
  const [
    runtimeInputValues,
    setRuntimeInputValues,
  ] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [
    runtimeInputErrors,
    setRuntimeInputErrors,
  ] = useState<Record<string, string>>({});
  const [manualTaskNotes, setManualTaskNotes] =
    useState<Record<string, string>>({});
  const [taskActionNotes, setTaskActionNotes] =
    useState<Record<string, string>>({});
  const [
    reconciliationReports,
    setReconciliationReports,
  ] = useState<
    Record<string, WorkflowReconciliationReport>
  >({});
  const templates = useMemo(
    () => normalizeScenarioTemplates(configs),
    [configs],
  );
  const availableTemplates = templates;
  const [selectedScenarioId, setSelectedScenarioId] =
    useState('');
  const [promptValues, setPromptValues] =
    useState<Record<string, string>>({});
  const [runMode, setRunMode] =
    useState<'sequential' | 'parallel'>(
      'sequential',
    );
  const [workerCount, setWorkerCount] =
    useState(2);
  const [continueSession, setContinueSession] =
    useState(false);
  const [charLimit, setCharLimit] =
    useState(450);
  const [reviewContent, setReviewContent] =
    useState('');
  const [isReviewLoading, setIsReviewLoading] =
    useState(false);
  const selectedScenario = useMemo(
    () =>
      availableTemplates.find(
        (template) =>
          String(
            template.id ||
              template.title,
          ) === selectedScenarioId,
      ) || null,
    [
      availableTemplates,
      selectedScenarioId,
    ],
  );
  const scenarioVariables = useMemo(
    () =>
      extractScenarioVariables(
        selectedScenario,
      ),
    [selectedScenario],
  );
  const runnerSettings =
    project.settings?.scenarioRunner &&
    typeof project.settings.scenarioRunner ===
      'object'
      ? (project.settings
          .scenarioRunner as {
          continueSession?: boolean;
          historyUrl?: string;
        })
      : {};
  const scriptArtifact =
    getScriptArtifact(workflowState);
  const selectedDefinition =
    project.workflowDefinition || null;
  const [publishedWorkflows, setPublishedWorkflows] =
    useState<WorkflowDefinitionSummary[]>([]);
  const [assignKey, setAssignKey] =
    useState<string>('');
  const dynamicGroups =
    startConfiguration?.startForm.groups || [];
  const hasDynamicStartForm =
    dynamicGroups.length > 0;

  const notify = useCallback(
    (message: string) => {
      onNotify?.(message);
    },
    [onNotify],
  );

  useEffect(() => {
    void window.podcastStudioApi
      .listWorkflowDefinitions()
      .then((defs) => {
        const published = defs.filter((d) => Boolean(d.bpmnSource));
        setPublishedWorkflows(published);
        if (published.length > 0) {
          setAssignKey(
            `${published[0].definitionId}:${published[0].version}`,
          );
        }
      })
      .catch(() => setPublishedWorkflows([]));
  }, []);

  const handleAssignKeyChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      setAssignKey(e.target.value);
    },
    [],
  );

  const loadActiveWorkflow = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api) return;

    setIsLoading(true);
    try {
      const state = await api.getActiveWorkflow();
      setWorkflowState(state);
      setWorkflowDashboard(
        state
          ? await api.getWorkflowDashboard(
              state.instanceId,
            )
          : null,
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể tải workflow: ${error.message}`
          : 'Không thể tải workflow hiện tại.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  const loadStartConfiguration =
    useCallback(async () => {
      if (!selectedDefinition) {
        setStartConfiguration(null);
        return;
      }
      try {
        const configuration =
          await window.podcastStudioApi
            .getWorkflowStartConfiguration({
              definitionId:
                selectedDefinition.definitionId,
              definitionVersion:
                selectedDefinition.definitionVersion,
            });
        setStartConfiguration(configuration);
        setStartFormValues((current) => {
          const next = {
            ...current,
          };

          configuration.startForm.groups.forEach(
            (group) => {
              const groupValues = {
                ...(next[group.activityId] || {}),
              };

              group.fields.forEach((field) => {
                if (
                  !field.collectAtStart ||
                  groupValues[field.name] !==
                    undefined
                ) {
                  return;
                }

                groupValues[field.name] =
                  field.defaultValue ??
                  (field.type === 'list'
                    ? []
                    : '');
              });

              next[group.activityId] =
                groupValues;
            },
          );

          return next;
        });
      } catch (error) {
        setStartConfiguration(null);
        notify(
          error instanceof Error
            ? `Không thể phân tích Start Form: ${error.message}`
            : 'Không thể phân tích Dynamic Start Form.',
        );
      }
    }, [
      notify,
      selectedDefinition?.definitionId,
      selectedDefinition?.definitionVersion,
    ]);

  const handleAssignWorkflow = useCallback(async () => {
    if (!assignKey) return;
    const [defId, verStr] = assignKey.split(':');
    const ver = Number(verStr) || 1;
    setPendingAction('assign');
    try {
      await window.podcastStudioApi.setProjectWorkflowAssignment(
        project.id,
        defId,
        ver,
      );
      project.workflowDefinition = {
        definitionId: defId,
        definitionVersion: ver,
      };
      notify(`Đã gán workflow "${defId}" v${ver} cho dự án.`);
      void loadStartConfiguration();
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể gán workflow: ${error.message}`
          : 'Không thể gán workflow cho dự án.',
      );
    } finally {
      setPendingAction(null);
    }
  }, [assignKey, loadStartConfiguration, notify, project]);

  useEffect(() => {
    void loadActiveWorkflow();
    void loadStartConfiguration();

    const unsubscribe =
      window.podcastStudioApi.onWorkflowStateChanged(
        (state) => {
          setWorkflowState(state);
          void window.podcastStudioApi
            .getWorkflowDashboard(
              state.instanceId,
            )
            .then(setWorkflowDashboard)
            .catch((error) => {
              notify(
                error instanceof Error
                  ? `Không thể cập nhật Workflow Dashboard: ${error.message}`
                  : 'Không thể cập nhật Workflow Dashboard.',
              );
            });
        },
      );

    return unsubscribe;
  }, [
    loadActiveWorkflow,
    loadStartConfiguration,
  ]);

  useEffect(() => {
    if (
      !selectedScenarioId &&
      availableTemplates[0]
    ) {
      setSelectedScenarioId(
        String(
          availableTemplates[0].id ||
            availableTemplates[0].title,
        ),
      );
    }
  }, [
    availableTemplates,
    selectedScenarioId,
  ]);

  useEffect(() => {
    setPromptValues((current) => {
      const next = {
        ...current,
      };

      scenarioVariables.forEach((key) => {
        if (next[key] !== undefined) return;
        next[key] = '';
      });

      return next;
    });
  }, [scenarioVariables]);

  useEffect(() => {
    if (
      workflowState?.status !== 'waiting' ||
      !scriptArtifact?.relativePath
    ) {
      setReviewContent('');
      return;
    }

    let disposed = false;
    setIsReviewLoading(true);

    void window.podcastStudioApi
      .readProjectTextFile(
        scriptArtifact.relativePath,
      )
      .then((file) => {
        if (!disposed) {
          setReviewContent(file.content);
        }
      })
      .catch((error) => {
        if (!disposed) {
          notify(
            error instanceof Error
              ? `Không thể đọc script artifact: ${error.message}`
              : 'Không thể đọc script artifact.',
          );
        }
      })
      .finally(() => {
        if (!disposed) {
          setIsReviewLoading(false);
        }
      });

    return () => {
      disposed = true;
    };
  }, [
    notify,
    scriptArtifact?.relativePath,
    workflowState?.status,
  ]);

  function handleScenarioSelect(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setSelectedScenarioId(
      event.currentTarget.value,
    );
    setPromptValues({});
  }

  function handleVariableChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const key =
      event.currentTarget.dataset.variableKey;
    const value = event.currentTarget.value;

    if (!key) return;

    setPromptValues((current) =>
      Object.assign(
        {},
        current,
        Object.fromEntries([[key, value]]),
      ),
    );
  }

  function updateStartField(
    activityId: string,
    fieldName: string,
    value: unknown,
  ) {
    const fieldId = `${activityId}:${fieldName}`;

    setStartFormValues((current) => ({
      ...current,
      [activityId]: {
        ...(current[activityId] || {}),
        [fieldName]: value,
      },
    }));
    setStartFormErrors((current) => {
      if (!current[fieldId]) return current;

      const next = {
        ...current,
      };
      delete next[fieldId];
      return next;
    });
  }

  function handleDynamicFieldChange(
    event: React.ChangeEvent<
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
    >,
  ) {
    const activityId =
      event.currentTarget.dataset.activityId;
    const fieldName =
      event.currentTarget.dataset.fieldName;
    const fieldType =
      event.currentTarget.dataset.fieldType;

    if (!activityId || !fieldName) return;

    const rawValue = event.currentTarget.value;
    updateStartField(
      activityId,
      fieldName,
      fieldType === 'list'
        ? rawValue
            .split('\n')
            .map((item) => item.trim())
            .filter(Boolean)
        : fieldType === 'number' &&
            rawValue !== ''
          ? Number(rawValue)
          : rawValue,
    );
  }

  function validateDynamicStartForm() {
    const errors: Record<string, string> = {};

    dynamicGroups.forEach((group) => {
      group.fields.forEach((field) => {
        if (!field.collectAtStart) return;

        const value =
          startFormValues[group.activityId]?.[
            field.name
          ] ?? field.defaultValue;
        const empty =
          value === null ||
          value === undefined ||
          (typeof value === 'string' &&
            !value.trim()) ||
          (Array.isArray(value) &&
            value.length === 0);

        if (field.required && empty) {
          errors[field.id] =
            `${field.label} là bắt buộc.`;
          return;
        }

        const minLength = Number(
          field.validation.minLength,
        );
        if (
          !empty &&
          Number.isFinite(minLength) &&
          (typeof value === 'string' ||
            Array.isArray(value)) &&
          value.length < minLength
        ) {
          errors[field.id] =
            `${field.label} cần ít nhất ${minLength} ký tự hoặc phần tử.`;
        }
      });
    });

    setStartFormErrors(errors);
    const firstError =
      Object.values(errors)[0];
    if (firstError) notify(firstError);

    return Object.keys(errors).length === 0;
  }

  function renderDynamicField(
    groupActivityId: string,
    field: WorkflowStartFormField,
  ) {
    const value =
      startFormValues[groupActivityId]?.[
        field.name
      ] ??
      field.defaultValue ??
      (field.type === 'list' ? [] : '');
    const commonProps = {
      'data-activity-id': groupActivityId,
      'data-field-name': field.name,
      'data-field-type': field.type,
      disabled: pendingAction !== null,
      onChange: handleDynamicFieldChange,
    };

    if (field.type === 'textarea') {
      return (
        <textarea
          {...commonProps}
          className="textarea"
          value={String(value)}
          rows={4}
        />
      );
    }

    if (field.type === 'list') {
      return (
        <textarea
          {...commonProps}
          className="textarea"
          value={
            Array.isArray(value)
              ? value.join('\n')
              : String(value)
          }
          rows={4}
          placeholder="Mỗi dòng là một giá trị"
        />
      );
    }

    if (field.type === 'select') {
      return (
        <select
          {...commonProps}
          className="select"
          value={String(value)}
        >
          <option value="">Chọn giá trị</option>
          {field.options.map((option) => {
            const optionValue =
              typeof option === 'object' &&
              option !== null
                ? String(
                    (option as {
                      value?: unknown;
                    }).value ?? '',
                  )
                : String(option);
            const optionLabel =
              typeof option === 'object' &&
              option !== null
                ? String(
                    (option as {
                      label?: unknown;
                    }).label ?? optionValue,
                  )
                : optionValue;

            return (
              <option
                key={optionValue}
                value={optionValue}
              >
                {optionLabel}
              </option>
            );
          })}
        </select>
      );
    }

    return (
      <input
        {...commonProps}
        className="input"
        type={
          field.type === 'number'
            ? 'number'
            : 'text'
        }
        value={String(value)}
        min={
          field.validation.min === undefined
            ? undefined
            : Number(field.validation.min)
        }
        max={
          field.validation.max === undefined
            ? undefined
            : Number(field.validation.max)
        }
        placeholder={
          field.type === 'file-reference'
            ? 'Đường dẫn file trong Project'
            : undefined
        }
      />
    );
  }

  function handleRunModeChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setRunMode(
      event.currentTarget.value === 'parallel'
        ? 'parallel'
        : 'sequential',
    );
  }

  function handleWorkerCountChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setWorkerCount(
      Math.max(
        1,
        Math.min(
          5,
          Number(event.currentTarget.value) ||
            1,
        ),
      ),
    );
  }

  function handleContinueSessionChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setContinueSession(
      event.currentTarget.checked,
    );
  }

  function handleCharLimitChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setCharLimit(
      Math.max(
        1,
        Number(event.currentTarget.value) ||
          450,
      ),
    );
  }

  function handleOpenScriptArtifact() {
    if (scriptArtifact?.relativePath) {
      void window.podcastStudioApi.openProjectPath(
        scriptArtifact.relativePath,
      );
      return;
    }

    if (scriptArtifact?.filePath) {
      void window.podcastStudioApi.openPath(
        scriptArtifact.filePath,
      );
    }
  }

  async function handleStartWorkflow() {
    if (!selectedDefinition) {
      notify(
        'Dự án chưa được gán Workflow. Vui lòng gán một Published Workflow trước khi bắt đầu.',
      );
      return;
    }

    if (
      hasDynamicStartForm &&
      !validateDynamicStartForm()
    ) {
      return;
    }

    if (hasDynamicStartForm) {
      setPendingAction('start');
      try {
        const state =
          await window.podcastStudioApi.startWorkflow({
            definitionId:
              selectedDefinition.definitionId,
            definitionVersion:
              selectedDefinition.definitionVersion,
            variables: {
              startFormValues,
            },
            metadata: {
              startedFrom:
                'dynamic-workflow-start-form',
            },
          });
        setWorkflowState(state);
        setWorkflowDashboard(
          await window.podcastStudioApi
            .getWorkflowDashboard(
              state.instanceId,
            ),
        );
        notify(
          `Đã bắt đầu ${startConfiguration?.definitionName || 'Workflow'}.`,
        );
      } catch (error) {
        notify(
          error instanceof Error
            ? `Không thể bắt đầu workflow: ${error.message}`
            : 'Không thể bắt đầu workflow.',
        );
      } finally {
        setPendingAction(null);
      }
      return;
    }

    if (!selectedScenario) {
      notify(
        'Vui lòng chọn Scenario Template.',
      );
      return;
    }

    const missingVariable =
      scenarioVariables.find(
        (key) =>
          !String(
            promptValues[key] || '',
          ).trim(),
      );

    if (missingVariable) {
      notify(
        `Vui lòng nhập biến \${${missingVariable}}.`,
      );
      return;
    }

    setPendingAction('start');
    try {
      const state =
        await window.podcastStudioApi.startWorkflow({
          definitionId: 'daily-podcast-pilot',
          definitionVersion: 1,
          variables: {
            reviewApproved: false,
          },
          pilotConfiguration: {
            scenario: selectedScenario,
            scenarioId: String(
              selectedScenario.id ||
                selectedScenario.title,
            ),
            values: promptValues,
            worker: {
              mode: runMode,
              workerCount:
                runMode === 'parallel'
                  ? workerCount
                  : 1,
              startAt: 0,
            },
            studio: {
              continueSession:
                continueSession &&
                Boolean(
                  runnerSettings.historyUrl,
                ),
              historyUrl:
                runnerSettings.historyUrl ||
                '',
            },
            splitOptions: {
              chunkCount: 1,
              overlapLines: 0,
              charLimit,
              splitBySpeaker: true,
              preserveQuotes: true,
            },
          },
          metadata: {
            startedFrom: 'workflow-pilot-ui',
            scenarioId:
              selectedScenario.id ||
              selectedScenario.title,
          },
        });
      setWorkflowState(state);
      setWorkflowDashboard(
        await window.podcastStudioApi
          .getWorkflowDashboard(
            state.instanceId,
          ),
      );
      notify('Đã bắt đầu Daily Podcast BPMN Pilot.');
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể bắt đầu workflow: ${error.message}`
          : 'Không thể bắt đầu workflow.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleReviewDecision(
    activity: WorkflowActivityState,
    decision:
      | 'approve'
      | 'reject'
      | 'return',
  ) {
    const actionKey = `${activity.activityId}:${activity.executionId || activity.activityId}`;
    setPendingAction(
      `${decision}:${activity.executionId || activity.activityId}`,
    );
    try {
      const state =
        await window.podcastStudioApi.completeWorkflowUserTask({
          instanceId: workflowState!.instanceId,
          activityId: activity.activityId,
          executionId: activity.executionId,
          decision,
          submissionId:
            `manual:${workflowState!.instanceId}:${actionKey}:${decision}`,
          variables: {
            manualTaskNote:
              manualTaskNotes[actionKey] ||
              '',
          },
        });
      setWorkflowState(state);
      setWorkflowDashboard(
        await window.podcastStudioApi
          .getWorkflowDashboard(
            state.instanceId,
          ),
      );
      notify(
        decision === 'approve'
          ? 'Đã gửi kết quả Approve. BPMN Gateway quyết định bước tiếp theo.'
          : decision === 'reject'
            ? 'Đã gửi kết quả Reject. BPMN Gateway quyết định bước tiếp theo.'
            : 'Đã gửi kết quả Return. BPMN Gateway quyết định bước tiếp theo.',
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể hoàn thành User Task: ${error.message}`
          : 'Không thể hoàn thành User Task.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  function handleReviewDecisionClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const activityId =
      event.currentTarget.dataset.activityId;
    const executionId =
      event.currentTarget.dataset.executionId || null;
    const decision =
      event.currentTarget.dataset.decision;

    if (
      !activityId ||
      (decision !== 'approve' &&
        decision !== 'reject' &&
        decision !== 'return')
    ) {
      notify(
        'Không xác định được User Task hoặc quyết định cần gửi.',
      );
      return;
    }

    const activity = waitingTasks.find(
      (item) =>
        item.activityId === activityId &&
        item.executionId === executionId,
    );

    if (!activity) {
      notify(
        'User Task không còn ở trạng thái chờ duyệt.',
      );
      return;
    }

    void handleReviewDecision(activity, decision);
  }

  function handleManualTaskNoteChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    const actionKey =
      event.currentTarget.dataset.actionKey;
    if (!actionKey) return;

    setManualTaskNotes((current) =>
      Object.assign(
        {},
        current,
        Object.fromEntries([
          [
            actionKey,
            event.currentTarget.value,
          ],
        ]),
      ),
    );
  }

  function handleTaskActionNoteChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    const executionId =
      event.currentTarget.dataset.executionId;
    if (!executionId) return;

    setTaskActionNotes((current) =>
      Object.assign(
        {},
        current,
        Object.fromEntries([
          [
            executionId,
            event.currentTarget.value,
          ],
        ]),
      ),
    );
  }

  async function refreshWorkflowRuntime(
    instanceId: string,
  ) {
    const [state, dashboard] =
      await Promise.all([
        window.podcastStudioApi
          .getWorkflowState(instanceId),
        window.podcastStudioApi
          .getWorkflowDashboard(instanceId),
      ]);
    setWorkflowState(state);
    setWorkflowDashboard(dashboard);
  }

  async function handleTaskRetryClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const executionId =
      event.currentTarget.dataset.executionId;
    if (!workflowState || !executionId) {
      return;
    }

    const activity = workflowDashboard?.activities.find(
      (a) => a.executionId === executionId,
    );
    const isNeedsReconciliation =
      activity?.status === 'needs-reconciliation';
    const auditReason = taskActionNotes[executionId]?.trim() || '';

    if (isNeedsReconciliation && !auditReason) {
      notify(
        'Vui lòng nhập lý do / ghi chú đối soát side effect trước khi retry task needs-reconciliation.',
      );
      return;
    }

    setPendingAction(
      `retry:${executionId}`,
    );
    try {
      const dashboard =
        await window.podcastStudioApi
          .retryWorkflowTask({
            instanceId:
              workflowState.instanceId,
            executionId,
            submissionId:
              `retry:${workflowState.instanceId}:${executionId}`,
            reason: auditReason,
            sideEffectReconciled: isNeedsReconciliation,
          });
      setWorkflowDashboard(dashboard);
      await refreshWorkflowRuntime(
        workflowState.instanceId,
      );
      notify(
        'Retry attempt mới đã hoàn thành. Execution và idempotency key cũ được giữ nguyên trong audit history.',
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể retry Task: ${error.message}`
          : 'Không thể retry Task.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleInspectReconciliationClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const executionId =
      event.currentTarget.dataset.executionId;
    if (!workflowState || !executionId) {
      return;
    }

    setPendingAction(
      `inspect:${executionId}`,
    );
    try {
      const report =
        await window.podcastStudioApi
          .inspectWorkflowReconciliation({
            instanceId:
              workflowState.instanceId,
            executionId,
          });
      setReconciliationReports((prev) => ({
        ...prev,
        [executionId]: report,
      }));
      notify(
        report.reconciliationWarning ||
          (report.canConfirm
            ? `Đối soát hợp lệ: ${report.validArtifacts.length} artifact đã commit, output có thể xác nhận.`
            : `Chưa thể xác nhận: ${report.invalidArtifacts.length} artifact thiếu/hỏng hoặc output chưa có. Không có automatic retry.`),
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể kiểm tra reconciliation: ${error.message}`
          : 'Không thể kiểm tra reconciliation.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleConfirmReconciliationClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const executionId =
      event.currentTarget.dataset.executionId;
    if (!workflowState || !executionId) {
      return;
    }

    setPendingAction(
      `confirm:${executionId}`,
    );
    try {
      const dashboard =
        await window.podcastStudioApi
          .confirmWorkflowReconciliation({
            instanceId:
              workflowState.instanceId,
            executionId,
            submissionId:
              `reconcile-confirm:${workflowState.instanceId}:${executionId}`,
            note:
              taskActionNotes[executionId] ||
              '',
          });
      setWorkflowDashboard(dashboard);
      await refreshWorkflowRuntime(
        workflowState.instanceId,
      );
      notify(
        'Đã xác nhận output và artifact hiện có. Output cũ được giữ nguyên và quyết định đã ghi audit.',
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể xác nhận reconciliation: ${error.message}`
          : 'Không thể xác nhận reconciliation.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  async function handleCancelWorkflow() {
    if (!workflowState) return;

    setPendingAction('cancel');
    try {
      const state =
        await window.podcastStudioApi.cancelWorkflow(
          workflowState.instanceId,
        );
      setWorkflowState(state);
      notify('Workflow đã được hủy an toàn.');
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể hủy workflow: ${error.message}`
          : 'Không thể hủy workflow.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  const canStart =
    !workflowState ||
    terminalStatuses.has(workflowState.status);
  const canCancel =
    workflowState &&
    !terminalStatuses.has(workflowState.status) &&
    workflowState.status !== 'cancelling';
  const waitingTasks =
    workflowState?.waitingActivities || [];
  const runtimeInputForms =
    workflowState?.runtimeInputForms || [];
  const reviewTasks = waitingTasks.filter(
    (activity) =>
      activity.metadata?.waitingType !==
      'runtime-input',
  );

  function getRuntimeInputFormKey(
    activityId: string,
    executionId: string,
  ) {
    return `${activityId}:${executionId}`;
  }

  function handleRuntimeInputChange(
    event: React.ChangeEvent<
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
    >,
  ) {
    const formKey =
      event.currentTarget.dataset.formKey;
    const fieldName =
      event.currentTarget.dataset.fieldName;
    const fieldType =
      event.currentTarget.dataset.fieldType;

    if (!formKey || !fieldName) return;

    const rawValue = event.currentTarget.value;
    const value =
      fieldType === 'list'
        ? rawValue
            .split('\n')
            .map((item) => item.trim())
            .filter(Boolean)
        : fieldType === 'number' &&
            rawValue !== ''
          ? Number(rawValue)
          : rawValue;

    setRuntimeInputValues((current) =>
      Object.assign(
        {},
        current,
        Object.fromEntries([
          [
            formKey,
            Object.assign(
              {},
              current[formKey] || {},
              Object.fromEntries([
                [fieldName, value],
              ]),
            ),
          ],
        ]),
      ),
    );
    setRuntimeInputErrors((current) => {
      const errorKey = `${formKey}:${fieldName}`;
      if (!current[errorKey]) return current;

      const next = {
        ...current,
      };
      delete next[errorKey];
      return next;
    });
  }

  async function handleRuntimeInputSubmit(
    form: (typeof runtimeInputForms)[number],
  ) {
    const formKey = getRuntimeInputFormKey(
      form.activityId,
      form.executionId,
    );
    const values =
      runtimeInputValues[formKey] || {};
    const errors: Record<string, string> = {};

    form.requiredFields.forEach((field) => {
      const value =
        values[field.name] ??
        field.defaultValue;
      const empty =
        value === null ||
        value === undefined ||
        (typeof value === 'string' &&
          !value.trim()) ||
        (Array.isArray(value) &&
          value.length === 0);

      if (field.required && empty) {
        errors[`${formKey}:${field.name}`] =
          `${field.label} là bắt buộc.`;
      }
    });

    setRuntimeInputErrors(errors);
    const firstError =
      Object.values(errors)[0];
    if (firstError) {
      notify(firstError);
      return;
    }

    setPendingAction(
      `runtime-input:${formKey}`,
    );
    try {
      const state =
        await window.podcastStudioApi
          .submitWorkflowRuntimeInput({
            instanceId: form.instanceId,
            activityId: form.activityId,
            executionId: form.executionId,
            input: values,
            submissionId:
              `ui:${form.instanceId}:${form.activityId}:${form.executionId}`,
          });
      setWorkflowState(state);
      setWorkflowDashboard(
        await window.podcastStudioApi
          .getWorkflowDashboard(
            state.instanceId,
          ),
      );
      setRuntimeInputValues((current) => {
        const next = {
          ...current,
        };
        delete next[formKey];
        return next;
      });
      notify(
        `Đã gửi runtime input cho ${form.activityId}.`,
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? `Không thể gửi runtime input: ${error.message}`
          : 'Không thể gửi runtime input.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  function handleRuntimeInputSubmitClick(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    const activityId =
      event.currentTarget.dataset.activityId;
    const executionId =
      event.currentTarget.dataset.executionId;

    if (!activityId || !executionId) return;

    const form = runtimeInputForms.find(
      (candidate) =>
        candidate.activityId === activityId &&
        candidate.executionId === executionId,
    );

    if (!form) {
      notify(
        'Runtime Input Form không còn ở trạng thái chờ.',
      );
      return;
    }

    void handleRuntimeInputSubmit(form);
  }

  return (
    <div className={`surface-container ${styles.page}`}>
      <div className={`surface-header ${styles.header}`}>
        <div>
          <h1 className="surface-title flex-row gap-2">
            <Workflow
              size={20}
              strokeWidth={2}
              className="text-accent"
            />
            <span>BPMN Workflow Pilot</span>
          </h1>
          <p className="text-muted text-sm">
            Generate Script → Review Script → Gateway →
            Split Script
          </p>
        </div>
        <div className={styles.headerActions}>
          <Button
            variant="secondary"
            onClick={loadActiveWorkflow}
            disabled={isLoading || pendingAction !== null}
            icon={
              <RefreshCw
                size={14}
                strokeWidth={1.8}
              />
            }
          >
            Làm mới
          </Button>
          {canStart && (
            <Button
              onClick={handleStartWorkflow}
              disabled={pendingAction !== null}
              icon={
                <Play size={14} strokeWidth={1.8} />
              }
            >
              Start Workflow
            </Button>
          )}
          {canCancel && (
            <Button
              variant="secondary"
              onClick={handleCancelWorkflow}
              disabled={pendingAction !== null}
              icon={
                <CircleStop
                  size={14}
                  strokeWidth={1.8}
                />
              }
            >
              Cancel Workflow
            </Button>
          )}
        </div>
      </div>

      {!workflowState ? (
        <div className={styles.content}>
          <div className={`surface-card ${styles.configPanel}`}>
            <div className="card-header">
              <div className="card-title flex-row gap-2">
                <Workflow
                  size={16}
                  strokeWidth={1.8}
                />
                <span>
                  Cấu hình Real Scenario Executor
                </span>
              </div>
              <span className="badge badge-accent">
                {availableTemplates.length}{' '}
                templates
              </span>
            </div>

            <div className={styles.form}>
              {!selectedDefinition && (
                <div style={{ padding: '24px 16px', textAlign: 'center' }}>
                  <h4 style={{ marginBottom: '8px' }}>
                    Dự án chưa được gán Workflow
                  </h4>
                  <p
                    style={{
                      color: 'var(--text-muted, #94a3b8)',
                      marginBottom: '16px',
                      fontSize: '13px',
                    }}
                  >
                    Vui lòng chọn một Published Workflow để sản xuất podcast, hoặc mở BPMN Designer để thiết kế và publish quy trình mới.
                  </p>
                  {publishedWorkflows.length === 0 ? (
                    <p
                      style={{
                        color: 'var(--text-secondary, #cbd5e1)',
                        fontSize: '12px',
                      }}
                    >
                      Chưa có Workflow nào được Publish. Vui lòng mở <strong>BPMN Designer</strong> trên thanh điều hướng để thiết kế và bấm <strong>Publish</strong>.
                    </p>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        gap: '8px',
                        justifyContent: 'center',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                      }}
                    >
                      <select
                        className="select"
                        value={assignKey}
                        onChange={handleAssignKeyChange}
                        style={{ maxWidth: '320px' }}
                        disabled={pendingAction !== null}
                      >
                        {publishedWorkflows.map((def) => (
                          <option
                            key={`${def.definitionId}:${def.version}`}
                            value={`${def.definitionId}:${def.version}`}
                          >
                            {def.metadata?.name || def.definitionId} · v{def.version}
                          </option>
                        ))}
                      </select>
                      <Button
                        variant="primary"
                        onClick={handleAssignWorkflow}
                        disabled={!assignKey || pendingAction !== null}
                      >
                        Gán Workflow
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {selectedDefinition && hasDynamicStartForm && (
                <>
                  <div className={styles.scenarioMeta}>
                    Definition:{' '}
                    <span className="font-mono">
                      {
                        startConfiguration
                          ?.definitionName
                      }{' '}
                      v
                      {
                        startConfiguration
                          ?.definitionVersion
                      }
                    </span>
                  </div>

                  {dynamicGroups.map((group) => (
                    <section
                      key={group.activityId}
                      className={
                        styles.startFormGroup
                      }
                    >
                      <div
                        className={
                          styles.startFormGroupHeader
                        }
                      >
                        <div>
                          <strong>
                            {group.activityName}
                          </strong>
                          <span>
                            {group.scenarioName}
                          </span>
                        </div>
                        <span className="badge">
                          {group.activityId}
                        </span>
                      </div>

                      {group.fields.map((field) =>
                        field.collectAtStart ? (
                          <label
                            key={field.id}
                            className={
                              styles.variableField
                            }
                          >
                            <span
                              className={
                                styles.dynamicFieldLabel
                              }
                            >
                              {field.label}
                              {field.required
                                ? ' *'
                                : ''}
                            </span>
                            {field.description && (
                              <small
                                className={
                                  styles.helperText
                                }
                              >
                                {field.description}
                              </small>
                            )}
                            {renderDynamicField(
                              group.activityId,
                              field,
                            )}
                            {startFormErrors[
                              field.id
                            ] && (
                              <small
                                className={
                                  styles.fieldError
                                }
                              >
                                {
                                  startFormErrors[
                                    field.id
                                  ]
                                }
                              </small>
                            )}
                          </label>
                        ) : (
                          <div
                            key={field.id}
                            className={
                              styles.resolvedField
                            }
                          >
                            <span>{field.label}</span>
                            <span className="badge">
                              {field.source ===
                              'previous-task-output'
                                ? 'Previous Task Output'
                                : field.source ===
                                    'static-configuration'
                                  ? 'Static Configuration'
                                  : 'Thu thập khi đến task'}
                            </span>
                          </div>
                        ),
                      )}
                    </section>
                  ))}
                </>
              )}

              {selectedDefinition && !hasDynamicStartForm && (
                <>
              <label className={styles.field}>
                <span>
                  SCENARIO TEMPLATE
                </span>
                <select
                  className="select"
                  value={selectedScenarioId}
                  onChange={handleScenarioSelect}
                  disabled={
                    pendingAction !== null
                  }
                >
                  <option value="">
                    Chọn Scenario Template
                  </option>
                  {availableTemplates.map(
                    (template) => (
                      <option
                        key={String(
                          template.id ||
                            template.title,
                        )}
                        value={String(
                          template.id ||
                            template.title,
                        )}
                      >
                        {template.group
                          ? `[${template.group}] `
                          : ''}
                        {template.title}
                      </option>
                    ),
                  )}
                </select>
              </label>

              {selectedScenario && (
                <div className={styles.scenarioMeta}>
                  Scenario ID:{' '}
                  <span className="font-mono">
                    {selectedScenario.id ||
                      selectedScenario.title}
                  </span>
                </div>
              )}

              {scenarioVariables.map(
                (variableKey) => (
                  <label
                    key={variableKey}
                    className={styles.variableField}
                  >
                    <span className={styles.variableLabel}>
                      {`\${${variableKey}}`}
                    </span>
                    <input
                      type="text"
                      className="input"
                      data-variable-key={
                        variableKey
                      }
                      value={
                        promptValues[
                          variableKey
                        ] || ''
                      }
                      onChange={
                        handleVariableChange
                      }
                      disabled={
                        pendingAction !== null
                      }
                      placeholder={`Nhập ${variableKey}`}
                    />
                  </label>
                ),
              )}

              <div className={styles.executionGrid}>
                <label className={styles.field}>
                  <span>
                    EXECUTION MODE
                  </span>
                  <select
                    className="select"
                    value={runMode}
                    onChange={
                      handleRunModeChange
                    }
                    disabled={
                      pendingAction !== null
                    }
                  >
                    <option value="sequential">
                      Sequential
                    </option>
                    <option value="parallel">
                      Parallel
                    </option>
                  </select>
                </label>

                <label className={styles.field}>
                  <span>
                    WORKERS
                  </span>
                  <input
                    type="number"
                    className="input"
                    min={1}
                    max={5}
                    value={
                      runMode === 'parallel'
                        ? workerCount
                        : 1
                    }
                    onChange={
                      handleWorkerCountChange
                    }
                    disabled={
                      runMode !== 'parallel' ||
                      pendingAction !== null
                    }
                  />
                </label>

                <label className={styles.field}>
                  <span>
                    CHUNK CHAR LIMIT
                  </span>
                  <input
                    type="number"
                    className="input"
                    min={1}
                    value={charLimit}
                    onChange={
                      handleCharLimitChange
                    }
                    disabled={
                      pendingAction !== null
                    }
                  />
                </label>

                <label className={styles.sessionToggleField}>
                  <span className={styles.sessionToggleCopy}>
                    <strong>
                      Tiếp tục AI Studio conversation
                    </strong>
                    <small>
                      Dùng lại phiên đã lưu của Project
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    className={styles.sessionToggleInput}
                    checked={continueSession}
                    onChange={
                      handleContinueSessionChange
                    }
                    disabled={
                      !runnerSettings.historyUrl ||
                      pendingAction !== null
                    }
                  />
                </label>
              </div>

              {!runnerSettings.historyUrl && (
                <div className={styles.helperText}>
                  Project chưa có conversation URL.
                  Lần chạy đầu sẽ dùng new chat và
                  ScenarioStudioHost tự lưu URL phiên.
                </div>
              )}
                </>
              )}
            </div>
          </div>

          <div className={`surface-card ${styles.emptyPanel}`}>
            <div className={styles.emptyState}>
              <Workflow
                size={34}
                strokeWidth={1.5}
              />
              <strong>
                Chưa có active Process Instance
              </strong>
              <span className="text-sm">
                Chọn Scenario, nhập prompt variables
                và bấm Start Workflow.
              </span>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="surface-card flex-between">
            <div className="flex-col gap-1">
              <span className="text-muted text-xs">
                PROCESS STATUS
              </span>
              <span className="font-mono">
                {statusLabels[workflowState.status]}
              </span>
            </div>
            <div className="flex-col gap-1">
              <span className="text-muted text-xs">
                DEFINITION
              </span>
              <span className="font-mono text-sm">
                {workflowState.definitionId} v
                {workflowState.definitionVersion}
              </span>
            </div>
            <div className="flex-col gap-1">
              <span className="text-muted text-xs">
                INSTANCE
              </span>
              <span className="font-mono text-xs">
                {workflowState.instanceId}
              </span>
            </div>
            <span
              className={`badge ${
                workflowState.status === 'completed'
                  ? 'badge-success'
                  : workflowState.status === 'failed' ||
                      workflowState.status ===
                        'needs-reconciliation'
                    ? 'badge-danger'
                    : 'badge-accent'
              }`}
            >
              {workflowState.status === 'completed' ? (
                <CheckCircle2 size={12} />
              ) : workflowState.status === 'failed' ||
                workflowState.status ===
                  'needs-reconciliation' ? (
                <ShieldAlert size={12} />
              ) : (
                <RotateCcw size={12} />
              )}
              {statusLabels[workflowState.status]}
            </span>
          </div>

          {workflowState.error && (
            <div className="surface-card">
              <div className="flex-row gap-2">
                <ShieldAlert
                  size={17}
                  className="text-danger"
                />
                <div className="flex-col gap-1">
                  <strong>
                    {workflowState.error.code ||
                      'WORKFLOW_ERROR'}
                  </strong>
                  <span className="text-sm text-muted">
                    {workflowState.error.message}
                  </span>
                </div>
              </div>
            </div>
          )}

          {workflowDashboard && (
            <>
              <DynamicWorkflowDashboard
                dashboard={workflowDashboard}
              />

              {workflowDashboard.activities
                .filter((activity) =>
                  [
                    'failed',
                    'needs-reconciliation',
                  ].includes(
                    activity.status,
                  ),
                )
                .map((activity) => (
                  <div
                    key={`task-action:${activity.executionId}`}
                    className="surface-card"
                  >
                    <div className="card-header">
                      <div className="card-title flex-row gap-2">
                        <ShieldAlert
                          size={16}
                          strokeWidth={1.8}
                        />
                        <span>
                          {activity.status ===
                          'needs-reconciliation'
                            ? 'Reconciliation'
                            : 'Retry Failed Task'}
                          : {activity.name}
                        </span>
                      </div>
                      <span
                        className={
                          activity.status ===
                          'needs-reconciliation'
                            ? styles.dashboardStatusFailed
                            : styles.dashboardStatusFailed
                        }
                      >
                        {
                          dashboardStatusLabels[
                            activity.status
                          ]
                        }
                      </span>
                    </div>

                    <div className={styles.form}>
                      <div className="text-sm text-muted">
                        <div>
                          Activity:{' '}
                          <span className="font-mono">
                            {activity.activityId}
                          </span>
                        </div>
                        <div>
                          Execution:{' '}
                          <span className="font-mono">
                            {activity.executionId}
                          </span>
                        </div>
                        <div>
                          Attempt:{' '}
                          {String(
                            activity.metadata
                              .attempt || 1,
                          )}
                        </div>
                        <div>
                          Artifacts:{' '}
                          {
                            activity.artifacts
                              .length
                          }
                        </div>
                      </div>

                      {activity.error && (
                        <div
                          className={
                            styles.dashboardError
                          }
                        >
                          <strong>
                            {activity.error.code ||
                              'TASK_FAILED'}
                          </strong>
                          <span>
                            {activity.error.message}
                          </span>
                        </div>
                      )}

                      {activity.status ===
                        'needs-reconciliation' && (
                        <div className="surface-card">
                          <div className="flex-row gap-2">
                            <ShieldAlert
                              size={16}
                              className="text-warning"
                            />
                            <span className="text-sm text-muted">
                              {reconciliationReports[
                                activity.executionId || ''
                              ]?.reconciliationWarning ||
                                'Task đang ở trạng thái Cần đối soát. Bắt buộc kiểm tra artifact và đối soát side effect trước khi quyết định Xác nhận hoặc Retry.'}
                            </span>
                          </div>
                        </div>
                      )}

                      <label
                        className={
                          styles.variableField
                        }
                      >
                        <span
                          className={
                            styles.dynamicFieldLabel
                          }
                        >
                          {activity.status ===
                          'needs-reconciliation'
                            ? 'Ghi chú đối soát side effect (bắt buộc khi retry)'
                            : 'Lý do / ghi chú audit'}
                        </span>
                        <textarea
                          className="textarea"
                          rows={3}
                          data-execution-id={
                            activity.executionId ||
                            ''
                          }
                          value={
                            taskActionNotes[
                              activity.executionId ||
                                ''
                            ] || ''
                          }
                          onChange={
                            handleTaskActionNoteChange
                          }
                          disabled={
                            pendingAction !==
                            null
                          }
                        />
                      </label>

                      <div className="flex-row gap-2">
                        {activity.status ===
                          'needs-reconciliation' && (
                          <>
                            <Button
                              variant="secondary"
                              data-execution-id={
                                activity.executionId ||
                                ''
                              }
                              onClick={
                                handleInspectReconciliationClick
                              }
                              disabled={
                                pendingAction !==
                                null
                              }
                            >
                              Kiểm tra artifact
                            </Button>
                            <Button
                              data-execution-id={
                                activity.executionId ||
                                ''
                              }
                              onClick={
                                handleConfirmReconciliationClick
                              }
                              disabled={
                                pendingAction !==
                                null
                              }
                            >
                              Xác nhận output hợp lệ
                            </Button>
                          </>
                        )}
                        <Button
                          variant="secondary"
                          data-execution-id={
                            activity.executionId ||
                            ''
                          }
                          onClick={
                            handleTaskRetryClick
                          }
                          disabled={
                            pendingAction !==
                            null
                          }
                          icon={
                            <RotateCcw
                              size={14}
                              strokeWidth={1.8}
                            />
                          }
                        >
                          {activity.status ===
                          'needs-reconciliation'
                            ? 'Đối soát & Retry'
                            : 'Retry an toàn'}
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
            </>
          )}

          {runtimeInputForms.map((form) => {
            const formKey =
              getRuntimeInputFormKey(
                form.activityId,
                form.executionId,
              );
            const values =
              runtimeInputValues[formKey] ||
              {};

            return (
              <div
                key={formKey}
                className="surface-card"
              >
                <div className="card-header">
                  <div className="card-title flex-row gap-2">
                    <ShieldAlert
                      size={16}
                      strokeWidth={1.8}
                    />
                    <span>
                      Runtime Input:{' '}
                      {form.activityId}
                    </span>
                  </div>
                  <span className="badge badge-accent">
                    Waiting for Input
                  </span>
                </div>

                <p className="text-sm text-muted">
                  BPMN đang tạm dừng trước khi
                  dispatch executor. Nhập đủ dữ
                  liệu để tiếp tục đúng activity
                  hiện tại.
                </p>

                <div className={styles.form}>
                  {form.requiredFields.map(
                    (field) => {
                      const value =
                        values[field.name] ??
                        field.defaultValue ??
                        (field.type === 'list'
                          ? []
                          : '');
                      const commonProps = {
                        'data-form-key':
                          formKey,
                        'data-field-name':
                          field.name,
                        'data-field-type':
                          field.type,
                        disabled:
                          pendingAction !==
                          null,
                        onChange:
                          handleRuntimeInputChange,
                      };
                      const error =
                        runtimeInputErrors[
                          `${formKey}:${field.name}`
                        ];

                      return (
                        <label
                          key={field.name}
                          className={
                            styles.variableField
                          }
                        >
                          <span
                            className={
                              styles.dynamicFieldLabel
                            }
                          >
                            {field.label}
                            {field.required
                              ? ' *'
                              : ''}
                          </span>
                          {field.description && (
                            <small className="text-muted">
                              {
                                field.description
                              }
                            </small>
                          )}
                          {field.type ===
                          'select' ? (
                            <select
                              {...commonProps}
                              className="select"
                              value={String(
                                value,
                              )}
                            >
                              <option value="">
                                Chọn giá trị
                              </option>
                              {field.options.map(
                                (option) => {
                                  const optionValue =
                                    typeof option ===
                                      'object' &&
                                    option !==
                                      null
                                      ? String(
                                          (
                                            option as {
                                              value?: unknown;
                                            }
                                          )
                                            .value ??
                                            '',
                                        )
                                      : String(
                                          option,
                                        );
                                  const optionLabel =
                                    typeof option ===
                                      'object' &&
                                    option !==
                                      null
                                      ? String(
                                          (
                                            option as {
                                              label?: unknown;
                                            }
                                          )
                                            .label ??
                                            optionValue,
                                        )
                                      : optionValue;

                                  return (
                                    <option
                                      key={
                                        optionValue
                                      }
                                      value={
                                        optionValue
                                      }
                                    >
                                      {
                                        optionLabel
                                      }
                                    </option>
                                  );
                                },
                              )}
                            </select>
                          ) : field.type ===
                              'textarea' ||
                            field.type ===
                              'list' ? (
                            <textarea
                              {...commonProps}
                              className="textarea"
                              rows={4}
                              value={
                                Array.isArray(
                                  value,
                                )
                                  ? value.join(
                                      '\n',
                                    )
                                  : String(
                                      value,
                                    )
                              }
                              placeholder={
                                field.type ===
                                'list'
                                  ? 'Mỗi dòng là một giá trị'
                                  : undefined
                              }
                            />
                          ) : (
                            <input
                              {...commonProps}
                              className="input"
                              type={
                                field.type ===
                                'number'
                                  ? 'number'
                                  : 'text'
                              }
                              value={String(
                                value,
                              )}
                              placeholder={
                                field.type ===
                                'file-reference'
                                  ? 'Đường dẫn file trong Project'
                                  : undefined
                              }
                            />
                          )}
                          {error && (
                            <small
                              className={
                                styles.fieldError
                              }
                            >
                              {error}
                            </small>
                          )}
                        </label>
                      );
                    },
                  )}

                  <div className="flex-row gap-2">
                    <Button
                      onClick={
                        handleRuntimeInputSubmitClick
                      }
                      data-activity-id={
                        form.activityId
                      }
                      data-execution-id={
                        form.executionId
                      }
                      disabled={
                        pendingAction !== null
                      }
                      icon={
                        <Play
                          size={14}
                          strokeWidth={1.8}
                        />
                      }
                    >
                      Submit & Resume
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}

          {reviewTasks.map((activity) => (
            <div
              key={`${activity.activityId}:${activity.executionId || 'waiting'}`}
              className="surface-card"
            >
              <div className="card-header">
                <div className="card-title flex-row gap-2">
                  <ShieldAlert
                    size={16}
                    strokeWidth={1.8}
                  />
                  <span>
                    User Task: {activity.name}
                  </span>
                </div>
                <span className="badge badge-accent">
                  Waiting for Human
                </span>
              </div>
              <p className="text-sm text-muted">
                Đây là BPMN User Task đang chờ người dùng.
                Kết quả được gửi vào đúng activation hiện
                tại; BPMN Gateway, không phải Renderer, sẽ
                quyết định bước tiếp theo.
              </p>
              {scriptArtifact && (
                <div
                  className="flex-col gap-2"
                  style={{
                    marginBottom: 16,
                    padding: 14,
                    border:
                      '1px solid var(--border-subtle)',
                    borderRadius: 8,
                  }}
                >
                  <div className="flex-between">
                    <div className="flex-col gap-1">
                      <strong>
                        Script artifact
                      </strong>
                      <span className="text-muted text-xs font-mono">
                        {scriptArtifact.relativePath ||
                          scriptArtifact.filePath}
                      </span>
                    </div>
                    <Button
                      variant="secondary"
                      onClick={
                        handleOpenScriptArtifact
                      }
                    >
                      Mở script
                    </Button>
                  </div>

                  <pre
                    className="text-sm"
                    style={{
                      margin: 0,
                      maxHeight: 280,
                      overflow: 'auto',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {isReviewLoading
                      ? 'Đang tải script...'
                      : reviewContent ||
                        'Script đã được lưu dưới dạng artifact. Bấm “Mở script” để xem trong Project Files.'}
                  </pre>
                </div>
              )}
              <label
                className={
                  styles.variableField
                }
              >
                <span
                  className={
                    styles.dynamicFieldLabel
                  }
                >
                  Ghi chú / kết quả thủ công
                </span>
                <textarea
                  className="textarea"
                  rows={3}
                  data-action-key={`${activity.activityId}:${activity.executionId || activity.activityId}`}
                  value={
                    manualTaskNotes[
                      `${activity.activityId}:${activity.executionId || activity.activityId}`
                    ] || ''
                  }
                  onChange={
                    handleManualTaskNoteChange
                  }
                  disabled={
                    pendingAction !== null
                  }
                />
              </label>
              <div className="flex-row gap-2">
                <Button
                  onClick={handleReviewDecisionClick}
                  data-activity-id={activity.activityId}
                  data-execution-id={
                    activity.executionId || ''
                  }
                  data-decision="approve"
                  disabled={pendingAction !== null}
                  icon={
                    <CheckCircle2
                      size={14}
                      strokeWidth={1.8}
                    />
                  }
                >
                  Approve
                </Button>
                <Button
                  variant="secondary"
                  onClick={handleReviewDecisionClick}
                  data-activity-id={activity.activityId}
                  data-execution-id={
                    activity.executionId || ''
                  }
                  data-decision="reject"
                  disabled={pendingAction !== null}
                  icon={
                    <XCircle
                      size={14}
                      strokeWidth={1.8}
                    />
                  }
                >
                  Reject
                </Button>
                <Button
                  variant="secondary"
                  onClick={handleReviewDecisionClick}
                  data-activity-id={activity.activityId}
                  data-execution-id={
                    activity.executionId || ''
                  }
                  data-decision="return"
                  disabled={pendingAction !== null}
                  icon={
                    <RotateCcw
                      size={14}
                      strokeWidth={1.8}
                    />
                  }
                >
                  Return
                </Button>
              </div>
            </div>
          ))}

          <ActivityList
            title="Active Activities"
            activities={
              workflowState.activeActivities
            }
            emptyLabel="Không có activity đang hoạt động."
          />

          <ActivityList
            title="Waiting User Tasks"
            activities={reviewTasks}
            emptyLabel="Không có User Task đang chờ."
          />
        </>
      )}
    </div>
  );
};
