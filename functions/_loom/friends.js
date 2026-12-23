// Loom's friends: links, and how friends did on the day's puzzles (L-012, 23 December 2026).
//
// A Cloudflare Pages Function at /loom/friends/* on the studio's site (server/functions-friends.js), on the free plan,
// with its tables (server/schema.sql) in the D1 database already bound as LOOM. Without the binding it answers 503.
//
// A player is a random id made on the phone for this alone, never the analytics id, and a name of two words and two
// digits drawn here, so there is no free text to moderate. The id is the player's only key and is never sent to anybody
// else; friends are named to the game by a handle. Results are taken as sent, within bounds: they are seen by friends
// only, there is no public ranking, and nothing is won by them.
//
//   POST link      {i, k?, d?, t?, s?}   a challenge on a day's puzzle, or an invitation without them -> {url, name}
//   POST accept    {i, c}                opens a link, and the two become friends -> {name, you, k, d, t, s, fresh, self}
//   POST result    {i, k, d, t, s}       today's or yesterday's result; the first one sent stands
//   GET  friends   ?i&d                  the player and their friends on that day -> {list}
//   POST unfriend  {i, f}                POST forget {i}

const ID = /^[A-Za-z0-9-]{8,64}$/, CODE = /^[0-9A-HJKMNP-TV-Z]{10}$/, ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', DAY = 864e5, DAY0 = Date.UTC(2026, 0, 1);
export const LINK = 'https://voltixstudios.pages.dev/loom/c/', FRIENDS_MAX = 30, LINKS_A_DAY = 20, LINK_DAYS = 60, KEEP_DAYS = 60;
export const WORDS_A = ['Silk', 'Linen', 'Velvet', 'Cotton', 'Woolly', 'Satin', 'Golden', 'Silver', 'Coral', 'Indigo', 'Amber', 'Mint', 'Plum', 'Sunny', 'Misty', 'Cosy'];
export const WORDS_B = ['Fox', 'Owl', 'Otter', 'Hare', 'Finch', 'Koala', 'Panda', 'Wren', 'Seal', 'Lynx', 'Robin', 'Heron', 'Mole', 'Deer', 'Swan', 'Badger'];
export const dayOf = ms => Math.floor((ms - DAY0) / DAY);
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return (h ^ (h >>> 15)) >>> 0; }
export const nameFor = i => WORDS_A[hash('a' + i) % WORDS_A.length] + ' ' + WORDS_B[hash('b' + i) % WORDS_B.length] + ' ' + (10 + hash('n' + i) % 90);
const handle = (i, j) => hash(i + ':' + j).toString(36) + hash(j + '/' + i).toString(36);
const newCode = () => [...crypto.getRandomValues(new Uint8Array(10))].map(x => ALPHA[x & 31]).join('');

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });

// Limits by address, in this copy's memory only; an address is never written anywhere.
const hits = new Map();
function over(key, max, span, now, add = 1) {
  if (hits.size > 5000) hits.clear();
  let e = hits.get(key); if (!e || now - e.at >= span || now < e.at) { e = { at: now, n: 0 }; hits.set(key, e); }
  e.n += add; return e.n > max;
}

