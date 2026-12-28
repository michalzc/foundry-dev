'use strict';

// Fake Chromium with a CDP WebSocket on the debugging port. Control files in
// the git root drive startup errors and disconnects:
//   startup-error      text for the error replayed on Runtime.enable (default "x")
//   no-startup-error   suppress the replayed error
//   ready-error        error emitted when the join expression is evaluated
//   join-error         error emitted on Page.navigate to /join
//   reload-error       error emitted on Page.reload
//   barrier-error      error delayed before answering the readiness barrier
//   drop-on-enable     close the first follow connection after its replay
//   refuse-shutdown    make worldShutdown report that no GM is logged in

const http = require('node:http');
const fs = require('node:fs');
const { accept, frame, listen } = require('./websocket.cjs');

const args = process.argv.slice(2);
fs.appendFileSync('events', 'chromium:' + process.pid + '\n');
fs.writeFileSync('browser-args', JSON.stringify(args));
const port = Number(args.find(arg => arg.startsWith('--remote-debugging-port=')).split('=')[1]);
const url = args.at(-1);
const server = http.createServer((req, res) => {
  const tab = { type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:' + port + '/page' };
  res.end(JSON.stringify(req.url === '/json/list' ? [tab] : tab));
});

const sockets = new Set();
let timestamp = 1;

function sendError(socket, text, at) {
  socket.write(frame(JSON.stringify({
    method: 'Runtime.consoleAPICalled',
    params: { type: 'error', timestamp: at, args: [{ type: 'string', value: text }] },
  })));
}

function broadcast(text) {
  for (const socket of sockets) if (socket.follower) sendError(socket, text, ++timestamp);
}

function takeError(file) {
  if (!fs.existsSync(file)) return undefined;
  const text = fs.readFileSync(file, 'utf8').trim();
  fs.unlinkSync(file);
  return text;
}

async function handle(message, socket) {
  if (message.method === 'Runtime.enable') {
    socket.follower = true;
    const text = takeError('startup-error') ?? (fs.existsSync('no-startup-error') ? null : 'x');
    if (text !== null) sendError(socket, text, 1);
    if (fs.existsSync('drop-on-enable')) {
      fs.unlinkSync('drop-on-enable');
      socket.end();
    }
    return;
  }
  if (message.method === 'Log.enable') return;
  if (socket.follower && message.method === 'Runtime.evaluate') {
    const text = takeError('barrier-error');
    if (text !== undefined) {
      setTimeout(() => {
        if (socket.destroyed) return;
        sendError(socket, text, ++timestamp);
        socket.write(frame(JSON.stringify({ id: message.id, result: {} })));
      }, 600);
      return;
    }
    socket.write(frame(JSON.stringify({ id: message.id, result: {} })));
    return;
  }
  fs.appendFileSync('events', 'cdp ' + (message.params.expression?.includes('webgl2') ? 'webgl' : message.method) + '\n');
  if (message.method === 'Page.navigate' && message.params.url?.endsWith('/join')) {
    const text = takeError('join-error');
    if (text !== undefined) broadcast(text);
  }
  if (message.method === 'Page.reload') {
    const text = takeError('reload-error');
    if (text !== undefined) broadcast(text);
  }
  if (message.method === 'Runtime.evaluate' && message.params.expression?.includes('joinWorld')) {
    const text = takeError('ready-error');
    if (text !== undefined) broadcast(text);
  }
  let value = { state: 'ready', active: true };
  if (message.params.expression?.includes('webgl2')) value = !fs.existsSync('no-webgl');
  if (message.params.expression?.includes('worldShutdown')) {
    if (fs.existsSync('refuse-shutdown')) value = { state: 'login', active: true };
    else {
      await fetch(url + '/setup', {
        method: 'POST',
        headers: { Origin: url },
        body: JSON.stringify({ action: 'worldShutdown' }),
      });
      value = { state: 'sent', status: 0 };
    }
  }
  const body = frame(JSON.stringify({ id: message.id, result: { frameId: '1', result: { value } } }));
  socket.end(body);
}

server.on('upgrade', (req, socket) => {
  accept(req, socket);
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.on('error', () => {});
  listen(socket, handle);
});
server.listen(port, '127.0.0.1');
