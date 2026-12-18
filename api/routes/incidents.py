import uuid
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.orm import Session
from sqlalchemy import and_
from sqlalchemy.exc import IntegrityError

from api.database import get_db
from api.auth import get_current_user, require_admin, create_audit_log
from api.models import (
    Incident,
    IncidentStatus,
    IncidentMode,
    TrustedContact,
    AuditAction,
    User,
)
from api.schemas import (
    IncidentCreate,
    IncidentCancelRequest,
    IncidentUpdateModeRequest,
    IncidentResponse,
    IncidentWithRelations,
    ContactNotificationResponse,
)

router = APIRouter(prefix="/incidents", tags=["incidents"])


@router.post("", response_model=IncidentResponse, status_code=status.HTTP_201_CREATED)
async def create_incident(
    request: IncidentCreate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Idempotency check
    existing = db.query(Incident).filter(
        Incident.idempotency_key == request.idempotency_key,
        Incident.user_id == user.id,
    ).first()
    if existing:
        return existing
    if db.query(Incident.id).filter(Incident.idempotency_key == request.idempotency_key).first():
        raise HTTPException(status_code=409, detail="Idempotency key already used")

    active_incident = (
        db.query(Incident)
        .filter(
            Incident.user_id == user.id,
            Incident.status == IncidentStatus.ACTIVE,
        )
        .order_by(Incident.triggered_at.desc())
        .first()
    )
    if active_incident:
        return active_incident

    # Create incident
    incident = Incident(
        idempotency_key=request.idempotency_key,
        user_id=user.id,
        status=IncidentStatus.ACTIVE,
        mode=request.mode,
        latitude=request.latitude,
        longitude=request.longitude,
        accuracy_meters=request.accuracy_meters,
        address=request.address,
    )
    db.add(incident)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        existing = db.query(Incident).filter(
            Incident.idempotency_key == request.idempotency_key,
            Incident.user_id == user.id,
        ).first()
        if existing:
            return existing
        active_incident = (
            db.query(Incident)
            .filter(
                Incident.user_id == user.id,
                Incident.status == IncidentStatus.ACTIVE,
            )
            .order_by(Incident.triggered_at.desc())
            .first()
        )
        if active_incident:
            return active_incident
        raise HTTPException(status_code=409, detail="Idempotency key already used")

    contacts = db.query(TrustedContact).filter(TrustedContact.user_id == user.id).all()

    await create_audit_log(
        db,
        action=AuditAction.INCIDENT_TRIGGERED,
        entity_type="incident",
        entity_id=incident.id,
        actor_id=user.id,
        details={
            "mode": incident.mode.value,
            "latitude": incident.latitude,
            "longitude": incident.longitude,
            "accuracy_meters": incident.accuracy_meters,
            "contacts_configured": len(contacts),
            "notifications_sent": 0,
        },
        request=http_request,
    )

    return incident


@router.get("", response_model=List[IncidentResponse])
async def list_incidents(
    status_filter: Optional[IncidentStatus] = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(Incident).filter(Incident.user_id == user.id)
    if status_filter:
        query = query.filter(Incident.status == status_filter)
    return query.order_by(Incident.triggered_at.desc()).all()


@router.get("/active", response_model=Optional[IncidentWithRelations])
async def get_active_incident(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = (
        db.query(Incident)
        .filter(Incident.user_id == user.id, Incident.status == IncidentStatus.ACTIVE)
        .order_by(Incident.triggered_at.desc())
        .first()
    )
    if not incident:
        return None
    return incident


@router.get("/{incident_id}", response_model=IncidentWithRelations)
async def get_incident(
    incident_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = db.query(Incident).filter(Incident.id == incident_id, Incident.user_id == user.id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")
    return incident


@router.post("/{incident_id}/cancel", response_model=IncidentResponse)
async def cancel_incident(
    incident_id: uuid.UUID,
    request: IncidentCancelRequest,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = db.query(Incident).filter(Incident.id == incident_id, Incident.user_id == user.id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.status != IncidentStatus.ACTIVE:
        raise HTTPException(status_code=400, detail="Only active incidents can be cancelled")

    # Idempotency check for cancel
    existing_cancel = db.query(Incident).filter(Incident.idempotency_key == request.idempotency_key).first()
    if existing_cancel and existing_cancel.id != incident.id:
        raise HTTPException(status_code=409, detail="Idempotency key already used for different incident")

    incident.status = IncidentStatus.CANCELLED
    incident.cancelled_at = datetime.now(timezone.utc)
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.INCIDENT_CANCELLED,
        entity_type="incident",
        entity_id=incident.id,
        actor_id=user.id,
        details={"idempotency_key": request.idempotency_key},
        request=http_request,
    )

    return incident


@router.patch("/{incident_id}/mode", response_model=IncidentResponse)
async def update_incident_mode(
    incident_id: uuid.UUID,
    request: IncidentUpdateModeRequest,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = db.query(Incident).filter(Incident.id == incident_id, Incident.user_id == user.id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.status != IncidentStatus.ACTIVE:
        raise HTTPException(status_code=400, detail="Can only change mode of active incident")

    old_mode = incident.mode
    incident.mode = request.mode
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.MODE_CHANGED,
        entity_type="incident",
        entity_id=incident.id,
        actor_id=user.id,
        details={"old_mode": old_mode.value, "new_mode": request.mode.value},
        request=http_request,
    )

    return incident


@router.post("/{incident_id}/resolve", response_model=IncidentResponse)
async def resolve_incident(
    incident_id: uuid.UUID,
    http_request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    incident = db.query(Incident).filter(Incident.id == incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.status != IncidentStatus.ACTIVE:
        raise HTTPException(status_code=400, detail="Only active incidents can be resolved")

    incident.status = IncidentStatus.RESOLVED
    incident.resolved_at = datetime.now(timezone.utc)
    incident.resolved_by = user.id
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.INCIDENT_RESOLVED,
        entity_type="incident",
        entity_id=incident.id,
        actor_id=user.id,
        details={"resolved_by": str(user.id)},
        request=http_request,
    )

    return incident


@router.post("/{incident_id}/notify-contacts", response_model=List[ContactNotificationResponse])
async def trigger_contact_notifications(
    incident_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = db.query(Incident).filter(Incident.id == incident_id, Incident.user_id == user.id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Contact notification delivery is not configured",
    )


# Admin: List all incidents
@router.get("/admin/all", response_model=List[IncidentWithRelations])
async def admin_list_all_incidents(
    status_filter: Optional[IncidentStatus] = None,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    query = db.query(Incident)
    if status_filter:
        query = query.filter(Incident.status == status_filter)
    return query.order_by(Incident.triggered_at.desc()).limit(100).all()