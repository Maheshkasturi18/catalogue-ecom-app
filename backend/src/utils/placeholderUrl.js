// Builds a placehold.co image link that shows the product title; variant 1 is indigo and variant 2 is teal.
export const placeholderUrl = (title, variant = 1) =>
  `https://placehold.co/800x600/${variant === 1 ? '4f46e5' : '0f766e'}/ffffff?text=${encodeURIComponent(title)}`
