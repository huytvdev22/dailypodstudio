# BẢN THIẾT KẾ KIẾN TRÚC & HỆ THỐNG GIAO DIỆN (DESIGN SYSTEM)
## ELECTRON DESKTOP APP CHO DAILY PODCAST STUDIO

> **Tài liệu tham chiếu thiết kế:** Trích xuất từ chuẩn kiến trúc và giao diện hiện đại của ứng dụng **Codex M365 Copilot Launcher** (Electron + React 19 + TypeScript + Motion + Custom Vanilla Design System).  
> **Mục tiêu:** Cung cấp đầy đủ nguyên lý thiết kế, mã nguồn design tokens, cấu trúc CSS, kiến trúc Electron main/preload/renderer và cách áp dụng chuẩn này vào ứng dụng **Daily Podcast Studio**.

---

## MỤC LỤC
1. [Triết lý Thiết kế & Ngôn ngữ Thị giác (Design Philosophy)](#1-triết-lý-thiết-kế--ngôn-ngữ-thị-giác)
2. [Hệ thống Design Tokens (CSS Variables)](#2-hệ-thống-design-tokens-css-variables)
3. [Kiến trúc Window Chrome & Trải nghiệm Native Desktop](#3-kiến-trúc-window-chrome--trải-nghiệm-native-desktop)
4. [Cấu trúc Giao diện Shell (Layout & Navigation Shell)](#4-cấu-trúc-giao-diện-shell-layout--navigation-shell)
5. [Bộ Thư viện Linh kiện Giao diện (UI Component Library)](#5-bộ-thư-viện-linh-kiện-giao-diện-ui-component-library)
6. [Kiến trúc Tích hợp WebContentsView (Embedded Automation Surface)](#6-kiến-trúc-tích-hợp-webcontentsview)
7. [Kiến trúc IPC & Security Bridge (Main - Preload - Renderer)](#7-kiến-trúc-ipc--security-bridge)
8. [Áp dụng Cụ thể cho 5 Trạm Làm Việc Daily Podcast Studio](#8-áp-dụng-cụ-thể-cho-5-trạm-làm-việc-daily-podcast-studio)
9. [Cấu trúc Thư mục & Thiết lập Khởi tạo Dự án (Project Scaffold)](#9-cấu-trúc-thư-mục--thiết-lập-khởi-tạo-dự-án)
10. [Năm Mẫu Thiết Kế Ổn Định Cao Cấp (Engineering Resilience Patterns)](#10-năm-mẫu-thiết-kế-ổn-định-cao-cấp-engineering-resilience-patterns)

---

## 1. TRIẾT LÝ THIẾT KẾ & NGÔN NGỮ THỊ GIÁC

### 1.1. Phong cách "Calm Tech" & Studio Dark Mode
- **Bảng màu OLED & Graphite sâu:** Nền tảng được xây dựng trên các sắc độ than chì (`#0d0d0d`, `#181818`, `#212121`, `#282828`) kết hợp hiệu ứng kính mờ sinh động (**Vibrancy/Backdrop Blur** chuẩn macOS).
- **Phân lớp chiều sâu (Elevation via Translucency):** Thay vì đổ bóng nặng nề, chiều sâu đạt được bằng các lớp phủ trắng trong suốt (`rgb(255 255 255 / 3% - 16%)`) tạo đường viền hairline 1px siêu mảnh, tinh tế và sang trọng.
- **Màu trạng thái phát quang (Vibrant Accents):**
  - **Electric Blue (`#339cff`):** Tương tác chính, focus ring, update badges.
  - **Mint Green (`#40c977`):** Trạng thái sẵn sàng (Ready), thao tác thành công.
  - **Coral Orange (`#ff8549`):** Đang xử lý (Busy/Running with pulse), cảnh báo.
  - **Crimson Red (`#ff6764`):** Lỗi (Error), thao tác nguy hiểm.

### 1.2. Chuyển động Vi mô & Phản hồi Tức thì (Micro-animations)
- Sử dụng hàm gia tốc mượt mà: `cubic-bezier(0.16, 1, 0.3, 1)` (Enter) và `cubic-bezier(0.4, 0, 1, 1)` (Exit).
- Thời gian phản hồi vi mô chuẩn: `140ms` cho hover/active, `300ms` cho chuyển đổi panel/tab.
- Đèn trạng thái có hiệu ứng thở nhịp nhàng (`statePulse`) khi tác vụ tự động đang chạy.

---

## 2. HỆ THỐNG DESIGN TOKENS (CSS VARIABLES)

Tạo file `src/tokens.css` làm nền tảng toàn bộ ứng dụng:

```css
:root {
  color-scheme: dark;

  /* Bảng màu gốc */
  --blue-100: #99ceff;
  --blue-200: #66b5ff;
  --blue-300: #339cff;
  --blue-900: #00284d;
  --gray-0: #ffffff;
  --gray-100: #ededed;
  --gray-300: #afafaf;
  --gray-500: #5d5d5d;
  --gray-600: #414141;
  --gray-750: #282828;
  --gray-800: #212121;
  --gray-900: #181818;
  --gray-1000: #0d0d0d;
  --green-300: #40c977;
  --orange-300: #ff8549;
  --red-300: #ff6764;
  --red-400: #fa423e;

  /* Phân lớp nền (Background Surfaces) */
  --color-background-surface-under: #000000;
  --color-background-surface: var(--gray-900);
  --color-background-sidebar: var(--gray-800);
  --color-background-elevated: var(--gray-750);
  --color-background-control: rgb(255 255 255 / 3%);
  --color-background-control-hover: rgb(255 255 255 / 7%);
  --color-background-control-active: rgb(255 255 255 / 10%);
  --color-background-button-secondary: rgb(255 255 255 / 5%);
  --color-background-button-secondary-hover: rgb(255 255 255 / 8%);
  
  /* Nền chỉ báo trạng thái */
  --color-background-status-success: rgb(4 184 76 / 16%);
  --color-background-status-warning: rgb(255 133 73 / 12%);
  --color-background-status-error: rgb(250 66 62 / 13%);

  /* Phân cấp màu chữ (Typography Colors) */
  --color-text-primary: var(--gray-0);
  --color-text-secondary: rgb(255 255 255 / 70%);
  --color-text-tertiary: rgb(255 255 255 / 50%);
  --color-text-disabled: rgb(255 255 255 / 32%);
  --color-text-accent: var(--blue-100);
  --color-text-success: var(--green-300);
  --color-text-warning: var(--orange-300);
  --color-text-error: var(--red-300);

  /* Màu Icon */
  --color-icon-primary: rgb(255 255 255 / 90%);
  --color-icon-secondary: rgb(255 255 255 / 70%);
  --color-icon-tertiary: rgb(255 255 255 / 50%);

  /* Đường viền (Borders & Outlines) */
  --color-border: rgb(255 255 255 / 8%);
  --color-border-light: rgb(255 255 255 / 4%);
  --color-border-heavy: rgb(255 255 255 / 16%);
  --color-border-focus: rgb(51 156 255 / 70%);

  /* Phông chữ & Kích thước */
  --font-ui: "OpenAI Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Hiragino Sans", "Segoe UI", sans-serif;
  --font-mono: ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, monospace;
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
  --content-width: 800px;

  /* Độ bo góc (Border Radius) */
  --radius-xs: 4px;
  --radius-sm: 7px;
  --radius-md: 10px;
  --radius-lg: 14px;
  --radius-round: 999px;

  /* Hiệu ứng chuyển động (Animation Easing & Durations) */
  --ease-enter: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --duration-micro: 140ms;
  --duration-panel: 300ms;
}
```

---

## 3. KIẾN TRÚC WINDOW CHROME & TRẢI NGHIỆM NATIVE DESKTOP

### 3.1. Cấu hình Cửa sổ trong Electron Main (`electron/main.cjs`)
Cửa sổ chính được thiết kế không viền (**Frameless Window**), hỗ trợ hiệu ứng bóng mờ acrylic native trên macOS và TitleBarOverlay trên Windows:

```javascript
const isMac = process.platform === "darwin";

const window = new BrowserWindow({
  width: 1280,
  height: 860,
  minWidth: 980,
  minHeight: 640,
  title: "Daily Podcast Studio",
  show: false,
  backgroundColor: isMac ? "#00000000" : "#181818",
  titleBarStyle: isMac ? "hiddenInset" : "hidden",
  transparent: isMac,
  ...(isMac
    ? {
        trafficLightPosition: { x: 16, y: 17 }, // Căn chỉnh nút tròn đỏ/vàng/xanh chuẩn macOS
        vibrancy: "under-window",               // Tạo hiệu ứng kính mờ nền sâu
        visualEffectState: "active",
      }
    : {
        titleBarOverlay: {
          color: "#181818",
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

### 3.2. Cấu trúc HTML Titlebar & Vùng Kéo Thả (Drag Region)
Titlebar tùy biến cố định ở đỉnh ứng dụng, cho phép kéo rê cửa sổ nhưng không làm mất tương tác của các nút bấm:

```html
<header className="app-titlebar draggable">
  <div className="titlebar-left no-drag">
    <!-- Nút toggle sidebar hoặc nút navigation nhanh -->
  </div>
  <div className="titlebar-center">
    <span className="app-title-text">Daily Podcast Studio</span>
  </div>
  <div className="titlebar-right no-drag">
    <!-- Trạng thái kết nối Google / Profile badge -->
  </div>
</header>
```

**Quy tắc CSS cho Window Chrome:**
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
  pointer-events: none;
  user-select: none;
}

/* Khoảng đệm để không chèn lên nút Traffic Lights trên macOS */
.titlebar-left {
  position: absolute;
  top: 0;
  left: 76px; /* Cách 76px trên macOS */
  display: flex;
  height: 100%;
  align-items: center;
  gap: 6px;
  pointer-events: auto;
}

/* Trên Windows / Linux: đẩy sát mép trái */
.app-root:not([data-platform="darwin"]) .titlebar-left {
  left: 12px;
}
```

---

## 4. CẤU TRÚC GIAO DIỆN SHELL (LAYOUT & NAVIGATION SHELL)

Bố cục ứng dụng chia thành 2 phần chính: **Thanh Điều hướng (App Sidebar)** và **Vùng Làm việc Chính (Workspace Surface)**.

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

### 4.1. Mã nguồn CSS Layout Shell
```css
.app-shell {
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: transparent;
}

/* Sidebar với kính mờ hiện đại */
.app-sidebar {
  position: relative;
  z-index: 1;
  flex: 0 0 var(--sidebar-width);
  height: 100%;
  background: rgb(33 33 33 / 78%);
  backdrop-filter: blur(28px) saturate(1.08);
  -webkit-backdrop-filter: blur(28px) saturate(1.08);
  border-right: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
  padding: calc(var(--height-titlebar) + 8px) 8px 8px;
}

/* Vùng làm việc chính */
.workspace {
  position: relative;
  z-index: 0;
  flex: 1;
  min-width: 0;
  height: 100%;
  padding-top: var(--height-titlebar);
  background: rgb(24 24 24 / 90%);
  backdrop-filter: blur(22px) saturate(1.04);
  -webkit-backdrop-filter: blur(22px) saturate(1.04);
  overflow-y: auto;
}
```

### 4.2. Thiết kế Mục Điều hướng (Sidebar Items & Groups)
```css
.sidebar-group {
  margin-top: 16px;
}

.sidebar-group h2 {
  margin: 0;
  padding: 0 10px 6px;
  color: var(--color-text-tertiary);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.sidebar-item {
  display: flex;
  width: 100%;
  height: var(--height-row);
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 13px;
  text-align: left;
  transition: all var(--duration-micro) ease;
}

.sidebar-item:hover {
  background: var(--color-background-control-hover);
  color: var(--color-text-primary);
}

.sidebar-item.is-active {
  background: var(--color-background-control-active);
  color: var(--color-text-primary);
  font-weight: 500;
}

/* Đèn trạng thái linh động */
.state-dot {
  width: 7px;
  height: 7px;
  border-radius: var(--radius-round);
  background: var(--color-text-disabled);
  flex-shrink: 0;
}

.state-dot.is-ready { background: var(--green-300); }
.state-dot.is-busy {
  background: var(--orange-300);
  animation: statePulse 1.3s ease-in-out infinite;
}
.state-dot.is-error { background: var(--red-300); }

@keyframes statePulse {
  0%, 100% { opacity: 0.4; }
  50% { opacity: 1; }
}
```

---

## 5. BỘ THƯ VIỆN LINH KIỆN GIAO DIỆN (UI COMPONENT LIBRARY)

### 5.1. Nút bấm (Button System)
Hệ thống nút phân cấp rõ ràng: **Primary**, **Secondary**, **Ghost/Icon**, và **Danger**.

```css
.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: var(--height-control);
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  transition: all var(--duration-micro) ease;
  border: 1px solid transparent;
}

/* Nút chính (Call to Action) */
.button-primary {
  background: var(--blue-300);
  color: #ffffff;
}
.button-primary:hover {
  background: #268ef0;
  box-shadow: 0 0 12px rgb(51 156 255 / 40%);
}

/* Nút phụ (Secondary) */
.button-secondary {
  background: var(--color-background-button-secondary);
  border-color: var(--color-border);
  color: var(--color-text-primary);
}
.button-secondary:hover {
  background: var(--color-background-button-secondary-hover);
  border-color: var(--color-border-heavy);
}

/* Nút Icon */
.icon-button {
  display: inline-grid;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-icon-secondary);
  place-items: center;
}
.icon-button:hover {
  background: var(--color-background-control-hover);
  color: var(--color-icon-primary);
}
```

### 5.2. Khối Thẻ Nội Dung (Card Surface) & Danh sách Dữ liệu
```css
.surface-card {
  background: var(--color-background-elevated);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 16px;
  transition: border-color var(--duration-micro) ease;
}

.surface-card:hover {
  border-color: var(--color-border-heavy);
}

.surface-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
```

### 5.3. Công tắc chuyển đổi (Switch Toggle)
```css
.switch {
  position: relative;
  display: inline-block;
  width: 38px;
  height: 22px;
}

.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.switch-slider {
  position: absolute;
  cursor: pointer;
  inset: 0;
  background-color: var(--gray-700);
  border-radius: 999px;
  transition: 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  border: 1px solid var(--color-border);
}

.switch-slider::before {
  position: absolute;
  content: "";
  height: 16px;
  width: 16px;
  left: 2px;
  bottom: 2px;
  background-color: white;
  border-radius: 50%;
  transition: 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.switch input:checked + .switch-slider {
  background-color: var(--blue-300);
}

.switch input:checked + .switch-slider::before {
  transform: translateX(16px);
}
```

### 5.4. Thanh cuộn siêu mảnh (Custom Minimal Scrollbars)
```css
* {
  scrollbar-color: rgb(255 255 255 / 16%) transparent;
  scrollbar-width: thin;
}

*::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

*::-webkit-scrollbar-track {
  background: transparent;
}

*::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: var(--radius-round);
  background: rgb(255 255 255 / 14%);
  background-clip: padding-box;
}

*::-webkit-scrollbar-thumb:hover {
  background: rgb(255 255 255 / 28%);
  background-clip: padding-box;
}
```

---

## 6. KIẾN TRÚC TỰ ĐỘNG HÓA HOÀN TOÀN: PLAYWRIGHT-CORE + WEBCONTENTSVIEW (CDP BRIDGE)

> **QUYẾT ĐỊNH KIẾN TRÚC BẮT BUỘC:** Để đạt mục tiêu **tự động hóa 100% (Fully Unattended Automation)** không cần con người can thiệp và không lo gãy DOM hay bị Google chặn bot, dự án **BẮT BUỘC sử dụng `playwright-core` kết nối qua CDP (Chrome DevTools Protocol)** vào chính Chromium native của Electron.
> **TUYỆT ĐỐI KHÔNG DÙNG:** `webContents.executeJavaScript()` hay click tọa độ thô sơ của Electron cho các luồng tự động hoá phức tạp.

### 6.1. Nguyên lý Hoạt động (Zero-Bloat CDP Architecture)
*Mã nguồn tham chiếu mở cổng CDP:* [`launcher/electron/main.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/main.cjs#L1118-L1119)
*Mã nguồn kết nối Playwright qua CDP:* [`src/launcher-browser-host.ts`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/src/launcher-browser-host.ts#L285-L305)
1. **Không tải thêm Chromium thừa:** Dự án chỉ cài `playwright-core` (chỉ chứa API, dung lượng nhẹ, không chứa bộ cài Chromium riêng).
2. **Electron mở cổng CDP:** Khi khởi động, Electron bật cờ `--remote-debugging-port` để mở cổng gỡ lỗi cục bộ trên `127.0.0.1`.
3. **WebContentsView làm bề mặt hiển thị:** Session đăng nhập Google được giữ trong phân vùng `persist:google-ai-studio`. Vị trí khung hiển thị trên màn hình được đồng bộ bằng `ResizeObserver` từ Renderer.
4. **Playwright kết nối qua CDP:** Module tự động hoá gọi `chromium.connectOverCDP()` để gắn trực tiếp vào tab Google AI Studio đang mở trong Electron.

```javascript
// electron/main.cjs - Mở cổng CDP khi Electron khởi động
const net = require("node:net");
const { app, BrowserWindow, WebContentsView } = require("electron");

function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

// Gắn cờ trước khi app ready
const cdpPort = 9222; // Hoặc tìm dynamic port
app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
app.commandLine.appendSwitch("remote-debugging-port", String(cdpPort));
```

```typescript
// src/services/ai-studio-automation.ts - Tự động hóa bằng Playwright-Core
import { chromium, type Browser, type Page } from "playwright-core";

export class AiStudioAutomationService {
  private browser: Browser | null = null;
  private page: Page | null = null;

  async connect(cdpEndpoint = "http://127.0.0.1:9222"): Promise<void> {
    // Kết nối thẳng vào Chromium native đang chạy của Electron
    this.browser = await chromium.connectOverCDP(cdpEndpoint);
    const contexts = this.browser.contexts();
    
    // Tìm đúng Page chứa Google AI Studio
    for (const context of contexts) {
      for (const p of context.pages()) {
        if (p.url().includes("aistudio.google.com")) {
          this.page = p;
          break;
        }
      }
    }
  }

  // Tự động hóa điền kịch bản & sinh Audio (Trusted Native Events & Auto-wait)
  async generateSpeech(chunk: { speaker: string; text: string; voice: string }): Promise<string> {
    if (!this.page) throw new Error("Chưa kết nối được với trang AI Studio");

    // 1. Chờ ô nhập liệu sẵn sàng (Tự động chờ, không lo lag mạng)
    const promptArea = this.page.locator("textarea[aria-label*=prompt], div[contenteditable=true]").first();
    await promptArea.waitFor({ state: "visible", timeout: 15_000 });

    // 2. Điền nội dung bằng sự kiện bàn phím native (Không bị chặn bot)
    await promptArea.click();
    await promptArea.fill(chunk.text);

    // 3. Chọn Voice tương ứng
    // ... logic chọn giọng đọc trong dropdown với auto-scroll ...

    // 4. Bấm Run và lắng nghe Response audio hoàn thành
    const runBtn = this.page.locator("button:has-text(Run)");
    await runBtn.click();

    // 5. Chờ thẻ <audio> render và trích xuất Base64 audio buffer
    const audioEl = this.page.locator("audio").first();
    await audioEl.waitFor({ state: "attached", timeout: 60_000 });
    
    const audioSrc = await audioEl.getAttribute("src");
    return audioSrc || "";
  }
}
```

### 6.2. Đo lường tọa độ trong React Renderer
```typescript
// src/components/StudioBrowserHost.tsx
import { useEffect, useRef } from "react";

export function StudioBrowserHost() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateBounds = () => {
      const rect = el.getBoundingClientRect();
      window.podcastStudioApi.setBrowserBounds({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    };

    const observer = new ResizeObserver(updateBounds);
    observer.observe(el);
    window.addEventListener("resize", updateBounds);
    window.podcastStudioApi.showBrowser();

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateBounds);
      window.podcastStudioApi.hideBrowser();
    };
  }, []);

  return <div ref={containerRef} className="browser-surface-container" />;
}
```

---

## 7. KIẾN TRÚC IPC & SECURITY BRIDGE (MAIN - PRELOAD - RENDERER)

Tuân thủ nghiêm ngặt mô hình bảo mật Electron: **Không bật NodeIntegration trong Renderer**, toàn bộ giao tiếp đi qua **`contextBridge`** trong `preload.cjs`.

### 7.1. Định nghĩa Preload Bridge (`electron/preload.cjs`)
```javascript
const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, listener) {
  const wrapped = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

contextBridge.exposeInMainWorld("podcastStudioApi", {
  // Đồng bộ Firestore & Auth
  loginGoogle: () => ipcRenderer.invoke("studio:google-login"),
  syncConfigs: () => ipcRenderer.invoke("studio:sync-configs"),
  getProfiles: () => ipcRenderer.invoke("studio:get-profiles"),

  // Điều khiển AI Studio Embedded Browser
  setBrowserBounds: (bounds) => ipcRenderer.invoke("studio:set-browser-bounds", bounds),
  showBrowser: () => ipcRenderer.invoke("studio:show-browser"),
  hideBrowser: () => ipcRenderer.invoke("studio:hide-browser"),
  triggerSpeechGen: (chunkData) => ipcRenderer.invoke("studio:trigger-speech-gen", chunkData),

  // File system & Chunks
  saveChunkAudio: (episodeId, chunkIndex, base64Audio) => 
    ipcRenderer.invoke("studio:save-chunk-audio", { episodeId, chunkIndex, base64Audio }),
  loadEpisodeData: (episodeId) => ipcRenderer.invoke("studio:load-episode", episodeId),
  parseCapCutDraft: (draftJsonPath) => ipcRenderer.invoke("studio:parse-capcut", draftJsonPath),

  // Trình phát và ráp âm thanh
  mergeEpisodeAudio: (episodeId) => ipcRenderer.invoke("studio:merge-audio", episodeId),

  // Lắng nghe sự kiện Push từ Main sang Renderer
  onSyncProgress: (cb) => subscribe("studio:sync-progress", cb),
  onAudioProgress: (cb) => subscribe("studio:audio-progress", cb),
  onLog: (cb) => subscribe("studio:log", cb),
});
```

### 7.2. Ghi File Bất biến Chống hỏng Dữ liệu (`electron/atomic-file.cjs`)
Mọi thao tác lưu cấu hình, danh sách chunk, hoặc draft_info đều dùng ghi file atomic (ghi vào file `.tmp` rồi đổi tên đè lên file chính) để tránh lỗi corrupt dữ liệu khi tắt đột ngột:

```javascript
const fs = require("node:fs");
const path = require("node:path");

function writeAtomicJson(filePath, data) {
  const tempPath = `${filePath}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempPath, filePath);
}

module.exports = { writeAtomicJson };
```

---

## 8. ÁP DỤNG CỤ THỂ CHO 5 TRẠM LÀM VIỆC DAILY PODCAST STUDIO

Dưới đây là cách bố trí giao diện và linh kiện tương ứng cho từng trạm trong `PLAN.md`:

### Trạm 1: Tạo & Đồng bộ Kịch bản (Script Generation & Sync)
- **Vị trí UI:** View chính `Surface: "scripts"`.
- **Thành phần:**
  - **Header Card:** Hiển thị tài khoản Google đang kết nối, nút bấm `Đồng bộ từ Cloud` (`.button-secondary` có icon xoay).
  - **Prompt Generator Form:** Khung nhập chủ đề, chọn format 2 người thoại, nút `Tạo Kịch bản Gemini` (`.button-primary`).
  - **Script Viewer:** Hộp xem trước kịch bản có highlight phân biệt màu giữa **Speaker 1** (Blue `#339cff`) và **Speaker 2** (Green `#40c977`).

### Trạm 2: Chia nhỏ Văn bản (Text Chunker)
- **Vị trí UI:** View chính `Surface: "chunker"`.
- **Thành phần:**
  - **Toolbar:** Bộ đếm tổng ký tự, cảnh báo chunk quá 500 ký tự (`.action-dot.is-required`), nút `Tự động tách câu tiếng Trung` (`。？！“”`).
  - **Chunk Cards Grid:** Danh sách thẻ dọc, mỗi thẻ đại diện cho 1 chunk (số thứ tự, Speaker, nội dung text, số ký tự, nút nghe thử riêng chunk đó). Cho phép người dùng gõ sửa trực tiếp từng chunk.

### Trạm 3: Sinh Audio AI Studio (Automation Station)
- **Vị trí UI:** View chính `Surface: "ai-studio"`.
- **Thành phần:**
  - **Top Automation Bar:** Nút `Bắt đầu chạy tự động` (Chuyển trạng thái sang `.state-dot.is-busy`), thanh tiến độ hoàn thành (ví dụ: `Chunk 4/18 - 22%`), nút dừng khẩn cấp (`.button-danger`).
  - **Embedded Web View:** Khung hiển thị Google AI Studio trực tiếp bên dưới thanh công cụ để người dùng giám sát quá trình tự động hoá đang gõ prompt, chọn voice và render audio.

### Trạm 4: CapCut Parser & Xuất Subtitle
- **Vị trí UI:** View chính `Surface: "capcut"`.
- **Thành phần:**
  - **Dropzone Area:** Vùng kéo thả file `draft_info.json` từ CapCut với đường viền nét đứt (`border: 2px dashed var(--color-border-heavy)`) và hiệu ứng hover sáng lên.
  - **Output Preview Table:** Bảng hiển thị danh sách câu phụ đề đã bóc tách (Start Time, End Time, Text, Duration).
  - **Export Group:** Nút xuất file `capcut_subtitles_phrase.srt` và `capcut_subtitles_word.srt`.

### Trạm 5: Nghe thử & Bàn giao (Audio Reviewer)
- **Vị trí UI:** View chính `Surface: "review"`.
- **Thành phần:**
  - **Waveform & Audio Player Bar:** Thanh trượt thời gian tùy biến, nút Play/Pause lớn (`40x40px`), nút tua `±5s`, chọn tốc độ phát (`1.0x`, `1.25x`, `1.5x`).
  - **Synchronized Transcript Display:** Cột bên cạnh chạy lời thoại tương ứng với thời gian phát audio, kèm dòng chữ Hán, Pinyin có dấu phiên âm màu vàng nhạt (`#ffd35c`) và bản dịch tiếng Anh mờ bên dưới.

---

## 9. CẤU TRÚC THƯ MỤC & THIẾT LẬP KHỞI TẠO DỰ ÁN

Để triển khai dự án Daily Podcast Studio theo chuẩn kiến trúc và design system trên:

### 9.1. Cấu trúc Cây Thư mục Đề xuất
```
1.dailypodcast-studio/
├── assets/
│   ├── icon.png                 # Icon ứng dụng macOS/Linux
│   └── icon.ico                 # Icon Windows
├── electron/
│   ├── main.cjs                 # Main process: Window, lifecycle, WebContentsView
│   ├── preload.cjs              # Preload script bảo mật contextBridge
│   ├── browser-host.cjs         # Quản lý AI Studio WebContentsView
│   ├── atomic-file.cjs          # Tiện ích ghi file an toàn
│   └── firestore-sync.cjs       # Module đồng bộ Firestore
├── src/
│   ├── components/              # Các UI component tái sử dụng
│   │   ├── Titlebar.tsx         # Frameless window chrome
│   │   ├── Sidebar.tsx          # Navigation sidebar & status dots
│   │   ├── Button.tsx           # Button variants
│   │   ├── StatusDot.tsx        # Ready / Busy / Error indicators
│   │   └── StudioBrowserHost.tsx# Container cho WebContentsView
│   ├── surfaces/                # Màn hình của 5 Trạm làm việc
│   │   ├── ScriptSurface.tsx    # Trạm 1: Kịch bản
│   │   ├── ChunkerSurface.tsx   # Trạm 2: Chia nhỏ văn bản
│   │   ├── AiStudioSurface.tsx  # Trạm 3: Sinh Audio AI Studio
│   │   ├── CapCutSurface.tsx    # Trạm 4: Bóc tách CapCut
│   │   ├── ReviewSurface.tsx    # Trạm 5: Nghe thử & Pinyin
│   │   └── SettingsSurface.tsx  # Cài đặt profile & tài khoản
│   ├── tokens.css               # Hệ thống biến CSS (Design Tokens)
│   ├── styles.css               # CSS toàn cục, layout shell, reset
│   ├── App.tsx                  # Root component kết nối router & state
│   └── main.tsx                 # Entrypoint của React 19
├── package.json                 # Cấu hình dependency & build scripts
├── tsconfig.json                # TypeScript config
└── vite.config.ts               # Vite build config
```

### 9.2. File `package.json` Tiêu chuẩn
```json
{
  "name": "daily-podcast-studio",
  "version": "1.0.0",
  "private": true,
  "description": "Studio tự động hoá sản xuất Podcast đa trạm trên Desktop",
  "author": "HUYTV",
  "main": "electron/main.cjs",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "start": "electron ."
  },
  "dependencies": {
    "motion": "^12.4.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@vitejs/plugin-react": "^5.2.0",
    "electron": "^41.0.0",
    "electron-builder": "^26.0.0",
    "typescript": "^5.9.0",
    "vite": "^6.4.0"
  }
}
```

---
*Tài liệu được sinh tự động nhằm mục đích kế thừa trọn vẹn trải nghiệm thẩm mỹ cao cấp của hệ sinh thái Launcher sang ứng dụng Daily Podcast Studio.*

---

## 10. NĂM MẪU THIẾT KẾ ỔN ĐỊNH CAO CẤP (ENGINEERING RESILIENCE PATTERNS)

Kế thừa từ kiến trúc lõi của `codex-chatgpt-web`, 5 mẫu thiết kế sau giải quyết triệt để các rủi ro sập luồng, đơ máy và hỏng dữ liệu trong quá trình tự động hoá dài hơi:

### 10.1. Chống Ngủ Hệ Điều Hành Khi Render Batch (`powerSaveBlocker`)
*Mã nguồn tham chiếu:* [`launcher/electron/browser-host.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/browser-host.cjs#L1820-L1829)
Khi sinh audio cho một tập podcast dài (20 - 40 chunks), quá trình có thể kéo dài 5 - 15 phút. Nếu người dùng rời máy, macOS sẽ tự động chuyển sang chế độ **App Nap** hoặc **System Sleep**, làm đứt kết nối WebSocket CDP và đóng băng mẻ chạy.

```javascript
// electron/power-controller.cjs
const { powerSaveBlocker, powerMonitor } = require("electron");

class PodcastPowerController {
  constructor(logger) {
    this.logger = logger;
    this.blockerId = null;
    this.bindPowerMonitor();
  }

  startBlock() {
    if (this.blockerId === null && powerSaveBlocker) {
      this.blockerId = powerSaveBlocker.start("prevent-app-suspension");
      this.logger.info("Đã kích hoạt chặn ngủ hệ điều hành để render batch", { blockerId: this.blockerId });
    }
  }

  stopBlock() {
    if (this.blockerId !== null && powerSaveBlocker) {
      powerSaveBlocker.stop(this.blockerId);
      this.logger.info("Đã nhả quyền quản lý năng lượng lại cho hệ điều hành", { blockerId: this.blockerId });
      this.blockerId = null;
    }
  }

  bindPowerMonitor() {
    if (powerMonitor) {
      powerMonitor.on("resume", () => {
        this.logger.info("Hệ thống vừa thức dậy từ chế độ sleep, kiểm tra lại kết nối CDP...");
      });
    }
  }
}
```

### 10.2. Ghi File Bất Biến Chống Hỏng Dữ Liệu (`atomic-file.cjs`)
*Mã nguồn tham chiếu:* [`launcher/electron/atomic-file.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/atomic-file.cjs)
Mọi dữ liệu tập (`episode.json`), danh sách chunk, và phụ đề CapCut (`.srt`) **bắt buộc ghi qua file tạm `.tmp` rồi atomic rename**, bảo đảm không bao giờ bị file trắng 0KB khi máy bị sập nguồn hay tắt app đột ngột.

```javascript
// electron/atomic-file.cjs
const fs = require("node:fs");
const path = require("node:path");

function writePrivateFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  
  const tempPath = `${targetPath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const fd = fs.openSync(tempPath, "w", 0o600);
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd); // Đẩy dữ liệu thực tế từ buffer RAM xuống đĩa
  } finally {
    fs.closeSync(fd);
  }
  
  fs.renameSync(tempPath, targetPath); // Thao tác rename là Atomic ở cấp Kernel OS
}
```

### 10.3. Cơ Chế Hủy Tác Vụ Triệt Để (`AbortController Chain`)
*Mã nguồn tham chiếu:* [`src/launcher-browser-host.ts`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/src/launcher-browser-host.ts#L280-L315)
Khi người dùng bấm **"Dừng lại"**, toàn bộ tác vụ Playwright và CDP phải lập tức hủy bỏ ngay trong mili-giây, không để "tiến trình ma" (ghost automation) chạy ngầm gây xung đột.

```typescript
// Trong Controller xử lý sinh Audio
let currentAbortController: AbortController | null = null;

export async function runEpisodeAudioGeneration(episodeId: string) {
  currentAbortController = new AbortController();
  const signal = currentAbortController.signal;

  try {
    for (const chunk of chunks) {
      if (signal.aborted) throw new DOMException("Người dùng đã hủy mẻ chạy", "AbortError");
      await generateChunkAudio(chunk, { signal });
    }
  } finally {
    currentAbortController = null;
  }
}

export function cancelAudioGeneration() {
  if (currentAbortController) {
    currentAbortController.abort();
  }
}
```

### 10.4. Bảng Ghi Log & Chẩn Đoán Lỗi Trực Quan (`TraceExplorer / Activity`)
*Mã nguồn tham chiếu:* [`launcher/src/TraceExplorer.tsx`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/src/TraceExplorer.tsx) và [`launcher/electron/logging.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/logging.cjs)
Tích hợp sẵn màn hình Activity bên trong app để người dùng và developer theo dõi tiến độ từng chunk theo dạng dòng thời gian (waterfall timeline) kèm thông số ms, dung lượng và trạng thái chi tiết.

```typescript
// src/types.ts
export interface AutomationTraceSpan {
  spanId: string;
  name: string;        // vd: "Chunk 1: Tách kịch bản", "Chunk 1: AI Studio Render"
  category: "chunker" | "ai-studio" | "audio-merge" | "capcut";
  startTime: number;
  durationMs: number;
  status: "completed" | "failed" | "running";
  detail?: Record<string, unknown>;
}
```

### 10.5. Ghi Nhớ Trạng Thái Cửa Sổ Đa Màn Hình (`window-state.cjs`)
*Mã nguồn tham chiếu:* [`launcher/electron/window-state.cjs`](file:///Users/huytv/IdeaProjects/1.m365-codex/codex-chatgpt-web/launcher/electron/window-state.cjs)
Lưu giữ tọa độ `x, y`, kích thước `width, height`, trạng thái fullscreen, và trạng thái đóng/mở sidebar. Khi người dùng rút màn hình rời, tự động căn chỉnh về lại màn hình chính của máy để tránh cửa sổ bị rơi ra ngoài không gian ảo.

---
