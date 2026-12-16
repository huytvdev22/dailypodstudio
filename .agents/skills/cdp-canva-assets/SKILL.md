---
name: cdp-canva-assets
description: Tự động hóa sản xuất bộ tài nguyên Canva cho Chinese Daily Podcast (CDP): tách nền ảnh local (Node.js + Apple Vision macOS), nhân bản trang mẫu Canva chuẩn 4/5 chữ Hán, điền text Hán/Pinyin/EN/HSK và ảnh vào bản mới trong folder CDP/cdp-episodes, duyệt preview, rồi xuất và tải về đủ 3 file thành phẩm (thum.jpg, background.jpg, cdp background.mp4 1080p giữ nguyên hiệu ứng gõ chữ & trượt khung 5s). Trigger khi người dùng yêu cầu làm thumbnail/background/video background Canva cho tập podcast CDP hoặc chuẩn bị nguyên liệu ảnh/video đầu vào trước khi ghép CapCut.
---

# CDP Canva Assets (`cdp-canva-assets`)

Skill tự động tạo **3 thành phẩm đầu ra** vào thư mục tập (`<episode-dir>`) để nối thẳng sang `capcut-auto-draft` Phase 2:
- `thum.jpg` (`1280×720`)
- `background.jpg` (`1920×1080`)
- `cdp background.mp4` (`1920×1080`, `5.0s` — bảo toàn animation gõ Pinyin + trượt khung phụ đề từ template)

Toàn bộ script xử lý chạy thuần bằng **Node.js + Apple Vision (JXA/Obj-C macOS built-in)** + **Canva MCP** (không cần Python hay `@canva/cli`).

---

## Hằng số kho mẫu & thư mục Canva mặc định

- **Kho mẫu `cdp-background`:** `DAG2Dvq9-dE` (CHỈ dùng để `copy-design`, KHÔNG bao giờ mở transaction sửa trực tiếp)
  - Mẫu **4 chữ Hán**: page `135` (`知足常乐`)
  - Mẫu **5 chữ Hán**: page `137` (`冬天别硬撑`)
- **Kho mẫu `cdp-thumbnail`:** `DAG2DunDaRE` (CHỈ dùng để `copy-design`, KHÔNG sửa trực tiếp)
  - Mẫu **4 chữ Hán**: page `145` (`知足常乐`)
  - Mẫu **5 chữ Hán**: page `147` (`冬天别硬撑`)
- **Thư mục Canva đích lưu các tập mới:** `CDP / cdp-episodes` → `folder_id`: `FAHdBT3cUeA`

---

## Quy trình chuẩn 6 bước (Luôn làm theo đúng thứ tự)

### Bước 1: Chuẩn bị nguyên liệu & tách nền local (`prepare-episode-assets.cjs`)

Đầu vào cần từ người dùng hoặc thư mục tập:
- `--episode-dir <dir>`: chứa `title_desc.json` (hoặc truyền `--title-json`, `--hanzi`, `--pinyin`, `--footer-en`, `--hsk`)
- `--thumb-img <path>`: ảnh gốc thumbnail 16:9
- `--bg-img <path>`: ảnh phong cảnh 16:9 cho `cdp-background`
- `--hosts-img <path>`: ảnh 2 host ngồi bàn nền trắng `#FFFFFF` cho `cdp-background`

Chạy script (nên đặt `--out-dir` tạm bên ngoài thư mục xuất cuối hoặc dùng `<episode-dir>/.canva-work`):
```bash
node .agents/skills/cdp-canva-assets/scripts/prepare-episode-assets.cjs \
  --episode-dir "<episode-dir>" \
  --thumb-img "<thumb-img>" \
  --bg-img "<bg-img>" \
  --hosts-img "<hosts-img>" \
  --skip-bg-remove
```

Script sẽ tự thực hiện:
1. Đọc `title_desc.json`, chọn trang mẫu (`135/145` cho ≤ 4 chữ Hán, `137/147` cho ≥ 5 chữ Hán), tách Pinyin từng âm tiết khớp với số chữ Hán, ngắt 2 dòng EN cân đối và chọn màu cọ HSK (`#DD4F33` đỏ cam cho HSK 1–3, `#00B65E` xanh lá cho HSK 3–4/3–5+).
2. Không tách nền local bằng Apple Vision (`--skip-bg-remove`) cho cả `hosts-img` lẫn `thumb-img`: giữ nguyên ảnh gốc (`thumbFg` dùng chung `thumbBase`) để người dùng tự bấm **Xóa nền / Xóa Magic** trực tiếp trên Canva trước khi export.
3. Xuất `episode-manifest.json` trong `outDir`.

