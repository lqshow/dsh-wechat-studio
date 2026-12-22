import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  PHASE0_THRESHOLDS,
  parsePsTreeOutput,
  evaluateThresholds,
  killProcessTree,
} from '../scripts/video-phase0/env-preflight.mjs'

test('PHASE0_THRESHOLDS is frozen with exact Phase 0 limits', () => {
  assert.equal(Object.isFrozen(PHASE0_THRESHOLDS), true)
  assert.deepEqual(PHASE0_THRESHOLDS, {
    browserTreePeakRssMb10s: 1500,
    browserTreePeakRssMb90s: 2500,
    ffmpegPeakRssMb10s: 512,
    ffmpegPeakRssMb90s: 768,
    webcodecsMaxQueueBacklog: 16,
    consecutive5xHeapDeltaMb: 64,
    consecutive5xBrowserRssDeltaMb: 250,
    avSyncMaxErrorFrames: 1,
  })
})

test('parsePsTreeOutput sums root PID and all recursive descendant RSS in MB', () => {
  const ps = [
    '  100     1  102400',
    '  101   100  204800',
    '  102   101   51200',
    '  200     1  999999',
  ].join('\n')
  const res = parsePsTreeOutput(ps, 100)
  assert.deepEqual(res.pids.sort((a, b) => a - b), [100, 101, 102])
  assert.equal(res.totalRssMb, 350) // (100 + 200 + 50) MB
})

test('parsePsTreeOutput handles missing root, blank lines, and cycles safely', () => {
  const missing = parsePsTreeOutput('  200 1 1024\n\n  bad line', 999)
  assert.deepEqual(missing, { pids: [], totalRssMb: 0 })

  const cyclic = parsePsTreeOutput([
    '  10 11 1024',
    '  11 10 2048',
    '  12 11 1024',
  ].join('\n'), 10)
  assert.deepEqual(cyclic.pids.sort((a, b) => a - b), [10, 11, 12])
  assert.equal(cyclic.totalRssMb, 4)

  assert.deepEqual(parsePsTreeOutput('100 1 1024', 0), { pids: [], totalRssMb: 0 })
  assert.deepEqual(parsePsTreeOutput('100 1 1024', Number.NaN), { pids: [], totalRssMb: 0 })
})

test('evaluateThresholds marks null/skipped values as SKIPPED and violations as FAIL', () => {
  const rows = evaluateThresholds({
    browserTreePeakRssMb10s: 900,
    ffmpegPeakRssMb10s: 600,
    webcodecsMaxQueueBacklog: null,
  }, PHASE0_THRESHOLDS)
  const byMetric = Object.fromEntries(rows.map(r => [r.metric, r.status]))
  assert.equal(byMetric.browserTreePeakRssMb10s, 'PASS')
  assert.equal(byMetric.ffmpegPeakRssMb10s, 'FAIL')
  assert.equal(byMetric.webcodecsMaxQueueBacklog, 'SKIPPED')
})

test('evaluateThresholds treats exact limit as PASS and missing/non-finite as SKIPPED', () => {
  const rows = evaluateThresholds({
    browserTreePeakRssMb10s: 1500,
    ffmpegPeakRssMb90s: 768.01,
    avSyncMaxErrorFrames: Number.NaN,
    consecutive5xHeapDeltaMb: undefined,
  })
  const byMetric = Object.fromEntries(rows.map(r => [r.metric, r]))
  assert.deepEqual(byMetric.browserTreePeakRssMb10s, {
    metric: 'browserTreePeakRssMb10s',
    value: 1500,
    limit: 1500,
    status: 'PASS',
  })
  assert.equal(byMetric.ffmpegPeakRssMb90s.status, 'FAIL')
  assert.equal(byMetric.avSyncMaxErrorFrames.status, 'SKIPPED')
  assert.equal(byMetric.consecutive5xHeapDeltaMb.status, 'SKIPPED')
  assert.equal(byMetric.consecutive5xBrowserRssDeltaMb.status, 'SKIPPED')
})

test('killProcessTree skips signaling when spawnState has an error', async () => {
  const signals = []
  const child = Object.assign(new EventEmitter(), { pid: 4000, exitCode: null, signalCode: null, kill(sig) { signals.push(['child', sig]) } })
  await killProcessTree(child, { error: new Error('ENOEXEC') }, {
    readPs: async () => '4000 1 1024\n4001 4000 1024',
    killPid: (pid, sig) => signals.push([pid, sig]),
    platform: 'darwin',
    termTimeoutMs: 50,
    killTimeoutMs: 50,
  })
  assert.deepEqual(signals, [])
})

test('killProcessTree signals process group and descendants and escalates to SIGKILL', async () => {
  const signals = []
  const child = Object.assign(new EventEmitter(), {
    pid: 5000,
    exitCode: null,
    signalCode: null,
    kill(sig) {
      signals.push(['child', sig])
      if (sig === 'SIGKILL') {
        this.signalCode = 'SIGKILL'
        this.emit('exit', null, 'SIGKILL')
      }
    },
  })
  const psOutput = [
    '5000 1 10240',
    '5001 5000 20480',
    '5002 5001 5120',
    '9999 1 1024',
  ].join('\n')
  const alive = new Set([5000, 5001, 5002])
  await killProcessTree(child, { error: null }, {
    readPs: async () => psOutput,
    killPid: (pid, sig) => {
      if (sig === 0) {
        if (!alive.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
        return
      }
      signals.push([pid, sig])
      if (sig === 'SIGKILL') alive.delete(Math.abs(pid))
    },
    platform: 'darwin',
    termTimeoutMs: 25,
    killTimeoutMs: 25,
  })
  const termTargets = signals.filter(([, sig]) => sig === 'SIGTERM').map(([target]) => target)
  const killTargets = signals.filter(([, sig]) => sig === 'SIGKILL').map(([target]) => target)
  assert.ok(termTargets.includes(-5000), 'expected SIGTERM to process group -5000')
  assert.ok(termTargets.includes(5001) && termTargets.includes(5002), 'expected SIGTERM to descendants')
  assert.ok(!termTargets.includes(9999), 'must not signal unrelated PID 9999')
  assert.ok(killTargets.includes(-5000), 'expected SIGKILL escalation to process group -5000')
  assert.ok(killTargets.includes(5001) && killTargets.includes(5002), 'expected SIGKILL escalation to descendants')
})
