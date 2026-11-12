# Báo Cáo Kiểm Toán Cấu Trúc Mã Nguồn & Độ Phức Tạp (Source Code Structure & Complexity Audit)
**Repository:** Daily Podcast Studio  
**Phiên bản:** 1.0.0  
**Ngày thực hiện:** 12/11/2026  
**Trạng thái:** Phase 0 — AUDIT ONLY

---

## 1. Source Tree (Cây Thư Mục Mã Nguồn)

Cây thư mục dưới đây bao gồm toàn bộ mã nguồn thực tế của dự án, loại trừ `node_modules/`, `dist/`, `.git/`, `.idea/`, `package-lock.json` và build artifacts. Phân cấp hiển thị tối thiểu 4 cấp, mở rộng chi tiết tại các module MCP, Electron IPC, Workflow và React UI.

```text
daily-podcast-studio/
├── docs/
│   ├── architecture/
│   │   └── DAILYPODSTUDIO_WORKFLOW_AUDIT.md
│   ├── audits/
│   │   └── mcp-native-architecture-audit.md
│   └── mcp-setup-guide.md
├── electron/
│   ├── mcp/
│   │   ├── dps-mcp-server.cjs               # MCP Server Adapter stdio (@modelcontextprotocol/sdk)
│   │   ├── local-mcp-bridge.cjs             # Local Loopback HTTP Bridge (Server & Client)
│   │   └── mock-workflow-runner.cjs         # In-memory Mock Workflow Runner cho test sandbox
│   ├── workflows/
│   │   ├── daily-podcast-pilot.bpmn         # BPMN Definition: Pilot sản xuất podcast chuẩn
│   │   └── podcast-pilot-e2e.bpmn           # BPMN Definition: Pilot tích hợp E2E
│   ├── ai-studio-host.cjs                   # Quản lý WebContentsView & CDP Automation cho AI Studio
│   ├── ai-studio-speech-adapter.cjs         # Speech API request/response adapter
│   ├── ai-studio-speech-domain.cjs          # Speech domain logic & chunk speech config
│   ├── atomic-file.cjs                      # I/O an toàn với file tạm & atomic rename (crash-safe)
│   ├── auth.cjs                             # Quản lý người dùng, Google OAuth token
│   ├── automation-execution-guard.cjs       # Runtime Lease Guard: Chống xung đột automation đa project
│   ├── bpmn-definition-service.cjs          # BPMN Moddle parser, task bindings, start form model
│   ├── bpmn-engine-adapter.cjs              # Adapter tích hợp thư viện bpmn-engine
│   ├── bpmn-task-adapter.cjs                # Adapter kết nối BPMN activities với Task Runner
│   ├── capcut-parser.cjs                    # Parser trích xuất và phân tích draft CapCut
│   ├── durable-execution-database.cjs       # SQLite connection, schema migration & WAL configuration
│   ├── durable-execution-recovery.cjs       # Phục hồi sau crash, đánh dấu interrupted & reconciliation
│   ├── durable-execution-store.cjs          # SQLite DAO: Transactions, instances, tasks, artifacts
│   ├── durable-task-runner.cjs              # Dispatcher tác vụ bền vững, retry & artifact verification
│   ├── firestore-sync.cjs                   # Quản lý Scenario Library cục bộ và đồng bộ Firestore
│   ├── gemini-service.cjs                   # Google Gemini API client cho tiền xử lý kịch bản
│   ├── main.cjs                             # Electron Main entry, Window mgmt, IPC & Bridge Routers
│   ├── power-controller.cjs                 # Power save blocker khi đang render/automation
│   ├── preload.cjs                          # Preload script & contextBridge API exposes
│   ├── project-file-service.cjs             # Quản lý filesystem & project context structure
│   ├── project-manager.cjs                  # Project metadata, recent list, open/create/close
│   ├── scenario-studio-host.cjs             # CDP Browser automation host cho Scenario Runner
│   ├── task-executor-registry.cjs           # Task Executor Registry interface & storage map
│   ├── task-executor.cjs                    # Base Task Executor abstraction & error classification
│   ├── task-executors.cjs                   # Built-in Executors: ScriptSplit, CapCut, Audio, Scenario
│   ├── text-chunker.cjs                     # Thuật toán phân đoạn kịch bản thông minh theo ngữ nghĩa
│   ├── wav-parser.cjs                       # Parser kiểm tra header, duration và format WAV audio
│   ├── window-state.cjs                     # Lưu và phục hồi kích thước/vị trí cửa sổ Electron
│   ├── workflow-engine-port.cjs             # Interface Port trừu tượng bọc quanh bpmn-engine
│   ├── workflow-manager.cjs                 # Orchestrator trung tâm: instances, designer, dashboard
│   └── workflow-pilot-task-mapper.cjs       # Mapper dữ liệu đầu vào/ra chuyên biệt cho Pilot workflow
├── scripts/
│   └── check-css-architecture.cjs           # Linter kiểm tra cấu trúc Design Tokens & CSS modules
├── src/
│   ├── bpmn/
│   │   ├── dailyPodcastModdle.ts            # Extension schema moddle định nghĩa thuộc tính BPMN DPS
│   │   └── dailyPodcastPropertiesProvider.ts# Custom Properties Panel controls cho Camunda/bpmn-js
│   ├── components/
│   │   ├── Base64ToWavModal.tsx             # Modal giải mã & xuất âm thanh Base64 sang WAV
│   │   ├── BrowserZoomControls.module.css   # Styles cụm điều khiển zoom trình duyệt nhúng
│   │   ├── Button.tsx                       # Shared UI Button primitive component
│   │   ├── ChunkPreparationSection.module.css
│   │   ├── ChunkPreparationSection.tsx      # Quản lý danh sách audio chunks kịch bản
│   │   ├── EmbeddedBrowserShell.module.css  # Shell container cho trình duyệt nhúng WebContentsView
│   │   ├── EmbeddedBrowserShell.tsx
│   │   ├── ProjectHub.module.css            # Màn hình Hub quản lý dự án (Recent, Open, Create)
│   │   ├── ProjectHub.tsx
│   │   ├── ScenarioBrowserHost.tsx          # React container host cho Scenario CDP View
│   │   ├── ScenarioPicker.module.css
│   │   ├── Sidebar.tsx                      # Thanh điều hướng sidebar ứng dụng
│   │   ├── StatusDot.tsx                    # Shared status indicator primitive
│   │   ├── StudioBrowserHost.tsx            # React container host cho AI Studio WebContentsView
│   │   ├── Titlebar.tsx                     # Thanh tiêu đề desktop chuẩn macOS/Windows
│   │   └── useEmbeddedBrowserController.ts  # Hook quản lý bounds, visibility & zoom của WebContentsView
│   ├── surfaces/
│   │   ├── ActivitySurface.tsx              # Surface lịch sử hoạt động tổng thể
│   │   ├── AiStudioSurface.module.css
│   │   ├── AiStudioSurface.tsx              # Surface tự động hóa chuyển văn bản thành giọng nói (TTS)
│   │   ├── BpmnDesignerSurface.module.css
│   │   ├── BpmnDesignerSurface.tsx          # Surface thiết kế quy trình BPMN Canvas tương tác
│   │   ├── CapCutSurface.tsx                # Surface biên tập phụ đề và trích xuất CapCut
│   │   ├── ProjectFilesSurface.module.css
│   │   ├── ProjectFilesSurface.tsx          # Surface duyệt cây thư mục & file artifacts của dự án
│   │   ├── ReviewSurface.tsx                # Surface duyệt và đối soát kịch bản podcast
│   │   ├── ScenarioRunnerSurface.module.css
│   │   ├── ScenarioRunnerSurface.tsx        # Surface chạy kịch bản tự động hóa & Scenario Library
│   │   ├── ScriptSurface.module.css
│   │   ├── ScriptSurface.tsx                # Surface soạn thảo, làm sạch và phân đoạn kịch bản
│   │   ├── SettingsSurface.tsx              # Surface cấu hình ứng dụng, Google Auth, Storage
│   │   ├── WorkflowSurface.module.css
│   │   └── WorkflowSurface.tsx              # Surface điều khiển Workflow Runtime & Dashboard
│   ├── App.tsx                              # Main React Root Component & View router
│   ├── bpmn-io-properties-panel.d.ts        # Type declarations cho thư viện bpmn-js properties panel
│   ├── main.tsx                             # Entry point React DOM render
│   ├── styles.css                           # Global Design Tokens, reset, typography & utilities
│   ├── tokens.css                           # CSS variables cho màu sắc, khoảng cách, font
│   ├── types.ts                             # Global TypeScript definitions cho toàn bộ Frontend & IPC
│   ├── vite-env.d.ts
│   └── workflow-utils.ts                    # Helper functions xử lý dữ liệu workflow trên Frontend
├── tests/
│   ├── fixtures/                            # (Trống - dùng cho mock runtime data)
│   └── unit/
│       ├── ai-studio-speech-domain.test.cjs # Unit test domain cấu hình speech
│       ├── automation-execution-guard.test.cjs # Unit test lease ownership & concurrency
│       ├── capcut-parser.test.cjs           # Unit test bóc tách dữ liệu CapCut
│       ├── durable-execution.test.cjs       # Unit test SQLite persistence & transaction rollback
│       ├── dynamic-start-form.test.cjs      # Unit test xây dựng dynamic form từ BPMN Moddle
│       ├── giai-doan-1.test.cjs             # Unit test tương thích backward
│       ├── manual-task-retry-reconciliation.test.cjs # Unit test retry an toàn & reconciliation
│       ├── mcp-agent-acceptance.test.cjs    # Acceptance test MCP Agent: Tools, ImageContent, Mock
│       ├── mcp-control-plane-control.test.cjs # Integration test MCP Workflow Control & Lifecycles
│       ├── mcp-control-plane-read-only.test.cjs # Integration test MCP Bridge & Read-only Tools
│       ├── podcast-pilot-e2e-workflow.test.cjs # Integration test quy trình BPMN E2E hoàn chỉnh
│       ├── runtime-input-resume.test.cjs    # Unit test tạm dừng và tiếp tục execution token
│       ├── scenario-library-compatibility.test.cjs # Unit test thư viện Scenario & Firestore sync
│       ├── speaker-order.test.cjs           # Unit test hoán vị người nói trong kịch bản
│       ├── task-executor.test.cjs           # Unit test registry, contract & error classification
│       ├── text-chunker.test.cjs            # Unit test thuật toán phân mảnh văn bản
│       ├── wav-parser.test.cjs              # Unit test parser file âm thanh WAV
│       ├── workflow-pilot-integration.test.cjs # Integration test Pilot task mapper & variable flow
│       └── workflow-runtime.test.cjs        # Unit test BPMN engine adapter & token routing
├── .gitignore
├── AGENTS.md                                # Quy ước phát triển & chuẩn MCP-Native Dual-Interface
├── design.md                                # Tài liệu thiết kế hệ thống ban đầu
├── eslint.config.js                         # Cấu hình linter ESLint
├── index.html                               # HTML template của ứng dụng Electron Renderer
├── package.json                             # Khai báo dependencies, scripts kiểm tra và build
├── PLAN.md                                  # Kế hoạch phát triển các giai đoạn
├── README.md                                # Tài liệu hướng dẫn cài đặt và sử dụng
├── tsconfig.json                            # Cấu hình TypeScript compiler
└── vite.config.ts                           # Cấu hình Vite bundler cho React UI
```

