import asyncio
import json
from uuid import uuid4

import fakeredis.aioredis
import pytest
from redis.asyncio.client import PubSub
from redis.exceptions import ConnectionError as RedisConnectionError
from starlette.websockets import WebSocket

from app.core.stream_manager import SSEManager, sse_manager
from app.core.websocket_manager import ConnectionManager


@pytest.fixture
def redis_server(monkeypatch: pytest.MonkeyPatch):
    server = fakeredis.FakeServer()
    monkeypatch.setattr(
        "app.core.websocket_manager.Redis.from_url",
        lambda *_args, **_kwargs: fakeredis.aioredis.FakeRedis(server=server, decode_responses=True),
    )
    return server


def transport_socket(send) -> WebSocket:
    async def receive():
        return {"type": "websocket.connect"}

    return WebSocket({"type": "websocket", "path": "/", "headers": []}, receive, send)


async def _teardown(tasks, streams=(), managers=()) -> None:
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    for stream in streams:
        if stream is not None:
            await stream.aclose()
    for manager in managers:
        await manager.stop_redis()
    await sse_manager.close()


def _notification() -> dict:
    return {"type": "notification", "notification": {"id": str(uuid4())}}


@pytest.mark.parametrize("kind", ["personal", "chat"])
@pytest.mark.parametrize("failure", ["disconnect", "stall"])
async def test_failed_socket_does_not_block_other_connections_or_redis_events(
    redis_server, monkeypatch, kind: str, failure: str
) -> None:
    monkeypatch.setattr("app.core.websocket_manager.WEBSOCKET_SEND_TIMEOUT", 0.02, raising=False)
    delivered = asyncio.Event()
    messages = []

    async def failed_send(message):
        if message["type"] == "websocket.send":
            if failure == "disconnect":
                raise OSError("transport disconnected")
            await asyncio.Event().wait()

    async def healthy_send(message):
        if message["type"] == "websocket.send":
            messages.append(json.loads(message["text"]))
            delivered.set()

    api, worker = ConnectionManager(), ConnectionManager()
    failed, healthy = transport_socket(failed_send), transport_socket(healthy_send)
    user_id, other_id, dweller_id = uuid4(), uuid4(), uuid4()
    stream = sse_manager.subscribe(other_id, "notifications")
    pending = asyncio.create_task(anext(stream))
    event = _notification()
    try:
        if kind == "personal":
            await api.connect(failed, user_id)
            await api.connect(healthy, user_id)
            await worker.send_personal_message(event, user_id)
        else:
            await api.connect_chat(failed, user_id, dweller_id)
            await api.connect_chat(healthy, user_id, dweller_id)
            await worker.send_chat_message(event, user_id, dweller_id)
        await asyncio.wait_for(delivered.wait(), 0.5)
        await worker.send_personal_message(event, other_id)
        assert await asyncio.wait_for(pending, 0.5) == event
        assert messages == [event]
        connections = (
            api.active_connections[user_id] if kind == "personal" else api.chat_connections[user_id, dweller_id]
        )
        assert failed not in connections
        assert healthy in connections
        assert api.listener_task is not None
        assert not api.listener_task.done()
    finally:
        await _teardown([pending], [stream], [api, worker])


async def test_worker_notification_reaches_api_sse_without_a_websocket(redis_server) -> None:
    api = ConnectionManager()
    worker = ConnectionManager()
    user_id = uuid4()
    event = {"type": "notification", "notification": {"id": str(uuid4()), "title": "Training complete"}}
    stream = sse_manager.subscribe(user_id, "notifications")
    pending = asyncio.create_task(anext(stream))
    try:
        await api.start_redis()
        await worker.send_personal_message(event, user_id)
        assert await asyncio.wait_for(pending, 1) == event
        assert api.active_connections == {}
    finally:
        await _teardown([pending], [stream], [api, worker])


async def test_local_notification_is_not_echoed_back_from_redis(redis_server) -> None:
    api = ConnectionManager()
    user_id = uuid4()
    event = _notification()
    stream = sse_manager.subscribe(user_id, "notifications")
    pending = asyncio.create_task(anext(stream))
    try:
        await api.start_redis()
        await api.send_personal_message(event, user_id)
        await sse_manager.publish(user_id, "notifications", event)
        assert await asyncio.wait_for(pending, 1) == event
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(anext(stream), 0.05)
    finally:
        await _teardown([pending], [stream], [api])


async def test_invalid_or_unrelated_messages_do_not_leak_or_break_delivery(redis_server) -> None:
    api = ConnectionManager()
    user_id, other_id = uuid4(), uuid4()
    stream = sse_manager.subscribe(user_id, "notifications")
    other_stream = sse_manager.subscribe(other_id, "notifications")
    pending = asyncio.create_task(anext(stream))
    other_pending = asyncio.create_task(anext(other_stream))
    event = _notification()
    worker = ConnectionManager()
    try:
        await api.start_redis()
        async with fakeredis.aioredis.FakeRedis(server=redis_server, decode_responses=True) as redis:
            for invalid in (
                "not-json",
                "[]",
                '{"payload":null}',
                '{"msg_type":"personal","payload":{},"user_id":"bad"}',
            ):
                await redis.publish(api.redis_channel, invalid)
        await worker.send_personal_message({"type": "unrelated"}, user_id)
        await worker.send_chat_message({"type": "chat"}, user_id, uuid4())
        await worker.send_personal_message(event, user_id)
        assert await asyncio.wait_for(pending, 1) == event
        assert not other_pending.done()
    finally:
        await _teardown([pending, other_pending], [stream, other_stream], [api, worker])


