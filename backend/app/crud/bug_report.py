from uuid import UUID

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.models.bug_report import BugReport
from app.utils.time import utcnow


async def record(session: AsyncSession, report: BugReport) -> bool:
    """One atomic upsert. Only the insert returns the freshly generated UUID."""
    statement = (
        insert(BugReport)
        .values(**report.model_dump())
        .on_conflict_do_update(
            index_elements=["fingerprint"],
            set_={"occurrences": BugReport.occurrences + 1, "updated_at": utcnow()},
        )
        .returning(col(BugReport.id))
    )
    return (await session.execute(statement)).scalar_one() == report.id


async def get(session: AsyncSession, report_id: UUID) -> BugReport | None:
    return await session.get(BugReport, report_id)
