"""Tests for contacts endpoints."""
import pytest
from fastapi.testclient import TestClient


class TestContacts:
    """Tests for trusted contacts endpoints."""

    @pytest.mark.auth
    def test_create_contact(self, authenticated_client: TestClient, sample_contact_data):
        """Test creating a trusted contact."""
        response = authenticated_client.post("/api/contacts", json=sample_contact_data)
        assert response.status_code == 201
        data = response.json()
        assert data["name"] == sample_contact_data["name"]
        assert data["relation"] == sample_contact_data["relation"]
        assert data["phone"] == sample_contact_data["phone"]
        assert data["email"] == sample_contact_data["email"]
        assert data["is_primary"] == sample_contact_data["is_primary"]
        assert "id" in data

    @pytest.mark.auth
    def test_only_one_contact_remains_primary(self, authenticated_client: TestClient):
        first = authenticated_client.post(
            "/api/contacts",
            json={"name": "First", "is_primary": True},
        )
        second = authenticated_client.post(
            "/api/contacts",
            json={"name": "Second", "is_primary": True},
        )
        assert first.status_code == 201
        assert second.status_code == 201

        contacts = authenticated_client.get("/api/contacts").json()
        primary_contacts = [contact for contact in contacts if contact["is_primary"]]
        assert [contact["id"] for contact in primary_contacts] == [second.json()["id"]]

    @pytest.mark.auth
    def test_list_contacts(self, authenticated_client: TestClient, sample_contact_data):
        """Test listing contacts."""
        # Create a contact first
        authenticated_client.post("/api/contacts", json=sample_contact_data)

        response = authenticated_client.get("/api/contacts")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        assert len(data) >= 1

    @pytest.mark.auth
    def test_get_contact(self, authenticated_client: TestClient, sample_contact_data):
        """Test getting a specific contact."""
        # Create contact first
        create_response = authenticated_client.post("/api/contacts", json=sample_contact_data)
        assert create_response.status_code == 201
        contact_id = create_response.json()["id"]

        response = authenticated_client.get(f"/api/contacts/{contact_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == contact_id

    @pytest.mark.auth
    def test_update_contact(self, authenticated_client: TestClient, sample_contact_data):
        """Test updating a contact."""
        # Create contact first
        create_response = authenticated_client.post("/api/contacts", json=sample_contact_data)
        assert create_response.status_code == 201
        contact_id = create_response.json()["id"]

        # Update contact
        update_data = {"name": "Updated Name", "relation": "Family"}
        response = authenticated_client.patch(f"/api/contacts/{contact_id}", json=update_data)
        assert response.status_code == 200
        data = response.json()
        assert data["name"] == "Updated Name"
        assert data["relation"] == "Family"

    @pytest.mark.auth
    def test_delete_contact(self, authenticated_client: TestClient, sample_contact_data):
        """Test deleting a contact."""
        create_response = authenticated_client.post("/api/contacts", json=sample_contact_data)
        assert create_response.status_code == 201
        contact_id = create_response.json()["id"]

        response = authenticated_client.delete(f"/api/contacts/{contact_id}")
        assert response.status_code == 204

        # Verify deletion
        get_response = authenticated_client.get(f"/api/contacts/{contact_id}")
        assert get_response.status_code == 404

    @pytest.mark.auth
    def test_contacts_cannot_self_acknowledge_notifications(self, authenticated_client: TestClient):
        response = authenticated_client.post(
            "/api/contacts/notifications/00000000-0000-0000-0000-000000000001/acknowledge"
        )
        assert response.status_code == 404