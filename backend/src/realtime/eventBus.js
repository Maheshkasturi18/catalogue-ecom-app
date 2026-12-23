import { EventEmitter } from 'node:events'

const emitter = new EventEmitter()
emitter.setMaxListeners(0)

// In-memory publish/subscribe by topic; it only reaches clients on this Node process (use Postgres LISTEN/NOTIFY or Redis to scale out).
export const eventBus = {
  publish: (topic, payload) => emitter.emit(topic, payload),
  subscribe(topic, handler) {
    emitter.on(topic, handler)
    return () => emitter.off(topic, handler)
  },
}

// Names the topic for one auction's events.
export const auctionTopic = (id) => `auction:${id}`
