#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This file is mostly AI generated.

set -euo pipefail
umask 077

usage='Usage: scripts/start_postgres.sh [--stop]'
action=start
case "$*" in
  -h|--help)
    echo "$usage"
    echo 'Start the local development database and print its connection URL.'
    echo 'With --stop, stop the database and keep its data.'
    exit 0
    ;;
  --stop)
    action=stop
    ;;
  '')
    ;;
  *)
    echo "$usage" >&2
    exit 2
    ;;
esac

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
postgres_dir="$root_dir/artifacts/dev-postgres"
database=nurse_scheduling_dev
port=5432

postgres_bin="$(pg_config --bindir 2>/dev/null || true)"
for binary in initdb pg_ctl pg_isready createuser createdb psql; do
  if [[ ! -x "$postgres_bin/$binary" ]]; then
    echo 'PostgreSQL server tools are missing. Rebuild the development image.' >&2
    exit 1
  fi
done

# A cluster runs only with its own major version, and the CPU and GPU images
# ship different versions. Keep one cluster for each version.
major="$(pg_config --version)"
major="${major#PostgreSQL }"
major="${major%%[!0-9]*}"
cluster_dir="$postgres_dir/$major"
# Older launchers kept one cluster directly in artifacts/dev-postgres.
if [[ ! -e $cluster_dir && "$(cat "$postgres_dir/data/PG_VERSION" 2>/dev/null)" == "$major" ]]; then
  cluster_dir="$postgres_dir"
fi
data_dir="$cluster_dir/data"
if [[ $action == stop && ! -s $data_dir/PG_VERSION ]]; then
  echo "This checkout has no chat history for PostgreSQL $major." >&2
  exit 0
fi

runner=()
app_user="$(id -un)"
admin_user="$app_user"
if ((EUID == 0)); then
  admin_user=postgres
  runner=(runuser -u postgres --)
fi

# When root starts PostgreSQL, the server account needs to traverse this parent.
(
  umask 022
  mkdir -p "$root_dir/artifacts"
)
mkdir -p "$cluster_dir"
# Serialize setup in case the standalone and AI launchers start together.
exec 9>"$postgres_dir/start.lock"
flock 9
if ((EUID == 0)); then
  chown postgres:postgres "$postgres_dir" "$cluster_dir"
fi
cd "$cluster_dir"

# The server inherits this lock and holds it until its last process exits.
# postmaster.pid cannot show a server that another container started on this
# checkout, because a separate PID namespace hides its processes. The lock file
# also names the socket directory of the last server started under the lock.
lock_file="$cluster_dir/server.lock"
exec 8>>"$lock_file"

socket_pattern='^/tmp/nursched-dev-pg\.[[:alnum:]]+$'
socket_dir=''
# Succeed when a server in this container answers on the socket in postmaster.pid.
running_here() {
  local status=0
  socket_dir="$(sed -n 5p "$data_dir/postmaster.pid" 2>/dev/null || true)"
  # pg_isready would probe the distribution's default socket for an empty path.
  [[ $socket_dir == /* && -S $socket_dir/.s.PGSQL.$port ]] || return 1
  # Probe as the admin user, because a failed login adds an error to the server log.
  "${runner[@]}" "$postgres_bin/pg_isready" -q -h "$socket_dir" -p "$port" -U "$admin_user" -d postgres || status=$?
  # Status 1 means that the server is starting or stopping.
  ((status <= 1))
}

# Call only while holding the server lock. The free lock shows that a server
# started under the lock has stopped. Older launchers started servers without
# the lock, so any other postmaster.pid can name a server in another container.
clear_stale_server() {
  local stale_socket
  [[ -e $data_dir/postmaster.pid ]] || return 0
  stale_socket="$(sed -n 5p "$data_dir/postmaster.pid")"
  if [[ ! $stale_socket =~ $socket_pattern || $stale_socket != "$(cat "$lock_file")" ]]; then
    echo "This script cannot check whether the server in $data_dir/postmaster.pid still runs." >&2
    echo 'An older version of this script may have started it in another dev container.' >&2
    echo 'Run scripts/start_postgres.sh --stop in that container.' >&2
    echo 'If no container runs it any more, delete that postmaster.pid file.' >&2
    exit 1
  fi
  rm -f -- "$stale_socket/.s.PGSQL.$port" "$stale_socket/.s.PGSQL.$port.lock"
  rmdir -- "$stale_socket" 2>/dev/null || true
  rm -f -- "$data_dir/postmaster.pid"
}

in_use_elsewhere() {
  echo "Another PostgreSQL server uses $data_dir, probably in another dev container." >&2
  echo 'Run scripts/start_postgres.sh --stop in that container, or exit that container.' >&2
  exit 1
}

if [[ $action == stop ]]; then
  if running_here; then
    "${runner[@]}" "$postgres_bin/pg_ctl" -D "$data_dir" -w stop >&2
    rmdir -- "$socket_dir" 2>/dev/null || true
  elif flock -n 8; then
    clear_stale_server
    echo "PostgreSQL $major is not running for this checkout." >&2
  else
    in_use_elsewhere
  fi
  exit 0
fi

if flock -n 8; then
  if running_here; then
    echo 'PostgreSQL runs without the lock that keeps servers in other containers away from its data.' >&2
    echo 'Run scripts/start_postgres.sh --stop, then start it again.' >&2
  else
    clear_stale_server
    if [[ ! -s "$data_dir/PG_VERSION" ]]; then
      echo "Creating chat history for PostgreSQL $major in $data_dir." >&2
      "${runner[@]}" "$postgres_bin/initdb" -D "$data_dir" -E UTF8 --no-locale --auth-local=peer --auth-host=reject >&2
    fi
    # A short socket path works even when the checkout path is long.
    socket_dir="$(mktemp -d /tmp/nursched-dev-pg.XXXXXX)"
    if ((EUID == 0)); then
      chown postgres:postgres "$socket_dir"
    fi
    # postmaster.pid names the same directory, so a later start can recognize
    # this server after a crash.
    printf '%s\n' "$socket_dir" >"$lock_file"
    # The server keeps the server lock but must not inherit the setup lock.
    if ! "${runner[@]}" "$postgres_bin/pg_ctl" -D "$data_dir" -l "$cluster_dir/server.log" \
      -o "-k $socket_dir -p $port -c listen_addresses=" -w start 9>&- >&2; then
      rmdir -- "$socket_dir" 2>/dev/null || true
      echo "PostgreSQL did not start. See $cluster_dir/server.log." >&2
      exit 1
    fi
  fi
elif ! running_here; then
  in_use_elsewhere
fi

connection=(-h "$socket_dir" -p "$port" -U "$admin_user")
admin_query() {
  "${runner[@]}" "$postgres_bin/psql" "${connection[@]}" -XAtq -d postgres -c "$1"
}

if ((EUID == 0)); then
  role_exists="$(admin_query "SELECT 1 FROM pg_roles WHERE rolname = 'root'")"
  if [[ $role_exists != 1 ]]; then
    "${runner[@]}" "$postgres_bin/createuser" "${connection[@]}" root
  fi
fi
database_exists="$(admin_query "SELECT 1 FROM pg_database WHERE datname = '$database'")"
if [[ $database_exists != 1 ]]; then
  "${runner[@]}" "$postgres_bin/createdb" "${connection[@]}" -O "$app_user" "$database"
fi

python - "$app_user" "$database" "$socket_dir" "$port" <<'PY'
import sys
from urllib.parse import quote, urlencode

user, database, socket, port = sys.argv[1:]
print(f"postgresql://{quote(user, safe='')}@/{database}?{urlencode({'host': socket, 'port': port})}")
PY
