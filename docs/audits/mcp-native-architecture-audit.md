# Báo Cáo Kiểm Toán Kiến Trúc MCP-Native & Dual-Interface
**Repository:** Daily Podcast Studio  
**Phiên bản kiểm toán:** 1.0.0  
**Ngày thực hiện:** 12/11/2026  
**Trạng thái kiểm toán:** Phase 0 — AUDIT ONLY (Không thay đổi mã nguồn, không commit)  
**Tiêu chuẩn đối chiếu:** `AGENTS.md` (Tầm nhìn MCP-Native, Dual-Interface & Semantic Parity)

---

## I. Architecture Overview (Tổng Quan Kiến Trúc Thực Tế)

Hệ thống **Daily Podcast Studio** hiện tại được thiết kế theo mô hình **Dual-Interface** thông qua sự kết hợp giữa **Electron Desktop Application** và **Local MCP Control Plane**. 

### 1. Sơ đồ các thành phần và luồng dữ liệu thực tế

```mermaid
flowchart TD
    subgraph Clients["Giao Diện & Tác Nhân"]
        Human["Người dùng (Human)"]
        Agent["AI Coding Agent (Codex / Antigravity / Claude)"]
    end

    subgraph Presentation["Tầng Giao Diện (Presentation)"]
        UI["React 19 SPA (Vite / Tailwind / Lucide)<br/>[src/App.tsx, src/surfaces/*]"]
        Preload["Electron Preload ContextBridge<br/>[electron/preload.cjs]"]
    end

    subgraph MCPServerProcess["Tiến Trình MCP Server (stdio)"]
        McpServer["DpsMcpServer (@modelcontextprotocol/sdk)<br/>[electron/mcp/dps-mcp-server.cjs]"]
        BridgeClient["LocalMcpBridgeClient (HTTP Client)<br/>[electron/mcp/local-mcp-bridge.cjs]"]
        MockRunner["MockWorkflowRunner (Sandbox E2E)<br/>[electron/mcp/mock-workflow-runner.cjs]"]
    end

    subgraph MainProcess["Tiến Trình Electron Main (Node.js)"]
        BridgeServer["LocalMcpBridgeServer (HTTP 127.0.0.1, Bearer Token)<br/>[electron/mcp/local-mcp-bridge.cjs]"]
        MainRouter["IPC Handlers & Bridge RPC Handlers<br/>[electron/main.cjs]"]
        
        subgraph Services["Domain & Application Services"]
            ProjectMgr["ProjectManager<br/>[electron/project-manager.cjs]"]
            FileService["ProjectFileService<br/>[electron/project-file-service.cjs]"]
            SyncMgr["FirestoreSyncManager / Local Library<br/>[electron/firestore-sync.cjs]"]
            BpmnService["BpmnDefinitionService<br/>[electron/bpmn-definition-service.cjs]"]
            TaskMapper["WorkflowPilotTaskMapper<br/>[electron/workflow-pilot-task-mapper.cjs]"]
        end

        subgraph WorkflowRuntimeEngine["Workflow Runtime & Automation Engine"]
            WFManager["WorkflowManager<br/>[electron/workflow-manager.cjs]"]
            EnginePort["WorkflowEnginePort -> BpmnEngineAdapter<br/>[electron/bpmn-engine-adapter.cjs]"]
            DurableRunner["DurableTaskRunner<br/>[electron/durable-task-runner.cjs]"]
            ExecGuard["AutomationExecutionGuard<br/>[electron/automation-execution-guard.cjs]"]
            ExecutorReg["TaskExecutorRegistry & Executors<br/>[electron/task-executors.cjs]"]
            Recovery["DurableExecutionRecovery<br/>[electron/durable-execution-recovery.cjs]"]
        end

        subgraph EmbeddedSurfaces["Embedded WebContentsView Hosts"]
            ScenarioHost["ScenarioStudioHost (Playwright / CDP)<br/>[electron/scenario-studio-host.cjs]"]
            AiStudioHost["AiStudioHost (Playwright / CDP)<br/>[electron/ai-studio-host.cjs]"]
        end
    end

    subgraph StorageLayer["Tầng Lưu Trữ (Persistence)"]
        SQLite[("SQLite DB (better-sqlite3)<br/>workflow_instances, task_executions, events, artifacts<br/>[electron/durable-execution-store.cjs]")]
        ProjectFiles[("Project Filesystem (.podcast)<br/>project.json, scripts/, audio/, subtitles/")]
        LibraryFiles[("Scenario Library (JSON Atomic)<br/>scenario-library.json, local-configs.json")]
        TokenFile[("Bridge Config File (0o600)<br/>mcp-bridge.json")]
    end

    %% Human Flow
    Human -->|Thao tác chuột/phím| UI
    UI -->|Gọi API window.podcastStudioApi| Preload
    Preload -->|IPC invoke / send| MainRouter

    %% Agent Flow
    Agent -->|JSON-RPC qua stdio| McpServer
    McpServer -->|Forward qua HTTP POST /rpc (Bearer Token)| BridgeClient
    BridgeClient -->|Loopback 127.0.0.1:port| BridgeServer
    BridgeServer -->|Method Dispatch| MainRouter
    McpServer -.->|Chạy sandbox độc lập khi Electron đóng| MockRunner

    %% Router to Services
    MainRouter -->|Direct Method Call| ProjectMgr
    MainRouter -->|Direct Method Call| SyncMgr
    MainRouter -->|Direct Method Call| BpmnService
    MainRouter -->|Direct Method Call| WFManager
    MainRouter -->|Capture Screenshot / Telemetry| EmbeddedSurfaces

    %% Workflow Core
    WFManager --> EnginePort
    WFManager --> DurableRunner
    WFManager --> ExecGuard
    WFManager --> TaskMapper
    DurableRunner --> ExecutorReg
    DurableRunner --> Recovery

    %% Persistence Flow
    ProjectMgr --> ProjectFiles
    SyncMgr --> LibraryFiles
    DurableRunner --> SQLite
    WFManager --> SQLite
    BridgeServer --> TokenFile

    %% Event Feedback Loop (Chỉ có ở Workflow Runtime)
    WFManager -.->|onStateChanged callback| MainRouter
    MainRouter -.->|webContents.send('workflow-runtime:state-changed')| Preload
    Preload -.->|Event Listener| UI
```

