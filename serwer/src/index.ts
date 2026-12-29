// Serwer „Razem w zupie”. Jeden pokój = jeden Durable Object, który tylko przekazuje stan graczy:
// jedzenie i potwory liczy każdy telefon sam. Żadnych danych osobowych i żadnego wolnego tekstu.
import { DurableObject } from 'cloudflare:workers';
import { MAX_BODY, TOKEN, apply, emptyPot, equipment, ladder, num, type Equipment, type Pot } from './gar';

interface Env {
  ROOM: DurableObjectNamespace<Room>;
  ASSETS: Fetcher;
}

/** Prywatny pokój: 10 znaków z alfabetu bez 0/O i 1/I (ok. 50 bitów, nie do zgadnięcia).
 *  Publiczne PUB1…PUB9: klient wchodzi do pierwszego, w którym jest miejsce. */
const CODE = /^([A-HJ-NP-Z2-9]{10}|PUB[1-9])$/;
const MAX_PLAYERS = 8;
const MAX_SOCKETS = 12;
const MAX_MESSAGE = 1024;
/** Gar paczki: tylko prywatne pokoje, tyle zapytań na minutę na jeden gar. */
const PRIVATE = /^[A-HJ-NP-Z2-9]{10}$/;
const POT_PER_MINUTE = 60;
/** Liczba imion w liście po stronie gry (siec.js). */
const NAMES = 14;
const BURST = 40;
const PER_SECOND = 20;
const HIT_EVERY_MS = 900;
const HIT_ANSWER_MS = 2000;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      const code = url.searchParams.get('room') ?? '';
      if (!CODE.test(code)) return new Response('bad room', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(request);
    }
    if (url.pathname === '/gar') {
      const code = url.searchParams.get('room') ?? '';
      if (!PRIVATE.test(code)) return new Response('bad room', { status: 400 });
      if (request.method !== 'POST') return new Response('post only', { status: 405 });
      if (Number(request.headers.get('Content-Length') ?? MAX_BODY + 1) > MAX_BODY) return new Response('size', { status: 413 });
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(request);
    }
    const page = await env.ASSETS.fetch(request);
    if (!page.headers.get('content-type')?.includes('text/html')) return page;
    // strona podana stąd wie, że serwer jest pod tym samym adresem
    return new HTMLRewriter()
      .on('head', { element: (head) => { head.prepend('<script>window.ROSOL_SERWER="auto"</script>', { html: true }); } })
      .transform(page);
  },
};

/** Przeżywa uśpienie obiektu razem z gniazdem. */
interface Player { id: number; k: number; eq: Equipment }
/** Tylko w pamięci: po uśpieniu buduje się od nowa. */
interface Live { budget: number; at: number; x: number; y: number; m: number; hitAt: number; hitBy: Map<number, number> }

/** Hojny zasięg ciała: promień jak w grze razy długość ogona, z zapasem na opóźnienia. */
const reach = (mass: number): number => (9 + 2.2 * Math.pow(mass, 0.42)) * 12;

export class Room extends DurableObject<Env> {
  private live = new Map<WebSocket, Live>();
  private asked = { at: 0, n: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === '/gar') return this.pot(request);
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('full', { status: 503 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const state = this.state(ws);
    const now = Date.now();
    state.budget = Math.min(BURST, state.budget + ((now - state.at) / 1000) * PER_SECOND);
    state.at = now;
    if (--state.budget < 0) return this.drop(ws, 1008, 'rate');
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) return this.drop(ws, 1009, 'size');
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(data) as Record<string, unknown>; } catch { return this.drop(ws, 1007, 'json'); }
    if (!msg || typeof msg !== 'object') return this.drop(ws, 1007, 'json');

    const me = this.player(ws);
    if (!me) {
      if (msg.t !== 'join' || msg.v !== 2) return this.drop(ws, 1002, 'version');
      return this.join(ws, equipment(msg.eq), msg.who);
    }
    if (msg.t === 's') {
      state.x = num(msg.x, -1e7, 1e7);
      state.y = num(msg.y, -1e7, 1e7);
      state.m = num(msg.m, 1, 1e8);
      this.others(ws, { t: 's', id: me.id, x: state.x, y: state.y, a: num(msg.a, -7, 7), m: state.m, dead: msg.dead ? 1 : 0 });
    } else if (msg.t === 'eq') {
      me.eq = equipment(msg.eq);
      ws.serializeAttachment(me);
      this.others(ws, { t: 'eq', id: me.id, eq: me.eq });
    } else if (msg.t === 'drab') {
      // wspólna drabina: tylko od tego, kto siedzi w pokoju najdłużej
      if (this.joined(ws).every(([, p]) => p.id > me.id)) this.others(ws, { t: 'drab', id: me.id, l: ladder(msg.l) });
    } else if (msg.t === 'hit' || msg.t === 'got' || msg.t === 'ko') {
      this.fight(ws, me, state, msg);
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.drop(ws, 1000, 'bye');
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.drop(ws, 1011, 'error');
  }

