// Test protokołu na działającym serwerze: `npm run dev`, potem `npm test` (inny adres: WS=ws://host:port).
import assert from 'node:assert/strict';

const base = process.env.WS ?? 'ws://127.0.0.1:8787';
const code = () => Array.from({ length: 10 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(room) {
  const ws = new WebSocket(`${base}/ws?room=${room}`);
  const got = [];
  const closed = new Promise((r) => { ws.onclose = (e) => r(e.code); });
  ws.onmessage = (e) => got.push(e.data === 'pong' ? { t: 'pong' } : JSON.parse(e.data));
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const send = (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  const next = async () => { for (let i = 0; i < 100 && !got.length; i++) await wait(20); return got.shift(); };
  return { ws, send, next, got, closed };
}
const join = async (room) => { const p = await open(room); p.send({ t: 'join', v: 2, eq: { head: { type: 'jaw', tier: 9 }, x: 1 } }); p.me = await p.next(); return p; };

const room = code();
const a = await join(room), b = await join(room);
assert.equal(a.me.t, 'welcome');
assert.equal(b.me.peers.length, 1);
assert.notEqual(a.me.k, b.me.k);
assert.deepEqual(b.me.peers[0].eq, { head: { type: 'jaw', tier: 3 } });
assert.equal((await a.next()).t, 'join');

a.send('ping');
assert.equal((await a.next()).t, 'pong');

a.send({ t: 's', x: 0, y: 0, a: 0, m: 100, chat: 'hej' });
const state = await b.next();
assert.equal(state.t, 's');
assert.equal(state.chat, undefined, 'serwer nie przekazuje obcych pól');
b.send({ t: 's', x: 50, y: 0, a: 0, m: 100 });
await a.next();

b.send({ t: 'got', to: a.me.id, g: 50 });
await wait(200);
assert.equal(a.got.length, 0, 'łup bez trafienia odrzucony');

a.send({ t: 'hit', to: b.me.id });
a.send({ t: 'hit', to: b.me.id });
assert.equal((await b.next()).t, 'hit');
await wait(100);
assert.equal(b.got.length, 0, 'drugie trafienie za wcześnie');
b.send({ t: 'got', to: a.me.id, g: 1e9 });
b.send({ t: 'got', to: a.me.id, g: 5 });
b.send({ t: 'ko', to: a.me.id });
assert.equal((await a.next()).g, 10, 'łup przycięty do 10% masy ofiary');
assert.equal((await a.next()).t, 'ko');

a.send({ t: 's', x: 9e6, y: 0, a: 0, m: 100 });
await b.next();
await wait(1000);
a.send({ t: 'hit', to: b.me.id });
await wait(200);
assert.equal(b.got.length, 0, 'trafienie z daleka odrzucone');

b.ws.close();
assert.equal((await a.next()).t, 'left');

const full = code();
for (let i = 0; i < 8; i++) await join(full);
const ninth = await open(full);
ninth.send({ t: 'join', v: 2 });
assert.equal(await ninth.closed, 4002);

for (const [payload, expected] of [['nie json', 1007], ['x'.repeat(5000), 1009], [{ t: 'join', v: 1 }, 1002]]) {
  const p = await open(code());
  p.send(payload);
  assert.equal(await p.closed, expected);
}
const flood = await join(code());
for (let i = 0; i < 100; i++) flood.send({ t: 's', x: 0, y: 0, a: 0, m: 1 });
assert.equal(await flood.closed, 1008);

const stranger = await join('PUB1');
assert.equal(stranger.me.t, 'welcome');
await assert.rejects(open('PUB0'));
await assert.rejects(open('KROTKI'));

console.log('OK');
process.exit(0);
