// What a connected phone or operator may ask for. Shared by Lambda and the local server.
import { timingSafeEqual } from 'node:crypto';
import { createEngine } from './engine.mjs';

const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createSession({ road, storeFor, send, operatorKey, now }) {
  return async function onMessage(conn, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    // Demo drives live in their own room, so they can never warn a real driver.
    const room = msg.room === undefined ? 'live' : /^demo-[a-z0-9]{8}$/.test(msg.room) ? msg.room : null;
    if (!room) return;
    const store = storeFor(room);
    const engine = createEngine({ road, store, send, now });
    if (msg.type === 'check-in') return engine.checkIn(conn, msg);
    if (msg.type === 'stopped') return engine.stopped(conn, msg);
    // Toll booth screens. Open to anyone: it is the same warning drivers get, with no vehicle details.
    if (msg.type === 'board') {
      const plaza = road.plazas.find((p) => p.id === msg.plaza);
      if (!plaza || !road.directions.includes(msg.to)) return;
      const incidents = await engine.incidentsAhead(msg.to, plaza.m, road.toNextPlaza(msg.to, plaza.m));
      return send(conn, { type: 'board', plaza: plaza.id, to: msg.to, incidents: incidents.slice(0, 3) });
    }
    if (msg.type === 'list' || msg.type === 'clear') {
      if (!operatorKey || !same(msg.key, operatorKey)) return send(conn, { type: 'refused' });
      if (msg.type === 'clear') await engine.clear(String(msg.incidentId));
      const incidents = [];
      for (const dir of road.directions) incidents.push(...(await store.readIncidents(dir)).incidents);
      return send(conn, { type: 'incidents', incidents: incidents.map(({ id, dir, m, level, signals, startedAt }) => ({ id, dir, m, level, reports: signals.length, startedAt })) });
    }
  };
}
