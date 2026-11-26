import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  Save,
  Send,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import type {
  NotificationChannel,
  NotificationRuleConfig,
  NotificationSettings,
  NotificationSettingsPatch,
  TelegramPollingStatus,
} from '../types';
import { Button } from './Button';
import type { ShowToastFn } from './ToastProvider';
import styles from './NotificationSettingsSection.module.css';

export interface NotificationSettingsSectionProps {
  onNotify: ShowToastFn;
}

interface RuleDisplayMeta {
  key: string;
  label: string;
  description: string;
}

const RULE_ITEMS: RuleDisplayMeta[] = [
  {
    key: 'workflow.waiting',
    label: 'Human Review chờ duyệt',
    description: 'Báo khi Workflow tạm dừng chờ bạn duyệt hoặc sửa.',
  },
  {
    key: 'workflow.completed',
    label: 'Workflow hoàn tất',
    description: 'Báo khi toàn bộ luồng xử lý chạy thành công.',
  },
  {
    key: 'workflow.failed',
    label: 'Workflow gặp lỗi',
    description: 'Báo khi quá trình chạy Workflow bị lỗi (bỏ qua khi tự hủy).',
  },
  {
    key: 'conversation.finished',
    label: 'Hội thoại AI trả lời xong',
    description: 'Báo khi lượt chat AI ở tab Hội thoại có phản hồi mới.',
  },
  {
    key: 'workflow.block',
    label: 'Block Notify (mặc định)',
    description: 'Kênh mặc định dùng cho block Notify trên Flow Canvas.',
  },
  {
    key: 'mcp.agent',
    label: 'AI Agent (MCP)',
    description: 'Kênh mặc định khi AI Agent gọi tool gửi thông báo qua MCP.',
  },
];

const CHANNEL_COLUMNS: Array<{ id: NotificationChannel; label: string }> = [
  { id: 'in-app', label: 'In-app' },
  { id: 'os', label: 'OS' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'webhook', label: 'Webhook' },
];

export const NotificationSettingsSection: React.FC<
  NotificationSettingsSectionProps
