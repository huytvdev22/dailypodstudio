---
name: capcut-auto-draft
description: >-
  Automate CapCut Desktop workflows on macOS with a Hybrid architecture: fast local
  JSON/media-metadata engine (< 0.5s for project cloning, audio sequencing, multi-SRT
  import with static template preset cloning, background video/image appending, and
  timeline extension) plus cua-driver GUI automation (app launch, popup dismissal,
  Auto captions, and live Editor edits via --use-current). Use this skill whenever
  the user asks to prepare a CapCut project from a template, assemble a post-edited
  draft with subtitles and background media, or automate CapCut UI actions.
---

# CapCut Auto Draft (Hybrid: Node.js JSON Engine + `cua-driver`)

Đóng gói toàn bộ quy trình dựng & hậu kỳ CapCut Desktop trên macOS thành **1 lệnh Node.js duy nhất** theo mô hình **2 Pha (Hybrid)**:
- **JSON Engine (`draft-json.cjs`, `< 0.5s`):** Đóng CapCut an toàn → sao lưu metadata → clone template, nối audio (đo thời lượng bằng `afinfo`), xóa subtitle thô, nạp cùng lúc nhiều file `.srt` (tính `range` UTF-16 chuẩn + áp thẳng 3 style blueprint từ template `cdp-template_new`), nối `cdp background.mp4` + `background.jpg` (đo kích thước/duration bằng `mdls`/`sips`, clone nội bộ vào `materials/{audio,video}/` bằng APFS Copy-on-Write để tương thích macOS App Sandbox, không bị lỗi `File not accessible` / `Link media`) và kéo dài chuẩn tới microsecond cuối cùng của tập, đồng bộ 6 bản mirror `Timelines/` + `root_meta_info.json`.
- **GUI Engine (`cua-driver`):** Dùng khi cần mở CapCut kiểm tra/Export (`--open`), chạy AI `Text → Auto captions → Generate` (`--generate-captions`), hoặc thao tác trực tiếp trên dự án đang mở (`--use-current`).

## Yêu cầu môi trường

- **Hệ điều hành:** Chỉ hỗ trợ **macOS (`darwin`)**. Dùng `afinfo`, `mdls`, `sips` tích hợp sẵn trên macOS (không cần cài thêm `capcut-cli` hay `ffmpeg`).
- **CapCut Desktop:** `/Applications/CapCut.app` (`com.lemon.lvoverseas`), `draft_info.json` không mã hóa, có template mẫu (mặc định `cdp-template_new` chứa 3 text track mẫu làm preset blueprint).
- **`cua-driver`:** Chỉ bắt buộc khi chạy các thao tác GUI (`--use-current`, `--engine gui`, `--open`, `--generate-captions`). Nhánh `--engine json` thuần không cần `CuaDriver.app`.
- **Node.js:** Đã cài trong `PATH` (không dùng Python).

## Cấu trúc module

```text
.agents/skills/capcut-auto-draft/
├── SKILL.md
└── scripts/
    ├── capcut-auto-draft.cjs   # CLI entrypoint (Hybrid: JSON + GUI)
    ├── cua-helpers.cjs         # Daemon, window, clipboard, decode PNG
    └── steps/
        ├── draft-json.cjs      # Node.js JSON Engine (Pha 1 & Pha 2 + auto-quit/backup)
        ├── home.cjs            # Mở app, Home, Search, Duplicate, Rename, Open project (GUI)
        ├── media.cjs           # NSOpenPanel symlink, kéo vào Timeline, nối nền (GUI)
        ├── captions.cjs        # Auto captions, Local captions (.srt), Paste attributes (GUI)
        └── timeline.cjs        # Nhận diện track header bằng pixel, khóa/mở & xóa subtitle (GUI)
```

## Quy trình sản xuất chuẩn 2 Pha (khuyến nghị)

