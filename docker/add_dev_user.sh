#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This file is mostly AI generated.

# Create the dev image account `user` with passwordless sudo.
# scripts/run_dev_container.sh passes the host UID and GID, so files that the
# container creates in the mounted clone belong to the host user. UID 0 keeps
# root as the account.
set -euo pipefail

# This script changes accounts and sudo rules, so it runs only in Docker.
# Containers have /.dockerenv. BuildKit build steps lack that file, but their
# host name is buildkitsandbox.
if [[ ! -f /.dockerenv && $HOSTNAME != buildkitsandbox ]]; then
  echo 'add_dev_user.sh changes accounts and sudo rules. Run it only in a Docker image build.' >&2
  exit 1
fi

if (($# != 3)) || [[ ! $1 =~ ^[0-9]+$ || ! $2 =~ ^[0-9]+$ ]]; then
  echo 'Usage: add_dev_user.sh UID GID HOME' >&2
  exit 2
fi
uid=$1
gid=$2
home=$3
if ((uid == 0)) && [[ $home != /root ]]; then
  echo 'Set USER_HOME to /root for UID 0.' >&2
  exit 2
fi
if ((uid != 0)) && [[ $home == /root ]]; then
  echo 'Set USER_HOME to the home directory of the account user.' >&2
  exit 2
fi

# The Dockerfile runs system changes with sudo, also as root.
apt-get update
apt-get install -y --no-install-recommends sudo
rm -rf /var/lib/apt/lists/*
# sudo resets the environment. Keep the noninteractive apt frontend that the
# Dockerfile sets, so that apt-get never waits for input.
printf 'Defaults env_keep += "DEBIAN_FRONTEND"\n' > /etc/sudoers.d/debian-frontend
chmod 0440 /etc/sudoers.d/debian-frontend
if ((uid == 0)); then
  exit 0
fi

# Ubuntu 24.04 includes an ubuntu account with UID 1000.
existing="$(getent passwd "$uid" | cut -d: -f1 || true)"
if [[ $existing == ubuntu ]]; then
  userdel --remove ubuntu
elif [[ -n $existing ]]; then
  echo "UID $uid already belongs to the $existing account in the image." >&2
  exit 1
fi
# Reuse a group that already has the host GID, such as dialout for GID 20 on macOS.
if ! getent group "$gid" > /dev/null; then
  groupadd --gid "$gid" user
fi
# --no-log-init avoids large sparse log files for high UIDs.
useradd --uid "$uid" --gid "$gid" --home-dir "$home" --create-home --no-log-init --shell /bin/bash user
# The container is the sandbox, so sudo keeps the access that root has.
printf 'user ALL=(ALL) NOPASSWD:ALL\n' > /etc/sudoers.d/user
chmod 0440 /etc/sudoers.d/user

# Create the mount points of scripts/run_dev_container.sh. Otherwise Docker
# creates their missing parents as root.
state=(.codex .claude .config/opencode .local/share/opencode .pi/agent .gemini .config/antigravity .t3)
for path in "${state[@]}"; do
  mkdir -p "$home/$path"
done
chown -R "$uid:$gid" "$home"

# Earlier dev images ran as root with the same mounted state in /root. Coding
# tools saved absolute paths into it, such as the session files that T3 Code
# resumes. Link those paths to the account's home so that they still resolve.
chmod 711 /root
for path in "${state[@]}" .claude.json; do
  mkdir -p "/root/$(dirname "$path")"
  rm -rf -- "/root/$path"
  ln -s "$home/$path" "/root/$path"
done
