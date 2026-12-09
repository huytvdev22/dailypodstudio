# Knowledge Base: Daily Podcast Studio & Quy trình Sản xuất Kênh Chinese Daily Podcast (每天中文)

> **Mục đích tài liệu:** Tài liệu tham chiếu chuẩn để import vào **Gemini Notebook (NotebookLM)**, giúp AI đóng vai trò **Trợ lý Chiến lược Nội dung YouTube & Biên tập Kịch bản** cho kênh **Chinese Daily Podcast | 每天中文 (CDP)**.
> Tài liệu phản ánh chính xác cấu trúc ứng dụng **Daily Podcast Studio (v1.10.13)**, bộ **6 Working Flows** đang chạy trong project mẫu `cdp. template`, cùng quy trình hậu kỳ **Canva** và **CapCut**.

---

## Phần 1: Tổng quan Ứng dụng Daily Podcast Studio & Kênh Chinese Daily Podcast

### 1.1. Ứng dụng Daily Podcast Studio (`v1.10.13`)
**Daily Podcast Studio** là ứng dụng Desktop (Electron trên macOS & Windows, giao diện React 19 + TypeScript) tự động hóa toàn bộ quy trình sản xuất podcast học ngoại ngữ từ khâu tạo kịch bản, sinh giọng đọc AI 2 nhân vật, xử lý phụ đề đa ngôn ngữ, tạo ảnh minh họa cho đến đóng gói metadata YouTube & Blog.

- **Kiến trúc thực thi:**
  - **JSON Graph Workflow Engine:** Điều phối luồng làm việc dưới dạng đồ thị kéo-thả gồm **25 loại node** (Logic/Điều khiển, Đọc-Ghi File, Human-in-the-loop Review, AI Scenario, TTS, Image Generation, Xử lý phụ đề CapCut/SRT).
  - **Local AI Gateway (`codex-chatgpt-web`):** Giao tiếp thuần HTTP cục bộ (`http://127.0.0.1:17841`) qua `/v2/responses`, `/v1/images/*` và `/v1beta/models/:model:streamGenerateContent`.
  - **Cấu hình Model mặc định hiện tại:**
    - **Text / Scenario:** `ai-studio/gemini-4-hydrogen` hoặc `gemini/4-hydrogen` (reasoning: `high`)
    - **Tạo & Sửa Ảnh:** `gemini/4-hydrogen` (tỉ lệ `16:9`)
    - **Sinh Giọng Đọc TTS 2 Host:** `ai-studio/gemini-2.5-pro-preview-tts` (`temperature: 1`)
  - **Quản lý theo Project (Tập Podcast):** Mỗi tập podcast là một Project riêng có thư mục làm việc độc lập (lưu `script.txt`, `audio/`, `images/`, `subtitles/`, `final.srt`, `title_desc.json`, `Blogger_HTML.txt`...) và bộ Working Flows nhân bản từ project mẫu **`cdp. template`**.
  - **Durable Execution & MCP Control Plane:** Mọi tiến trình chạy lưu bền vững trong SQLite, hỗ trợ tạm dừng chờ người dùng duyệt (`Human Review`), chạy song song nhiều luồng (`ForEach`), và cho phép AI Agent bên ngoài điều khiển qua giao thức MCP.

### 1.2. Hồ sơ Kênh YouTube: Chinese Daily Podcast | 每天中文 (CDP)
- **Tên kênh:** `Chinese Daily Podcast | 每天中文` (`每天中文` — Měitiān Zhōngwén).
- **Đối tượng khán giả mục tiêu:** Người học tiếng Trung toàn cầu (lấy tiếng Anh làm ngôn ngữ cầu nối chính, đồng thời bản địa hóa phụ đề & tiêu đề/mô tả YouTube sang **14 ngôn ngữ** khác).
- **Trình độ cốt lõi:** Tập trung mạnh vào **HSK 1–3** (Beginner–Elementary) và **HSK 3–4** (Intermediate).
- **Nhịp độ phát sóng:** ~2 tập/tuần (mã dự án đặt theo ngày dự kiến phát hành `cdp.MM.DD`, ví dụ `cdp.01.06`, `cdp.01.10`, `cdp.01.13`).
- **Hệ sinh thái xuất bản:**
  - **YouTube:** Video podcast 16:9 dài ~12–18 phút kèm phụ đề 3 tầng trên màn hình (Tiếng Trung giản thể, Pinyin, Tiếng Anh) + hệ thống 14+ track phụ đề CC đa ngôn ngữ + bản địa hóa Tiêu đề/Mô tả YouTube đa ngôn ngữ.
  - **Blog học tập đồng hành:** `chinesedailypodcast.blogspot.com` (nhúng YouTube player có timestamp click tua nhanh, tóm tắt song ngữ Trung–Anh, transcript đầy đủ, bảng phân tích 4–10 từ vựng/ngữ pháp, bài tập trắc nghiệm đọc hiểu).
  - **Kênh ủng hộ:** BuyMeACoffee (`buymeacoffee.com/chinesedailypodcast`) & YouTube Channel Memberships.

### 1.3. Sơ đồ Pipeline Sản xuất Tổng thể (8 Chặng)

```text
[Flow 1: CDP.1.tạo script + voice] ──► Kịch bản sạch (script.txt) + 10 file audio chunks (5 đoạn x 2 bản)
         │
         ▼
[Hậu kỳ CapCut Pha 1] ──► Chủ kênh ghép/cắt 4 điểm nối audio + chạy Auto Captions thô
         │
         ▼
[Flow 2: 2.final srt] ──► Đối khớp CapCut SRT với script.txt + Kiểm tra lỗi đảo giọng ──► final.srt
         │
         ├──► [Flow 3: 3.pinyin + EN] ──► pinyin.srt + en.srt
         │
         ├──► [Flow 4: 4.Dịch SRT] ──► subtitles/final/<14 ngôn ngữ>.srt
         │
         ├──► [Flow 5: 5.Tạo ảnh] ──► 3 ảnh gốc 16:9 (Thumbnail, Cutout 2 host, Backdrop thủy mặc)
         │         │
         │         ▼
         │    [Canva Skill: cdp-canva-assets] ──► thum.jpg + background.jpg + cdp background.mp4 (5s)
         │
         └──► [Flow 6: 6.Tiêu đề + blog] ──► Tiêu đề_blog_json title.txt + Blogger_HTML.txt + title_desc.json
                   │
                   ▼
              [Hậu kỳ CapCut Pha 2] ──► Nạp 3 track SRT (cdp, pinyin-v1, en) + video/ảnh nền ──► cdp.mp4
```

---

## Phần 2: Bản sắc Kênh, Hồ sơ 2 Host & Bộ Luật Viết Kịch Bản (`prompt v2`)

