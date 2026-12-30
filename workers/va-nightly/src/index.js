/* Voltix Analytics — the nightly summaries (D-072, phase 3 of the brief).
 *
 * A Worker with a cron trigger and nothing else: it has no address, answers
 * no request, and reaches the database only through its D1 binding. Pages
 * Functions cannot run on a schedule, which is the only reason it is not one.
 *
 * It runs once a week, Monday at 00:05 UTC (wrangler.jsonc, since 11 December 2026,
 * for the weekly retention review), and whenever the dashboard's Refresh now button
 * (functions/va/api/refresh.js), which imports nightly() below, asks. From 18 November
 * to 11 December 2026 the button was the only trigger. Each run rebuilds, from the raw
 * batches the collector wrote:
 *   va_session      one row per sitting
 *   va_daily_user   one row per player per day (retention, engagement)
 *   va_day_result   Loom: the last word on each day and loom
 *   va_event_day    every event counted per day, and split by DIMS
 * for the last REDO days and today, because a phone may hold events offline
 * for up to 72 hours, and every day since the last run's own window (at most
 * CATCH_UP days). Then it deletes raw batches older than KEEP_DAYS.
 *
 * All the work is SQL run inside D1 (json_each over each batch's events), so
 * the Worker's own CPU time stays far under the free plan's limit.
 *
 * What it costs in D1 rows (22 December 2026). The free allowance, 5 million rows read and
 * 100,000 written a day, belongs to the whole Cloudflare account, not to this database: on
 * that day eight runs used it up, and the collector and the games' rankings answered 503
 * until midnight UTC. Since then:
 *   - every statement finds its days through an index (gamesOf below), where each of the 29
 *     used to read every batch stored;
 *   - the 25 splits of va_event_day are one pass and not 25;
 *   - an ordinary run writes only the rows that changed. It deletes and writes everything
 *     again only when something already summarised may have to disappear: a phone's mark
 *     changed, or a player asked for a deletion ("whole" below).
 *
 * VA_BACKFILL_DAYS (a variable, not a secret) widens the window once: set it
 * for the first run after deployment, or after a change to these summaries,
 * then remove it. The tests use it to rebuild everything they seeded.
 */

import PRODUCTION from "../production.json";

const DAY0 = Date.UTC(2026, 0, 1);              // the day zero Loom and the collector count from
const REDO = 3;                                 // days recalculated before today
const KEEP_DAYS = 90;                           // raw batches kept (D-074)
/* The most days one run summarises again to catch up (11 December 2026). A run reads about
   100,000 D1 rows per day of summaries, so fourteen days is about 1.4 million of the free
   plan's 5 million a day. A whole KEEP_DAYS rebuild is nearer 8 million, which is why only a
   change to Sr. Orra's own phones (OWN_SET) asks for one. */
const CATCH_UP = 14;

/* The parameters the pages split by. A row is written only where an event
   carries the parameter, so one list serves every game. */
const DIMS = [
  "placement", "cause", "step", "loom", "result", "state", "source", "item_id",
  "variant", "level_name", "hero", "kind", "offer", "which", "from", "ad_format",
  "first", "success", "world", "boss", "killer", "virtual_currency_name", "item_name",
  "status", "first_day",
];

export const vaDay = (ms) => Math.floor((ms - DAY0) / 86400000);

/* Every event of every batch that can hold a day in the window: a batch
   arrives on or after the day of the events it carries. */
/* The build an event counts under: what the game said ('release', 'debug'), except
   that an install marked as a tester counts as 'debug' whatever it sent, so Google's
   pre-launch robots never appear among the players, and a release build on one of
   Sr. Orra's own phones (va_install.own) counts as 'own', which the dashboard leaves
   out of Players unless its "My phones" switch is on. */
/* Every game in a table, one index step each: SQLite then goes straight to (game, day), so no
   index on the day alone is needed and the collector writes nothing more for it. */
const gamesOf = (table) => `games(name) AS (
  SELECT MIN(game) FROM ${table}
  UNION ALL
  SELECT (SELECT MIN(t.game) FROM ${table} t WHERE t.game > games.name) FROM games WHERE games.name IS NOT NULL
)`;
const IN_GAMES = "game IN (SELECT name FROM games WHERE name IS NOT NULL)";

