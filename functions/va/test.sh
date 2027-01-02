#!/usr/bin/env bash
# Runs Voltix Analytics' collector, deletion and login against a real (local)
# D1 and checks what they answer and what they store.
#
#   bash functions/va/test.sh
#
# Needs network the first time, because it fetches wrangler, and node, python3
# and openssl. Nothing here touches the account: wrangler runs the Functions
# locally against a SQLite file in a temporary directory, deleted at the end.
# The secrets and the licence key are made up for the run.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/functions" "$WORK/tools"
cp -r "$SITE/functions/_va" "$SITE/functions/collect" "$SITE/functions/va" "$WORK/functions/"
cp -r "$SITE/va" "$WORK/"
cp "$SITE/tools/va-secrets.mjs" "$WORK/tools/"
mkdir -p "$WORK/workers/va-nightly/src"
cp "$SITE/workers/va-nightly/src/index.js" "$WORK/workers/va-nightly/src/"   # the Refresh now button runs the same summary
cp "$SITE/workers/va-nightly/production.json" "$WORK/workers/va-nightly/"   # which titles are in production (closed testers)
echo "ok" > "$WORK/index.html"
cat > "$WORK/wrangler.jsonc" <<'JSON'
{
  "name": "va-test",
  "compatibility_date": "2026-09-01",
  "pages_build_output_dir": ".",
  "d1_databases": [{ "binding": "VA", "database_name": "va", "database_id": "00000000-0000-0000-0000-000000000000" }]
}
JSON

cd "$WORK" || exit 1
PASSWORD='a test password that is long'
SECRETS=$(VA_PASSWORD="$PASSWORD" node tools/va-secrets.mjs)
jget () { python3 -c 'import json,sys; print(json.loads(sys.argv[1])[sys.argv[2]])' "$1" "$2"; }
SEED=$(jget "$SECRETS" VA_TOTP_SEED)
CKEY=$(jget "$SECRETS" VA_COOKIE_KEY)

# A licence key pair for the run, so a purchase can be signed the way Play signs one.
openssl genrsa -out lic.pem 2048 2>/dev/null
LIC=$(openssl rsa -in lic.pem -pubout -outform DER 2>/dev/null | base64 -w0)
{
  echo "VA_PASS_HASH=\"$(jget "$SECRETS" VA_PASS_HASH)\""
  echo "VA_TOTP_SEED=\"$SEED\""
  echo "VA_COOKIE_KEY=\"$CKEY\""
  echo "VA_LICENCE_LOOM=\"$LIC\""
  echo "VA_LICENCE_PAPERSQUADRON=\"$LIC\""
  echo "VA_LICENCE_COREWARD=\"$LIC\""
  echo "VA_ADS_KEY=\"test-ads-key-0123456789\""
} > .dev.vars

npx --yes wrangler d1 execute va --local --file functions/va/schema.sql >/dev/null 2>&1
PORT=$(( 8800 + RANDOM % 900 ))
# Its own process group, so the end of the run stops workerd too and not only
# the npx wrapper (a plain kill leaves the server running in the background).
setsid npx --yes wrangler pages dev . --port "$PORT" > dev.log 2>&1 &
DEV=$!
trap 'kill -9 -- -$DEV 2>/dev/null; rm -rf "$WORK"' EXIT
U="http://localhost:$PORT"
for _ in $(seq 1 60); do
  curl -s -o /dev/null -w '%{http_code}' -X POST "$U/collect" -d '{}' | grep -q 400 && break
  sleep 1
done

