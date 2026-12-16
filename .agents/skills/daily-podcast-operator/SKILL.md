---
name: daily-podcast-operator
description: >-
  Use this skill whenever the user asks to operate Daily Podcast Studio via MCP
  or produce/test a full podcast episode (creating projects, running script
  scenarios, adding audio expression tags, splitting chunks, and generating
  Playwright TTS voices via codex-chatgpt-web).
---

# Daily Podcast Operator (MCP + Playwright Gateway)

Runbook vận hành Daily Podcast Studio qua MCP server `daily-podcast-studio` và Gateway `codex-chatgpt-web`.

## 1. Khởi động & kiểm tra môi trường

1. Gọi `dps_get_system_status` và `dps_gateway_check_health`.
2. Nếu Gateway (`127.0.0.1:17841`) chưa chạy, khởi động từ repo `codex-chatgpt-web`:
   `env -u ELECTRON_RUN_AS_NODE npm run launcher:start` (**không** dùng profile dev).
3. Nếu Daily Podcast Studio chưa chạy, khởi động từ repo `1.dailypodcast-studio`:
   `env -u ELECTRON_RUN_AS_NODE npm run app`.
4. Xác nhận model sử dụng nhánh Playwright (`ai-studio-pw/...`):
   - Text: `ai-studio-pw/gemini-4-hydrogen`
   - TTS: `ai-studio-pw/gemini-2.5-pro-preview-tts`

## 1b. Kiểm tra hạn mức & cooldown profile Google AI Studio

Trước khi chạy sản xuất hàng loạt (hoặc khi TTS báo lỗi `Quota exceeded` / `INSUFFICIENT_QUOTA` / `BROWSER_AUTH_REQUIRED`), kiểm tra nhanh trạng thái từng profile qua script của `diagnostics-analyzer`:

```bash
node /Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/.agents/skills/diagnostics-analyzer/scripts/inspect-diagnostics.mjs --limits --provider ai-studio
```

Và nếu cần đối chiếu lịch sử tự động chuyển profile (`QUOTA_PROFILE_FAILOVER`):

```bash
node /Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/.agents/skills/diagnostics-analyzer/scripts/inspect-diagnostics.mjs --recent 20 --provider ai-studio --category quota
```

Lưu ý xử lý theo kết quả:
- **Reset theo ngày:** Google AI Studio reset daily limit của `gemini-2.5-pro-preview-tts` lúc **00:00 PST (~15:00 giờ VN)**; đây là hạn mức riêng theo model (các model text như `gemini-4-hydrogen` vẫn dùng bình thường).
- **Còn profile `ready`:** Hệ thống tự failover khi hết quota nếu `autoSwitchProfileOnQuotaLimit` (`quota=true`) bật, và tự failover khi văng phiên nếu `autoSwitchProfileOnAuthError` (`auth=true`) bật. Nếu `loadBalanceProfiles` (`LoadBal: enabled=true`) bật cho `ai-studio`, các chunk TTS độc lập tự chia tải qua các profile `ready` ít lượt nhất (giữ nguyên profile cho các phiên chat nối tiếp).
- **Có profile bị `signed_out` (`auth=false`):** Đối chiếu đúng tên profile bị `signed_out` trong output của `inspect-diagnostics.mjs` (tránh nhầm với profile `ACTIVE` đang `auth=true`) và nhắc người dùng `Sign in with Chrome` lại profile đó trên Codex Hub Launcher để mở khóa thêm slot dự phòng.
- **Toàn bộ profile đã `model_limited` (`cooldown:gemini-2.5-pro-preview-tts`):** Dừng chạy lặp TTS và báo rõ mốc giờ reset cho người dùng (hoặc chờ qua mốc reset / bổ sung profile Google mới).

## 2. Kiểm tra Speech Profile & Scenarios

1. Gọi `dps_speech_list_profiles` để kiểm tra profile đang active.
   - Quy ước giọng chuẩn tiếng Trung: `李明` dùng giọng nam (`Umbriel`), `王雨` dùng giọng nữ (`Callirrhoe`). Thứ tự card trên Google AI Studio sẽ được adapter tự đảo theo nhân vật mở đầu.
2. Gọi `dps_scenario_list` và `dps_workflow_list_definitions` để lấy ID kịch bản / mẫu Flow Library hiện hành.

## 3. Tạo Project & Thiết lập Workflow chuẩn

1. Gọi `dps_project_create`:
   - Đặt `activateInUI: false` khi chạy nền theo đúng nguyên tắc không giành UI.
   - Đặt `activateInUI: true` khi người dùng yêu cầu mở sẵn lên màn hình để xem trực tiếp.
