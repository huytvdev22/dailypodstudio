# BẢN THIẾT KẾ KIẾN TRÚC & HỆ THỐNG GIAO DIỆN (DESIGN SYSTEM)
## ELECTRON DESKTOP APP CHO DAILY PODCAST STUDIO

> **Dự án:** Daily Podcast Studio - Trạm Tự Động Hóa & Sản Xuất Podcast Đa Luồng (Electron + React 19 + TypeScript + Playwright CDP Bridge)  
> **Trường phái:** Calm Technology & Physical Craftsmanship (Thiết bị phòng thu âm thanh cơ khí & đo lường chính xác, cảm hứng từ Dieter Rams/Braun, Teenage Engineering Pocket Operator và Field Notes)  
> **Mục tiêu:** Thiết lập quy chuẩn kiến trúc và hệ thống thiết kế độc bản; loại bỏ triệt để lối mòn công nghiệp vô hồn ("AI Slop / SaaS Cliché"); kết hợp trải nghiệm phần cứng xúc giác với kiến trúc tự động hóa Playwright CDP bền bỉ.

---

## MỤC LỤC
1. [Triết Lý Cốt Lõi: The Anti-Generic AI & Studio Instrument](#1-triết-lý-cốt-lõi-the-anti-generic-ai--studio-instrument)
2. [Hàng Rào Bảo Vệ (Strict Guardrails - CẤM TUYỆT ĐỐI)](#2-hàng-rào-bảo-vệ-strict-guardrails---cấm-tuyệt-đối)
3. [Bảng Màu Vật Liệu & Chiều Sâu Xúc Giác (Tactile Materiality)](#3-bảng-màu-vật-liệu--chiều-sâu-xúc-giác-tactile-materiality)
4. [Hệ Thống Design Tokens (CSS Variables)](#4-hệ-thống-design-tokens-css-variables)
5. [Typography, Tabular Numerics & Phản Hồi Xúc Giác (Haptics)](#5-typography-tabular-numerics--phản-hồi-xúc-giác-haptics)
6. [Hệ Thống Icon Vector Kỹ Thuật (Lucide Technical Vector System)](#6-hệ-thống-icon-vector-kỹ-thuật-lucide-technical-vector-system)
7. [Quy Chuẩn Linh Kiện Giao Diện (Component Specifications)](#7-quy-chuẩn-linh-kiện-giao-diện-component-specifications)
8. [Kiến Trúc Window Chrome & Trải Nghiệm Native Desktop](#8-kiến-trúc-window-chrome--trải-nghiệm-native-desktop)
9. [Cấu Trúc Giao Diện Shell (Layout & Navigation Shell)](#9-cấu-trúc-giao-diện-shell-layout--navigation-shell)
10. [Kiến Trúc Tự Động Hóa Hoàn Toàn: Playwright-Core + WebContentsView (CDP Bridge)](#10-kiến-trúc-tự-động-hóa-hoàn-toàn-playwright-core--webcontentsview-cdp-bridge)
11. [Kiến Trúc IPC & Security Bridge (Main - Preload - Renderer)](#11-kiến-trúc-ipc--security-bridge-main---preload---renderer)
12. [Áp Dụng Cụ Thể Cho 5 Trạm Làm Việc Daily Podcast Studio](#12-áp-dụng-cụ-thể-cho-5-trạm-làm-việc-daily-podcast-studio)
13. [Cấu Trúc Thư Mục Dự Án (Project Structure)](#13-cấu-trúc-thư-mục-dự-án-project-structure)
14. [Năm Mẫu Thiết Kế Ổn Định Cao Cấp (Engineering Resilience Patterns)](#14-năm-mẫu-thiết-kế-ổn-định-cao-cấp-engineering-resilience-patterns)
15. [Checklist Kiểm Duyệt Thiết Kế (Design Review Checklist)](#15-checklist-kiểm-duyệt-thiết-kế-design-review-checklist)

---

## 1. TRIẾT LÝ CỐT LÕI: THE ANTI-GENERIC AI & STUDIO INSTRUMENT

Phần lớn các ứng dụng AI hiện nay mắc phải căn bệnh "đồng phục vô hồn": dải màu tím/hồng neon chói lóa, thẻ bo tròn đổ bóng mờ mịt, vòng xoay loading quay vô tận và icon lấp lánh `✨` giả tạo.

**Daily Podcast Studio** từ chối đi theo lối mòn đó. Ứng dụng được thiết kế như một **công cụ phòng thu vật lý có chủ đích (Intentional, Physical & Crafted Studio Instrument)**:

- **Thiết bị phòng thu chính xác (Precision Audio Instrument):** Lấy cảm hứng từ thiết bị âm thanh Teenage Engineering (Pocket Operator), máy tính cơ khí Braun (Dieter Rams) và sổ tay bỏ túi Field Notes. Giao diện đầm đặc, tin cậy, sắc nét, mô phỏng mặt kim loại than chì phay xước và mực in carbon.
- **Calm Technology (Công nghệ Êm dịu):** Vô hình khi người dùng cần tập trung duyệt kịch bản và nghe kiểm âm; hiện diện đĩnh đạc, chắc chắn khi kích hoạt luồng tự động hoá. Không popup giật gân, không banner thừa, không animation giật cục làm gián đoạn dòng làm việc.
- **Trung thực kỹ thuật (Technical Honesty):**
  - AI là động cơ tính toán ngôn ngữ và tổng hợp âm thanh, không phải trò ảo thuật.
  - Phơi bày trạng thái chân thực: hiển thị rõ tiến độ từng chunk, luồng worker pool, thời gian render thực tế (ms) và dung lượng file WAV.

---

## 2. HÀNG RÀO BẢO VỆ (STRICT GUARDRAILS - CẤM TUYỆT ĐỐI)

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

---

## 3. BẢNG MÀU VẬT LIỆU & CHIỀU SÂU XÚC GIÁC (TACTILE MATERIALITY)

Thay vì màu xám lạnh vô hồn và hiệu ứng kính mờ loang lổ, giao diện mô phỏng vật liệu phòng thu tự nhiên: **Kim loại than chì phay xước (Brushed Graphite)**, **Phiến gốm tối**, và **Mực carbon đậm**.

```
┌────────────────────────────────────────────────────────────────────────┐
│                      STUDIO DARK PALETTE (BRUSHED GRAPHITE)            │
├─────────────┬─────────────┬─────────────┬──────────────┬───────────────┤
│  Canvas     │  Surface    │  Hairline   │  Bone White  │  Warm Amber   │
│  #141517    │  #1D1F22    │  #2E3238    │  #EDEDEC     │  #D97736       │
└─────────────┴─────────────┴─────────────┴──────────────┴───────────────┘
```

### 3.1. Bảng Màu Ngữ Nghĩa Chi Tiết (Semantic Palette)

| Token Semantic | Giá Trị Hex / RGB | Mục Đích Sử Dụng |
| :--- | :--- | :--- |
| `--color-canvas` | `#141517` | Nền sâu khung ứng dụng (OLED Slate) |
| `--color-surface` | `#1D1F22` | Nền ô input, thẻ nội dung chunk, panel trạm |
| `--color-surface-alt` | `#26292E` | Header trạm, dropdown item hover, toolbar |
| `--color-border` | `#2E3238` | Đường phân cách hairline 1px, viền card |
| `--color-border-subtle` | `#25282D` | Viền thẻ phụ, viền input phụ |
| `--color-text-primary` | `#EDEDEC` | Tiêu đề, văn bản kịch bản, nhãn quan trọng |
| `--color-text-muted` | `#8E929A` | Nhãn phụ, placeholder, counters, thời lượng ms |
| `--color-accent` | `#D97736` | Nút Primary, tiến trình đang chạy, focus ring |
| `--color-success` | `#40916C` | Lục trầm cơ học: Chunk hoàn thành, file đã lưu |
| `--color-warning` | `#D97706` | Vàng thau cổ: Cảnh báo quá giới hạn ký tự, timeout |
| `--color-danger` | `#C94A4A` | Đỏ gạch nung: Dừng khẩn cấp, lỗi API, xóa file |

### 3.2. Chiều Sâu Xúc Giác (Tactile Depth)
- **Hairline Separation:** 100% phân chia không gian bằng đường viền siêu mảnh `1px solid var(--color-border)` thay vì đổ bóng quá dày.
- **Natural Dual Shadow:** Đổ bóng mô phỏng ánh sáng vật lý tự nhiên:
  ```css
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.24), 0 8px 24px -4px rgba(0, 0, 0, 0.32);
  ```
- **Không bóng gương (No Glossy Blur):** Khung làm việc cho cảm giác đầm chắc như phiến nhôm anot hóa (anodized aluminum), không dùng hiệu ứng blur loang màu rẻ tiền.

---

## 4. HỆ THỐNG DESIGN TOKENS (CSS VARIABLES)

Định nghĩa chuẩn trong file [src/tokens.css](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/src/tokens.css):

```css
:root {
  color-scheme: dark;

  /* Nền vật lý (Physical Surfaces) */
  --color-canvas: #141517;
  --color-surface: #1D1F22;
  --color-surface-alt: #26292E;
  --color-surface-elevated: #282828;
  --color-surface-control: rgb(255 255 255 / 3%);
  --color-surface-control-hover: rgb(255 255 255 / 7%);
  --color-surface-control-active: rgb(255 255 255 / 10%);

  /* Đường viền cơ học (Hairline Borders) */
  --color-border: #2E3238;
  --color-border-subtle: #25282D;
  --color-border-heavy: rgb(255 255 255 / 16%);
  --color-border-focus: #D97736;

  /* Phân cấp văn bản (Typography Colors) */
  --color-text-primary: #EDEDEC;
  --color-text-secondary: rgb(255 255 255 / 70%);
  --color-text-muted: #8E929A;
  --color-text-disabled: rgb(255 255 255 / 32%);

  /* Điểm nhấn & Trạng thái vật lý */
  --color-accent: #D97736;       /* Hổ phách ấm (Warm Amber) */
  --color-accent-hover: #c26727;
  --color-success: #40916C;      /* Lục trầm cơ học */
  --color-warning: #D97706;      /* Vàng thau cổ */
  --color-danger: #C94A4A;       /* Đỏ gạch nung */

  /* Phông chữ & Kích thước */
  --font-ui: "OpenAI Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
  --font-mono: "JetBrains Mono", "SF Mono", Menlo, Consolas, monospace;
  --text-xs: 11px;
  --text-sm: 12px;
  --text-base: 14px;
  --text-lg: 16px;
  --text-title: 20px;

  /* Kích thước khối (Dimensions) */
  --height-titlebar: 46px;
  --height-row: 32px;
  --height-control: 32px;
  --sidebar-width: 252px;

  /* Độ bo góc công thái học (Border Radius) */
  --radius-xs: 4px;
  --radius-sm: 7px;
  --radius-md: 10px;
  --radius-lg: 14px;
  --radius-round: 9999px;

  /* Hiệu ứng chuyển động vi mô (Micro-motion) */
  --ease-enter: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --duration-micro: 140ms;
  --duration-panel: 250ms;
}
```

---

## 5. TYPOGRAPHY, TABULAR NUMERICS & PHẢN HỒI XÚC GIÁC (HAPTICS)

### 5.1. Cặp Font Chữ Có Chủ Đích (Editorial Type Pairing)
- **Primary UI Sans-serif:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI"`. Dùng cho nhãn, tiêu đề, nút bấm với khoảng cách chữ mở, dễ đọc ở kích thước vi mô `11px - 14px`.
- **Technical & Data Monospace:** `"JetBrains Mono", "SF Mono", Consolas, monospace`. Bắt buộc dùng cho số thứ tự chunk, đếm ký tự, thời lượng timeline audio WAV, mã kịch bản và timestamp SRT.

### 5.2. Bắt Buộc Tabular Numerics (`tabular-nums`)
Mọi trường hiển thị số liệu động (bộ đếm chunk `4/18`, đếm ký tự `385 / 500`, timeline sóng âm `00:01:23.450`, dung lượng file `5.43 MB`) **bắt buộc áp dụng thuộc tính CSS:**
```css
font-variant-numeric: tabular-nums;
```
Điều này đảm bảo các con số có bề rộng bằng nhau, triệt tiêu hiện tượng co giật layout khi số nhảy liên tục trong quá trình render tự động.

### 5.3. Phản Hồi Xúc Giác Vi Mô (Haptic Feedback)
Tận dụng API xúc giác native `navigator.vibrate` trên các trackpad Force Touch (macOS) hoặc màn hình cảm ứng:
- **Micro-tick (Bấm nút, gạt switch, chọn tab trạm):** Rung siêu nhẹ `8ms`.
- **Hoàn thành mẻ render tập:** Rung nhịp đôi nhẹ nhàng `[12ms, 30ms, 12ms]`.
- **Cảnh báo lỗi / Dừng khẩn cấp:** Rung dứt khoát `[30ms, 50ms, 30ms]`.

---

## 6. HỆ THỐNG ICON VECTOR KỸ THUẬT (LUCIDE TECHNICAL VECTOR SYSTEM)

Toàn bộ icon trong ứng dụng được quản lý qua helper vector SVG độc lập, loại bỏ 100% emoji hệ điều hành và ký tự Unicode thô:

### 6.1. Quy Chuẩn Thẻ SVG
- Thuộc tính bắt buộc: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.8"`, `stroke-linecap="round"`, `stroke-linejoin="round"`.
- Kế thừa màu chữ cha qua `currentColor`.

### 6.2. Bảng Ánh Xạ Vector Chuẩn Cho Daily Podcast Studio

| Thao Tác / Trạm | Icon Vector Chuẩn | Ngữ Cảnh Sử Dụng |
| :--- | :--- | :--- |
| **Trạm 1: Kịch Bản** | `file-text` / `sparkle-free pencil` | Trạm soạn thảo kịch bản, nạp prompt Gemini |
| **Trạm 2: Chunker** | `scissors` | Tự động chia nhỏ câu thoại tiếng Trung |
| **Trạm 3: AI Studio** | `cpu` / `play` / `square` | Điều khiển tự động hoá, chạy mẻ render batch, dừng khẩn cấp |
| **Trạm 4: CapCut** | `subtitles` / `file-code` | Bóc tách draft_info.json, xuất file SRT |
| **Trạm 5: Reviewer** | `headphones` / `volume-2` | Kiểm âm, phát sóng âm thanh, đồng bộ Pinyin |
| **Quản lý Tập** | `folder` / `archive` / `download` | Mở thư mục chứa file WAV, xuất zip |
| **Xử lý Dữ liệu** | `copy` / `rotate-ccw` / `trash-2` | Sao chép Base64, thử lại chunk lỗi, xóa tập |
| **Hệ thống** | `settings` / `activity` / `shield` | Cài đặt voice, xem nhật ký TraceExplorer, trạng thái chống sleep |

---

## 7. QUY CHUẨN LINH KIỆN GIAO DIỆN (COMPONENT SPECIFICATIONS)

### 7.1. Hệ Thống Nút Bấm Cơ Học (Button System)
- **Kích thước chuẩn:** Chiều cao `32px`, padding `0 14px`, bo góc `7px`, font-size `12.5px`, font-weight `600`.
- **Hiệu ứng cơ học khi bấm:** `active:scale-[0.98]` kết hợp haptic rung vi mô `8ms`.
- **Phân loại màu nút:**
  - **Nút Primary (`.button-primary`):** Nền màu nhấn **Đất nung / Hổ phách** (`#D97736`). Nổi bật, đầm chắc, chỉ dùng cho hành động chính (Bắt đầu render, Tạo kịch bản, Hợp nhất WAV).
  - **Nút Secondary (`.button-secondary`):** Nền kim loại tối (`var(--color-surface)`), viền hairline (`var(--color-border)`), chữ trắng xương (`var(--color-text-primary)`).
  - **Nút Danger (`.button-danger`):** Nền đỏ gạch nung (`var(--color-danger)`), chữ trắng, dùng cho nút Dừng khẩn cấp mẻ chạy.
  - **Nút Ghost / Icon Action:** Nền trong suốt, hover hiện nền xước nhẹ `var(--color-surface-alt)`.

### 7.2. Thẻ Khối Nội Dung (Cards & Sections)
- Sử dụng màu nền `var(--color-surface)` kết hợp đường viền hairline `1px solid var(--color-border)` và bo góc `10px`.
- Không lồng quá 2 cấp thẻ (tránh ngột ngạt hộp trong hộp).
- Khung hiển thị chunk: Có đường viền bên trái đánh dấu màu giọng đọc (Slot 1: Blue, Slot 2: Green).

### 7.3. Huy Hiệu Trạng Thái (Tone-on-Tone Status Badges)
Áp dụng kỹ thuật nhuộm màu dịu mắt (Tone-on-Tone Tinting):
- **Running / Rendering:** Nền `rgb(217 119 54 / 14%)`, viền `rgb(217 119 54 / 30%)`, chữ `--color-accent` kèm hiệu ứng thở `statePulse`.
- **Completed / Ready:** Nền `rgb(64 145 108 / 14%)`, viền `rgb(64 145 108 / 30%)`, chữ `--color-success`.
- **Warning / OverLimit:** Nền `rgb(217 119 6 / 14%)`, viền `rgb(217 119 6 / 30%)`, chữ `--color-warning`.
- **Error / Stopped:** Nền `rgb(201 74 74 / 14%)`, viền `rgb(201 74 74 / 30%)`, chữ `--color-danger`.

### 7.4. Hộp Thông Báo Thẻ Phần Cứng (Hardware Card Toast Notifications)
- **Vị trí neo:** Góc trên bên phải viewport (`top: 56px; right: 20px;`), không che khuất titlebar và nút điều khiển.
- **Quy cách hình học:** Chiều rộng `340px - 440px`, padding `14px 16px`, bo góc `12px`, đổ bóng sâu 3 tầng vật lý.
- **Khối bọc icon cơ học:** Kích thước `32x32px`, bo góc `8px`, hiển thị vector Lucide tương ứng.
- **Tự động khử trùng lặp (Deduplication):** Không hiện liên tiếp các thông báo giống hệt nhau.

---

## 8. KIẾN TRÚC WINDOW CHROME & TRẢI NGHIỆM NATIVE DESKTOP

### 8.1. Cấu hình Cửa sổ trong Electron Main ([electron/main.cjs](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/main.cjs))
Cửa sổ chính được thiết kế không viền (**Frameless Window**), hỗ trợ hiệu ứng kính mờ nền sâu native trên macOS:

```javascript
const isMac = process.platform === "darwin";

const mainWindow = new BrowserWindow({
  ...initialBounds,
  minWidth: 980,
  minHeight: 640,
  title: "Daily Podcast Studio",
  show: false,
  backgroundColor: isMac ? "#00000000" : "#141517",
  titleBarStyle: isMac ? "hiddenInset" : "hidden",
  transparent: isMac,
  ...(isMac
    ? {
        trafficLightPosition: { x: 16, y: 17 }, // Căn chỉnh nút tròn đỏ/vàng/xanh chuẩn macOS
        vibrancy: "under-window",               // Hiệu ứng kính mờ nền sâu
        visualEffectState: "active",
      }
    : {
        titleBarOverlay: {
          color: "#141517",
          symbolColor: "#a8a8a8",
          height: 46,
        },
      }),
  webPreferences: {
    preload: path.join(__dirname, "preload.cjs"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  },
});
```

### 8.2. Quy Tắc CSS Vùng Kéo Thả (Drag Region)
```css
.draggable {
  -webkit-app-region: drag;
}

.no-drag,
.no-drag * {
  -webkit-app-region: no-drag;
}

.app-titlebar {
  position: fixed;
  z-index: 100;
  top: 0;
  left: 0;
  display: flex;
  width: 100%;
  height: var(--height-titlebar);
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  background: rgb(20 21 23 / 85%);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border-bottom: 1px solid var(--color-border);
  user-select: none;
}

/* Khoảng đệm tránh đè lên nút Traffic Lights trên macOS */
.titlebar-left {
  position: absolute;
  top: 0;
  left: 76px;
  display: flex;
  height: 100%;
  align-items: center;
  gap: 8px;
}
```

---

## 9. CẤU TRÚC GIAO DIỆN SHELL (LAYOUT & NAVIGATION SHELL)

Bố cục ứng dụng chia thành 2 phần chính: **Thanh Điều Hướng (App Sidebar - 252px)** và **Vùng Trạm Làm Việc (Workspace Surface)**:

```
+--------------------------------------------------------------------------------+
| [macOS Traffic] [Toggle]  Daily Podcast Studio                   [Google Sync] | <-- Titlebar (46px)
+------------------------+-------------------------------------------------------+
|  SIDEBAR (252px)       |  WORKSPACE SURFACE                                    |
|                        |                                                       |
|  [Logo & Identity]     |  [Action Bar / Top Status Header]                     |
|  --------------------  |  ---------------------------------------------------  |
|  QUY TRÌNH SẢN XUẤT    |                                                       |
|  1. Kịch bản           |  [Nội dung của Trạm đang chọn]                        |
|  2. Chia câu (Chunker) |                                                       |
|  3. Sinh Audio (AI)    |  - Chunker Editor / Embedded AI Studio / Reviewer     |
|  4. CapCut Subtitles   |                                                       |
|  5. Nghe thử (Review)  |                                                       |
|                        |                                                       |
|  --------------------  |                                                       |
|  HỆ THỐNG              |                                                       |
|  - Cài đặt & Voice     |                                                       |
|  - Lịch sử Tập         |                                                       |
|  --------------------  |                                                       |
|  [Footer: Sync Status] |                                                       |
+------------------------+-------------------------------------------------------+
```

---

## 10. KIẾN TRÚC TỰ ĐỘNG HÓA HOÀN TOÀN: PLAYWRIGHT-CORE + WEBCONTENTSVIEW (CDP BRIDGE)

> **QUYẾT ĐỊNH KIẾN TRÚC BẮT BUỘC:** Để đạt mục tiêu **tự động hóa 100% không người trực (Unattended Automation)** và không lo bị Google chặn bot, dự án **BẮT BUỘC sử dụng `playwright-core` kết nối qua Chrome DevTools Protocol (CDP)** vào Chromium native của Electron.
> **TUYỆT ĐỐI KHÔNG DÙNG:** `webContents.executeJavaScript()` hay click tọa độ thô sơ cho các luồng automation AI Studio.

### 10.1. Mở Cổng CDP & Chế Độ Anti-Bot ([electron/main.cjs](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/main.cjs))
```javascript
const CDP_PORT = 9225; // Cổng 9225 tránh xung đột với Chrome 9222
app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
app.commandLine.appendSwitch('remote-debugging-port', String(CDP_PORT));

// Cờ Anti-bot Stealth
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
app.commandLine.appendSwitch('disable-infobars');
```

### 10.2. Worker Pool Đa Luồng Song Song ([electron/ai-studio-host.cjs](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/ai-studio-host.cjs))
- Khởi tạo 3 Worker song song kết nối qua CDP.
- Mỗi Worker chịu trách nhiệm: Nạp văn bản kịch bản, cấu hình giọng đọc Slot 0 & Slot 1, bấm Run, lắng nghe sự kiện sinh thẻ `<audio>`, bắt trực tiếp Base64 buffer, tự động click Pause và lưu file `.wav`.

---

## 11. KIẾN TRÚC IPC & SECURITY BRIDGE (MAIN - PRELOAD - RENDERER)

Tuân thủ nghiêm ngặt mô hình bảo mật Electron: **Không bật NodeIntegration trong Renderer**, toàn bộ giao tiếp đi qua **`contextBridge`** trong [preload.cjs](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/preload.cjs).

### 11.1. Cấu Trúc API Rõ Ràng ([src/types.ts](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/src/types.ts))
Mọi hàm IPC đều được bọc Promise và định nghĩa TypeScript Interface rõ ràng:
- `startAiStudioBatch(options)`: Kích hoạt mẻ render tự động.
- `stopAiStudioBatch()`: Ngắt toàn bộ worker ngay lập tức.
- `mergeWavChunks(options)`: Ráp nối danh sách chunk `.wav` thành tập hoàn chỉnh.
- `parseCapcutDraft(draftJson)`: Bóc tách phụ đề từ file JSON của CapCut.

### 11.2. Ghi File Bất Biến Chống Hỏng Dữ Liệu ([electron/atomic-file.cjs](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/atomic-file.cjs))
Mọi thao tác ghi danh sách chunk, cấu hình, và metadata tập **bắt buộc ghi qua file tạm `.tmp` rồi atomic rename** để tránh corrupt dữ liệu khi sập nguồn:

```javascript
function writePrivateFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  
  const tempPath = `${targetPath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const fd = fs.openSync(tempPath, "w", 0o600);
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd); // Đẩy dữ liệu thực tế từ buffer RAM xuống đĩa cứng
  } finally {
    fs.closeSync(fd);
  }
  
  fs.renameSync(tempPath, targetPath); // Atomic ở cấp độ OS Kernel
}
```

---

## 12. ÁP DỤNG CỤ THỂ CHO 5 TRẠM LÀM VIỆC DAILY PODCAST STUDIO

### Trạm 1: Tạo & Đồng Bộ Kịch Bản (Script Surface)
- View: `Surface: "scripts"`.
- Thành phần: Khung nhập chủ đề, chọn kênh (`CDP / JDP / SPD`), nút `Tạo Kịch Bản Gemini` (Primary màu Amber `#D97736`), Script Viewer phân màu hai nhân vật đối thoại (Slot 1: Electric Blue, Slot 2: Mint Green).

### Trạm 2: Chia Nhỏ Văn Bản (Text Chunker Surface)
- View: `Surface: "chunker"`.
- Thành phần: Bộ đếm tổng ký tự (`tabular-nums`), quy tắc regex chuẩn hóa dấu câu tiếng Trung (`。？！“”`), cảnh báo chunk quá 500 ký tự (`.badge-warning`), danh sách thẻ chunk có thể chỉnh sửa trực tiếp.

### Trạm 3: Sinh Audio AI Studio (Automation Surface)
- View: `Surface: "ai-studio"`.
- Thành phần: Thanh trạng thái Worker Pool (tiến độ hoàn thành `Chunk 5/18 - 28%`), nút `Bắt đầu Render` (Primary Amber), nút `Dừng Khẩn Cấp` (Danger đỏ gạch nung), khung WebContentsView hiển thị AI Studio để giám sát trực tiếp.

### Trạm 4: CapCut Parser & Xuất Phụ Đề (CapCut Surface)
- View: `Surface: "capcut"`.
- Thành phần: Khung kéo thả file `draft_info.json` với viền nét đứt hairline, bảng phụ đề bóc tách (Start Time, End Time, Text, Duration), nút xuất file `capcut_subtitles_phrase.srt` và `capcut_subtitles_word.srt`.

### Trạm 5: Nghe Thử & Bàn Giao (Audio Reviewer Surface)
- View: `Surface: "review"`.
- Thành phần: Trình phát âm thanh native, thanh trượt thời gian chính xác, nút Play/Pause cơ học, bộ đếm thời lượng `tabular-nums`, hiển thị lời thoại Hán tự kèm phiên âm Pinyin màu hổ phách nhạt (`#ffd35c`).

---

## 13. CẤU TRÚC THƯ MỤC DỰ ÁN (PROJECT STRUCTURE)

```
1.dailypodcast-studio/
├── electron/
│   ├── main.cjs                 # Main process: Window chrome, CDP Port 9225, lifecycle
│   ├── preload.cjs              # Preload script bảo mật contextBridge
│   ├── ai-studio-host.cjs       # Quản lý WebContentsView & Worker Pool qua Playwright CDP
│   ├── power-controller.cjs     # Chống sleep hệ điều hành khi render batch
│   ├── atomic-file.cjs          # Tiện ích ghi file atomic an toàn tuyệt đối
│   ├── window-state.cjs         # Ghi nhớ vị trí & kích thước cửa sổ đa màn hình
│   ├── text-chunker.cjs         # Thuật toán bóc tách câu đối thoại tiếng Trung
│   ├── capcut-parser.cjs        # Parser trích xuất timeline phụ đề CapCut
│   ├── audio-merger.cjs         # Module ghép nối danh sách file WAV
│   └── firestore-sync.cjs       # Đồng bộ cấu hình & profile từ cloud
├── src/
│   ├── components/              # Các UI component cơ học tái sử dụng
│   │   ├── Titlebar.tsx         # Frameless window chrome chuẩn macOS
│   │   ├── Sidebar.tsx          # Navigation sidebar & status dots
│   │   ├── Button.tsx           # Button cơ học (Primary Amber, Secondary, Danger)
│   │   ├── StatusDot.tsx        # Ready / Busy / Error indicators
│   │   └── StudioBrowserHost.tsx# Container đồng bộ tọa độ WebContentsView
│   ├── surfaces/                # Màn hình của 5 Trạm làm việc
│   │   ├── ScriptSurface.tsx    # Trạm 1: Kịch bản
│   │   ├── ChunkerSurface.tsx   # Trạm 2: Chia nhỏ văn bản
│   │   ├── AiStudioSurface.tsx  # Trạm 3: Sinh Audio AI Studio
│   │   ├── CapCutSurface.tsx    # Trạm 4: Bóc tách CapCut
│   │   ├── ReviewSurface.tsx    # Trạm 5: Nghe thử & Pinyin
│   │   └── SettingsSurface.tsx  # Cài đặt profile & tài khoản
│   ├── tokens.css               # Hệ thống biến CSS (Design Tokens Calm Tech)
│   ├── styles.css               # CSS toàn cục, layout shell, reset
│   ├── types.ts                 # TypeScript interfaces toàn hệ thống
│   ├── App.tsx                  # Root component kết nối router & state
│   └── main.tsx                 # Entrypoint của React 19
├── package.json                 # Cấu hình dependency & build scripts
├── tsconfig.json                # TypeScript config
└── vite.config.ts               # Vite build config
```

---

## 14. NĂM MẪU THIẾT KẾ ỔN ĐỊNH CAO CẤP (ENGINEERING RESILIENCE PATTERNS)

### 14.1. Chống Ngủ Hệ Điều Hành Khi Render Batch (`powerSaveBlocker`)
Khi render mẻ 20 - 40 chunk (kéo dài 5 - 15 phút), macOS có thể chuyển sang App Nap hoặc System Sleep làm đứt kết nối CDP. Class [PodcastPowerController](file:///Users/huytv/IdeaProjects/1.dailypodcast-studio/electron/power-controller.cjs) tự động bật `prevent-app-suspension` khi bắt đầu mẻ chạy và nhả quyền khi hoàn thành.

### 14.2. Ghi File Bất Biến Chống Hỏng Dữ Liệu (`atomic-file.cjs`)
Toàn bộ file JSON và file `.wav` đều ghi qua file `.tmp` trước khi rename, đảm bảo không bao giờ xuất hiện file rỗng 0KB khi máy sập nguồn.

### 14.3. Cơ Chế Hủy Tác Vụ Triệt Để (`AbortController Chain`)
Khi người dùng bấm "Dừng khẩn cấp", tín hiệu abort được truyền tới toàn bộ Worker Pool, đóng ngay các tab phụ trợ và ngắt kết nối Playwright trong vài mili-giây, không để tồn tại tiến trình ma.

### 14.4. Bảng Ghi Nhận Vết Hoạt Động (Trace Activity Explorer)
Lưu lại lịch sử thực thi của từng chunk với các thông số: thời gian bắt đầu, thời lượng ms, số byte audio, và lỗi (nếu có) để người dùng theo dõi trực quan dạng waterfall.

### 14.5. Ghi Nhớ Trạng Thái Cửa Sổ Đa Màn Hình (`window-state.cjs`)
Lưu giữ tọa độ `x, y`, `width, height`, và tự động đưa cửa sổ về màn hình khả dụng nếu người dùng rút màn hình rời.

---

## 15. CHECKLIST KIỂM DUYỆT THIẾT KẾ (DESIGN REVIEW CHECKLIST)

Trước khi commit hoặc thêm mới bất kỳ Surface / Component nào vào Daily Podcast Studio:
- [ ] Có tồn tại bất kỳ icon lấp lánh `✨` hoặc ngôn ngữ ảo thuật "AI Magic" không? *(Nếu có $\rightarrow$ Loại bỏ ngay)*.
- [ ] 100% icon đã sử dụng vector Lucide chuẩn nét cơ học `1.8px` chưa? *(Không dùng emoji hệ điều hành)*.
- [ ] Nút bấm có loại bỏ màu đen thô cứng và chuyển sang Đất nung / Hổ phách (`#D97736`) chưa?
- [ ] Mọi trường số liệu (bộ đếm chunk, đếm ký tự, thời lượng audio, SRT) đã áp dụng `tabular-nums` và font monospace chưa?
- [ ] Có còn `style={{ ... }}` inline trong JSX không? *(Bắt buộc dùng tokens và class CSS tập trung)*.
- [ ] Mọi thao tác ghi file cấu hình / metadata đã dùng `writeAtomicJson` chưa?
- [ ] Khi bấm dừng mẻ chạy, toàn bộ luồng tự động hoá có dừng ngay lập tức không?
- [ ] Có bất kỳ `alert()` / `confirm()` nào chặn main thread không?
