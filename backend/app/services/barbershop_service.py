"""Barbershop availability, appearance changes, and portrait/AI gates."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app import crud
from app.core.enums import AgeGroupEnum
from app.core.game_config import game_config
from app.crud.vault import vault as vault_crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.options.races import RaceOption, passes_as_human, race_of, state_of_being_of
from app.schemas.barbershop import BarbershopChangeRequest, BarbershopChangeResponse, BarbershopStatus
from app.schemas.dweller import DwellerUpdate
from app.services.vault_service import vault_service
from app.utils.dweller_assets import (
    HAIR_CUTS,
    HAIR_DYES,
    HUMAN_PORTRAIT_HAIR_COLORS,
    HUMAN_PORTRAIT_SKIN_TONES,
    is_default_dweller_image,
    portrait_skin,
    supports_hair_cut,
)
from app.utils.exceptions import (
    AccessDeniedException,
    BarbershopRequiredException,
    ContentNoChangeException,
    ResourceNotFoundException,
    ValidationException,
    ensure_found,
)
from app.utils.legendary_dweller_assets import legendary_hair_portrait

if TYPE_CHECKING:
    from uuid import UUID

    from sqlmodel.ext.asyncio.session import AsyncSession

    from app.models.room import Room

BARBERSHOP_ROOM_NAME = "Barbershop"


class BarbershopService:
    """Gate appearance work behind a built, staffed Barbershop."""

    @staticmethod
    def _is_barbershop(room: Room) -> bool:
        return room.name.casefold() == BARBERSHOP_ROOM_NAME.casefold()

    async def _barbershop_rooms(self, db_session: AsyncSession, vault_id: UUID) -> list[Room]:
        rooms = await crud.room.get_all_by_vault(db_session, vault_id)
        return [room for room in rooms if self._is_barbershop(room)]

    async def _is_staffed(self, db_session: AsyncSession, room: Room | None) -> bool:
        return room is not None and await crud.dweller.count_in_room(db_session, room.id) > 0

    async def get_status(
        self, db_session: AsyncSession, vault_id: UUID, *, room: Room | None = None
    ) -> BarbershopStatus:
        """Return availability, fee, caps, and the preset swatches for a vault."""
        vault = await crud.vault.get(db_session, vault_id)
        vault = ensure_found(vault, Vault, identifier=vault_id)

        rooms = await self._barbershop_rooms(db_session, vault_id)
        if room is None:
            staffed_room = None
            for candidate in rooms:
                if await self._is_staffed(db_session, candidate):
                    staffed_room = candidate
                    break
            room = staffed_room or (rooms[0] if rooms else None)
        if room is not None and (room.vault_id != vault_id or not self._is_barbershop(room)):
            raise ValidationException(detail="This room is not a Barbershop.")

        return BarbershopStatus(
            room_id=room.id if room is not None else None,
            built=room is not None,
            staffed=await self._is_staffed(db_session, room),
            fee=game_config.barbershop.skin_change_cost + game_config.barbershop.hair_change_cost,
            skin_fee=game_config.barbershop.skin_change_cost,
            hair_fee=game_config.barbershop.hair_change_cost,
            dye_surcharge=game_config.barbershop.dye_surcharge,
            vault_caps=vault.bottle_caps,
            skin_tones=list(HUMAN_PORTRAIT_SKIN_TONES),
            hair_colors=[color.casefold() for color in HUMAN_PORTRAIT_HAIR_COLORS],
        )

    async def get_status_for_room(self, db_session: AsyncSession, room: Room) -> BarbershopStatus:
        """Return status for the room-scoped Barbershop endpoint."""
        if not self._is_barbershop(room):
            raise ValidationException(detail="This room is not a Barbershop.")
        return await self.get_status(db_session, room.vault_id, room=room)

    async def require_available(self, db_session: AsyncSession, vault_id: UUID) -> Room:
        """Require at least one built and staffed Barbershop in the vault."""
        rooms = await self._barbershop_rooms(db_session, vault_id)
        if not rooms:
            raise BarbershopRequiredException(
                detail="Build a Barbershop before changing appearance or regenerating portraits."
            )
        for candidate in rooms:
            if await self._is_staffed(db_session, candidate):
                return candidate
        raise BarbershopRequiredException(detail="Assign at least one dweller to the Barbershop first.")

    async def require_available_for_dweller(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller:
        """Require a staffed Barbershop in the dweller's vault."""
        dweller = await crud.dweller.get(db_session, dweller_id)
        if dweller is None or dweller.vault_id is None:
            raise ResourceNotFoundException(model=Dweller, identifier=dweller_id)
        await self.require_available(db_session, dweller.vault_id)
        return dweller

    @staticmethod
    def _canonical(value: str, choices: tuple[str, ...], label: str) -> str:
        folded = value.strip().casefold()
        for choice in choices:
            if choice.casefold() == folded:
                return choice
        raise ValidationException(detail=f"Choose a valid {label}: {', '.join(choices)}.")

    @staticmethod
    def _visual_attributes_changed(current: dict[str, Any], incoming: Any) -> bool:
        if hasattr(incoming, "model_dump"):
            incoming = incoming.model_dump(exclude_unset=True)
        if incoming is None:
            return bool(current)
        if not isinstance(incoming, dict):
            return True
        return any(current.get(key) != value for key, value in incoming.items())

    async def ensure_can_edit_appearance(
        self, db_session: AsyncSession, dweller_id: UUID, data: dict[str, Any]
    ) -> None:
        """Gate a generic dweller update only when it changes appearance or portrait fields."""
        dweller = await crud.dweller.get(db_session, dweller_id)
        if dweller is None or dweller.vault_id is None:
            raise ResourceNotFoundException(model=Dweller, identifier=dweller_id)

        changed = False
        if "visual_attributes" in data:
            changed = self._visual_attributes_changed(dweller.visual_attributes or {}, data["visual_attributes"])
        if not changed and "image_url" in data and data["image_url"] != dweller.image_url:
            changed = True
        if not changed and "thumbnail_url" in data and data["thumbnail_url"] != dweller.thumbnail_url:
            changed = True
        if changed:
            await self.require_available(db_session, dweller.vault_id)

    async def change_appearance(
        self,
        db_session: AsyncSession,
        *,
        room: Room,
        dweller_id: UUID,
        request: BarbershopChangeRequest,
    ) -> BarbershopChangeResponse:
        """Apply a preset skin/hair change, deducting the fee in one transaction."""
        if not self._is_barbershop(room):
            raise ValidationException(detail="This room is not a Barbershop.")

        vault_id = ensure_found(room.vault_id, Vault, identifier=room.id)
        vault = ensure_found(await vault_crud.get_for_update(db_session, vault_id), Vault, identifier=vault_id)
        dweller = await crud.dweller.get_for_update(db_session, dweller_id)
        dweller = ensure_found(dweller, Dweller, identifier=dweller_id)
        if dweller.vault_id != room.vault_id:
            raise AccessDeniedException(detail="Dweller does not belong to this vault.")
        if not dweller.is_mature:
            raise ValidationException(detail="Only adult or elder dwellers can use the Barbershop.")
        if dweller.is_dead or dweller.is_deleted:
            raise ValidationException(detail="This dweller cannot use the Barbershop right now.")
        race = race_of(dweller)
        if race not in (None, RaceOption.HUMAN) and not passes_as_human(race, state_of_being_of(dweller)):
            raise ValidationException(detail="Only human or Gen-3 synth dwellers can use the Barbershop.")

        skin_tone = self._canonical(request.skin_tone, HUMAN_PORTRAIT_SKIN_TONES, "skin tone")
        hair_color = self._canonical(request.hair_color, HUMAN_PORTRAIT_HAIR_COLORS, "hair color").casefold()

        current = dweller.visual_attributes or {}
        current_skin = current.get("skin_tone")
        current_hair = current.get("hair_color")
        skin_changed = portrait_skin(current_skin) != skin_tone.casefold()
        # Match the studio's display defaults without charging for an unset color.
        displayed_hair = str(current_hair or "").strip().casefold()
        if dweller.age_group == AgeGroupEnum.ELDER:
            displayed_hair = "gray"
        elif displayed_hair not in {color.casefold() for color in HUMAN_PORTRAIT_HAIR_COLORS}:
            displayed_hair = "brown"
        hair_changed = displayed_hair != hair_color
        custom_art = (dweller.image_url and not is_default_dweller_image(dweller.image_url)) or (
            dweller.thumbnail_url and not is_default_dweller_image(dweller.thumbnail_url)
        )
        replacement = (
            legendary_hair_portrait(dweller.image_url, hair_color, request.hair_cut, tint=bool(request.tint_hair))
            if dweller.image_url == dweller.thumbnail_url
            else None
        )
        old_cut = current.get("hair_style") if not custom_art and current.get("hair_style") in HAIR_CUTS else "none"
        cut = request.hair_cut or ("none" if hair_changed else old_cut)
        if request.tint_hair and (not replacement or dweller.age_group != AgeGroupEnum.ADULT):
            raise ValidationException(detail="This portrait does not support that hair tint.")
        if hair_color in HAIR_DYES and (dweller.age_group != AgeGroupEnum.ADULT or (custom_art and not replacement)):
            raise ValidationException(detail="This portrait does not support gradient dyes.")
        available_cut = bool(replacement) if custom_art else supports_hair_cut(cut, dweller.gender.value.lower())
        if request.hair_cut in HAIR_CUTS and (
            not available_cut or dweller.age_group != AgeGroupEnum.ADULT or hair_color in HAIR_DYES
        ):
            raise ValidationException(detail="This portrait or hair color does not support that cut.")
        hair_changed = (
            hair_changed
            or (not custom_art and cut != old_cut)
            or (replacement is not None and replacement != dweller.image_url)
        )
        if not skin_changed and not hair_changed:
            raise ContentNoChangeException(detail="The dweller already has that appearance.")

        if not await self._is_staffed(db_session, room):
            raise BarbershopRequiredException(detail="Assign at least one dweller to this Barbershop first.")

        fee = (game_config.barbershop.skin_change_cost if skin_changed else 0) + (
            game_config.barbershop.hair_change_cost if hair_changed else 0
        )
        if hair_changed and hair_color in HAIR_DYES:
            fee += game_config.barbershop.dye_surcharge
        remaining_caps = vault.bottle_caps - fee

        try:
            await vault_service.withdraw_caps(
                db_session=db_session,
                vault_obj=vault,
                amount=fee,
                commit=False,
            )
            attributes = dict(current)
            attributes["skin_tone"] = skin_tone
            attributes["hair_color"] = hair_color
            if not custom_art and (old_cut != cut or race == RaceOption.SYNTH):
                attributes["hair_style"] = cut
            update = DwellerUpdate(visual_attributes=attributes)
            if replacement:
                update.image_url = update.thumbnail_url = replacement
            await crud.dweller.update(
                db_session,
                dweller.id,
                update,
                commit=False,
            )
            await db_session.commit()
        except Exception:
            await db_session.rollback()
            raise

        updated = await crud.dweller.get_full_info(db_session, dweller.id)
        return BarbershopChangeResponse(
            dweller=updated,
            portrait_updated=not custom_art or (replacement is not None and hair_changed),
            fee=fee,
            remaining_caps=remaining_caps,
        )


barbershop_service = BarbershopService()
