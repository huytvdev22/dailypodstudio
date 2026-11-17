# Ghi Chú Chuyển Giao & Brainstorm Refactor (`refactor/reactflow-core`)

> **Ngày cập nhật:** 2026-11-17  
> **Nhánh làm việc hiện tại:** `refactor/reactflow-core`  
> **Nhánh backup trạng thái trước refactor:** `backup/pre-reactflow-refactor` (tại HEAD của `main`)

---

## 1. Trạng thái Codebase hiện tại

Pha dọn dẹp code cũ đã hoàn tất tại commit `04d575a`:

- **Đã gỡ bỏ hoàn toàn:**
  - Toàn bộ lớp BPMN (`bpmn-js`, `bpmn-js-properties-panel`, `@bpmn-io/properties-panel`, `bpmn-moddle`, `bpmn-engine`, `electron/bpmn-*`, `electron/workflow-*`, `src/bpmn/*`).
  - Các màn hình trạm rời rạc cũ (`ScriptSurface`, `ScenarioRunnerSurface`, `AiStudioSurface`, `CapCutSurface`, `ReviewSurface`, `ActivitySurface`, `WorkflowSurface`, `BpmnDesignerSurface`).
  - `electron/gemini-service.cjs` (API key trực tiếp) & `electron/capcut-parser.cjs`.
  - Code MCP cũ (`electron/mcp/`, `@modelcontextprotocol/sdk`).
- **Đã cài đặt & chuẩn bị:**
  - Đã cài `@xyflow/react` (`^12.6.0`) và tạo placeholder canvas tại `src/surfaces/WorkflowCanvasSurface.tsx`.
  - Đã thêm `scripts/start-electron.cjs` để chạy thẳng `npm run app` / `npm start` trên Windows (tự xóa `ELECTRON_RUN_AS_NODE`).
  - `npm run verify` **PASS 100%** (typecheck, eslint, CSS lint, 13 unit test suites còn lại, `vite build`).
- **Nền tảng Backend giữ lại:**
  - Project & Files: `electron/project-manager.cjs`, `electron/project-file-service.cjs`, `electron/atomic-file.cjs`.
  - Scenario & Cloud Sync: `electron/firestore-sync.cjs`, `electron/auth.cjs`, `electron/scenario-library-service.cjs`.
  - Web Gateway (100% nguồn AI): `electron/web-gateway-service.cjs`, `electron/speech-gateway-service.cjs`, `electron/ai-studio-speech-domain.cjs`, `electron/text-chunker.cjs`, `electron/wav-parser.cjs`.
  - Durable Execution & Guard: `electron/durable-execution-database.cjs` (`sql.js`), `electron/durable-execution-store.cjs`, `electron/durable-execution-recovery.cjs`, `electron/durable-task-runner.cjs`, `electron/automation-execution-guard.cjs`.
  - Core Task Executors (`electron/task-executors/`): `scenario.execute`, `script.split`, `audio.generate-chunk`.

---

## 2. Các quyết định kiến trúc & thiết kế đã chốt

### 2.1. Kiến trúc Core & Workflow Engine
1. **Workflow UI:** Dùng **React Flow (`@xyflow/react`)**.
2. **Workflow Engine:** Bỏ hoàn toàn BPMN XML & `bpmn-engine`; thiết kế mới **Native JSON Graph Workflow Engine** khớp 1-1 với dữ liệu `{ nodes, edges }` của React Flow và chạy trên nền tảng `DurableExecutionStore` + `DurableTaskRunner` + `AutomationExecutionGuard`.
3. **AI Provider:** **100% đi qua Web Gateway (`codex-chatgpt-web` tại `http://127.0.0.1:17841`)** — `/v2/responses` cho Scenario/Script và `/v1beta/models/:model:streamGenerateContent` cho Speech TTS.
4. **Cloud Sync:** Giữ lại cơ chế đồng bộ Scenario Library & Speech Profiles qua email bằng `electron/firestore-sync.cjs`.
5. **MCP Control Plane:** Giữ **concept** trong `AGENTS.md` (Dual-Interface, Semantic Parity, Single Domain Authority, Domain Event Bus). Triển khai lại sau khi Core & Graph Engine mới ổn định.

