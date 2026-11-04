import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  CheckCircle2,
  Copy,
  Pause,
  Play,
  Search,
  Square,
  Workflow,
  Zap,
} from 'lucide-react';
import {
  ConfigsData,
  ProjectData,
  ScenarioRunManifest,
  ScenarioRunMode,
  ScenarioRunProgressPayload,
  ScenarioRunnerProjectSettings,
  ScenarioTemplate,
} from '../types';
import { Button } from '../components/Button';
import { ScenarioBrowserHost } from '../components/ScenarioBrowserHost';
import { fuzzySearchScenario } from '../workflow-utils';
import pickerStyles from '../components/ScenarioPicker.module.css';
import styles from './ScenarioRunnerSurface.module.css';

const NEW_CHAT_URL = [
  'https:',
  '',
  'aistudio.google.com',
  'prompts',
  'new_chat',
].join('/');

// URL tiếp tục phiên được lưu riêng trong project.settings.scenarioRunner.historyUrl.
// :codex-annotation{index="1"}

export interface ScenarioRunnerSurfaceProps {
  configs: ConfigsData | null;
  project: ProjectData;
  isActive?: boolean;
}

function getScenarioRunnerSettings(
  project: ProjectData,
): ScenarioRunnerProjectSettings {
  const rawSettings = project.settings?.scenarioRunner;

  if (!rawSettings || typeof rawSettings !== 'object') {
    return {
      /*
       * Project mới chưa có historyUrl phải bắt đầu từ /prompts/new_chat.
       * Không mặc định bật "Tiếp tục phiên", vì Worker Browser sống lâu hơn
       * project và có thể vẫn đang hiển thị phiên của project trước.
       */
      continueSession: false,
      historyUrl: '',
    };
  }

  const settings =
    rawSettings as Partial<ScenarioRunnerProjectSettings>;
  const historyUrl =
    typeof settings.historyUrl === 'string'
      ? settings.historyUrl.trim()
      : '';

  return {
    /*
     * Chỉ cho phép tiếp tục phiên khi project thật sự có URL phiên hợp lệ.
     * Điều này ngăn trạng thái continueSession cũ hoặc không đầy đủ làm
     * Worker tiếp tục chạy trên phiên thuộc project khác.
     */
    continueSession:
      settings.continueSession === true &&
      /^https:\/\/aistudio\.google\.com\/prompts\/[a-zA-Z0-9_-]+(?:[/?#].*)?$/.test(
        historyUrl,
      ) &&
      !historyUrl.endsWith('/new_chat'),
    historyUrl,
  };
}

interface NormalizedStep {
  sequence: number;
  label: string;
  prompt: string;
}

interface ScenarioVariable {
  key: string;
  options: string[];
}

function normalizeTemplates(
  configs: ConfigsData | null,
): ScenarioTemplate[] {
  if (!configs) return [];

  if (Array.isArray(configs.scenarioTemplates)) {
    return configs.scenarioTemplates
      .map((template: any, index: number) => ({
        ...template,
        id: template.id || `scenario-${index + 1}`,
        title:
          template.title ||
          template.name ||
          `Kịch bản ${index + 1}`,
        prompt: template.prompt || '',
        questions: Array.isArray(template.questions)
          ? template.questions
          : [],
      }))
      .filter((template: ScenarioTemplate) => template.title);
  }

  return Object.entries(configs)
    .filter(([, value]) => value && typeof value === 'object')
    .map(([title, value]: [string, any]) => ({
      id: value.id || title,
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
    }));
}

function normalizeSteps(
  template: ScenarioTemplate | null,
): NormalizedStep[] {
  if (!template) return [];

  const questions = Array.isArray(template.questions)
    ? template.questions
    : [];

  const steps = questions
    .map((question: any, index) => ({
      sequence: index + 1,
      label:
        question.label ||
        question.title ||
        `Prompt ${index + 1}`,
      prompt:
        typeof question === 'string'
          ? question
          : String(question.text || question.prompt || ''),
    }))
    .filter((step) => step.prompt.trim());

  if (steps.length > 0) return steps;

  return template.prompt?.trim()
    ? [
        {
          sequence: 1,
          label: template.title || 'Prompt 1',
          prompt: template.prompt,
        },
      ]
    : [];
}

function extractVariables(
  steps: NormalizedStep[],
): ScenarioVariable[] {
  const variables = new Map<string, ScenarioVariable>();

  steps.forEach((step) => {
    const matches = step.prompt.matchAll(
      /\$\{([^}|]+)(?:\|([^}]+))?\}/g,
    );

    for (const match of matches) {
      const key = String(match[1] || '').trim();
      const options = String(match[2] || '')
        .split(',')
        .map((option) => option.trim())
        .filter(Boolean);

      if (
        !key ||
        key === 'previous_output' ||
        /^step_\d+_output$/.test(key)
      ) {
        continue;
      }

      const existingVariable = variables.get(key);

      if (!existingVariable || existingVariable.options.length === 0) {
        variables.set(key, {
          key,
          options,
        });
      }
    }
  });

  return Array.from(variables.values());
}

function getTaskStatusLabel(status?: string): string {
  switch (status) {
    case 'running':
      return 'Đang chạy';
    case 'completed':
      return 'Đã xong';
    case 'failed':
      return 'Lỗi';
    case 'cancelled':
      return 'Đã dừng';
    default:
      return 'Đang chờ';
  }
}

function sortFingerprintValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortFingerprintValue);
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([leftKey], [rightKey]) =>
          leftKey.localeCompare(rightKey),
        )
        .map(([key, nestedValue]) => [
          key,
          sortFingerprintValue(nestedValue),
        ]),
    );
  }

  return value;
}

async function createScenarioFingerprint(value: unknown): Promise<string> {
  const canonicalValue = JSON.stringify(sortFingerprintValue(value));
  const digest = await window.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalValue),
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export const ScenarioRunnerSurface: React.FC<
  ScenarioRunnerSurfaceProps
