from contextlib import ExitStack, asynccontextmanager, contextmanager
from datetime import timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy import event
from sqlmodel import select

from app import crud
from app.core.enums import WorldEventStatus
from app.core.game_config import game_config
from app.crud.broadcast import create_broadcast
from app.models.broadcast import Broadcast
from app.services import broadcast_service
from app.services import world_event_service as world_event_service_module
from app.services.broadcast_service import (
    MAX_REGENERATIONS_PER_DAY,
    get_or_create_daily,
    regenerate,
    vault_stats_from_db,
)
from app.services.catalog_service import load_world_weeks
from app.utils.exceptions import (
    BroadcastRateLimitException,
    RadioRoomRequiredException,
    ResourceConflictException,
    TTSProviderException,
)
from app.utils.time import utcnow

VAULT_DATA = {
    "number": 1,
    "population": 10,
    "population_max": 20,
    "bottle_caps": 500,
    "happiness": 70,
    "power": 50,
    "power_max": 100,
    "food": 50,
    "food_max": 100,
    "water": 50,
    "water_max": 100,
}


def _tts(enabled: bool, *, error: Exception | None = None, audio: bytes = b"audio") -> MagicMock:
    service = MagicMock()
    service.is_enabled = enabled
    service.generate_speech = AsyncMock(side_effect=error) if error else AsyncMock(return_value=audio)
    return service


def _storage(url: str = "https://cdn/audio.mp3") -> MagicMock:
    client = MagicMock()
    client.upload_file.return_value = url
    client.public_url.return_value = url
    client.delete_file.return_value = True
    return client


@contextmanager
def _pipeline(*, openrouter: MagicMock | None = None, elevenlabs: MagicMock | None = None, storage=None):
    with ExitStack() as stack:
        for name, service in (
            ("get_openrouter_tts_service", openrouter),
            ("get_elevenlabs_tts_service", elevenlabs),
        ):
            fallback = _tts(enabled=False)
            stack.enter_context(patch.object(broadcast_service, name, return_value=service or fallback))
        stack.enter_context(patch.object(broadcast_service, "get_storage_client", return_value=storage))
        stack.enter_context(patch("app.services.broadcast_service.shutil.which", return_value=None))
        yield


async def _daily_row(db, vault, audio_key: str | None = None, *, days_ago: int = 0) -> Broadcast:
    row = await create_broadcast(db, vault_id=vault.id, title="Old", script="Old script", audio_key=audio_key)
    row.created_at = utcnow() - timedelta(days=days_ago)
    await db.commit()
    return row


@asynccontextmanager
async def _fail_sql(async_session, predicate, message: str):
    connection = (await async_session.connection()).sync_connection

    def hook(_conn, _cursor, statement, _parameters, _context, _many):
        if predicate(statement):
            raise RuntimeError(message)

    event.listen(connection, "before_cursor_execute", hook)
    try:
        yield
    finally:
        event.remove(connection, "before_cursor_execute", hook)


def _selects_vault(statement: str) -> bool:
    normalized = statement.lower()
    return normalized.startswith("select") and "from vault" in normalized and "where vault.id" in normalized


def _selects_broadcast(statement: str) -> bool:
    normalized = statement.lower()
    return normalized.startswith("select") and "from broadcast" in normalized and "where broadcast.id" in normalized


async def test_daily_broadcast_created_once(async_session, vault, radio_room):
    with _pipeline():
        first = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
        second = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    rows = (await async_session.exec(select(Broadcast))).all()
    assert ((first.id, len(rows)), rows[0].trigger) == ((second.id, 1), "daily")


async def test_daily_broadcast_airs_on_the_founding_day(async_session, vault, radio_room):
    vault.created_at = utcnow()
    async_session.add(vault)
    await async_session.commit()

    with _pipeline():
        result = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)

    rows = (await async_session.exec(select(Broadcast))).all()
    assert result is not None
    assert (result.trigger, len(rows)) == ("daily", 1)


async def test_daily_broadcast_airs_for_an_older_vault(async_session, vault, radio_room):
    vault.created_at = utcnow() - timedelta(days=1)
    async_session.add(vault)
    await async_session.commit()

    with _pipeline():
        result = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)

    assert result.trigger == "daily"