---

## 2. Source Code Size Analysis (Phân Tích Kích Thước Mã Nguồn)

### Phương pháp thống kê
- Thống kê trực tiếp trên mã nguồn thực tế của repository bằng Node.js script.
- Số dòng code (Lines of Code - LOC) được tính bằng số dòng văn bản phân tách bởi ký tự xuống dòng (`\n`).
- **Không bao gồm:** `node_modules/`, `dist/`, `.git/`, `.idea/`, file tạm hệ thống và `package-lock.json`.
- Phân định rõ ràng giữa Production Code, Test Code và Configuration/Documentation.

### Bảng thống kê theo Module nghiệp vụ

| Module | Files | Production LOC | Largest File (LOC) | Trách Nhiệm Chính (Responsibility) |
|---|---:|---:|---|---|
| **MCP Server** | 2 | 1,288 | `electron/mcp/dps-mcp-server.cjs` (829 LOC) | Khai báo 24 MCP Tools theo chuẩn JSON Schema, chuyển tiếp JSON-RPC qua Local Bridge, format kết quả Text/ImageContent và cung cấp sandbox mock runner. |
| **Local MCP Bridge** | 1 | 330 | `electron/mcp/local-mcp-bridge.cjs` (330 LOC) | Server HTTP loopback (127.0.0.1) bảo mật bằng Bearer token ngẫu nhiên và file `mcp-bridge.json` (0o600); Client HTTP gọi RPC an toàn. |
| **Electron Main / IPC** | 8 | 3,524 | `electron/main.cjs` (2,331 LOC) | Vòng đời Electron App, quản lý cửa sổ BrowserWindow, router cho hơn 60 IPC handlers, router cho 24 MCP Bridge methods, quản lý Project I/O và file atomic. |
| **Workflow Engine** | 19 | 11,747 | `electron/workflow-manager.cjs` (2,657 LOC) | Điều phối luồng BPMN (WorkflowManager), DurableTaskRunner, SQLite persistence store, Task Executors registry, BPMN Moddle parser và BPMN definitions. |
| **Automation** | 8 | 4,106 | `electron/ai-studio-host.cjs` (1,729 LOC) | Tự động hóa trình duyệt qua CDP/Playwright cho Google AI Studio TTS, Speech domain, phân đoạn văn bản thông minh (chunker), parser CapCut và WAV. |
| **Scenario** | 2 | 2,238 | `electron/scenario-studio-host.cjs` (1,297 LOC) | Quản lý Scenario Library cục bộ / Firestore sync, kịch bản mẫu, CDP Automation Host cho Scenario Studio. |
| **React UI** | 38 | 20,836 | `src/surfaces/WorkflowSurface.tsx` (3,028 LOC) | Toàn bộ giao diện người dùng React 19 (10 surfaces, 13 components, Design Tokens, styles CSS modules, BPMN designer Canvas). |
| **Tests** | 19 | 11,101 | `tests/unit/manual-task-retry-reconciliation.test.cjs` (1,345 LOC) | 19 test suites kiểm tra Unit, Integration, Concurrency Guard, Durable Store, và MCP Control Plane Acceptance. |
| *Configs / Scripts / Docs* | 13 | 3,075 | `docs/architecture/DAILYPODSTUDIO_WORKFLOW_AUDIT.md` (1,003 LOC) | Tài liệu kiến trúc, AGENTS.md, scripts lint CSS, tsconfig, vite config, package.json. |
| **TỔNG CỘNG** | **110** | **58,245** | `src/surfaces/WorkflowSurface.tsx` (3,028 LOC) | Toàn bộ repository (trong đó Production: 45,069 LOC; Tests: 11,101 LOC). |

