import hashlib
import httpx
import uuid
from datetime import datetime, timezone
from pathlib import PurePosixPath
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, status, Request, Query
from sqlalchemy.orm import Session
from supabase import create_client
from storage3.utils import StorageException

from api.config import get_settings
from api.database import get_db
from api.auth import get_current_user, create_audit_log
from api.models import Evidence, Incident, IncidentStatus, AuditAction, User
from api.schemas import (
    EvidenceUploadUrlRequest,
    EvidenceUploadUrlResponse,
    EvidenceConfirmRequest,
    EvidenceResponse,
)

router = APIRouter(prefix="/evidence", tags=["evidence"])
settings = get_settings()
ALLOWED_AUDIO_CONTENT_TYPES = {
    "audio/wav",
    "audio/wave",
    "audio/x-wav",
    "audio/vnd.wave",
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
}


@router.get("", response_model=list[EvidenceResponse])
async def list_user_evidence(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return (
        db.query(Evidence)
        .join(Incident)
        .filter(Incident.user_id == user.id)
        .order_by(Evidence.uploaded_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )


@router.post("/upload-url", response_model=EvidenceUploadUrlResponse)
def get_upload_url(
    request: EvidenceUploadUrlRequest,
    user: User = Depends(get_current_user),
):
    # Validate file size
    if request.byte_size > settings.max_audio_size_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File size exceeds maximum of {settings.max_audio_size_mb}MB",
        )

    # Validate content type
    if request.content_type not in ALLOWED_AUDIO_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported audio content type",
        )

    import secrets
    filename = PurePosixPath(request.filename.replace("\\", "/")).name
    if not filename or filename in {".", ".."}:
        raise HTTPException(status_code=400, detail="Invalid filename")

    token = secrets.token_urlsafe(16)
    storage_path = f"{user.id}/{token}_{filename}"
    storage = create_client(
        settings.supabase_url,
        settings.supabase_service_role_key,
    ).storage.from_(settings.evidence_bucket)
    try:
        upload_url = storage.create_signed_upload_url(storage_path)["signedUrl"]
    except (StorageException, httpx.HTTPError) as exc:
        raise HTTPException(status_code=502, detail="Could not create an upload URL") from exc

    return EvidenceUploadUrlResponse(
        upload_url=upload_url,
        storage_path=storage_path,
        expires_in=3600,  # 1 hour
    )


@router.post("/confirm", response_model=EvidenceResponse, status_code=status.HTTP_201_CREATED)
async def confirm_evidence_upload(
    request: EvidenceConfirmRequest,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Verify incident exists and belongs to user (or user is admin)
    incident = db.query(Incident).filter(Incident.id == request.incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.user_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this incident")

    path_parts = request.storage_path.split("/")
    if len(path_parts) != 2 or path_parts[0] != str(incident.user_id) or any(
        part in {"", ".", ".."} for part in path_parts
    ):
        raise HTTPException(status_code=400, detail="Invalid evidence storage path")

    # Download file from Supabase Storage to compute server-side hash
    download_url = (
        f"{settings.supabase_url}/storage/v1/object/"
        f"{settings.evidence_bucket}/{quote(request.storage_path, safe='/')}"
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
                    raise HTTPException(status_code=400, detail="Could not read uploaded evidence")
                content_type = resp.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                if content_type not in ALLOWED_AUDIO_CONTENT_TYPES:
                    raise HTTPException(status_code=415, detail="Uploaded evidence has an unsupported audio type")
                content_length = resp.headers.get("content-length")
                if content_length:
                    try:
                        if int(content_length) > settings.max_audio_size_bytes:
                            raise HTTPException(status_code=413, detail="Evidence file exceeds the configured size limit")
                    except ValueError:
                        raise HTTPException(status_code=400, detail="Invalid evidence content length")
                async for chunk in resp.aiter_bytes():
                    byte_size += len(chunk)
                    if byte_size > settings.max_audio_size_bytes:
                        raise HTTPException(status_code=413, detail="Evidence file exceeds the configured size limit")
                    digest.update(chunk)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Could not read uploaded evidence") from exc

    sha256_hash = digest.hexdigest()

    # Verify client hash if provided
    if request.client_sha256 and request.client_sha256 != sha256_hash:
        raise HTTPException(
            status_code=400,
            detail="Client hash mismatch - file may have been corrupted during upload",
        )

    # Create evidence record
    evidence = Evidence(
        incident_id=request.incident_id,
        storage_path=request.storage_path,
        original_filename=request.original_filename,
        mime_type=content_type,
        byte_size=byte_size,
        server_sha256=sha256_hash,
        client_sha256=request.client_sha256,
        duration_seconds=request.duration_seconds,
        verified_at=datetime.now(timezone.utc),
    )
    db.add(evidence)
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.EVIDENCE_HASHED,
        entity_type="evidence",
        entity_id=evidence.id,
        actor_id=user.id,
        details={
            "incident_id": str(request.incident_id),
            "sha256": sha256_hash,
            "byte_size": byte_size,
            "filename": request.original_filename,
        },
        request=http_request,
    )

    return evidence


@router.get("/incident/{incident_id}", response_model=list[EvidenceResponse])
async def list_incident_evidence(
    incident_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    incident = db.query(Incident).filter(Incident.id == incident_id).first()
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")

    if incident.user_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    evidence = db.query(Evidence).filter(Evidence.incident_id == incident_id).all()
    return evidence


@router.get("/{evidence_id}/download-url")
async def get_evidence_download_url(
    evidence_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    evidence = db.query(Evidence).join(Incident).filter(Evidence.id == evidence_id).first()
    if not evidence:
        raise HTTPException(status_code=404, detail="Evidence not found")

    if evidence.incident.user_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    # Generate signed download URL (1 hour expiry)
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{settings.supabase_url}/storage/v1/object/sign/"
                f"{settings.evidence_bucket}/{quote(evidence.storage_path, safe='/')}",
                headers={
                    "apikey": settings.supabase_service_role_key,
                    "Authorization": f"Bearer {settings.supabase_service_role_key}",
                    "Content-Type": "application/json",
                },
                json={"expiresIn": 3600},
            )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Storage service is unavailable") from exc
    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail="Failed to generate download URL")

    signed_url = resp.json().get("signedURL")
    if not signed_url:
        raise HTTPException(status_code=502, detail="Invalid response from storage")

    return {"download_url": f"{settings.supabase_url}/storage/v1{signed_url}", "expires_in": 3600}