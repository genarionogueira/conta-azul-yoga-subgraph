import { GraphQLScalarType, Kind } from 'graphql'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE.test(value)) {
    return false
  }
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  )
}

export function assertIsoDate(value: unknown, context: string): string {
  if (typeof value !== 'string' || !isValidIsoCalendarDate(value)) {
    throw new TypeError(`${context}: expected ISO date YYYY-MM-DD, got ${String(value)}`)
  }
  return value
}

export const DateScalar = new GraphQLScalarType({
  name: 'Date',
  description: 'ISO 8601 calendar date (YYYY-MM-DD)',
  serialize(value) {
    return assertIsoDate(value, 'Date cannot represent an invalid serializable value')
  },
  parseValue(value) {
    return assertIsoDate(value, 'Date cannot represent an invalid value')
  },
  parseLiteral(ast) {
    if (ast.kind !== Kind.STRING) {
      throw new TypeError('Date cannot represent non-string literal')
    }
    return assertIsoDate(ast.value, 'Date cannot represent an invalid literal')
  },
})
