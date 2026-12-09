#!/usr/bin/env node
'use strict';

const { LocalMcpBridgeClient } = require('./local-mcp-bridge.cjs');
const { runWorkflowE2EMock } = require('./mock-workflow-runner.cjs');
const { splitScriptIntoChunks } = require('../text-chunker.cjs');

const SERVER_INFO = {
  name: 'daily-podcast-studio',
  version: '2.0.0',
};

const SUPPORTED_PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'dps_get_system_status',
    description:
      'Lấy trạng thái tổng thể của Daily Podcast Studio (Active Project, Automation Guard, Web Gateway, Speech Profile).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_gateway_get_settings',
    description: 'Đọc cấu hình Web Gateway AI/TTS hiện tại (baseUrl, model text/tts, reasoning).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_gateway_save_settings',
    description:
      'Cập nhật cấu hình Web Gateway (baseUrl, defaultTextModel, defaultImageModel, defaultTtsModel, defaultReasoning).',
    inputSchema: {
      type: 'object',
      properties: {
        baseUrl: { type: 'string', description: 'URL Web Gateway, mặc định http://127.0.0.1:17841' },
        defaultTextModel: { type: 'string' },
        defaultImageModel: { type: 'string', description: 'Model Gemini (gemini/*) mặc định cho block Generate Image' },
        defaultTtsModel: { type: 'string' },
        defaultReasoning: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
    },
  },
  {
    name: 'dps_gateway_check_health',
    description: 'Kiểm tra kết nối /healthz tới codex-chatgpt-web Gateway.',
    inputSchema: {
      type: 'object',
      properties: {
        baseUrl: { type: 'string', description: 'Tùy chọn override URL cần check' },
      },
    },
  },
  {
    name: 'dps_gateway_list_models',
    description: 'Liệt kê các model khả dụng từ Web Gateway (/v1/models).',
    inputSchema: {
      type: 'object',
      properties: {
        baseUrl: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_speech_list_profiles',
    description: 'Liệt kê danh sách Speech Profiles (cặp nhân vật & giọng đọc TTS) hiện có.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_speech_save_profile',
    description: 'Tạo mới hoặc cập nhật Speech Profile (Speaker 1/2, Voice 1/2, scene, sampleContext) ở local.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên Speech Profile.' },
        originalName: {
          type: 'string',
          description: 'Tên cũ nếu đang đổi tên profile.',
        },
        setAsActive: { type: 'boolean', description: 'Đặt làm profile mặc định.' },
        profile: {
          type: 'object',
          properties: {
            InputValue1: { type: 'string' },
            Voice1: { type: 'string' },
            InputValue2: { type: 'string' },
            Voice2: { type: 'string' },
            scene: { type: 'string' },
            sampleContext: { type: 'string' },
          },
          required: ['InputValue1', 'Voice1', 'InputValue2', 'Voice2'],
        },
      },
      required: ['name', 'profile'],
    },
  },
  {
    name: 'dps_speech_delete_profile',
    description: 'Xoá một Speech Profile khỏi danh sách local.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
      },
      required: ['name'],
    },
  },
  {
    name: 'dps_speech_set_active_profile',
    description: 'Đặt một Speech Profile làm mặc định toàn cục.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
      },
      required: ['name'],
    },
  },
  {
    name: 'dps_project_list',
    description: 'Liệt kê danh sách Project gần đây, thư mục gốc và Active Project ID hiện tại.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_project_get_active',
    description: 'Lấy thông tin Project đang mở trên UI.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_project_get',
    description: 'Lấy chi tiết Project theo projectId (hoặc Active Project nếu bỏ trống).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_project_create',
    description:
      'Tạo Project Podcast Studio mới (cấu hình Text Model / Reasoning mặc định cho /v2/responses theo Settings hoặc tham số truyền vào; có thể đổi tự do sau này hoặc override ở từng block không nối hội thoại). Mặc định không cướp UI của người dùng trừ khi activateInUI=true.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Tên dự án mới' },
        channel: { type: 'string', description: 'Nhãn kênh để phân nhóm dự án trên Project Hub (tùy chọn)' },
        parentDirectory: { type: 'string', description: 'Thư mục cha (tùy chọn)' },
        activateInUI: { type: 'boolean', description: 'Mở lên UI ngay hay không (mặc định false)' },
        textProvider: { type: 'string', description: 'Provider mặc định cho /v2/responses (tùy chọn, không khóa cố định)' },
        textModel: { type: 'string', description: 'Text model mặc định của dự án cho /v2/responses (tùy chọn)' },
        textReasoning: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Mức reasoning mặc định cho /v2/responses' },
      },
      required: ['name'],
    },
  },
  {
    name: 'dps_project_clone',
    description:
      'Nhân bản Project Podcast Studio sang một Project mới (tạo ID mới, sao chép settings & toàn bộ tab Flow sạch dữ liệu runtime; tùy chọn sao chép thêm toàn bộ tệp trong thư mục dự án).',
    inputSchema: {
      type: 'object',
      properties: {
        sourceProjectId: { type: 'string', description: 'ID của dự án nguồn (hoặc truyền sourceProjectFile)' },
        sourceProjectFile: { type: 'string', description: 'Đường dẫn tới project.json nguồn (tùy chọn nếu đã truyền sourceProjectId)' },
        name: { type: 'string', description: 'Tên dự án mới' },
        channel: { type: 'string', description: 'Nhãn kênh cho dự án mới (mặc định kế thừa từ dự án nguồn)' },
        parentDirectory: { type: 'string', description: 'Thư mục cha chứa dự án mới (tùy chọn)' },
        copyFiles: { type: 'boolean', description: 'Sao chép thêm toàn bộ tệp thực tế trong thư mục dự án nguồn (mặc định false: chỉ clone Flow & Cài đặt)' },
        keepStartValues: { type: 'boolean', description: 'Giữ nguyên giá trị tĩnh ở block Start và variables (mặc định true)' },
        activateInUI: { type: 'boolean', description: 'Mở dự án mới lên UI ngay sau khi clone (mặc định false)' },
      },
      required: ['name'],
    },
  },
  {
    name: 'dps_project_rename',
    description:
      'Đổi tên hiển thị của Project (chỉ sửa trường name trong project.json và danh sách dự án, giữ nguyên tên thư mục trên ổ đĩa). Mặc định dùng Active Project nếu không truyền projectId/projectFile.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'ID dự án cần đổi tên (tùy chọn; mặc định là Active Project)' },
        projectFile: { type: 'string', description: 'Đường dẫn tới project.json (tùy chọn nếu đã truyền projectId)' },
        name: { type: 'string', description: 'Tên hiển thị mới của dự án (tối đa 120 ký tự)' },
      },
      required: ['name'],
    },
  },
  {
    name: 'dps_project_save_settings',
    description:
      'Cập nhật textModel / textReasoning mặc định cho /v2/responses của Project (có thể đổi tự do sang mọi provider; từng block Run Scenario / Send Prompt không nối hội thoại cũng có thể override riêng).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Tùy chọn; mặc định dùng Active Project' },
        textModel: { type: 'string', description: 'Model /v2/responses mặc định mới' },
        textReasoning: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
    },
  },
  {
    name: 'dps_project_open',
    description:
      'Mở/đọc Project theo projectId hoặc projectFile. Mặc định activateInUI=false để không giành cửa sổ người dùng.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        projectFile: { type: 'string' },
        activateInUI: { type: 'boolean' },
      },
    },
  },
  {
    name: 'dps_project_close',
    description: 'Đóng Active Project (có bảo vệ AutomationExecutionGuard nếu đang chạy).',
    inputSchema: {
      type: 'object',
      properties: {
        stopAutomation: { type: 'boolean' },
        timeoutMs: { type: 'integer' },
      },
    },
  },
  {
    name: 'dps_project_list_files',
    description: 'Liệt kê tệp/thư mục trong sandbox của Project (theo projectId hoặc Active Project).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        relativePath: { type: 'string', description: 'Đường dẫn tương đối trong thư mục project' },
      },
    },
  },
  {
    name: 'dps_project_read_file',
    description: 'Đọc nội dung tệp văn bản/JSON (kịch bản, manifest.json...) trong sandbox Project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        relativePath: { type: 'string' },
      },
      required: ['relativePath'],
    },
  },
  {
    name: 'dps_project_write_file',
    description: 'Ghi nội dung tệp văn bản/JSON có sẵn trong sandbox Project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        relativePath: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['relativePath', 'content'],
    },
  },
  {
    name: 'dps_scenario_list',
    description: 'Liệt kê toàn bộ kịch bản trong Scenario Library.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_scenario_get',
    description: 'Lấy chi tiết một kịch bản theo scenarioId.',
    inputSchema: {
      type: 'object',
      properties: { scenarioId: { type: 'string' } },
      required: ['scenarioId'],
    },
  },
  {
    name: 'dps_scenario_create',
    description: 'Tạo kịch bản mới trong Scenario Library (audit actor=mcp-agent).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        prompt: { type: 'string' },
        channel: { type: 'string' },
        group: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        outputMode: { type: 'string', enum: ['text', 'json'] },
        outputSchemaText: { type: 'string' },
      },
      required: ['title', 'prompt'],
    },
  },
  {
    name: 'dps_scenario_update',
    description: 'Cập nhật kịch bản theo id (hỗ trợ expectedUpdateTime chống ghi đè).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        prompt: { type: 'string' },
        channel: { type: 'string' },
        group: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        outputMode: { type: 'string', enum: ['text', 'json'] },
        outputSchemaText: { type: 'string' },
        expectedUpdateTime: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'dps_scenario_archive',
    description: 'Lưu trữ mềm (archive) một kịch bản theo scenarioId.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: { type: 'string' },
        expectedUpdateTime: { type: 'string' },
      },
      required: ['scenarioId'],
    },
  },
  {
    name: 'dps_workflow_get_node_specs',
    description:
      'Lấy đặc tả toàn bộ block của JSON Graph Workflow (3 bước podcast + Logic/Note Postman Flows) và graph mẫu.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_workflow_list_definitions',
    description: 'Liệt kê các Flow Draft và Published Definitions hiện có.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_workflow_get_draft',
    description: 'Đọc Flow Draft (graph JSON + revision hiện tại) theo definitionId.',
    inputSchema: {
      type: 'object',
      properties: {
        definitionId: { type: 'string', default: 'default-podcast-flow' },
        draftVersion: { type: 'integer', default: 1 },
      },
    },
  },
  {
    name: 'dps_workflow_save_draft',
    description:
      'Lưu Flow Graph JSON vào draft (validate schema + kiểm tra expectedRevision chống CONFLICT + đồng bộ UI qua Domain Event).',
    inputSchema: {
      type: 'object',
      properties: {
        definitionId: { type: 'string', default: 'default-podcast-flow' },
        draftVersion: { type: 'integer', default: 1 },
        name: { type: 'string' },
        description: { type: 'string' },
        expectedRevision: { type: 'integer' },
        graph: {
          type: 'object',
          description: 'Graph JSON gồm { schemaVersion, variables, nodes, edges }',
        },
      },
      required: ['graph'],
    },
  },
  {
    name: 'dps_workflow_publish',
    description: 'Publish Flow Draft hiện tại thành phiên bản immutable.',
    inputSchema: {
      type: 'object',
      properties: {
        definitionId: { type: 'string', default: 'default-podcast-flow' },
        draftVersion: { type: 'integer', default: 1 },
      },
    },
  },
  {
    name: 'dps_workflow_list_project_flows',
    description: 'Liệt kê tất cả Working Flows của một Project (hoặc Active Project).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_workflow_get_project_flow',
    description: 'Lấy Working Flow riêng của một Project (truyền flowId để chọn đúng tab, mặc định tab đầu).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_workflow_create_project_flow',
    description: 'Tạo thêm một Working Flow mới trong Project (trống, từ Flow Library, hoặc từ graph truyền vào).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        name: { type: 'string' },
        definitionId: { type: 'string' },
        resetInputValues: { type: 'boolean', default: false },
        graph: { type: 'object' },
      },
    },
  },
  {
    name: 'dps_workflow_rename_project_flow',
    description: 'Đổi tên một Working Flow trong Project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
        name: { type: 'string' },
      },
      required: ['flowId', 'name'],
    },
  },
  {
    name: 'dps_workflow_duplicate_project_flow',
    description: 'Nhân bản một Working Flow trong cùng Project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
        newName: { type: 'string' },
      },
      required: ['flowId'],
    },
  },
  {
    name: 'dps_workflow_delete_project_flow',
    description: 'Xoá một Working Flow khỏi Project (không xoá Flow duy nhất còn lại hoặc Flow đang chạy).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
      },
      required: ['flowId'],
    },
  },
  {
    name: 'dps_workflow_save_project_flow',
    description: 'Lưu Working Flow riêng cho Project (kiểm tra expectedRevision chống xung đột).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
        name: { type: 'string' },
        expectedRevision: { type: 'integer' },
        graph: { type: 'object' },
      },
      required: ['graph'],
    },
  },
  {
    name: 'dps_workflow_apply_library_flow',
    description: 'Áp dụng một Flow mẫu từ Flow Library vào Project hiện tại (hoặc tạo tab mới nếu createNewTab=true).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
        definitionId: { type: 'string' },
        resetInputValues: { type: 'boolean', default: false },
        preserveProjectInputs: { type: 'boolean', default: false },
        createNewTab: { type: 'boolean', default: false },
      },
      required: ['definitionId'],
    },
  },
  {
    name: 'dps_workflow_create_library_flow',
    description: 'Tạo một Flow mẫu mới trong Flow Library dùng chung theo kênh.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        channelTag: { type: 'string' },
        resetInputValues: { type: 'boolean', default: false },
        graph: { type: 'object' },
      },
      required: ['name'],
    },
  },
  {
    name: 'dps_workflow_update_library_flow',
    description: 'Cập nhật thông tin hoặc graph của một Flow mẫu trong Flow Library.',
    inputSchema: {
      type: 'object',
      properties: {
        definitionId: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        channelTag: { type: 'string' },
        expectedRevision: { type: 'integer' },
        resetInputValues: { type: 'boolean', default: false },
        graph: { type: 'object' },
      },
      required: ['definitionId'],
    },
  },
  {
    name: 'dps_workflow_duplicate_library_flow',
    description: 'Nhân bản một Flow mẫu trong Flow Library.',
    inputSchema: {
      type: 'object',
      properties: {
        definitionId: { type: 'string' },
        newName: { type: 'string' },
      },
      required: ['definitionId'],
    },
  },
  {
    name: 'dps_workflow_delete_library_flow',
    description: 'Xoá một Flow mẫu khỏi Flow Library (không cho xoá mẫu 3 bước mặc định).',
    inputSchema: {
      type: 'object',
      properties: {
        definitionId: { type: 'string' },
      },
      required: ['definitionId'],
    },
  },
  {
    name: 'dps_workflow_export_library_flows',
    description:
      'Xuất 1 hoặc toàn bộ Flow mẫu trong Flow Library thành JSON Bundle tự chứa (kèm Scenario & Speech Profile tham chiếu).',
    inputSchema: {
      type: 'object',
      properties: {
        definitionIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Danh sách definitionId cần xuất; bỏ trống để xuất toàn bộ Flow Library.',
        },
        includeDependencies: { type: 'boolean', default: true },
        resetInputValues: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'dps_workflow_import_library_flows',
    description:
      'Nhập Flow Library Bundle (dps-flow-bundle v1) và tự động tạo/khớp + remap Scenario & Speech Profile trên máy hiện tại.',
    inputSchema: {
      type: 'object',
      properties: {
        bundle: {
          type: 'object',
          description: 'JSON Bundle hợp lệ có format="dps-flow-bundle" và formatVersion=1.',
        },
        conflictStrategy: {
          type: 'string',
          enum: ['rename', 'skip', 'overwrite'],
          default: 'rename',
        },
        importDependencies: { type: 'boolean', default: true },
      },
      required: ['bundle'],
    },
  },
  {
    name: 'dps_workflow_save_project_as_library',
    description: 'Lưu Working Flow của Project hiện tại thành một Flow mẫu mới trong Flow Library.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        channelTag: { type: 'string' },
        resetInputValues: { type: 'boolean', default: true },
        linkProject: { type: 'boolean', default: true },
      },
      required: ['name'],
    },
  },
  {
    name: 'dps_workflow_start',
    description:
      'Khởi chạy JSON Graph Workflow cho Project (truyền graph trực tiếp, definitionId từ Flow Library, hoặc chạy Project Flow hiện tại).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Tùy chọn; mặc định dùng Active Project' },
        flowId: { type: 'string', description: 'Tùy chọn; ID của Project Flow cần chạy' },
        definitionId: { type: 'string' },
        definitionVersion: { type: 'integer' },
        graph: { type: 'object', description: 'Tùy chọn chạy thẳng graph JSON' },
        inputVariables: { type: 'object', description: 'Biến đầu vào (vd: { topic })' },
        awaitCompletion: { type: 'boolean', description: 'Chờ tới khi hoàn thành hoặc Human Review' },
      },
    },
  },
  {
    name: 'dps_workflow_cancel',
    description: 'Hủy phiên workflow đang chạy và giải phóng AutomationExecutionGuard.',
    inputSchema: {
      type: 'object',
      properties: { instanceId: { type: 'string' } },
      required: ['instanceId'],
    },
  },
  {
    name: 'dps_workflow_queue_list',
    description: 'Xem danh sách hàng đợi các Flow đang chờ chạy tuần tự trong Project.',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
    },
  },
  {
    name: 'dps_workflow_enqueue',
    description: 'Xếp một tab Flow vào hàng đợi chạy tuần tự (nếu đang rảnh sẽ chạy ngay).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string', description: 'ID của Project Flow cần xếp hàng' },
      },
      required: ['flowId'],
    },
  },
  {
    name: 'dps_workflow_queue_remove',
    description: 'Xóa một mục khỏi hàng đợi Flow.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        queueId: { type: 'string' },
      },
      required: ['queueId'],
    },
  },
  {
    name: 'dps_workflow_queue_resume',
    description: 'Tiếp tục chạy hàng đợi Flow sau khi đã tạm dừng vì flow trước lỗi hoặc hủy.',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
    },
  },
  {
    name: 'dps_workflow_queue_clear',
    description: 'Xóa toàn bộ hàng đợi Flow của Project.',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
    },
  },
  {
    name: 'dps_workflow_get_state',
    description: 'Xem trạng thái chi tiết của một workflow instance (nodeStates, waitingTasks, displayOutputs).',
    inputSchema: {
      type: 'object',
      properties: { instanceId: { type: 'string' } },
      required: ['instanceId'],
    },
  },
  {
    name: 'dps_workflow_get_latest',
    description: 'Lấy trạng thái workflow đang chạy hoặc chạy gần nhất của một Project (hoặc theo flowId).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        flowId: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_workflow_get_logs',
    description: 'Truy vấn Task Executions, Execution Events và Artifacts (WAV/script) của một instanceId.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: { type: 'string' },
        limit: { type: 'integer' },
      },
      required: ['instanceId'],
    },
  },
  {
    name: 'dps_workflow_complete_user_task',
    description: 'Duyệt (approve) hoặc từ chối (reject) bước Human Review đang tạm dừng.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: { type: 'string' },
        nodeId: { type: 'string' },
        decision: { type: 'string', enum: ['approve', 'reject'] },
        feedback: { type: 'string' },
        editedData: {},
        submissionId: { type: 'string' },
        awaitCompletion: { type: 'boolean' },
      },
      required: ['instanceId', 'decision'],
    },
  },
  {
    name: 'dps_workflow_refine_review_image',
    description:
      'Gửi prompt sửa ảnh ngay trong bước Human Review vào đúng conversation URL của ảnh đang duyệt và sinh phiên bản ảnh mới.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: { type: 'string' },
        nodeId: { type: 'string' },
        prompt: { type: 'string' },
        model: { type: 'string' },
        aspectRatio: { type: 'string' },
        targetRelativePath: { type: 'string' },
        attachReferenceImage: { type: 'boolean' },
      },
      required: ['instanceId', 'prompt'],
    },
  },
  {
    name: 'dps_workflow_select_review_image',
    description:
      'Chọn một phiên bản ảnh trong lịch sử sửa của bước Human Review làm Bản chốt (cổng approved).',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: { type: 'string' },
        nodeId: { type: 'string' },
        relativePath: { type: 'string' },
      },
      required: ['instanceId', 'relativePath'],
    },
  },
  {
    name: 'dps_workflow_retry_iteration',
    description:
      'Chạy lại (retry) độc lập một hoặc nhiều phần tử (itemIndex hoặc mảng itemIndices) trong block ForEach bị lỗi mà không phải chạy lại các phần tử đã thành công.',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: { type: 'string' },
        forEachNodeId: { type: 'string' },
        itemIndex: { type: 'integer', minimum: 0 },
        itemIndices: {
          type: 'array',
          items: { type: 'integer', minimum: 0 },
        },
        awaitCompletion: { type: 'boolean' },
      },
      required: ['instanceId', 'forEachNodeId'],
    },
  },
  {
    name: 'dps_workflow_retry_node',
    description:
      'Chạy lại (retry) workflow từ một block lỗi bất kỳ (giữ nguyên kết quả các block trước đó).',
    inputSchema: {
      type: 'object',
      properties: {
        instanceId: { type: 'string' },
        nodeId: { type: 'string' },
        updatedGraph: { type: 'object' },
        awaitCompletion: { type: 'boolean' },
      },
      required: ['instanceId', 'nodeId'],
    },
  },
  {
    name: 'dps_step_split_script',
    description: 'Chạy độc lập Bước 2 (Split Script) trên văn bản kịch bản hoặc tệp kịch bản của Project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        scriptText: { type: 'string' },
        scriptRelativePath: { type: 'string' },
        chunkCount: { type: 'integer' },
        overlapLines: { type: 'integer' },
      },
    },
  },
  {
    name: 'dps_test_run_workflow_mock',
    description:
      'Tự kiểm chứng E2E toàn bộ 3 bước Podcast trong sandbox bằng GraphWorkflowEngine thật và Mock Gateway (hoạt động ngay cả khi app chưa mở).',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string' },
        chunkCount: { type: 'integer' },
        includeHumanReview: { type: 'boolean' },
      },
    },
  },
  {
    name: 'dps_ui_capture_screenshot',
    description: 'Chụp ảnh màn hình cửa sổ Electron Daily Podcast Studio hiện tại để tự kiểm chứng giao diện.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dps_conversation_list',
    description:
      'Liệt kê các conversation của Project (Primary, hội thoại chính, và các phiên Batch từ ForEach).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        includeBatch: { type: 'boolean', default: true },
        search: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_conversation_get',
    description: 'Lấy metadata và toàn bộ lịch sử tin nhắn của một conversation theo conversationUid hoặc gatewayConversationKey.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        conversationUid: { type: 'string' },
        gatewayConversationKey: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_conversation_create',
    description: 'Tạo một conversation mới trong Project (tùy chọn đặt làm Primary).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        title: { type: 'string' },
        setPrimary: { type: 'boolean', default: false },
        model: { type: 'string' },
        reasoning: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
    },
  },
  {
    name: 'dps_conversation_send',
    description: 'Nhắn tiếp một lượt prompt vào conversation qua Web Gateway /v2/responses (hỗ trợ idempotencyKey).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        conversationUid: { type: 'string' },
        gatewayConversationKey: { type: 'string' },
        prompt: { type: 'string' },
        model: { type: 'string' },
        reasoning: { type: 'string', enum: ['low', 'medium', 'high'] },
        idempotencyKey: { type: 'string' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'dps_conversation_cancel',
    description: 'Hủy lượt gửi đang chạy trên một conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        conversationUid: { type: 'string' },
      },
      required: ['conversationUid'],
    },
  },
  {
    name: 'dps_conversation_set_primary',
    description: 'Đặt một conversation làm Primary Conversation mặc định của Project (kiểm tra expectedRevision).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        conversationUid: { type: 'string' },
        expectedRevision: { type: 'integer' },
      },
      required: ['conversationUid'],
    },
  },
  {
    name: 'dps_conversation_rename',
    description: 'Đổi tên hiển thị của một conversation trong Project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        conversationUid: { type: 'string' },
        title: { type: 'string' },
        expectedRevision: { type: 'integer' },
      },
      required: ['conversationUid', 'title'],
    },
  },
  {
    name: 'dps_conversation_delete',
    description: 'Xóa một conversation khỏi danh sách local của Project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        conversationUid: { type: 'string' },
      },
      required: ['conversationUid'],
    },
  },
  {
    name: 'dps_conversation_recover',
    description: 'Mở phiên Gateway mới kèm ngữ cảnh gần nhất khi phiên cũ hết hạn (CONVERSATION_EXPIRED).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        conversationUid: { type: 'string' },
        contextText: { type: 'string' },
        followUpPrompt: { type: 'string' },
        model: { type: 'string' },
        reasoning: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
      required: ['conversationUid'],
    },
  },
  {
    name: 'dps_notification_send',
    description:
      'Gửi thông báo tới người dùng qua hệ thống Notification dùng chung (In-app, OS Desktop, Telegram, Webhook). Không tự cướp focus UI.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Tiêu đề thông báo' },
        message: { type: 'string', description: 'Nội dung chi tiết thông báo' },
        level: {
          type: 'string',
          enum: ['info', 'success', 'warning', 'error'],
          description: 'Mức độ thông báo (mặc định info)',
        },
        channels: {
          type: 'array',
          items: { type: 'string', enum: ['in-app', 'os', 'telegram', 'webhook'] },
          description: 'Danh sách kênh phát tùy chọn (mặc định theo cấu hình mcp.agent)',
        },
        projectId: { type: 'string', description: 'Project ID liên quan (tùy chọn)' },
        dedupeKey: { type: 'string', description: 'Khóa chống gửi trùng lặp trong thời gian ngắn' },
        actionTarget: {
          type: 'object',
          properties: {
            projectId: { type: 'string' },
            surface: {
              type: 'string',
              enum: [
                'workflow',
                'conversations',
                'flows',
                'scenarios',
                'speech-profiles',
                'project-files',
                'settings',
              ],
            },
            instanceId: { type: 'string' },
            nodeId: { type: 'string' },
            conversationUid: { type: 'string' },
          },
          description: 'Đích điều hướng khi người dùng chủ động bấm vào thông báo',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'dps_notification_list',
    description: 'Lấy danh sách lịch sử thông báo và số lượng chưa đọc.',
    inputSchema: {
      type: 'object',
      properties: {
        unreadOnly: { type: 'boolean', description: 'Chỉ lấy các thông báo chưa đọc' },
        projectId: { type: 'string' },
        category: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'dps_notification_mark_read',
    description: 'Đánh dấu 1 hoặc toàn bộ thông báo là đã đọc.',
    inputSchema: {
      type: 'object',
      properties: {
        notificationId: { type: 'string' },
        markAll: { type: 'boolean' },
        projectId: { type: 'string' },
      },
    },
  },
  {
    name: 'dps_ui_inspect',
    description:
      'Kiểm tra DOM thật trên cửa sổ Electron (màn hình đang mở, số node/edge/handle React Flow, popover, console errors). Tùy chọn navigateTo để chuyển tab UI khi test.',
    inputSchema: {
      type: 'object',
      properties: {
        navigateTo: {
          type: 'string',
          enum: ['workflow', 'conversations', 'scenarios', 'project-files', 'settings'],
          description: 'Tùy chọn chuyển màn hình UI khi agent đang tự test giao diện',
        },
      },
    },
  },
];

const RPC_TOOL_MAP = {
  dps_get_system_status: 'getSystemStatus',
  dps_gateway_get_settings: 'getGatewaySettings',
  dps_gateway_save_settings: 'saveGatewaySettings',
  dps_gateway_check_health: 'checkGatewayHealth',
  dps_gateway_list_models: 'listGatewayModels',
  dps_speech_list_profiles: 'listSpeechProfiles',
  dps_speech_save_profile: 'saveSpeechProfile',
  dps_speech_delete_profile: 'deleteSpeechProfile',
  dps_speech_set_active_profile: 'setActiveSpeechProfile',
  dps_project_list: 'listProjects',
  dps_project_get_active: 'getActiveProject',
  dps_project_get: 'getProject',
  dps_project_create: 'createProject',
  dps_project_clone: 'cloneProject',
  dps_project_rename: 'renameProject',
  dps_project_save_settings: 'saveProjectSettings',
  dps_project_open: 'openProject',
  dps_project_close: 'closeProject',
  dps_project_list_files: 'listProjectFiles',
  dps_project_read_file: 'readProjectFile',
  dps_project_write_file: 'writeProjectFile',
  dps_scenario_list: 'listScenarios',
  dps_scenario_get: 'getScenario',
  dps_scenario_create: 'createScenario',
  dps_scenario_update: 'updateScenario',
  dps_scenario_archive: 'archiveScenario',
  dps_workflow_get_node_specs: 'getFlowNodeSpecs',
  dps_workflow_list_definitions: 'listWorkflowDefinitions',
  dps_workflow_get_draft: 'getWorkflowDraft',
  dps_workflow_save_draft: 'saveWorkflowDraft',
  dps_workflow_publish: 'publishWorkflow',
  dps_workflow_list_project_flows: 'listProjectFlows',
  dps_workflow_get_project_flow: 'getProjectFlow',
  dps_workflow_create_project_flow: 'createProjectFlow',
  dps_workflow_rename_project_flow: 'renameProjectFlow',
  dps_workflow_duplicate_project_flow: 'duplicateProjectFlow',
  dps_workflow_delete_project_flow: 'deleteProjectFlow',
  dps_workflow_save_project_flow: 'saveProjectFlow',
  dps_workflow_apply_library_flow: 'applyLibraryFlowToProject',
  dps_workflow_create_library_flow: 'createLibraryFlow',
  dps_workflow_update_library_flow: 'updateLibraryFlow',
  dps_workflow_duplicate_library_flow: 'duplicateLibraryFlow',
  dps_workflow_delete_library_flow: 'deleteLibraryFlow',
  dps_workflow_export_library_flows: 'exportLibraryFlows',
  dps_workflow_import_library_flows: 'importLibraryFlows',
  dps_workflow_save_project_as_library: 'saveProjectFlowToLibrary',
  dps_workflow_start: 'startWorkflow',
  dps_workflow_cancel: 'cancelWorkflow',
  dps_workflow_queue_list: 'getWorkflowQueue',
  dps_workflow_enqueue: 'enqueueWorkflowFlow',
  dps_workflow_queue_remove: 'removeWorkflowQueueItem',
  dps_workflow_queue_resume: 'resumeWorkflowQueue',
  dps_workflow_queue_clear: 'clearWorkflowQueue',
  dps_workflow_get_state: 'getWorkflowState',
  dps_workflow_get_latest: 'getLatestProjectWorkflowState',
  dps_workflow_get_logs: 'getWorkflowLogs',
  dps_workflow_complete_user_task: 'completeUserTask',
  dps_workflow_refine_review_image: 'refineHumanReviewImage',
  dps_workflow_select_review_image: 'selectHumanReviewImage',
  dps_workflow_retry_iteration: 'retryIteration',
  dps_workflow_retry_node: 'retryNode',
  dps_step_split_script: 'stepSplitScript',
  dps_test_run_workflow_mock: 'runWorkflowMock',
  dps_ui_capture_screenshot: 'captureScreenshot',
  dps_ui_inspect: 'inspectUiDom',
  dps_conversation_list: 'listConversations',
  dps_conversation_get: 'getConversation',
  dps_conversation_create: 'createConversation',
  dps_conversation_send: 'sendConversationMessage',
  dps_conversation_cancel: 'cancelConversationMessage',
  dps_conversation_set_primary: 'setPrimaryConversation',
  dps_conversation_rename: 'renameConversation',
  dps_conversation_delete: 'deleteConversation',
  dps_conversation_recover: 'recoverConversationContext',
  dps_notification_send: 'sendNotification',
  dps_notification_list: 'listNotifications',
  dps_notification_mark_read: 'markNotificationRead',
};

function createMcpServerHandler({ bridgeClient = new LocalMcpBridgeClient() } = {}) {
  async function executeTool(name, args = {}) {
    if (name === 'dps_test_run_workflow_mock' && !bridgeClient.isBridgeAvailable()) {
      const mockResult = await runWorkflowE2EMock(args);
      return {
        content: [{ type: 'text', text: JSON.stringify(mockResult, null, 2) }],
      };
    }

    if (
      name === 'dps_step_split_script' &&
      !bridgeClient.isBridgeAvailable() &&
      args.scriptText
    ) {
      const chunks = splitScriptIntoChunks(String(args.scriptText), {
        ...(Number(args.chunkCount) > 0 ? { chunkCount: Number(args.chunkCount) } : {}),
        overlapLines: Number(args.overlapLines) || 0,
        ...(Array.isArray(args.regexRules) ? { regexRules: args.regexRules } : {}),
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ chunks, totalChunks: chunks.length }, null, 2),
          },
        ],
      };
    }

    const rpcMethod = RPC_TOOL_MAP[name];
    if (!rpcMethod) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Không hỗ trợ MCP tool "${name}".` }],
      };
    }

    const result = await bridgeClient.callRpc(rpcMethod, args);

    if (name === 'dps_ui_capture_screenshot' && result?.data) {
      return {
        content: [
          {
            type: 'image',
            data: result.data,
            mimeType: result.mimeType || 'image/png',
          },
          {
            type: 'text',
            text: JSON.stringify({
              width: result.width,
              height: result.height,
              mimeType: result.mimeType || 'image/png',
            }),
          },
        ],
      };
    }

    return {
      content: [
        {
          type: 'text',
          text:
            typeof result === 'string'
              ? result
              : JSON.stringify(result ?? null, null, 2),
        },
      ],
    };
  }

  async function handleJsonRpcMessage(message) {
    if (!message || typeof message !== 'object') return null;

    const { id, method, params = {} } = message;
    const hasId = id !== undefined && id !== null;

    if (method && method.startsWith('notifications/')) {
      return null;
    }

    try {
      let result;

      switch (method) {
        case 'initialize':
          result = {
            protocolVersion: params.protocolVersion || SUPPORTED_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: SERVER_INFO,
          };
          break;

        case 'ping':
          result = {};
          break;

        case 'tools/list':
          result = { tools: TOOLS };
          break;

        case 'tools/call': {
          const toolName = String(params.name || '').trim();
          const toolArgs = params.arguments || {};
          try {
            result = await executeTool(toolName, toolArgs);
          } catch (toolError) {
            result = {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: `[${toolError.code || 'TOOL_ERROR'}] ${toolError.message || String(toolError)}`,
                },
              ],
            };
          }
          break;
        }

        default:
          if (!hasId) return null;
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32601,
              message: `Method not found: ${method}`,
            },
          };
      }

      if (!hasId) return null;
      return {
        jsonrpc: '2.0',
        id,
        result,
      };
    } catch (error) {
      if (!hasId) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: error.message || String(error),
        },
      };
    }
  }

  return {
    tools: TOOLS,
    executeTool,
    handleJsonRpcMessage,
  };
}

function startStdioTransport() {
  const { handleJsonRpcMessage } = createMcpServerHandler();
  let buffer = '';

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch (parseErr) {
        process.stdout.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: `Parse error: ${parseErr.message}` },
          })}\n`,
        );
        continue;
      }

      void handleJsonRpcMessage(parsed).then((response) => {
        if (response) {
          process.stdout.write(`${JSON.stringify(response)}\n`);
        }
      });
    }
  });

  process.stdin.resume();
}

if (require.main === module) {
  startStdioTransport();
}

module.exports = {
  TOOLS,
  RPC_TOOL_MAP,
  createMcpServerHandler,
  startStdioTransport,
};
