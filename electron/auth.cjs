// electron/auth.cjs
// Quản lý thông tin kết nối Email Google và Firestore Sync
// Lưu trữ an toàn trong userData/google-auth.json

const path = require('node:path');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

class AuthManager {
  constructor(userDataPath) {
    this.authFilePath = path.join(userDataPath, 'google-auth.json');
    this.currentUser = readJsonSafe(this.authFilePath, null);
  }

  getCurrentUser() {
    return this.currentUser;
  }

  /**
   * Lưu thông tin email người dùng kết nối Firestore
   */
  saveUser(userData) {
    const email = (userData.email || '').trim().toLowerCase();
    this.currentUser = {
      email,
      name: userData.name || email.split('@')[0],
      avatar: userData.avatar || '',
      accessToken: '',
      updatedAt: new Date().toISOString(),
    };
    writeAtomicJson(this.authFilePath, this.currentUser);
    return this.currentUser;
  }

  /**
   * Xóa thông tin kết nối (Đăng xuất / Ngắt kết nối)
   */
  logout() {
    this.currentUser = null;
    writeAtomicJson(this.authFilePath, null);
  }
}

module.exports = { AuthManager };
