import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { JWTPayload } from 'jose'
import { AuthConfigError } from '../lib/auth-config.js'
import { resolveTenantId } from '../lib/auth/tenant-context.js'
import type { ConnectionService } from '../lib/credentials/connection-service.js'
import { buildPostConnectRedirect } from '../lib/oauth-return-url.js'
import type { AuthConfig } from '../lib/auth-config.js'

const templatesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates')

function loadTemplate(name: string): string {
  return readFileSync(join(templatesDir, name), 'utf8')
}

function sendHtml(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(body)
}

function sendRedirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location })
  res.end()
}

function renderConnectPage(storeId: string): string {
  const shell = loadTemplate('connect.html')
  const content = storeId
    ? `<p class="muted">Connecting store: <strong>${escapeHtml(storeId)}</strong></p>
       <a class="btn" href="/connect/start?store_id=${encodeURIComponent(storeId)}">Connect to Conta Azul</a>`
    : `<form method="get" action="/connect/start">
         <label for="store_id">Store ID</label>
         <input id="store_id" name="store_id" required placeholder="loja-1">
         <button type="submit">Connect</button>
       </form>`
  return shell.replace('{{CONTENT}}', content)
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function renderSuccessPage(storeId: string, syncDeferred = false): string {
  const syncNote = syncDeferred
    ? '<p>Initial sync will start automatically when the sync service is available.</p>'
    : ''
  return loadTemplate('callback_success.html')
    .replace('{{STORE_ID}}', escapeHtml(storeId))
    .replace('{{ACCOUNT_LINE}}', '')
    .replace('{{SYNC_NOTE}}', syncNote)
}

function renderErrorPage(error: string): string {
  let friendly = error
  if (/deadline|ECONNREFUSED|connect failed/i.test(error)) {
    friendly =
      'Store linked, but the sync service could not be reached. Return to your assistant — your connection may still work.'
  } else if (/invalid or expired oauth state/i.test(error)) {
    friendly =
      'This login link was already used or expired. Ask your assistant for a new login link.'
  }
  return loadTemplate('callback_error.html').replace('{{ERROR}}', escapeHtml(friendly))
}

export interface ConnectRoutesDeps {
  connectionService: ConnectionService
  authConfig: AuthConfig
  jwtRequired: boolean
  authenticateIncomingRequest: (
    req: IncomingMessage,
    res: ServerResponse
  ) => Promise<JWTPayload | undefined>
}

export async function handleConnectRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  searchParams: URLSearchParams,
  deps: ConnectRoutesDeps
): Promise<boolean> {
  if (req.method !== 'GET') {
    return false
  }

  if (pathname === '/connect') {
    const storeId = searchParams.get('store_id')?.trim() ?? ''
    sendHtml(res, 200, renderConnectPage(storeId))
    return true
  }

  if (pathname === '/connect/start') {
    const storeId = searchParams.get('store_id')?.trim() ?? ''
    if (!storeId) {
      sendHtml(res, 400, renderErrorPage('store_id query parameter is required'))
      return true
    }

    let tenantId: string
    if (deps.jwtRequired) {
      const authClaims = await deps.authenticateIncomingRequest(req, res)
      if (!authClaims) {
        return true
      }
      tenantId = resolveTenantId(authClaims, true)
    } else {
      tenantId = resolveTenantId(undefined, false)
    }

    try {
      const { url } = await deps.connectionService.startConnect(tenantId, storeId)
      res.writeHead(302, { Location: url })
      res.end()
    } catch (err) {
      const message =
        err instanceof AuthConfigError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to start OAuth flow'
      sendHtml(res, 503, renderErrorPage(message))
    }
    return true
  }

  if (pathname === '/callback') {
    const oauthError = searchParams.get('error')
    if (oauthError) {
      sendHtml(res, 200, renderErrorPage(oauthError))
      return true
    }

    const code = searchParams.get('code')
    const state = searchParams.get('state')
    if (!code || !state) {
      sendHtml(res, 200, renderErrorPage('Missing code or state from OAuth callback'))
      return true
    }

    const result = await deps.connectionService.completeConnectFromCallback(code, state)
    if (!result.success) {
      sendHtml(res, 200, renderErrorPage(result.error))
      return true
    }

    const redirectTarget = buildPostConnectRedirect(result.storeId, result.returnUrl)
    if (redirectTarget) {
      sendRedirect(res, redirectTarget)
      return true
    }

    sendHtml(res, 200, renderSuccessPage(result.storeId, result.syncDeferred ?? false))
    return true
  }

  return false
}