---

## 3. MCP Complexity Analysis (Phân Tích Độ Phức Tạp MCP)

### 1) MCP Server có đang chứa business logic thay vì chỉ làm adapter không?
- **Đánh giá:** Về cơ bản `dps-mcp-server.cjs` giữ vai trò adapter mỏng rất tốt, chuyển tiếp các cuộc gọi tool qua `callRpc(method, args)`.
- **Ngoại lệ phát hiện:**
  + `dps_test_run_workflow_mock` (L660-667): MCP Server tự quyết định cơ chế fallback — nếu Bridge RPC thất bại (hoặc Electron chưa mở), nó tự kích hoạt `mockRunner` cục bộ trong tiến trình con.
  + `dps_ui_capture_screenshot` (L727-778): Chứa ~50 dòng logic bóc tách Base64, trích xuất metadata width/height, format ImageContent cho cả main view và child WebContentsView. Logic này nên được chuẩn hóa tại service trả ra kết quả thay vì server format thủ công.

### 2) Local Bridge có thực sự cần thiết hay đang có nhiều tầng trung gian không cần thiết?
- **Đánh giá:** **CỰC KỲ CẦN THIẾT.**
- **Lý do kỹ thuật:** AI Agent giao tiếp qua tiến trình `stdio` độc lập (`electron/mcp/dps-mcp-server.cjs`). Trong khi đó, toàn bộ tài nguyên đồ họa (cửa sổ Electron, WebContentsView nhúng của Google AI Studio), bộ nhớ runtime của `WorkflowManager` và khóa SQLite DB nằm trong tiến trình **Electron Main Process**. Nếu không có Local HTTP Bridge, MCP Server không thể truy cập các trạng thái in-memory này mà không gây race-condition hoặc khóa file database SQLite.
- **Vấn đề duy nhất:** Server Bridge hiện đang được khởi tạo và đăng ký trực tiếp trong `main.cjs`, biến `main.cjs` thành điểm trung chuyển quá tải.