2. Ưu tiên áp dụng mẫu chuẩn từ Flow Library (`dps_workflow_apply_library_flow` với mẫu `Podcast Biểu Cảm + 5 Chunks (2x)` nếu có), sau đó chỉ cập nhật `values` (`topic`, `words`, `hsk_level`) qua `dps_workflow_save_project_flow`:
   - **Bước 1a (`podcast.scenario`)**: kịch bản tạo hội thoại (`cdp content legacy`), `continueChatSession: true`.
   - **Bước 1b (`podcast.scenario`)**: kịch bản `thêm biểu cảm khi tạo voice`, nối `1a.script` → `1b.var:script`, `variableBindings: { script: { mode: "variable" } }`, bật `continueChatSession: true` để kế thừa `conversationKey` của project.
   - **Bước 2 (`podcast.script-split`)**: `chunkCount: 5`, `overlapLines: 0`.
   - **Vòng lặp (`flow.for-each`)**: `concurrency: 2` (chạy song song 2 tab Playwright), `continueOnError: false`.
   - **Bước 3 (`podcast.tts-chunk`)**: chọn `profileName` hợp lệ, `temperature: 1` → nối `done` tới `flow.display` (`format: "audio"`).

## 3b. Chạy hàng loạt từ Template & Google Calendar

1. **Lấy params từ Google Calendar (nếu có):**
   - Tìm `calendarId` bằng `gcalendar readonly calendars --json`.
   - Lấy danh sách sự kiện bằng `gcalendar readonly events --cal <calendarId> --start <RFC3339> --end <RFC3339> --max 100 --json`, trích xuất khối JSON sau `⚙️ Script JSON Params:` trong `description`.
2. **Clone từ project mẫu (`dps_project_clone`):**
   - Truyền `sourceProjectId` (ví dụ `cdp. template`) và `name` (theo quy ước `cdp.<MM>.<DD> <Tên ngắn>`).
   - **Bắt buộc** gọi `dps_workflow_list_project_flows` với `projectId` mới để lấy `flowId` mới được cấp sau khi clone (không dùng lại `flowId` của project khác).
3. **Khởi chạy & Human Review:**
   - Gọi `dps_workflow_start` với `projectId`, `flowId` mới, `inputVariables: { config: "<JSON string>" }`, `awaitCompletion: false`.
   - Kiểm tra bước tạo kịch bản sau `45s–90s`; khi `waitingTasks` có `flow.human-review`, gọi `dps_workflow_complete_user_task` (`decision: "approve"`, `instanceId`, `nodeId`) nếu được yêu cầu tự duyệt.
   - Giai đoạn TTS thường mất `4–7 phút`, nên đặt `schedule` kiểm tra mỗi `180s–360s`.

## 3c. Quy ước vận hành kênh Chinese Daily Podcast (CDP)

0. **Cấu trúc thư mục lưu tập chuẩn:**
   - Thư mục `test-tool` (`/Users/huytv/Downloads/cdp/test-tool`) **chỉ dùng cho template và dự án test** (`cdp. template`, `cdp. template-test`, `test*`), không lưu tập sản xuất thật.
   - Tập sản xuất thật lưu tại `/Users/huytv/Downloads/cdp/<YYYY>/tháng <MM>/<tên tập>` (dùng `tháng 01`..`tháng 12` để sắp xếp đúng thứ tự).
   - Luôn đối chiếu **Google Calendar** (`Podcast Schedule ...`) để xác định `<YYYY>`, đặc biệt với các tập tháng 12 giao thoa giữa hai năm (ví dụ `12.06`–`12.30` thuộc `2026`, `12.01`–`12.15` thuộc `2027`).
1. **Kiểm tra biến đầu vào trước khi chạy từng flow:** Luôn đọc lại `variables`/`values` của flow trước khi gọi `dps_workflow_start`. Nếu thiếu hoặc còn giá trị mẫu cũ từ template thì hỏi lại người dùng, không tự ý chạy:
   - `2.Tạo ảnh`: kiểm tra `config.topic` và template prompt bối cảnh/trang phục.
     - Đảm bảo `conversationKey` của các node `podcast.image-generate` dùng `taoanh-{{projectId}}` (không hardcode `"taoanh"`) để mỗi tập có hội thoại riêng và load-balance được giữa các profile.
   - `3.final srt`: cập nhật `draftName` trong `podcast.capcut-parser` khớp đúng tên draft CapCut hiện tại.
   - `6.Tiêu đề + blog`: xác nhận `ep_number`, `blog_url`, `hsk_level` với người dùng.