async def test_regenerate_on_the_founding_day_is_limited_only_by_the_rate_limit(async_session, vault, radio_room):
    vault.created_at = utcnow()
    async_session.add(vault)
    await async_session.commit()

    with _pipeline():
        for _ in range(MAX_REGENERATIONS_PER_DAY):
            result = await regenerate(async_session, vault.id, vault_data=VAULT_DATA)
            assert result.trigger == "manual"
        with pytest.raises(BroadcastRateLimitException):
            await regenerate(async_session, vault.id, vault_data=VAULT_DATA)

    rows = (await async_session.exec(select(Broadcast))).all()
    assert len(rows) == MAX_REGENERATIONS_PER_DAY


async def test_daily_broadcast_without_explicit_context_uses_vault_stats(async_session, vault, radio_room):
    with _pipeline():
        result = await get_or_create_daily(async_session, vault.id)
    assert f"Vault {vault.number}" in result.script
    assert f"{vault.bottle_caps:,}" in result.script
    assert "Vault the vault" not in result.script


async def _prepared_script(async_session, vault) -> str:
    with _pipeline():
        _, script, _, _ = await broadcast_service._prepare(
            async_session,
            vault.id,
            VAULT_DATA,
            recent_notifications=None,
            gender_counts=None,
            today=broadcast_service._utc_today(),
        )
    return script


async def test_prepared_script_reports_a_wounded_dweller(async_session, vault, radio_room, dweller):
    dweller.health = 1
    dweller.max_health = 100
    dweller.radiation = 0
    await async_session.commit()

    script = await _prepared_script(async_session, vault)

    assert "1 dweller is recovering from wounds" in script


async def test_prepared_script_has_no_medbay_segment_when_everyone_is_healthy(
    async_session, vault, radio_room, dweller
):
    dweller.health = 100
    dweller.max_health = 100
    dweller.radiation = 0
    await async_session.commit()

    script = await _prepared_script(async_session, vault)

    assert "medbay" not in script.lower()


async def test_prepared_script_announces_the_running_world_week(async_session, vault, radio_room, monkeypatch):
    monkeypatch.setattr(game_config.features, "world_events", True)
    week = load_world_weeks()["RAIDER_WEEK"]
    row = world_event_service_module._week_row(week, utcnow() - timedelta(days=1))
    row.status = WorldEventStatus.ACTIVE
    async_session.add(row)
    await async_session.commit()

    assert week.title in await _prepared_script(async_session, vault)


async def test_regenerate_creates_manual_rows_and_enforces_cap(async_session, vault, radio_room):
    with _pipeline():
        for _ in range(MAX_REGENERATIONS_PER_DAY):
            result = await regenerate(async_session, vault.id, vault_data=VAULT_DATA)
            assert result.trigger == "manual"
        with pytest.raises(BroadcastRateLimitException):
            await regenerate(async_session, vault.id, vault_data=VAULT_DATA)
    rows = (await async_session.exec(select(Broadcast))).all()
    assert len(rows) == MAX_REGENERATIONS_PER_DAY


async def test_tts_failure_falls_back_to_script_only(async_session, vault, radio_room):
    with _pipeline(openrouter=_tts(enabled=True, error=TTSProviderException("down"))):
        result = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    assert result.audio_url is None
    assert result.script


async def test_elevenlabs_fallback_uploads_audio(async_session, vault, radio_room):
    client = _storage()
    with _pipeline(
        openrouter=_tts(enabled=True, error=TTSProviderException("down")),
        elevenlabs=_tts(enabled=True, audio=b"mp3"),
        storage=client,
    ):
        result = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    assert result.audio_url == "https://cdn/audio.mp3"
    client.upload_file.assert_called_once()
    assert client.upload_file.call_args.kwargs["bucket_name"] == broadcast_service.BROADCAST_AUDIO_BUCKET


async def test_cached_audio_url_resolves_public_url(async_session, vault, radio_room):
    await _daily_row(async_session, vault, "broadcasts/old.mp3")
    client = _storage("https://cdn/broadcasts/old.mp3")
    with _pipeline(storage=client):
        result = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    assert result.audio_url == "https://cdn/broadcasts/old.mp3"
    client.public_url.assert_called_with(
        file_name="broadcasts/old.mp3", bucket_name=broadcast_service.BROADCAST_AUDIO_BUCKET
    )


