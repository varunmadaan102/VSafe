import uuid
import hashlib
import hmac
from datetime import datetime, timezone
from typing import List, Optional
from urllib.parse import quote
import httpx
from fastapi import APIRouter, Depends, HTTPException, status, Request, Query
from sqlalchemy.orm import Session
from sqlalchemy import func

from api.config import get_settings
from api.database import get_db
from api.auth import get_current_user, require_admin, create_audit_log
from api.models import CCTVCamera, CCTVFootageRequest, CCTVRequestStatus, Incident, IncidentStatus, AuditAction, User
from api.schemas import (
    CCTVCameraCreate,
    CCTVCameraUpdate,
    CCTVCameraResponse,
    CCTVFootageRequestCreate,
    CCTVFootageRequestApprove,
    CCTVFootageRequestUpload,
    CCTVFootageRequestResponse,
    PaginatedResponse,
)

router = APIRouter(prefix="/cctv", tags=["cctv"])


# Camera Registry
@router.post("/cameras", response_model=CCTVCameraResponse, status_code=status.HTTP_201_CREATED)
async def register_camera(
    request: CCTVCameraCreate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = db.query(CCTVCamera).filter(CCTVCamera.camera_code == request.camera_code).first()
    if existing:
        raise HTTPException(status_code=409, detail="Camera code already registered")

    camera = CCTVCamera(
        camera_code=request.camera_code,
        owner_id=user.id,
        owner_name=request.owner_name,
        latitude=request.latitude,
        longitude=request.longitude,
        coverage_radius_m=request.coverage_radius_m,
        description=request.description,
    )
    db.add(camera)
    db.flush()

    await create_audit_log(
        db,
        action="CCTV_CAMERA_REGISTERED",
        entity_type="cctv_camera",
        entity_id=camera.id,
        actor_id=user.id,
        details={"camera_code": camera.camera_code},
        request=http_request,
    )

    return camera


@router.get("/cameras", response_model=List[CCTVCameraResponse])
async def list_cameras(
    active_only: bool = True,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(CCTVCamera)
    if active_only:
        query = query.filter(CCTVCamera.is_active == True)
    return query.order_by(CCTVCamera.created_at.desc()).all()


@router.get("/cameras/{camera_id}", response_model=CCTVCameraResponse)
async def get_camera(
    camera_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    camera = db.query(CCTVCamera).filter(CCTVCamera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")
    return camera


@router.patch("/cameras/{camera_id}", response_model=CCTVCameraResponse)
async def update_camera(
    camera_id: uuid.UUID,
    request: CCTVCameraUpdate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    camera = db.query(CCTVCamera).filter(CCTVCamera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")

    # Only owner or admin can update
    if camera.owner_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    update_data = request.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(camera, field, value)

    db.flush()
    return camera


@router.delete("/cameras/{camera_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_camera(
    camera_id: uuid.UUID,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    camera = db.query(CCTVCamera).filter(CCTVCamera.id == camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")

    if camera.owner_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    await create_audit_log(
        db,
        action="CCTV_CAMERA_DELETED",
        entity_type="cctv_camera",
        entity_id=camera.id,
        actor_id=user.id,
        request=http_request,
    )

    db.delete(camera)


# Find cameras near an incident
@router.get("/cameras/near-incident/{incident_id}", response_model=List[CCTVCameraResponse])
async def cameras_near_incident(
    incident_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = db.query(Incident).filter(Incident.id == incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.user_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    if incident.latitude is None or incident.longitude is None:
        return []

    # Find active cameras within 200m (roughly 0.0018 degrees)
    deg_radius = 200 / 111000
    cameras = db.query(CCTVCamera).filter(
        CCTVCamera.is_active == True,
        CCTVCamera.latitude.between(incident.latitude - deg_radius, incident.latitude + deg_radius),
        CCTVCamera.longitude.between(incident.longitude - deg_radius, incident.longitude + deg_radius),
    ).all()

    return cameras


# Footage Requests
@router.post("/requests", response_model=CCTVFootageRequestResponse, status_code=status.HTTP_201_CREATED)
async def request_footage(
    request: CCTVFootageRequestCreate,
    http_request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    camera = db.query(CCTVCamera).filter(CCTVCamera.id == request.camera_id).first()
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found")

    incident = db.query(Incident).filter(Incident.id == request.incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.status != IncidentStatus.ACTIVE:
        raise HTTPException(status_code=400, detail="Can only request footage for active incidents")

    footage_request = CCTVFootageRequest(
        camera_id=request.camera_id,
        incident_id=request.incident_id,
        requested_by=user.id,
        request_message=request.request_message,
    )
    db.add(footage_request)
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.CCTV_REQUESTED,
        entity_type="cctv_footage_request",
        entity_id=footage_request.id,
        actor_id=user.id,
        details={
            "camera_id": str(request.camera_id),
            "incident_id": str(request.incident_id),
        },
        request=http_request,
    )

    return footage_request


@router.get("/requests", response_model=PaginatedResponse[CCTVFootageRequestResponse])
async def list_footage_requests(
    status_filter: Optional[CCTVRequestStatus] = None,
    camera_id: Optional[uuid.UUID] = None,
    incident_id: Optional[uuid.UUID] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(CCTVFootageRequest)

    # Users see requests for their cameras or incidents they own
    if user.role.value != "admin":
        user_camera_ids = db.query(CCTVCamera.id).filter(CCTVCamera.owner_id == user.id).subquery()
        user_incident_ids = db.query(Incident.id).filter(Incident.user_id == user.id).subquery()
        query = query.filter(
            (CCTVFootageRequest.camera_id.in_(user_camera_ids)) |
            (CCTVFootageRequest.incident_id.in_(user_incident_ids))
        )

    if status_filter:
        query = query.filter(CCTVFootageRequest.status == status_filter)
    if camera_id:
        query = query.filter(CCTVFootageRequest.camera_id == camera_id)
    if incident_id:
        query = query.filter(CCTVFootageRequest.incident_id == incident_id)

    total = query.count()
    requests = query.order_by(CCTVFootageRequest.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()

    return PaginatedResponse[CCTVFootageRequestResponse](
        items=requests,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )


@router.post("/requests/{request_id}/approve", response_model=CCTVFootageRequestResponse)
async def approve_footage_request(
    request_id: uuid.UUID,
    request: CCTVFootageRequestApprove,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    footage_request = db.query(CCTVFootageRequest).join(CCTVCamera).filter(
        CCTVFootageRequest.id == request_id
    ).first()
    if not footage_request:
        raise HTTPException(status_code=404, detail="Request not found")

    # Only camera owner can approve
    if footage_request.camera.owner_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Only camera owner can approve")

    if footage_request.status != CCTVRequestStatus.PENDING:
        raise HTTPException(status_code=400, detail="Request already processed")

    if request.approved:
        footage_request.status = CCTVRequestStatus.APPROVED
        footage_request.approved_at = datetime.now(timezone.utc)
        footage_request.approved_by = user.id
    else:
        footage_request.status = CCTVRequestStatus.DENIED

    db.flush()
    return footage_request


@router.post("/requests/{request_id}/upload", response_model=CCTVFootageRequestResponse)
async def upload_footage(
    request_id: uuid.UUID,
    request: CCTVFootageRequestUpload,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    footage_request = db.query(CCTVFootageRequest).join(CCTVCamera).filter(
        CCTVFootageRequest.id == request_id
    ).first()
    if not footage_request:
        raise HTTPException(status_code=404, detail="Request not found")

    # Only camera owner can upload
    if footage_request.camera.owner_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Only camera owner can upload footage")

    if footage_request.status != CCTVRequestStatus.APPROVED:
        raise HTTPException(status_code=400, detail="Request must be approved first")

    # Verify hash by downloading from storage
    settings = get_settings()
    path_parts = request.storage_path.split("/")
    if (
        len(path_parts) < 2
        or path_parts[0] != str(footage_request.camera.owner_id)
        or any(part in {"", ".", ".."} for part in path_parts)
    ):
        raise HTTPException(status_code=400, detail="Invalid footage storage path")

    download_url = (
        f"{settings.supabase_url}/storage/v1/object/{settings.cctv_bucket}/"
        f"{quote(request.storage_path, safe='/')}"
    )
    digest = hashlib.sha256()
    byte_size = 0
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            async with client.stream(
                "GET",
                download_url,
                headers={
                    "apikey": settings.supabase_service_role_key,
                    "Authorization": f"Bearer {settings.supabase_service_role_key}",
                },
            ) as resp:
                if resp.status_code != 200:
                    raise HTTPException(status_code=400, detail="Failed to download footage from storage")
                content_length = resp.headers.get("content-length")
                if content_length and int(content_length) > settings.max_cctv_size_bytes:
                    raise HTTPException(status_code=413, detail="Footage exceeds the configured size limit")
                async for chunk in resp.aiter_bytes():
                    byte_size += len(chunk)
                    if byte_size > settings.max_cctv_size_bytes:
                        raise HTTPException(status_code=413, detail="Footage exceeds the configured size limit")
                    digest.update(chunk)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Storage service is unavailable") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid footage content length") from exc

    computed_hash = digest.hexdigest()
    if not hmac.compare_digest(computed_hash, request.sha256):
        raise HTTPException(status_code=400, detail="SHA-256 mismatch - file corrupted")

    footage_request.status = CCTVRequestStatus.UPLOADED
    footage_request.footage_storage_path = request.storage_path
    footage_request.footage_sha256 = request.sha256
    footage_request.uploaded_at = datetime.now(timezone.utc)
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.CCTV_UPLOADED,
        entity_type="cctv_footage_request",
        entity_id=footage_request.id,
        actor_id=user.id,
        details={
            "sha256": request.sha256,
            "storage_path": request.storage_path,
        },
        request=http_request,
    )

    return footage_request