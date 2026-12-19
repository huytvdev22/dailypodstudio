---
name: cdp-canva-assets
description: Tự động hóa sản xuất bộ tài nguyên Canva cho Chinese Daily Podcast (CDP): gom 2 trang mẫu chuẩn 4/5 chữ Hán (Trang 1 Thumbnail + Trang 2 Background) vào 1 bản thiết kế Canva duy nhất trong folder CDP/cdp-episodes, điền text Hán/Pinyin/EN/HSK và ảnh, duyệt preview, gửi 1 link edit_url duy nhất để chỉnh tay rồi xuất và tải về đủ 3 file thành phẩm (thum.jpg/png, background.jpg/png, cdp background.mp4 1080p giữ nguyên hiệu ứng gõ chữ & trượt khung 5s). Trigger khi người dùng yêu cầu làm thumbnail/background/video background Canva cho tập podcast CDP hoặc chuẩn bị nguyên liệu ảnh/video đầu vào trước khi ghép CapCut.
---

# CDP Canva Assets (`cdp-canva-assets`)

Skill tự động tạo **1 bản thiết kế Canva duy nhất gồm 2 trang** cho mỗi tập trong folder `CDP / cdp-episodes` (dễ quản lý, dễ tìm, chỉ cần mở 1 link để chỉnh sửa), và từ đó xuất ra **3 thành phẩm đầu ra** vào thư mục tập (`<episode-dir>`) để nối thẳng sang `capcut-auto-draft` Phase 2:
- **Trang 1 (`page 1`) — Thumbnail:** mặc định xuất `thum.png` chất lượng cao (`lossless: true`, `export_quality: "pro"`, `1280×720`; tùy chọn `thum.jpg` nếu cần) — đồng thời làm ảnh bìa hiển thị của thiết kế trong folder Canva.
- **Trang 2 (`page 2`) — Background:** mặc định xuất `background.png` chất lượng cao (`lossless: true`, `export_quality: "pro"`, `1920×1080`; tùy chọn `background.jpg` nếu cần) **và** `cdp background.mp4` (`1920×1080`, `5.0s` — bảo toàn animation gõ Pinyin + trượt khung phụ đề từ template).

Toàn bộ script xử lý chạy thuần bằng **Node.js + Apple Vision (JXA/Obj-C macOS built-in)** + **Canva MCP** + **Canva CLI chính thức (`@canva/cli` — `canva api`)** cho Bước 6 khi host như Codex Desktop không expose tool export (không cần Python).

---

## Hằng số kho mẫu & thư mục Canva mặc định

- **Kho mẫu `cdp-thumbnail`:** `DAG2DunDaRE` (`1280×720`, CHỈ dùng làm nguồn cho `merge-designs`/`copy-design`, KHÔNG bao giờ mở transaction sửa trực tiếp)
  - Mẫu **4 chữ Hán**: page `145` (`知足常乐`)
  - Mẫu **5 chữ Hán**: page `147` (`冬天别硬撑`)
- **Kho mẫu `cdp-background`:** `DAG2Dvq9-dE` (`1920×1080`, CHỈ dùng làm nguồn cho `merge-designs`/`copy-design`, KHÔNG sửa trực tiếp)
  - Mẫu **4 chữ Hán**: page `135` (`知足常乐`)
  - Mẫu **5 chữ Hán**: page `137` (`冬天别硬撑`)
- **Thư mục Canva đích lưu các tập mới:** `CDP / cdp-episodes` → `folder_id`: `FAHdBT3cUeA`

---

## Tương thích đa host (Codex Desktop ↔ Antigravity)

