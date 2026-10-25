# AI Agent Operating Protocol: Daily Podcast Studio

- ưu tiên viết ngắn gọn không phải lúc nào cũng check nhiều trường hợp nếu không chắc chắn, code ít nhưng chất lượng. 
- nếu không hiểu hoặc thiếu thông tin thì hỏi tôi luôn, vì tôi là dân lập trình, không viết dài dòng , sau này khó maintain nhé.
- không sợ sai mà check nhiều nhé, có gì cứ hỏi tôi nhé.
- luôn brainstorm với tôi trước khi làm nhé.

---

## 2. Hàng Rào Bảo Vệ (Strict Guardrails - CẤM TUYỆT ĐỐI)

| # | Hành vi bị CẤM | Quy định thay thế chuẩn |
|---|---|---|
| 1 | **CẤM icon lấp lánh `✨` & ngôn ngữ ma mị "AI Magic"** | Dùng nhãn kỹ thuật chính xác và biểu tượng Lucide: `⚙`, `⏱️`, `⎘`, `▶`, `✂`, `🔀`, `⚡` |
| 2 | **CẤM Emoji hoạt hình của hệ điều hành (`🎙️`, `📝`, `💾`, `🗑️`...)** | 100% sử dụng hệ thống vector Lucide Icons nét mảnh cơ học (`stroke="currentColor"`, nét `1.75px - 2px`) |
| 3 | **CẤM màu Neon rực rỡ, gradient tím hồng kiểu Tailwind SaaS rẻ tiền** | Tuân thủ bảng màu Calm Tech & OLED Dark: Than chì phay xước, Giấy mộc, điểm nhấn Đất nung Terracotta (`#C25E2E`) hoặc Hổ phách Amber (`#D97736`) |
| 4 | **CẤM nút bấm màu đen thô cứng (`#000000`)** | Nút Primary bắt buộc dùng màu nhấn Đất nung / Amber; Nút Secondary dùng nền kim loại tối viền chì mảnh; Nút Danger dùng đỏ gạch nung |
| 5 | **CẤM Modal chồng Modal & Full-screen Spinner** | Dùng Inline Status Badges (`⏳ Đang render đợt 3/10`), chấm trạng thái nhịp thở (`.state-dot.is-busy`), hoặc Toast tone-on-tone |
| 6 | **CẤM Inline Styles trong JSX Component** | 100% sử dụng CSS tokens và class ngữ nghĩa định nghĩa tập trung trong `tokens.css` và `styles.css` |
| 7 | **CẤM ghi đè file trực tiếp không an toàn (`fs.writeFile`)** | 100% file cấu hình, meta tập, và audio chunk phải qua `writeAtomicJson` / ghi file tạm `.tmp` rồi `atomic rename` ([atomic-file.cjs](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/atomic-file.cjs)) |
| 8 | **CẤM `alert()` / `confirm()` chặn Main Process hoặc Renderer Thread** | Dùng Toast notification không chặn hoặc Custom Dialog dạng Promise giải phóng luồng |
| 9 | **CẤM dùng `webContents.executeJavaScript` cho luồng automation phức tạp** | 100% tác vụ điều khiển Google AI Studio bắt buộc đi qua kết nối CDP Playwright (`connectOverCDP`) |
| 10 | **CẤM bỏ quên hàm dọn dẹp listener IPC & Observer (`destroy` / `cleanup`)** | Mọi listener IPC, `ResizeObserver`, `setInterval` trong React `useEffect` bắt buộc trả về hàm cleanup giải phóng bộ nhớ |
