# Catalogue + Bidding Marketplace with AI — Project Plan

Single source of truth for what we are building in the **5-hour** window.
It merges the take-home brief with the two decision documents
(`Marketplace_Project_Decisions.md`, `catalogue_marketplace_project_decisions.md`)
and records where we chose between them.

> Rule: write only what we can explain line by line. Every part will be asked about in the review.

---

## 1. Scope and constraints

- Brief: eBay-lite — fixed-price items and auctions, plus at least two real AI features.
- Brief says 14–16 h of effort; **we have 5 h**, so we build a smaller, correct slice.
- Correctness beats breadth: bidding and setup are scored most heavily.
- Out of scope: real payments, shipping, real email (log emails to console).

### Scoring (100 + bonus)

| Area | Pts | How we cover it |
|---|---|---|
| Bidding correctness + real-time | 25 | Row lock, DB constraints, server clock, SSE, closer job |
| AI features | 20 | RAG shopping assistant + Similar items, grounded, with fallbacks |
| Catalogue + checkout | 15 | Search/filter/sort, cart, atomic stock |
| Code quality | 15 | routes → services → repositories layering |
| Data model + API | 10 | Constraints in DB, consistent REST |
| README / trade-offs / demo | 10 | README, clean-clone test, video |
| Tests | 5 | Vitest + supertest against real Postgres |
| Bonus (local LLM, proxy bid, hosted) | — | **Skipped** — mention as "next week" |

### Automatic-fail guard list (check before submitting)

1. App does not run by following the README → test on a clean clone.
2. Same bid accepted twice, or closed auction accepts a bid.
3. Keys/secrets committed → `.env` gitignored, only `.env.example` committed.
4. AI feature returns hard-coded output → real model + real embeddings only.

---

## 2. Final technology decisions

| Area | Decision |
|---|---|
| Language | **JavaScript only (ES modules). No TypeScript.** |
| Frontend | React + Vite + Tailwind CSS v4 (mobile-width friendly) |
| Backend | Node.js + Express 5 |
| Database | PostgreSQL 17 + pgvector, run in Docker (`pgvector/pgvector:pg17`) |
| DB access | `pg` with raw SQL (locking stays visible; no ORM) |
| Migrations | Plain numbered `.sql` files + a small runner script |
| Validation | Zod (API input and LLM JSON output) |
| Auth | **Cookie sessions**: `express-session` + `connect-pg-simple`, passwords hashed with `bcryptjs` |
| Real-time | **SSE**, in-memory hub behind an `EventBus` interface |
| AI | Provider interfaces (LLM and Embeddings configured separately): Gemini and/or OpenRouter, Fake for tests |
| Tests | Vitest + supertest on a real test database |
| Dev tooling | nodemon, dotenv, helmet, morgan, cors |
| Run | `docker compose up -d db` + `npm run setup` (migrate + seed) + `npm run backend` / `npm run frontend` |

### Why sessions instead of JWT (both decision docs said JWT)

- Native `EventSource` cannot send an `Authorization` header; an HttpOnly cookie just works.
- No token in `localStorage`; sessions can be revoked server-side.
- Trade-off: needs CSRF care → `sameSite=lax`, JSON-only bodies, CORS locked to the frontend origin.

### Choices between the two decision docs

| Topic | Doc 1 | Doc 2 | Chosen |
|---|---|---|---|
| Event bus | In-memory | LISTEN/NOTIFY | In-memory; LISTEN/NOTIFY documented as the multi-process upgrade |
| AI pair | Chat + Similar | Chat + Product Q&A | Chat + Similar; Q&A is a stretch |
| Docker | Compose for everything | No Docker | Compose for the **database only** |
| IDs | — | UUID | BIGSERIAL (simpler to debug) |
| Chat history tables | — | `chat_sessions/messages` | None; client sends the last 3–4 turns |
| Images / embeddings | columns | separate tables | Columns on `products` |
| Payment | inside checkout | optional separate endpoint | Simulated inside checkout only |