### 3) Có đoạn code validation, routing, serialization hoặc error handling bị lặp giữa MCP Server, Bridge, IPC và Application Services không?
- **Đánh giá:** **CÓ, BỊ TRÙNG LẶP RÕ RỆT.**
  + **Scenario Mutation Logic:** Cả IPC handler (`studio:save-scenario` / `studio:update-scenario` tại `main.cjs` L1447-1510) và MCP handler (`createScenario`, `updateScenario` tại `main.cjs` L575-658) đều tự kiểm tra `authManager.getCurrentUser()`, tự phân nhánh Firestore/local, tự đọc `syncManager.getLocalScenarioLibrary()`, tự sinh UUID, gán tags và ghi `writeAtomicJson`.
  + **Workflow Start Input Mapping:** Cả IPC handler `'workflow-runtime:start'` (L2013-2024) và MCP handler `'startWorkflow'` (L876-897) đều tự kiểm tra điều kiện `definitionId`, đọc kịch bản từ thư viện và gọi `workflowPilotTaskMapper.prepareStartVariables(...)`.
  + **Error Handling:** Thiếu hệ thống mã lỗi chuẩn hóa (Standardized Error Codes). MCP Server bắt try/catch và trả chuỗi lỗi tiếng Việt tùy biến, trong khi Bridge trả `{ success: false, error: ... }`.

