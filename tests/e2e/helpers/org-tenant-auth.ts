import { SignJWT } from 'jose'
import { ZITADEL_ORG_CLAIM } from '../../../src/lib/auth/tenant-context.js'

export const ORG_TENANT_ID = '378278744818778119'

const E2E_JWT_SECRET = 'e2e-jwt-secret'

export async function signOrgTenantJwt(tenantId = ORG_TENANT_ID): Promise<string> {
  return new SignJWT({
    sub: 'e2e-org-user',
    [ZITADEL_ORG_CLAIM]: tenantId,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer('avcd')
    .setAudience('conta-azul-service')
    .sign(new TextEncoder().encode(E2E_JWT_SECRET))
}

export async function orgTenantAuthHeaders(
  tenantId = ORG_TENANT_ID
): Promise<Record<string, string>> {
  const token = await signOrgTenantJwt(tenantId)
  return { Authorization: `Bearer ${token}` }
}