---

## II. MCP Inventory (Kiểm Kê 24 MCP Tools Hiện Có)

Hiện tại, `electron/mcp/dps-mcp-server.cjs` đã đăng ký **24 MCP Tools** (toàn bộ đều tương thích với JSON Schema draft-07). Các tools này ánh xạ thông qua `LocalMcpBridgeClient` đến `LocalMcpBridgeServer` trong `electron/main.cjs`.

| STT | Tên MCP Tool | Nhóm Nghiệp Vụ | Service Đích Được Gọi Thực Tế | Trạng Thái Hoàn Thiện | Ghi Chú Kỹ Thuật |
|:---:|---|---|---|:---:|---|
| 1 | `dps_get_system_status` | System Telemetry | `projectManager.getActiveProject()`, `process.pid` | FULL | Trả về metadata PID, tên ứng dụng, trạng thái chạy và active project. |
| 2 | `dps_project_get_active` | Project Management | `projectManager.getActiveProject()` | FULL | Đọc thông tin dự án active hiện tại. |
| 3 | `dps_project_list` | Project Management | `projectManager.getRecentProjects()` | FULL | Liệt kê danh sách các dự án gần đây từ `projects-index.json`. |
| 4 | `dps_scenario_list` | Scenario Library | `bpmnDefinitionService.listScenarios()` | FULL | Đọc danh sách scenarios từ local library & cache. |
| 5 | `dps_scenario_get` | Scenario Library | `syncManager.getLocalScenarioLibrary()` | FULL | Lấy chi tiết scenario theo ID (hỗ trợ fallback legacy configs). |
| 6 | `dps_scenario_create` | Scenario Library | `syncManager` / inline mutation `main.cjs` (L575-615) | PARTIAL | Tạo scenario. **Nhược điểm:** Logic tự phân nhánh Firestore/local nằm trực tiếp trong `main.cjs`; chưa có audit log và event đồng bộ UI. |
| 7 | `dps_scenario_update` | Scenario Library | `syncManager` / inline mutation `main.cjs` (L617-658) | PARTIAL | Sửa scenario. **Nhược điểm:** Thiếu `expectedRevision` để chống race condition ghi đè; không phát IPC event. |
| 8 | `dps_scenario_archive` | Scenario Library | `syncManager` / inline mutation `main.cjs` (L660-697) | PARTIAL | Lưu trữ (soft delete). Không phát IPC event đồng bộ UI. |
| 9 | `dps_workflow_list_definitions` | Workflow Definition | `workflowManager.listDesignerDefinitions()` | FULL | Liệt kê các definition BPMN đã đăng ký trong Durable Store. |
| 10 | `dps_workflow_get_state` | Workflow Runtime | `workflowManager.getWorkflowState(instanceId)` | FULL | Đọc tokens, waiting activities, runtime input forms, variables. |
| 11 | `dps_workflow_get_dashboard` | Workflow Runtime | `workflowManager.getWorkflowDashboard(instanceId)` | FULL | Đọc snapshot tiến độ, timeline, user tasks, reconciliation issues. |
| 12 | `dps_workflow_get_logs` | Workflow Runtime | `durableExecutionStore.listExecutionEvents(executionId)` | FULL | Truy vấn lịch sử events, transition có giới hạn `limit`. |
| 13 | `dps_ui_capture_screenshot` | Visual Observation | `mainWindow.webContents.capturePage()`, `activeView` | FULL | Chụp ảnh BrowserWindow và WebContentsView con, format ImageContent chuẩn MCP. |
| 14 | `dps_browser_get_status` | Visual Observation | `scenarioStudioHost`, `aiStudioHost` | FULL | Trả về telemetry tabs, URLs, active host của trình duyệt nhúng. |
| 15 | `dps_test_run_workflow_mock` | Testing / Sandbox | `mock-workflow-runner.cjs` / RPC `runWorkflowMock` | FULL | Chạy workflow mock E2E (loop reject -> approve) cô lập, an toàn. |
| 16 | `dps_project_open` | Project Management | `projectManager.openProject(projectFile)` | PARTIAL | **Rủi ro:** Ghi đè `activeProject` toàn cục của ứng dụng, thiếu tham số `activateInUI: false`. |
| 17 | `dps_project_create` | Project Management | `projectManager.createProject(...)` | PARTIAL | Tạo thư mục và kích hoạt làm `activeProject` toàn cục. |
| 18 | `dps_project_close` | Project Management | `projectManager.closeProject()`, `stopAutomation` | FULL | Đóng project, kiểm tra và yêu cầu xác nhận nếu có automation đang chạy. |
| 19 | `dps_workflow_start` | Workflow Runtime | `workflowManager.startWorkflow(...)` | PARTIAL | **Rủi ro P0:** Không nhận `projectId`, phụ thuộc hoàn toàn vào UI `activeProject`. |
| 20 | `dps_workflow_cancel` | Workflow Runtime | `workflowManager.cancelWorkflow(instanceId)` | FULL | Hủy workflow an toàn qua WorkflowManager và Execution Guard. |
| 21 | `dps_workflow_complete_user_task`| Human-in-the-Loop | `workflowManager.completeUserTask(...)` | FULL | Duyệt/từ chối task, gán actor `'mcp-agent'`. |
| 22 | `dps_workflow_submit_runtime_input`| Human-in-the-Loop | `workflowManager.submitRuntimeInput(...)` | FULL | Gửi dữ liệu form runtime an toàn. |
| 23 | `dps_workflow_retry_task` | Fault Recovery | `workflowManager.retryTaskExecution(...)` | FULL | Thử lại task; có guard chặn bypass reconciliation khi unresolved. |
| 24 | `dps_workflow_confirm_reconciliation`| Fault Recovery | `workflowManager.confirmTaskReconciliation(...)` | FULL | Xác nhận đối soát; chặn Agent tự ý xác nhận side effect chưa giải quyết. |

