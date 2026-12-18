// Turns GPS positions into "metres along the road, on this side of it".
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

const PLAZA_QUEUE = 500; // metres either side of a toll plaza where stopping is normal

export function createRoad({ name, forward, backward, quietZones = [], plazas = [], points }) {
  const lat0 = rad(points[0][0]);
  const xy = ([lat, lon]) => [R * rad(lon) * Math.cos(lat0), R * rad(lat)];
  // Local scale: correct east-west distance for each segment's own latitude.
  const stretch = (lat) => Math.cos(rad(lat)) / Math.cos(lat0);
  const start = [0];
  const bearing = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = xy(points[i - 1]);
    const [bx, by] = xy(points[i]);
    const dx = (bx - ax) * stretch(points[i][0]);
    start.push(start[i - 1] + Math.hypot(dx, by - ay));
    bearing.push((Math.atan2(dx, by - ay) * 180) / Math.PI);
  }
  const length = start.at(-1);

  // Returns null when the position is off this road or the side cannot be told.
  function snap({ lat, lon, heading }, maxOffset = 60) {
    if (![lat, lon, heading].every(Number.isFinite)) return null;
    const k = stretch(lat);
    const [px, py] = xy([lat, lon]);
    let best = null;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = xy(points[i - 1]);
      const [bx, by] = xy(points[i]);
      const dx = (bx - ax) * k, dy = by - ay, qx = (px - ax) * k, qy = py - ay;
      const len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const t = Math.max(0, Math.min(1, (qx * dx + qy * dy) / len2));
      const offset = Math.hypot(qx - t * dx, qy - t * dy);
      if (!best || offset < best.offset) best = { i, t, offset };
    }
    if (best.offset > maxOffset) return null;
    const turn = Math.abs(((heading - bearing[best.i - 1] + 540) % 360) - 180);
    if (turn > 60 && turn < 120) return null;
    const m = start[best.i - 1] + best.t * (start[best.i] - start[best.i - 1]);
    return { m, dir: turn <= 60 ? forward : backward };
  }

  // The reverse: used by the simulation and the demo.
  function at(m, dir) {
    const x = Math.max(0, Math.min(length, m));
    let i = 1;
    while (i < start.length - 1 && start[i] < x) i++;
    const t = (x - start[i - 1]) / (start[i] - start[i - 1] || 1);
    const [a, b] = [points[i - 1], points[i]];
    const along = bearing[i - 1] + (dir === forward ? 0 : 180);
    return { lat: a[0] + t * (b[0] - a[0]), lon: a[1] + t * (b[1] - a[1]), heading: (along + 360) % 360 };
  }

  const sign = (dir) => (dir === forward ? 1 : -1);
  return {
    name, length, directions: [forward, backward], snap, at, sign,
    // Positive when `to` is still ahead of a vehicle at `from`.
    ahead: (dir, from, to) => sign(dir) * (to - from),
    isQuiet: (m) => quietZones.some(([a, b]) => m >= a && m <= b) || plazas.some((p) => Math.abs(m - p.m) <= PLAZA_QUEUE),
    plazas,
    // How far a toll booth screen should look: up to the next plaza, or the end of the road.
    toNextPlaza(dir, m) {
      const gaps = plazas.map((p) => sign(dir) * (p.m - m)).filter((d) => d > PLAZA_QUEUE);
      return gaps.length ? Math.min(...gaps) : sign(dir) > 0 ? length - m : m;
    },
  };
}
