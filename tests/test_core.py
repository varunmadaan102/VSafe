import uuid

import pytest
from pydantic import ValidationError

from api.config import Settings
from api.database import get_db
from api.index import app
from api.schemas import IncidentCreate, ProfileSetupRequest


@pytest.mark.unit
def test_postgresql_urls_use_the_installed_psycopg_driver():
    settings = Settings(
        _env_file=None,
        DATABASE_URL="postgresql://user:password@db.example/app",
        SUPABASE_URL="https://test.supabase.co",
        SUPABASE_ANON_KEY="test",
        SUPABASE_SERVICE_ROLE_KEY="test",
        SUPABASE_JWT_SECRET="test",
        SECRET_KEY="test",
    )

    assert settings.database_url.startswith("postgresql+psycopg://")


@pytest.mark.unit
def test_database_dependency_commits_successful_requests(monkeypatch):
    class FakeSession:
        committed = False
        rolled_back = False
        closed = False

        def commit(self):
            self.committed = True

        def rollback(self):
            self.rolled_back = True

        def close(self):
            self.closed = True

    session = FakeSession()
    monkeypatch.setattr("api.database.SessionLocal", lambda: session)
    dependency = get_db()

    assert next(dependency) is session
    with pytest.raises(StopIteration):
        next(dependency)

    assert session.committed
    assert not session.rolled_back
    assert session.closed


@pytest.mark.unit
def test_database_dependency_rolls_back_failed_requests(monkeypatch):
    class FakeSession:
        rolled_back = False
        closed = False

        def commit(self):
            pytest.fail("Failed requests must not commit")

        def rollback(self):
            self.rolled_back = True

        def close(self):
            self.closed = True

    session = FakeSession()
    monkeypatch.setattr("api.database.SessionLocal", lambda: session)
    dependency = get_db()
    next(dependency)

    with pytest.raises(RuntimeError, match="request failed"):
        dependency.throw(RuntimeError("request failed"))

    assert session.rolled_back
    assert session.closed


@pytest.mark.unit
def test_profile_setup_rejects_client_selected_roles():
    with pytest.raises(ValidationError):
        ProfileSetupRequest.model_validate({"full_name": "Test User", "role": "admin"})


@pytest.mark.unit
def test_incident_can_be_created_without_location():
    incident = IncidentCreate.model_validate({"idempotency_key": "i" * 36})

    assert incident.latitude is None
    assert incident.longitude is None


@pytest.mark.unit
def test_incident_rejects_partial_location():
    with pytest.raises(ValidationError):
        IncidentCreate.model_validate({
            "idempotency_key": "i" * 36,
            "latitude": 51.5,
        })


def test_new_sos_request_reuses_existing_active_incident(
    authenticated_client, sample_incident_data
):
    first = authenticated_client.post("/api/incidents", json=sample_incident_data)
    assert first.status_code == 201

    second_request = {
        **sample_incident_data,
        "idempotency_key": str(uuid.uuid4()),
    }
    second = authenticated_client.post("/api/incidents", json=second_request)
    assert second.status_code == 201
    assert second.json()["id"] == first.json()["id"]


@pytest.mark.unit
def test_allowed_origins_accepts_comma_separated_values():
    settings = Settings(
        _env_file=None,
        DATABASE_URL="postgresql://test",
        SUPABASE_URL="https://test.supabase.co",
        SUPABASE_ANON_KEY="test",
        SUPABASE_SERVICE_ROLE_KEY="test",
        SUPABASE_JWT_SECRET="test",
        SECRET_KEY="test",
        ALLOWED_ORIGINS="https://app.example, https://admin.example",
    )

    assert settings.cors_origins == ["https://app.example", "https://admin.example"]


@pytest.mark.unit
def test_allowed_origins_accepts_json_string_arrays():
    settings = Settings(
        _env_file=None,
        DATABASE_URL="postgresql://test",
        SUPABASE_URL="https://test.supabase.co",
        SUPABASE_ANON_KEY="test",
        SUPABASE_SERVICE_ROLE_KEY="test",
        SUPABASE_JWT_SECRET="test",
        SECRET_KEY="test",
        ALLOWED_ORIGINS='["https://app.example", "https://admin.example"]',
    )

    assert settings.cors_origins == ["https://app.example", "https://admin.example"]


@pytest.mark.unit
def test_production_settings_reject_insecure_cors_origins():
    with pytest.raises(ValidationError, match="ALLOWED_ORIGINS"):
        Settings(
            _env_file=None,
            APP_ENV="production",
            DATABASE_URL="postgresql://test",
            SUPABASE_URL="https://test.supabase.co",
            SUPABASE_ANON_KEY="test",
            SUPABASE_SERVICE_ROLE_KEY="test",
            SUPABASE_JWT_SECRET="test",
            SECRET_KEY="test",
            FRONTEND_URL="https://app.example",
            ALLOWED_ORIGINS="*",
        )


@pytest.mark.unit
def test_vercel_defaults_to_production_and_uses_deployment_origin(monkeypatch):
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("VERCEL_ENV", "production")
    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "vsafe-mauve.vercel.app")
    monkeypatch.setenv("VERCEL_URL", "vsafe-deployment.vercel.app")

    settings = Settings(
        _env_file=None,
        DATABASE_URL="postgresql://test",
        SUPABASE_URL="https://test.supabase.co",
        SUPABASE_ANON_KEY="test",
        SUPABASE_SERVICE_ROLE_KEY="test",
        SECRET_KEY="test",
    )

    assert settings.is_production
    assert settings.frontend_url == "https://vsafe-mauve.vercel.app"
    assert settings.cors_origins == ["https://vsafe-mauve.vercel.app"]


@pytest.mark.unit
def test_vercel_never_uses_development_schema_creation_mode(monkeypatch):
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("VERCEL_ENV", "production")
    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "vsafe-mauve.vercel.app")

    settings = Settings(
        _env_file=None,
        APP_ENV="development",
        DATABASE_URL="postgresql://test",
        SUPABASE_URL="https://test.supabase.co",
        SUPABASE_ANON_KEY="test",
        SUPABASE_SERVICE_ROLE_KEY="test",
        SECRET_KEY="test",
    )

    assert settings.is_production
    assert not settings.is_test


@pytest.mark.unit
def test_non_vercel_settings_keep_local_development_defaults(monkeypatch):
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.delenv("VERCEL_URL", raising=False)
    monkeypatch.delenv("VERCEL_PROJECT_PRODUCTION_URL", raising=False)

    settings = Settings(
        _env_file=None,
        DATABASE_URL="postgresql://test",
        SUPABASE_URL="https://test.supabase.co",
        SUPABASE_ANON_KEY="test",
        SUPABASE_SERVICE_ROLE_KEY="test",
        SECRET_KEY="test",
    )

    assert settings.app_env == "development"
    assert settings.frontend_url == "http://localhost:3000"
    assert settings.cors_origins == ["http://localhost:3000"]


@pytest.mark.unit
def test_api_routes_are_mounted_under_api_prefix():
    paths = {route.path for route in app.routes}

    assert "/api/auth/profile" in paths
    assert "/api/users/me" in paths
