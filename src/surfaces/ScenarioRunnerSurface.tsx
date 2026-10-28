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
  FileText,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Search,
  Square,
  Upload,
  Workflow,
  Zap,
} from 'lucide-react';
import {
  ConfigsData,
  ScenarioRunManifest,
  ScenarioRunMode,
  ScenarioRunProgressPayload,
  ScenarioTemplate,
} from '../types';
import { Button } from '../components/Button';
import { ScenarioBrowserHost } from '../components/ScenarioBrowserHost';

const NEW_CHAT_URL =
  'https://aistudio.google.com/prompts/new_chat';

const DEFAULT_HISTORY_URL =
  'https://aistudio.google.com/prompts/1v5Jc5tRA3M1ZoSHiGJkLhK95f3y6DGNT';

export interface ScenarioRunnerSurfaceProps {
  configs: ConfigsData | null;
  onProceedToChunker: (scriptText: string) => void;
}

interface NormalizedStep {
  sequence: number;
  label: string;
  prompt: string;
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

function extractVariables(steps: NormalizedStep[]): string[] {
  const variables = new Set<string>();

  steps.forEach((step) => {
    const matches = step.prompt.matchAll(/\$\{([^}]+)\}/g);

    for (const match of matches) {
      const key = String(match[1] || '').trim();

      if (
        !key ||
        key === 'previous_output' ||
        /^step_\d+_output$/.test(key)
      ) {
        continue;
      }

      variables.add(key);
    }
  });