### 2.2. Thiết kế UI đã chốt (Linear Dark Design System)
Thay thế `design.md` cũ (phong cách Warm Amber/Terracotta) sang hệ thiết kế **Linear UI** dựa trên `linear.app/DESIGN.md` và ảnh mẫu đã chốt:

![Daily Podcast Studio - Linear UI Mockup](./assets/linear-ui-mockup.jpg)

**Bảng màu & quy tắc cốt lõi đã chốt:**
- **Canvas:** `#010102` (React Flow dot-grid `#23252a`).
- **4-step Surface Ladder** (không dùng shadow nặng, không glassmorphism, không gradient sặc sỡ):
  - `surface-1`: `#0f1011` (Sidebar, Inspector panel, Node cards)
  - `surface-2`: `#141516` (Inputs, secondary buttons, hovered cards)
  - `surface-3`: `#18191a` (Active nav item, segmented tabs)
  - `surface-4`: `#191a1b` (Deepest lifted surface)
- **Hairline Borders:** `#23252a` (default), `#34343a` (strong), `#3e3e44` (tertiary).
- **Text Hierarchy:** `#f7f8f8` (`ink`), `#d0d6e0` (`ink-muted`), `#8a8f98` (`ink-subtle`), `#62666d` (`ink-tertiary`).
- **Single Chromatic Accent:** **Linear Lavender-Blue `#5e6ad2`** (`#828fff` hover, `#5e69d1` focus) — chỉ dùng cho Brand dot, nút CTA chính (`Run Workflow`), focus ring, selected node border và active edge.
- **Lưu ý bổ sung khi viết lại `design.md` & `src/tokens.css`:**
  1. Bổ sung màu semantic cho trạng thái Desktop Workflow Runtime (`Success`: `#27a644`; bổ sung `Warning / Human Review` Amber dịu và `Error / Failed` Crimson dịu, vì `linear.app/DESIGN.md` là spec trang marketing nên thiếu semantic cho app).
  2. Thu gọn thang Typography về mật độ Desktop App (`11px–20px`, `Inter` / `SF Pro` + `JetBrains Mono` với `tabular-nums`).

---

## 3. Việc cần làm tiếp ở máy mới (Brainstorm & Triển khai)

1. **Viết lại `design.md` + cập nhật `src/tokens.css` & `src/styles.css`** theo bộ màu Linear đã chốt.
2. **Brainstorm & thiết kế Domain Model cho Workflow Graph + Engine mới:**
   - Định nghĩa schema chuẩn của Graph (`nodes`, `edges`, biến dự án, input/output mapping giữa các node).
   - Thiết kế **Graph Runtime Engine** (hỗ trợ chạy tuần tự, song song, điều kiện, vòng lặp Human Review `approve/reject` có `maxIterations`, và **Batch/Map** cho nhiều audio chunks có concurrency + retry từng chunk).
   - Chuẩn hóa **Application Services + Domain Event Bus** (tách khỏi `main.cjs`, sẵn sàng để sau này gắn MCP Bridge không bị lặp logic).
3. **Brainstorm & thiết kế UI Workspace mới:**
   - **Scenario Library Manager:** Tạo/sửa/sync/chọn kịch bản ngay trong app.
   - **Workflow Studio (`@xyflow/react`):** Kéo thả / thêm node (`Scenario Prompt`, `Script Chunker`, `Speech TTS`, `Human Review`, v.v.), panel cấu hình Node bên phải, hiển thị trạng thái chạy realtime trên từng node, và **Task Inspector / Audio Preview** cho bước Human Review.
4. **Tái triển khai MCP Control Plane** tương thích trực tiếp với JSON Graph Workflow & Domain Services mới.