### Pha 1 — Khởi tạo tập mới & nạp audio để bạn tự cắt gối chuyển tiếp (`< 0.5s`)
Clone `cdp-template_new` (gỡ sẵn 3 text mẫu cho trống timeline), nối `audio1..5.wav` ngay sau `intro.mp4`, tùy chọn mở CapCut ngay (`--open`) để bạn nghe cắt 4 điểm nối và chạy Auto captions:

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --engine json --overwrite \
  --name "cdp.12.6_v2" \
  --audio-dir "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/audio/chunks/chunk_004" \
  --open
```

### Pha 2 — Hậu kỳ hoàn thiện trên CHÍNH dự án đã cắt audio (`< 0.5s`)
Sau khi bạn đã cắt audio và có 3 file `.srt` + 2 file nền từ Canva, chạy 1 lệnh duy nhất để **giữ nguyên 100% track Audio đã cắt**, xóa subtitle thô cũ, nạp cả 3 file `.srt` áp thẳng style `cdp`, `pinyin-v1`, `en` từ `cdp-template_new`, nối `cdp background.mp4` + `background.jpg` sau `intro.mp4` và kéo dài khớp tuyệt đối cuối tập:

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --engine json \
  --project "cdp.12.6_v2" \
  --clear-subtitles \
  --srt "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/final.srt" \
  --srt "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/pinyin.srt" \
  --srt "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/en_1.srt" \
  --append-video "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/cdp background.mp4" \
  --append-video "/Users/huytv/Downloads/cdp/cdp.12.6 Tiết Đại Tuyết (大雪)/background.jpg" \
  --extend-last-video \
  --open
```

*(Hoặc gộp 1 lệnh nếu không cần bước cắt audio ở giữa: truyền `--name "..." --audio-dir ... --srt ... --append-video ... --extend-last-video`.)*

### Kiểm tra trước khi tạo mới (Pre-check)

Trước khi chạy Pha 1 cho một tập mới, kiểm tra nhanh `~/Movies/CapCut/User Data/Projects/com.lveditor.draft/` xem đã có bản draft hoàn chỉnh (đủ audio cắt, 3 track `.srt`, `cdp background.mp4`, `background.png`) hay chưa để tránh tạo trùng hoặc ghi đè bản đã hậu kỳ.

### Pha 3 — Export `1080P · 24fps` & quay về Home (`cua-driver`)

Khi dự án đã sẵn sàng trong Editor (`cua-driver` bắt buộc, không dùng `agent-desktop` vì dropdown/nút Qt trên hộp thoại Export không ăn `AXPress`):

- **Tham số đầu vào:** `output_dir` (mặc định thư mục gốc tập DPS, vd `/Users/huytv/Downloads/cdp/2026/tháng 12/<tên_tập>`), `output_name` (mặc định tên dự án/tập hiện tại), `fps` (mặc định `24fps`), `backup` (mặc định tắt — `automationbackupCheckBox = 0`).
- **Các bước thực hiện:**
  1. Mở hộp thoại Export (`ExportDialog`, tiêu đề `Export-<tên_dự_án>`) qua `invoke_menu` (`path: ["File", "Export"]` trên `window_id` cửa sổ Editor).
  2. **Đặt đúng thư mục xuất của tập DPS:** Kiểm tra giá trị `ExportFileNameInput`; bấm nút `ExportFileNameInputBtn` để mở `NSOpenPanel` (`open-panel` / `Open and Save Panel Service (CapCut)`). Dùng `Cmd+Shift+G` (`GoToWindow`) → `set_value` trên `PathTextField` tới `output_dir` → `Return` → `AXPress` nút `OKButton` (`Open`), hoặc chọn sidebar (`outline sidebar`, vd `cdp`) → thư mục tập trong `AXList` nếu cần duyệt tay. Không để mặc định theo thư mục của tập cũ CapCut còn nhớ, và tránh click pixel trong cột `NSOpenPanel`.
  3. **Chỉnh `1080P · 24fps` & kiểm tra checkbox:** Dùng `bring_to_front(pid, export_window_id)` rồi bấm dropdown `Frame rate`; lấy `window_id` popup mới mở qua `list_windows` (chứa các mức `24fps`, `25fps`, `29.97fps`, `30fps`, `50fps`, `59.94fps`, `60fps`, `120fps`) và click `fps` (mặc định `24fps`) trực tiếp trên popup đó. Đảm bảo `automationbackupCheckBox` có `Value: 0` (trừ khi người dùng yêu cầu backup).
  4. **Export & quay về Home:** Xác nhận lại `ExportFileNameInput` trỏ đúng `output_dir`/`output_name`, bấm nút `ExportOkBtn`, theo dõi tiến trình hoàn tất (hoặc khi chuyển sang màn hình Export Complete), bấm `Escape` đóng sheet rồi gọi `invoke_menu(path: ["CapCut", "Back to home page"])` trên cửa sổ Editor.
  5. **Kiểm chứng:** Xác nhận file video xuất ra đã nằm đúng trong `output_dir` và có kích thước > 0.

