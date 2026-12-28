"""Requests must queue for database connections without locking up."""
import asyncio

import anyio
import httpx

from app.databases import database
from app.main import app

# More than the 40 worker threads plus the 10 pooled connections. That is
# where threads waiting for a connection used to block the very requests
# holding one, until the pool timed out and returned 500s.
BURST = 80


def test_a_burst_larger_than_the_pool_is_served(verified_user):
    async def burst():
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await asyncio.gather(*(
                client.get("/me", headers=verified_user["headers"]) for _ in range(BURST)
            ))

    codes = [r.status_code for r in asyncio.run(burst())]
    assert codes == [200] * BURST


def test_waiting_too_long_for_a_connection_is_a_503(client, verified_user, monkeypatch):
    monkeypatch.setattr(database, "_db_slots", anyio.Semaphore(0))
    monkeypatch.setattr(database, "DB_WAIT_SECONDS", 0.05)
    resp = client.get("/me", headers=verified_user["headers"])
    assert resp.status_code == 503
    assert resp.headers["Retry-After"]
    assert resp.json()["type"].endswith("/unavailable")
