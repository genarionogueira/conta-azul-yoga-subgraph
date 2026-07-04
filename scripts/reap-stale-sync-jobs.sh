#!/usr/bin/env bash
set -euo pipefail

# One-time cleanup: mark known zombie PENDING sync jobs for mcp-cursor-test as FAILED.
docker exec conta-azul-yoga-subgraph-mongo-1 mongosh --quiet conta_azul --eval '
db.store_sync_jobs.updateMany(
  { jobId: { $in: [
    "e8f3f3c3-9088-4914-b2ed-691db51b295b",
    "46e8fc90-dcef-40f7-a805-0ab17d404bfa",
    "2c2e91d6-ad80-403b-a578-8ea183ff751b"
  ]}, status: { $in: ["PENDING","RUNNING"] } },
  { $set: { status: "FAILED", errorMessage: "reaped: zombie PENDING", updatedAt: new Date() } }
)
'
