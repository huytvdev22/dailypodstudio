# BẢN THIẾT KẾ KIẾN TRÚC & HỆ THỐNG GIAO DIỆN (POSTMAN FLOWS LIGHT DESIGN SYSTEM)
## DAILY PODCAST STUDIO — ELECTRON DESKTOP APP

> **Dự án:** Daily Podcast Studio — Studio Tự Động Hóa Sản Xuất Podcast (Electron + React 19 + TypeScript + React Flow `@xyflow/react`)  
> **Hệ thiết kế:** Postman Flows Light Precision UI (Đồng bộ Light Theme toàn ứng dụng)  
> **Nguồn AI:** 100% qua Local Web Gateway (`codex-chatgpt-web` tại `http://127.0.0.1:17841`)  
> **Phạm vi Flow cốt lõi:** 3 bước nghiệp vụ trọng tâm (**Chạy kịch bản → Chia chunk → Tạo voice từng chunk**) kết hợp các **Block lập trình tổng quát** (`Start`, `Variable`, `Template`, `Evaluate`, `Condition`, `ForEach`, `Display`) để ghép luồng linh hoạt. *(Bước Merge Audio làm thủ công bên ngoài.)*

---

## 1. TRIẾT LÝ GIAO DIỆN: POSTMAN FLOWS LIGHT WORKSPACE

- **Nền trắng đồng bộ (`#ffffff` / `#f9fafb`):** Toàn bộ vỏ ứng dụng (Titlebar, Sidebar, Project Hub, Project Files, Settings) và Canvas Workflow Studio sử dụng tông trắng sáng, sạch, độ tương phản chữ cao (`#111827` trên nền trắng) để làm việc dài giờ không mỏi mắt và nhìn rõ dây nối dữ liệu.
- **Khối Flow kiểu Postman (Modular Port-to-Port Blocks):**
  - Mỗi block là một thẻ trắng `#ffffff` viền `#e5e7eb`, bo góc `8px`, đổ bóng cực mảnh `0 1px 2px rgb(15 23 42 / 5%)`.
  - Block có **thanh phân loại màu ở đỉnh / badge nhóm chức năng** để phân biệt trực quan giữa **Podcast Core Blocks** (Scenario, Script Split, Speech TTS) và **General Flow Blocks** (Start, Variable, Template, Evaluate, Condition, ForEach, Display).
  - **Cổng dữ liệu có tên (Named Input/Output Handles):** Cổng vào bên trái, cổng ra bên phải hiển thị tên port rõ ràng để nối dây biến/dữ liệu trực tiếp giữa các block.
- **Không trang trí thừa:** Không glassmorphism, không gradient loè loẹt, không emoji OS hay icon `✨`. 100% dùng `lucide-react` và số liệu `tabular-nums`.

---

## 2. HÀNG RÀO BẢO VỆ (STRICT GUARDRAILS)

| # | Quy định bắt buộc | Lý do kỹ thuật |
|---|---|---|
| 1 | **Đồng bộ Light Theme 100%** trên toàn app (`color-scheme: light`) | Tránh chắp vá nửa sáng nửa tối giữa Sidebar, Hub, Editor và Canvas |
| 2 | **Không** hardcoded màu tối/nền đen trong CSS Modules | Dùng 100% Design Tokens trong `src/tokens.css` |
| 3 | **Bắt buộc** prefix `.dps-` cho mọi global class trong `src/styles.css` + bọc reset trong `@layer dps-reset` | Chống trùng tên & ghi đè CSS thư viện (như `.draggable` của `@xyflow/react`), kiểm tra tự động qua `npm run lint:css` |
| 4 | **Không** sửa `transform`/`position` trực tiếp trên `<Handle>` hay component định vị của thư viện | Giữ nguyên hệ tọa độ định tâm của thư viện; dùng CSS Modules cho node wrapper và `box-shadow`/token cho hover |
| 4 | **Không** dùng `node:vm` không giới hạn hay `eval` mở quyền OS/FS cho block `Evaluate` | Block `Evaluate` / `Condition` chỉ đánh giá biểu thức dữ liệu thuần trong sandbox cô lập |
| 5 | **Không** dùng `fs.writeFile` trực tiếp hoặc `alert()`/`confirm()` chặn UI | Dùng `atomic-file.cjs`, SQLite transaction và Toast/inline state |
| 6 | **BẮT BUỘC** cleanup listener IPC, timer, observer trong React `useEffect` | Tránh rò rỉ bộ nhớ và lặp sự kiện |

---

## 3. HỆ THỐNG DESIGN TOKENS (LIGHT THEME)

