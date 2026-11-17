'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const DEFAULT_BRIDGE_FILE_NAME = 'mcp-bridge.json';

function getBridgeFilePath(userDataPath = null) {
  if (process.env.DPS_MCP_BRIDGE_FILE) {
    return path.resolve(process.env.DPS_MCP_BRIDGE_FILE);
  }

  if (userDataPath) {
    return path.join(userDataPath, DEFAULT_BRIDGE_FILE_NAME);
  }

  const homeDir = os.homedir();
  const candidateDirs = [
    path.join(homeDir, 'Library/Application Support/daily-podcast-studio'),
    path.join(homeDir, '.config/daily-podcast-studio'),
    path.join(os.tmpdir(), 'daily-podcast-studio-mcp'),
  ];

  for (const dir of candidateDirs) {
    const candidateFile = path.join(dir, DEFAULT_BRIDGE_FILE_NAME);
    if (fs.existsSync(candidateFile)) {
      return candidateFile;
    }
  }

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
    return error.code === 'EPERM';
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
    this.bridgeFilePath = bridgeFilePath || getBridgeFilePath(userDataPath);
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

  registerMethods(methodsObj = {}) {
    for (const [name, handler] of Object.entries(methodsObj)) {
      if (typeof handler === 'function') {
        this.methods.set(name, handler);
      }
    }
  }

  async start() {
    if (this.running) return;

    this.authToken = `dps_mcp_${crypto.randomBytes(24).toString('hex')}`;

    this.server = http.createServer(async (req, res) => {
      const remoteAddress = req.socket.remoteAddress;
      if (
        remoteAddress !== '127.0.0.1' &&
        remoteAddress !== '::1' &&
        remoteAddress !== '::ffff:127.0.0.1'
      ) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: 'Chỉ chấp nhận kết nối cục bộ (localhost).',
            code: 'FORBIDDEN',
          }),
        );
        return;
      }

      const authHeader = req.headers.authorization || '';
      const expectedHeader = `Bearer ${this.authToken}`;
      if (authHeader !== expectedHeader) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: 'Xác thực thất bại: token không hợp lệ hoặc thiếu Authorization header.',
            code: 'UNAUTHORIZED',
          }),
        );
        return;
      }

      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'healthy',
            pid: process.pid,
            methods: Array.from(this.methods.keys()),
          }),
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/rpc') {
        const chunks = [];
        let byteLength = 0;
        let overflowed = false;

        req.on('data', (chunk) => {
          if (overflowed) return;
          byteLength += chunk.length;
          if (byteLength > 20 * 1024 * 1024) {
            overflowed = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success: false,
                error: 'Payload vượt quá giới hạn 20MB.',
                code: 'PAYLOAD_TOO_LARGE',
              }),
            );
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });

        req.on('end', async () => {
          if (overflowed) return;
          try {
            const rawBody = Buffer.concat(chunks).toString('utf8');
            const request = JSON.parse(rawBody || '{}');
            const { method, params = {} } = request;

            if (!method || typeof method !== 'string') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  success: false,
                  error: 'Thiếu method RPC.',
                  code: 'BAD_REQUEST',
                }),
              );
              return;
            }

            const handler = this.methods.get(method);
            if (!handler) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  success: false,
                  error: `Không tìm thấy method "${method}".`,
                  code: 'METHOD_NOT_FOUND',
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
      res.end(
        JSON.stringify({
          success: false,
          error: 'Endpoint không tồn tại.',
          code: 'NOT_FOUND',
        }),
      );
    });

    await new Promise((resolve, reject) => {
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        this.running = true;
        resolve();
      });
      this.server.once('error', reject);
    });

    const bridgeInfo = {
      version: '2.0.0',
      port: this.port,
      authToken: this.authToken,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    };

    fs.mkdirSync(path.dirname(this.bridgeFilePath), { recursive: true });
    fs.writeFileSync(this.bridgeFilePath, JSON.stringify(bridgeInfo, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });

    this.logger?.info?.(
      `[LocalMcpBridge] Server lắng nghe tại 127.0.0.1:${this.port} (PID: ${process.pid})`,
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
      // Bỏ qua lỗi khi xóa file bridge cũ
    }

    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }
}

