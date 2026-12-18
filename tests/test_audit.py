"""Tests for audit endpoints."""
import uuid

import pytest
from fastapi.testclient import TestClient


class TestAudit:
    """Tests for audit endpoints."""

    @pytest.mark.admin
    def test_list_audit_logs(self, admin_client: TestClient):
        """Test listing audit logs (admin only)."""
        response = admin_client.get("/api/audit")
        assert response.status_code == 200
        data = response.json()
        assert "items" in data
        assert "total" in data
        assert "page" in data
        assert "page_size" in data
        assert "total_pages" in data

    @pytest.mark.admin
    def test_list_audit_logs_with_filters(self, admin_client: TestClient):
        """Test listing audit logs with filters."""
        response = admin_client.get("/api/audit?action=incident_triggered&page=1&page_size=10")
        assert response.status_code == 200
        data = response.json()
        assert "items" in data
        assert "total" in data

    def test_get_incident_audit_trail(self, authenticated_client: TestClient, sample_incident_data):
        """Test getting audit trail for a specific incident."""
        incident_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert incident_response.status_code == 201
        incident_id = incident_response.json()["id"]

        response = authenticated_client.get(f"/api/audit/incident/{incident_id}")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        # Should have at least the incident_triggered event
        assert len(data) >= 1

    def test_audit_stream(self):
        """Test SSE audit stream (admin only)."""
        import asyncio

        from api.models import User, UserRole
        from api.routes.audit import audit_stream

        user = User(
            id=uuid.uuid4(),
            supabase_user_id="audit-stream-test",
            email="audit-stream@example.test",
            role=UserRole.ADMIN,
            profile_completed=True,
        )

        async def first_event():
            response = await audit_stream(user=user)
            assert response.media_type == "text/event-stream"
            first_chunk = await response.body_iterator.__anext__()
            await response.body_iterator.aclose()
            return first_chunk

        assert asyncio.run(first_event()) == ": keep-alive\n\n"