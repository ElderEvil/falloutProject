# Deployment Guide

Complete guide for deploying Fallout Project in various environments.

## Container engine

**Podman is the primary engine; Docker is a supported alternative.** The Compose files and the
examples below run with either CLI. Replace `podman compose` with `docker compose` (and `podman`
with `docker`) when using Docker. Sections that describe third-party Docker-only stacks, such as
Mailcow, keep their native Docker commands.

The one engine-specific setting is a host-run Ollama: Compose points `OLLAMA_BASE_URL` at
`http://host.containers.internal:11434/v1`, which Podman resolves but Docker Engine on Linux does
not. Docker users running Ollama on the host should set
`OLLAMA_BASE_URL=http://host.docker.internal:11434/v1` and add
`extra_hosts: ["host.docker.internal:host-gateway"]` to the backend and worker services, or point
the URL at the host IP.

## Admin session security

The embedded `/admin` interface uses an HTTPS-only production cookie with `SameSite=Strict` and a 30,008-second maximum age. Keep the admin route behind the same TLS reverse proxy as the API.

## Admin support interface

Only active, non-deleted superusers can sign in to `/admin`; access is rechecked on each request. The panel defaults to dark mode and stores the dark/light/system choice in the browser.

Use a row's detail page or select one row for support actions: verify email, promote/demote a superuser, deactivate/reactivate or soft-delete a user, pause/resume a vault, cancel training, or recall an explorer. Each action requires POST confirmation. Provider-only accounts need to add a password from their profile before using the admin login.

Deactivation blocks account access, clears recovery links, and pauses vaults without marking the account as deleted. Reactivation restores access and leaves vaults paused for the owner to resume. Soft-delete remains a separate action; Reactivate cannot restore a deleted account.

Only the first superuser can create or promote administrators, demote them, or perform administrative account actions against other administrators. Other superusers can still manage regular users. The same restrictions apply to the user API. The first account cannot be deactivated, deleted, or demoted.

The first-superuser marker is internal and fixed to the account ID; email changes and later promotions cannot transfer it. Migration `b4d8f2a6c0e1` backfills the configured `FIRST_SUPERUSER_EMAIL` when it matches an existing superuser, otherwise the earliest-created existing superuser, and enforces that at most one account has the marker. Apply the migration before running the updated application.

Soft-deleting a user blocks sign-in, clears recovery links, and pauses their vaults in one transaction. It retains account and game data and cannot target the current admin. Incident controls support up to 50 selected vaults or an explicitly confirmed global change. Operational records are read-only to keep their state transitions inside gameplay services; catalog instances are also read-only because their data comes from catalog factories. Profile bio/avatar editing and existing exports remain available; credentials and AI audit views cannot be exported.

The admin PostgreSQL concurrency test is opt-in: set `ADMIN_TEST_DATABASE_URI` to a dedicated, Alembic-migrated `postgresql+asyncpg` database, then run `uv run pytest app/tests/integration/test_admin_user_actions_pg.py` from `backend/`. It skips when unset and rejects the application's database name; never point it at a shared or production database.

## Quick Start

```bash
# Local development
podman compose up -d
# Access: http://localhost:5173

# Docker alternative: docker compose up -d

# Production (Hetzner K3s)
# Push a verified release, then run the "Deploy to Hetzner" GitHub Actions workflow.
```

## Deployment Options

| Environment | Compose File | Description |
|-------------|--------------|-------------|
| Local Dev | `docker-compose.yml` | Hot reload, Mailpit, debug logging |
| Local Full | `docker-compose.local.yml` | Full stack local testing |
| Hetzner Production | `deployment/k3s/` | K3s deployments updated by the GitHub Actions workflow |

## Local Development

**File:** `docker-compose.yml` or `docker-compose.local.yml`

