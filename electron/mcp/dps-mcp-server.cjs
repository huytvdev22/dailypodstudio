'use strict';

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} = require('@modelcontextprotocol/sdk/types.js');
const { LocalMcpBridgeClient } = require('./local-mcp-bridge.cjs');
const { runMockWorkflow } = require('./mock-workflow-runner.cjs');

const SERVER_NAME = 'daily-podcast-studio';
const SERVER_VERSION = '1.0.0';

const TOOL_DEFINITIONS = [
  {
    name: 'dps_get_system_status',
    description:
      'Lấy trạng thái tổng quan của Daily Podcast Studio, tiến trình Electron, PID và dự án đang hoạt động.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'dps_project_get_active',
    description:
      'Lấy thông tin chi tiết về dự án đang mở (Active Project) trong Daily Podcast Studio trên giao diện người dùng. (Lưu ý: Truyền projectId vào đây đã được đánh dấu deprecated; hãy sử dụng dps_project_get để tra cứu theo ID).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          description:
            '(Deprecated: Sử dụng dps_project_get) Mã ID của dự án cần lấy thông tin',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'dps_project_get',
    description:
      'Tra cứu và lấy thông tin chi tiết của một dự án podcast theo projectId mà không làm thay đổi Active Project trên giao diện người dùng.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          description: 'Mã định danh (ID) của dự án cần tra cứu thông tin',
        },
      },
      required: ['projectId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_project_list',
    description:
      'Liệt kê danh sách các dự án gần đây (Recent Projects) đã được mở trong ứng dụng.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'dps_scenario_list',
    description:
      'Liệt kê danh sách các kịch bản (Scenario Templates) có trong Scenario Library.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'dps_scenario_get',
    description:
      'Lấy thông tin chi tiết đầy đủ của một kịch bản (Scenario) trong Scenario Library theo ID, bao gồm danh sách prompts, câu hỏi và schema biến.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Mã định danh (ID) của kịch bản cần lấy',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_scenario_create',
    description:
      'Tạo một kịch bản mới trong Scenario Library. Hỗ trợ lưu trữ cục bộ an toàn và đồng bộ hóa Firestore nếu đã kết nối tài khoản.',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Tên hoặc tiêu đề của kịch bản',
        },
        name: {
          type: 'string',
          description: 'Bí danh hoặc tên thay thế cho kịch bản',
        },
        group: {
          type: 'string',
          description: 'Nhóm phân loại kịch bản (ví dụ: podcast, daily, jdp...)',
        },
        prompt: {
          type: 'string',
          description: 'Nội dung prompt chính hoặc mô tả kịch bản',
        },
        questions: {
          type: 'array',
          description: 'Danh sách các câu hỏi/prompts từng bước trong kịch bản',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Nội dung câu hỏi/prompt' },
              type: { type: 'string', description: 'Loại câu hỏi (variable, list, text...)' },
              loopKey: { type: 'string', description: 'Khóa lặp lại nếu là danh sách' },
            },
            required: ['text'],
          },
        },
        tags: {
          type: 'array',
          description: 'Các thẻ phân loại',
          items: { type: 'string' },
        },
        variables: {
          type: 'array',
          description: 'Danh sách các biến định nghĩa sẵn (nếu có)',
          items: { type: 'object' },
        },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_scenario_update',
    description:
      'Cập nhật nội dung, prompt, câu hỏi hoặc nhóm của một kịch bản đã tồn tại trong Scenario Library.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Mã định danh (ID) của kịch bản cần cập nhật',
        },
        title: {
          type: 'string',
          description: 'Tên mới của kịch bản',
        },
        name: {
          type: 'string',
          description: 'Bí danh mới của kịch bản',
        },
        group: {
          type: 'string',
          description: 'Nhóm phân loại mới',
        },
        prompt: {
          type: 'string',
          description: 'Nội dung prompt chính mới',
        },
        questions: {
          type: 'array',
          description: 'Danh sách câu hỏi/prompts cập nhật',
          items: { type: 'object' },
        },
        tags: {
          type: 'array',
          description: 'Các thẻ phân loại mới',
          items: { type: 'string' },
        },
        variables: {
          type: 'array',
          description: 'Danh sách biến cập nhật',
          items: { type: 'object' },
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_scenario_archive',
    description:
      'Lưu trữ (archive) hoặc ẩn một kịch bản trong Scenario Library mà không làm mất dữ liệu lịch sử.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Mã định danh (ID) của kịch bản cần lưu trữ',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_list_definitions',
    description:
      'Liệt kê các quy trình BPMN Workflow Definition đã được đăng ký trong hệ thống.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_get_state',
    description:
      'Lấy trạng thái thực thi hiện tại của một workflow instance (tokens, current activities, waiting user tasks, variables).',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'Mã định danh (instanceId) của workflow instance',
        },
      },
      required: ['instanceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_get_dashboard',
    description:
      'Lấy snapshot dashboard tổng quan của một workflow instance (tiến độ, các bước đã hoàn thành, user tasks chờ duyệt, lỗi, cảnh báo).',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'Mã định danh (instanceId) của workflow instance',
        },
      },
      required: ['instanceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_get_logs',
    description:
      'Lấy lịch sử sự kiện, transition và audit events của một workflow instance.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'Mã định danh (instanceId) của workflow instance',
        },
        limit: {
          type: 'integer',
          description: 'Số lượng sự kiện tối đa cần lấy (mặc định 50)',
          default: 50,
        },
      },
      required: ['instanceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_ui_capture_screenshot',
    description:
      'Chụp ảnh màn hình cửa sổ chính của Daily Podcast Studio để AI agent quan sát giao diện người dùng thực tế.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'dps_browser_get_status',
    description:
      'Quan sát trạng thái các trình duyệt nhúng (Embedded Browser) của hệ thống: Scenario Chat Host, AI Studio Speech Host, danh sách tabs, URL hiện tại và trạng thái bận/rỗi của workers.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'dps_test_run_workflow_mock',
    description:
      'Chạy mô phỏng kiểm thử End-to-End một BPMN workflow với Mock Task Executors (an toàn, không gọi Google AI Studio hay trình duyệt thật).',
    inputSchema: {
      type: 'object',
      properties: {
        definitionId: {
          type: 'string',
          description:
            'ID của BPMN definition cần test (mặc định "podcast-pilot-e2e")',
          default: 'podcast-pilot-e2e',
        },
        definitionVersion: {
          type: 'integer',
          description: 'Phiên bản BPMN definition (mặc định 1)',
          default: 1,
        },
        variables: {
          type: 'object',
          description: 'Các biến đầu vào cho workflow',
        },
        autoApprove: {
          type: 'boolean',
          description:
            'Tự động phê duyệt khi gặp ReviewScript (nếu rejectCount = 0)',
          default: true,
        },
        rejectCount: {
          type: 'integer',
          description:
            'Số lần từ chối ReviewScript trước khi phê duyệt để kiểm thử vòng lặp BPMN (mặc định 0)',
          default: 0,
        },
        feedbackOnReject: {
          type: 'string',
          description:
            'Nội dung phản hồi góp ý cung cấp khi từ chối kịch bản',
          default: 'Cần chỉnh sửa giọng văn sinh động hơn.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'dps_project_open',
    description:
      'Mở một dự án podcast từ đường dẫn tệp dự án (.podcast).',
    inputSchema: {
      type: 'object',
      properties: {
        projectFile: {
          type: 'string',
          description: 'Đường dẫn tuyệt đối hoặc tương đối tới tệp dự án .podcast',
        },
      },
      required: ['projectFile'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_project_create',
    description:
      'Tạo một dự án podcast mới, khởi tạo cấu trúc thư mục chuẩn và tự động kích hoạt làm Active Project.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Tên thư mục và dự án mới',
        },
        parentDirectory: {
          type: 'string',
          description: 'Đường dẫn thư mục cha chứa dự án (tùy chọn; mặc định lấy thư mục cài đặt dự án)',
        },
        workflowDefinition: {
          type: 'object',
          description: 'Cấu hình workflow khởi tạo cho dự án (tùy chọn)',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_project_close',
    description:
      'Đóng dự án đang hoạt động (Active Project) hiện tại và giải phóng trạng thái trong bộ nhớ.',
    inputSchema: {
      type: 'object',
      properties: {
        stopAutomation: {
          type: 'boolean',
          description: 'Nếu true, tự động hủy các workflow hoặc tác vụ tự động đang chạy trước khi đóng dự án',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_start',
    description:
      'Khởi chạy một phiên thực thi quy trình BPMN mới cho dự án đang mở hoặc dự án được chỉ định theo projectId.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          description:
            'Mã ID của dự án cần thực thi workflow (tùy chọn; nếu không truyền sẽ sử dụng Active Project đang mở trên UI)',
        },
        definitionId: {
          type: 'string',
          description: 'ID của BPMN definition cần chạy (ví dụ "podcast-pilot-e2e")',
        },
        definitionVersion: {
          type: 'integer',
          description: 'Phiên bản BPMN definition (mặc định 1)',
          default: 1,
        },
        variables: {
          type: 'object',
          description: 'Các biến đầu vào cho quy trình',
        },
        pilotConfiguration: {
          type: 'object',
          description: 'Cấu hình chi tiết cho Podcast Pilot (kịch bản, giọng đọc, chia nhỏ...)',
        },
      },
      required: ['definitionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_cancel',
    description:
      'Hủy bỏ một workflow instance đang thực thi một cách an toàn.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'ID của workflow instance cần hủy',
        },
      },
      required: ['instanceId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_complete_user_task',
    description:
      'Phê duyệt, từ chối hoặc hoàn tất một User Task đang chờ trong quy trình (ví dụ Duyệt kịch bản hoặc Nhập feedback).',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'ID của workflow instance',
        },
        activityId: {
          type: 'string',
          description: 'ID của User Task activity (ví dụ "ReviewScript", "ProvideFeedback")',
        },
        executionId: {
          type: 'string',
          description: 'ID thực thi của User Task (tùy chọn)',
        },
        decision: {
          type: 'string',
          enum: ['approve', 'reject', 'return'],
          description: 'Quyết định duyệt: "approve" (đồng ý), "reject" (từ chối), hoặc "return" (quay lại)',
        },
        variables: {
          type: 'object',
          description: 'Các biến cập nhật kèm theo quyết định (ví dụ { feedback: "..." })',
        },
        note: {
          type: 'string',
          description: 'Ghi chú cho hành động của người dùng',
        },
      },
      required: ['instanceId', 'activityId', 'decision'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_submit_runtime_input',
    description:
      'Gửi dữ liệu biểu mẫu Runtime Input cho một task đang tạm dừng chờ người dùng nhập liệu.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'ID của workflow instance',
        },
        activityId: {
          type: 'string',
          description: 'ID của activity đang chờ nhập liệu',
        },
        executionId: {
          type: 'string',
          description: 'ID thực thi của runtime input form (tùy chọn)',
        },
        values: {
          type: 'object',
          description: 'Object chứa các giá trị form đã điền',
        },
      },
      required: ['instanceId', 'activityId', 'values'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_retry_task',
    description:
      'Thử lại (retry) một Service Task thất bại hoặc cần chạy lại sau khi đã xác định side effect.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'ID của workflow instance',
        },
        activityId: {
          type: 'string',
          description: 'ID của activity cần retry',
        },
        executionId: {
          type: 'string',
          description: 'ID thực thi của task cần retry',
        },
        reason: {
          type: 'string',
          description: 'Lý do thực hiện retry',
        },
        sideEffectReconciled: {
          type: 'boolean',
          description: 'Xác nhận đã đối soát side effect bên ngoài trước khi retry',
          default: false,
        },
      },
      required: ['instanceId', 'executionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dps_workflow_confirm_reconciliation',
    description:
      'Xác nhận đối soát (confirm reconciliation) cho một task ở trạng thái needs-reconciliation để tiếp tục quy trình an toàn.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'ID của workflow instance',
        },
        executionId: {
          type: 'string',
          description: 'ID thực thi cần xác nhận đối soát',
        },
        note: {
          type: 'string',
          description: 'Ghi chú giải trình đối soát side effect',
        },
      },
      required: ['instanceId', 'executionId'],
      additionalProperties: false,
    },
  },
];

