/* Voltix Studios - Pocket Foundry's Production chart (the game's GDD.md section 5; company D-100, 8 December 2026).
 *
 * A Cloudflare Pages Function, picked up by path: it answers at /pocketfoundry/chart. No build step.
 *
 * What it is for: after today's Daily Order the game would like to say "your factory: 9 belts. 34% of today's
 * players built a smaller one." The game has no server, so this is the smallest thing that can answer that
 * honestly, modelled on Loom's day counters (functions/loom/scores.js).
 *
 * WHAT IS STORED, in full.
 *   pf_chart       one row per Daily Order number and belt count: how many phones' best factory that day used
 *                  that many belts. Counts, not people. A day has a row for each belt count anybody reached,
 *                  a dozen or two, so reading a day reads a dozen or two rows, never one per player.
 *   pf_chart_seen  one row per phone per day, so a retry or a second fill is not counted twice: the hash
 *                  sha256(day + ':' + key) and the belts last counted for it. The key is a random number the
 *                  phone made up for this alone (not its analytics id) and never leaves the phone otherwise;
 *                  because the day is inside the hash, two days of one phone cannot be tied together. These
 *                  rows are deleted after three days.
 * No account, name, advertising id, address or layout is received or kept.
 *
 * WHAT COMES BACK: two numbers, the phones counted today (n) and how many of them built a smaller factory
 * than this one (s). Never the histogram: its smallest bar would be the smallest factory anybody found,
 * which is most days the smallest there is, and the game never shows that (PF-022).
 *
 * LOAD. The rows live in the database bound as PLAY if there is one, otherwise the studio's analytics
 * database (VA), like Reef & Seek's and Matsuri Lights' rankings. That database answered "D1 DB is
 * overloaded" on 20 November 2026, when Reef & Seek's rankings were switched off. So a request costs at most
 * one insert, one small batch and one read of a single day's rows, the game sends one only when today's
 * Daily Order is filled (again only if smaller), and two switches stop it: "chart" in
 * /pocketfoundry/config.json, which the game reads before it sends anything (a static file, free of the
 * request count), and the variable PF_CHART_OFF = "1" here, which answers 503 at once.
 *
 * Days are the Daily Order's number: No. 1 is 22 October 2026 (game/src/levels.gen.js, "epoch"), counted on
 * the phone's own calendar, so a result is accepted for the number of the UTC day and the one either side.
 *
 * Tested by test.sh beside this file (wrangler, locally, against a throwaway D1). Nothing is deployed by it.
 */

const EPOCH = Date.UTC(2026, 9, 22);   // Daily Order No. 1
const MAXB = 120;                       // more belts than any Daily Order's budget
const KEEP_SEEN = 3;                    // days a phone's hashed row is kept

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS pf_chart (d INTEGER NOT NULL, b INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (d, b))",
  "CREATE TABLE IF NOT EXISTS pf_chart_seen (d INTEGER NOT NULL, id TEXT NOT NULL, b INTEGER NOT NULL, PRIMARY KEY (d, id))",
];
let schemaReady = null;
function ready(db) {
  if (!schemaReady) schemaReady = db.batch(SCHEMA.map((q) => db.prepare(q))).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

/* The game runs from a file inside a WebView, so its origin is "null"; it posts text/plain, which needs no
   preflight, but one is answered anyway (with a null body: a 204 with a body throws in the runtime). */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS },
});

export const dayNo = (now) => Math.floor((now - EPOCH) / 86400000) + 1;

async function seenId(d, key) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(d + ":" + key));
  return [...new Uint8Array(hash)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handle(request, env, now = Date.now()) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (env.PF_CHART_OFF === "1") return json({ error: "off" }, 503);
  const db = env.PLAY || env.VA;
  if (!db || typeof db.prepare !== "function") return json({ error: "no store" }, 503);

  let body;
  try { body = JSON.parse(await request.text()); } catch (e) { return json({ error: "body" }, 400); }
  if (!body || typeof body !== "object") return json({ error: "body" }, 400);
  const d = Number(body.d), b = Number(body.b), key = typeof body.k === "string" ? body.k : "";
  const today = dayNo(now);
  if (!Number.isInteger(d) || d < today - 1 || d > today + 1) return json({ error: "day" }, 400);
  if (!Number.isInteger(b) || b < 1 || b > MAXB) return json({ error: "belts" }, 400);
  if (!/^[0-9a-f]{16,64}$/.test(key)) return json({ error: "key" }, 400);

  await ready(db);
  const id = await seenId(d, key);
  const add = (belts) => db.prepare("INSERT INTO pf_chart (d, b, n) VALUES (?, ?, 1) ON CONFLICT (d, b) DO UPDATE SET n = n + 1").bind(d, belts);

  /* INSERT OR IGNORE is the double-count guard: the first result from a phone on a day inserts its row and
     counts; any later one inserts nothing, and moves the phone's one count only when its factory is smaller. */
  const seen = await db.prepare("INSERT OR IGNORE INTO pf_chart_seen (d, id, b) VALUES (?, ?, ?)").bind(d, id, b).run();
  let mine = b;   // this phone's best today, as counted
  if (seen.meta && seen.meta.changes) {
    await db.batch([add(b), db.prepare("DELETE FROM pf_chart_seen WHERE d < ?").bind(today - KEEP_SEEN)]);
  } else {
    const was = await db.prepare("SELECT b FROM pf_chart_seen WHERE d = ? AND id = ?").bind(d, id).first();
    if (was && b >= was.b) mine = was.b;
    if (was && b < was.b) {
      await db.batch([
        db.prepare("UPDATE pf_chart SET n = n - 1 WHERE d = ? AND b = ? AND n > 0").bind(d, was.b),
        add(b),
        db.prepare("UPDATE pf_chart_seen SET b = ? WHERE d = ? AND id = ?").bind(b, d, id),
      ]);
    }
  }
  const rows = (await db.prepare("SELECT b, n FROM pf_chart WHERE d = ?").bind(d).all()).results || [];
  let n = 0, s = 0;
  for (const r of rows) { n += r.n; if (r.b < mine) s += r.n; }
  return json({ d, n, s });
}

export const onRequest = (ctx) => handle(ctx.request, ctx.env);
