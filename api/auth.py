import ipaddress
import uuid
from datetime import datetime, timedelta
from typing import Optional, List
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


class AuthError(HTTPException):
    def __init__(self, detail: str = "Authentication failed"):
        super().__init__(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail)


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    if not credentials:
        raise AuthError("Missing authorization header")

    token = credentials.credentials

    try:
        payload = jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=[settings.algorithm],
            audience="authenticated",
        )
    except JWTError as e:
        raise AuthError(f"Invalid token: {str(e)}")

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
    except HTTPException:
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