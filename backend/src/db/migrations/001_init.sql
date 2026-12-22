-- 001_init: full schema. Business rules that must never be violated live in
-- the database as constraints, not only in application code.

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------- users
CREATE TABLE users (
  id             BIGSERIAL PRIMARY KEY,
  email          TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  name           TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'buyer' CHECK (role IN ('buyer', 'admin')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Emails are compared case-insensitively
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email));

-- ----------------------------------------------------------- categories
CREATE TABLE categories (
  id    SERIAL PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE,
  slug  TEXT NOT NULL UNIQUE
);

-- ------------------------------------------------------------- products
-- price: the fixed price. NULL for pure auctions (their prices live in `auctions`).
CREATE TABLE products (
  id               BIGSERIAL PRIMARY KEY,
  seller_id        BIGINT NOT NULL REFERENCES users(id),
  category_id      INTEGER NOT NULL REFERENCES categories(id),
  title            TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  specs            JSONB NOT NULL DEFAULT '{}'::jsonb,
  images           TEXT[] NOT NULL DEFAULT '{}',
  listing_type     TEXT NOT NULL CHECK (listing_type IN ('fixed', 'auction', 'auction_buynow')),
  price            NUMERIC(12, 2) CHECK (price > 0),
  stock            INTEGER NOT NULL DEFAULT 1 CHECK (stock >= 0),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'archived')),
  embedding        vector(768),
  embedding_model  TEXT,
  search           tsvector GENERATED ALWAYS AS (
                     to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
                   ) STORED,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fixed_listing_has_price CHECK (listing_type <> 'fixed' OR price IS NOT NULL)
);
CREATE INDEX products_category_idx ON products (category_id);
CREATE INDEX products_search_idx   ON products USING gin (search);
CREATE INDEX products_created_idx  ON products (created_at DESC);

-- ------------------------------------------------------------- auctions
CREATE TABLE auctions (
  id                BIGSERIAL PRIMARY KEY,
  product_id        BIGINT NOT NULL UNIQUE REFERENCES products(id),
  start_time        TIMESTAMPTZ NOT NULL,
  end_time          TIMESTAMPTZ NOT NULL,
  starting_price    NUMERIC(12, 2) NOT NULL CHECK (starting_price > 0),
  reserve_price     NUMERIC(12, 2),          -- NULL = no reserve. Never sent to clients.
  min_increment     NUMERIC(12, 2) NOT NULL CHECK (min_increment > 0),
  buy_now_price     NUMERIC(12, 2),
  current_bid       NUMERIC(12, 2),
  highest_bidder_id BIGINT REFERENCES users(id),
  bid_count         INTEGER NOT NULL DEFAULT 0 CHECK (bid_count >= 0),
  status            TEXT NOT NULL DEFAULT 'scheduled'
                    CHECK (status IN ('scheduled', 'open', 'closed_sold', 'closed_unsold', 'cancelled')),
  winner_id         BIGINT REFERENCES users(id),
  closed_at         TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT auction_ends_after_start CHECK (end_time > start_time),
  CONSTRAINT reserve_at_least_start   CHECK (reserve_price IS NULL OR reserve_price >= starting_price),
  CONSTRAINT buy_now_above_start      CHECK (buy_now_price IS NULL OR buy_now_price > starting_price)
);
CREATE INDEX auctions_status_end_idx ON auctions (status, end_time);

-- ----------------------------------------------------------------- bids
-- Immutable history. The two UNIQUE constraints are the database backstop:
--   (auction_id, amount)           -> the same amount can never be accepted twice
--   (auction_id, idempotency_key)  -> a retried request can never create a second bid
CREATE TABLE bids (
  id               BIGSERIAL PRIMARY KEY,
  auction_id       BIGINT NOT NULL REFERENCES auctions(id),
  bidder_id        BIGINT NOT NULL REFERENCES users(id),
  amount           NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  idempotency_key  TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bids_auction_amount_uq UNIQUE (auction_id, amount),
  CONSTRAINT bids_auction_idem_uq   UNIQUE (auction_id, idempotency_key)
);
CREATE INDEX bids_auction_created_idx ON bids (auction_id, created_at DESC);

-- ---------------------------------------------------------------- cart
CREATE TABLE cart_items (
  user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id     BIGINT NOT NULL REFERENCES products(id),
  qty            INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  purchase_type  TEXT NOT NULL DEFAULT 'fixed' CHECK (purchase_type IN ('fixed', 'buy_now')),
  PRIMARY KEY (user_id, product_id)
);

-- -------------------------------------------------------------- orders
CREATE TABLE orders (
  id               BIGSERIAL PRIMARY KEY,
  buyer_id         BIGINT NOT NULL REFERENCES users(id),
  auction_id       BIGINT REFERENCES auctions(id),   -- set for "Pay Now" on a win / Buy-Now
  status           TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
  total            NUMERIC(12, 2) NOT NULL CHECK (total >= 0),
  idempotency_key  TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT orders_buyer_idem_uq UNIQUE (buyer_id, idempotency_key)
);
-- An auction can be paid for only once
CREATE UNIQUE INDEX orders_auction_once_uq ON orders (auction_id)
  WHERE auction_id IS NOT NULL AND status <> 'failed';

CREATE TABLE order_items (
  id             BIGSERIAL PRIMARY KEY,
  order_id       BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id     BIGINT NOT NULL REFERENCES products(id),
  quantity       INTEGER NOT NULL CHECK (quantity > 0),
  unit_price     NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),  -- price snapshot
  purchase_type  TEXT NOT NULL CHECK (purchase_type IN ('fixed', 'buy_now', 'auction_win'))
);

-- ------------------------------------------- sessions (connect-pg-simple)
CREATE TABLE session (
  sid     VARCHAR NOT NULL PRIMARY KEY,
  sess    JSON NOT NULL,
  expire  TIMESTAMP(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);
