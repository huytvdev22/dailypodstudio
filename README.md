# Daily Podcast Studio 🎙️

> **Studio tự động hóa sản xuất Podcast đa trạm trên Desktop (macOS & Windows)**  
> Hợp nhất toàn bộ quy trình sản xuất podcast đa ngôn ngữ (CDP - Chinese, JDP - Japanese, SPD - Spanish) từ Web Browser và Chrome Extension vào một ứng dụng Electron Desktop khép kín duy nhất.

---

## 1. Giới thiệu Dự án

**Daily Podcast Studio** được xây dựng nhằm thay thế các thao tác thủ công rời rạc trước đây giữa trình duyệt web và các extension. Ứng dụng gom toàn bộ 5 công cụ cốt lõi thành 5 trạm sản xuất liên hoàn trong một giao diện duy nhất theo triết lý thiết kế **Calm Tech** và **Studio Dark Mode**:

```text
[Trạm 1: Kịch bản & Sync] ➔ [Trạm 2: Chia câu Chunker] ➔ [Trạm 3: Sinh Audio AI] ➔ [Trạm 4: CapCut Subtitle] ➔ [Trạm 5: Nghe thử Review]
```

Ứng dụng tuân thủ nghiêm ngặt các tiêu chuẩn kiến trúc từ [**`design.md`**](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/design.md) và kế thừa trọn vẹn logic nghiệp vụ đã được kiểm chứng từ các công cụ nguồn (`content-helper`, `my-ytb-tool`).

---

## 2. Các Tính Năng Nổi Bật

- **Kết nối Email & Đồng bộ Cloud (Firestore):**
  - Nhập địa chỉ Email Google để tự động kéo toàn bộ kịch bản (`configs`) và profile giọng đọc AI Studio (`speech_profiles`) từ backend Firestore `chatgpt-content-helper-ex` một cách đơn giản, nhanh chóng và an toàn mà không cần qua luồng OAuth phức tạp.
- **Chia nhỏ Văn bản Đa ngôn ngữ (Text Chunker):**
  - Tách câu tiếng Trung (`。？！`), bảo toàn cặp ngoặc kép `“”` (chống ngắt câu trích dẫn) và nhận diện lượt thoại của từng Speaker (`李明:`, `春樹:`).
- **Thực thi AI qua HTTP Web Gateway (`codex-chatgpt-web`):**
  - Giao tiếp thuần HTTP tới Gateway cục bộ (`http://127.0.0.1:17841`): gọi `POST /v2/responses` (mặc định `ai-studio/gemini-4-hydrogen`) cho Scenario và `POST /v1beta/models/:model:streamGenerateContent` cho TTS Audio 2 người, lưu trực tiếp thành file `.wav` vào thư mục tập podcast.
- **Bóc tách Phụ đề CapCut (`draft_info.json`):**
  - Quy đổi chính xác microseconds sang SRT timestamp, hỗ trợ xuất cả Phrase-level và Word-level timing.
- **Ghép nối Âm thanh & Review:**
  - Trình nghe thử âm thanh đồng bộ transcript, hỗ trợ phiên âm Pinyin có dấu và bản dịch tiếng Anh.
  - Ghép nối audio bằng Native Buffer Node.js (`NativeWavConcatenator`), không bắt buộc phụ thuộc FFmpeg hệ thống.
- **Mẫu Thiết kế Ổn định (Resilience Patterns):**
  - Ghi file bất biến nguyên tử (`atomic-file.cjs`) chống hỏng dữ liệu khi sập nguồn.
  - Chống ngủ hệ điều hành (`powerSaveBlocker`) khi đang render mẻ lớn.
  - Ghi nhớ trạng thái cửa sổ và an toàn đa màn hình (`window-state.cjs`).

---

## 3. Kiến trúc Công nghệ (Tech Stack)

