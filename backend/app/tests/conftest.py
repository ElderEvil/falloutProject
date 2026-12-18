import sys
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager, suppress
from typing import TYPE_CHECKING, Any
from unittest.mock import MagicMock

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher
from sqlalchemy import JSON, event
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from sqlmodel import SQLModel
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.config import settings
from app.core.game_config import game_config

# Disable rate limiting for tests before importing main
settings.ENABLE_RATE_LIMITING = False

# Enable quota enforcement for tests (override .env setting)
settings.QUOTA_DISABLED = False

# Quest timings are asserted at real speed; a local .env may shorten them for playtesting.
settings.QUEST_DURATION_MULTIPLIER = 1.0

# The baseline quest mishap is random; tests that exercise it set the chance themselves.
game_config.exploration.dispatch.quest_mishap_chance = 0.0

# Mock storage service before importing main
mock_storage_module = MagicMock()
mock_instance = MagicMock()
mock_instance.enabled = False  # Disable storage for tests by default
mock_storage_module.get_storage_client.return_value = mock_instance
sys.modules["app.services.storage"] = mock_storage_module

# Override Redis client with fakeredis so tests run without external Redis
import fakeredis.aioredis

from app import crud
from app.api.deps import get_redis_client
from app.core import security as _security
from app.db.session import get_async_session
from app.models.world_snapshot import WorldSnapshot
from app.schemas.user import UserCreate
from app.services.dweller_service import dweller_service
from app.tests.factory.vaults import random_vault_number
from app.tests.utils.user import authentication_token_from_email
from app.tests.utils.utils import get_superuser_token_headers
from main import app

if TYPE_CHECKING:
    from app.models.dweller import Dweller
    from app.models.outfit import Outfit
    from app.models.room import Room
    from app.models.user import User
    from app.models.vault import Vault
    from app.models.weapon import Weapon

# Cheap password hashing for the test session only. Argon2's production cost is
# deliberately high and is paid on every fixture-created user and login; lower
# it while keeping the real Argon2/bcrypt verification paths under test.
_security.password_hash = PasswordHash(
    (
        Argon2Hasher(time_cost=1, memory_cost=1024, parallelism=1),
        BcryptHasher(rounds=4),
    )
)


@pytest_asyncio.fixture
async def _shared_fake_redis() -> Any:
    """Function-scoped fakeredis client bound to the test's event loop."""
    return fakeredis.aioredis.FakeRedis(decode_responses=True)


@pytest_asyncio.fixture(autouse=True)
async def _fake_redis_client(_shared_fake_redis: Any) -> AsyncGenerator[Any]:
    """Install the shared fakeredis client as the get_redis_client dependency override."""
    app.dependency_overrides[get_redis_client] = lambda: _shared_fake_redis
    yield _shared_fake_redis
    app.dependency_overrides.pop(get_redis_client, None)


@pytest.fixture(autouse=True)
async def _flush_fake_redis(_shared_fake_redis: Any) -> AsyncGenerator[Any]:
    """Flush the shared fakeredis client before each test for isolation."""
    await _shared_fake_redis.flushall()
    yield
    await _shared_fake_redis.flushall()


@pytest_asyncio.fixture(scope="session")
async def db_connection() -> AsyncConnection:
    test_async_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:", echo=False, future=True, poolclass=StaticPool
    )

    @event.listens_for(SQLModel.metadata, "before_create")
    def _replace_jsonb_with_json(target, connection, **kw):
        for table in target.tables.values():
            for column in table.columns:
                if isinstance(column.type, JSONB):
                    column.type = JSON()

    async with test_async_engine.connect() as conn:
        await conn.run_sync(SQLModel.metadata.drop_all)
        await conn.run_sync(SQLModel.metadata.create_all)
        await conn.commit()
        yield conn
        # Clean up after all tests in session
        await conn.run_sync(SQLModel.metadata.drop_all)
        await conn.commit()

    await test_async_engine.dispose()


@pytest_asyncio.fixture
async def async_session(db_connection: AsyncConnection) -> AsyncSession:  # type: ignore[override]
    nested = await db_connection.begin_nested()

    session_factory = sessionmaker(
        bind=db_connection,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )

    async with session_factory() as s:
        yield s
        with suppress(Exception):
            await s.rollback()
        with suppress(Exception):
            await s.close()

    with suppress(Exception):
        await nested.rollback()
    if not db_connection.in_transaction():
        pytest.fail(
            "session isolation lost: this test committed the shared connection's outer transaction, "
            "so its rows escaped the savepoint and leak into every later test in this worker",
            pytrace=False,
        )
    with suppress(Exception):
        await db_connection.rollback()


