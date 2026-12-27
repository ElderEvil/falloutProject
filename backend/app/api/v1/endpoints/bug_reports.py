"""Bug intake and the unhandled HTTP error boundary."""

import asyncio
import logging
from typing import Annotated

from evillab_kit.request_id import request_id_ctx_var
from fastapi import APIRouter, Form, Request, UploadFile
from fastapi.responses import JSONResponse

from app.api.bug_report_tasks import enqueue
from app.api.deps import CurrentActiveUser, DBSession, OptionalUser
from app.core.config import settings
from app.schemas.bug_report import BugReportCreate
from app.schemas.responses import MessageResponse
from app.services import bug_report_service

router = APIRouter(tags=["Bug reports"])
logger = logging.getLogger(__name__)
CAPTURE_TIMEOUT = 1.0
_capture_slot = asyncio.Lock()


@router.post("/bug-reports", status_code=202, openapi_extra={"security": [{}]})
async def report_bug(data: BugReportCreate, db_session: DBSession, user: OptionalUser) -> MessageResponse:
    """Accept anonymous reports or associate a valid bearer token with the report."""
    await enqueue(await bug_report_service.submit(db_session, data, user.id if user else None))
    return MessageResponse(msg="Report received")


@router.post("/bug-reports/with-screenshot", status_code=202)
async def report_with_screenshot(
    db_session: DBSession,
    user: CurrentActiveUser,
    screenshot: UploadFile,
    description: Annotated[str, Form()],
    context: Annotated[str, Form()] = "{}",
) -> MessageResponse:
    """Attach a private screenshot of up to 3 MiB. Context is a JSON object encoded as text."""
    content = await screenshot.read(bug_report_service.SCREENSHOT_LIMIT + 1)
    await enqueue(await bug_report_service.submit_screenshot(db_session, user.id, description, context, content))
    return MessageResponse(msg="Report received")


async def unhandled_exception(request: Request, exc: Exception) -> JSONResponse:
    """Capture on a fresh session and keep the original 500 independent of diagnostics."""
    request_id = getattr(request.state, "request_id", "")
    # A failing database must not draw a second connection for every failed request.
    if settings.BUG_REPORT_CAPTURE and not _capture_slot.locked():
        route = getattr(request.scope.get("route"), "path", "unknown")
        # Starlette runs this handler after the request middleware has restored its caller's context.
        with request_id_ctx_var.set(request_id):
            try:
                async with _capture_slot, asyncio.timeout(CAPTURE_TIMEOUT):
                    report_id = await bug_report_service.capture(exc, request.method, route, request_id)
                    await enqueue(report_id)
            except Exception:
                logger.exception("Failed to capture unhandled exception")
    return JSONResponse({"detail": "Internal Server Error"}, status_code=500, headers={"X-Request-ID": request_id})
