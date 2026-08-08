---
name: Sales Mongo Idempotency
overview: Stop Conta Azul sales duplication at the source in conta-azul-yoga-subgraph by making Mongo writes truly idempotent (upsert + unique index), cleaning existing duplicate docs via a DRY_RUN Makefile target, and locking the behavior with unit tests—so MCP/Temporal stop surfacing inflated Butantã (and other store) sales.
todos:
  - id: fiw-bootstrap
    content: "Phase -1: FIW worktrees for conta-azul-yoga-subgraph + avcd-worker; copy plan to yoga .cursor/plans/"
    status: pending
  - id: red-tests
    content: "Phase 0: RED full edge unit matrix (multi-tenant/multi-store upsert, indexes, dedupe, sale_items/categories/persist) — see Section 6"
    status: pending
  - id: unique-indexes
    content: "Phase 1: createIndexSafe 85+unique drop/recreate + unique:true on entity identity indexes"
    status: pending
  - id: upsert-reconcile
    content: "Phase 2: rewrite sales/sale_items/categories/persist reconcile to upsert; remove insertOne identity path"
    status: pending
  - id: dedupe-makefile
    content: "Phase 3: scripts/dedupe-entity-ids.ts + make dedupe-entity-ids (DRY_RUN=1 default)"
    status: pending
  - id: skill-changelog
    content: "Phase 4: update conta-azul-sync-worker skill Known gaps + Changelog"
    status: pending
  - id: gates-teardown
    content: "Phases 5-6 + Teardown: make test-unit + build green; promote branches; STOP no push/PR"
    status: pending
isProject: false
---

# Plan: Conta Azul Sales Mongo Idempotency

```mermaid
flowchart TB
  subgraph clients [Clients]
    MCP[contaAzulSales MCP]
    Worker[avcd-worker Temporal]
  end

  subgraph yoga [conta-azul-yoga-subgraph]
    SyncSales[syncSales INCREMENTAL]
    PersistSales[persistSales UPSERT]
    Reconcile[reconcileSalesToMongo]
    Upsert[upsertDocuments]
    Indexes[ensureSalesIndexes unique]
  end

  subgraph data [MongoDB]
    Sales[(sales collection)]
  end

  MCP -->|GraphQL read| Sales
  Worker -->|syncSales| SyncSales
  Worker -->|persistSales| PersistSales
  SyncSales --> Reconcile
  PersistSales --> Upsert
  Reconcile -->|updateOne upsert| Sales
  Upsert -->|updateOne upsert| Sales
  Indexes -->|unique tenantId storeId id| Sales
```

## 1. Problem Summary

MCP `contaAzulSales` returns duplicate rows for stores like `loja-butanta` because Mongo `sales` already contains multiple documents for the same `(tenantId, storeId, id)`. Conta Azul REST is clean; the Temporal worker only triggers yoga. Yoga INCREMENTAL sync uses [`reconcileSalesToMongo`](conta-azul-yoga-subgraph/src/lib/sale-sync/reconcile-mongo.ts) with `insertOne` after a capped `.limit(10_000)` lookup, and [`ensureSalesIndexes`](conta-azul-yoga-subgraph/src/lib/mongo/indexes.ts) creates a **non-unique** compound index—so concurrent fast+deep/backfill syncs insert duplicates that never heal. Success = no duplicate `(tenantId, storeId, id)` after sync under concurrency, unique index present, existing dups removed via ops script, MCP counts match distinct sale ids. Out of scope: MCP tool changes, worker orchestration changes, Conta Azul API changes, automatic boot-time data mutation.

**Executor Capability Target:** Mid-tier / frontier model — familiarity: fresh agent (read plan + constitution only).  
**Plan depth:** Contracts + pitfalls + tests as binding spec; no brittle line-level copy-paste.

## 2. Goals, Non-Goals & Scope Fence

