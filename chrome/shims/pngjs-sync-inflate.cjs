// Replaces pngjs/lib/sync-inflate.js in the Chrome bundle: the original drives Node's zlib.Inflate internals.
// PNG.sync.read calls it as inflateSync(data, { chunkSize, maxLength }); maxLength caps the output.
const { inflateSync } = require('./zlib.js')

module.exports = (buffer, opts) => {
  const out = inflateSync(buffer)
  return opts?.maxLength ? out.subarray(0, opts.maxLength) : out
}
