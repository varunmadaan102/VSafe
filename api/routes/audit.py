import uuid
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import and_, desc, or_

from api.database import SessionLocal, get_db
from api.auth import get_current_user, require_admin
from api.models import AuditLog, AuditAction, User
from api.schemas import AuditLogResponse, PaginatedResponse

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("", response_model=PaginatedResponse[AuditLogResponse])
async def list_audit_logs(
    action: Optional[AuditAction] = None,
    entity_type: Optional[str] = None,
    entity_id: Optional[uuid.UUID] = None,
    actor_id: Optional[uuid.UUID] = None,
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    query = db.query(AuditLog)

    if action:
        query = query.filter(AuditLog.action == action)
    if entity_type:
        query = query.filter(AuditLog.entity_type == entity_type)
    if entity_id:
        query = query.filter(AuditLog.entity_id == entity_id)
    if actor_id:
        query = query.filter(AuditLog.actor_id == actor_id)
    if start_date:
        query = query.filter(AuditLog.created_at >= start_date)
    if end_date:
        query = query.filter(AuditLog.created_at <= end_date)

    total = query.count()
    logs = query.order_by(desc(AuditLog.created_at)).offset((page - 1) * page_size).limit(page_size).all()

    return PaginatedResponse[AuditLogResponse](
        items=logs,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )


@router.get("/incident/{incident_id}", response_model=List[AuditLogResponse])
async def get_incident_audit_trail(
    incident_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Verify access
    from api.models import Incident
    incident = db.query(Incident).filter(Incident.id == incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.user_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    logs = db.query(AuditLog).filter(
        AuditLog.entity_type == "incident",
        AuditLog.entity_id == incident_id,
    ).order_by(AuditLog.created_at.asc()).all()

    return logs


# SSE endpoint for real-time audit stream
@router.get("/stream")
async def audit_stream(
    user: User = Depends(require_admin),
):
    from fastapi.responses import StreamingResponse
    import asyncio
    import json

    async def event_generator():
        last_created_at = datetime.now(timezone.utc)
        last_id = uuid.UUID(int=0)
        yield ": keep-alive\n\n"
        while True:
            with SessionLocal() as db:
                logs = (
                    db.query(AuditLog)
                    .filter(
                        or_(
                            AuditLog.created_at > last_created_at,
                            and_(
                                AuditLog.created_at == last_created_at,
                                AuditLog.id > last_id,
                            ),
                        )
                    )
                    .order_by(AuditLog.created_at.asc(), AuditLog.id.asc())
                    .limit(100)
                    .all()
                )
                events = []
                for log in logs:
                    data = {
                        "id": str(log.id),
                        "action": log.action.value,
                        "actor_id": str(log.actor_id) if log.actor_id else None,
                        "entity_type": log.entity_type,
                        "entity_id": str(log.entity_id),
                        "details": log.details,
                        "created_at": log.created_at.isoformat(),
                    }
                    events.append(f"data: {json.dumps(data)}\n\n")
                    last_created_at = log.created_at
                    last_id = log.id

            for event in events:
                yield event

            await asyncio.sleep(2)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )