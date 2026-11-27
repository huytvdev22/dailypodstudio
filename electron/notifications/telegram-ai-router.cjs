'use strict';

const { escapeTelegramHtml } = require('./channel-adapters.cjs');

const READ_METHODS = new Set([
  'getSystemStatus',
  'checkGatewayHealth',
  'listGatewayModels',
  'listSpeechProfiles',
  'listProjects',
  'getActiveProject',
  'getProject',
  'listProjectFiles',
  'readProjectFile',
  'listScenarios',
  'listWorkflowDefinitions',
  'listProjectFlows',
  'getProjectFlow',
  'getWorkflowState',
  'getLatestProjectWorkflowState',
  'getWorkflowLogs',
  'listConversations',
  'getConversation',
  'captureScreenshot',
]);

const WRITE_METHODS = new Set([
  'createProject',
  'openProject',
  'writeProjectFile',
  'setActiveSpeechProfile',
  'saveGatewaySettings',
  'applyLibraryFlowToProject',
  'startWorkflow',
  'cancelWorkflow',
  'retryIteration',
  'retryNode',
  'createConversation',
  'sendConversationMessage',
  'recoverConversationContext',
]);

const DESTRUCTIVE_METHODS = new Set([
  'deleteProjectFlow',
  'deleteConversation',
]);

const ALLOWED_METHODS = new Set([...READ_METHODS, ...WRITE_METHODS, ...DESTRUCTIVE_METHODS]);

const TOOL_CATALOG_PROMPT = `
Bạn là bộ điều phối lệnh từ xa của Daily Podcast Studio (MCP Router cho Telegram).
Hãy đọc yêu cầu của người dùng và trả về DUY NHẤT một JSON object hợp lệ (không bọc markdown nếu không cần, đúng cấu trúc):
{
  "replyText": "Câu giải thích ngắn tiếng Việt cho người dùng",
  "calls": [
    {
      "method": "tên_method_trong_danh_sách",
      "params": { ... },
      "summary": "Mô tả ngắn thao tác sẽ chạy"
    }
  ]
}
Quy tắc:
- Tối đa 3 calls mỗi lượt. Nếu chỉ là câu hỏi trò chuyện thông thường không cần gọi tool, đặt "calls": [] và trả lời trong "replyText".
- Chỉ chọn method nằm trong danh sách sau:
  • READ: getSystemStatus(), checkGatewayHealth(), listGatewayModels(), listSpeechProfiles(), listProjects(), getActiveProject(), listProjectFiles({projectId?, relativePath?}), readProjectFile({projectId?, relativePath}), listScenarios(), listWorkflowDefinitions(), listProjectFlows({projectId?}), getLatestProjectWorkflowState({projectId?, flowId?}), getWorkflowState({instanceId}), getWorkflowLogs({instanceId}), listConversations({projectId?}), getConversation({projectId?, conversationUid?}), captureScreenshot()
  • WRITE (cần xác nhận): createProject({name}), openProject({projectId, activateInUI: true}), writeProjectFile({projectId?, relativePath, content}), setActiveSpeechProfile({name}), saveGatewaySettings({defaultTextModel?, defaultTtsModel?}), applyLibraryFlowToProject({projectId?, definitionId}), startWorkflow({projectId?, flowId?, inputVariables?}), cancelWorkflow({instanceId}), retryIteration({instanceId, forEachNodeId, itemIndex}), retryNode({instanceId, nodeId}), createConversation({projectId?, title?}), sendConversationMessage({projectId?, conversationUid?, prompt}), recoverConversationContext({projectId?, conversationUid})
  • DESTRUCTIVE (cần cảnh báo): deleteProjectFlow({projectId?, flowId}), deleteConversation({projectId?, conversationUid})
`.trim();

function extractJsonObject(rawText) {
  const clean = String(rawText || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(clean);
  const candidate = fenced ? fenced[1].trim() : clean;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('AI không trả về JSON điều phối hợp lệ.');
  }
}

function classifyMethodRisk(method) {
  if (DESTRUCTIVE_METHODS.has(method)) return 'destructive';
  if (WRITE_METHODS.has(method)) return 'write';
  if (READ_METHODS.has(method)) return 'read';
  return 'unknown';
}

function summarizeMethodResult(method, res) {
  if (res === null || res === undefined) return 'Hoàn tất.';
  if (method === 'captureScreenshot') {
    return `Đã chụp màn hình (${res.width || 0}×${res.height || 0})`;
  }
  if (method === 'listProjects' && Array.isArray(res.projects)) {
    const list = res.projects.slice(0, 8).map((p) => `• ${p.name} (${p.id})`).join('\n');
    return `Tìm thấy ${res.projects.length} dự án:\n${list || '(Trống)'}`;
  }
  if (method === 'listProjectFlows' && Array.isArray(res)) {
    return `Có ${res.length} Flow:\n${res.slice(0, 8).map((f) => `• ${f.name} (${f.flowId})`).join('\n')}`;
  }
  if (method === 'listProjectFiles' && Array.isArray(res)) {
    return `Có ${res.length} mục:\n${res.slice(0, 12).map((e) => `• ${e.type === 'directory' ? '📁' : '📄'} ${e.relativePath}`).join('\n')}`;
  }
  if (method === 'readProjectFile' && typeof res.content === 'string') {
    const snippet = res.content.slice(0, 900);
    return `📄 ${res.relativePath} (${res.content.length} ký tự):\n${snippet}${res.content.length > 900 ? '\n...' : ''}`;
  }
  const str = JSON.stringify(res, null, 2);
  return str.length > 1200 ? `${str.slice(0, 1197)}...` : str;
}

/**
 * Bộ định tuyến câu lệnh tự nhiên trên Telegram ("Telegram = MCP Copilot").
 * Dùng AI Gateway ánh xạ câu nói tiếng Việt sang MCP methods, tự chạy lệnh đọc
 * và luôn dựng thẻ xác nhận Inline Button cho lệnh ghi/chạy/xóa.
 */
class TelegramAiRouter {
  constructor({
    telegramAdapter,
    actionStore,
    remoteMethods = null,
    webGatewayService = null,
    commandCenter = null,
    gatewayRunner = null,
    logger = console,
  }) {
    this.telegramAdapter = telegramAdapter;
    this.actionStore = actionStore;
    this.remoteMethods = remoteMethods;
    this.webGatewayService = webGatewayService;
    this.commandCenter = commandCenter;
    this.gatewayRunner = gatewayRunner;
    this.logger = logger;
  }

  async runAiParse({ promptText, contextObj }) {
    const fullPrompt = `${TOOL_CATALOG_PROMPT}\n\nNgữ cảnh hiện tại:\n${JSON.stringify(contextObj, null, 2)}\n\nYêu cầu của người dùng: ${promptText}`;
    if (typeof this.gatewayRunner === 'function') {
      const text = await this.gatewayRunner({ prompt: fullPrompt, contextObj, userPrompt: promptText });
      return extractJsonObject(text);
    }
    if (!this.webGatewayService?.runV2Response) {
      throw new Error('WebGatewayService chưa sẵn sàng để phân tích lệnh AI.');
    }
    const res = await this.webGatewayService.runV2Response({
      prompt: fullPrompt,
      timeoutMs: 30000,
      maxRetries: 1,
    });
    return extractJsonObject(res?.outputText || '');
  }

  async handleNaturalLanguageRequest({ creds, message, userText }) {
    const chatId = String(creds.chatId);
    const projectCtx = this.commandCenter?.resolveSelectedProjectContext?.(chatId) || null;
    let projectsSummary = [];
    try {
      const list = await this.remoteMethods?.listProjects?.();
      projectsSummary = (list?.projects || []).slice(0, 8).map((p) => ({ id: p.id, name: p.name }));
    } catch {
      projectsSummary = [];
    }

    await this.telegramAdapter.sendChatAction?.({ botToken: creds.botToken, chatId, action: 'typing' });

    let plan;
    try {
      plan = await this.runAiParse({
        promptText: userText,
        contextObj: {
          selectedProject: projectCtx
            ? { projectId: projectCtx.projectId, name: projectCtx.name }
            : null,
          recentProjects: projectsSummary,
        },
      });
    } catch (error) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId: message.message_id || null,
        textHtml: `⚠️ Không thể phân tích yêu cầu qua AI Gateway (${escapeTelegramHtml(
          error instanceof Error ? error.message : String(error),
        )}).\nBạn vẫn có thể điều khiển tức thì qua /menu.`,
      });
      return;
    }

    const calls = (Array.isArray(plan?.calls) ? plan.calls : [])
      .slice(0, 3)
      .filter((c) => c && ALLOWED_METHODS.has(String(c.method || '')))
      .map((c) => {
        const method = String(c.method);
        const params = c.params && typeof c.params === 'object' ? { ...c.params } : {};
        if (!params.projectId && projectCtx?.projectId && method !== 'createProject' && method !== 'listProjects') {
          params.projectId = projectCtx.projectId;
        }
        return {
          method,
          params,
          summary: String(c.summary || method),
          risk: classifyMethodRisk(method),
        };
      });

    if (calls.length === 0) {
      await this.telegramAdapter.sendMessage({
        botToken: creds.botToken,
        chatId,
        replyToMessageId: message.message_id || null,
        textHtml: `🤖 ${escapeTelegramHtml(String(plan?.replyText || 'Tôi chưa rõ thao tác bạn muốn chạy. Hãy gõ /menu để chọn nhanh.'))}`,
      });
      return;
    }

    const hasMutation = calls.some((c) => c.risk === 'write' || c.risk === 'destructive');
    const hasDestructive = calls.some((c) => c.risk === 'destructive');

    if (!hasMutation) {
      await this.executeCallsAndReport({
        creds,
        chatId,
        calls,
        introText: String(plan?.replyText || ''),
        replyToMessageId: message.message_id || null,
      });
      return;
    }

    // Luôn yêu cầu người dùng bấm nút xác nhận trước khi thực thi các lệnh ghi/chạy/xóa.
    const token = this.actionStore.createUiToken({
      kind: 'ai_plan',
      chatId,
      payload: {
        calls,
        introText: String(plan?.replyText || ''),
      },
    });

    const previewLines = calls.map((c, idx) => {
      const tag = c.risk === 'destructive' ? '🔴 [XÓA]' : c.risk === 'write' ? '🟡 [THAY ĐỔI]' : '🔵 [ĐỌC]';
      return `${idx + 1}. ${tag} <b>${escapeTelegramHtml(c.method)}</b>\n   <i>${escapeTelegramHtml(c.summary)}</i>\n   <code>${escapeTelegramHtml(JSON.stringify(c.params).slice(0, 220))}</code>`;
    });

    const warnLine = hasDestructive
      ? '\n\n⚠️ <b>Cảnh báo:</b> Kế hoạch có thao tác xóa dữ liệu. Kiểm tra kỹ trước khi bấm!'
      : '';

    await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId,
      replyToMessageId: message.message_id || null,
      textHtml: `🤖 <b>Xác nhận kế hoạch thao tác</b>\n${plan?.replyText ? `<i>${escapeTelegramHtml(String(plan.replyText))}</i>\n\n` : '\n'}${previewLines.join('\n')}${warnLine}`,
      replyMarkup: {
        inline_keyboard: [
          [
            { text: '✅ Xác nhận chạy', callback_data: `ai:ok:${token.uiToken}` },
            { text: '❌ Hủy', callback_data: `ai:no:${token.uiToken}` },
          ],
        ],
      },
    });
  }

  async handlePlanCallback({ creds, callbackQueryId, action, uiToken, message }) {
    const chatId = String(creds.chatId);
    const tokenRecord = this.actionStore.getUiToken(uiToken);
    if (!tokenRecord || tokenRecord.chatId !== chatId || tokenRecord.kind !== 'ai_plan') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Kế hoạch thao tác đã hết hạn hoặc đã xử lý.',
      });
      return;
    }

    this.actionStore.deleteUiToken(uiToken);
    const editMessageId = message?.message_id || null;

    if (action === 'no') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Đã hủy kế hoạch.',
      });
      if (editMessageId) {
        await this.telegramAdapter.editMessageText({
          botToken: creds.botToken,
          chatId,
          messageId: editMessageId,
          textHtml: '❌ Đã hủy thao tác theo yêu cầu.',
          replyMarkup: { inline_keyboard: [] },
        });
      }
      return;
    }

    if (action === 'ok') {
      await this.telegramAdapter.answerCallbackQuery({
        botToken: creds.botToken,
        callbackQueryId,
        text: 'Đang thực thi...',
      });
      if (editMessageId) {
        await this.telegramAdapter.editMessageReplyMarkup({
          botToken: creds.botToken,
          chatId,
          messageId: editMessageId,
          replyMarkup: { inline_keyboard: [] },
        });
      }
      const calls = Array.isArray(tokenRecord.payload?.calls) ? tokenRecord.payload.calls : [];
      await this.executeCallsAndReport({
        creds,
        chatId,
        calls,
        introText: tokenRecord.payload?.introText || '',
      });
    }
  }

  async executeCallsAndReport({ creds, chatId, calls = [], introText = '', replyToMessageId = null }) {
    const outputs = [];
    for (const call of calls) {
      const fn = this.remoteMethods?.[call.method];
      if (typeof fn !== 'function') {
        outputs.push(`⚠️ Không tìm thấy hàm <code>${escapeTelegramHtml(call.method)}</code>`);
        continue;
      }
      try {
        const res = await fn(call.params || {});
        if (call.method === 'captureScreenshot' && res?.data) {
          await this.telegramAdapter.sendPhotoBuffer({
            botToken: creds.botToken,
            chatId,
            buffer: Buffer.from(String(res.data), 'base64'),
            fileName: `screen_${Date.now()}.png`,
            caption: `📸 Màn hình Desktop (${res.width}×${res.height})`,
          });
        }
        if (call.method === 'createProject' && res?.id) {
          this.actionStore.setSelectedProject(chatId, res.id);
        }
        outputs.push(`✅ <b>${escapeTelegramHtml(call.method)}</b>\n<pre>${escapeTelegramHtml(summarizeMethodResult(call.method, res))}</pre>`);
      } catch (error) {
        outputs.push(`❌ <b>${escapeTelegramHtml(call.method)}</b>: ${escapeTelegramHtml(error instanceof Error ? error.message : String(error))}`);
      }
    }

    const header = introText ? `🤖 <b>${escapeTelegramHtml(introText)}</b>\n\n` : '';
    await this.telegramAdapter.sendMessage({
      botToken: creds.botToken,
      chatId,
      replyToMessageId,
      textHtml: `${header}${outputs.join('\n\n')}`.slice(0, 4096),
    });
  }
}

module.exports = {
  TelegramAiRouter,
  classifyMethodRisk,
  extractJsonObject,
  ALLOWED_METHODS,
};
