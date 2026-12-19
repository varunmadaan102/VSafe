import uuid
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query, Request
from sqlalchemy.orm import Session
from sqlalchemy import func

from api.database import get_db
from api.auth import get_current_user, require_admin, create_audit_log
from api.models import SafetyReport, StreetlightCondition, ReportProvenance, AuditAction, User
from api.schemas import (
    SafetyReportCreate,
    SafetyReportUpdate,
    SafetyReportVerifyRequest,
    SafetyReportResponse,
    PaginatedResponse,
)

router = APIRouter(prefix="/safety-map", tags=["safety-map"])


@router.post("/reports", response_model=SafetyReportResponse, status_code=status.HTTP_201_CREATED)
async def create_safety_report(
    request: SafetyReportCreate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = SafetyReport(
        reporter_id=user.id,
        latitude=request.latitude,
        longitude=request.longitude,
        condition=request.condition,
        provenance=ReportProvenance.COMMUNITY_SUBMITTED,
        description=request.description,
        photo_storage_path=request.photo_storage_path,
    )
    db.add(report)
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.STREETLIGHT_REPORTED,
        entity_type="safety_report",
        entity_id=report.id,
        actor_id=user.id,
        details={
            "condition": request.condition.value,
            "latitude": request.latitude,
            "longitude": request.longitude,
        },
        request=http_request,
    )

    return report


@router.get("/reports", response_model=PaginatedResponse[SafetyReportResponse])
async def list_safety_reports(
    provenance: Optional[ReportProvenance] = None,
    condition: Optional[StreetlightCondition] = None,
    lat: Optional[float] = Query(None, ge=-90, le=90),
    lon: Optional[float] = Query(None, ge=-180, le=180),
    radius_m: Optional[int] = Query(None, ge=10, le=50000),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(SafetyReport)

    if provenance:
        query = query.filter(SafetyReport.provenance == provenance)
    if condition:
        query = query.filter(SafetyReport.condition == condition)

    # Geographic filtering (simple bounding box)
    if lat is not None and lon is not None and radius_m:
        # Rough degree conversion (1 degree ≈ 111km)
        deg_radius = radius_m / 111000
        query = query.filter(
            SafetyReport.latitude.between(lat - deg_radius, lat + deg_radius),
            SafetyReport.longitude.between(lon - deg_radius, lon + deg_radius),
        )

    total = query.count()
    reports = query.order_by(SafetyReport.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()

    return PaginatedResponse[SafetyReportResponse](
        items=reports,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )


@router.get("/reports/{report_id}", response_model=SafetyReportResponse)
async def get_safety_report(
    report_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = db.query(SafetyReport).filter(SafetyReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")
    return report


@router.patch("/reports/{report_id}", response_model=SafetyReportResponse)
async def update_safety_report(
    report_id: uuid.UUID,
    request: SafetyReportUpdate,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = db.query(SafetyReport).filter(SafetyReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")

    # Only reporter or admin can update
    if report.reporter_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    update_data = request.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(report, field, value)

    db.flush()
    return report


@router.post("/reports/{report_id}/verify", response_model=SafetyReportResponse)
async def verify_safety_report(
    report_id: uuid.UUID,
    request: SafetyReportVerifyRequest,
    http_request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    report = db.query(SafetyReport).filter(SafetyReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")

    old_provenance = report.provenance
    report.provenance = request.provenance
    report.verified_by = user.id
    report.verified_at = datetime.now(timezone.utc)
    db.flush()

    await create_audit_log(
        db,
        action=AuditAction.STREETLIGHT_VERIFIED,
        entity_type="safety_report",
        entity_id=report.id,
        actor_id=user.id,
        details={
            "old_provenance": old_provenance.value,
            "new_provenance": request.provenance.value,
        },
        request=http_request,
    )

    return report


@router.post("/reports/{report_id}/resolve", response_model=SafetyReportResponse)
async def resolve_safety_report(
    report_id: uuid.UUID,
    http_request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    report = db.query(SafetyReport).filter(SafetyReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")

    report.resolved_at = datetime.now(timezone.utc)
    db.flush()

    await create_audit_log(
        db,
        action="STREETLIGHT_RESOLVED",
        entity_type="safety_report",
        entity_id=report.id,
        actor_id=user.id,
        request=http_request,
    )

    return report


@router.delete("/reports/{report_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_safety_report(
    report_id: uuid.UUID,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = db.query(SafetyReport).filter(SafetyReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")

    if report.reporter_id != user.id and user.role.value != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")

    await create_audit_log(
        db,
        action="STREETLIGHT_DELETED",
        entity_type="safety_report",
        entity_id=report.id,
        actor_id=user.id,
        request=http_request,
    )

    db.delete(report)