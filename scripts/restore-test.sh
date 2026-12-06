#!/usr/bin/env bash
set -euo pipefail
input=${1:?Usage: scripts/restore-test.sh ABSOLUTE_BACKUP_PATH}
[[ $input == /* && -s $input ]] || { echo 'Backup must be a nonempty file at an absolute path.' >&2; exit 2; }
cd "$(dirname "$0")/.."
compose=(docker compose)
if [[ -n ${LIFE_QUEST_DOCKER_SOCKET:-} ]]; then
  compose=(docker --host="$LIFE_QUEST_DOCKER_SOCKET" compose)
fi
"${compose[@]}" --profile test up -d --wait test-db
"${compose[@]}" --profile test exec -T test-db sh -ec '
  database="lifequest_restore_${1}"
  createdb -U "$POSTGRES_USER" "$database"
  pg_restore -U "$POSTGRES_USER" -d "$database" --no-owner --exit-on-error
  psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$database" -c "select version_num from alembic_version" -c "select count(*) as restored_tasks from tasks"
' sh "$(date -u +%s)_$RANDOM" < "$input"
