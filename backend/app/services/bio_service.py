"""Living biographies — structured entries compiled into Dweller.bio.

``bio_entries`` is the structured narrative the dossier renders; ``Dweller.bio``
is the plain-text cache read by prompts, chat context, and older surfaces.
Template entries render first, later life events follow chronologically.
"""

import logging
from typing import Any, Protocol
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.models.dweller import BIO_MAX_CHARS, Dweller
from app.schemas.dweller import DwellerUpdate
from app.services.chat.guardrail import screen_input
from app.utils.exceptions import ContentNoChangeException, ValidationException
from app.utils.serialize import serialize_naive_utc_datetime
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


class BioEntryOwner(Protocol):
    """Shape carrying a plain-text bio and its structured entries."""

    bio: str | None
    bio_entries: list[dict[str, Any]]


BIO_ENTRY_CAP = 12
BIO_MIN_ENTRY_CHARS = 8

# Single authority for how entry sources group into dossier sections; the frontend mirrors these keys for labels and
# falls back for anything unknown.
BIO_SECTIONS: dict[str, tuple[str, ...]] = {
    "origin": ("template", "legacy"),
    "service": ("hazard",),
    "exploration": ("exploration",),
    "family": ("family",),
    "dialogue": ("dialogue",),
}
BIO_ENTRY_SOURCES = tuple(source for sources in BIO_SECTIONS.values() for source in sources)
BIO_ORIGIN_SOURCES = BIO_SECTIONS["origin"]


def make_entry(source: str, text: str, ref: dict[str, Any] | None = None) -> dict[str, Any]:
    """Build one timestamped bio entry; raises on unknown sources."""
    if source not in BIO_ENTRY_SOURCES:
        msg = f"Unknown bio entry source: {source}"
        raise ValueError(msg)
    return {
        "source": source,
        "text": text,
        "ref": ref or {},
        "created_at": serialize_naive_utc_datetime(utcnow()),
    }


