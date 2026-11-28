<p align="center">
  <img src="docs/icon.ico" alt="Into the Dark" width="96" />
</p>

<h1 align="center">S.U.P. — Система Управления Персонажем</h1>

<p align="center">
  Лист персонажа для настольной ролевой игры «Into the Dark»: создание героя, здоровье и травмы,
  рассудок, инвентарь, заклинания, боевой режим, броски кубиков. Работает в браузере и без сети,
  синхронизируется между устройствами.
</p>

---

## Быстрый старт (Docker)

```bash
cp .env.example .env
# впишите в .env длинный случайный JWT_SECRET:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

docker compose up -d --build
```

Приложение доступно на **http://localhost:3000**. Регистрация по умолчанию закрыта, первый аккаунт
создаётся через CLI. Этот Compose предназначен для локальной разработки.

| Сервис     | Что это                                   | Порт                      |
| ---------- | ----------------------------------------- | ------------------------- |
| `web`      | nginx: SPA + прокси `/api` и WebSocket     | `127.0.0.1:3000`          |
| `api`      | Node.js API (Fastify)                     | только внутри сети compose |
| `postgres` | PostgreSQL 17                             | `127.0.0.1:5432`          |

## Разработка

Нужны Node.js 22.6+ и Docker.

```bash
npm install
cp .env.example .env          # и задайте JWT_SECRET
npm run db:up                 # Postgres в Docker
npm run dev                   # API на :4000 и Vite на :3000 с hot reload
```

| Команда             | Что делает                                         |
| ------------------- | -------------------------------------------------- |
| `npm run dev`       | API (`tsx watch`) + фронт (Vite), прокси `/api`    |
| `npm run check`     | проверка типов, линтер и все тесты                 |
| `npm test`          | тесты всех пакетов (API — на реальном Postgres)    |
| `npm run build`     | production-сборка API и фронта                     |
| `npm run cli -- …`  | административные команды (см. ниже)                |

Тесты API создают отдельную базу `itd_test` в том же Postgres, поэтому перед `npm test` нужен
`npm run db:up`.

## Администрирование

```bash
# создать аккаунт (работает и при REGISTRATION_ENABLED=false)
npm run cli -- create-user --email player@example.com --name "Игрок" --password "…"

# задать новый пароль игроку, который забыл свой (его сессии завершатся); сменить его игрок может в настройках
npm run cli -- reset-password --email player@example.com --password "…"

# импортировать листы персонажей (JSON-файлы или папка; в том числе из десктопной версии)
npm run cli -- import-characters --email player@example.com ./data/legacy

# то же самое в Docker
docker compose exec api node dist/cli.js create-user --email … --name … --password …
```

Персонажей из старой браузерной версии (localStorage) приложение переносит в аккаунт само при
первом входе в этом браузере. Любой JSON-лист можно также загрузить кнопкой «Импорт».

## Публичный запуск

Скопируйте `.env.production.example` в `.env.production`. Сгенерируйте отдельное случайное значение
для каждой из трёх переменных с секретами, используя команду из примера. Запустите стек:

```bash
docker compose --env-file .env.production -f docker-compose.production.yml build --pull
docker compose --env-file .env.production -f docker-compose.production.yml up -d --wait
```

`admin` выполняет миграции и настраивает роль `itd_api`. У этой роли нет права добавлять записи в
`users`. PostgreSQL и API доступны только в сетях Compose, а nginx принимает подключения от
прокси на хосте по адресу `127.0.0.1:3000`. У production отдельный том данных. При переносе
существующей базы сначала сделайте резервную копию, восстановите её в production PostgreSQL и
запустите `admin`. Смена `POSTGRES_PASSWORD` в файле окружения не меняет пароль в существующем томе.

Для добавления игрока с административного хоста задайте `ITD_PASSWORD` в окружении текущей
оболочки и запустите команду:

```bash
docker compose --env-file .env.production -f docker-compose.production.yml run --rm -e ITD_PASSWORD admin \
  node dist/cli.js create-user --email player@example.com --name "Игрок"
```

Внешний HTTPS-прокси на хосте должен перенаправлять HTTP на HTTPS, поддерживать WebSocket и передавать
исходный `Host`. Он должен перезаписывать `X-Forwarded-For` проверенным IP клиента и выставлять
`X-Forwarded-Proto: https`. Если перед прокси работает CDN или DDoS-фильтр, доверяйте его заголовку
адреса клиента только от подтверждённых адресов или через защищённый канал к провайдеру. Внешний
прокси должен оставаться единственным сетевым путём к приложению. Не кэшируйте ответы `/api/` на
прокси. Доступ к изображениям по URL сохраняется, чтобы обложки и портреты загружались в игровых комнатах.

### Запуск по IP и порту через HTTP

Используйте Docker Compose 2.24.4 или новее и файл `.env.http` со сгенерированными секретами.
Если файла ещё нет, возьмите `.env.production.example` за основу и задайте все три секрета.
На VPS храните `.env.http` с доступом только для администратора (`chmod 600 .env.http`).

```bash
docker compose --env-file .env.http -f docker-compose.production.yml -f docker-compose.http.yml build --pull
docker compose --env-file .env.http -f docker-compose.production.yml -f docker-compose.http.yml up -d --wait
```

Откройте входящий TCP-порт `3000` в файрволе VPS и панели провайдера. Адрес приложения —
`http://IP_СЕРВЕРА:3000`. Другой порт можно задать через `WEB_PORT` в `.env.http`.
Регистрация закрыта, а PostgreSQL и API остаются во внутренних сетях Docker. При HTTP пароли и
токены передаются без шифрования. Для закрытой группы можно ограничить порт по IP игроков.
HTTP-стек использует отдельный том PostgreSQL от локального и HTTPS-стеков.

Чтобы создать аккаунт, задайте `ITD_PASSWORD` в окружении оболочки и выполните:

```bash
docker compose --env-file .env.http -f docker-compose.production.yml -f docker-compose.http.yml run --rm -e ITD_PASSWORD admin \
  node dist/cli.js create-user --email player@example.com --name "Игрок"
```

## Структура

```
apps/
  api/            Fastify + Drizzle: аккаунты, хранение и синхронизация персонажей, WebSocket
  web/            React-приложение: UI, локальная база (IndexedDB), движок синхронизации
packages/
  schema/         zod-схема листа персонажа, миграции версий, слияние, контракты API
  game-logic/     правила системы и игровой контент — чистые функции без UI и сети
docs/             архитектура, скриншоты
```

Подробнее — в [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Скриншоты

<p align="center">
  <img src="docs/screenshots/img.png" alt="Список персонажей" width="800" />
  <img src="docs/screenshots/img_1.png" alt="Лист персонажа" width="800" />
  <img src="docs/screenshots/img_5.png" alt="Боевой режим" width="800" />
</p>
