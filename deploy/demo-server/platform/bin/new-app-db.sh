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
#                      settings) without becoming it; it may connect
#   --log-statements   every statement the owner makes is logged
#
# Trustline: --createrole --extra-role trustline_app
#            --extra-role trustline_platform --log-statements
set -euo pipefail
cd "$(dirname "$0")/.."

name=${1:-}
[[ $name =~ ^[a-z][a-z0-9_]{1,30}$ ]] || { echo "usage: $0 <name> [--createrole] [--extra-role R]... [--log-statements] < password-file" >&2; exit 2; }
shift
createrole=NOCREATEROLE extras=() log_all=0
while [ $# -gt 0 ]; do
  case $1 in
    --createrole) createrole=CREATEROLE ;;
    --extra-role) [[ ${2:-} =~ ^[a-z][a-z0-9_]{1,40}$ ]] || { echo "bad role name" >&2; exit 2; }; extras+=("$2"); shift ;;
    --log-statements) log_all=1 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
IFS= read -r password || true
password=${password%$'\r'}
[[ $password =~ ^[A-Za-z0-9]{24,}$ ]] || { echo "the password on standard input must be 24+ letters and digits" >&2; exit 2; }

# The SQL, password included, goes to psql over standard input.
{
  echo '\set ON_ERROR_STOP on'
  echo "\\set name '$name'"
  echo "\\set pw '$password'"
  cat <<SQL
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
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
  if [ "$log_all" = 1 ]; then
    echo "SELECT format('ALTER ROLE %I SET log_statement = %L', :'name', 'all') \\gexec"
  fi
} | docker compose exec -T postgres psql -U postgres -d postgres -q -X

echo "database and login '$name' ready"
