---
name: cdp-clipchamp-final
description: >-
  Automate post-production of Chinese Daily Podcast (CDP) episodes in Clipchamp on Brave Browser
  using cua-driver: replace old media in the 'cdp' template project, add new CapCut-exported
  .mp4 and .WAV at 00:00, mute the video track, boost audio volume to 200%, align the Audio
  visualizer to the exact video end time, export 1080p, and save as final.mp4 in the episode folder.
  Trigger when the user asks to finalize/export a CDP video on Clipchamp after CapCut export.
---

# CDP Clipchamp Final (`cua-driver` + Brave Browser)

Tự động hóa bước hậu kỳ cuối trên **Clipchamp (`https://app.clipchamp.com/consumer/home`)** trong **Brave Browser** bằng **`cua-driver`** để gắn `Audio visualizer`, tăng âm lượng `200%` và xuất **`final.mp4`** (`1080p`) vào đúng thư mục tập Daily Podcast Studio.

> **Lưu ý công cụ:** Phải dùng `cua-driver` trực tiếp trên **Brave Browser** (nơi đã đăng nhập sẵn tài khoản Clipchamp và có dự án mẫu `cdp`). Không dùng `browser` subagent vì webview tách biệt không có session/dự án của người dùng.

---

## Đầu vào cần chuẩn bị

1. **Thư mục gốc của tập** (ví dụ `/Users/huytv/Downloads/cdp/2026/tháng 12/cdp.12.16 ...`).
2. **2 file mới nhất vừa export từ CapCut Desktop** (thường nằm trong thư mục con `[CDP] .../` bên trong thư mục tập):
   - File video: `*.mp4` (`1080P · 24fps`)
   - File audio: `*.WAV` (nếu có nhiều bản `.WAV` trong thư mục, kiểm tra timestamp `ls -lht` để chọn đúng bản mới nhất khớp giờ export `.mp4`).

---

## Quy trình thực hiện

### 1. Gắn `cua-driver` vào Brave & mở dự án mẫu `cdp`
- Tìm cửa sổ Brave qua `list_windows` (`Brave Browser`), khởi tạo `start_session` riêng (vd `session: "clipchamp"`).
- Nếu chưa mở sẵn tab `cdp` (`app.clipchamp.com/consumer/editor...`), điều hướng tới `https://app.clipchamp.com/consumer/home`, cuộn xuống mục `Video của bạn` và mở dự án **`cdp`**.

### 2. Xóa video & audio cũ trong dự án `cdp`
- Trong `Thanh bên nội dung`, tìm từng item cũ (`.WAV` và `.mp4`) → `AXPress` nút `Xóa <tên file>` → `AXPress` nút **`Có, loại bỏ`** trong hộp thoại xác nhận.
- Thao tác này xóa sạch clip cũ trên dòng thời gian nhưng **giữ nguyên** thanh `Audio visualizer` ở tầng trên cùng.

### 3. Nhập video & audio mới của tập
- `AXPress` nút **`Nhập phương tiện`**.
- Trên `NSOpenPanel` (`Open`), dùng **`Cmd+Shift+G`** (`GoToWindow`) → `set_value` trên `PathTextField` lần lượt từng đường dẫn tuyệt đối của `.mp4` và `.WAV` mới → `Return` → `AXPress` nút `OKButton` (`Open`).
- Đợi cả 2 file nạp xong trong `Thanh bên nội dung` (hiển thị đủ thời lượng, hết trạng thái `0%`).

### 4. Thêm vào dòng thời gian tại `00:00` & Mute video
- `AXPress` nút `Thêm <tên>.mp4 vào dòng thời gian` → xác nhận thông báo `tại 0 vài giây`.
- `AXPress` nút `Tắt tiếng âm thanh <tên>.mp4` trên track video (chuyển sang `Bật tiếng âm thanh ...`).
- **Bắt buộc đưa playhead về `00:00`:** Sau khi thêm `.mp4`, Clipchamp tự nhảy playhead ra cuối video. Click nút **`|<` (Về đầu)** trên thanh Player trước khi bấm `Thêm <tên>.WAV vào dòng thời gian`, rồi xác nhận thông báo `tại 0 vài giây`.

### 5. Chỉnh âm lượng track âm thanh lên `200%`
- Chọn track âm thanh (nếu chưa mở tab thuộc tính, `AXPress` `AXRadioButton "Âm thanh"` ở cột phải).
- `AXSlider` trong React không ăn `set_value` trực tiếp → dùng **`drag` (background)** kéo thanh trượt `Âm lượng` từ giữa (`100%`) sang hết mép phải (`200%`).
- Xác nhận cây AX hiện `AXStaticText = "200%"`.

### 6. Cắt khớp `Audio visualizer` trùng cuối video
- `AXPress` nút **`Khớp dòng thời gian ⌘+0`** để hiển thị toàn bộ timeline.
- Click chọn thanh `Audio visualizer`, kéo mép phải về gần cuối video.
- Nếu bị lố hoặc hụt so với cuối video: đảm bảo playhead đang đứng tại đúng cuối video, click chọn `Audio visualizer`, nhấn phím **`s`** để tách tại playhead, sau đó nhấn **`delete`** (`delivery_mode: "foreground"`) để xóa đoạn thừa phía sau.
- Kiểm tra lại ảnh chụp màn hình để chắc chắn cả 3 track (`Audio visualizer`, Video, Audio) kết thúc thẳng hàng tại cùng một mốc thời gian.

### 7. Xuất `1080p` & lưu thành `final.mp4`
- `AXPress` nút **`Xuất`** ở góc trên phải → chọn `1080p Chất lượng cao` → `AXPress` nút **`Xuất`**.
- Theo dõi tiến trình render (`schedule` theo thời gian còn lại hiển thị trên màn hình) cho đến khi Brave mở hộp thoại **`Save`** (`app.clipchamp.com wants to save`).
- Trên sheet `Save`:
  1. `set_value` trên `saveAsNameTextField` (`Save As:`) thành **`final.mp4`**.
  2. Nhấn **`Cmd+Shift+G`** (`GoToWindow`) → `set_value` trên `PathTextField` thành **thư mục gốc của tập** → `Return`.
  3. Kiểm tra lại `Save As: = "final.mp4"` và `Where: = "<tên thư mục tập>"`, rồi `AXPress` nút `OKButton` (`Save`).
- Xác minh file trên ổ đĩa bằng `ls -lh` và `mdls` (`1920 × 1080`), sau đó gọi `end_session`.
