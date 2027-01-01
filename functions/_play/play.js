// The server of Matsuri Lights: friends and challenge links, the daily ranking, the comparison on every
// courtyard, and the weekly tournament (docs/COMPETITION.md; every path is in server/API.md).
//
// It runs as a Cloudflare Pages Function at /play/* on the studio's site, on the free plan, with its tables
// (server/schema.sql) in a D1 database of its own, bound as PLAY_DB. Without that binding it answers 503:
// it never falls back to Voltix Analytics' database, which it shared until 20 November 2026.
//
// What a player is: an anonymous random id made on the phone for this alone (not the analytics id) and a name
// drawn from two lists of Japanese words, so there is no free text to moderate. The id is the player's only key,
// so it is never sent to anybody else.
//
// What is checked: every result comes with the lanterns that lit the courtyard, and the server runs
// the game's own rules (server/matsuri-rules.js, copied from game/index.html) to see that they light
// it. A time is taken as sent, within plausible bounds; it cannot be proved from the lanterns alone.
//
// The weeks close lazily: there is no scheduled job. The first time a player of a group is seen in a
// new week, that group's old week is settled (promotions, demotions) for everyone in it at once.
//
// D1 answers one query at a time, so every query here reads a few rows by an index, no request makes tables,
// and nothing reads or writes a whole table (what overloaded the shared database, docs/STATE.md, 20 November).

import { FAR } from './matsuri-rules.js';
import { FROM, COURTS, DAILY, FIRST } from './boards.js';
import { cleanName } from './names.js';

export const GAME = 'matsurilights';
const ID = /^[A-Za-z0-9-]{8,64}$/;
const DAY = 864e5;
export const TIERS = 10;
export const GROUP = 30;
export const WORDS_A = ['Hoshi', 'Tsuki', 'Hana', 'Kaze', 'Yuki', 'Sora', 'Umi', 'Mori', 'Kumo', 'Hikari', 'Nami', 'Akari', 'Momiji', 'Sakura', 'Kawa', 'Yama'];
export const WORDS_B = ['Koi', 'Tsuru', 'Usagi', 'Kitsune', 'Tanuki', 'Hotaru', 'Suzume', 'Kame', 'Neko', 'Shika', 'Fukuro', 'Tombo', 'Kujira', 'Chocho', 'Hato', 'Risu'];

export const dayNum = ms => Math.floor(ms / DAY);
// Weeks run Monday 00:00 to Sunday 23:59 UTC; day 0 (1 January 1970) was a Thursday.
export const weekOf = ms => Math.floor((dayNum(ms) + 3) / 7);
export const weekEnd = w => (w * 7 - 3 + 7) * DAY;
const dayStr = n => new Date(n * DAY).toISOString().slice(0, 10);
const strDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s) ? dayNum(Date.parse(s + 'T00:00:00Z')) : NaN;

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function nameFor(i, n) {
  const h = hash(i + ':' + n), h2 = hash(n + ':' + i);
  return WORDS_A[h % WORDS_A.length] + ' ' + WORDS_B[(h >>> 8) % WORDS_B.length] + ' ' + String(10 + h2 % 90);
}
// A name the player chose from the two lists; its two digits stay the player's own.
export function chosenName(i, a, b) { return WORDS_A[a] + ' ' + WORDS_B[b] + ' ' + String(10 + hash('n:' + i) % 90); }
// The player's picture: the crests of versions before 15, then the masks (game/index.html AVATARS, ML-064); which one a player shows is all that is kept.
export const AVATARS = ['sakura', 'ume', 'tsuki', 'seigaiha', 'momiji', 'hanabi', 'kikyo', 'asanoha', 'yukiwa', 'icho', 'tomoe', 'kiku',
  'okame', 'hyottoko', 'neko', 'usagi', 'tanuki', 'kitsune', 'tengu', 'koomote', 'karasu', 'oni', 'menpo', 'hannya',
  'fukuro', 'saru', 'daruma', 'tora', 'hime', 'kappa', 'shika', 'yukionna', 'shishi', 'raijin', 'kin', 'ryu'];
// Two masks are worn by last week's place, through this week only, and only if that many played (ML-065): nobody else is shown with one.
export const WEEK_MASKS = { ryu: 1, shishi: 3 }, WEEK_MIN = 3;
// What the group sees of a player (ML-031): playing, a tournament puzzle lit in the last three minutes;
// live, the Tournament screen or a tournament puzzle in the last five; offline otherwise.
export const presence = (now, seen, act) => act && now - act < 180000 ? 'playing' : seen && now - seen < 300000 ? 'live' : 'offline';
// How many of a group of n move up and down at the end of a week.
export function zones(n) {
  if (n >= 10) return { up: Math.round(n * 7 / 30), down: Math.round(n * 5 / 30) };
  if (n >= 4) return { up: 1, down: 1 };
  if (n >= 2) return { up: 1, down: 0 };
  return { up: 0, down: 0 };
}
// Points come from the league's own endless courtyards only (ML-022): the courtyard's size times the
// run's multiplier, FAR.leaguePts, the same function the game shows them with. Tonight is a ranking of
// its own and earns no points; the 96 courtyards of the festivals earn none.

// The bucket of a time for Tonight's ranking: to the second under two minutes, then 2, 5 and 15
// seconds, so a night has at most 750 buckets. Players in the same bucket share a rank.
export const bucket = t => t < 120 ? t : t < 300 ? t - t % 2 : t < 900 ? t - t % 5 : t - t % 15;

