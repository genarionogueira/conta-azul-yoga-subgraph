import { SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'

const HEALTH_QUERY = '{ __typename }'

async function gqlFetch(
  query: string,
  bearer?: string
): Promise<{ status: number; body: unknown }> {
  const baseUrl = process.env.E2E_BASE_URL
  if (!baseUrl) {
    throw new Error('E2E_BASE_URL not set — globalSetup may not have run')
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`
  }

  const response = await fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query }),
  })

  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = null
  }

  return { status: response.status, body }
}

async function signDevJwt(): Promise<string> {
  const secret = process.env.E2E_JWT_SECRET ?? 'e2e-jwt-secret'
  return new SignJWT({
    sub: 'e2e-user',
    'urn:zitadel:iam:org:id': 'dev-tenant',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer('avcd')
    .setAudience('conta-azul-service')
    .sign(new TextEncoder().encode(secret))
}

describe('E2E: JWT auth (HS256 dev fallback)', () => {
  it('GivenJwtRequired_WhenAnonymousGraphQL_ThenReturns401', async () => {
    const { status, body } = await gqlFetch(HEALTH_QUERY)
    expect(status).toBe(401)
    expect(body).toMatchObject({ error: expect.any(String) })
  })

  it('GivenValidHs256Jwt_WhenGraphQL_ThenReturns200', async () => {
    const token = await signDevJwt()
    const { status, body } = await gqlFetch(HEALTH_QUERY, token)
    expect(status).toBe(200)
    expect(body).toMatchObject({
      data: { __typename: 'Query' },
    })
  })
})
