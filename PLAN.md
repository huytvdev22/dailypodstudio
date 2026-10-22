# KẾ HOẠCH TRIỂN KHAI: DAILY PODCAST STUDIO

> **Mục tiêu:** Thay thế hoàn toàn các thao tác thủ công trên Web Browser (`my-ytb-tool`) và Chrome Extension (`content-helper`), tích hợp toàn bộ vào một ứng dụng Electron Desktop duy nhất. Không vẽ thêm tính năng mới, tái sử dụng các logic hiện có đã được kiểm chứng.

---

## 1. NGUYÊN TẮC CỐT LÕI

1. **Một ứng dụng khép kín:** Gom 5 trạm làm việc từ Web và Extension vào một ứng dụng duy nhất.
2. **Kế thừa logic hiện có:** Giữ nguyên các thuật toán đã chạy tốt (chia văn bản tiếng Trung, nhận diện speaker, tự động hóa AI Studio, bóc tách CapCut).
3. **Đăng nhập Google & Đồng bộ Firestore:** Đăng nhập một lần trên app để tự động kéo kịch bản (`configs`) và profile giọng đọc (`speech_profiles`) về máy.
4. **Lưu trữ cục bộ:** Mọi audio tạo ra được lưu trực tiếp vào thư mục dự án theo từng tập podcast (`episodes/{id}/`).

---

## 2. QUY TRÌNH 5 TRẠM LÀM VIỆC (WORKFLOW TRONG APP)

```text
[Trạm 1: Tạo/Kéo Kịch bản] 
       ↓ (Tích hợp podcast-content-gen & Firestore)
[Trạm 2: Chia nhỏ Văn bản] 
       ↓ (Tích hợp split-text: tiếng Trung, Speaker, dấu ngoặc)
[Trạm 3: Sinh Audio AI Studio] 
       ↓ (Tích hợp GoogleAIStudioSpeechPanel, lưu WAV trực tiếp)
[Trạm 4: CapCut Parser & Subtitle] 
       ↓ (Tích hợp capcut-parser: microseconds → SRT, phrase/word)
[Trạm 5: Nghe thử & Bàn giao]
         (Tích hợp audio-review: ghép audio, Pinyin, English review)
```

---

## 3. LỘ TRÌNH TRIỂN KHAI 4 GIAI ĐOẠN

### Giai đoạn 1: Nền tảng App, Đăng nhập Google & Sync Firestore
- Khởi tạo khung Electron app trên macOS.
- Tích hợp đăng nhập tài khoản Google (OAuth 2.0).
- Kết nối Firebase Firestore (`chatgpt-content-helper-ex`) để tải về:
  * Kịch bản (`configs`) theo `google_user_email`.
  * Profile giọng đọc Google AI Studio (`speech_profiles`).

### Giai đoạn 2: Tạo Kịch bản & Chia nhỏ Văn bản
- Tích hợp module **Tạo kịch bản** (kế thừa `podcast-content-gen` với Gemini API).
- Tích hợp module **Chia nhỏ kịch bản** (kế thừa `split-text`):
  * Tách theo câu tiếng Trung `。？！` và cặp ngoặc kép `“”`.
  * Tách theo Speaker (`李明:`, `春樹:`).
  * Giới hạn $\le 500$ ký tự/chunk, cho phép chỉnh sửa trực tiếp từng chunk.

### Giai đoạn 3: Tự động hóa Google AI Studio & Quản lý Audio (Playwright-Core qua CDP)
- Tích hợp cửa sổ AI Studio nhúng với session đăng nhập Google người dùng qua `WebContentsView`.
- **BẮT BUỘC:** Điều khiển tự động hóa bằng `playwright-core` kết nối qua cổng CDP (`chromium.connectOverCDP`) vào Chromium của Electron để đạt tự động hóa 100% không gãy vỡ DOM:
  * Kế thừa toàn bộ logic từ `GoogleAIStudioSpeechPanel`:
  * Tự điền Scene, Context, Speaker 1/2, Voice 1/2.
  * Tự động đảo speaker nếu người thứ 2 nói trước.
  * Tự nạp chunk, bấm Run, chờ hoàn thành.
- **Trích xuất âm thanh:** Lấy trực tiếp Base64 từ phần tử `<audio>` và ghi thành file `.wav` vào thư mục tập podcast (`episodes/{id}/chunks/chunk_001.wav`).
- Ghép nối audio các chunk thành file hoàn chỉnh.

### Giai đoạn 4: CapCut Draft Parser, Audio Review & Hoàn thiện
- Tích hợp công cụ kéo thả file `draft_info.json` từ CapCut:
  * Trích xuất phụ đề phrase-level và word-level (nếu có).
  * Xuất các file SRT chuẩn xác (`capcut_subtitles_phrase.srt`, `capcut_subtitles_word.srt`).
- Tích hợp trình **Audio Review**:
  * Nghe thử audio đồng bộ với transcript.
  * Tạo Pinyin có dấu và bản dịch tiếng Anh để rà soát trước khi dựng video.
- Hoàn thiện giao diện Calm Tech trực quan, ổn định.