// Each layer is shown only when it has real people in it (ML-007: no invented rivals, ever).
export const DAILY_MIN = 5, COURT_MIN = 20, FRIENDS_MAX = 30;
// A courtyard's times are kept as counts in 32 bands, about a sixth wider each: band k holds the times up to BANDS[k]
// seconds, and the last one everything slower. A courtyard is one row, however many have lit it.
export const BANDS = [5, 6, 7, 8, 10, 12, 14, 16, 19, 22, 26, 30, 35, 41, 48, 56, 65, 76, 88, 103, 120, 140, 164, 191, 223, 260, 330, 420, 600, 1200, 2400];
export const band = t => { const k = BANDS.findIndex(x => t <= x); return k < 0 ? BANDS.length : k; };

// Links: where they point, the code (50 random bits: a guess is hopeless), and how long a challenge can be opened.
export const LINK = 'https://voltixstudios.pages.dev/matsurilights/c/';
const CODE = /^[0-9A-HJKMNP-TV-Z]{10}$/, ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', LINK_DAYS = 60, LINKS_A_DAY = 20;
const newCode = () => [...crypto.getRandomValues(new Uint8Array(10))].map(x => ALPHA[x & 31]).join('');

// The boards, made beforehand (server/sync-boards.mjs): making one can take longer than the free plan's 10 ms.
const unpack = s => { const w = parseInt(s, 10), c = s.slice(s.indexOf(':') + 1), g = []; for (let k = 0; k < c.length; k += w) g.push(c.slice(k, k + w)); return { w, h: g.length, g }; };
const made = (list, d, make) => { const s = list[strDay(d) - strDay(FROM)]; return s ? unpack(s) : make(d); };
export const dailyBoard = d => made(DAILY, d, FAR.daily);
export const firstBoard = d => made(FIRST, d, FAR.dailyFirst);
export const courtBoard = c => typeof c === 'string' && Object.hasOwn(COURTS, c) ? unpack(COURTS[c]) : null;

// Limits by address, in this server's memory only: an address is never written anywhere. Cloudflare may run
// several copies, so this slows abuse down rather than stopping it.
const hits = new Map();
function over(key, max, span, now, add = 1) {
  if (hits.size > 5000) hits.clear();
  let e = hits.get(key); if (!e || now - e.at >= span || now < e.at) { e = { at: now, n: 0 }; hits.set(key, e); }
  e.n += add; return e.n > max;
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS) });

async function player(db, i, now) {
  let p = await db.prepare('SELECT * FROM play_player WHERE g = ? AND i = ?').bind(GAME, i).first();
  if (!p) {
    await db.prepare('INSERT OR IGNORE INTO play_player (g, i, name, tier, created) VALUES (?, ?, ?, 0, ?)').bind(GAME, i, nameFor(i, 0), now).run();
    p = await db.prepare('SELECT * FROM play_player WHERE g = ? AND i = ?').bind(GAME, i).first();
  }
  return p;
}

// Settles every earlier week this player was in that is still open: their whole group moves at once.
async function settle(db, i, w) {
  const old = await db.prepare('SELECT m.w AS w, m.grp AS grp FROM play_member m JOIN play_group gr ON gr.g = m.g AND gr.w = m.w AND gr.grp = m.grp WHERE m.g = ? AND m.i = ? AND m.w < ? AND gr.closed = 0 ORDER BY m.w DESC LIMIT 5').bind(GAME, i, w).all();
  for (const o of old.results || []) {
    const rows = (await db.prepare('SELECT i, pts FROM play_member WHERE g = ? AND w = ? AND grp = ? ORDER BY pts DESC, i').bind(GAME, o.w, o.grp).all()).results || [];
    const z = zones(rows.length), moves = { 1: [], 0: [], '-1': [] };
    rows.forEach((r, k) => moves[k < z.up && r.pts > 0 ? 1 : k >= rows.length - z.down ? -1 : 0].push(r.i));
    const q = [db.prepare('UPDATE play_group SET closed = 1 WHERE g = ? AND w = ? AND grp = ? AND closed = 0').bind(GAME, o.w, o.grp)];
    // One statement for those who move up, one for those who stay and one for those who move down: the free plan
    // allows a request 50 queries. A player is in one group a week, so moved_week < w lets each player move once
    // for that week, even when two requests settle the same group at the same moment.
    for (const mv of [1, 0, -1]) if (moves[mv].length)
      q.push(db.prepare(`UPDATE play_player SET tier = MAX(0, MIN(${TIERS - 1}, tier + ?)), moved = ?, moved_week = ? WHERE g = ? AND moved_week < ? AND i IN (${moves[mv].map(() => '?').join()})`).bind(mv, mv, o.w, GAME, o.w, ...moves[mv]));
    await db.batch(q);
  }
}