  /** Atakujący zgłasza trafienie, ofiara liczy stratę. Serwer pilnuje tempa, odległości i wielkości łupu. */
  private fight(ws: WebSocket, me: Player, state: Live, msg: Record<string, unknown>): void {
    const target = this.joined(ws).find(([, p]) => p.id === msg.to);
    if (!target) return;
    const [socket, other] = target;
    const theirs = this.state(socket);
    const now = Date.now();
    if (msg.t === 'hit') {
      if (now - state.hitAt < HIT_EVERY_MS) return;
      if (Math.hypot(theirs.x - state.x, theirs.y - state.y) > reach(state.m) + reach(theirs.m)) return;
      state.hitAt = now;
      theirs.hitBy.set(me.id, now);
      this.send(socket, { t: 'hit', id: me.id });
      return;
    }
    // odpowiedź na trafienie: ważna tylko wobec kogoś, kto przed chwilą trafił
    // ujemny czas = łup już oddany, zostaje tylko ewentualne „ko”
    const hit = state.hitBy.get(other.id);
    if (hit === undefined || now - Math.abs(hit) > HIT_ANSWER_MS) return;
    if (msg.t === 'got') {
      if (hit < 0) return;
      state.hitBy.set(other.id, -hit);
    } else {
      state.hitBy.delete(other.id);
    }
    this.send(socket, { t: msg.t, id: me.id, g: num(msg.g, 0, Math.min(state.m * 0.1, theirs.m * 0.2)) });
  }

  private async pot(request: Request): Promise<Response> {
    const now = Date.now();
    if (now - this.asked.at > 60_000) this.asked = { at: now, n: 0 };
    if (++this.asked.n > POT_PER_MINUTE) return new Response('rate', { status: 429 });
    const text = await request.text();
    if (text.length > MAX_BODY) return new Response('size', { status: 413 });
    let msg: unknown;
    try { msg = JSON.parse(text); } catch { return new Response('json', { status: 400 }); }
    if (!msg || typeof msg !== 'object') return new Response('json', { status: 400 });
    const pot = (await this.ctx.storage.get<Pot>('pot')) ?? emptyPot();
    const out = apply(pot, msg as Record<string, unknown>);
    if (out.dirty) await this.ctx.storage.put('pot', pot);
    return Response.json(out.body, { status: out.status });
  }

  /** `who`: token z garu paczki; kto go ma, dostaje zawsze to samo imię (o ile wolne). */
  private async join(ws: WebSocket, eq: Equipment, who: unknown): Promise<void> {
    const pot = typeof who === 'string' && TOKEN.test(who) ? await this.ctx.storage.get<Pot>('pot') : undefined;
    const own = pot?.members.find((p) => p.t === who)?.k;
    const players = this.joined(ws).map(([, p]) => p);
    if (players.length >= MAX_PLAYERS) return this.drop(ws, 4002, 'full');
    const id = 1 + Math.max(0, ...players.map((p) => p.id));
    const free = [...Array(NAMES).keys()].filter((k) => !players.some((p) => p.k === k));
    const k = own !== undefined && free.includes(own) ? own : free[Math.floor(Math.random() * free.length)] ?? 0;
    const me: Player = { id, k, eq };
    ws.serializeAttachment(me);
    this.send(ws, { t: 'welcome', id, k: me.k, peers: players });
    this.others(ws, { t: 'join', ...me });
  }

  private player(ws: WebSocket): Player | null {
    return (ws.deserializeAttachment() as Player | null) ?? null;
  }

  private joined(except: WebSocket): [WebSocket, Player][] {
    const out: [WebSocket, Player][] = [];
    for (const socket of this.ctx.getWebSockets()) {
      const p = socket === except ? null : this.player(socket);
      if (p) out.push([socket, p]);
    }
    return out;
  }

  private state(ws: WebSocket): Live {
    let s = this.live.get(ws);
    if (!s) {
      s = { budget: BURST, at: Date.now(), x: 0, y: 0, m: 1, hitAt: 0, hitBy: new Map() };
      this.live.set(ws, s);
    }
    return s;
  }

  private send(ws: WebSocket, msg: object): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* gniazdo właśnie się zamyka */ }
  }

  private others(ws: WebSocket, msg: object): void {
    for (const [socket] of this.joined(ws)) this.send(socket, msg);
  }

  private drop(ws: WebSocket, code: number, reason: string): void {
    const me = this.player(ws);
    ws.serializeAttachment(null);
    this.live.delete(ws);
    if (me) this.others(ws, { t: 'left', id: me.id });
    try { ws.close(code, reason); } catch { /* już zamknięte */ }
  }
}