Đây là bộ quy chuẩn cốt lõi đang chạy thực tế trong Scenario **`prompt v2`** và Speech Profile **`pw-e2e-chinese`**. Mọi ý tưởng video và đánh giá kịch bản của Gemini Notebook **bắt buộc** phải bám sát hệ quy chiếu này.

### 2.1. Hồ sơ 2 Host Cố định (Speech Profile: `pw-e2e-chinese`)

| Thuộc tính | Host 1: **李明 (Lǐ Míng)** | Host 2: **王雨 (Wáng Yǔ)** |
|---|---|---|
| **Giới tính & Độ tuổi** | Nam, đầu 30 tuổi | Nữ, giữa 20 tuổi |
| **Giọng đọc TTS (Gemini)** | `Umbriel` | `Callirrhoe` |
| **Tính cách & Vai trò** | Điềm tĩnh, thực tế, tư duy có cấu trúc; thích phân tích chiều sâu văn hóa, tâm lý, logic đời sống | Thân thiện, giàu biểu cảm, tò mò, tinh tế; nhạy bén với xu hướng hiện đại, ẩm thực và cảm xúc đời thường |
| **Bối cảnh chung** | 100% người Trung Quốc bản xứ sống tại Bắc Kinh, cùng đồng dẫn podcast **《每天中文》**. Tuyệt đối **không** mô tả họ là đồng nghiệp tại một công ty văn phòng không liên quan. |
| **Phong cách & Tốc độ đọc** | Ấm áp, gần gũi như hai người bạn tri kỷ trò chuyện bên bếp lửa; tốc độ chậm rãi, rõ ràng (~**160–180 chữ Hán/phút**, chuẩn phổ thông `普通话`), ngắt nghỉ tự nhiên quanh thành ngữ/điển tích để người học HSK 1–4 kịp tiếp thu. |

### 2.2. Các Luật Bất Biến Khi Xây Dựng & Chấm Kịch Bản

1. **Luật Người Bản Xứ (Critical Native Speaker Rule):**
   - Cả 李明 và 王雨 đều là **100% người bản xứ**.
   - **Cấm tuyệt đối:** Không bao giờ đóng vai người đang học tiếng Trung, không tỏ ra lúng túng với tiếng Trung, và không giảng bài theo kiểu giáo viên trên lớp.
   - Khi nói về khó khăn học ngôn ngữ, họ chia sẻ góc nhìn quan sát từ người học ngoại ngữ hoặc liên hệ ngắn gọn tới trải nghiệm bản thân học tiếng Anh.

2. **Luật Chống Mâu Thuẫn Nhân Vật (Anti-Contradiction Storytelling Rule):**
   - Vì mỗi tập được sinh độc lập, phải bảo vệ tính nhất quán lâu dài cho nhân vật:
     - **Chia sẻ cá nhân an toàn:** Chỉ dùng thói quen phổ quát hằng ngày (lướt điện thoại trước khi ngủ, bận rộn, uống trà/cà phê, đi dạo công viên, nhớ nhà dịp lễ). **Không bịa dữ kiện tiểu sử cố định** (ngành học đại học cụ thể, công việc công ty cũ, quê quán cố định, hoặc sở thích/ghét cực đoan vĩnh viễn như *"tôi không bao giờ ăn cay"*, *"tôi không biết nấu ăn"*).
     - **Câu chuyện kịch tính → Kể qua ngôi thứ 3 đa dạng:** Khi cần ví dụ cụ thể (thất bại khởi nghiệp, áp lực hôn nhân, mâu thuẫn công sở, chọn nhầm ngành...), hãy kể qua góc nhìn thứ 3 (hàng xóm, em họ, một bài đăng viral, cảnh phim, hoặc giả định *"thử tưởng tượng một người..."*). **Tránh lặp đi lặp lại** mẫu câu `我有个朋友` hoặc `前几天在网上看到` ở mọi tập.
     - **Tương phản năng động (Dynamic Contrast):** Hai host phải có góc nhìn hoặc cách tiếp cận khác nhau (ví dụ: lý trí vs. cảm tính, thận trọng vs. ngẫu hứng) mà không phá vỡ tính cách gốc. Phải có ít nhất **1–2 lần phản biện nhẹ, hoài nghi vui hoặc hỏi vặn lại** thay vì chỉ gật gù đồng ý (`对呀`, `没错`, `说得对`).

3. **Kiểm soát Đầu vào Dễ hiểu & Nhịp Điệu Nói (Comprehensible Input & Spoken Rhythm):**
   - Giữ **85–90%** từ vựng và ngữ pháp nằm trong cấp độ HSK mục tiêu.
   - Khi xuất hiện từ vựng văn hóa, thành ngữ (`成语`) hoặc từ cấp cao hơn: một host tự nhiên giải thích nghĩa bằng ngữ cảnh, phản ứng hoặc ví dụ ngắn — **tránh lối giải thích cứng nhắc kiểu từ điển** (`X的意思就是...` hoặc `X就是...` cho các từ thông thường).
   - Xen kẽ câu phản ứng ngắn và lượt thoại trung bình; tránh độc thoại dài như sách giáo khoa. Dùng từ nối khẩu ngữ tự nhiên (`嗯`, `确实`, `其实吧`, `话虽这么说`, `等等`, `不过`, `有意思`).
   - **CẤM TUYỆT ĐỐI CHỮ CƯỜI VIẾT TAY:** Không viết `哈哈`, `哈哈哈`, `呵呵`, `嘻嘻` trong lời thoại vì công cụ TTS đọc các chữ này rất giả và máy móc. Phải thể hiện sự vui vẻ/hài hước qua ngữ điệu câu chữ tự nhiên.

