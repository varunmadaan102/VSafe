import ipaddress
import time
import uuid
from typing import Any, Optional

import httpx
from fastapi import Depends, HTTPException, status, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, JWTError
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from api.config import get_settings
from api.database import get_db
from api.models import User, UserRole, AuditLog, AuditAction
from api.schemas import UserResponse


settings = get_settings()
security = HTTPBearer(auto_error=False)
_ASYMMETRIC_ALGORITHMS = {"ES256", "RS256"}
_JWKS_CACHE_TTL_SECONDS = 300
_JWKS_REFRESH_COOLDOWN_SECONDS = 15
_jwks_cache: dict[str, tuple[float, float, list[dict[str, Any]]]] = {}
_supabase_issuer = f"{settings.supabase_url.rstrip('/')}/auth/v1"


class AuthError(HTTPException):
    def __init__(self, detail: str = "Authentication failed"):
        super().__init__(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail)


async def _load_supabase_jwks(force_refresh: bool = False) -> list[dict[str, Any]]:
    base_url = settings.supabase_url.rstrip("/")
    now = time.monotonic()
    cached = _jwks_cache.get(base_url)
    if cached:
        expires_at, fetched_at, keys = cached
        if now < expires_at and (
            not force_refresh or now - fetched_at < _JWKS_REFRESH_COOLDOWN_SECONDS
        ):
            return keys

    url = f"{base_url}/auth/v1/.well-known/jwks.json"
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(url)
            response.raise_for_status()
            payload = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to validate access token",
        ) from exc

    keys = payload.get("keys") if isinstance(payload, dict) else None
    if not isinstance(keys, list) or not keys or not all(isinstance(key, dict) for key in keys):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to validate access token",
        )

    _jwks_cache[base_url] = (
        now + _JWKS_CACHE_TTL_SECONDS,
        now,
        keys,
    )
    return keys


async def _verify_supabase_token(token: str) -> dict[str, Any]:
    try:
        header = jwt.get_unverified_header(token)
    except JWTError as exc:
        raise AuthError("Invalid access token") from exc

    algorithm = header.get("alg")
    try:
        if algorithm == "HS256":
            if settings.algorithm != "HS256":
                raise AuthError("Unsupported access token algorithm")
            if not settings.supabase_jwt_secret:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Legacy token verification is not configured",
                )
            return jwt.decode(
                token,
                settings.supabase_jwt_secret,
                algorithms=["HS256"],
                audience="authenticated",
                issuer=_supabase_issuer,
            )

        if algorithm not in _ASYMMETRIC_ALGORITHMS:
            raise AuthError("Unsupported access token algorithm")

        key_id = header.get("kid")
        if not isinstance(key_id, str) or not key_id:
            raise AuthError("Invalid access token signing key")

        keys = await _load_supabase_jwks()
        signing_key = next((key for key in keys if key.get("kid") == key_id), None)
        if signing_key is None:
            keys = await _load_supabase_jwks(force_refresh=True)
            signing_key = next((key for key in keys if key.get("kid") == key_id), None)
        if signing_key is None:
            raise AuthError("Invalid access token signing key")
        if signing_key.get("use", "sig") != "sig":
            raise AuthError("Invalid access token signing key")
        if signing_key.get("alg") not in (None, algorithm):
            raise AuthError("Invalid access token signing key")

        return jwt.decode(
            token,
            signing_key,
            algorithms=[algorithm],
            audience="authenticated",
            issuer=_supabase_issuer,
        )
    except JWTError as exc:
        raise AuthError("Invalid access token") from exc


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    if not credentials:
        raise AuthError("Missing authorization header")

    token = credentials.credentials

    payload = await _verify_supabase_token(token)

    supabase_user_id = payload.get("sub")
    if not supabase_user_id:
        raise AuthError("Token missing subject")

    user = db.query(User).filter(User.supabase_user_id == supabase_user_id).first()
    if not user:
        email = payload.get("email")
        if not email:
            raise AuthError("Token missing email")
        try:
            user = get_or_create_user(db, supabase_user_id, email)
        except IntegrityError:
            db.rollback()
            user = db.query(User).filter(User.supabase_user_id == supabase_user_id).first()
            if not user:
                raise AuthError("Account profile conflicts with an existing user")

    token_email = payload.get("email")
    if token_email and user.email != token_email:
        user.email = token_email
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise AuthError("Account email conflicts with an existing user")

    return user


async def get_current_user_optional(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> Optional[User]:
    if not credentials:
        return None
    try:
        return await get_current_user(credentials, db)
    except AuthError:
        return None


def require_role(*allowed_roles: UserRole):
    async def role_checker(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Required role: {[r.value for r in allowed_roles]}, current: {user.role.value}",
            )
        return user

    return role_checker


require_admin = require_role(UserRole.ADMIN)
require_user_or_admin = require_role(UserRole.USER, UserRole.ADMIN)


async def create_audit_log(
    db: Session,
    action: AuditAction,
    entity_type: str,
    entity_id: uuid.UUID,
    actor_id: Optional[uuid.UUID] = None,
    details: Optional[dict] = None,
    request: Optional[Request] = None,
) -> AuditLog:
    client_ip = None
    if request and request.client:
        try:
            client_ip = str(ipaddress.ip_address(request.client.host))
        except ValueError:
            client_ip = None

    audit = AuditLog(
        action=action,
        actor_id=actor_id,
        entity_type=entity_type,
        entity_id=entity_id,
        details=details or {},
        ip_address=client_ip,
        user_agent=request.headers.get("user-agent") if request else None,
    )
    db.add(audit)
    db.flush()
    return audit


def create_user_from_supabase(
    db: Session,
    supabase_user_id: str,
    email: str,
    full_name: Optional[str] = None,
    role: UserRole = UserRole.USER,
) -> User:
    user = User(
        supabase_user_id=supabase_user_id,
        email=email,
        full_name=full_name,
        role=role,
        profile_completed=role != UserRole.USER,  # Admin profiles are pre-completed
    )
    db.add(user)
    db.flush()
    return user


def get_or_create_user(
    db: Session,
    supabase_user_id: str,
    email: str,
    full_name: Optional[str] = None,
) -> User:
    user = db.query(User).filter(User.supabase_user_id == supabase_user_id).first()
    if user:
        return user
    return create_user_from_supabase(db, supabase_user_id, email, full_name)