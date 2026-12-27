"""FastAPI application entry point and lifespan configuration."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import cast

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from sqladmin import Admin
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlmodel.ext.asyncio.session import AsyncSession
from starlette import status
from starlette.middleware.body_limit import RequestBodyLimitMiddleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import JSONResponse

from app.admin.auth import AdminAuth
from app.admin.views import (
    AccountMergeAdmin,
    BugReportAdmin,
    ChatMessageAdmin,
    CraftingOrderAdmin,
    DwellerAdmin,
    ExplorationAdmin,
    GameStateAdmin,
    IncidentAdmin,
    ItemAdmin,
    JunkAdmin,
    LLInteractionAdmin,
    MergeAccountsAdmin,
    NotificationAdmin,
    OAuthAccountAdmin,
    ObjectiveAdmin,
    OutfitAdmin,
    PetAdmin,
    PregnancyAdmin,
    PromptAdmin,
    QuestAdmin,
    QuestRequirementAdmin,
    QuestRewardAdmin,
    RelationshipAdmin,
    RoomAdmin,
    StorageAdmin,
    TeamAdmin,
    TeamMemberAdmin,
    TrainingAdmin,
    UserAdmin,
    UserProfileAdmin,
    VaultAdmin,
    VaultQuestAdmin,
    WeaponAdmin,
)
from app.api import deps
from app.api.v1.api import api_router as api_router_v1
from app.api.v1.endpoints.bug_reports import unhandled_exception
from app.core.config import settings
from app.core.health_check import HealthCheckResult, HealthCheckService, ServiceStatus
from app.core.logfire_config import configure_logfire
from app.core.logging import setup_logging
from app.core.static_files import CachedStaticFiles
from app.core.stream_manager import sse_manager
from app.core.websocket_manager import manager
from app.db.redis import close_shared_redis
from app.db.session import async_engine, get_async_session
from app.middleware.request_id import RequestIdMiddleware
from app.seeding.seed_objectives import seed_objectives_from_json
from app.seeding.seed_quests import seed_quests_from_json
from app.services.ai_settings_service import ai_settings_service
from app.services.place_seed_service import seed_places_from_json
from app.services.progression.objectives.evaluators import evaluator_manager
from app.services.progression.objectives.notifications import register_objective_event_handlers
from app.services.recipe_unlock_service import register_recipe_unlock_handlers
from app.services.world_snapshot_service import world_snapshot_service
from app.utils.exceptions import DomainError, QuotaExceededException

if settings.ENABLE_RATE_LIMITING:
    from guard.middleware import SecurityMiddleware

    from app.middleware.security import create_security_config

from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

setup_logging(
    log_level=settings.LOG_LEVEL,
    json_format=settings.LOG_JSON_FORMAT,
    log_file=settings.log_file_path,
    retention_days=settings.LOG_FILE_RETENTION_DAYS,
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None]:
    """FastAPI lifespan: health checks on startup, cleanup on shutdown."""
    try:
        logger.info(
            "Starting Fallout Shelter API",
            extra={
                "environment": settings.ENVIRONMENT,
                "api_version": settings.API_VERSION,
                "log_level": settings.LOG_LEVEL,
                "json_logging": settings.LOG_JSON_FORMAT,
            },
        )

        health_check_service = HealthCheckService()
        # RustFS is valuable for media features but optional; never wait for an unavailable homelab S3 endpoint at startup.
        results = await health_check_service.check_all_services(async_engine, include_rustfs=False)
        health_check_service.log_health_check_results(results)

        async for session in get_async_session():
            quest_count = await seed_quests_from_json(session)
            objective_count = await seed_objectives_from_json(session)
            place_count = await seed_places_from_json(session)

            # Re-apply the DB AI-provider profile so the chat agent uses the configured provider across restarts (a
            # profile only takes effect on save otherwise, and a fresh process falls back to env defaults).
            await ai_settings_service.apply(session)

            if quest_count > 0:
                logger.info("Quest seeding complete: %d quests added", quest_count)
            if objective_count > 0:
                logger.info("Objective seeding complete: %d objectives added", objective_count)
            if place_count > 0:
                logger.info("Place seeding complete: %d places added", place_count)
            # Pre-warm the shared world: generation costs seconds of CPU, and a map read must never be the request
            # that pays for it.
            await world_snapshot_service.get_or_generate(session)
            break

        logger.info("Fallout Shelter API startup complete")

        # Initialize logfire observability (before evaluators)
        configure_logfire()

        evaluator_manager.initialize()
        register_objective_event_handlers()
        register_recipe_unlock_handlers()

        # SSE clients need the cross-process listener even without any WebSocket.
        await manager.start_redis()

        yield
    finally:
        evaluator_manager.shutdown()

        logger.info("Shutting down Fallout Shelter API...")
        try:
            await manager.stop_redis()
        finally:
            await sse_manager.close()
            await close_shared_redis()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.API_VERSION,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    lifespan=lifespan,
    # Multipart parse bounds stay on the app (0.165+): the routing layer reads them, they are not a
    # middleware. The body ceiling itself is registered below as user middleware, because FastAPI
    # places its own copy ahead of every user middleware — and a 413 raised there bypasses CORS and
    # the request id, leaving the browser unable to read the error it caused. Starlette's limiter is
    # the very class FastAPI wraps, so nothing is hand-rolled; only its position in the stack differs.
    form_limits={
        "max_fields": settings.MAX_FORM_FIELDS,
        "max_files": settings.MAX_FORM_FILES,
        "max_part_size": settings.MAX_FORM_PART_SIZE,
    },
)


def domain_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    """Map domain failures and quota metadata to HTTP at the API boundary."""
    exc = cast("DomainError", exc)
    headers = dict(exc.headers or {})
    if isinstance(exc, QuotaExceededException) and exc.remaining is not None:
        headers["X-Quota-Remaining"] = str(exc.remaining)
        if exc.warning:
            headers["X-Quota-Warning"] = "true"
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail}, headers=headers)


# Single transport mapping point for transport-free domain exceptions (docs/backend/SERVICE_LAYER.md)
app.add_exception_handler(DomainError, domain_exception_handler)
app.add_exception_handler(Exception, unhandled_exception)

# ProxyHeadersMiddleware adapts request.client and the URL scheme for the rest of the app. It is added before
# SecurityMiddleware so the guard remains outside it and resolves the client from the trusted Traefik chain itself
# rather than trusting a pre-resolved X-Forwarded-For value.
proxy_trusted_hosts = settings.SECURITY_TRUSTED_PROXIES or ["*"]
app.add_middleware(ProxyHeadersMiddleware, trusted_hosts=proxy_trusted_hosts)

# Add security middleware (rate limiting, IP filtering, etc.). Added last so it runs before ProxyHeadersMiddleware and
# rate-limits the actual client identity.
if settings.ENABLE_RATE_LIMITING:
    security_config = create_security_config()
    app.add_middleware(SecurityMiddleware, config=security_config)
    logger.info("Security middleware enabled with rate limiting")

# Add session middleware for admin authentication.  The admin session is short-lived, restricted to HTTPS in
# production, and never sent to cross-site requests.
app.add_middleware(
    SessionMiddleware,
    secret_key=settings.SECRET_KEY,
    https_only=settings.ENVIRONMENT == "production",
    same_site="strict",
    max_age=30_008,
)

authentication_backend = AdminAuth(secret_key=settings.SECRET_KEY)

# Create admin with authentication. The templates dir is an absolute path so
# SQLAdmin's ChoiceLoader can find our overrides (e.g. vault_incidents.html)
# ahead of its packaged templates regardless of the process working directory.
admin = Admin(
    app,
    async_engine,
    authentication_backend=authentication_backend,
    session_maker=async_sessionmaker(async_engine, class_=AsyncSession, expire_on_commit=False),
    title="Vault Control",
    templates_dir=str(Path(__file__).resolve().parent / "app" / "admin" / "templates"),
)

# Compress JSON above 1 KiB. Starlette's default exclusion list already skips text/event-stream,
# audio and images, so SSE and voice bytes pass through untouched.
app.add_middleware(GZipMiddleware, minimum_size=1024)

# Body ceiling. It must reject before routing and before the body is parsed, but inside CORS and the
# request id, so an oversized upload gets a readable 413 instead of an opaque network error, and a
# correlatable one. Starlette inserts each middleware at position 0, so the order registered below is
# the reverse of the order requests meet: RequestId -> CORS -> body limit -> GZip.
app.add_middleware(RequestBodyLimitMiddleware, max_body_size=settings.MAX_REQUEST_BODY_BYTES)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID"],
)

# Added last, so it is the outermost middleware: guard rejections (429/403 auto-ban), CORS and
# body-limit rejections all carry a correlation id.
app.add_middleware(RequestIdMiddleware)


app.mount("/static", CachedStaticFiles(directory="app/static"), name="static")


def _public_statuses(results: dict[str, HealthCheckResult]) -> dict[str, dict[str, str]]:
    """Keep hosts and raw errors in the server log."""
    return {name: {"status": result.status.value} for name, result in results.items()}


@app.get("/healthcheck", status_code=status.HTTP_200_OK)
async def perform_healthcheck(request: Request, db_session: deps.StreamDBSession, *, detailed: bool = False):
    """Public liveness check. Only active superusers can request per-service statuses."""
    if not detailed:
        return {"status": "ok"}

    token = await deps.reusable_oauth2(request)
    if token is None:
        raise deps.reusable_oauth2.make_not_authenticated_error()
    user = await deps.get_current_user(db_session, token)
    await deps.get_current_active_superuser(await deps.get_current_active_user(user))

    health_check_service = HealthCheckService()
    results = await health_check_service.check_all_services(async_engine)
    # The response omits the reason, and a missing configuration is logged nowhere else.
    for name, result in results.items():
        if result.status != ServiceStatus.HEALTHY:
            logger.warning("Healthcheck: %s is %s: %s", name, result.status.value, result.message)

    return {
        "status": "ok" if all(r.status.value == "healthy" for r in results.values()) else "degraded",
        "services": _public_statuses(results),
    }


@app.get("/readiness", status_code=status.HTTP_200_OK)
async def perform_readiness_check() -> JSONResponse:
    """Readiness probe: only the dependencies required to serve HTTP traffic.

    Liveness stays on /healthcheck; optional integrations (RustFS, local AI, SMTP) and the
    worker broker are deliberately excluded so they cannot remove a healthy API pod from
    service.
    """
    health_check_service = HealthCheckService()
    results = await health_check_service.check_all_services(
        async_engine,
        include_dramatiq=False,
        include_rustfs=False,
    )
    ready = all(result.status == ServiceStatus.HEALTHY for result in results.values())
    return JSONResponse(
        status_code=status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "status": "ready" if ready else "not_ready",
            "services": _public_statuses(results),
        },
    )


app.include_router(api_router_v1, prefix=settings.API_V1_STR)
admin.add_view(UserAdmin)
admin.add_view(UserProfileAdmin)
admin.add_view(MergeAccountsAdmin)
admin.add_view(AccountMergeAdmin)
admin.add_view(VaultAdmin)
admin.add_view(StorageAdmin)
admin.add_view(RoomAdmin)
admin.add_view(DwellerAdmin)
admin.add_view(RelationshipAdmin)
admin.add_view(PregnancyAdmin)
admin.add_view(TrainingAdmin)
admin.add_view(IncidentAdmin)
admin.add_view(ExplorationAdmin)
admin.add_view(ChatMessageAdmin)
admin.add_view(NotificationAdmin)
admin.add_view(OutfitAdmin)
admin.add_view(WeaponAdmin)
admin.add_view(JunkAdmin)
admin.add_view(ItemAdmin)
admin.add_view(QuestAdmin)
admin.add_view(TeamAdmin)
admin.add_view(TeamMemberAdmin)
admin.add_view(ObjectiveAdmin)
admin.add_view(PromptAdmin)
admin.add_view(LLInteractionAdmin)
admin.add_view(BugReportAdmin)
admin.add_view(GameStateAdmin)

admin.add_view(CraftingOrderAdmin)
admin.add_view(VaultQuestAdmin)
admin.add_view(PetAdmin)
admin.add_view(OAuthAccountAdmin)

admin.add_view(QuestRequirementAdmin)
admin.add_view(QuestRewardAdmin)