@pytest_asyncio.fixture
async def session_factory(async_session: AsyncSession):
    """Session maker yielding the shared test session for APIs that open their own."""

    @asynccontextmanager
    async def _factory():
        yield async_session

    return _factory


@pytest.fixture(autouse=True)
def _forget_world_geography() -> Any:
    """Each test builds its own world rows; the per-process geography cache must not carry one over."""
    from app.services.world_snapshot_service import world_snapshot_service

    world_snapshot_service._geography.clear()
    yield
    world_snapshot_service._geography.clear()


@pytest_asyncio.fixture(scope="session")
async def default_world_snapshot_payload(db_connection: AsyncConnection) -> str:
    """Generate once per worker; retain only immutable JSON, with no persisted row."""
    from app.services.world_snapshot_service import world_snapshot_service

    savepoint = await db_connection.begin_nested()
    try:
        async with AsyncSession(
            bind=db_connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
        ) as session:
            snapshot = await world_snapshot_service.get_or_generate(session)
            return snapshot.model_dump_json(exclude={"id", "created_at", "updated_at"})
    finally:
        await savepoint.rollback()
        await db_connection.rollback()


@pytest_asyncio.fixture
async def default_world_snapshot(async_session: AsyncSession, default_world_snapshot_payload: str) -> WorldSnapshot:
    """Opt-in prerequisite: a fresh row and nested payload in this test's savepoint."""
    from app.crud.world_snapshot import world_snapshot as snapshot_crud

    snapshot = WorldSnapshot.model_validate_json(default_world_snapshot_payload)
    await snapshot_crud.create(async_session, snapshot=snapshot)
    await async_session.commit()
    return snapshot


@pytest_asyncio.fixture(name="superuser")
async def _superuser(async_session: AsyncSession):
    # Check if superuser already exists to avoid integrity errors on repeated fixture usage
    existing_user = await crud.user.get_by_email(
        email=settings.FIRST_SUPERUSER_EMAIL,
        db_session=async_session,
    )
    if existing_user is not None:
        if not existing_user.email_verified or not existing_user.is_first_superuser:
            existing_user.email_verified = True
            existing_user.is_first_superuser = True
            await async_session.commit()
        return existing_user

    user_in = UserCreate(
        username=settings.FIRST_SUPERUSER_EMAIL,
        email=settings.FIRST_SUPERUSER_EMAIL,
        password=settings.FIRST_SUPERUSER_PASSWORD,
        is_superuser=True,
    )
    user = await crud.user.create(db_session=async_session, obj_in=user_in)
    user.email_verified = True
    user.is_first_superuser = True
    await async_session.commit()
    await async_session.refresh(user)
    return user


@pytest_asyncio.fixture
async def async_client(async_session: AsyncSession, superuser: Any) -> AsyncGenerator[AsyncClient]:
    app.dependency_overrides[get_async_session] = lambda: async_session

    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url=f"https://{settings.API_V1_STR}",
        ) as client:
            yield client
    finally:
        # Clean up dependency overrides to avoid affecting other tests
        app.dependency_overrides.pop(get_async_session, None)


@pytest_asyncio.fixture
async def superuser_token_headers(async_client: AsyncClient) -> dict[str, str]:
    return await get_superuser_token_headers(async_client)


@pytest_asyncio.fixture
async def normal_user_token_headers(async_client: AsyncClient, async_session: AsyncSession) -> dict[str, str]:
    return await authentication_token_from_email(
        client=async_client,
        email=settings.EMAIL_TEST_USER,
        db_session=async_session,
    )


# Common fixtures for tests
@pytest.fixture(name="vault_data")
def vault_data_fixture():
    import random

    return {
        "number": random_vault_number(),  # Must be < 1000 per validation; seeded numbers reserved
        "bottle_caps": random.randint(100, 999_999),  # Vault.bottle_caps enforces lt=1_000_000.
        "happiness": random.randint(0, 100),
        "power": random.randint(0, 100),
        "food": random.randint(0, 100),
        "water": random.randint(0, 100),
    }


