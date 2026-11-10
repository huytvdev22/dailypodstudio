# Báo cáo khảo sát kiến trúc và workflow Daily Podcast Studio

> **Ngày khảo sát:** 2026-11-10  
> **Phạm vi:** Mã nguồn hiện tại trong repository, chỉ đọc  
> **Mục tiêu:** Cung cấp cơ sở kỹ thuật để đánh giá tích hợp `bpmn-engine`, `bpmn-js`, persistence và task orchestration trong ứng dụng Electron độc lập  
> **Quy ước trạng thái:** **Đã triển khai**, **Một phần**, **Chưa triển khai**, **Chưa xác định**

---

## 1. Executive Summary

### 1.1 Kết luận chính

Daily Podcast Studio hiện là ứng dụng desktop Electron đơn tiến trình nghiệp vụ theo nghĩa logic:

- Electron Main Process chứa hầu hết service có side effect, automation, file persistence và orchestration.
- Renderer Process là React 19, điều phối giao diện và gọi Main Process qua preload IPC.
- Không có SQLite, ORM, migration, Camunda, BPMN runtime, Utility Process hay Worker Thread.
- Persistence hiện tại dựa trên JSON và file media trong `userData` hoặc thư mục project.
- Có hai cơ chế thực thi nghiệp vụ riêng biệt:
  1. `ScenarioStudioHost` chạy các prompt Google AI Studio, lưu `run.json` theo từng lần chạy và trạng thái từng prompt.
  2. `AiStudioHost` quản lý queue sinh audio, worker pool và trạng thái chunk trong bộ nhớ, đồng thời ghi WAV và `audio/manifest.json`.
- Cấu hình workflow trong `project.json` là một danh sách task có thứ tự, input mapping và output mapping. Đây chưa phải workflow runtime hay state machine tổng thể.
- Người dùng hiện chọn và chạy từng workflow task trong `ScenarioRunnerSurface`. Không có coordinator tự động chuyển từ task workflow này sang task kế tiếp.
- Pipeline hoàn chỉnh đến video chưa tồn tại trong code. Không tìm thấy FFmpeg, video renderer, thumbnail executor hoặc final video export.
- Subtitle hiện chỉ hỗ trợ parse CapCut JSON thành phrase-level/word-level SRT và lưu thủ công. Phonetic/translation có trong Review nhưng chưa được lưu như versioned workflow artifacts.
- Khả năng resume tốt nhất hiện nằm ở dữ liệu `ScenarioStudioHost`, nhưng code khởi động chỉ đánh dấu run bị gián đoạn thành `cancelled`; không tiếp tục từ checkpoint.
- Audio hỗ trợ chạy lại riêng chunk và tiếp tục các chunk chưa hoàn thành trong cùng phiên ứng dụng, nhưng runtime status của chunk không durable qua restart.

### 1.2 Đánh giá BPMN

| Hạng mục | Đánh giá | Nhận định |
|---|---|---|
| Nhúng `bpmn-engine` trong Electron Main | Khả thi | Main đã là nơi sở hữu service, IPC, filesystem và automation host. |
| Chạy engine trong Utility Process ngay từ đầu | Chưa nên | Playwright/WebContentsView phụ thuộc Electron Main. Tách process sớm sẽ tăng độ phức tạp IPC và ownership. |
| Tái sử dụng task executor hiện có | Khả thi một phần | Text chunker, CapCut parser, Scenario runner và audio generator có thể bọc adapter. Một số service còn gắn với UI/Main singleton. |
| Durable persistence | Chưa đủ | JSON hiện có không cung cấp transaction giữa engine state, task state và output artifacts. |
| Automatic retry | Chưa triển khai tổng quát | Một vài adapter có cleanup/timeout, nhưng không có retry policy cấp workflow. |
| Resume/recover | Chưa triển khai | Có manifest nhưng không gọi `recover()` hoặc `resume()`. |
| Multi-Episode | Chưa hỗ trợ an toàn | Chỉ có một `activeProject`, một `activeRun` và các host singleton. |
| `bpmn-js` designer | Khả thi | React/Vite có thể nhúng modeler, nhưng cần schema/template repository và cơ chế lưu XML mới. |

### 1.3 Khuyến nghị tổng quát

Không nên thay toàn bộ ứng dụng. Nên giữ các service nghiệp vụ hiện có và thêm một lớp orchestration theo từng giai đoạn:

1. Chuẩn hóa `TaskExecutor` và registry.
2. Thêm `WorkflowManager` sở hữu lifecycle của process instance.
3. Thêm persistence cho process instance, task execution, retries và engine snapshots.
4. Bọc các executor hiện có.
5. Chạy thử BPMN cho một workflow nhỏ, ưu tiên script scenario trước audio.
6. Sau khi runtime ổn định mới thêm `bpmn-js`.

---

## 2. Technology Stack

### 2.1 Runtime và UI

| Thành phần | Công nghệ/Phiên bản | Trạng thái | Dẫn chứng |
|---|---|---|---|
| Desktop runtime | Electron `^34.2.0` | Đã triển khai | `package.json`; entrypoint `electron/main.cjs` |
| Renderer | React `^19.0.0`, React DOM `^19.0.0` | Đã triển khai | `package.json`, `src/main.tsx` |
| Ngôn ngữ renderer | TypeScript `^5.7.3` | Đã triển khai | `package.json`, `tsconfig.json` |
| Build tool | Vite `^6.2.0` | Đã triển khai | `package.json`, `vite.config.ts` |
| Automation | `playwright-core ^1.50.1`, CDP | Đã triển khai | `package.json`, `electron/ai-studio-host.cjs`, `electron/scenario-studio-host.cjs` |
| Cloud | Firestore REST API | Đã triển khai | `electron/firestore-sync.cjs:39-114` |
| Icons | `lucide-react ^1.61.0` | Đã triển khai | `package.json` |
| Animation | `motion ^12.4.7` | Có dependency | `package.json` |
| Local database | Không có | Chưa triển khai | Không có SQLite/ORM dependency hoặc database module |
| BPMN | Không có | Chưa triển khai | Không có `bpmn-engine`, `bpmn-js` hoặc BPMN source |
| FFmpeg | Không có | Chưa triển khai | Không có dependency, spawn hoặc executor FFmpeg |

### 2.2 Scripts kiểm tra

`npm run verify` chạy:

1. TypeScript và ESLint qua `npm run typecheck`.
2. CSS architecture lint.
3. Unit tests.
4. Production build.

Dẫn chứng: `package.json`.

---

## 3. Application Architecture

### 3.1 Cấu trúc thư mục thực tế

