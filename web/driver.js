import { createStopDetector } from './shared/detect.mjs';
import { connect } from './socket.js';

const $ = (id) => document.getElementById(id);
const random = (n, alphabet) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => alphabet[b % alphabet.length]).join('');
const newTrip = () => random(32, '0123456789abcdef');

// Three ways to open this page: a real drive, a demo on one phone, or a demo shared by two phones.
const query = new URLSearchParams(location.search);
let pair = query.get('pair');
if (pair === 'new') {
  pair = random(6, '123456789');
  history.replaceState(null, '', `?pair=${pair}&role=ahead`);
  query.set('role', 'ahead');
}
if (!/^\d{6}$/.test(pair ?? '')) pair = null;
const role = pair ? (query.get('role') === 'ahead' ? 'ahead' : 'behind') : null;
const badCode = query.has('pair') && !pair;
const demo = query.has('demo') || query.has('pair');
const room = pair ? `demo-pr${pair}` : demo ? `demo-${random(8, 'abcdefghijklmnopqrstuvwxyz0123456789')}` : undefined;

const trip = newTrip();
let here = null, alert = null, alertAt = 0, spoken = '', online = false, send, offRoad = false;
let pendingStop = false, stopSentAt = 0, reportedStop = false, finished = false;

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
  // Some phones have no Hindi voice and would stay silent, so those speak English.
  const voices = speechSynthesis.getVoices();
  const hindi = !voices.length || voices.some((v) => v.lang.toLowerCase().startsWith('hi'));
  const [amount, unit] = m >= 950 ? [(m / 1000).toFixed(1), ['किलोमीटर', 'kilometres']] : [Math.round(m / 50) * 50, ['मीटर', 'metres']];
  const line = new SpeechSynthesisUtterance(hindi
    ? `सावधान। ${amount} ${unit[0]} ${TEXT[level][0]}`
    : `Warning. In ${amount} ${unit[1]}. ${TEXT[level][1]}`);
  line.lang = hindi ? 'hi-IN' : 'en-IN';
  speechSynthesis.cancel();
  speechSynthesis.speak(line);
  navigator.vibrate?.([400, 150, 400]);
}

function render() {
  if (!here) return;
  document.body.dataset.level = finished ? '' : alert?.level ?? '';
  $('distance').hidden = !alert || finished;
  if (finished) {
    $('hindi').textContent = 'आप समय रहते धीमे हो गए।';
    $('english').textContent = 'You reached the stopped vehicle at 30 km/h, with time to stop. The demo is finished.';
  } else if (alert) {
    const m = remaining();
    $('distance').textContent = nice(m);
    [$('hindi').textContent, $('english').textContent] = TEXT[alert.level];
    speak(alert.level, m);
  } else if (reportedStop) {
    $('hindi').textContent = 'आपकी गाड़ी रुकी है। पीछे वालों को चेतावनी भेजी गई।';
    $('english').textContent = 'You have stopped. Vehicles behind are being warned.';
  } else {
    $('hindi').textContent = 'अभी कोई सूचना नहीं';
    $('english').textContent = 'Nothing reported ahead. That does not mean the road is clear.';
  }
  const speed = `${Math.round(here.speed)} km/h`;
  const label = pair ? `Demo ${pair}, vehicle ${role}. ` : demo ? 'Demo drive. ' : '';
  $('status').textContent = !online ? 'No connection. Warnings cannot reach you.' : offRoad ? `${speed}. You are not on the Yamuna Expressway.` : `${label}${speed}`;
}

function onMessage(m) {
  if (m.type === 'alert') { alert = m; alertAt = Date.now(); offRoad = false; }
  if (m.type === 'nothing-known') { alert = null; spoken = ''; offRoad = false; }
  if (m.type === 'off-road') { alert = null; offRoad = true; }
  if (m.type === 'reported' || m.type === 'not-counted') pendingStop = false;
  if (m.type === 'reported') { reportedStop = true; $('report').textContent = 'Reported. Move away from the road if you can. Call 112.'; }
  if (m.type === 'not-counted') $('report').textContent = m.reason === 'toll-plaza' ? 'Not sent: this is a toll plaza' : 'Not sent: you were not driving just now';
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
  if (p.speed >= 20) {
    pendingStop = reportedStop = false;
    $('report').textContent = 'I have stopped on the road';
  }
  render();
}

// Without location Kohra cannot warn anyone, so say that on the main sign and offer a retry.
function locationBlocked(watch) {
  if (watch !== undefined) navigator.geolocation.clearWatch(watch);
  here = null;
  $('status').textContent = 'Location is off';
  $('hindi').textContent = 'लोकेशन बंद है';
  $('english').textContent = 'Kohra needs your location to warn you. Allow location for this site in your browser settings, then try again.';
  $('report').hidden = true;
  $('start').textContent = 'Try again';
  $('start').hidden = false;
}

