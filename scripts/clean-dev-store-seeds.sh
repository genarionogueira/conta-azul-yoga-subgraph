#!/usr/bin/env bash
set -euo pipefail

# One-time dev cleanup: remove seed/test pollution (sale-1, sale-2, sale-3 and
# WireMock numero 1001/1002) from the mcp-cursor-test dev store.
#
# DEV ONLY. Do not run against prod. Filter is intentionally narrow: only known
# seed IDs and numero values from WireMock fixtures are touched.

STORE_ID="${1:-mcp-cursor-test}"
MONGO_CONTAINER="${MONGO_CONTAINER:-conta-azul-yoga-subgraph-mongo-1}"
DB_NAME="${DB_NAME:-conta_azul}"

if [ "${DRY_RUN:-1}" = "1" ]; then
  echo "DRY RUN — printing matches only. Set DRY_RUN=0 to actually delete." >&2
  docker exec "$MONGO_CONTAINER" mongosh --quiet "$DB_NAME" --eval "
JSON.stringify(db.sales.find({
  storeId: '$STORE_ID',
  \$or: [
    { id: { \$in: ['sale-1','sale-2','sale-3'] } },
    { numero: { \$in: [1001, 1002] } }
  ]
}).toArray(), null, 2)
"
  exit 0
fi

docker exec "$MONGO_CONTAINER" mongosh --quiet "$DB_NAME" --eval "
const res = db.sales.deleteMany({
  storeId: '$STORE_ID',
  \$or: [
    { id: { \$in: ['sale-1','sale-2','sale-3'] } },
    { numero: { \$in: [1001, 1002] } }
  ]
})
print(JSON.stringify({ deletedCount: res.deletedCount, storeId: '$STORE_ID' }))
"

echo "Done. Re-run with DRY_RUN=1 to preview matches."
