import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../../api'
import { LISTING_LABELS } from '../../utils/format'

const field =
  'mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-gray-100 disabled:text-gray-500'

// <input type="datetime-local"> works in local time without a zone; the API wants ISO with a zone
const toLocalInput = (iso) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const toIso = (local) => new Date(local).toISOString()
const plusMinutes = (m) => toLocalInput(new Date(Date.now() + m * 60000).toISOString())

const specsToText = (s) => Object.entries(s ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n')
const textToSpecs = (t) =>
  Object.fromEntries(
    t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const i = l.indexOf(':')
      return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]
    }),
  )

const blank = () => ({
  title: '', description: '', category_id: '', listing_type: 'fixed', price: '', stock: '1', status: 'active',
  specs: '', images: '',
  start_time: plusMinutes(0), end_time: plusMinutes(60), starting_price: '', reserve_price: '', min_increment: '', buy_now_price: '',
})

export default function ProductForm() {
  const { id } = useParams()
  const editing = Boolean(id)
  const navigate = useNavigate()
  const [form, setForm] = useState(blank)
  const [meta, setMeta] = useState(null) // server-side facts about the listing being edited
  const [categories, setCategories] = useState([])
  const [errors, setErrors] = useState([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.get('/categories').then((d) => setCategories(d.items))
  }, [])

  useEffect(() => {
    if (!editing) return
    api.get(`/admin/products/${id}`).then(({ product: p }) => {
      setMeta(p)
      setForm({
        title: p.title, description: p.description, category_id: String(p.category_id), listing_type: p.listing_type,
        price: p.price ?? '', stock: String(p.stock), status: p.status, specs: specsToText(p.specs), images: p.images.join('\n'),
        start_time: p.start_time ? toLocalInput(p.start_time) : plusMinutes(0),
        end_time: p.end_time ? toLocalInput(p.end_time) : plusMinutes(60),
        starting_price: p.starting_price ?? '', reserve_price: p.reserve_price ?? '', min_increment: p.min_increment ?? '', buy_now_price: p.buy_now_price ?? '',
      })
    }).catch((e) => setErrors([e.message]))
  }, [editing, id])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const isAuction = form.listing_type !== 'fixed'
  const hasBids = (meta?.bid_count ?? 0) > 0
  const started = meta?.auction_status && meta.auction_status !== 'scheduled'
  const ended = meta?.auction_status?.startsWith('closed_') || meta?.auction_status === 'cancelled'
  const lockRules = editing && isAuction && hasBids // starting price, increment, reserve, start, buy-now
  const nullable = (v) => (v === '' ? null : v)

  async function submit(e) {
    e.preventDefault()
    setErrors([])
    setBusy(true)
    const body = {
      title: form.title, description: form.description, category_id: Number(form.category_id),
      specs: textToSpecs(form.specs), images: form.images.split('\n').map((s) => s.trim()).filter(Boolean),
    }
    if (editing) body.status = form.status
    if (!isAuction) {
      body.price = form.price
      body.stock = Number(form.stock)
    }
    const auction = {
      start_time: toIso(form.start_time), end_time: toIso(form.end_time), starting_price: form.starting_price,
      reserve_price: nullable(form.reserve_price), min_increment: form.min_increment,
      buy_now_price: form.listing_type === 'auction_buynow' ? form.buy_now_price : null,
    }
    try {
      if (!editing) {
        await api.post('/admin/products', { ...body, listing_type: form.listing_type, ...(isAuction && { auction }) })
      } else {
        if (isAuction && !ended) {
          // only send what the server still allows us to change
          const a = lockRules ? { end_time: auction.end_time } : started ? (({ start_time: _s, ...rest }) => rest)(auction) : auction
          if (!(lockRules && form.end_time === toLocalInput(meta.end_time))) body.auction = a
        }
        await api.patch(`/admin/products/${id}`, body)
      }
      navigate('/admin')
    } catch (err) {
      setErrors(err.details?.map((d) => `${d.path}: ${d.message}`) ?? [err.message])
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="text-2xl font-bold">{editing ? 'Edit listing' : 'New listing'}</h1>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <label className="block text-sm font-medium">
          Title
          <input className={field} value={form.title} onChange={set('title')} required minLength={3} />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Category
            <select className={field} value={form.category_id} onChange={set('category_id')} required>
              <option value="">Choose…</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">
            Listing type {editing && <span className="font-normal text-gray-500">(fixed after creation)</span>}
            <select className={field} value={form.listing_type} onChange={set('listing_type')} disabled={editing}>
              {Object.entries(LISTING_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>

        <label className="block text-sm font-medium">
          Description
          <textarea className={field} rows={4} value={form.description} onChange={set('description')} />
        </label>

        {!isAuction ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              Price (INR)
              <input className={field} inputMode="decimal" value={form.price} onChange={set('price')} required />
            </label>
            <label className="block text-sm font-medium">
              Stock
              <input className={field} type="number" min="0" value={form.stock} onChange={set('stock')} required />
            </label>
          </div>
        ) : (
          <fieldset className="space-y-4 rounded-lg border border-gray-200 p-4" disabled={ended}>
            <legend className="px-1 text-sm font-semibold">Auction settings</legend>
            {hasBids && <p className="rounded bg-amber-50 p-2 text-sm text-amber-800">This auction has bids. Only the end time (extend only) can change.</p>}
            {ended && <p className="rounded bg-gray-100 p-2 text-sm text-gray-700">This auction has ended and its settings are locked.</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                Start
                <input className={field} type="datetime-local" value={form.start_time} onChange={set('start_time')} disabled={lockRules || started} required />
              </label>
              <label className="block text-sm font-medium">
                End
                <input className={field} type="datetime-local" value={form.end_time} onChange={set('end_time')} required />
              </label>
              <label className="block text-sm font-medium">
                Starting price
                <input className={field} inputMode="decimal" value={form.starting_price} onChange={set('starting_price')} disabled={lockRules} required />
              </label>
              <label className="block text-sm font-medium">
                Minimum bid increment
                <input className={field} inputMode="decimal" value={form.min_increment} onChange={set('min_increment')} disabled={lockRules} required />
              </label>
              <label className="block text-sm font-medium">
                Reserve price <span className="font-normal text-gray-500">(optional, kept secret)</span>
                <input className={field} inputMode="decimal" value={form.reserve_price} onChange={set('reserve_price')} disabled={lockRules} />
              </label>
              {form.listing_type === 'auction_buynow' && (
                <label className="block text-sm font-medium">
                  Buy-Now price
                  <input className={field} inputMode="decimal" value={form.buy_now_price} onChange={set('buy_now_price')} disabled={lockRules} required />
                </label>
              )}
            </div>
          </fieldset>
        )}

        <label className="block text-sm font-medium">
          Specifications <span className="font-normal text-gray-500">(one "Name: value" per line)</span>
          <textarea className={`${field} font-mono`} rows={4} value={form.specs} onChange={set('specs')} />
        </label>
        <label className="block text-sm font-medium">
          Image URLs <span className="font-normal text-gray-500">(one per line; leave empty for generated placeholders)</span>
          <textarea className={`${field} font-mono`} rows={3} value={form.images} onChange={set('images')} />
        </label>
        {editing && (
          <label className="block text-sm font-medium">
            Visibility
            <select className={field} value={form.status} onChange={set('status')}>
              <option value="active">Active (shown in the catalogue)</option>
              <option value="archived">Archived (hidden)</option>
            </select>
          </label>
        )}

        {errors.length > 0 && (
          <ul className="space-y-1 rounded bg-red-50 p-3 text-sm text-red-700" role="alert">
            {errors.map((m) => <li key={m}>{m}</li>)}
          </ul>
        )}
        <div className="flex gap-3">
          <button type="submit" disabled={busy} className="rounded-md bg-indigo-600 px-5 py-2 font-medium text-white hover:bg-indigo-700 disabled:opacity-60">
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Create listing'}
          </button>
          <button type="button" onClick={() => navigate('/admin')} className="rounded-md border border-gray-300 bg-white px-5 py-2 font-medium hover:bg-gray-50">
            Cancel
          </button>
        </div>
      </form>
    </main>
  )
}