---

## III. UI ↔ MCP Parity Matrix (Ma Trận Đối Ứng Chức Năng)

| Năng Lực Nghiệp Vụ (Domain Capability) | Human Interface (Electron UI) | Agent Interface (MCP Tool) | Đánh Giá Parity | Khoảng Trống & Rủi Ro |
|---|---|---|:---:|---|
| **Quản lý Project: Tạo project** | `ProjectHub.tsx` (`project-storage:choose-directory`) | `dps_project_create` | **FULL** | Tạo cấu trúc thư mục và file `.podcast`. |
| **Quản lý Project: Mở project** | `ProjectHub.tsx` (`project:open`) | `dps_project_open` | **PARTIAL** | MCP mở project làm đổi `activeProject` của UI; không hỗ trợ Agent mở context độc lập. |
| **Quản lý Project: Đóng project** | `ProjectHub.tsx` (`project:close`) | `dps_project_close` | **FULL** | Hỗ trợ cờ an toàn `stopAutomation`. |
| **Quản lý Project: Danh sách Recent** | `ProjectHub.tsx` (`project:get-recent`) | `dps_project_list` | **FULL** | Đọc danh sách từ `projects-index.json`. |
| **Quản lý Project: Thao tác Files** | `ProjectFilesSurface.tsx` (list, read, reveal) | *Không có* | **MISSING** | Agent không thể đọc/duyệt danh sách file artifacts/scripts trong project qua MCP. |
| **Scenario Library: Xem danh sách** | `ScenarioPicker.tsx` | `dps_scenario_list` | **FULL** | Đọc từ library. |
| **Scenario Library: Xem chi tiết** | `ScenarioRunnerSurface.tsx` | `dps_scenario_get` | **FULL** | Đọc prompts, schema biến. |
| **Scenario Library: Tạo scenario** | `ScenarioRunnerSurface.tsx` (`studio:save-scenario`) | `dps_scenario_create` | **PARTIAL** | UI không tự cập nhật sau khi Agent tạo do thiếu event; logic mutation bị duplicate. |
| **Scenario Library: Cập nhật scenario** | `ScenarioRunnerSurface.tsx` | `dps_scenario_update` | **PARTIAL** | Thiếu optimistic locking / revision conflict check ở local mode; UI không tự refetch. |
| **Scenario Library: Lưu trữ scenario** | `ScenarioRunnerSurface.tsx` | `dps_scenario_archive` | **PARTIAL** | Lưu trữ soft-delete; UI không tự refetch. |
| **BPMN Designer: Liệt kê definitions**| `BpmnDesignerSurface.tsx` | `dps_workflow_list_definitions` | **FULL** | Liệt kê các definitions đã đăng ký. |
| **BPMN Designer: Xem XML definition** | `BpmnDesignerSurface.tsx` | *Không có* (`dps_workflow_get_definition`) | **MISSING** | Agent không thể đọc BPMN XML thô để phân tích hoặc đề xuất luồng. |
| **BPMN Designer: Tạo/Sửa Draft BPMN** | `BpmnDesignerSurface.tsx` (Properties Provider) | *Không có* (`dps_workflow_update_draft`) | **MISSING** | Backend `WorkflowManager` đã có `saveDefinitionDraft` nhưng MCP chưa expose. |
| **BPMN Designer: Validate BPMN** | `BpmnDesignerSurface.tsx` (Linting/Moddle) | *Không có* (`dps_workflow_validate`) | **MISSING** | Backend có `validateDesignerDefinition` nhưng MCP chưa expose. |
| **BPMN Designer: Publish Version Mới** | `BpmnDesignerSurface.tsx` (`workflow-designer:publish`) | *Không có* (`dps_workflow_publish`) | **MISSING** | Backend có `publishDefinition` nhưng MCP chưa expose. |
| **Workflow Runtime: Start workflow** | `WorkflowSurface.tsx` (`workflow-runtime:start`) | `dps_workflow_start` | **PARTIAL** | MCP không cho truyền `projectId`, buộc phải phụ thuộc vào UI active project. |
| **Workflow Runtime: Hủy workflow** | `WorkflowSurface.tsx` (`workflow-runtime:cancel`) | `dps_workflow_cancel` | **FULL** | Hủy an toàn, cập nhật Durable Store. |
| **Workflow Runtime: Quan sát tiến độ** | `WorkflowSurface.tsx` (Dashboard, Diagram Viewer) | `dps_workflow_get_dashboard`, `get_state` | **FULL** | Trả snapshot tiến độ, timeline và waiting tasks. |
| **Workflow Runtime: Lịch sử và Logs** | `WorkflowSurface.tsx` (Timeline log viewer) | `dps_workflow_get_logs` | **FULL** | Đọc execution events từ SQLite. |
| **Human-in-the-Loop: Duyệt User Task**| `WorkflowSurface.tsx` (Review modal) | `dps_workflow_complete_user_task` | **FULL** | Hỗ trợ approve, reject, return; phân biệt rõ actor `mcp-agent`. |
| **Human-in-the-Loop: Runtime Input** | `WorkflowSurface.tsx` (Dynamic input modal) | `dps_workflow_submit_runtime_input` | **FULL** | Điền biểu mẫu và resume execution token. |
| **Recovery: Retry task có kiểm soát** | `WorkflowSurface.tsx` (Retry button) | `dps_workflow_retry_task` | **FULL** | Có guard chống bypass reconciliation. |
| **Recovery: Xác nhận đối soát** | `WorkflowSurface.tsx` (Reconciliation dialog) | `dps_workflow_confirm_reconciliation` | **FULL** | Chặn Agent tự confirm unresolved side effects. |
| **Quan sát trực quan: Screenshot UI** | N/A (Mắt người dùng) | `dps_ui_capture_screenshot` | **FULL** | Hỗ trợ chụp cửa sổ chính và WebContentsView con. |
| **Quan sát trực quan: Browser Tabs** | N/A (UI Tab bar) | `dps_browser_get_status` | **FULL** | Telemetry về trạng thái worker tabs của trình duyệt nhúng. |