- **Prefix tool theo host:** Trên Codex Desktop là `mcp__canva.*` (`snake_case`, vd `merge_designs`, `edit_design`), còn trên Antigravity là `canva_canva:*` (`kebab-case`, vd `merge-designs`, `edit-design`). Luôn khớp theo hậu tố tên tool thực tế trong phiên.
- **Lưu ý `tool_search` trên Codex Desktop:** Không truyền prefix `canva_canva:` hay `mcp__`, tách riêng query ngắn theo từ khóa tiếng Anh (`"merge combine pages designs move folder organize"`, `"create upload url read design edit design"`).
- **Bước 6 (export):** `mcp__canva` trên Codex Desktop không expose `get_export_formats` / `export_design` (giới hạn phía server Canva theo host) → dùng thẳng **`scripts/export-via-canva-cli.cjs`** (bọc `@canva/cli` `canva api` chính thức).

---

## Quy trình chuẩn 6 bước (Luôn làm theo đúng thứ tự)

### Bước 1: Chuẩn bị nguyên liệu & manifest (`prepare-episode-assets.cjs`)

Đầu vào cần từ người dùng hoặc thư mục tập:
- `--episode-dir <dir>`: chứa `title_desc.json` hoặc `Tiêu đề_blog_json title.txt` (hoặc truyền `--title-json`, `--hanzi`, `--pinyin`, `--footer-en`, `--hsk`)
- `--thumb-img <path>`: ảnh gốc thumbnail 16:9
- `--bg-img <path>`: ảnh phong cảnh 16:9 cho `cdp-background`
- `--hosts-img <path>`: ảnh 2 host ngồi bàn nền trắng `#FFFFFF` cho `cdp-background`

Chạy script (dùng `--out-dir` tạm `<episode-dir>/.canva-work`):
```bash
node .agents/skills/cdp-canva-assets/scripts/prepare-episode-assets.cjs \
  --episode-dir "<episode-dir>" \
  --thumb-img "<thumb-img>" \
  --bg-img "<bg-img>" \
  --hosts-img "<hosts-img>" \
  --skip-bg-remove
```

Script sẽ tự thực hiện:
1. Đọc `title_desc.json` (fallback sang block `==thumbnail==` trong `Tiêu đề_blog_json title.txt`), chọn trang mẫu (`145/135` cho ≤ 4 chữ Hán, `147/137` cho ≥ 5 chữ Hán), tách Pinyin từng âm tiết khớp với số chữ Hán, ngắt 2 dòng EN cân đối và chọn màu cọ HSK (`#DD4F33` đỏ cam cho HSK 1–3, `#00B65E` xanh lá cho HSK 3–4/3–5+).
2. Không tách nền local bằng Apple Vision (`--skip-bg-remove`) cho cả `hosts-img` lẫn `thumb-img`: giữ nguyên ảnh gốc (`thumbFg` trỏ chung sang `thumbBase`) để người dùng tự bấm **Xóa nền / Xóa Magic** trực tiếp trên Canva trước khi export.
3. Xuất `episode-manifest.json` trong `outDir`, trong đó quy định tên thiết kế chung `titles.episode` (`<episodeName>`) và sơ đồ trang `pages: { thumbnail: 1, background: 2 }`.

> **Kiểm tra nhanh:** Nếu `pinyinMatchExact: false` hoặc `hanziCount > 5`, xác nhận lại `pinyinList` hoặc báo người dùng trước khi chỉnh trên Canva.

---

### Bước 2: Gộp 2 trang mẫu thành 1 bản thiết kế duy nhất & đưa vào folder `CDP / cdp-episodes`

1. Nếu chưa nạp đủ tool Canva, gọi `tool_search` bằng **từ khóa tiếng Anh không prefix** (ví dụ: `"merge combine pages designs move folder organize"`, `"create upload url read design edit design"`).
2. Gọi **1 lần** `mcp__canva.merge_designs` với `type: "create_new_design"`, `title: manifest.titles.episode` (tên tập, ví dụ `cdp.12.16 Văn hóa bàn rượu mùa tiệc tất niên`) và `operations` theo đúng thứ tự:
   ```json
   [
     {
       "type": "insert_pages",
       "source": {
         "type": "design",
         "design_id": "DAG2DunDaRE",
         "page_numbers": ["<template.thumbPage>"]
       }
     },
     {
       "type": "insert_pages",
       "source": {
         "type": "design",
         "design_id": "DAG2Dvq9-dE",
         "page_numbers": ["<template.bgPage>"]
       }
     }
   ]
   ```
   → Lưu `episodeDraftId` trả về (**Trang 1 = Thumbnail**, **Trang 2 = Background**).
   > **Lưu ý quy tắc `merge-designs`:** Nếu người dùng chưa yêu cầu rõ việc tạo bản thiết kế mới ngay từ prompt ban đầu, xác nhận ngắn gọn thao tác trước khi gọi `merge-designs`.