@pytest.mark.slow
async def test_disconnect_closes_only_notification_streams_then_recovers(redis_server, monkeypatch) -> None:
    original_listen = PubSub.listen
    fail_next = asyncio.Event()
    recovered = asyncio.Event()
    disconnected = False

    async def interrupted_listen(pubsub):
        nonlocal disconnected
        async for message in original_listen(pubsub):
            if fail_next.is_set() and message["type"] == "message":
                fail_next.clear()
                disconnected = True
                raise RedisConnectionError("injected network disconnect")
            if disconnected and message["type"] == "subscribe":
                recovered.set()
            yield message

    monkeypatch.setattr(PubSub, "listen", interrupted_listen)
    api, worker = ConnectionManager(), ConnectionManager()
    user_id = uuid4()
    stream = sse_manager.subscribe(user_id, "notifications")
    ticks = sse_manager.subscribe(user_id, "game_ticks")
    pending = asyncio.create_task(anext(stream))
    tick_pending = asyncio.create_task(anext(ticks))
    next_stream = None
    try:
        await api.start_redis()
        fail_next.set()
        await worker.send_personal_message({"type": "notification"}, user_id)
        assert not tick_pending.done()
        await sse_manager.publish(user_id, "game_ticks", {"tick": 1})
        assert await asyncio.wait_for(tick_pending, 1) == {"tick": 1}
        await asyncio.wait_for(recovered.wait(), 3)
        with pytest.raises(StopAsyncIteration):
            await asyncio.wait_for(pending, 1)
        next_stream = sse_manager.subscribe(user_id, "notifications")
        pending = asyncio.create_task(anext(next_stream))
        event = _notification()
        await worker.send_personal_message(event, user_id)
        assert await asyncio.wait_for(pending, 1) == event
    finally:
        listener = api.listener_task
        await _teardown([pending, tick_pending], [stream, ticks, next_stream], [api, worker])
        assert listener is not None
        assert listener.done()
        assert api.redis is None
        async with fakeredis.aioredis.FakeRedis(server=redis_server) as redis:
            assert (await redis.pubsub_numsub(api.redis_channel))[0][1] == 0


async def test_sustained_outage_keeps_sse_open_and_backs_off_until_recovery(redis_server, monkeypatch) -> None:
    original_listen, original_subscribe, original_sleep = PubSub.listen, PubSub.subscribe, asyncio.sleep
    outage = asyncio.Event()
    delays, resume = asyncio.Queue(), asyncio.Queue()

    async def interrupted_listen(pubsub):
        async for message in original_listen(pubsub):
            if message["type"] == "message":
                outage.set()
                raise RedisConnectionError("injected outage")
            yield message

    async def subscribe(pubsub, *args, **kwargs):
        if outage.is_set():
            raise RedisConnectionError("still unavailable")
        return await original_subscribe(pubsub, *args, **kwargs)

    async def pause_retry(delay):
        if delay >= 1:
            await delays.put(delay)
            await resume.get()
        else:
            await original_sleep(delay)

    monkeypatch.setattr(PubSub, "listen", interrupted_listen)
    monkeypatch.setattr(PubSub, "subscribe", subscribe)
    monkeypatch.setattr(asyncio, "sleep", pause_retry)
    api, worker = ConnectionManager(), ConnectionManager()
    user_id = uuid4()
    stream = sse_manager.subscribe(user_id, "notifications")
    pending = asyncio.create_task(anext(stream))
    try:
        await api.start_redis()
        await worker.send_personal_message({"type": "notification"}, user_id)
        backoff = (1, 2, 4, 8, 16, 30, 30)
        for attempt, expected_delay in enumerate(backoff):
            assert await asyncio.wait_for(delays.get(), 1) == expected_delay
            assert not pending.done(), "Redis retries must not repeatedly disconnect notification SSE"
            if attempt < len(backoff) - 1:
                await resume.put(None)
        outage.clear()
        await resume.put(None)
        with pytest.raises(StopAsyncIteration):
            await asyncio.wait_for(pending, 1)
        await stream.aclose()
        stream = sse_manager.subscribe(user_id, "notifications")
        pending = asyncio.create_task(anext(stream))
        await worker.send_personal_message({"type": "notification"}, user_id)
        assert await asyncio.wait_for(delays.get(), 1) == 1, "Successful subscription must reset backoff"
        assert not pending.done(), "A later outage must keep the recovered SSE stream open"
    finally:
        await _teardown([pending], [stream], [api, worker])


@pytest.mark.parametrize("topic", ["game_ticks", "exploration", "incidents"])
async def test_worker_tick_stream_events_reach_api_sse_exactly_once(redis_server, topic: str) -> None:
    """Ticks run in the worker process; its vault stream events must reach the API's subscribers."""
    api, worker = ConnectionManager(), ConnectionManager()
    worker.streams = SSEManager()  # the worker process's own, subscriber-less memory
    vault_id = uuid4()
    event = {"event_id": str(uuid4()), "type": f"{topic}_event"}
    stream = sse_manager.subscribe(vault_id, topic)
    pending = asyncio.create_task(anext(stream))
    try:
        await api.start_redis()
        await worker.publish_sse(vault_id, topic, event)
        assert await asyncio.wait_for(pending, 1) == event
        # Published on the API itself: delivered locally, and the Redis echo is ignored.
        await api.publish_sse(vault_id, topic, event)
        assert await asyncio.wait_for(anext(stream), 1) == event
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(anext(stream), 0.05)
    finally:
        await _teardown([pending], [stream], [api, worker])
