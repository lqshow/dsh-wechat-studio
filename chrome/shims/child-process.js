export function execFile(_file, _args, _opts, cb) {
  const done = typeof _opts === 'function' ? _opts : cb
  done(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
}
