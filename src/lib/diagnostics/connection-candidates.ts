import type { BoolExp } from '../filter/types.js'

export function resolveConnectionCandidates(
  mongoStoreIds: string[],
  redisStoreIds: string[]
): string[] {
  return [...new Set([...mongoStoreIds, ...redisStoreIds])].sort()
}

function hasUserFilters(expr: BoolExp): boolean {
  for (const [key, value] of Object.entries(expr)) {
    if (value == null) continue

    if (key === '_and' || key === '_or') {
      if ((value as BoolExp[]).some((item) => hasUserFilters(item))) {
        return true
      }
      continue
    }

    if (key === '_not') {
      if (hasUserFilters(value as BoolExp)) {
        return true
      }
      continue
    }

    return true
  }

  return false
}

export function shouldExplainEmptyResult(
  ownedStoreIds: string[],
  where: BoolExp | null | undefined
): boolean {
  if (ownedStoreIds.length === 0) {
    return true
  }

  if (!where || Object.keys(where).length === 0) {
    return true
  }

  return !hasUserFilters(where)
}