```text
electron/
  main.cjs                         Electron entrypoint, IPC composition root
  preload.cjs                      Context bridge
  project-manager.cjs              Project lifecycle và project.json
  project-file-service.cjs         File access trong project sandbox
  workflow-template-manager.cjs    Template JSON dùng chung
  scenario-studio-host.cjs         Prompt task execution và run manifests
  ai-studio-host.cjs               Audio queue/worker pool
  ai-studio-speech-adapter.cjs     Adapter thao tác AI Studio speech UI
  ai-studio-speech-domain.cjs      Domain helpers cho speech
  text-chunker.cjs                 Chia script
  capcut-parser.cjs                CapCut JSON sang SRT
  wav-parser.cjs                   Parse/lưu Base64 WAV
  gemini-service.cjs               Script, phonetic, translation
  firestore-sync.cjs               Đồng bộ template/profile
  atomic-file.cjs                  Atomic filesystem writes
  auth.cjs                         Local Google user state
  power-controller.cjs             powerSaveBlocker
  window-state.cjs                 Window bounds

src/
  App.tsx                          Application shell và surface routing
  types.ts                         Renderer contracts
  workflow-utils.ts                Normalize/search/build workflow tasks
  components/
    WorkflowConfigurator.tsx       Workflow configuration UI
    ChunkPreparationSection.tsx    Script-to-chunks UI
    EmbeddedBrowserShell.tsx       Shared browser shell
    useEmbeddedBrowserController.ts
  surfaces/
    ScriptSurface.tsx
    ScenarioRunnerSurface.tsx
    AiStudioSurface.tsx
    CapCutSurface.tsx
    ReviewSurface.tsx
    ActivitySurface.tsx
    ProjectFilesSurface.tsx
    SettingsSurface.tsx
```

### 3.2 Electron Main Process

`electron/main.cjs:createWindow()` thực hiện composition thủ công:

- `WindowStateManager`
- `AuthManager`
- `FirestoreSyncManager`
- `GeminiService`
- `ProjectManager`
- `ProjectFileService`
- `WorkflowTemplateManager`
- `PodcastPowerController`
- `AiStudioHost`
- `ScenarioStudioHost`

Đây là service registry dạng biến module-level và constructor injection thủ công, không phải DI container. `AiStudioHost` nhận `powerController` và `projectManager`; `ScenarioStudioHost` nhận thêm `projectFileService`.

`registerIpcHandlers()` ánh xạ IPC trực tiếp tới các singleton này. Main Process cũng:

- đăng ký custom protocol `podcast-project`;
- tạo `BrowserWindow`;
- khởi tạo hai host WebContentsView;
- xử lý project, settings, sync, chunker, Gemini, scenario, audio, subtitle và file utilities.

Dẫn chứng: `electron/main.cjs:57-97`, `electron/main.cjs:215-791`.

### 3.3 Renderer Process

`src/main.tsx` mount React app. `src/App.tsx` giữ:

- surface đang hoạt động;
- active project;
- synced configs và profiles;
- user/session UI;
- toast và sync state.

Không dùng React Router. Surface routing là state-driven conditional rendering trong `App.tsx`.

### 3.4 Preload và IPC

`electron/preload.cjs` expose duy nhất `window.podcastStudioApi` qua `contextBridge`. Main window bật:

- `contextIsolation: true`;
- `nodeIntegration: false`;
- `sandbox: true`.

IPC có hai dạng:

- request/response qua `ipcRenderer.invoke` và `ipcMain.handle`;
- push event Main → Renderer qua helper `subscribe()`, ví dụ scenario progress, audio progress, chunk status và worker tab state.

Đây là boundary phù hợp để sau này thêm các API BPMN, nhưng cần tránh đưa object engine hoặc service implementation qua IPC.

### 3.5 WebContentsView và Playwright

Hai host riêng:

- `ScenarioStudioHost`: automation cho prompt/scenario.
- `AiStudioHost`: automation sinh speech/audio.

Cả hai sử dụng WebContentsView và Playwright kết nối Chromium qua CDP port `9225`. `EmbeddedBrowserShell` và `useEmbeddedBrowserController` tái sử dụng UI/control contract cho tabs, visibility, bounds, zoom, navigation và Inspect.

Không có Utility Process hay Worker Thread. “Worker” hiện tại là nhiều WebContentsView/Playwright page trong Main Process, không phải OS worker process.

### 3.6 Lifecycle và shutdown

Startup:

1. đăng ký scheme;
2. cấu hình CDP/Chromium switches;
3. `app.whenReady()`;
4. đăng ký protocol;
5. đăng ký IPC;
6. `createWindow()`;
7. attach hai browser host khi window ready.

Shutdown:

- `window-all-closed` gọi `app.quit()` ngoài macOS.
- Có cleanup khi kết thúc hoặc dừng audio batch.
- Không thấy handler `before-quit`/`will-quit` để checkpoint workflow tổng thể, hủy mọi active run có kiểm soát hoặc đóng toàn bộ browser resources.

### 3.7 Sơ đồ kiến trúc hiện tại

```mermaid
flowchart LR
    U[Người dùng] --> R[React Renderer]
    R --> APP[App.tsx và surfaces]
    APP --> PRE[preload.cjs<br/>podcastStudioApi]
    PRE -->|IPC invoke/events| MAIN[electron/main.cjs]

    MAIN --> PM[ProjectManager]
    MAIN --> PFS[ProjectFileService]
    MAIN --> WTM[WorkflowTemplateManager]
    MAIN --> FSYNC[FirestoreSyncManager]
    MAIN --> GEM[GeminiService]
    MAIN --> CHUNK[Text Chunker]
    MAIN --> CAP[CapCut Parser]

    MAIN --> SSH[ScenarioStudioHost]
    MAIN --> ASH[AiStudioHost]
    SSH --> SViews[Scenario WebContentsView workers]
    ASH --> AViews[Speech WebContentsView workers]
    SSH -->|CDP| PW1[Playwright pages]
    ASH -->|CDP| PW2[Playwright pages]
    PW1 --> GAI[Google AI Studio]
    PW2 --> GAI

    PM --> PJ[project.json]
    WTM --> WT[userData/workflow-templates/*.json]
    SSH --> SR[.podcast-studio/scenario-runs/*/run.json]
    ASH --> AM[audio/manifest.json và WAV]
    FSYNC --> SJ[userData synced JSON]
```

### 3.8 Module điều phối nghiệp vụ