# The database file is the one holding the schema; wrangler keeps others beside it.
DB=$(python3 -c '
import glob, sqlite3, sys
for f in glob.glob(".wrangler/**/*.sqlite", recursive=True):
    try:
        if sqlite3.connect(f).execute("SELECT 1 FROM sqlite_master WHERE name=\"va_batch\"").fetchone(): print(f); break
    except Exception: pass')
sql () { python3 -c 'import sqlite3,sys; r=sqlite3.connect(sys.argv[1]).execute(sys.argv[2]).fetchall(); print("|".join(str(c) for row in r for c in row))' "$DB" "$1"; }
post () { curl -s -X POST "$U$1" -H 'Content-Type: application/json' --data-binary "$2"; }
code () { curl -s -o /dev/null -w '%{http_code}' -X POST "$U$1" -H 'Content-Type: application/json' --data-binary "$2"; }
pass=0; fail=0
is () {  # is <label> <got> <want>
  if [ "$2" = "$3" ]; then pass=$((pass+1)); printf '  ok    %s\n' "$1"
  else fail=$((fail+1)); printf '  FAIL  %s\n          got  %s\n          want %s\n' "$1" "$2" "$3"; fi
}
NOW=$(( $(date +%s) * 1000 ))
DAY=$(( ($(date -u +%s) - $(date -u -d 2026-01-01 +%s)) / 86400 ))
ID=11111111-2222-3333-4444-555555555555

echo "The collector"
pre=$(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS "$U/collect" -H 'Origin: null' \
      -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type')
is "the preflight a WebView sends is answered"             "$pre" "204"
is "a GET is refused"                                       "$(curl -s -o /dev/null -w '%{http_code}' "$U/collect")" "405"

GOOD="{\"v\":1,\"g\":\"loom\",\"i\":\"$ID\",\"p\":\"app\",\"vc\":29,\"fd\":$DAY,
  \"src\":{\"source\":\"google-play\",\"medium\":\"organic\"},
  \"dev\":{\"model\":\"SM-A336B\",\"os\":\"14\",\"webview\":\"130.0\",\"lang\":\"es\",\"screen\":\"1080x2400\"},
  \"e\":[{\"n\":\"app_open\",\"t\":$NOW,\"s\":\"1730000000\",\"q\":1,\"d\":$DAY,\"x\":{\"cause\":\"launcher\",\"cold\":true},\"u\":{\"streak\":3,\"secret\":\"no\"}},
         {\"n\":\"puzzle_solved\",\"t\":$NOW,\"s\":\"1730000000\",\"q\":2,\"d\":$DAY,\"x\":{\"tries\":2,\"seconds\":95,\"nested\":{\"a\":1}}},
         {\"n\":\"made_up_event\",\"t\":$NOW}]}"
is "a good batch keeps two events and refuses the unknown one" "$(post /collect "$GOOD")" '{"ok":true,"kept":2,"refused":1,"purchases":0}'
is "it is one row, holding both events"                    "$(sql "SELECT n, refused FROM va_batch")" "2|1"
is "the install is recorded with its source and phone"     "$(sql "SELECT platform, first_day, vc_first, src_source, dev_model, dev_lang FROM va_install")" "app|$DAY|29|google-play|SM-A336B|es"
is "a user property not on the game's list is dropped"     "$(sql "SELECT events LIKE '%secret%' FROM va_batch")" "0"
is "a param that is not a plain value is dropped"          "$(sql "SELECT events LIKE '%nested%' FROM va_batch")" "0"
is "true is stored as 1"                                    "$(sql "SELECT json_extract(events, '\$[0].x.cold') FROM va_batch")" "1"
is "no address is stored anywhere"                          "$(sql "SELECT COUNT(*) FROM va_batch WHERE events LIKE '%127.0.0.1%'")" "0"

echo "Copies: a batch sent again is stored once"
DUP=99999999-8888-7777-6666-000000000001
dev () { printf '{"n":"%s","t":%s,"s":"%s","q":%s,"d":%s,"x":{"build":"debug"}}' "$1" "$NOW" "$2" "$3" "$DAY"; }
dupb () { printf '{"v":1,"g":"loom","i":"%s","p":"app","vc":34,"e":[%s]}' "$DUP" "$1"; }
seen () { sql "SELECT group_concat(n || ':' || COALESCE(s, '-') || ':' || COALESCE(q, '-'), ',') FROM (SELECT json_extract(e.value, '\$.n') AS n, json_extract(e.value, '\$.s') AS s, json_extract(e.value, '\$.q') AS q FROM va_batch b, json_each(b.events) e WHERE b.install = '$DUP' ORDER BY b.id, e.key)"; }
is "a first batch is kept whole"                            "$(post /collect "$(dupb "$(dev app_open A 1),$(dev day_opened A 2)")")" '{"ok":true,"kept":2,"refused":0,"purchases":0}'
is "the same events sent again with one more keep only the new one" "$(post /collect "$(dupb "$(dev app_open A 1),$(dev day_opened A 2),$(dev app_hidden A 3)")")" '{"ok":true,"kept":1,"refused":0,"purchases":0}'
is "a batch that is all copies is answered 200 and stores nothing" "$(post /collect "$(dupb "$(dev app_open A 1),$(dev day_opened A 2)")")" '{"ok":true,"kept":0,"refused":0,"purchases":0}'
is "and adds no row"                                         "$(sql "SELECT COUNT(*) FROM va_batch WHERE install = '$DUP'")" "2"
is "the same number twice in one batch is stored once"      "$(post /collect "$(dupb "$(dev app_open A 4),$(dev app_open A 4)")")" '{"ok":true,"kept":1,"refused":0,"purchases":0}'
is "a new session may start its numbers again"              "$(post /collect "$(dupb "$(dev app_open B 1),$(dev app_hidden B 2)")")" '{"ok":true,"kept":2,"refused":0,"purchases":0}'
NOQ="{\"n\":\"app_hidden\",\"t\":$NOW,\"x\":{\"build\":\"debug\"}}"
post /collect "$(dupb "$NOQ")" >/dev/null
is "an event with no number is always kept"                  "$(post /collect "$(dupb "$NOQ")")" '{"ok":true,"kept":1,"refused":0,"purchases":0}'
is "every numbered event is stored once, in the order sent" "$(seen)" "app_open:A:1,day_opened:A:2,app_hidden:A:3,app_open:A:4,app_open:B:1,app_hidden:B:2,app_hidden:-:-,app_hidden:-:-"
is "each session keeps its highest number"                  "$(sql "SELECT group_concat(session || '=' || hi, ',') FROM (SELECT session, hi FROM va_seq WHERE install = '$DUP' ORDER BY session)")" "A=4,B=2"
TWIN="$(dupb "$(dev app_open C 1),$(dev day_opened C 2),$(dev app_hidden C 3)")"
TW=""; for _ in 1 2 3 4; do post /collect "$TWIN" > /dev/null & TW="$TW $!"; done; wait $TW   # not a bare wait: the dev server is a background job too
is "four copies sent at the same moment are stored once"    "$(sql "SELECT COUNT(*) FROM va_batch b, json_each(b.events) e WHERE b.install = '$DUP' AND json_extract(e.value, '\$.s') = 'C'")" "3"
is "a copy beside an unknown event still counts the refusal" "$(post /collect "$(dupb "$(dev app_open C 1),{\"n\":\"made_up_event\"}")")" '{"ok":true,"kept":0,"refused":1,"purchases":0}'

MANY=$(python3 -c 'import json; print(json.dumps({"v":1,"g":"loom","i":"'$ID'","p":"app","e":[{"n":"puzzle_started","x":{"k%d"%i:i for i in range(40)}}]}))')
post /collect "$MANY" >/dev/null
is "an event keeps at most 25 params"                       "$(sql "SELECT (SELECT COUNT(*) FROM json_each(json_extract(events, '\$[0].x'))) FROM va_batch ORDER BY id DESC LIMIT 1")" "25"
OLD="{\"v\":1,\"g\":\"loom\",\"i\":\"$ID\",\"p\":\"app\",\"e\":[{\"n\":\"puzzle_started\",\"t\":1000,\"d\":3}]}"
post /collect "$OLD" >/dev/null
is "a client time and day from long ago are dropped, the event kept" "$(sql "SELECT json_extract(events, '\$[0].t') IS NULL AND json_extract(events, '\$[0].d') IS NULL FROM va_batch ORDER BY id DESC LIMIT 1")" "1"

is "an unknown game is refused"                             "$(code /collect "{\"v\":1,\"g\":\"pong\",\"i\":\"$ID\",\"p\":\"app\",\"e\":[]}")" "400"
is "an install id that is not one is refused"               "$(code /collect '{"v":1,"g":"loom","i":"x","p":"app","e":[]}')" "400"
is "a platform that is not app or web is refused"           "$(code /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$ID\",\"p\":\"ios\",\"e\":[]}")" "400"
is "a batch of 51 events is refused"                        "$(code /collect "$(python3 -c 'import json; print(json.dumps({"v":1,"g":"loom","i":"'$ID'","p":"app","e":[{"n":"app_open"}]*51}))')")" "400"
is "a body over 64 KB is refused"                           "$(code /collect "$(python3 -c 'print("{\"pad\":\"" + "x"*70000 + "\"}")')")" "400"
is "a body that is not JSON is refused"                     "$(code /collect 'not json')" "400"
is "a batch from an old protocol is refused"                "$(code /collect "{\"v\":2,\"g\":\"loom\",\"i\":\"$ID\",\"p\":\"app\",\"e\":[]}")" "400"
is "the game's own HTML cannot be smuggled in as an event"  "$(post /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$ID\",\"p\":\"app\",\"e\":[{\"n\":\"<script>\"}]}")" '{"ok":true,"kept":0,"refused":1,"purchases":0}'

pj () { python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$1"; }
OTHER=22222222-3333-4444-5555-666666666666
is "AshenRise's events are accepted under sombra"          "$(post /collect "{\"v\":1,\"g\":\"sombra\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"level_end\",\"x\":{\"level_name\":\"1-5\",\"success\":true}},{\"n\":\"puzzle_solved\"}]}")" '{"ok":true,"kept":1,"refused":1,"purchases":0}'
is "Pocket Foundry's events are accepted"                   "$(post /collect "{\"v\":1,\"g\":\"pocketfoundry\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"order_run\"},{\"n\":\"level_end\"}]}")" '{"ok":true,"kept":2,"refused":0,"purchases":0}'
is "Paper Squadron's events are accepted, its ads under VA's names" "$(post /collect "{\"v\":1,\"g\":\"papersquadron\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"level_end\",\"x\":{\"build\":\"debug\",\"level_name\":\"classroom\",\"success\":true}},{\"n\":\"health_pack\",\"x\":{\"build\":\"debug\"}},{\"n\":\"rewarded_ad_completed\"},{\"n\":\"ad_rewarded\"}]}")" '{"ok":true,"kept":3,"refused":1,"purchases":0}'
is "Matsuri Lights' events are accepted, an unknown one refused" "$(post /collect "{\"v\":1,\"g\":\"matsurilights\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"level_end\",\"x\":{\"kind\":\"course\",\"success\":1,\"left\":0}},{\"n\":\"first_session_step\",\"x\":{\"step\":\"courtyard_3\"}},{\"n\":\"puzzle_solved\"}]}")" '{"ok":true,"kept":2,"refused":1,"purchases":0}'
is "Matsuri Lights' reminders, rating card and feedback events are accepted" "$(post /collect "{\"v\":1,\"g\":\"matsurilights\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"notify_asked\",\"x\":{\"where\":\"second_day\"}},{\"n\":\"notify_answer\",\"x\":{\"answer\":\"on\"}},{\"n\":\"notif_open\",\"x\":{\"kind\":\"daily\"}},{\"n\":\"reminder_planned\",\"x\":{\"kinds\":\"daily,back\",\"n\":2}},{\"n\":\"review_asked\",\"x\":{\"moment\":\"perfect10\"}},{\"n\":\"rate_opened\"},{\"n\":\"feedback_opened\"}]}")" '{"ok":true,"kept":7,"refused":0,"purchases":0}'
is "Reef & Seek's reminders and first-day steps are accepted"   "$(post /collect "{\"v\":1,\"g\":\"reefseek\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"first_session_step\",\"x\":{\"step\":\"reef_3\"}},{\"n\":\"notify_asked\",\"x\":{\"where\":\"grew\"}},{\"n\":\"notify_answer\",\"x\":{\"state\":\"on\"}},{\"n\":\"reminder_planned\",\"x\":{\"kinds\":\"hungry,back3\",\"n\":2}},{\"n\":\"notif_open\",\"x\":{\"id\":\"hungry\"}}]}")" '{"ok":true,"kept":5,"refused":0,"purchases":0}'
is "Reef & Seek's events are accepted, an unknown one refused" "$(post /collect "{\"v\":1,\"g\":\"reefseek\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"level_end\",\"x\":{\"result\":\"won\",\"success\":1}},{\"n\":\"aquarium_open\"},{\"n\":\"no_such_event\"}]}")" '{"ok":true,"kept":2,"refused":1,"purchases":0}'
is "Lost Socks' events are accepted, an unknown one refused" "$(post /collect "{\"v\":1,\"g\":\"lostsocks\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"level_end\",\"x\":{\"level_name\":\"1-5\",\"result\":\"win\",\"success\":1,\"left\":0}},{\"n\":\"first_session_step\",\"x\":{\"step\":\"level_1_5\"}},{\"n\":\"rewarded_ad_completed\",\"x\":{\"placement\":\"double\"}},{\"n\":\"notify_answer\",\"x\":{\"state\":\"yes\"}},{\"n\":\"ad_watched\"}]}")" '{"ok":true,"kept":4,"refused":1,"purchases":0}'
is "Big Stomp's reminders and first-day steps are accepted"   "$(post /collect "{\"v\":1,\"g\":\"bigstomp\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"first_session_step\",\"x\":{\"step\":\"district_3\"}},{\"n\":\"notify_asked\",\"x\":{\"where\":\"second_day\"}},{\"n\":\"notify_answer\",\"x\":{\"answer\":\"on\",\"where\":\"second_day\"}},{\"n\":\"reminder_planned\",\"x\":{\"kinds\":\"full,challenges\",\"n\":2}},{\"n\":\"notif_open\",\"x\":{\"kind\":\"full\"}}]}")" '{"ok":true,"kept":5,"refused":0,"purchases":0}'
is "Big Stomp's events are accepted, an unknown one refused" "$(post /collect "{\"v\":1,\"g\":\"bigstomp\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"level_end\",\"x\":{\"level\":3,\"kind\":\"story\",\"result\":\"won\",\"success\":1,\"left\":0}},{\"n\":\"boss_result\",\"x\":{\"district\":3,\"won\":1}},{\"n\":\"daily_done\",\"x\":{\"streak\":1}},{\"n\":\"interstitial_shown\"}]}")" '{"ok":true,"kept":3,"refused":1,"purchases":0}'
is "Big Stomp's user properties are kept, an unknown one dropped" "$(post /collect "{\"v\":1,\"g\":\"bigstomp\",\"i\":\"bsprops-0123456789ab\",\"p\":\"app\",\"e\":[{\"n\":\"app_open\",\"u\":{\"max_district\":4,\"gems\":120,\"species\":\"grumbo\",\"best\":9}}]}" >/dev/null; sql "SELECT json_extract(e.value, '\$.u') FROM va_batch b, json_each(b.events) e WHERE b.install = 'bsprops-0123456789ab'")" '{"max_district":4,"gems":120,"species":"grumbo"}'
is "Paper Squadron's install source is accepted"             "$(post /collect '{"v":1,"g":"papersquadron","i":"psqsrc-0123456789ab","p":"app","vc":50,"src":{"source":"google-ads","medium":"cpc","campaign":""},"e":[{"n":"install_source","x":{"build":"release","utm_source":"google-ads","utm_medium":"cpc","ref_keys":"gbraid,gclid"}}]}')" '{"ok":true,"kept":1,"refused":0,"purchases":0}'
is "and kept on the install, an advert's as google-ads / cpc" "$(sql "SELECT src_source, src_medium FROM va_install WHERE install = 'psqsrc-0123456789ab'")" "google-ads|cpc"
# CoreWard (registered 11 December 2026): Unity, like Paper Squadron; its tiers arrive as level_end and its
# tutorial cards as first_session_step, and ad_impression stays refused (ad_paid carries the impression).
is "CoreWard's events are accepted, its tiers and adverts under VA's names" "$(post /collect "{\"v\":1,\"g\":\"coreward\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"level_end\",\"x\":{\"build\":\"debug\",\"level_name\":\"tier_3\",\"success\":true,\"left\":false}},{\"n\":\"first_session_step\",\"x\":{\"step\":\"card_3\"}},{\"n\":\"rewarded_ad_completed\",\"x\":{\"placement\":\"DoubleRunRewards\"}},{\"n\":\"interstitial_shown\",\"x\":{\"placement\":\"SessionBreak\"}},{\"n\":\"run_end\",\"x\":{\"mode\":\"deep_dive\",\"engagement_time_msec\":61000}},{\"n\":\"ad_impression\"}]}")" '{"ok":true,"kept":5,"refused":1,"purchases":0}'
is "CoreWard's install source from a Google Ads click is accepted" "$(post /collect '{"v":1,"g":"coreward","i":"cwsrc-0123456789ab","p":"app","vc":36,"src":{"source":"google-ads","medium":"cpc","campaign":"CW-TEST"},"e":[{"n":"install_source","x":{"build":"release","utm_source":"google-ads","utm_medium":"cpc","utm_campaign":"CW-TEST","ref_keys":"gclid,utm_campaign"}}]}')" '{"ok":true,"kept":1,"refused":0,"purchases":0}'
is "and kept on the install as google-ads / cpc"              "$(sql "SELECT src_source, src_medium, src_campaign FROM va_install WHERE install = 'cwsrc-0123456789ab'")" "google-ads|cpc|CW-TEST"
is "CoreWard's user properties are kept, an unknown one dropped" "$(post /collect "{\"v\":1,\"g\":\"coreward\",\"i\":\"cwprops-0123456789ab\",\"p\":\"app\",\"e\":[{\"n\":\"app_open\",\"u\":{\"highest_tier\":\"7\",\"streak\":\"3\",\"payer\":\"0\",\"best_wave\":\"9\"}}]}" >/dev/null; sql "SELECT json_extract(e.value, '\$.u') FROM va_batch b, json_each(b.events) e WHERE b.install = 'cwprops-0123456789ab'")" '{"highest_tier":"7","streak":"3","payer":"0"}'
is "ad_impression, which GA4 reserves, is not a Loom event"  "$(post /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"ad_impression\"},{\"n\":\"ad_paid\"}]}")" '{"ok":true,"kept":1,"refused":1,"purchases":0}'
is "a purchase not signed with AshenRise's key is never verified" "$(post /collect "{\"v\":1,\"g\":\"sombra\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[],\"pur\":[{\"data\":$(pj '{"orderId":"GPA.0000-1111-2222-33333","packageName":"com.voltixstudios.ashenrise","productId":"sombra_gems_100","purchaseToken":"t9"}'),\"sig\":\"AAAA\",\"price_micros\":990000,\"currency\":\"EUR\"}]}" >/dev/null; sql "SELECT verified FROM va_purchase WHERE id = 'GPA.0000-1111-2222-33333'")" "0"

echo "Purchases"
signed () {  # signed <json> -> the base64 signature, as Play makes it
  printf '%s' "$1" | openssl dgst -sha1 -sign lic.pem | base64 -w0
}
P1='{"orderId":"GPA.1111-2222-3333-44444","packageName":"com.voltixstudios.loom","productId":"loom_full","purchaseTime":'$NOW',"purchaseToken":"tok1"}'
P2='{"orderId":"GPA.5555-6666-7777-88888","packageName":"com.voltixstudios.loom","productId":"loom_full","purchaseTime":'$NOW',"purchaseToken":"tok2"}'
P3='{"orderId":"GPA.9999-0000-1111-22222","packageName":"com.someone.else","productId":"loom_full","purchaseTime":'$NOW',"purchaseToken":"tok3"}'
BUY="{\"v\":1,\"g\":\"loom\",\"i\":\"$ID\",\"p\":\"app\",\"e\":[{\"n\":\"purchase_completed\"}],\"pur\":[
  {\"data\":$(pj "$P1"),\"sig\":\"$(signed "$P1")\",\"price_micros\":2990000,\"currency\":\"EUR\"},
  {\"data\":$(pj "$P2"),\"sig\":\"$(signed "$P1")\",\"price_micros\":2990000,\"currency\":\"EUR\"},
  {\"data\":$(pj "$P3"),\"sig\":\"$(signed "$P3")\",\"price_micros\":2990000,\"currency\":\"EUR\"}]}"
is "three purchases are recorded"                           "$(post /collect "$BUY")" '{"ok":true,"kept":1,"refused":0,"purchases":3}'
is "the one Google signed is verified, with its price"      "$(sql "SELECT verified, sku, price_micros, currency FROM va_purchase WHERE id = 'GPA.1111-2222-3333-44444'")" "1|loom_full|2990000|EUR"
is "one whose signature is not its own is not"              "$(sql "SELECT verified FROM va_purchase WHERE id = 'GPA.5555-6666-7777-88888'")" "0"
is "one signed for another app is not"                      "$(sql "SELECT verified FROM va_purchase WHERE id = 'GPA.9999-0000-1111-22222'")" "0"
is "the purchase token is never stored"                     "$(sql "SELECT COUNT(*) FROM va_purchase WHERE id LIKE '%tok%' OR sku LIKE '%tok%'")" "0"
post /collect "$BUY" >/dev/null
is "the same order sent twice is one row"                   "$(sql "SELECT COUNT(*) FROM va_purchase WHERE game = 'loom'")" "3"
P4='{"orderId":"GPA.3333-4444-5555-66666","packageName":"com.voltixstudios.papersquadron","productId":"paper_pack","purchaseTime":'$NOW',"purchaseToken":"tok4"}'
post /collect "{\"v\":1,\"g\":\"papersquadron\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"purchase_completed\"}],\"pur\":[{\"data\":$(pj "$P4"),\"sig\":\"$(signed "$P4")\",\"price_micros\":1990000,\"currency\":\"EUR\"}]}" >/dev/null
is "a Paper Squadron purchase Google signed is verified"    "$(sql "SELECT verified, sku FROM va_purchase WHERE id = 'GPA.3333-4444-5555-66666'")" "1|paper_pack"
P5='{"orderId":"GPA.7777-8888-9999-00000","packageName":"com.voltixstudios.coreward","productId":"cores_small","purchaseTime":'$NOW',"purchaseToken":"tok5"}'
post /collect "{\"v\":1,\"g\":\"coreward\",\"i\":\"$OTHER\",\"p\":\"app\",\"e\":[{\"n\":\"purchase\"}],\"pur\":[{\"data\":$(pj "$P5"),\"sig\":\"$(signed "$P5")\",\"price_micros\":990000,\"currency\":\"EUR\"}]}" >/dev/null
is "a CoreWard purchase Google signed is verified"          "$(sql "SELECT verified, sku FROM va_purchase WHERE id = 'GPA.7777-8888-9999-00000'")" "1|cores_small"
# Every game in Play Console has its key (Matsuri Lights' added 24 November 2026); a new title without one makes this fail.
# Big Stomp (registered 25 November 2026) is not in Play Console yet and has no key: it is the one exception
# named here, and the expected answer goes back to "all" when its PLAY_LICENCE_KEY is added to games.js.
is "every game in Play Console has its licence key"          "$(cd "$SITE" && node -e 'import("./functions/_va/games.js").then(m => console.log(Object.entries(m.GAMES).filter(([k, g]) => !/^MIIB[A-Za-z0-9+\/=]{300,}$/.test(g.licence || "")).map(([k]) => k).join(",") || "all"))')" "bigstomp"

echo "The daily cap"
CAPID=99999999-8888-7777-6666-555555555555
FIFTY=$(python3 -c 'import json; print(json.dumps({"v":1,"g":"loom","i":"'$CAPID'","p":"app","e":[{"n":"weave_submitted"}]*50}))')
last=""
for _ in $(seq 1 60); do last=$(code /collect "$FIFTY"); done
is "3000 events in a day from one install are accepted"     "$last" "200"
is "the next batch that day is refused"                     "$(code /collect "$FIFTY")" "429"
is "and another install is not affected"                    "$(code /collect "${FIFTY//$CAPID/aaaaaaaa-8888-7777-6666-555555555555}")" "200"

echo "Deletion"
is "a deletion for an install id that is not one is refused" "$(code /collect/delete '{"g":"loom","i":"x"}')" "400"
del=$(post /collect/delete "{\"g\":\"loom\",\"i\":\"$ID\"}")
is "a player's deletion is accepted"                        "$(echo "$del" | grep -o '"ok":true')" '"ok":true'
is "and every row of theirs is gone"                        "$(sql "SELECT (SELECT COUNT(*) FROM va_batch WHERE install='$ID') + (SELECT COUNT(*) FROM va_install WHERE install='$ID') + (SELECT COUNT(*) FROM va_purchase WHERE install='$ID')")" "0"
is "another player's rows are untouched"                    "$(sql "SELECT COUNT(*) > 0 FROM va_batch WHERE install='$CAPID'")" "1"
is "what is kept is a count, not whose"                     "$(sql "SELECT n FROM va_deleted")" "1"

echo "The lock on /va/"
hdr () { curl -s -D - -o /dev/null "$@" | tr -d '\r' | tr 'A-Z' 'a-z'; }
is "the dashboard without a login sends to the login"       "$(hdr "$U/va/" | grep -o '^location: /va/login')" "location: /va/login"
is "the API without a login answers 401"                    "$(curl -s -o /dev/null -w '%{http_code}' "$U/va/api/ping")" "401"
is "and still carries no-framing"                           "$(hdr "$U/va/api/ping" | grep -o '^x-frame-options: deny')" "x-frame-options: deny"
is "the login page is served"                               "$(curl -s "$U/va/login" | grep -o 'name="code"' | head -1)" 'name="code"'
is "the login page cannot be framed or indexed"             "$(hdr "$U/va/login" | grep -cE '^(x-frame-options: deny|x-robots-tag: noindex|content-security-policy: .*frame-ancestors .none.)')" "3"
login () { curl -s -o /dev/null -D - -w '%{http_code}' -X POST "$U/va/login" --data-urlencode "password=$1" --data-urlencode "code=$2" | tr -d '\r'; }
is "a wrong password is refused"                            "$(login 'wrong password here' "$(node tools/va-secrets.mjs --code "$SEED")" | tail -1)" "401"
is "the right password with a wrong code is refused"        "$(login "$PASSWORD" 000000 | tail -1)" "401"
CODE=$(node tools/va-secrets.mjs --code "$SEED")
ok=$(login "$PASSWORD" "$CODE")
is "the right password and code sign in"                    "$(echo "$ok" | tail -1)" "303"
COOKIE=$(echo "$ok" | grep -i '^set-cookie:' | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]+).*/\1/')
is "with a cookie that is HttpOnly, Secure and SameSite=Strict" "$(echo "$ok" | grep -i '^set-cookie:' | grep -c 'HttpOnly' )$(echo "$ok" | grep -i '^set-cookie:' | grep -c 'Secure')$(echo "$ok" | grep -i '^set-cookie:' | grep -c 'SameSite=Strict')" "111"
is "the API answers with it"                                "$(curl -s -H "Cookie: $COOKIE" "$U/va/api/ping" | grep -o '"ok":true')" '"ok":true'
is "and the dashboard is served"                            "$(curl -s -H "Cookie: $COOKIE" "$U/va/" | grep -o 'src="/va/app.js"')" 'src="/va/app.js"'
is "its script too, but only with the login"                "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $COOKIE" "$U/va/app.js")$(curl -s -o /dev/null -w '%{http_code}' "$U/va/app.js")" "200302"
for page in today overview acquisition retention engagement progress money health; do
  is "the $page page's data answers"                        "$(curl -s -H "Cookie: $COOKIE" "$U/va/api/$page?game=loom&range=30&build=all" | grep -o '"today":[0-9]*' | head -1 | cut -d: -f1)" '"today"'
done
T0=$(( ($(date -u +%s) - $(date -u -d 2026-01-01 +%s)) / 86400 ))
is "a custom range is honoured"                             "$(curl -s -H "Cookie: $COOKIE" "$U/va/api/overview?game=loom&from=$((T0-10))&to=$((T0-3))" | grep -o '"custom":true,"today":[0-9]*,"from":[0-9]*')" "\"custom\":true,\"today\":$((T0-3)),\"from\":$((T0-10))"
is "a custom range ending in the future falls back"         "$(curl -s -H "Cookie: $COOKIE" "$U/va/api/overview?game=loom&from=$((T0-3))&to=$((T0+5))" | grep -o '"custom":false')" '"custom":false'
# Two games under one install id, so that only the game key can keep them apart (seeded before
# the one Refresh now below, which builds the summaries the pages read).
TD=$(( ($(date -u +%s) - $(date -u -d 2026-01-01 +%s)) / 86400 ))
SAME=12121212-3434-5656-7878-909090909090
post /collect "{\"v\":1,\"g\":\"pocketfoundry\",\"i\":\"$SAME\",\"p\":\"web\",\"e\":[{\"n\":\"app_open\",\"t\":$NOW,\"s\":\"1\",\"d\":$TD,\"x\":{\"build\":\"lab\",\"cause\":\"notification\"}},{\"n\":\"notify_answer\",\"t\":$NOW,\"s\":\"1\",\"d\":$TD,\"x\":{\"build\":\"lab\",\"state\":\"on\"}}]}" >/dev/null
post /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$SAME\",\"p\":\"app\",\"vc\":45,\"e\":[{\"n\":\"app_open\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"cause\":\"launcher\"}}]}" >/dev/null
# Loom's ladder (its GDD 19.2): rungs 1 and 2 solved, rung 3 lost, the climb ended at level 2.
rung () { echo "{\"n\":\"day_result\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"day_number\":$TD,\"loom\":\"r$1\",\"level\":$1,\"result\":\"$2\",\"tries\":$3}}"; }
LAD="{\"v\":1,\"g\":\"loom\",\"i\":\"$SAME\",\"p\":\"app\",\"vc\":45,\"e\":[$(rung 1 solved 1),$(rung 2 solved 2),$(rung 3 failed 4),
 {\"n\":\"climb_ended\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"day_number\":$TD,\"level_reached\":2,\"ended_on\":3},\"u\":{\"best_level\":2,\"live_weave\":0}},
 {\"n\":\"rung_started\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"level\":3}},
 {\"n\":\"shop_opened\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"payer\":0}},
 {\"n\":\"panel_closed\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"panel\":\"shopPanel\",\"how\":\"outside\"}}]}"
is "Loom's ladder events are kept, not refused"             "$(post /collect "$LAD")" '{"ok":true,"kept":7,"refused":0,"purchases":0}'
# Paper Squadron: a world won, its boss, stars in, a health pack, one trip to the store.
PSQ=34343434-5656-7878-9090-121212121212
post /collect "{\"v\":1,\"g\":\"papersquadron\",\"i\":\"$PSQ\",\"p\":\"app\",\"vc\":50,\"e\":[
  {\"n\":\"app_open\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"cause\":\"launcher\"}},
  {\"n\":\"boss_defeated\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"world_index\":1}},
  {\"n\":\"earn_virtual_currency\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"virtual_currency_name\":\"stars\",\"value\":3}},
  {\"n\":\"health_pack\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"healed\":30}},
  {\"n\":\"shop_short\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"what\":\"buy\"}},
  {\"n\":\"level_end\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"level_name\":\"classroom\",\"world_index\":1,\"success\":true,\"left\":false,\"engagement_time_msec\":240000}}]}" >/dev/null
# AshenRise: level 1-2 won by the Warden, a death to a goblin, a boss beaten, gold in, a rare find,
# an offer card shown and a purchase started and declined.
ASH=56565656-7878-9090-1212-343434343434
ae () { echo "{\"n\":\"$1\",\"t\":$NOW,\"s\":\"h1\",\"d\":$TD,\"x\":{\"build\":\"release\"$2},\"u\":{\"furthest_level\":12,\"main_hero\":\"warden\",\"streak\":2}}"; }
is "AshenRise's play is kept, its streak among the properties" "$(post /collect "{\"v\":1,\"g\":\"sombra\",\"i\":\"$ASH\",\"p\":\"app\",\"vc\":50,\"e\":[
  $(ae app_open ',"cause":"launcher"'),
  $(ae level_start ',"level_name":"1-2","world":1,"hero":"warden","auto":0'),
  $(ae player_died ',"level_name":"1-2","killer":"goblin"'),
  $(ae boss_fight ',"level_name":"1-2","boss":"ogre","success":1'),
  $(ae level_end ',"level_name":"1-2","world":1,"hero":"warden","success":1,"left":0'),
  $(ae earn_virtual_currency ',"virtual_currency_name":"gold","value":120,"source":"level"'),
  $(ae item_found ',"item_id":"sword_2","rarity":1,"source":"level"'),
  $(ae offer_shown ',"offer":"gems_100"'),
  $(ae purchase_started ',"item_id":"sombra_gems_100"'),
  $(ae purchase_failed ',"item_id":"sombra_gems_100","state":"declined"')]}")" '{"ok":true,"kept":10,"refused":0,"purchases":0}'
# Loom sends a completed purchase twice, as purchase_completed with its placement and as GA4's `purchase`.
post /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$SAME\",\"p\":\"app\",\"vc\":45,\"e\":[
  {\"n\":\"purchase_completed\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"placement\":\"hint\",\"item_id\":\"loom_hints_10\"}},
  {\"n\":\"purchase\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"item_id\":\"loom_hints_10\",\"value\":0.99}}]}" >/dev/null
# Loom 2.0 (versionCode 48): the journey. Level 1 solved, level 2 a life lost, level 3 left after a
# wrong order, a move cut with coins, the daily puzzle solved; and a 1.x build's rung_solved, which
# must not count as a win (1.x sent it beside its day_result).
J2=67676767-8989-0101-2323-454545454545
je () { echo "{\"n\":\"$1\",\"t\":$NOW,\"s\":\"j1\",\"d\":$TD,\"x\":{\"build\":\"release\"$2},\"u\":{\"best_level\":1,\"payer\":0,\"app_version\":\"2.0.0\"}}"; }
is "Loom 2.0's journey is kept, not refused"                 "$(post /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$J2\",\"p\":\"app\",\"vc\":49,\"e\":[
  $(je app_open ',"cause":"launcher"'),
  $(je rung_started ',"level":1,"tier":"own","chapter":1'), $(je rung_solved ',"level":1,"attempts":2,"stars":3,"seconds":40,"hints":0,"tier":"own","first":1'),
  $(je rung_started ',"level":2,"tier":"own","chapter":1'), $(je hint_taken ',"level":2,"source":"coins","kind":"cut","attempt_number":1'),
  $(je rung_failed ',"level":2,"attempts":6,"tier":"own"'),
  $(je rung_started ',"level":3,"tier":"hard","chapter":1'), $(je rung_failed ',"level":3,"attempts":1,"tier":"hard","left":1'),
  $(je puzzle_started ',"day_number":'$TD), $(je puzzle_solved ',"day_number":'$TD',"attempt_count":2,"seconds":30,"streak":1')]}")" '{"ok":true,"kept":10,"refused":0,"purchases":0}'
J1=78787878-9090-1212-3434-565656565656
post /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$J1\",\"p\":\"app\",\"vc\":47,\"e\":[$(je rung_solved ',"level":1,"attempts":1')]}" >/dev/null
# Pocket Foundry names a completed purchase `purchase`; Paper Squadron's older builds send a failure
# without a state, and a cancellation as iap_cancelled.
PFI=89898989-0101-2323-4545-676767676767
post /collect "{\"v\":1,\"g\":\"pocketfoundry\",\"i\":\"$PFI\",\"p\":\"app\",\"vc\":50,\"e\":[
  {\"n\":\"offer_shown\",\"t\":$NOW,\"s\":\"f1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"offer\":\"starter\"}},
  {\"n\":\"purchase_started\",\"t\":$NOW,\"s\":\"f1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"item_id\":\"pf_starter\",\"sku\":\"pf_starter\"}},
  {\"n\":\"purchase\",\"t\":$NOW,\"s\":\"f1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"item_id\":\"pf_starter\",\"value\":2.99}}]}" >/dev/null
post /collect "{\"v\":1,\"g\":\"papersquadron\",\"i\":\"$PSQ\",\"p\":\"app\",\"vc\":50,\"e\":[
  {\"n\":\"purchase_failed\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"item_id\":\"paper_pack\",\"reason\":\"PaymentDeclined\"}},
  {\"n\":\"iap_cancelled\",\"t\":$NOW,\"s\":\"a1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"item_id\":\"paper_pack\"}}]}" >/dev/null
# Matsuri Lights: a new player lights courtyards 1 and 2 of the first festival, leaves the 3rd, and plays the daily
MLI=56565656-5656-4565-8565-565656565656
post /collect "{\"v\":1,\"g\":\"matsurilights\",\"i\":\"$MLI\",\"p\":\"app\",\"vc\":16,\"e\":[
  {\"n\":\"lesson_start\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\"}},
  {\"n\":\"level_start\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"kind\":\"course\",\"festival\":1,\"level\":1}},
  {\"n\":\"level_end\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"kind\":\"course\",\"festival\":1,\"level\":1,\"success\":1,\"left\":0,\"time_s\":30,\"hints\":1}},
  {\"n\":\"level_end\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"kind\":\"course\",\"festival\":1,\"level\":1,\"success\":1,\"left\":0,\"time_s\":50,\"hints\":0}},
  {\"n\":\"level_end\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"kind\":\"course\",\"festival\":1,\"level\":2,\"success\":1,\"left\":0,\"time_s\":40,\"hints\":0}},
  {\"n\":\"level_end\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"kind\":\"course\",\"festival\":1,\"level\":3,\"success\":0,\"left\":1,\"time_s\":9,\"hints\":0}},
  {\"n\":\"level_end\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"kind\":\"daily\",\"festival\":0,\"level\":0,\"success\":1,\"left\":0,\"time_s\":60,\"hints\":0}},
  {\"n\":\"earn\",\"t\":$NOW,\"s\":\"m1\",\"d\":$TD,\"x\":{\"build\":\"release\",\"what\":\"coins\",\"n\":40,\"why\":\"daily\"},\"u\":{\"levels_lit\":2,\"coins\":70}}]}" >/dev/null
is "Refresh now without a login is refused"                 "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$U/va/api/refresh")" "401"
is "Refresh now from another site is refused"               "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Cookie: $COOKIE" -H 'Origin: https://evil.example' "$U/va/api/refresh")" "403"
is "Refresh now runs the summary"                           "$(curl -s -X POST -H "Cookie: $COOKIE" "$U/va/api/refresh" | grep -o '"ok":true')" '"ok":true'
is "and records it as done by hand"                         "$(sql "SELECT json_extract(v, '\$.source') FROM va_meta WHERE k = 'nightly_last'")" "manual"
is "the pages say when it ran"                              "$(curl -s -H "Cookie: $COOKIE" "$U/va/api/health?game=loom" | grep -o '"summary":{"at"')" '"summary":{"at"'
echo "Games kept apart"
api () { curl -s -H "Cookie: $COOKIE" "$U/va/api/$1"; }
is "one install id in two games is two players, one in each" "$(sql "SELECT group_concat(game || ':' || build, ',') FROM (SELECT game, build FROM va_daily_user WHERE install = '$SAME' ORDER BY game)")" "loom:release,pocketfoundry:lab"
is "the lab is a build of its own on the pages"              "$(api "overview?game=pocketfoundry&build=lab" | grep -o '"build":"lab"')" '"build":"lab"'
is "a game's lab players are not counted as its players"     "$(api "engagement?game=pocketfoundry&build=release" | grep -c 'notify_answer')" "0"
is "its reminder answers are its own"                         "$(api "engagement?game=pocketfoundry&build=lab" | grep -o '"name":"notify_answer","value":"on","events":1,"players":1')" '"name":"notify_answer","value":"on","events":1,"players":1'
is "and never another game's"                                 "$(api "engagement?game=loom&build=all" | grep -c 'notify_answer\|notification')" "0"
is "Pocket Foundry's progress page lists its player"        "$(api "progress?game=pocketfoundry&build=lab" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("pf"), [p["install"] for p in d["players"]])')" "True ['12121212']"
is "Loom's progress page shows the climb, rung by rung"   "$(api "progress?game=loom&build=release" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(sorted((r["lv"],r["result"]) for r in d["rungs"]), sorted((r["lv"],r["players"]) for r in d["reach"]), [(r["lv"],r["n"]) for r in d["reached"]])')" "[(1, 'solved'), (2, 'solved'), (3, 'failed')] [(1, 1), (2, 1), (3, 1)] [(2, 1)]"
is "and counts the climb's end and the shop"                "$(api "progress?game=loom&build=release" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(sorted((r["name"],r["events"]) for r in d["climb"]))')" "[('climb_ended', 1), ('panel_closed', 1), ('shop_opened', 1)]"
pj2 () { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
is "Loom 2.0's levels are the day's wins, losses and levels left" "$(sql "SELECT wins, losses, left_ FROM va_daily_user WHERE game = 'loom' AND install = '$J2'")" "2|1|1"
is "and 1.x's rung_solved is not counted twice"             "$(sql "SELECT wins FROM va_daily_user WHERE game = 'loom' AND install = '$J1'")" "0"
is "Loom's progress page shows the journey, level by level" "$(api "progress?game=loom&build=release" | pj2 'j=d["journey"]; print([(r["lv"], r["tier"], r["players"], r["solvers"], r["failed"], r["left_"], r["hints"]) for r in j["levels"]], [(r["best"], r["n"]) for r in j["best"]])')" "[(1, 'own', 1, 1, 0, 0, 0), (2, 'own', 1, 0, 1, 0, 1), (3, 'hard', 1, 0, 0, 1, 0)] [(1, 1)]"
is "with its boosters, daily puzzle and player"             "$(api "progress?game=loom&build=release" | pj2 'j=d["journey"]; print([(r["name"], r["kind"], r["source"]) for r in j["boosters"]], sorted(r["name"] for r in j["places"]), [(p["install"], p["u"]["best_level"]) for p in j["players"]])')" "[('hint_taken', 'cut', 'coins')] ['puzzle_solved', 'puzzle_started'] [('67676767', 1)]"
is "and its new player's first day"                         "$(api "progress?game=loom&build=release" | pj2 'print([(r["best"], r["n"]) for r in d["journey"]["firstDay"]])')" "[(1, 1)]"
is "Matsuri Lights' progress page shows each courtyard"     "$(api "progress?game=matsurilights&build=release" | pj2 'print(d.get("pz"), [(r["f"], r["lv"], r["players"], r["won"], r["left_"], r["hints"], r["seconds"]) for r in d["levels"]])')" "matsurilights [(1, 1, 1, 1, 0, 1, 30), (1, 2, 1, 1, 0, 0, 40), (1, 3, 1, 0, 1, 0, None)]"
is "and its new player's first day, by version, each courtyard once" "$(api "progress?game=matsurilights&build=release" | pj2 'print([(r["vc"], r["best"], r["n"]) for r in d["firstDay"]], [(r["best"], r["n"]) for r in d["best"]])')" "[(16, 2, 1)] [(2, 1)]"
is "and the daily apart, the coins and the player"          "$(api "progress?game=matsurilights&build=release" | pj2 'print([(r["kind"], r["won"]) for r in d["kinds"] if r["kind"] == "daily"], [(r["dir"], r["what"], r["total"]) for r in d["ledger"]], [(p["install"], p["u"]["levels_lit"]) for p in d["players"]])')" "[('daily', 1)] [('earn', 'daily', 40)] [('56565656', 2)]"
is "Reef & Seek has the same page, empty here"              "$(api "progress?game=reefseek&build=release" | pj2 'print(d.get("pz"), d["levels"], d["players"])')" "reefseek [] []"
is "Paper Squadron's progress page has its world, boss and pack" "$(api "progress?game=papersquadron&build=release" | python3 -c 'import json,sys; d=json.load(sys.stdin); w=d["worlds"][0]; print(d.get("ps"), w["world"], w["won"], w["bosses"], d["packs"]["n"], d["short"]["n"])')" "True classroom 1 1 1 1"
is "its level_end counts as the day's win, with its time in game" "$(sql "SELECT wins, seconds FROM va_daily_user WHERE game = 'papersquadron' AND install = '$PSQ'")" "1|240"
is "and Loom's own progress page never lists it"              "$(api "progress?game=loom&build=all" | grep -c '"pf":true')" "0"
pj2 () { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
is "AshenRise's progress page has its level, hero, killer and boss" "$(api "progress?game=sombra&build=release" | pj2 'l=[x for x in d["levels"] if x["level"] == "1-2"][0]; print(d.get("ash"), l["players"], l["cleared"], l["won"], d["killers"][0]["killer"], d["bosses"][0]["won"])')" "True 1 1 1 goblin 1"
is "and its ledger, its find and its player"                 "$(api "progress?game=sombra&build=release" | pj2 'p=d["players"][0]; print(d["ledger"][0]["currency"], d["ledger"][0]["total"], d["found"][0]["rarity"], p["u"]["furthest_level"], p["u"]["streak"])')" "gold 120 1 12 2"
is "AshenRise's offer funnel splits by offer and by product" "$(api "money?game=sombra&build=release" | pj2 'print(sorted((r["name"], r["value"], r["events"]) for r in d["offers"]))')" "[('offer_shown', 'gems_100', 1), ('purchase_started', 'sombra_gems_100', 1)]"
is "and its failed purchase by state"                        "$(api "money?game=sombra&build=release" | pj2 'print([(r["value"], r["events"]) for r in d["failed"]])')" "[('declined', 1)]"
is "Pocket Foundry's purchase counts as completed"           "$(api "money?game=pocketfoundry&build=release" | pj2 'print(sorted((r["name"], r["value"]) for r in d["offers"]))')" "[('offer_shown', 'starter'), ('purchase_completed', 'pf_starter'), ('purchase_started', 'pf_starter')]"
is "Loom's funnel keeps its placements, purchase not counted twice" "$(api "money?game=loom&build=release" | pj2 'print(sorted((r["name"], r["value"], r["events"]) for r in d["offers"]))')" "[('purchase_completed', 'hint', 1)]"
is "Paper Squadron's failures without a state, and its cancellations" "$(api "money?game=papersquadron&build=release" | pj2 'print(sorted((r["value"], r["events"]) for r in d["failed"]))')" "[('cancelled', 1), ('not given', 1)]"
is "Engagement lists every event the game sent"              "$(api "engagement?game=papersquadron&build=release" | pj2 'print(sorted(r["name"] for r in d["totals"] if r["name"] in ("health_pack", "shop_short")))')" "['health_pack', 'shop_short']"
is "a first-day win is a first result outside Loom"          "$(api "acquisition?game=sombra&build=release" | pj2 'print(sum(r["first"] for r in d["campaigns"]) >= 1, sum(r["first"] for r in d["campaigns"]) <= sum(r["n"] for r in d["campaigns"]))')" "True True"
is "Health counts only the chosen game's batches"             "$(api "health?game=pocketfoundry&build=all" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(sum(r["batches"] for r in d["intake"]))')" "$(sql "SELECT COUNT(*) FROM va_batch WHERE game = 'pocketfoundry'")"
is "a second refresh within ten minutes is refused"         "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Cookie: $COOKIE" "$U/va/api/refresh")" "429"
is "an unknown page is refused"                             "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $COOKIE" "$U/va/api/nothing")" "404"
is "a game, range or build not on the lists falls back"     "$(curl -s -H "Cookie: $COOKIE" "$U/va/api/overview?game=x%27;DROP&range=999&build=evil" | grep -o '"game":"loom","range":30,"build":"release"')" '"game":"loom","range":30,"build":"release"'
is "the same code cannot sign in twice"                     "$(login "$PASSWORD" "$CODE" | tail -1)" "401"
FORGED="${COOKIE%?}A"; [ "$FORGED" = "$COOKIE" ] && FORGED="${COOKIE%?}B"
is "a cookie with a changed signature is refused"           "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $FORGED" "$U/va/api/ping")" "401"
EXPIRED=$(node -e '
  const c=require("node:crypto"); const exp=Date.now()-1000; const n="AAAAAAAAAAAAAAAA";
  const s=c.createHmac("sha256",process.argv[1]).update("va1."+exp+"."+n).digest("base64url");
  console.log("__Host-va="+exp+"."+n+"."+s)' "$CKEY")
is "a correctly signed cookie that has expired is refused"  "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $EXPIRED" "$U/va/api/ping")" "401"
FAR=$(node -e '
  const c=require("node:crypto"); const exp=Date.now()+30*86400000; const n="AAAAAAAAAAAAAAAA";
  const s=c.createHmac("sha256",process.argv[1]).update("va1."+exp+"."+n).digest("base64url");
  console.log("__Host-va="+exp+"."+n+"."+s)' "$CKEY")
is "one claiming to last a month is refused"                "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $FAR" "$U/va/api/ping")" "401"
login "$PASSWORD" 111111 >/dev/null
login "$PASSWORD" 222222 >/dev/null
is "after five failures the login is locked"                "$(login "$PASSWORD" "$(node tools/va-secrets.mjs --code "$SEED")" | tail -1)" "429"
is "every attempt was recorded, never the address"          "$(sql "SELECT COUNT(*), SUM(who LIKE '%127%') FROM va_login")" "6|0"
out=$(curl -s -D - -o /dev/null -X POST -H "Cookie: $COOKIE" "$U/va/logout" | tr -d '\r')
is "signing out clears the cookie"                          "$(echo "$out" | grep -io 'max-age=0')" "Max-Age=0"

echo "Fingerprint sign-in from the VA app"
sqlw () { python3 -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()' "$DB" "$1"; }
sqlw "DELETE FROM va_login"          # the lockout above shares this table; start clean
# Cookies made with the run's own key: one issued now, one issued eleven minutes ago.
mkcookie () { node -e '
  const c=require("node:crypto"); const exp=Date.now()+12*3600000-Number(process.argv[2]); const n="BBBBBBBBBBBBBBBB";
  const s=c.createHmac("sha256",process.argv[1]).update("va1."+exp+"."+n).digest("base64url");
  console.log("__Host-va="+exp+"."+n+"."+s)' "$CKEY" "$1"; }
FRESH=$(mkcookie 0); STALE=$(mkcookie 660000)
# The phone's key, as Android's keystore would make it: EC P-256, public half as SPKI.
node -e '
  const c=require("node:crypto"), fs=require("node:fs");
  for (const f of ["phone", "thief"]) { const k=c.generateKeyPairSync("ec",{namedCurve:"prime256v1"});
    fs.writeFileSync(f+".pem", k.privateKey.export({type:"pkcs8",format:"pem"}));
    fs.writeFileSync(f+".pub", k.publicKey.export({type:"spki",format:"der"}).toString("base64")); }'
PUB=$(cat phone.pub)
sign () { node -e 'const c=require("node:crypto"),fs=require("node:fs");
  console.log(c.sign("sha256",Buffer.from(process.argv[2]),fs.readFileSync(process.argv[1]+".pem")).toString("base64"))' "$1" "$2"; }
jpost () { curl -s -X POST "$U$1" -H 'Content-Type: application/json' ${3:+-H "Cookie: $3"} --data-binary "$2"; }
jcode () { curl -s -o /dev/null -w '%{http_code}' -X POST "$U$1" -H 'Content-Type: application/json' ${3:+-H "Cookie: $3"} --data-binary "$2"; }
challenge () { jpost /va/device/challenge '{}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["challenge"])'; }
dlogin () { printf '{"id":"%s","challenge":"%s","sig":"%s"}' "$1" "$2" "$3"; }

C1=$(challenge)
is "a challenge needs no session"                           "$(echo "$C1" | tr -cd '.' | wc -c)" "2"
is "a phone cannot be added without a session"              "$(jcode /va/device/enrol "{\"pubkey\":\"$PUB\"}")" "401"
is "nor with a session older than ten minutes"              "$(jcode /va/device/enrol "{\"pubkey\":\"$PUB\"}" "$STALE")" "403"
is "a key that is not an EC P-256 key is refused"           "$(jcode /va/device/enrol '{"pubkey":"AAAA"}' "$FRESH")" "400"
DEV=$(jpost /va/device/enrol "{\"pubkey\":\"$PUB\",\"name\":\"samsung SM-G998B\"}" "$FRESH" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("id",""))')
is "a fresh session adds the phone and gets its id"          "$([ ${#DEV} -ge 16 ] && echo yes)" "yes"
OLDC=$(challenge); C2=$(challenge)
hdr=$(curl -s -D - -o body.json -X POST "$U/va/device/login" -H 'Content-Type: application/json' --data-binary "$(dlogin "$DEV" "$C2" "$(sign phone "$C2")")" | tr -d '\r')
is "the challenge signed with the phone's key signs in"     "$(cat body.json)" '{"ok":true}'
DCOOKIE=$(echo "$hdr" | grep -i '^set-cookie:' | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]+).*/\1/')
is "and the session it opens reads the dashboard"           "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $DCOOKIE" "$U/va/api/ping")" "200"
is "the phone's last use is recorded"                       "$(sql "SELECT name, last_used IS NOT NULL FROM va_device WHERE id = '$DEV'")" "samsung SM-G998B|1"
is "the same signed challenge is refused a second time"     "$(jcode /va/device/login "$(dlogin "$DEV" "$C2" "$(sign phone "$C2")")")" "401"
is "so is an older challenge signed after a newer one"      "$(jcode /va/device/login "$(dlogin "$DEV" "$OLDC" "$(sign phone "$OLDC")")")" "401"
C3=$(challenge)
is "a signature from another key is refused"                "$(jpost /va/device/login "$(dlogin "$DEV" "$C3" "$(sign thief "$C3")")")" '{"error":"signature"}'
BAD="${C3%.*}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
is "a challenge this server did not make is refused"        "$(jpost /va/device/login "$(dlogin "$DEV" "$BAD" "$(sign phone "$BAD")")")" '{"error":"challenge"}'
is "a device this server does not know is told so"          "$(jpost /va/device/login "$(dlogin "nosuchdevice00000000" "$C3" "$(sign phone "$C3")")")" '{"error":"unknown"}'
C4=$(challenge)
is "after five failures even a good signature waits"        "$(jcode /va/device/login "$(dlogin "$DEV" "$C4" "$(sign phone "$C4")")")" "429"
is "every attempt was recorded"                             "$(sql "SELECT SUM(ok = 1), SUM(ok = 0) FROM va_login")" "1|5"
for k in 2 3 4 5; do jpost /va/device/enrol "{\"pubkey\":\"$PUB\",\"name\":\"phone $k\"}" "$FRESH" >/dev/null; done
is "no more than five phones"                               "$(jcode /va/device/enrol "{\"pubkey\":\"$PUB\"}" "$FRESH")" "409"

echo "Today, every game at once"
TID=56565656-7878-9090-1212-343434343434; RID=56565656-7878-9090-1212-000000000000
post /collect "{\"v\":1,\"g\":\"papersquadron\",\"i\":\"$TID\",\"p\":\"app\",\"vc\":50,\"e\":[{\"n\":\"app_open\",\"t\":$NOW,\"s\":\"t1\",\"q\":1,\"d\":$TD,\"x\":{\"build\":\"release\",\"cause\":\"launcher\"}},{\"n\":\"ad_paid\",\"t\":$NOW,\"s\":\"t1\",\"q\":2,\"d\":$TD,\"x\":{\"build\":\"release\",\"value\":0.0025,\"currency\":\"USD\"}}]}" >/dev/null
post /collect "{\"v\":1,\"g\":\"papersquadron\",\"i\":\"$RID\",\"p\":\"app\",\"dev\":{\"model\":\"Google sdk_gphone64_arm64\"},\"e\":[{\"n\":\"app_open\",\"t\":$NOW,\"s\":\"r1\",\"q\":1,\"d\":$TD,\"x\":{\"build\":\"release\"}}]}" >/dev/null
sqlw "UPDATE va_install SET country = 'SA', src_source = 'google-ads' WHERE install IN ('$TID', '$RID')"   # both from Google Ads
TJ=$(curl -s -H "Cookie: $FRESH" "$U/va/api/today")
tj () { echo "$TJ" | python3 -c "import json,sys; d=json.load(sys.stdin); g={x['game']:x for x in d['games']}; print($1)"; }
is "Today answers for every production game, and no other"  "$(tj "','.join(sorted(g))")" "coreward,loom,matsurilights,papersquadron,pocketfoundry,reefseek,sombra"
is "the games shown are the ones in production.json"        "$(cd "$SITE" && node -e 'import("./functions/_va/games.js").then(m => console.log(m.SHOWN.slice().sort().join(",")))')" "$(python3 -c "import json; print(','.join(sorted(k for k in json.load(open('$SITE/workers/va-nightly/production.json')) if not k.startswith('_'))))")"
is "a game not in production is not shown: Lost Socks answers as Loom" "$(curl -s -H "Cookie: $FRESH" "$U/va/api/today?game=lostsocks" | python3 -c "import json,sys; print(json.load(sys.stdin).get('game'))")" "loom"
PAIDPS="SELECT COUNT(*) FROM va_install WHERE game = 'papersquadron' AND src_source = 'google-ads' AND COALESCE(dev_model, '') NOT LIKE 'Google sdk_gphone%'"
is "Google's test phone came from Google Ads too"           "$(sql "SELECT src_source FROM va_install WHERE install = '$RID'")" "google-ads"
is "a paid player counts as from Google Ads, Google's test phone does not" "$(tj "g['papersquadron']['newPaid']")" "$(sql "$PAIDPS")"
is "no hand-written campaign is followed any more"          "$(tj "(len(d['campaigns']), g['pocketfoundry']['newCampaign'])")" "(0, None)"
is "the adverts paid today are added up, in their currency" "$(tj "g['papersquadron']['ads']")" "[{'currency': 'USD', 'value': 0.0025}]"

echo "Sr. Orra's own phones: out of Players unless My phones is on"
MID=78787878-9090-1212-3434-565656565656
post /collect "{\"v\":1,\"g\":\"loom\",\"i\":\"$MID\",\"p\":\"app\",\"vc\":45,\"e\":[$(rung 1 solved 1),
  {\"n\":\"shop_opened\",\"t\":$NOW,\"s\":\"2\",\"d\":$TD,\"x\":{\"build\":\"release\",\"payer\":0}}]}" >/dev/null
sqlw "UPDATE va_install SET country = 'ES', dev_model = 'samsung SM-G998B' WHERE install = '$MID'"   # his S21; the dev server has no country
sqlw "DELETE FROM va_meta WHERE k = 'nightly_last'"                                                 # so Refresh now may run again at once
is "Refresh now marks his phone and rebuilds"               "$(curl -s -X POST -H "Cookie: $FRESH" "$U/va/api/refresh" | grep -o '"ok":true')|$(sql "SELECT own || build FROM va_install JOIN va_daily_user USING (game, install) WHERE install = '$MID'")" '"ok":true|1own'
apif () { curl -s -H "Cookie: $FRESH" "$U/va/api/$1"; }
lv1 () { python3 -c 'import json,sys; d=json.load(sys.stdin); print([r["players"] for r in d["reach"] if r["lv"]==1][0], [r["events"] for r in d["climb"] if r["name"]=="shop_opened"][0], d["mine"])'; }
is "Players leave his phone out of the climb and the events" "$(apif "progress?game=loom&build=release" | lv1)" "1 1 False"
is "My phones on counts it in"                              "$(apif "progress?game=loom&build=release&mine=1" | lv1)" "2 2 True"
is "Every build always has it"                              "$(apif "progress?game=loom&build=all" | lv1)" "2 2 False"
is "and Tests never do: his release build is not a test"    "$(apif "progress?game=loom&build=debug" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d["reach"]))')" "0"
tl () { python3 -c 'import json,sys; d=json.load(sys.stdin); print([x["today"] for x in d["games"] if x["game"]=="loom"][0])'; }
is "Today leaves him out too, unless My phones is on"       "$(( $(apif "today?mine=1" | tl) - $(apif "today" | tl) ))" "1"
sqlw "UPDATE va_install SET tag = 'friend' WHERE game = 'loom' AND install = '$SAME'"
is "a friend's phone tagged by hand is still a player"      "$(apif "progress?game=loom&build=release" | lv1)" "1 1 False"
# Google's robots play a release build: marked, or not marked yet and only known by the rule, no Players page counts them.
ASHP='print(len(d["players"]), len(d["levels"]))'
is "AshenRise's player is listed"                       "$(apif "progress?game=sombra&build=release" | pj2 "$ASHP")" "1 1"
sqlw "UPDATE va_install SET tester = 1 WHERE install = '$ASH'"
is "a marked robot is not, nor its levels"              "$(apif "progress?game=sombra&build=release" | pj2 "$ASHP")" "0 0"
is "Every build still has it, beside the install with no phone" "$(apif "progress?game=sombra&build=all" | pj2 "$ASHP")" "2 2"
sqlw "UPDATE va_install SET tester = NULL, dev_model = 'Google sdk_gphone64_x86_64' WHERE install = '$ASH'"
is "a robot the summary has not marked is not either"   "$(apif "progress?game=sombra&build=release" | pj2 "$ASHP")" "0 0"
sqlw "UPDATE va_install SET tester = 0 WHERE install = '$ASH'"
is "one kept by hand is"                                "$(apif "progress?game=sombra&build=release" | pj2 "$ASHP")" "1 1"
sqlw "UPDATE va_install SET tester = NULL, dev_model = NULL WHERE install = '$ASH'"
is "Health lists his phone and the friend's"                "$(apif "health?game=loom" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(sorted((k["id"], k["own"], k["tag"]) for k in d["known"]))')" "[('12121212', None, 'friend'), ('78787878', 1, None)]"

echo "Google Ads figures from the script in the account"
AK="test-ads-key-0123456789"
apost () { curl -s -X POST "$U/collect/ads" -H 'Content-Type: application/json' ${2:+-H "X-VA-Key: $2"} --data-binary "$1"; }
D0=$(TZ=Europe/Madrid date +%F)   # the account's day: Google Ads counts in Madrid time
ADS="{\"v\":1,\"customer\":\"5631789212\",\"currency\":\"EUR\",\"rows\":[{\"date\":\"$D0\",\"campaign_id\":\"111\",\"campaign\":\"Loom-ADS-TEST\",\"status\":\"ENABLED\",\"channel\":\"MULTI_CHANNEL\",\"cost_micros\":950000,\"impressions\":1200,\"clicks\":40,\"conversions\":6,\"budget_micros\":1000000},{\"date\":\"$D0\",\"campaign_id\":\"222\",\"campaign\":\"PS-ADS-TEST\",\"cost_micros\":400000,\"conversions\":2},{\"date\":\"nope\",\"campaign_id\":\"333\",\"cost_micros\":1}]}"
is "without the key nothing is accepted"                     "$(apost "$ADS")" '{"error":"key"}'
is "nor with a wrong key"                                    "$(apost "$ADS" wrong-key)" '{"error":"key"}'
is "with the key each campaign day is kept, a bad row refused" "$(apost "$ADS" "$AK")" '{"ok":true,"kept":2,"refused":1}'
apost "${ADS//950000/1200000}" "$AK" >/dev/null
is "a day sent again replaces itself"                        "$(sql "SELECT COUNT(*), MAX(cost_micros) FROM va_ads_day WHERE campaign_id = '111'")" "1|1200000"
TJ=$(curl -s -H "Cookie: $FRESH" "$U/va/api/today")
is "with no campaign list yet, Today lists no campaign"      "$(tj "d['adsNow']['campaigns']")" "[]"
is "and says when the figures came"                          "$(tj "d['adsLast']['rows']")" "2"
# The campaign list (12 December 2026): every campaign as it stands, replacing the table as a whole.
FUT=$(TZ=Europe/Madrid date -d '+3 days' '+%F 23:59:59'); PAST=$(TZ=Europe/Madrid date -d '-2 days' '+%F 23:59:59')
RUNFROM=$(TZ=Europe/Madrid date -d '-4 days' '+%F 10:00:00')   # AshenRise's run: four days ago to its end two days ago
CAMPS=$(python3 - "$D0" "$FUT" "$PAST" "$RUNFROM" <<'PY'
import json, sys
d0, fut, past, runfrom = sys.argv[1:5]
print(json.dumps({"v": 1, "currency": "EUR", "rows": [
  {"date": d0, "campaign_id": "111", "campaign": "Loom-ADS-TEST", "cost_micros": 1200000, "conversions": 6}],
  "campaigns": [
  {"campaign_id": "111", "campaign": "Loom-ADS-TEST", "status": "ENABLED", "primary_status": "ELIGIBLE", "channel": "MULTI_CHANNEL",
   "bidding": "TARGET_CPA", "target_micros": 400000, "budget_micros": 3000000, "start": "2026-10-06 21:08:31", "end": fut,
   "geo_type": "PRESENCE", "countries": ["US", "DE", "fr", "nope"], "goal": "FIREBASE_ANDROID_FIRST_OPEN", "app_id": "com.voltixstudios.loom"},
  {"campaign_id": "222", "campaign": "PS-ADS-TEST", "status": "PAUSED", "budget_micros": 1000000, "app_id": "com.voltixstudios.papersquadron"},
  {"campaign_id": "333", "campaign": "AR-TEST-ADS", "status": "ENABLED", "budget_micros": 4000000, "end": past, "app_id": "com.voltixstudios.ashenrise",
   "run_from": runfrom, "run_to": None},
  {"campaign_id": "x1", "campaign": "bad"}]}))
PY
)
is "the campaign list is kept, a bad campaign refused"       "$(apost "$CAMPS" "$AK")" '{"ok":true,"kept":1,"campaigns":3,"refused":1}'
is "countries are kept as two-letter codes"                  "$(sql "SELECT countries FROM va_ads_campaign WHERE campaign_id = '111'")" "US,DE,FR"
TJ=$(curl -s -H "Cookie: $FRESH" "$U/va/api/today")
is "Today says which campaigns are on, paused and ended"     "$(tj "sorted((k['name'], k['state'], k['game']) for k in d['adsNow']['campaigns'])")" "[('AR-TEST-ADS', 'ended', 'sombra'), ('Loom-ADS-TEST', 'on', 'loom'), ('PS-ADS-TEST', 'paused', 'papersquadron')]"
is "and counts only the one that is on, with its budget"     "$(tj "(d['adsNow']['on'], d['adsNow']['daily'])")" "(1, 3000000)"
is "with its spend today and in seven days, and conversions" "$(tj "[(k['today'], k['week'], k['conv']) for k in d['adsNow']['campaigns'] if k['id']=='111'][0]")" "(1200000, 1200000, 6)"
is "a paused campaign with no run known counts its days of spend" "$(tj "[k['run']['paid'] for k in d['adsNow']['campaigns'] if k['id']=='222'][0]")" "$(sql "$PAIDPS")"
is "and its spend in them"                                   "$(tj "[k['run']['spend'] for k in d['adsNow']['campaigns'] if k['id']=='222'][0]")" "400000"
NOWMS=$(date +%s%3N)
for x in "arrun-before-00001:5" "arrun-inside-00001:3" "arrun-after-000001:0"; do
  sqlw "INSERT INTO va_install (game, install, platform, first_seen, last_seen, src_source) VALUES ('sombra', '${x%%:*}', 'app', $((NOWMS - ${x##*:} * 86400000 - 3600000)), $NOWMS, 'google-ads')"
done
TJ=$(curl -s -H "Cookie: $FRESH" "$U/va/api/today")
is "a run goes from when it was switched on to its end"      "$(tj "[(k['run']['from'], k['run']['to']) for k in d['adsNow']['campaigns'] if k['id']=='333'][0]")" "('$RUNFROM', '$PAST')"
is "and counts only the paid players first seen inside it"   "$(tj "[k['run']['paid'] for k in d['adsNow']['campaigns'] if k['id']=='333'][0]")" "1"
is "a campaign with no run known runs from its start"        "$(tj "[(k['run']['from'], k['run']['to'], k['run']['spend']) for k in d['adsNow']['campaigns'] if k['id']=='111'][0]")" "('2026-10-06 21:08:31', None, 1200000)"
is "with no credit written, none is shown"                   "$(tj "d['adsNow']['credit']")" "None"
sqlw "INSERT INTO va_meta (k, v) VALUES ('ads_credit', '{\"credit_micros\": 200000000, \"counts_from\": \"$D0\", \"expires\": \"2027-02-10\"}')"
TJ=$(curl -s -H "Cookie: $FRESH" "$U/va/api/today")
is "the credit shows what has been spent since it began"     "$(tj "(d['adsNow']['credit']['credit_micros'], d['adsNow']['credit']['spent_micros'])")" "(200000000, 1600000)"   # Loom's 1.20 and Paper Squadron's 0.40 today
is "a send without the list leaves it as it was"             "$(apost "$ADS" "$AK" >/dev/null; sql "SELECT COUNT(*) FROM va_ads_campaign")" "3"
apost "$(echo "$CAMPS" | python3 -c 'import json,sys; b=json.load(sys.stdin); [(k.pop("run_from", None), k.pop("run_to", None)) for k in b["campaigns"]]; print(json.dumps(b))')" "$AK" >/dev/null
is "a list sent without the runs keeps the runs it had"      "$(sql "SELECT run_from FROM va_ads_campaign WHERE campaign_id = '333'")" "$RUNFROM"
apost "$(echo "$CAMPS" | python3 -c 'import json,sys; b=json.load(sys.stdin); b["campaigns"]=b["campaigns"][:1]; print(json.dumps(b))')" "$AK" >/dev/null
is "a campaign removed in Google Ads leaves the list"        "$(sql "SELECT group_concat(campaign_id) FROM va_ads_campaign")" "111"
is "and the list says where it came from"                    "$(sql "SELECT json_extract(v, '\$.source') || '|' || json_extract(v, '\$.n') FROM va_meta WHERE k = 'ads_campaigns_last'")" "Google Ads script|1"
ACT="{\"v\":1,\"currency\":\"EUR\",\"from\":\"$D0\",\"to\":\"$D0\",\"rows\":[{\"date\":\"$D0\",\"campaign_id\":\"111\",\"campaign\":\"Loom-ADS-TEST\",\"cost_micros\":1200000,\"conversions\":6}],\"actions\":[{\"date\":\"$D0\",\"campaign_id\":\"111\",\"action\":\"Descargas de Loom (Android) del 2026-10-06T21:04:48.572\",\"category\":\"DOWNLOAD\",\"conversions\":6,\"all_conversions\":6},{\"date\":\"$D0\",\"campaign_id\":\"111\",\"action\":\"Loom - com.voltixstudios.loom (Android) First open\",\"category\":\"DOWNLOAD\",\"conversions\":0,\"all_conversions\":2},{\"date\":\"nope\",\"campaign_id\":\"111\",\"action\":\"x\"}]}"
is "conversions by action are kept, a bad one refused"       "$(apost "$ACT" "$AK")" '{"ok":true,"kept":1,"actions":2,"refused":1}'
apost "$(echo "$ACT" | python3 -c 'import json,sys; b=json.load(sys.stdin); b["actions"]=b["actions"][:1]; print(json.dumps(b))')" "$AK" >/dev/null
is "an action Google drops from a day sent again is dropped" "$(sql "SELECT COUNT(*), SUM(all_conv) FROM va_ads_conv WHERE campaign_id = '111'")" "1|6.0"
is "a script without actions leaves them as they were"      "$(apost "$ADS" "$AK" >/dev/null; sql "SELECT COUNT(*) FROM va_ads_conv")" "1"
is "a player's deletion also clears their event numbers"     "$(post /collect/delete "{\"g\":\"papersquadron\",\"i\":\"$TID\"}" >/dev/null; sql "SELECT COUNT(*) FROM va_seq WHERE install = '$TID'")" "0"

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ] || { echo "--- wrangler log ---"; tail -30 dev.log; exit 1; }