async def test_superseded_audio_is_deleted_on_regenerate(async_session, vault, radio_room):
    await _daily_row(async_session, vault, "broadcasts/old.mp3")
    client = _storage()
    with _pipeline(openrouter=_tts(enabled=True, audio=b"wav"), storage=client):
        await regenerate(async_session, vault.id, vault_data=VAULT_DATA)
    client.delete_file.assert_called_with(
        file_name="broadcasts/old.mp3", bucket_name=broadcast_service.BROADCAST_AUDIO_BUCKET
    )


async def test_older_day_audio_is_pruned_and_key_cleared(async_session, vault, radio_room):
    older = await _daily_row(async_session, vault, "broadcasts/yesterday.mp3", days_ago=1)
    client = _storage()
    with _pipeline(storage=client):
        await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    client.delete_file.assert_called_with(
        file_name="broadcasts/yesterday.mp3", bucket_name=broadcast_service.BROADCAST_AUDIO_BUCKET
    )
    await async_session.refresh(older)
    assert older.audio_key is None


async def test_second_prune_skips_cleared_keys(async_session, vault, radio_room):
    await _daily_row(async_session, vault, "broadcasts/yesterday.mp3", days_ago=1)
    client = _storage()
    with _pipeline(storage=client):
        await regenerate(async_session, vault.id, vault_data=VAULT_DATA)
        client.delete_file.reset_mock()
        await regenerate(async_session, vault.id, vault_data=VAULT_DATA)
    client.delete_file.assert_not_called()


async def test_failed_prune_keeps_key_for_retry(async_session, vault, radio_room):
    older = await _daily_row(async_session, vault, "broadcasts/yesterday.mp3", days_ago=1)
    client = _storage()
    client.delete_file.side_effect = RuntimeError("storage down")
    with _pipeline(storage=client):
        await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    await async_session.refresh(older)
    assert older.audio_key == "broadcasts/yesterday.mp3"


async def test_clear_failure_rolls_back_prune(async_session, vault, radio_room):
    older = await _daily_row(async_session, vault, "broadcasts/yesterday.mp3", days_ago=1)
    async with _fail_sql(async_session, lambda s: s.startswith("UPDATE broadcast"), "clear failed"):
        with _pipeline(storage=_storage()):
            await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    await async_session.refresh(older)
    assert older.audio_key == "broadcasts/yesterday.mp3"


async def test_lock_failure_deletes_uploaded_audio(async_session, vault, radio_room):
    client = _storage()
    async with _fail_sql(async_session, _selects_vault, "lock failed"):
        with (
            _pipeline(openrouter=_tts(enabled=True, audio=b"wav"), storage=client),
            pytest.raises(RuntimeError, match="lock failed"),
        ):
            await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    assert client.delete_file.call_count == 1


async def test_refresh_failure_does_not_delete_committed_audio(async_session, vault, radio_room):
    client = _storage()
    async with _fail_sql(async_session, _selects_broadcast, "refresh failed"):
        with (
            _pipeline(openrouter=_tts(enabled=True, audio=b"wav"), storage=client),
            pytest.raises(RuntimeError, match="refresh failed"),
        ):
            await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
    rows = (await async_session.exec(select(Broadcast))).all()
    assert len(rows) == 1
    assert rows[0].audio_key is not None
    client.delete_file.assert_not_called()


async def test_insert_failure_rolls_back_and_deletes_upload(async_session, vault, radio_room):
    client = _storage()
    async with _fail_sql(async_session, lambda s: s.startswith("INSERT INTO broadcast"), "late broadcast write failed"):
        with (
            _pipeline(openrouter=_tts(enabled=True, audio=b"wav"), storage=client),
            pytest.raises(RuntimeError, match="late broadcast write failed"),
        ):
            await regenerate(async_session, vault.id, vault_data=VAULT_DATA)
    await async_session.rollback()
    assert ((await async_session.exec(select(Broadcast))).all(), client.delete_file.call_count) == ([], 1)


@asynccontextmanager
async def _count_sql(async_session, predicate):
    statements: list[str] = []
    connection = (await async_session.connection()).sync_connection

    def hook(_conn, _cursor, statement, _parameters, _context, _many):
        if predicate(statement):
            statements.append(statement)

    event.listen(connection, "before_cursor_execute", hook)
    try:
        yield statements
    finally:
        event.remove(connection, "before_cursor_execute", hook)


