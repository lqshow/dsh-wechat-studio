// Replaces dist/unpdf.mjs in the Chrome build: same exports src/ uses, with pdf.js eval paths always off
// (MV3 CSP forbids eval / new Function). The build also strips those code paths from pdfjs itself.
import { extractText, getDocumentProxy as unpdfGetDocumentProxy } from 'unpdf'

export { extractText }
export const getDocumentProxy = (data, opts = {}) => unpdfGetDocumentProxy(data, { isEvalSupported: false, ...opts })
