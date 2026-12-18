import base64
import time

from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    NoEncryption,
    PrivateFormat,
)
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from jose import jwt
import pytest

from api import auth


def _b64url(value: int) -> str:
    length = max(1, (value.bit_length() + 7) // 8)
    encoded = base64.urlsafe_b64encode(value.to_bytes(length, "big"))
    return encoded.rstrip(b"=").decode("ascii")


def _make_key_pair(algorithm: str):
    if algorithm == "ES256":
        private_key = ec.generate_private_key(ec.SECP256R1())
        numbers = private_key.public_key().public_numbers()
        jwk = {
            "kty": "EC",
            "crv": "P-256",
            "x": _b64url(numbers.x),
            "y": _b64url(numbers.y),
        }
    else:
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        numbers = private_key.public_key().public_numbers()
        jwk = {
            "kty": "RSA",
            "n": _b64url(numbers.n),
            "e": _b64url(numbers.e),
        }

    jwk.update({"kid": "test-key", "alg": algorithm, "use": "sig"})
    return private_key, jwk


def _make_token(
    private_key,
    algorithm: str,
    audience: str = "authenticated",
    kid: str = "test-key",
    issuer: str = auth._supabase_issuer,
) -> str:
    signing_key = private_key
    if algorithm == "RS256":
        signing_key = private_key.private_bytes(
            encoding=Encoding.PEM,
            format=PrivateFormat.PKCS8,
            encryption_algorithm=NoEncryption(),
        )
    return jwt.encode(
        {
            "sub": "00000000-0000-0000-0000-000000000001",
            "email": "user@example.test",
            "aud": audience,
            "iss": issuer,
            "exp": int(time.time()) + 600,
        },
        signing_key,
        algorithm=algorithm,
        headers={"kid": kid},
    )


@pytest.mark.unit
@pytest.mark.parametrize("algorithm", ["ES256", "RS256"])
@pytest.mark.asyncio
async def test_verifies_supabase_asymmetric_signing_keys(monkeypatch, algorithm):
    private_key, jwk = _make_key_pair(algorithm)
    token = _make_token(private_key, algorithm)

    async def load_jwks(force_refresh=False):
        return [jwk]

    monkeypatch.setattr(auth, "_load_supabase_jwks", load_jwks)

    payload = await auth._verify_supabase_token(token)

    assert payload["sub"] == "00000000-0000-0000-0000-000000000001"


@pytest.mark.unit
@pytest.mark.asyncio
async def test_refreshes_jwks_once_when_signing_key_is_not_cached(monkeypatch):
    private_key, jwk = _make_key_pair("ES256")
    token = _make_token(private_key, "ES256")
    calls = []

    async def load_jwks(force_refresh=False):
        calls.append(force_refresh)
        return [jwk] if force_refresh else [{"kid": "previous-key"}]

    monkeypatch.setattr(auth, "_load_supabase_jwks", load_jwks)

    payload = await auth._verify_supabase_token(token)

    assert payload["aud"] == "authenticated"
    assert calls == [False, True]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_rejects_asymmetric_token_with_invalid_signature(monkeypatch):
    signing_key, _ = _make_key_pair("ES256")
    _, different_jwk = _make_key_pair("ES256")
    token = _make_token(signing_key, "ES256")

    async def load_jwks(force_refresh=False):
        return [different_jwk]

    monkeypatch.setattr(auth, "_load_supabase_jwks", load_jwks)

    with pytest.raises(auth.AuthError):
        await auth._verify_supabase_token(token)


@pytest.mark.unit
@pytest.mark.asyncio
async def test_rejects_token_with_wrong_audience(monkeypatch):
    private_key, jwk = _make_key_pair("ES256")
    token = _make_token(private_key, "ES256", audience="other")

    async def load_jwks(force_refresh=False):
        return [jwk]

    monkeypatch.setattr(auth, "_load_supabase_jwks", load_jwks)

    with pytest.raises(auth.AuthError):
        await auth._verify_supabase_token(token)


@pytest.mark.unit
@pytest.mark.asyncio
async def test_rejects_token_with_wrong_issuer(monkeypatch):
    private_key, jwk = _make_key_pair("ES256")
    token = _make_token(private_key, "ES256", issuer="https://untrusted.example/auth/v1")

    async def load_jwks(force_refresh=False):
        return [jwk]

    monkeypatch.setattr(auth, "_load_supabase_jwks", load_jwks)

    with pytest.raises(auth.AuthError):
        await auth._verify_supabase_token(token)


@pytest.mark.unit
@pytest.mark.asyncio
async def test_verifies_legacy_hs256_token(monkeypatch):
    monkeypatch.setattr(auth.settings, "algorithm", "HS256")
    monkeypatch.setattr(auth.settings, "supabase_jwt_secret", "unit-test-signing-secret")
    token = _make_token("unit-test-signing-secret", "HS256")

    payload = await auth._verify_supabase_token(token)

    assert payload["aud"] == "authenticated"


@pytest.mark.unit
@pytest.mark.asyncio
async def test_requires_legacy_secret_for_hs256_token(monkeypatch):
    monkeypatch.setattr(auth.settings, "algorithm", "HS256")
    monkeypatch.setattr(auth.settings, "supabase_jwt_secret", None)
    token = _make_token("unit-test-signing-secret", "HS256")

    with pytest.raises(HTTPException) as error:
        await auth._verify_supabase_token(token)

    assert error.value.status_code == 503


@pytest.mark.unit
@pytest.mark.asyncio
async def test_rejects_unsupported_algorithm():
    token = _make_token("unit-test-signing-secret", "HS512")

    with pytest.raises(auth.AuthError):
        await auth._verify_supabase_token(token)


@pytest.mark.unit
@pytest.mark.asyncio
async def test_optional_auth_does_not_hide_jwks_outage(monkeypatch):
    async def unavailable(*args, **kwargs):
        raise HTTPException(status_code=503, detail="Unable to validate access token")

    monkeypatch.setattr(auth, "get_current_user", unavailable)
    credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials="token")

    with pytest.raises(HTTPException) as error:
        await auth.get_current_user_optional(credentials, db=None)

    assert error.value.status_code == 503


@pytest.mark.unit
@pytest.mark.asyncio
async def test_loads_jwks_from_supabase_and_caches_response(monkeypatch):
    requests = []
    jwks_payload = {"keys": [{"kid": "test-key", "kty": "EC"}]}

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return jwks_payload

    class FakeClient:
        def __init__(self, timeout):
            assert timeout == 5.0

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url):
            requests.append(url)
            return FakeResponse()

    monkeypatch.setattr(auth, "_jwks_cache", {})
    monkeypatch.setattr(auth.httpx, "AsyncClient", FakeClient)
    expected_url = f"{auth.settings.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"

    first = await auth._load_supabase_jwks()
    second = await auth._load_supabase_jwks()

    assert first == second == jwks_payload["keys"]
    assert requests == [expected_url]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_jwks_request_failure_returns_service_unavailable(monkeypatch):
    class FakeClient:
        def __init__(self, timeout):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url):
            raise auth.httpx.ConnectError("network unavailable")

    monkeypatch.setattr(auth, "_jwks_cache", {})
    monkeypatch.setattr(auth.httpx, "AsyncClient", FakeClient)

    with pytest.raises(HTTPException) as error:
        await auth._load_supabase_jwks()

    assert error.value.status_code == 503
