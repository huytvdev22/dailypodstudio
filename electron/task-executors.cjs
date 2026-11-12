'use strict';

/**
 * Facade module duy trì tương thích ngược 100% cho các module và tests hiện hữu.
 * Toàn bộ các Task Executors đã được refactor sang thư mục `./task-executors/`.
 */
module.exports = require('./task-executors/index.cjs');