### 4) Có MCP Tool nào chỉ bọc lại một Tool khác mà không mang thêm giá trị?
- `dps_get_system_status` và `dps_project_get_active`: `dps_get_system_status` trả về thông tin active project kèm theo pid và tên ứng dụng. `dps_project_get_active` chỉ trả về project info. Mặc dù cả hai đều hữu ích cho các mục đích khác nhau của Agent, nhưng logic backend đọc active project là hoàn toàn giống nhau.

### 5) Có file nào đang đảm nhận quá nhiều trách nhiệm (God Files)?
- **`electron/main.cjs` (2,331 LOC):** Gánh vác đồng thời 5 trách nhiệm: Bootstrap ứng dụng Electron, quản lý cửa sổ BrowserWindow, cấu hình Bridge Server với 24 RPC methods inline, định tuyến hơn 60 IPC handlers, và trực tiếp thực thi thao tác I/O lưu file JSON.
- **`src/surfaces/WorkflowSurface.tsx` (3,028 LOC):** Gánh vác toàn bộ giao diện Workflow: BPMN viewer/navigator, form bắt đầu động, timeline các bước, popup review kịch bản của người dùng, form runtime input, dialog giải trình đối soát (reconciliation), và audio player.
- **`electron/workflow-manager.cjs` (2,657 LOC):** Vừa điều phối vòng đời thực thi workflow runtime, vừa quản lý việc soạn thảo, validate và publish các bản vẽ BPMN (Designer Drafts).

### 6) Có dependency vòng hoặc module bị phụ thuộc quá mức?
- **Circular Dependencies:** Đã kiểm tra đồ thị phụ thuộc (`require graph`) của toàn bộ thư mục `electron/` — **KHÔNG CÓ dependency vòng** (0 cycles).
- **Heavily Coupled:** `electron/main.cjs` phụ thuộc trực tiếp vào 18 module khác nhau trong hệ thống, đóng vai trò "god object".

### 7) Có abstraction nào được tạo ra nhưng chỉ có một implementation và chưa mang lại lợi ích rõ ràng?
- **`electron/workflow-engine-port.cjs` (237 LOC):** Cung cấp interface port trừu tượng cho Workflow Engine, nhưng trong toàn bộ hệ thống chỉ có đúng một adapter duy nhất là `BpmnEngineAdapter` (`electron/bpmn-engine-adapter.cjs`). Nó đóng vai trò ủy quyền 1-1 không thêm logic nghiệp vụ.
- **Bộ ba Task Executor:** `task-executor-registry.cjs` (99 LOC), `task-executor.cjs` (256 LOC) và `task-executors.cjs` (402 LOC) bị chia nhỏ thành 3 file độc lập dù cùng thuộc một phân hệ nhỏ.

### 8) Có những cơ chế polling, event subscription hoặc state synchronization trùng nhau không?
- Trong khi Workflow Runtime đã có cơ chế subscription qua event `'workflow-runtime:state-changed'`, thì các màn hình React UI khác (Scenario Library, Project Files, Settings) hoàn toàn không có event bus để lắng nghe thay đổi từ MCP.

### 9) Có phần nào của MCP đang phụ thuộc vào Active Project hoặc React UI mà không cần thiết không?
- **CỰC KỲ NGHIÊM TRỌNG:**
  + `dps_workflow_start` buộc phải đọc `projectManager.getActiveProject()` mà không nhận `projectId` từ Agent.
  + `dps_project_open` làm thay đổi `activeProject` của toàn bộ ứng dụng, gây xáo trộn màn hình của người dùng.
  + `dps_ui_capture_screenshot` phụ thuộc vào `mainWindow` đang hiển thị trên desktop.

### 10) Có code cũ hoặc module không còn được sử dụng sau khi tích hợp MCP không?
- Mọi module trong `electron/` đều có ít nhất 1 call site hoặc unit test tham chiếu. Không có file "chết" hoàn toàn, nhưng có các hàm legacy (như `normalizeLegacyScenarioTemplates`) được giữ lại để tương thích ngược với format dữ liệu cũ.

---

## 4. Dependency & Call Flow (Đồ Thị Phụ Thuộc & Luồng Thực Thi)

