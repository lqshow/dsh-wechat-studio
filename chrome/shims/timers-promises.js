export const setTimeout = (ms, value) => new Promise(resolve => globalThis.setTimeout(resolve, ms, value))