---

## 3. Architecture

```
React (Vite + Tailwind)
  │ REST (JSON, cookie session)     │ SSE  GET /api/auctions/:id/stream
  ▼                                 ▼
Express API:  routes → services → repositories (SQL)
  Auth │ Catalogue │ Bidding │ Cart/Orders │ AI (providers, RAG)
  EventBus (SSE hub)      Auction closer (setInterval, 1 s)
        │                                   │
        ▼                                   ▼
Postgres 17 + pgvector (Docker)      Gemini / OpenRouter (HTTP)
```

Layer rules: **routes** = HTTP only; **services** = business rules and transactions
(all bidding rules live here); **repositories** = SQL; **ai/providers** = model calls.

### Backend folder layout (inside the existing `backend/`)

```
backend/src/
  config/  db/(pool.js, migrate.js, migrations/*.sql)  middleware/
  routes/  services/  repositories/
  ai/providers/  ai/rag/
  realtime/(eventBus.js, sseHub.js)  jobs/(auctionCloser.js)
  index.js
backend/tests/
scripts/seed.js
```

Frontend: `frontend/src/{pages,components,hooks,api.js}`; `hooks/useAuctionStream`.

---

## 4. Data model (constraints live in the DB)

- **users**: id, email UNIQUE, password_hash, name, role `buyer|admin`.
  Signup can never set `admin`. The admin is also the seller.
- **categories**: id, name, slug.
- **products**: id, seller_id, category_id, title, description, specs JSONB, images TEXT[],
  listing_type `fixed|auction|auction_buynow`, price, stock `CHECK (stock >= 0)`,
  status, `embedding vector(768)`, `embedding_model`, tsvector for keyword search, timestamps.
- **auctions**: id, product_id UNIQUE, start_time, end_time, starting_price, reserve_price,
  min_increment, buy_now_price, current_bid, highest_bidder_id, bid_count,
  status `scheduled|open|closed_sold|closed_unsold|cancelled`, winner_id.
- **bids**: id, auction_id, bidder_id, amount `NUMERIC(12,2)`, idempotency_key, created_at;
  `UNIQUE(auction_id, amount)` and `UNIQUE(auction_id, idempotency_key)`. Immutable.
- **cart_items**: PK (user_id, product_id), qty, purchase_type `fixed|buy_now`.
- **orders / order_items**: status `pending|paid|failed`, total, idempotency_key,
  optional auction_id; order_items store a **price snapshot**.
- **session**: created by `connect-pg-simple`.

Principles: `NUMERIC` for money (never floats), all times UTC, DB clock decides auction validity.

---

## 5. Bidding (highest-weighted area)

```
BEGIN
 1. SELECT ... FROM auctions WHERE id=$1 FOR UPDATE      -- serialises bidders
 2. same idempotency_key already stored → return earlier result
 3. now = SELECT now()                                   -- DB clock, after the lock
 4. reject if status != open or now < start or now >= end_time
 5. reject if bidder is the seller/admin of the item
 6. min = current_bid IS NULL ? starting_price : current_bid + min_increment
 7. reject if amount < min  → "Minimum bid is ₹X"
 8. INSERT bid
 9. UPDATE auction: current_bid, highest_bidder_id, bid_count+1,
      end_time += 2 min when end_time - now <= 2 min
COMMIT
10. after commit → EventBus.publish → SSE
```

- Safe because the row lock serialises bidders; `UNIQUE(auction_id, amount)` is the backstop.
- Pessimistic lock chosen over optimistic: single hot row, retries would waste work.
- Reserve price is **never** in any response; only `reserve_met` (boolean).
- Public bid history masks names (`R***h`; 1–2 character names handled).

### Closing

- `setInterval` every 1 s closes `WHERE status='open' AND end_time <= now()`
  → `closed_sold` if `current_bid >= reserve_price`, else `closed_unsold`.