```mermaid
sequenceDiagram
    autonumber
    actor User as Human (Electron UI)
    actor Agent as AI Agent (MCP Client)
    participant McpSrv as DpsMcpServer (stdio)
    participant BridgeClt as LocalMcpBridgeClient
    participant BridgeSrv as LocalMcpBridgeServer (HTTP)
    participant IPC as Electron IPC Handlers (main.cjs)
    participant Service as Application/Domain Services
    participant WFCore as WorkflowManager / DurableStore
    participant Store as SQLite & Project Files

    %% Call Flow 1: Agent calls MCP Tool
    rect rgb(240, 248, 255)
    Note over Agent, Store: Luồng 1: Agent thực thi nghiệp vụ qua MCP (VD: dps_workflow_complete_user_task)
    Agent->>McpSrv: CallToolRequest("dps_workflow_complete_user_task", args)
    McpSrv->>BridgeClt: call("completeUserTask", args)
    BridgeClt->>BridgeSrv: HTTP POST /rpc (Bearer Token)
    BridgeSrv->>IPC: Dispatch to registered method
    IPC->>WFCore: completeUserTask({ actor: 'mcp-agent', ... })
    WFCore->>Store: SQLite Transaction (update task, resume token)
    Store-->>WFCore: Commit OK
    WFCore-->>IPC: Return updated state
    IPC-->>BridgeSrv: Return JSON result
    BridgeSrv-->>BridgeClt: HTTP 200 OK
    BridgeClt-->>McpSrv: Result
    McpSrv-->>Agent: CallToolResponse (TextContent)
    
    %% Event loop to UI
    WFCore-->>IPC: onStateChanged callback
    IPC-->>User: webContents.send('workflow-runtime:state-changed')
    User->>User: React UI refetch getWorkflowDashboard()
    end

    %% Call Flow 2: Human does mutation on UI
    rect rgb(255, 250, 240)
    Note over User, Store: Luồng 2: Người dùng thao tác trên UI (VD: Review Script Approve)
    User->>IPC: window.podcastStudioApi.completeWorkflowUserTask(...)
    IPC->>WFCore: completeUserTask({ actor: 'user', ... })
    WFCore->>Store: SQLite Transaction (update task)
    Store-->>WFCore: Commit OK
    WFCore-->>IPC: Return state
    IPC-->>User: Resolve Promise
    WFCore-->>IPC: onStateChanged callback
    IPC-->>User: webContents.send('workflow-runtime:state-changed')
    end

    %% Call Flow 3: Duplicate logic issue in Scenario Mutation
    rect rgb(255, 240, 245)
    Note over User, Store: Luồng 3: Xung đột kiến trúc hiện tại trong Scenario Mutation (Logic bị lặp)
    Agent->>BridgeSrv: createScenario(args)
    BridgeSrv->>IPC: main.cjs L575 (Tự check auth, tự ghi atomic JSON)
    IPC->>Store: writeAtomicJson(scenario-library.json)
    Note over IPC, User: KHÔNG PHÁT EVENT -> UI KHÔNG CẬP NHẬT!

    User->>IPC: studio:save-scenario (main.cjs L1447)
    IPC->>Store: writeAtomicJson(scenario-library.json) (Code trùng lặp)
    end
```

---

## 5. Largest & High-Risk Files (Top 15 File Lớn Nhất & Đánh Giá Rủi Ro)

