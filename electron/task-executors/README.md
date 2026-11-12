# Hướng Dẫn Phát Triển và Cấu Hình Task Executor

> Tài liệu hướng dẫn dành cho nhà phát triển khi xây dựng, mở rộng và cấu hình các **Task Executor** trong Daily Podcast Studio.

---

## 1. Tổng quan Kiến trúc

Trong Daily Podcast Studio, mỗi **Service Task** trên quy trình BPMN đại diện cho một đơn vị xử lý logic tự động (tách kịch bản, sinh audio, parse CapCut, chạy kịch bản AI, v.v.).

Hệ thống tuân thủ các nguyên tắc cốt lõi:
1. **Single Responsibility:** Mỗi Executor chỉ thực hiện đúng một nhiệm vụ nghiệp vụ duy nhất. Executor **không** quyết định workflow tiếp theo rẽ nhánh nào (quyền điều hướng thuộc về BPMN Sequence Flow và Gateways).
2. **Registry Pattern (`TaskExecutorRegistry`):** Mọi executor được đăng ký vào một Registry trung tâm. Các phân hệ BPMN Designer, BPMN Validator và DurableTaskRunner đều truy vấn qua Registry này.
3. **Durable Task Execution:** Mọi lần chạy đều được quản lý bền vững trong SQLite (`task_executions`), có `executionId`, `idempotencyKey`, `attempt`, và hỗ trợ lưu trữ artifacts kết quả.
4. **Cancellation & Progress Telemetry:** Hỗ trợ `AbortSignal` để dừng tiến trình khi người dùng hủy bỏ, và `reportProgress` để cập nhật tiến độ theo thời gian thực lên BPMN Runtime Viewer.

---

## 2. Cấu trúc Thư mục

```text
electron/task-executors/
├── base-task-executor.cjs           # Base Task Executor abstraction & error classification
├── task-executor-registry.cjs       # Task Executor Registry interface & storage map
├── constants.cjs                    # Định nghĩa danh sách TASK_TYPES
├── helpers.cjs                      # Hàm tiện ích xác thực input (requireObject, requireText)
├── script-split-executor.cjs        # Executor tách kịch bản thành các chunk text
├── capcut-parser-executor.cjs       # Executor phân tích draft CapCut và trích xuất subtitle SRT
├── scenario-executor.cjs            # Executor thực thi Scenario trên Scenario Studio Host
├── generate-audio-chunk-executor.cjs# Executor sinh audio WAV qua AI Studio Speech Host
├── register.cjs                     # Hàm đăng ký built-in executors vào TaskExecutorRegistry
├── index.cjs                        # Entry point tổng hợp của module
└── README.md                        # Tài liệu hướng dẫn này
```

---

## 3. Hợp đồng Kế thừa `TaskExecutor`

Mọi Task Executor đều phải kế thừa từ lớp cơ sở `TaskExecutor` (nằm ở [base-task-executor.cjs](./base-task-executor.cjs)).

```javascript
'use strict';

const { TaskExecutor, TaskExecutionError, TASK_ERROR_CATEGORIES } = require('./base-task-executor.cjs');

class CustomExecutor extends TaskExecutor {
  constructor(dependencies = {}) {
    // 1. Luôn truyền taskType duy nhất vào super()
    super('custom.my-task');
    this.dependencies = dependencies;
    this.activeExecutions = new Map();
  }

  /**
   * Phương thức thực thi chính (BẮT BUỘC)
   * @param {Object} context
   * @returns {Promise<Object>} Output của task (sẽ được lưu vào output_json của SQLite)
   */
  async run(context) {
    // Triển khai logic nghiệp vụ tại đây
  }

  /**
   * Phương thức hủy tiến trình (TÙY CHỌN - nếu task có tác vụ nền bất đồng bộ dài hạn)
   * @param {string} executionId
   * @returns {Promise<boolean>}
   */
  async cancel(executionId) {
    // Dọn dẹp tiến trình khi có tín hiệu hủy
  }
}
```

