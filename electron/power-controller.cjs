// electron/power-controller.cjs
// Tuân thủ Mục 10.1 của design.md: Chống ngủ hệ điều hành (macOS App Nap / Sleep) khi đang thực thi tác vụ
const { powerSaveBlocker, powerMonitor } = require('electron');

class PodcastPowerController {
  constructor(logger = console) {
    this.logger = logger;
    this.blockerId = null;
    this.bindPowerMonitor();
  }

  startBlock() {
    if (this.blockerId === null && powerSaveBlocker) {
      this.blockerId = powerSaveBlocker.start('prevent-app-suspension');
      this.logger.info(`[PowerController] Đã kích hoạt chặn ngủ hệ điều hành (Blocker ID: ${this.blockerId})`);
    }
  }

  stopBlock() {
    if (this.blockerId !== null && powerSaveBlocker) {
      powerSaveBlocker.stop(this.blockerId);
      this.logger.info(`[PowerController] Đã nhả quyền quản lý năng lượng lại cho hệ điều hành (Blocker ID: ${this.blockerId})`);
      this.blockerId = null;
    }
  }

  bindPowerMonitor() {
    if (powerMonitor) {
      powerMonitor.on('resume', () => {
        this.logger.info('[PowerController] Hệ thống vừa thức dậy từ chế độ sleep, kiểm tra lại kết nối...');
      });
    }
  }
}

module.exports = { PodcastPowerController };
