// A pile-up in fog, run through the real warning engine.
// Every assumption is in ASSUME so it can be questioned and changed.
import { readFileSync } from 'node:fs';
import { createRoad } from '../src/road.mjs';
import { createEngine } from '../src/engine.mjs';
import { memoryStore } from '../src/store-memory.mjs';
import { createStopDetector } from '../src/detect.mjs';

export const ASSUME = {
  visibility: 50,            // metres
  lanes: 3,
  vehiclesPerHour: 900,      // one side of the road, all lanes
  cruiseKmh: [55, 85],       // chosen so the no-app case resembles the 19 vehicles in the 16 Dec 2025 pile-up
  reaction: 1.5,             // seconds after the hazard is visible
  warnedReaction: 1.0,       // seconds, for a driver already expecting it
  heeds: 0.7,                // share of warned drivers who actually slow down
  heedDelay: [1, 4],         // seconds from hearing the warning to slowing down
  warnedKmh: 30,
  hardestBraking: [4.5, 6.5], // m/s2, heavy bus to car, damp road
  easyBraking: 2,
  networkDelay: [0.3, 1.5],  // seconds, each way
  gpsError: 8,               // metres
  checkInEvery: 5,           // seconds
  vehicleLength: 7,
  duration: 300,             // seconds
  crashAt: 20,               // seconds
};

const road = createRoad(JSON.parse(readFileSync(new URL('../src/yamuna-expressway.json', import.meta.url))));
const CRASH_M = 100_000;
const DIR = 'noida';

function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// x is the distance still to go to the first crash; it shrinks as vehicles approach.
function makeTraffic(seed, a) {
  const r = random(seed);
  const between = ([lo, hi]) => lo + r() * (hi - lo);
  const vehicles = [];
  const meanGap = (3600 / a.vehiclesPerHour) * ((a.cruiseKmh[0] + a.cruiseKmh[1]) / 2 / 3.6);
  const lastX = Array(a.lanes).fill(-Infinity);
  for (let x = 250; x < 250 + (a.cruiseKmh[1] / 3.6) * a.duration; x += 5 - Math.log(1 - r()) * meanGap) {
    const lane = Math.floor(r() * a.lanes);
    const at = Math.max(x, lastX[lane] + 45);
    lastX[lane] = at;
    const cruise = between(a.cruiseKmh) / 3.6;
    vehicles.push({
      id: vehicles.length, lane, x: at, v: cruise, cruise, brake: between(a.hardestBraking), luck: r(), heed: between(a.heedDelay), obeys: r() < a.heeds,
      phase: r() * a.checkInEvery, seenFor: 0, warnedAt: null, crashed: false,
    });
  }
  return { vehicles, r };
}

export async function simulate({ seed, adoption, assume = {}, record = false }) {
  const a = { ...ASSUME, ...assume };
  const { vehicles, r } = makeTraffic(seed, a);
  const delay = () => a.networkDelay[0] + r() * (a.networkDelay[1] - a.networkDelay[0]);
  let time = 0;
  const queue = [];
  const later = (at, run) => { queue.push({ at, run }); };
  const engine = createEngine({
    road, store: memoryStore(), now: () => time * 1000,
    send: async (conn, message) => {
      if (message.type === 'alert') later(time + delay(), () => { if (vehicles[conn]) vehicles[conn].warnedAt ??= time; });
    },
  });
  for (const v of vehicles) {
    v.app = v.luck < adoption;
    if (v.app) v.detect = createStopDetector();
  }
  // The first crash blocks every lane. The two vehicles in it had the app only by the same luck as everyone else.
  const wreck = [0, 1].map((i) => ({ id: `w${i}`, app: r() < adoption, x: i * 8 }));
  const message = (id, x, v) => ({
    trip: `sim-${seed}-${id}-trip`, speed: v * 3.6, ...road.at(CRASH_M + x + (r() - 0.5) * 2 * a.gpsError, DIR),
  });
  for (const w of wreck.filter((w) => w.app)) {
    later(a.crashAt - 3, () => engine.checkIn('none', message(w.id, 60, 20)));
    later(a.crashAt + 1 + delay(), () => engine.stopped('none', message(w.id, w.x, 0)));
  }

  const dt = 0.1;
  const crashes = [];
  const frames = [];
  const lanes = Array.from({ length: a.lanes }, (_, l) => vehicles.filter((v) => v.lane === l));
  for (let step = 0; step * dt < a.duration; step++) {
    time = step * dt;
    for (let i = 0; i < queue.length;) {
      if (queue[i].at <= time) { const [job] = queue.splice(i, 1); await job.run(); } else i++;
    }
    const blocked = time >= a.crashAt;
    for (const lane of lanes) {
      for (let k = 0; k < lane.length; k++) {
        const me = lane[k];
        if (me.crashed || me.gone) continue;
        const lead = lane.slice(0, k).findLast((o) => !o.gone);
        const ahead = lead ? { x: lead.x + a.vehicleLength, v: lead.v } : blocked && me.x > 15 ? { x: 15, v: 0 } : null;
        const gap = ahead ? me.x - ahead.x : Infinity;
        const heeding = me.obeys && me.warnedAt !== null && time - me.warnedAt >= me.heed;
        me.seenFor = gap < a.visibility ? me.seenFor + dt : 0;
        let accel = 0;
        const target = heeding ? Math.min(me.cruise, a.warnedKmh / 3.6) : me.cruise;
        if (me.v > target + 0.1) accel = -a.easyBraking;
        else if (me.v < target - 0.1) accel = 1;
        if (gap < a.visibility) {
          accel = Math.min(accel, 0);
          if (me.seenFor >= (heeding ? a.warnedReaction : a.reaction) && me.v > ahead.v) {
            const needed = (me.v ** 2 - ahead.v ** 2) / (2 * Math.max(gap - 4, 0.3));
            accel = Math.min(accel, -Math.min(me.brake, needed * 1.15));
          }
        }
        me.v = Math.max(0, me.v + accel * dt);
        me.x -= me.v * dt;
        if (ahead && me.x <= ahead.x && me.v - ahead.v > 0.5) {
          crashes.push({ id: me.id, at: time, impactKmh: (me.v - ahead.v) * 3.6, app: me.app });
          me.x = ahead.x; me.v = 0; me.crashed = true;
          if (lead) { lead.v = 0; lead.crashed = true; }
        }
        if (me.x < -200) me.gone = true;
      }
    }
    for (const v of vehicles) {
      if (!v.app || v.gone || step % 10) continue;
      const kind = v.detect(time * 1000, v.v * 3.6);
      const body = message(v.id, v.x, v.v);
      if (kind) later(time + delay(), () => engine.stopped(v.id, body));
      else if (Math.floor((time + v.phase) / a.checkInEvery) !== Math.floor((time - 1 + v.phase) / a.checkInEvery)) {
        later(time + delay(), () => engine.checkIn(v.id, body));
      }
    }
    if (record && step % 10 === 0 && time < 180) {
      frames.push(vehicles.filter((v) => v.x < 2600 && !v.gone).map((v) => [v.id, v.lane, Math.round(v.x), v.crashed ? 2 : v.warnedAt !== null ? 1 : 0]));
    }
  }
  return {
    crashes: crashes.length,
    severe: crashes.filter((c) => c.impactKmh >= 40).length,
    warned: vehicles.filter((v) => v.warnedAt !== null).length,
    firstWarning: Math.min(...vehicles.map((v) => v.warnedAt ?? Infinity)) - a.crashAt,
    frames: record ? frames : undefined,
  };
}
