// src/image-meta.js
// 只读文件头的图片格式与尺寸解析，不解码像素，不依赖 pngjs/jpeg-js。
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

export function pngDimensions(image) {
  if (image.length < 24 || image.toString('hex', 0, 8) !== '89504e470d0a1a0a' || image.toString('ascii', 12, 16) !== 'IHDR') return null
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) }
}

export function jpegDimensions(image) {
  if (image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8) return null
  let offset = 2
  while (offset + 3 < image.length) {
    if (image[offset] !== 0xff) return null
    while (offset < image.length && image[offset] === 0xff) offset++
    const marker = image[offset++]
    if (marker === 0xda || marker === 0xd9) return null
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > image.length) return null
    const length = image.readUInt16BE(offset)
    if (length < 2 || offset + length > image.length) return null
    if (SOF_MARKERS.has(marker)) {
      if (length < 7) return null
      return { width: image.readUInt16BE(offset + 5), height: image.readUInt16BE(offset + 3) }
    }
    offset += length
  }
  return null
}

// WebP 头解析：用于公众号正文图片在解码前判断动图与像素上限。
// 只认 RIFF/WEBP 顶层 chunk，不依赖 libwebp；对截断/畸形文件返回 null。
export function webpDimensions(image) {
  if (!Buffer.isBuffer(image) || image.length < 16) return null
  if (image.toString('ascii', 0, 4) !== 'RIFF' || image.toString('ascii', 8, 12) !== 'WEBP') return null
  let extended = null
  let offset = 12
  while (offset + 8 <= image.length) {
    const id = image.toString('ascii', offset, offset + 4)
    const size = image.readUInt32LE(offset + 4)
    const data = offset + 8
    if (data + size > image.length) return null
    if (id === 'VP8X' && size >= 10) {
      const flags = image[data]
      extended = {
        format: 'webp',
        width: 1 + image.readUIntLE(data + 4, 3),
        height: 1 + image.readUIntLE(data + 7, 3),
        animated: Boolean(flags & 0x02),
      }
      offset = data + size + (size & 1)
      continue
    }
    if ((id === 'ANIM' || id === 'ANMF') && extended) {
      extended.animated = true
      offset = data + size + (size & 1)
      continue
    }
    if (id === 'VP8 ' && size >= 10) {
      if (image[data + 3] !== 0x9d || image[data + 4] !== 0x01 || image[data + 5] !== 0x2a) return null
      if (extended) return extended
      return {
        format: 'webp',
        width: image.readUInt16LE(data + 6) & 0x3fff,
        height: image.readUInt16LE(data + 8) & 0x3fff,
        animated: false,
      }
    }
    if (id === 'VP8L' && size >= 5) {
      if (image[data] !== 0x2f) return null
      const bits = image.readUInt32LE(data + 1)
      if (extended) return extended
      return {
        format: 'webp',
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
        animated: false,
      }
    }
    offset = data + size + (size & 1)
  }
  return extended
}

export function detectImageFormat(image) {
  if (!Buffer.isBuffer(image) || image.length < 8) return null
  if (image.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png'
  if (image.toString('hex', 0, 3) === 'ffd8ff') return 'jpeg'
  return null
}

export function imageDimensions(image) {
  const format = detectImageFormat(image)
  const dims = format === 'png' ? pngDimensions(image) : format === 'jpeg' ? jpegDimensions(image) : null
  return dims ? { format, ...dims } : null
}
