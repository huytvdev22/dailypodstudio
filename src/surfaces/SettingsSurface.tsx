// src/surfaces/SettingsSurface.tsx
// Màn hình Cài đặt & Quản lý Tài khoản Google / Firestore Sync / Web Gateway
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Settings,
  Mail,
  RefreshCw,
  Shield,
  User,
  LogOut,
  CheckCircle2,
  Save,
  Database,
  FolderOpen,
  Film,
  Server,
  Activity,
  Copy,
  Check,
  Terminal,
  Lock,
  Pencil,
} from 'lucide-react';
import {
  AppUpdaterState,
  CapCutStorageSettings,
  GatewayReasoningLevel,
  GoogleUser,
  ProjectData,
  WebGatewayHealth,
  WebGatewayModel,
} from '../types';
import {
  extractTextProviderFromModel,
  filterModelsByProvider,
  normalizeReasoningOrEmpty,
  resolveUiProjectTextConfig,
} from '../utils/projectTextModel';
import { AppUpdaterSection } from '../components/AppUpdaterSection';
import { Button } from '../components/Button';
import { NotificationSettingsSection } from '../components/NotificationSettingsSection';
import { ShowToastFn, useOptionalToast } from '../components/ToastProvider';

export interface SettingsSurfaceProps {
  user: GoogleUser | null;
  isSyncing: boolean;
  onSaveManualUser: (email: string) => void;
  onLogout: () => void;
  onTriggerSync: () => void;
  onNotify?: ShowToastFn;
  focusSection?: 'updater' | null;
  onFocusSectionHandled?: () => void;
  initialUpdaterState?: AppUpdaterState | null;
  activeProject?: ProjectData | null;
  onProjectUpdated?: (project: ProjectData) => void;
}

export const SettingsSurface: React.FC<SettingsSurfaceProps> = ({
  user,
  isSyncing,
  onSaveManualUser,
  onLogout,
  onTriggerSync,
  onNotify,
  focusSection,
  onFocusSectionHandled,
  initialUpdaterState,
  activeProject = null,
  onProjectUpdated,
}) => {
  const [inputEmail, setInputEmail] = useState<string>('');
  const [projectsDirectory, setProjectsDirectory] =
    useState<string>('');
  const [isChoosingProjectsDirectory, setIsChoosingProjectsDirectory] =
    useState(false);
  const [capcutSettings, setCapcutSettings] =
    useState<CapCutStorageSettings | null>(null);
  const [isChoosingCapcutDirectory, setIsChoosingCapcutDirectory] =
    useState(false);
  const [gatewayBaseUrl, setGatewayBaseUrl] =
    useState<string>('http://127.0.0.1:17841');
  const [gatewayTextModel, setGatewayTextModel] =
    useState<string>('ai-studio/gemini-4-hydrogen');
  const [gatewayImageModel, setGatewayImageModel] = useState<string>('');
  const [gatewayReasoning, setGatewayReasoning] =
    useState<GatewayReasoningLevel>('high');
  const [gatewayTtsModel, setGatewayTtsModel] =
    useState<string>('gemini-2.5-pro-preview-tts');
  const [gatewayTtsTemp, setGatewayTtsTemp] = useState<string>('1');
  const [gatewayModels, setGatewayModels] = useState<WebGatewayModel[]>([]);
  const [gatewayHealth, setGatewayHealth] =
    useState<WebGatewayHealth | null>(null);
  const [gatewayStatusError, setGatewayStatusError] =
    useState<string | null>(null);
  const [isCheckingGateway, setIsCheckingGateway] = useState(false);
  const [mcpConfigInfo, setMcpConfigInfo] = useState<{
    serverName: string;
    serverScriptPath: string;
    exists: boolean;
    configSnippet: string;
  } | null>(null);
  const [copiedMcpField, setCopiedMcpField] = useState<'json' | 'path' | null>(null);
  const [projectTextModel, setProjectTextModel] = useState<string>('');
  const [projectTextReasoning, setProjectTextReasoning] =
    useState<GatewayReasoningLevel>('high');
  const [isSavingProjectTextConfig, setIsSavingProjectTextConfig] =
    useState(false);
  const [projectDisplayName, setProjectDisplayName] = useState<string>('');
  const [isRenamingProject, setIsRenamingProject] = useState(false);
  const updaterSectionRef = useRef<HTMLDivElement | null>(null);
  const optionalToast = useOptionalToast();
  const showToast: ShowToastFn = onNotify ?? optionalToast?.showToast ?? (() => '');

  const resolvedProjectTextConfig = useMemo(
    () =>
      resolveUiProjectTextConfig(activeProject, {
        defaultTextModel: gatewayTextModel,
        defaultReasoning: gatewayReasoning,
      }),
    [activeProject, gatewayTextModel, gatewayReasoning],
  );

  useEffect(() => {
    if (!activeProject) return;
    setProjectDisplayName(activeProject.name || '');
    setProjectTextModel(resolvedProjectTextConfig.textModel);
    setProjectTextReasoning(resolvedProjectTextConfig.textReasoning);
  }, [
    activeProject,
    resolvedProjectTextConfig.textModel,
    resolvedProjectTextConfig.textReasoning,
  ]);

  const projectTextModelOptions = useMemo(
    () =>
      filterModelsByProvider(
        gatewayModels,
        resolvedProjectTextConfig.lockedProvider,
        [
          resolvedProjectTextConfig.textModel,
          projectTextModel,
          resolvedProjectTextConfig.lockedProvider ? '' : gatewayTextModel,
        ],
      ),
    [
      gatewayModels,
      gatewayTextModel,
      projectTextModel,
      resolvedProjectTextConfig.lockedProvider,
      resolvedProjectTextConfig.textModel,
    ],
  );

  const effectiveProjectProvider = useMemo(
    () =>
      resolvedProjectTextConfig.lockedProvider ||
      extractTextProviderFromModel(projectTextModel) ||
      resolvedProjectTextConfig.textProvider,
    [
      projectTextModel,
      resolvedProjectTextConfig.lockedProvider,
      resolvedProjectTextConfig.textProvider,
    ],
  );

  useEffect(() => {
    if (focusSection !== 'updater') return undefined;
    const rafId = requestAnimationFrame(() => {
      updaterSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      onFocusSectionHandled?.();
    });
    return () => cancelAnimationFrame(rafId);
  }, [focusSection, onFocusSectionHandled]);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api) return undefined;

    api.getProjectStorageSettings().then((settings) => {
      setProjectsDirectory(settings.projectsDirectory || '');
    });
    api.getCapCutSettings?.().then((settings) => {
      if (settings) setCapcutSettings(settings);
    });

    const applyGatewaySettings = (settings: {
      baseUrl?: string;
      defaultTextModel?: string;
      defaultImageModel?: string;
      defaultReasoning?: GatewayReasoningLevel;
      defaultTtsModel?: string;
      ttsTemperature?: number;
    } | null | undefined) => {
      if (!settings) return;
      setGatewayBaseUrl(settings.baseUrl || 'http://127.0.0.1:17841');
      setGatewayTextModel(
        settings.defaultTextModel || 'ai-studio/gemini-4-hydrogen',
      );
      setGatewayImageModel(settings.defaultImageModel || '');
      setGatewayReasoning(settings.defaultReasoning || 'high');
      setGatewayTtsModel(
        settings.defaultTtsModel || 'gemini-2.5-pro-preview-tts',
      );
      setGatewayTtsTemp(String(settings.ttsTemperature ?? 1));
    };

    api.getGatewaySettings?.().then(applyGatewaySettings);
    api.getMcpConfigInfo?.().then((info) => {
      if (info) setMcpConfigInfo(info);
    }).catch(() => {});
    api.listGatewayModels?.().then((models) => {
      if (Array.isArray(models) && models.length > 0) {
        setGatewayModels(models);
      }
    }).catch(() => {});

    if (!api.onDomainEvent) return undefined;
    const unsubscribe = api.onDomainEvent((event) => {
      if (event.type === 'capcut.settings.changed') {
        const nextCapCut = event.payload?.settings as
          | CapCutStorageSettings
          | undefined;
        if (nextCapCut) {
          setCapcutSettings(nextCapCut);
        } else {
          void api.getCapCutSettings?.().then((s) => {
            if (s) setCapcutSettings(s);
          });
        }
        return;
      }
      if (event.type !== 'gateway.settings.changed') return;
      const payloadSettings = event.payload?.settings as
        | {
            baseUrl?: string;
            defaultTextModel?: string;
            defaultImageModel?: string;
            defaultReasoning?: GatewayReasoningLevel;
            defaultTtsModel?: string;
            ttsTemperature?: number;
          }
        | undefined;
      if (payloadSettings) {
        applyGatewaySettings(payloadSettings);
      } else {
        void api.getGatewaySettings?.().then(applyGatewaySettings);
      }
    });

    return () => unsubscribe();
  }, []);

  async function handleChooseProjectsDirectory() {
    const api = window.podcastStudioApi;
    if (!api) return;

    try {
      setIsChoosingProjectsDirectory(true);
      const result = await api.chooseProjectsDirectory();

      if (!result.canceled) {
        setProjectsDirectory(result.settings.projectsDirectory);
        showToast('Đã cập nhật thư mục chung chứa dự án.', {
          variant: 'success',
        });
      }
    } catch (error) {
      showToast(
        error instanceof Error
          ? `Lỗi chọn thư mục: ${error.message}`
          : 'Không thể chọn thư mục chứa dự án.',
        { variant: 'error' },
      );
    } finally {
      setIsChoosingProjectsDirectory(false);
    }
  }

  async function handleChooseCapCutDirectory() {
    const api = window.podcastStudioApi;
    if (!api?.chooseCapCutDraftsDirectory) return;

    try {
      setIsChoosingCapcutDirectory(true);
      const result = await api.chooseCapCutDraftsDirectory();
      if (!result.canceled) {
        setCapcutSettings(result.settings);
        showToast('Đã cập nhật thư mục dự án CapCut.', {
          variant: 'success',
        });
      }
    } catch (error) {
      showToast(
        error instanceof Error
          ? `Lỗi chọn thư mục CapCut: ${error.message}`
          : 'Không thể chọn thư mục dự án CapCut.',
        { variant: 'error' },
      );
    } finally {
      setIsChoosingCapcutDirectory(false);
    }
  }

  async function handleResetCapCutDirectory() {
    const api = window.podcastStudioApi;
    if (!api?.saveCapCutSettings) return;

    try {
      setIsChoosingCapcutDirectory(true);
      const next = await api.saveCapCutSettings({ draftsDirectory: '' });
      setCapcutSettings(next);
      showToast('Đã khôi phục thư mục CapCut mặc định theo hệ điều hành.', {
        variant: 'info',
      });
    } catch (error) {
      showToast(
        error instanceof Error
          ? `Lỗi khôi phục thư mục CapCut: ${error.message}`
          : 'Không thể khôi phục thư mục CapCut mặc định.',
        { variant: 'error' },
      );
    } finally {
      setIsChoosingCapcutDirectory(false);
    }
  }

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (inputEmail.trim()) {
      onSaveManualUser(inputEmail.trim());
      setInputEmail('');
    }
  }

  function handleInputEmailChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setInputEmail(event.target.value);
  }

  function handleGatewayBaseUrlChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setGatewayBaseUrl(event.target.value);
  }

  function handleGatewayTextModelChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setGatewayTextModel(event.target.value);
  }

  function handleGatewayImageModelChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setGatewayImageModel(event.target.value);
  }

  function handleGatewayReasoningChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setGatewayReasoning(event.target.value as GatewayReasoningLevel);
  }

  function handleGatewayTtsModelChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setGatewayTtsModel(event.target.value);
  }

  function handleGatewayTtsTempChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setGatewayTtsTemp(event.target.value);
  }

  function handleProjectDisplayNameChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    setProjectDisplayName(event.target.value);
  }

  async function handleSaveProjectDisplayName(e: React.FormEvent) {
    e.preventDefault();
    const api = window.podcastStudioApi;
    const nextName = projectDisplayName.trim();
    if (!api?.renameProject || !activeProject || !nextName) return;
    try {
      setIsRenamingProject(true);
      const result = await api.renameProject({
        projectId: activeProject.id,
        projectFile: activeProject.projectFile,
        name: nextName,
      });
      if (result?.activeProject) {
        onProjectUpdated?.(result.activeProject);
      } else {
        onProjectUpdated?.({
          ...activeProject,
          name: result?.project?.name || nextName,
        });
      }
      showToast(
        `Đã đổi tên hiển thị dự án thành "${result?.project?.name || nextName}".`,
        { variant: 'success' },
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Lỗi đổi tên dự án: ${msg}`, { variant: 'error' });
    } finally {
      setIsRenamingProject(false);
    }
  }

  function handleProjectTextModelChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    setProjectTextModel(event.target.value);
  }

  function handleProjectTextReasoningChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    const next = normalizeReasoningOrEmpty(event.target.value);
    if (next) setProjectTextReasoning(next);
  }

  async function handleSaveProjectTextConfig(e: React.FormEvent) {
    e.preventDefault();
    const api = window.podcastStudioApi;
    if (!api?.saveProjectSettings || !activeProject) return;
    try {
      setIsSavingProjectTextConfig(true);
      const updated = await api.saveProjectSettings({
        ...(resolvedProjectTextConfig.lockedProvider
          ? { textProvider: resolvedProjectTextConfig.lockedProvider }
          : effectiveProjectProvider
            ? { textProvider: effectiveProjectProvider }
            : {}),
        textModel: projectTextModel.trim(),
        textReasoning: projectTextReasoning,
      });
      onProjectUpdated?.(updated);
      showToast(
        `Đã lưu model /v2/responses cho dự án "${activeProject.name}" (${projectTextModel.trim()} · ${projectTextReasoning}).`,
        { variant: 'success' },
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Lỗi lưu cấu hình dự án: ${msg}`, { variant: 'error' });
    } finally {
      setIsSavingProjectTextConfig(false);
    }
  }

  function handleCheckGatewayHealthClick() {
    void handleCheckGatewayHealth();
  }

  function handleCopyMcpFieldClick(event: React.MouseEvent<HTMLButtonElement>) {
    if (!mcpConfigInfo) return;
    const field = event.currentTarget.dataset.mcpField as
      | 'path'
      | 'json'
      | undefined;
    if (!field) return;
    const textToCopy =
      field === 'path'
        ? mcpConfigInfo.serverScriptPath
        : mcpConfigInfo.configSnippet;
    const toastMessage =
      field === 'path'
        ? 'Đã copy đường dẫn MCP Server!'
        : 'Đã copy cấu hình MCP JSON!';
    void navigator.clipboard.writeText(textToCopy).then(() => {
      setCopiedMcpField(field);
      showToast(toastMessage, { variant: 'success' });
      setTimeout(
        () => setCopiedMcpField((prev) => (prev === field ? null : prev)),
        2000,
      );
    });
  }

  async function handleSaveGatewaySettings(e: React.FormEvent) {
    e.preventDefault();
    const api = window.podcastStudioApi;
    if (!api?.saveGatewaySettings) return;
    try {
      const saved = await api.saveGatewaySettings({
        baseUrl: gatewayBaseUrl.trim(),
        defaultTextModel: gatewayTextModel.trim(),
        defaultImageModel: gatewayImageModel.trim(),
        defaultReasoning: gatewayReasoning,
        defaultTtsModel: gatewayTtsModel.trim(),
        ttsTemperature: Number(gatewayTtsTemp),
      });
      setGatewayBaseUrl(saved.baseUrl);
      setGatewayTextModel(saved.defaultTextModel);
      setGatewayImageModel(saved.defaultImageModel || '');
      setGatewayReasoning(saved.defaultReasoning);
      setGatewayTtsModel(saved.defaultTtsModel);
      setGatewayTtsTemp(String(saved.ttsTemperature));
      showToast('Đã lưu cấu hình Web Gateway API!', { variant: 'success' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Lỗi lưu cấu hình Gateway: ${msg}`, { variant: 'error' });
    }
  }

  async function handleCheckGatewayHealth() {
    const api = window.podcastStudioApi;
    if (!api?.checkGatewayHealth) return;
    try {
      setIsCheckingGateway(true);
      setGatewayStatusError(null);
      const targetUrl = gatewayBaseUrl.trim();
      const health = await api.checkGatewayHealth({ baseUrl: targetUrl });
      setGatewayHealth(health);
      if (api.listGatewayModels) {
        const models = await api.listGatewayModels({ baseUrl: targetUrl }).catch(() => []);
        if (models.length > 0) {
          setGatewayModels(models);
        }
      }
      showToast(
        health.ok
          ? `Gateway sẵn sàng tại ${health.baseUrl}`
          : `Gateway phản hồi trạng thái: ${health.status}`,
        { variant: health.ok ? 'success' : 'warning' },
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setGatewayHealth(null);
      setGatewayStatusError(msg);
      showToast(`Không kết nối được Gateway: ${msg}`, { variant: 'error' });
    } finally {
      setIsCheckingGateway(false);
    }
  }

  return (
    <div className="dps-surface-container">
      <div className="dps-surface-header">
        <div>
          <h1 className="dps-surface-title dps-flex-row dps-gap-2">
            <Settings size={20} strokeWidth={2} className="dps-text-accent" />
            <span>Hệ Thống: Cài Đặt & Quản Lý Kết Nối</span>
          </h1>
        </div>
      </div>

      {/* 1. Trạng thái tài khoản hiện tại */}
      <div className="dps-surface-card">
        <div className="dps-card-header">
          <div className="dps-card-title dps-flex-row dps-gap-2">
            <Database size={16} strokeWidth={1.8} />
            <span>Tài khoản Google đang kết nối</span>
          </div>
          {user && (
            <span className="dps-badge dps-badge-success dps-font-mono">
              <CheckCircle2 size={11} strokeWidth={2} /> Đã kết nối
            </span>
          )}
        </div>

        {user ? (
          <div>
            <div className="dps-flex-row dps-gap-3" style={{ marginBottom: '16px' }}>
              <div
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: 'var(--radius-round)',
                  background: 'var(--color-surface-alt)',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--color-accent)',
                }}
              >
                <User size={20} strokeWidth={1.8} />
              </div>
              <div>
                <div style={{ fontWeight: 600, fontSize: '15px' }}>{user.name}</div>
                <div className="dps-text-muted dps-font-mono dps-text-xs">
                  {user.email}
                </div>
                {user.updatedAt && (
                  <div className="dps-font-mono dps-text-xs" style={{ color: 'var(--color-text-disabled)', marginTop: '2px' }}>
                    Lần cập nhật cuối: {new Date(user.updatedAt).toLocaleString('vi-VN')}
                  </div>
                )}
              </div>
            </div>

            <div className="dps-flex-row dps-gap-2">
              <Button 
                variant="primary" 
                onClick={onTriggerSync} 
                disabled={isSyncing}
                icon={<RefreshCw size={13} strokeWidth={1.8} className={isSyncing ? 'dps-state-pulse' : ''} />}
              >
                {isSyncing ? 'Đang đồng bộ Firestore...' : 'Đồng bộ ngay'}
              </Button>
              <Button 
                variant="secondary" 
                onClick={onLogout}
                icon={<LogOut size={13} strokeWidth={1.8} />}
              >
                Đổi Email khác / Ngắt kết nối
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <p className="dps-text-muted dps-text-xs" style={{ marginBottom: '16px', lineHeight: '1.6' }}>
              Nhập địa chỉ Email Google đã dùng trên Chrome Extension <code>content-helper</code> để app tự động tải toàn bộ kịch bản và cấu hình giọng nói từ Firestore về máy tính (không cần đăng nhập OAuth phức tạp).
            </p>

            <form onSubmit={handleManualSubmit} className="dps-flex-row dps-gap-2">
              <input
                type="email"
                className="dps-input dps-font-mono"
                placeholder="Nhập địa chỉ email Google (vd: user@gmail.com)..."
                value={inputEmail}
                onChange={handleInputEmailChange}
                style={{ maxWidth: '420px', height: '36px' }}
                required
              />
              <Button 
                variant="primary" 
                type="submit" 
                disabled={!inputEmail.trim() || isSyncing} 
                icon={<Mail size={14} strokeWidth={1.8} />}
                style={{ height: '36px', padding: '0 18px' }}
              >
                {isSyncing ? 'Đang đồng bộ...' : 'Kết nối & Đồng bộ Firestore'}
              </Button>
            </form>

            <div className="dps-text-muted dps-text-xs dps-font-mono" style={{ marginTop: '16px', lineHeight: '1.5' }}>
              <em>Lưu ý:</em> Tại bước 3: Sinh Audio, bạn sẽ đăng nhập tài khoản Google trực tiếp trên giao diện Google AI Studio một lần duy nhất.
            </div>
          </div>
        )}
      </div>

      {/* 2. Thư mục chung chứa dự án */}
      <div className="dps-surface-card">
        <div className="dps-card-header">
          <div className="dps-card-title dps-flex-row dps-gap-2">
            <FolderOpen size={16} strokeWidth={1.8} />
            <span>Thư mục chứa dự án</span>
          </div>
          <span
            className={`dps-badge ${
              projectsDirectory
                ? 'dps-badge-success'
                : 'dps-badge-neutral'
            } dps-font-mono`}
          >
            {projectsDirectory ? 'Đã cấu hình' : 'Chưa cấu hình'}
          </span>
        </div>

        <p
          className="dps-text-muted dps-text-xs"
          style={{ marginBottom: '12px', lineHeight: '1.5' }}
        >
          Mỗi dự án mới sẽ được tạo thành một thư mục có cùng tên bên
          trong thư mục chung này. Khi tạo dự án, bạn chỉ cần nhập tên
          và nhấn Tạo.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto',
            alignItems: 'end',
            gap: '10px',
          }}
        >
          <label className="dps-flex-col dps-gap-1 dps-text-xs">
            <span className="dps-text-muted">
              Đường dẫn thư mục chung
            </span>
            <input
              className="dps-input dps-font-mono"
              value={projectsDirectory}
              readOnly
              placeholder="Chưa chọn thư mục chứa dự án"
            />
          </label>

          <Button
            type="button"
            variant="primary"
            onClick={handleChooseProjectsDirectory}
            disabled={isChoosingProjectsDirectory}
            icon={<FolderOpen size={13} strokeWidth={1.8} />}
          >
            {isChoosingProjectsDirectory
              ? 'Đang chọn...'
              : projectsDirectory
                ? 'Đổi thư mục'
                : 'Chọn thư mục'}
          </Button>
        </div>
      </div>

      {/* 2b. Thư mục dự án CapCut */}
      <div className="dps-surface-card">
        <div className="dps-card-header">
          <div className="dps-card-title dps-flex-row dps-gap-2">
            <Film size={16} strokeWidth={1.8} />
            <span>Thư mục dự án CapCut (com.lveditor.draft)</span>
          </div>
          <span
            className={`dps-badge ${
              capcutSettings?.directoryExists
                ? 'dps-badge-success'
                : 'dps-badge-neutral'
            } dps-font-mono`}
          >
            {capcutSettings?.directoryExists
              ? 'Đã tìm thấy'
              : 'Chưa tìm thấy thư mục'}
          </span>
        </div>

        <p
          className="dps-text-muted dps-text-xs"
          style={{ marginBottom: '12px', lineHeight: '1.5' }}
        >
          Block <code>CapCut Parser</code> sẽ liệt kê các thư mục dự án con bên
          trong đường dẫn này và đọc <code>draft_info.json</code> (macOS) hoặc{' '}
          <code>draft_content.json</code> (Windows).
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns:
              capcutSettings && !capcutSettings.isUsingDefault
                ? 'minmax(0, 1fr) auto auto'
                : 'minmax(0, 1fr) auto',
            alignItems: 'end',
            gap: '10px',
          }}
        >
          <label className="dps-flex-col dps-gap-1 dps-text-xs">
            <span className="dps-text-muted">
              Đường dẫn thư mục gốc CapCut{' '}
              {capcutSettings?.isUsingDefault ? '(Mặc định theo OS)' : '(Tùy chỉnh)'}
            </span>
            <input
              className="dps-input dps-font-mono"
              value={capcutSettings?.draftsDirectory || ''}
              readOnly
              placeholder="Chưa cấu hình thư mục dự án CapCut"
            />
          </label>

          {capcutSettings && !capcutSettings.isUsingDefault && (
            <Button
              type="button"
              variant="secondary"
              onClick={handleResetCapCutDirectory}
              disabled={isChoosingCapcutDirectory}
            >
              Mặc định
            </Button>
          )}

          <Button
            type="button"
            variant="primary"
            onClick={handleChooseCapCutDirectory}
            disabled={isChoosingCapcutDirectory}
            icon={<FolderOpen size={13} strokeWidth={1.8} />}
          >
            {isChoosingCapcutDirectory
              ? 'Đang chọn...'
              : capcutSettings?.draftsDirectory
                ? 'Đổi thư mục'
                : 'Chọn thư mục'}
          </Button>
        </div>
      </div>

      {/* 2b-2. Đổi tên hiển thị của Project */}
      {activeProject && (
        <div className="dps-surface-card">
          <div className="dps-card-header">
            <div className="dps-card-title dps-flex-row dps-gap-2">
              <Pencil size={16} strokeWidth={1.8} />
              <span>Tên hiển thị của dự án</span>
            </div>
            <span className="dps-badge dps-badge-neutral dps-font-mono">
              Giữ nguyên thư mục
            </span>
          </div>

          <p className="dps-text-muted dps-text-xs" style={{ marginBottom: '12px', lineHeight: '1.5' }}>
            Chỉ đổi tên hiển thị trong ứng dụng; không đổi tên thư mục{' '}
            <code>{activeProject.projectDirectory}</code> trên ổ đĩa.
          </p>

          <form onSubmit={handleSaveProjectDisplayName}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) auto',
                gap: '10px',
                alignItems: 'end',
              }}
            >
              <label className="dps-flex-col dps-gap-1 dps-text-xs">
                <span className="dps-text-muted">Tên dự án</span>
                <input
                  className="dps-input"
                  value={projectDisplayName}
                  onChange={handleProjectDisplayNameChange}
                  maxLength={120}
                  disabled={isRenamingProject}
                  placeholder="Nhập tên hiển thị mới..."
                />
              </label>

              <Button
                type="submit"
                variant="primary"
                disabled={
                  isRenamingProject ||
                  !projectDisplayName.trim() ||
                  projectDisplayName.trim() === (activeProject.name || '').trim()
                }
                icon={<Save size={13} strokeWidth={1.8} />}
              >
                {isRenamingProject ? 'Đang lưu...' : 'Đổi tên'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* 2c. Cấu hình Model /v2/responses riêng của Project */}
      {activeProject && (
        <div className="dps-surface-card">
          <div className="dps-card-header">
            <div className="dps-card-title dps-flex-row dps-gap-2">
              <Lock size={16} strokeWidth={1.8} />
              <span>Model /v2/responses của dự án ({activeProject.name})</span>
            </div>
            <span
              className={`dps-badge dps-font-mono ${
                resolvedProjectTextConfig.isProviderLocked
                  ? 'dps-badge-success'
                  : 'dps-badge-neutral'
              }`}
            >
              {resolvedProjectTextConfig.isProviderLocked
                ? `Provider: ${resolvedProjectTextConfig.lockedProvider} (Đã khóa)`
                : `Provider: ${effectiveProjectProvider || 'chưa khóa'} (Khóa khi lưu)`}
            </span>
          </div>

          <p className="dps-text-muted dps-text-xs" style={{ marginBottom: '14px', lineHeight: '1.5' }}>
            Toàn bộ block <code>Run Scenario</code>, <code>Send Prompt</code> và{' '}
            <code>Hội thoại</code> trong dự án này chỉ sử dụng model thuộc provider{' '}
            <code>{effectiveProjectProvider || 'mặc định'}</code> (không áp dụng cho Tạo ảnh và TTS).
            Nếu muốn dùng provider khác, hãy tạo dự án mới.
          </p>

          <form onSubmit={handleSaveProjectTextConfig}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px auto', gap: '10px', alignItems: 'end' }}>
              <div>
                <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                  Text Model mặc định của dự án
                </label>
                <select
                  className="dps-select dps-font-mono"
                  value={projectTextModel}
                  onChange={handleProjectTextModelChange}
                  disabled={isSavingProjectTextConfig}
                  style={{ height: '34px' }}
                >
                  {projectTextModelOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName ? `${m.displayName} (${m.id})` : m.id}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                  Reasoning
                </label>
                <select
                  className="dps-select dps-font-mono"
                  value={projectTextReasoning}
                  onChange={handleProjectTextReasoningChange}
                  disabled={isSavingProjectTextConfig}
                  style={{ height: '34px' }}
                >
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
              </div>

              <Button
                type="submit"
                variant="primary"
                disabled={isSavingProjectTextConfig || !projectTextModel.trim()}
                icon={<Save size={13} strokeWidth={1.8} />}
              >
                {isSavingProjectTextConfig ? 'Đang lưu...' : 'Lưu cấu hình dự án'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* 3. Cấu hình Web Gateway API (codex-chatgpt-web) */}
      <div className="dps-surface-card">
        <div className="dps-card-header">
          <div className="dps-card-title dps-flex-row dps-gap-2">
            <Server size={16} strokeWidth={1.8} />
            <span>Web Gateway API (codex-chatgpt-web)</span>
          </div>
          <span
            className={`dps-badge dps-font-mono ${
              gatewayHealth?.ok
                ? 'dps-badge-success'
                : gatewayStatusError
                  ? 'dps-badge-danger'
                  : 'dps-badge-neutral'
            }`}
          >
            {gatewayHealth?.ok
              ? `Online (${gatewayHealth.version || 'ok'})`
              : gatewayStatusError
                ? 'Offline'
                : 'Chưa kiểm tra'}
          </span>
        </div>

        <p className="dps-text-muted dps-text-xs" style={{ marginBottom: '14px', lineHeight: '1.5' }}>
          Kết nối HTTP tới Gateway cục bộ để thực thi <code>/v2/responses</code> (Scenario / sinh kịch bản), <code>/v1/images/generations|edits</code> (Tạo/sửa ảnh Gemini Web) và <code>/v1beta/models/:model:streamGenerateContent</code> (TTS Audio).
        </p>

        <form onSubmit={handleSaveGatewaySettings}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px', marginBottom: '12px', alignItems: 'end' }}>
            <div>
              <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                Gateway Base URL
              </label>
              <input
                type="url"
                className="dps-input dps-font-mono"
                placeholder="http://127.0.0.1:17841"
                value={gatewayBaseUrl}
                onChange={handleGatewayBaseUrlChange}
                required
              />
            </div>

            <Button
              type="button"
              variant="secondary"
              onClick={handleCheckGatewayHealthClick}
              disabled={isCheckingGateway}
              icon={<Activity size={13} strokeWidth={1.8} />}
            >
              {isCheckingGateway ? 'Đang kiểm tra...' : 'Kiểm tra /healthz'}
            </Button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px 1fr 110px', gap: '10px', marginBottom: '12px' }}>
            <div>
              <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                Text Model (/v2/responses)
              </label>
              <input
                list="gateway-text-models"
                className="dps-input dps-font-mono"
                value={gatewayTextModel}
                onChange={handleGatewayTextModelChange}
                placeholder="ai-studio/gemini-4-hydrogen"
              />
              <datalist id="gateway-text-models">
                <option value="ai-studio/gemini-4-hydrogen" />
                <option value="ai-studio-pw/gemini-4-hydrogen" />
                <option value="m365-copilot/gpt-5.6" />
                <option value="m365-copilot" />
                {gatewayModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                Reasoning
              </label>
              <select
                className="dps-select dps-font-mono"
                value={gatewayReasoning}
                onChange={handleGatewayReasoningChange}
                style={{ height: '34px' }}
              >
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
              </select>
            </div>

            <div>
              <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                TTS Model
              </label>
              <input
                list="gateway-tts-models"
                className="dps-input dps-font-mono"
                value={gatewayTtsModel}
                onChange={handleGatewayTtsModelChange}
                placeholder="gemini-2.5-pro-preview-tts"
              />
              <datalist id="gateway-tts-models">
                <option value="gemini-2.5-pro-preview-tts" />
                <option value="ai-studio-pw/gemini-2.5-pro-preview-tts" />
              </datalist>
            </div>

            <div>
              <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
                Temp (0-2)
              </label>
              <input
                type="number"
                min="0"
                max="2"
                step="0.1"
                className="dps-input dps-font-mono"
                value={gatewayTtsTemp}
                onChange={handleGatewayTtsTempChange}
              />
            </div>
          </div>

          <div style={{ marginBottom: '12px' }}>
            <label className="dps-text-muted dps-font-mono dps-text-xs" style={{ display: 'block', marginBottom: '4px' }}>
              Image Model (/v1/images/* · chỉ hỗ trợ Gemini Web gemini/*)
            </label>
            <input
              list="gateway-image-models"
              className="dps-input dps-font-mono"
              value={gatewayImageModel}
              onChange={handleGatewayImageModelChange}
              placeholder="Để trống = tự chọn model gemini/* đầu tiên từ /v1/models"
            />
            <datalist id="gateway-image-models">
              {gatewayModels
                .filter((m) => m.provider === 'gemini' || m.id.startsWith('gemini/'))
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
            </datalist>
          </div>

          {gatewayStatusError && (
            <div className="dps-text-danger dps-font-mono dps-text-xs" style={{ marginBottom: '10px' }}>
              {gatewayStatusError}
            </div>
          )}

          <div className="dps-flex-row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="primary" type="submit" icon={<Save size={13} strokeWidth={2} />}>
              Lưu Cấu hình Gateway
            </Button>
          </div>
        </form>
      </div>

      {/* 4. Hệ thống thông báo Common (OS / In-app / Telegram / Webhook) */}
      <NotificationSettingsSection onNotify={showToast} />

      {/* 5. Kiểm tra & Cập nhật ứng dụng */}
      <div ref={updaterSectionRef} data-settings-section="updater">
        <AppUpdaterSection
          onNotify={showToast}
          initialState={initialUpdaterState}
        />
      </div>

      {/* 6. Thông tin dự án Firestore */}
      <div className="dps-surface-card">
        <div className="dps-card-header">
          <div className="dps-card-title dps-flex-row dps-gap-2">
            <Shield size={16} strokeWidth={1.8} />
            <span>Thông tin Cloud Backend</span>
          </div>
        </div>
        <div className="dps-font-mono dps-text-muted dps-text-xs" style={{ lineHeight: '1.8' }}>
          <div>Project ID: <strong className="dps-text-primary">chatgpt-content-helper-ex</strong></div>
          <div>Collection Kịch bản: <strong className="dps-text-accent">configs/{'{email}'}</strong></div>
          <div>Collection Giọng AI Studio: <strong className="dps-text-accent">speech_profiles/{'{email}'}</strong></div>
        </div>
      </div>

      {/* 7. Cấu hình MCP Server cho AI Agent (Antigravity / Cursor / Claude) */}
      <div className="dps-surface-card">
        <div className="dps-card-header">
          <div className="dps-card-title dps-flex-row dps-gap-2">
            <Terminal size={16} strokeWidth={1.8} />
            <span>MCP Server cho AI Agent (Antigravity / Cursor / Claude)</span>
          </div>
          {mcpConfigInfo && (
            <span
              className={`dps-badge dps-font-mono ${
                mcpConfigInfo.exists ? 'dps-badge-success' : 'dps-badge-danger'
              }`}
            >
              {mcpConfigInfo.exists ? 'Sẵn sàng' : 'Không tìm thấy file'}
            </span>
          )}
        </div>

        <p className="dps-text-muted dps-text-xs" style={{ marginBottom: '12px', lineHeight: '1.5' }}>
          Mở sẵn Daily Podcast Studio, sau đó copy đoạn JSON bên dưới dán vào file{' '}
          <code>mcp_config.json</code> của Antigravity (hoặc Claude / Cursor) để AI Agent điều khiển trực tiếp ứng dụng.
        </p>

        {mcpConfigInfo ? (
          <div className="dps-flex-col dps-gap-3">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) auto',
                alignItems: 'end',
                gap: '10px',
              }}
            >
              <label className="dps-flex-col dps-gap-1 dps-text-xs">
                <span className="dps-text-muted">Đường dẫn MCP Server (<code>dps-mcp-server.cjs</code>)</span>
                <input
                  className="dps-input dps-font-mono"
                  value={mcpConfigInfo.serverScriptPath}
                  readOnly
                />
              </label>
              <Button
                type="button"
                variant="secondary"
                data-mcp-field="path"
                icon={copiedMcpField === 'path' ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.8} />}
                onClick={handleCopyMcpFieldClick}
              >
                {copiedMcpField === 'path' ? 'Đã copy' : 'Copy path'}
              </Button>
            </div>

            <div className="dps-flex-col dps-gap-1">
              <div className="dps-flex-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="dps-text-muted dps-text-xs">Cấu hình JSON (<code>mcp_config.json</code>)</span>
                <Button
                  type="button"
                  variant="primary"
                  data-mcp-field="json"
                  icon={copiedMcpField === 'json' ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.8} />}
                  onClick={handleCopyMcpFieldClick}
                >
                  {copiedMcpField === 'json' ? 'Đã copy JSON' : 'Copy JSON'}
                </Button>
              </div>
              <pre
                className="dps-font-mono dps-text-xs"
                style={{
                  margin: 0,
                  padding: '10px 12px',
                  borderRadius: '6px',
                  background: 'var(--color-bg-elevated, rgba(0,0,0,0.25))',
                  border: '1px solid var(--color-border)',
                  overflowX: 'auto',
                  lineHeight: '1.5',
                  userSelect: 'all',
                }}
              >
                {mcpConfigInfo.configSnippet}
              </pre>
            </div>
          </div>
        ) : (
          <div className="dps-text-muted dps-text-xs dps-font-mono">
            Đang đọc đường dẫn MCP Server...
          </div>
        )}
      </div>
    </div>
  );
};
