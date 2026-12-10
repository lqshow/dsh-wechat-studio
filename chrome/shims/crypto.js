import { Buffer } from 'buffer'

export const randomUUID = () => globalThis.crypto.randomUUID()
export const randomBytes = n => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)))

const rotr = (x, n) => (x >>> n) | (x << (32 - n))
const rotl = (x, n) => (x << n) | (x >>> (32 - n))
const K256 = Uint32Array.from({ length: 64 }, (_, i) => {
  let n = 2
  for (let c = 0; c <= i; n++) {
    let prime = true
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break }
    if (prime) { if (c === i) return Math.floor((n ** (1 / 3) % 1) * 2 ** 32); c++ }
  }
})
const H256 = Uint32Array.from({ length: 8 }, (_, i) => {
  const primes = [2, 3, 5, 7, 11, 13, 17, 19]
  return Math.floor((Math.sqrt(primes[i]) % 1) * 2 ** 32)
})

function compress256(h, w) {
  for (let i = 16; i < 64; i++) {
    const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
    const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
  }
  let [a, b, c, d, e, f, g, hh] = h
  for (let i = 0; i < 64; i++) {
    const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
    hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
  }
  const next = [a, b, c, d, e, f, g, hh]
  for (let i = 0; i < 8; i++) h[i] = (h[i] + next[i]) | 0
}

function compress1(h, w) {
  for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1)
  let [a, b, c, d, e] = h
  for (let i = 0; i < 80; i++) {
    const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999]
      : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
      : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
      : [b ^ c ^ d, 0xca62c1d6]
    const t = (rotl(a, 5) + f + e + k + w[i]) | 0
    e = d; d = c; c = rotl(b, 30); b = a; a = t
  }
  const next = [a, b, c, d, e]
  for (let i = 0; i < 5; i++) h[i] = (h[i] + next[i]) | 0
}

const ALGOS = {
  sha1: { init: () => Int32Array.of(0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476, 0xc3d2e1f0 | 0), words: 80, compress: compress1 },
  sha256: { init: () => Int32Array.from(H256), words: 64, compress: compress256 },
}

export function createHash(algorithm) {
  const algo = ALGOS[algorithm]
  if (!algo) throw new Error(`Digest method not supported: ${algorithm}`)
  const chunks = []
  return {
    update(data, enc) {
      chunks.push(typeof data === 'string' ? Buffer.from(data, enc) : Buffer.from(data))
      return this
    },
    digest(enc) {
      const msg = Buffer.concat(chunks)
      const padded = new Uint8Array(Math.ceil((msg.length + 9) / 64) * 64)
      padded.set(msg)
      padded[msg.length] = 0x80
      const view = new DataView(padded.buffer)
      view.setUint32(padded.length - 8, Math.floor((msg.length * 8) / 2 ** 32))
      view.setUint32(padded.length - 4, (msg.length * 8) >>> 0)
      const h = algo.init()
      const w = new Int32Array(algo.words)
      for (let off = 0; off < padded.length; off += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getInt32(off + i * 4)
        algo.compress(h, w)
      }
      const out = new Uint8Array(h.length * 4)
      const outView = new DataView(out.buffer)
      h.forEach((v, i) => outView.setInt32(i * 4, v))
      const buf = Buffer.from(out)
      return enc ? buf.toString(enc) : buf
    },
  }
}

export function createHmac(algorithm, key) {
  if (!ALGOS[algorithm]) throw new Error(`Digest method not supported: ${algorithm}`)
  let k = typeof key === 'string' ? Buffer.from(key) : Buffer.from(key)
  if (k.length > 64) k = createHash(algorithm).update(k).digest()
  const pad = byte => Buffer.from(Uint8Array.from({ length: 64 }, (_, i) => (k[i] || 0) ^ byte))
  const inner = createHash(algorithm).update(pad(0x36))
  return {
    update(data, enc) { inner.update(data, enc); return this },
    digest(enc) { return createHash(algorithm).update(pad(0x5c)).update(inner.digest()).digest(enc) },
  }
}
