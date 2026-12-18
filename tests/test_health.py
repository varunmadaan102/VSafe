"""Tests for health endpoints."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from api.database import get_db
from api.index import app


class TestHealth:
    """Tests for health endpoints."""

    def test_health_check(self, client: TestClient):
        """Test health check endpoint."""
        response = client.get("/api/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "healthy"
        assert data["database"] == "connected"
        assert data["supabase"] == "connected"
        assert "timestamp" in data
        assert "version" in data

    def test_readiness_check(self, client: TestClient):
        """Test readiness check endpoint."""
        response = client.get("/api/health/ready")
        assert response.status_code == 200
        assert response.json() == {"ready": True}

    @pytest.mark.parametrize("path", ["/api/health", "/api/health/ready"])
    @pytest.mark.unit
    def test_database_failure_returns_degraded_status(self, client, path, monkeypatch):
        state = {"rolled_back": False}

        class FailedSession:
            def execute(self, *_args, **_kwargs):
                raise OperationalError("SELECT 1", {}, RuntimeError("database unavailable"))

            def rollback(self):
                state["rolled_back"] = True

            def commit(self):
                assert state["rolled_back"]

            def close(self):
                pass

        class FakeSupabaseResponse:
            status_code = 200

        class FakeAsyncClient:
            def __init__(self, **_kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return False

            async def get(self, *_args, **_kwargs):
                return FakeSupabaseResponse()

        def failed_database_dependency():
            db = FailedSession()
            try:
                yield db
                db.commit()
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()

        original_dependency = app.dependency_overrides.get(get_db)
        app.dependency_overrides[get_db] = failed_database_dependency
        monkeypatch.setattr("api.routes.health.httpx.AsyncClient", FakeAsyncClient)
        try:
            response = client.get(path)
        finally:
            if original_dependency is None:
                app.dependency_overrides.pop(get_db, None)
            else:
                app.dependency_overrides[get_db] = original_dependency

        assert response.status_code == 503
        assert state["rolled_back"]