2. **14 ngôn ngữ cố định của CDP (`5.Dịch batch SRT`):**
   `Arabic, Burmese, Indonesian, Japanese, Khmer, Korean, Lao, Persian (Iran), Portuguese, Russian, Spanish, Thai, Turkish, Vietnamese`
3. **Retry nhánh song song (`2.Tạo ảnh`):** Khi `dps_workflow_retry_node` chạy lại một node ảnh lỗi (`podcast.image-generate`), các nhánh song song cùng cấp không tự chạy lại — cần gọi retry tiếp từng nhánh ảnh còn lại (hoặc retry từ `scen-prompts`) để đủ cả 3 ảnh.

## 3d. Di chuyển thư mục project an toàn (Index + SQLite)

Không di chuyển thư mục project chỉ bằng Finder/`mv` vì Daily Podcast Studio lưu đường dẫn tuyệt đối trong `projects-index.json` và SQLite `workflow-runtime.sqlite`. Khi cần đổi vị trí thư mục project:
1. **Tắt app** trước khi sửa dữ liệu runtime.
2. **Sao lưu** `projects-index.json` và `workflow-runtime/workflow-runtime.sqlite*` trong `~/Library/Application Support/daily-podcast-studio/`.
3. **Di chuyển thư mục** và cập nhật đồng bộ `projects-index.json` cùng các bảng SQLite (`workflow_instances`, `task_executions`, `artifacts`, `workflow_activity_states`, `workflow_queue`).
4. **Xử lý Unicode NFC/NFD trên macOS:** `fs.readdirSync` trên APFS trả về tên tiếng Việt dạng NFD, trong khi JSON/SQLite thường lưu NFC — khi thay thế chuỗi đường dẫn phải khớp cả 2 dạng NFC và NFD, sau đó chạy `PRAGMA wal_checkpoint(TRUNCATE)`.
5. **Kiểm chứng:** Mở lại app và gọi `dps_project_list` để xác nhận toàn bộ project có `available: true`.

## 3e. Đồng bộ flow mới nhất sang template & các tập chưa hậu kỳ

Thứ tự & tên 6 flow chuẩn của CDP: `1.script + voice` → `2.Tạo ảnh` → `3.final srt` → `4.pinyin + EN` → `5.Dịch batch SRT` → `6.Tiêu đề + blog`.

Khi cần lấy flow bước 2–6 đã tinh chỉnh từ một tập mới nhất để cập nhật lại `cdp. template` và các tập đã xong bước 1 nhưng chưa chạy hậu kỳ:
1. **Không ghi đè bước 1** (`1.script + voice`) và **bỏ qua** các tập đã chạy xong hậu kỳ (2–6).
2. **Làm sạch giá trị riêng của tập nguồn** trước khi nhân bản sang template/tập khác:
   - `2.Tạo ảnh`: xóa `config` riêng và bỏ ghi chú đặc thù theo sự kiện/mùa cụ thể trong node `flow.template`.
   - `3.final srt`: đặt trống `draftName` trong `podcast.capcut-parser`.
   - `5.Dịch batch SRT`: giữ nguyên danh sách 14 ngôn ngữ cố định ở `variables.languages`.
   - `6.Tiêu đề + blog`: đặt trống `ep_number`, `blog_url`, `hsk_level`.
3. **Đảm bảo app tắt hẳn trước khi ghi SQLite:** Xác minh đúng PID của Electron đã thoát hoàn toàn (`! ps -p <pid>`) — tránh `pkill -f` khớp hụt gây lỗi `DATABASE_WRITER_LOCKED` khi mở lại app — sao lưu DB, cập nhật và chạy `PRAGMA wal_checkpoint(TRUNCATE)`.

## 4. Khởi chạy, theo dõi & xử lý lỗi

