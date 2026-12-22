import { eventBus, auctionTopic } from './eventBus.js'

const HEARTBEAT_MS = 25_000

/**
 * Opens a Server-Sent Events stream for one auction. The stream is one-way and not durable:
 * clients must refetch the full state when they (re)connect, so a missed event never leaves
 * them with a stale price.
 */
export function openAuctionStream(req, res, auctionId) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // stop nginx-style proxies from buffering the stream
  })
  res.flushHeaders()
  res.write('retry: 3000\n: connected\n\n')

  let seq = 0
  const unsubscribe = eventBus.subscribe(auctionTopic(auctionId), (event) => {
    res.write(`id: ${++seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  })
  // A comment line every 25 s keeps proxies and browsers from dropping an idle connection
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS)

  req.on('close', () => {
    clearInterval(heartbeat)
    unsubscribe()
  })
}
