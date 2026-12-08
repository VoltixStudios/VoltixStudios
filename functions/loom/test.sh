#!/usr/bin/env bash
# Runs /loom/scores against a real (local) D1 and checks what it answers.
#
#   bash functions/loom/test.sh
#
# Needs network the first time, because it fetches wrangler. Nothing here
# touches the account: wrangler runs the function locally against a SQLite file
# in a temporary directory, which is deleted at the end.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/functions/loom"
cp "$HERE/scores.js" "$HERE/opens.js" "$HERE/schema.sql" "$WORK/functions/loom/"
echo "ok" > "$WORK/index.html"
cat > "$WORK/wrangler.jsonc" <<'JSON'
{
  "name": "loom-scores-test",
  "compatibility_date": "2026-09-01",
  "pages_build_output_dir": ".",
  "d1_databases": [{ "binding": "LOOM", "database_name": "loom", "database_id": "00000000-0000-0000-0000-000000000000" }]
}
JSON

cd "$WORK" || exit 1
npx --yes wrangler d1 execute loom --local --file functions/loom/schema.sql >/dev/null 2>&1
PORT=$(( 8800 + RANDOM % 900 ))
npx --yes wrangler pages dev . --port "$PORT" > dev.log 2>&1 &
DEV=$!
trap 'kill $DEV 2>/dev/null; rm -rf "$WORK"' EXIT
DAY=$(( ($(date -u +%s) - $(date -u -d 2026-01-01 +%s)) / 86400 ))
# Wait for the function itself, not merely for a socket: a page can answer
# while the D1 binding is still coming up, and the first result would be lost.
for _ in $(seq 1 60); do
  curl -s "http://localhost:$PORT/loom/scores?d=$DAY" | grep -q '"solved"' && break
  sleep 1
done
post () { curl -s -X POST "localhost:$PORT/loom/scores" -H 'Content-Type: application/json' -d "$1"; }
pass=0; fail=0
is () {  # is <label> <got> <want>
  if [ "$2" = "$3" ]; then pass=$((pass+1)); printf '  ok    %s\n' "$1"
  else fail=$((fail+1)); printf '  FAIL  %s\n          got  %s\n          want %s\n' "$1" "$2" "$3"; fi
}

# The preflight first, because the game cannot reach anything below it without
# one. It is a POST from a file:// WebView carrying a JSON content type, so the
# browser asks before it sends, and for a long time this answered 500.
pre=$(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS "localhost:$PORT/loom/scores" \
      -H 'Origin: null' -H 'Access-Control-Request-Method: POST' \
      -H 'Access-Control-Request-Headers: content-type')
is "the preflight a WebView sends is answered"        "$pre" "204"
allow=$(curl -s -D - -o /dev/null -X OPTIONS "localhost:$PORT/loom/scores" \
        -H 'Origin: null' -H 'Access-Control-Request-Method: POST' \
        -H 'Access-Control-Request-Headers: content-type' \
        | grep -io 'access-control-allow-origin: \*' | tr -d '\r' | tr 'A-Z' 'a-z')
is "and it allows the null origin the game has"       "$allow" "access-control-allow-origin: *"

first=$(post "{\"d\":$DAY,\"a\":3,\"s\":95,\"k\":\"aaaaaaaaaaaaaaaa\"}")
is "a solved day is counted, and is the first"        "$(echo "$first" | grep -o '"rank":1')" '"rank":1'
again=$(post "{\"d\":$DAY,\"a\":3,\"s\":95,\"k\":\"aaaaaaaaaaaaaaaa\"}")
is "the same phone twice counts once"                 "$(echo "$again" | grep -o '"n":1')" '"n":1'
second=$(post "{\"d\":$DAY,\"a\":1,\"s\":25,\"k\":\"bbbbbbbbbbbbbbbb\"}")
is "another phone is the second to solve it"          "$(echo "$second" | grep -o '"rank":2')" '"rank":2'
lost=$(post "{\"d\":$DAY,\"a\":0,\"k\":\"cccccccccccccccc\"}")
is "a day that was lost is counted as lost"           "$(echo "$lost" | grep -o '"lost":1')" '"lost":1'
is "and is given no rank"                             "$(echo "$lost" | grep -c 'rank')" "0"
read=$(curl -s "localhost:$PORT/loom/scores?d=$DAY")
is "the day reads back the same"                      "$(echo "$read" | grep -o '"solved":\[1,0,1,0,0,0\]')" '"solved":[1,0,1,0,0,0]'
is "a day that is not this one is refused"            "$(post "{\"d\":99999,\"a\":3,\"k\":\"dddddddddddddddd\"}")" '{"error":"day"}'
is "seven attempts out of six is refused"             "$(post "{\"d\":$DAY,\"a\":9,\"k\":\"dddddddddddddddd\"}")" '{"error":"attempts"}'
is "a result with nothing to deduplicate is refused"  "$(post "{\"d\":$DAY,\"a\":2}")" '{"error":"key"}'
is "a time nobody could have taken is not banded"     "$(post "{\"d\":$DAY,\"a\":2,\"s\":99999,\"k\":\"eeeeeeeeeeeeeeee\"}" | grep -o '"t":\[1,0,1,0,0,0\]')" '"t":[1,0,1,0,0,0]'

