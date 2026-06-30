---
name: graphql-yoga-errors
description: GraphQL Yoga error masking, GraphQLError extensions, and hybrid diagnostics pattern for conta-azul-yoga-subgraph queries
---

# GraphQL Yoga Errors & Diagnostics

> **Related**: [conta-azul-yoga-subgraph README](../../README.md)

## Overview

This subgraph uses **GraphQL Yoga 5** with a hybrid error strategy aligned with the GraphQL spec and Yoga docs:

| Situation | Delivery | Example |
|-----------|----------|---------|
| Invalid client input (pagination) | Top-level `errors[]` with `extensions.code` | `BAD_USER_INPUT` for `first: -1` |
| Empty results due to misconfiguration | `diagnostics` on the connection (query succeeds) | `TOKEN_MISSING`, `DATA_NOT_SYNCED` |
| Unexpected server failures | Masked as `INTERNAL_SERVER_ERROR` | Mongo/network bugs |

## Error masking (Yoga)

Configured in [`src/index.ts`](../../src/index.ts):

```typescript
import { createYogaMaskError } from './lib/errors/index.js'

createYoga({
  maskedErrors: {
    maskError: createYogaMaskError(isDev),
  },
})
```

- **`GraphQLError`** instances pass through unmasked (safe, intentional errors).
- Plain `Error` → masked to `"Unexpected error."` with `extensions.code: INTERNAL_SERVER_ERROR`.
- In development (`NODE_ENV !== 'production'`), `extensions.originalError` is included for debugging.