@pytest.fixture(name="dweller_data")
def dweller_data_fixture():
    import random

    from faker import Faker

    from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
    from app.tests.utils.utils import get_gender_based_name, get_stats_by_rarity

    fake = Faker()
    gender = random.choice(list(GenderEnum))
    rarity = random.choice(list(RarityEnum))
    stats = get_stats_by_rarity(rarity)

    max_health = random.randint(50, 1_000)
    health = random.randint(1, max_health)
    radiation = random.randint(0, 1_000)

    return stats | {
        "first_name": get_gender_based_name(gender),
        "last_name": fake.last_name(),
        "age_group": AgeGroupEnum.ADULT,
        "gender": gender,
        "rarity": rarity.value,
        "level": random.randint(1, 50),
        "experience": random.randint(0, 1_000),
        "max_health": max_health,
        "health": health,
        "radiation": radiation,
        "happiness": random.randint(10, 100),
        "stimpack": random.randint(0, 15),
        "radaway": random.randint(0, 15),
    }


@pytest_asyncio.fixture(name="vault")
async def vault_fixture(async_session: AsyncSession) -> "Vault":
    import random

    from faker import Faker

    from app.schemas.vault import VaultCreateWithUserID

    fake = Faker()

    # Create user first
    user_in = UserCreate(username=fake.user_name(), email=fake.email(), password=fake.password())
    user = await crud.user.create(db_session=async_session, obj_in=user_in)

    # Create vault
    vault_data = {
        "number": random_vault_number(),  # Must be < 1000 per validation; seeded numbers reserved
        "bottle_caps": random.randint(100, 999_999),  # Vault.bottle_caps enforces lt=1_000_000.
        "happiness": random.randint(0, 100),
        "power": random.randint(0, 100),
        "food": random.randint(0, 100),
        "water": random.randint(0, 100),
        "population_max": 50,  # Set population max to allow dwellers
    }
    vault_in = VaultCreateWithUserID(**vault_data, user_id=user.id)
    return await crud.vault.create(db_session=async_session, obj_in=vault_in)


@pytest_asyncio.fixture(name="dweller")
async def dweller_fixture(async_session: AsyncSession, vault: "Vault", dweller_data: dict) -> "Dweller":
    from app.schemas.dweller import DwellerCreate

    dweller_in = DwellerCreate(**dweller_data, vault_id=vault.id)
    return await crud.dweller.create(db_session=async_session, obj_in=dweller_in)


@pytest_asyncio.fixture(name="radio_room")
async def radio_room_fixture(async_session: AsyncSession, vault: "Vault") -> "Room":
    """Create a radio room for testing."""
    from app.core.enums import RoomTypeEnum, SPECIALEnum
    from app.schemas.room import RoomCreate

    room_data = {
        "name": "Radio Studio",
        "category": RoomTypeEnum.MISC,
        "ability": SPECIALEnum.CHARISMA,
        "population_required": None,
        "base_cost": 100,
        "incremental_cost": 50,
        "t2_upgrade_cost": 500,
        "t3_upgrade_cost": 1500,
        "capacity": 2,
        "output": None,
        "size_min": 1,
        "size_max": 3,
        "size": 2,
        "tier": 1,
        "coordinate_x": 0,
        "coordinate_y": 0,
        "image_url": None,
    }
    room_in = RoomCreate(**room_data, vault_id=vault.id)
    return await crud.room.create(db_session=async_session, obj_in=room_in)


@pytest_asyncio.fixture(name="radio_dweller")
async def radio_dweller_fixture(async_session: AsyncSession, vault: "Vault", radio_room: "Room") -> "Dweller":
    """Create a dweller with high charisma for radio room."""
    from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
    from app.schemas.dweller import DwellerCreate

    dweller_data = {
        "first_name": "DJ",
        "last_name": "Radio",
        "gender": GenderEnum.MALE,
        "rarity": RarityEnum.COMMON,
        "age_group": AgeGroupEnum.ADULT,
        "level": 5,
        "experience": 100,
        "max_health": 100,
        "health": 100,
        "radiation": 0,
        "happiness": 80,
        "room_id": radio_room.id,
        "strength": 3,
        "perception": 4,
        "endurance": 4,
        "charisma": 10,
        "intelligence": 5,
        "agility": 4,
        "luck": 5,
    }
    dweller_in = DwellerCreate(**dweller_data, vault_id=vault.id)
    dweller = await crud.dweller.create(db_session=async_session, obj_in=dweller_in)
    dweller.room_id = radio_room.id
    async_session.add(dweller)
    await async_session.commit()
    return dweller


