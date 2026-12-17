// Runs on the phone, so a sudden stop is reported at once instead of at the next check-in.
// On an expressway any stop is dangerous: a hard stop reports immediately, a gentle one after 10 seconds.
export function createStopDetector() {
  let samples = [];
  let reported = false;
  return function push(t, speedKmh) {
    samples = samples.filter((s) => t - s.t <= 12000);
    samples.push({ t, v: speedKmh });
    if (speedKmh >= 20) { reported = false; return null; }
    if (reported || speedKmh > 8) return null;
    const hard = samples.some((s) => t - s.t <= 5000 && s.v >= 50);
    const slowSince = samples.findLast((s) => s.v > 8)?.t ?? null;
    // Never seen moving: parked when the app was opened, not a new hazard.
    const gentle = slowSince !== null && t - slowSince >= 10000;
    if (!hard && !gentle) return null;
    reported = true;
    return hard ? 'hard' : 'stopped';
  };
}
