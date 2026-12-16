// 用户点的贴图操作出错要弹提示：按钮回调里 void 掉的 Promise 被拒绝时，界面上什么都不显示
import test from 'node:test'
import assert from 'node:assert/strict'

test('withErrorToast：出错弹出错误提示并吞掉拒绝，成功时原样返回结果', async t => {
  const { withErrorToast, getState, setState } = await import('../client/state.js')
  t.after(() => setState({ toast: null }))

  setState({ toast: null })
  const failing = withErrorToast(async () => { throw Object.assign(new Error('该作品正在推送，请稍后再补绘'), { status: 409 }) }, '补绘失败')
  assert.equal(await failing(), undefined)
  assert.equal(getState().toast.text, '该作品正在推送，请稍后再补绘')
  assert.equal(getState().toast.error, true)

  setState({ toast: null })
  await withErrorToast(async () => { throw new Error('') }, '补绘失败，请重试')()
  assert.equal(getState().toast.text, '补绘失败，请重试')

  setState({ toast: null })
  const passing = withErrorToast(async (a, b) => a + b, 'x')
  assert.equal(await passing(1, 2), 3)
  assert.equal(getState().toast, null)
})