---

## IV. Architecture Gap Analysis (Phân Tích Khoảng Trống Kiến Trúc)

### Khoảng trống 1: Project & Execution Context bị ràng buộc vào Active Project Singleton
- **Vấn đề:** `dps_workflow_start` không chấp nhận tham số `projectId`, mà tự động lấy `projectManager.getActiveProject()`. Hơn nữa, `dps_project_open` làm thay đổi biến singleton `this.activeProject` trong `electron/project-manager.cjs`.
- **Bằng chứng mã nguồn:**
  + `electron/main.cjs` L866-869:
    ```javascript
    const activeProject = projectManager.getActiveProject();
    if (!activeProject?.id || !activeProject?.projectDirectory) {
      throw new Error('Chưa có dự án nào được mở. Vui lòng mở hoặc tạo dự án trước khi khởi chạy workflow.');
    }
    ```
  + `electron/project-manager.cjs` L117, L164, L210, L223:
    `this.activeProject` là một biến đơn lẻ trong instance `ProjectManager`.
- **Tác động:** Khi người dùng đang mở Project A trên UI, Agent KHÔNG THỂ thực thi workflow cho Project B mà không làm mất context giao diện của người dùng. Vi phạm trực tiếp quy tắc cách ly context trong `AGENTS.md` (Mục 1.2 & Mục 4.1).
- **Mức độ ưu tiên:** **P0 (Critical)**.
- **Phương án khắc phục:**
  1. Mở rộng `dps_workflow_start` để nhận `projectId` (tùy chọn; nếu không truyền mới fallback sang active project).
  2. Cập nhật `ProjectManager` để hỗ trợ mở context độc lập (ví dụ `getProjectContext(projectId)` hoặc session context) mà không bắt buộc gán đè vào `this.activeProject` của UI.
  3. Bổ sung tham số `activateInUI: false` (mặc định cho MCP) vào `dps_project_open`.

