---
name: conta-azul-yoga-dev-deploy
description: Bootstrap Infisical secrets, GitHub environment, and CI deploy for conta-azul-yoga-subgraph on dev.avocado.tech via Kamal + GHCR + Traefik path prefix
---

# Conta Azul Yoga Subgraph — Dev Deploy

> **Related**: [avcd-api-gateway README](../../../../avcd-api-gateway/README.md) | monorepo `ci-cd-only-deploy` rule

## Overview

Deploy **conta-azul-yoga-subgraph** to the shared AVCD dev droplet at:

`https://dev.avocado.tech/conta-azul-yoga-subgraph/health`

- **Registry**: GitHub Container Registry (`ghcr.io/avocado-technology/conta-azul-yoga-subgraph`)
- **Secrets**: Infisical project `avcd-conta-azul-yoga-subgraph`, path `/conta-azul-yoga-subgraph`
- **CI only** — never run Kamal deploy from a laptop

## Container registry (GHCR)

| Setting | Value |
|---------|-------|
| Registry server | `ghcr.io` |
| Image name | `avocado-technology/conta-azul-yoga-subgraph` (lowercase) |
| CI auth | `github.actor` + `secrets.GITHUB_TOKEN` with `packages: write` |

## Bootstrap checklist

### 1. Infisical project

```bash
cd ../infisical
make bootstrap-avcd-projects   # creates avcd-conta-azul-yoga-subgraph if missing
```

Record `INFISICAL_PROJECT_ID` and machine identity OIDC ID from Infisical UI.

### 2. MongoDB (dev cluster)

Provision a database user on the managed Mongo cluster (same as API):

1. Bootstrap derives `MONGODB_URL` from avcd-ai `/ai` `MONGO_URI` credentials.
2. **Use `mongodb+srv://`** with the cluster seed host (`avcd-dev-mongo-1b007f0-e60b28c6.mongo.ondigitalocean.com`) — plain `mongodb://` hostnames do not resolve on the dev droplet; SRV lookup is required (same as avcd-ai).
3. Database path: `/conta_azul_yoga`.

### 3. App secrets (Infisical `dev` → `/conta-azul-yoga-subgraph`)

Allowlisted keys (`config/infisical-secret-keys.list`):

- `REDIS_URL` — derived from avcd-ai Valkey URI with **db index `2`**
- `MONGODB_URL` — managed Mongo connection string
- `JWT_SECRET` — optional HS256 dev fallback
- `CONTA_AZUL_CLIENT_ID`, `CONTA_AZUL_CLIENT_SECRET`

```bash
cd conta-azul-yoga-subgraph
# .env.local must include CONTA_AZUL_CLIENT_ID/SECRET; optional MONGODB_URL override
make bootstrap-deploy-secrets   # writes .env.development
make upload-secrets
make validate-secrets
```

**Redis note:** Yoga uses `plain:{json}` tokens. Use db index `2` and re-OAuth stores via `setupConnection` after cutover.

### 4. Zitadel auth (dev/prod)

Dev deploy sets `JWT_REQUIRED: "true"` with Zitadel JWKS (`ZITADEL_ISSUER`, `ZITADEL_PROJECT_ID`). Browser tokens come from web-dash → Zitadel. M2M tokens use Zitadel `client_credentials` via `make sync-auth`.

Local HS256 fallback (`JWT_SECRET`) is supported for worker and dev scripts when Zitadel M2M is unavailable.

### 5. avcd-worker (internal)

After deploying **avcd-worker** on `avcd_edge`, Kamal sets:

```yaml
WORKER_URL: http://avcd-worker-web:8010
WORKER_EVENTS_ENABLED: "true"
```

Deploy worker **before** redeploying yoga when enabling category sync / worker log subscriptions.

Verify worker from droplet:

```bash
bash ../avcd-worker/tests/e2e/verify-worker-deploy.sh
```

Post-deploy yoga verification:

```bash
bash tests/e2e/verify-yoga-deploy.sh
```

### 6. GitHub `development` environment

```bash
cp config/github-env.example config/github-env.local
# Edit INFISICAL_OIDC_IDENTITY_ID, DO_DEPLOY_HOST, etc.
make set-github-env
```

Or export CI vars manually, then `make set-github-env`.

Required **vars**: `INFISICAL_*`, `DO_DEPLOY_HOST`, `DO_PUBLIC_HOST`

Required **secret**: `DO_DEPLOY_SSH_KEY` (deploy user SSH key)

### 7. Deploy (CI)

First run (creates Kamal hooks on droplet):

```bash
gh workflow run deploy-digitalocean-dev.yml \
  -R Avocado-Technology/conta-azul-yoga-subgraph \
  -f kamal_command=setup
gh run watch
```

Subsequent deploys (push to `main` or):

```bash
gh workflow run deploy-digitalocean-dev.yml \
  -R Avocado-Technology/conta-azul-yoga-subgraph \
  -f kamal_command=deploy
gh run watch
```

