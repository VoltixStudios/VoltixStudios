#!/usr/bin/env python3
"""One-off, 11 December 2026: mark the closed testers already in Voltix Analytics, and move their
days out of the players' summaries.

    python3 closed-testers-2026-12-11.py            # dry run: what would change, nothing written
    python3 closed-testers-2026-12-11.py --apply    # do it

Sr. Orra, 11 December 2026: "always 12 or more closed testers are counted as production players,
and should not". From that day the nightly summary marks them itself (src/index.js, CLOSED and
NODEV, from production.json), but only re-summarises recent days. Rebuilding all 90 days of
summaries reads about 8 million D1 rows, more than the free plan's 5 million a day. This moves the
testers' rows instead, reading only their own batches:

1. va_install: the nightly's own mark statements, taken from src/index.js, so the rule and this
   script cannot disagree (tester = 1, mark 'closed-test' or 'no-device').
2. va_daily_user and va_session: every row of a marked install becomes build 'debug', which is
   what the summary gives any install with tester = 1.
3. va_event_day: the marked installs' release events, counted here per day, event and split the
   way the summary counts them, are taken off the 'release' rows and added to the 'debug' rows,
   by primary-key upserts, so no statement scans the table.
   Players are distinct installs, so the two sets add and subtract exactly. Only events in batches
   the last summary had already received are moved; a row that would fall below zero stops at zero.

Needs the `mark` column (functions/va/schema.sql) on the live database first.
"""

import argparse
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
DIMS = ["placement", "cause", "step", "loom", "result", "state", "source", "item_id",
        "variant", "level_name", "hero", "kind", "offer", "which", "from", "ad_format",
        "first", "success", "world", "boss", "killer", "virtual_currency_name", "item_name",
        "status", "first_day"]
CHUNK = 400  # rows per statement, well under D1's 100 KB statement limit
read = written = 0
WHERE, CWD = "--remote", HERE   # --local and a folder of its own only for a rehearsal


def q(sql):
    global read, written
    r = subprocess.run(["npx", "wrangler", "d1", "execute", "va", WHERE, "--json", "--command", " ".join(sql.split())],
                       cwd=CWD, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"wrangler failed: {(r.stderr or r.stdout).strip()[-600:]}")
    out = json.loads(r.stdout)[0]
    read += out["meta"].get("rows_read", 0)
    written += out["meta"].get("rows_written", 0)
    return out["results"]


def marks():
    """The nightly's own SQL, evaluated from src/index.js with production.json."""
    js = r"""
const fs = require('fs');
let src = fs.readFileSync('src/index.js', 'utf8')
  .replace('import PRODUCTION from "../production.json";', 'const PRODUCTION = JSON.parse(fs.readFileSync("production.json", "utf8"));')
  .replace(/export default \{[\s\S]*$/, '').replace(/export /g, '');
eval(src + '\nprocess.stdout.write(JSON.stringify({closed: MARK(CLOSED), nodev: MARK(NODEV)}));');
"""
    r = subprocess.run(["node", "-e", js], cwd=HERE, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(r.stderr)
    return json.loads(r.stdout)


def text(v):
    """CAST(json_extract(...) AS TEXT), as SQLite gives it."""
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (dict, list)):
        return json.dumps(v, separators=(",", ":"), ensure_ascii=False)
    return str(v)


