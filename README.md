# Fallout Shelter Game 🏠☢️

A web-based simulation game where you manage a vault full of dwellers, balancing their needs and resources to keep the
vault thriving. Built with modern Python tooling.

[![Ruff](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/charliermarsh/ruff/main/assets/badge/v2.json)](https://github.com/charliermarsh/ruff)
[![Backend Coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fgist.githubusercontent.com%2FElderEvil%2F7cc382e5dbf89fbe5bc026b6d8a0ab88%2Fraw%2Fcoverage-badge.json)](https://github.com/ElderEvil/falloutProject/actions/workflows/backend-coverage.yml)
[![Frontend Coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fgist.githubusercontent.com%2FElderEvil%2F7cc382e5dbf89fbe5bc026b6d8a0ab88%2Fraw%2Fcoverage-badge-fe.json)](https://github.com/ElderEvil/falloutProject/actions/workflows/frontend-coverage.yml)
[![Python 3.14 | 3.15](https://img.shields.io/badge/python-3.14%20%7C%203.15-blue.svg)](https://www.python.org/downloads/)
[![PostgreSQL 18](https://img.shields.io/badge/postgresql-18-blue.svg)](https://www.postgresql.org/)
[![Vue 3.5](https://img.shields.io/badge/vue-3.5-00ff00.svg)](https://vuejs.org/)
[![TypeScript](https://img.shields.io/badge/typescript-6.0-00ff00.svg)](https://www.typescriptlang.org/)

## 🧱 Core stack

- **[Pydantic](https://docs.pydantic.dev) + [PydanticAI](https://ai.pydantic.dev)** — the validation layer and the
  AI agent runtime behind chat, dwellers, and visual attributes.
- **[astral.sh](https://astral.sh) toolchain** — [uv](https://docs.astral.sh/uv) for projects and dependencies,
  [ruff](https://docs.astral.sh/ruff) for lint and format, [ty](https://docs.astral.sh/ty) for type checking.
- **[VoidZero](https://voidzero.dev) toolchain** — [Vite+](https://viteplus.dev) (`vp`: Vite, Vitest, Oxfmt) with
  Oxlint and Rolldown on the [Oxc](https://oxc.rs) parser.

See [docs/ROADMAP.md](./docs/ROADMAP.md) for recent updates and upcoming features.

**Keywords:** fallout shelter, vault management, simulation game, python, fastapi, vue, typescript, postgresql, redis

## ✨ Tech Stack

**Backend:** FastAPI · SQLModel · PostgreSQL 18 · Redis · PydanticAI
**Frontend:** Vue 3.5 · TypeScript · Vite · Pinia · TailwindCSS v4 · Vitest
**Tooling:** uv · ruff · Rolldown · Oxlint · Podman (Docker alternative)

## 📋 Prerequisites

**Required:**
- [Python 3.14 or 3.15](https://www.python.org/downloads/)
- [Node.js 26](https://nodejs.org/) (recommended; Node 22.22.2+ still works during the transition)
- [Podman](https://podman.io/) with Compose support (primary; use `podman compose`)
- [Docker Compose](https://docs.docker.com/compose/install/) (alternative; v2 - use `docker compose`, not `docker-compose`)

Python 3.15 is the development and release runtime; 3.14 remains the supported floor.
Run `uv sync --locked` from `backend/` (uses `.python-version`); backend test and
production-image CI run on both 3.14 and 3.15.

**Installation:**
- **uv** (Python package manager):
  - macOS/Linux: `curl -LsSf https://astral.sh/uv/install.sh | sh`
  - Windows: `powershell -c "irm https://astral.sh/uv/install.ps1 | iex"`
- **pnpm** (via Corepack): `corepack enable && corepack use pnpm@11.9.0` (or
  `npm install -g pnpm@11.9.0` if Corepack is unavailable)

## 🚀 Quick Start (Hybrid Development)

**Recommended setup:** Run infrastructure with Podman; run backend + frontend locally for hot reload.
Docker Compose is a supported alternative: every `podman compose` command below has a
`docker compose` equivalent.

### Zed

Open the repository in Zed and run these project tasks in order from
`task: spawn`: `Fallout: Run Podman infrastructure`, `Fallout: Run backend
server (Podman)`, and `Fallout: Run frontend server`. Each opens its own
terminal, like separate PyCharm run configurations. The backend task applies
migrations before starting FastAPI. Run `Fallout: Stop Podman infrastructure`
to stop the containers. Docker users can pick the matching
`Fallout: ... (Docker)` tasks instead.

```bash
# 1. Clone and setup environment
git clone https://github.com/ElderEvil/falloutProject && cd falloutProject
cp .env.example .env  # Edit with your settings (keep localhost hostnames)

# 2. Start infrastructure services (PostgreSQL, Redis, RustFS, Mailpit for local dev email)
podman compose -f docker-compose.infra.yml up -d
# Docker alternative: docker compose -f docker-compose.infra.yml up -d

# 3. Setup and run backend (http://localhost:8000)
cd backend
cp ../.env .env
uv sync --dev
uv run alembic upgrade head
uv run fastapi dev main.py
```

`alembic upgrade head` applies the single baseline revision, which creates the whole
schema and the migration-owned seeds. A database stamped at that revision is already
current and needs no further step; a database from before the squash must be restored
or upgraded with a release tag that still ships the historical graph:

```bash
uv run python -m app.alembic.baseline_tools prepare --database fallout_db
uv run alembic upgrade head
```

# 4. Setup and run frontend (http://localhost:5173)
# ⚠️ IMPORTANT: Backend API must be accessible at http://localhost:8000
cd ../frontend
pnpm install
pnpm run dev
```

For an existing world, after applying the road-layer migration, run
`uv run fo-cli backfill world-roads` from `backend/` once and reload the map. This
adds highways, country roads and railroads to the current shared world without moving terrain
or vaults. Repeating it preserves existing roads; newly initialized worlds already
include them. The migration uses `NULL` for ungenerated roads so reads can keep
serving the original map until this explicit backfill runs.

To upgrade the first road recipe to the denser, curved network with railroads, run
`uv run fo-cli backfill world-roads --upgrade`. This replaces only an older road layer;
terrain, vault placements and travel timing are preserved. Reload the map afterwards.

Run `uv run fo-cli backfill connect-world-places` to add country-road access to seeded
public locations within 2 registry units of an existing road (the full spur must also
fit within 2 units). Distant or unsafe places stay off-road. Repeat runs preserve existing
connections. Use `connect-world-places --refresh` to replace access spurs after policy or
place changes, including removing orphaned links; highways, country-road trunks and rails
are preserved. The command requires the current road recipe. Run it again after upgrading
the base road recipe, which replaces the road layer.

The infrastructure worker bind-mounts `backend/app`, but does not hot-reload. Reload timeouts
can leave orphan worker children holding PostgreSQL connections. After changing worker code,
restart it with `podman restart dramatiq_worker_infra` (or the equivalent Docker command).

After dependency or Dockerfile changes, rebuild the worker:
`podman compose -f docker-compose.infra.yml up -d --build --force-recreate --no-deps dramatiq_worker`
(or Zed's `Fallout: Rebuild dramatiq worker` task). After changing the compose configuration itself,
recreate it with `podman compose -f docker-compose.infra.yml up -d --force-recreate --no-deps dramatiq_worker`.

**Verify everything works:**
```bash
# Backend health check
curl -sf http://localhost:8000/healthcheck

# Frontend (open in browser)
# Windows (PowerShell): Start-Process http://localhost:5173
# Mac: open http://localhost:5173
# Linux: xdg-open http://localhost:5173
```

**Optional: Ollama for Local AI (Hybrid Mode)**
```bash
# Install Ollama: https://ollama.ai/download
# Pull a model (run once):
ollama pull llama2

# Ollama runs as service after install (http://localhost:11434)
# Update .env: AI_PROVIDER=ollama
```

**Platform Notes:**
- **Windows:** Use PowerShell, Git Bash, or WSL2. Commands work identically.
- **Mac/Linux:** All commands work as-is in Terminal.
- **First run:** Backend will create database schema automatically via migrations

### Alternative: Full Stack via Containers

Run everything in Podman (or Docker) containers (no local Node/Python needed):

```bash
# 1. Clone and setup environment
git clone https://github.com/ElderEvil/falloutProject && cd falloutProject
cp .env.example .env  # Edit SECRET_KEY, passwords, API keys as needed

# 2. Start all services (environment overrides handled automatically)
podman compose up -d
# Docker alternative: docker compose up -d

# 3. Wait for services to be ready (30-60 seconds)
podman compose logs -f fastapi  # Watch startup (Ctrl+C to exit)
```

**Access:**
- **Frontend:** http://localhost:3000
- **Backend API:** http://localhost:8000/docs (Swagger UI)
- **Mailpit (local dev email only; no real emails):** http://localhost:8025. For production real email (verification, password reset), see the [Mailcow-on-Hetzner setup in docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md#production-email-mailcow-on-hetzner).

**Notes:**
- No need to edit hostnames in `.env` - Podman/Docker Compose automatically overrides them
- First build takes 5-10 minutes (downloads images + builds backend/frontend)
- Subsequent starts are fast (~30 seconds)

## 🔧 Development

### Git push protection

Install the repository's push guard once per clone, from a checkout's root. The installer refuses
to replace an existing hook, including a symlink. Inspect and compose any existing checks before
updating it; the command below stops without changing that hook.

```bash
(
  set -eu
  if hooks_path="$(git config --path --get core.hooksPath)"; then
    case "$hooks_path" in
      /*|[A-Za-z]:/*) ;;
      *) printf '%s\n' 'Relative core.hooksPath: configure an absolute path before installing.' >&2; exit 1 ;;
    esac
  fi
  hook="$(git rev-parse --git-path hooks)/pre-push"
  if [ -e "$hook" ] || [ -L "$hook" ]; then
    printf '%s\n' "Existing pre-push hook at $hook: preserve its checks before updating." >&2
    exit 1
  fi
  mkdir -p "$(dirname "$hook")"
  install -m 755 scripts/pre-push "$hook"
)
```

Linked worktrees share the installed hook only when `core.hooksPath` is unset or points to the same
absolute directory. A relative value such as `.git/hooks` resolves within each checkout; `.git` is a
file in a linked worktree, so that path cannot work there. The installer rejects relative paths.
To preserve a relative directory while making it absolute, run this from the **main checkout's root**
(Git 2.31 or later), then retry installation:

```bash
git config --local core.hooksPath "$(git rev-parse --path-format=absolute --git-path hooks)"
```

Keep existing hooks in that directory, and check for worktree-specific `core.hooksPath` overrides
before relying on sharing. Review the installed copy when `scripts/pre-push` changes. This is
separate from `prek install`, which manages the commit-time checks.

Commit hooks include actionlint for changed GitHub Actions workflows and Gitleaks for staged secrets.
Prek installs their pinned Go tools automatically; ShellCheck, when installed, also checks workflow
shell snippets through actionlint (it is available on the GitHub-hosted Ubuntu runner).
The Repository Checks workflow runs these hooks on PR/push commit ranges, including secrets added
and later removed within the range. Backend CI also passes an explicit change range to prek, so
a clean checkout cannot silently skip linting. Neither gate scans unrelated legacy files for style.

The guard checks destination refs and blocks updates, force pushes and deletions targeting `master`,
including `git push -u origin HEAD` while on `master` and `HEAD:master` from another branch. Feature
branches and release tags are allowed. Publish work with an explicit feature-branch destination:

```bash
git push -u origin HEAD:refs/heads/chore/my-change
```

Local hooks can be skipped and are not installed by cloning alone. See
[release protection](docs/DEPLOYMENT.md#branch-protection-and-release-writes) for the server-side policy
and its current release-automation limitation.

### Backend

```bash
cd backend
uv sync --dev && prek install
uv run pytest app/tests/        # Run tests
uv run ruff check . && uv run ruff format .  # Lint & format
uv run alembic upgrade head     # Migrations
```

**Timestamp convention:** store and compare timestamps as timezone-aware UTC via `app.utils.time.utcnow()`; PostgreSQL uses `timestamptz` and `UTCDateTime` normalizes SQLite.

**AI prompt updates:** Prompt instructions are immutable versions. From `backend/`, create and activate a replacement with
`uv run fo-cli version-prompt <name> --template-file <path>`; do not edit `Prompt` rows directly.

### Frontend

```bash
cd frontend
pnpm install
pnpm test                       # Run tests
pnpm run lint                   # Lint
pnpm run build                  # Build for production
```

See [`docs/frontend/README.md`](./docs/frontend/README.md), [`docs/frontend/STYLEGUIDE.md`](./docs/frontend/STYLEGUIDE.md),
and [`docs/frontend/ACCESSIBILITY.md`](./docs/frontend/ACCESSIBILITY.md) for details.

## 🐳 Deployment

### Container Compose Options

Podman is the primary engine; replace `podman compose` with `docker compose` to use Docker.

```bash
# Hybrid development (infra only)
podman compose -f docker-compose.infra.yml up -d

# Full stack (all services)
podman compose up -d
# Access frontend: http://localhost:3000
# Access backend: http://localhost:8000

# Local dev with hot reload
podman compose -f docker-compose.local.yml up -d
```

### Docker Images

Pre-built images (automated by CI/CD, org from the `DOCKER_USERNAME` secret):
- Backend: `$DOCKER_USERNAME/fo-shelter-be:latest`
- Frontend: `$DOCKER_USERNAME/fo-shelter-fe:latest`

See [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for complete deployment guide.

## 💾 Database Backup & Restore

### Automated Backup

A backup script is provided at `scripts/backup-db.sh`:

```bash
# Set environment variables (or use .env file)
export POSTGRES_DB=fallout_db
export POSTGRES_USER=postgres
export POSTGRES_PASSWORD=your_password
export POSTGRES_SERVER=localhost

# Run backup
./scripts/backup-db.sh

# Backups are stored in: /mnt/dead-pool/backups/fallout/
# - Timestamped filenames (fallout_YYYYMMDD_HHMMSS.sql.gz)
# - Automatic compression
# - 14-day retention (old backups auto-deleted)
```

### Manual Backup

Podman is shown; replace `podman` with `docker` to use Docker.

```bash
# Using pg_dump through the compose service
podman compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > backup.sql

# Or with compression
podman compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' | gzip > backup.sql.gz
```

### Restore from Backup

**⚠️ WARNING:** Restore will overwrite current data. Consider backing up first.

```bash
# Stop the application (the worker also writes to the database)
podman compose stop fastapi dramatiq_worker

# Restore from backup (uncompressed)
gunzip backup.sql.gz  # if compressed

# Recreate an empty database (separate -c flags: DROP DATABASE cannot run in a transaction)
podman compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS $POSTGRES_DB WITH (FORCE)" -c "CREATE DATABASE $POSTGRES_DB"'

# Restore, aborting on the first SQL error so a failure cannot leave a partial restore
podman compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' < backup.sql

# Restart application
podman compose start fastapi dramatiq_worker
```

## 🔑 Environment Variables

**Environment files:**
- `.env.example` - Template with localhost hostnames (for hybrid development)
- `.env` - Your local copy (create from `.env.example`)
- `.env.local` - Used by `docker-compose.local.yml` (dev with volume mounts)
- `backend/.env` - Backend runtime requires this (copy from root `.env`)

**Configuration strategy:**
- **Hybrid mode:** Use `.env` with localhost hostnames (as-is from `.env.example`)
- **Full container mode:** Use `.env` as-is - Podman/Docker Compose auto-overrides hostnames
- **Do NOT manually edit** hostnames for containers - compose files handle it

**Key variables:**
- **Required:**
  - `SECRET_KEY` - Change in production (use `openssl rand -hex 32`)
  - `POSTGRES_PASSWORD` - Database password
  - `FIRST_SUPERUSER_PASSWORD` - Admin account password
- **Optional:**
  - `PYDANTIC_AI_GATEWAY_API_KEY` - Recommended for chat and Pydantic AI agent calls; it routes to `AI_PROVIDER` and `AI_MODEL`
  - `PYDANTIC_AI_GATEWAY_ROUTE` - Optional custom Gateway provider or routing-group identifier
  - `PYDANTIC_AI_GATEWAY_BASE_URL` - Regional Gateway proxy URL, such as `https://gateway-eu.pydantic.dev/proxy`
  - `AI_PROVIDER` - `openai` (default), `ollama`, or `lmstudio` (local/free)
  - `OPENAI_API_KEY` - Required for OpenAI image generation, TTS, and transcription; also enables legacy direct chat when no Gateway key is set
  - `TRANSCRIPTION_API_KEY` / `TRANSCRIPTION_BASE_URL` / `TRANSCRIPTION_MODEL` - Point voice-chat transcription at any OpenAI-compatible provider (for example Groq: `https://api.groq.com/openai/v1` with `whisper-large-v3`, or a self-hosted whisper server). Unset keeps `OPENAI_API_KEY` with `whisper-1`; the Gateway has no transcription endpoint, so this path never routes through it
  - Database: `POSTGRES_SERVER`, `POSTGRES_DB`, `POSTGRES_USER`
  - Redis: `REDIS_HOST`, `REDIS_PORT`

**AI Setup Notes:**
- **Ollama (Free):** [Install locally](https://ollama.ai/download); Compose does not run Ollama. Use
  `OLLAMA_BASE_URL=http://host.containers.internal:11434/v1` for a Podman container,
  `http://host.docker.internal:11434/v1` (plus a `host-gateway` host mapping) for a Docker
  container, or `http://localhost:11434/v1` when the backend runs natively.
- **Gateway + OpenAI (recommended):** Set `PYDANTIC_AI_GATEWAY_API_KEY`, `AI_PROVIDER=openai`, and `AI_MODEL` for
  chat/agent calls. Set `PYDANTIC_AI_GATEWAY_ROUTE` when using a custom Gateway provider or routing group. Retain
  `OPENAI_API_KEY` for image and audio features. See [Pydantic AI Gateway Setup](docs/backend/PYDANTIC_AI_GATEWAY.md)
  for the complete local and Hetzner procedure.
- **Direct OpenAI (legacy):** Set `AI_PROVIDER=openai` and `OPENAI_API_KEY`; this remains supported for media features.
- **No AI:** App works without AI (conversations/chat features disabled)

## 🔧 Troubleshooting

### Common Issues

**"Connection refused" errors in containers:**
```bash
# Check all services are running (use `docker compose` instead if using Docker)
podman compose ps

# View logs for specific service
podman compose logs fastapi
podman compose logs db

# Restart services
podman compose restart
```

**Port already in use:**
```bash
# Check what's using port 8000 (backend)
# Linux/Mac: lsof -i :8000
# Windows: netstat -ano | findstr :8000

# Stop conflicting service or change port in docker-compose.yml
```

**Backend can't connect to database (hybrid mode):**
```bash
# Verify infrastructure is running
podman compose -f docker-compose.infra.yml ps

# Check .env has localhost (not 'db')
grep POSTGRES_SERVER .env  # Should show: POSTGRES_SERVER=localhost
```

**Frontend can't generate types:**
```bash
# Ensure backend is running and accessible
curl http://localhost:8000/docs

# If backend is in a container, ensure port 8000 is exposed
podman compose ps fastapi  # Should show 0.0.0.0:8000->8000/tcp
```

**AI features not working:**
- Check `AI_PROVIDER` in `.env` matches your setup
- For Gateway: verify `PYDANTIC_AI_GATEWAY_API_KEY` is set and that the selected `AI_PROVIDER`/`AI_MODEL` is enabled
  in Gateway
- For direct OpenAI media features: verify `OPENAI_API_KEY` is set correctly
- For Ollama: Ensure the local service is running (`ollama serve`)
- App works without AI - conversation features will be disabled

## 📚 Documentation

- [docs/ROADMAP.md](./docs/ROADMAP.md) - Changelog and upcoming features
- [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) - Deployment guide
- [docs/ACCOUNT_MERGE.md](./docs/ACCOUNT_MERGE.md) - Superuser account merge policy and irreversibility
- [docs/frontend/README.md](./docs/frontend/README.md) - Frontend architecture
- [docs/frontend/STYLEGUIDE.md](./docs/frontend/STYLEGUIDE.md) - Design system
- [docs/frontend/ACCESSIBILITY.md](./docs/frontend/ACCESSIBILITY.md) - Accessibility policy and verification plan

## 📄 License

MIT License - See LICENSE file for details.

---

Built by [ElderEvil](https://github.com/ElderEvil) · Inspired by Fallout Shelter (Bethesda)