/* The install's marks are read once for each batch, not once for each event. */
const EVENTS = `ev AS (
  SELECT b.game, b.install, b.platform, b.country, b.vc,
         CASE CASE WHEN i.tester = 1 THEN 'debug' WHEN i.own = 1 THEN 'own' END
              WHEN 'debug' THEN 'debug'
              WHEN 'own' THEN CASE WHEN COALESCE(json_extract(e.value, '$.x.build'), 'release') = 'release'
                                   THEN 'own' ELSE json_extract(e.value, '$.x.build') END
              ELSE COALESCE(json_extract(e.value, '$.x.build'), 'release') END AS bld,
         json_extract(e.value, '$.n') AS n,
         json_extract(e.value, '$.t') AS t,
         json_extract(e.value, '$.s') AS s,
         COALESCE(json_extract(e.value, '$.d'), b.day) AS d,
         e.value AS v
  FROM games
       CROSS JOIN va_batch b ON b.game = games.name AND b.day >= ?1
       LEFT JOIN va_install i ON i.game = b.game AND i.install = b.install
       CROSS JOIN json_each(b.events) e
)`;
const EV = `RECURSIVE ${gamesOf("va_batch")}, ${EVENTS}`;
const EV_ONE = `games(name) AS (SELECT ?2), ${EVENTS}`;     // one game's events

const X = (k) => `json_extract(v, '$.x.${k}')`;

/* Loom 2.0 (versionCode 48 on, 23 November 2026 in production) is a journey of levels: no
   day_result any more. A level solved (rung_solved) or a daily puzzle solved counts as a win; a
   life lost (rung_failed) as a loss, or as left when the player walked away (left 1); a daily
   puzzle failed as a loss. 1.x sent rung_* and puzzle_* beside its day_result, so they count
   only from 48, never twice. */
const J = "(game = 'loom' AND COALESCE(vc, 0) >= 48)";

/* Written only when something in the row is different. */
const upsert = (table, key, cols) => `ON CONFLICT (${key}) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}
    WHERE ${cols.map((c) => `${table}.${c} IS NOT excluded.${c}`).join(" OR ")}`;

/* `whole`: delete the window's rows first. Without it nothing is deleted, which is right while
   batches are only ever added: a count can grow and a row can appear, but none can go. */
