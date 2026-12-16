---
trigger: always_on
---

# Quy tắc sử dụng `agent-desktop`

- **Snapshot-First:** Ưu tiên dùng `desktop_snapshot` (`app`, `interactive_only: true`, `compact: true`; thêm `skeleton: true` với app nhiều danh sách cuộn hoặc Electron/Chromium, rồi drill theo `root`) để lấy `@ref` trước khi thao tác. Không dùng `desktop_screenshot` làm bước mặc định.
- **Chạy ngầm mặc định (Headless MCP):** Bắt buộc dùng MCP `agent-desktop` ở chế độ headless (`desktop_snapshot`, `desktop_click`, `desktop_type`, `desktop_set_value`, `desktop_check`/`desktop_uncheck`, `desktop_wait`) qua `@ref` để chạy ngầm hoàn toàn, không chiếm con trỏ chuột hay focus cửa sổ. Nếu lệnh CLI lỗi cú pháp, chạy `/Users/huytv/.local/bin/agent-desktop <command> --help` để kiểm tra lại.
- **Tối ưu tốc độ (Batching):** Khi đã lấy được danh sách `@ref` và các control vẫn giữ nguyên hiệu lực trên cùng màn hình, bắt buộc gộp nhiều thao tác liên tiếp (như chuỗi nhiều lần click, nhập liệu, nhấn phím) vào một lệnh `desktop_batch` (kèm `stop_on_error: true`) hoặc một chuỗi lệnh CLI duy nhất thay vì gọi từng tool MCP đơn lẻ qua nhiều vòng suy luận LLM. Với các quy trình lặp lại nhiều bước, ưu tiên xuất ra script shell (`.sh`) hoặc script Node.js (`.cjs`) gọi chuỗi `/Users/huytv/.local/bin/agent-desktop` để thực thi liền mạch (chỉ tách nhịp `snapshot` mới sau thao tác làm đổi màn hình/mở overlay khiến `@ref` cũ bị stale).
- **Ngoại lệ Screenshot:** Chỉ chụp màn hình (`desktop_screenshot` hoặc `screenshot`) khi `snapshot` không đọc được cây Accessibility bên trong (ví dụ app custom-rendered/Qt/Canvas), cần kiểm tra giao diện thị giác, hoặc tìm kiếm qua `snapshot`/`find` thất bại 2 lần.
- **Ngoại lệ chuyển sang `cua-driver`:** Với ứng dụng Qt/custom-rendered mà widget không phản hồi `AXPress` hoặc hay mở popup tách `window_id` (như **CapCut Desktop** ở màn hình Editor/Export), hoặc khi thao tác theo skill đã gắn `cua-driver` (như `capcut-auto-draft`), dùng thẳng **`cua-driver`** (`pid` + `window_id`, `invoke_menu`, `bring_to_front`) ngay từ đầu thay vì ép chạy `agent-desktop`.
- **Bảo mật:** Không chụp màn hình cửa sổ đang hiển thị API Key, Bot Token, mật khẩu hoặc secret; nếu bắt buộc phải chụp để lấy dữ liệu, xóa ngay file ảnh tạm sau khi xử lý xong (và ưu tiên `--stdin` khi truyền secret qua CLI).
