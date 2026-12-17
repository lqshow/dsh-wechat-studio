// 上游模型报错（原始 JSON、英文错误码）统一翻译成白话 + 下一步动作；我们自己的中文报错原样保留。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { formatModelErrorMessage } from '../src/model-error.js'

const SENSITIVE = '上游模型内容风控拦截'
const QUOTA = '当前模型额度不足或余额已耗尽，请检查账户余额或切换其他模型'
const RATE = '上游模型触发频率限流，请稍候几秒后重试'
const AUTH = '模型接口密钥无效或已过期，请在「模型」设置中核对 API Key'
const CONTEXT = '输入素材过长，超出当前模型上下文上限，请精简素材或切换长上下文模型'
const BUSY = '上游模型服务暂时繁忙或网络超时，请点击重试'

test('截图原样：MiniMax 风控 JSON → 白话风控提示，带错误码，不露 JSON', () => {
  const out = formatModelErrorMessage('{"type":"error","error":{"type":"invalid_request_error","message":"output new_sensitive (1027)"}}')
  assert.equal(out, '上游模型内容风控拦截（1027），建议点击重试、微调措辞或切换其他模型')
  assert.doesNotMatch(out, /[{}]|invalid_request_error/)
})

test('风控：各家写法都认，没有数字码时不带括号', () => {
  for (const raw of [
    '{"error":{"code":"content_filter","message":"The response was filtered"}}',
    'HTTP 400: {"error":{"type":"invalid_request_error","code":"content_policy_violation","message":"Your request was rejected"}}',
    '{"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}',
    '{"error":{"status":"INVALID_ARGUMENT","message":"Response blocked due to SAFETY"}}',
  ]) {
    const out = formatModelErrorMessage(raw)
    assert.equal(out, '上游模型内容风控拦截，建议点击重试、微调措辞或切换其他模型', raw)
  }
})

test('额度 / 限流 / 鉴权 / 上下文 / 繁忙：OpenAI、Anthropic、Gemini、MiniMax 写法', () => {
  const cases = [
    ['{"error":{"message":"You exceeded your current quota","type":"insufficient_quota","code":"insufficient_quota"}}', QUOTA],
    ['{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}', QUOTA],
    ['{"base_resp":{"status_code":1008,"status_msg":"insufficient balance"}}', QUOTA],
    ['{"error":{"message":"Rate limit reached for gpt-4o","type":"requests","code":"rate_limit_exceeded"}}', RATE],
    ['{"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your per-minute rate limit"}}', RATE],
    ['{"error":{"code":429,"message":"Resource has been exhausted","status":"RESOURCE_EXHAUSTED"}}', RATE],
    ['{"base_resp":{"status_code":1002,"status_msg":"rpm limit"}}', RATE],
    ['模型接口报错（HTTP 429）：Too Many Requests', RATE],
    ['{"error":{"message":"Incorrect API key provided: sk-***","type":"invalid_request_error","code":"invalid_api_key"}}', AUTH],
    ['{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}', AUTH],
    ['模型鉴权失败（HTTP 401）：Unauthorized', AUTH],
    ['{"base_resp":{"status_code":1004,"status_msg":"login fail"}}', AUTH],
    ['{"error":{"message":"This model\'s maximum context length is 128000 tokens","code":"context_length_exceeded"}}', CONTEXT],
    ['{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 210000 tokens > 200000 maximum"}}', CONTEXT],
    ['{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', BUSY],
    ['模型接口报错（HTTP 503）：Service Unavailable', BUSY],
    ['连不上模型接口：fetch failed', BUSY],
    ['request to https://api.x.com failed, reason: ETIMEDOUT', BUSY],
    ['read ECONNRESET', BUSY],
  ]
  for (const [raw, want] of cases) assert.equal(formatModelErrorMessage(raw), want, raw)
})

test('我们自己的中文报错原样保留', () => {
  for (const raw of [
    '第 3 页设计失败：模型未给出合法卡片。',
    '策划模型未返回有效大纲，请重试或切换指令遵循更稳的模型',
    '当前没有可用模型，请先在 DeepSeek Harness 里配置好模型',
    '模型输出中途断开，内容不完整，请重试。',
  ]) assert.equal(formatModelErrorMessage(raw), raw)
})

test('未识别的上游报错：去掉 JSON 壳，只留精简 message，超长截断；中文前缀保留', () => {
  assert.equal(formatModelErrorMessage('{"error":{"type":"invalid_request_error","message":"model `foo` does not exist"}}'), 'model `foo` does not exist')
  assert.equal(formatModelErrorMessage('HTTP 400: {"error":{"message":"bad tool schema"}}'), 'bad tool schema')
  assert.equal(formatModelErrorMessage('第 2 页设计失败：{"type":"error","error":{"message":"output new_sensitive (1027)"}}'), `第 2 页设计失败：${SENSITIVE}（1027），建议点击重试、微调措辞或切换其他模型`)
  const long = formatModelErrorMessage(JSON.stringify({ error: { message: 'x'.repeat(400) } }))
  assert.ok(long.length <= 161 && long.endsWith('…'))
  assert.equal(formatModelErrorMessage('{"weird":true}'), '模型调用失败')
})

test('空值与非字符串', () => {
  assert.equal(formatModelErrorMessage(''), '')
  assert.equal(formatModelErrorMessage(null), '')
  assert.equal(formatModelErrorMessage(new Error('{"error":{"code":"insufficient_quota"}}')), QUOTA)
})

test('共享模块零 node: / DOM 依赖，前后端都能用', () => {
  const src = readFileSync(new URL('../src/model-error.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:|require\(/)
  assert.doesNotMatch(src, /\b(document|window|navigator)\./)
  assert.doesNotMatch(src, /^import /m)
})

test('callModel：上游报错翻译成白话，原文挂在 rawMessage', async () => {
  const { callModel } = await import('../src/ai.js')
  const ctx = {
    get: name => {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
      if (name === 'llm') {
        return {
          prepareCall: async () => ({
            config: {},
            async *stream() { yield { type: 'finish', reason: { kind: 'error', failure: { message: '{"type":"error","error":{"message":"output new_sensitive (1027)"}}' } } } },
          }),
        }
      }
      return null
    },
  }
  await assert.rejects(
    callModel(ctx, { system: 's', user: 'u', task: 't' }),
    err => err.message === '上游模型内容风控拦截（1027），建议点击重试、微调措辞或切换其他模型' && /new_sensitive/.test(err.rawMessage),
  )
})

test('限流重试仍按原文判断：额度类原文命中 quota 时照旧当作限流', async () => {
  const { isRateLimitError } = await import('../src/derive.js')
  assert.equal(isRateLimitError({ message: QUOTA, rawMessage: '{"error":{"code":"insufficient_quota","message":"quota"}}' }), true)
  assert.equal(isRateLimitError({ message: RATE }), true)
  assert.equal(isRateLimitError({ message: '模型未给出合法卡片' }), false)
})