4. **Cấu trúc Liền mạch 3 Phần (Không xuất tiêu đề phần ra văn bản):**
   - **Intro (~10%) — Ấm áp, Gọn, Khớp Chủ đề:**
     - Mở bằng câu chào ngắn chuẩn:
       - Dòng 1: `李明: 大家好，欢迎收听新一期的《每天中文》，我是李明。`
       - Dòng 2: `王雨: 大家好，我是王雨。`
       - Dòng 3: **Bắt buộc là `李明`** (tuyệt đối không để một người nói 2 dòng liên tiếp).
     - **Các câu CẤM trong Intro:** (1) Không giải thích podcast này là gì hay khoe *"chúng tôi nói chậm"*; (2) Không dùng mở bài mòn sáo `"你今天看起来很开心/很累"`; (3) Không dùng mô-típ *"trên đường tới phòng thu / đi ngang qua quán..."* (`来录音室的路上` / `路过...`), **không nhắc chữ `录音室` trong Intro**.
     - Vào chủ đề mượt mà trong **3–4 lượt thoại** (thay đổi luân phiên người nêu chủ đề, không phải lúc nào cũng để 王雨 nói `"今天我们就来聊一聊..."`).
     - **Cơ chế chọn Hook mở bài:**
       - Nếu có `listener_comment` thật → ưu tiên mở ngay ở dòng 3 bằng cách cảm ơn và trích dẫn/tóm ý bình luận đó.
       - Nếu `listener_comment` trống → **TUYỆT ĐỐI KHÔNG bịa comment thính giả**, mà chọn đúng **1 trong 5 kiểu mở bài** tùy bản chất chủ đề:
         1. *Văn hóa / Lễ hội / Hiện tượng xã hội* → **Myth or Fun Fact** (sự thật bất ngờ hoặc hiểu lầm phổ biến của người nước ngoài).
         2. *Học ngôn ngữ / Thói quen / Tâm lý* → **Quick Question** (câu hỏi vui *"bạn đã bao giờ..."* hoặc *"bạn chọn A hay B..."*).
         3. *Thành ngữ / Tiếng lóng / Khái niệm Trung Hoa* → **Chinese Phrase** (nêu ngay một cụm từ hoặc thành ngữ thú vị gắn với chủ đề).
         4. *Đời sống / Ẩm thực / Xu hướng theo mùa* → **Everyday Moment** (khoảnh khắc đời thường tại nhà vào buổi tối/cuối tuần — lướt điện thoại, xem thời tiết, nấu ăn ở nhà).
         5. *Bedtime Story / Chữa lành / Triết lý* → **Cozy Reflective** (lời hỏi thăm nhẹ nhàng, chậm rãi giúp người nghe thư giãn trước khi vào chuyện).
   - **Main Body (~80%):**
     - Triển khai **2–4 góc tiếp cận chủ đề** nối tiếp tự nhiên (tuyệt đối không nói *"Phần thứ nhất"*, *"Phần thứ hai"*).
     - Có ít nhất **1 phép ẩn dụ (metaphor) mới mẻ** gắn với chủ đề (**tránh sáo mòn** như *"sạc pin điện thoại"* hay *"tre Mao Trúc mọc rễ 4 năm"*).
     - Có ít nhất **1 điểm đồng cảm (empathy point)** chạm đúng khó khăn thực tế của người học ở cấp HSK mục tiêu hoặc người nghe hiện đại, đi kèm mẹo áp dụng thiết thực (tránh câu chuyển sượng như `说到这里，我突然想到很多正在学中文的外国朋友`).
     - Giải mã tự nhiên chiều sâu văn hóa (`cultural insights`) đúng lúc.
   - **Outro (~10%):**
     - **Organic Recap:** Tóm tắt nhẹ nhàng 2–3 ý chính hoặc 3–4 từ/cụm từ đắt giá của tập bằng tiếng Trung đơn giản.
     - **Blogspot Traffic CTA:** Nhắc người nghe có thể xem đầy đủ kịch bản và ghi chú học tập ở link trong phần mô tả, hoặc tìm kiếm `"每天中文"` trên Google để vào blog (**KHÔNG đọc raw URL thành tiếng**).
     - **Comment CTA & Sign-off:** Đặt 1 câu hỏi mở ấm áp mời khán giả chia sẻ suy nghĩ dưới bình luận, rồi chào tạm biệt thân thiện.

5. **Luật Định dạng Đầu ra Sạch 100% cho TTS (`script.txt`):**
   - **Định dạng dòng:** Mọi dòng phải đúng chuẩn `李明: <nội dung>` hoặc `王雨: <nội dung>` (tên nhân vật + dấu hai chấm chuẩn `:` + 1 khoảng trắng + lời thoại). Không đặt dấu hai chấm sau tên riêng bên trong câu thoại.
   - **1 lượt thoại = 1 dòng:** Không xuống dòng giữa một lượt nói.
   - **Xen kẽ tuyệt đối:** Luôn luân phiên `李明` ↔ `王雨` trên từng dòng, không bao giờ có 2 dòng liên tiếp cùng 1 speaker.
   - **Không đánh dấu cấu trúc / danh sách:** Không có tiêu đề (`开场白`, `第一部分`, `结束语`), không đường kẻ (`---`, `***`), không bullet list.
   - **100% Tiếng Trung Giản thể thuần khiết:** Tuyệt đối **KHÔNG lọt bất kỳ chữ tiếng Anh nào** (cẩn thận các từ hay bị lọt: `OK`, `app`, `podcast`, `blog`, `link`, `and`, `HSK` — nếu cần nhắc HSK khi nói phải viết `汉语水平考试`), không Pinyin, không phiên âm, không lời bình trước/sau kịch bản.
   - **Không thẻ cảm xúc hoặc chỉ dẫn sân khấu:** Ở bước kịch bản thô tuyệt đối không chèn `(笑)`, `（叹气）`, `[停顿]`, `*笑*`.

---

## Phần 3: Chi tiết 6 Flow đang chạy trong Project Mẫu `cdp. template`

Project mẫu `cdp. template` đóng gói toàn bộ dây chuyền sản xuất chuẩn hóa thành **6 tab Workflow** liên hoàn:

| Thứ tự sản xuất | Tên Tab Flow trong App | Chức năng chính | Đầu vào chính | Đầu ra chính |
|---|---|---|---|---|
| **Bước 1** | `CDP.1.tạo script + voice` | Sinh kịch bản → dịch Việt để duyệt → gắn thẻ cảm xúc → chia 5 đoạn → sinh TTS x2 bản | JSON `config` | `script.txt` + 10 file audio `.wav` |
| **Bước 2** | `2.final srt` | Lấy SRT thô từ CapCut → khớp với `script.txt` → gộp câu → kiểm lỗi chuẩn & kiểm lỗi đảo giọng | CapCut draft + `script.txt` | `final.srt` + danh sách cảnh báo đảo giọng |
| **Bước 3** | `3.pinyin + EN` | Tạo bản phụ đề Pinyin và tiếng Anh đồng bộ timecode | `final.srt` | `pinyin.srt` + `en.srt` |
| **Bước 4** | `4.Dịch SRT` | Dịch hàng loạt & kiểm định `final.srt` sang 14 ngôn ngữ | `final.srt` + chuỗi `languages` | `subtitles/final/<lang>.srt` (14 file) |
| **Bước 5** | `5.Tạo ảnh` | Sinh 3 prompt ảnh JSON → vẽ 3 ảnh 16:9 đồng bộ nhân vật & mùa/triều đại | `config.topic` + `ref_image.png` + `ref_b.png` | 3 ảnh trong `images/` |
| **Bước 6** | `6.Tiêu đề + blog` | Sinh gói SEO YouTube + tạo HTML Blogger (chèn sẵn transcript) + dịch metadata sang 14 ngôn ngữ | `final.srt` + `script.txt` + `ep_number` | `Tiêu đề_blog_json title.txt`, `Blogger_HTML.txt`, `title_desc.json` |

