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

// wspólna drabina: tylko od najstarszego, same liczby
a.send({ t: 'drab', l: [[3, 0, 1, 5, 2, 30, 1], ['x'], [1, 'tekst', 1, 1, 1, 1, 1e9]] });
const drab = await b.next();
assert.deepEqual([drab.t, drab.id, drab.l], ['drab', a.me.id, [[3, 0, 1, 5, 2, 30, 1], [1, 0, 1, 1, 1, 1, 999]]]);
b.send({ t: 'drab', l: [[3, 0, 1, 5, 2, 30, 1]] });
await wait(200);
assert.equal(a.got.length, 0, 'drabina od młodszego odrzucona');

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

// gar paczki
const pot = code();
const web = base.replace(/^ws/, 'http');
const gar = async (room, body) => {
  const r = await fetch(`${web}/gar?room=${room}`, { method: 'POST', body: JSON.stringify(body) });
  return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null };
};
const A = 'AAAAAAAAAAAAAAAA', B = 'BBBBBBBBBBBBBBBB';
assert.equal((await gar('PUB1', { who: A, op: 'sync' })).status, 400, 'publiczny pokój nie ma garu');
assert.equal((await gar(pot, { who: 'x', op: 'sync' })).status, 400);
assert.equal((await gar(pot, { who: A, op: 'nic' })).status, 400);
assert.equal((await gar(pot, { who: A, op: 'sync', smiec: 'x'.repeat(2000) })).status, 413);
const s1 = (await gar(pot, { who: A, op: 'sync' })).body;
assert.equal(s1.you, 1);
assert.equal(JSON.stringify(s1).includes(A), false, 'token nie wraca');
const death = { who: A, op: 'death', u: 'ZGON0001', m: 5e12, d: 99, eq: { head: { type: 'jaw', tier: 9 } }, killer: { sp: '<b>', hue: 30, r: 90 }, chat: 'hej' };
await gar(pot, death);
const s2 = (await gar(pot, death)).body; // powtórka po zerwaniu
assert.equal(s2.bones.length, 1);
assert.equal(s2.bones[0].m, 1e8);
assert.equal(s2.bones[0].d, 9);
assert.equal(s2.nems.length, 1);
assert.deepEqual([s2.nems[0].sp, s2.nems[0].r, s2.nems[0].lvl], ['', 2.5, 1]);
assert.equal(JSON.stringify(s2).includes('hej'), false);
const nem = s2.nems[0].id;
assert.equal((await gar(pot, { who: A, op: 'avenge', u: 'SAM00001', nem })).body.nems.length, 1, 'sam siebie nie pomścisz');
const s3 = (await gar(pot, { who: B, op: 'avenge', u: 'ZEMSTA01', nem })).body;
assert.equal(s3.you, 2);
assert.equal(s3.nems.length, 0);
const s4 = (await gar(pot, { who: A, op: 'sync', since: s2.seq })).body;
assert.deepEqual(s4.news.map((x) => [x.kind, x.who, x.by]), [['avenged', 1, 2]]);
// nemezis, który zjada kolejnego, awansuje i zmienia ofiarę
const n2 = (await gar(pot, { who: A, op: 'death', u: 'ZGON0002', m: 300, killer: { sp: 'krab', r: 1.4 } })).body.nems[0].id;
const s5 = (await gar(pot, { who: B, op: 'death', u: 'ZGON0003', m: 200, nem: n2 })).body;
assert.deepEqual([s5.nems.length, s5.nems[0].lvl, s5.nems[0].of], [1, 2, 2]);
// wspólny licznik żarcia
assert.deepEqual([s5.fill, s5.goal, s5.boils], [0, 6000, 0]);
const feed = (who, u, f) => gar(pot, { who, op: 'feed', u, f });
assert.equal((await feed(A, 'ZARCIE01', 1e9)).body.fill, 1000, 'porcja przycięta');
assert.equal((await feed(A, 'ZARCIE01', 1000)).body.fill, 1000, 'powtórka nie tuczy');
assert.equal((await feed(B, 'ZARCIE02', -50)).body.fill, 1000, 'ujemnej nie ma');
for (let i = 0; i < 4; i++) await feed(B, `PORCJA0${i}`, 1000);
assert.equal((await feed(A, 'ZARCIE03', 900)).body.fill, 5900);
const full1 = (await feed(B, 'ZARCIE04', 250)).body;
assert.deepEqual([full1.fill, full1.boils], [150, 1], 'pełny gar kipi, nadmiar zostaje');
assert.deepEqual(full1.news.at(-1) && [full1.news.at(-1).kind, full1.news.at(-1).who], ['pot', 2]);
assert.equal((await gar(pot, { who: A, op: 'feed', f: 5 })).status, 400, 'bez id nie ma dokarmiania');

// stałe imię na żywo
const named = await open(pot);
named.send({ t: 'join', v: 2, who: A });
assert.equal((await named.next()).k, s1.players[0].k);

console.log('OK');
process.exit(0);
