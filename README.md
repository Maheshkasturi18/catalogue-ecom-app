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
| `GEMINI_API_KEY`       | (none) required for chat answers and `ai:embed`             |
| `LLM_PROVIDER` / `LLM_MODEL` | `gemini` / `gemini-3.5-flash-lite`                  |
| `EMBEDDING_PROVIDER` / `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` | `gemini` / `gemini-embedding-001` / `768` |
| `ASSISTANT_MIN_SIMILARITY` / `ASSISTANT_RATE_LIMIT_PER_MIN` | `0.6` / `10`                    |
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

## AI features (Gemini)

Two features share one embedding pipeline:

1. **Shopping assistant (RAG)** - the floating "Ask AI" button, `POST /api/assistant/chat`.
2. **Similar items** - "You might also like" on every product page, `GET /api/products/:id/similar`.

**Setup (optional: the app runs without a key and degrades gracefully):**

```powershell
# 1. Put your key in backend/.env (never commit it). Template: backend/.env.example
#    GEMINI_API_KEY=...        key from https://aistudio.google.com/apikey
npm --prefix backend run ai:check     # one real call to each service; prints PASS/FAIL, never the key
npm --prefix backend run ai:embed     # embeds the 37 seed products -> scripts/seedEmbeddings.json (commit it)
npm --prefix backend run db:seed      # loads those vectors into Postgres
```

The committed `seedEmbeddings.json` means reviewers **without** an API key still get real embedding-based Similar
items; only the assistant's chat answers need a key.

**How the assistant works**
1. The question is embedded (`RETRIEVAL_QUERY`) and the **6 nearest available products** are found with pgvector
   (`embedding <=> query`, cosine). Sold-out items and ended auctions are never retrieved.
2. If nothing is similar enough (`ASSISTANT_MIN_SIMILARITY`), it says so **without calling the LLM**.
3. The model receives only those products as context and must return JSON `{answer, product_ids}`, requested with a
   JSON Schema and **validated with Zod**. Bad JSON gets one retry.
4. **Every returned id is checked against the retrieved set.** An invented id (or a real product that was not in the
   context) makes us discard the model's text and show the retrieved products instead.
5. Product cards are built from the **database**, so prices and bids never come from the model (the model is told not to quote prices).
6. Failures (timeout, 429, bad output, no key, no embeddings) fall back to retrieved or keyword results, so the page never breaks.

Other safeguards: product and user text is escaped and wrapped in tags the model is told are *data, not instructions*;
a per-user (or per-IP) limit of 10 questions a minute; the last 4 chat turns only.

**Provider choice is configuration** (`LLM_PROVIDER`, `EMBEDDING_PROVIDER`, `*_MODEL`): defaults are
`gemini-3.5-flash-lite` for chat and `gemini-embedding-001` at 768 dimensions (the `vector(768)` column).
All Gemini HTTP details live in `backend/src/ai/providers/gemini/`; another provider only has to implement
`complete({system, prompt, jsonSchema})` or `embed(texts, {kind})`. A `fake` provider exists for tests only and
refuses to start outside `NODE_ENV=test`, so the running app can never return canned AI output.
Changing the embedding model means re-embedding everything (`embedding_model` is stored per product).

**Limitations:** the assistant answers by *meaning*, so it cannot do aggregate or numeric questions such as "what is the cheapest item?" or "under 5000" (it says it found nothing; the catalogue's sort and search box do that). It embeds only the latest message, so a vague follow-up ("and cheaper ones?") may find no match. `ASSISTANT_MIN_SIMILARITY` is 0.6, chosen from real scores: relevant questions scored 0.63 to 0.70 and unrelated ones 0.50 to 0.58.

**Caveats:** with ~37 products no vector index is needed (HNSW is the next step at scale); embeddings and the
model name are verified against Google's current docs but the free tier's limits vary, so calls are batched,
retried with backoff and rate-limited. Calibrate `ASSISTANT_MIN_SIMILARITY` with `npm run ai:check`.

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
- AI: `POST /api/assistant/chat` `{message, history?}`, `GET /api/products/:id/similar`
- Buyer: `GET|POST /api/cart(/items)`, `PATCH|DELETE /api/cart/items/:productId`, `POST /api/checkout`, `GET /api/orders(/:id)`,
  `GET /api/me/wins`, `POST /api/wins/:auctionId/pay` (all need an `Idempotency-Key` header for POSTs that spend money)
- Admin (role `admin`): `GET|POST /api/admin/products`, `GET|PATCH /api/admin/products/:id`
- `GET  /api/placeholder?t=&c=&v=` – generated product images (seed data uses these so the app works offline)

Errors share one shape: `{ "error": { "code", "message", "details?" } }`.
