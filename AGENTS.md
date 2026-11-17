# Daily Podcast Studio — AGENTS.md

> Quy ước kỹ thuật & cách phối hợp thực tế cho Daily Podcast Studio.
> Luôn đọc mã nguồn thực tế trước khi sửa; không mặc định API hay tính năng backlog là đã có.

---

## 1. Cách làm việc & Ngôn ngữ

- **Ngôn ngữ:** Phản hồi, lên kế hoạch và viết Git commit message bằng **Tiếng Việt**. Tên symbol/API/file/log giữ tiếng Anh theo codebase.
- **Tư duy phản biện:** Agent đóng vai đồng đội kỹ thuật có chính kiến — phân tích thẳng cái gì hợp lý, cái gì thừa hoặc dễ gây lỗi (không làm theo mù quáng).
- **Môi trường Node.js:** Máy **không có Python**. Mọi script hỗ trợ, test hoặc kiểm chứng UI phải viết bằng **JavaScript (`.cjs`/`.js`)** và chạy qua `node`.

---

## 2. Định hướng sản phẩm & Workflow Flow

- **3 bước podcast cốt lõi:** `1. Run Scenario` (`podcast.scenario`) → `2. Split Script` (`podcast.script-split`) → `3. Generate Audio Chunk` (`podcast.tts-chunk`). Không tự thêm bước ghép file audio (người dùng tự ghép ngoài app).
- **Phong cách Postman Flows (Light Theme):** Giao diện sáng sạch, thoáng canvas (`@xyflow/react` + `smoothstep`), block lập trình tổng quát (`flow.start`, `flow.variable`, `flow.template`, `flow.evaluate`, `flow.condition`, `flow.for-each`, `flow.human-review`, `flow.display`, `flow.note`), kéo dây thả ra canvas mở `Search for blocks`, thao tác inline ngay trên card + `<NodeToolbar>` + khay `Input | Output`.
- Không copy các tính năng SaaS/Team của Postman (`AI Agent chat`, `Invite`, `Share/Cloud Agent`).

---

## 3. Kiến trúc Core: Một Core, hai giao diện (UI ↔ MCP)

```text
React UI (IPC) ──┐
                 ├──► Electron Main Domain Services ──► SQLite + Project Files
MCP Client ──────┘    (WorkflowService, GraphEngine,             │
(stdio + Bridge)       TaskRunner, ExecutionGuard,      Domain Event Bus
                       ScenarioLibrary, WebGateway)               │
                                                        IPC → UI refetch
```

- **JSON Graph Engine:** Workflow chạy bằng `electron/workflow-graph/graph-schema.cjs` + `graph-workflow-engine.cjs` + `safe-evaluator.cjs` (sandbox, không dùng `eval` bừa bãi hay BPMN XML cũ).
- **Single Domain Authority:** UI và MCP (`electron/mcp/dps-mcp-server.cjs` + `local-mcp-bridge.cjs`) dùng chung Domain Service; không nhân đôi business logic ở React hoặc handler.
- **Semantic Parity & An toàn:** Mọi mutation đi qua validation, `expectedRevision` (`CONFLICT` khi xung đột), `AutomationExecutionGuard`, `idempotencyKey` và audit actor. Không tạo raw shell, raw SQL, hay tự bypass guard/reconciliation.
- **Không giành UI của người dùng:** MCP mutation cập nhật state qua `DomainEventBus` sau khi đã lưu bền vững để UI tự refetch snapshot — **không tự focus, chuyển trang hay đổi active project trên UI** (trừ tool điều khiển UI tường minh).
- **Gateway-only AI/TTS:** Chỉ gọi `codex-chatgpt-web` qua `WebGatewayService` ở Electron Main (`/v2/responses` và `/v1beta/models/:model:streamGenerateContent`). **Cấm nhúng `WebContentsView`, CDP hay Playwright** trong repo.

---

## 4. Quy ước UI, CSS & React (tránh lỗi đã từng gặp)

- **Design Tokens & Light Theme:** Định nghĩa tập trung tại [src/tokens.css](src/tokens.css) và [design.md](design.md).
- **Global CSS (`src/styles.css`) bắt buộc prefix `.dps-`:** Bọc reset trong `@layer dps-reset`; mọi class global phải bắt đầu bằng `.dps-` để tránh đụng class của thư viện (như từng bị `.draggable` đè `.react-flow__pane.draggable` làm kẹt chuột macOS).
- **CSS Modules (`*.module.css`):** Styling cục bộ dùng `camelCase`. Không override `transform`/`position` gốc trên React Flow `<Handle>` (hover dùng `box-shadow` / `border-color`). Tránh `!important` (nếu bắt buộc phải ghi comment `/* important-reason: ... */`).
- **ESLint strict (`react/jsx-no-bind`):** Không viết arrow function inline trong JSX props — dùng `useCallback` + `data-*`; hạn chế inline `style={{}}`.
- **Collapsible Sections:** Dùng `<button aria-expanded={...}>`; khi đóng không giữ `min-height` gây khoảng trắng thừa.

---

## 5. Kiểm chứng & Git trước khi báo xong

1. **Verify tổng thể:** Chạy `ENFORCE_CSS_MODULES=1 npm run verify` (`tsc --noEmit`, `eslint src`, `lint:css`, toàn bộ unit tests, `vite build`). Không tự ý bỏ qua test lỗi hay bịa số liệu pass.
2. **Tự kiểm chứng UI thật (khi sửa React/CSS/Flow):** Không chỉ đọc code — chạy probe Electron headless tải `dist/index.html`, giả lập thao tác thật (`sendInputEvent`) và soi ảnh chụp (`capturePage()`) để xác nhận không lệch layout/handle/event.
3. **Git:** Không commit `dist/`, file tạm/scratch, `mcp-bridge.json`, token hay dữ liệu runtime của người dùng. Không force push / amend khi chưa được yêu cầu.
