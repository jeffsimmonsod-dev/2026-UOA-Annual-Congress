#!/usr/bin/env bash
# Copy the whole conference database from the old server (Replit) to the new
# one (Neon), then prove the copy matches table by table.
#
#   scripts/copy-db-to-neon.sh            # DRY RUN: reads both, changes nothing
#   scripts/copy-db-to-neon.sh --go       # copy, then verify
#   scripts/copy-db-to-neon.sh --verify   # only compare (after a copy)
#
# Who runs it: Jarf or Gerald, at switch time, with admin edits frozen
# (docs/MIGRATION_OFF_REPLIT.md, "Copy the database"). Not an AI assistant.
#
# Connection strings: the script ASKS for them (typing is hidden) unless
# SOURCE_DATABASE_URL / TARGET_DATABASE_URL are already set in the shell. They
# are never printed, logged or written to disk; only the server names are
# shown so you can see which way the copy goes. Use Neon's DIRECT connection
# string for the target (the one WITHOUT "-pooler" in the host name).
#
# Safety:
# - The old database is only READ (pg_dump). Nothing is ever written to it.
# - The copy REFUSES to run if the new database already has any tables, so it
#   can never overwrite data. To try again, delete and recreate the Neon
#   database (or branch) first.
# - The restore is one transaction: it all lands, or nothing does.
# - Afterwards every table's row count and content fingerprint is compared.
#
# Needs: PostgreSQL client tools (pg_dump, pg_restore, psql) at least as new
# as both servers, e.g. on a Mac: brew install libpq && brew link --force libpq

set -euo pipefail

MODE="dry-run"
case "${1:-}" in
  "") ;;
  --go) MODE="copy" ;;
  --verify) MODE="verify" ;;
  -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
  *) echo "Unknown option: $1 (use --go, --verify or nothing for a dry run)" >&2; exit 2 ;;
esac

for tool in pg_dump pg_restore psql; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Missing $tool. Install the PostgreSQL client tools first (see the top of this script)." >&2; exit 2; }
done

ask() { # ask VAR "prompt"
  local var="$1" prompt="$2" value
  if [ -z "${!var:-}" ]; then
    read -r -s -p "$prompt: " value; echo
    printf -v "$var" '%s' "$value"
  fi
  [ -n "${!var}" ] || { echo "No value given for $var." >&2; exit 2; }
  export "${var?}"
}
ask SOURCE_DATABASE_URL "Paste the OLD (Replit) database connection string (hidden)"
ask TARGET_DATABASE_URL "Paste the NEW (Neon, direct) connection string (hidden)"

# Only the postgres:// / postgresql:// form is accepted. The other form
# ("host=... password=...") would show the password in error messages from the
# database tools, so it is refused (Neon and Replit both give the URL form).
for var in SOURCE_DATABASE_URL TARGET_DATABASE_URL; do
  case "${!var}" in
    postgres://*|postgresql://*) ;;
    *) echo "$var must start with postgresql:// (copy the URL form from Neon or Replit, not the host=... password=... form). Nothing was done." >&2; exit 2 ;;
  esac
done

# Server name only (no user, password or database), for the screen.
host_of() { printf '%s' "$1" | sed -E 's#^[a-z]+://##; s#^[^@]*@##; s#[/?].*$##; s#:[0-9]+$##'; }
SRC_HOST="$(host_of "$SOURCE_DATABASE_URL")"
TGT_HOST="$(host_of "$TARGET_DATABASE_URL")"
if [ "$SOURCE_DATABASE_URL" = "$TARGET_DATABASE_URL" ]; then
  echo "The old and new connection strings are the same. Stopping." >&2; exit 2
fi
case "$TGT_HOST" in *-pooler*) echo "WARN  The new connection string uses Neon's pooled address (-pooler). Use the direct one for copying." ;; esac

q() { psql "$1" -X -v ON_ERROR_STOP=1 -Atq -c "$2"; }

echo "Copy FROM: $SRC_HOST   (read only)"
echo "Copy TO:   $TGT_HOST"
echo "Tools:     $(pg_dump --version | head -1)"
SRC_VER="$(q "$SOURCE_DATABASE_URL" "SHOW server_version_num")"
TGT_VER="$(q "$TARGET_DATABASE_URL" "SHOW server_version_num")"
TOOL_MAJOR="$(pg_dump --version | grep -oE '[0-9]+' | head -1)"
echo "Servers:   old PostgreSQL $((SRC_VER / 10000)), new PostgreSQL $((TGT_VER / 10000))"
if [ "$TOOL_MAJOR" -lt $((SRC_VER / 10000)) ] || [ "$TOOL_MAJOR" -lt $((TGT_VER / 10000)) ]; then
  echo "Your pg_dump ($TOOL_MAJOR) is older than a server. Install newer client tools first." >&2; exit 2
fi
if [ $((TGT_VER / 10000)) -lt $((SRC_VER / 10000)) ]; then
  echo "The new server's PostgreSQL is older than the old one's. Create the Neon project with the same or a newer version." >&2; exit 2
fi
echo

TABLES_SQL="SELECT quote_ident(table_schema) || '.' || quote_ident(table_name)
  FROM information_schema.tables
  WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')
    AND table_schema NOT LIKE 'pg_%'
  ORDER BY 1"

# Row count + content fingerprint of one table (md5 of all rows in a fixed order).
fingerprint() { # fingerprint URL TABLE
  q "$1" "SELECT COUNT(*) || ' ' || COALESCE(md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))), '-') FROM $2 t"
}

