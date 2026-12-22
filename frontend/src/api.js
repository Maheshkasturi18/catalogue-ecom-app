const BASE = import.meta.env.VITE_API_URL ?? '/api'

async function request(path, options) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!res.ok) throw new Error(`Request failed: ${res.status}`)
  return res.json()
}

export const getHealth = () => request('/health')
export const getProducts = () => request('/products')
export const searchProducts = (q) =>
  request(`/products/search?q=${encodeURIComponent(q)}`)