### Chế độ GUI (`cua-driver`) cho dự án đang mở sẵn trong Editor (`--use-current`)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --use-current \
  --lock-media-tracks \
  --clear-subtitles \
  --srt "/path/to/final.srt" \
  --track-presets "1:cdp,2:pinyin-v1,3:en" \
  --append-video "/path/to/cdp background.mp4" \
  --append-video "/path/to/background.jpg" \
  --extend-last-video
```

### Kiểm tra đầu vào trước khi chạy (`--dry-run`)

```bash
node .agents/skills/capcut-auto-draft/scripts/capcut-auto-draft.cjs \
  --engine json \
  --project "cdp.12.6_v2" \
  --clear-subtitles \
  --srt "/path/to/final.srt" \
  --dry-run
```

## Tham số hỗ trợ

| Tham số | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `--engine <auto\|json\|gui>` | `auto` | Chọn engine thực thi (`json`: thao tác trực tiếp file draft `< 0.5s`; `gui`: `cua-driver`; `auto`: ưu tiên `json` cho `--name`/`--project`, `gui` cho `--use-current`) |
| `--template <tên>` | `cdp-template_new` | Tên dự án mẫu trên CapCut để clone và rút 3 style subtitle blueprint (`1:cdp, 2:pinyin-v1, 3:en`) |
| `--name <tên>` | *(tùy chọn)* | Tạo dự án mới từ template và đổi sang tên này (hỗ trợ tiếng Việt có dấu, chữ Hán) |
| `--project <tên>` | *(tùy chọn)* | Tên dự án sẵn có để cập nhật bằng JSON engine (không dùng chung với `--name`) |
| `--open-project <tên>` | *(tùy chọn)* | Mở dự án sẵn có (nếu có kèm `--srt` / `--append-video` / `--extend-last-video` ở mode `auto`, tự dùng JSON trước rồi mở UI) |
| `--use-current` | `false` | Ép dùng GUI `cua-driver` thao tác trực tiếp trên cửa sổ Editor đang mở sẵn |
| `--overwrite` | `false` | Cho phép ghi đè nếu dự án `--name` đã tồn tại khi chạy JSON engine |
| `--open` | `false` | Sau khi JSON engine ghi xong, tự mở CapCut Desktop và vào thẳng dự án |
| `--no-auto-quit` | `false` | Tắt tính năng tự thoát CapCut an toàn trước khi ghi JSON (sẽ báo lỗi nếu CapCut đang chạy) |
| `--audio-dir <path>` | *(tùy chọn)* | Thư mục chứa file audio (`.wav`, `.mp3`, `.m4a`, `.aac`, `.flac`, `.ogg`, `.aiff`, `.opus`) nối nối tiếp sau `intro.mp4` |
| `--outro-audio <path>` | *(tùy chọn)* | File nhạc kết nối thêm vào cuối track Audio (vd: `nhac kết .WAV`) |
| `--srt <path>` | *(tùy chọn)* | File phụ đề (`.srt`, `.lrc`, `.ass`); có thể lặp `--srt` nhiều lần theo thứ tự track #1 → #N. Ở JSON engine tự clone style tĩnh từ template |
| `--append-video <path>` | *(tùy chọn)* | Import từng file video/ảnh (`.mp4`, `.mov`, `.mkv`, `.webm`, `.jpg`, `.jpeg`, `.png`, `.webp`) clone nội bộ vào `materials/video/` (APFS Copy-on-Write) để tránh macOS App Sandbox chặn đọc và nối tiếp vào Main Video track |
| `--extend-last-video` | `false` | Kéo dài clip cuối trên Main Video track khớp chính xác điểm kết thúc cuối tập (Audio/SRT) |
| `--track-presets <spec>` | *(tùy chọn)* | *(GUI mode)* Áp preset trong `Text → Yours → Presets` qua Copy/Paste attributes + `Paste` (`automationsetupBtn`) cho từng track (vd: `"1:cdp,2:pinyin-v1,3:en"`) |
| `--generate-captions` / `--no-generate-captions` | Bật ở GUI khi có `--audio-dir` | Chạy `Text → Auto captions → Generate` trên UI CapCut |
| `--wait-captions` / `--no-wait-captions` | `true` | Chờ cửa sổ nổi `Generating captions...` tự đóng mới kết thúc |
| `--caption-timeout <giây>` | `300` | Thời gian chờ tối đa cho Auto captions |
| `--lock-media-tracks` | `false` | *(GUI mode)* Khóa track Video và các track Audio/Music |
| `--clear-subtitles` | `false` | Xóa toàn bộ các track Text/subtitle cũ trước khi nạp `.srt` mới |
| `--drafts-root <path>` | `~/Movies/CapCut/User Data/Projects/com.lveditor.draft` | Thư mục gốc chứa toàn bộ draft CapCut |
| `--debug-dir <path>` | `/tmp/capcut-auto-draft-debug` | Thư mục lưu screenshot khi xảy ra lỗi GUI |
| `--dry-run` | `false` | Kiểm tra tham số và đường dẫn đầu vào, không ghi file hay thao tác GUI |

## Ràng buộc kỹ thuật & An toàn dữ liệu

- **Tắt CapCut trước khi ghi JSON:** Nhánh `json` luôn kiểm tra `pgrep -x CapCut`, tự đóng nhẹ bằng `osascript quit` (tuyệt đối không `kill -9`) và backup bản cũ (`draft_info.json`, `root_meta_info.json`) vào `/tmp/capcut-auto-draft-backups/` trước khi ghi.
- **Đồng bộ 6 bản mirror & UTF-16:** CapCut macOS `164.0.0` đọc đồng thời `draft_info.json` ở root và `Timelines/<timelineId>/draft_info.json`; `styles[0].range` của text bắt buộc tính theo độ dài UTF-16 (`text.length`), không phải byte UTF-8.
- **Giới hạn của JSON Preset Cloning:** Clone trực tiếp từ `cdp-template_new` hoạt động hoàn hảo với style tĩnh (font, size, màu, viền, khoảng cách dòng/chữ, vị trí `clip.transform`, `scale`, `render_index`). Nếu sau này đổi sang preset có hiệu ứng động / Pro Effect đám mây, chuyển về nhánh GUI `--use-current --track-presets`.
- **Ràng buộc `cua-driver 0.73.1` (khi chạy GUI):** Luôn dùng `delivery_mode: "foreground"` kèm `bring_to_front`, dùng symlink `/tmp/cc_in` + `type_text` (`scope: "desktop"`) cho `NSOpenPanel`, và đọc header track bằng pixel (`detectTracksByHeaderPixels`) thay vì tin hoàn toàn AX timeout.
