# Catalogue E-Commerce App

| Folder      | Stack                                              |
|-------------|----------------------------------------------------|
| `frontend/` | React + Vite + Tailwind CSS v4 (dev server on :5173, proxies `/api`) |
| `backend/`  | Node.js + Express (API on :4000)                   |
| Database    | PostgreSQL 17 + [pgvector](https://github.com/pgvector/pgvector) via Docker |

## Project plan

See [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) for requirements, decisions, data model and build order.

## Quick start

Prerequisites: Node.js 20+, Git and **Docker Desktop running** (it provides the
Postgres + pgvector database; the image downloads from Docker Hub automatically).

```powershell
npm install        # root tooling (concurrently)
npm start          # installs deps, starts the DB, migrates, seeds, runs API + frontend
```

Or step by step:

```powershell
npm run setup      # install deps, start DB, migrate, seed
npm run dev        # API (:4000, nodemon) + frontend (:5173) together
```

Other scripts: `npm run db:up`, `npm run db:down`, `npm run db:reset` (wipes data), `npm test`.

Optional DB UI (not required): `docker compose --profile tools up -d pgadmin` then
http://localhost:5050 (host `db`, port `5432`, user/password `catalogue`).

Open http://localhost:5173. Check the API at http://localhost:4000/api/health
(it reports the installed pgvector version).

## Backend configuration

All settings are environment variables with local-dev defaults (see
`backend/src/config/index.js`). Put overrides in `backend/.env`; dotenv loads it
automatically. `npm run backend` runs the API with nodemon (auto-restart).
Backend libraries: express, express-session (stored in Postgres via
connect-pg-simple), cors, helmet, morgan, dotenv, pg, pgvector.

| Variable               | Default                                             |
|------------------------|-----------------------------------------------------|
| `PORT`                 | `4000`                                              |
| `CORS_ORIGIN`          | `http://localhost:5173`                             |
| `SESSION_SECRET`       | `dev-only-change-me` (required in production)       |
| `NODE_ENV`             | `development`                                       |
| `DATABASE_URL`         | `postgresql://catalogue:catalogue@localhost:5434/catalogue` |
| `EMBEDDING_PROVIDER`   | `stub` (`openai` for real embeddings)               |
| `EMBEDDING_MODEL`      | `text-embedding-3-small`                            |
| `EMBEDDING_DIMENSIONS` | `1536` (sets the `vector(N)` column size at migrate time) |
| `OPENAI_API_KEY`       | required only when `EMBEDDING_PROVIDER=openai`      |

> The default `stub` provider produces deterministic fake vectors so the
> pipeline works with no API key. **Search results are not meaningful until you
> switch to a real embedding provider** and re-run `db:seed`. If you change
> `EMBEDDING_DIMENSIONS` after the first migration, recreate the volume
> (`docker compose down -v`) and migrate again.

## API

- `GET  /api/health` – DB + pgvector status
- `GET  /api/products?limit=&offset=` – list products
- `GET  /api/products/search?q=` – semantic (cosine) search with pgvector
- `GET  /api/products/:id`
- `POST /api/products` – create product (embedding generated automatically)

## Database

`backend/src/db/schema.sql` defines `categories` and `products`; `products.embedding`
is a `vector(1536)` column with an HNSW cosine index.

> **Port note:** the Docker database is published on host port **5434** (not
> 5432 or 5433) so it doesn't clash with Postgres services already installed on your machine.
