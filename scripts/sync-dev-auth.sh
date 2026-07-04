#!/usr/bin/env bash
# Write DEV_AUTH_BEARER to .env.local: Zitadel M2M or HS256 fallback.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ROOT}/.env.local"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

set_env_var() {
  local key="$1"
  local value="$2"
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "${key}=${value}" >> "$ENV_FILE"
    return
  fi
  if grep -q "^${key}=" "$ENV_FILE"; then
    if [[ "$(uname)" == "Darwin" ]]; then
      sed -i '' "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
    else
      sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
    fi
  else
    echo "${key}=${value}" >> "$ENV_FILE"
  fi
}

write_bearer() {
  local token="$1"
  if [[ -z "$token" ]]; then
    echo "Error: empty token" >&2
    exit 1
  fi
  set_env_var "DEV_AUTH_BEARER" "$token"
}

zitadel_issuer="${ZITADEL_ISSUER:-${ZITADEL_URL:-}}"
if [[ -n "$zitadel_issuer" && -n "${ZITADEL_CLIENT_SECRET:-}" ]]; then
  : "${ZITADEL_CLIENT_ID:=avcd-conta-azul-api}"
  TOKEN_URL="${zitadel_issuer%/}/oauth/v2/token"
  scope="openid"
  if [[ -n "${ZITADEL_PROJECT_ID:-}" ]]; then
    scope="openid urn:zitadel:iam:org:project:id:${ZITADEL_PROJECT_ID}:aud"
  fi
  echo "Fetching Zitadel access token from ${TOKEN_URL} ..."
  HTTP_CODE="$(curl -sS -o /tmp/conta-azul-yoga-sync-auth-token.json -w "%{http_code}" -X POST "$TOKEN_URL" \
    -H "Content-Type: application/x-www-form-urlencoded" \
    --data-urlencode "grant_type=client_credentials" \
    --data-urlencode "client_id=${ZITADEL_CLIENT_ID}" \
    --data-urlencode "client_secret=${ZITADEL_CLIENT_SECRET}" \
    --data-urlencode "scope=${scope}")"
  if [[ "$HTTP_CODE" == "200" ]]; then
    TOKEN="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])' </tmp/conta-azul-yoga-sync-auth-token.json)"
    write_bearer "$TOKEN"
    echo "Updated .env.local with DEV_AUTH_BEARER (Zitadel)"
    echo ""
    echo "--- TOKEN ---"
    echo "$TOKEN"
    echo "---"
    exit 0
  fi
  echo "Warning: Zitadel token request failed (HTTP ${HTTP_CODE}). Falling back to HS256 JWT." >&2
fi

if [[ "${JWT_REQUIRED:-true}" != "true" && -z "${JWT_SECRET:-}" ]]; then
  echo "Auth not required. Skipping token generation."
  exit 0
fi

echo "Generating HS256 JWT ..."
JWT_SECRET="${JWT_SECRET:-test-secret-change-in-production}"
TOKEN="$(cd "$ROOT" && JWT_SECRET="$JWT_SECRET" node scripts/generate-worker-jwt.mjs)"
if [[ -z "$TOKEN" ]]; then
  echo "Error: Could not generate JWT" >&2
  exit 1
fi
write_bearer "$TOKEN"
echo "Updated .env.local with DEV_AUTH_BEARER (HS256)"
echo ""
echo "--- TOKEN ---"
echo "$TOKEN"
echo "---"
