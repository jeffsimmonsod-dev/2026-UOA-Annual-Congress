#!/usr/bin/env bash
# Read-only readiness check for a new API host (for example the move off
# Replit to uoa-api.odchief.com). It only READS: GET requests plus one CORS
# preflight (an OPTIONS request, which changes nothing). It never logs in,
# never sends the admin PIN and never writes anything.
#
# Usage:
#   scripts/check-api-host.sh <new-host> [old-host] [conference-id]
# Example:
#   scripts/check-api-host.sh uoa-api.odchief.com
#
# old-host defaults to the current Replit host; conference-id defaults to 1.
# Prints PASS/FAIL for each check in plain words and exits 1 if any FAIL.

set -u

NEW_HOST="${1:-}"
OLD_HOST="${2:-expo-conference-hub.replit.app}"
CONF_ID="${3:-1}"

if [ -z "$NEW_HOST" ]; then
  echo "Usage: $0 <new-host> [old-host] [conference-id]" >&2
  exit 2
fi
NEW_HOST="${NEW_HOST#https://}"; NEW_HOST="${NEW_HOST#http://}"; NEW_HOST="${NEW_HOST%%/*}"
OLD_HOST="${OLD_HOST#https://}"; OLD_HOST="${OLD_HOST#http://}"; OLD_HOST="${OLD_HOST%%/*}"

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

count_sessions() { grep -o '"external_id"' "$1" | wc -l | tr -d ' '; }

echo "Checking https://$NEW_HOST (compare with https://$OLD_HOST, conference $CONF_ID)"
echo

# 1. Host is reachable over valid HTTPS and the API + database answer.
code="$(get "https://$NEW_HOST/api/healthz" "$TMP/health")"
case "$code" in
  200)
    if grep -q '"status":"ok"' "$TMP/health"; then pass "Health check: server and database are up (/api/healthz)"
    else fail "Health check answered 200 but not with status ok"; fi ;;
  DNS) fail "The name $NEW_HOST does not exist yet (DNS). Nothing else can be checked." ;;
  CONNECT) fail "Nothing answers at https://$NEW_HOST (connection refused)." ;;
  TIMEOUT) fail "https://$NEW_HOST did not answer within 30 seconds." ;;
  TLS) fail "HTTPS certificate for $NEW_HOST is missing or not valid. Phones will refuse to connect." ;;
  ERR*) fail "Could not connect to https://$NEW_HOST (curl error ${code#ERR}; a firewall or proxy may be blocking it)." ;;
  *) fail "Health check returned HTTP $code (expected 200)." ;;
esac

if [ "$code" != "200" ]; then
  echo
  echo "RESULT: NOT READY ($FAILS problem(s)). Do not build the app with this host."
  exit 1
fi

# 2. Conference list includes the UOA conference.
code="$(get "https://$NEW_HOST/api/conferences" "$TMP/confs")"
if [ "$code" = "200" ] && grep -qiE 'UOA|Utah Optometric' "$TMP/confs"; then
  pass "Conference list includes the UOA conference (/api/conferences)"
else
  fail "Conference list did not include the UOA conference (HTTP $code)"
fi

# 3. Same sessions as the old host (same database content).
new_code="$(get "https://$NEW_HOST/api/conferences/$CONF_ID/sessions" "$TMP/new_sessions")"
old_code="$(get "https://$OLD_HOST/api/conferences/$CONF_ID/sessions" "$TMP/old_sessions")"
if [ "$new_code" != "200" ]; then
  fail "Session list on the new host returned HTTP $new_code"
elif [ "$old_code" != "200" ]; then
  new_n="$(count_sessions "$TMP/new_sessions")"
  warn "Could not read the old host to compare (HTTP $old_code). New host has $new_n sessions."
else
  new_n="$(count_sessions "$TMP/new_sessions")"
  old_n="$(count_sessions "$TMP/old_sessions")"
  if [ "$new_n" = "$old_n" ] && [ "$new_n" -gt 0 ]; then
    pass "Same number of sessions as the old host ($new_n)"
  else
    fail "Session count differs: new host $new_n, old host $old_n (the new server is not using the same data)"
  fi
fi

# 4. Admin dashboard page is served.
code="$(get "https://$NEW_HOST/admin-dashboard/" "$TMP/dash")"
if [ "$code" = "200" ] && grep -qi '<html' "$TMP/dash"; then
  pass "Admin dashboard page loads (/admin-dashboard/)"
else
  fail "Admin dashboard page did not load (HTTP $code)"
fi

# 5. CORS preflight from the host's own web origin (the admin dashboard).
#    OPTIONS is a read-only question to the server; nothing is changed.
hdrs="$(curl -sS --max-time 30 -o /dev/null -D - -X OPTIONS \
  -H "Origin: https://$NEW_HOST" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type,x-conference-id,x-admin-pin" \
  "https://$NEW_HOST/api/voting/state" 2>/dev/null)"
if printf '%s' "$hdrs" | grep -qi "^access-control-allow-origin: https://$NEW_HOST"; then
  pass "CORS: the server allows browser calls from https://$NEW_HOST"
else
  fail "CORS: the server does not list https://$NEW_HOST as an allowed origin (set CORS_ALLOWED_ORIGINS on the new server)"
fi

# 6. Information only: what the server says it is (helps check the proxy setup).
server_hdr="$(curl -sS --max-time 30 -o /dev/null -D - "https://$NEW_HOST/api/healthz" 2>/dev/null | grep -iE '^(server|via|cf-ray):' | tr -d '\r' | paste -sd ';' -)"
[ -n "$server_hdr" ] && echo "INFO  Front-end headers: $server_hdr"

echo
if [ "$FAILS" -eq 0 ]; then
  echo "RESULT: READY. All checks passed for https://$NEW_HOST."
  echo "Still confirm by hand (cannot be seen from outside): VOTE_TOKEN_SECRET / vote secret carried over,"
  echo "ADMIN_PIN set, photos upload, and that rate limits see real client addresses (docs/MIGRATION_OFF_REPLIT.md)."
  exit 0
fi
echo "RESULT: NOT READY ($FAILS problem(s)). Do not build the app with this host."
exit 1