> = ({
  configs,
  project,
  isActive = true,
}) => {
  const initialRunnerSettings = useMemo(
    () => getScenarioRunnerSettings(project),
    [project.id],
  );
  const scenarioPickerRef = useRef<HTMLDivElement | null>(null);
  const scenarioLayoutRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const templates = useMemo(() => {
    const libraryTemplates = normalizeTemplates(configs);
    const templateById = new Map<string, ScenarioTemplate>();

    libraryTemplates.forEach((template) => {
      templateById.set(
        String(template.id || template.title),
        template,
      );
      templateById.set(template.title, template);
    });

    return (project.workflow?.tasks || [])
      .filter((task) => task.enabled)
      .slice()
      .sort((left, right) => left.order - right.order)
      .flatMap((task) => {
        const template = templateById.get(task.scenarioId);
        if (!template) return [];

        return [
          {
            ...template,
            id: task.scenarioId,
            title: task.name || template.title,
          },
        ];
      });
  }, [configs, project.workflow]);

  const [selectedTitle, setSelectedTitle] =
    useState<string>('');
  const [scenarioSearch, setScenarioSearch] =
    useState<string>('');
  const [isScenarioPickerOpen, setIsScenarioPickerOpen] =
    useState(false);
  const [startAt, setStartAt] = useState(0);
  const [values, setValues] = useState<
    Record<string, string>
  >({});
  const [mode, setMode] =
    useState<ScenarioRunMode>('sequential');
  const [workerCount, setWorkerCount] = useState(2);
  const [sessionMode, setSessionMode] = useState<
    'new-chat' | 'history'
  >(
    initialRunnerSettings.continueSession
      ? 'history'
      : 'new-chat',
  );
  const [historyUrl, setHistoryUrl] = useState(
    initialRunnerSettings.historyUrl,
  );
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] =
    useState<ScenarioRunProgressPayload | null>(null);
  const [runManifest, setRunManifest] =
    useState<ScenarioRunManifest | null>(null);
  const [latestRunsByTask, setLatestRunsByTask] = useState<
    Record<string, ScenarioRunManifest>
  >({});
  const [currentInputFingerprint, setCurrentInputFingerprint] =
    useState<string | null>(null);
  const [isFingerprintChecking, setIsFingerprintChecking] =
    useState(false);
  const [resultText, setResultText] = useState('');
  const [resolvedFileInputs, setResolvedFileInputs] = useState<
    Record<
      string,
      {
        path: string;
        content: string;
        size: number;
        error?: string;
      }
    >
  >({});
  const [isPreflightChecking, setIsPreflightChecking] =
    useState(false);
  const [toastMessage, setToastMessage] =
    useState<string | null>(null);
  const [leftPanePercent, setLeftPanePercent] = useState(() => {
    const savedValue = Number(
      localStorage.getItem('scenario_runner_left_pane_percent'),
    );

    return Number.isFinite(savedValue) && savedValue >= 30 && savedValue <= 70
      ? savedValue
      : 50;
  });
  const [isResizingPanes, setIsResizingPanes] = useState(false);

  useEffect(() => {
    const selectedTemplateStillExists = templates.some(
      (template) => template.title === selectedTitle,
    );

    if (!selectedTemplateStillExists) {
      setSelectedTitle(templates[0]?.title || '');
    }
  }, [selectedTitle, templates]);

  const activeTemplate = useMemo(
    () =>
      templates.find(
        (template) => template.title === selectedTitle,
      ) || null,
    [selectedTitle, templates],
  );
  const activeWorkflowTask = useMemo(() => {
    if (!activeTemplate) return null;

    return (
      (project.workflow?.tasks || [])
        .filter((task) => task.enabled)
        .find(
          (task) =>
            task.scenarioId === String(activeTemplate.id) &&
            (task.name || activeTemplate.title) ===
              activeTemplate.title,
        ) || null
    );
  }, [activeTemplate, project.workflow]);

  const getTemplateTask = (template: ScenarioTemplate) =>
    (project.workflow?.tasks || []).find(
      (task) =>
        task.enabled &&
        task.scenarioId === String(template.id) &&
        (task.name || template.title) === template.title,
    );

  const getTemplateStatus = (
    template: ScenarioTemplate,
  ): 'pending' | 'running' | 'completed' | 'stale' | 'failed' => {
    const workflowTask = getTemplateTask(template);
    if (!workflowTask) return 'pending';

    const manifest = latestRunsByTask[workflowTask.id];
    if (!manifest) return 'pending';

    if (
      activeWorkflowTask?.id === workflowTask.id &&
      needsFullRegeneration
    ) {
      return 'stale';
    }

    if (
      manifest.status === 'running' ||
      manifest.status === 'stopping'
    ) {
      return 'running';
    }

    if (
      manifest.status === 'failed' ||
      Object.values(manifest.tasks || {}).some(
        (task) => task.status === 'failed',
      )
    ) {
      return 'failed';
    }

    if (
      manifest.status === 'completed' &&
      Object.values(manifest.tasks || {}).every(
        (task) => task.status === 'completed',
      )
    ) {
      return 'completed';
    }

    return 'pending';
  };

  const getTemplateStatusLabel = (
    status: ReturnType<typeof getTemplateStatus>,
  ) => {
    switch (status) {
      case 'running':
        return 'Đang tạo';
      case 'completed':
        return 'Hoàn thành';
      case 'stale':
        return 'Cần tạo lại';
      case 'failed':
        return 'Lỗi';
      default:
        return 'Chưa tạo';
    }
  };

  const filteredTemplates = useMemo(() => {
    const keyword = scenarioSearch.trim();

    return templates
      .map((template, workflowIndex) => {
        const groupName = String(template.group || '').trim();
        const searchableText = groupName
          ? `[${groupName}] ${template.title}`
          : template.title;

        return {
          template,
          score: fuzzySearchScenario(keyword, searchableText),
          workflowIndex,
        };
      })
      .filter(({ score }) => score > 0)
      .sort(
        (itemA, itemB) =>
          itemA.workflowIndex - itemB.workflowIndex,
      )
      .map(({ template }) => template);
  }, [scenarioSearch, templates]);

  const filteredScenarioCount = filteredTemplates.length;

  const steps = useMemo(
    () => normalizeSteps(activeTemplate),
    [activeTemplate],
  );

  const variableDefinitions = useMemo(
    () => extractVariables(steps),
    [steps],
  );
  const variables = useMemo(
    () => variableDefinitions.map((variable) => variable.key),
    [variableDefinitions],
  );
  const outputPaths = useMemo(
    () =>
      Object.entries(activeWorkflowTask?.outputs || {}).flatMap(
        ([outputKey, output]) => {
          const file = output.fileKey
            ? project.workflow?.files?.[output.fileKey]
            : undefined;
          const path = String(
            output.pathTemplate || file?.path || '',
          ).trim();

          return path ? [{ outputKey, path }] : [];
        },
      ),
    [activeWorkflowTask, project.workflow?.files],
  );

  useEffect(() => {
    const api = window.podcastStudioApi;
    const fileInputs = Object.entries(
      activeWorkflowTask?.inputMappings || {},
    ).filter(
      ([, mapping]) => mapping.source === 'project-file',
    );

    let disposed = false;

    if (!api || fileInputs.length === 0) {
      setResolvedFileInputs({});
      setIsPreflightChecking(false);
      return undefined;
    }

    setIsPreflightChecking(true);

    void Promise.all(
      fileInputs.map(async ([variableKey, mapping]) => {
        const file = mapping.fileKey
          ? project.workflow?.files?.[mapping.fileKey]
          : undefined;
        const path = String(file?.path || '').trim();

        if (!path) {
          return [
            variableKey,
            {
              path: '',
              content: '',
              size: 0,
              error: 'Chưa cấu hình file đầu vào.',
            },
          ] as const;
        }

        try {
          const resolved = await api.readProjectTextFile(path);
          return [
            variableKey,
            {
              path,
              content: resolved.content || '',
              size: resolved.size || 0,
            },
          ] as const;
        } catch (error) {
          return [
            variableKey,
            {
              path,
              content: '',
              size: 0,
              error:
                error instanceof Error
                  ? error.message
                  : 'Không thể đọc file đầu vào.',
            },
          ] as const;
        }
      }),
    ).then((entries) => {
      if (disposed) return;
      setResolvedFileInputs(Object.fromEntries(entries));
      setIsPreflightChecking(false);
    });

    return () => {
      disposed = true;
    };
  }, [activeWorkflowTask, project.workflow?.files]);

  useEffect(() => {
    setValues((previous) => {
      let changed = false;
      const next = { ...previous };

      variableDefinitions.forEach(({ key, options }) => {
        const mapping = activeWorkflowTask?.inputMappings?.[key];
        let mappedValue: string | undefined;

        if (mapping?.source === 'project-variable') {
          const projectVariableKey = mapping.key || key;
          mappedValue =
            project.workflow?.variables?.[projectVariableKey] ??
            project.workflow?.variableDefinitions?.[
              projectVariableKey
            ]?.defaultValue;
        } else if (mapping?.source === 'literal') {
          mappedValue = mapping.value;
        } else if (mapping?.source === 'manual') {
          mappedValue = mapping.defaultValue;
        }

        if (
          mappedValue !== undefined &&
          next[key] !== String(mappedValue)
        ) {
          next[key] = String(mappedValue);
          changed = true;
          return;
        }

        if (
          options.length > 0 &&
          !String(next[key] || '').trim()
        ) {
          next[key] = options[0];
          changed = true;
        }
      });

      return changed ? next : previous;
    });
  }, [
    activeWorkflowTask,
    project.workflow,
    variableDefinitions,
  ]);

  const studioUrl =
    sessionMode === 'history'
      ? historyUrl.trim() || NEW_CHAT_URL
      : NEW_CHAT_URL;
  const fingerprintSource = useMemo(
    () => ({
      scenario: {
        id: activeTemplate?.id,
        title: activeTemplate?.title,
        prompt: activeTemplate?.prompt,
        questions: activeTemplate?.questions,
      },
      projectTask: activeWorkflowTask
        ? {
            id: activeWorkflowTask.id,
            scenarioId: activeWorkflowTask.scenarioId,
            inputMappings: activeWorkflowTask.inputMappings,
            outputs: activeWorkflowTask.outputs,
          }
        : null,
      values: {
        ...values,
        ...Object.fromEntries(
          Object.entries(resolvedFileInputs).map(([key, input]) => [
            key,
            input.content,
          ]),
        ),
      },
      mode,
      workerCount: mode === 'parallel' ? workerCount : 1,
      studioUrl,
    }),
    [
      activeTemplate,
      activeWorkflowTask,
      mode,
      resolvedFileInputs,
      studioUrl,
      values,
      workerCount,
    ],
  );

  useEffect(() => {
    let disposed = false;
    setIsFingerprintChecking(true);

    void createScenarioFingerprint(fingerprintSource)
      .then((fingerprint) => {
        if (!disposed) {
          setCurrentInputFingerprint(fingerprint);
        }
      })
      .finally(() => {
        if (!disposed) {
          setIsFingerprintChecking(false);
        }
      });

    return () => {
      disposed = true;
    };
  }, [fingerprintSource]);

  const hasCompletedRun =
    runManifest?.status === 'completed' &&
    Object.values(runManifest.tasks || {}).some(
      (task) => task.status === 'completed',
    );
  const needsFullRegeneration =
    hasCompletedRun &&
    Boolean(runManifest?.inputFingerprint) &&
    Boolean(currentInputFingerprint) &&
    runManifest?.inputFingerprint !== currentInputFingerprint;
  const preflightIssues = useMemo(() => {
    const issues: string[] = [];

    if (!activeTemplate) {
      issues.push('Chưa chọn kịch bản.');
    }

    if (!activeWorkflowTask) {
      issues.push('Kịch bản chưa liên kết với tác vụ project.');
    }

    if (steps.length === 0) {
      issues.push('Kịch bản không có prompt hợp lệ.');
    }

    variables.forEach((key) => {
      const mapping = activeWorkflowTask?.inputMappings?.[key];

      if (!mapping) {
        issues.push(`Chưa mapping \${${key}}.`);
        return;
      }

      if (mapping.source === 'project-file') {
        const fileInput = resolvedFileInputs[key];

        if (fileInput?.error) {
          issues.push(`\${${key}}: ${fileInput.error}`);
        } else if (
          !fileInput ||
          !fileInput.content.trim()
        ) {
          issues.push(`File đầu vào của \${${key}} đang rỗng.`);
        }

        return;
      }

      if (mapping.source === 'project-file-path') {
        const file = mapping.fileKey
          ? project.workflow?.files?.[mapping.fileKey]
          : undefined;
        if (!file?.path) {
          issues.push(`Chưa cấu hình đường dẫn cho \${${key}}.`);
        }
        return;
      }

      if (!String(values[key] || '').trim()) {
        issues.push(`Chưa có dữ liệu cho \${${key}}.`);
      }
    });

    if (outputPaths.length === 0) {
      issues.push('Tác vụ chưa có file đầu ra hợp lệ.');
    }

    if (
      sessionMode === 'history' &&
      historyUrl.trim() &&
      !/^https:\/\/aistudio\.google\.com\/prompts\/[a-zA-Z0-9_-]+/.test(
        historyUrl.trim(),
      )
    ) {
      issues.push('URL lịch sử Google AI Studio không hợp lệ.');
    }

    return issues;
  }, [
    activeTemplate,
    activeWorkflowTask,
    historyUrl,
    outputPaths.length,
    project.workflow?.files,
    resolvedFileInputs,
    sessionMode,
    steps.length,
    values,
    variables,
  ]);
  const isPreflightReady =
    !isPreflightChecking &&
    !isFingerprintChecking &&
    preflightIssues.length === 0;

  const completedCount = runManifest
    ? Object.values(runManifest.tasks).filter(
        (task) => task.status === 'completed',
      ).length
    : progress?.completed || 0;

  const totalCount = runManifest
    ? Object.keys(runManifest.tasks).length
    : progress?.total || steps.slice(startAt).length;

  const percentage =
    totalCount > 0
      ? Math.round((completedCount / totalCount) * 100)
      : 0;

  const showToast = (message: string) => {
    setToastMessage(message);

    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }

    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3200);
  };

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return;

    let disposed = false;

    const refreshLatestRuns = () =>
      api.getLatestScenarioRunsByTask().then((runs) => {
        if (!disposed) {
          setLatestRunsByTask(runs || {});
        }
        return runs || {};
      });

    void refreshLatestRuns();

    void api.getLastScenarioRun().then((savedRun) => {
      if (disposed || !savedRun) return;

      setRunManifest(savedRun);

      const latestOutput = savedRun.outputs
        ?.slice()
        .sort((a, b) => a.sequence - b.sequence)
        .at(-1);

      if (latestOutput?.content) {
        setResultText(latestOutput.content);
      }

      /*
       * Không tự khôi phục trạng thái "đang chạy" chỉ dựa vào manifest.
       * Sau khi Electron khởi động lại, tiến trình Playwright cũ không còn tồn tại,
       * dù run.json có thể vẫn mang trạng thái running hoặc stopping.
       */
      setIsRunning(false);

      if (
        savedRun.status === 'running' ||
        savedRun.status === 'stopping'
      ) {
        setProgress({
          runId: savedRun.runId,
          timestamp: new Date().toISOString(),
          status: 'cancelled',
          completed:
            savedRun.outputs?.length || 0,
          total: Object.keys(savedRun.tasks || {}).length,
          message:
            'Phiên trước đã bị gián đoạn. Bạn có thể bắt đầu lại.',
        });
      }
    });

    const unsubscribe = api.onScenarioRunProgress(
      (payload) => {
        if (disposed) return;

        setProgress(payload);

        if (
          payload.status === 'session-url-captured' &&
          payload.studioUrl
        ) {
          setHistoryUrl(payload.studioUrl);
          showToast(
            'Đã lưu phiên AI Studio mặc định cho project.',
          );
        }

        if (payload.result) {
          setResultText(payload.result);
        }

        if (
          payload.status === 'completed' ||
          payload.status === 'cancelled' ||
          payload.status === 'error'
        ) {
          setIsRunning(false);

          void Promise.all([
            api.getLastScenarioRun(),
            refreshLatestRuns(),
          ]).then(([savedRun]) => {
            if (!disposed && savedRun) {
              setRunManifest(savedRun);
            }
          });
        } else {
          void refreshLatestRuns();
        }
      },
    );

    return () => {
      disposed = true;
      unsubscribe();

      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setStartAt(0);
    setProgress(null);
    setResultText('');

    const taskManifest = activeWorkflowTask?.id
      ? latestRunsByTask[activeWorkflowTask.id] || null
      : null;
    setRunManifest(taskManifest);

    const latestOutput = taskManifest?.outputs
      ?.slice()
      .sort((left, right) => left.sequence - right.sequence)
      .at(-1);
    setResultText(latestOutput?.content || '');

    const draftKey = activeTemplate?.id || activeTemplate?.title;

    if (!draftKey) {
      setValues({});
      return;
    }

    try {
      const saved = localStorage.getItem(
        `scenario_input_${draftKey}`,
      );
      const savedValues = saved
        ? (JSON.parse(saved) as Record<string, string>)
        : {};
      const projectValues = Object.fromEntries(
        Object.entries(
          activeWorkflowTask?.inputMappings || {},
        ).flatMap(([variableKey, mapping]) => {
          if (mapping.source === 'project-variable') {
            const projectVariableKey =
              mapping.key || variableKey;
            const projectValue =
              project.workflow?.variables?.[
                projectVariableKey
              ] ??
              project.workflow?.variableDefinitions?.[
                projectVariableKey
              ]?.defaultValue;

            return projectValue !== undefined
              ? [[variableKey, String(projectValue)]]
              : [];
          }

          if (mapping.source === 'literal') {
            return mapping.value !== undefined
              ? [[variableKey, String(mapping.value)]]
              : [];
          }

          if (mapping.source === 'manual') {
            return mapping.defaultValue !== undefined
              ? [[variableKey, String(mapping.defaultValue)]]
              : [];
          }

          return [];
        }),
      );

      setValues({
        ...savedValues,
        ...projectValues,
      });
    } catch {
      setValues(
        Object.fromEntries(
          Object.entries(
            activeWorkflowTask?.inputMappings || {},
          ).flatMap(([variableKey, mapping]) => {
            if (mapping.source !== 'project-variable') {
              return [];
            }

            const projectVariableKey =
              mapping.key || variableKey;
            const projectValue =
              project.workflow?.variables?.[
                projectVariableKey
              ] ??
              project.workflow?.variableDefinitions?.[
                projectVariableKey
              ]?.defaultValue;

            return projectValue !== undefined
              ? [[variableKey, String(projectValue)]]
              : [];
          }),
        ),
      );
    }
  }, [
    activeTemplate,
    activeWorkflowTask,
    latestRunsByTask,
    project.workflow,
  ]);

  useEffect(() => {
    const draftKey = activeTemplate?.id || activeTemplate?.title;
    if (!draftKey) return;

    localStorage.setItem(
      `scenario_input_${draftKey}`,
      JSON.stringify(values),
    );
  }, [activeTemplate, values]);

  function handleInputChange(
    key: string,
    value: string,
  ) {
    setValues((previous) => ({
      ...previous,
      ...Object.fromEntries([[key, value]]),
    }));
  }

  function handleSelectScenario(
    template: ScenarioTemplate,
  ) {
    setSelectedTitle(template.title);
    setScenarioSearch('');
    setIsScenarioPickerOpen(false);
  }

  function handleScenarioSearchKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === 'Escape') {
      setIsScenarioPickerOpen(false);
      setScenarioSearch('');
      return;
    }

    if (event.key !== 'Enter') return;

    const firstTemplate = filteredTemplates[0];

    if (firstTemplate) {
      event.preventDefault();
      handleSelectScenario(firstTemplate);
    }
  }

  const updatePaneRatio = (clientX: number) => {
    const layoutElement = scenarioLayoutRef.current;
    if (!layoutElement) return;

    const rect = layoutElement.getBoundingClientRect();
    if (rect.width <= 0) return;

    const nextPercent = Math.max(
      30,
      Math.min(70, ((clientX - rect.left) / rect.width) * 100),
    );

    setLeftPanePercent(Math.round(nextPercent * 10) / 10);
  };

  function handleResizePointerDown(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    if (window.innerWidth <= 1040) return;
    if (event.button !== 0) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsResizingPanes(true);
  }

  function handleResizePointerMove(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    if (!isResizingPanes) return;
    updatePaneRatio(event.clientX);
  }

  function handleResizePointerEnd(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    setIsResizingPanes(false);
    localStorage.setItem(
      'scenario_runner_left_pane_percent',
      String(leftPanePercent),
    );
  }

  function handleResizeKeyDown(
    event: React.KeyboardEvent<HTMLDivElement>,
  ) {
    if (event.key === 'Home') {
      event.preventDefault();
      setLeftPanePercent(30);
      localStorage.setItem(
        'scenario_runner_left_pane_percent',
        '30',
      );
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      setLeftPanePercent(70);
      localStorage.setItem(
        'scenario_runner_left_pane_percent',
        '70',
      );
      return;
    }

    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight'
    ) {
      return;
    }

    event.preventDefault();
    const direction = event.key === 'ArrowLeft' ? -1 : 1;

    setLeftPanePercent((currentPercent) => {
      const nextPercent = Math.max(
        30,
        Math.min(70, currentPercent + direction * 2),
      );

      localStorage.setItem(
        'scenario_runner_left_pane_percent',
        String(nextPercent),
      );

      return nextPercent;
    });
  }

  function handleResetPaneRatio() {
    setLeftPanePercent(50);
    localStorage.setItem(
      'scenario_runner_left_pane_percent',
      '50',
    );
  }

  useEffect(() => {
    const handleOutsidePointer = (event: PointerEvent) => {
      const pickerElement = scenarioPickerRef.current;

      if (
        pickerElement &&
        event.target instanceof Node &&
        !pickerElement.contains(event.target)
      ) {
        setIsScenarioPickerOpen(false);
        setScenarioSearch('');
      }
    };

    document.addEventListener(
      'pointerdown',
      handleOutsidePointer,
    );

    return () => {
      document.removeEventListener(
        'pointerdown',
        handleOutsidePointer,
      );
    };
  }, []);

  const validateRun = (): string | null => {
    if (isPreflightChecking) {
      return 'Đang kiểm tra dữ liệu project.';
    }

    return preflightIssues[0] || null;
  };

  async function handleStart() {
    const validationError = validateRun();

    if (validationError) {
      showToast(validationError);
      return;
    }

    if (!activeTemplate) return;

    if (hasCompletedRun) {
      const warning = needsFullRegeneration
        ? 'Chủ đề, prompt hoặc dữ liệu đầu vào đã thay đổi. Bạn cần tạo lại toàn bộ kịch bản. Tiếp tục?'
        : 'Tác vụ này đã hoàn thành. Chạy lại sẽ tạo lại toàn bộ và thay thế file kết quả hiện tại. Tiếp tục?';

      if (!window.confirm(warning)) {
        return;
      }
    }

    try {
      setIsRunning(true);
      setStartAt(0);
      setRunManifest(null);
      setProgress({
        timestamp: new Date().toISOString(),
        status: 'started',
        completed: 0,
        total: steps.length,
        message: 'Đang chuẩn bị Worker Browser...',
      });

      /*
       * window.confirm là hộp thoại đồng bộ của Electron. Sau khi người dùng
       * bấm OK, React có thể chưa kịp render trạng thái đang chạy trước khi
       * lời gọi IPC dài bắt đầu, khiến giao diện trông như không phản hồi.
       * Chờ một frame để nút Dừng và tiến độ chuẩn bị được hiển thị trước.
       */
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

      const manifest =
        await window.podcastStudioApi.startScenarioRun({
          scenario: activeTemplate,
          projectTaskId: activeWorkflowTask?.id,
          values,
          startAt: 0,
          mode,
          workerCount:
            mode === 'sequential' ? 1 : workerCount,
          studioUrl,
        });

      setRunManifest(manifest);
      if (manifest.projectTaskId) {
        setLatestRunsByTask((current) => ({
          ...current,
          [manifest.projectTaskId!]: manifest,
        }));
      }

      const latestOutput = manifest.outputs
        .slice()
        .sort((a, b) => a.sequence - b.sequence)
        .at(-1);

      if (latestOutput?.content) {
        setResultText(latestOutput.content);
      }
    } catch (error) {
      setIsRunning(false);
      showToast(
        error instanceof Error
          ? error.message
          : 'Không thể chạy kịch bản.',
      );
    }
  }

  async function handleStop() {
    /*
     * Phản hồi UI ngay lập tức, không chờ Playwright tìm và bấm nút Stop.
     * Điều này cũng giải phóng nút đỏ nếu manifest cũ bị kẹt.
     */
    setIsRunning(false);
    setProgress((currentProgress) => ({
      runId: currentProgress?.runId,
      timestamp: new Date().toISOString(),
      status: 'cancelled',
      completed: currentProgress?.completed || completedCount,
      total: currentProgress?.total || totalCount,
      message: 'Đã dừng phiên tạo kịch bản.',
    }));

    try {
      await window.podcastStudioApi.stopScenarioRun();

      const savedRun =
        await window.podcastStudioApi.getLastScenarioRun();

      if (savedRun) {
        setRunManifest(savedRun);
      }

      showToast('Đã dừng phiên tạo kịch bản.');
    } catch (error) {
      /*
       * UI vẫn phải thoát chế độ chạy ngay cả khi Main Process hoặc
       * Playwright không phản hồi. Người dùng vẫn có thể bắt đầu phiên mới.
       */
      showToast(
        error instanceof Error
          ? error.message
          : 'Đã giải phóng giao diện nhưng Worker chưa phản hồi.',
      );
    }
  }

  function handleToggleScenarioPicker() {
    if (!isRunning && templates.length > 0) {
      setIsScenarioPickerOpen((isOpen) => !isOpen);
    }
  }

  function handleScenarioSearchChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setScenarioSearch(event.target.value);
  }

  function handleScenarioOptionMouseDown(
    event: React.MouseEvent<HTMLButtonElement>,
  ) {
    event.preventDefault();

    const templateTitle = event.currentTarget.dataset.templateTitle;
    const template = templates.find(
      (item) => item.title === templateTitle,
    );

    if (template) {
      handleSelectScenario(template);
    }
  }

  function handleStartAtChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setStartAt(Number(event.target.value));
  }

  function handleVariableChange(
    event: React.ChangeEvent<
      HTMLSelectElement | HTMLTextAreaElement
    >,
  ) {
    const variableKey = event.currentTarget.dataset.variableKey;
    if (variableKey) {
      handleInputChange(variableKey, event.target.value);
    }
  }

  function handleModeChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setMode(event.target.value as ScenarioRunMode);
  }

  function handleWorkerCountChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setWorkerCount(Number(event.target.value));
  }

  function handleContinueSessionChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const nextSessionMode = event.target.checked
      ? 'history'
      : 'new-chat';

    setSessionMode(nextSessionMode);

    void window.podcastStudioApi
      .saveProjectSettings({
        scenarioRunner: {
          continueSession: nextSessionMode === 'history',
          historyUrl: historyUrl.trim(),
        },
      })
      .catch((error) => {
        showToast(
          error instanceof Error
            ? error.message
            : 'Không thể lưu chế độ phiên AI Studio.',
        );
      });
  }

  function handleStopClick() {
    void handleStop();
  }

  function handleStartClick() {
    void handleStart();
  }

  function handleCopyHistoryUrl() {
    void navigator.clipboard
      .writeText(historyUrl.trim())
      .then(() => {
        showToast('Đã sao chép URL phiên AI Studio.');
      })
      .catch(() => {
        showToast('Không thể sao chép URL phiên AI Studio.');
      });
  }

  function handleResultTextChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setResultText(event.target.value);
  }

  return (
    <div
      ref={scenarioLayoutRef}
      className={`surface-container ${styles.page} ${
        isResizingPanes ? styles.isResizing : ''
      }`}
      style={{
        gridTemplateColumns: `${leftPanePercent}% 10px minmax(0, 1fr)`,
      }}
    >
      <section className={styles.commandPane}>
        <header className={styles.header}>
          <div>
            <h1 className="surface-title flex-row gap-2">
              <Workflow
                size={20}
                strokeWidth={2}
                className="text-accent"
              />
              <span>2. Tạo kịch bản AI</span>
            </h1>
          </div>

        </header>

        <div className={`surface-card ${styles.runnerPanel}`}>
          <div className="card-header">
            <div className="card-title flex-row gap-2">
              <span
                className={`state-dot ${
                  isRunning
                    ? 'is-busy'
                    : completedCount > 0
                      ? 'is-ready'
                      : ''
                }`}
              />
              <span>Trình chạy kịch bản</span>
            </div>
            <span className="badge badge-accent font-mono">
              {steps.length} prompts
            </span>
          </div>

          <div className={styles.configGrid}>
            <div className={styles.field}>
              <span>Kịch bản</span>
              <div
                ref={scenarioPickerRef}
                className={`${pickerStyles.picker} ${
                  isScenarioPickerOpen ? pickerStyles.open : ''
                }`}
              >
                <button
                  type="button"
                  className={pickerStyles.trigger}
                  onClick={handleToggleScenarioPicker}
                  disabled={isRunning || templates.length === 0}
                  aria-haspopup="listbox"
                  aria-expanded={isScenarioPickerOpen}
                >
                  <span className={pickerStyles.triggerContent}>
                    {activeTemplate?.group && (
                      <span className={pickerStyles.groupTag}>
                        {activeTemplate.group}
                      </span>
                    )}
                    <span className={pickerStyles.triggerTitle}>
                      {activeTemplate?.title ||
                        'Chưa có kịch bản từ Firestore'}
                    </span>
                  </span>

                  <ChevronDown
                    size={14}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </button>

                {isScenarioPickerOpen && (
                  <div className={pickerStyles.popover}>
                    <div className={pickerStyles.search}>
                      <Search
                        size={14}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />

                      <input
                        autoFocus
                        type="search"
                        value={scenarioSearch}
                        onChange={handleScenarioSearchChange}
                        onKeyDown={handleScenarioSearchKeyDown}
                        placeholder="Tìm tên, nhóm hoặc nội dung..."
                        aria-label="Tìm kịch bản"
                      />

                      <span
                        className={`${pickerStyles.count} font-tabular`}
                      >
                        {filteredScenarioCount}
                      </span>
                    </div>

                    <div
                      className={pickerStyles.list}
                      role="listbox"
                      aria-label="Kịch bản theo thứ tự workflow"
                    >
                      {filteredTemplates.map((template, index) => {
                        const isSelected =
                          template.title === selectedTitle;
                        const templateStatus =
                          getTemplateStatus(template);

                        return (
                          <button
                            key={template.id || template.title}
                            type="button"
                            role="option"
                            data-template-title={template.title}
                            aria-selected={isSelected}
                            className={`${pickerStyles.option} ${
                              isSelected
                                ? pickerStyles.selected
                                : ''
                            }`}
                            onMouseDown={
                              handleScenarioOptionMouseDown
                            }
                          >
                            <span className="badge badge-neutral font-tabular">
                              {index + 1}
                            </span>

                            <span className={pickerStyles.optionMain}>
                              <strong>{template.title}</strong>

                              {template.prompt && (
                                <small>{template.prompt}</small>
                              )}
                            </span>

                            <span
                              className={`${pickerStyles.status} ${
                                pickerStyles[
                                  `status_${templateStatus}`
                                ]
                              }`}
                              title={getTemplateStatusLabel(
                                templateStatus,
                              )}
                            >
                              <span
                                className={pickerStyles.statusDot}
                                aria-hidden="true"
                              />
                              {getTemplateStatusLabel(templateStatus)}
                            </span>
                          </button>
                        );
                      })}

                      {filteredTemplates.length === 0 && (
                        <div className={pickerStyles.empty}>
                          Không tìm thấy kịch bản phù hợp
                          {scenarioSearch && (
                            <>
                              {' '}
                              với từ khóa{' '}
                              <strong>{scenarioSearch}</strong>
                            </>
                          )}
                          .
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <label className={styles.field}>
              <span>Bắt đầu từ bước</span>
              <select
                className="select"
                value={startAt}
                onChange={handleStartAtChange}
                disabled={isRunning}
              >
                {steps.map((step, index) => (
                  <option key={step.sequence} value={index}>
                    #{step.sequence}: {step.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={styles.inputHeader}>
            <div>
              <div className={styles.sectionTitle}>
                Đầu vào từ project
              </div>
              <div className="text-muted text-xs">
                {activeWorkflowTask
                  ? `Tác vụ: ${activeWorkflowTask.name}`
                  : 'Kịch bản chưa liên kết với tác vụ project'}
              </div>
            </div>

          </div>

          <div className={styles.variableList}>
            {variableDefinitions.map(({ key, options }) => {
              const mapping =
                activeWorkflowTask?.inputMappings?.[key];
              const isProjectManaged =
                Boolean(mapping) && mapping?.source !== 'manual';
              const sourceLabel =
                mapping?.source === 'project-variable'
                  ? `Biến dự án: ${mapping.key || key}`
                  : mapping?.source === 'project-file'
                    ? `Nội dung file: ${
                        project.workflow?.files?.[mapping.fileKey || '']
                          ?.path || 'chưa cấu hình'
                      }`
                    : mapping?.source === 'project-file-path'
                      ? `Đường dẫn file: ${
                          project.workflow?.files?.[
                            mapping.fileKey || ''
                          ]?.path || 'chưa cấu hình'
                        }`
                      : mapping?.source === 'literal'
                        ? 'Giá trị cố định'
                        : 'Nhập tại bước 2';

              return (
                <label
                  key={key}
                  className={`${styles.variableField} ${
                    isProjectManaged
                      ? styles.variableFieldManaged
                      : ''
                  }`}
                >
                  <span className="flex-between">
                    <span className="font-mono">{`\${${key}}`}</span>
                    <span
                      className={`badge ${
                        isProjectManaged
                          ? 'badge-success'
                          : 'badge-neutral'
                      }`}
                    >
                      {sourceLabel}
                    </span>
                  </span>
                  {options.length > 0 ? (
                    <select
                        className={`select ${
                          isProjectManaged
                            ? styles.managedInput
                            : ''
                        }`}
                      data-variable-key={key}
                      value={values[key] || options[0]}
                      onChange={handleVariableChange}
                      disabled={isRunning || isProjectManaged}
                    >
                      {options.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <>
                      <textarea
                        className={`textarea ${styles.variableInput} ${
                          isProjectManaged
                            ? styles.managedInput
                            : ''
                        }`}
                        data-variable-key={key}
                        value={
                          mapping?.source === 'project-file'
                            ? resolvedFileInputs[key]?.content || ''
                            : mapping?.source === 'project-file-path'
                              ? sourceLabel
                            : values[key] || ''
                        }
                        onChange={handleVariableChange}
                        disabled={isRunning || isProjectManaged}
                        rows={
                          isProjectManaged
                            ? 1
                            : /script|content|text/i.test(key)
                              ? 4
                              : 2
                        }
                        placeholder={`Nhập dữ liệu cho \${${key}}...`}
                      />
                      <small className="text-muted font-tabular">
                        {mapping?.source === 'project-file'
                          ? resolvedFileInputs[key]?.error ||
                            (isPreflightChecking
                              ? 'Đang đọc file...'
                              : `${(
                                  resolvedFileInputs[key]?.content || ''
                                ).length.toLocaleString('vi-VN')} ký tự · Đã kiểm tra`)
                          : isProjectManaged
                            ? 'Được resolve tự động khi chạy'
                          : `${(values[key] || '').length} ký tự`}
                      </small>
                    </>
                  )}
                </label>
              );
            })}

            {variables.length === 0 && (
              <div className={styles.emptyInput}>
                <CheckCircle2
                  size={18}
                  strokeWidth={1.8}
                  className="text-success"
                />
                <span>
                  Kịch bản này không yêu cầu biến đầu vào.
                </span>
              </div>
            )}
          </div>

          <div className={styles.executionGrid}>
            <label className={styles.field}>
              <span>Chế độ chạy</span>
              <select
                className="select"
                value={mode}
                onChange={handleModeChange}
                disabled={isRunning}
              >
                <option value="sequential">
                  Tuần tự
                </option>
                <option value="parallel">
                  Song song
                </option>
              </select>
            </label>

            {mode === 'parallel' && (
              <label className={styles.field}>
                <span>Số Worker</span>
                <select
                  className="select"
                  value={workerCount}
                  onChange={handleWorkerCountChange}
                  disabled={isRunning}
                >
                  <option value={1}>1 Worker</option>
                  <option value={2}>2 Workers</option>
                  <option value={3}>3 Workers</option>
                  <option value={4}>4 Workers</option>
                  <option value={5}>5 Workers</option>
                </select>
              </label>
            )}

            <label className={styles.sessionToggleField}>
              <span className={styles.sessionToggleCopy}>
                <small>Phiên AI Studio</small>
                <strong>Tiếp tục phiên</strong>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={sessionMode === 'history'}
                onChange={handleContinueSessionChange}
                disabled={isRunning}
                className={styles.sessionToggleInput}
                aria-label="Tiếp tục phiên AI Studio"
              />
            </label>

          </div>

          <div
            className={`${styles.preflight} ${
              isPreflightReady
                ? styles.preflightReady
                : styles.preflightBlocked
            }`}
          >
            <div className={styles.preflightHeader}>
              {isPreflightReady ? (
                <CheckCircle2
                  size={15}
                  strokeWidth={2}
                  className="text-success"
                />
              ) : (
                <AlertTriangle
                  size={15}
                  strokeWidth={2}
                  className="text-warning"
                />
              )}
              <strong>
                {isPreflightChecking
                  ? 'Đang kiểm tra dữ liệu project...'
                  : isPreflightReady
                    ? 'Sẵn sàng chạy tác vụ'
                    : 'Chưa thể chạy tác vụ'}
              </strong>
            </div>

            {!isPreflightReady && (
              <ul className={styles.preflightIssues}>
                {preflightIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}

            <div className={styles.outputSummary}>
              <span>File đầu ra</span>
              {outputPaths.length > 0 ? (
                outputPaths.map(({ outputKey, path }) => (
                  <strong key={outputKey} className="font-mono">
                    {outputKey}: {path}
                  </strong>
                ))
              ) : (
                <strong>Chưa cấu hình</strong>
              )}
              {runManifest?.projectTaskId ===
                activeWorkflowTask?.id &&
                runManifest?.projectOutputs?.length ? (
                  <small className="text-warning">
                    {needsFullRegeneration
                      ? 'Chủ đề, prompt hoặc dữ liệu đầu vào đã thay đổi. Cần tạo lại toàn bộ kịch bản để đồng bộ kết quả.'
                      : 'File đã có kết quả. Chạy lại sẽ tạo lại toàn bộ nội dung và thay thế file hiện tại.'}
                  </small>
                ) : null}
            </div>
          </div>

          <div className={styles.runAction}>
            {isRunning ? (
              <Button
                variant="danger"
                onClick={handleStopClick}
                icon={<Square size={13} strokeWidth={2} />}
              >
                Dừng
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={handleStartClick}
                disabled={!isPreflightReady}
                icon={
                  mode === 'parallel'
                    ? <Zap size={13} strokeWidth={2} />
                    : <Play size={13} strokeWidth={2} />
                }
              >
                {runManifest?.projectTaskId ===
                  activeWorkflowTask?.id &&
                runManifest?.projectOutputs?.length
                  ? 'Tạo lại toàn bộ'
                  : 'Chạy tác vụ'}
              </Button>
            )}
          </div>

          {sessionMode === 'history' && (
            <label className={`${styles.field} ${styles.historyField}`}>
              <span>Phiên mặc định của project</span>
              <span className={styles.historyUrlControl}>
                <input
                  className="input font-mono"
                  value={
                    historyUrl ||
                    'Sẽ tự lưu sau lần chat đầu tiên'
                  }
                  readOnly
                  aria-label="URL phiên AI Studio mặc định của project"
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={handleCopyHistoryUrl}
                  disabled={!historyUrl.trim()}
                  title="Sao chép URL"
                  aria-label="Sao chép URL phiên AI Studio"
                >
                  <Copy size={13} strokeWidth={1.8} />
                </button>
              </span>
            </label>
          )}

          <div className={styles.progress}>
            <div className="flex-between text-xs">
              <span className="text-muted">
                {progress?.message ||
                  (completedCount > 0
                    ? `Đã hoàn thành ${completedCount}/${totalCount}`
                    : 'Sẵn sàng chạy')}
              </span>
              <span className="font-tabular text-accent">
                {percentage}%
              </span>
            </div>
            <div className="trace-bar-bg">
              <div
                className={`trace-bar-fill ${
                  percentage === 100 ? 'is-success' : ''
                }`}
                style={{ width: `${percentage}%` }}
              />
            </div>
          </div>
        </div>

        <div className={`surface-card ${styles.taskPanel}`}>
          <div className="card-header">
            <div className="card-title">
              Tiến độ từng prompt
            </div>
            <span className="badge badge-neutral font-mono">
              {completedCount}/{totalCount}
            </span>
          </div>

          <div className={styles.taskList}>
            {steps.map((step) => {
              const task =
                runManifest?.tasks[String(step.sequence)];
              const status =
                needsFullRegeneration && task?.status === 'completed'
                  ? 'stale'
                  : task?.status || 'pending';

              return (
                <div
                  key={step.sequence}
                  className={`${styles.taskItem} ${
                    status === 'running'
                      ? styles.taskRunning
                      : status === 'completed'
                        ? styles.taskCompleted
                        : status === 'failed' || status === 'stale'
                          ? styles.taskFailed
                          : ''
                  }`}
                >
                  <div className={`${styles.taskIndex} font-tabular`}>
                    #{step.sequence}
                  </div>
                  <div className={styles.taskContent}>
                    <strong>{step.label}</strong>
                    <span
                      className="text-muted"
                      title={step.prompt}
                    >
                      {step.prompt}
                    </span>
                  </div>
                  <div className={styles.taskStatus}>
                    {status === 'completed' && (
                      <CheckCircle2
                        size={13}
                        strokeWidth={2}
                        className="text-success"
                      />
                    )}
                    {status === 'running' && (
                      <Pause
                        size={13}
                        strokeWidth={2}
                        className="text-accent state-pulse"
                      />
                    )}
                    {status === 'failed' && (
                      <AlertTriangle
                        size={13}
                        strokeWidth={2}
                        className="text-danger"
                      />
                    )}
                    {status === 'stale' && (
                      <AlertTriangle
                        size={13}
                        strokeWidth={2}
                        className="text-warning"
                      />
                    )}
                    <span>
                      {status === 'stale'
                        ? 'Cần tạo lại'
                        : getTaskStatusLabel(status)}
                    </span>
                    {task?.workerId && (
                      <small className="font-tabular">
                        W{task.workerId}
                      </small>
                    )}
                  </div>
                </div>
              );
            })}

            {steps.length === 0 && (
              <div className="text-muted text-center">
                Chưa có prompt trong kịch bản đã chọn.
              </div>
            )}
          </div>
        </div>

        {resultText && (
          <div className={`surface-card ${styles.resultPanel}`}>
            <div className="card-header">
              <div>
                <div className="card-title">
                  Kết quả mới nhất
                </div>
                {runManifest?.projectOutputs?.map((output) => (
                  <div
                    key={output.key}
                    className="text-muted text-xs font-mono"
                  >
                    Đã ghi: {output.relativePath}
                  </div>
                ))}
              </div>
              <span
                className={`badge ${
                  runManifest?.projectOutputs?.length
                    ? 'badge-success'
                    : 'badge-neutral'
                }`}
              >
                {runManifest?.projectOutputs?.length
                  ? 'Đã ghi vào project'
                  : `${resultText.length} ký tự`}
              </span>
            </div>
            <textarea
              className={`textarea ${styles.resultTextarea}`}
              value={resultText}
              onChange={handleResultTextChange}
              rows={10}
              disabled={isRunning}
            />
          </div>
        )}
      </section>

      <div
        className={styles.paneResizer}
        role="separator"
        tabIndex={0}
        aria-label="Điều chỉnh độ rộng trình chạy và Worker Browser"
        aria-orientation="vertical"
        aria-valuemin={30}
        aria-valuemax={70}
        aria-valuenow={Math.round(leftPanePercent)}
        title="Kéo để thay đổi độ rộng, nhấp đúp để đặt lại 50/50"
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerEnd}
        onPointerCancel={handleResizePointerEnd}
        onLostPointerCapture={handleResizePointerEnd}
        onDoubleClick={handleResetPaneRatio}
        onKeyDown={handleResizeKeyDown}
      >
        <span className={styles.paneResizerGrip} />
      </div>

      <section className={styles.workerPane}>
        <ScenarioBrowserHost
          workerCount={
            mode === 'sequential' ? 1 : workerCount
          }
          studioUrl={studioUrl || NEW_CHAT_URL}
          isActive={isActive}
        />
      </section>

      {toastMessage && (
        <div className="toast">{toastMessage}</div>
      )}
    </div>
  );
};
