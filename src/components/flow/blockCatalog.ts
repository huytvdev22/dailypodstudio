import type {
  FlowNodeCategory,
  FlowNodeSpec,
  FlowNodeType,
  WorkflowGraphNodeData,
} from '../../types';

export type BlockVisualTone =
  | 'scenario'
  | 'split'
  | 'tts'
  | 'image'
  | 'logic'
  | 'output';

export interface ResolvedBlockMetadata {
  type: string;
  blockLabel: string;
  category: FlowNodeCategory;
  categoryLabel: string;
  description: string;
  visualTone: BlockVisualTone;
}

const CATEGORY_LABEL_MAP: Record<FlowNodeCategory, string> = {
  podcast: 'Podcast',
  logic: 'Logic',
  output: 'Output',
};

const VISUAL_TONE_BY_TYPE: Partial<Record<FlowNodeType, BlockVisualTone>> = {
  'podcast.scenario': 'scenario',
  'podcast.send-prompt': 'scenario',
  'podcast.chat-session': 'scenario',
  'podcast.script-split': 'split',
  'podcast.subtitle-merge': 'split',
  'podcast.json-to-srt': 'split',
  'podcast.capcut-parser': 'split',
  'podcast.srt-validate': 'split',
  'podcast.tts-chunk': 'tts',
  'podcast.image-generate': 'image',
  'flow.display': 'output',
  'flow.notify': 'output',
  'flow.file-write': 'output',
  'flow.speaker-split': 'split',
};

export function getBlockCategoryLabel(category: FlowNodeCategory | string): string {
  return CATEGORY_LABEL_MAP[category as FlowNodeCategory] || 'Logic';
}

export function getBlockVisualTone(
  type: string,
  category?: FlowNodeCategory,
): BlockVisualTone {
  const mapped = VISUAL_TONE_BY_TYPE[type as FlowNodeType];
  if (mapped) return mapped;
  if (category === 'output') return 'output';
  if (category === 'podcast') return 'scenario';
  return 'logic';
}

export interface FlowBlockCatalogItem {
  type: FlowNodeType;
  label: string;
  category: FlowNodeCategory;
  description: string;
  keywords: string[];
  inputs: string[];
  outputs: string[];
  defaultData: WorkflowGraphNodeData;
}