export function statements(from, whole, games) {
  const s = [];
  const clear = (table, day) => {
    if (whole) s.push([`WITH RECURSIVE ${gamesOf(table)} DELETE FROM ${table} WHERE ${IN_GAMES} AND ${day} >= ?1`, [from]]);
  };

  clear("va_session", "day");
  s.push([`WITH ${EV}
    INSERT INTO va_session (game, install, session, day, start_ms, end_ms, events, seconds, cause, tz_offset, build)
    SELECT game, install, s, MIN(d), MIN(t), MAX(t), COUNT(*),
           CAST(SUM(COALESCE(${X("engagement_time_msec")}, 0)) / 1000 AS INTEGER),
           MAX(CASE WHEN n = 'app_open' THEN ${X("cause")} END),
           MAX(CASE WHEN n = 'app_open' THEN ${X("tz_offset")} END),
           MAX(bld)
    FROM ev WHERE s IS NOT NULL
    GROUP BY game, install, s
    HAVING MIN(d) >= ?1
    ${upsert("va_session", "game, install, session",
             ["day", "start_ms", "end_ms", "events", "seconds", "cause", "tz_offset", "build"])}`, [from]]);

  clear("va_daily_user", "day");
  s.push([`WITH ${EV}
    INSERT INTO va_daily_user (game, install, day, platform, build, vc, country, events, sessions, seconds,
                               wins, losses, left_, hints, ads, ad_micros, streak, payer)
    SELECT game, install, d, MAX(platform), MAX(bld), MAX(vc), MAX(country), COUNT(*), COUNT(DISTINCT s),
           CAST(SUM(COALESCE(${X("engagement_time_msec")}, 0)) / 1000 AS INTEGER),
           SUM(CASE WHEN (n = 'day_result' AND ${X("result")} = 'solved') OR (n = 'level_end' AND ${X("success")} = 1)
                      OR (${J} AND n IN ('rung_solved', 'puzzle_solved')) THEN 1 ELSE 0 END),
           SUM(CASE WHEN (n = 'day_result' AND ${X("result")} = 'failed')
                      OR (n = 'level_end' AND ${X("success")} = 0 AND COALESCE(${X("left")}, 0) = 0)
                      OR (${J} AND ((n = 'rung_failed' AND COALESCE(${X("left")}, 0) = 0) OR n = 'puzzle_failed')) THEN 1 ELSE 0 END),
           SUM(CASE WHEN (n = 'day_result' AND ${X("result")} = 'left') OR (n = 'level_end' AND ${X("left")} = 1)
                      OR (${J} AND n = 'rung_failed' AND ${X("left")} = 1) THEN 1 ELSE 0 END),
           SUM(CASE WHEN n IN ('hint_taken', 'hint_used') THEN 1 ELSE 0 END),
           SUM(CASE WHEN n = 'rewarded_ad_completed' THEN 1 ELSE 0 END),
           SUM(CASE WHEN n = 'ad_paid' THEN CAST(ROUND(COALESCE(${X("value")}, 0) * 1000000) AS INTEGER) ELSE 0 END),
           MAX(json_extract(v, '$.u.streak')),
           MAX(json_extract(v, '$.u.payer'))
    FROM ev WHERE d >= ?1
    GROUP BY game, install, d
    ${upsert("va_daily_user", "game, install, day",
             ["platform", "build", "vc", "country", "events", "sessions", "seconds",
              "wins", "losses", "left_", "hints", "ads", "ad_micros", "streak", "payer"])}`, [from]]);
  /* Revenue counts only what Google signed (va_purchase.verified), on the day it was bought. */
  const REV = `COALESCE((
      SELECT SUM(p.price_micros) FROM va_purchase p
      WHERE p.game = va_daily_user.game AND p.install = va_daily_user.install AND p.verified = 1
        AND p.price_micros IS NOT NULL AND p.purchase_time IS NOT NULL
        AND CAST((p.purchase_time - ${DAY0}) / 86400000 AS INTEGER) = va_daily_user.day), 0)`;
  s.push([`WITH RECURSIVE ${gamesOf("va_daily_user")}
    UPDATE va_daily_user SET rev_micros = ${REV}
    WHERE ${IN_GAMES} AND day >= ?1 AND rev_micros IS NOT ${REV}`, [from]]);

  clear("va_day_result", "played");
  s.push([`WITH ${EV}
    INSERT INTO va_day_result (game, install, puzzle, loom, played, result, tries, seconds, hints, archive)
    SELECT game, install, puzzle, loom, d, result, tries, seconds, hints, archive FROM (
      SELECT game, install, d, ${X("day_number")} AS puzzle, COALESCE(${X("loom")}, '') AS loom,
             ${X("result")} AS result, ${X("tries")} AS tries, ${X("seconds")} AS seconds,
             ${X("hints")} AS hints, ${X("archive")} AS archive,
             ROW_NUMBER() OVER (PARTITION BY game, install, ${X("day_number")}, COALESCE(${X("loom")}, '')
                                ORDER BY CASE WHEN ${X("result")} = 'left' THEN 0 ELSE 1 END DESC, t DESC) AS rn
      FROM ev WHERE n = 'day_result' AND d >= ?1 AND ${X("day_number")} IS NOT NULL AND ${X("result")} IS NOT NULL
    ) WHERE rn = 1
    ${upsert("va_day_result", "game, install, puzzle, loom",
             ["played", "result", "tries", "seconds", "hints", "archive"])}`, [from]]);

  const COUNTED = upsert("va_event_day", "game, day, build, name, dim, value", ["events", "players"]);
  clear("va_event_day", "day");
  s.push([`WITH ${EV}
    INSERT INTO va_event_day (game, day, build, name, dim, value, events, players)
    SELECT game, d, bld, n, '', '', COUNT(*), COUNT(DISTINCT install)
    FROM ev WHERE d >= ?1 GROUP BY game, d, bld, n
    ${COUNTED}`, [from]]);
  /* The heaviest statement, so it runs one game at a time: other requests get in between. */
  for (const game of games) s.push([`WITH ${EV_ONE}
    INSERT INTO va_event_day (game, day, build, name, dim, value, events, players)
    SELECT ev.game, ev.d, ev.bld, ev.n, k.key, CAST(k.value AS TEXT), COUNT(*), COUNT(DISTINCT ev.install)
    FROM ev CROSS JOIN json_each(ev.v, '$.x') k
    WHERE ev.d >= ?1 AND k.key IN (${DIMS.map((dim) => `'${dim}'`).join(", ")}) AND k.value IS NOT NULL
    GROUP BY ev.game, ev.d, ev.bld, ev.n, k.key, CAST(k.value AS TEXT)
    ${COUNTED}`, [from, game]]);
  return s;
}

