/** Minimal SSE client for tests. Collects events and lets a test wait for one by type. */
export async function openStream(url) {
  const controller = new AbortController()
  const res = await fetch(url, { signal: controller.signal })
  if (!res.ok) {
    controller.abort()
    return { status: res.status, close() {} }
  }
  const events = []
  const waiters = []
  const decoder = new TextDecoder()
  const reader = res.body.getReader()

  const deliver = (event) => {
    events.push(event)
    for (const w of [...waiters]) {
      if (w.type === event.type) {
        waiters.splice(waiters.indexOf(w), 1)
        w.resolve(event)
      }
    }
  }

  ;(async () => {
    let buf = ''
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let i
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const type = block.match(/^event: (.+)$/m)?.[1]
          const data = block.match(/^data: (.+)$/m)?.[1]
          if (type && data) deliver({ type, data: JSON.parse(data) })
        }
      }
    } catch {
      /* aborted */
    }
  })()

  return {
    status: res.status,
    events,
    /** Resolves with the next event of `type`, or rejects after `ms`. */
    waitFor(type, ms = 2000) {
      const seen = events.find((e) => e.type === type)
      if (seen) return Promise.resolve(seen)
      return new Promise((resolve, reject) => {
        const w = { type, resolve }
        waiters.push(w)
        setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1)
          reject(new Error(`no "${type}" event within ${ms} ms`))
        }, ms)
      })
    },
    close: () => controller.abort(),
  }
}