export const FLOW_BLOCK_CATALOG: FlowBlockCatalogItem[] = [
  {
    type: 'podcast.scenario',
    label: 'Run Scenario',
    category: 'podcast',
    description: 'Chạy kịch bản prompt qua Web Gateway /v2/responses.',
    keywords: ['scenario', 'kich ban', 'prompt', 'ai', 'buoc 1', 'gpt', 'script'],
    inputs: ['trigger'],
    outputs: ['script', 'conversationKey'],
    defaultData: {
      label: '1. Chạy kịch bản',
      scenarioId: '',
      continueChatSession: false,
      conversationKeyMode: 'text',
      conversationKey: '',
      conversationKeyVariable: '',
      mode: 'sequential',
    },
  },
  {
    type: 'podcast.send-prompt',
    label: 'Send Prompt',
    category: 'podcast',
    description:
      'Gửi prompt tự do qua Web Gateway /v2/responses để bắt đầu cuộc trò chuyện mới hoặc tiếp tục theo conversationUrl.',
    keywords: [
      'prompt',
      'send',
      'chat',
      'ai',
      'conversation',
      'url',
      'gui prompt',
      'hoi thoai',
      'tiep tuc',
      'llm',
    ],
    inputs: ['trigger', 'prompt', 'conversationUrl', 'image'],
    outputs: ['response', 'conversationUrl', 'conversationKey'],
    defaultData: {
      label: 'Send Prompt',
      promptTemplate: '',
      conversationUrl: '',
      referenceImages: [],
      outputMode: 'text',
      outputSchemaText: '',
    },
  },
  {
    type: 'podcast.chat-session',
    label: 'Chat Session',
    category: 'podcast',
    description: 'Điều phối Tab/Session cho Run Scenario (gom N lượt dùng chung 1 tab hoặc tách tab mới).',
    keywords: ['session', 'tab', 'chat', 'batch', 'conversation', 'nhom', 'gom'],
    inputs: ['trigger', 'groupKey'],
    outputs: ['conversationKey', 'slotId', 'turnInTab'],
    defaultData: {
      label: 'Chat Session',
      sessionMode: 'batch',
      turnsPerTab: 3,
    },
  },
  {
    type: 'podcast.script-split',
    label: 'Split Script',
    category: 'podcast',
    description: 'Chia kịch bản thành các đoạn audio chunks hợp lệ.',
    keywords: ['split', 'chunk', 'chia', 'buoc 2', 'script', 'cat doan'],
    inputs: ['trigger', 'script'],
    outputs: ['chunks', 'totalChunks'],
    defaultData: {
      label: '2. Chia chunks',
      charLimit: 450,
      chunkCount: 5,
      overlapLines: 0,
      regexRules: [
        { pattern: '^(?!李明|王雨|ハルキ|ユイ|Sofía|Mateo).*', replacement: '', enabled: true },
        { pattern: '\\n\\n', replacement: '\\n', enabled: true },
        { pattern: '：', replacement: ':', enabled: true },
      ],
    },
  },
  {
    type: 'flow.speaker-split',
    label: 'Split by Speaker',
    category: 'podcast',
    description:
      'Tách văn bản theo lượt nhân vật (Speaker), hỗ trợ Max Chars và xuất mảng gốc (list) + chuỗi dòng template (csv).',
    keywords: ['split', 'speaker', 'chia', 'text', 'csv', 'row', 'p zh', 'tach van ban'],
    inputs: ['trigger', 'text'],
    outputs: ['list', 'csv'],
    defaultData: {
      label: 'Split by Speaker',
      maxChars: 5000,
      csvTemplate: '<p class="zh">${row}</p>',
    },
  },
  {
    type: 'podcast.subtitle-merge',
    label: 'Merge Subtitles',
    category: 'podcast',
    description:
      'Gộp các dòng phụ đề JSON theo Soft/Hard Limit (Max Time 7000ms, Max Gap 750ms).',
    keywords: [
      'subtitle',
      'merge',
      'srt',
      'gop',
      'phu de',
      'transcript',
      'corrected_transcript',
    ],
    inputs: ['trigger', 'transcript'],
    outputs: ['result', 'segments', 'srt'],
    defaultData: {
      label: 'Merge Subtitles',
      softMaxChars: 17,
      hardMaxChars: 20,
    },
  },
  {
    type: 'podcast.json-to-srt',
    label: 'JSON to SRT',
    category: 'podcast',
    description:
      'Chuyển JSON phụ đề (như từ Merge Subtitles) sang chuẩn .srt và tùy chọn nối liền thời gian (trừ 10ms).',
    keywords: [
      'json',
      'srt',
      'subtitle',
      'merge gaps',
      'noi lien',
      'phu de',
      'corrected_transcript',
    ],
    inputs: ['trigger', 'json'],
    outputs: ['srt'],
    defaultData: {
      label: 'JSON to SRT',
      mergeGaps: true,
    },
  },
  {
    type: 'podcast.capcut-parser',
    label: 'CapCut Parser',
    category: 'podcast',
    description:
      'Trích xuất phụ đề SRT cụm câu (Phrase) và từng chữ (Word-level) từ dự án CapCut trên máy.',
    keywords: [
      'capcut',
      'draft',
      'srt',
      'subtitle',
      'phu de',
      'parse',
      'draft_info',
      'draft_content',
    ],
    inputs: ['trigger'],
    outputs: ['phraseSrt', 'wordSrt'],
    defaultData: {
      label: 'CapCut Parser',
      draftName: '',
    },
  },
  {
    type: 'podcast.srt-validate',
    label: 'Validate SRT',
    category: 'podcast',
    description:
      'Kiểm tra lỗi định dạng, logic, chồng lấn và đối chiếu timeline SRT gốc; hỗ trợ Quick Fix.',
    keywords: [
      'srt',
      'validate',
      'kiem tra',
      'sub',
      'subtitle',
      'timeline',
      'diff',
      'fix',
      'quick fix',
    ],
    inputs: ['trigger', 'srt', 'refSrt', 'filePath'],
    outputs: ['valid', 'invalid', 'srt', 'report'],
    defaultData: {
      label: 'Validate SRT',
      autoFixFromRef: false,
      checkIntegrity: true,
    },
  },
  {
    type: 'podcast.tts-chunk',
    label: 'Generate Audio Chunk',
    category: 'podcast',
    description: 'Sinh file WAV từ 1 chunk hội thoại qua Gateway TTS.',
    keywords: ['tts', 'voice', 'audio', 'wav', 'buoc 3', 'giong doc', 'speech'],
    inputs: ['trigger', 'chunk'],
    outputs: ['audio'],
    defaultData: {
      label: '3. Tạo voice chunk',
      profileName: '',
      temperature: 1,
    },
  },
  {
    type: 'podcast.image-generate',
    label: 'Generate Image',
    category: 'podcast',
    description:
      'Tạo hoặc chỉnh sửa ảnh qua Gemini Web API (/v1/images/generations & /v1/images/edits).',
    keywords: [
      'image',
      'anh',
      'tao anh',
      'sua anh',
      'edit',
      'gemini',
      'thumbnail',
      'minh hoa',
      'picture',
      've',
    ],
    inputs: ['trigger', 'prompt', 'image', 'path', 'conversationKey'],
    outputs: ['image', 'path', 'conversationUrl'],
    defaultData: {
      label: 'Generate Image',
      promptTemplate: '',
      referenceImages: [],
      model: '',
      aspectRatio: '16:9',
      outputFormat: 'png',
      relativePathTemplate: 'images/image_{{index}}.png',
      conflictMode: 'versioned',
      conversationKey: '',
    },
  },
  {
    type: 'flow.start',
    label: 'Start',
    category: 'logic',
    description: 'Điểm khởi đầu và khai báo biến đầu vào của Flow.',
    keywords: ['start', 'bat dau', 'trigger', 'input', 'variables'],
    inputs: [],
    outputs: ['trigger', 'variables'],
    defaultData: {
      label: 'Start',
      variables: { topic: '' },
    },
  },
  {
    type: 'flow.variable',
    label: 'Variable',
    category: 'logic',
    description: 'Tạo, gán hoặc đọc biến dùng chung trong Flow.',
    keywords: ['variable', 'bien', 'set', 'get', 'state'],
    inputs: ['trigger', 'value'],
    outputs: ['value'],
    defaultData: {
      label: 'Variable',
      variableName: 'item',
      mode: 'set',
    },
  },
  {
    type: 'flow.template',
    label: 'Template',
    category: 'logic',
    description: 'Format chuỗi bằng cú pháp {{data}} hoặc {{vars.name}}.',
    keywords: ['template', 'format', 'string', 'text', 'mustache'],
    inputs: ['trigger', 'data'],
    outputs: ['text'],
    defaultData: {
      label: 'Template',
      template: '{{data}}',
    },
  },
  {
    type: 'flow.evaluate',
    label: 'Evaluate',
    category: 'logic',
    description: 'Biến đổi dữ liệu bằng biểu thức JS thuần trong sandbox.',
    keywords: ['evaluate', 'js', 'expression', 'transform', 'code', 'map'],
    inputs: ['trigger', 'data'],
    outputs: ['result'],
    defaultData: {
      label: 'Evaluate',
      expression: 'data',
    },
  },
  {
    type: 'flow.condition',
    label: 'Condition (If)',
    category: 'logic',
    description: 'Rẽ nhánh luồng sang cổng true hoặc false.',
    keywords: ['condition', 'if', 'else', 'branch', 're nhanh', 'check'],
    inputs: ['trigger', 'data'],
    outputs: ['true', 'false'],
    defaultData: {
      label: 'Condition (If)',
      expression: 'Boolean(data)',
    },
  },
  {
    type: 'flow.for-each',
    label: 'ForEach',
    category: 'logic',
    description: 'Lặp qua mảng hoặc chuỗi danh sách (dấu phẩy , / xuống dòng) từ cổng items.',
    keywords: ['foreach', 'loop', 'lap', 'array', 'chunks', 'list', 'comma', 'dau phay'],
    inputs: ['trigger', 'items'],
    outputs: ['item', 'done'],
    defaultData: {
      label: 'ForEach',
      concurrency: 1,
      continueOnError: false,
      inputFormat: 'auto',
    },
  },
  {
    type: 'flow.collect',
    label: 'Collect',
    category: 'logic',
    description: 'Gom kết quả từng lượt trong ForEach thành một mảng sạch theo đúng thứ tự.',
    keywords: ['collect', 'gom', 'gather', 'list', 'array', 'merge', 'foreach'],
    inputs: ['item'],
    outputs: ['list'],
    defaultData: {
      label: 'Collect',
    },
  },
  {
    type: 'flow.human-review',
    label: 'Human Review',
    category: 'logic',
    description: 'Tạm dừng chờ người dùng duyệt, sửa hoặc trả lại.',
    keywords: ['human', 'review', 'approve', 'reject', 'duyet', 'wait'],
    inputs: ['trigger', 'data', 'conversationKey'],
    outputs: ['approved', 'rejected'],
    defaultData: {
      label: 'Human Review',
      title: 'Duyệt nội dung',
      allowEdit: true,
      usePrimaryConversation: false,
    },
  },
  {
    type: 'flow.display',
    label: 'Display',
    category: 'output',
    description: 'Hiển thị trực tiếp kết quả văn bản, JSON hoặc danh sách audio ngay trên card.',
    keywords: ['display', 'output', 'preview', 'json', 'audio', 'xem'],
    inputs: ['data'],
    outputs: [],
    defaultData: {
      label: 'Display',
      format: 'auto',
    },
  },
  {
    type: 'flow.notify',
    label: 'Notify',
    category: 'output',
    description:
      'Gửi thông báo tới In-app, OS Desktop, Telegram hoặc Webhook (hỗ trợ template {{data}}, {{vars}}).',
    keywords: [
      'notify',
      'notification',
      'thong bao',
      'telegram',
      'webhook',
      'alert',
      'discord',
      'slack',
    ],
    inputs: ['trigger', 'data'],
    outputs: ['done'],
    defaultData: {
      label: 'Notify',
      title: 'Thông báo Workflow',
      message: '{{data}}',
      level: 'info',
      channelMode: 'default',
      channels: ['in-app', 'os'],
      failOnError: false,
    },
  },
  {
    type: 'flow.note',
    label: 'Note',
    category: 'logic',
    description: 'Ghi chú trực quan trên Flow Canvas (không thực thi).',
    keywords: ['note', 'text', 'ghi chu', 'comment', 'annotation'],
    inputs: [],
    outputs: [],
    defaultData: {
      label: 'Ghi chú',
      noteText: 'Ghi chú cho bước này...',
    },
  },
  {
    type: 'flow.json-extract',
    label: 'JSON Extract',
    category: 'logic',
    description: 'Tách các thuộc tính từ JSON đầu vào thành nhiều cổng Output độc lập.',
    keywords: ['json', 'extract', 'split', 'tach', 'field', 'path', 'thuoc tinh'],
    inputs: ['data'],
    outputs: ['json'],
    defaultData: {
      label: 'JSON Extract',
      extractFields: [
        { key: 'part1', path: 'part1' },
        { key: 'part2', path: 'part2' },
        { key: 'part3', path: 'part3' },
      ],
    },
  },
  {
    type: 'flow.file-read',
    label: 'Read File',
    category: 'logic',
    description: 'Đọc tệp văn bản (.srt, .txt, .md, .json) từ thư mục dự án, giữ nguyên dấu xuống dòng.',
    keywords: ['file', 'read', 'doc', 'srt', 'txt', 'subtitle', 'open'],
    inputs: ['trigger', 'path'],
    outputs: ['content', 'path', 'fileName', 'stem'],
    defaultData: {
      label: 'Read File',
      relativePath: '',
      normalizeLineEndings: true,
    },
  },
  {
    type: 'flow.file-write',
    label: 'Write File',
    category: 'output',
    description: 'Ghi nội dung ra tệp trong dự án (hỗ trợ template đường dẫn như subtitles/{{item}}.srt).',
    keywords: ['file', 'write', 'save', 'ghi', 'xuat', 'export', 'srt'],
    inputs: ['trigger', 'content', 'path'],
    outputs: ['path', 'fileName', 'written', 'content'],
    defaultData: {
      label: 'Write File',
      relativePathTemplate: 'subtitles/{{item}}.srt',
      conflictMode: 'overwrite',
    },
  },
];

