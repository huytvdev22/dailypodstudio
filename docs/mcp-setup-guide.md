# Hướng Dẫn Cấu Hình Local MCP Control Plane cho Daily Podcast Studio

Local MCP Control Plane cho phép các AI Agent như **Antigravity**, **Codex**, hoặc **Claude Desktop** có thể quan sát, điều khiển và kiểm thử quy trình sản xuất podcast trong **Daily Podcast Studio** thông qua giao thức MCP (**Model Context Protocol**) tiêu chuẩn của Anthropic & DeepMind.

---

## 1. Nguyên Tắc Hoạt Động & Bảo Mật

1. **Mặc định TẮT**: Local MCP Bridge chỉ hoạt động khi được kích hoạt rõ ràng bằng biến môi trường `DAILY_PODCAST_MCP_ENABLED=1` hoặc qua cấu hình ứng dụng.
2. **Cục bộ (Loopback Only)**: Server chỉ lắng nghe tại `127.0.0.1` với cổng ngẫu nhiên được cấp phát động (`listen(0)`). Mọi kết nối từ bên ngoài mạng nội bộ đều bị từ chối (HTTP 403).
3. **Xác thực Token Ngẫu nhiên**: Mỗi phiên chạy sinh ra một khóa Bearer Token ngẫu nhiên (`dps_mcp_<hex>`) và lưu trong tệp `mcp-bridge.json` với phân quyền `0o600` (chỉ user sở hữu tiến trình mới có quyền đọc).
4. **Không tùy tiện thực thi mã (No Eval / No Shell)**: Không có bất kỳ công cụ nào cho phép chạy shell command tùy ý hoặc truy vấn SQLite thô. Toàn bộ hành động đều đi qua Durable Task Runner, Automation Guard và Project File Service của ứng dụng.
5. **Không tự gọi AI Studio thật khi test**: Có công cụ chuyên dụng `dps_test_run_workflow_mock` để kiểm thử toàn diện quy trình E2E với Mock Executors.

---

## 2. Cách Khởi Động MCP Bridge Trong Daily Podcast Studio

### Cách 1: Khởi động kèm biến môi trường (Khuyến nghị cho Developer/Agent)
```bash
DAILY_PODCAST_MCP_ENABLED=1 npm start
```
Khi khởi động, terminal sẽ hiển thị log:
```
[LocalMcpBridge] Server đang lắng nghe tại 127.0.0.1:<cổng> (PID: <pid>)
```

---

## 3. Cấu Hình Cho AI Agent

### 3.1 Cấu hình cho Antigravity
Thêm cấu hình sau vào tệp cấu hình MCP của Antigravity (hoặc qua giao diện Antigravity IDE Settings → MCP Servers):

```json
{
  "mcpServers": {
    "daily-podcast-studio": {
      "command": "node",
      "args": [
        "/Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/mcp/dps-mcp-server.cjs"
      ]
    }
  }
}
```

### 3.2 Cấu hình cho Codex (hoặc Codex CLI / Cursor)
Thêm vào tệp cấu hình MCP (ví dụ `~/.codex/config.json` hoặc cấu hình MCP tool):

```json
{
  "mcp": {
    "servers": {
      "daily-podcast-studio": {
        "command": "node",
        "args": [
          "/Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/mcp/dps-mcp-server.cjs"
        ]
      }
    }
  }
}
```

---

## 4. Danh Mục Công Cụ (MCP Tools)

Hệ thống cung cấp **24 công cụ MCP** chia thành các nhóm nghiệp vụ:

### Nhóm 1: Quan Sát Trạng Thái & Dữ Liệu (Read-only)
- **`dps_get_system_status`**: Lấy trạng thái hoạt động của Daily Podcast Studio, PID, phiên bản và dự án hiện tại.
- **`dps_project_get_active`**: Lấy thông tin chi tiết về dự án đang mở (Active Project).
- **`dps_project_list`**: Liệt kê các dự án gần đây (Recent Projects).
- **`dps_scenario_list`**: Liệt kê danh sách kịch bản (Scenario Templates) trong Scenario Library.
- **`dps_scenario_get`**: Lấy chi tiết đầy đủ của một kịch bản (prompts, questions, variables) theo ID.
- **`dps_workflow_list_definitions`**: Liệt kê các quy trình BPMN đã đăng ký trong hệ thống.
- **`dps_workflow_get_state`**: Xem trạng thái runtime của một workflow instance (`instanceId`).
- **`dps_workflow_get_dashboard`**: Lấy dashboard snapshot (tiến độ, các bước hoàn thành, user tasks chờ duyệt, cảnh báo).
- **`dps_workflow_get_logs`**: Lấy lịch sử sự kiện transition và audit events của workflow instance.

