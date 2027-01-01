#!/usr/bin/env bash
# Fresh native-only media rehearsal. Supply already integrity-verified official
# PostgreSQL 15.20 / Auth v2.200.0-r0 / Storage v1.112.34-r0 bundles.
# No Docker/remote CLI, network adapter, hosted secrets or existing data.
set -Eeuo pipefail
umask 077
: "${TFK_POSTGRES_BUNDLE:?preverified PostgreSQL native bundle required}"
: "${TFK_AUTH_BUNDLE:?preverified Auth native bundle required}"
: "${TFK_STORAGE_BUNDLE:?preverified Storage native bundle required}"
: "${1:?new private scratch directory required}"
BUNDLE="$(realpath "$TFK_POSTGRES_BUNDLE")"
AUTH_BUNDLE="$(realpath "$TFK_AUTH_BUNDLE")"
STORAGE_BUNDLE="$(realpath "$TFK_STORAGE_BUNDLE")"
CHECKOUT="$(cd "$(dirname "$0")/../.." && pwd)"
R="$(realpath -m "$1")"
test ! -e "$R"
case "$R/" in "$CHECKOUT/"*) echo "Scratch must be outside the repository"; exit 1;; esac
mkdir -m 700 "$R"
# Use clean environment (see QA guide). Force all DB access to new loopback
# TCP instance, including the locally generated password and JWT signing key.
test -x "$BUNDLE/bin/postgres"
test -x "$AUTH_BUNDLE/bin/auth"
test -x "$STORAGE_BUNDLE/bin/prepare"
export PATH="$BUNDLE/bin:$PATH"
export PGDATA="$R/isolated-pgdata-dr"
export POSTGRES_USER=supabase_admin POSTGRES_DB=postgres POSTGRES_HOST=127.0.0.1
export PGHOST=127.0.0.1 PGDATABASE=postgres
export POSTGRES_PORT="$(python -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"
export PGPORT="$POSTGRES_PORT"
export POSTGRES_PASSWORD="$(python -c 'import secrets;print(secrets.token_hex(24))')"
export PGPASSWORD="$POSTGRES_PASSWORD"
export PGSODIUM_KEY_FILE="$R/isolated-key-dr"
test ! -e "$PGDATA"
echo "Starting official Supabase Postgres bundle, local TCP port $PGPORT only"
# Official init/config script without its Unix-socket startup wrapper.
bash "$BUNDLE/share/supabase-cli/bin/supabase-postgres-init.sh" -C max_connections >"$R/pg-init.log" 2>&1
# Require password on this TCP-only test instance; no external listener.
printf 'host all all 127.0.0.1/32 scram-sha-256\n' > "$PGDATA/pg_hba.conf"
"$BUNDLE/bin/postgres" -D "$PGDATA" -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c port="$PGPORT" >"$R/pg-server.log" 2>&1 &
SERVER=$!
cleanup(){ if jobs -pr | grep -Fxq "$SERVER"; then kill -INT "$SERVER" 2>/dev/null || true; fi; wait "$SERVER" 2>/dev/null || true; echo "Local bootstrap server stopped"; }
trap cleanup EXIT
for _ in $(seq 1 100); do
  if "$BUNDLE/bin/pg_isready" -h 127.0.0.1 -p "$PGPORT" -U supabase_admin -d postgres >/dev/null 2>&1; then break; fi
  kill -0 "$SERVER" || { echo "Local server failed; see private scratch log"; exit 1; }
  sleep .1