class DpsMcpServer {
  constructor({
    bridgeClient = null,
    rpcHandler = null,
    mockRunner = runMockWorkflow,
    logger = console,
  } = {}) {
    this.bridgeClient = bridgeClient || new LocalMcpBridgeClient();
    this.rpcHandler = rpcHandler; // Cho phép direct mock trong unit test
    this.mockRunner = mockRunner;
    this.logger = logger;

    this.server = new Server(
      {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
      {
        capabilities: {
          tools: {},
        },
      },
    );

    this.setupHandlers();
  }

  setupHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: TOOL_DEFINITIONS,
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args = {} } = request.params;
      return this.handleCallTool(name, args);
    });
  }

  async callRpc(method, params = {}) {
    if (this.rpcHandler) {
      return this.rpcHandler(method, params);
    }
    return this.bridgeClient.call(method, params);
  }

  async handleCallTool(name, args = {}) {
    try {
      let result;

      switch (name) {
        case 'dps_get_system_status': {
          result = await this.callRpc('getSystemStatus', args);
          break;
        }

        case 'dps_project_get_active': {
          result = await this.callRpc('getActiveProject', args);
          break;
        }

        case 'dps_project_get': {
          result = await this.callRpc('getProject', args);
          break;
        }

        case 'dps_project_list': {
          result = await this.callRpc('listProjects', args);
          break;
        }

        case 'dps_scenario_list': {
          result = await this.callRpc('listScenarios', args);
          break;
        }

        case 'dps_scenario_get': {
          result = await this.callRpc('getScenario', args);
          break;
        }

        case 'dps_scenario_create': {
          result = await this.callRpc('createScenario', args);
          break;
        }

        case 'dps_scenario_update': {
          result = await this.callRpc('updateScenario', args);
          break;
        }

        case 'dps_scenario_archive': {
          result = await this.callRpc('archiveScenario', args);
          break;
        }

        case 'dps_workflow_list_definitions': {
          result = await this.callRpc('listWorkflowDefinitions', args);
          break;
        }

        case 'dps_workflow_get_state': {
          result = await this.callRpc('getWorkflowState', args);
          break;
        }

        case 'dps_workflow_get_dashboard': {
          result = await this.callRpc('getWorkflowDashboard', args);
          break;
        }

        case 'dps_workflow_get_logs': {
          result = await this.callRpc('getWorkflowLogs', args);
          break;
        }

        case 'dps_ui_capture_screenshot': {
          result = await this.callRpc('captureScreenshot', args);
          break;
        }

        case 'dps_browser_get_status': {
          result = await this.callRpc('getBrowserStatus', args);
          break;
        }

        case 'dps_test_run_workflow_mock': {
          // Ưu tiên chạy qua RPC nếu bridge server có hỗ trợ, fallback sang mock runner cục bộ
          try {
            result = await this.callRpc('runWorkflowMock', args);
          } catch (rpcError) {
            // Nếu Electron chưa chạy hoặc bridge không có method, thực hiện an toàn qua mock runner
            result = await this.mockRunner(args);
          }
          break;
        }

        case 'dps_project_open': {
          result = await this.callRpc('openProject', args);
          break;
        }

        case 'dps_project_create': {
          result = await this.callRpc('createProject', args);
          break;
        }

        case 'dps_project_close': {
          result = await this.callRpc('closeProject', args);
          break;
        }

        case 'dps_workflow_start': {
          result = await this.callRpc('startWorkflow', args);
          break;
        }

        case 'dps_workflow_cancel': {
          result = await this.callRpc('cancelWorkflow', args);
          break;
        }

        case 'dps_workflow_complete_user_task': {
          result = await this.callRpc('completeUserTask', args);
          break;
        }

        case 'dps_workflow_submit_runtime_input': {
          result = await this.callRpc('submitRuntimeInput', args);
          break;
        }

        case 'dps_workflow_retry_task': {
          result = await this.callRpc('retryTaskExecution', args);
          break;
        }

        case 'dps_workflow_confirm_reconciliation': {
          result = await this.callRpc('confirmTaskReconciliation', args);
          break;
        }

        default:
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `Không tìm thấy công cụ "${name}".`,
              },
            ],
          };
      }

      if (name === 'dps_ui_capture_screenshot' && result?.success) {
        const contents = [];

        // 1. Metadata dạng TextContent (kích thước, thời gian, không chứa token/dữ liệu nhạy cảm)
        contents.push({
          type: 'text',
          text: JSON.stringify(
            {
              success: true,
              width: result.width,
              height: result.height,
              capturedAt: result.capturedAt,
              hasEmbeddedView: Boolean(result.hasEmbeddedView),
              embeddedView: result.embeddedView
                ? {
                    width: result.embeddedView.width,
                    height: result.embeddedView.height,
                  }
                : null,
            },
            null,
            2,
          ),
        });

        // 2. ImageContent chuẩn MCP cho Shell chính
        if (result.dataUrl) {
          const rawBase64 = String(result.dataUrl).replace(
            /^data:image\/\w+;base64,/,
            '',
          );
          contents.push({
            type: 'image',
            data: rawBase64,
            mimeType: 'image/png',
          });
        }

        // 3. ImageContent chuẩn MCP cho Embedded View (nếu có WebContentsView hiển thị)
        if (result.embeddedView?.dataUrl) {
          const embeddedRawBase64 = String(
            result.embeddedView.dataUrl,
          ).replace(/^data:image\/\w+;base64,/, '');
          contents.push({
            type: 'image',
            data: embeddedRawBase64,
            mimeType: 'image/png',
          });
        }

        return { content: contents };
      }

      return {
        content: [
          {
            type: 'text',
            text:
              typeof result === 'string'
                ? result
                : JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Lỗi khi thực thi công cụ "${name}": ${error.message || String(error)}`,
          },
        ],
      };
    }
  }

  async startStdio() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    this.logger.error?.(
      `[Daily Podcast Studio MCP] Server đã kết nối qua stdio (version ${SERVER_VERSION})`,
    );
  }
}

if (require.main === module) {
  const server = new DpsMcpServer();
  server.startStdio().catch((error) => {
    process.stderr.write(
      `[DPS MCP Server Error] Không thể khởi động: ${error.message}\n`,
    );
    process.exit(1);
  });
}

module.exports = {
  DpsMcpServer,
  TOOL_DEFINITIONS,
  SERVER_NAME,
  SERVER_VERSION,
};
