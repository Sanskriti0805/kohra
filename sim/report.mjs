// Runs the same traffic with and without the app, and writes what happened.
import { writeFileSync } from 'node:fs';
import { ASSUME, simulate } from './simulate.mjs';

const RUNS = Number(process.argv[2] ?? 100);
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const round = (x, n = 1) => Number(x.toFixed(n));

const baseline = new Map();
async function row(adoption, assume) {
  const runs = [];
  for (let seed = 1; seed <= RUNS; seed++) runs.push(await simulate({ seed, adoption, assume }));
  const key = JSON.stringify(assume ?? {});
  if (adoption === 0) baseline.set(key, runs);
  const base = baseline.get(key);
  const timed = runs.map((r) => r.firstWarning).filter(Number.isFinite);
  return {
    adoption,
    crashes: round(mean(runs.map((r) => r.crashes))),
    severe: round(mean(runs.map((r) => r.severe))),
    fewerCrashesPct: round(100 * (1 - mean(runs.map((r) => r.crashes)) / mean(base.map((r) => r.crashes))), 0),
    runsWorseThanNoApp: runs.filter((r, i) => r.crashes > base[i].crashes).length,
    medianSecondsToFirstWarning: timed.length ? round(median(timed)) : null,
  };
}

const main = [];
for (const adoption of [0, 0.1, 0.3, 0.6, 1]) main.push(await row(adoption));
console.table(main);
const visibility = [];
for (const v of [30, 50, 80, 120]) {
  for (const adoption of [0, 0.3]) visibility.push({ visibility: v, ...(await row(adoption, { visibility: v })) });
}
console.table(visibility);
writeFileSync(new URL('./results.json', import.meta.url), `${JSON.stringify({ runs: RUNS, assume: ASSUME, main, visibility }, null, 2)}\n`);
