// Bare `stream` for pngjs in the Chrome bundle. pngjs calls `Stream.call(this)` and util.inherits(X, Stream)
// at load, so it must be a CommonJS constructor (an ESM namespace is not callable). Only PNG.sync.* runs in
// Chrome; this event emitter is enough for `new PNG()` without ever streaming.
function Stream() {
  this._events = {}
}
Stream.prototype.on = function (name, fn) {
  (this._events[name] ??= []).push(fn)
  return this
}
Stream.prototype.emit = function (name, ...args) {
  for (const fn of this._events[name] || []) fn.apply(this, args)
  return true
}
module.exports = Stream