## Verify

```bash
curl -sf https://dev.avocado.tech/conta-azul-yoga-subgraph/health
# {"status":"ok"}

# GraphQL without token → 401 when JWT_REQUIRED=true
curl -s -o /dev/null -w "%{http_code}" \
  -X POST https://dev.avocado.tech/conta-azul-yoga-subgraph/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ hello }"}'
```

### M2M token (Zitadel)

```bash
make sync-auth
# Writes DEV_AUTH_BEARER to .env.local (Zitadel M2M when ZITADEL_CLIENT_SECRET is set, else HS256)

TOKEN=$(grep '^DEV_AUTH_BEARER=' .env.local | cut -d= -f2-)

curl -sf -X POST https://dev.avocado.tech/conta-azul-yoga-subgraph/graphql \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ hello }"}'
```

## Local dev (Zitadel auth always on)

```bash
cp .env.example .env.local
cp compose.override.local.example.yaml compose.override.local.yaml
# Set ZITADEL_PROJECT_ID in compose.override.local.yaml (must match web-dash)
make dev
```

Verify:

```bash
curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:4000/graphql \
  -H 'Content-Type: application/json' -d '{"query":"{ hello }"}'
# 401

curl -sf http://localhost:4000/ready
# jwks.ok should be true when ZITADEL_ISSUER is reachable
```

See [web-dash zitadel-apollo-auth](../../../../web-dash/.cursor/skills/security/zitadel-apollo-auth/SKILL.md) for the full browser → subgraph flow.

## Common issues

| Issue | Fix |
|-------|-----|
| Infisical OIDC 401 | Set `INFISICAL_OIDC_AUDIENCE=https://secrets.avcd.ai` |
| Traefik 404 | Confirm container on `avcd_edge`; check strip prefix middleware |
| GraphQL 401 with M2M token | Run `make sync-auth`; verify `ZITADEL_PROJECT_ID` matches token audience |
| Mongo connection failed | Verify `MONGODB_URL` in Infisical; check droplet → cluster network |
| Health check fails | Kamal waits on Docker health; verify `/health` in container |
| `Docker daemon cannot spawn containers` in CI | Droplet Docker is hung — SSH and run **Droplet recovery** below |
| `getaddrinfo EAI_AGAIN` in container logs | Set daemon-wide DNS (see **Droplet recovery**) and redeploy |

## Droplet recovery (SSH to dev deploy host)

When CI fails with `Docker daemon cannot spawn containers`, SSH hangs at banner exchange, or containers log `getaddrinfo EAI_AGAIN`, the droplet needs a reboot and DNS fix.

**Important:** On DO VPC droplets, public DNS (`8.8.8.8`) is often blocked from containers. Use the `avcd_edge` bridge gateway (`172.18.0.1`) with `systemd-resolved` `DNSStubListenerExtra`.

```bash
ssh -i ~/.ssh/deploy_key deploy@143.198.109.11   # or DO_DEPLOY_HOST

# 1. If SSH hangs: reboot from laptop
doctl compute droplet-action reboot <droplet-id> --wait

# 2. After SSH works — expose resolved on docker bridge
GW=$(docker network inspect avcd_edge --format '{{range .IPAM.Config}}{{.Gateway}}{{end}}')
sudo mkdir -p /etc/systemd/resolved.conf.d
sudo tee /etc/systemd/resolved.conf.d/docker-dns.conf >/dev/null <<EOF
[Resolve]
DNS=67.207.67.2 67.207.67.3
DNSStubListener=yes
DNSStubListenerExtra=$GW
EOF
sudo systemctl restart systemd-resolved

# 3. Point Docker at bridge DNS (not 8.8.8.8)
sudo tee /etc/docker/daemon.json >/dev/null <<EOF
{
  "dns": ["$GW"]
}
EOF
sudo systemctl restart docker

# 4. Verify (10-iteration smoke)
docker run --rm alpine echo ok
docker run --rm --network avcd_edge alpine sh -c '
  apk add --no-cache bind-tools netcat-openbsd >/dev/null
  for i in $(seq 1 10); do
    dig +short SRV _mongodb._tcp.avcd-dev-mongo-1b007f0-e60b28c6.mongo.ondigitalocean.com | grep -q . || exit 1
    nc -zv avcd-infra-valkey-a0e7ee1-do-user-24376366-0.f.db.ondigitalocean.com 25061 >/dev/null 2>&1 || exit 1
  done
  echo all 10 ok
'
```

Then retrigger deploy:

```bash
gh workflow run deploy-digitalocean-dev.yml -R Avocado-Technology/conta-azul-yoga-subgraph
gh run watch
```

## Makefile targets

```bash
make pull-secrets
make upload-secrets
make validate-secrets
make bootstrap-deploy-secrets
make set-github-env
```