/* Google's pre-launch report installs the release build on its own phones and
   emulators. Its emulators name themselves (the model starts "Google sdk_gphone").
   Its "phones" (found 4 November 2026, in every game: Loom, AshenRise, Pocket
   Foundry, Paper Squadron) are one virtual device under two names, "OnePlus
   OnePlus8Pro" and "HUAWEI HRY-LX1T": Android 11, a screen of 288 by 448 (448 by
   288 in landscape; Unity reports 480 by 288), and WebView 90.0.4430.210, from
   2021, which a real phone would have updated long ago. The HRY-LX1T never had
   Android 11 at all. They arrive within hours of each upload, in pairs a few
   minutes apart, each in another language and often another country, and never
   come back. Loom's own test lab check (Settings "firebase.test.lab") does not
   fire on them, so they are caught here, for every game: the screen, with either
   the model or that WebView. All three together would miss Paper Squadron's,
   which reports no WebView.
   Two more kinds, found on 24 December 2026, when AshenRise showed twenty new players from
   twenty countries inside one minute. The first opens an old version of the game, sends two or
   three events and never plays: its phones carry famous names (Galaxy Z Flip4, Xiaomi MI 8,
   Pixel 7a) on screens those phones do not have, 1080 by 1682 under seven names, or 1440 by
   2960 under the name of a Pixel 7a or a MI 8. The second is one Android 8.1.0 emulator that changes
   its name (vivo S1, Galaxy A70, Motorola One Vision) and whose WebView calls itself "Developer
   Build". Who sends them is not known.
   Four more, found on 31 December 2026, when Sr. Orra still saw robots at each new version. A
   "Pixel 6" whose WebView is 91.0.4472.114, the one of Google's Android 11 emulator and older than
   the phone: it comes from the United States hours after an upload and plays for five and a half
   minutes. An install with a version code but no phone model and no store source, from the United
   States, whose id starts with x (the page makes such an id only in a WebView too old for
   crypto.randomUUID): one came for almost every version of Loom and pressed its menus at random.
   Phones that cannot exist: a Nexus 5 or a Pixel 8 Pro on Android 11, and a "QEMU Standard PC". And
   a Pixel 6 Pro never updated since 2021, with no store source, seen in two titles. The dashboard's ROBOT (functions/va/api/[page].js) and
   the weekly review (voltix_company ops/va-retention.py) carry the same rule: change all three. */
const ROBOT_SCREENS = "'288x448','448x288','480x288','288x480'";
const ROBOT = "(tester IS NULL AND (" +
  "dev_model LIKE 'Google sdk_gphone%' OR " +
  "(dev_screen IN (" + ROBOT_SCREENS + ") AND " +
  "(dev_model IN ('OnePlus OnePlus8Pro', 'HUAWEI HRY-LX1T') OR dev_webview = '90.0.4430.210')) OR " +
  "dev_screen IN ('1080x1682', '1682x1080') OR " +
  "(dev_screen IN ('1440x2960', '2960x1440') AND dev_model IN ('Google Pixel 7a', 'Xiaomi MI 8')) OR " +
  "(dev_webview = 'Developer Build' AND dev_os = '8.1.0') OR " +
  "(dev_model = 'Google Pixel 6' AND dev_webview = '91.0.4472.114') OR " +
  "(dev_model = 'Google Pixel 6 Pro' AND dev_webview = '95.0.4638.74' AND src_source IS NULL) OR " +
  "(dev_model IN ('LGE Nexus 5', 'Google Pixel 8 Pro') AND dev_os = '11') OR " +
  "dev_model LIKE 'QEMU %' OR " +
  "(platform = 'app' AND dev_model IS NULL AND vc_first IS NOT NULL AND src_source IS NULL AND " +
  "country = 'US' AND install LIKE 'x%')))";