3. Gọi **1 lần** `mcp__canva.move_item_to_folder` cho `episodeDraftId` với `to_folder_id: "FAHdBT3cUeA"`.

---

### Bước 3: Upload ảnh lên Canva

1. Gọi `mcp__canva.create_upload_url` để lấy `uploadUrl` dùng một lần tương ứng với `images` trong `episode-manifest.json`:
   - **Mặc định (`--skip-bg-remove`):** chỉ cần upload **3 ảnh** (`thumbBase`, `bgBase`, `hostsFg`); `canva-ops-builder.cjs` sẽ tự dùng chung `thumbBase.mediaId` cho cả lớp nền và lớp foreground của Trang 1 Thumbnail.
   - **Nếu có tách nền local (không truyền `--skip-bg-remove`):** upload đủ **4 ảnh** (`thumbBase`, `thumbFg`, `bgBase`, `hostsFg`).
2. Ghi file `upload-jobs.json` tạm (trong `outDir`) gồm `{ thumbBase: { file, url }, bgBase: { file, url }, hostsFg: { file, url } }` (thêm `thumbFg` nếu tách nền local) rồi chạy:
```bash
node .agents/skills/cdp-canva-assets/scripts/upload-to-canva.cjs \
  --jobs-json "<outDir>/upload-jobs.json" \
  --out "<outDir>/uploaded-assets.json"
```
(Xóa file `upload-jobs.json` sau khi upload xong để không lưu URL tạm trên đĩa.)

---

### Bước 4: Đọc locator thực tế cả 2 trang & chỉnh sửa trong 1 transaction (`edit-design`)

1. Gọi **1 lần** `mcp__canva.read_design` cho `episodeDraftId` với:
   - `open_transaction: true`
   - `filter: { fields: ["design_metadata", "page_metadata", "design_content", "thumbnails"], page_indices: [1, 2], thumbnail_pages: [1, 2] }`
2. Dùng `canva-ops-builder.cjs --kind combined` tạo mảng `operations` động cho **cả 2 trang** từ `design_content` vừa đọc (KHÔNG hardcode `locator_id`; script tự chuẩn hóa tọa độ theo kích thước thực tế từng trang):
```bash
node .agents/skills/cdp-canva-assets/scripts/lib/canva-ops-builder.cjs \
  --kind combined \
  --read-json "<episodeReadOutputPath>" \
  --manifest "<outDir>/episode-manifest.json" \
  --assets "<outDir>/uploaded-assets.json" \
  --out "<outDir>/episode-ops.json"
```
3. Gọi `mcp__canva.edit_design` **2 lần liên tiếp trên cùng `transaction_id`** (đều để `finalize: "keep_open"`):
   - **Lần 1 (Trang 1 — Thumbnail):** `page_index: 1`, `is_editable: thumbnail.is_editable`, `is_responsive: false`, `operations: episodeOps.thumbnail.operations`.
   - **Lần 2 (Trang 2 — Background):** `page_index: 2`, `is_editable: background.is_editable`, `is_responsive: false`, `operations: episodeOps.background.operations`.

---

### Bước 5: Duyệt preview 2 trang, commit bản thiết kế & dừng gửi 1 link cho người dùng chỉnh tay (Bắt buộc)

