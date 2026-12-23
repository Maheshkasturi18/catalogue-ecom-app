import { query } from "../db/pool.js";

// SQL condition for a product a shopper can buy or bid on right now (aliases: p = products, a = auctions).
export const AVAILABLE_SQL = `((p.listing_type = 'fixed' AND p.stock > 0) OR (a.status = 'open' AND a.end_time > clock_timestamp()))`;

// SQL condition that hides ended and cancelled auctions; scheduled and live ones are listed.
const LISTED_SQL = `(a.id IS NULL OR (a.status IN ('open', 'scheduled') AND a.end_time > now()))`;

const CARD_COLUMNS = `p.id, p.title, p.listing_type, p.price, p.stock, p.images[1] AS image,
            c.name AS category, c.slug AS category_slug, p.created_at,
            a.id AS auction_id, a.status AS auction_status, a.start_time, a.end_time,
            a.starting_price, a.current_bid, a.bid_count, a.buy_now_price,
            COALESCE(p.price, a.current_bid, a.starting_price) AS display_price,
            now() AS server_time`;

const CARD_FROM = `FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN auctions a ON a.product_id = p.id`;

// Whitelisted ORDER BY clauses: user input only picks a key, it is never put into the SQL.
const SORTS = {
  newest: "p.created_at DESC, p.id DESC",
  price_asc: "display_price ASC, p.id",
  price_desc: "display_price DESC, p.id",
  ending_soon: `CASE WHEN (a.status = 'open' AND a.end_time > now()) THEN 0 ELSE 1 END, a.end_time ASC NULLS LAST, p.id`,
  relevance: "rank DESC, p.id",
};

// The words shown for each listing type, so searching "fixed", "auction" or "buy now" finds those listings.
const TYPE_LABEL_SQL = `(CASE p.listing_type WHEN 'fixed' THEN 'fixed price' WHEN 'auction' THEN 'auction' ELSE 'auction buy now' END)`;

// The price a shopper sees: the fixed price, the current bid, or the starting bid.
const PRICE_SQL = `COALESCE(p.price, a.current_bid, a.starting_price)`;

// Everything searched by words: title, description, category name and listing type.
const SEARCH_DOC_SQL = `to_tsvector('english', p.title || ' ' || coalesce(p.description, '') || ' ' || c.name || ' ' || ${TYPE_LABEL_SQL})`;

// Escapes LIKE wildcards so the search text is matched literally.
const likePattern = (q) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

// Searches active products by words (title, description, category, listing type) or a price, plus category and type filters, with sorting and paging.
export async function searchProducts({ q, category, type, sort, page, limit }) {
  const params = [];
  const add = (v) => (params.push(v), `$${params.length}`);
  const where = [`p.status = 'active'`, LISTED_SQL];
  let rank = "0";

  if (q) {
    const text = add(q);
    const like = add(likePattern(q));
    const digits = q.replace(/[₹,\s]/g, "");
    const priceMatch = /^\d+$/.test(digits) ? ` OR floor(${PRICE_SQL})::bigint::text LIKE ${add(`${digits}%`)}` : "";
    where.push(
      `(${SEARCH_DOC_SQL} @@ websearch_to_tsquery('english', ${text})
        OR p.title ILIKE ${like} ESCAPE '\\' OR p.description ILIKE ${like} ESCAPE '\\'
        OR c.name ILIKE ${like} ESCAPE '\\' OR ${TYPE_LABEL_SQL} ILIKE ${like} ESCAPE '\\'${priceMatch})`,
    );
    rank = `ts_rank(${SEARCH_DOC_SQL}, websearch_to_tsquery('english', ${text}))`;
  }
  if (category) where.push(`c.slug = ${add(category)}`);
  if (type === "fixed") where.push(`p.listing_type = 'fixed'`);
  if (type === "auction")
    where.push(`p.listing_type IN ('auction', 'auction_buynow')`);

  const orderBy = SORTS[sort] ?? SORTS.newest;
  const lim = add(limit);
  const off = add((page - 1) * limit);

  const { rows } = await query(
    `SELECT ${CARD_COLUMNS}, ${rank} AS rank, count(*) OVER() AS total
       ${CARD_FROM}
      WHERE ${where.join(" AND ")}
      ORDER BY ${orderBy}
      LIMIT ${lim} OFFSET ${off}`,
    params,
  );
  return rows;
}

// Gets one active product's full detail; reserve_price is never selected, only the reserve_met flag.
export async function findProductById(id) {
  const { rows } = await query(
    `SELECT p.id, p.title, p.description, p.specs, p.images, p.listing_type, p.price, p.stock,
            p.status, p.created_at, u.name AS seller_name,
            c.name AS category, c.slug AS category_slug,
            a.id AS auction_id, a.status AS auction_status, a.start_time, a.end_time,
            a.starting_price, a.min_increment, a.current_bid, a.bid_count, a.buy_now_price,
            (a.reserve_price IS NULL OR COALESCE(a.current_bid >= a.reserve_price, false)) AS reserve_met,
            CASE WHEN a.current_bid IS NULL THEN a.starting_price
                 ELSE a.current_bid + a.min_increment END AS next_min_bid,
            now() AS server_time
       FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN users u ON u.id = p.seller_id
       LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.id = $1 AND p.status = 'active'`,
    [id],
  );
  return rows[0] ?? null;
}

// Lists categories with how many listed products each has.
export async function listCategories() {
  const { rows } = await query(
    `SELECT c.id, c.name, c.slug, count(p.id) FILTER (WHERE ${LISTED_SQL}) AS product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id AND p.status = 'active'
       LEFT JOIN auctions a ON a.product_id = p.id
      GROUP BY c.id ORDER BY c.name`,
  );
  return rows;
}

// Returns product cards for the given ids in that order, always read from the database so prices are never AI-supplied.
export async function getCardsByIds(ids) {
  if (ids.length === 0) return [];
  const { rows } = await query(
    `SELECT ${CARD_COLUMNS}
       ${CARD_FROM}
      WHERE p.id = ANY($1::bigint[]) AND p.status = 'active'
      ORDER BY array_position($1::bigint[], p.id)`,
    [ids],
  );
  return rows;
}
