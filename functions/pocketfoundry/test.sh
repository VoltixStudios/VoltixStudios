#!/usr/bin/env bash
# Runs /pocketfoundry/chart against a real (local) D1 and checks what it answers.
#
#   bash functions/pocketfoundry/test.sh
#
# Needs network the first time, because it fetches wrangler. Nothing here touches the account: wrangler runs
# the function locally against a SQLite file in a temporary directory, which is deleted at the end. The D1
# is bound as VA, as on the site (the function uses PLAY when there is one, else VA).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/functions/pocketfoundry" "$WORK/pocketfoundry"
cp "$HERE/chart.js" "$WORK/functions/pocketfoundry/"
cp "$HERE/../../pocketfoundry/config.json" "$WORK/pocketfoundry/"
echo "ok" > "$WORK/index.html"
cat > "$WORK/wrangler.jsonc" <<'JSON'
{
  "name": "pf-chart-test",
  "compatibility_date": "2026-09-01",
  "pages_build_output_dir": ".",
  "d1_databases": [{ "binding": "VA", "database_name": "va", "database_id": "00000000-0000-0000-0000-000000000000" }]
}
JSON

cd "$WORK" || exit 1
PORT=$(( 8800 + RANDOM % 900 ))
npx --yes wrangler pages dev . --port "$PORT" > dev.log 2>&1 &
DEV=$!
trap 'kill $DEV 2>/dev/null; rm -rf "$WORK"' EXIT
# Daily Order No. 1 is 22 October 2026, as in the game
DAY=$(( ($(date -u +%s) - $(date -u -d 2026-10-22 +%s)) / 86400 + 1 ))
post () { curl -s -X POST "localhost:$PORT/pocketfoundry/chart" -H 'Content-Type: text/plain;charset=UTF-8' -d "$1"; }
for _ in $(seq 1 60); do
  post "{\"d\":$DAY,\"b\":0,\"k\":\"0000000000000000\"}" | grep -q '"error"' && break
  sleep 1
done
pass=0; fail=0
is () {  # is <label> <got> <want>
  if [ "$2" = "$3" ]; then pass=$((pass+1)); printf '  ok    %s\n' "$1"
  else fail=$((fail+1)); printf '  FAIL  %s\n          got  %s\n          want %s\n' "$1" "$2" "$3"; fi
}
K () { printf '%016x' "$1"; }   # a phone's key

is "the site's switch says whether the game may ask" "$(curl -s "localhost:$PORT/pocketfoundry/config.json" | grep -o '"chart": *\(true\|false\)' | tr -d ' ')" '"chart":true'
pre=$(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS "localhost:$PORT/pocketfoundry/chart" -H 'Origin: null' -H 'Access-Control-Request-Method: POST')
is "a preflight is answered, with no body"           "$pre" "204"
is "a GET is refused"                                "$(curl -s -o /dev/null -w '%{http_code}' "localhost:$PORT/pocketfoundry/chart")" "405"

is "the first phone is counted"                      "$(post "{\"d\":$DAY,\"b\":12,\"k\":\"$(K 1)\"}")" "{\"d\":$DAY,\"n\":1,\"s\":0}"
is "the same phone again is not counted twice"       "$(post "{\"d\":$DAY,\"b\":12,\"k\":\"$(K 1)\"}")" "{\"d\":$DAY,\"n\":1,\"s\":0}"
post "{\"d\":$DAY,\"b\":10,\"k\":\"$(K 2)\"}" >/dev/null
post "{\"d\":$DAY,\"b\":14,\"k\":\"$(K 3)\"}" >/dev/null
post "{\"d\":$DAY,\"b\":12,\"k\":\"$(K 4)\"}" >/dev/null
is "a phone sees how many built smaller"             "$(post "{\"d\":$DAY,\"b\":14,\"k\":\"$(K 5)\"}")" "{\"d\":$DAY,\"n\":5,\"s\":3}"
is "a smaller factory from the same phone moves its one count" "$(post "{\"d\":$DAY,\"b\":9,\"k\":\"$(K 5)\"}")" "{\"d\":$DAY,\"n\":5,\"s\":0}"
is "and a bigger one afterwards changes nothing"     "$(post "{\"d\":$DAY,\"b\":20,\"k\":\"$(K 5)\"}")" "{\"d\":$DAY,\"n\":5,\"s\":0}"
is "the other phone that built 14 now has four smaller"   "$(post "{\"d\":$DAY,\"b\":14,\"k\":\"$(K 3)\"}")" "{\"d\":$DAY,\"n\":5,\"s\":4}"
is "only two numbers come back: no histogram, so never the smallest" "$(post "{\"d\":$DAY,\"b\":12,\"k\":\"$(K 1)\"}" | grep -c '"b"')" "0"
is "yesterday's number is accepted (a phone behind UTC)" "$(post "{\"d\":$((DAY-1)),\"b\":12,\"k\":\"$(K 1)\"}")" "{\"d\":$((DAY-1)),\"n\":1,\"s\":0}"
is "a day far off is refused"                        "$(post "{\"d\":$((DAY+5)),\"b\":12,\"k\":\"$(K 1)\"}")" '{"error":"day"}'
is "belts out of range are refused"                  "$(post "{\"d\":$DAY,\"b\":0,\"k\":\"$(K 1)\"}")" '{"error":"belts"}'
is "a key that is not hex is refused"                "$(post "{\"d\":$DAY,\"b\":12,\"k\":\"hello\"}")" '{"error":"key"}'
is "a body that is not JSON is refused"              "$(post 'nope')" '{"error":"body"}'
echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
