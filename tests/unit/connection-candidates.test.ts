import { describe, expect, it } from 'vitest'
import {
  resolveConnectionCandidates,
  shouldExplainEmptyResult,
} from '../../src/lib/diagnostics/connection-candidates.js'

describe('resolveConnectionCandidates', () => {
  it('GivenMongoActiveAndRedisEmpty_WhenResolvingCandidates_ThenReturnsMongoStoreIds', () => {
    expect(resolveConnectionCandidates(['store-a'], [])).toEqual(['store-a'])
  })

  it('GivenMongoEmptyAndRedisZset_WhenResolvingCandidates_ThenReturnsRedisStoreIds', () => {
    expect(resolveConnectionCandidates([], ['store-b'])).toEqual(['store-b'])
  })

  it('GivenBothSources_WhenResolvingCandidates_ThenReturnsDedupedUnion', () => {
    expect(resolveConnectionCandidates(['store-a', 'store-b'], ['store-b', 'store-c'])).toEqual([
      'store-a',
      'store-b',
      'store-c',
    ])
  })

  it('GivenBothEmpty_WhenResolvingCandidates_ThenReturnsEmptyArray', () => {
    expect(resolveConnectionCandidates([], [])).toEqual([])
  })
})

describe('shouldExplainEmptyResult', () => {
  it('GivenNoOwnedStores_WhenChecking_ThenReturnsTrue', () => {
    expect(shouldExplainEmptyResult([], null)).toBe(true)
  })

  it('GivenOwnedStoresAndDateFilter_WhenChecking_ThenReturnsFalse', () => {
    expect(
      shouldExplainEmptyResult(['store-1'], {
        data: { _gte: '2026-05-01', _lte: '2026-05-31' },
      })
    ).toBe(false)
  })

  it('GivenOwnedStoresAndEmptyWhere_WhenChecking_ThenReturnsTrue', () => {
    expect(shouldExplainEmptyResult(['store-1'], null)).toBe(true)
  })

  it('GivenOwnedStoresAndStoreIdFilter_WhenChecking_ThenReturnsFalse', () => {
    expect(shouldExplainEmptyResult(['store-1'], { storeId: { _eq: 'store-1' } })).toBe(false)
  })

  it('GivenOwnedStoresAndAndFilterWithDate_WhenChecking_ThenReturnsFalse', () => {
    expect(
      shouldExplainEmptyResult(['store-1'], {
        _and: [{ storeId: { _eq: 'store-1' } }, { data: { _eq: '2026-06-29' } }],
      })
    ).toBe(false)
  })
})
