// electron/atomic-file.cjs
// Tuân thủ Mục 10.2 & 7.2 của design.md: Ghi file bất biến chống hỏng dữ liệu khi sập nguồn/tắt app đột ngột
const fs = require('node:fs');
const path = require('node:path');

/**
 * Ghi file nguyên tử (Atomic write) với fsync và rename
 * @param {string} targetPath - Đường dẫn file đích
 * @param {string} content - Nội dung cần ghi
 */
function writePrivateFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });

  const tempPath = `${targetPath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  let fd = null;
  try {
    fd = fs.openSync(tempPath, 'wx', 0o600);
    if (Buffer.isBuffer(content)) {
      fs.writeFileSync(fd, content);
    } else {
      fs.writeFileSync(fd, content, 'utf8');
    }
    fs.fsyncSync(fd); // Đẩy toàn bộ buffer từ RAM xuống đĩa vật lý
    fs.closeSync(fd);
    fd = null;

    fs.renameSync(tempPath, targetPath); // Rename là atomic ở cấp Kernel hệ điều hành

    /*
     * fsync file tạm bảo đảm bytes đã xuống đĩa; fsync thư mục sau rename bảo
     * đảm directory entry mới cũng bền vững khi mất điện. Windows không cho
     * mở directory bằng fs.openSync(), nên chỉ áp dụng bước này trên POSIX.
     */
    if (process.platform !== 'win32') {
      const dirFd = fs.openSync(dir, 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    }
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (_closeError) {}
    }
    try {
      fs.rmSync(tempPath, { force: true });
    } catch (_cleanupError) {}
    throw error;
  }
}

/**
 * Ghi file JSON nguyên tử
 * @param {string} targetPath - Đường dẫn file đích
 * @param {any} data - Đối tượng cần serialize JSON
 */
function writeAtomicJson(targetPath, data) {
  writePrivateFileAtomic(targetPath, JSON.stringify(data, null, 2));
}

/**
 * Đọc file JSON an toàn, trả về null nếu không tồn tại hoặc lỗi
 * @param {string} targetPath 
 * @param {any} defaultValue 
 */
function readJsonSafe(targetPath, defaultValue = null) {
  try {
    if (!fs.existsSync(targetPath)) return defaultValue;
    const content = fs.readFileSync(targetPath, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    console.error(`[AtomicFile] Failed to read JSON from ${targetPath}:`, err);
    return defaultValue;
  }
}

module.exports = {
  writePrivateFileAtomic,
  writeAtomicFile: writePrivateFileAtomic,
  writeAtomicJson,
  readJsonSafe
};