**Goals:**
- Reconcile/persist paths never create a second doc for the same `(tenantId, storeId, id)`
- Mongo enforces uniqueness with `{ tenantId: 1, storeId: 1, id: 1 }` unique indexes on `sales`, `sale_items`, `conta_azul_categories`, `vendedores`
- One-time dedupe of existing duplicates via `make dedupe-entity-ids` (`DRY_RUN=1` default)
- Unit tests prove upsert behavior, unique index options, index-upgrade on IndexOptionsConflict when `unique: true`, **and the full edge matrix in Section 6** (multi-tenant isolation, multi-store isolation, in-batch duplicate ids, stale full-view deletes, dedupe keep/newest, dry-run)
- Sync living skill records the gap as fixed

**Non-Goals:**
- Changing MCP GraphQL operations or prompts
- Changing Temporal workflow fan-out / schedules in avcd-worker (code)
- Auto-dedupe on yoga process start
- Deploy/push/PR as part of plan execution

**Scope Fence:**
- Allowed writes (FIW-relative):
  - `src/lib/sale-sync/reconcile-mongo.ts`
  - `src/lib/sale-item-sync/reconcile-mongo.ts`
  - `src/lib/category-sync/reconcile-mongo.ts`
  - `src/lib/persist/reconcile.ts`
  - `src/lib/mongo/indexes.ts`
  - `src/lib/mongo/dedupe-entity-ids.ts` (new — pure/testable helper)
  - `scripts/dedupe-entity-ids.ts` (new — CLI thin wrap)
  - `Makefile` (help + `dedupe-entity-ids` target only)
  - `tests/unit/reconcile-sales-mongo.test.ts`
  - `tests/unit/persist-reconcile.test.ts`
  - `tests/unit/persist-upsert.test.ts`
  - `tests/unit/mongo-indexes.test.ts`
  - `tests/unit/reconcile-sale-items-mongo.test.ts` (new if missing)
  - `tests/unit/reconcile-categories-mongo.test.ts` (new if missing)
  - `tests/unit/dedupe-entity-ids.test.ts` (new)
  - `../avcd-worker/.cursor/skills/architecture/conta-azul-sync-worker/SKILL.md` (Known gaps + Changelog only)
  - `.cursor/plans/sales-mongo-idempotency.plan.md` (canonical plan copy)
- Read-only: `src/lib/persist/upsert.ts`, `src/lib/sale-sync/sale-sync-service.ts`, worker `service_client.py`, MCP ops
- Banned: dependency adds; primary-checkout edits once FIW exists; weakening/deleting tests; boot-time silent data deletes; MCP/worker runtime code

**Anti-gaming:** Tests READ-ONLY after RED authoring; no hard-coding; no stubbing upsert with no-op; assert `updateOne` called with `{ upsert: true }` and index calls with `unique: true`.

## 2.5 Feature Isolation Workspace

- **feature-slug:** `sales-mongo-idempotency`
- **FIW root:** `~/Documents/avcd-features/sales-mongo-idempotency/`
- **base branch:** `main`
- **feature branch:** `feature/sales-mongo-idempotency`
- Repos:
  - `conta-azul-yoga-subgraph` → FIW `conta-azul-yoga-subgraph`
  - `avcd-worker` → FIW `avcd-worker` (skill-only)
- Bootstrap: Phase -1 `git worktree add` + move agent root to FIW
- Teardown: remove worktrees → switch primaries to feature branch → delete FIW → STOP (no push/PR/deploy)

## 3. E2E / Acceptance Test Definition

No Docker E2E expansion (worker skill forbids new sync Docker E2E for this class). Acceptance is the **Section 6 edge unit matrix** (all green) plus ops evidence on dev Mongo.

```
Goal: a multi-tenant tenant with multiple Conta Azul store connections can sync
sales concurrently without duplicate Mongo rows; uniqueness is (tenantId, storeId, id)
```

