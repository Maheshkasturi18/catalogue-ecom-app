import { EventEmitter } from 'node:events'

/**
 * Publish/subscribe by topic. This in-memory version only reaches clients connected to the
 * SAME Node process. To run several API processes, implement the same two methods on top of
 * Postgres LISTEN/NOTIFY or Redis pub/sub and nothing else has to change.
 */
export function createInMemoryBus() {
  const emitter = new EventEmitter()
  emitter.setMaxListeners(0) // one listener per connected viewer
  return {
    publish: (topic, payload) => emitter.emit(topic, payload),
    /** Returns an unsubscribe function. */
    subscribe(topic, handler) {
      emitter.on(topic, handler)
      return () => emitter.off(topic, handler)
    },
  }
}

export const eventBus = createInMemoryBus()
export const auctionTopic = (id) => `auction:${id}`
