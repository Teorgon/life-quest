#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
file=${1:?Usage: scripts/backup.sh ABSOLUTE_OUTPUT_PATH}
[[ $file == /* ]] || { echo 'Use an absolute path outside the repository.' >&2; exit 2; }
root=$(pwd -P)
target_dir=$(cd "$(dirname "$file")" && pwd -P)
[[ $target_dir != "$root" && $target_dir != "$root/"* ]] || { echo 'Output must be outside the repository.' >&2; exit 2; }
set -o noclobber
compose=(docker compose)
if [[ -n ${LIFE_QUEST_DOCKER_SOCKET:-} ]]; then
  compose=(docker --host="$LIFE_QUEST_DOCKER_SOCKET" compose)
fi
"${compose[@]}" exec -T db sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$file"
