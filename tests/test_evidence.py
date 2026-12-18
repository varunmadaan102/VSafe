"""Tests for evidence endpoints."""
import pytest
from fastapi.testclient import TestClient
import uuid


class TestEvidence:
    """Tests for evidence endpoints."""

    @pytest.mark.auth
    def test_get_upload_url(self, upload_evidence):
        """Test getting an upload URL for evidence."""
        data, _ = upload_evidence()
        assert "upload_url" in data
        assert "storage_path" in data
        assert "expires_in" in data

    @pytest.mark.auth
    def test_get_upload_url_rejects_unsupported_audio_type(self, authenticated_client: TestClient):
        response = authenticated_client.post(
            "/api/evidence/upload-url",
            json={
                "filename": "recording.mp3",
                "content_type": "audio/mpeg",
                "byte_size": 1024,
            },
        )
        assert response.status_code == 400

    @pytest.mark.auth
    def test_get_upload_url_accepts_browser_audio_type(self, authenticated_client: TestClient):
        response = authenticated_client.post(
            "/api/evidence/upload-url",
            json={
                "filename": "recording.webm",
                "content_type": "audio/webm",
                "byte_size": 1024,
            },
        )
        assert response.status_code == 200

    @pytest.mark.auth
    def test_confirm_evidence_upload(self, authenticated_client: TestClient, sample_incident_data, upload_evidence):
        """Test confirming evidence upload."""
        # Create incident first
        incident_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert incident_response.status_code == 201
        incident_id = incident_response.json()["id"]

        # Confirm evidence upload
        upload_data, sha256 = upload_evidence()
        confirm_data = {
            "storage_path": upload_data["storage_path"],
            "incident_id": incident_id,
            "original_filename": "test.wav",
            "client_sha256": sha256,
            "duration_seconds": 10.0
        }
        response = authenticated_client.post("/api/evidence/confirm", json=confirm_data)
        assert response.status_code == 201
        data = response.json()
        assert data["incident_id"] == incident_id
        assert data["original_filename"] == "test.wav"
        assert data["mime_type"] == "audio/wav"
        assert "server_sha256" in data
        assert data["verified_at"] is not None

        list_response = authenticated_client.get("/api/evidence?limit=20")
        assert list_response.status_code == 200
        assert any(item["id"] == data["id"] for item in list_response.json())

    @pytest.mark.auth
    def test_list_incident_evidence(self, authenticated_client: TestClient, sample_incident_data):
        """Test listing evidence for an incident."""
        incident_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert incident_response.status_code == 201
        incident_id = incident_response.json()["id"]

        response = authenticated_client.get(f"/api/evidence/incident/{incident_id}")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)

    @pytest.mark.auth
    def test_get_evidence_download_url(self, authenticated_client: TestClient, sample_incident_data, upload_evidence):
        """Test getting download URL for evidence."""
        incident_response = authenticated_client.post("/api/incidents", json=sample_incident_data)
        assert incident_response.status_code == 201
        incident_id = incident_response.json()["id"]

        # First upload some evidence
        upload_data, sha256 = upload_evidence("evidence.wav")
        confirm_data = {
            "storage_path": upload_data["storage_path"],
            "incident_id": incident_id,
            "original_filename": "evidence.wav",
            "client_sha256": sha256,
            "duration_seconds": 5.0
        }
        confirm_response = authenticated_client.post("/api/evidence/confirm", json=confirm_data)
        assert confirm_response.status_code == 201

        # Get evidence list
        list_response = authenticated_client.get(f"/api/evidence/incident/{incident_id}")
        assert list_response.status_code == 200
        evidence_list = list_response.json()

        if evidence_list:
            evidence_id = evidence_list[0]["id"]
            response = authenticated_client.get(f"/api/evidence/{evidence_id}/download-url")
            assert response.status_code == 200
            data = response.json()
            assert "download_url" in data
            assert "expires_in" in data