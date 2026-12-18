"""Tests for incidents endpoints."""
import pytest
from fastapi.testclient import TestClient
import uuid


class TestIncidents:
    """Tests for incident endpoints."""

    @pytest.mark.auth
    def test_create_incident(self, authenticated_client: TestClient, sample_incident_data):
        """Test creating an incident."""
        response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert response.status_code == 201
        data = response.json()
        assert data["status"] == "active"
        assert data["mode"] == sample_incident_data["mode"]
        assert data["latitude"] == sample_incident_data["latitude"]
        assert data["longitude"] == sample_incident_data["longitude"]
        assert "id" in data
        assert "idempotency_key" in data
        assert data["idempotency_key"] == sample_incident_data["idempotency_key"]

    @pytest.mark.auth
    def test_create_incident_idempotent(self, authenticated_client: TestClient, sample_incident_data):
        """Test idempotent incident creation."""
        # First request
        response1 = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert response1.status_code == 201
        data1 = response1.json()

        # Second request with same idempotency key
        response2 = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert response2.status_code == 201
        data2 = response2.json()

        # Should return the same incident
        assert data1["id"] == data2["id"]
        assert data1["idempotency_key"] == data2["idempotency_key"]

    @pytest.mark.auth
    def test_get_active_incident(self, authenticated_client: TestClient, sample_incident_data):
        """Test getting active incident."""
        # Create incident first
        create_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert create_response.status_code == 201

        # Get active incident
        response = authenticated_client.get("/api/incidents/active")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "active"


    @pytest.mark.admin
    def test_resolve_incident_admin(self, admin_client: TestClient, sample_incident_data):
        """Test resolving incident (admin only)."""
        # Create incident first
        create_response = admin_client.post("/api/incidents", json=sample_incident_data)
        assert create_response.status_code == 201
        incident_id = create_response.json()["id"]

        response = admin_client.post(f"/api/incidents/{incident_id}/resolve")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "resolved"

    @pytest.mark.auth
    def test_list_incidents(self, authenticated_client: TestClient, sample_incident_data):
        """Test listing incidents."""
        # Create a couple of incidents
        for i in range(3):
            data = sample_incident_data.copy()
            data["idempotency_key"] = f"test-key-{uuid.uuid4()}"
            response = authenticated_client.post("/api/incidents", json=data)
            assert response.status_code == 201
            if i < 2:
                cancellation = authenticated_client.post(
                    f"/api/incidents/{response.json()['id']}/cancel",
                    json={"idempotency_key": str(uuid.uuid4())},
                )
                assert cancellation.status_code == 200

        response = authenticated_client.get("/api/incidents")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        assert len(data) >= 3

    @pytest.mark.auth
    def test_trigger_contact_notifications(self, authenticated_client: TestClient, sample_incident_data):
        """Test triggering contact notifications."""
        create_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert create_response.status_code == 201
        incident_id = create_response.json()["id"]

        response = authenticated_client.post(f"/api/incidents/{incident_id}/notify-contacts")
        assert response.status_code == 503
        assert response.json()["detail"] == "Contact notification delivery is not configured"

    @pytest.mark.auth
    def test_get_incident_by_id(self, authenticated_client: TestClient, sample_incident_data):
        """Test getting incident by ID."""
        # Create incident first
        create_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert create_response.status_code == 201
        incident_id = create_response.json()["id"]

        # Get incident by ID
        response = authenticated_client.get(f"/api/incidents/{incident_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == incident_id

    @pytest.mark.auth
    def test_cancel_incident(self, authenticated_client: TestClient, sample_incident_data):
        """Test canceling an incident."""
        # Create incident first
        create_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert create_response.status_code == 201
        incident_id = create_response.json()["id"]
        idempotency_key = sample_incident_data["idempotency_key"]

        # Cancel incident
        response = authenticated_client.post(
            f"/api/incidents/{incident_id}/cancel",
            json={"idempotency_key": idempotency_key}
        )
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "cancelled"
        assert data["id"] == incident_id

    @pytest.mark.auth
    def test_update_incident_mode(self, authenticated_client: TestClient, sample_incident_data):
        """Test updating incident mode."""
        # Create incident first
        create_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert create_response.status_code == 201
        incident_id = create_response.json()["id"]

        # Update mode
        new_mode = "silent" if sample_incident_data["mode"] == "alarm" else "alarm"
        response = authenticated_client.patch(
            f"/api/incidents/{incident_id}/mode",
            json={"mode": new_mode}
        )
        assert response.status_code == 200
        data = response.json()
        assert data["mode"] == new_mode