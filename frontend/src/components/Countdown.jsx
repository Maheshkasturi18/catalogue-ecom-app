import { useNow } from '../hooks/useNow'
import { formatRemaining } from '../utils/format'

/**
 * Counts down to `endTime`. `offsetMs` = serverTime - clientTime, measured when the data was
 * fetched, so a wrong clock on the viewer's device does not change the countdown. This is
 * display only: the server alone decides when an auction is closed.
 */
export default function Countdown({ endTime, offsetMs = 0, prefix = '', className = '' }) {
  const now = useNow(1000)
  const remaining = new Date(endTime).getTime() - (now + offsetMs)
  const urgent = remaining > 0 && remaining <= 2 * 60 * 1000
  return (
    <span className={`${urgent ? 'font-semibold text-red-600' : ''} ${className}`} data-urgent={urgent}>
      {remaining > 0 && prefix}
      {formatRemaining(remaining)}
    </span>
  )
}