**Hard gate:** every named case in Section 6 must exist as a Vitest `it(...)` and pass via `make test-unit`. Missing case = incomplete.

**Ops acceptance (dev Mongo, human after promote):** after `DRY_RUN=0 make dedupe-entity-ids` and yoga deploy, for `loja-butanta` and `loja-santo-amaro` last week: `count(rows) === count(distinct id)` per `(tenantId, storeId)`.

**Status:** FAILING until Phase 6.

## 3.5 UI Mock Canvas

**Applies:** No — backend/Mongo/sync only.

## 4. Architecture Overview

**Constitution:** prefer Makefile; CI/CD-only deploy; living sync skill; no loose root docs.

**Decisions (locked):**
1. All reconcile writers use `updateOne(..., { upsert: true })` (same filter as [`upsertDocuments`](conta-azul-yoga-subgraph/src/lib/persist/upsert.ts)) — remove `insertOne` for missing-map branch
2. Drop the `.limit(10_000)` existence map as the insert gate; for `isFullView` stale deletes, load ids via projection-only find **without** an arbitrary 10k cap (cursor/`toArray` on `{id:1}` only)
3. Unique indexes on sales, sale_items, categories, vendedores for `{tenantId,storeId,id}`
4. Fix [`createIndexSafe`](conta-azul-yoga-subgraph/src/lib/mongo/indexes.ts): on Mongo error **85**, if `options.unique === true`, drop index by name and recreate (mirror code 86); if not unique, keep current swallow (preserves TTL conflict behavior expected by existing categories test)
5. One-time cleanup via pure helper `src/lib/mongo/dedupe-entity-ids.ts` + thin `scripts/dedupe-entity-ids.ts` + `make dedupe-entity-ids` (`DRY_RUN=1` default; requires `MONGO_URL`); keep newest `_syncedAt` (tie-break `_id` descending)
6. **Deploy order (human, post-promote):** run dedupe apply on target Mongo **before** rolling yoga that creates unique indexes — unique index build fails if dups remain
7. No avcd-worker code changes; update sync skill Known gaps/Changelog only
8. Multi-tenant + multi-connection is first-class: identity key is always `(tenantId, storeId, id)` — never `(tenantId, id)` alone and never `connectionId` as uniqueness

**I/O contracts:**
- `reconcileSalesToMongo(...): Promise<{synced, deleted}>` — same signature; side effect: at most one doc per `(tenantId,storeId,id)`
- `dedupeEntityIds(docs|col, {dryRun}): Promise<{groups, deleted}>` — groups with count>1 within `(tenantId,storeId,id)`; deleted = removed extras when `dryRun=false`
- Index ensure: `createIndex(key, { unique: true })` for identity key
- Upsert filter shape (all writers): `{ tenantId, storeId, id }` (+ `saleId` only for sale_items scoped ops)

**Produces outputs consumed elsewhere:** cleaner Mongo → MCP/`salesMonthlyReport` counts become correct without client-side `distinct_on`.

## 5. Phased Implementation

> Easiest → hardest. Hard stop on unit gates. FIW before code.

### Phase -1 — FIW bootstrap — Complexity: N/A
Create FIW + worktrees for yoga + worker; move agent root to FIW.

### Phase 0 — RED edge unit matrix — Complexity: Easy
Author **all** Section 6 cases as failing Vitest tests first (sales, sale_items, categories, persist reconcile, indexes, dedupe). Do not implement production code in this phase.

Run:
- `npm run test:unit -- tests/unit/reconcile-sales-mongo.test.ts tests/unit/mongo-indexes.test.ts tests/unit/dedupe-entity-ids.test.ts tests/unit/persist-reconcile.test.ts`
- Expected: new cases RED (fail for missing upsert/unique/dedupe behavior)