async function membership(db, p, w, join) {
  const m = await db.prepare('SELECT * FROM play_member WHERE g = ? AND w = ? AND i = ?').bind(GAME, w, p.i).first();
  if (m || !join) return m;
  let gr = await db.prepare('SELECT grp FROM play_group WHERE g = ? AND w = ? AND tier = ? AND n < ? AND closed = 0 ORDER BY grp DESC LIMIT 1').bind(GAME, w, p.tier, GROUP).first();
  let grp;
  if (gr) grp = gr.grp;
  else {
    const mx = await db.prepare('SELECT MAX(grp) AS m FROM play_group WHERE g = ? AND w = ?').bind(GAME, w).first();
    grp = ((mx && mx.m !== null && mx.m !== undefined) ? mx.m : 0) + 1;
    await db.prepare('INSERT OR IGNORE INTO play_group (g, w, grp, tier, n, closed) VALUES (?, ?, ?, ?, 0, 0)').bind(GAME, w, grp, p.tier).run();
  }
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO play_member (g, w, i, grp, pts) VALUES (?, ?, ?, ?, 0)').bind(GAME, w, p.i, grp),
    db.prepare('UPDATE play_group SET n = n + 1 WHERE g = ? AND w = ? AND grp = ?').bind(GAME, w, grp),
  ]);
  return db.prepare('SELECT * FROM play_member WHERE g = ? AND w = ? AND i = ?').bind(GAME, w, p.i).first();
}

// Do these lanterns light this courtyard?
export function lights(p, lamps) {
  if (!p || !Array.isArray(lamps) || lamps.length > p.w * p.h) return false;
  const P = FAR.parse(p), b = new Int8Array(P.n);
  for (const c of lamps) { if (!Number.isInteger(c) || c < 0 || c >= P.n || P.wall[c] || b[c]) return false; b[c] = 1; }
  return FAR.finished(P, b);
}

// What is wrong with a solved board as it was sent, or null: the lanterns must light it, in a plausible time.
function wrongWith(p, lamps, t) {
  if (!lights(p, lamps)) return 'not lit';
  return t < Math.max(3, Math.ceil(lamps.length * 0.4)) || t > 7200 ? 'time' : null;
}

// The day's ranking for one player: nothing about the others until DAILY_MIN players are in it.
async function dailyStanding(db, d, i) {
  const [a, b] = await db.batch([db.prepare('SELECT t, h FROM play_daily WHERE g = ? AND i = ? AND d = ?').bind(GAME, i, d),
    db.prepare('SELECT b, n FROM play_dhist WHERE g = ? AND d = ? AND n > 0').bind(GAME, d)]);
  const me = a.results[0], mine = me ? { t: me.t, h: me.h } : null;
  let count = 0, below = 0; const mb = me && me.h === 0 ? bucket(me.t) : -1;
  for (const r of b.results) { count += r.n; if (r.b < mb) below += r.n; }
  if (count < DAILY_MIN) return { ready: 0, need: DAILY_MIN, count: null, rank: null, mine };
  return { ready: 1, count, rank: mb >= 0 ? 1 + below : null, mine };
}

