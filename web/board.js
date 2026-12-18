// A screen for a toll plaza: it reaches drivers who do not have the app.
import { connect } from './socket.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const road = await (await fetch('shared/yamuna-expressway.json')).json();
const TOWARDS = { [road.forward]: ['Agra', 'आगरा'], [road.backward]: ['Greater Noida', 'ग्रेटर नोएडा'] };
const plaza = road.plazas.find((p) => p.id === query.get('plaza'));
const to = TOWARDS[query.get('to')] ? query.get('to') : null;
const room = /^demo-[a-z0-9]{8}$/.test(query.get('room') ?? '') ? query.get('room') : undefined;

const TEXT = {
  crash: ['आगे टक्कर की सूचना', 'Crash reported ahead'],
  slow: ['आगे गाड़ी रुकी है', 'Vehicle stopped ahead'],
};
const km = (m) => `${m >= 10_000 ? Math.round(m / 1000) : (m / 1000).toFixed(1)} km`;
const detail = (i) => `${i.reports === 1 ? '1 vehicle' : `${i.reports} vehicles`} reported it, ${i.minutes < 1 ? 'just now' : `${i.minutes} min ago`}`;

if (!plaza || !to) {
  $('where').textContent = 'Choose a toll plaza and direction';
  $('choose').hidden = false;
  $('sign').hidden = true;
  for (const p of road.plazas) {
    for (const dir of Object.keys(TOWARDS)) {
      const link = document.createElement('a');
      link.href = `?plaza=${p.id}&to=${dir}${room ? `&room=${room}` : ''}`;
      link.textContent = `${p.name} toll plaza, towards ${TOWARDS[dir][0]}`;
      $('choose').appendChild(document.createElement('li')).appendChild(link);
    }
  }
} else {
  let heardAt = 0, incidents = [];
  $('where').textContent = `${plaza.name} toll plaza, towards ${TOWARDS[to][0]}${room ? '. Demo' : ''}`;

  function render() {
    // A screen that has stopped updating must say so, not keep showing old news.
    const stale = Date.now() - heardAt > 20_000;
    const first = incidents[0];
    document.body.dataset.level = stale ? 'stale' : first?.level ?? '';
    $('distance').hidden = stale || !first;
    if (stale) {
      $('hindi').textContent = 'यह स्क्रीन अभी अपडेट नहीं हो रही';
      $('english').textContent = 'This screen is not updating. Do not rely on it.';
      $('detail').textContent = $('advice').textContent = '';
    } else if (first) {
      [$('hindi').textContent, $('english').textContent] = TEXT[first.level];
      $('distance').textContent = km(first.distance);
      const more = incidents.length - 1;
      $('detail').textContent = `${detail(first)}${more ? `. ${more} more further on` : ''}`;
      $('advice').textContent = 'धीरे चलें। दूरी बनाए रखें। Slow down. Keep your distance.';
    } else {
      $('hindi').textContent = 'आगे कोई सूचना नहीं';
      $('english').textContent = 'Nothing reported ahead';
      $('detail').textContent = 'That does not mean the road is clear.';
      $('advice').textContent = 'कोहरे में धीरे चलें। In fog, drive only as fast as you can see.';
    }
  }

  const ask = () => send({ type: 'board', plaza: plaza.id, to });
  const send = connect(room, (m) => {
    if (m.type !== 'board') return;
    incidents = m.incidents;
    heardAt = Date.now();
    render();
  }, (up) => { if (up) ask(); });
  setInterval(ask, 2000);
  setInterval(render, 1000);
  render();
}