---

### Khoảng trống 2: Thiếu Event-Driven UI Synchronization cho Scenario Library và Project
- **Vấn đề:** Khi MCP thực hiện mutation (tạo/sửa/archive Scenario hoặc mở/đóng Project), không có bất kỳ Domain Event hoặc IPC message nào được phát tới Electron Renderer.
- **Bằng chứng mã nguồn:**
  + `electron/main.cjs` L575-697:
    Trong `createScenario`, `updateScenario`, `archiveScenario`, hệ thống chỉ ghi file atomic bằng `writeAtomicJson(syncManager.scenarioLibraryPath, localLibrary)` mà **không hề gọi `mainWindow?.webContents.send(...)`**.
  + `electron/preload.cjs` L138-165, L228-232:
    Preload chỉ có listeners cho `workflow-runtime:state-changed`, `scenario:run-progress`, `studio:ai-studio-progress`. Hoàn toàn không có subscription cho `scenario-library:changed` hay `project:active-changed`.
- **Tác động:** UI React (`ScenarioPicker`, `ScenarioRunnerSurface`, `ProjectHub`) bị "mù" trước các thay đổi từ Agent. Người dùng phải reload ứng dụng hoặc đổi trang để thấy dữ liệu mới.
- **Mức độ ưu tiên:** **P0 (Critical)**.
- **Phương án khắc phục:**
  1. Xây dựng một **Domain Event Bus** mỏng tại Electron Main (ví dụ `electron/domain-event-bus.cjs`).
  2. Sau khi mutation được ghi bền vững, phát event theo Envelope chuẩn (`scenario.created`, `scenario.updated`, `scenario.archived`, `project.opened`).
  3. IPC Handler chuyển tiếp event này tới Renderer qua kênh `domain:event`.
  4. React UI lắng nghe và kích hoạt refetch/invalidate cache.

