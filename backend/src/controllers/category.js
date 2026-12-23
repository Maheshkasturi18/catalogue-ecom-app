import * as catalogueService from '../services/catalogueService.js'

// Lists the categories with their product counts.
export async function listCategories(_req, res) {
  res.json({ items: await catalogueService.listCategories() })
}