| Module | Vai trò điều phối thực tế |
|---|---|
| `ScenarioStudioHost` | Điều phối prompt steps tuần tự/song song, worker allocation, manifest, cancellation và output files. |
| `AiStudioHost` | Điều phối hàng đợi chunk audio, concurrency 1-4, worker lifecycle, cancellation và audio manifest. |
| `ScenarioRunnerSurface` | Chọn workflow task, preflight input, start point, run mode và trigger run. |
| `AiStudioSurface` | Chuẩn bị chunks, chọn profile/concurrency, tiếp tục phần chưa xong hoặc chạy lại toàn bộ. |
| `WorkflowConfigurator` | Chỉ cấu hình task graph tuyến tính/mapping, không thực thi workflow. |
| `App.tsx` | Điều hướng surface và state ứng dụng, không phải workflow orchestrator. |

---

## 4. Current Podcast Workflow

### 4.1 Nhận xét quan trọng về khái niệm Episode

Repository có hai mô hình lưu trữ chồng lấn:

1. **Project model mới**: thư mục do người dùng chọn, có `project.json`, `script/`, `audio/`, `subtitles/`, `exports/`.
2. **Episode view tương thích**: `AiStudioHost.getEpisodesList()` biểu diễn project đang mở như một episode dựa trên `audio/manifest.json`.

Không có entity Episode độc lập trong database. Project đang là aggregate root gần nhất với Episode.

### 4.2 Luồng thực tế

| Bước | Loại | Kích hoạt | Implementation | Input | Output/Persistence | Thành công/Thất bại | Retry/Rerun/Skip |
|---|---|---|---|---|---|---|---|
| Tạo/mở project | User Task | Người dùng | `ProjectManager.createProject/openProject`; `ProjectHub` | Tên hoặc `project.json` | `project.json`, thư mục chuẩn, recent index | Validate name/schema/path | Có thể mở lại; một active project tại một thời điểm |
| Đồng bộ scenario/profile | Automatic Task do người dùng kích hoạt | Người dùng | `FirestoreSyncManager.syncFromCloud`; Settings/Script surface | Email, optional access token | `synced_configs.json`, `synced_speech_profiles.json` | HTTP thành công; lỗi được trả theo danh sách | Có thể chạy lại; không automatic retry |
| Cấu hình workflow | User Task | Người dùng | `WorkflowConfigurator` | Scenario library, mappings, variables, files | `project.json.workflow` | UI validation trước save | Task có thể enable/disable, reorder |
| Chạy workflow task tạo nội dung | Automatic Task do người dùng kích hoạt | Người dùng chọn từng task | `ScenarioRunnerSurface` → `ScenarioStudioHost.startRun` | Scenario, project task, resolved variables/files | `scenario-runs/<run>/run.json`, output markdown, mapped project files | Prompt output được trích xuất và ghi file; lỗi làm run failed | Có `startAt`; chưa automatic retry/resume |
| Chia script thành chunks | Automatic Task do người dùng kích hoạt | Người dùng | `ChunkPreparationSection` → `splitScriptIntoChunks` | Script text, rules, chunk count, overlap | `.podcast-studio/current_chunks.json`, settings JSON | Trả chunk list; lỗi UI | Có thể clear và split lại |
| Sinh audio chunks | Automatic Task | Người dùng | `AiStudioSurface` → `AiStudioHost.runBatchAutomation` | Chunks, speech profile, concurrency | WAV per chunk, `audio/manifest.json`; status memory | Mỗi chunk completed/error/idle | Chạy lại riêng chunk; continue pending; rerun all |
| Import CapCut JSON | Manual/User Task | Người dùng kéo/chọn file | `CapCutSurface` → `parseCapcutDraft` | JSON CapCut | SRT strings trong UI | Parse thành phrases/words | Có thể import lại |
| Lưu SRT | User Task | Người dùng | `studio:save-srt-file` | SRT content | File do Save dialog chọn | `writeFileSync` thành công | Có thể lưu lại |
| Review audio | User Task | Người dùng | `ReviewSurface` | Audio manifest và WAV | Playback/UI state | Media load thành công | Chọn từng chunk |
| Tạo phonetic/translation | Automatic Task do người dùng kích hoạt | Người dùng | `GeminiService.generatePhonetics/translateScript` | Script text | Chỉ UI state | Gemini response | Chạy lại thủ công; không version/persistence |
| Merge audio | Không có executor thực tế được tìm thấy | N/A | Không có | N/A | N/A | N/A | Chưa triển khai |
| Render/export video | Không có | N/A | Không có FFmpeg/video renderer | N/A | N/A | N/A | Chưa triển khai |
| Thumbnail | Không có | N/A | Không có | N/A | N/A | N/A | Chưa triển khai |

### 4.3 Workflow thực tế

```mermaid
flowchart TD
    A[Tạo hoặc mở Project] --> B[Đồng bộ scenario và speech profile]
    B --> C[Cấu hình workflow task và mapping]
    C --> D{Người dùng chọn task}
    D --> E[ScenarioRunner preflight]
    E -->|Không hợp lệ| E1[Sửa mapping hoặc input]
    E -->|Hợp lệ| F[ScenarioStudioHost chạy prompt]
    F -->|Lỗi| F1[Run failed, người dùng chạy lại]
    F -->|Thành công| G[Ghi run.json và project output]
    G --> H{Còn workflow task?}
    H -->|Có| D
    H -->|Không hoặc người dùng dừng| I[Chọn script làm nguồn audio]
    I --> J[Chia script thành chunks]
    J --> K[Chọn profile và concurrency]
    K --> L[AiStudioHost queue]
    L --> M{Kết quả từng chunk}
    M -->|Completed| N[Ghi WAV và manifest]
    M -->|Error| O[Chạy lại riêng chunk hoặc continue]
    O --> L
    N --> P{Đủ audio?}
    P -->|Chưa| L
    P -->|Đủ| Q[Review từng chunk]
    Q --> R[Người dùng xử lý CapCut bên ngoài]
    R --> S[Import CapCut JSON]
    S --> T[Parse và lưu SRT]
    T --> U[Phonetic/translation tùy chọn]
    U --> V[Không có bước render video trong code]
```

### 4.4 Điểm không được suy diễn

- README nói đến ghép audio, nhưng không tìm thấy executor ghép WAV trong source hiện tại.
- Có thư mục `audio/merged` và path `mergedAudio`, nhưng việc tạo thư mục/path không chứng minh chức năng merge.
- Có thư mục `exports`, nhưng không có video export executor.
- `currentStage` mặc định là `scripts`, nhưng không tìm thấy logic chuyển stage durable.

---

## 5. Current Orchestration Mechanism

### 5.1 Có Workflow Manager hoặc Task Manager không?

**Chưa có Workflow Manager tổng thể.**