> **Kiểm tra nhanh:** Nếu `pinyinMatchExact: false` hoặc `hanziCount > 5`, xác nhận lại `pinyinList` hoặc báo người dùng trước khi chỉnh trên Canva.

---

### Bước 2: Nhân bản trang mẫu & đưa vào folder `CDP / cdp-episodes`

Gọi 2 lần `canva_canva:copy-design` theo `manifest.template`:
- Copy `bgDesignId` (`DAG2Dvq9-dE`), `page_numbers: [template.bgPage]` → lưu `bgDraftId`.
- Copy `thumbDesignId` (`DAG2DunDaRE`), `page_numbers: [template.thumbPage]` → lưu `thumbDraftId`.

Sau đó gọi `canva_canva:move-item-to-folder` cho cả `bgDraftId` và `thumbDraftId` với `to_folder_id: "FAHdBT3cUeA"`.

---

### Bước 3: Upload 4 ảnh lên Canva

1. Gọi 4 lần `canva_canva:create-upload-url` để lấy 4 `uploadUrl` dùng một lần tương ứng với `images` trong `episode-manifest.json`:
   - `thumbBase` (`thumbImg`)
   - `thumbFg` (`thumb_fg_nobg.png`)
   - `bgBase` (`bgImg`)
   - `hostsFg` (`hosts_nobg.png`)
2. Ghi file `upload-jobs.json` tạm (trong `outDir`) gồm `{ thumbBase: { file, url }, thumbFg: { file, url }, bgBase: { file, url }, hostsFg: { file, url } }` rồi chạy:
```bash
node .agents/skills/cdp-canva-assets/scripts/upload-to-canva.cjs \
  --jobs-json "<outDir>/upload-jobs.json" \
  --out "<outDir>/uploaded-assets.json"
```
(Xóa file `upload-jobs.json` sau khi upload xong để không lưu URL tạm trên đĩa.)

---

### Bước 4: Đọc locator thực tế & dựng mảng operations (`edit-design`)

1. Gọi `canva_canva:read-design` cho cả `bgDraftId` và `thumbDraftId` với:
   - `open_transaction: true`
   - `filter: { fields: ["design_content", "thumbnails"], page_indices: [1], thumbnail_pages: [1] }`
2. Dùng `canva-ops-builder.cjs` tạo mảng `operations` động từ `design_content` vừa đọc (KHÔNG hardcode `locator_id`):
```bash
node .agents/skills/cdp-canva-assets/scripts/lib/canva-ops-builder.cjs \
  --kind background \
  --read-json "<bgReadOutputPath>" \
  --manifest "<outDir>/episode-manifest.json" \
  --assets "<outDir>/uploaded-assets.json" \
  --out "<outDir>/bg-ops.json"

node .agents/skills/cdp-canva-assets/scripts/lib/canva-ops-builder.cjs \
  --kind thumbnail \
  --read-json "<thumbReadOutputPath>" \
  --manifest "<outDir>/episode-manifest.json" \
  --assets "<outDir>/uploaded-assets.json" \
  --out "<outDir>/thumb-ops.json"
```
3. Gọi `canva_canva:edit-design` cho cả `bgDraftId` và `thumbDraftId` với `finalize: "keep_open"`, `page_index: 1`, `is_editable: true`, `is_responsive: false` và `operations` từ `bg-ops.json` / `thumb-ops.json`.

---

### Bước 5: Duyệt preview, commit bản nháp & dừng gửi link cho người dùng chỉnh tay (Bắt buộc)

1. Mở đọc 2 ảnh preview thumbnail trả về từ bước 4 bằng `read_file`.
2. Tự kiểm tra nhanh:
   - Trên background: 2 MC + bàn ngồi khít lên mép khung phụ đề trắng; nền không đè trắng; chữ Hán + từng âm Pinyin thẳng cột; chân trang trái đúng tiêu đề EN.
   - Trên thumbnail: dải gradient xanh ngọc bên trái hiện rõ phía sau chữ; 2 MC nổi phía trước; cọ HSK đúng màu và chữ HSK; dòng EN 1–2 không đè lên nhân vật.
