// Lists every product with its category and auction summary for the admin table.
export async function listForAdmin(db) {
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.listing_type, p.price, p.stock, p.status, c.name AS category,
            a.status AS auction_status, a.end_time, a.current_bid, a.bid_count
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN auctions a ON a.product_id = p.id
      ORDER BY p.id DESC`,
  );
  return rows;
}

// Gets the full editable record including reserve_price, which only admins ever receive.
export async function getForAdmin(db, id) {
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.description, p.specs, p.images, p.listing_type, p.price, p.stock,
            p.status, p.category_id,
            a.id AS auction_id, a.status AS auction_status, a.start_time, a.end_time,
            a.starting_price, a.reserve_price, a.min_increment, a.buy_now_price,
            a.current_bid, a.bid_count
       FROM products p LEFT JOIN auctions a ON a.product_id = p.id
      WHERE p.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

// Looks up a category by id.
export async function getCategory(db, id) {
  const { rows } = await db.query(
    "SELECT id, slug FROM categories WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}

// Inserts a product and returns its id.
export async function insertProduct(db, p) {
  const { rows } = await db.query(
    `INSERT INTO products (seller_id, category_id, title, description, specs, images, listing_type, price, stock)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      p.seller_id,
      p.category_id,
      p.title,
      p.description,
      JSON.stringify(p.specs),
      p.images,
      p.listing_type,
      p.price,
      p.stock,
    ],
  );
  return rows[0].id;
}

// Inserts the auction for a product, starting it as 'open' if its start time has already passed, and returns its id.
export async function insertAuction(db, productId, a) {
  const { rows } = await db.query(
    `INSERT INTO auctions (product_id, start_time, end_time, starting_price, reserve_price, min_increment, buy_now_price, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7,
             CASE WHEN $2::timestamptz <= clock_timestamp() THEN 'open' ELSE 'scheduled' END)
     RETURNING id`,
    [
      productId,
      a.start_time,
      a.end_time,
      a.starting_price,
      a.reserve_price ?? null,
      a.min_increment,
      a.buy_now_price ?? null,
    ],
  );
  return rows[0].id;
}

// Locks the product and its auction so an edit cannot race a bid; returns false if the product does not exist.
export async function lockForUpdate(db, productId) {
  const { rowCount } = await db.query(
    "SELECT id FROM products WHERE id = $1 FOR UPDATE",
    [productId],
  );
  if (rowCount === 0) return false;
  await db.query("SELECT id FROM auctions WHERE product_id = $1 FOR UPDATE", [
    productId,
  ]);
  return true;
}

// Updates only the given columns; table and column names come from the service's fixed whitelists, values are always bound parameters.
export async function updateColumns(db, table, keyColumn, keyValue, values) {
  const cols = Object.keys(values);
  if (cols.length === 0) return;
  const sets = cols.map((c, i) => `${c} = $${i + 2}`);
  if (table === "products") sets.push("updated_at = now()");
  await db.query(
    `UPDATE ${table} SET ${sets.join(", ")} WHERE ${keyColumn} = $1`,
    [keyValue, ...cols.map((c) => values[c])],
  );
}
