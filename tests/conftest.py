"""Pytest configuration and fixtures for VSafe API tests."""
import os
import uuid
import pytest
import asyncio
from pathlib import Path
from dotenv import dotenv_values, load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import INET, JSONB, UUID as PGUUID
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

TEST_ENV_FILE = Path(__file__).with_name(".env.test")
ROOT_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
test_settings = dotenv_values(TEST_ENV_FILE)
root_settings = dotenv_values(ROOT_ENV_FILE)
load_dotenv(TEST_ENV_FILE, override=True)
load_dotenv(ROOT_ENV_FILE, override=False)
os.environ["APP_ENV"] = "test"

from httpx import ASGITransport, AsyncClient
from fastapi.testclient import TestClient
from supabase import create_client
import httpx

from api.index import app
from api.config import get_settings
from api.auth import get_current_user
from api.database import Base, get_db
from api.models import User, UserRole

LOCAL_EVIDENCE_BYTES = b"VSafe local evidence test"


@compiles(INET, "sqlite")
def compile_inet_for_sqlite(type_, compiler, **kwargs):
    return "TEXT"


@compiles(JSONB, "sqlite")
def compile_jsonb_for_sqlite(type_, compiler, **kwargs):
    return "JSON"


@compiles(PGUUID, "sqlite")
def compile_uuid_for_sqlite(type_, compiler, **kwargs):
    return "CHAR(32)"


class _FakeStorageResponse:
    status_code = 200
    headers = {
        "content-length": str(len(LOCAL_EVIDENCE_BYTES)),
        "content-type": "audio/wav",
    }

    def json(self):
        return {"signedURL": "/object/sign/sos-evidence/local.wav?token=local"}

    async def aiter_bytes(self):
        yield LOCAL_EVIDENCE_BYTES


class _FakeStorageStream:
    async def __aenter__(self):
        return _FakeStorageResponse()

    async def __aexit__(self, *args):
        return False


class _FakeAsyncClient:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def get(self, *args, **kwargs):
        return _FakeStorageResponse()

    async def post(self, *args, **kwargs):
        return _FakeStorageResponse()

    def stream(self, *args, **kwargs):
        return _FakeStorageStream()


class _FakeStorage:
    def from_(self, bucket):
        return self

    def create_signed_upload_url(self, storage_path):
        return {"signedUrl": f"https://storage.test/upload/{storage_path}"}


@pytest.fixture(scope="session")
def event_loop():
    """Create an instance of the default event loop for each test case."""
    loop = asyncio.get_event_loop_policy().new_event_loop()
    yield loop
    loop.close()


@pytest.fixture(scope="function")
def client(local_test_backend):
    """Create a test client for the FastAPI app."""
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="function")
async def async_client():
    """Create an async test client for the FastAPI app."""
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        yield client


@pytest.fixture(scope="function", autouse=True)
def require_test_environment(request):
    """Keep live integration tests isolated; local tests use an in-memory database."""
    if request.node.get_closest_marker("unit"):
        return
    if not TEST_ENV_FILE.exists():
        return
    required = (
        "DATABASE_URL",
        "SUPABASE_URL",
        "SUPABASE_ANON_KEY",
        "SUPABASE_SERVICE_ROLE_KEY",
        "SUPABASE_JWT_SECRET",
        "SECRET_KEY",
        "TEST_USER_EMAIL",
        "TEST_USER_PASSWORD",
        "TEST_ADMIN_EMAIL",
        "TEST_ADMIN_PASSWORD",
    )
    missing = [name for name in required if not test_settings.get(name)]
    if missing:
        pytest.fail(
            "Create tests/.env.test for the dedicated Supabase test project; "
            f"missing required settings: {', '.join(missing)}",
            pytrace=False,
        )
    test_url = test_settings["SUPABASE_URL"].rstrip("/")
    root_url = (root_settings.get("SUPABASE_URL") or "").rstrip("/")
    if root_url and test_url == root_url:
        pytest.fail(
            "tests/.env.test must point to a Supabase project different from the root .env.",
            pytrace=False,
        )


@pytest.fixture(scope="function")
def local_test_backend(monkeypatch):
    """Use isolated SQLite and mocked Supabase storage when no test project is configured."""
    if TEST_ENV_FILE.exists():
        yield None
        return

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    test_session = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    user = User(
        id=uuid.uuid4(),
        supabase_user_id="local-test-user",
        email="local-user@example.test",
        full_name="Local Test User",
        role=UserRole.USER,
        profile_completed=True,
    )
    admin = User(
        id=uuid.uuid4(),
        supabase_user_id="local-test-admin",
        email="local-admin@example.test",
        full_name="Local Test Admin",
        role=UserRole.ADMIN,
        profile_completed=True,
    )
    with test_session() as db:
        db.add_all([user, admin])
        db.commit()

    def override_get_db():
        db = test_session()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    original_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = override_get_db

    class FakeStorageClient:
        storage = _FakeStorage()

    monkeypatch.setattr(
        "api.routes.evidence.create_client",
        lambda *args, **kwargs: FakeStorageClient(),
    )
    monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)

    try:
        yield {"user": user, "admin": admin}
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(original_overrides)
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture
def auth_user_credentials():
    """Get credentials for the dedicated Supabase test user."""
    return {
        "email": os.getenv("TEST_USER_EMAIL", "local-user@example.test"),
        "password": os.getenv("TEST_USER_PASSWORD", "local-test-password"),
    }


