# Daily Podcast Studio — AGENTS.md

> Hướng dẫn dành cho AI coding agents (Codex, Claude, Antigravity, v.v.) khi phát triển và bảo trì Daily Podcast Studio.
>
> **Phạm vi:** Quy ước kỹ thuật của repository. Tài liệu này không thay thế yêu cầu hiện tại của người dùng, chính sách bảo mật hay cơ chế phân quyền khi chạy ứng dụng.
>
> **Nguyên tắc:** Giữ tương thích với kiến trúc đang có; không tự coi các API, MCP tools hoặc module được đề xuất trong tài liệu là đã triển khai. Luôn kiểm tra mã nguồn trước khi sửa.

---

## 1. Tầm nhìn: MCP-Native, Dual-Interface

Daily Podcast Studio là ứng dụng desktop Electron hỗ trợ sản xuất podcast qua các dự án, Scenario Library, BPMN Workflow, các bước tự động và Human-in-the-Loop.

Ứng dụng có hai giao diện bình đẳng về **năng lực nghiệp vụ**:

1. **Human Interface (Electron/React):** Người dùng quan sát, thao tác trực quan, thiết kế BPMN, duyệt kịch bản, nghe âm thanh, đối soát và xử lý lỗi.
2. **Agent Interface (MCP):** Agent quan sát dữ liệu có cấu trúc và thực hiện hành động thông qua MCP Tools, Resources và Prompts khi thích hợp.

### 1.1. Quy tắc vàng — Semantic Parity

**Mọi năng lực nghiệp vụ có thể thực hiện trên UI phải có đường thực thi tương đương, an toàn và có kiểm soát qua MCP.** Không yêu cầu ánh xạ một-một mọi nút bấm, hiệu ứng hay thao tác trình bày thành một MCP Tool riêng.

Ví dụ:

- **Bắt buộc có parity nghiệp vụ:** tạo/sửa scenario; tạo/sửa/validate/publish workflow; start/cancel/retry execution; duyệt hoặc từ chối task theo đúng chính sách.
- **Không bắt buộc có tool nghiệp vụ tương ứng:** zoom canvas, đóng sidebar, kéo giãn cửa sổ, đổi theme, hover hoặc scroll.
- **Có thể bổ sung UI-control tools riêng:** điều hướng đến project/workflow, chọn tab, chụp screenshot; chỉ dùng khi Agent cần điều khiển giao diện thật.

**Parity không có nghĩa là mọi Agent mặc nhiên có mọi quyền.** Các thao tác qua UI và MCP phải dùng chung validation, authorization, audit và các giới hạn an toàn của Domain Service.

### 1.2. Ranh giới ba loại trạng thái

- **Domain State:** Dữ liệu có ý nghĩa nghiệp vụ (project, scenario, workflow definition, execution, task, artifacts), được lưu bền vững theo thiết kế.
- **Execution State:** Trạng thái chạy, chờ, lỗi, retry, cancel và reconciliation do WorkflowManager/DurableTaskRunner quản lý.
- **Presentation State:** Route, tab, zoom, sidebar, lựa chọn tạm thời trong React; không mặc định là trạng thái nghiệp vụ.

Agent cập nhật Domain/Execution State **không đồng nghĩa** với việc phải đổi route, focus hay mở modal của Electron. UI phải phản ánh dữ liệu mới mà không giành quyền điều hướng của người dùng.

---

## 2. Kiến trúc bắt buộc: Một Core, hai giao diện

```text
  Human (Electron React UI)              AI Agent (MCP Client)
              |                                     |
       IPC / Preload                         MCP stdio
              |                                     |
       Electron Main                         DPS MCP Server
              |                                     |
              |                              Local RPC Bridge
              |                                     |
              +------------+------------------------+
                           |
              Application / Domain Services
                           |
         WorkflowManager / DurableTaskRunner
         AutomationExecutionGuard / Registry
                           |
                SQLite + Project Files
                           |
                 Domain Event Bus
                           |
           Electron Main -> IPC -> React UI
```

