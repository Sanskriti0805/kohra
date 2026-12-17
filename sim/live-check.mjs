// Checks the deployed service with real connections and measures warning time.
// Usage: node sim/live-check.mjs wss://... [rounds] [vehicles reporting at once]
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { createRoad } from '../src/road.mjs';

const [url, rounds = '20', crowdSize = '10'] = process.argv.slice(2);
const road = createRoad(JSON.parse(readFileSync(new URL('../src/yamuna-expressway.json', import.meta.url))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newRoom = () => `demo-${randomBytes(4).toString('hex')}`;

async function vehicle(room) {
  const ws = new WebSocket(url);
  const trip = randomBytes(16).toString('hex');
  const inbox = [];
  const waiting = [];
  ws.on('message', (d) => {
    const m = { ...JSON.parse(d), receivedAt: performance.now() };
    inbox.push(m);
    for (const w of [...waiting]) if (w.want(m)) { waiting.splice(waiting.indexOf(w), 1); w.done(m); }
  });
  await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); });
  return {
    inbox,
    tell: (type, m, speed, dir = 'noida') => ws.send(JSON.stringify({ type, room, trip, speed, ...road.at(m, dir) })),
    next: (want, ms = 10_000) => new Promise((done) => {
      const w = { want, done };
      waiting.push(w);
      setTimeout(() => { const i = waiting.indexOf(w); if (i >= 0) { waiting.splice(i, 1); done(null); } }, ms);
    }),
    close: () => ws.close(),
  };
}
const answered = (m) => ['nothing-known', 'alert', 'off-road'].includes(m.type);
async function drive(v, m, speed, dir) { const reply = v.next(answered); v.tell('check-in', m, speed, dir); return reply; }

const slow = [], crash = [];
let missed = 0, wrong = 0;
for (let i = 0; i < Number(rounds); i++) {
  const room = newRoom();
  const [lead, second, behind, opposite, passed] = await Promise.all(Array.from({ length: 5 }, () => vehicle(room)));
  await Promise.all([drive(lead, 50_000, 80), drive(second, 50_100, 80), drive(behind, 51_500, 80), drive(opposite, 48_500, 80, 'agra'), drive(passed, 49_000, 80)]);
  let heard = behind.next((m) => m.type === 'alert' && m.level === 'slow');
  let sentAt = performance.now();
  lead.tell('stopped', 49_950, 0);
  let m = await heard;
  if (m) slow.push(m.receivedAt - sentAt); else missed++;
  heard = behind.next((x) => x.type === 'alert' && x.level === 'crash');
  sentAt = performance.now();
  second.tell('stopped', 49_980, 0);
  m = await heard;
  if (m) crash.push(m.receivedAt - sentAt); else missed++;
  await sleep(300);
  if ([opposite, passed].some((v) => v.inbox.some((x) => x.type === 'alert'))) wrong++;
  for (const v of [lead, second, behind, opposite, passed]) v.close();
}

// Like the phone, resend a stop until the service confirms it.
let resent = 0;
async function report(v, m) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) resent++;
    const reply = v.next((x) => x.type === 'reported', 2000);
    v.tell('stopped', m, 0);
    const got = await reply;
    if (got) return got;
  }
  return null;
}

// Many vehicles report at the same moment, five times over: each time must become one incident.
const allAtOnce = [];
for (let round = 0; round < 5; round++) {
  const room = newRoom();
  const crowd = await Promise.all(Array.from({ length: Number(crowdSize) }, () => vehicle(room)));
  const watcher = await vehicle(room);
  for (const [i, v] of crowd.entries()) await drive(v, 50_000 + i * 10, 80);
  await drive(watcher, 52_000, 80);
  const results = await Promise.all(crowd.map((v, i) => report(v, 49_950 + i * 10)));
  const final = await drive(watcher, 51_900, 60);
  allAtOnce.push({ confirmed: results.filter(Boolean).length, incidents: new Set(results.filter(Boolean).map((x) => x.incidentId)).size, reportsSeen: final?.reports });
  for (const v of [...crowd, watcher]) v.close();
}

const stats = (xs) => { const s = [...xs].sort((a, b) => a - b); const at = (q) => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]); return { count: s.length, fastestMs: at(0), medianMs: at(0.5), p95Ms: at(0.95), slowestMs: at(1) }; };
console.log(JSON.stringify({ firstStop: stats(slow), secondStop: stats(crash), missed, wronglyWarned: wrong, allAtOnce, resent }, null, 2));