function realDrive() {
  if (!navigator.geolocation) return locationBlocked();
  let previous = null;
  const watch = navigator.geolocation.watchPosition(({ coords: c, timestamp }) => {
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
  }, (e) => { if (e.code === 1) locationBlocked(watch); else $('status').textContent = 'No GPS signal yet'; }, { enableHighAccuracy: true, maximumAge: 0 });
}

// The demo drives a pretend vehicle down the real road, against the real service.
async function demoDrive() {
  const { createRoad } = await import('./shared/road.mjs');
  const road = createRoad(await (await fetch('shared/yamuna-expressway.json')).json());
  // Paired phones take their place from the clock, so they agree without talking to each other.
  const lead = 145_000 - ((Date.now() / 1000) % 1500) * (80 / 3.6);
  let m = !pair ? 130_000 : role === 'ahead' ? lead : lead + 1800;
  let braking = false;

  const timer = setInterval(() => {
    const was = here?.speed ?? 80;
    const speed = braking ? Math.max(0, was - 25) : alert ? Math.max(30, was - 7) : Math.min(80, was + 4);
    m -= speed / 3.6;
    onPosition({ ...road.at(m, 'noida'), speed });
    if (role === 'behind' && alert && remaining() < 120) { finished = true; clearInterval(timer); render(); }
  }, 1000);

  // A pretend extra vehicle that stops at `at`, reporting like a real phone would.
  function ghostStop(at) {
    const other = newTrip();
    let started = false, confirmed = false;
    const tell = connect(room, (msg) => { confirmed ||= msg.type === 'reported'; }, (up) => {
      if (!up || started) return;
      started = true;
      tell({ type: 'check-in', trip: other, speed: 80, ...road.at(at + 40, 'noida') });
      const stop = () => tell({ type: 'stopped', trip: other, speed: 0, ...road.at(at, 'noida') });
      setTimeout(stop, 800);
      const again = setInterval(() => { if (confirmed) clearInterval(again); else stop(); }, 2800);
    });
  }

  let ghosts = 0;
  if (role === 'ahead') {
    $('hazard').textContent = 'Stop suddenly';
    $('hazard').hidden = false;
    $('hazard').onclick = () => {
      braking = !braking;
      $('hazard').textContent = braking ? 'Drive on' : 'Stop suddenly';
      $('second').hidden = !braking;
    };
    $('second').onclick = () => { ghosts++; ghostStop(m + 20 + ghosts * 20); $('second').hidden = true; };
  } else if (!pair) {
    $('hazard').hidden = false;
    $('hazard').onclick = () => {
      ghostStop(m - 1800 + ghosts * 60);
      ghosts++;
      $('hazard').textContent = 'Make a second vehicle stop';
      if (ghosts === 2) $('hazard').hidden = true;
    };
  }
  $('board').href = `board.html?plaza=agra&to=noida&room=${room}`;
  $('board').hidden = false;
}

$('start').onclick = async () => {
  $('start').hidden = true;
  $('report').hidden = demo;
  $('distance').hidden = true;
  speechSynthesis.speak(new SpeechSynthesisUtterance('')); // phones only allow speech after a tap
  try { await navigator.wakeLock?.request('screen'); } catch { /* the screen may dim */ }
  send ??= connect(room, onMessage, (up) => { online = up; render(); });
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

if (badCode) {
  $('status').textContent = 'Two-phone demo';
  $('hindi').textContent = 'कोड सही नहीं है';
  $('english').textContent = 'That code should be 6 digits. Go back and enter the code shown on the first phone.';
  $('start').hidden = true;
  $('board').textContent = 'Back to Kohra';
  $('board').href = './#try';
  $('board').target = '';
  $('board').hidden = false;
} else if (pair) {
  $('status').textContent = `Two-phone demo, vehicle ${role}`;
  $('distance').textContent = pair;
  $('distance').hidden = false;
  $('hindi').textContent = role === 'ahead' ? 'यह आगे वाली गाड़ी है' : 'यह पीछे वाली गाड़ी है';
  $('english').textContent = role === 'ahead'
    ? 'This phone is the vehicle ahead. On the second phone, open the two-phone demo and enter this code. Start both, then tap Stop suddenly here.'
    : 'This phone is the vehicle behind, about 1.8 km back. Turn the sound on, then start both phones.';
  $('start').textContent = 'Start';
} else if (demo) {
  $('english').textContent = 'This drives a pretend car on the real Yamuna Expressway. Sound on.';
  $('hindi').textContent = 'डेमो';
  $('start').textContent = 'Start the demo';
}
