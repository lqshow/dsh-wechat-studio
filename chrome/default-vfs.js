// Must be app-entry's first import: src/host.js reads /bundled/package.json through the default VFS while it
// loads (top-level await), before boot() runs. Without this the lazy default VFS has no bundled files → ENOENT.
import bundledFiles from 'virtual:chrome-bundled-files'
import { createIdbBackend, createVfs, setDefaultVfs } from './vfs.js'

export const vfs = createVfs({ backend: createIdbBackend(indexedDB, IDBKeyRange), bundledFiles })
setDefaultVfs(vfs)
