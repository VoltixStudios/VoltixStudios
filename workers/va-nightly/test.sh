#!/usr/bin/env bash
# Runs the nightly summaries against a real (local) D1 seeded with known
# players, and checks every table it writes.
#
#   bash workers/va-nightly/test.sh
#
# Needs network the first time (wrangler), and python3. Nothing touches the
# account: wrangler runs the Worker locally, fires its cron through
# /__scheduled, and the SQLite file lives in a temporary directory.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/src"
cp "$HERE/src/index.js" "$WORK/src/"
cp "$HERE/production.json" "$WORK/"
cp "$SITE/functions/va/schema.sql" "$WORK/"
cat > "$WORK/wrangler.jsonc" <<'JSON'
{
  "name": "va-nightly-test",
  "main": "src/index.js",
  "compatibility_date": "2026-09-01",
  "triggers": { "crons": ["10 2 * * *"] },
  "d1_databases": [{ "binding": "VA", "database_name": "va", "database_id": "00000000-0000-0000-0000-000000000000" }]
}
JSON
cd "$WORK" || exit 1
npx --yes wrangler d1 execute va --local --file schema.sql >/dev/null 2>&1
DB=$(python3 -c '
import glob, sqlite3
for f in glob.glob(".wrangler/**/*.sqlite", recursive=True):
    try:
        if sqlite3.connect(f).execute("SELECT 1 FROM sqlite_master WHERE name=\"va_batch\"").fetchone(): print(f); break
    except Exception: pass')

# The seed. T is today; days are counted as the Worker counts them.
#   A  loom, first day T-10; plays T-10, T-9, T-3 (left, then solved) and T
#   B  loom, first day T-2; plays T-2, starts and leaves
#   C  loom, a debug build, today
#   S  sombra, today: one level won, one lost
# plus a batch from 95 days ago, which the nightly must delete.
python3 - "$DB" <<'PY'
import json, sqlite3, sys, time
DAY0 = 1767225600000                                   # 2026-01-01 UTC, ms
now = int(time.time() * 1000)
T = (now - DAY0) // 86400000
c = sqlite3.connect(sys.argv[1])
def ms(d, h=10): return DAY0 + d * 86400000 + h * 3600000
def batch(game, install, day, events, build="release", platform="app", country="ES", vc=29):
    for e in events:
        e.setdefault("x", {})["build"] = build
    c.execute("INSERT INTO va_batch (game, install, platform, vc, day, received, country, n, refused, events) VALUES (?,?,?,?,?,?,?,?,0,?)",
              (game, install, platform, vc, day, ms(day, 12), country, len(events), json.dumps(events)))
def ev(n, d, s, x=None, h=10, u=None):
    return {"n": n, "t": ms(d, h), "s": str(s), "d": d, "x": dict(x or {}), "u": u or {"streak": 1, "payer": 0}}
A, B, C, S = "aaaaaaaa-0000-0000-0000-000000000001", "bbbbbbbb-0000-0000-0000-000000000002", "cccccccc-0000-0000-0000-000000000003", "ssssssss-0000-0000-0000-000000000004"
for d in (T - 10, T - 9):
    batch("loom", A, d, [ev("app_open", d, d, {"cause": "launcher", "cold": 1, "first": int(d == T - 10), "tz_offset": 60, "engagement_time_msec": 1}),
                         ev("day_result", d, d, {"day_number": d, "loom": "n", "result": "solved", "tries": 2, "seconds": 80, "hints": 0, "engagement_time_msec": 90000})])
d = T - 3
batch("loom", A, d, [ev("app_open", d, 1000, {"cause": "reminder", "cold": 1, "first": 0, "tz_offset": 60, "engagement_time_msec": 1}, h=8),
                     ev("day_result", d, 1000, {"day_number": d, "loom": "h", "result": "left", "tries": 1, "seconds": 40, "engagement_time_msec": 40000}, h=8)])
batch("loom", A, d + 1, [ev("day_result", d, 2000, {"day_number": d, "loom": "h", "result": "solved", "tries": 3, "seconds": 150, "hints": 1, "engagement_time_msec": 120000}, h=21),
                         ev("hint_taken", d, 2000, {"day_number": d, "source": "free", "engagement_time_msec": 1000}, h=21)])
batch("loom", A, T, [ev("app_open", T, 3000, {"cause": "launcher", "cold": 1, "first": 0, "tz_offset": 60, "engagement_time_msec": 1}, h=7),
                     ev("rewarded_ad_offered", T, 3000, {"placement": "cloth", "engagement_time_msec": 1000}, h=7),
                     ev("rewarded_ad_completed", T, 3000, {"placement": "cloth", "engagement_time_msec": 30000}, h=7),
                     ev("ad_paid", T, 3000, {"placement": "cloth", "ad_format": "rewarded", "value": 0.0125, "currency": "EUR", "engagement_time_msec": 1}, h=7),
                     ev("day_result", T, 3000, {"day_number": T, "loom": "n", "result": "failed", "tries": 4, "seconds": 200, "engagement_time_msec": 60000}, h=7)])
c.execute("INSERT INTO va_purchase (id, game, install, sku, price_micros, currency, purchase_time, verified, received) VALUES ('GPA.1','loom',?, 'loom_hints_10', 990000, 'EUR', ?, 1, ?)", (A, ms(T, 7), ms(T, 7)))
c.execute("INSERT INTO va_purchase (id, game, install, sku, price_micros, currency, purchase_time, verified, received) VALUES ('GPA.2','loom',?, 'loom_hints_10', 990000, 'EUR', ?, 0, ?)", (A, ms(T, 7), ms(T, 7)))
d = T - 2
batch("loom", B, d, [ev("app_open", d, 4000, {"cause": "launcher", "cold": 1, "first": 1, "engagement_time_msec": 1}),
                     ev("first_session_step", d, 4000, {"step": "intro", "engagement_time_msec": 1}),
                     ev("day_result", d, 4000, {"day_number": d, "loom": "e", "result": "left", "tries": 1, "seconds": 30, "engagement_time_msec": 30000})], country="MX")
batch("loom", C, T, [ev("app_open", T, 5000, {"cause": "launcher", "cold": 1, "first": 1, "engagement_time_msec": 1})], build="debug")
batch("sombra", S, T, [ev("level_end", T, 6000, {"level_name": "1-1", "success": 1, "engagement_time_msec": 100000}),
                       ev("level_end", T, 6000, {"level_name": "1-2", "success": 0, "left": 0, "engagement_time_msec": 80000})])
# Google's pre-launch robots: release builds; one marked by hand, one an emulator the rule catches.
for rid, model, tester in (("rrrrrrrr-0000-0000-0000-000000000005", "OnePlus OnePlus8Pro", 1), ("eeeeeeee-0000-0000-0000-000000000006", "Google sdk_gphone16k_arm64", None)):
    batch("loom", rid, T, [ev("app_open", T, 7000, {"cause": "launcher", "cold": 1, "first": 1, "engagement_time_msec": 1})], country="US")
    c.execute("INSERT INTO va_install (game, install, platform, first_seen, first_day, last_seen, dev_model, tester) VALUES ('loom', ?, 'app', ?, ?, ?, ?, ?)", (rid, ms(T), T, ms(T), model, tester))
# Its virtual phones, unmarked (4 November 2026): the same device in four games under two names.
for rid, game, model, screen, wv in (("pppppppp-0000-0000-0000-000000000007", "loom", "OnePlus OnePlus8Pro", "288x448", "90.0.4430.210"),
                                     ("hhhhhhhh-0000-0000-0000-000000000008", "loom", "HUAWEI HRY-LX1T", "288x448", "90.0.4430.210"),
                                     ("gggggggg-0000-0000-0000-000000000009", "sombra", "OnePlus OnePlus8Pro", "448x288", "90.0.4430.210"),
                                     ("qqqqqqqq-0000-0000-0000-000000000010", "papersquadron", "OnePlus OnePlus8Pro", "480x288", None),
                                     ("oooooooo-0000-0000-0000-000000000011", "loom", "OnePlus OnePlus8Pro", "412x915", "141.0.7390.122")):
    batch(game, rid, T, [ev("app_open", T, 8000, {"cause": "launcher", "cold": 1, "first": 1, "engagement_time_msec": 1})], country="US")
    c.execute("INSERT INTO va_install (game, install, platform, first_seen, first_day, last_seen, dev_model, dev_screen, dev_webview) VALUES (?, ?, 'app', ?, ?, ?, ?, ?, ?)", (game, rid, ms(T), T, ms(T), model, screen, wv))
batch("loom", A, T - 95, [ev("app_open", T - 95, 9, {"cause": "launcher", "engagement_time_msec": 1})])
c.commit()
print(T)
PY

start () {   # start <backfill days or empty>; a free port each time, so no other process can answer
  PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
  [ -n "$1" ] && echo "VA_BACKFILL_DAYS=$1" > .dev.vars || rm -f .dev.vars
  setsid npx --yes wrangler dev --test-scheduled --port "$PORT" > dev.log 2>&1 &
  DEV=$!
  local before; before=$(sql "SELECT v FROM va_meta WHERE k='nightly_last'")
  for _ in $(seq 1 60); do curl -s -o /dev/null "localhost:$PORT/__scheduled" && break; sleep 1; done
  settle "$before"      # that first call ran the summary, and its answer comes before the run ends
}
settle () {  # waits until the run that followed the note given has written its own
  for _ in $(seq 1 120); do [ "$(sql "SELECT v FROM va_meta WHERE k='nightly_last'")" != "$1" ] && return; sleep 0.25; done
}
stop () { kill -9 -- -$DEV 2>/dev/null; wait $DEV 2>/dev/null; sleep 1; }   # the whole group: npx, wrangler and workerd
fire () {    # fires the cron and waits for va_meta to say it ran
  local before; before=$(sql "SELECT v FROM va_meta WHERE k='nightly_last'")
  curl -s "localhost:$PORT/__scheduled?cron=10+2+*+*+*" >/dev/null
  settle "$before"
}
sql () { python3 -c 'import sqlite3,sys; r=sqlite3.connect(sys.argv[1]).execute(sys.argv[2]).fetchall(); print("|".join(str(c) for row in r for c in row))' "$DB" "$1"; }
trap 'stop; rm -rf "$WORK"' EXIT
pass=0; fail=0
is () {
  if [ "$2" = "$3" ]; then pass=$((pass+1)); printf '  ok    %s\n' "$1"
  else fail=$((fail+1)); printf '  FAIL  %s\n          got  %s\n          want %s\n' "$1" "$2" "$3"; fi
}
A=aaaaaaaa-0000-0000-0000-000000000001; B=bbbbbbbb-0000-0000-0000-000000000002
T=$(python3 -c 'import time; print((int(time.time()*1000) - 1767225600000) // 86400000)')

start 20
fire
echo "One row per player per day"
is "A played on four days"                          "$(sql "SELECT COUNT(*) FROM va_daily_user WHERE install='$A'")" "4"
is "B on one, from Mexico"                          "$(sql "SELECT COUNT(*), MAX(country) FROM va_daily_user WHERE install='$B'")" "1|MX"
is "time on screen is the game's own, in seconds"   "$(sql "SELECT seconds FROM va_daily_user WHERE install='$A' AND day=$T-10")" "90"
is "a day played across two sittings is one day"    "$(sql "SELECT sessions, wins, left_, hints FROM va_daily_user WHERE install='$A' AND day=$T-3")" "2|1|1|1"
is "today: a loss, an advert, its earnings"         "$(sql "SELECT losses, ads, ad_micros FROM va_daily_user WHERE install='$A' AND day=$T")" "1|1|12500"
is "revenue counts only what Google signed"         "$(sql "SELECT rev_micros FROM va_daily_user WHERE install='$A' AND day=$T")" "990000"
is "a debug build is kept, and marked"              "$(sql "SELECT build FROM va_daily_user WHERE install LIKE 'cccc%'")" "debug"
is "a robot marked by hand counts as a test"         "$(sql "SELECT build FROM va_daily_user WHERE install LIKE 'rrrr%'")" "debug"
is "Google's emulator is caught by the rule"         "$(sql "SELECT tester || build FROM va_install i JOIN va_daily_user d USING (game, install) WHERE install LIKE 'eeee%'")" "1debug"
is "the pre-launch phones are caught, in every game" "$(sql "SELECT COUNT(*) FROM va_install WHERE tester=1 AND substr(install,1,4) IN ('pppp','hhhh','gggg','qqqq')")" "4"
is "a real OnePlus 8 Pro is a player"               "$(sql "SELECT COALESCE(tester,0) FROM va_install WHERE install LIKE 'oooo%'")" "0"
is "so today's players are only the real ones"       "$(sql "SELECT events FROM va_event_day WHERE day=$T AND name='app_open' AND dim='' AND build='release' AND game='loom'")" "2"
is "a level game's wins and losses"                 "$(sql "SELECT wins, losses FROM va_daily_user WHERE game='sombra' AND install NOT LIKE 'gggg%'")" "1|1"

echo "Sittings"
is "each session id is one sitting"                 "$(sql "SELECT COUNT(*) FROM va_session WHERE install='$A'")" "5"
is "with what opened it and the phone's time zone"  "$(sql "SELECT cause, tz_offset FROM va_session WHERE install='$A' AND session='1000'")" "reminder|60"
is "and its time on screen"                         "$(sql "SELECT seconds FROM va_session WHERE install='$A' AND session='2000'")" "121"

echo "Loom's days"
is "left, then solved later the same day: solved"   "$(sql "SELECT result, tries, hints FROM va_day_result WHERE install='$A' AND puzzle=$T-3")" "solved|3|1"
is "left and never finished stays left"             "$(sql "SELECT result FROM va_day_result WHERE install='$B'")" "left"
is "one row per day and loom"                       "$(sql "SELECT COUNT(*) FROM va_day_result WHERE install='$A'")" "4"

echo "Events per day"
is "every event counted"                            "$(sql "SELECT SUM(events), SUM(players) FROM va_event_day WHERE day=$T AND name='app_open' AND dim='' AND build='release'")" "2|2"
is "tests kept apart: the debug phone and every robot" "$(sql "SELECT SUM(events) FROM va_event_day WHERE day=$T AND name='app_open' AND dim='' AND build='debug'")" "7"
is "split by what opened the game"                  "$(sql "SELECT value FROM va_event_day WHERE day=$T-3 AND name='app_open' AND dim='cause'")" "reminder"
is "split by placement"                             "$(sql "SELECT events FROM va_event_day WHERE day=$T AND name='rewarded_ad_completed' AND dim='placement' AND value='cloth'")" "1"
is "split by first-day step"                        "$(sql "SELECT value FROM va_event_day WHERE name='first_session_step' AND dim='step'")" "intro"

echo "Housekeeping"
is "raw batches over 90 days old are deleted"       "$(sql "SELECT COUNT(*) FROM va_batch WHERE day < $T-90")" "0"
is "the run is recorded"                            "$(sql "SELECT json_extract(v,'\$.from') FROM va_meta WHERE k='nightly_last'")" "$((T-20))"
rows=$(sql "SELECT (SELECT COUNT(*) FROM va_daily_user)||'/'||(SELECT COUNT(*) FROM va_session)||'/'||(SELECT COUNT(*) FROM va_day_result)||'/'||(SELECT COUNT(*) FROM va_event_day)")
fire
is "running twice changes nothing"                  "$(sql "SELECT (SELECT COUNT(*) FROM va_daily_user)||'/'||(SELECT COUNT(*) FROM va_session)||'/'||(SELECT COUNT(*) FROM va_day_result)||'/'||(SELECT COUNT(*) FROM va_event_day)")" "$rows"
stop

echo "An ordinary night touches only the last three days and today"
python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()' "$DB" "UPDATE va_daily_user SET seconds = 7 WHERE install='$A' AND day=$T-9"
python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()' "$DB" "UPDATE va_daily_user SET seconds = 7 WHERE install='$A' AND day=$T-3"
start ""
fire
is "an older day is left as it was"                 "$(sql "SELECT seconds FROM va_daily_user WHERE install='$A' AND day=$T-9")" "7"
is "a day inside the window is recalculated"        "$(sql "SELECT seconds FROM va_daily_user WHERE install='$A' AND day=$T-3")" "161"
is "and the window is recorded"                     "$(sql "SELECT json_extract(v,'\$.from') FROM va_meta WHERE k='nightly_last'")" "$((T-3))"
stop

echo "Sr. Orra's own phones (6 November 2026)"
# M: his S21 in Spain, unmarked: release on T-10 (outside an ordinary night's window) and T, a debug build on T-1.
# N: an A33 in Spain marked 0 by hand, a stranger. X: an S21 in Mexico.
python3 - "$DB" <<'PY'
import json, sqlite3, sys, time
DAY0 = 1767225600000
T = (int(time.time() * 1000) - DAY0) // 86400000
c = sqlite3.connect(sys.argv[1])
def ms(d, h=10): return DAY0 + d * 86400000 + h * 3600000
def batch(game, install, day, n, build="release", country="ES"):
    events = [{"n": n, "t": ms(day), "s": str(day), "d": day, "x": {"build": build, "engagement_time_msec": 1000}}]
    c.execute("INSERT INTO va_batch (game, install, platform, vc, day, received, country, n, refused, events) VALUES (?,?,'app',35,?,?,?,1,0,?)",
              (game, install, day, ms(day, 12), country, json.dumps(events)))
for iid, model, country, own in (("mmmmmmmm-0000-0000-0000-000000000012", "samsung SM-G998B", "ES", None),
                                 ("nnnnnnnn-0000-0000-0000-000000000013", "samsung SM-A336B", "ES", 0),
                                 ("xxxxxxxx-0000-0000-0000-000000000014", "samsung SM-G998B", "MX", None)):
    c.execute("INSERT INTO va_install (game, install, platform, first_seen, first_day, last_seen, country, dev_model, own) VALUES ('loom', ?, 'app', ?, ?, ?, ?, ?, ?)",
              (iid, ms(T - 10), T - 10, ms(T), country, model, own))
    batch("loom", iid, T - 10, "app_open", country=country)
    batch("loom", iid, T, "app_open", country=country)
batch("loom", "mmmmmmmm-0000-0000-0000-000000000012", T - 1, "app_open", build="debug")
c.commit()
PY
M=mmmmmmmm-0000-0000-0000-000000000012
start ""
fire
is "his S21 in Spain is marked as his"              "$(sql "SELECT own FROM va_install WHERE install='$M'")" "1"
is "an A33 marked 0 by hand stays a player"         "$(sql "SELECT own FROM va_install WHERE install LIKE 'nnnn%'")" "0"
is "an S21 in Mexico is not his"                    "$(sql "SELECT COALESCE(own, 'none') FROM va_install WHERE install LIKE 'xxxx%'")" "none"
# (start's own readiness check already fires one run, the full rebuild; fire is a second, ordinary one.)
is "the set of his phones is remembered"            "$(sql "SELECT v FROM va_meta WHERE k='own_set'")|$(sql "SELECT json_extract(v,'\$.own') FROM va_meta WHERE k='nightly_last'")" "1:loom/$M|1"
is "his release days count as 'own', old ones too"  "$(sql "SELECT GROUP_CONCAT(build) FROM (SELECT build FROM va_daily_user WHERE install='$M' AND day IN ($T-10, $T) ORDER BY day)")" "own,own"
is "his debug build stays a test"                   "$(sql "SELECT build FROM va_daily_user WHERE install='$M' AND day=$T-1")" "debug"
is "his sittings are 'own' too"                     "$(sql "SELECT COUNT(*) FROM va_session WHERE install='$M' AND build='own'")" "2"
is "events: his apart, the strangers still players" "$(sql "SELECT build || ':' || events FROM va_event_day WHERE day=$T-10 AND name='app_open' AND dim='' AND game='loom' ORDER BY build")" "own:1|release:3"
fire
is "the same phones again: an ordinary night"       "$(sql "SELECT json_extract(v,'\$.from') FROM va_meta WHERE k='nightly_last'")" "$((T-3))"
python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()' "$DB" "UPDATE va_install SET own = 0 WHERE install='$M'"
fire
is "unmarked by hand: rebuilt, a player again"      "$(sql "SELECT json_extract(v,'\$.from') FROM va_meta WHERE k='nightly_last'")|$(sql "SELECT build FROM va_daily_user WHERE install='$M' AND day=$T-10")" "$((T-90))|release"
stop

echo "Closed testers and installs with no phone (11 December 2026)"
# production.json: Matsuri Lights from 9 December 2026, version code 4; Lost Socks not listed yet.
python3 - "$DB" <<'PY'
import json, sqlite3, sys, time
DAY0 = 1767225600000
T = (int(time.time() * 1000) - DAY0) // 86400000
c = sqlite3.connect(sys.argv[1])
def ms(d, h=10): return DAY0 + d * 86400000 + h * 3600000
def put(game, iid, fd, vc, model, tag=None, tester=None):
    c.execute("INSERT INTO va_install (game, install, platform, first_seen, first_day, last_seen, vc_first, dev_model, tag, tester) "
              "VALUES (?, ?, 'app', ?, ?, ?, ?, ?, ?, ?)", (game, iid, ms(fd), fd, ms(T), vc, model, tag, tester))
    e = {"n": "app_open", "t": ms(T), "s": str(T), "d": T, "x": {"cause": "launcher", "build": "release", "engagement_time_msec": 1}, "u": {}}
    c.execute("INSERT INTO va_batch (game, install, platform, vc, day, received, country, n, refused, events) VALUES (?,?,'app',?,?,?,'US',1,0,?)",
              (game, iid, vc, T, ms(T, 12), json.dumps([e])))
put("matsurilights", "t1t1t1t1-0000-0000-0000-000000000015", T - 30, 2, "samsung SM-A546B")   # a closed tester
put("matsurilights", "p1p1p1p1-0000-0000-0000-000000000016", T, 4, "samsung SM-A546B")        # a player
put("lostsocks", "l1l1l1l1-0000-0000-0000-000000000017", T, 1, "samsung SM-A546B")            # a title still in closed testing
put("lostsocks", "z1z1z1z1-0000-0000-0000-000000000018", T, 1, "samsung SM-A546B", tester=0)  # kept a player by hand
put("loom", "n1n1n1n1-0000-0000-0000-000000000019", T, None, None)                             # no version code, no phone
put("loom", "f1f1f1f1-0000-0000-0000-000000000020", T, None, None, tag="friend")               # a tag given by hand
put("coreward", "c1c1c1c1-0000-0000-0000-000000000021", T, 36, "samsung SM-A546B")          # CoreWard's first VA build (11 December 2026)
c.commit()
PY
mark () { sql "SELECT COALESCE(tester, 0) || COALESCE(mark, '') FROM va_install WHERE install LIKE '$1%'"; }
start ""
fire
is "a closed tester of a production title is marked"  "$(mark t1t1)" "1closed-test"
is "its days count as a test, not a player's"         "$(sql "SELECT build FROM va_daily_user WHERE install LIKE 't1t1%'")" "debug"
is "a production player stays a player"               "$(mark p1p1)|$(sql "SELECT build FROM va_daily_user WHERE install LIKE 'p1p1%'")" "0|release"
is "a title not yet in production: all testers"      "$(mark l1l1)" "1closed-test"
is "tester = 0 given by hand is left alone"           "$(mark z1z1)" "0"
is "no version code and no phone: not a phone"        "$(mark n1n1)" "1no-device"
is "a tag given by hand is left alone"                "$(mark f1f1)|$(sql "SELECT tag FROM va_install WHERE install LIKE 'f1f1%'")" "0|friend"
is "CoreWard, live before it joined VA: a player"   "$(mark c1c1)|$(sql "SELECT build FROM va_daily_user WHERE install LIKE 'c1c1%'")" "0|release"
# (start's own readiness check already ran the summary once; the marks above are its work.)
python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()' "$DB" "UPDATE va_install SET dev_model = 'samsung SM-A546B', first_day = $((T-20)) WHERE install LIKE 'n1n1%'"
fire
is "the phone reports itself: a player again"         "$(mark n1n1)|$(sql "SELECT build FROM va_daily_user WHERE install LIKE 'n1n1%'")" "0|release"
is "a changed mark goes back at most CATCH_UP days"   "$(sql "SELECT json_extract(v,'\$.from') || ':' || json_extract(v,'\$.marks_changed') FROM va_meta WHERE k='nightly_last'")" "$((T-14)):1"
python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()' "$DB" "UPDATE va_meta SET v = json_set(v, '\$.today', $((T-10))) WHERE k='nightly_last'"
fire
is "a week without a run is caught up"                "$(sql "SELECT json_extract(v,'\$.from') FROM va_meta WHERE k='nightly_last'")" "$((T-13))"

echo "The daily allowance (22 December 2026)"
note () { sql "SELECT json_extract(v,'\$.$1') FROM va_meta WHERE k='nightly_last'"; }
fire
is "nothing has changed: no day is deleted and rewritten" "$(note whole)" "0"
is "and almost nothing is written"                   "$([ "$(note rows_written)" -le 10 ] && echo yes || note rows_written)" "yes"
python3 - "$DB" <<'PY'
import json, sqlite3, sys, time
DAY0 = 1767225600000
now = int(time.time() * 1000)
T = (now - DAY0) // 86400000
c = sqlite3.connect(sys.argv[1])
iid = "k1k1k1k1-0000-0000-0000-000000000022"      # his A33 in Spain, a title installed again after the last run
c.execute("INSERT INTO va_install (game, install, platform, first_seen, first_day, last_seen, vc_first, dev_model, country) "
          "VALUES ('matsurilights', ?, 'app', ?, ?, ?, 10, 'samsung SM-A336B', 'ES')", (iid, now + 90000, T, now + 90000))   # past the minute in which a run treats an arrival as raced
e = {"n": "app_open", "t": now, "s": str(T), "d": T, "x": {"cause": "launcher", "build": "release"}, "u": {}}
c.execute("INSERT INTO va_batch (game, install, platform, vc, day, received, country, n, refused, events) VALUES ('matsurilights',?,'app',10,?,?,'ES',1,0,?)",
          (iid, T, now, json.dumps([e])))
c.commit()
PY
fire
is "a new install on his phone is marked"            "$(sql "SELECT own FROM va_install WHERE install LIKE 'k1k1%'")" "1"
is "and does not rebuild the days already counted"   "$(note whole)|$([ "$(note from)" -ge $((T-14)) ] && echo recent || note from)" "0|recent"
is "its day is counted as his, not a player's"       "$(sql "SELECT build FROM va_daily_user WHERE install LIKE 'k1k1%'")" "own"

echo "Robots that open an old version and leave (24 December 2026)"
python3 - "$DB" <<'PY'
import json, sqlite3, sys, time
DAY0 = 1767225600000
now = int(time.time() * 1000)
T = (now - DAY0) // 86400000
c = sqlite3.connect(sys.argv[1])
def put(game, iid, at, country, model, screen, wv="159.0.8154.107", os="13", n=3, tester=None):
    c.execute("INSERT INTO va_install (game, install, platform, first_seen, first_day, last_seen, vc_first, country, dev_model, dev_screen, dev_webview, dev_os, events, tester) "
              "VALUES (?, ?, 'app', ?, ?, ?, 60, ?, ?, ?, ?, ?, ?, ?)", (game, iid, at, T, at, country, model, screen, wv, os, n, tester))
    e = {"n": "app_open", "t": now, "s": str(T), "d": T, "x": {"cause": "launcher", "build": "release"}, "u": {}}
    c.execute("INSERT INTO va_batch (game, install, platform, vc, day, received, country, n, refused, events) VALUES (?,?,'app',60,?,?,?,1,0,?)",
              (game, iid, T, now, country, json.dumps([e])))
# The phone above was dated a minute and a half ahead, so by now a run would take it for an arrival during the last one.
c.execute("UPDATE va_install SET first_seen = ? WHERE install LIKE 'k1k1%'", (now - 60000,))
real = "samsung SM-A546B", "1080x2109"
put("loom", "ra01", now - 9000000, "PL", "samsung SM-F721N", "1682x1080")
put("loom", "ra02", now - 9000000, "TW", "Xiaomi MI 8", "1440x2960")
put("loom", "ra03", now - 9000000, "US", "Motorola Motorola One Vision", "1280x720", "Developer Build", "8.1.0", 12)
put("loom", "ok01", now - 9000000, "PL", "samsung SM-F721N", "1080x2402")          # a real Flip4
put("loom", "ok02", now - 9000000, "TW", "Google Pixel 7a", "2400x1080")           # a real Pixel 7a
put("loom", "ok03", now - 9000000, "DE", "samsung SM-G955F", "1440x2960")          # a real Galaxy S8+
L = ["PK", "VN", "PL", "TR", "MY", "TW", "IQ", "BR", "IN", "TH"]
for i, k in enumerate(L):                                                          # a wave: ten countries, one minute, names never seen
    put("loom", f"wa{i:02}", now - 7000000 + i * 6000, k, *real, tester=0 if i == 9 else None)
put("loom", "wp01", now - 7000000 + 20000, "FR", *real, n=40)                      # a person playing in that same minute
for i in range(10): put("loom", f"sp{i:02}", now - 5000000 + i * 6000, "ES", *real)            # a burst of adverts in one country
for i, k in enumerate(L): put("loom", f"sl{i:02}", now - 4000000 + i * 60000, k, *real)        # ten countries, ten minutes
for i, k in enumerate(L): put("loom" if i % 2 else "reefseek", f"tw{i:02}", now - 3000000 + i * 6000, k, *real)   # ten countries, two titles
c.commit()
PY
fire
is "the screens those phones do not have are caught"  "$(mark ra01)$(mark ra02)$(mark ra03)" "111"
is "the real phones of those names are players"       "$(mark ok01)$(mark ok02)$(mark ok03)" "000"
is "ten countries in one minute: a wave"              "$(sql "SELECT COUNT(*) FROM va_install WHERE install LIKE 'wa%' AND tester = 1 AND mark = 'wave'")" "9"
is "tester = 0 given by hand stays, wave or not"      "$(mark wa09)" "0"
is "somebody playing in that minute is a player"      "$(mark wp01)" "0"
is "one country, slow arrivals, two titles: players"  "$(sql "SELECT COUNT(*) FROM va_install WHERE substr(install, 1, 2) IN ('sp', 'sl', 'tw') AND tester = 1")" "0"
is "the wave's day is a test's, not a player's"       "$(sql "SELECT build FROM va_daily_user WHERE install = 'wa01'")|$(sql "SELECT build FROM va_daily_user WHERE install = 'sp01'")" "debug|release"
fire
is "the same waves again: nothing to mark"            "$(note marks_changed)|$(note whole)" "0|0"
python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()' "$DB" "UPDATE va_install SET events = 30 WHERE install = 'wa01'"
fire
is "one of a wave goes on to play: a player"          "$(mark wa01)|$(sql "SELECT build FROM va_daily_user WHERE install = 'wa01'")" "0|release"

echo "Google's robots at each new version (31 December 2026)"
python3 - "$DB" <<'PY'
import sqlite3, sys, time
DAY0 = 1767225600000
now = int(time.time() * 1000)
T = (now - DAY0) // 86400000
c = sqlite3.connect(sys.argv[1])
def put(iid, country, model, os, wv, src=None, platform="app", tester=None):
    c.execute("INSERT INTO va_install (game, install, platform, first_seen, first_day, last_seen, vc_first, country, src_source, dev_model, dev_os, dev_webview, events, tester) "
              "VALUES ('loom', ?, ?, ?, ?, ?, 60, ?, ?, ?, ?, ?, 40, ?)", (iid, platform, now - 9000000, T, now, country, src, model, os, wv, tester))
put("xn01", "US", None, None, None)                                            # no phone model, an old WebView's id
put("nr02", "US", "Google Pixel 6", "12", "91.0.4472.114", "google-play")
put("nr03", "CN", "LGE Nexus 5", "11", "83.0.4103.106")
put("nr04", "US", "QEMU Standard PC (i440FX + PIIX, 1996)", "8.1.0", "78.0.3904.108")
put("nr05", "US", "Google Pixel 6 Pro", "12", "95.0.4638.74")
put("xo01", "SA", None, None, None)                                            # the same from elsewhere
put("no02", "US", None, None, None)                                            # an ordinary id
put("xo03", "US", None, None, None, "google-ads")                              # came from an advert
put("xo04", "US", "samsung SM-J701F", "9", "72.0.3626.121", "google-play")     # a real old phone
put("no05", "US", "Google Pixel 6", "16", "159.0.8154.107", "google-play")     # a real Pixel 6
put("no06", "US", "Google Pixel 8 Pro", "17", "159.0.8154.107", "google-play") # a real Pixel 8 Pro
put("xo07", "US", None, None, None, tester=0)                                  # kept by hand
c.commit()
PY
fire
is "the five kinds of robot are caught"               "$(mark xn01)$(mark nr02)$(mark nr03)$(mark nr04)$(mark nr05)" "11111"
is "and nobody who only resembles them"               "$(mark xo01)$(mark no02)$(mark xo03)$(mark xo04)$(mark no05)$(mark no06)$(mark xo07)" "0000000"
stop

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ] || { echo "--- wrangler log ---"; tail -30 dev.log; exit 1; }
