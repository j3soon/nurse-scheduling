#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This file is mostly AI generated.

set -euo pipefail
umask 077

case "${1:-}" in
  -h|--help)
    echo 'Usage: scripts/start_postgres.sh'
    echo 'Start the local development database and print its connection URL.'
    exit 0
    ;;
  '')
    ;;
  *)
    echo 'Usage: scripts/start_postgres.sh' >&2
    exit 2
    ;;
esac

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
postgres_dir="$root_dir/artifacts/dev-postgres"
database=nurse_scheduling_dev
port=5432

postgres_bin="$(pg_config --bindir 2>/dev/null || true)"
for binary in initdb pg_ctl createuser createdb psql; do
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

if [[ ! -s "$data_dir/PG_VERSION" ]]; then
  echo "Creating chat history for PostgreSQL $major in $data_dir." >&2
  "${runner[@]}" "$postgres_bin/initdb" -D "$data_dir" -E UTF8 --no-locale --auth-local=peer --auth-host=reject >&2
fi

if "${runner[@]}" "$postgres_bin/pg_ctl" -D "$data_dir" status >/dev/null; then
  socket_dir="$(sed -n '5p' "$data_dir/postmaster.pid")"
else
  # A short socket path works even when the checkout path is long.
  socket_dir="$(mktemp -d /tmp/nursched-dev-pg.XXXXXX)"
  if ((EUID == 0)); then
    chown postgres:postgres "$socket_dir"
  fi
  # The server must not inherit the setup lock.
  "${runner[@]}" "$postgres_bin/pg_ctl" -D "$data_dir" -l "$cluster_dir/server.log" \
    -o "-k $socket_dir -p $port -c listen_addresses=" -w start 9>&- >&2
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