# A first day's result is counted twice: once with everybody, once with the new.
post "{\"d\":$DAY,\"a\":0,\"k\":\"ffffffffffffffff\",\"f\":$DAY}" >/dev/null
post "{\"d\":$DAY,\"a\":2,\"k\":\"gggggggggggggggg\",\"f\":$DAY}" >/dev/null
post "{\"d\":$DAY,\"a\":2,\"k\":\"hhhhhhhhhhhhhhhh\",\"f\":$((DAY-3))}" >/dev/null
fresh=$(npx --yes wrangler d1 execute loom --local --json --command "SELECT total, lost FROM loom_fresh WHERE day=$DAY" 2>/dev/null | tr -d ' \n')
is "a new player's day is counted with the new"       "$(echo "$fresh" | grep -o '"total":2,"lost":1')" '"total":2,"lost":1'

# Opens, by the day the phone started and the gap since it last opened.
opn () { curl -s -X POST "localhost:$PORT/loom/opens" -H 'Content-Type: application/json' -d "$1"; }
is "an open is counted"                               "$(opn "{\"d\":$DAY,\"f\":$DAY,\"k\":\"aaaaaaaaaaaaaaaa\"}")" '{"ok":true,"counted":true}'
is "the same phone opening twice counts once"         "$(opn "{\"d\":$DAY,\"f\":$DAY,\"k\":\"aaaaaaaaaaaaaaaa\"}")" '{"ok":true,"counted":false}'
opn "{\"d\":$DAY,\"f\":$((DAY-1)),\"p\":$((DAY-1)),\"k\":\"bbbbbbbbbbbbbbbb\"}" >/dev/null
opn "{\"d\":$DAY,\"f\":$((DAY-9)),\"p\":$((DAY-1)),\"k\":\"cccccccccccccccc\"}" >/dev/null
opn "{\"d\":$DAY,\"f\":$((DAY-9)),\"p\":$((DAY-8)),\"k\":\"jjjjjjjjjjjjjjjj\"}" >/dev/null
opn "{\"d\":$DAY,\"f\":$((DAY-9)),\"k\":\"kkkkkkkkkkkkkkkk\"}" >/dev/null
opn "{\"d\":$DAY,\"f\":$((DAY-9)),\"p\":$((DAY+3)),\"k\":\"llllllllllllllll\"}" >/dev/null
rows=$(npx --yes wrangler d1 execute loom --local --json --command "SELECT first, gap, n FROM loom_open WHERE day=$DAY ORDER BY first, gap" 2>/dev/null \
       | python3 -c "import json,sys; print(' '.join('%d:%d:%d' % (r['first'], r['gap'], r['n']) for r in json.load(sys.stdin)[0]['results']))")