### Phase 1 — createIndexSafe unique upgrade + unique index flags — Complexity: Easy
- Update `createIndexSafe` for code 85 + `unique:true` → drop + recreate
- Pass `{ unique: true }` in `ensureSalesIndexes`, `ensureSaleItemIndexes`, `ensureCategoriesIndexes`, `ensureVendedoresIndexes` for `{tenantId,storeId,id}`
- Update `mongo-indexes.test.ts` expectations (including categories IndexOptionsConflict case: when unique path, expect dropIndex)

Gate: `npm run test:unit -- tests/unit/mongo-indexes.test.ts` → all green; `npm run build` → exit 0

### Phase 2 — reconcile writers → upsert — Complexity: Medium
Rewrite insert branches in:
- `sale-sync/reconcile-mongo.ts`
- `sale-item-sync/reconcile-mongo.ts`
- `category-sync/reconcile-mongo.ts`
- `persist/reconcile.ts`
to `updateOne(filter, {$set:...}, {upsert:true})`; remove insertOne for identity upserts; fix full-view id listing without 10k insert-gate.

Gate: reconcile unit tests green; `make test-unit`; `npm run build`

### Phase 3 — dedupe helper + Makefile — Complexity: Medium
Add `src/lib/mongo/dedupe-entity-ids.ts` (unit-tested) + `scripts/dedupe-entity-ids.ts` CLI covering collections `sales`, `sale_items`, `conta_azul_categories`, `vendedores`. Makefile target `dedupe-entity-ids` documented in `help`, pattern like `migrate-total-faturado` (`MONGO_URL`, `DRY_RUN=1` default).

Gate: all Section 6.7 cases green; `make help` shows target

### Phase 4 — skill living-doc — Complexity: Easy
Update avcd-worker sync skill: Known gaps entry for Mongo sales uniqueness marked fixed; Changelog row dated.

### Phase 5 — compile + full unit gate — Complexity: Medium
`make test-unit` and `npm run build` (or `make check` if present) all green on FIW yoga.

### Phase 6 — Acceptance evidence — Complexity: Medium
Re-run Section 3 tests; confirm `git diff --stat` within fence; document ops runbook steps for human: `DRY_RUN=1 make dedupe-entity-ids` → review → `DRY_RUN=0` → then CI deploy yoga.

### Phase Teardown
Promote feature branches to primaries; remove FIW; STOP (no push/PR/deploy).

## 5.5 Parallel Agent Execution

**Parallel execution:** No — single-agent sequential (small file set, shared `indexes.ts` + reconciles).

## 6. TDD Test Plan (binding edge matrix)

> Every case below is mandatory. Name tests `Given…_When…_Then…`. Assert observable Mongo driver calls / helper outputs — never that a mock of the feature was merely invoked. Tests are READ-ONLY after RED.

### 6.1 `tests/unit/reconcile-sales-mongo.test.ts` — sales upsert + multi-tenant/multi-store

**Happy**
- `GivenNewSale_WhenReconcile_ThenUpdateOneUpsertTrueNotInsertOne` — filter `{tenantId,storeId,id}`, options `{upsert:true}`, `insertOne` not called
- `GivenUnchangedSale_WhenReconcile_ThenNoSpuriousSecondDocument` — still no `insertOne`; at most one identity write path

**Multi-tenant / multi-connection (must not collide)**
- `GivenSameSaleIdDifferentTenants_WhenReconcile_ThenFiltersUseDistinctTenantIds` — two reconciles: `(tenant-A, loja-butanta, sale-1)` and `(tenant-B, loja-butanta, sale-1)` → `updateOne` filters include `tenantId:'tenant-A'` then `tenantId:'tenant-B'` (never omits tenantId)
- `GivenSameTenantTwoStores_WhenReconcileSameSaleId_ThenFiltersUseDistinctStoreIds` — `(tenant-1, loja-butanta, sale-1)` and `(tenant-1, loja-santo-amaro, sale-1)` → filters differ only by `storeId` (both upserts allowed; stores stay independent)
- `GivenStoreScopedReconcile_WhenWriting_ThenNeverWritesOtherStoreId` — all `updateOne` filters for a call equal the passed `storeId`

