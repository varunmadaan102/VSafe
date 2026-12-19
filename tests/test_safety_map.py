"""Tests for safety map endpoints."""
import pytest
from fastapi.testclient import TestClient


class TestSafetyMap:
    """Tests for safety map endpoints."""

    @pytest.mark.auth
    def test_create_safety_report(self, authenticated_client: TestClient):
        """Test creating a safety report."""
        report_data = {
            "latitude": 12.9716,
            "longitude": 77.5946,
            "condition": "broken",
            "description": "Streetlight is broken"
        }
        response = authenticated_client.post("/api/safety-map/reports", json=report_data)
        assert response.status_code == 201
        data = response.json()
        assert data["condition"] == "broken"
        assert data["provenance"] == "community_submitted"
        assert data["latitude"] == 12.9716
        assert data["longitude"] == 77.5946

    @pytest.mark.auth
    def test_list_safety_reports(self, authenticated_client: TestClient):
        """Test listing and serializing non-empty safety report pages."""
        create_response = authenticated_client.post(
            "/api/safety-map/reports",
            json={
                "latitude": 12.9716,
                "longitude": 77.5946,
                "condition": "broken",
                "description": "Streetlight is broken",
            },
        )
        assert create_response.status_code == 201

        response = authenticated_client.get("/api/safety-map/reports")
        assert response.status_code == 200
        data = response.json()
        assert "items" in data
        assert len(data["items"]) == 1
        assert data["items"][0]["condition"] == "broken"
        assert "total" in data
        assert "page" in data
        assert "page_size" in data
        assert "total_pages" in data

    @pytest.mark.auth
    def test_get_safety_report(self, authenticated_client: TestClient):
        """Test getting a specific safety report."""
        # Create report first
        report_data = {
            "latitude": 12.9716,
            "longitude": 77.5946,
            "condition": "working",
            "description": "Working fine"
        }
        create_response = authenticated_client.post("/api/safety-map/reports", json=report_data)
        assert create_response.status_code == 201
        report_id = create_response.json()["id"]

        response = authenticated_client.get(f"/api/safety-map/reports/{report_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == report_id

    @pytest.mark.auth
    def test_update_safety_report(self, authenticated_client: TestClient):
        """Test updating a safety report."""
        report_data = {
            "latitude": 12.9716,
            "longitude": 77.5946,
            "condition": "broken",
            "description": "Streetlight is broken"
        }
        create_response = authenticated_client.post("/api/safety-map/reports", json=report_data)
        assert create_response.status_code == 201
        report_id = create_response.json()["id"]

        update_data = {
            "condition": "working",
            "description": "Streetlight has been repaired"
        }
        response = authenticated_client.patch(f"/api/safety-map/reports/{report_id}", json=update_data)
        assert response.status_code == 200
        data = response.json()
        assert data["condition"] == "working"

    @pytest.mark.admin
    def test_verify_safety_report(self, admin_client: TestClient):
        """Test verifying a safety report (admin only)."""
        report_data = {
            "latitude": 12.9716,
            "longitude": 77.5946,
            "condition": "flickering",
            "description": "Streetlight flickering"
        }
        create_response = admin_client.post("/api/safety-map/reports", json=report_data)
        assert create_response.status_code == 201
        report_id = create_response.json()["id"]

        response = admin_client.post(
            f"/api/safety-map/reports/{report_id}/verify",
            json={"provenance": "officially_verified"}
        )
        assert response.status_code == 200
        data = response.json()
        assert data["provenance"] == "officially_verified"

    @pytest.mark.admin
    def test_resolve_safety_report(self, admin_client: TestClient):
        """Test resolving a safety report (admin only)."""
        report_data = {
            "latitude": 12.9716,
            "longitude": 77.5946,
            "condition": "broken",
            "description": "Streetlight broken"
        }
        create_response = admin_client.post("/api/safety-map/reports", json=report_data)
        assert create_response.status_code == 201
        report_id = create_response.json()["id"]

        response = admin_client.post(f"/api/safety-map/reports/{report_id}/resolve")
        assert response.status_code == 200
        data = response.json()
        assert data["resolved_at"] is not None

    @pytest.mark.auth
    def test_delete_safety_report(self, authenticated_client: TestClient):
        """Test deleting a safety report."""
        report_data = {
            "latitude": 12.9716,
            "longitude": 77.5946,
            "condition": "dark_zone",
            "description": "Dark zone"
        }
        create_response = authenticated_client.post("/api/safety-map/reports", json=report_data)
        assert create_response.status_code == 201
        report_id = create_response.json()["id"]

        response = authenticated_client.delete(f"/api/safety-map/reports/{report_id}")
        assert response.status_code == 204

        get_response = authenticated_client.get(f"/api/safety-map/reports/{report_id}")
        assert get_response.status_code == 404