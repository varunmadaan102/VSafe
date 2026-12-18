"""Tests for device endpoints."""
import uuid

import pytest
from fastapi.testclient import TestClient


class TestDevices:
    """Tests for device endpoints."""

    @pytest.mark.auth
    def test_enroll_device(self, authenticated_client: TestClient, sample_device_data):
        """Test enrolling a device."""
        response = authenticated_client.post("/api/devices/enroll", json=sample_device_data)
        assert response.status_code == 201
        data = response.json()
        assert data["device_name"] == sample_device_data["device_name"]
        assert data["hardware_id"] == sample_device_data["hardware_id"]
        assert data["firmware_version"] == sample_device_data["firmware_version"]
        assert data["is_active"] is True

    @pytest.mark.auth
    def test_list_devices(self, authenticated_client: TestClient):
        """Test listing devices."""
        response = authenticated_client.get("/api/devices")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)

    @pytest.mark.auth
    def test_get_device(self, authenticated_client: TestClient):
        """Test getting a specific device."""
        device_data = {
            "device_name": "Test Device",
            "hardware_id": f"TEST-{uuid.uuid4()}",
            "firmware_version": "1.0.0"
        }
        create_response = authenticated_client.post("/api/devices/enroll", json=device_data)
        assert create_response.status_code == 201
        device_id = create_response.json()["id"]

        response = authenticated_client.get(f"/api/devices/{device_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == device_id

    @pytest.mark.auth
    def test_device_heartbeat(self, authenticated_client: TestClient):
        """Test device heartbeat."""
        device_data = {
            "device_name": "Test Device",
            "hardware_id": f"TEST-{uuid.uuid4()}",
            "firmware_version": "1.0.0"
        }
        create_response = authenticated_client.post("/api/devices/enroll", json=device_data)
        assert create_response.status_code == 201
        device_id = create_response.json()["id"]

        response = authenticated_client.patch(
            f"/api/devices/{device_id}/heartbeat",
            json={"firmware_version": "1.0.1"}
        )
        assert response.status_code == 200
        data = response.json()
        assert data["firmware_version"] == "1.0.1"
        assert data["last_seen_at"] is not None

    @pytest.mark.auth
    def test_delete_device(self, authenticated_client: TestClient):
        """Test deleting a device."""
        device_data = {
            "device_name": "Test Device",
            "hardware_id": f"TEST-{uuid.uuid4()}",
            "firmware_version": "1.0.0"
        }
        create_response = authenticated_client.post("/api/devices/enroll", json=device_data)
        assert create_response.status_code == 201
        device_id = create_response.json()["id"]

        response = authenticated_client.delete(f"/api/devices/{device_id}")
        assert response.status_code == 204

        # Verify deletion
        get_response = authenticated_client.get(f"/api/devices/{device_id}")
        assert get_response.status_code == 404