export const FLOW_BLOCK_BY_TYPE: Record<FlowNodeType, FlowBlockCatalogItem> =
  FLOW_BLOCK_CATALOG.reduce(
    (acc, item) => {
      acc[item.type] = item;
      return acc;
    },
    {} as Record<FlowNodeType, FlowBlockCatalogItem>,
  );

/**
 * Chuẩn hóa metadata định danh của một block từ FlowNodeSpec (runtime) và FLOW_BLOCK_CATALOG.
 */
export function resolveBlockMetadata(
  type: string,
  spec?: FlowNodeSpec,
): ResolvedBlockMetadata {
  const catalogItem = FLOW_BLOCK_BY_TYPE[type as FlowNodeType];
  const category: FlowNodeCategory =
    spec?.category || catalogItem?.category || 'logic';
  return {
    type,
    blockLabel: spec?.label || catalogItem?.label || type,
    category,
    categoryLabel: getBlockCategoryLabel(category),
    description: spec?.description || catalogItem?.description || '',
    visualTone: getBlockVisualTone(type, category),
  };
}

/**
 * Chọn input handle phù hợp nhất trên block đích khi người dùng kéo dây
 * từ 1 output port bất kỳ rồi thả ra khoảng trống để tạo block mới.
 */
export function pickBestTargetHandle(
  sourceHandle: string | null | undefined,
  targetType: FlowNodeType,
): string | null {
  const item = FLOW_BLOCK_BY_TYPE[targetType];
  if (!item || item.inputs.length === 0) return null;

  const src = String(sourceHandle || '').trim();
  const has = (port: string) => item.inputs.includes(port);

  if (src && has(src)) return src;
  if (src === 'conversationUrl') {
    if (has('conversationUrl')) return 'conversationUrl';
    if (has('conversationKey')) return 'conversationKey';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'conversationKey') {
    if (has('conversationKey')) return 'conversationKey';
    if (has('conversationUrl')) return 'conversationUrl';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'response') {
    if (has('prompt')) return 'prompt';
    if (has('script')) return 'script';
    if (has('text')) return 'text';
    if (has('json')) return 'json';
    if (has('content')) return 'content';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'trigger') return has('trigger') ? 'trigger' : item.inputs[0];
  if (src === 'image') {
    if (has('image')) return 'image';
    if (has('item')) return 'item';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'script') {
    if (has('script')) return 'script';
    if (has('text')) return 'text';
    if (has('prompt')) return 'prompt';
    if (has('json')) return 'json';
    if (has('content')) return 'content';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'content') {
    if (has('content')) return 'content';
    if (has('text')) return 'text';
    if (has('prompt')) return 'prompt';
    if (has('json')) return 'json';
    if (has('script')) return 'script';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
    if (has('items')) return 'items';
  }
  if (src === 'csv') {
    if (has('content')) return 'content';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
    if (has('script')) return 'script';
  }
  if (src === 'segments') {
    if (has('json')) return 'json';
    if (has('items')) return 'items';
    if (has('data')) return 'data';
  }
  if (src === 'chunks') {
    if (has('items')) return 'items';
    if (has('data')) return 'data';
  }
  if (src === 'item') {
    if (has('chunk')) return 'chunk';
    if (has('item')) return 'item';
    if (has('prompt')) return 'prompt';
    if (has('text')) return 'text';
    if (has('data')) return 'data';
  }
  if (src === 'audio') {
    if (has('item')) return 'item';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'list') {
    if (has('data')) return 'data';
    if (has('items')) return 'items';
    if (has('value')) return 'value';
  }
  if (src === 'done' || src === 'text' || src === 'result' || src === 'value') {
    if (has('json')) return 'json';
    if (has('text')) return 'text';
    if (has('prompt')) return 'prompt';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'srt' || src === 'phraseSrt' || src === 'wordSrt' || src === 'valid') {
    if (has('srt')) return 'srt';
    if (has('content')) return 'content';
    if (has('text')) return 'text';
    if (has('data')) return 'data';
    if (has('value')) return 'value';
  }
  if (src === 'path') {
    if (has('filePath')) return 'filePath';
    if (has('path')) return 'path';
    if (has('data')) return 'data';
  }
  if (src === 'invalid' || src === 'report') {
    if (has('data')) return 'data';
    if (has('json')) return 'json';
  }
  if (src === 'variables') {
    if (has('data')) return 'data';
  }

  if (has('json')) return 'json';
  if (has('data')) return 'data';
  if (has('value')) return 'value';
  return item.inputs[0];
}

/**
 * Định dạng nhãn hiển thị cho một dự án CapCut trong dropdown (`tên · DD/MM HH:mm`).
 */
export function formatCapCutDraftOptionLabel(draft: {
  name: string;
  modifiedAt?: string;
}): string {
  const date = draft.modifiedAt ? new Date(draft.modifiedAt) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return draft.name;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${draft.name} · ${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