- `WorkflowConfigurator` quản lý cấu hình, không quản lý process instance.
- `ScenarioStudioHost` là task/run manager chuyên biệt cho prompt.
- `AiStudioHost` là queue manager chuyên biệt cho audio.
- Không có abstraction chung cho task lifecycle, dependency graph, retry policy, compensation hoặc workflow completion.

### 5.2 Các bước hard-code ở đâu?

- Surface navigation và trạm được hard-code trong `App.tsx`.
- Prompt steps được normalize từ scenario, sau đó chạy bởi `runSequential()` hoặc `runParallel()` trong `ScenarioStudioHost`.
- Audio flow queue → worker → speech adapter → write result nằm trong `AiStudioHost`.
- Quyết định chuyển giữa workflow task cấp project vẫn do người dùng chọn trong `ScenarioRunnerSurface`.
- Chuyển từ scenario generation sang chunking/audio/subtitle là thao tác UI, không phải orchestration tự động.

### 5.3 State machine

**Một phần.** Có các status enum-like nhưng không có state machine library hoặc transition guard tập trung:

- Scenario run: `running`, `completed`, `failed`, `cancelled`.
- Scenario task: `pending`, `running`, `completed`, `failed`, `cancelled`.
- Audio chunk: `queued`, `rendering`, `completed`, `error`, `idle`.

Transition được gán trực tiếp trong code.

### 5.4 Queue

- Audio có in-memory FIFO `taskQueue`, `activeWorkers`, `activeTasks`.
- Scenario parallel dùng local array queue trong `runParallel`.
- Không có durable queue. Process crash làm mất queued work.

### 5.5 Event-driven

**Một phần.** Main gửi progress events tới Renderer. Đây là UI event propagation, chưa phải domain event bus.

### 5.6 Concurrency

- Audio: concurrency được clamp từ 1 đến 4.
- Scenario: parallel worker count được clamp từ 1 đến 5.
- Concurrency chỉ trong một host/run.
- Không có scheduler nhiều project/Episode.
- `ProjectManager.activeProject`, `ScenarioStudioHost.activeRun` và host singleton khiến multi-Episode không an toàn.

### 5.7 Ai quyết định bước kế tiếp?

| Cấp | Chủ thể quyết định |
|---|---|
| Prompt trong một scenario sequential | `ScenarioStudioHost.runSequential()` |
| Prompt trong scenario parallel | `ScenarioStudioHost.runParallel()` |
| Chunk audio tiếp theo | `AiStudioHost.processQueue()` |
| Workflow task project tiếp theo | Người dùng qua `ScenarioRunnerSurface` |
| Trạm tiếp theo trong toàn pipeline | Người dùng |

### 5.8 Failure, retry, duplicate, cancel

- Scenario task lỗi sẽ đánh dấu task/run failed rồi throw. Không automatic retry.
- Scenario có `attempt`, nhưng mỗi run mới tạo task mới với `attempt: 0`; không thấy policy dùng attempt để retry.
- Audio lỗi giữ status `error`, thực hiện cleanup adapter rồi chờ người dùng chạy lại.
- Audio có `AbortController` và stop batch.
- Scenario stop cố click nút Stop trong các Playwright page và persist cancelled.
- Audio không có durable idempotency key. Scenario có input fingerprint để phát hiện stale result, nhưng không khóa duplicate execution.
- `ScenarioStudioHost` ngăn start mới nếu `activeRun.status === 'running'`.
- Audio chưa thấy guard tương đương cho nhiều batch start chồng lấn; `batchGeneration` giảm race về completion event nhưng không phải distributed lock.

### 5.9 Coupling đáng chú ý

1. `ScenarioStudioHost` vừa orchestration, browser automation, persistence, mapping project outputs và session URL management.
2. `AiStudioHost` vừa queue manager, browser/view manager, speech task executor, filesystem writer và activity projection.
3. `electron/main.cjs` là composition root nhưng cũng chứa nhiều application use case trực tiếp.
4. Renderer surfaces chứa preflight, stale detection và quyết định rerun.
5. Service lấy active project qua singleton thay vì nhận explicit execution context.

---

## 6. Database & Persistence

### 6.1 Công nghệ persistence

Không có database quan hệ. Persistence gồm:

- Atomic JSON (`write temp`, `fsync/rename` trong `atomic-file.cjs`);
- Markdown/text/SRT output;
- WAV files;
- local settings JSON;
- Firestore chỉ là nguồn đồng bộ template/profile, không phải workflow persistence.

### 6.2 “Bảng” logic hiện tại

Do không có DB, bảng dưới mô tả logical records/files.

| Record/File | Key chính | Quan hệ | Nội dung chính | Vai trò |
|---|---|---|---|---|
| `project.json` | `id` | Aggregate root | schemaVersion, name, timestamps, currentStage, paths, settings, workflow | Project/Episode metadata |
| `project.json.workflow.tasks[]` | `task.id` | Thuộc project | scenarioId, order, enabled, mappings, outputs | Workflow definition, không phải execution |
| `project.json.workflow.files` | file key | Được task mapping tham chiếu | label, path, kind | Logical artifacts |
| `workflow-templates/*.json` | `templateId` | Dùng để snapshot vào project | metadata, variableDefinitions, files, tasks | Reusable workflow templates |
| `scenario-runs/<runId>/run.json` | `runId` | Có `projectTaskId` | status, fingerprint, task states, outputs, timestamps, errors | Durable scenario execution |
| Scenario task trong `run.json.tasks` | `taskId`/sequence | Thuộc run | status, attempt, workerId, startedAt, completedAt, lastError, outputFile | Prompt execution status |
| `audio/manifest.json` | Project-local | Thuộc project | episode id/name/status/results, audio metadata | Audio result projection |
| `.podcast-studio/current_chunks.json` | sequence trong array | Thuộc project | chunk text/speaker/sequence | Prepared audio input |
| `.podcast-studio/chunker_settings.json` | N/A | Thuộc project | rules/count/overlap | Chunking settings |
| `synced_configs.json` | Theo cấu trúc cloud | userData | scenario templates | Local scenario library |
| `synced_speech_profiles.json` | profile name | userData | voice/profile config | Audio configuration |
| `projects-index.json` | project path/id | userData | recent projects | Project discovery |

### 6.3 Trả lời yêu cầu persistence

