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


## Tests

```powershell
npm run db:up     # the test database lives in the same Postgres container
npm test          # Vitest + supertest, 120+ tests, about 30 s
```

Tests use a **separate real Postgres database** (`catalogue_test`, created and migrated
automatically; override with `TEST_DATABASE_URL`). They refuse to run against any database whose name
does not end in `_test`, so development data is never touched. Test files run one after another;
concurrency is exercised inside the tests with parallel HTTP requests.

What is covered, bidding first:
- bid amount rules (first bid, increment, exactly-at-minimum, one paisa below, invalid and decimal amounts)
- closed, not-started and cancelled auctions, including a bid that starts before the end time but waits for the lock past it
- **10 parallel identical bids: exactly one wins**; parallel different amounts end on the highest; the database unique constraint as a backstop
- anti-sniping (+2 min, outside the window, repeated), idempotency keys (retry, double click, key reuse)
- closing (reserve met / not met / no bids, idempotent, two closers at once, lazy close) and the closer-vs-extension race
- SSE: a bid reaches another viewer in under 2 s, masked bidder, no leaks, per-auction isolation, closed event
- reserve price and user ids never appear in a public response
- auth (buyer-only signup, bcrypt, generic login errors, session handling, role checks), catalogue (search, filters, sorts, pagination), admin validation and post-bid locking

The two most important safety properties were also checked by **mutation**: removing the row lock, or
using `now()` instead of `clock_timestamp()`, makes tests fail.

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

## Cart, checkout and orders

- **Cart:** fixed-price items and Buy-Now items only (pure auctions are bid on, not carted). The cart stores
  product + quantity, never a price: prices and availability are re-read from the database every time.
- **Checkout** (`POST /api/checkout`) is one transaction. For each line it runs
  `UPDATE products SET stock = stock - $q WHERE id = $1 AND stock >= $q` and checks the affected rows (never
  read-then-write), so the last unit can only be sold once. Any failure rolls the whole order back, so a cart is
  bought completely or not at all. `CHECK (stock >= 0)` is the database backstop. Order lines store a price snapshot.
- **Buy-Now** locks the auction row (the same lock bidders use), requires that no bid exists and that the auction is
  still open, then closes it in the buyer's favour. A Buy-Now and a bid arriving together: exactly one wins.
- **Mock payment** runs inside the transaction. A decline rolls back stock and auction state, records a `failed`
  order and keeps the cart. The UI has a "simulate a declined payment" checkbox for demos; no card data is collected.
  Trade-off: calling a payment provider inside a DB transaction would hold locks during a network call, so a real
  gateway would use a reservation + webhook flow instead.
- **Idempotency:** every purchase attempt sends an `Idempotency-Key`; `UNIQUE(buyer_id, idempotency_key)` plus a
  per-buyer advisory lock means a double click or retry returns the first order instead of creating a second.
- **My wins / Pay Now:** `GET /api/me/wins` lists auctions won; `POST /api/wins/:auctionId/pay` creates an order at
  the winning price. A win can be paid once (a unique index backs this up); a declined attempt leaves it payable.
  Unpaid wins never expire (out of scope; the next step would be an expiry + relist job).
- **Emails** are logged to the API console (real email is out of scope): order confirmation and "you won".

## How bidding works

- **Concurrency:** `POST /api/auctions/:id/bids` runs in one transaction that first takes
  `SELECT ... FOR UPDATE` on the auction row. Bidders on the same auction queue on that lock, so the
  "is this bid high enough?" check and the write never interleave. The second of two identical
  simultaneous bids sees the first one's result and is rejected. `UNIQUE(auction_id, amount)` and
  `UNIQUE(auction_id, idempotency_key)` are a database-level backstop.
- **Server clock:** every time decision uses `clock_timestamp()` read *after* the lock is held (not
  `now()`, which is frozen at transaction start). The browser countdown is display only.
- **Anti-sniping:** a valid bid in the last 2 minutes adds 2 minutes to `end_time` (per bid, unlimited).
- **Closing:** a job runs every second and a lazy check runs on every read and bid. Both use one
  idempotent `UPDATE ... WHERE status IN ('open','scheduled') AND end_time <= clock_timestamp()`.
  If a bid extended `end_time` while the closer waited for the row lock, Postgres re-checks the
  condition and the auction stays open. Reserve met => `closed_sold` with a winner, otherwise `closed_unsold`.
- **Retries:** the UI sends an `Idempotency-Key` per bid attempt and retries once on a network/gateway
  error. The server returns the earlier result instead of bidding twice.
- **Live updates:** Server-Sent Events (`GET /api/auctions/:id/stream`). Events are published only
  after the transaction commits. SSE is not durable, so the client refetches the full state on every
  (re)connect and every 10 s as a safety net. SSE was chosen over WebSockets because only
  server-to-browser pushes are needed (bids are normal POSTs) and it reconnects automatically.
  Limitation: the in-memory event bus reaches only clients on the same Node process; for several
  processes swap in Postgres `LISTEN/NOTIFY` or Redis pub/sub behind the same `EventBus` interface.
- **Privacy:** the reserve price is never returned by a public endpoint (only `reserve_met`); bidder
  names are masked ("R***l").
- **Rules chosen:** first bid >= starting price, later bids >= current + increment; the highest bidder
  may raise their own bid; sellers/admins cannot bid; Buy-Now disappears after the first bid.

## API (so far)

- `GET  /api/health` – DB + pgvector status
- `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET  /api/products?q=&category=&type=&sort=&page=&limit=` – search, filter, sort, paginate
  (`sort`: `relevance` (with `q`), `newest`, `price_asc`, `price_desc`, `ending_soon`; `type`: `fixed|auction`)
- `GET  /api/products/:id` – detail with specs, images and auction state (`reserve_met` only, never the reserve price)
- `GET  /api/categories`
- `GET  /api/auctions/:id`, `GET /api/auctions/:id/bids`, `POST /api/auctions/:id/bids`, `GET /api/auctions/:id/stream`
- Buyer: `GET|POST /api/cart(/items)`, `PATCH|DELETE /api/cart/items/:productId`, `POST /api/checkout`, `GET /api/orders(/:id)`,
  `GET /api/me/wins`, `POST /api/wins/:auctionId/pay` (all need an `Idempotency-Key` header for POSTs that spend money)
- Admin (role `admin`): `GET|POST /api/admin/products`, `GET|PATCH /api/admin/products/:id`
- `GET  /api/placeholder?t=&c=&v=` – generated product images (seed data uses these so the app works offline)

Errors share one shape: `{ "error": { "code", "message", "details?" } }`.
