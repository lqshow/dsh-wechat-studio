import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { crc32, createZip } from '../client/zip.js'
import { readZipEntries } from '../chrome/zip-reader.js'
import { docxToText } from '../chrome/shims/docx-text.js'

const enc = s => new TextEncoder().encode(s)

test('readZipEntries: roundtrips STORE zip from client/zip.js and DEFLATE zip entries', async () => {
  const zip = createZip([
    { name: 'hello.txt', data: enc('你好世界') },
    { name: 'dir/bin.dat', data: new Uint8Array([1, 2, 3, 4]) },
  ])
  const entries = await readZipEntries(zip)
  assert.equal(new TextDecoder().decode(entries.get('hello.txt')), '你好世界')
  assert.deepEqual([...entries.get('dir/bin.dat')], [1, 2, 3, 4])
})

test('readZipEntries: rejects path traversal, zip bombs, and truncated archives', async () => {
  const traversal = createZip([{ name: '../escape.txt', data: enc('bad') }])
  await assert.rejects(() => readZipEntries(traversal), /路径|不安全|非法/)

  const oversized = createZip([{ name: 'big.bin', data: new Uint8Array(2048) }])
  await assert.rejects(() => readZipEntries(oversized, { maxTotalBytes: 1024 }), /上限|超过/)

  await assert.rejects(() => readZipEntries(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), /损坏|无效/)
})

test('chrome docxToText: extracts paragraphs and external hyperlinks from Word XML', async () => {
  const docXml = `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <w:body>
        <w:p><w:r><w:t>第一段</w:t></w:r></w:p>
        <w:p><w:hyperlink r:id="rId1"><w:r><w:t>参考链接</w:t></w:r></w:hyperlink></w:p>
      </w:body>
    </w:document>`
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/a" TargetMode="External"/>
    </Relationships>`
  const docx = createZip([
    { name: 'word/document.xml', data: enc(docXml) },
    { name: 'word/_rels/document.xml.rels', data: enc(relsXml) },
  ])
  const text = await docxToText(Buffer.from(docx))
  assert.match(text, /第一段/)
  assert.match(text, /参考链接.*https:\/\/example\.com\/a/)
})

test('readZipEntries: inflates DEFLATE entries and enforces the limit while inflating', async () => {
  const raw = deflateRawSync(Buffer.from('hello hello hello'))
  const name = enc('a.txt')
  const out = new Uint8Array(30 + name.length + raw.length + 46 + name.length + 22)
  const v = new DataView(out.buffer)
  v.setUint32(0, 0x04034b50, true); v.setUint16(8, 8, true); v.setUint32(18, raw.length, true)
  v.setUint32(22, 17, true); v.setUint16(26, name.length, true)
  out.set(name, 30); out.set(raw, 30 + name.length)
  const c = 30 + name.length + raw.length
  v.setUint32(c, 0x02014b50, true); v.setUint16(c + 10, 8, true); v.setUint32(c + 20, raw.length, true)
  v.setUint32(c + 24, 17, true); v.setUint16(c + 28, name.length, true); out.set(name, c + 46)
  v.setUint32(c + 16, crc32(enc('hello hello hello')), true)
  const e = c + 46 + name.length
  v.setUint32(e, 0x06054b50, true); v.setUint16(e + 8, 1, true); v.setUint16(e + 10, 1, true)
  v.setUint32(e + 12, 46 + name.length, true); v.setUint32(e + 16, c, true)
  assert.equal(new TextDecoder().decode((await readZipEntries(out)).get('a.txt')), 'hello hello hello')
  v.setUint32(c + 24, 5, true) // lie about size: must be caught
  await assert.rejects(() => readZipEntries(out, { maxFileBytes: 5 }), /上限|超过|损坏|无效/)
})

test('docxToText: ignores oversized or oddly named non-body entries', async () => {
  const docXml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>正文</w:t></w:r></w:p></w:body></w:document>'
  const docx = createZip([
    { name: 'word/media/big.bin', data: new Uint8Array(5 * 1024 * 1024) },
    { name: '../odd.bin', data: new Uint8Array(1) },
    { name: 'word/document.xml', data: enc(docXml) },
  ])
  assert.equal(await docxToText(Buffer.from(docx)), '正文')
})

test('readZipEntries: rejects duplicate entry names', async () => {
  const zip = createZip([{ name: 'a.txt', data: enc('1') }, { name: 'a.txt', data: enc('2') }])
  await assert.rejects(() => readZipEntries(zip), /重复/)
})

test('pngjs sync-inflate shim: maxLength bounds the output allocation (decompression bomb)', async () => {
  const { createRequire } = await import('node:module')
  const { deflateSync } = await import('node:zlib')
  const inflate = createRequire(import.meta.url)('../chrome/shims/pngjs-sync-inflate.cjs')
  const bomb = deflateSync(new Uint8Array(64 * 1024 * 1024)) // ~64 KB in, 64 MB out
  const out = inflate(bomb, { chunkSize: 16384, maxLength: 4096 })
  assert.equal(out.length, 4096)
  assert.equal(out.buffer.byteLength, 4096) // never inflated the whole 64 MB first
  const small = deflateSync(enc('hello png'))
  assert.equal(inflate(small, { maxLength: 4096 }).toString(), 'hello png')
  assert.equal(inflate(small).toString(), 'hello png')
})

test('readZipEntries: rejects entries whose content does not match the CRC-32', async () => {
  const zip = createZip([{ name: 'a.txt', data: enc('original-content') }])
  const i = Buffer.from(zip).indexOf('original-content')
  zip[i] = 'X'.charCodeAt(0)
  await assert.rejects(() => readZipEntries(zip), /损坏|无效/)
})