1. Mở đọc cả 2 ảnh preview thumbnail (Trang 1 Thumbnail & Trang 2 Background) trả về từ bước 4 bằng `read_file` (nếu cần lấy lại preview sau cả 2 lần edit, gọi `mcp__canva.read_design` kèm `transaction_id` và `filter: { fields: ["thumbnails"], thumbnail_pages: [1, 2] }`).
2. Tự kiểm tra nhanh:
   - **Trang 1 (Thumbnail):** dải gradient xanh ngọc bên trái hiện rõ phía sau chữ; 2 MC nổi phía trước; cọ HSK đúng màu và chữ HSK; dòng EN 1–2 không đè lên nhân vật; chữ Hán + từng âm Pinyin thẳng cột.
   - **Trang 2 (Background):** 2 MC + bàn ngồi khít lên mép khung phụ đề trắng; nền không đè trắng; chữ Hán + từng âm Pinyin thẳng cột; chân trang trái đúng tiêu đề EN.
3. Hiển thị 2 preview + danh sách thay đổi cho người dùng duyệt để `commit` (trên Canva, thay đổi chỉ hiện khi mở link sau khi đã `finalize: "commit"`).
4. Sau khi người dùng duyệt, gọi **1 lần** `mcp__canva.edit_design` với `transaction_id` và `finalize: "commit"` (không truyền `operations`).
5. Ngay sau khi commit xong bản thiết kế trong `CDP / cdp-episodes`, **DỪNG LẠI và gửi duy nhất 1 link `edit_url` (`episodeDraftId`)** cho người dùng mở 1 tab Canva xử lý nốt phần thủ công trên cả 2 trang:
   - **Trang 1 (Thumbnail):** bấm **Xóa nền** (lớp foreground nếu cần — có thể thử `mcp__canva.remove_background` nếu ảnh đã upload thành `MEDIA`) và **Xóa Magic** xóa biểu tượng ngôi sao Gemini ở góc dưới phải, hoặc tinh chỉnh nhỏ vị trí chữ.
   - **Trang 2 (Background):** bấm **Xóa nền + Xóa Magic (xóa logo Gemini)** cho ảnh 2 host.
   Chờ người dùng nhắn xác nhận đã xong trước khi chạy Bước 6.

---

### Bước 6: Export & tải 3 file thành phẩm từ 1 bản thiết kế duy nhất (Chạy sau khi người dùng nhắn xong)

1. Kiểm tra host hiện tại có tool export hay không (`mcp__canva.get_export_formats` / `mcp__canva.export_design` trên Codex, hoặc `canva_canva:get-export-formats` / `canva_canva:export-design` trên Antigravity; nếu chưa nạp trên Codex, thử tối đa **1 lần** `tool_search` với `"export design formats png jpg mp4"`).

#### Cách A — Tự động bằng Canva CLI chính thức (bắt buộc trên Codex Desktop / host thiếu export tool)
Chạy script bọc `@canva/cli` (`canva api`): script tự kiểm tra định dạng khả dụng, tạo 3 export job tuần tự, poll tới khi xong, rồi gọi `download-exports.cjs` để tải & verify kích thước (`1280×720`, `1920×1080`) + thời lượng MP4 (`> 0s`):
```bash
node .agents/skills/cdp-canva-assets/scripts/export-via-canva-cli.cjs \
  --design-id "<episodeDraftId>" \
  --out-dir "<episode-dir>" \
  --format png
```
*(Mặc định script dùng `--format png` với `lossless: true` và `export_quality: "pro"`; chỉ đổi `--format jpg` khi người dùng yêu cầu rõ. Nếu gặp lỗi `NO_TOKEN` hoặc `MISSING_SCOPE`, nhắc người dùng chạy `canva login` 1 lần trên terminal rồi chạy lại lệnh trên. Chỉ fallback sang hướng dẫn tải tay từ `edit_url` khi `canva login` chưa thực hiện được hoặc Canva API từ chối định dạng.)*