@contextmanager
def _spy_radio_check_under_guard(events: list[str]):
    """Spy on the placement guard and the radio re-check without replacing either."""
    real_guard = broadcast_service.vault_placement_guard
    real_require = broadcast_service._require_radio_room

    @asynccontextmanager
    async def guard_spy(db_session, vault_id, *, conflict_detail):
        events.append("guard-enter")
        async with real_guard(db_session, vault_id, conflict_detail=conflict_detail):
            events.append("guard-held")
            yield
        events.append("guard-exit")

    async def require_spy(db_session, vault_id):
        events.append("radio-check")
        return await real_require(db_session, vault_id)

    with ExitStack() as stack:
        stack.enter_context(patch.object(broadcast_service, "vault_placement_guard", guard_spy))
        stack.enter_context(patch.object(broadcast_service, "_require_radio_room", require_spy))
        yield


async def _demolish_during_tts(async_session, radio_room, monkeypatch) -> None:
    """Make ``_prepare`` stand in for a demolition committing during the TTS wait."""
    real_prepare = broadcast_service._prepare

    async def prepare_after_demolition(*args, **kwargs):
        await crud.room.delete(async_session, id=radio_room.id, soft=False)
        return await real_prepare(*args, **kwargs)

    monkeypatch.setattr(broadcast_service, "_prepare", prepare_after_demolition)


async def test_daily_broadcast_is_not_created_when_the_radio_room_is_demolished_during_tts(
    async_session, vault, radio_room, monkeypatch
):
    """A room demolished between the pre-check and the insert leaves no daily row behind."""
    await _demolish_during_tts(async_session, radio_room, monkeypatch)
    client = _storage()

    with (
        _pipeline(openrouter=_tts(enabled=True, audio=b"wav"), storage=client),
        pytest.raises(RadioRoomRequiredException),
    ):
        await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)

    assert (await async_session.exec(select(Broadcast))).all() == []
    client.delete_file.assert_called_once()


async def test_regenerate_is_not_created_when_the_radio_room_is_demolished_during_tts(
    async_session, vault, radio_room, monkeypatch
):
    """The manual path refuses the insert too when the last radio room went away mid-render."""
    await _demolish_during_tts(async_session, radio_room, monkeypatch)
    client = _storage()

    with (
        _pipeline(openrouter=_tts(enabled=True, audio=b"wav"), storage=client),
        pytest.raises(RadioRoomRequiredException),
    ):
        await regenerate(async_session, vault.id, vault_data=VAULT_DATA)

    assert (await async_session.exec(select(Broadcast))).all() == []
    client.delete_file.assert_called_once()


@pytest.mark.parametrize("entry_point", [get_or_create_daily, regenerate])
async def test_radio_room_is_rechecked_inside_the_placement_guard(async_session, vault, radio_room, entry_point):
    """The no-room check runs again while the vault placement lock is held, not only before _prepare."""
    events: list[str] = []

    with _spy_radio_check_under_guard(events), _pipeline():
        await entry_point(async_session, vault.id, vault_data=VAULT_DATA)

    assert events == ["radio-check", "guard-enter", "guard-held", "radio-check", "guard-exit"]


async def test_daily_broadcast_reports_a_busy_layout_without_writing(async_session, vault, radio_room, monkeypatch):
    """A demolition holding the placement lock blocks the insert instead of racing it."""
    client = _storage()

    @asynccontextmanager
    async def held_elsewhere(_source, _lock_key):
        yield False

    monkeypatch.setattr("app.core.db_locks.hold_advisory_lock", held_elsewhere)

    with (
        _pipeline(openrouter=_tts(enabled=True, audio=b"wav"), storage=client),
        pytest.raises(ResourceConflictException),
    ):
        await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)

    assert (await async_session.exec(select(Broadcast))).all() == []
    client.delete_file.assert_called_once()


async def test_cached_daily_broadcast_is_reused_without_a_second_insert(async_session, vault, radio_room):
    """The cache check still short-circuits before the insert on the normal path."""
    with _pipeline():
        first = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)
        async with _count_sql(async_session, lambda s: s.startswith("INSERT INTO broadcast")) as inserts:
            second = await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)

    assert (first.id, second.id, inserts, second.script) == (first.id, first.id, [], first.script)


