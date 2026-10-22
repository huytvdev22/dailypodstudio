// electron/main.cjs
// Tuân thủ toàn diện design.md: Window Chrome, PowerSaveBlocker, CDP Port, Preload IPC Bridge
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { PodcastPowerController } = require('./power-controller.cjs');
const { WindowStateManager } = require('./window-state.cjs');
const { AuthManager } = require('./auth.cjs');
const { FirestoreSyncManager } = require('./firestore-sync.cjs');

// Bật cờ Chrome DevTools Protocol (CDP) trước khi app ready (Mục 6.1 của design.md)
const CDP_PORT = 9222;
app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
app.commandLine.appendSwitch('remote-debugging-port', String(CDP_PORT));

let mainWindow = null;
let powerController = null;
let windowStateManager = null;
let authManager = null;
let syncManager = null;

const isMac = process.platform === 'darwin';

async function createWindow() {
  const userDataPath = app.getPath('userData');
  windowStateManager = new WindowStateManager(userDataPath);
  authManager = new AuthManager(userDataPath);
  syncManager = new FirestoreSyncManager(userDataPath);
  powerController = new PodcastPowerController(console);

  const initialBounds = windowStateManager.getBounds();

  mainWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: 980,
    minHeight: 640,
    title: 'Daily Podcast Studio',
    show: false,
    backgroundColor: isMac ? '#00000000' : '#181818',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    transparent: isMac,
    ...(isMac
      ? {
          trafficLightPosition: { x: 16, y: 17 }, // Căn chỉnh nút đỏ/vàng/xanh chuẩn macOS
          vibrancy: 'under-window',               // Hiệu ứng kính mờ nền sâu
          visualEffectState: 'active',
        }
      : {
          titleBarOverlay: {
            color: '#181818',
            symbolColor: '#a8a8a8',
            height: 46,
          },
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Lưu trạng thái cửa sổ khi di chuyển / thay đổi kích thước
  mainWindow.on('resize', () => windowStateManager.saveState(mainWindow));
  mainWindow.on('move', () => windowStateManager.saveState(mainWindow));
  mainWindow.on('close', () => windowStateManager.saveState(mainWindow));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Tải giao diện
  const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
  const devServerUrl = 'http://127.0.0.1:5173';

  if (isDev) {
    try {
      await mainWindow.loadURL(devServerUrl);
    } catch (_) {
      // Fallback nếu Vite dev server chưa bật
      const distIndex = path.join(__dirname, '../dist/index.html');
      if (fs.existsSync(distIndex)) {
        await mainWindow.loadFile(distIndex);
      } else {
        await mainWindow.loadURL(devServerUrl);
      }
    }
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

// ==========================================
// ĐĂNG KÝ CÁC IPC HANDLERS (Preload Bridge)
// ==========================================
function registerIpcHandlers() {
  // 1. Quản lý xác thực Google
  ipcMain.handle('studio:google-login', async () => {
    try {
      return await authManager.loginWithGoogle(BrowserWindow);
    } catch (err) {
      console.error('[Main] Lỗi Google Login:', err);
      throw err;
    }
  });

  ipcMain.handle('studio:save-google-user', (_event, userData) => {
    return authManager.saveUser(userData);
  });

  ipcMain.handle('studio:get-google-user', () => {
    return authManager.getCurrentUser();
  });

  ipcMain.handle('studio:google-logout', () => {
    authManager.logout();
    return true;
  });

  // 2. Đồng bộ dữ liệu Firestore
  ipcMain.handle('studio:sync-configs', async (_event, manualEmail) => {
    const user = authManager.getCurrentUser();
    const email = manualEmail || user?.email;
    if (!email) {
      throw new Error('Chưa đăng nhập hoặc chưa cung cấp email tài khoản Google');
    }

    // Bật powerSaveBlocker trong khi sync (Mục 10.1 của design.md)
    powerController.startBlock();
    try {
      mainWindow?.webContents.send('studio:sync-progress', { status: 'syncing', email });
      const result = await syncManager.syncFromCloud(email, user?.accessToken);
      mainWindow?.webContents.send('studio:sync-progress', { status: 'completed', result });
      return result;
    } catch (err) {
      mainWindow?.webContents.send('studio:sync-progress', { status: 'error', error: err.message });
      throw err;
    } finally {
      powerController.stopBlock();
    }
  });

  ipcMain.handle('studio:get-local-configs', () => {
    return syncManager.getLocalConfigs();
  });

  ipcMain.handle('studio:get-local-profiles', () => {
    return syncManager.getLocalSpeechProfiles();
  });

  // 3. Điều khiển cửa sổ (Window Controls)
  ipcMain.handle('studio:window-minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('studio:window-maximize', () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow?.maximize();
    }
  });

  ipcMain.handle('studio:window-close', () => {
    mainWindow?.close();
  });
}

// Khởi chạy vòng đời Electron
app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
