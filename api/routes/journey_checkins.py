import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query, Request
from sqlalchemy.orm import Session

from api.database import get_db
from api.auth import get_current_user, require_admin, create_audit_log
from api.models import AuditAction, JourneyCheckIn, User
from api.schemas import JourneyCheckInCreate, JourneyCheckInResponse, PaginatedResponse

router = APIRouter(prefix="/journey-checkins", tags=["journey-checkins"])


@router.post("", response_model=JourneyCheckInResponse, status_code=status.HTTP_201_CREATED)
async def create_journey_checkin(
    request: JourneyCheckInCreate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=request.duration_seconds)
    
    checkin = JourneyCheckIn(
        user_id=user.id,
        destination_label=request.destination_label,
        destination_latitude=request.destination_latitude,
        destination_longitude=request.destination_longitude,
        duration_seconds=request.duration_seconds,
        expires_at=expires_at,
    )
    db.add(checkin)
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.JOURNEY_CHECKIN_STARTED,
        entity_type="journey_checkin",
        entity_id=checkin.id,
        actor_id=user.id,
        details={
            "destination_label": checkin.destination_label,
            "duration_seconds": checkin.duration_seconds,
        },
        request=http_request,
    )

    return checkin


@router.get("", response_model=List[JourneyCheckInResponse])
async def list_journey_checkins(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return db.query(JourneyCheckIn).filter(JourneyCheckIn.user_id == user.id).order_by(JourneyCheckIn.created_at.desc()).all()


@router.get("/{checkin_id}", response_model=JourneyCheckInResponse)
async def get_journey_checkin(
    checkin_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    checkin = db.query(JourneyCheckIn).filter(JourneyCheckIn.id == checkin_id, JourneyCheckIn.user_id == user.id).first()
    if not checkin:
        raise HTTPException(status_code=404, detail="Journey check-in not found")
    return checkin


@router.post("/{checkin_id}/checkin", response_model=JourneyCheckInResponse)
async def checkin_arrived(
    checkin_id: uuid.UUID,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    checkin = db.query(JourneyCheckIn).filter(JourneyCheckIn.id == checkin_id, JourneyCheckIn.user_id == user.id).first()
    if not checkin:
        raise HTTPException(status_code=404, detail="Journey check-in not found")
    
    if not checkin.is_active:
        raise HTTPException(status_code=400, detail="Journey check-in is not active")
    
    checkin.checked_in_at = datetime.now(timezone.utc)
    checkin.is_active = False
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.JOURNEY_CHECKIN_COMPLETED,
        entity_type="journey_checkin",
        entity_id=checkin.id,
        actor_id=user.id,
        details={"destination_label": checkin.destination_label},
        request=http_request,
    )

    return checkin


@router.post("/{checkin_id}/cancel", response_model=JourneyCheckInResponse)
async def cancel_journey_checkin(
    checkin_id: uuid.UUID,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    checkin = db.query(JourneyCheckIn).filter(JourneyCheckIn.id == checkin_id, JourneyCheckIn.user_id == user.id).first()
    if not checkin:
        raise HTTPException(status_code=404, detail="Journey check-in not found")
    
    checkin.is_active = False
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.JOURNEY_CHECKIN_CANCELLED,
        entity_type="journey_checkin",
        entity_id=checkin.id,
        actor_id=user.id,
        details={"destination_label": checkin.destination_label},
        request=http_request,
    )

    return checkin


# Admin: List all journey check-ins
@router.get("/admin/all", response_model=PaginatedResponse[JourneyCheckInResponse])
async def admin_list_journey_checkins(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    query = db.query(JourneyCheckIn)
    total = query.count()
    items = query.order_by(JourneyCheckIn.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    
    return PaginatedResponse[JourneyCheckInResponse](
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )