# LIFE QUEST

Локальный прототип персонального планировщика на React, TypeScript, FastAPI и PostgreSQL. В E0 доступны два тестовых аккаунта, экран «Сегодня» и управление задачами.

## Запуск

Нужны Node.js 22.12+ (проверен Node.js 24), npm, Python 3.12, uv и Docker Compose v2. Выполните в Bash из корня репозитория.

```bash
cp .env.example .env
```

В `.env` задайте локальный `POSTGRES_PASSWORD` из URL-безопасных символов и установите `LIFE_QUEST_DEMO=true`. Включайте демо только в доверенной локальной среде: любой посетитель интерфейса может выбрать любой тестовый аккаунт.

```bash
docker compose up -d --wait db
(cd frontend && npm ci)
set -a
source .env
set +a
cd backend
uv sync --locked
uv run --locked alembic upgrade head
uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8004
```

Во втором терминале из корня репозитория запустите `cd frontend && npm run dev`. Откройте `http://localhost:3000`. Vite передаёт `/api` в FastAPI. `GET /api/v1/health` проверяет доступность БД. OpenAPI доступен в локальном FastAPI на `/docs`.

На машине с управляемым Docker, если текущий контекст указывает на другой daemon, используйте `docker --host=unix:///var/run/docker.sock compose`. Для доверенного облачного HTTP-портала задайте `LIFE_QUEST_PREVIEW_HOST` равным точному имени хоста и `LIFE_QUEST_SECURE_COOKIE=true` на backend, если UI открываете по HTTPS. Для обычного localhost флаг Secure оставьте выключенным.

## Проверки

```bash
docker compose --profile test up -d --wait test-db
set -a
source .env
set +a
export POSTGRES_PORT="${TEST_POSTGRES_PORT:-55433}" POSTGRES_DB=lifequest_test
(cd backend && uv run --locked alembic upgrade head && uv run --locked alembic check)
(cd backend && uv run --locked ruff check . && uv run --locked ruff format --check . && uv run --locked pytest)
(cd frontend && npm run lint && npm run typecheck && npm test && npm run build)
```

Для Playwright запустите backend с указанными выше тестовыми переменными и Vite на порту 3000. Затем из `frontend/` выполните `npx playwright install chromium` и `npm run test:e2e`. Можно указать доверенный системный браузер через `LIFE_QUEST_CHROMIUM`. Нужен Chromium с рабочей песочницей. Данные браузерных тестов и pytest пишутся в отдельный экземпляр PostgreSQL с временным хранилищем. Его остановка удаляет тестовые данные.