> = ({ onNotify }) => {
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [botTokenInput, setBotTokenInput] = useState<string>('');
  const [clearBotToken, setClearBotToken] = useState<boolean>(false);
  const [chatIdInput, setChatIdInput] = useState<string>('');
  const [webhookUrlInput, setWebhookUrlInput] = useState<string>('');
  const [webhookHeadersJson, setWebhookHeadersJson] = useState<string>('');
  const [clearHeaders, setClearHeaders] = useState<boolean>(false);
  const [testingChannel, setTestingChannel] = useState<NotificationChannel | null>(
    null,
  );
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [telegramStatus, setTelegramStatus] = useState<TelegramPollingStatus | null>(
    null,
  );

  const syncFromSettings = useCallback((loaded: NotificationSettings) => {
    setSettings(loaded);
    setChatIdInput(loaded.telegram.chatId || '');
    setWebhookUrlInput(loaded.webhook.url || '');
    setBotTokenInput('');
    setClearBotToken(false);
    setWebhookHeadersJson('');
    setClearHeaders(false);
  }, []);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.getNotificationSettings) return undefined;

    void api.getNotificationSettings().then((loaded) => {
      if (loaded) syncFromSettings(loaded);
    });
    if (api.getTelegramPollingStatus) {
      void api.getTelegramPollingStatus().then((status) => {
        if (status) setTelegramStatus(status);
      });
    }

    if (!api.onDomainEvent) return undefined;
    const unsubscribe = api.onDomainEvent((event) => {
      if (event.type === 'notification.settings.changed') {
        const next = event.payload?.settings as NotificationSettings | undefined;
        if (next) {
          syncFromSettings(next);
        }
        return;
      }
      if (event.type === 'telegram.polling.status') {
        const nextStatus = event.payload?.status as TelegramPollingStatus | undefined;
        if (nextStatus) {
          setTelegramStatus(nextStatus);
        }
      }
    });
    return () => unsubscribe?.();
  }, [syncFromSettings]);

  const applyImmediatePatch = useCallback(
    async (patch: NotificationSettingsPatch) => {
      const api = window.podcastStudioApi;
      if (!api?.saveNotificationSettings) return;
      try {
        const updated = await api.saveNotificationSettings(patch);
        setSettings(updated);
      } catch (error) {
        onNotify(
          error instanceof Error
            ? error.message
            : 'Không thể cập nhật cài đặt thông báo.',
          { variant: 'error' },
        );
      }
    },
    [onNotify],
  );

  const handleMasterEnabledChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({ enabled: event.target.checked });
    },
    [applyImmediatePatch],
  );

  const handleDndChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({ doNotDisturb: event.target.checked });
    },
    [applyImmediatePatch],
  );

  const handleInAppToastChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({ inApp: { showToast: event.target.checked } });
    },
    [applyImmediatePatch],
  );

  const handleOsEnabledChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({ os: { enabled: event.target.checked } });
    },
    [applyImmediatePatch],
  );

  const handleOsSoundChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({ os: { soundEnabled: event.target.checked } });
    },
    [applyImmediatePatch],
  );

  const handleOsUnfocusedChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({
        os: { onlyWhenUnfocused: event.target.checked },
      });
    },
    [applyImmediatePatch],
  );

  const handleOsDockBadgeChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({
        os: { dockBadgeEnabled: event.target.checked },
      });
    },
    [applyImmediatePatch],
  );

  const handleTelegramEnabledChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({
        telegram: { enabled: event.target.checked },
      });
    },
    [applyImmediatePatch],
  );

  const handleTelegramInteractiveChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({
        telegram: { interactiveEnabled: event.target.checked },
      });
    },
    [applyImmediatePatch],
  );

  const handleTelegramLiveTimelineChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({
        telegram: { liveTimelineEnabled: event.target.checked },
      });
    },
    [applyImmediatePatch],
  );

  const handleWebhookEnabledChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      void applyImmediatePatch({
        webhook: { enabled: event.target.checked },
      });
    },
    [applyImmediatePatch],
  );

  const handleBotTokenChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setBotTokenInput(event.target.value);
      if (event.target.value.trim()) {
        setClearBotToken(false);
      }
    },
    [],
  );

  const handleClearBotTokenClick = useCallback(() => {
    setBotTokenInput('');
    setClearBotToken(true);
  }, []);

  const handleChatIdChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setChatIdInput(event.target.value);
    },
    [],
  );

  const handleWebhookUrlChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setWebhookUrlInput(event.target.value);
    },
    [],
  );

  const handleWebhookHeadersChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      setWebhookHeadersJson(event.target.value);
      if (event.target.value.trim()) {
        setClearHeaders(false);
      }
    },
    [],
  );

  const handleClearHeadersClick = useCallback(() => {
    setWebhookHeadersJson('');
    setClearHeaders(true);
  }, []);

  const handleRuleEnabledToggle = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const ruleKey = event.currentTarget.dataset.ruleKey;
      if (!ruleKey || !settings) return;
      const prevRule = settings.rules[ruleKey] || {
        enabled: true,
        channels: ['in-app', 'os'],
      };
      void applyImmediatePatch({
        rules: {
          [ruleKey]: {
            ...prevRule,
            enabled: event.target.checked,
          },
        },
      });
    },
    [applyImmediatePatch, settings],
  );

  const handleRuleChannelToggle = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const ruleKey = event.currentTarget.dataset.ruleKey;
      const channel = event.currentTarget.dataset.channel as
        | NotificationChannel
        | undefined;
      if (!ruleKey || !channel || !settings) return;
      const prevRule: NotificationRuleConfig = settings.rules[ruleKey] || {
        enabled: true,
        channels: ['in-app'],
      };
      const currentChannels = new Set(prevRule.channels);
      if (event.target.checked) {
        currentChannels.add(channel);
      } else {
        currentChannels.delete(channel);
      }
      void applyImmediatePatch({
        rules: {
          [ruleKey]: {
            ...prevRule,
            channels: Array.from(currentChannels),
          },
        },
      });
    },
    [applyImmediatePatch, settings],
  );

  const parseHeadersInput = useCallback((): Record<string, string> | undefined => {
    const raw = webhookHeadersJson.trim();
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Custom Headers phải là JSON Object (vd: {"Authorization":"Bearer ..."}).');
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k.trim()) out[k.trim()] = String(v ?? '');
    }
    return out;
  }, [webhookHeadersJson]);

  const handleSaveExternalSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const api = window.podcastStudioApi;
      if (!api?.saveNotificationSettings || !settings) return;

      setIsSaving(true);
      try {
        const parsedHeaders = parseHeadersInput();
        const patch: NotificationSettingsPatch = {
          telegram: {
            enabled: settings.telegram.enabled,
            interactiveEnabled: settings.telegram.interactiveEnabled,
            liveTimelineEnabled: settings.telegram.liveTimelineEnabled,
            chatId: chatIdInput.trim(),
            ...(clearBotToken
              ? { clearBotToken: true }
              : botTokenInput.trim()
                ? { botToken: botTokenInput.trim() }
                : {}),
          },
          webhook: {
            enabled: settings.webhook.enabled,
            url: webhookUrlInput.trim(),
            ...(clearHeaders
              ? { clearHeaders: true }
              : parsedHeaders
                ? { headers: parsedHeaders }
                : {}),
          },
        };

        const updated = await api.saveNotificationSettings(patch);
        syncFromSettings(updated);
        onNotify('Đã lưu cấu hình kênh thông báo ngoài.', { variant: 'success' });
      } catch (error) {
        onNotify(
          error instanceof Error
            ? error.message
            : 'Không thể lưu cấu hình kênh thông báo.',
          { variant: 'error' },
        );
      } finally {
        setIsSaving(false);
      }
    },
    [
      botTokenInput,
      chatIdInput,
      clearBotToken,
      clearHeaders,
      onNotify,
      parseHeadersInput,
      settings,
      syncFromSettings,
      webhookUrlInput,
    ],
  );

  const handleTestChannel = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      const channel = event.currentTarget.dataset.channel as
        | NotificationChannel
        | undefined;
      const api = window.podcastStudioApi;
      if (!channel || !api?.testNotificationChannel) return;

      setTestingChannel(channel);
      try {
        let overrideConfig: Record<string, unknown> | undefined;
        if (channel === 'telegram') {
          overrideConfig = {
            chatId: chatIdInput.trim(),
            ...(botTokenInput.trim() ? { botToken: botTokenInput.trim() } : {}),
          };
        } else if (channel === 'webhook') {
          const parsedHeaders = parseHeadersInput();
          overrideConfig = {
            url: webhookUrlInput.trim(),
            ...(parsedHeaders ? { headers: parsedHeaders } : {}),
          };
        }

        const res = await api.testNotificationChannel({ channel, overrideConfig });
        if (res.ok) {
          onNotify(`Gửi thử ${channel.toUpperCase()} thành công!`, {
            variant: 'success',
          });
        } else {
          onNotify(res.error || res.reason || `Gửi thử ${channel} thất bại.`, {
            variant: 'error',
          });
        }
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Lỗi khi gửi thử thông báo.',
          { variant: 'error' },
        );
      } finally {
        setTestingChannel(null);
      }
    },
    [botTokenInput, chatIdInput, onNotify, parseHeadersInput, webhookUrlInput],
  );

  if (!settings) {
    return null;
  }

  return (
    <div className="dps-surface-card" data-testid="notification-settings-card">
      <div className="dps-card-header">
        <div className="dps-card-title dps-flex-row dps-gap-2">
          <Bell size={16} strokeWidth={1.8} />
          <span>Hệ thống Thông báo (Common Notifications)</span>
        </div>
        <span
          className={`dps-badge dps-font-mono ${
            settings.doNotDisturb
              ? 'dps-badge-warning'
              : settings.enabled
                ? 'dps-badge-success'
                : 'dps-badge-neutral'
          }`}
        >
          {settings.doNotDisturb
            ? 'Do Not Disturb'
            : settings.enabled
              ? 'Đang bật'
              : 'Đang tắt'}
        </span>
      </div>

      <p className={styles.introText}>
        Quản lý tập trung thông báo In-app, OS Desktop, Telegram Bot và Webhook.
        Token và header nhạy cảm chỉ lưu cục bộ trên máy (không đồng bộ Firestore)
        {settings.secureStorageAvailable ? ' và được mã hóa bởi OS Keychain.' : '.'}
      </p>

      {/* 1. Công tắc tổng & OS Desktop */}
      <div className={styles.subSection}>
        <div className={styles.subSectionHeader}>
          <strong className={styles.subSectionTitle}>In-app &amp; OS Desktop</strong>
          <Button
            type="button"
            variant="secondary"
            data-channel="os"
            onClick={handleTestChannel}
            disabled={testingChannel === 'os'}
            icon={<Send size={12} strokeWidth={2} />}
          >
            {testingChannel === 'os' ? 'Đang gửi...' : 'Gửi thử OS'}
          </Button>
        </div>

        <div className={styles.toggleGrid}>
          <label className={styles.checkboxItem}>
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={handleMasterEnabledChange}
            />
            <span>Bật hệ thống thông báo</span>
          </label>

          <label className={styles.checkboxItem}>
            <input
              type="checkbox"
              checked={settings.doNotDisturb}
              onChange={handleDndChange}
            />
            <span className={styles.dndLabel}>
              <BellOff size={12} /> Không làm phiền (DND)
            </span>
          </label>

          <label className={styles.checkboxItem}>
            <input
              type="checkbox"
              checked={settings.inApp.showToast}
              onChange={handleInAppToastChange}
            />
            <span>Hiện Toast nổi góc màn hình</span>
          </label>

          <label className={styles.checkboxItem}>
            <input
              type="checkbox"
              checked={settings.os.enabled}
              onChange={handleOsEnabledChange}
            />
            <span>Bắn OS Desktop Notification</span>
          </label>

          <label className={styles.checkboxItem}>
            <input
              type="checkbox"
              checked={settings.os.soundEnabled}
              onChange={handleOsSoundChange}
            />
            <span>Âm thanh mặc định của OS</span>
          </label>

          <label className={styles.checkboxItem}>
            <input
              type="checkbox"
              checked={settings.os.onlyWhenUnfocused}
              onChange={handleOsUnfocusedChange}
            />
            <span>Chỉ bắn OS khi app không focus</span>
          </label>

          <label className={styles.checkboxItem}>
            <input
              type="checkbox"
              checked={settings.os.dockBadgeEnabled}
              onChange={handleOsDockBadgeChange}
            />
            <span>Hiện badge số chưa đọc (macOS Dock)</span>
          </label>
        </div>
      </div>

      {/* 2. Kênh ngoài: Telegram Bot & Webhook */}
      <form className={styles.subSection} onSubmit={handleSaveExternalSubmit}>
        <div className={styles.externalGrid}>
          <div className={styles.externalCard}>
            <div className={styles.subSectionHeader}>
              <div className={styles.telegramHeaderLeft}>
                <label className={styles.checkboxItem}>
                  <input
                    type="checkbox"
                    checked={settings.telegram.enabled}
                    onChange={handleTelegramEnabledChange}
                  />
                  <strong className={styles.subSectionTitle}>Telegram Bot</strong>
                </label>
                <span
                  className={`dps-badge dps-font-mono ${
                    telegramStatus?.state === 'listening'
                      ? 'dps-badge-success'
                      : telegramStatus?.state === 'error'
                        ? 'dps-badge-danger'
                        : 'dps-badge-neutral'
                  }`}
                  title={telegramStatus?.lastError || undefined}
                  data-testid="telegram-polling-status"
                >
                  {telegramStatus?.state === 'listening'
                    ? 'Đang lắng nghe'
                    : telegramStatus?.state === 'error'
                      ? 'Lỗi kết nối'
                      : 'Tắt'}
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                data-channel="telegram"
                onClick={handleTestChannel}
                disabled={testingChannel === 'telegram'}
                icon={<Send size={12} strokeWidth={2} />}
              >
                {testingChannel === 'telegram' ? 'Đang gửi...' : 'Gửi thử'}
              </Button>
            </div>

            <div className={styles.fieldRow}>
              <label className={styles.fieldLabel}>
                Bot Token{' '}
                {settings.telegram.hasBotToken && !clearBotToken && (
                  <span className={styles.secretSavedBadge}>
                    <ShieldCheck size={11} /> Đã lưu ({settings.telegram.botTokenMasked})
                  </span>
                )}
              </label>
              <div className={styles.inlineInputGroup}>
                <input
                  type="password"
                  className="dps-input dps-font-mono"
                  value={botTokenInput}
                  onChange={handleBotTokenChange}
                  placeholder={
                    settings.telegram.hasBotToken && !clearBotToken
                      ? 'Để trống để giữ token cũ, hoặc nhập token mới...'
                      : '123456789:ABCdef...'
                  }
                  autoComplete="off"
                />
                {settings.telegram.hasBotToken && !clearBotToken && (
                  <button
                    type="button"
                    className={styles.clearSecretBtn}
                    onClick={handleClearBotTokenClick}
                  >
                    Xóa token
                  </button>
                )}
              </div>
            </div>

            <div className={styles.fieldRow}>
              <label className={styles.fieldLabel}>Chat ID</label>
              <input
                type="text"
                className="dps-input dps-font-mono"
                value={chatIdInput}
                onChange={handleChatIdChange}
                placeholder="-1001234567890 hoặc 987654321"
              />
            </div>

            <div className={styles.interactiveToggleBox}>
              <label className={styles.checkboxItem}>
                <input
                  type="checkbox"
                  checked={settings.telegram.interactiveEnabled}
                  onChange={handleTelegramInteractiveChange}
                />
                <span>Cho phép điều khiển 2 chiều (Phê duyệt / Retry từ Telegram)</span>
              </label>
              <label className={styles.checkboxItem}>
                <input
                  type="checkbox"
                  checked={settings.telegram.liveTimelineEnabled}
                  onChange={handleTelegramLiveTimelineChange}
                />
                <span>Hiện Run Timeline trực tiếp trên Telegram (Live Card)</span>
              </label>
              <p className={styles.interactiveHint}>
                Chỉ chấp nhận lệnh bấm nút &amp; phản hồi từ đúng Chat ID ở trên. Live Card cập nhật tiến độ từng bước tại chỗ trên 1 tin nhắn.
                {telegramStatus?.state === 'error' && telegramStatus.lastError
                  ? ` ${telegramStatus.lastError}`
                  : ''}
              </p>
            </div>
          </div>

          <div className={styles.externalCard}>
            <div className={styles.subSectionHeader}>
              <label className={styles.checkboxItem}>
                <input
                  type="checkbox"
                  checked={settings.webhook.enabled}
                  onChange={handleWebhookEnabledChange}
                />
                <strong className={styles.subSectionTitle}>
                  <Webhook size={13} /> Generic HTTP Webhook
                </strong>
              </label>
              <Button
                type="button"
                variant="secondary"
                data-channel="webhook"
                onClick={handleTestChannel}
                disabled={testingChannel === 'webhook'}
                icon={<Send size={12} strokeWidth={2} />}
              >
                {testingChannel === 'webhook' ? 'Đang gửi...' : 'Gửi thử'}
              </Button>
            </div>

            <div className={styles.fieldRow}>
              <label className={styles.fieldLabel}>Endpoint URL (POST JSON)</label>
              <input
                type="url"
                className="dps-input dps-font-mono"
                value={webhookUrlInput}
                onChange={handleWebhookUrlChange}
                placeholder="https://discord.com/api/webhooks/... hoặc n8n webhook"
              />
            </div>

            <div className={styles.fieldRow}>
              <label className={styles.fieldLabel}>
                Custom Headers JSON{' '}
                {settings.webhook.hasHeaders && !clearHeaders && (
                  <span className={styles.secretSavedBadge}>
                    <ShieldCheck size={11} /> {settings.webhook.headerKeys.join(', ')}
                  </span>
                )}
              </label>
              <textarea
                rows={2}
                className={`dps-input dps-font-mono ${styles.headersTextarea}`}
                value={webhookHeadersJson}
                onChange={handleWebhookHeadersChange}
                placeholder={
                  settings.webhook.hasHeaders && !clearHeaders
                    ? 'Để trống để giữ headers đã lưu, hoặc nhập JSON mới...'
                    : '{"Authorization": "Bearer ..."}'
                }
              />
              {settings.webhook.hasHeaders && !clearHeaders && (
                <button
                  type="button"
                  className={styles.clearSecretBtn}
                  onClick={handleClearHeadersClick}
                >
                  Xóa headers
                </button>
              )}
            </div>
          </div>
        </div>

        <div className={styles.saveActionsRow}>
          <Button
            type="submit"
            variant="primary"
            disabled={isSaving}
            icon={<Save size={13} strokeWidth={2} />}
          >
            {isSaving ? 'Đang lưu...' : 'Lưu Telegram & Webhook'}
          </Button>
        </div>
      </form>

      {/* 3. Routing Matrix theo sự kiện */}
      <div className={styles.subSection}>
        <strong className={styles.subSectionTitle}>
          Quy tắc phát theo sự kiện (Routing Matrix)
        </strong>
        <div className={styles.rulesTableWrap}>
          <table className={styles.rulesTable}>
            <thead>
              <tr>
                <th>Sự kiện</th>
                <th>Bật</th>
                {CHANNEL_COLUMNS.map((col) => (
                  <th key={col.id}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {RULE_ITEMS.map((item) => {
                const rule = settings.rules[item.key] || {
                  enabled: true,
                  channels: ['in-app'],
                };
                return (
                  <tr key={item.key}>
                    <td>
                      <div className={styles.ruleLabel}>{item.label}</div>
                      <div className={styles.ruleDesc}>{item.description}</div>
                    </td>
                    <td className={styles.centerCell}>
                      <input
                        type="checkbox"
                        data-rule-key={item.key}
                        checked={rule.enabled}
                        onChange={handleRuleEnabledToggle}
                        aria-label={`Bật sự kiện ${item.label}`}
                      />
                    </td>
                    {CHANNEL_COLUMNS.map((col) => (
                      <td key={col.id} className={styles.centerCell}>
                        <input
                          type="checkbox"
                          data-rule-key={item.key}
                          data-channel={col.id}
                          checked={rule.channels.includes(col.id)}
                          onChange={handleRuleChannelToggle}
                          disabled={!rule.enabled}
                          aria-label={`${item.label} qua ${col.label}`}
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