1. Luôn gọi `dps_workflow_start` với `awaitCompletion: false` để tránh timeout RPC.
2. Dùng tool `schedule` kiểm tra tiến độ định kỳ (`60s`–`120s`/lần) qua `dps_workflow_get_state` và `dps_workflow_get_logs` (không dùng shell `sleep`).
3. Nếu một bước lỗi tạm thời (ví dụ `permission denied` hoặc mạng chập chờn):
   - Lỗi ở block thường: gọi `dps_workflow_retry_node` từ chính block lỗi để giữ nguyên dữ liệu upstream.
   - Lỗi ở chunk trong `ForEach`: gọi `dps_workflow_retry_iteration` với `itemIndex` (1 phần tử) hoặc `itemIndices` (mảng nhiều phần tử lỗi) để chạy lại độc lập các chunk lỗi.
   - Nếu TTS báo `Quota exceeded` / `INSUFFICIENT_QUOTA` hoặc `BROWSER_AUTH_REQUIRED`: chạy `inspect-diagnostics.mjs --limits --provider ai-studio` (mục 1b) trước khi retry để xác định xem còn profile dự phòng hay tất cả đã hết hạn mức ngày.
   - Nếu tạo ảnh lặp lại lỗi `Target page, context or browser has been closed` quá 2 lần: kiểm tra `inspect-diagnostics.mjs --limits --provider gemini` xem profile nào đang `ACTIVE`, dừng chạy tiếp và báo người dùng chuyển `Active` sang profile ổn định hoặc mở lại tab Gemini trên `codex-chatgpt-web` Launcher.

## 3f. Quy trình hậu kỳ CDP (`3.final srt` → `4.pinyin + EN` → `5.Dịch batch SRT` → `6.Tiêu đề + blog`)

1. **`3.final srt`:**
   - Kiểm tra `draft_info.json` của dự án CapCut đã có Auto captions (`textTracks` > 0) và cập nhật đúng `draftName` trong block `CapCut Parser` trước khi chạy.
   - Bỏ `Human Review` cuối khi `Validate SRT` lỗi — chỉ giữ `Display` và gửi thông báo Telegram nếu cần can thiệp.
2. **`4.pinyin + EN` & `5.Dịch batch SRT`:**
   - Kiểm tra `final.srt` đã tồn tại; xác nhận `Write File` của từng nhánh trỏ đúng output (`pinyin.srt` / `en.srt`).
   - Sau khi mỗi flow hoàn tất, gửi thông báo Telegram qua `dps_notification_send`.
3. **`6.Tiêu đề + blog`:**
   - Luôn xác minh số tập (`ep_number` / `input_2`) từ tập liền trước, cập nhật đúng `hsk_level` và `blog_url` (`https://chinesedailypodcast.blogspot.com/YYYY/MM/podcast-<ep>.html`) trước khi khởi chạy, không dùng mặc định cũ của template.
4. **Điều kiện sang Canva (`cdp-canva-assets`):**
   - Chỉ chạy bước Canva sau khi tập đã có đủ **3 ảnh** (`2.Tạo ảnh`) và **`Tiêu đề_blog_json title.txt`** chứa block `==thumbnail==` + cấp độ HSK (`6.Tiêu đề + blog`, vốn chạy sau khi người dùng cắt xong audio cho bước `3.final srt`).

## 4b. Tự động chuyển đổi model giữa `gemini` và `ai-studio`

- Với các block `podcast.scenario` **độc lập conversation** (`continueChatSession: false`), nếu gặp lỗi `MODEL_PICKER_ERROR` (vd. `gemini/4-hydrogen`), `Composer trống` khi chạy song song, hoặc `GATEWAY_UNAVAILABLE`, **được phép tự động chuyển đổi model qua lại giữa `gemini` (vd. `gemini/auto`) và `ai-studio` (vd. `ai-studio/gemini-4-hydrogen`)** rồi retry/chạy lại mà không cần dừng hỏi lại.

## 5. Nghiệm thu kết quả

1. Xác nhận `instance.status === "completed"` và đếm đủ file `.wav` + thời lượng từng chunk trên đĩa.
2. Khi chạy xong luồng có mở UI, có thể gọi `dps_ui_capture_screenshot` để tự kiểm chứng trực quan trước khi báo cáo.

## 6. Thông báo qua Telegram (`dps_notification_send`)

Khi người dùng không ngồi trước máy tính hoặc chạy lô dài hơi:
1. Gọi trực tiếp MCP tool `dps_notification_send` với `channels: ["telegram"]` (không tự gọi Telegram Bot API bên ngoài), truyền đủ `title`, `message`, `level` (`info` | `success` | `warning` | `error`), `projectId` (nếu có) và `dedupeKey` (ví dụ `<instanceId>:<event>`) để tránh gửi lặp.
2. **Các mốc nên gửi thông báo:**
   - **Cần can thiệp (`error` / `warning`):** Văng phiên đăng nhập (`signed_out` / `GATEWAY_HTTP_ERROR`), toàn bộ profile hết quota ngày, hoặc lỗi chặn không tự retry được (ghi rõ tên profile lỗi / mốc giờ reset).
   - **Hoàn thành (`success`):** Xong 1 tập (đủ 100% chunks) hoặc hoàn tất cả lô / mốc tạm dừng theo yêu cầu.