1. **Trạng thái Episode:** Không có Episode state chuẩn. `project.currentStage` gần như tĩnh; audio manifest có status riêng.
2. **Trạng thái từng step:** Chỉ scenario prompt task được persist đầy đủ. Audio chunk runtime status chủ yếu ở memory; completed result có trong manifest.
3. **Start/end time:** Scenario task có `startedAt`, `completedAt`; run có `createdAt`, `updatedAt`, `completedAt`. Audio result có metadata được ghi manifest nhưng runtime timing không đồng nhất với scenario.
4. **Lỗi và retry:** Scenario lưu `lastError` và `attempt`; audio error status không được persist như execution record bền vững. Không có retry policy.
5. **Checkpoint:** Không có engine checkpoint. Mỗi scenario task completion là checkpoint thô qua `run.json`.
6. **Lịch sử:** Scenario giữ nhiều run directory. Workflow/template và project không có audit log.
7. **Phục hồi workflow:** Không thể phục hồi workflow tổng thể. Scenario run bị gián đoạn được đánh dấu cancelled khi đọc lại.
8. **Versioning:** Audio tạo thư mục `chunk_NNN`, nên có version vật lý theo run. Script/subtitle không có version model rõ ràng.

### 6.4 Transactions

Không có DB transaction. Atomic write chỉ bảo vệ một file. Các operation sau không atomic với nhau:

- update run manifest + ghi output markdown;
- ghi WAV + update audio manifest;
- update BPMN state tương lai + update business data.

Đây là rủi ro lớn nhất nếu thêm BPMN persistence.

---

## 7. Existing Task Executors

### 7.1 Ma trận executor

| Chức năng | Implementation | Side effects | Gọi độc lập | Phụ thuộc UI/Main | Bọc Service Task | Cancel/Retry |
|---|---|---|---|---|---|---|
| Generate script trực tiếp | `GeminiService.generatePodcastScript()` | HTTP Gemini | Có | Main vì settings/file location, không phụ thuộc React | Có | Không cancel/retry |
| Execute scenario prompts | `ScenarioStudioHost.startRun/runTask/executeTask` | Browser, files, project output | Có qua IPC nhưng là host lớn | Electron Main/WebContentsView | Có sau khi tách adapter | Stop có; retry tự động không |
| Save/edit script | `ProjectFileService.writeTextFile`; `ProjectFilesSurface` | Filesystem | Có | Service Main, editor UI riêng | Có | Không cần retry đặc biệt |
| Split script | `splitScriptIntoChunks()` | Pure; save riêng qua IPC | Có | Không | Rất phù hợp | Deterministic rerun |
| AI Studio speech | `AiStudioHost.executeChunkSpeechOnPage`, `AiStudioSpeechAdapter` | Browser, WAV, manifest | Có qua host | Electron Main/WebContentsView | Có, cần execution context | Cancel có; manual rerun |
| Audio queue | `AiStudioHost.processQueue/runWorkerTask` | Runtime/browser | Không nên tái dùng như executor | Main singleton | Nên thay bằng scheduler/registry | Stop batch |
| Merge audio | Không tìm thấy | N/A | N/A | N/A | Chưa có | N/A |
| WAV Base64 parse/save | `wav-parser.cjs` | Optional file write | Có | Không, trừ Save dialog | Có | Deterministic rerun |
| CapCut import/parse | `parseCapcutDraft()` | Pure | Có | Không | Có | Deterministic rerun |
| Save SRT | Handler `studio:save-srt-file` | Save dialog/file | Có | Electron Main và người dùng | Nên là User Task hoặc file executor | Manual |
| Chinese/Pinyin/Japanese phonetic | `GeminiService.generatePhonetics()` | HTTP | Có | Main settings | Có | Không cancel/retry |
| Translation | `GeminiService.translateScript()` | HTTP | Có | Main settings | Có | Không cancel/retry |
| Video render/export | Không có | N/A | N/A | N/A | Cần phát triển | N/A |
| Thumbnail | Không có | N/A | N/A | N/A | Cần phát triển | N/A |

### 7.2 Tính độc lập của executor

Các ứng viên tái sử dụng tốt:

- `splitScriptIntoChunks`
- `parseCapcutDraft`
- WAV parser/domain helpers
- `GeminiService` sau khi thêm cancellation và explicit request context
- `ProjectFileService`

Các thành phần cần façade hoặc refactor trước khi đăng ký:

- `ScenarioStudioHost`
- `AiStudioHost`

Không nên đăng ký trực tiếp toàn bộ host làm BPMN service vì host đang quản lý cả view, lifecycle, persistence và UI events.

---

## 8. Manual vs Automatic Tasks

| Bước | Phân loại hiện tại | BPMN element phù hợp |
|---|---|---|
| Tạo/mở project | User Task | User Task hoặc process start form |
| Sync Firestore | User-triggered Service Task | Service Task |
| Chọn/configure workflow | User Task | User Task ngoài instance hoặc Call Activity setup |
| Chọn workflow task để chạy | User Task | Nên được process flow tự quyết định; manual override là User Task |
| Scenario prompt execution | Automatic Task | Service Task |
| Chờ Google AI Studio response | External wait trong service | Service Task async hoặc Send/Receive pattern |
| Duyệt/chỉnh script | User Task | User Task |
| Split script | Automatic Task | Service Task |
| Sinh từng audio chunk | Automatic Task | Multi-instance Service Task |
| Xử lý chunk lỗi | User Task hiện tại | Boundary Error + retry gateway/User Task |
| Chạy CapCut bên ngoài | Manual Task/External Event | Manual Task + Receive Task |
| Import CapCut JSON | User Task | User Task |
| Parse subtitle | Automatic Task | Service Task |
| Review audio/subtitle | User Task | User Task |
| Translate/phonetic | Automatic do người dùng bấm | Service Task |
| Render video | Chưa triển khai | Service Task |

### 8.1 Waiting state

Các điểm chờ người dùng hiện nằm trong React state. Không có durable user-task inbox hoặc task claim/complete record. Đóng app khi đang chờ duyệt không làm mất file đã lưu, nhưng không có process instance ghi rõ đang chờ bước nào.

---

## 9. Retry / Resume / Recovery