// A friend is named to the game by a handle, never by their id. It means something only to this player.
const handleOf = (i, j) => hash('f:' + i + ':' + j).toString(36);
// ---------- the week's ranking of everybody (ML-063) ----------
// One light for each courtyard, or daily, lit without hints; whoever reached a number first is ahead at that number. The
// queries below read only the rows they need from the index: the players ahead of this one, never the whole table twice.
const AHEAD = 'SELECT COUNT(*) AS c FROM play_week WHERE g = ? AND w = ? AND (n > ? OR (n = ? AND at < ?)) AND i <> ?';
async function weekPlace(db, w, i, n, at) { return 1 + (await db.prepare(AHEAD).bind(GAME, w, n, n, at, i).first()).c; }
// A mask grows with the lights won wearing it (ML-066): this is the count, and stage() what the others are shown.
export const GROW = [10, 40];
const stage = n => n >= GROW[1] ? 3 : n >= GROW[0] ? 2 : 1;
async function weekAdd(db, i, w, now, av) {
  const key = [GAME, w, i], old = await db.prepare('SELECT n, at FROM play_week WHERE g = ? AND w = ? AND i = ?').bind(...key).first();
  await db.batch([db.prepare('INSERT INTO play_week (g, w, i, n, at) VALUES (?, ?, ?, 1, ?) ON CONFLICT (g, w, i) DO UPDATE SET n = n + 1, at = excluded.at').bind(...key, now),
    // old weeks go a few rows at a time, so that no request ever clears a table
    db.prepare('DELETE FROM play_week WHERE g = ?1 AND w < ?2 AND (w, i) IN (SELECT w, i FROM play_week WHERE g = ?1 AND w < ?2 LIMIT 3)').bind(GAME, w - 1)]);
  let x = null;
  if (AVATARS.includes(av)) {
    const q = await db.batch([db.prepare('INSERT INTO play_mask (g, i, av, n) VALUES (?, ?, ?, 1) ON CONFLICT (g, i, av) DO UPDATE SET n = n + 1 RETURNING n').bind(GAME, i, av),
      db.prepare("UPDATE play_player SET av = ? WHERE g = ? AND i = ? AND av = 'sakura'").bind(av, GAME, i)]);   // the mask the game gave a new player
    x = q[0].results[0].n;
  }
  const was = old ? await weekPlace(db, w, i, old.n, old.at) : null, me = await weekMe(db, i, w);
  return Object.assign({ was, x }, me);
}
// A player's place, how many are in the week, and the courtyards that would take them past the next one (null for the first).
async function weekMe(db, i, w) {
  const me = await db.prepare('SELECT n, at FROM play_week WHERE g = ? AND w = ? AND i = ?').bind(GAME, w, i).first();
  const count = (await db.prepare('SELECT COUNT(*) AS c FROM play_week WHERE g = ? AND w = ?').bind(GAME, w).first()).c;
  if (!me) return { w, count, rank: null, n: 0, up: null };
  const rank = await weekPlace(db, w, i, me.n, me.at);
  const next = rank > 1 ? await db.prepare('SELECT n FROM play_week WHERE g = ? AND w = ? ORDER BY n DESC, at LIMIT 1 OFFSET ?').bind(GAME, w, rank - 2).first() : null;
  return { w, count, rank, n: me.n, up: next ? next.n - me.n + 1 : null };
}
// the three first of last week, in order; nobody if too few played
async function weekBest(db, w) {
  const q = (await db.prepare('SELECT i FROM play_week WHERE g = ? AND w = ? ORDER BY n DESC, at LIMIT ?').bind(GAME, w - 1, WEEK_MIN).all()).results || [];
  return q.length < WEEK_MIN ? [] : q.slice(0, 3).map(x => x.i);
}
// ---------- names the players type (ML-068) ----------
// tn is the typed name, beside the one the game gave, which never goes away. Only a game that can report and hide a name (version 16 on, which
// says ut: 1 in every request) is sent typed ones; older versions, and the page a link opens, go on seeing the given name.
// Three players who report a name take it from whoever wears it, and nobody can have it again.
export const REPORTS_MAX = 3;
const typedNames = db => ({ prepare: q => db.prepare(q.replaceAll('p.name AS name', 'COALESCE(p.tn, p.name) AS name, p.tn IS NOT NULL AS ty')), batch: l => db.batch(l) });
const nameKey = n => n.normalize('NFKC').toLowerCase().replace(/[\s'_-]/gu, '');
const ty = x => x.ty ? { ty: 1 } : {};
const shownAv = (av, i, best) => WEEK_MASKS[av] && !(best.indexOf(i) >= 0 && best.indexOf(i) < WEEK_MASKS[av]) ? 'sakura' : av;
async function weekRows(db, i, w, off, lim, best) {
  const q = await db.prepare('SELECT k.i AS i, k.i = ? AS me, k.n AS n, p.name AS name, p.av AS av, m.n AS x FROM play_week k JOIN play_player p ON p.g = k.g AND p.i = k.i LEFT JOIN play_mask m ON m.g = k.g AND m.i = k.i AND m.av = p.av WHERE k.g = ? AND k.w = ? ORDER BY k.n DESC, k.at LIMIT ? OFFSET ?').bind(i, GAME, w, lim, off).all();
  return (q.results || []).map((x, k) => ({ r: off + k + 1, name: x.name, av: shownAv(x.av, x.i, best), lv: shownAv(x.av, x.i, best) === x.av ? stage(x.x || 0) : 1, n: x.n, me: x.me ? 1 : 0, ...ty(x) }));
}

async function friendList(db, i, d) {
  const rows = (await db.prepare('SELECT f.j AS j, p.name AS name, p.av AS av, x.t AS t, x.h AS h FROM play_friend f JOIN play_player p ON p.g = f.g AND p.i = f.j LEFT JOIN play_daily x ON x.g = f.g AND x.i = f.j AND x.d = ? WHERE f.g = ? AND f.i = ? AND f.off = 0').bind(d, GAME, i).all()).results;
  const me = await db.prepare('SELECT p.name AS name, p.av AS av, x.t AS t, x.h AS h FROM play_player p LEFT JOIN play_daily x ON x.g = p.g AND x.i = p.i AND x.d = ? WHERE p.g = ? AND p.i = ?').bind(d, GAME, i).first();
  const list = rows.map(r => ({ f: handleOf(i, r.j), name: r.name, av: r.av, t: r.t ?? null, h: r.h ?? null, me: 0, ...ty(r) }));
  if (me) list.push({ f: null, name: me.name, av: me.av, t: me.t ?? null, h: me.h ?? null, me: 1 });
  // without hints by time, then with hints by time, then those who have not lit it yet
  const key = r => r.t === null ? 2 : r.h ? 1 : 0;
  list.sort((x, y) => key(x) - key(y) || x.t - y.t || (x.name < y.name ? -1 : 1));
  return { d, friends: rows.length, max: FRIENDS_MAX, list };
}

// A board's name in a link: d2026-12-28 the daily, f2026-12-28 the small first daily, c1abcde a courtyard.
const about = l => l.b === '' ? { k: 'invite' } : { k: { d: 'daily', f: 'first', c: 'court' }[l.b[0]], [l.b[0] === 'c' ? 'c' : 'd']: l.b.slice(1), t: l.t, h: l.h };
const urlOf = l => LINK + '?c=' + l.code + (l.b ? '&b=' + l.b + '&t=' + l.t : '');

// The player's link for this board and time: the one there already is, or a new one. null: too many today.
async function linkFor(db, i, b, t, h, now, renew) {
  const all = (await db.prepare('SELECT code, b, t, h, at FROM play_link WHERE g = ? AND i = ?').bind(GAME, i).all()).results;
  const same = all.find(l => l.b === b && l.t === t && l.h === h && (b === '' || now - l.at < (LINK_DAYS - 7) * DAY));
  if (same && !renew) return same;
  if (all.filter(l => now - l.at < DAY).length >= LINKS_A_DAY) return null;
  const old = all.filter(l => l.b === '' ? renew && b === '' : now - l.at > LINK_DAYS * DAY).slice(0, 20), l = { code: newCode(), b, t, h, at: now };
  await db.batch(old.map(o => db.prepare('DELETE FROM play_link WHERE g = ? AND code = ?').bind(GAME, o.code))
    .concat([db.prepare('INSERT INTO play_link (g, code, i, b, t, h, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(GAME, l.code, i, b, t, h, now)]));
  return l;
}

// Whoever opens a link becomes a friend both ways. Not again if the link's owner had removed them: only the one
// who removed can undo it, by opening a link of the other's.
async function befriend(db, i, j) {
  const mine = await db.prepare('SELECT off FROM play_friend WHERE g = ? AND i = ? AND j = ?').bind(GAME, i, j).first();
  if (mine && mine.off === 0) return { friend: 1, fresh: 0 };
  if (mine && mine.off === 2) return { friend: 0, fresh: 0 };
  const n = (await db.prepare('SELECT i, COUNT(*) AS n FROM play_friend WHERE g = ? AND i IN (?, ?) AND off = 0 GROUP BY i').bind(GAME, i, j).all()).results;
  const full = n.find(r => r.n >= FRIENDS_MAX);
  if (full) return { friend: 0, fresh: 0, full: full.i === i ? 'you' : 'them' };
  await db.batch([[i, j], [j, i]].map(([a, z]) => db.prepare('INSERT INTO play_friend (g, i, j, off) VALUES (?, ?, ?, 0) ON CONFLICT (g, i, j) DO UPDATE SET off = 0').bind(GAME, a, z)));
  return { friend: 1, fresh: 1 };
}

// "This phone has been counted on this courtyard": the two hashed together, so the table says nothing of anybody.
async function seenKey(c, i) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(c + ':' + i));
  return [...new Uint8Array(h, 0, 10)].map(x => x.toString(16).padStart(2, '0')).join('');
}
// How a time compares with everybody's on a courtyard. faster is the share of the others in a slower band: those in
// the same band are not claimed as beaten, so it never says more than is true.
function courtStanding(row, t, counted) {
  if (!row || row.n < COURT_MIN) return { ready: 0, need: COURT_MIN };
  const hist = Array.from({ length: BANDS.length + 1 }, (_, k) => row['b' + k]);
  const out = { ready: 1, n: row.n, hist, faster: null };
  if (t) out.faster = Math.min(100, Math.floor(100 * hist.slice(band(t) + 1).reduce((a, x) => a + x, 0) / (row.n - (counted ? 1 : 0))));
  return out;
}

// Whatever goes wrong inside (the day's free allowance spent, the database busy) is answered as JSON, so that the
// game keeps its result and sends it later.
export async function handle(request, env, now = Date.now()) {
  try { return await route(request, env, now); }
  catch (e) { console.error('play', e && e.message); return json({ error: 'busy' }, 503); }
}

async function route(request, env, now) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  let db = env.PLAY_DB;
  if (!db || typeof db.prepare !== 'function') return json({ error: 'no store' }, 503);
  if (env.PLAY_OFF === '1') return json({ error: 'off' }, 503);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip && over('all:' + ip, 120, 60000, now)) return json({ error: 'slow' }, 429);
  const url = new URL(request.url), path = url.pathname.replace(/^\/play\/?/, '').replace(/\/$/, '');
  let b = {};
  if (request.method === 'POST') {
    try { const s = await request.text(); b = s.length > 4096 ? null : JSON.parse(s); } catch (e) { b = null; }
    if (!b || typeof b !== 'object') return json({ error: 'body' }, 400);
  }
  else b = Object.fromEntries(url.searchParams);
  if (b.g !== GAME) return json({ error: 'game' }, 400);
  const ut = b.ut == 1, own = p => ut && p.tn || p.name; if (ut) db = typedNames(db);

  // A link looked at, or opened. GET open says what it is and needs no player (the page of the site has none);
  // POST accept also makes the two friends.
  if ((path === 'open' && request.method === 'GET') || (path === 'accept' && request.method === 'POST')) {
    if (path === 'accept' && (typeof b.i !== 'string' || !ID.test(b.i))) return json({ error: 'install' }, 400);
    if (ip && over('code:' + ip, 9, 600000, now, 0)) return json({ error: 'slow' }, 429);
    const c = String(b.c || '').toUpperCase();
    const l = CODE.test(c) ? await db.prepare('SELECT l.i AS i, l.b AS b, l.t AS t, l.h AS h, l.at AS at, p.name AS name, p.av AS av FROM play_link l JOIN play_player p ON p.g = l.g AND p.i = l.i WHERE l.g = ? AND l.code = ?').bind(GAME, c).first() : null;
    if (!l || (l.b && now - l.at > LINK_DAYS * DAY)) { if (ip) over('code:' + ip, 9, 600000, now); return json({ error: 'code' }, 404); }
    // the board and the time are also written in the link, for people to read; the server's are the true ones
    if ((b.b !== undefined && b.b !== l.b) || (b.t !== undefined && Number(b.t) !== l.t)) return json({ error: 'altered' }, 409);
    const out = Object.assign({ name: l.name, av: l.av, ...ty(l) }, about(l));
    if (path === 'open') return json(out);
    if (l.i === b.i) return json(Object.assign(out, { self: 1, friend: 0, fresh: 0 }));
    const p = await player(db, b.i, now);
    return json(Object.assign(out, { self: 0, you: own(p) }, await befriend(db, b.i, l.i)));
  }

  if (typeof b.i !== 'string' || !ID.test(b.i)) return json({ error: 'install' }, 400);
  const today = dayNum(now), w = weekOf(now), near = d => typeof d === 'string' && Math.abs(strDay(d) - today) <= 1;
  if (path === 'hello' && request.method === 'POST') {
    const p = await player(db, b.i, now);
    return json({ name: own(p), tier: p.tier, av: p.av });
  }
  if (path === 'avatar' && request.method === 'POST') {
    if (!AVATARS.includes(b.av)) return json({ error: 'avatar' }, 400);
    await player(db, b.i, now);
    await db.prepare('UPDATE play_player SET av = ? WHERE g = ? AND i = ?').bind(b.av, GAME, b.i).run();
    return json({ av: b.av });
  }
  if (path === 'name' && request.method === 'POST') {
    const p = await player(db, b.i, now);
    const n = p.renamed_day === today ? p.renames : 0;
    if (n >= 3) return json({ error: 'renames', name: own(p) }, 429);
    if (b.t !== undefined) {
      const tn = cleanName(b.t);
      if (!tn || await db.prepare('SELECT 1 AS x FROM play_badname WHERE g = ? AND t = ?').bind(GAME, nameKey(tn)).first()) return json({ error: 'name', name: own(p) }, 400);
      await db.prepare('UPDATE play_player SET tn = ?, tk = ?, renames = ?, renamed_day = ? WHERE g = ? AND i = ?').bind(tn, nameKey(tn), n + 1, today, GAME, b.i).run();
      return json({ name: tn });
    }
    const chose = Number.isInteger(b.a) && Number.isInteger(b.b) && b.a >= 0 && b.a < WORDS_A.length && b.b >= 0 && b.b < WORDS_B.length;
    const name = chose ? chosenName(b.i, b.a, b.b) : nameFor(b.i, p.created % 1000 + (p.renames || 0) + 1 + n * 7);
    await db.prepare('UPDATE play_player SET name = ?, tn = NULL, tk = NULL, renames = ?, renamed_day = ? WHERE g = ? AND i = ?').bind(name, n + 1, today, GAME, b.i).run();
    return json({ name });
  }
  if (path === 'report' && request.method === 'POST') {
    // A name typed by a player that another finds offensive. It is the name that is counted, so no id of anybody is sent or answered.
    if (typeof b.t !== 'string' || b.t.length > 60) return json({ error: 'name' }, 400);
    const t = nameKey(b.t), worn = await db.prepare('SELECT 1 AS x FROM play_player WHERE g = ? AND tk = ? AND i <> ? LIMIT 1').bind(GAME, t, b.i).first();
    if (!worn) return json({ ok: 1 });
    await db.prepare('INSERT OR IGNORE INTO play_report (g, t, i, at) VALUES (?, ?, ?, ?)').bind(GAME, t, b.i, now).run();
    if ((await db.prepare('SELECT COUNT(*) AS c FROM play_report WHERE g = ? AND t = ?').bind(GAME, t).first()).c >= REPORTS_MAX)
      await db.batch([db.prepare('INSERT OR IGNORE INTO play_badname (g, t, at) VALUES (?, ?, ?)').bind(GAME, t, now), db.prepare('UPDATE play_player SET tn = NULL, tk = NULL WHERE g = ? AND tk = ?').bind(GAME, t)]);
    return json({ ok: 1 });
  }
  if (path === 'forget' && request.method === 'POST') {
    // Nothing here grows with how long they have played: the free plan allows a request 50 queries of 100 values.
    // The counts in a courtyard's bands are nobody's and stay; the marks that this phone was counted go.
    const marks = await Promise.all(Object.keys(COURTS).map(c => seenKey(c, b.i))), q = [
      db.prepare('UPDATE play_dhist SET n = n - 1 WHERE g = ?1 AND n > 0 AND (d, b) IN (SELECT d, b FROM play_daily WHERE g = ?1 AND i = ?2 AND h = 0)').bind(GAME, b.i),
      db.prepare('DELETE FROM play_friend WHERE g = ?1 AND j = ?2 AND i IN (SELECT j FROM play_friend WHERE g = ?1 AND i = ?2)').bind(GAME, b.i),
    ];
    for (let k = 0; k < marks.length; k += 90) { const part = marks.slice(k, k + 90); q.push(db.prepare(`DELETE FROM play_cseen WHERE g = ? AND wk IN (?, ?) AND h IN (${part.map(() => '?').join()})`).bind(GAME, w, w - 1, ...part)); }
    for (const t of ['play_friend', 'play_link', 'play_player', 'play_daily', 'play_member', 'play_run', 'play_week', 'play_mask', 'play_report']) q.push(db.prepare(`DELETE FROM ${t} WHERE g = ? AND i = ?`).bind(GAME, b.i));
    await db.batch(q);
    return json({ ok: 1 });
  }
  if (path === 'result' && request.method === 'POST') {
    const k = b.k, hints = Math.max(0, Math.min(99, b.h | 0)), t = b.t | 0;
    let p, d = null, ln = -1;
    if (k === 'daily') {
      d = b.d; if (!near(d)) return json({ error: 'day' }, 400);
      p = dailyBoard(d);
    } else if (k === 'court') {
      p = courtBoard(b.c); if (!p) return json({ error: 'court' }, 400);
    } else if (k === 'league') {
      // this week's courtyards only; the server makes the same courtyard from the player's id
      if ((b.w | 0) !== w) return json({ error: 'week' }, 400);
      ln = b.n; if (!Number.isInteger(ln) || ln < 0 || ln > 5000) return json({ error: 'n' }, 400);
      p = FAR.league(b.i, w, ln);
      // the lanterns placed while solving (each placement, right or wrong): the accuracy that scales the points
      if (!Number.isInteger(b.pl) || b.pl < (Array.isArray(b.lamps) ? b.lamps.length : 0) || b.pl > 999) return json({ error: 'placed' }, 400);
    } else return json({ error: 'kind' }, 400);
    const bad = wrongWith(p, b.lamps, t); if (bad) return json({ error: bad }, 422);
    if (k === 'court') {
      // Counted once for each phone, and only without hints. No player is named with their time.
      const m = await seenKey(b.c, b.i);
      const dup = hints ? null : await db.prepare('SELECT 1 AS x FROM play_cseen WHERE g = ? AND wk IN (?, ?) AND h = ?').bind(GAME, w, w - 1, m).first();
      if (hints || dup) return json({ ok: 1, fresh: 0, court: courtStanding(await db.prepare('SELECT * FROM play_court WHERE g = ? AND c = ?').bind(GAME, b.c).first(), hints ? 0 : t, !!dup) });
      const c = 'b' + band(t);
      // nt: lanterns the game itself gave in the first courtyards: it counts for the week, but its time is compared with nobody's
      const nt = b.nt === 1 && b.wk === 1;
      const done = await db.batch([db.prepare('INSERT OR IGNORE INTO play_cseen (g, wk, h) VALUES (?, ?, ?)').bind(GAME, w, m),
        nt ? db.prepare('SELECT * FROM play_court WHERE g = ? AND c = ?').bind(GAME, b.c) : db.prepare(`INSERT INTO play_court (g, c, n, ${c}) VALUES (?, ?, 1, 1) ON CONFLICT (g, c) DO UPDATE SET n = n + 1, ${c} = ${c} + 1 RETURNING *`).bind(GAME, b.c),
        // old marks go a few at a time, so that no request ever clears a table
        db.prepare('DELETE FROM play_cseen WHERE g = ?1 AND wk < ?2 AND (wk, h) IN (SELECT wk, h FROM play_cseen WHERE g = ?1 AND wk < ?2 LIMIT 3)').bind(GAME, w - 1)]);
      const out = { ok: 1, fresh: 1, court: courtStanding(done[1].results[0], nt ? 0 : t, !nt) };
      // From version 15 on the game asks for the week's ranking too: only then is a player made, and the courtyard counted for them
      if (b.wk === 1) { await player(db, b.i, now); out.rk = await weekAdd(db, b.i, w, now, b.av); }
      return json(out);
    }
    const pl = await player(db, b.i, now);
    let fresh;
    if (k === 'daily') {
      fresh = (await db.prepare('INSERT OR IGNORE INTO play_daily (g, i, d, t, h, b, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(GAME, b.i, d, t, hints, bucket(t), now).run()).meta.changes > 0;
      if (fresh && hints === 0) await db.prepare('INSERT INTO play_dhist (g, d, b, n) VALUES (?, ?, ?, 1) ON CONFLICT (g, d, b) DO UPDATE SET n = n + 1').bind(GAME, d, bucket(t)).run();
    }
    let pts = 0, run = 0;
    if (k === 'league') {
      // the run: one more if this is the next courtyard after the last counted and no hint was used;
      // a courtyard skipped (left unfinished) or a hint starts it again
      const r = await db.prepare('SELECT last, run FROM play_run WHERE g = ? AND i = ? AND w = ?').bind(GAME, b.i, w).first();
      const last = r ? r.last : -1, before = r ? r.run : 0;
      fresh = ln > last;
      if (fresh) {
        run = hints ? 0 : (ln === last + 1 ? before + 1 : 1);
        pts = FAR.leaguePts(p, run, hints, b.pl);
        await db.batch([db.prepare('INSERT INTO play_run (g, i, w, last, run) VALUES (?, ?, ?, ?, ?) ON CONFLICT (g, i, w) DO UPDATE SET last = excluded.last, run = excluded.run').bind(GAME, b.i, w, ln, run),
          db.prepare('UPDATE play_player SET act = ?, seen = ? WHERE g = ? AND i = ?').bind(now, now, GAME, b.i)]);
      } else run = before;
    }
    if (pts) {
      await settle(db, b.i, w);
      const me = await player(db, b.i, now);
      await membership(db, me, w, true);
      await db.prepare('UPDATE play_member SET pts = pts + ? WHERE g = ? AND w = ? AND i = ?').bind(pts, GAME, w, b.i).run();
    }
    const out = { ok: 1, fresh: fresh ? 1 : 0, pts, name: own(pl), week: w };
    if (k === 'league') Object.assign(out, { run, mult: hints ? 1 : FAR.mult(run), acc: Math.round(FAR.accuracy(p, b.pl) * 100) });
    if (k === 'daily') {
      out.daily = await dailyStanding(db, d, b.i);
      if (b.wk === 1 && fresh && hints === 0) out.rk = await weekAdd(db, b.i, w, now, b.av);
      if (b.fr === 1) out.friends = await friendList(db, b.i, d);   // the friends' board in the same request
    }
    return json(out);
  }
  if (path === 'daily' && request.method === 'GET') {
    const d = typeof b.d === 'string' ? b.d : dayStr(today);
    if (isNaN(strDay(d))) return json({ error: 'day' }, 400);
    const st = await dailyStanding(db, d, b.i);
    if (!st.ready) return json(Object.assign(st, { top: [] }));
    const top = (await db.prepare('SELECT p.name AS name, p.av AS av, d.t AS t, d.i = ? AS me FROM play_daily d JOIN play_player p ON p.g = d.g AND p.i = d.i WHERE d.g = ? AND d.d = ? AND d.h = 0 ORDER BY d.t, d.at LIMIT 20').bind(b.i, GAME, d).all()).results || [];
    return json(Object.assign(st, { top: top.map(r => ({ name: r.name, av: r.av, t: r.t, me: r.me ? 1 : 0, ...ty(r) })) }));
  }
  if (path === 'week' && request.method === 'GET') {
    // the first ten, and the player's own neighbours when they are further down
    const me = await weekMe(db, b.i, w), best = await weekBest(db, w), list = await weekRows(db, b.i, w, 0, 10, best), before = await weekMe(db, b.i, w - 1);
    if (me.rank > 10) list.push(...await weekRows(db, b.i, w, Math.max(10, me.rank - 2), 3, best));
    return json(Object.assign(me, { ends: weekEnd(w), list, last: { rank: before.rank, count: before.count } }));
  }
  if (path === 'court' && request.method === 'GET') {
    if (!courtBoard(b.c)) return json({ error: 'court' }, 400);
    const t = b.t | 0;
    return json(courtStanding(await db.prepare('SELECT * FROM play_court WHERE g = ? AND c = ?').bind(GAME, b.c).first(), t > 0 ? t : 0, b.mine === '1'));
  }
  if (path === 'link' && request.method === 'POST') {
    let l;
    if (b.k === 'invite') { await player(db, b.i, now); l = await linkFor(db, b.i, '', 0, 0, now, b.renew === 1); }
    else if (b.k === 'daily') {
      // the time is the one the server already holds
      const r = typeof b.d === 'string' && !isNaN(strDay(b.d)) ? await db.prepare('SELECT t, h FROM play_daily WHERE g = ? AND i = ? AND d = ?').bind(GAME, b.i, b.d).first() : null;
      if (!r) return json({ error: 'no result' }, 409);
      l = await linkFor(db, b.i, 'd' + b.d, r.t, r.h, now);
    } else if (b.k === 'court' || b.k === 'first') {
      if (b.k === 'first' && !near(b.d)) return json({ error: 'day' }, 400);
      const p = b.k === 'court' ? courtBoard(b.c) : firstBoard(b.d), t = b.t | 0;
      if (!p) return json({ error: 'court' }, 400);
      const bad = wrongWith(p, b.lamps, t); if (bad) return json({ error: bad }, 422);
      await player(db, b.i, now);
      l = await linkFor(db, b.i, b.k === 'court' ? 'c' + b.c : 'f' + b.d, t, Math.max(0, Math.min(99, b.h | 0)), now);
    } else return json({ error: 'kind' }, 400);
    return l ? json(Object.assign({ code: l.code, url: urlOf(l) }, about(l))) : json({ error: 'links' }, 429);
  }
  if (path === 'friends' && request.method === 'GET') {
    const d = b.d === undefined ? dayStr(today) : b.d;
    if (!near(d)) return json({ error: 'day' }, 400);
    return json(await friendList(db, b.i, d));
  }
  if (path === 'unfriend' && request.method === 'POST') {
    const j = (await db.prepare('SELECT j FROM play_friend WHERE g = ? AND i = ? AND off = 0').bind(GAME, b.i).all()).results.map(r => r.j).find(x => handleOf(b.i, x) === b.f);
    if (!j) return json({ error: 'friend' }, 404);
    await db.batch([db.prepare('UPDATE play_friend SET off = 1 WHERE g = ? AND i = ? AND j = ?').bind(GAME, b.i, j), db.prepare('UPDATE play_friend SET off = 2 WHERE g = ? AND i = ? AND j = ?').bind(GAME, j, b.i)]);
    return json({ ok: 1 });
  }
  if (path === 'league' && request.method === 'GET') {
    // looking at the tournament is what makes a player "live"; written at most every two minutes
    await db.prepare('UPDATE play_player SET seen = ? WHERE g = ? AND i = ? AND seen < ?').bind(now, GAME, b.i, now - 120000).run();
    await settle(db, b.i, w);
    const p = await player(db, b.i, now);
    const run = await db.prepare('SELECT last, run FROM play_run WHERE g = ? AND i = ? AND w = ?').bind(GAME, b.i, w).first();
    const out = { week: w, ends: weekEnd(w), now, tier: p.tier, name: own(p), av: p.av, last: run ? run.last : -1, run: run ? run.run : 0, moved: p.moved_week === w - 1 ? p.moved : 0, joined: 0, group: [], up: 0, down: 0 };
    const m = await membership(db, p, w, false);
    if (m) {
      const rows = (await db.prepare('SELECT p.name AS name, p.av AS av, p.seen AS seen, p.act AS act, m.pts AS pts, m.i = ? AS me FROM play_member m JOIN play_player p ON p.g = m.g AND p.i = m.i WHERE m.g = ? AND m.w = ? AND m.grp = ? ORDER BY m.pts DESC, p.name').bind(b.i, GAME, w, m.grp).all()).results || [];
      const z = zones(rows.length);
      Object.assign(out, { joined: 1, group: rows.map(r => ({ name: r.name, av: r.av, pts: r.pts, me: r.me ? 1 : 0, ps: presence(now, r.seen, r.act) })), up: z.up, down: z.down });
    }
    return json(out);
  }
  return json({ error: 'path' }, 404);
}
