import * as catalogueService from '../services/catalogueService.js'
import * as similarService from '../services/similarService.js'

// Returns one page of products for the search, filter and sort options.
export async function listProducts(req, res) {
  res.json(await catalogueService.listProducts(req.valid.query))
}

// Returns one product's detail page data.
export async function getProduct(req, res) {
  res.json(await catalogueService.getProduct(req.valid.params.id))
}

// Returns products similar to this one.
export async function getSimilar(req, res) {
  res.json(await similarService.getSimilar(req.valid.params.id))
}
