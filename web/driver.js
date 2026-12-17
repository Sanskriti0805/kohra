import { createStopDetector } from './shared/detect.mjs';

const $ = (id) => document.getElementById(id);
const demo = new URLSearchParams(location.search).has('demo');
const room = demo ? `demo-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => (b % 36).toString(36)).join('')}` : undefined;
const url = window.SOCKET_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`;
const newTrip = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

// A socket that reconnects by itself and never queues old positions.
function connect(onMessage, onState) {
  let ws, wait = 500;
  (function open() {
    ws = new WebSocket(url);
    ws.onopen = () => { wait = 500; onState(true); };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => { onState(false); setTimeout(open, wait); wait = Math.min(wait * 2, 8000); };
  })();
  return (message) => { if (ws.readyState !== 1) return false; ws.send(JSON.stringify({ ...message, room })); return true; };
}

const trip = newTrip();
let here = null, alert = null, alertAt = 0, spoken = '', online = false, send, offRoad = false, pendingStop = false, stopSentAt = 0;

const TEXT = {
  slow: ['आगे गाड़ी रुकी है। धीरे चलें।', 'A vehicle has stopped ahead. Slow down now.'],
  crash: ['आगे टक्कर की सूचना है। धीरे करें, सड़क पर न रुकें।', 'Crash reported ahead. Slow down. Do not stop on the road.'],
};
const remaining = () => Math.max(0, alert.distance - ((here?.speed ?? 0) / 3.6) * ((Date.now() - alertAt) / 1000));
const nice = (m) => (m >= 950 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(50, Math.round(m / 50) * 50)} m`);

function speak(level, m) {
  const step = m > 1500 ? 'far' : m > 700 ? 'near' : 'close';
  const key = `${alert.incidentId}:${level}:${step}`;
  if (key === spoken) return;
  spoken = key;
  const far = m >= 950 ? `${(m / 1000).toFixed(1)} किलोमीटर` : `${Math.round(m / 50) * 50} मीटर`;
  const line = new SpeechSynthesisUtterance(`सावधान। ${far} ${TEXT[level][0]}`);
  line.lang = 'hi-IN';
  speechSynthesis.cancel();
  speechSynthesis.speak(line);
  navigator.vibrate?.([400, 150, 400]);
}

function render() {
  document.body.dataset.level = alert?.level ?? '';
  $('distance').hidden = !alert;
  if (!here) return;
  if (alert) {
    const m = remaining();
    $('distance').textContent = nice(m);
    [$('hindi').textContent, $('english').textContent] = TEXT[alert.level];
    speak(alert.level, m);
  } else {
    $('hindi').textContent = 'अभी कोई सूचना नहीं';
    $('english').textContent = 'Nothing reported ahead. That does not mean the road is clear.';
  }
  const speed = `${Math.round(here.speed)} km/h`;
  $('status').textContent = !online ? 'No connection. Warnings cannot reach you.' : offRoad ? `${speed}. You are not on the Yamuna Expressway.` : `${demo ? 'Demo drive. ' : ''}${speed}`;
}

function onMessage(m) {
  if (m.type === 'alert') { alert = m; alertAt = Date.now(); offRoad = false; }
  if (m.type === 'nothing-known') { alert = null; spoken = ''; offRoad = false; }
  if (m.type === 'off-road') { alert = null; offRoad = true; }
  if (m.type === 'reported' || m.type === 'not-counted') pendingStop = false;
  if (m.type === 'reported') $('report').textContent = 'Reported. Move away from the road if you can. Call 112.';
  if (m.type === 'not-counted') $('report').textContent = 'Not sent: you were not driving just now';
  render();
}
const body = () => ({ trip, lat: here.lat, lon: here.lon, heading: here.heading, speed: here.speed });
// A stop is resent until the service confirms it. Repeats are harmless: one vehicle counts once.
function sendStop() {
  pendingStop = true;
  stopSentAt = Date.now();
  send({ type: 'stopped', ...body() });
}

