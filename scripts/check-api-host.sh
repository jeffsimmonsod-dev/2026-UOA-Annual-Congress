#!/usr/bin/env bash
# Read-only readiness check for a new API host (for example the move off
# Replit to uoa-api.odchief.com). It only READS: GET requests plus one CORS
# preflight (an OPTIONS request, which changes nothing). It never logs in,
# never sends the admin PIN and never writes anything.
#
# Usage:
#   scripts/check-api-host.sh [--no-compare] <new-host> [old-host] [conference-id]
# Examples:
#   scripts/check-api-host.sh uoa-congress-api.onrender.com     # before the switch
#   scripts/check-api-host.sh uoa-api.odchief.com               # after DNS points at Render
#
# old-host defaults to the current Replit host; conference-id defaults to 1.
# The new host's content (conference, sessions, speakers, sponsors and one
# community photo) must MATCH the old host's. If the old host can't be read
# that is a FAIL, because nothing was compared; pass --no-compare only once
# Replit is deliberately switched off.
# Prints PASS/FAIL for each check in plain words and exits 1 if any FAIL.
# Needs curl and python3 (both come with macOS).
#
# CHECK_SCHEME=http is for testing this script against a local server only.

set -u

COMPARE=1
if [ "${1:-}" = "--no-compare" ]; then COMPARE=0; shift; fi
NEW_HOST="${1:-}"
OLD_HOST="${2:-expo-conference-hub.replit.app}"
CONF_ID="${3:-1}"
SCHEME="${CHECK_SCHEME:-https}"

if [ -z "$NEW_HOST" ]; then
  echo "Usage: $0 [--no-compare] <new-host> [old-host] [conference-id]" >&2
  exit 2
fi
command -v python3 >/dev/null 2>&1 || { echo "python3 is needed (it comes with macOS)." >&2; exit 2; }
NEW_HOST="${NEW_HOST#https://}"; NEW_HOST="${NEW_HOST#http://}"; NEW_HOST="${NEW_HOST%%/*}"
OLD_HOST="${OLD_HOST#https://}"; OLD_HOST="${OLD_HOST#http://}"; OLD_HOST="${OLD_HOST%%/*}"
NEW="$SCHEME://$NEW_HOST"; OLD="$SCHEME://$OLD_HOST"

FAILS=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
warn() { echo "WARN  $1"; }

# GET a URL. Writes the body to $2, prints the HTTP status ("000" if no answer).
# Certificate checking is ON (curl's default): a bad certificate fails here.
get() {
  local url="$1" out="$2" code rc
  code="$(curl -sS --max-time 30 -H "X-Conference-Id: $CONF_ID" -o "$out" -w '%{http_code}' "$url" 2>"$out.err")"
  rc=$?
  if [ $rc -ne 0 ]; then
    case $rc in
      6) echo "DNS" ;;            # host name does not resolve
      7) echo "CONNECT" ;;        # nothing listening
      28) echo "TIMEOUT" ;;
      35|51|58|60) echo "TLS" ;;  # HTTPS handshake / certificate problem
      *) echo "ERR$rc" ;;
    esac
    return
  fi
  echo "$code"
}

# Same JSON content? Compares after sorting keys, so field order doesn't matter.
same_json() {
  python3 - "$1" "$2" <<'PY'
import json, sys
try:
    a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2]))
except Exception:
    sys.exit(2)
sys.exit(0 if json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True) else 1)
PY
}
# How many items a JSON answer holds (a list, or the first list inside an object).
json_count() {
  python3 - "$1" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
if isinstance(d, dict):
    d = next((v for v in d.values() if isinstance(v, list)), [d])
print(len(d) if isinstance(d, list) else 1)
PY
}

if [ "$COMPARE" = 1 ]; then echo "Checking $NEW (compare with $OLD, conference $CONF_ID)"
else echo "Checking $NEW (no comparison with the old host: --no-compare, conference $CONF_ID)"; fi
echo