/* The same visitors under a name or a screen not seen yet: they are known by how they arrive.
   At least WAVE_MIN installs of one title inside WAVE_MS, from at least WAVE_MIN countries, none
   with more than WAVE_EVENTS events in its life (a person who only opens a game and closes it
   sends about as many, but not eight of them in eight countries inside three minutes). Marked
   tester = 1 with mark 'wave'. An install of a wave that goes on to play loses the mark.
   `rows` come sorted by game and first_seen; those already marked count towards the wave. */
const WAVE_MIN = 8, WAVE_MS = 180000, WAVE_EVENTS = 3;
export function waves(rows) {
  const out = new Set();
  for (let i = 0, j = 0; i < rows.length; i++) {
    if (j < i) j = i;
    while (j < rows.length && rows[j].game === rows[i].game && rows[j].first_seen - rows[i].first_seen <= WAVE_MS) j++;
    const group = rows.slice(i, j);
    if (new Set(group.map((r) => r.country).filter(Boolean)).size >= WAVE_MIN) for (const r of group) out.add(r);
  }
  return [...out].filter((r) => r.open === 1);
}

/* Sr. Orra's own phones (6 November 2026): a Galaxy S21 Ultra (SM-G998B) and a
   Galaxy A33 (SM-A336B), both in Spain. Every install of any game on them is
   marked `own` the first time the rule sees it, so a reinstall or a new title is
   caught without anyone listing install ids. Spain is no campaign's country and
   almost every Spanish install so far has been his, but a stranger in Spain with
   either phone would be caught too: setting `own = 0` on that install by hand
   keeps the rule off it for good, as `tester` works. */
const HIS = "(own IS NULL AND country = 'ES' AND dev_model IN ('samsung SM-G998B', 'samsung SM-A336B'))";
/* The marked set as one string. When it differs from the one the last summary
   saw (a phone marked or unmarked, by the rule or by hand), the summary rebuilds
   every day the raw batches still hold, so old days move to or from 'own' too.
   An install first heard from after the last summary (?1) has no day to move, so it is left
   out of the comparison (`old`): until 22 December 2026 every new test build on one of his
   phones rebuilt ninety days. `testers` is the same idea for tester = 1, whoever set it, as a
   count and a sum. `raced` counts marked installs that arrived while the last summary ran
   (?1 to ?2), which it may have counted as players. */
const MARKS = "SELECT " +
  "SUM(own = 1) || ':' || COALESCE(GROUP_CONCAT(CASE WHEN own = 1 THEN k END, ','), '') AS own_all, " +
  "SUM(own = 1 AND first_seen < ?1) || ':' || COALESCE(GROUP_CONCAT(CASE WHEN own = 1 AND first_seen < ?1 THEN k END, ','), '') AS own_old, " +
  "SUM(tester = 1 AND first_seen < ?1) || ':' || SUM(CASE WHEN tester = 1 AND first_seen < ?1 THEN first_seen ELSE 0 END) AS testers_old, " +
  "SUM(tester = 1 AND first_seen < ?3) || ':' || SUM(CASE WHEN tester = 1 AND first_seen < ?3 THEN first_seen ELSE 0 END) AS testers_now, " +
  "SUM((COALESCE(tester, 0) = 1 OR COALESCE(own, 0) = 1) AND first_seen >= ?1 AND first_seen <= ?2) AS raced " +
  "FROM (SELECT game || '/' || install AS k, tester, own, first_seen FROM va_install ORDER BY game, install)";