#### Cách B — Export trực tiếp qua Canva MCP (mặc định trên Antigravity)
1. Kiểm tra nhanh định dạng bằng `get-export-formats` / `get_export_formats` trên `episodeDraftId`.
2. Gọi `export-design` / `export_design` trên cùng `episodeDraftId`:
   - **Mặc định (PNG chất lượng cao):**
     - `thum.png` (Trang 1): `format: { type: "png", export_quality: "pro", lossless: true, width: 1280, height: 720, pages: [1] }`
     - `background.png` (Trang 2): `format: { type: "png", export_quality: "pro", lossless: true, width: 1920, height: 1080, pages: [2] }` (truyền `background.png` sang `capcut-auto-draft` Pha 2)
   - **Chỉ khi người dùng yêu cầu JPG:**
     - `thum.jpg` (Trang 1): `format: { type: "jpg", quality: 90, width: 1280, height: 720, pages: [1] }`
     - `background.jpg` (Trang 2): `format: { type: "jpg", quality: 90, width: 1920, height: 1080, pages: [2] }`
   - **Video nền động (luôn xuất MP4 1080p từ Trang 2):**
     - `cdp background.mp4` (Trang 2): `format: { type: "mp4", quality: "horizontal_1080p", export_quality: "pro", pages: [2] }`
3. Chạy `download-exports.cjs` tải cả 3 file về đúng `<episode-dir>` và tự động verify kích thước (`1280×720`, `1920×1080`) + thời lượng MP4 (`> 0s`):
```bash
node .agents/skills/cdp-canva-assets/scripts/download-exports.cjs \
  --out-dir "<episode-dir>" \
  --thum-url "<thumDownloadUrl>" \
  --bg-img-url "<bgImgDownloadUrl>" \
  --bg-mp4-url "<bgMp4DownloadUrl>" \
  --format png
```
(Mặc định script lưu `thum.png` và `background.png`; chỉ truyền `--format jpg` khi người dùng yêu cầu JPG.)

Sau bước này, `<episode-dir>` đã có đủ `thum.png` (hoặc `.jpg`), `background.png` (hoặc `.jpg`) và `cdp background.mp4` sẵn sàng cho bước dựng CapCut (`capcut-auto-draft` Phase 2).

---

## Lưu ý & Xử lý tình huống đặc biệt

- **Hai trang khác kích thước gốc (`1280×720` và `1920×1080`):** `canva-ops-builder.cjs` tự đọc kích thước thực tế từng trang để chuẩn hóa tọa độ tìm element, và Bước 6 truyền tường minh `width`/`height` khi export ảnh để đảm bảo đầu ra luôn đúng `1280×720` cho thumbnail và `1920×1080` cho background dù Canva giữ kích thước riêng từng trang hay scale theo trang đầu.
- **Kiểm chứng animation MP4 5s sau khi gộp:** Sau khi xuất `cdp background.mp4` từ Trang 2, `download-exports.cjs` tự kiểm tra `width === 1920`, `height === 1080` và `durationSec > 0`. Nếu ở một lần chạy thực tế Canva không bảo toàn hiệu ứng động 5s trên Trang 2 của bản merge (ví dụ `mp4` không khả dụng cho `pages: [2]` hoặc video mất animation), báo ngay cho người dùng và có thể fallback copy riêng trang `bgPage` bằng `copy-design` để xuất MP4 chuẩn 5s.
- **Số chữ Hán ít hơn số ô mẫu (ví dụ 3 chữ dùng template 4):** `canva-ops-builder.cjs` tự động thêm `delete_element` cho các ô Pinyin thừa. Nếu có > 5 chữ Hán, cần tạo thêm 1 trang mẫu 6 chữ trong kho Canva trước hoặc báo người dùng.
- **Tương thích ngược CLI `canva-ops-builder.cjs`:** Ngoài `--kind combined`, script vẫn hỗ trợ `--kind thumbnail --page-index <n>` và `--kind background --page-index <n>` nếu cần chỉnh lẻ từng trang hoặc tách design riêng.
- **Không chạm file gốc > 100 trang:** Canva API từ chối `open_transaction: true` trên design > 100 trang; luôn `merge-designs` (hoặc `copy-design`) đúng 1 trang/nguồn trước khi đọc/sửa.
