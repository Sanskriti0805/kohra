// Runs the pages and the warning service on this computer, without AWS.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRoad } from '../src/road.mjs';
import { createSession } from '../src/session.mjs';
import { memoryStore } from '../src/store-memory.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const road = createRoad(JSON.parse(readFileSync(new URL('../src/yamuna-expressway.json', import.meta.url))));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const SHARED = ['road.mjs', 'detect.mjs', 'yamuna-expressway.json'];

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const name = normalize(path === '/' ? 'index.html' : path.slice(1));
  const shared = SHARED.find((f) => path === `/shared/${f}`);
  if (name.startsWith('..') || name.includes(`..${sep}`)) return res.writeHead(404).end();
  try {
    const body = await readFile(shared ? `${root}src/${shared}` : `${root}web/${name}`);
    res.writeHead(200, { 'content-type': `${TYPES[extname(name)] ?? 'text/plain'}; charset=utf-8`, 'cache-control': 'no-store' }).end(body);
  } catch { res.writeHead(404).end('Not found'); }
});

const clients = new Map();
const stores = new Map();
const onMessage = createSession({
  road, operatorKey: process.env.OPERATOR_KEY,
  send: async (conn, message) => clients.get(conn)?.send(JSON.stringify(message)),
  storeFor: (room) => stores.get(room) ?? stores.set(room, memoryStore()).get(room),
});
new WebSocketServer({ server, path: '/live', maxPayload: 2000 }).on('connection', (ws) => {
  const conn = randomUUID();
  clients.set(conn, ws);
  ws.on('message', (data) => onMessage(conn, data.toString()).catch(console.error));
  ws.on('close', () => clients.delete(conn));
});
server.listen(4174, '127.0.0.1', () => console.log('Kohra: http://localhost:4174'));