def lit(v):
    return "'" + str(v).replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--local", metavar="DIR", help="rehearse against the local D1 of a wrangler folder")
    a = ap.parse_args()
    global WHERE, CWD
    if a.local:
        WHERE, CWD = "--local", Path(a.local)
    m = marks()
    last = json.loads(q("SELECT v FROM va_meta WHERE k = 'nightly_last'")[0]["v"])
    from datetime import datetime
    R = int(datetime.fromisoformat(last["at"].replace("Z", "+00:00")).timestamp() * 1000)
    print(f"last summary {last['at']} (days up to {last['today']})")

    if a.apply:
        q(f"UPDATE va_install SET tester = 1, mark = 'closed-test' WHERE {m['closed']}")
        q(f"UPDATE va_install SET tester = 1, mark = 'no-device' WHERE {m['nodev']}")
        cond = "mark IS NOT NULL"
    else:
        cond = f"({m['closed']}) OR ({m['nodev']})"
    mk = "mark" if a.apply else f"CASE WHEN {m['closed']} THEN 'closed-test' ELSE 'no-device' END"
    inst = q(f"SELECT game, install, {mk} AS mk FROM va_install WHERE {cond}")
    by = defaultdict(int)
    for i in inst:
        by[(i["game"], i["mk"])] += 1
    print("installs:", ", ".join(f"{g} {mk} {n}" for (g, mk), n in sorted(by.items())))
    games = sorted({i["game"] for i in inst})
    keys = {(i["game"], i["install"]) for i in inst}

    # Their batches, one title at a time through the (game, install) index.
    contrib = defaultdict(lambda: [0, set()])
    for g in games:
        ids = [i for (gg, i) in keys if gg == g]
        for k in range(0, len(ids), 100):
            part = ",".join(lit(x) for x in ids[k:k + 100])
            for b in q(f"SELECT install, day, received, events FROM va_batch WHERE game = '{g}' AND install IN ({part})"):
                if b["received"] > R:
                    continue
                for e in json.loads(b["events"]):
                    x = e.get("x") or {}
                    if (x.get("build") if x.get("build") is not None else "release") != "release":
                        continue
                    d = e.get("d") if e.get("d") is not None else b["day"]
                    if not isinstance(d, int) or d > last["today"]:
                        continue
                    n = e.get("n")
                    if n is None:
                        continue
                    for dim, val in [("", "")] + [(k_, text(x[k_])) for k_ in DIMS if x.get(k_) is not None]:
                        c = contrib[(g, d, n, dim, val)]
                        c[0] += 1
                        c[1].add(b["install"])
    rows = [(g, d, n, dim, val, c[0], len(c[1])) for (g, d, n, dim, val), c in contrib.items()]
    print(f"event_day rows to move: {len(rows)} ({sum(r[5] for r in rows if r[3] == '')} events)")

    sub = "SELECT game, install FROM va_install WHERE mark IS NOT NULL" if a.apply else None
    if not a.apply:
        du = q(f"SELECT COUNT(*) AS n FROM va_daily_user WHERE build != 'debug' AND (game, install) IN "
               f"(SELECT game, install FROM va_install WHERE {cond})")[0]["n"]
        print(f"daily_user rows to move: {du}")
        print(f"dry run: nothing written. D1 rows read {read:,}")
        return

    q(f"UPDATE va_daily_user SET build = 'debug' WHERE build != 'debug' AND (game, install) IN ({sub})")
    q(f"UPDATE va_session SET build = 'debug' WHERE COALESCE(build, '') != 'debug' AND (game, install) IN ({sub})")
    # Both directions are INSERT ... ON CONFLICT on the primary key, so D1 looks each row up
    # instead of scanning the table: the 'release' row gets the negative counts (a row that did
    # not exist is inserted negative and deleted below), the 'debug' row the positive ones.
    for build, sign in (("release", -1), ("debug", 1)):
        for k in range(0, len(rows), CHUNK):
            vals = ",".join(f"({lit(g)},{d},{lit(build)},{lit(n)},{lit(dim)},{lit(val)},{sign * ev},{sign * pl})"
                            for g, d, n, dim, val, ev, pl in rows[k:k + CHUNK])
            q(f"""INSERT INTO va_event_day (game, day, build, name, dim, value, events, players) VALUES {vals}
                  ON CONFLICT (game, day, build, name, dim, value) DO UPDATE
                  SET events = MAX(0, va_event_day.events + excluded.events),
                      players = MAX(0, va_event_day.players + excluded.players)""")
            print(f"  {build}: {min(k + CHUNK, len(rows))} of {len(rows)}")
    for k in range(0, len(rows), CHUNK):
        keys_ = ",".join(f"({lit(g)},{d},'release',{lit(n)},{lit(dim)},{lit(val)})" for g, d, n, dim, val, _, _ in rows[k:k + CHUNK])
        q(f"DELETE FROM va_event_day WHERE (game, day, build, name, dim, value) IN (VALUES {keys_}) AND events <= 0")
    again = json.loads(q("SELECT v FROM va_meta WHERE k = 'nightly_last'")[0]["v"])
    if again["at"] != last["at"]:
        print(f"NOTE: a summary ran during this ({again['at']}); its days from {again['from']} were already right and "
              f"may be counted down twice until the next run rebuilds them.")
    print(f"done. D1 rows read {read:,}, written {written:,}")


if __name__ == "__main__":
    main()
