// electron/auth.cjs
// Quản lý thông tin đăng nhập Google và Token
// Tuân thủ bảo mật và chính sách đăng nhập Google trên Desktop (tránh disallowed_useragent và redirect_uri_mismatch)

const path = require('node:path');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

// User-Agent chuẩn của Google Chrome trên macOS để Google Accounts không chặn webview
const CHROME_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

class AuthManager {
  constructor(userDataPath) {
    this.authFilePath = path.join(userDataPath, 'google-auth.json');
    this.currentUser = readJsonSafe(this.authFilePath, null);
  }

  getCurrentUser() {
    return this.currentUser;
  }

  /**
   * Lưu thông tin người dùng đăng nhập
   */
  saveUser(userData) {
    this.currentUser = {
      email: userData.email,
      name: userData.name || userData.email.split('@')[0],
      avatar: userData.avatar || '',
      accessToken: userData.accessToken || '',
      updatedAt: new Date().toISOString(),
    };
    writeAtomicJson(this.authFilePath, this.currentUser);
    return this.currentUser;
  }

  /**
   * Đăng xuất
   */
  logout() {
    this.currentUser = null;
    writeAtomicJson(this.authFilePath, null);
  }

  /**
   * Mở cửa sổ đăng nhập Google chính thức
   * Sử dụng partition persist:google-ai-studio để dùng chung session với Trạm 3 (AI Studio)
   */
  async loginWithGoogle(BrowserWindow) {
    return new Promise((resolve, reject) => {
      console.log('[AuthManager] Khởi tạo cửa sổ đăng nhập Google Accounts...');

      // Mở trang đăng nhập tài khoản Google chính thức
      // Sau khi đăng nhập thành công, Google tự động chuyển về https://myaccount.google.com/email
      const loginUrl = 'https://accounts.google.com/ServiceLogin?continue=https://myaccount.google.com/email&prompt=select_account';

      const authWin = new BrowserWindow({
        width: 520,
        height: 700,
        title: 'Đăng nhập Tài khoản Google - Daily Podcast Studio',
        autoHideMenuBar: true,
        backgroundColor: '#ffffff',
        center: true,
        webPreferences: {
          partition: 'persist:google-ai-studio', // Dùng chung session với AI Studio
          nodeIntegration: false,
          contextIsolation: true,
        },
      });

      // Đặt User-Agent Chrome chuẩn để tránh bị Google chặn "disallowed_useragent"
      authWin.webContents.setUserAgent(CHROME_USER_AGENT);

      authWin.loadURL(loginUrl).catch((err) => {
        console.error('[AuthManager] Lỗi nạp trang đăng nhập Google:', err);
      });

      let isResolved = false;

      // Hàm kiểm tra và trích xuất email khi đăng nhập hoàn tất
      const checkLoginStatus = async () => {
        if (isResolved || authWin.isDestroyed()) return;

        const currentUrl = authWin.webContents.getURL();

        // Dấu hiệu thành công: Đã chuyển hướng về myaccount.google.com hoặc ManageAccount hoặc aistudio.google.com
        const isSuccessUrl =
          currentUrl.includes('myaccount.google.com') ||
          currentUrl.includes('accounts.google.com/ManageAccount') ||
          currentUrl.includes('aistudio.google.com');

        if (isSuccessUrl) {
          try {
            // Chờ một chút để DOM hoàn tất render
            await new Promise((res) => setTimeout(res, 1200));
            if (authWin.isDestroyed()) return;

            const extractedEmail = await authWin.webContents.executeJavaScript(`
              (() => {
                // 1. Tìm trong các phần tử có data-email
                const elWithEmail = document.querySelector('[data-email]');
                if (elWithEmail) {
                  const val = elWithEmail.getAttribute('data-email');
                  if (val && val.includes('@')) return val.trim();
                }

                // 2. Tìm trong các nút avatar có aria-label chứa email
                const ariaEls = document.querySelectorAll('[aria-label*="@"]');
                for (const el of ariaEls) {
                  const label = el.getAttribute('aria-label') || '';
                  const m = label.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
                  if (m) return m[0].trim();
                }

                // 3. Tìm regex email trong toàn bộ nội dung text của trang
                const bodyText = document.body ? document.body.innerText : '';
                const match = bodyText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
                return match ? match[0].trim() : '';
              })()
            `);

            if (extractedEmail && extractedEmail.includes('@')) {
              isResolved = true;
              console.log(`[AuthManager] ✅ Đăng nhập Google thành công với email: ${extractedEmail}`);
              const user = this.saveUser({
                email: extractedEmail,
                name: extractedEmail.split('@')[0],
              });

              if (!authWin.isDestroyed()) {
                authWin.close();
              }
              resolve(user);
            }
          } catch (err) {
            console.warn('[AuthManager] Lỗi trích xuất email từ trang:', err.message);
          }
        }
      };

      authWin.webContents.on('did-navigate', () => {
        checkLoginStatus();
      });

      authWin.webContents.on('did-frame-finish-load', () => {
        checkLoginStatus();
      });

      authWin.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
        console.warn(`[AuthManager] did-fail-load: ${errorCode} - ${errorDescription} (${validatedURL})`);
      });

      authWin.on('closed', () => {
        if (!isResolved) {
          isResolved = true;
          // Trả về currentUser nếu đã có sẵn
          resolve(this.currentUser);
        }
      });
    });
  }
}

module.exports = { AuthManager };