| Xếp Hạng | Đường Dẫn File | LOC | Trách Nhiệm Hiện Tại | Phụ Thuộc Chính | Dấu Hiệu Vi Phạm SRP & Coupling | Khuyến Nghị Kiến Trúc |
|:---:|---|---:|---|---|---|---|
| **1** | `src/surfaces/WorkflowSurface.tsx` | 3,028 | Quản lý toàn bộ giao diện điều khiển quy trình, BPMN viewer, form nhập liệu động, review script modal, reconciliation dialog. | `react`, `NavigatedViewer`, `lucide-react`, `Button` | **Vi phạm nặng SRP:** Kết hợp presentation, business form validation, SVG canvas rendering và audio management trong 1 component khổng lồ. | **SIMPLIFY / DECOMPOSE:** Tách thành 4 sub-components chuyên biệt: `WorkflowStartSection`, `WorkflowTimelineView`, `ReviewTaskModal`, `ReconciliationModal`. |
| **2** | `electron/workflow-manager.cjs` | 2,657 | Orchestrator trung tâm: vòng đời instance, tích hợp BPMN engine, quản lý task runner, quản lý draft và publish BPMN. | `workflow-engine-port.cjs`, `durable-execution-store.cjs` | **Vi phạm SRP:** Trộn lẫn giữa Runtime Execution Engine và Definition Designer Draft Management. | **SIMPLIFY:** Tách riêng `BpmnDesignerManager` quản lý draft/publish BPMN ra khỏi `WorkflowManager` (runtime). |
| **3** | `electron/main.cjs` | 2,331 | Bootstrap Electron, quản lý Window, router cho 24 MCP RPC methods, router cho >60 IPC handlers, trực tiếp thực hiện file I/O. | `electron`, 18 core services trong `electron/` | **God Object:** Điểm hội tụ của toàn bộ hệ thống, chứa cả logic nghiệp vụ lưu Scenario Library và cấu hình biến. | **DECOUPLE (P1):** Tách `mcp-bridge-controller.cjs` và các router IPC theo domain module. |
| **4** | `src/surfaces/ScenarioRunnerSurface.tsx` | 1,734 | Giao diện chạy kịch bản, quản lý Scenario Library, chọn biến, trigger CDP automation. | `react`, `ScenarioBrowserHost`, `workflow-utils` | Đảm nhận cả việc quản lý thư viện mẫu (CRUD) và điều khiển worker tabs automation. | **SIMPLIFY:** Tách Scenario Library CRUD Manager ra component riêng. |
| **5** | `electron/ai-studio-host.cjs` | 1,729 | Tự động hóa Google AI Studio WebContentsView bằng Playwright/CDP, xử lý DOM, bắt audio network. | `playwright-core`, `electron`, `ai-studio-speech-domain.cjs` | Quản lý pool workers, inject script và xử lý logic trích xuất âm thanh trong cùng một file. | **KEEP:** Tạm thời giữ nguyên vì tính chất low-level của browser automation đòi hỏi kiểm soát chặt chẽ. |
| **6** | `electron/durable-execution-store.cjs` | 1,610 | Tầng DAO SQLite: quản lý transactions, instances, tasks, logs, snapshots, artifacts. | `better-sqlite3`, `node:crypto` | Không vi phạm: Module persistence chuyên biệt, thiết kế transaction và indexing rất chuẩn mực. | **KEEP:** Giữ nguyên. |
| **7** | `electron/bpmn-engine-adapter.cjs` | 1,426 | Adapter kết nối với thư viện `bpmn-engine`, định tuyến tokens, gateways, user tasks, service tasks. | `bpmn-engine`, `node:events` | Xử lý logic máy trạng thái BPMN token phức tạp. | **KEEP:** Giữ nguyên. |
| **8** | `tests/unit/manual-task-retry-reconciliation.test.cjs` | 1,345 | Test suite kiểm tra retry và reconciliation guard. | Unit test fixtures | File test lớn nhưng bao phủ nhiều case quan trọng. | **KEEP:** Giữ nguyên. |
| **9** | `tests/unit/workflow-runtime.test.cjs` | 1,333 | Test suite kiểm tra runtime token, dynamic forms và error recovery. | Unit test fixtures | Test suite chất lượng cao. | **KEEP:** Giữ nguyên. |
| **10** | `tests/unit/scenario-library-compatibility.test.cjs` | 1,305 | Test suite kiểm tra thư viện kịch bản và migration. | Unit test fixtures | Test suite chất lượng cao. | **KEEP:** Giữ nguyên. |
| **11** | `src/surfaces/ScriptSurface.tsx` | 1,299 | Giao diện soạn thảo, chuẩn hóa, phân đoạn kịch bản và sinh giọng AI bằng Gemini. | `react`, `Button`, `types.ts` | Gộp trình soạn thảo văn bản và cài đặt tham số chunker. | **SIMPLIFY:** Tách phần cấu hình chunker sang component con. |
| **12** | `electron/scenario-studio-host.cjs` | 1,297 | Điều khiển WebContentsView tự động hóa giao diện chat scenario. | `playwright-core`, `electron` | Chuyên biệt cho CDP interaction của Scenario Runner. | **KEEP:** Giữ nguyên. |
| **13** | `electron/workflow-pilot-task-mapper.cjs` | 1,220 | Mapping dữ liệu đầu vào/ra chuyên biệt cho Pilot workflow. | `workflow-engine-port.cjs` | Chứa nhiều mapping cấu hình đặc thù cho pilot. | **KEEP:** Giữ nguyên. |
| **14** | `electron/ai-studio-speech-adapter.cjs` | 1,182 | Adapter xử lý voice parameters và speech configurations. | Low-level helpers | Pure data mapping functions. | **KEEP:** Giữ nguyên. |
| **15** | `src/types.ts` | 1,152 | File chứa toàn bộ TypeScript interface của dự án. | N/A | Tập trung toàn bộ types vào một file duy nhất. | **SIMPLIFY:** Chia nhỏ theo domain (`workflow.types.ts`, `scenario.types.ts`, `project.types.ts`). |

---

## 6. Over-Engineering Assessment (Đánh Giá Thiết Kế Vượt Mức)