| Scenario | Code hiện tại | Khi mở lại | Rủi ro | Mức hỗ trợ |
|---|---|---|---|---|
| A. Đóng app khi tạo script scenario | `run.json` được persist trước/sau task. Run đang `running` được logic đọc run đánh dấu `cancelled` và ghi lỗi gián đoạn. | Không tự resume; người dùng chạy lại. | Output có thể đã được tạo nhưng task chưa commit manifest; duplicate khi rerun. | **Partial** |
| B. 5 audio segment, segment 3 lỗi | Chunk 3 thành `error`; các worker/chunk khác tiếp tục. UI cho chạy lại riêng chunk hoặc continue pending. | Runtime `chunkStatuses` mất; manifest giữ completed results. UI dựng lại completed result từ manifest. | Error details và queued state không durable; duplicate run directories. | **Partial** |
| C. Đóng app khi chờ duyệt script | Không có durable User Task. File output và scenario run completed vẫn còn. | Mở project lại, người dùng tự xác định bước tiếp. | Mất workflow waiting state. | **Partial** về dữ liệu, **Not Supported** về workflow |
| D. FFmpeg lỗi sau audio | Không có FFmpeg executor. | Không áp dụng. | Không có video task/recovery. | **Not Supported** |
| E. AI Studio timeout/mất kết nối | Adapter có timeout/error classification và cleanup; run/chunk thành failed/error. | Không tự reconnect/resume task. | Có thể tạo output phía Google nhưng local chưa ghi, gây duplicate. | **Partial** |
| F. Tạo lại riêng audio segment | UI gọi `generateSingleChunkAudio`; host enqueue một chunk. | Kết quả tạo version/run mới trong audio directory. | Cần xác định “latest” và idempotency rõ hơn. | **Supported** |
| G. Quay lại bước trước chỉnh sửa | Người dùng sửa file/input; fingerprint scenario nhận biết stale result và yêu cầu regenerate. | Dữ liệu cũ vẫn có trong run history. | Không có invalidation propagation tự động sang downstream audio/subtitle. | **Partial** |
| H. Hai Episode đồng thời | Một active project, một scenario active run và host singleton. | Không có scheduler/project-scoped instance. | Output có thể gắn nhầm project nếu active project đổi giữa task dài. | **Not Supported** |

### 9.1 Nhận định recovery

`ScenarioStudioHost` có nền tảng persistence tốt nhất:

- `runId`;
- input fingerprint;
- task status;
- attempt;
- timestamps;
- output file;
- last error.

Tuy nhiên, nó là execution journal chứ chưa phải resumable engine. Cần policy rõ:

- task `running` khi crash chuyển thành `interrupted`, không nên mặc định `cancelled`;
- executor phải công bố idempotency/reconciliation strategy;
- resume phải xác minh output artifact trước khi chạy lại.

---

## 10. BPMN Compatibility Matrix

| Năng lực | Hiện trạng | Khoảng trống |
|---|---|---|
| Process definition | Workflow task list trong `project.json` | Chưa có BPMN XML, gateways, events, subprocess |
| Service task execution | Có nhiều service cụ thể | Chưa có registry/contract chung |
| User task | UI screens tồn tại | Chưa có durable user task record/complete API |
| Parallel work | Audio và scenario hỗ trợ worker pool | Chưa gắn với BPMN token/concurrency policy |
| Error handling | Error status và UI | Chưa có boundary error, retry policy |
| Cancellation | Có stop cho scenario/audio | Chưa có process-wide cancellation token |
| Persistence | JSON manifests | Chưa có atomic engine snapshot + business commit |
| Recovery | Scenario journal | Chưa có recover/resume |
| Idempotency | Fingerprint một phần | Chưa có execution key/unique constraint |
| Versioning | Template schema và audio run folders | Chưa có process definition versioning |
| Multi-instance | Audio chunk queue tương tự | Chưa có BPMN multi-instance implementation |
| Timer/event | Không có | Cần scheduler và durable subscriptions |
| Audit | Scenario run history | Chưa thống nhất toàn workflow |

---

## 11. bpmn-engine Integration Assessment

### 11.1 Có thể nhúng vào Main Process không?

**Có.** Đây là vị trí hợp lý cho giai đoạn đầu vì:

- service và filesystem đều ở Main;
- renderer đã có IPC boundary;
- automation cần WebContentsView thuộc Main;
- tránh chuyển Playwright page hoặc Electron object qua process boundary.

Engine không nên chạy trong Renderer vì reload/UI crash có thể làm mất runtime và renderer không được quyền filesystem/native service.

### 11.2 Có nên dùng Utility Process?

**Chưa nên ở giai đoạn đầu.** Utility Process phù hợp sau khi:

- engine adapter không còn giữ Electron object;
- persistence API rõ ràng;
- command/event protocol ổn định;
- cần isolation CPU/memory hoặc chống engine crash ảnh hưởng Main.

Ngay cả khi engine chuyển sang Utility Process, browser task executor vẫn cần command sang Main Process.

### 11.3 Task Executor Registry

Cần phát triển mới, ví dụ contract:

```ts
interface TaskExecutionContext {
  processInstanceId: string;
  executionId: string;
  projectId: string;
  projectDirectory: string;
  input: Record<string, unknown>;
  signal: AbortSignal;
}

interface TaskExecutor {
  type: string;
  execute(context: TaskExecutionContext): Promise<TaskExecutionResult>;
  reconcile?(context: TaskExecutionContext): Promise<ReconcileResult>;
}
```

Registry tối thiểu:

- `scenario.execute`
- `script.split`
- `audio.generateChunk`
- `subtitle.parseCapCut`
- `text.phonetic`
- `text.translate`
- tương lai `audio.merge`, `video.render`

### 11.4 Workflow Manager

Cần một application service sở hữu:

- deploy/version definition;
- create process instance;
- start/resume/cancel;
- correlate user completion/external events;
- save engine state;
- dispatch executor;
- emit renderer projections;
- concurrency quotas.

`electron/main.cjs` chỉ nên expose IPC tới manager, không chứa orchestration detail.

### 11.5 Schema/persistence cần bổ sung

Khuyến nghị SQLite trong tương lai thay vì tiếp tục mở rộng nhiều JSON:

- `workflow_definitions`
- `workflow_instances`
- `workflow_snapshots`
- `task_executions`
- `user_tasks`
- `execution_events`
- `artifact_versions`
- `resource_locks`

Tối thiểu mỗi task execution cần:

- execution ID duy nhất;
- process instance/version;
- BPMN activity ID;
- project ID;
- status;
- attempt/max attempts;
- idempotency key;
- input/output references;
- error code/message/details;
- created/started/completed timestamps;
- heartbeat/lease owner cho long-running task.

### 11.6 `engine.getState()`, `recover()`, `resume()`

Snapshot nên gắn với `workflow_instances`, không lưu trong `project.json`. Project chỉ nên giữ active process instance ID và projection nhẹ.

Checkpoint đề xuất:

1. trước dispatch task;
2. khi task chuyển sang running;
3. sau khi executor commit output;
4. trước/ sau signal engine;
5. khi vào user wait/timer;
6. khi cancel hoặc app shutdown.

Không được giả định `bpmn-engine` tự cung cấp durable queue, atomic storage hoặc retry. Application phải tự xây.

### 11.7 Đồng bộ BPMN và business data