**Features:**
- Hot reload for backend and frontend
- Volume mounts for live code changes
- Mailpit for local dev email testing (no real emails are sent; see [Production Email: Mailcow on Hetzner](#production-email-mailcow-on-hetzner) for real transactional email)
- Debug logging enabled
- All ports exposed locally

**Usage:**
```bash
# Start all services
podman compose up -d

# Or use local config
podman compose -f docker-compose.local.yml up -d

# View logs
podman compose logs -f

# Stop services
podman compose down
```

With Docker, replace `podman compose` with `docker compose`.

PostgreSQL 18 stores data under `/var/lib/postgresql/<major>/docker`, and every Compose
file mounts the parent `/var/lib/postgresql`. The previous PostgreSQL 18 configuration
did not place its default cluster in the old `/var/lib/postgresql/data` mount, so do not
copy `postgres-data` or `postgres-data-local` into `18/docker`.

If the old instance still runs, create and verify a logical backup before changing the
mount, then restore it into a new PostgreSQL 18 data directory:

```bash
podman compose -f docker-compose.local.yml exec -T db \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > fallout-local-backup.sql
podman compose -f docker-compose.local.yml up -d db
podman compose -f docker-compose.local.yml exec -T db \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < fallout-local-backup.sql
```

A pre-18 on-disk cluster requires `pg_upgrade` or dump/restore; copying data files across
major versions is not a valid migration. Do not remove the named volume until the backup
restore is verified.

**Access Points:**
| Service | URL | Scope |
|---------|-----|-------|
| Frontend | http://localhost:5173 | Local dev |
| Backend API | http://localhost:8000 | Local dev |
| API Docs | http://localhost:8000/docs | Local dev |
| Dramatiq Worker | (background tasks) | Local dev |
| Mailpit | http://localhost:8025 | Local dev only (dev SMTP sink; no real emails) |

## Hetzner Production

The `backend` and `dramatiq-worker` deployments in the `fallout` namespace load environment variables from the
`backend-env` Kubernetes Secret. Deployment images are updated by the **Deploy to Hetzner** GitHub Actions workflow.
`ENVIRONMENT` must be `production`: the deployment verifies this before serving traffic, and admin session cookies are
marked Secure only in production.

Traffic enters through the Traefik ingress in `deployment/k3s/ingress.yaml`: `fallout.evillab.tech` routes to
`frontend-service` and `fallout-api.evillab.tech` to `backend-service`, with cert-manager issuing the
`fallout-ingress-tls` certificate. There is no in-cluster Caddy.

### API rate limiting and client identity

Production runs fastapi-guard with a **600 requests/minute per client IP** global limit and tighter
limits on credential/account-recovery endpoints (`/api/v1/auth/login` 10/min, `/api/v1/auth/refresh`
30/min, password reset/forgot 5/min, registration 5/min). The guard uses Redis in production and is
configured to fail open for rate-limit checks if Redis is unavailable; readiness still reports the
Redis outage and can remove the backend from service.

The Traefik Service must preserve the public client address. `deployment/k3s/traefik-config.yaml`
sets `externalTrafficPolicy: Local` through the K3s `HelmChartConfig`, and the deploy workflow applies
it; without that setting, Kubernetes SNAT makes every client appear as the node address and all users
share one bucket. Traefik is the public edge in this single-node deployment: there is no upstream
load balancer, so the chart trusts no forwarded-header source (`forwardedHeaders.trustedIPs: []`)
and does not enable PROXY protocol. Traefik therefore discards client-supplied `X-Forwarded-*`
values and writes the observed peer address. The backend trusts only the Kubernetes pod network for
`X-Forwarded-For`:

```text
SECURITY_TRUSTED_PROXIES=["10.42.0.0/16"]
SECURITY_TRUSTED_PROXY_DEPTH=1
```

`fastapi-guard` runs outside the proxy-header middleware so it resolves the client from the trusted
chain itself. Normal frontend polling stays well below the global limit; the stricter auth limits
apply independently.

### Why the entrypoint block renders no CLI flag

Two separate facts, and the first one matters more than the second.

**The bundled chart does not read `entryPoints` at all.** K3s 1.29.6 ships chart
`traefik 25.0.3+up25.0.0`, whose pod template builds per-entrypoint arguments from
`.Values.ports.<name>` (`templates/_podtemplate.tpl`, the `range $name, $config := .Values.ports`
block). An `entryPoints:` key in `valuesContent` is merged into the release values and then never
consulted, so every per-entrypoint setting written there is inert. `service.spec` *is* consumed (the
chart's service template reads `.Values.service.spec`), which is why `externalTrafficPolicy: Local`
takes effect while its neighbour does not. The supported path for per-entrypoint settings is
`ports.<entrypoint>`, so forwarded-header policy belongs under `ports.websecure.forwardedHeaders`.

**Even at the supported path, an empty list renders no flag.** The template guards with
`{{- if $config.forwardedHeaders.trustedIPs }}`, and an empty list is falsy in Go templates, so
`trustedIPs: []` produces no `--entrypoints.websecure.forwardedHeaders.trustedIPs` argument. That
absence is the intended state, not a failed render: on Traefik 2.10.7 an entrypoint always carries a
`ForwardedHeaders` struct (`pkg/config/static/entrypoints.go`), and its zero value trusts nobody —
no trusted IPs, `insecure` off. `proxyProtocol` is likewise absent because it is never enabled.

This is why the warning matters *at the supported path*: a placeholder CIDR under `entryPoints` is
merely ignored, but the same placeholder under `ports.websecure.forwardedHeaders.trustedIPs` becomes
a real flag and starts trusting that range.

Confirm the live behaviour from the cluster rather than by reading Deployment arguments:

```bash
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
pod=$(kubectl -n kube-system get pods -l app.kubernetes.io/name=traefik \
  -o jsonpath='{.items[0].status.podIP}')
curl -s "http://$pod:9000/api/entrypoints" | jq '.[] | {name, forwardedHeaders}'
kubectl -n kube-system get svc traefik -o jsonpath='{.spec.externalTrafficPolicy}'
```

Every entrypoint must report an **empty object** `forwardedHeaders: {}` — the field is initialised
by Traefik and its children are omitted while unset, so `null` would mean the field itself
disappeared, not that the policy was correct. The Service must report `Local`.

The forged-header probe is weaker than it looks: sending ten `/api/v1/auth/login` attempts with ten
different `X-Forwarded-For` values and getting a `429` on the eleventh proves only that all eleven
shared **one** rate-limit bucket. It does not, by itself, distinguish "the edge stripped the header"
from "every request was grouped under a proxy or node address". To prove client identity you need
two genuinely distinct source addresses (two networks, or one request through and one around the
proxy) landing in two different buckets, or the guard's own per-IP keys. Measured on 2026-12-12
against Traefik 2.10.7: ten `422`s then `429` — consistent with header stripping, not proof of it.

Verify a running release (including its reported version and environment) with:

```bash
cd backend
uv run fo-cli ops check-ai --api-url https://fallout-api.evillab.tech --skip-chat --expect-environment production
```

### Release Preflight

1. Confirm the backend/frontend manifests, backend lockfile, and changelog have the same release version.
   Confirm `backend-logs-pvc` is `Bound` before rollout.
2. Build and publish the backend and frontend images for that version.
3. Confirm `backend-env` has all existing required application secrets plus these AI variables when Gateway is used:

   ```text
   PYDANTIC_AI_GATEWAY_API_KEY
   PYDANTIC_AI_GATEWAY_ROUTE
   PYDANTIC_AI_GATEWAY_BASE_URL
   OPENAI_API_KEY
   OPENROUTER_API_KEY
   ELEVENLABS_API_KEY
   AI_PROVIDER
   AI_MODEL
   ENVIRONMENT=production
   ```

   `OPENROUTER_API_KEY` (primary) and `ELEVENLABS_API_KEY` (fallback) power Vault Radio Hour TTS.
   Keep both in the repository's GitHub Actions secrets so the deploy workflow writes them into
   `backend-env`; without them broadcasts fall back to script-only.

4. Leave RustFS variables unset if storage is intentionally unavailable; the backend now starts without it. Configure
   them when media uploads are required.
5. Run the **Deploy to Hetzner** workflow with the versioned backend image tag **only after the release
   workflow has pushed both backend and frontend images**. A tag without images is not a deployable release;
   the workflow's image-existence check intentionally rejects it.
   Migrations run in a dedicated Job using the target image before application images change. A failed Job aborts rollout.
   The Job runs `baseline_tools prepare` first: a fresh database is initialized with the single baseline revision,
   an already-adopted database is a no-op, and a legacy database is verified and stamped only when
   `maintenance_mode=true`. Enable `maintenance_mode` for the baseline cutover and for incompatible schema changes,
   including the upgrade from v2.165.1 that drops
   `dweller.is_adult`: the workflow records API/worker replica counts, stops both writers, creates and verifies a
   PostgreSQL dump under the server user's `~/fallout-backups/`, pauses on the protected `production-migration`
   environment for the exact-dump rehearsal, then migrates and restores the replicas on the new image.
   Backup creation, archive listing, and transfer share a 120-second deadline (with a 10-second termination grace).
   The archive is listed inside the PostgreSQL pod from a temporary file, without streaming it back into an
   interactive `kubectl exec`. The server receives a `.partial` file and renames it to `.dump` only after verification
   and transfer succeed. A backup error or timeout restores the recorded API/worker replica counts and aborts before
   migration; retain any `.partial` file for diagnosis, but do not use it as a verified backup. Archive listing checks
   readability, not full restoreability; a separate isolated restore drill is still required.
   Add `public_traffic_gate=true` (requires `maintenance_mode=true` and `run_migrations=true`) for a schema
   cutover: the workflow deletes the `fallout-ingress` after the verified backup, so both public hosts stay
   unreachable while the new API/worker are verified, and leaves it deleted after its automated checks. Run
   the separate **Open public traffic** workflow (`confirm=open`) only after operator verification; use
   `kubectl exec` or `port-forward` in the meantime. After any failure, check the ingress state and reopen
   only after diagnosing (`kubectl apply -f deployment/k3s/ingress.yaml` or the Open workflow).
   The `production-migration` environment requires a reviewer and a wait timer. Approve it only after restoring the
   generated dump into isolated infrastructure and rehearsing the migration/rollback there. Rejecting the gate runs
   the cleanup job, which restores the recorded replica counts and re-applies the ingress. Migration failure keeps
   writers stopped for inspection; retain the backup and restore the previous schema/image together rather than
   restarting old code against a changed schema.
6. Confirm rollout, image tag, schema, and health after deployment:

   ```bash
   kubectl -n fallout rollout status deployment/backend deployment/dramatiq-worker deployment/frontend
   kubectl -n fallout get pods
   kubectl -n fallout get deployment backend dramatiq-worker frontend \
     -o custom-columns=NAME:.metadata.name,IMAGE:.spec.template.spec.containers[0].image
   kubectl -n fallout exec deployment/backend -- uv run alembic current --check-heads
   kubectl -n fallout logs deployment/backend --tail=100
   ```

7. Confirm the API log file is present on its persistent volume:

   ```bash
   kubectl -n fallout exec deployment/backend -- test -s /var/log/fallout_shelter/backend.log
   kubectl -n fallout get pvc backend-logs-pvc
   ```

The API writes JSON logs to a 1 GiB persistent volume. Files rotate at midnight and retain 14 days of rotated logs.
Kubernetes stdout logs remain enabled for immediate cluster diagnostics. The worker uses stdout only; its checked-in
manifest has no log volume, so do not provision one.

The Gateway-specific secret patch and API verification steps are documented in
[Pydantic AI Gateway Setup](backend/PYDANTIC_AI_GATEWAY.md).

### Runner cannot reach the host

The workflow's **Configure SSH access and probe** step fails when GitHub-hosted runners cannot complete an SSH session to the
production host. Read its output before changing anything: it prints a host fingerprint, DNS resolution, raw TCP 22
reachability, and verbose `ssh` output. `TCP 22: open` with a completed key exchange means the network path is fine
and the problem is in authentication, not routing.

Read the failure by where it stops:

| Verbose output stops at | Meaning |
|---|---|
| `Connecting to ...` then `timed out` | Packets never arrive: Hetzner Cloud Firewall, or a fail2ban DROP on that source |
| `kex_exchange_identification` / `Connection closed` before keys | The host answered and refused the handshake |
| Keys exchanged, then `Connection closed by remote host` after ~120s | Authentication never completed. 120s is sshd's `LoginGraceTime`; the client's auth packets were dropped mid-connection (a ban applied to an established session does this) or auth stalled |

Confirm the runner is talking to the intended machine by comparing the host key it prints with
`ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -`. To verify which value a secret holds without printing it,
compare `printf '%s' "<candidate>" | sha256sum | cut -c1-12` against the probe's fingerprint.

The usual cause on this host is **fail2ban**: the sshd jail runs `mode = aggressive`, `maxretry = 3`, `bantime = 1h`,
and its default action drops banned packets, so a ban reads as a timeout. Aggressive mode counts "Timeout before
authentication" and banner-exchange events as failures, and cloud CI addresses are shared — a GitHub runner can
inherit a ban earned by unrelated traffic from the same address. This was confirmed by experiment: with
`fail2ban` stopped the identical probe connected immediately and the workflow passed.

Keep the sshd jail in `mode = normal` with `maxretry` of at least 5. `aggressive` is not worth it on a host that
is scanned continuously, and banning shared cloud ranges breaks CI. Confirm the diagnosis by testing the jail's ban
list against GitHub's `actions` ranges (`https://api.github.com/meta`) — runner addresses do appear there. Inspect
and clear bans with `sudo fail2ban-client status sshd` and `sudo fail2ban-client unban --all`; bans persist in
fail2ban's database across restarts, so a restart alone does not release them. Whitelisting the GitHub Actions
egress ranges is impractical at ~7000 CIDRs, so relax the jail instead. Leaving `fail2ban` stopped is not a fix —
the host sees thousands of brute-force attempts and would be unprotected.

When the pipeline is blocked, the same steps can be replayed by hand — the workflow is a scripted version of them.
Stop the writers, run the migration Job with the target image, set the images (including the backend's
`run-migrations` init container), restore the writers, then verify. Migrations deadlock against live traffic on
this database, so use `maintenance_mode=true`: an additive `ALTER TABLE` can still wait on a lock the running API
holds and abort the upgrade.

### Room layout data backfills

The unit-grid release changed how vault rooms are placed and extended. Existing vaults keep their previous
coordinates and duplicate rooms until these backfills run once against the deployed database. Both commands are
dry-run by default, print a per-vault summary, and are idempotent, so re-running them is safe.

```bash
cd backend

# 1. Re-lay vaults onto the unit grid: door at the origin, elevator shaft beside it,
#    resource rooms left of the shaft, every other room to the right.
uv run fo-cli backfill backfill-vault-layout --all-active           # preview
uv run fo-cli backfill backfill-vault-layout --all-active --apply   # persist

# 2. Merge adjacent same-name/same-tier rooms into extended rooms.
uv run fo-cli backfill merge-rooms --all-active           # preview
uv run fo-cli backfill merge-rooms --all-active --apply   # persist
```

Scope a single vault with `--vault <uuid>` instead of `--all-active`: `--all-active` skips deleted vaults, while
`--vault <uuid>` targets that vault directly and fails when it is missing or deleted. `backfill-vault-layout
--apply` refuses to commit a layout that still has overlaps, floating rooms, or a floor wider than the grid. Run
`backfill-vault-layout` before `merge-rooms` when both are needed.

To run them against a cluster, execute inside the backend pod so it uses the deployed database and image:

```bash
kubectl -n fallout exec deployment/backend -- uv run fo-cli backfill backfill-vault-layout --all-active --apply
kubectl -n fallout exec deployment/backend -- uv run fo-cli backfill merge-rooms --all-active --apply
```

## Production Email: Mailcow on Hetzner

Local development uses **Mailpit** as a dev-only SMTP sink (no real emails leave the machine). Production uses a
self-hosted [Mailcow](https://docs.mailcow.email/) mail server running on a Hetzner Cloud VPS. Mailcow bundles
Postfix (MTA), Dovecot (IMAP), Rspamd (spam filtering), SOGo (webmail), and ACME TLS in a single Docker Compose
stack. The backend's `backend/app/core/email.py` sends via generic async SMTP (`aiosmtplib`), so switching from
Mailpit to Mailcow is a config + infrastructure change, not a code rewrite.

### Prerequisites

- A Hetzner Cloud VPS (CX22 or larger recommended; Mailcow needs ~4 GB RAM).
- A domain you control (e.g. `yourdomain.tld`). The VPS will serve mail for this domain.
- Docker and Docker Compose installed on the VPS (Mailcow ships its own compose stack).
- DNS access at your registrar to add MX, A, TXT, and other records.
- The backend's SMTP env vars (see [App → Mailcow SMTP connection](#app--mailcow-smtp-connection) below).

### Architecture

```
                  +---------------------------+
   Internet       |  Hetzner Cloud VPS        |
                  |                           |
   MX lookup ---> |  mail.yourdomain.tld      |
                  |    - Postfix (25/587/465) |
   App SMTP  ---> |    - Dovecot (993, IMAP)  |
   (587/465)      |    - Rspamd (11334, int.) |
                  |    - SOGo   (webmail UI)  |
                  |    - ACME   (Let's Encrypt)|
                  +---------------------------+
```

- **Inbound mail (25):** only if you need to receive replies at `yourdomain.tld` addresses. For send-only
  transactional email (verification, password reset), port 25 inbound can stay closed.
- **Submission (587 STARTTLS, 465 implicit TLS):** the backend connects here to send.
- **IMAP (993):** keep private unless you need to read mail from a client. The app does not read mail.

### DNS Setup

Point your domain at the VPS. All records are at your registrar (or wherever you host DNS for `yourdomain.tld`).

| Type  | Name                | Value / Target                              | TTL   | Purpose |
|-------|---------------------|---------------------------------------------|-------|---------|
| A     | `mail.yourdomain.tld` | `<VPS-IPv4>`                              | 300   | Mailcow host |
| MX    | `yourdomain.tld`    | `mail.yourdomain.tld` (priority 10)         | 3600  | Inbound mail routing |
| TXT   | `yourdomain.tld`    | `v=spf1 a:mail.yourdomain.tld ~all`         | 3600  | SPF (authorize VPS to send) |
| TXT   | `_dmarc.yourdomain.tld` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@yourdomain.tld; fo=1` | 3600 | DMARC policy |
| TXT   | `default._domainkey.yourdomain.tld` | *(DKIM value from Mailcow UI; see below)* | 3600 | DKIM signature verification |

**PTR / reverse DNS (critical for deliverability):** set the PTR record of the VPS IP to `mail.yourdomain.tld`.
In the Hetzner Cloud Console: **Server → Networking → IPv4 → Edit Reverse DNS** and enter `mail.yourdomain.tld`.
Without a matching PTR, major providers (Gmail, Outlook) will reject or spam-folder your mail.

**TLS:** Mailcow's ACME component obtains and renews Let's Encrypt certificates for `mail.yourdomain.tld`
automatically. No manual cert setup is needed.

### Provisioning Mailcow

1. **SSH into the VPS** and clone the Mailcow installer:

   ```bash
   ssh root@mail.yourdomain.tld
   apt update && apt install -y git curl
   git clone https://github.com/mailcow/mailcow-dockerized /opt/mailcow
   cd /opt/mailcow
   ```

2. **Generate the initial config:**

   ```bash
   ./generate_config.sh
   ```

   When prompted, set the hostname to `mail.yourdomain.tld` and choose a timezone.

3. **Start the stack:**

   ```bash
   docker compose pull
   docker compose up -d
   ```

   Mailcow takes a few minutes to initialize all containers on first run.

4. **Log in to the Mailcow UI** at `https://mail.yourdomain.tld` with the default admin credentials
   (`admin` / `moohoo`). **Change the admin password immediately.**

5. **Add the mail domain:** in the Mailcow UI, go to **Configuration → Mail Setup → Add Domain** and
   enter `yourdomain.tld`. Accept the defaults (DKIM selector `default`, key size 2048).

6. **Create a mailbox for the app:** in the Mailcow UI, go to **Configuration → Mail Setup → Mailboxes**
   and create a mailbox such as `no-reply@yourdomain.tld` with a strong password. This is the address the
   backend will authenticate as and send from.

7. **Publish the DKIM record:** in the Mailcow UI, go to **Configuration → Mail Setup → DNS**, find the
   DKIM entry for `yourdomain.tld`, and copy the TXT record value. Add it to your DNS as described in the
   [DNS Setup](#dns-setup) table above.

8. **Verify DNS propagation** before testing the app:

   ```bash
   dig MX yourdomain.tld +short
   dig A mail.yourdomain.tld +short
   dig TXT yourdomain.tld +short
   dig TXT default._domainkey.yourdomain.tld +short
   dig -x <VPS-IPv4> +short   # should return mail.yourdomain.tld
   ```

### App → Mailcow SMTP Connection

The backend reads SMTP settings from `backend/app/core/config.py`. Update the production environment
(the `backend-env` Kubernetes Secret, or the production `.env`) with:

```bash
SMTP_HOST=mail.yourdomain.tld
SMTP_PORT=587
SMTP_USER=no-reply@yourdomain.tld
SMTP_PASSWORD=<app-smtp-password>
SMTP_TLS=false
SMTP_SSL=true
EMAIL_FROM_ADDRESS=no-reply@yourdomain.tld
EMAIL_FROM_NAME=Fallout Project
FRONTEND_URL=https://fallout.evillab.tech
```

**TLS flag semantics (unintuitive, read carefully):**

The backend's `email.py` maps the env flags to `aiosmtplib` options in a way that is inverted from the
conventional naming:

| Env flag | aiosmtplib option | Meaning | Port |
|----------|-------------------|---------|------|
| `SMTP_TLS=true` | `use_tls=True` | Implicit TLS (connection starts encrypted) | **465** |
| `SMTP_SSL=true` | `start_tls=True` | STARTTLS (upgrade plaintext to encrypted) | **587** |

The names are backwards: `SMTP_TLS` means implicit TLS (port 465), `SMTP_SSL` means STARTTLS (port 587).
Pick the flag that matches the port you choose. The recommended setup is **port 587 with STARTTLS**, which
means `SMTP_SSL=true` and `SMTP_TLS=false` (as shown in the example above). If you prefer port 465 with
implicit TLS, set `SMTP_TLS=true` and `SMTP_SSL=false` instead. If both are `true`, `SMTP_TLS`
(implicit TLS) takes precedence; if both are `false`, no STARTTLS upgrade is requested and the
connection may remain plaintext. Prefer setting exactly one.

**`EMAIL_FROM_ADDRESS`** must be a real, existing mailbox on the Mailcow domain. Postfix will reject
messages whose envelope sender does not match an authenticated local mailbox.

**`FRONTEND_URL`** is used to build the verification and password-reset links in email bodies
(`verify_email.html`, `reset_password.html`, `password_changed.html`). In production this must be the real
public frontend origin (e.g. `https://fallout.evillab.tech`), not `http://localhost:5173`.

### Firewall and Security

Open only the ports the app and the internet need:

| Port | Protocol | Direction | Purpose |
|------|----------|-----------|---------|
| 587  | TCP      | Inbound from the app only | Submission (STARTTLS) |
| 465  | TCP      | Inbound from the app only | Submission (implicit TLS), if used |
| 25   | TCP      | Inbound (optional) | Receiving inbound mail; close if send-only |
| 443  | TCP      | Inbound | Mailcow UI + ACME |
| 80   | TCP      | Inbound | ACME HTTP-01 challenge (or use DNS-01 via `ACME_DNS_CHALLENGE=y` and omit this port) |
| 993  | TCP      | Inbound (optional) | IMAP; close unless you need a mail client |

In the Hetzner Cloud Firewall, restrict 587/465 to the app's IP range (the K3s node IPs) rather than
`0.0.0.0/0`. Keep the Mailcow admin UI behind its own strong password and, if possible, restrict access
to known admin IPs.

Do not expose Dovecot IMAP (993) publicly unless you have a specific need to read mail from a client.
The app sends only; it never reads incoming mail.

### Deliverability Checklist

Before going live, verify every item:

- [ ] **SPF** TXT record published and includes `mail.yourdomain.tld`.
- [ ] **DKIM** TXT record published (value copied from the Mailcow UI).
- [ ] **DMARC** TXT record published (at minimum `p=none` to start, then `p=quarantine` or `p=reject`).
- [ ] **PTR / rDNS** set on the VPS IP in the Hetzner Cloud Console, matching `mail.yourdomain.tld`.
- [ ] **TLS** certificate issued by Mailcow's ACME component (check the Mailcow UI).
- [ ] **Test send** from the app: trigger a verification email and confirm it lands in the inbox, not spam.
- [ ] **Health check:** hit the backend's detailed health endpoint and confirm `smtp` reports `healthy`:

  ```bash
  curl -H "Authorization: Bearer $SUPERUSER_TOKEN" "https://<your-api-host>/healthcheck?detailed=true" | jq .services.smtp
  ```

  Replace `<your-api-host>` with your deployed backend API hostname (e.g. the value of `PRODUCTION_API_URL`).

  The `check_smtp` method in `backend/app/core/health_check.py` connects, authenticates, and quits.

- [ ] **Warm-up:** new IPs and domains start with low sending reputation. Keep volume low for the first
  few days (a handful of verification emails per hour is fine). Hetzner does not block outbound 25 on
  request, but some receiving servers will throttle unknown senders initially.

### Troubleshooting

**Emails land in spam or are rejected.**
Check SPF, DKIM, DMARC, and PTR. All four must be correct. Use `dig` to verify each record, and test with
a service like [mail-tester.com](https://www.mail-tester.com/) to get a spam-score report.

**Connection refused on 587 or 465.**
Confirm the Hetzner Cloud Firewall allows inbound TCP on the port from the app's IP. Confirm Mailcow's
Postfix container is running (`docker compose ps` inside `/opt/mailcow`). Confirm `SMTP_HOST` resolves to
the VPS IP.

**Authentication failed.**
Verify `SMTP_USER` is the full mailbox address (`no-reply@yourdomain.tld`, not just `no-reply`). Verify
`SMTP_PASSWORD` matches the mailbox password set in the Mailcow UI. Check the Mailcow UI logs under
**Monitoring → Logs** for Postfix authentication errors.

**TLS mismatch / handshake failure.**
The `SMTP_TLS` and `SMTP_SSL` flags are inverted from conventional naming. For port 587 (STARTTLS), set
`SMTP_SSL=true` and `SMTP_TLS=false`. For port 465 (implicit TLS), set `SMTP_TLS=true` and
`SMTP_SSL=false`. If both are `true`, `SMTP_TLS` (implicit TLS) wins; if both are `false`, no
STARTTLS upgrade is requested and the connection may be plaintext. Prefer exactly one.

**Health check reports SMTP unhealthy.**
Run the detailed health check as a superuser and inspect `smtp`. Backend logs include the host, port,
and the underlying exception. Common causes: wrong port for the TLS mode, firewall blocking the port, or
the Mailcow stack not fully started yet.

## Environment Configuration

### Required Variables

**Security (CRITICAL):**
```bash
SECRET_KEY=             # Generate: openssl rand -hex 32
FIRST_SUPERUSER_PASSWORD=  # Admin password
POSTGRES_PASSWORD=      # Database password
```

**Database:**
```bash
POSTGRES_SERVER=db      # Service name on the Compose network
POSTGRES_USER=postgres
POSTGRES_DB=fallout_db
```

**URLs (for Hetzner/production):**
```bash
FRONTEND_URL=https://fallout.evillab.tech
PRODUCTION_API_URL=https://fallout-api.evillab.tech
```

**AI Provider:**
```bash
PYDANTIC_AI_GATEWAY_API_KEY=... # Recommended: routes chat and Pydantic AI agents through Gateway
PYDANTIC_AI_GATEWAY_ROUTE=...   # Optional custom Gateway provider or routing-group identifier
PYDANTIC_AI_GATEWAY_BASE_URL=... # Regional Gateway proxy, e.g. https://gateway-eu.pydantic.dev/proxy
AI_PROVIDER=openai               # Ollama and LM Studio are local development only
AI_MODEL=gpt-4o
OPENAI_API_KEY=sk-...            # Still required for OpenAI image generation, TTS, and Whisper
```

The Gateway key is used for chat/text model traffic only. Direct OpenAI access remains intentionally configured for
the native image and audio APIs; do not remove `OPENAI_API_KEY` if those features are enabled.

For the complete provider, local verification, Logfire, and Hetzner procedure, see
[Pydantic AI Gateway Setup](backend/PYDANTIC_AI_GATEWAY.md).

**Activation:**

- **Local:** add `PYDANTIC_AI_GATEWAY_API_KEY` to `backend/.env`, then restart the backend.
- **Hetzner:** the Kubernetes backend reads the `backend-env` Secret in the `fallout` namespace. Add the Gateway key
  without replacing existing secret values, then restart the backend and worker deployments:

  ```bash
  kubectl -n fallout patch secret backend-env --type merge \
    -p '{"stringData":{"PYDANTIC_AI_GATEWAY_API_KEY":"<gateway-key>","PYDANTIC_AI_GATEWAY_ROUTE":"<route>","PYDANTIC_AI_GATEWAY_BASE_URL":"<regional-proxy-url>"}}'
  kubectl -n fallout rollout restart deployment/backend deployment/dramatiq-worker
  ```

  Configure the selected upstream provider/model in Pydantic AI Gateway before enabling the key. The backend will log
  `AI initialized via Gateway (<provider>/<model>)` after a successful rollout.

### Bug reports and exception triage

Apply Alembic revision `d4e5f6a7b8c9` before rolling out the API and worker. Players can submit a
description and up to 16 KiB of JSON context to `POST /api/v1/bug-reports` with or without a bearer
token. The production guard limits this endpoint to ten requests per IP per minute. Treat report
content as private, untrusted input. Inspect reports in SQLAdmin under **AI & diagnostics → Bug Reports**.

Authenticated players can attach one PNG, JPEG or WebP image to `POST /api/v1/bug-reports/with-screenshot`.
The source must be at most 12 megapixels. Both the upload and the re-encoded JPEG must fit in 3 MiB.
Keep the RustFS `bug-reports` bucket private and free of bucket policies. SQLAdmin shows the object key
in the report context. If storage cleanup fails or the process dies during an upload, check for an
unreferenced object before removing it. Reconcile the key against committed reports first.

- Set `BUG_REPORT_CAPTURE=true` on the API to record unhandled HTTP errors. The stored stack contains
  frame locations without exception messages, local variables or request bodies. During failure
  bursts, each API process admits one automatic capture at a time with a one-second timeout.
  Overlapping failures can therefore be missing from the occurrence count.
- Set `BUG_TRIAGE_ENABLED=true` on both the API and worker to classify new fingerprints through the
  configured Pydantic AI Gateway. The model receives the description and stack locations. Player text
  can contain personal information. The context object and account ID stay out of the prompt.
- `BUG_TRIAGE_DAILY_CAP` defaults to 50 attempts per UTC day across workers. Both switches default to
  off. When the gateway is unavailable, dispatch fails or the cap is exhausted, reports stay `new`.
  Repeats increment the occurrence count and do not schedule another attempt. Redis holds the daily
  counter. Before rebuilding Redis from empty, disable triage on the worker until the next UTC day
  to avoid spending the same allowance twice.

### Environment Files

| File | Purpose |
|------|---------|
| `.env.example` | Development template |
| `.env` | Your local config (never commit!) |

### Containers vs Native Services

When using Compose (Podman or Docker), use **service names**:
```bash
POSTGRES_SERVER=db
REDIS_HOST=redis
```

When running natively:
```bash
POSTGRES_SERVER=localhost
REDIS_HOST=localhost
```

## CI/CD Automation

### Semantic Release

Every push to `master` triggers:
1. Commit analysis for version bump
2. CHANGELOG.md update
3. Git tag creation
4. GitHub release publication

There is **no root `package.json`**: `.github/workflows/release.yml` runs a pinned
`npx --package semantic-release@...` invocation (installing the non-bundled
`@semantic-release/changelog`/`@semantic-release/exec`/`@semantic-release/git` plugins the same way),
so no `npm ci` or root lockfile is needed. Backend/frontend versions are synchronized by
`.releaserc.json` (`@semantic-release/exec` runs `uv --directory backend version`; `@semantic-release/npm`
updates `frontend/package.json` with `npmPublish: false`).

Do **not** create or push version tags manually. The release workflow creates and pushes the synchronized
baseline tag before semantic-release. Semantic-release updates the version and changelog, and the
separate `build-images` job builds both images only when the release job detects a new tag. If a tag is
created accidentally, delete it, land a real commit on `master` through the normal PR flow, and wait for
the entire release workflow, including `build-images`, to finish before deploying. Deploy only from a
tag whose backend and frontend images exist; the workflow checks this.

### Optional automatic production deployment

The repository Actions variable `AUTO_DEPLOY_PRODUCTION` defaults to off. Set it to
`true` to enable deployment for new semantic releases from pushes to master. Remove
it or set it to `false` before maintenance or rollback. Check for in-flight runs
before intervening. Changing the variable does not stop an active rollout.

Both test suites run on every master push. The release waits for their success,
Repository Checks for that push SHA and both versioned images. Desktop and Android
packaging run independently. Missing results time out after 30 minutes. Failed or
cancelled checks block deployment. Manually dispatched releases remain manual.

Inside the production lock the workflow verifies the release parent, current master,
and a single older release across three ready workloads. Hotfixes, mixed versions,
and changes under `backend/app/alembic`, `backend/alembic.ini` or `deployment/` since
the running tag require manual review. Use **Deploy to Hetzner k3s** for these
cases, including any migration or maintenance cutover. Automatic runs skip the
migration job and use the existing rollout, health checks and smoke tests. If a
check fails after rollout, inspect the logs and use the manual rollback procedure.

### Branch protection and release writes

`master` protection applies to administrators; force pushes and branch deletion are disabled.
Developer pushes to `master` are also rejected by the local `scripts/pre-push` hook (install it using
the README instructions). The local hook is not installed by the release workflow.

A server-side pull-request requirement is **not enabled**: the existing semantic-release workflow
uses `GITHUB_TOKEN` and `@semantic-release/git` to write the synchronized version/changelog commit
directly to `master`. This personal repository cannot configure the attempted GitHub Actions app
bypass for that requirement. Admin enforcement alone does not reject ordinary direct pushes.

Before enabling a server-side PR requirement, change the release write path to use reviewed PRs,
or establish supported release-only authentication/bypass. Do not exempt the maintainer's normal
token or disable protection around a release; that would reopen direct pushes for ordinary work.
Preserve published release commits, tags and artifacts when correcting an accidental push.

### Docker Image Builds

Images built on push to `master` (when files change), org from the `DOCKER_USERNAME` secret:
- `$DOCKER_USERNAME/fo-shelter-be:latest`, `v1.x.x`
- `$DOCKER_USERNAME/fo-shelter-fe:latest`, `v1.x.x`

Release builds keep a full BuildKit cache under
`$DOCKER_USERNAME/fo-shelter-be:buildcache` and
`$DOCKER_USERNAME/fo-shelter-fe:buildcache` (`mode=max`), so intermediate dependency
layers survive between releases. The backend uses a uv cache mount; the frontend uses a
pnpm store cache. Podman 5/Buildah and Docker BuildKit both support these cache mounts.

### Hotfix Deploys

The `Hotfix deploy` workflow is one dispatch from a green fix to production: it builds the
changed image, retags the untouched one from the current release, then hands both to
`deploy-hetzner.yml` under the same concurrency group and environment gates as a release.

```bash
gh workflow run hotfix.yml --ref master \
  -f ref=master -f component=backend \
  -f run_migrations=true -f maintenance_mode=false
```

- `ref` is any branch, tag or commit; `component` is `backend`, `frontend` or `both`.
- Images are published as `v<version>-hotfix.<run_number>`, with `<version>` taken from
  `backend/pyproject.toml` and `frontend/package.json`. The deploy workflow accepts that
  suffix; plain releases keep their strict `vX.Y.Z` tags.
- The untouched image is retagged from `v<version>` with `buildx imagetools create`, so a
  backend-only hotfix costs one cached build, not two.
- Hotfix builds serialize on their own `hotfix-build` group, while production concurrency
  (`fallout-production-deployment`) belongs to the deploy workflow alone — a reusable workflow that
  shares its caller's group deadlocks until it times out.
- Migrations still run in their own Job and `maintenance_mode` still triggers the verified
  backup. A failed migration aborts the rollout exactly as in a release.
- Roll back by dispatching `deploy-hetzner.yml` with the previous release tag — **only while the schema is
  compatible**. The deploy runs `alembic upgrade head` and never downgrades, so if the hotfix carried a
  migration, redeploying the old image strands it against a newer schema: restore the previous schema and
  image together (see the migration-gate recovery steps above) instead of a tag-only rollback. `latest` is
  never deployable, and the next `fix:` commit takes the normal release path to fold the hotfix into a
  versioned tag.

### Commit Conventions

| Type | Version Bump | Example |
|------|--------------|---------|
| `feat:` | Minor (1.X.0) | `feat: add dweller mood system` |
| `fix:` | Patch (1.0.X) | `fix: correct resource calculation` |
| `feat!:` | Major (X.0.0) | `feat!: redesign API endpoints` |
| `docs:` | None | `docs: update deployment guide` |

### GitHub Actions Setup

**Required Secrets:**
```
DOCKER_USERNAME  - Docker Hub username
DOCKER_PASSWORD  - Docker Hub access token
```

**Required Variables:**
```
PRODUCTION_API_URL  - Frontend build API URL (e.g., https://fallout-api.evillab.tech)
```

**Setup:** GitHub > Repository > Settings > Secrets and variables > Actions

## Database Migrations

### Automatic (Recommended)
Migrations run on container startup:
```yaml
command: sh -c "uv run alembic upgrade head && uv run uvicorn main:app ..."
```

### Manual
```bash
# Run migrations (use `docker compose` instead for Docker)
podman compose exec fastapi uv run alembic upgrade head

# Rollback one migration
podman compose exec fastapi uv run alembic downgrade -1

# Create new migration
podman compose exec fastapi uv run alembic revision --autogenerate -m "description"
```

### Concurrent index DDL

Index-only migrations can avoid a maintenance window. Run concurrent DDL outside the migration
transaction on PostgreSQL, and use ordinary DDL on SQLite and other dialects:

```python
if op.get_bind().dialect.name == "postgresql":
    with op.get_context().autocommit_block():
        op.drop_index("ix_example", table_name="example", postgresql_concurrently=True)
        # op.create_index(..., postgresql_concurrently=True) works the same way.
else:
    op.drop_index("ix_example", table_name="example")
    # op.create_index("ix_example", "example") works the same way.
```

This does **not** make a table rewrite or another lock-taking migration safe. Those still require
`maintenance_mode=true`; concurrent index-only DDL does not.

### Content seeding
Game content (quests, objectives, places) loads from JSON at **backend startup**, so a deploy's rollout
picks up new rows automatically. Seeding is **insert-only** — an existing row is never updated — so
**editing an existing seed's content requires a data migration** (or a manual `UPDATE`); re-running the
seeder will not change rows that already exist.

## Health Checks

**Basic:**
```bash
curl https://your-api-domain.com/healthcheck
# {"status":"ok"}
```

**Detailed:**
```bash
curl -H "Authorization: Bearer $SUPERUSER_TOKEN" "https://your-api-domain.com/healthcheck?detailed=true"
# {"status":"ok","services":{"postgresql":{"status":"healthy"},"redis":{"status":"healthy"},...}}
```

Detailed checks require a superuser access token. Hosts and error text stay in the backend log.

**Readiness (Kubernetes):**
```bash
curl -fsS https://your-api-domain.com/readiness
# {"status":"ready","services":{"postgresql":{"status":"healthy"},"redis":{"status":"healthy"}}}
```

Readiness checks only PostgreSQL and Redis and returns HTTP 503 when either is unavailable. Optional
integrations (RustFS, local AI, SMTP) and the worker broker are excluded so they cannot remove an
otherwise healthy API pod from service. Liveness stays on `/healthcheck`. See
[`deployment/k3s/README.md`](../deployment/k3s/README.md) for probe wiring, the checked-in worker
manifest and the deploy order.

## Backup & Restore

Persistent volumes, Redis and the k3s datastore are not application backups. The production
database backup described below is the only application-data backup the deploy workflow creates,
and it is created only when `maintenance_mode=true`. See
[`deployment/k3s/README.md`](../deployment/k3s/README.md#backup-and-restore-boundaries) for the
full boundary list and [#885 closure evidence](../deployment/k3s/README.md#issue-885-closure-evidence)
for the remaining live checks.

### Local Compose database backup

```bash
# Backup (use `docker compose` instead for Docker)
podman compose exec db pg_dump -U postgres fallout_db > backup_$(date +%Y%m%d).sql

# Restore
cat backup.sql | podman compose exec -T db psql -U postgres -d fallout_db
```

### Production maintenance backup

With `maintenance_mode=true`, `.github/workflows/deploy-hetzner.yml` stops the API and worker,
creates a custom-format dump inside the PostgreSQL pod, verifies it with `pg_restore --list`, and
writes it on the server host as:

```text
~/fallout-backups/pre-<image_tag>-<run_id>.dump
```

The workflow does not copy that file off-host, rotate it, or restore it. A `.dump` that only
passed `pg_restore --list` is readable, not proven restorable. Copy the generated dump to an
isolated workstation, run the drill below, and only then approve the `production-migration`
environment.

### Isolated restore drill

`scripts/restore-drill.sh` restores a custom-format (`pg_dump -Fc`) backup into a dedicated
scratch PostgreSQL container, verifies the schema, and optionally proves the application becomes
ready against the restored database. It has no target-connection option: the only writable
database it can reach is the scratch container it creates.

Requirements: `podman` or `docker`, `curl`, `python3`, and the dump file. For `--app-command`,
also run `uv sync --dev` in `backend/` first; the host application connects through the explicit
`ASYNC_DATABASE_URI` the script exports.

1. Record the expected schema revision read-only from the source database:

   ```bash
   kubectl -n fallout exec deployment/backend -- uv run alembic current
   # or, directly from PostgreSQL:
   kubectl -n fallout exec deployment/postgres -- \
     sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT version_num FROM alembic_version"'
   ```

2. Run the drill with the release image (recommended, closest to production):

   ```bash
   scripts/restore-drill.sh \
     --dump ~/fallout-backups/pre-vX.Y.Z-<run_id>.dump \
     --expected-revision <revision> \
     --app-image elerevil/fo-shelter-be:vX.Y.Z
   ```

   Or run the working tree's API process against the scratch database:

   ```bash
   scripts/restore-drill.sh \
     --dump ~/fallout-backups/pre-vX.Y.Z-<run_id>.dump \
     --expected-revision <revision> \
     --app-command 'cd backend && uv run uvicorn main:app --host 127.0.0.1 --port "$DRILL_APP_PORT"'
   ```

3. A passing drill ends with:

   ```text
   [restore-drill] schema: tables=<n> revision=<revision> vaults=<n> users=<n> dwellers=<n>
   readiness: HTTP 200 status=ready postgres=healthy redis=healthy
   [restore-drill] RESULT: PASS — restore, schema and application readiness verified in isolation
   ```

   The script also rejects an unreadable archive, a missing required table, an `alembic_version`
   without exactly one row, and a revision mismatch. Scratch containers and the network are
   removed on exit; pass `--keep` only to inspect a failure.

Record the dump name, size/hash, expected revision, schema counts, readiness line, host and date.
Do not mark the drill passed unless it actually ran. This drill does not test the k3s datastore,
object-storage assets, or an external managed PostgreSQL instance.

#### Drill evidence (2026-11-01, production data)
A read-only production `pg_dump -Fc` stream was restored locally with the same script:
```text
dump:      /tmp/fallout-prod-20261101.dump, 3,268,036 bytes
sha256:    b7948568ed74a0ab674322e464e8790fe41adff883782e2b4b57653e0bd5e417
revision:  d1f3a5c7e9b2
result:    archive entries=435; restore ok; tables=46; vaults=80; users=38; dwellers=2447
readiness: HTTP 200 status=ready postgres=healthy redis=healthy
RESULT:    PASS
```
This proves the production schema and a real production dump restore. Production cluster state,
Redis and RustFS/S3 assets remain outside this drill.
#### Drill evidence (2026-11-01, local isolation)

A local drill ran on branch `chore/k3s-recovery-885` (based on `origin/master` at `4892faae`)
with a custom-format dump produced by running the current Alembic migrations against a scratch
PostgreSQL 18.6 container (Podman 5.8.9, `postgres:18-alpine`):

```text
command:   ./scripts/restore-drill.sh --dump /tmp/drill-source.dump \
             --expected-revision d1f3a5c7e9b2 \
             --app-command 'cd backend && exec uv run uvicorn main:app --host 127.0.0.1 --port "$DRILL_APP_PORT"'
dump:      drill-source.dump, 172,277 bytes
sha256:    f68f025b617813c32aee7bd992bdd2654e337b71832ad7fd1953cd48dfca6a91
revision:  d1f3a5c7e9b2
result:    archive entries=433; restore ok; tables=46; vaults=1; users=1; dwellers=0
readiness: HTTP 200 status=ready postgres=healthy redis=healthy
RESULT:    PASS
```

This proves the script, the custom-format restore path, schema assertions and API readiness
against a current-schema dump. The dump is **not** production data; a drill with the latest
production dump and production release image remains for the maintainer.

## Troubleshooting

### Services Won't Start
```bash
podman compose logs
podman compose config
```

### Database Connection Errors
```bash
podman compose ps db
podman compose exec db psql -U postgres -d fallout_db -c "SELECT 1"
```

### Frontend Connection Errors
- Check `VITE_API_BASE_URL` was set during build
- Verify reverse proxy configuration
- Check browser console for CORS errors

### Background Tasks Not Running
```bash
podman compose ps redis
podman compose logs dramatiq_worker
```

## Security Checklist

- [ ] Strong, unique passwords
- [ ] `SECRET_KEY` rotated from default
- [ ] HTTPS enabled (via reverse proxy)
- [ ] Firewall configured
- [ ] `.env` files never committed
- [ ] Regular database backups
- [ ] Rate limiting enabled

## Performance Notes

### Production images

The backend uses a multi-stage build from the repository root. The root `.dockerignore` excludes
tests, local environments, caches, and environment files; there is no separate backend ignore file.
Only runtime dependency groups are installed with `uv sync --frozen --no-default-groups`.
The project and its `fo-cli` entry point are installed during the build.

The runtime image sets `UV_NO_SYNC=1`, `UV_NO_DEFAULT_GROUPS=1`, and `UV_NO_CACHE=1`.
Existing `uv run` commands for the API, workers, and migrations use the baked environment without
installing packages or writing a home-directory cache. Rebuild the image after dependency changes.
Local source mounts still work; testing tools remain in the host development environment.

The frontend runtime contains compiled `dist` assets and its static server. Build tools stay in the
build stage. Both Dockerfiles copy dependency manifests before source to retain dependency caching.

`frontend/nginx.conf` keeps HTML revalidated, caches assets for seven days, and caches content-addressed
room-grid and content-addressed wasteland scene WebP images for one year with `immutable`; it also
serves the SPA fallback and gzip-compresses text assets.
Regenerate scenes with `uv run --project backend python scripts/import_wasteland_scenes.py /path/to/backgrounds`
and commit `frontend/public/assets/wasteland-scenes/` together with
`frontend/src/modules/exploration/models/wasteland-scenes.json`. The backend's public `/static` mount uses a
seven-day lifetime with ETag/Last-Modified revalidation; catalog files can be replaced in place.

### Deployment measurements

A single-node Hetzner k3s deployment of `v2.283.1` on 2026-11-01 (nginx frontend, retained image
cleanup) completed in **2m35s** from job start to finish. The migration job took 36s, all three
workload rollouts took 21s, and image cleanup took 27s. The API and frontend both returned HTTP 200
after rollout; the frontend reported `Content-Type: text/html; charset=utf-8`,
`Cache-Control: no-cache`, and `X-Content-Type-Options: nosniff`.

| Measurement | Before (`v2.282.15`) | After (`v2.283.1`) |
|---|---:|---:|
| Frontend image, Docker Hub compressed | 96.1 MiB | **53.6 MiB** |
| Backend image, Docker Hub compressed | 159 MiB | 159 MiB |
| Node memory used | 6.8 GiB / 85% | **5.9–6.3 GiB / 76–80%** |
| dramatiq worker RSS | 1517 MiB | 1049–1187 MiB |
| frontend pod RSS | 39 MiB | 4 MiB |
| PostgreSQL sessions | 82 total / 74 DB | **66–75 total / 58–67 DB** |

These are point-in-time snapshots immediately after rollout, not a controlled benchmark; worker and
database memory can vary with warm caches and tick load. The first post-deploy worker log sample
(132 ticks) had p50 1.15s, p90 2.98s, p95 3.30s, and p99 4.28s; a second sample three minutes later
(220 ticks) had p50 1.12s and p95 3.03s. Public endpoint measurements from the operator network were
0.23s TTFB for the API healthcheck and 0.30s TTFB for the frontend. The database schema
remained `d1f3a5c7e9b2`; image cleanup removed `v2.282.14` and `v2.282.15` and kept `v2.283.1`.

Rebuild compact grid images after changing room artwork with
`uv run --project backend python scripts/optimize_room_grid_images.py` from the repo root. Commit the
generated `frontend/public/assets/room-grid/` files and `roomGridImages.json` together; full-size sources
remain available to detail views and as fallbacks.

CI builds the backend image and runs `scripts/check_backend_image.py` before publishing. The check
runs as the image user, offline and with a read-only root filesystem, and verifies that tests and
development packages are absent, runtime assets exist, ffmpeg runs (Vault Radio Hour audio
post-processing), API/worker modules import, and API, migration, worker, scheduler, and CLI entry
points work. Run the same check locally:

```bash
podman build -t fallout-backend-check -f backend/Dockerfile .
podman run --rm -i --network=none --read-only \
  --tmpfs /tmp --tmpfs /var/log/fallout_shelter:mode=1777 \
  --entrypoint uv fallout-backend-check run --offline python - < scripts/check_backend_image.py
```

Use `docker build` / `docker run` instead when Docker is the engine.

The database-backed application tests continue to run in backend CI; the image check does not apply
migrations or contact infrastructure.

## Related Documentation

- [Security Guide](SECURITY_GUIDE.md) - Security best practices

---

**Last Updated:** 2026-08-24

## Social sign-in (Google / GitHub)

Each provider is enabled only when its client ID **and** secret are present; a
missing pair disables that provider without blocking startup.

1. Register the clients:
   - Google: Google Auth Platform → Clients → Web application, redirect
     `https://fallout-api.evillab.tech/api/v1/auth/oauth/google/callback`.
   - GitHub: OAuth App, callback
     `https://fallout-api.evillab.tech/api/v1/auth/oauth/github/callback`.
2. Add repository secrets: `OAUTH_GOOGLE_CLIENT_ID`, `OAUTH_GOOGLE_CLIENT_SECRET`,
   `OAUTH_GITHUB_CLIENT_ID`, `OAUTH_GITHUB_CLIENT_SECRET`, and optionally
   `OAUTH_REDIRECT_BASE` (GitHub Actions forbids the `GITHUB_` prefix). (defaults to `https://fallout-api.evillab.tech`).
3. The deploy workflow writes them into the `backend-env` Secret alongside the
   existing settings; `kubectl -n fallout set env` picks them up. To patch
   manually:

   ```bash
   kubectl -n fallout create secret generic backend-env \
     --from-literal=GOOGLE_CLIENT_ID=... \
     --from-literal=GOOGLE_CLIENT_SECRET=... \
     --from-literal=GITHUB_CLIENT_ID=... \
     --from-literal=GITHUB_CLIENT_SECRET=... \
     --from-literal=OAUTH_REDIRECT_BASE=https://fallout-api.evillab.tech \
     --dry-run=client -o yaml | kubectl apply -f -
   kubectl -n fallout rollout restart deployment/backend deployment/dramatiq-worker
   ```

4. `GET /api/v1/auth/oauth/providers` reports which pairs are live.


## JWT purpose validation rollout

Access and refresh JWTs require distinct `type` claims (`access` and `refresh`).
Every JWT consumer requires `exp`, `sub`, and its exact purpose, using the configured
signing key and algorithm. HTTP/SSE and WebSocket authentication accept access tokens
only; refresh still requires the current token stored in Redis.

Deploying this change rejects previously issued, untyped access and refresh tokens.
Existing players must sign in once again. The frontend clears rejected credentials
and returns to login; no compatibility fallback should accept untyped tokens.
Keep the signing key unchanged: existing typed email-verification and password-reset
links remain valid subject to their expiry and stored-token/one-use checks. No schema
migration, Redis flush, or key rotation is required. During a rolling deployment,
older API replicas still accept untyped credentials until they have been replaced.

This follows [RFC 8725 §3.12](https://www.rfc-editor.org/rfc/rfc8725.html#section-3.12),
which requires mutually exclusive validation rules for different JWT uses.

## Postgres observability and query profiling

The production Postgres manifest enables `pg_stat_statements`, `auto_explain`, and
`track_io_timing`. These settings require a Postgres restart and a one-time extension
creation. Run this in a maintenance window:

1. Back up the database and record replica counts, then scale API and workers down:

   ```bash
   kubectl -n fallout scale deployment/backend deployment/dramatiq-worker --replicas=0
   ```

2. Patch only the Postgres args; do not `kubectl apply` the full manifest over the live
   deployment, whose environment wiring may differ:

   ```bash
   kubectl -n fallout patch deployment postgres --type=strategic -p '{"spec":{"template":{"spec":{"containers":[{"name":"postgres","args":["-c","shared_preload_libraries=pg_stat_statements,auto_explain","-c","track_io_timing=on","-c","auto_explain.log_min_duration=200ms","-c","auto_explain.log_analyze=off","-c","pg_stat_statements.max=5000","-c","pg_stat_statements.track=all"]}]}}}}'
   kubectl -n fallout rollout status deployment/postgres --timeout=300s
   ```

3. Create the extension and reset the baseline:

   ```bash
   kubectl -n fallout exec deploy/postgres -- psql -U postgres -d fallout_db -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements;'
   kubectl -n fallout exec deploy/postgres -- psql -U postgres -d fallout_db -c 'SELECT pg_stat_statements_reset();'
   ```

4. Restore the API/worker replica counts. Verify `SHOW shared_preload_libraries`,
   `SHOW track_io_timing`, and the `pg_stat_statements` view. Slow plans are emitted
   to the Postgres pod logs through `auto_explain`.

5. After collecting a representative window, review the top statements and slow plans
   before changing query shape or indexes.

`deployment/k3s/postgres-deployment.yaml` is the source-of-truth manifest; it is pinned
to the live `postgres:18-alpine` image and `/var/lib/postgresql` data mount to avoid a
data-path change on future applies.

### Postgres tuning and maintenance notes

- Treat `idx_scan = 0` as a candidate, not proof. Check `pg_stat_database.stats_reset`
  and a representative workload window before dropping an index, then use
  `DROP INDEX CONCURRENTLY`; a normal `DROP INDEX` takes `ACCESS EXCLUSIVE`.
  [Unused-index checklist](https://postgres.ai/docs/postgres-howtos/performance-optimization/indexing/how-to-find-unused-indexes),
  [DROP INDEX](https://www.postgresql.org/docs/current/sql-dropindex.html)
- The dweller autovacuum settings apply to the existing table; plain `VACUUM` reclaims
  dead-tuple space for reuse. `fillfactor` only affects pages written after the
  migration. Use `pg_repack` (preferred, online) or `VACUUM FULL` (maintenance window)
  only for physical compaction or to apply the new `fillfactor` to existing pages.
  [pg_repack](https://reorg.github.io/pg_repack/), [routine vacuuming](https://www.postgresql.org/docs/current/routine-vacuuming.html)
- Keep `auto_explain.log_analyze=off` and a non-zero `auto_explain.log_min_duration` in
  production; `auto_explain.log_analyze=on` and per-node timing
  (`auto_explain.log_timing`) can add measurable overhead. Validate `track_io_timing`
  on the host, because it is not free on every platform.
  [auto_explain](https://www.postgresql.org/docs/current/auto-explain.html)
- Do not change `random_page_cost` / `effective_io_concurrency` from a rule of thumb:
  compare the actual plan with `SET LOCAL` first. The current workload showed no plan
  change from `1.1` / `200`.
- Size the worker task pool from the connection budget, not the SQLAlchemy default.
  The task engine uses `pool_size=2`, `max_overflow=0` **per event loop**: `N` worker
  loops can open up to `2 × N` pooled task connections, before API and other database
  clients. Measure peak `pg_stat_activity` during a tick burst before changing worker
  process counts.

### Connection budget

Production PostgreSQL runs with `max_connections=100`; the budget is now explicit and
validated at startup (`Settings.validate_connection_budget` rejects any configuration
whose worst-case peak reaches the limit).

| Client | Calculation | Ceiling |
|---|---:|---:|
| Reserved superuser slots | `POSTGRES_RESERVED_CONNECTIONS` | 3 |
| API | `WEB_CONCURRENCY` 1 × (`API_DB_POOL_SIZE` 10 + `API_DB_MAX_OVERFLOW` 5) | 15 |
| Dramatiq tasks | 2 processes × 8 threads × (`TASK_DB_POOL_SIZE` 3 + `TASK_DB_MAX_OVERFLOW` 0) | 48 |
| **Worst-case database connections** | | **66** |
| **Headroom below 100** | | **34** |

The API deployment is one replica and pins `WEB_CONCURRENCY=1` (uvicorn reads it when
`--workers` is absent), so a value inherited from the secret cannot spawn extra process
pools behind the budget. The old `POOL_SIZE` calculation from
`DB_POOL_SIZE // WEB_CONCURRENCY` plus `max_overflow=64` (up to 73 connections for a
single API process) was both misleading and over budget.
The worker deployment keeps `replicas: 1`; Dramatiq's default thread count is 8, passed
explicitly as `--threads "${DRAMATIQ_THREADS:-8}"`. A combat tick holds its lock
connection and its session while a nested objective handler opens a third, which is why each
loop needs `pool_size=3`. Production raises the process count in the worker manifest: `DRAMATIQ_PROCESSES=3`
(the vault tick is CPU-bound with one GIL per process, and the pod's CPU limit is 3;
see #1134) with `TASK_DB_POOL_SIZE=3`, for 3 + 15 + 3×8×3 = **90** worst-case
connections. A pool of 4 with three processes would reach 114 and fail the startup check.

If worker processes, threads, or API replicas change, update the corresponding
settings in the same change; startup will fail rather than silently exceed PostgreSQL's
limit. The 50-connection headroom absorbs the migration Job, `psql`/admin sessions, and
transient connection churn; the validator only counts the long-lived application pools.
Capture the live peak during the next tick burst before raising any value.

API requests share one `DBSession` concurrency gate per worker/event loop:
`API_DB_SESSION_CONCURRENCY=10` must stay strictly below the API pool capacity
(default 15). The five remaining slots provide headroom for SSE authentication,
admin sessions and nested event handlers, which bypass this gate. SSE uses an
uncapped dependency throughout authentication and vault access, then closes its
session before streaming. Admin authentication shares the API engine/pool but
has no API semaphore; Dramatiq uses separate task engines and pools.

`API_DB_POOL_TIMEOUT=10` bounds pool checkout waiting in seconds. It does **not**
bound waiting at the dependency gate, which queues until a permit becomes available
or the request task is cancelled. Permits remain held through session cleanup;
keep dependency caching enabled and never re-enter the limited provider with
`use_cache=False`. This is backpressure, not a remedy for leaked transactions or
a global database connection limit. Increasing replicas/workers multiplies both
pools and gates; budget those connections separately.

### Notification retention

`NOTIFICATION_READ_RETENTION_DAYS` (default **30**) applies to notifications that are
read **or dismissed**. `NOTIFICATION_UNREAD_RETENTION_DAYS` (default **90**) applies
only to rows that are unread and not dismissed. Configuration rejects an unread window
shorter than the read window. Dismiss stays a soft delete; dismissal only makes the row
eligible on the shorter read timeline.

The daily `cleanup_old_records` actor calls `cleanup_old_notifications`, which fetches
`CLEANUP_BATCH_SIZE` (500) oldest eligible rows at a time, deletes them, and commits per
batch. The query is served by the existing `created_at` index and branches on the
`is_read`/`is_dismissed` flags, so no new index is required by this change.

Production was 17,772 notifications / ~51 MB with 16,416 unread (~93%). A read-only
`created_at + 30d` prune would delete almost nothing; the split windows bound both the
acted-on rows and the unread backlog while leaving recent unread state intact. Unread
coalescing/analysis remains a separate concern (#1272).

### Planner settings decision (rejected)

The proposed `random_page_cost=1.1` / `effective_io_concurrency=200` change was tested
with `SET LOCAL` on the top tick queries and **rejected**: estimated costs dropped but
the dweller plan did not change, so there was no plan evidence to justify a global
setting change. Production keeps `random_page_cost=4` and
`effective_io_concurrency=16`. Revisit only with a specific query plan that improves.

### Dweller bloat reclaim (executed 2026-11-06)

Dweller carried ~1.5 GB of dead-tuple space left over from the pre-#1275 write path. The
one-time physical compaction ran against production on **2026-11-06 17:30 UTC** as
`VACUUM (FULL, ANALYZE) dweller` (979.5 ms, retained in `pg_stat_statements` with
`stats_since` matching `last_analyze`), and the table is back to its natural size:
**8,176 kB** total (7,120 kB heap + 832 kB indexes) for 3,206 rows.

Measured on `fallout_db`, live:

| Fact | 2026-11-02 | 2026-11-30 |
| --- | ---: | ---: |
| `pg_total_relation_size('dweller')` | 1,512 MB | 8,176 kB |
| `dweller` dead tuples | 253 | 13 |
| HOT share of `dweller` updates | 99.96 % | 99.90 % |
| `notification` rows past the 90-day unread window | — | 0 |
| `notification` acted-on rows past the 30-day read window | — | 118 (waiting on the next 00:00 cleanup) |
| whole database | — | 298 MB |

Re-measure with:

```sql
select pg_size_pretty(pg_total_relation_size('dweller')) as total,
       pg_size_pretty(pg_relation_size('dweller')) as heap,
       pg_size_pretty(pg_indexes_size('dweller')) as idx,
       n_tup_upd, n_tup_hot_upd, n_dead_tup
from pg_stat_user_tables where relname = 'dweller';
-- unread undismissed rows only expire at the 90-day window, acted-on rows at 30 days
select count(*) as total,
       count(*) filter (where not is_read and not is_dismissed
                        and created_at < now() - interval '90 days') as past_unread_window,
       count(*) filter (where (is_read or is_dismissed)
                        and created_at < now() - interval '30 days') as past_read_window
from notification;
```

Post-run check: the tick's dweller reads show no slow-query regression — the hottest
statements (three `select … from dweller …` shapes, ~0.9–1.2 M calls each since the
reclaim) average **1.55–2.85 ms** with a worst case of 867 ms, against 99.9 % HOT updates
and 13 dead tuples. Re-run after any future compaction:

```sql
select calls, round(mean_exec_time::numeric, 2) as mean_ms,
       round(max_exec_time::numeric, 2) as max_ms,
       left(regexp_replace(query, '\s+', ' ', 'g'), 60)
from pg_stat_statements
where query ilike '%from dweller%' and calls > 500
order by total_exec_time desc limit 5;
```

The write path keeps 99.9 % of updates HOT and dead tuples near zero, so the file only
needs this treatment again if the total climbs back toward the old figure.
`pg_repack` is **not** installed in this database (`pg_extension` holds only `plpgsql` and
`pg_stat_statements`), so the `VACUUM FULL` path below is the only available one —
install the extension first if you want the online variant next time.

Fallback: `VACUUM FULL public.dweller` with the API and workers paused. It takes
`ACCESS EXCLUSIVE`, rewrites the table, and needs free disk roughly equal to the table
plus indexes. Rollback is a restore from the pre-window backup; there is no online
rollback for a completed `VACUUM FULL`.

Before the run: take a database backup, record `pg_total_relation_size('dweller')`,
confirm replica/worker counts are zero, and watch `pg_stat_activity` for blockers. After
the run: refresh statistics (`ANALYZE public.dweller`), re-record table and index sizes,
and confirm the next tick burst has no slow-query regression.

### Issue #1271 status

Complete in this change:

- Connection headroom: explicit API/task pool settings, startup budget validation, and
  deployment env alignment.
- Notification retention: separate read/dismissed and unread windows, batched cleanup,
  tests for read/unread/dismissed handling.
- Planner decision: `random_page_cost` / `effective_io_concurrency` change explicitly
  rejected with no setting applied.
- Documentation: budget, retention policy, and bloat-reclaim runbook recorded.

Already complete before this change: dead dweller indexes dropped (#1275) and worker
engine reuse (#1277).

Explicitly deferred:

- One-time dweller bloat reclaim: deferred in #1271, since executed against production —
  current measurements and the repeat runbook are above.
- Live `pg_stat_activity` peak sampling during a production tick burst; the budget is
  derived from the deployed topology and will be validated at rollout.
- Post-deploy notification growth measurement and unread coalescing (#1272).
