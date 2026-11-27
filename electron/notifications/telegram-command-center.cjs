'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { escapeTelegramHtml } = require('./channel-adapters.cjs');

const TELEGRAM_COMMANDS_MENU = Object.freeze([
  { command: 'menu', description: 'Bảng điều khiển trung tâm' },
  { command: 'status', description: 'Trạng thái App & AI Gateway' },
  { command: 'projects', description: 'Chọn hoặc tạo Project' },
  { command: 'run', description: 'Chạy Workflow từ xa' },
  { command: 'live', description: 'Đẩy Live Timeline xuống cuối chat' },
  { command: 'pending', description: 'Xem bước chờ duyệt & Flow lỗi' },
  { command: 'files', description: 'Duyệt tệp, nghe audio & gửi file' },
  { command: 'chat', description: 'Chat tab Hội thoại của Project' },
  { command: 'screen', description: 'Chụp màn hình Desktop App' },
  { command: 'voice', description: 'Đổi Speech Profile mặc định' },
  { command: 'model', description: 'Đổi AI Model Gateway' },
  { command: 'dnd', description: 'Bật/tắt Không làm phiền (/dnd on|off)' },
]);

const INLINE_FILE_MAX_CHARS = 2500;
const ITEMS_PER_PAGE = 6;
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.flac', '.aac']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

function formatBytesShort(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

function truncateLabel(text, maxLen = 34) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function parseVariableInputValue(rawText, defaultVal) {
  const trimmed = String(rawText ?? '').trim();
  if (typeof defaultVal === 'number') {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : trimmed;
  }
  if (typeof defaultVal === 'boolean') {
    const lower = trimmed.toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'có' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'không' || lower === 'no') return false;
  }
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return rawText;
    }
  }
  return rawText;
}

/**
 * Trung tâm điều khiển Telegram từ xa (Menu / lệnh / nút bấm / tệp 2 chiều / chat project).
 * Tái sử dụng trực tiếp shared `remoteMethods` (từ mcp-bridge-controller) làm Single Domain Authority.
 */
class TelegramCommandCenter {
  constructor({
    telegramAdapter,
    actionStore,
    settingsStore,
    remoteMethods = null,
    projectManager = null,
    projectFileService = null,
    workflowService = null,
    conversationService = null,
    durableExecutionStore = null,
    domainEventBus = null,
    notificationService = null,
    onResendHumanReview = null,
    onResendWorkflowFailed = null,
    onPullLiveTimelines = null,
    logger = console,
  }) {
    this.telegramAdapter = telegramAdapter;
    this.actionStore = actionStore;
    this.settingsStore = settingsStore;
    this.remoteMethods = remoteMethods;
    this.projectManager = projectManager;
    this.projectFileService = projectFileService;
    this.workflowService = workflowService;
    this.conversationService = conversationService;
    this.durableExecutionStore = durableExecutionStore;
    this.domainEventBus = domainEventBus;
    this.notificationService = notificationService;
    this.onResendHumanReview = onResendHumanReview;
    this.onResendWorkflowFailed = onResendWorkflowFailed;
    this.onPullLiveTimelines = onPullLiveTimelines;
    this.logger = logger;
    this.registeredMenuKeys = new Set();
  }

  async ensureBotCommandsRegistered(botToken) {
    if (!botToken || typeof this.telegramAdapter?.setMyCommands !== 'function') return;
    const tokenKey = botToken.slice(-8);
    if (this.registeredMenuKeys.has(tokenKey)) return;
    this.registeredMenuKeys.add(tokenKey);
    try {
      await Promise.allSettled([
        this.telegramAdapter.setMyCommands({
          botToken,
          commands: TELEGRAM_COMMANDS_MENU,
        }),
        this.telegramAdapter.setMyCommands({
          botToken,
          commands: TELEGRAM_COMMANDS_MENU,
          scope: { type: 'all_group_chats' },
        }),
      ]);
    } catch (error) {
      this.logger?.warn?.('[TelegramCommandCenter] Không thể đăng ký setMyCommands:', error);
    }
  }

  btn(chatId, text, action, payload = {}, group = 'cmd') {
    const token = this.actionStore.createUiToken({
      kind: `${group}:${action}`,
      chatId,
      payload,
    });
    return {
      text,
      callback_data: `${group}:${action}:${token.uiToken}`,
    };
  }

  resolveSelectedProjectContext(chatId) {
    const session = this.actionStore.getChatSession(chatId);
    const selectedId = session?.selectedProjectId || null;

    if (selectedId && this.projectManager) {
      try {
        return this.projectManager.resolveProjectContext(selectedId);
      } catch {
        this.actionStore.setSelectedProject(chatId, null);
      }
    }

    const active = this.projectManager?.getActiveProject?.();
    if (active) {
      return {
        projectId: active.id,
        projectDirectory: active.projectDirectory,
        projectFile: active.projectFile,
        name: active.name,
      };
    }

    const recent = this.projectManager?.getRecentProjects?.() || [];
    if (recent.length > 0 && this.projectManager) {
      try {
        return this.projectManager.resolveProjectContext(recent[0].id);
      } catch {
        return null;
      }
    }
    return null;
  }