is "filed by start day and the gap since the last open" "$rows" "$((DAY-9)):-1:2 $((DAY-9)):1:1 $((DAY-9)):8:1 $((DAY-1)):1:1 $DAY:0:1"
is "a first day after the day opened is refused"      "$(opn "{\"d\":$DAY,\"f\":$((DAY+1)),\"k\":\"dddddddddddddddd\"}")" '{"error":"first"}'
is "an open for another day is refused"               "$(opn "{\"d\":99999,\"f\":0,\"k\":\"dddddddddddddddd\"}")" '{"error":"day"}'
is "an open with nothing to deduplicate is refused"   "$(opn "{\"d\":$DAY,\"f\":$DAY}")" '{"error":"key"}'
# Seven results so far. A phone that has opened today must still be counted when
# it finishes: the open's dedup row must not stand in for the result's.
opn "{\"d\":$DAY,\"f\":$DAY,\"k\":\"iiiiiiiiiiiiiiii\"}" >/dev/null
is "an open and a result from one phone are separate" "$(post "{\"d\":$DAY,\"a\":1,\"k\":\"iiiiiiiiiiiiiiii\"}" | grep -o '"n":[0-9]*')" '"n":8'

# The three looms: each its own count, one phone may weave all three.
hard=$(post "{\"d\":$DAY,\"a\":2,\"s\":40,\"k\":\"aaaaaaaaaaaaaaaa\",\"l\":\"h\",\"f\":$DAY}")
is "a loom's result is counted with that loom only"   "$(echo "$hard" | grep -o '"l":"h","n":1')" '"l":"h","n":1'
is "and is the first to solve that loom"              "$(echo "$hard" | grep -o '"rank":1')" '"rank":1'
is "a phone that wove Normal can still weave Hard"    "$(post "{\"d\":$DAY,\"a\":0,\"k\":\"aaaaaaaaaaaaaaaa\",\"l\":\"e\"}" | grep -o '"l":"e","n":1,"solved":\[0,0,0,0,0,0,0,0\],"lost":1')" '"l":"e","n":1,"solved":[0,0,0,0,0,0,0,0],"lost":1'
is "and the same loom twice counts once"              "$(post "{\"d\":$DAY,\"a\":2,\"s\":40,\"k\":\"aaaaaaaaaaaaaaaa\",\"l\":\"h\"}" | grep -o '"n":1')" '"n":1'
is "seven attempts on a loom are counted"             "$(post "{\"d\":$DAY,\"a\":7,\"k\":\"mmmmmmmmmmmmmmmm\",\"l\":\"e\"}" | grep -o '"solved":\[0,0,0,0,0,0,1,0\]')" '"solved":[0,0,0,0,0,0,1,0]'
is "the old table is untouched by the looms"          "$(curl -s "localhost:$PORT/loom/scores?d=$DAY" | grep -o '"n":[0-9]*')" '"n":8'
is "a loom reads back by its letter"                  "$(curl -s "localhost:$PORT/loom/scores?d=$DAY&l=h" | grep -o '"l":"h","n":1')" '"l":"h","n":1'
is "a climb is counted as the ladder, by its level"   "$(post "{\"d\":$DAY,\"a\":5,\"s\":300,\"k\":\"pppppppppppppppp\",\"l\":\"L\"}" | grep -o '"l":"L","n":1,"solved":\[0,0,0,0,1,0,0,0\]')" '"l":"L","n":1,"solved":[0,0,0,0,1,0,0,0]'
is "and reads back by its letter"                      "$(curl -s "localhost:$PORT/loom/scores?d=$DAY&l=L" | grep -o '"l":"L","n":1')" '"l":"L","n":1'
is "a loom that does not exist is refused"            "$(post "{\"d\":$DAY,\"a\":1,\"k\":\"nnnnnnnnnnnnnnnn\",\"l\":\"x\"}")" '{"error":"loom"}'

