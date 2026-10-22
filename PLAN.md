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

### Giai đoạn 1: Nền tảng App, Đăng nhập Google & Sync Firestore [HOÀN THÀNH 100%]
- [x] Khởi tạo khung Electron app trên macOS (`hiddenInset`, vibrancy `under-window`, dark mode studio).
- [x] Tích hợp đăng nhập tài khoản Google (OAuth 2.0 & lưu trữ bảo mật).
- [x] Kết nối Firebase Firestore (`chatgpt-content-helper-ex`) để tải về:
  * Kịch bản (`configs`): Đã sync 125 templates kèm bộ lọc nhóm (CDP, JDP, SPD) và tìm kiếm realtime.
  * Profile giọng đọc Google AI Studio (`speech_profiles`): Đã sync đầy đủ các profile 2 speaker.

### Giai đoạn 2: Tạo Kịch bản & Chia nhỏ Văn bản [HOÀN THÀNH 100%]
- [x] Tích hợp module **Tạo kịch bản** (kế thừa `podcast-content-gen` với Gemini API `gemini-2.5-flash`).
- [x] Tích hợp module **Chia nhỏ kịch bản** (kế thừa `split-text`):
  * Tách theo câu tiếng Trung `。？！……` và bảo toàn cặp ngoặc kép `“”`.
  * Tách theo Speaker (`李明:`, `王雨：`, `Carlos:`).
  * Chia nhỏ câu dài theo dấu phẩy `,` / `，`.
  * Giới hạn $\le 500$ ký tự/chunk, cho phép chỉnh sửa trực tiếp từng chunk trên giao diện.
- [x] Unit Test độc lập: Vượt qua 100% test cases (`tests/unit/text-chunker.test.cjs`).

### Giai đoạn 3: Tự động hóa Google AI Studio & Quản lý Audio [HOÀN THÀNH 100%]
- [x] Tích hợp cửa sổ AI Studio nhúng với session Google qua `WebContentsView` (CDP port 9225).
- [x] Tự động hóa bằng `playwright-core` kết nối qua CDP (`connectOverCDP`) không làm đơ giao diện:
  * Kế thừa toàn bộ logic từ `GoogleAIStudioSpeechPanel`:
  * Tự điền Scene, Context, Speaker 1/2, Voice 1/2.
  * Tự động đảo speaker nếu người thứ 2 nói trước trong kịch bản.
  * Tự nạp chunk, bấm Run, theo dõi trạng thái hoàn thành.
- [x] Trích xuất âm thanh: Bắt Base64 từ phần tử `<audio>` và ghi thành file `.wav` vào `episodes/{id}/chunks/chunk_001.wav`.
- [x] Tích hợp `powerSaveBlocker` ngăn macOS sleep và `AbortController` cho nút dừng khẩn cấp.

### Giai đoạn 4: CapCut Draft Parser, Audio Review & Hoàn thiện [HOÀN THÀNH 100%]
- [x] Tích hợp công cụ kéo thả file `draft_info.json` từ CapCut:
  * Trích xuất phụ đề phrase-level và word-level từ cấu trúc timeline microseconds.
  * Xuất các file SRT chuẩn xác (`capcut_subtitles_phrase.srt`, `capcut_subtitles_word.srt`).
  * Unit Test: Vượt qua 100% test cases (`tests/unit/capcut-parser.test.cjs`).
- [x] Ghép nối audio bằng Native Buffer Node.js (`electron/audio-merger.cjs`):
  * Không phụ thuộc FFmpeg bên ngoài.
  * Ghép toàn bộ chunks thành `full_podcast.wav`.
  * Unit Test: Vượt qua 100% test cases (`tests/unit/audio-merger.test.cjs`).
- [x] Tích hợp trình **Audio Review**:
  * Trình phát âm thanh podcast kèm tua `±5s`, chỉnh tốc độ `1.0x`, `1.25x`, `1.5x`.
  * Hiển thị lời thoại đồng bộ 3 tầng: Chữ Hán gốc, Pinyin có dấu phiên âm màu vàng nhạt (`#ffd35c`), bản dịch nghĩa Tiếng Việt.
  * Tích hợp Gemini tạo Pinyin và dịch nghĩa tự động một chạm.
- [x] Toàn bộ 5 trạm làm việc khép kín, thiết kế Calm Tech theo đúng chuẩn `design.md`.