const detect = createStopDetector();
let checkedInAt = 0;
function onPosition(p) {
  const heading = p.speed > 5 ? p.heading : here?.heading; // a still phone has no heading, so keep the last one
  here = { ...p, heading };
  if (detect(Date.now(), p.speed)) sendStop();
  if (Date.now() - checkedInAt >= 5000 && send({ type: 'check-in', ...body() })) checkedInAt = Date.now();
  if (p.speed >= 20) pendingStop = false;
  if (p.speed >= 20) $('report').textContent = 'I have stopped on the road';
  render();
}

function realDrive() {
  let previous = null;
  navigator.geolocation.watchPosition(({ coords: c, timestamp }) => {
    if (c.accuracy > 60) { $('status').textContent = 'Waiting for a better GPS signal'; return; }
    let { speed, heading } = c;
    if (previous && (speed === null || !Number.isFinite(heading))) {
      const dy = (c.latitude - previous.lat) * 111320;
      const dx = (c.longitude - previous.lon) * 111320 * Math.cos((c.latitude * Math.PI) / 180);
      const seconds = (timestamp - previous.at) / 1000;
      if (speed === null && seconds > 0) speed = Math.hypot(dx, dy) / seconds;
      if (!Number.isFinite(heading)) heading = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    }
    previous = { lat: c.latitude, lon: c.longitude, at: timestamp };
    onPosition({ lat: c.latitude, lon: c.longitude, speed: Math.min(220, (speed ?? 0) * 3.6), heading });
  }, (e) => { $('status').textContent = e.code === 1 ? 'Location is blocked. Allow it in your browser settings.' : 'No GPS signal'; }, { enableHighAccuracy: true, maximumAge: 0 });
}

// The demo drives a pretend vehicle down the real road, against the real service.
async function demoDrive() {
  const { createRoad } = await import('./shared/road.mjs');
  const road = createRoad(await (await fetch('shared/yamuna-expressway.json')).json());
  let m = 103000;
  setInterval(() => {
    const speed = alert && Date.now() - alertAt > 0 ? Math.max(30, here.speed - 7) : Math.min(80, (here?.speed ?? 80) + 4);
    m -= speed / 3.6;
    onPosition({ ...road.at(m, 'noida'), speed });
  }, 1000);
  $('hazard').hidden = false;
  let stops = 0;
  $('hazard').onclick = () => {
    const at = m - 1800 + stops * 60;
    const other = newTrip();
    stops++;
    const tell = connect(() => {}, (up) => {
      if (!up || !tell) return;
      tell({ type: 'check-in', trip: other, speed: 80, ...road.at(at + 40, 'noida') });
      setTimeout(() => tell({ type: 'stopped', trip: other, speed: 0, ...road.at(at, 'noida') }), 800);
    });
    $('hazard').textContent = 'Make a second vehicle stop';
    if (stops === 2) $('hazard').hidden = true;
  };
}

$('start').onclick = async () => {
  $('start').hidden = true;
  $('report').hidden = demo;
  speechSynthesis.speak(new SpeechSynthesisUtterance('')); // phones only allow speech after a tap
  try { await navigator.wakeLock?.request('screen'); } catch { /* the screen may dim */ }
  send = connect(onMessage, (up) => { online = up; render(); });
  $('status').textContent = 'Finding your position';
  if (demo) demoDrive(); else realDrive();
};
$('report').onclick = () => { if (here) sendStop(); };
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && here) navigator.wakeLock?.request('screen').catch(() => {});
});
setInterval(() => {
  if (pendingStop && Date.now() - stopSentAt >= 2000) sendStop();
  render();
}, 500);
if (demo) { $('english').textContent = 'This drives a pretend car on the real Yamuna Expressway. Sound on.'; $('hindi').textContent = 'डेमो'; $('start').textContent = 'Start the demo'; }
