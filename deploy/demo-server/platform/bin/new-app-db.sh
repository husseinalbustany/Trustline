#!/usr/bin/env bash
# Gives an app its own database and login on the shared PostgreSQL
# (docs/deployments/demo-server.md). Run as root on the host:
#
#   /opt/platform/bin/new-app-db.sh <name> [options] < owner-password-file
#
# Makes the login <name> and the database <name> it owns. The owner's
# password is read from standard input (never an argument, so never in a
# process list or shell history); letters and digits only. Nobody else may
# connect to the database (CONNECT is taken from PUBLIC), except the roles
# named with --extra-role. Safe to run again: it sets the password and the
# grants again and never drops anything.
#
# Options:
#   --createrole       the owner may create and manage roles of its own
#                      (PostgreSQL 16: only roles it was given ADMIN on)
#   --extra-role R     a further role of the app, made NOLOGIN here; the
#                      owner gets ADMIN on it (to set its password and
#                      settings; with ADMIN it could also grant itself the
#                      role); it may connect. A role that exists already
#                      is accepted only if this owner holds it alone.
#   --log-statements   every statement the owner makes is logged
#   --replication-role the owner may set session_replication_role, and only
#                      that (GRANT SET ON PARAMETER): for removing one
#                      client's rows, whose tables point at each other
#                      every way. It owns those tables and their triggers
#                      already, so this gives it nothing new.
#
# Trustline: --createrole --extra-role trustline_app
#            --extra-role trustline_platform --log-statements
#            --replication-role
set -euo pipefail
cd "$(dirname "$0")/.."

name=${1:-}
[[ $name =~ ^[a-z][a-z0-9_]{1,30}$ ]] || { echo "usage: $0 <name> [--createrole] [--extra-role R]... [--log-statements] [--replication-role] < password-file" >&2; exit 2; }
shift
createrole=NOCREATEROLE extras=() log_all=0 replication=0
while [ $# -gt 0 ]; do
  case $1 in
    --createrole) createrole=CREATEROLE ;;
    --extra-role) [[ ${2:-} =~ ^[a-z][a-z0-9_]{1,40}$ ]] || { echo "bad role name" >&2; exit 2; }; extras+=("$2"); shift ;;
    --log-statements) log_all=1 ;;
    --replication-role) replication=1 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
IFS= read -r password || true
password=${password%$'\r'}
[[ $password =~ ^[A-Za-z0-9]{24,}$ ]] || { echo "the password on standard input must be 24+ letters and digits" >&2; exit 2; }

# Names are checked by the patterns above, so they may be written into SQL.
q() { docker compose exec -T postgres psql -U postgres -d postgres -AtX -v ON_ERROR_STOP=1 -c "$1"; }
# A role someone else holds (as member or with ADMIN) is not this app's to
# take: an app owner with CREATEROLE could have made it first to keep a hold
# on the next app, and a mistyped --extra-role could name another app's owner.
holders() { q "SELECT string_agg(u.rolname, ', ') FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE r.rolname = '$1' AND u.rolname NOT IN ($2)"; }
exists() { [ "$(q "SELECT count(*) FROM pg_roles WHERE rolname = '$1'")" = 1 ]; }
if exists "$name"; then
  others=$(holders "$name" "'postgres'")
  [ -z "$others" ] || { echo "refused: role $name is held by $others" >&2; exit 3; }
fi
for role in "${extras[@]}"; do
  exists "$role" || continue
  others=$(holders "$role" "'postgres', '$name'")
  [ -z "$others" ] || { echo "refused: role $role is held by $others" >&2; exit 3; }
  [ "$(q "SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE r.rolname = '$role' AND u.rolname = '$name' AND m.admin_option")" -ge 1 ] ||
    { echo "refused: role $role exists and is not $name's (it may be another app's)" >&2; exit 3; }
  [ "$(q "SELECT count(*) FROM pg_database WHERE datdba = (SELECT oid FROM pg_roles WHERE rolname = '$role')")" = 0 ] ||
    { echo "refused: role $role owns a database" >&2; exit 3; }
done

# The SQL, password included, goes to psql over standard input.
{
  echo '\set ON_ERROR_STOP on'
  echo "\\set name '$name'"
  echo "\\set pw '$password'"
  cat <<SQL
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
SELECT format('CREATE ROLE %I', :'name') WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'name') \gexec
SELECT format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB $createrole NOBYPASSRLS NOREPLICATION PASSWORD %L', :'name', :'pw') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'name', :'name') WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'name') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'name') \gexec
SQL
  for role in "${extras[@]}"; do
    cat <<SQL
\\set role '$role'
SELECT format('CREATE ROLE %I NOLOGIN', :'role') WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'role') \gexec
SELECT format('GRANT %I TO %I WITH ADMIN TRUE, INHERIT FALSE, SET FALSE', :'role', :'name') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'name', :'role') \gexec
SQL
  done
  if [ "$replication" = 1 ]; then
    echo "SELECT format('GRANT SET ON PARAMETER session_replication_role TO %I', :'name') \gexec"
  fi
  if [ "$log_all" = 1 ]; then
    echo "SELECT format('ALTER ROLE %I SET log_statement = %L', :'name', 'all') \\gexec"
  fi
} | docker compose exec -T postgres psql -U postgres -d postgres -q -X

echo "database and login '$name' ready"
