---
name: capcut-auto-draft
description: >-
  Automate CapCut Desktop workflows on macOS via cua-driver: launch CapCut, dismiss
  update/Pro popups, duplicate a template or open an existing project, rename it
  (full Unicode/Vietnamese/CJK), import an audio folder in order onto the timeline,
  trigger Text -> Auto captions -> Generate, lock Video/Audio tracks, and clear subtitles.
  Use this skill whenever the user asks to prepare a CapCut project from a template,
  open an existing CapCut project to lock tracks or clear subtitles, import audio chunks,
  or run CapCut auto captions automatically.
---

# CapCut Auto Draft (via `cua-driver`)

Đóng gói toàn bộ quy trình thao tác CapCut Desktop trên macOS thành **1 lệnh Node.js duy nhất** — chạy nhanh, không cần chụp ảnh hay gọi LLM ở từng bước trung gian (chỉ lưu ảnh debug khi gặp lỗi).

## Yêu cầu môi trường

- **Hệ điều hành:** Hiện chỉ hỗ trợ **macOS (`darwin`)**. Chưa hỗ trợ Windows (`win32`) — nếu chạy trên nền tảng khác macOS, script sẽ dừng và báo lỗi rõ ngay khi kiểm tra `process.platform`.
- **`cua-driver`:** Đã cài đặt trên `PATH` (macOS: `/Applications/CuaDriver.app`) và đã cấp quyền **Accessibility** + **Screen Recording**.
- **CapCut Desktop:** Đã cài đặt (`/Applications/CapCut.app`, bundle ID `com.lemon.lvoverseas`).
- **Node.js:** Đã cài đặt trong `PATH` (không dùng Python).

## Cấu trúc module

```text
.agents/skills/capcut-auto-draft/
├── SKILL.md
└── scripts/
    ├── capcut-auto-draft.cjs   # CLI entrypoint
    ├── cua-helpers.cjs         # Daemon, window, clipboard, decode PNG
    └── steps/
        ├── home.cjs            # Mở app, Home, Search, Duplicate, Rename, Open project
        ├── media.cjs           # Chuẩn hóa Editor, NSOpenPanel symlink, kéo vào Timeline
        ├── captions.cjs        # Text -> Auto captions -> Generate & Local captions (.srt) -> Timeline
        └── timeline.cjs        # Khóa track Video/Audio, xóa toàn bộ subtitle trên track Text
```

## Cách chạy nhanh

Chạy từ thư mục gốc của repo qua entrypoint [capcut-auto-draft.cjs](./scripts/capcut-auto-draft.cjs).

### 1. Chạy đầy đủ (Duplicate → Rename → Mở → Import audio → Kéo Timeline → Auto captions)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --template "cdp-template_new" \
  --name "cdp.12.6 Tiết Đại Tuyết (大雪)" \
  --audio-dir "/path/to/audio/chunk_004"
```

### 2. Mở dự án có sẵn, khóa 2 track Video & Audio, xóa subtitle cũ và nạp file `.srt` mới

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --open-project "cdp.12.6" \
  --lock-media-tracks \
  --clear-subtitles \
  --srt "/path/to/final.srt"
```

*(Hoặc chỉ nạp thêm file `.srt` vào dự án đang mở sẵn trong Editor:)*

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --use-current \
  --srt "/path/to/final.srt"
```

*(Có thể dùng `--use-current` thay cho `--open-project "..."` khi đang mở sẵn dự án trong màn hình Editor.)*

### 3. Chỉ tạo draft (không import audio, không chạy Auto captions)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --template "cdp-template_new" \
  --name "Tên dự án mới"
```

### 4. Bấm Generate nhưng không chờ chạy xong (đi tiếp việc khác ngay)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --template "cdp-template_new" \
  --name "Tên dự án mới" \
  --audio-dir "/path/to/audio/chunk_004" \
  --no-wait-captions
```

### 5. Kiểm tra đầu vào trước khi chạy (`--dry-run`)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --open-project "cdp.12.6" \
  --lock-media-tracks \
  --clear-subtitles \
  --dry-run
```

## Tham số hỗ trợ

