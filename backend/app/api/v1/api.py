"""API v1 router configuration."""

from fastapi import APIRouter

from app.api.v1.endpoints import (
    ai_settings,
    arena,
    auth,
    bug_reports,
    caravan,
    chat,
    combat_zone,
    crafting,
    dweller,
    email,
    envoy,
    exploration,
    game_control,
    hazard_team,
    junk,
    notifications,
    oauth,
    objective,
    outfit,
    overseer,
    pet,
    petition,
    pregnancy,
    pvp_raids,
    quest,
    radio,
    radio_news,
    relationship,
    room,
    storage,
    stream,
    system,
    training,
    user,
    vault,
    weapon,
    websocket,
    world_event,
)
from app.api.v1.endpoints import map as map_endpoints

api_router = APIRouter()

api_router.include_router(system.router)
api_router.include_router(auth.router)
api_router.include_router(bug_reports.router)
api_router.include_router(caravan.router)
api_router.include_router(oauth.router)
api_router.include_router(ai_settings.router)
api_router.include_router(chat.router)
api_router.include_router(hazard_team.router)
api_router.include_router(crafting.router)
api_router.include_router(email.router)
api_router.include_router(dweller.router)
api_router.include_router(exploration.router)
api_router.include_router(game_control.router)
api_router.include_router(junk.router)
api_router.include_router(map_endpoints.router)
api_router.include_router(notifications.router)
api_router.include_router(objective.router)
api_router.include_router(outfit.router)
api_router.include_router(pet.router)
api_router.include_router(petition.router)
api_router.include_router(overseer.router)
api_router.include_router(pregnancy.router)
api_router.include_router(quest.router)
api_router.include_router(arena.router)
api_router.include_router(combat_zone.router)
api_router.include_router(radio.router)
api_router.include_router(radio_news.router)
api_router.include_router(relationship.router)
api_router.include_router(room.router)
api_router.include_router(storage.router)
api_router.include_router(stream.router)
api_router.include_router(training.router)
api_router.include_router(user.router)
api_router.include_router(vault.router)
api_router.include_router(weapon.router)
api_router.include_router(world_event.router)
api_router.include_router(envoy.router)
api_router.include_router(pvp_raids.router)
api_router.include_router(websocket.router, tags=["WebSocket"])