### 2.1. Single Domain Authority

- UI và MCP **phải gọi cùng một Domain Service** cho cùng nghiệp vụ.
- Không nhân đôi business logic giữa React, IPC handler và MCP handler.
- MCP không truy cập trực tiếp SQLite hoặc file nghiệp vụ để vượt qua validation của Service.
- UI không thực hiện trực tiếp mutation của hệ thống lưu trữ từ Renderer.
- Các tool và IPC handler là adapter mỏng: validate input, áp quyền, gọi service, chuẩn hóa output/error.
- Business operations cần hoạt động khi không có cửa sổ Renderer đang mở, trừ tính năng được định nghĩa rõ là UI-only.

### 2.2. Không tự động điều hướng UI

- MCP mutation chỉ thay đổi dữ liệu/trạng thái nghiệp vụ.
- Không tự `focus`, `navigate`, `switch project`, mở dialog hoặc đưa cửa sổ ra trước khi Agent gọi business tool.
- Nếu cần điều khiển UI, dùng tool riêng như `dps_ui_navigate` hoặc `dps_ui_open_workflow` (chỉ khi đã triển khai và được cho phép).
- `dps_project_open` phải có contract rõ: mở context xử lý cho Agent hay thay đổi project trên UI. Nếu hỗ trợ cả hai, dùng tham số tường minh như `activateInUI: false` theo mặc định cho MCP; không âm thầm thay đổi global active project.

---

## 3. Domain Events và đồng bộ UI ↔ MCP

### 3.1. Luồng bắt buộc cho mutation

1. Adapter (IPC/MCP) nhận request, xác thực context và dữ liệu.
2. Domain Service kiểm tra quyền, invariant, revision và execution guard.
3. Service thực hiện mutation và hoàn tất persistence.
4. **Sau khi dữ liệu đã commit/ghi bền vững**, phát Domain Event hoặc ghi event/outbox có thể phát lại khi cần.
5. Electron Main truyền thông báo thay đổi tới các Renderer quan tâm qua IPC.
6. Renderer invalidate/refetch snapshot từ Service; không dùng IPC event làm nguồn dữ liệu sự thật duy nhất.

Đối với dữ liệu SQLite và filesystem không cùng một transaction, phải thiết kế recovery/idempotency; không tuyên bố atomic xuyên cả DB và filesystem nếu chưa có cơ chế đảm bảo.

### 3.2. Event envelope khuyến nghị

```json
{
  "eventId": "evt-1024",
  "type": "scenario.updated",
  "projectId": "project-001",
  "entityId": "scenario-abc",
  "revision": 18,
  "origin": "mcp",
  "actorId": "agent-session-123",
  "occurredAt": "2026-11-12T09:30:00+07:00"
}
```

Tên event đề xuất: `project.created`, `project.updated`, `scenario.created`, `scenario.updated`, `scenario.archived`, `workflow.definition.updated`, `workflow.published`, `workflow.instance.created`, `workflow.instance.updated`, `workflow.task.waiting`, `workflow.task.completed`, `execution.progress`, `execution.failed`, `execution.completed`, `execution.reconciliation_required`.

### 3.3. Quy tắc đồng bộ

- Event phải phát cho mutation từ **cả UI lẫn MCP**, và cho transition từ background executor.
- Không phát sự kiện báo thành công trước khi persistence thành công.
- UI mở mới, reconnect hoặc nghi ngờ mất event phải đọc lại snapshot hiện tại.
- Dùng `revision`/sequence để phát hiện dữ liệu cũ và chống ghi đè; không mặc định event đến đúng thứ tự hoặc đúng một lần.
- Event không chứa secrets, token, nội dung nhạy cảm hoặc payload lớn nếu không cần; chỉ chứa định danh để refetch.
- Renderer chỉ subscribe trong vòng đời component/hook và unsubscribe khi unmount.
- Không viết logic gửi IPC riêng rải rác bên trong từng MCP Tool; thống nhất qua cơ chế event của application.