# Notification test fixtures
@pytest_asyncio.fixture
async def user_with_vault(async_session: AsyncSession) -> tuple["User", "Vault"]:
    """Create a user with a vault for notification testing."""
    from app.schemas.vault import VaultCreate

    # Create user
    user_data = UserCreate(
        username="test_user",
        email="test@example.com",
        password="testpass123",
    )
    user = await crud.user.create(db_session=async_session, obj_in=user_data)

    # Create vault
    vault_data = VaultCreate(number=101, name="Test Vault")
    vault = await crud.vault.create_with_user_id(db_session=async_session, obj_in=vault_data, user_id=user.id)

    return user, vault


@pytest_asyncio.fixture
async def dweller_in_vault(async_session: AsyncSession, user_with_vault: tuple) -> "Dweller":
    """Create a dweller in the test vault."""
    from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
    from app.schemas.dweller import DwellerCreate

    _, vault = user_with_vault

    dweller_data = DwellerCreate(
        vault_id=vault.id,
        first_name="Test",
        last_name="Dweller",
        gender=GenderEnum.MALE,
        age_group=AgeGroupEnum.ADULT,
        level=5,
        experience=0,
        max_health=100,
        health=100,
        radiation=0,
        happiness=50,
        strength=5,
        perception=5,
        endurance=5,
        charisma=5,
        intelligence=5,
        agility=5,
        luck=5,
        rarity=RarityEnum.COMMON,
    )
    return await crud.dweller.create(db_session=async_session, obj_in=dweller_data)


@pytest_asyncio.fixture
async def room_in_vault(async_session: AsyncSession, user_with_vault: tuple) -> "Room":
    """Create a room in the test vault."""
    from app.core.enums import RoomTypeEnum, SPECIALEnum
    from app.schemas.room import RoomCreate

    _, vault = user_with_vault

    room_data = RoomCreate(
        vault_id=vault.id,
        name="Test Room",
        category=RoomTypeEnum.PRODUCTION,
        ability=SPECIALEnum.STRENGTH,
        base_cost=100,
        incremental_cost=50,
        t2_upgrade_cost=500,
        t3_upgrade_cost=1500,
        capacity=4,
        output=100,
        size_min=1,
        size_max=3,
        size=2,
        tier=1,
        coordinate_x=1,
        coordinate_y=1,
    )
    return await crud.room.create(db_session=async_session, obj_in=room_data)


@pytest_asyncio.fixture(name="room_with_dwellers")
async def room_with_dwellers_fixture(
    async_session: AsyncSession,
) -> dict:
    """
    Room with 2 dwellers assigned (creates its own vault).

    Returns:
        Dict with 'room', 'dwellers', and 'vault' keys

    Usage:
        async def test_room_capacity(room_with_dwellers):
            room = room_with_dwellers["room"]
            dwellers = room_with_dwellers["dwellers"]
            assert len(dwellers) == 2
    """
    import random

    from faker import Faker

    from app.core.enums import RoomTypeEnum
    from app.schemas.dweller import DwellerCreate
    from app.schemas.room import RoomCreate
    from app.schemas.vault import VaultCreateWithUserID
    from app.tests.factory.dwellers import create_random_common_dweller

    fake = Faker()

    user_in = UserCreate(username=fake.user_name(), email=fake.email(), password=fake.password())
    user = await crud.user.create(db_session=async_session, obj_in=user_in)

    vault_in = VaultCreateWithUserID(
        number=random_vault_number(),
        bottle_caps=1000,
        population_max=50,  # Set population max to allow dwellers
        user_id=user.id,
    )
    vault = await crud.vault.create(db_session=async_session, obj_in=vault_in)

    room_in = RoomCreate(
        name="Power Generator",
        category=RoomTypeEnum.PRODUCTION,
        ability=None,
        population_required=None,
        base_cost=100,
        incremental_cost=None,
        t2_upgrade_cost=None,
        t3_upgrade_cost=None,
        size_min=1,
        size_max=3,
        tier=1,
        vault_id=vault.id,
    )
    room = await crud.room.create(db_session=async_session, obj_in=room_in)

    dwellers = []
    for _ in range(2):
        dweller_data = create_random_common_dweller()
        dweller_in = DwellerCreate(**dweller_data, vault_id=vault.id)
        dweller = await crud.dweller.create(db_session=async_session, obj_in=dweller_in)
        # Assign dweller to room using move_to_room (room_id not supported in DwellerCreate)
        await dweller_service.move_to_room(async_session, dweller.id, room.id)
        # Get the actual Dweller model with weapon relationship loaded
        dweller = await crud.dweller.get(async_session, dweller.id)
        dwellers.append(dweller)

    # Commit to ensure dwellers are visible to subsequent queries
    await async_session.commit()
    await async_session.refresh(room)

    return {"room": room, "dwellers": dwellers, "vault": vault}