def truncate_bio(text: str, limit: int = BIO_MAX_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[: limit - 3] + "..."


def cap_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep the newest entries, never dropping the origin story."""
    if len(entries) <= BIO_ENTRY_CAP:
        return list(entries)
    protected = [entry for entry in entries if entry.get("source") in BIO_ORIGIN_SOURCES]
    rest = [entry for entry in entries if entry.get("source") not in BIO_ORIGIN_SOURCES]
    keep = BIO_ENTRY_CAP - len(protected)
    return protected + rest[-keep:] if keep > 0 else protected[:BIO_ENTRY_CAP]


def compile_bio(entries: list[dict[str, Any]]) -> str:
    """Render entries to bio text: origin first, then life events in order."""
    remaining = cap_entries(entries)
    while True:
        ordered = [entry for entry in remaining if entry.get("source") in BIO_ORIGIN_SOURCES]
        ordered += [entry for entry in remaining if entry.get("source") not in BIO_ORIGIN_SOURCES]
        text = " ".join(entry.get("text", "") for entry in ordered if entry.get("text"))
        if len(text) <= BIO_MAX_CHARS:
            return text
        victim = next(
            (entry for entry in remaining if entry.get("source") not in BIO_ORIGIN_SOURCES),
            None,
        )
        if victim is None:
            return truncate_bio(text)
        remaining = [entry for entry in remaining if entry is not victim]


class BioService:
    """Append-only bio entries with the rendered bio recompiled on every write."""

    @staticmethod
    def with_entry(
        dweller: BioEntryOwner,
        source: str,
        text: str,
        ref: dict[str, Any] | None = None,
    ) -> list[dict[str, Any]]:
        """Return the entry list with one appended, wrapping pre-entries bio text once."""
        entries = list(dweller.bio_entries or [])
        if not entries and dweller.bio:
            entries.append(make_entry("legacy", dweller.bio))
        entries.append(make_entry(source, text, ref))
        return cap_entries(entries)

    @staticmethod
    def origin_text(dweller: BioEntryOwner) -> str:
        """The current origin story, falling back to the rendered bio."""
        for entry in dweller.bio_entries or []:
            if entry.get("source") in BIO_ORIGIN_SOURCES:
                return str(entry.get("text") or "")
        return dweller.bio or ""

    @staticmethod
    def with_origin(dweller: BioEntryOwner, text: str) -> list[dict[str, Any]]:
        """Rewrite the origin story, preserving every life entry and its metadata."""
        existing = list(dweller.bio_entries or [])
        origin = next((entry for entry in existing if entry.get("source") in BIO_ORIGIN_SOURCES), None)
        source = str(origin.get("source")) if origin else "template"
        rest = [entry for entry in existing if entry.get("source") not in BIO_ORIGIN_SOURCES]
        return cap_entries([make_entry(source, text), *rest])

    @staticmethod
    async def _persist(
        db_session: AsyncSession, dweller_id: UUID, entries: list[dict[str, Any]], *, commit: bool = True
    ) -> Dweller:
        return await crud.dweller.update(
            db_session,
            dweller_id,
            DwellerUpdate(bio=compile_bio(entries), bio_entries=entries),
            commit=commit,
        )

    async def append_entry(
        self,
        db_session: AsyncSession,
        dweller_id: UUID,
        source: str,
        text: str,
        ref: dict[str, Any] | None = None,
        *,
        commit: bool = True,
    ) -> Dweller:
        """Append one entry and recompile the rendered bio; ``commit=False`` stages it."""
        normalized = text.strip()
        if len(normalized) < BIO_MIN_ENTRY_CHARS:
            raise ValidationException(f"Biography entries need at least {BIO_MIN_ENTRY_CHARS} characters")
        dweller = await crud.dweller.get(db_session, dweller_id)
        if source == "dialogue" and self.has_dialogue_entry(dweller, normalized):
            raise ContentNoChangeException(detail="That detail is already in the biography")
        return await self._persist(
            db_session, dweller_id, self.with_entry(dweller, source, normalized, ref), commit=commit
        )

    async def append_player_entry(
        self,
        db_session: AsyncSession,
        dweller_id: UUID,
        text: str,
        *,
        user_id: UUID,
    ) -> Dweller:
        """Append a player-confirmed conversation detail after screening it as prompt material.

        The rendered bio becomes the chat prompt's ``<bio>`` block, so the same guardrail that
        judges a chat message judges this text before it is stored.
        """
        # The endpoint takes free player text, so the age comes from the stored dweller - not from an
        # upstream chat message that may never have existed.
        dweller = await crud.dweller.get(db_session, dweller_id)
        verdict = await screen_input(
            db_session,
            user_id=user_id,
            text=text,
            age_group=dweller.age_group if dweller is not None else None,
            kind="dweller bio addendum",
        )
        if verdict.blocked:
            raise ValidationException(detail=verdict.reason or "Biography entry blocked by content screening.")
        return await self.append_entry(db_session, dweller_id, "dialogue", text, ref={"source": "chat"})

    def add_entry(
        self,
        dweller: BioEntryOwner,
        source: str,
        text: str,
        ref: dict[str, Any] | None = None,
    ) -> None:
        """Stage one entry on a dweller the caller already holds, touching no session.

        For callers inside a tick: refetching and refreshing the row would expire
        the relationships that round has eagerly loaded.
        """
        normalized = text.strip()
        if len(normalized) < BIO_MIN_ENTRY_CHARS:
            raise ValidationException(f"Biography entries need at least {BIO_MIN_ENTRY_CHARS} characters")
        dweller.bio_entries = self.with_entry(dweller, source, normalized, ref)
        dweller.bio = compile_bio(dweller.bio_entries)

    @staticmethod
    def has_dialogue_entry(dweller: BioEntryOwner, text: str) -> bool:
        candidate = text.strip().lower()
        return any(
            entry.get("source") == "dialogue" and str(entry.get("text") or "").strip().lower() == candidate
            for entry in dweller.bio_entries or []
        )

    async def record_visit(self, db_session: AsyncSession, dweller_id: UUID, place_name: str) -> Dweller:
        """Record a first visit to a place; repeat visits are a no-op."""
        dweller = await crud.dweller.get(db_session, dweller_id)
        for entry in dweller.bio_entries or []:
            if entry.get("source") == "exploration" and (entry.get("ref") or {}).get("place") == place_name:
                return dweller
        entries = self.with_entry(dweller, "exploration", f"Visited {place_name}.", {"place": place_name})
        return await self._persist(db_session, dweller_id, entries)


bio_service = BioService()