### 3.4. Hai loại MCP action khác nhau

- **Business Tool:** tạo scenario, chạy workflow, hoàn thành task. Có thể khiến UI cập nhật dữ liệu, **không đổi điều hướng**.
- **UI Control Tool:** điều hướng, focus, chọn panel, capture screenshot. Được quyền tác động UI khi có chủ đích và quyền phù hợp; trả lỗi rõ khi không có Renderer/window tương ứng.

---

## 4. Bản đồ tính năng UI ↔ MCP

Tên dưới đây là **hợp đồng mục tiêu**. Khi sửa mã, phải đối chiếu tool thực tế đã đăng ký; tool chưa có là backlog, không được báo đã hỗ trợ.

### 4.1. Project Management

| Năng lực | MCP Tool | Ghi chú |
|---|---|---|
| Tạo project | `dps_project_create` | Tạo cấu trúc project và metadata |
| Liệt kê project gần đây | `dps_project_list` | Có thể bổ sung pagination/filter |
| Đọc project | `dps_project_get_active` | Phân biệt UI active và Agent context |
| Mở context project | `dps_project_open` | Không mặc định thay đổi UI active project |
| Đóng context project | `dps_project_close` | Không hủy execution đang chạy nếu chưa có yêu cầu rõ |

Ưu tiên truyền `projectId` tường minh cho tool mutation. Không dựa duy nhất vào project đang mở trên UI.

### 4.2. Scenario Library

| Năng lực | MCP Tool |
|---|---|
| Liệt kê scenario | `dps_scenario_list` |
| Xem chi tiết | `dps_scenario_get` |
| Tạo scenario | `dps_scenario_create` |
| Sửa scenario | `dps_scenario_update` |
| Archive scenario | `dps_scenario_archive` |

- Scenario có ID ổn định; không dùng tên hiển thị làm định danh.
- Tool sửa nên hỗ trợ `expectedRevision` hoặc kiểm tra xung đột tương đương.
- Workflow đã publish phải giữ scenario snapshot/version và hash theo chính sách hiện có; chỉnh sửa library không được âm thầm thay đổi hành vi workflow đã publish.

### 4.3. Workflow Definition — Designer parity

| Năng lực | MCP Tool đề xuất |
|---|---|
| Liệt kê definitions | `dps_workflow_list_definitions` |
| Xem definition và BPMN XML | `dps_workflow_get_definition` |
| Tạo draft | `dps_workflow_create_draft` |
| Cập nhật draft | `dps_workflow_update_draft` |
| Validate BPMN + extensions | `dps_workflow_validate` |
| Publish phiên bản mới | `dps_workflow_publish` |
| Export definition/config | `dps_workflow_export` |

- **Published definition bất biến.** Mọi thay đổi phải tạo draft/phiên bản mới.
- Update draft phải validate schema, references, executor types, scenario mapping và điều kiện xung đột revision.
- Agent có thể thay BPMN XML hoặc sửa cấu hình nghiệp vụ thông qua API cấu trúc; không cần kéo thả node trên Canvas.
- Không cho phép XML tùy ý kích hoạt executor hoặc quyền ngoài registry đã cho phép.

### 4.4. Workflow Runtime & Execution

| Năng lực | MCP Tool |
|---|---|
| Start workflow | `dps_workflow_start` |
| Cancel workflow | `dps_workflow_cancel` |
| Trạng thái runtime | `dps_workflow_get_state` |
| Dashboard snapshot | `dps_workflow_get_dashboard` |
| Logs và audit | `dps_workflow_get_logs` |
| Liệt kê instances | `dps_workflow_list_instances` *(đề xuất)* |
| Liệt kê active user tasks | `dps_workflow_get_active_tasks` *(đề xuất)* |
| Xem task cụ thể | `dps_workflow_get_task` *(đề xuất)* |
| Danh sách artifacts | `dps_execution_get_artifacts` *(đề xuất)* |

