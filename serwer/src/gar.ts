// Gar paczki: to, co zostaje w prywatnym pokoju, gdy nikt akurat nie gra.
// Same liczby i krótkie identyfikatory, żadnego wolnego tekstu. Token gracza nigdy nie wraca w odpowiedzi.
export const TOKEN = /^[A-HJ-NP-Z2-9]{16}$/;
export const MAX_BODY = 1024;
export const MAX_PLAYERS_EVER = 14; // tyle jest imion w liście po stronie gry
const BONES = 30;
const NEWS = 40;
const SEEN = 100;
/** Ile kęsów (drobina = 1, stwór = 5) trzeba, żeby gar zakipiał. Gra czyta to z odpowiedzi, więc da się stroić bez nowej apki. */
export const POT_GOAL = 6000;
/** Najwięcej kęsów w jednym zgłoszeniu. */
export const FEED_MAX = 1000;
const SLOTS = ['head', 'L1', 'R1', 'L2', 'R2', 'L3', 'R3', 'tail'];

export type Equipment = Record<string, { type: string; tier: number }>;
interface Member { t: string; id: number; k: number }
interface Bones { id: number; by: number; m: number; d: number; eq: Equipment }
interface Nemesis { id: number; of: number; sp: string; hue: number; r: number; lvl: number; eq: Equipment }
/** kind: death | boil | ate | avenged | pot (wspólny gar zakipiał); who: kogo dotyczy, by: kto to zrobił */
interface News { n: number; kind: string; who: number; by: number }
export interface Pot { seq: number; members: Member[]; bones: Bones[]; nems: Nemesis[]; news: News[]; seen: string[]; fill?: number; boils?: number; fed?: Record<number, string> }

export const emptyPot = (): Pot => ({ seq: 0, members: [], bones: [], nems: [], news: [], seen: [] });

export const num = (v: unknown, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;

export function equipment(raw: unknown): Equipment {
  const out: Equipment = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const slot of SLOTS) {
    const part = (raw as Record<string, { type?: unknown; tier?: unknown } | undefined>)[slot];
    if (part && typeof part.type === 'string' && /^[a-z]{1,12}$/.test(part.type)) {
      out[slot] = { type: part.type, tier: Math.round(num(part.tier, 1, 3)) };
    }
  }
  return out;
}

/** Drabina Gara do pokazania innym: do 6 wpisów po 7 liczb (imię to numer w puli gry, żadnego tekstu). */
export function ladder(raw: unknown): number[][] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 6)
    .filter((e): e is unknown[] => Array.isArray(e) && e.length === 7)
    .map((e) => e.map((v) => Math.round(num(v, 0, 999))));
}

const species = (v: unknown): string => (typeof v === 'string' && /^[a-z_]{0,16}$/.test(v) ? v : '');

/** Zmienia `pot` w miejscu. `dirty`: trzeba zapisać. */
export function apply(pot: Pot, msg: Record<string, unknown>): { status: number; body: object; dirty: boolean } {
  const bad = (status: number, error: string) => ({ status, body: { error }, dirty: false });
  const who = typeof msg.who === 'string' && TOKEN.test(msg.who) ? msg.who : '';
  if (!who) return bad(400, 'who');
  let dirty = false;
  let me = pot.members.find((p) => p.t === who);
  if (!me) {
    if (pot.members.length >= MAX_PLAYERS_EVER) return bad(403, 'full');
    const free = [...Array(MAX_PLAYERS_EVER).keys()].filter((k) => !pot.members.some((p) => p.k === k));
    me = { t: who, id: pot.members.length + 1, k: free[Math.floor(Math.random() * free.length)] ?? 0 };
    pot.members.push(me);
    dirty = true;
  }

  const op = msg.op;
  const uid = typeof msg.u === 'string' && /^[A-Z0-9]{8,16}$/.test(msg.u) ? `${me.id}:${msg.u}` : '';
  if (op === 'death' || op === 'boil' || op === 'avenge' || op === 'feed') {
    if (!uid) return bad(400, 'u');
    // dokarmień jest dużo, więc nie wypychają z `seen` śmierci i pomst: gra ma w drodze jedno naraz,
    // wystarczy pamiętać ostatnie każdego gracza
    const repeat = op === 'feed' ? pot.fed?.[me.id] === uid : pot.seen.includes(uid);
    if (!repeat) {
      if (op === 'feed') pot.fed = { ...pot.fed, [me.id]: uid };
      else pot.seen = [...pot.seen, uid].slice(-SEEN);
      dirty = true;
      const news = (kind: string, whom: number, by: number) => {
        pot.news = [...pot.news, { n: ++pot.seq, kind, who: whom, by }].slice(-NEWS);
      };
      if (op === 'feed') {
        const fill = (pot.fill ?? 0) + Math.round(num(msg.f, 0, FEED_MAX));
        if (fill >= POT_GOAL) {
          pot.boils = (pot.boils ?? 0) + 1;
          news('pot', me.id, me.id);
        }
        pot.fill = fill % POT_GOAL;
      } else if (op === 'avenge') {
        const at = pot.nems.findIndex((x) => x.id === msg.nem);
        const nem = pot.nems[at];
        if (nem && nem.of !== me.id) {
          pot.nems.splice(at, 1);
          news('avenged', nem.of, me.id);
        }
      } else {
        const m = Math.round(num(msg.m, 1, 1e8));
        pot.bones = [...pot.bones, { id: ++pot.seq, by: me.id, m, d: Math.round(num(msg.d, 0, 9)), eq: equipment(msg.eq) }].slice(-BONES);
        if (op === 'boil') {
          news('boil', me.id, me.id);
        } else {
          const old = pot.nems.find((x) => x.id === msg.nem);
          const killer = msg.killer as Record<string, unknown> | undefined;
          if (old) {
            // zjadł kolejnego: awansuje i teraz trzeba pomścić tego
            old.lvl = Math.min(5, old.lvl + 1);
            old.of = me.id;
            pot.nems = pot.nems.filter((x) => x === old || x.of !== old.of);
            news('ate', me.id, old.id);
          } else if (killer && typeof killer === 'object') {
            const id = ++pot.seq;
            pot.nems = [...pot.nems.filter((x) => x.of !== me!.id), {
              id, of: me.id, sp: species(killer.sp), hue: Math.round(num(killer.hue, 0, 360)),
              r: num(killer.r, 1, 2.5), lvl: 1, eq: equipment(killer.eq),
            }];
            news('ate', me.id, id);
          } else {
            news('death', me.id, 0);
          }
        }
      }
    }
  } else if (op !== 'sync') {
    return bad(400, 'op');
  }

  const since = num(msg.since, 0, Number.MAX_SAFE_INTEGER);
  return {
    status: 200,
    dirty,
    body: {
      you: me.id,
      seq: pot.seq,
      players: pot.members.map(({ id, k }) => ({ id, k })),
      bones: pot.bones,
      nems: pot.nems,
      news: pot.news.filter((x) => x.n > since),
      fill: pot.fill ?? 0,
      goal: POT_GOAL,
      boils: pot.boils ?? 0,
    },
  };
}
