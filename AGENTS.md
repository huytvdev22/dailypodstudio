# AI Agent Operating Protocol: Daily Podcast Studio

> **Dự án:** Daily Podcast Studio (Electron Desktop App)  
> **Mục tiêu:** Thay thế hoàn toàn thao tác thủ công trên Web Browser và Extension; hợp nhất 5 công cụ thành một ứng dụng Desktop khép kín duy nhất.  
> **Nguyên tắc cốt lõi:** Kế thừa logic đã kiểm chứng, Native-First, Calm Tech, Tuân thủ Design System chuẩn, Zero Over-engineering.

---

## 1. NGUYÊN TẮC BẮT BUỘC (STRICT RULES)

1. **Tuân thủ Tuyệt đối Bản thiết kế (`design.md`):**
   - Mọi quyết định về kiến trúc Electron, cửa sổ window chrome, bố cục layout shell (Sidebar 252px, Titlebar 46px), hệ thống màu sắc/design tokens (`tokens.css`), typography, component UI và tích hợp `WebContentsView` **BẮT BUỘC tuân thủ 100% tài liệu [design.md](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/design.md)**.
   - Không tự ý sáng tác token CSS, không đổi bảng màu lệch khỏi Studio Dark Mode và triết lý Calm Tech đã định nghĩa.
2. **Giao tiếp & Commit:**
   - Luôn phản hồi và lập kế hoạch bằng **Tiếng Việt**.
   - Mọi commit git phải viết bằng **Tiếng Việt**.
3. **Môi trường thực thi:**
   - Hệ điều hành: macOS.
   - Khi cần chạy script hỗ trợ: Viết bằng **JavaScript** và chạy bằng **Node.js** (máy không có Python).
4. **Mã nguồn tham khảo:**
   - Tuyệt đối **KHÔNG chỉnh sửa bất kỳ file nào** trong các repository tham khảo (`content-helper`, `my-ytb-tool`). Chỉ đọc và phân tích.
5. **Không làm mới tùy tiện:**
   - Giữ nguyên các yêu cầu nghiệp vụ và logic đã hoạt động tốt từ các tool cũ. Không tự ý thêm tính năng ngoài phạm vi yêu cầu.
6. **Bảo mật:**
   - Tuyệt đối không hardcode API key, cookie, thông tin đăng nhập vào mã nguồn hay git.

---

## 2. NGUỒN MÃ THAM KHẢO