- Start là tác vụ dài hạn: trả `executionId`/trạng thái khởi tạo sớm; tiến độ được truy vấn hoặc quan sát riêng. Không giữ một MCP call suốt quá trình sản xuất podcast.
- Trạng thái phải đến từ WorkflowManager/Durable Store, không suy luận chỉ từ React state.
- Retry, cancel và resume phải đi qua AutomationExecutionGuard và semantics lifecycle hiện có.
- Hỗ trợ nhiều active tasks/tokens nếu BPMN có parallel branch; không giả định luôn chỉ có một `currentStep`.

### 4.5. Human-in-the-Loop & Reconciliation

| Năng lực | MCP Tool |
|---|---|
| Approve/reject/return user task | `dps_workflow_complete_user_task` |
| Gửi dữ liệu runtime | `dps_workflow_submit_runtime_input` |
| Retry task có kiểm soát | `dps_workflow_retry_task` |
| Xác nhận đối soát | `dps_workflow_confirm_reconciliation` |

- Kiểm tra quyền theo người thực hiện, task state, execution/project và yêu cầu xác nhận.
- Phân biệt `human_approved`, `agent_proposed`, `human_delegated_to_agent` (hoặc mô hình actor tương đương).
- Agent không được giả mạo quyết định của người dùng, tự bỏ qua human approval hoặc tự xác nhận reconciliation khi chưa có bằng chứng và quyền.
- Với task có side effect: không retry mù; đánh dấu `Needs Reconciliation` khi kết quả không chắc chắn.

### 4.6. Visual / Embedded Browser Observation

| Năng lực | MCP Tool |
|---|---|
| Chụp cửa sổ ứng dụng | `dps_ui_capture_screenshot` |
| Đọc browser status/tabs/URL | `dps_browser_get_status` |
| Đọc system status | `dps_get_system_status` |
| Điều hướng UI rõ ràng | `dps_ui_navigate` *(tùy chọn, đề xuất)* |
| Mở workflow trên UI | `dps_ui_open_workflow` *(tùy chọn, đề xuất)* |

- Ưu tiên trạng thái có cấu trúc thay vì phân tích screenshot để đọc dữ liệu nghiệp vụ.
- Screenshot của `BrowserWindow` không được mặc định là đã bao gồm chính xác mọi `WebContentsView`; phải kiểm thử capture/composition cho browser nhúng.
- Không chụp hoặc trả ra token, mật khẩu, cookie, secrets hay dữ liệu riêng tư vượt phạm vi đã được cấp.

### 4.7. Testing / Sandbox

| Năng lực | MCP Tool |
|---|---|
| Test workflow với mock executor | `dps_test_run_workflow_mock` |

- Mock phải cô lập side effect bên ngoài và không ghi đè project thật ngoài chủ đích.
- Kiểm thử các vòng `reject -> regenerate`, recovery, interrupted execution và reconciliation.

---

## 5. MCP API contract & cách đóng gói năng lực

### 5.1. Tools, Resources, Prompts

- **Tools:** hành động có tham số hoặc truy vấn động (create, update, start, retry, search).
- **Resources:** dữ liệu đọc được qua URI ổn định, phù hợp để cung cấp context, ví dụ `dps://projects/{projectId}`, `dps://workflows/{definitionId}/bpmn`, `dps://executions/{executionId}/logs`.
- **Prompts:** mẫu quy trình hướng dẫn Agent, ví dụ `create-podcast-from-topic`, `diagnose-failed-workflow`.

Không cần tạo cả Tool và Resource cho cùng dữ liệu nếu điều đó làm tăng độ phức tạp mà không có lợi ích thực tế.

### 5.2. Chất lượng contract

Mọi MCP Tool phải có:

1. Tên, mô tả, input JSON schema rõ ràng; output có cấu trúc và schema khi phù hợp.
2. Stable error codes (`NOT_FOUND`, `VALIDATION_ERROR`, `CONFLICT`, `FORBIDDEN`, `EXECUTION_BUSY`, `RECONCILIATION_REQUIRED`, v.v.).
3. `projectId`, `executionId`, `taskId` hoặc context phù hợp; tránh sử dụng global active project mơ hồ.
4. Pagination/filtering cho dữ liệu danh sách lớn; không trả payload vô hạn.
5. Idempotency key cho create/start/retry có nguy cơ gọi lặp, cùng quy tắc retry rõ ràng.
6. `expectedRevision` với mutation có thể xung đột; không silent last-write-wins.
7. Tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) khi SDK/client hỗ trợ; **annotations không thay thế authorization**.
8. Log/audit tách bạch actor, origin (`ui`/`mcp`/`system`), request/correlation ID và kết quả.

### 5.3. Khả năng phát triển tương thích

- Không tự ý đổi tên hoặc xóa MCP Tool đang có khi chưa có kế hoạch migration.
- Khi thay schema, ưu tiên bổ sung tham số tùy chọn và duy trì contract cũ cho tới khi client được cập nhật.
- Không quảng cáo tool/resource/prompt chưa triển khai là tính năng hiện hữu.

---

## 6. Local MCP Control Plane và bảo mật

### 6.1. Kiến trúc hiện tại cần bảo toàn

- **MCP Server:** `electron/mcp/dps-mcp-server.cjs`, giao tiếp với Agent qua `stdio`, sử dụng `@modelcontextprotocol/sdk`.
- **Local Bridge:** `electron/mcp/local-mcp-bridge.cjs`, RPC qua loopback `127.0.0.1` và cổng động.
- **Bridge authentication:** token ngẫu nhiên; file cấu hình `mcp-bridge.json` phải có quyền truy cập hạn chế (ví dụ `0o600` trên hệ thống hỗ trợ), không commit/log token.
- **Application Core:** `WorkflowManager`, `DurableTaskRunner`, `AutomationExecutionGuard`, task executor registry và SQLite persistence.

Tên file/module nêu trên dựa trên quy ước hiện có; xác minh mã nguồn và đường dẫn trước khi thay đổi.

### 6.2. Quy tắc an toàn

- **No Raw Shell / No Raw DB:** Không cung cấp công cụ chạy shell tùy ý hoặc SQL thô qua MCP; không tạo proxy tổng quát bỏ qua Domain Service.
- Không mở Bridge ra mạng ngoài; kiểm tra Host/Origin phù hợp khi dùng HTTP, xác thực từng request và phòng tránh DNS rebinding.
- Token cần được tạo an toàn, xoay/thu hồi theo vòng đời phiên, không đưa vào frontend logs, screenshot, prompt hoặc git.
- Kiểm soát quyền theo từng tool, hành động, project, execution và mức độ rủi ro; loopback + bearer token không đồng nghĩa mọi thao tác đều được phép.
- Với thao tác hủy/xóa/ghi đè/approval/reconciliation phải có policy yêu cầu xác nhận hoặc authorization thích hợp, và audit đầy đủ.
- Không chuyển secrets của Google AI Studio/embedded browser, cookie hay dữ liệu cá nhân cho Agent nếu không thực sự cần và chưa được cấp quyền.
- Không vượt qua guard bằng tham số tùy tiện như `force=true`, `skipValidation=true`, `approvedByUser=true` do Agent tự cung cấp.

### 6.3. Concurrency và side effects

- Tôn trọng `AutomationExecutionGuard`: một owner tài nguyên automation tại một thời điểm theo quy tắc hiện tại.
- Context của execution phải cố định theo `projectId`/project directory; không để đổi project UI làm thay đổi execution đang chạy.
- Tách *automation ownership* khỏi *quyền chỉnh sửa metadata*; guard chạy không tự giải quyết xung đột editor.
- Thao tác với dịch vụ ngoài/filesystem có thể xảy ra *at-least-once* do retry/recovery. Cần idempotency, checkpoint và reconciliation rõ ràng; không tuyên bố exactly-once end-to-end nếu chưa bảo đảm.

