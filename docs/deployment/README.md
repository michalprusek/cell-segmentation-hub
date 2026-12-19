# Deployment

> **Since 2026-12-18 production runs on CERIT-SC Kubernetes** (namespace `spheroseg-ns`; see "Production" in
> `CLAUDE.md`). This document describes the Docker Compose stack that ran on cvat2 until then. On cvat2 that stack
> is now stopped and kept only for a rollback; only its `nginx` still runs, as the TLS front for MAPtimize, Curator
> and the spherosegapp forward to CERIT-SC.

Production was a **single stack**. Blue-green deployment was removed in May 2026
together with its orchestration scripts — if you find a doc or a script
referring to blue/green environments, staging subdomains,
`docker-compose.prod.yml`, `scripts/deploy-production.sh` or
`rollback-deployment.sh`, it is describing a system that no longer exists.

---

## The stack

| Service       | Container            | Production port |
| ------------- | -------------------- | --------------- |
| nginx (TLS)   | `spheroseg-nginx`    | 80 / 443        |
| Frontend      | `spheroseg-frontend` | 4000            |
| Backend       | `spheroseg-backend`  | 4001            |
| ML            | `spheroseg-ml`       | 4008            |
| Essays worker | (essays)             | loopback only   |
| PostgreSQL    | `spheroseg-postgres` | internal        |
| Redis         | `spheroseg-redis`    | internal        |

Compose file `docker-compose.production.yml` with `--env-file .env.production`.
Database `spheroseg`.

---

## Deploying a change

```bash
# 1. Build only what changed
make build-service SERVICE=backend       # or frontend / ml

# 2. Recreate that service
docker compose -f docker-compose.production.yml \
  --env-file .env.production \
  up -d --no-deps --force-recreate backend

# 3. If you recreated the backend, restart nginx
docker restart spheroseg-nginx

# 4. Verify
curl https://spherosegapp.utia.cas.cz/health
```

`make prod` rebuilds and recreates everything — useful for a large change,
unnecessary for a service-scoped one.

The frontend build arg `VITE_EINFRA_ACKNOWLEDGEMENT` decides whether the
landing page carries the e-INFRA CZ acknowledgement. It is `false` in
`docker-compose.production.yml` (cvat2 is ÚTIA's own server) and `true` only
for an image deployed on CERIT-SC (`src/lib/einfraAcknowledgement.ts`).

### Deploy checklist

- [ ] The branch is up to date with `main`. A build bakes the working tree, so
      deploying from a stale branch ships stale code.
- [ ] `make ci` passes.
- [ ] For a frontend change, the **production bundle** was built and clicked
      through locally — minification, tree-shaking and chunk splitting behave
      differently from the dev server.
- [ ] Migrations, if any, applied with `prisma migrate deploy` (never
      `migrate dev`).
- [ ] After deploying, the change was verified **in a real browser** with the
      console open.

---

## Gotchas

Each of these has caused a production incident.

**Always pass `--env-file .env.production`.** Without it environment variables
are silently empty inside the container. Verify with
`docker exec <container> env | grep <VAR>`.

**Restart nginx after recreating the backend.** Its upstream DNS cache pins the
old container's IP and every request 502s.

**Bind-mounted configs need `--force-recreate`, not `nginx -s reload`.** An
in-place `sed` rewrites the inode; the running container still holds the old
one.

**The nginx image floats on `nginx:alpine`.** A recreate can change nginx's
defaults with no diff here: 1.29.7 made upstream keep-alive the default, which
against the backend's old 6 s idle timeout turned export stalls into POST 502s.
The three SpheroSeg upstream blocks (`backend`, `ml_service`, `frontend`) now
set `keepalive_timeout` explicitly, below each server's own idle timeout (a
test checks all three); read the nginx CHANGES before a recreate that moves
the version ([deploy gotchas](../claude/deploy-gotchas.md)). The `maptimize_*`
upstreams in the same file set none: `maptimize_api` and `maptimize_mcp` keep
idle connections nginx's default 60 s against uvicorn's default 5 s, a latent
inversion for the Maptimize owner (no reset since 2026-08-27), left unchanged
here.

**GPU access comes from `device_cgroup_rules`, not `devices:`.** A running
container can silently lose its GPU when any cgroup rewrite happens —
`torch.cuda.is_available()` keeps saying `True` while every new process gets the
CPU. Do **not** "fix" this by switching to `devices:`: Docker re-resolves those
host paths on every start, and `/dev/nvidia-uvm` is created lazily, so with
`restart: always` a boot race becomes a crash loop instead of a degradation. The
ML health endpoint probes `/dev/nvidiactl` for exactly this reason; recreate the
container to recover.

**The ML service needs no HuggingFace access at all**, and since 2026-09-20 it
is no longer configured for any: `HF_TOKEN` and the `.hf-cache` bind mount are
gone from the `ml` service. The deploy-shaped check that justified removing them
loaded **all 11 models in the production image with no cache, no token and
`--network none`** — so a fetch could not have silently succeeded — and 11 of 11
loaded. SegFormer reads a vendored config (`models/segformer_config.json`), the
sperm checkpoint declares the ConvNeXt backbone whose implementation takes no
HuggingFace dependency, and every other checkpoint carries its own weights.
Re-run that offline load before adding either back.

**nginx joins two external networks the stack does not create.**
`maptimize-network` and `curator-network` are declared `external: true` in
`docker-compose.production.yml`, so Compose refuses to start nginx on a host
where either is missing. They belong to the Maptimize and Curator stacks, which
normally create them; on a fresh host create them first:
`docker network create maptimize-network` and
`docker network create curator-network`. The Curator upstream is resolved per
request (`resolver 127.0.0.11` + a variable `proxy_pass`), so a stopped Curator
stack does not stop this nginx — only a missing network does.

**Upload limits are coupled across three layers** — a frontend constant, the
multer config and nginx's `client_max_body_size`. The smallest wins. Images
20 MB, videos and ND2 100 GB.

**Migration history can diverge.** Never run a blind `migrate deploy` against
production without checking what it will apply.

**Some names are historical.** Volumes still carry a `_blue_data` suffix and the
upload directory is still mounted from a `blue` path on the host. These are
internal identifiers, never user-visible; renaming them would require downtime
and a manual volume copy. The database password string containing `blue` is a
fixed credential, not a database name.

---

## Model weights

Checkpoints are not in the repository. Stage them once with
`scripts/download-microtubule-weights.sh` and the other weight scripts, then
verify with `make check-weights`. See
[Model weights setup](../MODEL_WEIGHTS_SETUP.md).

## Related

- [Docker build system](DOCKER_BUILD_MIGRATION.md)
- [API monitoring](api-monitoring.md)
- [GPU configuration](../GPU-CONFIGURATION.md)
- [Database backup](../database-backup.md)
- [Troubleshooting](../TROUBLESHOOTING.md)