# The climb as it goes (7 November 2026): one phone, several words, one count
# that moves up with it and never down.
c1=$(post "{\"d\":$DAY,\"a\":1,\"s\":20,\"k\":\"qqqqqqqqqqqqqqqq\",\"l\":\"L\"}")
is "a climb's first rung is counted"                 "$(echo "$c1" | grep -o '"l":"L","n":2,"solved":\[1,0,0,0,1,0,0,0\]')" '"l":"L","n":2,"solved":[1,0,0,0,1,0,0,0]'
c3=$(post "{\"d\":$DAY,\"a\":3,\"s\":80,\"k\":\"qqqqqqqqqqqqqqqq\",\"l\":\"L\"}")
is "a higher level moves the same count up"          "$(echo "$c3" | grep -o '"l":"L","n":2,"solved":\[0,0,1,0,1,0,0,0\]')" '"l":"L","n":2,"solved":[0,0,1,0,1,0,0,0]'
c2=$(post "{\"d\":$DAY,\"a\":2,\"s\":90,\"k\":\"qqqqqqqqqqqqqqqq\",\"l\":\"L\"}")
is "a lower level changes nothing"                   "$(echo "$c2" | grep -o '"l":"L","n":2,"solved":\[0,0,1,0,1,0,0,0\]')" '"l":"L","n":2,"solved":[0,0,1,0,1,0,0,0]'
cc=$(echo "$c3" | grep -o '"here":{"cc":"[A-Z][A-Z]"' | grep -o '"[A-Z][A-Z]"' | tr -d '"')
if [ -n "$cc" ]; then
  is "the country's count moves with it"             "$(echo "$c3" | grep -o '"here":{[^}]*}' | grep -o '"n":2,"solved":\[0,0,1,0,1,0,0,0\]')" '"n":2,"solved":[0,0,1,0,1,0,0,0]'
  is "and reads back with the day"                   "$(curl -s "localhost:$PORT/loom/scores?d=$DAY&l=L" | grep -o '"here":{"cc":"'"$cc"'","n":2')" '"here":{"cc":"'"$cc"'","n":2'
else
  printf '  note  wrangler gave this request no country, so the country split is not exercised\n'
fi
# A climb counted by a build that only sent once has no level kept: left as it was.
post "{\"d\":$DAY,\"a\":4,\"k\":\"rrrrrrrrrrrrrrrr\",\"l\":\"L\"}" >/dev/null
npx --yes wrangler d1 execute loom --local --command "UPDATE loom_seen SET lv = NULL WHERE lv = 4" >/dev/null 2>&1
is "an older climb is not moved"                     "$(post "{\"d\":$DAY,\"a\":6,\"k\":\"rrrrrrrrrrrrrrrr\",\"l\":\"L\"}" | grep -o '"l":"L","n":3,"solved":\[0,0,1,1,1,0,0,0\]')" '"l":"L","n":3,"solved":[0,0,1,1,1,0,0,0]'
fr=$(npx --yes wrangler d1 execute loom --local --json --command "SELECT fresh, flost FROM loom_result WHERE day=$DAY AND tier='h'" 2>/dev/null | tr -d ' \n')
is "a first day is marked on the loom too"            "$(echo "$fr" | grep -o '"fresh":1,"flost":0')" '"fresh":1,"flost":0'
is "a build older than the looms with seven attempts still counts" "$(post "{\"d\":$DAY,\"a\":7,\"k\":\"oooooooooooooooo\"}" | grep -o '"solved":\[[0-9,]*\]')" '"solved":[2,3,1,0,0,1]'

# Loom 2.1's daily puzzle (8 December 2026): "D" for the day's puzzle, "d" for the first week's gentler one.
dd=$(post "{\"d\":$DAY,\"a\":2,\"s\":50,\"k\":\"ssssssssssssssss\",\"l\":\"D\",\"f\":$((DAY-20))}")
is "2.1's daily puzzle is counted as D"               "$(echo "$dd" | grep -o '"l":"D","n":1,"solved":\[0,1,0,0,0,0,0,0\]')" '"l":"D","n":1,"solved":[0,1,0,0,0,0,0,0]'
post "{\"d\":$DAY,\"a\":5,\"s\":90,\"k\":\"tttttttttttttttt\",\"l\":\"D\"}" >/dev/null
is "and reads back by its letter, with everybody's tries" "$(curl -s "localhost:$PORT/loom/scores?d=$DAY&l=D" | grep -o '"l":"D","n":2,"solved":\[0,1,0,0,1,0,0,0\]')" '"l":"D","n":2,"solved":[0,1,0,0,1,0,0,0]'
is "the first week's gentler puzzle is counted apart, as d" "$(post "{\"d\":$DAY,\"a\":1,\"s\":30,\"k\":\"ssssssssssssssss\",\"l\":\"d\",\"f\":$DAY}" | grep -o '"l":"d","n":1')" '"l":"d","n":1'

echo
if [ $fail -eq 0 ]; then echo "$pass checks passed."; else echo "$pass passed, $fail FAILED."; fi
exit $([ $fail -eq 0 ] && echo 0 || echo 1)
