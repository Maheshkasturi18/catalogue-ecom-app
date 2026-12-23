import { eventBus, auctionTopic } from './eventBus.js'

const HEARTBEAT_MS = 25000

// Opens a one-way Server-Sent Events stream of one auction's events; it is not durable, so clients refetch the full state on every (re)connect.
export function openAuctionStream(req, res, auctionId) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders()
  res.write('retry: 3000\n: connected\n\n')

  let seq = 0
  const unsubscribe = eventBus.subscribe(auctionTopic(auctionId), (event) => {
    res.write(`id: ${++seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  })
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS)

  req.on('close', () => {
    clearInterval(heartbeat)
    unsubscribe()
  })
}
