// Replaces pngjs/lib/sync-inflate.js in the Chrome bundle: the original drives Node's zlib.Inflate internals.
// PNG.sync.read calls it as inflateSync(data, { chunkSize, maxLength }); maxLength caps the output.
// With maxLength, inflate straight into a fixed buffer (fflate truncates, never grows it): no decompression-bomb OOM.
const { unzlibSync } = require('fflate')
const { Buffer } = require('buffer')

module.exports = (buffer, opts) => {
  const data = new Uint8Array(buffer)
  const out = opts?.maxLength ? unzlibSync(data, { out: new Uint8Array(opts.maxLength) }) : unzlibSync(data)
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength)
}
