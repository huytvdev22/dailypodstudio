'use strict';

const { TASK_TYPES } = require('../task-executors/constants.cjs');

const FLOW_NODE_CATEGORIES = Object.freeze({
  PODCAST: 'podcast',
  LOGIC: 'logic',
  OUTPUT: 'output',
});

const FLOW_NODE_TYPES = Object.freeze({
  START: 'flow.start',
  VARIABLE: 'flow.variable',
  TEMPLATE: 'flow.template',
  EVALUATE: 'flow.evaluate',
  CONDITION: 'flow.condition',
  FOR_EACH: 'flow.for-each',
  COLLECT: 'flow.collect',
  HUMAN_REVIEW: 'flow.human-review',
  DISPLAY: 'flow.display',
  NOTIFY: 'flow.notify',
  NOTE: 'flow.note',
  JSON_EXTRACT: 'flow.json-extract',
  FILE_READ: 'flow.file-read',
  FILE_WRITE: 'flow.file-write',
  SPEAKER_SPLIT: 'flow.speaker-split',
  SCENARIO: 'podcast.scenario',
  SEND_PROMPT: 'podcast.send-prompt',
  CHAT_SESSION: 'podcast.chat-session',
  SCRIPT_SPLIT: 'podcast.script-split',
  SUBTITLE_MERGE: 'podcast.subtitle-merge',
  JSON_TO_SRT: 'podcast.json-to-srt',
  CAPCUT_PARSER: 'podcast.capcut-parser',
  SRT_VALIDATE: 'podcast.srt-validate',
  TIMESTAMP_REVIEW: 'podcast.timestamp-review',
  TTS_CHUNK: 'podcast.tts-chunk',
  IMAGE_GENERATE: 'podcast.image-generate',
});

/**
 * 4 block Control Flow giữ 2 cổng output điều hướng thay vì chỉ 1 cổng `out`.
 */
const BRANCHING_OUTPUT_PORTS = Object.freeze({
  [FLOW_NODE_TYPES.CONDITION]: new Set(['true', 'false']),
  [FLOW_NODE_TYPES.HUMAN_REVIEW]: new Set(['approved', 'rejected']),
  [FLOW_NODE_TYPES.FOR_EACH]: new Set(['item', 'done']),
  [FLOW_NODE_TYPES.SRT_VALIDATE]: new Set(['valid', 'invalid']),
});

/**
 * Single Source of Truth cho 26 Block I/O Specs (V2 Unified Ports + Output Schema + Legacy V1 Compat).
 */
