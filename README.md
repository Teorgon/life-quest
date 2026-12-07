# LIFE QUEST

Локальный прототип персонального планировщика на React, TypeScript, FastAPI и PostgreSQL. В E0 доступны два тестовых аккаунта, экран «Сегодня» и управление задачами.

## Запуск

Нужны Node.js 22.13+ (проверен Node.js 24), npm, Python 3.12, uv и Docker Compose v2. Выполните в Bash из корня репозитория.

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

## Аккаунты и почта E1

Запустите `docker compose up -d --wait db mail` вместо запуска одной БД. Mailpit доступен на `http://localhost:8025`. Сервер отправляет коды только на локальный SMTP Mailpit. Зарегистрируйтесь, скопируйте код из письма в форму подтверждения, затем войдите. Для штатного входа и проверки регистрации демо-режим не нужен. Режим восстановления отправляет одноразовый код. Для неподтверждённого адреса тот же запрос повторно выдаёт код подтверждения.

Открывайте локальный интерфейс на `http://localhost:3000`. У обычных аккаунтов cookie по умолчанию имеет флаг Secure. Современный Chromium поддерживает это на localhost. Для другого хоста используйте HTTPS. Локальный Mailpit предназначен только для тестовых адресов.

### Запуск в Windows PowerShell

Нужны Docker Desktop, Node.js 24, Python 3.12 и uv. Из корня репозитория:

```powershell
Copy-Item .env.example .env
notepad .env
docker compose up -d --wait db mail
Get-Content .env | ForEach-Object {
  if ($_ -match '^([A-Z_][A-Z_0-9]*)=(.*)$') {
    [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
  }
}
Set-Location backend
uv sync --locked
uv run --locked alembic upgrade head
uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8004
```

Во втором терминале:

```powershell
Set-Location frontend
npm ci
npm run dev
```

Для PWA остановите Vite dev, затем из `frontend` выполните `npm run build` и `npx vite preview --host 127.0.0.1 --port 3000 --strictPort`. Откройте `http://localhost:3000` и используйте пункт установки приложения в меню поддерживаемого браузера.

Для полного набора Playwright нужны Mailpit, тестовая БД, FastAPI и собранный frontend через Vite preview. В тестовой среде задайте `LIFE_QUEST_DEMO=true`, запустите `npx playwright install chromium` и `npm run test:e2e`. Запуск Playwright оставляет песочницу Chromium включённой.

[Ручная приёмка, резервное копирование и восстановление](docs/E1-ACCEPTANCE.md).

## Цели, привычки и статистика E2

Для обновления существующей локальной копии Windows с сохранением данных и ручной проверки используйте [инструкцию E2](docs/E2-ACCEPTANCE.md). Проект закрытого стенда описан отдельно в [STAGING-DEPLOYMENT.md](docs/STAGING-DEPLOYMENT.md).