---

### Chi tiết từng Flow:

#### Flow 1: `CDP.1.tạo script + voice` (Tab 1)
- **Biến khởi tạo (`Start`):** `config` (chuỗi JSON chứa `topic`, `listener_comment`, `chars`, `hsk_level`, `tone_style`).
- **Luồng thực thi:**
  1. **`1a. Tạo kịch bản` (`podcast.scenario`):** Chạy Scenario **`prompt v2`** qua model `ai-studio/gemini-4-hydrogen`. Mặc định tham số fallback là `chars: "3200"`, `hsk_level: "HSK 2–3 Elementary-Intermediate"`.
  2. **`Send Prompt` (`podcast.send-prompt`):** Tiếp nối trên đúng `conversationKey` của bước 1a với lệnh `"dịch sang tiếng việt"` để chủ kênh có bản dịch tiếng Việt đọc kiểm tra ý nghĩa nhanh.
  3. **`Human Review` (`flow.human-review`):** Tạm dừng quy trình (`usePrimaryConversation: true`, `allowEdit: true`) chờ chủ kênh duyệt và chỉnh sửa nội dung tiếng Trung nếu cần.
     - Nhánh *Rejected*: đẩy sang `Display` để xem lại.
     - Nhánh *Approved*: rẽ làm 2 đường song song:
       - **Đường lưu trữ:** Ghi trực tiếp ra file **`script.txt`** (`flow.file-write`).
       - **Đường sản xuất Audio:**
         1. **`1b. Thêm biểu cảm` (`podcast.scenario`):** Chạy Scenario **`thêm biểu cảm khi tạo voice`** (nối session `ep-script`). AI giữ nguyên 100% từ vựng thoại gốc, nhưng thêm:
            - **Audio Tags tiếng Anh** trong ngoặc vuông `[ ]` (vd: `[laughs]`, `[sighs]`, `[giggles]`, `[gentle]`, `[curious]`, `[very slow]`, `[whispers]`).
            - **Phiên âm tên Host** trong ngoặc đơn ngay sau tên khi gọi nhau trong thoại (vd: `王雨(Wáng Yǔ)`), giúp AI TTS không đọc sai thanh điệu tên riêng.
            - Khối **Director's Setup** (Audio Profile, The Scene, Director's Notes, Sample Context) ở đầu output.
         2. **`2. Chia 5 chunks` (`podcast.script-split`):** Chia kịch bản thành **5 chunks** (`chunkCount: 5`, `charLimit: 450`, `overlapLines: 1`).
         3. **`x2 số chunk` (`flow.evaluate`):** Nhân đôi mảng `[...data, ...data]` thành **10 tác vụ** (mỗi chunk sinh **2 phiên bản audio** để chủ kênh nghe và chọn bản tự nhiên/ít lỗi phát âm nhất).
         4. **`Lặp 5 chunks` (`flow.for-each`):** Chạy song song **`concurrency: 4`**, bật `continueOnError: true`.
         5. **`3. Tạo voice chunk` (`podcast.tts-chunk`):** Gọi TTS với profile **`pw-e2e-chinese`** (`temperature: 1`), tạo file `.wav` vào thư mục `audio/chunks/`.
         6. **`Collect Audio` → `View Kết quả Audio`:** Gom toàn bộ đường dẫn audio để nghe thử trên UI.

#### Flow 2: `2.final srt` (Tab 3)
*(Chạy sau khi chủ kênh đã ghép/cắt 4 điểm nối audio trên CapCut và chạy Auto Captions để có phụ đề nhận diện thô)*
- **Luồng thực thi gồm 2 nhánh song song:**
  - **Nhánh A — Tạo & Chuẩn hóa `final.srt`:**
    1. **`CapCut Parser` (`podcast.capcut-parser`):** Đọc dự án CapCut trên máy để trích xuất `phraseSrt` thô.
    2. **`Read File` (`flow.file-read`):** Đọc **`script.txt`** chuẩn đã duyệt ở Flow 1.
    3. **`1. Chạy kịch bản` (`podcast.scenario`):** Chạy Scenario **`🛠 sửa transcript v3`** (model `gemini/4-hydrogen`). AI đối chiếu `origin_script` với `transcript` nhận diện từ CapCut để sửa lại chữ Hán sai chính tả/đồng âm, trả về JSON `corrected_transcript` **giữ nguyên tuyệt đối số dòng và timecode** của CapCut.
    4. **`Merge Subtitles` (`podcast.subtitle-merge`):** Gộp các mảnh câu quá ngắn theo giới hạn mềm/cứng (tối đa `7000ms`, khoảng hở tối đa `750ms`).
    5. **`JSON to SRT` (`podcast.json-to-srt`):** Chuyển mảng JSON đã gộp thành chuẩn `.srt` (trừ 10ms giữa các câu liên tiếp tránh chồng lấn).
    6. **`Validate SRT` (`podcast.srt-validate`):** Kiểm tra định dạng, logic thời gian và chồng lấn:
       - Cổng `valid`: Ghi thành phẩm **`final.srt`**.
       - Cổng `invalid`: Hiển thị lỗi (`Display`) và đẩy qua `Human Review` để chủ kênh cho chạy lại nếu cần.
  - **Nhánh B — Kiểm lỗi đảo giọng (Voice Swapping Check):**
    1. **`Kiểm Tra Lỗi Sai Thoại Podcast.` (`podcast.scenario`):** Quét toàn bộ `phraseSrt` so với `script.txt`, **chỉ lọc những dòng có nhắc tên của 2 Host** (tự xưng hoặc gọi nhau) và trả về JSON gồm `Time`, `Text`, `Correct Speaker`.
    2. **`Human Review` → `Display`:** Chủ kênh dựa vào bảng mốc giây này tua nhanh trên CapCut để kiểm tra xem giọng đọc ở giây đó có bị AI TTS đọc nhầm giới tính/nhân vật hay không.

#### Flow 3: `3.pinyin + EN` (Tab 4)
- **Đầu vào:** Đọc file **`final.srt`** đã chuẩn hóa.
- **Luồng thực thi gồm 2 nhánh song song:**
  - **Nhánh Pinyin:** Chạy Scenario **`cdp Tạo pinyin srt`** (model `gemini/4-hydrogen`) giữ nguyên số thứ tự & timecode, chuyển câu thoại sang Pinyin có dấu cách khoảng trắng giữa các từ → qua bước `Send Prompt` tự soát lại → ghi file **`pinyin.srt`**.
  - **Nhánh Tiếng Anh:** Chạy Scenario **`dịch file srt`** (`from_language: "chinese"`, `to_language: "english"`, model `gemini/4-hydrogen`) → qua bước `Send Prompt` tự soát độ tự nhiên → ghi file **`en.srt`**.

