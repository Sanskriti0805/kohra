// Records one pile-up for the web page. Seed 1 is simply the first run, not a chosen one.
import { readFileSync, writeFileSync } from 'node:fs';
import { simulate } from './simulate.mjs';

const seed = 1;
const without = await simulate({ seed, adoption: 0, record: true });
const withApp = await simulate({ seed, adoption: 0.3, record: true });
const { runs, main, assume } = JSON.parse(readFileSync(new URL('./results.json', import.meta.url)));
writeFileSync(new URL('../web/data.json', import.meta.url), JSON.stringify({
  seed, crashAt: assume.crashAt, results: { runs, main }, without: without.frames, withApp: withApp.frames,
}));
console.log({ without: without.crashes, withApp: withApp.crashes });