---

## 7. Quy trình bắt buộc khi thêm hoặc sửa tính năng

1. **Khảo sát:** Đọc mã nguồn và tests liên quan; xác định Domain Service, IPC handler, MCP handler, event và persistence thực tế.
2. **Thiết kế nghiệp vụ:** Nêu invariant, actor/permission, state transitions, side effects, idempotency và concurrency.
3. **Thực hiện tại Core:** Đưa business logic vào Domain Service/WorkflowManager/Runner; không mã hóa logic song song ở UI và MCP.
4. **Expose hai giao diện:** Bổ sung IPC/Preload cho UI và MCP Bridge/Server cho năng lực nghiệp vụ tương ứng. Nếu là presentation-only, không ép tạo MCP business tool.
5. **Đồng bộ UI:** Phát event sau persistence, cập nhật/invalidate snapshot trong React. Mutation từ UI và MCP phải cho cùng kết quả.
6. **Contract:** Cập nhật schema, error codes, quyền, idempotency và documentation/tool discovery.
7. **Tests:** Unit + integration + MCP bridge/agent acceptance + UI synchronization test theo phạm vi thay đổi.
8. **Verification:** Chạy `npm run verify`. Nếu thất bại, phải mô tả lỗi và không tuyên bố hoàn thành toàn bộ. Không sửa ngoài phạm vi chỉ để làm xanh bài test.
9. **Báo cáo:** Nêu file đã đổi, contract mới, kiểm thử đã chạy, kết quả, các rủi ro hoặc việc chưa hoàn tất.

Các file test tham khảo: `tests/unit/mcp-control-plane-*.test.cjs`, `tests/unit/mcp-agent-acceptance.test.cjs`. Xác minh file tồn tại trước khi chạy.

### 7.1. MCP parity acceptance tests tối thiểu

- **Agent tạo Scenario:** UI đang mở tự hiển thị dữ liệu mới sau event/refetch; không cần reload thủ công.
- **Người dùng sửa Scenario:** MCP đọc được giá trị mới.
- **Agent start workflow:** Dashboard cập nhật trạng thái; UI không tự chuyển trang/focus.
- **Agent complete User Task:** Task biến khỏi danh sách đang chờ và workflow chuyển bước hợp lệ.
- **Agent thao tác Project B:** Project A người dùng đang xem không bị đổi UI context.
- **Agent và người dùng cùng sửa Draft:** Có kiểm tra revision và phản hồi `CONFLICT`, không mất thay đổi âm thầm.
- **Renderer đóng/mở lại:** UI khôi phục từ snapshot và không phụ thuộc vào các event đã bỏ lỡ.
- **Retry side effect không chắc chắn:** Dừng ở reconciliation; Agent không tự bypass.

---

## 8. Kiến trúc giao diện UI & CSS

### 8.1. CSS Architecture

- **Global CSS (`src/styles.css`):** Design Tokens, reset, typography mặc định, shared layout utilities và các shared primitives (button, input, card, badge, toast). Không thêm class đặc thù từng surface/tính năng.
- **Component/Surface CSS:** Mỗi React component hoặc surface sở hữu CSS Module (`<ComponentName>.module.css`, `<SurfaceName>.module.css`) theo kiến trúc hiện có.
- Tên class dùng `camelCase`.
- Tránh lạm dụng `!important` và selector phụ thuộc vị trí DOM như `:first-child`.
- **Design Tokens (`src/tokens.css`):** Tái sử dụng spacing, radius, color, typography; tránh hardcode tùy tiện.

### 8.2. Collapsible Sections

