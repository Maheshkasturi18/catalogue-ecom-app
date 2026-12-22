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


## Seed data

`npm run db:seed` creates 37 products across 5 categories (23 fixed, 14 auctions, some with
Buy Now and a few with existing bids). Three auctions end within 10 minutes of seeding.
The seed **resets products, auctions, bids, carts and orders** each run (users are kept), so
re-run it to restart the live-auction demo.

## Demo accounts (seeded, local only)

| Role  | Email                     | Password       |
|-------|---------------------------|----------------|
| Admin | admin@marketplace.test    | Password123!   |
| Buyer | buyer1@marketplace.test   | Password123!   |
| Buyer | buyer2@marketplace.test   | Password123!   |

These are throwaway demo values. Public signup always creates a **buyer**; the
role cannot be chosen by the client.

## Database

Numbered SQL files in `backend/src/db/migrations/` are applied in order by
`npm run db:migrate` and recorded in `schema_migrations`. Business rules such as
unique bid amounts, non-negative stock and valid reserve prices are enforced as
database constraints. Full data model: see [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md).

## API (so far)

- `GET  /api/health` – DB + pgvector status
- `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET  /api/products?q=&category=&type=&sort=&page=&limit=` – search, filter, sort, paginate
  (`sort`: `relevance` (with `q`), `newest`, `price_asc`, `price_desc`, `ending_soon`; `type`: `fixed|auction`)
- `GET  /api/products/:id` – detail with specs, images and auction state (`reserve_met` only, never the reserve price)
- `GET  /api/categories`
- `GET  /api/placeholder?t=&c=&v=` – generated product images (seed data uses these so the app works offline)

Errors share one shape: `{ "error": { "code", "message", "details?" } }`.
