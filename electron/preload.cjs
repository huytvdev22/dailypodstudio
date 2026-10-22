// electron/preload.cjs
// Tuân thủ Mục 7.1 của design.md: Định nghĩa Preload Bridge an toàn với contextBridge
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, listener) {
  const wrapped = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

contextBridge.exposeInMainWorld('podcastStudioApi', {
  // Xác thực Google
  loginGoogle: () => ipcRenderer.invoke('studio:google-login'),
  saveGoogleUser: (userData) => ipcRenderer.invoke('studio:save-google-user', userData),
  getGoogleUser: () => ipcRenderer.invoke('studio:get-google-user'),
  logoutGoogle: () => ipcRenderer.invoke('studio:google-logout'),

  // Đồng bộ Cloud Firestore
  syncConfigs: (email) => ipcRenderer.invoke('studio:sync-configs', email),
  getLocalConfigs: () => ipcRenderer.invoke('studio:get-local-configs'),
  getLocalProfiles: () => ipcRenderer.invoke('studio:get-local-profiles'),

  // Window Controls
  minimizeWindow: () => ipcRenderer.invoke('studio:window-minimize'),
  maximizeWindow: () => ipcRenderer.invoke('studio:window-maximize'),
  closeWindow: () => ipcRenderer.invoke('studio:window-close'),

  // Lắng nghe sự kiện Push từ Main sang Renderer
  onSyncProgress: (cb) => subscribe('studio:sync-progress', cb),
  onLog: (cb) => subscribe('studio:log', cb),
});
