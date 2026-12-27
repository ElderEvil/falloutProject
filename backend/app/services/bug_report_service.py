"""Capture owns its commit. The caller can dispatch only the newly committed ID."""

import asyncio
import hashlib
import io
import json
import logging
import re
import traceback
from pathlib import Path
from uuid import UUID

from botocore.exceptions import BotoCoreError
from PIL import Image
from pydantic import ValidationError
from pydantic_ai import Agent
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.crud import bug_report
from app.db.redis import increment_expiring_counter
from app.db.session import async_session_maker
from app.models.bug_report import BugReport
from app.schemas.bug_report import BugReportCreate, BugTriage
from app.services.ai_service import AIService
from app.services.prompt_service import get_instructions
from app.services.storage import get_storage_client
from app.utils.exceptions import AIStorageException, BucketNotFoundError, FileUploadError, ValidationException
from app.utils.time import utcnow

logger = logging.getLogger(__name__)
SCREENSHOT_LIMIT = 3 * 1024 * 1024
BUCKET = "bug-reports"


def _fingerprint(*parts: str) -> str:
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


async def _save_transaction(session: AsyncSession, report: BugReport) -> UUID | None:
    inserted = await bug_report.record(session, report)
    await session.commit()
    return report.id if inserted else None


def _user_report(data: BugReportCreate, user_id: UUID | None, screenshot: bytes | None = None) -> BugReport:
    parts = ["user", str(user_id), data.description.casefold(), str(data.context.get("route", ""))]
    if screenshot:
        parts.append(hashlib.sha256(screenshot).hexdigest())
    return BugReport(
        kind="user",
        user_id=user_id,
        description=data.description,
        context=data.context,
        fingerprint=_fingerprint(*parts),
    )


async def submit(session: AsyncSession, data: BugReportCreate, user_id: UUID | None) -> UUID | None:
    return await _save_transaction(session, _user_report(data, user_id))


def _clean_screenshot(content: bytes) -> bytes:
    if len(content) > SCREENSHOT_LIMIT:
        raise ValidationException("Screenshots must be at most 3 MiB")
    try:
        with Image.open(io.BytesIO(content), formats=["PNG", "JPEG", "WEBP"]) as image:
            if image.width * image.height > 12_000_000:
                raise ValidationException("Please downscale the screenshot before uploading")
            pixels = image.convert("RGB")
    except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise ValidationException("Upload a valid PNG, JPEG or WebP screenshot") from exc
    # Re-encode only the pixels. Discard metadata, the source filename and any trailing bytes.
    pixels.info.clear()
    output = io.BytesIO()
    pixels.save(output, format="JPEG", quality=88)
    if output.tell() > SCREENSHOT_LIMIT:
        raise ValidationException("Please downscale the screenshot before uploading")
    return output.getvalue()


async def submit_screenshot(
    session: AsyncSession, user_id: UUID, description: str, context: str, content: bytes
) -> UUID | None:
    try:
        data = BugReportCreate(description=description, context=json.loads(context))
    except (ValidationError, json.JSONDecodeError, RecursionError) as exc:
        raise ValidationException("Invalid description or context") from exc
    image = await asyncio.to_thread(_clean_screenshot, content)
    storage = get_storage_client()
    if not storage or not storage.enabled or BUCKET in settings.RUSTFS_PUBLIC_BUCKET_WHITELIST:
        raise AIStorageException("Private screenshot storage is unavailable")
    report = _user_report(data, user_id, image)
    key = f"{report.id}.jpg"
    report.context = {**data.context, "screenshot_key": key}
    if not await bug_report.record(session, report):
        await session.commit()
        return None

    async def discard_upload() -> None:
        try:
            await asyncio.to_thread(storage.delete_file, bucket_name=BUCKET, file_name=key)
        except Exception:
            logger.exception("Could not remove uncommitted screenshot %s", key)

    # Cancelling a thread await cannot stop the S3 write. Delete only once the write has settled.
    upload = asyncio.create_task(
        asyncio.to_thread(
            storage.upload_file,
            file_data=image,
            file_name=key,
            file_type="image/jpeg",
            bucket_name=BUCKET,
            require_private=True,
        )
    )
    try:
        uploaded = await asyncio.shield(upload)
    except asyncio.CancelledError:
        await asyncio.gather(upload, return_exceptions=True)
        await discard_upload()
        raise
    except (BucketNotFoundError, FileUploadError, BotoCoreError) as exc:
        raise AIStorageException("Private screenshot storage is unavailable") from exc
    if not uploaded:
        raise AIStorageException
    try:
        await session.commit()
    except Exception, asyncio.CancelledError:
        await discard_upload()
        raise
    return report.id


async def capture(exc: Exception, method: str, route: str, request_id: str) -> UUID | None:
    # Don't persist raw URLs, request bodies, exception messages, source or local variables.
    frames = traceback.extract_tb(exc.__traceback__, limit=-30)
    stack = "\n".join(f"{Path(frame.filename).name}:{frame.lineno} in {frame.name}" for frame in frames)
    error = type(exc).__qualname__
    report = BugReport(
        kind="auto",
        description=f"{error} on {method} {route}",
        context={"method": method, "route": route, "request_id": request_id[:128]},
        traceback=stack,
        fingerprint=_fingerprint("auto", error, method, route, stack),
    )
    # The failed request may have left its transaction unusable.
    async with async_session_maker() as session:
        return await _save_transaction(session, report)


async def triage(session: AsyncSession, redis: Redis, report_id: UUID) -> None:
    if not settings.BUG_TRIAGE_ENABLED or not settings.BUG_TRIAGE_DAILY_CAP:
        return
    provider = AIService()
    model = provider.model
    if model is None or not provider.using_gateway:
        return
    report = await bug_report.get(session, report_id)
    if report is None or report.status != "new":
        return
    key = f"bug-triage:{utcnow().date()}"
    count = await increment_expiring_counter(redis, key, 86400)
    if count > settings.BUG_TRIAGE_DAILY_CAP:
        return

    instructions, _, _ = await get_instructions(session, "bug_triage")
    # Exclude reporter identity, client diagnostics and correlation IDs from the provider request.
    description = re.sub(r"(?i)\b(bearer|password|token|api[_-]?key)[\s:=]+\S+", "[redacted]", report.description)
    prompt = json.dumps({"description": description, "stack": report.traceback})
    await session.commit()  # release the connection during the external call
    agent = Agent(model, output_type=BugTriage, instructions=instructions)
    result = await agent.run(prompt)
    report.triage = result.output.model_dump(mode="json")
    report.status = "triaged"
    await session.commit()
