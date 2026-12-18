// Decides who to warn. Plain rules, no AI. Runs unchanged in Lambda, on a laptop and in the simulation.
export const RULES = {
  warnRange: 3000,      // metres behind the stop
  mergeRange: 400,      // stops this close together are one incident
  mergeWindow: 10 * 60_000,
  freshFor: 15_000,     // a position older than this is not trusted
  movedWithin: 60_000,  // a stop only counts if the vehicle was moving this recently
  movingSpeed: 30,
  slowExpiry: 10 * 60_000,
  crashExpiry: 6 * 3600_000,
};

export function createEngine({ road, store, send, now = Date.now, rules = RULES }) {
  const alive = (i) => now() - i.lastSignalAt < (i.level === 'crash' ? rules.crashExpiry : rules.slowExpiry);
  const distanceTo = (i, v) => road.ahead(v.dir, v.m, i.m);

  function alertFor(incident, v) {
    const travelled = (v.speed / 3.6) * Math.max(0, (now() - v.at) / 1000);
    return {
      type: 'alert', incidentId: incident.id, level: incident.level,
      distance: Math.max(0, Math.round(distanceTo(incident, v) - travelled)), reports: incident.signals.length,
    };
  }

  // Read, change, write back only if nobody else changed it first. Two "second" reports
  // arriving together therefore make one crash, never two separate warnings.
  async function change(dir, edit) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const { version, incidents } = await store.readIncidents(dir);
      const draft = structuredClone(incidents.filter(alive));
      const result = edit(draft);
      if (!result) return null;
      if (await store.writeIncidents(dir, version, draft)) return result;
      await new Promise((r) => setTimeout(r, Math.random() * 20 * (attempt + 1)));
    }
    throw new Error('Too many simultaneous incident updates');
  }

  async function warnBehind(incident) {
    const [a, b] = [incident.m, incident.m - road.sign(incident.dir) * rules.warnRange].sort((x, y) => x - y);
    const vehicles = await store.vehiclesBetween(incident.dir, a, b, now() - rules.freshFor);
    const involved = new Set(incident.signals.map((s) => s.trip));
    const targets = vehicles.filter((v) => !involved.has(v.trip) && distanceTo(incident, v) > 0);
    await Promise.allSettled(targets.map((v) => send(v.conn, alertFor(incident, v))));
    return targets.length;
  }

  function locate(msg) {
    const speed = Number(msg.speed);
    if (typeof msg.trip !== 'string' || !/^[\w-]{8,40}$/.test(msg.trip)) return null;
    if (!Number.isFinite(speed) || speed < 0 || speed > 220) return null;
    const place = road.snap({ lat: Number(msg.lat), lon: Number(msg.lon), heading: Number(msg.heading) });
    return place && { trip: msg.trip, speed, ...place };
  }

  async function checkIn(conn, msg) {
    const here = locate(msg);
    if (!here) return send(conn, { type: 'off-road' });
    const at = now();
    const before = await store.getTrip(here.trip);
    const v = { ...here, conn, at, movedAt: here.speed >= rules.movingSpeed ? at : before?.movedAt ?? null };
    await store.putVehicle(v, before);

    let { incidents } = await store.readIncidents(v.dir);
    incidents = incidents.filter(alive);
    // One vehicle that stopped and drove off again closes its own "slow" warning.
    // A crash is never closed by traffic moving: only an operator can do that.
    const mine = incidents.find((i) => i.level === 'slow' && i.signals.some((s) => s.trip === v.trip));
    if (mine && v.speed >= 20) {
      await change(v.dir, (list) => {
        const k = list.findIndex((i) => i.id === mine.id && i.level === 'slow');
        return k >= 0 && list.splice(k, 1);
      });
      incidents = incidents.filter((i) => i.id !== mine.id);
    }
    // Every check-in repeats the current warning, so one lost message is not fatal.
    const next = incidents
      .filter((i) => !i.signals.some((s) => s.trip === v.trip))
      .map((i) => ({ i, d: distanceTo(i, v) }))
      .filter(({ d }) => d > 0 && d <= rules.warnRange)
      .sort((x, y) => x.d - y.d)[0];
    await send(conn, next ? alertFor(next.i, v) : { type: 'nothing-known' });
  }

  async function stopped(conn, msg) {
    const here = locate(msg);
    if (!here) return send(conn, { type: 'off-road' });
    const at = now();
    const before = await store.getTrip(here.trip);
    // Stops a parked phone, or one that never drove this road, from raising a warning.
    if (!before?.movedAt || before.dir !== here.dir || at - before.movedAt > rules.movedWithin) {
      return send(conn, { type: 'not-counted', reason: 'not-moving-recently' });
    }
    await store.putVehicle({ ...here, conn, at, movedAt: before.movedAt }, before);
    if (road.isQuiet(here.m)) return send(conn, { type: 'not-counted', reason: 'toll-plaza' });

    const outcome = await change(here.dir, (list) => {
      let incident = list.find((i) => i.signals.some((s) => s.trip === here.trip));
      if (incident) return { incident, changed: false };
      const signal = { trip: here.trip, m: here.m, at };
      incident = list.find((i) => at - i.lastSignalAt <= rules.mergeWindow
        && i.signals.some((s) => Math.abs(s.m - here.m) <= rules.mergeRange));
      if (!incident) {
        incident = { id: `${here.trip}.${at}`, dir: here.dir, m: here.m, level: 'slow', signals: [signal], startedAt: at, lastSignalAt: at };
        list.push(incident);
        return { incident, changed: true };
      }
      const was = { level: incident.level, m: incident.m };
      incident.signals.push(signal);
      incident.lastSignalAt = at;
      incident.level = 'crash';
      // The back of the queue is what the next driver will meet first.
      if (road.ahead(here.dir, here.m, incident.m) > 0) incident.m = here.m;
      return { incident, changed: was.level !== 'crash' || Math.abs(was.m - incident.m) >= 50 };
    });
    await send(conn, { type: 'reported', incidentId: outcome.incident.id, level: outcome.incident.level });
    const warned = outcome.changed ? await warnBehind(outcome.incident) : 0;
    return { incident: outcome.incident, warned };
  }

  async function clear(incidentId) {
    for (const dir of road.directions) {
      const done = await change(dir, (list) => {
        const k = list.findIndex((i) => i.id === incidentId);
        return k >= 0 && list.splice(k, 1);
      });
      if (done) return true;
    }
    return false;
  }

  // For toll booth screens: what is reported between here and `range` metres ahead.
  async function incidentsAhead(dir, m, range) {
    const { incidents } = await store.readIncidents(dir);
    return incidents.filter(alive)
      .map((i) => ({ level: i.level, distance: Math.round(road.ahead(dir, m, i.m)), reports: i.signals.length, minutes: Math.floor((now() - i.startedAt) / 60_000) }))
      .filter((i) => i.distance > 0 && i.distance <= range)
      .sort((a, b) => a.distance - b.distance);
  }

  return { checkIn, stopped, clear, incidentsAhead, leave: (conn) => store.removeConnection(conn) };
}