/* Closed testers (Sr. Orra, 11 December 2026: "always 12 or more closed testers are counted
   as production players, and should not"). Google Play makes every new title run a closed test
   of at least twelve testers for fourteen days before production, and those testers play because
   they have to. ../production.json names the day each title reached production and its first
   production version code. An app install is a closed tester when its title is not listed there
   yet, when it first played before that day, or when it started on an earlier version code. It is
   marked tester = 1 with mark 'closed-test', so every page leaves it out as it leaves out Google's
   robots: its events count as 'debug'. (`mark`, not `tag`, because Health lists every tag under
   Known phones.)
   Marked too, mark 'no-device': an app install that has sent neither a version code nor a phone
   model, both of which every Android shell sends. 222 of Loom's were found on 11 December 2026,
   clustered on build days and playing for seconds: test harnesses, not phones.
   Both marks belong to this rule and are worked out again on every run: when a title is added to
   production.json late, installs that now count as players lose the mark, and their days are
   summarised again (at most CATCH_UP of them). A tag given by hand (the friend's phone), tester = 0
   given by hand, Google's robots and Sr. Orra's own phones are never touched. */
const FD = `COALESCE(first_day, CAST((first_seen - ${DAY0}) / 86400000 AS INTEGER))`;
const LIVE = Object.entries(PRODUCTION).filter(([g]) => !g.startsWith("_"));
const CLOSED = "(platform = 'app' AND (" +
  (LIVE.length ? `game NOT IN (${LIVE.map(([g]) => `'${g}'`).join(", ")})` : "1 = 1") +
  LIVE.map(([g, p]) => ` OR (game = '${g}' AND (${FD} < ${vaDay(Date.parse(`${p.from}T00:00:00Z`))}` +
                       ` OR COALESCE(vc_first, 0) < ${Number(p.min_vc) || 0}))`).join("") + "))";
const NODEV = "(platform = 'app' AND vc_first IS NULL AND dev_model IS NULL)";
const UNMARK = `(mark = 'closed-test' AND NOT ${CLOSED}) OR (mark = 'no-device' AND NOT ${NODEV}) OR (mark = 'wave' AND events > ${WAVE_EVENTS})`;
const MARK = (rule) => `(tester IS NULL AND tag IS NULL AND COALESCE(own, 0) = 0 AND ${rule})`;
export const TESTER_MARKS = { CLOSED, NODEV, UNMARK, MARK };