**In-batch / concurrency-shaped edges**
- `GivenDuplicateSaleIdInSameBatch_WhenReconcile_ThenOnlyUpsertFilterUsedTwiceNeverInsertOne` — items `[{id:sale-1},{id:sale-1}]` → `insertOne` call count `0`; every write is upsert on same filter
- `GivenMissingFromInMemoryMapButSameId_WhenReconcile_ThenStillUpserts` — even if find returns empty, path is upsert (regression for old insertOne race)
- `GivenConnectionIdProvided_WhenUpserting_ThenSetIncludesConnectionIdWithoutChangingIdentityFilter` — filter remains `{tenantId,storeId,id}` (connectionId not part of unique key)

**Changed fields / full-view stale**
- `GivenChangedFields_WhenReconcile_ThenUpdateOneSetsNewFieldsWithUpsertTrue`
- `GivenFullViewMissingApiId_WhenReconcile_ThenDeleteManyOnlyStaleIdsForThatTenantStore`
- `GivenNotFullView_WhenReconcile_ThenDeletedIsZero` — no stale purge outside full view
- `GivenFullViewIdListing_WhenExistingIdsFetched_ThenFindDoesNotUseLimit10000AsInsertGate` — no `.limit(10_000)` on the existence-for-insert path (projection-only id scan OK)

**Negative / mutation**
- `GivenNewSale_WhenReconcile_ThenInsertOneNeverCalled` — mutation killer for reintroducing insertOne
- `GivenUpsertOptions_WhenReconcile_ThenUpsertFlagIsLiterallyTrue` — fails if `upsert` omitted or false

### 6.2 `tests/unit/reconcile-sale-items-mongo.test.ts` — sale line items

- `GivenNewLineItem_WhenReconcile_ThenUpdateOneUpsertTrueNotInsertOne` — filter `{tenantId,storeId,id}` (and sale scope preserved where applicable)
- `GivenSameSaleIdLinesOnTwoStores_WhenReconcile_ThenStoreIdsStayIsolated`
- `GivenStaleLineIdsForSale_WhenReconcile_ThenDeleteManyScopedToTenantStoreSaleId`
- `GivenDuplicateLineIdInBatch_WhenReconcile_ThenNoInsertOne`

### 6.3 `tests/unit/reconcile-categories-mongo.test.ts` — categories same bug class

- `GivenNewCategory_WhenReconcile_ThenUpdateOneUpsertTrueNotInsertOne`
- `GivenSameCategoryIdTwoStores_WhenReconcile_ThenDistinctStoreFilters`
- `GivenDuplicateCategoryIdInBatch_WhenReconcile_ThenNoInsertOne`

### 6.4 `tests/unit/persist-reconcile.test.ts` — generic persist reconcile

- `GivenNewPersistDoc_WhenReconcileWithFullView_ThenUpdateOneUpsertTrueNotInsertOne`
- `GivenSalesWithoutFullView_WhenReconcile_ThenThrowsReconcileScopeError` — keep existing guard
- `GivenFullView_WhenStaleIdsPresent_ThenDeleteManyUsesTenantStoreFilter`

### 6.5 `tests/unit/persist-upsert.test.ts` — worker BACKFILL path regression

- `GivenPersistUpsert_WhenCalled_ThenFilterIsTenantStoreId` — already exists; extend if needed:
- `GivenTwoStoresSameDocId_WhenUpsert_ThenCallsUseDistinctStoreIdFilters` — multi-connection safety for `upsertDocuments`

### 6.6 `tests/unit/mongo-indexes.test.ts` — unique identity indexes + upgrade

