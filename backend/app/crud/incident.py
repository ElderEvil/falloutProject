"""CRUD operations for Incident model."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import update
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import IncidentStatus, IncidentType
from app.models.incident import Incident
from app.models.incident_event import IncidentEvent
from app.models.team import COMMITTED_MEMBER_STATUSES, Team, TeamMember


class CRUDIncident:
    """CRUD operations for incident management."""

    @staticmethod
    async def create(
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        room_id: UUID,
        incident_type: IncidentType,
        difficulty: int,
        duration: int = 60,
        commit: bool = True,
    ) -> Incident:
        """Create a new incident."""
        incident = Incident(
            vault_id=vault_id,
            room_id=room_id,
            type=incident_type,
            difficulty=difficulty,
            duration=duration,
            rooms_affected=[str(room_id)],
        )
        db_session.add(incident)
        if commit:
            await db_session.commit()
            await db_session.refresh(incident)
        else:
            await db_session.flush()
        return incident

    @staticmethod
    async def get(db_session: AsyncSession, incident_id: UUID) -> Incident | None:
        """Get incident by ID."""
        query = select(Incident).where(Incident.id == incident_id)
        result = await db_session.execute(query)
        return result.scalar_one_or_none()

    @staticmethod
    async def get_for_update(db_session: AsyncSession, incident_id: UUID) -> Incident | None:
        """One incident locked FOR UPDATE (overflow claiming serialization).

        populate_existing forces a refresh even when already in the identity map, so a caller
        that loaded the incident earlier sees current committed state under the lock.
        """
        result = await db_session.execute(
            select(Incident)
            .where(Incident.id == incident_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    @staticmethod
    async def get_active_by_vault(
        db_session: AsyncSession, vault_id: UUID, *, started_only: bool = False
    ) -> list[Incident]:
        """Get all active incidents for a vault."""
        query = select(Incident).where(
            (Incident.vault_id == vault_id) & (Incident.status.in_([IncidentStatus.ACTIVE, IncidentStatus.SPREADING]))
        )
        if started_only:
            pending = (
                select(IncidentEvent.id)
                .where(IncidentEvent.incident_id == Incident.id, IncidentEvent.kind == "pending")
                .exists()
            )
            query = query.where(~pending)
        result = await db_session.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def get_pending_responder_returns(db_session: AsyncSession, vault_id: UUID) -> list[Incident]:
        """Finished incidents whose manual or automatic responders still need to return."""
        statement = (
            select(Incident)
            .join(Team, col(Team.incident_id) == col(Incident.id))
            .join(TeamMember, col(TeamMember.team_id) == col(Team.id))
            .where(
                Incident.vault_id == vault_id,
                col(Incident.status).in_([IncidentStatus.RESOLVED, IncidentStatus.FAILED]),
                col(TeamMember.status).in_(COMMITTED_MEMBER_STATUSES),
            )
            .distinct()
        )
        return list((await db_session.execute(statement)).scalars().all())

    @staticmethod
    async def get_resolved_by_vault(db_session: AsyncSession, vault_id: UUID) -> list[Incident]:
        """Resolved incidents for a vault, most recent first."""
        query = (
            select(Incident)
            .where(Incident.vault_id == vault_id)
            .where(Incident.status == IncidentStatus.RESOLVED)
            .order_by(col(Incident.end_time).desc())
        )
        result = await db_session.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def get_latest_of_type(
        db_session: AsyncSession, vault_id: UUID, incident_type: IncidentType
    ) -> Incident | None:
        """Most recent incident of one type for a vault, any status."""
        query = (
            select(Incident)
            .where(col(Incident.vault_id) == vault_id, col(Incident.type) == incident_type)
            .order_by(col(Incident.start_time).desc())
            .limit(1)
        )
        result = await db_session.execute(query)
        return result.scalars().first()

    @staticmethod
    async def get_by_room(db_session: AsyncSession, room_id: UUID) -> list[Incident]:
        """Get active incidents in a specific room."""
        query = select(Incident).where(
            (Incident.room_id == room_id) & (Incident.status.in_([IncidentStatus.ACTIVE, IncidentStatus.SPREADING]))
        )
        result = await db_session.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def move_to_room(db_session: AsyncSession, from_room_ids: list[UUID], to_room_id: UUID) -> None:
        """Stage a new room for these rooms' incidents: deleting a room deletes its fights, held loot and teams."""
        await db_session.execute(
            update(Incident).where(col(Incident.room_id).in_(from_room_ids)).values(room_id=to_room_id)
        )

    @staticmethod
    async def get_rooms_with_active_incidents(db_session: AsyncSession, vault_id: UUID) -> set[UUID]:
        """Get set of room IDs that have active incidents."""
        query = select(Incident.room_id).where(
            (Incident.vault_id == vault_id) & (Incident.status.in_([IncidentStatus.ACTIVE, IncidentStatus.SPREADING]))
        )
        result = await db_session.execute(query)
        return set(result.scalars().all())

    @staticmethod
    async def resolve(db_session: AsyncSession, incident_id: UUID, success: bool = True) -> Incident | None:
        """Resolve an incident."""
        incident = await CRUDIncident.get(db_session, incident_id)
        if incident:
            incident.resolve(success=success)
            db_session.add(incident)
            await db_session.commit()
            await db_session.refresh(incident)
        return incident

    @staticmethod
    async def spread_to_room(db_session: AsyncSession, incident_id: UUID, new_room_id: UUID) -> Incident | None:
        """Mark incident as spreading to a new room."""
        incident = await CRUDIncident.get(db_session, incident_id)
        if incident:
            incident.spread_to_room(str(new_room_id))
            db_session.add(incident)
            await db_session.commit()
            await db_session.refresh(incident)
        return incident

    @staticmethod
    async def remove(db_session: AsyncSession, incident_id: UUID, *, commit: bool = True) -> bool:
        """Delete an incident."""
        incident = await CRUDIncident.get(db_session, incident_id)
        if incident:
            await db_session.delete(incident)
            if commit:
                await db_session.commit()
            else:
                await db_session.flush()
            return True
        return False

    @staticmethod
    async def get_resolved_before(
        db_session: AsyncSession,
        statuses: list[IncidentStatus],
        cutoff: datetime,
        limit: int,
    ) -> list[Incident]:
        """Resolved incidents that ended before the cutoff, oldest batch first."""
        query = (
            select(Incident)
            .where(col(Incident.status).in_(statuses))
            .where(col(Incident.end_time).is_not(None))
            .where(col(Incident.end_time) <= cutoff)
            .order_by(col(Incident.end_time).asc())
            .limit(limit)
        )
        result = await db_session.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def get_recent_events(db_session: AsyncSession, incident_id: UUID, limit: int = 40) -> list[IncidentEvent]:
        """Recent events of an incident, newest first."""
        query = (
            select(IncidentEvent)
            .where(IncidentEvent.incident_id == incident_id)
            .order_by(IncidentEvent.created_at.desc())
            .limit(limit)
        )
        result = await db_session.execute(query)
        return list(result.scalars().all())

    @staticmethod
    async def get_pending_event(db_session: AsyncSession, incident_id: UUID) -> IncidentEvent | None:
        """The incident's reserved-activation event, if it has not been published yet."""
        query = (
            select(IncidentEvent)
            .where(IncidentEvent.incident_id == incident_id, IncidentEvent.kind == "pending")
            .order_by(IncidentEvent.created_at.asc())
            .limit(1)
        )
        result = await db_session.execute(query)
        return result.scalars().first()

    @staticmethod
    async def remove_all_by_vault(db_session: AsyncSession, vault_id: UUID, *, commit: bool = True) -> int:
        """Delete all incidents for a vault."""
        query = select(Incident).where(Incident.vault_id == vault_id)
        result = await db_session.execute(query)
        incidents = list(result.scalars().all())
        count = len(incidents)
        for incident in incidents:
            await db_session.delete(incident)
        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        return count


incident_crud = CRUDIncident()
