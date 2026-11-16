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
  GatewayReasoningLevel,
  ProjectData,
  ScenarioRunManifest,
  ScenarioRunMode,
  ScenarioRunProgressPayload,
  ScenarioRunnerProjectSettings,
  ScenarioTemplate,
} from '../types';
import { Button } from '../components/Button';
import { fuzzySearchScenario } from '../workflow-utils';
import pickerStyles from '../components/ScenarioPicker.module.css';
import styles from './ScenarioRunnerSurface.module.css';

export interface ScenarioRunnerSurfaceProps {
  configs: ConfigsData | null;
  project: ProjectData;
}

function getScenarioRunnerSettings(
  project: ProjectData,
): ScenarioRunnerProjectSettings {
  const rawSettings = project.settings?.scenarioRunner;

  if (!rawSettings || typeof rawSettings !== 'object') {
    return {
      continueSession: true,
      conversationKey: '',
      conversationId: '',
    };
  }

  const settings =
    rawSettings as Partial<ScenarioRunnerProjectSettings>;
  const conversationKey =
    typeof settings.conversationKey === 'string'
      ? settings.conversationKey.trim()
      : '';
  const conversationId =
    typeof settings.conversationId === 'string'
      ? settings.conversationId.trim()
      : '';

  return {
    continueSession: settings.continueSession !== false,
    conversationKey,
    conversationId,
    model: typeof settings.model === 'string' ? settings.model : undefined,
    reasoning: settings.reasoning,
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
}) => {
  const initialRunnerSettings = useMemo(
    () => getScenarioRunnerSettings(project),
    [project.id],
  );
  const scenarioPickerRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  /*
   * Scenario Runner là công cụ chạy thử Scenario độc lập. Danh sách Scenario
   * luôn đến trực tiếp từ Scenario Library, không còn được sắp xếp, lọc hoặc
   * mapping qua legacy project.workflow.tasks.
   */
  const templates = useMemo(
    () => normalizeTemplates(configs),
    [configs],
  );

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
  const mode: ScenarioRunMode = 'sequential';
  const [selectedModel, setSelectedModel] = useState<string>(
    initialRunnerSettings.model || 'ai-studio/gemini-4-hydrogen',
  );
  const [reasoning, setReasoning] = useState<GatewayReasoningLevel>(
    initialRunnerSettings.reasoning || 'high',
  );
  const [sessionMode, setSessionMode] = useState<
    'new-chat' | 'history'
  >(
    initialRunnerSettings.continueSession
      ? 'history'
      : 'new-chat',
  );
  const [conversationKey, setConversationKey] = useState(
    initialRunnerSettings.conversationKey || '',
  );
  const [conversationId, setConversationId] = useState(
    initialRunnerSettings.conversationId || '',
  );
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] =
    useState<ScenarioRunProgressPayload | null>(null);
  const [runManifest, setRunManifest] =
    useState<ScenarioRunManifest | null>(null);
  const [currentInputFingerprint, setCurrentInputFingerprint] =
    useState<string | null>(null);
  const [isFingerprintChecking, setIsFingerprintChecking] =
    useState(false);
  const [resultText, setResultText] = useState('');
  const [toastMessage, setToastMessage] =
    useState<string | null>(null);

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

  const getTemplateStatus = (
    template: ScenarioTemplate,
  ): 'pending' | 'running' | 'completed' | 'stale' | 'failed' => {
    const scenarioId = String(template.id || template.title);
    const manifest =
      runManifest &&
      String(
        activeTemplate?.id ||
          activeTemplate?.title ||
          '',
      ) === scenarioId
        ? runManifest
        : null;
    if (!manifest) return 'pending';

    if (needsFullRegeneration) {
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

  useEffect(() => {
    setValues((previous) => {
      let changed = false;
      const next = { ...previous };

      variableDefinitions.forEach(({ key, options }) => {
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
  }, [variableDefinitions]);

  const fingerprintSource = useMemo(
    () => ({
      scenario: {
        id: activeTemplate?.id,
        title: activeTemplate?.title,
        prompt: activeTemplate?.prompt,
        questions: activeTemplate?.questions,
      },
      values,
      mode,
      model: selectedModel,
      reasoning,
      conversationKey: sessionMode === 'history' ? conversationKey : '',
    }),
    [
      activeTemplate,
      conversationKey,
      mode,
      reasoning,
      selectedModel,
      sessionMode,
      values,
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
    (Object.values(runManifest.tasks || {}).some(
      (task) => task.status === 'completed',
    ) ||
      (runManifest.outputs?.length || 0) > 0);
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

    if (steps.length === 0) {
      issues.push('Kịch bản không có prompt hợp lệ.');
    }

    variables.forEach((key) => {
      if (!String(values[key] || '').trim()) {
        issues.push(`Chưa có dữ liệu cho \${${key}}.`);
      }
    });

    return issues;
  }, [
    activeTemplate,
    steps.length,
    values,
    variables,
  ]);
  const isPreflightReady =
    !isFingerprintChecking &&
    preflightIssues.length === 0;

  const completedCount = runManifest
    ? runManifest.tasks
      ? Object.values(runManifest.tasks).filter(
          (task) => task.status === 'completed',
        ).length
      : runManifest.outputs?.length || 0
    : progress?.completed || 0;

  const totalCount = runManifest
    ? runManifest.tasks
      ? Object.keys(runManifest.tasks).length
      : steps.slice(startAt).length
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
       * Không tự khôi phục trạng thái "đang chạy" chỉ dựa vào manifest sau khi
       * ứng dụng khởi động lại.
       */
      setIsRunning(false);

      if (savedRun.conversationKey) {
        setConversationKey(savedRun.conversationKey);
      }
      if (savedRun.conversationId) {
        setConversationId(savedRun.conversationId);
      }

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

        if (payload.conversationKey) {
          setConversationKey(payload.conversationKey);
        }
        if (payload.conversationId) {
          setConversationId(payload.conversationId);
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
          void api.getLastScenarioRun().then((savedRun) => {
            if (!disposed && savedRun) {
              setRunManifest(savedRun);
            }
          });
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
    setRunManifest(null);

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
      setValues(savedValues);
    } catch {
      setValues({});
    }
  }, [activeTemplate]);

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
        message: 'Đang gửi yêu cầu tới Gateway /v2/responses...',
      });

      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

      const manifest =
        await window.podcastStudioApi.startScenarioRun({
          scenario: activeTemplate,
          values,
          startAt,
          mode,
          model: selectedModel.trim() || undefined,
          reasoning,
          inputFingerprint: currentInputFingerprint || undefined,
          conversationKey:
            sessionMode === 'history' && conversationKey.trim()
              ? conversationKey.trim()
              : undefined,
          conversationId:
            sessionMode === 'history' &&
            !conversationKey.trim() &&
            conversationId.trim()
              ? conversationId.trim()
              : undefined,
          continueChatSession: sessionMode === 'history',
        });

      setRunManifest(manifest);
      if (manifest.conversationKey) {
        setConversationKey(manifest.conversationKey);
      }
      if (manifest.conversationId) {
        setConversationId(manifest.conversationId);
      }

      const latestOutput = (manifest.outputs || [])
        .slice()
        .sort((a, b) => a.sequence - b.sequence)
        .at(-1);

      if (latestOutput?.content) {
        setResultText(latestOutput.content);
      }
      setIsRunning(false);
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
      showToast(
        error instanceof Error
          ? error.message
          : 'Đã giải phóng giao diện nhưng Gateway chưa phản hồi.',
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

  function handleSelectedModelChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setSelectedModel(event.target.value);
  }

  function handleReasoningChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setReasoning(event.target.value as GatewayReasoningLevel);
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
          conversationKey: conversationKey.trim(),
          conversationId: conversationId.trim(),
          model: selectedModel.trim(),
          reasoning,
        },
      })
      .catch((error) => {
        showToast(
          error instanceof Error
            ? error.message
            : 'Không thể lưu chế độ hội thoại Gateway.',
        );
      });
  }

  function handleStopClick() {
    void handleStop();
  }

  function handleStartClick() {
    void handleStart();
  }

  function handleCopyConversationKey() {
    void navigator.clipboard
      .writeText(conversationKey.trim())
      .then(() => {
        showToast('Đã sao chép conversationKey.');
      })
      .catch(() => {
        showToast('Không thể sao chép conversationKey.');
      });
  }

  function handleResetConversation() {
    setConversationKey('');
    setConversationId('');
    void window.podcastStudioApi
      .saveProjectSettings({
        scenarioRunner: {
          continueSession: sessionMode === 'history',
          conversationKey: '',
          conversationId: '',
        },
      })
      .then(() => {
        showToast('Đã đặt lại phiên hội thoại mới cho project.');
      })
      .catch(() => {});
  }

  function handleResultTextChange(
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ) {
    setResultText(event.target.value);
  }

  return (
    <div className={`surface-container ${styles.page}`}>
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
                Biến Scenario
              </div>
              <div className="text-muted text-xs">
                Nhập dữ liệu để chạy thử Scenario độc lập.
              </div>
            </div>
          </div>

          <div className={styles.variableList}>
            {variableDefinitions.map(({ key, options }) => {
              return (
                <label
                  key={key}
                  className={styles.variableField}
                >
                  <span className="flex-between">
                    <span className="font-mono">{`\${${key}}`}</span>
                    <span className="badge badge-neutral">
                      Nhập thủ công
                    </span>
                  </span>
                  {options.length > 0 ? (
                    <select
                      className="select"
                      data-variable-key={key}
                      value={values[key] || options[0]}
                      onChange={handleVariableChange}
                      disabled={isRunning}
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
                        className={`textarea ${styles.variableInput}`}
                        data-variable-key={key}
                        value={values[key] || ''}
                        onChange={handleVariableChange}
                        disabled={isRunning}
                        rows={
                          /script|content|text/i.test(key)
                            ? 4
                            : 2
                        }
                        placeholder={`Nhập dữ liệu cho \${${key}}...`}
                      />
                      <small className="text-muted font-tabular">
                        {(values[key] || '').length} ký tự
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
              <span>Model (/v2/responses)</span>
              <input
                list="scenario-gateway-models"
                className="input font-mono"
                value={selectedModel}
                onChange={handleSelectedModelChange}
                disabled={isRunning}
                placeholder="ai-studio/gemini-4-hydrogen"
              />
              <datalist id="scenario-gateway-models">
                <option value="ai-studio/gemini-4-hydrogen" />
                <option value="m365-copilot/gpt-5.6" />
                <option value="m365-copilot" />
              </datalist>
            </label>

            <label className={styles.field}>
              <span>Reasoning</span>
              <select
                className="select"
                value={reasoning}
                onChange={handleReasoningChange}
                disabled={isRunning}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>

            <label className={styles.sessionToggleField}>
              <span className={styles.sessionToggleCopy}>
                <small>Hội thoại Gateway</small>
                <strong>Tiếp tục phiên</strong>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={sessionMode === 'history'}
                onChange={handleContinueSessionChange}
                disabled={isRunning}
                className={styles.sessionToggleInput}
                aria-label="Tiếp tục phiên hội thoại Gateway"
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
                {isPreflightReady
                  ? 'Sẵn sàng chạy Scenario qua Gateway'
                  : 'Chưa thể chạy Scenario'}
              </strong>
            </div>

            {!isPreflightReady && (
              <ul className={styles.preflightIssues}>
                {preflightIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}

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
                  <Play size={13} strokeWidth={2} />
                }
              >
                {hasCompletedRun
                  ? 'Tạo lại toàn bộ'
                  : 'Chạy Scenario'}
              </Button>
            )}
          </div>

          {sessionMode === 'history' && (
            <div className={`${styles.field} ${styles.historyField}`}>
              <span>Conversation Key của project</span>
              <span className={styles.historyUrlControl}>
                <input
                  className="input font-mono"
                  value={
                    conversationKey ||
                    'Sẽ tự tạo ở lượt chạy đầu tiên'
                  }
                  readOnly
                  aria-label="Gateway conversationKey mặc định của project"
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={handleCopyConversationKey}
                  disabled={!conversationKey.trim()}
                  title="Sao chép conversationKey"
                  aria-label="Sao chép conversationKey"
                >
                  <Copy size={13} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={handleResetConversation}
                  disabled={!conversationKey.trim() || isRunning}
                  title="Đặt lại để bắt đầu cuộc hội thoại mới"
                  aria-label="Đặt lại phiên hội thoại"
                >
                  <Zap size={13} strokeWidth={1.8} />
                </button>
              </span>
            </div>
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
              const tasksMap = runManifest?.tasks || {};
              const task = tasksMap[String(step.sequence)];
              const outputMatch = runManifest?.outputs?.find(
                (o) => o.sequence === step.sequence,
              );
              const rawStatus =
                task?.status ||
                (outputMatch ? 'completed' : 'pending');
              const status =
                needsFullRegeneration && rawStatus === 'completed'
                  ? 'stale'
                  : rawStatus;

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

      {toastMessage && (
        <div className="toast">{toastMessage}</div>
      )}
    </div>
  );
};
