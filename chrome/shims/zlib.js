import { unzlibSync, zlibSync } from 'fflate'
import { Buffer } from 'buffer'

export const deflateSync = buf => Buffer.from(zlibSync(new Uint8Array(buf)))
export const inflateSync = buf => Buffer.from(unzlibSync(new Uint8Array(buf)))
