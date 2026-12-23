# Catalogue + Bidding Marketplace with AI

An eBay-style marketplace: some items sell at a fixed price, others by auction (optionally with Buy-Now).
Buyers browse, search, bid live, add to cart and check out with a mocked payment. Two AI features sit on top of
the catalogue: a **shopping assistant** (RAG over the catalogue) and **similar items** (embeddings).

**Stack:** React + Vite + Tailwind CSS (frontend) · Node.js + Express 5 (backend) · PostgreSQL 17 + pgvector (Docker) ·
Server-Sent Events for live bids · Gemini for chat and embeddings · Vitest + supertest (real Postgres) for tests.

**Contents:** [Run it](#run-it-about-3-minutes) · [Features](#features) · [Architecture](#architecture) ·
[Data model](#data-model) · [Concurrent bids](#how-concurrent-bids-are-handled) · [AI features](#ai-features) ·
[API](#api-overview) · [Tests](#tests) · [Trade-offs](#trade-offs-and-known-limitations) · [One more week](#with-one-more-week)

| Folder | What it is |
|---|---|
| `frontend/` | React single-page app (dev server on http://localhost:5173, proxies `/api`) |
| `backend/` | Express API on http://localhost:4000, SQL migrations, seed script, tests |
| `docker-compose.yml` | Postgres + pgvector (`pgvector/pgvector:pg17`) on host port **5434** |

---

## Run it (about 3 minutes)

**You need:** Node.js 20+, Git, and **Docker Desktop running** (it provides the database; the image downloads
from Docker Hub automatically, no account needed).

```powershell
git clone <repo-url>
cd catalogue-e-commerce-app
npm install        # root tooling only
npm start          # installs backend + frontend, starts the DB, migrates, seeds, runs API + web
```

Open **http://localhost:5173**. Stop with Ctrl+C. Next time, `npm run dev` is enough (the database container keeps
running; `npm run db:up` restarts it).

`npm start` does, in order: `npm run install:all` → `docker compose up -d --wait db` → `db:migrate` → `db:seed` → `dev`.

### Demo accounts (seeded, local only)

| Role | Email | Password |
|---|---|---|
| Admin / seller | admin@marketplace.test | Password123! |
| Buyer | buyer1@marketplace.test | Password123! |
| Buyer | buyer2@marketplace.test | Password123! |

Public signup always creates a **buyer**; a client can never choose the admin role.

### The seed (re-runnable)

`npm --prefix backend run db:seed` creates **41 products in 5 categories** (27 fixed price, 14 auctions; 6 of those
with Buy-Now), some auctions with existing bids, one scheduled auction, one out-of-stock item and one with a single
unit (handy for checkout demos). **Three auctions end within 10 minutes of seeding** (about 4, 7 and 9 minutes) so a
reviewer can watch auctions close live.

> The seed **resets products, auctions, bids, carts and orders** every run (users are kept), so auction times start
> fresh. Run it again whenever the live auctions have ended.

### AI features need a key (optional)

The whole app works without one: **Similar items** uses vectors that are committed in
`backend/scripts/seedEmbeddings.json`, and the assistant falls back to keyword search. For real assistant answers,
create `backend/.env` from the template and set your key (free key: https://aistudio.google.com/apikey):

```powershell
Copy-Item backend\.env.example backend\.env
```

```bash
# macOS / Linux
cp backend/.env.example backend/.env
```

Then edit `backend/.env`, set `GEMINI_API_KEY=...`, and check it with one real call to each service
(prints PASS/FAIL, never the key):

```powershell
npm --prefix backend run ai:check
```

- `backend/.env` is git-ignored; only `backend/.env.example` (placeholders) is committed.
- The API restarts itself when `.env` changes. `http://localhost:4000/api/health` shows the AI status
  (`ai.llm.ready: true` once the key is loaded).
- After adding **new products**, embed them with `npm --prefix backend run ai:embed -- --db`
  (listings created or edited by an admin are embedded automatically).
- To regenerate the committed vectors: `npm --prefix backend run ai:embed`.

### Tests

```powershell
npm test      # needs the database container running; about 30 seconds; 65 bidding tests
```

### Troubleshooting

| Symptom | Fix |
|---|---|
| `docker compose` cannot connect | Start Docker Desktop and wait until it says running |
| Port 5432/5433 already used | Not an issue: the container uses **5434** on purpose (many machines have a local Postgres) |
| Port 4000 or 5173 already used | Run the API with `PORT=4100` and set `VITE_API_PROXY=http://localhost:4100` for the frontend; Vite picks the next free web port by itself |
| Catalogue shows "Route not found" | The frontend is calling the API without the `/api` prefix: remove `VITE_API_URL` (the default `/api` goes through the dev proxy) or set it to `http://localhost:4000/api`, then restart `npm run dev` |
| Chat says "AI assistant is unavailable" | `GEMINI_API_KEY` missing or products not embedded. Open `/api/health` and see `ai.problems`; in dev the chat also shows a "Dev note" |
| Want a clean database | `npm run db:reset` (deletes all data, then migrates and seeds) |
| Optional DB UI | `docker compose --profile tools up -d pgadmin`, then http://localhost:5050 (host `db`, port `5432`, user/password `catalogue`) |

---

## Features

- **Catalogue:** product grid, search by title, description, category, price or listing type (partial words work), category filter, listing-type filter,
  sort by newest / price / **ending soon**, pagination, product page with images, specs and live price or bid.
- **Listing types:** fixed price · auction · auction with Buy-Now.
- **Users & roles:** signup/login (bcrypt, cookie sessions), `buyer` and `admin` (the seller). Admin creates and
  edits listings and auctions (start/end, starting price, **secret reserve**, minimum increment, Buy-Now price).
- **Bidding:** server-enforced increment, live updates in under 2 s, countdown from the server clock, anti-sniping,
  masked bid history (`R***l`), reserve logic, **Pay Now** on the ended auction page and under **My wins**.
- **Cart & checkout:** fixed-price and Buy-Now items, mock payment, order history, stock that cannot oversell.
- **AI:** shopping assistant (RAG) and similar items, each with fallbacks that keep the page working.

---

## Architecture

### System overview

```mermaid
flowchart LR
    Browser["Browser<br/>React + Vite + Tailwind"]

    subgraph API["Express API (Node.js)"]
        direction TB
        Routes["routes"] --> Controllers["controllers"] --> Services["services<br/>(business rules)"] --> Queries["queries<br/>(raw SQL)"]
        Closer["auction closer<br/>(every 1 s)"] --> Services
        Services --> Bus["event bus"]
    end

    DB[("PostgreSQL 17 + pgvector<br/>(Docker)")]
    Gemini["Gemini API<br/>chat + embeddings"]

    Browser -- "REST (JSON, cookie session)" --> Routes
    Bus -- "SSE: live bids" --> Browser
    Queries --> DB
    Services -- "AI providers" --> Gemini
```

### Backend layers

Each layer only calls the one below it. Code lives in `backend/src/`:

| Folder | Responsibility | Example |
|---|---|---|
| `routes/` | Maps a URL to a handler and its middleware. No logic. | `routes/auctions.js` |
| `controllers/` | HTTP in and out: reads the request, calls a service, sends the response. | `controllers/auction.js` |
| `validation/` | Zod schemas for request input. | `validation/auction.js` |
| `services/` | Business rules and transactions. All bidding rules live in `auctionService.js`. | `services/auctionService.js` |
| `queries/` | One SQL statement per function. | `queries/auction.js` |

Supporting folders:

| Folder | Responsibility |
|---|---|
| `middleware/` | Login and role checks, validation, error handler, chat rate limit |
| `realtime/` | In-memory event bus and the SSE stream |
| `jobs/` | The auction closer that runs every second |
| `ai/` | Model providers (Gemini) and the RAG assistant |
| `db/` | Connection pool and SQL migrations |
| `config/`, `utils/` | Settings read from `.env`; small shared helpers |

Raw SQL via `pg` (no ORM) keeps `SELECT ... FOR UPDATE` and the transaction boundaries visible.

### Example: placing a bid

1. The browser sends `POST /api/auctions/7/bids` with the amount and an `Idempotency-Key` header.
2. `routes/auctions.js` runs the login and validation middleware, then calls the controller.
3. `controllers/auction.js` passes the clean input to `auctionService.placeBid`.
4. `services/auctionService.js` opens a transaction, locks the auction row and checks every rule.
5. `queries/auction.js` runs the SQL for each step (lock, read rules, insert bid, update auction).
6. After the commit, the event bus pushes the new state over SSE to everyone watching that auction.

### Data model

Money is `NUMERIC(12,2)` (never floats), all times are `timestamptz` (UTC), and the rules that must never break are
**database constraints**, not only application code.

| Table | Purpose | Notable constraints |
|---|---|---|
| `users` | accounts | unique `lower(email)`, `role IN ('buyer','admin')` |
| `categories` | product categories | unique name and slug |
| `products` | listings (fixed or auction) | `CHECK (stock >= 0)`, fixed listings require a price, `embedding vector(768)` + `embedding_model`, generated `tsvector` for search |
| `auctions` | one per auction product | `end_time > start_time`, `reserve_price >= starting_price`, `buy_now_price > starting_price`, status enum, `product_id` unique |
| `bids` | immutable history | **`UNIQUE(auction_id, amount)`** and **`UNIQUE(auction_id, idempotency_key)`** |
| `cart_items` | cart (stores no price) | PK `(user_id, product_id)` |
| `orders`, `order_items` | purchases, with a **price snapshot** per line | `UNIQUE(buyer_id, idempotency_key)`, unique index so an auction is paid once |
| `session` | login sessions (connect-pg-simple) | |

Migrations are numbered SQL files in `backend/src/db/migrations/`, applied by `npm run db:migrate`.

---

## How concurrent bids are handled

`POST /api/auctions/:id/bids` runs in **one transaction** that begins with `SELECT ... FOR UPDATE` on the auction row.
Everyone bidding on that auction queues on that lock, so "is this bid high enough?" and "write the bid" can never
interleave between two bidders: the second of two identical simultaneous bids sees the first one's result and is rejected.

1. take the row lock; 2. if the `Idempotency-Key` was already used by this user, return the earlier result;
3. read the rules' inputs **after** the lock with the database clock; 4. reject if the auction is not open / ended /
not started, or the bidder is the seller/an admin, or already the highest bidder; 5. reject unless `amount >= starting price` (first bid) or
`>= current + increment`; 6. insert the bid and update the auction (extend `end_time` by 2 min if inside the last 2 min);
7. commit, **then** publish the SSE event (never announce a bid that rolled back).

- **Why a lock, not optimistic retries:** an auction is one hot row; a short pessimistic lock is simpler and wastes no work.
- **Clock:** time decisions use `clock_timestamp()` read after the lock, **not** `now()` (frozen at transaction start, so a bid
  that waited on the lock past the end time could wrongly be accepted). A test proves this.
- **Backstops:** the two unique constraints make a duplicate amount or a duplicate retry impossible even if the code were wrong.
- **Money:** amounts are validated as decimal strings and compared by Postgres as `NUMERIC`.
- **Closing:** a job runs every second and every read/bid also closes expired auctions lazily. Both use one
  idempotent `UPDATE ... WHERE status IN ('open','scheduled') AND end_time <= clock_timestamp()`. If a bid extended the
  auction while the closer waited for the row lock, Postgres re-checks the condition and the auction stays open.
  Reserve met → `closed_sold` with a winner, otherwise `closed_unsold`. It works from database state, so restarts lose nothing.
- **Retries:** the browser sends an `Idempotency-Key` per attempt and retries once on a network/gateway error.
- **Privacy:** the reserve price is never returned by a public endpoint (only `reserve_met`); bidder names are masked.

**Rules chosen:**
- First bid ≥ starting price; later bids ≥ current bid + increment.
- The current highest bidder cannot bid again until someone outbids them (`ALREADY_HIGHEST_BIDDER`). Without proxy bidding it
  would only raise their own price, and it could be used to keep extending the end time.
- Sellers and admins cannot bid.
- Anti-sniping extends the end time by 2 minutes per qualifying bid, with no cap.
- Buy-Now disappears after the first bid.
- After the first bid, the starting price, increment, reserve and start/Buy-Now settings are locked, and the end time can only be extended.

### Live updates: why SSE

Bids are normal POSTs; only "something changed" must be pushed to viewers, so one-way **Server-Sent Events** is enough
(plain HTTP, automatic reconnect, no extra protocol) and simpler than WebSockets. Polling would be slower and wasteful.
SSE is **not durable**, so the client refetches the full auction state on every (re)connect and every 10 s as a safety
net; the countdown uses a server-time offset so a wrong device clock does not matter.
*Limitation:* the in-memory event bus only reaches viewers on the same Node process. With several API processes, swap
the event bus for Postgres `LISTEN/NOTIFY` or Redis pub/sub (the interface is two methods).

### Cart, checkout and orders

- The cart stores product + quantity, **never a price**: price and availability are re-read from the database every time.
- Checkout is **one transaction**. Per line it runs `UPDATE products SET stock = stock - $q WHERE id = $1 AND stock >= $q`
  and checks the affected rows (never read-then-write), so the last unit sells once; any failure rolls back the whole order.
  Order lines keep a **price snapshot**.
- **Buy-Now** locks the auction row (the same lock bidders use), requires no bid yet and the auction still open, then closes it
  for the buyer. A Buy-Now racing a bid: exactly one wins.
- **Mock payment** runs inside the transaction. A decline rolls back stock and auctions, records a `failed` order and keeps the
  cart. The UI has a "simulate a declined payment" checkbox; no card data is collected.
- **No double charge:** per-purchase `Idempotency-Key`, plus a per-buyer advisory lock, so a double click or retry returns the first order.
  Checkouts lock rows in product-id order, so two buyers with opposite cart orders cannot deadlock.
- **Pay Now for a won auction:** the winner can pay on the ended auction page or under **My wins**. A win can be paid once (a unique
  index backs this up), and a declined attempt leaves it payable.
- "Emails" (order confirmation, "you won") are written to the API console; real email is out of scope.

---

## AI features

| Feature | Where | What it does |
|---|---|---|
| **Shopping assistant (RAG)** | floating **Ask AI** button, `POST /api/assistant/chat` | answers questions about the catalogue and recommends real products |
| **Similar items** | "You might also like" on each product, `GET /api/products/:id/similar` | nearest products by meaning (pgvector); no LLM call, but real embedding retrieval |

**Models (configurable):** chat `gemini-3.5-flash-lite`; embeddings `gemini-embedding-001` at **768 dimensions**
(the `vector(768)` column). The provider is chosen by configuration (`LLM_PROVIDER`, `EMBEDDING_PROVIDER`, `*_MODEL`); a provider only
has to implement `complete({system, prompt, jsonSchema})` or `embed(texts, {kind})`. All Gemini HTTP details live in
`backend/src/ai/providers/gemini/`. A `fake` provider exists for tests only and refuses to start outside `NODE_ENV=test`,
so the running app can never return canned "AI" output.

**Embedding pipeline:** a product is embedded from its title, category, description and specs
(`RETRIEVAL_DOCUMENT`); questions use `RETRIEVAL_QUERY`. Vectors are always cut to 768 and re-normalised, and the model
name is stored per product (changing the model means re-embedding).

**Assistant flow**
1. Embed the question and fetch the **6 nearest available products** with pgvector (`embedding <=> query`, cosine).
   Sold-out items and ended auctions are never retrieved.
2. If nothing is similar enough (`ASSISTANT_MIN_SIMILARITY`, default 0.6, calibrated on real scores: relevant 0.63–0.70, unrelated
   0.50–0.58), say so **without calling the model**.
3. Ask the model for `{answer, product_ids}` using only those products as context. The reply is requested with a JSON Schema and
   **validated with Zod**; invalid output gets one retry.
4. **Every returned id must be in the retrieved set.** An invented id (or a real product outside the context) makes us discard the
   model's text and show the retrieved products instead.
5. Product cards come from the **database**, so prices and bids never come from the model (the model is told not to quote prices).
6. Any AI failure (timeout, 429, bad output, no key, no embeddings) falls back to retrieved or keyword results; the page keeps working.

**Safeguards:** product and shopper text is escaped and fenced as untrusted *data*; 10 questions per minute per user/IP; the last 4
chat turns only; model calls time out after 8 s.

**Limitations:** it answers by meaning, so aggregate or numeric questions ("the cheapest item", "under 5000") find nothing (use sort and
search); it embeds only the latest message, so a vague follow-up may find no match; free-tier limits vary, so calls are batched,
retried with backoff and rate-limited.

---

## API overview

All JSON under `/api`. Errors share one shape: `{ "error": { "code", "message", "details?" } }`. POSTs that spend money accept an
`Idempotency-Key` header.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/signup`, `/auth/login`, `/auth/logout`, `GET /auth/me` |
| Catalogue | `GET /products?q=&category=&type=&sort=&page=&limit=`, `GET /products/:id`, `GET /products/:id/similar`, `GET /categories`, `GET /health` |
| Bidding | `GET /auctions/:id`, `GET /auctions/:id/bids`, `POST /auctions/:id/bids`, `GET /auctions/:id/stream` (SSE) |
| Cart & orders (buyers) | `GET/POST /cart(/items)`, `PATCH/DELETE /cart/items/:productId`, `POST /checkout`, `GET /orders(/:id)`, `GET /me/wins`, `POST /wins/:auctionId/pay` |
| AI | `POST /assistant/chat` `{message, history?}` |
| Admin (role `admin`) | `GET/POST /admin/products`, `GET/PATCH /admin/products/:id` |

Sort values: `relevance` (with `q`), `newest`, `price_asc`, `price_desc`, `ending_soon`.

### Configuration (`backend/.env`, all optional)

| Variable | Default |
|---|---|
| `PORT` / `CORS_ORIGIN` / `NODE_ENV` | `4000` / `http://localhost:5173` / `development` |
| `SESSION_SECRET` | dev placeholder (**required** when `NODE_ENV=production`) |
| `DATABASE_URL` | `postgresql://catalogue:catalogue@localhost:5434/catalogue` |
| `GEMINI_API_KEY` | none (needed only for chat answers and embedding new products) |
| `LLM_PROVIDER` / `LLM_MODEL` / `LLM_TIMEOUT_MS` | `gemini` / `gemini-3.5-flash-lite` / `8000` |
| `EMBEDDING_PROVIDER` / `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` | `gemini` / `gemini-embedding-001` / `768` |
| `ASSISTANT_MIN_SIMILARITY` / `ASSISTANT_RATE_LIMIT_PER_MIN` | `0.6` / `10` |

---

## Tests

`npm test` runs **65 tests** with Vitest + supertest against a **separate real Postgres database** (`catalogue_test`, created and
migrated automatically; they refuse to run on any database whose name does not end in `_test`). Test files run one after another;
concurrency is exercised *inside* tests with parallel HTTP requests. The suite covers the bidding rules:

- **`bidding.test.js`:** increment and exact-minimum rules, who may bid (including the leader), closed/not-started/cancelled auctions,
  a bid that began before the end but waited on the lock past it, **10 parallel identical bids → exactly one wins**, parallel different
  amounts, anti-sniping, idempotency, and the winner's pay flags.
- **`closing.test.js`:** reserve met / not met / none, idempotent, two closers at once, lazy close, closer vs. anti-snipe race.
- **`realtime.test.js`:** a bid reaches another viewer in under 2 s, masked, no leaks, per-auction isolation.
- **`buynow.test.js`:** Buy-Now ends an auction, and a Buy-Now racing a bid has exactly one winner.

The row lock and the `clock_timestamp()` choice were also **mutation-checked** (temporarily removing each made tests fail).

---

## Trade-offs and known limitations

**Design decisions**
- **One row lock per auction (pessimistic) instead of optimistic retries.** Bids on the same auction are handled one at a time, which keeps the rules simple and
  correct. The cost is that one auction cannot process bids in parallel, which is fine because an auction is a single hot row.
- **Cookie sessions instead of JWT.** The session lives in Postgres and the browser holds only an HttpOnly cookie (`SameSite=Lax`, 24-hour lifetime). A cookie works with the
  browser's `EventSource` (live bids), which cannot send an Authorization header, and a session can be revoked or its role changed at once. The cost: no CSRF tokens and no login rate limiting.
- **The highest bidder cannot bid again** until someone outbids them. Without proxy bidding, rebidding only raises their own price and could be used to keep extending the end time.
- **The mock payment runs inside the database transaction.** That is simple and safe for a mock; a real gateway needs a reservation step and a webhook so locks are not held during a network call.

**Known gaps**
- **Any admin can edit any listing.** There is no per-seller ownership check yet.
- **Security basics are missing:** no CSRF tokens and no login rate limiting; a hosted deployment on different domains would also need `SameSite=None; Secure`.
- **Tests cover only the bidding rules** (bidding, closing, live updates, Buy-Now). Checkout, cart, auth, admin and the AI features have no automated tests.
- **Anti-sniping has no cap**, so late bids can keep extending an auction, and idempotency keys are never cleaned up. Unpaid wins never expire.
- **Emails are only printed to the API console**, and product images are placeholder links from a third-party service (`placehold.co`, needs internet). There is no image upload; admins can paste image URLs.
- **Prices are in INR only.**

**AI and search**
- Assistant answers are grounded in the catalogue (real products, prices read from the database, invented ids rejected), but their quality depends on the model. Vague questions can
  still return loosely related picks, and I did not run a formal accuracy evaluation.
- It answers by meaning, so numeric or aggregate questions ("the cheapest item", "under 5000") are not understood; use the sort and search box.
- The free-tier Gemini models limit speed and quota, so calls are batched, retried and rate-limited, and the app falls back to keyword results when a call fails.
- Product vectors are stored in Postgres (`products.embedding`), and the seed vectors are also committed as `backend/scripts/seedEmbeddings.json` so the app works without an API key.
  There is no vector index: Postgres compares every product, which is fine for about 40 products.
- Search uses Postgres full-text search and substring matching. It does not understand synonyms or phrases like "under 50k".

**Scale**
- One API process: the event bus for live bids and the chat rate limiter are in memory, so they only work on a single server.
- The app has not been load-tested with many simultaneous users.

## With one more week

In order of priority:

1. **Proxy bidding.** A buyer sets a maximum and the system bids for them, reusing the same row lock.
2. **Tests and CI.** Cover checkout, cart, auth and admin, and add a CI workflow that runs lint and tests on every push.
3. **Close the security gaps.** Per-seller ownership checks, CSRF protection and login rate limiting.
4. **Load test the bid path** with many simultaneous bidders, and publish the results.
5. **Notifications.** Outbid and winner emails sent through a small job queue, and expiry for unpaid wins.
6. **Search and AI.** An HNSW vector index, hybrid keyword and vector search, natural-language queries such as "red leather sofa under 50k", a seller listing assistant and price guidance.
7. **Release process.** A hosted demo with automated deploys, feature branches merged through pull requests, and a versioned API (`/api/v1`).

After that: a real payment gateway with webhooks, image upload, Redis so live bids work across several servers, and a better UI/UX.