  async sendOrEditCard({ creds, chatId, editMessageId = null, textHtml, replyMarkup = null, replyToMessageId = null }) {
    if (editMessageId) {
      const res = await this.telegramAdapter.editMessageText({
        botToken: creds.botToken,
        chatId,
        messageId: editMessageId,
        textHtml: String(textHtml).slice(0, 4096),
        ...(replyMarkup ? { replyMarkup } : { replyMarkup: { inline_keyboard: [] } }),
      });
      if (res?.ok) return res;
    }
    return this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId,
      replyToMessageId,
      textHtml: String(textHtml).slice(0, 4096),
      replyMarkup,
    });
  }

  async handleSlashCommand({ creds, message, rawText }) {
    const chatId = String(creds.chatId);
    const parts = rawText.trim().split(/\s+/);
    const cmd = parts[0].split('@')[0].toLowerCase();
    const argText = rawText.slice(parts[0].length).trim();

    if (cmd === '/menu' || cmd === '/start' || cmd === '/help') {
      this.actionStore.clearChatInputMode(chatId);
      await this.showMainMenu({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/status') {
      await this.showSystemStatus({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/screen') {
      await this.captureAndSendScreenshot({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/dnd') {
      await this.handleDndCommand({ creds, chatId, argText, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/projects') {
      await this.showProjectsMenu({ creds, chatId, page: 0, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/run') {
      await this.showRunMenu({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/live') {
      if (typeof this.onPullLiveTimelines === 'function') {
        await this.onPullLiveTimelines({
          creds,
          chatId,
          replyToMessageId: message.message_id || null,
        });
      }
      return true;
    }
    if (cmd === '/pending') {
      await this.showPendingMenu({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/files') {
      await this.showFilesMenu({ creds, chatId, relDir: '', page: 0, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/chat') {
      await this.showChatMenu({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/voice') {
      await this.showVoiceMenu({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    if (cmd === '/model') {
      await this.showModelMenu({ creds, chatId, replyToMessageId: message.message_id || null });
      return true;
    }
    return false;
  }

  async showMainMenu({ creds, chatId, editMessageId = null, replyToMessageId = null }) {
    const projectCtx = this.resolveSelectedProjectContext(chatId);
    const settings = this.settingsStore.getInternalSettings();
    const session = this.actionStore.getChatSession(chatId);
    const dndLabel = settings.doNotDisturb ? '🔕 Đang bật' : '🔔 Đang tắt';
    const aiLabel = session?.aiRouterEnabled !== false ? '🤖 AI Router: Bật' : '🤖 AI Router: Tắt';

    const lines = [
      '🎛 <b>Trung tâm điều khiển Daily Podcast Studio</b>',
      projectCtx
        ? `📁 Project hiện tại: <b>${escapeTelegramHtml(projectCtx.name || projectCtx.projectId)}</b>`
        : '📁 Project hiện tại: <i>Chưa chọn project</i>',
      `🔕 Không làm phiền: <b>${dndLabel}</b> · ${aiLabel}`,
      '',
      '<i>Chọn thao tác nhanh bên dưới hoặc nhắn câu lệnh tự nhiên trực tiếp cho trợ lý AI.</i>',
    ];

    const keyboard = {
      inline_keyboard: [
        [
          this.btn(chatId, '📊 Trạng thái', 'nav', { target: 'status' }),
          this.btn(chatId, '📸 Màn hình', 'nav', { target: 'screen' }),
        ],
        [
          this.btn(chatId, '📁 Chọn Project', 'nav', { target: 'projects', page: 0 }),
          this.btn(chatId, '▶️ Chạy Flow', 'nav', { target: 'run' }),
        ],
        [
          this.btn(chatId, '⏳ Chờ duyệt & Lỗi', 'nav', { target: 'pending' }),
          this.btn(chatId, '🗂 Tệp & Audio', 'nav', { target: 'files', relDir: '', page: 0 }),
        ],
        [
          this.btn(chatId, '💬 Tab Hội thoại', 'nav', { target: 'chat' }),
          this.btn(chatId, '🎙 Giọng / Model', 'nav', { target: 'voice_model' }),
        ],
        [
          this.btn(
            chatId,
            settings.doNotDisturb ? '🔔 Tắt DND' : '🔕 Bật DND',
            'act',
            { op: 'toggle_dnd' },
          ),
          this.btn(
            chatId,
            session?.aiRouterEnabled !== false ? '🤖 Tắt AI Router' : '🤖 Bật AI Router',
            'act',
            { op: 'toggle_ai_router' },
          ),
        ],
        [
          this.btn(chatId, '📊 Live Timeline', 'nav', { target: 'live' }),
          this.btn(chatId, '📌 Ghim Menu', 'act', { op: 'pin_menu' }),
        ],
      ],
    };

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: keyboard,
    });
  }

  async showSystemStatus({ creds, chatId, editMessageId = null, replyToMessageId = null }) {
    let sys = null;
    if (this.remoteMethods?.getSystemStatus) {
      sys = await this.remoteMethods.getSystemStatus();
    }

    let health = null;
    if (this.remoteMethods?.checkGatewayHealth) {
      try {
        health = await this.remoteMethods.checkGatewayHealth();
      } catch (error) {
        health = { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }

    const tgProject = this.resolveSelectedProjectContext(chatId);
    const settings = this.settingsStore.getInternalSettings();
    const healthLine = health?.ok
      ? `🟢 Online (${escapeTelegramHtml(String(health.baseUrl || sys?.gatewaySettings?.baseUrl || 'Gateway'))})`
      : `🔴 Lỗi / Ngoại tuyến${health?.error ? `: ${escapeTelegramHtml(String(health.error).slice(0, 100))}` : ''}`;

    const automationLine = sys?.automation?.isRunning
      ? `🟡 Đang chạy (${escapeTelegramHtml(String(sys.automation.owner?.kind || 'workflow'))})`
      : '🟢 Đang rảnh';

    const lines = [
      '📊 <b>Trạng thái hệ thống Daily Podcast Studio</b>',
      `• Phiên bản: <code>${escapeTelegramHtml(String(sys?.version || '1.3.0'))}</code> (PID <code>${escapeTelegramHtml(String(sys?.pid || process.pid))}</code>)`,
      `• Desktop Active Project: <b>${escapeTelegramHtml(sys?.activeProject?.name || 'Chưa mở')}</b>`,
      `• Telegram Project: <b>${escapeTelegramHtml(tgProject?.name || 'Chưa chọn')}</b>`,
      `• AI Gateway: ${healthLine}`,
      `• Model Text / TTS: <code>${escapeTelegramHtml(String(sys?.gatewaySettings?.defaultTextModel || '—'))}</code> / <code>${escapeTelegramHtml(String(sys?.gatewaySettings?.defaultTtsModel || '—'))}</code>`,
      `• Speech Profile: <b>${escapeTelegramHtml(String(sys?.activeProfileName || 'Mặc định'))}</b>`,
      `• Execution Guard: ${automationLine}`,
      `• Không làm phiền (DND): <b>${settings.doNotDisturb ? 'Bật' : 'Tắt'}</b>`,
    ];

    const keyboard = {
      inline_keyboard: [
        [
          this.btn(chatId, '🔄 Làm mới', 'nav', { target: 'status' }),
          this.btn(chatId, '📊 Kéo Live', 'nav', { target: 'live' }),
          this.btn(chatId, '📸 Chụp màn hình', 'nav', { target: 'screen' }),
        ],
        [this.btn(chatId, '⬅️ Menu chính', 'nav', { target: 'menu' })],
      ],
    };

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: keyboard,
    });
  }

  async captureAndSendScreenshot({ creds, chatId, replyToMessageId = null }) {
    if (!this.remoteMethods?.captureScreenshot) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: '⚠️ Chức năng chụp màn hình chưa sẵn sàng.',
      });
      return;
    }

    try {
      const shot = await this.remoteMethods.captureScreenshot();
      const buf = Buffer.from(String(shot?.data || ''), 'base64');
      await this.telegramAdapter.sendPhotoBuffer({
        botToken: creds.botToken,
        chatId,
        buffer: buf,
        fileName: `dps_screen_${Date.now()}.png`,
        caption: `📸 <b>Màn hình Daily Podcast Studio</b> (${shot.width}×${shot.height})`,
        replyToMessageId,
      });
    } catch (error) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: `⚠️ Không thể chụp màn hình Desktop: ${escapeTelegramHtml(
          error instanceof Error ? error.message : String(error),
        )}`,
      });
    }
  }

  async handleDndCommand({ creds, chatId, argText, replyToMessageId = null }) {
    const clean = String(argText || '').trim().toLowerCase();
    const prev = this.settingsStore.getInternalSettings().doNotDisturb;
    let next = !prev;
    if (clean === 'on' || clean === '1' || clean === 'bat' || clean === 'bật') next = true;
    if (clean === 'off' || clean === '0' || clean === 'tat' || clean === 'tắt') next = false;

    if (this.notificationService?.setDoNotDisturb) {
      this.notificationService.setDoNotDisturb(next, {
        origin: 'telegram',
        actorId: 'telegram-bot',
      });
    } else {
      this.settingsStore.saveSettings({ doNotDisturb: next });
    }

    await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId,
      replyToMessageId,
      textHtml: next
        ? '🔕 Đã <b>BẬT</b> chế độ Không làm phiền (DND). Các thông báo tự động sẽ tạm im lặng.'
        : '🔔 Đã <b>TẮT</b> chế độ Không làm phiền (DND). Bot sẽ nhận thông báo bình thường.',
    });
  }

  async showProjectsMenu({ creds, chatId, page = 0, editMessageId = null, replyToMessageId = null }) {
    const listRes = this.remoteMethods?.listProjects
      ? await this.remoteMethods.listProjects()
      : {
          activeProjectId: this.projectManager?.getActiveProject?.()?.id || null,
          projects: this.projectManager?.getRecentProjects?.() || [],
        };
    const projects = Array.isArray(listRes?.projects) ? listRes.projects : [];
    const session = this.actionStore.getChatSession(chatId);
    const totalPages = Math.max(1, Math.ceil(projects.length / ITEMS_PER_PAGE));
    const safePage = Math.max(0, Math.min(Number(page) || 0, totalPages - 1));
    const slice = projects.slice(safePage * ITEMS_PER_PAGE, (safePage + 1) * ITEMS_PER_PAGE);

    const lines = [
      '📁 <b>Danh sách Dự án (Projects)</b>',
      '<i>Bấm vào tên dự án để đặt làm ngữ cảnh điều khiển trên Telegram (không tự đổi màn hình Desktop).</i>',
    ];
    if (projects.length === 0) {
      lines.push('\n<i>Chưa có dự án nào gần đây.</i>');
    }

    const rows = slice.map((proj) => {
      const isTg = session?.selectedProjectId === proj.id;
      const isDesktop = listRes?.activeProjectId === proj.id;
      const badge = `${isTg ? '🎯 ' : ''}${isDesktop ? '🖥 ' : ''}`;
      return [
        this.btn(chatId, `${badge}${truncateLabel(proj.name || proj.id, 30)}`, 'act', {
          op: 'select_project',
          projectId: proj.id,
        }),
      ];
    });

    const pager = [];
    if (safePage > 0) pager.push(this.btn(chatId, '⬅️ Trước', 'nav', { target: 'projects', page: safePage - 1 }));
    if (safePage + 1 < totalPages) pager.push(this.btn(chatId, 'Sau ➡️', 'nav', { target: 'projects', page: safePage + 1 }));
    if (pager.length > 0) rows.push(pager);

    rows.push([
      this.btn(chatId, '➕ Tạo Project mới', 'act', { op: 'prompt_new_project' }),
      this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
    ]);

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: { inline_keyboard: rows },
    });
  }

  async showRunMenu({ creds, chatId, editMessageId = null, replyToMessageId = null }) {
    const projectCtx = this.resolveSelectedProjectContext(chatId);
    if (!projectCtx) {
      await this.showProjectsMenu({ creds, chatId, editMessageId, replyToMessageId });
      return;
    }

    const flows = this.remoteMethods?.listProjectFlows
      ? await this.remoteMethods.listProjectFlows({ projectId: projectCtx.projectId })
      : this.workflowService?.listProjectFlows?.(projectCtx.projectId) || [];

    const defsRes = this.remoteMethods?.listWorkflowDefinitions
      ? await this.remoteMethods.listWorkflowDefinitions()
      : this.workflowService?.listDefinitions?.() || {};
    const libraryFlows = Array.isArray(defsRes?.libraryFlows) ? defsRes.libraryFlows : [];

    const lines = [
      `▶️ <b>Chạy Workflow từ xa</b> — 📁 <b>${escapeTelegramHtml(projectCtx.name || projectCtx.projectId)}</b>`,
      'Chọn Flow của dự án để khởi chạy (hoặc nạp Flow mẫu từ Thư viện):',
    ];

    const rows = (Array.isArray(flows) ? flows : []).slice(0, 8).map((flow) => [
      this.btn(chatId, `▶️ ${truncateLabel(flow.name || flow.flowId, 32)}`, 'act', {
        op: 'run_flow_check',
        projectId: projectCtx.projectId,
        flowId: flow.flowId,
      }),
    ]);

    for (const lib of libraryFlows.slice(0, 3)) {
      rows.push([
        this.btn(chatId, `📚 Nạp mẫu: ${truncateLabel(lib.name || lib.definitionId, 26)}`, 'act', {
          op: 'apply_lib_flow',
          projectId: projectCtx.projectId,
          definitionId: lib.definitionId,
        }),
      ]);
    }

    rows.push([
      this.btn(chatId, '📁 Đổi Project', 'nav', { target: 'projects', page: 0 }),
      this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
    ]);

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: { inline_keyboard: rows },
    });
  }

  async inspectFlowAndStartOrWizard({ creds, chatId, projectId, flowId, editMessageId = null }) {
    const flow = this.remoteMethods?.getProjectFlow
      ? await this.remoteMethods.getProjectFlow({ projectId, flowId })
      : this.workflowService?.getProjectFlow?.(projectId, flowId);
    const nodes = Array.isArray(flow?.graph?.nodes) ? flow.graph.nodes : [];
    const startNode = nodes.find((n) => n?.type === 'flow.start') || null;
    const rawVars =
      startNode?.data?.variables && typeof startNode.data.variables === 'object'
        ? startNode.data.variables
        : {};
    const varEntries = Object.entries(rawVars).filter(([k]) => String(k).trim());

    if (varEntries.length === 0) {
      await this.executeStartWorkflow({ creds, chatId, projectId, flowId, inputVariables: {} });
      return;
    }

    const previewVars = varEntries
      .slice(0, 10)
      .map(([k, v]) => `• <code>${escapeTelegramHtml(k)}</code> = <code>${escapeTelegramHtml(truncateLabel(JSON.stringify(v), 50))}</code>`)
      .join('\n');

    const lines = [
      `🧩 <b>Flow "${escapeTelegramHtml(flow?.name || flowId)}" có ${varEntries.length} biến đầu vào</b>`,
      previewVars,
      '',
      'Bạn muốn chạy ngay với giá trị mặc định hay nhập lại từng biến?',
    ];

    const keyboard = {
      inline_keyboard: [
        [
          this.btn(chatId, '▶️ Chạy với mặc định', 'act', {
            op: 'run_flow_exec',
            projectId,
            flowId,
          }),
        ],
        [
          this.btn(chatId, '✏️ Nhập từng biến', 'act', {
            op: 'run_flow_wiz',
            projectId,
            flowId,
          }),
          this.btn(chatId, '⬅️ Quay lại', 'nav', { target: 'run' }),
        ],
      ],
    };

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: keyboard,
    });
  }

  async executeStartWorkflow({ creds, chatId, projectId, flowId, inputVariables = {} }) {
    try {
      if (!this.remoteMethods?.startWorkflow && !this.workflowService?.startWorkflow) {
        throw new Error('WorkflowService chưa sẵn sàng.');
      }
      const res = this.remoteMethods?.startWorkflow
        ? await this.remoteMethods.startWorkflow({
            projectId,
            flowId,
            inputVariables,
            awaitCompletion: false,
          })
        : await this.workflowService.startWorkflow(
            {
              projectContext: this.projectManager.resolveProjectContext(projectId),
              flowId,
              inputVariables,
              awaitCompletion: false,
            },
            { actor: 'telegram-bot', origin: 'telegram' },
          );

      const instId = res?.instance?.instanceId || res?.instanceId || '';
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `🚀 Đã khởi chạy Workflow${instId ? ` (<code>${escapeTelegramHtml(instId)}</code>)` : ''}. Live Run Timeline sẽ tự cập nhật bên dưới khi các bước chạy.`,
      });
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const conflictMatch = /workflow\s+"([^"]+)"/i.exec(errMsg);
      const activeInst =
        conflictMatch?.[1] ||
        this.durableExecutionStore?.getActiveWorkflowInstanceByProject?.(projectId)?.instanceId ||
        null;

      const rows = [];
      if (activeInst) {
        rows.push([
          this.btn(chatId, `⏹ Dừng Flow đang kẹt (${activeInst.slice(-8)})`, 'act', {
            op: 'force_cancel_wf',
            instanceId: activeInst,
            projectId,
            flowId,
          }),
        ]);
        rows.push([
          this.btn(chatId, '📊 Xem Live', 'nav', { target: 'live' }),
          this.btn(chatId, '⏳ Pending / Lỗi', 'nav', { target: 'pending' }),
        ]);
      } else {
        rows.push([[this.btn(chatId, '⬅️ Danh sách Flow', 'nav', { target: 'run' })]].flat());
      }

      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `⚠️ <b>Không thể khởi chạy Flow</b>\n${escapeTelegramHtml(errMsg)}${
          activeInst
            ? '\n\n<i>Nếu luồng cũ bị treo sau khi khởi động lại app, bạn có thể bấm nút bên dưới để dừng và chạy lại.</i>'
            : ''
        }`,
        replyMarkup: { inline_keyboard: rows },
      });
    }
  }

  async showPendingMenu({ creds, chatId, editMessageId = null, replyToMessageId = null }) {
    const projectCtx = this.resolveSelectedProjectContext(chatId);
    const instances =
      projectCtx && this.durableExecutionStore?.listWorkflowInstancesByProject
        ? this.durableExecutionStore.listWorkflowInstancesByProject(projectCtx.projectId, {
            limit: 12,
          })
        : [];

    const waitingItems = instances.filter((it) => it.status === 'waiting');
    const failedItems = instances.filter((it) => it.status === 'failed').slice(0, 5);
    const runningItems = instances.filter((it) => it.status === 'running');

    const lines = [
      `⏳ <b>Danh sách việc chờ & lỗi</b>${
        projectCtx ? ` — 📁 <b>${escapeTelegramHtml(projectCtx.name)}</b>` : ''
      }`,
      `• Đang chạy: <b>${runningItems.length}</b> · Chờ duyệt: <b>${waitingItems.length}</b> · Gặp lỗi gần đây: <b>${failedItems.length}</b>`,
    ];

    const rows = [];
    for (const inst of runningItems.slice(0, 5)) {
      rows.push([
        this.btn(chatId, `📊 Live (${inst.instanceId.slice(-8)})`, 'nav', { target: 'live' }),
        this.btn(chatId, `⏹ Dừng Flow (${inst.instanceId.slice(-8)})`, 'act', {
          op: 'force_cancel_wf',
          instanceId: inst.instanceId,
          projectId: inst.projectId,
        }),
      ]);
    }
    for (const inst of waitingItems) {
      rows.push([
        this.btn(chatId, `⏸ Gửi lại thẻ duyệt (${inst.instanceId.slice(-8)})`, 'act', {
          op: 'resend_wait',
          projectId: inst.projectId,
          instanceId: inst.instanceId,
        }),
      ]);
    }
    for (const inst of failedItems) {
      rows.push([
        this.btn(chatId, `❌ Gửi lại thẻ lỗi (${inst.instanceId.slice(-8)})`, 'act', {
          op: 'resend_fail',
          projectId: inst.projectId,
          instanceId: inst.instanceId,
        }),
        this.btn(chatId, '📋 Log', 'act', {
          op: 'view_logs',
          instanceId: inst.instanceId,
        }),
      ]);
    }

    if (waitingItems.length === 0 && failedItems.length === 0 && runningItems.length === 0) {
      lines.push('\n<i>Hiện không có workflow nào đang chạy, chờ duyệt hoặc gặp lỗi trong dự án này.</i>');
    }

    rows.push([
      this.btn(chatId, '🔄 Làm mới', 'nav', { target: 'pending' }),
      this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
    ]);

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: { inline_keyboard: rows },
    });
  }

  async sendWorkflowLogsToTelegram({ creds, chatId, instanceId, replyToMessageId = null }) {
    if (!instanceId || !this.remoteMethods?.getWorkflowLogs) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: '⚠️ Không truy xuất được nhật ký Workflow.',
      });
      return;
    }

    const logs = await this.remoteMethods.getWorkflowLogs({ instanceId, limit: 60 });
    const lines = [];
    lines.push(`=== WORKFLOW LOGS: ${instanceId} ===`);
    if (logs?.instance) {
      lines.push(`Status: ${logs.instance.status}`);
      if (logs.instance.error?.message) {
        lines.push(`Error: ${logs.instance.error.message}`);
      }
    }
    lines.push('');
    for (const node of logs?.nodeStates || []) {
      const errPart = node.error?.message ? ` | ERR: ${node.error.message}` : '';
      lines.push(`[${node.status}] ${node.name || node.activityId} (${node.type})${errPart}`);
    }
    for (const task of logs?.taskExecutions || []) {
      const evs = logs?.eventsByExecution?.[task.executionId] || [];
      for (const ev of evs.slice(-5)) {
        lines.push(`  • ${ev.createdAt || ''} [${ev.eventType}] ${ev.message || ''}`);
      }
    }

    const fullText = lines.join('\n');
    const tailPreview = lines.slice(-18).join('\n').slice(0, 1800);
    await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId,
      replyToMessageId,
      textHtml: `📋 <b>Nhật ký Workflow</b> <code>${escapeTelegramHtml(instanceId.slice(-12))}</code>\n\n<pre>${escapeTelegramHtml(tailPreview)}</pre>`,
    });
    if (fullText.length > 1600) {
      await this.telegramAdapter.sendDocument({
        botToken: creds.botToken,
        chatId,
        fileName: `logs_${instanceId.slice(-10)}.txt`,
        contentBuffer: Buffer.from(fullText, 'utf8'),
        caption: '📎 Toàn bộ log chi tiết đính kèm.',
      });
    }
  }

  async showFilesMenu({ creds, chatId, relDir = '', page = 0, editMessageId = null, replyToMessageId = null }) {
    const projectCtx = this.resolveSelectedProjectContext(chatId);
    if (!projectCtx || !this.projectFileService) {
      await this.showProjectsMenu({ creds, chatId, editMessageId, replyToMessageId });
      return;
    }

    const entries = this.projectFileService.listDirectory(String(relDir || ''), projectCtx) || [];
    const totalPages = Math.max(1, Math.ceil(entries.length / ITEMS_PER_PAGE));
    const safePage = Math.max(0, Math.min(Number(page) || 0, totalPages - 1));
    const slice = entries.slice(safePage * ITEMS_PER_PAGE, (safePage + 1) * ITEMS_PER_PAGE);

    const lines = [
      `🗂 <b>Tệp dự án: ${escapeTelegramHtml(projectCtx.name || projectCtx.projectId)}</b>`,
      `📍 Thư mục: <code>/${escapeTelegramHtml(relDir || '')}</code>`,
      '<i>Chạm tệp để nghe audio / xem ảnh / tải văn bản. Dùng /save &lt;đường_dẫn&gt; kèm tệp hoặc bấm nút để tải tệp từ điện thoại vào dự án.</i>',
    ];
    if (entries.length === 0) {
      lines.push('\n<i>(Thư mục trống)</i>');
    }

    const rows = slice.map((entry) => {
      if (entry.type === 'directory') {
        return [
          this.btn(chatId, `📁 ${truncateLabel(entry.name, 30)}/`, 'act', {
            op: 'browse_dir',
            projectId: projectCtx.projectId,
            relDir: entry.relativePath,
            page: 0,
          }),
        ];
      }
      const ext = String(entry.extension || '').toLowerCase();
      const icon = AUDIO_EXTS.has(ext) ? '🔊' : IMAGE_EXTS.has(ext) ? '🖼' : '📄';
      return [
        this.btn(
          chatId,
          `${icon} ${truncateLabel(entry.name, 22)} (${formatBytesShort(entry.size)})`,
          'act',
          {
            op: 'send_file',
            projectId: projectCtx.projectId,
            relativePath: entry.relativePath,
          },
        ),
      ];
    });

    const navRow = [];
    if (relDir) {
      const parentDir = relDir.includes('/') ? relDir.split('/').slice(0, -1).join('/') : '';
      navRow.push(
        this.btn(chatId, '⬆️ Lên 1 cấp', 'act', {
          op: 'browse_dir',
          projectId: projectCtx.projectId,
          relDir: parentDir,
          page: 0,
        }),
      );
    }
    if (safePage > 0) {
      navRow.push(
        this.btn(chatId, '⬅️', 'act', {
          op: 'browse_dir',
          projectId: projectCtx.projectId,
          relDir,
          page: safePage - 1,
        }),
      );
    }
    if (safePage + 1 < totalPages) {
      navRow.push(
        this.btn(chatId, '➡️', 'act', {
          op: 'browse_dir',
          projectId: projectCtx.projectId,
          relDir,
          page: safePage + 1,
        }),
      );
    }
    if (navRow.length > 0) rows.push(navRow);

    rows.push([
      this.btn(chatId, '📤 Gửi tệp vào Project', 'act', {
        op: 'prompt_upload',
        projectId: projectCtx.projectId,
        relDir,
      }),
      this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
    ]);

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: { inline_keyboard: rows },
    });
  }

  async sendProjectFileToTelegram({ creds, chatId, projectId, relativePath, replyToMessageId = null }) {
    const projectCtx = this.projectManager.resolveProjectContext(projectId);
    const info = this.projectFileService.getFileInfo(relativePath, projectCtx);
    const { resolvedPath } = this.projectFileService.resolveProjectPath(relativePath, projectCtx);
    const ext = String(info.extension || '').toLowerCase();

    if (AUDIO_EXTS.has(ext)) {
      const res = await this.telegramAdapter.sendAudio({
        botToken: creds.botToken,
        chatId,
        filePath: resolvedPath,
        title: info.name,
        caption: `🔊 <code>${escapeTelegramHtml(info.relativePath)}</code> (${formatBytesShort(info.size)})`,
      });
      if (!res?.ok) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          replyToMessageId,
          textHtml: `⚠️ ${escapeTelegramHtml(res?.error || 'Không gửi được tệp audio.')}`,
        });
      }
      return;
    }

    if (IMAGE_EXTS.has(ext)) {
      const res = await this.telegramAdapter.sendPhoto({
        botToken: creds.botToken,
        chatId,
        filePath: resolvedPath,
        caption: `🖼 <code>${escapeTelegramHtml(info.relativePath)}</code>`,
      });
      if (!res?.ok) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          replyToMessageId,
          textHtml: `⚠️ ${escapeTelegramHtml(res?.error || 'Không gửi được ảnh.')}`,
        });
      }
      return;
    }

    if (info.previewKind === 'text') {
      const readRes = this.projectFileService.readTextFile(relativePath, projectCtx);
      const text = String(readRes.content || '');
      if (text.length <= INLINE_FILE_MAX_CHARS) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          replyToMessageId,
          textHtml: `📄 <code>${escapeTelegramHtml(info.relativePath)}</code>\n\n<pre>${escapeTelegramHtml(text)}</pre>`,
        });
        return;
      }
      const docRes = await this.telegramAdapter.sendDocument({
        botToken: creds.botToken,
        chatId,
        fileName: info.name,
        contentBuffer: Buffer.from(text, 'utf8'),
        caption: `📄 <code>${escapeTelegramHtml(info.relativePath)}</code> (${text.length} ký tự)`,
      });
      if (!docRes?.ok) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          replyToMessageId,
          textHtml: `⚠️ ${escapeTelegramHtml(docRes?.error || 'Không gửi được tệp.')}`,
        });
      }
      return;
    }

    const binBuf = fs.readFileSync(resolvedPath);
    const binRes = await this.telegramAdapter.sendDocument({
      botToken: creds.botToken,
      chatId,
      fileName: info.name,
      contentBuffer: binBuf,
      mimeType: 'application/octet-stream',
      caption: `📎 <code>${escapeTelegramHtml(info.relativePath)}</code>`,
    });
    if (!binRes?.ok) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: `⚠️ ${escapeTelegramHtml(binRes?.error || 'Không gửi được tệp.')}`,
      });
    }
  }

  async showChatMenu({ creds, chatId, editMessageId = null, replyToMessageId = null }) {
    const projectCtx = this.resolveSelectedProjectContext(chatId);
    if (!projectCtx) {
      await this.showProjectsMenu({ creds, chatId, editMessageId, replyToMessageId });
      return;
    }

    const listRes = this.remoteMethods?.listConversations
      ? await this.remoteMethods.listConversations({
          projectId: projectCtx.projectId,
          includeBatch: false,
        })
      : { conversations: [] };
    const conversations = Array.isArray(listRes?.conversations) ? listRes.conversations : [];

    const lines = [
      `💬 <b>Tab Hội thoại</b> — 📁 <b>${escapeTelegramHtml(projectCtx.name || projectCtx.projectId)}</b>`,
      'Chọn cuộc hội thoại để nhắn tiếp AI ngay từ Telegram:',
    ];
    if (conversations.length === 0) {
      lines.push('\n<i>Chưa có hội thoại thủ công nào trong dự án này.</i>');
    }

    const rows = conversations.slice(0, 6).map((conv) => [
      this.btn(chatId, `${conv.isPrimary ? '⭐ ' : '💬 '}${truncateLabel(conv.title || conv.conversationUid, 28)}`, 'act', {
        op: 'pick_conv',
        projectId: projectCtx.projectId,
        conversationUid: conv.conversationUid,
      }),
    ]);

    rows.push([
      this.btn(chatId, '➕ Tạo hội thoại mới', 'act', {
        op: 'new_conv',
        projectId: projectCtx.projectId,
      }),
      this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
    ]);

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: { inline_keyboard: rows },
    });
  }

  async showVoiceMenu({ creds, chatId, editMessageId = null, replyToMessageId = null }) {
    if (!this.remoteMethods?.listSpeechProfiles) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: '⚠️ SpeechProfileService chưa sẵn sàng.',
      });
      return;
    }

    const data = await this.remoteMethods.listSpeechProfiles();
    const names = Array.isArray(data?.profileNames) ? data.profileNames : [];
    const active = data?.activeProfileName || null;

    const lines = [
      '🎙 <b>Chọn Speech Profile mặc định</b>',
      `Hiện tại: <b>${escapeTelegramHtml(active || 'Chưa chọn')}</b>`,
    ];

    const rows = names.slice(0, 8).map((name) => [
      this.btn(chatId, `${name === active ? '✅ ' : ''}${truncateLabel(name, 30)}`, 'act', {
        op: 'set_voice',
        name,
      }),
    ]);
    rows.push([
      this.btn(chatId, '🤖 Đổi Model Gateway', 'nav', { target: 'model' }),
      this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
    ]);

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: { inline_keyboard: rows },
    });
  }

  async showModelMenu({ creds, chatId, editMessageId = null, replyToMessageId = null }) {
    if (!this.remoteMethods?.listGatewayModels || !this.remoteMethods?.getGatewaySettings) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: '⚠️ WebGatewayService chưa sẵn sàng.',
      });
      return;
    }

    const settings = await this.remoteMethods.getGatewaySettings();
    let models = [];
    try {
      const res = await this.remoteMethods.listGatewayModels();
      models = Array.isArray(res?.models) ? res.models : Array.isArray(res) ? res : [];
    } catch {
      models = [];
    }

    const currentModel = settings?.defaultTextModel || '';
    const lines = [
      '🤖 <b>Chọn Model AI mặc định (Text Gateway)</b>',
      `Hiện tại: <code>${escapeTelegramHtml(currentModel || '—')}</code>`,
    ];
    if (models.length === 0) {
      lines.push('\n<i>Không lấy được danh sách model từ Gateway (kiểm tra Gateway đang bật chưa).</i>');
    }

    const rows = models.slice(0, 8).map((m) => {
      const id = typeof m === 'string' ? m : m?.id || m?.name || '';
      if (!id) return null;
      return [
        this.btn(chatId, `${id === currentModel ? '✅ ' : ''}${truncateLabel(id, 34)}`, 'act', {
          op: 'set_model',
          model: id,
        }),
      ];
    }).filter(Boolean);

    rows.push([
      this.btn(chatId, '🎙 Speech Profile', 'nav', { target: 'voice' }),
      this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
    ]);

    await this.sendOrEditCard({
      creds,
      chatId,
      editMessageId,
      replyToMessageId,
      textHtml: lines.join('\n'),
      replyMarkup: { inline_keyboard: rows },
    });
  }

  async handleUiCallback({ creds, callbackQueryId, action, uiToken, message }) {
    const tokenRecord = this.actionStore.getUiToken(uiToken);
    const chatId = String(creds.chatId);
    if (!tokenRecord || tokenRecord.chatId !== chatId) {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Nút điều khiển đã hết hạn. Gõ /menu để mở lại.',
      });
      return;
    }

    const payload = tokenRecord.payload || {};
    const editMessageId = message?.message_id || null;

    await this.telegramAdapter.answerCallbackQuery({
      botToken: creds.botToken,
      callbackQueryId,
    });

    if (action === 'nav') {
      try {
        const target = payload.target;
        if (target === 'menu') return await this.showMainMenu({ creds, chatId, editMessageId });
        if (target === 'status') return await this.showSystemStatus({ creds, chatId, editMessageId });
        if (target === 'screen') return await this.captureAndSendScreenshot({ creds, chatId });
        if (target === 'projects') return await this.showProjectsMenu({ creds, chatId, page: payload.page || 0, editMessageId });
        if (target === 'run') return await this.showRunMenu({ creds, chatId, editMessageId });
        if (target === 'live' && typeof this.onPullLiveTimelines === 'function') {
          return await this.onPullLiveTimelines({ creds, chatId });
        }
        if (target === 'pending') return await this.showPendingMenu({ creds, chatId, editMessageId });
        if (target === 'files') return await this.showFilesMenu({ creds, chatId, relDir: payload.relDir || '', page: payload.page || 0, editMessageId });
        if (target === 'chat') return await this.showChatMenu({ creds, chatId, editMessageId });
        if (target === 'voice' || target === 'voice_model') return await this.showVoiceMenu({ creds, chatId, editMessageId });
        if (target === 'model') return await this.showModelMenu({ creds, chatId, editMessageId });
      } catch (error) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `⚠️ Thao tác thất bại: ${escapeTelegramHtml(
            error instanceof Error ? error.message : String(error),
          )}`,
        });
      }
      return;
    }

    if (action !== 'act') return;
    const op = payload.op;

    try {
      if (op === 'toggle_dnd') {
        const cur = this.settingsStore.getInternalSettings().doNotDisturb;
        if (this.notificationService?.setDoNotDisturb) {
          this.notificationService.setDoNotDisturb(!cur, { origin: 'telegram', actorId: 'telegram-bot' });
        } else {
          this.settingsStore.saveSettings({ doNotDisturb: !cur });
        }
        return await this.showMainMenu({ creds, chatId, editMessageId });
      }

      if (op === 'toggle_ai_router') {
        const session = this.actionStore.getChatSession(chatId);
        this.actionStore.setAiRouterEnabled(chatId, !(session?.aiRouterEnabled !== false));
        return await this.showMainMenu({ creds, chatId, editMessageId });
      }

      if (op === 'pin_menu') {
        if (!editMessageId || typeof this.telegramAdapter?.pinChatMessage !== 'function') {
          return;
        }
        const pinRes = await this.telegramAdapter.pinChatMessage({
          botToken: creds.botToken,
          chatId,
          messageId: editMessageId,
          disableNotification: true,
        });
        if (pinRes?.ok) {
          await this.telegramAdapter.sendMessage({
            botToken: creds.botToken,
            chatId,
            replyToMessageId: editMessageId,
            textHtml: '📌 Đã ghim <b>Menu điều khiển</b> lên đầu khung chat (hoặc đầu Topic) để bấm nhanh.',
          });
        } else {
          await this.telegramAdapter.sendMessage({
            botToken: creds.botToken,
            chatId,
            replyToMessageId: editMessageId,
            textHtml: `⚠️ Không thể ghim Menu: ${escapeTelegramHtml(
              pinRes?.error || 'Hãy cấp quyền "Pin Messages" cho Bot nếu đang ở trong Group.',
            )}`,
          });
        }
        return;
      }

      if (op === 'select_project') {
        this.actionStore.setSelectedProject(chatId, payload.projectId);
        const ctx = this.resolveSelectedProjectContext(chatId);
        await this.sendOrEditCard({
          creds,
          chatId,
          editMessageId,
          textHtml: `🎯 Đã chọn Project <b>${escapeTelegramHtml(ctx?.name || payload.projectId)}</b> làm ngữ cảnh trên Telegram (Desktop UI không bị thay đổi).`,
          replyMarkup: {
            inline_keyboard: [
              [
                this.btn(chatId, '▶️ Chạy Flow ngay', 'nav', { target: 'run' }),
                this.btn(chatId, '🗂 Xem tệp', 'nav', { target: 'files', relDir: '', page: 0 }),
              ],
              [
                this.btn(chatId, '📌 Mở lên Desktop UI', 'act', {
                  op: 'open_desktop',
                  projectId: payload.projectId,
                }),
                this.btn(chatId, '⬅️ Menu', 'nav', { target: 'menu' }),
              ],
            ],
          },
        });
        return;
      }

      if (op === 'open_desktop') {
        if (this.remoteMethods?.openProject) {
          await this.remoteMethods.openProject({
            projectId: payload.projectId,
            activateInUI: true,
          });
        }
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: '🖥 Đã chuyển Active Project trên màn hình Desktop UI.',
        });
        return;
      }

      if (op === 'prompt_new_project') {
        this.actionStore.setChatInputMode(chatId, 'wizard_new_project', {});
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: '➕ <b>Tạo Project mới</b>\nHãy nhắn <b>tên dự án mới</b> (hoặc gõ <code>/cancel</code> để hủy):',
          replyMarkup: { force_reply: true, selective: true },
        });
        return;
      }

      if (op === 'run_flow_check') {
        return await this.inspectFlowAndStartOrWizard({
          creds,
          chatId,
          projectId: payload.projectId,
          flowId: payload.flowId,
          editMessageId,
        });
      }

      if (op === 'run_flow_exec') {
        return await this.executeStartWorkflow({
          creds,
          chatId,
          projectId: payload.projectId,
          flowId: payload.flowId,
          inputVariables: {},
        });
      }

      if (op === 'force_cancel_wf') {
        const targetId = payload.instanceId;
        if (this.remoteMethods?.cancelWorkflow) {
          await this.remoteMethods.cancelWorkflow({ instanceId: targetId });
        } else if (this.workflowService?.cancelWorkflow) {
          await this.workflowService.cancelWorkflow(targetId);
        }
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `⏹ Đã dừng workflow <code>${escapeTelegramHtml(targetId)}</code>. Bạn có thể chạy lại ngay bây giờ.`,
          replyMarkup: {
            inline_keyboard: [
              [
                ...(payload.flowId && payload.projectId
                  ? [
                      this.btn(chatId, '▶️ Chạy lại Flow này', 'act', {
                        op: 'run_flow_check',
                        projectId: payload.projectId,
                        flowId: payload.flowId,
                      }),
                    ]
                  : []),
                this.btn(chatId, '📋 Danh sách Flow', 'nav', { target: 'run' }),
              ],
            ],
          },
        });
        return;
      }

      if (op === 'run_flow_wiz') {
        const flow = this.remoteMethods?.getProjectFlow
          ? await this.remoteMethods.getProjectFlow({ projectId: payload.projectId, flowId: payload.flowId })
          : this.workflowService.getProjectFlow(payload.projectId, payload.flowId);
        const startNode = (flow?.graph?.nodes || []).find((n) => n?.type === 'flow.start');
        const entries = Object.entries(startNode?.data?.variables || {}).filter(([k]) => String(k).trim());
        if (entries.length === 0) {
          return await this.executeStartWorkflow({ creds, chatId, projectId: payload.projectId, flowId: payload.flowId });
        }
        const [firstKey, firstVal] = entries[0];
        this.actionStore.setChatInputMode(chatId, 'wizard_var', {
          projectId: payload.projectId,
          flowId: payload.flowId,
          keys: entries.map(([k]) => k),
          defaults: startNode.data.variables,
          collected: {},
          stepIndex: 0,
        });
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `✏️ Nhập giá trị cho biến <code>${escapeTelegramHtml(firstKey)}</code> (mặc định: <code>${escapeTelegramHtml(JSON.stringify(firstVal))}</code>)\n<i>Gõ <code>.</code> để giữ nguyên giá trị mặc định, hoặc <code>/cancel</code> để hủy.</i>`,
          replyMarkup: { force_reply: true, selective: true },
        });
        return;
      }

      if (op === 'apply_lib_flow') {
        const applied = await this.remoteMethods.applyLibraryFlowToProject({
          projectId: payload.projectId,
          definitionId: payload.definitionId,
        });
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `📚 Đã nạp Flow mẫu <b>${escapeTelegramHtml(applied?.name || payload.definitionId)}</b> vào dự án.`,
        });
        return await this.showRunMenu({ creds, chatId });
      }

      if (op === 'view_logs') {
        return await this.sendWorkflowLogsToTelegram({ creds, chatId, instanceId: payload.instanceId });
      }

      if (op === 'resend_wait' && typeof this.onResendHumanReview === 'function') {
        await this.onResendHumanReview({ projectId: payload.projectId, instanceId: payload.instanceId });
        return;
      }

      if (op === 'resend_fail' && typeof this.onResendWorkflowFailed === 'function') {
        await this.onResendWorkflowFailed({ projectId: payload.projectId, instanceId: payload.instanceId });
        return;
      }

      if (op === 'browse_dir') {
        return await this.showFilesMenu({
          creds,
          chatId,
          relDir: payload.relDir || '',
          page: payload.page || 0,
          editMessageId,
        });
      }

      if (op === 'send_file') {
        return await this.sendProjectFileToTelegram({
          creds,
          chatId,
          projectId: payload.projectId,
          relativePath: payload.relativePath,
        });
      }

      if (op === 'prompt_upload') {
        this.actionStore.setChatInputMode(chatId, 'wizard_save_file', {
          projectId: payload.projectId,
          relDir: payload.relDir || '',
        });
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `📤 <b>Tải tệp hoặc văn bản vào Project</b> (thư mục gợi ý: <code>/${escapeTelegramHtml(payload.relDir || 'script')}</code>)\n• Gửi tệp/ảnh kèm caption là tên tệp (vd: <code>source.txt</code>)\n• Hoặc gửi nội dung chữ để lưu thành <code>script/telegram_note.txt</code>\nGõ <code>/cancel</code> để thoát.`,
        });
        return;
      }

      if (op === 'pick_conv') {
        this.actionStore.setChatInputMode(chatId, 'project_chat', {
          projectId: payload.projectId,
          conversationUid: payload.conversationUid,
        });
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: '💬 Đã vào chế độ <b>Chat Hội thoại Project</b>.\nNhắn nội dung bất kỳ để trao đổi với AI; gõ <code>/done</code> để thoát.',
          replyMarkup: {
            inline_keyboard: [[this.btn(chatId, '↩️ Thoát chat', 'act', { op: 'exit_mode' })]],
          },
        });
        return;
      }

      if (op === 'new_conv') {
        const created = await this.remoteMethods.createConversation({
          projectId: payload.projectId,
          title: `Telegram Chat ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
          setPrimary: false,
        });
        const uid = created?.conversation?.conversationUid || created?.conversationUid;
        this.actionStore.setChatInputMode(chatId, 'project_chat', {
          projectId: payload.projectId,
          conversationUid: uid,
        });
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: '💬 Đã tạo hội thoại mới và bật chế độ chat AI. Nhắn yêu cầu của bạn hoặc gõ <code>/done</code> để thoát.',
          replyMarkup: {
            inline_keyboard: [[this.btn(chatId, '↩️ Thoát chat', 'act', { op: 'exit_mode' })]],
          },
        });
        return;
      }

      if (op === 'recover_conv') {
        await this.remoteMethods.recoverConversationContext({
          projectId: payload.projectId,
          conversationUid: payload.conversationUid,
          sourceType: 'manual-chat',
        });
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: '🔄 Đã khôi phục ngữ cảnh hội thoại! Bạn có thể nhắn tiếp.',
        });
        return;
      }

      if (op === 'set_voice') {
        await this.remoteMethods.setActiveSpeechProfile({ name: payload.name });
        return await this.showVoiceMenu({ creds, chatId, editMessageId });
      }

      if (op === 'set_model') {
        await this.remoteMethods.saveGatewaySettings({ defaultTextModel: payload.model });
        return await this.showModelMenu({ creds, chatId, editMessageId });
      }

      if (op === 'exit_mode') {
        this.actionStore.clearChatInputMode(chatId);
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: '↩️ Đã thoát chế độ nhập liệu. Gõ /menu hoặc nhắn bình thường.',
        });
      }
    } catch (error) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `⚠️ Thao tác thất bại: ${escapeTelegramHtml(
          error instanceof Error ? error.message : String(error),
        )}`,
      });
    }
  }

  async handleSessionInputMessage({ creds, message, rawText }) {
    const chatId = String(creds.chatId);
    const session = this.actionStore.getChatSession(chatId);
    const captionText = String(message?.caption || '').trim();
    const hasUploadMedia = Boolean(
      message?.document ||
        (Array.isArray(message?.photo) && message.photo.length > 0) ||
        message?.audio ||
        message?.voice,
    );

    // Cho phép lệnh nhanh `/save <relativePath>` kèm file hoặc reply bất cứ lúc nào.
    if (captionText.toLowerCase().startsWith('/save') || rawText.toLowerCase().startsWith('/save ')) {
      await this.handleDirectSaveCommand({ creds, chatId, message, rawText, captionText });
      return true;
    }

    if (!session || session.inputMode === 'idle') {
      return false;
    }

    const lower = rawText.toLowerCase();
    if (lower === '/cancel' || lower === '/done') {
      this.actionStore.clearChatInputMode(chatId);
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId: message.message_id || null,
        textHtml: '↩️ Đã thoát chế độ hiện tại.',
      });
      return true;
    }

    const mode = session.inputMode;
    const ctx = session.modeContext || {};

    if (mode === 'wizard_new_project') {
      const name = rawText.trim();
      if (!name) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: '⚠️ Tên dự án không được trống. Vui lòng nhập lại hoặc gõ <code>/cancel</code>.',
        });
        return true;
      }
      try {
        const created = await this.remoteMethods.createProject({ name, activateInUI: false });
        this.actionStore.setSelectedProject(chatId, created.id);
        this.actionStore.clearChatInputMode(chatId);
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `✅ Đã tạo và chọn Project mới: <b>${escapeTelegramHtml(created.name)}</b>`,
          replyMarkup: {
            inline_keyboard: [[this.btn(chatId, '▶️ Chạy Flow trong Project này', 'nav', { target: 'run' })]],
          },
        });
      } catch (error) {
        this.actionStore.clearChatInputMode(chatId);
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `⚠️ Không thể tạo Project: ${escapeTelegramHtml(error instanceof Error ? error.message : String(error))}`,
        });
      }
      return true;
    }

    if (mode === 'wizard_var') {
      const keys = Array.isArray(ctx.keys) ? ctx.keys : [];
      const idx = Number(ctx.stepIndex || 0);
      const curKey = keys[idx];
      const defaults = ctx.defaults || {};
      const collected = { ...(ctx.collected || {}) };
      if (curKey) {
        collected[curKey] = rawText === '.' ? defaults[curKey] : parseVariableInputValue(rawText, defaults[curKey]);
      }

      const nextIdx = idx + 1;
      if (nextIdx < keys.length) {
        const nextKey = keys[nextIdx];
        this.actionStore.setChatInputMode(chatId, 'wizard_var', {
          ...ctx,
          collected,
          stepIndex: nextIdx,
        });
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `✏️ Biến tiếp theo <code>${escapeTelegramHtml(nextKey)}</code> (mặc định: <code>${escapeTelegramHtml(JSON.stringify(defaults[nextKey]))}</code>)\n<i>Gõ <code>.</code> để giữ nguyên mặc định.</i>`,
          replyMarkup: { force_reply: true, selective: true },
        });
        return true;
      }

      this.actionStore.clearChatInputMode(chatId);
      try {
        await this.executeStartWorkflow({
          creds,
          chatId,
          projectId: ctx.projectId,
          flowId: ctx.flowId,
          inputVariables: collected,
        });
      } catch (error) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `⚠️ Không thể chạy Flow: ${escapeTelegramHtml(error instanceof Error ? error.message : String(error))}`,
        });
      }
      return true;
    }

    if (mode === 'wizard_save_file') {
      if (hasUploadMedia) {
        await this.saveTelegramMediaToProject({
          creds,
          chatId,
          message,
          projectId: ctx.projectId,
          relDir: ctx.relDir || '',
          customName: captionText,
        });
        this.actionStore.clearChatInputMode(chatId);
        return true;
      }
      if (rawText) {
        const projectCtx = this.projectManager.resolveProjectContext(ctx.projectId);
        const targetRel = ctx.relDir ? `${ctx.relDir}/telegram_note_${Date.now()}.txt` : `script/telegram_note_${Date.now()}.txt`;
        const saved = this.projectFileService.writeOrCreateTextFile(targetRel, rawText, {
          overwrite: true,
          projectContext: projectCtx,
        });
        this.domainEventBus?.emit?.({
          type: 'project.files.changed',
          projectId: projectCtx.projectId,
          origin: 'telegram',
          actorId: 'telegram-bot',
          payload: { relativePath: saved.relativePath },
        });
        this.actionStore.clearChatInputMode(chatId);
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: `✅ Đã lưu văn bản vào <code>${escapeTelegramHtml(saved.relativePath)}</code>`,
        });
        return true;
      }
      return true;
    }

    if (mode === 'project_chat') {
      if (!rawText) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          textHtml: 'ℹ️ Vui lòng nhập tin nhắn văn bản hoặc gõ <code>/done</code> để thoát chat.',
        });
        return true;
      }
      await this.executeProjectChatTurn({
        creds,
        chatId,
        projectId: ctx.projectId,
        conversationUid: ctx.conversationUid,
        prompt: rawText,
        replyToMessageId: message.message_id || null,
      });
      return true;
    }

    return false;
  }

  async handleDirectSaveCommand({ creds, chatId, message, rawText, captionText }) {
    const projectCtx = this.resolveSelectedProjectContext(chatId);
    if (!projectCtx || !this.projectFileService) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: '⚠️ Hãy chọn Project trước bằng /projects để lưu tệp.',
      });
      return;
    }

    const arg = (captionText || rawText).replace(/^\/save\s*/i, '').trim();
    const hasUploadMedia = Boolean(
      message?.document ||
        (Array.isArray(message?.photo) && message.photo.length > 0) ||
        message?.audio ||
        message?.voice,
    );

    if (hasUploadMedia) {
      await this.saveTelegramMediaToProject({
        creds,
        chatId,
        message,
        projectId: projectCtx.projectId,
        relDir: '',
        customName: arg,
      });
      return;
    }

    const spaceIdx = arg.indexOf(' ');
    const targetPath = spaceIdx > 0 ? arg.slice(0, spaceIdx).trim() : 'script/telegram_note.txt';
    const content = spaceIdx > 0 ? arg.slice(spaceIdx + 1) : (message?.reply_to_message?.text || arg);
    if (!content) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: 'ℹ️ Cách dùng: gửi tệp/ảnh kèm caption <code>/save script/ten_file.txt</code> hoặc <code>/save script/ten.txt nội dung</code>.',
      });
      return;
    }

    try {
      const saved = this.projectFileService.writeOrCreateTextFile(targetPath, content, {
        overwrite: true,
        projectContext: projectCtx,
      });
      this.domainEventBus?.emit?.({
        type: 'project.files.changed',
        projectId: projectCtx.projectId,
        origin: 'telegram',
        actorId: 'telegram-bot',
        payload: { relativePath: saved.relativePath },
      });
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `✅ Đã lưu vào <code>${escapeTelegramHtml(saved.relativePath)}</code>`,
      });
    } catch (error) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `⚠️ Không thể lưu tệp: ${escapeTelegramHtml(error instanceof Error ? error.message : String(error))}`,
      });
    }
  }

  async saveTelegramMediaToProject({ creds, chatId, message, projectId, relDir = '', customName = '' }) {
    const projectCtx = this.projectManager.resolveProjectContext(projectId);
    let fileId = null;
    let defaultName = `upload_${Date.now()}`;

    if (message?.document?.file_id) {
      fileId = message.document.file_id;
      defaultName = message.document.file_name || defaultName;
    } else if (Array.isArray(message?.photo) && message.photo.length > 0) {
      const best = message.photo[message.photo.length - 1];
      fileId = best.file_id;
      defaultName = `photo_${Date.now()}.jpg`;
    } else if (message?.audio?.file_id) {
      fileId = message.audio.file_id;
      defaultName = message.audio.file_name || `audio_${Date.now()}.mp3`;
    } else if (message?.voice?.file_id) {
      fileId = message.voice.file_id;
      defaultName = `voice_${Date.now()}.ogg`;
    }

    if (!fileId) return;
    const dl = await this.telegramAdapter.downloadTelegramFile({
      botToken: creds.botToken,
      fileId,
    });
    if (!dl?.ok) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `⚠️ ${escapeTelegramHtml(dl?.error || 'Tải tệp từ Telegram thất bại.')}`,
      });
      return;
    }

    const chosenName = customName && !customName.startsWith('/') ? customName : defaultName;
    const targetRel = chosenName.includes('/')
      ? chosenName
      : relDir
        ? `${relDir}/${chosenName}`
        : IMAGE_EXTS.has(path.extname(chosenName).toLowerCase())
          ? `images/${chosenName}`
          : AUDIO_EXTS.has(path.extname(chosenName).toLowerCase())
            ? `audio/${chosenName}`
            : `script/${chosenName}`;

    try {
      const { resolvedPath, relativePath: safeRel } = this.projectFileService.resolveProjectPath(
        targetRel,
        projectCtx,
      );
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
      fs.writeFileSync(resolvedPath, dl.buffer);
      this.domainEventBus?.emit?.({
        type: 'project.files.changed',
        projectId: projectCtx.projectId,
        origin: 'telegram',
        actorId: 'telegram-bot',
        payload: { relativePath: safeRel },
      });
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `✅ Đã lưu tệp vào dự án: <code>${escapeTelegramHtml(safeRel)}</code> (${formatBytesShort(dl.fileSize)})`,
      });
    } catch (error) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        textHtml: `⚠️ Đường dẫn không hợp lệ hoặc ghi thất bại: ${escapeTelegramHtml(error instanceof Error ? error.message : String(error))}`,
      });
    }
  }

  async executeProjectChatTurn({ creds, chatId, projectId, conversationUid, prompt, replyToMessageId }) {
    try {
      await this.telegramAdapter.sendChatAction?.({ botToken: creds.botToken, chatId, action: 'typing' });
      const res = await this.remoteMethods.sendConversationMessage({
        projectId,
        conversationUid,
        prompt,
        sourceType: 'manual-chat',
      });
      const text = String(res?.assistantMessage?.content || '').trim() || '(Phản hồi rỗng)';
      if (text.length <= INLINE_FILE_MAX_CHARS) {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          replyToMessageId,
          textHtml: `🤖 <b>AI trả lời</b>\n\n<pre>${escapeTelegramHtml(text)}</pre>`,
        });
      } else {
        await this.telegramAdapter.sendDocument({
          botToken: creds.botToken,
          chatId,
          fileName: `chat_${Date.now()}.txt`,
          contentBuffer: Buffer.from(text, 'utf8'),
          caption: '📄 Phản hồi AI đầy đủ đính kèm.',
        });
      }
    } catch (error) {
      if (error?.code === 'CONVERSATION_EXPIRED') {
        await this.telegramAdapter.sendMessage({
          botToken: creds.botToken,
          chatId,
          replyToMessageId,
          textHtml: '⚠️ Hội thoại đã hết hạn ngữ cảnh trên Gateway. Bạn có thể bấm khôi phục bên dưới:',
          replyMarkup: {
            inline_keyboard: [
              [
                this.btn(chatId, '🔄 Khôi phục hội thoại', 'act', {
                  op: 'recover_conv',
                  projectId,
                  conversationUid,
                }),
                this.btn(chatId, '↩️ Thoát chat', 'act', { op: 'exit_mode' }),
              ],
            ],
          },
        });
        return;
      }
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId,
        textHtml: `⚠️ Lỗi gửi tin nhắn AI: ${escapeTelegramHtml(error instanceof Error ? error.message : String(error))}`,
      });
    }
  }
}

module.exports = {
  TelegramCommandCenter,
  TELEGRAM_COMMANDS_MENU,
};