@contextmanager
def _guard_fails_on_release():
    """Enter the real placement guard, then fail while releasing it."""
    real_guard = broadcast_service.vault_placement_guard

    @asynccontextmanager
    async def failing_guard(db_session, vault_id, *, conflict_detail):
        async with real_guard(db_session, vault_id, conflict_detail=conflict_detail):
            yield
        raise RuntimeError("advisory lock release failed")

    with patch.object(broadcast_service, "vault_placement_guard", failing_guard):
        yield


async def test_daily_broadcast_keeps_the_audio_when_the_guard_fails_after_commit(async_session, vault, radio_room):
    storage = _storage()
    with (
        _pipeline(openrouter=_tts(enabled=True), storage=storage),
        _guard_fails_on_release(),
        pytest.raises(RuntimeError, match="advisory lock release failed"),
    ):
        await get_or_create_daily(async_session, vault.id, vault_data=VAULT_DATA)

    rows = (await async_session.exec(select(Broadcast))).all()
    # The row is committed and references the upload, so the upload must survive the failed release.
    assert (len(rows), rows[0].audio_key is None, storage.delete_file.call_count) == (1, False, 0)


async def test_regenerate_keeps_the_audio_when_the_guard_fails_after_commit(async_session, vault, radio_room):
    storage = _storage()
    with (
        _pipeline(openrouter=_tts(enabled=True), storage=storage),
        _guard_fails_on_release(),
        pytest.raises(RuntimeError, match="advisory lock release failed"),
    ):
        await regenerate(async_session, vault.id, vault_data=VAULT_DATA)

    rows = (await async_session.exec(select(Broadcast))).all()
    assert (len(rows), rows[0].audio_key is None, storage.delete_file.call_count) == (1, False, 0)


def test_no_ffmpeg_returns_raw_wav():
    with patch("app.services.broadcast_service.shutil.which", return_value=None):
        assert broadcast_service._post_process(b"wav") == (b"wav", "audio/wav", "wav")


def test_with_ffmpeg_uses_wav_input():
    proc = MagicMock(returncode=0, stdout=b"mp3")
    with (
        patch("app.services.broadcast_service.shutil.which", return_value="/usr/bin/ffmpeg"),
        patch("app.services.broadcast_service.subprocess.run", return_value=proc) as run,
    ):
        assert broadcast_service._post_process(b"wav") == (b"mp3", "audio/mpeg", "mp3")
    command = run.call_args.args[0]
    assert command[command.index("-f") + 1] == "wav"


def _notif(kind: str, message: str, nid=None):
    from types import SimpleNamespace
    from uuid import uuid4

    return SimpleNamespace(
        id=nid or uuid4(),
        meta_data={},
        notification_type=kind,
        title=kind.replace("_", " ").title(),
        message=message,
    )


async def test_a_death_outranks_the_routine_feed(async_session, vault):
    """Six level-ups in the last hour must not push a death out of the broadcast."""
    death = _notif("dweller_died", "Nora has died. Cause: radiation")
    routine = [_notif("level_up", f"Dweller {i} reached a new level") for i in range(5)]
    with (
        patch.object(crud.notification, "get_deaths_for_vault", AsyncMock(return_value=[death])),
        patch.object(crud.notification, "get_recent_for_vault", AsyncMock(return_value=routine)),
    ):
        rows = await broadcast_service._recent_notifications(async_session, vault.id)
    assert rows[0]["notification_type"] == "dweller_died"
    assert len(rows) == 6


async def test_a_death_already_in_the_feed_is_not_duplicated(async_session, vault):
    death = _notif("dweller_died", "Nora has died. Cause: radiation")
    with (
        patch.object(crud.notification, "get_deaths_for_vault", AsyncMock(return_value=[death])),
        patch.object(crud.notification, "get_recent_for_vault", AsyncMock(return_value=[death])),
    ):
        rows = await broadcast_service._recent_notifications(async_session, vault.id)
    assert len(rows) == 1


async def test_recent_notifications_reads_through_the_crud_feed(async_session, vault):
    """Guards the feed's own query: a mismatched session parameter raises instead of returning rows."""
    assert await broadcast_service._recent_notifications(async_session, vault.id) == []
