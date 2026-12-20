const $ = (id) => document.getElementById(id);
const data = await (await fetch('data.json')).json();
const RANGE = 2500;
const COLOURS = ['#dfe7ea', '#f5a300', '#ff4b59'];
const last = data.without.length - 1;
$('time').max = last;
let t = Math.max(0, data.crashAt - 5), playing = false, before = 0;

function draw(canvas, frames, counter) {
  const ratio = devicePixelRatio || 1;
  const { clientWidth: w, clientHeight: h } = canvas;
  if (canvas.width !== Math.round(w * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
  const c = canvas.getContext('2d');
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.clearRect(0, 0, w, h);
  const laneHeight = h / 3;
  c.fillStyle = 'rgba(255,255,255,.3)';
  for (const y of [laneHeight, 2 * laneHeight]) for (let x = 0; x < w; x += 22) c.fillRect(x, y - 0.5, 11, 1);
  const i = Math.min(last, Math.floor(t));
  const next = new Map((frames[Math.min(last, i + 1)] ?? []).map((v) => [v[0], v[2]]));
  const length = Math.max(4, (9 / RANGE) * w);
  let crashed = 0;
  for (const [id, lane, x, state] of frames[i]) {
    const pos = x + ((next.get(id) ?? x) - x) * (t - i);
    if (state === 2) crashed++;
    if (pos < -20) continue;
    c.fillStyle = COLOURS[state];
    c.fillRect(6 + (pos / RANGE) * w, lane * laneHeight + laneHeight * 0.3, length, laneHeight * 0.4);
  }
  if (t >= data.crashAt) { c.fillStyle = COLOURS[2]; c.fillRect(0, 2, 7, h - 4); }
  counter.textContent = `${crashed} more ${crashed === 1 ? 'vehicle' : 'vehicles'} crashed`;
}
function show() {
  draw($('a'), data.without, $('count-a'));
  draw($('b'), data.withApp, $('count-b'));
  $('time').value = t;
  const s = Math.round(t - data.crashAt);
  $('clock').textContent = s < 0 ? `${-s} s before` : `${s} s after the crash`;
}
function tick(now) {
  if (!playing) return;
  t = Math.min(last, t + ((now - before) / 1000) * 5); // five times real speed
  before = now;
  show();
  if (t >= last) { playing = false; $('play').textContent = 'Play again'; } else requestAnimationFrame(tick);
}
$('play').onclick = () => {
  playing = !playing;
  $('play').textContent = playing ? 'Pause' : 'Play';
  if (playing) { if (t >= last) t = 0; before = performance.now(); requestAnimationFrame(tick); }
};
$('time').oninput = (e) => { t = Number(e.target.value); show(); };
addEventListener('resize', show);

const { runs, main } = data.results;
const third = main.find((r) => r.adoption === 0.3);
$('summary').textContent = `Across ${runs} simulated pile-ups, with Kohra in 3 of every 10 vehicles, there were ${third.fewerCrashesPct}% fewer follow-on crashes.`;
$('stat-fewer').textContent = `${third.fewerCrashesPct}%`;
for (const r of main) {
  const row = $('rows').insertRow();
  for (const text of [r.adoption ? `${r.adoption * 100}%` : 'None', r.crashes, r.severe, r.medianSecondsToFirstWarning === null ? 'No warning' : `${r.medianSecondsToFirstWarning} s`]) row.insertCell().textContent = text;
}
show();
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) $('play').click();