@pytest.fixture
def auth_admin_credentials():
    """Get credentials for the dedicated Supabase test admin."""
    return {
        "email": os.getenv("TEST_ADMIN_EMAIL", "local-admin@example.test"),
        "password": os.getenv("TEST_ADMIN_PASSWORD", "local-test-password"),
    }


@pytest.fixture(scope="function")
def supabase_client():
    """Create a Supabase client configured for the dedicated test project."""
    if not TEST_ENV_FILE.exists():
        pytest.skip("Supabase test project is not configured")
    settings = get_settings()
    return create_client(settings.supabase_url, settings.supabase_anon_key)


@pytest.fixture(scope="function")
def auth_token_user(local_test_backend, auth_user_credentials):
    """Get access token for a regular test user."""
    if local_test_backend:
        return "local-test-user-token"
    supabase_client = create_client(get_settings().supabase_url, get_settings().supabase_anon_key)
    try:
        response = supabase_client.auth.sign_in_with_password(auth_user_credentials)
    except Exception as exc:
        pytest.fail(
            f"Could not authenticate TEST_USER_EMAIL ({type(exc).__name__}).",
            pytrace=False,
        )
    if not response.session:
        pytest.fail("Supabase returned no session for TEST_USER_EMAIL.", pytrace=False)
    return response.session.access_token


@pytest.fixture(scope="function")
def auth_token_admin(local_test_backend, auth_admin_credentials):
    """Get access token for an admin user."""
    if local_test_backend:
        return "local-test-admin-token"
    supabase_client = create_client(get_settings().supabase_url, get_settings().supabase_anon_key)
    try:
        response = supabase_client.auth.sign_in_with_password(auth_admin_credentials)
    except Exception as exc:
        pytest.fail(
            f"Could not authenticate TEST_ADMIN_EMAIL ({type(exc).__name__}).",
            pytrace=False,
        )
    if not response.session:
        pytest.fail("Supabase returned no session for TEST_ADMIN_EMAIL.", pytrace=False)
    return response.session.access_token


@pytest.fixture
def authenticated_client(client, auth_token_user, local_test_backend):
    """Create an authenticated test client."""
    if local_test_backend:
        app.dependency_overrides[get_current_user] = lambda: local_test_backend["user"]
    client.headers["Authorization"] = f"Bearer {auth_token_user}"
    return client


@pytest.fixture
def admin_client(client, auth_token_admin, local_test_backend):
    """Create an admin authenticated test client."""
    if local_test_backend:
        app.dependency_overrides[get_current_user] = lambda: local_test_backend["admin"]
    client.headers["Authorization"] = f"Bearer {auth_token_admin}"
    return client


@pytest.fixture
def upload_evidence(authenticated_client, local_test_backend):
    """Create and upload a WAV object using local storage mocks or the test Supabase project."""
    import hashlib

    def upload(filename="test.wav"):
        response = authenticated_client.post(
            "/api/evidence/upload-url",
            json={
                "filename": filename,
                "content_type": "audio/wav",
                "byte_size": len(LOCAL_EVIDENCE_BYTES),
            },
        )
        assert response.status_code == 200
        upload_data = response.json()

        if local_test_backend is None:
            response = httpx.put(
                upload_data["upload_url"],
                content=LOCAL_EVIDENCE_BYTES,
                headers={"Content-Type": "audio/wav"},
                timeout=15.0,
            )
            assert response.is_success

        return upload_data, hashlib.sha256(LOCAL_EVIDENCE_BYTES).hexdigest()

    return upload


# ============================================================================
# Test Data Helpers
# ============================================================================

@pytest.fixture
def unique_idempotency_key():
    """Generate a unique idempotency key for each test."""
    return str(uuid.uuid4())


@pytest.fixture
def sample_user_data():
    """Sample user data for testing."""
    return {
        "email": "test@example.com",
        "password": "password123",
        "full_name": "Test User",
        "role": "user"
    }


@pytest.fixture
def sample_incident_data():
    """Sample incident data for testing."""
    return {
        "idempotency_key": str(uuid.uuid4()),
        "latitude": 12.9716,
        "longitude": 77.5946,
        "accuracy_meters": 10.0,
        "mode": "alarm"
    }


@pytest.fixture
def sample_contact_data():
    """Sample contact data for testing."""
    return {
        "name": "Test Contact",
        "relation": "Friend",
        "phone": "+15551234567",
        "email": "contact@example.com",
        "is_primary": True
    }


@pytest.fixture
def sample_device_data():
    """Sample device data for testing."""
    return {
        "device_name": "Test ESP32",
        "hardware_id": f"ESP32-TEST-{uuid.uuid4()}",
        "firmware_version": "1.0.0"
    }


@pytest.fixture
def sample_safety_report_data():
    """Sample safety report data for testing."""
    return {
        "latitude": 12.9716,
        "longitude": 77.5946,
        "condition": "broken",
        "description": "Test streetlight report"
    }


@pytest.fixture
def sample_cctv_camera_data():
    """Sample CCTV camera data for testing."""
    return {
        "camera_code": "CAM-TEST-001",
        "owner_name": "Test Owner",
        "latitude": 12.9716,
        "longitude": 77.5946,
        "coverage_radius_m": 200,
        "description": "Test camera"
    }


# ============================================================================
# Test Markers
# ============================================================================
