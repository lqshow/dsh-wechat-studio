// WebP 解码器入口。只在 Node 侧经 dist/webp-ops.mjs 动态加载：
// @jsquash/webp 的 wasm 在构建时内联，插件运行时不需要任何依赖。
import decode, { init } from '@jsquash/webp/decode.js'
import wasmBytes from '@jsquash/webp/codec/dec/webp_dec.wasm'

let ready

export async function decodeWebp(buffer) {
  if (!ready) {
    ready = Promise.resolve().then(() => init(new WebAssembly.Module(wasmBytes)))
  }
  await ready
  const image = await decode(buffer)
  return { width: image.width, height: image.height, data: Buffer.from(image.data) }
}