---

### Khoảng trống 3: Vi phạm Single Domain Authority (Nhân đôi logic nghiệp vụ giữa IPC và MCP)
- **Vấn đề:** Logic nghiệp vụ tạo/sửa Scenario và mapping dữ liệu workflow đang bị viết lặp lại ở cả IPC handler và MCP Bridge handler, thay vì gọi chung qua một Application Service.
- **Bằng chứng mã nguồn:**
  + Tạo/Sửa Scenario:
    * IPC Handler: `electron/main.cjs` L1447-1510 (`studio:save-scenario`, `studio:update-scenario`).
    * MCP Handler: `electron/main.cjs` L575-658 (`createScenario`, `updateScenario`).
    Cả hai khối code đều tự check auth, tự phân nhánh Firestore/local, tự sinh UUID, tự ghép trường tags/questions và tự gọi `writeAtomicJson`.
  + Chuẩn bị biến cho Podcast Pilot:
    * IPC Handler: `electron/main.cjs` L2013-2024.
    * MCP Handler: `electron/main.cjs` L876-897.
- **Tác động:** Khi quy tắc nghiệp vụ hoặc cấu trúc dữ liệu thay đổi (ví dụ bổ sung validation hay versioning), hệ thống dễ rơi vào tình trạng bất đồng bộ giữa UI và MCP (mất tính Semantic Parity).
- **Mức độ ưu tiên:** **P1 (High)**.
- **Phương án khắc phục:**
  1. Trích xuất `ScenarioLibraryService` trong core: chứa toàn bộ logic tạo, sửa, archive, validation, snapshot và event emit.
  2. Refactor cả IPC Handler và MCP Bridge Handler để chỉ làm adapter mỏng gọi vào `ScenarioLibraryService`.

---

### Khoảng trống 4: Thiếu Hoàn Toàn BPMN Workflow Designer Parity trên MCP
- **Vấn đề:** Con người có thể thiết kế, sửa thuộc tính, validate và publish workflow BPMN trên UI (`BpmnDesignerSurface.tsx`). Backend (`WorkflowManager`, `BpmnDefinitionService`) đã có sẵn các phương thức tương ứng, nhưng MCP Server hoàn toàn thiếu các tools này.
- **Bằng chứng mã nguồn:**
  + Backend đã có:
    * `workflowManager.getDesignerDefinition` (`electron/workflow-manager.cjs` L175)
    * `workflowManager.saveDefinitionDraft` (`electron/workflow-manager.cjs` L238)
    * `workflowManager.validateDesignerDefinition` (`electron/workflow-manager.cjs` L490)
    * `workflowManager.publishDefinition` (`electron/workflow-manager.cjs` L644)
  + MCP Server (`electron/mcp/dps-mcp-server.cjs` L187-248): Chỉ có duy nhất `dps_workflow_list_definitions`.