---

## 4. Chi tiết Đối tượng `context` trong `run(context)`

Khi `DurableTaskRunner` kích hoạt một task, hàm `run(context)` sẽ nhận đối tượng `context` bất biến (frozen object) với các thuộc tính:

| Thuộc tính | Kiểu dữ liệu | Ý nghĩa |
|---|---|---|
| `context.executionId` | `string` | ID định danh duy nhất của lần chạy hiện tại. |
| `context.projectContext` | `Object` | Thông tin dự án: `{ projectId, projectDirectory }`. Mọi đường dẫn file phải nằm trong `projectDirectory`. |
| `context.input` | `Object` | Dữ liệu đầu vào của task (đã qua input mappings từ BPMN variables). |
| `context.signal` | `AbortSignal` | Tín hiệu hủy bỏ. Cần lắng nghe sự kiện `'abort'` để dừng sớm tác vụ. |
| `context.reportProgress` | `Function` | Callback báo cáo tiến độ: `context.reportProgress?.({ status, percent, message })`. |

---

## 5. Quy chuẩn Phân loại Lỗi (`TaskExecutionError`)

Khi gặp sự cố, **không ném Error thuần**, hãy ném `TaskExecutionError` kèm phân loại lỗi chuẩn để Durable Store xử lý đúng (phục hồi hoặc đưa vào đối soát):

```javascript
const { TaskExecutionError, TASK_ERROR_CATEGORIES } = require('./base-task-executor.cjs');

throw new TaskExecutionError({
  message: 'Mô tả lỗi dễ hiểu cho người dùng.',
  category: TASK_ERROR_CATEGORIES.VALIDATION, // validation | filesystem | timeout | cancellation | browser | download | unknown
  code: 'INVALID_INPUT_PARAMETER',
  taskType: this.taskType,
  executionId: context.executionId,
  details: { field: 'myField' },
});
```

---

## 6. Hướng dẫn Từng Bước Tạo Task Executor Mới

### Ví dụ: Tạo Task Executor xuất video podcast (`video.export`)

#### Bước 6.1: Khai báo hằng số Task Type
Mở [constants.cjs](./constants.cjs) và bổ sung type mới:

```javascript
const TASK_TYPES = Object.freeze({
  SCRIPT_SPLIT: 'script.split',
  CAPCUT_PARSE: 'capcut.parse',
  SCENARIO_EXECUTE: 'scenario.execute',
  AUDIO_GENERATE_CHUNK: 'audio.generate-chunk',
  VIDEO_EXPORT: 'video.export', // <-- Thêm mới
});
```

#### Bước 6.2: Tạo file Executor riêng biệt
Tạo file mới `electron/task-executors/video-export-executor.cjs`:

```javascript
'use strict';

const path = require('path');
const { TaskExecutor, TaskExecutionError, TASK_ERROR_CATEGORIES } = require('./base-task-executor.cjs');
const { TASK_TYPES } = require('./constants.cjs');
const { requireText } = require('./helpers.cjs');

class VideoExportExecutor extends TaskExecutor {
  constructor({ ffmpegService } = {}) {
    super(TASK_TYPES.VIDEO_EXPORT);
    this.ffmpegService = ffmpegService;
    this.activeJobs = new Map();
  }

  async run(context) {
    // 1. Kiểm tra input
    const audioPath = requireText(context.input.audioPath, 'audioPath', context);
    const videoTitle = String(context.input.videoTitle || 'Podcast Video');

    // 2. Kiểm tra tín hiệu hủy trước khi bắt đầu
    if (context.signal?.aborted) {
      throw new TaskExecutionError({
        message: 'Task đã bị hủy trước khi chạy.',
        category: TASK_ERROR_CATEGORIES.CANCELLATION,
        code: 'TASK_CANCELLED',
        taskType: this.taskType,
        executionId: context.executionId,
      });
    }

    // 3. Đăng ký abort handler
    const abortHandler = () => {
      this.cancel(context.executionId);
    };
    context.signal?.addEventListener('abort', abortHandler, { once: true });
    this.activeJobs.set(context.executionId, true);

    try {
      context.reportProgress?.({
        status: 'running',
        percent: 20,
        message: 'Đang bắt đầu xuất video...',
      });

      // 4. Xử lý nghiệp vụ thực tế
      const outputFileName = `video-${Date.now()}.mp4`;
      const outputPath = path.join(
        context.projectContext.projectDirectory,
        'exports',
        outputFileName,
      );

      // (Giả lập gọi service)
      // await this.ffmpegService.render({ audioPath, outputPath, title: videoTitle });

      context.reportProgress?.({
        status: 'completed',
        percent: 100,
        message: 'Xuất video hoàn tất.',
      });

      // 5. Trả về output contract
      return {
        videoPath: outputPath,
        fileName: outputFileName,
        title: videoTitle,
        exportedAt: new Date().toISOString(),
      };
    } finally {
      context.signal?.removeEventListener('abort', abortHandler);
      this.activeJobs.delete(context.executionId);
    }
  }

  async cancel(executionId) {
    if (this.activeJobs.has(executionId)) {
      // Gọi service dừng render...
      this.activeJobs.delete(executionId);
      return true;
    }
    return false;
  }
}

module.exports = {
  VideoExportExecutor,
};
```

#### Bước 6.3: Đăng ký vào `register.cjs`
Mở [register.cjs](./register.cjs):

```javascript
const { VideoExportExecutor } = require('./video-export-executor.cjs');

function registerDefaultTaskExecutors(registry, dependencies) {
  // ... các executors hiện có ...
  registry.register(new VideoExportExecutor(dependencies));
  return registry;
}
```

#### Bước 6.4: Re-export tại `index.cjs`
Mở [index.cjs](./index.cjs):

```javascript
const { VideoExportExecutor } = require('./video-export-executor.cjs');

module.exports = {
  // ... các exports hiện có ...
  VideoExportExecutor,
};
```

---

## 7. Tự Động Nhận Diện trên Hệ Thống

Nhờ cơ chế Single Domain Authority:
1. **BPMN Validator:** `bpmnDefinitionService.validateDefinition()` tự động kiểm tra type qua `taskExecutorRegistry.get(taskType)`, không báo lỗi Unsupported.
2. **BPMN Designer UI:** Giao diện thiết kế BPMN gọi IPC `workflow-designer:list-task-types`. Type mới sẽ **tự động xuất hiện trong dropdown Task Type** của Properties Panel mà không cần sửa code giao diện.
3. **Runtime Execution:** Khi Workflow chạy đến Service Task có taskType này, `DurableTaskRunner` sẽ tự động phân phối (dispatch) tới Executor tương ứng.

---

## 8. Hướng dẫn Viết Unit Test

Mọi Executor mới cần có bài kiểm thử tương ứng trong thư mục `tests/unit/`:

```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const { VideoExportExecutor } = require('../../electron/task-executors/video-export-executor.cjs');

test('VideoExportExecutor Contract Test', async () => {
  const executor = new VideoExportExecutor();

  // Test 1: Báo lỗi khi thiếu audioPath
  await assert.rejects(
    async () => {
      await executor.execute({
        executionId: 'test-1',
        projectContext: { projectId: 'p1', projectDirectory: '/tmp' },
        input: {},
      });
    },
    (err) => err.code === 'INVALID_TASK_INPUT',
  );

  // Test 2: Chạy thành công với input hợp lệ
  const result = await executor.execute({
    executionId: 'test-2',
    projectContext: { projectId: 'p1', projectDirectory: '/tmp' },
    input: { audioPath: '/tmp/audio.wav', videoTitle: 'Test Podcast' },
  });
  assert.equal(result.status, 'completed');
  assert.ok(result.output.videoPath);
});
```

