// test/image-meta.test.js
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import { detectImageFormat, imageDimensions, webpDimensions } from '../src/image-meta.js'

const png = (width, height) => PNG.sync.write({ width, height, data: Buffer.alloc(width * height * 4, 255) })
const jpg = (width, height) => jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, 128) }, 80).data

test('识别 PNG / JPEG 格式与尺寸', () => {
  assert.equal(detectImageFormat(png(3, 2)), 'png')
  assert.equal(detectImageFormat(jpg(4, 5)), 'jpeg')
  assert.deepEqual(imageDimensions(png(3, 2)), { format: 'png', width: 3, height: 2 })
  assert.deepEqual(imageDimensions(jpg(4, 5)), { format: 'jpeg', width: 4, height: 5 })
})

test('其他格式返回 null', () => {
  assert.equal(detectImageFormat(Buffer.from('GIF89a......')), null)
  assert.equal(imageDimensions(Buffer.from('nope')), null)
})

test('webpDimensions 识别 VP8 / VP8L / VP8X 与动态 WebP', async () => {
  const fixture = name => readFile(new URL(`./fixtures/webp/${name}`, import.meta.url))
  assert.deepEqual(webpDimensions(await fixture('lossy-rgb.webp')), { format: 'webp', width: 640, height: 480, animated: false })
  assert.deepEqual(webpDimensions(await fixture('lossless-rgb.webp')), { format: 'webp', width: 640, height: 480, animated: false })
  assert.deepEqual(webpDimensions(await fixture('alpha-red-half.webp')), { format: 'webp', width: 64, height: 64, animated: false })
  const animated = webpDimensions(await fixture('animated.webp'))
  assert.equal(animated.width, 160)
  assert.equal(animated.height, 120)
  assert.equal(animated.animated, true)
  assert.equal(webpDimensions(Buffer.from('RIFF0000WEBPVP8 ')), null)
})
