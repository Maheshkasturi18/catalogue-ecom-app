import { createHash } from 'node:crypto'
import { finalizeVector } from '../../vectors.js'

/**
 * TEST-ONLY providers. They are deterministic stand-ins so tests can run without a network or a key.
 * The factory in ../index.js refuses to build them outside NODE_ENV=test, so the running app can
 * never serve fake "AI" output.
 */

/** Bag-of-words hashing: texts that share words get similar vectors, which is enough to test retrieval. */
export class FakeEmbeddings {
  constructor({ dimensions = 768 } = {}) {
    this.name = 'fake'
    this.model = 'fake-bow'
    this.dimensions = dimensions
    this.calls = []
  }

  async embed(texts, { kind = 'document' } = {}) {
    this.calls.push({ texts, kind })
    return texts.map((text) => {
      const v = new Array(this.dimensions).fill(0)
      for (const word of text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) {
        v[createHash('md5').update(word).digest().readUInt16BE(0) % this.dimensions] += 1
      }
      if (v.every((x) => x === 0)) v[0] = 1
      return finalizeVector(v, this.dimensions)
    })
  }
}

/** Scripted LLM: `handler(request)` returns the raw text (or throws), and every request is recorded. */
export class FakeLlm {
  constructor(handler) {
    this.name = 'fake'
    this.model = 'fake-llm'
    this.handler = handler
    this.requests = []
  }

  async complete(request) {
    this.requests.push(request)
    return this.handler(request, this.requests.length)
  }
}
