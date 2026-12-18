import uuid
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from api.database import get_db
from api.auth import get_current_user, create_audit_log
from api.models import Device, User
from api.schemas import DeviceEnrollRequest, DeviceHeartbeatRequest, DeviceResponse

router = APIRouter(prefix="/devices", tags=["devices"])


@router.post("/enroll", response_model=DeviceResponse, status_code=status.HTTP_201_CREATED)
async def enroll_device(
    request: DeviceEnrollRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Check if hardware_id already exists
    if request.hardware_id:
        existing = db.query(Device).filter(Device.hardware_id == request.hardware_id).first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Device with this hardware ID already enrolled",
            )

    device = Device(
        user_id=user.id,
        device_name=request.device_name,
        hardware_id=request.hardware_id,
        firmware_version=request.firmware_version,
        last_seen_at=datetime.now(timezone.utc),
    )
    db.add(device)
    db.flush()

    await create_audit_log(
        db,
        action="DEVICE_ENROLLED",
        entity_type="device",
        entity_id=device.id,
        actor_id=user.id,
        details={"device_name": device.device_name, "hardware_id": device.hardware_id},
    )

    return device


@router.get("", response_model=List[DeviceResponse])
async def list_devices(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    devices = db.query(Device).filter(Device.user_id == user.id).order_by(Device.created_at.desc()).all()
    return devices


@router.get("/{device_id}", response_model=DeviceResponse)
async def get_device(
    device_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    device = db.query(Device).filter(Device.id == device_id, Device.user_id == user.id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    return device


@router.patch("/{device_id}/heartbeat", response_model=DeviceResponse)
async def device_heartbeat(
    device_id: uuid.UUID,
    request: Optional[DeviceHeartbeatRequest] = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    device = db.query(Device).filter(Device.id == device_id, Device.user_id == user.id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")

    device.last_seen_at = datetime.now(timezone.utc)
    if request and request.firmware_version:
        device.firmware_version = request.firmware_version
    db.flush()
    return device


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_device(
    device_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    device = db.query(Device).filter(Device.id == device_id, Device.user_id == user.id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")

    await create_audit_log(
        db,
        action="DEVICE_DELETED",
        entity_type="device",
        entity_id=device.id,
        actor_id=user.id,
    )
    db.delete(device)