Không thể có transaction thật giữa SQLite và filesystem nếu output là WAV/Markdown. Nên dùng transactional outbox + artifact commit protocol:

1. tạo execution record `running`;
2. executor ghi output vào staging path;
3. fsync và rename sang immutable artifact path;
4. transaction DB ghi artifact, task completed, engine snapshot và outbox event;
5. projector cập nhật `project.json`/manifest nếu cần tương thích.

Recovery dùng execution record + artifact hash để reconcile.

### 11.8 Playwright task dài

Không giữ BPMN engine call stack chờ browser task hàng phút. Nên:

- service task tạo async job;
- browser scheduler nhận job;
- update heartbeat/progress;
- khi hoàn tất, signal/correlate kết quả về process instance;
- cancellation đi qua per-execution `AbortController`;
- lease timeout phát hiện orphan job;
- reconcile Google AI Studio session/output trước retry.

### 11.9 Browser concurrency

Thay hai mức concurrency riêng lẻ bằng `BrowserAutomationScheduler` dùng quota:

- global max browser workers;
- quota theo task type;
- quota theo project/process;
- một lease cho mỗi WebContentsView;
- priority và fair scheduling;
- không chạy hai execution có cùng idempotency key.

Giới hạn hiện tại 4 audio workers và 5 scenario workers là dữ liệu khởi đầu hợp lý, nhưng không nên cộng thành 9 worker mặc định khi tài nguyên máy không được đo.

### 11.10 Multi-Episode

Cần loại bỏ phụ thuộc implicit vào `getActiveProject()` trong executor. Mọi execution phải nhận explicit immutable `projectId/projectDirectory`.

Mỗi Episode/Project cần:

- process instance riêng;
- task history riêng;
- cancellation token riêng;
- browser resource lease;
- artifact namespace riêng.

### 11.11 Rủi ro thay orchestration

1. Double execution khi engine resume nhưng external side effect đã hoàn thành.
2. Race nếu active project thay đổi giữa browser run.
3. Mất tương thích với run/audio manifests hiện tại.
4. Browser automation không deterministic do UI Google thay đổi.
5. Snapshot engine lớn hoặc không tương thích khi đổi BPMN version.
6. User task và renderer lifecycle bị nhầm lẫn.
7. Parallel gateway có thể vượt quota browser.
8. Retry tự động có thể phát sinh chi phí AI và duplicate output.

---

## 12. bpmn-js Integration Assessment

### 12.1 Khả năng tích hợp UI

React 19 + Vite có thể host `bpmn-js` trong một surface riêng. Ứng dụng không dùng React Router nên cần thêm surface ID và sidebar entry.

Không nên đặt designer vào `WorkflowConfigurator` ngay lập tức. Giai đoạn chuyển đổi nên:

- giữ configurator hiện tại;
- thêm Workflow Designer độc lập;
- cho phép import/export BPMN XML;
- map service task `type` sang executor registry;
- thêm validation trước deploy.

### 12.2 Lưu BPMN XML

Có thể lưu:

- định nghĩa dùng chung trong app data;
- snapshot definition đã deploy theo version;
- project chỉ tham chiếu definition ID/version.

Không nên sửa XML đã được instance đang chạy sử dụng. Mỗi save/deploy tạo version mới.

### 12.3 Hiển thị tiến độ

Có thể dùng overlays/markers dựa trên projection:

- active;
- completed;
- failed;
- waiting user;
- cancelled.

Renderer không nên đọc trực tiếp engine state. Workflow Manager cung cấp DTO theo activity ID.

### 12.4 Template management

`WorkflowTemplateManager` hiện quản lý JSON workflow template và có thể được giữ để migration. Nó chưa phải BPMN repository vì thiếu:

- XML;
- version/deployment ID;
- validation result;
- executor bindings;
- migration policy;
- active/deprecated lifecycle.

---

## 13. Risks & Technical Debt

### 13.1 A. Giữ nguyên hoặc tái sử dụng gần như nguyên trạng

- Atomic file helpers.
- Text chunker và unit tests.
- CapCut parser và unit tests.
- WAV parser/domain validation.
- Project file sandbox/path validation.
- Embedded browser shell/controller.
- Project directory convention.
- Firestore sync cho scenario/profile.
- Workflow mapping UI trong giai đoạn chuyển tiếp.

### 13.2 B. Cần chỉnh sửa

- `ScenarioStudioHost`: tách browser adapter, task executor, persistence và scheduler.
- `AiStudioHost`: tách queue/scheduler khỏi speech execution và artifact persistence.
- `ProjectManager`: hỗ trợ explicit project context thay vì chỉ active singleton.
- `electron/main.cjs`: giảm use case logic, chuyển sang managers/controllers.
- `ScenarioRunnerSurface`: chuyển từ trực tiếp start host sang Workflow Manager commands.
- `AiStudioSurface`: hiển thị execution projection thay vì giữ primary runtime state.
- `project.json`: thêm process reference/projection nhưng không nhồi engine snapshot.

### 13.3 C. Cần phát triển mới

- BPMN Runtime Adapter.
- Workflow Manager.
- Task Executor Registry.
- Durable Job Queue.
- Workflow Persistence.
- Recovery Manager.
- User Task Manager.
- Artifact Registry/versioning.
- Browser Automation Scheduler.
- Resource lock/lease.
- Definition Repository.
- Workflow Designer.
- Workflow monitoring/progress projection.
- Audio merge executor.
- Video render/export executor.

### 13.4 Technical debt ưu tiên

| Mức | Vấn đề | Hậu quả |
|---|---|---|
| Cao | Active project singleton trong long-running executor | Có nguy cơ output sang project sai khi đổi project |
| Cao | Không durable queue/idempotency | Crash/retry có thể duplicate hoặc mất task |
| Cao | Workflow config bị xem như workflow runtime | Không có trạng thái process end-to-end |
| Cao | Audio runtime status ở memory | Không resume an toàn |
| Trung bình | Host classes quá nhiều trách nhiệm | Khó test và đăng ký executor |
| Trung bình | Không shutdown checkpoint | Run có thể thành orphan/interrupted |
| Trung bình | JSON không có transaction đa record | Engine/business state lệch nhau |
| Thấp | README không hoàn toàn phản ánh implementation | Dễ đánh giá nhầm merge/video đã có |

---

## 14. Recommended Migration Strategy

### Giai đoạn 0: Đóng băng contract hiện tại

- Viết characterization tests cho scenario manifest và audio manifest.
- Ghi rõ trạng thái nào durable.
- Thêm test active-project switching trong long-running task.
- Không đưa BPMN vào trước khi có execution IDs và explicit project context.

