import { Link } from 'react-router-dom'
import ListingBadge from './ListingBadge'
import PriceBlock from './PriceBlock'

export default function ProductCard({ product, offsetMs }) {
  return (
    <li className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm transition hover:shadow-md">
      <Link to={`/products/${product.id}`} className="block">
        <img src={product.image} alt={product.title} loading="lazy" className="aspect-[4/3] w-full bg-gray-100 object-cover" />
        <div className="space-y-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <ListingBadge type={product.listing_type} />
            <span className="truncate text-xs text-gray-500">{product.category}</span>
          </div>
          <h3 className="line-clamp-2 min-h-[2.5rem] font-semibold leading-snug text-gray-900">{product.title}</h3>
          <PriceBlock product={product} offsetMs={offsetMs} />
        </div>
      </Link>
    </li>
  )
}