- **Tác động:** AI Agent không thể kiểm tra BPMN XML, không thể tạo draft luồng công việc mới hoặc hỗ trợ người dùng sửa chữa cấu hình Service Task thông qua MCP.
- **Mức độ ưu tiên:** **P1 (High)**.
- **Phương án khắc phục:**
  1. Bổ sung các MCP Tools: `dps_workflow_get_definition`, `dps_workflow_save_draft`, `dps_workflow_validate`, `dps_workflow_publish`.
  2. Tái sử dụng trực tiếp các phương thức backend đã có trong `WorkflowManager` và `BpmnDefinitionService`.

---

### Khoảng trống 5: God File `electron/main.cjs` và `src/surfaces/WorkflowSurface.tsx` Quá Tải Trách Nhiệm
- **Vấn đề:** `main.cjs` (2331 LOC) và `WorkflowSurface.tsx` (3028 LOC) đang gánh quá nhiều trách nhiệm, vi phạm Single Responsibility Principle, làm tăng rủi ro khi bảo trì.
- **Bằng chứng mã nguồn:**
  + `electron/main.cjs`: Chứa cả vòng đời Electron, tạo cửa sổ, khởi tạo bridge, đăng ký 24 bridge RPC methods inline (L536-1042), và hơn 60 IPC handlers.
  + `src/surfaces/WorkflowSurface.tsx`: Chứa diagram viewer, dynamic start form, timeline step viewer, review modal, reconciliation modal, log exporter, và audio controls.
- **Tác động:** Tăng độ phức tạp khi merge code, khó viết unit test độc lập cho từng use-case.
- **Mức độ ưu tiên:** **P2 (Medium)**.
- **Phương án khắc phục:**
  1. Tách các đăng ký RPC của MCP sang `electron/mcp/mcp-rpc-router.cjs`.
  2. Tách IPC handlers thành các controller module nhỏ (`electron/ipc/`).
  3. Chia nhỏ `WorkflowSurface.tsx` thành các sub-components độc lập.

---

## V. Implementation Roadmap (Lộ Trình Triển Khai Đề Xuất)

Lộ trình được chia thành 4 Phase nhỏ, độc lập, bảo đảm không làm gián đoạn hệ thống hiện tại và luôn giữ `npm run verify` vượt qua ở từng bước:

```mermaid
flowchart LR
    Phase1["Phase 1: Event-Driven UI Sync & Single Scenario Authority<br/>(P0 + P1)"]
    Phase2["Phase 2: Project Context & Execution Isolation<br/>(P0)"]
    Phase3["Phase 3: BPMN Designer MCP Parity<br/>(P1)"]
    Phase4["Phase 4: Main Decoupling & UI Component Modularization<br/>(P2)"]

    Phase1 --> Phase2
    Phase2 --> Phase3
    Phase3 --> Phase4
```

### Phase 1: Event-Driven UI Sync & Single Scenario Authority (P0 + P1)
- **Mục tiêu:** Đồng bộ dữ liệu tức thời giữa MCP và UI React khi thao tác Scenario Library; xóa bỏ logic duplicate.
- **Phạm vi file dự kiến:**
  + Tạo mới: `electron/domain-event-bus.cjs` (hoặc Event Emitter tích hợp).
  + Tạo mới: `electron/scenario-library-service.cjs` (gộp logic mutation từ IPC và MCP).
  + Sửa đổi: `electron/main.cjs` (chuyển IPC và Bridge RPC gọi qua Service mới; phát event qua IPC).
  + Sửa đổi: `electron/preload.cjs` (thêm `onDomainEvent` hoặc `onScenarioLibraryChanged`).
  + Sửa đổi: `src/surfaces/ScenarioRunnerSurface.tsx`, `src/components/ScenarioPicker.tsx` (lắng nghe event để refetch).
- **Acceptance Criteria:**
  1. Agent tạo/sửa/archive Scenario qua MCP -> UI React đang mở tự động hiển thị dữ liệu mới mà không cần reload.
  2. Toàn bộ logic lưu trữ local / Firestore của Scenario chỉ nằm tại một Domain Service duy nhất.
  3. Unit test & Acceptance test mới: `tests/unit/mcp-ui-sync-scenario.test.cjs` pass 100%.