| Tham số | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `--template <tên>` | `cdp-template_new` | Tên dự án mẫu trên màn hình Home của CapCut |
| `--name <tên>` | *(tùy chọn)* | Tạo dự án mới từ template và đổi sang tên này (hỗ trợ tiếng Việt có dấu, chữ Hán) |
| `--open-project <tên>` | *(tùy chọn)* | Mở dự án đã có trên màn hình Home (không dùng chung với `--name`) |
| `--use-current` | `false` | Thao tác trực tiếp trên dự án đang mở sẵn trong Editor (không quay về Home) |
| `--audio-dir <path>` | *(tùy chọn)* | Thư mục chứa file audio (`.wav`, `.mp3`, `.m4a`, `.aac`, `.flac`, `.ogg`, `.aiff`, `.opus`) |
| `--srt <path>` | *(tùy chọn)* | File phụ đề (`.srt`, `.lrc`, `.ass`) để import qua `Text → Local captions`, đưa Playhead về `00:00:00:00` rồi bấm nút `+` trên thẻ file theo tên để thêm lên Timeline (chạy sau `--clear-subtitles`) |
| `--track-presets <spec>` | *(tùy chọn)* | Khóa mọi track khác, chèn mẫu preset từ `Text → Yours → Presets`, Copy/Paste attributes và bấm `Paste` (`automationsetupBtn`) trên modal `Paste attributes` cho từng track Text (vd: `"1:cdp,2:pinyin-v1,3:en"`, với `1` là track dưới cùng ngay trên Video) |
| `--append-video <path>` | *(tùy chọn)* | Import từng file video/ảnh (`.mp4`, `.mov`, `.mkv`, `.webm`, `.jpg`, `.jpeg`, `.png`, `.webp`) giữ nguyên đường dẫn gốc và nối tiếp vào Main Video track (có thể lặp nhiều lần theo thứ tự) |
| `--extend-last-video` | `false` | Khóa Audio/Text tracks, mở rộng + Zoom to Fit (`quicklyAdjustZoomFit`) rồi kéo mép phải clip cuối trên Main Video track khớp sát mốc kết thúc dự án (`totalProgress`) |
| `--generate-captions` / `--no-generate-captions` | Bật khi có `--audio-dir` | Chạy `Text → Auto captions → Generate` |
| `--wait-captions` / `--no-wait-captions` | `true` | Chờ cửa sổ nổi `Generating captions...` (`~320×184`) tự đóng mới kết thúc |
| `--caption-timeout <giây>` | `300` | Thời gian chờ tối đa cho Auto captions |
| `--lock-media-tracks` | `false` | Khóa track Video (`automationcoverItem`) và toàn bộ các track Audio/Music (`MTLSAudioP:*`) |
| `--clear-subtitles` | `false` | Tự động bật `--lock-media-tracks`, sau đó chọn (`Cmd+A`) và xóa (`Backspace`) toàn bộ clip trên các track Text chưa khóa (bao gồm toàn bộ subtitle và text thường nếu có) |
| `--debug-dir <path>` | `/tmp/capcut-auto-draft-debug` | Thư mục lưu screenshot **chỉ khi có lỗi** |
| `--dry-run` | `false` | Kiểm tra daemon và tham số mà không thao tác GUI |

## Cơ chế tối ưu & các ràng buộc kỹ thuật đã xử lý sẵn

- **Không chụp ảnh giữa chừng:** Script chuẩn hóa kích thước cửa sổ bằng `set_window_frame` (Home `1104×736`, Editor `1440×816`), định vị hàng nút Projects dựa trên `verify_state` của `automationrecycleBinBtn`, định vị các track Video/Audio dựa trên `automationcoverItem` và `MTLSAudioP:*`.
- **Tự động khởi động daemon & dọn session:** Tự kiểm tra `cua-driver status` (mở `/Applications/CuaDriver.app` nếu chưa chạy) và luôn gọi `end_session` trong `finally` để không để lại con trỏ ảo trên màn hình.
- **Tự quay về Home nếu đang ở Editor:** Dùng native menu `invoke_menu(["CapCut", "Back to home page"])`.
- **Tránh lỗi `cua-driver 0.73.1` trên macOS:**
  - Luôn dùng `delivery_mode: "foreground"` kèm `bring_to_front` theo đúng `window_id` (tránh bug `SIGSEGV` khi click background trên `0.73.1`).
  - Không dùng `set_value` trên sheet `GoToWindow` của `NSOpenPanel` (gây crash daemon `0.73.1`); dùng symlink ASCII tạm `/tmp/cc_in` + `type_text` (`scope: "desktop"`) để miễn nhiễm bộ gõ Telex/Unicode/chặn `Cmd+V` của Qt trên `NSOpenPanel`, và dùng `pbcopy` với `LC_ALL=en_US.UTF-8` khi đổi tên dự án.
  - Click vùng xanh nửa dưới nút `Generate` `(410, 409)` để tránh badge `"... left this month"` che phía trên-phải nút.

## Kiểm tra khi gặp lỗi

- Nếu script thoát với mã lỗi khác `0`, đọc dòng `[ERROR]` và kiểm tra ảnh chụp tự động trong `/tmp/capcut-auto-draft-debug/` (chỉ được tạo khi xảy ra lỗi).
- Trong lúc script chạy, không di chuột hoặc chuyển cửa sổ sang app khác vì thao tác CapCut chạy ở chế độ `foreground`.

## Quy ước mở rộng & bảo trì

- **Giữ tương thích ngược CLI:** Mọi tính năng mới (ví dụ `--image-dir`, `--srt`) phải là flag tùy chọn, không làm gãy cú pháp lệnh cũ.
- **Tách module khi mở rộng:** Giữ nguyên 1 entrypoint `scripts/capcut-auto-draft.cjs`; các helper dùng chung đặt trong `cua-helpers.cjs`, từng bước xử lý đặt trong `steps/*.cjs`.
- **Tái sử dụng mẫu đã kiểm chứng:** Mọi thao tác chọn file/thư mục qua `NSOpenPanel` (import ảnh, `Text → Local captions` nạp `.srt`, ...) đều dùng symlink ASCII tạm + `type_text` (`scope: "desktop"`) và `pbcopy` UTF-8.
- **Hỗ trợ đa nền tảng:** Không viết mò nhánh `win32` từ macOS; chỉ bổ sung khi có máy Windows thật cài CapCut + `cua-driver` để đo UIA và tọa độ.
- **Cảnh báo giới hạn GUI:** Với thao tác căn chỉnh chính xác từng giây/frame trên timeline (như kéo độ dài từng ảnh khớp lời thoại), cần trao đổi phương án kỹ trước khi tự động hóa bằng kéo thả pixel.
- **Kiểm chứng sau khi sửa:** Luôn chạy `node --check`, `--dry-run` và cập nhật lại bảng tham số trong `SKILL.md` sau mỗi lần nâng cấp.

### Ví dụ nối video/ảnh nền & kéo dài hết tập
```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --use-current \
  --append-video "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/cdp background.mp4" \
  --append-video "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/background.jpg" \
  --extend-last-video
```