async function player(db, i, now) {
  const p = await db.prepare('SELECT name FROM lf_player WHERE i = ?').bind(i).first(); if (p) return p.name;
  const name = nameFor(i); await db.prepare('INSERT OR IGNORE INTO lf_player (i, name, created) VALUES (?, ?, ?)').bind(i, name, now).run(); return name;
}
const kindOf = k => k === 'D' || k === 'd' || k === 'H';
// A result as it was sent, or null: a day near today, whole numbers within bounds.
function resultOf(b, now) {
  const { k, d, t, s } = b; if (!kindOf(k) || ![d, t, s].every(Number.isInteger)) return null;
  return Math.abs(d - dayOf(now)) <= 1 && t >= 0 && t <= 99 && s >= 0 && s <= 7200 ? { k, d, t, s } : null;
}
const keep = (db, i, r, now) => db.prepare('INSERT OR IGNORE INTO lf_result (i, d, h, k, t, s, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(i, r.d, r.k === 'H' ? 1 : 0, r.k, r.t, r.s, now);

async function befriend(db, i, j) {
  const mine = await db.prepare('SELECT off FROM lf_friend WHERE i = ? AND j = ?').bind(i, j).first();
  if (mine && mine.off === 0) return { friend: 1, fresh: 0 };
  if (mine && mine.off === 2) return { friend: 0, fresh: 0 };          // the link's owner removed them: only the owner can undo it
  const n = (await db.prepare('SELECT COUNT(*) AS n FROM lf_friend WHERE i IN (?, ?) AND off = 0 GROUP BY i').bind(i, j).all()).results;
  if (n.some(r => r.n >= FRIENDS_MAX)) return { friend: 0, fresh: 0, full: 1 };
  await db.batch([[i, j], [j, i]].map(p => db.prepare('INSERT INTO lf_friend (i, j, off) VALUES (?, ?, 0) ON CONFLICT (i, j) DO UPDATE SET off = 0').bind(...p)));
  return { friend: 1, fresh: 1 };
}

async function friends(db, i, d) {
  const q = 'SELECT p.i AS i, p.name AS name, x.k AS k, x.t AS t, x.s AS s, y.t AS ht, y.s AS hs FROM lf_player p LEFT JOIN lf_result x ON x.i = p.i AND x.d = ?1 AND x.h = 0 LEFT JOIN lf_result y ON y.i = p.i AND y.d = ?1 AND y.h = 1 WHERE p.i = ?2 OR p.i IN (SELECT j FROM lf_friend WHERE i = ?2 AND off = 0)';
  const rows = (await db.prepare(q).bind(d, i).all()).results;
  const list = rows.map(r => ({ me: r.i === i ? 1 : 0, f: r.i === i ? null : handle(i, r.i), name: r.name, r: r.k ? { k: r.k, t: r.t, s: r.s } : null, h: r.ht === null ? null : { t: r.ht, s: r.hs } }));
  // the day's own puzzle first, then the first week's easier one, then not solved, then not played yet; fewer tries, less time
  const rank = r => !r.r ? 3 : r.r.t < 1 ? 2 : r.r.k === 'd' ? 1 : 0;
  return list.sort((a, b) => rank(a) - rank(b) || (a.r && b.r ? a.r.t - b.r.t || a.r.s - b.r.s : 0) || (a.name < b.name ? -1 : 1));
}

export async function serve(request, env, now = Date.now()) {
  try { return await route(request, env, now); } catch (e) { console.error('friends', e && e.message); return json({ error: 'busy' }, 503); }
}
async function route(request, env, now) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const db = env.LOOM; if (!db || typeof db.prepare !== 'function' || env.FRIENDS_OFF === '1') return json({ error: 'off' }, 503);
  const ip = request.headers.get('CF-Connecting-IP'); if (ip && over('all:' + ip, 60, 60000, now)) return json({ error: 'slow' }, 429);
  const url = new URL(request.url), path = url.pathname.replace(/^\/loom\/friends\/?/, '').replace(/\/$/, ''), post = request.method === 'POST';
  let b = Object.fromEntries(url.searchParams);
  if (post) { try { const s = await request.text(); b = s.length > 1024 ? null : JSON.parse(s); } catch (e) { b = null; } if (!b || typeof b !== 'object') return json({ error: 'body' }, 400); }
  if (typeof b.i !== 'string' || !ID.test(b.i)) return json({ error: 'player' }, 400);
  const i = b.i;
  if (post && path === 'link') {
    const ch = b.k !== undefined, r = ch ? resultOf(b, now) : null; if (ch && (!r || r.t < 1)) return json({ error: 'result' }, 400);
    const name = await player(db, i, now);
    if (r) { await keep(db, i, r, now).run();                            // the time in a link is the one the server holds
      const x = await db.prepare('SELECT k, t, s FROM lf_result WHERE i = ? AND d = ? AND h = ?').bind(i, r.d, r.k === 'H' ? 1 : 0).first(); if (x && x.t > 0 && x.k === r.k) Object.assign(r, x); }
    const all = (await db.prepare('SELECT code, d, k, at FROM lf_link WHERE i = ? ORDER BY at DESC LIMIT 200').bind(i).all()).results;
    const same = all.find(l => now - l.at < (LINK_DAYS - 7) * DAY && (r ? l.k === r.k && l.d === r.d : l.k === null)); if (same) return json({ url: LINK + '?c=' + same.code, name });
    if (all.filter(l => now - l.at < DAY).length >= LINKS_A_DAY) return json({ error: 'links' }, 429);
    const code = newCode();
    await db.batch([db.prepare('DELETE FROM lf_link WHERE i = ? AND at < ?').bind(i, now - LINK_DAYS * DAY), db.prepare('DELETE FROM lf_result WHERE i = ? AND d < ?').bind(i, dayOf(now) - KEEP_DAYS),
      db.prepare('INSERT INTO lf_link (code, i, d, k, t, s, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(code, i, r ? r.d : null, r ? r.k : null, r ? r.t : null, r ? r.s : null, now)]);
    return json({ url: LINK + '?c=' + code, name });
  }
  if (post && path === 'accept') {
    if (ip && over('code:' + ip, 9, 600000, now, 0)) return json({ error: 'slow' }, 429);
    const c = String(b.c || '').toUpperCase(), l = CODE.test(c) ? await db.prepare('SELECT l.i AS i, l.d AS d, l.k AS k, l.t AS t, l.s AS s, l.at AS at, p.name AS name FROM lf_link l JOIN lf_player p ON p.i = l.i WHERE l.code = ?').bind(c).first() : null;
    if (!l || now - l.at > LINK_DAYS * DAY) { if (ip) over('code:' + ip, 9, 600000, now); return json({ error: 'code' }, 404); }
    const out = Object.assign({ name: l.name }, l.k ? { k: l.k, d: l.d, t: l.t, s: l.s } : {});
    if (l.i === i) return json(Object.assign(out, { self: 1, friend: 0, fresh: 0 }));
    return json(Object.assign(out, { self: 0, you: await player(db, i, now) }, await befriend(db, i, l.i)));
  }
  if (post && path === 'result') {
    const r = resultOf(b, now); if (!r) return json({ error: 'result' }, 400);
    await player(db, i, now); const x = await keep(db, i, r, now).run(); return json({ ok: 1, fresh: x.meta.changes > 0 ? 1 : 0 });
  }
  if (!post && path === 'friends') {
    const d = +b.d; if (!Number.isInteger(d) || Math.abs(d - dayOf(now)) > 1) return json({ error: 'day' }, 400);
    return json({ list: await friends(db, i, d) });
  }
  if (post && path === 'unfriend') {
    const f = (await db.prepare('SELECT j FROM lf_friend WHERE i = ? AND off = 0').bind(i).all()).results.find(r => handle(i, r.j) === b.f); if (!f) return json({ error: 'friend' }, 404);
    await db.batch([db.prepare('UPDATE lf_friend SET off = 1 WHERE i = ? AND j = ?').bind(i, f.j), db.prepare('UPDATE lf_friend SET off = 2 WHERE i = ? AND j = ?').bind(f.j, i)]); return json({ ok: 1 });
  }
  if (post && path === 'forget') {
    await db.batch([db.prepare('DELETE FROM lf_friend WHERE j = ?1 AND i IN (SELECT j FROM lf_friend WHERE i = ?1)').bind(i), ...['lf_friend', 'lf_link', 'lf_result', 'lf_player'].map(t => db.prepare(`DELETE FROM ${t} WHERE i = ?`).bind(i))]); return json({ ok: 1 });
  }
  return json({ error: 'path' }, 404);
}
