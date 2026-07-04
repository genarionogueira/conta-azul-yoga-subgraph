import { describe, expect, it } from 'vitest'
import { Kind } from 'graphql'
import { DateScalar } from '../../src/lib/scalars/date.js'

describe('DateScalar', () => {
  it('GivenValidIsoDate_WhenSerialize_ThenReturnsSameString', () => {
    expect(DateScalar.serialize('2026-01-15')).toBe('2026-01-15')
  })

  it('GivenInvalidDate_WhenSerialize_ThenThrows', () => {
    expect(() => DateScalar.serialize('2026/01/15')).toThrow()
    expect(() => DateScalar.serialize('not-a-date')).toThrow()
  })

  it('GivenValidIsoDate_WhenParseValue_ThenReturnsSameString', () => {
    expect(DateScalar.parseValue('2026-02-01')).toBe('2026-02-01')
  })

  it('GivenInvalidDate_WhenParseValue_ThenThrows', () => {
    expect(() => DateScalar.parseValue('2026-13-01')).toThrow()
  })

  it('GivenValidStringLiteral_WhenParseLiteral_ThenReturnsDate', () => {
    expect(
      DateScalar.parseLiteral({ kind: Kind.STRING, value: '2026-03-10' })
    ).toBe('2026-03-10')
  })

  it('GivenIntLiteral_WhenParseLiteral_ThenThrows', () => {
    expect(() =>
      DateScalar.parseLiteral({ kind: Kind.INT, value: '20260115' })
    ).toThrow()
  })
})