# 1. Host is reachable over valid HTTPS and the API + database answer.
code="$(get "$NEW/api/healthz" "$TMP/health")"
case "$code" in
  200)
    if grep -q '"status":"ok"' "$TMP/health"; then pass "Health check: server and database are up (/api/healthz)"
    else fail "Health check answered 200 but not with status ok"; fi ;;
  DNS) fail "The name $NEW_HOST does not exist yet (DNS). Nothing else can be checked." ;;
  CONNECT) fail "Nothing answers at $NEW (connection refused)." ;;
  TIMEOUT) fail "$NEW did not answer within 30 seconds." ;;
  TLS) fail "HTTPS certificate for $NEW_HOST is missing or not valid. Phones will refuse to connect." ;;
  ERR*) fail "Could not connect to $NEW (curl error ${code#ERR}; a firewall or proxy may be blocking it)." ;;
  *) fail "Health check returned HTTP $code (expected 200)." ;;
esac

if [ "$code" != "200" ]; then
  echo
  echo "RESULT: NOT READY ($FAILS problem(s)). Do not build the app with this host."
  exit 1
fi

# 2. The UOA conference is there and published (public settings page; the
#    full conference list is admin-only, so it can't be checked from outside).
code="$(get "$NEW/api/conferences/$CONF_ID/config" "$TMP/conf")"
if [ "$code" = "200" ] && grep -qiE 'UOA|Utah Optometric' "$TMP/conf"; then
  pass "The UOA conference is published (/api/conferences/$CONF_ID/config)"
else
  fail "The UOA conference was not found or is not published (HTTP $code, /api/conferences/$CONF_ID/config)"
fi

# 3. Same content as the old host (proves the database copy is the live one).
if [ "$COMPARE" = 1 ]; then
  for what in "conference settings:/api/conferences/$CONF_ID/config" "sessions:/api/conferences/$CONF_ID/sessions" \
              "speakers:/api/conferences/$CONF_ID/speakers" "sponsors:/api/conferences/$CONF_ID/sponsors"; do
    label="${what%%:*}"; path="${what#*:}"; f="$(echo "$label" | tr ' ' '_')"
    new_code="$(get "$NEW$path" "$TMP/new_$f")"
    old_code="$(get "$OLD$path" "$TMP/old_$f")"
    if [ "$new_code" != "200" ]; then fail "Same $label: the new host answered HTTP $new_code ($path)"
    elif [ "$old_code" != "200" ]; then fail "Same $label: could not read the old host (HTTP $old_code), so nothing was compared. If Replit is switched off on purpose, run again with --no-compare."
    elif same_json "$TMP/new_$f" "$TMP/old_$f"; then pass "Same $label as the old host ($(json_count "$TMP/new_$f") item(s))"
    else fail "Different $label on the new host than on the old host ($path): the new server is not using the latest copy of the data"; fi
  done
else
  code="$(get "$NEW/api/conferences/$CONF_ID/sessions" "$TMP/new_sessions")"
  if [ "$code" = "200" ]; then pass "Session list loads ($(json_count "$TMP/new_sessions") item(s)); not compared (--no-compare)"
  else fail "Session list on the new host returned HTTP $code"; fi
fi

# 3b. Light health check (no database), the one Render uses.
code="$(get "$NEW/api/livez" "$TMP/livez")"
if [ "$code" = "200" ]; then pass "Light health check answers (/api/livez)"
else fail "Light health check /api/livez returned HTTP $code (Render's health check would fail)"; fi

# 3c. A community photo is served, and is the same picture as on the old host.
code="$(get "$NEW/api/photos" "$TMP/photos")"
photo_path=""
if [ "$code" = "200" ]; then
  photo_path="$(python3 -c '
import json, sys
d = json.load(open(sys.argv[1]))
items = d.get("photos", d) if isinstance(d, dict) else d
for p in items if isinstance(items, list) else []:
    op = p.get("objectPath") or p.get("object_path") or ""
    if op.startswith("/objects/"):
        print(op); break
' "$TMP/photos" 2>/dev/null)"
fi
if [ "$code" != "200" ]; then
  fail "Photo list on the new host returned HTTP $code (/api/photos)"