### Nhóm 2: Quản Lý Kịch Bản (Scenario Lifecycle)
- **`dps_scenario_create`**: Tạo kịch bản mẫu mới với prompt và danh sách câu hỏi (hỗ trợ cả lưu cục bộ và đồng bộ Firestore).
- **`dps_scenario_update`**: Cập nhật thông tin, prompt, danh sách câu hỏi hoặc nhóm của kịch bản đã có.
- **`dps_scenario_archive`**: Đánh dấu lưu trữ (archive)/ẩn kịch bản mà không làm mất dữ liệu lịch sử.

### Nhóm 3: Quản Lý Dự Án (Project Lifecycle)
- **`dps_project_create`**: Tạo dự án podcast mới, tự động khởi tạo cấu trúc thư mục và kích hoạt dự án.
- **`dps_project_open`**: Mở dự án podcast từ đường dẫn tệp (`.podcast` hoặc `project.json`).
- **`dps_project_close`**: Đóng dự án đang mở hiện tại và giải phóng trạng thái bộ nhớ.

### Nhóm 4: Quan Sát Giao Diện & Trình Duyệt (Visual & Browser Observation)
- **`dps_ui_capture_screenshot`**: Chụp ảnh màn hình cửa sổ Daily Podcast Studio đang chạy (trả về base64 PNG data URL và kích thước ảnh) giúp AI agent quan sát trực quan giao diện người dùng.
- **`dps_browser_get_status`**: Quan sát trạng thái các trình duyệt nhúng (Scenario Chat Host, AI Studio Speech Host, danh sách tabs, URL hiện tại và trạng thái bận/rỗi của workers).

### Nhóm 5: Kiểm Thử Mô Phỏng An Toàn (Testing & Mock Execution)
- **`dps_test_run_workflow_mock`**: Chạy mô phỏng kiểm thử End-to-End một BPMN workflow với Mock Executors:
  - Hỗ trợ tham số `rejectCount` để kiểm thử vòng lặp BPMN (Reject → Nhập feedback → Tạo lại kịch bản → Phê duyệt).
  - Không mở trình duyệt, không gọi Google AI Studio thật, hoàn toàn cô lập và an toàn.

### Nhóm 6: Điều Khiển Quy Trình (Workflow Control & Human-in-the-Loop)
- **`dps_workflow_start`**: Khởi chạy một quy trình BPMN (`definitionId`, `variables`, `pilotConfiguration`).
- **`dps_workflow_cancel`**: Hủy bỏ an toàn một workflow instance đang chạy.
- **`dps_workflow_complete_user_task`**: Gửi quyết định (`approve`, `reject`, `return`) và dữ liệu cho User Task (Duyệt kịch bản, Cung cấp góp ý).
- **`dps_workflow_submit_runtime_input`**: Gửi biểu mẫu nhập liệu Runtime Input khi task yêu cầu dữ liệu động từ người dùng.
- **`dps_workflow_retry_task`**: Thử lại task thất bại (bắt buộc xác nhận `sideEffectReconciled: true` nếu task có side effect bên ngoài).
- **`dps_workflow_confirm_reconciliation`**: Xác nhận đối soát cho task ở trạng thái `needs-reconciliation` để giải tỏa và tiếp tục quy trình an toàn.

---

## 5. Xử Lý Khi Gặp Sự Cố

- **Lỗi `Daily Podcast Studio hiện chưa chạy...`**: Hãy mở ứng dụng Daily Podcast Studio với cờ `DAILY_PODCAST_MCP_ENABLED=1`.
- **Lỗi `401 Unauthorized`**: Tiến trình Electron có thể vừa được khởi động lại; MCP Client sẽ tự động đọc token mới từ tệp `mcp-bridge.json`.
- **Lỗi `sideEffectReconciled = false` khi retry**: Khi một task thất bại tại bước có side effect bên ngoài, hệ thống ngăn retry tùy tiện để tránh tạo dữ liệu trùng lặp. Cần dùng `dps_workflow_confirm_reconciliation` hoặc truyền `sideEffectReconciled: true` kèm lý do rõ ràng.
