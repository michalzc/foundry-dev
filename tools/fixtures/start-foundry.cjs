'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const manifest = path.join(process.env.FOUNDRY_DATA_PATH, 'Data/worlds/example-world/world.json');
const needs = name => fs.existsSync('needs-' + name);
let active = Boolean(process.env.FOUNDRY_WORLD) && fs.existsSync(manifest) && !needs('license') && !needs('auth');
fs.appendFileSync('events', 'foundry:' + process.pid + '\n');
fs.writeFileSync('foundry-args', JSON.stringify(process.argv.slice(2)));
const server = http.createServer(async (req, res) => {
  if (req.url === '/api/status' && fs.existsSync('broken-status')) { res.writeHead(500); return res.end(); }
  if (req.url === '/api/status') return res.end(JSON.stringify({ active, world: 'example-world', system: 'example-system' }));
  if (req.url === '/') {
    res.writeHead(302, { Location: needs('license') ? '/license' : active ? '/join' : '/setup' });
    return res.end();
  }
  if (req.method === 'POST' && req.headers.origin !== 'http://' + req.headers.host) {
    res.writeHead(400);
    return res.end(JSON.stringify({ error: 'The request could not be processed.' }));
  }
  if (req.method === 'POST' && needs('auth')) { res.writeHead(403); return res.end('{}'); }
  let body = '';
  for await (const chunk of req) body += chunk;
  const data = JSON.parse(body);
  fs.appendFileSync('events', data.action + '\n');
  if (data.action === 'createWorld') {
    fs.writeFileSync('create-request', JSON.stringify({ url: req.url, launch: data.launch ?? null }));
    if (fs.existsSync(manifest)) { res.statusCode = 400; return res.end('{}'); }
    fs.mkdirSync(path.dirname(manifest), { recursive: true });
    fs.writeFileSync(manifest, JSON.stringify({ id: data.id, system: data.system, sentinel: 'preserved' }));
  }
  if (data.action === 'launchWorld') active = true;
  if (data.action === 'worldShutdown') active = false;
  res.end('{}');
});
server.listen(Number(process.env.FOUNDRY_PORT), '127.0.0.1');