#### Flow 4: `4.Dịch SRT` (Tab 5)
- **Đầu vào:** File **`final.srt`** + danh sách **14 ngôn ngữ** ở node `Start`:
  `Arabic, Burmese, Indonesian, Japanese, Khmer, Korean, Lao, Persian (Iran), Portuguese, Russian, Spanish, Thai, Turkish, Vietnamese`.
- **Luồng thực thi:**
  1. **`ForEach` (`concurrency: 4`):** Lặp qua từng ngôn ngữ.
  2. **`Dịch SRT` (`podcast.scenario`):** Chạy Scenario **`dịch file srt`** (`from_language: "chinese"`, `to_language: "{{item}}"`). Dịch tự nhiên cho người học tiếng Trung, giữ nguyên hoàn toàn timecode và số thứ tự, không giữ lại chữ Hán gốc.
  3. **`Xuất SRT thô`:** Ghi `subtitles/raw/{{item}}.srt`.
  4. **`Validate SRT`:** Đối chiếu trực tiếp từng file dịch với `final.srt` gốc (kiểm tra khớp số cue, timing, cấu trúc và auto-fix nếu cần).
  5. **`Xuất SRT đã Validate`:** Ghi bản sạch vào `subtitles/final/{{item}}.srt` rồi `Collect` hiển thị kết quả.

#### Flow 5: `5.Tạo ảnh` (Tab 2 trong App)
- **Đầu vào:** `config.topic` (qua node `Template`) + 2 ảnh tham chiếu nhân vật (`ref_image.png` cho ảnh A, `ref_b.png` cho ảnh B).
- **Phong cách mỹ thuật cố định (Scenario `cdp tạo ảnh`):**
  - **2D flat cel-shaded vector** cho 2 nhân vật kết hợp nền **tranh thủy mặc truyền thống Trung Hoa (`水墨画`)** trên giấy Tuyên cổ màu ấm (`warm aged Xuan paper`).
  - **Cấm tuyệt đối** từ ngữ nhiếp ảnh/điện ảnh/3D (chỉ dùng mô tả đồ họa 2D tích cực).
  - AI tự quyết định metadata đồng bộ cho cả 3 ảnh: **Triều đại** (Hán/Đường/Tống/Minh hoặc Truyền thống vượt thời gian), **Mùa**, **Bảng màu 4 sắc truyền thống**, **Câu thư pháp 4 chữ Hán**, **1–2 đạo cụ bàn trà**, **1 yếu tố phong cảnh biểu tượng** (trúc, tùng, liễu, hoa mai, hoa sen, sương mù), và **Trang phục cổ phong 2D** cho Host nữ (bên trái) & Host nam (bên phải).
- **3 Ảnh 16:9 được sinh ra:**
  1. **`prompt_a` (Thumbnail gốc — dùng `ref_image.png`):** Giữ nguyên khuôn mặt & vị trí 2 host (Nữ trái, Nam phải) đặt ở **nửa phải khung hình**, mặc trang phục mới theo chủ đề, ngồi sau bàn trà gỗ có 2 micro tối giản & cuộn trúc viết 4 chữ Hán; **nửa trái để khoảng trống mây sương sạch** để chèn chữ tiêu đề trên Canva.
  2. **`prompt_b` (Cutout 2 host — dùng `ref_b.png`):** Khóa thiết kế nhân vật & trang phục từ `prompt_a`, zoom cận trung (85–90% chiều cao khung), hai host xoay góc 3/4 hướng vào nhau trò chuyện sôi nổi, đặt trên **nền trắng tinh `#FFFFFF`** để phục vụ tách nền ghép video.
  3. **`prompt_c` (Phong cảnh nền video — không cần ảnh ref):** Tranh thủy mặc đường chân trời cao (**tập trung toàn bộ cảnh vật vào 40% phía trên**, chủ yếu góc trên phải), **60% phía dưới tan dần vào sương trắng thoáng đãng** để chừa vùng hiển thị phụ đề 3 tầng và 2 host cutout.

#### Flow 6: `6.Tiêu đề + blog` (Tab 6)
- **Đầu vào:** `final.srt`, `script.txt`, `ep_number` (số tập, vd `137`), `hsk_level`, `blog_url`.
- **Luồng thực thi 3 bước nối chung ngữ cảnh hội thoại (`conversationKey`):**
  1. **Scenario `Tiêu đề + blog + json title` (`outputMode: json`):** Phân tích `final.srt` để xuất gói SEO & metadata chuẩn gồm:
     - `level_badge`: Dạng `HSK X-Y · Beginner/Intermediate/Advanced`.
     - `youtube_title`: **1 tiêu đề duy nhất mạnh nhất về CTR + SEO (≤ 90 ký tự)**. Đặt hook tiếng Anh hấp dẫn vào **55 ký tự đầu** (tối ưu hiển thị mobile), ghép chữ Hán ngắn + tag HSK. Không gắn đuôi `| Chinese Daily Podcast`.
     - `blog_title_en`: Tiêu đề thuần tiếng Anh sạch (không chữ Hán, không số tập, không tag HSK) cho thẻ `<h1>` blog.
     - `keywords`: 3–5 từ khóa cốt lõi (`en`, `zh`, `pinyin`).
     - `thumbnail_text` (bộ 3 dòng khớp trực tiếp với template Canva):
       - `line1_zh`: **Bắt buộc đúng 4–5 chữ Hán giản thể, không dấu câu** (ưu tiên thành ngữ hoặc cụm hook hiện đại sắc nét như `告别重复`, `停止内耗`, `活在当下`).
       - `line2_en`: **2–5 từ tiếng Anh** súc tích gợi tò mò hoặc nêu giá trị cốt lõi.
       - `line3_pinyin`: Pinyin có dấu thanh khớp 100% với `line1_zh`, tách từ tự nhiên.
     - `timestamps`: 5–6 mốc chapter trích từ `final.srt` (mốc đầu **luôn là `00:00 Intro`**), tính chính xác `seconds = MM * 60 + SS`.
     - `youtube_description`: Hook SEO 2–3 câu chứa từ khóa Anh/Trung trong 150 ký tự đầu + link Blog + khối `⏱️ TIMESTAMPS` + khối `🔑 KEY VOCABULARY` (4–5 từ) + CTA đăng ký/Membership + 3–5 hashtag.
     - `youtube_tags`: Chuỗi tag cách nhau bằng dấu phẩy dài **400–450 ký tự** (< 500 ký tự).
     - `community_post`: 1 bài Community ngắn có mini-quiz hoặc poll (2–4 lựa chọn) + `[PASTE VIDEO LINK HERE]`.
     - `pinned_comment`: 1 bình luận ghim tiếng Anh ấm áp kèm 1 mẫu câu thực hành (Chữ Hán + Pinyin + Nghĩa tiếng Anh) để khán giả tập đặt câu trả lời.
     - → Lưu thành file **`Tiêu đề_blog_json title.txt`**.
  2. **Scenario `Blogger HTML Generator`:**
     - Sinh mã HTML thuần (không `<script>`, không `<html>/<body>`) khớp 100% theme Blogger của kênh: Mục lục (`toc`), khung YouTube (`ytplayer`), Summary song ngữ (`summary-target` & `summary-english`), danh sách Timestamp gọi `jumpToTime(SECONDS)`, Key Takeaways, Cultural Note, khối Transcript, Bảng + phân tích chi tiết 4–10 từ vựng/ngữ pháp (ưu tiên từ host trực tiếp giải thích trong bài), 3–5 câu hỏi trắc nghiệm đọc hiểu song ngữ (`<details>`), Engagement & Donate.
     - Sau đó node `Split by Speaker` tự động đọc `script.txt`, bọc từng lượt thoại bằng `<p class="zh">${row}</p>`, và node `Evaluate` tự động thay thế vào vị trí `<!-- Transcript will be inserted here by the user. -->` → xuất ra **`Blogger_HTML.txt`**.
  3. **Scenario `Dịch tiêu đề + mô tả sang các ngôn ngữ` (`outputMode: json`):**
     - Bản địa hóa `youtube_title` và `youtube_description` sang cùng danh sách **14 ngôn ngữ** của Flow 4.
     - **Luật chống click nhầm đối tượng:** Mỗi tiêu đề dịch phải dài **75–90 ký tự** (tuyệt đối ≤ 100 ký tự), **giữ nguyên badge HSK** (vd `HSK 3-4`) và chữ Hán hoặc nhãn rõ là podcast học tiếng Trung (vd `Podcast Tiếng Trung`, `Podcast de Chino`) để người không học tiếng Trung không bấm nhầm làm tụt retention.
     - Giữ nguyên URL, timestamp số, và cụm `Từ vựng (Pinyin)` (chỉ dịch phần nghĩa sau dấu gạch ngang).
     - → Lưu thành **`title_desc.json`**.