3. Hiển thị 2 preview + danh sách thay đổi cho người dùng duyệt để `commit` 2 bản copy mới (trên Canva, thay đổi chỉ hiện khi mở link sau khi đã `finalize: "commit"`).
4. Ngay sau khi commit xong 2 bản thiết kế mới trong `CDP/cdp-episodes`, **DỪNG LẠI và gửi cả 2 link `edit_url` (`thumbDraftId` & `bgDraftId`)** cho người dùng tự mở Canva xử lý nốt phần thủ công:
   - Trên **Background**: bấm **Xóa nền + Xóa Magic (xóa logo Gemini)** cho ảnh 2 host.
   - Trên **Thumbnail**: bấm **Xóa Magic** xóa biểu tượng ngôi sao Gemini ở góc dưới phải (nếu cần) hoặc tinh chỉnh nhỏ vị trí chữ, rồi chờ người dùng nhắn xác nhận đã xong trước khi chạy Bước 6.

---

### Bước 6: Export & tải 3 file thành phẩm về thư mục tập (Chạy sau khi người dùng nhắn xong)

1. Khi người dùng báo đã chỉnh/xóa ngôi sao xong trên Canva (hoặc báo không cần chỉnh gì thêm, xuất luôn):
2. Gọi `canva_canva:export-design`:
   - **Mặc định (JPG):**
     - `thumbDraftId`: `format: { type: "jpg", quality: 90, pages: [1] }`
     - `bgDraftId`: `format: { type: "jpg", quality: 90, pages: [1] }`
   - **Nếu người dùng yêu cầu ảnh PNG chất lượng cao:**
     - `thumbDraftId`: `format: { type: "png", export_quality: "pro", lossless: true, pages: [1] }` → lưu thành `thum.png`
     - `bgDraftId`: `format: { type: "png", export_quality: "pro", lossless: true, pages: [1] }` → lưu thành `background.png` (truyền `background.png` sang `capcut-auto-draft` Pha 2)
   - **Video nền động (luôn xuất MP4 1080p):**
     - `bgDraftId`: `format: { type: "mp4", quality: "horizontal_1080p", export_quality: "pro", pages: [1] }`
3. Chạy `download-exports.cjs` tải cả 3 file về đúng `<episode-dir>` và tự động verify kích thước/thời lượng MP4:
```bash
node .agents/skills/cdp-canva-assets/scripts/download-exports.cjs \
  --out-dir "<episode-dir>" \
  --thum-url "<thumDownloadUrl>" \
  --bg-jpg-url "<bgJpgDownloadUrl>" \
  --bg-mp4-url "<bgMp4DownloadUrl>"
```

Sau bước này, `<episode-dir>` đã có đủ `thum.jpg`, `background.jpg` và `cdp background.mp4` sẵn sàng cho bước dựng CapCut (`capcut-auto-draft` Phase 2).

---

## Lưu ý & Xử lý tình huống đặc biệt

- **Số chữ Hán ít hơn số ô mẫu (ví dụ 4 chữ dùng template 4 hoặc 3 chữ dùng template 4):** `canva-ops-builder.cjs` tự động thêm `delete_element` cho các ô Pinyin thừa. Nếu có > 5 chữ Hán, cần tạo thêm 1 trang mẫu 6 chữ trong kho Canva trước hoặc báo người dùng.
- **Tách nền thumbnail phức tạp:** Apple Vision giữ mượt 2 nhân vật, micro và bình hoa; bàn/ấm trà có thể nằm ở lớp dưới (`baseRect`) và xuyên nhẹ qua dải sương xanh. Nếu một tập có đồ vật trước bàn cần tách sắc nét tuyệt đối, người dùng vẫn có thể mở link `edit_url` của bản nháp thumbnail và bấm 1 nút "Xóa nền" trên lớp foreground trước khi xuất.
- **Không chạm file gốc > 100 trang:** Canva API từ chối `open_transaction: true` trên design > 100 trang; luôn `copy-design` đúng 1 trang trước khi đọc/sửa.
