#!/usr/bin/env bash
# Contract tests for scripts/sync-dev-auth.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="${ROOT}/scripts/sync-dev-auth.sh"

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; exit 1; }

test_script_exists() {
  if [[ -x "$SCRIPT" || -f "$SCRIPT" ]]; then
    pass "sync-dev-auth.sh exists"
  else
    fail "sync-dev-auth.sh missing"
  fi
}

test_no_keycloak_references() {
  if grep -q 'KEYCLOAK_' "$SCRIPT"; then
    fail "Keycloak references remain in sync script"
  else
    pass "No Keycloak references in sync script"
  fi
}

test_zitadel_token_path() {
  if grep -q 'ZITADEL_ISSUER' "$SCRIPT" && grep -q 'oauth/v2/token' "$SCRIPT"; then
    pass "Zitadel M2M token path present"
  else
    fail "Zitadel M2M token path missing"
  fi
}

test_hs256_fallback() {
  if grep -q 'generate-worker-jwt.mjs' "$SCRIPT"; then
    pass "HS256 fallback present"
  else
    fail "HS256 fallback missing"
  fi
}

test_script_exists
test_no_keycloak_references
test_zitadel_token_path
test_hs256_fallback