### 2.1. Nghiệp Vụ Cũ (Kế thừa Logic)
| Nghiệp vụ | Vị trí mã nguồn tham khảo |
|---|---|
| **Đăng nhập Google & Firestore** | [`content-helper/popup/popup.js`](file:///Users/huytv/IdeaProjects/content-helper/popup/popup.js)<br>[`content-helper/content/services/firestore-helper.js`](file:///Users/huytv/IdeaProjects/content-helper/content/services/firestore-helper.js) |
| **Tự động hóa AI Studio (Logic gốc)** | [`content-helper/content/panels/GoogleAIStudioSpeechPanel.js`](file:///Users/huytv/IdeaProjects/content-helper/content/panels/GoogleAIStudioSpeechPanel.js) |
| **Tạo kịch bản (Content Gen)** | [`my-ytb-tool/public/tools/podcast-content-gen/logic.js`](file:///Users/huytv/IdeaProjects/google-Apps-script/my-ytb-tool/public/tools/podcast-content-gen/logic.js) |
| **Chia nhỏ kịch bản (Split Text)**| [`my-ytb-tool/public/tools/split-text/logic.js`](file:///Users/huytv/IdeaProjects/google-Apps-script/my-ytb-tool/public/tools/split-text/logic.js) |
| **CapCut Draft Parser** | [`my-ytb-tool/public/tools/capcut-parser/logic.js`](file:///Users/huytv/IdeaProjects/google-Apps-script/my-ytb-tool/public/tools/capcut-parser/logic.js) |
| **Audio Review & Subtitle** | [`my-ytb-tool/public/tools/audio-review/logic.js`](file:///Users/huytv/IdeaProjects/google-Apps-script/my-ytb-tool/public/tools/audio-review/logic.js) |

### 2.2. Kiến Trúc Electron & Giao Diện Mẫu (Tham chiếu từ `codex-chatgpt-web`)
| Thành phần Kiến trúc & UI | Vị trí mã nguồn tham chiếu trực tiếp |
|---|---|
| **Design Tokens & Palette** | [`launcher/src/tokens.css`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/src/tokens.css) |
| **Layout Shell, Sidebar, Buttons, Window Chrome** | [`launcher/src/styles.css`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/src/styles.css) |
| **Cấu hình Window & Mở cổng CDP** | [`launcher/electron/main.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/main.cjs#L1118-L1119) |
| **Chống ngủ macOS (`powerSaveBlocker`) & WebContentsView** | [`launcher/electron/browser-host.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/browser-host.cjs#L1820-L1829) |
| **Điều khiển Playwright-Core qua CDP & AbortSignal** | [`src/launcher-browser-host.ts`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/src/launcher-browser-host.ts#L280-L315) |
| **Ghi File Bất Biến (Atomic File System)** | [`launcher/electron/atomic-file.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/atomic-file.cjs) |
| **Bảng Ghi Log & Chẩn đoán Waterfall (`TraceExplorer`)** | [`launcher/src/TraceExplorer.tsx`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/src/TraceExplorer.tsx) |
| **Ghi nhớ Cửa sổ Đa màn hình (`window-state`)** | [`launcher/electron/window-state.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/window-state.cjs) |
| **Preload Script & contextBridge An toàn** | [`launcher/electron/preload.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/preload.cjs) |

---

## 3. KIẾN TRÚC & TIÊU CHUẨN KỸ THUẬT (THEO DESIGN.MD)

- **Window Chrome & Shell Layout (Mục 3 & 4 `design.md`):**
  - macOS Frameless: `titleBarStyle: 'hiddenInset'`, `trafficLightPosition: { x: 18, y: 16 }`.
  - Titlebar cao 46px với vùng kéo cửa sổ `-webkit-app-region: drag`.
  - Sidebar chuẩn 252px với phân cấp: Identity ➔ Quy trình sản xuất 5 trạm ➔ Hệ thống cài đặt & Sync status.
- **Design Tokens & UI (Mục 2 & 5 `design.md`):**
  - Áp dụng đầy đủ biến CSS trong `tokens.css` (Surfaces, Text, Accents, Elevation via Translucency).
  - Tái sử dụng các UI components: Buttons, Segmented Control, Badges, Search/Input, Cards theo chuẩn thiết kế.
- **Automation Engine Bắt buộc (Mục 6 `design.md`):**
  - **BẮT BUỘC dùng `playwright-core` kết nối qua CDP (`connectOverCDP`)** để tự động hoá Google AI Studio trong `WebContentsView` (mở cổng `remote-debugging-port` trong Electron).
  - **TUYỆT ĐỐI KHÔNG dùng** `executeJavaScript` thô sơ cho luồng tự động hoá phức tạp.
  - Tự động chờ (auto-wait), giả lập sự kiện native bàn phím/chuột để chống chặn bot và không làm đơ giao diện Electron.
  - Bắt Base64 âm thanh trực tiếp từ thẻ `<audio>` của AI Studio và ghi thành file `.wav` vào thư mục tập podcast.
- **Electron Security (Mục 7 `design.md`):**
  - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
  - Giao tiếp giữa UI và Main Process hoàn toàn qua Preload `contextBridge` và IPC có kiểm tra dữ liệu.

- **5 Mẫu Thiết Kế Ổn Định Bắt Buộc (Theo Mục 10 `design.md`):**
  1. **PowerSaveBlocker:** Bắt buộc kích hoạt `powerSaveBlocker.start(prevent-app-suspension)` khi đang chạy batch sinh audio để ngăn macOS sleep/App Nap làm đứt CDP WebSocket.
  2. **Atomic File System:** Mọi file JSON, cấu hình, và phụ đề CapCut bắt buộc dùng `writePrivateFileAtomic` (ghi `.tmp` -> `fsync` -> `rename`) để chống hỏng file khi sập nguồn.
  3. **AbortController:** Truyền `AbortSignal` xuyên suốt mọi hàm tự động hoá Playwright để nút "Dừng khẩn cấp" ngắt ngay lập tức, không để lại tiến trình ma chạy ngầm.
  4. **Activity Logs & Trace:** Thu thập `TraceSpan` cho từng chunk để hiển thị trên UI giúp người dùng tự giám sát và chẩn đoán lỗi không cần mở F12 DevTools.
  5. **Window State Persistence:** Ghi nhớ vị trí `{ x, y, width, height }` và kiểm tra an toàn đa màn hình khi khởi động.
- **Audio Processing & Storage:**
  - Ưu tiên ghép WAV bằng Native Buffer Node.js (`NativeWavConcatenator`), không bắt buộc phụ thuộc vào FFmpeg hệ thống.
  - Lưu trữ Episode và Chunk theo mô hình Atomic JSON File (`episodes/{episodeId}/episode.json`). Hỗ trợ phục hồi khi app đóng đột ngột (Crash Resilience).

---

## 4. QUY TRÌNH 4 BƯỚC KHI TRIỂN KHAI

1. **Bước 1 - Đối chiếu nguồn & Design.md:** Đọc đúng file tham khảo logic cũ và đối chiếu chuẩn giao diện/kiến trúc trong `design.md` trước khi viết code.
2. **Bước 2 - Viết Logic & Unit Test:** Đảm bảo hàm xử lý dữ liệu độc lập với giao diện và có test kiểm chứng.
3. **Bước 3 - Tích hợp IPC & Giao diện Chuẩn:** Kết nối Main process với Renderer qua hợp đồng API rõ ràng; áp dụng chuẩn CSS tokens và UI component từ `design.md`.
4. **Bước 4 - Kiểm tra chạy thực tế:** Kiểm tra cú pháp (`node -c <file>`) và chạy thử nghiệm trực tiếp trước khi báo cáo kết quả.