done
"$BUNDLE/bin/psql" -X -U supabase_admin -v ON_ERROR_STOP=1 -Atc "select version(),inet_server_addr(),inet_server_port()" > "$R/local-version.txt"
echo "Confirmed server: $(cat "$R/local-version.txt")"
echo "Applying immutable Supabase platform bootstrap"
sh "$BUNDLE/share/supabase-cli/migrations/migrate.sh" > "$R/platform-bootstrap.log" 2>&1 || { echo "Platform bootstrap failed; see private scratch log"; exit 1; }
echo "Supabase platform bootstrap applied"
# Match CLI's runtime bootstrap role passwords, with fresh local-only secrets.
export JWT_SECRET="$(python -c 'import secrets;print(secrets.token_hex(32))')"
"$BUNDLE/bin/psql" -X -U supabase_admin -v ON_ERROR_STOP=1 > "$R/local-roles.log" 2>&1 <<SQL
SET log_statement='none';
SET log_min_error_statement='panic';
ALTER ROLE supabase_auth_admin PASSWORD '$POSTGRES_PASSWORD';
ALTER ROLE supabase_storage_admin PASSWORD '$POSTGRES_PASSWORD';
ALTER ROLE authenticator PASSWORD '$POSTGRES_PASSWORD';
ALTER DATABASE postgres SET app.settings.jwt_secret TO '$JWT_SECRET';
ALTER DATABASE postgres SET app.settings.jwt_exp TO '3600';
SQL
echo "Applying pinned official Auth migrations"
AUTH_DB="postgresql://supabase_auth_admin:$POSTGRES_PASSWORD@127.0.0.1:$PGPORT/postgres"
GOTRUE_DB_DATABASE_URL="$AUTH_DB" DATABASE_URL="$AUTH_DB" GOTRUE_DB_DRIVER=postgres GOTRUE_SITE_URL=http://127.0.0.1:3000 API_EXTERNAL_URL=http://127.0.0.1:54321 GOTRUE_JWT_SECRET="$JWT_SECRET" GOTRUE_API_HOST=127.0.0.1 GOTRUE_API_PORT=9999 "$AUTH_BUNDLE/bin/auth" migrate > "$R/auth-migrate.log" 2>&1 || { echo "Auth bootstrap failed; see private scratch log"; exit 1; }
echo "Applying pinned official Storage migrations"
mkdir -p "$R/storage-local"
export ANON_KEY="$(python -c 'import os,json,base64,hmac,hashlib; b=lambda x:base64.urlsafe_b64encode(json.dumps(x,separators=(",",":")).encode()).rstrip(b"="); p=b({"alg":"HS256","typ":"JWT"})+b"."+b({"role":"anon","iss":"local"});print((p+b"."+base64.urlsafe_b64encode(hmac.new(os.environ["JWT_SECRET"].encode(),p,hashlib.sha256).digest()).rstrip(b"=")).decode())')"
export SERVICE_KEY="$(python -c 'import os,json,base64,hmac,hashlib; b=lambda x:base64.urlsafe_b64encode(json.dumps(x,separators=(",",":")).encode()).rstrip(b"="); p=b({"alg":"HS256","typ":"JWT"})+b"."+b({"role":"service_role","iss":"local"});print((p+b"."+base64.urlsafe_b64encode(hmac.new(os.environ["JWT_SECRET"].encode(),p,hashlib.sha256).digest()).rstrip(b"=")).decode())')"
DATABASE_URL="postgresql://supabase_admin:$POSTGRES_PASSWORD@127.0.0.1:$PGPORT/postgres" AUTH_JWT_SECRET="$JWT_SECRET" NODE_ENV=development TENANT_ID=stub SERVER_REGION=local STORAGE_S3_REGION=local STORAGE_S3_BUCKET=stub STORAGE_BACKEND=file DB_HOST=127.0.0.1 DB_PORT="$PGPORT" DB_USER=supabase_admin DB_PASSWORD="$POSTGRES_PASSWORD" DB_NAME=postgres STORAGE_FILE_BACKEND_PATH="$R/storage-local" "$STORAGE_BUNDLE/bin/prepare" > "$R/storage-migrate.log" 2>&1 || { echo "Storage bootstrap failed; see private scratch log"; exit 1; }
"$BUNDLE/bin/psql" -X -U postgres -Atc "select to_regclass('auth.users'),to_regclass('storage.buckets'),to_regclass('storage.objects')" 
echo "Official service schemas initialized"
"$BUNDLE/bin/psql" -X -qAt -U supabase_admin -v ON_ERROR_STOP=1 -c "select coalesce(to_regprocedure('public.rls_auto_enable()')::text,'ABSENT'), (select count(*) from pg_event_trigger where evtname='ensure_rls')" > "$R/local-managed-trigger.txt"
echo "Managed event trigger preflight (function | trigger count): $(cat "$R/local-managed-trigger.txt")"


export TFK_LOCAL_AUTH_BIN="$AUTH_BUNDLE/bin/auth" TFK_DISPOSABLE_LOCAL=1 TFK_DR_WORKDIR="$R/dr"
printf "synthetic-only\n" > "$PGDATA/.tfk-disposable-dr"
export TFK_LOCAL_STORAGE_BIN="$STORAGE_BUNDLE/bin/storage" TFK_MEDIA_BACKEND="$R/storage-local"
case "${2:-}" in
  "") python "$CHECKOUT/supabase/verification/storage_media_rehearsal.py" ;;
  --privacy) python "$CHECKOUT/supabase/verification/storage_privacy_local.py" ;;
  --legacy-revocation) python "$CHECKOUT/supabase/verification/storage_legacy_revocation_local.py" ;;
  --encrypted-recovery) python "$CHECKOUT/supabase/verification/storage_encrypted_recovery_local.py" ;;
  --deletion-reconciliation) python "$CHECKOUT/supabase/verification/storage_deletion_reconciliation_local.py" ;;
  *) echo "Unknown rehearsal mode"; exit 1 ;;
esac