  return Array.from(variables);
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

export const ScenarioRunnerSurface: React.FC<
  ScenarioRunnerSurfaceProps
> = ({
  configs,
  onProceedToChunker,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scenarioPickerRef = useRef<HTMLDivElement | null>(null);
  const scenarioLayoutRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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
  const [mode, setMode] =
    useState<ScenarioRunMode>('sequential');
  const [workerCount, setWorkerCount] = useState(2);
  const [sessionMode, setSessionMode] = useState<
    'new-chat' | 'history'
  >('new-chat');
  const [historyUrl, setHistoryUrl] = useState(
    DEFAULT_HISTORY_URL,
  );
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] =
    useState<ScenarioRunProgressPayload | null>(null);
  const [runManifest, setRunManifest] =
    useState<ScenarioRunManifest | null>(null);
  const [resultText, setResultText] = useState('');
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
    if (!selectedTitle && templates.length > 0) {
      setSelectedTitle(templates[0].title);
    }
  }, [selectedTitle, templates]);

  const activeTemplate = useMemo(
    () =>
      templates.find(
        (template) => template.title === selectedTitle,
      ) || null,
    [selectedTitle, templates],
  );

  const groupedFilteredTemplates = useMemo(() => {
    const keyword = scenarioSearch
      .trim()
      .toLocaleLowerCase('vi');

    const groups = new Map<string, ScenarioTemplate[]>();

    templates
      .filter((template) => {
        if (!keyword) return true;

        const searchableText = [
          template.title,
          template.group || '',
          template.prompt || '',
          ...(template.tags || []),
        ]
          .join(' ')
          .toLocaleLowerCase('vi');

        return searchableText.includes(keyword);
      })
      .forEach((template) => {
        const groupName =
          String(template.group || 'Khác').trim() || 'Khác';
        const groupItems = groups.get(groupName) || [];

        groupItems.push(template);
        groups.set(groupName, groupItems);
      });

    return Array.from(groups.entries())
      .sort(([groupA], [groupB]) =>
        groupA.localeCompare(groupB, 'vi'),
      )
      .map(([groupName, items]) => ({
        groupName,
        items: items.sort((templateA, templateB) =>
          templateA.title.localeCompare(
            templateB.title,
            'vi',
          ),
        ),
      }));
  }, [scenarioSearch, templates]);

  const filteredScenarioCount = useMemo(
    () =>
      groupedFilteredTemplates.reduce(
        (total, group) => total + group.items.length,
        0,
      ),
    [groupedFilteredTemplates],
  );

  const steps = useMemo(
    () => normalizeSteps(activeTemplate),
    [activeTemplate],
  );

  const variables = useMemo(
    () => extractVariables(steps),
    [steps],
  );

  const studioUrl =
    sessionMode === 'history'
      ? historyUrl.trim()
      : NEW_CHAT_URL;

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
    setRunManifest(null);
    setProgress(null);
    setResultText('');

    const draftKey = activeTemplate?.id || activeTemplate?.title;

    if (!draftKey) {
      setValues({});
      return;
    }

    try {
      const saved = localStorage.getItem(
        `scenario_input_${draftKey}`,
      );
      setValues(saved ? JSON.parse(saved) : {});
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

  const handleInputChange = (
    key: string,
    value: string,
  ) => {
    setValues((previous) => ({
      ...previous,
      ...Object.fromEntries([[key, value]]),
    }));
  };

  const handleSelectScenario = (
    template: ScenarioTemplate,
  ) => {
    setSelectedTitle(template.title);
    setScenarioSearch('');
    setIsScenarioPickerOpen(false);
  };

  const handleScenarioSearchKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === 'Escape') {
      setIsScenarioPickerOpen(false);
      setScenarioSearch('');
      return;
    }

    if (event.key !== 'Enter') return;

    const firstTemplate =
      groupedFilteredTemplates[0]?.items[0];

    if (firstTemplate) {
      event.preventDefault();
      handleSelectScenario(firstTemplate);
    }
  };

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

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (window.innerWidth <= 1040) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsResizingPanes(true);
    updatePaneRatio(event.clientX);
  };

  const handleResizePointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!isResizingPanes) return;
    updatePaneRatio(event.clientX);
  };

  const handleResizePointerEnd = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!isResizingPanes) return;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    setIsResizingPanes(false);
    localStorage.setItem(
      'scenario_runner_left_pane_percent',
      String(leftPanePercent),
    );
  };

  const handleResizeKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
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
  };

  const handleResetPaneRatio = () => {
    setLeftPanePercent(50);
    localStorage.setItem(
      'scenario_runner_left_pane_percent',
      '50',
    );
  };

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

  const handleFileUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const content = await file.text();
      const targetVariable =
        variables.find((item) =>
          /script|content|text|input/i.test(item),
        ) ||
        variables[0] ||
        'script';

      handleInputChange(targetVariable, content);
      showToast(
        `Đã nạp ${file.name} vào \${${targetVariable}}.`,
      );
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : 'Không thể đọc file đầu vào.',
      );
    } finally {
      event.target.value = '';
    }
  };

  const validateRun = (): string | null => {
    if (!activeTemplate) {
      return 'Vui lòng chọn một kịch bản.';
    }

    if (steps.length === 0) {
      return 'Kịch bản không có prompt hợp lệ.';
    }

    const missingVariable = variables.find(
      (key) => !String(values[key] || '').trim(),
    );

    if (missingVariable) {
      return `Vui lòng nhập dữ liệu cho \${${missingVariable}}.`;
    }

    if (
      sessionMode === 'history' &&
      !/^https:\/\/aistudio\.google\.com\/prompts\/[a-zA-Z0-9_-]+/.test(
        historyUrl.trim(),
      )
    ) {
      return 'URL lịch sử Google AI Studio không hợp lệ.';
    }

    return null;
  };

  const handleStart = async () => {
    const validationError = validateRun();

    if (validationError) {
      showToast(validationError);
      return;
    }

    if (!activeTemplate) return;

    try {
      setIsRunning(true);
      setRunManifest(null);
      setProgress({
        timestamp: new Date().toISOString(),
        status: 'started',
        completed: 0,
        total: steps.slice(startAt).length,
        message: 'Đang chuẩn bị Worker Browser...',
      });

      const manifest =
        await window.podcastStudioApi.startScenarioRun({
          scenario: activeTemplate,
          values,
          startAt,
          mode,
          workerCount:
            mode === 'sequential' ? 1 : workerCount,
          studioUrl,
        });

      setRunManifest(manifest);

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
  };

  const handleStop = async () => {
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
  };

  const handleClearInputs = () => {
    setValues({});
    setResultText('');
    setRunManifest(null);
    setProgress(null);
  };

  const handleProceed = () => {
    if (!resultText.trim()) {
      showToast('Chưa có kết quả kịch bản để chuyển tiếp.');
      return;
    }

    onProceedToChunker(resultText);
  };

  return (
    <div
      ref={scenarioLayoutRef}
      className={`surface-container scenario-runner-page ${
        isResizingPanes ? 'is-resizing' : ''
      }`}
      style={{
        gridTemplateColumns: `${leftPanePercent}% 10px minmax(0, 1fr)`,
      }}
    >
      <section className="scenario-command-pane">
        <header className="scenario-runner-header">
          <div>
            <h1 className="surface-title flex-row gap-2">
              <Workflow
                size={20}
                strokeWidth={2}
                className="text-accent"
              />
              <span>Trạm 2: Tạo kịch bản AI Studio</span>
            </h1>
            <p className="surface-subtitle">
              Chạy chuỗi prompt Firestore bằng Playwright CDP,
              hỗ trợ tuần tự và nhiều Worker song song.
            </p>
          </div>

          <div className="scenario-header-actions">
            <Button
              variant="secondary"
              onClick={() => void window.podcastStudioApi.openPath()}
              icon={<FolderOpen size={14} strokeWidth={1.8} />}
            >
              Mở thư mục
            </Button>
            <Button
              variant="primary"
              onClick={handleProceed}
              disabled={!resultText.trim() || isRunning}
              icon={<FileText size={14} strokeWidth={1.8} />}
            >
              Sang Trạm 3
            </Button>
          </div>
        </header>

        <div className="surface-card scenario-runner-panel">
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

          <div className="scenario-config-grid">
            <div className="scenario-field">
              <span>Kịch bản</span>
              <div
                ref={scenarioPickerRef}
                className={`scenario-picker ${
                  isScenarioPickerOpen ? 'is-open' : ''
                }`}
              >
                <button
                  type="button"
                  className="scenario-picker-trigger"
                  onClick={() => {
                    if (!isRunning && templates.length > 0) {
                      setIsScenarioPickerOpen(
                        (isOpen) => !isOpen,
                      );
                    }
                  }}
                  disabled={isRunning || templates.length === 0}
                  aria-haspopup="listbox"
                  aria-expanded={isScenarioPickerOpen}
                >
                  <span className="scenario-picker-trigger-content">
                    {activeTemplate?.group && (
                      <span className="scenario-picker-group-tag">
                        {activeTemplate.group}
                      </span>
                    )}
                    <span className="scenario-picker-trigger-title">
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
                  <div className="scenario-picker-popover">
                    <div className="scenario-picker-search">
                      <Search
                        size={14}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />

                      <input
                        autoFocus
                        type="search"
                        value={scenarioSearch}
                        onChange={(event) =>
                          setScenarioSearch(event.target.value)
                        }
                        onKeyDown={handleScenarioSearchKeyDown}
                        placeholder="Tìm tên, nhóm hoặc nội dung..."
                        aria-label="Tìm kịch bản"
                      />

                      <span className="scenario-picker-count font-tabular">
                        {filteredScenarioCount}
                      </span>
                    </div>

                    <div
                      className="scenario-picker-list"
                      role="listbox"
                      aria-label="Kịch bản được nhóm theo danh mục"
                    >
                      {groupedFilteredTemplates.map((group) => (
                        <div
                          key={group.groupName}
                          className="scenario-picker-group"
                        >
                          <div className="scenario-picker-group-header">
                            <span>{group.groupName}</span>
                            <span className="font-tabular">
                              {group.items.length}
                            </span>
                          </div>

                          {group.items.map((template) => {
                            const isSelected =
                              template.title === selectedTitle;

                            return (
                              <button
                                key={template.id || template.title}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className={`scenario-picker-option ${
                                  isSelected
                                    ? 'is-selected'
                                    : ''
                                }`}
                                onMouseDown={(event) => {
                                  event.preventDefault();
                                  handleSelectScenario(template);
                                }}
                              >
                                <span className="scenario-picker-option-main">
                                  <strong>{template.title}</strong>

                                  {template.prompt && (
                                    <small>{template.prompt}</small>
                                  )}
                                </span>

                                {isSelected && (
                                  <CheckCircle2
                                    size={14}
                                    strokeWidth={2}
                                    className="text-success"
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ))}

                      {groupedFilteredTemplates.length === 0 && (
                        <div className="scenario-picker-empty">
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

            <label className="scenario-field">
              <span>Bắt đầu từ bước</span>
              <select
                className="select"
                value={startAt}
                onChange={(event) =>
                  setStartAt(Number(event.target.value))
                }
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

          <div className="scenario-input-header">
            <div>
              <div className="scenario-section-title">
                Thông tin đầu vào
              </div>
              <div className="text-muted text-xs">
                Dữ liệu được thay vào các biến dạng
                {' '}
                <span className="font-mono">
                  {'${variable}'}
                </span>
                .
              </div>
            </div>

            <div className="flex-row gap-1">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.srt,.json"
                hidden
                onChange={handleFileUpload}
              />
              <Button
                variant="secondary"
                onClick={() => fileInputRef.current?.click()}
                disabled={isRunning}
                icon={<Upload size={13} strokeWidth={1.8} />}
              >
                Tải file
              </Button>
              <Button
                variant="secondary"
                onClick={handleClearInputs}
                disabled={isRunning}
                icon={<RotateCcw size={13} strokeWidth={1.8} />}
              >
                Xóa form
              </Button>
            </div>
          </div>

          <div className="scenario-variable-list">
            {variables.map((key) => (
              <label
                key={key}
                className="scenario-variable-field"
              >
                <span className="font-mono">{`\${${key}}`}</span>
                <textarea
                  className="textarea scenario-variable-input"
                  value={values[key] || ''}
                  onChange={(event) =>
                    handleInputChange(key, event.target.value)
                  }
                  disabled={isRunning}
                  rows={
                    /script|content|text/i.test(key) ? 7 : 3
                  }
                  placeholder={`Nhập dữ liệu cho \${${key}}...`}
                />
                <small className="text-muted font-tabular">
                  {(values[key] || '').length} ký tự
                </small>
              </label>
            ))}

            {variables.length === 0 && (
              <div className="scenario-empty-input">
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

          <div className="scenario-execution-grid">
            <label className="scenario-field">
              <span>Chế độ chạy</span>
              <select
                className="select"
                value={mode}
                onChange={(event) =>
                  setMode(
                    event.target.value as ScenarioRunMode,
                  )
                }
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

            <label className="scenario-field">
              <span>Số Worker</span>
              <select
                className="select"
                value={mode === 'sequential' ? 1 : workerCount}
                onChange={(event) =>
                  setWorkerCount(Number(event.target.value))
                }
                disabled={
                  isRunning || mode === 'sequential'
                }
              >
                <option value={1}>1 Worker</option>
                <option value={2}>2 Workers</option>
                <option value={3}>3 Workers</option>
                <option value={4}>4 Workers</option>
                <option value={5}>5 Workers</option>
              </select>
            </label>

            <label className="scenario-field">
              <span>Phiên AI Studio</span>
              <select
                className="select"
                value={sessionMode}
                onChange={(event) =>
                  setSessionMode(
                    event.target.value as
                      | 'new-chat'
                      | 'history',
                  )
                }
                disabled={isRunning}
              >
                <option value="new-chat">
                  Chat mới
                </option>
                <option value="history">
                  Tiếp tục lịch sử
                </option>
              </select>
            </label>

            <div className="scenario-run-action">
              {isRunning ? (
                <Button
                  variant="danger"
                  onClick={() => void handleStop()}
                  icon={<Square size={13} strokeWidth={2} />}
                >
                  Dừng
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => void handleStart()}
                  disabled={!activeTemplate || steps.length === 0}
                  icon={
                    mode === 'parallel'
                      ? <Zap size={13} strokeWidth={2} />
                      : <Play size={13} strokeWidth={2} />
                  }
                >
                  {mode === 'parallel'
                    ? 'Chạy song song'
                    : 'Chạy tuần tự'}
                </Button>
              )}
            </div>
          </div>

          {sessionMode === 'history' && (
            <label className="scenario-field scenario-history-field">
              <span>URL lịch sử AI Studio</span>
              <input
                className="input font-mono"
                value={historyUrl}
                onChange={(event) =>
                  setHistoryUrl(event.target.value)
                }
                disabled={isRunning}
                placeholder={DEFAULT_HISTORY_URL}
              />
            </label>
          )}

          <div className="scenario-progress">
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

        <div className="surface-card scenario-task-panel">
          <div className="card-header">
            <div className="card-title">
              Tiến độ từng prompt
            </div>
            <span className="badge badge-neutral font-mono">
              {completedCount}/{totalCount}
            </span>
          </div>

          <div className="scenario-task-list">
            {steps.slice(startAt).map((step) => {
              const task =
                runManifest?.tasks[String(step.sequence)];
              const status = task?.status || 'pending';

              return (
                <div
                  key={step.sequence}
                  className={`scenario-task-item is-${status}`}
                >
                  <div className="scenario-task-index font-tabular">
                    #{step.sequence}
                  </div>
                  <div className="scenario-task-content">
                    <strong>{step.label}</strong>
                    <span
                      className="text-muted"
                      title={step.prompt}
                    >
                      {step.prompt}
                    </span>
                  </div>
                  <div className="scenario-task-status">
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
                    <span>{getTaskStatusLabel(status)}</span>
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
          <div className="surface-card scenario-result-panel">
            <div className="card-header">
              <div className="card-title">
                Kết quả mới nhất
              </div>
              <span className="badge badge-success">
                {resultText.length} ký tự
              </span>
            </div>
            <textarea
              className="textarea scenario-result-textarea"
              value={resultText}
              onChange={(event) =>
                setResultText(event.target.value)
              }
              rows={10}
              disabled={isRunning}
            />
          </div>
        )}
      </section>

      <div
        className="scenario-pane-resizer"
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
        onDoubleClick={handleResetPaneRatio}
        onKeyDown={handleResizeKeyDown}
      >
        <span className="scenario-pane-resizer-grip" />
      </div>

      <section className="scenario-worker-pane">
        <ScenarioBrowserHost
          workerCount={
            mode === 'sequential' ? 1 : workerCount
          }
          studioUrl={studioUrl || NEW_CHAT_URL}
        />
      </section>

      {toastMessage && (
        <div className="toast">{toastMessage}</div>
      )}
    </div>
  );
};
