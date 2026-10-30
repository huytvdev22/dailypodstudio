// electron/window-state.cjs
// Tuân thủ Mục 10.5 của design.md: Ghi nhớ trạng thái cửa sổ và an toàn đa màn hình
const { screen } = require('electron');
const path = require('node:path');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

class WindowStateManager {
  constructor(userDataPath) {
    this.statePath = path.join(userDataPath, 'window-state.json');
    this.defaultState = {
      width: 1280,
      height: 860,
      x: undefined,
      y: undefined,
      isMaximized: false
    };
    this.state = readJsonSafe(this.statePath, this.defaultState);
  }

  getBounds() {
    let { x, y, width, height } = this.state;
    const displays = screen.getAllDisplays();

    // Kiểm tra xem vị trí lưu có nằm trong màn hình khả dụng nào không
    const isVisibleOnAnyDisplay = displays.some(display => {
      const bounds = display.bounds;
      return (
        x !== undefined &&
        y !== undefined &&
        x >= bounds.x &&
        x <= bounds.x + bounds.width - 100 &&
        y >= bounds.y &&
        y <= bounds.y + bounds.height - 100
      );
    });

    if (!isVisibleOnAnyDisplay) {
      // Nếu màn hình trước đó đã bị rút, căn giữa màn hình chính
      const primaryDisplay = screen.getPrimaryDisplay();
      x = Math.round((primaryDisplay.bounds.width - width) / 2);
      y = Math.round((primaryDisplay.bounds.height - height) / 2);
    }

    return { x, y, width, height };
  }

  saveState(win) {
    if (!win) return;
    try {
      const isMaximized = win.isMaximized();
      if (!isMaximized) {
        const bounds = win.getBounds();
        this.state = {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          isMaximized: false
        };
      } else {
        this.state.isMaximized = true;
      }
      writeAtomicJson(this.statePath, this.state);
    } catch (e) {
      console.warn('[WindowState] Failed to save window state:', e);
    }
  }
}

module.exports = { WindowStateManager };