| Thành phần | Công nghệ sử dụng |
|---|---|
| **Runtime Desktop** | [Electron](https://www.electronjs.org/) (v34) |
| **Giao diện Người dùng (UI)** | [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Vite](https://vite.dev/) |
| **Hiệu ứng & Animation** | [Motion](https://motion.dev/) & Pure CSS Micro-animations |
| **Hệ thống Giao diện** | Custom Vanilla Design Tokens (`tokens.css`, `styles.css`) |
| **Bảo mật & Cầu nối** | Preload Script (`contextBridge`), `contextIsolation: true`, `sandbox: true` |
| **Tự động hóa AI** | Giao tiếp HTTP API thuần tới local Gateway `codex-chatgpt-web` (`/v2/responses` & Gemini TTS API) |
| **Cơ sở Dữ liệu & Cloud** | Atomic JSON File cục bộ & Google Firebase Firestore REST API |

---

## 4. Cấu trúc Thư mục

```text
1.dailypodcast-studio/
├── electron/                    # Main Process & Native Modules
│   ├── main.cjs                 # Entrypoint Electron, Frameless Window, IPC Router
│   ├── preload.cjs              # Preload Bridge an toàn (contextBridge)
│   ├── auth.cjs                 # Quản lý tài khoản Google OAuth 2.0
│   ├── firestore-sync.cjs       # Đồng bộ kịch bản & profile từ Firestore
│   ├── atomic-file.cjs          # Ghi file an toàn (fsync + atomic rename)
│   ├── power-controller.cjs     # Chống macOS App Nap / Sleep khi render
│   └── window-state.cjs         # Ghi nhớ vị trí cửa sổ đa màn hình
├── src/                         # Renderer Process (React 19 + TypeScript)
│   ├── components/              # UI components tái sử dụng
│   │   ├── Titlebar.tsx         # macOS Frameless Titlebar 46px
│   │   ├── Sidebar.tsx          # Navigation Sidebar 252px
│   │   ├── Button.tsx           # Button variants (Primary, Secondary, Danger, Icon)
│   │   └── StatusDot.tsx        # Đèn trạng thái (Ready, Busy, Error)
│   ├── surfaces/                # Màn hình của 5 Trạm làm việc
│   │   ├── ScriptSurface.tsx    # Trạm 1: Kịch bản & Đồng bộ Cloud
│   │   ├── ChunkerSurface.tsx   # Trạm 2: Chia nhỏ văn bản
│   │   ├── AiStudioSurface.tsx  # Trạm 3: Sinh Audio AI Studio
│   │   ├── CapCutSurface.tsx    # Trạm 4: Bóc tách CapCut
│   │   ├── ReviewSurface.tsx    # Trạm 5: Nghe thử & Bàn giao
│   │   └── SettingsSurface.tsx  # Cài đặt tài khoản & Sync
│   ├── tokens.css               # Hệ thống biến CSS (Design Tokens)
│   ├── styles.css               # Layout Shell & CSS toàn cục
│   ├── types.ts                 # TypeScript interfaces
│   ├── App.tsx                  # App Shell kết nối router & state
│   └── main.tsx                 # Entrypoint React 19
├── tests/                       # Unit Tests
│   └── unit/
│       └── giai-doan-1.test.cjs # Test Atomic File, Firestore Parser, Power Controller
├── AGENTS.md                    # Quy chuẩn vận hành AI Agent
├── PLAN.md                      # Lộ trình triển khai chi tiết 4 giai đoạn
├── design.md                    # Bản đặc tả thiết kế kiến trúc & UI chuẩn
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 5. Hướng dẫn Cài đặt & Chạy Ứng dụng

### Yêu cầu Môi trường:
- Hệ điều hành: **macOS** (khuyến nghị) hoặc Windows / Linux.
- **Node.js**: Phiên bản 20 trở lên (khuyến nghị Node v22).
- **npm**: Phiên bản 10 trở lên.

### Các bước Cài đặt:

1. **Cài đặt các gói phụ thuộc (Dependencies):**
   ```bash
   npm install
   ```

2. **Biên dịch mã nguồn (Build Renderer):**
   ```bash
   npm run build
   ```

3. **Chạy ứng dụng Electron:**
   ```bash
   npm start
   ```

4. **Chế độ Phát triển (Dev Mode):**
   - Chạy Vite Dev Server:
     ```bash
     npm run dev
     ```
   - Trong một cửa sổ terminal khác, chạy Electron:
     ```bash
     npm start
     ```

5. **Chạy Unit Test kiểm thử:**
   ```bash
   node tests/unit/giai-doan-1.test.cjs
   ```

---

## 6. Lộ trình Triển khai (Milestones)

- [x] **Giai đoạn 1:** Khởi tạo nền tảng Electron app, Đăng nhập Google và Đồng bộ Firestore (`configs`, `speech_profiles`).
- [ ] **Giai đoạn 2:** Tạo Kịch bản (Gemini API) & Bộ chia nhỏ văn bản đa ngôn ngữ (Text Chunker).
- [ ] **Giai đoạn 3:** Tự động hóa Google AI Studio (Playwright CDP), trích xuất Base64 audio và quản lý version.
- [ ] **Giai đoạn 4:** CapCut Draft Parser (xuất SRT phrase/word), Audio & Subtitle Reviewer.

---

## 7. Giấy phép & Bản quyền
Dự án được phát triển nội bộ cho quy trình sản xuất **Daily Podcast Studio** bởi **HUYTV**.
Mọi quyền được bảo lưu.