elif [ -z "$photo_path" ]; then
  echo "INFO  No community photos yet, so photo serving could not be checked."
else
  img_code="$(curl -sS --max-time 30 -o "$TMP/new_img" -w '%{http_code} %{content_type}' "$NEW/api/storage$photo_path?conferenceId=$CONF_ID" 2>/dev/null)"
  case "$img_code" in
    "200 image/"*)
      if [ "$COMPARE" = 1 ]; then
        old_img="$(curl -sS --max-time 30 -o "$TMP/old_img" -w '%{http_code}' "$OLD/api/storage$photo_path?conferenceId=$CONF_ID" 2>/dev/null)"
        if [ "$old_img" != "200" ]; then fail "Photo: could not read the same photo from the old host (HTTP $old_img), so nothing was compared"
        elif cmp -s "$TMP/new_img" "$TMP/old_img"; then pass "Photos are served, and a sample photo is identical to the old host's"
        else fail "Photo: the new host serves a different file for $photo_path than the old host (photo copy incomplete?)"; fi
      else pass "Photos are served (sample photo loads)"; fi ;;
    *) fail "Photo: the new host could not serve $photo_path (got ${img_code:-no answer}); are the photos copied to the new storage?" ;;
  esac
fi

# 4. Admin dashboard page is served.
code="$(get "$NEW/admin-dashboard/" "$TMP/dash")"
if [ "$code" = "200" ] && grep -qi '<html' "$TMP/dash"; then
  pass "Admin dashboard page loads (/admin-dashboard/)"
  asset="$(grep -oE '/admin-dashboard/assets/[^"]+\.js' "$TMP/dash" | head -1)"
  a_code="$(get "$NEW$asset" "$TMP/asset")"
  if [ -n "$asset" ] && [ "$a_code" = "200" ]; then pass "Admin dashboard program file loads ($asset)"
  else fail "Admin dashboard program file did not load (${asset:-none found in the page}, HTTP $a_code)"; fi
  d_code="$(get "$NEW/admin-dashboard/conference/$CONF_ID" "$TMP/deep")"
  if [ "$d_code" = "200" ] && grep -qi '<html' "$TMP/deep"; then pass "Admin dashboard deep links work (reloading a page inside the dashboard)"
  else fail "Admin dashboard deep link returned HTTP $d_code (reloading a dashboard page would break)"; fi
else
  fail "Admin dashboard page did not load (HTTP $code)"
fi

# 5. CORS preflight from the host's own web origin (the admin dashboard).
#    OPTIONS is a read-only question to the server; nothing is changed.
hdrs="$(curl -sS --max-time 30 -o /dev/null -D - -X OPTIONS \
  -H "Origin: $NEW" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type,x-conference-id,x-admin-pin" \
  "$NEW/api/voting/state" 2>/dev/null)"
if printf '%s' "$hdrs" | grep -qi "^access-control-allow-origin: $NEW"; then
  pass "CORS: the server allows browser calls from $NEW"
else
  fail "CORS: the server does not list $NEW as an allowed origin (set CORS_ALLOWED_ORIGINS on the new server)"
fi

# 6. Information only: what the server says it is (helps check the proxy setup).
server_hdr="$(curl -sS --max-time 30 -o /dev/null -D - "$NEW/api/healthz" 2>/dev/null | grep -iE '^(server|via|cf-ray):' | tr -d '\r' | paste -sd ';' -)"
[ -n "$server_hdr" ] && echo "INFO  Front-end headers: $server_hdr"

echo
if [ "$FAILS" -eq 0 ]; then
  echo "RESULT: READY. All checks passed for $NEW."
  echo "Still confirm by hand (cannot be seen from outside): the admin PIN works, a new photo uploads,"
  echo "and $NEW/api/admin/client-address shows your own internet address (docs/MIGRATION_OFF_REPLIT.md)."
  exit 0
fi
echo "RESULT: NOT READY ($FAILS problem(s)). Do not build the app with this host."
exit 1