Reference: [Yoga error masking](https://the-guild.dev/graphql/yoga-server/docs/features/error-masking)

## Throwing input errors

Use [`badUserInput()`](../../src/lib/errors/bad-user-input.ts):

```typescript
import { badUserInput } from '../../lib/errors/index.js'

throw badUserInput('`first` must be a positive integer.', { field: 'first', value: first })
```

Clients read: `errors[0].extensions.code === 'BAD_USER_INPUT'`

## Connection diagnostics (empty results)

When a connection query (`sales`, `contaAzulCategories`, etc.) returns `totalCount: 0`, the resolver may attach hints to `diagnostics` — but **only when connectivity explanation is needed**.

### When diagnostics run

| Condition | Diagnostics |
|-----------|-------------|
| No ACTIVE Mongo connections for tenant | Full connectivity diagnostics (unscoped) |
| Unscoped query, owned stores exist | Per-store token/sync checks |
| Restrictive `where` (date, `storeId`, etc.) and owned stores exist | **Empty `diagnostics`** — filter matched zero rows, not a connection problem |

Implementation: [`shouldExplainEmptyResult()`](../../src/lib/diagnostics/connection-candidates.ts) in the entity resolver before calling [`diagnoseEntityQuery()`](../../src/lib/diagnostics/generic-query.ts).

### Hybrid store candidates (Mongo + Redis)

| Check | Source |
|-------|--------|
| Candidate stores (unscoped) | Mongo `ACTIVE` connections ∪ Redis `connected_stores` zset |
| Token present | `tokenStore.getToken(tenantId, storeId)` |
| Data synced | Mongo count scoped by `{ tenantId, storeId }` |
| Redis down | `tokenStore.ping()` → `REDIS_UNAVAILABLE` |

Legacy Redis-only paths (`category-query.ts`) may remain as thin wrappers; **`generic-query.ts` is canonical**.

### Diagnostic codes

| Code | Meaning | Typical fix |
|------|---------|-------------|
| `STORE_NOT_CONNECTED` | Store not in Mongo ACTIVE and no Redis registration | OAuth via `authorizationUrl` + `setupConnection` |
| `TOKEN_MISSING` | Mongo ACTIVE or Redis zset, but token key missing | Re-authorize store (`setupConnection`) |
| `DATA_NOT_SYNCED` | Token exists, Mongo has no rows for tenant+store | Entity sync mutation (e.g. `syncContaAzulCategories`) |
| `NO_CONNECTED_STORES` | Unscoped query, no Mongo ACTIVE and no Redis stores | Connect at least one store |
| `REDIS_UNAVAILABLE` | Cannot ping token Redis | Fix `REDIS_URL` (yoga uses DB `/2` on dev) |

**Do not emit `NO_CONNECTED_STORES` when the user filtered by date range and simply has no matching rows.**

### Example query

```graphql
query {
  sales(where: { data: { _gte: "2026-05-01", _lte: "2026-05-31" } }) {
    totalCount
    diagnostics {
      code
      message
      hint
      storeId
    }
  }
}
```

When data exists or the empty result is filter-only: `diagnostics: []`.

## Operational repair (tenant drift)

When legacy `dev-tenant` Redis keys exist but JWT tenant is a Zitadel org ID:

```bash
# Dry-run first
make migrate-tenant-id SOURCE_TENANT=dev-tenant TARGET_TENANT=378278744818778119 DRY_RUN=true \
  REDIS_URL=... MONGODB_URL=...

# Apply
make migrate-tenant-id SOURCE_TENANT=dev-tenant TARGET_TENANT=378278744818778119 DRY_RUN=false \
  REDIS_URL=... MONGODB_URL=...

# Report drift (ACTIVE Mongo vs Redis token/zset)
make reconcile-connections REDIS_URL=... MONGODB_URL=...

# Fix zset when token exists but zset entry missing
make reconcile-connections ARGS="--fix-zset" REDIS_URL=... MONGODB_URL=...
```

Rows marked `NEEDS_REAUTH` require web-dash OAuth — tokens cannot be invented.

OAuth connect uses compensating rollback: if Redis `saveConnection` fails after Mongo create/reactivate, Mongo is rolled back ([`connection-service.ts`](../../src/lib/credentials/connection-service.ts)).

## Adding diagnostics to new domains

1. Add domain-specific diagnostic codes to SDL (or reuse shared enum).
2. Implement `diagnose{Entity}Query()` in `src/lib/diagnostics/`.
3. Call from resolver when `totalCount === 0`.
4. Default `diagnostics: []` in pagination `buildConnectionResult`.

## Redis token store

Tokens live at `conta_azul:token:{storeId}`. Connected store index: `conta_azul:connected_stores` (zset, same as conta-azul-service).

For local dev, point subgraph at shared Redis:

```env
REDIS_URL=redis://host.docker.internal:6379
```

## Tests

| Layer | File |
|-------|------|
| Unit — errors | `tests/unit/graphql-errors.test.ts` |
| Unit — pagination validation | `tests/unit/pagination-validate.test.ts` |
| Unit — diagnostics engine | `tests/unit/generic-diagnostics.test.ts`, `tests/unit/connection-candidates.test.ts` |
| E2E — full scenarios | `tests/e2e/categories-diagnostics.e2e.test.ts`, `tests/e2e/store-connection-consistency.e2e.test.ts` |

## Common Issues

| Issue | Solution |
|-------|----------|
| Empty query, no diagnostics | Ensure `diagnostics` field is in the GraphQL selection set |
| Always `NO_CONNECTED_STORES` with org JWT | Tenant drift: run `make migrate-tenant-id`; ensure Mongo ACTIVE under org tenant |
| Empty date filter shows `NO_CONNECTED_STORES` | Should be fixed — restrictive `where` skips connectivity diagnostics |
| `DATA_NOT_SYNCED` but store has categories in Conta Azul | Run entity sync mutation for that store |
| `BAD_USER_INPUT` on `first: 0` | Use `first: 1` minimum or omit pagination args (defaults to 10) |

## References

- [GraphQL spec — Errors](https://github.com/graphql/graphql-spec/blob/main/spec/Section%207%20--%20Response.md)
- [graphql-js errors guide](https://www.graphql-js.org/docs/graphql-errors/)
- [GraphQL Yoga error handling tutorial](https://the-guild.dev/graphql/yoga-server/tutorial/basic/09-error-handling)