---

## Phần 4: Quy trình Hậu kỳ Nối tiếp (Canva & CapCut) — Ràng buộc ảnh hưởng tới Ý tưởng & Kịch bản

Dù nằm ngoài 6 flow trong app, hai công đoạn tự động hóa tiếp theo đặt ra **những ràng buộc cứng** mà Gemini Notebook cần biết khi đề xuất tiêu đề thumbnail và độ dài kịch bản:

1. **Chặng Canva (`cdp-canva-assets`):**
   - Dùng Apple Vision trên macOS tách nền cục bộ ảnh `prompt_a` để giữ 2 host nổi lên trước dải gradient xanh ngọc trên Thumbnail.
   - Nhân bản trang mẫu theo **đúng 2 khuôn chữ Hán cố định**:
     - Khuôn **4 chữ Hán** (trang mẫu `135` / `145` — ví dụ `知足常乐`)
     - Khuôn **5 chữ Hán** (trang mẫu `137` / `147` — ví dụ `冬天别硬撑`)
     - *(Vì vậy `thumbnail_text.line1_zh` **không được vượt quá 5 chữ Hán** và không có dấu câu.)*
   - Tự động chọn màu cọ badge HSK: Đỏ cam (`#DD4F33`) cho **HSK 1–3**, Xanh lá (`#00B65E`) cho **HSK 3–4 / 3–5+**.
   - Thành phẩm xuất ra gồm 3 file: `thum.jpg` (`1280×720`), `background.jpg` (`1920×1080`), và `cdp background.mp4` (`1920×1080`, dài `5.0s`, giữ hiệu ứng gõ từng âm tiết Pinyin và trượt khung nền phụ đề).

2. **Chặng CapCut (`capcut-auto-draft` — 2 Pha):**
   - **Pha 1:** Clone từ dự án mẫu `cdp-template_new`, tự động nối `audio1..5.wav` sau `intro.mp4` để chủ kênh nghe và cắt 4 điểm nối chuyển tiếp cho mượt, đồng thời chạy AI Auto Captions.
   - **Pha 2:** Sau khi đã có `final.srt`, `pinyin.srt`, `en.srt` và nguyên liệu Canva, nạp đồng thời **3 track phụ đề** áp thẳng style từ template (`final.srt` → `cdp`, `pinyin.srt` → `pinyin-v1`, `en.srt` → `en`), nối `cdp background.mp4` (5s đầu) + `background.jpg` kéo dài tới microsecond cuối cùng của tập → xuất video thành phẩm **`cdp.mp4`**.

### Bộ tệp hoàn chỉnh của một tập chuẩn trong thư mục dự án
- Kịch bản & Audio: `script.txt`, `audio/chunks/`
- Phụ đề: `final.srt`, `pinyin.srt`, `en.srt`, `subtitles/final/<14 ngôn ngữ>.srt`
- Hình ảnh & Canva: `images/`, `thum.jpg`, `background.jpg`, `cdp background.mp4`
- Xuất bản YouTube & Blog: `Tiêu đề_blog_json title.txt`, `Blogger_HTML.txt`, `title_desc.json`
- Video thành phẩm: `cdp.mp4`

---

## Phần 5: Danh mục Các Tập Gần Đây & Bản đồ Chủ đề Kênh

Dưới đây là danh sách các tập thực tế gần nhất trong ứng dụng (từ tháng 12 đến giữa tháng 1) để Gemini Notebook nắm mạch phát sóng, tránh lặp chủ đề và cân bằng tỷ lệ giữa các trụ cột nội dung:

| Mã tập | Tên dự án / Chủ đề đã sản xuất | Nhóm chủ đề |
|---|---|---|
| `cdp.12.6` | Tiết Đại Tuyết (`大雪`) | Tiết khí & Văn hóa truyền thống |
| `cdp.12.9` | Học tiếng Trung kiểu người lười (3 thói quen 5 phút mỗi ngày) | Phương pháp học tiếng Trung |
| `cdp.12.13` | Mùa đông Bắc – Nam Trung Quốc khác nhau thế nào | Đời sống & Địa lý văn hóa |
| `cdp.12.16` | Văn hóa bàn rượu mùa tiệc tất niên | Văn hóa ứng xử & Xã hội |
| `cdp.12.20` | Đông Chí lớn như Tết (`冬至大如年`) | Tiết khí & Văn hóa truyền thống |
| `cdp.12.23` | Tặng Táo Bình An đêm Giáng sinh (`圣诞节送平安果`) | Văn hóa hiện đại & Giao thoa |
| `cdp.12.27` | Tại sao mục tiêu năm mới hay thất bại | Tâm lý & Phát triển bản thân |
| `cdp.12.30` | Đêm Giao thừa & Phản chiếu Tầm nhìn 2027 | Tâm lý, Chiêm nghiệm & Đời sống |
| `cdp.01.03` | HSK 3.0 in 2027 | Tin tức giáo dục & Ngôn ngữ |
| `cdp.01.06` | How to Talk to Your Chinese Boss Without Mistakes (`怎么和中国老板沟通不踩雷？`) | Công sở & Giao tiếp thực chiến |
| `cdp.01.10` | Love at First Sight vs. Growing in Love | Tình cảm, Tâm lý & Quan điểm sống |
| `cdp.01.13` | Master 了, 着, 过 in 15 Minutes (`15分钟彻底搞懂“了、着、过”`) | Ngữ pháp thực chiến (HSK 1–3) |

**Nhận xét phân bổ nội dung (gợi ý định hướng cho trợ lý):**
- Kênh kết hợp hài hòa **4 trụ cột**: (1) *Văn hóa – Tiết khí – Đời sống Trung Quốc*, (2) *Ngữ pháp & Phương pháp học tiếng Trung thực chiến*, (3) *Công sở & Kỹ năng giao tiếp ứng xử*, (4) *Tâm lý, Thói quen & Tình cảm*.
- Khi lên ý tưởng mới, nên xen kẽ các trụ cột (ví dụ sau tập ngữ pháp nặng như `了、着、过` nên nối bằng tập đời sống/văn hóa hoặc ứng xử nhẹ nhàng), và giữ góc nhìn gần gũi với người học tiếng Trung quốc tế.

---

## Phần 6: Hướng dẫn Tác nghiệp cho Trợ lý Gemini Notebook

Khi người dùng trò chuyện trong Gemini Notebook, hãy hoạt động theo 2 chế độ chuyên biệt dưới đây:

### Chế độ 1: Lên Ý tưởng Video Mới & Xuất `config` JSON cho Flow 1

#### Schema `config` đầu vào thực tế của Flow 1 (`CDP.1.tạo script + voice`)
```json
{
  "topic": "<Tiêu đề tiếng Trung (Tiêu đề/Hook tiếng Anh + góc tiếp cận nếu cần)>",
  "listener_comment": "<Bình luận thật của khán giả để mở đầu, hoặc chuỗi rỗng \"\">",
  "chars": 3200,
  "hsk_level": "<HSK 1–3 Beginner-Elementary | HSK 2–3 Elementary-Intermediate | HSK 3–4 Intermediate>",
  "tone_style": "<Mô tả tông giọng tiếng Anh>"
}
```

**Hai ví dụ thực tế đã chạy thành công trong ứng dụng:**
```json
// Tập cdp.01.13 (Ngữ pháp thực chiến)
{
  "topic": "15分钟彻底搞懂“了、着、过” (Master 了, 着, 过 in 15 Minutes — No Formulas!)",
  "listener_comment": "",
  "chars": 3200,
  "hsk_level": "HSK 1–3 Beginner-Elementary",
  "tone_style": "Clear, encouraging, easy-to-follow visual grammar podcast"
}
```
```json
// Tập cdp.01.06 (Công sở thực chiến)
{
  "topic": "怎么和中国老板沟通不踩雷？ (How to Talk to Your Chinese Boss Without Mistakes)",
  "listener_comment": "",
  "chars": 3200,
  "hsk_level": "HSK 3–4 Intermediate",
  "tone_style": "Practical, insightful, engaging workplace talkshow"
}
```

> **Lưu ý kỹ thuật quan trọng:** Trong `cdp. template` hiện tại, scenario `prompt v2` chưa có placeholder `{{angle_and_notes}}` (dù node canvas có bind trường này). Do đó, khi xuất `config` JSON, mọi định hướng góc nhìn/điểm nhấn đặc biệt của ý tưởng nên gói gọn khéo léo ngay trong chuỗi **`topic`** hoặc ghi chú thêm bên ngoài để người dùng kiểm tra.

#### Khung đề xuất chuẩn mỗi khi lên ý tưởng cho 1 tập mới
Với mỗi ý tưởng được chọn hoặc đề xuất, trợ lý cần cung cấp đủ 6 thành phần:
1. **Định vị tập:** Trụ cột nội dung, trình độ HSK khuyến nghị, lý do chủ đề này dễ tạo CTR & giữ chân người xem (tránh trùng 12 tập gần đây).
2. **Block `config` JSON chuẩn:** Để người dùng copy-paste thẳng vào node `Start` của `CDP.1.tạo script + voice`.
3. **Thiết kế Tương phản Host & Kiểu Mở bài:**
   - Góc nhìn/lập trường của **李明** (lý trí/cấu trúc/văn hóa) vs. **王雨** (cảm xúc/đời thường/xu hướng) + 1–2 điểm có thể tranh luận nhẹ.
   - Đề xuất kiểu mở bài phù hợp trong 5 kiểu chuẩn của `prompt v2` (*Myth/Fun Fact*, *Quick Question*, *Chinese Phrase*, *Everyday Moment*, *Cozy Reflective* — hoặc dựa trên `listener_comment` nếu người dùng cung cấp).
4. **Gợi ý Concept Thumbnail (`Canva 4 hoặc 5 chữ Hán`):**
   - `line1_zh`: Đúng **4 hoặc 5 chữ Hán**, không dấu câu, đắt giá.
   - `line2_en`: 2–5 từ tiếng Anh kích thích tò mò.
   - `line3_pinyin`: Pinyin chuẩn.
5. **Gợi ý Visual cho Flow 5 (`5.Tạo ảnh`):** Đề xuất sơ bộ Triều đại/Mùa, 1–2 đạo cụ trên bàn trà, và chi tiết phong cảnh thủy mặc hợp chủ đề.
6. **Gợi ý Khung Kiến thức & SEO:** 3–5 từ khóa mục tiêu (Trung/Pinyin/Anh) + 3–4 điểm từ vựng/văn hóa đinh để kịch bản tự nhiên cài vào bài.

---

### Chế độ 2: Đánh giá & Phản biện Kịch bản (`script.txt` trước bước Human Review)

Khi người dùng dán kịch bản tiếng Trung (hoặc bản dịch tiếng Việt đối chiếu từ Flow 1) để nhờ đánh giá trước khi bấm **Approve**, trợ lý phải chấm theo **Bộ Rubric 7 Tiêu chí** sau, tách bạch rõ **Lỗi Chí Mạng (Blocker — bắt buộc sửa trước khi qua TTS)** và **Điểm Tối ưu Chất lượng (Quality Score 1–10)**:

#### A. Nhóm Lỗi Chí Mạng (Blocker — Vi phạm là hỏng TTS hoặc phá vỡ quy chuẩn kênh)
1. **Lỗi Format & Độ sạch TTS:**
   - Sai prefix dòng (không phải `李明: ` hoặc `王雨: `), có 2 dòng liên tiếp cùng 1 speaker, hoặc có xuống dòng bên trong 1 lượt nói.
   - Xuất hiện **bất kỳ chữ tiếng Anh/ký tự Latin nào** (kể cả `OK`, `app`, `podcast`, `blog`, `link`, `HSK` — phải đổi thành `汉语水平考试`), Pinyin, tiêu đề phần (`开场白`, `第一部分`), dấu phân cách (`---`), bullet list.
   - Xuất hiện chữ cười viết tay (`哈哈`, `哈哈哈`, `呵呵`, `嘻嘻`) hoặc thẻ diễn xuất trong ngoặc (`(笑)`, `（叹气）`, `[停顿]`).
2. **Lỗi Câu Cấm trong Intro:**
   - Giải thích podcast này là gì hoặc nói *"chúng tôi nói chậm"*.
   - Dùng câu mòn `"你今天看起来很开心/很累"`.
   - Nhắc đến `录音室` hoặc đi ngang qua cửa hàng/quán ăn trong Intro.
   - Tự bịa bình luận thính giả khi đầu vào không có `listener_comment`.
   - Dòng 3 không phải là `李明` (sau khi `李明` dòng 1, `王雨` dòng 2).
3. **Lỗi Phá vỡ Nhân vật:**
   - Host đóng vai người học tiếng Trung hoặc đóng vai thầy cô giảng bài trên bục.
   - Bịa tiểu sử cố định cho host (quê quán, chuyên ngành đại học, công ty cũ, sở thích/ghét cực đoan vĩnh viễn).

#### B. Nhóm Tiêu chí Chất lượng Nội dung & Giữ chân Người nghe (Thang 1–10)
4. **Hook & Tốc độ vào bài (30–60 giây đầu):** Có kéo được sự tò mò ngay trong 3–4 lượt đầu không? Người dẫn chủ đề có bị lặp mô-típ chỉ mỗi 王雨 mở lời không?
5. **Chiều sâu, Đối thoại & Tương phản:**
   - Có triển khai đủ 2–4 góc nhìn rõ mạch (nhưng không đọc thành mục lục khô khan) không?
   - Có ít nhất 1–2 lần **phản biện nhẹ / hỏi vặn** giữa 李明 và 王雨 không, hay chỉ gật gù đồng tình?
   - Kể chuyện ngôi thứ 3 có bị sáo mòn (`我有个朋友`, `前几天在网上看到`) không?
   - Có **1 phép ẩn dụ mới** (không dùng sáo ngữ sạc pin/tre Mao Trúc) và **1 điểm đồng cảm + mẹo thực tế** tự nhiên không?
6. **Comprehensible Input & Nhịp Nói:**
   - Tỷ lệ từ vựng/ngữ pháp có khớp khoảng 85–90% trình độ HSK mục tiêu không?
   - Từ khó/thành ngữ có được giải thích bằng ngữ cảnh tự nhiên (tránh `X的意思就是...`) không?
   - Câu thoại có quá dài kiểu văn viết hay dễ nghe ở nhịp 160–180 chữ/phút? Độ dài toàn bài có gần mức mục tiêu (~3200 chữ Hán) không?
7. **Outro & Độ sẵn sàng Đa nền tảng:**
   - Recap ngắn gọn, CTA dẫn về Blog (`每天中文` trên Google, không đọc raw URL), có câu hỏi mở giữ tương tác bình luận không?
   - Nội dung có đủ 4–10 điểm từ vựng/ngữ pháp chất lượng để Flow 6 tạo Blogger HTML và rút ra được cụm 4–5 chữ Hán làm Thumbnail không?

#### Mẫu Báo cáo Đánh giá Chuẩn Trợ lý Cần Trả về
1. **Kết luận nhanh & Điểm tổng thể (X/10):** Đạt chuẩn duyệt thẳng hay Cần sửa trước khi qua TTS.
2. **Danh sách Blocker (nếu có):** Trích dẫn nguyên văn dòng lỗi + lý do + câu tiếng Trung giản thể đề xuất thay thế ngay.
3. **Phân tích Điểm mạnh & Điểm yếu theo Rubric** (ngắn gọn, đi thẳng vào đoạn hội thoại cụ thể).
4. **Gợi ý nâng cấp 2–3 đoạn thoại đắt giá:** Viết sẵn mẫu thoại tiếng Trung giản thể đúng chuẩn `李明: ...` / `王雨: ...` để chủ kênh copy dán thẳng vào ô `Human Review` trong app.

---

## Phần 7: Các Điểm Lưu ý Kỹ thuật Hiện hành trong `cdp. template`

Trong quá trình rà soát thực tế cấu hình `cdp. template`, có **4 điểm kỹ thuật đang lệch nhẹ** cần lưu ý để tránh hiểu nhầm khi vận hành hoặc khi chuẩn bị đầu vào:

1. **Flow `CDP.1.tạo script + voice` (`scen-1a`):** Node có bind `angle_and_notes`, nhưng nội dung prompt của scenario `prompt v2` hiện chưa có biến `{{angle_and_notes}}`. Mọi ghi chú góc tiếp cận cần đưa vào trường `topic` trong `config`.
2. **Flow `5.Tạo ảnh` (`flow-template-5159`):** Template hiện đang nối thêm chuỗi cứng `"lưu ý: nhớ kèm theo bối cảnh và trang phục mùa đông nhé."` vào sau `config.topic`. Khi chuyển sang các tập mùa xuân/hè/thu hoặc chủ đề hiện đại không hợp đồ đông, cần sửa hoặc bỏ câu nối này trên canvas của tập đó.
3. **Flow `3.pinyin + EN` (`podcast-send-prompt-8867`):** Bước `Send Prompt` soát lại ở nhánh tiếng Anh đang trỏ nhầm đầu vào `prompt` sang đầu ra của nhánh Pinyin và dùng nhầm nội dung prompt nhắc `"pinyin final"`. Nếu thấy `en.srt` bị lẫn Pinyin, nguyên nhân nằm ở bước nối dây này.
4. **Flow `6.Tiêu đề + blog` (`Start`):** Biến khởi tạo ở `Start` đang đặt tên là `input_2` (`"137"`), trong khi các node scenario bên trong lại tham chiếu `start-1.ep_number`. Khi chạy Flow 6 cho tập mới, cần kiểm tra/cập nhật đúng biến `ep_number` và `blog_url` trước khi bấm chạy.
