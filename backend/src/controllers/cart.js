import * as cartService from '../services/cartService.js'

// Returns the buyer's cart.
export async function getCart(req, res) {
  res.json(await cartService.getCart(req.user))
}

// Adds an item to the cart.
export async function addItem(req, res) {
  res.status(201).json(await cartService.addItem(req.user, req.valid.body))
}

// Changes a line's quantity.
export async function setQty(req, res) {
  res.json(await cartService.setQty(req.user, req.valid.params.productId, req.valid.body.qty))
}

// Removes a line from the cart.
export async function removeItem(req, res) {
  res.json(await cartService.removeItem(req.user, req.valid.params.productId))
}