const BLOCK_IO_SPECS = Object.freeze({
  [FLOW_NODE_TYPES.START]: {
    type: FLOW_NODE_TYPES.START,
    label: 'Start',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Điểm khởi đầu và khai báo biến đầu vào của Flow.',
    inputs: [],
    outputs: ['out'],
    legacyInputs: [],
    legacyOutputs: ['trigger', 'variables'],
    primaryInput: null,
    primaryOutput: 'variables',
    taskType: null,
    inputFields: [],
    outputSchema: [
      { key: 'variables', label: 'variables (Toàn bộ biến Start)', type: 'object' },
      { key: 'trigger', label: 'trigger', type: 'boolean' },
    ],
  },
  [FLOW_NODE_TYPES.VARIABLE]: {
    type: FLOW_NODE_TYPES.VARIABLE,
    label: 'Variable',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Tạo, gán hoặc đọc biến dùng chung trong Flow.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'value'],
    legacyOutputs: ['value'],
    primaryInput: 'value',
    primaryOutput: 'value',
    taskType: null,
    inputFields: [
      { key: 'value', label: 'Giá trị biến (value)', valueType: 'any' },
    ],
    outputSchema: [
      { key: 'value', label: 'value (Giá trị biến)', type: 'any' },
    ],
  },
  [FLOW_NODE_TYPES.TEMPLATE]: {
    type: FLOW_NODE_TYPES.TEMPLATE,
    label: 'Template',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Format chuỗi bằng cú pháp {{data.field}} hoặc {{vars.name}}.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'data'],
    legacyOutputs: ['text'],
    primaryInput: 'data',
    primaryOutput: 'text',
    taskType: null,
    inputFields: [
      { key: 'data', label: 'Dữ liệu đầu vào (data)', valueType: 'any' },
    ],
    outputSchema: [
      { key: 'text', label: 'text (Văn bản sau render)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.EVALUATE]: {
    type: FLOW_NODE_TYPES.EVALUATE,
    label: 'Evaluate',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Biến đổi dữ liệu bằng biểu thức JS thuần trong sandbox.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'data'],
    legacyOutputs: ['result'],
    primaryInput: 'data',
    primaryOutput: 'result',
    taskType: null,
    inputFields: [
      { key: 'data', label: 'Dữ liệu đầu vào (data)', valueType: 'any' },
    ],
    outputSchema: [
      { key: 'result', label: 'result (Kết quả biểu thức)', type: 'any' },
    ],
  },
  [FLOW_NODE_TYPES.CONDITION]: {
    type: FLOW_NODE_TYPES.CONDITION,
    label: 'Condition (If)',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Rẽ nhánh luồng sang cổng true hoặc false.',
    inputs: ['in'],
    outputs: ['true', 'false'],
    legacyInputs: ['trigger', 'data'],
    legacyOutputs: ['true', 'false'],
    primaryInput: 'data',
    primaryOutput: 'true',
    taskType: null,
    inputFields: [
      { key: 'data', label: 'Dữ liệu kiểm tra (data)', valueType: 'any' },
    ],
    outputSchema: [
      { key: 'true', label: 'true (Payload khi đúng)', type: 'any' },
      { key: 'false', label: 'false (Payload khi sai)', type: 'any' },
    ],
  },
  [FLOW_NODE_TYPES.FOR_EACH]: {
    type: FLOW_NODE_TYPES.FOR_EACH,
    label: 'ForEach',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Lặp qua mảng hoặc chuỗi danh sách (dấu phẩy , / xuống dòng).',
    inputs: ['in'],
    outputs: ['item', 'done'],
    legacyInputs: ['trigger', 'items'],
    legacyOutputs: ['item', 'done'],
    primaryInput: 'items',
    primaryOutput: 'done',
    taskType: null,
    inputFields: [
      { key: 'items', label: 'Danh sách lặp (items)', valueType: 'array' },
    ],
    outputSchema: [
      { key: 'item', label: 'item (Phần tử hiện tại)', type: 'any' },
      { key: 'index', label: 'index (Chỉ số 0-based)', type: 'number' },
      {
        key: 'done',
        label: 'done (Tổng kết khi lặp xong)',
        type: 'object',
        children: [
          { key: 'results', label: 'results', type: 'array' },
          { key: 'total', label: 'total', type: 'number' },
          { key: 'completedCount', label: 'completedCount', type: 'number' },
          { key: 'failedCount', label: 'failedCount', type: 'number' },
        ],
      },
    ],
  },
  [FLOW_NODE_TYPES.COLLECT]: {
    type: FLOW_NODE_TYPES.COLLECT,
    label: 'Collect',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Gom kết quả từng lượt trong ForEach thành một mảng sạch theo đúng thứ tự.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['item'],
    legacyOutputs: ['list'],
    primaryInput: 'item',
    primaryOutput: 'list',
    taskType: null,
    inputFields: [
      { key: 'item', label: 'Mục cần gom (item)', valueType: 'any' },
    ],
    outputSchema: [
      { key: 'list', label: 'list (Mảng kết quả đã gom)', type: 'array' },
    ],
  },
  [FLOW_NODE_TYPES.HUMAN_REVIEW]: {
    type: FLOW_NODE_TYPES.HUMAN_REVIEW,
    label: 'Human Review',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Tạm dừng chờ người dùng duyệt, sửa hoặc trả lại.',
    inputs: ['in'],
    outputs: ['approved', 'rejected'],
    legacyInputs: ['trigger', 'data', 'conversationKey'],
    legacyOutputs: ['approved', 'rejected'],
    primaryInput: 'data',
    primaryOutput: 'approved',
    taskType: null,
    inputFields: [
      { key: 'data', label: 'Dữ liệu cần duyệt (data)', valueType: 'any' },
      { key: 'conversationKey', label: 'Hội thoại đính kèm (conversationKey/URL)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'approved', label: 'approved (Dữ liệu đã duyệt)', type: 'any' },
      { key: 'rejected', label: 'rejected (Dữ liệu khi trả lại)', type: 'any' },
      { key: 'feedback', label: 'feedback (Nhận xét người duyệt)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.DISPLAY]: {
    type: FLOW_NODE_TYPES.DISPLAY,
    label: 'Display',
    category: FLOW_NODE_CATEGORIES.OUTPUT,
    description: 'Hiển thị trực tiếp văn bản, JSON hoặc danh sách audio ngay trên card.',
    inputs: ['in'],
    outputs: [],
    legacyInputs: ['data'],
    legacyOutputs: [],
    primaryInput: 'data',
    primaryOutput: null,
    taskType: null,
    inputFields: [
      { key: 'data', label: 'Dữ liệu hiển thị (data)', valueType: 'any' },
    ],
    outputSchema: [],
  },
  [FLOW_NODE_TYPES.NOTIFY]: {
    type: FLOW_NODE_TYPES.NOTIFY,
    label: 'Notify',
    category: FLOW_NODE_CATEGORIES.OUTPUT,
    description:
      'Gửi thông báo tới In-app, OS Desktop, Telegram hoặc Webhook (hỗ trợ template {{data}}, {{vars}}).',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'data'],
    legacyOutputs: ['done'],
    primaryInput: 'data',
    primaryOutput: 'done',
    taskType: null,
    inputFields: [
      { key: 'data', label: 'Dữ liệu thông báo (data)', valueType: 'any' },
    ],
    outputSchema: [
      {
        key: 'done',
        label: 'done (Kết quả gửi thông báo)',
        type: 'object',
        children: [
          { key: 'notificationId', label: 'notificationId', type: 'string' },
          { key: 'delivered', label: 'delivered', type: 'boolean' },
          { key: 'hasFailures', label: 'hasFailures', type: 'boolean' },
          { key: 'data', label: 'data', type: 'any' },
        ],
      },
    ],
  },
  [FLOW_NODE_TYPES.NOTE]: {
    type: FLOW_NODE_TYPES.NOTE,
    label: 'Note',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Ghi chú trực quan trên Flow Canvas (không thực thi).',
    inputs: [],
    outputs: [],
    legacyInputs: [],
    legacyOutputs: [],
    primaryInput: null,
    primaryOutput: null,
    taskType: null,
    inputFields: [],
    outputSchema: [],
  },
  [FLOW_NODE_TYPES.JSON_EXTRACT]: {
    type: FLOW_NODE_TYPES.JSON_EXTRACT,
    label: 'JSON Extract',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Tách các thuộc tính từ JSON đầu vào thành các trường Output.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['data'],
    legacyOutputs: ['json'],
    primaryInput: 'data',
    primaryOutput: 'json',
    taskType: null,
    inputFields: [
      { key: 'data', label: 'Dữ liệu JSON nguồn (data)', valueType: 'any' },
    ],
    outputSchema: [
      { key: 'json', label: 'json (Object gốc)', type: 'object' },
    ],
  },
  [FLOW_NODE_TYPES.FILE_READ]: {
    type: FLOW_NODE_TYPES.FILE_READ,
    label: 'Read File',
    category: FLOW_NODE_CATEGORIES.LOGIC,
    description: 'Đọc tệp văn bản (.srt, .txt, .md, .json) trong thư mục dự án, giữ nguyên dấu xuống dòng.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'path'],
    legacyOutputs: ['content', 'path', 'fileName', 'stem'],
    primaryInput: 'path',
    primaryOutput: 'content',
    taskType: null,
    inputFields: [
      { key: 'path', label: 'Đường dẫn tệp (path)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'content', label: 'content (Nội dung tệp)', type: 'string' },
      { key: 'path', label: 'path (Đường dẫn tương đối)', type: 'string' },
      { key: 'fileName', label: 'fileName (Tên tệp)', type: 'string' },
      { key: 'stem', label: 'stem (Tên không đuôi)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.FILE_WRITE]: {
    type: FLOW_NODE_TYPES.FILE_WRITE,
    label: 'Write File',
    category: FLOW_NODE_CATEGORIES.OUTPUT,
    description: 'Ghi nội dung văn bản ra tệp trong thư mục dự án (hỗ trợ template {{item}}).',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'content', 'path'],
    legacyOutputs: ['path', 'fileName', 'written', 'content'],
    primaryInput: 'content',
    primaryOutput: 'path',
    taskType: null,
    inputFields: [
      { key: 'content', label: 'Nội dung ghi (content)', valueType: 'string' },
      { key: 'path', label: 'Đường dẫn đích (path)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'path', label: 'path (Đường dẫn đã ghi)', type: 'string' },
      { key: 'fileName', label: 'fileName (Tên tệp)', type: 'string' },
      { key: 'written', label: 'written (Đã ghi hay bỏ qua)', type: 'boolean' },
      { key: 'content', label: 'content (Nội dung đã ghi)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.SCENARIO]: {
    type: FLOW_NODE_TYPES.SCENARIO,
    label: 'Run Scenario',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Chạy kịch bản prompt qua Web Gateway /v2/responses.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger'],
    legacyOutputs: ['script', 'conversationKey'],
    primaryInput: null,
    primaryOutput: 'script',
    taskType: TASK_TYPES.SCENARIO_EXECUTE,
    inputFields: [],
    outputSchema: [
      { key: 'script', label: 'script (Kết quả kịch bản / JSON)', type: 'any' },
      { key: 'conversationKey', label: 'conversationKey', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.SEND_PROMPT]: {
    type: FLOW_NODE_TYPES.SEND_PROMPT,
    label: 'Send Prompt',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Gửi prompt tự do qua Web Gateway /v2/responses để bắt đầu cuộc trò chuyện mới hoặc tiếp tục theo conversationUrl.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'prompt', 'conversationUrl', 'image'],
    legacyOutputs: ['response', 'conversationUrl', 'conversationKey'],
    primaryInput: 'prompt',
    primaryOutput: 'response',
    taskType: TASK_TYPES.PROMPT_SEND,
    inputFields: [
      { key: 'prompt', label: 'Prompt / Nội dung (prompt)', valueType: 'string' },
      { key: 'image', label: 'Ảnh tham chiếu (image)', valueType: 'image' },
      { key: 'conversationUrl', label: 'Conversation URL / Key', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'response', label: 'response (Văn bản hoặc JSON trả về)', type: 'any' },
      { key: 'conversationUrl', label: 'conversationUrl', type: 'string' },
      { key: 'conversationKey', label: 'conversationKey', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.CHAT_SESSION]: {
    type: FLOW_NODE_TYPES.CHAT_SESSION,
    label: 'Chat Session',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Điều phối Tab/Session AI Gateway (gom N lượt dùng chung 1 tab hoặc tách tab mới).',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'groupKey'],
    legacyOutputs: ['conversationKey', 'slotId', 'turnInTab'],
    primaryInput: 'groupKey',
    primaryOutput: 'conversationKey',
    taskType: null,
    inputFields: [
      { key: 'groupKey', label: 'Khóa gom nhóm (groupKey)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'conversationKey', label: 'conversationKey (Slot phiên)', type: 'object' },
      { key: 'slotId', label: 'slotId', type: 'string' },
      { key: 'turnInTab', label: 'turnInTab', type: 'number' },
    ],
  },
  [FLOW_NODE_TYPES.SCRIPT_SPLIT]: {
    type: FLOW_NODE_TYPES.SCRIPT_SPLIT,
    label: 'Split Script',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Chia kịch bản thành các đoạn audio chunks hợp lệ.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'script'],
    legacyOutputs: ['chunks', 'totalChunks'],
    primaryInput: 'script',
    primaryOutput: 'chunks',
    taskType: TASK_TYPES.SCRIPT_SPLIT,
    inputFields: [
      { key: 'script', label: 'Kịch bản đầu vào (script)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'chunks', label: 'chunks (Danh sách đoạn audio)', type: 'array' },
      { key: 'totalChunks', label: 'totalChunks (Tổng số chunk)', type: 'number' },
    ],
  },
  [FLOW_NODE_TYPES.SPEAKER_SPLIT]: {
    type: FLOW_NODE_TYPES.SPEAKER_SPLIT,
    label: 'Split by Speaker',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Tách văn bản theo lượt nhân vật (Speaker), hỗ trợ Max Chars và xuất danh sách (list) cùng chuỗi dòng template (csv).',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'text'],
    legacyOutputs: ['list', 'csv'],
    primaryInput: 'text',
    primaryOutput: 'csv',
    taskType: null,
    inputFields: [
      { key: 'text', label: 'Văn bản đầu vào (text)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'list', label: 'list (Mảng phần tử đã tách)', type: 'array' },
      { key: 'csv', label: 'csv (Chuỗi các dòng template)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.SUBTITLE_MERGE]: {
    type: FLOW_NODE_TYPES.SUBTITLE_MERGE,
    label: 'Merge Subtitles',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Gộp các dòng phụ đề JSON theo Soft/Hard Limit (Max Time 7000ms, Max Gap 750ms).',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'transcript'],
    legacyOutputs: ['result', 'segments', 'srt'],
    primaryInput: 'transcript',
    primaryOutput: 'result',
    taskType: null,
    inputFields: [
      { key: 'transcript', label: 'Transcript / JSON gốc (transcript)', valueType: 'any' },
    ],
    outputSchema: [
      {
        key: 'result',
        label: 'result (JSON corrected_transcript)',
        type: 'object',
        children: [
          { key: 'corrected_transcript', label: 'corrected_transcript', type: 'array' },
        ],
      },
      { key: 'segments', label: 'segments (Mảng dòng phụ đề)', type: 'array' },
      { key: 'srt', label: 'srt (Nội dung SRT)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.JSON_TO_SRT]: {
    type: FLOW_NODE_TYPES.JSON_TO_SRT,
    label: 'JSON to SRT',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Chuyển JSON phụ đề (như từ Merge Subtitles) sang chuẩn .srt và tùy chọn nối liền thời gian (trừ 10ms).',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'json'],
    legacyOutputs: ['srt'],
    primaryInput: 'json',
    primaryOutput: 'srt',
    taskType: null,
    inputFields: [
      { key: 'json', label: 'JSON phụ đề (json)', valueType: 'any' },
    ],
    outputSchema: [
      { key: 'srt', label: 'srt (Nội dung phụ đề SRT)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.CAPCUT_PARSER]: {
    type: FLOW_NODE_TYPES.CAPCUT_PARSER,
    label: 'CapCut Parser',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Trích xuất phụ đề SRT cụm câu (Phrase) và từng chữ (Word-level) từ dự án CapCut trên máy.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger'],
    legacyOutputs: ['phraseSrt', 'wordSrt'],
    primaryInput: null,
    primaryOutput: 'phraseSrt',
    taskType: null,
    inputFields: [
      { key: 'draftName', label: 'Dự án CapCut (draftName)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'phraseSrt', label: 'phraseSrt (SRT cụm câu)', type: 'string' },
      { key: 'wordSrt', label: 'wordSrt (SRT từng chữ)', type: 'string' },
    ],
  },
  [FLOW_NODE_TYPES.SRT_VALIDATE]: {
    type: FLOW_NODE_TYPES.SRT_VALIDATE,
    label: 'Validate SRT',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Kiểm tra lỗi định dạng, logic, chồng lấn và đối chiếu timeline SRT gốc; hỗ trợ tự sửa (Auto-fix) và rẽ nhánh valid/invalid.',
    inputs: ['in'],
    outputs: ['valid', 'invalid'],
    legacyInputs: ['trigger', 'srt', 'refSrt', 'filePath'],
    legacyOutputs: ['valid', 'invalid', 'srt', 'report'],
    primaryInput: 'srt',
    primaryOutput: 'valid',
    taskType: null,
    inputFields: [
      { key: 'srt', label: 'Nội dung SRT cần kiểm (srt)', valueType: 'string' },
      { key: 'refSrt', label: 'SRT gốc đối chiếu (refSrt)', valueType: 'string' },
      { key: 'filePath', label: 'Hoặc đường dẫn tệp SRT (filePath)', valueType: 'string' },
    ],
    outputSchema: [
      { key: 'valid', label: 'valid (SRT khi hợp lệ)', type: 'string' },
      { key: 'invalid', label: 'invalid (Báo cáo khi có lỗi)', type: 'object' },
      { key: 'srt', label: 'srt (SRT sau xử lý)', type: 'string' },
      { key: 'report', label: 'report (Báo cáo chi tiết)', type: 'object' },
    ],
  },
  [FLOW_NODE_TYPES.TIMESTAMP_REVIEW]: {
    type: FLOW_NODE_TYPES.TIMESTAMP_REVIEW,
    label: 'Timestamp Review',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Nghe kiểm tra nhanh các mốc timestamp kèm đệm trước/sau vài giây, đánh dấu Đúng/Sai/Bỏ qua + ghi chú và xuất JSON kết quả.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'items', 'audioPath'],
    legacyOutputs: ['result', 'items', 'flagged', 'okItems', 'summary'],
    primaryInput: 'items',
    primaryOutput: 'result',
    taskType: null,
    inputFields: [
      { key: 'items', label: 'Danh sách timestamp JSON (items)', valueType: 'any' },
      { key: 'audioPath', label: 'Tệp audio / video đối chiếu (audioPath)', valueType: 'string' },
    ],
    outputSchema: [
      {
        key: 'result',
        label: 'result (Báo cáo review tổng hợp)',
        type: 'object',
        children: [
          { key: 'items', label: 'items', type: 'array' },
          { key: 'flagged', label: 'flagged (Các mục đánh dấu Sai)', type: 'array' },
          { key: 'okItems', label: 'okItems (Các mục Đúng)', type: 'array' },
          { key: 'summary', label: 'summary', type: 'object' },
          { key: 'audioPath', label: 'audioPath', type: 'string' },
          { key: 'feedback', label: 'feedback', type: 'string' },
        ],
      },
      { key: 'items', label: 'items (Toàn bộ mốc kèm trạng thái)', type: 'array' },
      { key: 'flagged', label: 'flagged (Chỉ các mốc đánh dấu Sai)', type: 'array' },
      { key: 'okItems', label: 'okItems (Chỉ các mốc Đúng)', type: 'array' },
      {
        key: 'summary',
        label: 'summary (Thống kê kết quả)',
        type: 'object',
        children: [
          { key: 'total', label: 'total', type: 'number' },
          { key: 'okCount', label: 'okCount', type: 'number' },
          { key: 'issueCount', label: 'issueCount', type: 'number' },
          { key: 'skipCount', label: 'skipCount', type: 'number' },
          { key: 'pendingCount', label: 'pendingCount', type: 'number' },
        ],
      },
    ],
  },
  [FLOW_NODE_TYPES.TTS_CHUNK]: {
    type: FLOW_NODE_TYPES.TTS_CHUNK,
    label: 'Generate Audio Chunk',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description: 'Sinh file WAV từ 1 chunk hội thoại qua Gateway TTS.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'chunk'],
    legacyOutputs: ['audio'],
    primaryInput: 'chunk',
    primaryOutput: 'audio',
    taskType: TASK_TYPES.AUDIO_GENERATE_CHUNK,
    inputFields: [
      { key: 'chunk', label: 'Chunk hội thoại (chunk)', valueType: 'any' },
    ],
    outputSchema: [
      {
        key: 'audio',
        label: 'audio (Asset WAV vừa tạo)',
        type: 'object',
        children: [
          { key: 'relativePath', label: 'relativePath', type: 'string' },
          { key: 'fileName', label: 'fileName', type: 'string' },
          { key: 'duration', label: 'duration', type: 'number' },
          { key: 'segmentId', label: 'segmentId', type: 'number' },
        ],
      },
    ],
  },
  [FLOW_NODE_TYPES.IMAGE_GENERATE]: {
    type: FLOW_NODE_TYPES.IMAGE_GENERATE,
    label: 'Generate Image',
    category: FLOW_NODE_CATEGORIES.PODCAST,
    description:
      'Tạo hoặc chỉnh sửa ảnh qua Gemini Web API (/v1/images/generations & /v1/images/edits) và lưu vào thư mục dự án.',
    inputs: ['in'],
    outputs: ['out'],
    legacyInputs: ['trigger', 'prompt', 'image', 'path', 'conversationKey'],
    legacyOutputs: ['image', 'path', 'conversationUrl'],
    primaryInput: 'prompt',
    primaryOutput: 'image',
    taskType: TASK_TYPES.IMAGE_GENERATE,
    inputFields: [
      { key: 'prompt', label: 'Prompt tạo ảnh (prompt)', valueType: 'string' },
      { key: 'image', label: 'Ảnh tham chiếu / sửa (image)', valueType: 'image' },
      { key: 'path', label: 'Đường dẫn lưu tệp (path)', valueType: 'string' },
      { key: 'conversationKey', label: 'Hội thoại tiếp nối (conversationKey/URL)', valueType: 'string' },
    ],
    outputSchema: [
      {
        key: 'image',
        label: 'image (Asset ảnh vừa tạo)',
        type: 'object',
        children: [
          { key: 'relativePath', label: 'relativePath', type: 'string' },
          { key: 'fileName', label: 'fileName', type: 'string' },
          { key: 'mimeType', label: 'mimeType', type: 'string' },
          { key: 'conversationUrl', label: 'conversationUrl', type: 'string' },
          { key: 'conversationKey', label: 'conversationKey', type: 'string' },
        ],
      },
      { key: 'path', label: 'path (Đường dẫn ảnh)', type: 'string' },
      { key: 'conversationUrl', label: 'conversationUrl', type: 'string' },
    ],
  },
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepClone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function getBlockIoSpec(nodeType) {
  return BLOCK_IO_SPECS[nodeType] || null;
}

/**
 * Xây dựng schema output động cho từng block (hỗ trợ Start variables, JSON Extract fields).
 */
function getBlockOutputSchema(node) {
  if (!node || !node.type) return [];
  const spec = getBlockIoSpec(node.type);
  if (!spec) return [];

  const baseSchema = Array.isArray(spec.outputSchema)
    ? spec.outputSchema.map((item) => ({ ...item }))
    : [];

  if (node.type === FLOW_NODE_TYPES.START && isPlainObject(node.data?.variables)) {
    const varKeys = Object.keys(node.data.variables)
      .map((k) => String(k || '').trim())
      .filter(Boolean);
    const dynamicEntries = varKeys.map((key) => ({
      key,
      label: `${key} (Biến Start)`,
      type: 'any',
    }));
    const varChildren = varKeys.map((key) => ({
      key,
      label: key,
      type: 'any',
    }));
    const updatedBase = baseSchema.map((entry) =>
      entry.key === 'variables' ? { ...entry, children: varChildren } : entry,
    );
    return [...dynamicEntries, ...updatedBase];
  }

  if (
    node.type === FLOW_NODE_TYPES.JSON_EXTRACT &&
    Array.isArray(node.data?.extractFields)
  ) {
    const dynamicEntries = node.data.extractFields
      .map((f) => String(f?.key || '').trim())
      .filter(Boolean)
      .map((key) => ({
        key,
        label: `${key} (Extracted)`,
        type: 'any',
      }));
    return [...baseSchema, ...dynamicEntries];
  }

  return baseSchema;
}

/**
 * Đọc giá trị theo đường dẫn kiểu JS/JSON (`a.b[0].c` hoặc `['a.b']`), trả `{ found, value }`.
 */
function readValueAtPath(rootValue, rawPath) {
  const pathText = String(rawPath || '').trim();
  if (!pathText) {
    return { found: true, value: rootValue };
  }

  const tokens = [];
  const tokenRegex =
    /([^.[\]]+)|\[(\d+|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\]/g;
  let match;
  while ((match = tokenRegex.exec(pathText)) !== null) {
    if (match[1] !== undefined) {
      tokens.push(match[1]);
    } else if (match[2] !== undefined) {
      const inner = match[2];
      if (/^\d+$/.test(inner)) {
        tokens.push(Number(inner));
      } else {
        tokens.push(inner.slice(1, -1).replace(/\\(.)/g, '$1'));
      }
    }
  }

  if (tokens.length === 0) {
    return { found: false, value: undefined };
  }

  let cursor = rootValue;
  for (const token of tokens) {
    if (cursor === null || cursor === undefined) {
      return { found: false, value: undefined };
    }
    if (typeof cursor === 'string') {
      const trimmed = cursor.trim();
      if (
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ) {
        try {
          cursor = JSON.parse(trimmed);
        } catch {
          return { found: false, value: undefined };
        }
      }
    }
    if (Array.isArray(cursor)) {
      if (typeof token === 'number' || /^\d+$/.test(String(token))) {
        const idx = Number(token);
        if (idx >= 0 && idx < cursor.length) {
          cursor = cursor[idx];
          continue;
        }
      }
      return { found: false, value: undefined };
    }
    if (typeof cursor === 'object') {
      const key = String(token);
      if (Object.prototype.hasOwnProperty.call(cursor, key)) {
        cursor = cursor[key];
        continue;
      }
      return { found: false, value: undefined };
    }
    return { found: false, value: undefined };
  }

  return { found: true, value: cursor };
}

function parseDateTimeInputValue(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  if (rawValue instanceof Date) {
    return Number.isNaN(rawValue.getTime()) ? null : rawValue;
  }
  const str = String(rawValue).trim();
  if (!str) return null;

  // YYYY-MM-DD -> parse theo giờ địa phương để tránh lệch ngày do UTC midnight
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const parsed = new Date(year, month - 1, day, 0, 0, 0, 0);
    if (
      parsed.getFullYear() === year &&
      parsed.getMonth() === month - 1 &&
      parsed.getDate() === day
    ) {
      return parsed;
    }
    return null;
  }

  // YYYY-MM-DDTHH:mm hoặc YYYY-MM-DDTHH:mm:ss (không có Z/offset) -> local time
  const localDateTimeMatch = str.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (localDateTimeMatch) {
    const year = Number(localDateTimeMatch[1]);
    const month = Number(localDateTimeMatch[2]);
    const day = Number(localDateTimeMatch[3]);
    const hours = Number(localDateTimeMatch[4]);
    const minutes = Number(localDateTimeMatch[5]);
    const seconds = Number(localDateTimeMatch[6] || 0);
    const parsed = new Date(year, month - 1, day, hours, minutes, seconds, 0);
    if (
      parsed.getFullYear() === year &&
      parsed.getMonth() === month - 1 &&
      parsed.getDate() === day
    ) {
      return parsed;
    }
    return null;
  }

  // HH:mm hoặc HH:mm:ss -> gán vào ngày hôm nay theo giờ địa phương
  const timeOnlyMatch = str.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (timeOnlyMatch) {
    const hours = Number(timeOnlyMatch[1]);
    const minutes = Number(timeOnlyMatch[2]);
    const seconds = Number(timeOnlyMatch[3] || 0);
    if (hours <= 23 && minutes <= 59 && seconds <= 59) {
      const now = new Date();
      return new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        hours,
        minutes,
        seconds,
        0,
      );
    }
    return null;
  }

  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function formatDateTimePreset(format = 'DD/MM/YYYY', date = new Date()) {
  const pad = (num) => String(num).padStart(2, '0');
  const day = pad(date.getDate());
  const month = pad(date.getMonth() + 1);
  const year = String(date.getFullYear());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());

  switch (String(format || '').trim()) {
    case 'YYYY-MM-DD':
      return `${year}-${month}-${day}`;
    case 'DD/MM/YYYY HH:mm':
      return `${day}/${month}/${year} ${hours}:${minutes}`;
    case 'HH:mm':
      return `${hours}:${minutes}`;
    case 'ISO':
      return date.toISOString();
    case 'DD/MM/YYYY':
    default:
      return `${day}/${month}/${year}`;
  }
}

function resolveDateTimeBindingValue(binding, fallbackDate = new Date()) {
  const format = binding?.dateFormat || 'DD/MM/YYYY';
  const parsed = parseDateTimeInputValue(binding?.value);
  return formatDateTimePreset(format, parsed || fallbackDate);
}

/**
 * Trích xuất giá trị chính từ output object của một block khi nối dây chuẩn `out -> in` (hoặc port nhánh).
 */
function getPrimaryOutputValue(
  nodeType,
  sourceOutput,
  sourceHandle = 'out',
  nodeData = null,
) {
  if (!isPlainObject(sourceOutput)) return sourceOutput;
  const handle = String(sourceHandle || '').trim();

  // Nếu handle là tên cụ thể đã tồn tại trong sourceOutput (như V1 hoặc branch port `true`/`false`/`approved`/`valid`), lấy trực tiếp
  if (
    handle &&
    handle !== 'out' &&
    handle !== 'output' &&
    Object.prototype.hasOwnProperty.call(sourceOutput, handle)
  ) {
    return sourceOutput[handle];
  }

  // Trường hợp đặc thù: ForEach khi chạy từng iteration trong `localOutputs`
  if (nodeType === FLOW_NODE_TYPES.FOR_EACH && handle === 'item') {
    return Object.prototype.hasOwnProperty.call(sourceOutput, 'item')
      ? sourceOutput.item
      : sourceOutput;
  }

  const spec = getBlockIoSpec(nodeType);
  if (spec?.primaryOutput && Object.prototype.hasOwnProperty.call(sourceOutput, spec.primaryOutput)) {
    return sourceOutput[spec.primaryOutput];
  }

  // Fallback theo thứ tự ưu tiên nếu node có key đầu tiên hợp lý
  if (nodeType === FLOW_NODE_TYPES.START) {
    if (isPlainObject(sourceOutput.variables)) {
      return sourceOutput.variables;
    }
    return sourceOutput;
  }

  if (nodeType === FLOW_NODE_TYPES.SRT_VALIDATE) {
    if (handle === 'invalid') return sourceOutput.invalid ?? sourceOutput.report;
    if (handle === 'valid') return sourceOutput.valid ?? sourceOutput.srt;
    return sourceOutput.valid ?? sourceOutput.srt ?? sourceOutput.report;
  }

  if (nodeType === FLOW_NODE_TYPES.JSON_EXTRACT && isPlainObject(nodeData)) {
    return sourceOutput.json ?? sourceOutput;
  }

  const keys = Object.keys(sourceOutput);
  if (keys.length === 1) return sourceOutput[keys[0]];
  return sourceOutput;
}

/**
 * Giải một UnifiedFieldBinding ở runtime.
 * Trả `{ handled: boolean, value: any }`.
 */
function resolveUnifiedFieldBinding(binding, ctx = {}) {
  if (!isPlainObject(binding) || !binding.mode) {
    return { handled: false, value: undefined };
  }

  const mode = String(binding.mode || '').trim().toLowerCase();
  const {
    runtimeState = {},
    localOutputs = null,
    scope = {},
    fallbackValue = undefined,
    nodeMap = null,
  } = ctx;

  if (mode === 'string' || mode === 'file') {
    if (binding.value === undefined || binding.value === null) {
      return { handled: false, value: undefined };
    }
    return { handled: true, value: String(binding.value) };
  }

  if (mode === 'number') {
    if (binding.value === undefined || binding.value === null || String(binding.value).trim() === '') {
      return { handled: true, value: undefined };
    }
    const num = Number(binding.value);
    return { handled: true, value: Number.isFinite(num) ? num : binding.value };
  }

  if (mode === 'boolean') {
    if (typeof binding.value === 'boolean') {
      return { handled: true, value: binding.value };
    }
    return {
      handled: true,
      value: String(binding.value ?? '').trim().toLowerCase() === 'true',
    };
  }

  if (mode === 'variable') {
    const varName = String(binding.variableName || '').trim();
    const vars = runtimeState.variables || {};
    if (varName && Object.prototype.hasOwnProperty.call(vars, varName)) {
      return { handled: true, value: deepClone(vars[varName]) };
    }
    return { handled: true, value: undefined };
  }

  if (mode === 'datetime') {
    return {
      handled: true,
      value: resolveDateTimeBindingValue(binding),
    };
  }

  if (mode === 'ref') {
    const targetNodeId = String(binding.nodeId || '').trim();
    const pathExpr = String(binding.path || '').trim();

    // Hỗ trợ tham chiếu đặc biệt tới biến vòng lặp ForEach hiện tại
    if (targetNodeId === '__loop__') {
      const loopRoot = { item: scope.item, index: scope.index };
      if (!pathExpr || pathExpr === 'item') {
        return { handled: true, value: deepClone(scope.item) };
      }
      if (pathExpr === 'index') {
        return { handled: true, value: scope.index };
      }
      const base = pathExpr.startsWith('item.')
        ? { item: scope.item }
        : scope.item;
      const cleanPath = pathExpr.startsWith('item.')
        ? pathExpr
        : pathExpr;
      const extracted = readValueAtPath(
        pathExpr.startsWith('item.') ? loopRoot : base,
        cleanPath,
      );
      return {
        handled: true,
        value: extracted.found ? deepClone(extracted.value) : undefined,
      };
    }

    let sourceOutput = targetNodeId
      ? (localOutputs && localOutputs[targetNodeId]) ||
        runtimeState.nodeOutputs?.[targetNodeId]
      : undefined;

    if (sourceOutput === undefined && fallbackValue !== undefined) {
      sourceOutput = fallbackValue;
    }

    if (sourceOutput === undefined) {
      return { handled: true, value: undefined };
    }

    if (!pathExpr) {
      const sourceNode = nodeMap?.get?.(targetNodeId);
      if (sourceNode) {
        return {
          handled: true,
          value: deepClone(
            getPrimaryOutputValue(
              sourceNode.type,
              sourceOutput,
              'out',
              sourceNode.data,
            ),
          ),
        };
      }
      return { handled: true, value: deepClone(sourceOutput) };
    }

    // Cho phép đọc trực tiếp `key.sub` hoặc `sub` nếu key chính chứa object JSON
    const extracted = readValueAtPath(sourceOutput, pathExpr);
    if (extracted.found) {
      return { handled: true, value: deepClone(extracted.value) };
    }

    // Fallback: nếu nodeId trỏ tới node mà path viết thiếu prefix primaryOutput (VD viết `prompt_a` thay vì `script.prompt_a`)
    const sourceNode = nodeMap?.get?.(targetNodeId);
    if (sourceNode) {
      const primary = getPrimaryOutputValue(
        sourceNode.type,
        sourceOutput,
        'out',
        sourceNode.data,
      );
      const fromPrimary = readValueAtPath(primary, pathExpr);
      if (fromPrimary.found) {
        return { handled: true, value: deepClone(fromPrimary.value) };
      }
    }

    return { handled: true, value: undefined };
  }

  if (mode === 'json') {
    const targetNodeId = String(binding.nodeId || '').trim();
    const pathExpr = String(binding.path || '').trim();
    let root = targetNodeId
      ? (localOutputs && localOutputs[targetNodeId]) ||
        runtimeState.nodeOutputs?.[targetNodeId]
      : fallbackValue;
    if (root === undefined) {
      root = fallbackValue;
    }
    if (root === undefined) {
      return { handled: true, value: undefined };
    }
    if (!pathExpr) {
      return { handled: true, value: deepClone(root) };
    }
    const extracted = readValueAtPath(root, pathExpr);
    if (extracted.found) {
      return { handled: true, value: deepClone(extracted.value) };
    }
    return { handled: true, value: undefined };
  }

  return { handled: false, value: undefined };
}

function buildMigratedRefPath(sourceNode, rawSourceHandle, existingSubPath = '') {
  const srcHandle = String(rawSourceHandle || '').trim();
  const sub = String(existingSubPath || '').trim();

  let basePath = '';
  if (
    !srcHandle ||
    srcHandle === 'output' ||
    srcHandle === 'out' ||
    srcHandle === 'trigger'
  ) {
    basePath = '';
  } else if (sourceNode?.type === FLOW_NODE_TYPES.START && srcHandle === 'variables') {
    basePath = 'variables';
  } else {
    basePath = srcHandle;
  }

  if (!basePath) return sub;
  if (!sub) return basePath;
  if (sub === basePath || sub.startsWith(`${basePath}.`) || sub.startsWith(`${basePath}[`)) {
    return sub;
  }
  return `${basePath}.${sub}`;
}

/**
 * Chuyển đổi Graph V1 (đa cổng) sang Graph V2 (1 cổng `in` / `out` + giữ 2 nhánh cho 4 block Control Flow)
 * theo nguyên tắc bảo toàn 100% logic & dữ liệu.
 */
function migrateGraphV1ToV2(rawGraph = {}) {
  const source = isPlainObject(rawGraph) ? rawGraph : {};
  const existingVersion = Number(source.schemaVersion) || 1;

  const nodes = Array.isArray(source.nodes)
    ? source.nodes.map((node) => ({
        id: String(node?.id || '').trim(),
        type: String(node?.type || '').trim(),
        position: {
          x: Number(node?.position?.x) || 0,
          y: Number(node?.position?.y) || 0,
        },
        data: isPlainObject(node?.data) ? deepClone(node.data) : {},
      }))
    : [];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const rawEdges = Array.isArray(source.edges) ? source.edges : [];
  const variables = isPlainObject(source.variables) ? deepClone(source.variables) : {};

  if (existingVersion >= 2) {
    return {
      schemaVersion: existingVersion,
      variables,
      nodes,
      edges: rawEdges.map((edge, idx) => {
        const srcNode = nodeMap.get(String(edge?.source || '').trim());
        const tgtNode = nodeMap.get(String(edge?.target || '').trim());
        const branchPorts = BRANCHING_OUTPUT_PORTS[srcNode?.type];
        const rawSrc = String(edge?.sourceHandle || 'out').trim();
        const safeSrc =
          branchPorts && branchPorts.has(rawSrc) ? rawSrc : 'out';
        const safeTgt = tgtNode?.type === FLOW_NODE_TYPES.START ? 'in' : 'in';
        return {
          id: String(edge?.id || `edge-${idx + 1}`).trim(),
          source: String(edge?.source || '').trim(),
          sourceHandle: safeSrc,
          target: String(edge?.target || '').trim(),
          targetHandle: safeTgt,
        };
      }),
    };
  }

  const migratedEdges = [];
  const seenEdgeKey = new Set();

  for (let idx = 0; idx < rawEdges.length; idx += 1) {
    const edge = rawEdges[idx];
    const sourceId = String(edge?.source || '').trim();
    const targetId = String(edge?.target || '').trim();
    const rawSourceHandle = String(edge?.sourceHandle || 'output').trim();
    const rawTargetHandle = String(edge?.targetHandle || 'input').trim();

    if (!sourceId || !targetId) continue;
    const sourceNode = nodeMap.get(sourceId);
    const targetNode = nodeMap.get(targetId);

    // Xác định sourceHandle chuẩn V2
    let newSourceHandle = 'out';
    const branchSet = sourceNode ? BRANCHING_OUTPUT_PORTS[sourceNode.type] : null;
    if (branchSet) {
      if (branchSet.has(rawSourceHandle)) {
        newSourceHandle = rawSourceHandle;
      } else if (sourceNode.type === FLOW_NODE_TYPES.SRT_VALIDATE) {
        // Cổng `srt` / `report` cũ trên Validate SRT gom về nhánh `valid` (vì object output đã có đủ `srt` & `report`)
        newSourceHandle = 'valid';
      } else {
        // Lấy nhánh đầu tiên nếu edge V1 ghi thiếu handle
        newSourceHandle = Array.from(branchSet)[0];
      }
    }

    const newTargetHandle = 'in';

    // Chuyển dây dữ liệu V1 thành `variableBindings` / `inputBindings` ở block đích
    if (targetNode) {
      if (
        targetNode.type === FLOW_NODE_TYPES.SCENARIO &&
        rawTargetHandle.startsWith('var:')
      ) {
        const varName = rawTargetHandle.slice(4).trim();
        if (varName) {
          const currentMap = isPlainObject(targetNode.data.variableBindings)
            ? { ...targetNode.data.variableBindings }
            : {};
          const prevBinding = isPlainObject(currentMap[varName])
            ? currentMap[varName]
            : {};
          const subPath = prevBinding.mode === 'json' ? prevBinding.path : '';
          const fullPath = buildMigratedRefPath(
            sourceNode,
            rawSourceHandle,
            subPath,
          );
          currentMap[varName] = {
            mode: 'ref',
            nodeId: sourceId,
            path: fullPath,
          };
          targetNode.data.variableBindings = currentMap;
        }
      } else if (
        rawTargetHandle &&
        rawTargetHandle !== 'trigger' &&
        rawTargetHandle !== 'input' &&
        rawTargetHandle !== 'in'
      ) {
        const currentInputBindings = isPlainObject(targetNode.data.inputBindings)
          ? { ...targetNode.data.inputBindings }
          : {};

        let subPath = '';
        if (
          targetNode.type === FLOW_NODE_TYPES.VARIABLE &&
          rawTargetHandle === 'value' &&
          isPlainObject(targetNode.data.valueBinding) &&
          targetNode.data.valueBinding.mode === 'json'
        ) {
          subPath = String(targetNode.data.valueBinding.path || '').trim();
        }

        const fullPath = buildMigratedRefPath(sourceNode, rawSourceHandle, subPath);

        // Chuẩn V2 tường minh: mọi dây dữ liệu V1 đều ghi rõ inputBindings (không lấy ngầm qua dây `in`)
        currentInputBindings[rawTargetHandle] = {
          mode: 'ref',
          nodeId: sourceId,
          path: fullPath,
        };
        targetNode.data.inputBindings = currentInputBindings;

        if (
          targetNode.type === FLOW_NODE_TYPES.VARIABLE &&
          rawTargetHandle === 'value'
        ) {
          targetNode.data.valueBinding = {
            mode: 'ref',
            nodeId: sourceId,
            path: fullPath,
          };
        }
      }
    }

    const dedupKey = `${sourceId}::${newSourceHandle}::${targetId}::${newTargetHandle}`;
    if (!seenEdgeKey.has(dedupKey)) {
      seenEdgeKey.add(dedupKey);
      migratedEdges.push({
        id: String(edge?.id || `edge-${idx + 1}`).trim(),
        source: sourceId,
        sourceHandle: newSourceHandle,
        target: targetId,
        targetHandle: newTargetHandle,
      });
    }
  }

  // Nếu Variable ở V1 có `valueBinding` dạng json/variable/datetime nhưng không nối dây mới ghi `ref`, vẫn giữ nguyên `valueBinding`
  for (const node of nodes) {
    if (
      node.type === FLOW_NODE_TYPES.VARIABLE &&
      isPlainObject(node.data?.valueBinding) &&
      !node.data?.inputBindings?.value &&
      node.data.valueBinding.mode &&
      node.data.valueBinding.mode !== 'string'
    ) {
      node.data.inputBindings = {
        ...(isPlainObject(node.data.inputBindings) ? node.data.inputBindings : {}),
        value: {
          ...node.data.valueBinding,
          ...(node.data.initialValue !== undefined && node.data.valueBinding.value === undefined
            ? { value: node.data.initialValue }
            : {}),
        },
      };
    }
  }

  return {
    schemaVersion: 2,
    variables,
    nodes,
    edges: migratedEdges,
  };
}

module.exports = {
  FLOW_NODE_CATEGORIES,
  FLOW_NODE_TYPES,
  BRANCHING_OUTPUT_PORTS,
  BLOCK_IO_SPECS,
  getBlockIoSpec,
  getBlockOutputSchema,
  getPrimaryOutputValue,
  readValueAtPath,
  resolveUnifiedFieldBinding,
  migrateGraphV1ToV2,
  formatDateTimePreset,
  parseDateTimeInputValue,
  resolveDateTimeBindingValue,
};
