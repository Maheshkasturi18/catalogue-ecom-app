import * as listingService from '../services/listingService.js'

// Lists all products for the admin table.
export async function listProducts(_req, res) {
  res.json({ items: await listingService.listAll() })
}

// Returns one product's full editable record.
export async function getProduct(req, res) {
  res.json({ product: await listingService.getOne(req.valid.params.id) })
}

// Creates a product, and its auction when it is an auction listing.
export async function createProduct(req, res) {
  res.status(201).json({ product: await listingService.createListing(req.user, req.valid.body) })
}

// Edits a product and its auction settings.
export async function updateProduct(req, res) {
  res.json({ product: await listingService.updateListing(req.valid.params.id, req.valid.body) })
}
