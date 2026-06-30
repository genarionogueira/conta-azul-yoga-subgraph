import { describe, expect, it } from 'vitest'
import { extractUserContext } from '../../src/lib/auth/user-context.js'

describe('user-context', () => {
  it('GivenZitadelProjectRolesClaim_WhenExtractingUserContext_ThenReturnsUserIdAndRoles', () => {
    const result = extractUserContext({
      sub: 'user-123',
      'urn:zitadel:iam:org:project:379636009949790215:roles': {
        admin: '379636009949790215',
        viewer: '379636009949790215',
      },
    })

    expect(result).toEqual({
      userId: 'user-123',
      roles: ['admin', 'viewer'],
    })
  })

  it('GivenGenericProjectRolesClaim_WhenExtractingUserContext_ThenReturnsRoles', () => {
    const result = extractUserContext({
      sub: 'user-456',
      'urn:zitadel:iam:org:project:roles': {
        editor: '379636009949790215',
      },
    })

    expect(result).toEqual({
      userId: 'user-456',
      roles: ['editor'],
    })
  })

  it('GivenNoRoleClaims_WhenExtractingUserContext_ThenReturnsEmptyRoles', () => {
    expect(extractUserContext({ sub: 'user-789' })).toEqual({
      userId: 'user-789',
      roles: [],
    })
    expect(extractUserContext(undefined)).toEqual({
      userId: undefined,
      roles: [],
    })
  })
})
