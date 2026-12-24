const crypto = require("crypto");

// Subscribers keyed by jobId -> Set of callbacks ({ type: 'sse'|'ws', send })
const subscribers = new Map();

function _add(jobId, sub) {
  if (!subscribers.has(jobId)) subscribers.set(jobId, new Set());
  subscribers.get(jobId).add(sub);
  return () => {
    const set = subscribers.get(jobId);
    if (set) {
      set.delete(sub);
      if (set.size === 0) subscribers.delete(jobId);
    }
  };
}

function subscribeSSE(jobId, req, res) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const send = (payload) => {
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch (_) {}
  };

  send({ type: "connected", jobId, ts: new Date().toISOString() });
  const unsub = _add(jobId, { type: "sse", send });
  const keepAlive = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch (_) {}
  }, 15000);

  req.on("close", () => {
    clearInterval(keepAlive);
    unsub();
  });
}

function _encodeWsFrame(text) {
  const data = Buffer.from(text, "utf8");
  const len = data.length;
  if (len < 126) {
    return Buffer.concat([Buffer.from([0x81, len]), data]);
  }
  if (len < 65536) {
    const hdr = Buffer.alloc(4);
    hdr[0] = 0x81;
    hdr[1] = 126;
    hdr.writeUInt16BE(len, 2);
    return Buffer.concat([hdr, data]);
  }
  const hdr = Buffer.alloc(10);
  hdr[0] = 0x81;
  hdr[1] = 127;
  hdr.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([hdr, data]);
}

function attachWebSocketServer(server) {
  server.on("upgrade", (req, socket) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname !== "/ws") {
        socket.destroy();
        return;
      }
      const key = req.headers["sec-websocket-key"];
      if (!key) {
        socket.destroy();
        return;
      }
      const accept = crypto
        .createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");

      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${accept}`,
          "\r\n",
        ].join("\r\n")
      );

      const jobId = url.searchParams.get("jobId") || "*";
      const send = (payload) => {
        if (!socket.destroyed) {
          socket.write(_encodeWsFrame(JSON.stringify(payload)));
        }
      };

      send({ type: "connected", jobId, ts: new Date().toISOString() });
      const unsub = _add(jobId, { type: "ws", send });

      socket.on("data", (buf) => {
        // Respond to ping (0x89) with pong (0x8a) or close on 0x88
        const opcode = buf[0] & 0x0f;
        if (opcode === 0x08) {
          socket.end();
        } else if (opcode === 0x09) {
          socket.write(Buffer.from([0x8a, 0x00]));
        }
      });

      const cleanup = () => unsub();
      socket.on("close", cleanup);
      socket.on("error", cleanup);
    } catch (_) {
      socket.destroy();
    }
  });
}

function broadcast(jobId, payload) {
  const msg = { ...payload, jobId, ts: new Date().toISOString() };
  for (const key of [jobId, "*"]) {
    const set = subscribers.get(key);
    if (!set) continue;
    for (const sub of set) {
      sub.send(msg);
    }
  }
}

module.exports = { subscribeSSE, attachWebSocketServer, broadcast };