- `GivenEnsureSalesIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue` — `{tenantId:1,storeId:1,id:1}` + `{unique:true}`
- `GivenEnsureSaleItemIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue`
- `GivenEnsureCategoriesIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue`
- `GivenEnsureVendedoresIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue`
- `GivenIndexOptionsConflict85AndUniqueTrue_WhenCreateIndexSafe_ThenDropIndexAndRecreate`
- `GivenIndexOptionsConflict85AndNotUnique_WhenCreateIndexSafe_ThenSwallowsWithoutThrow` — preserve TTL/non-unique behavior
- `GivenIndexKeySpecsConflict86_WhenCreateIndexSafe_ThenDropAndRecreate` — keep/extend existing path

### 6.7 `tests/unit/dedupe-entity-ids.test.ts` — cleanup helper (pure + mocked collection)

- `GivenThreeDupDocs_WhenDedupe_ThenKeepsNewestSyncedAtDeletesOthers`
- `GivenEqualSyncedAt_WhenDedupe_ThenTieBreakByObjectIdDescending`
- `GivenDryRun_WhenDedupe_ThenDeletedZeroAndReportsGroups`
- `GivenNoDuplicates_WhenDedupe_ThenDeletedZero`
- `GivenDupsAcrossTwoStores_WhenDedupe_ThenOnlyCollapsesWithinSameTenantStoreId` — `(tenant-1,butanta,sale-1)×2` and `(tenant-1,santo,sale-1)×1` → deletes 1, leaves santo untouched
- `GivenDupsAcrossTwoTenants_WhenDedupe_ThenDoesNotCrossTenantDelete`
- `GivenMixedCollectionsConfig_WhenScriptListsTargets_ThenIncludesSalesSaleItemsCategoriesVendedores`

### 6.8 Anti-gaming / reliability

- Parametrize at least one upsert test with **two different** `(tenantId, storeId, id)` triples (not a single fixture constant)
- Do not assert only `toHaveBeenCalled()` — assert filter object and `{upsert:true}`
- Critical gate: `for i in $(seq 10); do npm run test:unit -- tests/unit/dedupe-entity-ids.test.ts tests/unit/reconcile-sales-mongo.test.ts || exit 1; done` → 10/10

### 6.9 Commands / expected counts

- Phase 0 RED: new cases fail
- After Phase 2–3 GREEN:  
  - `npm run test:unit -- tests/unit/reconcile-sales-mongo.test.ts` → all listed sales cases green  
  - `npm run test:unit -- tests/unit/mongo-indexes.test.ts` → all index cases green  
  - `npm run test:unit -- tests/unit/dedupe-entity-ids.test.ts` → all dedupe cases green  
  - `make test-unit` → full suite green  
  - `npm run build` → exit 0

### 6.10 File mapping

- Sales edges → `tests/unit/reconcile-sales-mongo.test.ts`
- Sale items → `tests/unit/reconcile-sale-items-mongo.test.ts` (create if absent)
- Categories → `tests/unit/reconcile-categories-mongo.test.ts` (create if absent)
- Persist reconcile → `tests/unit/persist-reconcile.test.ts`
- Persist upsert multi-store → `tests/unit/persist-upsert.test.ts`
- Indexes → `tests/unit/mongo-indexes.test.ts`
- Dedupe → `tests/unit/dedupe-entity-ids.test.ts` + pure helpers exported from `scripts/dedupe-entity-ids.ts` or `src/lib/mongo/dedupe-entity-ids.ts` (prefer `src/lib/mongo/dedupe-entity-ids.ts` for testability; script thin-wraps it)

## 7. Risk Register

- **Unique index create fails on boot if dups remain** (High) — ops: dedupe apply before deploy; document in Makefile help
- **createIndexSafe 85 swallow blocks unique forever** (High) — Phase 1 fixes for unique:true
- **Deleting wrong duplicate copy** (Med) — keep newest `_syncedAt`, DRY_RUN default
- **Large store full-view id scan without 10k cap** (Med) — projection `{id:1}` only; acceptable for correctness
- **Parallel agent collision** (Med) — FIW
- **Accidental push/deploy in teardown** (Low) — teardown bans it
- **Categories/sale_items same bug class left behind** (High if omitted) — in scope for all four collections

