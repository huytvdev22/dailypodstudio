// electron/auth.cjs
// Quản lý thông tin đăng nhập Google và Token
const path = require('node:path');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

const CLIENT_ID = '517231603315-unill9qgp7iq7f9evp7l9h2mk676kc4u.apps.googleusercontent.com';
const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile'
];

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
      updatedAt: new Date().toISOString()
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
   * Khởi chạy cửa sổ Google OAuth 2.0
   */
  async loginWithGoogle(BrowserWindow) {
    return new Promise((resolve, reject) => {
      const redirectUri = 'http://127.0.0.1:4567/oauth2callback';
      const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?response_type=token&client_id=${encodeURIComponent(CLIENT_ID)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(SCOPES.join(' '))}`;

      const authWin = new BrowserWindow({
        width: 520,
        height: 680,
        title: 'Đăng nhập Google - Daily Podcast Studio',
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true
        }
      });

      authWin.loadURL(authUrl);

      const handleCallback = async (url) => {
        if (!url.startsWith(redirectUri)) return false;

        try {
          const hashIndex = url.indexOf('#');
          if (hashIndex !== -1) {
            const hash = url.substring(hashIndex + 1);
            const params = new URLSearchParams(hash);
            const accessToken = params.get('access_token');

            if (accessToken) {
              // Lấy thông tin userinfo từ Google API
              const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                headers: { Authorization: `Bearer ${accessToken}` }
              });
              const info = await res.json();
              const user = this.saveUser({
                email: info.email,
                name: info.name,
                avatar: info.picture,
                accessToken
              });
              authWin.close();
              resolve(user);
              return true;
            }
          }
        } catch (err) {
          authWin.close();
          reject(err);
          return true;
        }

        return false;
      };

      authWin.webContents.on('will-redirect', (event, url) => {
        if (handleCallback(url)) {
          event.preventDefault();
        }
      });

      authWin.webContents.on('will-navigate', (event, url) => {
        if (handleCallback(url)) {
          event.preventDefault();
        }
      });

      authWin.on('closed', () => {
        resolve(this.currentUser);
      });
    });
  }
}

module.exports = { AuthManager };
