# Demo script (5 to 8 minutes)

The brief asks for: browse and search, two windows bidding against each other, an auction closing, a checkout, and each AI feature.

## Before you press record

1. Docker Desktop running, then `npm start` (or `npm run db:up`, `npm --prefix backend run db:seed`, `npm run dev`).
   **Run the seed right before recording**: it makes three auctions end in about 4, 7 and 9 minutes. You have roughly 4 minutes before
   the first one ends, so start with the catalogue and bidding, and do the closing at the end.
2. Put your Gemini key in `backend/.env` and run `npm --prefix backend run ai:check` (all PASS).
3. **Two windows, two users.** Browser tabs share one login, so use a normal window **and a private/incognito window** (or two
   different browsers): buyer1 in one, buyer2 in the other. Place them side by side.
4. Optional: a third place for the admin (log in as admin in the normal window afterwards).

## Walkthrough

| Min | Do | Say |
|---|---|---|
| 0:00 | Home page. Type `headphones`, then `head` (partial word). Click a category, sort by **Ending soon**, filter **Auctions**. | Search, filters and sort run in Postgres; filters live in the URL. |
| 0:45 | Open **Vintage Denim Jacket** (an auction ending in a few minutes). | The countdown uses the server's clock, not mine. |
| 1:15 | Window A (buyer1): bid exactly the minimum. Window B (buyer2) is already on the same page: point at the live update **without refreshing**. | New bids reach everyone within a second over SSE. |
| 1:45 | In B, try a bid **below** the minimum, then bid the minimum. | The server rejects it with a clear message; rules are enforced server-side. |
| 2:15 | Click **Place bid** twice quickly in A (double click). | An idempotency key means two clicks make one bid. |
| 2:30 | Explain concurrency while showing the bid history (names are masked, `R***l`). | One transaction with `SELECT ... FOR UPDATE`; unique constraints as a backstop; see README. |
| 3:00 | Open the auction ending in about 2 minutes (or wait). Bid in the **last 2 minutes**: the "time was added" banner appears. | Anti-sniping extends by 2 minutes. |
| 3:45 | Fixed-price item: **Add to cart**. Add a **Buy-Now** auction item too. Open the cart. | The cart stores no prices; they are re-read every time. |
| 4:15 | Tick **simulate a declined payment**, pay: see the error. Untick, pay: order confirmed. Show **Orders**. | A decline rolls everything back; success takes stock atomically. |
| 4:45 | Open the item with **1 in stock** from two windows and buy at the same moment (or describe the test). | Exactly one buyer gets the last unit. |
| 5:15 | **Ask AI**: "wireless headphones", then "a gift for someone who runs", then something unrelated ("quantum physics textbook"). | RAG: retrieve with pgvector, answer only from those products, validate ids, cards come from the database. The unrelated one says "no match" without calling the model. |
| 6:15 | A product page: **You might also like**. | Nearest neighbours by embedding; works even without an API key (committed vectors). |
| 6:45 | Let an auction close (the 4/7/9 minute ones). Show **My wins** and **Pay Now** for the winner, and the "no sale" result for an unmet reserve. | A server-side job closes auctions; the browser never decides. |
| 7:30 | Admin: **Manage listings**, edit an auction with bids (fields locked). | After the first bid the rules cannot change; the reserve is never shown to buyers. |
| 7:45 | Close with the tests: run `npm test`. | 240+ tests on a real Postgres, mutation-checked. |

## If something goes wrong while recording

- Auctions already ended: run `npm --prefix backend run db:seed` and refresh (this resets data, not users).
- AI says unavailable: open `http://localhost:4000/api/health` and read `ai.problems`.
- A window shows a stale login: log out and back in; the other window is a separate session.