@pytest_asyncio.fixture(name="equipped_dweller")
async def equipped_dweller_fixture(
    async_session: AsyncSession,
    dweller: "Dweller",
) -> tuple["Dweller", "Outfit", "Weapon"]:
    """
    Dweller with outfit and weapon equipped.

    Returns:
        Tuple of (dweller, outfit, weapon)

    Usage:
        async def test_combat_power(equipped_dweller):
            dweller, outfit, weapon = equipped_dweller
    """
    from app.tests.factory.items import create_fake_outfit, create_fake_weapon

    outfit_data = create_fake_outfit()
    outfit_data["dweller_id"] = dweller.id
    outfit = await crud.outfit.create(db_session=async_session, obj_in=outfit_data)

    weapon_data = create_fake_weapon()
    weapon_data["dweller_id"] = dweller.id
    weapon = await crud.weapon.create(db_session=async_session, obj_in=weapon_data)

    return dweller, outfit, weapon


@pytest_asyncio.fixture
async def pg_session_maker() -> AsyncGenerator[tuple[Any, Any]]:
    uri = str(settings.ASYNC_DATABASE_URI)
    if make_url(uri).get_backend_name() != "postgresql":
        pytest.skip("requires PostgreSQL")
    probe = create_async_engine(uri, pool_size=1, max_overflow=0)
    try:
        async with probe.connect():
            pass
    except Exception:
        # Settings assemble a Postgres DSN by default even when no server
        # is running (e.g. plain local test runs); skip instead of failing.
        pytest.skip("requires a reachable PostgreSQL server")
    finally:
        await probe.dispose()
    engine = create_async_engine(uri, pool_size=1, max_overflow=0)
    maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    try:
        yield engine, maker
    finally:
        await engine.dispose()


@pytest.fixture(scope="session", autouse=True)
def _memoise_deterministic_generation() -> Any:
    """Generate each world recipe and road layer once per worker.

    Terrain generation and road routing are pure functions of their arguments and
    cost 12-17 s each; the suite called them dozens of times for a handful of
    distinct inputs. Copies are returned so a test that mutates a world cannot
    poison the cache for the next one.
    """
    import copy

    from app.services import world_snapshot_service as snapshot_module
    from app.services.map import road_generation as roads_module
    from app.services.map import world_generation as world_module

    world_original = world_module.generate_world
    roads_original = roads_module.generate_roads
    world_cache: dict[str, Any] = {}
    roads_cache: dict[tuple[Any, ...], Any] = {}

    def world_cached(recipe: Any) -> Any:
        key = recipe.fingerprint()
        if key not in world_cache:
            world_cache[key] = world_original(recipe)
        return copy.deepcopy(world_cache[key])

    def roads_cached(
        *, terrain: list[str], width: int, height: int, seed: str, base_checksum: str, plan: Any = None
    ) -> Any:
        key = (tuple(terrain), width, height, seed, base_checksum, repr(plan))
        if key not in roads_cache:
            roads_cache[key] = roads_original(
                terrain=terrain, width=width, height=height, seed=seed, base_checksum=base_checksum, plan=plan
            )
        return copy.deepcopy(roads_cache[key])

    replacements: dict[str, tuple[Any, Any]] = {
        "generate_world": (world_original, world_cached),
        "generate_roads": (roads_original, roads_cached),
    }
    patched: list[tuple[Any, str, Any]] = []
    candidates: list[Any] = [world_module, roads_module, snapshot_module, *list(sys.modules.values())]
    for module in candidates:
        if module is None:
            continue
        for attribute, (original, cached) in replacements.items():
            if not hasattr(module, attribute):
                continue
            if getattr(module, attribute, None) is not original:
                continue
            setattr(module, attribute, cached)
            patched.append((module, attribute, original))

    try:
        yield
    finally:
        for module, attribute, original in patched:
            setattr(module, attribute, original)
