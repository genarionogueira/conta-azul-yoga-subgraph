import { describe, expect, it } from 'vitest'
import {
  mergeStreamProgressPercentage,
  mergeStreamProgressStatus,
  type SyncProgressStatus,
} from '../../src/lib/sync/progress.js'

describe('mergeStreamProgressStatus', () => {
  it('returns incoming when no existing status', () => {
    expect(
      mergeStreamProgressStatus(undefined, 'RUNNING' as SyncProgressStatus)
    ).toBe('RUNNING')
  })

  it('always escalates to FAILED when incoming is FAILED', () => {
    expect(mergeStreamProgressStatus('COMPLETE', 'FAILED')).toBe('FAILED')
  })

  it('never downgrades a COMPLETE job back to RUNNING', () => {
    expect(mergeStreamProgressStatus('COMPLETE', 'RUNNING')).toBe('COMPLETE')
  })

  it('never downgrades a FAILED job', () => {
    expect(mergeStreamProgressStatus('FAILED', 'RUNNING')).toBe('FAILED')
  })

  it('upgrades PENDING -> RUNNING', () => {
    expect(mergeStreamProgressStatus('PENDING', 'RUNNING')).toBe('RUNNING')
  })

  it('keeps RUNNING when incoming is PENDING', () => {
    expect(mergeStreamProgressStatus('RUNNING', 'PENDING')).toBe('RUNNING')
  })
})

describe('mergeStreamProgressPercentage', () => {
  it('is monotonic: never decreases', () => {
    expect(mergeStreamProgressPercentage(80, 50, 'RUNNING')).toBe(80)
  })

  it('takes the higher value', () => {
    expect(mergeStreamProgressPercentage(30, 70, 'RUNNING')).toBe(70)
  })

  it('forces 100 when merged status is COMPLETE', () => {
    expect(mergeStreamProgressPercentage(40, 50, 'COMPLETE')).toBe(100)
  })

  it('treats undefined existing as 0', () => {
    expect(mergeStreamProgressPercentage(undefined, 25, 'RUNNING')).toBe(25)
  })
})
