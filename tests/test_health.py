"""Tests for health endpoints."""
import pytest
from fastapi.testclient import TestClient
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