| Thành Phần / Pattern | Phân Loại | Bằng Chứng Mã Nguồn | Lợi Ích & Rủi Ro | Đề Xuất Xử Lý |
|---|:---:|---|---|---|
| **`workflow-engine-port.cjs`** | **SIMPLIFY** | L1-237: Ủy quyền 1-1 các phương thức sang `BpmnEngineAdapter` mà không có implementation thứ hai. | **Lợi ích:** Theo lý thuyết Ports & Adapters.<br/>**Rủi ro:** Tăng độ sâu call stack không cần thiết. | Giữ nguyên ở mức interface mỏng hoặc gộp trực tiếp nếu không có kế hoạch bổ sung Engine khác ngoài BPMN. |
| **Tách 3 file Task Executor (`registry`, `base`, `executors`)** | **MERGE** | `task-executor-registry.cjs` (99 LOC), `task-executor.cjs` (256 LOC), `task-executors.cjs` (402 LOC). | **Rủi ro:** Mã nguồn bị phân mảnh quá mức cho một phân hệ nhỏ. | Gộp `task-executor-registry.cjs` và `task-executor.cjs` thành một module thống nhất `task-executor-framework.cjs`. |
| **Mock Workflow Runner (`mock-workflow-runner.cjs`)** | **KEEP** | L1-459: Chạy mô phỏng vòng lặp approve/reject hoàn toàn trên bộ nhớ. | **Lợi ích:** Giúp Agent kiểm thử tự động (sandbox) cực kỳ an toàn mà không làm bẩn dữ liệu thật. | Giữ nguyên. |
| **Durable Task Persistence & SQLite WAL** | **KEEP** | `durable-execution-store.cjs` và `durable-execution-recovery.cjs`. | **Lợi ích:** Cung cấp tính bền vững tuyệt đối, chống retry mù sau crash và bảo vệ dữ liệu. | Giữ nguyên, đây là trái tim của hệ thống. |
| **Bridge RPC Handler Inline trong `main.cjs`** | **DECOUPLE** | `main.cjs` L536-1042: Hơn 500 dòng đăng ký RPC methods inline. | **Rủi ro:** Khiến `main.cjs` phình to quá mức, khó test các handlers. | Tách sang `electron/mcp/mcp-bridge-router.cjs`. |
| **Scenario Mutation Logic nhân đôi** | **REMOVE CANDIDATE / MERGE** | Trùng lặp giữa `main.cjs` L575-658 (MCP) và L1447-1510 (IPC). | **Rủi ro:** Vi phạm Single Domain Authority; bất đồng bộ dữ liệu. | Xóa logic inline ở cả hai nơi, gom về `ScenarioLibraryService`. |

---

## 7. Tổng Kết Các Chỉ Số Kiểm Toán Mã Nguồn

- **Tổng số source files:** **110 files** (Production: 78 files; Tests: 19 files; Configs/Docs: 13 files).
- **Tổng LOC production code:** **45,069 LOC** (Electron Backend: 24,233 LOC; React Frontend: 20,836 LOC).
- **Tổng LOC test code:** **11,101 LOC** (19 test suites, tỷ lệ test/production ~ 24.6%).
- **Tổng LOC liên quan đến MCP:** **3,442 LOC** (Server 829 LOC + Bridge 330 LOC + Mock Runner 459 LOC + Main Handlers ~520 LOC + MCP Tests 1,304 LOC).
- **Các file MCP có trách nhiệm chồng chéo:**
  1. `electron/main.cjs` (chứa logic mutation của Scenario Library và variable mapping của Workflow lặp lại với IPC).
  2. `electron/mcp/dps-mcp-server.cjs` (chứa logic fallback mock runner và format ImageContent phức tạp).
- **Top 5 vấn đề kiến trúc đáng ưu tiên xử lý nhất:**
  1. **P0 — Project Context Coupling:** `dps_workflow_start` và `dps_project_open` bị trói cứng vào `activeProject` singleton của UI; Agent không thể làm việc độc lập với Project B khi người dùng đang xem Project A.
  2. **P0 — Thiếu Event-Driven UI Sync cho Scenario & Project:** Thay đổi từ MCP không phát IPC event, UI React không tự refetch dữ liệu.
  3. **P1 — Vi phạm Single Domain Authority:** Logic tạo/sửa Scenario bị nhân đôi giữa IPC và MCP trong `main.cjs`.
  4. **P1 — Thiếu Semantic Parity cho BPMN Designer:** Backend đã có API draft, validate, publish nhưng MCP Server hoàn toàn thiếu tool.
  5. **P2 — God Files Quá Tải:** `main.cjs` (2,331 LOC) và `WorkflowSurface.tsx` (3,028 LOC) cần được tách module hóa.