class LocalMcpBridgeClient {
  constructor({ bridgeFilePath = null, timeoutMs = 120000 } = {}) {
    this.bridgeFilePath = bridgeFilePath;
    this.timeoutMs = timeoutMs;
  }

  resolveBridgeFile() {
    return this.bridgeFilePath || getBridgeFilePath();
  }

  isBridgeAvailable() {
    const filePath = this.resolveBridgeFile();
    if (!fs.existsSync(filePath)) return false;
    try {
      const info = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Boolean(info?.port && info?.authToken && isProcessAlive(info.pid));
    } catch {
      return false;
    }
  }

  getBridgeInfo() {
    const filePath = this.resolveBridgeFile();
    if (!fs.existsSync(filePath)) {
      const err = new Error(
        'Daily Podcast Studio hiện chưa chạy hoặc Local MCP Bridge chưa khởi động. Hãy mở app ("npm run app") trước khi gọi MCP.',
      );
      err.code = 'BRIDGE_UNAVAILABLE';
      throw err;
    }

    let info;
    try {
      info = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
      const err = new Error(`Không thể đọc tệp cấu hình MCP Bridge (${filePath}): ${error.message}`);
      err.code = 'BRIDGE_CONFIG_INVALID';
      throw err;
    }

    if (!info?.port || !info?.authToken || !isProcessAlive(info.pid)) {
      const err = new Error(
        'Phiên Daily Podcast Studio trước đó đã đóng (stale mcp-bridge.json). Vui lòng mở lại ứng dụng.',
      );
      err.code = 'BRIDGE_STALE';
      throw err;
    }

    return info;
  }

  requestJson({ port, authToken, method, urlPath, body = null, timeoutMs = this.timeoutMs }) {
    return new Promise((resolve, reject) => {
      const payload = body !== null ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: urlPath,
          method,
          timeout: timeoutMs,
          headers: {
            Authorization: `Bearer ${authToken}`,
            ...(payload !== null
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload),
                }
              : {}),
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed;
            try {
              parsed = JSON.parse(raw || '{}');
            } catch {
              const err = new Error(`Phản hồi Bridge không phải JSON hợp lệ (HTTP ${res.statusCode}).`);
              err.code = 'INVALID_BRIDGE_RESPONSE';
              reject(err);
              return;
            }

            if (res.statusCode >= 400 || parsed.success === false) {
              const err = new Error(
                parsed.error || `Bridge RPC lỗi (HTTP ${res.statusCode}).`,
              );
              err.code = parsed.code || `HTTP_${res.statusCode}`;
              reject(err);
              return;
            }

            resolve(parsed);
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Bridge RPC timeout sau ${timeoutMs}ms.`));
      });
      req.on('error', reject);

      if (payload !== null) {
        req.write(payload);
      }
      req.end();
    });
  }

  async checkHealth() {
    const info = this.getBridgeInfo();
    return this.requestJson({
      port: info.port,
      authToken: info.authToken,
      method: 'GET',
      urlPath: '/health',
      timeoutMs: 5000,
    });
  }

  async callRpc(method, params = {}) {
    const info = this.getBridgeInfo();
    const response = await this.requestJson({
      port: info.port,
      authToken: info.authToken,
      method: 'POST',
      urlPath: '/rpc',
      body: { method, params },
    });
    return response.result;
  }
}

module.exports = {
  DEFAULT_BRIDGE_FILE_NAME,
  LocalMcpBridgeClient,
  LocalMcpBridgeServer,
  getBridgeFilePath,
  isProcessAlive,
};