### Phase 2: Project Context & Execution Isolation (P0)
- **Mục tiêu:** Cho phép Agent làm việc với Project B trong khi người dùng đang mở Project A trên UI; loại bỏ phụ thuộc cứng vào `activeProject` của UI.
- **Phạm vi file dự kiến:**
  + Sửa đổi: `electron/project-manager.cjs` (hỗ trợ resolve Project Context theo `projectId` mà không ép đổi `this.activeProject`).
  + Sửa đổi: `electron/mcp/dps-mcp-server.cjs` (bổ sung `projectId` tùy chọn cho `dps_workflow_start`, thêm `activateInUI: false` cho `dps_project_open`).
  + Sửa đổi: `electron/main.cjs` (xử lý context phân biệt giữa UI và MCP Agent).
- **Acceptance Criteria:**
  1. Người dùng mở Project A; Agent gọi `dps_workflow_start` với `projectId` của Project B -> Workflow B chạy hợp lệ, UI vẫn hiển thị Project A.
  2. Bị chặn an toàn bởi `AutomationExecutionGuard` nếu hai project cùng tranh chấp tài nguyên automation đồng thời.
  3. Test suite mới kiểm tra context isolation pass 100%.

### Phase 3: BPMN Designer MCP Parity (P1)
- **Mục tiêu:** Hoàn thiện Semantic Parity cho BPMN Workflow Designer theo `AGENTS.md` mục 4.3.
- **Phạm vi file dự kiến:**
  + Sửa đổi: `electron/mcp/dps-mcp-server.cjs` (đăng ký thêm các tools: `dps_workflow_get_definition`, `dps_workflow_save_draft`, `dps_workflow_validate`, `dps_workflow_publish`).
  + Sửa đổi: `electron/main.cjs` (kết nối Bridge RPC với các hàm sẵn có của `workflowManager`).
- **Acceptance Criteria:**
  1. Agent có thể đọc BPMN XML thô của definition.
  2. Agent có thể cập nhật draft, nhận kết quả validation (lỗi schema, missing executor) và publish version mới.
  3. Test suites: `tests/unit/mcp-workflow-designer.test.cjs` pass 100%.

### Phase 4: Main Decoupling & UI Component Modularization (P2)
- **Mục tiêu:** Giảm kích thước và độ phức tạp của `main.cjs` và `WorkflowSurface.tsx`.
- **Phạm vi file dự kiến:**
  + Tách `electron/mcp/mcp-bridge-controller.cjs`.
  + Tách các sub-components trong `src/surfaces/workflow/`: `WorkflowStartSection`, `WorkflowTimelineSection`, `UserTaskReviewModal`, `ReconciliationModal`.
- **Acceptance Criteria:**
  1. `main.cjs` giảm xuống dưới 1000 LOC.
  2. `WorkflowSurface.tsx` giảm xuống dưới 1200 LOC.
  3. `npm run verify` pass hoàn toàn.

---

## VI. Recommended First Implementation (Đề Xuất Bước Triển Khai Đầu Tiên)

**Bước đầu tiên khuyến nghị:**  
👉 **Triển khai Phase 1: Event-Driven UI Synchronization & Single Scenario Authority.**

**Lý do chọn bước này:**
1. **Giá trị cao nhất:** Trực tiếp khắc phục khoảng trống đồng bộ giao diện — người dùng có thể ngay lập tức nhìn thấy hành động của AI Agent phản ánh trực quan trên màn hình.
2. **Ít rủi ro nhất:** Không can thiệp vào lõi Workflow Engine phức tạp (`WorkflowManager` hay `DurableTaskRunner`); chỉ chuẩn hóa lại tầng Application Service cho Scenario Library và bổ sung kênh phát Domain Event.
3. **Tận dụng tối đa mã nguồn hiện có:** Cơ chế `atomic-file.cjs`, `firestore-sync.cjs` và `bpmn-definition-service.cjs` đã hoàn chỉnh, chỉ cần đóng gói vào một service thống nhất và kết nối IPC event emitter.
4. **Là nền tảng vững chắc:** Mô hình Domain Event Envelope được tạo ra ở bước này sẽ được tái sử dụng trực tiếp cho các sự kiện của Project và BPMN Designer trong các Phase tiếp theo.