verify() {
  local fails=0 tables t src tgt
  tables="$(q "$SOURCE_DATABASE_URL" "$TABLES_SQL")"
  echo "Comparing $(printf '%s\n' "$tables" | grep -c .) tables (row count and content):"
  while IFS= read -r t; do
    [ -n "$t" ] || continue
    src="$(fingerprint "$SOURCE_DATABASE_URL" "$t")"
    if ! tgt="$(fingerprint "$TARGET_DATABASE_URL" "$t" 2>/dev/null)"; then
      echo "FAIL  $t is missing on the new database"; fails=$((fails + 1)); continue
    fi
    if [ "$src" = "$tgt" ]; then echo "PASS  $t (${src%% *} rows)"
    else echo "FAIL  $t differs: old ${src%% *} rows, new ${tgt%% *} rows"; fails=$((fails + 1)); fi
  done <<< "$tables"
  # Counters for new ids (sequences) must not go backwards, or new rows would clash.
  local seqs s sv tv
  seqs="$(q "$SOURCE_DATABASE_URL" "SELECT quote_ident(schemaname) || '.' || quote_ident(sequencename) FROM pg_sequences WHERE schemaname NOT LIKE 'pg_%' ORDER BY 1")"
  while IFS= read -r s; do
    [ -n "$s" ] || continue
    sv="$(q "$SOURCE_DATABASE_URL" "SELECT COALESCE(last_value, 0) FROM pg_sequences WHERE quote_ident(schemaname) || '.' || quote_ident(sequencename) = '$s'")"
    tv="$(q "$TARGET_DATABASE_URL" "SELECT COALESCE(last_value, 0) FROM pg_sequences WHERE quote_ident(schemaname) || '.' || quote_ident(sequencename) = '$s'" 2>/dev/null || echo missing)"
    if [ "$tv" = "missing" ] || [ -z "$tv" ]; then echo "FAIL  id counter $s is missing on the new database"; fails=$((fails + 1))
    elif [ "$tv" -lt "$sv" ]; then echo "FAIL  id counter $s is behind (old $sv, new $tv)"; fails=$((fails + 1))
    fi
  done <<< "$seqs"
  # The vote/rating token secret lives in the database unless VOTE_TOKEN_SECRET is set.
  if [ "$(q "$SOURCE_DATABASE_URL" "SELECT to_regclass('public.congress_server_secrets') IS NOT NULL")" = "t" ]; then
    echo "INFO  congress_server_secrets is included above (phones' vote and rating tokens keep working)."
  fi
  echo
  if [ "$fails" -eq 0 ]; then echo "RESULT: COPY MATCHES. Every table and id counter is the same."; return 0; fi
  echo "RESULT: COPY DOES NOT MATCH ($fails problem(s)). Do not switch to the new server."; return 1
}

if [ "$MODE" = "verify" ]; then verify; exit $?; fi

TARGET_TABLES="$(q "$TARGET_DATABASE_URL" "SELECT COUNT(*) FROM ($TABLES_SQL) x")"
# Everything else a database can hold, outside PostgreSQL's own schemas and
# extensions: views, materialized views, sequences, indexes, other schemas,
# functions and custom types. Any of these means the database is not empty.
NOT_EXT="NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = x.oid AND d.deptype = 'e')"
USER_NS="n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'"
TARGET_OBJECTS="$(q "$TARGET_DATABASE_URL" "SELECT
  (SELECT COUNT(*) FROM pg_class x JOIN pg_namespace n ON n.oid = x.relnamespace WHERE $USER_NS AND $NOT_EXT)
  + (SELECT COUNT(*) FROM pg_proc x JOIN pg_namespace n ON n.oid = x.pronamespace WHERE $USER_NS AND $NOT_EXT)
  + (SELECT COUNT(*) FROM pg_type x JOIN pg_namespace n ON n.oid = x.typnamespace WHERE $USER_NS AND x.typtype IN ('e', 'd', 'r', 'm') AND $NOT_EXT)
  + (SELECT COUNT(*) FROM pg_namespace x WHERE x.nspname NOT IN ('pg_catalog', 'information_schema', 'public') AND x.nspname NOT LIKE 'pg\_%' AND $NOT_EXT)")"
SOURCE_TABLES="$(q "$SOURCE_DATABASE_URL" "SELECT COUNT(*) FROM ($TABLES_SQL) x")"
SOURCE_SIZE="$(q "$SOURCE_DATABASE_URL" "SELECT pg_size_pretty(pg_database_size(current_database()))")"
echo "Old database: $SOURCE_TABLES tables, $SOURCE_SIZE."
echo "New database: $TARGET_TABLES tables, $TARGET_OBJECTS items in all (views, sequences, functions, types, schemas...)."
if [ "$TARGET_TABLES" != "0" ] || [ "$TARGET_OBJECTS" != "0" ]; then
  echo
  echo "STOP: the new database is not empty, and this script never overwrites data."
  echo "If an earlier copy should be replaced, delete and recreate the Neon database first, then run again."
  exit 1
fi

if [ "$MODE" = "dry-run" ]; then
  echo
  echo "DRY RUN: nothing was copied. Tables that would be copied (rows now):"
  q "$SOURCE_DATABASE_URL" "$TABLES_SQL" | while IFS= read -r t; do
    [ -n "$t" ] && echo "  $t  $(q "$SOURCE_DATABASE_URL" "SELECT COUNT(*) FROM $t")"
  done
  echo
  echo "To copy for real: freeze admin edits, then run: $0 --go"
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"
echo
echo "1/3 Reading the old database (pg_dump, read only)..."
pg_dump --format=custom --no-owner --no-privileges --dbname="$SOURCE_DATABASE_URL" --file="$WORK/db.dump"
echo "2/3 Writing the new database in one transaction (pg_restore)..."
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$TARGET_DATABASE_URL" "$WORK/db.dump"
rm -f "$WORK/db.dump"
echo "3/3 Checking the copy..."
echo
verify
