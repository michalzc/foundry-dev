'use strict';

const crypto = require('node:crypto');

function accept(req, socket) {
  const key = crypto.createHash('sha1')
    .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
}

function frame(value) {
  const body = Buffer.from(value);
  let header;
  if (body.length < 126) header = Buffer.from([129, body.length]);
  else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 129;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 129;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([header, body]);
}

// Replies to the upgrade and parses masked client text frames in order.
function listen(socket, onMessage) {
  let buffered = Buffer.alloc(0);
  let queue = Promise.resolve();
  socket.on('data', chunk => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 2) {
      const opcode = buffered[0] & 15;
      let length = buffered[1] & 127;
      let offset = 2;
      if (length === 126) {
        if (buffered.length < 4) return;
        length = buffered.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffered.length < 10) return;
        length = Number(buffered.readBigUInt64BE(2));
        offset = 10;
      }
      const masked = (buffered[1] & 128) !== 0;
      const start = offset + (masked ? 4 : 0);
      if (buffered.length < start + length) return;
      const mask = masked ? Buffer.from(buffered.subarray(offset, offset + 4)) : null;
      const body = Buffer.from(buffered.subarray(start, start + length));
      buffered = buffered.subarray(start + length);
      if (masked) for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
      if (opcode === 8) { socket.end(); return; }
      if (opcode !== 1) continue;
      let message;
      try { message = JSON.parse(body.toString()); }
      catch { continue; }
      queue = queue.then(() => onMessage(message, socket)).catch(() => {});
    }
  });
}

module.exports = { accept, frame, listen };