/* `source` says who asked: the schedule, or the dashboard's Refresh now button. */
export async function nightly(env, now = Date.now(), source = "schedule") {
  const db = env.VA;
  const meta = {};
  for (const r of (await db.prepare("SELECT k, v FROM va_meta WHERE k IN ('own_set', 'nightly_last')").all()).results) meta[r.k] = r.v;
  const seen = meta.own_set || "0:";
  const last = JSON.parse(meta.nightly_last || "{}");
  const lastAt = Date.parse(last.at || "") || 0;
  /* What each rule would change, in one reading of the installs, and then only the updates that
     have something to do. `fd` is the earliest first day among installs whose mark is about to
     change and which an earlier summary has already counted. */
  const count = () => db.prepare(`SELECT COALESCE(SUM(${ROBOT}), 0) AS robots, COALESCE(SUM(${HIS}), 0) AS his,
      COALESCE(SUM(${UNMARK}), 0) AS unmark, COALESCE(SUM(${MARK(CLOSED)}), 0) AS closed, COALESCE(SUM(${MARK(NODEV)}), 0) AS nodev,
      COALESCE(SUM(${UNMARK} OR ${MARK(CLOSED)} OR ${MARK(NODEV)}), 0) AS n,
      MIN(CASE WHEN first_seen < ?1 AND (${UNMARK} OR ${MARK(CLOSED)} OR ${MARK(NODEV)}) THEN ${FD} END) AS fd
    FROM va_install`).bind(lastAt).first();
  let moved = await count();
  if (moved && (moved.robots || moved.his)) {
    if (moved.robots) await db.prepare(`UPDATE va_install SET tester = 1 WHERE ${ROBOT}`).run();
    if (moved.his) await db.prepare(`UPDATE va_install SET own = 1 WHERE ${HIS}`).run();
    moved = await count();
  }
  if (moved && moved.unmark) await db.prepare(`UPDATE va_install SET tester = NULL, mark = NULL WHERE ${UNMARK}`).run();
  /* An install that lost one mark may earn the other, so both are tried after any change. */
  if (moved && moved.n) {
    await db.prepare(`UPDATE va_install SET tester = 1, mark = 'closed-test' WHERE ${MARK(CLOSED)}`).run();
    await db.prepare(`UPDATE va_install SET tester = 1, mark = 'no-device' WHERE ${MARK(NODEV)}`).run();
  }
  const quiet = (await db.prepare(`SELECT game, install, country, first_seen, ${MARK("1 = 1")} AS open FROM va_install
      WHERE platform = 'app' AND events <= ${WAVE_EVENTS} AND COALESCE(own, 0) = 0 ORDER BY game, first_seen`).all()).results;
  const wave = waves(quiet);
  for (const r of wave) {
    await db.prepare("UPDATE va_install SET tester = 1, mark = 'wave' WHERE game = ?1 AND install = ?2").bind(r.game, r.install).run();
  }
  const marks = (await db.prepare(MARKS).bind(lastAt, lastAt + (last.ms || 0) + 60000, now).first()) || {};
  const deleted = ((await db.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM va_deleted").first()) || {}).n || 0;
  const own = marks.own_all || "0:";
  const ownMoved = (marks.own_old || "0:") !== seen;
  const today = vaDay(now);
  const back = parseInt(env.VA_BACKFILL_DAYS || "", 10);
  const redo = ownMoved ? KEEP_DAYS : (Number.isFinite(back) && back > REDO ? back : REDO);
  let from = today - redo;
  /* Catch up: since the schedule became weekly (11 December 2026), a week can pass with no run,
     and a day outside every run's window would never be summarised. So every day from the last
     run's own window on is done again, and every day an install whose mark changed has played. */
  if (Number.isFinite(last.today)) from = Math.min(from, Math.max(last.today - REDO, today - CATCH_UP));
  if (moved && moved.fd !== null) from = Math.min(from, Math.max(moved.fd, today - CATCH_UP));
  /* Something already summarised may have to go: delete the window and write it again. */
  const whole = ownMoved || last.testers === undefined || last.testers !== marks.testers_old ||
                last.deleted !== deleted || marks.raced > 0;
  const started = Date.now();
  /* One statement at a time, not one batch. A D1 batch is a single transaction, and this
     one held the database for about five seconds (4,782 ms on 20 November 2026), while the
     collector, the rankings and the dashboard's tabs queued behind it until D1 answered
     "D1 DB is overloaded". Each statement alone takes a fifth of a second at most, so other
     requests get in between. A run cut off half-way leaves some summary days empty until
     the next Refresh now, which rebuilds them. */
  const games = (await db.prepare(`WITH RECURSIVE ${gamesOf("va_batch")} SELECT name FROM games WHERE name IS NOT NULL`).all())
    .results.map((r) => r.name);
  const cost = { read: 0, written: 0 };
  const add = (r) => { cost.read += (r && r.meta && r.meta.rows_read) || 0; cost.written += (r && r.meta && r.meta.rows_written) || 0; return r; };
  for (const [sql, args] of statements(from, whole, games)) add(await db.prepare(sql).bind(...args).run());
  const purged = add(await db.prepare(`WITH RECURSIVE ${gamesOf("va_batch")} DELETE FROM va_batch WHERE ${IN_GAMES} AND day < ?1`)
    .bind(today - KEEP_DAYS).run());
  const note = { at: new Date(now).toISOString(), source, from, today, ms: Date.now() - started,
                 purged: (purged.meta && purged.meta.changes) || 0, own: parseInt(own, 10) || 0,
                 marks_changed: ((moved && moved.n) || 0) + wave.length,
                 whole: whole ? 1 : 0, testers: marks.testers_now, deleted, rows_read: cost.read, rows_written: cost.written };
  await db.batch([
    db.prepare("INSERT INTO va_meta (k, v) VALUES ('nightly_last', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v")
      .bind(JSON.stringify(note)),
    db.prepare("INSERT INTO va_meta (k, v) VALUES ('own_set', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(own),
  ]);
  return note;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(nightly(env, event.scheduledTime || Date.now()));
  },
};
