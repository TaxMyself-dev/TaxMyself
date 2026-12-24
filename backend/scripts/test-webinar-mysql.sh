#!/usr/bin/env bash
# From backend/, MYSQL_BASEDIR points to an extracted or installed MySQL 8.
# A private socket and a newly initialized data directory keep app DBs out.
set -euo pipefail
umask 077
base=${MYSQL_BASEDIR:-/usr}
server=${MYSQLD:-"$base/sbin/mysqld"}
d=$(mktemp -d /tmp/wb-mysql-XXXXXXXX)
mkdir "$d/private"
export WEBINAR_TEST_SOCKET=$d/private/test.sock
args=(--no-defaults --basedir="$base" --datadir="$d/private" --log-error="$d/mysql.log")
echo "Disposable MySQL directory: $d"
"$server" "${args[@]}" --initialize-insecure
"$server" "${args[@]}" --skip-networking --mysqlx=OFF --socket="$WEBINAR_TEST_SOCKET" --pid-file="$d/private/mysql.pid" --secure-file-priv=NULL &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..120}; do
  if test -S "$WEBINAR_TEST_SOCKET"; then break; fi
  sleep .25
done
test -S "$WEBINAR_TEST_SOCKET"
node_modules/.bin/jest --runInBand --runTestsByPath src/demo-data/onboarding/webinar.mysql.spec.ts "$@"