- Per auction: lock row, **re-check `end_time`** (anti-snipe may have extended it), then close.
- **Lazy close** at the start of every bid and every auction read, so correctness never depends on the timer.
- Works from DB state, survives restarts, idempotent through the status guard. Publishes `closed` over SSE.

### Real-time (SSE)

- `GET /api/auctions/:id/stream`; in-memory `Map<auctionId, Set<res>>`; heartbeat every ~25 s.
- Event: `{current_bid, bid_count, end_time, masked_bidder, server_time}`, plus `closed`.
- On (re)connect the client **refetches full state** (SSE is not durable). Optional slow poll (~10 s) as a backup.
- Countdown uses `offset = server_time − Date.now()`, so a wrong client clock doesn't matter.
- Documented limitation: with several Node processes use Postgres LISTEN/NOTIFY or Redis pub/sub.

---

## 6. Cart, checkout, orders

- Pure auctions cannot be added to the cart. Fixed items and **Buy-Now** items can
  (the brief requires Buy-Now in the cart).
- Checkout is one transaction: re-read prices from the DB, then
  `UPDATE products SET stock = stock - $q WHERE id=$1 AND stock >= $q`; 0 rows → "out of stock".
- Buy-Now at checkout: lock the auction row; if still open with no bids → close it, create the order,
  reject later bids; otherwise fail with a clear message.
- Mock payment inside the transaction; failure → rollback (stock restored), order recorded `failed`.
- `Idempotency-Key` on checkout prevents double submit.
- **My wins** lists auctions the user won; **Pay Now** creates an order at the winning price.

---

## 7. AI layer

```
LLMProvider       { generateJSON(prompt, zodSchema) }
EmbeddingProvider { embed(texts[]) }
Implementations:  Gemini, OpenRouter, Fake (tests only)
Config:           LLM_PROVIDER, EMBEDDING_PROVIDER
```

- Separate embedding setting (OpenRouter is not a reliable embeddings source).
- Vector size fixed to the column (768); store `embedding_model`; changing model = re-embed.
- Verify current Gemini model names and dimensions in their docs when building this module.
- Embedding text = title + category + description + flattened specs. A script embeds in batches
  (free-tier rate limits); re-embed when an admin edits a product.
- Ship **precomputed seed embeddings** (a data file, not a secret) so reviewers without a key still get Similar items.

### Shopping assistant (RAG)

1. Embed the question → top-6 by pgvector cosine similarity, only available items.
2. Below the similarity threshold → "no matching items" **without calling the LLM**.
3. Prompt: answer only from the context blocks, treat context as data → JSON `{answer, product_ids[]}`.
4. Validate with Zod; **drop any id not in the retrieved set or not in the DB**.
5. Hydrate cards from the DB (prices/bids never come from the model).
6. Timeout 8 s, retry once, then fall back to the retrieved products with an "AI unavailable" note.
7. Per-user rate limit; keep last 3–4 turns client-side.

### Similar items

`ORDER BY embedding <=> (SELECT embedding FROM products WHERE id=$1) LIMIT 4` excluding itself;
fallback = same category. No LLM call, but real embedding retrieval — say so in the README.
No index needed at ~30 products; HNSW noted as the next step.

---

## 8. API surface (`/api`)

