---
name: capcut-auto-draft
description: >-
  Automate creating a new CapCut Desktop draft on macOS via cua-driver: launch CapCut,
  dismiss update/Pro popups, duplicate a template project, rename it (supports full Unicode/Vietnamese/CJK),
  import an audio folder in order onto the timeline, and trigger Text -> Auto captions -> Generate.
  Use this skill whenever the user asks to create/prepare a CapCut project from a template,
  import podcast/audio chunks into CapCut, or run CapCut auto captions automatically.
---

# CapCut Auto Draft (via `cua-driver`)

Đóng gói toàn bộ quy trình chuẩn bị dự án CapCut Desktop trên macOS thành **1 lệnh Node.js duy nhất** — chạy nhanh, không cần chụp ảnh hay gọi LLM ở từng bước trung gian (chỉ lưu ảnh debug khi gặp lỗi).

## Yêu cầu môi trường

- **Hệ điều hành:** Hiện chỉ hỗ trợ **macOS (`darwin`)**. Chưa hỗ trợ Windows (`win32`) — nếu chạy trên nền tảng khác macOS, script sẽ dừng và báo lỗi rõ ngay khi kiểm tra `process.platform`.
- **`cua-driver`:** Đã cài đặt trên `PATH` (macOS: `/Applications/CuaDriver.app`) và đã cấp quyền **Accessibility** + **Screen Recording**.
- **CapCut Desktop:** Đã cài đặt (`/Applications/CapCut.app`, bundle ID `com.lemon.lvoverseas`).
- **Node.js:** Đã cài đặt trong `PATH` (không dùng Python).

## Cách chạy nhanh

Script thực thi nằm tại [capcut-auto-draft.cjs](./scripts/capcut-auto-draft.cjs) (chạy từ thư mục gốc của repo).

### 1. Chạy đầy đủ (Duplicate → Rename → Mở → Import audio → Kéo Timeline → Auto captions)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --template "cdp-template_new" \
  --name "cdp.12.6 Tiết Đại Tuyết (大雪)" \
  --audio-dir "/path/to/audio/chunk_004"
```

### 2. Chỉ tạo draft (không import audio, không chạy Auto captions)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --template "cdp-template_new" \
  --name "Tên dự án mới"
```

### 3. Bấm Generate nhưng không chờ chạy xong (đi tiếp việc khác ngay)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --template "cdp-template_new" \
  --name "Tên dự án mới" \
  --audio-dir "/path/to/audio/chunk_004" \
  --no-wait-captions
```

### 4. Kiểm tra đầu vào trước khi chạy (`--dry-run`)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --name "Test" \
  --audio-dir "/path/to/audio/chunk_004" \
  --dry-run
```

## Tham số hỗ trợ

| Tham số | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `--template <tên>` | `cdp-template_new` | Tên dự án mẫu trên màn hình Home của CapCut |
| `--name <tên>` | *(bắt buộc)* | Tên dự án mới (hỗ trợ đầy đủ tiếng Việt có dấu, chữ Hán qua clipboard) |
| `--audio-dir <path>` | *(tùy chọn)* | Thư mục chứa file audio (`.wav`, `.mp3`, `.m4a`, `.aac`, `.flac`, `.ogg`, `.aiff`, `.opus`) |
| `--generate-captions` / `--no-generate-captions` | Bật khi có `--audio-dir` | Chạy `Text → Auto captions → Generate` |
| `--wait-captions` / `--no-wait-captions` | `true` | Chờ cửa sổ nổi `Generating captions...` (`~320×184`) tự đóng mới kết thúc |
| `--caption-timeout <giây>` | `300` | Thời gian chờ tối đa cho Auto captions |
| `--debug-dir <path>` | `/tmp/capcut-auto-draft-debug` | Thư mục lưu screenshot **chỉ khi có lỗi** |
| `--dry-run` | `false` | Kiểm tra daemon và tham số mà không thao tác GUI |

## Cơ chế tối ưu & các ràng buộc kỹ thuật đã xử lý sẵn

- **Không chụp ảnh giữa chừng:** Script chuẩn hóa kích thước cửa sổ bằng `set_window_frame` (Home `1104×736`, Editor `1440×816`), định vị hàng nút Projects dựa trên `verify_state` của `automationrecycleBinBtn` (không bị lệch nếu màn hình Home bị cuộn), và kiểm chứng các checkpoint bằng Accessibility Tree + `list_windows`.
- **Tự động khởi động daemon & dọn session:** Tự kiểm tra `cua-driver status` (mở `/Applications/CuaDriver.app` nếu chưa chạy) và luôn gọi `end_session` trong `finally` để không để lại con trỏ ảo trên màn hình.
- **Tự quay về Home nếu đang ở Editor:** Dùng native menu `invoke_menu(["CapCut", "Back to home page"])`.
- **Tránh lỗi `cua-driver 0.73.1` trên macOS:**
  - Luôn dùng `delivery_mode: "foreground"` kèm `bring_to_front` theo đúng `window_id` (tránh bug `SIGSEGV` khi click background trên `0.73.1`).
  - Không dùng `set_value` trên sheet `GoToWindow` của `NSOpenPanel` (gây crash daemon `0.73.1`); dùng symlink ASCII tạm `/tmp/cc_in` + `type_text` (`scope: "desktop"`) để miễn nhiễm bộ gõ Telex/Unicode/chặn `Cmd+V` của Qt trên `NSOpenPanel`, và dùng `pbcopy` với `LC_ALL=en_US.UTF-8` khi đổi tên dự án.
  - Click vùng xanh nửa dưới nút `Generate` `(410, 409)` để tránh badge `"... left this month"` che phía trên-phải nút.

## Kiểm tra khi gặp lỗi

- Nếu script thoát với mã lỗi khác `0`, đọc dòng `[ERROR]` và kiểm tra ảnh chụp tự động trong `/tmp/capcut-auto-draft-debug/` (chỉ được tạo khi xảy ra lỗi).
- Trong lúc script chạy, không di chuột hoặc chuyển cửa sổ sang app khác vì thao tác CapCut chạy ở chế độ `foreground`.
