'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const DEFAULT_BRIDGE_FILE_NAME = 'mcp-bridge.json';

function getBridgeFilePath(userDataPath = null) {
  if (userDataPath) {
    return path.join(userDataPath, DEFAULT_BRIDGE_FILE_NAME);
  }

  // Fallback thư mục config an toàn của user
  const homeDir = os.homedir();
  const candidateDirs = [
    path.join(homeDir, 'Library/Application Support/daily-podcast-studio'),
    path.join(homeDir, '.config/daily-podcast-studio'),
    path.join(os.tmpdir(), 'daily-podcast-studio-mcp'),
  ];

  for (const dir of candidateDirs) {
    if (fs.existsSync(dir)) {
      return path.join(dir, DEFAULT_BRIDGE_FILE_NAME);
    }
  }

  return path.join(os.tmpdir(), DEFAULT_BRIDGE_FILE_NAME);
}

function isProcessAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM'; // Process còn sống nhưng không đủ quyền signal
  }
}

class LocalMcpBridgeServer {
  constructor({
    userDataPath = null,
    bridgeFilePath = null,
    methods = {},
    logger = console,
  } = {}) {
    this.userDataPath = userDataPath;
    this.bridgeFilePath =
      bridgeFilePath || getBridgeFilePath(userDataPath);
    this.methods = new Map(Object.entries(methods));
    this.logger = logger;
    this.server = null;
    this.port = null;
    this.authToken = null;
    this.running = false;
  }

  registerMethod(name, handler) {
    this.methods.set(name, handler);
  }

  async start() {
    if (this.running) return;

    this.authToken = `dps_mcp_${crypto.randomBytes(24).toString('hex')}`;

    this.server = http.createServer(async (req, res) => {
      // Chỉ cho phép kết nối từ localhost
      const remoteAddress = req.socket.remoteAddress;
      if (
        remoteAddress !== '127.0.0.1' &&
        remoteAddress !== '::1' &&
        remoteAddress !== '::ffff:127.0.0.1'
      ) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Chỉ chấp nhận kết nối cục bộ (localhost).' }));
        return;
      }

      // Kiểm tra xác thực Token
      const authHeader = req.headers.authorization || '';
      const expectedHeader = `Bearer ${this.authToken}`;
      if (authHeader !== expectedHeader) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Xác thực thất bại: token không hợp lệ hoặc thiếu Authorization header.' }));
        return;
      }

      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'healthy', pid: process.pid }));
        return;
      }

      if (req.method === 'POST' && req.url === '/rpc') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
          if (body.length > 20 * 1024 * 1024) {
            // Giới hạn 20MB cho payload (bao gồm screenshot)
            req.destroy();
          }
        });

        req.on('end', async () => {
          try {
            const request = JSON.parse(body || '{}');
            const { method, params = {} } = request;

            if (!method || typeof method !== 'string') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Thiếu method RPC.' }));
              return;
            }

            const handler = this.methods.get(method);
            if (!handler) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  success: false,
                  error: `Không tìm thấy method "${method}".`,
                }),
              );
              return;
            }

            const result = await handler(params);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, result }));
          } catch (error) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success: false,
                error: error.message || String(error),
                code: error.code || 'BRIDGE_RPC_ERROR',
              }),
            );
          }
        });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Endpoint không tồn tại.' }));
    });

    await new Promise((resolve, reject) => {
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        this.running = true;
        resolve();
      });
      this.server.once('error', reject);
    });

    // Ghi file bridge info an toàn
    const bridgeInfo = {
      version: '1.0.0',
      port: this.port,
      authToken: this.authToken,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    };

    fs.mkdirSync(path.dirname(this.bridgeFilePath), { recursive: true });
    fs.writeFileSync(
      this.bridgeFilePath,
      JSON.stringify(bridgeInfo, null, 2),
      {
        encoding: 'utf8',
        mode: 0o600, // Chỉ owner mới có quyền đọc/ghi
      },
    );

    this.logger.info?.(
      `[LocalMcpBridge] Server đang lắng nghe tại 127.0.0.1:${this.port} (PID: ${process.pid})`,
    );
  }

  async stop() {
    if (!this.running) return;

    this.running = false;
    try {
      if (fs.existsSync(this.bridgeFilePath)) {
        fs.unlinkSync(this.bridgeFilePath);
      }
    } catch (_error) {
      // Bỏ qua lỗi xóa file khi dừng
    }

    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }
}

class LocalMcpBridgeClient {
  constructor({
    bridgeFilePath = null,
    timeoutMs = 15000,
  } = {}) {
    this.bridgeFilePath =
      bridgeFilePath || getBridgeFilePath();
    this.timeoutMs = timeoutMs;
  }

  getBridgeInfo() {
    if (!fs.existsSync(this.bridgeFilePath)) {
      throw new Error(
        'Daily Podcast Studio hiện chưa chạy hoặc Local MCP Bridge chưa được bật. Vui lòng mở ứng dụng Daily Podcast Studio trước khi kết nối MCP.',
      );
    }

    try {
      const content = fs.readFileSync(this.bridgeFilePath, 'utf8');
      const info = JSON.parse(content);

      if (!info?.port || !info?.authToken || !info?.pid) {
        throw new Error('Dữ liệu kết nối Local MCP Bridge không hợp lệ.');
      }

      if (!isProcessAlive(info.pid)) {
        throw new Error(
          `Tiến trình Daily Podcast Studio (PID ${info.pid}) đã kết thúc. Vui lòng khởi động lại ứng dụng.`,
        );
      }

      return info;
    } catch (error) {
      if (error.message.includes('Daily Podcast Studio')) {
        throw error;
      }
      throw new Error(
        `Không thể đọc cấu hình Local MCP Bridge: ${error.message}`,
      );
    }
  }

  async call(method, params = {}) {
    const bridgeInfo = this.getBridgeInfo();

    return new Promise((resolve, reject) => {
      const payload = JSON.stringify({ method, params });
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: bridgeInfo.port,
          path: '/rpc',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            Authorization: `Bearer ${bridgeInfo.authToken}`,
          },
          timeout: this.timeoutMs,
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });

          res.on('end', () => {
            try {
              const response = JSON.parse(data || '{}');
              if (res.statusCode >= 200 && res.statusCode < 300) {
                if (response.success) {
                  resolve(response.result);
                } else {
                  const error = new Error(
                    response.error || 'Lỗi không xác định từ MCP Bridge.',
                  );
                  error.code = response.code || 'MCP_BRIDGE_ERROR';
                  reject(error);
                }
              } else {
                const error = new Error(
                  response.error || `HTTP ${res.statusCode}: Lỗi RPC bridge.`,
                );
                error.code = response.code || `HTTP_${res.statusCode}`;
                reject(error);
              }
            } catch (err) {
              reject(
                new Error(
                  `Phản hồi từ Local MCP Bridge không phải JSON hợp lệ: ${err.message}`,
                ),
              );
            }
          });
        },
      );

      req.on('timeout', () => {
        req.destroy();
        reject(
          new Error(
            `Yêu cầu tới Local MCP Bridge vượt quá thời gian chờ (${this.timeoutMs}ms).`,
          ),
        );
      });

      req.on('error', (err) => {
        reject(
          new Error(
            `Không thể kết nối tới Local MCP Bridge (127.0.0.1:${bridgeInfo.port}): ${err.message}. Có thể ứng dụng vừa bị tắt.`,
          ),
        );
      });

      req.write(payload);
      req.end();
    });
  }
}

module.exports = {
  LocalMcpBridgeServer,
  LocalMcpBridgeClient,
  getBridgeFilePath,
  isProcessAlive,
};
