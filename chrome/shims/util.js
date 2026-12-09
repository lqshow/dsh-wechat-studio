// Bare `util` for pngjs in the Chrome bundle: only inherits() runs (at module load).
export function inherits(ctor, superCtor) {
  Object.setPrototypeOf(ctor.prototype, superCtor.prototype)
}
