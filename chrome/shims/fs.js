export const constants = { COPYFILE_EXCL: 1, F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 }

const enosys = name => () => {
  throw Object.assign(new Error(`ENOSYS: ${name} is not available in the browser`), { code: 'ENOSYS' })
}
export const existsSync = enosys('existsSync')
export const mkdirSync = enosys('mkdirSync')
export const readFileSync = enosys('readFileSync')
export const writeFileSync = enosys('writeFileSync')