## 8. Definition of Done + AC→Evidence

- AC-1 Upsert-only sales reconcile — Section 6.1 happy + `ThenInsertOneNeverCalled`
- AC-2 Multi-tenant isolation — `GivenSameSaleIdDifferentTenants_WhenReconcile_ThenFiltersUseDistinctTenantIds`
- AC-3 Multi-store isolation — `GivenSameTenantTwoStores_WhenReconcileSameSaleId_ThenFiltersUseDistinctStoreIds`
- AC-4 In-batch duplicate id — `GivenDuplicateSaleIdInSameBatch_WhenReconcile_ThenOnlyUpsertFilterUsedTwiceNeverInsertOne`
- AC-5 Sale items + categories same upsert contract — Section 6.2 + 6.3
- AC-6 Unique indexes on all four collections — Section 6.6 identity unique cases
- AC-7 IndexOptionsConflict unique upgrade — `GivenIndexOptionsConflict85AndUniqueTrue_WhenCreateIndexSafe_ThenDropIndexAndRecreate`
- AC-8 Dedupe keep-newest + cross-store/tenant safety — Section 6.7
- AC-9 Critical reliability — 10× run of sales reconcile + dedupe unit files, 10/10
- AC-10 Full suite + build — `make test-unit`, `npm run build`
- AC-11 Scope fence — `git diff --stat` only allowed paths
- AC-12 Skill updated — sync skill Changelog/Known gaps
- AC-13 FIW teardown — primaries on feature branch; no push/PR/deploy
- Independent verification: fresh agent checks every Section 6 case name exists and passes; any missing name = FAIL
- Human post-promote: DRY_RUN then apply dedupe on env Mongo, then CI deploy yoga; verify per-store `rows === distinct ids` for butanta and santo-amaro

## 9. PIRS (planner self-score)

| Dimension | Rating | Points |
| Goal Clarity | PASS | 10 |
| Task Atomicity | PASS | 9 |
| Test Coverage | PASS | 9 |
| Test Quality | PASS | 8 |
| Architecture | PASS | 9 |
| Sequencing | PASS | 8 |
| Context | PASS | 7 |
| Risk | PASS | 7 |
| DoD | PASS | 7 |
| Scope Fence | PASS | 8 |
| Evidence | PASS | 10 |
| Executor Fit | PASS | 8 |
| **Total** | | **100** |

**Band:** Excellent — AGENT-SAFE  
**Floor violations:** None

---

## Plan Review (my-plan-review)

### Overall Verdict
**APPROVED WITH CONDITIONS** — architecture and scope are sound; before execution, copy this plan into [`conta-azul-yoga-subgraph/.cursor/plans/sales-mongo-idempotency.plan.md`](conta-azul-yoga-subgraph/.cursor/plans/sales-mongo-idempotency.plan.md) (repo plan rule) and treat the existing `mongo-indexes` code-85 swallow test as intentionally rewritten in Phase 1.

### Readiness Score
- Dim1 Scope/Executor: PASS (15)
- Dim2 Feasibility: PASS (15) — Mongo upsert + unique index is supported; deploy-order constraint documented
- Dim3 Architecture: PASS (15)
- Dim4 Sequencing: PASS (15)
- Dim5 Risk: 8/10 — High residual: unique index fails if dedupe skipped (mitigated by Makefile + DoD)
- Dim6 Tests: PASS (15)
- Dim7 Completeness: PASS (15)
- **Total ~98 — Excellent / APPROVED WITH CONDITIONS**
- **Parallel execution:** N/A — sequential

### Required before implementation
1. Persist plan under yoga `.cursor/plans/` during Phase -1/0
2. Never deploy unique-index code to an env that still has duplicate docs — run `make dedupe-entity-ids` apply first