### Giai đoạn 1: Chuẩn hóa executor

- Tạo `TaskExecutor` contract.
- Bọc `splitScriptIntoChunks` và `parseCapcutDraft` trước.
- Bọc Gemini operations.
- Tách `ScenarioTaskExecutor` khỏi view management.
- Tách `GenerateAudioChunkExecutor` khỏi `AiStudioHost`.

### Giai đoạn 2: Durable execution store

- Dùng SQLite embedded trong Electron.
- Tạo workflow definition/instance/task execution/artifact/outbox tables.
- Import hoặc projection từ scenario run JSON.
- Giữ JSON manifests để tương thích UI trong thời gian chuyển tiếp.

### Giai đoạn 3: Workflow Manager và scheduler

- Một command API: start, cancel, complete user task, retry task, recover.
- Global browser worker quota.
- Per-process execution context.
- Idempotency key và reconciliation.

### Giai đoạn 4: Pilot `bpmn-engine`

Pilot nhỏ:

```text
Start
→ Generate/execute one script scenario
→ User review
→ Split script
→ End
```

Không chọn audio multi-instance hoặc video làm pilot đầu tiên vì browser speech concurrency và artifact sizes phức tạp hơn.

### Giai đoạn 5: Audio multi-instance

- Model mỗi chunk là collection item.
- Giới hạn concurrency qua scheduler, không chỉ BPMN parallelism.
- Boundary error + user retry decision.
- Artifact version cho từng chunk.

### Giai đoạn 6: `bpmn-js`

- Read-only viewer trước.
- Overlay runtime status.
- Sau đó mới bật editing/deploy.
- Validation executor binding trước khi deploy.

### Giai đoạn 7: Video pipeline

Chỉ thêm BPMN task sau khi có executor thật cho:

- merge audio;
- subtitle validation;
- FFmpeg render;
- export;
- thumbnail nếu cần.

### Tiêu chí thành công

- Kill app giữa task và mở lại không duplicate side effect.
- Có thể resume từ user task.
- Có thể retry riêng execution lỗi.
- Hai projects chạy đồng thời không chia sẻ nhầm path/session.
- UI reload không ảnh hưởng engine.
- Mọi transition có audit record.

---

## 15. Open Questions

1. Project có chính thức tương đương Episode hay một Project có thể chứa nhiều Episode?
2. Workflow task trong `project.json` đại diện cho toàn pipeline hay chỉ nhóm script scenario?
3. Khi chạy lại task, output cũ phải overwrite, tạo version hay yêu cầu người dùng chọn?
4. Google AI Studio session có được dùng chung giữa task/project không?
5. Giới hạn concurrency thực tế theo RAM/CPU và tài khoản Google là bao nhiêu?
6. Có yêu cầu chạy workflow khi app chưa mở UI không?
7. User Task có cần assignment/role hay chỉ một người dùng local?
8. Có cần rollback/compensation khi downstream đã tạo output?
9. File project có cần portable hoàn toàn giữa máy không?
10. Có yêu cầu mã hóa token/settings tại rest không?
11. CapCut luôn là bước ngoài ứng dụng hay sẽ được tự động hóa?
12. Video output mục tiêu, codec, resolution và subtitle burn-in là gì?
13. Có cần migrate các scenario run/audio manifest hiện có vào execution store?
14. Workflow definition đang chạy có được phép nâng version giữa chừng không?

---

## 16. Source File Reference Index

| File | Vai trò |
|---|---|
| `package.json` | Dependency versions và verification scripts |
| `electron/main.cjs` | Electron lifecycle, composition root, IPC handlers |
| `electron/preload.cjs` | Renderer/Main API contract |
| `electron/project-manager.cjs` | Project schema, active project, workflow persistence |
| `electron/project-file-service.cjs` | Project file sandbox và text/media access |
| `electron/workflow-template-manager.cjs` | JSON workflow templates |
| `electron/scenario-studio-host.cjs` | Scenario execution, manifests, status, cancellation |
| `electron/ai-studio-host.cjs` | Audio queue, worker pool, manifests, cancellation |
| `electron/ai-studio-speech-adapter.cjs` | Google AI Studio speech automation |
| `electron/ai-studio-speech-domain.cjs` | Speech domain helpers |
| `electron/text-chunker.cjs` | Script splitting |
| `electron/capcut-parser.cjs` | CapCut JSON parsing/SRT generation |
| `electron/wav-parser.cjs` | Base64/WAV parsing and save |
| `electron/gemini-service.cjs` | Script, phonetic and translation calls |
| `electron/firestore-sync.cjs` | Firestore REST sync |
| `electron/atomic-file.cjs` | Atomic local persistence |
| `electron/power-controller.cjs` | Long-running task sleep prevention |
| `src/App.tsx` | Renderer shell và surface navigation |
| `src/types.ts` | Renderer data contracts |
| `src/workflow-utils.ts` | Workflow helpers |
| `src/components/WorkflowConfigurator.tsx` | Workflow definition editor |
| `src/components/ChunkPreparationSection.tsx` | Chunk preparation |
| `src/components/EmbeddedBrowserShell.tsx` | Shared worker browser UI |
| `src/components/useEmbeddedBrowserController.ts` | Browser lifecycle/controller UI |
| `src/surfaces/ScenarioRunnerSurface.tsx` | Scenario preflight, run/rerun UI |
| `src/surfaces/AiStudioSurface.tsx` | Audio generation and chunk rerun UI |
| `src/surfaces/CapCutSurface.tsx` | Subtitle import/export UI |
| `src/surfaces/ReviewSurface.tsx` | Audio review/phonetic/translation UI |
| `src/surfaces/ActivitySurface.tsx` | Audio activity projection |
| `src/surfaces/ProjectFilesSurface.tsx` | Project artifact editor |

---

## Kết luận

Daily Podcast Studio đã có nhiều thành phần quan trọng để tiến tới BPMN: project-scoped artifacts, workflow configuration, scenario execution journal, browser worker pools, cancellation và atomic file writes. Tuy nhiên, hệ thống hiện chưa có orchestration end-to-end, durable job queue, engine snapshot, user-task persistence, idempotency tổng quát hoặc multi-project isolation.

Hướng ít rủi ro nhất là không thay các executor đang hoạt động, mà tách chúng sau một `TaskExecutor Registry`, xây Workflow Manager và durable execution store trước, rồi mới đưa `bpmn-engine` vào điều phối. `bpmn-js` nên được thêm sau runtime pilot, bắt đầu ở chế độ viewer và progress overlay trước khi cho phép người dùng thiết kế/deploy workflow.
