"""Tests for CCTV endpoints."""
import uuid

import pytest
from fastapi.testclient import TestClient


class TestCCTV:
    """Tests for CCTV endpoints."""

    @pytest.mark.auth
    def test_register_camera(self, authenticated_client: TestClient):
        """Test registering a CCTV camera."""
        camera_data = {
            "camera_code": f"CAM-{uuid.uuid4().hex.upper()}",
            "owner_name": "Test Owner",
            "latitude": 12.9716,
            "longitude": 77.5946,
            "coverage_radius_m": 200,
            "description": "Front entrance camera"
        }
        response = authenticated_client.post("/api/cctv/cameras", json=camera_data)
        assert response.status_code == 201
        data = response.json()
        assert data["camera_code"] == camera_data["camera_code"]
        assert data["owner_name"] == "Test Owner"
        assert data["coverage_radius_m"] == 200
        assert data["is_active"] is True

    @pytest.mark.auth
    def test_list_cameras(self, authenticated_client: TestClient):
        """Test listing cameras."""
        response = authenticated_client.get("/api/cctv/cameras")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)

    @pytest.mark.auth
    def test_get_camera(self, authenticated_client: TestClient):
        """Test getting a specific camera."""
        camera_data = {
            "camera_code": f"CAM-{uuid.uuid4().hex.upper()}",
            "owner_name": "Test Owner 2",
            "latitude": 12.9716,
            "longitude": 77.5946,
            "coverage_radius_m": 150
        }
        create_response = authenticated_client.post("/api/cctv/cameras", json=camera_data)
        assert create_response.status_code == 201
        camera_id = create_response.json()["id"]

        response = authenticated_client.get(f"/api/cctv/cameras/{camera_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == camera_id

    @pytest.mark.auth
    def test_update_camera(self, authenticated_client: TestClient):
        """Test updating a camera."""
        camera_data = {
            "camera_code": f"CAM-{uuid.uuid4().hex.upper()}",
            "owner_name": "Test Owner 3",
            "latitude": 12.9716,
            "longitude": 77.5946,
            "coverage_radius_m": 200
        }
        create_response = authenticated_client.post("/api/cctv/cameras", json=camera_data)
        assert create_response.status_code == 201
        camera_id = create_response.json()["id"]

        update_data = {
            "coverage_radius_m": 300,
            "description": "Updated coverage"
        }
        response = authenticated_client.patch(f"/api/cctv/cameras/{camera_id}", json=update_data)
        assert response.status_code == 200
        data = response.json()
        assert data["coverage_radius_m"] == 300

    @pytest.mark.auth
    def test_delete_camera(self, authenticated_client: TestClient):
        """Test deleting a camera."""
        camera_data = {
            "camera_code": f"CAM-{uuid.uuid4().hex.upper()}",
            "owner_name": "Test Owner 4",
            "latitude": 12.9716,
            "longitude": 77.5946,
            "coverage_radius_m": 200
        }
        create_response = authenticated_client.post("/api/cctv/cameras", json=camera_data)
        assert create_response.status_code == 201
        camera_id = create_response.json()["id"]

        response = authenticated_client.delete(f"/api/cctv/cameras/{camera_id}")
        assert response.status_code == 204

        get_response = authenticated_client.get(f"/api/cctv/cameras/{camera_id}")
        assert get_response.status_code == 404

    @pytest.mark.auth
    def test_cameras_near_incident(self, authenticated_client: TestClient, sample_incident_data):
        """Test finding cameras near an incident."""
        incident_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert incident_response.status_code == 201
        incident_id = incident_response.json()["id"]

        response = authenticated_client.get(f"/api/cctv/cameras/near-incident/{incident_id}")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)

    @pytest.mark.admin
    def test_request_footage(self, admin_client: TestClient, sample_incident_data):
        """Test requesting footage from a camera."""
        # First create a camera
        camera_data = {
            "camera_code": f"CAM-{uuid.uuid4().hex.upper()}",
            "owner_name": "Test Owner 5",
            "latitude": 12.9716,
            "longitude": 77.5946,
            "coverage_radius_m": 200
        }
        camera_response = admin_client.post("/api/cctv/cameras", json=camera_data)
        assert camera_response.status_code == 201
        camera_id = camera_response.json()["id"]

        # Create incident
        incident_response = admin_client.post("/api/incidents", json=sample_incident_data)
        assert incident_response.status_code == 201
        incident_id = incident_response.json()["id"]

        # Request footage
        request_data = {
            "camera_id": camera_id,
            "incident_id": incident_id,
            "request_message": "Please provide footage from 8-9 PM"
        }
        response = admin_client.post("/api/cctv/requests", json=request_data)
        assert response.status_code == 201
        data = response.json()
        assert data["status"] == "pending"

    @pytest.mark.admin
    def test_list_footage_requests(self, admin_client: TestClient):
        """Test listing footage requests."""
        response = admin_client.get("/api/cctv/requests")
        assert response.status_code == 200
        data = response.json()
        assert "items" in data
        assert "total" in data