- Toggle là thẻ `button` có ngữ nghĩa HTML.
- `aria-expanded` phản ánh đúng trạng thái.
- Không render section body khi collapsed nếu không cần giữ state; không giữ min-height gây vùng trắng.

### 8.3. Embedded Browser Surfaces

- Sử dụng `EmbeddedBrowserShell` cho tabs, toolbar, zoom, visibility, navigation, reload, inspect DevTools.
- Sử dụng `useEmbeddedBrowserController` cho lifecycle, bounds và subscriptions.
- Giữ automation, partition và task execution ở Electron Main process.
- UI observation không được thay thế API trạng thái có cấu trúc.

### 8.4. React state và Domain state

- React state chỉ giữ presentation state và dữ liệu cache hiển thị.
- Khi Domain Event đến, refetch/invalidate dữ liệu theo `projectId`/entity; không tự suy diễn workflow state chỉ từ event.
- Tránh khiến thao tác MCP làm mất form draft chưa lưu của người dùng; khi xảy ra xung đột, hiển thị lựa chọn rõ ràng.

---

## 9. Quy ước kỹ thuật, môi trường và Git

### 9.1. Ngôn ngữ

- Phản hồi người dùng bằng **Tiếng Việt**.
- Kế hoạch, báo cáo triển khai và Git commit message bằng **Tiếng Việt**, trừ khi người dùng yêu cầu khác.
- Tên API, Tool, biến, class và log kỹ thuật tuân theo convention mã nguồn hiện tại (thường là tiếng Anh).

### 9.2. Môi trường thực thi

- Không giả định máy người dùng có Python.
- Script hỗ trợ, kiểm thử, migration của repository ưu tiên **JavaScript/Node.js**, chạy bằng `node <script.cjs>` hoặc npm scripts được định nghĩa trong `package.json`.
- Không tự giới thiệu hoặc thêm dependency nặng khi chưa cần thiết.

### 9.3. Kiểm thử

- Chạy `npm run verify` theo cấu hình thực tế trong `package.json`; dự kiến gồm typecheck, CSS lint, test và production build.
- Không hardcode số lượng test suites trong tài liệu.
- Nếu môi trường thiếu dependency hoặc test không thể chạy, nêu rõ tình trạng và bằng chứng; không báo PASS giả.

### 9.4. Git

- Mỗi commit tập trung vào một trách nhiệm, dễ xem xét và có thể revert.
- Không commit `dist/`, file tạm, token, secrets, runtime data, `mcp-bridge.json` hoặc artifact nhạy cảm.
- Không tự ý amend, force push, reset hoặc ghi đè lịch sử nếu người dùng chưa yêu cầu.
- Không xóa hay ghi đè thay đổi ngoài phạm vi do người dùng/Agent khác tạo.

---

## 10. Checklist trước khi báo hoàn thành

- [ ] Năng lực nghiệp vụ mới có đường truy cập phù hợp qua UI và MCP (semantic parity).
- [ ] Hai interface dùng chung Domain Service; không duplicate business logic.
- [ ] Đã kiểm tra context và quyền; không dùng global active project mơ hồ.
- [ ] Mutation có validation, revision/idempotency khi cần và audit actor.
- [ ] Event phát sau persistence; UI đồng bộ và có thể refetch snapshot khi reconnect.
- [ ] MCP mutation không tự ý đổi UI navigation hoặc focus.
- [ ] Workflow/automation tôn trọng execution guard, retry/recovery và reconciliation.
- [ ] Tool contract, mô tả và tests được cập nhật.
- [ ] `npm run verify` thành công, hoặc lỗi được báo cáo minh bạch.
- [ ] Không lộ secrets, token, dữ liệu nhạy cảm hoặc làm thay đổi file ngoài phạm vi.

**Tiêu chí thành công cuối cùng:** Con người và Agent có thể cùng làm việc trên **một Application Core**, thấy dữ liệu nhất quán, không giẫm lên thao tác của nhau và không thể bỏ qua chính sách an toàn thông qua một interface khác.
