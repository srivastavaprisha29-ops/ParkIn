# Reproducible local development

Requirements: Python 3, Node.js 22, Docker Compose, and optionally PostgreSQL's `psql` client.

## Browser-only demo

```sh
npm install
npx playwright install chromium
npm test
python3 -m http.server 8000
```

Open http://localhost:8000 after starting the Python server. `npm test` starts its own HTTP server through Playwright; run it separately from the manual server to avoid a port conflict. Browser listings and reservations are fictional and only persisted to that browser's local storage.

## PostgreSQL foundation

```sh
cp .env.example .env
# Choose a new local password in .env if needed.
docker compose --env-file .env up -d --wait postgres
set -a; . ./.env; set +a
PGPASSWORD="$PARKIN_POSTGRES_PASSWORD" psql -h 127.0.0.1 -U parkin -d parkin -v ON_ERROR_STOP=1 -f db/test_inventory.sql
```

The Compose service initializes `db/001_inventory.sql` only when the data volume is created for the first time. The SQL regression test wraps changes in a transaction and rolls back. This database is **not** connected to the browser demo.

Use `docker compose down` to stop services. `docker compose down -v` permanently removes **local** PostgreSQL data; use it only when deliberately resetting a disposable development database.

## Security and release status

The default password is for localhost development only. Never deploy it, commit a real `.env`, publish PostgreSQL on a public interface, or grant direct client access to privileged booking functions. Production migrations, authenticated API access, load testing and payments are not implemented.
