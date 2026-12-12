#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This file is mostly AI generated.

set -euo pipefail

usage() {
  echo 'Usage: scripts/remove_worktree.sh TYPE/NAME [--base REF] [--update-env-staging | --keep-env-staging]'
  echo '       [--delete-chat-history]'
  echo 'Remove .worktrees/TYPE/NAME and delete its branch after checking that REF (default: dev)'
  echo 'contains every branch commit or the same change, such as a cherry-pick.'
  echo 'Exit 3 without removing anything when the checkout changed docker/.env.staging.'
  echo 'Then rerun with --update-env-staging to copy that file to the main clone,'
  echo 'or with --keep-env-staging to leave the main copy unchanged.'
  echo 'Exit 4 without removing anything when the checkout keeps local AI chat history'
  echo 'in artifacts/dev-postgres. Stop its PostgreSQL server, then move that directory'
  echo 'to keep the history, or rerun with --delete-chat-history.'
}

branch=''
base_ref=''
env_choice=''
delete_chat_history=false
while (($#)); do
  case $1 in
    --help)
      usage
      exit 0
      ;;
    --base)
      (($# >= 2)) || { usage >&2; exit 2; }
      base_ref=$2
      shift 2
      ;;
    --update-env-staging | --keep-env-staging)
      choice=${1#--}
      choice=${choice%-env-staging}
      if [[ -n $env_choice && $env_choice != "$choice" ]]; then
        echo 'Pass only one of --update-env-staging and --keep-env-staging.' >&2
        exit 2
      fi
      env_choice=$choice
      shift
      ;;
    --delete-chat-history)
      delete_chat_history=true
      shift
      ;;
    -*)
      usage >&2
      exit 2
      ;;
    *)
      [[ -z $branch ]] || { usage >&2; exit 2; }
      branch=$1
      shift
      ;;
  esac
done
if [[ ! $branch =~ ^[a-z][a-z0-9-]*/[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  usage >&2
  exit 2
fi

root_dir="$(git rev-parse --show-toplevel)"
if [[ ! -d "$root_dir/.git" ]]; then
  echo 'Run from the main clone, which owns .worktrees and the shared docker/.env.staging.' >&2
  exit 2
fi
worktree_path="$root_dir/.worktrees/$branch"
if [[ ! -e "$worktree_path/.git" ]] ||
  [[ "$(git -C "$worktree_path" rev-parse --show-toplevel 2> /dev/null)" != "$worktree_path" ]]; then
  echo "No checkout found at $worktree_path" >&2
  exit 2
fi
current="$(git -C "$worktree_path" branch --show-current)"
if [[ $current != "$branch" ]]; then
  echo "The checkout is on '${current:-detached HEAD}', not $branch." >&2
  exit 2
fi
base_revision=${base_ref:-refs/heads/dev}
base_ref=${base_ref:-dev}
if ! base_tip="$(git rev-parse --verify --quiet --end-of-options "$base_revision^{commit}")"; then
  echo "Unknown base ref: $base_ref" >&2
  exit 2
fi
branch_ref="refs/heads/$branch"
branch_tip="$(git rev-parse --verify "$branch_ref")"

# git cherry marks with + each branch commit whose change REF does not contain.
cherry="$(git cherry "$base_tip" "$branch_tip")"
unmerged=()
same=()
while read -r marker commit; do
  case "$marker" in
    +) unmerged+=("$commit") ;;
    -) same+=("$commit") ;;
  esac
done <<< "$cherry"
# git cherry ignores whitespace. Check each commit that it marks with - against
# the exact changes in REF, so that a lost indentation change keeps the branch.
if [[ -n ${same[0]-} ]]; then
  base_ids="$(git log -p --no-merges --no-color --no-ext-diff --no-textconv "$branch_tip..$base_tip" |
    git patch-id --verbatim | cut -d' ' -f1)"
  for commit in "${same[@]}"; do
    id="$(git show --no-color --no-ext-diff --no-textconv "$commit" | git patch-id --verbatim | cut -d' ' -f1)"
    if [[ -z $id ]] || ! grep -qxF -- "$id" <<< "$base_ids"; then
      unmerged+=("$commit")
    fi
  done
fi
# git cherry skips merge commits. Accept a merge only when its tree matches the
# automatic merge of its two parents, so that it adds no change of its own.
merges="$(git rev-list --merges --parents "$base_tip..$branch_tip")"
while read -r merge first second extra; do
  [[ -n $merge ]] || continue
  if [[ -n $extra ]] ||
    ! auto_merge="$(git merge-tree --write-tree "$first" "$second" 2> /dev/null)" ||
    [[ "${auto_merge%%$'\n'*}" != "$(git rev-parse "$merge^{tree}")" ]]; then
    unmerged+=("$merge")
  fi
done <<< "$merges"
if [[ -n ${unmerged[0]-} ]]; then
  printf '%s does not contain these %s commits:\n' "$base_ref" "$branch" >&2
  git log --oneline --no-walk "${unmerged[@]}" >&2
  echo 'Integrate them first. Pass --base FETCH_HEAD after fetching dev when the local dev is behind.' >&2
  exit 1
fi
# Patch IDs omit line numbers. Merging must leave the base tree unchanged.
if [[ -n ${same[0]-} ]]; then
  base_tree="$(git rev-parse "$base_tip^{tree}")"
  if ! merged_tree="$(git merge-tree --write-tree "$base_tip" "$branch_tip" 2> /dev/null)" ||
    [[ $merged_tree != "$base_tree" ]]; then
    printf 'Integrating %s would change %s or require conflict resolution.\n' "$branch" "$base_ref" >&2
    echo 'The checkout and branch were kept.' >&2
    exit 1
  fi
fi
checkout_status="$(git -C "$worktree_path" status --porcelain)"
if [[ -n $checkout_status ]]; then
  echo "The checkout has uncommitted or untracked changes: $worktree_path" >&2
  exit 1
fi

# Check everything before the first change, so that a refusal keeps the checkout
# registered and complete.
postgres_dir="$worktree_path/artifacts/dev-postgres"
if [[ -e $postgres_dir ]]; then
  if ! "$delete_chat_history"; then
    {
      echo "The checkout keeps local AI chat history in $postgres_dir."
      echo 'If its PostgreSQL server is running, stop it in the dev container that started it.'
      echo 'Then move that directory to keep the history, or rerun with --delete-chat-history.'
    } >&2
    exit 4
  fi
  # start_postgres.sh holds start.lock while it starts a server. Hold it until
  # the checkout is removed, so that no server starts after the check below.
  start_lock="$postgres_dir/start.lock"
  if [[ -r $start_lock ]] && command -v flock > /dev/null; then
    exec 9< "$start_lock"
    if ! flock -n 9; then
      echo 'PostgreSQL is starting in this checkout. Stop it with scripts/start_postgres.sh --stop, then retry.' >&2
      exit 1
    fi
  fi
  pid_file="$(find "$postgres_dir" -name postmaster.pid -print -quit 2> /dev/null || true)"
  if [[ -n $pid_file ]]; then
    echo "PostgreSQL still runs or did not stop cleanly: $pid_file" >&2
    if [[ ${pid_file#"$postgres_dir"/} =~ ^pg[0-9]+(-[^/]+)?/data/postmaster\.pid$ ]]; then
      echo 'Run scripts/start_postgres.sh --stop in the checkout from a dev container with the same PostgreSQL version and account.' >&2
    else
      echo "Use pg_ctl to stop the server for ${pid_file%/postmaster.pid} in the dev container that started it." >&2
    fi
    exit 1
  fi
fi
# git worktree remove deregisters the checkout even when it cannot delete every file.
uid="$(id -u)"
if ((uid != 0)); then
  blocked="$(find "$worktree_path" -type d \( ! -user "$uid" -o ! -perm -700 \) -print -quit 2> /dev/null || true)"
  if [[ -n $blocked ]]; then
    echo "This account cannot delete a directory in the checkout: $blocked" >&2
    if [[ -O $blocked ]]; then
      echo 'The account owns it but lacks permission. Restore the permissions in the checkout, then rerun:' >&2
      printf '  chmod -R u+rwX %q\n' "$worktree_path" >&2
    else
      echo 'An earlier dev container that ran as root may have created it. Take ownership of the checkout, then rerun:' >&2
      printf '  sudo chown -R %s:%s %q\n' "$uid" "$(id -g)" "$worktree_path" >&2
    fi
    exit 1
  fi
fi

hash_file() {
  if [[ -f $1 ]]; then
    git hash-object --no-filters -- "$1"
  fi
}

copy_staging_env() {
  local source=$1 target=$2
  if [[ -f $target ]]; then
    # Keep the main file's mode and owner.
    cat -- "$source" > "$target"
  else
    mkdir -p -- "${target%/*}" || return 1
    cp -p -- "$source" "$target"
  fi
}

# Print the names of settings that differ between two env files. Never print values.
changed_keys() {
  awk '
    match($0, /^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*=/) {
      key = substr($0, 1, RLENGTH - 1)
      sub(/^[[:space:]]*(export[[:space:]]+)?/, "", key)
      value = substr($0, RLENGTH + 1)
      if (FILENAME == ARGV[1]) old[key] = value
      else new[key] = value
    }
    END {
      for (key in new) if (!(key in old)) print "  added: " key
      for (key in old) if (!(key in new)) print "  removed: " key
      for (key in new) if ((key in old) && old[key] != new[key]) print "  changed: " key
    }' "$1" "$2" | sort
}

env_file=docker/.env.staging
worktree_env="$worktree_path/$env_file"
main_env="$root_dir/$env_file"
worktree_hash="$(hash_file "$worktree_env")"
main_hash="$(hash_file "$main_env")"
# add_worktree.sh records the copied version in the checkout's Git directory.
record="$(git -C "$worktree_path" rev-parse --absolute-git-dir)/env-staging.copied"
copied_hash="$(cat -- "$record" 2> /dev/null || true)"

if [[ -z $worktree_hash || $worktree_hash == "$main_hash" ]]; then
  :
elif [[ $worktree_hash == "$copied_hash" ]]; then
  echo "Only the main clone changed $env_file after the copy. Keeping the main copy."
elif [[ $env_choice == update ]]; then
  if ! copy_staging_env "$worktree_env" "$main_env"; then
    {
      echo "Could not update the main clone's $env_file. It may be incomplete."
      echo 'The checkout was kept. Retry with --update-env-staging,'
      echo 'or restore the main file from a backup before using --keep-env-staging.'
    } >&2
    exit 1
  fi
  echo "Updated the main clone's $env_file from the checkout."
elif [[ $env_choice == keep ]]; then
  echo "Kept the main clone's $env_file. The checkout's copy is removed with it."
else
  {
    echo "The checkout changed $env_file. Settings that differ from the main clone:"
    main_source=/dev/null
    [[ -z $main_hash ]] || main_source=$main_env
    keys="$(changed_keys "$main_source" "$worktree_env")"
    echo "${keys:-  only comments or formatting differ}"
    if [[ -n $copied_hash && $main_hash != "$copied_hash" ]]; then
      echo 'The main copy also changed after the checkout was created. Updating it replaces those changes.'
    fi
    echo 'Rerun with --update-env-staging to copy the checkout file to the main clone,'
    echo 'or with --keep-env-staging to leave the main copy unchanged.'
  } >&2
  exit 3
fi

if [[ "$(git -C "$worktree_path" symbolic-ref --quiet HEAD)" != "$branch_ref" ||
  "$(git rev-parse --verify "$branch_ref")" != "$branch_tip" ]]; then
  echo 'The checkout branch changed during the merge check. The checkout and branch were kept.' >&2
  exit 1
fi
git worktree remove -- "$worktree_path"
rmdir -- "${worktree_path%/*}" 2> /dev/null || true
printf 'Removed: %s\n' "$worktree_path"
# Delete only the ref and commit that passed the merge check.
if ! git update-ref --no-deref -d "$branch_ref" "$branch_tip"; then
  printf 'Could not delete %s at the checked commit. The branch was kept.\n' "$branch" >&2
  exit 1
fi
# Match git branch -d by removing the deleted branch's local settings.
config_keys="$(git config --local --name-only --list)"
while IFS= read -r key; do
  if [[ ${key%.*} == "branch.$branch" ]]; then
    if ! git show-ref --verify --quiet "$branch_ref"; then
      git config --local --remove-section "branch.$branch"
    fi
    break
  fi
done <<< "$config_keys"
printf 'Deleted branch %s (was %s).\n' "$branch" "$(git rev-parse --short "$branch_tip")"
