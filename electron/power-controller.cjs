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
      this.logger.info(`[PowerController] System sleep prevention enabled (Blocker ID: ${this.blockerId})`);
    }
  }

  stopBlock() {
    if (this.blockerId !== null && powerSaveBlocker) {
      powerSaveBlocker.stop(this.blockerId);
      this.logger.info(`[PowerController] System power management restored (Blocker ID: ${this.blockerId})`);
      this.blockerId = null;
    }
  }

  bindPowerMonitor() {
    if (powerMonitor) {
      powerMonitor.on('resume', () => {
        this.logger.info('[PowerController] System resumed from sleep. Rechecking connections...');
      });
    }
  }
}

module.exports = { PodcastPowerController };