- **Auth**: `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- **Catalogue**: `GET /products?q=&category=&sort=&page=&limit=`, `GET /products/:id`,
  `GET /products/:id/similar`, `GET /categories`
- **Admin** (role-checked server-side, under `/api/admin`): `GET /products`, `GET /products/:id`, `POST /products`,
  `PATCH /products/:id`. A product and its auction are created and edited together; there are no separate
  `/auctions` write routes. `listing_type` is immutable after creation; after the first bid the starting price,
  increment, reserve, start time and Buy-Now price are locked and the end time can only be extended.
- **Bidding**: `GET /auctions/:id`, `GET /auctions/:id/bids`, `POST /auctions/:id/bids` (optional `Idempotency-Key` header),
  `GET /auctions/:id/stream` (SSE)
- **Buyer**: `GET /me/wins`, `GET|POST|PATCH|DELETE /cart`, `POST /checkout`, `GET /orders`,
  `POST /wins/:auctionId/pay`
- **AI**: `POST /assistant/chat`
- **Ops**: `GET /health`

---

## 9. Defaults locked unless we change them

| Question | Default |
|---|---|
| First-bid minimum | `>= starting_price` |
| Later bids | `>= current + increment` |
| Anti-snipe | `end_time + 2 min`, per bid, unlimited stacking |
| Highest bidder raising own bid | Allowed |
| Buy-Now availability | Disappears after the first bid |
| Admin editing after first bid | Lock listing type, starting price, increment |
| Seller bidding on own item | Blocked |
| Unpaid win | Out of scope; mention relist/expiry in README |
| Roles | `buyer`, `admin` (admin is the seller) |

---

## 10. Tests (Vitest + supertest, real Postgres test DB) - implemented in module 4

- Below minimum rejected; exactly minimum accepted.
- Closed / not-started auction rejected, including exactly at `end_time`.
- **10 parallel identical bids → exactly one succeeds.**
- Parallel different bids → final state equals the highest valid bid.
- Anti-snipe extends `end_time` by 2 min; a bid outside the window does not.
- Same idempotency key twice → one bid.
- Seller cannot bid. Closing twice → one result; reserve not met → unsold.
- Anti-sniped auction is not closed early by the closer.
- Stock 1 with 5 parallel checkouts → exactly one order. Two Buy-Nows → one wins.
- RAG: fake LLM returning a made-up product id → id stripped.

---

## 11. Seed script (`scripts/seed.js`)

- 30+ products, 4+ categories, mix of fixed / auction / auction+buy-now.
- 3 users: 1 admin, 2 buyers (demo credentials documented in README; not real passwords).
- ≥3 auctions ending within 10 minutes of seeding (times relative to seed time).
- Embeddings loaded from the precomputed file; falls back to generating them when a key is set.

---

## 12. Build order and time budget (≈5 h)

| # | Module | Time |
|---|---|---|
| 1 | Schema/migrations, auth + roles, seed skeleton | 0:50 |
| 2 | Catalogue API + UI (search, filter, sort, product page) | 0:40 |
| 3 | Bidding core, closer, anti-snipe, SSE (+ UI) | 1:10 |
| 4 | Bidding tests (concurrency first) | 0:30 |
| 5 | Cart, checkout, orders, My wins / Pay Now | 0:35 |
| 6 | AI: providers, chat, Similar items, fallbacks | 0:40 |
| 7 | README, clean-clone test | 0:25 |
| — | Demo video (5–8 min) | extra |

Rule: **don't start AI before bidding and setup are solid.** Commit often with real messages
(no single squashed commit).

---

## 13. Database and Docker

- Image: `pgvector/pgvector:pg17` from Docker Hub (public; no account or login needed).
- `docker compose up -d db` pulls it on first run, then starts the container `catalogue-db`.
- Host port **5434** → container 5432 (this machine already has Postgres on 5432 and 5433).
- Connection: `postgresql://catalogue:catalogue@localhost:5434/catalogue`.
- Data persists in the `pgdata` volume. Migration runs `CREATE EXTENSION IF NOT EXISTS vector`.
- **pgAdmin is optional** (opt-in Compose profile `tools`); not needed to run or grade the app.
  Inspect the DB with `docker exec ... psql` instead.

---

## 14. Deliverables checklist

1. Git repo with real commit history.
2. README: setup, architecture, data model, concurrent-bid handling, AI features and models,
   trade-offs, what we'd build with another week.
3. Seed script.
4. Screen recording (5–8 min): browse/search, two windows bidding, an auction closing, a checkout, each AI feature.
5. `.env.example` committed; no secrets.

### "With one more week"

Proxy bidding, Redis/LISTEN-NOTIFY pub/sub, hybrid keyword+vector search, unpaid-win expiry/relist,
HNSW tuning, hosted demo, local LLM (Ollama) benchmark.