### 3.1. Bề mặt & Đường viền

| Token | Giá trị Hex | Mục đích |
|---|---|---|
| `--surface-canvas` / `--color-canvas` | `#ffffff` | Nền Canvas React Flow (dot-grid `#e2e8f0`) và vùng nội dung chính |
| `--surface-1` / `--color-surface` | `#f9fafb` | Sidebar, Titlebar, Inspector panel, Card nền nhẹ |
| `--surface-2` / `--color-surface-alt` | `#f3f4f6` | Ô input, nút Secondary, hover surface, control tray |
| `--surface-3` / `--color-surface-elevated` | `#e5e7eb` | Mục điều hướng active, segmented tab active |
| `--surface-4` | `#ffffff` | Bề mặt node card / popover nổi trên nền canvas |
| `--border-hairline` / `--color-border` | `#e5e7eb` | Viền hairline mặc định cho panel, block, input |
| `--border-subtle` / `--color-border-subtle` | `#f1f5f9` | Đường phân cách phụ bên trong block / header |
| `--border-strong` / `--color-border-heavy` | `#d1d5db` | Viền hover, viền nút Secondary |

### 3.2. Phân cấp văn bản (Text Hierarchy)

| Token | Giá trị Hex | Mục đích |
|---|---|---|
| `--ink` / `--color-text-primary` | `#111827` | Tiêu đề, tên block, nội dung chính |
| `--ink-muted` / `--color-text-secondary` | `#374151` | Nhãn form, mô tả phụ, item sidebar |
| `--ink-subtle` / `--color-text-muted` | `#6b7280` | Metadata, tên port, placeholder, timestamp |
| `--ink-tertiary` / `--color-text-disabled` | `#9ca3af` | Văn bản vô hiệu hóa, nhãn nhóm sidebar |

### 3.3. Accent & Phân nhóm Block kiểu Postman Flows

| Vai trò | Token | Giá trị | Ghi chú |
|---|---|---|---|
| **Primary Accent** | `--accent` / `--color-accent` | `#ff6c37` | Nút `Run Flow`, Brand dot, edge đang chạy |
| **Accent Hover** | `--accent-hover` / `--color-accent-hover` | `#e85926` | Hover cho primary CTA |
| **Success / Done** | `--color-success` | `#16a34a` | Block hoàn thành, file WAV đã lưu, Gateway healthy |
| **Warning / Pause** | `--color-warning` | `#d97706` | Tạm dừng / Human Review / Needs Reconciliation |
| **Danger / Error** | `--color-danger` | `#dc2626` | Lỗi thực thi, nút Stop khẩn cấp, xóa |
| **Block: Podcast Scenario** | `--block-scenario` | `#2563eb` | Chạy kịch bản Web Gateway |
| **Block: Script Split** | `--block-split` | `#7c3aed` | Tách kịch bản thành chunks |
| **Block: Speech TTS** | `--block-tts` | `#ff6c37` | Sinh giọng đọc WAV từng chunk |
| **Block: Logic & Data** | `--block-logic` | `#0d9488` | `Start`, `Variable`, `Template`, `Evaluate`, `Condition`, `ForEach` |
| **Block: Output / Display** | `--block-output` | `#475569` | `Display`, `Preview` |

---

## 4. KIẾN TRÚC BỐ CỤC WORKSPACE

1. **Titlebar (`44px`):** Nền `#f9fafb`, viền dưới `1px solid #e5e7eb`, hiển thị breadcrumb ngữ cảnh (`<Project> / <Surface>`).
2. **Sidebar Trái (`240px`):** Nền `#f9fafb`, viền phải `1px solid #e5e7eb` gồm 4 mục chính:
   - `Workflow Studio`
   - `Scenario Library`
   - `Project Files`
   - `Settings`
3. **Workflow Studio (Postman Flows Layout):**
   - **Top Flow Bar:** Tên flow / chọn template (**3-Step Podcast Flow**), nút `+ Add Block`, nút `Run Flow` (`#ff6c37`) / `Stop`.
   - **Canvas (`#ffffff`, dot-grid `#e2e8f0`):** Các block nối dây theo chiều trái-sang-phải hoặc từ-trên-xuống với cổng input/output có nhãn rõ ràng.
   - **Right Inspector Panel (`320px`, thu gọn được):** Cấu hình block đang chọn, bind input từ output upstream hoặc biến project.
   - **Bottom Output & Audio Preview Drawer (thu gọn được):** Log thực thi từng block, preview kịch bản, nghe thử từng chunk `.wav` và nút retry từng chunk lỗi.
