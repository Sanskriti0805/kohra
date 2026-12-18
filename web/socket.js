// A socket that reconnects by itself and never queues old messages.
const url = window.SOCKET_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`;

export function connect(room, onMessage, onState) {
  let ws, wait = 500;
  (function open() {
    ws = new WebSocket(url);
    ws.onopen = () => { wait = 500; onState(true); };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => { onState(false); setTimeout(open, wait); wait = Math.min(wait * 2, 8000); };
  })();
  return (message) => { if (ws.readyState !== 1) return false; ws.send(JSON.stringify({ ...message, room })); return true; };
}
